// One buyer session over the ledger fixture's memory ports. The prepared
// packet, wallet receipt, funding admission, clock and transport are DATA.
// No credential, signature verification, network, SDK or database is used.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { captureServiceCreditOriginalFundingGrantQuery } from '../src/service-credit-original-funding-grant.js';
import { PassThrough, Writable } from 'node:stream';
import { canonicalJson } from '../src/canonical.js';
import { decodeNonDpApiCreditOperatorBootstrap } from '../src/api-credit-operator-bootstrap.js';
import { captureOriginalFundingSpendingFileProfile } from '../src/original-funding-spending-file-profile.js';
import { captureOriginalFundingSpendingSqliteProfile } from '../src/original-funding-spending-sqlite-profile.js';
import { createSingleOriginalSpendingBoundedSdk105FundingServiceLifecycle } from '../src/zenon/sdk105-funding-service-lifecycle.js';
import { bindSdk105ApiCreditProductLifecycle, bindSdk105ApiCreditProductLifecycleWithRecordedResults }
  from '../src/zenon/sdk105-api-credit-product-profile.js';
import { createApiCreditNonDpPurchasedGrantRecoveryApplication } from '../src/api-credit-funding-grant-recovery-application.js';
import { createApiCreditFundingGrantRecoveryRecord } from '../src/api-credit-funding-grant-recovery-record.js';
import { decodeApiCreditOriginalGrantQueryProfile, consumeApiCreditOriginalGrantQueryProfile,
  releaseApiCreditOriginalGrantQueryProfile } from '../src/api-credit-original-grant-query-profile.js';
import { createBuyerApiCreditFundingCommandSession, matchesBuyerApiCreditInterruptedWrite } from '../src/buyer-original-funding-command-session.js';
import { createBuyerApiCreditCommandLineChannel } from '../src/buyer-command-line-channel.js';
import { createServiceCreditCustodiedRequestOwnerV6 } from '../src/service-credit-custodied-request-owner.js';
import { originalGrantQueryDataFixture } from './original-grant-query-cli.behavior.mjs';
import { loadIssuedFundingSubmission, issuedFundingTransport } from './api-credit-issued-funding.fixture.mjs';
import { files, payerRecoveryFixture } from './payer-recovery.fixture.mjs';
import { captureNonDpOriginalFundingSignerPreparation } from '../src/original-funding-signer-context-custody.js';
import { prepareApiCreditBuyerRecoveryInputs } from '../src/api-credit-prepare-buyer-recovery.js';
import { prepareApiCreditGrantRecoveryProfile } from '../src/api-credit-prepare-grant-recovery.js';
import { compareApiCreditFundingHistory, compareApiCreditProviderGrantHistory } from '../src/api-credit-compare-funding-history.js';
import { createOriginalFundingSpendingReservations } from '../src/original-funding-spending-reservations.js';
import { fundingComparisonFrames, payerReceipt } from './compare-funding-history.cases.mjs';
import { purchasedGrantRecoveryFixture } from './purchased-grant-recovery.fixture.mjs';

const F = Object.freeze;

function declaredWallet(packet) {
  const { hash, signature, publicKey } = packet.paymentPayload.payload.transaction;
  let closed = false;
  return F({
    inspect: F(() => F({ sdk105WalletOwnerVersion: 1, held: false, lifecycle: closed ? 'CLOSED' : 'OPEN',
      clearCalls: closed ? 1 : 0, clearOutcome: closed ? 'CLEAR_RETURNED' : 'NOT_REQUESTED',
      closeRequested: closed, activeOperation: null, signingOutcome: 'RETURNED_DATA',
      wallet: F({ signedOriginal: F({ hash, signature, publicKey }) }) })),
    close: F(async () => { closed = true; }),
  });
}

async function queryLedger(text, guard, lookup) {
  const token = decodeApiCreditOriginalGrantQueryProfile(text);
  try {
    const profile = consumeApiCreditOriginalGrantQueryProfile(token);
    const query = originalGrantQueryDataFixture({
      read: async () => lookup(profile.query.originalFunding),
    }, profile, guard);
    const result = await query.run();
    assert.deepEqual([query.s.opens, query.s.reads, query.s.closes], [1, 1, 1]);
    return result;
  } finally { releaseApiCreditOriginalGrantQueryProfile(token); }
}

