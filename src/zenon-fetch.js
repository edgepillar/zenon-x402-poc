import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { x402Client, x402HTTPClient } from '@x402/core/client';

import { explainFailure, explained } from './explain-failure.js';
import { assertOfferFor, isSentOn, refuseSentOn } from './offered-address.js';
import { PaymentIdentifier } from './payment-identifier.js';
import { isUndecided } from './undecided-reasons.js';
import { discard, isWithoutShop, watchReply } from './watched-reply.js';
import { ExactZenonScheme } from './x402-exact-zenon-client-scheme.js';
import { readOffer, readReceipt } from './x402-headers.js';
import { openZenonWallet } from './zenon-wallet.js';

export { explainFailure, readReceipt };

const NETWORK = 'zenon:testnet';
const PAUSE_MS = 3_000;
const PATIENCE_MS = 10 * 60_000;
const NODE_MS = 60_000; // For a seller who does not answer, or whose node or facilitator does not.
const NO_ANSWER = ['unexpected_settle_error', 'unexpected_verify_error'];

/**
 * Waits for a payment, but not longer than the request lives: a proof of work can take a while, and
 * so can the outcome of an earlier payment. `onLate` gets a payment that nobody waits for any more.
 */
async function beforeEnd(payment, signal, onLate) {
  const { promise, reject } = Promise.withResolvers(), end = () => reject(signal.reason);
  if (signal.aborted) end();
  signal.addEventListener('abort', end, { once: true });
  try { return await Promise.race([promise, payment]); } catch (error) {
    if (signal.aborted) payment.then(onLate).catch(() => {});
    throw error;
  } finally { signal.removeEventListener('abort', end); }
}

/** Only for the site that was asked, as for every `fetch` that is sent on. */
const PRIVATE_HEADERS = ['Authorization', 'Cookie', 'Proxy-Authorization'];

/**
 * The request that takes the payment to the shop that made the offer. Another site may have sent the
 * first request on to it, for example an old address of the shop, but that one must not see the payment.
 */
function requestTo(shop, request) {
  if (!isSentOn(request.url, shop)) return request;
  // Nobody can see whether the shop got the content of this request.
  if (!['GET', 'HEAD'].includes(request.method)) refuseSentOn(request.url, shop);
  const direct = new Request(shop.url, request);
  for (const name of PRIVATE_HEADERS) direct.headers.delete(name);
  return direct;
}

/**
 * A `fetch` that pays when a seller asks for it. It takes the options of `openZenonWallet`,
 * so it never spends more than the `limits` in them.
 *
 * Until the seller has an outcome, it sends the same payment again, for up to ten minutes:
 * after a lost connection, and while the network needs more time. If the node or the facilitator of
 * the seller does not answer, or a proxy answers for the seller, it does that for one minute. If it gives up,
 * the payment stays in the wallet, and the next request to this address uses it.
 *
 * If the content of the paid reply breaks off, reading it fails as usual. The next request to this
 * address then uses the same payment, in case the seller has kept the reply. So it does if the seller got the money and
 * then answers with an error of its own, from 500 on.
 *
 * It never pays for a `HEAD`, and returns the 402 instead.
 *
 * An earlier request may have asked for something else at this address. If the seller has worked for that one already and answers with
 * 409, this pays for its own request.
 *
 * If the network has a payment for this address and the seller now has another offer, this first sends that payment. A seller who has
 * the money already can still deliver for it.
 *
 * If something else has used the wallet meanwhile, another block has taken the place of the
 * payment, which then never costs anything. In this case this pays anew. It also does that once if the seller has
 * changed its offer meanwhile, for example with the rate of a coin. The new payment takes the place of the old one in
 * the account. If the seller uses the old one after all, this gives up, so it gets no more than one of them.
 */
export function createZenonFetch(options) { return createFetchFor(openZenonWallet(options), options.limits); }

