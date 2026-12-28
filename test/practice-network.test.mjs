// Follows docs/PRACTICE_NETWORK.md: the network in a folder, with the example shop and buyer, and the
// network in a test of somebody's own shop.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { get } from 'node:https';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseEnv } from 'node:util';
import { WebSocket } from 'ws';

import { createLocalCertificate } from '../src/local-certificate.js';
import { startLocalHttps } from '../src/local-https.js';
import { startPracticeNetwork } from '../src/practice-network.js';
import { ZenonTestWallet } from '../src/zenon-test-wallet.js';
import { selectOperatorTrustedExecutionPolicy } from '../src/zenon/operator-trusted-execution-policy-selector.js';
import { PUBLIC_TESTNET_EPOCHS } from '../src/zenon/operator-trusted-testnet-profile.js';
import { ROOT, createProject, createStarter, programsOf } from '../test-support/command-lab.mjs';
import { createWorkspace, freePort, isPrivate } from '../test-support/workspace.mjs';

const PACKAGES = join(ROOT, 'test-support', 'official-packages', 'node_modules'), PACKAGE = 'node_modules/zenon-x402-poc';

/** The project of a reader, who starts programs of the package in a folder. Every program has only the settings of its folder. */
function openProject(t, packages) {
  const { directory } = createWorkspace(t), project = createProject(realpathSync(directory), packages);
  const starter = createStarter({ home: project, directory: project, settings: {}, atEnd: end => t.after(end) });
  return { project, folder: join(project, 'practice'), start: (name, args = [], env = {}, cwd = project) => starter(`${PACKAGE}/examples/${name}`, args, env, cwd) };
}

test('a shop and a buyer practice in a folder, and the network goes on after a new start', { timeout: 120_000 }, async t => {
  const { folder, start } = openProject(t), [PRACTICE_NETWORK_PORT, PORT] = (await Promise.all([freePort(), freePort()])).map(String);
  assert.match(await start('practice-network.mjs').failure(), /^Usage: /);
  const seen = [], open = async () => {
    const network = start('practice-network.mjs', ['practice'], { PRACTICE_NETWORK_PORT });
    await network.ready('A network for practice runs');
    network.lines.on('line', line => seen.push(line));
    return network;
  };
  const network = await open();
  assert.deepEqual(readdirSync(folder).sort(), ['.env', 'network.json', 'tls-cert.pem', 'tls-key.pem']);
  assert.deepEqual(['.env', 'network.json', 'tls-key.pem'].map(name => isPrivate(join(folder, name))), [true, true, true]);

  const shop = await start('official-server.mjs', [], { PORT }, folder);
  await shop.ready('Selling ');
  const buy = () => start('official-client.mjs', [`https://127.0.0.1:${PORT}/paid`, '100000'], { NODE_EXTRA_CA_CERTS: 'tls-cert.pem' }, folder).output();
  const run = (...args) => start('wallet.mjs', args, {}, folder).output();
  assert((await buy()).some(line => line.includes('Paid with Zenon')));
  assert((await run()).includes('Balance: 999.999 ZNN and 1000 QSR'));
  // The explorer of the public testnet does not know this payment.
  const [, , transaction] = await run('purchases');
  assert.match(transaction, /^ {2}Transaction [0-9a-f]{64}$/);

  await network.stop();
  const again = await open();
  assert((await buy()).some(line => line.includes('Paid with Zenon')));
  assert((await start('wallet.mjs', [], { ZENON_ACCOUNT_INDEX: '1' }, folder).output()).includes('Balance: 0.002 ZNN and 0 QSR'));
  assert.match((await start('sales.mjs', [], {}, folder).output()).at(-1), /^Sum: 0\.002 ZNN from 2 payments of 1 buyer$/);
  assert.equal(seen.filter(line => / 0\.001 ZNN from z1\w+ to z1\w+$/.test(line)).length, 2);
  await shop.stop();
  await again.stop();
});

const official = { timeout: 120_000, skip: existsSync(PACKAGES) ? false : 'The official packages are not installed' };
const officialPackages = () => readdirSync(PACKAGES).filter(name => !name.startsWith('.')).map(name => join(PACKAGES, name));
/** The Express shop of the page for sellers, which sells for the address of the practice network. */
const shopWith = (...lines) => [...programsOf('OFFICIAL_X402_SERVER.md', [["'z1...'", 'process.env.ZENON_PAY_TO']]).slice(0, 2), ...lines].join('\n');

