// Uses every type that this repository gives to TypeScript programs, together with the
// official packages. test/official-packages.test.mjs only checks the types. Nothing runs.
import { generateKeyPairSync } from 'node:crypto';
import { createServer } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { x402Facilitator } from '@x402/core/facilitator';
import {
  HTTPFacilitatorClient, x402HTTPResourceServer, x402ResourceServer, type FacilitatorClient,
} from '@x402/core/server';
import { wrapFetchWithPayment, x402Client } from '@x402/fetch';
import { x402MCPClient } from '@x402/mcp';
import { assertOfferFor, isOfferFor, leaveUnanswered, onceMoreAfterFailure, onlyOwnOffers } from 'zenon-x402-poc/offers';
import { readPurchases, type Purchase } from 'zenon-x402-poc/purchases';
import { compactSales, readSales, readUndelivered, readUnusedCredits, type BrokenSale, type Sale } from 'zenon-x402-poc/sales';
import { X402Credits, authorizeCreditRequest, createCreditFetch, creditKey, creditNeeded } from 'zenon-x402-poc/credits';
import { ExactZenonScheme } from 'zenon-x402-poc/exact/client';
import { ExactZenonServerScheme, paymentIdOf } from 'zenon-x402-poc/exact/server';
import { createListener, takePayment } from 'zenon-x402-poc/node-http';
import { PaidReplies, acceptOldPrices, acceptUsedPayments, forgetOldReplies } from 'zenon-x402-poc/paid-replies';
import { zenonPaywall } from 'zenon-x402-poc/paywall';
import { startPracticeNetwork, type PracticePayment } from 'zenon-x402-poc/practice';
import { createFetchWithCredits, createZenonCreditFetch } from 'zenon-x402-poc/credit-fetch';
import { createZenonFacilitator, createZenonFacilitatorScheme } from 'zenon-x402-poc/facilitator';
import { createZenonFetch, explainFailure, readReceipt, type Receipt } from 'zenon-x402-poc/fetch';
import { openZenonWallet, type ZenonWallet } from 'zenon-x402-poc/wallet';

const ZNN = 'zts1znnxxxxxxxxxxxxx9z4ulx', network = 'zenon:testnet';

// A buyer.
const pay: typeof fetch = createZenonFetch({ limits: { [ZNN]: { payment: '100000', day: '1000000' } } });
const reply: Response = await pay('https://seller.example/report', { method: 'POST', body: 'a question' });
const receipt: Receipt | null = readReceipt(reply), reason: string | undefined = receipt?.errorReason, sentence: string | null = explainFailure(new Error('fetch failed'));
const wallet: ZenonWallet = openZenonWallet({ limits: { [ZNN]: {} }, environment: process.env, accountIndex: 1, folder: 'payments' });
const client = new x402Client().register(network, new ExactZenonScheme(wallet));
const payToo: typeof fetch = wrapFetchWithPayment(onlyOwnOffers(fetch, wallet), client);
if (isOfferFor('https://seller.example/report?day=1', { url: 'https://seller.example/report' })) assertOfferFor('https://a.example', { url: 'https://b.example' });
// An agent that buys the tools of an MCP server.
const agent = new x402MCPClient(leaveUnanswered(new Client({ name: 'agent', version: '1.0.0' }), wallet), client, { autoPayment: true });
agent.onAfterPayment(onceMoreAfterFailure(wallet));
// A client of somebody's own, which tells the wallet about each request.
const offer: Parameters<ZenonWallet['createPaymentPayload']>[0] = await (await fetch('https://seller.example/offer')).json();
const payment = await wallet.paidBefore(offer) ?? await wallet.createPaymentPayload(offer);
wallet.goesOn(payment);
if (wallet.isEarlier(payment) && !wallet.isReplaced(payment)) wallet.undelivered(payment);
await wallet.finish(payment, { success: false, errorReason: 'settlement_pending', transaction: '', network });
if (wallet.unfinished(payment) === null && await wallet.delivered(payment)) wallet.reopen(payment);
wallet.close();
const owed: Purchase[] = readPurchases().filter(({ isOwed, refund }) => isOwed === true && refund === undefined);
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
shop.registerPaywallProvider(zenonPaywall);
const replies = new PaidReplies('replies.sqlite'), credits = new X402Credits('credits.sqlite');
const patient: x402ResourceServer = acceptOldPrices(acceptOldPrices(server, replies), credits);
const { compacted, kept }: { compacted: number; kept: number } = await compactSales({ days: 30, replies: 'replies.sqlite' });
const waiting: Sale[] = (await readUndelivered({ replies: 'replies.sqlite' })).filter(({ isUncertain, isClosed }) => isUncertain !== true && isClosed !== true);
createServer(createListener('https://seller.example', async (request, url) => {
  const { settlement, reply: refusal } = await takePayment(shop, request, url);
  if (refusal) return refusal;
  const kept = await replies.serve(settlement.transaction, async () => ({ body: 'a report' }), url.search);
  return { ...kept, headers: settlement.headers };
}));
async function* story() { yield 'Once'; }
const alsoUsdc = await replies.serve(paymentIdOf('a header'), async () => ({ body: 'a report' }));
const inParts = await replies.serve('b', async () => ({ type: 'text/event-stream', body: story() }));
if (!Buffer.isBuffer(inParts.body)) for await (const part of inParts.body) console.log(part.length);
const unreadable: BrokenSale[] = [];
const [credit]: { left: number; payer?: string; amount?: string }[] = [...await readUnusedCredits({ credits: 'credits.sqlite' }), ...credits.unused()];
console.log(credit.left, credit.payer);
const today: Sale[] = readSales(undefined, sale => { unreadable.push(sale); }).filter(({ at, delivered }) => delivered && Date.now() - Date.parse(at) < 86_400_000);
const stopForgetting: () => void = forgetOldReplies(720, { replies, credits });
stopForgetting();
const forgotten: number = replies.forget(Date.now(), 50) + credits.forgetReplies(Date.now(), 50);

