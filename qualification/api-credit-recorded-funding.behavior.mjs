// Exercise both store implementations over in-memory database and file ports.
// The grant, proof decision and transport remain declared. No native reopen.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { performance } from 'node:perf_hooks';
import { setTimeout } from 'node:timers';
import { canonicalJson } from '../src/canonical.js';
import { Store, configuration, storedEnvelope, useDatabase } from './service-credit-ledger-memory.fixture.mjs';
import { files, payerRecoveryFixture, populateHistory } from './payer-recovery.fixture.mjs';
import { resultInspectionFixture } from './api-credit-recorded-result-inspection.fixture.mjs';
import { compareApiCreditServiceHistory } from '../src/api-credit-compare-funding-history.js';
import {
  prepareServiceCreditRecordedHistoryInspection, runServiceCreditRecordedHistoryInspectionOwner,
} from '../src/service-credit-recovery-inspection-owner.js';
import {
  inspectServiceCreditRecordedHistory, inspectServiceCreditCapturedRecordedResult,
} from '../src/service-credit-recovery-inspect-cli.js';
import { decodeApiCreditRecoveryInspectionProfile, decodeApiCreditRecordedHistoryProfile } from '../src/api-credit-recovery-inspection-profile.js';
import { compareFundingHistoryCases, fundingComparisonFrames } from './compare-funding-history.cases.mjs';
import { compareServiceHistoryCases } from './compare-service-history.cases.mjs';
import { purchasedGrantRecoveryData } from './purchased-grant-recovery.fixture.mjs';
import { checkHistoryPacing } from './api-credit-history-pacing.cases.mjs';
import { checkSingleCharges } from './api-credit-single-recovery-charge.cases.mjs';
import { checkPairedCheckpoints } from './api-credit-paired-checkpoint.cases.mjs';
import { countHistoryPaymentCalls } from './api-credit-history-payment.fixture.mjs';
import { checkHistoryChannel, historyChannel } from './api-credit-recorded-history-channel.cases.mjs';

function expectedReceipt(executionId) {
  const payload = canonicalJson({ domain: 'zenon-x402-execution-receipt-v1', executionId });
  return 'sha256:' + createHash('sha256').update(payload).digest('hex');
}

async function retainHistory(fixture, lostResponse) {
  const { databasePath, allowedRoot, fundingResourceUrl, custodyPolicy } = fixture.raw.payerOptions;
  const config = { databasePath, allowedRoot, resourceUrl: fundingResourceUrl, custodyPolicy };
  const payer = await payerRecoveryFixture(config, {
    withClients: true, countFunding: fixture.history.length === 100,
  });
  // Start from the declared original funding only. Use the V6 writer for
  // every request and close it before admitting the read-only client.
  const { rows } = populateHistory(config, 0, 1, fixture.packet);
  const writer = payer.writer(config);
  try {
    for (const { original, dispatchIntent, responseObservation } of fixture.history) {
      const { grantId, requestId, originalRequestJson, originalBodyBase64, serviceResourceUrl } = original;
      const key = { grantId, requestId };
      assert.deepEqual(writer.retainNewOriginalRequestV6({
        ...key, originalRequestJson, originalBodyBase64, serviceResourceUrl,
      }), original);
      assert.deepEqual(writer.fenceOriginalDispatchIntent(key), dispatchIntent);
      if (!lostResponse || grantId !== fixture.key.grantId || requestId !== fixture.key.requestId) {
        assert.deepEqual(writer.recordOriginalResponseObservation({
          ...key, responseJson: responseObservation.responseJson,
        }), responseObservation);
      }
    }
  } finally { writer.close(); }
  payer.trace.length = 0;
  if (payer.fundingCounts) resetFundingCounts(payer);
  const file = files.get(databasePath);
  return { ...payer, rows, file };
}

function inspectHistory(fixture, profiles = fixture.profiles(), requireOpening = fixture.guard) {
  return runServiceCreditRecordedHistoryInspectionOwner({ profiles, ports: fixture.recordedPorts, requireOpening });
}

function resetFundingCounts({ fundingCounts }) {
  fundingCounts.challenge = fundingCounts.payment = fundingCounts.checkpoint = 0;
}

function checkPayerScans({ trace, fundingCounts }) {
  // Each paired read also checks the selected checkpoint in both transactions.
  const total = 6 + 100 * 4;
  assert.deepEqual(fundingCounts, { challenge: total, payment: total, checkpoint: total });
  for (const entry of ['BEGIN', 'COMMIT', 'scan original_service_requests', 'scan original_dispatch_intents',
    'scan original_custody_quarantines', 'scan original_response_observations']) {
    assert.equal(trace.filter(value => value === entry).length, total, entry);
  }
  assert.equal(trace.includes('ROLLBACK'), false);
  assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
}

