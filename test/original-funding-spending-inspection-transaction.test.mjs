import assert from 'node:assert/strict';
import { checkSpendingReopens, checkSpendingStorage, spendingOptions } from '../qualification/sqlite-reopen.fixture.mjs';
import { test } from 'node:test';
import {
  exerciseSpendingOwner, exerciseSpendingWorker, readSpendingBarrier, runSpendingRace, spendingCases, spendingRaceOptions,
} from '../qualification/spending-reservation-race.fixture.mjs';
import {
  captureOriginalFundingSpendingFileProfile, requireOriginalFundingSpendingFileCapacity,
} from '../src/original-funding-spending-file-profile.js';
import { inspectOriginalFundingUncertaintyAge } from '../src/original-funding-uncertainty-age.js';
import {
  createOriginalFundingSpendingReservations, inspectOriginalFundingSpendingState,
  requireOriginalFundingSpendingHistory as history, requireOriginalFundingSpendingStateTransition as transition,
} from '../src/original-funding-spending-reservations.js';
import {
  spendingInspectionFixture as fixture, spendingBudgetFixture, files, spendingStore, spendingFileOwner,
} from '../qualification/original-funding-spending-inspection.fixture.mjs';

test('storage preflight separates device, statfs and capacity failures without reporting paths', () => {
  const options = spendingOptions({ databasePath: '/declared/state.sqlite', allowedRoot: '/declared' }, 7n);
  const minimum = 10n * 1024n ** 3n + 3n * 65536n;
  for (const fault of ['device', 'statfs', 'invalid', 'low', 'exact']) {
    const stages = [], warnings = [];
    const run = () => checkSpendingStorage(options.profile, {
      mark: name => stages.push(name), warn: line => warnings.push(line),
      device: path => {
        assert.equal(path, '/declared');
        return fault === 'device' ? 8n : 7n;
      },
      statfs: (path, flags) => {
        assert.equal(path, '/declared');
        assert.deepEqual(flags, { bigint: true });
        if (fault === 'statfs') throw new Error('unavailable');
        if (fault === 'invalid') return { bavail: 1n, bsize: 0n };
        return { bavail: minimum / 4096n - BigInt(fault === 'low'), bsize: 4096n, bfree: minimum };
      },
    });
    if (fault === 'exact') assert.deepEqual(run(), { requiredFreeBytes: String(minimum), authority: 'NONE' });
    else assert.throws(run);
    const count = fault === 'device' ? 1 : ['statfs', 'invalid'].includes(fault) ? 2 : 3;
    assert.deepEqual(stages, ['SPENDING_DEVICE', 'SPENDING_STATFS', 'SPENDING_CAPACITY'].slice(0, count));
    assert.deepEqual(warnings, fault === 'low'
      ? [`spending-available-bytes=${minimum - 4096n} spending-required-bytes=${minimum}\n`] : []);
  }
});

test('a reopened store preserves reserved bytes and rejects a one-byte shortfall', () => {
  const { existing } = spendingOptions({ databasePath: '/declared/state.sqlite', allowedRoot: '/declared' }, 7n);
  const profile = captureOriginalFundingSpendingFileProfile({
    ...existing, filePolicy: { ...existing.filePolicy, reservedBytes: '4097' },
  });
  const minimum = 10n * 1024n ** 3n + 3n * 65536n + 4097n;
  const warnings = [];
  const run = available => checkSpendingStorage(profile, {
    device: () => 7n, statfs: () => ({ bavail: available, bsize: 1n }),
    mark() {}, warn: line => warnings.push(line),
  });
  assert.throws(() => run(minimum - 1n), { message: 'ORIGINAL_SPENDING_FILE_PROFILE' });
  assert.deepEqual(run(minimum), { requiredFreeBytes: String(minimum), authority: 'NONE' });
  assert.deepEqual(warnings, [`spending-available-bytes=${minimum - 1n} spending-required-bytes=${minimum}\n`]);
});

for (const writable of [false, true]) {
  test('grant recovery opens and closes the same spending store twice with writable=' + writable, () => {
    const f = fixture(true);
    const { databasePath } = f.existing;
    const { createOptions, existing, profile } = spendingOptions({ databasePath, allowedRoot: '/declared' }, 1n);
    assert.deepEqual(createOptions.storageProfile, f.create);
    assert.deepEqual(existing.storageProfile, f.existing);
    const minimum = 10n * 1024n ** 3n + 3n * 65536n;
    assert.equal(profile.requiredFreeBytes, String(minimum));
    assert.throws(() => requireOriginalFundingSpendingFileCapacity(profile, String(minimum - 1n)),
      { message: 'ORIGINAL_SPENDING_FILE_PROFILE' });
    assert.deepEqual(requireOriginalFundingSpendingFileCapacity(profile, String(minimum)),
      { requiredFreeBytes: String(minimum), authority: 'NONE' });
    const opens = [];
    const start = f.port.closes;
    files.set(databasePath, { opens, port: f.port });
    try {
      checkSpendingReopens(spendingFileOwner, existing, writable, () => {
        assert.equal(files.get(databasePath).port, f.port);
        return structuredClone(f.port.prepare('SELECT * FROM main.original_spending_state_v1').all());
      });
      assert.deepEqual(opens.map(options => options.readOnly), [!writable, !writable]);
      assert.equal(f.port.closes - start, 2);
    } finally {
      files.delete(databasePath);
    }
  });
}

function journal(policy, id, initial = null) {
  let raw = initial;
  const owner = createOriginalFundingSpendingReservations(policy, {
    load() { return raw; },
    compareAndSwap(account, expected, proposed) {
      assert.equal(account, policy.accountId);
      assert.equal(expected, raw);
      return raw = proposed;
    },
  });
  const originalDigest = 'sha256:' + (initial === null ? 'a' : 'b').repeat(64);
  const row = { paymentId: id, originalDigest, network: policy.network, asset: policy.asset,
    amount: '1', recipient: policy.recipients[0] };
  if (initial === null) owner.reserveSingleOriginal(row, 1);
  else owner.reserve(row, 3);
  const reserved = raw;
  owner.observe(id, originalDigest, 'UNKNOWN', initial === null ? 2 : 4);
  owner.close();
  return { reserved, unknown: raw };
}

