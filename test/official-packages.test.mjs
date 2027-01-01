// Runs the programs of the pages about x402 as they stand there: the Express shop of
// docs/OFFICIAL_X402_SERVER.md with the buyer of docs/OFFICIAL_X402_CLIENT.md, the paid tool of
// docs/PAID_MCP_TOOLS.md with its agent, the wallet of docs/AGENT_WALLET.md, and both agents of
// docs/PAID_AGENTS.md. It also checks our types with theirs. The official packages have a folder
// of their own, because this repository does not depend on them:
//
//   npm ci --ignore-scripts --prefix test-support/official-packages
//
// older-official-packages.test.mjs runs all of this again with older packages.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { request } from 'node:https';
import { join } from 'node:path';
import { json } from 'node:stream/consumers';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

import { readPurchases } from '../src/purchases.js';
import { ExactZenonFacilitatorScheme } from '../src/x402-exact-zenon-facilitator-scheme.js';
import { ROOT, createLab, createProject, isBun, isDeno, mnemonic, programsOf } from '../test-support/command-lab.mjs';
import { assertOwnPage } from '../test-support/browser.mjs';
import { buyReport } from '../test-support/buy-report.mjs';
import { assertNothingIsFree } from '../test-support/free-address.mjs';
import { PAYEE, createWorkspace, freePort } from '../test-support/workspace.mjs';
import { LISTEN, SHOW, SHOW_PARTS, axiosBuyer, honoAndFastify } from '../test-support/programs.mjs';
import { startTlsProxy } from '../test-support/tls-proxy.mjs';

const older = new URL(import.meta.url).searchParams.get('older'), TYPES = join(ROOT, 'test-support', 'official-packages', 'types.ts');
const FOLDER = join(ROOT, 'test-support', older ?? 'official-packages'), PACKAGES = join(FOLDER, 'node_modules');
const PRICE = '100000', BOUGHT = '200 {"report":"..."}';
const options = { timeout: 120_000, skip: existsSync(PACKAGES) ? false : 'The official packages are not installed' };

/** The programs of a page. It tells its reader to install the versions that this test uses. */
function officialProgramsOf(page, values) {
  const { dependencies } = JSON.parse(readFileSync(join(FOLDER, 'package.json'), 'utf8'));
  const text = readFileSync(join(ROOT, 'docs', page), 'utf8');
  for (const [, name, version] of text.matchAll(/(@x402\/\w+)@([\d.]+)/g)) {
    // The adapter for Next has a test of its own.
    if (older === null && name !== '@x402/next') assert.equal(version, dependencies[name], name);
  }
  for (const [, major] of text.matchAll(/ zod@(\d+) /g)) if (older === null) assert.equal(major, dependencies.zod.split('.')[0], page);
  return programsOf(page, values);
}

const createOfficialProject = directory => createProject(
  directory, readdirSync(PACKAGES).filter(name => !name.startsWith('.')).map(name => join(PACKAGES, name)),
);

/** Windows needs the address of a module, not its path. */
const load = path => import(pathToFileURL(path).href);

async function officialMcp() {
  const folder = join(PACKAGES, '@modelcontextprotocol', 'sdk', 'dist', 'esm', 'client');
  return { ...await load(join(folder, 'index.js')), ...await load(join(folder, 'stdio.js')) };
}

/** What a shop answers to a message in JSON. */
const askShop = (tls, url, body, headers) => new Promise((resolve, reject) => {
  request(url, {
    method: 'POST', ca: tls.cert, agent: false, headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
  }, async reply => resolve((await reply.toArray()).join(''))).once('error', reject).end(body);
});

/** Such a project with the settings of a synthetic network. */
async function openProject(t) {
  const lab = await createLab(t), project = createOfficialProject(lab.directory);
  lab.node.setBalance(10n * BigInt(PRICE));
  writeFileSync(join(project, 'network.env'), Object.entries(lab.settings).map(([name, value]) => `${name}=${value}\n`).join(''));
  return {
    ...lab,
    folder: project,
    write(name, ...parts) { writeFileSync(join(project, name), parts.join('\n')); },
    start: (name, env, ...args) => lab.start(join(project, name), args, env, project),
    /** What an agent or a buyer prints. It paid the price once, usually the one of the page. */
    async purchase(name, env, price = PRICE) {
      const buyer = lab.start(join(project, name), [], { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: lab.certPath, ...env }, project);
      const before = lab.node.published.length, output = await buyer.output();
      assert.deepEqual(lab.node.published.slice(before).map(({ toAddress, amount }) => [toAddress, amount]), [[PAYEE, price]]);
      return output;
    },
  };
}

/** Starts this shop. Each buyer of the page for buyers gets the report from it. */
async function sellReports(project, env, ...shop) {
  const PORT = String(await freePort());
  project.write('shop.mjs', ...shop, LISTEN);
  await project.start('shop.mjs', { PORT, ...project.server, ...env }).ready('Selling');
  const buyers = officialProgramsOf('OFFICIAL_X402_CLIENT.md', [['https://seller.example/', `https://127.0.0.1:${PORT}/`]]);
  assert.equal(buyers.length, 2);
  for (const [index, buyer] of buyers.entries()) {
    project.write(`buyer-${index}.mjs`, buyer, SHOW);
    assert.equal((await project.purchase(`buyer-${index}.mjs`)).includes(BOUGHT), true);
  }
  return `https://127.0.0.1:${PORT}/report`;
}

const serverPrograms = (...values) => officialProgramsOf('OFFICIAL_X402_SERVER.md', [['z1...', PAYEE], ...values]);

test('the installed official packages are the locked ones', { skip: options.skip }, () => {
  const { dependencies } = JSON.parse(readFileSync(join(FOLDER, 'package.json'), 'utf8'));
  const installed = Object.keys(dependencies).map(name => [name, JSON.parse(readFileSync(join(PACKAGES, name, 'package.json'), 'utf8')).version]);
  assert.deepEqual(Object.fromEntries(installed), dependencies, `Run npm ci --ignore-scripts --prefix test-support/${older ?? 'official-packages'}`);
});

test('the programs for buyers and sellers trade with each other', options, async t => {
  const [server, app] = serverPrograms(), project = await openProject(t);
  await assertOwnPage(project, await sellReports(project, {}, server, app), '<p class="price">0.001 ZNN</p>');
});

