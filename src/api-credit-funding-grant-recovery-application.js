import { captureApiCreditPurchasedGrantQuery, requireApiCreditPurchasedGrantHandoff } from './api-credit-purchased-grant-handoff.js';
import { captureApiCreditRecordedServiceResult, isRecordedServiceWindowRefusal, limitIssuedServiceDispatches } from './api-credit-recorded-service-result.js';
import { ISSUED_RECEIPT_COST_POLICY } from './service-credit-execution-receipt.js';
import { captureApiCreditOriginalGrantQueryOutput } from './api-credit-original-grant-query-owner.js';
import { captureOriginalFundingServiceHandoffRequest } from './zenon/dynamic-plasma-original-funding-service-handoff-request.js';
import { restoreOriginalPaymentCheckpoint } from './service-credit-pilot-original-payment-checkpoint.js';
import { types } from 'node:util';
import {
  snapshotZenonUnsignedUserSendFields, snapshotZenonUserSendPolicyBinding, validateZenonUnsignedUserSendHash,
} from './zenon/transaction-planner.js';
import { decodeB64Json, encodeB64Json, sameRequirements, sameResource, validatePaymentPayloadEnvelope } from './x402-wire.js';
import { captureFundingPostCheckpointRoute } from './x402-funding-post-checkpoint-route.js';
import { captureOriginalFundingSignerPreparation, captureNonDpOriginalFundingSignerPreparation } from './original-funding-signer-context-custody.js';
import { captureApiCreditFundingGrantRecoveryProfile, projectApiCreditFundingGrantRecoveryRecord } from './api-credit-funding-grant-recovery-record.js';

const F=Object.freeze,D=Object.getOwnPropertyDescriptor,K=Reflect.ownKeys,O=Object.hasOwn,A=Reflect.apply;
const NP=Promise,PP=NP.prototype,THEN=D(PP,'then'),CTOR=D(PP,'constructor'),SPECIES=D(NP,Symbol.species),HELD=new Set();
const SERVICE_WINDOW_CLOSED = Symbol('service window closed');
const serviceRefusals = new WeakMap();
const rememberServiceRefusal = serviceRefusals.set.bind(serviceRefusals);
const serviceRefusal = serviceRefusals.get.bind(serviceRefusals);
const paymentHashRefusals = new WeakMap();
const refusalInput = paymentHashRefusals.get.bind(paymentHashRefusals);
const rememberPaymentHashRefusal = paymentHashRefusals.set.bind(paymentHashRefusals);
const OPS=['prepareOriginalFunding','commitOriginalFunding','submitOriginalFunding','handoffToService','submitOriginal'];
function error(){return new TypeError('API_CREDIT_FUNDING_GRANT_RECOVERY_UNAVAILABLE');}
function fail(){throw error();}
function fields(v,keys,frozen=false){if(v===null||typeof v!=='object'||types.isProxy(v)||Object.getPrototypeOf(v)!==Object.prototype||K(v).length!==keys.length||frozen&&!Object.isFrozen(v))fail();
  const out={};for(const key of keys)Object.defineProperty(out,key,{value:data(v,key),enumerable:true});return out;}
function data(v,key){if(v===null||typeof v!=='object'||types.isProxy(v))fail();const d=D(v,key);if(!d?.enumerable||!O(d,'value'))fail();return d.value;}
function fn(v){if(typeof v!=='function'||types.isProxy(v)||!Object.isFrozen(v))fail();return v;}
function same(a,b){return !!a&&!!b&&K(a).length===K(b).length&&K(b).every(k=>O(a,k)&&a[k]===b[k]);}
function invariant(){return D(Object.prototype,'then')===undefined&&D(Object.prototype,'toJSON')===undefined&&same(D(PP,'then'),THEN)&&same(D(PP,'constructor'),CTOR)&&same(D(NP,Symbol.species),SPECIES);}
function safe(p){if(!invariant()||!types.isPromise(p)||types.isProxy(p)||Object.getPrototypeOf(p)!==PP||Object.getOwnPropertyNames(p).some(k=>k!=='constructor'))return false;
  const c=D(p,'constructor');return c===undefined||O(c,'value')&&c.value===NP;}
