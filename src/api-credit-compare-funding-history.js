import { matchesServiceCreditGrantDescription } from './service-credit-model.js';
import { Buffer, isUtf8 } from 'node:buffer';
import { canonicalJson } from './canonical.js';
import { captureApiCreditFundingInspectionOutput } from './api-credit-funding-inspection-owner.js';
import { captureApiCreditOriginalGrantQueryOutput } from './api-credit-original-grant-query-owner.js';
import { decodeApiCreditStoredGrantQueryProfile, releaseApiCreditStoredGrantQueryProfile } from './api-credit-stored-grant-query-profile.js';
import { captureApiCreditPurchaseExpectation } from './api-credit-purchase-expectation.js';
import { captureApiCreditOriginalGrantPayment } from './api-credit-original-grant-query-profile.js';
import { captureApiCreditRecordedResultInspectionOutput } from './api-credit-recorded-result-inspection.js';
import { RECORDED_HISTORY_LINE_BYTES } from './api-credit-recovery-inspection-profile.js';
import { snapshotOriginalServiceRequestCustodyKey } from './service-credit-original-request-custody-contract.js';
import { ISSUED_RECEIPT_COST_POLICY } from './service-credit-execution-receipt.js';

const MAX_REQUESTS = 100;
const SELECTION_BYTES = 32768;
const RESULT_BYTES = 4096 + 1;
const MAX_BYTES = 32768 + 1 + 65536 + 8192;
const SERVICE_MAX_BYTES = MAX_BYTES + SELECTION_BYTES + MAX_REQUESTS * RESULT_BYTES;
const FAILURE = 'FUNDING_HISTORY_COMPARISON_UNAVAILABLE';
function refuse() { throw new TypeError(FAILURE); }

// The output owners require immutable DATA. Compare their closed projections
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

// Keep the input list independent of the inspected outputs. Position is
// meaningful even when a client did not retain a response for that request.
function captureSelection(value) {
  const { serviceHistoryVersion, grantId, requests } = value;
  if (serviceHistoryVersion !== 1 || !Array.isArray(requests)
      || requests.length < 1 || requests.length > MAX_REQUESTS) refuse();
  const seen = new Set();
  return { serviceHistoryVersion, grantId, requests: requests.map(({ requestId, resultCode }) => {
    snapshotOriginalServiceRequestCustodyKey({ grantId, requestId });
    if (seen.has(requestId)) refuse();
    seen.add(requestId);
    // The cache owner applies this same identifier contract to result codes.
    if (resultCode !== null) snapshotOriginalServiceRequestCustodyKey({ grantId, requestId: resultCode });
    return { requestId, resultCode };
  }) };
}

// Only release the backend vocabulary of the original recovery client. A
// missing local original skips that read entirely, represented by null.
const BACKEND_STATUSES = new Set([null, 'CACHED_SUCCESS', 'NOT_RECORDED', 'RECONCILIATION_REQUIRED',
  'OUTCOME_UNKNOWN', 'NOT_INVOKED', 'ORIGINAL_BINDING_MISMATCH', 'REQUEST_ID_CONFLICT',
  'CLOSED', 'UNAVAILABLE', 'UNAUTHORIZED', 'NOT_FOUND', 'METHOD_NOT_ALLOWED', 'BAD_REQUEST']);