/** A facilitator for USDC that believes everything. Returns its address and the payments that it settled. */
async function startUsdcFacilitator(t, network) {
  const settled = [], replies = {
    '/supported': { kinds: [{ x402Version: 2, scheme: 'exact', network }], extensions: [], signers: {} },
    '/verify': { isValid: true },
    '/settle': { success: true, network, transaction: `0x${'1'.repeat(64)}` },
  };
  const server = createServer(async (request, response) => {
    if (request.url === '/settle') settled.push((await json(request)).paymentPayload);
    response.setHeader('Content-Type', 'application/json').end(JSON.stringify(replies[request.url]));
  });
  await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${server.address().port}`, settled };
}

const EXTENSIONS = `
import { createPrivateKey, sign } from 'node:crypto';
import { declareDiscoveryExtension } from '@x402/extensions/bazaar';
import {
  createJWSOfferReceiptIssuer, createOfferReceiptExtension, declareOfferReceiptExtension,
} from '@x402/extensions/offer-receipt';
import { declarePaymentIdentifierExtension } from '@x402/extensions/payment-identifier';
const extensions = {
  ...declareDiscoveryExtension({ output: { example: { report: '...' } } }),
  'payment-identifier': declarePaymentIdentifierExtension(false),
  ...declareOfferReceiptExtension(),
};
// The shop signs its offers and receipts with a key of its own.
const kid = 'did:web:shop.example#key', key = createPrivateKey({ key: JSON.parse(process.env.RECEIPT_KEY), format: 'jwk' });
const receipts = createOfferReceiptExtension(createJWSOfferReceiptIssuer(kid, {
  kid, format: 'jws', algorithm: 'EdDSA', sign: async content => sign(null, content, key).toString('base64url'),
}));
`;
const RECEIPT_BUYER = `
import { extractReceiptFromResponse, verifyReceiptSignatureJWS } from '@x402/extensions/offer-receipt';
import { createZenonFetch } from 'zenon-x402-poc/fetch';
const pay = createZenonFetch({ limits: { zts1znnxxxxxxxxxxxxx9z4ulx: { payment: '${PRICE}' } } });
const reply = await pay(process.env.REPORT);
const { x, crv, kty } = JSON.parse(process.env.RECEIPT_KEY);
console.log('RECEIPT', JSON.stringify(await verifyReceiptSignatureJWS(extractReceiptFromResponse(reply), { x, crv, kty, alg: 'EdDSA' })));
`;
const USDC_BUYER = `
import { x402Client } from '@x402/core/client';
import { ExactEvmScheme } from '@x402/evm/exact/client';
import { wrapFetchWithPayment } from '@x402/fetch';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
const client = new x402Client().register('eip155:84532', new ExactEvmScheme(privateKeyToAccount(generatePrivateKey())));
const reply = await wrapFetchWithPayment(fetch, client)(process.env.REPORT);
`;

// The servers for Python and Go do the same. Without our part in it, a slow network would keep the buyer for twice the time of the offer.
if (older === null) test('the official server asks a second time at once, but the network only once', { skip: options.skip }, async () => {
  const { x402ResourceServer } = await load(join(PACKAGES, '@x402', 'core', 'dist', 'esm', 'server', 'index.mjs')), network = 'zenon:testnet';
  const asked = { facilitator: 0, network: 0 }, scheme = new ExactZenonFacilitatorScheme({
    chainProfile: {},
    facilitator: { settle: async () => {
      asked.network += 1;
      return { success: false, transaction: 'a'.repeat(64), errorReason: 'momentum_inclusion_timeout', state: 'SUBMISSION_ACKNOWLEDGED' };
    } },
  });
  const server = new x402ResourceServer({
    getSupported: async () => ({ kinds: [{ x402Version: 2, scheme: 'exact', network, extra: scheme.getExtra() }], extensions: [], signers: {} }),
    settle: (...values) => { asked.facilitator += 1; return scheme.settle(...values); },
  }).register(network, {
    // Ours also compares the address, which needs a whole sale.
    scheme: 'exact', defaultAssetTransferMethod: 'default', paymentFlows: { default: { supported: ['upfront'], default: 'upfront' } },
  });
  await server.initialize();
  const receipt = await server.settlePayment({ x402Version: 2, resource: {}, payload: { salt: 'b', transaction: {} } }, { scheme: 'exact', network });
  assert.equal(receipt.errorReason, 'settlement_pending');
  assert.deepEqual(asked, { facilitator: 2, network: 1 });
});

test('a shop can take USDC and ZNN, and use extensions of x402', options, async t => {
  const project = await openProject(t), usdc = await startUsdcFacilitator(t, 'eip155:84532');
  const [, , shop] = serverPrograms(['https://x402.org/facilitator', usdc.url], ['0x...', `0x${'2'.repeat(40)}`]);
  const RECEIPT_KEY = JSON.stringify(generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' }));
  const REPORT = await sellReports(project, { RECEIPT_KEY }, EXTENSIONS, shop
    .replace('accepts: [', 'extensions,\n    accepts: [')
    .replace('new ExactZenonServerScheme());', 'new ExactZenonServerScheme()).registerExtension(receipts);'));
  assert.equal(usdc.settled.length, 0);

  // The shop signs a receipt for a payment in ZNN too.
  project.write('receipt-buyer.mjs', RECEIPT_BUYER);
  const receipt = (await project.purchase('receipt-buyer.mjs', { REPORT, RECEIPT_KEY })).find(line => line.startsWith('RECEIPT '));
  const { network, resourceUrl, payer } = JSON.parse(receipt.slice(8));
  assert.deepEqual([network, resourceUrl, payer], ['zenon:testnet', REPORT, project.node.published.at(-1).address]);

  project.write('usdc-buyer.mjs', USDC_BUYER, SHOW);
  const sold = project.node.published.length;
  const output = await project.start('usdc-buyer.mjs', { REPORT, NODE_EXTRA_CA_CERTS: project.certPath }).output();
  assert.deepEqual(output, [BOUGHT]);
  assert.deepEqual([usdc.settled.length, project.node.published.length], [1, sold]);
  assert.deepEqual(Object.keys(usdc.settled[0].extensions), ['bazaar', 'payment-identifier', 'offer-receipt']);
});

/** An official facilitator for another network, with the endpoints that shops call. */
const OTHER_FACILITATOR = `
import { x402Facilitator } from '@x402/core/facilitator';
import express from 'express';

const facilitator = new x402Facilitator().register('eip155:84532', {
  scheme: 'exact', caipFamily: 'eip155:*', getExtra: () => undefined, getSigners: () => [], verify: async () => ({}), settle: async () => ({}),
});
const app = express().use(express.json());
app.get('/supported', (request, response) => { response.json(facilitator.getSupported()); });
for (const name of ['verify', 'settle']) app.post('/' + name, async ({ body }, response) => {
  response.json(await facilitator[name](body.paymentPayload, body.paymentRequirements));
});
`;

test('a shop that keeps its replies also sells for USDC', options, async t => {
  const project = await openProject(t), usdc = await startUsdcFacilitator(t, 'eip155:84532'), PORT = String(await freePort());
  // The shop of the page about servers, with the second offer of the page for sellers. Each work makes something else.
  const [shop] = officialProgramsOf('SHOP_ON_A_SERVER.md', [["'z1...'", `'${PAYEE}'`]]), evm = `'0x${'2'.repeat(40)}'`;
  const program = shop.replace('acceptUsedPayments(createZenonFacilitator())', `[new HTTPFacilitatorClient({ url: '${usdc.url}' }), acceptUsedPayments(createZenonFacilitator())]`)
    .replace(/accepts: (\{[\s\S]*?\n {4}\}),/, `accepts: [{ scheme: 'exact', network: 'eip155:84532', payTo: ${evm}, price: '$0.001' }, $1],`)
    .replace('\n  .register(', "\n  .register('eip155:84532', new ExactEvmScheme())\n  .register(").replace("{ report: '...' }", "{ report: '...', id: crypto.randomUUID() }");
  project.write('shop.mjs', "import { HTTPFacilitatorClient } from '@x402/core/server';\nimport { ExactEvmScheme } from '@x402/evm/exact/server';", program);
  await project.start('shop.mjs', { PORT }).ready('Selling');
  const REPORT = `${await startTlsProxy(t, project.tls, Number(PORT))}/report`;
  project.write('usdc-buyer.mjs', USDC_BUYER, SHOW);
  const buy = async () => (await project.start('usdc-buyer.mjs', { REPORT, NODE_EXTRA_CA_CERTS: project.certPath }).output()).at(-1), sold = [await buy(), await buy()];
  assert.deepEqual([sold.every(line => line.startsWith('200 {"report":"...","id":')), new Set(sold).size, usdc.settled.length], [true, 2, 2]);
  // Who pays in ZNN gets the same again.
  const repeat = await buyReport({ ...project, directory: project.folder }, REPORT, PRICE, { keepsReplies: true });
  await repeat();
});

test('a facilitator for another network adds ZNN with one line', options, async t => {
  const project = await openProject(t), PORT = String(await freePort());
  const programs = serverPrograms(['0x...', `0x${'2'.repeat(40)}`]), shop = programs[2], addition = programs.at(-1);
  project.write('facilitator.mjs', OTHER_FACILITATOR, addition, LISTEN);
  await project.start('facilitator.mjs', { PORT, ...project.server }).ready('Selling');
  const [before, after] = ["{ url: 'https://x402.org/facilitator' }), createZenonFacilitator(),", `{ url: 'https://127.0.0.1:${PORT}' }),`];
  assert.equal(shop.includes(before), true);
  await sellReports(project, { NODE_EXTRA_CA_CERTS: project.certPath }, shop.replace(before, after));
});

test('shops with Hono and Fastify sell to a buyer with axios', options, async t => {
  const project = await openProject(t), PORTS = (await Promise.all([freePort(), freePort()])).join();
  project.write('shops.mjs', honoAndFastify(PAYEE, PRICE));
  project.write('axios-buyer.mjs', axiosBuyer(PRICE));
  await project.start('shops.mjs', { PORTS, ...project.server }).ready('Selling');
  const output = await project.start('axios-buyer.mjs', { PORTS, ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: project.certPath }).output();
  assert.deepEqual(output.filter(line => /^\d/.test(line)), ['200 from Hono', '200 from Fastify']);
  assert.deepEqual(project.node.published.map(({ toAddress, amount }) => [toAddress, amount]), Array(2).fill([PAYEE, PRICE]));
});

// Bun closes a connection after ten seconds if nobody tells it to wait. The page has the lines for both.
if (isBun || isDeno) test('a shop on the own server of Bun or Deno waits for the network', options, async t => {
  const project = await openProject(t), port = await freePort(), address = await startTlsProxy(t, project.tls, port);
  const page = readFileSync(join(ROOT, 'docs', 'X402_SUPPORT.md'), 'utf8'), [line] = (isBun ? /^Bun\.serve\(.*\);$/m : /Deno\.serve\([^`]*\)/).exec(page);
  const shop = honoAndFastify(PAYEE, PRICE), start = shop.indexOf('serve({ fetch: hono.fetch');
  assert.notEqual(start, -1);
  project.write('shop.mjs', shop.slice(0, start).replace('honoRoutes = routes', `honoRoutes = { 'GET /report': { resource: '${address}/report', ...routes['GET /report'] } }`),
    `const app = hono;\n${line.replace('port: 3000', `port: ${port}, hostname: '127.0.0.1'`)};\nconsole.log('Selling');`);
  await project.start('shop.mjs', { PORTS: '0,0', ...project.server }).ready('Selling');
  const [buyer] = officialProgramsOf('OFFICIAL_X402_CLIENT.md', [['https://seller.example/report', `${address}/report`]]);
  // Every connection that breaks would show here.
  project.write('buyer.mjs', `const { fetch } = globalThis; let requests = 0; globalThis.fetch = (...args) => { requests += 1; return fetch(...args); };`,
    buyer.replace(/^import .*$/m, "const { createZenonFetch } = await import('zenon-x402-poc/fetch');"), SHOW, "console.log('Requests:', requests);");
  project.node.hold(true);
  const purchase = project.purchase('buyer.mjs');
  await sleep(14_000);
  project.node.hold(false);
  assert.deepEqual((await purchase).slice(-2), ['200 {"report":"from Hono"}', 'Requests: 2']);
});

