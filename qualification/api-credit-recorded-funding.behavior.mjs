// Exercise both store implementations over in-memory database and file ports.
// The grant, proof decision and transport remain declared. No native reopen.
import assert from 'node:assert/strict';
import { canonicalJson } from '../src/canonical.js';
import { Store, configuration, storedEnvelope, useDatabase } from './service-credit-ledger-memory.fixture.mjs';
import { files, payerRecoveryFixture, populateHistory } from './payer-recovery.fixture.mjs';
import { resultInspectionFixture } from './api-credit-recorded-result-inspection.fixture.mjs';
import { compareFundingHistoryCases } from './compare-funding-history.cases.mjs';

async function retainHistory(fixture, lostResponse) {
  const { databasePath, allowedRoot, fundingResourceUrl, custodyPolicy } = fixture.raw.payerOptions;
  const config = { databasePath, allowedRoot, resourceUrl: fundingResourceUrl, custodyPolicy };
  const payer = await payerRecoveryFixture(config, { withClients: true });
  // Start from the declared original funding only. Use the V6 writer for
  // every request and close it before admitting the read-only client.
  const { rows } = populateHistory(config, 0, 1, fixture.packet);
  const writer = payer.writer(config);
  try {
    for (const { original, dispatchIntent, responseObservation } of fixture.history) {
      const { grantId, requestId, originalRequestJson, originalBodyBase64, serviceResourceUrl } = original;
      const key = { grantId, requestId };
      assert.deepEqual(writer.retainNewOriginalRequestV6({
        ...key, originalRequestJson, originalBodyBase64, serviceResourceUrl,
      }), original);
      assert.deepEqual(writer.fenceOriginalDispatchIntent(key), dispatchIntent);
      if (!lostResponse || grantId !== fixture.key.grantId || requestId !== fixture.key.requestId) {
        assert.deepEqual(writer.recordOriginalResponseObservation({
          ...key, responseJson: responseObservation.responseJson,
        }), responseObservation);
      }
    }
  } finally { writer.close(); }
  payer.trace.length = 0;
  const file = files.get(databasePath);
  return { ...payer, rows, file };
}

