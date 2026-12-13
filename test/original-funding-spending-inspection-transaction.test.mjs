import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  spendingInspectionFixture as fixture, files, spendingStore, spendingFileOwner,
} from '../qualification/original-funding-spending-inspection.fixture.mjs';

for (const profile of ['SIGNER_CONTEXT_V1', 'GRANT_RECOVERY_V1']) {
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
