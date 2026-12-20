// Real store code with declared in-memory file and database ports.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { ISSUED_RECEIPT_COST_POLICY, issuedExecutionReceiptCode } from '../src/service-credit-execution-receipt.js';
import { captureOriginalServiceRequestCustody } from '../src/service-credit-original-request-custody-contract.js';
import { captureApiCreditRecordedResultInspection } from '../src/api-credit-recorded-result-inspection.js';
import { InMemoryServiceCreditModel, SERVICE_CREDIT_MODEL_VERSION } from '../src/service-credit-model.js';
import { exerciseHolderOverlap } from '../qualification/service-credit-holder-isolation.fixture.mjs';
import { exerciseLastUnitOverlap } from '../qualification/service-credit-last-unit.fixture.mjs';
import { Store, hashes, encodings, durableStore, ledgerState, configuration, storedEnvelope, useDatabase, allocation, files, deriveCost }
  from '../qualification/service-credit-ledger-memory.fixture.mjs';

function withFreshLedger(run) {
  const path = '/declared/new-ledger.sqlite';
  const options = { allowedRoot: '/declared', databasePath: path, deriveCost };
  const trace = useDatabase({ readOnly: false });
  Object.assign(allocation, { path, size: 0n, events: [] });
  const allocate = name => {
    assert.equal(name, path);
    assert.equal(files.has(path), false);
    files.set(path, 701n);
    return '1:701:1';
  };
  try { run(options, allocate, trace); }
  finally {
    for (const suffix of ['', '-journal', '-shm', '-wal']) files.delete(path + suffix);
    for (const key of Object.keys(allocation)) delete allocation[key];
  }
}

test('the owner registers the empty ledger before its first transaction and parent sync', () => {
  withFreshLedger((options, allocate, trace) => {
    const path = options.databasePath;
    const store = Store.createWithAllocator(options, name => {
      assert.deepEqual(trace, []);
      const receipt = allocate(name);
      assert.throws(() => Store.openExisting(options), { code: 'SERVICE_CREDIT_STORE_QUARANTINED' });
      assert.throws(() => Store.createWithAllocator(options, allocate), { code: 'SERVICE_CREDIT_STORE_QUARANTINED' });
      return receipt;
    });
    assert.deepEqual(allocation.events, [
      ['open', path, 14], ['sync', path], ['close', path],
      ['open', '/declared', 3], ['sync', '/declared'], ['close', '/declared'],
    ]);
    assert.deepEqual(trace.filter(item => ['BEGIN IMMEDIATE', 'initialize', 'COMMIT'].includes(item)),
      ['BEGIN IMMEDIATE', 'initialize', 'COMMIT']);
    store.close();
    assert.equal(trace.at(-1), 'close');
  });
});

test('occupied names and sidecars refuse the owner before it can allocate', () => {
  for (const suffix of ['', '-journal', '-shm', '-wal']) withFreshLedger((options, _, trace) => {
    let calls = 0;
    files.set(options.databasePath + suffix, 9n);
    assert.throws(() => Store.createWithAllocator(options, () => calls++), { code: 'SERVICE_CREDIT_STORE_UNSAFE_FILE' });
    assert.equal(calls, 0);
    assert.deepEqual(trace, []);
  });
});

test('a managed ledger requires a synchronous direct capability and excludes test hooks', () => {
  withFreshLedger((options, allocate, trace) => {
    let calls = 0;
    for (const fn of [async () => calls++, function* () {}, new Proxy(() => calls++, {})]) {
      assert.throws(() => Store.createWithAllocator(options, fn));
    }
    assert.throws(() => Store.createWithAllocator({ ...options, testHooks: {} }, allocate));
    assert.equal(calls, 0);
    assert.equal(files.has(options.databasePath), false);
    assert.deepEqual(trace, []);
  });
});

test('wrong receipt, nonempty file and callback failure preserve the allocation without opening it', () => {
  for (const fault of ['receipt', 'size', 'exception', 'sidecar']) withFreshLedger((options, allocate, trace) => {
    assert.throws(() => Store.createWithAllocator(options, name => {
      const receipt = allocate(name);
      if (fault === 'size') allocation.size = 1n;
      if (fault === 'exception') throw new Error('private detail');
      if (fault === 'sidecar') files.set(name + '-wal', 702n);
      return fault === 'receipt' ? '1:701:2' : receipt;
    }), { code: 'SERVICE_CREDIT_STORE_UNSAFE_FILE' });
    assert.equal(files.get(options.databasePath), 701n);
    assert.deepEqual(allocation.events, []);
    assert.deepEqual(trace, []);
  });
});

test('managed ledger rejects a replaced parent, foreign device, owner, extra link or unsafe mode', () => {
  for (const attributes of [null, { dev: 2n }, { uid: -1n }, { nlink: 2n }, { mode: 0o640n }, { mode: 0o4600n }]) {
    withFreshLedger((options, allocate, trace) => {
      assert.throws(() => Store.createWithAllocator(options, name => {
        const receipt = allocate(name);
        if (attributes === null) allocation.directoryInode = 99n;
        else allocation.attributes = attributes;
        return attributes?.dev ? '2:701:1' : receipt;
      }), { code: 'SERVICE_CREDIT_STORE_UNSAFE_FILE' });
      assert.deepEqual(allocation.events, []);
      assert.deepEqual(trace, []);
    });
  }
});

test('ledger descriptor drift or sync failure closes once before any database constructor', () => {
  for (const fault of ['drift', 'failSync']) withFreshLedger((options, allocate, trace) => {
    allocation[fault] = true;
    assert.throws(() => Store.createWithAllocator(options, allocate), { code: 'SERVICE_CREDIT_STORE_UNSAFE_FILE' });
    assert.deepEqual(allocation.events.filter(([op]) => op === 'close'), [['close', options.databasePath]]);
    assert.deepEqual(trace, []);
  });
});

test('a ledger sidecar appearing during open closes the database before any statement', () => {
  withFreshLedger((options, allocate, trace) => {
    allocation.onOpen = () => files.set(options.databasePath + '-journal', 702n);
    assert.throws(() => Store.createWithAllocator(options, allocate), { code: 'SERVICE_CREDIT_STORE_UNSAFE_FILE' });
    assert.deepEqual(trace, [['open', options.databasePath], 'close']);
  });
});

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

test('the maximum offer count rolls back excess admission and preserves replay', () => {
  const config = { ...configuration('full-offers', 250n), maxOffers: 10_000 };
  const offers = Array.from({ length: config.maxOffers }, (_, index) => ({
    modelVersion: SERVICE_CREDIT_MODEL_VERSION,
    providerId: 'provider', serviceId: 'service', resourceId: 'resource',
    resourceBinding: 'sha256:' + 'a'.repeat(64),
    offerId: 'offer', offerVersion: index + 1,
    costPolicyId: 'cost', fundingPolicyId: 'funding', fundingPolicyVersion: 1,
  }));
  const row = {};
  const trace = useDatabase({ readOnly: false, compoundWrites: true, row, state: { ...ledgerState, offers } });
  const original = row.envelope;
  const store = Store.openExisting(config);
  try {
    const last = offers.at(-1);
    const start = trace.length;
    assert.throws(() => store.registerOffer({ ...last, offerVersion: config.maxOffers + 1 }),
      { code: 'SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED' });
    assert.deepEqual(store.registerOffer(last), last);
    assert.equal(row.envelope, original);
    assert.ok(!trace.includes('update'));
    assert.deepEqual(trace.slice(start).filter(value => /^(?:BEGIN|COMMIT|ROLLBACK)/u.test(value)),
      ['BEGIN IMMEDIATE', 'ROLLBACK', 'BEGIN IMMEDIATE', 'COMMIT']);
  } finally {
    store.close();
  }
});

test('a configured grant limit preserves the original grant and conflict result', t => {
  const { config, store, trace, activation } = durableStore(t, 252n);
  const before = store.getDurableLedgerSnapshot();
  const grant = store.getGrant(before.ledger.state.grants[0].grantId);
  store.close();
  const full = Store.openExisting({ ...config, maxGrants: 1 });
  try {
    const start = trace.length;
    assert.throws(() => full.activateGrantFromTrustedRecord({
      ...activation, sourceSettlementId: 'another', transactionId: 'mocktx:' + '2'.repeat(64),
      capabilityCommitment: 'sha256:' + 'b'.repeat(64),
    }), { code: 'SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED' });
    assert.deepEqual(trace.slice(start), ['BEGIN IMMEDIATE', 'ROLLBACK']);
    assert.throws(() => full.activateGrantFromTrustedRecord({ ...activation, totalUnits: 101 }),
      { code: 'GRANT_IDENTITY_CONFLICT' });
    assert.deepEqual(full.activateGrantFromTrustedRecord(activation), grant);
    assert.deepEqual(full.getDurableLedgerSnapshot(), before);
    assert.ok(!trace.slice(start).includes('update'));
  } finally {
    full.close();
  }
});

test('100 durable calls validate execution links without restoring the model for unchanged fences', t => {
  const row = {};
  const { store, calls, prepare, runInput, trace, config } = durableStore(t, 251n, {}, { row });
  const writes = createHash('sha256');
  const recordWrite = () => writes.update(createHash('sha256').update(row.envelope).digest());
  const restores = t.mock.method(InMemoryServiceCreditModel, 'fromState').mock;
  function countRestores() {
    const count = restores.callCount();
    restores.resetCalls();
    return count;
  }
  const counts = { prepare: 0, fence: 0, complete: 0 };
  const initialHashes = hashes.resultHashes;
  const initialChecksums = hashes.physicalChecksums;
  const initialFingerprints = hashes.fingerprints;
  let revision = 1;
  for (let id = 1; id <= 100; id++) {
    const start = hashes.resultHashes;
    const encodedBefore = encodings.records;
    const requestsBefore = encodings.requests;
    const prepared = prepare(revision, id);
    assert.equal(hashes.resultHashes, start);
    // The row is reread and all results rechecked. Only the new execution
    // needs encoding, even when request.10 moves request.2 and its peers.
    assert.equal(encodings.records - encodedBefore, 1);
    assert.equal(encodings.requests - requestsBefore, 1);
    counts.prepare += countRestores();
    recordWrite();
    const { executionId } = prepared.execution;
    const fenced = store.persistDurableExecutionFence({ expectedRevision: prepared.revision, executionId });
    assert.equal(hashes.resultHashes, start);
    // Fence and completion each read the full current history and
    // replace one record with a different object under the same ID.
    assert.equal(encodings.records - encodedBefore, 2);
    // A normal fence keeps the entire prior ledger, including the new request.
    assert.equal(encodings.requests - requestsBefore, 1);
    counts.fence += countRestores();
    recordWrite();
    const completed = store.completeDurableExecution({
      expectedRevision: fenced.revision, executionId,
      cachedResult: { statusCode: 200, contentType: 'application/json', resultCode: `completed.${id}` },
    });
    assert.equal(encodings.records - encodedBefore, 3);
    assert.equal(encodings.requests - requestsBefore, 2);
    counts.complete += countRestores();
    recordWrite();
    assert.equal(hashes.resultHashes - start, 2);
    assert.equal(completed.winner, 'SUCCEEDED');
    revision = completed.revision;
  }
  assert.equal(revision, 301);
  // All 300 envelopes in order, measured before the fence change at 6d4d417d.
  assert.equal(writes.digest('hex'), '7cab0c0b1cb06d9d3cb3a1e77f9d648308594f02f155244868f31acba267447d');
  // Each read checks the full row. Only completion needs new result
  // commitments, for the input and the new linked result independently.
  assert.equal(hashes.resultHashes - initialHashes, 2 * 100);
  // The first preparation has no confirmed ranges yet. Every replacement
  // still gets its own checksum and every live row gets a fingerprint.
  assert.equal(hashes.physicalChecksums - initialChecksums, 301);
  assert.equal(hashes.fingerprints - initialFingerprints, 600);
  const beforeReplay = encodings.records;
  const requestsBeforeReplay = encodings.requests;
  const replay = prepare(revision, 1);
  assert.equal(replay.disposition, 'UNCHANGED');
  const repeated = store.completeDurableExecution({
    expectedRevision: revision, executionId: replay.execution.executionId,
    cachedResult: { statusCode: 200, contentType: 'application/json', resultCode: 'completed.1' },
  });
  assert.equal(repeated.disposition, 'UNCHANGED');
  assert.equal(repeated.revision, revision);
  assert.equal(repeated.request.cachedResult.resultCode, 'completed.1');
  assert.equal(encodings.records - beforeReplay, 0);
  assert.equal(encodings.requests - requestsBeforeReplay, 0);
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
  assert.deepEqual({ ...counts, replays }, { prepare: 200, fence: 0, complete: 200, replays: 2 });
  store.close();
  countRestores();
  const hashesBeforeOpen = hashes.resultHashes;
  const beforeReopen = encodings.records;
  const beforeRequests = encodings.requests;
  const reopened = Store.openExisting(config);
  t.after(() => reopened.close());
  assert.equal(hashes.resultHashes - hashesBeforeOpen, 100);
  assert.equal(countRestores(), 1);
  assert.equal(encodings.records - beforeReopen, 100);
  assert.equal(reopened.prepareDurableExecution({ expectedRevision: revision, ...runInput(1) }).disposition, 'UNCHANGED');
  assert.equal(encodings.records - beforeReopen, 100);
  assert.equal(countRestores(), 1);
  assert.equal(encodings.requests - beforeRequests, 100);
  assert.equal(hashes.resultHashes - hashesBeforeOpen, 100);
  const beforeInspection = [hashes.resultHashes, encodings.records, encodings.requests];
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
  assert.equal(countRestores(), 0);
  assert.deepEqual([hashes.resultHashes, encodings.records, encodings.requests], beforeInspection);
  assert.deepEqual(reopened.getDurableLedgerSnapshot(), snapshot);
  assert.deepEqual(calls, { now: 300, price: 100 });
});

