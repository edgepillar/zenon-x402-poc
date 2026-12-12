import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServiceCreditExecutionPreparationOwner } from '../src/service-credit-execution-revision-owner.js';

function competingOwners({ prepare, current, afterUnresolved } = {}) {
  let revision = 10;
  let hasActiveExecution = false;
  const writes = [];
  const unresolvedExecution = new Error('UNRESOLVED_EXECUTION');
  function owner(name) {
    return createServiceCreditExecutionPreparationOwner(Object.freeze({
      readSnapshot: Object.freeze(() => Object.freeze({
        revision: current ? current(revision) : revision,
        executionState: Object.freeze({}),
      })),
      invoke: Object.freeze((operation, [{ expectedRevision }]) => {
        if (expectedRevision !== revision) {
          return Object.freeze({ disposition: 'STALE', revision, request: null, execution: null });
        }
        if (hasActiveExecution
            && ['prepareDurableExecution', 'readDurableExecutionPreparation'].includes(operation)) {
          afterUnresolved?.();
          throw unresolvedExecution;
        }
        if (operation === 'prepareDurableExecution') hasActiveExecution = true;
        if (operation === 'completeDurableExecution') hasActiveExecution = false;
        if (prepare) return prepare(operation, ++revision);
        writes.push({ name, operation });
        return Object.freeze({ disposition: 'APPLIED', revision: ++revision });
      }),
      knownRefusal: Object.freeze(error => error === unresolvedExecution),
    }));
  }
  return { first: owner('first'), second: owner('second'), writes };
}

test('competing initial observations produce exactly one prepare and fence winner', () => {
  for (let iteration = 0; iteration < 100; iteration += 1) {
    const { first, second, writes } = competingOwners();
    for (const owner of [first, second]) {
      assert.equal(owner.call('getDurableExecutionSnapshot', []).revision, 10);
      assert.equal(owner.snapshot().claimed, false);
    }
    assert.deepEqual(writes, []);
    const winner = iteration % 2 === 0 ? first : second;
    const contender = winner === first ? second : first;
    const name = winner === first ? 'first' : 'second';
    assert.equal(winner.call('prepareDurableExecution', [{ expectedRevision: 10 }]).revision, 11);
    assert.equal(contender.call('prepareDurableExecution', [{ expectedRevision: 10 }]).disposition, 'STALE');
    assert.equal(contender.snapshot().held, false);
    assert.equal(contender.snapshot().revision, null);
    assert.equal(winner.call('persistDurableExecutionFence', [{ expectedRevision: 11 }]).revision, 12);
    winner.assertCurrent();
    assert.deepEqual(writes, [
      { name, operation: 'prepareDurableExecution' },
      { name, operation: 'persistDurableExecutionFence' },
    ]);
  }
});

test('a fresh replay can read a terminal original without taking ownership', () => {
  const execution = Object.freeze({ terminalClassification: 'SUCCEEDED' });
  const request = Object.freeze({ requestId: 'request.replay' });
  const replay = Object.freeze({ disposition: 'UNCHANGED', revision: 13, request, execution });
  let reads = 0;
  const reader = createServiceCreditExecutionPreparationOwner(Object.freeze({
    readSnapshot: Object.freeze(() => Object.freeze({
      revision: 13,
      executionState: Object.freeze({ executions: Object.freeze([execution]) }),
    })),
    invoke: Object.freeze((operation, [{ expectedRevision }]) => {
      assert.equal(operation, 'readDurableExecutionPreparation');
      assert.equal(expectedRevision, 13);
      reads += 1;
      return replay;
    }),
    knownRefusal: Object.freeze(() => false),
  }));

  reader.call('getDurableExecutionSnapshot', []);
  assert.equal(reader.call('readDurableExecutionPreparation', [{ expectedRevision: 13 }]), replay);
  assert.equal(reads, 1);
  assert.equal(reader.snapshot().claimed, false);
  assert.equal(reader.snapshot().held, false);
  assert.equal(reader.snapshot().writes, 0);
  assert.throws(reader.assertCurrent, /SERVICE_CREDIT_EXECUTION_REVISION_OWNER/u);
});

test('an exact replay that observes revision drift cannot acquire the new revision', () => {
  const { first, second, writes } = competingOwners();
  second.call('getDurableExecutionSnapshot', []);
  first.call('getDurableExecutionSnapshot', []);
  first.call('prepareDurableExecution', [{ expectedRevision: 10 }]);
  assert.equal(second.call('readDurableExecutionPreparation', [{ expectedRevision: 10 }]).disposition, 'STALE');
  assert.equal(second.snapshot().revision, null);
  assert.equal(second.snapshot().claimed, false);
  assert.equal(second.snapshot().held, false);
  assert.deepEqual(writes, [{ name: 'first', operation: 'prepareDurableExecution' }]);
});

test('an applied receipt from the replay read puts the reader in HELD without ownership', () => {
  const { first } = competingOwners();
  first.call('getDurableExecutionSnapshot', []);
  assert.throws(() => first.call('readDurableExecutionPreparation', [{ expectedRevision: 10 }]),
    /SERVICE_CREDIT_EXECUTION_REVISION_OWNER/u);
  assert.equal(first.snapshot().held, true);
  assert.equal(first.snapshot().claimed, false);
  assert.equal(first.snapshot().writes, 0);
  assert.throws(first.assertCurrent, /SERVICE_CREDIT_EXECUTION_REVISION_OWNER/u);
});

