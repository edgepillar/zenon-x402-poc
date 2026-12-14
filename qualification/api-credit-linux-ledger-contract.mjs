// Pure acceptance-only contracts. No SQLite, process, transport or credential.
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { types } from 'node:util';
import { canonicalJson } from '../src/canonical.js';
import { captureServiceCreditOriginalFundingGrantResult,
  createServiceCreditOriginalFundingGrantResult } from '../src/service-credit-original-funding-grant.js';
import { InMemoryServiceCreditModel } from '../src/service-credit-model.js';
import { deriveZenonFundingSourceSettlementId } from '../src/service-credit-zenon-funding-evidence.js';
import { hydrateServiceCreditExecutionContract } from '../src/service-credit-execution-contract.js';
import { captureApiCreditPurchaseExpectation } from '../src/api-credit-purchase-expectation.js';
import { captureApiCreditLinuxAcceptanceFixture } from './api-credit-linux-acceptance-contract.mjs';

const F = Object.freeze, STATES = new WeakMap();
// Empty V6 creation, funding writer and service writer after handoff.
// Inspection and exact replay must not acquire another writable owner.
const CLEAN_PAYER_EPOCH = 3;
const CLEAN_FUNDING_REVISION = 3; // PREPARED, ATTEMPT_FENCED, BOUND.
const FIELDS = ['runProfile', 'commands', 'runReplies', 'recoveryProfile', 'recoveryReply', 'ledgerProfile'];
const REQUEST_FIELDS = ['modelVersion', 'grantId', 'requestId', 'method', 'routeId', 'canonicalBodyDigest', 'selectedContentType', 'maxCostUnits'];
function fail(stage = 'INPUT') { const e = new TypeError('API_CREDIT_LINUX_LEDGER_ACCEPTANCE'); Object.defineProperty(e, 'stage', { value: stage }); throw e; }
function same(a, b) { if (canonicalJson(a) !== canonicalJson(b)) fail(); }
function digest(value) { return createHash('sha256').update(canonicalJson(value)).digest('hex'); }
function record(value, names) {
  if (value === null || typeof value !== 'object' || types.isProxy(value) || Object.getPrototypeOf(value) !== Object.prototype
      || Reflect.ownKeys(value).length !== names.length) fail();
  const out = {};
  for (const name of names) { const d = Object.getOwnPropertyDescriptor(value, name); if (!d?.enumerable || !Object.hasOwn(d, 'value')) fail(); out[name] = d.value; }
  return out;
}
function text(value, cap) {
  if (typeof value !== 'string' || Buffer.byteLength(value) > cap || Buffer.from(value).toString('utf8') !== value) fail(); return value;
}
function json(value, cap = 1048576, canonical = true) {
  const root = JSON.parse(text(value, cap)); let nodes = 0;
  function visit(v, depth) {
    if (++nodes > 65536 || depth > 24) fail();
    if (typeof v === 'number' && (!Number.isSafeInteger(v) || Object.is(v, -0))) fail();
    if (v !== null && typeof v === 'object') { Object.values(v).forEach(child => visit(child, depth + 1)); F(v); }
  }
  visit(root, 0); if (canonical && canonicalJson(root) !== value) fail(); return root;
}
function state(token) { if (token === null || typeof token !== 'object' || types.isProxy(token) || !STATES.has(token)) fail(); return STATES.get(token); }

/** Explicit V2 fixture: retain the complete existing 106-command preflight and
 * derive ledger expectations from the SAME independent purchase/originals.
 * expectedCostUnits is explicit; it cannot raise any request's signed ceiling. */
