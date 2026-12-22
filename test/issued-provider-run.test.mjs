// Sets up a provider from a short settings file and lets one command sell its
// grant. The buyer uses the official x402 client. Only the Zenon node is
// synthetic, with Dynamic Plasma active as on the public testnet.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { x402Client, x402HTTPClient } from '@x402/core/client';
import * as sdk from 'znn-typescript-sdk';

import { canonicalJson } from '../src/canonical.js';
import { ExactZenonScheme } from '../src/x402-exact-zenon-client-scheme.js';
import { ExactZenonClient } from '../src/zenon-payment.js';
import {
  OPERATOR_TRUST_ACKNOWLEDGEMENT, OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE,
  OPERATOR_TRUSTED_PUBLIC_TESTNET_PROFILE_NAME, TESTNET_LIVE_ACKNOWLEDGEMENT, selectOperatorTrustedTestnetPolicy,
} from '../src/zenon/operator-trusted-testnet-profile.js';
import {
  CAPABILITY_PUBLIC_KEY, PAYEE, REQUESTS, createServiceClient, createWorkspace, freePort, lookUpGrant,
  post, readLedger, serviceAuthorization,
} from '../test-support/issued-provider-native-fixture.mjs';
import { startNode } from '../test-support/synthetic-zenon-node.mjs';

const PRICE = '5';
const asset = sdk.ZNN_ZTS.toString();
const { mnemonic } = sdk.KeyStore.fromEntropy('42'.repeat(32));
const payer = sdk.KeyStore.fromMnemonic(mnemonic).getKeyPair(0).getAddress().toString();
const command = name => fileURLToPath(new URL(`../src/${name}`, import.meta.url));

/** A node, a settings file and the two commands of the provider's operator. */
async function createShop(t) {
  const { directory, certPath, keyPath, tls } = createWorkspace(t), port = await freePort(), origin = `https://127.0.0.1:${port}`;
  const zenonChain = OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE;
  const node = await startNode(t, tls, {
    requirement: { asset, amount: PRICE, payTo: PAYEE, extra: { zenonChain } }, payer, dynamicPlasma: true,
  });
  const network = {
    ZENON_CHAIN_PROFILE_NAME: OPERATOR_TRUSTED_PUBLIC_TESTNET_PROFILE_NAME,
    ZENON_OPERATOR_TRUST_ACK: OPERATOR_TRUST_ACKNOWLEDGEMENT,
    ZENON_LIVE_ACK: TESTNET_LIVE_ACKNOWLEDGEMENT,
    ZENON_RPC_URL: node.rpcUrl,
  };
  const settings = join(directory, 'settings.json'), shop = join(directory, 'shop');
  return {
    node, network, origin, port, shop, cert: tls.cert,
    async setUp(change = {}) {
      writeFileSync(settings, JSON.stringify({
        name: 'shop', origin, payTo: PAYEE, amount: PRICE, requests: REQUESTS, hours: 1,
        buyer: { address: payer, capabilityPublicKey: CAPABILITY_PUBLIC_KEY }, ...change,
      }));
      await promisify(execFile)(process.execPath, [command('issued-provider-setup-cli.js'), settings, shop], {
        cwd: directory, env: { PATH: process.env.PATH, ...network },
      });
      copyFileSync(certPath, join(shop, 'tls-cert.pem'));
      copyFileSync(keyPath, join(shop, 'tls-key.pem'));
    },
    run() {
      const provider = spawn(process.execPath, [command('issued-provider-run-cli.js'), shop], {
        cwd: directory, env: { PATH: process.env.PATH }, stdio: ['ignore', 'pipe', 'pipe'],
      });
      t.after(() => { provider.kill('SIGKILL'); });
      const lines = createInterface({ input: provider.stdout })[Symbol.asyncIterator]();
      let errors = '';
      provider.stderr.setEncoding('utf8').on('data', text => { errors += text; });
      return {
        exit: new Promise(resolve => { provider.once('close', (code, signal) => resolve([signal ?? code, errors])); }),
        kill: signal => provider.kill(signal),
        async report(expected) {
          for (;;) {
            const { value, done } = await lines.next();
            if (done) assert.fail(`The provider ended before "${expected}": ${errors}`);
            if (value.startsWith(expected)) return value;
          }
        },
      };
    },
  };
}