async function compareFullHistory(fixture, grant, lastLost, payer, trace) {
  const { grantId } = grant;
  const { databasePath, allowedRoot, custodyPolicy } = fixture.raw.payerOptions;
  payer.trace.length = 0;
  const funding = await fundingComparisonFrames('BOUND', {
    data: purchasedGrantRecoveryData(fixture.purchase),
    payer: {
      options: { databasePath, allowedRoot, custodyPolicy },
      readSnapshot: Object.freeze(({ databasePath, allowedRoot, custodyPolicy, fundingResourceUrl }) => {
        const snapshot = payer.readFunding({ databasePath, allowedRoot, custodyPolicy, resourceUrl: fundingResourceUrl });
        assert.equal(snapshot.serviceRecordsAbsent, false);
        return snapshot;
      }),
    },
    queryRead: s => Promise.resolve(fixture.model.readOriginalFundingGrant(s.ready.query.originalFunding)),
  });
  assert.deepEqual(payer.trace.filter(Array.isArray), [['open', databasePath, true]]);
  assert.equal(payer.trace.at(-1), 'close');
  assert.equal(JSON.parse(funding.split('\n')[0]).originalPayment.serializedCheckpoint, fixture.packet.serializedCheckpoint);
  // A separate paired inspection must reproduce the individual command's
  // selected result and retrieve every other result from the two stores.
  payer.trace.length = trace.length = 0;
  resetFundingCounts(payer);
  const { rows: results, line, outcome } = await historyChannel(fixture);
  assert.equal(outcome.status, 'CLOSED');
  assert.ok(Buffer.byteLength(line) > 65536);
  assert.equal(fixture.writes.length, 1); // The single-result output is separate.
  assert.ok(Object.isFrozen(results));
  assert.equal(results.length, 100);
  assert.deepEqual(results[lastLost ? 99 : 0], JSON.parse(fixture.writes[0]));
  assert.deepEqual([fixture.backendReads, fixture.fundingReads, fixture.backendCloseCalls], [101, 101, 2]);
  assert.deepEqual(payer.trace.filter(Array.isArray), [['open', fixture.raw.payerOptions.databasePath, true]]);
  assert.equal(payer.trace.filter(entry => entry === 'close').length, 1);
  checkPayerScans(payer);
  // One initial provider snapshot, then one result and one funding read per item.
  assert.deepEqual(trace.filter(sql => !String(sql).startsWith('PRAGMA ')), [
    ['open', fixture.raw.backendOptions.databasePath], ...Array(201).fill(['BEGIN', 'COMMIT']).flat(), 'close',
  ]);
  const codes = new Map(fixture.executionState.executions.map(row => [row.request.requestId, expectedReceipt(row.executionId)]));
  assert.equal(new Set(codes.values()).size, 100);
  const requests = fixture.history.map((local, index) => {
    const { requestId } = local.original;
    const result = results[index];
    const lost = lastLost && index === 99;
    assert.ok(Object.isFrozen(result));
    assert.equal(result.requestId, requestId);
    assert.equal(result.status, 'CLIENT_RECONCILIATION_REQUIRED');
    assert.equal(result.localReconciliationRequired, true);
    assert.equal(result.backendStatus, 'CACHED_SUCCESS');
    assert.equal(result.source, lost ? 'BACKEND_CACHE' : 'LOCAL_RESPONSE_AND_BACKEND_CACHE');
    assert.equal(result.authority, 'NONE');
    assert.equal(result.deliveryConfirmed, false);
    assert.equal(result.snapshotAtomicAcrossStores, false);
    assert.equal(result.mayDispatchService, false);
    assert.equal(result.mayStartPayment, false);
    assert.equal(result.maySignPayment, false);
    assert.equal(result.cachedResult.resultCode, local.responseObservation.resultCode);
    assert.equal(result.cachedResult.resultCode, codes.get(requestId));
    assert.equal(result.responseJson, lost ? null : local.responseObservation.responseJson);
    return { requestId, resultCode: lost ? null : local.responseObservation.resultCode };
  });
  const selection = { serviceHistoryVersion: 1, grantId, requests };
  const report = compareApiCreditServiceHistory(funding + canonicalJson(selection) + '\n' + line);
  assert.deepEqual(report, compareApiCreditServiceHistory(funding + [selection, ...results].map(canonicalJson).join('\n') + '\n'));
  const history = report.serviceHistory;
  assert.equal(history.cachedSuccesses, 100);
  assert.equal(history.localResponses, lastLost ? 99 : 100);
  assert.equal(history.cacheOnly, lastLost ? 1 : 0);
  assert.equal(report.localStatus, 'BOUND');
  assert.equal(history.consumptionComparison, 'EQUAL_COUNTS');
  assert.ok(history.observations.slice(0, 99).every(row => row.receiptMatch === 'MATCHED'));
  assert.equal(history.observations.at(-1).receiptMatch, lastLost ? 'NOT_SUPPLIED' : 'MATCHED');
  assert.equal(history.observations.at(-1).localReconciliationRequired, true);
  assert.equal(report.serviceDelivery, 'NOT_ESTABLISHED');
}

const cases = [...await compareFundingHistoryCases(), ...await compareServiceHistoryCases()];
// A failed payer close holds its borrowed provider. Give each memory fixture its own identity.
let nextProvider = 833n;
function omitProviderRequest(fixture, index) {
  const state = structuredClone(fixture.model.exportState());
  const executionState = structuredClone(fixture.executionState);
  const { requestId, originalRequestJson } = fixture.history[index].original;
  const omitted = state.requests.find(row => row.requestId === requestId);
  state.requests = state.requests.filter(row => row !== omitted);
  executionState.executions = executionState.executions.filter(e => e.request.requestId !== requestId);
  state.grants[0].consumedUnits -= omitted.costUnits;
  state.grants[0].availableUnits += omitted.costUnits;
  return { state, executionState, request: JSON.parse(originalRequestJson), cost: omitted.costUnits };
}

// Use the store's own transitions on memory ports. Only the last original
// lacks a payer response. Stop the writer before or after the dispatch fence.
function interruptedHistory(fixture, backend, { fenced, recover }) {
  const { state, executionState, request, cost } = omitProviderRequest(fixture, fixture.history.length - 1);
  assert.equal(request.requestId, fixture.key.requestId);
  // Offer, execution initialization and grant, then prepare, fence and
  // complete for each prior request in the declared prefix.
  const revision = 3 + 3 * state.requests.length;
  const row = {};
  useDatabase({ state, executionState, revision, row, readOnly: false, compoundWrites: true });
  const options = { ...backend, now: () => 2_000_000_000_000, deriveCost: () => cost };
  const writer = Store.openExisting(options);
  let current;
  try {
    const prepared = writer.prepareDurableExecution({ expectedRevision: revision, request, selectedDurationMs: 100 });
    assert.equal(prepared.revision, revision + 1);
    current = prepared.revision;
    if (fenced) {
      const fence = writer.persistDurableExecutionFence({
        expectedRevision: current, executionId: prepared.execution.executionId,
      });
      assert.equal(fence.revision, current + 1);
      current = fence.revision;
    }
  } finally { writer.close(); }
  if (recover) {
    const reopened = Store.openExisting(options);
    try {
      const outcome = reopened.recoverDurableExecutionsAfterRestart({ expectedRevision: current });
      assert.deepEqual([outcome.noInvocationCount, outcome.outcomeUnknownCount], fenced ? [0, 1] : [1, 0]);
      assert.equal(outcome.revision, current + 1);
      current = outcome.revision;
      const recovered = row.envelope;
      assert.equal(reopened.recoverDurableExecutionsAfterRestart({ expectedRevision: current }).disposition, 'UNCHANGED');
      const replay = reopened.prepareDurableExecution({ expectedRevision: current, request, selectedDurationMs: 100 });
      assert.equal(replay.disposition, 'UNCHANGED');
      assert.equal(replay.execution.terminalClassification, fenced ? 'OUTCOME_UNKNOWN' : 'NOT_INVOKED');
      assert.equal(replay.revision, current);
      assert.equal(row.envelope, recovered);
    } finally { reopened.close(); }
  }
  const saved = JSON.parse(row.envelope);
  assert.equal(saved.revision, current);
  return { state: saved.ledgerState, executionState: saved.executionState, revision: current };
}

