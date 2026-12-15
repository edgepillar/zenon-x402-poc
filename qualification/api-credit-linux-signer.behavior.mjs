// Real pure V3 selector, signer owner and budget verifier over declared memory.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { canonicalJson } from '../src/canonical.js';
import { decodeApiCreditSignerInspectionProfile } from '../src/api-credit-signer-inspection-profile.js';
import { prepareApiCreditBuyerRecoveryInputs } from '../src/api-credit-prepare-buyer-recovery.js';
import { decodeApiCreditOriginalGrantQueryProfile, consumeApiCreditOriginalGrantQueryProfile } from '../src/api-credit-original-grant-query-profile.js';
import { resolveApiCreditStoredGrantQueryOwner } from '../src/api-credit-stored-grant-query-owner.js';
import { createOriginalFundingSpendingReservations } from '../src/original-funding-spending-reservations.js';
import { createApiCreditFundingGrantRecoveryRecord } from '../src/api-credit-funding-grant-recovery-record.js';
import { restoreOriginalPaymentCheckpoint } from '../src/service-credit-pilot-original-payment-checkpoint.js';
import { decodeB64Json, MAX_X402_HEADER_ENCODED_BYTES } from '../src/x402-wire.js';
import { captureOriginalFundingSignerPreparation, captureOriginalFundingSignerPreSignContext,
  createOriginalFundingSignerContextIntent, completeOriginalFundingSignerContextRecord } from '../src/original-funding-signer-context-custody.js';
import { closeApiCreditOperatorDataFixtures } from './api-credit-operator.behavior.mjs';
import { createApiCreditLinuxBudgetDataFixture } from './api-credit-linux-budget.behavior.mjs';
import { apiCreditBudgetProbeOptions, captureApiCreditBudgetAcceptanceSelection, verifyApiCreditAcceptanceSpending } from './api-credit-linux-budget-contract.mjs';
import { captureApiCreditSignerAcceptanceSelection as select, captureApiCreditSignerProbeEnvelope as envelope,
  readApiCreditAcceptanceSignerSpending as read, apiCreditSignerAcceptanceLedgerOptions as ledgerOptions } from './api-credit-linux-signer-contract.mjs';