test('the network adds HTTPS to a shop that has none', official, async t => {
  const { project, folder, start } = openProject(t, officialPackages());
  const [PRACTICE_NETWORK_PORT, PRACTICE_HTTPS_PORT, port] = (await Promise.all([freePort(), freePort(), freePort()])).map(String);
  assert.match(await start('practice-network.mjs', ['practice', 'shop']).failure(), /^Usage: /);
  const network = start('practice-network.mjs', ['practice', port], { PRACTICE_NETWORK_PORT, PRACTICE_HTTPS_PORT });
  await network.ready('A network for practice runs');
  const url = `https://127.0.0.1:${PRACTICE_HTTPS_PORT}/report`, buyer = ['official-client.mjs', [url, '100000'], { NODE_EXTRA_CA_CERTS: 'tls-cert.pem' }, folder];
  // The shop has not started yet.
  assert.match(await start(...buyer).failure(), /^Stopped: https:.+\/report asks for no payment\. It answers with the status 502$/m);
  writeFileSync(join(project, 'shop.mjs'), shopWith("app.set('trust proxy', 'loopback');", `app.listen(${port}, '127.0.0.1', () => console.log('Selling'));`));
  const shop = start('../../../shop.mjs', [], parseEnv(readFileSync(join(folder, '.env'), 'utf8')), folder);
  await shop.ready('Selling');
  assert((await start(...buyer).output()).includes('Resource: {"report":"..."}'));
  await network.stop();
});