async function paired(scenario, requestCount, { otherIssuedExecution = false, pairedHistory = true, cut = null } = {}) {
  const row = {};
  const lastLost = scenario === 'last response lost after 100 requests';
  const fullGrant = (cut !== null && requestCount === 100) || lastLost || scenario === 'first result after 100 requests';
  const lost = lastLost || scenario === 'lost response';
  const missingResponse = cut !== null || lost || scenario === 'different amount' || scenario === 'receipt revision changed';
  const changedPayer = scenario === 'payer response disappeared';
  const changedProvider = scenario === 'receipt revision changed';
  let payer;
  const fixture = await resultInspectionFixture({
    fullGrant, requestCount, issued: fullGrant || otherIssuedExecution || scenario === 'wrong issued identity',
    costUnits: scenario === 'two units' ? 2 : 1,
    selectLast: cut !== null || lastLost || otherIssuedExecution,
    missingResponse,
    editProvider({ activation }) {
      if (scenario === 'different amount') activation.amount = '6';
      if (scenario === 'different settlement') activation.sourceSettlementId = 'settlement_' + '8'.repeat(64);
    },
    pairedHistory,
    openLocal(manifest) {
      return payer.clients.openServiceCreditCustodiedSqlitePairedHistoryV6({
        databasePath: manifest.payerDatabasePath, allowedRoot: manifest.allowedRoot,
        fundingResourceUrl: manifest.fundingResourceUrl, custodyPolicy: manifest.custodyPolicy,
        selectedGrantId: manifest.selectedGrantId, deadlineMs: manifest.deadlineMs,
        requestImpl() { assert.fail('unexpected service dispatch'); },
      });
    },
    outcome(receipt, r, expected) {
      if (r.backendReads === 2 && ['CLOSED', 'UNAVAILABLE', 'UNRECOGNIZED', 'CLIENT_RECONCILIATION_REQUIRED'].includes(scenario)) {
        return Object.freeze({ ...receipt, status: scenario, revision: null,
          originalRequest: null, execution: null, cachedResult: null });
      }
      if (r.backendReads === 2 && scenario === 'missing revision') {
        return Object.freeze({ ...r.outcome('NOT_RECORDED'), revision: null });
      }
      if (r.backendReads === 2 && scenario === 'other unresolved original') {
        assert.notEqual(r.key.requestId, expected.requestId);
        return r.outcome('OUTCOME_UNKNOWN');
      }
      const selected = r.backendHandle.getOriginalRequestExecutionSnapshot(expected);
      if (cut !== null && expected.requestId === r.key.requestId) {
        const terminal = selected.execution.terminalClassification;
        const status = terminal === 'NONE' ? 'RECONCILIATION_REQUIRED' : terminal;
        return Object.freeze({ ...receipt, status, revision: selected.revision, cachedResult: null,
          originalRequest: selected.request, execution: selected.execution });
      }
      if (scenario === 'snapshot miss' && r.backendReads === 2) {
        assert.equal(selected.request, null);
        assert.equal(selected.execution, null);
        return Object.freeze({ ...r.outcome('NOT_RECORDED'), revision: selected.revision });
      }
      if (r.backendReads === 2 && scenario === 'other unresolved execution') {
        const other = r.outcome('OUTCOME_UNKNOWN');
        assert.notEqual(other.execution.request.requestId, selected.request.requestId);
        return Object.freeze({ ...other, revision: selected.revision,
          originalRequest: Object.freeze({ ...selected.request, state: 'OUTCOME_UNKNOWN', cachedResult: null }) });
      }
      let execution = selected.execution;
      if (otherIssuedExecution) {
        const other = r.executionState.executions.find(e => e.request.requestId !== expected.requestId);
        assert.notEqual(execution.executionId, other.executionId);
        execution = Object.freeze({ ...execution, executionId: other.executionId });
      }
      if (r.backendReads === 2 && ['repeat identity', 'wrong issued identity'].includes(scenario)) {
        const executionId = scenario === 'repeat identity' ? r.execution.executionId : 'sha256:' + 'f'.repeat(64);
        assert.notEqual(execution.executionId, executionId);
        execution = Object.freeze({ ...execution, executionId });
      }
      if (changedProvider) row.envelope = storedEnvelope(r.model.exportState(), r.executionState, 8);
      if (changedPayer) payer.rows.original_response_observations.pop();
      return Object.freeze({
        ...receipt, originalRequest: selected.request,
        revision: scenario === 'new revision' && r.backendReads > 1 ? 8 : selected.revision,
        execution, cachedResult: selected.request.cachedResult,
      });
    },
    readFunding(r, grantId, paymentHash) {
      const snapshot = r.backendHandle.getStoppedGrantAccountingSnapshot(grantId, paymentHash);
      return scenario === 'new revision' && r.backendReads > 1 ? Object.freeze({ ...snapshot, revision: 8 }) : snapshot;
    },
  });
  const id = nextProvider++;
  const backend = configuration('original-result-' + id, id);
  Object.assign(fixture.raw.payerOptions, { allowedRoot: backend.allowedRoot, databasePath: '/declared/payer.sqlite' });
  fixture.raw.backendOptions.databasePath = backend.databasePath;
  Object.assign(fixture.raw.backendOptions.limits, { busyTimeoutMs: 5000, maxStateBytes: 1048576 });
  fixture.text = canonicalJson(fixture.raw);
  payer = await retainHistory(fixture, missingResponse);
  const before = structuredClone({ meta: payer.file.meta, rows: payer.rows });
  let snapshot = { state: fixture.model.exportState(), executionState: fixture.executionState, revision: 7 };
  if (cut !== null) snapshot = interruptedHistory(fixture, backend, cut);
  else if (scenario === 'snapshot miss') {
    const { state, executionState } = omitProviderRequest(fixture, 1);
    snapshot = { state, executionState, revision: 7 };
  }
  const { state } = snapshot;
  const trace = useDatabase({ ...snapshot, row });
  const initial = row.envelope;
  const declared = fixture.recordedPorts;
  fixture.recordedPorts = Object.freeze({
    ...declared,
    openBackend: Object.freeze(manifest => {
      fixture.backendHandle = Store.openExistingReadOnly({
        databasePath: manifest.backendDatabasePath, allowedRoot: manifest.allowedRoot, ...manifest.backendLimits,
        deriveCost() { assert.fail('unexpected pricing'); },
      });
      return declared.openBackend(manifest);
    }),
    closeBackend: Object.freeze(store => {
      assert.equal(payer.trace.at(-1), 'close');
      store.close();
      return declared.closeBackend(store);
    }),
  });
  return { fixture, backend, initial, trace, payer, row, before, state, changedPayer, changedProvider, fullGrant, lastLost, lost };
}

