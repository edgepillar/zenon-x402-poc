// Actual public bootstrap, command controller and receipt product. All provider,
// journal, TLS byte material, channel and timer ports below are declared DATA.
// No native launcher, SDK, SQL, socket, key or signature module is imported.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { fileURLToPath } from 'node:url';
import { canonicalJson } from '../src/canonical.js';
import { issuedProviderDatabasePaths, issuedProviderDatabasePathsOverlap } from '../src/issued-provider-database-paths.js';
import { captureServiceCreditHttpExecuteOriginalInput as captureBuyerWire } from '../src/service-credit-http-execute-dispatch.js';
import { captureIssuedProviderCliInvocation as invocation } from '../src/issued-provider-cli-invocation.js';
import { readIssuedProviderHeaderMinimums as headerMinimums, decodeIssuedProviderOperatorBootstrap as decode,readIssuedProviderOperatorBootstrap as read,bindIssuedProviderOperatorBootstrap as bind,captureIssuedProviderTlsFrame as tls } from '../src/issued-provider-operator-bootstrap.js';
import { createIssuedProviderOperatorControl as create,decodeIssuedProviderControlCommand as command } from '../src/issued-provider-operator-control.js';
import { captureIssuedProviderOwnedConfiguration as captureOwned } from '../src/issued-provider-owned-configuration.js';
import { officialOutcomeCustodyDataFixture } from './official-outcome-custody.behavior.mjs';
import { OPERATOR_TRUSTED_PUBLIC_TESTNET_PROFILE_NAME,OPERATOR_TRUST_ACKNOWLEDGEMENT,TESTNET_LIVE_ACKNOWLEDGEMENT,OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE } from '../src/zenon/operator-trusted-testnet-profile.js';