const F = Object.freeze, checks = [], copy = value => JSON.parse(JSON.stringify(value));
function check(id, run) { checks.push(F({ id, run })); }
async function fixture(options = {}) {
  const b = await createApiCreditLinuxBudgetDataFixture(), file = apiCreditBudgetProbeOptions(b.token).spending;
  const fundingResourceUrl = b.profile.configuration.storeOptions.resourceUrl;
  const commands = b.input.commands.trimEnd().split('\n').map(JSON.parse), retained = commands[3].input.originalPayment;
  const packet = { transactionHash: commands[1].input.expectedPins.binding.paymentHash, serializedCheckpoint: retained.serializedCheckpoint,
    expectedPins: commands[1].input.expectedPins };
  const checkpoint = restoreOriginalPaymentCheckpoint(packet.serializedCheckpoint, packet.expectedPins);
  const payload = decodeB64Json(checkpoint.originalBytes.paymentPayload, { maxDecodedBytes: 4096, maxEncodedBytes: MAX_X402_HEADER_ENCODED_BYTES });
  const signed = payload.payload.transaction, unsigned = { ...signed, signature: '' };
  const row = JSON.parse(b.reserved).reservations[0], input = JSON.parse(b.input.commands.split('\n')[0]).input;
  const prepared = captureOriginalFundingSignerPreparation(input, fundingResourceUrl); assert.equal(prepared.originalDigest, row.originalDigest);
  const subject = { subjectVersion: 1 };
  for (const k of ['version', 'chainIdentifier', 'blockType', 'previousHash', 'height', 'momentumAcknowledged', 'address', 'toAddress', 'amount', 'tokenStandard', 'fromBlockHash', 'data']) subject[k] = unsigned[k];
  const plan = { observedUserSendPlanVersion: 1, subject, quote: { declaredQuoteVersion: 1, label: 'same-original-memory-data' } };
  const context = captureOriginalFundingSignerPreSignContext(prepared, { originalUnsignedBlock: unsigned, originalPlan: plan,
    preSignCheckpointJson: canonicalJson({ accountBlock: unsigned, checkpointVersion: 1, phase: 'UNSIGNED', quote: plan.quote }) });
  const intent = createOriginalFundingSignerContextIntent(row, unsigned, context);
  const signedRecord = completeOriginalFundingSignerContextRecord(intent, signed, row);
  const grantQueryProfile = commands[1].input.originalGrantQueryProfile;
  const grantRecord = createApiCreditFundingGrantRecoveryRecord(row, signedRecord, grantQueryProfile);
  const profile = { signerInspectionVersion: 3, spendingStoreProfile: 'GRANT_RECOVERY_V1', spendingFile: file,
    expectedOriginal: { paymentId: row.paymentId, originalDigest: row.originalDigest, fundingResourceUrl },
    uncertaintyAgeLimits: { version: 1, maximumUnresolvedAgeDays: 1 } };
  const selectionInput = { ...b.input, signerProfile: canonicalJson(profile) };
  const r = { b, packet, row, unsigned, context, intent, signedRecord, grantRecord, grantQueryProfile, profile, input: selectionInput, token: select(selectionInput), raw: b.raw,
    revoked: false, closed: false, expired: false, trace: [],
    calls: { open: 0, legacy: 0, load: 0, current: 0, signer: 0, grantQuery: 0, revoke: 0, close: 0, day: 0 } };
  const owner = F({ backend: F({ load(account) { assert.equal(account, b.storage.policy.accountId);
    r.calls.load++; r.trace.push('load'); return options.load ? options.load(r) : r.raw; } }),
    signerCustody: F({ requirePreparationContext: true, readSignerRecord: F(id => { r.calls.signer++; r.trace.push('signer'); assert.equal(id, row.paymentId);
      return options.signer ? options.signer(r) : signedRecord; }) }),
    grantQueryCustody: F({ read: F(id => {
      r.calls.grantQuery++;
      r.trace.push('grant-query');
      assert.equal(id, row.paymentId);
      return options.grantQuery ? options.grantQuery(r) : grantRecord;
    }) }),
    assertCurrent: F(() => { r.calls.current++; r.trace.push('current'); if (options.current) return options.current(r); }),
    inspect: F(() => F({ spendingFileOwnerVersion: 1, lifecycle: r.closed ? 'CLOSED' : r.revoked ? 'REVOKED' : 'OPEN', held: false, busy: false,
      backendClosed: r.revoked, databaseOpen: !r.closed, physicalCloseEntered: r.closed, physicalCloseReturned: r.closed })),
    revoke: F(() => { r.calls.revoke++; r.trace.push('revoke'); r.revoked = true; if (options.revoke) return options.revoke(r); }),
    close: F(() => { r.calls.close++; r.trace.push('close'); assert.equal(r.revoked, true); if (options.close) return options.close(r); r.closed = true; }) });
  r.ports = F({ openers: F({ signerContext: F(() => { r.calls.legacy++; throw Error('unselected legacy schema'); }), grantRecovery: F(configuration => {
    r.calls.open++; r.trace.push('open'); assert.deepEqual(configuration, file); return options.open ? options.open(r, owner) : owner;
  }) }), requireOpening: F(() => { if (r.expired) throw Error('declared opening expiry'); }),
  readDay: F(() => { r.calls.day++; return (options.days ?? [12, 12])[Math.min(r.calls.day - 1, 1)]; }) });
  r.run = () => read(r.token, r.ports); return r;
}
async function refused(change) {
  const r = await fixture(), input = { ...r.input }, profile = copy(r.profile); change(profile, input);
  input.signerProfile = canonicalJson(profile); assert.throws(() => select(input), /API_CREDIT_LINUX_SIGNER_ACCEPTANCE/); assert.equal(r.calls.open, 0);
}
check('linux-signer-one-current-owner-binds-the-same-budget-and-original-packet', async () => {
  const r = await fixture(), before = r.raw;
  const { expectedGrantQueryRecordSha256, expectedSignerHistoryDigest } = r.token.summary;
  assert.equal(expectedGrantQueryRecordSha256, createHash('sha256').update(r.grantRecord).digest('hex'));
  assert.equal(expectedSignerHistoryDigest, createHash('sha256').update(canonicalJson({
    ...r.profile.expectedOriginal, ...r.packet, grantQueryRecordSha256: expectedGrantQueryRecordSha256,
  })).digest('hex'));
  assert.equal(r.calls.open, 0);
  const v = r.run(); assert.equal(v.signer.status, 'SIGNED_HISTORY_OBSERVATION_MATCHED');
  assert.equal(v.spending.totalExposure, r.row.amount); assert.equal(v.spending.spent, 1); assert.equal(v.spending.unresolved, 0);
  assert.equal(v.spending.selectionDigest, r.token.summary.selectionDigest); assert.equal(v.spending.budgetSelectionDigest, r.b.token.summary.selectionDigest);
  assert.equal(v.signer.grantQueryRecordSha256, expectedGrantQueryRecordSha256);
  assert.equal(v.signer.historyDigest, expectedSignerHistoryDigest);
  assert.equal(v.signer.sharedExistingFileOwner, true); assert.equal(v.signer.storeCloseReturned, true); assert.equal(r.closed, true); assert.equal(r.raw, before);
  assert.deepEqual(r.calls, { open: 1, legacy: 0, load: 2, current: 4, signer: 1, grantQuery: 1, revoke: 1, close: 1, day: 2 });
});
check('linux-signer-selection-adds-only-one-explicit-profile-with-no-extra-process-or-connection', async () => {
  const r = await fixture(), s = r.token.summary; assert.equal(s.version, 4); assert.equal(Object.keys(s.inputPins).length, 7);
  assert.equal(s.commandFrames, 106); assert.equal(s.distinctRequests, 100); assert.equal(s.ledgerProbeProcesses, 2);
  assert.equal(s.additionalProbeProcesses, 0); assert.equal(s.additionalDatabaseConnections, 0); assert.equal(s.signerReadsPerProbe, 1); assert.equal(s.grantQueryReadsPerProbe, 1);
  assert.equal(s.signerHistoryAcceptance, 'NOT_EXECUTED'); assert.equal(s.signerResponseLoss, 'NOT_ESTABLISHED');
});
check('linux-signer-legacy-schema-or-absent-age-selection-cannot-silently-open-current-data', async () => {
  await refused(p => { p.signerInspectionVersion = 2; delete p.spendingStoreProfile; });
  await refused(p => { delete p.uncertaintyAgeLimits; }); await refused(p => { p.spendingStoreProfile = 'AUTO'; });
});
check('linux-signer-different-payment-digest-or-funding-url-is-rejected-before-open', async () => {
  for (const [key, value] of [['paymentId', 'foreign.original'], ['originalDigest', 'sha256:' + 'f'.repeat(64)], ['fundingResourceUrl', 'https://foreign.invalid/funding']]) {
    await refused(p => { p.expectedOriginal[key] = value; });
  }
});
check('linux-signer-owner-policy-path-device-and-reservation-must-match-the-budget-selection', async () => {
  for (const change of [p => { p.spendingFile.storageProfile.ownerToken.epoch++; }, p => { p.spendingFile.storageProfile.ownerToken.ownerId = 'foreign.owner'; },
    p => { p.spendingFile.storageProfile.policy.policyId = 'foreign.policy'; }, p => { p.spendingFile.storageProfile.databasePath = p.spendingFile.allowedRoot + '/other.sqlite'; },
    p => { p.spendingFile.filePolicy.expectedDevice = '999'; }, p => { p.spendingFile.filePolicy.reservedBytes = '1'; }]) await refused(change);
});
check('linux-signer-explicit-age-policy-is-pinned-without-changing-the-original-payment', async () => {
  const r = await fixture(), profile = copy(r.profile); profile.uncertaintyAgeLimits.maximumUnresolvedAgeDays++;
  const other = select({ ...r.input, signerProfile: canonicalJson(profile) }); assert.notEqual(other.summary.selectionDigest, r.token.summary.selectionDigest);
  assert.equal(other.summary.inputPins.commands.sha256, r.token.summary.inputPins.commands.sha256);
});
check('linux-signer-current-budget-and-provider-file-selections-remain-separate', async () => {
  const r = await fixture(); assert.equal(ledgerOptions(r.token).databasePath, JSON.parse(r.input.recoveryProfile).backendOptions.databasePath);
  assert.notEqual(ledgerOptions(r.token).databasePath, r.profile.spendingFile.storageProfile.databasePath);
});
check('linux-signer-selection-refuses-extra-properties-accessors-and-proxies-without-entry', async () => {
  const r = await fixture(); let entered = 0; const input = { ...r.input };
  Object.defineProperty(input, 'signerProfile', { enumerable: true, get() { entered++; return r.input.signerProfile; } });
  assert.throws(() => select(input)); assert.throws(() => select({ ...r.input, key: 'not accepted' }));
  assert.throws(() => select(new Proxy({}, { ownKeys() { entered++; return []; } }))); assert.equal(entered, 0); assert.equal(r.calls.open, 0);
});
check('linux-signer-internal-envelope-bounds-the-parent-selected-opening-allowance', async () => {
  const r = await fixture(); for (const ms of [1, 120000]) { const v = envelope({ version: 1, maximumOpenMs: ms, selection: r.input }); assert.equal(v.maximumOpenMs, ms); assert.equal(v.selection.summary.version, 4); }
  for (const ms of [0, -0, -1, 120001, 1.5, '1000']) assert.throws(() => envelope({ version: 1, maximumOpenMs: ms, selection: r.input }));
  assert.throws(() => envelope({ ...r.input })); assert.throws(() => envelope({ version: 1, maximumOpenMs: 1, selection: r.input, extra: true }));
});
check('linux-signer-same-owned-read-uses-the-actual-four-guard-close-protocol', async () => {
  const r = await fixture(); r.run(); assert.deepEqual(r.trace, ['open', 'current', 'load', 'current', 'signer', 'grant-query', 'current', 'load', 'current', 'revoke', 'close']);
});
function changedGrantQuery(r) {
  const query = JSON.parse(r.grantQueryProfile);
  query.transport.caBase64 = Buffer.from('different declared CA', 'ascii').toString('base64');
  return createApiCreditFundingGrantRecoveryRecord(r.row, r.signedRecord, canonicalJson(query));
}
check('linux-signer-requires-the-original-grant-query-even-for-the-same-signed-payment', async () => {
  for (const grantQuery of [changedGrantQuery, () => null]) {
    const r = await fixture({ grantQuery });
    assert.throws(r.run, error => error.stage === 'GRANT_QUERY_ORIGINAL');
    assert.deepEqual([r.calls.open, r.calls.grantQuery, r.calls.revoke, r.calls.close], [1, 1, 1, 1]);
  }
});
check('linux-signer-opaque-grant-query-receipt-retains-the-same-owner-without-close-or-retry', async () => {
  let entered = 0;
  const r = await fixture({ grantQuery() { return { get then() { entered++; throw Error(); } }; } });
  assert.throws(r.run);
  assert.equal(entered, 0);
  assert.throws(r.run);
  assert.deepEqual([r.calls.open, r.calls.grantQuery, r.calls.revoke, r.calls.close], [1, 1, 1, 0]);
});
check('linux-signer-expiry-after-the-signer-read-refuses-the-grant-query-read', async () => {
  const r = await fixture({ signer(r) { r.expired = true; return r.signedRecord; } });
  assert.throws(r.run);
  assert.throws(r.run);
  assert.deepEqual([r.calls.open, r.calls.signer, r.calls.grantQuery, r.calls.revoke, r.calls.close], [1, 1, 0, 1, 0]);
});
check('linux-signer-historical-observation-is-stable-across-different-current-days', async () => {
  const a = await fixture({ days: [12, 12] }), b = await fixture({ days: [13, 13] });
  assert.deepEqual(a.run(), b.run()); assert.equal(a.calls.day + b.calls.day, 4);
  // Reserve on day 10 and spend on day 11. Only the recovered history
  // includes a third write, even when both reads see the same SPENT row.
  for (const recovered of [false, true]) {
    const r = await fixture({ days: [12, 13] });
    r.raw = r.b.reserved;
    const journal = createOriginalFundingSpendingReservations(r.b.storage.policy, F({
      load() { return r.raw; },
      compareAndSwap(account, expected, proposed) {
        assert.equal(account, r.b.storage.policy.accountId);
        assert.equal(expected, r.raw);
        return r.raw = proposed;
      },
    }));
    if (recovered) journal.observe(r.row.paymentId, r.row.originalDigest, 'UNKNOWN', 10);
    journal.observe(r.row.paymentId, r.row.originalDigest, 'SPENT', 11);
    journal.close();
    const history = verifyApiCreditAcceptanceSpending(r.b.token, r.raw, r.raw);
    assert.equal(history.revision, recovered ? 3 : 2);
    if (recovered) assert.throws(r.run, { stage: 'SPENDING_ORIGINAL' });
    else {
      const { spending } = r.run();
      assert.equal(spending.observationDay, 11);
      assert.equal(spending.dailyExposure, r.row.amount);
    }
    assert.deepEqual([r.calls.open, r.calls.load, r.calls.revoke, r.calls.close], [1, 2, 1, 1]);
  }
  const later = await fixture();
  later.raw = JSON.stringify({ ...JSON.parse(later.raw), lastDay: 11 });
  assert.throws(() => verifyApiCreditAcceptanceSpending(later.b.token, later.raw, later.raw), { stage: 'SPENDING_HISTORY' });
  assert.throws(later.run, { stage: 'SIGNER_READ' });
  assert.deepEqual([later.calls.load, later.calls.signer, later.calls.grantQuery, later.calls.revoke, later.calls.close],
    [1, 0, 0, 1, 1]);
});
check('linux-signer-output-hashes-do-not-publish-private-originals-signatures-or-paths', async () => {
  const r = await fixture(), text = JSON.stringify(r.run());
  for (const marker of [r.row.paymentId, r.row.originalDigest, r.packet.transactionHash, r.packet.serializedCheckpoint, r.grantQueryProfile, r.grantRecord, '/synthetic/', 'ServiceCredit ']) assert.equal(text.includes(marker), false);
});
check('linux-signer-existing-ordinary-unfrozen-backend-reader-is-admitted', async () => {
  const r = await fixture(); assert.equal(r.run().spending.storeCloseReturned, true); assert.equal(r.calls.load, 2);
});
check('linux-signer-intent-only-or-missing-history-cannot-pass-a-clean-signed-scenario', async () => {
  for (const signer of [r => r.intent, () => null]) { const r = await fixture({ signer }); assert.throws(r.run); assert.equal(r.calls.open, 1); assert.equal(r.calls.close, 1); }
});
check('linux-signer-reserved-or-unknown-budget-is-preserved-without-a-clean-verdict', async () => {
  const r = await fixture(); r.raw = r.b.reserved; const before = r.raw; assert.throws(r.run); assert.equal(r.raw, before); assert.equal(r.calls.close, 1);
});
check('linux-signer-changed-journal-between-reads-withholds-the-observation', async () => {
  const r = await fixture({ load(r) { if (r.calls.load === 2) { const v = JSON.parse(r.raw); v.revision++; r.raw = JSON.stringify(v); } return r.raw; } });
  assert.throws(r.run); assert.equal(r.calls.close, 1); assert.equal(r.calls.signer, 1);
});
check('linux-signer-throwing-read-retains-unknown-without-a-physical-close', async () => {
  const r = await fixture({ load() { throw Error('declared read loss'); } }); assert.throws(r.run);
  assert.equal(r.calls.revoke, 1); assert.equal(r.calls.close, 0); assert.throws(r.run); assert.equal(r.calls.open, 1);
});
check('linux-signer-opaque-read-is-forwarded-without-entering-then-getters', async () => {
  let entered = 0; const r = await fixture({ load() { return { get then() { entered++; throw Error(); } }; } });
  assert.throws(r.run); assert.equal(entered, 0); assert.equal(r.calls.close, 0); assert.equal(r.calls.revoke, 1);
});
check('linux-signer-current-owner-fencing-is-not-normalized-by-the-read-tap', async () => {
  const r = await fixture({ current() { throw Error('declared stale owner'); } }); assert.throws(r.run);
  assert.equal(r.calls.load, 0); assert.equal(r.calls.signer, 0); assert.equal(r.calls.close, 0);
});
check('linux-signer-selected-opener-refusal-never-enters-a-schema-fallback', async () => {
  const r = await fixture({ open() { throw Error('declared existing-file refusal'); } }); assert.throws(r.run);
  assert.deepEqual([r.calls.open, r.calls.legacy, r.calls.signer, r.calls.revoke, r.calls.close], [1, 0, 0, 0, 0]);
});
check('linux-signer-opaque-owner-is-retained-by-the-actual-protocol-without-raw-close', async () => {
  const r = await fixture({ open() { return Promise.resolve(F({})); } }); assert.throws(r.run); await Promise.resolve();
  assert.equal(r.calls.close, 0); assert.equal(r.calls.revoke, 0); assert.equal(r.calls.legacy, 0);
});
check('linux-signer-unknown-revoke-or-close-cannot-publish-or-retry', async () => {
  const a = await fixture({ revoke() { return true; } }); assert.throws(a.run); assert.equal(a.calls.close, 0);
  const b = await fixture({ close() { throw Error('declared close loss'); } }); assert.throws(b.run); assert.throws(b.run); assert.equal(b.calls.close, 1);
});
check('linux-signer-expired-opening-and-clock-rollback-withhold-new-reads-or-results', async () => {
  const a = await fixture(); a.expired = true; assert.throws(a.run); assert.equal(a.calls.open, 0);
  const b = await fixture({ days: [9, 9] }); assert.throws(b.run); assert.equal(b.calls.close, 1); assert.equal(b.calls.signer, 0);
});
check('linux-signer-copied-tokens-and-proxy-ports-cannot-acquire-an-owner', async () => {
  const r = await fixture(); let entered = 0; assert.throws(() => read(F({ ...r.token }), r.ports));
  assert.throws(() => read(r.token, new Proxy({}, { ownKeys() { entered++; return []; } })));
  assert.equal(entered, 0); assert.equal(r.calls.open, 0);
});
check('linux-signer-a-completed-phase-cannot-be-reentered-with-another-file', async () => {
  const r = await fixture(); r.run(); assert.throws(() => read(r.token, r.ports)); assert.equal(r.calls.open, 1); assert.equal(r.calls.close, 1);
});
check('linux-signer-normal-history-does-not-become-a-signer-loss-or-release-proof', async () => {
  const r = await fixture(), v = r.run(); assert.equal(v.signer.authority, 'NONE');
  for (const k of ['mayStartPayment', 'maySignPayment', 'mayDispatchFunding', 'mayDispatchService', 'automaticRetry']) assert.equal(v.signer[k], false);
  assert.equal(v.signer.signatureValidation, 'NOT_PERFORMED'); assert.equal(v.signer.physicalRelease, 'NOT_ESTABLISHED');
  assert.equal(v.signer.signerResponseLoss, 'NOT_ESTABLISHED'); assert.equal(v.spending.G1Acceptance, 'NOT_ESTABLISHED'); assert.equal(v.spending.G2Acceptance, 'NOT_ESTABLISHED');
});