function observe(p,yes,no){if(!safe(p))fail();const branch=A(THEN.value,p,[yes,no]);if(!safe(branch))fail();A(THEN.value,branch,[()=>{},()=>{}]);}
function capability(){let resolve,reject;const promise=new NP((a,b)=>{resolve=a;reject=b;});Object.defineProperty(promise,'constructor',{value:NP});A(THEN.value,promise,[()=>{},()=>{}]);return {promise,resolve,reject};}
function rejected(){const c=capability();c.reject(error());return c.promise;}

// These DATA records remain visible to the command encoder after the child
// promise settles. Inspect only stable own values, including the pin leaves.
function frozenRecord(parent, key) {
  const value = data(parent, key);
  if (value === null || typeof value !== 'object' || types.isProxy(value) || !Object.isFrozen(value)) fail();
  return value;
}

function checkPreparedPurchase(packet, serialized, input, route) {
  const pins = fields(data(packet, 'expectedPins'), ['binding', 'digests'], true);
  const binding = fields(pins.binding, ['requestId', 'paymentHash', 'origin', 'contextId'], true);
  const digests = fields(pins.digests, ['requestBody', 'paymentPayload', 'paymentRequirements', 'context'], true);
  // Candidate pins only check internal consistency. Commit must still restore
  // this exact checkpoint with the independently supplied pins before custody.
  const { originalBytes } = restoreOriginalPaymentCheckpoint(serialized, { binding, digests });
  const request = input.originalRequest;
  const pair = frozenRecord(packet, 'pair');
  const challenge = frozenRecord(pair, 'challenge');
  const payload = frozenRecord(frozenRecord(packet, 'paymentPayload'), 'payload');
  const transaction = frozenRecord(payload, 'transaction');
  const hash = data(packet, 'transactionHash');
  if (hash !== binding.paymentHash || !/^[0-9a-f]{64}$/.test(hash)
      || binding.origin !== 'https://' + route.authority
      || binding.requestId !== request.requestId || binding.contextId !== request.contextId
      || originalBytes.requestBody !== request.requestBodyBase64 || originalBytes.context !== request.contextBase64
      || originalBytes.paymentRequirements !== input.challenge.paymentRequiredHeader
      || data(challenge, 'paymentRequiredHeader') !== originalBytes.paymentRequirements
      || data(pair, 'paymentSignatureHeader') !== originalBytes.paymentPayload) fail();

  // A different payment can carry its own internally consistent pins. Check
  // the actual wire fields without treating signature bytes as authenticated.
  const wire = decodeB64Json(originalBytes.paymentPayload, { maxEncodedBytes: 5464, maxDecodedBytes: 4096 });
  validatePaymentPayloadEnvelope(wire);
  const required = input.challenge.paymentRequired;
  const read = input.plannerContext.readInput;
  if (encodeB64Json(wire) !== originalBytes.paymentPayload
      || !sameResource(wire.resource, required.resource) || !sameRequirements(wire.accepted, required.accepts[0])) fail();

  // A block can have a valid hash and still pay for different terms. Check
  // the wire preimage, then bind the matching packet to the original offer.
  const block = wire.payload.transaction;
  const checked = validateZenonUnsignedUserSendHash({ ...block, signature: '' });
  const candidate = fields(transaction, K(checked.accountBlock), true);
  frozenRecord(candidate, 'momentumAcknowledged');
  if (checked.computedHash !== hash || typeof candidate.signature !== 'string'
      || candidate.signature !== data(block, 'signature')) fail();
  const { subject, fieldDigest } = snapshotZenonUnsignedUserSendFields({ ...candidate, signature: '' });
  if (fieldDigest !== checked.fieldDigest) fail();
  const { intentDigest } = snapshotZenonUserSendPolicyBinding({
    bindingVersion: 1, subject, paymentRequired: required, accepted: required.accepts[0],
    payerAddress: read.payerAddress, compiledSporkIds: read.compiledSporkIds,
  });
  if (data(payload, 'intentDigest') !== intentDigest || wire.payload.intentDigest !== intentDigest) fail();
  return hash;
}

