// New product-only result inspection. Declared DATA I/O and reconstructed
// reference state do not qualify native SQL, proof verification or restart.
import assert from 'node:assert/strict';
import { commitServiceCreditExecutionResult, createServiceCreditExecutionContract, prepareServiceCreditExecution,
 fenceServiceCreditExecution, recoverServiceCreditExecutions } from '../src/service-credit-execution-contract.js';
import { recordedExecutionBindingDataCases } from './recorded-execution-binding.behavior.mjs';
import { recordedResultCommitmentDataCases } from './recorded-result-commitment.behavior.mjs';
import { resultInspectionFixture as fixture,deferred } from './api-credit-recorded-result-inspection.fixture.mjs';
import { captureApiCreditRecordedResultInspection as project,captureApiCreditRecordedResultInspectionOutput as output } from '../src/api-credit-recorded-result-inspection.js';
import { runServiceCreditRecordedHistoryInspectionOwner as inspectHistory,
 captureServiceCreditRecoveryInspectionResult as redact,captureServiceCreditRecoveryInspectionOutput as redactedOutput } from '../src/service-credit-recovery-inspection-owner.js';
import { captureApiCreditCliArguments as args } from '../src/api-credit-cli-arguments.js';
import { consumeApiCreditRecoveryInspectionProfile as consume,releaseApiCreditRecoveryInspectionProfile as release } from '../src/api-credit-recovery-inspection-profile.js';

const F=Object.freeze,checks=[];function check(id,run){checks.push({id,run});}
async function flush(){for(let i=0;i<32;i++)await Promise.resolve();}
function powerless(v){assert.equal(v.authority,'NONE');for(const key of ['mayStartPayment','maySignPayment','mayDispatchService','deliveryConfirmed'])assert.equal(v[key],false);
 assert.equal(v.serviceDelivery,'NOT_ESTABLISHED');assert.equal(v.currentAuthority,'NOT_ESTABLISHED');assert.equal(v.sameProcessObservationOnly,true);assert.equal(v.snapshotAtomicAcrossStores,false);}
function unchanged(r,before){assert.equal(JSON.stringify(r.model.exportState()),before);assert.equal(r.originalCounts.funding,1);assert.equal(r.originalCounts.grants,1);}

