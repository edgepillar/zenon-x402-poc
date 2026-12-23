// Uses every type that this repository gives to TypeScript programs, together with the
// official packages. test/official-packages.test.mjs only checks the types. Nothing runs.
import { generateKeyPairSync } from 'node:crypto';
import { createServer } from 'node:http';
import { x402Facilitator } from '@x402/core/facilitator';
import {
  HTTPFacilitatorClient, x402HTTPResourceServer, x402ResourceServer, type FacilitatorClient,
} from '@x402/core/server';
import { wrapFetchWithPayment, x402Client } from '@x402/fetch';
import { x402Client as NewerClient } from 'x402-core-newer/client';
import { x402Facilitator as NewerFacilitator } from 'x402-core-newer/facilitator';
import { x402HTTPResourceServer as NewerShop, x402ResourceServer as NewerServer } from 'x402-core-newer/server';
import { readPurchases, type Purchase } from 'zenon-x402-poc/src/purchases.js';
import { readSales, type Sale } from 'zenon-x402-poc/src/sales.js';
import { X402Credits, authorizeCreditRequest, createCreditFetch, creditKey } from 'zenon-x402-poc/src/x402-credits.js';
import { ExactZenonScheme } from 'zenon-x402-poc/src/x402-exact-zenon-client-scheme.js';
import { ExactZenonServerScheme } from 'zenon-x402-poc/src/x402-exact-zenon-server-scheme.js';
import { createListener, takePayment } from 'zenon-x402-poc/src/x402-node-http.js';
import { PaidReplies, acceptUsedPayments } from 'zenon-x402-poc/src/x402-paid-replies.js';
import { createZenonCreditFetch } from 'zenon-x402-poc/src/zenon-credit-fetch.js';
import { createZenonFacilitator, createZenonFacilitatorScheme } from 'zenon-x402-poc/src/zenon-facilitator.js';
import { createZenonFetch } from 'zenon-x402-poc/src/zenon-fetch.js';
import { openZenonWallet, type ZenonWallet } from 'zenon-x402-poc/src/zenon-wallet.js';

const ZNN = 'zts1znnxxxxxxxxxxxxx9z4ulx', network = 'zenon:testnet';

// A buyer.
const pay: typeof fetch = createZenonFetch({ limits: { [ZNN]: { payment: '100000', day: '1000000' } } });
const reply: Response = await pay('https://seller.example/report', { method: 'POST', body: 'a question' });
const wallet: ZenonWallet = openZenonWallet({ limits: { [ZNN]: {} }, environment: process.env, accountIndex: 1, folder: 'payments' });
const client = new x402Client().register(network, new ExactZenonScheme(wallet));
const payToo: typeof fetch = wrapFetchWithPayment(fetch, client);
const refused: Purchase[] = readPurchases('payments').filter(({ outcome, reason }) => outcome === 'refused' && reason !== undefined);
// @ts-expect-error A wallet without limits would pay any price.
openZenonWallet({});
// @ts-expect-error Amounts are texts, because they can be larger than a safe integer.
createZenonFetch({ limits: { [ZNN]: { payment: 100000 } } });

// A seller.
const facilitator: FacilitatorClient = acceptUsedPayments(createZenonFacilitator({ folder: 'used-payments' }));
const another = acceptUsedPayments(new HTTPFacilitatorClient(), url => url.pathname === '/report');
new x402Facilitator().register(network, createZenonFacilitatorScheme());
const server = new x402ResourceServer([facilitator, another]).register(network, new ExactZenonServerScheme());
const shop = new x402HTTPResourceServer(server, {
  'GET /report': { accepts: { scheme: 'exact', network, payTo: 'z1', price: { amount: '100000', asset: ZNN } } },
});
const replies = new PaidReplies('replies.sqlite'), credits = new X402Credits('credits.sqlite');
createServer(createListener('https://seller.example', async (request, url) => {
  const { settlement, reply: refusal } = await takePayment(shop, request, url);
  if (refusal) return refusal;
  const kept = await replies.serve(settlement.transaction, async () => ({ body: 'a report' }), url.search);
  return { ...kept, headers: settlement.headers };
}));
const today: Sale[] = readSales().filter(({ at, delivered }) => delivered && Date.now() - Date.parse(at) < 86_400_000);
const forgotten: number = replies.forget(Date.now()) + credits.forgetReplies(Date.now());

// This repository uses an older official version. The same modules fit a newer one.
new NewerClient().register(network, new ExactZenonScheme(wallet));
new NewerFacilitator().register(network, createZenonFacilitatorScheme({ environment: process.env }));
const newerServer = new NewerServer(acceptUsedPayments(createZenonFacilitator())).register(network, new ExactZenonServerScheme());
createServer(createListener('https://seller.example', async (request, url) => {
  const { settlement, reply: refusal } = await takePayment(new NewerShop(newerServer, {}), request, url);
  return refusal ?? { status: 200, headers: settlement.headers, body: 'a report' };
}));

// Credits, on both sides.
const { privateKey } = generateKeyPairSync('ed25519'), key: string | null = new URL('https://seller.example').searchParams.get('key');
if (X402Credits.isKey(key)) {
  const { credit, left }: { credit: string; left: number } = credits.open({ transaction: 'a', key, requests: 100 });
  const authorization = authorizeCreditRequest(privateKey, { credit, request: '1', url: 'https://seller.example/report' });
  const { status } = await credits.serve({ authorization, method: 'GET', url: 'https://seller.example/report' }, async () => ({ body: `${left}` }));
  const answer: Response = await createCreditFetch({ privateKey, credit })('https://seller.example/report', { request: '1' });
  const ask = createZenonCreditFetch({ credits: 'https://seller.example/credits', file: 'credit.json', limits: { [ZNN]: { day: '1000000' } } });
  const report: Response = await ask('https://seller.example/report', { headers: { Accept: 'application/json' } });
  console.log(creditKey(privateKey), status, answer.ok, reply.ok, report.ok, payToo, forgotten);
}
