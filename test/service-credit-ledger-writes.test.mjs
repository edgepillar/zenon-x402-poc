// Real store code with declared in-memory file and database ports.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { captureOriginalServiceRequestCustody } from '../src/service-credit-original-request-custody-contract.js';
import { captureApiCreditRecordedResultInspection } from '../src/api-credit-recorded-result-inspection.js';
import { InMemoryServiceCreditModel, SERVICE_CREDIT_MODEL_VERSION } from '../src/service-credit-model.js';
import { Store, hashes, deriveCost, configuration, storedEnvelope, useDatabase }
  from '../qualification/service-credit-ledger-memory.fixture.mjs';

function durableStore(t, inode, testHooks = {}, { capacity = 100, row } = {}) {
  const start = 2_000_000_000_000;
  const digest = value => 'sha256:' + value.repeat(64);
  const offer = {
    modelVersion: SERVICE_CREDIT_MODEL_VERSION, costPolicyId: 'fixed',
    providerId: 'provider', serviceId: 'service', resourceId: 'resource',
    resourceBinding: digest('e'), offerId: 'offer', offerVersion: 1,
    fundingPolicyId: 'funding', fundingPolicyVersion: 1,
  };
  const { modelVersion, costPolicyId, ...scope } = offer;
  const model = new InMemoryServiceCreditModel({ deriveCost, now: () => start });
  model.registerOffer(offer);
  const activation = {
    ...scope, activationVersion: 1, authorityProfileId: 'authority.mock.reference',
    authorityProfileVersion: 1, verifierVersion: 1, authorityRecordDigest: digest('d'),
    sourceSettlementId: 'settlement', transactionId: 'mocktx:' + '1'.repeat(64),
    holderId: 'holder', capabilityCommitment: digest('a'), totalUnits: 125, expiresAt: start + 10_000,
    scheme: 'exact', paymentFlow: 'upfront', network: 'zenon:mock',
    chainProfile: { version: 1, chainIdentifier: String(Number.MAX_SAFE_INTEGER), genesisMomentumHash: '0'.repeat(64) },
    asset: 'zts1mockasset', amount: '1', payee: 'payee', payer: 'holder',
    paymentResourceDigest: digest('4'), paymentRequirementDigest: digest('2'),
    paymentIntentDigest: digest('1'), grantFundingCommitment: digest('3'),
    evidenceState: 'MOMENTUM_INCLUDED',
    confirmationPolicy: { policyId: 'mock.momentum-included', policyVersion: 1, minimumConfirmations: 1 },
  };
  const expectedGrant = model.activateGrantFromTrustedRecord(activation);
  const { grantId } = expectedGrant;

  const trace = useDatabase({ readOnly: false, state: model.exportState(), compoundWrites: true, row });
  const calls = { now: 0, price: 0 };
  let time = start;
  const config = {
    ...configuration('durable-' + inode, inode),
    testHooks,
    now() { calls.now++; return time; },
    deriveCost(context) { calls.price++; return deriveCost(context); },
  };
  const store = Store.openExisting(config);
  t.after(() => store.close());
  store.initializeDurableExecution({
    expectedRevision: 0, ledgerId: 'ledger.local', capacity,
    policy: { policyId: 'execution.fixed', policyVersion: 1, maxDurationMs: 5_000 },
  });
  function runInput(id) {
    const request = {
      modelVersion: SERVICE_CREDIT_MODEL_VERSION, grantId, requestId: `request.${id}`,
      method: 'POST', routeId: 'service-credit.execute.v1',
      canonicalBodyDigest: 'sha256:' + createHash('sha256').update('').digest('hex'),
      selectedContentType: 'application/json', maxCostUnits: 1,
    };
    return { request, selectedDurationMs: 1_000 };
  }
  const prepare = (expectedRevision, id) => store.prepareDurableExecution({ expectedRevision, ...runInput(id) });
  return { store, trace, calls, prepare, runInput, config, advance(ms) { time += ms; } };
}

