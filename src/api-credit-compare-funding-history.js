import { matchesServiceCreditGrantDescription } from './service-credit-model.js';
import { Buffer, isUtf8 } from 'node:buffer';
import { canonicalJson, sha256Hex } from './canonical.js';
import { decodeIssuedProviderControlCommand } from './issued-provider-operator-control.js';
import { captureIssuedExpiredFundingResult } from './issued-expired-funding-receipt.js';
import { deriveZenonFundingSourceSettlementId } from './service-credit-zenon-funding-evidence.js';
import { captureServiceCreditOriginalFundingGrantQuery, captureServiceCreditOriginalFundingGrantResult } from './service-credit-original-funding-grant.js';
import { captureApiCreditFundingInspectionOutput, captureApiCreditQuarantinedRequestOutput,
  captureApiCreditQuarantinedHistoryOutput } from './api-credit-funding-inspection-owner.js';
import { captureApiCreditOriginalGrantQueryOutput } from './api-credit-original-grant-query-owner.js';
import { decodeApiCreditStoredGrantQueryProfile, releaseApiCreditStoredGrantQueryProfile } from './api-credit-stored-grant-query-profile.js';
import { captureApiCreditPurchaseExpectation } from './api-credit-purchase-expectation.js';
import { captureApiCreditOriginalGrantPayment } from './api-credit-original-grant-query-profile.js';
import { captureApiCreditRecordedResultInspectionOutput, captureApiCreditQuarantinedResultOutput } from './api-credit-recorded-result-inspection.js';
import { quarantinedHistorySelection } from './api-credit-quarantined-history.js';
import { RECORDED_HISTORY_LINE_BYTES } from './api-credit-recovery-inspection-profile.js';
import { prepareApiCreditCleanServiceRecoveryInputs } from './api-credit-prepare-service-recovery.js';
import { captureBuyerApiCreditCommandLimits } from './buyer-original-funding-command.js';
import { snapshotOriginalServiceRequestCustodyKey } from './service-credit-original-request-custody-contract.js';
import { ISSUED_RECEIPT_COST_POLICY } from './service-credit-execution-receipt.js';

const MAX_REQUESTS = 100;
const SELECTION_BYTES = 32768;
const RESULT_BYTES = 4096 + 1;
const GRANT_BYTES = 8192;
const OUTCOME_PIN_BYTES = 128;
const MAX_BYTES = 32768 + 1 + 65536 + GRANT_BYTES;
const SERVICE_MAX_BYTES = MAX_BYTES + SELECTION_BYTES + MAX_REQUESTS * RESULT_BYTES;
const CONTROL_BYTES = 512;
const FUNDING = { bytes: MAX_BYTES, min: 3, max: 3 };
const PROVIDER = { bytes: MAX_BYTES + CONTROL_BYTES, min: 4, max: 4 };
const EXPIRY = { bytes: MAX_BYTES + OUTCOME_PIN_BYTES + CONTROL_BYTES, min: 5, max: 5 };
const SERVICE = { bytes: SERVICE_MAX_BYTES, min: 5, max: 4 + MAX_REQUESTS };
const ISSUED = { bytes: MAX_BYTES + SELECTION_BYTES + RECORDED_HISTORY_LINE_BYTES + 1 + 2 * CONTROL_BYTES,
  min: 7, max: 7 };
const QUARANTINED = { bytes: MAX_BYTES + SELECTION_BYTES + RESULT_BYTES + 2 * CONTROL_BYTES, min: 7, max: 7 };
// The V1 local read replaces the HTTP grant output with a command and reply.
// Select its format explicitly. Never infer a fallback from a failed query.
const PROVIDER_ISSUED = { bytes: ISSUED.bytes + CONTROL_BYTES, min: 8, max: 8 };
const PROVIDER_QUARANTINED = { bytes: QUARANTINED.bytes + CONTROL_BYTES, min: 8, max: 8 };
// Replace the detached selection with a first-request profile, both wire
// streams and the exact recorded-history input used by the stopped reader.
const { maxInputBytes, maxOutputBytes } = captureBuyerApiCreditCommandLimits();
const SERVICE_FRAMES = MAX_REQUESTS + 1;
const CLEAN_LINES = PROVIDER_ISSUED.min - 1 + 2 + 2 * SERVICE_FRAMES;
const CLEAN = {
  bytes: PROVIDER_ISSUED.bytes - SELECTION_BYTES + 65536 + 1 + maxInputBytes + maxOutputBytes
    + RECORDED_HISTORY_LINE_BYTES + 1,
  min: CLEAN_LINES, max: CLEAN_LINES,
};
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

