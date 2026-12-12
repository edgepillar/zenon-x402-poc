import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createOriginalFundingSpendingReservations } from '../src/original-funding-spending-reservations.js';
import {
  spendingInspectionFixture as fixture, files, spendingStore, spendingFileOwner,
} from '../qualification/original-funding-spending-inspection.fixture.mjs';

function journal(policy, id) {
  let raw = null;
  const owner = createOriginalFundingSpendingReservations(policy, {
    load() { return raw; },
    compareAndSwap(account, expected, proposed) {
      assert.equal(account, policy.accountId);
      assert.equal(expected, raw);
      return raw = proposed;
    },
  });
  const originalDigest = 'sha256:' + 'a'.repeat(64);
  owner.reserveSingleOriginal({ paymentId: id, originalDigest, network: policy.network,
    asset: policy.asset, amount: '1', recipient: policy.recipients[0] }, 1);
  const reserved = raw;
  owner.observe(id, originalDigest, 'UNKNOWN', 2);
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
