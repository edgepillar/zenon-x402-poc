import { sha256Hex } from './canonical.js';
import { explainFailure } from './explain-failure.js';
import { plainText } from './plain-text.js';
import { WENT_BACK } from './refunds.js';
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

// A node can still refuse a block that passed every check, because it checks the Plasma for the momentum
// that the block names. These are its words when the block will never be good, with their reason.
const NEVER_GOOD = [
  [/^not enough (?:Total)?plasma/i, 'insufficient_plasma'],
  [/^insufficient balance/, 'insufficient_payer_balance'],
  [/^account-block momentum-acknowledged/, 'stale_momentum_acknowledgement'],
];
// Another block of the account was faster. The next check sees it.
const TOO_LATE = /^account-block prev|tie-break|ratio is smaller|block price/;

// These only mean that a payment needs more time.
const WAITING = ['momentum_inclusion_timeout', 'momentum_confirmation_threshold_pending', 'submission_outcome_unknown'];
const QUIET_MS = 10 * 60_000;
// After these, a settlement has waited for as long as the offer allows. The official servers for JavaScript, Python and
// Go then ask once more at once, and would make the buyer wait for the same time again. Proxies give up before that. A
// buyer waits a few seconds before the next try.
const WAITED = ['momentum_inclusion_timeout', 'momentum_confirmation_threshold_pending'];
const AT_ONCE_MS = 1_000;

/** The problem that a seller has to know, or null. No buyer can solve it. */
function problemOf(reason, refusal) {
  if (refusal !== undefined) return TOO_LATE.test(refusal) ? null : `the Zenon node does not send it: ${plainText(refusal)}`;
  if (WAITING.includes(reason) || nameOf(reason, null) !== null) return null;
  return explainFailure({ code: reason }) ?? reason;
}

/**
 * Tells the seller about a problem with the disk, with the node, or after a reset of the testnet.
 * Otherwise all payments would fail without a word. Each problem gets one line in ten minutes.
 */
function createReport(onProblem) {
  const last = new Map();
  return (reason, refusal) => {
    const problem = problemOf(reason, refusal);
    if (problem === null || performance.now() - (last.get(problem) ?? -Infinity) < QUIET_MS) return;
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
  #wentBack;
  // The answers to the settlements that have just waited, with the time at which they ended.
  #waited = new Map();

  scheme = 'exact';
  caipFamily = 'zenon:*';

  /** `wentBack(transaction)` tells whether the shop has sent a payment back, or is about to. */
  constructor({ facilitator, chainProfile, onProblem = message => console.error(message), wentBack = () => false }) {
    this.#facilitator = facilitator;
    this.#wentBack = wentBack;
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

  /** The first question right after a settlement that has waited gets the same answer. The next one waits again. */
  async settle(paymentPayload, requirements) {
    const now = performance.now(), key = sha256Hex(JSON.stringify([paymentPayload.payload, requirements]));
    for (const [key, { at }] of this.#waited) if (now - at >= AT_ONCE_MS) this.#waited.delete(key);
    const last = this.#waited.get(key);
    if (last !== undefined) {
      this.#waited.delete(key);
      return { ...last.answer };
    }
    const answer = await this.#settle(paymentPayload, requirements);
    if (answer.errorReason === 'settlement_pending' && WAITED.includes(answer.errorMessage)) {
      this.#waited.set(key, { answer: { ...answer }, at: performance.now() });
    }
    return answer;
  }

  async #settle(paymentPayload, requirements) {
    const payload = withoutExtensions(paymentPayload), { network } = requirements;
    const failed = (errorReason, errorMessage, transaction = '') => (
      { success: false, transaction, network, errorReason, errorMessage }
    );
    if (isCopyable(payload)) return failed('invalid_payload', 'malformed_payment_without_salt');
    const settlement = await this.#facilitator.settle(
      payload, requirements, challengeOf(payload, requirements), { requireUnpublished: true },
    );
    const { success, payer, transaction, errorReason, state, refusal } = settlement;
    const used = () => failed('duplicate_settlement', this.#wentBack(transaction) ? WENT_BACK : 'the payment was already used', transaction);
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
    const neverGood = NEVER_GOOD.find(([words]) => words.test(refusal ?? ''))?.[1];
    if (neverGood !== undefined) return failed(nameOf(neverGood), neverGood);
    this.#report(errorReason, refusal);
    if (SENT.includes(state)) return failed('settlement_pending', errorReason, transaction);
    return failed(nameOf(errorReason, 'unexpected_settle_error'), errorReason);
  }
}
