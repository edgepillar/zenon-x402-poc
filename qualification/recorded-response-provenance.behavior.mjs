import { captureApiCreditServiceCommand, captureApiCreditServiceReplayCommand } from '../src/api-credit-service-command.js';
import { checkPurchaseResponses } from './purchase-response-provenance.cases.mjs';
import { checkIssuedResponses } from './issued-response-provenance.cases.mjs';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { recordedResultFixture as fixture } from './api-credit-recorded-result.fixture.mjs';
import { closeApiCreditOperatorDataFixtures } from './api-credit-operator.behavior.mjs';
import { isRecordedServiceWindowRefusal, validateApiCreditRecordedResponseBinding } from '../src/api-credit-recorded-service-result.js';
import { captureOriginalServiceRequestCustody, captureOriginalServiceDispatchIntent,
 serializeOriginalServiceRequestCustody, serializeOriginalServiceDispatchIntent } from '../src/service-credit-original-request-custody-contract.js';

// Actual product, lifecycle, byte contracts and reference ledger; history/file,
// funding, grant activation and native children remain declared memory ports.
const F=Object.freeze,checks=[];
const check=(id,run)=>checks.push({id,run});
const digest='sha256:'+'f'.repeat(64);
async function ready(){const r=fixture();await r.start();return r;}
function response(v,changes){return F({...v,responseObservation:F({...v.responseObservation,...changes})});}
function intent(v,changes){return F({...v,dispatchIntent:F({...v.dispatchIntent,...changes})});}
function omit(v,key){const next={...v.responseObservation};delete next[key];return F({...v,responseObservation:F(next)});}
async function refuse(edit,{afterFirstDispatch=false}={}){
 const r=await ready(),input=r.request();
 try{
  if(!afterFirstDispatch)await r.root.submitOriginal(input);
  const state=JSON.stringify(r.h.model.exportState()),payment=r.h.raw();
  r.onRead=v=>v===null?null:edit(v);
  await assert.rejects(r.root.submitOriginal(input));
  assert.deepEqual([r.submissions,r.reserves,r.begins,r.completes],[1,1,1,1]);
  assert.equal(r.h.raw(),payment);
  if(!afterFirstDispatch)assert.equal(JSON.stringify(r.h.model.exportState()),state);
  assert.equal(r.root.inspect().recordedServiceResults.held,true);
  const reads=r.reads;
  await assert.rejects(r.root.submitOriginal(r.request('next')));
  assert.equal(r.reads,reads);assert.equal(r.submissions,1);
 }finally{await r.cleanup();}
}
// The original is captured but never sent. An explicit replay cannot be
// interpreted as the first submission, even on an empty history reader.
check('explicit-replay-never-submits-an-absent-original', async () => {
  for (const mode of ['recorded', 'legacy', 'alias']) {
    const r = fixture({ requestBudget: 100 }), h = r.h;
    try {
      if (mode !== 'recorded') {
        const { replayOriginal, ...client } = r.root;
        if (mode === 'alias') client.replayOriginal = client.submitOriginal;
        h.root = F(client);
      }
      await h.open();
      const outcome = await h.startFunding(() => {
        const { serviceResourceUrl, originalRequestJson, authorizationHeader } = r.request();
        const first = captureApiCreditServiceCommand({
          id: 'unsent', serviceResourceUrl, originalRequestJson, authorizationHeader, maxLineBytes: 262144,
        });
        const replay = captureApiCreditServiceReplayCommand(first, 'lookup');
        h.input.write(replay.line + first.line);
        h.send({ version: 1, id: 'stop', operation: 'close', input: {} });
      });
      // Unsupported clients stop before service entry. A missing record
      // inside the result owner holds that child and prevents clean close.
      assert.equal(outcome.status, mode === 'recorded' ? 'CLOSE_UNKNOWN' : 'OUTCOME_UNKNOWN');
      assert.equal(outcome.ownersClosedObserved, mode !== 'recorded');
      assert.equal(h.owner.inspect().admittedOperations, mode === 'recorded' ? 5 : 4);
      assert.equal(outcome.sessionHeld, true);
      assert.equal(h.replies.length, 4);
      assert.equal(h.replies.at(-1).operation, 'handoff');
      assert.equal(r.reads, mode === 'recorded' ? 1 : 0);
      assert.equal(r.records.size, 0);
      assert.equal(h.model.getGrant(h.grant.grantId).consumedUnits, 0);
      assert.deepEqual([r.submissions, r.reserves, r.begins, r.completes], [0, 0, 0, 0]);
    } finally { await r.cleanup(); }
  }
});

