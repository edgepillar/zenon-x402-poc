// Actual existing recovery/admission/command owners; declared memory ports only.
// No native store, real authentication, socket, signature or process restart.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { canonicalJson } from '../src/canonical.js';
import { purchaseExpectationFixture, settlementFixture } from './api-credit-purchase-expectation.fixture.mjs';
import { purchasedGrantRecoveryData } from './purchased-grant-recovery.fixture.mjs';
import { payerReceipt } from './compare-funding-history.cases.mjs';
import { compareApiCreditExpiredFundingHistory as compareExpiry, compareApiCreditFundingHistory,
  compareApiCreditProviderGrantHistory } from '../src/api-credit-compare-funding-history.js';
import { captureServiceCreditOriginalFundingGrantQuery } from '../src/service-credit-original-funding-grant.js';
import { providerHistory } from './api-credit-recorded-result-inspection.fixture.mjs';
import { InMemoryServiceCreditModel } from '../src/service-credit-model.js';
import { createIssuedFundingPostSdkResourceBinding } from '../src/x402-issued-funding-post-sdk-resource.js';
import { createOfficialFundingPostExpiredRecord, officialFundingPostCustodyRecordDigest } from '../src/official-funding-post-custody-record.js';
import { issuedFundingGrantBoundRowDigest } from '../src/x402-issued-funding-grant-recovery.js';
import { issuedOriginalGrantAdmissionDataFixture as original } from './issued-original-grant-admission.behavior.mjs';
import { issuedProviderCliDataFixture as control } from './issued-provider-cli.behavior.mjs';

const F=Object.freeze,checks=[],clone=v=>JSON.parse(JSON.stringify(v));
function check(id,run){checks.push(F({id,run}));}
function authorityData(accepted, generation = 1) {
  // Fixed public bytes are only part of the canonical record. No key import or verification.
  const fields = {
    authorityRecordVersion: 1, authorityProfileId: 'declared.authority', authorityProfileVersion: 1,
    verifierVersion: 1, providerAuthorityId: 'provider.fixed', generationId: 'history.fixture',
    generationVersion: generation, keyId: 'declared.public', algorithm: 'Ed25519',
    publicKey: Buffer.alloc(32, 7).toString('base64url'), network: accepted.network,
    chainProfile: accepted.extra.zenonChain,
    observerPolicy: { policyId: 'declared.observer', policyVersion: 1, verifierVersion: 1 },
    confirmationPolicy: { policyId: 'zenon.authenticated-momentum-inclusion', policyVersion: 1, minimumConfirmations: 2 },
    bootstrapCheckpoint: { height: 1, hash: '1'.repeat(64) }, sourcePolicyCommitment: 'sha256:' + 'a'.repeat(64),
    maximumAttestationBytes: 4096, maximumCanonicalBytes: 8192, maximumInitialAgeSeconds: 60,
    maximumFutureSkewSeconds: 5, maximumValiditySeconds: 300,
  };
  const authorityRecord = canonicalJson(fields);
  const authorityRecordDigest = 'sha256:' + createHash('sha256')
    .update('zenon-x402:funding-provider-attestation-authority-v1\0').update(authorityRecord).digest('hex');
  return { authorityRecord, authorityRecordDigest };
}
function receipt(pins, sourceSettlementId){return F({expiredFundingVersion:1,status:'FUNDED_NO_NEW_GRANT',...pins,
 sourceSettlementId,eligibilityObservedAt:pins.expiresAt+1,paymentAt:null,
 grantActivation:'NOT_ENTERED_THIS_OPERATION',grantExistence:'NOT_QUERIED',deliveryLiability:'RECONCILIATION_REQUIRED',
 serviceDelivery:'NOT_ESTABLISHED',compensation:'NOT_ESTABLISHED',verification:'SELECTED_ORIGINAL_VERIFIER',
 mayStartPayment:false,maySignPayment:false,mayDispatchService:false,mayActivateGrant:false,mayStartCompensation:false,authority:'NONE'});}
