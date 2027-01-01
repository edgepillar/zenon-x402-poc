// Pays for one resource with the official x402 client and prints the receipt.
//
//   node examples/official-client.mjs <url> [limit in atomic units, 1 by default]
//
// The settings and the wallet are those of `npm run buyer`. See
// docs/PUBLIC_TESTNET_PAYMENT.md.
import { setTimeout as sleep } from 'node:timers/promises';
import { x402Client, x402HTTPClient } from '@x402/core/client';

import { readCreditOffer } from '../src/credit-offer.js';
import { loadDotEnv } from '../src/env.js';
import { explainFailures } from '../src/explain-failure.js';
import { assertOfferFor } from '../src/offered-address.js';
import { plainLines } from '../src/plain-text.js';
import { ExactZenonScheme } from '../src/x402-exact-zenon-client-scheme.js';
import { resolveZenonAsset } from '../src/zenon-payment.js';
import { openZenonWallet } from '../src/zenon-wallet.js';

explainFailures();
loadDotEnv();
const { env } = process, network = 'zenon:testnet';
const url = new URL(process.argv[2]).href, limit = process.argv[3] ?? '1';

// The official client pays only in the tokens listed here, up to the limit.
const asset = await resolveZenonAsset(env.ZENON_ASSET || 'ZNN'), allowedAssets = [{ network, asset, maxAmountPerPayment: limit }];
// Until a payment has an outcome, it stays in `.runtime/payments`, and the next start
// sends the same one again. The wallet can also limit what it spends in 24 hours.
const wallet = openZenonWallet({ limits: { [asset]: { payment: limit, day: env.ZENON_DAILY_LIMIT || undefined } } });
const client = new x402HTTPClient(
  new x402Client().setSpendControls({ allowedAssets }).register(network, new ExactZenonScheme(wallet)),
);

const unpaid = await fetch(url);
const credits = readCreditOffer(unpaid);
if (credits !== null) throw Object.assign(new Error(`${url} needs a credit, which ${credits} sells. Start examples/credits-client.mjs with both addresses`), { code: 'no_offer' });
if (unpaid.status !== 402) {
  const words = (await unpaid.text()).trim();
  throw Object.assign(new Error(`${url} asks for no payment. It answers with the status ${unpaid.status}${words.startsWith('{') && words.length < 300 ? `: ${words}` : ''}`), { code: 'no_offer' });
}
const challenge = client.getPaymentRequiredResponse(name => unpaid.headers.get(name));
assertOfferFor(url, challenge.resource);
const payment = await client.createPaymentPayload(challenge);

// If the connection breaks or the network needs more time, send the same payment
// again. It is paid only once.
async function pay() {
  const reply = await fetch(url, { headers: client.encodePaymentSignatureHeader(payment) });
  // The payment has an outcome only when the whole reply is here.
  const resource = await reply.text();
  // The seller has the money, and its work failed. The same command tries it again without another payment.
  if (reply.status >= 500) wallet.undelivered(payment);
  const { settleResponse } = await client.processPaymentResult(payment, name => reply.headers.get(name), reply.status);
  return { reply, resource, settleResponse };
}
let { reply, resource, settleResponse } = await pay().catch(pay);
while (settleResponse?.errorReason === 'settlement_pending') {
  console.log('Waiting for the network');
  await sleep(5_000);
  ({ reply, resource, settleResponse } = await pay());
}
console.log('HTTP status:', reply.status);
console.log('Receipt:', JSON.stringify(settleResponse));
console.log('Resource:', plainLines(resource));
if (wallet.unfinished(payment)) console.log('This payment is not finished. The same command sends it again.');
