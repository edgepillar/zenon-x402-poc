// Follows docs/PRACTICE_NETWORK.md: the network in a folder, with the example shop and buyer, and the
// network in a test of somebody's own shop.
import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { get } from 'node:https';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseEnv, promisify } from 'node:util';
import { WebSocket } from 'ws';

import { COINS } from '../src/amounts.js';
import { createLocalCertificate } from '../src/local-certificate.js';
import { startLocalHttps } from '../src/local-https.js';
import { startPracticeNetwork } from '../src/practice-network.js';
import { readPurchases } from '../src/purchases.js';
import { isThere, readRoutes } from '../src/sold-service.js';
import { ZenonTestWallet } from '../src/zenon-test-wallet.js';
import { selectOperatorTrustedExecutionPolicy } from '../src/zenon/operator-trusted-execution-policy-selector.js';
import { PUBLIC_TESTNET_EPOCHS } from '../src/zenon/operator-trusted-testnet-profile.js';
import { ROOT, createProject, createStarter, isBun, isDeno, programsOf } from '../test-support/command-lab.mjs';
import { createWorkspace, freePort, isPrivate } from '../test-support/workspace.mjs';

const PACKAGES = join(ROOT, 'test-support', 'official-packages', 'node_modules'), PACKAGE = 'node_modules/zenon-x402-poc';

/** The project of a reader, who starts programs of the package in a folder. Every program has only the settings of its folder. */
function openProject(t, packages) {
  const { directory } = createWorkspace(t), project = createProject(realpathSync(directory), packages);
  const starter = createStarter({ home: project, directory: project, settings: {}, atEnd: end => t.after(end) });
  const folder = join(project, 'practice');
  return {
    project, folder,
    // Our commands read the certificate from `.env`. Deno only takes it before a program starts.
    start: (name, args = [], env = {}, cwd = project) => starter(`${PACKAGE}/examples/${name}`, args, isDeno && cwd === folder ? { NODE_EXTRA_CA_CERTS: 'tls-cert.pem', ...env } : env, cwd),
    /** A program of a page in this folder, with `node --env-file=.env` as the page says. The other runtimes get the settings in their own way. */
    async runWithFile(name) {
      if (isBun || isDeno) return starter(join(project, name), [], { NODE_EXTRA_CA_CERTS: 'tls-cert.pem', ...parseEnv(readFileSync(join(folder, '.env'), 'utf8')) }, folder).output();
      const { stdout } = await promisify(execFile)(process.execPath, ['--env-file=.env', join('..', name)], { cwd: folder, env: { PATH: process.env.PATH } });
      return stdout.trim().split('\n');
    },
  };
}

// Deno takes its certificates only from the settings, before a program starts.
test('one command shows a whole purchase, as the first page says', { timeout: 60_000, skip: isDeno ? 'Not with Deno' : false }, async t => {
  const { start } = openProject(t), lines = await start('try-it.mjs').output(), page = readFileSync(join(ROOT, 'README.md'), 'utf8');
  // Each run has another port, another payment and another time.
  const alike = text => text.replace(/127\.0\.0\.1:\d+/, 'ADDRESS').replace(/[0-9a-f]{64}|[0-9a-f]{8}\.{3}/, 'HASH').replace(/after \d+\.\d seconds/, 'after a moment');
  const [, shown] = /node examples\/try-it\.mjs\n```\n\n```text\n([\s\S]*?)\n```/.exec(page);
  assert.deepEqual(lines.slice(0, shown.split('\n').length).map(alike), shown.split('\n').map(alike));
});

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
  const address = `https://127.0.0.1:${PORT}/paid`;
  const buy = () => start('official-client.mjs', [address, '100000'], {}, folder).output();
  // Without coins, the seller can see that somebody could pay here. The network never hears of it.
  const [price, result, ...more] = await start('check-shop.mjs', [address], {}, folder).output();
  assert.match(price, /^Price: 0\.001 ZNN, paid to z1\w{38}$/);
  assert.match(result, /^Only buyers on the same network can pay here\. /);
  assert.deepEqual([more, seen.filter(line => line.includes(' ZNN from '))], [[], []]);
  assert.match(await start('check-shop.mjs').failure(), /^Usage: /);
  const run = (...args) => start('wallet.mjs', args, {}, folder).output();
  assert((await buy()).some(line => line.includes('Paid with Zenon')));
  assert((await run()).includes('Balance: 999.999 ZNN and 1000 QSR'));
  // The explorer of the public testnet does not know this payment.
  const [, , transaction] = await run('purchases');
  assert.match(transaction, /^ {2}Transaction [0-9a-f]{64}$/);

  await network.stop();
  // A folder of 2026 does not name its certificate, and gets the line at the next start.
  const settings = join(folder, '.env'), before = readFileSync(settings, 'utf8');
  writeFileSync(settings, before.replace(/^NODE_EXTRA_CA_CERTS=.*\n/m, ''));
  const again = await open();
  assert.equal(readFileSync(settings, 'utf8'), before);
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
  const url = `https://127.0.0.1:${PRACTICE_HTTPS_PORT}/report`, buyer = ['official-client.mjs', [url, '100000'], {}, folder];
  // The shop has not started yet.
  assert.match(await start(...buyer).failure(), /^Stopped: https:.+\/report asks for no payment\. It answers with the status 502$/m);
  writeFileSync(join(project, 'shop.mjs'), shopWith("app.set('trust proxy', 'loopback');", `app.listen(${port}, '127.0.0.1', () => console.log('Selling'));`));
  const shop = start('../../../shop.mjs', [], parseEnv(readFileSync(join(folder, '.env'), 'utf8')), folder);
  await shop.ready('Selling');
  assert((await start(...buyer).output()).includes('Resource: {"report":"..."}'));
  await network.stop();
});

