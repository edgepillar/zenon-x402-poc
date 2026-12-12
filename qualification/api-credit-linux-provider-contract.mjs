// Pure provider/buyer fixture binding. No provider process, key, file or RPC.
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { types } from 'node:util';
import { canonicalJson } from '../src/canonical.js';
import { decodeIssuedProviderOperatorBootstrap, readIssuedProviderOperatorBootstrap } from '../src/issued-provider-operator-bootstrap.js';
import { decodeIssuedProviderJournalSetup } from '../src/issued-provider-journal-setup.js';
import { decodeIssuedProviderControlCommand } from '../src/issued-provider-operator-control.js';
import { inspectOfficialFundingPostCustodyRecord } from '../src/official-funding-post-custody-record.js';
import { captureOfficialFundingPostHttpsRequest, captureOfficialFundingPostHttpsRoute } from '../src/x402-official-funding-post-https-request-binding.js';
import { captureOriginalFundingGrantRoute, createOriginalFundingGrantWireRequest } from '../src/service-credit-original-grant-http-binding.js';
import { restoreOriginalPaymentCheckpoint } from '../src/service-credit-pilot-original-payment-checkpoint.js';
import { issuedFundingGrantBoundRowDigest } from '../src/x402-issued-funding-grant-recovery.js';
import { decodeB64Json } from '../src/x402-wire.js';
import { captureOriginalSelectedFundingJournalBinding,
  projectOriginalSelectedFundingJournalSnapshot } from '../src/official-funding-post-original-journal-observation.js';
import { consumeApiCreditFundingInspectionProfile, decodeApiCreditFundingInspectionProfile,
  releaseApiCreditFundingInspectionProfile } from '../src/api-credit-funding-inspection-profile.js';
import { runApiCreditFundingSnapshotInspection } from '../src/api-credit-funding-inspection-owner.js';
import { captureApiCreditSignerAcceptanceSelection } from './api-credit-linux-signer-contract.mjs';

const F=Object.freeze,STATES=new WeakMap();
const FUNDING_LOSS_STATES=new WeakMap();
const BASE=['runProfile','commands','runReplies','recoveryProfile','recoveryReply','ledgerProfile','signerProfile'];
const EXTRA=['providerProfile','providerJournalProfile','providerActivation'];
function fail(stage='INPUT'){const e=new TypeError('API_CREDIT_LINUX_PROVIDER_ACCEPTANCE');Object.defineProperty(e,'stage',{value:stage});throw e;}
function fields(v,names){
  if(v===null||typeof v!=='object'||types.isProxy(v)||Object.getPrototypeOf(v)!==Object.prototype||Reflect.ownKeys(v).length!==names.length)fail();
  const out={};for(const name of names){const d=Object.getOwnPropertyDescriptor(v,name);if(!d?.enumerable||!Object.hasOwn(d,'value'))fail();out[name]=d.value;}return out;
}
function hash(text){return createHash('sha256').update(text).digest('hex');}
function pin(text){return F({bytes:Buffer.byteLength(text),sha256:hash(text)});}
function same(a,b){if(canonicalJson(a)!==canonicalJson(b))fail();}
function line(v){return canonicalJson(v)+'\n';}
function reply(id,operation,result){return line({version:1,id,operation,outcome:'RETURNED',result});}
function state(token){if(token===null||typeof token!=='object'||types.isProxy(token)||!STATES.has(token))fail();return STATES.get(token);}
function loopbackOrigin(text){const u=new URL(text);if(u.protocol!=='https:'||u.origin!==text||u.hostname!=='127.0.0.1')fail();return u;}

// Match the ingress owner's explicit raw header accounting. Its native
// HTTP parser can apply additional limits.
export function linuxProviderRequestHeadersFit(limits, authority, explicitHeaders) {
  const headers = [['Host', authority], ['Connection', 'close'], ...Object.entries(explicitHeaders)];
  const bytes = headers.reduce((total, [name, value]) =>
    total + Buffer.byteLength(name) + Buffer.byteLength(value) + 4, 2);
  return headers.length <= limits.maxHeaderCount && bytes <= limits.maxHeaderBytes;
}

