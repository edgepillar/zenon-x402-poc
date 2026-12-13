import assert from 'node:assert/strict';
import { fundingPostPreparationInputFixture } from './dynamic-plasma-funding-post-input.fixture.mjs';

// The same unsigned checkpoint is used for the DATA and pending file-backed cases.
export function recordedPayerOptions(allowedRoot, databasePath) {
  const resourceUrl = 'https://synthetic-recorded-payer.invalid/funding';
  const custodyPolicy = { policyVersion: 1, maxRequests: 4,
    serviceResourceUrl: 'https://synthetic-recorded-payer.invalid/service-credit/v1/execute' };
  return { allowedRoot, databasePath, resourceUrl, custodyPolicy };
}

export async function checkReadOnlyPayerInspection(options, { store, clients, snapshot }) {
  const { databasePath, allowedRoot, resourceUrl, custodyPolicy } = options;
  const { createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6,
    openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6,
    openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6ReadOnly,
    readZenonFundingPayerFundingSnapshotV6, readZenonFundingPayerOriginalServiceHistoryV6 } = store;
  const { openServiceCreditCustodiedSqliteHistoryV6 } = clients;
  const fixture = fundingPostPreparationInputFixture({ resourceUrl });
  const { serializedCheckpoint, expectedPins: pins } = fixture.checkpoint();
  const checkpoint = JSON.parse(serializedCheckpoint);
  const { paymentPayload: paymentSignatureHeader, paymentRequirements: paymentRequiredHeader } = checkpoint.originalBytes;
  const original = createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6(options);
  try {
    original.prepareWithOriginalPaymentCheckpoint({
      pair: { challenge: fixture.input.challenge, paymentSignatureHeader }, serializedCheckpoint, expectedPins: pins,
    });
  } finally {
    original.close();
  }
  const before = snapshot();
  assert.deepEqual(readZenonFundingPayerFundingSnapshotV6(options), {
    status: 'PREPARED', revision: 1, ambiguityLatched: false,
    challengeHeader: paymentRequiredHeader, paymentHeader: paymentSignatureHeader,
    serializedCheckpoint, serviceRecordsAbsent: true,
  });
  assert.deepEqual(snapshot(), before);
  assert.throws(() => readZenonFundingPayerOriginalServiceHistoryV6(options),
    { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT' });
  assert.deepEqual(snapshot(), before);
  const history = openServiceCreditCustodiedSqliteHistoryV6({
    databasePath, allowedRoot, fundingResourceUrl: resourceUrl, custodyPolicy,
    selectedGrantId: 'fixture-grant', deadlineMs: 1000, requestImpl: () => assert.fail('inspection entered a transport'),
  });
  try {
    assert.equal(history.submitOriginal, undefined);
    assert.deepEqual(history.readOriginalPaymentCheckpoint(pins), checkpoint);
  } finally {
    await history.close();
  }
  assert.equal(history.snapshot().resource.storeCloseOutcome, 'RETURNED');
  assert.deepEqual(snapshot(), before);

  const inspection = openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6ReadOnly(options);
  try {
    assert.deepEqual(inspection.getOriginalPaymentCheckpoint(pins), checkpoint);
    assert.throws(() => inspection.recoverAfterRestart(), { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_READ_ONLY' });
    assert.throws(() => openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6(options),
      { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_OWNER_BUSY' });
  } finally {
    inspection.close();
  }
  assert.deepEqual(snapshot(), before);
}
