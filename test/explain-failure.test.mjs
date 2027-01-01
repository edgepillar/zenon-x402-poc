import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:https';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { getCACertificates, setDefaultCACertificates } from 'node:tls';
import { promisify } from 'node:util';
import * as sdk from 'znn-typescript-sdk';

import { assertOfferFor } from '../src/offered-address.js';
import { explainFailure } from '../src/explain-failure.js';
import { createLocalCertificate } from '../src/local-certificate.js';
import { startPracticeNetwork } from '../src/practice-network.js';
import { validatePaymentRequiredForOfferSelection } from '../src/x402-wire.js';
import { createZenonFacilitatorScheme } from '../src/zenon-facilitator.js';
import { openZenonWallet } from '../src/zenon-wallet.js';
import { assertNoConflictingUnconfirmedBlocks, isNodeFailure } from '../src/zenon-payment.js';
import { selectOperatorTrustedExecutionPolicy } from '../src/zenon/operator-trusted-execution-policy-selector.js';
import { OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE } from '../src/zenon/operator-trusted-testnet-profile.js';
import { createLab, mnemonic } from '../test-support/command-lab.mjs';
import { accepted, openShop } from '../test-support/in-process-shop.mjs';
import { freePort, removeFolder } from '../test-support/workspace.mjs';

/** Three servers on this computer. The certificates of two of them are for another time, as if the clock was wrong. */
async function openWrongServers(t) {
  const urlOf = {}, ca = [], YEAR = 365 * 86_400_000;
  for (const [name, years] of [['future', 1], ['past', -11], ['good', 0]]) {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + years * YEAR });
    const tls = createLocalCertificate();
    t.mock.timers.reset();
    const server = createServer(tls, (_request, response) => response.end()).listen(0, '127.0.0.1');
    t.after(() => server.close());
    await once(server, 'listening');
    urlOf[name] = `https://127.0.0.1:${server.address().port}/`;
    ca.push(tls.cert);
  }
  return { ca, urlOf };
}

