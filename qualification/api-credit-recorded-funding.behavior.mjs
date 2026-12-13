// A standalone DATA suite keeps the same promise contract as the operator.
// The provider uses the store with memory ports. Payer and transport are declared.
import assert from 'node:assert/strict';
import { Store, configuration, storedEnvelope, useDatabase } from './service-credit-ledger-memory.fixture.mjs';
import { resultInspectionFixture } from './api-credit-recorded-result-inspection.fixture.mjs';

const cases = [];
for (const scenario of ['matched', 'lost response', 'different amount', 'receipt revision changed']) {
  const row = {};
  const fixture = await resultInspectionFixture({
    missingResponse: scenario !== 'matched',
    editProvider({ activation }) {
      if (scenario === 'different amount') activation.amount = '6';
    },
    outcome(receipt, r) {
      const selected = r.backendHandle.getOriginalRequestExecutionSnapshot(JSON.parse(r.input.originalRequestJson));
      if (scenario === 'receipt revision changed') row.envelope = storedEnvelope(r.model.exportState(), r.executionState, 8);
      return Object.freeze({
        ...receipt, originalRequest: selected.request, revision: selected.revision,
        execution: selected.execution, cachedResult: selected.request.cachedResult,
      });
    },
    readFunding(r, grantId, paymentHash) {
      return r.backendHandle.getStoppedFundingSnapshot(grantId, paymentHash);
    },
  });
  const state = fixture.model.exportState();
  const trace = useDatabase({ state, executionState: fixture.executionState, row, revision: 7 });
  const declared = fixture.recordedPorts;
  fixture.recordedPorts = Object.freeze({
    ...declared,
    openBackend: Object.freeze(manifest => {
      fixture.backendHandle = Store.openExistingReadOnly(configuration('original-result', 833n));
      return declared.openBackend(manifest);
    }),
    closeBackend: Object.freeze(store => {
      assert.equal(fixture.localClosed, true);
      store.close();
      return declared.closeBackend(store);
    }),
  });
  const result = await fixture.coordinate();
  if (scenario === 'matched' || scenario === 'lost response') {
    assert.equal(result.status, 'CLOSED');
    assert.equal(fixture.writes.length, 1);
    const response = JSON.parse(fixture.writes[0]);
    assert.equal(response.resultAvailable, true);
    assert.equal(response.source, scenario === 'matched' ? 'LOCAL_RESPONSE_AND_BACKEND_CACHE' : 'BACKEND_CACHE');
    assert.equal(response.mayDispatchService, false);
    assert.equal(response.mayStartPayment, false);
    assert.equal(response.deliveryConfirmed, false);
  } else {
    assert.equal(result.status, 'CLOSE_UNKNOWN');
    assert.equal(fixture.writes.length, 0);
  }
  assert.deepEqual([fixture.backendReads, fixture.fundingReads, fixture.payerCloseCalls, fixture.backendCloseCalls], [1, 1, 1, 1]);
  assert.deepEqual(trace.filter(sql => !String(sql).startsWith('PRAGMA ')), [
    ['open', '/declared/original-result.sqlite'], 'BEGIN', 'COMMIT', 'BEGIN', 'COMMIT',
    'BEGIN', scenario === 'receipt revision changed' ? 'ROLLBACK' : 'COMMIT', 'close',
  ]);
  assert.deepEqual(fixture.model.exportState(), state);
  cases.push({ id: scenario, status: 'PASS' });
}

console.log(JSON.stringify({
  qualification: 'RECORDED_FUNDING_MEMORY', passed: cases.length, failed: 0, cases,
  nativeExecutions: 0, SQLite: 0, SDK: 0, keys: 0, signatures: 0, sockets: 0, nodeChildren: 0,
  nonceSearches: 0, actualPrepare: 0, nativeReopenAcceptance: 'NOT_ESTABLISHED',
}));