async function historyCase(id, check) {
  await check();
  cases.push({ id, status: 'PASS' });
}

await checkHistoryChannel(historyCase, paired);
await checkHistoryPacing(historyCase, paired);
await checkSingleCharges(historyCase, paired, changeGrant);
await checkPairedCheckpoints(historyCase, paired);

await historyCase('fixed history admits the full list before module loading and captures it once', async () => {
  const { fixture, trace, payer } = await paired('matched', 2);
  const profiles = fixture.profiles();
  let guards = 0;
  const guard = Object.freeze(() => { guards++; });
  await assert.rejects(inspectServiceCreditRecordedHistory([...profiles, profiles[0]], guard), { stage: 'INPUT' });
  await assert.rejects(inspectServiceCreditRecordedHistory(profiles, () => {}), { stage: 'INPUT' });
  assert.equal(guards, 0);
  await assert.rejects(inspectServiceCreditRecordedHistory(profiles, Object.freeze(() => false)), { stage: 'MODULES' });
  assert.deepEqual([trace, payer.trace], [[], []]);
  const read = prepareServiceCreditRecordedHistoryInspection(profiles);
  profiles.length = 0;
  const pending = read(fixture.recordedPorts, fixture.guard);
  assert.throws(() => read(fixture.recordedPorts, fixture.guard), { stage: 'INPUT' });
  assert.equal((await pending).length, 2);
  assert.equal(fixture.backendCloseCalls, 1);
});

await historyCase('fixed history preserves all 100 admission refusals through a single reader', async () => {
  const { fixture, payer, trace, row, before, initial } = await paired('matched', 100);
  // Route only the payer store import to the same source already loaded
  // against memory ports. The provider store has the same in-memory binding
  // as above. Leave the backend reader and HTTP admission intact.
  const client = new URL('../src/service-credit-custodied-sqlite-http-client.js', import.meta.url);
  const payerUrl = new URL(payer.storeUrl);
  payerUrl.search = '';
  let bound = false;
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL === client.href && new URL(specifier, client).href === payerUrl.href) {
        bound = true;
        return { url: payer.storeUrl.href, shortCircuit: true };
      }
      return next(specifier, context);
    },
  });
  // An invalid frame reaches the start counter, then stops before any key
  // or signature operation. Exhausting the window would give UNAVAILABLE.
  const profiles = fixture.profiles().map(text => canonicalJson({
    ...JSON.parse(text), authorizationHeader: 'ServiceCredit -',
  }));
  const first = profiles[0];
  const guard = Object.freeze(() => { profiles.length = 0; });
  let results;
  const start = performance.now();
  try { results = await inspectServiceCreditRecordedHistory(profiles, guard); }
  finally { hook.deregister(); }
  assert.equal(bound, true);
  assert.ok(performance.now() - start >= 1000);
  assert.equal(profiles.length, 0);
  assert.deepEqual(results.map(r => r.requestId), fixture.history.map(r => r.original.requestId));
  assert.equal(results.length, 100);
  assert.ok(results.every(r => r.backendStatus === 'UNAUTHORIZED' && !r.resultAvailable
    && r.cachedResult === null && r.responseJson === null && !r.mayDispatchService));
  assert.deepEqual(payer.trace.filter(Array.isArray), [['open', fixture.raw.payerOptions.databasePath, true]]);
  assert.equal(payer.trace.filter(entry => entry === 'close').length, 1);
  assert.deepEqual(trace.filter(sql => !String(sql).startsWith('PRAGMA ')), [
    ['open', fixture.raw.backendOptions.databasePath], 'BEGIN', 'COMMIT', 'BEGIN', 'COMMIT', 'close',
  ]);
  checkPayerScans(payer);
  const single = await inspectServiceCreditCapturedRecordedResult(decodeApiCreditRecoveryInspectionProfile(first), fixture.guard);
  assert.deepEqual(single, results[0]);
  const { selection, payerOptions, backendOptions, requestKey, authorizationHeader } = JSON.parse(first);
  const token = decodeApiCreditRecordedHistoryProfile(canonicalJson({
    recordedHistoryVersion: 1, selection, payerOptions, backendOptions,
    requests: [{ requestId: requestKey.requestId, authorizationHeader }],
  }));
  assert.deepEqual(await inspectServiceCreditRecordedHistory(token, fixture.guard), [single]);
  await assert.rejects(inspectServiceCreditRecordedHistory(token, fixture.guard), { stage: 'INPUT' });
  assert.deepEqual(payer.file.meta, before.meta);
  assert.deepEqual(payer.rows, before.rows);
  assert.equal(row.envelope, initial);
});

await historyCase('expiration during the admission pause closes without reading original 65', async () => {
  const { fixture, payer, trace } = await paired('matched', 65);
  let expired = false;
  const ports = fixture.recordedPorts;
  fixture.recordedPorts = Object.freeze({ ...ports, readFunding: Object.freeze((...args) => {
    const result = ports.readFunding(...args);
    if (fixture.fundingReads === 64) setTimeout(() => { expired = true; }, 0);
    return result;
  }) });
  const guard = Object.freeze(() => { if (expired) throw Error('declared expiration'); });
  await assert.rejects(inspectHistory(fixture, fixture.profiles(), guard), { stage: 'ADMISSION_WINDOW' });
  assert.deepEqual([fixture.backendReads, fixture.fundingReads, fixture.backendCloseCalls], [64, 64, 1]);
  assert.equal(payer.trace.at(-1), 'close');
  assert.equal(trace.at(-1), 'close');
});