const cases = await compareFundingHistoryCases();
for (const scenario of ['matched', 'lost response', 'different amount', 'receipt revision changed',
  'first result after 100 requests', 'last response lost after 100 requests', 'payer response disappeared']) {
  const row = {};
  const lastLost = scenario === 'last response lost after 100 requests';
  const fullGrant = lastLost || scenario === 'first result after 100 requests';
  const lost = lastLost || scenario === 'lost response';
  const missingResponse = lost || scenario === 'different amount' || scenario === 'receipt revision changed';
  const changedPayer = scenario === 'payer response disappeared';
  const changedProvider = scenario === 'receipt revision changed';
  let payer;
  const fixture = await resultInspectionFixture({
    fullGrant,
    selectLast: lastLost,
    missingResponse,
    editProvider({ activation }) {
      if (scenario === 'different amount') activation.amount = '6';
    },
    openLocal(manifest) {
      return payer.clients.openServiceCreditCustodiedSqliteHistoryV6({
        databasePath: manifest.payerDatabasePath, allowedRoot: manifest.allowedRoot,
        fundingResourceUrl: manifest.fundingResourceUrl, custodyPolicy: manifest.custodyPolicy,
        selectedGrantId: manifest.selectedGrantId, deadlineMs: manifest.deadlineMs,
        requestImpl() { assert.fail('unexpected service dispatch'); },
      });
    },
    outcome(receipt, r) {
      const selected = r.backendHandle.getOriginalRequestExecutionSnapshot(JSON.parse(r.input.originalRequestJson));
      if (changedProvider) row.envelope = storedEnvelope(r.model.exportState(), r.executionState, 8);
      if (changedPayer) payer.rows.original_response_observations.pop();
      return Object.freeze({
        ...receipt, originalRequest: selected.request, revision: selected.revision,
        execution: selected.execution, cachedResult: selected.request.cachedResult,
      });
    },
    readFunding(r, grantId, paymentHash) {
      return r.backendHandle.getStoppedFundingSnapshot(grantId, paymentHash);
    },
  });
  const backend = configuration('original-result', 833n);
  Object.assign(fixture.raw.payerOptions, { allowedRoot: backend.allowedRoot, databasePath: '/declared/payer.sqlite' });
  fixture.raw.backendOptions.databasePath = backend.databasePath;
  Object.assign(fixture.raw.backendOptions.limits, { busyTimeoutMs: 5000, maxStateBytes: 1048576 });
  fixture.text = canonicalJson(fixture.raw);
  payer = await retainHistory(fixture, missingResponse);
  const before = structuredClone({ meta: payer.file.meta, rows: payer.rows });
  const state = fixture.model.exportState();
  const trace = useDatabase({ state, executionState: fixture.executionState, row, revision: 7 });
  const initial = row.envelope;
  const declared = fixture.recordedPorts;
  fixture.recordedPorts = Object.freeze({
    ...declared,
    openBackend: Object.freeze(manifest => {
      fixture.backendHandle = Store.openExistingReadOnly({
        databasePath: manifest.backendDatabasePath, allowedRoot: manifest.allowedRoot, ...manifest.backendLimits,
        deriveCost() { assert.fail('unexpected pricing'); },
      });
      return declared.openBackend(manifest);
    }),
    closeBackend: Object.freeze(store => {
      assert.equal(payer.trace.at(-1), 'close');
      store.close();
      return declared.closeBackend(store);
    }),
  });
  const result = await fixture.coordinate();
  if (scenario === 'matched' || lost || fullGrant) {
    assert.equal(result.status, 'CLOSED');
    assert.equal(fixture.writes.length, 1);
    const response = JSON.parse(fixture.writes[0]);
    assert.equal(response.resultAvailable, true);
    assert.equal(response.source, lost ? 'BACKEND_CACHE' : 'LOCAL_RESPONSE_AND_BACKEND_CACHE');
    assert.equal(response.responseJson, lost ? null : fixture.local.responseObservation.responseJson);
    assert.deepEqual(response.cachedResult, fixture.model.getRequest(fixture.key).cachedResult);
    if (lastLost) {
      assert.equal(fixture.key.requestId, 'item.99');
      assert.equal(response.cachedResult.resultCode, 'api.item.99');
    }
    assert.equal(response.status, 'CLIENT_RECONCILIATION_REQUIRED');
    assert.equal(response.localReconciliationRequired, true);
    assert.equal(response.authority, 'NONE');
    assert.equal(response.maySignPayment, false);
    assert.equal(response.mayDispatchService, false);
    assert.equal(response.mayStartPayment, false);
    assert.equal(response.deliveryConfirmed, false);
  } else {
    assert.equal(result.status, 'CLOSE_UNKNOWN');
    assert.equal(fixture.writes.length, 0);
  }
  // A failed payer close holds the dependent backend. Keep that case last.
  assert.deepEqual([fixture.backendReads, fixture.fundingReads, fixture.backendCloseCalls],
    changedPayer ? [1, 0, 0] : [1, 1, 1]);
  assert.equal(fixture.readerClosed, true);
  assert.deepEqual(payer.trace.filter(Array.isArray), [['open', fixture.raw.payerOptions.databasePath, true]]);
  assert.equal(payer.trace.filter(entry => entry === 'close').length, 1);
  assert.equal(payer.trace.includes('BEGIN IMMEDIATE'), false);
  assert.deepEqual(payer.file.meta, before.meta);
  if (changedPayer) before.rows.original_response_observations.pop();
  assert.deepEqual(payer.rows, before.rows);
  assert.deepEqual(trace.filter(sql => !String(sql).startsWith('PRAGMA ')), [
    ['open', backend.databasePath], 'BEGIN', 'COMMIT', 'BEGIN', 'COMMIT',
    ...(changedPayer ? [] : ['BEGIN', changedProvider ? 'ROLLBACK' : 'COMMIT', 'close']),
  ]);
  if (!changedProvider) assert.equal(row.envelope, initial);
  assert.deepEqual(fixture.model.exportState(), state);
  if (fullGrant) {
    const grant = fixture.model.getGrant(fixture.key.grantId);
    assert.deepEqual([fixture.originalCounts.funding, fixture.originalCounts.grants, fixture.originalCounts.executions],
      [1, 1, 100]);
    assert.deepEqual([grant.consumedUnits, grant.heldUnits, grant.availableUnits], [100, 0, 0]);
    assert.equal(payer.rows.original_service_requests.length, 100);
    assert.equal(payer.rows.original_dispatch_intents.length, 100);
    assert.equal(payer.rows.original_response_observations.length, lastLost ? 99 : 100);
    assert.equal(payer.rows.original_response_observations.some(row =>
      row.grant_id === fixture.key.grantId && row.request_id === fixture.key.requestId), !lastLost);
  }
  cases.push({ id: scenario, status: 'PASS' });
}

console.log(JSON.stringify({
  qualification: 'RECORDED_FUNDING_MEMORY', passed: cases.length, failed: 0, cases,
  nativeExecutions: 0, SQLite: 0, SDK: 0, keys: 0, signatures: 0, sockets: 0, nodeChildren: 0,
  nonceSearches: 0, actualPrepare: 0, pairedStoresWithMemoryPortsOnly: true,
  nativeReopenAcceptance: 'NOT_ESTABLISHED',
}));