check('explicit-replay-after-rebind-holds-on-a-missing-original', async () => {
  const r = await ready();
  let rebound;
  try {
    const input = r.request();
    await r.root.submitOriginal(input);
    const state = r.h.model.exportState(), payment = r.h.raw(), reads = r.reads;
    rebound = r.bind();
    r.onRead = () => null;
    await assert.rejects(rebound.replayOriginal(input), { code: 'UNKNOWN' });
    await assert.rejects(rebound.submitOriginal(input), { code: 'INPUT_OR_UNAVAILABLE' });
    assert.equal(rebound.inspect().recordedServiceResults.held, true);
    assert.equal(r.reads, reads + 1);
    assert.deepEqual([r.submissions, r.reserves, r.begins, r.completes], [1, 1, 1, 1]);
    assert.deepEqual(r.h.model.exportState(), state);
    assert.equal(r.h.raw(), payment);
  } finally {
    if (rebound) await rebound.close().catch(() => {});
    await r.cleanup();
  }
});

check('response-provenance-normal-fresh-calls-and-exact-replay-preserve-one-funding',async()=>{
 const r=await ready();try{
  const a=r.request(),first=await r.root.submitOriginal(a),v=r.records.get(a.requestId);
  assert.equal(serializeOriginalServiceRequestCustody(v.original).length>0,true);
  assert.equal(serializeOriginalServiceDispatchIntent(v.dispatchIntent).length>0,true);
  assert.equal(Object.keys(v.responseObservation).length,23);
  const before=JSON.stringify(r.h.model.exportState()),payment=r.h.raw(),replay=await r.root.submitOriginal({...a});
  assert.equal(replay.responseJson,first.responseJson);assert.equal(replay.replayed,true);
  assert.equal(JSON.stringify(r.h.model.exportState()),before);assert.equal(r.h.raw(),payment);
  const second=await r.root.submitOriginal(r.request('second'));
  assert.equal(second.replayed,false);assert.equal(second.resultCode,'api.second');
  assert.deepEqual([r.h.counts.funding,r.h.counts.grants,r.submissions,r.reserves,r.begins,r.completes],[1,1,2,2,2,2]);
 }finally{await r.cleanup();}
});
check('response-provenance-valid-intent-for-a-different-original-under-the-same-key-is-refused',async()=>{
 await refuse(v=>{
  const request=JSON.parse(v.original.originalRequestJson);request.maxCostUnits++;
  const original=captureOriginalServiceRequestCustody({originalRequestJson:JSON.stringify(request),originalBodyBase64:'',serviceResourceUrl:v.original.serviceResourceUrl},
   {fundingResourceUrl:v.funding.fundingResourceUrl,paymentHash:v.funding.paymentHash,network:v.funding.network});
  const dispatchIntent=captureOriginalServiceDispatchIntent(original,{fundingRevision:v.funding.revision,
   challengeDigest:v.responseObservation.challengeDigest,paymentDigest:v.responseObservation.paymentDigest,custodyPolicy:v.responseObservation.custodyPolicy});
  assert.equal(dispatchIntent.grantId,v.dispatchIntent.grantId);assert.equal(dispatchIntent.requestId,v.dispatchIntent.requestId);
  assert.notEqual(dispatchIntent.originalChecksum,v.dispatchIntent.originalChecksum);
  return F({...v,dispatchIntent});
 });
});
check('response-provenance-invalid-intent-checksum-is-refused',async()=>{await refuse(v=>intent(v,{checksum:digest}));});
check('response-provenance-unsupported-intent-version-is-refused',async()=>{await refuse(v=>intent(v,{intentVersion:2}));});
check('response-provenance-foreign-intent-state-is-refused',async()=>{await refuse(v=>intent(v,{state:'UNCOMMITTED'}));});
check('response-provenance-foreign-intent-profile-is-refused',async()=>{await refuse(v=>intent(v,{profile:'foreign'}));});
check('response-provenance-missing-response-original-digest-is-refused',async()=>{await refuse(v=>omit(v,'originalDigest'));});
check('response-provenance-missing-observation-checksum-withholds-replay',async()=>{
 await refuse(v=>omit(v,'checksum'));
});
check('response-provenance-unrelated-observation-checksum-withholds-replay',async()=>{
 await refuse(v=>response(v,{checksum:digest}));
});
for(const afterFirstDispatch of [true,false]){
 check('response-provenance-stale-body-checksum-withholds-'+(afterFirstDispatch?'readback':'replay'),async()=>{
  const resultCode='api.changed';
  await refuse(v=>response(v,{responseJson:JSON.stringify({ok:true,resultCode}),resultCode}),{afterFirstDispatch});
 });
}
check('response-provenance-observation-checksum-accessor-is-not-entered',async()=>{
 let hooks=0;
 await refuse(v=>{
  const next={...v.responseObservation};
  Object.defineProperty(next,'checksum',{enumerable:true,get(){hooks++;return v.responseObservation.checksum;}});
  return F({...v,responseObservation:F(next)});
 });
 assert.equal(hooks,0);
});
check('response-provenance-undeclared-observation-fields-withhold-replay',async()=>{
 await refuse(v=>response(v,{extra:true}));
});
check('response-provenance-changed-response-original-digest-is-refused',async()=>{await refuse(v=>response(v,{originalDigest:digest}));});
check('response-provenance-missing-response-intent-digest-is-refused',async()=>{await refuse(v=>omit(v,'dispatchIntentDigest'));});
check('response-provenance-changed-response-intent-digest-is-refused',async()=>{await refuse(v=>response(v,{dispatchIntentDigest:digest}));});
check('response-provenance-changed-challenge-commitment-is-refused',async()=>{await refuse(v=>response(v,{challengeDigest:digest}));});
check('response-provenance-changed-payment-commitment-is-refused',async()=>{await refuse(v=>response(v,{paymentDigest:digest}));});
check('response-provenance-changed-custody-capacity-is-refused',async()=>{
 await refuse(v=>response(v,{custodyPolicy:F({...v.responseObservation.custodyPolicy,maxRequests:129})}));
});
check('response-provenance-changed-custody-endpoint-is-refused',async()=>{
 await refuse(v=>response(v,{custodyPolicy:F({...v.responseObservation.custodyPolicy,serviceResourceUrl:v.original.serviceResourceUrl+'/other'})}));
});
check('response-provenance-corrupt-retained-original-checksum-is-refused',async()=>{
 await refuse(v=>F({...v,original:F({...v.original,checksum:digest})}));
});
check('response-provenance-response-digest-accessor-is-not-entered',async()=>{
 let hooks=0;await refuse(v=>{
  const r={...v.responseObservation};Object.defineProperty(r,'originalDigest',{enumerable:true,get(){hooks++;throw Error('unselected');}});
  return F({...v,responseObservation:F(r)});
 });assert.equal(hooks,0);
});
check('response-provenance-custody-policy-proxy-hooks-are-not-entered',async()=>{
 let hooks=0;await refuse(v=>response(v,{custodyPolicy:new Proxy(v.responseObservation.custodyPolicy,{
  get(){hooks++;throw Error('unselected');},ownKeys(){hooks++;throw Error('unselected');},getPrototypeOf(){hooks++;throw Error('unselected');}})}));assert.equal(hooks,0);
});
check('response-provenance-intent-checksum-accessor-is-not-entered',async()=>{
 let hooks=0;await refuse(v=>{
  const next={...v.dispatchIntent};Object.defineProperty(next,'checksum',{enumerable:true,get(){hooks++;throw Error('unselected');}});
  return F({...v,dispatchIntent:F(next)});
 });assert.equal(hooks,0);
});
check('response-provenance-first-dispatch-with-a-mismatched-record-withholds-result-without-resend',async()=>{
 await refuse(v=>response(v,{dispatchIntentDigest:digest}),{afterFirstDispatch:true});
});
for(const mode of ['readback','replay','rebound']){
 check('response-provenance-consistent-foreign-payment-withholds-'+mode,async()=>{
  const r=fixture({nonDp:mode==='rebound'});let root=r.root;
  try{
   await r.start();
   const input=r.request(),payment=r.h.raw(),foreign=r.recordForPayment(input,'f'.repeat(64));
   assert.notEqual(foreign.original.paymentHash,r.h.packet.expectedPins.binding.paymentHash);
   assert.equal(foreign.original.originalRequestJson,input.originalRequestJson);
   // The history forms a valid receipt in isolation. It belongs to a different funding.
   validateApiCreditRecordedResponseBinding(foreign.original,foreign.funding,foreign.dispatchIntent,foreign.responseObservation);
   if(mode!=='readback'){
    const first=await root.submitOriginal(input);
    assert.equal(foreign.responseObservation.responseJson,first.responseJson);
    if(mode==='rebound'){r.hydrate();root=r.bind();}
   }
   const before=JSON.stringify(r.h.model.exportState()),results=root.inspect().recordedServiceResults.recordedResults;
   r.onRead=v=>v===null?null:foreign;
   await assert.rejects(root.submitOriginal(input),{code:'UNKNOWN'});
   const view=root.inspect().recordedServiceResults;
   assert.equal(view.held,true);assert.equal(view.recordedResults,results);assert.equal(view.replaysReturned,0);
   const reads=r.reads;
   r.onRead=null;
   await assert.rejects(root.submitOriginal(input),{code:'INPUT_OR_UNAVAILABLE'});
   assert.equal(r.reads,reads);assert.equal(r.h.raw(),payment);
   assert.deepEqual([r.h.counts.funding,r.h.counts.grants,r.submissions,r.begins,r.completes],[1,1,1,1,1]);
   if(mode!=='readback')assert.equal(JSON.stringify(r.h.model.exportState()),before);
  }finally{if(root!==r.root)await root.close().catch(()=>{});await r.cleanup();}
 });
}
check('response-provenance-full-grant-replays-every-original-after-rebind-without-new-work', async () => {
  const r = fixture({ requestBudget: 100, nonDp: true });
  let rebound;
  try {
    await r.start();
    const originals = [];
    for (let i = 0; i < 100; i++) {
      const input = r.request('lookup.' + i);
      const receipt = await r.root.submitOriginal(input);
      assert.equal(receipt.replayed, false);
      originals.push({ input, receipt });
    }
    const state = JSON.stringify(r.h.model.exportState()), payment = r.h.raw();
    assert.equal(r.h.model.getGrant(r.h.grant.grantId).availableUnits, 0);
    r.hydrate();
    rebound = r.bind();
    const firstId = originals[0].input.requestId;
    await assert.rejects(rebound.submitOriginal(r.request(firstId, { maxCostUnits: 2 })), { code: 'ORIGINAL_CONFLICT' });
    for (const { input, receipt } of originals.reverse()) {
      if (input.requestId === firstId) {
        // 99 exact replays plus the first conflict filled the selection.
        const reads = r.reads;
        await assert.rejects(rebound.submitOriginal(r.request('overflow')), { code: 'INPUT_OR_UNAVAILABLE' });
        assert.equal(r.reads, reads);
      }
      const replay = await rebound.replayOriginal(input);
      assert.deepEqual(replay, { ...receipt, replayed: true, newDispatchRequested: false });
    }

    // An already returned result must not hide a later gap in local history.
    const { input } = originals[50];
    const saved = r.records.get(input.requestId);
    r.records.set(input.requestId, F({ ...saved, responseObservation: null, responseStatus: 'NOT_OBSERVED' }));
    await assert.rejects(rebound.submitOriginal(input), { code: 'UNKNOWN' });
    const view = rebound.inspect().recordedServiceResults;
    assert.equal(view.held, true);
    assert.equal(view.replaysReturned, 100);
    assert.deepEqual([r.h.counts.funding, r.h.counts.grants, r.h.counts.handoffs], [1, 1, 1]);
    assert.deepEqual([r.submissions, r.reserves, r.begins, r.completes], [100, 100, 100, 100]);
    assert.equal(JSON.stringify(r.h.model.exportState()), state);
    assert.equal(r.h.raw(), payment);
  } finally {
    if (rebound) await rebound.close().catch(() => {});
    await r.cleanup();
  }
});