/** Match the original operation without retaining the service command or proof. */
export function isApiCreditServiceWindowRefusal(input, operation) {
  return arguments.length === 2 && operation !== undefined && serviceRefusal(input) === operation;
}

/** Only the exact input refused at the funded public handoff boundary matches. */
export function isApiCreditHandoffPaymentHashRefusal(reason, input) {
  return arguments.length === 2 && input !== undefined && refusalInput(reason) === input;
}

function differsOnlyByPaymentHash(input, retained, paymentHash) {
  const request = fields(input, ['originalPayment', 'selectedGrantId', 'paymentRequiredHeader']);
  const original = fields(request.originalPayment, ['resourceUrl', 'serializedCheckpoint', 'expectedPins']);
  const pins = fields(original.expectedPins, ['binding', 'digests']);
  const binding = fields(pins.binding, ['requestId', 'paymentHash', 'origin', 'contextId']);
  if (typeof binding.paymentHash !== 'string' || !/^[0-9a-f]{64}$/.test(binding.paymentHash)
      || binding.paymentHash === paymentHash) return false;
  // The existing public decoder must accept every other part of this input.
  const corrected = { ...request, originalPayment: { ...original,
    expectedPins: { ...pins, binding: { ...binding, paymentHash } } } };
  const checked = captureOriginalFundingServiceHandoffRequest(corrected, retained);
  return /^grant_[0-9a-f]{64}$/.test(checked.selectedGrantId);
}

/** Put the already-created original grant-query proof under the selected
 * spending owner's custody BEFORE checkpoint commit and first funding send.
 * Native binding supplies the same SQL file owner; DATA tests declare ports.
 * No proof generation, query dispatch, replacement payment or retry exists. */
export function createApiCreditFundingGrantRecoveryApplication(configuration){
  if(arguments.length!==1)fail();return createApplication(configuration,false);
}
/** Fixed-product connection: one existing ready-proof lookup precedes handoff.
 * The generic custody component above retains its previous contract. */
export function createApiCreditPurchasedGrantRecoveryApplication(configuration){
  if(arguments.length!==1)fail();return createApplication(configuration,true);
}
/** Fixed non-DP product: pure policy admission precedes the preparation claim
 * and every child/budget/signer operation. No additional owner or journal. */