export function captureApiCreditLedgerAcceptanceSelection(input) {
  if (arguments.length !== 1) fail();
  let stage = 'SELECTION_INPUT';
  try {
    const c = record(input, FIELDS), base = {};
    for (const name of FIELDS.slice(0, -1)) base[name] = c[name];
    stage = 'SELECTION_BASE'; const prior = captureApiCreditLinuxAcceptanceFixture(base);
    stage = 'SELECTION_PROFILE';
    const profile = json(c.runProfile, 262144), recovery = json(c.recoveryProfile, 65536);
    const ledger = record(json(c.ledgerProfile, 65536), ['ledgerAcceptanceVersion', 'backendOptions', 'allowedRoot', 'expectedCostUnits']);
    if (ledger.ledgerAcceptanceVersion !== 1 || ledger.expectedCostUnits !== 1
        || ledger.allowedRoot !== recovery.payerOptions.allowedRoot || ledger.backendOptions.limits.maxRequests < 100) fail();
    same(ledger.backendOptions, recovery.backendOptions);
    stage = 'SELECTION_TRANSCRIPT';
    const commands = c.commands.trimEnd().split('\n').map(s => json(s, 262144));
    const replies = c.runReplies.trimEnd().split('\n').map(s => json(s, 262144));
    const query = json(commands[1].input.originalGrantQueryProfile, 65536);
    stage = 'SELECTION_PURCHASE';
    const purchase = captureApiCreditPurchaseExpectation(profile.purchaseExpectationJson, profile.paymentRequiredHeader,
      profile.configuration.storeOptions.resourceUrl);
    // Use the validated purchase and ready query, never the observed activation,
    // to identify this settlement. Keep derived fields out of the selection digest.
    const { authorityProfile, offer } = json(profile.purchaseExpectationJson, 16384);
    const sourceSettlementId = deriveZenonFundingSourceSettlementId(authorityProfile, query.originalFunding.transactionId);
    // The existing wire codec already validated every original's fixed field order.
    // Parse its fields without imposing the unrelated sorted-key snapshot encoding.
    stage = 'SELECTION_REQUESTS';
    const expected = F({ grantId: commands[3].input.selectedGrantId, originalFunding: query.originalFunding, purchase,
      requests: F(commands.slice(4, 104).map((c, i) => F({ request: json(c.input.originalRequestJson, 4096, false),
        resultCode: replies[i + 4].result.resultCode, expectedCostUnits: ledger.expectedCostUnits }))) });
    for (const r of expected.requests) if (r.request.maxCostUnits < ledger.expectedCostUnits) fail();
    const inputPins = F({ ...prior.inputPins, ledgerProfile: F({ bytes: Buffer.byteLength(c.ledgerProfile),
      sha256: createHash('sha256').update(c.ledgerProfile).digest('hex') }) });
    const summary = F({ ...prior, version: 2, inputPins, ledgerProbeProcesses: 2, payerHistoryConnectionsPerProbe: 1, selectionDigest: digest(expected),
      persistedLedgerAcceptance: 'NOT_EXECUTED', authority: 'NONE' });
    const token = F({ ledgerAcceptanceVersion: 1, summary });
    const payer = recovery.payerOptions;
    STATES.set(token, { expected, offer, authorityProfile, sourceSettlementId,
      readEntered: false, providerObserved: false, payerReadEntered: false,
      options: F({ ...ledger.backendOptions.limits, databasePath: ledger.backendOptions.databasePath, allowedRoot: ledger.allowedRoot }),
      payer: F({ databasePath: payer.databasePath, allowedRoot: payer.allowedRoot, resourceUrl: payer.fundingResourceUrl,
        custodyPolicy: payer.custodyPolicy }),
      originalRequests: F(commands.slice(4, 104).map(c => c.input.originalRequestJson)),
      fundingCheckpointSha256: createHash('sha256').update(commands[3].input.originalPayment.serializedCheckpoint).digest('hex'),
    });
    return token;
  } catch { fail(stage); }
}
export function apiCreditLedgerProbeOptions(token) {
  if (arguments.length !== 1) fail(); return state(token).options;
}

function captureExecutionExpectation(value) {
  const selected = record(value, ['generationId', 'selectedDurationMs']);
  if (typeof selected.generationId !== 'string' || !/^sha256:[0-9a-f]{64}$/u.test(selected.generationId)
      || !Number.isSafeInteger(selected.selectedDurationMs) || selected.selectedDurationMs < 1
      || selected.selectedDurationMs > 60000) fail('EXECUTION_SELECTION');
  return F(selected);
}