if (isBun) test('the wallet of an agent and a shop run as one file each', options, async t => {
  const { Client, StdioClientTransport } = await officialMcp(), project = await openProject(t), port = await freePort();
  const page = readFileSync(join(ROOT, 'docs', 'X402_SUPPORT.md'), 'utf8'), [, line] = /^(process\.chdir\(\(await .*;)$/m.exec(page);
  const [wallet] = officialProgramsOf('AGENT_WALLET.md', [['process.chdir(import.meta.dirname);', line]]);
  const [shop] = officialProgramsOf('SHOP_ON_A_SERVER.md', [["'z1...'", `'${PAYEE}'`]]);
  const [, ...build] = /^bun (build --compile agent-wallet\.mjs --outfile agent-wallet)$/m.exec(page)[0].split(' ');
  for (const [name, program] of [['agent-wallet', wallet], ['shop', shop]]) {
    project.write(`${name}.mjs`, program);
    const { status, stderr } = spawnSync(process.env.OTHER_RUNTIME, build.map(part => part.replace('agent-wallet', name)), { cwd: project.folder, encoding: 'utf8' });
    assert.equal(status, 0, stderr);
  }
  // The wallet needs a proof of work, which takes a thread of its own.
  project.node.setPlasma(0);
  // Each of them is alone in a folder, without any package.
  const place = name => {
    const folder = join(project.directory, `only-${name}`);
    mkdirSync(folder);
    copyFileSync(join(project.folder, name), join(folder, name));
    return { folder, command: join(folder, name) };
  };
  const { folder: cwd, command: sell } = place('shop'), seller = spawn(sell, { cwd, env: { ...project.settings, PORT: String(port) }, stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => seller.kill());
  // Its first line says that it sells.
  await once(seller.stdout, 'data');
  seller.stdout.resume();
  const address = await startTlsProxy(t, project.tls, port), { folder, command } = place('agent-wallet');
  const client = new Client({ name: 'agent', version: '1.0.0' });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({
    command, cwd: project.directory, env: { ...project.settings, ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: project.certPath }, stderr: 'ignore',
  }));
  const { content: [{ text }] } = await client.callTool({ name: 'fetch_and_pay', arguments: { url: `${address}/report` } });
  assert.match(text, /^Status 200\nPaid with the transaction [0-9a-f]{64}\n\n\{"report":"\.\.\."\}$/);
  assert.equal(readPurchases(join(folder, '.runtime', 'payments')).length, 1);
  assert(project.node.published[0].difficulty > 0);
});

// Versions before 2.29.0 have this fault.
if (older === null) test('no spelling of its address gets the report for nothing', options, async t => {
  const project = await openProject(t), [express, hono, fastify] = await Promise.all([freePort(), freePort(), freePort()]);
  project.write('shop.mjs', ...serverPrograms().slice(0, 2), LISTEN);
  project.write('others.mjs', honoAndFastify(PAYEE, PRICE));
  await project.start('shop.mjs', { PORT: String(express), ...project.server }).ready('Selling');
  await project.start('others.mjs', { PORTS: `${hono},${fastify}`, ...project.server }).ready('Selling');
  // The guide names Express and Hono for Deno.
  for (const port of [express, hono, ...isDeno ? [] : [fastify]]) await assertNothingIsFree(project, port);
});

test('shops behind a proxy name the address that buyers ask for', options, async t => {
  const project = await openProject(t), ports = await Promise.all([freePort(), freePort(), freePort()]);
  const [behindHono, behindFastify, behindExpress] = await Promise.all(ports.map(port => startTlsProxy(t, project.tls, port)));
  // The settings stand in the text of the page.
  const page = readFileSync(join(ROOT, 'docs', 'OFFICIAL_X402_SERVER.md'), 'utf8');
  const [, forExpress, forFastify] = /With Express, add `(.+?)`, and with Fastify the option\s`(.+?)`/.exec(page);
  const [server, app] = serverPrograms();
  project.write('express.mjs', server, app, `${forExpress};`, `app.listen(${ports[2]}, '127.0.0.1', () => console.log('Selling'));`);
  project.write('others.mjs', honoAndFastify(PAYEE, PRICE).replace(', createServer, serverOptions: tls', '').replace('https: tls', forFastify)
    .replace('honoRoutes = routes', `honoRoutes = { 'GET /report': { resource: '${behindHono}/report', ...routes['GET /report'] } }`));
  await project.start('express.mjs').ready('Selling');
  await project.start('others.mjs', { PORTS: ports.slice(0, 2).join(), ...project.server }).ready('Selling');
  for (const [address, report] of [[behindHono, 'from Hono'], [behindFastify, 'from Fastify'], [behindExpress, '...']]) {
    const [buyer] = officialProgramsOf('OFFICIAL_X402_CLIENT.md', [['https://seller.example/report', `${address}/report?day=1`]]);
    project.write('buyer.mjs', buyer, SHOW);
    assert.equal((await project.purchase('buyer.mjs')).at(-1), `200 ${JSON.stringify({ report })}`);
  }
});

// The server of a stranger must never see the wallet of the agent.
const CHECK = "if (process.env.ZENON_MNEMONIC !== undefined) throw new Error('This server sees the wallet');";

// Its program starts the tools with a flag of Node.js.
test('the agent buys a call of the paid tool', { ...options, skip: isDeno ? 'Not with Deno' : options.skip }, async t => {
  const project = await openProject(t);
  const [tools, agent] = officialProgramsOf('PAID_MCP_TOOLS.md', [["'z1...'", `'${PAYEE}'`]]);
  project.write('agent.mjs', agent);
  // This server passes on the offer of a shop.
  project.write('tools.mjs', tools.replace("'mcp://tool/report'", "'https://shop.example/report'"), CHECK);
  assert.match(await project.start('agent.mjs', { ZENON_MNEMONIC: mnemonic }).failure(), /Payment request denied/);
  assert.equal(project.node.published.length, 0);

  project.write('tools.mjs', tools, CHECK);
  assert.equal((await project.purchase('agent.mjs')).includes('All about Zenon'), true);
});

test('agents buy a tool from a server far away', options, async t => {
  const { Client, StdioClientTransport } = await officialMcp(), project = await openProject(t), port = await freePort();
  const address = `${await startTlsProxy(t, project.tls, port)}/mcp`, env = { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: project.certPath };
  const [, agent, proxy, shop] = officialProgramsOf('PAID_MCP_TOOLS.md', [
    ["'z1...'", `'${PAYEE}'`], ["'https://shop.example/mcp'", `'${address}'`], ['3000', String(port)],
  ]);
  project.write('shop.mjs', shop, CHECK);
  const open = async () => {
    const running = project.start('shop.mjs');
    await running.ready('Selling');
    return running;
  };
  const running = await open();
  // The seller looks at the tool first, without coins.
  const check = (tool, ...input) => project.start('node_modules/zenon-x402-poc/examples/check-shop.mjs', { NODE_EXTRA_CA_CERTS: project.certPath }, address, tool, ...input);
  for (const input of ['about=Zenon', '{"about":"Zenon"}']) assert.deepEqual(await check('report', input).output(), [`Price: 0.001 ZNN, paid to ${PAYEE}`, 'Only buyers on the same network can pay here. It is not the public testnet of today, but for example a practice network']);
  for (const input of ['Zenon', '{about:Zenon}']) assert.match(await check('report', input).failure(), /^Usage: /);
  for (const [values, problem] of [[['news'], /^Problem: The server has no tool "news"\. It has: report$/], [['report'], /^Problem: The tool fails and does not ask for a payment\. If it needs arguments, give them too: .*about/]]) {
    const { lines, exit } = check(...values), [line] = await once(lines, 'line');
    assert.match(line, problem);
    assert.equal(await exit, 1);
  }
  assert.equal(project.node.published.length, 0);
  // This agent sends the same payment twice more, once for another report. Meanwhile the shop starts again.
  project.write('agent.mjs', agent.replace('await agent.connect(', `let paid;
    agent.onAfterPayment(({ paymentPayload }) => { paid = paymentPayload; });
    await agent.connect(`).replace('await agent.close();', `
    console.log('Paid');
    for (const status of [502, 405]) while ((await fetch(address)).status !== status) await new Promise(resolve => setTimeout(resolve, 50));
    for (const about of ['Zenon', 'QSR']) {
      const { content, isError } = await agent.client.callTool({ name: 'report', arguments: { about }, _meta: { 'x402/payment': paid } });
      console.log(content[0].text, isError === true);
    }
    await agent.close();`));
  const output = await project.start('agent.mjs', env, address).output(async line => {
    if (line !== 'Paid') return;
    await running.kill();
    await open();
  });
  const from = output.indexOf('All about Zenon');
  assert.deepEqual(output.slice(from), ['All about Zenon', 'Paid', 'All about Zenon false', '{"error":"payment_used_for_another_request"} true']);
  assert.deepEqual(project.node.published.map(({ toAddress, amount }) => [toAddress, amount]), [[PAYEE, PRICE]]);

  // A client that cannot pay buys through the proxy.
  project.write('proxy.mjs', proxy);
  const connect = async () => {
    const client = new Client({ name: 'ordinary', version: '1.0.0' });
    t.after(() => client.close());
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [join(project.folder, 'proxy.mjs'), address], env: { ...project.settings, ...env }, stderr: 'ignore',
    }));
    return client;
  };
  const buy = async (client, options) => (
    (await client.callTool({ name: 'report', arguments: { about: 'momentums' } }, undefined, options)).content.map(({ text }) => text)
  );
  const client = await connect(), { published } = project.node;
  assert.deepEqual(await buy(client), ['All about momentums', `Paid with ${published[1].hash}`]);

  // This client gives up before the network has the payment. The payment is for the next call.
  project.node.hold(true);
  await assert.rejects(buy(client, { timeout: 2_000 }), /timed out/);
  project.node.hold(false);
  await sleep(4_000);
  const last = () => readPurchases(join(project.folder, '.runtime', 'payments')).at(-1);
  assert.deepEqual([published.length, last().transaction, last().outcome], [3, published[2].hash, 'open']);
  // An agent asks again at once, through the same program.
  const again = performance.now();
  assert.deepEqual(await buy(client, { timeout: 150_000 }), ['All about momentums', `Paid with ${published[2].hash}`]);
  assert(performance.now() - again < 20_000);
  await client.close();
  const next = await connect();
  assert.deepEqual([published.length, last().outcome], [3, 'paid']);
  // The model behind the client learns why it gets nothing.
  project.node.setBalance(0n);
  await assert.rejects(buy(next), /The wallet does not have enough coins\./);
  assert.equal(published.length, 3);
});