const F=Object.freeze,checks=[],clone=v=>JSON.parse(JSON.stringify(v)),NOW=F(()=>1000),VOID=F(()=>{});
function check(id,run){checks.push({id,run});}
const FLAGS={execArgv:[],nodeOptions:undefined,nodePath:undefined,preserveSymlinks:undefined};
const ARGV=['--profile-fd','3','--tls-fd','4','--input-fd','5','--output-fd','6','--bootstrap-ms','1000'];
const EMPTY='sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
function profile(mode='FRESH'){
 const d=officialOutcomeCustodyDataFixture(2),selection=clone(d.config.serviceSelection),requirement=JSON.parse(Buffer.from(d.header,'base64').toString('utf8')).accepted;
 requirement.extra.zenonChain=clone(OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE);requirement.extra.minimumMomentumConfirmations=3;
 return {providerBootstrapVersion:1,applicationMode:mode,serviceStore:{databasePath:'/synthetic/provider/service.sqlite',allowedRoot:'/synthetic/provider',busyTimeoutMs:1000,maxStateBytes:4194304,maxOffers:1,maxGrants:1,maxRequests:128},
  intakeStore:{databasePath:'/synthetic/provider/intake.sqlite',allowedRoot:'/synthetic/provider',ledgerDomain:'provider.once',maxChallenges:1},
  offer:{modelVersion:1,providerId:'provider.fixed',serviceId:'execution.receipt',resourceId:'execution.receipt',resourceBinding:'sha256:'+'a'.repeat(64),offerId:selection.offerId,offerVersion:selection.offerVersion,costPolicyId:'execution-receipt-unit-v1',fundingPolicyId:'funding.once',fundingPolicyVersion:1},
  funding:{authorityRecord:'declared public authority DATA',terms:{fundingPolicyId:'funding.once',fundingPolicyVersion:1,totalUnits:100,expiresAt:9999999999999,requirement},observerRoot:'/synthetic/provider/observers',observerCatchUp:{maximumPageEntries:1,maximumBackfillSpan:1,maximumMembersPerMomentum:1},selection,resourceUrl:d.config.resourceUrl,maxPendingReconciliations:2,maxIntakeAttempts:1,closeBudgetMs:1000},
  service:{productId:'execution-receipt-v1',selectedDurationMs:100},transport:{origin:new URL(d.config.resourceUrl).origin,generation:{generationId:'provider.once',generationVersion:1},
   limits:{maxHeaderBytes:16384,maxHeaderCount:64,maxConcurrentSockets:8,maxConnectionStarts:128,maxConcurrentRequests:8,maxRequestStarts:128,tlsHandshakeDeadlineMs:50,headerDeadlineMs:50,requestResponseDeadlineMs:100,idleSocketDeadlineMs:100,startDeadlineMs:100,closeGraceMs:200,metricsCounterLimit:1000},bind:{host:'127.0.0.1',port:Number(new URL(d.config.resourceUrl).port||443),exclusive:true}},
  journal:{directory:'/synthetic/provider/journal',allowedRoot:'/synthetic/provider',maxRecords:1,maxFileBytes:4194304},chain:{selection:{profileName:OPERATOR_TRUSTED_PUBLIC_TESTNET_PROFILE_NAME,operatorTrustAcknowledgement:OPERATOR_TRUST_ACKNOWLEDGEMENT,liveAcknowledgement:TESTNET_LIVE_ACKNOWLEDGEMENT},rpcUrl:'wss://operator-selected.invalid/',rpcTimeoutMs:1000},
  recovery:['FRESH','UNPAID'].includes(mode)?null:{boundRowDigest:'sha256:'+'b'.repeat(64),outcomeRecordDigest:'sha256:'+'c'.repeat(64)},witness:mode==='WITNESSED'?{directory:'/synthetic/provider/witness',expectedDevice:'1',mode:'CREATE_NEW'}:null,
  control:{maxCommands:32,maxLineBytes:16384,maxInputBytes:1048576,maxOutputBytes:1048576,closeWaitMs:100,operationBudgetMs:1000}};
}
function material(){return {key:Buffer.from('declared TLS bytes'),cert:Buffer.from('declared certificate bytes')};}
function official(){return F({localFacilitator:F({declared:true}),validateChallenge:F(()=>{}),reconcilePendingSettlement:F(()=>{}),maxPendingReconciliations:2});}
function configuration(mode='FRESH'){const p=decode(canonicalJson(profile(mode))),o=mode==='JOURNAL'?F({journal:F({declared:true})}):mode==='WITNESSED'?F({journal:F({declared:true}),transitionWitness:F({declared:true})}):null;return {p,c:bind(p,official(),material(),NOW,o)};}
function line(operation,id=operation,argument=null){return canonicalJson({version:1,id,operation,argument});}
function fixture(options={}){
 const s={trace:[],providerClosed:false,channelClosed:false,auxClosed:false,read:0,writes:[],ns:0n,tokens:[],operations:[]},input=options.input??[line('STATUS'),line('CLOSE')];let owner;
 const ports=F({startProvider:F(()=>{s.trace.push('start');return options.start?options.start(s,owner):Promise.resolve(F({status:'LISTENING'}));}),
  inspectProvider:F(()=>options.providerView?options.providerView(s,owner):F({phase:s.providerClosed?'CLOSED':'OPEN',held:false,released:s.providerClosed,activeOperations:0})),
  closeProvider:F(()=>{s.trace.push('provider-close');s.providerClosed=true;return options.closeProvider?options.closeProvider(s,owner):Promise.resolve(undefined);}),
  resumeOriginalSettlement:F(()=>{s.operations.push('RESUME');return options.operation?options.operation(s,owner):Promise.resolve(F({status:'PENDING'}));}),
  activateOriginalCommittedFunding:F(argument=>{s.operations.push('ACTIVATE');return Promise.resolve(F({status:'NOT_READY'}));}),
  inspectOriginalCommittedServiceGrant:F(()=>{s.operations.push('READ_ORIGINAL_GRANT');return options.inspectOriginal?options.inspectOriginal(s,owner):F({status:'NOT_RECORDED',authority:'NONE'});}),
  admitOriginalCommittedServiceGrant:F(()=>{s.operations.push('ADMIT_ORIGINAL');return F({status:'NOT_RECORDED'});}),
  admitOriginalCommittedServiceGrantResults:F(()=>{s.operations.push('ADMIT_ORIGINAL_RESULTS');return options.admitOriginalResults?options.admitOriginalResults(s,owner):F({status:'NOT_READY',authority:'NONE'});}),
  reconcileOriginalFunding:F(()=>{s.operations.push('RECONCILE');return Promise.resolve(F({authority:'NONE'}));}),
  recoverOriginalFundingFirstResult:F(()=>{s.operations.push('RECOVER_FIRST');return Promise.resolve(F({authority:'NONE'}));}),
  resolveInterruptedExecutions:F(()=>{s.operations.push('RESOLVE_INTERRUPTED');return options.resolveInterrupted?options.resolveInterrupted(s):F({status:'RESOLVED',completed:1,released:0,authority:'NONE'});}),
  inspectOriginalFundingHistory:F(()=>{s.operations.push('HISTORY');return F({authority:'NONE'});}),
  readCommand:F(()=>{s.trace.push('read');return options.read?options.read(s,owner):Promise.resolve(input[s.read++]??null);}),
  writeResult:F(value=>{s.trace.push('write');s.writes.push(JSON.parse(value));return options.write?options.write(s,owner):Promise.resolve(undefined);}),
  closeChannel:F(()=>{s.trace.push('channel-close');s.channelClosed=true;return options.closeChannel?options.closeChannel(s,owner):Promise.resolve(undefined);}),
  inspectChannel:F(()=>F({lifecycle:s.channelClosed?'CLOSED':'OPEN',held:false,reading:false,writing:false,writeCallbackPending:false,inputClosed:s.channelClosed,outputClosed:s.channelClosed,historicalClose:s.channelClosed?'FULFILLED_UNDEFINED':'NOT_REQUESTED'})),
  closeAuxiliary:F(()=>{s.trace.push('aux-close');s.auxClosed=true;return options.closeAuxiliary?options.closeAuxiliary(s,owner):Promise.resolve(undefined);}),
  inspectAuxiliary:F(()=>F({closed:s.auxClosed,held:false,active:false})),clock:F(()=>s.ns),
  armTimer:F((ms,callback)=>{const token={callback,cancelled:false,ms};s.tokens.push(token);if(options.arm)options.arm(s,owner,token);return token;}),
  cancelTimer:F(token=>{token.cancelled=true;if(options.cancel)return options.cancel(s,owner,token);})});
 owner=create({mode:options.mode??'FRESH',limits:profile().control&&{maxCommands:options.maxCommands??32,maxLineBytes:options.maxLineBytes??16384,maxInputBytes:1048576,maxOutputBytes:1048576,closeWaitMs:100},operationBudgetMs:1000,ports});return {owner,s,ports};
}
async function flush(){for(let i=0;i<32;i++)await Promise.resolve();}

