// Actual ownership/configuration code; all file, SQL, root/listener and release
// capabilities below are declared memory DATA. Native adapter is NOT imported.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { fileURLToPath } from 'node:url';
import {
  admitRecordedIssuedProviderStore as admitRecorded,
  createIssuedProviderStoreOwner as create,
  isIssuedProviderServiceOfferRefusal,
  startIssuedProviderForControl as startForControl,
} from '../src/issued-provider-store-owner.js';
import { createServiceCreditExecutionContract } from '../src/service-credit-execution-contract.js';
import { captureIssuedProviderOwnedConfiguration as capture } from '../src/issued-provider-owned-configuration.js';
import { officialOutcomeCustodyDataFixture } from './official-outcome-custody.behavior.mjs';
import { issuedProviderRecoveryDataFixture as recorded,issuedProviderRecoveryDataFlush as flush } from './issued-provider-recovery.behavior.mjs';

const F=Object.freeze,checks=[],DEFAULT=F(['admitCommittedServiceGrant','resumeOriginalSettlement','activateOriginalCommittedFunding']);
const ASYNC=new Set(['resumeOriginalSettlement','activateOriginalCommittedFunding','reconcileOriginalFunding','recoverOriginalFundingFirstResult']);
function check(id,run){checks.push({id,run});}
function deep(v){if(v!==null&&typeof v==='object'){for(const x of Object.values(v))deep(x);F(v);}return v;}
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}
function view(s){return deep({phase:s.rootClosed?'CLOSED':'OPEN',uncertain:false,admissionRevoked:s.rootClosed,activeOperations:0,fundingBusy:false,serviceOpening:false,
 fundingCloseDone:s.rootClosed,serviceCloseDone:s.rootClosed,queryCloseDone:s.rootClosed,
 ingress:{phase:s.rootClosed?'CLOSED':s.listening?'LISTENING':'DORMANT',closeClean:s.rootClosed?1:0,closeUncertain:0,trackedSockets:0,trackedRequests:0,trackedHandlers:0,ownedTimers:0},
 funding:{closed:s.rootClosed,held:false,active:false}});}