test('encoding reuse stops at an independently copied request even with identical fields', t => {
  const { store, runInput, prepare } = durableStore(t, 654n);
  let revision = 1;
  for (const id of ['before', 'first', 'last']) revision = completeLive(store, revision, runInput(id), id);
  const original = InMemoryServiceCreditModel.prototype.exportState;
  let copied = false;
  const exporter = t.mock.method(InMemoryServiceCreditModel.prototype, 'exportState', function () {
    const state = original.call(this);
    if (copied || state.requests.length !== 4) return state;
    copied = true;
    const rows = [...state.requests];
    assert.equal(rows[1].requestId, 'request.first');
    rows[1] = Object.freeze({ ...rows[1] });
    return Object.freeze({ ...state, requests: Object.freeze(rows) });
  });
  try {
    const start = encodings.requests;
    assert.equal(prepare(revision, 'next').disposition, 'APPLIED');
    assert.ok(copied);
    // The copied row and the insertion must both be encoded.
    assert.equal(encodings.requests - start, 2);
  } finally { exporter.mock.restore(); }
  const { grantId, requestId } = runInput('first').request;
  assert.equal(store.getRequest({ grantId, requestId }).cachedResult.resultCode, 'first');
});

test('a peer result requires a committed validation before reuse by another writer', t => {
  let refuse = false;
  const { store, prepare, trace, config, runInput, calls } = durableStore(t, 864n, {
    beforeCommit({ operation }) {
      if (refuse && operation === 'prepareDurableExecution') throw Error('declared rollback');
    },
  }, { legacyRelease: true });
  // The earlier released request has no execution and sorts between these keys.
  const first = completeLive(store, 1, runInput('middle'), 'kept');
  const peer = Store.openExisting(config);
  t.after(() => peer.close());
  const revision = completeLive(peer, first, runInput('ahead'), 'added');
  const effects = { ...calls };
  const start = hashes.resultHashes;
  const checksums = hashes.physicalChecksums;
  refuse = true;
  assert.throws(() => prepare(revision, 'middle'), { code: 'SERVICE_CREDIT_STORE_CALLBACK_FAILED' });
  assert.deepEqual(trace.slice(-2), ['BEGIN IMMEDIATE', 'ROLLBACK']);
  assert.equal(hashes.resultHashes - start, 2);
  assert.equal(hashes.physicalChecksums - checksums, 1);
  refuse = false;
  assert.equal(prepare(revision, 'middle').request.cachedResult.resultCode, 'kept');
  assert.equal(hashes.resultHashes - start, 4);
  assert.equal(hashes.physicalChecksums - checksums, 2);
  assert.equal(prepare(revision, 'ahead').request.cachedResult.resultCode, 'added');
  assert.equal(hashes.resultHashes - start, 4);
  assert.equal(hashes.physicalChecksums - checksums, 2);
  assert.deepEqual(calls, effects);
});

