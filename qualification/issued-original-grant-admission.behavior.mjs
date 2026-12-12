// Actual local admission owner, recorded provider controller/backend and
// reference ledger. Every store/service/listener/proof port is memory DATA.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { canonicalJson } from '../src/canonical.js';
import { createIssuedOriginalGrantAdmissionOwner as create } from '../src/issued-original-grant-admission-owner.js';
import { issuedProviderRecoveryDataFixture as provider,issuedProviderRecoveryDataFlush as flush } from './issued-provider-recovery.behavior.mjs';

const F=Object.freeze,checks=[],clone=v=>JSON.parse(JSON.stringify(v));
function check(id,run){checks.push({id,run});}
function deep(v){if(v!==null&&typeof v==='object'){for(const x of Object.values(v))deep(x);F(v);}return v;}
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}
async function fixture(options={}){
 const f=await provider(options.provider??{}),s={fundingReads:0,lookups:0,admissions:0,resultAdmissions:0,closeCalls:0,identity:null,trace:[]};let owner;
 const port=F({providerSnapshot:F(()=>options.view?options.view(f,owner,s):f.root.snapshot()),providerClose:F(()=>{s.closeCalls++;return options.close?options.close(f,owner,s):f.root.close();}),
  readBoundOfficialSnapshot:F(()=>{s.fundingReads++;s.trace.push('funding');return options.fundingSnapshot?options.fundingSnapshot(f,owner,s):F({rows:f.f.s.rows,outcome:f.f.s.raw});}),
  readOriginalFundingGrant:F(identity=>{s.lookups++;s.trace.push('grant');s.identity=identity;return options.lookup?options.lookup(f,owner,s,identity):f.ledger.m.readOriginalFundingGrant(identity);}),
  admitCommittedServiceGrant:F(id=>{s.admissions++;s.trace.push('admit');return options.admit?options.admit(f,owner,s,id):f.root.admitCommittedServiceGrant(id);}),
  admitCommittedServiceGrantResults:F(id=>{s.resultAdmissions++;s.trace.push('admit-results');return options.admitResults?options.admitResults(f,owner,s,id):f.root.admitCommittedServiceGrant(id,'RECORDED_RESULT_ONLY');}),
 });
 const c=f.config.funding.intake,configuration={expectation:f.f.x.expected,selection:c.selection,resourceUrl:c.resourceUrl,maximumPendingReconciliations:f.config.funding.official.maxPendingReconciliations,port};
 if(options.configure)options.configure(configuration);owner=create(configuration);return {...f,owner,t:s,configuration};
}
async function known(options={}){const f=await fixture(options);f.ledger.activate();return f;}
async function held(f){assert.throws(()=>f.owner.admitOriginalCommittedServiceGrant());assert.equal(f.owner.snapshot().held,true);await assert.rejects(f.owner.close());}

