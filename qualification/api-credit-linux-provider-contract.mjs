// Pure provider/buyer fixture binding. No provider process, key, file or RPC.
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { types } from 'node:util';
import { canonicalJson } from '../src/canonical.js';
import { decodeIssuedProviderOperatorBootstrap, readIssuedProviderOperatorBootstrap, readIssuedProviderHeaderMinimums,
  requiredIssuedProviderHeaderBytes } from '../src/issued-provider-operator-bootstrap.js';
import { captureIssuedProviderChainSelection } from '../src/issued-provider-chain-selection.js';
import { InMemoryServiceCreditModel } from '../src/service-credit-model.js';
import { createServiceCreditExecutionContract } from '../src/service-credit-execution-contract.js';
import { decodeIssuedProviderJournalSetup } from '../src/issued-provider-journal-setup.js';
import { decodeIssuedProviderControlCommand, measureIssuedProviderControlReplies } from '../src/issued-provider-operator-control.js';
import { captureOfficialFundingPostCustodyContext, requireOfficialFundingPostCustodyContext } from '../src/official-funding-post-custody-record.js';
import { captureOriginalFundingGrantRoute, createOriginalFundingGrantWireRequest,
  ORIGINAL_FUNDING_GRANT_PATH } from '../src/service-credit-original-grant-http-binding.js';
import { SERVICE_CREDIT_HTTP_PATH } from '../src/service-credit-http.js';
import { captureServiceCreditOriginalFundingGrantQuery } from '../src/service-credit-original-funding-grant.js';
import { restoreOriginalPaymentCheckpoint } from '../src/service-credit-pilot-original-payment-checkpoint.js';
import { issuedFundingGrantBoundRowDigest } from '../src/x402-issued-funding-grant-recovery.js';
import { decodeB64Json, MAX_X402_HEADER_ENCODED_BYTES } from '../src/x402-wire.js';
import { captureApiCreditLinuxGrantInputs, captureApiCreditLinuxRpcInputs, captureLinuxRequestPlan,
  projectLinuxAuthorizationBytes, projectLinuxBuyerChannel, projectLinuxBuyerServiceBytes } from './api-credit-linux-acceptance-contract.mjs';
import { captureApiCreditSignerAcceptanceSelection } from './api-credit-linux-signer-contract.mjs';

const F=Object.freeze,STATES=new WeakMap();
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

// Keep raw counts in reports. Admission must also fit the HTTP parser.
function measureHeaders(limits, authority, requestTarget, explicitHeaders, projectedValueBytes) {
  const headers = [['Host', authority], ['Connection', 'close'], ...Object.entries(explicitHeaders)];
  const bytes = headers.reduce((total, [name, value]) =>
    total + Buffer.byteLength(name) + Buffer.byteLength(value) + 4, 2 + projectedValueBytes);
  if (headers.length > limits.maxHeaderCount) return null;
  return requiredIssuedProviderHeaderBytes(bytes, headers.length, requestTarget) <= limits.maxHeaderBytes ? bytes : null;
}

export function linuxProviderRequestHeadersFit(limits, authority, explicitHeaders) {
  return measureHeaders(limits, authority, SERVICE_CREDIT_HTTP_PATH, explicitHeaders, 0) !== null;
}

function projectedHeaders(provider, requestTarget, headers, valueBytes) {
  const { limits, origin } = provider.transport;
  const bytes = measureHeaders(limits, new URL(origin).host, requestTarget, headers, valueBytes);
  if (bytes === null) fail('PROVIDER_WIRE_LIMITS');
  return bytes;
}

