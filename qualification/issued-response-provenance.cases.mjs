// The buyer sees declared funding and memory records. A correctly bound
// local observation alone cannot establish which execution produced it.
import assert from 'node:assert/strict';
import { recordedResultFixture } from './api-credit-recorded-result.fixture.mjs';
import { providerHistory } from './api-credit-recorded-result-inspection.fixture.mjs';
import { purchaseExpectationFixture } from './api-credit-purchase-expectation.fixture.mjs';
import { ISSUED_RECEIPT_COST_POLICY, issuedExecutionReceiptCode } from '../src/service-credit-execution-receipt.js';
import { validateApiCreditRecordedResponseBinding } from '../src/api-credit-recorded-service-result.js';

function code(i) {
  return issuedExecutionReceiptCode('sha256:' + i.toString(16).padStart(64, '0'));
}
function fixture(executeRequest, { nonDp = true, issued = true } = {}) {
  const purchase = purchaseExpectationFixture(issued ? p => { p.offer.costPolicyId = ISSUED_RECEIPT_COST_POLICY; } : null);
  return recordedResultFixture({ purchase, providerHistory, nonDp, executeRequest, requestBudget: 100 });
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
