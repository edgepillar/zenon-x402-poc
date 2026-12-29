// Sets up a provider from a short settings file and lets one command sell its
// grant. The buyer uses its own command or the official x402 client. Only the
// Zenon node is synthetic, with Dynamic Plasma active as on the public testnet.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { appendFileSync, copyFileSync, cpSync, existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { request } from 'node:https';
import { connect, createServer as createNetServer } from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { x402Client, x402HTTPClient } from '@x402/core/client';
import * as sdk from 'znn-typescript-sdk';

import { canonicalJson } from '../src/canonical.js';
import { startOperatorProcess } from '../src/operator-process.js';
import { PrepaidBuyer } from '../src/prepaid-buyer.js';
import { ExactZenonScheme } from '../src/x402-exact-zenon-client-scheme.js';
import { ExactZenonClient } from '../src/zenon-payment.js';
import {
  OPERATOR_TRUST_ACKNOWLEDGEMENT, OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE,
  OPERATOR_TRUSTED_PUBLIC_TESTNET_PROFILE_NAME, TESTNET_LIVE_ACKNOWLEDGEMENT, selectOperatorTrustedTestnetPolicy,
} from '../src/zenon/operator-trusted-testnet-profile.js';
import {
  CAPABILITY_PUBLIC_KEY, PAYEE, REQUESTS, createServiceClient, createWorkspace, freePort, post, readLedger,
  serviceAuthorization,
} from '../test-support/issued-provider-native-fixture.mjs';
import { installCommand } from '../test-support/operator-command.mjs';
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
    requirement: { asset, amount: PRICE, payTo: PAYEE, extra: { zenonChain } }, dynamicPlasma: true,
  });
  const network = {
    ZENON_CHAIN_PROFILE_NAME: OPERATOR_TRUSTED_PUBLIC_TESTNET_PROFILE_NAME,
    ZENON_OPERATOR_TRUST_ACK: OPERATOR_TRUST_ACKNOWLEDGEMENT,
    ZENON_LIVE_ACK: TESTNET_LIVE_ACKNOWLEDGEMENT,
    ZENON_RPC_URL: node.rpcUrl,
  };
  const settings = join(directory, 'settings.json'), shop = join(directory, 'shop');
  return {
    node, network, directory, origin, port, shop, cert: tls.cert,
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
    /** Runs the buyer's command, which trusts the provider's certificate. */
    async buy(...args) {
      const { stdout } = await promisify(execFile)(process.execPath, [command('prepaid-buyer-cli.js'), ...args], {
        cwd: directory,
        env: { PATH: process.env.PATH, ...network, ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: certPath },
      });
      return stdout;
    },
    run(program = command('issued-provider-run-cli.js')) {
      const provider = spawn(process.execPath, [program, shop], {
        cwd: directory, env: { PATH: process.env.PATH }, stdio: ['ignore', 'pipe', 'pipe'],
      });
      t.after(() => { provider.kill('SIGKILL'); });
      const lines = createInterface({ input: provider.stdout })[Symbol.asyncIterator]();
      let errors = '';
      provider.stderr.setEncoding('utf8').on('data', text => { errors += text; });
      return {
        exit: new Promise(resolve => { provider.once('close', (code, signal) => resolve([signal ?? code, errors])); }),
        kill: signal => provider.kill(signal),
        /** Waits until the provider has started its command. Returns the shell around it, which leads its own process group. */
        async command() {
          for (;;) {
            const { stdout } = await promisify(execFile)('pgrep', ['-P', String(provider.pid)]).catch(() => ({ stdout: '' }));
            if (stdout !== '') return Number(stdout);
          }
        },
        async killCommand() { process.kill(-await this.command(), 'SIGKILL'); },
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
      salted: false,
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

test('a provider and a buyer trade 100 requests with their commands', { timeout: 300_000 }, async t => {
  const { node, directory, origin, shop, buy, setUp, run } = await createShop(t), wallet = join(directory, 'wallet');
  await setUp({ buyer: JSON.parse(await buy('create', wallet)) });
  let provider = run();
  await provider.report(`Waiting for the payment at ${origin}/funding`);

  node.answerAfter(() => sleep(20));
  const bought = buy('buy', wallet, join(shop, 'offer.json'), PRICE);
  while (node.published.length === 0) await sleep(20, undefined, { signal: t.signal });
  // The buyer does not wait for the first answer before it asks its other questions.
  const [asked] = node.rounds().filter(rounds => rounds.flat().includes('embedded.plasma.getRequiredPoWForAccountBlock'));
  assert.equal(asked[0].length, 4);
  // The network adds momentums while both sides wait.
  node.advance(10);
  const serving = await provider.report('Serving ');
  assert.match(await bought, /^Bought 100 requests\. 100 are left$/m);

  const results = () => readFileSync(join(wallet, 'results.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  await buy('use', wallet, '60');
  // The provider command does not outlive its killed operator, and the next
  // start serves the rest of the grant.
  provider.kill('SIGKILL');
  assert.deepEqual(await provider.exit, ['SIGKILL', '']);
  await assert.rejects(buy('use', wallet, '1'), /Nothing answers at 127/);
  // An older version could leave this file empty if the power failed.
  const pins = readFileSync(join(shop, 'recovery.json'), 'utf8');
  writeFileSync(join(shop, 'recovery.json'), '');
  provider = run();
  assert.equal(await provider.report('Serving '), serving);
  assert.equal(readFileSync(join(shop, 'recovery.json'), 'utf8'), pins);
  await buy('use', wallet, '40');
  const receipts = results();
  assert.deepEqual(receipts.map(({ requestId }) => requestId), Array.from({ length: REQUESTS }, (_, index) => `request.${index + 1}`));
  assert.equal(new Set(receipts.map(({ result }) => JSON.stringify(result))).size, REQUESTS);

  // Paying again sends the same payment, and a lost result costs nothing again.
  assert.match(await buy('buy', wallet, join(shop, 'offer.json'), PRICE), /^Bought 100 requests\. 0 are left$/m);
  writeFileSync(join(wallet, 'results.jsonl'), '');
  await buy('use', wallet, '3');
  assert.deepEqual(results(), receipts.slice(0, 3));
  writeFileSync(join(wallet, 'results.jsonl'), receipts.map(receipt => `${JSON.stringify(receipt)}\n`).join(''));
  await assert.rejects(buy('use', wallet, '1'), { stderr: 'Buyer stopped: all 100 requests are used. Buy another offer\n' });

  provider.kill('SIGTERM');
  await provider.report('Closed');
  assert.deepEqual(await provider.exit, [0, '']);
  const { grants } = readLedger(JSON.parse(readFileSync(join(shop, 'provider.json'), 'utf8'))).ledger.state;
  assert.deepEqual(grants.map(({ consumedUnits, heldUnits }) => [consumedUnits, heldUnits]), [[REQUESTS, 0]]);
  assert.equal(node.published.length, 1);
});

test('a buyer pays only for its own offer and never twice', { timeout: 300_000 }, async t => {
  const { node, directory, shop, buy, setUp, run } = await createShop(t);
  const [wallet, other] = ['wallet', 'other'].map(name => join(directory, name));
  await setUp({ buyer: JSON.parse(await buy('create', wallet)) });
  await buy('create', other);
  const provider = run();
  await provider.report('Waiting for the payment');
  const offerPath = join(shop, 'offer.json'), changedPath = join(directory, 'changed.json');
  const stopped = message => ({ stderr: `Buyer stopped: ${message}\n` });

  await assert.rejects(buy('buy', wallet, offerPath, String(PRICE - 1)), /This wallet has no limit for a token that the shop takes, or the price is higher/);
  await assert.rejects(buy('buy', other, offerPath, PRICE), stopped('the offer is for the key of another buyer'));
  writeFileSync(changedPath, JSON.stringify({ ...JSON.parse(readFileSync(offerPath, 'utf8')), requests: 2 * REQUESTS }));
  await assert.rejects(buy('buy', wallet, changedPath, PRICE), stopped('the provider asks for something else than its offer'));
  assert.equal(existsSync(join(wallet, 'payment.json')), false);

  // An empty wallet signs nothing.
  const paymentPath = join(wallet, 'payment.json');
  node.setBalance(0n);
  await assert.rejects(buy('buy', wallet, offerPath, PRICE), stopped(
    'The wallet does not have enough coins. docs/PUBLIC_TESTNET_PAYMENT.md shows how to get some for free',
  ));
  assert.equal(existsSync(paymentPath), false);

  // The money is gone when the provider looks, so it refuses the payment. The next one is new.
  node.setBalance(BigInt(PRICE));
  const refusal = assert.rejects(buy('buy', wallet, offerPath, PRICE), stopped(
    'the provider refused the payment: insufficient_payer_balance. Start again to sign a new one',
  ));
  while (!existsSync(paymentPath)) await sleep(1, undefined, { signal: t.signal });
  node.setBalance(0n);
  await refusal;
  assert.equal(existsSync(paymentPath), false);
  const refused = readdirSync(wallet).find(name => name.startsWith('refused-'));
  // If the network has a refused payment after all, the buyer keeps it.
  node.setBalance(BigInt(PRICE));
  node.publish(JSON.parse(readFileSync(join(wallet, refused), 'utf8')).payload.transaction);
  renameSync(join(wallet, refused), paymentPath);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await assert.rejects(buy('buy', wallet, offerPath, PRICE), stopped(
      'the provider refused the payment (stale_height), but the network has it. Do not pay again',
    ));
  }
  provider.kill('SIGTERM');
  assert.deepEqual(await provider.exit, [0, '']);
});

test('a payment with enough confirmations at once needs no further check', { timeout: 120_000 }, async t => {
  const sale = await createShop(t), { node, setUp, run } = sale, buyer = createBuyer(sale);
  await setUp();
  const provider = run();
  await provider.report('Waiting for the payment');
  const paid = buyer.pay(await buyer.prepare(await buyer.challenge()));
  while (node.published.length === 0) await sleep(20, undefined, { signal: t.signal });
  node.advance(10);
  const { statusCode, headers } = await paid;
  assert.equal(statusCode, 202);
  assert.notEqual(headers['payment-response'], undefined);
  await provider.report('Serving ');
  provider.kill('SIGTERM');
  assert.deepEqual(await provider.exit, [0, '']);
});

test('a provider sells on a full network, and also when it is far behind', { timeout: 180_000 }, async t => {
  const sale = await createShop(t), { node, port, cert, setUp, run } = sale, buyer = createBuyer(sale);
  // More does not fit into a momentum of the public testnet.
  node.setCrowd(2_800);
  await setUp();
  // The provider reads all momentums since its setup, up to 64 at a time.
  node.advance(100);
  const provider = run();
  await provider.report('Waiting for the payment');
  assert.equal((await buyer.pay(await buyer.prepare(await buyer.challenge()))).statusCode, 202);
  // A momentum arrives during each look at the chain.
  const momentums = setInterval(() => node.advance(1), 300);
  t.after(() => clearInterval(momentums));
  const [, grantId] = (await provider.report('Serving ')).split(' ');
  assert.equal((await createServiceClient(port, cert)(serviceAuthorization(grantId, 'request.0'))).statusCode, 200);
  provider.kill('SIGTERM');
  assert.deepEqual(await provider.exit, [0, '']);
  assert.equal(node.published.length, 1);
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
  while (node.published.length === 0) await sleep(20, undefined, { signal: t.signal });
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

test('a buyer waits while somebody starts the provider again', { timeout: 120_000 }, async t => {
  const { node, directory, shop, buy, setUp, run } = await createShop(t), wallet = join(directory, 'wallet');
  await setUp({ buyer: JSON.parse(await buy('create', wallet)) });
  let provider = run();
  await provider.report('Waiting for the payment');
  node.hold(true);
  const bought = buy('buy', wallet, join(shop, 'offer.json'), PRICE);
  while (node.published.length === 0) await sleep(20, undefined, { signal: t.signal });
  provider.kill('SIGKILL');
  await provider.exit;
  // Now nobody answers at its address.
  await sleep(6_000);
  node.hold(false);
  provider = run();
  await provider.report('The payment has too few confirmations');
  node.advance(10);
  assert.match(await bought, /^The provider does not answer\. Trying again\n[^]*^Bought 100 requests\. 100 are left$/m);

  // The same holds for the requests.
  provider.kill('SIGTERM');
  await provider.exit;
  const used = buy('use', wallet, '2');
  await sleep(2_000);
  provider = run();
  assert.match(await used, /^The provider does not answer\. Trying again\nrequest\.1 [^]*^request\.2 /m);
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
  const provider = run();
  await provider.report('Waiting for the payment');
  assert.equal((await buyer.pay(await buyer.prepare(await buyer.challenge()))).statusCode, 202);
  // The observer finds enough confirmations. Then the provider asks the node for
  // its state before it looks the payment up, and gets an error.
  node.refuse('stats.syncInfo');
  node.advance(10);
  // It goes on by itself, as soon as the node answers again.
  await provider.report('Interrupted: the provider command failed at RESUME. Continuing soon');
  await provider.report('Interrupted: the node did not answer: node_health_unavailable. Continuing soon');
  node.refuse(null);
  const [, grantId] = (await provider.report('Serving ')).split(' ');
  assert.equal((await createServiceClient(port, cert)(serviceAuthorization(grantId, 'request.0'))).statusCode, 200);
  provider.kill('SIGTERM');
  assert.deepEqual(await provider.exit, [0, '']);
  assert.equal(node.published.length, 1);
});

test('a sale goes on by itself after a lost answer, and after the end of the provider command', { timeout: 300_000 }, async t => {
  await Promise.all([
    // The provider checks the payment, so the buyer only has to send it again.
    ['ledger.getFrontierAccountBlock', false],
    // It has accepted the payment and wants to send it. Then the payment never arrives at the network.
    ['ledger.getAccountBlockByHash', true], ['ledger.publishRawTransaction', true],
  ].map(async ([method, isAccepted]) => {
    const { node, directory, port, shop, buy, setUp, run } = await createShop(t), wallet = join(directory, 'wallet');
    await setUp({ buyer: JSON.parse(await buy('create', wallet)) });
    const provider = run();
    await provider.report('Waiting for the payment');
    // Once the buyer has signed, the next question comes from the provider.
    node.lose(method, { arrives: false, closes: true, when: () => existsSync(join(wallet, 'payment.json')) });
    const bought = buy('buy', wallet, join(shop, 'offer.json'), PRICE);
    if (isAccepted) {
      await provider.report('Interrupted: the provider took the payment but could not send it. Continuing soon');
      assert.equal(node.published.length, 0);
      await provider.report('Continuing with the payment that was already accepted');
      // The provider holds its port, but it does not listen to buyers yet. A buyer that comes now has to go.
      const early = connect(port, '127.0.0.1').on('error', () => {});
      early.write('hello');
      await new Promise(resolve => { early.once('close', resolve); });
    }
    while (node.published.length === 0) await sleep(20, undefined, { signal: t.signal });
    assert.equal(node.isWaitingToLose(), false);
    node.advance(10);
    const serving = await provider.report('Serving ');
    assert.match(await bought, /^The provider could not take the payment yet\. Trying again$[^]*^Bought 100 requests\. 100 are left$/m);

    await provider.killCommand();
    await provider.report('Interrupted: the provider command ended. Continuing soon');
    // The next one ends as soon as it starts, or while it starts. The provider has other words for that.
    while (!await provider.killCommand().then(() => true, () => false)) await sleep(50, undefined, { signal: t.signal });
    assert.match(await provider.report('Interrupted: '), /^Interrupted: the provider command (ended|did not start)\. Continuing soon$/);
    assert.equal(await provider.report('Serving '), serving);
    await buy('use', wallet, '1');
    provider.kill('SIGTERM');
    assert.deepEqual(await provider.exit, [0, '']);
    assert.equal(node.published.length, 1);
  }));
});

test('a sale goes on after the network has lost its payment again', { timeout: 200_000 }, async t => {
  const sale = await createShop(t), { node, setUp, run } = sale, buyer = createBuyer(sale);
  await setUp();
  const provider = run();
  await provider.report('Waiting for the payment');
  const before = node.checkpoint().height, payment = await buyer.prepare(await buyer.challenge());
  assert.equal((await buyer.pay(payment)).statusCode, 202);
  // The network replaces the momentum with the payment, and the new one does not have it.
  node.fork(before, { loses: true });
  const clock = setInterval(() => node.advance(1), 200);
  t.after(() => clearInterval(clock));
  await provider.report('Interrupted: no momentum has the payment');
  await provider.report('Serving ');
  assert.deepEqual(node.published.map(({ hash }) => hash), [payment.payload.transaction.hash]);
  provider.kill('SIGTERM');
  assert.deepEqual(await provider.exit, [0, '']);
});

test('a sale starts once more if another program takes the port in between', { timeout: 120_000 }, async t => {
  const { directory, origin, port, shop, setUp, run } = await createShop(t), other = createNetServer();
  t.after(() => other.close());
  await setUp();
  const provider = run();
  // The sale has let go of the port for its command, and the command needs a moment to start.
  await provider.command();
  await new Promise((resolve, reject) => { other.once('error', reject).listen({ host: '127.0.0.1', port, exclusive: true }, resolve); });
  await provider.report('Interrupted: the provider command did not start');
  await new Promise(resolve => { other.close(resolve); });
  await provider.report(`Waiting for the payment at ${origin}/funding`);
  provider.kill('SIGTERM');
  await provider.report('Closed');
  assert.deepEqual(await provider.exit, [0, '']);

  // A mistake that stays ends the sale.
  writeFileSync(join(shop, 'tls-key.pem'), generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'pem', type: 'pkcs8' }));
  assert.deepEqual(await run().exit, [1, 'Provider stopped: the provider command did not start\n']);

  // The provider command checks every file of its installation.
  const copy = installCommand(join(directory, 'copy'), 'issued-provider');
  cpSync(command(''), join(copy, 'src'), { recursive: true });
  appendFileSync(join(copy, 'src/canonical.js'), '\n');
  const [code, errors] = await run(join(copy, 'src/issued-provider-run-cli.js')).exit;
  assert.equal(code, 1);
  assert.match(errors, /^Provider stopped: the files of this installation are not those of this version, .* Run "npm ci --ignore-scripts"\n$/);
});

test('a provider stops when its offer expires without a payment', { timeout: 120_000 }, async t => {
  const { shop, setUp, run } = await createShop(t), file = join(shop, 'provider.json');
  await setUp();
  const profile = JSON.parse(readFileSync(file, 'utf8'));
  const expired = [1, 'Provider stopped: the offer expired without a payment. Set up a new provider\n'];
  // Before the start, during it, while the provider waits, and at the next start.
  for (const milliseconds of [0, 300, 8_000]) {
    profile.funding.terms.expiresAt = Date.now() + milliseconds;
    writeFileSync(file, canonicalJson(profile));
    assert.deepEqual(await run().exit, expired, String(milliseconds));
  }
  assert.deepEqual(await run().exit, expired);
});

test('without a proxy, one visitor gets only a few connections', { timeout: 120_000 }, async t => {
  const { origin, port, cert, setUp, run } = await createShop(t);
  // As on a public address, but nobody else can connect.
  await setUp({ behindProxy: false });
  const provider = run();
  await provider.report('Waiting for the payment');
  const ask = () => new Promise(resolve => {
    request(`${origin}/funding`, { method: 'POST', ca: cert, agent: false }, reply => resolve(reply.resume().statusCode))
      .once('error', ({ code }) => resolve(code)).end();
  });
  const idle = Array.from({ length: 8 }, () => connect({ host: '127.0.0.1', port }));
  await Promise.all(idle.map(socket => new Promise(resolve => { socket.once('connect', resolve).on('error', () => {}); })));
  assert.equal(await ask(), 'ECONNRESET');
  idle[0].destroy();
  let status;
  while ((status = await ask()) === 'ECONNRESET') await sleep(50);
  assert.equal(status, 402);
  for (const socket of idle) socket.destroy();
  provider.kill('SIGTERM');
  await provider.report('Closed');
  assert.deepEqual(await provider.exit, [0, '']);
});

test('a buyer waits for a busy provider, but not after a refusal', { timeout: 60_000 }, async t => {
  const answers = [503, 503, 200, 403], seen = [];
  const server = createHttpServer((incoming, response) => {
    seen.push(incoming.headers.authorization);
    response.statusCode = answers.shift();
    response.end('{"code":"1"}');
  });
  await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => server.close());
  const { privateKey: capabilityKey } = generateKeyPairSync('ed25519');
  const offer = { resourceUrl: `http://127.0.0.1:${server.address().port}/funding` };
  const buyer = new PrepaidBuyer({ offer, client: null, capabilityKey });
  assert.deepEqual(await buyer.request('grant.1', 'request.1'), { code: '1' });
  // It was the same request each time, so it counts once.
  assert.deepEqual([seen.length, new Set(seen).size], [3, 1]);
  await assert.rejects(buyer.request('grant.1', 'request.2'), { message: 'the provider did not serve request.2 (403)', status: 403 });
  assert.equal(answers.length, 0);
});

test('mistakes in the settings are explained', { timeout: 120_000 }, async t => {
  const { directory, setUp, run } = await createShop(t);
  const refused = stderr => ({ stderr: `Setup stopped: ${stderr}\n` });
  await assert.rejects(setUp({ payTo: `${PAYEE.slice(0, -1)}7` }), refused('The setting "payTo" must be a Zenon address'));
  await assert.rejects(setUp({ requests: 10 }), refused('The setting "requests" must be a number from 100 to 10000'));
  await assert.rejects(setUp({ confirmations: 1 }), refused('The setting "confirmations" must be a number from 2 to 30'));
  await assert.rejects(setUp({ listen: 'localhost' }), refused('The setting "listen" must be an IP address of this computer'));
  await assert.rejects(setUp({ behindProxy: 'no' }), refused('The setting "behindProxy" must be true or false'));
  await assert.rejects(setUp({ discount: 1 }), refused('Unknown setting "discount"'));
  await setUp();
  const provider = run();
  await provider.report('Waiting for the payment');
  provider.kill('SIGINT');
  await provider.report('Closed');
  assert.deepEqual(await provider.exit, [0, '']);

  // The command itself refuses every other version of Node with this word.
  const entry = join(directory, 'refused.mjs');
  writeFileSync(entry, "console.error('ISSUED_PROVIDER_CONTEXT_REFUSED');");
  const { reply } = startOperatorProcess({ cwd: directory, entry, secretFlag: '--tls-fd', profile: {}, secret: '' });
  await assert.rejects(reply(), { message: `This needs Node.js 24 or 26 on Linux or macOS, and here is ${process.versions.node} on ${process.platform}` });
});