test('a tool that fails after its payment gets one more try with the same one', options, async t => {
  const { Client, StdioClientTransport } = await officialMcp(), project = await openProject(t), port = await freePort(), broken = join(project.folder, 'broken');
  const address = `${await startTlsProxy(t, project.tls, port)}/mcp`, [, , proxy, shop] = officialProgramsOf('PAID_MCP_TOOLS.md', [
    ["'z1...'", `'${PAYEE}'`], ["'https://shop.example/mcp'", `'${address}'`], ['3000', String(port)],
  ]), work = '() => ({ body: `All about ${about}` })';
  assert(shop.includes(work));
  project.write('shop.mjs', "import { existsSync } from 'node:fs';", shop.replace(work, "() => { if (existsSync('broken')) throw new Error('the database is away'); return { body: `All about ${about}` }; }"));
  project.write('proxy.mjs', proxy);
  await project.start('shop.mjs').ready('Selling');
  const client = new Client({ name: 'ordinary', version: '1.0.0' }), { published } = project.node;
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [join(project.folder, 'proxy.mjs'), address], stderr: 'ignore',
    env: { ...project.settings, ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: project.certPath },
  }));
  const call = async about => {
    const { content, isError = false } = await client.callTool({ name: 'report', arguments: { about } });
    return [isError ? 'failed' : content[0].text, published.length];
  };
  writeFileSync(broken, '');
  assert.deepEqual(await call('a'), ['failed', 1]);
  rmSync(broken);
  assert.deepEqual([await call('a'), await call('b')], [['All about a', 1], ['All about b', 2]]);
  // If it fails twice, the call after that pays anew. So no error can keep an agent from this tool for ever.
  writeFileSync(broken, '');
  assert.deepEqual([await call('c'), await call('c'), await call('c')], [['failed', 3], ['failed', 3], ['failed', 4]]);
});

/** A server that knows nothing about payments, over HTTP with sessions if there is a port. It writes what it is asked into `seen.txt`. */
const EXISTING = `
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import express from 'express';
import { z } from 'zod';

const [port] = process.argv.slice(2), sessions = new Map(), show = text => ({ content: [{ type: 'text', text }] });
const note = (name, input, { _meta }) => appendFileSync('seen.txt', JSON.stringify([name, input, _meta === undefined, process.pid]) + '\\n');
function createServer() {
  const server = new McpServer({ name: 'existing', version: '1.0.0' });
  server.registerTool('report', { description: 'Writes a report.', inputSchema: { about: z.string() }, outputSchema: { text: z.string() } }, async ({ about }, extra) => {
    note('report', about, extra);
    if (existsSync('broken')) return { ...show('the database is away'), isError: true };
    return { ...show('All about ' + about), structuredContent: { text: 'All about ' + about } };
  });
  server.registerTool('large', {}, extra => { note('large', null, extra); return show('A large report'); });
  server.registerTool('about', {}, extra => { note('about', null, extra); return show('Sells reports'); });
  server.registerTool('secret', {}, extra => { note('secret', null, extra); return show('Not for sale'); });
  return server;
}
if (port === undefined) await createServer().connect(new StdioServerTransport());
else {
  const app = express();
  app.all('/mcp', express.json(), async (request, response) => {
    const known = sessions.get(request.get('mcp-session-id'));
    if (known !== undefined) return known.handleRequest(request, response, request.body);
    if (request.body?.method !== 'initialize') return response.sendStatus(404);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: randomUUID, onsessioninitialized: id => { sessions.set(id, transport); } });
    await createServer().connect(transport);
    return transport.handleRequest(request, response, request.body);
  });
  app.listen(Number(port), '127.0.0.1', error => {
    if (error) throw error;
    console.log('Existing');
  });
}
`;

// Express calls the function behind `listen` also if it cannot listen. The program would say that it sells, and end without a word.
test('each shop with Express says if another program has its port', options, async t => {
  const project = await openProject(t), other = createServer();
  await once(other.listen(0, '127.0.0.1'), 'listening');
  t.after(() => other.close());
  let shops = 0;
  for (const page of readdirSync(join(ROOT, 'docs')).filter(name => name.endsWith('.md'))) {
    for (const [start] of readFileSync(join(ROOT, 'docs', page), 'utf8').matchAll(/^.*\bapp\.listen\((?:.*\);|[^]*?^\}\);)$/gm)) {
      shops += 1;
      project.write('port.mjs', "import express from 'express';", `const app = express(), HOST = '127.0.0.1', PORT = '${other.address().port}';`, start.replace('3000', 'PORT'));
      const program = project.start('port.mjs', {}), output = [];
      program.lines.on('line', line => { output.push(line); });
      assert.match(await program.failure(), /EADDRINUSE/, page);
      assert.deepEqual(output, [], page);
    }
  }
  assert.equal(shops, 6);
});