async function fixture(options={}){
 let value=null,oldRecord=null;
 const configure=(config,s,x)=>{
  const selected=createIssuedFundingPostSdkResourceBinding(x.d.config.issuedFrame,x.d.config.resourceUrl).selection();
  const pins=F({transactionHash:x.d.bound.transactionHash,fundingCommitment:'sha256:'+selected.resource.tags[1]+selected.resource.tags[2],expiresAt:options.provider?.purchaseData?.purchase.expiresAt ?? 20000});
  const accepted = x.row.binding.publication.paymentPayload.accepted;
  const authority = authorityData(accepted);
  const profile = { profileId: 'declared.authority', profileVersion: 1, recordDigest: authority.authorityRecordDigest };
  const transactionId = 'zenontx:' + pins.transactionHash;
  const settlement = settlementFixture(profile, transactionId);
  const selectedId = options.otherTransaction ? settlementFixture(profile, 'zenontx:' + 'f'.repeat(64)) : settlement;
  if (options.otherTransaction) assert.notEqual(selectedId, settlement);
  Object.assign(x.row.issue, options.otherAuthority ? authorityData(accepted, 2) : authority);
  value=receipt(pins, selectedId);oldRecord=s.raw;
  x.row.issue.challenge={fundingCommitment:pins.fundingCommitment,activationIntent:{expiresAt:pins.expiresAt}};
  s.raw=createOfficialFundingPostExpiredRecord(s.raw,value,pins);x.raw=s.raw;
  if(options.challenge)options.challenge(x.row.issue);
  x.expected={boundRowDigest:issuedFundingGrantBoundRowDigest(x.row),outcomeRecordDigest:officialFundingPostCustodyRecordDigest(s.raw)};
  config.expectation=x.expected;
 };
 const f=await original({...options,provider:{...(options.provider??{}),configure},
  ...(options.configure?{configure:c=>options.configure(c,{oldRecord,value})}:{})});
 return {...f,value,oldRecord};
}
function noAuthority(result){
 assert.equal(result.originalFundingHistoryVersion,1);assert.equal(result.historicalObservation,true);
 assert.equal(result.verification,'STORED_HISTORY_NOT_REVALIDATED');assert.equal(result.authority,'NONE');
 for(const k of ['mayStartPayment','maySignPayment','mayActivateGrant','mayDispatchService','mayStartCompensation'])assert.equal(result[k],false);
 assert.equal(result.grantHistory.authority,'NONE');assert.equal(result.expiredFundingHistory.authority,'NONE');
 assert.equal(result.expiredFundingHistory.verification,'STORED_HISTORY_NOT_REVALIDATED');
 assert.equal(result.expiredFundingHistory.receipt.deliveryLiability,'RECONCILIATION_REQUIRED');
 assert.equal(result.expiredFundingHistory.receipt.compensation,'NOT_ESTABLISHED');
}
function noEffects(f,before){assert.equal(canonicalJson(f.ledger.m.exportState()),before);assert.equal(f.t.admissions+f.t.resultAdmissions+f.s.sessions+f.s.replaySessions+f.s.debits+f.s.executions+f.f.s.SDK+f.f.s.writes,0);}
async function refused(f){assert.throws(()=>f.owner.inspectOriginalCommittedServiceGrant());assert.equal(f.owner.snapshot().held,true);assert.equal(f.t.admissions+f.t.resultAdmissions,0);await assert.rejects(f.owner.close());}
function line(operation,id=operation){return canonicalJson({version:1,id,operation,argument:null});}