// The measured FRESH provider hashes only actual callback results.
function compareProviderClose([command, reply], codes) {
  const { id, operation } = decodeIssuedProviderControlCommand(command, 'FRESH', CONTROL_BYTES - 1);
  if (operation !== 'CLOSE_RECEIPTS' || Buffer.byteLength(reply) + 1 > CONTROL_BYTES) refuse();
  const executionCalls = codes.length;
  const receiptCodesDigest = sha256Hex(codes);
  const result = { status: 'CLOSED', executionCalls, receiptCodesDigest };
  if (reply !== canonicalJson({ version: 1, id, operation, outcome: 'RETURNED', result })) refuse();
  return Object.freeze({ executionCalls, orderedReceipts: 'MATCHED', processExit: 'NOT_ESTABLISHED' });
}

function compareServices(lines, terms, record, close) {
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
  if (close && (!batch || !unitReceipts || record.heldUnits !== 0 || record.consumedUnits !== requests.length)) refuse();
  const codes = new Set();
  let localResponses = 0, cacheOnly = 0;
  const observations = requests.map(({ requestId, resultCode }, index) => {
    const result = batch ? batch[index] : receipt(lines[index + 1], RESULT_BYTES, captureApiCreditRecordedResultInspectionOutput);
    if (batch && (result.backendStatus === 'CLOSED' || result.backendStatus === 'UNAVAILABLE')) refuse();
    if (result.grantId !== grantId || result.requestId !== requestId) refuse();
    const cached = result.cachedResult?.resultCode ?? null;
    if (resultCode !== null && cached !== null && resultCode !== cached) refuse();
    if (close && (cached === null || (resultCode === null && index !== requests.length - 1))) refuse();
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
    ...(close && { providerClose: compareProviderClose(close, batch.map(row => row.cachedResult.resultCode)) }),
  });
}

// A held grant cannot supply a clean V1 batch. Match the earlier buyer
// replies and only the last provider cache entry to the measured close.
function compareQuarantined([selection, result, ...close], originalPayment, payer, terms, record) {
  if (!record || record.heldUnits !== 0 || terms.costPolicyId !== ISSUED_RECEIPT_COST_POLICY
      || Buffer.byteLength(selection) + 1 > SELECTION_BYTES) refuse();
  const last = receipt(result, RESULT_BYTES, captureApiCreditQuarantinedResultOutput);
  const { grantId, requests } = JSON.parse(selection);
  const batch = payer.apiCreditFundingInspectionVersion === 3;
  if (batch && requests.length !== payer.heldRequestCount) refuse();
  if (grantId !== record.grantId || last.grantId !== grantId
      || last.fundingRevision !== payer.revision || last.ambiguityLatched !== payer.ambiguityLatched
      || quarantinedHistorySelection(originalPayment, payer.selectionDigest, last.selectionDigest,
        grantId, requests, batch ? payer.heldHistoryDigest : null) !== selection) refuse();
  if (requests.length !== record.consumedUnits || requests.at(-1).requestId !== last.requestId) refuse();
  const codes = requests.slice(0, -1).map(row => row.resultCode);
  const finalCode = last.cachedResult.resultCode;
  if (!/^sha256:[0-9a-f]{64}$/.test(finalCode) || codes.includes(finalCode)) refuse();
  codes.push(finalCode);
  return Object.freeze({
    selectedRequests: requests.length, priorBuyerReplies: requests.length - 1,
    ...(batch && { payerHistory: 'MATCHED', payerResponsesMatched: requests.length - 1 }),
    finalReceiptSource: last.source, finalResponseObserved: false,
    custodyStatus: last.custodyStatus, quarantineScope: last.quarantineScope,
    snapshotAtomicAcrossStores: false, deliveryConfirmed: false,
    providerClose: compareProviderClose(close, codes),
  });
}

// A provider can retain a late-funding obligation without ever creating a
// grant. Compare its local read directly. No HTTP grant reply is implied.
function readOutcomePin(pin) {
  const { outcomeRecordDigest } = receipt(pin, OUTCOME_PIN_BYTES, ({ outcomeRecordDigest }) => {
    if (typeof outcomeRecordDigest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(outcomeRecordDigest)) refuse();
    return { outcomeRecordDigest };
  });
  return outcomeRecordDigest;
}

