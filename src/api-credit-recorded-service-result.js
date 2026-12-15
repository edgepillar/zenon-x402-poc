import { Buffer } from 'node:buffer';
import { types } from 'node:util';
import { captureServiceCreditHttpExecuteOriginalInput } from './service-credit-http-execute-dispatch.js';
import { createHash } from 'node:crypto';
import { canonicalJson, sha256Hex } from './canonical.js';
import { createApiCreditServicePacing } from './api-credit-service-pacing.js';
import { snapshotOriginalServiceRequestCustodyKey, validateOriginalServiceRequestCustody,
 serializeOriginalServiceRequestCustody, snapshotOriginalServiceRequestCustodyPolicy, captureOriginalServiceDispatchIntent,
 serializeOriginalServiceDispatchIntent } from './service-credit-original-request-custody-contract.js';

const F=Object.freeze,D=Object.getOwnPropertyDescriptor,OWN=Object.hasOwn,APPLY=Reflect.apply;
const NP=Promise,PP=NP.prototype,THEN=PP.then,CTOR=D(PP,'constructor'),SPECIES=D(NP,Symbol.species);
const OPS=['prepareOriginalFunding','commitOriginalFunding','submitOriginalFunding','handoffToService','submitOriginal'];
const INPUT=['grantId','requestId','originalRequestJson','originalBodyBase64','serviceResourceUrl','authorizationHeader'];
const RESULT=['apiCreditServiceResultVersion','grantId','requestId','responseJson','resultCode','replayed','source','newDispatchRequested','authority','serviceDelivery'];
const ORIGINAL_CONFLICT = Symbol('original conflict');
// The input is a weak key. Neither an error message nor a different
// rejected promise establishes that the submission callback was skipped.
const windowRefusals = new WeakMap();
const rememberRefusal = windowRefusals.set.bind(windowRefusals);
const refusedOperation = windowRefusals.get.bind(windowRefusals);
export function isRecordedServiceWindowRefusal(input, operation) {
 return arguments.length === 2 && operation !== undefined && refusedOperation(input) === operation;
}

// Each view has a different submit method but spends from the same live
// purchase. A matched historical balance can only tighten this local limit.
const issuedBudgets = new WeakMap();
const registerBudget = issuedBudgets.set.bind(issuedBudgets);
const budgetFor = issuedBudgets.get.bind(issuedBudgets);
export function limitIssuedServiceDispatches(submitOriginal, availableUnits) {
 const budget = budgetFor(submitOriginal);
 if (arguments.length !== 2 || new.target || !budget || !Number.isSafeInteger(availableUnits)
     || availableUnits < 0 || Object.is(availableUnits, -0)) fail('INPUT');
 if (availableUnits < budget.remaining) budget.remaining = availableUnits;
}