test('a new buyer gets the first document with the lines of the page', { timeout: 60_000 }, async t => {
  const { project, folder, start, runWithFile } = openProject(t), [PRACTICE_NETWORK_PORT, PORT] = (await Promise.all([freePort(), freePort()])).map(String);
  await start('practice-network.mjs', ['practice'], { PRACTICE_NETWORK_PORT }).ready('A network for practice runs');
  await start('official-server.mjs', [], { PORT }, folder).ready('Selling ');
  // The page says which address and which last line it needs.
  const page = readFileSync(join(ROOT, 'docs', 'OFFICIAL_X402_CLIENT.md'), 'utf8'), [, address, last] = /`buyer\.mjs`, with `(\S+)` as the address and `([^`]+)` as its last\s+line/.exec(page);
  const [program] = programsOf('OFFICIAL_X402_CLIENT.md', [['https://seller.example/report', address.replace('8402', PORT)]]);
  writeFileSync(join(project, 'buyer.mjs'), `${program}${last}\n`);
  assert.match((await runWithFile('buyer.mjs')).at(-1), /^200 \{"message":"Paid with Zenon"/);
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
  const buy = () => start(client, purchase, {}, folder);
  assert((await buy().output()).includes('Resource: {"report":"..."}'));

  // Without the line about the proxy, the buyer says what is missing.
  await shop.kill();
  writeFileSync(join(project, 'shop.mjs'), shopWith(end.replace(/^app\.set.*\n/m, '')));
  await start('../../../shop.mjs', [], env, folder).ready('Selling at the port');
  assert.match(await buy().failure(), /^Stopped: The offer is for http:.*, not for https:.*\. The shop does not know that a proxy in front of it adds HTTPS\. With Express, app\.set/m);
});

const python = ['python3', 'python'].find(name => spawnSync(name, ['--version']).status === 0);

test('a service in another language sells with the lines of the page, without a change', {
  timeout: 120_000, skip: python === undefined ? 'There is no Python' : false,
}, async t => {
  const { project, folder, start } = openProject(t), page = readFileSync(join(ROOT, 'docs', 'SELL_A_SERVICE.md'), 'utf8');
  const [PRACTICE_NETWORK_PORT, PRACTICE_HTTPS_PORT, PORT, plain, own] = (await Promise.all(Array.from({ length: 5 }, freePort))).map(String);
  const [service] = programsOf('SELL_A_SERVICE.md', [['5001', own]], 'python');
  writeFileSync(join(project, 'service.py'), service);
  const child = spawn(python, ['service.py'], { cwd: project, stdio: 'ignore' });
  t.after(() => child.kill('SIGKILL'));
  // On a busy computer, that takes a moment, and nobody can buy before.
  while (!await isThere(new URL(`http://127.0.0.1:${own}`))) await sleep(100, undefined, { signal: t.signal });
  // Each word of a command, and the ones between quotation marks as one.
  const commands = [...page.matchAll(/^((?:[A-Z_]+=\S+ )*)node (?:\.\.\/)?node_modules\/zenon-x402-poc\/examples\/(\S+) (.*)$/gm)].map(([, env, name, args]) => ({
    name, env: Object.fromEntries(env.trim().split(' ').filter(Boolean).map(pair => pair.split('='))),
    args: [...args.matchAll(/"([^"]+)"|(\S+)/g)].map(([, quoted, word]) => (quoted ?? word).replace(':5001', `:${own}`).replaceAll('8402', PORT)),
  }));
  assert.deepEqual(commands.map(({ name }) => name), ['practice-network.mjs', 'selling-proxy.mjs', 'official-client.mjs', 'selling-proxy.mjs', 'credits-client.mjs', 'selling-proxy.mjs', 'settings.mjs', 'selling-proxy.mjs']);
  // The third but last one needs Ollama. This only looks at what it sells.
  const [network, proxy, buyer, credits, creditBuyer, model, , behindAnother] = commands, sell = ({ args }, env) => start('selling-proxy.mjs', args, env, folder);
  await start(network.name, [...network.args, plain], { PRACTICE_NETWORK_PORT, PRACTICE_HTTPS_PORT }).ready('A network for practice runs');
  const shop = sell(proxy, { PORT });
  await shop.ready('Selling GET ');
  const buy = async address => (await start(buyer.name, [address ?? buyer.args[0], buyer.args[1]], buyer.env, folder).output()).find(line => line.startsWith('Resource: '));
  const [, payer] = /^Address: (z1\w+)$/m.exec((await start('wallet.mjs', [], {}, folder).output()).join('\n'));
  assert.equal(await buy(), `Resource: The report for ${payer}`);
  const [price] = await start('check-shop.mjs', [buyer.args[0]], {}, folder).output();
  assert.match(price, /^Price: 0\.001 ZNN, paid to z1\w{38}$/);
  assert.match((await start('sales.mjs', [], {}, folder).output()).at(-1), /^Sum: 0\.001 ZNN from 1 payment of 1 buyer$/);

  // The same address for a credit. The second report needs no payment.
  await shop.stop();
  await sell(credits, { PORT }).ready('Selling 100 requests at POST ');
  for (const _ of [1, 2]) assert.equal((await start(creditBuyer.name, creditBuyer.args, creditBuyer.env, folder).output())[0], `200 The report for ${payer}`);
  assert.match((await start('sales.mjs', [], {}, folder).output()).at(-1), /^Sum: 0\.051 ZNN from 2 payments of 1 buyer$/);
  assert.deepEqual(await start('sales.mjs', ['undelivered'], {}, folder).output(), ['No payment without a reply was found']);

  assert.deepEqual(readRoutes(model.args.slice(1), COINS.ZNN).map(({ path, isCredit = false }) => [path, isCredit]), [['/v1/chat/completions', true], ['/credits', false]]);

  // Behind a proxy that adds HTTPS, which is the network here. The program does not listen with HTTPS then.
  const origin = `https://127.0.0.1:${PRACTICE_HTTPS_PORT}`, settings = { ...parseEnv(/with two more lines in `\.env`:\n\n```text\n([^]*?)```/.exec(page)[1]) }, env = { ...settings, PORT: plain, SHOP_ORIGIN: origin };
  assert.deepEqual(settings, { SHOP_ORIGIN: 'https://shop.example', PORT: '3000' });
  await sell(behindAnother, env).ready(`Selling GET ${origin}/report for 0.001 ZNN`);
  assert.equal(await buy(`${origin}/report`), `Resource: The report for ${payer}`);
  // Without the address that buyers use, it says what is missing.
  assert.match(await sell(behindAnother, { ...env, SHOP_ORIGIN: '', TLS_CERT_FILE: '' }).failure(), /^Stopped: SHOP_ORIGIN has to be the address that buyers use, for example https:\/\/shop\.example$/m);
  assert.match(await sell({ args: ['5001'] }, env).failure(), /^Stopped: Usage: /m);
});

