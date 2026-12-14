import { Buffer } from 'node:buffer';
import { types } from 'node:util';
import { commitServiceCreditExecutionResult } from './service-credit-execution-contract.js';
import { computeServiceCreditRequestDigest } from './service-credit-model.js';
import { snapshotOriginalServiceRequestCustodyKey, validateOriginalServiceRequestCustody } from './service-credit-original-request-custody-contract.js';
import { captureApiCreditRecordedServiceResult, validateApiCreditRecordedResponseBinding } from './api-credit-recorded-service-result.js';

const F=Object.freeze,D=Object.getOwnPropertyDescriptor,OWN=Object.hasOwn;
const OUTPUT=['recordedResultInspectionVersion','grantId','requestId','status','backendStatus','resultAvailable','cachedResult','responseJson','source',
 'originalCheckpointPinsMatched','localReconciliationRequired','authority','mayStartPayment','maySignPayment','mayDispatchService','deliveryConfirmed',
 'serviceDelivery','currentAuthority','sameProcessObservationOnly','snapshotAtomicAcrossStores'];
const REQUEST=['modelVersion','grantId','requestId','method','routeId','canonicalBodyDigest','selectedContentType','maxCostUnits'];
function fail(){throw new TypeError('API_CREDIT_RECORDED_RESULT_INSPECTION');}
function record(v){if(v===null||typeof v!=='object'||types.isProxy(v)||!Object.isFrozen(v)||Object.getPrototypeOf(v)!==Object.prototype)fail();return v;}
function data(v,key){record(v);const d=D(v,key);if(!d?.enumerable||!OWN(d,'value'))fail();return d.value;}
function exact(v,names){record(v);if(Reflect.ownKeys(v).length!==names.length)fail();const out={};for(const k of names)out[k]=data(v,k);return out;}

const BACKEND_STATUSES = new Set(['CACHED_SUCCESS', 'NOT_RECORDED', 'RECONCILIATION_REQUIRED',
  'OUTCOME_UNKNOWN', 'NOT_INVOKED', 'ORIGINAL_BINDING_MISMATCH', 'REQUEST_ID_CONFLICT',
  'CLOSED', 'UNAVAILABLE', 'UNAUTHORIZED', 'NOT_FOUND', 'METHOD_NOT_ALLOWED', 'BAD_REQUEST']);

// A missing local original skips the backend read. After a backend read,
// local reconciliation is the only reason to override the observed status.
export function recoveryInspectionStatusMatchesBackend(clientStatus, backendStatus) {
  if (backendStatus === null) return clientStatus === 'CLIENT_ORIGINAL_NOT_RECORDED';
  return BACKEND_STATUSES.has(backendStatus)
    && (clientStatus === 'CLIENT_RECONCILIATION_REQUIRED' || clientStatus === backendStatus);
}

function cache(v){const c=exact(v,['statusCode','contentType','resultCode']);if(c.statusCode!==200||c.contentType!=='application/json')fail();
 const key=snapshotOriginalServiceRequestCustodyKey({grantId:'cached',requestId:c.resultCode});return F({...c,resultCode:key.requestId});}