function error(code){const e=new TypeError('API_CREDIT_SERVICE_RESULT_'+code);Object.defineProperty(e,'code',{value:code});Object.defineProperty(e,'stack',{value:e.message});return F(e);}
function fail(code='UNKNOWN'){throw error(code);}
function record(value){
 if(value===null||typeof value!=='object'||types.isProxy(value)||!Object.isFrozen(value)
  ||![Object.prototype,null].includes(Object.getPrototypeOf(value)))fail();return value;
}
function own(value,key){record(value);const d=D(value,key);if(!d?.enumerable||!OWN(d,'value'))fail();return d.value;}
function fields(value,names,frozen=false){
 if(value===null||typeof value!=='object'||types.isProxy(value)||Object.getPrototypeOf(value)!==Object.prototype
  ||Reflect.ownKeys(value).length!==names.length||frozen&&!Object.isFrozen(value))fail('INPUT');
 const out={};for(const key of names){const d=D(value,key);if(!d?.enumerable||!OWN(d,'value'))fail('INPUT');out[key]=d.value;}return out;
}
function method(value,key){const fn=own(value,key);if(typeof fn!=='function'||types.isProxy(fn)||!Object.isFrozen(fn))fail('INPUT');return fn;}
function same(a,b){return !!a&&!!b&&Reflect.ownKeys(a).length===Reflect.ownKeys(b).length&&Reflect.ownKeys(b).every(k=>OWN(a,k)&&a[k]===b[k]);}
function invariant(){return PP.then===THEN&&D(Object.prototype,'then')===undefined&&same(D(PP,'constructor'),CTOR)&&same(D(NP,Symbol.species),SPECIES);}
function safePromise(value){
 if(!invariant()||!types.isPromise(value)||types.isProxy(value)||Object.getPrototypeOf(value)!==PP)return false;
 const d=D(value,'constructor');return (!d||OWN(d,'value')&&d.value===NP)&&Object.getOwnPropertyNames(value).every(k=>k==='constructor');
}
function discard(value){
 if(types.isPromise(value)&&!types.isProxy(value)&&Object.getPrototypeOf(value)===PP&&invariant()){
  const d=D(value,'constructor');if(!d||OWN(d,'value')&&d.value===NP){try{APPLY(THEN,value,[()=>{},()=>{}]);}catch{}}
 }
}
function observe(value,yes,no){if(!safePromise(value)){discard(value);fail();}const bridge=APPLY(THEN,value,[yes,no]);discard(bridge);}
function capability(){let resolve,reject;const promise=new NP((yes,no)=>{resolve=yes;reject=no;});Object.defineProperty(promise,'constructor',{value:NP});discard(promise);return{promise,resolve,reject};}
function responseCode(text){
 if(typeof text!=='string'||Buffer.byteLength(text)>512)fail();
 const parsed=fields(JSON.parse(text),['ok','resultCode']);
 const code=snapshotOriginalServiceRequestCustodyKey({grantId:'result',requestId:parsed.resultCode}).requestId;
 if(parsed.ok!==true||JSON.stringify({ok:true,resultCode:code})!==text)fail();return code;
}
function responseDigest(domain,text){return 'sha256:'+createHash('sha256').update(domain).update('\0').update(text,'utf8').digest('hex');}
/** Shared pure output check. It supplies no store or execution authority. */
export function validateApiCreditRecordedResponseBinding(original,funding,intent,response){
 if(arguments.length!==4||new.target!==undefined)fail('INPUT');
 // Reuse the retained-original and intent byte contracts at the output boundary.
 // The same owned V6 reader still supplies the local observation and funding.
 const retained=validateOriginalServiceRequestCustody(original);
 for (const key of ['paymentHash','network','fundingResourceUrl']) {
  if (own(funding,key) !== retained[key]) fail();
 }
 const custodyPolicy = snapshotOriginalServiceRequestCustodyPolicy(own(response,'custodyPolicy'), retained.fundingResourceUrl);
 const expected=captureOriginalServiceDispatchIntent(retained,{fundingRevision:own(funding,'revision'),
  challengeDigest:own(response,'challengeDigest'),paymentDigest:own(response,'paymentDigest'),custodyPolicy});
 const intentText=serializeOriginalServiceDispatchIntent(intent);
 if(intentText!==serializeOriginalServiceDispatchIntent(expected))fail();

 // Rebuild the V6 response from bounded data. Hashing the original and the
 // intent alone leaves the response body and result code unchecked.
 const responseJson = own(response,'responseJson');
 const core = {
  responseObservationVersion: 1, scope: 'LOCAL_DECLARED_HTTP_SUCCESS_RESPONSE',
  grantId: retained.grantId, requestId: retained.requestId, fundingResourceUrl: retained.fundingResourceUrl,
  paymentHash: retained.paymentHash, network: retained.network, fundingRevision: expected.fundingRevision,
  challengeDigest: expected.challengeDigest, paymentDigest: expected.paymentDigest, custodyPolicy,
  originalDigest: responseDigest('zenon-x402:response-observation-original-v1', serializeOriginalServiceRequestCustody(retained)),
  dispatchIntentDigest: responseDigest('zenon-x402:response-observation-intent-v1', intentText),
  responseJson, resultCode: responseCode(responseJson), status: 'DECLARED_SUCCESS_RESPONSE_OBSERVED',
  authority: 'NONE', mayStartPayment: false, maySignPayment: false, mayDispatchService: false,
  deliveryConfirmed: false, serviceDelivery: 'NOT_ESTABLISHED',
 };
 const keys = Object.keys(core);
 if (Reflect.ownKeys(response).length !== keys.length + 1) fail();
 for (const key of keys) {
  if (key !== 'custodyPolicy' && own(response,key) !== core[key]) fail();
 }
 if (own(response,'checksum') !== responseDigest('zenon-x402:original-response-observation-v1', canonicalJson(core))) fail();
}
/** A bounded local observation, never provider authentication or authority. */
export function captureApiCreditRecordedServiceResult(value){
 if(arguments.length!==1)fail('INPUT');const c=fields(value,RESULT,true),key=snapshotOriginalServiceRequestCustodyKey({grantId:c.grantId,requestId:c.requestId});
 if(c.apiCreditServiceResultVersion!==1||c.resultCode!==responseCode(c.responseJson)||typeof c.replayed!=='boolean'
  ||c.newDispatchRequested!==!c.replayed||c.source!=='LOCAL_RECORDED_RESPONSE'||c.authority!=='NONE'||c.serviceDelivery!=='NOT_ESTABLISHED')fail();
 return F({...c,grantId:key.grantId,requestId:key.requestId});
}
// The funding lifecycle matched this receipt to the prepared transaction
// and independent handoff pins before entering SERVICE. Reuse the existing
// inspection data without making a new wallet call or retaining the receipt.
function serviceFundingHash(view) {
 if (own(view,'fundingBound')!==true || own(view,'walletClose')!=='CLOSED') fail();
 const owner=own(view,'wallet');
 if (own(owner,'held')!==false || own(owner,'lifecycle')!=='CLOSED' || own(owner,'signingOutcome')!=='RETURNED_DATA') fail();
 const hash=own(own(own(owner,'wallet'),'signedOriginal'),'hash');
 if (typeof hash!=='string' || hash.length!==64 || !/^[0-9a-f]+$/.test(hash)) fail();
 return hash;
}
/** The fixed native product supplies its SAME current V6 reader. DATA controls
 * declare that read/store boundary. No new store, proof, retry or journal. */