/** Compare retained or declared snapshots with matching bracketing reads. */
export function verifyApiCreditAcceptanceLedger(token, beforeText, executionText, afterText, expectedExecution) {
  if (arguments.length !== 5) fail();
  if (beforeText !== afterText) fail('SNAPSHOT_INPUT');
  return verifyLedgerSnapshot(token, beforeText, executionText, captureExecutionExpectation(expectedExecution)).observation;
}

function verifyLedgerSnapshot(token, ledgerText, executionText, expectedExecution) {
  let stage = 'SNAPSHOT_INPUT';
  try {
    const s = state(token), envelope = record(json(ledgerText), ['schemaVersion', 'revision', 'state', 'checksum']);
    const durable = record(json(executionText), ['revision', 'executionState']);
    if (envelope.schemaVersion !== 1 || !Number.isSafeInteger(envelope.revision) || envelope.revision < 0
        || durable.revision !== envelope.revision || envelope.checksum !== 'sha256:' + digest({ schemaVersion: 1, revision: envelope.revision, state: envelope.state })) fail();
    // Clean G1 starts at revision zero. Register the offer, initialize execution
    // and activate the grant once. Only originals prepare, fence and complete.
    stage = 'CLEAN_LEDGER_REVISION';
    if (envelope.revision !== 3 + 3 * s.expected.requests.length) fail();
    stage = 'LEDGER_HYDRATION';
    const forbidden = () => { fail(); };
    const model = InMemoryServiceCreditModel.fromState({ now: forbidden, deriveCost: forbidden }, envelope.state);
    same(model.exportState(), envelope.state);
    stage = 'EXECUTION_HYDRATION';
    const ledger = envelope.state, execution = hydrateServiceCreditExecutionContract(durable.executionState);
    same(execution, durable.executionState);
    stage = 'EXECUTION_SELECTION';
    if (execution.generation.generationId !== expectedExecution.generationId
        || execution.executions.some(row => row.selectedDurationMs !== expectedExecution.selectedDurationMs)) fail();
    stage = 'COUNTS';
    if (ledger.offers.length !== 1 || ledger.grants.length !== 1 || ledger.requests.length !== 100
        || execution.executions.length !== 100 || execution.generation.state !== 'OPEN') fail();
    stage = 'GRANT_TERMS';
    const grant = ledger.grants[0], expected = s.expected, p = expected.purchase;
    if (grant.grantId !== expected.grantId || grant.totalUnits !== p.totalUnits || grant.expiresAt !== p.expiresAt
        || grant.consumedUnits !== 100 || grant.heldUnits !== 0 || grant.availableUnits !== p.totalUnits - 100) fail();
    stage = 'GRANT_PURCHASE';
    same(ledger.offers[0], s.offer);
    for (const name of ['providerId', 'serviceId', 'resourceId', 'offerId', 'offerVersion', 'holderId', 'capabilityCommitment']) {
      if (grant[name] !== p[name] || grant.activation[name] !== p[name]) fail();
    }
    stage = 'FUNDING_POLICY';
    if (grant.activation.fundingPolicyId !== p.fundingPolicyId
        || grant.activation.fundingPolicyVersion !== p.fundingPolicyVersion || grant.activation.authorityRecordDigest !== p.authorityRecordDigest) fail();
    stage = 'ORIGINAL_FUNDING';
    for (const name of Object.keys(expected.originalFunding)) same(grant.activation[name], expected.originalFunding[name]);
    if (grant.transactionId !== expected.originalFunding.transactionId) fail();
    stage = 'FUNDING_AUTHORITY';
    const { activation } = grant, authority = s.authorityProfile;
    if (grant.sourceSettlementId !== s.sourceSettlementId || activation.sourceSettlementId !== s.sourceSettlementId
        || activation.authorityProfileId !== authority.profileId || activation.authorityProfileVersion !== authority.profileVersion
        || activation.verifierVersion !== authority.verifierVersion || activation.network !== authority.network) fail();
    same(activation.chainProfile, authority.chainProfile);
    same(activation.confirmationPolicy, authority.confirmationPolicy);
    stage = 'REQUEST_EXECUTION_BINDING';
    const requests = new Map(ledger.requests.map(r => [r.requestId, r])), executions = new Map(execution.executions.map(e => [e.request.requestId, e]));
    if (requests.size !== 100 || executions.size !== 100) fail();
    const receiptCodes = [];
    for (const selected of expected.requests) {
      const r = requests.get(selected.request.requestId), e = executions.get(selected.request.requestId);
      if (!r || !e || r.state !== 'SUCCEEDED' || r.costUnits !== selected.expectedCostUnits || e.terminalClassification !== 'SUCCEEDED') fail();
      for (const name of REQUEST_FIELDS) if (r[name] !== selected.request[name] || e.request[name] !== selected.request[name]) fail();
      for (const name of ['requestDigest', 'costUnits']) if (e.request[name] !== r[name]) fail();
      // Hydration has already validated the execution ID against its original.
      const resultCode = token.summary.receiptCodesDeferred
        ? 'sha256:' + digest({ domain: 'zenon-x402-execution-receipt-v1', executionId: e.executionId })
        : selected.resultCode;
      same(r.cachedResult, { statusCode: 200, contentType: 'application/json', resultCode });
      receiptCodes.push(resultCode);
      const committed = 'sha256:' + createHash('sha256').update('zenon-x402:service-credit-sqlite-result-v1\0').update(canonicalJson(r.cachedResult)).digest('hex');
      if (e.resultCommitment !== committed) fail();
    }
    const observation = F({ ledgerAcceptanceVersion: 1, status: 'LEDGER_OBSERVATION_MATCHED', selectionDigest: token.summary.selectionDigest,
      revision: envelope.revision, ledgerDigest: digest(envelope), executionDigest: digest(execution), grants: 1, requests: 100,
      ...(token.summary.receiptCodesDeferred ? { receiptCodesDigest: digest(receiptCodes) } : {}),
      successfulExecutions: 100, totalUnits: p.totalUnits, consumedUnits: 100, heldUnits: 0, availableUnits: p.totalUnits - 100,
      authority: 'NONE', mayDispatchService: false, serviceDelivery: 'NOT_ESTABLISHED', atomicSnapshot: false,
      physicalRelease: 'NOT_ESTABLISHED', G1Acceptance: 'NOT_ESTABLISHED', G2Acceptance: 'NOT_ESTABLISHED' });
    return { observation, grant };
  } catch { fail(stage); }
}

