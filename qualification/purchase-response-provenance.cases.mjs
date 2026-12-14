import { checkHandoffResponses } from './handoff-response-provenance.cases.mjs';
import assert from 'node:assert/strict';
import { recordedResultFixture } from './api-credit-recorded-result.fixture.mjs';
import { validateApiCreditRecordedResponseBinding } from '../src/api-credit-recorded-service-result.js';

// A valid row in isolation can still disagree with the fixed purchase or
// another original from this funding. Keep the transaction and reply intact.
async function mismatch(dispatch, { replay, second }) {
  const r = recordedResultFixture({ nonDp: replay, requestBudget: 128 });
  let rebound;
  try {
    await r.start();
    const first = r.request('first'), target = second ? r.request('second') : first;
    const payment = r.h.raw();
    if (second) await r.root.submitOriginal(first);
    if (replay) {
      await r.root.submitOriginal(target);
      r.hydrate();
      rebound = r.bind();
      if (second) assert.equal((await rebound.submitOriginal(first)).replayed, true);
    }
    const owner = rebound ?? r.root;
    const before = r.h.model.exportState();
    const reads = r.reads;
    let changed;
    r.onRead = (row, key) => {
      if (row === null || key.requestId !== target.requestId) return row;
      changed = r.recordForPayment(target, row.funding.paymentHash, dispatch, row.responseObservation.resultCode);
      return changed;
    };
    await assert.rejects(owner.submitOriginal(target), { code: 'UNKNOWN' });
    const original = r.records.get(target.requestId);
    validateApiCreditRecordedResponseBinding(changed.original, changed.funding,
      changed.dispatchIntent, changed.responseObservation);
    assert.deepEqual(changed.original, original.original);
    assert.equal(changed.responseObservation.responseJson, original.responseObservation.responseJson);
    assert.notEqual(changed.responseObservation.checksum, original.responseObservation.checksum);
    assert.equal(r.reads - reads, replay ? 1 : 2);
    if (replay) assert.deepEqual(r.h.model.exportState(), before);

    const view = owner.inspect().recordedServiceResults;
    assert.equal(view.held, true);
    assert.equal(view.recordedResults, second ? 1 : 0);
    assert.equal(view.replaysReturned, replay && second ? 1 : 0);
    r.onRead = null;
    const held = r.h.model.exportState();
    await assert.rejects(owner.submitOriginal(target), { code: 'INPUT_OR_UNAVAILABLE' });
    await assert.rejects(owner.submitOriginal(r.request('later')), { code: 'INPUT_OR_UNAVAILABLE' });
    assert.equal(r.reads - reads, replay ? 1 : 2);
    assert.deepEqual(r.h.model.exportState(), held);
    assert.equal(r.h.raw(), payment);
    const count = second ? 2 : 1;
    assert.deepEqual([r.h.counts.funding, r.h.counts.grants, r.submissions, r.reserves, r.begins, r.completes],
      [1, 1, count, count, count, count]);
    await assert.rejects(owner.close(), { code: 'CLOSE_UNKNOWN' });
  } finally {
    if (rebound) await rebound.close().catch(() => {});
    await r.cleanup();
  }
}

export function checkPurchaseResponses(check) {
  checkHandoffResponses(check);
  for (const replay of [false, true]) {
    const mode = replay ? 'rebound-replay' : 'readback';
    check('purchase-response-rejects-other-challenge-on-first-' + mode, () =>
      mismatch({ challengeHeader: 'other.declared.challenge' }, { replay, second: false }));
    check('purchase-response-rejects-other-capacity-on-first-' + mode, () =>
      mismatch({ maxRequests: replay ? 127 : 129 }, { replay, second: false }));
    check('purchase-response-rejects-other-payment-header-on-first-' + mode, () =>
      mismatch({ paymentHeader: 'other.declared.payment' }, { replay, second: false }));
    check('purchase-response-rejects-payment-drift-across-requests-on-' + mode, () =>
      mismatch({ paymentHeader: 'other.declared.payment' }, { replay, second: true }));
    check('purchase-response-rejects-revision-drift-across-requests-on-' + mode, () =>
      mismatch({ fundingRevision: 4 }, { replay, second: true }));
  }
}
