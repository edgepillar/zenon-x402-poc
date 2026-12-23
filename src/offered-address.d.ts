/** Whether an offer is for the address that the buyer asked for. A seller may leave out the query. */
export function isOfferFor(address: string, resource: { url: string }): boolean;

/** Fails if an offer is for another address than the one that the buyer asked for. */
export function assertOfferFor(address: string, resource: { url: string }): void;

/** A `fetch` that fails if the reply offers something of another address for ZNN. */
export function onlyOwnOffers(fetch: typeof globalThis.fetch): typeof globalThis.fetch;