function fixture(options={}){
 const s={trace:[],claimed:false,listening:false,rootClosed:false,service:F({role:'service'}),intake:F({role:'intake'}),operatorCalls:0},pending=deferred(),names=options.methods??DEFAULT;let owner;
 const root={start:F(()=>{s.trace.push('start');if(options.start)return options.start(s,pending,owner);s.listening=true;return Promise.resolve(F({status:'LISTENING'}));}),
  close:F(()=>{s.trace.push('root-close');if(options.close)return options.close(s,pending,owner);s.rootClosed=true;return Promise.resolve(undefined);}),
  snapshot:F(()=>options.view?options.view(s,owner):view(s))};
 for(const name of names)root[name]=F((...args)=>{s.operatorCalls++;if(options.operation)return options.operation(name,args,s,pending,owner);const v=F({status:'ADMITTED',authority:'NONE'});return ASYNC.has(name)?Promise.resolve(v):v;});
 if(options.shape)options.shape(root,s);const selected=F(root);
 const port=F({claim:F(()=>{s.trace.push('claim');if(options.claim)return options.claim(s,owner);s.claimed=true;return 'CLAIMED';}),
  openServiceStore:F(()=>{s.trace.push('service-open');return options.service?options.service(s,pending,owner):s.service;}),
  openIntakeStore:F(()=>{s.trace.push('intake-open');return options.intake?options.intake(s,pending,owner):s.intake;}),
  openProvider:F((service,intake)=>{s.trace.push('provider-open');assert.equal(service,s.service);assert.equal(intake,s.intake);return options.provider?options.provider(selected,s,pending,owner):Promise.resolve(selected);}),
  inspectExecutions:F(value=>{assert.equal(value,s.service);return options.executions?options.executions(s):F({generation:'OPEN',unresolved:0});}),
  closeIntakeStore:F(value=>{s.trace.push('intake-close');assert.equal(value,s.intake);return options.closeIntake?options.closeIntake(s,pending,owner):undefined;}),
  closeServiceStore:F(value=>{s.trace.push('service-close');assert.equal(value,s.service);return options.closeService?options.closeService(s,pending,owner):undefined;}),
  release:F(()=>{s.trace.push('release');if(options.release)return options.release(s,owner);s.claimed=false;return undefined;})});
 owner=create({methods:names,port});return {s,pending,owner,port,root:selected};
}
function configuration(){
 const selection=officialOutcomeCustodyDataFixture(2).config,spies={calls:0},now=F(()=>{spies.calls++;return 1000;}),noop=()=>{spies.calls++;};
 return {spies,c:{applicationMode:'FRESH',serviceStore:{databasePath:'/synthetic/provider/service.sqlite',allowedRoot:'/synthetic/provider',deriveCost:F(()=>{spies.calls++;return 1;}),now,busyTimeoutMs:1000,maxStateBytes:4194304,maxOffers:1,maxGrants:1,maxRequests:128},
  intakeStore:{databasePath:'/synthetic/provider/intake.sqlite',allowedRoot:'/synthetic/provider',ledgerDomain:'owned.fixture',maxChallenges:1},
  offer:{modelVersion:1,providerId:'provider.fixture',serviceId:'service.fixture',resourceId:'resource.fixture',resourceBinding:'sha256:'+'a'.repeat(64),offerId:selection.serviceSelection.offerId,offerVersion:selection.serviceSelection.offerVersion,costPolicyId:'cost.fixed',fundingPolicyId:'funding.once',fundingPolicyVersion:1},
  funding:{intake:{authorityRecord:'declared authority DATA',deriveFundingTerms:F(noop),now,observerRoot:'/synthetic/provider/observers',observerCatchUp:{maximumPageEntries:1,maximumBackfillSpan:1,maximumMembersPerMomentum:1},selection:selection.serviceSelection,resourceUrl:selection.resourceUrl},
   official:{localFacilitator:F({declared:true}),validateChallenge:F(()=>noop()),reconcilePendingSettlement:F(()=>noop()),maxPendingReconciliations:2},maxIntakeAttempts:1,closeBudgetMs:1000},
  service:{execute:F(()=>noop()),selectedDurationMs:1},transport:{origin:new URL(selection.resourceUrl).origin,generation:{generationId:'owned.fixture',generationVersion:1},
   limits:{maxHeaderBytes:16384,maxHeaderCount:64,maxConcurrentSockets:8,maxConnectionStarts:128,maxConcurrentRequests:8,maxRequestStarts:128,tlsHandshakeDeadlineMs:50,headerDeadlineMs:50,requestResponseDeadlineMs:100,idleSocketDeadlineMs:100,startDeadlineMs:100,closeGraceMs:200,metricsCounterLimit:1000},
   bind:{host:'127.0.0.1',port:0,exclusive:true},tlsMaterial:{key:Buffer.from('declared key DATA'),cert:Buffer.from('declared certificate DATA')}},recovery:null,observation:null}};
}
async function heldStart(f){await assert.rejects(f.owner.start());assert.equal(f.owner.snapshot().held,true);await assert.rejects(f.owner.close());assert.equal(f.s.trace.includes('intake-close'),false);assert.equal(f.s.trace.includes('service-close'),false);assert.equal(f.s.trace.includes('release'),false);}

