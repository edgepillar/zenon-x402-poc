// Runs the simple commands as separate people would and pays over HTTPS: first
// `npm run server` with two buyers, then the official x402 server with the
// facilitator command, for single requests and for credits. Only the Zenon node is synthetic. Dynamic Plasma is active on
// it, as on the public testnet. The wallet is a public test key.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { get } from 'node:https';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { x402Client, x402HTTPClient } from '@x402/core/client';
import { HTTPFacilitatorClient } from '@x402/core/server';
import * as sdk from 'znn-typescript-sdk';

import { StoredZenonPayments } from '../src/stored-zenon-payments.js';
import { ExactZenonScheme } from '../src/x402-exact-zenon-client-scheme.js';
import { ExactZenonClient } from '../src/zenon-payment.js';
import {
  OPERATOR_TRUST_ACKNOWLEDGEMENT, OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE,
  OPERATOR_TRUSTED_PUBLIC_TESTNET_PROFILE_NAME, TESTNET_LIVE_ACKNOWLEDGEMENT, selectOperatorTrustedTestnetPolicy,
} from '../src/zenon/operator-trusted-testnet-profile.js';
import { PAYEE, createWorkspace, freePort } from '../test-support/issued-provider-native-fixture.mjs';
import { startNode } from '../test-support/synthetic-zenon-node.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const network = 'zenon:testnet', asset = sdk.ZNN_ZTS.toString();
const { mnemonic } = sdk.KeyStore.fromEntropy('42'.repeat(32));
const payer = sdk.KeyStore.fromMnemonic(mnemonic).getKeyPair(0).getAddress().toString();

/** A node, a certificate and a copy of the commands below the folder in which they start, like an installed package. */
async function createLab(t, { empty = false } = {}) {
  const { directory, certPath, keyPath, tls } = createWorkspace(t);
  const node = await startNode(t, tls, {
    requirement: { asset, amount: '1', payTo: PAYEE, extra: { zenonChain: OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE } },
    dynamicPlasma: true,
    empty,
  });
  const home = join(directory, 'package');
  for (const name of ['src', 'examples']) cpSync(join(ROOT, name), join(home, name), { recursive: true });
  symlinkSync(join(ROOT, 'node_modules'), join(home, 'node_modules'));
  const settings = {
    PAYMENT_MODE: 'zenon',
    ZENON_CHAIN_PROFILE_NAME: OPERATOR_TRUSTED_PUBLIC_TESTNET_PROFILE_NAME,
    ZENON_OPERATOR_TRUST_ACK: OPERATOR_TRUST_ACKNOWLEDGEMENT,
    ZENON_LIVE_ACK: TESTNET_LIVE_ACKNOWLEDGEMENT,
    ZENON_RPC_URL: node.rpcUrl,
  };
  return {
    node, directory, tls, certPath, settings, server: { ZENON_PAY_TO: PAYEE, TLS_CERT_FILE: certPath, TLS_KEY_FILE: keyPath },
    start(file, args, env) {
      const child = spawn(process.execPath, [join(home, file), ...args], {
        cwd: directory, env: { PATH: process.env.PATH, ...settings, ...env }, stdio: ['ignore', 'pipe', 'inherit'], detached: true,
      });
      // It leads a group of its own, with everything that it starts.
      t.after(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* All of them have ended. */ } });
      const lines = createInterface({ input: child.stdout }), exit = new Promise(resolve => { child.once('close', resolve); });
      return {
        lines, exit,
        async ready(line) {
          for await (const text of lines) if (text.startsWith(line)) break;
          child.stdout.resume();
        },
        async stop() {
          child.kill('SIGTERM');
          assert.equal(await exit, 0);
        },
        async kill() {
          child.kill('SIGKILL');
          await exit;
        },
        /** Ctrl-C in a terminal also reaches the commands that this one has started. */
        async interrupt() {
          process.kill(-child.pid, 'SIGINT');
          await exit;
        },
        /** Everything that it prints until it ends by itself. `onLine` sees each line at once. */
        async output(onLine = () => {}) {
          const output = [];
          for await (const line of lines) {
            onLine(line);
            output.push(line);
          }
          assert.equal(await exit, 0, output.join('\n'));
          return output;
        },
      };
    },
  };
}

