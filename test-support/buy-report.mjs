import assert from 'node:assert/strict';
import { get } from 'node:https';
import { join } from 'node:path';
import { json } from 'node:stream/consumers';
import { x402Client, x402HTTPClient } from '@x402/core/client';

import { checkShop } from '../src/shop-check.js';
import { ExactZenonScheme } from '../src/x402-exact-zenon-client-scheme.js';
import { openZenonWallet } from '../src/zenon-wallet.js';
import { asset, mnemonic, network } from './command-lab.mjs';
import { PAYEE } from './workspace.mjs';

const ANSWER_MS = 75_000;

/** A description as shops all over the world have it. Languages write such letters into JSON in different ways. */
export const UNUSUAL_TEXT = 'Rapport d\u2019\u00e9t\u00e9 <\u5e02\u5834> & \u043e\u0442\u0447\u0451\u0442 "\u{1f600}"';

/**
 * Buys the report of a shop with the official client. The payment is good for this address only, and
 * only once, unless the shop `keepsReplies`. The shop may still be starting. The check for sellers must find nothing wrong with it. Returns a function that
 * sends the same payment again and checks the answer.
 */
export async function buyReport({ directory, node, settings, tls, waitUntil }, url, price, { keepsReplies = false } = {}) {
  const ask = (address, headers = {}) => new Promise((resolve, reject) => {
    const request = get(address, { ca: tls.cert, headers }, resolve).once('error', reject);
    // Longer than a facilitator waits. Without this, a test that hangs would not say where.
    request.setTimeout(ANSWER_MS, () => request.destroy(new Error(`No answer from ${address} ${'PAYMENT-SIGNATURE' in headers ? 'with' : 'without'} a payment`)));
  });
  const wallet = openZenonWallet({
    limits: { [asset]: { payment: price } }, environment: { ...settings, ZENON_MNEMONIC: mnemonic }, folder: join(directory, 'payments'),
  });
  const client = new x402HTTPClient(
    new x402Client().setSpendControls({ allowedAssets: [{ network, asset }] }).register(network, new ExactZenonScheme(wallet)),
  );
  const headerOf = ({ headers }) => name => headers[name.toLowerCase()];

  let unpaid;
  await waitUntil(async () => {
    unpaid = await ask(url).catch(() => undefined);
    // A proxy says 502 as long as its shop does not answer, and ours in front of a service 503 as long as that does not.
    return ![undefined, 502, 503].includes(unpaid?.statusCode);
  });
  const offer = client.getPaymentRequiredResponse(headerOf(unpaid)), before = node.published.length;
  const { answers, problems } = await checkShop(url, {
    async fetch(address, { headers }) {
      const reply = await ask(address, headers);
      reply.resume();
      return Object.defineProperty(new Response(null, { status: reply.statusCode, headers: reply.headers }), 'url', { value: address });
    },
  });
  assert.deepEqual([answers, problems, node.published.length], [true, [], before]);
  // Flask shows the letters of an address instead of their codes. It is the same address.
  assert.equal(new URL(offer.resource.url).href, url);
  const payload = await client.createPaymentPayload(offer), payment = client.encodePaymentSignatureHeader(payload);
  assert.equal((await ask(`${url}${url.includes('?') ? '&' : '?'}of=another-day`, payment)).statusCode, 402);
  assert.equal(node.published.length, before);

  const bought = await ask(url, payment);
  assert.equal(bought.statusCode, 200);
  const report = await json(bought);
  assert.equal(report.report, '...');
  const receipt = client.getPaymentSettleResponse(headerOf(bought)), { transaction } = receipt;
  await wallet.finish(payload, receipt);
  const paid = node.published.slice(before).map(({ hash, toAddress, amount }) => [hash, toAddress, amount]);
  assert.deepEqual(paid, [[transaction, PAYEE, price]]);

  async function repeat() {
    const count = node.published.length, again = await ask(url, payment), { errorReason } = client.getPaymentSettleResponse(headerOf(again));
    assert.deepEqual([again.statusCode, errorReason], keepsReplies ? [200, undefined] : [402, 'duplicate_settlement']);
    if (keepsReplies) assert.deepEqual(await json(again), report);
    assert.equal(node.published.length, count);
  }
  if (!keepsReplies) await repeat();
  return repeat;
}