function spendingRows(history) {
  return {
    creation: history.b.profile.spendingFile, existing: history.profile.spendingFile.storageProfile, raw: history.raw,
    paymentId: history.row.paymentId, signedRecord: history.signedRecord, grantRecord: history.grantRecord,
  };
}
check('linux-signer-stopped-history-refuses-changed-context-or-grant-at-the-same-budget-revision', async () => {
  const history = await fixture();
  const { spendingInspectionFixture, spendingStore } = await import('./original-funding-spending-inspection.fixture.mjs');
  // Only the retained quote label changes. The transaction and its public data stay the same.
  const otherContext = history.signedRecord.replaceAll('same-original-memory-data', 'next-original-memory-data');
  assert.notEqual(otherContext, history.signedRecord);
  for (const [field, replacement] of [['grantRecord', changedGrantQuery(history)], ['signedRecord', otherContext]]) {
    const rows = spendingRows(history);
    const f = spendingInspectionFixture(true, rows);
    f.port.queryOnly = 1;
    const open = () => spendingStore.openOriginalFundingSpendingInspectionSqliteStore(f.database, f.existing, 'GRANT_RECOVERY_V1');
    const reader = open();
    rows[field] = replacement;
    try {
      // The caller asks for a different table from the one that changed.
      const read = field === 'grantRecord' ? reader.readSignerRecord : reader.readGrantQuery;
      assert.throws(() => read(rows.paymentId), { message: 'ORIGINAL_SPENDING_SQLITE_STORE_UNAVAILABLE' });
      assert.deepEqual(f.statements.slice(-2), ['BEGIN', 'ROLLBACK']);
      assert.equal(reader.snapshot().held, true);
    } finally { reader.close(); }
    // Prove that the replacement rows are internally consistent on their own.
    const other = open();
    try {
      assert.equal(other.load(f.existing.policy.accountId), history.raw);
      assert.equal(other.readSignerRecord(rows.paymentId), rows.signedRecord);
      assert.equal(other.readGrantQuery(rows.paymentId), rows.grantRecord);
    } finally { other.close(); }
  }
});

