import { watchReply } from './watched-reply.js';
import { decodeB64Json } from './x402-wire.js';

/**
 * Whether an offer is for the address that the buyer asked for. If it is not, the seller could
 * use the payment to get something from another one. A seller may leave out the query.
 */
export function isOfferFor(address, { url }) {
  const asked = new URL(address), offered = new URL(url);
  if (offered.search === '') asked.search = '';
  return offered.href === asked.href;
}

/** Fails if an offer is for another address than the one that the buyer asked for. */
export function assertOfferFor(address, resource) {
  if (!isOfferFor(address, resource)) throw new Error(`The offer is for ${resource.url}, not for ${address}`);
}

/**
 * Whether the site that was asked has sent the request on to another one, which gave the reply. It
 * must not see the payment for that reply, because it could use the payment there itself.
 */
export const isSentOn = (address, reply) => new URL(address).origin !== new URL(reply.url).origin;

/** Fails with a sentence that names both sites. */
export function refuseSentOn(address, { url }) {
  throw new Error(`${new URL(address).origin} sends this request on to ${url}. Ask for that address if you want to pay there`);
}

/**
 * A `fetch` that fails if the reply offers something of another address for ZNN. Give it to a
 * client that does not look at the address, such as the official `wrapFetchWithPayment`. It also
 * fails if another site sent the request on to the shop.
 *
 * With the `wallet` of `openZenonWallet`, it also notices when the content of a paid reply breaks
 * off. The next request to this address then uses the same payment, in case the seller has kept
 * the reply.
 */
export function onlyOwnOffers(fetch, wallet) {
  const isZenon = ({ network }) => network.startsWith('zenon:');
  const read = (headers, name) => (headers.has(name) ? decodeB64Json(headers.get(name)) : null);
  return async (input, init) => {
    const reply = await fetch(input, init), offer = reply.status === 402 ? read(reply.headers, 'PAYMENT-REQUIRED') : null;
    if (offer?.accepts.some(isZenon)) {
      const address = input instanceof Request ? input.url : input;
      if (isSentOn(address, reply)) refuseSentOn(address, reply);
      assertOfferFor(reply.url, offer.resource);
    }
    if (wallet === undefined || read(reply.headers, 'PAYMENT-RESPONSE')?.success !== true) return reply;
    const payment = read(new Headers(init?.headers ?? input.headers), 'PAYMENT-SIGNATURE');
    return payment !== null && isZenon(payment.accepted) ? watchReply(reply, () => wallet.reopen(payment)) : reply;
  };
}
