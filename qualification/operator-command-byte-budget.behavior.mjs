import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { apiCreditOperatorDataFixtures as operators, closeApiCreditOperatorDataFixtures } from './api-credit-operator.behavior.mjs';
import { purchaseExpectationFixture } from './api-credit-purchase-expectation.fixture.mjs';
import { purchasedGrantHandoffFixture } from './purchased-grant-handoff.fixture.mjs';
import { providerHistory } from './api-credit-recorded-result-inspection.fixture.mjs';
import { firstServiceRecoveryProfile, recordedResultFixture } from './api-credit-recorded-result.fixture.mjs';
import { canonicalJson } from '../src/canonical.js';
import { prepareApiCreditRefusedServiceRecoveryInputs as refusedHistory,
 prepareApiCreditStoppedServiceRecoveryInputs as stoppedHistory } from '../src/api-credit-prepare-service-recovery.js';
import { captureApiCreditServiceCommand, captureApiCreditServiceReplayCommand } from '../src/api-credit-service-command.js';
import { readApiCreditOperatorByteFloors, decodeNonDpApiCreditOperatorBootstrap, captureApiCreditFundingFrameByteFloor, captureApiCreditOperatorCommandByteFloor as floor, decodeApiCreditOperatorBootstrap as decode } from '../src/api-credit-operator-bootstrap.js';
import { captureBuyerOriginalFundingCommandLimits as legacyLimits, encodeBuyerApiCreditCommand as encode,
 encodeBuyerApiCreditCommandResult as reply } from '../src/buyer-original-funding-command.js';
import { createBuyerApiCreditFundingCommandSession as session,
 matchesBuyerApiCreditServiceRefusal } from '../src/buyer-original-funding-command-session.js';
import { createBuyerApiCreditCommandLineChannel as channel } from '../src/buyer-command-line-channel.js';

// Actual bootstrap/coordinator, codecs, channel/session, product and reference
// ledger. Key, funding, grant, history, file and native ports are declared DATA.
const F=Object.freeze,checks=[];
const check=(id,run)=>checks.push({id,run});
const selectedFloor=d=>floor(d.paymentRequiredHeader,d.configuration.storeOptions.custodyPolicy.serviceResourceUrl);
function selectedBudget(d) {
 const p = decode(canonicalJson({ ...d, limits: {} }));
 try { return readApiCreditOperatorByteFloors(p); }
 finally { p.release(); }
}
function padCa(d, count) {
 d.publicCaPem = d.publicCaPem.replace('-----END', 'a'.repeat(count) + '-----END');
}
async function minimumLookupFrames() {
 const f = purchasedGrantHandoffFixture(), d = operators.publicData();
 try {
  const profile = structuredClone(f.d.profile);
  const challenge = { paymentRequiredHeader: d.paymentRequiredHeader };
  const originalPayment = { resourceUrl: profile.originalPayment.resourceUrl, expectedPins: {},
   serializedCheckpoint: canonicalJson({ originalBytes: { paymentRequirements: d.paymentRequiredHeader } }) };
  profile.originalPayment = originalPayment;
  profile.originalFunding.chainProfile.chainIdentifier = '1';
  profile.query.requestId = 'a';
  // Invalid text with the wire widths required by the provider. Only the
  // two values appear in this frame, without an outer authorization header.
  Object.assign(profile.query.proof, { requestId: 'a', publicKey: '.'.repeat(43), signature: '.'.repeat(86) });
  profile.transport = { caBase64: Buffer.from(d.publicCaPem).toString('base64'),
   requestDeadlineMs: 1, handshakeDeadlineMs: 1, closeGraceMs: 1 };
  const size = (operation, input) => Buffer.byteLength(encode({ version: 1, id: 'a', operation, input }));
  const frames = [
   size('prepare', { challenge }),
   size('commit', { expectedPins: {}, originalGrantQueryProfile: canonicalJson(profile) }),
   size('submitFunding', { expectedPins: {} }),
   size('handoff', { originalPayment, selectedGrantId: 'grant_' + 'b'.repeat(64), ...challenge }),
  ];
  // For the second check start from the actual fixture checkpoint. At
  // prepare, only the public envelope and the widths of four hashes and
  // the transaction signature are counted inside the payment payload.
  const { serializedCheckpoint, expectedPins, paymentPayload } = f.h.packet;
  const checkpoint = JSON.parse(serializedCheckpoint);
  const envelope = canonicalJson({ ...paymentPayload, payload: {} });
  checkpoint.originalBytes.paymentPayload = Buffer.from(envelope + '.'.repeat(4 * 64 + 88)).toString('base64');
  profile.originalPayment = { ...originalPayment, expectedPins, serializedCheckpoint: canonicalJson(checkpoint) };
  const commit = size('commit', { expectedPins, originalGrantQueryProfile: canonicalJson(profile) });
  return { line: frames[1] - 1, input: frames.reduce((a, b) => a + b, 0), prepareLine: commit - 1 };
 } finally { await f.cleanup(); }
}
check('operator-byte-budget-selected-query-matches-the-nested-commit-encoder', async () => {
 const expected = await minimumLookupFrames(), { funding } = selectedBudget(operators.publicData());
 assert.equal(funding.minimumLineBytes, expected.line);
 assert.equal(funding.minimumInputBytes, expected.input);
});
check('lookup-proof-line-and-total-are-required-before-credentials', async () => {
 const expected = await minimumLookupFrames();
 const d = operators.publicData();
 const input = selectedFloor(d).minimumInputBytes
  - captureApiCreditFundingFrameByteFloor(d.paymentRequiredHeader).minimumInputBytes + expected.input;
 const limits = { maxLineBytes: expected.line, maxInputBytes: input };
 for (const name of Object.keys(limits)) {
  const op = operators.declaredOperator({ edit: profile => {
   profile.limits = { ...limits, [name]: limits[name] - 1 };
  } });
  assert.equal((await op.start()).status, 'BOOTSTRAP_REFUSED');
  assert.deepEqual(op.trace, ['profile', 'inputs-close']);
  assert.equal(op.calls.key + op.calls.session + op.calls.host, 0);
 }
 for (const nonDp of [false, true]) {
  const profile = operators.publicData();
  profile.limits = limits;
  const selected = boundarySelection(profile, nonDp);
  try {
   const { command } = readApiCreditOperatorByteFloors(selected);
   assert.equal(command.minimumLineBytes, expected.line);
   assert.equal(command.minimumInputBytes, input);
  } finally { selected.release(); }
 }
});
function setLookupWindow(d, deadlineMs) {
 const service = d.configuration.serviceOptions;
 service.deadlineMs = deadlineMs;
 Object.assign(service.transportOptions, { requestDeadlineMs: 1, handshakeDeadlineMs: 1, closeGraceMs: 1 });
}
check('impossible-lookup-window-stops-before-credentials', async () => {
 const op = operators.declaredOperator({ edit: d => setLookupWindow(d, 1) });
 assert.equal((await op.start()).status, 'BOOTSTRAP_REFUSED');
 assert.deepEqual(op.trace, ['profile', 'inputs-close']);
 assert.equal(op.calls.key + op.calls.session + op.calls.host, 0);
 assert.ok(op.profile.every(byte => byte === 0));
});
check('lookup-window-includes-close-but-keeps-the-handshake-inside-the-request', () => {
 for (const nonDp of [false, true]) {
  const short = operators.publicData();
  setLookupWindow(short, 1);
  assert.throws(() => boundarySelection(short, nonDp), /API_CREDIT_OPERATOR_BOOTSTRAP/);
  const exact = operators.publicData();
  setLookupWindow(exact, 2);
  boundarySelection(exact, nonDp).release();
 }
});
check('operator-byte-budget-counts-padded-ca-once-and-keeps-only-sizes', () => {
 const d = operators.publicData(), p = decode(canonicalJson(d));
 const read = readApiCreditOperatorByteFloors;
 try {
  const b = read(p);
  assert.ok(Object.isFrozen(b));
  for (const row of Object.values(b)) {
   assert.ok(Object.isFrozen(row));
   for (const n of Object.values(row)) assert.ok(typeof n === 'boolean' || Number.isSafeInteger(n));
  }
  assert.throws(() => read({ ...p }));
  assert.throws(() => read(p, 1));
  const width = d => Buffer.from(d.publicCaPem).toString('base64').length;
  for (const added of [1, 2, 3, 4]) {
   const larger = { ...d };
   padCa(larger, added);
   const measured = selectedBudget(larger);
   for (const key of ['command', 'funding']) {
    const delta = width(larger) - width(d);
    assert.equal(measured[key].minimumInputBytes, b[key].minimumInputBytes + delta);
    assert.equal(measured[key].minimumLineBytes, b[key].minimumLineBytes + delta);
    assert.equal(measured[key].minimumOutputBytes, b[key].minimumOutputBytes);
   }
  }
 } finally { p.release(); }
 assert.throws(() => read(p));
});
check('operator-byte-budget-oversized-lookup-ca-stops-before-credentials', async () => {
 const r = operators.declaredOperator({ edit: d => {
  padCa(d, 4096);
  d.limits = { maxLineBytes: 4096 };
  assert.ok(selectedFloor(d).minimumLineBytes < d.limits.maxLineBytes);
  assert.ok(Buffer.from(d.publicCaPem).toString('base64').length > d.limits.maxLineBytes);
  assert.ok(selectedBudget(d).funding.minimumLineBytes > d.limits.maxLineBytes);
 } });
 assert.equal((await r.start()).status, 'BOOTSTRAP_REFUSED');
 assert.deepEqual(r.trace, ['profile', 'inputs-close']);
 assert.ok(r.profile.every(byte => byte === 0));
});
function floorLimits(d){const b=selectedBudget(d).command;return{maxCommands:b.minimumCommands,maxLineBytes:b.minimumLineBytes,
 maxInputBytes:b.minimumInputBytes,maxOutputBytes:b.minimumOutputBytes,closeWaitMs:250};}