check('original-grant-admission-capture-is-inert-and-refuses-extra-or-aliased-ports',async()=>{const f=await fixture();assert.equal(f.t.fundingReads+f.t.lookups+f.t.admissions,0);assert.throws(()=>create({...f.configuration,extra:true}));assert.throws(()=>create({...f.configuration,port:{...f.configuration.port,readOriginalFundingGrant:f.configuration.port.providerClose}}));await f.owner.close();});
check('original-grant-inspection-and-admission-join-funding-at-each-boundary', async () => {
  const f = await known();
  assert.equal(f.owner.inspectOriginalCommittedServiceGrant().status, 'RECORDED');
  assert.deepEqual(f.t.trace, ['funding', 'grant', 'funding']);
  f.t.trace.length = 0;
  assert.equal(f.owner.admitOriginalCommittedServiceGrantResults().serviceMode, 'RECORDED_RESULT_ONLY');
  assert.deepEqual(f.t.trace, ['funding', 'grant', 'funding', 'admit-results', 'funding']);
  await f.owner.close();
});
check('original-grant-admission-refuses-an-unjoined-or-opaque-funding-read', async () => {
  let getterCalls = 0;
  const f = await known({ fundingSnapshot(base) {
    return F({ rows: base.f.s.rows, get outcome() { getterCalls++; throw Error('unexpected reader'); } });
  } });
  const split = { ...f.configuration.port, loadBound: F(() => f.f.s.rows), readOfficialOutcome: F(() => f.f.s.raw) };
  delete split.readBoundOfficialSnapshot;
  assert.throws(() => create({ ...f.configuration, port: split }));
  await held(f);
  assert.equal(getterCalls, 0);
  assert.equal(f.t.lookups + f.t.admissions, 0);
  assert.equal(f.t.fundingReads, 1);
  assert.equal(f.t.closeCalls, 1);
});
check('original-grant-admission-takes-no-caller-grant-or-payment-argument',async()=>{const f=await known();assert.throws(()=>f.owner.admitOriginalCommittedServiceGrant('grant_'+'a'.repeat(64)));assert.equal(f.t.lookups,0);assert.equal(f.t.admissions,0);await f.owner.close();});
check('original-grant-admission-derives-all-original-identity-pins-from-retained-header',async()=>{const f=await known(),r=f.owner.admitOriginalCommittedServiceGrant();assert.equal(r.status,'ADMITTED');assert.equal(f.t.identity.transactionId,'zenontx:'+f.root.snapshot().binding.transactionHash);assert.equal(r.history.authority,'NONE');assert.equal(r.history.mayActivateGrant,false);assert.equal(f.t.admissions,1);assert.equal(f.s.sessions,1);await f.owner.close();});
check('original-grant-admission-not-recorded-keeps-funding-and-ledger-unchanged',async()=>{const f=await fixture(),before=canonicalJson(f.ledger.m.exportState()),r=f.owner.admitOriginalCommittedServiceGrant();assert.equal(r.status,'NOT_READY');assert.equal(r.history.status,'NOT_RECORDED');assert.equal(f.t.admissions,0);assert.equal(f.s.sessions,0);assert.equal(canonicalJson(f.ledger.m.exportState()),before);assert.equal(f.f.s.SDK,0);await f.owner.close();});
check('original-grant-admission-known-absence-is-bounded-and-never-activates',async()=>{const f=await fixture();for(let i=0;i<16;i++)assert.equal(f.owner.admitOriginalCommittedServiceGrant().status,'NOT_READY');assert.throws(()=>f.owner.admitOriginalCommittedServiceGrant());assert.equal(f.t.lookups,16);assert.equal(f.t.admissions,0);assert.equal(f.owner.snapshot().held,false);assert.equal(f.owner.snapshot().grantActivations,0);await f.owner.close();});
check('original-grant-admission-pending-exhausted-and-inflight-never-enter-lookup',async()=>{for(const phase of ['PENDING','EXHAUSTED','FIRST_IN_FLIGHT','OBSERVATION_IN_FLIGHT']){const f=await fixture({provider:{phase}});assert.equal(f.owner.admitOriginalCommittedServiceGrant().status,'NOT_READY');assert.equal(f.t.fundingReads+f.t.lookups+f.t.admissions,0);await f.owner.close();}});
check('original-grant-admission-bound-only-selection-cannot-enter-grant-history', async () => {
  const f = await fixture({ provider: { phase: 'NOT_RECORDED' } });
  assert.equal(f.owner.inspectOriginalCommittedServiceGrant().status, 'NOT_READY');
  assert.equal(f.owner.admitOriginalCommittedServiceGrant().status, 'NOT_READY');
  assert.equal(f.owner.admitOriginalCommittedServiceGrantResults().status, 'NOT_READY');
  assert.equal(f.t.fundingReads + f.t.lookups + f.t.admissions + f.t.resultAdmissions, 0);
  await f.owner.close();
});
check('original-grant-admission-independent-outcome-pin-precedes-lookup',async()=>{const f=await known({configure(c){c.expectation={...c.expectation,outcomeRecordDigest:'sha256:'+'0'.repeat(64)};}});await held(f);assert.equal(f.t.lookups,0);});
check('original-grant-admission-independent-bound-pin-precedes-lookup',async()=>{const f=await known({configure(c){c.expectation={...c.expectation,boundRowDigest:'sha256:'+'0'.repeat(64)};}});await held(f);assert.equal(f.t.lookups,0);});
check('original-grant-admission-budget-policy-is-not-renewed-from-store',async()=>{const f=await known({configure(c){c.maximumPendingReconciliations++;}});await held(f);assert.equal(f.t.lookups,0);});
check('original-grant-admission-bound-change-during-lookup-stops-before-admission',async()=>{const f=await known({lookup(base,owner,s,identity){const r=base.ledger.m.readOriginalFundingGrant(identity);base.f.s.rows=[];return r;}});await held(f);assert.equal(f.t.admissions,0);assert.equal(f.s.sessions,0);});
check('original-grant-admission-outcome-change-during-lookup-stops-before-admission',async()=>{const f=await known({lookup(base,owner,s,identity){const r=base.ledger.m.readOriginalFundingGrant(identity);base.f.s.raw+='\n';return r;}});await held(f);assert.equal(f.t.admissions,0);});
check('original-grant-admission-foreign-or-authoritative-history-is-rejected',async()=>{for(const change of [r=>r.record.transactionId='zenontx:'+'f'.repeat(64),r=>r.mayDispatchService=true]){const f=await known({lookup(base,owner,s,identity){const r=clone(base.ledger.m.readOriginalFundingGrant(identity));change(r);return deep(r);}});await held(f);assert.equal(f.t.admissions,0);}});
check('original-grant-admission-revoked-history-selects-results-without-refresh-or-dispatch',async()=>{const f=await known(),g=f.ledger.m.exportState().grants[0];f.ledger.m.revokeGrant({grantId:g.grantId});const before=canonicalJson(f.ledger.m.exportState()),r=f.owner.admitOriginalCommittedServiceGrant();assert.equal(r.status,'ADMITTED');assert.equal(r.serviceMode,'RECORDED_RESULT_ONLY');assert.equal(r.history.record.storedLifecycle,'REVOKED');assert.equal(f.t.admissions,1);assert.equal(f.s.replaySessions,1);assert.equal(f.s.debits+f.s.executions,0);assert.equal(canonicalJson(f.ledger.m.exportState()),before);await f.owner.close();});
check('original-grant-admission-history-getters-are-never-invoked',async()=>{let hooks=0;const f=await known({lookup(base,owner,s,identity){const r={...base.ledger.m.readOriginalFundingGrant(identity)};Object.defineProperty(r,'record',{enumerable:true,get(){hooks++;throw Error();}});return F(r);}});await held(f);assert.equal(hooks,0);assert.equal(f.t.admissions,0);});
check('original-grant-admission-promise-lookup-is-observed-and-never-admitted',async()=>{const p=deferred(),f=await known({lookup:()=>p.promise});assert.throws(()=>f.owner.admitOriginalCommittedServiceGrant());p.reject(Error('declared read loss'));await flush();assert.equal(f.t.admissions,0);await assert.rejects(f.owner.close());});
check('original-grant-admission-reentrant-second-lookup-is-refused',async()=>{let refused=false;const f=await known({lookup(base,owner,s,identity){assert.throws(()=>owner.admitOriginalCommittedServiceGrant());refused=true;return base.ledger.m.readOriginalFundingGrant(identity);}});assert.equal(f.owner.admitOriginalCommittedServiceGrant().status,'ADMITTED');assert.equal(refused,true);assert.equal(f.t.lookups,1);assert.equal(f.t.admissions,1);await f.owner.close();});
check('original-grant-admission-manual-grant-method-is-fenced-during-lookup',async()=>{const f=await known({lookup(base,owner,s,identity){assert.throws(()=>owner.admitCommittedServiceGrant('grant_'+'a'.repeat(64)));return base.ledger.m.readOriginalFundingGrant(identity);}});f.owner.admitOriginalCommittedServiceGrant();assert.equal(f.t.admissions,1);await f.owner.close();});
check('original-grant-admission-close-reentry-stops-with-no-service-session',async()=>{let closing;const f=await known({lookup(base,owner,s,identity){closing=owner.close();return base.ledger.m.readOriginalFundingGrant(identity);}});await held(f);await assert.rejects(closing);assert.equal(f.t.admissions,0);assert.equal(f.s.sessions,0);assert.equal(f.t.closeCalls,1);});
check('original-grant-admission-lost-admission-result-does-not-repeat',async()=>{const f=await known({admit(base,owner,s,id){base.root.admitCommittedServiceGrant(id);throw Error('declared receipt loss');}});await held(f);assert.equal(f.s.sessions,1);assert.throws(()=>f.owner.admitOriginalCommittedServiceGrant());assert.equal(f.t.admissions,1);assert.equal(f.owner.snapshot().grantActivations,0);});
check('original-grant-admission-changed-row-after-session-creation-closes-provider',async()=>{const f=await known({admit(base,owner,s,id){const r=base.root.admitCommittedServiceGrant(id);base.f.s.rows=[];return r;}});await held(f);assert.equal(f.s.sessions,1);assert.equal(f.root.snapshot().phase,'CLOSED');});
check('original-grant-admission-second-call-cannot-create-another-session',async()=>{const f=await known();f.owner.admitOriginalCommittedServiceGrant();assert.throws(()=>f.owner.admitOriginalCommittedServiceGrant());assert.equal(f.t.admissions,1);assert.equal(f.s.sessions,1);await f.owner.close();});
check('original-grant-admission-manual-ID-path-keeps-its-contract-when-idle',async()=>{const f=await known(),id=f.ledger.m.exportState().grants[0].grantId;assert.equal(f.owner.admitCommittedServiceGrant(id).status,'ADMITTED');assert.equal(f.owner.admitOriginalCommittedServiceGrant().status,'NOT_READY');assert.equal(f.t.lookups,0);await f.owner.close();});
check('original-grant-admission-normal-close-caches-receipt-and-preserves-borrowed-stores',async()=>{const f=await known();f.owner.admitOriginalCommittedServiceGrant();const a=f.owner.close(),b=f.owner.close();assert.equal(a,b);await a;assert.equal(f.t.closeCalls,1);assert.equal(f.owner.snapshot().storesClosed,false);assert.throws(()=>f.owner.admitOriginalCommittedServiceGrant());});
check('original-grant-admission-state-reconstruction-finds-grant-after-lost-local-ID-without-activation',async()=>{const first=await known(),state=first.ledger.m.exportState();await first.root.close();const next=await fixture({provider:{state}});next.ledger.activate=()=>{throw Error('must not activate');};const before=canonicalJson(next.ledger.m.exportState()),r=next.owner.admitOriginalCommittedServiceGrant();assert.equal(r.status,'ADMITTED');assert.equal(next.owner.snapshot().grantActivations,0);assert.equal(next.f.s.SDK,0);assert.equal(next.s.debits+next.s.executions,0);assert.equal(canonicalJson(next.ledger.m.exportState()),before);await next.owner.close();});
check('original-grant-admission-preserves-consumption-across-controller-reconstruction-and-exact-replay',async()=>{const first=await known();first.owner.admitOriginalCommittedServiceGrant();first.send(first.serviceRequest('original'));await flush();const state=first.ledger.m.exportState();await first.owner.close();const next=await fixture({provider:{state}}),r=next.owner.admitOriginalCommittedServiceGrant();assert.equal(r.history.record.consumedUnits,1);next.send(next.serviceRequest('original'));await flush();assert.equal(next.s.debits+next.s.executions,0);assert.equal(next.ledger.m.getGrant(r.grantId).consumedUnits,1);await next.owner.close();});
check('original-grant-admission-exhausted-100-unit-grant-still-replays-without-unit-reset',async()=>{const first=await known();const admitted=first.owner.admitOriginalCommittedServiceGrant();for(let i=0;i<100;i++){first.send(first.serviceRequest('request.'+i));await flush();}assert.equal(first.ledger.m.getGrant(admitted.grantId).availableUnits,0);const state=first.ledger.m.exportState();await first.owner.close();const next=await fixture({provider:{state}}),r=next.owner.admitOriginalCommittedServiceGrant();assert.equal(r.history.record.availableUnits,0);assert.equal(r.history.record.consumedUnits,100);const reply=next.send(next.serviceRequest('request.0'));await flush();assert.equal(reply.res.statusCode,200);assert.equal(next.s.debits+next.s.executions,0);assert.equal(next.ledger.m.getGrant(r.grantId).consumedUnits,100);await next.owner.close();});