check('provider-cli-runtime-arguments-and-help-have-no-native-acquisition',()=>{assert.deepEqual(invocation(ARGV,'24.19.0','node','linux','x64',FLAGS),{mode:'RUN',profileFd:3,tlsFd:4,inputFd:5,outputFd:6,bootstrapMs:1000});assert.equal(invocation(['--help'],'1','other','unknown','unknown',{}).mode,'HELP');assert.equal(invocation(ARGV,'25.0.0','node','linux','x64',FLAGS).mode,'RUNTIME_REFUSED');});
check('provider-cli-rejects-buyer-modes-aliases-secret-paths-and-loader-context',()=>{for(const args of [[],['--inspect-fd','3','--output-fd','6','--bootstrap-ms','1000'],ARGV.map(v=>v==='--tls-fd'?'--key-fd':v),ARGV.map(v=>v==='4'?'3':v),[...ARGV,'--module','arbitrary.js']])assert.throws(()=>invocation(args,'24.19.0','node','linux','x64',FLAGS));assert.equal(invocation(ARGV,'24.19.0','node','linux','x64',{...FLAGS,nodeOptions:''}).mode,'EXECUTION_CONTEXT_REFUSED');});
check('provider-cli-public-bootstrap-is-keyless-frozen-and-canonical',()=>{const v=profile(),p=decode(canonicalJson(v));assert.equal(p.productId,'execution-receipt-v1');assert.equal(Object.isFrozen(read(p)),true);v.funding.terms.totalUnits=999;assert.equal(read(p).funding.terms.totalUnits,100);assert.throws(()=>decode(canonicalJson(profile())+'\n'));});
check('provider-bootstrap-and-owned-admission-share-the-observer-catch-up-bounds', () => {
  const limits = { maximumPageEntries: 64, maximumBackfillSpan: 4096, maximumMembersPerMomentum: 256 };
  const raw = profile();
  raw.funding.observerCatchUp = { ...limits };
  const selected = read(decode(canonicalJson(raw))).funding.observerCatchUp;
  assert.deepEqual(selected, limits);
  assert.equal(Object.isFrozen(selected), true);

  const { c } = configuration();
  const withCatchUp = observerCatchUp => ({
    ...c, funding: { ...c.funding, intake: { ...c.funding.intake, observerCatchUp } },
  });
  const captured = captureOwned(withCatchUp({ ...limits }));
  assert.deepEqual(captured.configuration.funding.intake.observerCatchUp, limits);
  captured.release();

  for (const [field, maximum] of Object.entries(limits)) {
    const invalid = { ...limits, [field]: maximum + 1 };
    raw.funding.observerCatchUp = invalid;
    assert.throws(() => decode(canonicalJson(raw)), /ISSUED_PROVIDER_OPERATOR_BOOTSTRAP/u);
    assert.throws(() => captureOwned(withCatchUp(invalid)), /ISSUED_PROVIDER_OWNED_CONFIGURATION/u);
  }

  let getterCalls = 0;
  const accessor = { ...limits, get maximumPageEntries() { getterCalls++; return 1; } };
  assert.throws(() => captureOwned(withCatchUp(accessor)), /ISSUED_PROVIDER_OWNED_CONFIGURATION/u);
  assert.equal(getterCalls, 0);
});
check('fresh-provider-requires-the-grant-lookup-after-the-funding-post', () => {
  for (const [mode, version] of [['FRESH', 1], ['FRESH', 2], ['UNPAID', 2]]) {
    const raw = profile(mode);
    raw.providerBootstrapVersion = version;
    if (version === 2) raw.funding.pendingObservationMode = 'ORIGINAL_RPC';
    const limits = raw.transport.limits;
    for (const count of [3, 4]) {
      limits.maxHeaderCount = count;
      assert.throws(() => decode(canonicalJson(raw)), { code: 'ISSUED_PROVIDER_HEADER_LIMITS' });
    }
    limits.maxHeaderCount = 5;
    const p = decode(canonicalJson(raw)), budget = headerMinimums(p);
    assert.ok(Object.isFrozen(budget));
    assert.deepEqual(budget, { fundingMinimum: 2182, grantLookupMinimum: 1855 });
    assert.throws(() => headerMinimums({ ...p }));
    assert.throws(() => headerMinimums(p, 1));
    bind(p, official(), material(), NOW, null);
    assert.throws(() => headerMinimums(p));
    raw.funding.selection.offerId = raw.offer.offerId = 'o'.repeat(128);
    const longer = headerMinimums(decode(canonicalJson(raw)));
    assert.equal(longer.fundingMinimum, budget.fundingMinimum);
    assert.ok(longer.grantLookupMinimum > budget.grantLookupMinimum);
  }
});
check('fresh-provider-header-reservation-does-not-block-original-recovery', () => {
  for (const mode of ['RECORDED', 'JOURNAL', 'WITNESSED']) {
    const raw = profile(mode);
    Object.assign(raw.transport.limits, { maxHeaderCount: 4, maxHeaderBytes: 512 });
    const prepared = decode(canonicalJson(raw));
    assert.equal(read(prepared).applicationMode, mode);
    assert.throws(() => headerMinimums(prepared));
  }
});
check('provider-cli-public-bootstrap-rejects-incomplete-unsupported-or-insufficient-profile',()=>{for(const change of [v=>v.applicationMode='MOCK',v=>v.service.productId='arbitrary.module',v=>v.funding.terms.totalUnits=99,v=>v.serviceStore.maxGrants=2,v=>v.serviceStore.maxRequests=99,v=>v.intakeStore.databasePath=v.serviceStore.databasePath,v=>v.transport.bind.port=0,v=>v.journal.existingOnly=false,v=>v.chain.rpcUrl='ws://untrusted.invalid/']){const v=profile();change(v);assert.throws(()=>decode(canonicalJson(v)));}});
check('provider-cli-public-start-budgets-cover-100-calls-replay-and-funding-overhead-without-defaulting',()=>{for(const field of ['maxRequestStarts','maxConnectionStarts']){const v=profile();v.transport.limits[field]=105;assert.throws(()=>decode(canonicalJson(v)));v.transport.limits.maxRequestStarts=106;v.transport.limits.maxConnectionStarts=106;assert.equal(read(decode(canonicalJson(v))).transport.limits[field],106);}});
check('provider-cli-fresh-and-recorded-recovery-modes-are-independent-and-explicit',()=>{for(const mode of ['FRESH','UNPAID','RECORDED','JOURNAL','WITNESSED']){const x=configuration(mode),captured=captureOwned(x.c);assert.equal(captured.configuration.storageMode,mode==='FRESH'?'CREATE_NEW':'OPEN_EXISTING');captured.release();}
 const v=profile('RECORDED'),{recovery}=v;v.recovery=null;assert.throws(()=>decode(canonicalJson(v)));assert.throws(()=>decode(canonicalJson({...profile('UNPAID'),recovery})));});