function providerWireFits(commands, origin, limits) {
  const ready = JSON.parse(commands[1].input.originalGrantQueryProfile);
  const { resourceUrl, serializedCheckpoint, expectedPins } = ready.originalPayment;
  const route = captureOriginalFundingGrantRoute(resourceUrl, ready.originalFunding.paymentResourceDigest);
  const checkpoint = restoreOriginalPaymentCheckpoint(serializedCheckpoint, expectedPins);
  const grantRequest = createOriginalFundingGrantWireRequest(route, {
    queryVersion: 1, requestId: ready.query.requestId, originalFunding: ready.originalFunding,
  }, ready.query.proof);
  const fundingHeaders = { 'Content-Length': '0', 'PAYMENT-SIGNATURE': checkpoint.originalBytes.paymentPayload };
  // Allow for the larger of the two supported empty POST framings.
  return linuxProviderRequestHeadersFit(limits, origin.host, fundingHeaders)
    && linuxProviderRequestHeadersFit(limits, route.authority, grantRequest.headers)
    && commands.slice(4, -2).every(({ input }) =>
      linuxProviderRequestHeadersFit(limits, origin.host, { Authorization: input.authorizationHeader, 'Content-Length': '0' }));
}

function providerControlFits(plan, limits) {
  const input = [plan.activationCommand, plan.closeCommand].map(frame => Buffer.byteLength(frame));
  const output = [plan.startupReply, plan.activationReply, plan.closeReply].map(frame => Buffer.byteLength(frame));
  // The line channel counts LF in stream totals and excludes it from the
  // line limit. Journal initialization uses a separate channel.
  return input.length <= limits.maxCommands
    && input.reduce((sum, size) => sum + size, 0) <= limits.maxInputBytes
    && output.reduce((sum, size) => sum + size, 0) <= limits.maxOutputBytes
    && Math.max(...input, ...output) - 1 <= limits.maxLineBytes;
}

/** The same existing V4 scenario stays intact. The additional provider profile,
 * explicit empty-journal setup and one ACTIVATE command are independent inputs,
 * selected before any process or secret. No expectation is learned from output. */
