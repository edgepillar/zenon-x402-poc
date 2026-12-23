// Sells with a route of Next and its official x402 adapter. They have a folder of their own:
//
//   npm ci --ignore-scripts --omit=optional --prefix test-support/official-next
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { buyReport } from '../test-support/buy-report.mjs';
import { ROOT, createLab, createProject } from '../test-support/command-lab.mjs';
import { PAYEE, freePort } from '../test-support/issued-provider-native-fixture.mjs';

const PACKAGES = join(ROOT, 'test-support', 'official-next', 'node_modules'), PRICE = '100000';
/** The bundler of Next finds "next/server" without an ending. Node needs some help. */
const HOOK = `
import { registerHooks } from 'node:module';
registerHooks({ resolve: (name, context, next) => next(/^next\\/\\w+$/.test(name) ? name + '.js' : name, context) });
`;
const SHOP = `
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { withX402, x402ResourceServer } from '@x402/next';
import next from 'next/server';
import { ExactZenonServerScheme } from 'zenon-x402-poc/src/x402-exact-zenon-server-scheme.js';
import { createZenonFacilitator } from 'zenon-x402-poc/src/zenon-facilitator.js';

const { NextRequest, NextResponse } = next, { PORT, TLS_CERT_FILE, TLS_KEY_FILE } = process.env;
const server = new x402ResourceServer(createZenonFacilitator()).register('zenon:testnet', new ExactZenonServerScheme());
const price = { amount: '${PRICE}', asset: 'zts1znnxxxxxxxxxxxxx9z4ulx' };
const GET = withX402(async () => NextResponse.json({ report: '...' }), {
  accepts: { scheme: 'exact', network: 'zenon:testnet', payTo: '${PAYEE}', maxTimeoutSeconds: 60, price },
}, server);

// Next would call the route in this way.
createServer({ cert: readFileSync(TLS_CERT_FILE), key: readFileSync(TLS_KEY_FILE) }, async ({ url, headers }, response) => {
  const reply = await GET(new NextRequest('https://localhost:' + PORT + url, { headers }));
  response.writeHead(reply.status, Object.fromEntries(reply.headers)).end(await reply.text());
}).listen(Number(PORT), '127.0.0.1', () => console.log('Selling'));
`;

test('a route of Next sells for ZNN', {
  timeout: 120_000, skip: existsSync(PACKAGES) ? false : 'The official adapter for Next is not installed',
}, async t => {
  const lab = await createLab(t), PORT = String(await freePort());
  lab.node.setBalance(10n * BigInt(PRICE));
  const project = createProject(lab.directory, readdirSync(PACKAGES).filter(name => !name.startsWith('.')).map(name => join(PACKAGES, name)));
  writeFileSync(join(project, 'hook.mjs'), HOOK);
  writeFileSync(join(project, 'shop.mjs'), SHOP);
  await lab.start(join(project, 'shop.mjs'), [], { PORT, ...lab.server, NODE_OPTIONS: '--import=./hook.mjs' }, project).ready('Selling');
  // Next names this computer "localhost".
  await buyReport(lab, `https://localhost:${PORT}/report`, PRICE);
});