for (const profile of ['SIGNER_CONTEXT_V1', 'GRANT_RECOVERY_V1']) {
  test(`the ${profile} reader binds the opening budget even on a missing key`, () => {
    const grantRecovery = profile === 'GRANT_RECOVERY_V1';
    for (const change of ['replacement', 'advance']) {
      const f = fixture(grantRecovery);
      const { policy } = f.existing;
      const first = journal(policy, 'first');
      const other = journal(policy, 'other');
      f.setState(first.reserved);
      f.port.queryOnly = 1;
      const reader = spendingStore.openOriginalFundingSpendingInspectionSqliteStore(f.database, f.existing, profile);
      try {
        assert.equal(reader.load(policy.accountId), first.reserved);
        f.setState(change === 'replacement' ? other.reserved : first.unknown);
        const lookup = () => grantRecovery ? reader.readGrantQuery('absent') : reader.readSignerRecord('absent');
        assert.throws(lookup, { message: 'ORIGINAL_SPENDING_SQLITE_STORE_UNAVAILABLE' });
        assert.deepEqual(f.statements.slice(-2), ['BEGIN', 'ROLLBACK']);
        f.setState(first.reserved);
        assert.throws(() => reader.load(policy.accountId), { message: 'ORIGINAL_SPENDING_SQLITE_HELD' });
        assert.equal(reader.snapshot().transactions, 2);
      } finally { reader.close(); }
    }
  });

  test(`the ${profile} file owner opens existing history read-only`, () => {
    const grantRecovery = profile === 'GRANT_RECOVERY_V1';
    const f = fixture(grantRecovery);
    const configuration = { storageProfile: f.existing, allowedRoot: '/declared',
      filePolicy: { expectedDevice: '1', reservedBytes: '0', maxDatabaseBytes: 65536 } };
    const opens = [];
    files.set(f.existing.databasePath, { opens, port: f.port });
    try {
      const openWriter = grantRecovery ? spendingFileOwner.openOriginalFundingSpendingGrantRecoveryFileOwner
        : spendingFileOwner.openOriginalFundingSpendingSignerContextFileOwner;
      const writer = openWriter(configuration);
      writer.revoke();
      writer.close();

      f.port.writerReserved = true;
      const history = spendingFileOwner.openOriginalFundingSpendingInspectionFileOwner(configuration, profile);
      assert.deepEqual(Object.keys(history.backend), ['load']);
      assert.deepEqual(Object.keys(history.signerCustody), ['requirePreparationContext', 'readSignerRecord']);
      if (grantRecovery) assert.deepEqual(Object.keys(history.grantQueryCustody), ['read']);
      else assert.equal(Object.hasOwn(history, 'grantQueryCustody'), false);
      assert.equal(history.backend.load(f.existing.policy.accountId), null);
      history.revoke();
      history.close();
      assert.equal(history.inspect().lifecycle, 'CLOSED');
      assert.deepEqual(opens.map(options => options.readOnly), [false, true]);
    } finally {
      files.delete(f.existing.databasePath);
    }
  });

  test(`the ${profile} history uses deferred transactions under a writer reservation`, () => {
    const grantRecovery = profile === 'GRANT_RECOVERY_V1';
    const f = fixture(grantRecovery);
    f.port.writerReserved = true;
    assert.throws(() => f.openWriter(f.database, f.existing), { message: 'ORIGINAL_SPENDING_SQLITE_OPEN_REFUSED' });
    assert.deepEqual(f.statements.splice(0), ['BEGIN IMMEDIATE']);

    f.port.queryOnly = 1;
    const history = spendingStore.openOriginalFundingSpendingInspectionSqliteStore(f.database, f.existing, profile);
    assert.equal(history.load(f.existing.policy.accountId), null);
    assert.equal(history.readSignerRecord('synthetic.payment'), null);
    if (grantRecovery) assert.equal(history.readGrantQuery('synthetic.payment'), null);
    assert.throws(() => history.beginSignerAttempt('synthetic.payment', {}, {}), { message: 'ORIGINAL_SPENDING_SQLITE_INSPECTION_ONLY' });
    assert.throws(() => history.transferOwnership('synthetic.next'), { message: 'ORIGINAL_SPENDING_SQLITE_INSPECTION_ONLY' });
    assert.deepEqual(f.statements.splice(0), Array.from({ length: grantRecovery ? 4 : 3 }, () => ['BEGIN', 'COMMIT']).flat());

    f.advanceEpoch();
    assert.throws(() => history.readSignerRecord('synthetic.payment'), { message: 'ORIGINAL_SPENDING_SQLITE_STORE_UNAVAILABLE' });
    assert.equal(history.snapshot().held, true);
    assert.deepEqual(f.statements, ['BEGIN', 'ROLLBACK']);
    history.close();
  });
}

test('a writable spending handle still observes later committed reservations', () => {
  const f = fixture(true);
  const { policy } = f.existing;
  const { reserved, unknown } = journal(policy, 'first');
  const writer = f.openWriter(f.database, f.existing);
  try {
    for (const state of [reserved, unknown]) {
      f.setState(state);
      assert.equal(writer.load(policy.accountId), state);
      assert.deepEqual(f.statements.slice(-2), ['BEGIN IMMEDIATE', 'COMMIT']);
    }
  } finally { writer.close(); }
});

