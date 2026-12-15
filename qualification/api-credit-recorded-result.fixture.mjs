// Actual application/command/reference model. History/file/native children are
// declared memory ports; the trusted mock activation is not funding evidence.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { apiCreditCommandDataFixtures as commands } from './api-credit-command.behavior.mjs';
import { apiCreditApplicationDataFixtures as applications } from './api-credit-application.behavior.mjs';
import { createSdk105ApiCreditApplicationLifecycle } from '../src/zenon/sdk105-api-credit-application-lifecycle.js';
import { captureSdk105ApiCreditProductSelection, consumeSdk105ApiCreditProductSelection,
 captureSdk105NonDpApiCreditProductSelection, consumeSdk105NonDpApiCreditProductSelection,
 bindSdk105ApiCreditProductLifecycleWithRecordedResults } from '../src/zenon/sdk105-api-credit-product-profile.js';
import { captureOriginalServiceRequestCustody, captureOriginalServiceDispatchIntent, serializeOriginalServiceRequestCustody,
 serializeOriginalServiceDispatchIntent } from '../src/service-credit-original-request-custody-contract.js';
import { canonicalJson } from '../src/canonical.js';
import { InMemoryServiceCreditModel } from '../src/service-credit-model.js';

const F=Object.freeze,NOW=2_000_000_000_000;
const EMPTY='sha256:'+createHash('sha256').update('').digest('hex');
const responseDigest=(domain,text)=>'sha256:'+createHash('sha256').update(domain).update('\0').update(text,'utf8').digest('hex');
export function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};}
// Project an existing operator handoff into a first-request inspection.
// These paths are private profile strings only. No store is opened.
export function firstServiceRecoveryProfile(selection, input, maxRequests = 100) {
 const { grantId, requestId, authorizationHeader, serviceResourceUrl } = input;
 const allowedRoot = '/synthetic/recovery';
 return canonicalJson({ recoveryInspectionVersion: 1, selection, requestKey: { grantId, requestId }, authorizationHeader,
  payerOptions: { allowedRoot, databasePath: allowedRoot + '/payer.sqlite', selectedGrantId: grantId, deadlineMs: 500,
   fundingResourceUrl: selection.originalPayment.resourceUrl, custodyPolicy: { policyVersion: 1, maxRequests, serviceResourceUrl } },
  backendOptions: { databasePath: allowedRoot + '/backend.sqlite',
   limits: { busyTimeoutMs: 20, maxStateBytes: 1048576, maxOffers: 8, maxGrants: 8, maxRequests: 100 } } });
}