// The first lookup on a new result owner can find a different cost
// ceiling for an already executed request. No reply was returned yet.
for (const next of ['absent', 'replaced', 'unchanged']) {
 check('first-conflict-retains-identity-when-the-original-is-' + next, async () => {
  const r = fixture({ nonDp: true });
  let owner;
  try {
   await r.start();
   const original = r.request(), different = r.request(original.requestId, { maxCostUnits: 2 });
   const first = await r.root.submitOriginal(original);
   const state = r.h.model.exportState(), payment = r.h.raw();
   r.hydrate();
   owner = r.bind();
   const before = owner.inspect().recordedServiceResults;
   await assert.rejects(owner.replayOriginal(different), { code: 'ORIGINAL_CONFLICT' });
   assert.deepEqual(owner.inspect().recordedServiceResults, before);
   if (next === 'unchanged') {
    const replay = await owner.replayOriginal(original);
    assert.deepEqual(replay, { ...first, replayed: true, newDispatchRequested: false });
   } else {
    const old = r.records.get(original.requestId);
    r.onRead = () => next === 'absent' ? null : r.recordForPayment(different, old.funding.paymentHash);
    await assert.rejects(owner.submitOriginal(next === 'absent' ? original : different), { code: 'UNKNOWN' });
    assert.deepEqual([r.submissions, r.reserves, r.begins, r.completes], [1, 1, 1, 1]);
    assert.deepEqual(owner.inspect().recordedServiceResults, { ...before, held: true });
    const reads = r.reads;
    r.onRead = null;
    await assert.rejects(owner.replayOriginal(original), { code: 'INPUT_OR_UNAVAILABLE' });
    assert.equal(r.reads, reads);
   }
   assert.equal(r.h.raw(), payment);
   assert.deepEqual(r.h.model.exportState(), state);
   assert.deepEqual([r.h.counts.funding, r.h.counts.grants, r.submissions, r.reserves, r.begins, r.completes],
    [1, 1, 1, 1, 1, 1]);
  } finally {
   if (owner) await owner.close().catch(() => {});
   await r.cleanup();
  }
 });
}