export function captureApiCreditProviderAcceptanceSelection(input){
  if(arguments.length!==1)fail();let stage='SELECTION_INPUT';
  try{
    const c=fields(input,[...BASE,...EXTRA]),base={};for(const name of BASE)base[name]=c[name];
    for(const [name,cap]of [['providerProfile',262144],['providerJournalProfile',8192],['providerActivation',1024]])
      if(typeof c[name]!=='string'||Buffer.byteLength(c[name])>cap||Buffer.from(c[name]).toString('utf8')!==c[name])fail();
    stage='PROVIDER_PROFILE';
    const prepared = decodeIssuedProviderOperatorBootstrap(c.providerProfile);
    const provider = readIssuedProviderOperatorBootstrap(prepared);
    if(provider.providerBootstrapVersion!==3||provider.applicationMode!=='FRESH'||provider.funding.pendingObservationMode!=='JOURNAL_ONLY')fail();
    stage='PROVIDER_BUYER_LEDGER';
    const signer=captureApiCreditSignerAcceptanceSelection(base,F({
      executionSetup:provider.executionSetup,selectedDurationMs:provider.service.selectedDurationMs,
    }));
    if(signer.summary.receiptCodesDeferred!==true){stage='PROVIDER_RECEIPT_TEMPLATE';fail();}
    const run=JSON.parse(c.runProfile),purchase=JSON.parse(run.purchaseExpectationJson),ledger=JSON.parse(c.ledgerProfile),signed=JSON.parse(c.signerProfile);
    stage='PROVIDER_PURCHASE';
    same(provider.offer,purchase.offer);same(provider.funding.selection,purchase.selection);same(provider.funding.terms,purchase.terms);
    if(provider.offer.costPolicyId!=='execution-receipt-unit-v1'||provider.service.productId!=='execution-receipt-v1'
        ||provider.funding.resourceUrl!==run.configuration.storeOptions.resourceUrl)fail();
    const origin=loopbackOrigin(provider.transport.origin);
    if(provider.transport.bind.host!=='127.0.0.1'||provider.transport.bind.port!==Number(origin.port||443))fail();
    const rpc=new URL(provider.chain.rpcUrl);
    if(rpc.protocol!=='ws:'||rpc.hostname!=='127.0.0.1'||rpc.username||rpc.password||rpc.search||rpc.hash||rpc.pathname!=='/')fail();
    stage='PROVIDER_WIRE_LIMITS';
    const commands=c.commands.trimEnd().split('\n').map(JSON.parse);
    if (!providerWireFits(commands, origin, provider.transport.limits)) fail();
    stage='PROVIDER_LEDGER';
    const limits={};for(const name of ['busyTimeoutMs','maxStateBytes','maxOffers','maxGrants','maxRequests'])limits[name]=provider.serviceStore[name];
    same({databasePath:provider.serviceStore.databasePath,limits},ledger.backendOptions);
    if(provider.serviceStore.allowedRoot!==ledger.allowedRoot||provider.intakeStore.databasePath===run.configuration.storeOptions.databasePath
        ||provider.intakeStore.databasePath===signed.spendingFile.storageProfile.databasePath)fail();
    stage='PROVIDER_JOURNAL';
    const journal=decodeIssuedProviderJournalSetup(c.providerJournalProfile);same(journal.journal,provider.journal);
    if(journal.expectedDevice!==signed.spendingFile.filePolicy.expectedDevice)fail();
    stage='PROVIDER_ACTIVATION';
    const activation=decodeIssuedProviderControlCommand(c.providerActivation,'FRESH',1024);
    if(activation.id!=='acceptance-activate'||activation.operation!=='ACTIVATE')fail();
    const hashValue=commands[1].input.expectedPins.binding.paymentHash;
    const grantId=commands[3].input.selectedGrantId;
    if(activation.argument.observerFileName!=='funding-observer-'+hashValue+'.sqlite')fail();
    const originalPayment = commands[3].input.originalPayment;
    const intake = selectOriginalIntake(provider, originalPayment);
    const plan=F({
      journalReply:line({providerJournalSetupResultVersion:1,status:'INITIALIZED',exitCode:0,records:0,revision:0,authority:'NONE',physicalRelease:'NOT_ESTABLISHED',nativeAcceptance:'NOT_ESTABLISHED'}),
      startupReply:reply('startup','START',{status:'LISTENING'}),
      activationCommand:c.providerActivation+'\n',
      activationReply:reply(activation.id,'ACTIVATE',{status:'ADMITTED',grantId,transactionHash:hashValue,activation:'EXPLICIT_LOCAL_OPERATOR',authority:'NONE'}),
      closeCommand:line({version:1,id:'acceptance-close',operation:'CLOSE',argument:null}),
      closeReply:reply('acceptance-close','CLOSE',{status:'CLOSED'}),
    });
    stage='PROVIDER_CONTROL_LIMITS';
    if (!providerControlFits(plan, prepared.channelLimits)) fail();
    const replyPins={};for(const [name,text]of Object.entries(plan))replyPins[name]=pin(text);
    const inputPins=F({...signer.summary.inputPins,...Object.fromEntries(EXTRA.map(name=>[name,pin(c[name])]))});
    const selectionDigest=hash(canonicalJson({signerSelectionDigest:signer.summary.selectionDigest,inputPins,replyPins}));
    const summary=F({...signer.summary,version:5,inputPins,selectionDigest,signerSelectionDigest:signer.summary.selectionDigest,
      providerReplyPins:F(replyPins),providerProcesses:1,journalSetupProcesses:1,providerActivationCommands:1,afterBuyerReply:2,
      providerBeforeCredential:true,providerClosedBeforeLedgerProbe:true,providerLifecycleAcceptance:'NOT_EXECUTED',
      fundingAcknowledgementCreatesGrantAuthority:false,observerAuthentication:'NOT_ESTABLISHED',loopbackRPCAuthentication:'NOT_ESTABLISHED',
      buyerReadRoutesIsolation:'NOT_ESTABLISHED',nativeFixtureAcceptance:'NOT_ESTABLISHED',
      selectedBuyerReadProfile:run.operatorBootstrapVersion===3?'LOOPBACK_QUALIFICATION_V1':'PUBLIC_PINNED_READS',
      buyerPublicReadFallback:false,publicReadRoutePolicyChanged:false});
    const token=F({providerAcceptanceVersion:1,summary});
    STATES.set(token,{plan,signer,intake,originalPayment,journal:provider.journal,providerProfile:c.providerProfile,
      payerOptions:JSON.parse(c.recoveryProfile).payerOptions,
      intakeReadEntered:false,payerReadEntered:false,journalReadEntered:false});return token;
  }catch{fail(stage);}
}
export function apiCreditProviderAcceptancePlan(token){if(arguments.length!==1)fail();return state(token).plan;}
export function apiCreditProviderAcceptanceSignerSelection(token){if(arguments.length!==1)fail();return state(token).signer;}