// Feed the next frame only after matching the previous complete reply.
// Resolve deferred receipts by the planned request ID, never by output order.
async function runExchange(client, limits, input, replies, codes, selectRecovery, loss, interleaved) {
  const lines = input.commands.trimEnd().split('\n');
  assert.equal(lines.length, 106);
  assert.equal(replies.length, 105);
  if (loss === 'repeat-write') {
    // Keep the positive provider reference intact. Change only the wire
    // operation of the buyer's last request and its matching reply.
    lines[104] = canonicalJson({ ...JSON.parse(lines[104]), operation: 'submitService' });
    replies = replies.with(104, { ...replies[104], operation: 'submitService' });
  }
  if (interleaved) {
    // Exercise extra buyer history reads without changing the 100 originals,
    // their order at the provider or the independent acceptance reference.
    replies = replies.slice();
    function insert(index, original, operation, id) {
      const command = JSON.parse(lines[original]);
      const reply = replies[original];
      lines.splice(index, 0, canonicalJson({ ...command, operation, id }));
      replies.splice(index, 0, { ...reply, operation, id, result: {
        ...reply.result, replayed: true, newDispatchRequested: false,
      } });
    }
    insert(54, 29, 'submitService', 'repeat-26');
    insert(29, 4, 'replayService', 'read-1');
  }
  const lastOriginal = replies.length - 2;
  const failedWrite = loss === 'submit-write' ? lastOriginal
    : ['replay-write', 'repeat-write'].includes(loss) ? lastOriginal + 1 : null;
  const source = new PassThrough(), seen = new Set();
  const delivered = [];
  const handoff = canonicalJson(JSON.parse(input.recoveryProfile).selection);
  const issued = () => lines.slice(4, index + 1).join('\n') + '\n';
  let index = 0, first, mismatch;
  const sink = new Writable({ write(chunk, encoding, done) {
    try {
      const reply = replies[index];
      let expected = reply;
      if (index >= 4) {
        const resultCode = codes.get(reply.result.requestId);
        assert.ok(resultCode);
        const responseJson = JSON.stringify({ ok: true, resultCode });
        if (index === lastOriginal + 1) {
          assert.equal(responseJson, first.responseJson);
          assert.equal(reply.result.replayed, true);
        }
        if (reply.result.replayed) {
          assert.ok(seen.has(resultCode));
          assert.equal(reply.result.newDispatchRequested, false);
        } else {
          assert.ok(!seen.has(resultCode));
          seen.add(resultCode);
        }
        expected = { ...reply, result: { ...reply.result, resultCode, responseJson } };
      }
      assert.ok(chunk.equals(Buffer.from(canonicalJson(expected) + '\n')), 'unexpected reply at frame ' + index);
      if (index === 0) selectRecovery(lines, JSON.parse(chunk).result.serializedCheckpoint);
      if (index === 4) first = JSON.parse(chunk).result;
      if (index === failedWrite) {
        // The session has populated retainedResult but the write is still
        // active. Possession of that object alone cannot select recovery.
        assert.equal(matchesBuyerApiCreditInterruptedWrite(session.retainedResult(), handoff, issued(), delivered.join('')), false);
        done(new Error('declared command output failure'));
        return;
      }
      if (index >= 4) delivered.push(chunk.toString());
      source.write(lines[++index] + '\n');
    } catch (error) { mismatch = error; done(error); return; }
    done();
  } });
  const channel = createBuyerApiCreditCommandLineChannel({ input: source, output: sink, limits });
  const session = createBuyerApiCreditFundingCommandSession({ client, channel, limits });
  source.write(lines[0] + '\n');
  if (loss) {
    await assert.rejects(session.run(), /run_unknown/);
    if (mismatch) throw mismatch;
    const state = session.inspect();
    assert.equal(state.lifecycle, 'HELD');
    assert.equal(state.serviceUncertainty, failedWrite === null ? 'SUBMISSION' : 'RESULT_WRITE');
    assert.equal(state.fundingOutcomeUnknown, false);
    assert.equal(state.outputOutcomeUnknown, true);
    assert.equal(state.commands, index + 1);
    assert.equal(index, failedWrite ?? lastOriginal);
    if (interleaved) {
      assert.equal(index, 105);
      assert.equal(seen.size, failedWrite === null ? 99 : 100);
    }
    assert.equal(delivered.length, index - 4);
    const retained = session.retainedResult();
    if (failedWrite === null) assert.equal(retained.line, delivered.at(-1));
    else {
      assert.equal(retained.id, replies[index].id);
      assert.equal(retained.writeCallbackCompleted, false);
      assert.equal(retained.remoteReceipt, 'NOT_ESTABLISHED');
    }
    const completed = delivered.join('');
    assert.equal(matchesBuyerApiCreditInterruptedWrite(retained, handoff, issued(), completed), failedWrite !== null);
    const changed = canonicalJson({ ...JSON.parse(handoff), selectedGrantId: 'another.grant' });
    assert.equal(matchesBuyerApiCreditInterruptedWrite(retained, changed, issued(), completed), false);
    return { issued: issued(), delivered: completed, retained };
  }
  try { await session.run(); } catch (error) { throw mismatch ?? error; }
  const state = session.inspect();
  assert.equal(state.commands, 106);
  assert.equal(state.currentOwnersClosed, true);
  assert.equal(index, 105);
  assert.equal(seen.size, 100);
  assert.equal(codes.size, 100);
  // Exclude the terminal close. Keep the exact final replay and its reply.
  return { firstCode: first.resultCode, issued: lines.slice(4, index).join('\n') + '\n', delivered: delivered.join('') };
}