/** The same for a wallet that is open already. `onPayment` hears of each payment before the seller gets it. */
export function createFetchFor(wallet, limits, onPayment = () => {}) {
  const allowedAssets = Object.keys(limits).map(asset => ({ network: NETWORK, asset }));
  const client = new x402HTTPClient(
    new x402Client().setSpendControls({ allowedAssets }).register(NETWORK, new ExactZenonScheme(wallet))
      .registerExtension(PaymentIdentifier),
  );

  /** Why the seller refuses the payment. A failed check has no receipt, only a new offer that names it. */
  function reasonOf({ status, headers }, receipt) {
    if (receipt !== undefined || status !== 402) return receipt?.errorReason;
    try { return client.getPaymentRequiredResponse(name => headers.get(name)).error; } catch { return undefined; }
  }

  /**
   * The seller has no such offer any more, and says nothing about the payment. The wallet has to keep the payment
   * as an open one: it then asks the network before it signs another one in its place. A seller who says that the payment
   * was used could otherwise get a second one.
   */
  function hasChanged({ status, headers }, payment) {
    if (status !== 402 || wallet.unfinished(payment) === null) return false;
    try {
      return !client.getPaymentRequiredResponse(name => headers.get(name)).accepts.some(offer => isDeepStrictEqual(offer, payment.accepted));
    } catch { return false; }
  }

  /**
   * `signal` is the one of the caller. That of a `Request` only follows it, and Node.js forgets to do that
   * once nobody needs the request any more. A caller would then wait for ever for a reply that stopped.
   * `earlier` is the payment of this call for an offer that has changed. There is one at most: a third payment could
   * come after the first one in the account, if the seller has used that instead of the second.
   */
  async function buy(request, signal, end, earlier) {
    const unpaid = await fetch(request.clone(), { signal });
    if (unpaid.status !== 402 || !unpaid.headers.has('PAYMENT-REQUIRED')) return unpaid;
    // A reply to this method has no content, so the buyer would pay and get nothing. The offer is in the headers.
    if (request.method === 'HEAD') return unpaid;
    let challenge;
    try { challenge = readOffer(unpaid); } catch (error) {
      discard(unpaid);
      throw error;
    }
    // The wallet knows an open payment by the address in its offer. For another one, it would not look for it.
    if (earlier !== undefined && earlier.resource.url !== challenge.resource?.url) return unpaid;
    discard(unpaid);
    assertOfferFor(unpaid.url, challenge.resource);
    const direct = requestTo(unpaid, request);
    // The next request to this address can use a payment that comes too late for this one.
    const old = earlier === undefined ? await beforeEnd(wallet.paidBefore(challenge), signal, late => late && wallet.finish(late)) : null;
    const payment = old ?? await beforeEnd(client.createPaymentPayload(challenge).catch(error => { throw explained(error); }), signal, late => wallet.finish(late));
    onPayment(payment);
    const from = performance.now(), deadline = end ?? from + PATIENCE_MS;

    wallet.goesOn(payment);
    for (;;) {
      const paid = direct.clone(), isLate = performance.now() > deadline;
      for (const [name, value] of Object.entries(client.encodePaymentSignatureHeader(payment))) paid.headers.set(name, value);
      const reply = await fetch(paid, { signal }).catch(async error => {
        if (!signal.aborted && !isLate) return null;
        // This request has ended. The next one can use its payment at once.
        await wallet.finish(payment);
        throw error;
      });
      if (reply !== null) {
        // The official client also takes a receipt that says nothing. Then only the network knows the outcome.
        const hidden = readReceipt(reply) === null ? 'PAYMENT-RESPONSE' : null;
        const getHeader = name => (name === hidden ? null : reply.headers.get(name));
        if (reply.status >= 500) wallet.undelivered(payment);
        const { settleResponse } = await client.processPaymentResult(payment, getHeader, reply.status);
        const isReplaced = wallet.isReplaced(payment), reason = reasonOf(reply, settleResponse);
        const isUnclear = settleResponse === undefined
          ? isWithoutShop(reply) || NO_ANSWER.includes(reason) : reason !== undefined && isUndecided(reason);
        const isOpen = reason === 'settlement_pending' || (isUnclear && performance.now() < from + NODE_MS);
        const isPaid = settleResponse?.success === true || (settleResponse === undefined && reply.ok && await wallet.delivered(payment));
        // The seller has worked for an earlier request with this payment already, and that asked for something else. This one has paid nothing yet.
        if (isPaid && reply.status === 409 && earlier === undefined && !isLate && wallet.isEarlier(payment)) {
          discard(reply);
          return buy(request, signal, deadline, payment);
        }
        if (isPaid) return watchReply(reply, () => wallet.reopen(payment));
        if (old !== null && !isOpen) {
          discard(reply);
          return buy(request, signal, deadline, old);
        }
        if (settleResponse === undefined && earlier === undefined && !isLate && hasChanged(reply, payment)) {
          discard(reply);
          return buy(request, signal, deadline, payment);
        }
        // A seller who has asked for another payment first may have used the earlier one.
        if (isLate || (isReplaced ? earlier !== undefined : !isOpen)) return reply;
        discard(reply);
        if (isReplaced) return buy(request, signal, deadline);
      }
      wallet.goesOn(payment);
      // If the request ends meanwhile, the next one fails at once.
      await sleep(PAUSE_MS, undefined, { signal }).catch(() => {});
    }
  }

  return (input, init) => {
    const request = new Request(input, init);
    return buy(request, init?.signal ?? input.signal ?? request.signal);
  };
}