check('owned-provider-configuration-and-owner-creation-have-no-operational-callbacks',async()=>{const x=configuration(),selected=capture(x.c),f=fixture();assert.equal(x.spies.calls,0);assert.deepEqual(f.s.trace,[]);assert.equal(selected.configuration.storageMode,'CREATE_NEW');assert.equal(selected.methods.includes('activateOriginalCommittedFunding'),true);selected.release();await f.owner.close();});
check('owned-provider-configuration-captures-paths-offer-and-bounds-before-entry',()=>{const x=configuration();for(const change of [c=>c.intakeStore.databasePath=c.serviceStore.databasePath,c=>c.serviceStore.maxGrants=2,c=>c.serviceStore.maxRequests=99,c=>c.serviceStore.maxOffers=2,c=>c.intakeStore.testHooks={},c=>c.offer.offerVersion++,c=>c.recovery={boundRowDigest:'sha256:'+'0'.repeat(64),outcomeRecordDigest:'sha256:'+'0'.repeat(64)}]){const v=configuration();change(v.c);assert.throws(()=>capture(v.c));assert.equal(v.spies.calls,0);}assert.equal(x.spies.calls,0);});
check('owned-provider-recorded-mode-is-explicit-existing-only-with-independent-pins',()=>{const x=configuration();x.c.applicationMode='RECORDED';x.c.recovery={boundRowDigest:'sha256:'+'a'.repeat(64),outcomeRecordDigest:'sha256:'+'b'.repeat(64)};const v=capture(x.c);assert.equal(v.configuration.storageMode,'OPEN_EXISTING');assert.equal(v.methods.includes('admitOriginalCommittedServiceGrant'),true);assert.equal(v.methods.includes('activateOriginalCommittedFunding'),true);assert.equal(x.spies.calls,0);v.release();});
check('owned-provider-unpaid-mode-is-fresh-on-existing-stores', () => {
  const fresh = capture(configuration().c), { c, spies } = configuration();
  c.applicationMode = 'UNPAID';
  const { configuration: unpaid, methods, release } = capture(c);
  assert.deepEqual([unpaid.applicationMode, unpaid.storageMode, unpaid.recovery], ['FRESH', 'OPEN_EXISTING', null]);
  assert.deepEqual(methods, fresh.methods);
  assert.equal(spies.calls, 0);
  release();
  fresh.release();
  c.recovery = { boundRowDigest: `sha256:${'a'.repeat(64)}`, outcomeRecordDigest: `sha256:${'b'.repeat(64)}` };
  assert.throws(() => capture(c));
});
check('owned-provider-configuration-getters-never-run',()=>{const x=configuration();let hooks=0;Object.defineProperty(x.c.serviceStore,'now',{enumerable:true,get(){hooks++;throw Error();}});assert.throws(()=>capture(x.c));assert.equal(hooks,0);assert.equal(x.spies.calls,0);});
check('owned-provider-tls-byte-copies-are-independent-and-release-clears-only-the-copies',()=>{const x=configuration(),v=capture(x.c),key=v.configuration.transport.tlsMaterial.key,cert=v.configuration.transport.tlsMaterial.cert,first=key[0];x.c.transport.tlsMaterial.key.fill(77);assert.equal(key[0],first);v.release();v.release();assert.equal(key.every(v=>v===0),true);assert.equal(cert.every(v=>v===0),true);assert.equal(x.c.transport.tlsMaterial.key[0],77);assert.equal(x.spies.calls,0);});
check('owned-provider-claims-before-stores-and-starts-one-actual-selected-root',async()=>{const f=fixture(),a=f.owner.start(),b=f.owner.start();assert.equal(a,b);assert.deepEqual(await a,{status:'LISTENING'});assert.deepEqual(f.s.trace,['claim','service-open','intake-open','provider-open','start']);assert.equal(f.owner.snapshot().phase,'OPEN');assert.equal(f.owner.snapshot().providerStartCalls,1);await f.owner.close();});
check('owned-provider-clean-close-orders-root-intake-service-and-lease-release',async()=>{const f=fixture();await f.owner.start();const a=f.owner.close(),b=f.owner.close();assert.equal(a,b);await a;assert.deepEqual(f.s.trace.slice(-4),['root-close','intake-close','service-close','release']);assert.equal(f.owner.snapshot().phase,'CLOSED');assert.equal(f.owner.snapshot().released,true);assert.equal(f.owner.snapshot().physicalRelease,'NOT_ESTABLISHED');assert.equal(f.s.claimed,false);await assert.rejects(f.owner.start());});
check('owned-provider-close-before-start-acquires-no-store-or-provider',async()=>{const f=fixture();await f.owner.close();assert.deepEqual(f.s.trace,['release']);await assert.rejects(f.owner.start());assert.equal(f.owner.snapshot().held,false);});
check('owned-provider-known-lease-refusal-has-no-store-opening-or-fallback',async()=>{const f=fixture({claim:()=> 'REFUSED'});await assert.rejects(f.owner.start());assert.equal(f.owner.snapshot().held,false);assert.equal(f.owner.snapshot().phase,'REFUSED');assert.deepEqual(f.s.trace,['claim','release']);await f.owner.close();assert.deepEqual(f.s.trace,['claim','release']);});
check('owned-provider-promised-service-opening-is-not-adopted-and-rejection-is-observed',async()=>{const f=fixture({service:(s,p)=>p.promise}),work=f.owner.start();await assert.rejects(work);f.pending.reject(Error('declared service open loss'));await flush();await assert.rejects(f.owner.close());assert.deepEqual(f.s.trace,['claim','service-open']);assert.equal(f.owner.snapshot().held,true);});
check('owned-provider-intake-opening-loss-retains-first-store-without-force-close',async()=>{const f=fixture({intake(){throw Error('declared intake open loss');}});await heldStart(f);assert.deepEqual(f.s.trace,['claim','service-open','intake-open']);});
check('owned-provider-aliased-store-handles-never-reach-provider-opening',async()=>{const f=fixture({intake:s=>s.service});await heldStart(f);assert.equal(f.owner.snapshot().providerOpenCalls,0);});
check('owned-provider-opaque-opening-result-does-not-invoke-then-getters',async()=>{let hooks=0;const f=fixture({provider(){return F({get then(){hooks++;throw Error();}});}});await heldStart(f);assert.equal(hooks,0);});
check('owned-provider-close-during-opening-rejects-and-closes-late-root-once-with-stores-held',async()=>{const f=fixture({provider:(root,s,p)=>p.promise}),work=f.owner.start();await assert.rejects(f.owner.close());f.pending.resolve(f.root);await assert.rejects(work);await flush();assert.equal(f.s.trace.filter(v=>v==='root-close').length,1);assert.equal(f.s.trace.includes('start'),false);assert.equal(f.s.trace.includes('intake-close'),false);assert.equal(f.s.trace.includes('service-close'),false);await assert.rejects(f.owner.start());assert.equal(f.owner.snapshot().held,true);});
check('owned-provider-returned-root-accessors-are-not-invoked',async()=>{let hooks=0;const f=fixture({shape(root){Object.defineProperty(root,'start',{enumerable:true,get(){hooks++;throw Error();}});}});await heldStart(f);assert.equal(hooks,0);});
check('owned-provider-listen-result-must-match-real-listening-contract',async()=>{const f=fixture({start:s=>{s.listening=true;return Promise.resolve(undefined);}});await heldStart(f);assert.equal(f.s.trace.filter(v=>v==='root-close').length,1);});
check('owned-provider-listen-rejection-never-closes-borrowed-or-unknown-opening-resources',async()=>{const f=fixture({start:()=>Promise.reject(Error('declared listen loss'))});await heldStart(f);assert.equal(f.owner.snapshot().serviceCloseCalls+f.owner.snapshot().intakeCloseCalls,0);});
check('owned-provider-root-close-must-be-a-genuine-promise',async()=>{const f=fixture({close:s=>{s.rootClosed=true;return undefined;}});await f.owner.start();await assert.rejects(f.owner.close());assert.equal(f.s.trace.includes('intake-close'),false);assert.equal(f.s.claimed,true);assert.equal(f.owner.close(),f.owner.close());});
check('owned-provider-nonvoid-root-close-is-held-before-sql-close',async()=>{const f=fixture({close:s=>{s.rootClosed=true;return Promise.resolve(true);}});await f.owner.start();await assert.rejects(f.owner.close());assert.equal(f.owner.snapshot().intakeCloseCalls+f.owner.snapshot().serviceCloseCalls,0);});
check('owned-provider-live-native-metrics-prevent-sql-close-despite-closed-label',async()=>{const f=fixture({view:s=>deep({...view(s),ingress:{...view(s).ingress,trackedSockets:s.rootClosed?1:0}})});await f.owner.start();await assert.rejects(f.owner.close());assert.equal(f.s.trace.includes('intake-close'),false);});
check('owned-provider-close-view-getters-never-run',async()=>{let hooks=0;const f=fixture({view(s){if(!s.rootClosed)return view(s);const v={...view(s)};Object.defineProperty(v,'fundingBusy',{enumerable:true,get(){hooks++;throw Error();}});return F(v);}});await f.owner.start();await assert.rejects(f.owner.close());assert.equal(hooks,0);assert.equal(f.s.trace.includes('intake-close'),false);});
check('owned-provider-intake-close-loss-prevents-service-close-and-lease-release',async()=>{const f=fixture({closeIntake(){throw Error('declared intake close');}});await f.owner.start();await assert.rejects(f.owner.close());assert.equal(f.owner.snapshot().intakeCloseCalls,1);assert.equal(f.owner.snapshot().serviceCloseCalls,0);assert.equal(f.s.claimed,true);});
check('owned-provider-asynchronous-intake-close-is-observed-but-never-a-sync-ack',async()=>{const f=fixture({closeIntake:(s,p)=>p.promise});await f.owner.start();await assert.rejects(f.owner.close());f.pending.reject(Error('declared close receipt'));await flush();assert.equal(f.owner.snapshot().serviceCloseCalls,0);assert.equal(f.s.claimed,true);});
check('owned-provider-service-close-nonvoid-result-keeps-lease-held',async()=>{const f=fixture({closeService:()=>true});await f.owner.start();await assert.rejects(f.owner.close());assert.equal(f.owner.snapshot().intakeCloseCalls,1);assert.equal(f.owner.snapshot().serviceCloseCalls,1);assert.equal(f.owner.snapshot().releaseCalls,0);assert.equal(f.s.claimed,true);});
check('owned-provider-unknown-release-is-not-retried-or-reported-released',async()=>{const f=fixture({release(){throw Error('declared lease release loss');}});await f.owner.start();await assert.rejects(f.owner.close());const before=[...f.s.trace];await assert.rejects(f.owner.close());assert.deepEqual(f.s.trace,before);assert.equal(f.owner.snapshot().releaseCalls,1);assert.equal(f.owner.snapshot().released,false);});
check('owned-provider-reentrant-start-during-sql-close-is-fenced',async()=>{let rejected;const f=fixture({closeIntake(s,p,owner){rejected=owner.start();}});await f.owner.start();await f.owner.close();await assert.rejects(rejected);assert.equal(f.owner.snapshot().serviceOpenCalls,1);assert.equal(f.owner.snapshot().providerOpenCalls,1);});
check('owned-provider-rejected-operator-result-is-held-and-active-count-is-not-negative',async()=>{const f=fixture({operation:()=>Promise.reject(Error('declared operator loss'))});await f.owner.start();await assert.rejects(f.owner.activateOriginalCommittedFunding(F({declared:true})));await assert.rejects(f.owner.close());assert.equal(f.owner.snapshot().activeOperations,0);assert.equal(f.owner.snapshot().providerCloseCalls,1);assert.equal(f.owner.snapshot().intakeCloseCalls,0);});
check('owned-provider-close-during-operator-work-fences-late-success-and-keeps-stores',async()=>{const f=fixture({operation:(n,a,s,p)=>p.promise});await f.owner.start();const work=f.owner.activateOriginalCommittedFunding(F({declared:true}));await assert.rejects(f.owner.close());f.pending.resolve(F({status:'ADMITTED',authority:'NONE'}));await assert.rejects(work);await flush();assert.equal(f.owner.snapshot().activeOperations,0);assert.equal(f.owner.snapshot().providerCloseCalls,1);assert.equal(f.owner.snapshot().intakeCloseCalls,0);});
check('owned-provider-sync-operator-close-reentry-cannot-release-stores',async()=>{let closing;const f=fixture({operation(n,a,s,p,owner){closing=owner.close();return F({status:'ADMITTED',authority:'NONE'});}});await f.owner.start();assert.throws(()=>f.owner.admitCommittedServiceGrant('declared'));await assert.rejects(closing);assert.equal(f.owner.snapshot().activeOperations,0);assert.equal(f.owner.snapshot().intakeCloseCalls,0);});
check('owned-provider-method-arity-refusal-has-no-operator-entry',async()=>{const f=fixture();await f.owner.start();assert.throws(()=>f.owner.admitCommittedServiceGrant());await assert.rejects(f.owner.activateOriginalCommittedFunding());await assert.rejects(f.owner.resumeOriginalSettlement('unexpected'));assert.equal(f.s.operatorCalls,0);assert.equal(f.owner.snapshot().held,false);await f.owner.close();});
check('owned-provider-successful-operator-result-preserves-captured-method-contract',async()=>{const f=fixture();await f.owner.start();assert.equal(f.owner.admitCommittedServiceGrant('declared').status,'ADMITTED');assert.equal((await f.owner.activateOriginalCommittedFunding(F({declared:true}))).status,'ADMITTED');assert.equal(f.owner.snapshot().activeOperations,0);assert.equal(f.s.operatorCalls,2);await f.owner.close();});
check('owned-provider-status-reads-the-ledger-only-while-open-and-never-stops-the-provider',async()=>{
 let reads=0,answer=F({generation:'SEALED',unresolved:1});const f=fixture({executions(){reads++;if(answer instanceof Error)throw answer;return answer;}});
 assert.equal(f.owner.snapshot().executions,null);await f.owner.start();assert.deepEqual(f.owner.snapshot().executions,{generation:'SEALED',unresolved:1});
 for(const invalid of [Error('declared read failure'),null,F({generation:'OTHER',unresolved:0}),F({generation:'OPEN',unresolved:-1}),F({generation:'OPEN',unresolved:0,extra:1}),Promise.resolve()]){
  answer=invalid;const s=f.owner.snapshot();assert.equal(s.executions,'UNAVAILABLE');assert.equal(s.held,false);assert.equal(s.phase,'OPEN');}
 const before=reads;await f.owner.close();assert.equal(f.owner.snapshot().executions,null);assert.equal(reads,before);
});
check('owned-provider-status-reports-a-listener-that-stopped-by-itself',async()=>{
 let answer=null;const f=fixture({view:s=>answer===null?view(s):answer(view(s))});
 assert.equal(f.owner.snapshot().listener,null);await f.owner.start();assert.equal(f.owner.snapshot().listener,'LISTENING');
 answer=v=>F({...v,ingress:F({...v.ingress,phase:'EXHAUSTED'})});assert.equal(f.owner.snapshot().listener,'EXHAUSTED');
 for(const invalid of [()=>null,()=>F({}),v=>F({...v,ingress:null}),v=>F({...v,ingress:F({phase:1})}),()=>{throw Error('declared read failure');}]){
  answer=invalid;const s=f.owner.snapshot();assert.equal(s.listener,'UNAVAILABLE');assert.equal(s.held,false);assert.equal(s.phase,'OPEN');}
 answer=null;await f.owner.close();assert.equal(f.owner.snapshot().listener,null);
});
check('owned-provider-operator-admission-is-bounded-without-reentering-target',async()=>{const f=fixture();await f.owner.start();for(let i=0;i<128;i++)f.owner.admitCommittedServiceGrant('declared');assert.throws(()=>f.owner.admitCommittedServiceGrant('declared'));assert.equal(f.s.operatorCalls,128);assert.equal(f.owner.snapshot().held,false);await f.owner.close();});
check('owned-provider-actual-recorded-controller-and-reference-ledger-preserve-100-calls-and-replay-before-store-close',async()=>{
 const f=await recorded(),service=F({declared:'service'}),intake=F({declared:'intake'}),trace=[];let listening=false;
 const root=F({...f.root,start:F(async()=>{await f.root.start();listening=true;return F({status:'LISTENING'});}),snapshot:F(()=>{const v=f.root.snapshot();return F({...v,ingress:view({rootClosed:v.phase==='CLOSED',listening}).ingress});})});
 const owner=create({methods:F(['admitCommittedServiceGrant','resumeOriginalSettlement','selectOriginalActivationObserver']),port:F({claim:F(()=> 'CLAIMED'),openServiceStore:F(()=>service),openIntakeStore:F(()=>intake),openProvider:F(async(s,i)=>{assert.equal(s,service);assert.equal(i,intake);return root;}),
  inspectExecutions:F(()=>F({generation:'OPEN',unresolved:0})),closeIntakeStore:F(s=>{assert.equal(s,intake);assert.equal(f.root.snapshot().phase,'CLOSED');trace.push('intake');}),closeServiceStore:F(s=>{assert.equal(s,service);assert.equal(f.root.snapshot().phase,'CLOSED');trace.push('service');}),release:F(()=>{trace.push('release');})})});
 await owner.start();f.ledger.activate();const id=f.ledger.m.exportState().grants[0].grantId;owner.admitCommittedServiceGrant(id);
 for(let i=0;i<100;i++){f.send(f.serviceRequest('owned.'+i));await flush();}f.send(f.serviceRequest('owned.0'));await flush();assert.equal(f.s.debits,100);assert.equal(f.s.executions,100);assert.equal(f.ledger.m.getGrant(id).consumedUnits,100);
 await owner.close();assert.deepEqual(trace,['intake','service','release']);assert.equal(owner.snapshot().phase,'CLOSED');assert.equal(f.ledger.m.getGrant(id).consumedUnits,100);
});