check('expired-funding-history-preserves-obligation-when-no-grant-was-recorded',async()=>{
 const f=await fixture(),before=canonicalJson(f.ledger.m.exportState()),r=f.owner.inspectOriginalCommittedServiceGrant();noAuthority(r);
 assert.equal(r.grantHistory.status,'NOT_RECORDED');assert.equal(r.grantHistory.record,null);assert.deepEqual(r.expiredFundingHistory.receipt,f.value);
 assert.equal(r.expiredFundingHistory.recordDigest,f.configuration.expectation.outcomeRecordDigest);noEffects(f,before);await f.owner.close();
});
check('expired-funding-history-keeps-existing-grant-counters-separate-from-liability',async()=>{
 const f=await fixture();f.ledger.activate();const before=canonicalJson(f.ledger.m.exportState()),r=f.owner.inspectOriginalCommittedServiceGrant();noAuthority(r);
 assert.equal(r.grantHistory.status,'RECORDED');assert.equal(r.grantHistory.record.totalUnits,100);assert.equal(r.grantHistory.record.availableUnits,100);
 assert.equal(r.expiredFundingHistory.receipt.grantExistence,'NOT_QUERIED');noEffects(f,before);await f.owner.close();
});
check('expired-funding-history-preserves-revocation-and-original-absolute-expiries',async()=>{
 const f=await fixture();f.ledger.activate();const g=f.ledger.m.exportState().grants[0];f.ledger.m.revokeGrant({grantId:g.grantId});
 const before=canonicalJson(f.ledger.m.exportState()),r=f.owner.inspectOriginalCommittedServiceGrant();noAuthority(r);
 assert.equal(r.grantHistory.record.storedLifecycle,'REVOKED');assert.equal(r.grantHistory.record.expiresAt,g.expiresAt);
 assert.equal(r.expiredFundingHistory.receipt.expiresAt,20000);assert.equal(r.expiredFundingHistory.receipt.eligibilityObservedAt,20001);noEffects(f,before);await f.owner.close();
});
check('expired-funding-history-v1-original-keeps-the-existing-closed-grant-history-bytes',async()=>{
 const f=await original(),r=f.owner.inspectOriginalCommittedServiceGrant();assert.equal(r.status,'NOT_RECORDED');
 assert.equal(Object.hasOwn(r,'originalFundingHistoryVersion'),false);assert.equal(Object.hasOwn(r,'expiredFundingHistory'),false);
 assert.equal(canonicalJson(r),canonicalJson(f.ledger.m.readOriginalFundingGrant(f.t.identity)));await f.owner.close();
});
check('expired-funding-history-requires-the-pinned-original-challenge-before-lookup',async()=>{
 const f=await fixture({challenge(issue){delete issue.challenge;}});await refused(f);assert.equal(f.t.lookups,0);
});
check('expired-funding-history-rejects-receipt-expiry-that-differs-from-the-original-challenge',async()=>{
 const f=await fixture({challenge(issue){issue.challenge.activationIntent.expiresAt++;}});await refused(f);assert.equal(f.t.lookups,0);
});
check('expired-funding-history-requires-the-original-challenge-funding-commitment',async()=>{
 const f=await fixture({challenge(issue){issue.challenge.fundingCommitment='sha256:'+'f'.repeat(64);}});await refused(f);assert.equal(f.t.lookups,0);
});
check('expired-funding-history-refuses-a-repinned-receipt-for-another-transaction', async () => {
  const f = await fixture({ otherTransaction: true });
  const before = canonicalJson(f.ledger.m.exportState());
  await refused(f);
  assert.equal(f.t.lookups, 0);
  noEffects(f, before);
});
check('expired-funding-history-refuses-another-authority-generation-before-service-admission', async () => {
  for (const operation of ['admitOriginalCommittedServiceGrant', 'admitOriginalCommittedServiceGrantResults']) {
    const f = await fixture({ otherAuthority: true });
    f.ledger.activate();
    const before = canonicalJson(f.ledger.m.exportState());
    assert.throws(() => f.owner[operation](), { message: 'ISSUED_ORIGINAL_GRANT_ADMISSION' });
    assert.equal(f.owner.snapshot().held, true);
    assert.equal(f.t.lookups, 0);
    noEffects(f, before);
    await assert.rejects(f.owner.close());
  }
});
check('expired-funding-history-requires-the-canonical-authority-and-its-matching-digest', async () => {
  for (const challenge of [
    issue => { delete issue.authorityRecord; },
    issue => { issue.authorityRecord += ' '; },
    issue => { issue.authorityRecordDigest = 'sha256:' + '9'.repeat(64); },
  ]) {
    const f = await fixture({ challenge });
    await refused(f);
    assert.equal(f.t.lookups, 0);
  }
});
check('expired-funding-history-old-v1-digest-cannot-silently-select-the-new-record',async()=>{
 let old=null;const f=await fixture({configure(c,s){old=c.expectation.outcomeRecordDigest;c.expectation={...c.expectation,outcomeRecordDigest:officialFundingPostCustodyRecordDigest(s.oldRecord)};}});
 assert.notEqual(old,f.configuration.expectation.outcomeRecordDigest);await refused(f);assert.equal(f.t.lookups,0);
});
check('expired-funding-history-after-lookup-row-drift-is-withheld',async()=>{
 const f=await fixture({lookup(base,owner,s,id){const r=base.ledger.m.readOriginalFundingGrant(id);base.f.s.rows=[];return r;}});await refused(f);assert.equal(f.t.lookups,1);
});
check('expired-funding-history-after-lookup-record-drift-is-withheld',async()=>{
 const f=await fixture({lookup(base,owner,s,id){const r=base.ledger.m.readOriginalFundingGrant(id);base.f.s.raw+='\n';return r;}});await refused(f);assert.equal(f.t.lookups,1);
});
check('expired-funding-history-close-during-lookup-cannot-publish-a-late-obligation',async()=>{
 let closing;const f=await fixture({lookup(base,owner,s,id){closing=owner.close();return base.ledger.m.readOriginalFundingGrant(id);}});await refused(f);await assert.rejects(closing);
});
check('expired-funding-history-thenable-lookup-does-not-run-hooks-or-retry',async()=>{
 let hooks=0;const opaque=Object.defineProperty({},'then',{get(){hooks++;throw Error();}});
 const f=await fixture({lookup(){return opaque;}});await refused(f);assert.equal(hooks,0);assert.equal(f.t.lookups,1);
});
check('expired-funding-history-remains-detached-and-deeply-frozen',async()=>{
 const f=await fixture(),r=f.owner.inspectOriginalCommittedServiceGrant();noAuthority(r);
 assert.ok(Object.isFrozen(r)&&Object.isFrozen(r.grantHistory)&&Object.isFrozen(r.expiredFundingHistory)&&Object.isFrozen(r.expiredFundingHistory.receipt));
 assert.throws(()=>{r.expiredFundingHistory.receipt.expiresAt++;});assert.throws(()=>{r.mayStartCompensation=true;});await f.owner.close();
});
check('expired-funding-history-shares-the-existing-sixteen-attempt-budget',async()=>{
 const f=await fixture();for(let i=0;i<16;i++)noAuthority(f.owner.inspectOriginalCommittedServiceGrant());assert.throws(()=>f.owner.inspectOriginalCommittedServiceGrant());
 assert.equal(f.owner.snapshot().attempts,16);assert.equal(f.t.lookups,16);assert.equal(f.owner.snapshot().held,false);assert.equal(f.t.admissions,0);await f.owner.close();
});
check('expired-funding-history-existing-control-operation-returns-the-closed-history',async()=>{
 const f=await fixture(),c=control({mode:'RECORDED',input:[line('READ_ORIGINAL_GRANT'),line('CLOSE')],inspectOriginal:()=>f.owner.inspectOriginalCommittedServiceGrant()});
 const r=await c.owner.run();assert.equal(r.exitCode,0);assert.deepEqual(c.s.operations,['READ_ORIGINAL_GRANT']);noAuthority(c.s.writes[1].result);
 assert.equal(f.t.admissions+f.t.resultAdmissions,0);await f.owner.close();
});
check('expired-funding-history-lost-command-output-does-not-read-or-admit-again',async()=>{
 const f=await fixture(),c=control({mode:'RECORDED',input:[line('READ_ORIGINAL_GRANT'),line('ADMIT_ORIGINAL')],inspectOriginal:()=>f.owner.inspectOriginalCommittedServiceGrant(),
  write(s){return s.writes.at(-1).operation==='READ_ORIGINAL_GRANT'?Promise.reject(Error('declared output loss')):Promise.resolve(undefined);}});
 const r=await c.owner.run();assert.equal(r.exitCode,4);assert.equal(r.outputOutcomeUnknown,true);assert.deepEqual(c.s.operations,['READ_ORIGINAL_GRANT']);
 assert.equal(f.t.lookups,1);assert.equal(f.t.admissions,0);await f.owner.close();
});
check('expired-funding-history-memory-reconstruction-retains-identical-obligation-and-balances',async()=>{
 const first=await fixture();first.ledger.activate();const state=clone(first.ledger.m.exportState()),r=first.owner.inspectOriginalCommittedServiceGrant();await first.owner.close();
 const next=await fixture({provider:{state}}),before=canonicalJson(next.ledger.m.exportState()),again=next.owner.inspectOriginalCommittedServiceGrant();
 assert.equal(canonicalJson(again),canonicalJson(r));noEffects(next,before);await next.owner.close();
});

