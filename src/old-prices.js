import { OFFERED } from './offered-resources.js';
import { isUndecided } from './undecided-reasons.js';

const isZenon = payment => payment.accepted?.network?.startsWith('zenon:') === true;
const hashOf = payment => String(payment.payload?.transaction?.hash);

/**
 * Lets an official x402 server take a payment for an offer that it does not make any more, if it has sent this payment to the network
 * before. Returns the same server.
 *
 * The official server compares a payment only with its offers of now. A buyer whose reply got lost has paid, but after a new
 * price or another description, the same payment fits none of them.
 *
 * A payment that never reached the network gets only the offers of now. Otherwise a buyer could keep one for a time with higher
 * prices. So this notes a payment before the facilitator gets it, and forgets it if the facilitator refuses it. `store` is the `PaidReplies`
 * or the `X402Credits` of the shop, and has the notes in its file. Use this together with `acceptUsedPayments`, because such a payment is often
 * used already.
 */
export function acceptOldPrices(server, { sent }) {
  const find = server.findMatchingRequirements.bind(server), settle = server.settlePayment.bind(server);

  server.findMatchingRequirements = (offers, payment) => {
    const resource = offers.map(offer => OFFERED.get(offer)).find(offered => offered !== undefined);
    // The address stays the same, so a payment for a cheap thing never buys another one.
    const isOld = isZenon(payment) && resource !== undefined && resource.url === payment.resource?.url && sent.has(hashOf(payment));
    if (!isOld) return find(offers, payment);
    // The facilitator compares it with the block that the buyer has signed.
    const offer = structuredClone(payment.accepted);
    OFFERED.set(offer, payment.resource);
    return offer;
  };

  server.settlePayment = async (payment, ...more) => {
    if (!isZenon(payment)) return settle(payment, ...more);
    const hash = hashOf(payment), isNew = sent.note(hash);
    let reason = '';
    try {
      const receipt = await settle(payment, ...more);
      if (!receipt.success) reason = receipt.errorReason ?? '';
      return receipt;
    } catch (error) {
      reason = error.errorReason ?? '';
      throw error;
    } finally {
      // Without a name, nobody knows whether the facilitator has sent it. A used payment has reached the network.
      if (isNew && !isUndecided(reason) && reason !== 'duplicate_settlement') sent.forget(hash);
    }
  };
  return server;
}