export function recordedResultFixture({onRead=null,onSubmit=null,requestBudget=128,startBudget=requestBudget,wrapDeclaredApplication=null,wrapDeclaredReadState=null,
 nonDp=false,providerHistory=null,purchase,executeRequest,costUnits}={}){
 let h,s;
 h=commands.fixture({nonDp,providerHistory,purchase,costUnits,createLifecycle(c){
  s={current:true,revoked:false,closed:false,held:false,currentCalls:0,reads:0,submissions:0,reserves:0,begins:0,completes:0,records:new Map(),onRead,onSubmit};
  const owner=F({backend:c.spending.backend,assertCurrent:F(()=>{s.currentCalls++;if(!s.current||s.revoked){s.held=true;throw Error('declared owner unavailable');}}),
   inspect:F(()=>F({spendingFileOwnerVersion:1,lifecycle:s.held?'HELD':s.closed?'CLOSED':s.revoked?'REVOKED':'OPEN',held:s.held,busy:false,
    backendClosed:s.revoked,databaseOpen:!s.closed,physicalCloseEntered:s.closed,physicalCloseReturned:s.closed})),
   revoke:F(()=>{s.revoked=true;}),close:F(()=>{assert.equal(s.revoked,true);s.closed=true;})});
  s.owner=owner;
  // The transport belongs to the client and survives a result-reader rebind.
  s.starts = 0;
  const client=F({...c.client,inspect:F(() => {
   const view = c.client.inspect();
   return F({ ...view, service: F({ lifecycle: view.lifecycle, operationActive: false,
    native: F({ phase: view.lifecycle, unknown: false, requestStarts: s.starts }) }) });
  }),submitOriginal:F(async function submitOriginal(input){
   s.submissions++;const request=JSON.parse(input.originalRequestJson),key={grantId:input.grantId,requestId:input.requestId};
   if (s.starts >= startBudget) throw Error('declared transport exhausted');
   s.starts++;
   assert.equal(input.serviceResourceUrl,new URL(c.fundingResourceUrl).origin+'/service-credit/v1/execute');
   s.reserves++;const reserved=h.model.reserveRequest(request);assert.equal(reserved.replayed,false);
   s.begins++;assert.equal(h.model.beginExecution(key).executionAuthorized,true);h.counts.executions++;
   if(s.onSubmit)await s.onSubmit(input);
   const resultCode=executeRequest?executeRequest(reserved.request):'api.'+input.requestId;
   h.model.completeExecution({...key,cachedResult:{statusCode:200,contentType:'application/json',resultCode}});s.completes++;
   s.records.set(input.requestId,s.recordForPayment(input,h.f.candidate.accountBlock.hash,{},resultCode));
   return undefined;
  })});
  // Build a complete declared history without entering the ledger a second time.
  s.recordForPayment=(input,paymentHash,dispatch={},resultCode='api.'+input.requestId)=>{
   const responseJson=JSON.stringify({ok:true,resultCode});
   const original=captureOriginalServiceRequestCustody({originalRequestJson:input.originalRequestJson,originalBodyBase64:'',serviceResourceUrl:input.serviceResourceUrl},
    {fundingResourceUrl:c.fundingResourceUrl,paymentHash,network:h.policy.network});
   const funding=F({revision:dispatch.fundingRevision??3,status:'BOUND',ambiguityLatched:false,fundingResourceUrl:c.fundingResourceUrl,paymentHash:original.paymentHash,network:original.network});
   // Reproduce the payer store's header digests from the retained wire bytes.
   const bytes=JSON.parse(h.packet.serializedCheckpoint).originalBytes;
   const custodyPolicy=F({policyVersion:1,maxRequests:dispatch.maxRequests??requestBudget,serviceResourceUrl:input.serviceResourceUrl});
   const dispatchIntent=captureOriginalServiceDispatchIntent(original,{fundingRevision:dispatch.revision??funding.revision,
    challengeDigest:responseDigest('zenon-x402:payer-recovery-challenge-v1',dispatch.challengeHeader??bytes.paymentRequirements),
    paymentDigest:responseDigest('zenon-x402:payer-recovery-payment-v1',dispatch.paymentHeader??bytes.paymentPayload),custodyPolicy});
   const responseCore={responseObservationVersion:1,scope:'LOCAL_DECLARED_HTTP_SUCCESS_RESPONSE',status:'DECLARED_SUCCESS_RESPONSE_OBSERVED',
    grantId:input.grantId,requestId:input.requestId,paymentHash:original.paymentHash,network:original.network,fundingResourceUrl:c.fundingResourceUrl,fundingRevision:funding.revision,
    challengeDigest:dispatchIntent.challengeDigest,paymentDigest:dispatchIntent.paymentDigest,
    custodyPolicy,
    originalDigest:responseDigest('zenon-x402:response-observation-original-v1',serializeOriginalServiceRequestCustody(original)),
    dispatchIntentDigest:responseDigest('zenon-x402:response-observation-intent-v1',serializeOriginalServiceDispatchIntent(dispatchIntent)),
    responseJson,resultCode,authority:'NONE',mayStartPayment:false,maySignPayment:false,mayDispatchService:false,deliveryConfirmed:false,serviceDelivery:'NOT_ESTABLISHED'};
   const responseObservation=F({...responseCore,checksum:responseDigest('zenon-x402:original-response-observation-v1',canonicalJson(responseCore))});
   return F({original,funding,dispatchIntent,responseObservation,
    uncertainty:F({custody:false,submission:false,undrained:false,declaredFundingAmbiguitySeen:false}),
    evidence:'LOCAL_STORE_DECLARED_RECOVERY_STATE',qualification:'UNQUALIFIED',authority:'NONE',serviceOutcome:'NOT_ESTABLISHED',
    dispatchStatus:'POSSIBLY_ATTEMPTED',responseStatus:'LOCAL_DECLARED_SUCCESS_RESPONSE_OBSERVED'});
  };
  return createSdk105ApiCreditApplicationLifecycle({client,walletOwner:c.walletOwner,fileOwner:owner,fundingResourceUrl:c.fundingResourceUrl,
   spending:{policy:c.spending.policy,paymentId:c.spending.paymentId,readDay:c.spending.readDay}});
 }});
 const profileFixture=applications.capturedConfiguration(),config=profileFixture.input.configuration.serviceOptions,{official,...transport}=config;
 profileFixture.input.configuration.serviceOptions={...transport,assetInfo:official.assetInfo,contextLimit:official.contextLimit};
 profileFixture.input.productProfileVersion=2;profileFixture.input.paymentRequiredHeader=h.f.input.challenge.paymentRequiredHeader;
 profileFixture.input.purchaseExpectationJson=h.f.purchaseExpectationJson;
 profileFixture.input.configuration.storeOptions.custodyPolicy.maxRequests=requestBudget;
 profileFixture.input.configuration.serviceOptions.transportOptions.maxRequestStarts=startBudget;
 if(nonDp){
  const input=profileFixture.input,funding=input.configuration.fundingOptions;
  const endpoint=path=>F({route:F({hostname:'localhost',ipv4Address:'127.0.0.1',path}),timeoutMs:200,closeGraceMs:100});
  input.productProfileVersion=3;
  input.localReadOptions=F({port:4444,ca:funding.fundingTransportOptions.ca});
  funding.readSessionOptions=F({endpoints:F([endpoint('/rpc/first'),endpoint('/rpc/second')]),accountEndpoint:endpoint('/rpc/account')});
  funding.expectedPublicKey=funding.materialOptions.publicKey;
  delete funding.materialOptions;delete funding.materialWaitMs;
 }
 const selected=(nonDp?captureSdk105NonDpApiCreditProductSelection:captureSdk105ApiCreditProductSelection)(profileFixture.input);
 const profile=(nonDp?consumeSdk105NonDpApiCreditProductSelection:consumeSdk105ApiCreditProductSelection)(selected).profile;
 s.readState=F(key=>{s.owner.assertCurrent();s.reads++;if(key.grantId!==h.grant?.grantId)throw Error('declared foreign grant');
  let value=s.records.get(key.requestId)??null;if(s.onRead)value=s.onRead(value,key,s);s.owner.assertCurrent();return value;});
 if(wrapDeclaredReadState)s.readState=wrapDeclaredReadState(s,s.readState);
 s.h=h;s.profile=profile;s.base=wrapDeclaredApplication?wrapDeclaredApplication(s,h.root):h.root;s.profileFixture=profileFixture;s.selection=selected;
 s.bind=()=>bindSdk105ApiCreditProductLifecycleWithRecordedResults(s.base,profile,s.readState);
 h.root=s.bind();s.root=h.root;
 s.request=(id='request.1',changes={},publicKey='DECLARED_PUBLIC_BYTES')=>{
  const request={modelVersion:1,grantId:h.grant.grantId,requestId:id,method:'POST',routeId:'service-credit.execute.v1',canonicalBodyDigest:EMPTY,selectedContentType:'application/json',maxCostUnits:1,...changes};
  const proof={grantId:request.grantId,maxCostUnits:request.maxCostUnits,proofVersion:1,publicKey,requestId:request.requestId,signature:'DECLARED_INVALID_SIGNATURE_BYTES'};
  return{grantId:request.grantId,requestId:request.requestId,originalRequestJson:JSON.stringify(request),originalBodyBase64:'',
   serviceResourceUrl:new URL(h.f.resourceUrl).origin+'/service-credit/v1/execute',authorizationHeader:'ServiceCredit '+Buffer.from(JSON.stringify(proof)).toString('base64url')};
 };
 s.start=async()=>{await s.root.prepareOriginalFunding(h.f.input);await s.root.commitOriginalFunding({expectedPins:h.packet.expectedPins});
  await s.root.submitOriginalFunding({expectedPins:h.packet.expectedPins});await s.root.handoffToService(h.handoff());};
 s.hydrate=()=>{h.model=InMemoryServiceCreditModel.fromState({now:()=>NOW,deriveCost:()=>1},JSON.parse(JSON.stringify(h.model.exportState())));};
 s.cleanup=async()=>{await s.root.close().catch(()=>{});selected.release();await profileFixture.h.root.close().catch(()=>{});
  for(const r of [h,profileFixture.h]){r.input.destroy();r.output.destroy();}};
 return s;
}
