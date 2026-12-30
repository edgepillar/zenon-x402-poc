// Shows a whole purchase in one program: a network, a shop and a buyer, all on this computer and without coins.
//
//   node examples/try-it.mjs
//
// The network is for practice, but everything else is real: the shop uses the official x402 server, the buyer signs a block of
// Zenon, and the facilitator checks it and sends it. Shops and buyers of your own look like the ones here.
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setDefaultCACertificates } from 'node:tls';
import { x402HTTPResourceServer, x402ResourceServer } from '@x402/core/server';

import { showAmount } from '../src/amounts.js';
import { startPracticeNetwork } from '../src/practice-network.js';
import { ExactZenonServerScheme } from '../src/x402-exact-zenon-server-scheme.js';
import { readOffer } from '../src/x402-headers.js';
import { createListener, takePayment } from '../src/x402-node-http.js';
import { createZenonFacilitator } from '../src/zenon-facilitator.js';
import { createZenonFetch, explainFailure, readReceipt } from '../src/zenon-fetch.js';

const ZNN = 'zts1znnxxxxxxxxxxxxx9z4ulx', network = 'zenon:testnet';
// Every program that uses a testnet warns about that. This network ends with the program.
process.removeAllListeners('warning');

const practice = await startPracticeNetwork(), folder = mkdtempSync(join(tmpdir(), 'zenon-x402-')), environment = practice.settings;

// The shop. It sells one report for 0.001 ZNN and another one for 1 ZNN.
const accepts = amount => ({ scheme: 'exact', network, payTo: environment.ZENON_PAY_TO, price: { amount, asset: ZNN }, maxTimeoutSeconds: 60 });
const shop = new x402HTTPResourceServer(
  new x402ResourceServer(createZenonFacilitator({ environment, folder: join(folder, 'shop') })).register(network, new ExactZenonServerScheme()),
  { 'GET /report': { accepts: accepts('100000') }, 'GET /large-report': { accepts: accepts('100000000') } },
);
await shop.initialize();
const server = createServer(practice.tls);
await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); });
const origin = `https://127.0.0.1:${server.address().port}`;
server.on('request', createListener(origin, async (request, url) => {
  const { settlement, reply } = await takePayment(shop, request, url);
  return reply ?? { status: 200, headers: settlement.headers, body: '{"report":"All about Zenon"}' };
}));
setDefaultCACertificates([practice.tls.cert]);

// The buyer. It pays 0.01 ZNN at most for one thing, whatever a shop asks.
const pay = createZenonFetch({ limits: { [ZNN]: { payment: '1000000' } }, environment, folder: join(folder, 'buyer') });

console.log(`A program asks for ${origin}/report`);
const unpaid = await fetch(`${origin}/report`), { accepts: [offer] } = readOffer(unpaid);
console.log(`  The shop answers ${unpaid.status} ${unpaid.statusText}: ${showAmount(offer.amount, offer.asset)}, please\n`);

console.log('It asks again with a fetch that can pay');
const from = performance.now(), paid = await pay(`${origin}/report`);
console.log(`  It has signed a transfer, and the network has it: ${readReceipt(paid).transaction}`);
console.log(`  The shop answers ${paid.status} after ${((performance.now() - from) / 1_000).toFixed(1)} seconds: ${await paid.text()}\n`);

console.log('Another report costs 1 ZNN. The program may pay 0.01 ZNN at most');
console.log(`  ${await pay(`${origin}/large-report`).then(({ status }) => `The shop answers ${status}`, explainFailure)}\n`);

const [sale] = practice.payments();
console.log(`The shop has earned ${showAmount(sale.amount, sale.asset)}. Nobody paid a fee, and nothing has left this computer.`);
console.log('Next: docs/PUBLIC_TESTNET_PAYMENT.md does the same on the public testnet, with free coins.');

server.close();
await practice.stop();
// Windows keeps the files that a program has open. They stay in its folder for temporary files then.
try { rmSync(folder, { recursive: true }); } catch { /* They are small. */ }