// Select both readers from the actual prepare result before sending commit.
// Queue handoff too. An uncertain funding result must stop the session first.
async function interruptedExchange(client, limits, commands, replies, selectRecovery) {
  const source = new PassThrough(), writes = [];
  const lines = commands.slice(0, 4).map(command => canonicalJson(command));
  let mismatch;
  const sink = new Writable({ write(chunk, encoding, done) {
    try {
      writes.push(chunk.toString());
      if (writes.length === 1) {
        assert.equal(writes[0], canonicalJson(replies[0]) + '\n');
        selectRecovery(lines, JSON.parse(chunk).result.serializedCheckpoint);
        source.end(lines.slice(1).join('\n') + '\n');
      }
    } catch (error) { mismatch = error; done(error); return; }
    done();
  } });
  const channel = createBuyerApiCreditCommandLineChannel({ input: source, output: sink, limits });
  const session = createBuyerApiCreditFundingCommandSession({ client, channel, limits });
  source.write(lines[0] + '\n');
  await assert.rejects(session.run(), /run_unknown/);
  if (mismatch) throw mismatch;
  const state = session.inspect();
  assert.equal(state.held, true);
  assert.equal(state.commands, 3);
  assert.equal(state.fundingOutcomeUnknown, true);
  assert.deepEqual(writes, replies.slice(0, 2).map(reply => canonicalJson(reply) + '\n'));
  assert.equal(session.retainedResult().line, writes[1]);
  assert.equal(session.retainedResult().writeCallbackCompleted, true);
}

function buyerCall(fixture) {
  const { runProfile, signerProfile, commands, runReplies } = fixture.input;
  const [prepare, commit] = commands.split('\n', 2);
  const checkpoint = JSON.parse(runReplies.split('\n', 1)[0]).result.serializedCheckpoint;
  return [runProfile, signerProfile, prepare, commit, checkpoint];
}

function rejectsBuyer(...args) {
  assert.throws(() => prepareApiCreditBuyerRecoveryInputs(...args),
    { name: 'TypeError', message: 'API_CREDIT_BUYER_RECOVERY_INPUTS_UNAVAILABLE' });
}

export function checkBuyerRecoveryCommands(fixture) {
  const args = buyerCall(fixture);
  const pair = prepareApiCreditBuyerRecoveryInputs(...args);
  assert.ok(Object.isFrozen(pair));
  assert.equal(JSON.stringify(pair), '{}');
  assert.deepEqual({ ...pair }, {});
  const { originalPayment } = JSON.parse(pair.fundingInspectionText);
  const handoff = JSON.parse(fixture.input.commands.split('\n')[3]);
  assert.deepEqual(originalPayment, handoff.input.originalPayment);
  assert.deepEqual(JSON.parse(pair.grantQueryText).originalPayment, originalPayment);
  rejectsBuyer(...args, null);
  for (const [index, value] of args.entries()) rejectsBuyer(...args.with(index, value + '\n'));
  rejectsBuyer(...args.with(2, args[3]).with(3, args[2]));
  const commit = JSON.parse(args[3]);
  rejectsBuyer(...args.with(3, canonicalJson({ ...commit, id: JSON.parse(args[2]).id })));
  commit.input.expectedPins.digests.context = 'e'.repeat(64);
  rejectsBuyer(...args.with(3, canonicalJson(commit)));

  // A valid digest for a different preparation cannot select this checkpoint.
  const other = JSON.parse(args[2]), signer = JSON.parse(args[1]);
  other.input.originalRequest.requestId = 'other.request';
  signer.expectedOriginal.originalDigest = captureNonDpOriginalFundingSignerPreparation(
    other.input, originalPayment.resourceUrl).originalDigest;
  rejectsBuyer(...args.with(1, canonicalJson(signer)).with(2, canonicalJson(other)));
}

