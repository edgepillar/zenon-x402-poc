// Pays for one resource with the official x402 client and prints the receipt.
//
//   node examples/official-client.mjs <url> [limit in atomic units, 1 by default]
//
// The settings and the wallet are those of `npm run buyer`. See
// docs/PUBLIC_TESTNET_PAYMENT.md.
import { setTimeout as sleep } from 'node:timers/promises';
import { x402Client, x402HTTPClient } from '@x402/core/client';

import { loadDotEnv } from '../src/env.js';
import { ExactZenonScheme } from '../src/x402-exact-zenon-client-scheme.js';
import { StoredZenonPayments } from '../src/stored-zenon-payments.js';
import { ExactZenonClient, resolveZenonAsset } from '../src/zenon-payment.js';
import { selectOperatorTrustedExecutionPolicy } from '../src/zenon/operator-trusted-execution-policy-selector.js';

loadDotEnv();
const { env } = process, network = 'zenon:testnet';
const url = new URL(process.argv[2]).href, limit = process.argv[3] ?? '1';
const { policy, rpcUrl, warning } = selectOperatorTrustedExecutionPolicy(env);
console.error(warning);

// The official client pays only in the tokens listed here, up to the limit.
const asset = await resolveZenonAsset('ZNN'), allowedAssets = [{ network, asset, maxAmountPerPayment: limit }];
// Until a payment has an outcome, it stays in `.runtime/payments`, and the next start
// sends the same one again. The wallet can also limit what it spends in 24 hours.
const wallet = new StoredZenonPayments(
  new ExactZenonClient({ operatorTrustedChainPolicy: policy, rpcUrl, environment: env }),
  { limits: { [asset]: { day: env.ZENON_DAILY_LIMIT || undefined } } },
);
const client = new x402HTTPClient(
  new x402Client().setSpendControls({ allowedAssets }).register(network, new ExactZenonScheme(wallet)),
);

const unpaid = await fetch(url);
const challenge = client.getPaymentRequiredResponse(name => unpaid.headers.get(name));
if (challenge.resource.url !== url) throw new Error('The offer is for another resource');
const payment = await client.createPaymentPayload(challenge);

// If the connection breaks or the network needs more time, send the same payment
// again. It is paid only once.
async function pay() {
  const reply = await fetch(url, { headers: client.encodePaymentSignatureHeader(payment) });
  const { settleResponse } = await client.processPaymentResult(payment, name => reply.headers.get(name), reply.status);
  return { reply, settleResponse };
}
let { reply, settleResponse } = await pay().catch(pay);
while (settleResponse?.errorReason === 'settlement_pending') {
  console.log('Waiting for the network');
  await sleep(5_000);
  ({ reply, settleResponse } = await pay());
}
console.log('HTTP status:', reply.status);
console.log('Receipt:', JSON.stringify(settleResponse));
console.log('Resource:', await reply.text());
if (wallet.unfinished(payment)) console.log('This payment is not finished. The same command sends it again.');
