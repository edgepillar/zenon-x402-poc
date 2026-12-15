// The buyer sees declared funding and memory records. A correctly bound
// local observation alone cannot establish which execution produced it.
import assert from 'node:assert/strict';
import { deferred, firstServiceRecoveryProfile, recordedResultFixture } from './api-credit-recorded-result.fixture.mjs';
import { prepareApiCreditStoppedServiceRecoveryInputs as stopped,
  prepareApiCreditInterruptedServiceRecoveryInputs as interrupted,
  prepareApiCreditRefusedServiceRecoveryInputs as selectRefused } from '../src/api-credit-prepare-service-recovery.js';
import { providerHistory } from './api-credit-recorded-result-inspection.fixture.mjs';
import { purchaseExpectationFixture } from './api-credit-purchase-expectation.fixture.mjs';
import { ISSUED_RECEIPT_COST_POLICY, issuedExecutionReceiptCode } from '../src/service-credit-execution-receipt.js';
import { isRecordedServiceWindowRefusal, limitIssuedServiceDispatches, validateApiCreditRecordedResponseBinding } from '../src/api-credit-recorded-service-result.js';
import { purchasedGrantHandoffFixture } from './purchased-grant-handoff.fixture.mjs';
import { isApiCreditServiceWindowRefusal } from '../src/api-credit-funding-grant-recovery-application.js';
import { bindSdk105ApiCreditProductLifecycle, bindSdk105ApiCreditProductLifecycleWithRecordedResults } from '../src/zenon/sdk105-api-credit-product-profile.js';
import { encodeBuyerApiCreditCommand } from '../src/buyer-original-funding-command.js';
import { apiCreditOperatorDataFixtures as operators } from './api-credit-operator.behavior.mjs';
import { decodeNonDpApiCreditOperatorBootstrap } from '../src/api-credit-operator-bootstrap.js';
import { canonicalJson } from '../src/canonical.js';

function code(i) {
  return issuedExecutionReceiptCode('sha256:' + i.toString(16).padStart(64, '0'));
}
function fixture(executeRequest, { nonDp = true, issued = true, units = 100, requestBudget = 100, startBudget } = {}) {
  const purchase = purchaseExpectationFixture(p => {
    if (issued) p.offer.costPolicyId = ISSUED_RECEIPT_COST_POLICY;
    p.terms.totalUnits = units;
  });
  return recordedResultFixture({ purchase, providerHistory, nonDp, executeRequest, requestBudget, startBudget });
}
async function held(r, owner, request, completed) {
  await assert.rejects(owner.submitOriginal(request), { code: 'UNKNOWN' });
  const view = owner.inspect().recordedServiceResults;
  assert.equal(view.held, true);
  assert.equal(view.recordedResults, completed);
  const reads = r.reads, count = r.submissions, before = r.h.model.exportState();
  await assert.rejects(owner.submitOriginal(request), { code: 'INPUT_OR_UNAVAILABLE' });
  await assert.rejects(owner.submitOriginal(r.request('later')), { code: 'INPUT_OR_UNAVAILABLE' });
  assert.equal(r.reads, reads);
  assert.deepEqual(r.h.model.exportState(), before);
  assert.deepEqual([r.submissions, r.reserves, r.begins, r.completes], [count, count, count, count]);
}

