// Runs the simple commands as separate people would and pays over HTTPS: first
// `npm run server` with two buyers, then the official x402 server with the facilitator
// command, for single requests and for credits. Only the Zenon node is synthetic.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { get } from 'node:https';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseEnv } from 'node:util';
import { x402Client, x402HTTPClient } from '@x402/core/client';
import { HTTPFacilitatorClient } from '@x402/core/server';
import * as sdk from 'znn-typescript-sdk';

import { paymentIntentDigest } from '../src/canonical.js';
import { readPurchases } from '../src/purchases.js';
import { StoredZenonPayments } from '../src/stored-zenon-payments.js';
import { ExactZenonScheme } from '../src/x402-exact-zenon-client-scheme.js';
import { ExactZenonClient } from '../src/zenon-payment.js';
import { selectOperatorTrustedExecutionPolicy } from '../src/zenon/operator-trusted-execution-policy-selector.js';
import { asset, createLab, mnemonic, network } from '../test-support/command-lab.mjs';
import { PAYEE, freePort, isPrivate } from '../test-support/workspace.mjs';

const payer = sdk.KeyStore.fromMnemonic(mnemonic).getKeyPair(0).getAddress().toString();

const BUYERS = ['src/buyer-cli.js', 'examples/official-client.mjs'];
/** What a wallet has paid for. The line that it keeps proves which offer each block on the network pays for. */
function purchasesOf(node, folder) {
  const lines = readFileSync(join(folder, 'purchases.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line).payment);
  assert.deepEqual(
    lines.map(({ x402Version, resource, accepted, payload: { salt } }) => paymentIntentDigest({ x402Version, resource }, accepted, salt)),
    node.published.map(({ data }) => Buffer.from(data, 'base64').toString('hex')),
  );
  return readPurchases(folder).map(({ outcome, transaction }) => [outcome, transaction]);
}

test('the commands trade with the settings of the public testnet', { timeout: 120_000 }, async t => {
  const { node, certPath, server, start } = await createLab(t, { isPublic: true });
  const [PORT, OTHER_PORT, FACILITATOR_PORT] = (await Promise.all([freePort(), freePort(), freePort()])).map(String);
  await start('src/facilitator-cli.js', [], { FACILITATOR_PORT }).ready('x402 facilitator listening');
  await start('examples/official-server.mjs', [], { PORT, FACILITATOR_PORT, ...server }).ready('Selling ');
  await start('src/server-cli.js', [], { PORT: OTHER_PORT, ...server }).ready('Zenon resource server listening.');
  const env = { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: certPath };
  // The second server does not tell its buyers what its node says.
  for (const [port, ...more] of [[PORT], [OTHER_PORT, 'The shop refuses a payment without coins, but does not say whether its Zenon node answers']]) {
    const lines = await start('examples/check-shop.mjs', [`https://127.0.0.1:${port}/paid`], { NODE_EXTRA_CA_CERTS: certPath }).output();
    assert.deepEqual(lines, [`Price: 0.00000001 ZNN, paid to ${PAYEE}`, ...more, 'Buyers on the public testnet can pay here']);
  }
  const paid = await start('examples/official-client.mjs', [`https://127.0.0.1:${PORT}/paid`], env).output();
  assert(paid.some(line => line.includes('Paid with Zenon')), paid.join('\n'));
  assert((await start('src/buyer-cli.js', [`https://127.0.0.1:${OTHER_PORT}/paid`], env).output()).includes('HTTP status: 200'));
  assert.deepEqual(node.published.map(({ chainIdentifier }) => chainIdentifier), [73_404, 73_404]);
});

for (const script of BUYERS) test(`${script} pays the simple server over HTTPS`, { timeout: 120_000 }, async t => {
  const { node, certPath, server: settings, start } = await createLab(t), port = await freePort();
  const server = start('src/server-cli.js', [], { PORT: String(port), ...settings });
  await server.ready('Zenon resource server listening.');

  const env = { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: certPath, ZENON_DAILY_LIMIT: '1' };
  const buy = (...args) => start(script, [`https://127.0.0.1:${port}/paid`, ...args], env);
  assert.equal(await buy('0').exit, 1);
  assert.equal(node.published.length, 0);
  node.answerAfter(() => sleep(50));
  const output = await buy().output();
  assert.equal(output.includes('HTTP status: 200'), true, output.join('\n'));
  // Neither program waits for the first answer before it asks its other questions.
  assert.deepEqual(node.rounds().map(([first]) => first.length), [4, 9]);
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
  const { node, directory, certPath, server: settings, start, waitUntil } = await createLab(t), port = await freePort();
  const server = start('src/server-cli.js', [], { PORT: String(port), ...settings });
  await server.ready('Zenon resource server listening.');
  const buy = () => start(script, [`https://127.0.0.1:${port}/paid`], { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: certPath });
  const folder = join(directory, '.runtime', 'payments');
  const unfinished = () => readdirSync(folder).filter(name => name.endsWith('.json'));

  // Without the money there is no payment, and no proof of work for one.
  node.setBalance(0n);
  assert.match(await buy().failure(), /The wallet does not have enough coins/);
  assert.deepEqual([node.published.length, unfinished()], [0, []]);
  node.setBalance(1n);

  // The network has the payment, but no momentum includes it yet.
  node.hold(true);
  const stopped = buy();
  await waitUntil(() => node.published.length > 0);
  await stopped.kill();
  assert.equal(unfinished().length, 1);
  assert.deepEqual(readPurchases(folder).map(({ outcome }) => outcome), ['open']);
  node.hold(false);
  const output = await buy().output();
  assert.equal(output.includes('HTTP status: 200'), true, output.join('\n'));
  assert.equal(node.published.length, 1);
  assert.deepEqual(unfinished(), []);
  assert.deepEqual(purchasesOf(node, folder), [['paid', node.published[0].hash]]);
  await server.stop();
});

/** Each account is another buyer. */
function createWallet({ settings }, accountIndex = 0) {
  const { policy, rpcUrl } = selectOperatorTrustedExecutionPolicy(settings);
  return new ExactZenonClient({ mnemonic, accountIndex, environment: settings, operatorTrustedChainPolicy: policy, rpcUrl });
}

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
  const lab = await createLab(t), { node, start, waitUntil } = lab;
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
  await waitUntil(() => node.published.length === 2);
  node.hold(false);
  for (const { status, success } of await Promise.all(replies)) assert.deepEqual([status, success], [200, true]);
  assert.equal(new Set(node.published.map(({ address }) => address)).size, 2);

  // The payments of one account build on each other. A program may still ask for several at
  // once. Each request has a payment of its own, also if two have the same address.
  const wallet = new StoredZenonPayments(createWallet(lab, 2), { folder: join(lab.directory, 'wallet') });
  const outcomes = await Promise.all(['a', 'a', 'b'].map(async name => {
    const { pay } = await preparePayment(lab, `${url}?for=${name}`, wallet);
    return pay();
  }));
  assert.deepEqual(outcomes.map(({ status }) => status), [200, 200, 200]);
  assert.deepEqual(outcomes.map(({ transaction }) => transaction).sort(), node.published.slice(2).map(({ hash }) => hash).sort());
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
  // A buyer waits before the next try. The same question right after such an answer comes from a server that asks twice.
  await sleep(1_000);
  assert.deepEqual(await pay(url), pending('momentum_confirmation_threshold_pending'));
  // Now everybody can copy the block from the network. Only the buyer knows its salt.
  const { salt, ...copied } = payment.payload, present = payload => pay(url, { ...payment, payload });
  assert.deepEqual(await present(copied), refused('invalid_payload', 'malformed_payment_without_salt'));
  assert.deepEqual(await present({ ...copied, salt: '0'.repeat(64) }), refused('invalid_exact_zenon_intent_mismatch', 'intent_mismatch'));
  node.advance(2);
  await sleep(1_000);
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
  const { node, directory, certPath, server: settings, start, waitUntil } = await createLab(t);
  const [PORT, FACILITATOR_PORT] = (await Promise.all([freePort(), freePort()])).map(String), origin = `https://127.0.0.1:${PORT}`;
  const facilitator = start('src/facilitator-cli.js', [], { FACILITATOR_PORT });
  await facilitator.ready('x402 facilitator listening');
  const openShop = async () => {
    const shop = start('examples/credits-server.mjs', [], { PORT, FACILITATOR_PORT, CREDIT_REQUESTS: '2', ...settings });
    await shop.ready('Selling ');
    return shop;
  };
  const ask = (about, limits) => start(
    'examples/credits-client.mjs', [`${origin}/credits`, `${origin}/report?about=${about}`],
    { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: certPath, ...limits },
  );
  const about = async (...values) => assert.match((await ask(...values).output()).at(-1), new RegExp(`^200 {"about":"${values[0]}",`));

  // The seller stops after the network has the payment, and the buyer is stopped too.
  let shop = await openShop();
  node.hold(true);
  const buyer = ask('one');
  await waitUntil(() => node.published.length > 0);
  await Promise.all([shop.kill(), buyer.kill()]);
  node.hold(false);
  shop = await openShop();
  await about('one');
  await about('two');
  assert.equal(node.published.length, 1);
  assert.deepEqual(purchasesOf(node, join(directory, '.runtime', 'payments')), [['paid', node.published[0].hash]]);

  // The credit is used up. The next request buys another one, but only within the limits.
  assert.match(await ask('three', { ZENON_DAILY_LIMIT: '0' }).failure(), /Stopped: The price is 0\.00000001 ZNN, and 0\.00000001 ZNN of the 0 ZNN for 24 hours.*, and ZENON_DAILY_LIMIT the one for 24 hours\.$/m);
  await about('three');
  assert.equal(node.published.length, 2);
  await shop.stop();
  await facilitator.stop();
});

