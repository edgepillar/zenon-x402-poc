// Actual pure witness protocol and original observation owner. Every provider,
// store, witness-file, journal and listener callback below is memory DATA.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { fileURLToPath } from 'node:url';
import { canonicalJson } from '../src/canonical.js';
import { originalJournalObservationDataFixture } from './original-journal-observation.behavior.mjs';
import { createOfficialFundingPostObservationRecord as reserve,createOfficialFundingPostOutcomeRecord as complete,
 inspectOfficialFundingPostCustodyRecord as record,officialFundingPostCustodyRecordDigest as digest } from '../src/official-funding-post-custody-record.js';
import { createOfficialFundingTransitionWitness as intent,inspectOfficialFundingTransitionWitness as inspect,
 captureOfficialFundingTransitionWitnessChain as chain,projectWitnessedOfficialFundingHistory as project,
 inspectWitnessedOfficialFundingStoreHistory as readHistory,createWitnessedOriginalFundingJournalObservation as create } from '../src/official-funding-post-transition-witness.js';

const F=Object.freeze,checks=[],clone=v=>JSON.parse(JSON.stringify(v));
function check(id,run){checks.push({id,run});}
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}
async function flush(){for(let i=0;i<24;i++)await Promise.resolve();}
function settled(raw,phase='SETTLED'){
 const r=record(raw),payload=JSON.parse(Buffer.from(r.originalHeader,'base64').toString('utf8')),out=JSON.parse(r.outcomeJson);
 out.phase='INTAKE_BOUND_OFFICIAL_'+phase;out.official=phase==='SETTLED'?{type:'settled',settlement:{success:true,transaction:r.transactionHash,network:payload.accepted.network}}
  :{type:'payment-error',response:{status:402,body:'declared pending',headers:{}}};return complete(raw,out);
}
function sample(){const f=originalJournalObservationDataFixture(),a=f.d.raw,b=reserve(a),c=settled(b);return {...f,a,b,c,x:intent(f.d.expected,a,b),y:intent(f.d.expected,b,c)};}
function fixture(options={}){
 const f=originalJournalObservationDataFixture(options.base??{}),s={values:[],retainCalls:0,readCalls:0,allCalls:0,trace:[]};let owner;
 const witness=F({retain:F(raw=>{s.retainCalls++;s.trace.push('retain');f.s.trace.push('witness-retain');if(options.retain)return options.retain(raw,s,f,owner);
   chain([...s.values,raw],f.d.expected);s.values.push(raw);return raw;}),
  read:F(raw=>{s.readCalls++;s.trace.push('read');f.s.trace.push('witness-read');return options.read?options.read(raw,s,f,owner):s.values.includes(raw)?raw:null;}),
  readAll:F(()=>{s.allCalls++;return options.all?options.all(s,f,owner):F([...s.values]);})});
 owner=create({...f.configuration,witness});return {...f,owner,witness,w:s};
}
async function held(f){await assert.rejects(f.owner.observe());assert.equal(f.owner.snapshot().held,true);await assert.rejects(f.owner.close());}
function historyConfig(f,overrides={}){return {expectation:f.d.expected,serviceSelection:f.d.config.serviceSelection,resourceUrl:f.d.config.resourceUrl,
 maximumPendingReconciliations:f.d.config.maximumPendingReconciliations,port:F({loadBound:F(()=>f.s.rows),readOfficialOutcome:F(()=>f.s.raw),readWitnesses:F(()=>F([...f.w.values])),...overrides})};}
function joinedHistoryConfig(f, port) {
  return { ...historyConfig(f), port: F(port) };
}