check('provider-cli-bootstrap-binds-once-to-real-owned-configuration-shape',()=>{const x=configuration(),v=captureOwned(x.c);assert.equal(v.configuration.funding.intake.now,v.configuration.serviceStore.now);assert.equal(v.configuration.service.execute,x.c.service.execute);assert.throws(()=>read(x.p));assert.throws(()=>bind(x.p,official(),material(),NOW,null));v.release();});
check('provider-cli-selected-product-charges-only-original-empty-body-route',()=>{const x=configuration(),c=x.c,context={modelVersion:1,offer:{providerId:c.offer.providerId,serviceId:c.offer.serviceId,offerId:c.offer.offerId,offerVersion:c.offer.offerVersion,costPolicyId:c.offer.costPolicyId},grant:{grantId:'grant.original',offerId:c.offer.offerId,offerVersion:c.offer.offerVersion},request:{modelVersion:1,grantId:'grant.original',requestId:'request.original',method:'POST',routeId:'service-credit.execute.v1',canonicalBodyDigest:EMPTY,selectedContentType:'application/json'}};const request={...context.request,maxCostUnits:1},proof={grantId:request.grantId,maxCostUnits:1,proofVersion:1,publicKey:'DECLARED_PUBLIC_BYTES',requestId:request.requestId,signature:'DECLARED_INVALID_SIGNATURE_BYTES'};assert.equal(captureBuyerWire({resourceUrl:new URL(c.funding.intake.resourceUrl).origin+'/service-credit/v1/execute',originalRequestJson:JSON.stringify(request),authorizationHeader:'ServiceCredit '+Buffer.from(JSON.stringify(proof)).toString('base64url')}).grantId,request.grantId);assert.equal(c.serviceStore.deriveCost(context),1);for(const key of ['method','routeId','canonicalBodyDigest','selectedContentType']){const v=clone(context);v.request[key]='changed';assert.throws(()=>c.serviceStore.deriveCost(v));}});
check('provider-cli-receipt-product-is-deterministic-and-has-no-external-effect',()=>{const {c}=configuration(),signal=new AbortController().signal,a=c.service.execute({executionId:'sha256:'+'a'.repeat(64),signal}),b=c.service.execute({executionId:'sha256:'+'a'.repeat(64),signal}),d=c.service.execute({executionId:'sha256:'+'b'.repeat(64),signal});assert.deepEqual(a,b);assert.notEqual(a.resultCode,d.resultCode);assert.match(a.resultCode,/^sha256:[0-9a-f]{64}$/);const aborted=new AbortController();aborted.abort();assert.throws(()=>c.service.execute({executionId:'sha256:'+'a'.repeat(64),signal:aborted.signal}));});
check('provider-cli-binary-tls-frame-copies-and-wipes-only-owned-data',()=>{const raw=Buffer.alloc(14);raw.writeUInt32BE(3,0);raw.writeUInt32BE(3,4);raw.fill(65,8);const v=tls(raw);raw.fill(66,8);assert.equal(v.material.key.toString(),'AAA');v.release();v.release();assert.equal(v.material.key.every(b=>b===0),true);assert.equal(v.material.cert.every(b=>b===0),true);assert.equal(raw[8],66);});
check('provider-cli-binary-tls-frame-refuses-truncation-overflow-and-accessors',()=>{for(const bytes of [Buffer.alloc(0),Buffer.alloc(8),Buffer.alloc(131081),Buffer.alloc(10)])assert.throws(()=>tls(bytes));const b=Buffer.alloc(10);let hooks=0;Object.defineProperty(b,'length',{get(){hooks++;return 10;}});assert.throws(()=>tls(b));assert.equal(hooks,0);});
check('provider-control-construction-enters-no-provider-channel-or-timer',()=>{const f=fixture();assert.deepEqual(f.s.trace,[]);assert.equal(f.s.tokens.length,0);assert.equal(f.owner.inspect().phase,'NEW');});
check('provider-control-start-status-and-close-use-one-provider-and-ordered-stops',async()=>{const f=fixture(),r=await f.owner.run();assert.equal(r.exitCode,0);assert.equal(f.s.trace[0],'start');assert.equal(f.s.trace.filter(x=>x==='provider-close').length,1);assert.ok(f.s.trace.indexOf('provider-close')<f.s.trace.indexOf('aux-close'));assert.ok(f.s.trace.indexOf('aux-close')<f.s.trace.indexOf('channel-close'));assert.equal(f.s.writes.at(-1).operation,'CLOSE');assert.equal(f.s.writes.at(-1).result.status,'CLOSED');assert.equal(f.s.tokens.every(t=>t.cancelled),true);});
check('provider-control-eof-closes-without-polling-or-operator-effect',async()=>{const f=fixture({input:[]}),r=await f.owner.run();assert.equal(r.status,'CLOSED');assert.equal(f.s.read,1);assert.deepEqual(f.s.operations,[]);assert.equal(f.s.writes.length,1);});
const activation=()=>line('ACTIVATE','activate',{observerFileName:'funding-observer-'+'a'.repeat(64)+'.sqlite',recordKey:'sha256:'+'b'.repeat(64)});
check('provider-control-fresh-resume-and-activation-use-original-owner-only',async()=>{for(const mode of ['FRESH','UNPAID']){const f=fixture({mode,input:[line('RESUME'),activation(),line('CLOSE')]}),r=await f.owner.run();assert.equal(r.exitCode,0);assert.deepEqual(f.s.operations,['RESUME','ACTIVATE']);}});
check('provider-control-no-restored-mode-resumes-and-only-recorded-activates',async()=>{for(const mode of ['RECORDED','JOURNAL','WITNESSED']){const f=fixture({mode,input:[line('RESUME')]}),r=await f.owner.run();assert.equal(r.exitCode,1);assert.deepEqual(f.s.operations,[]);
 const g=fixture({mode,input:[activation(),line('CLOSE')]}),activates=mode==='RECORDED';assert.equal((await g.owner.run()).exitCode,activates?0:1);assert.deepEqual(g.s.operations,activates?['ACTIVATE']:[]);}});