async function refused(edit){
 const r=operators.declaredOperator({edit:d=>{d.limits=floorLimits(d);edit(d.limits,selectedBudget(d).command);}}),v=await r.start();
 assert.equal(v.status,'BOOTSTRAP_REFUSED');assert.deepEqual(r.trace,['profile','inputs-close']);
 assert.equal(r.calls.key+r.calls.session+r.calls.host,0);assert.equal(r.calls.inputs,1);assert.ok(r.profile.every(b=>b===0));return{r,v};
}
check('operator-byte-budget-default-command-and-byte-caps-are-unchanged',()=>{
 const p=decode(canonicalJson(operators.publicData()));assert.deepEqual(p.limits,
  {maxCommands:128,maxLineBytes:262144,maxInputBytes:1048576,maxOutputBytes:1048576,closeWaitMs:250});p.release();
});
check('operator-byte-budget-floor-is-numeric-detached-and-does-not-expose-command-frames',()=>{
 const d=operators.publicData(),b=selectedFloor(d);assert.ok(Object.isFrozen(b));
 assert.equal(b.minimumCommands,106);assert.equal(b.distinctServiceRequests,100);assert.equal(b.exactReplays,1);assert.equal(b.lowerBoundOnly,true);
 for(const k of ['minimumLineBytes','minimumInputBytes','minimumOutputBytes'])assert.ok(Number.isSafeInteger(b[k])&&b[k]>256);
 for(const value of Object.values(b))assert.ok(typeof value==='number'||typeof value==='boolean');
 assert.equal(JSON.stringify(b).includes(d.paymentRequiredHeader),false);
});
check('operator-byte-budget-command-count-shortfall-is-refused-before-credentials',async()=>{await refused(l=>{l.maxCommands=105;});});
check('operator-byte-budget-line-shortfall-is-refused-before-credentials',async()=>{await refused((l,b)=>{l.maxLineBytes=b.minimumLineBytes-1;});});
check('operator-byte-budget-input-shortfall-is-refused-before-credentials',async()=>{await refused((l,b)=>{l.maxInputBytes=b.minimumInputBytes-1;});});
check('operator-byte-budget-output-shortfall-is-refused-before-credentials',async()=>{await refused((l,b)=>{l.maxOutputBytes=b.minimumOutputBytes-1;});});
check('operator-byte-budget-rejects-64-KiB-input-before-credentials',async()=>{
 await refused(l=>{l.maxLineBytes=65536;l.maxInputBytes=65536;l.maxOutputBytes=1048576;});
});
check('operator-byte-budget-rejects-40-KiB-output-before-credentials',async()=>{
 await refused(l=>{l.maxLineBytes=32768;l.maxInputBytes=1048576;l.maxOutputBytes=40960;});
});
check('operator-byte-budget-counts-the-minimum-execute-grammar-including-replay', () => {
 const d = operators.publicData(), b = selectedFloor(d);
 const grantId = 'grant_' + 'b'.repeat(64);
 // Enumerate the shortest distinct names. The first request has the
 // shortest possible replay. Give the longest service frames short IDs.
 const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
 const ids = Array.from({ length: 106 }, (_, i) => alphabet[i] ?? 'a' + alphabet[i - 62]);
 const commands = [...ids.slice(0, 4), ...ids.slice(4, -1).reverse(), ids.at(-1)];
 const replies = [];
 const challenge = { paymentRequiredHeader: d.paymentRequiredHeader };
 const originalPayment = { serializedCheckpoint: JSON.stringify({
  originalBytes: { paymentRequirements: d.paymentRequiredHeader },
 }), expectedPins: {} };
 const lines = [];
 const frame = (operation, input) => lines.push(encode({ version: 1, id: commands.shift(), operation, input }));
 frame('prepare', { challenge });
 frame('commit', { expectedPins: {}, originalGrantQueryProfile: canonicalJson({ originalPayment }) });
 frame('submitFunding', { expectedPins: {} });
 frame('handoff', { originalPayment, selectedGrantId: grantId, paymentRequiredHeader: d.paymentRequiredHeader });
 let first;
 for (const requestId of [...ids.slice(0, 100), ids[0]]) {
  const originalRequestJson = JSON.stringify({ modelVersion: 1, grantId, requestId, method: 'POST',
   routeId: 'service-credit.execute.v1',
   canonicalBodyDigest: 'sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
   selectedContentType: 'application/json', maxCostUnits: 1 });
  // Invalid placeholder text of the required encoded lengths. Exercise
  // only the local metadata parser and command encoder.
  const metadata = JSON.stringify({ grantId, maxCostUnits: 1, proofVersion: 1,
   publicKey: '.'.repeat(43), requestId, signature: '.'.repeat(86) });
  const replayed = replies.length === 100;
  const service = replayed ? captureApiCreditServiceReplayCommand(first, commands.shift())
   : captureApiCreditServiceCommand({ id: commands.shift(),
   serviceResourceUrl: d.configuration.storeOptions.custodyPolicy.serviceResourceUrl,
   originalRequestJson, authorizationHeader: 'ServiceCredit ' + Buffer.from(metadata).toString('base64url'),
   maxLineBytes: b.minimumLineBytes });
  first ??= service;
  lines.push(service.line);
  replies.push(reply(service.command, F({ apiCreditServiceResultVersion: 1, grantId, requestId,
   responseJson: '{"ok":true,"resultCode":"x"}', resultCode: 'x', replayed,
   source: 'LOCAL_RECORDED_RESPONSE', newDispatchRequested: !replayed,
   authority: 'NONE', serviceDelivery: 'NOT_ESTABLISHED' })));
 }
 frame('close', {});
 assert.equal(commands.length, 0);
 assert.equal(lines.length, 106);
 assert.equal(Buffer.byteLength(lines.join('')), b.minimumInputBytes);
 const funding = captureApiCreditFundingFrameByteFloor(d.paymentRequiredHeader);
 // Measure the four mandatory replies independently of the bootstrap.
 const transactionHash = 'c'.repeat(64);
 const packet = F({ transactionHash, serializedCheckpoint: originalPayment.serializedCheckpoint,
  expectedPins: F({}), pair: F({ challenge: F(challenge) }) });
 const fundingReplies = [
  F({ phase: 'AWAITING_INDEPENDENT_PINS', packet }),
  F({ phase: 'LOCAL_STORE_READBACK_MATCHED', transactionHash }),
  F({ phase: 'FUNDING_INTAKE_BOUND', fundingIntakeStatus: 'BOUND', transactionHash }),
  F({ phase: 'SERVICE_CLIENT_OPEN_ORIGINAL_RESTORED' }),
 ].map((value, i) => reply(JSON.parse(lines[i]), value));
 assert.equal(funding.minimumOutputBytes, Buffer.byteLength(fundingReplies.join('')));
 assert.equal(funding.minimumOutputBytes + Buffer.byteLength(replies.join('')), b.minimumOutputBytes);
 assert.equal(Math.max(funding.minimumLineBytes, ...lines.concat(replies).map(line => Buffer.byteLength(line) - 1)),
  b.minimumLineBytes);
});