check('witness-intent-is-canonical-bounded-and-no-commit-or-economic-receipt',()=>{const f=sample(),r=inspect(f.x);assert.equal(r.authority,'NONE');assert.equal(r.expectedOutcomeDigest,digest(f.a));assert.equal(r.proposedOutcomeDigest,digest(f.b));assert.equal(r.beforePhase,'PENDING');assert.equal(r.afterPhase,'OBSERVATION_IN_FLIGHT');assert.ok(Buffer.byteLength(f.x)<=4096);assert.equal(Object.isFrozen(r),true);});
check('witness-codec-refuses-noncanonical-extra-and-oversized-records',()=>{const f=sample();for(const raw of [f.x+'\n',canonicalJson({...JSON.parse(f.x),extra:true}),'x'.repeat(4097)])assert.throws(()=>inspect(raw));assert.throws(()=>intent(f.d.expected,f.a,f.a));assert.throws(()=>intent(f.d.expected,f.a,f.c));});
check('witness-codec-rejects-getter-anchor-without-running-it',()=>{const f=sample();let hooks=0;const anchor={...f.d.expected};Object.defineProperty(anchor,'boundRowDigest',{enumerable:true,get(){hooks++;throw Error();}});assert.throws(()=>intent(anchor,f.a,f.b));assert.equal(hooks,0);});
check('witness-chain-is-anchored-and-ordered-by-pinned-digest-not-file-enumeration',()=>{const f=sample(),r=chain([f.y,f.x],f.d.expected);assert.deepEqual(r.map(x=>x.raw),[f.x,f.y]);assert.throws(()=>chain([f.y],f.d.expected));assert.throws(()=>chain([f.x,f.x],f.d.expected));assert.throws(()=>chain([f.x],{...f.d.expected,outcomeRecordDigest:'sha256:'+'0'.repeat(64)}));});
check('witness-chain-refuses-branches-cycles-and-policy-or-context-substitution',()=>{const f=sample(),x=JSON.parse(f.x),y=JSON.parse(f.y);
 for(const changed of [{...y,expectedOutcomeDigest:x.expectedOutcomeDigest},{...y,proposedOutcomeDigest:x.expectedOutcomeDigest},{...y,contextDigest:'sha256:'+'0'.repeat(64)},{...y,maximumPendingReconciliations:3}])assert.throws(()=>chain([f.x,canonicalJson(changed)],f.d.expected));});