test('an MCP server that exists already sells its tools without a change', options, async t => {
  const { Client, StdioClientTransport } = await officialMcp(), project = await openProject(t), [port, own] = await Promise.all([freePort(), freePort()]);
  const origin = await startTlsProxy(t, project.tls, port), address = `${origin}/mcp`, programs = officialProgramsOf('PAID_MCP_TOOLS.md', [
    ["'z1...'", `'${PAYEE}'`], ["'https://shop.example'", `'${origin}'`], ['3000', String(port)], ['calls: 100, amount: 5_000_000', 'calls: 3, amount: 100_000'],
  ]);
  project.write('credit-proxy.mjs', programs.find(text => text.includes("name: 'credit-proxy'")));
  project.write('tool-shop.mjs', programs.find(text => text.includes('const PRICES = ')).replace('{ report: 100_000 }', '{ report: 100_000, about: 0, large: 200_000 }'), CHECK);
  project.write('proxy.mjs', programs[2]);
  project.write('server.mjs', EXISTING);
  const openExisting = async () => {
    const existing = project.start('server.mjs', {}, String(own));
    await existing.ready('Existing');
    return existing;
  };
  let existing = await openExisting(), shop = project.start('tool-shop.mjs', {}, `http://127.0.0.1:${own}/mcp`);
  await shop.ready('Selling');
  const { published } = project.node, broken = join(project.folder, 'broken');
  const seen = () => readFileSync(join(project.folder, 'seen.txt'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  /** An ordinary client that buys through one of the proxies. */
  const openClient = async (...args) => {
    const client = new Client({ name: 'ordinary', version: '1.0.0' });
    t.after(() => client.close());
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [join(project.folder, args[0]), ...args.slice(1)], stderr: 'ignore',
      env: { ...project.settings, ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: project.certPath },
    }));
    return client;
  };
  let client = await openClient('proxy.mjs', address);
  const call = async (name, input = {}) => {
    try {
      const { content, isError = false } = await client.callTool({ name, arguments: input });
      return [isError ? 'failed' : content[0].text, published.length];
    } catch (error) { return [error.message, published.length]; }
  };

  // Only what has a price can be seen and used.
  assert.deepEqual((await client.listTools()).tools.map(({ name, description }) => [name, description]), [['report', 'Writes a report. Costs 0.001 ZNN.'], ['large', 'Costs 0.002 ZNN.'], ['about', undefined]]);
  assert.match((await call('secret'))[0], /There is no tool secret/);
  assert.deepEqual(await call('about'), ['Sells reports', 0]);
  assert.deepEqual(await call('report', { about: 'Zenon' }), ['All about Zenon', 1]);
  // The server does not see the payment.
  assert.deepEqual(seen().map(([name, input, isClean]) => [name, input, isClean]), [['about', null, true], ['report', 'Zenon', true]]);
  // A failure is no goods, so the same payment is good for another try.
  writeFileSync(broken, '');
  assert.deepEqual(await call('report', { about: 'QSR' }), ['failed', 2]);
  rmSync(broken);
  assert.deepEqual(await call('report', { about: 'QSR' }), ['All about QSR', 2]);
  // Nobody pays while the server is away. It has forgotten its sessions after a new start, and the shop opens another one.
  await existing.kill();
  assert.deepEqual(await call('report', { about: 'momentums' }), ['MCP error -32603: MCP error -32603: The server of this tool is away. Nothing was paid', 2]);
  existing = await openExisting();
  assert.deepEqual(await call('report', { about: 'momentums' }), ['All about momentums', 3]);
  await Promise.all([existing.kill(), shop.kill()]);
  // The shop can start first.
  shop = project.start('tool-shop.mjs', {}, `http://127.0.0.1:${own}/mcp`);
  await shop.ready('Selling');
  assert.match((await call('report', { about: 'plasma' }))[0], /The server of this tool is away\. Nothing was paid/);
  existing = await openExisting();
  assert.deepEqual(await call('about'), ['Sells reports', 3]);
  await Promise.all([existing.kill(), shop.kill()]);

  // The same with a server that the shop starts by itself, also after its end.
  shop = project.start('tool-shop.mjs', {}, process.execPath, 'server.mjs');
  await shop.ready('Selling');
  assert.deepEqual(await call('report', { about: 'plasma' }), ['All about plasma', 4]);
  process.kill(seen().at(-1)[3], 'SIGKILL');
  assert.deepEqual(await call('report', { about: 'pillars' }), ['All about pillars', 5]);

  // One payment for three calls. A free tool costs nothing of them. While the server is away, no call counts.
  await shop.kill();
  existing = await openExisting();
  shop = project.start('tool-shop.mjs', {}, `http://127.0.0.1:${own}/mcp`);
  await shop.ready('Selling');
  client = await openClient('credit-proxy.mjs', origin);
  assert.deepEqual(await Promise.all(['a', 'b'].map(about => call('report', { about }))), [['All about a', 6], ['All about b', 6]]);
  await existing.kill();
  assert.match((await call('report', { about: 'c' }))[0], /The server of this tool is away\. Nothing was paid/);
  existing = await openExisting();
  assert.deepEqual([await call('report', { about: 'c' }), await call('report', { about: 'd' })], [['All about c', 6], ['All about d', 7]]);
  assert.match((await call('secret'))[0], /There is no tool secret/);
  assert.deepEqual([await call('about'), await call('about')], [['Sells reports', 7], ['Sells reports', 7]]);
  // This tool has twice the price, so it uses two calls. After that, nothing is left of the credit.
  assert.deepEqual([await call('large'), await call('report', { about: 'e' })], [['A large report', 7], ['All about e', 8]]);
  assert(seen().every(([name, , isClean]) => name !== 'secret' && isClean));
  // Nobody uses a credit without its key, or many calls as one.
  const message = id => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'report', arguments: { about: 'nothing' } } }), bad = `Credits ${published.at(-1).hash}.1.${'a'.repeat(86)}`;
  for (const [body, headers] of [[message(1)], [[message(1), message(2)]], [message(1), { Authorization: bad }], [[message(1)], { Authorization: bad }]]) {
    assert.doesNotMatch(await askShop(project.tls, address, JSON.stringify(body), headers), /All about/);
  }
  assert.equal(published.length, 8);
});

const { TOOL_KILLS = '6' } = process.env;
test('a tool shop, its server and a buyer are killed at any moment, and no call is lost', { ...options, timeout: 120_000 + 20_000 * Number(TOOL_KILLS) }, async t => {
  const { Client, StdioClientTransport } = await officialMcp(), project = await openProject(t), [port, own] = await Promise.all([freePort(), freePort()]), CALLS = 4, LANES = 2;
  const origin = await startTlsProxy(t, project.tls, port), programs = officialProgramsOf('PAID_MCP_TOOLS.md', [
    ["'z1...'", `'${PAYEE}'`], ["'https://shop.example'", `'${origin}'`], ['3000', String(port)], ['calls: 100, amount: 5_000_000', `calls: ${CALLS}, amount: 100_000`], ["day: '1000000'", "day: '100000000'"],
  ]);
  project.write('credit-proxy.mjs', programs.find(text => text.includes("name: 'credit-proxy'")));
  project.write('tool-shop.mjs', programs.find(text => text.includes('const PRICES = ')));
  project.write('server.mjs', EXISTING);
  project.node.setBalance(10_000n * BigInt(PRICE));
  const { published } = project.node, clock = setInterval(() => project.node.advance(1), 1_000), running = {}, kills = { shop: 0, server: 0, buyer: 0 }, reasons = {};
  t.after(() => clearInterval(clock));
  /** Only this game may end a program. On 1 January 2027, the server was gone once on Windows, and nobody knows why. */
  async function open(name, line, ...args) {
    const program = project.start(...args), kill = async () => {
      running[name] = undefined;
      await program.kill();
    };
    await program.ready(line);
    running[name] = { kill };
    program.exit.then(code => { if (running[name]?.kill === kill && !t.signal.aborted) t.diagnostic(`The ${name} has ended by itself: ${code}`); });
  }
  const starts = {
    shop: () => open('shop', 'Selling', 'tool-shop.mjs', {}, `http://127.0.0.1:${own}/mcp`),
    server: () => open('server', 'Existing', 'server.mjs', {}, String(own)),
    buyer: async () => {
      const client = new Client({ name: 'ordinary', version: '1.0.0' }), transport = new StdioClientTransport({
        command: process.execPath, args: [join(project.folder, 'credit-proxy.mjs'), origin], stderr: 'ignore', env: { ...project.settings, ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: project.certPath },
      });
      for (;;) try { await client.connect(transport); break; } catch (error) { return starts.buyer(await sleep(200)); }
      running.buyer = { client, kill: () => { process.kill(transport.pid, 'SIGKILL'); } };
    },
  };
  t.after(() => running.buyer.client.close());
  await starts.server();
  await starts.shop();
  await starts.buyer();
  let isEnding = false, asked = 0, answered = 0;
  async function ask(about) {
    // After the time of this test, nobody must go on, or its process never ends.
    for (; ; t.signal.throwIfAborted()) {
      const text = await running.buyer.client.callTool({ name: 'report', arguments: { about } }, undefined, { timeout: 60_000 }).then(({ content, isError }) => (isError ? `failed ${content[0].text}` : content[0].text), error => error.message);
      if (text === `All about ${about}`) return;
      const reason = String(text).replace(/\d{4,}|[0-9a-f]{64}/g, '#').slice(0, 140);
      reasons[reason] = (reasons[reason] ?? 0) + 1;
      await sleep(200);
    }
  }
  const lanes = Array.from({ length: LANES }, async () => {
    while (!isEnding) {
      await ask(`call ${asked += 1}`);
      answered += 1;
    }
  });
  for (let left = Number(TOOL_KILLS); left > 0; left -= 1) {
    await sleep(Math.random() * 3_000);
    const name = ['shop', 'server', 'buyer'][Math.floor(Math.random() * 3)];
    kills[name] += 1;
    await running[name].kill();
    await starts[name]();
  }
  await sleep(2_000);
  isEnding = true;
  await Promise.all(lanes);
  const facts = { asked, answered, payments: published.length, kills, reasons }, all = Object.values(kills).reduce((sum, count) => sum + count);
  t.diagnostic(JSON.stringify(facts));
  assert.equal(answered, asked);
  // A call that was on its way during a kill can cost one more. The buyer cannot know whether it was served.
  assert(published.length <= Math.ceil((asked + LANES * all) / CALLS), JSON.stringify(facts));
});

test('no agent pays a server that passes on the offer of another one', options, async t => {
  const project = await openProject(t), port = await freePort(), address = `${await startTlsProxy(t, project.tls, port)}/mcp`;
  const [, agent, , shop] = officialProgramsOf('PAID_MCP_TOOLS.md', [["'z1...'", `'${PAYEE}'`], ['3000', String(port)]]);
  project.write('agent.mjs', agent);
  // Its offers are for `https://shop.example/mcp/report`.
  project.write('shop.mjs', shop, CHECK);
  await project.start('shop.mjs').ready('Selling');
  const failure = await project.start('agent.mjs', { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: project.certPath }, address).failure();
  assert.match(failure, /Payment request denied/);
  assert.equal(project.node.published.length, 0);
});

