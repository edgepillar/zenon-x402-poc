// The real execution owner and store share the fixture's in-memory ports.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store, durableStore } from '../qualification/service-credit-ledger-memory.fixture.mjs';

// Load the owner only after the fixture has bound the store to its memory ports.
const { createDurableServiceCreditExecutionOwner: createOwner } =
  await import('../src/service-credit-durable-execution-owner.js');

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