check('operator-byte-budget-issued-receipts-include-both-code-copies-and-replay', async () => {
 const purchase = purchaseExpectationFixture(e => { e.offer.costPolicyId = 'execution-receipt-unit-v1'; });
 function select(d, delta) {
  d.paymentRequiredHeader = purchase.paymentRequiredHeader;
  d.purchaseExpectationJson = purchase.purchaseExpectationJson;
  d.limits = floorLimits(d);
  // Replace the shortest identifier with a 71-character receipt in both
  // the result and the embedded response, including the replay.
  assert.equal(d.limits.maxOutputBytes, selectedFloor(d).minimumOutputBytes + 2 * (71 - 1) * 101);
  d.limits.maxOutputBytes += delta;
 }
 const d = operators.publicData();
 select(d, 0);
 const prepared = decode(canonicalJson(d));
 try {
  assert.deepEqual(prepared.limits, d.limits);
  assert.equal(prepared.product.purchase.costPolicyId, 'execution-receipt-unit-v1');
 } finally { prepared.release(); }
 const r = operators.declaredOperator({ edit: d => select(d, -1) });
 const result = await r.start();
 assert.equal(result.status, 'BOOTSTRAP_REFUSED');
 assert.deepEqual(r.trace, ['profile', 'inputs-close']);
 assert.equal(r.calls.key + r.calls.session + r.calls.host, 0);
 assert.ok(r.profile.every(byte => byte === 0));
});
check('operator-byte-budget-exact-floors-pass-keyless-admission-only',()=>{
 const d=operators.publicData();d.limits=floorLimits(d);const p=decode(canonicalJson(d));
 assert.deepEqual(p.limits,d.limits);assert.equal(p.product.nativeAcceptance,'NOT_ESTABLISHED');p.release();
});
check('operator-byte-budget-explicit-larger-caps-are-preserved-without-padding',()=>{
 const d=operators.publicData();d.limits={maxCommands:120,maxLineBytes:262144,maxInputBytes:2097152,maxOutputBytes:2097152,closeWaitMs:500};
 const p=decode(canonicalJson(d));assert.deepEqual(p.limits,d.limits);p.release();
});
check('operator-byte-budget-does-not-change-small-generic-command-selections',()=>{
 const l={maxCommands:1,maxLineBytes:256,maxInputBytes:256,maxOutputBytes:256,closeWaitMs:1};assert.deepEqual(legacyLimits(l),l);
});
check('operator-byte-budget-valid-coordinator-keeps-the-existing-acquisition-order',async()=>{
 const r=operators.declaredOperator(),v=await r.start();assert.equal(v.status,'CLOSED');
 assert.deepEqual(r.trace,['profile','credential','key','session','host','inputs-close']);
 assert.equal(r.selectedLimits.maxInputBytes,1048576);assert.equal(r.selectedLimits.maxOutputBytes,1048576);
 assert.equal(r.calls.key,1);assert.equal(r.calls.session,1);assert.equal(r.calls.host,1);
});
check('operator-byte-budget-selected-limits-drive-the-actual-100-call-and-replay-data-session',async()=>{
 const r=recordedResultFixture(),h=r.h;let actualLimits;
 const operator=operators.declaredOperator({
  edit:d=>{d.limits={maxCommands:106};},
  openSession:o=>{
   assert.equal(o.data.paymentRequiredHeader,h.f.input.challenge.paymentRequiredHeader);actualLimits=o.selectedLimits;
   o.selection.release();o.session=session({client:r.root,channel:channel({input:h.input,output:h.output,limits:actualLimits}),limits:actualLimits});
   h.owner=o.session;return Promise.resolve(o.session);
  },
  host:()=>h.startFunding(()=>{
   const c=[];for(let i=0;i<100;i++)c.push({version:1,id:'service.'+i,operation:'submitService',input:r.request('item.'+i)});
   c.push({version:1,id:'replay',operation:'replayService',input:r.request('item.0')},{version:1,id:'close',operation:'close',input:{}});
   h.input.write(c.map(v=>encode(v,actualLimits.maxLineBytes)).join(''));
  }),
 });
 try{
  const result=await operator.start();assert.equal(result.status,'CLOSED');assert.equal(result.exitCode,0);
  const values=h.replies.slice(4);assert.equal(values[100].operation,'replayService');assert.equal(values.length,101);assert.equal(h.replies.length,105);
  assert.equal(values[0].result.responseJson,values[100].result.responseJson);assert.equal(values[100].result.replayed,true);
  assert.deepEqual([h.counts.funding,h.counts.grants,r.submissions,r.reserves,r.begins,r.completes],[1,1,100,100,100,100]);
  assert.equal(h.model.getGrant(h.grant.grantId).consumedUnits,100);assert.equal(operator.calls.key,1);assert.equal(operator.calls.session,1);
  assert.deepEqual(actualLimits,{maxCommands:106,maxLineBytes:262144,maxInputBytes:1048576,maxOutputBytes:1048576,closeWaitMs:250});
 }finally{await r.cleanup();}
});
check('operator-byte-budget-counts-the-selected-challenge-in-the-command-and-checkpoint-fields',()=>{
 const d=operators.publicData(),a=selectedFloor(d),header=d.paymentRequiredHeader+'AAAA';
 const b=floor(header,d.configuration.storeOptions.custodyPolicy.serviceResourceUrl);
 assert.equal(b.minimumInputBytes-a.minimumInputBytes,16);assert.equal(b.minimumOutputBytes-a.minimumOutputBytes,8);
});
check('operator-byte-budget-service-resource-growth-is-charged-to-all-101-service-inputs',()=>{
 const d=operators.publicData(),u=d.configuration.storeOptions.custodyPolicy.serviceResourceUrl,a=floor(d.paymentRequiredHeader,u),b=floor(d.paymentRequiredHeader,u+'/abcd');
 assert.equal(b.minimumInputBytes-a.minimumInputBytes,101*5);assert.equal(b.minimumOutputBytes,a.minimumOutputBytes);
});
check('operator-byte-budget-refusal-exposes-only-sanitized-status',async()=>{
 const {r,v}=await refused((l,b)=>{l.maxOutputBytes=b.minimumOutputBytes-1;});const text=JSON.stringify(v);
 assert.equal(text.includes(r.data.paymentRequiredHeader),false);assert.equal(text.includes(r.data.configuration.storeOptions.databasePath),false);
 assert.equal(v.automaticRetry,false);assert.equal(v.sessionAccepted,false);
});
check('operator-byte-budget-wrong-arity-and-proxy-string-inputs-have-no-hooks',()=>{
 const d=operators.publicData(),u=d.configuration.storeOptions.custodyPolicy.serviceResourceUrl;let hooks=0;
 const p=new Proxy({},{get(){hooks++;throw Error('unselected');},getPrototypeOf(){hooks++;throw Error('unselected');}});
 for(const run of [()=>floor(),()=>floor(d.paymentRequiredHeader),()=>floor(d.paymentRequiredHeader,u,'extra'),()=>floor(p,u),()=>floor(d.paymentRequiredHeader,p)])assert.throws(run);
 assert.equal(hooks,0);
});
check('operator-byte-budget-invalid-utf8-is-refused-without-a-wire-plan',()=>{
 const d=operators.publicData(),u=d.configuration.storeOptions.custodyPolicy.serviceResourceUrl;
 assert.throws(()=>floor('\ud800',u));assert.throws(()=>floor(d.paymentRequiredHeader,'\ud800'));
});
check('operator-byte-budget-existing-header-hard-bound-is-not-enlarged',()=>{
 const d=operators.publicData(),u=d.configuration.storeOptions.custodyPolicy.serviceResourceUrl;
 assert.equal(floor('A'.repeat(5464),u).lowerBoundOnly,true);assert.throws(()=>floor('A'.repeat(5465),u));
});
check('operator-byte-budget-a-larger-command-count-cannot-compensate-for-insufficient-bytes',async()=>{
 await refused((l,b)=>{l.maxCommands=128;l.maxInputBytes=b.minimumInputBytes-1;});
});

function boundarySelection(d, nonDp) {
 if (nonDp) {
  const options = d.configuration.fundingOptions;
  options.expectedPublicKey = options.materialOptions.publicKey;
  delete options.materialOptions;
  delete options.materialWaitMs;
 }
 return (nonDp ? decodeNonDpApiCreditOperatorBootstrap : decode)(canonicalJson(d));
}

// Replace the four minimum frames with their real encoded DATA sizes.
// Each long command ID leaves one more one-byte ID for later use.
function fundingPlan(r, d, submitId, handoffId) {
  const h = r.h;
  const packet = h.packet, expectedPins = packet.expectedPins;
  const command = (id, operation, input) => ({ version: 1, id, operation, input });
  const prepare = command('a', 'prepare', h.f.input);
  const commit = command('commit', 'commit', { expectedPins, originalGrantQueryProfile: r.d.text });
  const submit = command(submitId, 'submitFunding', { expectedPins });
  const originalPayment = { resourceUrl: h.f.resourceUrl, serializedCheckpoint: packet.serializedCheckpoint, expectedPins };
  const handoff = command(handoffId, 'handoff', { originalPayment, selectedGrantId: 'grant_' + '0'.repeat(64),
   paymentRequiredHeader: d.paymentRequiredHeader });
  const commands = [prepare, commit, submit, handoff];
  const extraShortIds = commands.filter(c => c.id.length > 1).length;
  const replies = [
   reply(prepare, F({ phase: 'AWAITING_INDEPENDENT_PINS', packet })),
   reply(commit, F({ phase: 'LOCAL_STORE_READBACK_MATCHED', transactionHash: packet.transactionHash })),
   reply(submit, F({ phase: 'FUNDING_INTAKE_BOUND', fundingIntakeStatus: 'BOUND', transactionHash: packet.transactionHash })),
   reply(handoff, F({ phase: 'SERVICE_CLIENT_OPEN_ORIGINAL_RESTORED' })),
  ];
  const { command: minimum, funding } = selectedBudget(d);
  d.limits = { maxCommands: 106, maxLineBytes: 16384,
   maxInputBytes: minimum.minimumInputBytes - funding.minimumInputBytes - extraShortIds
    + Buffer.byteLength(commands.map(c => encode(c)).join('')),
   maxOutputBytes: minimum.minimumOutputBytes - funding.minimumOutputBytes - extraShortIds
    + Buffer.byteLength(replies.join('')) };
  return { commands, replies, command };
}

// Only the prefix through submitFunding runs here, with a pipelined close.
async function fundingBoundary(change, { last = 'commit', inspectAfter, generic = false, nonDp = false, submitId = 'funding' } = {}) {
 const r = purchasedGrantHandoffFixture({ nonDp }), h = r.h, d = operators.publicData();
 h.root = r.root;
 let selection;
 try {
  const { commands, replies, command } = fundingPlan(r, d, submitId, 'b');
  const [prepare, commit, submit] = commands;
  change(d.limits);
  // Go through the actual reserved stream owner, including limit recapture.
  selection = boundarySelection(d, nonDp);
  assert.equal(selection.product.fundingResourceUrl, h.f.resourceUrl);
  const owner = await h.open(undefined, generic ? d.limits : selection.limits);
  const prefix = [prepare, commit, submit, command('end', 'close', {})];
  if (inspectAfter) prefix.splice(inspectAfter === 'prepare' ? 1 : 2, 0, command('i', 'inspect', {}));
  h.input.write(prefix.map(c => encode(c)).join(''));
  const admitted = last === 'submitFunding', committed = last !== 'prepare';
  if (admitted) await owner.run();
  else await assert.rejects(owner.run(), /run_unknown/);
  const view = owner.inspect();
  const count = commands.findIndex(c => c.operation === last) + 1;
  assert.equal(view.admittedOperations, count);
  assert.equal(view.fundingOutcomeUnknown, false);
  assert.equal(view.outputOutcomeUnknown, false);
  assert.equal(view.held, !admitted);
  assert.equal(view.currentOwnersClosed, true);
  assert.equal(r.root.inspect().grantQueryRecovery.commitClaimed, committed);
  assert.equal(r.retains, Number(committed));
  assert.equal(r.raw !== null, committed);
  assert.equal(r.queries + r.opens, 0);
  assert.equal(h.counts.funding, admitted ? 1 : 0);
  assert.equal(h.counts.grants, h.counts.funding);
  assert.equal(h.counts.handoffs + h.counts.executions, 0);
  const operations = prefix.slice(0, count + Number(!!inspectAfter)).map(c => c.operation);
  assert.deepEqual(h.replies.map(item => item.operation), operations);
  assert.equal(owner.retainedResult().operation, operations.at(-1));
  assert.equal(owner.retainedResult().writeCallbackCompleted, true);
  assert.equal(owner.retainedResult().line, canonicalJson(h.replies.at(-1)) + '\n');
  const actual = h.replies.filter(item => item.operation !== 'inspect').map(item => canonicalJson(item) + '\n');
  assert.deepEqual(actual, replies.slice(0, count));
 } finally {
  selection?.release();
  await r.cleanup();
 }
}
check('operator-commit-room-exact-prefix-retains-once-and-submits', () =>
 fundingBoundary(() => {}, { last: 'submitFunding', submitId: 'c' }));