check('linux-signer-spending-writer-rechecks-the-query-before-marking-a-reservation-spent', async () => {
  const history = await fixture();
  const { spendingInspectionFixture } = await import('./original-funding-spending-inspection.fixture.mjs');
  const reserved = history.b.reserved;
  for (const keepQuery of [true, false]) {
    const rows = { ...spendingRows(history), raw: reserved };
    const f = spendingInspectionFixture(true, rows);
    const writer = f.openWriter(f.database, f.existing);
    const account = f.existing.policy.accountId;
    const spend = () => writer.compareAndSwap(account, reserved, history.raw);
    try {
      assert.equal(writer.readGrantQuery(rows.paymentId), rows.grantRecord);
      if (keepQuery) {
        assert.equal(spend(), history.raw);
        assert.equal(writer.load(account), history.raw);
        assert.equal(spend(), null);
      } else {
        rows.grantRecord = null;
        assert.throws(spend, { message: 'ORIGINAL_SPENDING_SQLITE_STORE_UNAVAILABLE' });
        assert.deepEqual(f.statements.slice(-2), ['BEGIN IMMEDIATE', 'ROLLBACK']);
        assert.equal(writer.snapshot().held, true);
      }
    } finally { writer.close(); }
  }
});

check('linux-signer-active-owner-binds-each-write-before-the-budget-advances', async () => {
  const history = await fixture();
  const { spendingInspectionFixture } = await import('./original-funding-spending-inspection.fixture.mjs');
  const block = JSON.parse(JSON.parse(history.signedRecord).signedBlockJson);
  for (const change of ['none', 'intent', 'signer', 'grant']) {
    const rows = { ...spendingRows(history), raw: history.b.reserved, signedRecord: null, grantRecord: null };
    const f = spendingInspectionFixture(true, rows);
    const writer = f.openWriter(f.database, f.existing);
    try {
      const begin = () => writer.beginSignerAttempt(rows.paymentId, history.unsigned, history.context);
      assert.equal(begin(), history.intent);
      if (change === 'intent') {
        rows.signedRecord = null;
        assert.throws(begin, { message: 'ORIGINAL_SPENDING_SQLITE_STORE_UNAVAILABLE' });
        assert.equal(rows.signedRecord, null);
        assert.equal(writer.snapshot().held, true);
        continue;
      }
      assert.equal(writer.retainSignerResult(rows.paymentId, history.intent, block), history.signedRecord);
      const retain = () => writer.retainGrantQuery(rows.paymentId, history.grantQueryProfile);
      const spend = () => writer.compareAndSwap(f.existing.policy.accountId, history.b.reserved, history.raw);
      if (change === 'signer') {
        rows.signedRecord = history.signedRecord.replaceAll('same-original-memory-data', 'next-original-memory-data');
        assert.throws(retain, { message: 'ORIGINAL_SPENDING_SQLITE_STORE_UNAVAILABLE' });
        assert.equal(rows.grantRecord, null);
      } else {
        assert.equal(retain(), history.grantRecord);
        if (change === 'none') {
          assert.equal(spend(), history.raw);
          assert.equal(writer.readGrantQuery(rows.paymentId), history.grantRecord);
          continue;
        }
        rows.grantRecord = changedGrantQuery(history);
        assert.throws(spend, { message: 'ORIGINAL_SPENDING_SQLITE_STORE_UNAVAILABLE' });
      }
      assert.equal(writer.snapshot().lastRevision, 1);
      assert.equal(writer.snapshot().held, true);
      assert.deepEqual(f.statements.slice(-2), ['BEGIN IMMEDIATE', 'ROLLBACK']);
    } finally { writer.close(); }
  }
});