function retainedGrant(d) {
  const { offer, activation } = providerHistory(d.p, d.packet);
  const model = new InMemoryServiceCreditModel({ now: () => 100, deriveCost: () => 1 });
  model.registerOffer(offer);
  const { grantId } = model.activateGrantFromTrustedRecord(activation);
  model.revokeGrant({ grantId });
  return model.exportState();
}

// The provider reads its own pinned outcome. The buyer keeps an independent
// V3 profile and a local snapshot, even when no grant query can be sent.
async function expiryFrames(status = 'OUTCOME_UNKNOWN', revoked = false) {
  const purchase = purchaseExpectationFixture(p => {
    p.authorityProfile.profileId = 'declared.authority';
    p.authorityProfile.recordDigest = authorityData(p.terms.requirement).authorityRecordDigest;
  });
  const d = purchasedGrantRecoveryData(purchase);
  const payer = payerReceipt(d.envelope.originalPayment, status);
  const f = await fixture({ provider: { purchaseData: d, state: revoked ? retainedGrant(d) : null } });
  const before = canonicalJson(f.ledger.m.exportState());
  const pin = { outcomeRecordDigest: f.configuration.expectation.outcomeRecordDigest };
  const command = line('READ_ORIGINAL_GRANT', 'recovery.read');
  const c = control({ mode: 'RECORDED', input: [command, line('CLOSE')],
    inspectOriginal: () => f.owner.inspectOriginalCommittedServiceGrant() });
  const report = await c.owner.run();
  assert.equal(report.exitCode, 0);
  assert.deepEqual(c.s.operations, ['READ_ORIGINAL_GRANT']);
  assert.equal(f.t.lookups, 1);
  noEffects(f, before);
  await f.owner.close();
  return [d.envelope, payer, pin, JSON.parse(command), c.s.writes[1]];
}
const encode = frames => frames.map(canonicalJson).join('\n') + '\n';
function rejects(text) {
  assert.throws(() => compareExpiry(text), { name: 'TypeError', message: 'FUNDING_HISTORY_COMPARISON_UNAVAILABLE' });
}