function decodeProviderProfile(text) {
  try { return decodeIssuedProviderOperatorBootstrap(text); }
  catch (error) {
    if (error?.code === 'ISSUED_PROVIDER_HEADER_LIMITS') fail('PROVIDER_WIRE_LIMITS');
    if (error?.code === 'ISSUED_PROVIDER_STATE_CAPACITY') fail('PROVIDER_STATE_CAPACITY');
    if (error?.code === 'ISSUED_PROVIDER_JOURNAL_CAPACITY') fail('PROVIDER_JOURNAL_CAPACITY');
    if (error?.code === 'ISSUED_PROVIDER_CONTROL_LIMITS'
        || error?.code === 'buyer_original_funding_command_limits_rejected') fail('PROVIDER_CONTROL_LIMITS');
    throw error;
  }
}

function fundingHeaderBytes(commands, origin, limits) {
  const ready = JSON.parse(commands[1].input.originalGrantQueryProfile);
  const { resourceUrl, serializedCheckpoint, expectedPins } = ready.originalPayment;
  const route = captureOriginalFundingGrantRoute(resourceUrl, ready.originalFunding.paymentResourceDigest);
  const checkpoint = restoreOriginalPaymentCheckpoint(serializedCheckpoint, expectedPins);
  const grantRequest = createOriginalFundingGrantWireRequest(route, {
    queryVersion: 1, requestId: ready.query.requestId, originalFunding: ready.originalFunding,
  }, ready.query.proof);
  const fundingHeaders = { 'Content-Length': '0', 'PAYMENT-SIGNATURE': checkpoint.originalBytes.paymentPayload };
  // Allow for the larger of the two supported empty POST framings.
  const funding = measureHeaders(limits, origin.host, '/funding', fundingHeaders, 0);
  const grantLookup = measureHeaders(limits, route.authority, route.requestTarget, grantRequest.headers, 0);
  if (funding === null || grantLookup === null) fail('PROVIDER_WIRE_LIMITS');
  return { funding, grantLookup };
}

function providerWireFits(commands, origin, limits) {
  fundingHeaderBytes(commands, origin, limits);
  return commands.slice(4, -2).every(({ input }) =>
    linuxProviderRequestHeadersFit(limits, origin.host, { Authorization: input.authorizationHeader, 'Content-Length': '0' }));
}

const ACTIVATION_ID = 'acceptance-activate';
function providerControlFrames(activation, grantId, transactionHash) {
  return {
    startupReply: reply('startup', 'START', { status: 'LISTENING' }),
    activationCommand: line(activation),
    activationReply: reply(activation.id, 'ACTIVATE', { status: 'ADMITTED', grantId,
      transactionHash, activation: 'EXPLICIT_LOCAL_OPERATOR', authority: 'NONE' }),
    closeCommand: line({ version: 1, id: 'acceptance-close', operation: 'CLOSE_RECEIPTS', argument: null }),
    // Pin a fixed-width template. Only the buyer's original replies can
    // supply the expected digest. A provider cannot supply its own target.
    closeReply: reply('acceptance-close', 'CLOSE_RECEIPTS', {
      status: 'CLOSED', executionCalls: 100, receiptCodesDigest: 'x'.repeat(64),
    }),
  };
}

// All variable parts of these canonical frames are fixed-width ASCII.
// Non-hex padding measures their size without selecting a record or grant.
function projectedControlFrames() {
  const width = 'x'.repeat(64);
  return providerControlFrames({
    version: 1, id: ACTIVATION_ID, operation: 'ACTIVATE',
    argument: { observerFileName: 'funding-observer-' + width + '.sqlite', recordKey: 'sha256:' + width },
  }, 'grant_' + width, width);
}

function providerControlFits(plan, limits) {
  const input = [plan.activationCommand, plan.closeCommand].map(frame => Buffer.byteLength(frame));
  // The success transcript still requires ADMITTED. Leave room for the
  // provider to report a verified late payment instead, and for CLOSE.
  const { activationBytes } = measureIssuedProviderControlReplies(ACTIVATION_ID);
  const output = [Buffer.byteLength(plan.startupReply), Math.max(activationBytes, Buffer.byteLength(plan.activationReply)),
    Buffer.byteLength(plan.closeReply)];
  // The line channel counts LF in stream totals and excludes it from the
  // line limit. Journal initialization uses a separate channel.
  return input.length <= limits.maxCommands
    && input.reduce((sum, size) => sum + size, 0) <= limits.maxInputBytes
    && output.reduce((sum, size) => sum + size, 0) <= limits.maxOutputBytes
    && Math.max(...input, ...output) - 1 <= limits.maxLineBytes;
}