// Use the actual committed request and execution from the in-memory store.
// Payer history and backend admission are declared, with no local response.
function inspectStoredResponse(store, request) {
  const { grantId, requestId } = request;
  const funding = Object.freeze({
    paymentHash: '1'.repeat(64), network: 'zenon:mock', fundingResourceUrl: 'https://provider.example/fund',
  });
  const original = captureOriginalServiceRequestCustody({
    originalRequestJson: JSON.stringify(request), originalBodyBase64: '',
    serviceResourceUrl: new URL('/service-credit/v1/execute', funding.fundingResourceUrl).href,
  }, funding);
  const stored = store.getOriginalRequestExecutionSnapshot(request);
  return captureApiCreditRecordedResultInspection(Object.freeze({
    status: 'CLIENT_RECONCILIATION_REQUIRED',
    authority: 'NONE', mayStartPayment: false, maySignPayment: false, mayDispatchService: false,
    deliveryConfirmed: false, serviceDelivery: 'NOT_ESTABLISHED',
    local: Object.freeze({ original, funding, responseObservation: null, responseStatus: 'NOT_OBSERVED' }),
    backend: Object.freeze({
      status: 'CACHED_SUCCESS', revision: stored.revision, originalRequest: stored.request,
      execution: stored.execution, cachedResult: stored.request.cachedResult,
      executionAuthorized: false, paymentAuthorized: false, signingAuthorized: false, deliveryStatus: 'NOT_ESTABLISHED',
    }),
  }), Object.freeze({
    requestKey: Object.freeze({ grantId, requestId }), fundingResourceUrl: funding.fundingResourceUrl,
    expectedCheckpointPins: Object.freeze({ binding: Object.freeze({ paymentHash: funding.paymentHash }) }),
  }));
}