check('provider-control-journal-recovery-commands-do-not-publish-or-admit-automatically',async()=>{const f=fixture({mode:'JOURNAL',input:[line('RECOVER_FIRST'),line('RECONCILE'),line('CLOSE')]}),r=await f.owner.run();assert.equal(r.exitCode,0);assert.deepEqual(f.s.operations,['RECOVER_FIRST','RECONCILE']);});
check('provider-control-recorded-original-admission-remains-an-explicit-command',async()=>{const f=fixture({mode:'RECORDED',input:[line('ADMIT_ORIGINAL'),line('CLOSE')]}),r=await f.owner.run();assert.equal(r.exitCode,0);assert.deepEqual(f.s.operations,['ADMIT_ORIGINAL']);});
check('provider-control-witness-history-remains-an-explicit-none-authority-read',async()=>{const f=fixture({mode:'WITNESSED',input:[line('HISTORY'),line('CLOSE')]}),r=await f.owner.run();assert.equal(r.exitCode,0);assert.deepEqual(f.s.operations,['HISTORY']);assert.equal(f.s.writes[1].result.authority,'NONE');});
check('provider-control-unknown-command-and-arguments-refuse-before-owner-entry',async()=>{for(const raw of [line('PAY'),line('STATUS','bad',{grantId:'foreign'}),line('ACTIVATE','bad',{observerFileName:'../foreign.sqlite',recordKey:'sha256:'+'a'.repeat(64)}),'{}']){const f=fixture({input:[raw]}),r=await f.owner.run();assert.equal(r.exitCode,1);assert.deepEqual(f.s.operations,[]);}});
check('provider-control-duplicate-command-id-never-repeats-a-prior-operation',async()=>{const f=fixture({input:[line('RESUME','once'),line('RESUME','once')]}),r=await f.owner.run();assert.equal(r.exitCode,1);assert.deepEqual(f.s.operations,['RESUME']);});
check('provider-control-resolves-interruptions-only-in-restored-modes-and-with-room-for-the-reply',async()=>{
 for(const mode of ['RECORDED','JOURNAL','WITNESSED']){const f=fixture({mode,input:[line('RESOLVE_INTERRUPTED'),line('CLOSE')]}),r=await f.owner.run();
  assert.equal(r.status,'CLOSED');assert.deepEqual(f.s.operations.filter(name=>name==='RESOLVE_INTERRUPTED').length,1);
  assert.deepEqual(f.s.writes[1].result,{status:'RESOLVED',completed:1,released:0,authority:'NONE'});}
 const fresh=fixture({input:[line('RESOLVE_INTERRUPTED')]});assert.equal((await fresh.owner.run()).status,'INPUT_REFUSED');assert.equal(fresh.s.operations.includes('RESOLVE_INTERRUPTED'),false);
 // The longest reply for this ID exceeds the line limit, so nothing is resolved.
 const tight=fixture({mode:'RECORDED',input:[line('RESOLVE_INTERRUPTED','r'.repeat(128))],maxLineBytes:256});
 assert.equal((await tight.owner.run()).status,'INPUT_REFUSED');assert.equal(tight.s.operations.includes('RESOLVE_INTERRUPTED'),false);
});
check('provider-control-command-budget-does-not-reset-on-a-status-command',async()=>{const f=fixture({maxCommands:1,input:[line('STATUS','one'),line('RESUME','two')]}),r=await f.owner.run();assert.equal(r.exitCode,1);assert.deepEqual(f.s.operations,[]);assert.equal(r.commands,1);});
check('provider-control-start-failure-still-requests-the-original-provider-and-channel-stop',async()=>{const f=fixture({start:()=>Promise.reject(Error('declared start loss'))}),r=await f.owner.run();assert.equal(r.exitCode,4);assert.equal(f.s.trace.filter(v=>v==='provider-close').length,1);assert.equal(f.s.trace.filter(v=>v==='channel-close').length,1);assert.equal(f.s.operations.length,0);});
check('provider-control-write-loss-keeps-held-and-never-retries-output',async()=>{const f=fixture({write:()=>Promise.reject(Error('declared local write loss'))}),r=await f.owner.run();assert.equal(r.exitCode,4);assert.equal(r.outputOutcomeUnknown,true);assert.equal(f.s.writes.length,1);assert.equal(f.s.operations.length,0);assert.equal(f.s.trace.filter(v=>v==='channel-close').length,1);});
check('provider-control-operator-loss-keeps-held-and-never-reenters-operation',async()=>{const f=fixture({input:[line('RESUME')],operation:()=>Promise.reject(Error('declared original observation loss'))}),r=await f.owner.run();assert.equal(r.exitCode,4);assert.deepEqual(f.s.operations,['RESUME']);assert.equal(f.s.trace.filter(v=>v==='provider-close').length,1);});
check('provider-control-unknown-provider-close-retains-auxiliary-owner',async()=>{const f=fixture({closeProvider:()=>Promise.resolve(true)}),r=await f.owner.run();assert.equal(r.exitCode,4);assert.equal(f.s.trace.includes('aux-close'),false);assert.equal(f.s.trace.includes('channel-close'),true);assert.equal(f.s.writes.some(v=>v.operation==='CLOSE'),false);});
check('provider-control-unclean-current-provider-view-prevents-auxiliary-close',async()=>{const f=fixture({providerView:s=>F({phase:s.providerClosed?'CLOSED':'OPEN',held:false,released:s.providerClosed,activeOperations:s.providerClosed?1:0})}),r=await f.owner.run();assert.equal(r.exitCode,4);assert.equal(f.s.trace.includes('aux-close'),false);});
check('provider-control-whole-close-budget-does-not-renew-between-owner-legs',async()=>{const f=fixture({closeProvider:s=>{s.ns+=80000000n;return Promise.resolve(undefined);},closeAuxiliary:s=>{s.ns+=80000000n;return Promise.resolve(undefined);}}),r=await f.owner.run();assert.equal(r.exitCode,4);assert.equal(f.s.trace.filter(v=>v==='channel-close').length,1);});
check('provider-control-deadline-expired-during-timer-arm-never-enters-the-operation', async () => {
  const f = fixture({ arm(s) { if (s.tokens.length === 1) s.ns = 1_000_000_000n; } });
  const result = await f.owner.run();
  assert.equal(result.status, 'HELD');
  assert.equal(f.s.trace.includes('start'), false);
  assert.equal(f.s.trace.filter(event => event === 'provider-close').length, 1);
  assert.equal(f.s.trace.filter(event => event === 'channel-close').length, 1);
  assert.deepEqual(f.s.writes, []);
});

