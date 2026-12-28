// Runs the shop of docs/OFFICIAL_X402_SERVER.md for Cloudflare Workers as it stands there, in the local runtime of
// Cloudflare. Its facilitator asks for a token. The tool of Cloudflare has a folder of its own, and only the job for
// shops on a server installs it:
//
//   npm ci --ignore-scripts --prefix test-support/official-workers
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { get } from 'node:https';
import { join } from 'node:path';
import test from 'node:test';

import { assertOwnPage } from '../test-support/browser.mjs';
import { buyReport } from '../test-support/buy-report.mjs';
import { ROOT, createLab, createProject, mnemonic, programsOf } from '../test-support/command-lab.mjs';
import { PAYEE, freePort } from '../test-support/workspace.mjs';

const FOLDER = join(ROOT, 'test-support', 'official-workers'), PACKAGES = join(FOLDER, 'node_modules'), PAGE = 'OFFICIAL_X402_SERVER.md';
const PRICE = '100000', TOKEN = 'a token for this test';

test('the page and the test use the same version of the official adapter for Hono', () => {
  const { dependencies } = JSON.parse(readFileSync(join(FOLDER, 'package.json'), 'utf8')), page = readFileSync(join(ROOT, 'docs', PAGE), 'utf8');
  const [, major, version] = /hono@(\d+) @x402\/hono@([\d.]+)/.exec(page);
  assert.deepEqual([version, major], [dependencies['@x402/hono'], dependencies.hono.split('.')[0]]);
});

if (existsSync(PACKAGES)) test('a Worker sells for ZNN with a facilitator on another computer', { timeout: 180_000 }, async t => {
  const lab = await createLab(t), [port, FACILITATOR_PORT] = await Promise.all([freePort(), freePort()]);
  lab.node.setBalance(10n * BigInt(PRICE));
  const project = createProject(lab.directory, readdirSync(PACKAGES).filter(name => !name.startsWith('.')).map(name => join(PACKAGES, name)));
  const facilitator = `http://127.0.0.1:${FACILITATOR_PORT}`, address = `https://127.0.0.1:${port}/report`;
  const programs = programsOf(PAGE, [['z1...', PAYEE]]), program = programs.find(text => text.startsWith('// shop.js\n'));
  const [settings] = programsOf(PAGE, [['https://facilitator.example', facilitator]], 'json');
  const [command] = programsOf(PAGE, [], 'sh').filter(text => text.startsWith('npx wrangler dev ')).map(text => text.trim().replace('npx wrangler ', ''));
  writeFileSync(join(project, '.dev.vars'), `FACILITATOR_TOKEN="${TOKEN}"\n`);
  const open = (shop, config) => {
    writeFileSync(join(project, 'shop.js'), shop);
    writeFileSync(join(project, 'wrangler.jsonc'), config);
    const runtime = lab.start(join(PACKAGES, 'wrangler/bin/wrangler.js'), [
      ...command.replace('practice/tls-key.pem', lab.server.TLS_KEY_FILE).replace('practice/tls-cert.pem', lab.certPath).split(' '),
      '--ip', '127.0.0.1', '--port', String(port), '--show-interactive-dev-session=false',
    ], { HOME: project, CI: '1', NO_COLOR: '1', WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' }, project);
    runtime.lines.resume();
    return runtime;
  };
  const openFacilitator = async env => {
    const running = lab.start('src/facilitator-cli.js', [], { FACILITATOR_PORT: String(FACILITATOR_PORT), FACILITATOR_TOKEN: TOKEN, ...env });
    await running.ready('x402 facilitator listening');
    return running;
  };
  const first = open(program, settings);
  const ask = () => new Promise(resolve => {
    get(address, { ca: lab.tls.cert }, reply => resolve(reply.resume().statusCode)).once('error', () => resolve(undefined));
  });
  // Without its facilitator, the shop cannot say what the report costs. It must not give it away.
  let status;
  await lab.waitUntil(async () => (status = await ask()) !== undefined);
  assert(status >= 500, String(status));
  const firstFacilitator = await openFacilitator();
  // Many visitors come at once, before the shop has asked its facilitator.
  assert.deepEqual(await Promise.all(Array.from({ length: 10 }, ask)), Array(10).fill(402));
  await buyReport(lab, address, PRICE);
  await assertOwnPage(lab, address, '<p class="price">0.001 ZNN</p>');
  // Everybody else needs the token too.
  assert.equal((await fetch(`${facilitator}/supported`)).status, 401);

  // With a namespace of Workers KV, the shop keeps its replies.
  await first.interrupt();
  await firstFacilitator.stop();
  await openFacilitator({ FACILITATOR_ACCEPTS_USED_PAYMENTS: 'yes' });
  const page = readFileSync(join(ROOT, 'docs', PAGE), 'utf8'), [, binding] = /`("kv_namespaces": .*?)` to the settings/.exec(page);
  const keeping = programs.find(text => text.startsWith("app.get('/report', async context")), last = /^app\.get\('\/report'.*\n/m;
  assert.match(program, last);
  const shop = `import { decodePaymentSignatureHeader } from '@x402/core/http';\n${program.replace(last, keeping.replace("'...' }", "'...', id: crypto.randomUUID() }"))}`;
  const config = settings.replace(/\n\}\n$/, `,\n  ${binding}\n}\n`), second = open(shop, config);
  await lab.waitUntil(async () => await ask() === 402);
  const repeat = await buyReport(lab, address, PRICE, { keepsReplies: true });
  await repeat();
  await second.interrupt();
  open(shop, config);
  await lab.waitUntil(() => repeat().then(() => true, () => false));
});

if (existsSync(PACKAGES)) test('esbuild makes a shop and a buyer of one file each', { timeout: 120_000 }, async t => {
  const lab = await createLab(t), PORT = String(await freePort()), folder = join(lab.directory, 'alone');
  lab.node.setBalance(10n * BigInt(PRICE));
  mkdirSync(folder);
  const command = programsOf('X402_SUPPORT.md', [], 'sh').find(text => text.startsWith('npx esbuild ')).replace('npx esbuild', `"${process.execPath}" "${join(PACKAGES, 'esbuild', 'bin', 'esbuild')}"`);
  // The tool of Cloudflare brings esbuild along. The programs are made in this repository, and run in a folder without packages.
  for (const [name, example] of [['shop', 'official-server.mjs'], ['buyer', 'official-client.mjs']]) {
    writeFileSync(join(folder, `${name}.mjs`), `import ${JSON.stringify(join(ROOT, 'examples', example))};\n`);
    const { status, stderr } = spawnSync('sh', ['-c', command.replaceAll('shop.', `${name}.`)], { cwd: folder, encoding: 'utf8' });
    assert.equal(status, 0, stderr);
    rmSync(join(folder, `${name}.mjs`));
  }
  assert.deepEqual(readdirSync(folder).sort(), ['buyer.bundle.mjs', 'shop.bundle.mjs']);
  await lab.start(join(folder, 'shop.bundle.mjs'), [], { PORT, ...lab.server, ZENON_AMOUNT: PRICE }, folder).ready('Selling ');
  const buyer = lab.start(join(folder, 'buyer.bundle.mjs'), [`https://127.0.0.1:${PORT}/paid`, PRICE], { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: lab.certPath }, folder);
  assert.match((await buyer.output()).join('\n'), /Paid with Zenon/);
  assert.deepEqual(lab.node.published.map(({ toAddress, amount }) => [toAddress, amount]), [[PAYEE, PRICE]]);
});