test('a writer binds its own successful reservation before its next lookup', () => {
  const f = fixture(true);
  const { policy } = f.existing;
  const first = journal(policy, 'first'), replacement = journal(policy, 'other');
  const writer = f.openWriter(f.database, f.existing);
  try {
    assert.equal(writer.compareAndSwap(policy.accountId, null, first.reserved), first.reserved);
    f.setState(replacement.reserved);
    assert.throws(() => writer.readSignerRecord('absent'), { message: 'ORIGINAL_SPENDING_SQLITE_STORE_UNAVAILABLE' });
    assert.deepEqual(f.statements.slice(-2), ['BEGIN IMMEDIATE', 'ROLLBACK']);
    assert.equal(writer.snapshot().lastRevision, 1);
    assert.throws(() => writer.load(policy.accountId), { message: 'ORIGINAL_SPENDING_SQLITE_HELD' });
  } finally { writer.close(); }
});

test('a writer accepts skipped commits and a later observation of the same unresolved original', () => {
  const f = fixture(false);
  const { policy } = f.existing;
  const first = journal(policy, 'first');
  f.setState(first.unknown);
  const writer = f.openWriter(f.database, f.existing);
  try {
    const appended = journal(policy, 'second', first.unknown).unknown;
    f.setState(appended);
    assert.equal(writer.compareAndSwap(policy.accountId, first.reserved, first.unknown), null);
    assert.equal(writer.snapshot().lastRevision, 4);
    const next = JSON.stringify({ ...JSON.parse(appended), revision: 5, lastDay: 6 });
    f.setState(next);
    assert.equal(writer.load(policy.accountId), next);
    assert.equal(writer.snapshot().held, false);
  } finally { writer.close(); }
});

test('higher revisions cannot discard, replace, backdate, reorder or downgrade observed reservations', () => {
  for (const change of [
    s => s.reservations.shift(),
    s => s.reservations.reverse(),
    s => { s.reservations[0].originalDigest = 'sha256:' + 'c'.repeat(64); },
    s => { s.reservations[0].status = 'RESERVED'; },
    s => { s.reservations[1].reservedDay = 1; },
    s => { s.revision = 3; },
    s => { s.reservations.pop(); s.lastDay = 1; },
  ]) {
    const f = fixture(true);
    const { policy } = f.existing;
    const first = journal(policy, 'first');
    f.setState(first.unknown);
    const writer = f.openWriter(f.database, f.existing);
    try {
      const next = JSON.parse(journal(policy, 'second', first.unknown).unknown);
      change(next);
      f.setState(JSON.stringify(next));
      assert.throws(() => writer.readGrantQuery('absent'), { message: 'ORIGINAL_SPENDING_SQLITE_STORE_UNAVAILABLE' });
      assert.deepEqual(f.statements.slice(-2), ['BEGIN IMMEDIATE', 'ROLLBACK']);
      assert.equal(writer.snapshot().lastRevision, 2);
      assert.equal(writer.snapshot().held, true);
    } finally { writer.close(); }
  }
});

test('a revision gap must cover each newly visible reservation and observation', () => {
  const f = fixture(false);
  const { policy } = f.existing;
  const first = journal(policy, 'first');
  const both = JSON.parse(journal(policy, 'second', first.unknown).unknown);
  f.setState(first.reserved);
  const writer = f.openWriter(f.database, f.existing);
  try {
    // Two new UNKNOWN observations and one append cannot fit in two commits.
    f.setState(JSON.stringify({ ...both, revision: 3 }));
    assert.throws(() => writer.load(policy.accountId), { message: 'ORIGINAL_SPENDING_SQLITE_STORE_UNAVAILABLE' });
    assert.equal(writer.snapshot().lastRevision, 1);
  } finally { writer.close(); }
});

function observe(policy, initial, id, status, day) {
  let raw = initial;
  const owner = createOriginalFundingSpendingReservations(policy, {
    load: () => raw,
    compareAndSwap(account, expected, proposed) {
      assert.equal(account, policy.accountId);
      assert.equal(expected, raw);
      return raw = proposed;
    },
  });
  const row = JSON.parse(initial).reservations.find(r => r.paymentId === id);
  try { owner.observe(id, row.originalDigest, status, day); }
  finally { owner.close(); }
  return raw;
}

test('only a repeated UNKNOWN can advance a revision without a visible row change', () => {
  const f = spendingBudgetFixture();
  const { policy } = f.existing;
  const { reserved, unknown } = journal(policy, 'first');
  const spent = observe(policy, unknown, 'first', 'SPENT', 3);
  for (const raw of [reserved, spent]) {
    f.setState(raw);
    const writer = f.openWriter(f.database, f.existing);
    try {
      const state = JSON.parse(raw);
      const extra = JSON.stringify({ ...state, revision: state.revision + 1 });
      f.statements.length = 0;
      assert.throws(() => writer.compareAndSwap(policy.accountId, raw, extra),
        { message: 'ORIGINAL_FUNDING_SPENDING_NO_OBSERVATION' });
      assert.deepEqual(f.statements, []);
      assert.equal(writer.compareAndSwap(policy.accountId, raw, raw), raw);
      assert.equal(writer.load(policy.accountId), raw);
    } finally { writer.close(); }
  }
});

test('a fresh spending connection needs enough events in day order for the retained rows', () => {
  for (const inspection of [false, true]) {
    const f = fixture(true);
    const first = journal(f.existing.policy, 'first');
    const reserved = JSON.parse(first.reserved);
    const unknown = JSON.parse(first.unknown);
    const pair = JSON.parse(journal(f.existing.policy, 'second', first.unknown).reserved);
    f.port.queryOnly = inspection ? 1 : 0;
    for (const state of [
      { ...unknown, revision: 1 },
      { ...reserved, revision: 3 },
      { ...reserved, lastDay: 2 },
      { ...pair, reservations: [...pair.reservations].reverse() },
    ]) {
      f.setState(JSON.stringify(state));
      assert.throws(() => inspection
        ? spendingStore.openOriginalFundingSpendingInspectionSqliteStore(f.database, f.existing, 'GRANT_RECOVERY_V1')
        : f.openWriter(f.database, f.existing), { message: 'ORIGINAL_SPENDING_SQLITE_OPEN_REFUSED' });
      assert.deepEqual(f.statements.slice(-2), [inspection ? 'BEGIN' : 'BEGIN IMMEDIATE', 'ROLLBACK']);
    }
  }
});