check('operator-commit-room-short-input-keeps-the-prepare-reply', () =>
 fundingBoundary(l => { l.maxInputBytes--; }, { last: 'prepare', submitId: 'c' }));
check('operator-commit-room-short-output-keeps-the-prepare-reply', () =>
 fundingBoundary(l => { l.maxOutputBytes--; }, { last: 'prepare', submitId: 'c', nonDp: true }));
check('operator-commit-room-inspection-consumes-a-required-command', () =>
 fundingBoundary(l => { l.maxInputBytes = l.maxOutputBytes = 1048576; }, { last: 'prepare', inspectAfter: 'prepare' }));
check('operator-commit-room-counts-inspection-replies-with-spare-commands', () =>
 fundingBoundary(l => { l.maxCommands = 128; l.maxInputBytes = 1048576; }, { last: 'prepare', inspectAfter: 'prepare', nonDp: true }));
check('operator-commit-room-spare-capacity-admits-after-inspection', () =>
 fundingBoundary(l => { l.maxCommands++; l.maxInputBytes = l.maxOutputBytes = 1048576; },
  { last: 'submitFunding', inspectAfter: 'prepare', nonDp: true }));
check('operator-byte-budget-exact-remaining-prefix-admits-once-with-pipelined-close', () =>
 fundingBoundary(() => {}, { last: 'submitFunding' }));
check('operator-byte-budget-one-byte-short-of-handoff-and-service-input-stops-before-funding', () =>
 fundingBoundary(l => { l.maxInputBytes--; }));
check('operator-byte-budget-one-byte-short-of-bound-and-service-output-stops-before-funding', () =>
 fundingBoundary(l => { l.maxOutputBytes--; }, { nonDp: true }));
check('operator-byte-budget-an-inspection-cannot-consume-the-last-required-command', () =>
 fundingBoundary(l => { l.maxInputBytes = l.maxOutputBytes = 1048576; }, { inspectAfter: 'commit' }));
check('operator-byte-budget-inspection-output-counts-even-with-spare-command-slots', () =>
 fundingBoundary(l => { l.maxCommands = 128; l.maxInputBytes = 1048576; }, { inspectAfter: 'commit', nonDp: true }));
check('operator-byte-budget-generic-session-retains-its-independent-command-contract', () =>
 fundingBoundary(l => { l.maxOutputBytes--; }, { last: 'submitFunding', generic: true }));

// A three-byte handoff ID frees one short ID but consumes two extra bytes.
// Before BOUND the selection could still fit with a shorter handoff ID.
async function fundedHandoff(mode, nonDp = true) {
 const purchase = purchaseExpectationFixture(p => { p.offer.costPolicyId = 'execution-receipt-unit-v1'; });
 let executions = 0, sent = 0, selection;
 const r = purchasedGrantHandoffFixture({ nonDp, purchase, providerHistory,
  executeRequest: () => 'sha256:' + (++executions).toString(16).padStart(64, '0') });
 const { h, r: reader } = r, d = operators.publicData();
 h.root = r.root;
 try {
  d.paymentRequiredHeader = purchase.paymentRequiredHeader;
  d.purchaseExpectationJson = purchase.purchaseExpectationJson;
  const { commands, command } = fundingPlan(r, d, 'funding', 'use');
  const inspect = mode === 'commands' || mode === 'inspection' || mode === 'spare';
  if (mode === 'input') d.limits.maxInputBytes--;
  if (mode === 'output') d.limits.maxOutputBytes--;
  if (inspect) d.limits.maxInputBytes = 1048576;
  if (mode === 'commands' || mode === 'spare') d.limits.maxOutputBytes = 1048576;
  if (mode === 'inspection' || mode === 'spare') d.limits.maxCommands++;
  selection = boundarySelection(d, nonDp);
  const owner = await h.open(undefined, selection.limits);
  function send(frame) {
   const line = encode(frame);
   sent += Buffer.byteLength(line);
   h.input.write(line);
  }
  h.onWrite = (row, done) => {
   if (row.operation === 'submitFunding') {
    if (inspect) send(command('view', 'inspect', {}));
    send(command('use', 'handoff', h.handoff()));
    if (mode !== 'exact') send(command('end', 'close', {}));
   }
   if (row.operation === 'handoff' && mode === 'exact') {
    const abc = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    const id = i => abc[i] ?? 'a' + abc[i - abc.length];
    // The prepare command already used "a". Request IDs are independent.
    let first;
    for (let i = 0; i < 100; i++) {
     const input = reader.request(id(i));
     // Match the projected lengths with invalid placeholder text only.
     const metadata = { grantId: input.grantId, maxCostUnits: 1, proofVersion: 1,
      publicKey: '.'.repeat(43), requestId: input.requestId, signature: '.'.repeat(86) };
     input.authorizationHeader = 'ServiceCredit ' + Buffer.from(JSON.stringify(metadata)).toString('base64url');
     first ??= input;
     send(command(id(i + 1), 'submitService', input));
    }
    send(command(id(101), 'replayService', first));
    send(command(id(102), 'close', {}));
   }
   done();
  };
  commands.slice(0, 3).forEach(send);
  const accepted = mode === 'exact' || mode === 'spare';
  const result = await owner.run().then(() => 'closed', error => error.message);
  const view = owner.inspect(), lookup = r.root.inspect().grantQueryRecovery.purchasedGrantHandoff;
  assert.deepEqual([r.queries, r.opens, r.queryReads, r.queryCloses, r.handoffs], Array(5).fill(Number(accepted)));
  assert.equal(result, accepted ? 'closed' : 'buyer_original_funding_command_session_run_unknown');
  assert.equal(view.currentOwnersClosed, true);
  assert.equal(view.held, !accepted);
  assert.equal(view.fundingOutcomeUnknown, false);
  assert.equal(view.outputOutcomeUnknown, false);
  assert.equal(h.replies[2].result.fundingIntakeStatus, 'BOUND');
  assert.equal(JSON.parse(h.raw()).reservations[0].status, 'SPENT');
  assert.deepEqual([r.retains, h.counts.funding, h.counts.grants], [1, 1, 1]);
  assert.equal(lookup.fundingReturned, true);
  assert.equal(lookup.handoffClaimed, accepted);
  assert.equal(lookup.queryCloseObserved, accepted);
  assert.equal(lookup.purchaseMatched, accepted);
  assert.equal(owner.retainedResult().line, canonicalJson(h.replies.at(-1)) + '\n');
  assert.equal(owner.retainedResult().writeCallbackCompleted, true);
  const spent = mode === 'exact' ? 100 : 0, grant = h.model.getGrant(h.grant.grantId);
  assert.deepEqual([reader.starts, reader.reserves, reader.begins, reader.completes, executions], Array(5).fill(spent));
  assert.deepEqual([grant.availableUnits, grant.heldUnits, grant.consumedUnits], [100 - spent, 0, spent]);
  if (mode === 'exact') {
   assert.equal(view.commands, 106);
   assert.equal(h.replies.length, 105);
   assert.equal(sent, d.limits.maxInputBytes);
   assert.equal(Buffer.byteLength(h.replies.map(row => canonicalJson(row) + '\n').join('')), d.limits.maxOutputBytes);
   const originals = h.replies.slice(4, -1).map(row => row.result), replay = h.replies.at(-1).result;
   assert.equal(new Set(originals.map(row => row.requestId)).size, 100);
   assert.equal(new Set(originals.map(row => row.resultCode)).size, 100);
   assert.deepEqual(replay, { ...originals[0], replayed: true, newDispatchRequested: false });
  } else if (accepted) {
   assert.equal(owner.retainedResult().operation, 'handoff');
  } else {
   assert.equal(view.admittedOperations, 3);
   assert.equal(owner.retainedResult().operation, inspect ? 'inspect' : 'submitFunding');
  }
 } finally {
  selection?.release();
  await r.cleanup();
 }
}
check('operator-funded-handoff-exact-channel-replays-the-first-of-100', () => fundedHandoff('exact'));
check('operator-funded-handoff-one-input-byte-short-keeps-bound', () => fundedHandoff('input'));
check('operator-funded-handoff-one-output-byte-short-keeps-bound', () => fundedHandoff('output', false));
check('operator-funded-handoff-inspection-spends-the-last-command', () => fundedHandoff('commands'));
check('operator-funded-handoff-counts-intervening-output', () => fundedHandoff('inspection'));
check('operator-funded-handoff-allows-inspection-with-spare-capacity', () => fundedHandoff('spare'));