check('owned-provider-partial-ingress-metrics-never-substitute-for-release-proof',async()=>{const f=fixture({view(s){return s.rootClosed?F({...view(s),ingress:F({phase:'CLOSED'})}):view(s);}});await f.owner.start();await assert.rejects(f.owner.close());assert.equal(f.owner.snapshot().held,true);assert.equal(f.owner.snapshot().intakeCloseCalls+f.owner.snapshot().serviceCloseCalls,0);assert.equal(f.s.claimed,true);});

function recordedStore(change = () => {}) {
  const { offer, funding } = configuration().c;
  const serviceSelection = funding.intake.selection;
  const executionSetup = {
    ledgerId: 'ledger.test', capacity: 100,
    policy: { policyId: 'fixed', policyVersion: 1, maxDurationMs: 100 },
  };
  const selection = deep({ offer, serviceSelection, executionSetup, selectedDurationMs: 50 });
  const snapshot = {
    ledger: { revision: 7, state: { offers: [{ ...offer }], grants: [] } },
    execution: { revision: 7, executionState: createServiceCreditExecutionContract(executionSetup) },
  };
  change(snapshot, serviceSelection);
  deep(snapshot);
  return ({ service, trace }) => admitRecorded(service, selection, F(reader => {
    assert.equal(reader, service);
    trace.push('compound-read');
    return snapshot;
  }));
}

