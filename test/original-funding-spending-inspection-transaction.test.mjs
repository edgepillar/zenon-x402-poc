import assert from 'node:assert/strict';
import { checkSpendingReopens, spendingOptions } from '../qualification/sqlite-reopen.fixture.mjs';
import { test } from 'node:test';
import { requireOriginalFundingSpendingFileCapacity } from '../src/original-funding-spending-file-profile.js';
import { createOriginalFundingSpendingReservations } from '../src/original-funding-spending-reservations.js';
import {
  spendingInspectionFixture as fixture, spendingBudgetFixture, files, spendingStore, spendingFileOwner,
} from '../qualification/original-funding-spending-inspection.fixture.mjs';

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

test('a previous spend cannot explain extra revisions before a new reservation', () => {
  const f = spendingBudgetFixture();
  const { policy } = f.existing;
  const first = journal(policy, 'first');
  const direct = observe(policy, first.reserved, 'first', 'SPENT', 2);
  const recovered = observe(policy, first.unknown, 'first', 'SPENT', 2);
  const later = journal(policy, 'second', recovered).reserved;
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
  const input = id => ({ paymentId: id, originalDigest: 'sha256:' + id.repeat(64), network: policy.network,
    asset: policy.asset, recipient: policy.recipients[0], amount: '1' });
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