// The bootstrap sees the challenge but not the actual prepare input.
// Feed complete lines through the real operator channel and command owner.
async function prepareBoundary({ caPadding = 0, nonDp = false, inspect = false, generic = false, admitted = false, limits = () => ({}) }) {
 const f = purchasedGrantHandoffFixture({ nonDp }), h = f.h, d = operators.publicData();
 h.root = f.root;
 let selection;
 try {
  const command = (id, operation, input = {}) => ({ version: 1, id, operation, input });
  const prepare = command('a', 'prepare', h.f.input);
  padCa(d, caPadding);
  const floor = selectedBudget(d).command;
  d.limits = { maxCommands: 106, maxLineBytes: 8192, maxInputBytes: 1048576, maxOutputBytes: 1048576,
   ...limits(floor) };
  selection = boundarySelection(d, nonDp);
  const actualReply = reply(prepare, F({ phase: 'AWAITING_INDEPENDENT_PINS', packet: h.packet }));
  assert.ok(Buffer.byteLength(encode(prepare)) - 1 <= d.limits.maxLineBytes);
  if (d.limits.maxLineBytes === 4096) assert.ok(Buffer.byteLength(actualReply) - 1 > d.limits.maxLineBytes);
  else assert.ok(Buffer.byteLength(actualReply) - 1 <= d.limits.maxLineBytes);
  const owner = await h.open(undefined, generic ? d.limits : selection.limits);
  h.send(...(inspect ? [command('i', 'inspect')] : []), prepare, command('end', 'close'));
  if (admitted) await owner.run();
  else await assert.rejects(owner.run(), /run_unknown/);
  const state = owner.inspect();
  assert.equal(state.currentOwnersClosed, true);
  assert.equal(state.held, !admitted);
  assert.equal(state.outputOutcomeUnknown, false);
  assert.equal(state.fundingOutcomeUnknown, false);
  assert.equal(f.root.inspect().grantQueryRecovery.prepareClaimed, admitted);
  assert.equal(h.counts.prepares, Number(admitted));
  assert.equal(state.admittedOperations, Number(admitted));
  assert.equal(h.raw() === null, !admitted);
  assert.equal(h.counts.funding + h.counts.grants + f.retains + f.queries + f.opens, 0);
  assert.deepEqual(h.replies.map(row => row.operation), [...(inspect ? ['inspect'] : []), ...(admitted ? ['prepare'] : [])]);
  const retained = owner.retainedResult();
  if (admitted) assert.equal(retained.line, actualReply);
  else if (inspect) {
   assert.equal(retained.operation, 'inspect');
   assert.equal(retained.writeCallbackCompleted, true);
  } else assert.equal(retained, null);
 } finally {
  selection?.release();
  await f.cleanup();
 }
}
check('operator-byte-budget-lookup-ca-and-checkpoint-combine-before-prepare', async () => {
 for (const nonDp of [false, true]) {
  await prepareBoundary({ nonDp, admitted: true });
  await prepareBoundary({ nonDp, caPadding: 2048 });
 }
});
check('lookup-proof-and-checkpoint-fit-before-reserving-the-original', async () => {
 const { prepareLine } = await minimumLookupFrames();
 for (const nonDp of [false, true]) {
  await prepareBoundary({ nonDp, limits: () => ({ maxLineBytes: prepareLine - 1 }) });
  await prepareBoundary({ nonDp, limits: () => ({ maxLineBytes: prepareLine }), admitted: true });
 }
});
check('operator-byte-budget-short-prepare-reply-stops-before-reservation', async () => {
 for (const nonDp of [false, true]) await prepareBoundary({ nonDp, limits: () => ({ maxLineBytes: 4096 }) });
});
check('operator-byte-budget-ready-query-and-handoff-input-stop-before-reservation', () =>
 prepareBoundary({ limits: floor => ({ maxInputBytes: floor.minimumInputBytes + 4096 }) }));
check('operator-byte-budget-checkpoint-output-stops-before-reservation', () =>
 prepareBoundary({ nonDp: true, limits: floor => ({ maxOutputBytes: floor.minimumOutputBytes + 1024 }) }));
check('operator-byte-budget-inspection-before-prepare-keeps-the-last-reply', () =>
 prepareBoundary({ inspect: true }));
check('operator-byte-budget-spare-command-and-generic-session-both-preserve-prepare', async () => {
 await prepareBoundary({ inspect: true, admitted: true, nonDp: true, limits: () => ({ maxCommands: 107 }) });
 await prepareBoundary({ inspect: true, admitted: true, generic: true });
});

// Measure the actual LF-terminated replies in a separate, roomy session.
// Long IDs and an inspection use the headroom left by the bootstrap floor.
async function serviceBoundary({ issued = true, nonDp = false, maxOutputBytes = 1048576,
 repeatOperation = 'replayService', checkRepeat = null } = {}) {
 const purchase = purchaseExpectationFixture(issued ? p => { p.offer.costPolicyId = 'execution-receipt-unit-v1'; } : null);
 let executions = 0;
 const r = recordedResultFixture({ purchase, providerHistory, nonDp, requestBudget: 100,
  executeRequest: () => issued ? 'sha256:' + (++executions).toString(16).padStart(64, '0') : 'x' });
 const h = r.h, d = operators.publicData();
 let selection;
 try {
  d.paymentRequiredHeader = purchase.paymentRequiredHeader;
  d.purchaseExpectationJson = purchase.purchaseExpectationJson;
  d.limits = { maxCommands: 107, maxLineBytes: 16384, maxInputBytes: 1048576, maxOutputBytes };
  selection = boundarySelection(d, nonDp);
  let submissions = 0, lookups = 0, serviceCommands;
  h.root = F({ ...r.root,
   submitOriginal(input) { submissions++; return r.root.submitOriginal(input); },
   replayOriginal(input) { lookups++; return r.root.replayOriginal(input); },
  });
  const owner = await h.open(undefined, selection.limits);
  const outcome = await h.startFunding(() => {
   const request = i => r.request('r'.repeat(110) + i);
   const commands = [{ version: 1, id: 'view', operation: 'inspect', input: {} }];
   for (let i = 0; i < 100; i++) commands.push({ version: 1, id: 'service.' + i, operation: 'submitService', input: request(i) });
   const repeated = request(0);
   if (checkRepeat === 'changed') {
    // Same grant, request, charge and URL. Only the synthetic placeholder differs.
    const { grantId, requestId } = repeated;
    const metadata = { grantId, maxCostUnits: 1, proofVersion: 1, publicKey: 'DECLARED_PUBLIC_BYTES',
     requestId, signature: 'OTHER_INVALID_SIGNATURE_BYTES' };
    repeated.authorizationHeader = 'ServiceCredit ' + Buffer.from(JSON.stringify(metadata)).toString('base64url');
    captureApiCreditServiceCommand({ id: 'replay', serviceResourceUrl: repeated.serviceResourceUrl,
     originalRequestJson: repeated.originalRequestJson, authorizationHeader: repeated.authorizationHeader,
     maxLineBytes: selection.limits.maxLineBytes });
   }
   commands.push({ version: 1, id: 'replay', operation: repeatOperation, input: repeated },
    { version: 1, id: 'end', operation: 'close', input: {} });
   serviceCommands = commands.slice(1, -1);
   h.input.write(commands.map(c => encode(c, selection.limits.maxLineBytes)).join(''));
  });
  const view = owner.inspect(), last = owner.retainedResult();
  const spent = h.model.getGrant(h.grant.grantId).consumedUnits;
  assert.deepEqual([h.counts.funding, h.counts.grants, r.submissions, r.reserves, r.begins, r.completes], [1, 1, spent, spent, spent, spent]);
  assert.equal(last.line, canonicalJson(h.replies.at(-1)) + '\n');
  const sizes = h.replies.map(v => Buffer.byteLength(canonicalJson(v)) + 1);
  assert.equal(Object.hasOwn(outcome, 'serviceUncertainty'), false);
  assert.equal(submissions, spent);
  if (view.held) {
   const profile = firstServiceRecoveryProfile(h.handoff(), serviceCommands[0].input);
   const lines = commands => commands.map(c => encode(c, selection.limits.maxLineBytes)).join('');
   const replies = h.replies.slice(5).map(row => canonicalJson(row) + '\n').join('');
   const prefix = serviceCommands.slice(0, spent + 1);
   const select = (commands, retained = last) => refusedHistory(profile, lines(commands), replies, retained);
   const refusal = { message: 'API_CREDIT_SERVICE_RECOVERY_INPUTS_UNAVAILABLE' };
   if (spent === 99) {
    const result = select(prefix);
    assert.deepEqual(result.refusedCommand, {
     operation: 'submitService', serviceCommandNumber: 100, dispatchStarted: false, authority: 'NONE',
    });
    const previous = stoppedHistory(profile, lines(prefix.slice(0, -1)), replies);
    assert.equal(result.recordedHistoryText, previous.recordedHistoryText);
    assert.equal(result.serviceSelectionText, previous.serviceSelectionText);
    assert.equal(JSON.parse(result.recordedHistoryText).requests.length, 99);
    assert.throws(() => select(prefix, F({ ...last })), refusal);
    assert.throws(() => select([...prefix.slice(0, -1), { ...prefix.at(-1), id: 'different' }]), refusal);
    assert.throws(() => select(serviceCommands), refusal);
   } else {
    // A replay or repeated submit is a history read, never a refused new original.
    assert.equal(matchesBuyerApiCreditServiceRefusal(last, canonicalJson(h.handoff()), lines(prefix), replies), false);
    assert.throws(() => select(prefix), refusal);
   }
  }
  if (checkRepeat) {
   checkStoppedHistory(h, serviceCommands, view.admittedOperations - 4, checkRepeat === 'changed');
   assert.equal(lookups, checkRepeat === 'changed' ? 0 : 1);
  }
  assert.equal(lookups, outcome.status === 'CLOSED' ? 1 : 0);
  return { status: outcome.status, view, last, spent, reads: r.reads, replies: sizes.length,
   bytes: sizes.reduce((sum, n) => sum + n, 0), replayBytes: sizes.at(-1) };
 } finally { selection?.release(); await r.cleanup(); }
}
// Project the exact service prefix from the same run into the stopped reader.
// The paths below are profile strings only. No store is opened.
function checkStoppedHistory(h, commands, count, changed) {
 const profile = firstServiceRecoveryProfile(h.handoff(), commands[0].input);
 const selected = lines => lines.map(row => canonicalJson(row) + '\n').join('');
 const replies = selected(h.replies.slice(5)); // Four funding replies and an inspection.
 if (changed) assert.throws(() => stoppedHistory(profile, selected(commands), replies),
  { message: 'API_CREDIT_SERVICE_RECOVERY_INPUTS_UNAVAILABLE' });
 assert.equal(count, changed ? 100 : 101, changed ? 'changed repeat entered' : 'exact repeat refused');
 const admitted = commands.slice(0, count);
 const result = stoppedHistory(profile, selected(admitted), replies);
 assert.equal(result.stoppedCommand.position, changed ? 100 : 1);
 assert.equal(result.stoppedCommand.repeat, !changed);
 assert.equal(result.stoppedCommand.replyPresent, true);
 const rows = JSON.parse(result.recordedHistoryText).requests;
 assert.equal(rows.length, 100);
 for (const [i, row] of rows.entries()) {
  assert.equal(row.requestId, commands[i].input.requestId);
  assert.ok(row.authorizationHeader === commands[i].input.authorizationHeader);
 }
 assert.deepEqual(JSON.parse(result.serviceSelectionText).requests, h.replies.slice(5, 105)
  .map(({ result }) => ({ requestId: result.requestId, resultCode: result.resultCode })));
}
function stoppedBefore(next, spent, lastId) {
 assert.equal(next.spent, spent);
 assert.equal(next.replies, spent + 5);
 assert.equal(next.view.commands, next.replies);
 assert.equal(next.view.admittedOperations, spent + 4);
 assert.equal(next.view.held, true);
 assert.equal(next.view.outputOutcomeUnknown, false);
 assert.equal(next.view.fundingOutcomeUnknown, false);
 assert.equal(next.last.id, lastId);
 assert.equal(next.last.writeCallbackCompleted, true);
}
check('operator-byte-budget-stops-before-the-hundredth-issued-debit-one-byte-short', async () => {
 const full = await serviceBoundary();
 assert.equal(full.status, 'CLOSED');
 assert.equal(full.replies, 106);
 const hundred = full.bytes - full.replayBytes;
 stoppedBefore(await serviceBoundary({ maxOutputBytes: hundred - 1 }), 99, 'service.98');
 stoppedBefore(await serviceBoundary({ maxOutputBytes: hundred }), 100, 'service.99');
});
check('operator-byte-budget-checks-the-replay-before-reading-recorded-history', async () => {
 const full = await serviceBoundary({ nonDp: true });
 const short = await serviceBoundary({ nonDp: true, maxOutputBytes: full.bytes - 1 });
 stoppedBefore(short, 100, 'service.99');
 assert.equal(short.reads + 1, full.reads);
 const exact = await serviceBoundary({ nonDp: true, maxOutputBytes: full.bytes });
 assert.equal(exact.status, 'CLOSED');
 assert.equal(exact.last.id, 'replay');
 assert.equal(exact.spent, 100);
 assert.equal(exact.bytes, full.bytes);
});
check('operator-byte-budget-keeps-the-one-byte-result-floor-for-other-policies', async () => {
 const full = await serviceBoundary({ issued: false });
 assert.equal(full.status, 'CLOSED');
 const hundred = full.bytes - full.replayBytes;
 stoppedBefore(await serviceBoundary({ issued: false, maxOutputBytes: hundred - 1 }), 99, 'service.98');
 stoppedBefore(await serviceBoundary({ issued: false, maxOutputBytes: hundred }), 100, 'service.99');
});