check('owned-provider-recorded-service-needs-one-compound-read-before-intake', async () => {
  const f = fixture({ service: recordedStore() });
  const result = await startForControl(f.owner, F(() => { f.s.trace.push('check'); }));
  assert.deepEqual(result, { status: 'LISTENING' });
  assert.deepEqual(f.s.trace, ['check', 'claim', 'service-open', 'compound-read', 'intake-open', 'provider-open', 'start']);
  await f.owner.close();
  assert.equal(f.owner.snapshot().phase, 'CLOSED');
});

check('owned-provider-same-selection-preserves-exhausted-or-revoked-history', async () => {
  for (const lifecycle of ['ACTIVE', 'REVOKED']) {
    const f = fixture({ service: recordedStore((s, selected) => {
      s.ledger.state.grants.push({ ...selected, activation: { ...selected }, lifecycle, availableUnits: 0 });
    }) });
    await f.owner.start();
    assert.deepEqual(f.s.trace, ['claim', 'service-open', 'compound-read', 'intake-open', 'provider-open', 'start']);
    assert.equal(f.s.operatorCalls, 0);
    await f.owner.close();
  }
});

check('owned-provider-foreign-grant-selection-closes-service-before-intake', async () => {
  for (const changed of [
    { offerId: 'another.offer' }, { offerVersion: 7 }, { holderId: 'another.holder' },
    { capabilityCommitment: 'sha256:' + 'f'.repeat(64) },
  ]) {
    const f = fixture({ service: recordedStore((s, selected) => {
      const activation = { ...selected, ...changed };
      assert.notDeepEqual(activation, selected);
      s.ledger.state.grants.push({ ...activation, activation });
    }) });
    await assert.rejects(f.owner.start(), isIssuedProviderServiceOfferRefusal);
    await f.owner.close();
    assert.deepEqual(f.s.trace, ['claim', 'service-open', 'compound-read', 'service-close', 'release']);
  }
});

