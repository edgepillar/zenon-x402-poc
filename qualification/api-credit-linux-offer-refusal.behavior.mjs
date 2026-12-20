// Actual V7 selection and product bootstrap decoder over declared DATA only.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { canonicalJson } from '../src/canonical.js';
import { decodeApiCreditRecoveryInspectionProfile } from '../src/api-credit-recovery-inspection-profile.js';
import { captureOriginalFundingSpendingFileProfile } from '../src/original-funding-spending-file-profile.js';
import { decodeB64Json, effectiveMinimumMomentumConfirmations } from '../src/x402-wire.js';
import { waitForMomentumInclusion } from '../src/zenon-payment.js';
import { createZenonUserSendObservationInput } from '../src/zenon/transaction-planner.js';
import { OPERATOR_TRUSTED_PUBLIC_TESTNET_PROVENANCE } from '../src/zenon/operator-trusted-testnet-profile.js';
import { buyerTranscriptSelection } from './api-credit-linux-acceptance.behavior.mjs';
import { buildApiCreditLinuxBuyerTranscript, projectLinuxBuyerServiceBytes } from './api-credit-linux-acceptance-contract.mjs';
import { initialJournalState, preflightCapabilityChecks, summarizeLinuxAcceptancePreflight,
  prepareLinuxHandoffRefusal, linuxCleanPurchaseWindowFits, planLinuxCleanGrant, planLinuxCleanRequests,
  planLinuxCleanChannel, prepareLinuxCleanFixtures, prepareLinuxFundingFrames,
  prepareLinuxCleanBundle, prepareLinuxRpcFixture } from './api-credit-linux-acceptance-preflight.mjs';
import { captureLinuxRpcCycle, checkCleanFundingRpcSelection, createApiCreditLinuxRpcFixture, createApiCreditLinuxRpcSession } from './api-credit-linux-rpc-fixture.mjs';
import { readApiCreditOperatorByteFloors, decodeNonDpApiCreditOperatorBootstrap } from '../src/api-credit-operator-bootstrap.js';
import { API_CREDIT_PUBLIC_PROFILE_REFUSAL_STDERR as marker } from '../src/api-credit-operator-result.js';
import { closeApiCreditOperatorDataFixtures } from './api-credit-operator.behavior.mjs';
import { apiCreditProviderStartupPins, apiCreditProviderAcceptancePlan, captureApiCreditProviderAcceptanceSelection } from './api-credit-linux-provider-contract.mjs';
import { measureIssuedProviderControlReplies } from '../src/issued-provider-operator-control.js';
import { createApiCreditLinuxProviderDataFixture } from './api-credit-linux-provider.fixture.mjs';
import { captureApiCreditOfferRefusalAcceptanceSelection as capture,apiCreditOfferRefusalAcceptancePlan as plan,
 apiCreditOfferRefusalNegativeSelection as negative } from './api-credit-linux-offer-refusal-contract.mjs';

const F=Object.freeze,checks=[];let saved=null;
function check(id,fn){checks.push(F({id,fn}));}
function loopbackBuyer(input) {
  const run = JSON.parse(input.runProfile);
  run.operatorBootstrapVersion=3;run.productProfileVersion=3;run.loopbackRead={profile:'LOOPBACK_QUALIFICATION_V1',port:4444};
  const endpoint=path=>({route:{hostname:'localhost',ipv4Address:'127.0.0.1',path},timeoutMs:200,closeGraceMs:100});
  run.configuration.fundingOptions.readSessionOptions={endpoints:[endpoint('/rpc/first'),endpoint('/rpc/second')],accountEndpoint:endpoint('/rpc/account')};
  return run;
}
async function fixture(){
 if(saved===null){
  const input=(await createApiCreditLinuxProviderDataFixture()).input,run=loopbackBuyer(input),request=JSON.parse(JSON.parse(input.commands.split('\n')[4]).input.originalRequestJson);
  saved={...input,runProfile:canonicalJson(run),negativeProfile:canonicalJson({negativeAcceptanceVersion:1,foreignGrantId:'acceptance.foreign',changedRequestId:'acceptance.tampered',changedMaxCostUnits:request.maxCostUnits+1}),
   offerRefusalProfile:canonicalJson({offerRefusalVersion:1,offerVersion:JSON.parse(run.purchaseExpectationJson).offer.offerVersion+1})};
 }
 return {...saved};
}
function edit(input,name,fn){const value=JSON.parse(input[name]);fn(value);input[name]=canonicalJson(value);}
check('linux-preflight-separates-selection-and-observer-refusals-before-verification', async () => {
  const input = { ...await fixture(), observerPreparation: 'invalid.example' };
  for (const handoff of [false, true]) {
    const steps = [];
    const inspect = data => summarizeLinuxAcceptancePreflight(data, '/synthetic', 15000, handoff, step => steps.push(step));
    await assert.rejects(inspect({ ...input, commands: '' }));
    assert.deepEqual(steps, ['SELECTION']);
    steps.length = 0;
    await assert.rejects(inspect(input));
    assert.deepEqual(steps, handoff ? ['SELECTION', 'HANDOFF', 'OBSERVER'] : ['SELECTION', 'OBSERVER']);
  }
});
check('linux-preflight-serializes-only-the-expected-empty-journal-for-the-owner', async () => {
  const { providerJournalProfile } = await fixture();
  const profile = JSON.parse(providerJournalProfile);
  const initial = initialJournalState(providerJournalProfile);
  assert.equal(Buffer.byteLength(initial), 141);
  assert.equal(createHash('sha256').update(initial).digest('hex'),
    '057dafbf75e4e1ddca1c8c35296fdee1562f738634ef508471967dddade428c0');
  assert.equal(JSON.parse(initial).revision, 0);
  assert.deepEqual(JSON.parse(initial).records, {});
  profile.journal.maxFileBytes = 1024;
  assert.equal(initialJournalState(canonicalJson(profile)), initial);
  profile.journal.maxFileBytes--;
  assert.throws(() => initialJournalState(canonicalJson(profile)));
  assert.throws(() => initialJournalState(providerJournalProfile + '\n'));
});
check('linux-preflight-numbers-the-query-and-100-service-proof-inputs-in-submission-order', () => {
  const query = { id: 'private.query' };
  const rows = Array.from({ length: 100 }, (_, index) => ({ id: 'private.' + (100 - index) }));
  const checks = [...preflightCapabilityChecks(query, rows)];
  assert.equal(checks.length, 101);
  assert.equal(checks[0][0], 'QUERY_PROOF');
  assert.equal(checks[0][1], query);
  for (let i = 1; i <= 100; i++) {
    assert.equal(checks[i][0], 'SERVICE_PROOF_' + String(1000 + i).slice(1));
    assert.equal(checks[i][1], rows[i - 1]);
  }
  for (const invalid of [rows.slice(1), [...rows, rows[0]]]) {
    assert.throws(() => preflightCapabilityChecks(query, invalid).next(), /SERVICE_COUNT/);
  }
});
check('linux-offer-refusal-retains-the-whole-v6-and-existing-original-transcript',async()=>{
 const input=await fixture(),t=capture(input);assert.equal(t.summary.version,7);assert.equal(negative(t).summary.version,6);assert.equal(t.summary.negativeSelectionDigest,negative(t).summary.selectionDigest);
 const spending=captureOriginalFundingSpendingFileProfile(JSON.parse(input.runProfile).spendingFile);
 assert.equal(t.summary.spendingRequiredFreeBytes,spending.requiredFreeBytes);
 assert.equal(t.summary.commandFrames,106);assert.equal(t.summary.distinctRequests,100);assert.equal(t.summary.exactReplays,1);assert.equal(t.summary.negativeServiceRequests,3);assert.equal(Object.keys(t.summary.inputPins).length,12);
});
check('linux-offer-refusal-changes-only-the-preselected-public-purchase-offer-version',async()=>{
 const input=await fixture(),p=plan(capture(input)),old=JSON.parse(input.runProfile),changed=JSON.parse(p.profile),a=JSON.parse(old.purchaseExpectationJson),b=JSON.parse(changed.purchaseExpectationJson);
 assert.equal(b.offer.offerVersion,JSON.parse(input.offerRefusalProfile).offerVersion);b.offer.offerVersion=a.offer.offerVersion;assert.deepEqual(a,b);
 changed.purchaseExpectationJson=old.purchaseExpectationJson;assert.deepEqual(changed,old);
});
check('linux-offer-refusal-uses-the-real-decoder-with-a-valid-positive-control',async()=>{
 const input=await fixture(),valid=decodeNonDpApiCreditOperatorBootstrap(input.runProfile);valid.release();assert.throws(()=>decodeNonDpApiCreditOperatorBootstrap(plan(capture(input)).profile));
});
function selectedFloors(run) {
 const p = decodeNonDpApiCreditOperatorBootstrap(canonicalJson({ ...run, limits: {} }));
 try { return readApiCreditOperatorByteFloors(p); }
 finally { p.release(); }
}
check('linux-issued-buyer-refuses-short-service-channel-before-credentials', async () => {
 const run = JSON.parse((await fixture()).runProfile);
 const floor = selectedFloors(run).command;
 assert.throws(() => projectLinuxBuyerServiceBytes(run, []), /API_CREDIT_LINUX_ACCEPTANCE_PREFLIGHT/);
 const limits = { maxCommands: 106, maxLineBytes: floor.minimumLineBytes,
  maxInputBytes: floor.minimumInputBytes, maxOutputBytes: floor.minimumOutputBytes };
 const decode = overrides => decodeNonDpApiCreditOperatorBootstrap(canonicalJson({
  ...run, limits: { ...limits, ...overrides },
 }));
 const exact = decode({});
 try {
  assert.equal(exact.operatorBootstrapVersion, 3);
  assert.deepEqual(exact.limits, { ...limits, closeWaitMs: 250 });
 } finally { exact.release(); }
 for (const field of ['maxLineBytes', 'maxInputBytes', 'maxOutputBytes']) {
  assert.throws(() => decode({ [field]: limits[field] - 1 }), /API_CREDIT_OPERATOR_BOOTSTRAP/);
 }
});
check('linux-offer-refusal-requires-the-specific-clean-precredential-cli-marker-and-exit',async()=>{
 const p=plan(capture(await fixture()));assert.equal(p.expectedExitCode,1);assert.equal(p.expectedStderr,marker);assert.equal(p.credentialBytesProvided,0);assert.equal(p.commandFrames,0);assert.equal(p.expectedReplyFrames,0);assert.equal(p.credentialEOFIsNotAProfileRefusal,true);
});
check('linux-offer-refusal-keeps-provider-and-credential-ports-unentered-in-its-plan',async()=>{
 const t=capture(await fixture());assert.equal(t.summary.offerRefusalProcesses,1);assert.equal(t.summary.offerRefusalBeforeProviderOrCredential,true);assert.equal(t.summary.offerRefusalCredentialBytes,0);assert.equal(t.summary.offerRefusalCommands,0);assert.equal(Object.isFrozen(plan(t)),true);
});
check('linux-offer-refusal-profile-is-explicit-canonical-closed-and-versioned',async()=>{
 for(const change of [p=>p.offerRefusalVersion=2,p=>p.factory='unselected',p=>delete p.offerVersion]){const input=await fixture();edit(input,'offerRefusalProfile',change);assert.throws(()=>capture(input));}
 const input=await fixture();input.offerRefusalProfile+=' ';assert.throws(()=>capture(input));
});
check('linux-offer-refusal-version-must-be-a-different-positive-safe-integer',async()=>{
 const input=await fixture(),version=JSON.parse(JSON.parse(input.runProfile).purchaseExpectationJson).offer.offerVersion;
 for(const value of [version,0,-1,1.5,'2',null]){const v={...input};edit(v,'offerRefusalProfile',p=>p.offerVersion=value);assert.throws(()=>capture(v));}
});
check('linux-offer-refusal-does-not-adopt-or-repair-an-invalid-positive-purchase',async()=>{
 const input=await fixture();edit(input,'runProfile',r=>{const p=JSON.parse(r.purchaseExpectationJson);p.terms.totalUnits++;r.purchaseExpectationJson=canonicalJson(p);});assert.throws(()=>capture(input));
});
check('linux-offer-refusal-retains-the-same-signer-ledger-and-provider-selection-digests',async()=>{
 const t=capture(await fixture()),n=negative(t);
 for(const key of ['ledgerSelectionDigest','signerSelectionDigest','budgetSelectionDigest','providerSelectionDigest',
   'expectedGrantQueryRecordSha256','expectedSignerHistoryDigest']){
  assert.match(t.summary[key],/^[a-f0-9]{64}$/u);
  assert.equal(t.summary[key],n.summary[key]);
 }
 assert.deepEqual(t.summary.providerReplyPins,n.summary.providerReplyPins);
});
check('linux-offer-refusal-does-not-learn-an-expectation-from-child-output',async()=>{
 const input=await fixture(),rows=input.runReplies.trimEnd().split('\n').map(JSON.parse);rows[2].result.transactionHash='f'.repeat(64);input.runReplies=rows.map(r=>canonicalJson(r)+'\n').join('');assert.throws(()=>capture(input));
});
check('linux-offer-refusal-binds-preselected-mutation-and-preserves-the-original-inputs',async()=>{
 const a=await fixture(),original={...a},t=capture(a),oldPlan=plan(t);edit(a,'offerRefusalProfile',p=>p.offerVersion++);const changed=capture(a);
 assert.notEqual(changed.summary.selectionDigest,t.summary.selectionDigest);assert.notEqual(plan(changed).profilePin.sha256,oldPlan.profilePin.sha256);assert.equal(plan(t),oldPlan);
 for(const key of Object.keys(original).filter(k=>k!=='offerRefusalProfile'))assert.equal(a[key],original[key]);
});
check('linux-offer-refusal-summary-exposes-pins-and-no-private-profile-or-proof-bytes',async()=>{
 const input=await fixture(),t=capture(input),text=JSON.stringify(t.summary);assert.ok(Buffer.byteLength(text)<8192);assert.equal(text.includes(plan(t).profile),false);assert.equal(text.includes('/synthetic/'),false);assert.equal(text.includes('ServiceCredit '),false);
});
check('linux-offer-refusal-token-copies-proxies-and-extra-arguments-do-not-select-a-plan',async()=>{
 const t=capture(await fixture());assert.throws(()=>plan(F({...t})));assert.throws(()=>negative(F({...t})));assert.throws(()=>plan(new Proxy(t,{})));assert.throws(()=>plan(t,{}));
});
check('linux-offer-refusal-selection-refuses-accessors-and-proxies-without-hooks',async()=>{
 const input=await fixture();let calls=0;Object.defineProperty(input,'offerRefusalProfile',{enumerable:true,get(){calls++;return '{}';}});assert.throws(()=>capture(input));assert.throws(()=>capture(new Proxy({},{ownKeys(){calls++;return [];}})));assert.equal(calls,0);
});
check('linux-offer-refusal-keeps-native-payment-concurrency-and-product-gates-open',async()=>{
 const t=capture(await fixture());assert.equal(t.summary.publicOfferRefusalAcceptance,'NOT_EXECUTED');assert.equal(t.summary.differentPaymentIdentityAcceptance,'NOT_ESTABLISHED');assert.equal(t.summary.authority,'NONE');assert.equal(t.summary.G1Acceptance,'NOT_ESTABLISHED');assert.equal(t.summary.G2Acceptance,'NOT_ESTABLISHED');
});
check('linux-handoff-selection-binds-four-frames-and-the-same-stopped-provider', async () => {
 const input = await fixture(), original = { ...input };
 const { handoffRefusal: plan, handoffRefusalSha256 } = prepareLinuxHandoffRefusal(input);
 const { negativeProfile, offerRefusalProfile, ...providerInput } = input;
 const provider = captureApiCreditProviderAcceptanceSelection(providerInput);
 const reference = capture(input).summary;
 const commands = input.commands.split('\n', 4);
 const replies = input.runReplies.split('\n', 4);
 const fourth = JSON.parse(commands[3]);
 const binding = fourth.input.originalPayment.expectedPins.binding;
 binding.paymentHash = (binding.paymentHash.startsWith('0') ? '1' : '0') + binding.paymentHash.substring(1);
 commands[3] = canonicalJson(fourth);
 replies[3] = canonicalJson({ version: 1, id: fourth.id, operation: 'handoff', outcome: 'INPUT_REFUSED',
  result: { reason: 'PAYMENT_HASH_MISMATCH', authority: 'NONE', serviceDelivery: 'NOT_ESTABLISHED' } });
 const digest = text => createHash('sha256').update(text).digest('hex');
 const pin = text => ({ bytes: Buffer.byteLength(text), sha256: digest(text) });
 assert.deepEqual(plan, {
  version: 1, referenceSelectionDigest: reference.selectionDigest, providerSelectionDigest: provider.summary.selectionDigest,
  buyerPins: { runProfile: pin(input.runProfile), commands: pin(commands.join('\n') + '\n'), runReplies: pin(replies.join('\n') + '\n') },
  startupPins: apiCreditProviderStartupPins(provider), commandFrames: 4, replyFrames: 4, providerActivationCommands: 0,
  authority: 'NONE', differentPaymentIdentityAcceptance: 'NOT_ESTABLISHED',
 });
 assert.equal(handoffRefusalSha256, digest(canonicalJson(plan)));
 assert.equal(plan.providerSelectionDigest, reference.providerSelectionDigest);
 assert.deepEqual(input, original);
 assert.equal(reference.providerActivationCommands, 1);
 assert.equal(reference.commandFrames, 106);
 assert.ok(Buffer.byteLength(JSON.stringify({ ...reference, handoffRefusal: plan, handoffRefusalSha256 })) <= 7168);
});