test('a usual problem gets a sentence, also deep inside of other errors', () => {
  const refused = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED', address: '127.0.0.1', port: 8403 });
  const sentence = 'Nothing answers at 127.0.0.1:8403. Start that program first';
  for (const error of [
    refused, new Error('Failed to initialize', { cause: new TypeError('fetch failed', { cause: refused }) }),
    new TypeError('fetch failed', { cause: new AggregateError([refused, refused]) }),
  ]) assert.equal(explainFailure(error), sentence);
  assert.match(explainFailure(new Error('public_testnet_epoch_selection_invalid')), /^The network settings are missing/);
  assert.equal(explainFailure(Object.assign(new Error('The price is 2'), { code: 'spending_limit' })), 'The price is 2');
  assert.match(explainFailure(Object.assign(new Error('attempt to write a readonly database'), { code: 'ERR_SQLITE_ERROR' })), /^This user may not read or write a file of this program\. /);
  assert.equal(explainFailure({ code: 'EACCES', syscall: 'listen', port: 80 }), 'This user may not use the port 80. Choose one above 1023');
  assert.match(explainFailure({ code: 'EMFILE', syscall: 'open', path: 'folder/turn' }), /^This program may not open any more files\. (?!.*turn).*$/);
  // A shop chooses the address in its offer. It must not write anything else into the terminal.
  let foreign;
  try { assertOfferFor('https://shop.example/', { url: 'https://other.example/\x1b[2J' }); } catch (error) { foreign = error; }
  assert.equal(explainFailure(foreign), 'The offer is for https://other.example/?[2J, not for https://shop.example/');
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

test('a connection that cannot open has a reason, also one to the node', { timeout: 60_000 }, async t => {
  const { ca, urlOf } = await openWrongServers(t), reasonOf = async url => explainFailure(await fetch(url).catch(error => error));
  setDefaultCACertificates([...getCACertificates(), ...ca]);
  const clock = /^The certificate of that address is not good for today\. Check the date and the time of this computer\./;
  assert.match(await reasonOf(urlOf.future), clock);
  assert.match(await reasonOf(urlOf.past), clock);
  assert.equal(await reasonOf(urlOf.good.replace('127.0.0.1', '[::ffff:127.0.0.1]')), 'The certificate of that address is for another name. Check the address');
  assert.equal(await reasonOf('https://nothing.invalid/'), 'This computer cannot find nothing.invalid. Check the address and your connection to the internet');
  const port = await freePort(), refused = (...addresses) => addresses.map(address => Object.assign(new Error('refused'), { code: 'ECONNREFUSED', address, port: 443 }));
  assert.equal(await reasonOf(`https://127.0.0.1:${port}/`), `Nothing answers at 127.0.0.1:${port}. Start that program first`);
  assert.equal(explainFailure(refused('192.0.2.1')[0]), 'Nothing answers at 192.0.2.1:443. Check the address, or try again later');
  // Node.js tries every address of a name, and the error for all of them has only its code.
  const all = Object.assign(new AggregateError(refused('::1', '127.0.0.1')), { code: 'ECONNREFUSED' });
  assert.equal(explainFailure(new TypeError('fetch failed', { cause: all })), 'Nothing answers at [::1]:443. Start that program first');

  const network = await startPracticeNetwork(), folder = mkdtempSync(join(tmpdir(), 'wrong-clock-'));
  t.after(async () => {
    await network.stop();
    await removeFolder(folder);
  });
  const environment = { ...network.settings, ZENON_RPC_URL: urlOf.future.replace('https', 'wss') };
  const { chainIdentifier, genesisMomentumHash } = selectOperatorTrustedExecutionPolicy(environment).chainProfile;
  const zenonChain = { version: 1, chainIdentifier: String(chainIdentifier), genesisMomentumHash };
  const challenge = { x402Version: 2, resource: { url: 'https://shop.example/' }, accepts: [{ ...accepted, extra: { ...accepted.extra, zenonChain } }] };
  const wallet = openZenonWallet({ limits: { [accepted.asset]: {} }, folder, environment });
  const failure = explainFailure(await wallet.createPaymentPayload(challenge).catch(error => error));
  assert.match(failure, /^The Zenon node did not answer\. The certificate of that address is not good for today/);
});

test('a connection that breaks has a sentence, and so has a program that speaks something else', async t => {
  const tls = createLocalCertificate(), servers = {
    closes: createNetServer(socket => socket.once('data', () => socket.destroy())), resets: createNetServer(socket => socket.once('data', () => socket.resetAndDestroy())),
    chats: createNetServer(socket => socket.once('data', () => socket.end('220 mail\r\n\r\n'))),
    stops: createHttpServer((_request, response) => {
      response.writeHead(200, { 'Content-Length': 100 }).write('half');
      setTimeout(() => response.destroy(), 20);
    }),
    secure: createServer(tls, (_request, response) => response.end()),
  };
  const reasonFor = async (name, scheme = 'http') => {
    try { await (await fetch(`${scheme}://127.0.0.1:${servers[name].address().port}/`)).text(); } catch (error) { return explainFailure(error); }
    return 'no failure';
  };
  for (const server of Object.values(servers)) {
    server.on('connection', socket => socket.on('error', () => {})).listen(0, '127.0.0.1');
    t.after(() => server.close());
    await once(server, 'listening');
  }
  for (const name of ['closes', 'resets', 'stops', 'secure']) assert.match(await reasonFor(name), /^The connection ended before the whole answer was there\. /, name);
  assert.match(await reasonFor('chats'), /^That address does not answer with HTTP\. Perhaps it begins with https/);
  assert.match(await reasonFor('stops', 'https'), /^That address does not answer with HTTPS\. Perhaps it begins with http,/);
  for (const code of ['UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT']) assert.match(explainFailure(new TypeError('fetch failed', { cause: { code } })), /^Nothing came from that address for five minutes\. /);
});

test('an offer that is too large for Node.js has a sentence', async t => {
  const server = createHttpServer((_request, response) => response.writeHead(402, { 'PAYMENT-REQUIRED': 'a'.repeat(17_000) }).end());
  await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => server.close());
  const failure = await fetch(`http://127.0.0.1:${server.address().port}/`).catch(error => error);
  assert.equal(explainFailure(failure), 'The headers of that answer are too large for this program. A shop can shorten the examples in its offer');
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
  assert.equal(await other(`${PORT}/nothing`), `Stopped: https://127.0.0.1:${PORT}/nothing asks for no payment. It answers with the status 404: {"error":"not_found"}`);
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
  assert.equal(await buy({ ZENON_MNEMONIC: unusual, ZENON_RPC_URL: 'ws://127.0.0.1:9' }), 'Stopped: The Zenon node did not answer. Nothing answers at 127.0.0.1:9. Start that program first');
  assert.match(await fails('src/prepaid-buyer-cli.js', ['buy', '.', 'offer.json', '1'], {}), /^Buyer stopped: The file .*offer\.json is missing/);

  // After a reset, the same address leads to another network.
  const { node } = await createLab(t, { zenonChain: { ...OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE, genesisMomentumHash: 'ab'.repeat(32) } });
  assert.match(await buy({ ZENON_RPC_URL: node.rpcUrl }), /^Stopped: The node is on another network than the one that this version knows/);
});

// Windows has other rules for folders, and root may write everywhere.
test('a command ends once with its sentence, also where it has to wait a moment', async () => {
  const module = JSON.stringify(new URL('../src/explain-failure.js', import.meta.url).href), run = platform => promisify(execFile)(process.execPath, ['--input-type=module', '--eval', `
    import { explainFailures } from ${module};
    explainFailures(${JSON.stringify(platform)});
    // Something keeps this program alive, as a server does, and another request fails right after the first one.
    setInterval(() => {}, 1_000);
    setTimeout(() => { throw new Error('the next one'); }, 5);
    await Promise.reject(Object.assign(new Error('x'), { code: 'mnemonic_invalid' }));`]).catch(({ code, stderr }) => [code, stderr]);
  for (const platform of ['linux', 'win32']) assert.deepEqual(await run(platform), [1, 'Stopped: ZENON_MNEMONIC has to contain the words of a test wallet\n'], platform);
});

test('a folder of another user has a sentence in every command, and nothing is paid', {
  timeout: 120_000, skip: process.platform === 'win32' || process.getuid() === 0 ? 'This user may write everywhere' : false,
}, async t => {
  const { node, directory, certPath, server, start } = await createLab(t), PORT = String(await freePort()), folder = join(directory, '.runtime');
  const free = { PORT: '0', FACILITATOR_PORT: '0', PAYING_PROXY_PORT: '0' }, wallet = { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: certPath };
  await start('examples/official-server.mjs', [], { PORT, ...server }).ready('Selling ');
  const url = `https://127.0.0.1:${PORT}/paid`, stopped = async (...values) => (await start(...values).failure()).split('\n').filter(line => line.startsWith('Stopped: '));
  const expected = name => [`Stopped: This user may not read or write ${name}. Perhaps a start with sudo or in a container has made it. Then make this user its owner again`];
  // The shop has its own files already. Only the next programs come too late.
  chmodSync(folder, 0o500);
  try {
    assert.deepEqual(await stopped('examples/official-client.mjs', [url], wallet), expected(join(realpathSync(folder), 'payments')));
    assert.deepEqual(await stopped('examples/paying-proxy.mjs', ['1', '1'], { ...wallet, ...free }), expected(join('.runtime', 'paying-proxy.txt')));
    assert.deepEqual(await stopped('examples/credits-server.mjs', [], { ...server, ...free }), expected(join('.runtime', 'credits.sqlite')));
  } finally { chmodSync(folder, 0o700); }
  assert.equal(node.published.length, 0);
});
