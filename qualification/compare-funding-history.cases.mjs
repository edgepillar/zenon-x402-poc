import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { decodeB64Json, encodeB64Json } from '../src/x402-wire.js';
import { captureFundingPostCheckpointData } from '../src/x402-original-payment-checkpoint-client.js';
import { computeZenonUnsignedUserSendHash } from '../src/zenon/transaction-planner.js';
import { captureOriginalPaymentCheckpoint, encodeOriginalPaymentCheckpoint } from '../src/service-credit-pilot-original-payment-checkpoint.js';
import { captureApiCreditOriginalGrantPayment } from '../src/api-credit-original-grant-query-profile.js';
import { captureApiCreditPurchasedGrantRecoverySelection } from '../src/api-credit-purchased-grant-recovery.js';
import { compareApiCreditFundingHistory as compare } from '../src/api-credit-compare-funding-history.js';
import { canonicalJson } from '../src/canonical.js';
import { decodeApiCreditFundingInspectionProfile, consumeApiCreditFundingInspectionProfile,
  releaseApiCreditFundingInspectionProfile } from '../src/api-credit-funding-inspection-profile.js';
import { runApiCreditFundingSnapshotInspection } from '../src/api-credit-funding-inspection-owner.js';
import { captureServiceCreditOriginalFundingGrantQuery } from '../src/service-credit-original-funding-grant.js';
import { freeze, purchasedGrantRecoveryData, purchasedGrantRecoveryFixture } from './purchased-grant-recovery.fixture.mjs';

const F = Object.freeze;

export function payerReceipt(originalPayment, status, payer) {
  const token = decodeApiCreditFundingInspectionProfile(canonicalJson({
    fundingInspectionVersion: 1, originalPayment,
    payerOptions: payer?.options ?? {
      databasePath: '/synthetic/funding/payer.sqlite', allowedRoot: '/synthetic/funding',
      custodyPolicy: { policyVersion: 1, maxRequests: 128,
        serviceResourceUrl: new URL(originalPayment.resourceUrl).origin + '/service-credit/v1/execute' },
    },
  }));
  try {
    const profile = consumeApiCreditFundingInspectionProfile(token);
    const present = status !== 'ABSENT';
    return runApiCreditFundingSnapshotInspection(F({
      profile, requireOpening: F(() => {}),
      readSnapshot: payer?.readSnapshot ?? F(() => F({
        status, revision: present ? 3 : null, ambiguityLatched: status === 'OUTCOME_UNKNOWN',
        challengeHeader: present ? profile.challengeHeader : null, paymentHeader: present ? profile.paymentHeader : null,
        serializedCheckpoint: present ? profile.serializedCheckpoint : null, serviceRecordsAbsent: true,
      })),
    }));
  } finally {
    releaseApiCreditFundingInspectionProfile(token);
  }
}

export async function fundingComparisonFrames(status = 'OUTCOME_UNKNOWN', options = {}) {
  const fixture = purchasedGrantRecoveryFixture(options);
  const profile = fixture.d.envelope;
  const payer = payerReceipt(profile.originalPayment, status, options.payer);
  const grant = await fixture.run();
  assert.equal(fixture.s.queries, 1);
  assert.equal(fixture.s.writes, 0);
  return [profile, payer, grant].map(canonicalJson).join('\n') + '\n';
}

function powerless(result) {
  assert.equal(result.deliveryLiability, 'NOT_QUERIED');
  assert.equal(result.fundingAcknowledgement, 'NOT_ESTABLISHED');
  assert.equal(result.serviceDelivery, 'NOT_ESTABLISHED');
  assert.equal(result.reconciliationRequired, true);
  assert.equal(result.spendingReservation, 'UNCHANGED');
  assert.equal(result.authority, 'NONE');
  for (const flag of ['mayStartPayment', 'maySignPayment', 'maySubmitFunding', 'mayDispatchService',
    'mayActivateGrant', 'mayStartCompensation']) assert.equal(result[flag], false);
}

