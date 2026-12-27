import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { join } from 'node:path';
import test from 'node:test';
import * as sdk from 'znn-typescript-sdk';

import { explainFailure } from '../src/explain-failure.js';
import { validatePaymentRequiredForOfferSelection } from '../src/x402-wire.js';
import { createZenonFacilitatorScheme } from '../src/zenon-facilitator.js';
import { assertNoConflictingUnconfirmedBlocks, isNodeFailure } from '../src/zenon-payment.js';
import { OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE } from '../src/zenon/operator-trusted-testnet-profile.js';
import { createLab, mnemonic } from '../test-support/command-lab.mjs';
import { accepted, openShop } from '../test-support/in-process-shop.mjs';
import { freePort } from '../test-support/workspace.mjs';

test('a usual problem gets a sentence, also deep inside of other errors', () => {
  const refused = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED', address: '127.0.0.1', port: 8403 });
  const sentence = 'Nothing answers at 127.0.0.1:8403. Start that program first';
  for (const error of [
    refused, new Error('Failed to initialize', { cause: new TypeError('fetch failed', { cause: refused }) }),
    new TypeError('fetch failed', { cause: new AggregateError([refused, refused]) }),
  ]) assert.equal(explainFailure(error), sentence);
  assert.match(explainFailure(new Error('public_testnet_epoch_selection_invalid')), /^The network settings are missing/);
  assert.equal(explainFailure(Object.assign(new Error('The price is 2'), { code: 'spending_limit' })), 'The price is 2');
  assert.throws(
    () => validatePaymentRequiredForOfferSelection({
      x402Version: 2, resource: { url: 'https://shop.invalid/' }, accepts: [{}], extensions: { bazaar: {} },
    }),
    error => explainFailure(error).endsWith('Buy with examples/official-client.mjs'),
  );
  // The names of our codes say little to a buyer.
  const invalid = cause => explainFailure(Object.assign(new Error('malformed_requirements', { cause }), { code: 'malformed_requirements' }));
  assert.equal(invalid(new Error('the text is too long')), 'This wallet cannot pay the offer of the shop: the text is too long');
  assert.equal(invalid(), 'This wallet cannot pay the offer of the shop');
  assert.match(explainFailure(new Error('All payment requirements were rejected by spendControls: only ...')), /^This wallet has no limit/);
  assert.match(explainFailure(new Error('No network/scheme registered for x402 version: 2 which ...')), /^The shop makes no offer/);
  assert.equal(explainFailure(Object.assign(new Error('no such method'), { name: 'ZnnClientException', code: -32_601 })), 'The Zenon node refused a question: no such method');
  assert.match(explainFailure(new Error('Failed to create payment payload: insufficient_payer_balance')), /^The wallet does not have enough coins/);
  for (const error of [undefined, null, new Error('something else'), { code: 'constructor' }]) assert.equal(explainFailure(error), null);
});

test('every problem with the node has a sentence', () => {
  const source = readFileSync(new URL('../src/zenon-payment.js', import.meta.url), 'utf8');
  const codes = [...new Set(source.match(/(?<=')[a-z]+(?:_[a-z0-9]+)+(?=')/g))].filter(isNodeFailure);
  assert(codes.length > 20);
  for (const code of codes) assert.notEqual(explainFailure({ code }), null, code);
});

test('a strange answer about waiting blocks is the fault of the node, not of the buyer', async () => {
  const hash = 'a'.repeat(64), page = (count, list) => ({ count, list });
  for (const answer of [
    null, {}, page(-1, []), page('1', [{ hash }]), page(1, null), page(1, []), page(1, [null]), page(1, [{}]), page(1, [{ hash: 5 }]),
    page(2, [{ hash }, { hash }]), page(1_000, []),
  ]) {
    await assert.rejects(assertNoConflictingUnconfirmedBlocks({
      ledger: { getUnconfirmedBlocksByAddress: async () => answer }, address: 'z1', transactionHash: hash,
    }), ({ code }) => isNodeFailure(code), JSON.stringify(answer));
  }
});

test('a seller whose node is one momentum behind learns that, and the payment stays good', { timeout: 60_000 }, async t => {
  const { node, settings, directory, pay } = await openShop(t), payment = await pay(), problems = [];
  const scheme = createZenonFacilitatorScheme({
    environment: settings, folder: join(directory, 'another-facilitator'), onProblem: problem => problems.push(problem),
  });
  node.advance(-1);
  assert.equal((await scheme.settle(payment, accepted)).errorReason, 'unexpected_settle_error');
  node.advance(1);
  assert.equal((await scheme.settle(payment, accepted)).success, true);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^A payment failed: The Zenon node has not received the newest momentum yet/);
});

