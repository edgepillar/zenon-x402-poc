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

test('a stale contender keeps the winning revision as a lower bound across explicit retries', () => {
  for (const operation of ['prepareDurableExecution', 'readDurableExecutionPreparation']) {
    let rewind = false;
    const { first, second, writes } = competingOwners({
      current: revision => rewind ? revision - 1 : revision,
    });
    second.call('getDurableExecutionSnapshot', []);
    first.call('getDurableExecutionSnapshot', []);
    first.call('prepareDurableExecution', [{ expectedRevision: 10 }]);
    first.call('persistDurableExecutionFence', [{ expectedRevision: 11 }]);
    const stale = second.call(operation, [{ expectedRevision: 10 }]);
    assert.equal(stale.disposition, 'STALE');
    assert.equal(stale.revision, 12);
    assert.equal(second.snapshot().revision, null);

    rewind = true;
    assert.throws(() => second.call('getDurableExecutionSnapshot', []),
      /SERVICE_CREDIT_EXECUTION_REVISION_OWNER/u);
    rewind = false;
    assert.throws(() => second.call('getDurableExecutionSnapshot', []),
      /SERVICE_CREDIT_EXECUTION_REVISION_OWNER/u);
    assert.equal(second.snapshot().held, true);
    assert.equal(second.snapshot().claimed, false);
    assert.equal(second.snapshot().calls, 1);
    assert.equal(second.snapshot().writes, 0);
    assert.equal(writes.length, 2);
  }
});

test('a stale contender may explicitly retry at the observed revision or a later one', () => {
  for (const completeBeforeComparison of [true, false]) {
    const { first, second, writes } = competingOwners();
    second.call('getDurableExecutionSnapshot', []);
    first.call('getDurableExecutionSnapshot', []);
    first.call('prepareDurableExecution', [{ expectedRevision: 10 }]);
    first.call('persistDurableExecutionFence', [{ expectedRevision: 11 }]);
    const finish = () => first.call('completeDurableExecution', [{ expectedRevision: 12 }]);
    if (completeBeforeComparison) finish();
    const stale = second.call('prepareDurableExecution', [{ expectedRevision: 10 }]);
    assert.equal(stale.disposition, 'STALE');
    assert.equal(stale.revision, completeBeforeComparison ? 13 : 12);
    if (!completeBeforeComparison) finish();
    assert.equal(second.snapshot().writes, 0);
    assert.equal(second.call('getDurableExecutionSnapshot', []).revision, 13);
    assert.equal(second.call('prepareDurableExecution', [{ expectedRevision: 13 }]).revision, 14);
    assert.equal(second.snapshot().writes, 1);
    assert.equal(second.snapshot().reads, 2);
    assert.equal(writes.length, 4);
  }
});

test('a reader cannot resume from a regressed or disabled snapshot after an unchanged replay', () => {
  for (const next of [{ revision: 8, executionState: Object.freeze({}) }, { revision: 10, executionState: null }]) {
    let snapshot = Object.freeze({ revision: 9, executionState: Object.freeze({}) });
    const reader = createServiceCreditExecutionPreparationOwner(Object.freeze({
      readSnapshot: Object.freeze(() => snapshot),
      invoke: Object.freeze(() => Object.freeze({ disposition: 'UNCHANGED', revision: 9 })),
      knownRefusal: Object.freeze(() => false),
    }));
    reader.call('getDurableExecutionSnapshot', []);
    reader.call('readDurableExecutionPreparation', [{ expectedRevision: 9 }]);
    snapshot = Object.freeze(next);
    assert.throws(() => reader.call('getDurableExecutionSnapshot', []),
      /SERVICE_CREDIT_EXECUTION_REVISION_OWNER/u);
    assert.equal(reader.snapshot().held, true);
    assert.equal(reader.snapshot().writes, 0);
  }
});