// The caller selects the outcome format before parsing the reply. An expiry
// envelope must never be reduced to its grant or retried as a V1 observation.
function readProviderGrant(command, reply, selected, outcomeRecordDigest) {
  const grantOnly = outcomeRecordDigest === null;
  const { id, operation } = decodeIssuedProviderControlCommand(command, 'RECORDED', CONTROL_BYTES - 1);
  if (operation !== 'READ_ORIGINAL_GRANT') refuse();
  const { result } = receipt(reply, GRANT_BYTES, ({ result }) => {
    const grantHistory = grantOnly ? result : result.grantHistory;
    // Bind all original identity fields to the buyer's independent V3 query.
    const { query, request } = captureServiceCreditOriginalFundingGrantQuery({
      queryVersion: 1, requestId: selected.requestId, originalFunding: grantHistory.originalFunding,
    });
    if (request.canonicalBodyDigest !== selected.queryDigest) refuse();
    const history = captureServiceCreditOriginalFundingGrantResult(grantHistory, query.originalFunding);
    const envelope = { version: 1, id, operation, outcome: 'RETURNED' };
    if (grantOnly) return { ...envelope, result: history };
    return { ...envelope, result: {
      originalFundingHistoryVersion: 1, grantHistory: history,
      expiredFundingHistory: {
        expiredFundingHistoryVersion: 1, recordDigest: outcomeRecordDigest, receipt: result.expiredFundingHistory.receipt,
        verification: 'STORED_HISTORY_NOT_REVALIDATED', authority: 'NONE', mayEnterSdk: false,
        mayStartFunding: false, mayReverifyFunding: false, mayActivateGrant: false,
        mayDispatchService: false, mayStartCompensation: false, physicalRelease: 'NOT_ESTABLISHED',
      },
      historicalObservation: true, verification: 'STORED_HISTORY_NOT_REVALIDATED', authority: 'NONE',
      mayStartPayment: false, maySignPayment: false, mayActivateGrant: false,
      mayDispatchService: false, mayStartCompensation: false,
    } };
  });
  return grantOnly ? { history: result } : { history: result.grantHistory, expiry: result.expiredFundingHistory.receipt };
}

function expirySummary(value, payment, terms, purchaseExpectationJson) {
  const retained = captureIssuedExpiredFundingResult(value, {
    transactionHash: payment.paymentHash, fundingCommitment: terms.fundingCommitment, expiresAt: terms.expiresAt,
  });
  const { authorityProfile } = JSON.parse(purchaseExpectationJson);
  if (retained.sourceSettlementId !== deriveZenonFundingSourceSettlementId(authorityProfile, payment.identity.transactionId)) refuse();
  return Object.freeze({
    status: retained.status, expiresAt: retained.expiresAt, eligibilityObservedAt: retained.eligibilityObservedAt,
    verification: 'STORED_HISTORY_NOT_REVALIDATED', compensation: retained.compensation,
    processExit: 'NOT_ESTABLISHED', physicalRelease: 'NOT_ESTABLISHED',
  });
}

function captureHeldPayer(value) {
  return value?.apiCreditFundingInspectionVersion === 3
    ? captureApiCreditQuarantinedHistoryOutput(value) : captureApiCreditQuarantinedRequestOutput(value);
}