await historyCase('history checks one payment per inspection and derives terms only for a provider hit', async () => {
  // Inspect the same payment in separate operations. Only request keys
  // and their proofs can differ within an operation.
  for (const kind of ['miss', 'compact', 'individual']) {
    const { fixture } = await paired('matched', 2);
    // Fresh copies with another field order are still the same terms.
    if (kind === 'individual') changeGrant(fixture, (n, { activation }) => n === 1 ? {} : {
      activation: Object.freeze(Object.fromEntries(Object.entries(activation).reverse())),
    });
    const { selection, payerOptions, backendOptions, authorizationHeader } = fixture.raw;
    const requests = [{ requestId: 'missing.1', authorizationHeader }];
    if (kind === 'compact') {
      for (const profile of fixture.profiles()) {
        const { requestKey, authorizationHeader } = JSON.parse(profile);
        requests.push({ requestId: requestKey.requestId, authorizationHeader });
      }
    }
    const profiles = kind === 'individual' ? fixture.profiles() : decodeApiCreditRecordedHistoryProfile(canonicalJson({
      recordedHistoryVersion: 1, selection, payerOptions, backendOptions, requests,
    }));
    const { rows, counts } = await countHistoryPaymentCalls(fixture, profiles);
    const hits = kind === 'miss' ? 0 : 2;
    if (kind !== 'individual') assert.equal(rows[0].status, 'CLIENT_ORIGINAL_NOT_RECORDED');
    assert.equal(rows.filter(row => row.resultAvailable).length, hits);
    assert.deepEqual([fixture.backendReads, fixture.fundingReads, fixture.backendCloseCalls], [hits, hits, 1]);
    assert.deepEqual(counts, {
      restoreOriginalPaymentCheckpoint: 1,
      decodeB64Json: 2,
      validateZenonUnsignedUserSendHash: 1,
      captureOriginalServiceDispatchIntent: hits,
      deriveZenonFundingObserverTarget: hits ? 1 : 0,
      assertServiceCreditGrantSnapshot: hits ? 1 : 0,
    });
  }
});

await historyCase('history checks the entire selection before either open', async () => {
  const { fixture, trace, payer } = await paired('matched', 2);
  const [first, second] = fixture.profiles();
  let touched = false;
  const accessor = [first, second];
  Object.defineProperty(accessor, 1, { get() { touched = true; return second; } });
  const changed = edit => {
    const value = JSON.parse(second);
    edit(value);
    return [first, canonicalJson(value)];
  };
  const sparse = [first, second];
  delete sparse[0];
  for (const bad of [
    [], Array(101).fill(first), [first, first], sparse, accessor, [first, second + ' '],
    changed(v => { v.payerOptions.deadlineMs++; }),
    changed(v => { v.backendOptions.databasePath += '.other'; }),
    changed(v => { v.payerOptions.custodyPolicy.maxRequests--; }),
    changed(v => { v.requestKey.grantId = v.payerOptions.selectedGrantId = v.selection.selectedGrantId = 'other'; }),
    changed(v => { v.selection.originalPayment.serializedCheckpoint += ' '; }),
    changed(v => { v.authorizationHeader = ''; }),
  ]) await assert.rejects(inspectHistory(fixture, bad), { stage: 'INPUT' });
  assert.equal(touched, false);
  assert.deepEqual([trace, payer.trace, fixture.trace], [[], [], []]);
  const single = await inspectHistory(fixture, [second]);
  assert.equal(single.length, 1);
  assert.equal(single[0].requestId, 'item.1');
});

await historyCase('history captures order before opening and skips a missing local original', async () => {
  const { fixture, payer } = await paired('matched', 3);
  for (const table of ['original_service_requests', 'original_dispatch_intents', 'original_response_observations']) {
    const rows = payer.rows[table];
    const index = rows.findIndex(row => row.request_id === 'item.1');
    assert.ok(index >= 0);
    rows.splice(index, 1);
  }
  const profiles = fixture.profiles().reverse();
  const reading = inspectHistory(fixture, profiles);
  profiles.length = 0;
  const rows = await reading;
  assert.deepEqual(rows.map(r => r.requestId), ['item.2', 'item.1', 'request.1']);
  assert.deepEqual(rows.map(r => r.cachedResult?.resultCode), ['api.item.2', undefined, 'api.request.1']);
  assert.equal(rows[1].status, 'CLIENT_ORIGINAL_NOT_RECORDED');
  assert.equal(rows[1].backendStatus, null);
  assert.deepEqual([fixture.backendReads, fixture.fundingReads, fixture.backendCloseCalls], [2, 2, 1]);
});

await historyCase('history withholds earlier results when the provider revision changes', async () => {
  // The second receipt and funding would agree with each other but
  // cannot be joined with the first receipt from the previous revision.
  const { fixture } = await paired('new revision', 3);
  await assert.rejects(inspectHistory(fixture), { stage: 'RECORDED_RESULT' });
  assert.deepEqual([fixture.backendReads, fixture.fundingReads, fixture.backendCloseCalls], [2, 1, 1]);
});

for (const [id, statuses] of [
  ['a retired reader on the last original withholds the complete history', ['CLOSED', 'UNAVAILABLE']],
  ['an unknown provider status on the last original withholds the complete history',
    ['UNRECOGNIZED', 'CLIENT_RECONCILIATION_REQUIRED']],
]) {
  await historyCase(id, async () => {
    for (const status of statuses) {
      const { fixture, payer, trace } = await paired(status, 2);
      await assert.rejects(inspectHistory(fixture), { stage: 'RECORDED_RESULT' });
      assert.deepEqual([fixture.backendReads, fixture.fundingReads, fixture.backendCloseCalls], [2, 1, 1]);
      assert.equal(payer.trace.at(-1), 'close');
      assert.equal(trace.at(-1), 'close');
    }
  });
}

await historyCase('a miss or unresolved outcome without its own evidence withholds earlier results', async () => {
  for (const scenario of ['missing revision', 'other unresolved original', 'other unresolved execution']) {
    const { fixture, payer, trace, initial, row, before } = await paired(scenario, 3);
    await assert.rejects(inspectHistory(fixture), { stage: 'RECORDED_RESULT' });
    assert.deepEqual([fixture.backendReads, fixture.fundingReads, fixture.backendCloseCalls], [2, 1, 1]);
    assert.equal(payer.trace.at(-1), 'close');
    assert.equal(trace.at(-1), 'close');
    assert.equal(row.envelope, initial);
    assert.deepEqual(payer.rows, before.rows);
  }
});