export const issuedOriginalGrantAdmissionDataCases=F([...checks]);
export const issuedOriginalGrantAdmissionDataFixture=fixture;
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const cases=[];let current=null,reported=false;
 function report(){if(reported)return;reported=true;const failed=cases.filter(c=>c.status==='FAIL').length;console.log(JSON.stringify({qualification:'G2_ISSUED_ORIGINAL_GRANT_ADMISSION_DATA',passed:cases.length-failed,failed,cases,
  actualLocalAdmissionOwnerRecordedProviderAndReferenceLedger:true,storeSessionListenerAndProofPorts:'DECLARED_DATA_ONLY',activationMetadata:'UNAUTHENTICATED_TRUSTED_RECORD_DATA',modelStateReconstruction:true,exhausted100UnitReplay:true,nativeExecutions:0,SDK:0,SQLite:0,keys:0,signatures:0,sockets:0,nonceSearches:0,nodeChildren:0,actualPrepare:0,payouts:0,
  nativeFreshProcess:'NOT_ESTABLISHED',nativePersistence:'NOT_ESTABLISHED',externalOwnerFencing:'NOT_ESTABLISHED',physicalRelease:'NOT_ESTABLISHED',LinuxAcceptance:'NOT_ESTABLISHED'}));if(failed)process.exitCode=1;}
 function unsettled(){if(current!==null){cases.push({id:current,status:'FAIL',error:'UNSETTLED_DECLARED_DATA_PROMISE'});report();}}
 process.once('beforeExit',unsettled);for(const {id,run}of checks){current=id;try{await run();cases.push({id,status:'PASS'});}catch(e){cases.push({id,status:'FAIL',error:String(e?.message??'unknown').slice(0,256)});}current=null;}
 process.off('beforeExit',unsettled);report();
}