function compareServices(lines, terms, record) {
  const { grantId, requests } = receipt(lines[0], SELECTION_BYTES, captureSelection);
  if (!record || record.grantId !== grantId) refuse();
  // A batch replaces all individual result lines. Keep the independent
  // request selection and compare the complete canonical array before use.
  const batch = lines.length === 2 && lines[1].startsWith('[')
    ? receipt(lines[1], RECORDED_HISTORY_LINE_BYTES + 1, rows => {
      if (!Array.isArray(rows) || rows.length !== requests.length) refuse();
      return rows.map(row => captureApiCreditRecordedResultInspectionOutput(row));
    }) : null;
  if (!batch && lines.length !== requests.length + 1) refuse();
  const unitReceipts = terms.costPolicyId === ISSUED_RECEIPT_COST_POLICY;
  const codes = new Set();
  let localResponses = 0, cacheOnly = 0;
  const observations = requests.map(({ requestId, resultCode }, index) => {
    const result = batch ? batch[index] : receipt(lines[index + 1], RESULT_BYTES, captureApiCreditRecordedResultInspectionOutput);
    if (batch && (result.backendStatus === 'CLOSED' || result.backendStatus === 'UNAVAILABLE')) refuse();
    if (result.grantId !== grantId || result.requestId !== requestId || !BACKEND_STATUSES.has(result.backendStatus)) refuse();
    const cached = result.cachedResult?.resultCode ?? null;
    if (resultCode !== null && cached !== null && resultCode !== cached) refuse();
    const code = resultCode ?? cached;
    if (unitReceipts && code !== null) {
      if (!/^sha256:[0-9a-f]{64}$/.test(code) || codes.has(code)) refuse();
      codes.add(code);
    }
    if (result.source === 'LOCAL_RESPONSE_AND_BACKEND_CACHE') localResponses++;
    if (result.source === 'BACKEND_CACHE') cacheOnly++;
    return Object.freeze({
      position: index + 1, status: result.status, source: result.source, backendStatus: result.backendStatus,
      localReconciliationRequired: result.localReconciliationRequired,
      receiptMatch: resultCode === null ? 'NOT_SUPPLIED' : cached === null ? 'NOT_CONFIRMED' : 'MATCHED',
    });
  });
  // The grant is an aggregate at a separate point in time. It cannot tell
  // which request used a unit, or whether the supplied selection is complete.
  const cachedSuccesses = localResponses + cacheOnly;
  let consumptionComparison = 'NOT_COMPARABLE';
  if (unitReceipts) {
    consumptionComparison = record.consumedUnits === cachedSuccesses ? 'EQUAL_COUNTS'
      : record.consumedUnits > cachedSuccesses ? 'MORE_CONSUMED_UNITS' : 'MORE_CACHED_SUCCESSES';
  }
  return Object.freeze({
    serviceHistoryVersion: 1, selectedRequests: requests.length, cachedSuccesses,
    localResponses, cacheOnly, noResult: requests.length - cachedSuccesses, consumptionComparison,
    snapshotAtomicAcrossStores: false, observations: Object.freeze(observations),
  });
}

function compare(profile, payer, grant, services) {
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
        || record && !matchesServiceCreditGrantDescription(record, terms)) refuse();

    return Object.freeze({
      ...(services && { serviceHistory: compareServices(services, terms, record) }),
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

function compareFrames(text, withServices) {
  try {
    if (typeof text !== 'string' || Buffer.byteLength(text) > (withServices ? SERVICE_MAX_BYTES : MAX_BYTES)) refuse();
    const maxFrames = withServices ? 4 + MAX_REQUESTS : 3;
    // Allow the trailing empty segment and one more to detect overflow.
    const frames = text.split('\n', maxFrames + 2);
    if (frames.pop() !== '' || frames.length > maxFrames || frames.length < (withServices ? 5 : 3)) refuse();
    if (Buffer.byteLength(frames[0]) > 32768) refuse();
    const payer = receipt(frames[1], 65536, captureApiCreditFundingInspectionOutput);
    const grant = receipt(frames[2], 8192, captureApiCreditOriginalGrantQueryOutput);
    return compare(frames[0], payer, grant, withServices ? frames.slice(3) : null);
  } catch {
    refuse();
  }
}

/** Exactly three canonical LF-terminated frames. No owner, clock or transport. */
export function compareApiCreditFundingHistory(text) {
  if (arguments.length !== 1) refuse();
  return compareFrames(text, false);
}

/** The funding frames followed by a selection and one inspection per request. */
export function compareApiCreditServiceHistory(text) {
  if (arguments.length !== 1) refuse();
  return compareFrames(text, true);
}

if (import.meta.main) {
  try {
    const withServices = process.argv.length === 3 && process.argv[2] === '--service-history';
    if ((!withServices && process.argv.length !== 2) || process.stdin.isTTY) refuse();
    const input = Buffer.alloc(withServices ? SERVICE_MAX_BYTES : MAX_BYTES);
    let length = 0;
    for await (const chunk of process.stdin) {
      if (length + chunk.length > input.length) refuse();
      length += chunk.copy(input, length);
    }
    const data = input.subarray(0, length);
    if (!isUtf8(data)) refuse();
    const summary = compareFrames(data.toString('utf8'), withServices);
    process.stdout.write(canonicalJson(summary) + '\n');
  } catch {
    process.exitCode = 1;
    process.stderr.write(FAILURE + '\n');
  }
}