function openingExamples(policy) {
  const { reserved, unknown } = journal(policy, 'first');
  const spent = observe(policy, reserved, 'first', 'SPENT', 2);
  const pair = journal(policy, 'second', unknown).reserved;
  const edit = (raw, updates) => JSON.stringify({ ...JSON.parse(raw), ...updates });
  return {
    impossible: [
      edit(unknown, { revision: 1 }), edit(spent, { revision: 1 }),
      edit(reserved, { revision: 2 }), edit(reserved, { lastDay: 2 }),
      edit(spent, { lastDay: 3 }), edit(spent, { revision: 4, lastDay: 3 }),
      edit(pair, { revision: 2 }), edit(pair, { reservations: JSON.parse(pair).reservations.reverse() }),
    ],
    possible: [null, reserved, unknown, spent, pair,
      observe(policy, unknown, 'first', 'SPENT', 3),
      observe(policy, pair, 'first', 'UNKNOWN', 5),
      edit(spent, { revision: Number.MAX_SAFE_INTEGER - 1 })],
  };
}

test('a journal refuses unreachable histories before it can write another reservation', () => {
  const { policy } = spendingBudgetFixture().existing;
  for (const raw of openingExamples(policy).impossible) {
    let reads = 0, writes = 0;
    const open = () => createOriginalFundingSpendingReservations(policy, {
      load() { reads++; return raw; },
      compareAndSwap() { writes++; },
    });
    assert.throws(open, { message: 'ORIGINAL_FUNDING_SPENDING_READ_UNKNOWN' });
    assert.deepEqual([reads, writes], [1, 0]);
  }
});

test('a CAS rejects an impossible starting record even when the next record is valid on its own', () => {
  const { policy } = spendingBudgetFixture().existing;
  for (const raw of openingExamples(policy).impossible) {
    assert.throws(() => history(raw, raw, policy), { message: 'ORIGINAL_FUNDING_SPENDING_HISTORY' });
    assert.throws(() => transition(raw, raw, policy), { message: 'ORIGINAL_FUNDING_SPENDING_HISTORY' });
  }
  const { reserved, unknown } = journal(policy, 'first');
  // The extra revision is impossible while the only row is still RESERVED.
  // In isolation a third revision ending UNKNOWN could be a repeated observation.
  const before = JSON.stringify({ ...JSON.parse(reserved), revision: 2 });
  const after = JSON.stringify({ ...JSON.parse(unknown), revision: 3 });
  assert.equal(transition(after, after, policy).revision, 3);
  assert.throws(() => history(before, after, policy), { message: 'ORIGINAL_FUNDING_SPENDING_HISTORY' });
  assert.throws(() => transition(before, after, policy), { message: 'ORIGINAL_FUNDING_SPENDING_HISTORY' });
});

test('unreachable spending events cannot classify an original as resolved or overdue', () => {
  const { policy } = spendingBudgetFixture().existing;
  for (const raw of openingExamples(policy).impossible) {
    assert.throws(() => inspectOriginalFundingUncertaintyAge(raw, policy, 7,
      { version: 1, maximumUnresolvedAgeDays: 1 }), { message: 'ORIGINAL_FUNDING_SPENDING_HISTORY' });
  }
});

test('journal and store opens agree on empty, delayed, repeated and high revision observations', () => {
  const f = spendingBudgetFixture();
  const { policy } = f.existing;
  const { possible, impossible } = openingExamples(policy);
  for (const raw of impossible) {
    f.setState(raw);
    assert.throws(() => f.openWriter(f.database, f.existing), { message: 'ORIGINAL_SPENDING_SQLITE_OPEN_REFUSED' });
  }
  for (const raw of possible) {
    const fresh = spendingBudgetFixture();
    if (raw !== null) fresh.setState(raw);
    const store = fresh.openWriter(fresh.database, fresh.existing);
    try {
      const owner = createOriginalFundingSpendingReservations(policy, store);
      try {
        const state = inspectOriginalFundingSpendingState(raw, policy);
        const view = owner.inspect(6);
        assert.deepEqual([view.revision, view.lastDay, view.unresolved],
          [state.revision, state.lastDay, state.reservations.filter(row => row.status !== 'SPENT').length]);
        assert.equal(store.load(policy.accountId), raw);
      } finally { owner.close(); }
    } finally { store.close(); }
  }
});

test('a previous spend cannot explain extra revisions before a new reservation', () => {
  const f = spendingBudgetFixture();
  const { policy } = f.existing;
  const first = journal(policy, 'first');
  const direct = observe(policy, first.reserved, 'first', 'SPENT', 2);
  const recovered = observe(policy, first.unknown, 'first', 'SPENT', 2);
  const later = journal(policy, 'second', recovered).reserved;
  assert.equal(history(null, later, policy).revision, 4);
  assert.equal(history(first.unknown, later, policy).revision, 4);
  assert.throws(() => history(direct, later, policy), { message: 'ORIGINAL_FUNDING_SPENDING_HISTORY' });
  f.setState(direct);
  const writer = f.openWriter(f.database, f.existing);
  try {
    // A fresh reader could account for revision 4 via UNKNOWN before SPENT.
    // This writer already saw SPENT at revision 2, leaving only the append.
    f.setState(later);
    assert.throws(() => writer.load(policy.accountId), { message: 'ORIGINAL_SPENDING_SQLITE_STORE_UNAVAILABLE' });
    assert.deepEqual(f.statements.slice(-2), ['BEGIN IMMEDIATE', 'ROLLBACK']);
    assert.equal(writer.snapshot().lastRevision, 2);
    assert.equal(writer.snapshot().held, true);
  } finally { writer.close(); }
  const fresh = f.openWriter(f.database, f.existing);
  try { assert.equal(fresh.load(policy.accountId), later); }
  finally { fresh.close(); }
});

