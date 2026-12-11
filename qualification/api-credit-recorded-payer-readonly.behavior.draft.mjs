// Pending native qualification. Uses one new synthetic database in managed scratch.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { captureOriginalPaymentCheckpoint, encodeOriginalPaymentCheckpoint } from '../src/service-credit-pilot-original-payment-checkpoint.js';

async function checkReadOnlyPayerInspection() {
  const root = process.env.SPV_TASK_SCRATCH;
  assert.ok(typeof root === 'string' && isAbsolute(root) && realpathSync(root) === root);
  const directory = lstatSync(root);
  assert.ok(directory.isDirectory() && directory.uid === process.getuid() && (directory.mode & 0o777) === 0o700);
  const databasePath = join(root, 'recorded-payer-readonly.sqlite');
  assert.throws(() => lstatSync(databasePath), { code: 'ENOENT' });
  const { createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6,
    openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6,
    openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6ReadOnly,
    readZenonFundingPayerFundingSnapshotV6, readZenonFundingPayerOriginalServiceHistoryV6 } =
    await import('../src/service-credit-zenon-funding-post-v1-payer-recovery-sqlite-store.js');
  const { openServiceCreditCustodiedSqliteHistoryV6 } =
    await import('../src/service-credit-custodied-sqlite-http-client.js');
  const resourceUrl = 'https://synthetic-recorded-payer.invalid/funding';
  const custodyPolicy = { policyVersion: 1, maxRequests: 4,
    serviceResourceUrl: 'https://synthetic-recorded-payer.invalid/service-credit/v1/execute' };
  const paymentHash = 'a'.repeat(64);
  const accepted = { scheme: 'exact', network: 'zenon:testnet', asset: 'synthetic-asset', amount: '1',
    payTo: 'synthetic-payee', maxTimeoutSeconds: 30,
    extra: { poc: true, settlement: 'account-block', paymentFlow: 'upfront', minimumMomentumConfirmations: 2,
      zenonChain: { version: 1, chainIdentifier: '42', genesisMomentumHash: '1'.repeat(64) } } };
  const paymentRequired = { x402Version: 2, resource: { url: resourceUrl }, accepts: [accepted] };
  const b64 = data => Buffer.from(JSON.stringify(data)).toString('base64');
  const paymentRequiredHeader = b64(paymentRequired);
  const paymentSignatureHeader = b64({ x402Version: 2, resource: { url: resourceUrl }, accepted,
    payload: { transaction: { hash: paymentHash }, intentDigest: '2'.repeat(64) } });
  const { checkpoint, pins } = captureOriginalPaymentCheckpoint({
    binding: { requestId: 'funding-original', paymentHash, origin: new URL(resourceUrl).origin, contextId: 'fixture-context' },
    originalBytes: { requestBody: '', paymentRequirements: paymentRequiredHeader, paymentPayload: paymentSignatureHeader,
      context: b64({ declared: true }) },
  });
  const serializedCheckpoint = encodeOriginalPaymentCheckpoint(checkpoint);

  const options = { databasePath, allowedRoot: root, resourceUrl, custodyPolicy };
  const original = createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6(options);
  try {
    original.prepareWithOriginalPaymentCheckpoint({
      pair: { challenge: { status: 'PAYMENT_REQUIRED', resourceUrl, paymentRequiredHeader, paymentRequired }, paymentSignatureHeader },
      serializedCheckpoint, expectedPins: pins,
    });
  } finally {
    original.close();
  }
  function databaseDigest() {
    const stat = lstatSync(databasePath);
    assert.ok(stat.isFile() && stat.nlink === 1 && stat.uid === process.getuid() && stat.size <= 1024 * 1024);
    return createHash('sha256').update(readFileSync(databasePath)).digest('hex');
  }
  const before = databaseDigest();
  assert.deepEqual(readZenonFundingPayerFundingSnapshotV6(options), {
    status: 'PREPARED', revision: 1, ambiguityLatched: false,
    challengeHeader: paymentRequiredHeader, paymentHeader: paymentSignatureHeader,
    serializedCheckpoint, serviceRecordsAbsent: true,
  });
  assert.equal(databaseDigest(), before);
  assert.throws(() => readZenonFundingPayerOriginalServiceHistoryV6(options),
    { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT' });
  assert.equal(databaseDigest(), before);
  const history = openServiceCreditCustodiedSqliteHistoryV6({
    databasePath, allowedRoot: root, fundingResourceUrl: resourceUrl, custodyPolicy,
    selectedGrantId: 'fixture-grant', deadlineMs: 1000, requestImpl: () => assert.fail('inspection entered a transport'),
  });
  try {
    assert.equal(history.submitOriginal, undefined);
    assert.deepEqual(history.readOriginalPaymentCheckpoint(pins), checkpoint);
  } finally {
    await history.close();
  }
  assert.equal(history.snapshot().resource.storeCloseOutcome, 'RETURNED');
  assert.equal(databaseDigest(), before);

  const inspection = openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6ReadOnly(options);
  try {
    assert.deepEqual(inspection.getOriginalPaymentCheckpoint(pins), checkpoint);
    assert.throws(() => inspection.recoverAfterRestart(), { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_READ_ONLY' });
    assert.throws(() => openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6(options),
      { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_OWNER_BUSY' });
  } finally {
    inspection.close();
  }
  assert.equal(databaseDigest(), before);
}

await checkReadOnlyPayerInspection();