check('owned-provider-startup-guard-failure-precedes-store-entry-and-cannot-claim-refusal', async () => {
  const error = new TypeError('ISSUED_PROVIDER_SERVICE_OFFER_MISMATCH');
  const f = fixture({ service: recordedStore() });
  await assert.rejects(startForControl(f.owner, F(() => { throw error; })), e => e === error);
  await assert.rejects(startForControl(f.owner, F(() => false)));
  assert.deepEqual(f.s.trace, []);
  await f.owner.close();
});

check('owned-provider-mixed-revisions-and-malformed-snapshots-retain-ownership', async () => {
  for (const change of [
    s => { s.execution.revision++; },
    s => { s.execution.revision = s.ledger.revision = -1; },
    s => { s.execution.executionState = null; },
    s => { s.ledger.state.offers.push(s.ledger.state.offers[0]); },
    s => { delete s.ledger.state.offers[0].resourceBinding; },
    s => { delete s.ledger.state.grants; },
    s => { s.ledger.state.grants = [null]; },
    s => { s.ledger.state.grants = [{}, {}]; },
    (s, selected) => { s.ledger.state.grants = [{ ...selected, activation: { ...selected, holderId: 'other' } }]; },
  ]) {
    const f = fixture({ service: recordedStore(change) });
    await heldStart(f);
    assert.deepEqual(f.s.trace, ['claim', 'service-open', 'compound-read']);
    assert.equal(f.owner.snapshot().claimed, true);
  }
});