function selectOriginalIntake(provider, originalPayment) {
  const { serializedCheckpoint, expectedPins, resourceUrl } = fields(originalPayment, ['serializedCheckpoint','expectedPins','resourceUrl']);
  if (resourceUrl !== provider.funding.resourceUrl) fail('INTAKE');
  const checkpoint = restoreOriginalPaymentCheckpoint(serializedCheckpoint, expectedPins);
  const requirements = decodeB64Json(checkpoint.originalBytes.paymentRequirements, { maxDecodedBytes: 4096, maxEncodedBytes: 5464 });
  return F({ options: provider.intakeStore, selection: canonicalJson(provider.funding.selection),
    resourceUrl, issuedHeader: Buffer.from(canonicalJson(requirements)).toString('base64'), checkpoint });
}

function fundingCutpointPin(intake, providerProfile, providerSelectionDigest, commandPin) {
  return pin(canonicalJson({ providerProfilePin: pin(providerProfile), providerSelectionDigest, commandPin,
    originalHeaderSha256: hash(intake.checkpoint.originalBytes.paymentPayload),
    challengeHeaderSha256: hash(intake.issuedHeader), transactionHash: intake.checkpoint.binding.paymentHash }));
}

export function apiCreditFundingAckLossCutpointPin(token) {
  if (arguments.length !== 1) fail('FUNDING_ACK_LOSS_CUTPOINT');
  const selection = state(token);
  return fundingCutpointPin(selection.intake, selection.providerProfile, token.summary.selectionDigest,
    token.summary.fundingAckLossTranscriptPins.submitCommand);
}

function fundingJournalBinding(intake) {
  const caps = { maxDecodedBytes: 4096, maxEncodedBytes: 5464 };
  const payload = decodeB64Json(intake.checkpoint.originalBytes.paymentPayload, caps);
  const challenge = decodeB64Json(intake.issuedHeader, caps);
  return captureOriginalSelectedFundingJournalBinding(payload, payload.accepted, challenge);
}

export function apiCreditFundingAckLossJournalOriginalSha256(token) {
  if (arguments.length !== 1) fail('FUNDING_ACK_LOSS_JOURNAL');
  return hash(canonicalJson(fundingJournalBinding(state(token).intake).original));
}

