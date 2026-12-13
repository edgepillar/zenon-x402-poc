import assert from 'node:assert/strict';
import { lstatSync, mkdirSync, readdirSync, realpathSync, statfsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import process from 'node:process';

let stage = 'PREFLIGHT';
const args = process.argv.slice(2);
const p0OwnerReopen = args.length === 1 && args[0] === '--p0-owner-reopen';
const receipt = p0OwnerReopen ? 'SQLITE_P0_OWNER_REOPEN_SMOKE' : 'SQLITE_INSTANCE_OPEN_STATE_SMOKE';

// Run only in a separately approved managed task with a fresh private scratch.
async function run() {
  assert.equal(process.platform, 'linux');
  assert.equal(process.versions.node, '24.19.0');
  assert.ok(args.length === 0 || p0OwnerReopen);
  const scratch = process.env.SPV_TASK_SCRATCH;
  assert.ok(typeof scratch === 'string' && isAbsolute(scratch) && realpathSync(scratch) === scratch);
  const info = lstatSync(scratch, { bigint: true });
  assert.ok(info.isDirectory() && info.uid === BigInt(process.getuid()) && (info.mode & 0o777n) === 0o700n);
  const root = join(scratch, p0OwnerReopen ? 'sqlite-p0-owner-reopen-smoke' : 'sqlite-open-state-smoke');
  mkdirSync(root, { mode: 0o700 });

  function storage(name) {
    const allowedRoot = join(root, name);
    mkdirSync(allowedRoot, { mode: 0o700 });
    return { allowedRoot, databasePath: join(allowedRoot, 'state.sqlite') };
  }

  function fileState({ allowedRoot, databasePath }, requireUnchangedGeneration = true) {
    assert.deepEqual(readdirSync(allowedRoot), ['state.sqlite']);
    const file = lstatSync(databasePath, { bigint: true });
    assert.ok(file.isFile() && file.dev === info.dev && file.uid === info.uid && file.nlink === 1n
      && (file.mode & 0o7777n) === 0o600n && file.size > 0n);
    // Normal P0 owners can advance SQLite state during open (for example the
    // payer epoch). Their fixture must still be the same private database.
    if (!requireUnchangedGeneration) return [file.dev, file.ino];
    // Read-only inspections may update atime.
    return [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs];
  }

  stage = 'SPENDING_IMPORT';
  const {
    openOriginalFundingSpendingGrantRecoveryFileOwner,
    openOriginalFundingSpendingInspectionFileOwner,
  } = await import('../src/original-funding-spending-file-owner.js');
  const { captureOriginalFundingSpendingFileProfile, requireOriginalFundingSpendingFileCapacity } =
    await import('../src/original-funding-spending-file-profile.js');
  stage = 'SPENDING_PROFILE';
  const spending = storage('spending');
  const policy = { version: 1, policyId: 'synthetic.policy', accountId: 'synthetic.account',
    network: 'synthetic.network', asset: 'synthetic.asset', recipients: ['synthetic.provider'],
    maxPayment: '1', maxTotal: '10', maxDaily: '2', maxRecords: 4 };
  const ownerToken = { version: 1, storeId: 'synthetic.store', ownerId: 'synthetic.owner',
    accountId: policy.accountId, epoch: 1, minimumRevision: 0 };
  const filePolicy = { expectedDevice: String(info.dev), reservedBytes: '0', maxDatabaseBytes: 65536 };
  const spendingSetup = { version: 1, databasePath: spending.databasePath, policy };
  const createOptions = {
    allowedRoot: spending.allowedRoot, filePolicy, storageProfile: { ...spendingSetup, mode: 'CREATE_NEW',
      storeId: ownerToken.storeId, ownerId: ownerToken.ownerId },
  };
  const profile = captureOriginalFundingSpendingFileProfile(createOptions);
  stage = 'SPENDING_STATFS';
  const { bavail, bsize } = statfsSync(spending.allowedRoot, { bigint: true });
  const available = bavail * bsize;
  stage = 'SPENDING_CAPACITY';
  if (available < BigInt(profile.requiredFreeBytes)) {
    process.stderr.write(`spending-available-bytes=${available} spending-required-bytes=${profile.requiredFreeBytes}\n`);
  }
  requireOriginalFundingSpendingFileCapacity(profile, String(available));
  // The owner repeats the check against current storage during creation.
  stage = 'SPENDING_CREATE';
  const writer = openOriginalFundingSpendingGrantRecoveryFileOwner(createOptions);
  writer.revoke();
  writer.close();
  stage = 'SPENDING_REOPEN';
  const spendingState = fileState(spending, !p0OwnerReopen);
  const spendingOptions = {
    allowedRoot: spending.allowedRoot, filePolicy, storageProfile: { ...spendingSetup, mode: 'OPEN_EXISTING', ownerToken },
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    const reader = p0OwnerReopen
      ? openOriginalFundingSpendingGrantRecoveryFileOwner(spendingOptions)
      : openOriginalFundingSpendingInspectionFileOwner(spendingOptions, 'GRANT_RECOVERY_V1');
    assert.equal(reader.inspect().databaseOpen, true);
    reader.revoke();
    reader.close();
    assert.equal(reader.inspect().lifecycle, 'CLOSED');
    assert.equal(reader.inspect().databaseOpen, false);
    assert.deepEqual(fileState(spending, !p0OwnerReopen), spendingState);
  }

  stage = 'PAYER_IMPORT';
  const {
    createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6,
    openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6,
    openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6ReadOnly,
  } = await import('../src/service-credit-zenon-funding-post-v1-payer-recovery-sqlite-store.js');
  stage = 'PAYER_CREATE';
  const payer = { ...storage('payer'), resourceUrl: 'https://payer.synthetic.invalid/funding',
    custodyPolicy: { policyVersion: 1, maxRequests: 4,
      serviceResourceUrl: 'https://payer.synthetic.invalid/service-credit/v1/execute' } };
  createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6(payer).close();
  stage = 'PAYER_REOPEN';
  const payerState = fileState(payer, !p0OwnerReopen);
  const openPayer = p0OwnerReopen
    ? openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6
    : openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6ReadOnly;
  for (let attempt = 0; attempt < 2; attempt++) {
    const reader = openPayer(payer);
    assert.equal(reader.inspectFundingOriginalLifecycle().databaseOpen, true);
    reader.close();
    const lifecycle = reader.inspectFundingOriginalLifecycle();
    assert.equal(lifecycle.databaseOpen, false);
    assert.equal(lifecycle.quarantined, false);
    assert.deepEqual(fileState(payer, !p0OwnerReopen), payerState);
  }

  stage = 'LEDGER_IMPORT';
  const { ServiceCreditSqliteStore } = await import('../src/service-credit-sqlite-store.js');
  stage = 'LEDGER_CREATE';
  const ledger = { ...storage('ledger'), deriveCost: () => 1, maxOffers: 1, maxGrants: 1, maxRequests: 4 };
  const ledgerWriter = ServiceCreditSqliteStore.create(ledger);
  const initialLedger = ledgerWriter.load();
  ledgerWriter.close();
  stage = 'LEDGER_REOPEN';
  const ledgerGeneration = fileState(ledger);
  for (let attempt = 0; attempt < 2; attempt++) {
    const reader = ServiceCreditSqliteStore.openExistingReadOnly(ledger);
    assert.deepEqual(reader.load(), initialLedger);
    reader.close();
    assert.deepEqual(fileState(ledger), ledgerGeneration);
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
  const intakeGeneration = fileState(intake);
  // An empty intake yields MISSING after each read and successful close.
  // A failed rollback or close would instead leave the owner held.
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.throws(() => readExistingZenonFundingIntakeOfficialSnapshot(intake),
      { code: 'ZENON_FUNDING_INTAKE_STORE_MISSING' });
    assert.deepEqual(fileState(intake), intakeGeneration);
  }
}

try {
  await run();
  process.stdout.write(`${receipt}_PASS\n`);
} catch {
  process.stderr.write(`${receipt}_UNKNOWN stage=${stage}\n`);
  process.exitCode = 1;
}