await historyCase('a same-revision miss preserves its position between two cache hits', async () => {
  const { fixture } = await paired('snapshot miss', 3);
  const rows = await inspectHistory(fixture);
  assert.deepEqual(rows.map(row => row.backendStatus), ['CACHED_SUCCESS', 'NOT_RECORDED', 'CACHED_SUCCESS']);
  assert.equal(rows[1].source, 'NONE');
  assert.equal(rows[1].responseJson, null);
  assert.deepEqual([fixture.backendReads, fixture.fundingReads, fixture.backendCloseCalls], [3, 3, 1]);
});

for (const [scenario, description] of [
  ['matched', 'history checks funding again and stops before the next original on mismatch'],
  ['snapshot miss', 'a missing funding snapshot on a request miss withholds earlier hits'],
]) {
  await historyCase(description, async () => {
    const pair = await paired(scenario, 3);
    const { fixture } = pair, ports = fixture.recordedPorts;
    fixture.recordedPorts = Object.freeze({ ...ports, readFunding: Object.freeze((...args) => {
      const snapshot = ports.readFunding(...args);
      return fixture.backendReads === 2 ? null : snapshot;
    }) });
    await refusedCharge(pair, 2);
  });
}

async function refusedCharge({ fixture, payer, trace, row, initial, before }, reads) {
  await assert.rejects(inspectHistory(fixture), { stage: 'RECORDED_FUNDING' });
  assert.deepEqual([fixture.backendReads, fixture.fundingReads, fixture.backendCloseCalls], [reads, reads, 1]);
  assert.equal(payer.trace.at(-1), 'close');
  assert.equal(trace.at(-1), 'close');
  assert.equal(row.envelope, initial);
  assert.deepEqual(payer.rows, before.rows);
}

function changeGrant(fixture, adjust) {
  const ports = fixture.recordedPorts;
  fixture.recordedPorts = Object.freeze({ ...ports, readFunding: Object.freeze((...args) => {
    const snapshot = ports.readFunding(...args);
    const grant = Object.freeze({ ...snapshot.grant, ...adjust(fixture.fundingReads, snapshot.grant) });
    return Object.freeze({ ...snapshot, grant });
  }) });
}

await historyCase('recovery releases a prepared request and keeps a fenced request held', async () => {
  for (const fenced of [false, true]) {
    const { fixture, state, row, initial, before, payer } = await paired('two units', 3, { cut: { fenced, recover: true } });
    const grant = state.grants[0];
    assert.deepEqual([grant.consumedUnits, grant.heldUnits, grant.availableUnits], [4, fenced ? 2 : 0, fenced ? 94 : 96]);
    const rows = await inspectHistory(fixture);
    assert.deepEqual(rows.map(r => r.backendStatus), ['CACHED_SUCCESS', 'CACHED_SUCCESS', fenced ? 'OUTCOME_UNKNOWN' : 'NOT_INVOKED']);
    const last = rows.at(-1);
    assert.equal(last.resultAvailable, false);
    assert.equal(last.authority, 'NONE');
    assert.equal(last.mayDispatchService, false);
    assert.equal(row.envelope, initial);
    assert.deepEqual(payer.rows, before.rows);
  }
});

await historyCase('an underfunded pending or uncertain reservation withholds earlier successes', async () => {
  for (const cut of [{ fenced: false, recover: false }, { fenced: true, recover: false }, { fenced: true, recover: true }]) {
    if (!cut.recover) {
      const pending = await paired('two units', 3, { cut });
      const results = await inspectHistory(pending.fixture);
      assert.equal(results.at(-1).backendStatus, 'RECONCILIATION_REQUIRED');
      assert.equal(results.at(-1).resultAvailable, false);
      assert.equal(pending.row.envelope, pending.initial);
    }
    const pair = await paired('two units', 3, { cut });
    const { state, fixture } = pair;
    assert.equal(state.grants[0].heldUnits, 2);
    // Keep the same balanced grant across all reads. The final two-unit
    // request cannot use the four units already consumed by the first two.
    changeGrant(fixture, () => ({ heldUnits: 1, availableUnits: 95 }));
    await refusedCharge(pair, 3);
  }
});

await historyCase('issued history keeps the final unit held after 99 receipts and a fenced interruption', async () => {
  const { fixture, state, row, initial, before, payer } = await paired('interrupted', 100, { cut: { fenced: true, recover: true } });
  const grant = state.grants[0];
  assert.deepEqual([grant.consumedUnits, grant.heldUnits, grant.availableUnits], [99, 1, 0]);
  const rows = await inspectHistory(fixture);
  assert.equal(rows.length, 100);
  assert.equal(payer.rows.original_response_observations.length, 99);
  assert.equal(new Set(rows.slice(0, 99).map(r => r.cachedResult.resultCode)).size, 99);
  for (const [index, result] of rows.entries()) {
    const local = fixture.history[index];
    assert.equal(result.requestId, local.original.requestId);
    assert.equal(result.authority, 'NONE');
    assert.equal(result.mayDispatchService, false);
    assert.equal(result.responseJson, index === 99 ? null : local.responseObservation.responseJson);
  }
  assert.equal(rows.at(-1).backendStatus, 'OUTCOME_UNKNOWN');
  assert.equal(rows.at(-1).source, 'NONE');
  assert.deepEqual([fixture.backendReads, fixture.fundingReads, fixture.backendCloseCalls], [100, 100, 1]);
  assert.equal(row.envelope, initial);
  assert.deepEqual(payer.rows, before.rows);
});

await historyCase('an internally consistent grant for a different settlement withholds the entire history', async () => {
  await refusedCharge(await paired('different settlement', 3), 1);
});

await historyCase('the first funding hit requires the original activation and grant identity', async () => {
  const sourceSettlementId = 'other.synthetic';
  const other = await resultInspectionFixture({
    editProvider({ activation }) { activation.sourceSettlementId = sourceSettlementId; },
  });
  const alternate = other.model.exportState().grants[0];
  for (const adjust of [
    // Both copies agree, but the settlement no longer hashes to the activation.
    ({ activation }) => ({ sourceSettlementId, activation: Object.freeze({ ...activation, sourceSettlementId }) }),
    ({ activation }) => ({ activation: Object.freeze({
      ...activation, inclusionAuthorizationDigest: 'sha256:' + 'a'.repeat(64),
    }) }),
    ({ paymentIntent }) => ({ paymentIntent: Object.freeze({ ...paymentIntent, intentId: 'sha256:' + 'b'.repeat(64) }) }),
    // A valid activation for the same transaction still needs its own grant ID.
    () => ({ sourceSettlementId, activationId: alternate.activationId, activation: alternate.activation }),
  ]) {
    const pair = await paired('matched', 3);
    const [original] = pair.state.grants;
    assert.equal(alternate.transactionId, original.transactionId);
    assert.notEqual(alternate.activationId, original.activationId);
    assert.notEqual(alternate.grantId, original.grantId);
    changeGrant(pair.fixture, (_, grant) => adjust(grant));
    await refusedCharge(pair, 1);
  }
});