test('a new buyer gets the first document with the lines of the page', { timeout: 60_000 }, async t => {
  const { project, folder, start } = openProject(t), [PRACTICE_NETWORK_PORT, PORT] = (await Promise.all([freePort(), freePort()])).map(String);
  await start('practice-network.mjs', ['practice'], { PRACTICE_NETWORK_PORT }).ready('A network for practice runs');
  await start('official-server.mjs', [], { PORT }, folder).ready('Selling ');
  // The page says which address and which last line it needs.
  const page = readFileSync(join(ROOT, 'docs', 'OFFICIAL_X402_CLIENT.md'), 'utf8'), [, address, last] = /`buyer\.mjs`, with `(\S+)` as the address and `([^`]+)` as its last\s+line/.exec(page);
  const [program] = programsOf('OFFICIAL_X402_CLIENT.md', [['https://seller.example/report', address.replace('8402', PORT)]]);
  writeFileSync(join(project, 'buyer.mjs'), `${program}${last}\n`);
  const buyer = start('../../../buyer.mjs', [], { NODE_EXTRA_CA_CERTS: 'tls-cert.pem', ...parseEnv(readFileSync(join(folder, '.env'), 'utf8')) }, folder);
  assert.match((await buyer.output()).at(-1), /^200 \{"message":"Paid with Zenon"/);
});

test('a new seller gets to the first sale with the lines of the page', official, async t => {
  const { project, folder, start } = openProject(t, officialPackages()), page = readFileSync(join(ROOT, 'docs', 'OFFICIAL_X402_SERVER.md'), 'utf8');
  const [PRACTICE_NETWORK_PORT, PRACTICE_HTTPS_PORT, port] = (await Promise.all([freePort(), freePort(), freePort()])).map(String);
  // Everything from the installation to the next title, in its order.
  const steps = page.split('## In your own server')[1].split('\n### ')[0], [end] = programsOf('OFFICIAL_X402_SERVER.md', [['3000', port]], 'javascript');
  const commands = [...steps.matchAll(/node (?:\.\.\/)?node_modules\/zenon-x402-poc\/examples\/(\S+) (.*)/g)].map(([, name, args]) => [name, args.replace('3000', port).replace('8443', PRACTICE_HTTPS_PORT).split(' ')]);
  assert.deepEqual(commands.map(([name]) => name), ['practice-network.mjs', 'official-client.mjs']);
  writeFileSync(join(project, 'shop.mjs'), shopWith(end));
  // Whoever forgets the settings learns where they come from.
  assert.match(await start('../../../shop.mjs').failure(), /The network settings are missing or do not match\. The command examples\/settings\.mjs writes .* node --env-file=/);
  const [[, folderAndPort], [client, purchase]] = commands;
  await start('practice-network.mjs', folderAndPort, { PRACTICE_NETWORK_PORT, PRACTICE_HTTPS_PORT }).ready('A network for practice runs');
  const env = parseEnv(readFileSync(join(folder, '.env'), 'utf8')), shop = start('../../../shop.mjs', [], env, folder);
  await shop.ready('Selling at the port');
  const buy = () => start(client, purchase, { NODE_EXTRA_CA_CERTS: 'tls-cert.pem' }, folder);
  assert((await buy().output()).includes('Resource: {"report":"..."}'));

  // Without the line about the proxy, the buyer says what is missing.
  await shop.kill();
  writeFileSync(join(project, 'shop.mjs'), shopWith(end.replace(/^app\.set.*\n/m, '')));
  await start('../../../shop.mjs', [], env, folder).ready('Selling at the port');
  assert.match(await buy().failure(), /The offer is for http:.*, not for https:.*\. The shop does not know that a proxy in front of it adds HTTPS\. With Express, app\.set/);
});

test('the test of the page buys from the shop of the page for sellers', official, async t => {
  const { project } = openProject(t, officialPackages()), [program] = programsOf('PRACTICE_NETWORK.md', []);
  writeFileSync(join(project, 'shop.mjs'), shopWith('export { app };'));
  writeFileSync(join(project, 'shop.test.mjs'), program);
  const { status, stdout } = spawnSync(process.execPath, ['--test', 'shop.test.mjs'], { cwd: project, encoding: 'utf8', env: { PATH: process.env.PATH } });
  assert.equal(status, 0, stdout);
  // The files of the shop are not in the project.
  assert.equal(existsSync(join(project, '.runtime')), false);
});

test('the network can be as slow as the real one', async t => {
  const [fast, slow] = await Promise.all([startPracticeNetwork(), startPracticeNetwork({ momentumSeconds: 10 })]);
  t.after(() => Promise.all([fast.stop(), slow.stop()]));
  const height = network => network.state().chain.frontier, before = [fast, slow].map(height);
  await sleep(2_500);
  assert.deepEqual([height(fast) > before[0], height(slow) === before[1]], [true, true]);
});

test('another wallet gets coins, and no message ends the network', { timeout: 60_000 }, async t => {
  const network = await startPracticeNetwork(), { settings } = network;
  t.after(() => network.stop());
  const { policy, chainProfile } = selectOperatorTrustedExecutionPolicy(settings);
  // A block from here is good for no public testnet.
  assert.equal(PUBLIC_TESTNET_EPOCHS.some(epoch => epoch.chainProfile.chainIdentifier === chainProfile.chainIdentifier), false);

  const socket = new WebSocket(settings.ZENON_RPC_URL), closed = new Promise(resolve => { socket.once('close', resolve); });
  socket.once('open', () => socket.send('not JSON'));
  await closed;

  const wallet = new ZenonTestWallet({ mnemonic: ZenonTestWallet.createMnemonic(), policy, chainProfile, rpcUrl: settings.ZENON_RPC_URL });
  assert.throws(() => network.give('nobody', '1'));
  network.give(wallet.address, 5n);
  const { waiting: [{ hash, amount }] } = await wallet.status();
  assert.equal(amount, 5n);
  await wallet.receive(hash);
  assert.equal((await wallet.status()).balance.ZNN, 5n);
  // A transfer without an offer is no payment.
  assert.deepEqual(network.payments(), []);

  // The state is complete at any moment, and the coins are still there.
  const copy = await startPracticeNetwork({ saved: JSON.parse(JSON.stringify(network.state())) });
  t.after(() => copy.stop());
  assert.equal(copy.settings.ZENON_MNEMONIC, settings.ZENON_MNEMONIC);
  const there = new ZenonTestWallet({ mnemonic: settings.ZENON_MNEMONIC, policy, chainProfile, rpcUrl: copy.settings.ZENON_RPC_URL });
  assert.equal((await there.status()).balance.ZNN, 100_000_000_000n);
});

test('the HTTPS in front of a shop passes on that one side has left', { timeout: 30_000 }, async t => {
  const tls = createLocalCertificate(), left = Promise.withResolvers();
  const shop = createServer((request, response) => {
    response.writeHead(200).write('one');
    if (request.url === '/breaks') setTimeout(() => response.destroy(), 100);
    else response.once('close', () => left.resolve(response.writableFinished));
  }).listen(0, '127.0.0.1');
  await once(shop, 'listening');
  const front = await startLocalHttps(tls, shop.address().port);
  t.after(() => {
    front.close();
    shop.close();
  });
  const ask = async path => once(get({ host: '127.0.0.1', port: front.address().port, path, ca: tls.cert, agent: false }), 'response');
  // The shop stops in the middle. The buyer must not take that for the end, and must not wait for ever.
  const [broken] = await ask('/breaks');
  await assert.rejects(broken.toArray(), { code: 'ECONNRESET' });
  // The buyer leaves, so the shop can stop its work.
  const [reply] = await ask('/leave');
  assert.equal(String((await once(reply, 'data'))[0]), 'one');
  reply.destroy();
  assert.equal(await left.promise, false);
});