const BUYERS = ['src/buyer-cli.js', 'examples/official-client.mjs'];

for (const script of BUYERS) test(`${script} pays the simple server over HTTPS`, { timeout: 120_000 }, async t => {
  const { node, certPath, server: settings, start } = await createLab(t), port = await freePort();
  const server = start('src/server-cli.js', [], { PORT: String(port), ...settings });
  await server.ready('Zenon resource server listening.');

  const env = { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: certPath, ZENON_DAILY_LIMIT: '1' };
  const buy = (...args) => start(script, [`https://127.0.0.1:${port}/paid`, ...args], env);
  assert.equal(await buy('0').exit, 1);
  assert.equal(node.published.length, 0);
  const output = await buy().output();
  assert.equal(output.includes('HTTP status: 200'), true, output.join('\n'));
  // The limit for this day is used up.
  assert.equal(await buy().exit, 1);
  const [{ hash }] = node.published;
  assert.deepEqual(node.published.map(({ address, toAddress, amount }) => [address, toAddress, amount]), [[payer, PAYEE, '1']]);
  if (script.startsWith('examples/')) {
    const { success, transaction } = JSON.parse(output.find(line => line.startsWith('Receipt: ')).slice(9));
    assert.deepEqual([success, transaction], [true, hash]);
  }
  await server.stop();
});

for (const script of BUYERS) test(`${script} never pays twice, also when it is stopped`, { timeout: 120_000 }, async t => {
  const { node, directory, certPath, server: settings, start } = await createLab(t), port = await freePort();
  const server = start('src/server-cli.js', [], { PORT: String(port), ...settings });
  await server.ready('Zenon resource server listening.');
  const buy = () => start(script, [`https://127.0.0.1:${port}/paid`], { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: certPath });
  const unfinished = () => readdirSync(join(directory, '.runtime', 'payments'));

  // Nobody took the first payment, so the next start may sign another one.
  node.setBalance(0n);
  const refused = await buy().output();
  assert.equal(refused.includes('HTTP status: 402'), true, refused.join('\n'));
  assert.deepEqual([node.published.length, unfinished()], [0, []]);
  node.setBalance(1n);

  // The network has the payment, but no momentum includes it yet.
  node.hold(true);
  const stopped = buy();
  while (node.published.length === 0) await sleep(50);
  await stopped.kill();
  assert.equal(unfinished().length, 1);
  node.hold(false);
  const output = await buy().output();
  assert.equal(output.includes('HTTP status: 200'), true, output.join('\n'));
  assert.equal(node.published.length, 1);
  assert.deepEqual(unfinished(), []);
  await server.stop();
});

/** Each account is another buyer. */
const createWallet = ({ settings }, accountIndex = 0) => new ExactZenonClient({
  mnemonic,
  accountIndex,
  environment: settings,
  operatorTrustedChainPolicy: selectOperatorTrustedTestnetPolicy(
    OPERATOR_TRUSTED_PUBLIC_TESTNET_PROFILE_NAME, OPERATOR_TRUST_ACKNOWLEDGEMENT, TESTNET_LIVE_ACKNOWLEDGEMENT,
  ),
});