test('the first payment needs only coins from the faucet', { timeout: 120_000 }, async t => {
  const { node, directory, start, waitUntil } = await createLab(t, { empty: true });
  const begin = () => start('examples/first-payment.mjs', [], {}), pay = onLine => begin().output(onLine);
  let account;
  const output = await pay(line => {
    [account = undefined] = /z1\w{38}/.exec(line) ?? [account];
    if (line === 'Waiting for the coins') node.give(account, '5');
    // These are not enough.
    if (line.startsWith('Receiving 0.00000005 ZNN')) node.give(account, '1050000000');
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
  await waitUntil(() => node.published.length === 4);
  await stopped.interrupt();
  node.hold(false);
  const { hash: next } = node.published[3];
  assert.equal((await pay()).includes(`  https://explorer.testnet.zenon.info/transaction/${next}`), true);
  assert.equal(node.published.length, 4);
});

test('the wallet command receives coins, and fused QSR replaces the proof of work', { timeout: 120_000 }, async t => {
  const { node, directory, start, certPath, server } = await createLab(t, { empty: true, isPublic: true }), PORT = String(await freePort());
  const wallet = (...args) => start('examples/wallet.mjs', args, { ZENON_MNEMONIC: mnemonic });
  const wait = 'This can take a minute', advice = 'With 12 fused QSR, one payment at a time needs no proof of work';
  assert.match(await wallet('fuse', '9').failure(), /^Stopped: Usage: /m);

  // A new wallet needs no network. Its words are in a file that only its owner can read.
  const [made] = await wallet('create', 'new.env').output(), file = join(directory, 'new.env');
  const { ZENON_MNEMONIC: words } = parseEnv(readFileSync(file, 'utf8'));
  assert.equal(made, `The new wallet is in new.env. Its address: ${sdk.KeyStore.fromMnemonic(words).getKeyPair(0).getAddress()}`);
  assert.equal(isPrivate(file), true);
  assert.match(await wallet('create', 'new.env').failure(), /^Stopped: The file .*new\.env exists already$/m);
  assert.equal(parseEnv(readFileSync(file, 'utf8')).ZENON_MNEMONIC, words);
  assert.deepEqual(await wallet().output(), [`Address: ${payer}`, 'Balance: 0 ZNN and 0 QSR', 'Fused: 0 QSR', advice]);

  for (const amount of ['100000000', '50000000']) node.give(payer, amount);
  node.give(payer, '2000000000', sdk.QSR_ZTS.toString());
  assert.deepEqual((await wallet('fuse', '12').output()).slice(1), [
    `Receiving 1.5 ZNN and 20 QSR in 3 transfers. ${wait}`, `Fusing 12 QSR. ${wait}`, 'Balance: 1.5 ZNN and 8 QSR', 'Fused: 12 QSR',
  ]);
  // The Plasma is for this wallet, not for another one.
  assert.deepEqual(Buffer.from(node.published[3].data, 'base64').subarray(-20), sdk.Address.parse(payer).getBytes());
  assert.match(await wallet('fuse', '10').failure(), /^Stopped: The wallet has only 8 QSR$/m);

  const shop = start('examples/official-server.mjs', [], { PORT, ...server });
  await shop.ready('Selling ');
  await start('src/buyer-cli.js', [`https://127.0.0.1:${PORT}/paid`], { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: certPath }).output();
  await shop.stop();
  assert.deepEqual(node.published.map(({ difficulty }) => difficulty > 0), [true, true, true, true, false]);

  const [first, ...rest] = await wallet('purchases').output();
  assert.match(first, new RegExp(`^20\\d\\d-\\d\\d-\\d\\d \\d\\d:\\d\\d:\\d\\d  paid 0.00000001 ZNN for https://127.0.0.1:${PORT}/paid$`));
  assert.deepEqual(rest, [
    '  One JSON document', `  https://explorer.testnet.zenon.info/transaction/${node.published[4].hash}`, 'Paid: 0.00000001 ZNN',
  ]);
  // A seller chooses the texts of an offer. They do not control the terminal.
  const other = join(directory, 'other'), accepted = { amount: '7', asset: 'zts1other', payTo: PAYEE };
  const payment = { resource: { url: 'mcp://tool/a\u001b[2J', description: '\u202egnp.exe' }, accepted, payload: { transaction: { hash: '1' } } };
  mkdirSync(other);
  writeFileSync(join(other, 'unfinished.json'), JSON.stringify(payment));
  assert.deepEqual((await wallet('purchases', other).output()).map(line => line.replace(/^20.{17}/, 'time')), [
    'time  open 7 of zts1other for mcp://tool/a?[2J', '  ?gnp.exe', 'Nothing is paid yet',
    'Open: 7 of zts1other. The next request to the same address uses this payment',
  ]);
});