check('provider-control-close-does-not-accept-receipts-inside-the-timer-rounding-window', async () => {
  const f = fixture({
    input: [line('CLOSE')],
    closeProvider(s) { s.ns = 99_900_000n; return Promise.resolve(undefined); },
    closeAuxiliary(s) { s.ns = 100_100_000n; return Promise.resolve(undefined); },
  });
  const result = await f.owner.run();
  assert.equal(result.status, 'HELD');
  assert.equal(result.providerClosedObserved, true);
  assert.equal(result.auxiliaryClosedObserved, false);
  assert.equal(result.channelClosedObserved, false);
  assert.equal(f.s.trace.filter(event => event === 'channel-close').length, 1);
  assert.deepEqual(f.s.writes.map(frame => frame.operation), ['START']);
});

check('provider-control-does-not-publish-close-after-arm-crosses-the-original-deadline', async () => {
  const f = fixture({
    input: [line('CLOSE')],
    closeAuxiliary(s) { s.ns = 99_999_999n; return Promise.resolve(undefined); },
    arm(s) { if (s.auxClosed) s.ns = 100_000_000n; },
  });
  assert.equal((await f.owner.run()).status, 'HELD');
  assert.deepEqual(f.s.writes.map(frame => frame.operation), ['START']);
  assert.equal(f.s.trace.filter(event => event === 'channel-close').length, 1);
});

check('provider-control-rejects-regressed-clock-during-close-with-no-closed-frame', async () => {
  const f = fixture({
    input: [line('CLOSE')],
    closeProvider(s) { s.ns = 50_000_000n; return Promise.resolve(undefined); },
    closeAuxiliary(s) { s.ns = 10_000_000n; return Promise.resolve(undefined); },
  });
  const result = await f.owner.run();
  assert.equal(result.status, 'HELD');
  assert.equal(result.auxiliaryClosedObserved, false);
  assert.deepEqual(f.s.writes.map(frame => frame.operation), ['START']);
  assert.equal(f.s.trace.filter(event => event === 'channel-close').length, 1);
});

check('provider-control-close-during-operation-admission-keeps-the-operation-unentered', async () => {
  let stopping;
  const f = fixture({
    input: [line('RESUME')],
    arm(s, owner) {
      if (s.tokens.length === 3) {
        stopping = owner.close();
      }
    },
  });
  await f.owner.run();
  assert.equal(f.owner.close(), stopping);
  assert.equal(f.s.trace.filter(event => event === 'provider-close').length, 1);
  assert.deepEqual(f.s.operations, []);
  assert.deepEqual(f.s.writes.map(frame => frame.operation), ['START']);
});