function requireCleanProvider(prepared) {
  const provider = readIssuedProviderOperatorBootstrap(prepared);
  if (provider.providerBootstrapVersion !== 3 || provider.applicationMode !== 'FRESH'
      || provider.funding.pendingObservationMode !== 'JOURNAL_ONLY') fail();
  return provider;
}

function requireProviderPurchase(provider, run) {
  const purchase = JSON.parse(run.purchaseExpectationJson);
  same(provider.offer, purchase.offer);
  same(provider.funding.selection, purchase.selection);
  same(provider.funding.terms, purchase.terms);
  if (provider.offer.costPolicyId !== 'execution-receipt-unit-v1'
      || provider.service.productId !== 'execution-receipt-v1'
      || provider.funding.resourceUrl !== run.configuration.storeOptions.resourceUrl) fail();
  const origin = loopbackOrigin(provider.transport.origin);
  if (provider.transport.bind.host !== '127.0.0.1'
      || provider.transport.bind.port !== Number(origin.port || 443)) fail();
  const selectedChain = captureIssuedProviderChainSelection(provider.chain, provider.funding.terms.requirement);
  if (selectedChain.boundRpcUrl !== undefined || selectedChain.environment.ZENON_RPC_URL !== provider.chain.rpcUrl) fail();
  return origin;
}

// Use the same V3 run constraints before preparing service originals and
// when selecting the three additional probes. Both profiles are decoded.
export function requireLinuxCleanRunLimits(buyer, provider) {
  if (buyer.operatorBootstrapVersion !== 3 || buyer.productProfileVersion !== 3
      || buyer.loopbackRead?.profile !== 'LOOPBACK_QUALIFICATION_V1') fail();
  const { bind, origin, limits } = provider.transport;
  const rpcPort = Number(new URL(provider.chain.rpcUrl).port);
  const ports = [buyer.loopbackRead.port, rpcPort, bind.port];
  if (ports.some(port => !Number.isSafeInteger(port) || port < 1024 || port > 65535)
      || new Set(ports).size !== ports.length) fail();
  const service = buyer.configuration.serviceOptions.transportOptions;
  if (service.origin !== origin || service.handshakeDeadlineMs > service.requestDeadlineMs) fail();
  for (const key of ['requestDeadlineMs', 'handshakeDeadlineMs', 'closeGraceMs']) {
    if (!Number.isSafeInteger(service[key]) || service[key] < 1 || service[key] > 30000) fail();
  }
  if (limits.maxRequestStarts < 109 || limits.maxConnectionStarts < 109) fail();
}

