// The real store and execution contract share the fixture's in-memory ports.
import assert from 'node:assert/strict';
import test from 'node:test';
import { durableStore, Store } from '../qualification/service-credit-ledger-memory.fixture.mjs';

const { createServiceCreditExecutionContract, resolveInterruptedServiceCreditExecutions } =
  await import('../src/service-credit-execution-contract.js');
const { createDurableServiceCreditExecutionOwner: createOwner } =
  await import('../src/service-credit-durable-execution-owner.js');
const { resolveInterruptedIssuedReceipts, summarizeIssuedProviderExecutions } =
  await import('../src/issued-provider-interrupted-executions.js');
const { ISSUED_RECEIPT_COST_POLICY, issuedExecutionReceiptResult } =
  await import('../src/service-credit-execution-receipt.js');

const cachedResult = resultCode => ({ statusCode: 200, contentType: 'application/json', resultCode });
const completion = (executionId, resultCode = 'receipt.original') => ({ executionId, cachedResult: cachedResult(resultCode) });
const balance = store => {
  const [grant] = store.getDurableLedgerSnapshot().ledger.state.grants;
  return [grant.availableUnits, grant.heldUnits, grant.consumedUnits];
};
const generation = store => store.getDurableExecutionSnapshot().executionState.generation;
const invalid = { code: 'SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT' };

/** Stops request 1 at one durable step and returns a reopened store. */
function interrupted(t, inode, step) {
  const { store, config, prepare, runInput, advance } = durableStore(t, inode);
  const { executionId } = prepare(1, 1).execution;
  if (step !== 'prepared') store.persistDurableExecutionFence({ expectedRevision: 2, executionId });
  if (step === 'late') {
    advance(1_000);
    const late = store.completeDurableExecution({ expectedRevision: 3, ...completion(executionId) });
    assert.equal(late.winner, 'OUTCOME_UNKNOWN');
  }
  store.close();
  const reopened = Store.openExisting(config);
  t.after(() => reopened.close());
  return { store: reopened, executionId, runInput, revision: reopened.getDurableExecutionSnapshot().revision };
}

/** One owner serves one store handle, like the service session does. */
function executor(store) {
  const invocations = [];
  const owner = createOwner({
    store,
    deadlineRuntime: { monotonicNowNs: () => 0n, schedule: wake => wake, cancel() {} },
    execute({ executionId }) { invocations.push(executionId); return { resultCode: 'receipt.next' }; },
  });
  return { invocations, run: input => owner.run(input) };
}

for (const [index, [step, seal]] of [['fenced', null], ['late', 'DEADLINE_EXPIRED']].entries()) {
  test(`a ${step} request keeps its one charge and reopens the grant after resolution`, async t => {
    const { store, executionId, runInput, revision } = interrupted(t, 400n + BigInt(index), step);
    assert.equal(generation(store).seal?.reason ?? null, seal);
    assert.deepEqual(balance(store), [124, 1, 0]);
    const { run, invocations } = executor(store);
    // Before the resolution every other request of this grant is refused.
    assert.deepEqual(await run(runInput(2)), { status: 'RECOVERY_REQUIRED', cachedResult: null });
    assert.deepEqual(balance(store), [124, 1, 0]);

    const resolution = store.resolveInterruptedDurableExecutions({
      expectedRevision: revision, completions: [completion(executionId)],
    });
    assert.deepEqual(resolution, {
      disposition: 'APPLIED', revision: revision + 1, noInvocationCount: 0, completedCount: 1,
    });
    assert.deepEqual([generation(store).state, generation(store).seal], ['OPEN', null]);
    assert.deepEqual(balance(store), [124, 0, 1]);

    assert.deepEqual(await run(runInput(1)), {
      status: 'CACHED_SUCCESS', cachedResult: cachedResult('receipt.original'),
    });
    assert.deepEqual(invocations, []);
    assert.equal((await run(runInput(2))).status, 'SUCCEEDED');
    assert.equal(invocations.length, 1);
    assert.deepEqual(balance(store), [123, 0, 2]);
  });
}

test('a request that never started is released without a result', async t => {
  const { store, executionId, runInput, revision } = interrupted(t, 402n, 'prepared');
  assert.throws(() => store.resolveInterruptedDurableExecutions({
    expectedRevision: revision, completions: [completion(executionId)],
  }), invalid);
  const resolution = store.resolveInterruptedDurableExecutions({ expectedRevision: revision, completions: [] });
  assert.deepEqual([resolution.noInvocationCount, resolution.completedCount], [1, 0]);
  assert.deepEqual(balance(store), [125, 0, 0]);
  const { run } = executor(store);
  assert.equal((await run(runInput(1))).status, 'NOT_INVOKED');
  assert.equal((await run(runInput(2))).status, 'SUCCEEDED');
});

test('a grant that closed in the meantime keeps its lifecycle and its charge', t => {
  const { store, executionId } = interrupted(t, 406n, 'fenced');
  const [{ grantId }] = store.getDurableLedgerSnapshot().ledger.state.grants;
  store.revokeGrant({ grantId });
  const { revision } = store.getDurableExecutionSnapshot();
  store.resolveInterruptedDurableExecutions({ expectedRevision: revision, completions: [completion(executionId)] });
  const [grant] = store.getDurableLedgerSnapshot().ledger.state.grants;
  assert.deepEqual([grant.lifecycle, grant.availableUnits, grant.heldUnits, grant.consumedUnits], ['REVOKED', 124, 0, 1]);
});

