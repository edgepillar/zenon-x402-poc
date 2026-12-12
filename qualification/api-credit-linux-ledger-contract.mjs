// Pure acceptance-only contracts. No SQLite, process, transport or credential.
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { types } from 'node:util';
import { canonicalJson } from '../src/canonical.js';
import { InMemoryServiceCreditModel } from '../src/service-credit-model.js';
import { commitServiceCreditExecutionResult, createServiceCreditExecutionContract,
  hydrateServiceCreditExecutionContract } from '../src/service-credit-execution-contract.js';
import { captureApiCreditPurchaseExpectation } from '../src/api-credit-purchase-expectation.js';
import { captureApiCreditRecordedResultInspectionOutput } from '../src/api-credit-recorded-result-inspection.js';
import { captureOriginalFundingGrantRoute } from '../src/service-credit-original-grant-http-binding.js';
import { captureIssuedFundingGrantRequest, captureIssuedFundingGrantRoutes } from '../src/x402-issued-funding-grant-request-binding.js';
import { captureApiCreditLinuxAcceptanceFixture } from './api-credit-linux-acceptance-contract.mjs';

const F = Object.freeze, STATES = new WeakMap();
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
export function captureApiCreditLedgerAcceptanceSelection(input, providerExecution) {
  if (arguments.length < 1 || arguments.length > 2) fail();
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
    stage = 'SELECTION_EXECUTION_PROFILE';
    let executionProfile;
    let initialExecution;
    if (providerExecution !== undefined) {
      const { executionSetup, selectedDurationMs } = record(providerExecution, ['executionSetup', 'selectedDurationMs']);
      initialExecution = createServiceCreditExecutionContract(executionSetup);
      if (!Number.isSafeInteger(selectedDurationMs) || selectedDurationMs < 1
          || selectedDurationMs > initialExecution.policy.maxDurationMs || initialExecution.capacity < 100
          || initialExecution.capacity > ledger.backendOptions.limits.maxRequests) fail();
      executionProfile = F({ generationId: initialExecution.generation.generationId, selectedDurationMs });
    }
    // The existing wire codec already validated every original's fixed field order.
    // Parse its fields without imposing the unrelated sorted-key snapshot encoding.
    stage = 'SELECTION_REQUESTS';
    const expected = F({ grantId: commands[3].input.selectedGrantId, originalFunding: query.originalFunding, purchase,
      ...(executionProfile === undefined ? {} : { executionProfile }),
      requests: F(commands.slice(4, 104).map((c, i) => F({ request: json(c.input.originalRequestJson, 4096, false),
        resultCode: replies[i + 4].result.resultCode, expectedCostUnits: ledger.expectedCostUnits }))) });
    for (const r of expected.requests) if (r.request.maxCostUnits < ledger.expectedCostUnits) fail();
    const inputPins = F({ ...prior.inputPins, ledgerProfile: F({ bytes: Buffer.byteLength(c.ledgerProfile),
      sha256: createHash('sha256').update(c.ledgerProfile).digest('hex') }) });
    const summary = F({ ...prior, version: 2, inputPins, ledgerProbeProcesses: 2, payerHistoryConnectionsPerProbe: 1, selectionDigest: digest(expected),
      persistedLedgerAcceptance: 'NOT_EXECUTED', authority: 'NONE' });
    const token = F({ ledgerAcceptanceVersion: 1, summary });
    const payer = recovery.payerOptions;
    STATES.set(token, { expected, readEntered: false, providerObserved: false, payerReadEntered: false,
      initialExecution, initialOffer: json(profile.purchaseExpectationJson, 16384).offer,
      firstService: commands[4].input,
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

/** Compare retained or declared snapshots with matching bracketing reads. */
export function verifyApiCreditAcceptanceLedger(token, beforeText, executionText, afterText) {
  if (arguments.length !== 4) fail();
  if (beforeText !== afterText) fail('SNAPSHOT_INPUT');
  return verifyLedgerSnapshot(token, beforeText, executionText);
}

/** Private selection for one provider-side response-loss observation. */
export function prepareApiCreditServiceCommitLoss(token) {
  if (arguments.length !== 1) fail();
  const s = state(token);
  if (s.expected.executionProfile === undefined || !token.summary.receiptCodesDeferred) fail('EXECUTION_PROFILE');
  const routes = captureIssuedFundingGrantRoutes(captureOriginalFundingGrantRoute(
    s.payer.resourceUrl, s.expected.originalFunding.paymentResourceDigest,
  ));
  const { authorizationHeader, serviceResourceUrl } = s.firstService;
  if (serviceResourceUrl !== routes.origin + '/service-credit/v1/execute') fail();
  const matchesOriginal = F(request => {
    try {
      if (captureIssuedFundingGrantRequest(request, routes).role !== 'SERVICE') return false;
      // The issued route validates the complete header vector and rejects
      // duplicate names before this exact proof comparison.
      const raw = Object.getOwnPropertyDescriptor(request, 'rawHeaders').value;
      for (let i = 0; i < raw.length; i += 2) {
        if (raw[i].toLowerCase() === 'authorization') return raw[i + 1] === authorizationHeader;
      }
    } catch { return false; }
    return false;
  });
  const verifySnapshot = F(snapshot => {
    const { ledger, execution } = record(snapshot, ['ledger', 'execution']);
    if (!Object.isFrozen(snapshot)) fail();
    return verifyLedgerSnapshot(token, ledger, execution, true);
  });
  return F({ matchesOriginal, verifySnapshot, commandPin: token.summary.serviceCommitLossTranscriptPins.submitCommand });
}

function verifyLedgerSnapshot(token, ledgerText, executionText, serviceCommitLoss = false) {
  let stage = 'SNAPSHOT_INPUT';
  try {
    const s = state(token), envelope = record(json(ledgerText), ['schemaVersion', 'revision', 'state', 'checksum']);
    const durable = record(json(executionText), ['revision', 'executionState']);
    if (envelope.schemaVersion !== 1 || !Number.isSafeInteger(envelope.revision) || envelope.revision < 0
        || durable.revision !== envelope.revision || envelope.checksum !== 'sha256:' + digest({ schemaVersion: 1, revision: envelope.revision, state: envelope.state })) fail();
    stage = 'LEDGER_HYDRATION';
    const forbidden = () => { fail(); };
    const model = InMemoryServiceCreditModel.fromState({ now: forbidden, deriveCost: forbidden }, envelope.state);
    same(model.exportState(), envelope.state);
    stage = 'EXECUTION_HYDRATION';
    const ledger = envelope.state, execution = hydrateServiceCreditExecutionContract(durable.executionState);
    same(execution, durable.executionState);
    stage = 'EXECUTION_PROFILE';
    const expected = s.expected, profile = expected.executionProfile;
    if (serviceCommitLoss && (profile === undefined || !token.summary.receiptCodesDeferred || envelope.revision < 1)) fail();
    if (profile !== undefined && (execution.generation.generationId !== profile.generationId
        || execution.executions.some(item => item.selectedDurationMs !== profile.selectedDurationMs))) fail();
    const selectedRequests = serviceCommitLoss ? expected.requests.slice(0, 1) : expected.requests;
    const count = selectedRequests.length;
    stage = 'COUNTS';
    if (ledger.offers.length !== 1 || ledger.grants.length !== 1 || ledger.requests.length !== count
        || execution.executions.length !== count || execution.generation.state !== 'OPEN') fail();
    stage = 'GRANT_TERMS';
    const grant = ledger.grants[0], p = expected.purchase;
    if (grant.grantId !== expected.grantId || grant.totalUnits !== p.totalUnits || grant.expiresAt !== p.expiresAt
        || grant.consumedUnits !== count || grant.heldUnits !== 0 || grant.availableUnits !== p.totalUnits - count) fail();
    stage = 'GRANT_PURCHASE';
    for (const name of ['providerId', 'serviceId', 'resourceId', 'offerId', 'offerVersion', 'holderId', 'capabilityCommitment']) {
      if (grant[name] !== p[name] || grant.activation[name] !== p[name]) fail();
    }
    stage = 'FUNDING_POLICY';
    if (ledger.offers[0].costPolicyId !== p.costPolicyId || grant.activation.fundingPolicyId !== p.fundingPolicyId
        || grant.activation.fundingPolicyVersion !== p.fundingPolicyVersion || grant.activation.authorityRecordDigest !== p.authorityRecordDigest) fail();
    stage = 'ORIGINAL_FUNDING';
    for (const name of Object.keys(expected.originalFunding)) same(grant.activation[name], expected.originalFunding[name]);
    if (grant.transactionId !== expected.originalFunding.transactionId) fail();
    stage = 'REQUEST_EXECUTION_BINDING';
    const requests = new Map(ledger.requests.map(r => [r.requestId, r])), executions = new Map(execution.executions.map(e => [e.request.requestId, e]));
    if (requests.size !== count || executions.size !== count) fail();
    const receiptCodes = [];
    for (const selected of selectedRequests) {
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
      if (e.resultCommitment !== commitServiceCreditExecutionResult(r.cachedResult)) fail();
    }
    return F({ ledgerAcceptanceVersion: 1,
      status: serviceCommitLoss ? 'SERVICE_COMMIT_LOSS_LEDGER_MATCHED' : 'LEDGER_OBSERVATION_MATCHED',
      selectionDigest: token.summary.selectionDigest,
      revision: envelope.revision, ledgerDigest: digest(envelope), executionDigest: digest(execution), grants: 1, requests: count,
      ...(token.summary.receiptCodesDeferred ? { receiptCodesDigest: digest(receiptCodes) } : {}),
      ...(serviceCommitLoss ? { resultCode: receiptCodes[0] } : {}),
      successfulExecutions: count, totalUnits: p.totalUnits, consumedUnits: count, heldUnits: 0, availableUnits: p.totalUnits - count,
      authority: 'NONE', mayDispatchService: false, serviceDelivery: 'NOT_ESTABLISHED', atomicSnapshot: false,
      physicalRelease: 'NOT_ESTABLISHED', G1Acceptance: 'NOT_ESTABLISHED', G2Acceptance: 'NOT_ESTABLISHED' });
  } catch { fail(stage); }
}

/** The fixed native caller supplies a compound snapshot and a close operation.
 * Missing, throwing or opaque read receipts retain the original owner. Known
 * bounded snapshots may close once even when semantic comparison refuses.
 * No unknown close is retried and no observation is published before close. */
export function readApiCreditAcceptanceLedger(token, ports) {
  if (arguments.length !== 2) fail();
  const result = readLedger(token, ports, (ledger, execution) => verifyLedgerSnapshot(token, ledger, execution));
  state(token).providerObserved = result;
  return result;
}

function readLedger(token, ports, verify) {
  const s = state(token);
  if (s.readEntered) fail();
  const p = record(ports, ['snapshot', 'close']);
  if (Object.values(p).some(fn => typeof fn !== 'function' || types.isProxy(fn))) fail();
  s.readEntered = true;
  const snapshot = record(p.snapshot(), ['ledger', 'execution']);
  const ledger = text(snapshot.ledger, 1048576), execution = text(snapshot.execution, 1048576);
  let result;
  try { result = verify(ledger, execution); }
  finally { if (p.close() !== undefined) fail(); }
  return F({ ...result, storeCloseReturned: true });
}

/** Derive the exact expected recovery reply only after the selected committed
 * result has been verified and the provider ledger reader has closed. */
export function readApiCreditServiceCommitLossLedger(token, ports) {
  if (arguments.length !== 2) fail();
  const { expected } = state(token);
  if (expected.executionProfile === undefined || !token.summary.receiptCodesDeferred) fail('EXECUTION_PROFILE');
  const ledger = readLedger(token, ports, (stored, execution) => verifyLedgerSnapshot(token, stored, execution, true));
  const recoveryReply = canonicalJson(captureApiCreditRecordedResultInspectionOutput(F({
    recordedResultInspectionVersion: 1,
    grantId: expected.grantId,
    requestId: expected.requests[0].request.requestId,
    status: 'CLIENT_RECONCILIATION_REQUIRED',
    backendStatus: 'CACHED_SUCCESS',
    resultAvailable: true,
    cachedResult: F({ statusCode: 200, contentType: 'application/json', resultCode: ledger.resultCode }),
    responseJson: null,
    source: 'BACKEND_CACHE',
    originalCheckpointPinsMatched: true,
    localReconciliationRequired: true,
    authority: 'NONE',
    mayStartPayment: false,
    maySignPayment: false,
    mayDispatchService: false,
    deliveryConfirmed: false,
    serviceDelivery: 'NOT_ESTABLISHED',
    currentAuthority: 'NOT_ESTABLISHED',
    sameProcessObservationOnly: true,
    snapshotAtomicAcrossStores: false,
  }))) + '\n';
  return F({ ledger, recoveryReply });
}

/** A lost funding reply stops before activation. Match the untouched startup
 * ledger, including its exact selected offer, generation and zero histories. */
export function readApiCreditFundingAckLossLedger(token, ports) {
  if (arguments.length !== 2) fail();
  const { initialExecution, initialOffer } = state(token);
  if (initialExecution === undefined) fail('FUNDING_ACK_LOSS_LEDGER');
  const forbidden = () => { fail('FUNDING_ACK_LOSS_LEDGER'); };
  const model = new InMemoryServiceCreditModel({ now: forbidden, deriveCost: forbidden });
  model.registerOffer(initialOffer);
  // Fresh startup commits offer registration and execution initialization.
  const envelope = { schemaVersion: 1, revision: 2, state: model.exportState() };
  const ledger = { ...envelope, checksum: 'sha256:' + digest(envelope) };
  const execution = { revision: envelope.revision, executionState: initialExecution };
  return readLedger(token, ports, (storedLedger, storedExecution) => {
    if (canonicalJson(ledger) !== storedLedger || canonicalJson(execution) !== storedExecution) fail('FUNDING_ACK_LOSS_LEDGER');
    return F({ version: 1, status: 'FUNDING_ACK_LOSS_PROVIDER_LEDGER_MATCHED', selectionDigest: token.summary.selectionDigest,
      revision: envelope.revision, ledgerDigest: digest(ledger), executionDigest: digest(execution),
      offers: 1, grants: 0, requests: 0, executions: 0, atomicSnapshot: false, authority: 'NONE',
      physicalRelease: 'NOT_ESTABLISHED' });
  });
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
  const history = record(readSnapshot(s.payer), ['fundingCheckpointSha256', 'historyDigest', 'ownerEpoch', 'requests']);
  const { requests, historyDigest, ownerEpoch, fundingCheckpointSha256 } = history;
  if (fundingCheckpointSha256 !== s.fundingCheckpointSha256 || typeof historyDigest !== 'string'
      || !/^sha256:[0-9a-f]{64}$/u.test(historyDigest) || !Number.isSafeInteger(ownerEpoch) || ownerEpoch < 1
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
    historyDigest, ownerEpoch, storeCloseReturned: true, authority: 'NONE' });
}