// These are independent memory checkpoints. Recompute the outer byte pins
// so a mismatched block cannot be refused just because its header changed.
export function editedPayment(source, edit, rehash = false) {
  const { binding, originalBytes } = JSON.parse(source.serializedCheckpoint);
  const payment = decodeB64Json(originalBytes.paymentPayload);
  const block = payment.payload.transaction;
  edit(block, payment.payload);
  if (rehash) {
    block.hash = computeZenonUnsignedUserSendHash({ ...block, signature: '' });
    assert.notEqual(block.hash, binding.paymentHash);
    binding.paymentHash = block.hash;
  }
  originalBytes.paymentPayload = encodeB64Json(payment);
  const { checkpoint, pins } = captureOriginalPaymentCheckpoint({ binding, originalBytes });
  return F({ resourceUrl: source.resourceUrl, serializedCheckpoint: encodeOriginalPaymentCheckpoint(checkpoint),
    expectedPins: pins });
}

function originalPaymentCases(pass) {
  const { envelope, profile } = purchasedGrantRecoveryData();
  const original = freeze(envelope.originalPayment);
  const captured = captureFundingPostCheckpointData(original);
  assert.equal(JSON.stringify(captured), '{}');
  assert.deepEqual({ ...captured }, {});
  assert.equal(encodeOriginalPaymentCheckpoint(captured.checkpoint), original.serializedCheckpoint);
  assert.equal(encodeB64Json(captured.required), captured.checkpoint.originalBytes.paymentRequirements);
  assert.deepEqual(captured.payload, decodeB64Json(captured.checkpoint.originalBytes.paymentPayload).payload);
  assert.ok(Object.isFrozen(captured.required.accepts[0]) && Object.isFrozen(captured.payload.transaction));
  assert.throws(() => captureFundingPostCheckpointData({ ...original, resourceUrl: original.resourceUrl + '/other' }), TypeError);
  assert.throws(() => captureFundingPostCheckpointData({ ...original, readOriginalPaymentCheckpoint: () => {} }), TypeError);
  pass('funding preflight preserves exact private headers without a reader or enumerable fields');

  const purchase = input => captureApiCreditPurchasedGrantRecoverySelection(envelope.purchaseExpectationJson, input);
  const ready = input => captureApiCreditOriginalGrantPayment(input, profile.originalFunding);
  const { checkpointDigest } = ready(original);
  assert.equal(purchase(original).checkpointDigest, checkpointDigest);
  assert.equal(payerReceipt(original, 'OUTCOME_UNKNOWN').serializedCheckpoint, original.serializedCheckpoint);
  let reads = 0;
  function refuseBeforeRead(input) {
    assert.throws(() => payerReceipt(input, 'OUTCOME_UNKNOWN', { readSnapshot: F(() => { reads++; }) }), TypeError);
    assert.equal(reads, 0);
    assert.throws(() => purchase(input), TypeError);
    assert.throws(() => ready(input), TypeError);
  }

  const stale = editedPayment(original, tx => { tx.momentumAcknowledged.height++; });
  assert.equal(stale.expectedPins.binding.paymentHash, original.expectedPins.binding.paymentHash);
  assert.notEqual(stale.expectedPins.digests.paymentPayload, original.expectedPins.digests.paymentPayload);
  refuseBeforeRead(stale);
  pass('payer and grant recovery both check the retained transaction hash before reading history');

  for (const edit of [
    tx => { tx.amount += '0'; }, tx => { tx.toAddress = tx.address; }, tx => { tx.chainIdentifier++; },
    tx => { tx.tokenStandard = 'zts1qsrxxxxxxxxxxxxxmrhjll'; },
    tx => { tx.data = Buffer.alloc(32).toString('base64'); },
  ]) refuseBeforeRead(editedPayment(original, edit, true));
  refuseBeforeRead(editedPayment(original, (_, payload) => { payload.intentDigest = '0'.repeat(64); }));
  pass('a matching block hash cannot substitute different funding terms or payment intent');

  for (const edit of [
    tx => { delete tx.signature; }, tx => { tx.signature = ''; },
    tx => { tx.signature = 'A'.repeat(88); }, tx => { tx.publicKey = ''; },
  ]) refuseBeforeRead(editedPayment(original, edit));
  const other = editedPayment(original, tx => { tx.address = tx.toAddress; }, true);
  assert.throws(() => purchase(other), TypeError);
  assert.equal(purchase(original).checkpointDigest, checkpointDigest);
  pass('recovery requires the recorded signed block shape and the purchased holder');
}