// Credits, on both sides.
const { privateKey } = generateKeyPairSync('ed25519'), key: string | null = new URL('https://seller.example').searchParams.get('key');
credits.sell({ amount: '100000', asset: ZNN, requests: 100 });
if (X402Credits.isKey(key)) {
  const { credit, left }: { credit: string; left: number } = credits.open({ transaction: 'a', key, requests: credits.soldFor({ amount: '100000', asset: ZNN }) ?? 100, payer: 'z1q' });
  const authorization = authorizeCreditRequest(privateKey, { credit, request: '1', url: 'https://seller.example/report' });
  const { status } = await credits.serve({ authorization, method: 'GET', url: 'https://seller.example/report', cost: 2 }, async ({ transaction, payer = 'somebody' }) => ({ body: `${left} ${transaction.length} ${payer.length}` }));
  const answer: Response = await createCreditFetch({ privateKey, credit })('https://seller.example/report', { request: '1' });
  const needed: { status: 401; headers: HeadersInit } = creditNeeded('https://seller.example/credits');
  const any: typeof fetch = createFetchWithCredits({ limits: { [ZNN]: { day: '1000000' } }, creditFolder: 'credits' });
  await any(new Request('https://seller.example/report', { headers: needed.headers }), { method: needed.status === 401 ? 'GET' : 'POST' });
  const ask = createZenonCreditFetch({ credits: 'https://seller.example/credits', file: 'credit.json', limits: { [ZNN]: { day: '1000000' } }, sellers: ['https://seller.example'] });
  const report: Response = await ask('https://seller.example/report', { headers: new Headers({ Accept: 'application/json' }) });
  console.log(creditKey(privateKey), reason, status, answer.ok, reply.ok, report.ok, payToo, forgotten);
}

// Both on a network for practice.
const practice = await startPracticeNetwork({ onPayment: ({ amount }) => console.log(BigInt(amount)) });
openZenonWallet({ limits: { [ZNN]: {} }, environment: practice.settings });
createZenonFacilitator({ environment: practice.settings });
practice.give('z1', 100n);
const paid: PracticePayment[] = practice.payments();
const continued = await startPracticeNetwork({ saved: practice.state(), port: 8406 });
console.log(practice.tls.cert, paid.length, continued.stop());