export function createApiCreditNonDpPurchasedGrantRecoveryApplication(configuration){
  if(arguments.length!==1)fail();return createApplication(configuration,true,true);
}
function createApplication(configuration,purchased,nonDp=false){
  if(!invariant()||HELD.size>=64)fail();
  const c=fields(configuration,['application','custody','paymentId','fundingResourceUrl',...(purchased?['purchase','inspectGrant','lookupPolicy']:[])]);
  if(purchased){fn(c.inspectGrant);if(c.purchase===null||typeof c.purchase!=='object'||types.isProxy(c.purchase)||!Object.isFrozen(c.purchase))fail();}
  const canReplay = c.application !== null && typeof c.application === 'object'
    && !types.isProxy(c.application) && O(c.application, 'replayOriginal');
  const operations = canReplay ? [...OPS, 'replayOriginal'] : OPS;
  const child=fields(c.application,[...operations,'inspect','close'],true),ports=fields(c.custody,['retain','read','assertCurrent'],true);
  for(const value of [...Object.values(child),...Object.values(ports)])fn(value);
  if (canReplay && child.replayOriginal === child.submitOriginal) fail();
  if(typeof c.paymentId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/.test(c.paymentId))fail();
  const route=captureFundingPostCheckpointRoute(c.fundingResourceUrl);
  let held=false,closed=false,active=false,closing=null,childClose=null,prepared=null,originalDigest=null,retained=null,selected=null;
  let preparedHash=null;
  let prepareClaimed=false,commitClaimed=false,commitReturned=false,submissionClaimed=false,retains=0,reads=0,currentChecks=0;
  let custodyActive=false,custodyUnknown=false,childCloseRequested=false,childCloseConfirmed=false;
  let childViewDepth=0,childViewUnknown=false;
  let fundingReturned=false,handoffClaimed=false,querySelection=null,queryReceipt=null,queryActive=false,queryUnknown=false,queryClosed=false,purchaseMatched=false;
  let serviceGrantId=null;
  const opaque=new Set(),retainedFrame=F(()=>[c,childClose,prepared,retained,selected,querySelection,queryReceipt,opaque]);
  function hold(){held=true;HELD.add(retainedFrame);}
  function keep(value){opaque.add(value);try{if(safe(value))observe(value,()=>{},()=>{});}catch{}}
  function childView(){
    // Borrowed inspection can reenter this parent. Do not admit work or stop
    // the child while that synchronous borrower has not returned.
    if(childViewUnknown)fail();
    childViewDepth++;
    let v;
    try{v=A(child.inspect,c.application,[]);if(v===null||typeof v!=='object'||types.isProxy(v)||Object.getPrototypeOf(v)!==Object.prototype||!Object.isFrozen(v))fail();
      if(data(v,'held')!==false)hold();return v;
    }catch{
      // A throw or opaque return does not establish a completed inspection.
      // Retain it without another borrow or a competing stop.
      childViewUnknown=true;if(v!==undefined)keep(v);hold();fail();
    }
    finally{childViewDepth--;if(closing!==null)startChildClose();}
  }
  function childIsClosed(view){
    return data(view,'lifecycle')==='CLOSED'&&data(view,'publicOperationActive')===false;
  }
  function available(){if(!invariant()){hold();fail();}if(closed||held||closing!==null)fail();const v=childView();if(!invariant()){hold();fail();}if(closed||held||closing!==null||data(v,'lifecycle')!=='OPEN'||data(v,'publicOperationActive')!==false)fail();}
  function custodyCall(name,args,kind){
    if(custodyActive||custodyUnknown)fail();custodyActive=true;
    try{const value=A(ports[name],c.custody,args);
      if(kind==='void'?value!==undefined:typeof value!=='string'){keep(value);custodyUnknown=true;hold();fail();}
      return value;
    }catch{custodyUnknown=true;hold();fail();}
    finally{custodyActive=false;if(closing!==null){if(custodyUnknown)closing.reject(error());else startChildClose();}}
  }
  function current(){currentChecks++;custodyCall('assertCurrent',[],'void');if(closed||held||!invariant())fail();}
  function checkRecord(raw){
    const projected=projectApiCreditFundingGrantRecoveryRecord(raw,F({paymentId:c.paymentId,originalDigest,
      checkpointDigest:selected.checkpointDigest,queryDigest:selected.queryDigest}));
    if(projected.profileJson!==selected.profileJson||closed||held)fail();return raw;
  }
  function read(){current();reads++;const value=custodyCall('read',[c.paymentId],'text');
    current();if(checkRecord(value)!==retained)fail();}
  function start(work,count,input){
    if(count!==1||active||childViewDepth!==0)return rejected();
    try{available();}catch{return rejected();}
    const out=capability();active=true;
    function bad(){hold();active=false;out.reject(error());}
    try{const pending=work(input);observe(pending,value=>{
      if(closed||held||!invariant()){bad();return;}
      try{
        // Completion still borrows this operation. A final inspection may
        // observe a stopped/busy child or reenter parent close; neither is
        // permission to deliver a success or admit another original request.
        const view=childView();
        if(closed||held||closing!==null||!invariant()||data(view,'lifecycle')!=='OPEN'
            ||data(view,'publicOperationActive')!==false)fail();
        active=false;
        if (value === SERVICE_WINDOW_CLOSED) {
          // The same open owner remains available for recorded reads.
          rememberServiceRefusal(input, out.promise);
          out.reject(error());
        } else out.resolve(value);
      }catch{bad();}
    },bad);}catch(reason){active=false;out.reject(isApiCreditHandoffPaymentHashRefusal(reason,input)?reason:error());}
    return out.promise;
  }
  function delegate(name,input,after=value=>value){
    const out=capability();let pending;
    try{pending=A(child[name],c.application,[input]);observe(pending,value=>{
      try{if(closed||held||!invariant())fail();
        if(value!==undefined&&(value===null||typeof value!=='object'||types.isProxy(value)||!Object.isFrozen(value)
            ||![Object.prototype,null].includes(Object.getPrototypeOf(value))||D(value,'then')!==undefined))fail();
        out.resolve(after(value));}catch{hold();out.reject(error());}
    },()=>{
      if (purchased && name === 'submitOriginal' && isRecordedServiceWindowRefusal(input, pending)) {
        // Private to start(), which still checks close and the child view.
        out.resolve(SERVICE_WINDOW_CLOSED);
      } else { hold(); out.reject(error()); }
    });}
    catch{keep(pending);hold();out.reject(error());}return out.promise;
  }
  function prepare(input){
    if(prepareClaimed)fail();const original=(nonDp?captureNonDpOriginalFundingSignerPreparation:captureOriginalFundingSignerPreparation)(input,c.fundingResourceUrl);
    // Compare against the same detached snapshot that defines the signer digest.
    const captured = purchased ? JSON.parse(original.preparationInputJson) : null;
    if (purchased && captured.plannerContext.readInput.payerAddress !== data(c.purchase, 'holderId')) fail();
    prepareClaimed=true;originalDigest=original.originalDigest;
    return delegate('prepareOriginalFunding',input,value=>{
      if(data(value,'phase')!=='AWAITING_INDEPENDENT_PINS')fail();
      const packet = purchased ? frozenRecord(value, 'packet') : data(value, 'packet');
      const serialized = data(packet, 'serializedCheckpoint');
      if(typeof serialized!=='string'||serialized.length>32768)fail();
      if (purchased) preparedHash = checkPreparedPurchase(packet, serialized, captured, route);
      prepared=serialized;return value;
    });
  }
  function commit(input){
    if(prepared===null||commitClaimed)fail();const args=fields(input,['expectedPins','originalGrantQueryProfile']);
    const candidate=captureApiCreditFundingGrantRecoveryProfile(args.originalGrantQueryProfile,F({resourceUrl:c.fundingResourceUrl,serializedCheckpoint:prepared,expectedPins:args.expectedPins}));
    // Only the independently restored checkpoint can confirm the prepared identity.
    if(purchased&&preparedHash!==candidate.transactionHash){hold();fail();}
    const purchaseQuery=purchased?captureApiCreditPurchasedGrantQuery(c.purchase,candidate.profileJson,F({resourceUrl:c.fundingResourceUrl,serializedCheckpoint:prepared,expectedPins:candidate.expectedPins}),c.lookupPolicy):null;
    commitClaimed=true;selected=candidate;querySelection=purchaseQuery;
    try{
      current();retains++;const raw=custodyCall('retain',[c.paymentId,candidate.profileJson],'text');
      current();retained=checkRecord(raw);read();
      return delegate('commitOriginalFunding',F({expectedPins:candidate.expectedPins}),value=>{
        if(data(value,'phase')!=='LOCAL_STORE_READBACK_MATCHED'
            ||(purchased&&data(value,'transactionHash')!==selected.transactionHash))fail();
        commitReturned=true;return value;
      });
    }catch{hold();fail();}
  }
  function submit(input){
    if(!commitReturned||submissionClaimed||retained===null)fail();const args=fields(input,['expectedPins']);
    const pins=captureApiCreditFundingGrantRecoveryProfile(selected.profileJson,F({resourceUrl:c.fundingResourceUrl,serializedCheckpoint:prepared,expectedPins:args.expectedPins})).expectedPins;
    submissionClaimed=true;
    try{read();return delegate('submitOriginalFunding',F({expectedPins:pins}),value=>{
      if(data(value,'phase')!=='FUNDING_INTAKE_BOUND'||data(value,'fundingIntakeStatus')!=='BOUND')hold();
      else {
        if(purchased&&data(value,'transactionHash')!==selected.transactionHash)fail();
        fundingReturned=true;
      }
      return value;
    });}catch{hold();fail();}
  }
  function handoff(input){
    if(!purchased)return delegate('handoffToService',input);
    if(!fundingReturned||retained===null||querySelection===null||handoffClaimed)fail();
    const checkpoint=restoreOriginalPaymentCheckpoint(prepared,selected.expectedPins);
    const original=F({resourceUrl:c.fundingResourceUrl,
      serializedCheckpoint:prepared,paymentRequiredHeader:checkpoint.originalBytes.paymentRequirements});
    let checked;
    try {
      checked = captureOriginalFundingServiceHandoffRequest(input, original);
    } catch (reason) {
      if (!differsOnlyByPaymentHash(input, original, checkpoint.binding.paymentHash)) throw reason;
      const refusal = error();
      rememberPaymentHashRefusal(refusal, input);
      throw refusal;
    }
    if(!/^grant_[0-9a-f]{64}$/.test(checked.selectedGrantId))fail();
    const request=F({originalPayment:checked.originalPayment,selectedGrantId:checked.selectedGrantId,paymentRequiredHeader:checked.paymentRequiredHeader});
    // All external originals, pins and grant shape are admitted before the
    // one query claim. The ready profile was purchase-bound before funding.
    // Retain funded custody ambiguity before claiming or opening the lookup.
    try{read();}catch{hold();fail();}
    handoffClaimed=true;queryActive=true;const out=capability();
    const guard=F(function requireCurrentPurchasedGrantLookup(){
      if(arguments.length!==0||!queryActive||closed||held||closing!==null||!invariant())fail();
      current();const view=childView();if(closed||held||closing!==null||data(view,'lifecycle')!=='OPEN'||data(view,'publicOperationActive')!==false)fail();
    });
    function bad(){queryActive=false;if(!queryClosed)queryUnknown=true;hold();out.reject(error());startChildClose();}
    try{
      queryReceipt=A(c.inspectGrant,undefined,[selected.profileJson,guard]);
      observe(queryReceipt,value=>{
        queryActive=false;
        try{
          const observation=captureApiCreditOriginalGrantQueryOutput(value);queryClosed=true;
          requireApiCreditPurchasedGrantHandoff(querySelection,request.selectedGrantId,observation);purchaseMatched=true;
          if(closed||held||closing!==null||!invariant())fail();read();
          // The closed lookup accounts for prior consumption and holds.
          // Never treat the original purchase total as fresh credit again.
          const record = observation.history.record;
          if (c.purchase.costPolicyId === ISSUED_RECEIPT_COST_POLICY && record.availableUnits < record.totalUnits) {
            limitIssuedServiceDispatches(child.submitOriginal, record.availableUnits);
          }
          observe(delegate('handoffToService',request,value=>{
            if(data(value,'phase')!=='SERVICE_CLIENT_OPEN_ORIGINAL_RESTORED'||data(value,'selectedGrantId')!==request.selectedGrantId)fail();
            serviceGrantId=request.selectedGrantId;return value;
          }),out.resolve,bad);
        }catch{bad();}
      },bad);
    }catch{keep(queryReceipt);bad();}
    return out.promise;
  }
  function service(input, replayOnly = false){
    if(!purchased)return delegate('submitOriginal',input);
    // A matched query alone does not establish a service handoff. Reject a
    // foreign grant before the child borrows history or starts a submission.
    if(serviceGrantId===null||data(input,'grantId')!==serviceGrantId)fail();
    const requestId=data(input,'requestId');
    if(typeof requestId!=='string')fail();
    return delegate(replayOnly ? 'replayOriginal' : 'submitOriginal',input,value=>{
      // A mismatch after child entry may follow an actual debit. The delegate
      // holds the owner and never issues a second submission.
      const result=captureApiCreditRecordedServiceResult(value);
      if(result.grantId!==serviceGrantId||result.requestId!==requestId||(replayOnly&&!result.replayed))fail();
      return result;
    });
  }
  const out={};const work={prepareOriginalFunding:prepare,commitOriginalFunding:commit,submitOriginalFunding:submit,
    handoffToService:handoff,submitOriginal:service,replayOriginal:input=>service(input,true)};
  for(const name of (purchased ? operations : OPS))out[name]=F(function(input){return start(work[name],arguments.length,input);});
  out.inspect=F(function inspect(){
    if(arguments.length!==0)fail();
    let view=null;
    if(!childViewUnknown){
      try{view=childView();}catch{if(!childViewUnknown)fail();}
    }
    // Report the local hold without borrowing the child. Child activity
    // remains unknown when no synchronous receipt was established.
    const copy={};
    if(view===null){
      Object.defineProperty(copy,'publicOperationActive',{value:null,enumerable:true});
    }else{
      for(const name of K(view)){
        if(typeof name!=='string'||name==='grantQueryRecovery')fail();
        Object.defineProperty(copy,name,{value:data(view,name),enumerable:true,configurable:true});
      }
    }
    if(held){Object.defineProperty(copy,'held',{value:true,enumerable:true});Object.defineProperty(copy,'lifecycle',{value:'HELD',enumerable:true});}
    // A child snapshot can report CLOSED before the parent's close is confirmed.
    else if(closed&&(!childCloseConfirmed||!childIsClosed(view)))Object.defineProperty(copy,'lifecycle',{value:'CLOSING',enumerable:true});
    Object.defineProperty(copy,'grantQueryRecovery',{value:F({version:1,phase:held?'HELD':retained===null?'NOT_CAPTURED':'CAPTURED',
      prepareClaimed,commitClaimed,commitReturned,submissionClaimed,active,retains,reads,currentChecks,custodyActive,custodyUnknown,childCloseRequested,
      ...(childViewUnknown?{childViewUnknown:true}:{}),
      checkpointDigest:selected?.checkpointDigest??null,queryDigest:selected?.queryDigest??null,
      proofGeneration:false,...(purchased?{queryDispatchRequested:handoffClaimed}:{queryDispatch:false}),
      ...(purchased?{purchasedGrantHandoff:F({version:1,fundingReturned,handoffClaimed,queryActive,queryUnknown,queryCloseObserved:queryClosed,purchaseMatched,maximumQueries:1,grantAuthority:'NOT_REVALIDATED',deliveryLiability:'UNCHANGED'})}:{}),store:'BORROWED_SELECTED_SPENDING_OWNER',nativePersistence:'NOT_QUALIFIED',authority:'NONE'}),enumerable:true});return F(copy);
  });
  function startChildClose(){
    if(closing===null)return;
    if(childViewUnknown){closing.reject(error());return;}
    if(childCloseRequested||childViewDepth!==0||custodyActive||custodyUnknown||purchased&&(queryActive||queryUnknown))return;
    childCloseRequested=true;
    try{childClose=A(child.close,c.application,[]);observe(childClose,value=>{
      try{
        const view=childView();
        if(value!==undefined||held||active||!childIsClosed(view))fail();
        childCloseConfirmed=true;
        closing.resolve(undefined);
      }
      catch{hold();closing.reject(error());}
    },()=>{hold();closing.reject(error());});}catch{hold();closing.reject(error());}
  }
  out.close=F(function close(){
    if(arguments.length!==0)return rejected();if(closing!==null)return closing.promise;
    closing=capability();closed=true;if(active)hold();
    // The parent cannot join an opaque custody borrower. Preserve the same
    // application/file under HELD instead of starting a competing parent close.
    if(custodyUnknown||purchased&&queryUnknown){hold();closing.reject(error());return closing.promise;}
    // A pending lookup can retain the same file guard. Do not start a
    // competing child/file close until that known lookup has returned closed.
    if(purchased&&queryActive){hold();closing.reject(error());return closing.promise;}
    // Reentrant close is revoked now and delegated only after the synchronous
    // custody capability has returned a known receipt.
    startChildClose();return closing.promise;
  });
  return F(out);
}