check('linux-signer-active-owner-allows-only-the-original-intent-to-complete-between-reads', async () => {
  const history = await fixture();
  const { spendingInspectionFixture } = await import('./original-funding-spending-inspection.fixture.mjs');
  const other = raw => raw.replaceAll('same-original-memory-data', 'next-original-memory-data');
  for (const next of [history.signedRecord, null, other(history.intent), other(history.signedRecord)]) {
    const rows = { ...spendingRows(history), raw: history.b.reserved, signedRecord: history.intent, grantRecord: null };
    const f = spendingInspectionFixture(true, rows);
    const writer = f.openWriter(f.database, f.existing);
    try {
      assert.equal(writer.readSignerRecord(rows.paymentId), history.intent);
      rows.signedRecord = next;
      if (next === history.signedRecord) {
        rows.grantRecord = history.grantRecord;
        f.setState(history.raw);
        assert.equal(writer.readSignerRecord(rows.paymentId), history.signedRecord);
        assert.equal(writer.readGrantQuery(rows.paymentId), history.grantRecord);
      } else {
        assert.throws(() => writer.readSignerRecord(rows.paymentId), { message: 'ORIGINAL_SPENDING_SQLITE_STORE_UNAVAILABLE' });
        assert.equal(writer.snapshot().held, true);
      }
    } finally { writer.close(); }
  }
});

