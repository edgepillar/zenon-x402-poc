import { types } from 'node:util';

const F=Object.freeze,D=Object.getOwnPropertyDescriptor,A=Reflect.apply,K=Reflect.ownKeys;
const WRITERS=new Set(['prepareDurableExecution','persistDurableExecutionFence','completeDurableExecution','markDurableExecutionUnknown']);
const READ_PREPARATION = 'readDurableExecutionPreparation';
const NP=Promise,PP=NP.prototype,TD=D(PP,'then'),CD=D(PP,'constructor'),SD=D(NP,Symbol.species),THEN=TD.value;
function same(a,b){return !!a&&!!b&&K(a).length===K(b).length&&K(b).every(k=>Object.hasOwn(a,k)&&a[k]===b[k]);}
function invariant(){return D(Object.prototype,'then')===undefined&&D(Object.prototype,'toJSON')===undefined
 &&same(D(PP,'then'),TD)&&same(D(PP,'constructor'),CD)&&same(D(NP,Symbol.species),SD);}
function fail(){throw new TypeError('SERVICE_CREDIT_EXECUTION_REVISION_OWNER');}
function object(v,frozen=false){
 if(v===null||typeof v!=='object'||types.isProxy(v)||Object.getPrototypeOf(v)!==Object.prototype||(frozen&&!Object.isFrozen(v)))fail();
}
function fields(v,names,frozen=true){
 object(v,frozen);if(K(v).length!==names.length)fail();const out={};
 for(const key of names){const d=D(v,key);if(!d?.enumerable||!Object.hasOwn(d,'value'))fail();Object.defineProperty(out,key,{value:d.value,enumerable:true});}
 return F(out);
}
function own(v,key){object(v,true);const d=D(v,key);if(!d?.enumerable||!Object.hasOwn(d,'value'))fail();return d.value;}
function revision(v){if(!Number.isSafeInteger(v)||Object.is(v,-0)||v<0)fail();return v;}

export function hasNonterminalExecution(executionState) {
 const executions = own(executionState, 'executions');
 if (!Array.isArray(executions)) fail();
 for (let index = 0; index < executions.length; index += 1) {
  if (own(executions[index], 'terminalClassification') === 'NONE') return true;
 }
 return false;
}

export function requestSortsBefore(left, right) {
  return left.grantId < right.grantId
    || (left.grantId === right.grantId && left.requestId < right.requestId);
}

export function reservationMatchesLedger(request, input) {
  return request.modelVersion === input.modelVersion
    && request.grantId === input.grantId
    && request.requestId === input.requestId
    && request.method === input.method
    && request.routeId === input.routeId
    && request.canonicalBodyDigest === input.canonicalBodyDigest
    && request.selectedContentType === input.selectedContentType
    && request.maxCostUnits === input.maxCostUnits;
}

function findRequestIndex(records, key, requestOf) {
  let first = 0;
  let last = records.length;
  while (first < last) {
    const middle = (first + last) >>> 1;
    const record = records[middle];
    const request = requestOf(record);
    if (request.grantId === key.grantId && request.requestId === key.requestId) return middle;
    if (requestSortsBefore(request, key)) {
      first = middle + 1;
    } else {
      last = middle;
    }
  }
  return -1;
}

export function findLedgerRequestIndex(ledgerState, key) {
  return findRequestIndex(ledgerState.requests, key, request => request);
}

export function findLedgerRequest(ledgerState, grantId, requestId) {
  const index = findLedgerRequestIndex(ledgerState, { grantId, requestId });
  return index < 0 ? null : ledgerState.requests[index];
}

/** Finds the request in a validated execution snapshot. The caller must
 * still match the request and expected revision in its own transaction. */
export function findDurableExecutionByRequest(executionState, grantId, requestId) {
  const index = findRequestIndex(executionState.executions, { grantId, requestId }, execution => execution.request);
  return index < 0 ? null : executionState.executions[index];
}

export function freshPreparationBlocker(state, ledgerFull) {
  if (state.generation.state === 'SEALED') return 'SERVICE_CREDIT_STORE_EXECUTION_GENERATION_SEALED';
  if (ledgerFull || state.executions.length >= state.capacity) return 'SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED';
  return hasNonterminalExecution(state) ? 'UNRESOLVED_EXECUTION' : null;
}