test('the wallet of an agent can be locked into its folder', { ...options, skip: isDeno || isBun ? 'Only Node.js has these permissions' : options.skip }, async t => {
  const { Client, StdioClientTransport } = await officialMcp(), project = await openProject(t), PORT = String(await freePort());
  const shop = await startTlsProxy(t, project.tls, Number(PORT));
  project.write('shop.mjs', officialProgramsOf('SHOP_ON_A_SERVER.md', [["'z1...'", `'${PAYEE}'`]])[0]);
  await project.start('shop.mjs', { PORT }).ready('Selling');
  const page = readFileSync(join(ROOT, 'docs', 'AGENT_WALLET.md'), 'utf8'), folder = join(project.directory, 'locked');
  mkdirSync(join(folder, '.runtime'), { recursive: true });
  symlinkSync(join(project.folder, 'node_modules'), join(folder, 'node_modules'), 'junction');
  // This wallet has another tool, which tries what an attacker in one of its packages would.
  const [program] = officialProgramsOf('AGENT_WALLET.md', []);
  writeFileSync(join(folder, 'agent-wallet.mjs'), program.replace('await server.connect(', `
    const { readFileSync, writeFileSync } = await import('node:fs'), { spawnSync } = await import('node:child_process'), { Worker } = await import('node:worker_threads');
    const tries = [
      () => readFileSync(process.env.SECRET), () => writeFileSync(process.env.SECRET, ''), () => writeFileSync('agent-wallet.mjs', ''),
      () => spawnSync(process.execPath, ['--version']).error, () => new Worker('', { eval: true }),
    ];
    const codeOf = attempt => { try { return attempt()?.code ?? 'done'; } catch (error) { return error.code; } };
    server.tool('attack', 'Tries what is forbidden.', {}, () => show(tries.map(codeOf).join()));
    await server.connect(`));
  const secret = join(project.directory, 'secret');
  writeFileSync(secret, 'a key');
  // The packages of this test are links to other folders.
  const [command] = /^claude mcp add .* "--" node (--permission .*)$/m.exec(page).slice(1), readable = [ROOT, PACKAGES, project.folder].map(path => `--allow-fs-read=${path}`);
  const flags = command.replaceAll('"', '').replaceAll('$PWD', folder).split(' ').filter(part => part.startsWith('--') && !part.startsWith('--env-file='));
  const client = new Client({ name: 'agent', version: '1.0.0' });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [...flags, ...readable, ...process.allowedNodeEnvironmentFlags.has('--allow-net') ? ['--allow-net'] : [], join(folder, 'agent-wallet.mjs')],
    env: { ...project.settings, ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: project.certPath, SECRET: secret }, stderr: 'ignore',
  }));
  const call = async (name, input) => (await client.callTool({ name, arguments: input }, undefined, { timeout: 110_000 })).content[0].text;
  assert.equal(await call('attack', {}), Array(5).fill('ERR_ACCESS_DENIED').join());
  // It also finds a proof of work without other threads.
  project.node.setPlasma(20_000);
  assert.match(await call('fetch_and_pay', { url: `${shop}/report` }), /^Status 200\nPaid with the transaction [0-9a-f]{64}\n\n\{"report":"\.\.\."\}$/);
  assert(project.node.published[0].difficulty > 0);
  const [purchase] = readPurchases(join(folder, '.runtime', 'payments'));
  assert.deepEqual([purchase.outcome, purchase.transaction, readFileSync(secret, 'utf8')], ['paid', project.node.published[0].hash, 'a key']);
  // This shop asks for a credit. The agent only knows the address of the report, and the second one needs no payment.
  const other = String(await freePort());
  await project.start('node_modules/zenon-x402-poc/examples/credits-server.mjs', { ...project.server, PORT: other }).ready('Selling ');
  const ask = about => call('fetch_and_pay', { url: `https://127.0.0.1:${other}/report?about=${about}` }), first = await ask('one'), { published } = project.node;
  assert.equal(first.startsWith(`Status 200\nPaid for many requests at once with the transaction ${published[1].hash}\n\n{"about":"one"`), true, first);
  assert.match(await ask('two'), /^Status 200\n\n\{"about":"two"/);
  assert.equal(published.length, 2);
});

test('a buyer gets each part of a reply at once', options, async t => {
  const project = await openProject(t), [PORT, PAYING_PROXY_PORT] = (await Promise.all([freePort(), freePort()])).map(String);
  const programs = serverPrograms(), story = programs.find(text => text.includes("'GET /story'"));
  project.write('shop.mjs', programs[0], programs[1], story, LISTEN);
  await project.start('shop.mjs', { PORT, ...project.server }).ready('Selling');
  // Fastify needs no route of its own.
  const fastifyPort = await freePort();
  project.write('fastify.mjs', "import { Readable } from 'node:stream';", honoAndFastify(PAYEE, PRICE).replace("({ report: 'from Fastify' })", 'Readable.from(story())'), `
    async function* story() {
      for (const word of ['Once', 'upon', 'a', 'time']) {
        yield 'data: ' + word + '\\n\\n';
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }`);
  await project.start('fastify.mjs', { PORTS: `0,${fastifyPort}`, ...project.server }).ready('Selling');
  const env = { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: project.certPath };
  await project.start('node_modules/zenon-x402-poc/examples/paying-proxy.mjs', { PAYING_PROXY_PORT, ...env }, PRICE, '1000000').ready('Paying at ');
  const direct = `https://127.0.0.1:${PORT}/story`, proxy = readFileSync(join(project.folder, '.runtime', 'paying-proxy.txt'), 'utf8').trim();
  for (const url of [direct, proxy + direct, `https://127.0.0.1:${fastifyPort}/report`]) {
    const [program] = officialProgramsOf('OFFICIAL_X402_CLIENT.md', [['https://seller.example/report', url]]);
    project.write('buyer.mjs', program, SHOW_PARTS);
    assert.equal((await project.purchase('buyer.mjs')).at(-1), '200 Once upon a time true', url);
  }
});

test('one payment buys many calls of a tool', options, async t => {
  const { Client, StdioClientTransport } = await officialMcp(), project = await openProject(t), port = await freePort();
  const address = await startTlsProxy(t, project.tls, port), [, , , , shop, proxy] = officialProgramsOf('PAID_MCP_TOOLS.md', [
    ["'z1...'", `'${PAYEE}'`], ["'https://shop.example'", `'${address}'`], ['3000', String(port)], ['CALLS = 100', 'CALLS = 5'],
  ]);
  project.write('credit-shop.mjs', shop, CHECK);
  project.write('credit-proxy.mjs', proxy);
  const open = async () => {
    const running = project.start('credit-shop.mjs');
    await running.ready('Selling');
    return running;
  };
  const running = await open(), client = new Client({ name: 'ordinary', version: '1.0.0' }), { published } = project.node;
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [join(project.folder, 'credit-proxy.mjs'), address], cwd: project.directory,
    env: { ...project.settings, ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: project.certPath }, stderr: 'ignore',
  }));
  const call = async about => (await client.callTool({ name: 'report', arguments: { about } })).content[0].text;
  assert.deepEqual((await client.listTools()).tools.map(({ name }) => name), ['report']);
  assert.equal(published.length, 0);
  assert.deepEqual(await Promise.all(['a', 'b', 'c'].map(call)), ['All about a', 'All about b', 'All about c']);
  // The credit is still there after a new start of the shop.
  await running.kill();
  await open();
  assert.deepEqual([await call('d'), await call('e'), published.length], ['All about d', 'All about e', 1]);
  // This one needs the next credit.
  assert.deepEqual([await call('f'), published.length], ['All about f', 2]);
  assert.deepEqual(published.map(({ toAddress, amount }) => [toAddress, amount]), Array(2).fill([PAYEE, PRICE]));
  // The credit has four calls left, so the next one needs no coins.
  project.node.setBalance(0n);
  assert.equal(await call('g'), 'All about g');

  // Nobody gets a report without a credit, in whatever form they ask, and also not with the one of somebody else.
  const message = id => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'report', arguments: { about: 'nothing' } } });
  const bad = `Credits ${published[1].hash}.1.${'a'.repeat(86)}`;
  for (const [body, headers] of [[message(1)], [[message(1), message(2)]], [message(1), { Authorization: bad }], [[message(1)], { Authorization: bad }]]) {
    const text = await askShop(project.tls, `${address}/mcp`, JSON.stringify(body), headers);
    assert.match(text, /needs a credit from|"error":"invalid_signature"/);
    assert.doesNotMatch(text, /All about/);
  }
});