check('witness-intent-before-cas-is-not-promoted-to-observed-commit',()=>{const f=sample(),r=project(f.d.expected,[f.x],f.a);assert.equal(r.position,'BEFORE_LAST_TRANSITION');assert.equal(r.history.phase,'PENDING');assert.equal(r.commitReceiptRecovered,false);assert.equal(r.mayResumeObservation,false);});
check('witness-proposed-observation-keeps-unknown-and-consumed-count',()=>{const f=sample(),r=project(f.d.expected,[f.x],f.b);assert.equal(r.position,'PROPOSED_VALUE_OBSERVED');assert.equal(r.history.phase,'OBSERVATION_IN_FLIGHT');assert.equal(r.history.observations,1);assert.equal(r.history.mayEnterSdk,false);assert.equal(r.originalOperationRepaired,false);});
check('witness-latest-transition-permits-before-or-proposed-only-not-an-older-state',()=>{const f=sample();assert.equal(project(f.d.expected,[f.x,f.y],f.b).position,'BEFORE_LAST_TRANSITION');assert.equal(project(f.d.expected,[f.x,f.y],f.c).history.phase,'SETTLED');assert.throws(()=>project(f.d.expected,[f.x,f.y],f.a));});
check('witness-projection-checks-actual-context-and-phase-after-matching-digest',()=>{const f=sample(),x=JSON.parse(f.x);x.contextDigest='sha256:'+'0'.repeat(64);assert.throws(()=>project(f.d.expected,[canonicalJson(x)],f.b));x.contextDigest=inspect(f.x).contextDigest;x.afterObservations=2;assert.throws(()=>project(f.d.expected,[canonicalJson(x)],f.b));});
check('witness-construction-is-inert-and-rejects-aliased-or-accessor-ports',()=>{const f=fixture();assert.equal(f.w.retainCalls+f.s.closeCalls+f.s.writes,0);assert.throws(()=>create({...f.configuration,witness:{...f.witness,read:f.witness.retain}}));let hooks=0;const witness={...f.witness};Object.defineProperty(witness,'retain',{enumerable:true,get(){hooks++;throw Error();}});assert.throws(()=>create({...f.configuration,witness}));assert.equal(hooks,0);});
check('witness-retain-and-readback-precede-each-original-cas',async()=>{const f=fixture(),r=await f.owner.observe();assert.equal(f.s.trace[0],'close');assert.ok(f.s.trace.indexOf('witness-retain')<f.s.trace.indexOf('cas'));assert.equal(f.w.retainCalls,2);assert.equal(f.w.readCalls,4);assert.equal(f.s.writes,2);assert.equal(r.history.phase,'SETTLED');assert.equal(f.w.values.length,2);await f.owner.close();});
check('witness-retention-throw-prevents-even-the-reservation-cas',async()=>{const f=fixture({retain(raw,s){s.values.push(raw);throw Error('declared witness receipt loss');}});await held(f);assert.equal(f.s.writes+f.s.journalReads,0);assert.equal(record(f.s.raw).phase,'PENDING');assert.equal(f.w.values.length,1);});
check('witness-nonstring-or-lost-readback-prevents-cas',async()=>{for(const options of [{retain:()=>undefined},{read:()=>null}]){const f=fixture(options);await held(f);assert.equal(f.s.writes+f.s.journalReads,0);}});
check('witness-rejected-promise-receipt-is-observed-and-never-treated-as-sync-ack',async()=>{const pending=deferred(),f=fixture({retain:()=>pending.promise}),work=f.owner.observe();await assert.rejects(work);pending.reject(Error('declared witness'));await flush();assert.equal(f.s.writes,0);await assert.rejects(f.owner.close());});
check('witness-close-reentry-during-retention-fences-the-target-cas',async()=>{let close;const f=fixture({retain(raw,s,base,owner){close=owner.close();return raw;}});await held(f);await assert.rejects(close);assert.equal(f.s.writes+f.s.journalReads,0);});
check('witness-observe-reentry-is-refused-without-a-second-reservation',async()=>{let second;const f=fixture({retain(raw,s,base,owner){if(!second)second=owner.observe();chain([...s.values,raw],base.d.expected);s.values.push(raw);return raw;}});await f.owner.observe();await assert.rejects(second);assert.equal(f.s.writes,2);assert.equal(f.s.journalReads,1);await f.owner.close();});
check('witness-lost-reservation-ack-can-read-consumed-history-without-repairing-held',async()=>{const f=fixture({base:{cas(s,d,p,o,e,n){s.raw=n;throw Error('declared lost claim');}}});await held(f);assert.equal(f.s.journalReads,0);const fresh=readHistory(historyConfig(f));assert.equal(fresh.history.phase,'OBSERVATION_IN_FLIGHT');assert.equal(fresh.history.observations,1);assert.equal(fresh.authority,'NONE');assert.equal(f.owner.snapshot().held,true);});
check('witness-lost-final-ack-can-read-settled-history-without-a-new-journal-or-cas',async()=>{const f=fixture({base:{cas(s,d,p,o,e,n){s.raw=n;if(s.writes===2)throw Error('declared lost result');return n;}}});await assert.rejects(f.owner.observe());const counts=[f.s.writes,f.s.journalReads],r=f.owner.inspectRecordedHistory();assert.equal(r.history.phase,'SETTLED');assert.equal(r.commitReceiptRecovered,false);assert.equal(r.originalOperationRepaired,false);assert.equal(r.mayActivateGrant,false);assert.equal(f.owner.snapshot().held,true);assert.deepEqual([f.s.writes,f.s.journalReads],counts);await assert.rejects(f.owner.close());});
check('witness-lost-final-write-before-cas-matches-only-the-inflight-before-state',async()=>{const f=fixture({retain(raw,s,base){chain([...s.values,raw],base.d.expected);s.values.push(raw);if(s.retainCalls===2)throw Error('declared last witness loss');return raw;}});await assert.rejects(f.owner.observe());const r=f.owner.inspectRecordedHistory();assert.equal(r.position,'BEFORE_LAST_TRANSITION');assert.equal(r.history.phase,'OBSERVATION_IN_FLIGHT');assert.equal(f.s.writes,1);await assert.rejects(f.owner.close());});
check('witness-original-budget-is-shared-across-explicit-observations',async()=>{let calls=0;const f=fixture({base:{journal(s){const v=clone(s.journal);if(++calls===1){v.entry.evidenceState='SUBMISSION_ACKNOWLEDGED';v.entry.momentumEvidence=null;}return Promise.resolve(v);}}});assert.equal((await f.owner.observe()).history.phase,'PENDING');assert.equal((await f.owner.observe()).history.phase,'SETTLED');assert.equal(f.w.values.length,4);assert.equal(record(f.s.raw).observations,2);assert.equal(chain(f.w.values,f.d.expected).length,4);assert.equal(f.s.closeCalls,1);await f.owner.close();});
check('witness-original-exhausted-budget-cannot-be-renewed-by-history-inspection',async()=>{const f=fixture({base:{maximum:1,journal(s){const v=clone(s.journal);v.entry.evidenceState='SUBMISSION_ACKNOWLEDGED';v.entry.momentumEvidence=null;return Promise.resolve(v);}}});await f.owner.observe();assert.equal(f.owner.inspectRecordedHistory().history.phase,'EXHAUSTED');await assert.rejects(f.owner.observe());assert.equal(f.w.retainCalls,2);assert.equal(f.s.journalReads,1);await f.owner.close();});
check('witness-store-reader-compares-full-bound-rows-before-and-after',async()=>{const f=fixture();await f.owner.observe();let reads=0;assert.throws(()=>readHistory(historyConfig(f,{loadBound:F(()=>++reads===1?f.s.rows:[])})));assert.equal(reads,2);await f.owner.close();});
check('witness-store-reader-refuses-a-changed-outcome-between-read-witnesses',async()=>{const f=fixture();await f.owner.observe();let reads=0;assert.throws(()=>readHistory(historyConfig(f,{readOfficialOutcome:F(()=>++reads===1?f.s.raw:f.d.raw)})));await f.owner.close();});
check('witness-store-reader-brackets-both-witness-reads-with-joined-intake-snapshots', async () => {
  const f = fixture(), trace = [];
  await f.owner.observe();
  const result = readHistory(joinedHistoryConfig(f, {
    readBoundOfficialSnapshot: F(() => { trace.push('intake'); return F({ rows: f.s.rows, outcome: f.s.raw }); }),
    readWitnesses: F(() => { trace.push('witness'); return F([...f.w.values]); }),
  }));
  assert.deepEqual(trace, ['intake', 'witness', 'witness', 'intake']);
  assert.equal(result.history.phase, 'SETTLED');
  assert.equal(result.commitReceiptRecovered, false);
  await f.owner.close();
});
check('witness-store-reader-refuses-an-outcome-that-changes-during-the-final-witness-read', async () => {
  for (const joined of [false, true]) {
    const f = fixture();
    await f.owner.observe();
    let reads = 0;
    const readWitnesses = F(() => {
      if (++reads === 2) f.s.raw = f.d.raw;
      return F([...f.w.values]);
    });
    const config = joined ? joinedHistoryConfig(f, {
      readBoundOfficialSnapshot: F(() => F({ rows: f.s.rows, outcome: f.s.raw })),
      readWitnesses,
    }) : historyConfig(f, { readWitnesses });
    assert.throws(() => readHistory(config), /ORIGINAL_FUNDING_TRANSITION_WITNESS/);
    assert.equal(reads, 2);
    await f.owner.close();
  }
});
check('witness-store-reader-detaches-the-first-chain-before-a-mutating-second-read',async()=>{const f=fixture();await f.owner.observe();let calls=0;const values=[...f.w.values];assert.throws(()=>readHistory(historyConfig(f,{readWitnesses:F(()=>{if(++calls===2)values.pop();return values;})})));await f.owner.close();});
check('witness-inspection-reentry-close-stops-before-another-store-read',async()=>{let close,loads=0,reading=false;const f=fixture({base:{load(s,d){loads++;if(reading)close=owner.close();return s.rows;}}});const owner=f.owner;await owner.observe();reading=true;const before=loads;assert.throws(()=>owner.inspectRecordedHistory());await assert.rejects(close);assert.equal(loads,before+1);assert.equal(owner.snapshot().transitionWitness.held,true);});
check('witness-inspection-before-provider-close-or-during-observation-does-no-io',async()=>{const pending=deferred(),f=fixture({base:{journal:()=>pending.promise}});assert.throws(()=>f.owner.inspectRecordedHistory());assert.equal(f.w.allCalls,0);const work=f.owner.observe();await flush();assert.throws(()=>f.owner.inspectRecordedHistory());pending.resolve(f.s.journal);await work;await f.owner.close();});
check('witness-independent-anchor-and-selected-policy-cannot-be-replaced-by-file-rows',async()=>{const f=fixture();await f.owner.observe();assert.throws(()=>readHistory({...historyConfig(f),expectation:{...f.d.expected,outcomeRecordDigest:'sha256:'+'0'.repeat(64)}}));assert.throws(()=>readHistory({...historyConfig(f),maximumPendingReconciliations:3}));await f.owner.close();});
check('witness-history-return-does-not-reopen-the-old-provider-or-close-borrowed-files',async()=>{const f=fixture();await f.owner.observe();const r=f.owner.inspectRecordedHistory(),s=f.owner.snapshot();assert.equal(r.authority,'NONE');assert.equal(r.history.mayEnterSdk,false);assert.equal(s.providerClosed,true);assert.equal(s.providerReopened,false);assert.equal(s.transitionWitness.borrowedWitnessClosed,false);assert.equal(f.s.SDK+f.s.publish+f.s.activate,0);await f.owner.close();assert.throws(()=>f.owner.inspectRecordedHistory());});