// The store supplies the validated envelope and captured inputs from one
// transaction. A read may return a receipt or a refusal, never a reservation.
// A null result leaves the unsuccessful writer's original busy error intact.
export function selectServiceCreditExecutionPreparation(envelope, input, maxRequests, inspectOnly) {
  return selectPreparation(envelope, input, maxRequests, inspectOnly, null);
}

// The confirmed view counts legacy records too. Its lookup is read-only
// and can never select a fresh write, even when there is spare capacity.
export function inspectServiceCreditExecutionPreparation(view, input, maxRequests, lookup) {
  return selectPreparation(view, input, maxRequests, true, lookup);
}

function selectPreparation(
  view,
  { expectedRevision, request, selectedDurationMs },
  maxRequests,
  inspectOnly,
  lookup,
) {
  const { revision, executionState } = view;
  if (revision !== expectedRevision) {
    return F({ disposition: 'STALE', revision, request: null, execution: null });
  }
  if (executionState === null) {
    return F({ disposition: 'REFUSED', code: 'SERVICE_CREDIT_STORE_DURABLE_EXECUTION_DISABLED' });
  }
  const original = lookup === null
    ? findLedgerRequest(view.ledgerState, request.grantId, request.requestId)
    : lookup(request);
  if (original !== null && !reservationMatchesLedger(original, request)) {
    return F({ disposition: 'REFUSED', code: 'REQUEST_ID_CONFLICT' });
  }
  const execution = findDurableExecutionByRequest(executionState, request.grantId, request.requestId);
  if (execution !== null) {
    if (execution.selectedDurationMs !== selectedDurationMs) {
      return F({ disposition: 'REFUSED', code: 'SERVICE_CREDIT_STORE_EXECUTION_CONFLICT' });
    }
    return F({ disposition: 'UNCHANGED', revision, request: original, execution });
  }

  const count = lookup === null ? view.ledgerState.requests.length : view.requestCount;
  const blocker = freshPreparationBlocker(executionState, count >= maxRequests);
  if (inspectOnly && blocker === null) return null;
  if (selectedDurationMs > executionState.policy.maxDurationMs) {
    return F({ disposition: 'REFUSED', code: 'SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT' });
  }
  if (original !== null) {
    return F({ disposition: 'REFUSED', code: 'SERVICE_CREDIT_STORE_EXECUTION_INVALID_TRANSITION' });
  }
  if (blocker !== null) return F({ disposition: 'REFUSED', code: blocker });
  return F({ disposition: 'FRESH' });
}

/** Pure claim selection used by the actual SQL transaction. It retains the
 * exact existing ledger/execution objects and selects no economic transition. */
export function selectServiceCreditExecutionOwnershipClaim(value,expectedRevision){
 if(arguments.length!==2)fail();const r=fields(value,['revision','ledgerState','executionState']);
 revision(r.revision);revision(expectedRevision);object(r.ledgerState);
 if(r.executionState!==null)object(r.executionState);
 if(r.revision!==expectedRevision)return F({disposition:'STALE',revision:r.revision,nextRevision:null,ledgerState:null,executionState:null,authority:'NONE'});
 if(r.executionState===null)return F({disposition:'DISABLED',revision:r.revision,nextRevision:null,ledgerState:null,executionState:null,authority:'NONE'});
 if (hasNonterminalExecution(r.executionState)) {
  return F({
   disposition: 'BUSY',
   revision: r.revision,
   nextRevision: null,
   ledgerState: null,
   executionState: null,
   authority: 'NONE',
  });
 }
 if(r.revision===Number.MAX_SAFE_INTEGER)fail();
 return F({disposition:'APPLIED',revision:r.revision,nextRevision:r.revision+1,ledgerState:r.ledgerState,executionState:r.executionState,authority:'NONE'});
}
function discard(value){try{
 if(!invariant()||!types.isPromise(value)||types.isProxy(value)||Object.getPrototypeOf(value)!==PP||D(value,'then')!==undefined)return;
 const d=D(value,'constructor');if(d&&(!Object.hasOwn(d,'value')||d.value!==NP))return;
 const q=A(THEN,value,[()=>{},()=>{}]);A(THEN,q,[()=>{},()=>{}]);
}catch{}}
function argumentsFor(name,args){
 if(!Array.isArray(args)||types.isProxy(args)||Object.getPrototypeOf(args)!==Array.prototype)fail();
 const count=D(args,'length')?.value,expected=name==='getDurableExecutionSnapshot'?0:1;
 if(count!==expected||K(args).length!==count+1)fail();if(count===0)return F([]);
 const d=D(args,'0');if(!d?.enumerable||!Object.hasOwn(d,'value'))fail();object(d.value);
 const keys=K(d.value);if(keys.length>16)fail();const value={};
 for(const key of keys){if(typeof key!=='string'||['then','toJSON','__proto__','constructor','prototype'].includes(key))fail();
  const field=D(d.value,key);if(!field?.enumerable||!Object.hasOwn(field,'value'))fail();Object.defineProperty(value,key,{value:field.value,enumerable:true});}
 if(WRITERS.has(name)||name===READ_PREPARATION)revision(own(F(value),'expectedRevision'));return F([F(value)]);
}

