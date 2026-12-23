/**
 * Whether an offer is for the address that the buyer asked for. If it is not, the seller could
 * use the payment to get something from another one. A seller may leave out the query.
 */
export function isOfferFor(address, { url }) {
  const asked = new URL(address), offered = new URL(url);
  if (offered.search === '') asked.search = '';
  return offered.href === asked.href;
}