/** The official x402 client with the wallet of the buyer. */
function createBuyer({ network, port, cert }) {
  const client = new x402HTTPClient(new x402Client()
    .setSpendControls({ allowedAssets: [{ network: 'zenon:testnet', asset, maxAmountPerPayment: PRICE }] })
    .register('zenon:testnet', new ExactZenonScheme(new ExactZenonClient({
      mnemonic,
      operatorTrustedChainPolicy: selectOperatorTrustedTestnetPolicy(
        OPERATOR_TRUSTED_PUBLIC_TESTNET_PROFILE_NAME, OPERATOR_TRUST_ACKNOWLEDGEMENT, TESTNET_LIVE_ACKNOWLEDGEMENT,
      ),
      environment: network,
    }))));
  return {
    async challenge() {
      const { headers } = await post(port, cert, '/funding');
      return client.getPaymentRequiredResponse(name => headers[name.toLowerCase()]);
    },
    prepare: challenge => client.createPaymentPayload(challenge),
    pay: payment => post(port, cert, '/funding', client.encodePaymentSignatureHeader(payment)),
  };
}

test('two commands set up a provider and sell its grant', { timeout: 300_000 }, async t => {
  const sale = await createShop(t), { node, origin, port, shop, cert, setUp, run } = sale;
  await setUp();
  let provider = run();
  await provider.report(`Waiting for the payment at ${origin}/funding`);

  const buyer = createBuyer(sale), payment = await buyer.prepare(await buyer.challenge());
  assert.equal((await buyer.pay(payment)).statusCode, 202);
  // The network adds momentums while the provider waits.
  node.advance(10);
  const serving = await provider.report('Serving '), [, grantId] = serving.split(' ');

  const profile = JSON.parse(readFileSync(join(shop, 'provider.json'), 'utf8'));
  const { status, record } = JSON.parse((await lookUpGrant(profile, port, cert, payment)).body);
  assert.deepEqual([status, record.grantId, record.availableUnits], ['RECORDED', grantId, REQUESTS]);
  const serve = createServiceClient(port, cert), results = [];
  async function use(count) {
    for (let index = results.length; count > 0; index += 1, count -= 1) {
      const { statusCode, body } = await serve(serviceAuthorization(grantId, `request.${index}`));
      assert.equal(statusCode, 200);
      results.push(body);
    }
  }
  await use(60);

  // The provider command does not outlive its killed operator, and the next
  // start serves the rest of the grant.
  provider.kill('SIGKILL');
  assert.deepEqual(await provider.exit, ['SIGKILL', '']);
  provider = run();
  assert.equal(await provider.report('Serving '), serving);
  assert.equal((await serve(serviceAuthorization(grantId, 'request.0'))).body, results[0]);
  await use(REQUESTS - 60);
  assert.equal(new Set(results).size, REQUESTS);

  provider.kill('SIGTERM');
  await provider.report('Closed');
  assert.deepEqual(await provider.exit, [0, '']);
  const { grants } = readLedger(profile).ledger.state;
  assert.deepEqual(grants.map(({ consumedUnits, heldUnits }) => [consumedUnits, heldUnits]), [[REQUESTS, 0]]);
  assert.equal(node.published.length, 1);
});

test('a payment with enough confirmations at once needs no further check', { timeout: 120_000 }, async t => {
  const sale = await createShop(t), { node, setUp, run } = sale, buyer = createBuyer(sale);
  await setUp();
  const provider = run();
  await provider.report('Waiting for the payment');
  const paid = buyer.pay(await buyer.prepare(await buyer.challenge()));
  while (node.published.length === 0) await sleep(20);
  node.advance(10);
  const { statusCode, headers } = await paid;
  assert.equal(statusCode, 202);
  assert.notEqual(headers['payment-response'], undefined);
  await provider.report('Serving ');
  provider.kill('SIGTERM');
  assert.deepEqual(await provider.exit, [0, '']);
});