test('a later day needs a spare observation when the only UNKNOWN was already seen', () => {
  const f = spendingBudgetFixture();
  const { policy } = f.existing;
  const first = journal(policy, 'first');
  const next = journal(policy, 'second', first.unknown).reserved;
  const spent = observe(policy, next, 'second', 'SPENT', 4);
  const repeated = observe(policy, spent, 'first', 'UNKNOWN', 5);
  for (const valid of [false, true]) {
    f.setState(first.unknown);
    const writer = f.openWriter(f.database, f.existing);
    try {
      f.setState(valid ? repeated : JSON.stringify({ ...JSON.parse(spent), lastDay: 5 }));
      if (!valid) {
        assert.throws(() => writer.load(policy.accountId), { message: 'ORIGINAL_SPENDING_SQLITE_STORE_UNAVAILABLE' });
        assert.equal(writer.snapshot().held, true);
        continue;
      }
      assert.equal(writer.load(policy.accountId), repeated);
      const owner = createOriginalFundingSpendingReservations(policy, writer);
      try {
        assert.equal(owner.inspect(5).dailyExposure, '1');
        owner.observe('first', 'sha256:' + 'a'.repeat(64), 'UNKNOWN', 5);
        assert.equal(owner.inspect(5).revision, 6);
      } finally { owner.close(); }
    } finally { writer.close(); }
  }
});

test('a competing journal loses the reservation and reopening preserves unresolved exposure', () => {
  const f = fixture(true);
  const { policy } = f.existing;
  const writer = f.openWriter(f.database, f.existing);
  const a = createOriginalFundingSpendingReservations(policy, writer);
  const b = createOriginalFundingSpendingReservations(policy, writer);
  const input = id => original(policy, id);
  try {
    a.reserveSingleOriginal(input('a'), 1);
    assert.throws(() => b.reserveSingleOriginal(input('b'), 1), { message: 'ORIGINAL_FUNDING_SPENDING_CONFLICT' });
    assert.ok(b.snapshot().held);
    a.observe('a', input('a').originalDigest, 'UNKNOWN', 2);
  } finally { a.close(); b.close(); writer.close(); }
  const peer = f.openWriter(f.database, f.existing);
  const reopened = createOriginalFundingSpendingReservations(policy, peer);
  try {
    const view = reopened.inspect(3);
    assert.deepEqual([view.revision, view.records, view.totalExposure, view.dailyExposure], [2, 1, '1', '1']);
    assert.throws(() => reopened.reserveSingleOriginal(input('b'), 3),
      { message: 'ORIGINAL_FUNDING_SPENDING_UNRESOLVED_ORIGINAL' });
    assert.equal(peer.snapshot().lastRevision, 2);
  } finally { reopened.close(); peer.close(); }
});

for (const status of spendingCases) {
  test('separate spending handles fence a stale peer and check restart for ' + status, async () => {
    const f = status === 'LAST_UNIT' ? spendingBudgetFixture({ maxTotal: '3' }) : fixture(true);
    const { policy, databasePath } = f.existing;
    const { createOptions, existing, openOwner } = spendingRaceOptions(spendingFileOwner, status,
      { databasePath, allowedRoot: '/declared' }, 1n);
    assert.deepEqual(createOptions.storageProfile, f.create);
    assert.deepEqual(existing.storageProfile, f.existing);
    const events = [], opens = [];
    files.set(databasePath, { opens, port: f.port });
    try {
      await runSpendingRace(status, async (role, selected, commitPeer) => {
        events.push('open ' + role);
        // Each process has its own file-owner registry. Use a separate
        // connection to the shared statement port for the overlapping peer.
        if (role === 'winner') {
          const connection = new f.database.constructor(f.port);
          const writer = f.openWriter(connection, f.existing);
          try { await exerciseSpendingWorker(role, selected, writer, policy); }
          finally { writer.close(); connection.close(); }
          assert.equal(writer.snapshot().held, false);
        } else {
          const owner = openOwner(existing);
          await exerciseSpendingOwner(role, selected, owner, policy, commitPeer);
        }
        events.push('close ' + role);
        return role;
      });
      assert.deepEqual(events, ['open stale', 'open winner', 'close winner', 'close stale', 'open restart', 'close restart']);
      assert.deepEqual(opens.map(o => o.readOnly), [false, false]);
      assert.equal(f.port.closes, 3);
    } finally { files.delete(databasePath); }
  });
}

test('a full daily budget with a different last-unit winner cannot pass restart', async () => {
  const f = spendingBudgetFixture({ maxTotal: '3' });
  const { policy } = f.existing;
  const writer = f.openWriter(f.database, f.existing);
  const journal = createOriginalFundingSpendingReservations(policy, writer);
  try {
    for (const id of ['a', 'd']) {
      const request = original(policy, id);
      journal.reserveSingleOriginal(request, 1);
      journal.observe(id, request.originalDigest, 'SPENT', 1);
    }
    assert.equal(journal.inspect(1).dailyExposure, '2');
  } finally { journal.close(); writer.close(); }
  const reopened = f.openWriter(f.database, f.existing);
  try {
    const before = reopened.load(policy.accountId);
    await assert.rejects(exerciseSpendingWorker('restart', 'LAST_UNIT', reopened, policy), error =>
      error.code === 'ERR_ASSERTION' && error.actual?.reservations?.[1]?.paymentId === 'd'
        && error.expected?.reservations?.[1]?.paymentId === 'b');
    assert.equal(reopened.load(policy.accountId), before);
  } finally { reopened.close(); }
});

test('a missing barrier or unconfirmed writer exit prevents a spending restart', async () => {
  assert.deepEqual(spendingCases, ['RESERVED', 'UNKNOWN', 'LAST_UNIT']);
  for (const failure of ['no peer', 'winner', 'stale', 'restart']) {
    const entered = [];
    await assert.rejects(runSpendingRace('UNKNOWN', async (role, status, commitPeer) => {
      entered.push(role);
      if (role === 'stale' && failure !== 'no peer') await commitPeer();
      return role === failure ? undefined : role;
    }));
    assert.equal(entered.includes('restart'), failure === 'restart');
  }
});