check('linux-handoff-selection-requires-the-complete-unchanged-reference-before-slicing', async () => {
 const input = await fixture();
 const selected = prepareLinuxHandoffRefusal(input);
 const changed = { ...input };
 edit(changed, 'offerRefusalProfile', row => row.offerVersion++);
 const other = prepareLinuxHandoffRefusal(changed);
 assert.deepEqual(selected.handoffRefusal.buyerPins, other.handoffRefusal.buyerPins);
 assert.notEqual(selected.handoffRefusalSha256, other.handoffRefusalSha256);
 const providerChange = { ...input };
 edit(providerChange, 'providerProfile', ({ transport: { limits } }) => {
  limits.maxHeaderBytes = limits.maxHeaderBytes === 16384 ? 16383 : 16384;
 });
 const differentProvider = prepareLinuxHandoffRefusal(providerChange);
 assert.deepEqual(differentProvider.handoffRefusal.buyerPins, selected.handoffRefusal.buyerPins);
 assert.deepEqual(differentProvider.handoffRefusal.startupPins, selected.handoffRefusal.startupPins);
 assert.notEqual(differentProvider.handoffRefusal.providerSelectionDigest, selected.handoffRefusal.providerSelectionDigest);
 assert.notEqual(differentProvider.handoffRefusalSha256, selected.handoffRefusalSha256);
 const rows = input.commands.trimEnd().split('\n');
 rows[103] = rows[4];
 for (const bad of [
  { ...input, commands: rows.join('\n') + '\n' },
  { ...input, runReplies: input.runReplies.split('\n', 4).join('\n') + '\n' },
  { ...input, providerActivation: '' },
  { ...input, startupPins: selected.handoffRefusal.startupPins },
  { ...input, handoffRefusal: selected.handoffRefusal },
 ]) assert.throws(() => prepareLinuxHandoffRefusal(bad));
 assert.throws(() => prepareLinuxHandoffRefusal(input, selected));
});

function buyerReadTranscript(input, cycles) {
 const read = JSON.parse(input.commands.split('\n', 1)[0]).input.plannerContext.readInput;

 const { quoteRequest, expectedChainProfile } = createZenonUserSendObservationInput({
  observationIntentVersion: 1, phase: read.phase, paymentRequired: read.paymentRequired, accepted: read.accepted,
  payerAddress: read.payerAddress, compiledSporkIds: read.compiledSporkIds,
 });
 const chainIdentifier = Number(expectedChainProfile.chainIdentifier), zero = '0'.repeat(64);
 const momentum = {
  version: 1, chainIdentifier, hash: '33'.repeat(32), previousHash: '34'.repeat(32),
  height: 100, timestamp: 1000, data: '', content: [], changesHash: zero,
  publicKey: Buffer.alloc(32).toString('base64'), signature: Buffer.alloc(64).toString('base64'),
  nextFusionPrice: 0, nextWorkPrice: 0, producer: read.payerAddress,
 };
 const sporks = [{ id: read.compiledSporkIds.libp2pId, name: 'libp2p', description: '', activated: true, enforcementHeight: 1 },
  { id: read.compiledSporkIds.dynamicPlasmaId, name: 'Dynamic Plasma', description: '', activated: false, enforcementHeight: 0 }];
 const account = {
  version: 1, chainIdentifier, blockType: 2, hash: '66'.repeat(32), previousHash: zero, height: 6,
  momentumAcknowledged: { height: 99, hash: '32'.repeat(32) }, address: read.payerAddress, toAddress: read.accepted.payTo,
  amount: '5', tokenStandard: read.accepted.asset, fromBlockHash: zero, descendantBlocks: [], data: '',
  fusedPlasma: 21000, difficulty: 0, nonce: '0'.repeat(16), basePlasma: 21000, usedPlasma: 21000,
  changesHash: zero, publicKey: '', signature: '', token: null, confirmationDetail: null, pairedAccountBlock: null,
 };
 const buyerEndpointCycle = [
  { method: 'ledger.getFrontierMomentum', params: [], result: momentum },
  { method: 'ledger.getMomentumsByHeight', params: [2, 1],
   result: { count: 100, list: [{ ...momentum, height: 2, hash: '22'.repeat(32), previousHash: expectedChainProfile.genesisMomentumHash }] } },
  { method: 'embedded.spork.getAll', params: [0, 128], result: { count: sporks.length, list: sporks } },
  { method: 'embedded.plasma.getRequiredPoWForAccountBlock', params: [quoteRequest],
   result: { availablePlasma: 30000, basePlasma: 21000, requiredDifficulty: 0 } },
  { method: 'ledger.getFrontierMomentum', params: [], result: momentum },
 ];
 const frontier = { method: 'ledger.getFrontierAccountBlock', params: [read.payerAddress], result: account };
 const buyerAccountCycle = [frontier, { method: 'ledger.getAccountInfoByAddress', params: [read.payerAddress],
  result: { address: read.payerAddress, accountHeight: 6,
   balanceInfoMap: { [read.accepted.asset]: { balance: '50000', token: { tokenStandard: read.accepted.asset } } } } }, frontier];
 const commit = JSON.parse(input.commands.split('\n', 2)[1]).input;
 const { originalPayment } = JSON.parse(commit.originalGrantQueryProfile);
 const { originalBytes } = JSON.parse(originalPayment.serializedCheckpoint);
 const payload = decodeB64Json(originalBytes.paymentPayload, { maxEncodedBytes: 5464, maxDecodedBytes: 4096 });
 const block = payload.payload.transaction;
 const ready = [
  { method: 'stats.networkInfo', params: [], result: { numPeers: 1,
   self: { ip: '127.0.0.1', publicKey: 'declared.self' }, peers: [{ ip: '127.0.0.1', publicKey: 'declared.peer' }] } },
  { method: 'stats.syncInfo', params: [], result: { state: 2, currentHeight: 100, targetHeight: 100 } },
  { method: 'ledger.getFrontierMomentum', params: [], result: momentum },
  { method: 'ledger.getMomentumsByHeight', params: [2, 1], result: { count: 100, list: [{
   ...buyerEndpointCycle[1].result.list[0], hash: OPERATOR_TRUSTED_PUBLIC_TESTNET_PROVENANCE.observationHash,
  }] } },
 ];
 const providerFrontier = [frontier, ...Array.from({ length: 2 }, () => ({
  method: 'ledger.getUnconfirmedBlocksByAddress', params: [block.address, 0, 50], result: { count: 0, list: [], more: false },
 }))];
 const balance = {
  address: block.address, accountHeight: block.height - 1,
  balanceInfoMap: { [block.tokenStandard]: {
   balance: '50000',
   token: {
    tokenStandard: block.tokenStandard, name: 'Synthetic', symbol: 'DATA', domain: '',
    owner: block.toAddress, totalSupply: '100000', maxSupply: '100000', decimals: 8,
    isBurnable: false, isMintable: false, isUtility: false,
   },
  } },
 };
 const missing = { method: 'ledger.getAccountBlockByHash', params: [block.hash], result: null };
 const selected = { version: 1, buyerPort: 4444, providerPort: 35997, originalTransactionHash: block.hash,
  transcript: { '/': [
   ...ready, ...providerFrontier, ...structuredClone(ready),
   missing, { method: 'ledger.getAccountInfoByAddress', params: [block.address], result: balance }, structuredClone(missing),
   ...structuredClone(providerFrontier),
   { method: 'ledger.subscribe', params: ['accountBlocksByAddress', block.address], error: 'METHOD_UNAVAILABLE' },
   { method: 'ledger.publishRawTransaction', params: [block], result: null },
   { method: 'ledger.getAccountBlockByHash', params: [block.hash], result: { ...block,
    basePlasma: block.fusedPlasma, descendantBlocks: [], confirmationDetail: {
     numConfirmations: effectiveMinimumMomentumConfirmations(payload.accepted),
     momentumHeight: 104, momentumHash: '38'.repeat(32), momentumTimestamp: 1200 } } },
  ] } };
 selected.transcript['/rpc/first'] = Array.from({ length: cycles }).flatMap(() => structuredClone(buyerEndpointCycle));
 selected.transcript['/rpc/second'] = structuredClone(selected.transcript['/rpc/first']);
 selected.transcript['/rpc/account'] = Array.from({ length: cycles }).flatMap(() => structuredClone(buyerAccountCycle));
 return selected;
}

