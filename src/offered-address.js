import { decodePaymentSignatureHeader, encodePaymentSignatureHeader } from '@x402/core/http';

import { discard, watchReply } from './watched-reply.js';
import { readOffer, readReceipt } from './x402-headers.js';

/**
 * Whether an offer is for the address that the buyer asked for. If it is not, the seller could
 * use the payment to get something from another one. A seller may leave out the query.
 */
export function isOfferFor(address, resource) {
  const url = resource?.url;
  if (typeof url !== 'string' || !URL.canParse(url)) return false;
  const asked = new URL(address), offered = new URL(url);
  if (offered.search === '') asked.search = '';
  return offered.href === asked.href;
}

const foreign = message => Object.assign(new Error(message), { code: 'offer_for_other_address' });

/** Fails if an offer is for another address than the one that the buyer asked for. */
export function assertOfferFor(address, resource) {
  if (isOfferFor(address, resource)) return;
  const { url } = resource ?? {}, isWithoutHttps = typeof url === 'string' && isOfferFor(address, { url: url.replace(/^http:/, 'https:') });
  throw foreign(`The offer is for ${url ?? 'nothing'}, not for ${address}${isWithoutHttps
    ? '. The shop does not know that a proxy in front of it adds HTTPS. With Express, app.set(\'trust proxy\', \'loopback\') tells it. '
      + 'Other servers need the address as the "resource" of the route' : ''}`);
}

/**
 * Whether the site that was asked has sent the request on to another one, which gave the reply. It
 * must not see the payment for that reply, because it could use the payment there itself.
 */
export const isSentOn = (address, reply) => new URL(address).origin !== new URL(reply.url).origin;

/** Fails with a sentence that names both sites. */
export function refuseSentOn(address, { url }) {
  throw foreign(`${new URL(address).origin} sends this request on to ${url}. Ask for that address if you want to pay there`);
}

/**
 * A `fetch` that fails if the reply offers something of another address for ZNN. Give it to a
 * client that does not look at the address, such as the official `wrapFetchWithPayment`. It also
 * fails if another site sent the request on to the shop, and for a `HEAD`, which gets nothing for its money.
 *
 * With the `wallet` of `openZenonWallet`, it also notices when the content of a paid reply breaks
 * off, or that the seller got the money and answers with an error of its own. The next request to this address then uses
 * the same payment, in case the seller has kept the reply or tries its work again.
 *
 * It also sends a payment that the network has for an earlier offer of this address, because an official client can only pay for the offer
 * of now. If the seller refuses it, the client gets that offer.
 */
export function onlyOwnOffers(fetch, wallet) {
  const isZenon = ({ network }) => network.startsWith('zenon:'), headerOf = (input, init) => new Headers(init?.headers ?? input.headers).get('PAYMENT-SIGNATURE');
  const isPaid = (input, init) => headerOf(input, init) !== null;

  /** The payment in Zenon that a request has, or null. */
  function paymentIn(input, init) {
    const payment = isPaid(input, init) ? decodePaymentSignatureHeader(headerOf(input, init)) : null;
    return payment !== null && isZenon(payment.accepted) ? payment : null;
  }

  /** What the seller gives for a payment that it has got before, or null. */
  async function askWithOld(offer, input, init) {
    const payment = await wallet.paidBefore(offer);
    if (payment === null) return null;
    let receipt;
    try {
      const request = new Request(input, init);
      request.headers.set('PAYMENT-SIGNATURE', encodePaymentSignatureHeader(payment));
      const reply = await fetch(request);
      receipt = readReceipt(reply) ?? undefined;
      const isTaken = receipt === undefined ? reply.ok && await wallet.delivered(payment) : receipt.success;
      if (isTaken && reply.status >= 500) wallet.undelivered(payment);
      if (isTaken) return watchReply(reply, () => wallet.reopen(payment));
      discard(reply);
      return null;
    } finally { await wallet.finish(payment, receipt); }
  }

  return async (input, init) => {
    // An official client gives a `Request`. Its content can be read only once.
    const again = wallet !== undefined && input instanceof Request && !isPaid(input, init) ? input.clone() : input;
    const reply = await fetch(input, init).catch(async error => {
      // The request with this payment has ended. The next one can use the payment at once.
      const payment = wallet === undefined ? null : paymentIn(input, init);
      if (payment !== null) await wallet.finish(payment);
      throw error;
    });
    const offer = reply.status === 402 && reply.headers.has('PAYMENT-REQUIRED') ? readOffer(reply) : null;
    if (offer?.accepts.some(isZenon)) {
      const address = input instanceof Request ? input.url : input;
      if (isSentOn(address, reply)) refuseSentOn(address, reply);
      assertOfferFor(reply.url, offer.resource);
      if (!isPaid(input, init) && String(init?.method ?? input.method).toUpperCase() === 'HEAD') {
        throw Object.assign(new Error('A HEAD request gets no content, so nobody should pay for it. Ask with GET'), { code: 'no_content' });
      }
      const old = wallet === undefined || isPaid(input, init) ? null : await askWithOld(offer, again, init);
      if (old !== null) {
        discard(reply);
        return old;
      }
    }
    if (wallet === undefined || readReceipt(reply)?.success !== true) return reply;
    const payment = paymentIn(input, init);
    if (payment === null) return reply;
    if (reply.status >= 500) wallet.undelivered(payment);
    return watchReply(reply, () => wallet.reopen(payment));
  };
}

/**
 * For the MCP client that an `x402MCPClient` gets. If a paid call ends without an answer, for example because its agent gives up or the
 * connection breaks, its payment is for the next call at once. The official client tells nobody about that. Returns the same client.
 */
export function leaveUnanswered(client, wallet) {
  const callTool = client.callTool.bind(client);
  client.callTool = async (request, ...more) => {
    try { return await callTool(request, ...more); } catch (error) {
      const payment = request._meta?.['x402/payment'];
      if (payment?.accepted?.network?.startsWith('zenon:')) await wallet.finish(payment);
      throw error;
    }
  };
  return client;
}

/**
 * For `onAfterPayment` of the official MCP client: a tool that got the money and then failed is called once more with the same
 * payment by the next call. A seller who keeps the replies then tries the work again for nothing.
 *
 * An error of a tool can also mean something else, for example that the payment belongs to another request. So this happens
 * only once for each payment, and the call after that pays anew.
 */
export function onceMoreAfterFailure(wallet) {
  const failed = new Set();
  return ({ paymentPayload, result, settleResponse }) => {
    const { accepted, payload } = paymentPayload;
    if (!accepted.network.startsWith('zenon:') || result.isError !== true || settleResponse?.success !== true) return;
    if (!failed.delete(payload.transaction.hash)) {
      failed.add(payload.transaction.hash);
      wallet.undelivered(paymentPayload);
    }
  };
}
