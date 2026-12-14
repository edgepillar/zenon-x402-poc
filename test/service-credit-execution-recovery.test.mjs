// The real execution owner and store share the fixture's in-memory ports.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store, durableStore } from '../qualification/service-credit-ledger-memory.fixture.mjs';

// Load the owner only after the fixture has bound the store to its memory ports.
const { createDurableServiceCreditExecutionOwner: createOwner } =
  await import('../src/service-credit-durable-execution-owner.js');

test('a missing writer reservation stops preparation before pricing or updating the ledger', t => {
  const boundary = {};
  const { store, config, trace, calls, prepare } = durableStore(t, 949n, {}, { boundary });
  const before = store.getDurableLedgerSnapshot();
  const callbacks = { ...calls };
  const start = trace.length;
  boundary.ignore = 'BEGIN IMMEDIATE';
  assert.throws(() => prepare(1, 1), { code: 'SERVICE_CREDIT_STORE_TRANSACTION_FAILED' });
  assert.deepEqual(calls, callbacks);
  assert.deepEqual(trace.slice(start), ['BEGIN IMMEDIATE', 'close']);
  assert.throws(() => store.load(), { code: 'SERVICE_CREDIT_STORE_CLOSED' });
  const reopened = Store.openExisting(config);
  t.after(() => reopened.close());
  assert.deepEqual(reopened.getDurableLedgerSnapshot(), before);
});

