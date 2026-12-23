import { setTimeout as sleep } from 'node:timers/promises';
import { x402Client, x402HTTPClient } from '@x402/core/client';

import { sha256Hex } from './canonical.js';
import { ExactZenonScheme } from './x402-exact-zenon-client-scheme.js';
import { openZenonWallet } from './zenon-wallet.js';

const NETWORK = 'zenon:testnet';
const PAUSE_MS = 3_000;
const PATIENCE_MS = 10 * 60_000;

/**
 * With this extension of x402, a shop gives the same reply again to the same payment and its
 * identifier. The identifier follows from the secret of the payment. So it is still the same
 * after a restart, and nobody else can guess it.
 */
const PaymentIdentifier = {
  key: 'payment-identifier',
  async enrichPaymentPayload(payment, { extensions }) {
    if (extensions?.[this.key] === undefined) return payment;
    const id = `pay_${sha256Hex(`${this.key} ${payment.payload.salt}`)}`;
    return { ...payment, extensions: { [this.key]: { info: { id } } } };
  },
};

/**
 * A `fetch` that pays when a seller asks for it. It takes the options of `openZenonWallet`,
 * so it never spends more than the `limits` in them.
 *
 * Until the seller has an outcome, it sends the same payment again, for up to ten minutes:
 * after a lost connection, and while the network needs more time. If it gives up, the
 * payment stays in the wallet, and the next request to this address uses it.
 */
export function createZenonFetch(options) {
  const wallet = openZenonWallet(options);
  const allowedAssets = Object.keys(options.limits).map(asset => ({ network: NETWORK, asset }));
  const client = new x402HTTPClient(
    new x402Client().setSpendControls({ allowedAssets }).register(NETWORK, new ExactZenonScheme(wallet))
      .registerExtension(PaymentIdentifier),
  );

  return async (input, init) => {
    const request = new Request(input, init), { signal } = request;
    const unpaid = await fetch(request.clone());
    if (unpaid.status !== 402 || !unpaid.headers.has('PAYMENT-REQUIRED')) return unpaid;
    await unpaid.body?.cancel();
    const challenge = client.getPaymentRequiredResponse(name => unpaid.headers.get(name)), { url } = challenge.resource;
    // Otherwise this seller could use the payment to get something from another one.
    if (url !== unpaid.url) throw new Error(`The offer is for ${url}, not for ${unpaid.url}`);
    const payment = await client.createPaymentPayload(challenge), deadline = performance.now() + PATIENCE_MS;

    for (;;) {
      const paid = request.clone(), isLate = performance.now() > deadline;
      for (const [name, value] of Object.entries(client.encodePaymentSignatureHeader(payment))) paid.headers.set(name, value);
      const reply = await fetch(paid).catch(async error => {
        if (!signal.aborted && !isLate) return null;
        // This request has ended. The next one can use its payment at once.
        await wallet.finish(payment);
        throw error;
      });
      if (reply !== null) {
        const { settleResponse } = await client.processPaymentResult(payment, name => reply.headers.get(name), reply.status);
        if (settleResponse?.errorReason !== 'settlement_pending' || isLate) return reply;
        await reply.body?.cancel();
      }
      await sleep(PAUSE_MS);
    }
  };
}
