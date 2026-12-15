// One buyer session over the ledger fixture's memory ports. The prepared
// packet, wallet receipt, funding admission, clock and transport are DATA.
// No credential, signature verification, network, SDK or database is used.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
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
import { createBuyerApiCreditFundingCommandSession } from '../src/buyer-original-funding-command-session.js';
import { createBuyerApiCreditCommandLineChannel } from '../src/buyer-command-line-channel.js';
import { createServiceCreditCustodiedRequestOwnerV6 } from '../src/service-credit-custodied-request-owner.js';
import { originalGrantQueryDataFixture } from './original-grant-query-cli.behavior.mjs';
import { payerRecoveryFixture } from './payer-recovery.fixture.mjs';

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
async function runExchange(client, limits, input, replies, codes) {
  const lines = input.commands.trimEnd().split('\n');
  assert.equal(lines.length, 106);
  assert.equal(replies.length, 105);
  const source = new PassThrough(), seen = new Set();
  let index = 0, first, mismatch;
  const sink = new Writable({ write(chunk, encoding, done) {
    try {
      const reply = replies[index];
      let expected = reply;
      if (index >= 4) {
        const resultCode = codes.get(reply.result.requestId);
        assert.ok(resultCode);
        const responseJson = JSON.stringify({ ok: true, resultCode });
        if (index === 104) {
          assert.equal(responseJson, first.responseJson);
          assert.equal(reply.result.replayed, true);
          assert.equal(reply.result.newDispatchRequested, false);
        } else {
          assert.ok(!seen.has(resultCode));
          seen.add(resultCode);
        }
        expected = { ...reply, result: { ...reply.result, resultCode, responseJson } };
      }
      assert.ok(chunk.equals(Buffer.from(canonicalJson(expected) + '\n')), 'unexpected reply at frame ' + index);
      if (index === 4) first = JSON.parse(chunk).result;
      source.write(lines[++index] + '\n');
    } catch (error) { mismatch = error; done(error); return; }
    done();
  } });
  const channel = createBuyerApiCreditCommandLineChannel({ input: source, output: sink, limits });
  const session = createBuyerApiCreditFundingCommandSession({ client, channel, limits });
  source.write(lines[0] + '\n');
  try { await session.run(); } catch (error) { throw mismatch ?? error; }
  const state = session.inspect();
  assert.equal(state.commands, 106);
  assert.equal(state.currentOwnersClosed, true);
  assert.equal(index, 105);
  assert.equal(seen.size, 100);
  assert.equal(codes.size, 100);
  return first.resultCode;
}

export async function runIssuedLedgerSession({ fixture, input, commands, replies, activate, lookup, dispatch, codes }) {
  const { run, packet, signerRecord } = fixture;
  const selection = run.configuration.storeOptions;
  const { resourceUrl: fundingResourceUrl, custodyPolicy } = selection;
  const { create, writer, readFundingAndHistory, trace } = await payerRecoveryFixture(selection, { initialize: false });
  const empty = create(selection);
  try { assert.equal(empty.load(), null); } finally { empty.close(); }

  const { paymentId } = run.spending;
  const { policy } = captureOriginalFundingSpendingSqliteProfile(captureOriginalFundingSpendingFileProfile(run.spendingFile).storageProfile);
  let raw = null, retained = null, historyReads = 0, submissions = 0, queries = 0;
  let funding, store, owner, lastRead, closed = false;
  const backend = F({
    load(account) { assert.equal(account, policy.accountId); return raw; },
    compareAndSwap(account, prior, next) {
      assert.equal(account, policy.accountId);
      assert.equal(raw, prior);
      raw = next;
      return raw;
    },
  });
  const custody = F({
    retain: F((id, text) => {
      assert.equal(id, paymentId);
      assert.equal(retained, null);
      retained = createApiCreditFundingGrantRecoveryRecord(JSON.parse(raw).reservations[0], signerRecord, text);
      return retained;
    }),
    read: F(id => { assert.equal(id, paymentId); return retained; }),
    assertCurrent: F(() => { assert.equal(closed, false); }),
  });
  const client = F({
    prepareOriginalFunding: F(async original => {
      assert.deepEqual(original, commands[0].input);
      assert.equal(JSON.parse(raw).reservations[0].status, 'RESERVED');
      return F({ phase: 'AWAITING_INDEPENDENT_PINS', packet });
    }),
    commitOriginalFunding: F(async ({ expectedPins }) => {
      assert.deepEqual(expectedPins, packet.expectedPins);
      funding = writer(selection);
      assert.equal(funding.load(), null);
      const prepared = funding.prepareWithOriginalPaymentCheckpoint({
        pair: packet.pair, serializedCheckpoint: packet.serializedCheckpoint, expectedPins,
      });
      assert.equal(prepared.status, 'PREPARED');
      return F({ phase: 'LOCAL_STORE_READBACK_MATCHED', transactionHash: packet.transactionHash });
    }),
    submitOriginalFunding: F(async ({ expectedPins }) => {
      submissions++;
      assert.deepEqual(expectedPins, packet.expectedPins);
      assert.equal(funding.fenceAttempt('PREPARED').status, 'ATTEMPT_FENCED');
      assert.equal(activate().grantId, commands[3].input.selectedGrantId);
      const bound = funding.finishAttempt('BOUND');
      assert.equal(bound.revision, 3);
      assert.equal(bound.ambiguityLatched, false);
      funding.close();
      funding = null;
      return F({ phase: 'FUNDING_INTAKE_BOUND', fundingIntakeStatus: 'BOUND', transactionHash: packet.transactionHash });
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
      await owner.submitOriginal(original, async data =>
        JSON.stringify({ ok: true, resultCode: await dispatch(JSON.parse(data.originalRequestJson)) }));
    }),
    inspect: F(() => F({ held: false, lifecycle: closed ? 'CLOSED' : 'OPEN' })),
    close: F(async () => {
      if (closed) return;
      try { await owner?.close(); } finally { store?.close(); funding?.close(); }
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
    const firstCode = await runExchange(root, bootstrap.limits, input, replies, codes);
    // One absence check and one readback per original, then one replay read.
    assert.deepEqual([submissions, queries, historyReads], [1, 1, 201]);
    const budget = JSON.parse(raw);
    assert.equal(budget.revision, 2);
    assert.equal(budget.reservations.length, 1);
    assert.equal(budget.reservations[0].paymentId, paymentId);
    assert.equal(budget.reservations[0].status, 'SPENT');
    const recorded = product.inspect().recordedServiceResults;
    assert.deepEqual([recorded.submissionCallbacksEntered, recorded.recordedResults, recorded.replaysReturned], [100, 101, 1]);
    assert.equal(owner.snapshot().counts.dispatchCalls, 100);
    assert.equal(owner.snapshot().counts.callbackCompletions, 100);
    assert.equal(trace.filter(step => typeof step === 'string' && step.startsWith('insert ')).length, 300);
    assert.equal(lastRead.original.originalRequestJson, commands[4].input.originalRequestJson);
    assert.equal(lastRead.responseObservation.resultCode, firstCode);
    return { firstCode, read: F(readFundingAndHistory), trace, reopenWriter: () => writer(selection).close() };
  } finally { bootstrap.release(); }
}
