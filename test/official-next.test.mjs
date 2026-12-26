// Builds the shop of docs/OFFICIAL_X402_SERVER.md for Next.js as it stands there and starts it
// behind a proxy. Another route buys from it. The official adapter for Next has a folder of its own:
//
//   npm ci --ignore-scripts --prefix test-support/official-next
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { get } from 'node:https';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import test from 'node:test';

import { ROOT, createLab, createProject, mnemonic, programsOf } from '../test-support/command-lab.mjs';
import { PAYEE, freePort } from '../test-support/workspace.mjs';
import { startTlsProxy } from '../test-support/tls-proxy.mjs';

const FOLDER = join(ROOT, 'test-support', 'official-next'), PACKAGES = join(FOLDER, 'node_modules'), PAGE = 'OFFICIAL_X402_SERVER.md';

/** The build has no wallet, so the route opens it when it needs it. */
const buyerRoute = url => `
import { createZenonFetch } from 'zenon-x402-poc/fetch';
let pay;
export async function GET() {
  pay ??= createZenonFetch({ limits: { zts1znnxxxxxxxxxxxxx9z4ulx: { payment: '100000' } } });
  return new Response((await pay('${url}')).body);
}
`;

test('the page and the test use the same version of the official adapter for Next', () => {
  const { dependencies } = JSON.parse(readFileSync(join(FOLDER, 'package.json'), 'utf8'));
  const [, version] = /@x402\/next@([\d.]+)/.exec(readFileSync(join(ROOT, 'docs', PAGE), 'utf8'));
  assert.equal(version, dependencies['@x402/next']);
});

test('a server with Next sells and buys for ZNN', {
  timeout: 240_000, skip: existsSync(PACKAGES) ? false : 'The official adapter for Next is not installed',
}, async t => {
  const lab = await createLab(t), port = await freePort(), shop = await startTlsProxy(t, lab.tls, port);
  lab.node.setBalance(1_000_000n);
  // The compiler of Next reads only files below the folder with a lock file, which is this repository.
  mkdirSync(join(ROOT, '.runtime'), { recursive: true, mode: 0o700 });
  const folder = mkdtempSync(join(ROOT, '.runtime', 'next-'));
  t.after(() => rmSync(folder, { recursive: true, maxRetries: 5 }));
  const project = createProject(folder, readdirSync(PACKAGES).filter(name => !name.startsWith('.')).map(name => join(PACKAGES, name)));
  // It takes a linked package for a part of the shop. An installed one is a copy.
  const installed = join(project, 'node_modules', 'zenon-x402-poc');
  rmSync(installed);
  for (const name of ['package.json', 'src']) cpSync(join(ROOT, name), join(installed, name), { recursive: true });
  symlinkSync(join(ROOT, 'node_modules'), join(installed, 'node_modules'));
  // Without this file, the project would be a part of this repository, and Node.js would take its own files.
  writeFileSync(join(project, 'package.json'), '{ "name": "shop", "private": true }');
  const programs = programsOf(PAGE, [['z1...', PAYEE], ['https://shop.example', shop]]);
  for (const name of ['report', 'buy']) mkdirSync(join(project, 'app', name), { recursive: true });
  writeFileSync(join(project, 'app/buy/route.js'), buyerRoute(`${shop}/report?day=2`));
  for (const name of ['app/report/route.js', 'next.config.mjs']) {
    writeFileSync(join(project, name), programs.find(program => program.startsWith(`// ${name}\n`)));
  }
  const wallet = { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: lab.certPath };
  const next = (args, env) => lab.start(join(PACKAGES, 'next/dist/bin/next'), args, { NEXT_TELEMETRY_DISABLED: '1', ...env }, project);
  await next(['build']).output();
  await next(['start', '--hostname', '127.0.0.1', '--port', String(port)], wallet).ready('✓ Ready');

  // The offer leaves out the query.
  const [buyer] = programsOf('OFFICIAL_X402_CLIENT.md', [['https://seller.example/report', `${shop}/report?day=1`]]);
  writeFileSync(join(project, 'buyer.mjs'), `${buyer}\nconsole.log(reply.status, await reply.text());`);
  const output = await lab.start(join(project, 'buyer.mjs'), [], wallet, project).output();
  assert.equal(output.at(-1), '200 {"report":"..."}');

  // The other route buys in the server itself, where Next has replaced "fetch".
  const reply = await new Promise((resolve, reject) => { get(`${shop}/buy`, { ca: lab.tls.cert }, resolve).once('error', reject); });
  assert.deepEqual([reply.statusCode, await text(reply)], [200, '{"report":"..."}']);
  assert.deepEqual(lab.node.published.map(({ toAddress, amount }) => [toAddress, amount]), Array(2).fill([PAYEE, '100000']));
});
