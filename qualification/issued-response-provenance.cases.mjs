// The buyer sees declared funding and memory records. A correctly bound
// local observation alone cannot establish which execution produced it.
import assert from 'node:assert/strict';
import { recordedResultFixture } from './api-credit-recorded-result.fixture.mjs';
import { providerHistory } from './api-credit-recorded-result-inspection.fixture.mjs';
import { purchaseExpectationFixture } from './api-credit-purchase-expectation.fixture.mjs';
import { ISSUED_RECEIPT_COST_POLICY, issuedExecutionReceiptCode } from '../src/service-credit-execution-receipt.js';
import { validateApiCreditRecordedResponseBinding } from '../src/api-credit-recorded-service-result.js';
import { purchasedGrantHandoffFixture } from './purchased-grant-handoff.fixture.mjs';
import { bindSdk105ApiCreditProductLifecycle } from '../src/zenon/sdk105-api-credit-product-profile.js';
import { encodeBuyerApiCreditCommand } from '../src/buyer-original-funding-command.js';
import { apiCreditOperatorDataFixtures as operators } from './api-credit-operator.behavior.mjs';
import { decodeNonDpApiCreditOperatorBootstrap } from '../src/api-credit-operator-bootstrap.js';
import { canonicalJson } from '../src/canonical.js';

function code(i) {
  return issuedExecutionReceiptCode('sha256:' + i.toString(16).padStart(64, '0'));
}
function fixture(executeRequest, { nonDp = true, issued = true, units = 100, requestBudget = 100 } = {}) {
  const purchase = purchaseExpectationFixture(p => {
    if (issued) p.offer.costPolicyId = ISSUED_RECEIPT_COST_POLICY;
    p.terms.totalUnits = units;
  });
  return recordedResultFixture({ purchase, providerHistory, nonDp, executeRequest, requestBudget });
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
      await assert.rejects(r.root.submitOriginal(r.request('101')), { code: 'INPUT_OR_UNAVAILABLE' });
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

  check('issued-response-command-stops-before-extra-dispatch-and-keeps-the-exact-replay', async () => {
    const purchase = purchaseExpectationFixture(p => { p.offer.costPolicyId = ISSUED_RECEIPT_COST_POLICY; });
    let executions = 0;
    // At equal limits the buyer still knows the extra call never started.
    const f = purchasedGrantHandoffFixture({ nonDp: true, purchase, providerHistory,
      executeRequest: () => code(++executions) });
    const { h, r } = f;
    let bootstrap;
    try {
      const data = operators.publicData();
      const funding = data.configuration.fundingOptions;
      funding.expectedPublicKey = funding.materialOptions.publicKey;
      delete funding.materialOptions;
      delete funding.materialWaitMs;
      data.configuration.storeOptions.custodyPolicy.maxRequests = 100;
      data.configuration.serviceOptions.transportOptions.maxRequestStarts = 100;
      data.purchaseExpectationJson = purchase.purchaseExpectationJson;
      data.paymentRequiredHeader = purchase.paymentRequiredHeader;
      data.limits.maxCommands = 108;
      bootstrap = decodeNonDpApiCreditOperatorBootstrap(canonicalJson(data));
      h.root = bindSdk105ApiCreditProductLifecycle(f.root, r.profile);
      const session = await h.open(undefined, bootstrap.limits);
      const send = (id, operation, input = {}) => h.input.write(encodeBuyerApiCreditCommand({ version: 1, id, operation, input }));
      h.onWrite = (reply, done) => {
        if (reply.operation === 'prepare') send('commit', 'commit', {
          expectedPins: h.packet.expectedPins, originalGrantQueryProfile: f.d.text,
        });
        if (reply.operation === 'commit') send('fund', 'submitFunding', { expectedPins: h.packet.expectedPins });
        if (reply.operation === 'submitFunding') send('handoff', 'handoff', h.handoff());
        if (reply.operation === 'handoff') {
          for (let i = 1; i <= 100; i++) send('s.' + i, 'submitService', r.request('item.' + i));
          send('repeat', 'replayService', r.request('item.1'));
          send('extra', 'submitService', r.request('extra'));
          send('queued', 'submitService', r.request('queued'));
          send('stop', 'close');
        }
        done();
      };
      send('prepare', 'prepare', h.f.input);
      await assert.rejects(session.run(), /run_unknown/);
      const view = session.inspect();
      assert.deepEqual([view.commands, h.replies.length, session.retainedResult().id], [106, 105, 'repeat']);
      assert.equal(session.retainedResult().writeCallbackCompleted, true);
      assert.equal(h.replies[104].result.responseJson, h.replies[4].result.responseJson);
      assert.equal(h.replies[104].result.replayed, true);
      assert.equal(view.held, true);
      assert.equal(view.currentOwnersClosed, true);
      assert.equal(view.outputOutcomeUnknown, false);
      assert.equal(Object.hasOwn(view, 'serviceUncertainty'), false);
      assert.deepEqual([h.counts.funding, h.counts.grants, f.queries, r.submissions, executions], [1, 1, 1, 100, 100]);
      assert.equal(h.model.getGrant(h.grant.grantId).consumedUnits, 100);
    } finally {
      bootstrap?.release();
      await f.cleanup();
    }
  });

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
