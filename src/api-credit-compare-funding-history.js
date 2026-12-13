import { Buffer, isUtf8 } from 'node:buffer';
import { canonicalJson } from './canonical.js';
import { captureApiCreditFundingInspectionOutput } from './api-credit-funding-inspection-owner.js';
import { captureApiCreditOriginalGrantQueryOutput } from './api-credit-original-grant-query-owner.js';
import { decodeApiCreditStoredGrantQueryProfile, releaseApiCreditStoredGrantQueryProfile } from './api-credit-stored-grant-query-profile.js';
import { captureApiCreditPurchaseExpectation } from './api-credit-purchase-expectation.js';
import { captureApiCreditOriginalGrantPayment } from './api-credit-original-grant-query-profile.js';

const MAX_BYTES = 32768 + 1 + 65536 + 8192;
const FAILURE = 'FUNDING_HISTORY_COMPARISON_UNAVAILABLE';
function refuse() { throw new TypeError(FAILURE); }

// Both output owners require immutable DATA. Compare their closed projections
// byte for byte so parsing cannot silently discard duplicates or extra fields.
function freeze(value, depth = 0) {
  if (depth > 12) refuse();
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child, depth + 1);
    Object.freeze(value);
  }
  return value;
}
function receipt(line, limit, capture) {
  if (Buffer.byteLength(line) + 1 > limit) refuse();
  const result = capture(freeze(JSON.parse(line)));
  if (canonicalJson(result) !== line) refuse();
  return result;
}

function compare(profile, payer, grant) {
  // The V3 decoder binds the retained checkpoint and purchase to the account
  // and independent pins. No file or proof is opened by this offline comparison.
  const selected = decodeApiCreditStoredGrantQueryProfile(profile);
  try {
    if (selected.originalGrantQueryVersion !== 3
        || payer.fundingResourceUrl !== selected.fundingResourceUrl || payer.paymentHash !== selected.paymentHash
        || grant.fundingResourceUrl !== selected.fundingResourceUrl || grant.paymentHash !== selected.paymentHash
        || grant.checkpointDigest !== selected.checkpointDigest || grant.requestId !== selected.requestId
        || grant.queryDigest !== selected.queryDigest) refuse();

    const { originalPayment, purchaseExpectationJson } = JSON.parse(profile);
    if (payer.recordPresent && payer.serializedCheckpoint !== originalPayment.serializedCheckpoint) refuse();
    const payment = captureApiCreditOriginalGrantPayment(freeze(originalPayment), grant.history.originalFunding);
    const terms = captureApiCreditPurchaseExpectation(purchaseExpectationJson, payment.paymentRequirements, payment.resourceUrl);

    // The grant output owner recomputes the query digest over the complete
    // original funding identity. Balances and expiry are outside that digest.
    const { originalFunding, record, status } = grant.history;
    for (const field of ['offerId', 'offerVersion', 'holderId', 'capabilityCommitment']) {
      if (originalFunding[field] !== terms[field]) refuse();
    }
    if (originalFunding.grantFundingCommitment !== terms.fundingCommitment
        || record && (record.totalUnits !== terms.totalUnits || record.expiresAt !== terms.expiresAt)) refuse();

    return Object.freeze({
      fundingHistoryComparisonVersion: 1, historicalObservation: true,
      localStatus: payer.localStatus, revision: payer.revision, ambiguityLatched: payer.ambiguityLatched,
      payerCheckpoint: payer.recordPresent ? 'MATCHED' : 'ABSENT',
      grantHistory: status, recordedGrant: record === null ? null : Object.freeze({
        storedLifecycle: record.storedLifecycle, expiresAt: record.expiresAt, totalUnits: record.totalUnits,
        availableUnits: record.availableUnits, heldUnits: record.heldUnits, consumedUnits: record.consumedUnits,
      }),
      deliveryLiability: 'NOT_QUERIED', fundingAcknowledgement: 'NOT_ESTABLISHED',
      serviceDelivery: 'NOT_ESTABLISHED', grantAuthority: 'NOT_REVALIDATED',
      reconciliationRequired: true, spendingReservation: 'UNCHANGED', authority: 'NONE',
      mayStartPayment: false, maySignPayment: false, maySubmitFunding: false,
      mayDispatchService: false, mayActivateGrant: false, mayStartCompensation: false,
    });
  } finally {
    releaseApiCreditStoredGrantQueryProfile(selected);
  }
}

/** Exactly three canonical LF-terminated frames. No owner, clock or transport. */
export function compareApiCreditFundingHistory(text) {
  try {
    if (arguments.length !== 1 || typeof text !== 'string' || Buffer.byteLength(text) > MAX_BYTES) refuse();
    const frames = text.split('\n');
    if (frames.length !== 4 || frames[3] !== '') refuse();
    const payer = receipt(frames[1], 65536, captureApiCreditFundingInspectionOutput);
    const grant = receipt(frames[2], 8192, captureApiCreditOriginalGrantQueryOutput);
    return compare(frames[0], payer, grant);
  } catch {
    refuse();
  }
}

if (import.meta.main) {
  try {
    if (process.argv.length !== 2 || process.stdin.isTTY) refuse();
    const input = Buffer.alloc(MAX_BYTES);
    let length = 0;
    for await (const chunk of process.stdin) {
      if (length + chunk.length > MAX_BYTES) refuse();
      length += chunk.copy(input, length);
    }
    const data = input.subarray(0, length);
    if (!isUtf8(data)) refuse();
    const summary = compareApiCreditFundingHistory(data.toString('utf8'));
    process.stdout.write(canonicalJson(summary) + '\n');
  } catch {
    process.exitCode = 1;
    process.stderr.write(FAILURE + '\n');
  }
}