test('100 durable calls validate each read and each changed ledger once, including exact replay', t => {
  const { store, calls, prepare, runInput, trace, config } = durableStore(t, 251n);
  const restores = t.mock.method(InMemoryServiceCreditModel, 'fromState').mock;
  function countRestores() {
    const count = restores.callCount();
    restores.resetCalls();
    return count;
  }
  const counts = { prepare: 0, fence: 0, complete: 0 };
  const initialHashes = hashes.resultHashes;
  let revision = 1;
  for (let id = 1; id <= 100; id++) {
    const start = hashes.resultHashes;
    const earlier = id - 1;
    const prepared = prepare(revision, id);
    assert.equal(hashes.resultHashes - start, earlier);
    counts.prepare += countRestores();
    const { executionId } = prepared.execution;
    const fenced = store.persistDurableExecutionFence({ expectedRevision: prepared.revision, executionId });
    assert.equal(hashes.resultHashes - start, 2 * earlier);
    counts.fence += countRestores();
    const completed = store.completeDurableExecution({
      expectedRevision: fenced.revision, executionId,
      cachedResult: { statusCode: 200, contentType: 'application/json', resultCode: `completed.${id}` },
    });
    counts.complete += countRestores();
    assert.equal(hashes.resultHashes - start, 3 * earlier + 2);
    assert.equal(completed.winner, 'SUCCEEDED');
    revision = completed.revision;
  }
  assert.equal(revision, 301);
  // Three fresh reads per original. Each validates every earlier success.
  // Completion also hashes its input and the new linked result independently.
  assert.equal(hashes.resultHashes - initialHashes, 3 * 100 * 99 / 2 + 2 * 100);
  const replay = prepare(revision, 1);
  assert.equal(replay.disposition, 'UNCHANGED');
  const repeated = store.completeDurableExecution({
    expectedRevision: revision, executionId: replay.execution.executionId,
    cachedResult: { statusCode: 200, contentType: 'application/json', resultCode: 'completed.1' },
  });
  assert.equal(repeated.disposition, 'UNCHANGED');
  assert.equal(repeated.revision, revision);
  assert.equal(repeated.request.cachedResult.resultCode, 'completed.1');
  const replays = countRestores();
  assert.throws(() => store.completeDurableExecution({
    expectedRevision: revision, executionId: replay.execution.executionId,
    cachedResult: { statusCode: 200, contentType: 'application/json', resultCode: 'completed.2' },
  }), { code: 'SERVICE_CREDIT_STORE_EXECUTION_CONFLICT' });
  assert.equal(trace.at(-1), 'ROLLBACK');
  const snapshot = store.getDurableLedgerSnapshot();
  const { ledger, execution } = snapshot;
  assert.equal(ledger.revision, revision);
  assert.equal(ledger.state.grants.length, 1);
  assert.equal(ledger.state.requests.length, 100);
  assert.equal(execution.executionState.executions.length, 100);
  const [grant] = ledger.state.grants;
  assert.deepEqual([grant.availableUnits, grant.heldUnits, grant.consumedUnits], [25, 0, 100]);
  assert.deepEqual(calls, { now: 300, price: 100 });
  assert.equal(trace.filter(event => event === 'update').length, 301);
  assert.deepEqual({ ...counts, replays }, { prepare: 200, fence: 100, complete: 200, replays: 2 });
  store.close();
  const reopened = Store.openExisting(config);
  t.after(() => reopened.close());
  const readStart = trace.length;
  for (let id = 100; id > 0; id--) {
    const inspected = inspectStoredResponse(reopened, runInput(id).request);
    assert.equal(inspected.requestId, `request.${id}`);
    assert.equal(inspected.cachedResult.resultCode, `completed.${id}`);
    assert.equal(inspected.source, 'BACKEND_CACHE');
    assert.equal(inspected.responseJson, null);
    assert.equal(inspected.localReconciliationRequired, true);
    assert.equal(inspected.mayDispatchService, false);
  }
  assert.equal(trace.slice(readStart).filter(event => event === 'BEGIN').length, 100);
  assert.equal(trace.slice(readStart).includes('BEGIN IMMEDIATE'), false);
  assert.equal(trace.slice(readStart).includes('update'), false);
  assert.deepEqual(reopened.getDurableLedgerSnapshot(), snapshot);
  assert.deepEqual(calls, { now: 300, price: 100 });
});

