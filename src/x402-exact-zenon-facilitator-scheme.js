import { EVIDENCE_STATES } from './settlement-journal.js';
import { isNodeFailure } from './zenon-payment.js';

const HASH = /^[0-9a-f]{64}$/;

// The block is on the network, or it may be.
const SENT = [
  EVIDENCE_STATES.SUBMISSION_ACKNOWLEDGED, EVIDENCE_STATES.SUBMISSION_OUTCOME_UNKNOWN, EVIDENCE_STATES.MOMENTUM_INCLUDED,
];

// The x402 specification shares the first names between all networks. Clients act on
// these names. The message next to each one says what exactly was wrong.
const REASONS = new Map(Object.entries({
  invalid_x402_version: ['unsupported_version'],
  invalid_network: ['unsupported_network', 'wrong_chain_identifier'],
  invalid_payment_requirements: ['requirements_mismatch', 'live_resource_requires_https'],
  insufficient_funds: ['insufficient_payer_balance'],
  invalid_exact_zenon_recipient_mismatch: ['wrong_recipient', 'unsupported_recipient_address', 'noncanonical_address'],
  invalid_exact_zenon_asset_mismatch: ['wrong_asset'],
  invalid_exact_zenon_amount_mismatch: ['wrong_amount'],
  invalid_exact_zenon_intent_mismatch: ['intent_mismatch'],
  invalid_exact_zenon_signature: ['invalid_signature', 'payer_key_mismatch', 'block_hash_mismatch'],
  invalid_exact_zenon_plasma: ['invalid_proof_of_work', 'insufficient_plasma'],
  invalid_exact_zenon_chain_state: [
    'stale_height', 'stale_frontier', 'invalid_first_frontier', 'payer_has_conflicting_unconfirmed_block',
    'stale_momentum_acknowledgement', 'unknown_momentum_acknowledgement',
  ],
}).flatMap(([name, reasons]) => reasons.map(reason => [reason, name])));

/** The public name of a problem. `unexpected` is the one for a node that did not answer. */
function nameOf(reason, unexpected) {
  if (REASONS.has(reason)) return REASONS.get(reason);
  return isNodeFailure(reason) || !/^(malformed|wrong|unexpected|unsupported)_/.test(reason) ? unexpected : 'invalid_payload';
}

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
    if (isValid) return { isValid, payer };
    return { isValid, invalidReason: nameOf(invalidReason, 'unexpected_verify_error'), invalidMessage: invalidReason };
  }

  /** The journal knows a payment before the network does. */
  async #isKnown({ payload }) {
    const hash = payload?.transaction?.hash;
    return HASH.test(hash) && await this.#facilitator.journal.findByTransactionHash(hash) !== null;
  }

  async settle(payload, requirements) {
    const { network } = requirements, challenge = challengeOf(payload, requirements);
    const failed = (errorReason, errorMessage, transaction = '') => (
      { success: false, transaction, network, errorReason, errorMessage }
    );
    const refused = reason => failed(nameOf(reason, 'unexpected_settle_error'), reason);
    if (!await this.#isKnown(payload)) {
      const { isValid, invalidReason } = await this.#facilitator.verify(payload, requirements, challenge);
      if (!isValid) return refused(invalidReason);
    }
    const settlement = await this.#facilitator.settle(payload, requirements, challenge);
    const { success, payer, transaction, errorReason, state } = settlement;
    const used = () => failed('duplicate_settlement', 'the payment was already used', transaction);
    if (success) {
      const { deliveryClaimed } = await this.#facilitator.markDeliveryPending(settlement, requirements);
      return deliveryClaimed ? { success, payer, transaction, network } : used();
    }
    // This outcome means that the journal already has a claim for the payment.
    if (errorReason === 'delivery_outcome_unknown') return used();
    return SENT.includes(state) ? failed('settlement_pending', errorReason, transaction) : refused(errorReason);
  }
}