check('recorded-inspection-arguments-select-an-explicit-keyless-mode-with-distinct-owned-fds',()=>{
 assert.deepEqual(args(['--recorded-result-fd','3','--output-fd','6','--bootstrap-ms','1000']),{mode:'RECORDED_RESULT',recordedResultFd:3,outputFd:6,bootstrapMs:1000});
 for(const a of [['--recorded-result-fd','3','--output-fd','3','--bootstrap-ms','1000'],['--recorded-result-fd','03','--output-fd','6','--bootstrap-ms','1000'],
  ['--recorded-result-fd','3','--output-fd','6','--bootstrap-ms','0'],['--recorded-result-fd','3','--output-fd','6','--bootstrap-ms','1000','--key-fd','4']])assert.throws(()=>args(a));
 assert.equal(args(['--inspect-fd','3','--output-fd','6','--bootstrap-ms','1000']).mode,'INSPECT');
 assert.equal(args(['--signer-inspect-fd','3','--output-fd','6','--bootstrap-ms','1000']).mode,'SIGNER_INSPECT');
});
check('recorded-inspection-legacy-redaction-still-withholds-cache-and-exact-response-payload',async()=>{
 const r=await fixture(),legacy=redactedOutput(redact(r.observation())),current=project(r.observation(),r.manifest());
 assert.equal(Object.hasOwn(legacy,'cachedResult'),false);assert.equal(Object.hasOwn(legacy,'responseJson'),false);assert.throws(()=>redactedOutput(current));assert.equal(current.resultAvailable,true);
});
check('recorded-inspection-actual-combined-read-core-checks-pins-around-one-query-and-closes-in-owner-order',async()=>{
 const r=await fixture(),before=JSON.stringify(r.model.exportState()),v=await r.run();powerless(v);
 assert.equal(v.grantId,r.key.grantId);assert.equal(v.requestId,r.key.requestId);assert.equal(v.responseJson,r.local.responseObservation.responseJson);
 assert.equal(v.cachedResult.resultCode,r.model.getRequest(r.key).cachedResult.resultCode);assert.equal(v.source,'LOCAL_RESPONSE_AND_BACKEND_CACHE');
 assert.deepEqual(r.trace,['backend-open','payer-open','backend-read','payer-close','backend-close']);assert.equal(r.backendReads,1);assert.equal(r.localReads,2);assert.equal(r.checkpointReads,2);
 assert.equal(r.fundingReads,1);
 assert.equal(r.payerCloseCalls,1);assert.equal(r.backendCloseCalls,1);assert.equal(r.readerClosed,true);unchanged(r,before);
});
check('recorded-inspection-exhausted-100-request-reference-reconstruction-returns-one-cache-with-no-new-debit',async()=>{
 const r=await fixture({fullGrant:true}),before=JSON.stringify(r.model.exportState()),v=await r.run(),grant=r.model.getGrant(r.key.grantId);
 assert.equal(v.resultAvailable,true);assert.deepEqual([grant.availableUnits,grant.heldUnits,grant.consumedUnits],[0,0,100]);
 assert.equal(r.fundingReads,1);
 assert.equal(r.originalCounts.executions,100);assert.equal(r.backendReads,1);unchanged(r,before);powerless(v);
});
check('recorded-inspection-lost-local-response-returns-only-backend-cache-and-keeps-client-reconciliation',async()=>{
 const r=await fixture({missingResponse:true}),before=JSON.stringify(r.model.exportState()),v=await r.run();
 assert.equal(v.resultAvailable,true);assert.equal(v.responseJson,null);assert.equal(v.source,'BACKEND_CACHE');assert.equal(v.localReconciliationRequired,true);
 assert.equal(v.status,'CLIENT_RECONCILIATION_REQUIRED');assert.equal(r.local.uncertainty.submission,true);assert.equal(r.local.responseObservation,null);powerless(v);unchanged(r,before);
});
check('recorded-inspection-backend-cache-requires-reconciliation-without-local-intent-or-uncertainty', async () => {
  const r = await fixture(), before = JSON.stringify(r.model.exportState());
  r.local = F({ ...r.local, dispatchIntent: null, dispatchStatus: 'NO_INTENT_RECORDED', responseObservation: null, responseStatus: 'NOT_OBSERVED' });
  assert.equal(r.local.funding.status, 'BOUND');
  assert.equal(r.local.funding.ambiguityLatched, false);
  assert.ok(Object.values(r.local.uncertainty).every(value => value === false));

  const value = await r.run();
  assert.equal(value.backendStatus, 'CACHED_SUCCESS');
  assert.equal(value.status, 'CLIENT_RECONCILIATION_REQUIRED');
  assert.equal(value.localReconciliationRequired, true);
  assert.equal(value.source, 'BACKEND_CACHE');
  assert.equal(value.responseJson, null);
  assert.equal(value.cachedResult.resultCode, r.model.getRequest(r.key).cachedResult.resultCode);
  assert.throws(() => output(F({ ...value, status: 'CACHED_SUCCESS', localReconciliationRequired: false })));
  assert.equal(r.backendReads, 1);
  powerless(value);
  unchanged(r, before);
});
check('recorded-inspection-unauthorized-backend-never-releases-even-an-existing-local-response',async()=>{
 const r=await fixture({backendStatus:'UNAUTHORIZED'}),v=await r.run();assert.equal(v.backendStatus,'UNAUTHORIZED');assert.equal(v.resultAvailable,false);
 assert.equal(r.fundingReads,0);
 assert.equal(v.cachedResult,null);assert.equal(v.responseJson,null);assert.equal(v.source,'NONE');powerless(v);
});
function fundingBalances(consumedUnits, heldUnits, count) {
 return ({ model }) => {
  const { grants: [grant], offers: [offer], requests } = model.exportState();
  const availableUnits = grant.totalUnits - consumedUnits - heldUnits;
  return F({ revision: 7, offer, grantRequestCount: count ?? requests.length, grant: F({ ...grant, consumedUnits, heldUnits, availableUnits }) });
 };
}
check('recorded-inspection-withholds-an-unknown-charge-without-enough-held-units', async () => {
 for (const held of [0, 1]) {
  const r = await fixture({ backendStatus: 'OUTCOME_UNKNOWN', costUnits: 2, missingResponse: true,
   readFunding: fundingBalances(2 - held, held) });
  const before = JSON.stringify(r.model.exportState());
  await assert.rejects(r.run(), { stage: 'RECORDED_FUNDING' });
  assert.deepEqual([r.backendReads, r.fundingReads, r.payerCloseCalls, r.backendCloseCalls], [1, 1, 1, 1]);
  unchanged(r, before);
 }
});
check('recorded-inspection-checks-legacy-charges-even-without-an-execution-or-result', async () => {
 for (const [state, consumed, held, valid] of [
  ['SUCCEEDED', 2, 0, true], ['SUCCEEDED', 1, 1, false],
  ['RESERVED', 0, 2, true], ['RESERVED', 1, 1, false],
  ['UNRECOGNIZED', 2, 2, false],
 ]) {
  const r = await fixture({ backendStatus: 'RECONCILIATION_REQUIRED', costUnits: 2, missingResponse: true,
   readFunding: fundingBalances(consumed, held),
   outcome(value) {
    if (state === 'SUCCEEDED') return value;
    return F({ ...value, originalRequest: F({ ...value.originalRequest, state, cachedResult: null }) });
   } });
  if (valid) {
   const result = await r.run();
   assert.equal(result.source, 'NONE');
   powerless(result);
  } else await assert.rejects(r.run(), { stage: 'RECORDED_FUNDING' });
 }
});
check('recorded-inspection-sums-selected-reservations-without-counting-omitted-rows', async () => {
 for (const heldUnits of [2, 4, 6]) {
  const r = await fixture({
   requestCount: 3, costUnits: 2, backendStatus: 'RECONCILIATION_REQUIRED',
   readLocal: (r, key) => r.history.find(row => row.original.requestId === key.requestId),
   readFunding: fundingBalances(0, heldUnits),
   outcome(value, r, expected) {
    const request = r.model.getRequest({ grantId: expected.grantId, requestId: expected.requestId });
    return F({ ...value, originalRequest: F({ ...request, state: 'RESERVED', cachedResult: null }) });
   },
  });
  const before = JSON.stringify(r.model.exportState());
  const history = inspectHistory({ profiles: r.profiles().slice(1), ports: r.recordedPorts, requireOpening: r.guard });
  if (heldUnits < 4) await assert.rejects(history, { stage: 'RECORDED_FUNDING' });
  else {
   const results = await history;
   assert.deepEqual(results.map(v => v.backendStatus), ['RECONCILIATION_REQUIRED', 'RECONCILIATION_REQUIRED']);
   results.forEach(powerless);
  }
  assert.deepEqual([r.backendReads, r.fundingReads, r.payerCloseCalls, r.backendCloseCalls], [2, 2, 1, 1]);
  unchanged(r, before);
 }
});
const noCacheStatuses = ['OUTCOME_UNKNOWN', 'NOT_INVOKED', 'NOT_RECORDED', 'RECONCILIATION_REQUIRED'];
check('recorded-inspection-unknown-and-unrecorded-backend-outcomes-return-no-cache-or-new-authority', async () => {
 for (const backendStatus of noCacheStatuses) {
  const held = backendStatus === 'OUTCOME_UNKNOWN' ? 1 : 0;
  const spent = backendStatus === 'RECONCILIATION_REQUIRED' ? 1 : 0;
  const r = await fixture({ backendStatus, readFunding: fundingBalances(spent, held, backendStatus === 'NOT_RECORDED' ? 0 : 1) }), v = await r.run();
  assert.equal(v.backendStatus, backendStatus);
  assert.equal(r.fundingReads, 1);
  assert.equal(v.resultAvailable, false);
  assert.equal(v.responseJson, null);
  powerless(v);
 }
});
check('recorded-inspection-refuses-charges-on-an-empty-grant-history', async () => {
 for (const [spent, held] of [[1, 0], [0, 1]]) {
  const r = await fixture({ backendStatus: 'NOT_RECORDED', readFunding: fundingBalances(spent, held, 0) });
  await assert.rejects(r.run(), { stage: 'RECORDED_FUNDING' });
  assert.deepEqual([r.backendReads, r.fundingReads, r.payerCloseCalls, r.backendCloseCalls], [1, 1, 1, 1]);
  assert.deepEqual(r.writes, []);
 }
});
check('recorded-inspection-checks-dispatch-before-funding-without-a-cached-result', async () => {
 for (const backendStatus of noCacheStatuses) {
  const r = await fixture({ backendStatus, dispatch: { revision: 4 }, missingResponse: true });
  const before = JSON.stringify(r.model.exportState());
  await assert.rejects(r.run(), { stage: 'RECORDED_FUNDING' });
  assert.deepEqual([r.backendReads, r.fundingReads, r.payerCloseCalls, r.backendCloseCalls], [1, 0, 1, 1]);
  unchanged(r, before);
 }
});
check('recorded-inspection-withholds-unknown-provider-status-before-writing', async () => {
 const r = await fixture({ backendStatus: 'UNRECOGNIZED' });
 const before = JSON.stringify(r.model.exportState());
 assert.equal((await r.coordinate()).status, 'CLOSE_UNKNOWN');
 assert.deepEqual(r.writes, []);
 assert.deepEqual([r.backendReads, r.fundingReads, r.payerCloseCalls, r.backendCloseCalls, r.channelCloses], [1, 0, 1, 1, 1]);
 unchanged(r, before);
});
check('recorded-and-redacted-inspections-share-the-provider-status-contract', async () => {
 const r = await fixture({ backendStatus: 'NOT_RECORDED' });
 const v = r.observation(), m = r.manifest(), recorded = project(v, m), legacy = redact(v);
 const allowed = ['NOT_RECORDED', 'RECONCILIATION_REQUIRED', 'OUTCOME_UNKNOWN', 'NOT_INVOKED',
  'ORIGINAL_BINDING_MISMATCH', 'REQUEST_ID_CONFLICT', 'CLOSED', 'UNAVAILABLE', 'UNAUTHORIZED',
  'NOT_FOUND', 'METHOD_NOT_ALLOWED', 'BAD_REQUEST'];
 const rejected = ['UNRECOGNIZED', 'SUCCEEDED', 'CLIENT_ORIGINAL_NOT_RECORDED', 'CLIENT_RECONCILIATION_REQUIRED'];
 for (const backendStatus of [...allowed, ...rejected]) {
  for (const status of [backendStatus, 'CLIENT_RECONCILIATION_REQUIRED']) {
   const pair = { status, backendStatus, localReconciliationRequired: status === 'CLIENT_RECONCILIATION_REQUIRED' };
   const observed = F({ ...v, status, backend: r.outcome(backendStatus) });
   if (allowed.includes(backendStatus)) {
    assert.deepEqual(project(observed, m), output(F({ ...recorded, ...pair })));
    assert.deepEqual(redact(observed), redactedOutput(F({ ...legacy, ...pair })));
   } else {
    assert.throws(() => project(observed, m));
    assert.throws(() => redact(observed));
    assert.throws(() => output(F({ ...recorded, ...pair })));
    assert.throws(() => redactedOutput(F({ ...legacy, ...pair })));
   }
  }
 }
});
check('recorded-inspection-distinguishes-snapshot-misses-from-admission-refusals', async () => {
 const r = await fixture(), v = r.observation(), m = r.manifest();
 const read = backend => project(F({ ...v, backend: F(backend) }), m);
 for (const status of ['NOT_RECORDED', 'RECONCILIATION_REQUIRED', 'OUTCOME_UNKNOWN', 'NOT_INVOKED']) {
  const valid = r.outcome(status);
  assert.equal(read({ ...valid, revision: 0 }).resultAvailable, false);
  for (const revision of [null, -1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
   assert.throws(() => read({ ...valid, revision }));
  }
 }
 const refusal = r.outcome('UNAUTHORIZED'), miss = r.outcome('NOT_RECORDED');
 assert.throws(() => read({ ...refusal, revision: 7 }));
 for (const row of [refusal, miss]) {
  assert.throws(() => read({ ...row, originalRequest: v.backend.originalRequest }));
  assert.throws(() => read({ ...row, execution: v.backend.execution }));
 }
});
check('recorded-inspection-binds-unresolved-and-released-requests-to-the-original-charge', async () => {
 const r = await fixture({ missingResponse: true }), v = r.observation(), m = r.manifest();
 for (const status of ['RECONCILIATION_REQUIRED', 'OUTCOME_UNKNOWN', 'NOT_INVOKED']) {
  const valid = r.outcome(status);
  const read = change => project(F({ ...v, backend: F({ ...valid, ...change }) }), m);
  assert.equal(read({}).source, 'NONE');
  assert.throws(() => read({ originalRequest: null }));
  for (const change of [{ requestId: 'other' }, { grantId: 'other' }, { costUnits: 0 },
    { requestDigest: 'sha256:' + '1'.repeat(64) }]) {
   assert.throws(() => read({ originalRequest: F({ ...valid.originalRequest, ...change }) }));
  }
  if (status !== 'RECONCILIATION_REQUIRED') {
   assert.throws(() => read({ originalRequest: v.backend.originalRequest }));
   assert.throws(() => read({ execution: v.backend.execution }));
   for (const change of [{ requestId: 'other' }, { grantId: 'other' }, { costUnits: 2 },
     { routeId: 'other' }, { requestDigest: 'sha256:' + '1'.repeat(64) }]) {
    const request = F({ ...valid.execution.request, ...change });
    assert.throws(() => read({ execution: F({ ...valid.execution, request }) }));
   }
   for (const change of [{ resultCommitment: v.backend.execution.resultCommitment },
     { terminalReason: null, uncertaintyReason: null },
     { terminalReason: 'RECOVERY_PREPARED', uncertaintyReason: 'DISCONNECTED' }]) {
    assert.throws(() => read({ execution: F({ ...valid.execution, ...change }) }));
   }
  }
 }
});
// Rebuild the same execution up to either side of the dispatch fence.
// Recovery must classify those two interruption points differently.
function interrupted(state, execution, fenced) {
 const { ledgerId, policy, capacity } = state;
 const { request, selectedDurationMs, wallClockStartMs, executionId } = execution;
 const prepared = prepareServiceCreditExecution({
  state: createServiceCreditExecutionContract({ ledgerId, policy, capacity }),
  policy, request, selectedDurationMs, wallClockStartMs,
 });
 assert.equal(prepared.execution.executionId, executionId);
 const pending = fenced ? fenceServiceCreditExecution({
  state: prepared.state, executionId, wallClockNowMs: wallClockStartMs + 1,
 }).fenceTransitionCandidate : prepared;
 const recovered = recoverServiceCreditExecutions({ state: pending.state, wallClockNowMs: wallClockStartMs + 2 });
 return { pending: pending.execution, recovered: recovered.state.executions[0] };
}
check('recorded-inspection-withholds-a-different-execution-under-the-same-grant', async () => {
 for (const backendStatus of ['OUTCOME_UNKNOWN', 'NOT_INVOKED', 'RECONCILIATION_REQUIRED']) {
  const r = await fixture({ requestCount: 2, missingResponse: true, backendStatus, outcome(value, state) {
   const other = state.executionState.executions.find(e => e.request.requestId !== state.key.requestId);
   assert.equal(other.request.grantId, state.key.grantId);
   const { pending, recovered } = interrupted(state.executionState, other, backendStatus === 'OUTCOME_UNKNOWN');
   if (backendStatus === 'RECONCILIATION_REQUIRED') {
    const originalRequest = F({ ...value.originalRequest, state: 'EXECUTING', cachedResult: null });
    return F({ ...value, originalRequest, execution: pending });
   }
   return F({ ...value, execution: recovered });
  } });
  const before = JSON.stringify(r.model.exportState());
  assert.equal((await r.coordinate()).status, 'CLOSE_UNKNOWN');
  assert.deepEqual(r.writes, []);
  assert.deepEqual([r.backendReads, r.fundingReads, r.payerCloseCalls, r.backendCloseCalls, r.channelCloses], [1, 0, 1, 1, 1]);
  unchanged(r, before);
 }
});
check('recorded-inspection-reconciles-only-matching-pending-or-unsupported-executions', async () => {
 const r = await fixture({ missingResponse: true }), v = r.observation(), m = r.manifest();
 const read = (originalRequest, execution) => project(F({ ...v, backend: F({
  ...r.outcome('RECONCILIATION_REQUIRED'), originalRequest, execution,
 }) }), m);
 const request = F({ ...v.backend.originalRequest, state: 'EXECUTING', cachedResult: null });
 for (const fenced of [false, true]) {
  const { pending, recovered } = interrupted(r.executionState, r.execution, fenced);
  const status = fenced ? 'OUTCOME_UNKNOWN' : 'NOT_INVOKED';
  assert.equal(recovered.terminalClassification, status);
  const after = project(F({ ...v, backend: F({ ...r.outcome(status), execution: recovered }) }), m);
  powerless(after);
  assert.equal(after.backendStatus, status);
  assert.equal(after.source, 'NONE');
  const result = read(request, pending);
  powerless(result);
  assert.equal(result.source, 'NONE');
  assert.throws(() => read(v.backend.originalRequest, pending));
  assert.throws(() => read(request, F({ ...pending, resultCommitment: v.backend.execution.resultCommitment })));
  assert.throws(() => read(request, F({ ...pending, request: F({ ...pending.request, costUnits: 2 }) })));
 }
 const cachedResult = F({ ...v.backend.cachedResult, statusCode: 202 });
 const unsupported = F({ ...v.backend.originalRequest, cachedResult });
 const completed = F({ ...v.backend.execution, resultCommitment: commitServiceCreditExecutionResult(cachedResult) });
 assert.equal(read(unsupported, completed).source, 'NONE');
 assert.throws(() => read(unsupported, v.backend.execution));
 assert.throws(() => read(unsupported, F({ ...completed, request: F({ ...completed.request, requestId: 'other' }) })));
 assert.throws(() => read(request, r.outcome('NOT_INVOKED').execution));
 assert.equal(read(v.backend.originalRequest, null).source, 'NONE');
});
check('recorded-inspection-withholds-an-unbound-unknown-outcome-before-output', async () => {
 const r = await fixture({ backendStatus: 'OUTCOME_UNKNOWN', missingResponse: true,
  outcome: value => F({ ...value, originalRequest: F({ ...value.originalRequest, requestId: 'other' }) }) });
 const before = JSON.stringify(r.model.exportState());
 assert.equal((await r.coordinate()).status, 'CLOSE_UNKNOWN');
 assert.deepEqual(r.writes, []);
 assert.deepEqual([r.backendReads, r.fundingReads, r.payerCloseCalls, r.backendCloseCalls, r.channelCloses], [1, 0, 1, 1, 1]);
 unchanged(r, before);
});
check('recorded-inspection-requires-a-provider-read-exactly-when-the-original-exists', async () => {
 const r = await fixture({ backendStatus: 'NOT_RECORDED' }), v = r.observation(), m = r.manifest();
 assert.throws(() => project(F({ ...v, local: null }), m));
 const skipped = F({ ...v, status: 'CLIENT_ORIGINAL_NOT_RECORDED', backend: null });
 assert.throws(() => project(skipped, m));
 const absent = F({ ...skipped, local: null });
 assert.equal(project(absent, m).backendStatus, null);
 assert.equal(redact(absent).backendStatus, null);
 assert.throws(() => redact(F({ ...absent, backend: F({ status: null }) })));
});
check('recorded-inspection-absent-client-original-does-not-query-the-backend-or-create-one',async()=>{
 const r=await fixture({absentOriginal:true}),before=JSON.stringify(r.model.exportState()),v=await r.run();assert.equal(v.status,'CLIENT_ORIGINAL_NOT_RECORDED');
 assert.equal(r.fundingReads,0);
 assert.equal(v.backendStatus,null);assert.equal(v.resultAvailable,false);assert.equal(r.backendReads,0);assert.equal(r.backendCloseCalls,1);unchanged(r,before);
});
check('recorded-inspection-withholds-a-request-miss-at-a-different-funding-revision', async () => {
 const r = await fixture({
  backendStatus: 'NOT_RECORDED',
  readFunding({ model }) {
   const { grants, offers } = model.exportState();
   return F({ revision: 8, grant: grants[0], offer: offers[0], grantRequestCount: 1 });
  },
 });
 const before = JSON.stringify(r.model.exportState());
 assert.equal((await r.coordinate()).status, 'CLOSE_UNKNOWN');
 assert.deepEqual(r.writes, []);
 assert.deepEqual([r.backendReads, r.fundingReads, r.payerCloseCalls, r.backendCloseCalls, r.channelCloses], [1, 1, 1, 1, 1]);
 unchanged(r, before);
});
// Each changed record is admitted to, and rehydrated from, its own model.
// Its request, receipt, execution and local selection all use the new grant ID.
for (const [name, editProvider] of [
 ['payment', ({ activation }) => { activation.transactionId = 'zenontx:' + '8'.repeat(64); }],
 ['settlement', ({ activation }) => { activation.sourceSettlementId = 'settlement_' + '8'.repeat(64); }],
 ['cost-policy', ({ offer }) => { offer.costPolicyId = 'other.cost'; }],
 ['offer-version', ({ offer, activation }) => { offer.offerVersion = activation.offerVersion = 2; }],
 ['units', ({ activation }) => { activation.totalUnits++; }],
 ['expiry', ({ activation }) => { activation.expiresAt++; }],
 ['capability', ({ activation }) => { activation.capabilityCommitment = 'sha256:' + '3'.repeat(64); }],
 ['intent', ({ activation }) => { activation.paymentIntentDigest = 'sha256:' + '7'.repeat(64); }],
 ['authority', ({ activation }) => { activation.authorityRecordDigest = 'sha256:' + '6'.repeat(64); }],
 ['chain', ({ activation }) => { activation.chainProfile = { ...activation.chainProfile, chainIdentifier: '73405' }; }],
 ['holder', ({ activation }) => { activation.holderId = activation.payer = 'other.holder'; }],
 ['amount', ({ activation }) => { activation.amount = '6'; }],
]) {
 if (name === 'payment' || name === 'offer-version') {
  check('recorded-inspection-withholds-uncached-observations-for-different-' + name, async () => {
   for (const backendStatus of noCacheStatuses) {
    const r = await fixture({ backendStatus, editProvider, missingResponse: true });
    const before = JSON.stringify(r.model.exportState());
    await assert.rejects(r.run(), { stage: 'RECORDED_FUNDING' });
    assert.deepEqual([r.backendReads, r.fundingReads, r.payerCloseCalls, r.backendCloseCalls], [1, 1, 1, 1]);
    unchanged(r, before);
   }
  });
 }
 check('recorded-inspection-refuses-a-consistent-receipt-for-different-' + name, async () => {
  for (const missingResponse of [false, true]) {
   const r = await fixture({ editProvider, missingResponse }), before = JSON.stringify(r.model.exportState());
   await assert.rejects(r.run(), { stage: 'RECORDED_FUNDING' });
   assert.deepEqual([r.backendReads, r.fundingReads, r.payerCloseCalls, r.backendCloseCalls], [1, 1, 1, 1]);
   unchanged(r, before);
  }
 });
}
for (const [name, dispatch] of [
 ['challenge-header', { challengeHeader: Buffer.from('{"offerVersion":2}').toString('base64') }],
 ['payment-header', { paymentHeader: Buffer.from('{"payment":"different"}').toString('base64') }],
 ['custody-policy', { maxRequests: 101 }],
]) {
 check('recorded-inspection-rejects-a-rebuilt-intent-with-another-' + name, async () => {
  for (const missingResponse of [false, true]) {
   const r = await fixture({ dispatch, missingResponse }), before = JSON.stringify(r.model.exportState());
   // The local checksums and receipt are internally consistent. Only the
   // independently selected checkpoint and policy distinguish this history.
   assert.equal(project(r.observation(), r.manifest()).resultAvailable, true);
   await assert.rejects(r.run(), { stage: 'RECORDED_FUNDING' });
   assert.deepEqual([r.backendReads, r.fundingReads, r.payerCloseCalls, r.backendCloseCalls], [1, 0, 1, 1]);
   unchanged(r, before);
  }
 });
}
check('recorded-inspection-lost-response-requires-the-original-dispatch-revision', async () => {
 const r = await fixture({ dispatch: { revision: 4 }, missingResponse: true });
 await assert.rejects(r.run(), { stage: 'RECORDED_FUNDING' });
 assert.deepEqual([r.backendReads, r.fundingReads, r.payerCloseCalls, r.backendCloseCalls], [1, 0, 1, 1]);
});
check('recorded-inspection-lost-response-requires-consistent-dispatch-status', async () => {
 for (const change of [{ dispatchIntent: null }, { dispatchStatus: 'NO_INTENT_RECORDED' }]) {
  const r = await fixture({ missingResponse: true });
  r.local = F({ ...r.local, ...change });
  await assert.rejects(r.run(), { stage: 'RECORDED_FUNDING' });
  assert.deepEqual([r.backendReads, r.fundingReads, r.payerCloseCalls, r.backendCloseCalls], [1, 0, 1, 1]);
 }
});
check('recorded-inspection-coordinator-withholds-output-on-dispatch-mismatch', async () => {
 const r = await fixture({ dispatch: { maxRequests: 101 }, missingResponse: true });
 assert.equal((await r.coordinate()).status, 'CLOSE_UNKNOWN');
 assert.equal(r.writes.length, 0);
 assert.deepEqual([r.backendReads, r.fundingReads, r.payerCloseCalls, r.backendCloseCalls, r.channelCloses], [1, 0, 1, 1, 1]);
});
check('recorded-inspection-revoked-grant-keeps-its-matching-history-without-renewal', async () => {
 const r = await fixture();
 r.model.revokeGrant({ grantId: r.key.grantId });
 const before = JSON.stringify(r.model.exportState()), result = await r.run();
 assert.equal(r.model.getGrant(r.key.grantId).lifecycle, 'REVOKED');
 assert.equal(result.resultAvailable, true);
 assert.equal(r.fundingReads, 1);
 powerless(result);
 unchanged(r, before);
});
check('recorded-inspection-coordinator-withholds-output-on-funding-mismatch', async () => {
 const r = await fixture({ editProvider: ({ activation }) => { activation.totalUnits++; } });
 assert.equal((await r.coordinate()).status, 'CLOSE_UNKNOWN');
 assert.equal(r.writes.length, 0);
 assert.deepEqual([r.backendReads, r.fundingReads, r.payerCloseCalls, r.backendCloseCalls], [1, 1, 1, 1]);
});
check('recorded-inspection-requires-the-same-provider-revision-for-the-receipt-and-funding', async () => {
 const r = await fixture({ outcome: value => F({ ...value, revision: value.revision + 1 }) });
 await assert.rejects(r.run(), { stage: 'RECORDED_FUNDING' });
 assert.deepEqual([r.backendReads, r.fundingReads, r.payerCloseCalls, r.backendCloseCalls], [1, 1, 1, 1]);
});
check('recorded-inspection-holds-an-unconfirmed-funding-read-without-closing-its-store', async () => {
 const wait = deferred(), r = await fixture({ readFunding: () => wait.promise });
 await assert.rejects(r.run(), { stage: 'RECORDED_FUNDING' });
 wait.resolve(null);
 await flush();
 assert.deepEqual([r.backendReads, r.fundingReads, r.payerCloseCalls, r.backendCloseCalls], [1, 1, 0, 0]);
});
check('recorded-inspection-checkpoint-drift-refuses-output-and-never-repeats-the-query',async()=>{
 const r=await fixture({changedCheckpoint:true});await assert.rejects(r.run());assert.equal(r.backendReads,1);assert.equal(r.payerCloseCalls,1);assert.equal(r.backendCloseCalls,1);
});
check('recorded-inspection-stale-owner-during-backend-read-refuses-output-without-resend',async()=>{
 const r=await fixture({revokeDuringRead:true});await assert.rejects(r.run());assert.equal(r.backendReads,1);assert.equal(r.payerCloseCalls,1);assert.equal(r.backendCloseCalls,1);
});
check('recorded-inspection-changed-client-history-around-query-cannot-become-a-result',async()=>{
 const r=await fixture({changeOriginalDuringRead:true});await assert.rejects(r.run());assert.equal(r.backendReads,1);assert.equal(r.backendCloseCalls,1);
});
check('recorded-inspection-nonvoid-payer-stop-retains-the-borrowed-backend-and-withholds-result',async()=>{
 const r=await fixture({nonvoidClose:true});await assert.rejects(r.run());assert.equal(r.payerCloseCalls,1);assert.equal(r.backendCloseCalls,0);
});
check('recorded-inspection-backend-close-failure-is-retained-without-a-second-stop-or-result',async()=>{
 const r=await fixture({backendCloseThrow:true});await assert.rejects(r.run());assert.equal(r.payerCloseCalls,1);assert.equal(r.backendCloseCalls,1);
});
check('recorded-inspection-unjoined-backend-read-stops-the-query-and-holds-the-store', async () => {
  const pending = deferred();
  const r = await fixture({ outcome: () => pending.promise });
  const before = JSON.stringify(r.model.exportState());
  await assert.rejects(r.run(), { stage: 'PAYER_CLOSE' });
  assert.equal(r.backendReads, 1);
  assert.equal(r.localReads, 1);
  assert.equal(r.checkpointReads, 1);
  assert.equal(r.payerCloseCalls, 1);
  assert.equal(r.readerClosed, false);
  pending.resolve(r.outcome());
  await flush();
  assert.equal(r.payer.snapshot().readCompletionUnknown, true);
  assert.equal(r.backendCloseCalls, 0);
  unchanged(r, before);
});
check('recorded-inspection-foreign-request-grant-or-original-body-never-matches-the-local-record',async()=>{
 const r=await fixture(),v=r.observation(),m=r.manifest();
 for(const [key,value]of [['grantId','foreign'],['requestId','foreign'],['canonicalBodyDigest','sha256:'+'f'.repeat(64)],['maxCostUnits',2]])
  assert.throws(()=>project(F({...v,backend:F({...v.backend,originalRequest:F({...v.backend.originalRequest,[key]:value})})}),m));
 assert.throws(()=>project(v,F({...m,requestKey:F({...m.requestKey,requestId:'foreign'})})));
});
check('recorded-inspection-unknown-execution-or-conflicting-cache-cannot-become-cached-success',async()=>{
 const r=await fixture(),v=r.observation(),m=r.manifest();
 for(const edit of [b=>F({...b,execution:F({...b.execution,terminalClassification:'OUTCOME_UNKNOWN'})}),b=>F({...b,cachedResult:F({...b.cachedResult,resultCode:'different'})}),
  b=>F({...b,originalRequest:F({...b.originalRequest,state:'OUTCOME_UNKNOWN'})}),b=>F({...b,cachedResult:F({...b.cachedResult,statusCode:201})}),b=>F({...b,cachedResult:F({...b.cachedResult,contentType:'text/plain'})})])assert.throws(()=>project(F({...v,backend:edit(v.backend)}),m));
});
check('recorded-inspection-local-response-must-match-backend-code-and-funding-context',async()=>{
 const r=await fixture(),v=r.observation(),m=r.manifest(),response=v.local.responseObservation;
 assert.throws(()=>project(F({...v,local:F({...v.local,responseObservation:null})}),m));
 for(const edit of [{resultCode:'different'},{paymentHash:'f'.repeat(64)},{fundingRevision:99},{network:'zenon:foreign'},
  {fundingResourceUrl:'https://foreign.example.test/funding'},{responseJson:' {"ok":true,"resultCode":"different"}'},{deliveryConfirmed:true}])
  assert.throws(()=>project(F({...v,local:F({...v.local,responseObservation:F({...response,...edit})})}),m));
});
check('recorded-inspection-output-cannot-gain-signing-payment-dispatch-or-confirmed-delivery-authority',async()=>{
 const r=await fixture(),v=project(r.observation(),r.manifest());
 for(const edit of [{authority:'EXECUTE'},{mayStartPayment:true},{maySignPayment:true},{mayDispatchService:true},{deliveryConfirmed:true},
  {serviceDelivery:'CONFIRMED'},{currentAuthority:'LIVE'},{snapshotAtomicAcrossStores:true},{sameProcessObservationOnly:false},{originalCheckpointPinsMatched:false},
  {localReconciliationRequired:false},{recordedResultInspectionVersion:2}])assert.throws(()=>output(F({...v,...edit})));
});
check('recorded-inspection-closed-output-refuses-proof-raw-original-checkpoint-and-unbounded-payload-fields',async()=>{
 const r=await fixture(),v=project(r.observation(),r.manifest());
 for(const key of ['authorizationHeader','serializedCheckpoint','originalRequestJson','paymentHash'])assert.throws(()=>output(F({...v,[key]:'not selected'})));
 assert.throws(()=>output({...v}));assert.throws(()=>output(F({...v,responseJson:'a'.repeat(4097)})));assert.throws(()=>output(F({...v,cachedResult:F({...v.cachedResult,secret:'not selected'})})));
});
check('recorded-inspection-proxy-and-accessor-data-refuse-without-entering-user-hooks',async()=>{
 const r=await fixture(),v=r.observation(),m=r.manifest();let entered=0;
 const accessor={...v};Object.defineProperty(accessor,'backend',{enumerable:true,get(){entered++;throw Error('unselected hook');}});F(accessor);assert.throws(()=>project(accessor,m));
 assert.throws(()=>project(new Proxy(v,{get(){entered++;throw Error('unselected hook');},getPrototypeOf(){entered++;throw Error('unselected hook');}}),m));assert.equal(entered,0);
});
check('recorded-inspection-actual-coordinator-writes-one-bounded-cache-after-the-store-owner-close',async()=>{
 const r=await fixture({write:r=>{assert.equal(r.backendClosed,true);return Promise.resolve(undefined);}}),before=JSON.stringify(r.model.exportState()),result=await r.coordinate();
 assert.equal(result.status,'CLOSED');assert.equal(result.exitCode,0);assert.equal(result.inspectionEntered,true);assert.equal(result.apiCreditRecordedResultInspectionVersion,1);
 assert.equal(r.writes.length,1);assert.equal(r.ownerReads,1);assert.equal(r.backendReads,1);assert.equal(r.channelCloses,1);assert.ok(Buffer.byteLength(r.writes[0])<=4096);
 const value=JSON.parse(r.writes[0]);assert.equal(value.responseJson,r.local.responseObservation.responseJson);powerless(value);unchanged(r,before);
});
check('recorded-inspection-invalid-profile-is-refused-before-any-existing-store-entry',async()=>{
 const r=await fixture();r.text='{}';const result=await r.coordinate();assert.equal(result.status,'BOOTSTRAP_REFUSED');assert.equal(r.ownerReads,0);assert.equal(r.backendReads,0);assert.equal(r.writes.length,0);assert.equal(r.channelCloses,1);
});
check('recorded-inspection-coordinator-rejects-a-result-for-a-foreign-request-before-output',async()=>{
 const r=await fixture({inspect:(profile,r)=>{const c=consume(profile);release(profile);return Promise.resolve(F({...project(r.observation(),c.manifest),requestId:'foreign'}));}}),result=await r.coordinate();
 assert.equal(result.status,'CLOSE_UNKNOWN');assert.equal(r.writes.length,0);assert.equal(r.ownerReads,1);assert.equal(r.channelCloses,1);
});
check('recorded-inspection-expired-result-cannot-write-late-or-upgrade-the-earlier-unknown',async()=>{
 const wait=deferred(),r=await fixture({inspect:(profile)=>{consume(profile);release(profile);return wait.promise;}}),run=r.coordinate();await flush();
 r.now=1000000000n;r.timers[0].callback();const result=await run;assert.equal(result.status,'CLOSE_UNKNOWN');
 wait.resolve(project(r.observation(),r.manifest()));await flush();assert.equal(r.writes.length,0);assert.equal(r.ownerReads,1);assert.equal(r.backendReads,0);assert.equal(r.channelCloses,1);
});
check('recorded-inspection-output-loss-does-not-repeat-the-owner-query-or-clear-model-state',async()=>{
 const r=await fixture({write:()=>Promise.reject(Error('declared output lost'))}),before=JSON.stringify(r.model.exportState()),result=await r.coordinate();
 assert.equal(result.status,'CLOSE_UNKNOWN');assert.equal(r.ownerReads,1);assert.equal(r.backendReads,1);assert.equal(r.writes.length,1);assert.equal(r.channelCloses,1);unchanged(r,before);
});
check('recorded-inspection-output-does-not-echo-capability-proof-payment-checkpoint-or-original-body',async()=>{
 const r=await fixture(),v=await r.run(),text=JSON.stringify(v);for(const secret of [r.input.authorizationHeader,r.packet.serializedCheckpoint,r.input.originalRequestJson])assert.equal(text.includes(secret),false);
 assert.equal(Object.hasOwn(v,'paymentHash'),false);assert.equal(Object.hasOwn(v,'originalRequestJson'),false);assert.equal(v.originalCheckpointPinsMatched,true);
});

checks.push(...recordedExecutionBindingDataCases, ...recordedResultCommitmentDataCases);
const cases=[];for(const{id,run}of checks){try{await run();cases.push({id,status:'PASS'});}catch(e){cases.push({id,status:'FAIL',error:String(e?.message??e)});}}
const failed=cases.filter(c=>c.status!=='PASS').length;
console.log(JSON.stringify({qualification:'G1_G2_RECORDED_RESULT_INSPECTION_DATA',passed:cases.length-failed,failed,cases,
 actualProductCommandReferenceModelAndCombinedReadCore:true,declaredSQLProofFileEpochAndChannelPortsOnly:true,inMemoryReferenceReconstructionOnly:true,
 nativeExecutions:0,SDK:0,SQLite:0,keys:0,signatures:0,sockets:0,nonceSearches:0,nodeChildren:0,actualPrepare:0,payouts:0,
 nativeReopenAcceptance:'NOT_ESTABLISHED',nativeProofVerification:'NOT_ESTABLISHED',nativeRelease:'NOT_ESTABLISHED',LinuxAcceptance:'NOT_ESTABLISHED',fullG1G2:'NOT_ESTABLISHED'}));
if(failed)process.exitCode=1;