async function rpcSelectionFixture() {
 const input = await fixture();
 const selected = buyerReadTranscript(input, 5);
 const provider = JSON.parse(input.providerProfile);
 const buyer = JSON.parse(input.runProfile);
 const commands = input.commands.trimEnd().split('\n').map(JSON.parse);
 const { momentumHeight, momentumHash } = selected.transcript['/'].at(-1).result.confirmationDetail;
 const inclusion = { transactionHash: selected.originalTransactionHash, momentumHeight, momentumHash };
 return { selected, provider, buyer, commands, inclusion };
}

// The compact selection uses one cycle. Keep the full expected transcript
// from the original five-cycle builder as an independent comparison.
export async function rpcPreparationFixture() {
 const data = await rpcSelectionFixture();
 const { buyer, provider, commands, inclusion } = data;
 const fundingCommands = commands.slice(0, 4).map(command => canonicalJson(command) + '\n').join('');
 const compact = { runProfile: canonicalJson(buyer), providerProfile: canonicalJson(provider), fundingCommands,
  inclusion: canonicalJson(inclusion), rpcCycle: canonicalJson(buyerReadTranscript({ commands: fundingCommands }, 1)) };
 return { ...data, compact };
}

// Take only the declared replies from the independent DATA example.
// Neither its method arguments nor its routing table reach the generator.
export function rpcObservationsExample(rpcCycle) {
 const { originalTransactionHash, transcript } = JSON.parse(rpcCycle);
 const first = transcript['/rpc/first'], account = transcript['/rpc/account'], provider = transcript['/'];
 const get = (rows, method) => rows.find(row => row.method === method).result;
 const polls = provider.slice(provider.findIndex(row => row.method === 'ledger.publishRawTransaction') + 1);
 return canonicalJson({
  version: 2, originalTransactionHash,
  frontierMomentum: get(first, 'ledger.getFrontierMomentum'),
  frontierAccountBlock: get(account, 'ledger.getFrontierAccountBlock'),
  buyer: {
   heightTwo: get(first, 'ledger.getMomentumsByHeight'), sporks: get(first, 'embedded.spork.getAll'),
   plasma: get(first, 'embedded.plasma.getRequiredPoWForAccountBlock'), accountInfo: get(account, 'ledger.getAccountInfoByAddress'),
  },
  provider: {
   networkInfo: get(provider, 'stats.networkInfo'), syncInfo: get(provider, 'stats.syncInfo'),
   heightTwo: get(provider, 'ledger.getMomentumsByHeight'), accountInfo: get(provider, 'ledger.getAccountInfoByAddress'),
   unconfirmed: get(provider, 'ledger.getUnconfirmedBlocksByAddress'), polls: polls.map(row => row.result),
  },
 });
}

check('linux-rpc-observations-reproduce-all-four-routes-and-their-pins', async () => {
 const { selected, compact } = await rpcPreparationFixture();
 const rpcCycle = rpcObservationsExample(compact.rpcCycle);
 const prepared = await prepareLinuxRpcFixture({ ...compact, rpcCycle });
 assert.equal(prepared.rpcFixture, canonicalJson(selected));
 assert.deepEqual(prepared, await prepareLinuxRpcFixture(compact));
 assert.ok(Buffer.byteLength(rpcCycle) < Buffer.byteLength(compact.rpcCycle));
 // The runtime parser must continue to accept only complete v1 transcripts.
 const hash = createHash('sha256').update(rpcCycle).digest('hex');
 assert.throws(() => createApiCreditLinuxRpcFixture(rpcCycle, hash), /API_CREDIT_LINUX_RPC_FIXTURE_REFUSED/u);
 const moved = { ...compact, rpcCycle };
 edit(moved, 'runProfile', b => { b.loopbackRead.port = 4571; });
 edit(moved, 'providerProfile', p => { p.chain.rpcUrl = 'ws://127.0.0.1:4572/'; });
 const revised = await prepareLinuxRpcFixture(moved);
 assert.equal(revised.rpcFixture, canonicalJson({ ...selected, buyerPort: 4571, providerPort: 4572 }));
 assert.notDeepEqual(revised.fixturePins, prepared.fixturePins);
});

function plannedRpcExample(compact, beforeConfirmation = []) {
 const cycle = JSON.parse(rpcObservationsExample(compact.rpcCycle));
 const { basePlasma, confirmationDetail } = cycle.provider.polls.at(-1);
 delete cycle.provider.polls;
 cycle.version = 3;
 cycle.provider.pollPlan = { beforeConfirmation, basePlasma, confirmationDetail };
 return { ...compact, rpcCycle: canonicalJson(cycle) };
}

check('linux-rpc-planned-polls-reproduce-the-original-lookup-without-copying-the-block', async () => {
 const { compact, selected } = await rpcPreparationFixture();
 const input = plannedRpcExample(compact);
 const result = await prepareLinuxRpcFixture(input);
 assert.deepEqual(result, await prepareLinuxRpcFixture(compact));
 assert.equal(result.rpcFixture, canonicalJson(selected));
 assert.ok(Buffer.byteLength(input.rpcCycle) < Buffer.byteLength(rpcObservationsExample(compact.rpcCycle)));
 const hash = createHash('sha256').update(input.rpcCycle).digest('hex');
 assert.throws(() => createApiCreditLinuxRpcFixture(input.rpcCycle, hash), /API_CREDIT_LINUX_RPC_FIXTURE_REFUSED/u);
});

check('linux-rpc-planned-polls-preserve-order-and-count-the-last-confirmation-in-the-route-limit', async () => {
 const data = await rpcPreparationFixture();
 const { compact, selected } = data;
 const rows = selected.transcript['/'];
 const last = rows.pop();
 const before = ['MISSING', 'PENDING', 'MISSING', ...Array(124 - rows.length).fill('PENDING')];
 const pending = { ...last.result, confirmationDetail: null };
 for (const state of before) rows.push({ ...last, result: state === 'MISSING' ? null : pending });
 rows.push(last);
 const capture = states => captureLinuxRpcCycle({ ...data, rpcCycle: plannedRpcExample(compact, states).rpcCycle });
 assert.equal(rows.length, 128);
 assert.deepEqual(capture(before).cycle.transcript['/'], rows);
 assert.throws(() => capture([...before, 'MISSING']));
 await assert.rejects(prepareLinuxRpcFixture(plannedRpcExample(compact, before)), /FIXTURE_PROVIDER_POLL_BUDGET/);
});

check('linux-rpc-planned-polls-refuse-mixed-results-and-inconsistent-confirmation', async () => {
 const { compact } = await rpcPreparationFixture();
 for (const change of [
  cycle => { cycle.version = 2; },
  cycle => { cycle.originalTransactionHash = 'ab'.repeat(32); },
  cycle => { cycle.provider.polls = []; },
  cycle => { cycle.provider.pollPlan.transaction = {}; },
  cycle => { cycle.provider.pollPlan.basePlasma = -1; },
  cycle => { cycle.provider.pollPlan.beforeConfirmation = 'PENDING'; },
  cycle => { cycle.provider.pollPlan.beforeConfirmation = ['CONFIRMED']; },
  cycle => { cycle.provider.pollPlan.beforeConfirmation = [null]; },
  cycle => { cycle.provider.pollPlan.confirmationDetail.momentumHeight++; },
  cycle => { cycle.provider.pollPlan.confirmationDetail.momentumHash = 'ab'.repeat(32); },
  cycle => { cycle.provider.pollPlan.confirmationDetail.numConfirmations = 0; },
  cycle => { cycle.provider.pollPlan.confirmationDetail.extra = true; },
 ]) {
  const input = plannedRpcExample(compact);
  edit(input, 'rpcCycle', change);
  await assert.rejects(prepareLinuxRpcFixture(input));
 }
});

check('linux-rpc-observations-preserve-pending-polls-up-to-the-route-limit', async () => {
 const data = await rpcPreparationFixture();
 const { compact, selected } = data;
 const input = { ...compact, rpcCycle: rpcObservationsExample(compact.rpcCycle) };
 const rows = selected.transcript['/'];
 const included = rows.pop();
 const pending = { ...included.result, confirmationDetail: null };
 const replies = [...Array(126 - rows.length).fill(null), pending, included.result];
 rows.push(...replies.map(result => ({ ...included, result })));
 edit(input, 'rpcCycle', plan => { plan.provider.polls = replies; });
 const capture = () => captureLinuxRpcCycle({ ...data, rpcCycle: input.rpcCycle });
 assert.equal(rows.length, 128);
 assert.deepEqual(capture().cycle.transcript['/'], rows);
 await assert.rejects(prepareLinuxRpcFixture(input), /FIXTURE_PROVIDER_POLL_BUDGET/);
 edit(input, 'rpcCycle', plan => { plan.provider.polls.unshift(null); });
 assert.throws(capture);
});

check('linux-rpc-observations-require-matching-frontiers-balances-and-inclusion', async () => {
 const { compact } = await rpcPreparationFixture();
 for (const change of [
  r => { r.originalTransactionHash = '1'.repeat(64); },
  r => { r.frontierAccountBlock.height++; },
  r => { r.frontierMomentum.hash = '4'.repeat(64); },
  r => { r.buyer.heightTwo.list[0].previousHash = '5'.repeat(64); },
  r => { r.buyer.plasma.requiredDifficulty = 1; },
  r => { r.provider.heightTwo.list[0].hash = '6'.repeat(64); },
  r => { r.provider.syncInfo.state = 1; },
  r => { r.provider.unconfirmed.more = true; },
  r => { Object.values(r.provider.accountInfo.balanceInfoMap)[0].balance = '0'; },
  r => { r.provider.polls[0].amount = '0'; },
  r => { r.provider.polls[0].confirmationDetail.momentumHeight++; },
  r => { r.provider.polls.push(null); },
  r => { r.provider.polls = [null]; },
  r => { r.provider.polls = []; },
 ]) {
  const input = { ...compact, rpcCycle: rpcObservationsExample(compact.rpcCycle) };
  edit(input, 'rpcCycle', change);
  await assert.rejects(prepareLinuxRpcFixture(input), change.toString());
 }
});

check('linux-rpc-observations-reject-mixed-inputs-and-oversized-expansion', async () => {
 const { compact } = await rpcPreparationFixture();
 const rpcCycle = rpcObservationsExample(compact.rpcCycle);
 for (const change of [
  r => { r.version = 1; },
  r => { r.buyerPort = 4444; },
  r => { r.transcript = {}; },
  r => { r.provider.token = {}; },
  r => { r.buyer.quoteRequest = {}; },
  r => { delete r.provider.heightTwo; },
 ]) {
  const input = { ...compact, rpcCycle };
  edit(input, 'rpcCycle', change);
  await assert.rejects(prepareLinuxRpcFixture(input));
 }
 await assert.rejects(prepareLinuxRpcFixture({ ...compact, rpcCycle: rpcCycle + '\n' }));
 const limit = { ...compact, rpcCycle };
 edit(limit, 'rpcCycle', r => { r.provider.polls[0].padding = ''; });
 const room = 1024 * 1024 - Buffer.byteLength(limit.rpcCycle);
 edit(limit, 'rpcCycle', r => { r.provider.polls[0].padding = 'x'.repeat(room); });
 assert.equal(Buffer.byteLength(limit.rpcCycle), 1024 * 1024);
 assert.equal((await prepareLinuxRpcFixture(limit)).expectedRpcCalls['/'], 20);
 edit(limit, 'rpcCycle', r => { r.provider.polls[0].padding += 'x'; });
 await assert.rejects(prepareLinuxRpcFixture(limit), /API_CREDIT_LINUX_RPC_FIXTURE_REFUSED/u);
 const expanded = { ...compact, rpcCycle };
 edit(expanded, 'rpcCycle', r => { r.frontierMomentum.data = 'x'.repeat(210000); });
 await assert.rejects(prepareLinuxRpcFixture(expanded), /RPC_CYCLE/u);
});

// Independent expectation from the declared observer fixture at height 104.
// Keep the invalid DATA signature bytes unchanged. No proof is generated.
const CLEAN_GRANT = 'grant_49c00713996b80a09b0a9f427eb98cf3e877d6449c531d1bc84e88a5d7296d70';

export async function cleanFixtureInputs(compact) {
 const full = await fixture();
 const { commands, runReplies, ...profiles } = full;
 const buyer = buyerTranscriptSelection(full);
 assert.ok(commands.startsWith(compact.fundingCommands));
 assert.ok(runReplies.startsWith(buyer.fundingReplies));
 assert.equal(buyer.runProfile, compact.runProfile);
 const selection = { ...profiles, ...buyer, inclusion: compact.inclusion, rpcCycle: compact.rpcCycle };
 const frames = buyer.fundingCommands.trimEnd().split('\n').map(JSON.parse);
 frames[3].input.selectedGrantId = CLEAN_GRANT;
 selection.fundingCommands = frames.map(frame => canonicalJson(frame) + '\n').join('');
 const originals = exampleOriginals(buyer.serviceOriginals, CLEAN_GRANT);
 selection.serviceOriginals = canonicalJson(originals);
 edit(selection, 'recoveryProfile', recovery => {
  recovery.selection = frames[3].input;
  recovery.payerOptions.selectedGrantId = CLEAN_GRANT;
  recovery.requestKey.grantId = CLEAN_GRANT;
  recovery.authorizationHeader = originals[0].authorizationHeader;
 });
 selection.recoveryReply = canonicalJson({ ...JSON.parse(buyer.recoveryReply), grantId: CLEAN_GRANT }) + '\n';
 return selection;
}