/** Interpret the existingOnly journal's validated read after provider exit. */
export async function readApiCreditFundingAckLossJournal(token, officialPhase, readSnapshot) {
  const stage = 'FUNDING_ACK_LOSS_JOURNAL';
  if (arguments.length !== 3 || !['PENDING', 'SETTLED'].includes(officialPhase)
      || typeof readSnapshot !== 'function' || types.isProxy(readSnapshot) || !Object.isFrozen(readSnapshot)) fail(stage);
  const selected = state(token);
  if (selected.journalReadEntered) fail(stage);
  selected.journalReadEntered = true;
  const binding = fundingJournalBinding(selected.intake);
  const { schemaVersion, revision, records } = fields(await readSnapshot(selected.journal),
    ['schemaVersion', 'revision', 'records']);
  // This fixed FRESH journal starts at v1. Tombstoning would upgrade it to v2.
  if (schemaVersion !== 1 || !Number.isSafeInteger(revision) || !Array.isArray(records)
      || types.isProxy(records) || records.length > 1 || Reflect.ownKeys(records).length !== records.length + 1) fail(stage);
  let evidenceState = null, recordSha256 = null;
  if (records.length === 0) {
    if (revision !== 0 || officialPhase !== 'PENDING') fail(stage);
  } else {
    if (revision < 1) fail(stage);
    const identity = Object.keys(binding.original);
    const record = fields(Object.getOwnPropertyDescriptor(records, '0')?.value,
      [...identity, 'evidenceState', 'momentumEvidence', 'deliveryState', 'cachedResponse', 'createdAt', 'updatedAt']);
    same(Object.fromEntries(identity.map(key => [key, record[key]])), binding.original);
    evidenceState = record.evidenceState;
    if (record.deliveryState !== 'NONE' || record.cachedResponse !== null) fail(stage);
    if (evidenceState === 'SUBMISSION_ACKNOWLEDGED' || evidenceState === 'MOMENTUM_INCLUDED') {
      const projected = projectOriginalSelectedFundingJournalSnapshot({ revision, kind: 'record', entry: record }, binding);
      if (officialPhase === 'SETTLED' && !projected.success) fail(stage);
    } else if (officialPhase !== 'PENDING' || record.momentumEvidence !== null
        || !['VALIDATED', 'SUBMISSION_OUTCOME_UNKNOWN'].includes(evidenceState)) fail(stage);
    recordSha256 = hash(canonicalJson(record));
  }
  return F({ status: 'FUNDING_ACK_LOSS_SETTLEMENT_JOURNAL_MATCHED', schemaVersion, revision, records: records.length,
    originalSha256: hash(canonicalJson(binding.original)), evidenceState, recordSha256,
    authority: 'NONE', currentCanonicality: 'NOT_ESTABLISHED' });
}

/** Independently reconstruct the provider's one selected original without
 * passing any buyer command list, service proof, or credential on this pipe. */
export function captureApiCreditFundingAckLossProviderSelection(input) {
  if (arguments.length !== 1) fail('FUNDING_ACK_LOSS_CUTPOINT');
  const { providerProfile, originalPayment, providerSelectionDigest, cutpointPin, commandPin } = fields(input,
    ['providerProfile', 'originalPayment', 'providerSelectionDigest', 'cutpointPin', 'commandPin']);
  const stage = 'FUNDING_ACK_LOSS_CUTPOINT';
  const command = fields(commandPin, ['bytes', 'sha256']);
  if (typeof providerSelectionDigest !== 'string' || !/^[a-f0-9]{64}$/u.test(providerSelectionDigest)
      || !Number.isSafeInteger(command.bytes) || command.bytes < 1 || command.bytes > 262144
      || typeof command.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(command.sha256)) fail(stage);
  const provider = readIssuedProviderOperatorBootstrap(decodeIssuedProviderOperatorBootstrap(providerProfile));
  if (provider.providerBootstrapVersion !== 3 || provider.applicationMode !== 'FRESH'
      || provider.funding.pendingObservationMode !== 'JOURNAL_ONLY'
      || provider.transport.bind.host !== '127.0.0.1'
      || Number(loopbackOrigin(provider.transport.origin).port || 443) !== provider.transport.bind.port) fail(stage);
  const rpc = new URL(provider.chain.rpcUrl);
  if (rpc.protocol !== 'ws:' || rpc.hostname !== '127.0.0.1' || rpc.username || rpc.password || rpc.search || rpc.hash || rpc.pathname !== '/') fail(stage);
  const intake = selectOriginalIntake(provider, originalPayment);
  const expected = fundingCutpointPin(intake, providerProfile, providerSelectionDigest, command);
  same(expected, fields(cutpointPin, ['bytes', 'sha256']));
  const route = captureOfficialFundingPostHttpsRoute(intake.resourceUrl);
  const token = F({});
  FUNDING_LOSS_STATES.set(token, { intake, route, commandPin: F(command), cutpointPin: expected, entered: false });
  return token;
}