export function createApiCreditRecordedServiceResultApplication(configuration){
 if(arguments.length!==1)fail('INPUT');
 return recordedReaders(configuration, null)();
}

// Only the fixed execution-receipt purchase gives result codes a uniqueness
// contract. Other services may legitimately return the same result code.
export function createApiCreditIssuedServiceResultApplication(configuration) {
 if(arguments.length!==1)fail('INPUT');
 return recordedReaders(configuration, new Set())();
}

// The product has already admitted one canonical offer and custody policy.
// Match the payer's digest of the encoded header, not the decoded checkpoint.
export function createApiCreditFixedRecordedServiceResultApplication(configuration, selection) {
 if (arguments.length !== 2 || new.target !== undefined) fail('INPUT');
 return createApiCreditFixedRecordedServiceResultReaders(configuration, selection)();
}

// One fixed lifecycle owns the remembered originals and the operation slot.
// New views have their own activity totals but cannot reset the purchase.
export function createApiCreditFixedRecordedServiceResultReaders(configuration, selection) {
 if (arguments.length !== 2 || new.target !== undefined) fail('INPUT');
 const { paymentRequiredHeader, maxRequests, maxRequestStarts, issuedUnits } =
  fields(selection, ['paymentRequiredHeader', 'maxRequests', 'maxRequestStarts', 'issuedUnits', 'serviceWindowOpen'], true);
 const serviceWindowOpen = method(selection, 'serviceWindowOpen');
 if (typeof paymentRequiredHeader !== 'string' || paymentRequiredHeader.length < 1
  || paymentRequiredHeader.length > 5464 || !Number.isSafeInteger(maxRequests)
  || maxRequests < 1 || maxRequests > 1024
  || !Number.isSafeInteger(maxRequestStarts) || maxRequestStarts < 1 || maxRequestStarts > Math.min(maxRequests, 256)
  || (issuedUnits !== null && (!Number.isSafeInteger(issuedUnits) || issuedUnits < 1))) fail('INPUT');
 const challengeDigest = responseDigest('zenon-x402:payer-recovery-challenge-v1', paymentRequiredHeader);
 return recordedReaders(configuration, issuedUnits === null ? null : new Set(),
  F({ challengeDigest, maxRequests, maxRequestStarts, issuedUnits, serviceWindowOpen }));
}