for (const [index, cut] of ['persistDurableExecutionFence', 'completeDurableExecution'].entries()) {
  test('an active transaction after the ' + cut + ' commit withholds the receipt', async t => {
    const invoked = cut === 'completeDurableExecution';
    const expectedCalls = invoked ? 1 : 0;
    let calls = 0;
    let acknowledgements = 0;
    const boundary = {};
    const { store, config, runInput, trace, calls: callbacks } = durableStore(t, 950n + BigInt(index), {
      beforeCommit({ operation }) {
        if (operation === cut) boundary.ignore = 'COMMIT';
      },
      afterCommit({ operation }) {
        if (operation === cut) acknowledgements++;
      },
    }, { boundary });
    const original = runInput(1);
    const deadlineRuntime = { monotonicNowNs: () => 0n, schedule: wake => wake, cancel() {} };
    const execute = () => { calls++; return { resultCode: 'once' }; };
    const owner = createOwner({ store, execute, deadlineRuntime });
    const held = { code: 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED' };
    await assert.rejects(owner.run(original), held);
    assert.equal(boundary.ignore, null);
    assert.equal(calls, expectedCalls);
    assert.equal(acknowledgements, 0);
    assert.deepEqual(trace.slice(-3), ['COMMIT', 'ROLLBACK', 'close']);
    await assert.rejects(owner.run(original), held);
    await owner.close();
    assert.throws(() => store.load(), { code: 'SERVICE_CREDIT_STORE_CLOSED' });

    const reopened = Store.openExisting({ ...config, testHooks: {} });
    t.after(() => reopened.close());
    const before = reopened.getDurableLedgerSnapshot();
    const [record] = before.execution.executionState.executions;
    assert.equal(before.ledger.revision, invoked ? 3 : 2);
    assert.equal(record.fencePhase, invoked ? 'MAY_HAVE_STARTED' : 'PREPARED');
    assert.equal(record.terminalClassification, 'NONE');
    const recovery = reopened.recoverDurableExecutionsAfterRestart({ expectedRevision: before.ledger.revision });
    assert.equal(recovery.noInvocationCount, 1 - expectedCalls);
    assert.equal(recovery.outcomeUnknownCount, expectedCalls);
    const reader = createOwner({ store: reopened, execute, deadlineRuntime });
    t.after(() => reader.close());
    const after = reopened.getDurableLedgerSnapshot();
    assert.deepEqual(await reader.run(original), {
      status: invoked ? 'OUTCOME_UNKNOWN' : 'NOT_INVOKED', cachedResult: null,
    });
    assert.equal(calls, expectedCalls);
    assert.equal(after.execution.executionState.executions[0].executionId, record.executionId);
    const [grant] = after.ledger.state.grants;
    assert.deepEqual([grant.availableUnits, grant.heldUnits, grant.consumedUnits], invoked ? [124, 1, 0] : [125, 0, 0]);
    assert.equal(callbacks.price, 1);
    assert.deepEqual(reopened.getDurableLedgerSnapshot(), after);
  });
}

test('a rolled-back preparation cannot reach the next transaction or change deadline release', t => {
  let refuse = true;
  const { store, trace, prepare, advance, calls } = durableStore(t, 252n, {
    beforeCommit({ operation, changed }) {
      if (operation === 'prepareDurableExecution' && changed && refuse) throw new Error('declared rollback');
    },
  });
  const before = store.getDurableLedgerSnapshot();
  assert.equal(prepare(0, 1).disposition, 'STALE');
  assert.deepEqual(calls, { now: 0, price: 0 });
  assert.throws(() => prepare(1, 1), { code: 'SERVICE_CREDIT_STORE_CALLBACK_FAILED' });
  assert.deepEqual(trace.slice(-2), ['update', 'ROLLBACK']);
  assert.deepEqual(store.getDurableLedgerSnapshot(), before);
  refuse = false;
  advance(1_000);
  const prepared = prepare(1, 1);
  assert.equal(prepared.disposition, 'APPLIED');
  advance(1_000);
  const fence = store.persistDurableExecutionFence({
    expectedRevision: prepared.revision, executionId: prepared.execution.executionId,
  });
  assert.equal(fence.execution.terminalReason, 'DEADLINE_REACHED');
  const { ledger } = store.getDurableLedgerSnapshot();
  assert.equal(ledger.revision, 3);
  assert.equal(ledger.state.requests[0].state, 'FAILED_RELEASED');
  assert.deepEqual(ledger.state.grants, before.ledger.state.grants);
  assert.deepEqual(calls, { now: 3, price: 2 });
});

for (const [index, phase] of ['prepared', 'fenced', 'unknown'].entries()) {
  test(`reopening the committed memory envelope after ${phase} preserves release or hold`, t => {
    const { store, config, prepare, calls } = durableStore(t, 253n + BigInt(index));
    const prepared = prepare(1, 1);
    const { executionId } = prepared.execution;
    let expectedRevision = prepared.revision;
    if (phase !== 'prepared') {
      expectedRevision = store.persistDurableExecutionFence({ expectedRevision, executionId }).revision;
    }
    if (phase === 'unknown') {
      const unknown = store.markDurableExecutionUnknown({ expectedRevision, executionId, reason: 'LOST_CONTROL' });
      assert.equal(unknown.winner, 'OUTCOME_UNKNOWN');
      expectedRevision = unknown.revision;
    }
    store.close();
    const reopened = Store.openExisting(config);
    t.after(() => reopened.close());
    const recovery = reopened.recoverDurableExecutionsAfterRestart({ expectedRevision });
    assert.equal(recovery.disposition, phase === 'unknown' ? 'UNCHANGED' : 'APPLIED');
    assert.equal(recovery.noInvocationCount, phase === 'prepared' ? 1 : 0);
    assert.equal(recovery.outcomeUnknownCount, phase === 'fenced' ? 1 : 0);
    const { ledger } = reopened.getDurableLedgerSnapshot();
    const [grant] = ledger.state.grants;
    assert.equal(ledger.state.requests[0].state, phase === 'prepared' ? 'FAILED_RELEASED' : 'OUTCOME_UNKNOWN');
    assert.deepEqual([grant.availableUnits, grant.heldUnits, grant.consumedUnits],
      phase === 'prepared' ? [125, 0, 0] : [124, 1, 0]);
    assert.equal(calls.price, 1);
  });
}

for (const [index, [cut, status, requestState, balance]] of [
  ['prepareDurableExecution', 'NOT_INVOKED', 'FAILED_RELEASED', [125, 0, 0]],
  ['persistDurableExecutionFence', 'OUTCOME_UNKNOWN', 'OUTCOME_UNKNOWN', [124, 1, 0]],
  ['completeDurableExecution', 'CACHED_SUCCESS', 'SUCCEEDED', [124, 0, 1]],
].entries()) {
  test('losing the receipt after ' + cut + ' preserves the committed original', async t => {
    let lost = 0;
    let starts = 0;
    const { store, config, runInput, calls, trace } = durableStore(t, 275n + BigInt(index), {
      afterCommit({ operation, changed }) {
        if (operation === cut && changed) {
          lost++;
          throw new Error('simulated receipt loss');
        }
      },
    });
    const original = runInput(1);
    const deadlineRuntime = { monotonicNowNs: () => 0n, schedule: wake => wake, cancel() {} };
    const execute = () => { starts++; return { resultCode: 'original' }; };
    const first = createOwner({ store, deadlineRuntime, execute });
    await assert.rejects(first.run(original), { code: 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED' });
    await assert.rejects(first.run(original), { code: 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED' });
    assert.equal(lost, 1);
    const completed = status === 'CACHED_SUCCESS';
    assert.equal(starts, completed ? 1 : 0);
    await first.close();
    store.close();

    const reopened = Store.openExisting({ ...config, testHooks: {} });
    t.after(() => reopened.close());
    const reader = createOwner({ store: reopened, deadlineRuntime, execute });
    t.after(() => reader.close());
    const before = reopened.getDurableLedgerSnapshot();
    const { revision } = before.ledger;
    assert.equal(revision, 2 + index);
    const [record] = before.execution.executionState.executions;
    const { requestDigest, costUnits, ...input } = record.request;
    assert.deepEqual(input, original.request);
    assert.equal(costUnits, 1);
    assert.equal(requestDigest, before.ledger.state.requests[0].requestDigest);
    const cachedResult = completed
      ? { statusCode: 200, contentType: 'application/json', resultCode: 'original' }
      : null;
    assert.deepEqual(await reader.run(original), {
      status: completed ? 'CACHED_SUCCESS' : 'RECOVERY_REQUIRED', cachedResult,
    });
    assert.deepEqual(reopened.getDurableLedgerSnapshot(), before);

    const recover = expectedRevision => reopened.recoverDurableExecutionsAfterRestart({ expectedRevision });
    const recovered = recover(revision);
    assert.equal(recovered.disposition, completed ? 'UNCHANGED' : 'APPLIED');
    assert.equal(recovered.noInvocationCount, status === 'NOT_INVOKED' ? 1 : 0);
    assert.equal(recovered.outcomeUnknownCount, status === 'OUTCOME_UNKNOWN' ? 1 : 0);
    const after = reopened.getDurableLedgerSnapshot();
    assert.equal(after.ledger.revision, completed ? revision : revision + 1);
    assert.equal(after.ledger.state.requests.length, 1);
    assert.equal(after.ledger.state.requests[0].state, requestState);
    const [terminal] = after.execution.executionState.executions;
    assert.equal(terminal.executionId, record.executionId);
    assert.deepEqual(terminal.request, record.request);
    const [grant] = after.ledger.state.grants;
    assert.deepEqual([grant.availableUnits, grant.heldUnits, grant.consumedUnits], balance);
    assert.equal(recover(revision).disposition, completed ? 'UNCHANGED' : 'STALE');
    assert.equal(recover(after.ledger.revision).disposition, 'UNCHANGED');
    assert.deepEqual(await reader.run(original), { status, cachedResult });
    assert.deepEqual(reopened.getDurableLedgerSnapshot(), after);
    assert.equal(starts, completed ? 1 : 0);
    assert.equal(calls.price, 1);
    assert.equal(trace.filter(event => event === 'update').length, after.ledger.revision);
  });
}

test('a late callback cannot replace a held result after a peer recovers the fence', async t => {
  const { store, config, runInput, calls, trace } = durableStore(t, 278n);
  const peer = Store.openExisting(config);
  t.after(() => peer.close());
  const pending = Promise.withResolvers();
  const deadlineRuntime = { monotonicNowNs: () => 0n, schedule: wake => wake, cancel() {} };
  let starts = 0;
  const first = createOwner({
    store, deadlineRuntime,
    execute() { starts++; return pending.promise; },
  });
  const original = runInput(1);
  const running = first.run(original);
  let held;
  try {
    assert.equal(starts, 1);
    const before = peer.getDurableLedgerSnapshot();
    assert.equal(before.execution.executionState.executions[0].fencePhase, 'MAY_HAVE_STARTED');
    const recovery = peer.recoverDurableExecutionsAfterRestart({ expectedRevision: before.ledger.revision });
    assert.equal(recovery.outcomeUnknownCount, 1);
    held = peer.getDurableLedgerSnapshot();
    assert.equal(held.ledger.revision, before.ledger.revision + 1);
    assert.equal(held.ledger.state.requests[0].state, 'OUTCOME_UNKNOWN');
  } finally {
    pending.resolve({ resultCode: 'late' });
  }
  const unknown = { status: 'OUTCOME_UNKNOWN', cachedResult: null };
  // A foreign revision retires the previous owner. Only the new reader
  // can report the outcome recorded by recovery.
  const retired = { code: 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED' };
  await assert.rejects(running, retired);
  await assert.rejects(first.run(original), retired);
  assert.deepEqual(peer.getDurableLedgerSnapshot(), held);
  await first.close();
  const reader = createOwner({
    store: peer, deadlineRuntime,
    execute() { starts++; return { resultCode: 'unexpected' }; },
  });
  t.after(() => reader.close());
  assert.deepEqual(await reader.run(original), unknown);
  assert.deepEqual(peer.getDurableLedgerSnapshot(), held);
  const [grant] = held.ledger.state.grants;
  assert.deepEqual([grant.availableUnits, grant.heldUnits, grant.consumedUnits], [124, 1, 0]);
  assert.equal(starts, 1);
  assert.equal(calls.price, 1);
  assert.equal(trace.filter(event => event === 'update').length, 4);
});

const targetNs = 1_000_000_000n;
for (const [index, [stage, sample]] of [
  ['schedule', targetNs],
  ['revision', targetNs - 1n],
  ['revision', targetNs],
  ['revision', targetNs + 1n],
  ['revision', -1n],
  ['wake', targetNs],
].entries()) {
  test(`the final start check accounts for ${stage} delay at ${sample} ns`, async t => {
    let now = 0n;
    let armed = false;
    let cancellations = 0;
    let starts = 0;
    let wake;
    const { store, calls, trace, runInput } = durableStore(t, 260n + BigInt(index), {
      afterCommit({ operation }) {
        if (armed && operation === 'getDurableExecutionSnapshot' && stage === 'revision') now = sample;
      },
    });
    const owner = createOwner({
      store,
      deadlineRuntime: {
        monotonicNowNs() {
          if (stage === 'wake' && armed) {
            now = sample;
            wake();
          }
          return now + 1n;
        },
        schedule(callback) {
          wake = callback;
          armed = true;
          if (stage === 'schedule') now = sample;
          return callback;
        },
        cancel(handle) {
          assert.equal(handle, wake);
          armed = false;
          cancellations++;
        },
      },
      execute() { starts++; return { resultCode: 'done' }; },
    });
    const succeeded = sample >= 0n && sample < targetNs;
    const run = owner.run(runInput(1));
    if (sample < 0n) {
      await assert.rejects(run, { code: 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED' });
    } else {
      assert.equal((await run).status, succeeded ? 'SUCCEEDED' : 'OUTCOME_UNKNOWN');
    }
    await owner.close();
    assert.equal(starts, succeeded ? 1 : 0);
    assert.equal(cancellations, 1);
    assert.equal(armed, false);
    wake();
    const { ledger, execution } = store.getDurableLedgerSnapshot();
    const [grant] = ledger.state.grants;
    const [record] = execution.executionState.executions;
    assert.equal(ledger.revision, 4);
    assert.equal(trace.filter(event => event === 'update').length, 4);
    assert.equal(record.terminalClassification, succeeded ? 'SUCCEEDED' : 'OUTCOME_UNKNOWN');
    assert.equal(record.uncertaintyReason, succeeded ? null : sample < 0n ? 'LOST_CONTROL' : 'DEADLINE_EXPIRED');
    assert.deepEqual([grant.availableUnits, grant.heldUnits, grant.consumedUnits],
      succeeded ? [124, 0, 1] : [124, 1, 0]);
    assert.deepEqual(calls, { now: succeeded ? 3 : 2, price: 1 });
  });
}

test('a revision change while arming the deadline retires the owner before dispatch', async t => {
  const { store, config, runInput, trace } = durableStore(t, 266n);
  const other = Store.openExisting(config);
  t.after(() => other.close());
  let starts = 0;
  let cancellations = 0;
  let winner;
  const owner = createOwner({
    store,
    deadlineRuntime: {
      monotonicNowNs: () => 0n,
      schedule(callback) {
        other.recoverDurableExecutionsAfterRestart({ expectedRevision: 3 });
        winner = other.getDurableLedgerSnapshot();
        return callback;
      },
      cancel() { cancellations++; },
    },
    execute() { starts++; return { resultCode: 'late' }; },
  });
  const held = { code: 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED' };
  await assert.rejects(owner.run(runInput(1)), held);
  await assert.rejects(owner.run(runInput(2)), held);
  await owner.close();
  assert.equal(starts, 0);
  assert.equal(cancellations, 1);
  assert.equal(winner.ledger.revision, 4);
  assert.equal(winner.ledger.state.requests[0].state, 'OUTCOME_UNKNOWN');
  assert.equal(winner.ledger.state.grants[0].heldUnits, 1);
  assert.deepEqual(store.getDurableLedgerSnapshot(), winner);
  assert.equal(trace.filter(event => event === 'update').length, 4);
});

test('pre-start cancellation failure keeps the debit held across replay by a new owner', async t => {
  const { store, config, runInput, calls, trace } = durableStore(t, 268n);
  let now = 0n;
  let starts = 0;
  let cancellations = 0;
  let wake;
  const execute = () => { starts++; return { resultCode: 'late' }; };
  const owner = createOwner({
    store, execute,
    deadlineRuntime: {
      monotonicNowNs: () => now,
      schedule(callback) { wake = callback; now = targetNs; return callback; },
      cancel() { cancellations++; throw new Error('declared cancellation failure'); },
    },
  });
  const original = runInput(1);
  const held = { code: 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED' };
  await assert.rejects(owner.run(original), held);
  await assert.rejects(owner.run(original), held);
  let closed = false;
  owner.close().then(() => { closed = true; });
  const before = store.getDurableLedgerSnapshot();
  assert.equal(before.execution.executionState.executions[0].uncertaintyReason, 'LOST_CONTROL');
  assert.equal(before.ledger.state.grants[0].heldUnits, 1);
  const other = Store.openExisting(config);
  t.after(() => other.close());
  const reader = createOwner({
    store: other, execute,
    deadlineRuntime: { monotonicNowNs: () => now, schedule: callback => callback, cancel() {} },
  });
  const offset = trace.length;
  wake();
  assert.deepEqual(await reader.run(original), { status: 'OUTCOME_UNKNOWN', cachedResult: null });
  await reader.close();
  assert.equal(closed, false);
  assert.equal(trace.slice(offset).includes('BEGIN IMMEDIATE'), false);
  assert.deepEqual(other.getDurableLedgerSnapshot(), before);
  assert.deepEqual([starts, cancellations, calls.price], [0, 1, 1]);
});

for (const sameRequest of [true, false]) {
  test('two owners read the same revision for ' + (sameRequest ? 'one original' : 'distinct originals'), async t => {
    let winningRun;
    const { store, config, runInput, calls, trace } = durableStore(t, sameRequest ? 273n : 274n, {
      afterCommit({ operation }) {
        // Keep the contender's first snapshot while the other handle prepares
        // and fences the winner. No transaction is open across the two reads.
        if (operation === 'getDurableExecutionSnapshot' && !winningRun) {
          winningRun = winner.run(original);
        }
      },
    });
    const independent = { ...config, testHooks: {} };
    const other = Store.openExisting(independent);
    t.after(() => other.close());
    const original = runInput(1);
    const contenderInput = sameRequest ? original : runInput(2);
    const starts = [];
    const deadlineRuntime = { monotonicNowNs: () => 0n, schedule: wake => wake, cancel() {} };
    const winner = createOwner({
      store: other, deadlineRuntime,
      execute() { starts.push('winner'); return { resultCode: 'winner' }; },
    });
    const contender = createOwner({
      store, deadlineRuntime,
      execute() { starts.push('contender'); return { resultCode: 'contender' }; },
    });
    const lost = await contender.run(contenderInput);
    const done = await winningRun;
    assert.deepEqual(lost, { status: 'STALE', cachedResult: null });
    assert.equal(done.status, 'SUCCEEDED');
    assert.equal(done.cachedResult.resultCode, 'winner');
    assert.deepEqual(starts, ['winner']);
    assert.equal(calls.price, 1);
    await contender.close();
    await winner.close();
    store.close();
    other.close();

    const reopened = Store.openExisting(independent);
    t.after(() => reopened.close());
    const reader = createOwner({
      store: reopened, deadlineRuntime,
      execute() { starts.push('retry'); return { resultCode: 'retry' }; },
    });
    t.after(() => reader.close());
    const before = reopened.getDurableLedgerSnapshot();
    const [grant] = before.ledger.state.grants;
    assert.deepEqual([grant.availableUnits, grant.heldUnits, grant.consumedUnits], [124, 0, 1]);
    assert.equal(before.ledger.revision, 4);
    assert.equal(before.ledger.state.requests.length, 1);
    assert.equal(before.ledger.state.requests[0].requestId, original.request.requestId);
    const replay = { status: 'CACHED_SUCCESS', cachedResult: done.cachedResult };
    assert.deepEqual(await reader.run(original), replay);
    assert.deepEqual(reopened.getDurableLedgerSnapshot(), before);
    assert.deepEqual(starts, ['winner']);
    if (!sameRequest) {
      const retry = await reader.run(contenderInput);
      assert.equal(retry.status, 'SUCCEEDED');
      assert.equal(retry.cachedResult.resultCode, 'retry');
      assert.deepEqual(await reader.run(contenderInput), { status: 'CACHED_SUCCESS', cachedResult: retry.cachedResult });
      assert.deepEqual(await reader.run(original), replay);
      const { ledger } = reopened.getDurableLedgerSnapshot();
      const [charged] = ledger.state.grants;
      assert.deepEqual([charged.availableUnits, charged.heldUnits, charged.consumedUnits], [123, 0, 2]);
      assert.equal(ledger.state.requests.length, 2);
      assert.equal(ledger.revision, 7);
      assert.deepEqual(starts, ['winner', 'retry']);
    }
    assert.equal(calls.price, sameRequest ? 1 : 2);
    assert.equal(trace.filter(event => event === 'update').length, sameRequest ? 4 : 7);
  });
}

async function overlap(t, twoHolders) {
  const { store, config, runInput, trace, calls, otherGrant } =
    durableStore(t, twoHolders ? 271n : 267n, {}, { twoHolders });
  const other = Store.openExisting(config);
  t.after(() => other.close());
  const runtime = { monotonicNowNs: () => 0n, schedule: wake => wake, cancel() {} };
  const pending = Promise.withResolvers();
  const starts = [];
  const first = createOwner({
    store, deadlineRuntime: runtime,
    execute() { starts.push('first'); return pending.promise; },
  });
  const second = createOwner({
    store: other, deadlineRuntime: runtime,
    execute() { starts.push('second'); return { resultCode: 'second' }; },
  });
  const original = runInput(1);
  const next = twoHolders
    ? { ...original, request: { ...original.request, grantId: otherGrant.grantId } }
    : runInput(2);
  const running = first.run(original);
  try {
    const before = other.getDurableLedgerSnapshot();
    for (const grant of before.ledger.state.grants) {
      assert.equal(grant.heldUnits, grant.grantId === original.request.grantId ? 1 : 0);
    }
    assert.equal(before.execution.executionState.executions[0].fencePhase, 'MAY_HAVE_STARTED');
    const offset = trace.length;
    for (const input of [original, next]) {
      await assert.rejects(first.run(input), { code: 'SERVICE_CREDIT_DURABLE_OWNER_BUSY' });
      assert.deepEqual(await second.run(input), { status: 'RECOVERY_REQUIRED', cachedResult: null });
    }
    await assert.rejects(second.run({ ...original, selectedDurationMs: 999 }),
      { code: 'SERVICE_CREDIT_DURABLE_OWNER_CONFLICT' });
    assert.equal(trace.slice(offset).includes('BEGIN IMMEDIATE'), false);
    assert.deepEqual(other.getDurableLedgerSnapshot(), before);
    assert.deepEqual(starts, ['first']);
  } finally {
    pending.resolve({ resultCode: 'first' });
  }
  const winner = await running;
  assert.equal(winner.status, 'SUCCEEDED');
  assert.equal(winner.cachedResult.resultCode, 'first');
  const committed = store.getDurableLedgerSnapshot();
  assert.deepEqual(await second.run(original), { status: 'CACHED_SUCCESS', cachedResult: winner.cachedResult });
  assert.deepEqual(other.getDurableLedgerSnapshot(), committed);
  assert.deepEqual(starts, ['first']);
  const completed = await second.run(next);
  assert.equal(completed.status, 'SUCCEEDED');
  assert.equal(completed.cachedResult.resultCode, 'second');
  assert.deepEqual(await second.run(next), { status: 'CACHED_SUCCESS', cachedResult: completed.cachedResult });
  assert.deepEqual(await second.run(original), { status: 'CACHED_SUCCESS', cachedResult: winner.cachedResult });
  await assert.rejects(first.run(next), { code: 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED' });
  await first.close();
  await second.close();
  const { ledger } = other.getDurableLedgerSnapshot();
  assert.deepEqual(starts, ['first', 'second']);
  assert.equal(ledger.state.grants.length, twoHolders ? 2 : 1);
  for (const grant of ledger.state.grants) {
    assert.deepEqual([grant.availableUnits, grant.heldUnits, grant.consumedUnits],
      twoHolders ? [124, 0, 1] : [123, 0, 2]);
  }
  assert.equal(ledger.revision, 7);
  assert.equal(calls.price, 2);
  assert.equal(trace.filter(event => event === 'update').length, 7);
}

test('overlapping owners defer fresh work, replay the winner and charge only an explicit second original',
  t => overlap(t, false));
test('overlapping holders with the same request ID replay only their own result and debit',
  t => overlap(t, true));

test('a released pre-cutover request still occupies a ledger slot after durable setup', async t => {
  const { store, config, runInput, trace, calls, otherGrant } =
    durableStore(t, 272n, {}, { capacity: 2, maxRequests: 2, legacyRelease: true, twoHolders: true });
  let starts = 0;
  const execute = () => { starts++; return { resultCode: 'last.slot' }; };
  const deadlineRuntime = { monotonicNowNs: () => 0n, schedule: wake => wake, cancel() {} };
  const owner = createOwner({ store, execute, deadlineRuntime });
  const original = runInput(1);
  const successful = await owner.run(original);
  assert.equal(successful.status, 'SUCCEEDED');
  await owner.close();
  store.close();

  const reopened = Store.openExisting(config);
  t.after(() => reopened.close());
  const reader = createOwner({ store: reopened, execute, deadlineRuntime });
  t.after(() => reader.close());
  const before = reopened.getDurableLedgerSnapshot();
  assert.equal(before.ledger.state.requests.length, 2);
  assert.equal(before.execution.executionState.executions.length, 1);
  const effects = { ...calls };
  const offset = trace.length;
  const fresh = runInput(2);
  for (const input of [fresh, { ...fresh, request: { ...fresh.request, grantId: otherGrant.grantId } }]) {
    assert.deepEqual(await reader.run(input), { status: 'RECOVERY_REQUIRED', cachedResult: null });
  }
  assert.deepEqual(calls, effects);
  assert.deepEqual(await reader.run(original), { status: 'CACHED_SUCCESS', cachedResult: successful.cachedResult });
  await assert.rejects(reader.run({ ...original, selectedDurationMs: 999 }),
    { code: 'SERVICE_CREDIT_DURABLE_OWNER_CONFLICT' });
  const expectedRevision = before.ledger.revision;
  assert.throws(() => reopened.readDurableExecutionPreparation({ ...runInput('legacy'), expectedRevision }),
    { code: 'SERVICE_CREDIT_STORE_EXECUTION_INVALID_TRANSITION' });
  assert.deepEqual(trace.slice(offset).filter(sql => sql === 'BEGIN IMMEDIATE' || sql === 'update'), []);
  assert.throws(() => reopened.prepareDurableExecution({ ...fresh, expectedRevision }),
    { code: 'SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED' });
  assert.equal(starts, 1);
  assert.deepEqual(calls, effects);
  assert.deepEqual(reopened.getDurableLedgerSnapshot(), before);
});

for (const [state, inode, capacity] of [['sealed', 269n, 100], ['full', 270n, 1]]) {
  test(`a ${state} generation classifies both holders without requesting a writer`, async t => {
    const { store, config, runInput, trace, calls, otherGrant } =
      durableStore(t, inode, {}, { capacity, twoHolders: true });
    const runtime = { monotonicNowNs: () => 0n, schedule: wake => wake, cancel() {} };
    const original = runInput(1);
    let starts = 0;
    const execute = () => {
      starts++;
      if (state === 'sealed') throw new Error('declared outcome loss');
      return { resultCode: 'first.holder' };
    };
    const first = createOwner({ store, deadlineRuntime: runtime, execute });
    const outcome = await first.run(original);
    assert.equal(outcome.status, state === 'sealed' ? 'OUTCOME_UNKNOWN' : 'SUCCEEDED');
    await first.close();
    const before = store.getDurableLedgerSnapshot();
    const effects = { ...calls };
    assert.equal(before.execution.executionState.generation.state, state === 'sealed' ? 'SEALED' : 'OPEN');
    const charged = before.ledger.state.grants.find(row => row.grantId === original.request.grantId);
    assert.deepEqual([charged.availableUnits, charged.heldUnits, charged.consumedUnits],
      state === 'sealed' ? [124, 1, 0] : [124, 0, 1]);
    store.close();
    const reopened = Store.openExisting(config);
    t.after(() => reopened.close());
    const reader = createOwner({ store: reopened, deadlineRuntime: runtime, execute });
    t.after(() => reader.close());
    const offset = trace.length;
    const other = { ...original, request: { ...original.request, grantId: otherGrant.grantId } };
    const expectedRevision = before.execution.revision;
    assert.deepEqual(reopened.readDurableExecutionPreparation({ ...other, expectedRevision: expectedRevision - 1 }),
      { disposition: 'STALE', revision: expectedRevision, request: null, execution: null });
    assert.throws(() => reopened.readDurableExecutionPreparation({ ...other, expectedRevision }), {
      code: state === 'sealed' ? 'SERVICE_CREDIT_STORE_EXECUTION_GENERATION_SEALED' : 'SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED',
    });
    for (const input of [runInput(2), other]) {
      assert.deepEqual(await reader.run(input), { status: 'RECOVERY_REQUIRED', cachedResult: null });
    }
    await assert.rejects(reader.run({ ...other, selectedDurationMs: 5_001 }),
      { code: 'SERVICE_CREDIT_DURABLE_OWNER_INVALID_INPUT' });
    await assert.rejects(reader.run({ ...original, selectedDurationMs: 999 }),
      { code: 'SERVICE_CREDIT_DURABLE_OWNER_CONFLICT' });
    assert.deepEqual(await reader.run(original), {
      status: state === 'sealed' ? 'OUTCOME_UNKNOWN' : 'CACHED_SUCCESS', cachedResult: outcome.cachedResult,
    });
    assert.deepEqual(reopened.getDurableLedgerSnapshot(), before);
    const second = before.ledger.state.grants.find(row => row.grantId === otherGrant.grantId);
    assert.deepEqual([second.availableUnits, second.heldUnits, second.consumedUnits], [125, 0, 0]);
    assert.equal(starts, 1);
    assert.deepEqual(calls, effects);
    assert.deepEqual(trace.slice(offset).filter(sql => sql === 'BEGIN IMMEDIATE' || sql === 'update'), []);
  });
}