/** Revision control over fixed synchronous store ports. Construction is inert.
 * An idle initialized snapshot takes one strict revision CAS. A current
 * BUSY receipt returns null without acquiring a revision. Foreign writes
 * retire this owner; observing their revision never acquires a replacement.
 * Store authentication, SQL durability, funding ownership and physical lifetime
 * remain the native host's. This controller grants no invocation authority. */
export function createServiceCreditExecutionRevisionOwner(port){
 if (arguments.length !== 1) fail();
 return createRevisionController(port, true);
}

/** Observe the revision before making the first reservation. The owner is
 * bound to the revision returned by a successful atomic preparation. */
export function createServiceCreditExecutionPreparationOwner(port) {
 if (arguments.length !== 1) fail();
 return createRevisionController(port, false);
}

function createRevisionController(port, claimOnRead) {
 if (!invariant()) fail();
 const p = fields(port, claimOnRead
  ? ['readSnapshot', 'claim', 'invoke', 'knownRefusal']
  : ['readSnapshot', 'invoke', 'knownRefusal']);
 for(const fn of Object.values(p))if(typeof fn!=='function'||types.isProxy(fn)||!Object.isFrozen(fn))fail();
 if(new Set(Object.values(p)).size!==Object.keys(p).length)fail();
 let claimed=false,held=false,busy=false,at=null,reads=0,claims=0,calls=0,writes=0,refusals=0;
 // An unclaimed contender can forget its CAS target without forgetting
 // the newest committed revision it has already observed.
 let observedRevision = null;
 const retained=[];
 function hold(value){held=true;if(value!==undefined){retained.push(value);discard(value);}fail();}
 function live(){if(held)fail();if(busy||!invariant())hold();}
 function read(){
  let raw;reads++;try{raw=A(p.readSnapshot,undefined,[]);}catch(error){hold(error);}
  let r;try{r=fields(raw,['revision','executionState']);revision(r.revision);
   if(r.executionState!==null){object(r.executionState,true);}
  }catch{hold(raw);}if(held)fail();if(!invariant())hold();return raw;
 }
 function current(){const raw=read();if(own(raw,'revision')!==at||own(raw,'executionState')===null)hold(raw);return raw;}
 function observePreparation() {
  const snapshot = read();
  const next = own(snapshot, 'executionState') === null ? null : own(snapshot, 'revision');
  if (observedRevision !== null && (next === null || next < observedRevision)) hold(snapshot);
  observedRevision = next;
  return snapshot;
 }
 function initial(){
  if (!claimOnRead) {
   const before = observePreparation();
   at = observedRevision;
   return before;
  }
  const before=read();
  if(own(before,'executionState')===null)return before;
  const expected=own(before,'revision');if(expected===Number.MAX_SAFE_INTEGER)hold();
  let raw;claims++;try{raw=A(p.claim,undefined,[F({expectedRevision:expected})]);}catch(error){hold(error);}
  let r;try{r=fields(raw,['disposition','revision','executionState']);
   const confirmed = revision(r.revision);
   if (r.disposition === 'BUSY' && confirmed === expected && r.executionState === null) {
    if (held || !invariant()) fail();
    return null;
   }
   if(r.disposition!=='APPLIED'||confirmed!==expected+1||r.executionState===null)fail();object(r.executionState,true);
  }catch{hold(raw);}if(held)fail();if(!invariant())hold();at=r.revision;
  const after=current();claimed=true;return after;
 }
 const call=F(function call(name,args){
  const readPreparation = !claimOnRead && name === READ_PREPARATION;
  const revisionBound = WRITERS.has(name) || readPreparation;
  if(arguments.length!==2||typeof name!=='string'||(!revisionBound&&name!=='getDurableExecutionSnapshot'&&name!=='getRequest'))fail();
  const selected=argumentsFor(name,args);live();busy=true;
  try{
   if(name==='getDurableExecutionSnapshot')return claimed?current():initial();
   const firstPrepare = !claimOnRead && !claimed && at !== null
    && (name === 'prepareDurableExecution' || readPreparation);
   if (!claimed && !firstPrepare) hold();
   if(revisionBound){if(own(selected[0],'expectedRevision')!==at)hold();}
   else current();
   // Revision-bound operations compare it inside their own SQL transaction.
   // Invocation has its own current check. The first preparation can lose
   // without owning a revision. Later stale writes still retire this owner.
   calls++;
   let value;try{value=A(p.invoke,undefined,[name,selected]);}
   catch(error){
    if(held)fail();let known;try{known=A(p.knownRefusal,undefined,[error]);}catch(other){hold(other);}
    if (held || !invariant()) hold(known);
    if (known === false) hold(error);
    if (known !== true) {
     if (claimOnRead || name !== 'prepareDurableExecution') hold(known);
     // A confirmed grant expiry is a write but never a reservation. Keep a
     // contender unclaimed and require an existing owner to verify its CAS.
     let next;
     try {
      const ack = fields(known, ['kind', 'revision']);
      next = revision(ack.revision);
      if (ack.kind !== 'GRANT_EXPIRY_COMMITTED' || next !== at + 1) fail();
     } catch { hold(known); }
     writes++;
     if (firstPrepare) observedRevision = next;
     else at = next;
    }
    if (firstPrepare) {
     // This transaction refused the request before granting ownership. The
     // current owner can advance the ledger while this contender reads back.
     observePreparation();
     at = null;
    } else {
     current();
    }
    if (known === true) refusals++;
    throw error;
   }
   if(held)fail();if(!invariant())hold();
   if(revisionBound){
    let disposition,next;try{disposition=own(value,'disposition');next=revision(own(value,'revision'));
     if (firstPrepare && disposition === 'STALE' && next > at
         && own(value, 'request') === null && own(value, 'execution') === null) {
      observedRevision = next;
      at = null;
      return value;
     }
     if(disposition==='APPLIED'){if(readPreparation||at===Number.MAX_SAFE_INTEGER||next!==at+1)fail();}
     else if(disposition!=='UNCHANGED'||next!==at)fail();
    }catch{hold(value);}if(disposition==='APPLIED'){at=next;claimed=true;writes++;}
   }else if(value!==null){try{object(value,true);}catch{hold(value);}}
   if(!revisionBound)current();return value;
  }finally{busy=false;}
 });
 const assertCurrent=F(function assertCurrent(){if(arguments.length!==0)fail();live();if(!claimed)fail();busy=true;
  try{current();return undefined;}finally{busy=false;}});
 const snapshot=F(function snapshot(){if(arguments.length!==0)fail();return F({executionRevisionOwnerVersion:1,claimed,held,busy,
  revision:at,reads,claims,calls,writes,knownUnchangedRefusals:refusals,opaqueRetained:retained.length,
  automaticReclaim:false,authority:'NONE',nativeDurability:'NOT_ESTABLISHED',externalOwnerFencing:'NOT_ESTABLISHED'});});
 return F({call,assertCurrent,snapshot});
}