check('provider-control-late-provider-close-success-or-failure-stays-held', async () => {
  for (const success of [true, false]) {
    let resolve, reject;
    const delayed = new Promise((yes, no) => { resolve = yes; reject = no; });
    const f = fixture({ input: [line('CLOSE')], closeProvider: () => delayed });
    const running = f.owner.run();
    await flush();
    const watchdog = f.s.tokens.findLast(token => !token.cancelled);
    assert.ok(watchdog);
    f.s.ns = 100_000_000n;
    watchdog.callback();
    const result = await running;
    const ticket = f.owner.close();
    await assert.rejects(ticket);
    if (success) resolve(undefined);
    else reject(Error('declared late close failure'));
    await flush();
    assert.equal(result.status, 'HELD');
    assert.equal(result.providerClosedObserved, false);
    assert.equal(result.auxiliaryClosedObserved, false);
    assert.equal(result.channelClosedObserved, false);
    assert.equal(f.owner.inspect().phase, 'HELD');
    assert.equal(f.owner.close(), ticket);
    assert.equal(f.s.trace.filter(event => event === 'provider-close').length, 1);
    assert.equal(f.s.trace.filter(event => event === 'channel-close').length, 1);
    assert.equal(f.s.trace.includes('aux-close'), false);
    assert.deepEqual(f.s.writes.map(frame => frame.operation), ['START']);
  }
});

check('provider-control-cancels-the-original-timer-after-synchronous-timer-refusal', async () => {
  const f = fixture({ arm(s, _owner, token) { if (s.tokens.length === 1) token.callback(); } });
  assert.equal((await f.owner.run()).status, 'HELD');
  assert.equal(f.s.tokens[0].cancelled, true);
  assert.equal(f.s.trace.includes('start'), false);
});

check('provider-control-cancel-failure-cannot-turn-a-completed-callback-into-clean-close',async()=>{const f=fixture({cancel:()=>true}),r=await f.owner.run();assert.equal(r.exitCode,4);assert.equal(f.s.trace.includes('provider-close'),true);assert.equal(f.s.trace.includes('channel-close'),true);});
check('provider-control-timeout-keeps-late-success-held-with-no-new-output',async()=>{let resolve;const pending=new Promise(yes=>resolve=yes),f=fixture({input:[line('RESUME')],operation:()=>pending}),work=f.owner.run();await flush();const live=f.s.tokens.findLast(t=>!t.cancelled);assert.ok(live);live.callback();const result=await work;assert.equal(result.exitCode,4);const writes=f.s.writes.length;resolve(F({status:'SETTLED'}));await flush();assert.equal(f.owner.inspect().held,true);assert.equal(f.s.writes.length,writes);assert.deepEqual(f.s.operations,['RESUME']);});
check('provider-control-explicit-close-is-idempotent-and-has-no-startup-acquisition',async()=>{const f=fixture(),a=f.owner.close(),b=f.owner.close();assert.equal(a,b);await a;assert.equal(f.s.trace.includes('start'),false);assert.equal(f.s.trace.filter(v=>v==='provider-close').length,1);assert.throws(()=>f.owner.run());});

check('provider-cli-refuses-conflicting-store-paths-before-file-entry', () => {
  for (const providerBootstrapVersion of [1, 3]) {
    const selected = profile();
    selected.providerBootstrapVersion = providerBootstrapVersion;
    if (providerBootstrapVersion === 3) {
      selected.funding.pendingObservationMode = 'JOURNAL_ONLY';
      selected.executionSetup = {
        ledgerId: 'provider.execution',
        policy: { policyId: 'provider.policy', policyVersion: 1, maxDurationMs: 1000 },
        capacity: 128,
      };
    }
    const bound = bind(decode(canonicalJson(selected)), official(), material(), NOW, null);
    const service = selected.serviceStore.databasePath;
    const intake = selected.intakeStore.databasePath;
    for (const [owner, conflictingPath] of [
      ['serviceStore', intake + '-pending'],
      ['serviceStore', intake + '-journal'],
      ['intakeStore', service + '-journal'],
      ['intakeStore', service + '-wal'],
      ['intakeStore', service + '-shm'],
    ]) {
      const withPath = input => ({
        ...input, [owner]: { ...input[owner], databasePath: conflictingPath },
      });
      assert.throws(() => decode(canonicalJson(withPath(selected))), /ISSUED_PROVIDER_OPERATOR_BOOTSTRAP/u);
      assert.throws(() => captureOwned(withPath(bound)), /ISSUED_PROVIDER_OWNED_CONFIGURATION/u);
    }
    const nearby = {
      ...bound, serviceStore: { ...bound.serviceStore, databasePath: intake + '.nearby' },
    };
    captureOwned(nearby).release();
  }
});

check('provider-cli-keeps-the-funding-observer-out-of-reserved-store-names', () => {
  const selected = profile();
  const bound = configuration().c;
  const root = selected.intakeStore.allowedRoot;
  const observer = root + '/funding-observer-' + 'a'.repeat(64) + '.sqlite';
  for (const [owner, databasePath, observerRoot] of [
    ['intakeStore', root + '/funding', root],
    ['intakeStore', root + '/funding-observer', root],
    ['intakeStore', observer, root],
    ['serviceStore', observer + '-pending', root],
    ['serviceStore', selected.serviceStore.databasePath, selected.serviceStore.databasePath + '-wal'],
    ['intakeStore', selected.intakeStore.databasePath, selected.intakeStore.databasePath + '-observations'],
  ]) {
    const store = { ...selected[owner], databasePath };
    assert.throws(() => decode(canonicalJson({
      ...selected, [owner]: store, funding: { ...selected.funding, observerRoot },
    })), /ISSUED_PROVIDER_OPERATOR_BOOTSTRAP/u);
    assert.throws(() => captureOwned({
      ...bound, [owner]: { ...bound[owner], databasePath },
      funding: { ...bound.funding, intake: { ...bound.funding.intake, observerRoot } },
    }), /ISSUED_PROVIDER_OWNED_CONFIGURATION/u);
  }
  selected.funding.observerRoot = root;
  selected.intakeStore.databasePath = observer + '.nearby';
  captureOwned(bind(decode(canonicalJson(selected)), official(), material(), NOW, null)).release();
});