for (const [status, revoked] of [['OUTCOME_UNKNOWN', false], ['ATTEMPT_FENCED', true], ['ABSENT', false], ['BOUND', true]]) {
  check('buyer-expiry-history-preserves-obligation-with-' + status.toLowerCase(), async () => {
    const text = encode(await expiryFrames(status, revoked));
    const summary = compareExpiry(text);
    assert.equal(summary.localStatus, status);
    assert.equal(summary.ambiguityLatched, status === 'OUTCOME_UNKNOWN');
    assert.equal(summary.payerCheckpoint, status === 'ABSENT' ? 'ABSENT' : 'MATCHED');
    assert.equal(summary.grantHistory, revoked ? 'RECORDED' : 'NOT_RECORDED');
    if (revoked) {
      assert.equal(summary.recordedGrant.storedLifecycle, 'REVOKED');
      assert.equal(summary.recordedGrant.availableUnits, 100);
    } else assert.equal(summary.recordedGrant, null);
    assert.equal(summary.deliveryLiability, 'RECONCILIATION_REQUIRED');
    assert.equal(summary.expiredFunding.status, 'FUNDED_NO_NEW_GRANT');
    assert.equal(summary.expiredFunding.eligibilityObservedAt, summary.expiredFunding.expiresAt + 1);
    assert.equal(summary.expiredFunding.verification, 'STORED_HISTORY_NOT_REVALIDATED');
    for (const key of ['processExit', 'physicalRelease', 'compensation']) assert.equal(summary.expiredFunding[key], 'NOT_ESTABLISHED');
    assert.equal(summary.fundingAcknowledgement, 'NOT_ESTABLISHED');
    assert.equal(summary.serviceDelivery, 'NOT_ESTABLISHED');
    assert.equal(summary.spendingReservation, 'UNCHANGED');
    assert.equal(summary.reconciliationRequired, true);
    assert.equal(summary.authority, 'NONE');
    for (const key of ['mayStartPayment', 'maySubmitFunding', 'maySignPayment', 'mayActivateGrant',
      'mayDispatchService', 'mayStartCompensation']) assert.equal(summary[key], false);
    assert.ok(Object.isFrozen(summary) && Object.isFrozen(summary.expiredFunding));
    assert.doesNotMatch(canonicalJson(summary), /[0-9a-f]{64}|https:|paymentHash|grantId|serializedCheckpoint|synthetic/);
    assert.throws(() => compareApiCreditFundingHistory(text));
  });
}
check('buyer-expiry-history-refuses-swapped-command-outcome-or-authority', async () => {
  const frames = await expiryFrames();
  // Dropping the outcome pin cannot turn a V2 envelope into a V1 grant.
  assert.throws(() => compareApiCreditProviderGrantHistory(encode(frames.toSpliced(2, 1))),
    { message: 'FUNDING_HISTORY_COMPARISON_UNAVAILABLE' });
  for (const change of [
    ([,,pin]) => { pin.outcomeRecordDigest = 'sha256:' + '1'.repeat(64); },
    ([,,,command]) => { command.id = 'unrelated'; },
    ([,,,command,reply]) => { command.operation = reply.operation = 'ADMIT_ORIGINAL'; },
    ([,,,,reply]) => { reply.outcome = 'HELD'; },
    ([,,,,reply]) => { reply.result = reply.result.grantHistory; },
    ([,,,,reply]) => { reply.result.mayStartPayment = true; },
    ([,,,,reply]) => { reply.result.expiredFundingHistory.mayReverifyFunding = true; },
    ([,,,,reply]) => { reply.result.expiredFundingHistory.physicalRelease = 'CLOSED'; },
  ]) {
    const selected = clone(frames);
    change(selected);
    rejects(encode(selected));
  }
});
check('buyer-expiry-history-checks-the-settlement-commitment-and-purchased-expiry-without-a-grant', async () => {
  const frames = await expiryFrames();
  const authority = JSON.parse(frames[0].purchaseExpectationJson).authorityProfile;
  const tx = frames[4].result.grantHistory.originalFunding.transactionId;
  for (const change of [
    { transactionHash: 'e'.repeat(64) },
    { sourceSettlementId: settlementFixture({ ...authority, profileVersion: authority.profileVersion + 1 }, tx) },
    { fundingCommitment: 'sha256:' + 'b'.repeat(64) },
    { expiresAt: 1 }, { eligibilityObservedAt: 1 }, { deliveryLiability: 'NOT_QUERIED' },
    { verification: 'VERIFIED' }, { mayStartCompensation: true }, { extra: true },
  ]) {
    const selected = clone(frames);
    Object.assign(selected[4].result.expiredFundingHistory.receipt, change);
    rejects(encode(selected));
  }
});
check('buyer-expiry-history-rechecks-checkpoint-query-and-recorded-grant-independently', async () => {
  const frames = await expiryFrames('BOUND', true);
  for (const change of [
    ([profile]) => { profile.expectedOriginal.requestId = 'changed'; },
    ([,payer]) => { payer.serializedCheckpoint += ' '; },
    ([,,,,reply]) => { reply.result.grantHistory.record.grantId = 'grant_' + 'c'.repeat(64); },
    ([profile,,,,reply]) => {
      const originalFunding = reply.result.grantHistory.originalFunding;
      originalFunding.amount = '6';
      const { requestId } = profile.expectedOriginal;
      const { request } = captureServiceCreditOriginalFundingGrantQuery({ queryVersion: 1, requestId, originalFunding });
      profile.expectedOriginal.queryDigest = request.canonicalBodyDigest;
    },
  ]) {
    const selected = clone(frames);
    change(selected);
    rejects(encode(selected));
  }
});
check('buyer-expiry-history-rejects-incomplete-unbounded-or-noncanonical-streams', async () => {
  const frames = await expiryFrames(), text = encode(frames);
  for (const input of [text.slice(0, -1), text + '\n', text.replace('\n', '\r\n'),
    encode(frames.slice(0, 4)), text.replace('"authority":"NONE"', '"authority":"NONE","authority":"NONE"'),
    text.replace('"recovery.read"', '"' + 'a'.repeat(512) + '"'), 'a'.repeat(110000)]) rejects(input);
  assert.throws(() => compareExpiry(text, {}));
  assert.throws(() => new compareExpiry(text));
});