function exampleOriginals(serviceOriginals, grantId) {
 const originals = JSON.parse(serviceOriginals);
 for (const original of originals) {
  const proof = JSON.parse(Buffer.from(original.authorizationHeader.slice('ServiceCredit '.length), 'base64url'));
  proof.grantId = grantId;
  original.authorizationHeader = 'ServiceCredit ' + Buffer.from(JSON.stringify(proof)).toString('base64url');
  original.originalRequestJson = JSON.stringify({ ...JSON.parse(original.originalRequestJson), grantId });
 }
 return originals;
}

function expectedHistoryPin({ recoveryProfile, serviceOriginals }) {
 const { selection, payerOptions, backendOptions } = JSON.parse(recoveryProfile);
 const requests = JSON.parse(serviceOriginals).map(({ originalRequestJson, authorizationHeader }) =>
  ({ requestId: JSON.parse(originalRequestJson).requestId, authorizationHeader }));
 const line = canonicalJson({ recordedHistoryVersion: 1, selection, payerOptions, backendOptions, requests }) + '\n';
 return { bytes: Buffer.byteLength(line), sha256: createHash('sha256').update(line).digest('hex') };
}

check('linux-clean-history-binds-all-100-originals-in-reader-order', async () => {
 const { compact } = await rpcPreparationFixture();
 const clean = await cleanFixtureInputs(compact);
 const initial = await prepareLinuxCleanFixtures(clean);
 const expected = expectedHistoryPin(clean);
 assert.deepEqual(initial.recordedHistoryInputPin, expected);
 assert.equal(Object.hasOwn(initial.fixturePins, 'recordedHistoryInputPin'), false);
 // Keep the first request and replay unchanged while swapping the last two.
 const originals = JSON.parse(clean.serviceOriginals);
 [originals[98], originals[99]] = [originals[99], originals[98]];
 const reordered = { ...clean, serviceOriginals: canonicalJson(originals) };
 const changed = await prepareLinuxCleanFixtures(reordered);
 assert.equal(changed.recordedHistoryInputPin.bytes, expected.bytes);
 assert.notEqual(changed.recordedHistoryInputPin.sha256, expected.sha256);
 assert.deepEqual(changed.recordedHistoryInputPin, expectedHistoryPin(reordered));
 const { fundingCommands, fundingReplies, serviceOriginals, rpcCycle, inclusion, ...profiles } = clean;
 const { summary } = capture({ ...profiles, commands: changed.commands, runReplies: changed.runReplies });
 assert.deepEqual(summary.recordedHistoryInputPin, changed.recordedHistoryInputPin);
 assert.equal(JSON.stringify(summary).includes('ServiceCredit '), false);
});

async function fundingFrameFixture() {
 const { compact } = await rpcPreparationFixture();
 const clean = await cleanFixtureInputs(compact);
 const { runProfile, providerProfile, inclusion, serviceOriginals, fundingCommands, fundingReplies } = clean;
 const [prepare, commit, , handoff] = fundingCommands.trimEnd().split('\n').map(JSON.parse);
 const originalFunding = canonicalJson(JSON.parse(commit.input.originalGrantQueryProfile).originalFunding);
 const requestPlan = canonicalJson(requestPlanFor(serviceOriginals));
 const selection = { runProfile, providerProfile, originalFunding, inclusion, requestPlan };
 const input = { ...selection, prepareInput: canonicalJson(prepare.input), commitInput: canonicalJson(commit.input),
  originalPayment: canonicalJson(handoff.input.originalPayment) };
 return { input, selection, fundingCommands, fundingReplies, clean };
}

check('linux-funding-frames-match-all-four-reviewed-exchanges-and-channel-totals', async () => {
 const { input, selection, fundingCommands, fundingReplies } = await fundingFrameFixture();
 const before = { ...input };
 const projection = await planLinuxCleanChannel({ ...selection, fundingCommands, fundingReplies });
 const prepared = await prepareLinuxFundingFrames(input);
 assert.deepEqual(prepared, { ...projection, expectationsOnly: true, fundingCommands, fundingReplies });
 assert.equal(prepared.originalRequests.length, 100);
 assert.equal(prepared.authority, 'NONE');
 assert.equal(prepared.grantActivation, 'NOT_ESTABLISHED');
 assert.deepEqual(input, before);
});

check('linux-funding-frames-preserve-independent-pins-request-and-inclusion', async () => {
 const { input, fundingReplies } = await fundingFrameFixture();
 for (const [field, change] of [
  ['originalPayment', payment => { payment.expectedPins.binding.paymentHash = '0'.repeat(64); }],
  ['commitInput', commit => { commit.expectedPins.binding.paymentHash = '0'.repeat(64); }],
  ['commitInput', commit => { delete commit.originalGrantQueryProfile; }],
  ['prepareInput', prepare => { prepare.originalRequest.requestId += 'X'; }],
  ['inclusion', position => { position.transactionHash = '0'.repeat(64); }],
  ['requestPlan', plan => { plan.selectedGrantId = 'grant_' + '0'.repeat(64); }],
  ['requestPlan', plan => { plan.originals.pop(); }],
 ]) {
  const changed = { ...input };
  edit(changed, field, change);
  await assert.rejects(prepareLinuxFundingFrames(changed));
 }
 await assert.rejects(prepareLinuxFundingFrames({ ...input, fundingReplies }));
 await assert.rejects(prepareLinuxFundingFrames({ ...input, credential: 'unused' }));
 await assert.rejects(prepareLinuxFundingFrames({ ...input, originalPayment: input.originalPayment + ' ' }));
 await assert.rejects(prepareLinuxFundingFrames(input, {}));
});

check('linux-funding-frames-check-buyer-and-provider-limits-before-returning-bytes', async () => {
 const { input } = await fundingFrameFixture();
 const { buyerChannelBytes: sizes } = await prepareLinuxFundingFrames(input);
 const withLimits = overrides => {
  const selected = { ...input };
  edit(selected, 'runProfile', buyer => {
   buyer.limits = { maxCommands: 106, maxLineBytes: sizes.longestLine,
    maxInputBytes: sizes.input, maxOutputBytes: sizes.output, ...overrides };
  });
  return selected;
 };
 assert.deepEqual((await prepareLinuxFundingFrames(withLimits({}))).buyerChannelBytes, sizes);
 for (const change of [{ maxInputBytes: sizes.input - 1 }, { maxOutputBytes: sizes.output - 1 }]) {
  await assert.rejects(prepareLinuxFundingFrames(withLimits(change)), /FIXTURE_BUYER_CHANNEL_CAPACITY/u);
 }
 await assert.rejects(prepareLinuxFundingFrames(withLimits({ maxLineBytes: sizes.longestLine - 1 })));
 const short = { ...input };
 edit(short, 'providerProfile', provider => { provider.transport.limits.maxHeaderBytes = 2174; });
 await assert.rejects(prepareLinuxFundingFrames(short), { stage: 'PROVIDER_WIRE_LIMITS' });
});

// Keep the ten independent profiles in the old example as the comparison.
// Only the two base profiles and the explicit choices below reach the builder.
export async function cleanBundleFixture() {
 const { input, clean } = await fundingFrameFixture();
 const headers = JSON.parse(clean.serviceOriginals).map(row => row.authorizationHeader);
 const profilePlan = canonicalJson({ ...exampleProfilePlan(), observerRecordKey: 'sha256:' + 'b'.repeat(64) });
 return { input: { ...input, serviceAuthorizations: canonicalJson(headers), profilePlan, rpcCycle: clean.rpcCycle }, clean };
}

function exampleProfilePlan() {
 return {
  version: 1, recoveryDeadlineMs: 500, expectedCostUnits: 1, maximumUnresolvedAgeDays: 1,
  journalOperationBudgetMs: 1000,
  foreignGrantId: 'acceptance.foreign', changedRequestId: 'acceptance.tampered',
  changedMaxCostUnits: 2, refusedOfferVersion: 2,
 };
}

// Use the same synthetic original for the proof-shaped DATA, the RPC poll
// and the two observer replies. The candidate must derive the record key.
export async function observedBundleExample({ input, observerInput }) {
 const buyer = loopbackBuyer(input);
 const { fundingCommands, serviceOriginals } = buyerTranscriptSelection(input);
 const [prepare, commit, , handoff] = fundingCommands.trimEnd().split('\n').map(JSON.parse);
 const { originalFunding } = JSON.parse(commit.input.originalGrantQueryProfile);
 const rpc = JSON.parse(rpcObservationsExample(canonicalJson(buyerReadTranscript(input, 1))));
 const { accountBlock } = JSON.parse(JSON.parse(observerInput.replies).at(-1));
 assert.equal(rpc.originalTransactionHash, accountBlock.hash);
 rpc.provider.polls[0].confirmationDetail = accountBlock.confirmationDetail;
 const { momentumHeight, momentumHash } = accountBlock.confirmationDetail;
 const base = { runProfile: canonicalJson(buyer), providerProfile: input.providerProfile,
  originalFunding: canonicalJson(originalFunding) };
 const { predictedGrantId } = await planLinuxCleanGrant({ ...base,
  inclusion: canonicalJson({ transactionHash: accountBlock.hash, momentumHeight, momentumHash }) });
 const headers = exampleOriginals(serviceOriginals, predictedGrantId).map(row => row.authorizationHeader);
 const requestPlan = requestPlanFor(serviceOriginals, predictedGrantId);
 return { observerInput, bundleInput: { ...base, prepareInput: canonicalJson(prepare.input),
  commitInput: canonicalJson(commit.input), originalPayment: canonicalJson(handoff.input.originalPayment),
  rpcCycle: canonicalJson(rpc), requestPlan: canonicalJson(requestPlan), serviceAuthorizations: canonicalJson(headers),
  profilePlan: canonicalJson(exampleProfilePlan()) } };
}

check('linux-clean-bundle-reproduces-ten-profiles-and-the-complete-v2-receipt', async () => {
 const { input, clean } = await cleanBundleFixture();
 const { fundingCommands, fundingReplies, serviceOriginals, inclusion, rpcCycle, ...profiles } = clean;
 const expected = await prepareLinuxCleanFixtures(clean);
 const actual = await prepareLinuxCleanBundle(input);
 assert.deepEqual(actual.profiles, profiles);
 assert.equal(actual.prepared, JSON.stringify({ version: 2, status: 'CLEAN_FIXTURES_PREPARED',
  nativeExecutions: 0, ...expected }) + '\n');
});

check('linux-clean-bundle-binds-declared-budgets-storage-and-observer', async () => {
 const { input } = await cleanBundleFixture();
 edit(input, 'profilePlan', plan => Object.assign(plan, {
  recoveryDeadlineMs: 750, journalOperationBudgetMs: 700, maximumUnresolvedAgeDays: 2,
  observerRecordKey: 'sha256:' + 'c'.repeat(64), changedMaxCostUnits: 3, refusedOfferVersion: 4,
 }));
 edit(input, 'runProfile', run => { run.spendingFile.filePolicy.expectedDevice = '321'; });
 const { profiles } = await prepareLinuxCleanBundle(input);
 const signer = JSON.parse(profiles.signerProfile);
 assert.equal(signer.uncertaintyAgeLimits.maximumUnresolvedAgeDays, 2);
 assert.equal(signer.spendingFile.filePolicy.expectedDevice, '321');
 assert.equal(signer.spendingFile.storageProfile.mode, 'OPEN_EXISTING');
 const journal = JSON.parse(profiles.providerJournalProfile);
 assert.equal(journal.expectedDevice, '321');
 assert.equal(journal.operationBudgetMs, 700);
 assert.equal(JSON.parse(profiles.recoveryProfile).payerOptions.deadlineMs, 750);
 assert.equal(JSON.parse(profiles.providerActivation).argument.recordKey, 'sha256:' + 'c'.repeat(64));
 assert.equal(JSON.parse(profiles.negativeProfile).changedMaxCostUnits, 3);
 assert.equal(JSON.parse(profiles.offerRefusalProfile).offerVersion, 4);
});

check('linux-clean-bundle-requires-one-plan-and-100-ordered-headers', async () => {
 const { input } = await cleanBundleFixture();
 for (const [field, change] of [
  ['serviceAuthorizations', headers => headers.pop()],
  ['serviceAuthorizations', headers => headers.push(headers[0])],
  ['serviceAuthorizations', headers => headers.reverse()],
  ['serviceAuthorizations', headers => { headers[99] = headers[98]; }],
  ['serviceAuthorizations', headers => { headers[42] = 'x'.repeat(1025); }],
  ['profilePlan', p => { p.expectedCostUnits = 2; }],
  ['profilePlan', p => { p.recoveryDeadlineMs = 0; }],
  ['profilePlan', p => { p.observerRecordKey = 'invalid'; }],
  ['profilePlan', p => { p.refusedOfferVersion = 1; }],
  ['profilePlan', p => { p.changedRequestId = 'request.1'; }],
  ['profilePlan', p => { delete p.maximumUnresolvedAgeDays; }],
  ['profilePlan', p => { p.extra = 'unexpected'; }],
  ['requestPlan', p => { p.originals[99].maxCostUnits++; }],
  ['inclusion', p => { p.transactionHash = '0'.repeat(64); }],
 ]) {
  const changed = { ...input };
  edit(changed, field, change);
  await assert.rejects(prepareLinuxCleanBundle(changed), field);
 }
});