export const fundingTransitionWitnessDataCases=F([...checks]);
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const cases=[];let current=null,reported=false;
 function report(){if(reported)return;reported=true;const failed=cases.filter(c=>c.status==='FAIL').length;console.log(JSON.stringify({qualification:'G2_ORIGINAL_FUNDING_TRANSITION_WITNESS_DATA',passed:cases.length-failed,failed,cases,
  actualWitnessCodecsObservationOwnerAndHistoryReader:true,providerStoreWitnessFileJournalListenerPorts:'DECLARED_MEMORY_ONLY',nativeExecutions:0,SDK:0,SQLite:0,keys:0,signatures:0,sockets:0,nonceSearches:0,nodeChildren:0,actualPrepare:0,payouts:0,
  nativeWitnessIO:'NOT_ESTABLISHED',freshProcess:'NOT_ESTABLISHED',physicalRelease:'NOT_ESTABLISHED',LinuxAcceptance:'NOT_ESTABLISHED'}));if(failed)process.exitCode=1;}
 function unsettled(){if(current!==null){cases.push({id:current,status:'FAIL',error:'UNSETTLED_DECLARED_DATA_PROMISE'});report();}}
 process.once('beforeExit',unsettled);for(const {id,run}of checks){current=id;try{await run();cases.push({id,status:'PASS'});}catch(e){cases.push({id,status:'FAIL',error:String(e?.message??'unknown').slice(0,256)});}current=null;}
 process.off('beforeExit',unsettled);report();
}