check('a-valid-but-different-original-after-dispatch-holds-the-owner', async () => {
 const r = await ready();
 try {
  const original = r.request(), different = r.request(original.requestId, { maxCostUnits: 2 });
  r.onRead = row => row === null ? null : r.recordForPayment(different, row.funding.paymentHash);
  await assert.rejects(r.root.submitOriginal(original), { code: 'UNKNOWN' });
  const view = r.root.inspect().recordedServiceResults;
  assert.equal(view.held, true);
  assert.equal(view.recordedResults, 0);
  r.onRead = null;
  await assert.rejects(r.root.submitOriginal(original), { code: 'INPUT_OR_UNAVAILABLE' });
  assert.deepEqual([r.reads, r.submissions, r.reserves, r.begins, r.completes], [2, 1, 1, 1, 1]);
 } finally { await r.cleanup(); }
});

for (const problem of ['foreign-key', 'missing-response']) {
 check('first-conflict-cannot-mask-' + problem, async () => {
  const r = await ready();
  try {
   const request = r.request();
   r.onRead = () => {
    const row = r.recordForPayment(r.request(problem === 'foreign-key' ? 'another' : request.requestId,
     { maxCostUnits: 2 }), r.h.packet.expectedPins.binding.paymentHash);
    return problem === 'foreign-key' ? row : F({ ...row, responseObservation: null, responseStatus: 'NOT_OBSERVED' });
   };
   await assert.rejects(r.root.submitOriginal(request), { code: 'UNKNOWN' });
   assert.equal(r.root.inspect().recordedServiceResults.held, true);
   r.onRead = null;
   await assert.rejects(r.root.submitOriginal(request), { code: 'INPUT_OR_UNAVAILABLE' });
   assert.deepEqual([r.reads, r.submissions, r.reserves, r.begins], [1, 0, 0, 0]);
  } finally { await r.cleanup(); }
 });
}

