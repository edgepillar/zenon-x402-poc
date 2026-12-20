// Shared assertions for two successive opens after the initial writer closes.
// The caller selects memory ports or the file adapter pending native qualification.
import assert from 'node:assert/strict';
import {
  captureOriginalFundingSpendingFileProfile, requireOriginalFundingSpendingFileCapacity,
} from '../src/original-funding-spending-file-profile.js';

// Observe the selected directory immediately before opening an owner.
// The owner still performs its own device and capacity checks.
export function checkSpendingStorage(profile, { device, statfs, mark, warn }) {
  mark('SPENDING_DEVICE');
  assert.equal(String(device(profile.allowedRoot)), profile.filePolicy.expectedDevice);
  mark('SPENDING_STATFS');
  const { bavail, bsize } = statfs(profile.allowedRoot, { bigint: true });
  assert.ok(typeof bavail === 'bigint' && bavail >= 0n && typeof bsize === 'bigint' && bsize > 0n);
  const available = bavail * bsize;
  mark('SPENDING_CAPACITY');
  if (available < BigInt(profile.requiredFreeBytes)) {
    warn(`spending-available-bytes=${available} spending-required-bytes=${profile.requiredFreeBytes}\n`);
  }
  return requireOriginalFundingSpendingFileCapacity(profile, String(available));
}

export function spendingOptions(spending, device, maxTotal = '10') {
  const policy = { version: 1, policyId: 'synthetic.policy', accountId: 'synthetic.account',
    network: 'synthetic.network', asset: 'synthetic.asset', recipients: ['synthetic.provider'],
    maxPayment: '1', maxTotal, maxDaily: '2', maxRecords: 4 };
  const ownerToken = { version: 1, storeId: 'synthetic.store', ownerId: 'synthetic.owner',
    accountId: policy.accountId, epoch: 1, minimumRevision: 0 };
  const filePolicy = { expectedDevice: String(device), reservedBytes: '0', maxDatabaseBytes: 65536 };
  const spendingSetup = { version: 1, databasePath: spending.databasePath, policy };
  const createOptions = {
    allowedRoot: spending.allowedRoot, filePolicy, storageProfile: { ...spendingSetup, mode: 'CREATE_NEW',
      storeId: ownerToken.storeId, ownerId: ownerToken.ownerId },
  };
  const existing = {
    allowedRoot: spending.allowedRoot, filePolicy, storageProfile: { ...spendingSetup, mode: 'OPEN_EXISTING', ownerToken },
  };
  return { createOptions, existing, profile: captureOriginalFundingSpendingFileProfile(createOptions) };
}

function reopenTwice(snapshot, inspect) {
  const initial = snapshot();
  for (let attempt = 0; attempt < 2; attempt++) {
    inspect();
    assert.deepEqual(snapshot(), initial);
  }
}

export function checkSpendingReopens(owners, options, writable, snapshot) {
  reopenTwice(snapshot, () => {
    const owner = writable
      ? owners.openOriginalFundingSpendingGrantRecoveryFileOwner(options)
      : owners.openOriginalFundingSpendingInspectionFileOwner(options, 'GRANT_RECOVERY_V1');
    try {
      assert.equal(owner.inspect().databaseOpen, true);
    } finally {
      owner.revoke();
      owner.close();
    }
    assert.equal(owner.inspect().lifecycle, 'CLOSED');
    assert.equal(owner.inspect().databaseOpen, false);
  });
}

export function checkPayerReopens(store, options, writable, snapshot) {
  const open = writable
    ? store.openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6
    : store.openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6ReadOnly;
  reopenTwice(snapshot, () => {
    const owner = open(options);
    try {
      assert.equal(owner.inspectFundingOriginalLifecycle().databaseOpen, true);
    } finally {
      owner.close();
    }
    const lifecycle = owner.inspectFundingOriginalLifecycle();
    assert.equal(lifecycle.databaseOpen, false);
    assert.equal(lifecycle.quarantined, false);
  });
}

export function checkLedgerReopens(Store, options, expected, snapshot) {
  reopenTwice(snapshot, () => {
    const reader = Store.openExistingReadOnly(options);
    try {
      assert.deepEqual(reader.load(), expected);
    } finally {
      reader.close();
    }
  });
}

export function checkIntakeReopens(store, options, snapshot) {
  reopenTwice(snapshot, () => {
    // Empty intake reports MISSING only after a successful rollback and close.
    assert.throws(() => store.readExistingZenonFundingIntakeOfficialSnapshot(options),
      { code: 'ZENON_FUNDING_INTAKE_STORE_MISSING' });
  });
}