function recordedReaders(configuration, issuedReceipts, purchase = null) {
 if(!invariant())fail('INPUT');
 const c=fields(configuration,['application','readState','fundingResourceUrl','serviceResourceUrl','network']);
 const app=c.application,methods=fields(app,[...OPS,'inspect','close'],true);
 for(const key of [...OPS,'inspect','close'])method(app,key);
 if(typeof c.readState!=='function'||types.isProxy(c.readState)||!Object.isFrozen(c.readState)
  ||typeof c.network!=='string'||c.network.length<1||c.network.length>128
  ||typeof c.fundingResourceUrl!=='string'||typeof c.serviceResourceUrl!=='string')fail('INPUT');
 const READ=c.readState,FUNDING=c.fundingResourceUrl,SERVICE=c.serviceResourceUrl,NETWORK=c.network;
 let active=false,held=false,closed=false,closing=null,baseCloseRequested=false,baseCloseTerminal=false,baseCloseClean=false;
 let borrowers=0,borrowUnknown=false;const opaqueReceipts=[];
 let servicePaymentHash=null;
 // Seeing a validated row rules out a later fresh submission for that
 // pair, even if the caller supplied different original bytes.
 const observedRows = new Map();
 // Keep the original custody limit for validating V6 rows even when
 // the number of purchased one-unit receipts is smaller.
 const issuedUnits = purchase?.issuedUnits ?? null;
 const dispatchBudget = issuedUnits === null ? null : { remaining: issuedUnits };
 let requestLimit = purchase?.maxRequests ?? null;
 let serviceHandoff = null, observedRevision = null;
 // Accept an existing transport's first count once for the whole purchase.
 // Only a submission by this reader family can advance it after that.
 let serviceStarts = null;
 // A second view can start where the first one stopped, even if neither
 // has a command session. Share the window with the transport count.
 const pacing = purchase === null ? null : createApiCreditServicePacing();
 function historyKey({ grantId, requestId }) {
  // Neither identifier can contain NUL.
  return grantId + '\0' + requestId;
 }
 function available(){if(!invariant()||held||closed||active||borrowers!==0)fail('UNAVAILABLE');}
 function borrow(fn,receiver,args,nullable=false){
  if(borrowers!==0)fail('UNAVAILABLE');borrowers++;let receipt,known=false;
  try{
   receipt=APPLY(fn,receiver,args);
   if(receipt!==null||!nullable){
    record(receipt);
    for(const key of Reflect.ownKeys(receipt)){
     const d=D(receipt,key);if(typeof key!=='string'||key==='then'||!d.enumerable||!OWN(d,'value'))fail();
    }
   }
   known=true;return receipt;
  }catch(caught){
   if(!known){held=true;borrowUnknown=true;if(receipt!==undefined)opaqueReceipts.push(receipt);discard(receipt);}throw caught;
  }finally{borrowers--;requestBaseClose();finishClose();}
 }
 function liveService(expectedStarts = serviceStarts){
  const view=borrow(methods.inspect,app,[]);
  if(closed||held||!invariant()||own(view,'lifecycle')!=='OPEN'||own(view,'held')!==false||own(view,'publicOperationActive')!==false
   ||own(view,'closeRequested')!==false||own(view,'phase')!=='SERVICE')fail('UNAVAILABLE');
  // A missing history entry can lead to dispatch. Check the same payment
  // on both sides of that lookup and across subsequent service calls.
  try{
   const hash=serviceFundingHash(view);
   if(servicePaymentHash===null)servicePaymentHash=hash;
   else if(servicePaymentHash!==hash)fail();
   if (purchase !== null) {
    const binding = own(view, 'serviceHandoff');
    // The lifecycle publishes one immutable binding after successful
    // restoration. A changed owner during a borrowed read invalidates it.
    if (serviceHandoff === null) {
     const data = fields(binding, ['paymentHash', 'grantDigest', 'challengeDigest', 'paymentDigest'], true);
     if (data.paymentHash !== hash || data.challengeDigest !== purchase.challengeDigest) fail();
     for (const digest of [data.grantDigest, data.paymentDigest]) {
      if (typeof digest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(digest)) fail();
     }
     serviceHandoff = binding;
    } else if (serviceHandoff !== binding) fail();
    // The transport outlives this reader. Its lifetime count is independent
    // of both the number of retained rows and the provider's remaining units.
    const service = own(own(view, 'client'), 'service'), transport = own(service, 'native');
    const starts = own(transport, 'requestStarts');
    if (own(service, 'lifecycle') !== 'OPEN' || own(service, 'operationActive') !== false
        || own(transport, 'phase') !== 'OPEN' || own(transport, 'unknown') !== false
        || !Number.isSafeInteger(starts) || Object.is(starts, -0)
        || starts < 0 || starts > purchase.maxRequestStarts
        || (expectedStarts !== null && starts !== expectedStarts)) fail();
    serviceStarts = starts;
   }
  }catch{
   held=true;fail('UNAVAILABLE');
  }
 }
 function candidate(input){
  const selected=fields(input,INPUT),key=snapshotOriginalServiceRequestCustodyKey({grantId:selected.grantId,requestId:selected.requestId});
  if(selected.originalBodyBase64!==''||selected.serviceResourceUrl!==SERVICE)fail('INPUT');
  const captured=captureServiceCreditHttpExecuteOriginalInput({resourceUrl:selected.serviceResourceUrl,
   originalRequestJson:selected.originalRequestJson,authorizationHeader:selected.authorizationHeader});
  if(captured.grantId!==key.grantId||captured.requestId!==key.requestId)fail('INPUT');
  // Match the fixed command session's complete input, including the header.
  // Do not keep the header itself for the read after submission.
  const inputDigest = purchase === null ? null : sha256Hex(selected);
  return{selected:F(selected),expected:F({grantId:key.grantId,requestId:key.requestId,
   originalRequestJson:selected.originalRequestJson,originalBodyBase64:'',serviceResourceUrl:SERVICE,inputDigest})};
 }
 function lookup(expected){
  const view=borrow(READ,undefined,[F({grantId:expected.grantId,requestId:expected.requestId})],true);
  if(closed||held||!invariant())fail();
  const key = historyKey(expected), prior = observedRows.get(key);
  if (view === null) {
   if (prior !== undefined) fail();
   return null;
  }
  const original=own(view,'original'),funding=own(view,'funding'),uncertainty=own(view,'uncertainty');
  // The key and endpoint are fixed before the read. A foreign row or
  // missing observation is not a recoverable caller conflict.
  for (const name of ['grantId', 'requestId', 'originalBodyBase64', 'serviceResourceUrl']) {
   if (own(original, name) !== expected[name]) fail();
  }
  if(own(view,'authority')!=='NONE'||own(view,'evidence')!=='LOCAL_STORE_DECLARED_RECOVERY_STATE'
   ||own(view,'qualification')!=='UNQUALIFIED'||own(view,'serviceOutcome')!=='NOT_ESTABLISHED')fail();
  for(const key of ['custody','submission','undrained','declaredFundingAmbiguitySeen'])if(own(uncertainty,key)!==false)fail();
  if(own(funding,'status')!=='BOUND'||own(funding,'fundingResourceUrl')!==FUNDING||own(funding,'network')!==NETWORK
   ||own(original,'fundingResourceUrl')!==FUNDING||own(original,'network')!==NETWORK
   ||own(original,'paymentHash')!==servicePaymentHash||own(funding,'paymentHash')!==servicePaymentHash)fail();
  const response=own(view,'responseObservation'),intent=own(view,'dispatchIntent');
  if(response===null||intent===null)fail('RECONCILIATION_REQUIRED');
  if(own(view,'dispatchStatus')!=='POSSIBLY_ATTEMPTED'||own(view,'responseStatus')!=='LOCAL_DECLARED_SUCCESS_RESPONSE_OBSERVED')fail();
  validateApiCreditRecordedResponseBinding(original,funding,record(intent),response);
  const checksum = own(response, 'checksum');
  const limit = own(own(response, 'custodyPolicy'), 'maxRequests');
  if (requestLimit !== null && limit !== requestLimit) fail();
  if (purchase !== null) {
   if (own(response, 'challengeDigest') !== purchase.challengeDigest) fail();
   if (own(response, 'paymentDigest') !== serviceHandoff.paymentDigest) fail();
   if (observedRevision !== null && own(response, 'fundingRevision') !== observedRevision) fail();
  }
  if (prior !== undefined && prior.checksum !== checksum) fail();
  // Pin the observed row before comparing the caller's request. No
  // response or proof is retained, and both sets share the custody cap.
  if (issuedReceipts !== null && prior === undefined) {
   const code = own(response, 'resultCode');
   if (!/^sha256:[0-9a-f]{64}$/.test(code)) fail();
   const fingerprint = responseDigest('zenon-x402:buyer-issued-receipt-v1', code);
   if (issuedReceipts.has(fingerprint)) fail();
   issuedReceipts.add(fingerprint);
  }
  if (purchase !== null) observedRevision ??= own(response, 'fundingRevision');
  requestLimit ??= limit;
  // V6 retains the request but no authorization header. A conflicting
  // caller can reveal an existing row without selecting its live input.
  const row = prior ?? { checksum, inputDigest: null };
  if (prior === undefined) observedRows.set(key, row);
  if (own(original, 'originalRequestJson') !== expected.originalRequestJson) return ORIGINAL_CONFLICT;
  if (row.inputDigest !== null && row.inputDigest !== expected.inputDigest) return ORIGINAL_CONFLICT;
  row.inputDigest ??= expected.inputDigest;
  return own(response,'responseJson');
 }
 function finishClose(){
  if(closing===null||active||borrowers!==0)return;
  if(borrowUnknown){closing.reject(error('CLOSE_UNKNOWN'));return;}
  if(!baseCloseTerminal)return;
  if(held||!baseCloseClean)closing.reject(error('CLOSE_UNKNOWN'));else closing.resolve(undefined);
 }
 function requestBaseClose(){
  if(closing===null||baseCloseRequested||borrowers!==0||borrowUnknown)return;
  // Reserve the same stop before entering the child. A missing borrow receipt
  // keeps that owner retained; a late result never authorizes another stop.
  baseCloseRequested=true;
  try{observe(APPLY(methods.close,app,[]),value=>{baseCloseTerminal=true;baseCloseClean=value===undefined;if(!baseCloseClean)held=true;finishClose();},()=>{baseCloseTerminal=true;held=true;finishClose();});}
  catch{baseCloseTerminal=true;held=true;finishClose();}
 }
 function finishFailure(out, cause) {
  active = false;
  const conflict = cause === ORIGINAL_CONFLICT;
  if (!conflict) held = true;
  out.reject(error(conflict ? 'ORIGINAL_CONFLICT' : 'UNKNOWN'));
  finishClose();
 }
 function finishResult(out, value, counts) {
  if (closed || held) {
   finishFailure(out);
   return;
  }
  active = false;
  counts.recordedResults++;
  if (value.replayed) counts.replaysReturned++;
  out.resolve(value);
  finishClose();
 }
 function result(expected,text,replayed){return captureApiCreditRecordedServiceResult(F({apiCreditServiceResultVersion:1,
  grantId:expected.grantId,requestId:expected.requestId,responseJson:text,resultCode:responseCode(text),replayed,
  source:'LOCAL_RECORDED_RESPONSE',newDispatchRequested:!replayed,authority:'NONE',serviceDelivery:'NOT_ESTABLISHED'}));}
 function refuseDispatch(input, out, code) {
  rememberRefusal(input, out.promise);
  active = false;
  out.reject(error(code));
  finishClose();
  return out.promise;
 }
 function service(input,replayOnly,counts){
  let selected,expected,refusal=null;
  try {
   available();
   ({selected,expected}=candidate(input));
   // Count validated pairs once, including first reads after rebinding
   // and rows seen during a caller conflict. Never evict a known pair.
   const spent = issuedUnits !== null && observedRows.size >= issuedUnits;
   const full = requestLimit !== null && observedRows.size >= requestLimit;
   if ((spent || full) && !observedRows.has(historyKey(expected))) {
    if (replayOnly || purchase === null) fail('UNAVAILABLE');
    // Custody may fill with units remaining. Preserve the public error,
    // but confirm non-dispatch only after checking the live grant below.
    refusal = spent ? 'SERVICE_UNITS_EXHAUSTED' : 'INPUT_OR_UNAVAILABLE';
   }
   liveService();
   // A foreign caller input consumes no read, dispatch or original.
   if (purchase !== null && responseDigest('zenon-x402:buyer-service-grant-v1', expected.grantId)
       !== serviceHandoff.grantDigest) fail('INPUT');
  } catch { return NP.reject(error('INPUT_OR_UNAVAILABLE')); }
  active=true;const out=capability();
  try{
   if (refusal !== null) return refuseDispatch(input, out, refusal);
   // Wait before borrowing history. A record may appear during the wait.
   // Known records, explicit reads and exhausted budgets need no timer.
   const mayStart = pacing && !replayOnly && !observedRows.has(historyKey(expected))
       && serviceStarts < purchase.maxRequestStarts && dispatchBudget?.remaining !== 0;
   const ready = mayStart ? pacing.beforeDispatch() : true;
   if (typeof ready === 'boolean') {
    readOrSubmit(input, selected, expected, replayOnly, counts, out, ready);
   } else {
    observe(ready, admitted => {
     try {
      if (closed) { refuseDispatch(input, out, 'SERVICE_WINDOW_CLOSED'); return; }
      liveService();
      readOrSubmit(input, selected, expected, replayOnly, counts, out, admitted);
     } catch { finishFailure(out); }
    }, () => finishFailure(out));
   }
  }catch{finishFailure(out);}
  return out.promise;
 }
 function readOrSubmit(input, selected, expected, replayOnly, counts, out, admitted) {
   const prior=lookup(expected);if(closed||held)fail();
   // A history lookup cannot start a service request, even on a miss.
   liveService();
   // A conflict before dispatch leaves the stored original readable.
   // A mismatch after submission still has an unknown outcome.
   if (prior === ORIGINAL_CONFLICT) finishFailure(out, prior);
   else if(prior!==null){finishResult(out,result(expected,prior,true),counts);}
   else{
    // Never convert an explicit replay into a new economic operation,
    // including the first lookup after binding to a different reader.
    if (replayOnly) fail('RECONCILIATION_REQUIRED');
    // A lookup or a prior pacing wait may have crossed the deadline.
    // Check only a genuine miss, before counting or entering a dispatch.
    if (purchase !== null) {
     // A hit needs no transport. On a miss, stop before V6 can retain
     // a new original or write an intent that cannot reach the wire.
     if (serviceStarts === purchase.maxRequestStarts) return refuseDispatch(input, out, 'SERVICE_STARTS_EXHAUSTED');
     if (admitted !== true) return refuseDispatch(input, out, 'SERVICE_WINDOW_CLOSED');
     const open = purchase.serviceWindowOpen();
     if (typeof open !== 'boolean' || closed || held || !invariant()) fail();
     if (!open) return refuseDispatch(input, out, 'SERVICE_WINDOW_CLOSED');
    }
    // The fixed client is serial and each fresh V6 success requires exactly
    // one service start. A counter mismatch after entry remains uncertain.
    const expectedStarts = purchase === null ? null : serviceStarts + 1;
    // An old local row may already count toward consumption at handoff.
    // Reserve only on a miss, after the last borrowed check. An uncertain
    // submission holds the owner and never restores this allowance.
    if (dispatchBudget) {
     if (dispatchBudget.remaining === 0) return refuseDispatch(input, out, 'SERVICE_UNITS_EXHAUSTED');
     dispatchBudget.remaining--;
    }
    counts.submissionCallbacksEntered++;const operation=APPLY(methods.submitOriginal,app,[selected]);
    observe(operation,value=>{
     try{
      if(value!==undefined||closed||held||!invariant())fail();
      liveService(expectedStarts);
      const observed=lookup(expected);if(typeof observed!=='string'||closed||held)fail();
      liveService(expectedStarts);
      const confirmed = result(expected,observed,false);
      pacing?.completed();
      finishResult(out,confirmed,counts);
     }catch{finishFailure(out);}
    },()=>finishFailure(out));
   }
 }
 function inspectResults(counts){
  if(!invariant())fail('INPUT');const view=borrow(methods.inspect,app,[]),copy={};
  for (const key of Reflect.ownKeys(view)) {
   if (typeof key !== 'string' || key === 'recordedServiceResults') fail();
   if (key === 'serviceHandoff' && purchase !== null) continue;
   Object.defineProperty(copy,key,{value:own(view,key),enumerable:true,configurable:true});
  }
  if(held){Object.defineProperty(copy,'held',{value:true,enumerable:true});Object.defineProperty(copy,'lifecycle',{value:'HELD',enumerable:true});}
  // The child's view can close before this wrapper observes the close receipt
  // and drains its own active submission.
  else if (closed && (
   !baseCloseClean || active
   || D(copy, 'lifecycle')?.value !== 'CLOSED'
   || D(copy, 'publicOperationActive')?.value !== false
  )) {
   Object.defineProperty(copy, 'lifecycle', { value: 'CLOSING', enumerable: true });
  }
  Object.defineProperty(copy,'recordedServiceResults',{value:F({version:1,active,held,closed,...counts,
   authority:'NONE',nativeAcceptance:'NOT_ESTABLISHED'}),enumerable:true});return F(copy);
 }
 const close=F(function close(){
  if(arguments.length!==0)return NP.reject(error('INPUT'));if(closing!==null)return closing.promise;
  closing=capability();closed=true;
  pacing?.stop();
  requestBaseClose();finishClose();return closing.promise;
 });
 return F(function openReader() {
  if (arguments.length !== 0 || new.target !== undefined || !invariant()) fail('INPUT');
  const counts = { submissionCallbacksEntered: 0, recordedResults: 0, replaysReturned: 0 };
  const out = {};
  for (const key of OPS) {
   out[key] = key === 'submitOriginal' ? F(function submitOriginal(input) {
    if (arguments.length !== 1) return NP.reject(error('INPUT'));
    return service(input, false, counts);
   }) : F(function operation(input) {
    if (arguments.length !== 1) return NP.reject(error('INPUT'));
    try { available(); return APPLY(methods[key], app, [input]); }
    catch { return NP.reject(error('UNAVAILABLE')); }
   });
  }
  if (dispatchBudget) registerBudget(out.submitOriginal, dispatchBudget);
  if (purchase !== null) out.replayOriginal = F(function replayOriginal(input) {
   if (arguments.length !== 1) return NP.reject(error('INPUT'));
   return service(input, true, counts);
  });
  out.inspect = F(function inspect() {
   if (arguments.length !== 0) fail('INPUT');
   return inspectResults(counts);
  });
  out.close = close;
  return F(out);
 });
}