check('linux-signer-active-owner-rereads-both-tables-on-each-of-100-service-guards', async () => {
  const history = await fixture();
  const { files, spendingFileOwner, spendingInspectionFixture } = await import('./original-funding-spending-inspection.fixture.mjs');
  const file = history.profile.spendingFile;
  const { databasePath, policy } = file.storageProfile;
  const rows = { ...spendingRows(history), raw: history.b.reserved };
  const reads = { signedRecord: 0, grantRecord: 0 };
  for (const key of Object.keys(reads)) {
    Object.defineProperty(rows, key, { get() { reads[key]++; return history[key]; } });
  }
  const { port, statements } = spendingInspectionFixture(true, rows);
  const opens = [];
  files.set(databasePath, { opens, port, device: BigInt(file.filePolicy.expectedDevice) });
  try {
    const owner = spendingFileOwner.openOriginalFundingSpendingGrantRecoveryFileOwner(file);
    try {
      assert.equal(owner.backend.compareAndSwap(policy.accountId, history.b.reserved, history.raw), history.raw);
      const start = statements.length, before = { ...reads };
      for (let i = 0; i < 100; i++) assert.equal(owner.assertCurrent(), undefined);
      assert.deepEqual(statements.slice(start), Array.from({ length: 100 }, () => ['BEGIN IMMEDIATE', 'COMMIT']).flat());
      for (const key of Object.keys(reads)) assert.equal(reads[key] - before[key], 100);
      assert.equal(owner.backend.load(policy.accountId), history.raw);
    } finally { owner.revoke(); owner.close(); }
    assert.deepEqual(opens.map(options => options.readOnly), [false]);
    assert.equal(port.closes, 1);
  } finally { files.delete(databasePath); }
});