check('provider-cli-refuses-journal-and-witness-directories-inside-store-names', () => {
  const selected = profile('WITNESSED');
  for (const directory of [
    selected.intakeStore.databasePath + '-history',
    selected.serviceStore.databasePath + '-shm',
    selected.serviceStore.databasePath,
  ]) {
    for (const role of ['journal', 'witness']) {
      assert.throws(() => decode(canonicalJson({
        ...selected, [role]: { ...selected[role], directory },
      })), /ISSUED_PROVIDER_OPERATOR_BOOTSTRAP/u);
    }
  }
});

check('provider-cli-active-owners-reserve-companions-and-intake-names-in-both-directions', () => {
  const root = '/synthetic/provider/';
  const paths = (service, intake, observerRoot = root + 'observers') => {
    const scope = issuedProviderDatabasePaths(
      { databasePath: root + service }, { databasePath: root + intake }, observerRoot,
    );
    assert.ok(scope);
    return scope;
  };
  const primary = paths('service.sqlite', 'intake.sqlite');
  for (const contender of [
    paths('other.sqlite', 'other-intake.sqlite', root + 'intake.sqlite-observers'),
    paths('observers/funding-observer-' + 'a'.repeat(64) + '.sqlite', 'other-intake.sqlite', root + 'archive'),
    paths('intake.sqlite-pending', 'other-intake.sqlite'),
    paths('other-service.sqlite', 'service.sqlite-wal'),
    paths('other-service.sqlite', 'intake.sqlite-older'),
    paths('service.sqlite', 'intake-elsewhere.sqlite'),
  ]) {
    assert.equal(issuedProviderDatabasePathsOverlap(primary, contender), true);
    assert.equal(issuedProviderDatabasePathsOverlap(contender, primary), true);
  }
  const independent = paths('intake.sqlite.nearby', 'service-elsewhere.sqlite');
  assert.equal(issuedProviderDatabasePathsOverlap(primary, independent), false);
  assert.equal(issuedProviderDatabasePathsOverlap(independent, primary), false);
});

function offerRefusalView(state, overrides = {}) {
  if (state.providerClosed) return F({ phase: 'CLOSED', held: false, released: true, activeOperations: 0 });
  return F({
    phase: 'REFUSED', closed: true, held: false, claimed: false, released: true,
    opening: false, started: false, activeOperations: 0, ...overrides,
  });
}

check('provider-control-clean-recorded-offer-refusal-closes-without-starting-an-operator-session', async () => {
  const f = fixture({
    mode: 'RECORDED',
    start: () => Promise.resolve(F({ status: 'OFFER_MISMATCH' })),
    providerView: state => offerRefusalView(state),
  });
  const result = await f.owner.run();
  assert.equal(result.status, 'INPUT_REFUSED');
  assert.equal(result.exitCode, 1);
  assert.equal(result.commands, 0);
  assert.deepEqual(f.s.writes, []);
  assert.deepEqual(f.s.trace, ['start', 'provider-close', 'aux-close', 'channel-close']);
});

check('provider-control-unverified-offer-refusal-remains-held', async () => {
  for (const [mode, overrides] of [['FRESH', {}], ['RECORDED', { released: false }]]) {
    const f = fixture({
      mode,
      start: () => Promise.resolve(F({ status: 'OFFER_MISMATCH' })),
      providerView: state => offerRefusalView(state, overrides),
    });
    const result = await f.owner.run();
    assert.equal(result.status, 'HELD');
    assert.equal(result.exitCode, 4);
    assert.equal(result.commands, 0);
    assert.deepEqual(f.s.writes, []);
  }
});

export function issuedProviderCliPublicDataProfile(mode='FRESH'){return profile(mode);}
export const issuedProviderCliDataFixture=fixture;

export const issuedProviderCliDataCases=F([...checks]);
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const cases=[];let current=null,reported=false;
 function report(){if(reported)return;reported=true;const failed=cases.filter(c=>c.status==='FAIL').length;console.log(JSON.stringify({qualification:'G1_ISSUED_PROVIDER_CLI_DATA',passed:cases.length-failed,failed,cases,
  actualBootstrapInvocationControlAndReceiptProduct:true,providerChannelTimerAndTLSInputs:'DECLARED_MEMORY_ONLY',nativeExecutions:0,SDK:0,SQLite:0,keys:0,signatures:0,sockets:0,nonceSearches:0,nodeChildren:0,actualPrepare:0,payouts:0,
  nativeCLI:'NOT_ESTABLISHED',nativeJournalIO:'NOT_ESTABLISHED',LinuxAcceptance:'NOT_ESTABLISHED',physicalRelease:'NOT_ESTABLISHED',G1G2:'OPEN'}));if(failed)process.exitCode=1;}
 function unsettled(){if(current!==null){cases.push({id:current,status:'FAIL',error:'UNSETTLED_DECLARED_DATA_PROMISE'});report();}}
 process.once('beforeExit',unsettled);for(const {id,run}of checks){current=id;try{await run();cases.push({id,status:'PASS'});}catch(e){cases.push({id,status:'FAIL',error:String(e?.message??'unknown').slice(0,256)});}current=null;}
 process.off('beforeExit',unsettled);report();
}