await historyCase('history rejects grant and offer drift at the same revision without calling accessors', async () => {
  const changed = await paired('matched', 3);
  assert.equal(changed.state.grants[0].lifecycle, 'ACTIVE');
  changeGrant(changed.fixture, n => n === 2 ? { lifecycle: 'REVOKED' } : {});
  await refusedCharge(changed, 2);

  const nested = await paired('matched', 3);
  changeGrant(nested.fixture, (n, { activation }) => {
    if (n !== 2) return {};
    const policy = activation.confirmationPolicy;
    const confirmationPolicy = Object.freeze({ ...policy, minimumConfirmations: policy.minimumConfirmations + 1 });
    return { activation: Object.freeze({ ...activation, confirmationPolicy }) };
  });
  await refusedCharge(nested, 2);

  let called = false;
  for (const change of [
    offer => Object.freeze({ ...offer, resourceBinding: offer.resourceBinding + '0' }),
    offer => Object.freeze({ ...offer, get resourceBinding() { called = true; return offer.resourceBinding; } }),
    offer => new Proxy(offer, { ownKeys() { called = true; return Reflect.ownKeys(offer); } }),
  ]) {
    const pair = await paired('matched', 3);
    const { fixture } = pair, ports = fixture.recordedPorts;
    fixture.recordedPorts = Object.freeze({ ...ports, readFunding: Object.freeze((...args) => {
      const snapshot = ports.readFunding(...args);
      if (fixture.fundingReads !== 2) return snapshot;
      return Object.freeze({ ...snapshot, offer: change(snapshot.offer) });
    }) });
    await refusedCharge(pair, 2);
    assert.equal(called, false);
  }
});

await historyCase('history derives one target and checks all 100 originals including a lost response', async () => {
  const { fixture, row, initial, payer, before } = await paired('last response lost after 100 requests');
  const { rows, counts } = await countHistoryPaymentCalls(fixture, fixture.profiles());
  assert.equal(rows.filter(result => result.resultAvailable).length, 100);
  assert.equal(rows.at(-1).source, 'BACKEND_CACHE');
  assert.deepEqual([fixture.backendReads, fixture.fundingReads, fixture.backendCloseCalls], [100, 100, 1]);
  assert.deepEqual(counts, {
    restoreOriginalPaymentCheckpoint: 1,
    decodeB64Json: 2,
    validateZenonUnsignedUserSendHash: 1,
    captureOriginalServiceDispatchIntent: 100,
    deriveZenonFundingObserverTarget: 1,
    assertServiceCreditGrantSnapshot: 1,
  });
  assert.equal(row.envelope, initial);
  assert.deepEqual(payer.rows, before.rows);
});

await historyCase('history rejects changed activation terms after a matching result', async () => {
  const pair = await paired('matched', 3);
  let originalAmount;
  changeGrant(pair.fixture, (read, { activation }) => {
    if (read !== 2) return {};
    originalAmount = activation.amount;
    return { activation: Object.freeze({ ...activation, amount: '6' }) };
  });
  await refusedCharge(pair, 2);
  assert.equal(typeof originalAmount, 'string');
  assert.notEqual(originalAmount, '6');
});

await historyCase('history rejects a repeated execution across distinct originals', async () => {
  await refusedCharge(await paired('repeat identity', 3), 2);
});

await historyCase('history binds each issued success to its own execution', async () => {
  await refusedCharge(await paired('wrong issued identity', 3), 2);
});

await historyCase('history counts charged units and allows a subset of consumed credit', async () => {
  const good = await paired('two units', 3);
  const { fixture } = good;
  assert.equal(fixture.model.getGrant(fixture.key.grantId).consumedUnits, 6);
  assert.equal((await inspectHistory(fixture, fixture.profiles().slice(1))).length, 2);
  // Three successes would fit by count. The second two-unit charge cannot fit.
  const bad = await paired('two units', 3);
  changeGrant(bad.fixture, () => ({ consumedUnits: 3, availableUnits: 97 }));
  await refusedCharge(bad, 2);
});

await historyCase('complete grant history rejects unexplained consumption or reservations', async () => {
  for (const extra of [{ consumedUnits: 7 }, { heldUnits: 1 }]) {
    const pair = await paired('two units', 3);
    // All three two-unit originals succeeded. The counters still add up,
    // but no other request under this grant can explain the seventh unit.
    changeGrant(pair.fixture, () => ({ ...extra, availableUnits: 93 }));
    await refusedCharge(pair, 3);
  }
});

await historyCase('a provider miss cannot hide a surplus on the two recorded requests', async () => {
  const pair = await paired('snapshot miss', 3);
  changeGrant(pair.fixture, () => ({ consumedUnits: 3, availableUnits: 97 }));
  await refusedCharge(pair, 3);
});

await historyCase('a released final request cannot leave an extra unit held after 99 receipts', async () => {
  const pair = await paired('matched', 100, { cut: { fenced: false, recover: true } });
  const [grant] = pair.state.grants;
  assert.deepEqual([grant.consumedUnits, grant.heldUnits, grant.availableUnits], [99, 0, 1]);
  changeGrant(pair.fixture, () => ({ heldUnits: 1, availableUnits: 0 }));
  await refusedCharge(pair, 100);
});

await historyCase('grant coverage requires one stable count within the selected provider limit', async () => {
  for (const count of [undefined, -1, -0, 0, 1.5, 101, '3', 4]) {
    const pair = await paired('matched', 3);
    const { fixture } = pair;
    const ports = fixture.recordedPorts;
    fixture.recordedPorts = Object.freeze({ ...ports, readFunding: Object.freeze((...args) => {
      const snapshot = ports.readFunding(...args);
      assert.equal(snapshot.grantRequestCount, 3);
      // Change a valid count only after the first read at this revision.
      if (count === 4 && fixture.fundingReads === 1) return snapshot;
      return Object.freeze({ ...snapshot, grantRequestCount: count });
    }) });
    await refusedCharge(pair, count === 4 ? 2 : 1);
  }
});

