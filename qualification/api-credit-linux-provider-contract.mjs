// Pure provider/buyer fixture binding. No provider process, key, file or RPC.
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { types } from 'node:util';
import { canonicalJson } from '../src/canonical.js';
import { decodeIssuedProviderOperatorBootstrap, readIssuedProviderOperatorBootstrap } from '../src/issued-provider-operator-bootstrap.js';
import { decodeIssuedProviderJournalSetup } from '../src/issued-provider-journal-setup.js';
import { decodeIssuedProviderControlCommand } from '../src/issued-provider-operator-control.js';
import {
  captureOriginalFundingGrantRoute,
  createOriginalFundingGrantWireRequest,
} from '../src/service-credit-original-grant-http-binding.js';
import { restoreOriginalPaymentCheckpoint } from '../src/service-credit-pilot-original-payment-checkpoint.js';
import { inspectOfficialFundingPostCustodyRecord } from '../src/official-funding-post-custody-record.js';
import { issuedFundingGrantBoundRowDigest } from '../src/x402-issued-funding-grant-recovery.js';
import { decodeB64Json } from '../src/x402-wire.js';
import { decodeApiCreditFundingInspectionProfile, consumeApiCreditFundingInspectionProfile,
  releaseApiCreditFundingInspectionProfile } from '../src/api-credit-funding-inspection-profile.js';
import { runApiCreditFundingSnapshotInspection } from '../src/api-credit-funding-inspection-owner.js';
import { captureApiCreditHandoffRefusalLedger } from './api-credit-linux-ledger-contract.mjs';
import { captureApiCreditSignerAcceptanceSelection } from './api-credit-linux-signer-contract.mjs';
import { captureOfficialFundingPostHttpsRoute, captureOfficialFundingPostHttpsRequest } from '../src/x402-official-funding-post-https-request-binding.js';
import { createIssuedFundingPostSdkResourceBinding } from '../src/x402-issued-funding-post-sdk-resource.js';
import { createFundingBoundResponseLossGate } from './funding-bound-response-loss-gate.mjs';

const F=Object.freeze,STATES=new WeakMap(),FUNDING_LOSS_STATES=new WeakMap();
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

// Match the provider ingress's explicit header accounting: name, colon/space,
// value, CRLF, and the final empty line. Node may apply other parser limits.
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
  return linuxProviderRequestHeadersFit(limits, origin.host, fundingHeaders)
    && linuxProviderRequestHeadersFit(limits, route.authority, grantRequest.headers)
    && commands.slice(4, -2).every(({ input }) =>
      linuxProviderRequestHeadersFit(limits, origin.host, { Authorization: input.authorizationHeader, 'Content-Length': '0' }));
}

function providerControlFits(plan, limits) {
  const input = [plan.activationCommand, plan.closeCommand].map(frame => Buffer.byteLength(frame));
  const output = [plan.startupReply, plan.activationReply, plan.closeReply].map(frame => Buffer.byteLength(frame));
  // The native line channel counts LF in stream totals and excludes it from
  // the line limit. The journal initializer uses a separate channel.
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
    if (signer.summary.receiptCodesDeferred !== true) fail('PROVIDER_RECEIPT_TEMPLATE');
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
    const intake = selectOriginalIntake(provider, commands[3].input.originalPayment);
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
    STATES.set(token,{plan,signer,intake,providerProfile:c.providerProfile,originalPayment:commands[3].input.originalPayment,
      payerOptions:JSON.parse(c.recoveryProfile).payerOptions,payerReadEntered:false,fundingAckLossEntered:false});
    return token;
  }catch{fail(stage);}
}
export function apiCreditProviderAcceptancePlan(token){if(arguments.length!==1)fail();return state(token).plan;}
export function apiCreditProviderAcceptanceSignerSelection(token){if(arguments.length!==1)fail();return state(token).signer;}

function selectOriginalIntake(provider, originalPayment) {
  const { serializedCheckpoint, expectedPins, resourceUrl } = fields(originalPayment,
    ['serializedCheckpoint', 'expectedPins', 'resourceUrl']);
  if (resourceUrl !== provider.funding.resourceUrl) fail('FUNDING_ACK_LOSS_CUTPOINT');
  const checkpoint = restoreOriginalPaymentCheckpoint(serializedCheckpoint, expectedPins);
  const issuedHeader = Buffer.from(canonicalJson(decodeB64Json(checkpoint.originalBytes.paymentRequirements,
    { maxDecodedBytes: 4096, maxEncodedBytes: 5464 }))).toString('base64');
  return F({ options: provider.intakeStore, selection: canonicalJson(provider.funding.selection),
    resourceUrl, issuedHeader, checkpoint });
}