test('a read alone cannot authorize a fence', () => {
  const { first, writes } = competingOwners();
  first.call('getDurableExecutionSnapshot', []);
  assert.throws(() => first.call('persistDurableExecutionFence', [{ expectedRevision: 10 }]),
    /SERVICE_CREDIT_EXECUTION_REVISION_OWNER/u);
  assert.deepEqual(writes, []);
});

test('a contender can classify a different request against pending work without advancing the revision', () => {
  const { first, second, writes } = competingOwners();
  first.call('getDurableExecutionSnapshot', []);
  assert.equal(first.call('prepareDurableExecution', [{ expectedRevision: 10 }]).revision, 11);

  assert.equal(second.call('getDurableExecutionSnapshot', []).revision, 11);
  assert.throws(
    () => second.call('readDurableExecutionPreparation', [{ expectedRevision: 11 }]),
    { message: 'UNRESOLVED_EXECUTION' },
  );
  assert.equal(second.snapshot().claimed, false);
  assert.equal(second.snapshot().held, false);
  assert.equal(second.snapshot().revision, null);
  assert.equal(second.snapshot().knownUnchangedRefusals, 1);

  first.assertCurrent();
  assert.equal(first.call('persistDurableExecutionFence', [{ expectedRevision: 11 }]).revision, 12);
  assert.deepEqual(writes, [
    { name: 'first', operation: 'prepareDurableExecution' },
    { name: 'first', operation: 'persistDurableExecutionFence' },
  ]);
});

test('a contender can try a new request after the winner completes during its first refusal', () => {
  const { first, second, writes } = competingOwners({
    afterUnresolved() {
      assert.equal(first.call('persistDurableExecutionFence', [{ expectedRevision: 11 }]).revision, 12);
      assert.equal(first.call('completeDurableExecution', [{ expectedRevision: 12 }]).revision, 13);
    },
  });
  first.call('getDurableExecutionSnapshot', []);
  first.call('prepareDurableExecution', [{ expectedRevision: 10 }]);

  assert.equal(second.call('getDurableExecutionSnapshot', []).revision, 11);
  assert.throws(
    () => second.call('prepareDurableExecution', [{ expectedRevision: 11 }]),
    { message: 'UNRESOLVED_EXECUTION' },
  );
  assert.equal(second.snapshot().claimed, false);
  assert.equal(second.snapshot().held, false);
  assert.equal(second.snapshot().revision, null);
  assert.equal(second.snapshot().writes, 0);
  assert.equal(second.snapshot().knownUnchangedRefusals, 1);
  assert.deepEqual(writes, [
    { name: 'first', operation: 'prepareDurableExecution' },
    { name: 'first', operation: 'persistDurableExecutionFence' },
    { name: 'first', operation: 'completeDurableExecution' },
  ]);

  assert.equal(second.call('getDurableExecutionSnapshot', []).revision, 13);
  assert.equal(second.call('prepareDurableExecution', [{ expectedRevision: 13 }]).revision, 14);
});

test('a known first refusal with a regressed ledger observation still holds the contender', () => {
  let regressed = false;
  const { first, second } = competingOwners({
    current: revision => regressed ? revision - 1 : revision,
    afterUnresolved() { regressed = true; },
  });
  first.call('getDurableExecutionSnapshot', []);
  first.call('prepareDurableExecution', [{ expectedRevision: 10 }]);
  assert.equal(second.call('getDurableExecutionSnapshot', []).revision, 11);
  assert.throws(
    () => second.call('prepareDurableExecution', [{ expectedRevision: 11 }]),
    /SERVICE_CREDIT_EXECUTION_REVISION_OWNER/u,
  );
  assert.equal(second.snapshot().claimed, false);
  assert.equal(second.snapshot().held, true);
  assert.equal(second.snapshot().writes, 0);
});

test('an ambiguous preparation stays held even when its revision becomes visible', () => {
  let calls = 0;
  const { first } = competingOwners({
    prepare() { calls += 1; throw new Error('declared write acknowledgement loss'); },
  });
  first.call('getDurableExecutionSnapshot', []);
  assert.throws(() => first.call('prepareDurableExecution', [{ expectedRevision: 10 }]),
    /SERVICE_CREDIT_EXECUTION_REVISION_OWNER/u);
  assert.throws(() => first.call('getDurableExecutionSnapshot', []),
    /SERVICE_CREDIT_EXECUTION_REVISION_OWNER/u);
  assert.equal(first.snapshot().held, true);
  assert.equal(first.snapshot().claimed, false);
  assert.equal(calls, 1);
});

test('a foreign revision retires an owner that already prepared', () => {
  let foreignRevision = 0;
  const { first } = competingOwners({ current: revision => revision + foreignRevision });
  first.call('getDurableExecutionSnapshot', []);
  first.call('prepareDurableExecution', [{ expectedRevision: 10 }]);
  foreignRevision = 1;
  assert.throws(first.assertCurrent, /SERVICE_CREDIT_EXECUTION_REVISION_OWNER/u);
  assert.equal(first.snapshot().held, true);
});