export function checkBuyerRecoveryIdentity(fixture) {
  const args = buyerCall(fixture);
  const { fundingInspectionText } = prepareApiCreditBuyerRecoveryInputs(...args);
  const purchase = fixture.run.purchaseExpectationJson;
  // Each replacement is valid for the standalone reader. None belongs
  // to this writer and the independently selected operator profile.
  for (const change of [
    s => { s.expectedOriginal.paymentId = 'other.payment'; },
    s => { s.expectedOriginal.originalDigest = 'sha256:' + 'f'.repeat(64); },
    s => { s.spendingFile.storageProfile.ownerToken.ownerId = 'other.owner'; },
    s => { s.spendingFile.storageProfile.ownerToken.minimumRevision++; },
    s => { s.spendingFile.filePolicy.expectedDevice = '9'; },
  ]) {
    const signer = JSON.parse(args[1]);
    change(signer);
    const text = canonicalJson(signer);
    prepareApiCreditGrantRecoveryProfile(text, fundingInspectionText, purchase, JSON.parse(args[3]).input.originalGrantQueryProfile);
    rejectsBuyer(...args.with(1, text));
  }
  for (const change of [
    t => { t.requestDeadlineMs = fixture.run.configuration.serviceOptions.deadlineMs; },
    t => { t.caBase64 = Buffer.from('another trust root').toString('base64'); },
  ]) {
    const commit = JSON.parse(args[3]);
    const ready = JSON.parse(commit.input.originalGrantQueryProfile);
    change(ready.transport);
    commit.input.originalGrantQueryProfile = canonicalJson(ready);
    prepareApiCreditGrantRecoveryProfile(args[1], fundingInspectionText, purchase, commit.input.originalGrantQueryProfile);
    rejectsBuyer(...args.with(3, canonicalJson(commit)));
  }
}

function digest(text) { return createHash('sha256').update(text).digest('hex'); }

export function checkRecoverySelection(fixture) {
  const commands = fixture.input.commands.trimEnd().split('\n').map(JSON.parse);
  const pair = prepareApiCreditBuyerRecoveryInputs(...buyerCall(fixture));
  const { payerOptions } = JSON.parse(pair.fundingInspectionText);
  const envelope = JSON.parse(pair.grantQueryText);
  const originalPayment = commands[3].input.originalPayment;
  const signer = fixture.input.signerProfile;
  const funding = canonicalJson({ fundingInspectionVersion: 1, payerOptions, originalPayment });
  const purchase = fixture.run.purchaseExpectationJson;
  const ready = commands[1].input.originalGrantQueryProfile;
  const args = [signer, funding, purchase, ready];
  const selected = canonicalJson(envelope);
  assert.equal(prepareApiCreditGrantRecoveryProfile(...args), selected);
  assert.equal(envelope.originalGrantQueryVersion, 3);
  assert.deepEqual(envelope.originalPayment, originalPayment);
  assert.deepEqual(envelope.spendingFile, fixture.signer.spendingFile);
  assert.equal(envelope.purchaseExpectationJson, purchase);
  const query = JSON.parse(ready).query;
  assert.deepEqual(envelope.expectedOriginal, {
    ...fixture.signer.expectedOriginal, requestId: query.requestId,
    paymentHash: fixture.packet.transactionHash, queryDigest: query.expectedQueryDigest,
    checkpointDigest: digest(originalPayment.serializedCheckpoint), profileDigest: digest(ready),
  });
  for (const change of [v => { v.transport.closeGraceMs++; }, v => { v.query.proof.signature = 'other-proof'; }]) {
    const other = JSON.parse(ready);
    change(other);
    const text = canonicalJson(other);
    assert.notEqual(digest(text), envelope.expectedOriginal.profileDigest);
    assert.equal(prepareApiCreditGrantRecoveryProfile(signer, funding, purchase, text),
      selected.replace(envelope.expectedOriginal.profileDigest, digest(text)));
  }

  function refuses(...inputs) {
    assert.throws(() => prepareApiCreditGrantRecoveryProfile(...inputs),
      { name: 'TypeError', message: 'API_CREDIT_GRANT_RECOVERY_SELECTION_UNAVAILABLE' });
  }
  for (const [index, input] of args.entries()) refuses(...args.with(index, input + '\n'));
  refuses(...args, null);
  refuses(...args.with(3, selected));
  refuses(...args.with(2, ' '.repeat(32769)));
  const previous = JSON.parse(signer);
  previous.signerInspectionVersion = 2;
  delete previous.spendingStoreProfile;
  refuses(...args.with(0, canonicalJson(previous)));
  const foreign = JSON.parse(signer);
  foreign.spendingFile.storageProfile.policy.recipients = ['other.payee'];
  refuses(...args.with(0, canonicalJson(foreign)));
  const changed = JSON.parse(funding);
  changed.originalPayment.expectedPins.binding.paymentHash = 'f'.repeat(64);
  refuses(...args.with(1, canonicalJson(changed)));
  const other = JSON.parse(purchase);
  other.terms.totalUnits++;
  refuses(...args.with(2, canonicalJson(other)));

  // A valid ready query for a different offer can retain the same payment
  // bytes. It cannot replace the independently selected purchase.
  const another = JSON.parse(ready);
  another.originalFunding.offerVersion++;
  const request = captureServiceCreditOriginalFundingGrantQuery({ queryVersion: 1,
    requestId: query.requestId, originalFunding: another.originalFunding }).request;
  another.query.expectedQueryDigest = request.canonicalBodyDigest;
  another.query.proof.grantId = request.grantId;
  const alternate = canonicalJson(another);
  decodeApiCreditOriginalGrantQueryProfile(alternate).release();
  refuses(...args.with(3, alternate));
}