function selectFundingAckLossCutpoint(intake, providerSelectionDigest) {
  const route = captureOfficialFundingPostHttpsRoute(intake.resourceUrl);
  const originalHeader = intake.checkpoint.originalBytes.paymentPayload;
  const payment = decodeB64Json(originalHeader, { maxEncodedBytes: 5464, maxDecodedBytes: 4096 });
  const { transaction, intentDigest } = payment.payload;
  const issued = createIssuedFundingPostSdkResourceBinding(F({
    status: 402, paymentRequiredHeader: intake.issuedHeader, body: 'Payment Required',
  }), intake.resourceUrl).selection();
  const [, first, second] = issued.resource.tags;
  const digest = (domain, value) => 'sha256:' + hash(domain + '\0' + canonicalJson(value));
  const expected = F({
    selectionKey: digest('zenon-x402:funding-intake-selection-v1', {
      ledgerDomain: intake.options.ledgerDomain, selection: JSON.parse(intake.selection),
    }),
    resourceUrl: intake.resourceUrl,
    fundingCommitment: 'sha256:' + first + second,
    transactionHash: intake.checkpoint.binding.paymentHash,
    payloadDigest: digest('zenon-x402:funding-intake-payment-payload-v1', {
      x402Version: payment.x402Version, resource: payment.resource, accepted: payment.accepted, transaction, intentDigest,
    }),
    intentDigest,
    paymentRequiredHeader: intake.issuedHeader,
  });
  const cutpointPin = pin(canonicalJson({ expected, originalHeaderSha256: hash(originalHeader),
    providerSelectionDigest }));
  return { route, originalHeader, expected, cutpointPin };
}

export function apiCreditFundingAckLossCutpointPin(token) {
  if (arguments.length !== 1) fail('FUNDING_ACK_LOSS_CUTPOINT');
  return selectFundingAckLossCutpoint(state(token).intake, token.summary.selectionDigest).cutpointPin;
}

// Reconstruct the preflight cutpoint in the provider child without transferring
// the buyer's service command list, grant proofs or credential.
export function captureApiCreditFundingAckLossProviderSelection(input) {
  if (arguments.length !== 1) fail('FUNDING_ACK_LOSS_CUTPOINT');
  const { providerProfile, originalPayment, providerSelectionDigest, cutpointPin } = fields(input,
    ['providerProfile', 'originalPayment', 'providerSelectionDigest', 'cutpointPin']);
  if (typeof providerSelectionDigest !== 'string' || !/^[a-f0-9]{64}$/.test(providerSelectionDigest))
    fail('FUNDING_ACK_LOSS_CUTPOINT');
  const provider = readIssuedProviderOperatorBootstrap(decodeIssuedProviderOperatorBootstrap(providerProfile));
  if (provider.providerBootstrapVersion !== 3 || provider.applicationMode !== 'FRESH'
      || provider.funding.pendingObservationMode !== 'JOURNAL_ONLY' || provider.transport.bind.host !== '127.0.0.1'
      || Number(loopbackOrigin(provider.transport.origin).port || 443) !== provider.transport.bind.port)
    fail('FUNDING_ACK_LOSS_CUTPOINT');
  const selection = selectFundingAckLossCutpoint(selectOriginalIntake(provider, originalPayment), providerSelectionDigest);
  const declaredPin = fields(cutpointPin, ['bytes', 'sha256']);
  same(selection.cutpointPin, declaredPin);
  const token = F({});
  FUNDING_LOSS_STATES.set(token, { selection, fundingAckLossEntered: false });
  return token;
}

/** Bind the existing one-shot loss gate to the selected loopback request.
 * The qualification host supplies only its owned request actuator and a
 * synchronous read of the already-open provider intake. */