function noAuthority(v){
 for(const key of ['mayStartPayment','maySignPayment','mayDispatchService','deliveryConfirmed'])if(data(v,key)!==false)fail();
 if(data(v,'authority')!=='NONE'||data(v,'serviceDelivery')!=='NOT_ESTABLISHED')fail();
}
function verifySuccessfulExecution(original, request, execution) {
  if (data(request, 'state') !== 'SUCCEEDED'
      || data(execution, 'terminalClassification') !== 'SUCCEEDED'
      || data(execution, 'fencePhase') !== 'MAY_HAVE_STARTED'
      || data(execution, 'terminalReason') !== null
      || data(execution, 'uncertaintyReason') !== null) fail();

  // Two matching receipt fields alone cannot establish that the recorded
  // charge fits the buyer's original ceiling or the committed offer terms.
  let digest;
  try {
    digest = computeServiceCreditRequestDigest(original, {
      offerId: data(request, 'offerId'),
      offerVersion: data(request, 'offerVersion'),
      costUnits: data(request, 'costUnits'),
    });
  } catch { fail(); }
  if (digest !== data(request, 'requestDigest')) fail();
}
function localResponse(local,key,cached){
 const response=data(local,'responseObservation'),responseStatus=data(local,'responseStatus');
 if(response===null){
  if(responseStatus!=='NOT_OBSERVED')fail();
  return null;
 }
 const original=data(local,'original'),funding=data(local,'funding');
 if(responseStatus!=='LOCAL_DECLARED_SUCCESS_RESPONSE_OBSERVED'||data(response,'responseObservationVersion')!==1
  ||data(response,'scope')!=='LOCAL_DECLARED_HTTP_SUCCESS_RESPONSE'||data(response,'status')!=='DECLARED_SUCCESS_RESPONSE_OBSERVED')fail();
 noAuthority(response);
 for(const name of ['grantId','requestId'])if(data(response,name)!==key[name])fail();
 for(const name of ['paymentHash','fundingResourceUrl','network'])if(data(response,name)!==data(original,name)||data(response,name)!==data(funding,name))fail();
 if(data(response,'fundingRevision')!==data(funding,'revision')||data(response,'resultCode')!==cached.resultCode)fail();
 // Reuse the normal product's exact original/intent byte binding before
 // projecting local response bytes. Backend-only history remains separate.
 try{validateApiCreditRecordedResponseBinding(original,funding,data(local,'dispatchIntent'),response);}catch{fail();}
 const text=data(response,'responseJson');
 captureApiCreditRecordedServiceResult(F({apiCreditServiceResultVersion:1,...key,responseJson:text,resultCode:cached.resultCode,replayed:true,
  source:'LOCAL_RECORDED_RESPONSE',newDispatchRequested:false,authority:'NONE',serviceDelivery:'NOT_ESTABLISHED'}));
 return text;
}
/** Product-only projection of the SAME no-dispatch, proof/checkpoint-bound V6
 * query. A backend cache never clears client uncertainty or grants authority.
 * Only an already-observed local response is returned as exact response JSON. */