check('linux-clean-bundle-never-adopts-supplied-derived-texts', async () => {
 const { input, clean } = await cleanBundleFixture();
 for (const name of ['commands', 'fundingCommands', 'fundingReplies', 'prepared', 'ledgerProfile',
  'recoveryProfile', 'signerProfile', 'providerActivation', 'rpcFixture', 'serviceOriginals']) {
  await assert.rejects(prepareLinuxCleanBundle({ ...input, [name]: clean[name] ?? 'unused' }));
 }
 let read = false;
 const accessor = Object.defineProperty({ ...input }, 'profilePlan', { get() { read = true; } });
 await assert.rejects(prepareLinuxCleanBundle(accessor));
 await assert.rejects(prepareLinuxCleanBundle(input, {}));
 assert.equal(read, false);
 const pending = prepareLinuxCleanBundle(input);
 input.profilePlan = '{}';
 input.serviceAuthorizations = '[]';
 const { profiles } = await pending;
 assert.equal(profiles.recoveryProfile, clean.recoveryProfile);
});

function requestPlanFor(serviceOriginals, selectedGrantId = CLEAN_GRANT) {
 const originals = JSON.parse(serviceOriginals).map(({ originalRequestJson }) => {
  const { requestId, maxCostUnits } = JSON.parse(originalRequestJson);
  return { requestId, maxCostUnits };
 });
 return { selectedGrantId, originals };
}

async function checkRequestPlan(initial, serviceOriginals, built) {
 const plan = requestPlanFor(serviceOriginals);
 const input = { ...initial, requestPlan: canonicalJson(plan) };
 const expected = JSON.parse(serviceOriginals).map(row => row.originalRequestJson);
 // Measure the actual transcript independently. The DATA fixture uses
 // short invalid strings, so adjust only their encoded widths in the total.
 const authority = new URL(JSON.parse(initial.providerProfile).transport.origin).host;
 const serviceFrame = Buffer.byteLength(
  `Host: ${authority}\r\nConnection: close\r\nContent-Length: 0\r\nAuthorization: \r\n\r\n`);
 let largestService = 0;
 const sent = built.commands.trimEnd().split('\n').slice(4).map(line => {
  const { operation, input } = JSON.parse(line);
  if (operation === 'close') return Buffer.byteLength(line);
  const prefix = 'ServiceCredit '.length;
  const proof = Buffer.from(input.authorizationHeader.slice(prefix), 'base64url');
  const { publicKey, signature } = JSON.parse(proof);
  const width = proof.length - publicKey.length - signature.length + 43 + 86;
  const authorizationBytes = prefix + Math.ceil(width * 4 / 3);
  largestService = Math.max(largestService, serviceFrame + authorizationBytes);
  return Buffer.byteLength(line) - input.authorizationHeader.length + authorizationBytes;
 });
 const received = built.runReplies.trimEnd().split('\n').slice(4).map(line => Buffer.byteLength(line));
 const total = rows => rows.reduce((sum, bytes) => sum + bytes + 1, 0);
 const buyerServiceBytes = { input: total(sent), output: total(received), longestLine: Math.max(...sent, ...received) };
 assert.equal(sent.length, 102);
 assert.equal(received.length, 101);
 assert.deepEqual(await planLinuxCleanRequests(input), {
  predictedGrantId: CLEAN_GRANT, minimumProviderStateBytes: 169240, buyerServiceBytes, originalRequests: expected,
  providerHeaderBytes: { fundingMinimum: 2167, grantLookupMinimum: 1858, largestService },
  authority: 'NONE', grantActivation: 'NOT_ESTABLISHED',
 });
 await checkChannelPlan(input, built, buyerServiceBytes, expected, largestService);
 const header = JSON.parse(initial.runProfile).paymentRequiredHeader;
 const funding = selectedFloors(JSON.parse(input.runProfile)).funding;
 const minimum = { maxLineBytes: 8000, maxInputBytes: buyerServiceBytes.input + funding.minimumInputBytes,
  maxOutputBytes: buyerServiceBytes.output + funding.minimumOutputBytes };
 const withLimits = overrides => {
  const selected = { ...input };
  edit(selected, 'runProfile', b => { b.limits = { ...minimum, ...overrides }; });
  return selected;
 };
 const exact = await planLinuxCleanRequests(withLimits({}));
 assert.deepEqual(exact.buyerServiceBytes, buyerServiceBytes);
 for (const field of ['maxInputBytes', 'maxOutputBytes']) {
  await assert.rejects(planLinuxCleanRequests(withLimits({ [field]: minimum[field] - 1 })),
   /FIXTURE_BUYER_CHANNEL_CAPACITY/u);
 }
 // The old output check counted the challenge just once. This budget now
 // fails at the buyer's earlier check even with the shortest request IDs.
 const short = withLimits({ maxOutputBytes: buyerServiceBytes.output + Buffer.byteLength(header) });
 assert.throws(() => decodeNonDpApiCreditOperatorBootstrap(short.runProfile), /API_CREDIT_OPERATOR_BOOTSTRAP/);
 const changed = structuredClone(plan);
 changed.originals.reverse();
 changed.originals[0].maxCostUnits = 7;
 const reordered = await planLinuxCleanRequests({ ...initial, requestPlan: canonicalJson(changed) });
 const reversed = expected.slice().reverse();
 reversed[0] = JSON.stringify({ ...JSON.parse(reversed[0]), maxCostUnits: 7 });
 assert.deepEqual(reordered.originalRequests, reversed);
 // The longest authorization can be the final original, far from replay.
 changed.originals[99].requestId = 'r'.repeat(128);
 const wide = await planLinuxCleanRequests({ ...initial, requestPlan: canonicalJson(changed) });
 assert.equal(wide.providerHeaderBytes.largestService, 653);
 assert.ok(wide.providerHeaderBytes.largestService > largestService);
 // Six extra decimal digits occupy eight more base64url characters.
 changed.originals[99].maxCostUnits = 1000000;
 const higher = await planLinuxCleanRequests({ ...initial, requestPlan: canonicalJson(changed) });
 assert.equal(higher.providerHeaderBytes.largestService, wide.providerHeaderBytes.largestService + 8);
 assert.equal(input.requestPlan, canonicalJson(plan));
}

async function checkChannelPlan(input, built, buyerServiceBytes, expected, largestService) {
 const prefix = text => text.split('\n', 4).join('\n') + '\n';
 const fundingCommands = prefix(built.commands), fundingReplies = prefix(built.runReplies);
 const channel = { ...input, fundingCommands, fundingReplies };
 const longestLine = Math.max(buyerServiceBytes.longestLine,
  ...(fundingCommands + fundingReplies).trimEnd().split('\n').map(line => Buffer.byteLength(line)));
 const buyerChannelBytes = { input: Buffer.byteLength(fundingCommands) + buyerServiceBytes.input,
  output: Buffer.byteLength(fundingReplies) + buyerServiceBytes.output, longestLine };
 const withLimits = overrides => {
  const selected = { ...channel };
  edit(selected, 'runProfile', buyer => {
   buyer.limits = { maxCommands: 106, maxLineBytes: longestLine,
    maxInputBytes: buyerChannelBytes.input, maxOutputBytes: buyerChannelBytes.output, ...overrides };
  });
  return selected;
 };
 const exact = withLimits({});
 const result = await planLinuxCleanChannel(exact);
 const ready = JSON.parse(JSON.parse(fundingCommands.split('\n')[1]).input.originalGrantQueryProfile);
 const query = { queryVersion: 1, requestId: ready.query.requestId, originalFunding: ready.originalFunding };
 const encoded = value => Buffer.from(canonicalJson(value)).toString('base64url');
 const host = new URL(JSON.parse(input.providerProfile).transport.origin).host;
 const grantLookup = Buffer.byteLength(`Host: ${host}\r\nConnection: close\r\nContent-Length: 0\r\n`
  + `Original-Funding-Query: ${encoded(query)}\r\nAuthorization: ServiceCredit ${encoded(ready.query.proof)}\r\n\r\n`);
 assert.deepEqual(result, { predictedGrantId: CLEAN_GRANT, minimumProviderStateBytes: 169240,
  buyerChannelBytes, buyerServiceBytes, originalRequests: expected,
  providerHeaderBytes: { funding: 2175, grantLookup, largestService },
  authority: 'NONE', grantActivation: 'NOT_ESTABLISHED' });
 for (const change of [{ maxInputBytes: buyerChannelBytes.input - 1 },
  { maxOutputBytes: buyerChannelBytes.output - 1 }, { maxOutputBytes: 65536 }]) {
  const short = withLimits(change);
  await planLinuxCleanRequests({ ...input, runProfile: short.runProfile });
  await assert.rejects(planLinuxCleanChannel(short), /FIXTURE_BUYER_CHANNEL_CAPACITY/u);
 }
 assert.equal(buyerChannelBytes.output, Buffer.byteLength(built.runReplies));
 await assert.rejects(planLinuxCleanChannel(withLimits({ maxLineBytes: longestLine - 1 })));
 const headerShort = { ...channel };
 edit(headerShort, 'providerProfile', p => { p.transport.limits.maxHeaderBytes = 2174; });
 await assert.rejects(planLinuxCleanChannel(headerShort), { stage: 'PROVIDER_WIRE_LIMITS' });
 for (const id of ['g1-service.100', 'g1-replay', 'g1-close']) {
  const rename = text => {
   const lines = text.trimEnd().split('\n').map(JSON.parse);
   lines[0].id = id;
   return lines.map(row => canonicalJson(row) + '\n').join('');
  };
  await assert.rejects(planLinuxCleanChannel({ ...channel,
   fundingCommands: rename(fundingCommands), fundingReplies: rename(fundingReplies) }));
 }
 const changedHandoff = fundingCommands.trimEnd().split('\n').map(JSON.parse);
 changedHandoff[3].input.selectedGrantId = 'grant_' + '0'.repeat(64);
 const changedFunding = JSON.parse(input.originalFunding);
 changedFunding.paymentIntentDigest = 'sha256:' + '0'.repeat(64);
 const moved = JSON.parse(input.inclusion);
 moved.transactionHash = '0'.repeat(64);
 for (const change of [
  { fundingCommands: changedHandoff.map(row => canonicalJson(row) + '\n').join('') },
  { originalFunding: canonicalJson(changedFunding) }, { inclusion: canonicalJson(moved) },
  { fundingReplies: fundingReplies.slice(0, -1) }, { fundingCommands: built.commands },
  { serviceOriginals: '[]' }, { credential: 'unexpected' }]) {
  await assert.rejects(planLinuxCleanChannel({ ...channel, ...change }));
 }
 await assert.rejects(planLinuxCleanChannel(input));
 await assert.rejects(planLinuxCleanRequests(channel));
}

async function checkRequestPlanRefusals(initial, serviceOriginals) {
 const plan = requestPlanFor(serviceOriginals);
 const input = { ...initial, requestPlan: canonicalJson(plan) };
 for (const change of [
  p => { p.originals.pop(); },
  p => { p.originals.push({ requestId: 'extra', maxCostUnits: 1 }); },
  p => { p.originals[99].requestId = p.originals[0].requestId; },
  p => { p.originals[50].requestId = 'not an identifier'; },
  p => { p.originals[0].maxCostUnits = 0; },
  p => { p.originals[0].maxCostUnits = '1'; },
  p => { p.originals[0].authorizationHeader = 'unexpected'; },
  p => { p.originals[1].grantId = CLEAN_GRANT; },
 ]) {
  const candidate = structuredClone(plan);
  change(candidate);
  await assert.rejects(planLinuxCleanRequests({ ...initial, requestPlan: canonicalJson(candidate) }));
 }
 await assert.rejects(planLinuxCleanRequests({ ...input, requestPlan: input.requestPlan + ' ' }));
 await assert.rejects(planLinuxCleanRequests({ ...input, credential: 'unexpected' }));
 const moved = JSON.parse(initial.inclusion);
 moved.momentumHeight++;
 await assert.rejects(planLinuxCleanRequests({ ...input, inclusion: canonicalJson(moved) }), /SELECTED_GRANT_MISMATCH/u);
 const limited = { ...input };
 edit(limited, 'providerProfile', p => { p.serviceStore.maxStateBytes = 169239; });
 await assert.rejects(planLinuxCleanRequests(limited), /FIXTURE_PROVIDER_STATE_CAPACITY/u);
}