function compare(frames, format) {
  const [profile, payerLine] = frames;
  if (Buffer.byteLength(profile) > 32768) refuse();
  const held = format === QUARANTINED || format === PROVIDER_QUARANTINED;
  const issued = format === ISSUED || format === PROVIDER_ISSUED;
  const providerRead = format === PROVIDER || format === PROVIDER_ISSUED || format === PROVIDER_QUARANTINED;
  const payer = receipt(payerLine, 65536, held ? captureHeldPayer : captureApiCreditFundingInspectionOutput);
  // The V3 decoder binds the retained checkpoint and purchase to the account
  // and independent pins. No file or proof is opened by this offline comparison.
  const selected = decodeApiCreditStoredGrantQueryProfile(profile);
  try {
    const close = issued ? frames.slice(-2) : null;
    const services = issued ? frames.slice(-4, -2) : format === SERVICE ? frames.slice(3) : null;
    if (issued && (!payer.recordPresent || payer.localStatus !== 'BOUND')) refuse();
    if (selected.originalGrantQueryVersion !== 3) refuse();
    // V2 redacts payment fields. Its selection digest is checked against
    // both the original payment and the unanswered request below.
    if (!held && (payer.fundingResourceUrl !== selected.fundingResourceUrl || payer.paymentHash !== selected.paymentHash)) refuse();
    let grant;
    if (providerRead) {
      grant = readProviderGrant(frames[2], frames[3], selected, null);
    } else if (format === EXPIRY) {
      grant = readProviderGrant(frames[3], frames[4], selected, readOutcomePin(frames[2]));
    } else {
      grant = receipt(frames[2], GRANT_BYTES, captureApiCreditOriginalGrantQueryOutput);
      if (grant.fundingResourceUrl !== selected.fundingResourceUrl || grant.paymentHash !== selected.paymentHash
          || grant.checkpointDigest !== selected.checkpointDigest || grant.requestId !== selected.requestId
          || grant.queryDigest !== selected.queryDigest) refuse();
    }

    const { originalPayment, purchaseExpectationJson } = JSON.parse(profile);
    if (payer.recordPresent && payer.serializedCheckpoint !== originalPayment.serializedCheckpoint) refuse();
    const payment = captureApiCreditOriginalGrantPayment(freeze(originalPayment), grant.history.originalFunding);
    const terms = captureApiCreditPurchaseExpectation(purchaseExpectationJson, payment.paymentRequirements, payment.resourceUrl);

    // All paths bind the complete original funding identity to the query
    // digest. The purchase must separately bind grant terms and expiry.
    const { originalFunding, record, status } = grant.history;
    for (const field of ['offerId', 'offerVersion', 'holderId', 'capabilityCommitment']) {
      if (originalFunding[field] !== terms[field]) refuse();
    }
    if (originalFunding.grantFundingCommitment !== terms.fundingCommitment
        || record && !matchesServiceCreditGrantDescription(record, terms)) refuse();

    return Object.freeze({
      ...(services && { serviceHistory: compareServices(services, terms, record, close) }),
      ...(held && { quarantinedServiceHistory: compareQuarantined(frames.slice(-4), originalPayment, payer, terms, record) }),
      fundingHistoryComparisonVersion: 1, historicalObservation: true,
      localStatus: payer.localStatus, revision: payer.revision, ambiguityLatched: payer.ambiguityLatched,
      payerCheckpoint: held ? 'SELECTION_DIGEST_MATCHED' : payer.recordPresent ? 'MATCHED' : 'ABSENT',
      grantHistory: status, recordedGrant: record === null ? null : Object.freeze({
        storedLifecycle: record.storedLifecycle, expiresAt: record.expiresAt, totalUnits: record.totalUnits,
        availableUnits: record.availableUnits, heldUnits: record.heldUnits, consumedUnits: record.consumedUnits,
      }),
      ...(providerRead && { providerRead: Object.freeze({
        operation: 'READ_ORIGINAL_GRANT', outcomeRecordDigest: 'NOT_REPORTED',
        processExit: 'NOT_ESTABLISHED', physicalRelease: 'NOT_ESTABLISHED',
      }) }),
      ...(format === EXPIRY && { expiredFunding: expirySummary(grant.expiry, payment, terms, purchaseExpectationJson) }),
      deliveryLiability: format === EXPIRY ? 'RECONCILIATION_REQUIRED' : 'NOT_QUERIED',
      fundingAcknowledgement: 'NOT_ESTABLISHED',
      serviceDelivery: 'NOT_ESTABLISHED', grantAuthority: 'NOT_REVALIDATED',
      reconciliationRequired: true, spendingReservation: 'UNCHANGED', authority: 'NONE',
      mayStartPayment: false, maySignPayment: false, maySubmitFunding: false,
      mayDispatchService: false, mayActivateGrant: false, mayStartCompensation: false,
    });
  } finally {
    releaseApiCreditStoredGrantQueryProfile(selected);
  }
}

function compareClean(frames) {
  const firstCommand = 5, firstReply = firstCommand + SERVICE_FRAMES;
  const history = firstReply + SERVICE_FRAMES;
  const pair = prepareApiCreditCleanServiceRecoveryInputs(frames[4],
    frames.slice(firstCommand, firstReply).join('\n') + '\n',
    frames.slice(firstReply, history).join('\n') + '\n');
  if (pair.recordedHistoryText !== frames[history]) refuse();
  // Only the original buyer transcript can select request IDs and codes.
  // The normal eight-frame comparison validates the grant, batch and close.
  const report = compare([...frames.slice(0, 4), pair.serviceSelectionText, ...frames.slice(history + 1)], PROVIDER_ISSUED);
  const payment = JSON.parse(frames[0]).originalPayment;
  const recovery = JSON.parse(frames[4]).selection;
  // Clean V6 funding moves through preparation, the attempt fence and BOUND.
  // Every subsequent dispatch leaves an intent even with a local response.
  if (canonicalJson(payment) !== canonicalJson(recovery.originalPayment)
      || report.revision !== 3 || report.ambiguityLatched
      || report.serviceHistory.localResponses !== MAX_REQUESTS
      || report.serviceHistory.observations.some(row => !row.localReconciliationRequired)) refuse();
  return Object.freeze({ ...report, cleanServiceTranscript: Object.freeze({
    originalReplies: MAX_REQUESTS, exactReplayPosition: 1, replayDispatchRequested: false,
    recordedHistoryInput: 'MATCHED', G1Acceptance: 'NOT_ESTABLISHED',
  }) });
}