// Mirror the name checks in fixture_paths before preparing the 100 requests.
// Only the runner can establish that these directories exist and are private.
function requireCleanStorageLayout(buyer, provider, transactionHash) {
  if (typeof transactionHash !== 'string' || !/^[a-f0-9]{64}$/u.test(transactionHash)) fail('PROVIDER_STORAGE');
  if (buyer.spendingFile.storageProfile.mode !== 'CREATE_NEW') fail('PROVIDER_STORAGE');
  const payer = buyer.configuration.storeOptions.databasePath;
  const spending = buyer.spendingFile.storageProfile.databasePath;
  const intake = provider.intakeStore.databasePath;
  const observerRoot = provider.funding.observerRoot;
  const observer = join(observerRoot, 'funding-observer-' + transactionHash + '.sqlite');
  const databases = [payer, spending, provider.serviceStore.databasePath, intake, observer];
  const planned = [...databases, provider.journal.directory];
  const names = databases.flatMap(file => ['', '-journal', '-wal', '-shm'].map(suffix => file + suffix));
  names.push(provider.journal.directory);

  // All parents must already exist, while every planned name must be absent.
  // Three owners also reserve all siblings beginning with their name and '-'.
  if (new Set(names).size !== names.length
      || names.some(name => planned.some(path => path.startsWith(name + '/')))
      || [payer, intake, observer].some(file => planned.some(path => path.startsWith(file + '-')))) {
    fail('PROVIDER_STORAGE');
  }
  // Spending has exclusive use of its parent. Neither initially empty
  // directory can contain a required subdirectory at launch.
  const roots = planned.map(path => dirname(path));
  const spendingRoot = buyer.spendingFile.allowedRoot;
  if (roots.includes('/') || roots.filter(root => root === spendingRoot).length !== 1
      || roots.some(root => root.startsWith(spendingRoot + '/') || root.startsWith(observerRoot + '/'))) {
    fail('PROVIDER_STORAGE');
  }
}

// Compact selections have no recovery proof or manifest yet. The same
// provider must later fit decodeApiCreditRecoveryInspectionProfile. Leave
// the full selection on that independent product decoder.
function selectCompactProvider(providerProfile, buyer, transactionHash) {
  const prepared = decodeProviderProfile(providerProfile);
  const provider = requireCleanProvider(prepared);
  const origin = requireProviderPurchase(provider, buyer);
  const store = provider.serviceStore;
  const { allowedRoot, databasePath } = buyer.configuration.storeOptions;
  if (store.busyTimeoutMs > 5000 || store.maxStateBytes > 1048576 || store.maxRequests > 1024
      || allowedRoot !== store.allowedRoot || allowedRoot.length < 2 || dirname(databasePath) !== allowedRoot
      || [databasePath, store.databasePath].some(path => /[\x00-\x1f\x7f]/u.test(path))
      || ['', '-wal', '-shm', '-journal'].some(suffix =>
        store.databasePath === databasePath + suffix || databasePath === store.databasePath + suffix)) {
    fail('RECOVERY_STORAGE');
  }
  requireCleanStorageLayout(buyer, provider, transactionHash);
  // No setup profile yet. Check that even the smallest operation budget
  // can encode the selected journal and device under the setup contract.
  try {
    decodeIssuedProviderJournalSetup(canonicalJson({
      providerJournalSetupVersion: 1, journal: provider.journal,
      expectedDevice: buyer.spendingFile.filePolicy.expectedDevice, operationBudgetMs: 1,
    }));
  } catch { fail('PROVIDER_JOURNAL'); }
  requireLinuxCleanRunLimits(buyer, provider);
  if (!providerControlFits(projectedControlFrames(), prepared.channelLimits)) fail('PROVIDER_CONTROL_LIMITS');
  return { provider, origin, minimums: readIssuedProviderHeaderMinimums(prepared) };
}

export function captureLinuxGrantSelection(input) {
  if (arguments.length !== 1) fail();
  const { buyer, providerProfile, originalFunding, inclusion } = captureApiCreditLinuxGrantInputs(input);
  const { provider, minimums } = selectCompactProvider(providerProfile, buyer, inclusion.transactionHash);
  // Use the shortest query ID in both the query and its authorization.
  // RPC preparation still checks the actual funding and lookup values.
  const { query, request } = captureServiceCreditOriginalFundingGrantQuery({ queryVersion: 1, requestId: 'a', originalFunding });
  const grantLookupMinimum = projectedHeaders(provider, ORIGINAL_FUNDING_GRANT_PATH, { 'Content-Length': '0',
    'Original-Funding-Query': Buffer.from(canonicalJson(query)).toString('base64url'), Authorization: '',
  }, projectLinuxAuthorizationBytes(request));
  if (grantLookupMinimum !== minimums.grantLookupMinimum) fail('PROVIDER_PURCHASE');
  return F({ buyer, provider, originalFunding, inclusion, providerHeaderBytes: minimums });
}