export { fixture as expiredFundingHistoryFixture };
export const expiredFundingHistoryDataCases=F([...checks]);
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const cases=[];let current=null,reported=false;
 function report(){if(reported)return;reported=true;const failed=cases.filter(c=>c.status!=='PASS').length;
  console.log(JSON.stringify({qualification:'G1_G2_EXPIRED_FUNDING_HISTORY_DATA',passed:cases.length-failed,failed,cases,ports:'DECLARED_MEMORY_ONLY',
   nativeExecutions:0,SDK:0,SQLite:0,keys:0,signatures:0,sockets:0,nonceSearches:0,nodeChildren:0,actualPrepare:0,payouts:0,
   nativePersistence:'NOT_ESTABLISHED',nativeFreshProcess:'NOT_ESTABLISHED',physicalRelease:'NOT_ESTABLISHED',LinuxAcceptance:'NOT_ESTABLISHED',G1G2:'OPEN'}));if(failed)process.exitCode=1;}
 function unsettled(){if(current!==null){cases.push({id:current,status:'FAIL',error:'UNSETTLED_DECLARED_DATA_PROMISE'});report();}}
 process.once('beforeExit',unsettled);for(const {id,run}of checks){current=id;try{await run();cases.push({id,status:'PASS'});}catch(e){cases.push({id,status:'FAIL',error:String(e?.message??'unknown').slice(0,256)});}current=null;}
 process.off('beforeExit',unsettled);report();
}
