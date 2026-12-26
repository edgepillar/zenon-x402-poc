import { decodePaymentRequiredHeader, decodePaymentResponseHeader } from '@x402/core/http';

// The official client reads the same headers. With another reader, a shop could show us something else than it.
const isPrice = value => typeof value?.network === 'string' && typeof value.asset === 'string';

/** What a shop asks for. This fails with a sentence if nobody can read it. */
export function readOffer({ headers }) {
  try {
    const offer = decodePaymentRequiredHeader(headers.get('PAYMENT-REQUIRED'));
    if (offer.accepts.every(isPrice)) return offer;
  } catch { /* The next line says it. */ }
  throw new Error('The shop wants a payment, but nobody can read its offer');
}

/**
 * The receipt of a reply, or null if there is none that somebody can read. The shop may have
 * delivered all the same, so this never fails.
 */
export function readReceipt({ headers }) {
  try {
    const receipt = decodePaymentResponseHeader(headers.get('PAYMENT-RESPONSE'));
    return typeof receipt.success === 'boolean' ? receipt : null;
  } catch { return null; }
}