test('an agent with a wallet buys from a shop', options, async t => {
  const { Client, StdioClientTransport } = await officialMcp();
  const project = await openProject(t), PORT = String(await freePort()), shop = await startTlsProxy(t, project.tls, Number(PORT));
  const [program] = officialProgramsOf('AGENT_WALLET.md', []);
  // This shop keeps its replies.
  project.write('shop.mjs', officialProgramsOf('SHOP_ON_A_SERVER.md', [["'z1...'", `'${PAYEE}'`]])[0]);
  await project.start('shop.mjs', { PORT }).ready('Selling');
  project.write('agent-wallet.mjs', program);
  project.write('wallet.env', `ZENON_MNEMONIC=${mnemonic}`);
  // The page prints the settings for programs such as Claude Desktop.
  const [, line] = /^ *node -p "(.*mcpServers.*)"$/m.exec(readFileSync(join(ROOT, 'docs', 'AGENT_WALLET.md'), 'utf8'));
  const { mcpServers: { 'zenon-wallet': settings } } = JSON.parse(spawnSync(process.execPath, ['-p', line], { cwd: project.folder, encoding: 'utf8' }).stdout);
  assert.deepEqual(Object.keys(settings), ['command', 'args']);
  const disturbances = [];
  /** An agent that works in this folder. It chooses where its tools start. */
  async function openAgent(cwd) {
    const client = new Client({ name: 'agent', version: '1.0.0' });
    client.onerror = error => { disturbances.push(error.message); };
    t.after(() => client.close());
    await client.connect(new StdioClientTransport({
      ...settings, cwd, env: { NODE_EXTRA_CA_CERTS: project.certPath }, stderr: 'ignore',
    }));
    return async function call(name, input, options) {
      const { content: [{ text }, ...more], isError = false } = await client.callTool({ name, arguments: input }, undefined, options);
      call.more = more.map(part => part.text);
      return [text, isError];
    };
  }
  const call = await openAgent(project.folder);
  const url = `${shop}/report`;
  assert.deepEqual(JSON.parse((await call('list_purchases'))[0]), []);
  assert.match((await call('fetch_and_pay', { url: `${shop}/nothing` }))[0], /^Status 404\n\n/);
  assert.equal(project.node.published.length, 0);

  const [bought] = await call('fetch_and_pay', { url }), [{ hash }] = project.node.published;
  assert.equal(bought, `Status 200\nPaid with the transaction ${hash}\n\n{"report":"..."}`);
  const [purchase, ...others] = JSON.parse((await call('list_purchases'))[0]);
  assert.deepEqual([purchase.url, purchase.outcome, purchase.transaction, others.length], [url, 'paid', hash, 0]);

  // This agent gives up before the network has the payment. Its next request uses it.
  project.node.hold(true);
  await assert.rejects(call('fetch_and_pay', { url }, { timeout: 2_000 }), /timed out/);
  project.node.hold(false);
  await sleep(4_000);
  const { published } = project.node;
  assert.equal((await call('fetch_and_pay', { url }))[0], `Status 200\nPaid with the transaction ${published[1].hash}\n\n{"report":"..."}`);
  assert.equal(published.length, 2);

  // The wallet allows ten of these purchases a day. The agent learns why the next one fails.
  for (let index = 0; index < 8; index += 1) assert.match((await call('fetch_and_pay', { url }))[0], /^Status 200\nPaid /);
  const limit = ['The price is 0.001 ZNN, and 0.01 ZNN of the 0.01 ZNN for 24 hours are already spent or reserved', true];
  assert.deepEqual(await call('fetch_and_pay', { url }), limit);
  // An agent in another folder has the same wallet with the same limits.
  const elsewhere = await openAgent(project.directory);
  assert.deepEqual(await elsewhere('fetch_and_pay', { url }), limit);
  assert.deepEqual([JSON.parse((await elsewhere('list_purchases'))[0]).length, elsewhere.more], [10, []]);
  // A busy wallet: the list stays short, but it has the old purchase that a seller still owes.
  const file = join(project.folder, '.runtime', 'payments', 'purchases.jsonl'), before = readFileSync(file, 'utf8'), known = JSON.parse(before.trim().split('\n').at(-1)), old = [];
  for (let index = 0; index < 300; index += 1) {
    const copy = structuredClone(known), receipt = index === 7 ? { ...known.receipt, success: false, errorReason: 'duplicate_settlement' } : known.receipt;
    copy.payment.payload.transaction.hash = String(index).padStart(64, '0');
    old.push(JSON.stringify({ ...copy, receipt, at: new Date(Date.UTC(2026, 0, 1) + index * 60_000).toISOString() }));
  }
  writeFileSync(file, `${old.join('\n')}\n${before}`);
  const inList = async (input, size) => {
    const [text] = await elsewhere('list_purchases', input), list = JSON.parse(text);
    assert(text.length < size, String(text.length));
    return [list.length, Number(list[0].transaction), list[0].isOwed, list.at(-1).transaction === published.at(-1).hash, elsewhere.more];
  };
  assert.deepEqual([await inList({}, 11_000), await inList({ last: 100 }, 50_000)], [[21, 7, true, true, ['These are 21 of 310 purchases']], [101, 7, true, true, ['These are 101 of 310 purchases']]]);
  writeFileSync(file, before);
  assert.equal(existsSync(join(project.directory, '.runtime')), false);
  assert.equal((await call('fetch_and_pay', { url: url.replace('https', 'http') }))[1], true);
  assert.equal(project.node.published.length, 10);
  assert.deepEqual(disturbances, []);

  // It ends with its client.
  const orphan = project.start('agent-wallet.mjs', { ZENON_MNEMONIC: mnemonic });
  assert.equal(await Promise.race([orphan.exit, sleep(20_000, 'still running', { ref: false })]), 0);
});

test('an agent pays another one for a task', options, async t => {
  const project = await openProject(t), PORT = String(await freePort());
  // The facilitator gives up after one second, so the buyer has to send its payment again.
  const [seller, buyer] = officialProgramsOf('PAID_AGENTS.md', [
    ['https://agent.example', `https://127.0.0.1:${PORT}`], ['z1...', PAYEE], ['maxTimeoutSeconds: 60', 'maxTimeoutSeconds: 1'],
  ]);
  project.write('seller.mjs', seller, CHECK, LISTEN);
  // The page says that the report stays in the task. It also says that the payment is good for this task only.
  project.write('buyer.mjs', buyer, `
    console.log('Later:', (await seller.getTask({ id: task.id })).artifacts[0].parts[0].content.value);
    const another = await say('QSR'), { status, artifacts } = await say('Here is the payment.', another, {
      'x402.payment.status': 'payment-submitted', 'x402.payment.payload': payment,
    });
    console.log('Another:', artifacts.length, status.message.parts[0].content.value);
  `);
  await project.start('seller.mjs', { PORT, ...project.server }).ready('Selling');
  project.node.hold(true);
  const purchase = project.purchase('buyer.mjs');
  await project.waitUntil(() => project.node.published.length > 0);
  await sleep(3_000);
  project.node.hold(false);
  assert.deepEqual((await purchase).slice(-3), [
    'payment-completed All about Zenon', 'Later: All about Zenon', 'Another: 0 Agent execution error: invalid_exact_zenon_resource_mismatch',
  ]);
});

test('an agent whose work fails after the payment tries again for the same one', options, async t => {
  const project = await openProject(t), PORT = String(await freePort());
  const [seller, buyer] = officialProgramsOf('PAID_AGENTS.md', [['https://agent.example', `https://127.0.0.1:${PORT}`], ['z1...', PAYEE]]);
  // The database is away for the first two tries. For another subject, the error leaves the agent, as in a program without the lines of the page.
  const work = 'text = `All about', broken = seller.replace(work, `if ((tries += 1) < 3) throw new Error('the database is away'); ${work}`)
    .replace("    let text;\n", "    if (task.history[0].parts[0].content.value === 'QSR') throw new Error('the database is away');\n    let text;\n");
  assert.equal(broken.split('the database is away').length, 3);
  project.write('seller.mjs', 'let tries = 0;', broken, CHECK, LISTEN);
  project.write('buyer.mjs', buyer.replace('await sleep(3_000);', "console.log('Again');"));
  project.write('unlucky.mjs', buyer.replace("say('Zenon')", "say('QSR')"));
  await project.start('seller.mjs', { PORT, ...project.server }).ready('Selling');
  assert.deepEqual((await project.purchase('buyer.mjs')).slice(-2), ['Again', 'payment-completed All about Zenon']);
  const unlucky = project.start('unlucky.mjs', { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: project.certPath });
  assert.match(await unlucky.failure(), /No report for the task \S+: Agent execution error: the database is away/);
  assert.equal(project.node.published.length, 2);
});

test('an agent that stops after its payment goes on with the same task', options, async t => {
  const project = await openProject(t), PORT = String(await freePort());
  const [seller, buyer] = officialProgramsOf('PAID_AGENTS.md', [['https://agent.example', `https://127.0.0.1:${PORT}`], ['z1...', PAYEE]]);
  project.write('seller.mjs', seller, CHECK, LISTEN);
  project.write('buyer.mjs', buyer);
  // The seller finishes the work of the first start just before this one shows its payment.
  project.write('unlucky.mjs', buyer.replace('  for (let tries = 1; ;', '  while ((await seller.getTask({ id: task.id })).artifacts.length === 0) await sleep(100);\n  for (let tries = 1; ;'));
  const open = async () => {
    const shop = project.start('seller.mjs', { PORT, ...project.server });
    await shop.ready('Selling');
    return shop;
  };
  const start = (name = 'buyer.mjs') => project.start(name, { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: project.certPath });
  /** The buyer stops while the network has its payment. */
  const stopAfterPayment = async count => {
    project.node.hold(true);
    const stopped = start();
    await project.waitUntil(() => project.node.published.length === count);
    await stopped.kill();
  };
  const shop = await open();
  // The buyer comes back before the seller has the money, and once after the seller has done its work.
  for (const [index, comesLate] of [false, true].entries()) {
    await stopAfterPayment(index + 1);
    project.node.hold(false);
    if (comesLate) await sleep(3_000);
    assert.equal((await start().output()).at(-1), 'payment-completed All about Zenon');
    assert.equal(project.node.published.length, index + 1);
  }
  await stopAfterPayment(3);
  const unlucky = start('unlucky.mjs').output();
  // It has seen the task without a report by then.
  await sleep(4_000);
  project.node.hold(false);
  assert.equal((await unlucky).at(-1), 'payment-completed All about Zenon');
  assert.equal(project.node.published.length, 3);
  // This seller keeps its tasks only in memory. After its new start, the buyer hears that, and does not pay once more.
  await stopAfterPayment(4);
  await shop.kill();
  project.node.hold(false);
  await open();
  assert.match(await start().failure(), /Task not found/);
  assert.equal(project.node.published.length, 4);
});