check('operator-repeat-after-100-debits-checks-the-reply-budget-before-history', async () => {
 const options = { nonDp: true, repeatOperation: 'submitService' };
 const full = await serviceBoundary(options);
 const exact = await serviceBoundary({ ...options, maxOutputBytes: full.bytes });
 const short = await serviceBoundary({ ...options, maxOutputBytes: full.bytes - 1 });
 assert.equal(exact.status, 'CLOSED');
 assert.equal(exact.spent, 100);
 assert.equal(exact.last.operation, 'submitService');
 assert.equal(JSON.parse(exact.last.line).result.replayed, true);
 stoppedBefore(short, 100, 'service.99');
 assert.equal(short.reads + 1, exact.reads);
});

for (const repeatOperation of ['submitService', 'replayService']) {
 check('operator-repeat-' + repeatOperation + '-matches-stopped-history-after-100-requests', async () => {
  const options = { nonDp: true, repeatOperation };
  const exact = await serviceBoundary({ ...options, checkRepeat: 'exact' });
  assert.equal(exact.status, 'CLOSED');
  assert.equal(exact.spent, 100);
  const changed = await serviceBoundary({ ...options, checkRepeat: 'changed' });
  stoppedBefore(changed, 100, 'service.99');
  assert.equal(changed.reads + 1, exact.reads);
 });
}

// Use the operator's actual session and recorded application. Count calls
// above the application cache as well as reservations in the reference model.
async function repeatService(mode) {
 const r = recordedResultFixture(), h = r.h;
 const selected = decode(canonicalJson({ ...operators.publicData(), limits: {} }));
 const calls = [];
 try {
  const client = { ...r.root };
  client.submitOriginal = F(async input => {
   calls.push('submit');
   const result = await r.root.submitOriginal(input);
   return mode === 'void' ? undefined : result;
  });
  client.replayOriginal = F(async input => {
   calls.push('history');
   if (mode === 'gap') r.onRead = () => null;
   const result = await r.root.replayOriginal(input);
   if (mode === 'fresh') return F({ ...result, replayed: false, newDispatchRequested: true });
   if (mode === 'changed-receipt') return F({ ...result, resultCode: 'other',
    responseJson: '{"ok":true,"resultCode":"other"}' });
   return result;
  });
  if (mode === 'missing') delete client.replayOriginal;
  if (mode === 'alias') client.replayOriginal = client.submitOriginal;
  h.root = F(client);
  const owner = await h.open(undefined, selected.limits);
  const outcome = await h.startFunding(() => {
   const first = r.request('original');
   const next = mode === 'changed-input' ? r.request('original', { maxCostUnits: 2 }) : { ...first };
   if (mode === 'wrong-header') next.authorizationHeader = r.request('other').authorizationHeader;
   const commands = [{ version: 1, id: 'first', operation: 'submitService', input: first },
    { version: 1, id: 'again', operation: mode === 'changed-receipt' ? 'replayService' : 'submitService', input: next },
    { version: 1, id: 'stop', operation: 'close', input: {} }];
   h.input.write(commands.map(command => encode(command)).join(''));
  });
  assert.deepEqual([h.counts.funding, h.counts.grants, r.submissions, r.reserves, r.begins, r.completes],
   [1, 1, 1, 1, 1, 1]);
  assert.equal(h.model.getGrant(h.grant.grantId).consumedUnits, 1);
  const lookup = ['repeat', 'fresh', 'changed-receipt', 'gap'].includes(mode);
  assert.deepEqual(calls, lookup ? ['submit', 'history'] : ['submit']);
  assert.equal(r.reads, lookup ? 3 : 2);
  if (mode === 'wrong-header' || mode === 'changed-input') {
   assert.equal(owner.inspect().admittedOperations, 5);
   assert.equal(outcome.outputOutcomeUnknown, false);
   assert.equal(owner.retainedResult().writeCallbackCompleted, true);
  }
  const expected = mode === 'void' ? 'SUBMISSION' : lookup && mode !== 'repeat' ? 'HISTORY_READ' : undefined;
  assert.equal(outcome.serviceUncertainty, expected);
  assert.equal(owner.inspect().serviceUncertainty, expected);
  if (mode === 'repeat') {
   assert.equal(outcome.status, 'CLOSED');
   assert.equal(h.replies.length, 6);
   const last = h.replies.at(-1);
   assert.equal(last.operation, 'submitService');
   assert.equal(last.id, 'again');
   assert.deepEqual(last.result, { ...h.replies[4].result, replayed: true, newDispatchRequested: false });
  } else {
   assert.equal(outcome.status, mode === 'gap' ? 'CLOSE_UNKNOWN' : 'OUTCOME_UNKNOWN');
   assert.equal(outcome.sessionHeld, true);
   assert.equal(h.replies.length, mode === 'void' ? 4 : 5);
   assert.equal(owner.retainedResult().operation, mode === 'void' ? 'handoff' : 'submitService');
   assert.equal(owner.retainedResult().line, canonicalJson(h.replies.at(-1)) + '\n');
  }
 } finally { selected.release(); await r.cleanup(); }
}
check('operator-repeat-submit-uses-history-with-the-new-command-id', () => repeatService('repeat'));
check('operator-repeat-refuses-a-missing-or-aliased-history-method', async () => {
 for (const mode of ['missing', 'alias']) await repeatService(mode);
});
check('operator-repeat-rejects-changed-original-before-client-entry', () => repeatService('changed-input'));
check('operator-repeat-checks-the-current-header-before-reading-history', () => repeatService('wrong-header'));
check('operator-repeat-with-lost-history-never-returns-the-earlier-reply', () => repeatService('gap'));
check('operator-repeat-refuses-a-fresh-dispatch-receipt', () => repeatService('fresh'));
check('operator-explicit-replay-refuses-a-different-recorded-result', () => repeatService('changed-receipt'));
check('operator-void-service-result-stops-the-next-command', () => repeatService('void'));

