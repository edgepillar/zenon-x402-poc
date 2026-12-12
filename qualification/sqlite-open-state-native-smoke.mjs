import assert from 'node:assert/strict';
import { lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import process from 'node:process';

let stage = 'PREFLIGHT';

// Run only in a separately approved managed task with a fresh private scratch.
async function run() {
  assert.equal(process.platform, 'linux');
  assert.equal(process.versions.node, '24.19.0');
  assert.equal(process.argv.length, 2);
  const scratch = process.env.SPV_TASK_SCRATCH;
  assert.ok(typeof scratch === 'string' && isAbsolute(scratch) && realpathSync(scratch) === scratch);
  const info = lstatSync(scratch, { bigint: true });
  assert.ok(info.isDirectory() && info.uid === BigInt(process.getuid()) && (info.mode & 0o777n) === 0o700n);
  const root = join(scratch, 'sqlite-open-state-smoke');
  mkdirSync(root, { mode: 0o700 });

  function storage(name) {
    const allowedRoot = join(root, name);
    mkdirSync(allowedRoot, { mode: 0o700 });
    return { allowedRoot, databasePath: join(allowedRoot, 'state.sqlite') };
  }

  stage = 'SPENDING_IMPORT';
  const {
    openOriginalFundingSpendingGrantRecoveryFileOwner,
    openOriginalFundingSpendingInspectionFileOwner,
  } = await import('../src/original-funding-spending-file-owner.js');
  stage = 'SPENDING_CREATE';
  const spending = storage('spending');
  const policy = { version: 1, policyId: 'synthetic.policy', accountId: 'synthetic.account',
    network: 'synthetic.network', asset: 'synthetic.asset', recipients: ['synthetic.provider'],
    maxPayment: '1', maxTotal: '10', maxDaily: '2', maxRecords: 4 };
  const ownerToken = { version: 1, storeId: 'synthetic.store', ownerId: 'synthetic.owner',
    accountId: policy.accountId, epoch: 1, minimumRevision: 0 };
  const filePolicy = { expectedDevice: String(info.dev), reservedBytes: '0', maxDatabaseBytes: 65536 };
  const spendingSetup = { version: 1, databasePath: spending.databasePath, policy };
  const writer = openOriginalFundingSpendingGrantRecoveryFileOwner({
    allowedRoot: spending.allowedRoot, filePolicy, storageProfile: { ...spendingSetup, mode: 'CREATE_NEW',
      storeId: ownerToken.storeId, ownerId: ownerToken.ownerId },
  });
  writer.revoke();
  writer.close();
  stage = 'SPENDING_REOPEN';
  for (let attempt = 0; attempt < 2; attempt++) {
    const reader = openOriginalFundingSpendingInspectionFileOwner({
      allowedRoot: spending.allowedRoot, filePolicy, storageProfile: { ...spendingSetup, mode: 'OPEN_EXISTING', ownerToken },
    }, 'GRANT_RECOVERY_V1');
    assert.equal(reader.inspect().databaseOpen, true);
    reader.revoke();
    reader.close();
    assert.equal(reader.inspect().lifecycle, 'CLOSED');
    assert.equal(reader.inspect().databaseOpen, false);
  }

  stage = 'PAYER_IMPORT';
  const {
    createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6,
    openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6ReadOnly,
  } = await import('../src/service-credit-zenon-funding-post-v1-payer-recovery-sqlite-store.js');
  stage = 'PAYER_CREATE';
  const payer = { ...storage('payer'), resourceUrl: 'https://payer.synthetic.invalid/funding',
    custodyPolicy: { policyVersion: 1, maxRequests: 4,
      serviceResourceUrl: 'https://payer.synthetic.invalid/service-credit/v1/execute' } };
  createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6(payer).close();
  stage = 'PAYER_REOPEN';
  for (let attempt = 0; attempt < 2; attempt++) {
    const reader = openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6ReadOnly(payer);
    assert.equal(reader.inspectFundingOriginalLifecycle().databaseOpen, true);
    reader.close();
    const lifecycle = reader.inspectFundingOriginalLifecycle();
    assert.equal(lifecycle.databaseOpen, false);
    assert.equal(lifecycle.quarantined, false);
  }

  stage = 'LEDGER_IMPORT';
  const { ServiceCreditSqliteStore } = await import('../src/service-credit-sqlite-store.js');
  stage = 'LEDGER_CREATE';
  const ledger = { ...storage('ledger'), deriveCost: () => 1, maxOffers: 1, maxGrants: 1, maxRequests: 4 };
  const ledgerWriter = ServiceCreditSqliteStore.create(ledger);
  const initialLedger = ledgerWriter.load();
  ledgerWriter.close();
  stage = 'LEDGER_REOPEN';
  for (let attempt = 0; attempt < 2; attempt++) {
    const reader = ServiceCreditSqliteStore.openExistingReadOnly(ledger);
    assert.deepEqual(reader.load(), initialLedger);
    reader.close();
  }

  stage = 'INTAKE_IMPORT';
  const {
    createZenonFundingIntakeOfficialCustodySqliteStore,
    readExistingZenonFundingIntakeOfficialSnapshot,
  } = await import('../src/service-credit-zenon-funding-intake-sqlite-store.js');
  stage = 'INTAKE_CREATE';
  const intake = { ...storage('intake'), ledgerDomain: 'synthetic.intake', maxChallenges: 1 };
  createZenonFundingIntakeOfficialCustodySqliteStore(intake).close();
  stage = 'INTAKE_REOPEN';
  // An empty intake yields MISSING after each read and successful close.
  // A failed rollback or close would instead leave the owner held.
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.throws(() => readExistingZenonFundingIntakeOfficialSnapshot(intake),
      { code: 'ZENON_FUNDING_INTAKE_STORE_MISSING' });
  }
}

try {
  await run();
  process.stdout.write('SQLITE_INSTANCE_OPEN_STATE_SMOKE_PASS\n');
} catch {
  process.stderr.write(`SQLITE_INSTANCE_OPEN_STATE_SMOKE_UNKNOWN stage=${stage}\n`);
  process.exitCode = 1;
}