test('a spending winner cannot confirm exit when its database close is uncertain', async () => {
  const f = fixture(true);
  const { policy, databasePath } = f.existing;
  const { existing } = spendingOptions({ databasePath, allowedRoot: '/declared' }, 1n);
  files.set(databasePath, { opens: [], port: f.port });
  try {
    const owner = spendingFileOwner.openOriginalFundingSpendingGrantRecoveryFileOwner(existing);
    let inspected = false;
    const uncertain = { ...owner, inspect() {
      inspected = true;
      return { ...owner.inspect(), databaseOpen: true };
    } };
    await assert.rejects(exerciseSpendingOwner('winner', 'RESERVED', uncertain, policy), { code: 'ERR_ASSERTION' });
    assert.equal(inspected, true);
    assert.equal(f.port.closes, 1);
  } finally { files.delete(databasePath); }
});

test('spending worker accepts fragmented evidence only after the starting revision barrier', async () => {
  const events = [];
  async function* frames() {
    yield Buffer.from('REA');
    assert.deepEqual(events, []);
    yield Buffer.from('DY\n');
    assert.deepEqual(events, ['committed']);
    yield Buffer.from('stale RE');
    yield Buffer.from('SERVED\n');
  }
  await readSpendingBarrier(frames(), 'stale RESERVED', async () => { events.push('committed'); });
  await readSpendingBarrier([Buffer.from('COMMIT'), Buffer.from('TED\n')], 'COMMITTED');
  await assert.rejects(readSpendingBarrier([Buffer.from('COMMITTED\nextra')], 'COMMITTED'));
});

test('a partial or premature spending result cannot launch another writer', async () => {
  for (const bytes of ['READY', 'READY\ns', 'READY\nstale UNKNOWN\n', 'stale UNKNOWN\n', 'READY\r\n', 'EMPTY\n']) {
    let launched = false;
    await assert.rejects(readSpendingBarrier([Buffer.from(bytes)], 'stale UNKNOWN', () => { launched = true; }));
    assert.equal(launched, false);
  }
  for (const bytes of ['', 'stale RESERVED\n', 'stale UNKNOWN\n\n', 'winner UNKNOWN\n']) {
    const chunks = [Buffer.from('READY\n'), Buffer.from(bytes)];
    await assert.rejects(readSpendingBarrier(chunks, 'stale UNKNOWN', async () => {}));
  }
});

test('matching exposure cannot substitute for the exact retained winner on restart', async () => {
  const f = fixture(true);
  const { policy } = f.existing;
  const peer = f.openWriter(f.database, f.existing);
  try {
    const alternate = journal(policy, 'b');
    f.setState(alternate.reserved);
    await assert.rejects(exerciseSpendingWorker('restart', 'RESERVED', peer, policy), { code: 'ERR_ASSERTION' });
    assert.equal(peer.load(policy.accountId), alternate.reserved);
  } finally { peer.close(); }
});

function original(policy, id) {
  return {
    paymentId: id, originalDigest: 'sha256:' + id.repeat(64),
    network: policy.network, asset: policy.asset, recipient: policy.recipients[0], amount: '1',
  };
}

for (const operation of ['inspect', 'repeat spend']) {
  test(operation + ' cannot confirm an old budget after a peer reserves another original', () => {
    const f = spendingBudgetFixture();
    const { policy } = f.existing;
    const first = original(policy, 'a'), second = original(policy, 'b');
    const current = f.openWriter(f.database, f.existing);
    const peer = createOriginalFundingSpendingReservations(policy, current);
    peer.reserveSingleOriginal(first, 1);
    peer.observe(first.paymentId, first.originalDigest, 'SPENT', 1);
    const prior = f.openWriter(f.database, f.existing);
    const stale = createOriginalFundingSpendingReservations(policy, prior);
    try {
      peer.reserveSingleOriginal(second, 2);
      peer.observe(second.paymentId, second.originalDigest, 'UNKNOWN', 2);
      const before = current.load(policy.accountId);
      const read = operation === 'inspect' ? () => stale.inspect(3)
        : () => stale.observe(first.paymentId, first.originalDigest, 'SPENT', 3);
      f.statements.length = 0;
      assert.throws(read, { message: 'ORIGINAL_FUNDING_SPENDING_CONFLICT' });
      assert.equal(stale.snapshot().held, true);
      assert.throws(read, { message: 'ORIGINAL_FUNDING_SPENDING_HELD' });
      assert.throws(() => stale.reserve(original(policy, 'c'), 3), { message: 'ORIGINAL_FUNDING_SPENDING_HELD' });
      assert.deepEqual(f.statements, ['BEGIN IMMEDIATE', 'COMMIT']);
      assert.equal(current.load(policy.accountId), before);
    } finally {
      stale.close(); prior.close(); peer.close(); current.close();
    }
    const writer = f.openWriter(f.database, f.existing);
    const reopened = createOriginalFundingSpendingReservations(policy, writer);
    try {
      const view = reopened.inspect(3);
      assert.deepEqual([view.revision, view.totalExposure, view.dailyExposure, view.unresolved], [4, '2', '1', 1]);
      assert.throws(() => reopened.reserveSingleOriginal(original(policy, 'c'), 3),
        { message: 'ORIGINAL_FUNDING_SPENDING_UNRESOLVED_ORIGINAL' });
    } finally { reopened.close(); writer.close(); }
  });

  test(operation + ' stops when the spending owner epoch changes', () => {
    const f = spendingBudgetFixture();
    const { policy } = f.existing;
    const { reserved } = journal(policy, 'first');
    const spent = observe(policy, reserved, 'first', 'SPENT', 2);
    f.setState(spent);
    const writer = f.openWriter(f.database, f.existing);
    const owner = createOriginalFundingSpendingReservations(policy, writer);
    try {
      f.advanceEpoch();
      f.statements.length = 0;
      const read = operation === 'inspect' ? () => owner.inspect(3)
        : () => owner.observe('first', 'sha256:' + 'a'.repeat(64), 'SPENT', 3);
      assert.throws(read, { message: 'ORIGINAL_FUNDING_SPENDING_READ_UNKNOWN' });
      assert.equal(owner.snapshot().held, true);
      assert.equal(writer.snapshot().held, true);
      assert.deepEqual(f.statements, ['BEGIN IMMEDIATE', 'ROLLBACK']);
    } finally { owner.close(); writer.close(); }
  });
}