for (const first of ['readback', 'replay']) {
 check('response-provenance-missing-row-after-' + first + '-cannot-resubmit', async () => {
  const r = fixture({ nonDp: true });
  let root;
  try {
   await r.start();
   const request = r.request();
   await r.root.submitOriginal(request);
   root = first === 'replay' ? r.bind() : r.root;
   if (first === 'replay') assert.equal((await root.submitOriginal(request)).replayed, true);
   await root.submitOriginal(r.request('another'));
   const state = JSON.stringify(r.h.model.exportState()), payment = r.h.raw();
   const before = root.inspect().recordedServiceResults;
   r.onRead = () => null;
   await assert.rejects(root.submitOriginal(request), { code: 'UNKNOWN' });
   assert.deepEqual(root.inspect().recordedServiceResults, { ...before, held: true });
   const reads = r.reads;
   r.onRead = null;
   await assert.rejects(root.submitOriginal(request), { code: 'INPUT_OR_UNAVAILABLE' });
   await assert.rejects(root.submitOriginal(r.request('third')), { code: 'INPUT_OR_UNAVAILABLE' });
   assert.equal(r.reads, reads);
   assert.deepEqual([r.submissions, r.reserves, r.begins, r.completes], [2, 2, 2, 2]);
   assert.equal(JSON.stringify(r.h.model.exportState()), state);
   assert.equal(r.h.raw(), payment);
   await assert.rejects(root.close(), { code: 'CLOSE_UNKNOWN' });
  } finally {
   if (root && root !== r.root) await root.close().catch(() => {});
   await r.cleanup();
  }
 });
}