check('owned-provider-missing-offer-or-changed-offer-version-never-opens-intake', async () => {
  for (const change of [s => { s.ledger.state.offers = []; }, s => { s.ledger.state.offers[0].offerVersion++; }]) {
    const f = fixture({ service: recordedStore(change) });
    await assert.rejects(f.owner.start(), isIssuedProviderServiceOfferRefusal);
    await f.owner.close();
    assert.deepEqual(f.s.trace, ['claim', 'service-open', 'compound-read', 'service-close', 'release']);
  }
});

// Keep the same ID and version but change another part of the offer.
const mismatchedOffer = recordedStore(s => { s.ledger.state.offers[0].resourceBinding = 'sha256:' + 'b'.repeat(64); });

check('owned-provider-offer-mismatch-closes-the-open-service-before-releasing', async () => {
  const f = fixture({ service: mismatchedOffer });
  assert.equal(isIssuedProviderServiceOfferRefusal(new TypeError('ISSUED_PROVIDER_SERVICE_OFFER_MISMATCH')), false);
  await assert.rejects(f.owner.start(), isIssuedProviderServiceOfferRefusal);
  assert.deepEqual(f.s.trace, ['claim', 'service-open', 'compound-read', 'service-close', 'release']);
  assert.equal(f.owner.snapshot().phase, 'REFUSED');
  assert.equal(f.owner.snapshot().held, false);
  assert.equal(f.owner.snapshot().claimed, false);
  assert.equal(f.owner.snapshot().released, true);
  await f.owner.close();
  assert.equal(f.owner.snapshot().phase, 'CLOSED');
  assert.equal(f.owner.snapshot().serviceCloseCalls, 1);
  assert.equal(f.owner.snapshot().releaseCalls, 1);
});