export function captureLinuxRequestSelection(input) {
  if (arguments.length !== 1) fail();
  const { selection, requests } = captureLinuxRequestPlan(input);
  const grant = captureLinuxGrantSelection(selection);
  const { largestAuthorizationBytes, ...buyerServiceBytes } = projectLinuxBuyerServiceBytes(grant.buyer, requests);
  const largestService = projectedHeaders(grant.provider, SERVICE_CREDIT_HTTP_PATH,
    { Authorization: '', 'Content-Length': '0' }, largestAuthorizationBytes);
  return F({ ...grant, requests, buyerServiceBytes: F(buyerServiceBytes),
    providerHeaderBytes: F({ ...grant.providerHeaderBytes, largestService }) });
}

export function captureLinuxChannelSelection(input) {
  if (arguments.length !== 1) fail();
  const { fundingCommands, fundingReplies, ...requestInput } = fields(input, [
    'runProfile', 'providerProfile', 'originalFunding', 'inclusion', 'requestPlan', 'fundingCommands', 'fundingReplies',
  ]);
  const plan = captureLinuxRequestSelection(requestInput);
  const { commands, buyerChannelBytes } = projectLinuxBuyerChannel({
    runProfile: requestInput.runProfile, fundingCommands, fundingReplies,
  }, plan);
  const { origin, limits } = plan.provider.transport;
  const actual = fundingHeaderBytes(commands, new URL(origin), limits);
  return F({ ...plan, buyerChannelBytes,
    providerHeaderBytes: F({ ...actual, largestService: plan.providerHeaderBytes.largestService }) });
}

// RPC selection has the four funding frames. Service headers and the
// actual activation command still require the full selection.
export function captureLinuxRpcSelection(input) {
  if (arguments.length !== 1) fail();
  const { buyer, providerProfile, commands, inclusion, rpcCycle } = captureApiCreditLinuxRpcInputs(input);
  const { provider, origin } = selectCompactProvider(providerProfile, buyer, inclusion.transactionHash);
  fundingHeaderBytes(commands, origin, provider.transport.limits);
  return F({ buyer, provider, commands, inclusion, rpcCycle });
}

/** The same existing V4 scenario stays intact. The additional provider profile,
 * explicit empty-journal setup and one ACTIVATE command are independent inputs,
 * selected before any process or secret. No expectation is learned from output. */