check('linux-signer-active-owner-holds-on-spent-history-drift-after-open-or-commit', async () => {
  const history = await fixture();
  const { spendingInspectionFixture } = await import('./original-funding-spending-inspection.fixture.mjs');
  const otherContext = history.signedRecord.replaceAll('same-original-memory-data', 'next-original-memory-data');
  assert.notEqual(otherContext, history.signedRecord);
  for (const spendHere of [true, false]) {
    for (const [field, replacement] of [
      ['signedRecord', otherContext], ['grantRecord', changedGrantQuery(history)],
      ['signedRecord', null], ['grantRecord', null],
    ]) {
      const rows = spendingRows(history);
      if (spendHere) rows.raw = history.b.reserved;
      const f = spendingInspectionFixture(true, rows);
      const writer = f.openWriter(f.database, f.existing);
      const account = f.existing.policy.accountId;
      try {
        if (spendHere) assert.equal(writer.compareAndSwap(account, rows.raw, history.raw), history.raw);
        rows[field] = replacement;
        assert.throws(() => writer.load(account), { message: 'ORIGINAL_SPENDING_SQLITE_STORE_UNAVAILABLE' });
        assert.deepEqual(f.statements.slice(-2), ['BEGIN IMMEDIATE', 'ROLLBACK']);
        assert.equal(writer.snapshot().held, true);
      } finally { writer.close(); }
    }
  }
});

check('linux-signer-a-later-budget-cannot-reopen-a-spent-original-or-move-its-spend-day', async () => {
  const history = await fixture();
  const { spendingInspectionFixture } = await import('./original-funding-spending-inspection.fixture.mjs');
  for (const status of ['UNKNOWN', 'RESERVED', 'SPENT']) {
    const f = spendingInspectionFixture(true, spendingRows(history));
    const writer = f.openWriter(f.database, f.existing);
    try {
      const state = JSON.parse(history.raw);
      state.revision += 2;
      state.lastDay++;
      Object.assign(state.reservations[0], { status, spentDay: status === 'SPENT' ? state.lastDay : null });
      f.setState(JSON.stringify(state));
      assert.throws(() => writer.readGrantQuery(history.row.paymentId), { message: 'ORIGINAL_SPENDING_SQLITE_STORE_UNAVAILABLE' });
      assert.equal(writer.snapshot().held, true);
    } finally { writer.close(); }
  }
});

check('linux-signer-both-ledger-probes-read-spent-history-under-a-declared-writer-reservation', async () => {
  const history = await fixture();
  const { files, spendingInspectionFixture } = await import('./original-funding-spending-inspection.fixture.mjs');
  const { readLedgerSpendingHistory } = await import('./api-credit-linux-ledger-probe.mjs');
  const expected = history.run();
  const { storageProfile, filePolicy } = history.profile.spendingFile;
  const { port, statements } = spendingInspectionFixture(true, spendingRows(history));
  const opens = [];
  files.set(storageProfile.databasePath, { opens, port, device: BigInt(filePolicy.expectedDevice) });
  try {
    port.writerReserved = true;
    for (let pass = 1; pass <= 2; pass++) {
      const selection = select(history.input);
      const observed = await readLedgerSpendingHistory(selection, history.ports.requireOpening);
      assert.deepEqual(observed, expected);
      assert.equal(opens.length, pass);
      assert.equal(opens.at(-1).readOnly, true);
      assert.equal(port.closes, pass);
      assert.equal(port.queryOnly, 1);
      // Opening, four owner guards, two spending reads, signer and grant.
      assert.ok(statements.shift().startsWith('PRAGMA temp_store='));
      assert.equal(statements.shift(), 'PRAGMA query_only=ON');
      assert.deepEqual(statements.splice(0), Array.from({ length: 9 }, () => ['BEGIN', 'COMMIT']).flat());
      port.queryOnly = 0;
    }
  } finally {
    files.delete(storageProfile.databasePath);
  }
});

function existingBudgetInputs(history, minimumRevision) {
  const signer = copy(history.profile);
  const file = signer.spendingFile;
  Object.assign(file.storageProfile.ownerToken, { epoch: 2, minimumRevision });
  const run = { ...history.b.profile, spendingFile: copy(file) };
  const [prepare, commit] = history.input.commands.split('\n', 2);
  const selectInputs = (reader = file) => prepareApiCreditBuyerRecoveryInputs(canonicalJson(run),
    canonicalJson({ ...signer, spendingFile: reader }),
    prepare, commit, history.packet.serializedCheckpoint);
  return { run, file, selectInputs };
}