test('budget inspection checks even an empty opening snapshot and rejects same-revision replacement', () => {
  const { policy } = spendingBudgetFixture().existing;
  const a = journal(policy, 'first'), b = journal(policy, 'other');
  for (const [opening, later] of [[null, a.reserved], [a.reserved, b.reserved], [a.reserved, null]]) {
    let loads = 0, writes = 0;
    const owner = createOriginalFundingSpendingReservations(policy, {
      load() { return ++loads === 1 ? opening : later; },
      compareAndSwap() { writes++; },
    });
    try {
      assert.throws(() => owner.inspect(2), { message: 'ORIGINAL_FUNDING_SPENDING_CONFLICT' });
      assert.throws(() => owner.inspect(2), { message: 'ORIGINAL_FUNDING_SPENDING_HELD' });
      assert.deepEqual([loads, writes], [2, 0]);
    } finally { owner.close(); }
  }
});

test('an opaque load result cannot confirm a budget or invoke a getter', () => {
  const { policy } = spendingBudgetFixture().existing;
  let loads = 0, entries = 0;
  const value = { get then() { entries++; throw new Error('unexpected access'); } };
  const owner = createOriginalFundingSpendingReservations(policy, {
    load() { return ++loads === 1 ? null : value; },
    compareAndSwap() { entries++; },
  });
  try {
    assert.throws(() => owner.inspect(1), { message: 'ORIGINAL_FUNDING_SPENDING_READ_UNKNOWN' });
    assert.equal(owner.snapshot().held, true);
    assert.deepEqual([loads, entries], [2, 0]);
  } finally { owner.close(); }
});

test('a read failure or close during inspection cannot return cached exposure', () => {
  const { policy } = spendingBudgetFixture().existing;
  for (const close of [false, true]) {
    let loads = 0, writes = 0, reentry;
    const owner = createOriginalFundingSpendingReservations(policy, {
      load() {
        if (++loads === 1) return null;
        try { owner.reserve(original(policy, 'a'), 1); } catch (error) { reentry = error.message; }
        if (!close) throw new Error('declared unavailable');
        owner.close();
        return null;
      },
      compareAndSwap() { writes++; },
    });
    try {
      assert.throws(() => owner.inspect(1), {
        message: close ? 'ORIGINAL_FUNDING_SPENDING_CLOSED' : 'ORIGINAL_FUNDING_SPENDING_READ_UNKNOWN',
      });
      assert.equal(reentry, 'ORIGINAL_FUNDING_SPENDING_BUSY');
      assert.deepEqual([loads, writes], [2, 0]);
      assert.deepEqual(owner.snapshot(), { busy: false, closed: close, held: true, authority: 'NONE' });
    } finally { owner.close(); }
  }
});

test('a matching read preserves the spend day and revision across midnight without another write', () => {
  const { policy } = spendingBudgetFixture().existing;
  let raw = null, loads = 0, writes = 0;
  const owner = createOriginalFundingSpendingReservations(policy, {
    load(account) { assert.equal(account, policy.accountId); loads++; return raw; },
    compareAndSwap(account, expected, proposed) {
      assert.equal(account, policy.accountId);
      assert.equal(expected, raw);
      writes++;
      return raw = proposed;
    },
  });
  try {
    const first = original(policy, 'a');
    owner.reserve(first, 1);
    owner.observe(first.paymentId, first.originalDigest, 'SPENT', 2);
    const committed = raw;
    assert.equal(loads, 1);
    assert.throws(() => owner.inspect(1), { message: 'ORIGINAL_FUNDING_SPENDING_CLOCK_ROLLBACK' });
    assert.equal(loads, 1);
    assert.equal(owner.inspect(2).dailyExposure, '1');
    owner.observe(first.paymentId, first.originalDigest, 'SPENT', 3);
    const later = owner.inspect(3);
    assert.deepEqual([later.lastDay, later.revision, later.dailyExposure, later.totalExposure], [2, 2, '0', '1']);
    assert.deepEqual([loads, writes, raw], [4, 2, committed]);
  } finally { owner.close(); }
});

test('daily and lifetime limits survive reopen and late spend with a one-unit margin', () => {
  const unit = 9007199254740993n;
  const daily = unit + 1n, total = 2n * unit + 1n;
  const f = spendingBudgetFixture({ maxPayment: String(unit), maxDaily: String(daily), maxTotal: String(total) });
  const { policy } = f.existing;
  function session(work) {
    const writer = f.openWriter(f.database, f.existing);
    const owner = createOriginalFundingSpendingReservations(policy, writer);
    try { work(owner); } finally { owner.close(); writer.close(); }
  }
  function check(owner, day, revision, lifetime, today, unresolved) {
    const view = owner.inspect(day);
    assert.deepEqual([view.revision, view.totalExposure, view.dailyExposure, view.unresolved],
      [revision, String(lifetime), String(today), unresolved]);
  }
  const a = { ...original(policy, 'a'), amount: String(unit) };
  const b = original(policy, 'b');
  const c = { ...original(policy, 'c'), amount: String(unit) };
  session(owner => {
    assert.throws(() => owner.reserve({ ...a, amount: String(unit + 1n) }, 10),
      { message: 'ORIGINAL_FUNDING_SPENDING_PER_PAYMENT_LIMIT' });
    owner.reserve(a, 10);
    owner.observe('a', a.originalDigest, 'UNKNOWN', 10);
  });
  session(owner => {
    check(owner, 11, 2, unit, unit, 1);
    assert.throws(() => owner.reserve({ ...b, amount: '2' }, 11), { message: 'ORIGINAL_FUNDING_SPENDING_DAILY_LIMIT' });
    owner.reserve(b, 11);
    owner.observe('b', b.originalDigest, 'SPENT', 11);
    check(owner, 11, 4, daily, daily, 1);
  });
  session(owner => {
    check(owner, 12, 4, daily, unit, 1);
    owner.observe('a', a.originalDigest, 'SPENT', 12);
    check(owner, 12, 5, daily, unit, 0);
    assert.throws(() => owner.reserveSingleOriginal(c, 12), { message: 'ORIGINAL_FUNDING_SPENDING_DAILY_LIMIT' });
  });
  session(owner => {
    check(owner, 13, 5, daily, 0n, 0);
    owner.reserveSingleOriginal(c, 13);
    check(owner, 13, 6, total, unit, 1);
  });
  session(owner => {
    check(owner, 14, 6, total, unit, 1);
    owner.observe('c', c.originalDigest, 'SPENT', 14);
  });
  session(owner => {
    check(owner, 15, 7, total, 0n, 0);
    assert.throws(() => owner.reserveSingleOriginal(original(policy, 'd'), 15),
      { message: 'ORIGINAL_FUNDING_SPENDING_TOTAL_LIMIT' });
    check(owner, 15, 7, total, 0n, 0);
  });
});