for (const change of ['challenge', 'original', 'limit']) {
 check('response-provenance-consistent-replacement-of-observed-' + change + '-holds-owner', async () => {
  const r = await ready();
  try {
   const request = r.request();
   await r.root.submitOriginal(request);
   const old = r.records.get(request.requestId);
   const input = change === 'original' ? r.request(request.requestId, { maxCostUnits: 2 }) : request;
   const dispatch = change === 'challenge' ? { challengeHeader: 'other.declared.challenge' }
    : change === 'limit' ? { maxRequests: 127 } : {};
   const replacement = r.recordForPayment(input, old.funding.paymentHash, dispatch);
   validateApiCreditRecordedResponseBinding(replacement.original, replacement.funding,
    replacement.dispatchIntent, replacement.responseObservation);
   assert.equal(replacement.responseObservation.responseJson, old.responseObservation.responseJson);
   assert.notEqual(replacement.responseObservation.checksum, old.responseObservation.checksum);
   r.records.set(request.requestId, replacement);
   await assert.rejects(r.root.submitOriginal(request), { code: 'UNKNOWN' });
   const view = r.root.inspect().recordedServiceResults;
   assert.equal(view.held, true);
   assert.equal(view.replaysReturned, 0);
   assert.deepEqual([r.submissions, r.reserves, r.begins, r.completes], [1, 1, 1, 1]);
  } finally { await r.cleanup(); }
 });
}

check('response-provenance-full-history-keeps-the-first-replay-without-eviction', async () => {
 const r = fixture({ nonDp: true, requestBudget: 100 });
 try {
  await r.start();
  for (let i = 0; i < 100; i++) await r.root.submitOriginal(r.request('entry.' + i));
  const reads = r.reads;
  const extra = r.request('entry.100'), pending = r.root.submitOriginal(extra);
  await assert.rejects(pending, { code: 'INPUT_OR_UNAVAILABLE' });
  assert.equal(isRecordedServiceWindowRefusal(extra, pending), true);
  assert.equal(r.reads, reads);
  assert.equal((await r.root.submitOriginal(r.request('entry.0'))).replayed, true);
  assert.equal(r.reads, reads + 1);
  assert.equal(r.root.inspect().recordedServiceResults.held, false);
  assert.deepEqual([r.submissions, r.reserves, r.begins, r.completes], [100, 100, 100, 100]);
 } finally { await r.cleanup(); }
});