function compareFrames(text, format) {
  try {
    if (typeof text !== 'string' || text.length > format.bytes || Buffer.byteLength(text) > format.bytes) refuse();
    // Allow the trailing empty segment and one more to detect overflow.
    const frames = text.split('\n', format.max + 2);
    if (frames.pop() !== '' || frames.length > format.max || frames.length < format.min) refuse();
    return format === CLEAN ? compareClean(frames) : compare(frames, format);
  } catch {
    refuse();
  }
}

/** Exactly three canonical LF-terminated frames. No owner, clock or transport. */
export function compareApiCreditFundingHistory(text) {
  if (arguments.length !== 1) refuse();
  return compareFrames(text, FUNDING);
}

/** V1 grant-only provider command and reply, without an HTTP query result. */
export function compareApiCreditProviderGrantHistory(text) {
  if (arguments.length !== 1 || new.target) refuse();
  return compareFrames(text, PROVIDER);
}

/** One buyer profile and payer observation, then a pinned provider read. */
export function compareApiCreditExpiredFundingHistory(text) {
  if (arguments.length !== 1 || new.target) refuse();
  return compareFrames(text, EXPIRY);
}

/** The funding frames followed by a selection and one inspection per request. */
export function compareApiCreditServiceHistory(text) {
  if (arguments.length !== 1) refuse();
  return compareFrames(text, SERVICE);
}

/** One serial grant, one stopped batch and the original measured close pair.
 * No session reference, signature, store access or dispatch authority. */
export function compareApiCreditIssuedHistory(text) {
  if (arguments.length !== 1 || new.target) refuse();
  return compareFrames(text, ISSUED);
}

/** One final missing response under a persistent grant hold. */
export function compareApiCreditQuarantinedIssuedHistory(text) {
  if (arguments.length !== 1 || new.target) refuse();
  return compareFrames(text, QUARANTINED);
}

/** V1 provider grant read followed by the stopped batch and original measured close. */
export function compareApiCreditProviderIssuedHistory(text) {
  if (arguments.length !== 1 || new.target) refuse();
  return compareFrames(text, PROVIDER_ISSUED);
}

/** Complete clean service exchange, including the first original's replay.
 * This compares private records and cannot establish execution provenance. */
export function compareApiCreditCleanProviderHistory(text) {
  if (arguments.length !== 1 || new.target) refuse();
  return compareFrames(text, CLEAN);
}

/** Keep the payer hold and final cache observation separate from a clean batch. */
export function compareApiCreditProviderQuarantinedIssuedHistory(text) {
  if (arguments.length !== 1 || new.target) refuse();
  return compareFrames(text, PROVIDER_QUARANTINED);
}

if (import.meta.main) {
  try {
    if (![2, 3].includes(process.argv.length) || process.stdin.isTTY) refuse();
    let format = FUNDING;
    if (process.argv.length === 3) {
      if (process.argv[2] === '--provider-grant-history') format = PROVIDER;
      else if (process.argv[2] === '--expiry-history') format = EXPIRY;
      else if (process.argv[2] === '--issued-history') format = ISSUED;
      else if (process.argv[2] === '--quarantined-issued-history') format = QUARANTINED;
      else if (process.argv[2] === '--provider-issued-history') format = PROVIDER_ISSUED;
      else if (process.argv[2] === '--provider-clean-history') format = CLEAN;
      else if (process.argv[2] === '--provider-quarantined-issued-history') format = PROVIDER_QUARANTINED;
      else if (process.argv[2] === '--service-history') format = SERVICE;
      else refuse();
    }
    const input = Buffer.alloc(format.bytes);
    let length = 0;
    for await (const chunk of process.stdin) {
      if (length + chunk.length > input.length) refuse();
      length += chunk.copy(input, length);
    }
    const data = input.subarray(0, length);
    if (!isUtf8(data)) refuse();
    const summary = compareFrames(data.toString('utf8'), format);
    process.stdout.write(canonicalJson(summary) + '\n');
  } catch {
    process.exitCode = 1;
    process.stderr.write(FAILURE + '\n');
  }
}
