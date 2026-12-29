import { decodePaymentSignatureHeader } from '@x402/core/http';

import { watchReply } from './watched-reply.js';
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
 * fails if another site sent the request on to the shop.
 *
 * With the `wallet` of `openZenonWallet`, it also notices when the content of a paid reply breaks
 * off, or that the seller got the money and answers with an error of its own. The next request to this address then uses
 * the same payment, in case the seller has kept the reply or tries its work again.
 */
export function onlyOwnOffers(fetch, wallet) {
  const isZenon = ({ network }) => network.startsWith('zenon:');
  return async (input, init) => {
    const reply = await fetch(input, init), offer = reply.status === 402 && reply.headers.has('PAYMENT-REQUIRED') ? readOffer(reply) : null;
    if (offer?.accepts.some(isZenon)) {
      const address = input instanceof Request ? input.url : input;
      if (isSentOn(address, reply)) refuseSentOn(address, reply);
      assertOfferFor(reply.url, offer.resource);
    }
    if (wallet === undefined || readReceipt(reply)?.success !== true) return reply;
    const paid = new Headers(init?.headers ?? input.headers).get('PAYMENT-SIGNATURE'), payment = paid === null ? null : decodePaymentSignatureHeader(paid);
    if (payment === null || !isZenon(payment.accepted)) return reply;
    if (reply.status >= 500) wallet.undelivered(payment);
    return watchReply(reply, () => wallet.reopen(payment));
  };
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
