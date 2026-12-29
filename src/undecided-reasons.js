// This module needs nothing else, so it also runs where the SDK does not.
const UNDECIDED = ['settlement_pending', 'unexpected_verify_error', 'unexpected_settle_error'];

/**
 * True if the same payment can still succeed after this answer. A refusal has a name, such as
 * `insufficient_funds`. Another text only tells that something broke, for example `fetch failed`
 * when a shop cannot reach its facilitator. The facilitator may still send the payment.
 */
export const isUndecided = reason => UNDECIDED.includes(reason) || !/^[a-z][a-z0-9_]*$/.test(reason);