// Use the same stopped ledger lookup and a declared SETTLED provider record.
// The buyer has no grant ID, HTTP result or query proof on this recovery path.
export async function readProviderGrant(purchaseData, lookup) {
  const { issuedOriginalGrantAdmissionDataFixture } = await import('./issued-original-grant-admission.behavior.mjs');
  const { issuedProviderCliDataFixture } = await import('./issued-provider-cli.behavior.mjs');
  const f = await issuedOriginalGrantAdmissionDataFixture({
    provider: { purchaseData }, lookup: (_base, _owner, _trace, identity) => lookup(identity),
  });
  try {
    const line = operation => canonicalJson({ version: 1, operation, id: operation, argument: null });
    const command = line('READ_ORIGINAL_GRANT');
    const control = issuedProviderCliDataFixture({ mode: 'RECORDED', input: [command, line('CLOSE')],
      inspectOriginal: () => f.owner.inspectOriginalCommittedServiceGrant() });
    assert.equal((await control.owner.run()).exitCode, 0);
    assert.deepEqual(control.s.operations, ['READ_ORIGINAL_GRANT']);
    assert.deepEqual(f.t.trace, ['funding', 'grant', 'funding']);
    assert.equal(f.s.queryReads + f.s.sessions + f.s.replaySessions + f.f.s.SDK + f.f.s.writes, 0);
    return [command, canonicalJson(control.s.writes[1])];
  } finally { await f.owner.close(); }
}

async function recoverAfterLoss({ selection, readFunding, retained, reservation, recovery, lookup, expectedGrantId, provider }) {
  const { envelope, payerOptions } = recovery;
  const data = { envelope, row: reservation, raw: retained };
  let reads = 0;
  const payer = { options: payerOptions, readSnapshot: F(profile => {
    reads++;
    assert.equal(profile.fundingResourceUrl, selection.resourceUrl);
    assert.equal(profile.databasePath, selection.databasePath);
    const snapshot = readFunding(selection);
    assert.equal(snapshot.serviceRecordsAbsent, true);
    return snapshot;
  }) };
  let frames, history, result;
  if (provider) {
    const observed = payerReceipt(envelope.originalPayment, 'OUTCOME_UNKNOWN', payer);
    const [command, reply] = await readProviderGrant(provider, lookup);
    frames = [canonicalJson(envelope), canonicalJson(observed), command, reply].join('\n') + '\n';
    result = compareApiCreditProviderGrantHistory(frames);
    history = JSON.parse(reply).result;
    assert.deepEqual(result.providerRead, { operation: 'READ_ORIGINAL_GRANT', outcomeRecordDigest: 'NOT_REPORTED',
      processExit: 'NOT_ESTABLISHED', physicalRelease: 'NOT_ESTABLISHED' });
    assert.equal(result.deliveryLiability, 'NOT_QUERIED');
    assert.doesNotMatch(canonicalJson(result), /[0-9a-f]{64}|https:|paymentHash|grantId|serializedCheckpoint/);
  } else {
    frames = await fundingComparisonFrames('OUTCOME_UNKNOWN', {
      data, payer, queryRead: async s => lookup(s.ready.query.originalFunding),
    });
    result = compareApiCreditFundingHistory(frames);
    history = JSON.parse(frames.split('\n')[2]).history;
  }
  assert.equal(reads, 1);
  assert.equal(result.localStatus, 'OUTCOME_UNKNOWN');
  assert.equal(result.revision, 3);
  assert.equal(result.ambiguityLatched, true);
  assert.equal(result.payerCheckpoint, 'MATCHED');
  assert.equal(result.grantHistory, expectedGrantId ? 'RECORDED' : 'NOT_RECORDED');
  assert.equal(history.record?.grantId ?? null, expectedGrantId);
  if (expectedGrantId) {
    assert.equal(result.recordedGrant.availableUnits, 100);
    assert.equal(result.recordedGrant.consumedUnits, 0);
  } else assert.equal(result.recordedGrant, null);
  assert.equal(result.fundingAcknowledgement, 'NOT_ESTABLISHED');
  assert.equal(result.spendingReservation, 'UNCHANGED');
  assert.equal(result.reconciliationRequired, true);
  assert.equal(result.authority, 'NONE');
  for (const key of ['mayStartPayment', 'maySignPayment', 'maySubmitFunding', 'mayActivateGrant',
    'mayDispatchService', 'mayStartCompensation']) assert.equal(result[key], false);

  if (provider) return frames;

  // The same payment and query digest do not authorize a replacement
  // transport. Reject the altered row before any provider read.
  const row = JSON.parse(retained), changed = JSON.parse(row.profileJson);
  changed.transport.closeGraceMs++;
  const profileJson = canonicalJson(changed);
  decodeApiCreditOriginalGrantQueryProfile(profileJson).release();
  for (const replacement of [{ ...row, profileJson }, { ...row, originalDigest: 'sha256:' + 'f'.repeat(64) }]) {
    const foreign = purchasedGrantRecoveryFixture({ data: { ...data, raw: canonicalJson(replacement) } });
    await assert.rejects(foreign.run());
    assert.deepEqual([foreign.s.reads, foreign.s.closes, foreign.s.queryOpens, foreign.s.writes], [1, 1, 0, 0]);
  }
}