/** The official client in this process. */
async function preparePayment(lab, url, wallet = createWallet(lab)) {
  const { tls } = lab;
  const ask = (address, headers = {}) => new Promise((resolve, reject) => {
    get(address, { ca: tls.cert, agent: false, headers }, async reply => {
      const body = (await reply.toArray()).join('');
      resolve({ status: reply.statusCode, header: name => reply.headers[name.toLowerCase()], body });
    }).once('error', reject);
  });
  const client = new x402HTTPClient(new x402Client()
    .setSpendControls({ allowedAssets: [{ network, asset, maxAmountPerPayment: '1' }] })
    .register(network, new ExactZenonScheme(wallet)));
  const unpaid = await ask(url);
  assert.equal(unpaid.status, 402);
  const payment = await client.createPaymentPayload(client.getPaymentRequiredResponse(unpaid.header));
  /** Sends the same payment to an address of the seller. */
  async function pay(address = url, sent = payment) {
    const { status, header, body } = await ask(address, client.encodePaymentSignatureHeader(sent));
    const { settleResponse } = await client.processPaymentResult(sent, header, status);
    const { success, transaction, errorReason, errorMessage } = settleResponse;
    return { status, success, transaction, reason: errorReason, message: errorMessage, ...(success ? { body } : {}) };
  }
  return { payment, pay };
}

test('payments do not wait for each other, and a node that is away stops none for good', { timeout: 120_000 }, async t => {
  const lab = await createLab(t), { node, start } = lab;
  const [PORT, FACILITATOR_PORT] = (await Promise.all([freePort(), freePort()])).map(String), url = `https://127.0.0.1:${PORT}/paid`;
  const facilitator = start('src/facilitator-cli.js', [], { FACILITATOR_PORT, ZENON_RPC_TIMEOUT_MS: '1000' });
  await facilitator.ready('x402 facilitator listening');
  const seller = start('examples/official-server.mjs', [], { PORT, FACILITATOR_PORT, ...lab.server });
  await seller.ready('Selling ');
  const buyers = [];
  for (const account of [0, 1]) buyers.push(await preparePayment(lab, url, createWallet(lab, account)));

  node.pause(true);
  for (const { pay } of buyers) assert.equal((await pay()).reason, 'unexpected_settle_error');
  node.pause(false);
  // The network has both payments before a momentum includes one of them.
  node.hold(true);
  const replies = buyers.map(({ pay }) => pay());
  while (node.published.length < 2) await sleep(50);
  node.hold(false);
  for (const { status, success } of await Promise.all(replies)) assert.deepEqual([status, success], [200, true]);
  assert.equal(new Set(node.published.map(({ address }) => address)).size, 2);

  // The payments of one account build on each other. A program may still ask for several at once.
  const wallet = new StoredZenonPayments(createWallet(lab, 2), { folder: join(lab.directory, 'wallet') });
  const outcomes = await Promise.all(['a', 'b', 'c'].map(async name => {
    const { pay } = await preparePayment(lab, `${url}?for=${name}`, wallet);
    return (await pay()).status;
  }));
  assert.deepEqual(outcomes, [200, 200, 200]);
  assert.equal(node.published.length, 5);
  await seller.stop();
  await facilitator.stop();
});

for (const script of BUYERS) test(`${script} waits until the official server has enough confirmations`, { timeout: 120_000 }, async t => {
  const { node, certPath, server: settings, start } = await createLab(t);
  const [PORT, FACILITATOR_PORT] = (await Promise.all([freePort(), freePort()])).map(String);
  const facilitator = start('src/facilitator-cli.js', [], { FACILITATOR_PORT });
  await facilitator.ready('x402 facilitator listening');
  const seller = start('examples/official-server.mjs', [], {
    PORT, FACILITATOR_PORT, ZENON_MINIMUM_MOMENTUM_CONFIRMATIONS: '3', ...settings,
  });
  await seller.ready('Selling ');
  const buyer = start(script, [`https://127.0.0.1:${PORT}/paid`], { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: certPath });
  const output = await buyer.output(line => { if (line === 'Waiting for the network') node.advance(3); });
  assert.equal(output.includes('Waiting for the network') && output.includes('HTTP status: 200'), true, output.join('\n'));
  assert.equal(node.published.length, 1);
  await seller.stop();
  await facilitator.stop();
});

