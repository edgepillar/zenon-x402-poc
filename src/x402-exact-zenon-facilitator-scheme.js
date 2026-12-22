const HASH = /^[0-9a-f]{64}$/;

/** The official facilitator hands over only the chosen offer. The payment names its resource. */
const challengeOf = ({ x402Version, resource }, requirements) => ({ x402Version, resource, accepts: [requirements] });

/**
 * Zenon for the official x402 facilitator (`@x402/core`).
 *
 * The buyer signs the complete block, so the facilitator needs no wallet and can
 * change nothing in it. An official server delivers for every successful settlement.
 * Each payment therefore succeeds only once, even after a restart: the journal of
 * the `ExactZenonFacilitator` remembers it. A payment that is on the network but not
 * in the journal was sent by somebody else, and it is refused.
 */
export class ExactZenonFacilitatorScheme {
  #facilitator;
  #extra;

  scheme = 'exact';
  caipFamily = 'zenon:*';

  constructor({ facilitator, chainProfile }) {
    this.#facilitator = facilitator;
    this.#extra = { paymentFlow: 'upfront', poc: true, settlement: 'account-block', zenonChain: { ...chainProfile } };
  }

  getExtra() { return structuredClone(this.#extra); }

  getSigners() { return []; }

  async verify(payload, requirements) {
    const { isValid, payer, invalidReason } = await this.#facilitator.verify(
      payload, requirements, challengeOf(payload, requirements),
    );
    return isValid ? { isValid, payer } : { isValid, invalidReason };
  }

  /** The journal knows a payment before the network does. */
  async #isKnown({ payload }) {
    const hash = payload?.transaction?.hash;
    return HASH.test(hash) && await this.#facilitator.journal.findByTransactionHash(hash) !== null;
  }

  async settle(payload, requirements) {
    if (!await this.#isKnown(payload)) {
      const { isValid, invalidReason: errorReason } = await this.verify(payload, requirements);
      if (!isValid) return { success: false, transaction: '', network: requirements.network, errorReason };
    }
    const settlement = await this.#facilitator.settle(payload, requirements, challengeOf(payload, requirements));
    const { success, payer, transaction, network, errorReason } = settlement;
    const failed = reason => ({ success: false, transaction, network, errorReason: reason });
    // This outcome means that the journal already has a claim for the payment.
    if (!success) return failed(errorReason === 'delivery_outcome_unknown' ? 'payment_already_used' : errorReason);
    const { deliveryClaimed } = await this.#facilitator.markDeliveryPending(settlement, requirements);
    return deliveryClaimed ? { success, payer, transaction, network } : failed('payment_already_used');
  }
}