check('linux-clean-rpc-selection-replays-the-real-read-codecs-and-matches-the-retained-original', async () => {
 const { selected, provider, buyer, commands, inclusion, compact } = await rpcPreparationFixture();
 const rpc = canonicalJson(selected);
 const observed = await checkCleanFundingRpcSelection(rpc, buyer, provider, commands, inclusion);
 assert.deepEqual(observed, {
  status: 'RPC_SELECTION_MATCHED', rpcFixturePin: { bytes: Buffer.byteLength(rpc),
   sha256: createHash('sha256').update(rpc).digest('hex') }, buyerReadCycles: 5,
  providerReadinessSessions: 2, providerLookupCalls: 3, providerConfirmedLookups: 1,
  minimumProviderJournalBytes: 2777,
  expectedRpcCalls: { '/rpc/first': 25, '/rpc/second': 25, '/rpc/account': 15, '/': 20 },
 });
 assert.equal(JSON.stringify(observed).includes(inclusion.transactionHash), false);
 const prepared = await prepareLinuxRpcFixture(compact);
 assert.equal(prepared.rpcFixture, rpc);
 assert.deepEqual(prepared.fixturePins, { rpcFixture: observed.rpcFixturePin });
 assert.deepEqual(prepared.expectedRpcCalls, observed.expectedRpcCalls);
 assert.equal(prepared.minimumProviderJournalBytes, observed.minimumProviderJournalBytes);
 assert.deepEqual(Object.keys(prepared).sort(), ['expectedRpcCalls', 'fixturePins', 'minimumProviderJournalBytes', 'rpcFixture']);
 const inputs = await cleanFixtureInputs(compact);
 const { fundingCommands, fundingReplies, serviceOriginals, rpcCycle, inclusion: position, ...profiles } = inputs;
 assert.equal(rpcCycle, compact.rpcCycle);
 const originalFunding = JSON.parse(commands[1].input.originalGrantQueryProfile).originalFunding;
 const initial = { runProfile: inputs.runProfile, providerProfile: inputs.providerProfile,
  originalFunding: canonicalJson(originalFunding), inclusion: position };
 assert.deepEqual(await planLinuxCleanGrant(initial), {
  providerHeaderBytes: { fundingMinimum: 2167, grantLookupMinimum: 1858 },
  predictedGrantId: CLEAN_GRANT, authority: 'NONE', grantActivation: 'NOT_ESTABLISHED',
 });
 const exact = { ...initial };
 edit(exact, 'providerProfile', p => {
  p.transport.limits.maxRequestStarts = p.transport.limits.maxConnectionStarts = 109;
 });
 assert.equal((await planLinuxCleanGrant(exact)).predictedGrantId, CLEAN_GRANT);
 assert.equal((await prepareLinuxRpcFixture({ ...compact, providerProfile: exact.providerProfile })).rpcFixture, rpc);
 const fundingMs = buyer.configuration.fundingOptions.deadlineMs;
 const expiry = JSON.parse(buyer.purchaseExpectationJson).terms.expiresAt;
 const cutoff = expiry - fundingMs - 1050;
 assert.equal(linuxCleanPurchaseWindowFits(cutoff - 1, expiry, fundingMs), true);
 assert.equal(linuxCleanPurchaseWindowFits(cutoff, expiry, fundingMs), false);
 assert.equal(linuxCleanPurchaseWindowFits(cutoff + 1, expiry, fundingMs), false);
 const moved = { ...inclusion, momentumHeight: inclusion.momentumHeight + 1 };
 assert.notEqual((await planLinuxCleanGrant({ ...initial, inclusion: canonicalJson(moved) })).predictedGrantId, CLEAN_GRANT);
 await assert.rejects(planLinuxCleanGrant({ ...initial, originalFunding: canonicalJson({ ...originalFunding,
  paymentIntentDigest: 'sha256:' + '0'.repeat(64) }) }));
 const assembled = await prepareLinuxCleanFixtures(inputs);
 const built = buildApiCreditLinuxBuyerTranscript({ runProfile: inputs.runProfile, fundingCommands, fundingReplies,
  serviceOriginals, recoveryProfile: inputs.recoveryProfile, recoveryReply: inputs.recoveryReply });
 await checkRequestPlan(initial, serviceOriginals, built);
 const retained = { ...profiles,
  commands: built.commands, runReplies: built.runReplies, rpcFixture: rpc };
 const fixturePins = {};
 for (const [name, text] of Object.entries(retained)) {
  fixturePins[name] = { bytes: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') };
 }
 assert.equal(Object.keys(fixturePins).length, 13);
 assert.deepEqual(assembled, { commands: built.commands, runReplies: built.runReplies, rpcFixture: rpc,
  recordedHistoryInputPin: expectedHistoryPin(inputs),
  fixturePins, expectedRpcCalls: observed.expectedRpcCalls, minimumProviderJournalBytes: observed.minimumProviderJournalBytes });
});

check('linux-clean-rpc-requires-room-for-the-included-settlement-journal', async () => {
 const { selected, provider, buyer, commands, inclusion, compact } = await rpcPreparationFixture();
 const combined = await cleanFixtureInputs(compact);
 const rpc = canonicalJson(selected);
 const refused = /FIXTURE_PROVIDER_JOURNAL_CAPACITY/u;
 // The empty file, validated record and submission acknowledgement all
 // fit in 2776 bytes. Inclusion needs one more byte for the final LF.
 for (const limit of [1024, 2776, 2777, 2885, 2886]) {
  provider.journal.maxFileBytes = limit;
  const providerProfile = canonicalJson(provider);
  const complete = { ...combined, providerProfile };
  edit(complete, 'providerJournalProfile', p => { p.journal.maxFileBytes = limit; });
  const exact = () => checkCleanFundingRpcSelection(rpc, buyer, provider, commands, inclusion);
  if (limit < 2777) await assert.rejects(exact(), refused);
  else assert.equal((await exact()).minimumProviderJournalBytes, 2777);
  // Startup has no selected block or confirmation. Both planners also
  // require the independent full-width reserve before admitting FRESH.
  const plan = () => prepareLinuxRpcFixture({ ...compact, providerProfile });
  if (limit < 2886) {
   await assert.rejects(plan(), { stage: 'PROVIDER_JOURNAL_CAPACITY' });
   // The outer selection deliberately withholds the inner failure stage.
   await assert.rejects(prepareLinuxCleanFixtures(complete), /API_CREDIT_LINUX_OFFER_REFUSAL_SELECTION/u);
  } else {
   assert.equal((await plan()).minimumProviderJournalBytes, 2777);
   assert.equal((await prepareLinuxCleanFixtures(complete)).minimumProviderJournalBytes, 2777);
  }
 }
 // The exact confirmation selected by the final lookup controls the width.
 selected.transcript['/'].at(-1).result.confirmationDetail.momentumTimestamp *= 10;
 provider.journal.maxFileBytes = 2777;
 const wider = () => checkCleanFundingRpcSelection(canonicalJson(selected), buyer, provider, commands, inclusion);
 await assert.rejects(wider(), refused);
 provider.journal.maxFileBytes = 2778;
 assert.equal((await wider()).minimumProviderJournalBytes, 2778);
});

async function checkFundingAgreement(compact, deadlineMs) {
 const buyerInput = buyerTranscriptSelection(await fixture());
 assert.equal(buyerInput.runProfile, compact.runProfile);
 assert.equal(buyerInput.fundingCommands, compact.fundingCommands);
 const revise = change => {
  const frames = compact.fundingCommands.trimEnd().split('\n').map(JSON.parse);
  change(frames);
  return frames.map(frame => canonicalJson(frame) + '\n').join('');
 };
 const deadline = extra => revise(frames => {
  const commit = frames[1].input;
  const query = JSON.parse(commit.originalGrantQueryProfile);
  query.transport.requestDeadlineMs = deadlineMs - query.transport.closeGraceMs + extra;
  commit.originalGrantQueryProfile = canonicalJson(query);
 });
 const fundingCommands = deadline(0);
 assert.ok(buildApiCreditLinuxBuyerTranscript({ ...buyerInput, fundingCommands }).commands.startsWith(fundingCommands));
 await prepareLinuxRpcFixture({ ...compact, fundingCommands });
 for (const changed of [
  deadline(1),
  revise(frames => { frames[0].input.originalRequest.requestId += 'X'; }),
  revise(frames => { frames[0].input.originalRequest.contextId += 'X'; }),
  revise(frames => { frames[3].input.originalPayment.resourceUrl += '/other'; }),
 ]) {
  assert.throws(() => buildApiCreditLinuxBuyerTranscript({ ...buyerInput, fundingCommands: changed }));
  await assert.rejects(prepareLinuxRpcFixture({ ...compact, fundingCommands: changed }));
 }
}

async function checkRecoveryStorage(initial, compact, inputs) {
 const requestPlan = canonicalJson(requestPlanFor(inputs.serviceOriginals));
 const payer = JSON.parse(inputs.runProfile).configuration.storeOptions;
 const edge = { busyTimeoutMs: 5000, maxStateBytes: 1048576, maxRequests: 1024 };
 // Compare compact admission directly with the independent recovery codec.
 for (const change of [
  edge, { busyTimeoutMs: 5001 }, { maxStateBytes: 1048577 }, { maxRequests: 1025 },
  { databasePath: '/synthetic/other/ledger.sqlite', allowedRoot: '/synthetic/other' },
  { databasePath: payer.allowedRoot + '/line\nbreak.sqlite' },
  ...['', '-wal', '-shm', '-journal'].map(suffix => ({ databasePath: payer.databasePath + suffix })),
 ]) {
  const provider = JSON.parse(initial.providerProfile);
  Object.assign(provider.serviceStore, change);
  const providerProfile = canonicalJson(provider);
  const recovery = JSON.parse(inputs.recoveryProfile);
  recovery.backendOptions.databasePath = provider.serviceStore.databasePath;
  for (const name of Object.keys(recovery.backendOptions.limits)) {
   recovery.backendOptions.limits[name] = provider.serviceStore[name];
  }
  const decode = () => decodeApiCreditRecoveryInspectionProfile(canonicalJson(recovery));
  const grant = { ...initial, providerProfile };
  const requests = { ...grant, requestPlan };
  const rpc = { ...compact, providerProfile };
  if (change === edge) {
   decode().release();
   await planLinuxCleanGrant(grant);
   await planLinuxCleanRequests(requests);
   await prepareLinuxRpcFixture(rpc);
  } else {
   assert.throws(decode, /API_CREDIT_RECOVERY_PROFILE/u);
   const refused = { stage: 'RECOVERY_STORAGE' };
   await assert.rejects(planLinuxCleanGrant(grant), refused);
   await assert.rejects(planLinuxCleanRequests(requests), refused);
   await assert.rejects(prepareLinuxRpcFixture(rpc), refused);
  }
 }
}

async function checkStorageLayout(initial, compact, inputs) {
 const { negativeProfile, offerRefusalProfile, ...full } = await fixture();
 const requestPlan = canonicalJson(requestPlanFor(inputs.serviceOriginals));
 const buyer = JSON.parse(initial.runProfile);
 const payer = buyer.configuration.storeOptions;
 const spending = buyer.spendingFile.allowedRoot;
 // A later probe may open this same file, but a clean buyer must create it.
 const existing = JSON.parse(full.signerProfile).spendingFile;
 assert.equal(existing.storageProfile.mode, 'OPEN_EXISTING');
 const runProfile = canonicalJson({ ...buyer, spendingFile: existing });
 decodeNonDpApiCreditOperatorBootstrap(runProfile).release();
 assert.throws(() => captureApiCreditProviderAcceptanceSelection({ ...full, runProfile }));
 const refused = { stage: 'PROVIDER_STORAGE' };
 await assert.rejects(planLinuxCleanGrant({ ...initial, runProfile }), refused);
 await assert.rejects(planLinuxCleanRequests({ ...initial, requestPlan, runProfile }), refused);
 await assert.rejects(prepareLinuxRpcFixture({ ...compact, runProfile }), refused);
 const intakeAt = (p, root, name) => Object.assign(p.intakeStore, { allowedRoot: root, databasePath: root + '/' + name });
 const collisions = [
  p => Object.assign(p.intakeStore, { allowedRoot: payer.allowedRoot, databasePath: payer.databasePath + '-archive' }),
  p => intakeAt(p, payer.databasePath + '-aux', 'intake.sqlite'),
  p => intakeAt(p, payer.databasePath, 'intake.sqlite'),
  p => intakeAt(p, spending, 'other.sqlite'),
  p => intakeAt(p, spending + '/nested', 'other.sqlite'),
  p => intakeAt(p, p.funding.observerRoot + '/nested', 'other.sqlite'),
  p => { p.funding.observerRoot = spending; },
  p => { p.funding.observerRoot = '/'; },
  p => Object.assign(p.journal, { allowedRoot: payer.allowedRoot, directory: payer.databasePath }),
  p => { p.funding.observerRoot = payer.databasePath + '-wal'; },
  p => Object.assign(p.journal, { allowedRoot: payer.allowedRoot, directory: payer.databasePath + '-records' }),
 ];
 const invalidJournals = [
  p => { p.journal.maxFileBytes = 4194305; },
  p => { p.journal.directory = p.journal.allowedRoot + '/.hidden'; },
 ];
 async function reject(change, stage) {
  const refused = { stage };
  const candidate = { ...full };
  edit(candidate, 'providerProfile', change);
  const { providerProfile } = candidate;
  edit(candidate, 'providerJournalProfile', j => { j.journal = JSON.parse(providerProfile).journal; });
  await assert.rejects(planLinuxCleanGrant({ ...initial, providerProfile }), refused);
  await assert.rejects(planLinuxCleanRequests({ ...initial, requestPlan, providerProfile }), refused);
  await assert.rejects(prepareLinuxRpcFixture({ ...compact, providerProfile }), refused);
  assert.throws(() => captureApiCreditProviderAcceptanceSelection(candidate), refused);
 }
 for (const change of collisions) await reject(change, 'PROVIDER_STORAGE');
 for (const change of invalidJournals) await reject(change, 'PROVIDER_JOURNAL');
 // A shared payer parent and similar names are fine outside the reserved prefix.
 const sibling = { ...full };
 assert.equal(JSON.parse(sibling.providerProfile).journal.maxFileBytes, 4194304);
 edit(sibling, 'providerProfile', p => Object.assign(p.intakeStore,
  { allowedRoot: payer.allowedRoot, databasePath: payer.databasePath + '.other' }));
 await prepareLinuxRpcFixture({ ...compact, providerProfile: sibling.providerProfile });
 assert.equal(captureApiCreditProviderAcceptanceSelection(sibling).summary.status, 'PREFLIGHT_PASS');
}

async function checkCompactProviderLimits(initial, compact, inputs) {
 const requestPlan = canonicalJson(requestPlanFor(inputs.serviceOriginals));
 const { negativeProfile, offerRefusalProfile, ...full } = await fixture();
 const plan = apiCreditProviderAcceptancePlan(captureApiCreditProviderAcceptanceSelection(full));
 const sent = [plan.activationCommand, plan.closeCommand];
 const { activationBytes } = measureIssuedProviderControlReplies(JSON.parse(plan.activationCommand).id);
 assert.ok(activationBytes > Buffer.byteLength(plan.activationReply));
 assert.equal(plan.activationCommand, inputs.providerActivation + '\n');
 const exact = {
  maxCommands: sent.length,
  maxLineBytes: activationBytes - 1,
  maxInputBytes: Math.max(activationBytes - 1, Buffer.byteLength(sent.join(''))),
  maxOutputBytes: Buffer.byteLength(plan.startupReply + plan.closeReply) + activationBytes,
 };
 const profile = (control, maxHeaderCount = 5, maxHeaderBytes = 16384) => {
  const provider = JSON.parse(initial.providerProfile);
  Object.assign(provider.control, control);
  Object.assign(provider.transport.limits, { maxHeaderCount, maxHeaderBytes });
  return canonicalJson(provider);
 };
 const providerProfile = profile(exact);
 await planLinuxCleanGrant({ ...initial, providerProfile });
 await planLinuxCleanRequests({ ...initial, requestPlan, providerProfile });
 await prepareLinuxRpcFixture({ ...compact, providerProfile });
 await prepareLinuxCleanFixtures({ ...inputs, providerProfile });
 // Independently count the retained wire values. Only the four numeric
 // fields unknown to the planner shrink to a single digit in the minimum.
 const authority = new URL(JSON.parse(providerProfile).transport.origin).host;
 const ready = JSON.parse(JSON.parse(compact.fundingCommands.split('\n')[1]).input.originalGrantQueryProfile);
 const { paymentPayload } = JSON.parse(ready.originalPayment.serializedCheckpoint).originalBytes;
 const payload = Buffer.from(paymentPayload, 'base64');
 const tx = JSON.parse(payload).payload.transaction;
 const extraDigits = [tx.height, tx.momentumAcknowledged.height, tx.fusedPlasma, tx.difficulty]
  .reduce((sum, number) => sum + String(number).length - 1, 0);
 const framing = `Host: ${authority}\r\nConnection: close\r\nContent-Length: 0\r\n`;
 const fundingFrame = Buffer.byteLength(framing + 'PAYMENT-SIGNATURE: \r\n\r\n');
 const fundingMinimum = fundingFrame + 4 * Math.ceil((payload.length - extraDigits) / 3);
 const actualFunding = fundingFrame + paymentPayload.length;
 const query = canonicalJson({ queryVersion: 1, requestId: 'a', originalFunding: JSON.parse(initial.originalFunding) });
 const proof = ready.query.proof;
 const proofWidth = Buffer.byteLength(canonicalJson(proof)) - proof.publicKey.length - proof.signature.length
  - proof.requestId.length + 43 + 86 + 1;
 const grantLookupMinimum = Buffer.byteLength(framing
  + `Original-Funding-Query: ${Buffer.from(query).toString('base64url')}\r\nAuthorization: ServiceCredit \r\n\r\n`)
  + Math.ceil(proofWidth * 4 / 3);
 const minimum = Math.max(fundingMinimum, grantLookupMinimum);
 assert.ok(actualFunding > minimum);
 const atMinimum = profile(exact, 5, minimum);
 const projected = await planLinuxCleanGrant({ ...initial, providerProfile: atMinimum });
 assert.deepEqual(projected.providerHeaderBytes, { fundingMinimum, grantLookupMinimum });
 await planLinuxCleanRequests({ ...initial, requestPlan, providerProfile: atMinimum });
 await assert.rejects(prepareLinuxRpcFixture({ ...compact, providerProfile: atMinimum }), { stage: 'PROVIDER_WIRE_LIMITS' });
 await assert.rejects(prepareLinuxRpcFixture({ ...compact, providerProfile: profile(exact, 5, actualFunding - 1) }),
  { stage: 'PROVIDER_WIRE_LIMITS' });
 await prepareLinuxRpcFixture({ ...compact, providerProfile: profile(exact, 5, actualFunding) });
 for (const [stage, candidate] of [
  ...Object.keys(exact).map(key =>
   ['PROVIDER_CONTROL_LIMITS', profile({ ...exact, [key]: exact[key] - 1 })]),
  ['PROVIDER_WIRE_LIMITS', profile(exact, 4)],
  ['PROVIDER_WIRE_LIMITS', profile(exact, 5, minimum - 1)],
 ]) {
  const grant = { ...initial, providerProfile: candidate };
  await assert.rejects(planLinuxCleanGrant(grant), { stage });
  await assert.rejects(planLinuxCleanRequests({ ...grant, requestPlan }), { stage });
  await assert.rejects(prepareLinuxRpcFixture({ ...compact, providerProfile: candidate }), { stage });
  assert.throws(() => captureApiCreditProviderAcceptanceSelection({ ...full, providerProfile: candidate }), { stage });
 }
}

async function checkProviderAgreement(compact, provider) {
 const { negativeProfile, offerRefusalProfile, ...full } = await fixture();
 assert.equal(full.providerProfile, compact.providerProfile);
 assert.equal(captureApiCreditProviderAcceptanceSelection(full).summary.status, 'PREFLIGHT_PASS');
 for (const [stage, change] of [
  ['PROVIDER_PURCHASE', p => { p.offer.providerId = 'alternate.provider'; }],
  ['PROVIDER_STATE_CAPACITY', p => { p.funding.terms.totalUnits++; }],
  ['PROVIDER_PURCHASE', p => {
   p.funding.terms.totalUnits++;
   p.serviceStore.maxRequests = p.executionSetup.capacity = p.funding.terms.totalUnits;
  }],
  ['PROVIDER_PURCHASE', p => { p.funding.terms.expiresAt++; }],
  ['PROVIDER_PURCHASE', p => {
   p.transport.bind.port = 4445;
   p.transport.origin = 'https://127.0.0.1:4445';
   p.funding.resourceUrl = p.funding.resourceUrl.replace(':4443', ':4445');
  }],
  ['PROVIDER_WIRE_LIMITS', p => { p.transport.limits.maxHeaderCount = 4; }],
  ['PROVIDER_WIRE_LIMITS', p => { p.transport.limits.maxHeaderBytes = 1024; }],
 ]) {
  const altered = structuredClone(provider);
  change(altered);
  const providerProfile = canonicalJson(altered);
  assert.throws(() => captureApiCreditProviderAcceptanceSelection({ ...full, providerProfile }), { stage });
  await assert.rejects(prepareLinuxRpcFixture({ ...compact, providerProfile }));
 }
}

check('linux-clean-rpc-selection-refuses-wrong-ports-and-unused-or-reordered-reads', async () => {
 const { selected, provider, buyer, commands, inclusion, compact } = await rpcPreparationFixture();
 await checkFundingAgreement(compact, buyer.configuration.serviceOptions.deadlineMs);
 await checkProviderAgreement(compact, provider);
 const inputs = await cleanFixtureInputs(compact);
 const originalFunding = JSON.parse(commands[1].input.originalGrantQueryProfile).originalFunding;
 const initial = { runProfile: inputs.runProfile, providerProfile: inputs.providerProfile,
  originalFunding: canonicalJson(originalFunding), inclusion: inputs.inclusion };
 await checkRequestPlanRefusals(initial, inputs.serviceOriginals);
 await checkRecoveryStorage(initial, compact, inputs);
 await checkStorageLayout(initial, compact, inputs);
 await checkCompactProviderLimits(initial, compact, inputs);
 for (const [field, change] of [
  ['runProfile', b => { b.loopbackRead.port = provider.transport.bind.port; }],
  ['runProfile', b => { b.loopbackRead.port = selected.providerPort; }],
  ['providerProfile', p => { p.chain.rpcUrl = 'ws://127.0.0.1:' + p.transport.bind.port + '/'; }],
  ['providerProfile', p => { p.transport.limits.maxRequestStarts = 108; }],
 ]) {
  const candidate = { ...initial };
  edit(candidate, field, change);
  await assert.rejects(planLinuxCleanGrant(candidate));
  await assert.rejects(prepareLinuxRpcFixture({ ...compact, [field]: candidate[field] }));
  await assert.rejects(prepareLinuxCleanFixtures({ ...inputs, [field]: candidate[field] }));
 }
 // The prior fixture has consistent buyer, service and recovery IDs from
 // another purchase. The common ID alone cannot select this grant.
 const stale = await fixture();
 const { commands: oldFrames, runReplies: oldReplies, ...oldProfiles } = stale;
 assert.ok(oldFrames.startsWith(compact.fundingCommands));
 assert.ok(oldReplies.startsWith(inputs.fundingReplies));
 assert.equal(capture(stale).summary.status, 'PREFLIGHT_PASS');
 await assert.rejects(prepareLinuxCleanFixtures({ ...oldProfiles, ...buyerTranscriptSelection(stale),
  inclusion: compact.inclusion, rpcCycle: compact.rpcCycle }), /SELECTED_GRANT_MISMATCH/u);
 // Measured on the same request set using the observer prediction path.
 const withCapacity = bytes => {
  const limited = { ...inputs };
  edit(limited, 'providerProfile', p => { p.serviceStore.maxStateBytes = bytes; });
  for (const key of ['recoveryProfile', 'ledgerProfile']) {
   edit(limited, key, p => { p.backendOptions.limits.maxStateBytes = bytes; });
  }
  return limited;
 };
 await prepareLinuxCleanFixtures(withCapacity(169240));
 await assert.rejects(prepareLinuxCleanFixtures(withCapacity(169239)), /FIXTURE_PROVIDER_STATE_CAPACITY/u);
 const otherActivation = JSON.parse(inputs.providerActivation);
 otherActivation.argument.observerFileName = 'funding-observer-' + '0'.repeat(64) + '.sqlite';
 for (const change of [
  { providerActivation: canonicalJson(otherActivation) },
  { offerRefusalProfile: canonicalJson({ offerRefusalVersion: 1, offerVersion: provider.offer.offerVersion }) },
  { inclusion: canonicalJson({ ...inclusion, momentumHeight: inclusion.momentumHeight + 1 }) },
  { serviceOriginals: canonicalJson(JSON.parse(inputs.serviceOriginals).slice(1)) },
  { commands: inputs.fundingCommands },
  { runReplies: inputs.fundingReplies },
  { credential: 'unexpected' },
 ]) await assert.rejects(prepareLinuxCleanFixtures({ ...inputs, ...change }));
 const large = JSON.parse(compact.rpcCycle);
 large.transcript['/rpc/first'][0].result.data = 'x'.repeat(850000);
 await assert.rejects(prepareLinuxRpcFixture({ ...compact, rpcCycle: canonicalJson(large) }), /RPC_CYCLE/);
 const differentPins = structuredClone(commands.slice(0, 4));
 differentPins[2].input.expectedPins = {};
 const swapped = compact.fundingCommands.trimEnd().split('\n');
 [swapped[1], swapped[2]] = [swapped[2], swapped[1]];
 for (const changed of [
  { providerProfile: canonicalJson({ ...provider, applicationMode: 'RECORDED' }) },
  { fundingCommands: differentPins.map(command => canonicalJson(command) + '\n').join('') },
  { unexpected: 'extra' },
  { rpcCycle: compact.rpcCycle + '\n' },
  { rpcCycle: canonicalJson(selected) },
  { inclusion: canonicalJson({ ...inclusion, momentumHeight: inclusion.momentumHeight + 1 }) },
  { fundingCommands: compact.fundingCommands.trimEnd() },
  { fundingCommands: swapped.join('\n') + '\n' },
 ]) await assert.rejects(prepareLinuxRpcFixture({ ...compact, ...changed }));
 for (const mutate of [
  fixture => fixture.buyerPort++,
  fixture => fixture.providerPort++,
  fixture => fixture.providerPort = fixture.buyerPort,
  fixture => fixture.transcript['/rpc/first'][0].params.push(1),
  fixture => fixture.transcript['/rpc/account'].push(fixture.transcript['/rpc/account'][0]),
  fixture => fixture.transcript['/rpc/second'].reverse(),
 ]) {
  const changed = structuredClone(selected);
  mutate(changed);
  await assert.rejects(checkCleanFundingRpcSelection(canonicalJson(changed), buyer, provider, commands, inclusion));
 }
});

check('linux-clean-rpc-selection-refuses-published-bytes-drift-and-another-observer-position', async () => {
 const { selected, provider, buyer, commands, inclusion } = await rpcSelectionFixture();
 for (const mutate of [
  rows => rows.find(row => row.method === 'ledger.publishRawTransaction').params[0].amount = '0',
  rows => rows.find(row => row.method === 'ledger.getAccountBlockByHash').result = { ...rows.at(-1).result },
  rows => rows.at(-1).result.confirmationDetail.momentumHeight++,
  rows => rows.at(-1).result.confirmationDetail.momentumHash = '0'.repeat(64),
  rows => rows.push(rows.find(row => row.method === 'ledger.publishRawTransaction')),
 ]) {
  const changed = structuredClone(selected);
  mutate(changed.transcript['/']);
  await assert.rejects(checkCleanFundingRpcSelection(canonicalJson(changed), buyer, provider, commands, inclusion));
 }
});

check('linux-clean-provider-reads-require-both-ready-sessions-and-the-second-hash-lookup', async () => {
 const { selected, provider, buyer, commands, inclusion } = await rpcSelectionFixture();
 for (const mutate of [
  rows => rows.splice(0, 7),
  rows => rows.filter(row => row.method === 'stats.syncInfo').at(-1).result.state = 1,
  rows => rows.filter(row => row.method === 'ledger.getMomentumsByHeight').at(-1).result.list[0].hash = '6'.repeat(64),
  rows => rows.splice(rows.findIndex(row => row.method === 'ledger.getAccountInfoByAddress') + 1, 1),
  rows => rows.find(row => row.method === 'ledger.getAccountInfoByAddress').result.accountHeight--,
  rows => Object.values(rows.find(row => row.method === 'ledger.getAccountInfoByAddress').result.balanceInfoMap)[0].balance = '0',
  rows => rows.splice(rows.findIndex(row => row.method === 'ledger.subscribe'), 1),
  rows => rows.push(structuredClone(rows.at(-1))),
 ]) {
  const changed = structuredClone(selected);
  mutate(changed.transcript['/']);
  await assert.rejects(checkCleanFundingRpcSelection(canonicalJson(changed), buyer, provider, commands, inclusion));
 }
});

check('linux-clean-provider-keeps-polling-the-selected-hash-until-inclusion', async () => {
 const { selected, provider, buyer, commands, inclusion, compact } = await rpcPreparationFixture();
 const rows = selected.transcript['/'];
 const last = rows.at(-1);
 rows.splice(rows.length - 1, 0, { ...last, result: null }, { ...last, result: { ...last.result, confirmationDetail: null } });
 const funding = buyer.configuration.fundingOptions;
 funding.deadlineMs = 3000;
 funding.fundingTransportOptions.requestDeadlineMs = 2500;
 Object.assign(provider.transport.limits, { requestResponseDeadlineMs: 2300, idleSocketDeadlineMs: 2300, closeGraceMs: 3000 });
 const observation = await checkCleanFundingRpcSelection(canonicalJson(selected), buyer, provider, commands, inclusion);
 assert.equal(observation.providerLookupCalls, 5);
 assert.equal(observation.providerConfirmedLookups, 1);
 assert.equal(observation.expectedRpcCalls['/'], 22);
 const cycle = JSON.parse(compact.rpcCycle);
 cycle.transcript['/'] = rows;
 const built = await prepareLinuxRpcFixture({ ...compact, rpcCycle: canonicalJson(cycle),
  runProfile: canonicalJson(buyer), providerProfile: canonicalJson(provider) });
 assert.equal(built.rpcFixture, canonicalJson(selected));
 assert.equal(built.expectedRpcCalls['/'], 22);
});

check('linux-clean-poll-delays-must-fit-every-funding-deadline', async () => {
 const { selected, provider, buyer, commands, inclusion } = await rpcPreparationFixture();
 const rows = selected.transcript['/'];
 const last = rows.at(-1);
 rows.splice(-1, 0, { ...last, result: null }, { ...last, result: { ...last.result, confirmationDetail: null } });
 const text = canonicalJson(selected);
 const check = () => checkCleanFundingRpcSelection(text, buyer, provider, commands, inclusion);
 await assert.rejects(check(), /FIXTURE_PROVIDER_POLL_BUDGET/);

 // Exercise the application loop with in-memory lookups and no real timers.
 const polls = rows.slice(-3), delays = [];
 const confirmed = await waitForMomentumInclusion({
  lookup: async () => polls.shift().result, initialObserved: null,
  timeoutSeconds: provider.funding.terms.requirement.maxTimeoutSeconds,
  wake: { wait: async ms => { delays.push(ms); } },
 });
 assert.equal(confirmed, last.result);
 assert.deepEqual(delays, [1000, 1000]);
 const delay = delays[0] + delays[1];
 const funding = buyer.configuration.fundingOptions;
 const ingress = provider.transport.limits;
 const limits = [[funding, 'deadlineMs'], [funding.fundingTransportOptions, 'requestDeadlineMs'],
                 [ingress, 'requestResponseDeadlineMs'], [ingress, 'idleSocketDeadlineMs']];
 for (const [owner, key] of limits) owner[key] = delay + 1;
 ingress.closeGraceMs = 3000;
 assert.equal((await check()).providerLookupCalls, 5);
 for (const [owner, key] of limits) {
  owner[key] = delay;
  await assert.rejects(check(), /FIXTURE_PROVIDER_POLL_BUDGET/);
  owner[key] = delay + 1;
 }
});

check('linux-owned-rpc-keeps-the-transcript-closed-after-its-last-declared-reply', async () => {
 const { selected } = await rpcSelectionFixture();
 const tokenStandard = 'zts1synthetic';
 selected.transcript['/'].push({ method: 'embedded.token.getByZts', params: [tokenStandard],
  result: { tokenStandard } });
 const text = canonicalJson(selected);
 const rpc = createApiCreditLinuxRpcFixture(text, createHash('sha256').update(text).digest('hex'));
 for (const [route, steps] of Object.entries(selected.transcript)) {
  for (const [id, step] of steps.entries()) {
   const reply = JSON.parse(rpc.reply(route, canonicalJson({
    jsonrpc: '2.0', id, method: step.method, params: step.params,
   })));
   if (Object.hasOwn(step, 'error')) {
    assert.deepEqual(reply, { jsonrpc: '2.0', id, error: { code: -32601, message: 'Fixture method unavailable' } });
   } else {
    assert.deepEqual(reply, { jsonrpc: '2.0', id, result: step.result });
   }
  }
 }
 assert.equal(rpc.inspect().complete, true);
 assert.throws(() => rpc.reply('/rpc/first', canonicalJson({
  jsonrpc: '2.0', id: 'extra', method: 'ledger.getFrontierMomentum', params: [],
 })));
 assert.equal(rpc.inspect().complete, false);
 assert.equal(rpc.inspect().refused, true);
});

check('linux-clean-rpc-selection-requires-a-separate-service-port-and-the-original-checkpoint', async () => {
 const { selected, provider, buyer, commands, inclusion } = await rpcSelectionFixture();
 const text = canonicalJson(selected);
 for (const port of [selected.buyerPort, selected.providerPort]) {
  const changed = structuredClone(provider);
  changed.transport.bind.port = port;
  await assert.rejects(checkCleanFundingRpcSelection(text, buyer, changed, commands, inclusion));
 }
 await assert.rejects(checkCleanFundingRpcSelection(text, buyer, provider, commands,
  { ...inclusion, transactionHash: '0'.repeat(64) }));
 assert.throws(() => createApiCreditLinuxRpcFixture(text, '0'.repeat(64)));
});

function rpcSessionData(selected) {
 const text = canonicalJson(selected);
 const sha = createHash('sha256').update(text).digest('hex');
 const rpc = createApiCreditLinuxRpcFixture(text, sha);
 const frames = [], writes = [];
 let aborted = 0;
 const session = createApiCreditLinuxRpcSession(rpc, line => frames.push(line), () => { aborted++; });
 function serve() {
  for (const [route, steps] of Object.entries(selected.transcript)) {
   for (const [id, step] of steps.entries()) {
    const request = canonicalJson({ jsonrpc: '2.0', id, method: step.method, params: step.params });
    session.respond(route, request, (reply, done) => writes.push({ route, reply, done }));
   }
  }
 }
 return { session, serve, frames, writes, rpc, sha, aborted: () => aborted };
}

check('linux-owned-rpc-awaits-both-transports-and-the-control-eof', async () => {
 const { selected } = await rpcSelectionFixture();
 const { session, serve, frames, writes, rpc, sha, aborted } = rpcSessionData(selected);
 session.ready();
 serve();
 assert.equal(writes.length, 85);
 assert.equal(writes.filter(w => w.route === '/').length, 20);
 assert.equal(rpc.inspect().complete, true);
 const delayed = writes.splice(writes.findIndex(w => w.route === '/rpc/account'), 1)[0];
 for (const { done } of writes.reverse()) done();
 assert.deepEqual(frames, [canonicalJson({ status: 'LOOPBACK_RPC_READY', fixtureSha256: sha }) + '\n']);
 delayed.done();
 assert.equal(frames[1], canonicalJson({ status: 'LOOPBACK_RPC_FUNDING_MATCHED',
  ...rpc.inspect(), pendingReplies: 0 }) + '\n');
 assert.equal(frames.length, 2);
 assert.equal(session.terminal(false).complete, false);
 session.close();
 assert.equal(aborted(), 0);
 assert.deepEqual(session.terminal(false), { ...rpc.inspect(), status: 'LOOPBACK_RPC_TRANSCRIPT_MATCHED' });
 assert.equal(session.terminal(true).complete, false);
});

check('linux-owned-rpc-retains-unknown-after-a-partial-or-failed-write', async () => {
 const { selected } = await rpcSelectionFixture();
 for (const failure of ['closed', 'failed', 'duplicate']) {
  const { session, serve, frames, writes, aborted } = rpcSessionData(selected);
  session.ready();
  serve();
  const last = writes.pop();
  for (const { done } of writes) done();
  if (failure === 'closed') session.close();
  if (failure === 'duplicate') writes[0].done();
  last.done(failure === 'failed' ? new Error('declared failure') : undefined);
  if (failure !== 'closed') session.close();
  assert.equal(aborted(), failure === 'closed' ? 0 : 1);
  assert.equal(frames.length, 1);
  assert.equal(session.terminal(false).status, 'LOOPBACK_RPC_UNKNOWN');
  assert.equal(session.terminal(false).complete, false);
 }
});

check('linux-owned-rpc-refuses-input-outside-the-ready-interval', async () => {
 const { selected } = await rpcSelectionFixture();
 for (const phase of ['starting', 'early-close', 'extra']) {
  const { session, serve, frames, writes, aborted } = rpcSessionData(selected);
  if (phase !== 'starting') session.ready();
  if (phase !== 'early-close') {
   serve();
   if (phase === 'extra') {
    for (const { done } of writes) done();
    serve();
   }
  }
  session.close();
  assert.equal(writes.length, phase === 'extra' ? 85 : 0);
  assert.equal(frames.length, phase === 'starting' ? 0 : phase === 'early-close' ? 1 : 2);
  assert.equal(aborted(), phase === 'early-close' ? 0 : 1);
  assert.equal(session.terminal(false).complete, false);
 }
});

export async function runLinuxOfferRefusalBehavior(){
 const cases=[];try{for(const {id,fn}of checks){try{await fn();cases.push({id,status:'PASS'});}catch{cases.push({id,status:'FAIL'});}}}
 finally{await closeApiCreditOperatorDataFixtures();}
 return {qualification:'G1_LINUX_PUBLIC_OFFER_REFUSAL_DATA',passed:cases.filter(c=>c.status==='PASS').length,failed:cases.filter(c=>c.status==='FAIL').length,cases,nativeExecutions:0,SDK:0,SQLite:0,keys:0,signatures:0,sockets:0,nonceSearches:0,nodeChildren:0,actualPrepare:0};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){const r=await runLinuxOfferRefusalBehavior();process.stdout.write(JSON.stringify(r)+'\n');if(r.failed)process.exitCode=1;}