export function createApiCreditFundingAckLossCutpoint(token, readBySelectionKey) {
  if (arguments.length !== 2 || typeof readBySelectionKey !== 'function'
      || types.isProxy(readBySelectionKey) || !Object.isFrozen(readBySelectionKey)) fail('FUNDING_ACK_LOSS_CUTPOINT');
  const bridge = FUNDING_LOSS_STATES.get(token);
  const selected = bridge ?? state(token);
  if (selected.fundingAckLossEntered) fail('FUNDING_ACK_LOSS_CUTPOINT');
  selected.fundingAckLossEntered = true;
  const { route, originalHeader, expected, cutpointPin } = bridge?.selection
    ?? selectFundingAckLossCutpoint(selected.intake, token.summary.selectionDigest);
  let boundRowDigest = null;
  const gate = createFundingBoundResponseLossGate(F({
    expected,
    readSnapshot: F(() => {
      const row = fields(readBySelectionKey(expected.selectionKey), ['status', 'issue', 'binding']);
      if (row.status !== 'BOUND') return null;
      const issue = row.issue, binding = row.binding;
      const publication = ownData(binding, 'publication');
      const payload = ownData(ownData(publication, 'paymentPayload'), 'payload');
      boundRowDigest = issuedFundingGrantBoundRowDigest(row);
      return F({
        status: row.status,
        selectionKey: ownData(issue, 'selectionKey'),
        resourceUrl: ownData(issue, 'resourceUrl'),
        fundingCommitment: ownData(ownData(issue, 'challenge'), 'fundingCommitment'),
        transactionHash: ownData(binding, 'transactionHash'),
        payloadDigest: ownData(binding, 'payloadDigest'),
        intentDigest: ownData(payload, 'intentDigest'),
        paymentRequiredHeader: ownData(ownData(issue, 'frame'), 'paymentRequiredHeader'),
      });
    }),
  }));
  const matchesOriginal = F(function matchesOriginal(request) {
    if (arguments.length !== 1) fail('FUNDING_ACK_LOSS_CUTPOINT');
    try { return captureOfficialFundingPostHttpsRequest(request, route).paymentSignature === originalHeader; }
    catch { return false; }
  });
  return F({
    cutpointPin,
    matchesOriginal,
    armOriginal: F(function armOriginal(request, stopTransport) {
      if (arguments.length !== 2) fail('FUNDING_ACK_LOSS_CUTPOINT');
      if (!matchesOriginal(request)) return false;
      return gate.arm(stopTransport) && gate.beginForward();
    }),
    observeBound: gate.fundingBoundCallback,
    receipt: F(function receipt() {
      if (arguments.length !== 0) fail('FUNDING_ACK_LOSS_CUTPOINT');
      const observed = gate.inspect();
      if (observed.phase !== 'BOUND_STOP_REQUESTED' || observed.unknown || !observed.boundMatched
          || !observed.stopVoidObserved || observed.armAttempts !== 1 || observed.callbackEntries !== 1
          || observed.readAttempts !== 1 || observed.stopAttempts !== 1) fail('FUNDING_ACK_LOSS_CUTPOINT');
      return F({ version: 1, status: observed.phase, cutpointPin, boundRowDigest,
        authority: observed.authority, nativeDeliveryLoss: observed.nativeDeliveryLoss,
        physicalResourceRelease: observed.physicalResourceRelease });
    }),
    inspect: gate.inspect,
  });
}

function ownData(value, name) {
  if (value === null || typeof value !== 'object' || types.isProxy(value)) fail('FUNDING_ACK_LOSS_CUTPOINT');
  const item = Object.getOwnPropertyDescriptor(value, name);
  if (!item?.enumerable || !Object.hasOwn(item, 'value')) fail('FUNDING_ACK_LOSS_CUTPOINT');
  return item.value;
}

/** Rebuild the same provider-bound selection before any ledger acquisition. */
export function captureApiCreditProviderLedgerProbeEnvelope(input, stoppedBeforeGrant = false) {
  if (arguments.length < 1 || arguments.length > 2 || typeof stoppedBeforeGrant !== 'boolean') fail();
  const { version, maximumOpenMs, selection } = fields(input, ['version', 'maximumOpenMs', 'selection']);
  if (version !== 1 || !Number.isSafeInteger(maximumOpenMs) || maximumOpenMs < 1 || maximumOpenMs > 120000) fail();
  const provider = captureApiCreditProviderAcceptanceSelection(selection);
  const ledgerSelection = stoppedBeforeGrant
    ? captureApiCreditHandoffRefusalLedger(state(provider).providerProfile)
    : apiCreditProviderAcceptanceSignerSelection(provider);
  return F({ maximumOpenMs, provider, selection: ledgerSelection });
}