export function captureApiCreditProviderAcceptanceSelection(input){
  if(arguments.length!==1)fail();let stage='SELECTION_INPUT';
  try{
    const c=fields(input,[...BASE,...EXTRA]),base={};for(const name of BASE)base[name]=c[name];
    const signer=captureApiCreditSignerAcceptanceSelection(base);
    if (signer.summary.receiptCodesDeferred !== true) {
      stage='PROVIDER_RECEIPT_TEMPLATE'; fail();
    }
    for(const [name,cap]of [['providerProfile',262144],['providerJournalProfile',8192],['providerActivation',1024]])
      if(typeof c[name]!=='string'||Buffer.byteLength(c[name])>cap||Buffer.from(c[name]).toString('utf8')!==c[name])fail();
    stage='PROVIDER_PROFILE';
    const prepared = decodeProviderProfile(c.providerProfile);
    const provider = requireCleanProvider(prepared);
    const run=JSON.parse(c.runProfile),ledger=JSON.parse(c.ledgerProfile),signed=JSON.parse(c.signerProfile);
    stage='PROVIDER_PURCHASE';
    const origin = requireProviderPurchase(provider, run);
    stage='PROVIDER_WIRE_LIMITS';
    const commands=c.commands.trimEnd().split('\n').map(JSON.parse);
    if (!providerWireFits(commands, origin, provider.transport.limits)) fail();
    stage='PROVIDER_LEDGER';
    // The product's generation ID commits to the ledger ID, policy and capacity.
    // The per-request duration is selected separately from the policy maximum.
    const initialExecution = createServiceCreditExecutionContract(provider.executionSetup);
    const { generation } = initialExecution;
    const expectedExecution = F({ generationId: generation.generationId, selectedDurationMs: provider.service.selectedDurationMs });
    const limits={};for(const name of ['busyTimeoutMs','maxStateBytes','maxOffers','maxGrants','maxRequests'])limits[name]=provider.serviceStore[name];
    same({databasePath:provider.serviceStore.databasePath,limits},ledger.backendOptions);
    if(provider.serviceStore.allowedRoot!==ledger.allowedRoot)fail();
    stage='PROVIDER_STORAGE';
    const hashValue=commands[1].input.expectedPins.binding.paymentHash;
    requireCleanStorageLayout(run, provider, hashValue);
    stage='PROVIDER_JOURNAL';
    const journal=decodeIssuedProviderJournalSetup(c.providerJournalProfile);same(journal.journal,provider.journal);
    if(journal.expectedDevice!==signed.spendingFile.filePolicy.expectedDevice)fail();
    stage='PROVIDER_ACTIVATION';
    const activation=decodeIssuedProviderControlCommand(c.providerActivation,'FRESH',1024);
    if(activation.id!==ACTIVATION_ID||activation.operation!=='ACTIVATE')fail();
    const grantId=commands[3].input.selectedGrantId;
    if(activation.argument.observerFileName!=='funding-observer-'+hashValue+'.sqlite')fail();
    const { serializedCheckpoint, expectedPins } = commands[3].input.originalPayment;
    const checkpoint = restoreOriginalPaymentCheckpoint(serializedCheckpoint, expectedPins);
    const requirements = decodeB64Json(checkpoint.originalBytes.paymentRequirements, { maxDecodedBytes: 4096, maxEncodedBytes: 5464 });
    stage='PROVIDER_INTAKE';
    const issuedFrame = { status: 402, body: 'Payment Required',
      paymentRequiredHeader: Buffer.from(canonicalJson(requirements)).toString('base64') };
    const custody = captureOfficialFundingPostCustodyContext({ issuedFrame, resourceUrl: provider.funding.resourceUrl,
      serviceSelection: provider.funding.selection, maximumPendingReconciliations: provider.funding.maxPendingReconciliations });
    const bound = F({ status: 'BOUND', transactionHash: hashValue,
      observerRecordKey: activation.argument.recordKey, observerFileName: activation.argument.observerFileName });
    const payment = decodeB64Json(checkpoint.originalBytes.paymentPayload, { maxDecodedBytes: 4096, maxEncodedBytes: 5464 });
    const receipt = canonicalJson({ success: true, payer: provider.funding.selection.holderId,
      transaction: checkpoint.binding.paymentHash, network: requirements.accepts[0].network });
    const intake = F({ options: provider.intakeStore, authorityRecord: provider.funding.authorityRecord,
      custody, bound, checkpoint, receipt, payment: canonicalJson(payment), requirement: canonicalJson(requirements.accepts[0]) });
    const plan=F({
      journalReply:line({providerJournalSetupResultVersion:1,status:'INITIALIZED',exitCode:0,records:0,revision:0,authority:'NONE',physicalRelease:'NOT_ESTABLISHED',nativeAcceptance:'NOT_ESTABLISHED'}),
      ...providerControlFrames(activation, grantId, hashValue),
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
    const token=F({providerAcceptanceVersion:1,summary});STATES.set(token,{plan,signer,intake,expectedExecution,
      initialExecution,offer:provider.offer,startupReadEntered:false,intakeReadEntered:false});return token;
  } catch (error) {
    if (stage === 'PROVIDER_PROFILE'
        && ['PROVIDER_WIRE_LIMITS', 'PROVIDER_STATE_CAPACITY', 'PROVIDER_JOURNAL_CAPACITY',
          'PROVIDER_CONTROL_LIMITS'].includes(error?.stage)) fail(error.stage);
    fail(stage);
  }
}
export function apiCreditProviderAcceptancePlan(token){if(arguments.length!==1)fail();return state(token).plan;}
export function apiCreditProviderAcceptanceSignerSelection(token){if(arguments.length!==1)fail();return state(token).signer;}

export function captureApiCreditProviderLedgerProbeEnvelope(input) {
  if (arguments.length !== 1) fail();
  const { version, maximumOpenMs, selection } = fields(input, ['version', 'maximumOpenMs', 'selection']);
  if (version !== 1 || !Number.isSafeInteger(maximumOpenMs) || maximumOpenMs < 1 || maximumOpenMs > 120000) fail();
  const provider = captureApiCreditProviderAcceptanceSelection(selection);
  return F({ maximumOpenMs, provider, selection: apiCreditProviderAcceptanceSignerSelection(provider),
    expectedExecution: state(provider).expectedExecution });
}

// A fresh provider registers its selected offer and initializes execution
// before listening. Neither the intake nor buyer refusal may advance this row.
function startupSnapshot(selected) {
  const forbidden = () => fail('STARTUP_LEDGER');
  const model = new InMemoryServiceCreditModel({ now: forbidden, deriveCost: forbidden });
  model.registerOffer(selected.offer);
  const initial = { schemaVersion: 1, revision: 2, state: model.exportState() };
  return {
    ledger: canonicalJson({ ...initial, checksum: 'sha256:' + hash(canonicalJson(initial)) }),
    execution: canonicalJson({ revision: initial.revision, executionState: selected.initialExecution }),
  };
}

export function apiCreditProviderStartupPins(token) {
  if (arguments.length !== 1) fail('STARTUP_LEDGER');
  const { ledger, execution } = startupSnapshot(state(token));
  return F({ ledger: pin(ledger), execution: pin(execution) });
}

// A single compound snapshot covers the complete ledger and execution state.
// An indeterminate read retains the owner. A known snapshot is closed once,
// including on a mismatch. Never read intake until that close returns.
export function readHandoffRefusalProvider(token, ports, readIntake) {
  const selected = state(token);
  if (arguments.length !== 3 || selected.startupReadEntered || selected.intakeReadEntered) fail('STARTUP_LEDGER');
  const { snapshot, close } = fields(ports, ['snapshot', 'close']);
  if ([snapshot, close, readIntake].some(fn => typeof fn !== 'function' || types.isProxy(fn))
      || !Object.isFrozen(readIntake)) fail('STARTUP_LEDGER');
  const expected = startupSnapshot(selected);
  selected.startupReadEntered = true;
  const actual = fields(snapshot(), ['ledger', 'execution']);
  for (const text of [actual.ledger, actual.execution]) {
    if (typeof text !== 'string' || Buffer.byteLength(text) > 1048576
        || Buffer.from(text).toString('utf8') !== text) fail('STARTUP_LEDGER');
  }
  if (close() !== undefined || actual.ledger !== expected.ledger || actual.execution !== expected.execution) {
    fail('STARTUP_LEDGER');
  }
  const providerIntake = readSelectedIntake(selected, readIntake);
  return F({ version: 1, status: 'HANDOFF_REFUSAL_STOPPED_PROVIDER_MATCHED',
    providerSelectionDigest: token.summary.selectionDigest,
    ledger: F({ revision: 2, offers: 1, grants: 0, requests: 0, executions: 0,
      pins: F({ ledger: pin(actual.ledger), execution: pin(actual.execution) }),
      atomicSnapshot: true, storeCloseReturned: true }),
    providerIntake, snapshotAtomicAcrossStores: false, physicalRelease: 'NOT_ESTABLISHED',
    authority: 'NONE', G1Acceptance: 'NOT_ESTABLISHED', G2Acceptance: 'NOT_ESTABLISHED' });
}

function requireFirstSettlement(outcome, intake) {
  const record = requireOfficialFundingPostCustodyContext(outcome, intake.custody);
  // The custody reader unwraps expired funding to its original SETTLED record.
  // Clean G1 admits only the original bytes and never issues a RESUME command.
  if (canonicalJson(record) !== outcome || record.phase !== 'SETTLED' || record.observations !== 0
      || record.boundJson !== canonicalJson(intake.bound)
      || record.transactionHash !== intake.checkpoint.binding.paymentHash
      || record.originalHeader !== intake.checkpoint.originalBytes.paymentPayload) fail('INTAKE');
  // The selected profile requires matching upfront and encoded receipts.
  const { type, settlement } = fields(JSON.parse(record.outcomeJson).official, ['type', 'settlement']);
  const { headers, requirements, ...receipt } = settlement;
  const encoded = fields(headers, ['PAYMENT-RESPONSE'])['PAYMENT-RESPONSE'];
  const wire = decodeB64Json(encoded, {
    maxDecodedBytes: MAX_X402_HEADER_ENCODED_BYTES, maxEncodedBytes: MAX_X402_HEADER_ENCODED_BYTES,
  });
  if (type !== 'settled' || canonicalJson(requirements) !== intake.requirement
      || canonicalJson(receipt) !== intake.receipt || canonicalJson(wire) !== intake.receipt
      || Buffer.from(JSON.stringify(wire)).toString('base64') !== encoded) fail('INTAKE');
  return record;
}

/** Project the independently selected original after the fixed intake reader closes. */
export function readApiCreditProviderAcceptanceIntake(token, readSnapshot) {
  if (arguments.length !== 2 || typeof readSnapshot !== 'function' || types.isProxy(readSnapshot)
      || !Object.isFrozen(readSnapshot)) fail('INTAKE');
  const selected = state(token);
  if (selected.startupReadEntered) fail('INTAKE');
  return readSelectedIntake(selected, readSnapshot);
}

function readSelectedIntake(selected, readSnapshot) {
  if (selected.intakeReadEntered) fail('INTAKE');
  selected.intakeReadEntered = true;
  const { intake } = selected;
  const { rows, outcome } = fields(readSnapshot(intake.options), ['rows', 'outcome']);
  if (!Array.isArray(rows) || types.isProxy(rows) || rows.length !== 1 || Reflect.ownKeys(rows).length !== 2) fail('INTAKE');
  const row = Object.getOwnPropertyDescriptor(rows, '0')?.value;
  const boundRowDigest = issuedFundingGrantBoundRowDigest(row);
  const { checkpoint, custody, bound } = intake;
  let record;
  try { record = requireFirstSettlement(outcome, intake); }
  catch { fail('INTAKE'); }
  if (row.status !== bound.status || row.binding?.transactionHash !== bound.transactionHash
      || row.binding.observerRecordKey !== bound.observerRecordKey || row.binding.observerFileName !== bound.observerFileName
      || canonicalJson(row.binding.publication?.paymentPayload) !== intake.payment
      || row.issue?.authorityRecord !== intake.authorityRecord || row.issue.resourceUrl !== custody.resourceUrl
      || canonicalJson(row.issue.selection) !== custody.serviceSelectionJson
      || canonicalJson(row.issue.frame) !== custody.issuedFrameJson) fail('INTAKE');
  return F({ status: 'PROVIDER_ORIGINAL_INTAKE_MATCHED', originals: 1,
    transactionHash: row.binding.transactionHash, boundRowDigest,
    officialRecordSha256: hash(outcome), officialPhase: record.phase,
    purchaseRequirementsSha256: checkpoint.digests.paymentRequirements,
    paymentPayloadSha256: checkpoint.digests.paymentPayload,
    atomicSnapshot: true, storeCloseReturned: true, authority: 'NONE' });
}