test('the restored result must still match the fresh committed bytes before pricing', t => {
  const row = {};
  const { store, runInput, calls, trace, prepare } = durableStore(t, 865n, {}, { row });
  const first = completeLive(store, 1, runInput('one'), 'first');
  const revision = completeLive(store, first, runInput('two'), 'second');
  const committed = row.envelope;
  const before = { ...calls };
  const restore = InMemoryServiceCreditModel.fromState;
  // Simulate a different but otherwise valid ledger at the model boundary.
  // Change the parsed input and the resulting model together so comparing
  // those two alone cannot detect the difference.
  const injected = t.mock.method(InMemoryServiceCreditModel, 'fromState', (options, input) => {
    input.requests[0].cachedResult = { ...input.requests[1].cachedResult };
    return restore(options, input);
  });
  try {
    assert.throws(() => prepare(revision, 'three'), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
    assert.equal(injected.mock.callCount(), 1);
    assert.deepEqual(trace.slice(-2), ['BEGIN IMMEDIATE', 'ROLLBACK']);
    assert.equal(row.envelope, committed);
    assert.deepEqual(calls, before);
  } finally { injected.mock.restore(); }
  assert.equal(prepare(revision, 'one').request.cachedResult.resultCode, 'first');
  assert.equal(prepare(revision, 'two').request.cachedResult.resultCode, 'second');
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
    const encoded = encodings.requests;
    assert.throws(() => prepare(completed.revision, 'ahead'), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
    // Both the insertion and the changed result must be encoded.
    assert.equal(encodings.requests - encoded, 2);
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
      assert.equal(hashes.resultHashes, start);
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

test('a denied preparation commits expiry once before a peer or reopened writer sees an earlier clock', t => {
  const { store, config, calls, trace, prepare, runInput, advance } = durableStore(t, 761n);
  const peer = Store.openExisting(config);
  t.after(() => peer.close());
  const before = store.getDurableLedgerSnapshot();
  advance(10_000);
  const denied = { code: 'GRANT_NOT_ACTIVE' };
  assert.throws(() => prepare(1, 'late'), denied);
  assert.deepEqual(trace.slice(-3), ['BEGIN IMMEDIATE', 'update', 'COMMIT']);
  const after = store.getDurableLedgerSnapshot();
  assert.equal(after.ledger.revision, 2);
  const expected = structuredClone(before.ledger.state);
  expected.grants[0].lifecycle = 'EXPIRED';
  assert.deepEqual(after.ledger.state, expected);
  assert.deepEqual(after.execution.executionState, before.execution.executionState);
  advance(-1);
  const submit = (writer, expectedRevision) =>
    writer.prepareDurableExecution({ expectedRevision, ...runInput('peer') });
  assert.equal(submit(peer, 1).disposition, 'STALE');
  assert.deepEqual(calls, { now: 1, price: 0 });
  assert.throws(() => submit(peer, 2), denied);
  peer.close();
  store.close();
  const reopened = Store.openExisting(config);
  t.after(() => reopened.close());
  assert.throws(() => submit(reopened, 2), denied);
  assert.deepEqual(reopened.getDurableLedgerSnapshot(), after);
  assert.equal(trace.filter(event => event === 'update').length, 2); // Initialization and expiry.
  assert.deepEqual(calls, { now: 3, price: 0 });
});

test('expiry after a charge preserves replay and leaves a different active grant usable', async t => {
  const { createDurableServiceCreditExecutionOwner } = await import('../src/service-credit-durable-execution-owner.js');
  const { store, runInput, calls, activation, advance } = durableStore(t, 762n);
  const other = store.activateGrantFromTrustedRecord({
    ...activation, holderId: 'other', payer: 'other', capabilityCommitment: 'sha256:' + 'b'.repeat(64),
    sourceSettlementId: 'other.settlement', transactionId: 'mocktx:' + '2'.repeat(64),
    expiresAt: activation.expiresAt + 1_000,
  });
  let executions = 0;
  const owner = createDurableServiceCreditExecutionOwner({
    store, deadlineRuntime: { monotonicNowNs: () => 0n, schedule: wake => wake, cancel() {} },
    execute() { return Object.freeze({ resultCode: 'completed.' + ++executions }); },
  });
  try {
    const input = runInput('first');
    const first = await owner.run(input);
    assert.equal(first.status, 'SUCCEEDED');
    const before = store.getDurableLedgerSnapshot();
    advance(10_000);
    const refusal = { code: 'SERVICE_CREDIT_DURABLE_OWNER_OPERATION_FAILED' };
    await assert.rejects(owner.run(runInput('late')), refusal);
    const after = store.getDurableLedgerSnapshot();
    assert.equal(after.ledger.revision, before.ledger.revision + 1);
    assert.deepEqual(after.execution.executionState, before.execution.executionState);
    assert.deepEqual(after.ledger.state.requests, before.ledger.state.requests);
    advance(-1);
    await assert.rejects(owner.run(runInput('late')), refusal);
    assert.deepEqual(await owner.run(input), { status: 'CACHED_SUCCESS', cachedResult: first.cachedResult });
    assert.equal(executions, 1);
    assert.equal(calls.price, 1);
    assert.deepEqual(store.getDurableLedgerSnapshot(), after);
    const second = runInput('late');
    second.request.grantId = other.grantId;
    assert.equal((await owner.run(second)).status, 'SUCCEEDED');
    assert.equal(executions, 2);
    assert.equal(calls.price, 2);
    for (const grant of store.load().state.grants) {
      assert.equal(grant.lifecycle, grant.grantId === other.grantId ? 'ACTIVE' : 'EXPIRED');
      assert.deepEqual([grant.availableUnits, grant.heldUnits, grant.consumedUnits], [124, 0, 1]);
    }
  } finally { await owner.close(); }
});

test('a failed expiry comparison rolls back instead of acknowledging a denial', t => {
  const { store, config, runInput, advance, calls } = durableStore(t, 763n);
  const before = store.getDurableLedgerSnapshot();
  store.close();
  const trace = useDatabase({
    readOnly: false, compoundWrites: true, state: before.ledger.state, ...before.execution, missUpdate: true,
  });
  const writer = Store.openExisting(config);
  t.after(() => writer.close());
  advance(10_000);
  assert.throws(() => writer.prepareDurableExecution({ ...runInput('late'), expectedRevision: 1 }),
    { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  assert.deepEqual(trace.slice(-2), ['BEGIN IMMEDIATE', 'ROLLBACK']);
  assert.deepEqual(writer.getDurableLedgerSnapshot(), before);
  assert.deepEqual(calls, { now: 1, price: 0 });
});

test('an unconfirmed expiry commit holds the owner and leaves no request to resume', async t => {
  const { createDurableServiceCreditExecutionOwner } = await import('../src/service-credit-durable-execution-owner.js');
  const { store, config, runInput, advance, calls } = durableStore(t, 764n, {
    afterCommit({ operation, changed }) {
      if (operation === 'prepareDurableExecution' && changed) throw new Error('lost acknowledgement');
    },
  });
  let executions = 0;
  const owner = createDurableServiceCreditExecutionOwner({
    store, deadlineRuntime: { monotonicNowNs: () => 0n, schedule: wake => wake, cancel() {} },
    execute() { executions++; return Object.freeze({ resultCode: 'unexpected' }); },
  });
  try {
    advance(10_000);
    const held = { code: 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED' };
    await assert.rejects(owner.run(runInput('late')), held);
    advance(-1);
    await assert.rejects(owner.run(runInput('next')), held);
    const reopened = Store.openExisting(config);
    t.after(() => reopened.close());
    const { ledger, execution } = reopened.getDurableLedgerSnapshot();
    assert.equal(ledger.revision, 2);
    assert.equal(ledger.state.grants[0].lifecycle, 'EXPIRED');
    assert.equal(ledger.state.requests.length, 0);
    assert.equal(execution.executionState.executions.length, 0);
    assert.equal(executions, 0);
    assert.deepEqual(calls, { now: 1, price: 0 });
  } finally { await owner.close(); }
});

const quarantined = { code: 'SERVICE_CREDIT_STORE_QUARANTINED' };

function completeLive(store, expectedRevision, input, resultCode) {
  const prepared = store.prepareDurableExecution({ expectedRevision, ...input });
  assert.equal(prepared.disposition, 'APPLIED');
  const { executionId } = prepared.execution;
  const fenced = store.persistDurableExecutionFence({ expectedRevision: prepared.revision, executionId });
  const done = store.completeDurableExecution({
    expectedRevision: fenced.revision, executionId,
    cachedResult: { statusCode: 200, contentType: 'application/json', resultCode },
  });
  assert.equal(done.winner, 'SUCCEEDED');
  return done.revision;
}

test('claiming a reopened history changes only its revision and checksum', t => {
  const row = {};
  const { store, runInput, config, trace } = durableStore(t, 857n, {}, { row, legacyRelease: true });
  let revision = 1;
  for (const id of ['z', 'a', 'j', 't']) {
    revision = completeLive(store, revision, runInput(id), 'done.' + id);
  }
  store.close();
  const writer = Store.openExisting(config);
  t.after(() => writer.close());
  const before = JSON.parse(row.envelope);
  assert.equal(before.ledgerState.requests.length, 5);
  assert.equal(before.executionState.executions.length, 4);
  const records = encodings.records;
  const requests = encodings.requests;
  trace.length = 0;
  const claim = expectedRevision => writer.claimDurableExecutionOwnership({ expectedRevision });
  assert.equal(claim(revision - 1).disposition, 'STALE');
  const claimed = claim(revision);
  assert.equal(claimed.disposition, 'APPLIED');
  assert.deepEqual(claimed.executionState, before.executionState);
  assert.equal(row.envelope, storedEnvelope(before.ledgerState, before.executionState, revision + 1));
  assert.equal(trace.filter(op => op === 'update').length, 1);
  assert.equal(encodings.records - records, 0);
  assert.equal(encodings.requests - requests, 0);
  // A peer inserts between retained records. Rebuild from that exact row.
  const peer = Store.openExisting(config);
  t.after(() => peer.close());
  revision = completeLive(peer, claimed.revision, runInput('m'), 'peer');
  const current = JSON.parse(row.envelope);
  const prior = encodings.records;
  assert.equal(claim(claimed.revision).disposition, 'STALE');
  assert.equal(claim(revision).disposition, 'APPLIED');
  assert.equal(encodings.records - prior, 5);
  assert.equal(row.envelope, storedEnvelope(current.ledgerState, current.executionState, revision + 1));
});

test('a rolled back claim cannot publish a peer execution layout', t => {
  const row = {};
  let refuse = false;
  const { store, config, runInput, trace } = durableStore(t, 860n, {
    beforeCommit({ operation, changed }) {
      if (refuse && changed && operation === 'claimDurableExecutionOwnership') throw Error('declared rollback');
    },
  }, { row });
  let revision = completeLive(store, 1, runInput('z'), 'kept');
  const peer = Store.openExisting(config);
  t.after(() => peer.close());
  const pending = peer.prepareDurableExecution({ ...runInput('a'), expectedRevision: revision });
  const claim = () => store.claimDurableExecutionOwnership({ expectedRevision: revision });
  revision = pending.revision;
  const before = row.envelope;
  assert.equal(claim().disposition, 'BUSY');
  assert.equal(row.envelope, before);
  const { executionId } = pending.execution;
  const fenced = peer.persistDurableExecutionFence({ expectedRevision: revision, executionId });
  revision = peer.completeDurableExecution({
    expectedRevision: fenced.revision, executionId,
    cachedResult: { statusCode: 200, contentType: 'application/json', resultCode: 'new' },
  }).revision;
  const committed = row.envelope;
  const { ledgerState, executionState } = JSON.parse(committed);
  const start = encodings.records;
  refuse = true;
  assert.throws(claim, { code: 'SERVICE_CREDIT_STORE_CALLBACK_FAILED' });
  assert.deepEqual(trace.slice(-2), ['update', 'ROLLBACK']);
  assert.equal(row.envelope, committed);
  assert.equal(encodings.records - start, 2);
  refuse = false;
  assert.equal(claim().disposition, 'APPLIED');
  assert.equal(encodings.records - start, 4);
  assert.equal(row.envelope, storedEnvelope(ledgerState, executionState, revision + 1));
});

for (const fenced of [false, true]) {
  test('recovery replaces just the middle execution with fenced=' + fenced, t => {
    const row = {};
    let refuse = false;
    const { store, prepare, runInput, trace, config } = durableStore(t, fenced ? 858n : 859n, {
      beforeCommit({ operation }) {
        if (refuse && operation === 'recoverDurableExecutionsAfterRestart') throw Error('declared rollback');
      },
    }, { row, legacyRelease: true });
    let revision = 1;
    for (const id of ['a', 'q', 'b', 'z']) {
      revision = completeLive(store, revision, runInput(id), 'ok.' + id);
    }
    const pending = prepare(revision, 'mid');
    const expectedRevision = fenced ? store.persistDurableExecutionFence({
      expectedRevision: pending.revision, executionId: pending.execution.executionId,
    }).revision : pending.revision;
    const before = row.envelope;
    const original = JSON.parse(before).executionState.executions;
    assert.equal(original[2].executionId, pending.execution.executionId);
    const recover = () => store.recoverDurableExecutionsAfterRestart({ expectedRevision });
    const encoded = encodings.records;
    refuse = true;
    assert.throws(recover, { code: 'SERVICE_CREDIT_STORE_CALLBACK_FAILED' });
    assert.deepEqual(trace.slice(-2), ['update', 'ROLLBACK']);
    assert.equal(row.envelope, before);
    refuse = false;
    const result = recover();
    assert.equal(result.disposition, 'APPLIED');
    assert.equal(encodings.records - encoded, 2);
    const { ledgerState, executionState, revision: saved } = JSON.parse(row.envelope);
    assert.equal(saved, expectedRevision + 1);
    const middle = executionState.executions[2];
    assert.equal(middle.executionId, pending.execution.executionId);
    assert.equal(middle.terminalClassification, fenced ? 'OUTCOME_UNKNOWN' : 'NOT_INVOKED');
    original[2] = middle;
    assert.deepEqual(executionState.executions, original);
    assert.deepEqual(executionState, result.executionState);
    assert.equal(row.envelope, storedEnvelope(ledgerState, result.executionState, saved));
    store.close();
    const reopened = Store.openExisting(config);
    t.after(() => reopened.close());
    assert.deepEqual(reopened.getDurableExecutionSnapshot().executionState, executionState);
  });
}

test('restoring a populated ledger and reading a confirmed execution ignore replaced String and Set', t => {
  const { store, prepare } = durableStore(t, 979n);
  const prepared = prepare(1, 'intrinsics');
  const string = Object.getOwnPropertyDescriptor(globalThis, 'String');
  const set = Object.getOwnPropertyDescriptor(globalThis, 'Set');
  let strings = 0;
  let sets = 0;
  let metadata;
  let execution;
  try {
    Object.defineProperty(globalThis, 'String', {
      ...string, value(input) { strings++; return string.value(input); },
    });
    Object.defineProperty(globalThis, 'Set', {
      ...set, value: function (entries) { sets++; return new set.value(entries); },
    });
    metadata = store.getMetadata();
    execution = store.getDurableExecutionSnapshot();
  } finally {
    Object.defineProperty(globalThis, 'String', string);
    Object.defineProperty(globalThis, 'Set', set);
  }
  assert.deepEqual({ strings, sets }, { strings: 0, sets: 0 });
  assert.equal(metadata.revision, prepared.revision);
  assert.equal(execution.revision, metadata.revision);
  assert.deepEqual(execution.executionState.executions, [prepared.execution]);
});

test('a confirmed fence changes only execution state and revision, including replay after reopen', t => {
  const row = {};
  const { store, config, prepare, runInput, calls, trace } = durableStore(t, 851n, {}, { row, legacyRelease: true });
  const revision = completeLive(store, 1, runInput('last'), 'done');
  const prepared = prepare(revision, 'ahead');
  const before = JSON.parse(row.envelope);
  const { executionId } = prepared.execution;
  const fence = (writer, expectedRevision) => writer.persistDurableExecutionFence({ expectedRevision, executionId });
  const restores = t.mock.method(InMemoryServiceCreditModel, 'fromState').mock;
  const start = trace.length;
  const now = calls.now;
  assert.equal(fence(store, revision).disposition, 'STALE');
  const next = fence(store, prepared.revision);
  assert.equal(next.disposition, 'APPLIED');
  assert.equal(next.execution.fencePhase, 'MAY_HAVE_STARTED');
  const expected = before.executionState;
  expected.executions.find(entry => entry.executionId === executionId).fencePhase = 'MAY_HAVE_STARTED';
  assert.equal(row.envelope, storedEnvelope(before.ledgerState, expected, before.revision + 1));
  assert.equal(fence(store, next.revision).disposition, 'UNCHANGED');
  assert.equal(restores.callCount(), 0);
  assert.equal(trace.slice(start).filter(event => event === 'update').length, 1);
  assert.equal(calls.now, now + 1);
  store.close();
  const reader = Store.openExisting(config);
  t.after(() => reader.close());
  assert.equal(restores.callCount(), 1);
  assert.equal(fence(reader, next.revision).disposition, 'UNCHANGED');
  assert.equal(restores.callCount(), 1);
  assert.equal(calls.now, now + 1);
  assert.equal(reader.getOriginalRequestExecutionSnapshot(runInput('last').request).request.cachedResult.resultCode, 'done');
});

for (const [delta, reason] of [[1000, 'DEADLINE_REACHED'], [-1, 'CLOCK_REGRESSION']]) {
  test('a confirmed fence rebuilds the model to release its own hold on ' + reason, t => {
    const row = {};
    const { store, prepare, runInput, advance, calls } = durableStore(t, delta > 0 ? 852n : 853n, {}, { row });
    const revision = completeLive(store, 1, runInput('first'), 'kept');
    const prepared = prepare(revision, 'second');
    advance(delta);
    const restores = t.mock.method(InMemoryServiceCreditModel, 'fromState').mock;
    const next = store.persistDurableExecutionFence({
      expectedRevision: prepared.revision, executionId: prepared.execution.executionId,
    });
    assert.equal(next.execution.terminalClassification, 'NOT_INVOKED');
    assert.equal(next.execution.terminalReason, reason);
    assert.equal(restores.callCount(), 2);
    const { grants: [grant], requests } = JSON.parse(row.envelope).ledgerState;
    assert.deepEqual([grant.heldUnits, grant.consumedUnits, grant.availableUnits], [0, 1, 124]);
    assert.equal(requests[0].cachedResult.resultCode, 'kept');
    assert.equal(requests[1].state, 'FAILED_RELEASED');
    assert.equal(calls.price, 2);
  });
}

test('a confirmed fence never publishes a rolled back execution or its new layout', t => {
  const row = {};
  let refuse = true;
  const { store, prepare, trace, runInput } = durableStore(t, 854n, {
    beforeCommit({ operation }) {
      if (refuse && operation === 'persistDurableExecutionFence') throw Error('declared rollback');
    },
  }, { row });
  const prepared = prepare(1, 'one');
  const committed = row.envelope;
  const fence = () => store.persistDurableExecutionFence({
    expectedRevision: prepared.revision, executionId: prepared.execution.executionId,
  });
  const restores = t.mock.method(InMemoryServiceCreditModel, 'fromState').mock;
  assert.throws(fence, { code: 'SERVICE_CREDIT_STORE_CALLBACK_FAILED' });
  assert.deepEqual(trace.slice(-2), ['update', 'ROLLBACK']);
  assert.equal(row.envelope, committed);
  const read = () => store.getOriginalRequestExecutionSnapshot(runInput('one').request).execution.fencePhase;
  assert.equal(read(), 'PREPARED');
  refuse = false;
  assert.equal(fence().disposition, 'APPLIED');
  assert.equal(read(), 'MAY_HAVE_STARTED');
  assert.equal(restores.callCount(), 0);
});

test('a confirmed fence cannot advance its view if the conditional update misses', t => {
  const { store, config, prepare, runInput } = durableStore(t, 857n);
  const prepared = prepare(1, 'held');
  const { ledger, execution } = store.getDurableLedgerSnapshot();
  store.close();
  const row = {};
  const trace = useDatabase({
    row, readOnly: false, compoundWrites: true, state: ledger.state, ...execution, missUpdate: true,
  });
  const original = row.envelope;
  const writer = Store.openExisting(config);
  t.after(() => writer.close());
  const restores = t.mock.method(InMemoryServiceCreditModel, 'fromState').mock;
  assert.throws(() => writer.persistDurableExecutionFence({
    expectedRevision: prepared.revision, executionId: prepared.execution.executionId,
  }), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  assert.deepEqual(trace.slice(-2), ['BEGIN IMMEDIATE', 'ROLLBACK']);
  assert.equal(row.envelope, original);
  const stillHeld = writer.getOriginalRequestExecutionSnapshot(runInput('held').request);
  assert.equal(stillHeld.revision, prepared.revision);
  assert.equal(stillHeld.execution.fencePhase, 'PREPARED');
  assert.equal(restores.callCount(), 0);
});

test('a missed completion write keeps the confirmed request held and the result unpublished', t => {
  const { store, config, prepare, runInput } = durableStore(t, 872n);
  const prepared = prepare(1, 'held');
  const { executionId } = prepared.execution;
  const fenced = store.persistDurableExecutionFence({ expectedRevision: prepared.revision, executionId });
  const { ledger, execution } = store.getDurableLedgerSnapshot();
  store.close();
  const row = {};
  const trace = useDatabase({
    row, readOnly: false, compoundWrites: true, state: ledger.state, ...execution, missUpdate: true,
  });
  const original = row.envelope;
  const writer = Store.openExisting(config);
  t.after(() => writer.close());
  const before = hashes.physicalChecksums;
  assert.throws(() => writer.completeDurableExecution({
    expectedRevision: fenced.revision, executionId,
    cachedResult: { statusCode: 200, contentType: 'application/json', resultCode: 'unpublished' },
  }), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  assert.equal(hashes.physicalChecksums - before, 1);
  assert.deepEqual(trace.slice(-2), ['BEGIN IMMEDIATE', 'ROLLBACK']);
  assert.equal(row.envelope, original);
  const retained = writer.getOriginalRequestExecutionSnapshot(runInput('held').request);
  assert.equal(retained.revision, fenced.revision);
  assert.equal(retained.execution.fencePhase, 'MAY_HAVE_STARTED');
  assert.equal(retained.request.cachedResult, null);
  const current = writer.getDurableLedgerSnapshot();
  assert.deepEqual(current, { ledger, execution });
  const [grant] = current.ledger.state.grants;
  assert.deepEqual([grant.heldUnits, grant.consumedUnits], [1, 0]);
});

test('the fence validates a peer commit before using the new execution phase', t => {
  const { store, config, prepare, calls, trace } = durableStore(t, 855n);
  const prepared = prepare(1, 'peer');
  const peer = Store.openExisting(config);
  t.after(() => peer.close());
  const { executionId } = prepared.execution;
  const next = peer.persistDurableExecutionFence({ executionId, expectedRevision: prepared.revision });
  const now = calls.now;
  const start = trace.length;
  const restores = t.mock.method(InMemoryServiceCreditModel, 'fromState').mock;
  const stale = store.persistDurableExecutionFence({ executionId, expectedRevision: prepared.revision });
  assert.equal(stale.disposition, 'STALE');
  assert.equal(stale.revision, next.revision);
  assert.equal(restores.callCount(), 1);
  assert.equal(store.persistDurableExecutionFence({ executionId, expectedRevision: next.revision }).disposition, 'UNCHANGED');
  assert.equal(restores.callCount(), 1);
  assert.equal(calls.now, now);
  assert.ok(!trace.slice(start).includes('update'));
});

test('a fence refuses a different prior result before clock or write even with a rebuilt checksum', t => {
  const row = {};
  const { store, prepare, runInput, trace, calls } = durableStore(t, 856n, {}, { row });
  const revision = completeLive(store, 1, runInput('first'), 'kept');
  const prepared = prepare(revision, 'second');
  const { ledgerState, executionState } = JSON.parse(row.envelope);
  const now = calls.now;
  const committed = row.envelope;
  ledgerState.requests[0].cachedResult.resultCode = 'edit';
  const fence = () => store.persistDurableExecutionFence({
    expectedRevision: prepared.revision, executionId: prepared.execution.executionId,
  });
  for (const changed of [committed.replace('kept', 'edit'), storedEnvelope(ledgerState, executionState, prepared.revision)]) {
    row.envelope = changed;
    assert.notEqual(changed, committed);
    assert.throws(fence, { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
    assert.deepEqual(trace.slice(-2), ['BEGIN IMMEDIATE', 'ROLLBACK']);
    assert.equal(calls.now, now);
  }
  row.envelope = committed;
  assert.equal(fence().disposition, 'APPLIED');
});

test('live execution snapshots reread the entire row but reuse only a committed execution history', t => {
  let text;
  let reads = 0;
  const row = {
    get envelope() { reads++; return text; },
    set envelope(value) { text = value; },
  };
  const { store, trace, config, runInput } = durableStore(t, 650n, {}, { row });
  const original = runInput('first');
  const revision = completeLive(store, 1, original, 'result.a');
  const restores = t.mock.method(InMemoryServiceCreditModel, 'fromState').mock;
  const start = hashes.resultHashes;
  trace.length = 0;
  reads = 0;
  const snapshot = store.getDurableExecutionSnapshot();
  assert.ok(reads > 0);
  assert.equal(snapshot.revision, revision);
  assert.equal(snapshot.executionState.executions.length, 1);
  assert.ok(Object.isFrozen(snapshot.executionState.executions[0].request));
  reads = 0;
  assert.deepEqual(store.getDurableExecutionSnapshot(), snapshot);
  assert.ok(reads > 0);
  assert.deepEqual(trace, ['BEGIN', 'COMMIT', 'BEGIN', 'COMMIT']);
  assert.equal(restores.callCount(), 0);
  assert.equal(hashes.resultHashes, start);

  // A different result under the old checksum and a checksum-only change
  // must both invalidate the view, even with the same revision and size.
  const committed = text;
  const { checksum } = JSON.parse(committed);
  const changed = checksum.slice(0, -1) + (checksum.endsWith('0') ? '1' : '0');
  const changedExecution = committed.replace('"selectedDurationMs":1000', '"selectedDurationMs":1001');
  for (const altered of [committed.replace('result.a', 'result.b'), committed.replace(checksum, changed), changedExecution]) {
    row.envelope = altered;
    assert.notEqual(text, committed);
    const replay = () => store.prepareDurableExecution({ expectedRevision: revision, ...original });
    assert.throws(replay, { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
    assert.deepEqual(trace.slice(-2), ['BEGIN IMMEDIATE', 'ROLLBACK']);
    assert.throws(() => store.getDurableExecutionSnapshot(), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
    assert.deepEqual(trace.slice(-2), ['BEGIN', 'ROLLBACK']);
  }
  row.envelope = committed;
  restores.resetCalls();
  assert.deepEqual(store.getDurableExecutionSnapshot(), snapshot);
  assert.equal(restores.callCount(), 0);
  assert.equal(store.readDurableExecutionPreparation({ expectedRevision: revision, ...original })
    .request.cachedResult.resultCode, 'result.a');
  assert.equal(restores.callCount(), 0);
  const peer = Store.openExisting(config);
  t.after(() => peer.close());
  assert.equal(restores.callCount(), 1);
  const next = completeLive(peer, revision, runInput('ahead'), 'result.b');
  restores.resetCalls();
  const advanced = store.getDurableExecutionSnapshot();
  assert.equal(advanced.revision, next);
  assert.equal(advanced.executionState.executions.length, 2);
  assert.deepEqual(store.getDurableExecutionSnapshot(), advanced);
  assert.equal(restores.callCount(), 1);
  row.envelope = committed;
  assert.throws(() => store.getDurableExecutionSnapshot(), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  assert.throws(() => store.getDurableExecutionSnapshot(), quarantined);
});

test('confirmed original reads preserve receipt bytes, grant scope and replay decisions', t => {
  const { store, runInput, calls, trace, otherGrant } = durableStore(t, 653n, {}, { twoHolders: true });
  const input = runInput('shared');
  const revision = completeLive(store, 1, input, 'first');
  const replay = { expectedRevision: revision, ...input };
  const reference = store.prepareDurableExecution(replay);
  const { request, execution } = reference;
  const effects = { ...calls };
  const restores = t.mock.method(InMemoryServiceCreditModel, 'fromState').mock;
  trace.length = 0;
  const result = store.getOriginalRequestExecutionSnapshot(input.request);
  assert.equal(JSON.stringify(result), JSON.stringify({ revision, request, execution }));
  assert.ok(Object.isFrozen(result.request.cachedResult));
  const repeated = store.readDurableExecutionPreparation(replay);
  assert.equal(JSON.stringify(repeated), JSON.stringify(reference));
  assert.notEqual(repeated.request.cachedResult, result.request.cachedResult);
  assert.deepEqual(store.getOriginalRequestExecutionSnapshot({ ...input.request, grantId: otherGrant.grantId }),
    { revision, request: null, execution: null });
  assert.deepEqual(store.readDurableExecutionPreparation({ ...replay, expectedRevision: revision - 1 }),
    { disposition: 'STALE', revision, request: null, execution: null });
  const changed = { ...input.request, maxCostUnits: 2 };
  assert.throws(() => store.getOriginalRequestExecutionSnapshot(changed), { code: 'REQUEST_ID_CONFLICT' });
  assert.throws(() => store.readDurableExecutionPreparation({ ...replay, request: changed }),
    { code: 'REQUEST_ID_CONFLICT' });
  assert.throws(() => store.readDurableExecutionPreparation({ ...replay, selectedDurationMs: 999 }),
    { code: 'SERVICE_CREDIT_STORE_EXECUTION_CONFLICT' });
  assert.equal(restores.callCount(), 0);
  const key = { grantId: request.grantId, requestId: request.requestId };
  const delivery = store.getRequest(key);
  assert.equal(JSON.stringify(delivery), JSON.stringify(request));
  assert.ok(Object.isFrozen(delivery) && Object.isFrozen(delivery.cachedResult));
  assert.notEqual(delivery.cachedResult, store.getRequest(key).cachedResult);
  assert.equal(store.getRequest({ ...key, grantId: otherGrant.grantId }), null);
  assert.equal(store.getRequest({ ...key, requestId: 'absent' }), null);
  assert.throws(() => store.getRequest({ ...key, extra: true }), { code: 'INVALID_INPUT' });
  assert.equal(restores.callCount(), 0);
  // A malformed key is a deferred domain error on a read-only transaction.
  assert.deepEqual(trace.slice(-2), ['BEGIN', 'COMMIT']);
  assert.equal(trace.filter(event => event === 'BEGIN').length, 12);
  assert.equal(trace.filter(event => event === 'ROLLBACK').length, 3);
  assert.ok(!trace.includes('update'));
  assert.deepEqual(calls, effects);
});

test('a change confined to a sibling execution blocks original reads and fresh writes', t => {
  const row = {};
  const { store, runInput, calls, trace, prepare } = durableStore(t, 655n, {}, { row });
  const first = runInput('first');
  const afterFirst = completeLive(store, 1, first, 'result.a');
  const revision = completeLive(store, afterFirst, runInput('second'), 'result.b');
  const original = store.getOriginalRequestExecutionSnapshot(first.request);
  const { grantId, requestId } = first.request;
  const effects = { ...calls };
  const committed = row.envelope;
  const changed = JSON.parse(committed);
  assert.equal(JSON.stringify(changed), committed);
  const sibling = changed.executionState.executions.find(entry => entry.request.requestId === 'request.second');
  sibling.selectedDurationMs++;
  row.envelope = JSON.stringify(changed);
  assert.equal(row.envelope.length, committed.length);
  assert.notEqual(row.envelope, committed);
  trace.length = 0;
  for (const read of [
    () => store.getOriginalRequestExecutionSnapshot(first.request),
    () => store.getRequest({ grantId, requestId }),
    () => store.readDurableExecutionPreparation({ expectedRevision: revision, ...first }),
  ]) {
    assert.throws(read, { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
    assert.deepEqual(trace.slice(-2), ['BEGIN', 'ROLLBACK']);
  }
  assert.throws(() => prepare(revision, 'third'), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  assert.deepEqual(trace.slice(-2), ['BEGIN IMMEDIATE', 'ROLLBACK']);
  assert.ok(!trace.includes('update'));
  assert.deepEqual(calls, effects);
  row.envelope = committed;
  assert.deepEqual(store.getOriginalRequestExecutionSnapshot(first.request), original);
  assert.equal(prepare(revision, 'third').revision, revision + 1);
});

test('a peer row must pass validation and commit before another original read can reuse it', t => {
  const row = {};
  let refuse = false;
  const { store, runInput, config, calls, trace } = durableStore(t, 654n, {
    beforeCommit({ operation }) {
      if (refuse && operation === 'getOriginalRequestExecutionSnapshot') throw new Error('declared rollback');
    },
  }, { row });
  const input = runInput('middle');
  const first = completeLive(store, 1, input, 'result.a');
  const peer = Store.openExisting(config);
  t.after(() => peer.close());
  const ahead = runInput('ahead');
  const next = completeLive(peer, first, ahead, 'result.b');
  const effects = { ...calls };
  const restores = t.mock.method(InMemoryServiceCreditModel, 'fromState').mock;
  const read = () => store.getOriginalRequestExecutionSnapshot(ahead.request);
  const byKey = () => store.getRequest({ grantId: ahead.request.grantId, requestId: ahead.request.requestId });
  const replay = () => store.readDurableExecutionPreparation({ ...input, expectedRevision: next });
  refuse = true;
  assert.throws(read, { code: 'SERVICE_CREDIT_STORE_CALLBACK_FAILED' });
  assert.deepEqual(trace.slice(-2), ['BEGIN', 'ROLLBACK']);
  refuse = false;
  assert.equal(restores.callCount(), 1);
  assert.equal(byKey().cachedResult.resultCode, 'result.b');
  assert.equal(restores.callCount(), 2);
  assert.equal(replay().request.cachedResult.resultCode, 'result.a');
  assert.equal(read().request.cachedResult.resultCode, 'result.b');
  assert.equal(restores.callCount(), 2);
  // Changing a different request must invalidate a lookup of the original.
  const committed = row.envelope;
  row.envelope = committed.replace('result.b', 'result.c');
  assert.notEqual(row.envelope, committed);
  assert.throws(byKey, { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  assert.equal(restores.callCount(), 3);
  assert.throws(replay, { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  assert.equal(restores.callCount(), 4);
  assert.deepEqual(trace.slice(-4), ['BEGIN', 'ROLLBACK', 'BEGIN', 'ROLLBACK']);
  row.envelope = committed;
  assert.equal(read().revision, next);
  assert.equal(restores.callCount(), 4);
  assert.deepEqual(calls, effects);
});

test('a preparation rollback retains the previous committed execution view', t => {
  let refuse = false;
  const { store, trace, runInput, prepare } = durableStore(t, 651n, {
    beforeCommit({ operation }) {
      if (refuse && operation === 'prepareDurableExecution') throw new Error('declared rollback');
    },
  });
  const revision = completeLive(store, 1, runInput('first'), 'first');
  const before = store.getDurableExecutionSnapshot();
  const encoded = encodings.records;
  const requestsBefore = encodings.requests;
  refuse = true;
  assert.throws(() => prepare(revision, 'next'), { code: 'SERVICE_CREDIT_STORE_CALLBACK_FAILED' });
  assert.deepEqual(trace.slice(-2), ['update', 'ROLLBACK']);
  const start = hashes.resultHashes;
  assert.deepEqual(store.getDurableExecutionSnapshot(), before);
  assert.equal(hashes.resultHashes, start);
  assert.equal(encodings.records - encoded, 1);
  refuse = false;
  // Only a new explicit operation can prepare this key. Its aborted bytes
  // cannot replace the committed row or supply the next execution.
  assert.equal(prepare(revision, 'next').disposition, 'APPLIED');
  assert.equal(encodings.records - encoded, 2);
  assert.equal(encodings.requests - requestsBefore, 2);
});

test('live execution snapshots report the stored zero for a negative zero clock sample', t => {
  const { store, config, runInput } = durableStore(t, 652n);
  store.close();
  const writer = Store.openExisting({ ...config, now: () => -0 });
  t.after(() => writer.close());
  const prepared = writer.prepareDurableExecution({ expectedRevision: 1, ...runInput('epoch') });
  assert.equal(prepared.execution.wallClockStartMs, -0);
  assert.equal(writer.getOriginalRequestExecutionSnapshot(runInput('epoch').request).execution.wallClockStartMs, 0);
  assert.equal(writer.getDurableExecutionSnapshot().executionState.executions[0].wallClockStartMs, 0);
  const encoded = encodings.records;
  const beforeRequests = encodings.requests;
  const fence = writer.persistDurableExecutionFence({
    expectedRevision: prepared.revision, executionId: prepared.execution.executionId,
  });
  assert.equal(fence.execution.wallClockStartMs, 0);
  assert.equal(encodings.records - encoded, 2);
  // Canonicalizing the clock also forces the next update to rebuild the ranges.
  assert.equal(encodings.requests - beforeRequests, 1);
});

test('live reads keep every request range across middle inserts, completion and rollback', t => {
  const row = {};
  let refuse = false;
  const { store, runInput, trace } = durableStore(t, 865n, {
    beforeCommit({ operation }) {
      if (refuse && operation === 'prepareDurableExecution') throw Error('declared rollback');
    },
  }, { row });
  const results = new Map();
  let revision = 1;
  function verifyAll() {
    for (const [request, code] of results) {
      const selected = store.getOriginalRequestExecutionSnapshot(request);
      assert.equal(selected.revision, revision);
      assert.equal(selected.request.requestId, request.requestId);
      assert.equal(selected.request.cachedResult.resultCode, code);
    }
  }

  // The available balance drops from three digits to two. The last insert
  // splits the existing sorted history into two runs of different lengths.
  for (let i = 0; i < 27; i++) {
    const input = runInput(i === 26 ? '15' : String(2 * i).padStart(2, '0'));
    if (i === 26) {
      const prior = row.envelope;
      refuse = true;
      assert.throws(() => store.prepareDurableExecution({ expectedRevision: revision, ...input }),
        { code: 'SERVICE_CREDIT_STORE_CALLBACK_FAILED' });
      refuse = false;
      assert.deepEqual(trace.slice(-2), ['update', 'ROLLBACK']);
      assert.equal(row.envelope, prior);
      assert.equal(store.getOriginalRequestExecutionSnapshot(input.request).request, null);
      verifyAll();
    }
    const code = 'done.' + i + '.' + 'x'.repeat(i);
    revision = completeLive(store, revision, input, code);
    results.set(input.request, code);
    if (i >= 24) verifyAll();
  }
});

test('a previous execution owner cannot reclaim a grant after another writer spends a unit', async t => {
  const { createDurableServiceCreditExecutionOwner } = await import('../src/service-credit-durable-execution-owner.js');
  const { store, config, runInput, calls } = durableStore(t, 811n, {}, { receipt: true });
  const peer = Store.openExisting(config);
  t.after(() => peer.close());
  const started = [];
  function attach(connection) {
    return createDurableServiceCreditExecutionOwner({
      store: connection,
      deadlineRuntime: { monotonicNowNs: () => 0n, schedule: wake => wake, cancel() {} },
      execute({ executionId }) {
        started.push(executionId);
        return { resultCode: issuedExecutionReceiptCode(executionId) };
      },
    });
  }
  const first = attach(store);
  const second = attach(peer);
  try {
    const original = await first.run(runInput(1));
    assert.equal(original.status, 'SUCCEEDED');
    assert.equal((await second.run(runInput(2))).status, 'SUCCEEDED');
    const before = peer.getDurableLedgerSnapshot();
    const held = { code: 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED' };
    await assert.rejects(first.run(runInput(3)), held);
    await assert.rejects(first.run(runInput(1)), held);
    assert.deepEqual(peer.getDurableLedgerSnapshot(), before);
    assert.equal(started.length, 2);
    assert.equal(calls.price, 2);
    assert.deepEqual(await second.run(runInput(1)), { ...original, status: 'CACHED_SUCCESS' });
    assert.equal((await second.run(runInput(3))).status, 'SUCCEEDED');
    assert.equal(started.length, 3);
    assert.equal(new Set(started).size, 3);
    assert.equal(calls.price, 3);
    const after = peer.getDurableLedgerSnapshot();
    assert.equal(after.ledger.revision, before.ledger.revision + 3);
    assert.equal(after.ledger.state.grants[0].consumedUnits, 3);
    assert.equal(after.ledger.state.grants[0].availableUnits, 97);
    assert.equal(after.ledger.state.grants[0].heldUnits, 0);
  } finally { await Promise.all([first.close(), second.close()]); }
});

test('two owners competing for the last unit preserve 100 exact charges across reopen', async t => {
  const { createDurableServiceCreditExecutionOwner } = await import('../src/service-credit-durable-execution-owner.js');
  const { store, config, runInput, calls } = durableStore(t, 810n, {}, { receipt: true, capacity: 101 });
  const { request, selectedDurationMs } = runInput('unit');
  await exerciseLastUnitOverlap({
    store, open: () => Store.openExisting(config), prices: () => calls.price,
    connect(connection, execute) {
      const owner = createDurableServiceCreditExecutionOwner({
        store: connection, execute,
        deadlineRuntime: { monotonicNowNs: () => 0n, schedule: wake => wake, cancel() {} },
      });
      return {
        close: owner.close,
        async send(requestId, status) {
          const input = { request: { ...request, requestId }, selectedDurationMs };
          if (status === 'EXHAUSTED') {
            await assert.rejects(owner.run(input), { code: 'SERVICE_CREDIT_DURABLE_OWNER_OPERATION_FAILED' });
            return;
          }
          const result = await owner.run(input);
          assert.equal(result.status, status);
          if (status === 'RECOVERY_REQUIRED') assert.equal(result.cachedResult, null);
          else assert.deepEqual(result.cachedResult, connection.getRequest({ grantId: request.grantId, requestId }).cachedResult);
        },
      };
    },
  });
});

test('overlapping holders with the same request ID retry independently and replay only their own result', async t => {
  const { createDurableServiceCreditExecutionOwner } = await import('../src/service-credit-durable-execution-owner.js');
  const { store, config, runInput, otherGrant, calls } = durableStore(t, 809n, {}, { twoHolders: true });
  const { request, selectedDurationMs } = runInput('overlap');
  const requests = [request, { ...request, grantId: otherGrant.grantId }];
  await exerciseHolderOverlap({
    store, open: () => Store.openExisting(config), requests, cost: 1,
    connect(connection, index, execute) {
      const owner = createDurableServiceCreditExecutionOwner({
        store: connection, execute,
        deadlineRuntime: { monotonicNowNs: () => 0n, schedule: wake => wake, cancel() {} },
      });
      return {
        close: owner.close,
        async send(status, resultCode) {
          const result = await owner.run({ request: requests[index], selectedDurationMs });
          assert.deepEqual(result, {
            status,
            cachedResult: resultCode === undefined ? null : {
              statusCode: 200, contentType: 'application/json', resultCode,
            },
          });
        },
      };
    },
  });
  assert.equal(calls.price, 2);
});

test('sorted inserts preserve the two results for the same request ID on different grants', t => {
  const row = {};
  const { store, runInput, otherGrant } = durableStore(t, 334n, {}, { row, twoHolders: true });
  const { request } = runInput('shared');
  const [first, second] = [request.grantId, otherGrant.grantId].sort();
  const sequence = [[second, 'shared'], [first, 'shared'], [first, 'ahead'], [second, 'ahead']];
  const originals = [];
  let revision = 1;
  for (const [grantId, id] of sequence) {
    const input = runInput(id);
    input.request.grantId = grantId;
    const resultCode = 'result.' + 'x'.repeat(20 * originals.length) + originals.length;
    const start = encodings.requests;
    const executionStart = encodings.records;
    revision = completeLive(store, revision, input, resultCode);
    assert.equal(encodings.records - executionStart, 3);
    originals.push({ grantId, requestId: input.request.requestId, resultCode });
    assert.equal(encodings.requests - start, 2);
    const saved = JSON.parse(row.envelope).ledgerState.requests;
    assert.equal(saved.length, originals.length);
    for (const key of originals) {
      const match = saved.find(item => item.grantId === key.grantId && item.requestId === key.requestId);
      assert.equal(match.cachedResult.resultCode, key.resultCode);
      const live = store.getOriginalRequestExecutionSnapshot({
        ...request, grantId: key.grantId, requestId: key.requestId,
      });
      assert.deepEqual(live.request, match);
    }
  }
});

test('original lookups follow a peer insertion around a released pre-cutover request', t => {
  const row = {};
  const { store, config, runInput, calls, trace } = durableStore(t, 656n, {}, {
    row, capacity: 3, maxRequests: 3, legacyRelease: true,
  });
  const last = runInput('z');
  const first = runInput('a');
  const legacy = runInput('legacy');
  const before = completeLive(store, 1, last, 'last');
  const retained = store.getOriginalRequestExecutionSnapshot(last.request);
  const peer = Store.openExisting(config);
  t.after(() => peer.close());
  const revision = completeLive(peer, before, first, 'longer.first.result');
  const committed = row.envelope;
  const effects = { ...calls };
  trace.length = 0;
  const inspect = (input, expectedRevision = revision) =>
    store.readDurableExecutionPreparation({ ...input, expectedRevision });
  // The stale read must validate the newer row before its ranges can be reused.
  assert.deepEqual(inspect(last, before), { disposition: 'STALE', revision, request: null, execution: null });
  assert.deepEqual(store.getOriginalRequestExecutionSnapshot(last.request), { ...retained, revision });
  const released = store.getOriginalRequestExecutionSnapshot(legacy.request);
  assert.equal(released.request.state, 'FAILED_RELEASED');
  assert.equal(released.execution, null);
  assert.equal(inspect(first).request.cachedResult.resultCode, 'longer.first.result');
  const { grantId, requestId } = last.request;
  assert.deepEqual(store.getRequest({ grantId, requestId }), retained.request);
  assert.throws(() => inspect(legacy), { code: 'SERVICE_CREDIT_STORE_EXECUTION_INVALID_TRANSITION' });
  const missing = runInput('middle');
  assert.deepEqual(store.getOriginalRequestExecutionSnapshot(missing.request),
    { revision, request: null, execution: null });
  // There are only two executions, but all three ledger slots are occupied.
  assert.throws(() => inspect(missing), { code: 'SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED' });
  assert.equal(trace.filter(event => event === 'BEGIN').length, 8);
  assert.ok(!trace.includes('BEGIN IMMEDIATE') && !trace.includes('update'));
  assert.deepEqual(calls, effects);
  assert.equal(row.envelope, committed);
});

test('two writers preserve 100 results across matching request IDs and one grant closure', t => {
  const { store, config, runInput, otherGrant, calls } = durableStore(t, 808n, {}, { twoHolders: true });
  const peer = Store.openExisting(config);
  t.after(() => peer.close());
  const writers = [store, peer];
  const grants = [runInput(0).request.grantId, otherGrant.grantId];
  const originals = [];
  let revision = 1;
  let lastWriter = null;
  for (let id = 0; id < 50; id++) {
    for (let user = 0; user < 2; user++) {
      const input = runInput(id);
      input.request.grantId = grants[user];
      const resultCode = 'result.' + user + '.' + id;
      const encoded = encodings.records;
      const requestsBefore = encodings.requests;
      const hashesBefore = hashes.resultHashes;
      revision = completeLive(writers[user], revision, input, resultCode);
      // Changing writers requires a fresh encoding of all prior executions.
      const historyCost = writers[user] === lastWriter ? 0 : originals.length;
      assert.equal(encodings.records - encoded, historyCost + 3);
      assert.equal(encodings.requests - requestsBefore, historyCost + 2);
      assert.equal(hashes.resultHashes - hashesBefore, historyCost + 2);
      lastWriter = writers[user];
      originals.push({ user, request: input.request, resultCode });
      if (user === 0 && id === 49) {
        // Revocation observes the peer commit before the last request.
        const beforeRevoke = encodings.records;
        peer.revokeGrant({ grantId: grants[0] });
        assert.equal(encodings.records - beforeRevoke, 99);
        lastWriter = peer;
        revision++;
        assert.equal(store.getGrant(grants[0]).lifecycle, 'REVOKED');
      }
    }
  }
  const final = store.getDurableLedgerSnapshot();
  assert.deepEqual(peer.getDurableLedgerSnapshot(), final);
  assert.equal(final.ledger.revision, 302);
  assert.equal(new Set(final.execution.executionState.executions.map(e => e.executionId)).size, 100);
  for (const grant of final.ledger.state.grants) {
    assert.equal(grant.lifecycle, grant.grantId === grants[0] ? 'REVOKED' : 'ACTIVE');
    assert.deepEqual([grant.consumedUnits, grant.heldUnits, grant.availableUnits], [50, 0, 75]);
  }
  const effects = { ...calls };
  function verify(reader, { request, resultCode }) {
    const result = reader.getOriginalRequestExecutionSnapshot(request);
    assert.equal(result.request.cachedResult.resultCode, resultCode);
    assert.equal(result.execution.request.grantId, request.grantId);
    const { grantId, requestId } = request;
    assert.deepEqual(reader.getRequest({ grantId, requestId }), result.request);
  }
  for (const entry of originals.reverse()) verify(writers[1 - entry.user], entry);
  peer.close();
  store.close();
  const reopened = Store.openExisting(config);
  t.after(() => reopened.close());
  const restores = t.mock.method(InMemoryServiceCreditModel, 'fromState').mock;
  for (const entry of originals) verify(reopened, entry);
  assert.equal(restores.callCount(), 0);
  assert.deepEqual(reopened.getDurableLedgerSnapshot(), final);
  assert.deepEqual(calls, effects);
  assert.equal(calls.price, 100);
});

test('live and stopped receipt lookup select the exact offer ID and numeric version', t => {
  const otherOffers = [['alpha', 10], ['offer', 1], ['offer', 2], ['offer', 11], ['zulu', 10]]
    .map(([offerId, offerVersion]) => ({ offerId, offerVersion, costPolicyId: ISSUED_RECEIPT_COST_POLICY }));
  const { store, config, runInput } = durableStore(t, 284n, {}, { offerVersion: 10, otherOffers });
  const original = runInput('original');
  completeLive(store, 1, original, 'generic');
  const cachedResult = { statusCode: 200, contentType: 'application/json', resultCode: 'generic' };
  assert.deepEqual(inspectStoredResponse(store, original.request).cachedResult, cachedResult);
  const { ledger, execution } = store.getDurableLedgerSnapshot();
  store.close();
  const { testHooks, ...options } = config;
  useDatabase({ state: ledger.state, ...execution });
  const reader = Store.openExistingReadOnly(options);
  try {
    for (const offer of ledger.state.offers) {
      const { offerId, offerVersion } = offer;
      assert.deepEqual(reader.getOffer({ offerId, offerVersion }), offer);
    }
    assert.equal(reader.getOffer({ offerId: 'offer', offerVersion: 9 }), null);
    const { grantId, requestId } = original.request;
    assert.deepEqual(reader.getRequest({ grantId, requestId }).cachedResult, cachedResult);
    assert.deepEqual(inspectStoredResponse(reader, original.request).cachedResult, cachedResult);
    const replay = reader.readDurableExecutionPreparation({ ...original, expectedRevision: execution.revision });
    assert.equal(replay.disposition, 'UNCHANGED');
    assert.deepEqual(replay.request.cachedResult, cachedResult);
  } finally { reader.close(); }
});

test('a stopped reader binds the entire result history even at an unchanged revision', t => {
  const { store, config, runInput, calls } = durableStore(t, 282n);
  const original = runInput('first');
  completeLive(store, 1, original, 'result.a');
  const { ledger, execution } = store.getDurableLedgerSnapshot();
  store.close();
  const { testHooks, ...options } = config;
  const effects = { ...calls };

  // Commit the same request in an independent memory ledger with a different outcome.
  const peer = durableStore(t, 283n);
  completeLive(peer.store, 1, original, 'result.b');
  const changed = peer.store.getDurableLedgerSnapshot();
  peer.store.close();
  assert.equal(changed.ledger.revision, ledger.revision);
  assert.equal(changed.execution.revision, execution.revision);
  const next = storedEnvelope(changed.ledger.state, changed.execution.executionState, changed.execution.revision);
  assert.equal(next.length, storedEnvelope(ledger.state, execution.executionState, execution.revision).length);
  const key = { grantId: original.request.grantId, requestId: original.request.requestId };
  for (const lookup of [
    reader => reader.load(), reader => reader.getMetadata(), reader => reader.getDurableExecutionSnapshot(),
    reader => reader.getDurableLedgerSnapshot(), reader => reader.getOriginalRequestExecutionSnapshot(original.request),
    reader => reader.getOffer({ offerId: 'offer', offerVersion: 1 }),
    reader => reader.getActivation(ledger.state.grants[0].activationId),
    reader => reader.readOriginalFundingGrant({}),
    reader => reader.getRequest(key), reader => reader.readDurableExecutionPreparation({
      expectedRevision: execution.revision, ...original,
    }),
  ]) {
    let replacement = false;
    const trace = useDatabase({ ...execution, state: ledger.state, observe: text => replacement ? next : text });
    const reader = Store.openExistingReadOnly(options);
    try {
      assert.equal(inspectStoredResponse(reader, original.request).cachedResult.resultCode, 'result.a');
      replacement = true;
      assert.throws(() => lookup(reader), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
      replacement = false;
      assert.throws(() => reader.getMetadata(), quarantined);
      assert.deepEqual(trace.slice(-2), ['BEGIN', 'ROLLBACK']);
    } finally { reader.close(); }
  }
  // A fresh reader can still read the other committed history.
  useDatabase({ ...changed.execution, state: changed.ledger.state });
  const fresh = Store.openExistingReadOnly(options);
  try { assert.equal(inspectStoredResponse(fresh, original.request).cachedResult.resultCode, 'result.b'); }
  finally { fresh.close(); }
  assert.deepEqual(calls, effects);
});

for (const revision of [1, 4, 5]) {
  test('a live ledger cannot charge a forgotten original again at revision ' + revision, t => {
    const row = {};
    const { store, runInput, calls, trace } = durableStore(t, 310n + BigInt(revision), {}, { row });
    const empty = JSON.parse(row.envelope);
    const input = runInput('first');
    assert.equal(completeLive(store, 1, input, 'paid'), 4);
    const charged = row.envelope;
    const effects = { ...calls };
    // No intervening lookup. The completed write itself must protect the debit.
    row.envelope = storedEnvelope(empty.ledgerState, empty.executionState, revision);
    trace.length = 0;
    assert.throws(() => store.prepareDurableExecution({ expectedRevision: revision, ...input }),
      { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
    assert.deepEqual(trace, ['BEGIN IMMEDIATE', 'ROLLBACK']);
    assert.deepEqual(calls, effects);
    row.envelope = charged;
    assert.throws(() => store.load(), quarantined);
  });
}

for (const change of ['same revision', 'different result', 'different key', 'different execution']) {
  test('a live ledger refuses an independently valid replacement with ' + change, t => {
    const row = {};
    const { store, config, runInput, trace, calls } = durableStore(t, 320n, {}, { row });
    const input = runInput('first');
    const revision = completeLive(store, 1, input, 'original');
    const writer = Store.openExisting(config);
    t.after(() => writer.close());
    const other = {};
    const alternate = durableStore(t, 321n, {}, { row: other });
    if (change === 'different execution') alternate.advance(1);
    const request = change === 'different key' ? alternate.runInput('second') : input;
    const code = change === 'different execution' ? 'original' : 'replacement';
    assert.equal(completeLive(alternate.store, 1, request, code), revision);
    const next = change === 'same revision' ? revision : revision + 1;
    if (next !== revision) alternate.store.claimDurableExecutionOwnership({ expectedRevision: revision });
    assert.equal(alternate.store.getDurableLedgerSnapshot().ledger.revision, next);
    // Each row and all of its internal links pass a new writer's checks.
    const effects = { ...calls };
    row.envelope = other.envelope;
    trace.length = 0;
    assert.throws(() => writer.getOriginalRequestExecutionSnapshot(input.request),
      { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
    assert.deepEqual(trace, ['BEGIN', 'ROLLBACK']);
    assert.deepEqual(calls, effects);
    assert.throws(() => writer.getDurableExecutionSnapshot(), quarantined);
  });
}

test('live writers accept a peer insert before the original and remember the peer debit', t => {
  const row = {};
  const { store, config, runInput, calls, trace } = durableStore(t, 322n, {}, { row });
  const original = runInput('middle');
  const first = completeLive(store, 1, original, 'first');
  const earlier = JSON.parse(row.envelope);
  const peer = Store.openExisting(config);
  t.after(() => peer.close());
  const second = completeLive(peer, first, runInput('ahead'), 'second');
  const effects = { ...calls };
  const replay = expectedRevision => store.prepareDurableExecution({ ...original, expectedRevision });
  assert.equal(replay(first).disposition, 'STALE');
  assert.equal(replay(second).request.cachedResult.resultCode, 'first');
  const { ledger } = store.getDurableLedgerSnapshot();
  assert.deepEqual(ledger.state.requests.map(r => r.requestId), ['request.ahead', 'request.middle']);
  assert.equal(ledger.state.grants[0].consumedUnits, 2);
  row.envelope = storedEnvelope(earlier.ledgerState, earlier.executionState, second + 1);
  trace.length = 0;
  assert.throws(() => replay(second + 1), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  assert.deepEqual(trace, ['BEGIN IMMEDIATE', 'ROLLBACK']);
  assert.deepEqual(calls, effects);
});

for (const closed of ['REVOKED', 'EXPIRED']) {
  test('a live writer rejects an active revision after observing ' + closed, t => {
    const row = {};
    const { store, config, runInput, trace, advance, calls } = durableStore(t, 801n, {}, { row });
    const peer = Store.openExisting(config);
    t.after(() => peer.close());
    const active = JSON.parse(row.envelope);
    const { grantId } = runInput('late').request;
    if (closed === 'REVOKED') peer.revokeGrant({ grantId });
    else {
      advance(10_000);
      peer.getGrant(grantId);
      advance(-1);
    }
    assert.equal(store.load().state.grants[0].lifecycle, closed);
    const effects = { ...calls };
    row.envelope = storedEnvelope(active.ledgerState, active.executionState, 3);
    trace.length = 0;
    assert.throws(() => store.prepareDurableExecution({ ...runInput('late'), expectedRevision: 3 }),
      { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
    assert.deepEqual(trace, ['BEGIN IMMEDIATE', 'ROLLBACK']);
    assert.deepEqual(calls, effects);
    assert.throws(() => store.load(), quarantined);
  });
}

for (const change of ['replacement grant', 'changed price policy', 'missing offer version', 'different terminal state']) {
  test('a live writer refuses inconsistent funding history with a ' + change, t => {
    const row = {};
    const { store, config, trace, calls, runInput } = durableStore(t, 802n, {}, {
      row, twoHolders: true, otherOffers: [{ offerVersion: 2 }],
    });
    const { grantId } = runInput('first').request;
    store.revokeGrant({ grantId });
    const effects = { ...calls };
    const { ledgerState, executionState } = JSON.parse(row.envelope);
    if (change === 'replacement grant') {
      // Lose the unused second grant without reducing the number of grants.
      const model = InMemoryServiceCreditModel.fromState({
        deriveCost: () => 1, now: () => 2_000_000_000_000,
      }, {
        ...ledgerState,
        grants: ledgerState.grants.filter(grant => grant.grantId === grantId),
      });
      const { activationId, ...original } = ledgerState.grants.find(g => g.grantId !== grantId).activation;
      model.activateGrantFromTrustedRecord({ ...original, totalUnits: original.totalUnits + 1 });
      ledgerState.grants = model.exportState().grants;
    } else if (change === 'changed price policy') ledgerState.offers[0].costPolicyId = 'replacement';
    else if (change === 'missing offer version') ledgerState.offers[1].offerVersion = 3;
    else ledgerState.grants.find(g => g.grantId === grantId).lifecycle = 'EXPIRED';
    row.envelope = storedEnvelope(ledgerState, executionState, 3);
    // The row alone is well formed. Only an existing writer knows its predecessor.
    const fresh = Store.openExisting(config);
    fresh.close();
    trace.length = 0;
    assert.throws(() => store.getDurableExecutionSnapshot(), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
    assert.deepEqual(trace, ['BEGIN', 'ROLLBACK']);
    assert.deepEqual(calls, effects);
    assert.throws(() => store.load(), quarantined);
  });
}

test('an already revoked grant cannot gain another debit while staying revoked', t => {
  const row = {};
  const { store, runInput, trace, calls } = durableStore(t, 803n, {}, { row });
  const input = runInput('late');
  store.revokeGrant({ grantId: input.request.grantId });
  const other = {};
  const alternate = durableStore(t, 804n, {}, { row: other });
  completeLive(alternate.store, 1, input, 'other');
  alternate.store.revokeGrant({ grantId: input.request.grantId });
  row.envelope = other.envelope;
  trace.length = 0;
  assert.throws(() => store.getOriginalRequestExecutionSnapshot(input.request),
    { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  assert.deepEqual(trace, ['BEGIN', 'ROLLBACK']);
  assert.equal(calls.price, 0);
  assert.throws(() => store.load(), quarantined);
});

test('a peer may insert offers and grants and finish work started before revocation', t => {
  const { store, config, activation, runInput } = durableStore(t, 805n, {}, { offerVersion: 10 });
  const peer = Store.openExisting(config);
  t.after(() => peer.close());
  const input = runInput('early');
  const { grantId } = input.request;
  const { execution, revision } = peer.prepareDurableExecution({ expectedRevision: 1, ...input });
  const { executionId } = execution;
  const fenced = peer.persistDurableExecutionFence({ expectedRevision: revision, executionId });
  peer.revokeGrant({ grantId });
  assert.equal(store.load().state.grants[0].lifecycle, 'REVOKED');
  const outcome = peer.completeDurableExecution({
    expectedRevision: fenced.revision + 1, executionId,
    cachedResult: { statusCode: 200, contentType: 'application/json', resultCode: 'early' },
  });
  assert.equal(outcome.winner, 'SUCCEEDED');
  const offer = peer.getOffer({ offerId: 'offer', offerVersion: 10 });
  peer.registerOffer({ ...offer, offerVersion: 2 });
  peer.registerOffer({ ...offer, offerId: 'another' });
  const second = peer.activateGrantFromTrustedRecord({
    ...activation, offerVersion: 2, holderId: 'second', payer: 'second',
    sourceSettlementId: 'next', transactionId: 'mocktx:' + '2'.repeat(64),
    capabilityCommitment: 'sha256:' + 'b'.repeat(64),
  });
  const before = store.load();
  assert.deepEqual(before.state.offers.map(o => o.offerVersion), [10, 2, 10]);
  assert.equal(before.state.grants.find(g => g.grantId === grantId).consumedUnits, 1);
  assert.equal(store.getOriginalRequestExecutionSnapshot(input.request).request.cachedResult.resultCode, 'early');
  const next = runInput('other');
  next.request.grantId = second.grantId;
  completeLive(store, before.revision, next, 'second');
  assert.equal(peer.getGrant(second.grantId).consumedUnits, 1);
});

test('a rolled-back revocation does not hide a later peer debit and closure', t => {
  let refuse = true;
  const { store, config, runInput, trace } = durableStore(t, 807n, {
    beforeCommit({ operation }) {
      if (refuse && operation === 'revokeGrant') throw new Error('declared rollback');
    },
  });
  const input = runInput('middle');
  const { grantId } = input.request;
  assert.throws(() => store.revokeGrant({ grantId }), { code: 'SERVICE_CREDIT_STORE_CALLBACK_FAILED' });
  assert.deepEqual(trace.slice(-2), ['update', 'ROLLBACK']);
  refuse = false;
  const peer = Store.openExisting(config);
  t.after(() => peer.close());
  completeLive(peer, 1, input, 'done');
  peer.revokeGrant({ grantId });
  const after = store.load();
  assert.equal(after.revision, 5);
  assert.equal(after.state.grants[0].lifecycle, 'REVOKED');
  assert.equal(after.state.grants[0].consumedUnits, 1);
  assert.equal(store.getOriginalRequestExecutionSnapshot(input.request).request.cachedResult.resultCode, 'done');
});

test('revocation permits releasing a legacy reservation but prevents starting it', t => {
  const { store, config, runInput } = durableStore(t, 806n);
  const state = store.load().state;
  store.close();
  const row = {};
  const trace = useDatabase({ state, row, readOnly: false, compoundWrites: true });
  const writer = Store.openExisting(config);
  t.after(() => writer.close());
  const { request } = runInput('reserved');
  const key = { grantId: request.grantId, requestId: request.requestId };
  writer.reserveRequest(request);
  const prior = writer.load().state;
  writer.revokeGrant({ grantId: key.grantId });
  const existing = Store.openExisting(config);
  t.after(() => existing.close());
  const peer = Store.openExisting(config);
  t.after(() => peer.close());
  assert.equal(peer.releaseBeforeExecution(key).transitioned, true);
  assert.equal(writer.getGrant(key.grantId).heldUnits, 0);
  const alternate = InMemoryServiceCreditModel.fromState({ deriveCost: () => 1, now: config.now }, prior);
  assert.equal(alternate.beginExecution(key).executionAuthorized, true);
  alternate.revokeGrant({ grantId: key.grantId });
  row.envelope = storedEnvelope(alternate.exportState(), null, 3);
  trace.length = 0;
  assert.throws(() => existing.getRequest(key), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  assert.deepEqual(trace, ['BEGIN', 'ROLLBACK']);
});

test('a live ledger retains its execution generation before the first request', t => {
  const row = {};
  const { store, trace } = durableStore(t, 327n, {}, { row });
  const other = durableStore(t, 328n, {}, { capacity: 99 });
  const { ledger, execution } = other.store.getDurableLedgerSnapshot();
  assert.notEqual(execution.executionState.generation.generationId,
    store.getDurableExecutionSnapshot().executionState.generation.generationId);
  row.envelope = storedEnvelope(ledger.state, execution.executionState, execution.revision + 1);
  trace.length = 0;
  assert.throws(() => store.getDurableExecutionSnapshot(), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  assert.deepEqual(trace, ['BEGIN', 'ROLLBACK']);
});

test('a live ledger only remembers the result that committed after a rolled-back completion', t => {
  let refuse = true;
  const { store, prepare, trace, calls } = durableStore(t, 329n, {
    beforeCommit({ operation }) {
      if (refuse && operation === 'completeDurableExecution') throw new Error('declared rollback');
    },
  });
  const prepared = prepare(1, 'once');
  const { executionId } = prepared.execution;
  const { revision: expectedRevision } = store.persistDurableExecutionFence({
    expectedRevision: prepared.revision, executionId,
  });
  const finish = resultCode => store.completeDurableExecution({
    expectedRevision, executionId, cachedResult: { statusCode: 200, contentType: 'application/json', resultCode },
  });
  assert.throws(() => finish('aborted'), { code: 'SERVICE_CREDIT_STORE_CALLBACK_FAILED' });
  assert.deepEqual(trace.slice(-2), ['update', 'ROLLBACK']);
  refuse = false;
  const committed = finish('confirmed');
  assert.equal(committed.winner, 'SUCCEEDED');
  assert.equal(committed.revision, expectedRevision + 1);
  const replay = prepare(committed.revision, 'once');
  assert.equal(replay.disposition, 'UNCHANGED');
  assert.equal(replay.request.cachedResult.resultCode, 'confirmed');
  assert.equal(store.load().state.grants[0].consumedUnits, 1);
  assert.equal(calls.price, 1);
});

test('a live ledger cannot release a started request by recovering a previous preparation', t => {
  const row = {};
  const { store, prepare, calls, trace } = durableStore(t, 323n, {}, { row });
  const prepared = prepare(1, 'pending');
  const prior = JSON.parse(row.envelope);
  const fenced = store.persistDurableExecutionFence({
    expectedRevision: prepared.revision, executionId: prepared.execution.executionId,
  });
  const effects = { ...calls };
  const expectedRevision = fenced.revision + 1;
  row.envelope = storedEnvelope(prior.ledgerState, prior.executionState, expectedRevision);
  trace.length = 0;
  assert.throws(() => store.recoverDurableExecutionsAfterRestart({ expectedRevision }),
    { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  assert.deepEqual(trace, ['BEGIN IMMEDIATE', 'ROLLBACK']);
  assert.deepEqual(calls, effects);
});

test('a live ledger keeps a durable unknown sealed even when a peer row shows a success', t => {
  const row = {};
  const { store, prepare, runInput, calls, trace } = durableStore(t, 324n, {}, { row });
  const prepared = prepare(1, 'uncertain');
  const { executionId } = prepared.execution;
  const fenced = store.persistDurableExecutionFence({ expectedRevision: prepared.revision, executionId });
  const held = store.markDurableExecutionUnknown({
    expectedRevision: fenced.revision, executionId, reason: 'LOST_CONTROL',
  });
  const { ledger } = store.getDurableLedgerSnapshot();
  assert.equal(ledger.state.grants[0].heldUnits, 1);
  const alternate = durableStore(t, 325n);
  const revision = completeLive(alternate.store, 1, runInput('uncertain'), 'different');
  assert.equal(revision, held.revision);
  const replacement = alternate.store.getDurableLedgerSnapshot();
  assert.equal(replacement.execution.executionState.executions[0].executionId, executionId);
  row.envelope = storedEnvelope(replacement.ledger.state, replacement.execution.executionState, revision + 1);
  trace.length = 0;
  assert.throws(() => store.getDurableLedgerSnapshot(), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  assert.deepEqual(trace, ['BEGIN', 'ROLLBACK']);
  assert.equal(calls.price, 1);
});

test('a live ledger allows legacy reconciliation but keeps its result after durable initialization', t => {
  const { store, config, runInput } = durableStore(t, 326n);
  const state = store.load().state;
  store.close();
  const row = {};
  const trace = useDatabase({ readOnly: false, compoundWrites: true, state, row });
  const writer = Store.openExisting(config);
  t.after(() => writer.close());
  const { request } = runInput('before');
  const key = { grantId: request.grantId, requestId: request.requestId };
  const cachedResult = { statusCode: 200, contentType: 'application/json', resultCode: 'legacy' };
  writer.reserveRequest(request);
  writer.beginExecution(key);
  writer.markOutcomeUnknown(key);
  writer.reconcileRequest({ ...key, outcome: 'SUCCEEDED', cachedResult });
  const initialized = writer.initializeDurableExecution({
    expectedRevision: writer.load().revision, ledgerId: 'ledger.local', capacity: 100,
    policy: { policyId: 'execution.fixed', policyVersion: 1, maxDurationMs: 5_000 },
  });
  completeLive(writer, initialized.revision, runInput('after'), 'linked');
  assert.deepEqual(writer.getRequest(key).cachedResult, cachedResult);
  const current = JSON.parse(row.envelope);
  const legacy = current.ledgerState.requests.find(item => item.requestId === key.requestId);
  legacy.cachedResult.resultCode = 'changed';
  row.envelope = storedEnvelope(current.ledgerState, current.executionState, current.revision + 1);
  trace.length = 0;
  assert.throws(() => writer.getRequest(key), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  assert.deepEqual(trace, ['BEGIN', 'ROLLBACK']);
});

test('a writer that observed 100 charges cannot dispatch the last request after a newer row loses it', async t => {
  // Load the owner after the memory fixture has captured both store ports.
  const { createDurableServiceCreditExecutionOwner } = await import('../src/service-credit-durable-execution-owner.js');
  const row = {};
  const { store, runInput, config, calls, trace } = durableStore(t, 330n, {}, { row, receipt: true });
  const started = [];
  function ownerFor(connection) {
    return createDurableServiceCreditExecutionOwner({
      store: connection,
      deadlineRuntime: { monotonicNowNs: () => 0n, schedule: wake => wake, cancel() {} },
      execute({ executionId }) {
        started.push(executionId);
        return Object.freeze({ resultCode: issuedExecutionReceiptCode(executionId) });
      },
    });
  }
  const original = ownerFor(store);
  let previous;
  try {
    for (let id = 1; id <= 100; id++) {
      if (id === 100) previous = JSON.parse(row.envelope);
      assert.equal((await original.run(runInput(id))).status, 'SUCCEEDED');
    }
    assert.equal((await original.run(runInput(100))).status, 'CACHED_SUCCESS');
    assert.equal(started.length, 100);
    assert.equal(new Set(started).size, 100);
    assert.equal(calls.price, 100);
  } finally { await original.close(); store.close(); }

  const writer = Store.openExisting(config);
  const attached = ownerFor(writer);
  try {
    const before = writer.getDurableLedgerSnapshot();
    assert.equal(before.ledger.state.grants[0].consumedUnits, 100);
    assert.equal(previous.ledgerState.grants[0].consumedUnits, 99);
    const effects = { ...calls };
    const restores = t.mock.method(InMemoryServiceCreditModel, 'fromState').mock;
    const committed = row.envelope;
    trace.length = 0;
    for (const id of [1, 50, 100]) {
      const { grantId, requestId } = runInput(id).request;
      const request = writer.getRequest({ grantId, requestId });
      assert.equal(request.cachedResult.resultCode, issuedExecutionReceiptCode(started[id - 1]));
    }
    assert.equal(restores.callCount(), 0);
    assert.deepEqual(trace, ['BEGIN', 'COMMIT', 'BEGIN', 'COMMIT', 'BEGIN', 'COMMIT']);
    assert.equal(row.envelope, committed);
    assert.deepEqual(calls, effects);
    row.envelope = storedEnvelope(previous.ledgerState, previous.executionState, before.ledger.revision + 1);
    trace.length = 0;
    const held = { code: 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED' };
    await assert.rejects(attached.run(runInput(100)), held);
    await assert.rejects(attached.run(runInput(100)), held);
    assert.deepEqual(trace, ['BEGIN', 'ROLLBACK']);
    assert.equal(started.length, 100);
    assert.deepEqual(calls, effects);
  } finally { await attached.close(); writer.close(); }
});
