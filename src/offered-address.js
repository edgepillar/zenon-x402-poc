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
 */
export function onlyOwnOffers(fetch) {
  return async (input, init) => {
    const reply = await fetch(input, init), header = reply.status === 402 ? reply.headers.get('PAYMENT-REQUIRED') : null;
    const { resource, accepts } = header === null ? { accepts: [] } : decodeB64Json(header);
    if (accepts.some(({ network }) => network.startsWith('zenon:'))) assertOfferFor(reply.url, resource);
    return reply;
  };
}