export function captureApiCreditRecordedResultInspection(observed,manifest){
 if(arguments.length!==2)fail();record(manifest);const key=snapshotOriginalServiceRequestCustodyKey(data(manifest,'requestKey'));
 noAuthority(observed);
 const current = data(observed, 'status'), local = data(observed, 'local'), backend = data(observed, 'backend');
 if ((local === null) !== (backend === null)) fail();
 const backendStatus = backend === null ? null : data(backend, 'status');
 if ((backend !== null && backendStatus === null) || !recoveryInspectionStatusMatchesBackend(current, backendStatus)) fail();
 let cached=null,responseJson=null;
 if(local!==null){
  const original=validateOriginalServiceRequestCustody(data(local,'original'));
  // Even a cache-only result must refer to the independently selected payment.
  const binding=data(data(manifest,'expectedCheckpointPins'),'binding'),funding=data(local,'funding');
  if(original.grantId!==key.grantId||original.requestId!==key.requestId
   ||original.fundingResourceUrl!==data(manifest,'fundingResourceUrl')||original.paymentHash!==data(binding,'paymentHash'))fail();
  for(const name of ['paymentHash','fundingResourceUrl','network'])if(original[name]!==data(funding,name))fail();
 }
 if(backend!==null){
  for(const name of ['executionAuthorized','paymentAuthorized','signingAuthorized'])if(data(backend,name)!==false)fail();
  if(data(backend,'deliveryStatus')!=='NOT_ESTABLISHED')fail();
  if(backendStatus==='CACHED_SUCCESS'){
   const original=data(local,'original'),request=data(backend,'originalRequest'),execution=data(backend,'execution');
   const expected=JSON.parse(data(original,'originalRequestJson'));
   const executedRequest=data(execution,'request');
   // A cached ledger result and a terminal execution must identify the same
   // original request before this product projection releases a result.
   for(const name of REQUEST)if(data(request,name)!==expected[name]||data(executedRequest,name)!==expected[name])fail();
   for(const name of ['requestDigest','costUnits'])if(data(executedRequest,name)!==data(request,name))fail();
   verifySuccessfulExecution(expected, request, execution);
   cached=cache(data(backend,'cachedResult'));const requestCache=cache(data(request,'cachedResult'));
   if(JSON.stringify(cached)!==JSON.stringify(requestCache))fail();
   // Match the existing durable store's v1 result commitment before releasing
   // any cache or local response. Agreement between two cache copies alone
   // does not bind either copy to the terminal execution's committed result.
   if(data(execution,'resultCommitment')!==commitServiceCreditExecutionResult(cached))fail();
   responseJson=localResponse(local,key,cached);
  }else if(data(backend,'cachedResult')!==null)fail();
 }
 // A terminal provider result does not account for a missing local receipt,
 // including when a reopened payer has no persisted intent or uncertainty flag.
 const inspectionStatus=cached!==null&&responseJson===null?'CLIENT_RECONCILIATION_REQUIRED':current;
 return captureApiCreditRecordedResultInspectionOutput(F({recordedResultInspectionVersion:1,...key,status:inspectionStatus,backendStatus,
  resultAvailable:cached!==null,cachedResult:cached,responseJson,source:cached===null?'NONE':responseJson===null?'BACKEND_CACHE':'LOCAL_RESPONSE_AND_BACKEND_CACHE',
  originalCheckpointPinsMatched:true,localReconciliationRequired:inspectionStatus==='CLIENT_RECONCILIATION_REQUIRED',authority:'NONE',mayStartPayment:false,maySignPayment:false,mayDispatchService:false,
  deliveryConfirmed:false,serviceDelivery:'NOT_ESTABLISHED',currentAuthority:'NOT_ESTABLISHED',sameProcessObservationOnly:true,snapshotAtomicAcrossStores:false}));
}
/** Closed bounded product output. Legacy redacted inspection rejects this shape. */
export function captureApiCreditRecordedResultInspectionOutput(value){
 if(arguments.length!==1)fail();const c=exact(value,OUTPUT),key=snapshotOriginalServiceRequestCustodyKey({grantId:c.grantId,requestId:c.requestId});
 noAuthority(value);
 if(c.recordedResultInspectionVersion!==1||c.originalCheckpointPinsMatched!==true||c.currentAuthority!=='NOT_ESTABLISHED'||c.sameProcessObservationOnly!==true
  ||c.snapshotAtomicAcrossStores!==false||c.localReconciliationRequired!==(c.status==='CLIENT_RECONCILIATION_REQUIRED')||typeof c.resultAvailable!=='boolean')fail();
 if (!recoveryInspectionStatusMatchesBackend(c.status, c.backendStatus)) fail();
 if(c.resultAvailable){
  if(c.backendStatus!=='CACHED_SUCCESS')fail();
  c.cachedResult=cache(c.cachedResult);
  if(c.responseJson!==null){
   captureApiCreditRecordedServiceResult(F({apiCreditServiceResultVersion:1,...key,responseJson:c.responseJson,resultCode:c.cachedResult.resultCode,replayed:true,
    source:'LOCAL_RECORDED_RESPONSE',newDispatchRequested:false,authority:'NONE',serviceDelivery:'NOT_ESTABLISHED'}));
   if(c.source!=='LOCAL_RESPONSE_AND_BACKEND_CACHE')fail();
  }else if(c.source!=='BACKEND_CACHE'||c.status!=='CLIENT_RECONCILIATION_REQUIRED')fail();
 }else if(c.cachedResult!==null||c.responseJson!==null||c.source!=='NONE'||c.backendStatus==='CACHED_SUCCESS')fail();
 const out=F({...c,...key});if(Buffer.byteLength(JSON.stringify(out))>4096)fail();return out;
}