test('an incomplete, foreign, repeated or malformed result changes nothing', t => {
  const { store, executionId, revision } = interrupted(t, 403n, 'fenced');
  const before = store.getDurableLedgerSnapshot();
  const foreign = `sha256:${'f'.repeat(64)}`;
  for (const completions of [
    [],
    [completion(foreign)],
    [completion(executionId), completion(executionId)],
    [completion(executionId), completion(foreign)],
    [{ ...completion(executionId), extra: true }],
    [{ executionId, cachedResult: { ...cachedResult('receipt.original'), contentType: 'text/plain' } }],
    Object.defineProperty([], 0, { enumerable: true, get() { return assert.fail('an accessor ran'); } }),
    new Array(1),
    null,
  ]) {
    assert.throws(() => store.resolveInterruptedDurableExecutions({ expectedRevision: revision, completions }), invalid);
  }
  assert.equal(store.resolveInterruptedDurableExecutions({
    expectedRevision: revision - 1, completions: [completion(executionId)],
  }).disposition, 'STALE');
  assert.deepEqual(store.getDurableLedgerSnapshot(), before);
});

test('a ledger without interruptions stays unchanged', async t => {
  const { store, runInput } = durableStore(t, 404n);
  await executor(store).run(runInput(1));
  const before = store.getDurableLedgerSnapshot();
  assert.deepEqual(store.resolveInterruptedDurableExecutions({
    expectedRevision: before.ledger.revision, completions: [],
  }), { disposition: 'UNCHANGED', revision: before.ledger.revision, noInvocationCount: 0, completedCount: 0 });
  assert.deepEqual(store.getDurableLedgerSnapshot(), before);
});

test('only the resolving process accepts the resolution of an unknown outcome', t => {
  const { store, config, prepare } = durableStore(t, 405n);
  const { executionId } = prepare(1, 1).execution;
  store.persistDurableExecutionFence({ expectedRevision: 2, executionId });
  store.markDurableExecutionUnknown({ expectedRevision: 3, executionId, reason: 'LOST_CONTROL' });
  const earlier = Store.openExisting(config);
  t.after(() => earlier.close());
  assert.deepEqual(balance(earlier), [124, 1, 0]);
  const resolve = () => store.resolveInterruptedDurableExecutions({ expectedRevision: 4, completions: [completion(executionId)] });
  assert.equal(resolve().disposition, 'APPLIED');
  assert.equal(resolve().disposition, 'STALE');
  assert.deepEqual(balance(store), [124, 0, 1]);
  // A process that still holds the unknown outcome stops instead of going on.
  assert.throws(() => earlier.getDurableLedgerSnapshot(), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  const later = Store.openExisting(config);
  t.after(() => later.close());
  assert.deepEqual(later.getDurableLedgerSnapshot(), store.getDurableLedgerSnapshot());
});

test('an empty contract state needs no resolution', () => {
  const state = createServiceCreditExecutionContract({
    ledgerId: 'ledger.empty', policy: { policyId: 'policy.empty', policyVersion: 1, maxDurationMs: 1 }, capacity: 1,
  });
  assert.deepEqual(resolveInterruptedServiceCreditExecutions({ state, completions: [] }), {
    state, transitioned: false, noInvocationCount: 0, completedCount: 0,
  });
});

/** The provider's port to one ledger. A test can replace single entries. */
const receiptPort = (store, changes = {}) => ({
  costPolicyId: ISSUED_RECEIPT_COST_POLICY,
  readExecutions: () => store.getDurableExecutionSnapshot(),
  resolveExecutions: input => store.resolveInterruptedDurableExecutions(input),
  ...changes,
});

test('a receipt is derived from its execution and no other result is accepted', t => {
  const { store, config, prepare } = durableStore(t, 407n, {}, { receipt: true });
  const { executionId } = prepare(1, 1).execution;
  store.persistDurableExecutionFence({ expectedRevision: 2, executionId });
  const before = store.getDurableLedgerSnapshot();
  assert.deepEqual(summarizeIssuedProviderExecutions(before.execution.executionState), { generation: 'OPEN', unresolved: 1 });
  assert.throws(() => store.resolveInterruptedDurableExecutions({
    expectedRevision: 3, completions: [completion(executionId, `sha256:${'0'.repeat(64)}`)],
  }), { code: 'SERVICE_CREDIT_STORE_INVARIANT_VIOLATION' });
  const stale = () => ({ disposition: 'STALE', revision: 9, noInvocationCount: 0, completedCount: 0 });
  for (const changes of [
    { costPolicyId: 'fixed' },
    { resolveExecutions: stale },
    { resolveExecutions: () => ({ disposition: 'APPLIED', revision: 4, noInvocationCount: 1, completedCount: 0 }) },
  ]) assert.throws(() => resolveInterruptedIssuedReceipts(receiptPort(store, changes)), TypeError);
  assert.deepEqual(store.getDurableLedgerSnapshot(), before);

  const resolved = completed => ({ status: 'RESOLVED', completed, released: 0, authority: 'NONE' });
  assert.deepEqual(resolveInterruptedIssuedReceipts(receiptPort(store)), resolved(1));
  assert.deepEqual(resolveInterruptedIssuedReceipts(receiptPort(store)), resolved(0));
  // Another process changed the ledger after it was read. Report no result.
  assert.throws(() => resolveInterruptedIssuedReceipts(receiptPort(store, { resolveExecutions: stale })), TypeError);
  store.close();
  const reopened = Store.openExisting(config);
  t.after(() => reopened.close());
  const { ledger, execution } = reopened.getDurableLedgerSnapshot();
  assert.deepEqual(ledger.state.requests[0].cachedResult, issuedExecutionReceiptResult(executionId));
  assert.deepEqual(summarizeIssuedProviderExecutions(execution.executionState), { generation: 'OPEN', unresolved: 0 });
});