// Keep every other selected field. The second miss still selects the
// original transaction index, so matching the transaction alone cannot pass.
function otherIdentity(original, key) {
  const value = original[key];
  return F({ ...original, [key]: value.slice(0, -1) + (value.endsWith('0') ? '1' : '0') });
}

function readCompoundSnapshot(read) {
  const snapshot = record(read(), ['ledger', 'execution']);
  return { ledger: text(snapshot.ledger, 1048576), execution: text(snapshot.execution, 1048576) };
}

/** The fixed native caller owns both snapshots, the lookups and the close operation.
 * Missing, throwing or opaque read receipts retain the original owner. Known
 * bounded snapshots may close once even when semantic comparison refuses.
 * No unknown close is retried and no observation is published before close. */
export function readApiCreditAcceptanceLedger(token, ports) {
  if (arguments.length !== 2) fail(); const s = state(token); if (s.readEntered) fail();
  const p = record(ports, ['snapshot', 'readOriginalFundingGrant', 'close', 'expectedExecution']);
  if ([p.snapshot, p.readOriginalFundingGrant, p.close].some(fn => typeof fn !== 'function' || types.isProxy(fn))) fail();
  const expected = captureExecutionExpectation(p.expectedExecution);
  s.readEntered = true;
  const before = readCompoundSnapshot(p.snapshot);
  let canClose = true;
  function lookup(identity, grant) {
    const expectedResult = createServiceCreditOriginalFundingGrantResult(identity, grant);
    canClose = false;
    const actual = captureServiceCreditOriginalFundingGrantResult(p.readOriginalFundingGrant(identity), identity);
    canClose = true;
    if (actual.status !== expectedResult.status || canonicalJson(actual.record) !== canonicalJson(expectedResult.record)) {
      fail('FUNDING_LOOKUP');
    }
    return actual.status;
  }
  let result;
  try {
    const { observation, grant } = verifyLedgerSnapshot(token, before.ledger, before.execution, expected);
    const original = s.expected.originalFunding;
    const originalStatus = lookup(original, grant);
    const otherTransaction = lookup(otherIdentity(original, 'transactionId'), null);
    const otherIntent = lookup(otherIdentity(original, 'paymentIntentDigest'), null);
    canClose = false;
    const after = readCompoundSnapshot(p.snapshot);
    canClose = true;
    if (before.ledger !== after.ledger || before.execution !== after.execution) fail('FUNDING_LOOKUP_SNAPSHOT');
    result = F({ ...observation, fundingLookups: F({ original: originalStatus, otherTransaction, otherIntent,
      snapshotMatched: true, atomicAcrossReads: false }) });
  } finally {
    if (canClose && p.close() !== undefined) fail();
  }
  s.providerObserved = result;
  return F({ ...result, storeCloseReturned: true });
}