test('the commands explain the usual mistakes', { timeout: 120_000 }, async t => {
  const { start, server, certPath, tls } = await createLab(t);
  const [PORT, FACILITATOR_PORT] = (await Promise.all([freePort(), freePort()])).map(String), url = `https://127.0.0.1:${PORT}/paid`;
  const fails = async (script, args, env) => (await start(script, args, env).failure()).split('\n').find(line => line.includes('topped: '));
  const shop = env => fails('examples/official-server.mjs', [], { PORT, FACILITATOR_PORT, ...server, ...env });
  const buy = env => fails('examples/official-client.mjs', [url], { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: certPath, ...env });

  assert.match(await fails('src/facilitator-cli.js', [], { FACILITATOR_PORT, ZENON_CHAIN_PROFILE_NAME: '' }), /^Stopped: The network settings are missing/);
  assert.equal(await shop(), `Stopped: Nothing answers at 127.0.0.1:${FACILITATOR_PORT}. Start that program first`);
  assert.equal(await buy(), `Stopped: Nothing answers at 127.0.0.1:${PORT}. Start that program first`);
  await start('src/facilitator-cli.js', [], { FACILITATOR_PORT }).ready('x402 facilitator listening');
  assert.equal(await shop({ ZENON_PAY_TO: 'z1_REPLACE_WITH_TESTNET_SELLER_ADDRESS' }), 'Stopped: ZENON_PAY_TO has to be the address that receives the money');
  // Windows adds the folder.
  assert.match(await shop({ TLS_CERT_FILE: 'other.pem' }), /^Stopped: The file (?:[A-Z]:\\.*\\)?other\.pem is missing$/);
  await start('examples/official-server.mjs', [], { PORT, FACILITATOR_PORT, ...server }).ready('Selling ');
  const other = path => fails('examples/official-client.mjs', [`https://127.0.0.1:${path}`], { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: certPath });
  assert.equal(await other(`${PORT}/nothing`), `Stopped: https://127.0.0.1:${PORT}/nothing asks for no payment. It answers with the status 404`);
  // Version 1 of x402 has its offer in the content.
  const older = createServer(tls, (_request, response) => { response.writeHead(402).end('{"x402Version":1,"accepts":[]}'); }).listen(0, '127.0.0.1');
  t.after(() => older.close());
  await once(older, 'listening');
  assert.equal(await other(`${older.address().port}/`), 'Stopped: The shop asks for a payment, but not in the way of version 2 of x402');
  assert.equal(await shop(), `Stopped: Another program uses the port ${PORT}. Stop it, or choose another port`);
  assert.match(await buy({ NODE_EXTRA_CA_CERTS: '' }), /^Stopped: This computer does not trust the certificate of that address/);
  assert.equal(await buy({ ZENON_MNEMONIC: '' }), 'Stopped: ZENON_MNEMONIC has to contain the words of a test wallet');
  assert.equal(await buy({ ZENON_MNEMONIC: 'not a wallet' }), 'Stopped: ZENON_MNEMONIC has to contain the words of a test wallet');
  const [, example] = /^# ZENON_MNEMONIC=(replace .*)$/m.exec(readFileSync(new URL('../.env.example', import.meta.url), 'utf8'));
  assert.equal(await buy({ ZENON_MNEMONIC: example }), 'Stopped: ZENON_MNEMONIC has to contain the words of a test wallet');
  // One of 2048 wallets starts with the same word. This one gets as far as the node.
  const { mnemonic: unusual } = sdk.KeyStore.fromEntropy(`b6c0${'42'.repeat(30)}`);
  assert.match(unusual, /^replace /);
  assert.equal(await buy({ ZENON_MNEMONIC: unusual, ZENON_RPC_URL: 'ws://127.0.0.1:9' }), 'Stopped: The Zenon node did not answer as expected. Try again in a minute');
  assert.match(await fails('src/prepaid-buyer-cli.js', ['buy', '.', 'offer.json', '1'], {}), /^Buyer stopped: The file .*offer\.json is missing/);

  // After a reset, the same address leads to another network.
  const { node } = await createLab(t, { zenonChain: { ...OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE, genesisMomentumHash: 'ab'.repeat(32) } });
  assert.match(await buy({ ZENON_RPC_URL: node.rpcUrl }), /^Stopped: The node is on another network than the one that this version knows/);
});