// Drop one reply after a completed memory transaction or history read. The
// prior successful write is still available, but cannot resolve that loss.
async function serviceLoss(stage) {
 const r = recordedResultFixture(), h = r.h;
 let report, history = 0;
 const client = F({ ...r.root,
  submitOriginal: F(async input => {
   const value = await r.root.submitOriginal(input);
   if (stage === 'SUBMISSION' && input.requestId === 'second') throw Error('declared loss');
   return value;
  }),
  replayOriginal: F(async input => {
   history++;
   await r.root.replayOriginal(input);
   throw Error('declared history loss');
  }),
 });
 const operator = operators.declaredOperator({
  openSession(o) {
   const limits = o.selectedLimits;
   o.selection.release();
   h.owner = o.session = session({ client, channel: channel({ input: h.input, output: h.output, limits }), limits });
   return Promise.resolve(h.owner);
  },
  async host() {
   report = await h.startFunding(() => {
    if (stage === 'RESULT_WRITE') {
     h.onWrite = (reply, done) => done(reply.id === 'two' ? Error('declared write loss') : undefined);
    }
    const submit = (id, name) => ({ version: 1, id, operation: 'submitService', input: r.request(name) });
    h.send(submit('one', 'first'), submit('two', stage === 'HISTORY_READ' ? 'first' : 'second'),
     submit('queued', 'third'), { version: 1, id: 'end', operation: 'close', input: {} });
   });
   return report;
  },
 });
 try {
  const result = await operator.start();
  const count = stage === 'HISTORY_READ' ? 1 : 2;
  assert.deepEqual([h.counts.funding, h.counts.grants, r.submissions, r.reserves, r.begins, r.completes, history],
   [1, 1, count, count, count, count, 2 - count]);
  assert.equal(r.records.size, count);
  assert.equal(h.model.getGrant(h.grant.grantId).consumedUnits, count);
  assert.equal(h.owner.inspect().admittedOperations, 6);
  assert.equal(h.owner.retainedResult().id, stage === 'RESULT_WRITE' ? 'two' : 'one');
  assert.equal(report.localWriteCallbackCompleted, stage !== 'RESULT_WRITE');
  assert.equal(report.outputOutcomeUnknown, true);
  assert.equal(report.fundingOutcomeUnknown, false);
  assert.equal(result.status, 'CLOSE_UNKNOWN');
  assert.equal(result.automaticRetry, false);
  for (const view of [h.owner.inspect(), report, result]) {
   assert.equal(view.serviceUncertainty, stage);
   assert.equal(view.authority, 'NONE');
   assert.equal(view.serviceDelivery, 'NOT_ESTABLISHED');
   assert.doesNotMatch(JSON.stringify(view), /declared .*loss|grant_|api\.first|api\.second|authorizationHeader/);
  }
 } finally { await r.cleanup(); }
}
check('operator-lost-submit-after-commit-keeps-the-earlier-reply-separate', () => serviceLoss('SUBMISSION'));
check('operator-lost-repeat-submit-reports-a-history-read', () => serviceLoss('HISTORY_READ'));
check('operator-lost-result-write-preserves-the-new-service-record', () => serviceLoss('RESULT_WRITE'));

check('operator-withholds-unsupported-or-contradictory-service-failure-details', async () => {
 let reads = 0;
 const unknown = { buyerOriginalCommandHostResultVersion: 1, mode: 'FUNDING_API_CREDIT',
  status: 'OUTCOME_UNKNOWN', exitCode: 3, sessionHeld: true, outputOutcomeUnknown: true };
 for (const host of [
  F({ ...unknown, serviceUncertainty: 'private detail' }),
  F({ ...unknown, get serviceUncertainty() { reads++; return 'SUBMISSION'; } }),
  F({ ...unknown, serviceUncertainty: 'RESULT_WRITE', outputOutcomeUnknown: false }),
  F({ ...unknown, serviceUncertainty: 'HISTORY_READ', status: 'CLOSED', exitCode: 0,
   sessionLifecycle: 'CLOSED', sessionHeld: false, ownersClosedObserved: true,
   outputOutcomeUnknown: false, fundingOutcomeUnknown: false, recoveryOutcomeUnknown: false }),
 ]) {
  const operator = operators.declaredOperator({ host: async () => host });
  const result = await operator.start();
  assert.equal(result.status, 'CLOSE_UNKNOWN');
  assert.equal(Object.hasOwn(result, 'serviceUncertainty'), false);
  assert.equal(operator.calls.host, 1);
 }
 assert.equal(reads, 0);
});

// Only the session under test sees this clock. The ordinary 100-call
// check above still uses the runtime clock and the real command host.
const clockUrl = 'data:text/javascript,' + encodeURIComponent(`
 export const clock = {};
 export const performance = { now: () => clock.now };
 export const setTimeout = (resume, ms) => clock.arm(resume, ms);
 export const clearTimeout = token => clock.cancel(token);
`);
const sessionUrl = new URL('../src/buyer-original-funding-command-session.js?service-window', import.meta.url);
const recoveryUrl = new URL('../src/api-credit-prepare-service-recovery.js?service-window', import.meta.url);
const pacingUrl = new URL('../src/api-credit-service-pacing.js?service-window', import.meta.url);
const { clock } = await import(clockUrl);
const hook = registerHooks({
 resolve(name, context, next) {
  if (context.parentURL === recoveryUrl.href && name === './buyer-original-funding-command-session.js') {
   return { url: sessionUrl.href, shortCircuit: true };
  }
  if (context.parentURL === sessionUrl.href && name === './api-credit-service-pacing.js') {
   return { url: pacingUrl.href, shortCircuit: true };
  }
  if (context.parentURL === pacingUrl.href && (name === 'node:perf_hooks' || name === 'node:timers')) {
   return { url: clockUrl, shortCircuit: true };
  }
  return next(name, context);
 },
});
let pacedSession, matchesPacedRefusal, cancelledHistory;
try {
 ({ createBuyerApiCreditFundingCommandSession: pacedSession,
  matchesBuyerApiCreditServiceRefusal: matchesPacedRefusal } = await import(sessionUrl.href));
 ({ prepareApiCreditCancelledServiceRecoveryInputs: cancelledHistory } = await import(recoveryUrl.href));
} finally { hook.deregister(); }