test('a retained execution cannot authorize a changed cached result in the proposed write', t => {
  const { store, trace, prepare } = durableStore(t, 285n);
  const first = prepare(1, 'middle');
  const { executionId } = first.execution;
  const fenced = store.persistDurableExecutionFence({ expectedRevision: first.revision, executionId });
  const completed = store.completeDurableExecution({
    expectedRevision: fenced.revision, executionId,
    cachedResult: { statusCode: 200, contentType: 'application/json', resultCode: 'first' },
  });
  const before = store.getDurableLedgerSnapshot();
  // Inject a valid model export with a different prior result after inserting
  // a new request ahead of it. Only the execution link contradicts that result.
  const original = InMemoryServiceCreditModel.prototype.exportState;
  let injected = false;
  const exporter = t.mock.method(InMemoryServiceCreditModel.prototype, 'exportState', function () {
    const state = original.call(this);
    if (injected || state.requests.length !== 2) return state;
    const altered = structuredClone(state);
    assert.equal(altered.requests[1].requestId, 'request.middle');
    altered.requests[1].cachedResult.resultCode = 'other';
    injected = true;
    return altered;
  });
  try {
    assert.throws(() => prepare(completed.revision, 'ahead'), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
    assert.equal(injected, true);
    assert.deepEqual(trace.slice(-2), ['BEGIN IMMEDIATE', 'ROLLBACK']);
  } finally { exporter.mock.restore(); }
  assert.deepEqual(store.getDurableLedgerSnapshot(), before);
  assert.equal(prepare(completed.revision, 'ahead').disposition, 'APPLIED');
});

test('a new writer transaction rechecks old results even at the same revision', t => {
  const { store, config, prepare, runInput, calls } = durableStore(t, 286n);
  const first = prepare(1, 'first');
  const { executionId } = first.execution;
  const fenced = store.persistDurableExecutionFence({ expectedRevision: first.revision, executionId });
  store.completeDurableExecution({
    expectedRevision: fenced.revision, executionId,
    cachedResult: { statusCode: 200, contentType: 'application/json', resultCode: 'first' },
  });
  const { ledger, execution } = store.getDurableLedgerSnapshot();
  store.close();
  const effects = { ...calls };
  const changed = structuredClone(ledger.state);
  changed.requests[0].cachedResult.resultCode = 'other';
  const replacement = storedEnvelope(changed, execution.executionState, execution.revision);
  let replace = false;
  const trace = useDatabase({
    readOnly: false, compoundWrites: true, state: ledger.state, ...execution,
    observe: text => replace ? replacement : text,
  });
  const writer = Store.openExisting(config);
  try {
    const replay = { expectedRevision: execution.revision, ...runInput('first') };
    assert.equal(writer.prepareDurableExecution(replay).disposition, 'UNCHANGED');
    replace = true;
    assert.throws(() => writer.prepareDurableExecution({
      expectedRevision: execution.revision, ...runInput('second'),
    }), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
    assert.deepEqual(trace.slice(-2), ['BEGIN IMMEDIATE', 'ROLLBACK']);
    assert.ok(!trace.includes('update'));
    assert.deepEqual(calls, effects);
    replace = false;
    assert.equal(writer.prepareDurableExecution(replay).request.cachedResult.resultCode, 'first');
  } finally { writer.close(); }
});

test('grant expiry compares the prior envelope and preserves the charged execution on a missed write', t => {
  const { store, config, prepare, advance, calls, runInput } = durableStore(t, 287n);
  const first = prepare(1, 'metered');
  const { executionId } = first.execution;
  const fence = store.persistDurableExecutionFence({ expectedRevision: first.revision, executionId });
  const cachedResult = { statusCode: 200, contentType: 'application/json', resultCode: 'first' };
  store.completeDurableExecution({ expectedRevision: fence.revision, executionId, cachedResult });
  const before = store.getDurableLedgerSnapshot();
  const { grantId } = before.ledger.state.grants[0];
  store.close();
  advance(10_000);
  for (const missUpdate of [true, false]) {
    const trace = useDatabase({
      readOnly: false, compoundWrites: true, state: before.ledger.state, ...before.execution, missUpdate,
    });
    const writer = Store.openExisting(config);
    try {
      const start = hashes.resultHashes;
      if (missUpdate) {
        assert.throws(() => writer.getGrant(grantId), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
        assert.deepEqual(trace.slice(-2), ['BEGIN IMMEDIATE', 'ROLLBACK']);
        assert.deepEqual(writer.getDurableLedgerSnapshot(), before);
        continue;
      }
      assert.equal(writer.getGrant(grantId).lifecycle, 'EXPIRED');
      assert.equal(hashes.resultHashes - start, 1);
      assert.deepEqual(trace.slice(-3), ['BEGIN IMMEDIATE', 'update', 'COMMIT']);
      const after = writer.getDurableLedgerSnapshot();
      assert.equal(after.ledger.revision, before.ledger.revision + 1);
      assert.equal(after.ledger.state.grants[0].consumedUnits, 1);
      assert.equal(after.ledger.state.grants[0].lifecycle, 'EXPIRED');
      assert.deepEqual(after.execution.executionState, before.execution.executionState);
      assert.deepEqual(inspectStoredResponse(writer, runInput('metered').request).cachedResult, cachedResult);
      assert.equal(calls.price, 1);
    } finally { writer.close(); }
  }
});