/** Project history after the selected intake reader has returned and closed. */
export function readApiCreditProviderAcceptanceIntake(token, readSnapshot, stoppedBeforeGrant = false) {
  if (arguments.length < 2 || arguments.length > 3 || typeof stoppedBeforeGrant !== 'boolean') fail('INTAKE');
  const { intake } = state(token);
  const { rows, outcome } = readSnapshot(intake.options);
  const record = inspectOfficialFundingPostCustodyRecord(outcome);
  const [row] = rows;
  const { checkpoint } = intake;
  // An intake BOUND reply also permits a first PENDING result. Only the
  // completed service scenario requires a SETTLED result for activation.
  const phaseMatches = stoppedBeforeGrant
    ? record.observations === 0 && (record.phase === 'SETTLED' || record.phase === 'PENDING')
    : record.phase === 'SETTLED';
  if (rows.length !== 1 || row.status !== 'BOUND' || !phaseMatches
      || row.issue.resourceUrl !== intake.resourceUrl
      || canonicalJson(row.issue.selection) !== intake.selection
      || row.binding?.transactionHash !== checkpoint.binding.paymentHash
      || row.issue.frame.paymentRequiredHeader !== intake.issuedHeader
      || record.transactionHash !== checkpoint.binding.paymentHash
      || record.originalHeader !== checkpoint.originalBytes.paymentPayload) fail('INTAKE');
  return F({ status: 'PROVIDER_ORIGINAL_INTAKE_MATCHED', originals: 1,
    transactionHash: row.binding.transactionHash,
    boundRowDigest: issuedFundingGrantBoundRowDigest(row),
    officialRecordSha256: hash(outcome), officialPhase: record.phase,
    purchaseRequirementsSha256: checkpoint.digests.paymentRequirements,
    paymentPayloadSha256: checkpoint.digests.paymentPayload,
    atomicSnapshot: true, storeCloseReturned: true, authority: 'NONE' });
}

/** The refused handoff must retain the exact BOUND original and no service history. */
export function readApiCreditHandoffRefusalPayerFunding(token, readSnapshot, requireOpening) {
  if (arguments.length !== 3) fail('REFUSAL_PAYER');
  return readPreGrantPayerFunding(token, readSnapshot, requireOpening, false);
}

/** After a lost acknowledgement, observe the original with ambiguity still latched. */
export function readApiCreditFundingAckLossPayerFunding(token, readSnapshot, requireOpening) {
  if (arguments.length !== 3) fail('FUNDING_ACK_LOSS_PAYER');
  return readPreGrantPayerFunding(token, readSnapshot, requireOpening, true);
}

function readPreGrantPayerFunding(token, readSnapshot, requireOpening, acknowledgementLost) {
  const stage = acknowledgementLost ? 'FUNDING_ACK_LOSS_PAYER' : 'REFUSAL_PAYER';
  if (typeof readSnapshot !== 'function' || types.isProxy(readSnapshot)
      || !Object.isFrozen(readSnapshot)) fail(stage);
  const selected = state(token);
  if (selected.payerReadEntered) fail(stage);
  selected.payerReadEntered = true;
  const { databasePath, allowedRoot, custodyPolicy } = selected.payerOptions;
  const profile = decodeApiCreditFundingInspectionProfile(canonicalJson({
    fundingInspectionVersion: 1, originalPayment: selected.originalPayment,
    payerOptions: { databasePath, allowedRoot, custodyPolicy },
  }));
  let serviceRecordsAbsent;
  try {
    const observed = runApiCreditFundingSnapshotInspection(F({
      profile: consumeApiCreditFundingInspectionProfile(profile), requireOpening,
      readSnapshot: F(options => {
        const receipt = readSnapshot(F({ databasePath: options.databasePath, allowedRoot: options.allowedRoot,
          resourceUrl: options.fundingResourceUrl, custodyPolicy: options.custodyPolicy }));
        // Let the existing inspection owner validate and retain unsupported receipts.
        if (receipt !== null && typeof receipt === 'object' && !types.isProxy(receipt)) {
          serviceRecordsAbsent = Object.getOwnPropertyDescriptor(receipt, 'serviceRecordsAbsent')?.value;
        }
        return receipt;
      }),
    }));
    // The fresh prefix writes PREPARED, ATTEMPT_FENCED and one original outcome.
    const expectedStatus = acknowledgementLost ? 'OUTCOME_UNKNOWN' : 'BOUND';
    if (observed.localStatus !== expectedStatus || observed.revision !== 3
        || observed.ambiguityLatched !== acknowledgementLost || serviceRecordsAbsent !== true) fail(stage);
    const status = acknowledgementLost ? 'FUNDING_ACK_LOSS_PAYER_ORIGINAL_MATCHED'
      : 'HANDOFF_REFUSAL_PAYER_FUNDING_MATCHED';
    return F({ status, localStatus: observed.localStatus,
      revision: observed.revision, paymentHash: observed.paymentHash, fundingCheckpointSha256: profile.checkpointDigest,
      serviceRecordsAbsent, ambiguityLatched: observed.ambiguityLatched, storeCloseObserved: observed.storeCloseObserved,
      authority: observed.authority });
  } finally {
    releaseApiCreditFundingInspectionProfile(profile);
  }
}