export function prepareApiCreditFundingAckLossCutpoint(token) {
  const stage = 'FUNDING_ACK_LOSS_CUTPOINT';
  const selected = FUNDING_LOSS_STATES.get(token);
  if (arguments.length !== 1 || selected === undefined || selected.entered) fail(stage);
  selected.entered = true;
  const { intake, route, commandPin, cutpointPin } = selected;
  const header = intake.checkpoint.originalBytes.paymentPayload;
  const matchesOriginal = F(request => {
    try { return captureOfficialFundingPostHttpsRequest(request, route).paymentSignature === header; }
    catch { return false; }
  });
  const verifySnapshot = F(snapshot => {
    const observed = observeProviderIntake(snapshot, intake, true);
    return F({ version: 1, status: 'FUNDING_ACK_LOSS_STOP_REQUESTED', commandPin, cutpointPin,
      transactionHash: observed.transactionHash, boundRowDigest: observed.boundRowDigest,
      officialRecordSha256: observed.officialRecordSha256, authority: 'NONE', nativeDeliveryLoss: 'NOT_ESTABLISHED' });
  });
  return F({ matchesOriginal, verifySnapshot });
}

export function captureApiCreditProviderLedgerProbeEnvelope(input) {
  if (arguments.length !== 1) fail();
  const { version, maximumOpenMs, selection } = fields(input, ['version', 'maximumOpenMs', 'selection']);
  if (version !== 1 || !Number.isSafeInteger(maximumOpenMs) || maximumOpenMs < 1 || maximumOpenMs > 120000) fail();
  const provider = captureApiCreditProviderAcceptanceSelection(selection);
  return F({ maximumOpenMs, provider, selection: apiCreditProviderAcceptanceSignerSelection(provider) });
}

/** Project the independently selected original after the fixed intake reader closes. */
export function readApiCreditProviderAcceptanceIntake(token, readSnapshot) {
  if (arguments.length !== 2) fail('INTAKE');
  return readProviderIntake(token, readSnapshot, false);
}

export function readApiCreditFundingAckLossProviderIntake(token, readSnapshot) {
  if (arguments.length !== 2) fail('INTAKE');
  return readProviderIntake(token, readSnapshot, true);
}

function readProviderIntake(token, readSnapshot, acknowledgementLost) {
  if (typeof readSnapshot !== 'function' || types.isProxy(readSnapshot) || !Object.isFrozen(readSnapshot)) fail('INTAKE');
  const selected = state(token);
  if (selected.intakeReadEntered) fail('INTAKE');
  selected.intakeReadEntered = true;
  const { intake } = selected;
  const observed = observeProviderIntake(readSnapshot(intake.options), intake, acknowledgementLost);
  return F({ ...observed, storeCloseReturned: true });
}