test('a failed read commit with identical budget bytes leaves the journal held', () => {
  const f = spendingBudgetFixture();
  const { policy } = f.existing;
  f.setState(journal(policy, 'first').unknown);
  const writer = f.openWriter(f.database, f.existing);
  const owner = createOriginalFundingSpendingReservations(policy, writer);
  const exec = f.port.exec.bind(f.port);
  f.port.exec = sql => {
    exec(sql);
    if (sql === 'COMMIT') throw new Error('declared read failure');
  };
  try {
    f.statements.length = 0;
    assert.throws(() => owner.inspect(3), { message: 'ORIGINAL_FUNDING_SPENDING_READ_UNKNOWN' });
    assert.throws(() => owner.inspect(3), { message: 'ORIGINAL_FUNDING_SPENDING_HELD' });
    assert.deepEqual(f.statements, ['BEGIN IMMEDIATE', 'COMMIT', 'ROLLBACK']);
    assert.equal(writer.snapshot().held, true);
  } finally { owner.close(); writer.close(); }
});

test('an ambiguous write commit leaves the last acknowledged budget revision intact', () => {
  const f = fixture(true);
  const { policy } = f.existing;
  const first = journal(policy, 'first');
  f.setState(first.reserved);
  const writer = f.openWriter(f.database, f.existing);
  const exec = f.port.exec.bind(f.port);
  f.port.exec = sql => {
    exec(sql);
    if (sql === 'COMMIT') throw new Error('declared commit failure');
  };
  try {
    assert.throws(() => writer.compareAndSwap(policy.accountId, first.reserved, first.unknown),
      { message: 'ORIGINAL_SPENDING_SQLITE_COMMIT_UNKNOWN' });
    assert.equal(writer.snapshot().lastRevision, 1);
    assert.equal(writer.snapshot().transactions, 1);
    assert.throws(() => writer.load(policy.accountId), { message: 'ORIGINAL_SPENDING_SQLITE_HELD' });
  } finally { writer.close(); }
});

test('a matching inspection cannot return history if the read commit fails', () => {
  const f = fixture(true);
  const { policy } = f.existing;
  f.setState(journal(policy, 'first').reserved);
  f.port.queryOnly = 1;
  const reader = spendingStore.openOriginalFundingSpendingInspectionSqliteStore(f.database, f.existing, 'GRANT_RECOVERY_V1');
  const exec = f.port.exec.bind(f.port);
  f.port.exec = sql => {
    exec(sql);
    if (sql === 'COMMIT') throw new Error('declared commit failure');
  };
  try {
    assert.throws(() => reader.load(policy.accountId), { message: 'ORIGINAL_SPENDING_SQLITE_COMMIT_UNKNOWN' });
    assert.throws(() => reader.readGrantQuery('first'), { message: 'ORIGINAL_SPENDING_SQLITE_HELD' });
    assert.deepEqual(f.statements, ['BEGIN', 'COMMIT', 'BEGIN', 'COMMIT', 'ROLLBACK']);
    assert.equal(reader.snapshot().transactions, 1);
  } finally { reader.close(); }
});

test('spending history refuses creation and a connection without query-only admission', () => {
  const f = fixture(true);
  const open = spendingStore.openOriginalFundingSpendingInspectionSqliteStore;
  assert.throws(() => open(f.database, f.create, 'GRANT_RECOVERY_V1'), { message: 'ORIGINAL_SPENDING_SQLITE_INPUT' });
  assert.deepEqual(f.statements, []);
  assert.throws(() => open(f.database, f.existing, 'GRANT_RECOVERY_V1'), { message: 'ORIGINAL_SPENDING_SQLITE_OPEN_REFUSED' });
  assert.deepEqual(f.statements, ['BEGIN', 'ROLLBACK']);
});

test('losing query_only after open puts the reader on hold before returning history', () => {
  const f = fixture(true);
  f.port.queryOnly = 1;
  const history = spendingStore.openOriginalFundingSpendingInspectionSqliteStore(f.database, f.existing, 'GRANT_RECOVERY_V1');
  f.port.queryOnly = 0;
  assert.throws(() => history.load(f.existing.policy.accountId), { message: 'ORIGINAL_SPENDING_SQLITE_STORE_UNAVAILABLE' });
  assert.equal(history.snapshot().held, true);
  assert.throws(() => history.readGrantQuery('synthetic.payment'), { message: 'ORIGINAL_SPENDING_SQLITE_HELD' });
  assert.deepEqual(f.statements, ['BEGIN', 'COMMIT', 'BEGIN', 'ROLLBACK']);
  history.close();
});