export async function runIssuedLedgerSession({ fixture, input, commands, replies, activate, lookup, dispatch, codes, loss, interleaved, providerRead, prefixedBound }) {
  const { run, packet, signerRecord } = fixture;
  const selection = run.configuration.storeOptions;
  const { resourceUrl: fundingResourceUrl, custodyPolicy } = selection;
  const writeLoss = ['submit-write', 'replay-write', 'repeat-write'].includes(loss);
  const serviceLoss = loss === 'after-service-commit' || writeLoss;
  const { create, writer, readFunding, readFundingAndHistory, trace, clients, storeUrl } =
    await payerRecoveryFixture(selection, { initialize: false, withClients: serviceLoss });
  const empty = create(selection);
  try { assert.equal(empty.load(), null); } finally { empty.close(); }

  const { paymentId } = run.spending;
  const { policy } = captureOriginalFundingSpendingSqliteProfile(captureOriginalFundingSpendingFileProfile(run.spendingFile).storageProfile);
  let raw = null, retained = null, historyReads = 0, submissions = 0, queries = 0;
  let funding, store, owner, lastRead, cut, closed = false, serviceStarts = 0;
  const backend = F({
    load(account) { assert.equal(account, policy.accountId); return raw; },
    compareAndSwap(account, prior, next) {
      assert.equal(account, policy.accountId);
      assert.equal(raw, prior);
      raw = next;
      return raw;
    },
  });
  let recovery;
  function selectRecovery([prepare, commit], checkpoint) {
    assert.equal(recovery, undefined);
    assert.equal(retained, null);
    assert.equal(submissions, 0);
    const pair = prepareApiCreditBuyerRecoveryInputs(input.runProfile, fixture.input.signerProfile,
      prepare, commit, checkpoint);
    const { payerOptions, originalPayment } = JSON.parse(pair.fundingInspectionText);
    const envelope = JSON.parse(pair.grantQueryText);
    assert.deepEqual(envelope.originalPayment, originalPayment);
    recovery = { payerOptions, envelope };
  }
  const custody = F({
    retain: F((id, text) => {
      assert.equal(recovery.envelope.expectedOriginal.profileDigest, digest(text));
      assert.equal(id, paymentId);
      assert.equal(retained, null);
      retained = createApiCreditFundingGrantRecoveryRecord(JSON.parse(raw).reservations[0], signerRecord, text);
      return retained;
    }),
    read: F(id => { assert.equal(id, paymentId); return retained; }),
    assertCurrent: F(() => { assert.equal(closed, false); }),
  });
  const createSubmission = await loadIssuedFundingSubmission(storeUrl);
  const readOptions = F({});
  let submission, transport, receipt, readCloses = 0;
  function checkSubmission() {
    // Check outside the command session. A test failure inside the client
    // must not look like the expected ambiguous funding result.
    assert.ok(receipt);
    transport.check(receipt.outcome, receipt.record);
    assert.equal(receipt.closed.lifecycle, 'CLOSED');
    const info = submission.inspectOriginalFunding();
    assert.equal(info.submissionAttempts, 1);
    assert.equal(info.automaticReplay, false);
    assert.equal(info.nativeResourceClose.storeCloseCallReturned, true);
    assert.equal(readCloses, 1);
  }
  const preparer = F({
    prepareOriginalFunding: F(async original => {
      assert.deepEqual(original, commands[0].input);
      assert.equal(JSON.parse(raw).reservations[0].status, 'RESERVED');
      return F({ originalFundingPreparationVersion: 2, phase: 'AWAITING_INDEPENDENT_PINS', packet });
    }),
    commitOriginalFunding: F(async ({ expectedPins }) => {
      assert.deepEqual(expectedPins, packet.expectedPins);
      assert.equal(funding.load(), null);
      const prepared = funding.prepareWithOriginalPaymentCheckpoint({
        pair: packet.pair, serializedCheckpoint: packet.serializedCheckpoint, expectedPins,
      });
      assert.equal(prepared.status, 'PREPARED');
      return F({ originalFundingCommitVersion: 2, preCustodyRevalidation: 'SAME_ORIGINAL_CURRENT_READ_VALIDATED',
        phase: 'LOCAL_STORE_READBACK_MATCHED', transactionHash: packet.transactionHash });
    }),
    inspectOriginalFunding: F(() => F({ declared: true })),
  });
  const client = F({
    prepareOriginalFunding: F(async original => {
      funding = writer(selection);
      transport = issuedFundingTransport({ store: funding, packet, grantId: commands[3].input.selectedGrantId,
        activate, loss: serviceLoss ? null : loss, prefixedBound });
      submission = createSubmission({
        preparerOptions: { preparer, readOptions }, store: funding, fundingResourceUrl, deadlineMs: 2000,
        fetchImpl: transport.fetchImpl, nativeResourceCloseGuard: F(() => true),
        readSession: { readOptions, close: F(() => { readCloses++; return Promise.resolve(); }), inspect: F(() => F({})) },
      });
      return submission.prepareOriginalFunding(original);
    }),
    commitOriginalFunding: F(input => submission.commitOriginalFunding(input)),
    submitOriginalFunding: F(async input => {
      submissions++;
      assert.deepEqual(input.expectedPins, packet.expectedPins);
      const outcome = await submission.submitOriginalFunding(input);
      const record = funding.load();
      const closed = await submission.close();
      receipt = { outcome, record, closed };
      funding = null;
      return outcome;
    }),
    handoffToService: F(async ({ selectedGrantId }) => {
      assert.equal(queries, 1);
      assert.equal(selectedGrantId, commands[3].input.selectedGrantId);
      store = writer(selection);
      owner = createServiceCreditCustodiedRequestOwnerV6({ store, fundingResourceUrl, custodyPolicy, selectedGrantId });
      return F({ phase: 'SERVICE_CLIENT_OPEN_ORIGINAL_RESTORED', selectedGrantId });
    }),
    submitOriginal: F(async ({ grantId, requestId, originalRequestJson, originalBodyBase64, serviceResourceUrl }) => {
      const original = { grantId, requestId, originalRequestJson, originalBodyBase64, serviceResourceUrl };
      await owner.submitOriginal(original, async data => {
        serviceStarts++;
        const resultCode = await dispatch(JSON.parse(data.originalRequestJson));
        if (loss === 'after-service-commit' && requestId === commands[103].input.requestId) {
          // Save an independent image after provider commit, before the
          // buyer callback can return a result or observe a failure.
          assert.equal(codes.size, 100);
          assert.equal(cut, undefined);
          cut = structuredClone(files.get(selection.databasePath));
          throw new Error('declared response loss after commit');
        }
        return JSON.stringify({ ok: true, resultCode });
      });
    }),
    inspect: F(() => F({ held: false, lifecycle: closed ? 'CLOSED' : 'OPEN',
      service: owner ? F({ lifecycle: closed ? 'CLOSED' : 'OPEN', operationActive: false,
        native: F({ phase: closed ? 'CLOSED' : 'OPEN', unknown: false, requestStarts: serviceStarts }) }) : null })),
    close: F(async () => {
      if (closed) return;
      try { await owner?.close(); } finally {
        store?.close();
        if (funding) {
          if (submission) await submission.close();
          else funding.close();
        }
      }
      closed = true;
    }),
  });

  const bootstrap = decodeNonDpApiCreditOperatorBootstrap(input.runProfile);
  try {
    const lifecycle = createSingleOriginalSpendingBoundedSdk105FundingServiceLifecycle({
      client, walletOwner: declaredWallet(packet), spending: { policy, backend, paymentId, readDay: () => 1 }, fundingResourceUrl,
    });
    const product = bindSdk105ApiCreditProductLifecycleWithRecordedResults(lifecycle, bootstrap.product, F(key => {
      historyReads++;
      lastRead = owner.readOriginalRecoveryState(key);
      return lastRead;
    }));
    const application = createApiCreditNonDpPurchasedGrantRecoveryApplication(F({
      application: product, custody, paymentId, fundingResourceUrl, purchase: bootstrap.product.purchase,
      inspectGrant: F(async (text, guard) => {
        queries++;
        assert.equal(text, JSON.parse(retained).profileJson);
        return queryLedger(text, guard, lookup);
      }),
      lookupPolicy: F({ caBase64: Buffer.from(run.publicCaPem, 'ascii').toString('base64'),
        maxTotalMs: run.configuration.serviceOptions.deadlineMs }),
    }));
    const root = bindSdk105ApiCreditProductLifecycle(application, bootstrap.product);
    if (loss && !serviceLoss) {
      await interruptedExchange(root, bootstrap.limits, commands, replies, selectRecovery);
      checkSubmission();
      assert.equal(closed, true);
      assert.equal(owner, undefined);
      assert.equal(store, undefined);
      assert.deepEqual([submissions, queries, historyReads], [1, 0, 0]);
      const before = raw, budget = JSON.parse(before);
      assert.equal(budget.revision, 2);
      assert.equal(budget.reservations.length, 1);
      const [reservation] = budget.reservations;
      assert.equal(reservation.status, 'UNKNOWN');
      assert.equal(reservation.paymentId, paymentId);
      assert.equal(reservation.originalDigest, recovery.envelope.expectedOriginal.originalDigest);
      const provider = providerRead && { packet, row: reservation, f: { resourceUrl: fundingResourceUrl },
        profile: JSON.parse(commands[1].input.originalGrantQueryProfile) };
      const frames = await recoverAfterLoss({ selection, readFunding, retained, reservation, recovery, lookup, provider,
        expectedGrantId: loss === 'after-grant' ? commands[3].input.selectedGrantId : null });

      const peer = createOriginalFundingSpendingReservations(policy, backend);
      try {
        const exposure = peer.inspect(2);
        assert.equal(exposure.unresolved, 1);
        assert.equal(exposure.dailyExposure, reservation.amount);
        const { network, asset, recipient, amount } = reservation;
        assert.throws(() => peer.reserveSingleOriginal({ network, asset, recipient, amount,
          paymentId: 'other.payment', originalDigest: 'sha256:' + 'e'.repeat(64) }, 2), /UNRESOLVED_ORIGINAL/);
      } finally { peer.close(); }
      assert.equal(raw, before);
      return frames;
    }
    const exchange = await runExchange(root, bootstrap.limits, input, replies, codes, selectRecovery, loss, interleaved);
    checkSubmission();
    // Callback loss precedes readback. Output loss follows the readback.
    const expectedReads = loss === 'after-service-commit' ? 199 : loss === 'submit-write' ? 200 : 201;
    assert.deepEqual([submissions, queries, historyReads], [1, 1, expectedReads + (interleaved ? 2 : 0)]);
    const budget = JSON.parse(raw);
    assert.equal(budget.revision, 2);
    assert.equal(budget.reservations.length, 1);
    assert.equal(budget.reservations[0].paymentId, paymentId);
    assert.equal(budget.reservations[0].status, 'SPENT');
    const provider = { packet, row: budget.reservations[0], f: { resourceUrl: fundingResourceUrl },
      profile: JSON.parse(commands[1].input.originalGrantQueryProfile) };
    if (serviceLoss) {
      const snapshot = owner.snapshot();
      const data = { envelope: recovery.envelope, row: budget.reservations[0], raw: retained };
      const result = { ...exchange, clients, cut, data, payerOptions: recovery.payerOptions, selection, provider };
      if (writeLoss) {
        const { counts } = snapshot;
        assert.equal(closed, true);
        assert.equal(trace.at(-1), 'close');
        assert.equal(snapshot.closeOutcome, 'DRAINED');
        assert.deepEqual([counts.dispatchCalls, counts.callbackCompletions, counts.responseWrites, counts.quarantineWrites],
          [100, 100, 100, 0]);
        assert.equal(trace.filter(e => typeof e === 'string' && e.startsWith('insert ')).length, 300);
        return result;
      }
      // The writer released the store but the submission remains unresolved.
      assert.equal(closed, false);
      assert.equal(trace.at(-1), 'close');
      assert.equal(root.inspect().lifecycle, 'HELD');
      assert.equal(snapshot.phase, 'SUBMISSION_OUTCOME_UNKNOWN');
      assert.equal(snapshot.uncertainty.submission, true);
      assert.equal(snapshot.uncertainty.undrained, false);
      const { counts } = snapshot;
      assert.deepEqual([counts.intentWrites, counts.quarantineWrites, counts.quarantineReadbackConfirmations], [100, 1, 1]);
      assert.deepEqual([counts.dispatchCalls, counts.callbackCompletions, counts.responseWrites], [100, 99, 99]);
      assert.equal(trace.filter(e => typeof e === 'string' && e.startsWith('insert ')).length, 299);
      return result;
    }
    const { firstCode } = exchange;
    const recorded = product.inspect().recordedServiceResults;
    assert.equal(serviceStarts, 100);
    assert.deepEqual([recorded.submissionCallbacksEntered, recorded.recordedResults, recorded.replaysReturned], [100, 101, 1]);
    assert.equal(owner.snapshot().counts.dispatchCalls, 100);
    assert.equal(owner.snapshot().counts.callbackCompletions, 100);
    assert.equal(trace.filter(step => typeof step === 'string' && step.startsWith('insert ')).length, 300);
    assert.equal(lastRead.original.originalRequestJson, commands[4].input.originalRequestJson);
    assert.equal(lastRead.responseObservation.resultCode, firstCode);
    return { ...exchange, recovery, selection, provider, read: F(readFundingAndHistory), trace,
      reopenWriter: () => writer(selection).close() };
  } finally { bootstrap.release(); }
}
