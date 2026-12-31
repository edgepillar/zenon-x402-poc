// Programs that complete the ones of the pages. The tests run them on a synthetic network, and
// scripts/try-public-testnet.mjs on the public testnet.
const SOURCE = new URL('../src/', import.meta.url).href;

/** Starts the Express shop of a page with HTTPS. */
export const LISTEN = `
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
const { PORT, TLS_CERT_FILE, TLS_KEY_FILE } = process.env;
createServer({ cert: readFileSync(TLS_CERT_FILE), key: readFileSync(TLS_KEY_FILE) }, app)
  .listen(Number(PORT), '127.0.0.1', () => console.log('Selling'));
`;
/** Shows what a buyer of a page got. */
export const SHOW = 'console.log(reply.status, await reply.text());';
/** The same for a reply in parts, and whether they came one after the other. A slow computer can read two of them at once. */
export const SHOW_PARTS = `
const from = performance.now(), times = [], words = [];
for await (const part of reply.body.pipeThrough(new TextDecoderStream())) {
  times.push(performance.now() - from);
  words.push(...part.matchAll(/data: (\\w+)/g).map(([, word]) => word));
}
console.log(reply.status, words.join(' '), times.at(-1) - times[0] > 400);`;

/** Two shops with other official adapters. */
export const honoAndFastify = (payTo, price) => `
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { serve } from '@hono/node-server';
import { x402ResourceServer } from '@x402/core/server';
import { paymentMiddleware as payFastify } from '@x402/fastify';
import { paymentMiddleware as payHono } from '@x402/hono';
import Fastify from 'fastify';
import { Hono } from 'hono';
import { ExactZenonServerScheme } from 'zenon-x402-poc/src/x402-exact-zenon-server-scheme.js';
import { createZenonFacilitator } from 'zenon-x402-poc/src/zenon-facilitator.js';
import { zenonPaywall } from 'zenon-x402-poc/src/x402-paywall.js';

const { PORTS, TLS_CERT_FILE, TLS_KEY_FILE } = process.env, [honoPort, fastifyPort] = PORTS.split(',').map(Number);
const tls = { cert: readFileSync(TLS_CERT_FILE), key: readFileSync(TLS_KEY_FILE) };
const server = new x402ResourceServer(createZenonFacilitator()).register('zenon:testnet', new ExactZenonServerScheme());
const price = { amount: '${price}', asset: 'zts1znnxxxxxxxxxxxxx9z4ulx' };
const routes = { 'GET /report': { accepts: { scheme: 'exact', network: 'zenon:testnet', payTo: '${payTo}', maxTimeoutSeconds: 60, price } } };
const honoRoutes = routes;

const hono = new Hono();
hono.use(payHono(honoRoutes, server, undefined, zenonPaywall));
hono.get('/report', context => context.json({ report: 'from Hono' }));
serve({ fetch: hono.fetch, port: honoPort, hostname: '127.0.0.1', createServer, serverOptions: tls });
const fastify = Fastify({ https: tls });
payFastify(fastify, routes, server, undefined, zenonPaywall);
fastify.get('/report', async () => ({ report: 'from Fastify' }));
await fastify.listen({ port: fastifyPort, host: '127.0.0.1' });
console.log('Selling');
`;

/** Buys from both of them. */
export const axiosBuyer = price => `
import { wrapAxiosWithPayment } from '@x402/axios';
import { x402Client } from '@x402/core/client';
import axios from 'axios';
import { ExactZenonScheme } from 'zenon-x402-poc/src/x402-exact-zenon-client-scheme.js';
import { openZenonWallet } from 'zenon-x402-poc/src/zenon-wallet.js';

const network = 'zenon:testnet', asset = 'zts1znnxxxxxxxxxxxxx9z4ulx';
const wallet = openZenonWallet({ limits: { [asset]: { payment: '${price}' } } });
const client = new x402Client().setSpendControls({ allowedAssets: [{ network, asset }] }).register(network, new ExactZenonScheme(wallet));
for (const port of process.env.PORTS.split(',')) {
  const { status, data } = await wrapAxiosWithPayment(axios.create(), client).get('https://127.0.0.1:' + port + '/report');
  console.log(status, data.report);
}
`;

/** An MCP client that knows nothing about payments. It starts a server with `args` and calls one tool. */
export const mcpClient = (args, name, input) => `
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const client = new Client({ name: 'ordinary', version: '1.0.0' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: ${JSON.stringify(args)}, env: process.env }));
// A payment can take longer than the minute that this client waits by itself.
const options = { timeout: 240_000 }, { content, isError } = await client.callTool({ name: '${name}', arguments: ${JSON.stringify(input)} }, undefined, options);
await client.close();
if (isError) throw new Error(content[0].text);
console.log(content[0].text);
`;

/** An MCP server that knows nothing about payments. */
export const TOOL_SERVER = `
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const server = new McpServer({ name: 'reports', version: '1.0.0' });
server.registerTool('report', { description: 'Writes a report.', inputSchema: { about: z.string() }, outputSchema: { text: z.string() } }, ({ about }) => {
  const text = 'All about ' + about;
  return { content: [{ type: 'text', text }], structuredContent: { text } };
});
await server.connect(new StdioServerTransport());
`;

/** A buyer who gets an offer, writes another `rate` into the file of the shop, and pays when the shop has a new offer. */
export const lateBuyer = (url, rate) => `
import { writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { readOffer } from '${SOURCE}x402-headers.js';
import { encodeB64Json } from '${SOURCE}x402-wire.js';
import { openZenonWallet } from '${SOURCE}zenon-wallet.js';

const url = '${url}', ask = async () => readOffer(await fetch(url)), prices = ({ accepts }) => accepts.map(({ amount }) => amount).join();
const offer = await ask(), payment = await openZenonWallet({ limits: { zts1znnxxxxxxxxxxxxx9z4ulx: {} } }).createPaymentPayload(offer);
writeFileSync('rate.txt', '${rate}');
let next = offer;
while (prices(next) === prices(offer)) {
  await sleep(100);
  next = await ask();
}
const reply = await fetch(url, { headers: { 'PAYMENT-SIGNATURE': encodeB64Json(payment) } });
console.log(prices(offer), prices(next), reply.status, (await reply.json()).report);
`;