export function checkIssuedResponses(check) {
  for (const nonDp of [false, true]) {
    for (const [consumed, held] of [[99, 0], [99, 1], [100, 0]]) {
      const mode = nonDp ? 'non-dp' : 'dp';
      check(`issued-handoff-${mode}-${consumed}-consumed-${held}-held`, async () => {
        const purchase = purchaseExpectationFixture(p => { p.offer.costPolicyId = ISSUED_RECEIPT_COST_POLICY; });
        const f = purchasedGrantHandoffFixture({
          nonDp, purchase, providerHistory, requestBudget: 128, executeRequest: () => code(101),
          history(s, reply) {
            const { availableUnits, heldUnits, consumedUnits } = s.h.model.getGrant(s.h.grant.grantId);
            return Object.freeze({ ...reply, record: Object.freeze({ ...reply.record, availableUnits, heldUnits, consumedUnits }) });
          },
        });
        const { h, r } = f;
        try {
          await f.fund();
          const first = r.request('prior.1');
          // One grant, some prior provider work and just one locally retained response.
          for (let i = 1; i <= consumed + held; i++) {
            const input = r.request('prior.' + i);
            const key = { grantId: input.grantId, requestId: input.requestId };
            h.model.reserveRequest(JSON.parse(input.originalRequestJson));
            if (i > consumed) continue;
            h.model.beginExecution(key);
            h.model.completeExecution({ ...key, cachedResult: {
              statusCode: 200, contentType: 'application/json', resultCode: code(i),
            } });
          }
          r.records.set(first.requestId, r.recordForPayment(first, h.f.candidate.accountBlock.hash, {}, code(1)));
          await f.handoff();
          const available = 100 - consumed - held;
          assert.equal(f.lastOutput.history.record.availableUnits, available);
          assert.equal((await f.root.submitOriginal(first)).replayed, true);
          const other = r.bind();
          if (available) {
            const last = r.request('last', { maxCostUnits: 3 });
            assert.equal((await other.submitOriginal(last)).newDispatchRequested, true);
            assert.equal((await f.root.submitOriginal(last)).replayed, true);
          }
          const before = h.model.exportState(), spending = h.raw();
          // A second observation cannot replenish this reader family's allowance.
          limitIssuedServiceDispatches(other.submitOriginal, 100);
          const next = r.request('extra'), denied = f.root.submitOriginal(next);
          await assert.rejects(denied);
          assert.equal(r.submissions, available, 'unexpected submission after the last available unit');
          assert.equal(isApiCreditServiceWindowRefusal(next, denied), true);
          assert.equal(f.root.inspect().held, false);
          await assert.rejects(r.bind().submitOriginal(next), { code: 'SERVICE_UNITS_EXHAUSTED' });
          assert.equal((await f.root.replayOriginal(first)).resultCode, code(1));
          assert.equal((await other.submitOriginal(first)).replayed, true);
          assert.deepEqual([r.submissions, r.starts, r.reserves, r.completes], Array(4).fill(available));
          assert.deepEqual([h.counts.funding, h.counts.grants, f.queries], [1, 1, 1]);
          assert.equal(h.raw(), spending);
          assert.deepEqual(h.model.exportState(), before);
          const grant = h.model.getGrant(first.grantId);
          assert.deepEqual([grant.availableUnits, grant.heldUnits, grant.consumedUnits], [0, held, consumed + available]);
        } finally { await f.cleanup(); }
      });
    }
  }

  check('issued-handoff-cannot-apply-a-partial-balance-to-an-unrecognized-reader', async () => {
    const purchase = purchaseExpectationFixture(p => { p.offer.costPolicyId = ISSUED_RECEIPT_COST_POLICY; });
    const f = purchasedGrantHandoffFixture({
      nonDp: true, purchase, providerHistory,
      history: (_, reply) => Object.freeze({ ...reply, record: Object.freeze({
        ...reply.record, availableUnits: 99, heldUnits: 1,
      }) }),
      wrapDeclaredApplication: (_, app) => Object.freeze({ ...app,
        submitOriginal: Object.freeze(input => app.submitOriginal(input)),
      }),
    });
    try {
      await f.fund();
      await assert.rejects(f.handoff());
      assert.equal(f.root.inspect().held, true);
      assert.deepEqual([f.queries, f.queryCloses, f.handoffs, f.r.submissions], [1, 1, 0, 0]);
    } finally { await f.cleanup(); }
  });

  check('issued-handoff-budget-is-local-to-one-reader-family', async () => {
    const a = fixture(() => code(1)), b = fixture(() => code(1));
    try {
      await a.start();
      await b.start();
      const restrict = units => limitIssuedServiceDispatches(a.root.submitOriginal, units);
      for (const value of [-1, -0, NaN, 0.5, '0', null]) assert.throws(() => restrict(value));
      restrict(0);
      await assert.rejects(a.bind().submitOriginal(a.request()), { code: 'SERVICE_UNITS_EXHAUSTED' });
      assert.equal((await b.root.submitOriginal(b.request())).resultCode, code(1));
      assert.deepEqual([a.submissions, b.submissions], [0, 1]);
    } finally { await a.cleanup(); await b.cleanup(); }
  });

  check('issued-response-rejects-a-reused-receipt-on-fresh-readback', async () => {
    const r = fixture(() => code(1));
    try {
      await r.start();
      const first = await r.root.submitOriginal(r.request('first'));
      assert.equal(first.resultCode, code(1));
      assert.equal((await r.root.submitOriginal(r.request('first'))).replayed, true);
      const second = r.request('second');
      await held(r, r.root, second, 2);
      assert.equal(r.submissions, 2);
      const row = r.records.get(second.requestId);
      validateApiCreditRecordedResponseBinding(row.original, row.funding, row.dispatchIntent, row.responseObservation);
      assert.equal(row.responseObservation.resultCode, first.resultCode);
    } finally { await r.cleanup(); }
  });

  async function duplicateAfterRebind(conflict) {
    const r = fixture(row => code(row.requestId === 'first' ? 1 : 2), { nonDp: false });
    let rebound;
    try {
      await r.start();
      const first = r.request('first'), second = r.request('second');
      for (const input of [first, second]) await r.root.submitOriginal(input);
      const old = r.records.get(second.requestId);
      const row = r.recordForPayment(second, old.funding.paymentHash, {}, code(1));
      validateApiCreditRecordedResponseBinding(row.original, row.funding, row.dispatchIntent, row.responseObservation);
      r.records.set(second.requestId, row);
      rebound = r.bind();
      if (conflict) {
        await assert.rejects(rebound.submitOriginal(r.request('first', { maxCostUnits: 2 })), { code: 'ORIGINAL_CONFLICT' });
      } else {
        assert.equal((await rebound.submitOriginal(first)).replayed, true);
      }
      await held(r, rebound, second, conflict ? 0 : 1);
      assert.equal(rebound.inspect().recordedServiceResults.submissionCallbacksEntered, 0);
      assert.equal(r.submissions, 2);
    } finally {
      if (rebound) await rebound.close().catch(() => {});
      await r.cleanup();
    }
  }
  check('issued-response-refuses-a-duplicate-across-two-replayed-originals', () => duplicateAfterRebind(false));
  check('issued-response-refuses-a-duplicate-after-first-conflict', () => duplicateAfterRebind(true));

  check('issued-response-requires-canonical-execution-receipt-codes', async () => {
    for (const invalid of ['api.completed', code(1).slice(0, -1), 'sha256:' + 'A'.repeat(64)]) {
      const r = fixture(() => invalid);
      try {
        await r.start();
        await held(r, r.root, r.request(), 0);
        assert.equal(r.submissions, 1);
        assert.equal(r.records.get('request.1').responseObservation.resultCode, invalid);
      } finally { await r.cleanup(); }
    }
  });

  check('issued-response-preserves-100-distinct-receipts-and-exact-replays', async () => {
    let executions = 0;
    const r = fixture(() => code(++executions));
    try {
      await r.start();
      for (let i = 1; i <= 100; i++) {
        const value = await r.root.submitOriginal(r.request('item.' + i));
        assert.equal(value.resultCode, code(i));
        assert.equal(value.replayed, false);
      }
      for (let i = 100; i >= 1; i--) {
        const value = await r.root.submitOriginal(r.request('item.' + i));
        assert.equal(value.resultCode, code(i));
        assert.equal(value.replayed, true);
        assert.equal(value.newDispatchRequested, false);
      }
      assert.deepEqual([r.h.counts.funding, r.h.counts.grants, r.submissions, executions], [1, 1, 100, 100]);
      assert.equal(r.h.model.getGrant(r.h.grant.grantId).consumedUnits, 100);
      assert.equal(r.root.inspect().recordedServiceResults.replaysReturned, 100);
    } finally { await r.cleanup(); }
  });

  for (const units of [100, 101]) {
    check('issued-response-stops-at-' + units + '-units-with-spare-custody', async () => {
      let executions = 0;
      const r = fixture(() => code(++executions), { requestBudget: 128, units });
      try {
        await r.start();
        const first = r.request('item.1', { maxCostUnits: 3 });
        const original = await r.root.submitOriginal(first);
        assert.equal((await r.root.replayOriginal(first)).responseJson, original.responseJson);
        for (let i = 2; i <= units; i++) await r.root.submitOriginal(r.request('item.' + i));
        const before = r.h.model.exportState(), spending = r.h.raw(), reads = r.reads;
        const grant = r.h.model.getGrant(r.h.grant.grantId);
        assert.deepEqual([grant.availableUnits, grant.heldUnits, grant.consumedUnits], [0, 0, units]);
        await assert.rejects(r.root.submitOriginal(r.request('extra')), { code: 'SERVICE_UNITS_EXHAUSTED' });
        assert.equal(r.reads, reads);
        for (const read of [r.root.submitOriginal, r.root.replayOriginal]) {
          const replay = await read(first);
          assert.equal(replay.responseJson, original.responseJson);
          assert.equal(replay.replayed, true);
          assert.equal(replay.newDispatchRequested, false);
        }
        assert.equal(r.reads, reads + 2);
        assert.deepEqual([r.submissions, r.reserves, r.begins, executions, r.completes],
          [units, units, units, units, units]);
        assert.deepEqual([r.h.counts.funding, r.h.counts.grants], [1, 1]);
        assert.equal(r.root.inspect().held, false);
        assert.deepEqual(r.h.model.exportState(), before);
        assert.equal(r.h.raw(), spending);
        await r.root.close();
      } finally { await r.cleanup(); }
    });
  }

  check('issued-response-spare-units-never-expand-custody', async () => {
    const r = fixture(row => code(Number(row.requestId)), { units: 101, requestBudget: 100 });
    try {
      await r.start();
      for (let i = 1; i <= 100; i++) await r.root.submitOriginal(r.request(String(i)));
      const reads = r.reads;
      // Neither the public error nor a different grant proves this refusal.
      const foreign = r.request('101', { grantId: 'another.grant' });
      const wrong = r.root.submitOriginal(foreign);
      await assert.rejects(wrong, { code: 'INPUT_OR_UNAVAILABLE' });
      assert.equal(isRecordedServiceWindowRefusal(foreign, wrong), false);
      const next = r.request('101');
      const read = r.root.replayOriginal(next);
      await assert.rejects(read, { code: 'INPUT_OR_UNAVAILABLE' });
      assert.equal(isRecordedServiceWindowRefusal(next, read), false);
      const submit = r.root.submitOriginal(next);
      await assert.rejects(submit, { code: 'INPUT_OR_UNAVAILABLE' });
      assert.equal(isRecordedServiceWindowRefusal(next, submit), true);
      assert.equal(isRecordedServiceWindowRefusal(r.request('101'), submit), false);
      assert.equal(isRecordedServiceWindowRefusal(next, read), false);
      assert.equal(r.reads, reads);
      assert.equal(r.submissions, 100);
      assert.equal(r.h.model.getGrant(r.h.grant.grantId).availableUnits, 1);
      assert.equal((await r.root.replayOriginal(r.request('1'))).resultCode, code(1));
      await r.root.close();
    } finally { await r.cleanup(); }
  });

  check('issued-response-counts-rebound-history-and-a-conflicting-original-once', async () => {
    const r = fixture(row => code(Number(row.requestId)), { requestBudget: 128, nonDp: false });
    let rebound;
    try {
      await r.start();
      for (let i = 1; i <= 100; i++) await r.root.submitOriginal(r.request(String(i)));
      rebound = r.bind();
      await assert.rejects(rebound.submitOriginal(r.request('1', { maxCostUnits: 2 })), { code: 'ORIGINAL_CONFLICT' });
      for (let i = 2; i <= 100; i++) await rebound.replayOriginal(r.request(String(i)));
      const reads = r.reads;
      await assert.rejects(rebound.submitOriginal(r.request('101')), { code: 'SERVICE_UNITS_EXHAUSTED' });
      assert.equal(r.reads, reads);
      assert.equal((await rebound.replayOriginal(r.request('1'))).resultCode, code(1));
      assert.equal(rebound.inspect().recordedServiceResults.submissionCallbacksEntered, 0);
      assert.equal(r.submissions, 100);
      r.records.delete('1');
      await assert.rejects(rebound.submitOriginal(r.request('1')), { code: 'UNKNOWN' });
      assert.equal(rebound.inspect().held, true);
      assert.equal(r.submissions, 100);
    } finally {
      if (rebound) await rebound.close().catch(() => {});
      await r.cleanup();
    }
  });

  check('issued-response-live-readers-enforce-one-purchase-across-100-calls', async () => {
    const r = fixture(row => code(Number(row.requestId)), { requestBudget: 128 });
    try {
      const second = r.bind();
      await r.start();
      const receipts = [];
      for (let i = 1; i <= 100; i++) {
        const buyer = i % 2 ? r.root : second;
        receipts.push(await buyer.submitOriginal(r.request(String(i))));
      }
      const before = r.h.model.exportState(), spending = r.h.raw();
      const readers = [r.root, second, r.bind()];
      for (const buyer of readers) {
        const input = r.request('101'), refused = buyer.submitOriginal(input);
        await assert.rejects(refused, { code: 'SERVICE_UNITS_EXHAUSTED' });
        assert.equal(isRecordedServiceWindowRefusal(input, refused), true);
      }
      assert.equal(r.reads, 200);
      for (let i = 0; i < readers.length; i++) {
        const buyer = readers[i], id = [2, 1, 100][i];
        const response = await buyer.submitOriginal(r.request(String(id)));
        assert.deepEqual(response, { ...receipts[id - 1], replayed: true, newDispatchRequested: false });
        const view = buyer.inspect().recordedServiceResults;
        assert.deepEqual([view.submissionCallbacksEntered, view.replaysReturned, view.held], [i === 2 ? 0 : 50, 1, false]);
      }
      assert.deepEqual([r.h.counts.funding, r.h.counts.grants, r.reads, r.starts, r.reserves, r.completes], [1, 1, 203, 100, 100, 100]);
      assert.deepEqual(r.h.model.exportState(), before);
      assert.equal(r.h.raw(), spending);
      assert.equal(r.h.model.getGrant(r.h.grant.grantId).availableUnits, 0);
      await second.close();
    } finally { await r.cleanup(); }
  });

  check('live-input-exact-replay-at-full-capacity-across-readers', async () => {
    const r = fixture(row => code(Number(row.requestId)));
    try {
      await r.start();
      const original = r.request('1'), first = await r.root.submitOriginal(original);
      for (let i = 2; i <= 100; i++) await r.root.submitOriginal(r.request(String(i)));
      const view = r.bind(), state = r.h.model.exportState(), spending = r.h.raw();
      const other = r.request('1', {}, 'OTHER_DECLARED_PUBLIC_BYTES');
      for (const buyer of [r.root, view]) {
        await assert.rejects(buyer.submitOriginal(other), { code: 'ORIGINAL_CONFLICT' });
        await assert.rejects(buyer.replayOriginal(other), { code: 'ORIGINAL_CONFLICT' });
        assert.equal(buyer.inspect().recordedServiceResults.held, false);
      }
      assert.equal(view.inspect().recordedServiceResults.recordedResults, 0);
      assert.deepEqual(await view.replayOriginal(original), { ...first, replayed: true, newDispatchRequested: false });
      assert.deepEqual([r.reads, r.starts, r.reserves, r.completes], [205, 100, 100, 100]);
      assert.deepEqual(r.h.model.exportState(), state);
      assert.equal(r.h.raw(), spending);
    } finally { await r.cleanup(); }
  });

  check('live-input-first-conflict-does-not-select-a-header-for-stored-history', async () => {
    const r = fixture(() => code(2), { nonDp: false });
    try {
      await r.start();
      const original = r.request('one'), hash = r.h.packet.expectedPins.binding.paymentHash;
      r.records.set('one', r.recordForPayment(original, hash, {}, code(1)));
      await assert.rejects(r.root.submitOriginal(r.request('one', { maxCostUnits: 2 })), { code: 'ORIGINAL_CONFLICT' });
      const reader = r.bind();
      assert.equal((await reader.replayOriginal(original)).resultCode, code(1));
      await assert.rejects(r.root.replayOriginal(r.request('one', {}, 'OTHER_DECLARED_PUBLIC_BYTES')),
        { code: 'ORIGINAL_CONFLICT' });
      assert.equal((await r.root.submitOriginal(original)).replayed, true);
      assert.deepEqual([r.reads, r.starts, r.submissions], [4, 0, 0]);
    } finally { await r.cleanup(); }
  });

  check('live-input-missing-history-takes-priority-over-caller-conflict', async () => {
    const r = fixture(() => code(1));
    try {
      await r.start();
      await r.root.submitOriginal(r.request('one'));
      r.onRead = () => null;
      await assert.rejects(r.bind().replayOriginal(r.request('one', {}, 'OTHER_DECLARED_PUBLIC_BYTES')),
        { code: 'UNKNOWN' });
      assert.equal(r.root.inspect().held, true);
      assert.deepEqual([r.reads, r.starts, r.completes], [3, 1, 1]);
    } finally { await r.cleanup(); }
  });

  check('live-input-captures-the-submitted-value-before-caller-mutation', async () => {
    const r = fixture(() => 'api.completed', { issued: false });
    try {
      await r.start();
      const input = r.request('one'), original = { ...input };
      const pending = r.root.submitOriginal(input);
      input.authorizationHeader = r.request('one', {}, 'OTHER_DECLARED_PUBLIC_BYTES').authorizationHeader;
      assert.equal((await pending).replayed, false);
      await assert.rejects(r.bind().submitOriginal(input), { code: 'ORIGINAL_CONFLICT' });
      assert.equal((await r.root.replayOriginal(original)).replayed, true);
      assert.deepEqual([r.reads, r.starts, r.completes], [4, 1, 1]);
    } finally { await r.cleanup(); }
  });

  check('issued-response-first-missing-row-after-rebind-cannot-start-again', async () => {
    const r = fixture(() => code(1));
    try {
      await r.start();
      const input = r.request();
      await r.root.submitOriginal(input);
      const state = r.h.model.exportState();
      r.onRead = () => null;
      const second = r.bind();
      await assert.rejects(second.submitOriginal(input), { code: 'UNKNOWN' });
      assert.deepEqual([r.reads, r.submissions, r.starts], [3, 1, 1]);
      r.onRead = null;
      for (const buyer of [r.root, second, r.bind()]) {
        assert.equal(buyer.inspect().held, true);
        await assert.rejects(buyer.submitOriginal(r.request('next')), { code: 'INPUT_OR_UNAVAILABLE' });
      }
      assert.equal(r.reads, 3);
      assert.deepEqual(r.h.model.exportState(), state);
    } finally { await r.cleanup(); }
  });

  check('issued-response-receipts-remain-distinct-between-live-readers', async () => {
    const r = fixture(() => code(1), { nonDp: false });
    try {
      await r.start();
      const second = r.bind();
      await r.root.submitOriginal(r.request('one'));
      await held(r, second, r.request('two'), 0);
      assert.equal(r.root.inspect().held, true);
      assert.deepEqual([r.submissions, r.starts, r.completes], [2, 2, 2]);
    } finally { await r.cleanup(); }
  });

  check('issued-response-live-readers-share-one-inflight-call-and-close', async () => {
    const r = fixture(() => code(1));
    const entered = deferred(), finish = deferred();
    try {
      await r.start();
      r.onSubmit = () => { entered.resolve(); return finish.promise; };
      const first = r.root.submitOriginal(r.request('one'));
      await Promise.race([entered.promise, first]);
      const second = r.bind();
      try {
        assert.equal(second.inspect().recordedServiceResults.active, true);
        await assert.rejects(second.submitOriginal(r.request('two')), { code: 'INPUT_OR_UNAVAILABLE' });
        assert.deepEqual([r.reads, r.starts], [1, 1]);
      } finally { finish.resolve(); await first; }
      const replay = await second.replayOriginal(r.request('one'));
      assert.equal(replay.replayed, true);
      const close = second.close();
      assert.equal(r.root.close(), close);
      await close;
      assert.equal(r.bind().inspect().recordedServiceResults.closed, true);
      assert.deepEqual([r.starts, r.completes], [1, 1]);
    } finally { finish.resolve(); await r.cleanup(); }
  });

  check('issued-response-first-conflict-on-stored-history-binds-all-readers', async () => {
    const r = fixture(() => code(2));
    try {
      await r.start();
      const first = r.request('one'), hash = r.h.packet.expectedPins.binding.paymentHash;
      // Existing observations are declared before any reader sees either row.
      r.records.set('one', r.recordForPayment(first, hash, {}, code(1)));
      const second = r.request('two');
      r.records.set('two', r.recordForPayment(second, hash, {}, code(1)));
      const peer = r.bind();
      await assert.rejects(r.root.replayOriginal(r.request('one', { maxCostUnits: 2 })), { code: 'ORIGINAL_CONFLICT' });
      await assert.rejects(peer.replayOriginal(second), { code: 'UNKNOWN' });
      assert.equal(r.root.inspect().held, true);
      assert.deepEqual([r.reads, r.starts, r.submissions], [2, 0, 0]);
    } finally { await r.cleanup(); }
  });

  check('issued-response-close-from-another-reader-cannot-publish-a-late-result', async () => {
    const r = fixture(() => code(1));
    const entered = deferred(), finish = deferred();
    try {
      await r.start();
      r.onSubmit = () => { entered.resolve(); return finish.promise; };
      const first = r.root.submitOriginal(r.request('one'));
      await Promise.race([entered.promise, first]);
      const second = r.bind();
      const stop = second.close();
      const pending = Promise.all([
        assert.rejects(first, { code: 'UNKNOWN' }),
        assert.rejects(stop, { code: 'CLOSE_UNKNOWN' }),
      ]);
      finish.resolve();
      await pending;
      for (const owner of [r.root, second, r.bind()]) {
        assert.equal(owner.close(), stop);
        const view = owner.inspect().recordedServiceResults;
        assert.deepEqual([view.held, view.closed, view.active, view.recordedResults], [true, true, false, 0]);
      }
      assert.deepEqual([r.starts, r.h.counts.stops], [1, 1]);
    } finally { finish.resolve(); await r.cleanup(); }
  });

  check('issued-response-binding-cannot-replace-profile-or-reader', async () => {
    const r = fixture(() => code(1)), other = fixture(() => code(1));
    try {
      await r.start();
      let reads = 0;
      const replacement = Object.freeze(key => { reads++; return r.readState(key); });
      for (const [profile, read] of [[r.profile, replacement], [other.profile, r.readState]]) {
        assert.throws(() => bindSdk105ApiCreditProductLifecycleWithRecordedResults(r.base, profile, read),
          /SDK105_API_CREDIT_PRODUCT_PROFILE/);
      }
      const input = r.request();
      const result = await r.root.submitOriginal(input);
      assert.equal((await r.bind().replayOriginal(input)).responseJson, result.responseJson);
      assert.deepEqual([reads, r.reads, r.submissions], [0, 3, 1]);
    } finally { await r.cleanup(); await other.cleanup(); }
  });

  check('issued-response-independent-buyers-isolate-identical-receipts', async () => {
    const a = fixture(() => code(1)), b = fixture(() => code(1));
    try {
      await a.start();
      await b.start();
      for (const buyer of [a, b]) {
        const result = await buyer.root.submitOriginal(buyer.request('same'));
        assert.equal(result.replayed, false);
        assert.equal(result.resultCode, code(1));
      }
      await a.bind().close();
      assert.equal((await b.bind().replayOriginal(b.request('same'))).replayed, true);
      assert.deepEqual([a.starts, b.starts], [1, 1]);
    } finally { await a.cleanup(); await b.cleanup(); }
  });

  check('issued-response-service-starts-survive-rebinding-and-preserve-replay', async () => {
    const r = fixture(row => code(Number(row.requestId)), { units: 102, requestBudget: 128, startBudget: 100 });
    let rebound;
    try {
      await r.start();
      const first = r.request('1');
      const initial = await r.root.submitOriginal(first);
      for (let i = 2; i <= 100; i++) await r.root.submitOriginal(r.request(String(i)));
      const before = r.h.model.exportState(), spending = r.h.raw();
      rebound = r.bind();
      const extra = r.request('101');
      const refused = rebound.submitOriginal(extra);
      await assert.rejects(refused, { code: 'SERVICE_STARTS_EXHAUSTED' });
      assert.equal(isRecordedServiceWindowRefusal(extra, refused), true);
      assert.equal(rebound.inspect().recordedServiceResults.submissionCallbacksEntered, 0);
      for (const read of [rebound.submitOriginal, rebound.replayOriginal]) {
        const replay = await read(first);
        assert.equal(replay.responseJson, initial.responseJson);
        assert.equal(replay.newDispatchRequested, false);
      }
      assert.deepEqual([r.reads, r.submissions, r.starts, r.records.size], [203, 100, 100, 100]);
      assert.deepEqual(r.h.model.exportState(), before);
      assert.equal(r.h.raw(), spending);
      await rebound.close();
      rebound = null;
    } finally {
      if (rebound) await rebound.close().catch(() => {});
      await r.cleanup();
    }
  });

  async function unaccountedStart(completed, startBudget, operation, nonDp) {
    const r = fixture(row => code(Number(row.requestId)), { units: 128, requestBudget: 128, startBudget, nonDp });
    try {
      await r.start();
      for (let i = 1; i <= completed; i++) await r.root.submitOriginal(r.request(String(i)));
      const before = r.h.model.exportState(), spending = r.h.raw(), reads = r.reads;
      assert.equal(r.starts, completed);
      // The transport reports a start outside any call by this reader family.
      r.starts++;
      const next = operation === 'replayOriginal' ? r.bind() : r.root;
      const input = r.request(operation === 'replayOriginal' ? '1' : String(completed + 1));
      const pending = next[operation](input);
      await assert.rejects(pending, { code: 'INPUT_OR_UNAVAILABLE' });
      assert.equal(isRecordedServiceWindowRefusal(input, pending), false);
      assert.equal(next.inspect().recordedServiceResults.held, true);
      assert.equal(r.root.inspect().held, true);
      // A later matching sample cannot clear a gap or start new work.
      r.starts = completed;
      await assert.rejects(r.bind().submitOriginal(r.request('1')), { code: 'INPUT_OR_UNAVAILABLE' });
      assert.equal(r.reads, reads);
      assert.deepEqual([r.submissions, r.reserves, r.begins, r.completes, r.records.size],
        [completed, completed, completed, completed, completed]);
      assert.deepEqual(r.h.model.exportState(), before);
      assert.equal(r.h.raw(), spending);
    } finally { await r.cleanup(); }
  }
  check('issued-response-unaccounted-start-cannot-certify-transport-exhaustion',
    () => unaccountedStart(99, 100, 'submitOriginal', true));
  check('issued-response-unaccounted-start-stops-before-spending-spare-capacity',
    () => unaccountedStart(1, 100, 'submitOriginal', false));
  check('issued-response-unaccounted-start-blocks-replay-after-100-originals',
    () => unaccountedStart(100, 128, 'replayOriginal', true));

  check('issued-response-first-observed-starts-survive-rebinding-without-reset', async () => {
    const r = fixture(() => code(1));
    try {
      await r.start();
      r.starts = 99;
      const original = r.request('first');
      const result = await r.root.submitOriginal(original);
      const other = r.bind();
      assert.deepEqual(await other.replayOriginal(original), { ...result, replayed: true, newDispatchRequested: false });
      const extra = r.request('extra'), refused = other.submitOriginal(extra);
      await assert.rejects(refused, { code: 'SERVICE_STARTS_EXHAUSTED' });
      assert.equal(isRecordedServiceWindowRefusal(extra, refused), true);
      assert.equal(r.root.inspect().held, false);
      assert.deepEqual([r.starts, r.submissions, r.reserves, r.completes], [100, 1, 1, 1]);
      await other.close();
    } finally { await r.cleanup(); }
  });

  check('issued-response-transport-activity-during-a-miss-stops-admission', async () => {
    const r = fixture(() => code(1));
    try {
      await r.start();
      r.starts = 99;
      r.onRead = value => { r.starts = 100; return value; };
      const extra = r.request('extra');
      const pending = r.root.submitOriginal(extra);
      await assert.rejects(pending, { code: 'UNKNOWN' });
      assert.equal(isRecordedServiceWindowRefusal(extra, pending), false);
      assert.equal(r.root.inspect().held, true);
      assert.deepEqual([r.reads, r.submissions, r.reserves, r.records.size], [1, 0, 0, 0]);
    } finally { await r.cleanup(); }
  });

  check('issued-response-invalid-start-count-cannot-confirm-a-refusal', async () => {
    for (const next of [undefined, -0, 1.5, 101, 98]) {
      const r = fixture(() => code(1));
      try {
        await r.start();
        r.starts = 99;
        r.onRead = value => { r.starts = next; return value; };
        const input = r.request(), operation = r.root.submitOriginal(input);
        await assert.rejects(operation, { code: 'UNKNOWN' });
        assert.equal(isRecordedServiceWindowRefusal(input, operation), false);
        assert.equal(r.root.inspect().held, true);
        assert.deepEqual([r.reads, r.submissions, r.reserves], [1, 0, 0]);
      } finally { await r.cleanup(); }
    }
  });

  check('issued-response-fresh-result-needs-one-start-and-replay-needs-none', async () => {
    for (const delta of [0, 2, 'readback', 'replay']) {
      const r = fixture(() => code(1));
      try {
        await r.start();
        const input = r.request();
        if (delta === 'replay') {
          await r.root.submitOriginal(input);
          r.onRead = value => { r.starts++; return value; };
        } else if (delta === 'readback') {
          r.onRead = value => { if (value !== null) r.starts++; return value; };
        } else r.onSubmit = () => { r.starts = delta; };
        const operation = delta === 'replay' ? r.root.replayOriginal(input) : r.root.submitOriginal(input);
        await assert.rejects(operation, { code: 'UNKNOWN' });
        assert.equal(isRecordedServiceWindowRefusal(input, operation), false);
        assert.equal(r.root.inspect().held, true);
        assert.deepEqual([r.submissions, r.reserves, r.completes, r.records.size], [1, 1, 1, 1]);
        await assert.rejects(r.root.submitOriginal(r.request('other')), { code: 'INPUT_OR_UNAVAILABLE' });
        assert.equal(r.submissions, 1);
      } finally { await r.cleanup(); }
    }
  });

  check('issued-response-command-stops-before-extra-dispatch-and-keeps-the-exact-replay', () => runCommandBoundary(100));
  check('issued-response-command-recovers-full-custody-with-one-unit-left', () => runCommandBoundary(101));
  check('issued-response-command-stops-at-transport-limit-with-spare-units-and-custody',
    () => runCommandBoundary(101, { requestBudget: 128 }));
  check('issued-response-recovers-100-originals-after-status-reads-and-a-refusal',
    () => runCommandBoundary(100, { inspect: true }));
  check('issued-response-command-holds-after-start-gap-before-hundredth-request',
    () => runCommandBoundary(100, { startGap: true }));
  async function runCommandBoundary(units, { requestBudget = 100, inspect = false, startGap = false } = {}) {
    const purchase = purchaseExpectationFixture(p => {
      p.offer.costPolicyId = ISSUED_RECEIPT_COST_POLICY;
      p.terms.totalUnits = units;
    });
    let executions = 0, checkClosing, checkedClosing = false;
    const f = purchasedGrantHandoffFixture({ nonDp: true, purchase, providerHistory, requestBudget, startBudget: 100,
      wrapDeclaredApplication: (_, client) => Object.freeze({ ...client, close: Object.freeze(() => {
        checkClosing?.();
        return client.close();
      }) }),
      executeRequest: () => code(++executions) });
    const { h, r } = f;
    let bootstrap;
    try {
      const data = operators.publicData();
      const funding = data.configuration.fundingOptions;
      funding.expectedPublicKey = funding.materialOptions.publicKey;
      delete funding.materialOptions;
      delete funding.materialWaitMs;
      data.configuration.storeOptions.custodyPolicy.maxRequests = requestBudget;
      data.configuration.serviceOptions.transportOptions.maxRequestStarts = 100;
      data.purchaseExpectationJson = purchase.purchaseExpectationJson;
      data.paymentRequiredHeader = purchase.paymentRequiredHeader;
      const inspections = inspect ? 2 : 0;
      data.limits.maxCommands = 108 + inspections;
      bootstrap = decodeNonDpApiCreditOperatorBootstrap(canonicalJson(data));
      h.root = bindSdk105ApiCreditProductLifecycle(f.root, r.profile);
      const session = await h.open(undefined, bootstrap.limits);
      const serviceLines = [];
      const reject = { message: 'API_CREDIT_SERVICE_RECOVERY_INPUTS_UNAVAILABLE' };
      const firstProfile = () => firstServiceRecoveryProfile(h.handoff(), JSON.parse(serviceLines[0]).input, requestBudget);
      const serviceReplies = () => h.replies.slice(4).filter(row => row.operation !== 'inspect')
        .map(row => canonicalJson(row) + '\n');
      checkClosing = () => {
        assert.throws(() => selectRefused(firstProfile(), serviceLines.slice(0, 102).join(''),
          serviceReplies().join(''), session.retainedResult()), reject);
        checkedClosing = true;
      };
      const send = (id, operation, input = {}) => {
        const line = encodeBuyerApiCreditCommand({ version: 1, id, operation, input });
        if (operation === 'submitService' || operation === 'replayService') serviceLines.push(line);
        h.input.write(line);
      };
      h.onWrite = (reply, done) => {
        if (startGap && reply.id === 's.99') r.starts++;
        if (reply.operation === 'prepare') send('commit', 'commit', {
          expectedPins: h.packet.expectedPins, originalGrantQueryProfile: f.d.text,
        });
        if (reply.operation === 'commit') send('fund', 'submitFunding', { expectedPins: h.packet.expectedPins });
        if (reply.operation === 'submitFunding') send('handoff', 'handoff', h.handoff());
        if (reply.operation === 'handoff') {
          for (let i = 1; i <= 100; i++) send('s.' + i, 'submitService', r.request('item.' + i));
          if (inspect) send('balance', 'inspect');
          send('repeat', 'replayService', r.request('item.1'));
          if (inspect) send('status', 'inspect');
          send('extra', 'submitService', r.request('extra'));
          send('queued', 'submitService', r.request('queued'));
          send('stop', 'close');
        }
        done();
      };
      send('prepare', 'prepare', h.f.input);
      await assert.rejects(session.run(), /run_unknown/);
      const view = session.inspect();
      if (startGap) {
        const retained = session.retainedResult();
        assert.deepEqual([view.commands, h.replies.length, retained.id], [104, 103, 's.99']);
        assert.equal(retained.writeCallbackCompleted, true);
        assert.equal(view.held, true);
        assert.equal(view.serviceUncertainty, 'SUBMISSION');
        assert.equal(view.fundingOutcomeUnknown, false);
        assert.deepEqual([h.counts.funding, h.counts.grants, f.queries], [1, 1, 1]);
        assert.deepEqual([r.reads, r.submissions, executions, r.completes], [198, 99, 99, 99]);
        const grant = h.model.getGrant(h.grant.grantId);
        assert.deepEqual([grant.availableUnits, grant.heldUnits, grant.consumedUnits], [1, 0, 99]);
        // The gap gives no evidence of what started. Do not turn it into
        // a confirmed pre-dispatch refusal for the stopped buyer.
        assert.throws(() => selectRefused(firstProfile(), serviceLines.slice(0, 100).join(''),
          serviceReplies().join(''), retained), reject);
        return;
      }
      assert.deepEqual([view.commands, h.replies.length, session.retainedResult().id],
        [106 + inspections, 105 + inspections, inspect ? 'status' : 'repeat']);
      assert.equal(session.retainedResult().writeCallbackCompleted, true);
      const replay = h.replies.find(row => row.id === 'repeat');
      assert.equal(replay.result.responseJson, h.replies[4].result.responseJson);
      assert.equal(replay.result.replayed, true);
      assert.equal(view.held, true);
      assert.equal(view.currentOwnersClosed, true);
      assert.equal(view.outputOutcomeUnknown, false);
      assert.equal(Object.hasOwn(view, 'serviceUncertainty'), false);
      assert.deepEqual([h.counts.funding, h.counts.grants, f.queries, r.submissions, executions], [1, 1, 1, 100, 100]);
      const grant = h.model.getGrant(h.grant.grantId);
      assert.deepEqual([grant.availableUnits, grant.heldUnits, grant.consumedUnits], [units - 100, 0, 100]);
      // A full transport still permits a local hit, so check history first.
      assert.equal(r.reads, requestBudget > 100 ? 202 : 201);
      assert.deepEqual([r.starts, r.reserves, r.begins, r.completes], [100, 100, 100, 100]);
      assert.equal(checkedClosing, true);
      const profile = firstProfile();
      const issued = serviceLines.slice(0, view.commands - 4 - inspections).join('');
      const replies = serviceReplies();
      const completed = replies.join(''), retained = session.retainedResult();
      // A transcript alone cannot distinguish an unstarted submission from a lost reply.
      assert.throws(() => stopped(profile, issued, completed), reject);
      const prefix = stopped(profile, serviceLines.slice(0, 101).join(''), completed);
      assert.equal(JSON.parse(prefix.recordedHistoryText).requests.length, 100);
      const pair = selectRefused(profile, issued, completed, retained);
      assert.equal(pair.recordedHistoryText, prefix.recordedHistoryText);
      assert.equal(pair.serviceSelectionText, prefix.serviceSelectionText);
      if (inspect) {
        assert.equal(retained.operation, 'inspect');
        assert.equal(retained.line, canonicalJson(h.replies.at(-1)) + '\n');
        assert.throws(() => selectRefused(profile, issued, completed + retained.line, retained), reject);
        assert.throws(() => selectRefused(profile, issued, completed.replace(replies.at(-1), retained.line), retained), reject);
      }
      assert.deepEqual(pair.refusedCommand, { operation: 'submitService', serviceCommandNumber: 102,
        dispatchStarted: false, authority: 'NONE' });
      assert.equal(JSON.stringify(pair), '{}');
      assert.ok(Object.isFrozen(pair) && Object.isFrozen(pair.refusedCommand));
      assert.throws(() => interrupted(profile, issued, completed, retained), reject);
      assert.throws(() => selectRefused(profile, issued, completed, Object.freeze({ ...retained })), reject);
      assert.throws(() => selectRefused(profile, issued.replace('"extra"', '"another"'), completed, retained), reject);
      assert.throws(() => selectRefused(profile, issued + serviceLines.at(-1), completed, retained), reject);
      assert.throws(() => selectRefused(profile, issued, completed.slice(0, -1), retained), reject);
      const swap = ([first, a, b, ...rest]) => [first, b, a, ...rest].join('');
      assert.throws(() => selectRefused(profile, swap(serviceLines.slice(0, 102)), swap(replies), retained), reject);
      // Removing the repeat still leaves the same 100 original receipts.
      assert.throws(() => selectRefused(profile, issued.replace(serviceLines[100], ''), replies.slice(0, -1).join(''), retained), reject);
      assert.equal(r.submissions, 100);
    } finally {
      bootstrap?.release();
      await f.cleanup();
    }
  }

  check('generic-response-retains-shared-non-receipt-result-codes', async () => {
    const r = fixture(() => 'api.completed', { issued: false });
    try {
      await r.start();
      for (const id of ['first', 'second', 'first']) {
        assert.equal((await r.root.submitOriginal(r.request(id))).resultCode, 'api.completed');
      }
      assert.equal(r.submissions, 2);
    } finally { await r.cleanup(); }
  });
}