test('the official x402 server sells for ZNN through the facilitator command', { timeout: 120_000 }, async t => {
  const lab = await createLab(t), { node, directory, start } = lab;
  const [PORT, FACILITATOR_PORT] = (await Promise.all([freePort(), freePort()])).map(String), url = `https://127.0.0.1:${PORT}/paid`;
  const startFacilitator = async () => {
    const started = start('src/facilitator-cli.js', [], { FACILITATOR_PORT });
    await started.ready('x402 facilitator listening');
    return started;
  };
  let facilitator = await startFacilitator();
  const startSeller = async () => {
    const started = start('examples/official-server.mjs', [], {
      PORT, FACILITATOR_PORT, ZENON_MAX_TIMEOUT_SECONDS: '2', ZENON_MINIMUM_MOMENTUM_CONFIRMATIONS: '3', ...lab.server,
    });
    await started.ready('Selling ');
    return started;
  };
  let seller = await startSeller();
  const { payment, pay } = await preparePayment(lab, url);

  const service = new HTTPFacilitatorClient({ url: `http://127.0.0.1:${FACILITATOR_PORT}` });
  node.setBalance(0n);
  const { isValid, invalidReason, invalidMessage } = await service.verify(payment, payment.accepted);
  assert.deepEqual([isValid, invalidReason, invalidMessage], [false, 'insufficient_funds', 'insufficient_payer_balance']);
  node.setBalance(1n);
  const verified = await service.verify(payment, payment.accepted);
  assert.deepEqual([verified.isValid, verified.payer], [true, payer]);

  const { hash: transaction } = payment.payload.transaction;
  const refused = (reason, message = reason) => ({ status: 402, success: false, transaction: '', reason, message });
  const pending = message => ({ ...refused('settlement_pending', message), transaction });
  assert.deepEqual(await pay(`${url}?for=another`), refused('invalid_exact_zenon_resource_mismatch'));
  assert.equal(node.published.length, 0);
  // Until enough momentums confirm the payment, the buyer sends the same one again.
  node.hold(true);
  const connections = node.connections();
  assert.deepEqual(await pay(url), pending('momentum_inclusion_timeout'));
  assert.equal(node.connections() - connections, 1);
  node.hold(false);
  node.advance(1);
  assert.deepEqual(await pay(url), pending('momentum_confirmation_threshold_pending'));
  // Now everybody can copy the block from the network. Only the buyer knows its salt.
  const { salt, ...copied } = payment.payload, present = payload => pay(url, { ...payment, payload });
  assert.deepEqual(await present(copied), refused('invalid_payload', 'malformed_payment_without_salt'));
  assert.deepEqual(await present({ ...copied, salt: '0'.repeat(64) }), refused('invalid_exact_zenon_intent_mismatch', 'intent_mismatch'));
  node.advance(2);
  // The facilitator lets the payment succeed once. The seller gives its buyer the same
  // reply as often as they ask, also after both have started again.
  const [paid, ...others] = await Promise.all([pay(url), pay(url)]);
  const { message } = JSON.parse(paid.body);
  assert.deepEqual(paid, { status: 200, success: true, transaction, reason: undefined, message: undefined, body: paid.body });
  assert.equal(message, 'Paid with Zenon');
  await Promise.all([facilitator.stop(), seller.stop()]);
  facilitator = await startFacilitator();
  seller = await startSeller();
  others.push(await pay(url));
  assert.deepEqual(others, [paid, paid]);
  const { success, errorReason } = await service.settle(payment, payment.accepted);
  assert.deepEqual([success, errorReason], [false, 'duplicate_settlement']);
  // Without its journal, the facilitator still finds the payment on the network.
  await facilitator.stop();
  rmSync(join(directory, '.runtime', 'facilitator'), { recursive: true });
  facilitator = await startFacilitator();
  assert.deepEqual(await pay(url), refused('invalid_exact_zenon_chain_state', 'payment_already_on_network'));
  assert.deepEqual(node.published.map(({ hash }) => hash), [transaction]);
  await seller.stop();
  await facilitator.stop();
});

