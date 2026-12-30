import { canonicalJson, sha256Hex } from './canonical.js';
import { OFFERED } from './offered-resources.js';
import { isUndecided } from './undecided-reasons.js';
import { sameResource } from './x402-wire.js';

const isZenon = payment => payment.accepted?.network?.startsWith('zenon:') === true;
const hashOf = payment => String(payment.payload?.transaction?.hash);
/** All that a payment says. A buyer who comes back sends exactly the same again. Null if this is no JSON that somebody can sign. */
function exactOf({ resource, accepted, payload }) {
  try { return sha256Hex(canonicalJson({ resource, accepted, payload })); } catch { return null; }
}
// The facilitator says these only about a payment that it has checked, and the network has it or may have it.
const SENT = ['settlement_pending', 'duplicate_settlement'];

/**
 * Lets an official x402 server take a payment for an offer that it does not make any more, if it has sent this payment to the network
 * before. Returns the same server.
 *
 * The official server compares a payment only with its offers of now. A buyer whose reply got lost has paid, but after a new
 * price or another description, the same payment fits none of them.
 *
 * A payment that never reached the network gets only the offers of now. Otherwise a buyer could keep one for a time with higher
 * prices. So this notes a payment before the facilitator gets it, for its own address only, and forgets it if the facilitator
 * refuses it. `store` is the `PaidReplies` or the `X402Credits` of the shop, and has the notes in its file. Use this together with
 * `acceptUsedPayments`, because such a payment is often used already.
 */
export function acceptOldPrices(server, { sent }) {
  const find = server.findMatchingRequirements.bind(server), settle = server.settlePayment.bind(server);

  server.findMatchingRequirements = (offers, payment) => {
    const resource = offers.map(offer => OFFERED.get(offer)).find(offered => offered !== undefined);
    // The address stays the same, so a payment for a cheap thing never buys another one.
    const isOld = isZenon(payment) && resource !== undefined && resource.url === payment.resource?.url && sent.has(hashOf(payment), exactOf(payment));
    if (!isOld) return find(offers, payment);
    // The facilitator compares it with the block that the buyer has signed.
    const offer = structuredClone(payment.accepted);
    OFFERED.set(offer, payment.resource);
    return offer;
  };

  server.settlePayment = async (payment, ...more) => {
    if (!isZenon(payment)) return settle(payment, ...more);
    const hash = hashOf(payment), exact = exactOf(payment), resource = OFFERED.get(more[0]);
    // A payment for another address can have the price of this one. The facilitator refuses it, and that must not count as a trial.
    if (exact === null || resource === undefined || !sameResource(payment.resource, resource)) return settle(payment, ...more);
    // Without a name, nobody knows whether the facilitator has sent the payment, and not even whether it is one.
    const end = (reason, success = false) => {
      if (success || SENT.includes(reason)) return sent.keep(hash, exact);
      return isUndecided(reason ?? '') ? sent.keep(exact, exact) : sent.drop(exact);
    };
    sent.begin(exact);
    let receipt;
    try { receipt = await settle(payment, ...more); } catch (error) {
      end(error.errorReason);
      throw error;
    }
    end(receipt.errorReason, receipt.success);
    return receipt;
  };
  return server;
}