test('a sale continues when the provider stopped before or during the payment', { timeout: 300_000 }, async t => {
  const sale = await createShop(t), { node, port, cert, setUp, run } = sale, buyer = createBuyer(sale);
  await setUp();
  let provider = run();
  await provider.report('Waiting for the payment');
  const challenge = await buyer.challenge();
  provider.kill('SIGKILL');
  await provider.exit;

  // Nobody has paid yet. The offer is still the same.
  provider = run();
  await provider.report('Waiting for the payment');
  assert.deepEqual(await buyer.challenge(), challenge);
  // The provider sends the payment and stops before a momentum includes it.
  node.hold(true);
  const paid = assert.rejects(buyer.pay(await buyer.prepare(challenge)));
  while (node.published.length === 0) await sleep(20);
  provider.kill('SIGKILL');
  await paid;

  node.hold(false);
  provider = run();
  await provider.report('Continuing with the payment that was already accepted');
  await provider.report('The payment has too few confirmations');
  node.advance(10);
  const [, grantId] = (await provider.report('Serving ')).split(' ');
  assert.equal((await createServiceClient(port, cert)(serviceAuthorization(grantId, 'request.0'))).statusCode, 200);
  provider.kill('SIGTERM');
  assert.deepEqual(await provider.exit, [0, '']);
  assert.equal(node.published.length, 1);
});

test('a payment that never left the provider is sent after a restart, but not for an expired offer', { timeout: 300_000 }, async t => {
  for (const expires of [false, true]) {
    const sale = await createShop(t), { node, shop, setUp, run } = sale, buyer = createBuyer(sale);
    await setUp();
    const file = join(shop, 'provider.json'), profile = JSON.parse(readFileSync(file, 'utf8')), { terms } = profile.funding;
    if (expires) terms.expiresAt = Date.now() + 8_000;
    writeFileSync(file, canonicalJson(profile));
    let provider = run();
    await provider.report('Waiting for the payment');
    // The provider accepts the payment. Before it sends it, it cannot look it up.
    node.refuse('ledger.getAccountBlockByHash');
    assert.equal((await buyer.pay(await buyer.prepare(await buyer.challenge()))).statusCode, 503);
    provider.kill('SIGKILL');
    await provider.exit;
    assert.equal(node.published.length, 0);

    node.refuse(null);
    await sleep(expires ? Math.max(0, terms.expiresAt - Date.now()) : 0);
    provider = run();
    if (expires) {
      assert.deepEqual(await provider.exit, [
        1, 'Provider stopped: the offer expired before the payment was sent. Set up a new provider\n',
      ]);
      assert.equal(node.published.length, 0);
    } else {
      await provider.report('The payment has too few confirmations');
      assert.equal(node.published.length, 1);
      node.advance(10);
      await provider.report('Serving ');
      provider.kill('SIGTERM');
      assert.deepEqual(await provider.exit, [0, '']);
    }
  }
});

test('a sale continues when the node failed during the last check', { timeout: 300_000 }, async t => {
  const sale = await createShop(t), { node, port, cert, setUp, run } = sale, buyer = createBuyer(sale);
  await setUp();
  let provider = run();
  await provider.report('Waiting for the payment');
  assert.equal((await buyer.pay(await buyer.prepare(await buyer.challenge()))).statusCode, 202);
  // The observer finds enough confirmations. Then the provider asks the node for
  // its state before it looks the payment up, and gets an error.
  node.refuse('stats.syncInfo');
  node.advance(10);
  assert.deepEqual(await provider.exit, [
    1, 'Provider stopped: the provider command failed at RESUME. Start again to continue\n',
  ]);

  node.refuse(null);
  provider = run();
  const [, grantId] = (await provider.report('Serving ')).split(' ');
  assert.equal((await createServiceClient(port, cert)(serviceAuthorization(grantId, 'request.0'))).statusCode, 200);
  provider.kill('SIGTERM');
  assert.deepEqual(await provider.exit, [0, '']);
  assert.equal(node.published.length, 1);
});

test('mistakes in the settings are explained', { timeout: 120_000 }, async t => {
  const { setUp, run } = await createShop(t);
  const refused = stderr => ({ stderr: `Setup stopped: ${stderr}\n` });
  await assert.rejects(setUp({ payTo: `${PAYEE.slice(0, -1)}7` }), refused('The setting "payTo" must be a Zenon address'));
  await assert.rejects(setUp({ requests: 10 }), refused('The setting "requests" must be a number from 100 to 10000'));
  await assert.rejects(setUp({ confirmations: 1 }), refused('The setting "confirmations" must be a number from 2 to 30'));
  await assert.rejects(setUp({ discount: 1 }), refused('Unknown setting "discount"'));
  await setUp();
  const provider = run();
  await provider.report('Waiting for the payment');
  provider.kill('SIGINT');
  await provider.report('Closed');
  assert.deepEqual(await provider.exit, [0, '']);
});
