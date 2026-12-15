// Actual product writes, reference-model reconstruction, combined V6 read core,
// owner and coordinator. SQL/proof/file/epoch/channel ports are declared DATA.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { recordedResultFixture } from './api-credit-recorded-result.fixture.mjs';
import { purchaseExpectationFixture, settlementFixture } from './api-credit-purchase-expectation.fixture.mjs';
import { ISSUED_RECEIPT_COST_POLICY, issuedExecutionReceiptCode } from '../src/service-credit-execution-receipt.js';
import { InMemoryServiceCreditModel } from '../src/service-credit-model.js';
import { createServiceCreditExecutionContract, prepareServiceCreditExecution, fenceServiceCreditExecution,
 completeServiceCreditExecution } from '../src/service-credit-execution-contract.js';
import { canonicalJson, paymentIntentDigest } from '../src/canonical.js';
import { restoreOriginalPaymentCheckpoint } from '../src/service-credit-pilot-original-payment-checkpoint.js';
import { createServiceCreditCustodiedBackendRecoveryCore } from '../src/service-credit-custodied-backend-recovery-core.js';
import { decodeApiCreditRecoveryInspectionProfile, consumeApiCreditRecoveryInspectionProfile,
 releaseApiCreditRecoveryInspectionProfile } from '../src/api-credit-recovery-inspection-profile.js';
import { runServiceCreditRecordedResultInspectionOwner } from '../src/service-credit-recovery-inspection-owner.js';
import { runApiCreditRecordedResultInspectionCoordinator } from '../src/api-credit-recovery-inspection-coordinator.js';

const F=Object.freeze,NOW=2_000_000_000_000;
export function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};}
// Declare the provider's V2 terms independently of the recovery reader.
// Only the model validates this record. No inclusion or signature is proven.
export function providerHistory(purchase, packet) {
 const { offer, selection, terms, authorityProfile: authority } = purchase.expectation;
 const required = purchase.paymentRequired, accepted = required.accepts[0];
 const transactionId = 'zenontx:' + packet.transactionHash;
 const digest = (domain, value) => 'sha256:' + createHash('sha256').update(domain + '\0').update(canonicalJson(value)).digest('hex');
 return { offer, activation: {
  activationVersion: 2, evidenceVersion: 1, inclusionAuthorizationDigest: 'sha256:' + 'e'.repeat(64),
  authorityProfileId: authority.profileId, authorityProfileVersion: authority.profileVersion,
  verifierVersion: authority.verifierVersion, authorityRecordDigest: authority.recordDigest,
  confirmationPolicy: authority.confirmationPolicy, chainProfile: authority.chainProfile,
  fundingPolicyId: offer.fundingPolicyId, fundingPolicyVersion: offer.fundingPolicyVersion,
  providerId: offer.providerId, serviceId: offer.serviceId, resourceId: offer.resourceId, resourceBinding: offer.resourceBinding,
  ...selection, totalUnits: terms.totalUnits, expiresAt: terms.expiresAt, payer: selection.holderId,
  scheme: accepted.scheme, paymentFlow: accepted.extra.paymentFlow, network: accepted.network,
  asset: accepted.asset, amount: accepted.amount, payee: accepted.payTo,
  paymentResourceDigest: digest('zenon-x402-service-credit-payment-resource-v1', required.resource),
  paymentRequirementDigest: digest('zenon-x402-service-credit-payment-requirement-v1', accepted),
  paymentIntentDigest: 'sha256:' + paymentIntentDigest(required, accepted), grantFundingCommitment: purchase.fundingCommitment,
  sourceSettlementId: settlementFixture(authority, transactionId), transactionId, evidenceState: 'MOMENTUM_INCLUDED',
 } };
}
// Build one completed execution per retained request. A full grant must
// also be readable as a complete provider ledger, including the other 99.
function executionHistory(capacity, issued) {
  const policy = F({ policyId: 'inspection.execution.fixture', policyVersion: 1, maxDurationMs: 100 });
  let state = createServiceCreditExecutionContract({
    ledgerId: 'inspection.execution.fixture', policy, capacity,
  });
  function execute(row) {
    const request = {};
    for (const name of ['modelVersion', 'grantId', 'requestId', 'requestDigest', 'method', 'routeId',
      'canonicalBodyDigest', 'selectedContentType', 'maxCostUnits', 'costUnits']) request[name] = row[name];
    const prepared = prepareServiceCreditExecution({
      state, request, policy, selectedDurationMs: 100, wallClockStartMs: 0,
    });
    const { executionId } = prepared.execution;
    const fenced = fenceServiceCreditExecution({
      state: prepared.state, executionId, wallClockNowMs: 1,
    }).fenceTransitionCandidate;
    const resultCode = issued ? issuedExecutionReceiptCode(executionId) : 'api.' + row.requestId;
    const resultCommitment = 'sha256:' + createHash('sha256')
      .update('zenon-x402:service-credit-sqlite-result-v1\0')
      .update(canonicalJson({ statusCode: 200, contentType: 'application/json', resultCode })).digest('hex');
    const completed = completeServiceCreditExecution({
      state: fenced.state, executionId, resultCommitment, wallClockNowMs: 2,
    });
    assert.equal(completed.winner, 'SUCCEEDED');
    state = completed.state;
    return resultCode;
  }
  function select(key) {
    const execution = state.executions.find(({ request }) =>
      request.grantId === key.grantId && request.requestId === key.requestId);
    assert.ok(execution);
    return { execution, executionState: state };
  }
  return { execute, select };
}