/** Compare the stopped payer's read-only history with every selected original
 * that the provider ledger just confirmed. The fixed reader closes before it returns. */
export function readApiCreditAcceptancePayerHistory(token, readSnapshot) {
  const stage = 'PAYER_HISTORY';
  if (arguments.length !== 2 || typeof readSnapshot !== 'function' || types.isProxy(readSnapshot)
      || !Object.isFrozen(readSnapshot)) fail(stage);
  const s = state(token);
  if (!s.providerObserved || s.payerReadEntered) fail(stage);
  s.payerReadEntered = true;
  const history = record(readSnapshot(s.payer), [
    'fundingCheckpointSha256', 'fundingRevision', 'ambiguityLatched', 'historyDigest', 'ownerEpoch', 'requests',
  ]);
  const { requests, historyDigest, ownerEpoch, fundingCheckpointSha256, fundingRevision, ambiguityLatched } = history;
  if (fundingRevision !== CLEAN_FUNDING_REVISION || ambiguityLatched !== false
      || fundingCheckpointSha256 !== s.fundingCheckpointSha256 || typeof historyDigest !== 'string'
      || !/^sha256:[0-9a-f]{64}$/u.test(historyDigest) || ownerEpoch !== CLEAN_PAYER_EPOCH
      || !Array.isArray(requests) || types.isProxy(requests) || requests.length !== s.expected.requests.length
      || Reflect.ownKeys(requests).length !== requests.length + 1) fail(stage);
  const byId = new Map();
  for (let index = 0; index < requests.length; index++) {
    const entry = Object.getOwnPropertyDescriptor(requests, String(index));
    if (!entry?.enumerable || !Object.hasOwn(entry, 'value')) fail(stage);
    const row = record(entry.value, ['grantId', 'requestId', 'originalRequestJson', 'resultCode']);
    if (row.grantId !== s.expected.grantId || typeof row.requestId !== 'string' || byId.has(row.requestId)) fail(stage);
    byId.set(row.requestId, row);
  }
  const receiptCodes = [];
  for (const [index, expected] of s.expected.requests.entries()) {
    const row = byId.get(expected.request.requestId);
    if (row === undefined || row.originalRequestJson !== s.originalRequests[index]) fail(stage);
    if (token.summary.receiptCodesDeferred) {
      if (typeof row.resultCode !== 'string' || !/^sha256:[0-9a-f]{64}$/u.test(row.resultCode)) fail(stage);
      receiptCodes.push(row.resultCode);
    } else if (row.resultCode !== expected.resultCode) fail(stage);
  }
  if (token.summary.receiptCodesDeferred && digest(receiptCodes) !== s.providerObserved.receiptCodesDigest) fail(stage);
  return F({ status: 'PAYER_REQUEST_HISTORY_MATCHED', requests: requests.length, fundingCheckpointSha256,
    fundingRevision, ambiguityLatched, historyDigest, ownerEpoch, storeCloseReturned: true, authority: 'NONE' });
}