check('owned-provider-offer-mismatch-with-uncertain-close-keeps-the-claim', async () => {
  for (const closeService of [() => { throw Error('declared close loss'); }, () => true]) {
    const f = fixture({ service: mismatchedOffer, closeService });
    await assert.rejects(f.owner.start(), error => !isIssuedProviderServiceOfferRefusal(error));
    await assert.rejects(f.owner.close());
    assert.equal(f.owner.snapshot().held, true);
    assert.equal(f.owner.snapshot().claimed, true);
    assert.equal(f.owner.snapshot().released, false);
    assert.deepEqual(f.s.trace, ['claim', 'service-open', 'compound-read', 'service-close']);
  }
});

check('owned-provider-offer-mismatch-release-reentry-gets-no-second-release', async () => {
  let close;
  const f = fixture({
    service: mismatchedOffer,
    release(_state, owner) { close = owner.close(); },
  });
  await assert.rejects(f.owner.start(), error => !isIssuedProviderServiceOfferRefusal(error));
  await assert.rejects(close);
  assert.equal(f.owner.snapshot().held, true);
  assert.equal(f.owner.snapshot().releaseCalls, 1);
  assert.deepEqual(f.s.trace, ['claim', 'service-open', 'compound-read', 'service-close', 'release']);
});

export const createIssuedProviderStoreOwnerDataFixture=fixture;
export const issuedProviderStoreOwnerDataCases=F([...checks]);
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const cases=[];let current=null,reported=false;
 function report(){if(reported)return;reported=true;const failed=cases.filter(c=>c.status==='FAIL').length;console.log(JSON.stringify({qualification:'G1_ISSUED_PROVIDER_STORE_OWNER_DATA',passed:cases.length-failed,failed,cases,
  actualOwnerConfigurationRecordedControllerAndReferenceLedger:true,storeRootListenerReleaseAndLeasePorts:'DECLARED_MEMORY_ONLY',signatureData:'UNAUTHENTICATED_EXISTING_FIELDS',nativeExecutions:0,SDK:0,SQLite:0,keys:0,signatures:0,sockets:0,nonceSearches:0,nodeChildren:0,actualPrepare:0,payouts:0,
  nativeStoreLifetime:'NOT_ESTABLISHED',native100Calls:'NOT_ESTABLISHED',freshProcess:'NOT_ESTABLISHED',externalOwnerFencing:'NOT_ESTABLISHED',physicalRelease:'NOT_ESTABLISHED',LinuxAcceptance:'NOT_ESTABLISHED'}));if(failed)process.exitCode=1;}
 function unsettled(){if(current!==null){cases.push({id:current,status:'FAIL',error:'UNSETTLED_DECLARED_DATA_PROMISE'});report();}}
 process.once('beforeExit',unsettled);for(const {id,run}of checks){current=id;try{await run();cases.push({id:current,status:'PASS'});}catch(e){cases.push({id:current,status:'FAIL',error:String(e?.message??'unknown').slice(0,256)});}current=null;}
 process.off('beforeExit',unsettled);report();
}