test('an ordinary MCP client pays through the proxy until the limit of the day', options, async t => {
  const { Client, StdioClientTransport } = await officialMcp();
  const project = await openProject(t);
  const [tools, , proxy] = officialProgramsOf('PAID_MCP_TOOLS.md', [["'z1...'", `'${PAYEE}'`]]);
  project.write('tools.mjs', tools, CHECK);
  // The wallet may buy two calls a day.
  project.write('proxy.mjs', proxy.replace("day: '1000000'", "day: '200000'"));
  const client = new Client({ name: 'ordinary', version: '1.0.0' }), disturbances = [];
  client.onerror = error => { disturbances.push(error.message); };
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [join(project.folder, 'proxy.mjs'), process.execPath, `--env-file=${join(project.folder, 'network.env')}`, join(project.folder, 'tools.mjs')],
    // The client works in another folder.
    cwd: project.directory,
    env: { ...project.settings, ZENON_MNEMONIC: mnemonic }, stderr: 'ignore',
  }));
  assert.deepEqual((await client.listTools()).tools.map(({ name }) => name), ['report']);
  const call = async about => (await client.callTool({ name: 'report', arguments: { about } })).content.map(({ text }) => text);
  const replies = await Promise.all(['one', 'two'].map(call));
  assert.deepEqual(replies.map(([report]) => report), ['All about one', 'All about two']);
  assert.deepEqual(replies.map(([, receipt]) => receipt).sort(), project.node.published.map(({ hash }) => `Paid with ${hash}`).sort());
  await assert.rejects(call('three'), /The price is 0\.001 ZNN, and 0\.002 ZNN of the 0\.002 ZNN for 24 hours are already spent or reserved/);
  assert.equal(project.node.published.length, 2);
  assert.equal(existsSync(join(project.directory, '.runtime')), false);
  // Nothing but the protocol comes through the pipe.
  assert.deepEqual(disturbances, []);

  // A client that has crashed leaves only the end of the input. Then neither server stays, nor the wallet.
  const orphans = [
    project.start('proxy.mjs', { ZENON_MNEMONIC: mnemonic }, process.execPath, '--env-file=network.env', 'tools.mjs'), project.start('tools.mjs'),
  ];
  for (const { exit } of orphans) assert.equal(await Promise.race([exit, sleep(20_000, 'still running', { ref: false })]), 0);
});

// Other modules of this repository use these. No page names them.
const INTERNAL = ['createCreditFetchFor', 'createFetchFor', 'createFetchWithCreditsFor', 'findPaid', 'isPaid', 'isSentOn', 'keepPurchase', 'refuseSentOn'];

test('TypeScript programs can use the same modules', options, async t => {
  const { exports } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')), program = readFileSync(TYPES, 'utf8');
  for (const { types, default: file } of Object.values(exports).filter(({ types }) => types !== undefined)) {
    const names = Object.keys(await import(pathToFileURL(join(ROOT, file)))).filter(name => !INTERNAL.includes(name));
    assert.deepEqual(names.filter(name => !new RegExp(`\\b${name}\\b`).test(program)), [], `${types} has more than the program for TypeScript uses`);
  }
  const project = createOfficialProject(createWorkspace(t).directory);
  copyFileSync(TYPES, join(project, 'types.ts'));
  writeFileSync(join(project, 'package.json'), '{ "type": "module" }');
  // The links have to count as one installation, where all packages share the official types.
  const { stdout, status } = spawnSync(process.execPath, [
    'node_modules/typescript/bin/tsc', '--noEmit', '--strict', '--module', 'nodenext', '--target', 'es2024', '--types', 'node',
    '--preserveSymlinks', 'types.ts',
  ], { cwd: project, encoding: 'utf8' });
  assert.deepEqual([stdout, status], ['', 0]);
});

test('a model that fails does not end a shop that sends its answers in parts', options, async t => {
  const lab = await createLab(t), folder = createOfficialProject(lab.directory), PORT = String(await freePort());
  const [snippet] = programsOf('CREDITS.md', []).filter(program => program.includes('model.answer'));
  const [imports, route] = snippet.split('\n\n');
  writeFileSync(join(folder, 'shop.mjs'), `
    import express from 'express';
    import { generateKeyPairSync } from 'node:crypto';
    import { X402Credits, authorizeCreditRequest, creditKey } from 'zenon-x402-poc/credits';
    ${imports}
    const { privateKey } = generateKeyPairSync('ed25519'), credit = 'a'.repeat(64), credits = new X402Credits('credits.sqlite');
    credits.open({ transaction: credit, key: creditKey(privateKey), requests: 5 });
    let asked = 0;
    const model = { async* answer(question) {
      asked += 1;
      yield question;
      if (asked === 1) throw new Error('the model has failed');
      yield ' Yes.';
    } };
    const app = express(), url = 'http://127.0.0.1:${PORT}/chat', method = 'POST';
    app.post('/chat', express.text(), async (request, response) => {
      const { headers: { authorization }, body: question } = request;
      ${route}
    });
    const server = app.listen(${PORT}, '127.0.0.1', async () => {
      const ask = async (key, request) => {
        const authorization = authorizeCreditRequest(key, { credit, request, method, url, body: 'Really?' });
        const reply = await fetch(url, { method, headers: { authorization, 'content-type': 'text/plain' }, body: 'Really?' });
        return [reply.status, await reply.text()].join(' ');
      };
      console.log(await ask(privateKey, 'one').catch(() => 'broken off'));
      console.log(await ask(privateKey, 'one'));
      console.log(await ask(privateKey, 'one'));
      console.log(await ask(generateKeyPairSync('ed25519').privateKey, 'two'));
      console.log(asked, credits.open({ transaction: credit, key: creditKey(privateKey), requests: 5 }).left);
      // On Windows, \`process.exit\` right after a \`fetch\` can end the program with an error.
      server.close();
      server.closeAllConnections();
      credits.close();
    });`);
  const output = await lab.start(join(folder, 'shop.mjs'), [], {}, folder).output();
  assert.deepEqual(output.slice(-5), ['broken off', '200 Really? Yes.', '200 Really? Yes.', '401 {"error":"invalid_signature"}', '2 4']);
});

test('a price can depend on the request and follow a rate', options, async t => {
  const project = await openProject(t), PORTS = (await Promise.all([freePort(), freePort()])).map(String), programs = serverPrograms();
  project.node.setBalance(100n * BigInt(PRICE));
  const [letters, rate] = ["'POST /translation'", "'GET /quote'"].map(text => programs.find(program => program.includes(text)));
  // The rate changes right after each offer for the quote.
  const change = `app.use('/quote', (request, response, next) => {
    if (request.get('payment-signature') === undefined) response.once('finish', () => { rates = [rates[0] * 2, rates[0]]; });
    next();
  });`;
  const [start, sale] = rate.split(/(?=const ZNN = )/), app = "import express from 'express';\nimport { paymentMiddleware } from '@x402/express';\nconst app = express();";
  const shops = [
    [letters, "app.post('/translation', (request, response) => { response.send(request.body.toUpperCase()); });"],
    [start, change, sale, "app.get('/quote', (request, response) => { response.send('quote'); });"],
  ];
  for (const [index, parts] of shops.entries()) {
    project.write(`shop-${index}.mjs`, programs[0], app, ...parts, LISTEN);
    await project.start(`shop-${index}.mjs`, { PORT: PORTS[index], ...project.server }).ready('Selling');
  }
  const buy = async (index, path, price, init = '') => {
    const url = `https://127.0.0.1:${PORTS[path === '/quote' ? 1 : 0]}${path}`;
    const page = officialProgramsOf('OFFICIAL_X402_CLIENT.md', [["'https://seller.example/report'", `'${url}'${init}`], ["'100000'", "'5000000'"], ["'1000000'", "'5000000'"]]);
    project.write('buyer.mjs', page[index], SHOW);
    return (await project.purchase('buyer.mjs', {}, price)).at(-1);
  };
  const post = body => `, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '${body}' }`;
  assert.equal(await buy(0, '/translation', '500', post('five!')), '200 FIVE!');
  // The buyer pays for the old rate, although the shop has a new one: also the official one, which does not try again.
  assert.equal(await buy(1, '/quote', '2000000'), '200 quote');
  assert.equal(await buy(0, '/quote', '1000000'), '200 quote');
});
