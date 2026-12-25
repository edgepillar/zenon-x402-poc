import { explainFailure } from './explain-failure.js';
import { EVIDENCE_STATES } from './settlement-journal.js';
import { isNodeFailure } from './zenon-payment.js';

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
    'stale_momentum_acknowledgement', 'unknown_momentum_acknowledgement', 'payment_already_on_network',
  ],
}).flatMap(([name, reasons]) => reasons.map(reason => [reason, name])));

/** The public name of a problem. `unexpected` is the one for a node that did not answer. */
function nameOf(reason, unexpected) {
  if (REASONS.has(reason)) return REASONS.get(reason);
  return isNodeFailure(reason) || !/^(malformed|wrong|unexpected|unsupported)_/.test(reason) ? unexpected : 'invalid_payload';
}

// These only mean that a payment needs more time.
const WAITING = ['momentum_inclusion_timeout', 'momentum_confirmation_threshold_pending', 'submission_outcome_unknown'];
const QUIET_MS = 10 * 60_000;

/**
 * Tells the seller about a problem that no buyer can solve: with the disk, with the node, or after a
 * reset of the testnet. Otherwise all payments would fail without a word. Each problem gets one line
 * in ten minutes.
 */
function createReport(onProblem) {
  const last = new Map();
  return reason => {
    if (WAITING.includes(reason) || nameOf(reason, null) !== null) return;
    const problem = explainFailure({ code: reason }) ?? reason;
    if (performance.now() - (last.get(problem) ?? -Infinity) < QUIET_MS) return;
    last.set(problem, performance.now());
    onProblem(`A payment failed: ${problem}`);
  };
}

const isCopyable = ({ payload }) => payload?.salt === undefined;

/** Extensions are for the server. They change nothing about the payment. */
const withoutExtensions = ({ extensions, ...payment }) => payment;

/** The official facilitator hands over only the chosen offer. The payment names its resource. */
const challengeOf = ({ x402Version, resource }, requirements) => ({ x402Version, resource, accepts: [requirements] });

/**
 * Zenon for the official x402 facilitator (`@x402/core`).
 *
 * The buyer signs the complete block, so the facilitator needs no wallet and can
 * change nothing in it. An official server delivers for every successful settlement.
 * Each payment therefore succeeds only once, even after a restart: the journal of
 * the `ExactZenonFacilitator` remembers it. A payment that is on the network but not
 * in the journal was sent by somebody else, and it is refused. So is a payment without
 * a salt, because everybody could copy it from the network.
 */
export class ExactZenonFacilitatorScheme {
  #facilitator;
  #extra;
  #report;

  scheme = 'exact';
  caipFamily = 'zenon:*';

  constructor({ facilitator, chainProfile, onProblem = message => console.error(message) }) {
    this.#facilitator = facilitator;
    this.#report = createReport(onProblem);
    this.#extra = { paymentFlow: 'upfront', poc: true, settlement: 'account-block', zenonChain: { ...chainProfile } };
  }

  getExtra() { return structuredClone(this.#extra); }

  getSigners() { return []; }

  async verify(paymentPayload, requirements) {
    const payload = withoutExtensions(paymentPayload);
    const { isValid, payer, invalidReason } = isCopyable(payload)
      ? { isValid: false, invalidReason: 'malformed_payment_without_salt' }
      : await this.#facilitator.verify(payload, requirements, challengeOf(payload, requirements), { acceptsSent: true });
    if (isValid) return { isValid, payer };
    this.#report(invalidReason);
    return { isValid, invalidReason: nameOf(invalidReason, 'unexpected_verify_error'), invalidMessage: invalidReason };
  }

  async settle(paymentPayload, requirements) {
    const payload = withoutExtensions(paymentPayload), { network } = requirements;
    const failed = (errorReason, errorMessage, transaction = '') => (
      { success: false, transaction, network, errorReason, errorMessage }
    );
    if (isCopyable(payload)) return failed('invalid_payload', 'malformed_payment_without_salt');
    const settlement = await this.#facilitator.settle(
      payload, requirements, challengeOf(payload, requirements), { requireUnpublished: true },
    );
    const { success, payer, transaction, errorReason, state } = settlement;
    const used = () => failed('duplicate_settlement', 'the payment was already used', transaction);
    if (success) {
      try {
        const { deliveryClaimed } = await this.#facilitator.markDeliveryPending(
          settlement, requirements, payload.payload.salt,
        );
        return deliveryClaimed ? { success, payer, transaction, network } : used();
      } catch (error) {
        this.#report(error.code);
        // The payment is still good.
        return failed('unexpected_settle_error', 'journal_unavailable', transaction);
      }
    }
    // This outcome means that the journal already has a claim for the payment.
    if (errorReason === 'delivery_outcome_unknown') return used();
    this.#report(errorReason);
    if (SENT.includes(state)) return failed('settlement_pending', errorReason, transaction);
    return failed(nameOf(errorReason, 'unexpected_settle_error'), errorReason);
  }
}