async function serviceWindow(mode) {
 const early = ['early', 'other-grant', 'uncertain-close', 'early-twice'].includes(mode);
 const cancel = ['stop', 'stop-ready', 'stop-inspect', 'stop-foreign', 'stop-unknown', 'stop-correction'].includes(mode);
 const prefixLength = mode === 'stop-ready' ? 64 : 66;
 const missingClose = mode === 'uncertain-close' || mode === 'stop-unknown';
 // The pre-existing row occupies one of the 100 distinct custody slots.
 const distinct = mode === 'cached' ? 99 : 100;
 const starts = [], alarms = [], cancelled = [];
 const r = recordedResultFixture({ nonDp: true, requestBudget: 100, providerHistory,
  onSubmit() {
   starts.push(clock.now);
   if (starts.length === 1) clock.now += 25;
  } });
 const h = r.h, selection = boundarySelection(operators.publicData(), true);
 const limits = mode === 'generic' ? {} : selection.limits;
 try {
  const client = missingClose ? F({ ...r.root, close: F(async () => {
   await r.root.close();
   throw Error('declared missing client close receipt');
  }) }) : r.root;
  const owner = h.owner = pacedSession({ client, limits,
   channel: channel({ input: h.input, output: h.output, limits }) });
  clock.now = 0;
  let late, serviceLines;
  clock.arm = (resume, ms) => {
   alarms.push([starts.length, h.replies.length, ms]);
   if (alarms.length === 1 && ['jitter', 'early-twice', 'stop-correction'].includes(mode)) {
    clock.now += 999.5;
    queueMicrotask(resume);
   } else if (cancel) {
    late = resume;
    const close = () => { owner.close().catch(() => {}); };
    if (mode === 'stop-ready') {
     // Let the timer finish. Close after the wait resolves, before the
     // session can admit the already decoded 65th original.
     queueMicrotask(() => { clock.now += ms; resume(); queueMicrotask(close); });
    } else queueMicrotask(close);
   } else {
    clock.now += mode === 'early-twice' ? 0.25 : early ? ms - 6.5 : ms;
    queueMicrotask(resume);
   }
   return resume;
  };
  clock.cancel = token => cancelled.push(token);
  const result = await h.startFunding(() => {
   h.onWrite = (reply, done) => {
    if (reply.id === 's.1' && mode === 'staggered') clock.now += 250.5;
    if (reply.id === 's.50' && mode === 'spaced') clock.now += 1050;
    if (reply.id === 's.64' && mode === 'backwards') clock.now -= 1;
    if (reply.id === 's.64' && mode === 'boundary') clock.now += 1000;
    if (reply.id === 's.63' && mode === 'invalid') clock.now = NaN;
    done();
   };
   const lines = [];
   const send = (id, i, operation = 'submitService') => lines.push(encode({ version: 1, id, operation,
    input: r.request('item.' + i, i === 65 && (mode === 'other-grant' || mode === 'stop-foreign')
     ? { grantId: 'grant_' + 'f'.repeat(64) } : {}) }));
   for (let i = 1; i <= distinct; i++) {
    if (i === 64 && mode === 'cached') {
     const prior = r.request('item.0');
     r.records.set(prior.requestId, r.recordForPayment(prior, h.f.candidate.accountBlock.hash));
     send('cached', 0);
    }
    send('s.' + i, i);
    if (i === 64 && mode !== 'stop-ready') {
     send('repeat', 1);
     send('history', 2, 'replayService');
    }
   }
   send('replay', 1, 'replayService');
   serviceLines = lines.slice();
   if (mode === 'stop-inspect') lines.splice(66, 0, encode({ version: 1, id: 'view', operation: 'inspect', input: {} }));
   lines.push(encode({ version: 1, id: 'end', operation: 'close', input: {} }));
   h.input.write(lines.join(''));
  });
  const stopped = early || cancel || ['backwards', 'invalid'].includes(mode);
  const spent = stopped ? 64 : distinct;
  const view = owner.inspect();
  if (cancel) {
   assert.equal(typeof late, 'function');
   assert.deepEqual(cancelled, mode === 'stop-ready' ? [] : [late]);
   late();
   await Promise.resolve();
  }
  assert.deepEqual([h.counts.funding, h.counts.grants, r.submissions, r.begins, r.completes,
   h.model.getGrant(h.grant.grantId).consumedUnits], [1, 1, spent, spent, spent, spent]);
  const repeats = mode === 'stop-ready' ? [] : ['repeat', 'history'];
  if (mode === 'cached') repeats.unshift('cached');
  for (const id of repeats) {
   assert.equal(h.replies.find(reply => reply.id === id).result.replayed, true);
  }
  assert.equal(view.outputOutcomeUnknown, false);
  assert.equal(Object.hasOwn(view, 'serviceUncertainty'), false);
  assert.equal(view.currentOwnersClosed, true);
  if (stopped) {
   const admitted = 4 + prefixLength, completed = admitted + (mode === 'stop-inspect' ? 1 : 0);
   assert.deepEqual([view.commands, view.admittedOperations, h.replies.length], [completed, admitted, completed]);
   assert.equal(owner.retainedResult().id, mode === 'stop-inspect' ? 'view' : mode === 'stop-ready' ? 's.64' : 'history');
   assert.equal(view.held, !cancel || missingClose);
   // A voluntary cancellation cannot serve as a refusal.
   const replies = h.replies.slice(4).filter(row => row.operation !== 'inspect').map(row => canonicalJson(row) + '\n').join('');
   const matches = n => matchesPacedRefusal(owner.retainedResult(), canonicalJson(h.handoff()),
    serviceLines.slice(0, n).join(''), replies);
   assert.equal(matches(prefixLength + 1), ['early', 'early-twice', 'backwards', 'invalid'].includes(mode));
   if (missingClose) assert.equal(view.clientClose, 'UNKNOWN');
   if (mode === 'other-grant') assert.notEqual(JSON.parse(serviceLines[66]).input.grantId, h.grant.grantId);
   assert.equal(matches(prefixLength), false);
   assert.equal(matches(prefixLength + 2), false);
   const profile = firstServiceRecoveryProfile(h.handoff(), JSON.parse(serviceLines[0]).input);
   const beforeWait = serviceLines.slice(0, prefixLength).join(''), issued = beforeWait + serviceLines[prefixLength];
   const retained = owner.retainedResult();
   const recover = (input = issued, output = replies, original = retained) =>
    cancelledHistory(profile, input, output, original);
   const refusal = { message: 'API_CREDIT_SERVICE_RECOVERY_INPUTS_UNAVAILABLE' };
   if (['stop', 'stop-inspect', 'stop-ready', 'stop-correction'].includes(mode)) {
    assert.equal(result.status, 'CLOSED');
    const unanswered = stoppedHistory(profile, issued, replies);
    assert.equal(JSON.parse(unanswered.recordedHistoryText).requests.length, 65);
    const resolved = recover();
    assert.deepEqual(resolved.cancelledCommand, {
     operation: 'submitService', serviceCommandNumber: prefixLength + 1, dispatchStarted: false, authority: 'NONE',
    });
    const prefix = stoppedHistory(profile, beforeWait, replies);
    assert.equal(JSON.parse(resolved.recordedHistoryText).requests.length, 64);
    assert.equal(resolved.recordedHistoryText, prefix.recordedHistoryText);
    assert.equal(resolved.serviceSelectionText, prefix.serviceSelectionText);
    assert.throws(() => recover(issued, replies, F({ ...retained })), refusal);
    assert.throws(() => recover(beforeWait), refusal);
    assert.throws(() => recover(issued + serviceLines[prefixLength + 1]), refusal);
    assert.throws(() => recover(beforeWait + serviceLines[prefixLength + 1]), refusal);
    assert.throws(() => recover(issued, replies.replace('"s.2"', '"other"')), refusal);
    assert.throws(() => recover(issued.replace('"s.65"', '"another"')), refusal);
   } else {
    assert.throws(() => recover(), refusal);
   }
  } else {
   assert.equal(result.status, 'CLOSED');
   assert.equal(h.replies.at(-1).result.replayed, true);
   assert.equal(h.replies.at(-1).result.responseJson, h.replies[4].result.responseJson);
   if (mode !== 'generic') {
    for (let i = 64; i < starts.length; i++) assert.ok(starts[i] - starts[i - 64] >= 1000);
   }
  }
  return alarms;
 } finally { selection.release(); await r.cleanup(); }
}
check('operator-window-paces-100-submissions-without-delaying-history', async () => {
 assert.deepEqual(await serviceWindow('burst'), [[64, 70, 1001]]);
});
check('operator-window-counts-elapsed-time-from-each-recorded-result', async () => {
 assert.deepEqual(await serviceWindow('staggered'), [[64, 70, 751], [65, 71, 250]]);
});
check('operator-window-does-not-double-wait-after-the-50th-reply', async () => {
 assert.deepEqual(await serviceWindow('spaced'), []);
});
check('operator-window-close-cancels-before-command-admission', async () => {
 assert.deepEqual(await serviceWindow('stop'), [[64, 70, 1001]]);
});
check('operator-window-close-after-the-alarm-preserves-64-originals', async () => {
 assert.deepEqual(await serviceWindow('stop-ready'), [[64, 68, 1001]]);
});
check('operator-window-cancel-keeps-the-service-prefix-across-inspection', async () => {
 assert.deepEqual(await serviceWindow('stop-inspect'), [[64, 71, 1001]]);
});
check('operator-window-cancel-requires-the-selected-grant', async () => {
 assert.deepEqual(await serviceWindow('stop-foreign'), [[64, 70, 1001]]);
});
check('operator-window-cancel-requires-confirmed-close', async () => {
 assert.deepEqual(await serviceWindow('stop-unknown'), [[64, 70, 1001]]);
});
check('operator-window-refuses-an-early-alarm-without-submission', async () => {
 assert.deepEqual(await serviceWindow('early'), [[64, 70, 1001]]);
});
for (const mode of ['jitter', 'early-twice', 'stop-correction']) {
 check('operator-window-' + mode + '-before-command-admission', async () => {
  assert.deepEqual(await serviceWindow(mode), [[64, 70, 1001], [64, 70, 1]]);
 });
}
check('operator-window-does-not-attach-a-foreign-grant-to-the-prefix', async () => {
 assert.deepEqual(await serviceWindow('other-grant'), [[64, 70, 1001]]);
});
check('operator-window-requires-confirmed-close-for-the-refused-prefix', async () => {
 assert.deepEqual(await serviceWindow('uncertain-close'), [[64, 70, 1001]]);
});
check('operator-window-refuses-a-clock-regression-before-submission', async () => {
 assert.deepEqual(await serviceWindow('backwards'), []);
});
check('operator-window-preserves-the-last-record-on-an-invalid-clock', async () => {
 assert.deepEqual(await serviceWindow('invalid'), []);
});
check('operator-window-does-not-charge-a-preexisting-record', async () => {
 assert.deepEqual(await serviceWindow('cached'), [[64, 71, 1001]]);
});
check('operator-window-accepts-the-exact-window-boundary', async () => {
 assert.deepEqual(await serviceWindow('boundary'), []);
});
check('operator-window-leaves-generic-sessions-unchanged', async () => {
 assert.deepEqual(await serviceWindow('generic'), []);
});

export const operatorCommandByteBudgetDataCases=F(checks.map(c=>F(c)));
if(typeof process.argv[1]==='string'&&fileURLToPath(import.meta.url)===process.argv[1]){
 const cases=[];for(const{id,run}of checks){try{await run();cases.push({id,status:'PASS'});}catch(e){cases.push({id,status:'FAIL',error:String(e?.message??e)});}}
 await closeApiCreditOperatorDataFixtures();const failed=cases.filter(c=>c.status!=='PASS').length;
 console.log(JSON.stringify({qualification:'G1_OPERATOR_COMMAND_BYTE_BUDGET_DATA',passed:cases.length-failed,failed,cases,
  actualBootstrapCoordinatorCodecChannelAndReferenceProduct:true,declaredCredentialFundingGrantHistoryAndNativePortsOnly:true,
  floorIsNecessaryNotSufficientForAcceptance:true,referenceServiceRequests:100,
  nativeExecutions:0,SDK:0,SQLite:0,keys:0,signatures:0,sockets:0,nonceSearches:0,nodeChildren:0,actualPrepare:0,payouts:0,
  nativeAdaptersExecuted:false,nativeHundredCallAcceptance:'NOT_ESTABLISHED',fullG1:'NOT_ESTABLISHED'}));if(failed)process.exitCode=1;
}