await historyCase('history requires conserved balances at one provider revision', async () => {
  for (const change of [{ availableUnits: 96 }, { heldUnits: -1, availableUnits: 98 },
    { heldUnits: 0.5, availableUnits: 96.5 }, { consumedUnits: 0, availableUnits: 100 }]) {
    const bad = await paired('matched', 3);
    changeGrant(bad.fixture, () => change);
    await refusedCharge(bad, 1);
  }
  const drift = await paired('matched', 3);
  changeGrant(drift.fixture, n => n === 1 ? {} : { heldUnits: 1, availableUnits: 96 });
  await refusedCharge(drift, 2);
});

await historyCase('history stops on expiry and rechecks ownership after both closes', async () => {
  for (const afterClose of [false, true]) {
    const { fixture } = await paired('matched', 3);
    const guard = Object.freeze(() => {
      if (afterClose ? fixture.backendClosed : fixture.fundingReads === 1) throw Error('declared expiration');
    });
    await assert.rejects(inspectHistory(fixture, fixture.profiles(), guard),
      { stage: afterClose ? 'AFTER_CLOSE' : 'RECORDED_FUNDING' });
    assert.equal(fixture.backendReads, afterClose ? 3 : 1);
    assert.equal(fixture.backendCloseCalls, 1);
  }
});

await historyCase('history refuses publication if backend close is unconfirmed', async () => {
  const { fixture } = await paired('matched', 3);
  const ports = fixture.recordedPorts;
  fixture.recordedPorts = Object.freeze({ ...ports, closeBackend: Object.freeze(store => {
    ports.closeBackend(store);
    throw Error('declared uncertain close');
  }) });
  await assert.rejects(inspectHistory(fixture), { stage: 'BACKEND_CLOSE' });
  assert.deepEqual([fixture.backendReads, fixture.fundingReads, fixture.backendCloseCalls], [3, 3, 1]);
});

for (const scenario of ['matched', 'lost response', 'different amount', 'receipt revision changed',
  'first result after 100 requests', 'last response lost after 100 requests', 'payer response disappeared']) {
  const { fixture, backend, initial, trace, payer, row, before, state, changedPayer, changedProvider, fullGrant,
    lastLost, lost } = await paired(scenario);
  const result = await fixture.coordinate();
  if (scenario === 'matched' || lost || fullGrant) {
    assert.equal(result.status, 'CLOSED');
    assert.equal(fixture.writes.length, 1);
    const response = JSON.parse(fixture.writes[0]);
    assert.equal(response.resultAvailable, true);
    assert.equal(response.source, lost ? 'BACKEND_CACHE' : 'LOCAL_RESPONSE_AND_BACKEND_CACHE');
    assert.equal(response.responseJson, lost ? null : fixture.local.responseObservation.responseJson);
    assert.deepEqual(response.cachedResult, fixture.model.getRequest(fixture.key).cachedResult);
    if (lastLost) {
      assert.equal(fixture.key.requestId, 'item.99');
      assert.equal(response.cachedResult.resultCode, expectedReceipt(fixture.execution.executionId));
    }
    assert.equal(response.status, 'CLIENT_RECONCILIATION_REQUIRED');
    assert.equal(response.localReconciliationRequired, true);
    assert.equal(response.authority, 'NONE');
    assert.equal(response.maySignPayment, false);
    assert.equal(response.mayDispatchService, false);
    assert.equal(response.mayStartPayment, false);
    assert.equal(response.deliveryConfirmed, false);
  } else {
    assert.equal(result.status, 'CLOSE_UNKNOWN');
    assert.equal(fixture.writes.length, 0);
  }
  // A failed payer close holds the dependent backend.
  assert.deepEqual([fixture.backendReads, fixture.fundingReads, fixture.backendCloseCalls],
    changedPayer ? [1, 0, 0] : [1, 1, 1]);
  assert.equal(fixture.readerClosed, true);
  assert.deepEqual(payer.trace.filter(Array.isArray), [['open', fixture.raw.payerOptions.databasePath, true]]);
  assert.equal(payer.trace.filter(entry => entry === 'close').length, 1);
  assert.equal(payer.trace.includes('BEGIN IMMEDIATE'), false);
  assert.deepEqual(payer.file.meta, before.meta);
  if (changedPayer) before.rows.original_response_observations.pop();
  assert.deepEqual(payer.rows, before.rows);
  assert.deepEqual(trace.filter(sql => !String(sql).startsWith('PRAGMA ')), [
    ['open', backend.databasePath], 'BEGIN', 'COMMIT', 'BEGIN', 'COMMIT',
    ...(changedPayer ? [] : ['BEGIN', changedProvider ? 'ROLLBACK' : 'COMMIT', 'close']),
  ]);
  if (!changedProvider) assert.equal(row.envelope, initial);
  assert.deepEqual(fixture.model.exportState(), state);
  if (fullGrant) {
    const grant = fixture.model.getGrant(fixture.key.grantId);
    assert.deepEqual([fixture.originalCounts.funding, fixture.originalCounts.grants, fixture.originalCounts.executions],
      [1, 1, 100]);
    assert.deepEqual([grant.consumedUnits, grant.heldUnits, grant.availableUnits], [100, 0, 0]);
    await compareFullHistory(fixture, grant, lastLost, payer, trace);
    assert.deepEqual(payer.file.meta, before.meta);
    assert.deepEqual(payer.rows, before.rows);
    assert.equal(row.envelope, initial);
    assert.deepEqual(fixture.model.exportState(), state);
    assert.equal(payer.rows.original_service_requests.length, 100);
    assert.equal(payer.rows.original_dispatch_intents.length, 100);
    assert.equal(payer.rows.original_response_observations.length, lastLost ? 99 : 100);
    assert.equal(payer.rows.original_response_observations.some(row =>
      row.grant_id === fixture.key.grantId && row.request_id === fixture.key.requestId), !lastLost);
  }
  cases.push({ id: scenario, status: 'PASS' });
}

console.log(JSON.stringify({
  qualification: 'RECORDED_FUNDING_MEMORY', passed: cases.length, failed: 0, cases,
  nativeExecutions: 0, SQLite: 0, SDK: 0, keys: 0, signatures: 0, sockets: 0, nodeChildren: 0,
  nonceSearches: 0, actualPrepare: 0, pairedStoresWithMemoryPortsOnly: true,
  nativeReopenAcceptance: 'NOT_ESTABLISHED',
}));
