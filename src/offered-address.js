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
 * A `fetch` that fails if the reply offers something of another address for ZNN. Give it to a
 * client that does not look at the address, such as the official `wrapFetchWithPayment`.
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
    if (offer?.accepts.some(isZenon)) assertOfferFor(reply.url, offer.resource);
    if (wallet === undefined || read(reply.headers, 'PAYMENT-RESPONSE')?.success !== true) return reply;
    const payment = read(new Headers(init?.headers ?? input.headers), 'PAYMENT-SIGNATURE');
    return payment !== null && isZenon(payment.accepted) ? watchReply(reply, () => wallet.reopen(payment)) : reply;
  };
}