test('one payment buys many requests, also when its first reply is lost', { timeout: 120_000 }, async t => {
  const { node, directory, certPath, server: settings, start } = await createLab(t);
  const [PORT, FACILITATOR_PORT] = (await Promise.all([freePort(), freePort()])).map(String), origin = `https://127.0.0.1:${PORT}`;
  const facilitator = start('src/facilitator-cli.js', [], { FACILITATOR_PORT });
  await facilitator.ready('x402 facilitator listening');
  const openShop = async () => {
    const shop = start('examples/credits-server.mjs', [], { PORT, FACILITATOR_PORT, CREDIT_REQUESTS: '2', ...settings });
    await shop.ready('Selling ');
    return shop;
  };
  const run = (...args) => start('examples/credits-client.mjs', args, { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: certPath });
  const buy = () => run('buy', `${origin}/credits`, 'credit.json'), use = about => run('use', 'credit.json', `${origin}/report?about=${about}`).output();

  // The seller stops after the network has the payment.
  let shop = await openShop();
  node.hold(true);
  const buyer = buy();
  while (node.published.length === 0) await sleep(50);
  await shop.kill();
  node.hold(false);
  assert.equal(await buyer.exit, 1);
  shop = await openShop();
  assert.deepEqual((await buy().output()).slice(-1), ['Bought 2 requests. 2 are left']);
  assert.equal(node.published.length, 1);
  assert.deepEqual(readdirSync(join(directory, '.runtime', 'payments')), []);

  for (const about of ['one', 'two']) {
    const [line] = await use(about);
    assert.equal(line.startsWith(`200 {"about":"${about}",`), true, line);
  }
  assert.deepEqual(await use('three'), ['402 {"error":"no_requests_left"}']);
  await shop.stop();
  await facilitator.stop();
});

test('the first payment needs only coins from the faucet', { timeout: 120_000 }, async t => {
  const { node, directory, start } = await createLab(t, { empty: true });
  const begin = () => start('examples/first-payment.mjs', [], {}), pay = onLine => begin().output(onLine);
  let account;
  const output = await pay(line => {
    [account = undefined] = /z1\w{38}/.exec(line) ?? [account];
    if (line === 'Waiting for the coins') for (const amount of ['5', '1050000000']) node.give(account, amount);
  });
  assert.deepEqual(output.filter(line => /^(Receiving|The wallet has|Paying)/.test(line)).map(line => line.split(/ for |\. /)[0]), [
    'Receiving 0.00000005 ZNN', 'Receiving 10.5 ZNN', 'The wallet has 10.50000005 ZNN', 'Paying 0.001 ZNN',
  ]);
  const { transaction, payer: from, payTo, amount } = JSON.parse(readFileSync(join(directory, '.runtime', 'first-payment', 'receipt.json'), 'utf8'));
  assert.equal(output.includes(`  https://explorer.testnet.zenon.info/transaction/${transaction}`), true, output.join('\n'));
  assert.deepEqual(node.published.map(({ blockType, address }) => [blockType, address]), [[3, account], [3, account], [2, account]]);
  const { hash, toAddress, amount: paid } = node.published[2];
  assert.deepEqual([hash, from, toAddress, paid], [transaction, account, payTo, amount]);
  assert.notEqual(payTo, account);

  // The next one needs no more coins. Stopped in the middle, it continues with the same payment.
  node.hold(true);
  const stopped = begin();
  while (node.published.length < 4) await sleep(50);
  await stopped.interrupt();
  node.hold(false);
  const { hash: next } = node.published[3];
  assert.equal((await pay()).includes(`  https://explorer.testnet.zenon.info/transaction/${next}`), true);
  assert.equal(node.published.length, 4);
});
