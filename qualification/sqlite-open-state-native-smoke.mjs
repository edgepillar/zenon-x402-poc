import assert from 'node:assert/strict';
import { lstatSync, mkdirSync, readdirSync, realpathSync, statfsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import process from 'node:process';
import {
  checkIntakeReopens, checkLedgerReopens, checkPayerReopens, checkSpendingReopens, spendingOptions,
} from './sqlite-reopen.fixture.mjs';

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
  const owners = await import('../src/original-funding-spending-file-owner.js');
  const { requireOriginalFundingSpendingFileCapacity } = await import('../src/original-funding-spending-file-profile.js');
  stage = 'SPENDING_PROFILE';
  const spending = storage('spending');
  const { createOptions, existing, profile } = spendingOptions(spending, info.dev);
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
  const writer = owners.openOriginalFundingSpendingGrantRecoveryFileOwner(createOptions);
  writer.revoke();
  writer.close();
  stage = 'SPENDING_REOPEN';
  checkSpendingReopens(owners, existing, p0OwnerReopen, () => fileState(spending, !p0OwnerReopen));

  stage = 'PAYER_IMPORT';
  const store = await import('../src/service-credit-zenon-funding-post-v1-payer-recovery-sqlite-store.js');
  stage = 'PAYER_CREATE';
  const payer = { ...storage('payer'), resourceUrl: 'https://payer.synthetic.invalid/funding',
    custodyPolicy: { policyVersion: 1, maxRequests: 4,
      serviceResourceUrl: 'https://payer.synthetic.invalid/service-credit/v1/execute' } };
  store.createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6(payer).close();
  stage = 'PAYER_REOPEN';
  checkPayerReopens(store, payer, p0OwnerReopen, () => fileState(payer, !p0OwnerReopen));

  stage = 'LEDGER_IMPORT';
  const { ServiceCreditSqliteStore } = await import('../src/service-credit-sqlite-store.js');
  stage = 'LEDGER_CREATE';
  const ledger = { ...storage('ledger'), deriveCost: () => 1, maxOffers: 1, maxGrants: 1, maxRequests: 4 };
  const ledgerWriter = ServiceCreditSqliteStore.create(ledger);
  let initialLedger;
  try {
    initialLedger = ledgerWriter.load();
  } finally {
    ledgerWriter.close();
  }
  stage = 'LEDGER_REOPEN';
  checkLedgerReopens(ServiceCreditSqliteStore, ledger, initialLedger, () => fileState(ledger));

  stage = 'INTAKE_IMPORT';
  const intakeStore = await import('../src/service-credit-zenon-funding-intake-sqlite-store.js');
  stage = 'INTAKE_CREATE';
  const intake = { ...storage('intake'), ledgerDomain: 'synthetic.intake', maxChallenges: 1 };
  intakeStore.createZenonFundingIntakeOfficialCustodySqliteStore(intake).close();
  stage = 'INTAKE_REOPEN';
  checkIntakeReopens(intakeStore, intake, () => fileState(intake));
}

if (import.meta.main) {
  try {
    await run();
    process.stdout.write(`${receipt}_PASS\n`);
  } catch {
    process.stderr.write(`${receipt}_UNKNOWN stage=${stage}\n`);
    process.exitCode = 1;
  }
}