/** The last part of a page, for people without coins. */
const stepsWithoutCoins = page => readFileSync(join(ROOT, 'docs', page), 'utf8').split('## Try it without coins\n')[1].split('\n## ')[0];

test('the wallet of an agent practices with the lines of its page', official, async t => {
  const { project, folder, start } = openProject(t, officialPackages()), steps = stepsWithoutCoins('AGENT_WALLET.md');
  const [PRACTICE_NETWORK_PORT, PORT, nobody] = (await Promise.all([freePort(), freePort(), freePort()])).map(String);
  await start('practice-network.mjs', ['practice'], { PRACTICE_NETWORK_PORT }).ready('A network for practice runs');
  await start('official-server.mjs', [], { PORT }, folder).ready('Selling ');
  assert.match(steps, /^cp agent-wallet\.mjs practice$/m);
  writeFileSync(join(folder, 'agent-wallet.mjs'), programsOf('AGENT_WALLET.md', [])[0]);
  const [, command] = /^claude mcp add --scope user practice-wallet "--" node (.*)$/m.exec(steps);
  const inProject = text => text.replaceAll('"', '').replaceAll('$PWD', project), [, address] = /"What does https:\/\/127\.0\.0\.1:8402(\/\w+) say\?"/.exec(steps);
  const load = name => import(pathToFileURL(join(PACKAGES, '@modelcontextprotocol', 'sdk', 'dist', 'esm', 'client', name)));
  const [{ Client }, { StdioClientTransport }] = await Promise.all([load('index.js'), load('stdio.js')]);
  async function ask(url, env) {
    const client = new Client({ name: 'agent', version: '1.0.0' });
    t.after(() => client.close());
    await client.connect(new StdioClientTransport({ command: process.execPath, args: inProject(command).split(' '), cwd: project, env, stderr: 'ignore' }));
    const { content: [{ text }] } = await client.callTool({ name: 'fetch_and_pay', arguments: { url } });
    return text;
  }
  const url = `https://127.0.0.1:${PORT}${address}`;
  // The agent hears what is wrong, and not only that something is.
  assert.match(await ask(url, { NODE_EXTRA_CA_CERTS: '', TLS_CERT_FILE: '' }), /^This computer does not trust the certificate of that address\. .*NODE_EXTRA_CA_CERTS/);
  assert.equal(await ask(`https://127.0.0.1:${nobody}/paid`), `Nothing answers at 127.0.0.1:${nobody}. Start that program first`);
  assert.match(await ask(url), /^Status 200\nPaid with the transaction [0-9a-f]{64}\n\n\{"message":"Paid with Zenon"/);
  // The real wallet of the page keeps its own list and its own limits.
  assert.deepEqual([existsSync(join(folder, '.runtime')), existsSync(join(project, '.runtime'))], [true, false]);
});

test('one payment buys many requests with the lines of the page', { timeout: 60_000 }, async t => {
  const { folder, start } = openProject(t), page = readFileSync(join(ROOT, 'docs', 'CREDITS.md'), 'utf8').split('## In your own program')[0].split('Without coins')[1];
  const [PRACTICE_NETWORK_PORT, PORT] = (await Promise.all([freePort(), freePort()])).map(String);
  const [[, seller], [, buyer, values]] = page.matchAll(/node \.\.\/examples\/(\S+) ?(.*)$/gm), args = values.replaceAll('"', '').replaceAll('8402', PORT).split(' ');
  await start('practice-network.mjs', ['practice'], { PRACTICE_NETWORK_PORT }).ready('A network for practice runs');
  await start(seller, [], { PORT }, folder).ready('Selling ');
  const buy = values => start(buyer, values, {}, folder);
  assert.match(await buy(args.slice(0, 2)).failure(), /at most 0\.00000001 ZNN\. The third value of this command is the limit for one payment/);
  for (let index = 0; index < 2; index += 1) assert.match((await buy(args).output()).at(-1), /^200 \{"about":"zenon"/);
  assert.deepEqual(readPurchases(join(folder, '.runtime', 'payments')).map(({ outcome }) => outcome), ['paid']);
});

test('two agents practice with the lines of their page', official, async t => {
  const { project, folder, start, runWithFile } = openProject(t, officialPackages()), steps = stepsWithoutCoins('PAID_AGENTS.md');
  const [PRACTICE_NETWORK_PORT, PRACTICE_HTTPS_PORT, port] = (await Promise.all([freePort(), freePort(), freePort()])).map(String);
  await start('practice-network.mjs', ['practice', port], { PRACTICE_NETWORK_PORT, PRACTICE_HTTPS_PORT }).ready('A network for practice runs');
  const env = parseEnv(readFileSync(join(folder, '.env'), 'utf8')), [, address] = /^adds .* Write `(\S+)` into `AGENT` of both/m.exec(steps);
  const values = [['https://agent.example', address.replace('8443', PRACTICE_HTTPS_PORT)]];
  const [seller] = programsOf('PAID_AGENTS.md', [...values, ['z1...', env.ZENON_PAY_TO]]), [, buyer] = programsOf('PAID_AGENTS.md', values);
  const [end] = programsOf('PAID_AGENTS.md', [['3000', port]], 'javascript');
  writeFileSync(join(project, 'seller.mjs'), seller + end);
  writeFileSync(join(project, 'buyer.mjs'), buyer);
  await start('../../../seller.mjs', [], env, folder).ready('Selling at the port');
  const output = await runWithFile('buyer.mjs');
  assert.equal(output.at(-1), 'payment-completed All about Zenon');
});

// Its program starts the tools with a flag of Node.js.
test('an agent practices to buy a call of a tool with the lines of the page', { ...official, skip: isDeno ? 'Not with Deno' : official.skip }, async t => {
  const { folder, start } = openProject(t, officialPackages()), PRACTICE_NETWORK_PORT = String(await freePort());
  const [, settings, command] = /\*\*Without coins\.\*\* [\s\S]*?`cp (\.env network\.env)`[\s\S]*?`node --env-file=\.env (\S+)` buys/.exec(readFileSync(join(ROOT, 'docs', 'PAID_MCP_TOOLS.md'), 'utf8'));
  await start('practice-network.mjs', ['practice'], { PRACTICE_NETWORK_PORT }).ready('A network for practice runs');
  copyFileSync(...settings.split(' ').map(name => join(folder, name)));
  const env = parseEnv(readFileSync(join(folder, '.env'), 'utf8')), [tools, agent] = programsOf('PAID_MCP_TOOLS.md', [["'z1...'", `'${env.ZENON_PAY_TO}'`]]);
  writeFileSync(join(folder, 'tools.mjs'), tools);
  writeFileSync(join(folder, command), agent);
  assert.equal((await start(`../../../practice/${command}`, [], env, folder).output()).at(-1), 'All about Zenon');
});

test('a prepaid provider and its buyer practice with the lines of the page', {
  timeout: 120_000, skip: process.platform === 'win32' || isBun || isDeno ? 'The provider needs Node.js on Linux or macOS' : false,
}, async t => {
  // The page starts everything in a copy of this repository. Only the folder is another one here.
  const { directory } = createWorkspace(t), folder = join(realpathSync(directory), 'practice'), steps = stepsWithoutCoins('PREPAID_PROVIDER.md');
  const starter = createStarter({ home: ROOT, directory, settings: {}, atEnd: end => t.after(end) }), [PRACTICE_NETWORK_PORT, port] = (await Promise.all([freePort(), freePort()])).map(String);
  const [create, setup, certificate, run, buy, use] = [...steps.matchAll(/^node \.\.\/(\S+) (.*)$/gm)].map(([, name, values]) => (
    env => starter(name, values.split(' '), { ...env }, folder)
  ));
  await starter('examples/practice-network.mjs', [folder], { PRACTICE_NETWORK_PORT }).ready('A network for practice runs');
  const buyer = JSON.parse((await create().output()).at(-1)), { ZENON_PAY_TO: payTo } = parseEnv(readFileSync(join(folder, '.env'), 'utf8'));
  const [settings] = programsOf('PREPAID_PROVIDER.md', [['8443', port]], 'json').map(JSON.parse);
  writeFileSync(join(folder, 'settings.json'), JSON.stringify({ ...settings, payTo, buyer }));
  await setup().output();
  await certificate().output();
  const provider = run();
  await provider.ready('Waiting for the payment at ');
  const trusting = { NODE_EXTRA_CA_CERTS: /^export NODE_EXTRA_CA_CERTS=(\S+)$/m.exec(steps)[1] };
  assert.equal((await buy(trusting).output()).at(-1), 'Bought 100 requests. 100 are left');
  assert.equal((await use(trusting).output()).filter(line => line.includes('"ok":true')).length, 10);
  await provider.stop();
});

const PYTHON = join(ROOT, 'test-support', 'official-python', '.venv', 'bin'), GO = join(ROOT, 'test-support', 'official-go');
/** Go never downloads anything during the test. */
const GO_ENV = { GOPROXY: 'off', GOSUMDB: 'off', GOTOOLCHAIN: 'local' };
const LANGUAGES = {
  Python: { page: 'PYTHON_X402_SERVER.md', files: ['zenon_x402.py', 'shop.py'], isThere: () => existsSync(PYTHON) },
  Go: { page: 'GO_X402_SERVER.md', files: ['zenon.go', 'main.go'], isThere: () => spawnSync('go', ['mod', 'download'], { cwd: GO, env: { ...process.env, ...GO_ENV } }).status === 0 },
};
for (const [language, { page, files, isThere }] of Object.entries(LANGUAGES)) test(`a shop in ${language} practices with the lines of its page`, {
  timeout: 180_000, skip: isThere() ? false : `The official package for ${language} is not there`,
}, async t => {
  // The page starts everything in a copy of this repository. Only the folder is another one here.
  const { directory } = createWorkspace(t), folder = join(realpathSync(directory), 'practice');
  const starter = createStarter({ home: ROOT, directory, settings: {}, atEnd: end => t.after(end) });
  const [PRACTICE_NETWORK_PORT, FACILITATOR_PORT, PORT] = (await Promise.all([freePort(), freePort(), freePort()])).map(String);
  const [network, facilitator, shop, buyer] = [...stepsWithoutCoins(page).matchAll(/^```sh\n([\s\S]*?)^```$/gm)].map(([, block]) => block.trim().split('\n'));
  assert.deepEqual([network.at(-1), facilitator[0], shop[0], buyer[0]], ['node examples/practice-network.mjs practice', ...Array(3).fill('cd practice')]);
  const programOf = line => /node \.\.\/(\S+)(?: (.*))?$/.exec(line).slice(1);
  await starter('examples/practice-network.mjs', [folder], { PRACTICE_NETWORK_PORT }).ready('A network for practice runs');
  await starter(programOf(facilitator[1])[0], [], { FACILITATOR_PORT }, folder).ready('x402 facilitator listening');
  const { ZENON_PAY_TO } = parseEnv(readFileSync(join(folder, '.env'), 'utf8'));
  const programs = programsOf(page, [['127.0.0.1:8403', `127.0.0.1:${FACILITATOR_PORT}`], ['z1...', ZENON_PAY_TO]], language.toLowerCase());
  for (const [index, file] of files.entries()) writeFileSync(join(folder, file), programs[index].replace('127.0.0.1:8402', `127.0.0.1:${PORT}`));
  // "go run" would leave the shop behind when it stops, so this builds the same program first.
  const env = { ...process.env, ...GO_ENV, PATH: `${PYTHON}:${process.env.PATH}` };
  const lines = shop.slice(1).flatMap(line => (line === 'go run .' ? ['go build -o shop .', './shop'] : [line.replace('8402', PORT)]));
  for (const line of lines.slice(0, -1)) {
    const { status, stderr } = spawnSync(line, { cwd: folder, env, shell: true, encoding: 'utf8' });
    assert.equal(status, 0, stderr);
  }
  const [command, ...values] = lines.at(-1).split(' '), running = spawn(command, values, { cwd: folder, env, stdio: 'ignore' });
  t.after(() => running.kill());
  const [client, purchase] = programOf(buyer[1]);
  const buy = () => starter(client, purchase.replace('8402', PORT).split(' '), {}, folder);
  // The shop needs a moment until it listens.
  for (let isReady = false; !isReady; await sleep(200)) isReady = await fetch(`https://127.0.0.1:${PORT}/`).then(() => true, ({ cause }) => cause?.code !== 'ECONNREFUSED');
  assert((await buy().output()).includes('Resource: {"report":"..."}'));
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