test('an initially disabled ledger may enable execution but cannot revert to disabled', () => {
  let snapshot = Object.freeze({ revision: 0, executionState: null });
  const reader = createServiceCreditExecutionPreparationOwner(Object.freeze({
    readSnapshot: Object.freeze(() => snapshot),
    invoke: Object.freeze(() => assert.fail('no preparation selected')),
    knownRefusal: Object.freeze(() => false),
  }));
  assert.equal(reader.call('getDurableExecutionSnapshot', []).executionState, null);
  snapshot = Object.freeze({ revision: 1, executionState: Object.freeze({}) });
  assert.equal(reader.call('getDurableExecutionSnapshot', []).revision, 1);
  assert.equal(reader.snapshot().held, false);
  snapshot = Object.freeze({ revision: 2, executionState: null });
  assert.throws(() => reader.call('getDurableExecutionSnapshot', []),
    /SERVICE_CREDIT_EXECUTION_REVISION_OWNER/u);
  assert.equal(reader.snapshot().held, true);
  assert.equal(reader.snapshot().calls, 0);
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

test('a retry cannot fall behind the newer revision confirmed after a known refusal', () => {
  let rewind = false;
  const { first, second } = competingOwners({
    current: revision => rewind ? revision - 1 : revision,
    afterUnresolved() {
      first.call('persistDurableExecutionFence', [{ expectedRevision: 11 }]);
      first.call('completeDurableExecution', [{ expectedRevision: 12 }]);
    },
  });
  first.call('getDurableExecutionSnapshot', []);
  first.call('prepareDurableExecution', [{ expectedRevision: 10 }]);
  assert.equal(second.call('getDurableExecutionSnapshot', []).revision, 11);
  assert.throws(() => second.call('prepareDurableExecution', [{ expectedRevision: 11 }]),
    { message: 'UNRESOLVED_EXECUTION' });
  assert.equal(second.snapshot().revision, null);
  rewind = true;
  assert.throws(() => second.call('getDurableExecutionSnapshot', []),
    /SERVICE_CREDIT_EXECUTION_REVISION_OWNER/u);
  assert.equal(second.snapshot().held, true);
  assert.equal(second.snapshot().writes, 0);
});

function expiryPort({ acknowledgement, readBack, claim = false }) {
  let revision = 10;
  const expiry = new Error('GRANT_NOT_ACTIVE');
  const owner = createServiceCreditExecutionPreparationOwner(Object.freeze({
    readSnapshot: Object.freeze(() => Object.freeze({ revision, executionState: Object.freeze({}) })),
    invoke: Object.freeze(() => {
      if (claim && revision === 10) return Object.freeze({ disposition: 'APPLIED', revision: ++revision });
      revision = readBack;
      throw expiry;
    }),
    knownRefusal: Object.freeze(error => error === expiry && acknowledgement),
  }));
  owner.call('getDurableExecutionSnapshot', []);
  if (claim) owner.call('prepareDurableExecution', [{ expectedRevision: 10 }]);
  const attempt = (operation = 'prepareDurableExecution') =>
    owner.call(operation, [{ expectedRevision: claim ? 11 : 10 }]);
  return { owner, attempt, expiry, setRevision(value) { revision = value; } };
}

test('expiry on the first preparation advances the observation without acquiring ownership', () => {
  const acknowledgement = Object.freeze({ kind: 'GRANT_EXPIRY_COMMITTED', revision: 11 });
  for (const readBack of [11, 12]) {
    const { owner, attempt, expiry, setRevision } = expiryPort({ acknowledgement, readBack });
    assert.throws(attempt, error => error === expiry);
    const snapshot = owner.snapshot();
    assert.equal(snapshot.claimed, false);
    assert.equal(snapshot.held, false);
    assert.equal(snapshot.revision, null);
    assert.equal(snapshot.writes, 1);
    assert.equal(snapshot.knownUnchangedRefusals, 0);
    assert.throws(owner.assertCurrent, /SERVICE_CREDIT_EXECUTION_REVISION_OWNER/u);
    setRevision(readBack - 1);
    assert.throws(() => owner.call('getDurableExecutionSnapshot', []), /SERVICE_CREDIT_EXECUTION_REVISION_OWNER/u);
    assert.equal(owner.snapshot().held, true);
  }
});

test('a claimed owner cannot adopt a foreign revision during the expiry readback', () => {
  const acknowledgement = Object.freeze({ kind: 'GRANT_EXPIRY_COMMITTED', revision: 12 });
  for (const readBack of [11, 13]) {
    const { owner, attempt } = expiryPort({ acknowledgement, readBack, claim: true });
    assert.throws(attempt, /SERVICE_CREDIT_EXECUTION_REVISION_OWNER/u);
    assert.equal(owner.snapshot().held, true);
    assert.throws(owner.assertCurrent, /SERVICE_CREDIT_EXECUTION_REVISION_OWNER/u);
  }
});

test('an expiry acknowledgement must identify the next write and cannot come from a deferred read', () => {
  const exact = { kind: 'GRANT_EXPIRY_COMMITTED', revision: 11 };
  for (const acknowledgement of [
    exact, Object.freeze({ ...exact, revision: 10 }), Object.freeze({ ...exact, revision: 12 }),
    Object.freeze({ ...exact, kind: 'OTHER' }), Object.freeze({ ...exact, extra: true }),
  ]) {
    const { owner, attempt } = expiryPort({ acknowledgement, readBack: 11 });
    assert.throws(attempt, /SERVICE_CREDIT_EXECUTION_REVISION_OWNER/u);
    assert.equal(owner.snapshot().held, true);
    assert.equal(owner.snapshot().writes, 0);
  }
  const { owner, attempt } = expiryPort({ acknowledgement: Object.freeze(exact), readBack: 11 });
  assert.throws(() => attempt('readDurableExecutionPreparation'), /SERVICE_CREDIT_EXECUTION_REVISION_OWNER/u);
  assert.equal(owner.snapshot().held, true);
  assert.equal(owner.snapshot().writes, 0);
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