check('response-provenance-owner-payment-change-during-empty-lookup-prevents-dispatch',async()=>{
 let changed=false;
 const r=fixture({onRead(value){changed=true;return value;},wrapDeclaredApplication(_s,app){
  return F({...app,inspect:F(()=>{
   const v=app.inspect();if(!changed)return v;
   const wallet=v.wallet.wallet,signedOriginal=F({...wallet.signedOriginal,hash:'f'.repeat(64)});
   return F({...v,wallet:F({...v.wallet,wallet:F({...wallet,signedOriginal})})});
  })});
 }});
 try{
  await r.start();const before=JSON.stringify(r.h.model.exportState());
  assert.notEqual(r.h.packet.expectedPins.binding.paymentHash,'f'.repeat(64));
  await assert.rejects(r.root.submitOriginal(r.request()),{code:'UNKNOWN'});
  assert.deepEqual([r.reads,r.submissions,r.reserves,r.begins],[1,0,0,0]);
  assert.equal(r.root.inspect().recordedServiceResults.held,true);
  assert.equal(JSON.stringify(r.h.model.exportState()),before);
 }finally{await r.cleanup();}
});
check('response-provenance-missing-owner-hash-after-success-stops-further-reads',async()=>{
 let missing=false,hooks=0;
 const r=fixture({wrapDeclaredApplication(_s,app){
  return F({...app,inspect:F(()=>{
   const v=app.inspect();if(!missing)return v;
   const signedOriginal=F({get hash(){hooks++;return v.wallet.wallet.signedOriginal.hash;}});
   return F({...v,wallet:F({...v.wallet,wallet:F({...v.wallet.wallet,signedOriginal})})});
  })});
 }});
 try{
  await r.start();
  const input=r.request();await r.root.submitOriginal(input);
  const reads=r.reads,before=JSON.stringify(r.h.model.exportState());
  missing=true;
  await assert.rejects(r.root.submitOriginal(input),{code:'INPUT_OR_UNAVAILABLE'});
  assert.equal(hooks,0);
  missing=false;
  const state=r.root.inspect().recordedServiceResults;
  assert.equal(state.held,true);assert.equal(state.recordedResults,1);
  assert.equal(JSON.stringify(state).includes(r.h.packet.expectedPins.binding.paymentHash),false);
  await assert.rejects(r.root.submitOriginal(r.request('next')),{code:'INPUT_OR_UNAVAILABLE'});
  assert.equal(r.reads,reads);assert.equal(r.submissions,1);
  assert.equal(JSON.stringify(r.h.model.exportState()),before);
 }finally{await r.cleanup();}
});
check('response-provenance-input-conflict-keeps-the-unchanged-original-replay-available',async()=>{
 const r=await ready();try{
  const input=r.request(),first=await r.root.submitOriginal(input);
  await assert.rejects(r.root.submitOriginal(r.request('request.1',{maxCostUnits:2})));
  assert.equal(r.root.inspect().recordedServiceResults.held,false);
  assert.equal((await r.root.submitOriginal(input)).responseJson,first.responseJson);assert.equal(r.submissions,1);
 }finally{await r.cleanup();}
});
check('response-provenance-unknown-history-does-not-consume-response-commitments',async()=>{
 let hooks=0;await refuse(v=>{
  const r={...v.responseObservation};Object.defineProperty(r,'originalDigest',{enumerable:true,get(){hooks++;throw Error('unselected');}});
  return F({...v,uncertainty:F({...v.uncertainty,submission:true}),responseObservation:F(r)});
 });assert.equal(hooks,0);
});
check('response-provenance-extra-intent-authority-field-is-refused',async()=>{await refuse(v=>intent(v,{mayDispatchService:true}));});

checkIssuedResponses(check);
checkPurchaseResponses(check);
export const recordedResponseProvenanceDataCases=F(checks.map(c=>F(c)));
if(typeof process.argv[1]==='string'&&fileURLToPath(import.meta.url)===process.argv[1]){
 const cases=[];for(const{id,run}of checks){try{await run();cases.push({id,status:'PASS'});}catch(e){cases.push({id,status:'FAIL',error:String(e?.message??e)});}}
 await closeApiCreditOperatorDataFixtures();const failed=cases.filter(c=>c.status!=='PASS').length;
 console.log(JSON.stringify({qualification:'G1_RECORDED_RESPONSE_PROVENANCE_DATA',passed:cases.length-failed,failed,cases,
  actualProductLifecycleAndOriginalIntentByteContracts:true,declaredMemoryHistoryFileFundingAndNativePortsOnly:true,
  nativeExecutions:0,SDK:0,SQLite:0,keys:0,signatures:0,sockets:0,nonceSearches:0,nodeChildren:0,actualPrepare:0,payouts:0,
  nativeAdaptersExecuted:false,nativePersistence:'NOT_ESTABLISHED',fullG1:'NOT_ESTABLISHED',fullG2:'NOT_ESTABLISHED'}));
 if(failed)process.exitCode=1;
}