export async function resultInspectionFixture(options={}){
 const count=options.fullGrant?100:options.requestCount??1;
 const costUnits=options.costUnits??1;
 const purchase=purchaseExpectationFixture(options.issued ? p=>{p.offer.costPolicyId=ISSUED_RECEIPT_COST_POLICY;} : null);
 const executions=executionHistory(count,options.issued);
 const setup=recordedResultFixture({requestBudget:100,purchase,costUnits,executeRequest:executions.execute,providerHistory(purchase,packet){
  const history=providerHistory(purchase,packet);
  if(options.editProvider)options.editProvider(history);
  return history;
 }});
 await setup.start();
 let input=setup.request('request.1',{maxCostUnits:costUnits});
 const inputs=new Map([[input.requestId,input]]);
 await setup.root.submitOriginal(input);
 for(let i=1;i<count;i++){
  const next=setup.request('item.'+i,{maxCostUnits:costUnits});
  inputs.set(next.requestId,next);
  await setup.root.submitOriginal(next);
  if(options.selectLast)input=next;
 }
 const packet=setup.h.packet,key=F({grantId:input.grantId,requestId:input.requestId});
 const saved=options.dispatch
  ? setup.recordForPayment(input,packet.expectedPins.binding.paymentHash,options.dispatch,setup.records.get(input.requestId).responseObservation.resultCode)
  : setup.records.get(input.requestId);
 const model=InMemoryServiceCreditModel.fromState({now:()=>NOW,deriveCost:()=>{throw Error('inspection cannot price');}},JSON.parse(JSON.stringify(setup.h.model.exportState())));
 const originalCounts=F({...setup.h.counts});await setup.cleanup();
 let local=options.missingResponse?F({...saved,responseObservation:null,responseStatus:'NOT_OBSERVED',uncertainty:F({...saved.uncertainty,submission:true})}):saved;
 const root='/synthetic/recovery',raw={recoveryInspectionVersion:1,
  selection:{originalPayment:{resourceUrl:setup.h.f.resourceUrl,serializedCheckpoint:packet.serializedCheckpoint,expectedPins:packet.expectedPins},selectedGrantId:key.grantId,paymentRequiredHeader:packet.paymentRequiredHeader??setup.h.f.input.challenge.paymentRequiredHeader},
  payerOptions:{databasePath:root+'/payer.sqlite',allowedRoot:root,fundingResourceUrl:setup.h.f.resourceUrl,
   custodyPolicy:{policyVersion:1,maxRequests:100,serviceResourceUrl:input.serviceResourceUrl},selectedGrantId:key.grantId,deadlineMs:500},
  backendOptions:{databasePath:root+'/backend.sqlite',limits:{busyTimeoutMs:20,maxStateBytes:65536,maxOffers:8,maxGrants:8,maxRequests:100}},requestKey:key,authorizationHeader:input.authorizationHeader};
 const r={raw,text:canonicalJson(raw),input,key,packet,model,originalCounts,local,backendHandle:{},trace:[],localClosed:false,readerClosed:false,
  epochCurrent:true,backendClosed:false,payerCloseCalls:0,backendCloseCalls:0,backendReads:0,localReads:0,checkpointReads:0,ownerReads:0,now:0n,timers:[],writes:[],channelClosed:false,channelCloses:0};
 const checkpoint=restoreOriginalPaymentCheckpoint(packet.serializedCheckpoint,packet.expectedPins);
 Object.assign(r, executions.select(key), { purchase });
 r.history = Array.from(setup.records.values());
 r.profiles = () => Array.from(inputs.values(), original => canonicalJson({
  ...raw, requestKey: { grantId: original.grantId, requestId: original.requestId },
  authorizationHeader: original.authorizationHeader,
 }));
 // Declare the provider observation independently of the retained local response.
 r.outcome = (status = options.backendStatus ?? 'CACHED_SUCCESS') => {
  const empty = { status, revision: null, originalRequest: null, execution: null, cachedResult: null,
   executionAuthorized: false, paymentAuthorized: false, signingAuthorized: false, deliveryStatus: 'NOT_ESTABLISHED' };
  if (status === 'NOT_RECORDED') return F({ ...empty, revision: 7 });
  const request = model.getRequest(key);
  if (status === 'CACHED_SUCCESS') return F({ ...empty, revision: 7, originalRequest: request,
   execution: r.execution, cachedResult: request.cachedResult });
  if (status === 'RECONCILIATION_REQUIRED') return F({ ...empty, revision: 7, originalRequest: request });
  if (status !== 'NOT_INVOKED' && status !== 'OUTCOME_UNKNOWN') return F(empty);
  const released = status === 'NOT_INVOKED';
  return F({ ...empty, revision: 7,
   originalRequest: F({ ...request, state: released ? 'FAILED_RELEASED' : status, cachedResult: null }),
   execution: F({ ...r.execution, terminalClassification: status, resultCommitment: null,
    fencePhase: released ? 'PREPARED' : 'MAY_HAVE_STARTED', terminalReason: released ? 'RECOVERY_PREPARED' : null,
    uncertaintyReason: released ? null : 'DISCONNECTED' }),
  });
 };
 r.manifest=()=>{const profile=decodeApiCreditRecoveryInspectionProfile(r.text),c=consumeApiCreditRecoveryInspectionProfile(profile);releaseApiCreditRecoveryInspectionProfile(profile);return c.manifest;};
 r.observation=()=>F({recoveryVersion:1,status:'CLIENT_RECONCILIATION_REQUIRED',local:r.local,backend:r.outcome(),authority:'NONE',
  mayStartPayment:false,maySignPayment:false,mayDispatchService:false,deliveryConfirmed:false,serviceDelivery:'NOT_ESTABLISHED',currentAuthority:'NOT_ESTABLISHED',nextStep:'RECONCILIATION_REQUIRED'});
 r.ports=F({
  openBackend:F(()=>{r.trace.push('backend-open');return r.backendHandle;}),
  openPayer:F((manifest,backend)=>{
   assert.equal(backend,r.backendHandle);r.trace.push('payer-open');
   const localClient=options.openLocal ? options.openLocal(manifest) : F({
    readOriginalRecoveryState:F(given=>{
     assert.equal(given.grantId,key.grantId);assert.ok(inputs.has(given.requestId));
     r.localReads++;if(!r.epochCurrent||r.localClosed)throw Error('declared stale owner');
     if(options.readLocal)return options.readLocal(r,given);
     assert.deepEqual(given,key);return options.absentOriginal?null:r.local;}),
    readOriginal:F(()=>r.local.original),readOriginalRecoveryKeys:F(()=>F([key])),
    readOriginalPaymentCheckpoint:F(pins=>{r.checkpointReads++;assert.deepEqual(pins,packet.expectedPins);
     if(options.changedCheckpoint&&r.checkpointReads>=2)return F({...checkpoint,authorization:'changed'});return checkpoint;}),
    close:F(()=>{r.payerCloseCalls++;r.trace.push('payer-close');if(options.closeThrow)throw Error('declared payer close refused');
     if(options.closePromise)return options.closePromise;r.localClosed=true;return Promise.resolve(options.nonvoidClose?true:undefined);}),
    snapshot:F(()=>F({resource:F({phase:r.localClosed?'RELEASED':'OPEN',slotHeld:!r.localClosed,admissionClosed:r.localClosed,
     storeCloseAttempts:r.localClosed?1:0,storeCloseOutcome:r.localClosed?'RETURNED':'NOT_ATTEMPTED'}),
     close:F({requested:r.payerCloseCalls===1,outcome:r.localClosed?'DRAINED':'WAITING',childUncertainty:false,unknownUndrained:false})}))
   });
   const backendReader=F({readExactOriginal:F((envelope,expected)=>{
    r.backendReads++;r.trace.push('backend-read');
    const original=inputs.get(expected.requestId);
    assert.equal(envelope.rawHeaders[1],original.authorizationHeader);
    assert.deepEqual(expected,JSON.parse(original.originalRequestJson));
    if(options.revokeDuringRead)r.epochCurrent=false;
    if(options.changeOriginalDuringRead)r.local=F({...r.local,uncertainty:F({...r.local.uncertainty,custody:true})});
    return options.outcome?options.outcome(r.outcome(),r,expected):r.outcome();
   }),close:F(()=>{r.readerClosed=true;})});
   r.localClient=localClient;r.backendReader=backendReader;
   r.payer=createServiceCreditCustodiedBackendRecoveryCore(localClient,backendReader,key.grantId,'PAYER_OWNED_BACKEND_BORROWED',false,true,true,options.pairedHistory===true);
   if(options.openPromise)return options.openPromise;return Promise.resolve(r.payer);
  }),
  closeBackend:F(handle=>{assert.equal(handle,r.backendHandle);r.backendCloseCalls++;r.trace.push('backend-close');
   if(options.backendCloseThrow)throw Error('declared backend close refused');r.backendClosed=true;return undefined;})
 });
 r.fundingReads=0;
 r.recordedPorts=F({...r.ports,readFunding:F((handle,grantId,paymentHash)=>{
  assert.equal(handle,r.backendHandle);assert.equal(grantId,key.grantId);assert.equal(paymentHash,packet.expectedPins.binding.paymentHash);
  r.fundingReads++;
  if(options.readFunding)return options.readFunding(r,grantId,paymentHash);
  const state=model.exportState(),grant=state.grants.find(g=>g.grantId===grantId&&g.transactionId==='zenontx:'+paymentHash);
  if(!grant)return null;
  const offer=state.offers.find(o=>o.offerId===grant.offerId&&o.offerVersion===grant.offerVersion);
  return F({revision:7,grant,offer,grantRequestCount:state.requests.filter(row=>row.grantId===grantId).length});
 })});
 r.guard=F(()=>{if(r.expired)throw Error('declared expired read');});
 r.run=async()=>{
  const p=decodeApiCreditRecoveryInspectionProfile(r.text),c=consumeApiCreditRecoveryInspectionProfile(p);
  try{return await runServiceCreditRecordedResultInspectionOwner({manifest:c.manifest,authorizationHeader:c.authorizationHeader,serializedCheckpoint:c.serializedCheckpoint,ports:r.recordedPorts,requireOpening:r.guard});}
  finally{releaseApiCreditRecoveryInspectionProfile(p);}
 };
 r.coordinatorPorts=F({
  readProfile:F(g=>{g();return options.readProfile?options.readProfile(r):Promise.resolve(r.text);}),
  inspectOriginal:F(async(profile,g)=>{g();r.ownerReads++;if(options.inspect)return options.inspect(profile,r,g);
   const c=consumeApiCreditRecoveryInspectionProfile(profile);
   try{return await runServiceCreditRecordedResultInspectionOwner({manifest:c.manifest,authorizationHeader:c.authorizationHeader,serializedCheckpoint:c.serializedCheckpoint,ports:r.recordedPorts,requireOpening:g});}
   finally{releaseApiCreditRecoveryInspectionProfile(profile);}
  }),
  writeResult:F((line,g)=>{g();r.writes.push(line);return options.write?options.write(r):Promise.resolve(undefined);}),
  close:F(()=>{r.channelCloses++;r.channelClosed=true;return Promise.resolve(undefined);}),
  inspect:F(()=>F({lifecycle:r.channelClosed?'CLOSED':'OPEN',held:false,reading:false,writing:false})),clock:F(()=>r.now),
  armTimer:F((budget,callback)=>{const token=F({budget,callback});r.timers.push(token);return token;}),cancelTimer:F(()=>undefined)
 });
 r.coordinate=()=>runApiCreditRecordedResultInspectionCoordinator({arguments:F({mode:'RECORDED_RESULT',recordedResultFd:3,outputFd:6,bootstrapMs:1000}),ports:r.coordinatorPorts});
 return r;
}