check('buyer-existing-budget-retains-the-selected-grant-query-across-unknown', async () => {
  const history = await fixture();
  const { spendingInspectionFixture, spendingFileOwner, files } = await import('./original-funding-spending-inspection.fixture.mjs');
  const { run, file, selectInputs } = existingBudgetInputs(history, 0);
  const { storageProfile, filePolicy } = file;
  const { databasePath, policy } = storageProfile;
  // Existing four-table store just after preparation, before query retention.
  const rows = { ...spendingRows(history), raw: history.b.reserved, grantRecord: null };
  const db = spendingInspectionFixture(true, rows);
  db.advanceEpoch();
  const writer = db.openWriter(db.database, run.spendingFile.storageProfile);
  const journal = createOriginalFundingSpendingReservations(policy, writer);
  let pair, before;
  try {
    pair = selectInputs();
    assert.equal(JSON.stringify(pair), '{}');
    assert.deepEqual(JSON.parse(pair.grantQueryText).spendingFile, file);
    assert.deepEqual(JSON.parse(pair.fundingInspectionText).originalPayment, JSON.parse(pair.grantQueryText).originalPayment);
    assert.equal(writer.retainGrantQuery(rows.paymentId, history.grantQueryProfile), history.grantRecord);
    journal.observe(rows.paymentId, history.row.originalDigest, 'UNKNOWN', history.row.reservedDay);
    before = writer.load(policy.accountId);
  } finally { journal.close(); writer.close(); }

  const next = db.openWriter(db.database, storageProfile);
  const reopened = createOriginalFundingSpendingReservations(policy, next);
  try {
    const { network, asset, recipient, amount, reservedDay } = history.row;
    const day = reservedDay + 1;
    const view = reopened.inspect(day);
    assert.deepEqual([view.dailyExposure, view.totalExposure, view.unresolved], [amount, amount, 1]);
    assert.throws(() => reopened.reserveSingleOriginal({ network, asset, recipient, amount,
      paymentId: 'another.original', originalDigest: 'sha256:' + 'e'.repeat(64) }, day), /UNRESOLVED_ORIGINAL/);
    assert.equal(next.load(policy.accountId), before);
  } finally { reopened.close(); next.close(); }

  const opens = [];
  assert.equal(files.has(databasePath), false);
  const token = decodeApiCreditOriginalGrantQueryProfile(pair.grantQueryText);
  files.set(databasePath, { opens, port: db.port, device: BigInt(filePolicy.expectedDevice) });
  try {
    db.port.writerReserved = true;
    const recovered = resolveApiCreditStoredGrantQueryOwner(F({
      profile: consumeApiCreditOriginalGrantQueryProfile(token), requireOpening: history.ports.requireOpening,
      ports: F({ openFile: F(config => spendingFileOwner.openOriginalFundingSpendingInspectionFileOwner(config, 'GRANT_RECOVERY_V1')) }),
    }));
    assert.equal(recovered.profile.queryDigest, JSON.parse(history.grantQueryProfile).query.expectedQueryDigest);
    assert.deepEqual([opens.length, opens[0].readOnly, db.port.closes], [1, true, 1]);
    assert.equal(db.port.prepare('SELECT * FROM main.original_spending_state_v1').all()[0].state_json, before);
    assert.equal(JSON.parse(before).reservations[0].status, 'UNKNOWN');
  } finally { token.release(); files.delete(databasePath); }
});

check('buyer-existing-budget-requires-the-same-owner-revision-and-file-policy', async () => {
  const history = await fixture();
  const { run, file, selectInputs } = existingBudgetInputs(history, 2);
  assert.deepEqual(JSON.parse(selectInputs().grantQueryText).spendingFile, run.spendingFile);
  for (const change of [
    s => { s.ownerToken.epoch--; }, s => { s.ownerToken.minimumRevision--; },
    s => { s.ownerToken.minimumRevision++; }, s => { s.ownerToken.ownerId = 'other.owner'; },
    s => { s.ownerToken.storeId = 'other.store'; }, s => { s.databasePath += '.other.sqlite'; },
    s => { s.policy.policyId = 'other.policy'; },
    (_, f) => { f.filePolicy.reservedBytes = String(BigInt(f.filePolicy.reservedBytes) + 1n); },
  ]) {
    const reader = copy(file);
    change(reader.storageProfile, reader);
    decodeApiCreditSignerInspectionProfile(canonicalJson({ ...history.profile, spendingFile: reader })).release();
    assert.throws(() => selectInputs(reader), /API_CREDIT_BUYER_RECOVERY_INPUTS_UNAVAILABLE/);
  }
  // The clean Linux acceptance selection still requires a new budget.
  assert.throws(() => captureApiCreditBudgetAcceptanceSelection({ ...history.b.input, runProfile: canonicalJson(run) }),
    { message: 'API_CREDIT_LINUX_BUDGET_ACCEPTANCE', stage: 'SELECTION_SPENDING' });
});

export const apiCreditLinuxSignerDataCases = F(checks);
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cases = [];
  for (const c of checks) { try { await c.run(); cases.push({ id: c.id, status: 'PASS' }); }
    catch (e) { cases.push({ id: c.id, status: 'FAIL', message: String(e?.message ?? e) + (typeof e?.stage === 'string' ? ':' + e.stage : '') }); break; } }
  await closeApiCreditOperatorDataFixtures(); const failed = cases.filter(c => c.status !== 'PASS').length;
  process.stdout.write(JSON.stringify({ qualification: 'G2_LINUX_SAME_OWNER_SIGNER_HISTORY_DATA', passed: cases.length - failed, failed, cases,
    nativeExecutions: 0, SDK: 0, SQLite: 0, keys: 0, signatures: 0, sockets: 0, nonceSearches: 0, nodeChildren: 0, actualPrepare: 0,
    actualSignerLoss: 'NOT_ESTABLISHED', Linux: 'NOT_ESTABLISHED', G1: 'OPEN', G2: 'OPEN' }) + '\n');
  if (failed) process.exitCode = 1;
}