export async function compareFundingHistoryCases() {
  const cases = [];
  const pass = id => cases.push({ id, status: 'PASS' });
  originalPaymentCases(pass);
  const frames = await fundingComparisonFrames();
  const result = compare(frames);
  powerless(result);
  assert.equal(result.localStatus, 'OUTCOME_UNKNOWN');
  assert.equal(result.ambiguityLatched, true);
  assert.equal(result.payerCheckpoint, 'MATCHED');
  assert.equal(result.grantHistory, 'RECORDED');
  assert.equal(result.recordedGrant.storedLifecycle, 'ACTIVE');
  assert.deepEqual(compare(frames), result);
  assert.doesNotMatch(canonicalJson(result), /\/synthetic|https:|[0-9a-f]{64}|paymentHash|grantId|serializedCheckpoint/);
  pass('unknown funding stays unresolved with an active grant');

  for (const lifecycle of ['EXPIRED', 'REVOKED']) {
    const past = compare(await fundingComparisonFrames('ATTEMPT_FENCED', { lifecycle }));
    powerless(past);
    assert.equal(past.localStatus, 'ATTEMPT_FENCED');
    assert.deepEqual(past.recordedGrant, { storedLifecycle: lifecycle, expiresAt: result.recordedGrant.expiresAt,
      totalUnits: 100, consumedUnits: 7, heldUnits: 2, availableUnits: 91 });
    pass('fenced funding retains ' + lifecycle + ' balances');
  }
  const absent = compare(await fundingComparisonFrames('ABSENT'));
  powerless(absent);
  assert.equal(absent.payerCheckpoint, 'ABSENT');
  assert.equal(absent.revision, null);
  assert.equal(absent.grantHistory, 'RECORDED');
  pass('a recorded grant does not replace a missing payer checkpoint');

  const missing = compare(await fundingComparisonFrames('BOUND', { absent: true }));
  powerless(missing);
  assert.equal(missing.localStatus, 'BOUND');
  assert.equal(missing.grantHistory, 'NOT_RECORDED');
  assert.equal(missing.recordedGrant, null);
  pass('bound funding does not manufacture a missing grant');

  function refuses(text) {
    assert.throws(() => compare(text), { name: 'TypeError', message: 'FUNDING_HISTORY_COMPARISON_UNAVAILABLE' });
  }
  function mismatch(change) {
    const values = frames.split('\n').slice(0, 3).map(line => JSON.parse(line));
    change(...values);
    refuses(values.map(canonicalJson).join('\n') + '\n');
  }
  // Each change still describes a valid spending file. It cannot describe
  // this purchase, even when both observations agree with the original.
  const conflicts = [
    { network: 'zenon:other' }, { asset: 'other.asset' }, { recipients: ['other.payee'] },
    { maxPayment: '4' },
  ];
  for (const change of conflicts) {
    mismatch(profile => Object.assign(profile.spendingFile.storageProfile.policy, change));
  }
  pass('a purchased history comparison requires matching spending terms and payment limit');

  for (const change of conflicts) {
    const fixture = purchasedGrantRecoveryFixture();
    const file = fixture.d.envelope.spendingFile;
    Object.assign(file.storageProfile.policy, change);
    // The owner also accepts a consumed selection. Replacing only its file
    // configuration must fail before any callback, including the first guard.
    const profile = F({ ...fixture.profile, fileConfiguration: freeze(file) });
    assert.throws(() => fixture.resolve(profile), TypeError);
    assert.deepEqual([fixture.s.guardCalls, fixture.s.opens, fixture.s.reads, fixture.s.queryOpens], [0, 0, 0, 0]);
  }
  pass('a substituted spending file is refused before the first recovery callback');

  const wider = purchasedGrantRecoveryData();
  Object.assign(wider.envelope.spendingFile.storageProfile.policy,
    { maxPayment: '10', maxDaily: '10', maxTotal: '10' });
  const widerFrames = await fundingComparisonFrames('OUTCOME_UNKNOWN', { data: wider });
  assert.deepEqual(compare(widerFrames), result);
  pass('the original amount may equal or fall below the spending cap');

  mismatch((_, payer) => { payer.serializedCheckpoint += ' '; });
  mismatch((_, payer) => { payer.paymentHash = 'a'.repeat(64); });
  mismatch((_, payer) => { payer.fundingResourceUrl += '/other'; });
  mismatch((_, payer, grant) => { grant.checkpointDigest = 'a'.repeat(64); });
  pass('both observations require the retained payment bytes and route');

  function changeAmount(grant) {
    const { originalFunding } = grant.history;
    originalFunding.amount = '987654';
    grant.queryDigest = captureServiceCreditOriginalFundingGrantQuery({
      queryVersion: 1, requestId: grant.requestId, originalFunding,
    }).request.canonicalBodyDigest;
  }
  mismatch((_, payer, grant) => changeAmount(grant));
  mismatch(profile => { profile.expectedOriginal.requestId += '.other'; });
  pass('an internally consistent foreign funding query cannot replace the selected one');

  mismatch((profile, payer, grant) => {
    changeAmount(grant);
    profile.expectedOriginal.queryDigest = grant.queryDigest;
  });
  pass('matching query digests cannot override the checkpoint amount');

  mismatch((profile, payer, grant) => {
    const { originalFunding, record } = grant.history;
    originalFunding.offerVersion++;
    record.offerVersion = originalFunding.offerVersion;
    grant.queryDigest = captureServiceCreditOriginalFundingGrantQuery({
      queryVersion: 1, requestId: grant.requestId, originalFunding,
    }).request.canonicalBodyDigest;
    profile.expectedOriginal.queryDigest = grant.queryDigest;
  });
  pass('matching grant and query versions cannot replace the purchased offer');

  for (const key of ['grantId', 'activationId']) {
    const change = record => { record[key] = record[key].replace(/.$/, last => last === '0' ? '1' : '0'); };
    mismatch((_, payer, grant) => change(grant.history.record));
    for (const lifecycle of ['ACTIVE', 'EXPIRED', 'REVOKED']) {
      const fixture = purchasedGrantRecoveryFixture({ lifecycle, grant: change });
      await assert.rejects(fixture.run());
      assert.equal(fixture.s.queryClosed, true);
      assert.equal(fixture.s.output.history.record.storedLifecycle, lifecycle);
      assert.deepEqual([fixture.s.queries, fixture.s.queryCloses, fixture.s.writes], [1, 1, 0]);
    }
  }
  pass('purchased recovery and offline comparison reject inconsistent grant and activation IDs');

  mismatch((_, payer, grant) => { grant.history.record.expiresAt++; });
  mismatch((_, payer, grant) => { grant.history.record.totalUnits++; grant.history.record.availableUnits++; });
  mismatch((_, payer, grant) => { grant.history.record.heldUnits++; });
  pass('grant units and expiry must match the purchase and balance');

  mismatch((_, payer) => { payer.storeCloseObserved = false; });
  mismatch((_, payer, grant) => { grant.transportCloseObserved = false; });
  mismatch((_, payer, grant) => { grant.mayStartPayment = true; });
  mismatch((_, payer) => { payer.maySubmitFunding = true; });
  pass('a missing close or added authority withholds the comparison');

  mismatch(profile => { delete profile.purchaseExpectationJson; delete profile.originalPayment; profile.originalGrantQueryVersion = 2; });
  refuses(frames.replace('"revision":3', '"revision":2,"revision":3'));
  refuses(frames.slice(0, -1));
  refuses(frames + '{}\n');
  refuses(' '.repeat(106497) + frames);
  pass('comparison requires the purchased profile and exactly three bounded canonical frames');
  return cases;
}