function observeProviderIntake(snapshot, intake, acknowledgementLost) {
  const { rows, outcome } = fields(snapshot, ['rows', 'outcome']);
  if (!Array.isArray(rows) || types.isProxy(rows) || rows.length !== 1 || Reflect.ownKeys(rows).length !== 2) fail('INTAKE');
  const row = Object.getOwnPropertyDescriptor(rows, '0')?.value;
  const boundRowDigest = issuedFundingGrantBoundRowDigest(row);
  const record = inspectOfficialFundingPostCustodyRecord(outcome);
  const { checkpoint } = intake;
  const phaseMatches = acknowledgementLost
    ? JSON.parse(outcome).version === 1 && record.observations === 0 && (record.phase === 'PENDING' || record.phase === 'SETTLED')
    : record.phase === 'SETTLED';
  if (row.status !== 'BOUND' || !phaseMatches
      || row.issue.resourceUrl !== intake.resourceUrl || canonicalJson(row.issue.selection) !== intake.selection
      || row.binding?.transactionHash !== checkpoint.binding.paymentHash
      || row.issue.frame.paymentRequiredHeader !== intake.issuedHeader
      || record.transactionHash !== checkpoint.binding.paymentHash
      || record.originalHeader !== checkpoint.originalBytes.paymentPayload) fail('INTAKE');
  return F({ status: 'PROVIDER_ORIGINAL_INTAKE_MATCHED', originals: 1,
    transactionHash: row.binding.transactionHash, boundRowDigest,
    officialRecordSha256: hash(outcome), officialPhase: record.phase,
    ...(acknowledgementLost ? { officialObservations: record.observations } : {}),
    purchaseRequirementsSha256: checkpoint.digests.paymentRequirements,
    paymentPayloadSha256: checkpoint.digests.paymentPayload,
    atomicSnapshot: true, authority: 'NONE' });
}

/** Inspect only the retained payer's original after its read-only owner has
 * closed. A provider BOUND result leaves this client outcome ambiguous. */
export function readApiCreditFundingAckLossPayerFunding(token, readSnapshot, requireOpening) {
  const stage = 'FUNDING_ACK_LOSS_PAYER';
  if (arguments.length !== 3 || [readSnapshot, requireOpening].some(fn =>
    typeof fn !== 'function' || types.isProxy(fn) || !Object.isFrozen(fn))) fail(stage);
  const selected = state(token);
  if (selected.payerReadEntered) fail(stage);
  selected.payerReadEntered = true;
  const { databasePath, allowedRoot, custodyPolicy } = selected.payerOptions;
  const profile = decodeApiCreditFundingInspectionProfile(canonicalJson({
    fundingInspectionVersion: 1, originalPayment: selected.originalPayment,
    payerOptions: { databasePath, allowedRoot, custodyPolicy },
  }));
  try {
    let serviceRecordsAbsent;
    const captured = consumeApiCreditFundingInspectionProfile(profile);
    const observed = runApiCreditFundingSnapshotInspection(F({ profile: captured, requireOpening,
      readSnapshot: F(options => {
        const receipt = readSnapshot(F({ databasePath: options.databasePath, allowedRoot: options.allowedRoot,
          resourceUrl: options.fundingResourceUrl, custodyPolicy: options.custodyPolicy }));
        // The product reader still owns validation of opaque receipts.
        if (receipt !== null && typeof receipt === 'object' && !types.isProxy(receipt)) {
          serviceRecordsAbsent = Object.getOwnPropertyDescriptor(receipt, 'serviceRecordsAbsent')?.value;
        }
        return receipt;
      }),
    }));
    if (observed.localStatus !== 'OUTCOME_UNKNOWN' || observed.revision !== 3
        || !observed.ambiguityLatched || serviceRecordsAbsent !== true) fail(stage);
    return F({ status: 'FUNDING_ACK_LOSS_PAYER_ORIGINAL_MATCHED', localStatus: observed.localStatus,
      revision: observed.revision, paymentHash: observed.paymentHash, fundingCheckpointSha256: profile.checkpointDigest,
      serviceRecordsAbsent, ambiguityLatched: true, storeCloseObserved: observed.storeCloseObserved,
      authority: observed.authority });
  } finally { releaseApiCreditFundingInspectionProfile(profile); }
}
