// Pure preflight for the real two-process CLI harness. It opens no resource.
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { types } from 'node:util';
import { canonicalJson } from '../src/canonical.js';
import { captureBuyerApiCreditCommandLimits, decodeBuyerApiCreditCommand,
  encodeBuyerApiCreditCommand, encodeBuyerApiCreditCommandResult,
  encodeBuyerApiCreditHandoffPaymentHashRefusal } from '../src/buyer-original-funding-command.js';
import { readApiCreditOperatorByteFloors, decodeNonDpApiCreditOperatorBootstrap,
  projectApiCreditAuthorizationBytes } from '../src/api-credit-operator-bootstrap.js';
import { snapshotOriginalServiceRequestCustodyKey } from '../src/service-credit-original-request-custody-contract.js';
import { captureApiCreditServiceCommand, captureApiCreditServiceReplayCommand, decodeApiCreditServiceCommandResult } from '../src/api-credit-service-command.js';
import { decodeApiCreditRecoveryInspectionProfile, consumeApiCreditRecoveryInspectionProfile,
  releaseApiCreditRecoveryInspectionProfile, decodeApiCreditRecordedHistoryProfile,
  consumeApiCreditRecordedHistoryProfile } from '../src/api-credit-recovery-inspection-profile.js';
import { captureApiCreditRecordedResultInspectionOutput } from '../src/api-credit-recorded-result-inspection.js';
import { captureApiCreditPurchasedGrantQuery } from '../src/api-credit-purchased-grant-handoff.js';
import { captureOriginalFundingServiceHandoffRequest } from '../src/zenon/dynamic-plasma-original-funding-service-handoff-request.js';
import { restoreOriginalPaymentCheckpoint } from '../src/service-credit-pilot-original-payment-checkpoint.js';
import { captureNonDpOriginalFundingSignerPreparation } from '../src/original-funding-signer-context-custody.js';
import { captureServiceCreditOriginalFundingGrantQuery } from '../src/service-credit-original-funding-grant.js';
import { decodeB64Json } from '../src/x402-wire.js';

const F = Object.freeze;
const FUNDING_FLOORS = new WeakMap();
const NAMES = ['runProfile', 'commands', 'runReplies', 'recoveryProfile', 'recoveryReply'];
const CAPS = [262144, 2097152, 2097152, 65536, 4096];
const FUNDING_OPERATIONS = ['prepare', 'commit', 'submitFunding', 'handoff'];
const EXPECTED_PHASES = ['AWAITING_INDEPENDENT_PINS', 'LOCAL_STORE_READBACK_MATCHED',
  'FUNDING_INTAKE_BOUND', 'SERVICE_CLIENT_OPEN_ORIGINAL_RESTORED'];
export const EXECUTION_RECEIPT_TEMPLATE = 'sha256:' + '0'.repeat(64);
function fail() { throw new TypeError('API_CREDIT_LINUX_ACCEPTANCE_PREFLIGHT'); }
function same(a, b) { if (canonicalJson(a) !== canonicalJson(b)) fail(); }
function freeze(value) {
  if (value !== null && typeof value === 'object') { for (const v of Object.values(value)) freeze(v); F(value); }
  return value;
}
function json(text, cap) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > cap || Buffer.from(text).toString('utf8') !== text) fail();
  const value = JSON.parse(text); let nodes = 0;
  function visit(v, depth) {
    if (++nodes > 16384 || depth > 24) fail();
    if (v !== null && typeof v === 'object') for (const child of Object.values(v)) visit(child, depth + 1);
    else if (typeof v === 'number' && (!Number.isSafeInteger(v) || Object.is(v, -0))) fail();
  }
  visit(value, 0); if (canonicalJson(value) !== text) fail(); return freeze(value);
}
function lines(text, cap, count, maxLineBytes) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > cap || !text.endsWith('\n')
      || Buffer.from(text).toString('utf8') !== text) fail();
  const rows = text.slice(0, -1).split('\n');
  if (rows.length !== count || rows.some(row => row.length === 0 || Buffer.byteLength(row) > maxLineBytes)) fail();
  return rows;
}
function noAuthority(result) {
  if (result.authority !== 'NONE' || result.serviceDelivery !== 'NOT_ESTABLISHED') fail();
}
function shape(value, names) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).length !== names.length || names.some(name => !Object.hasOwn(value, name))) fail();
}

function captureTexts(input, names, caps) {
  if (input === null || typeof input !== 'object' || types.isProxy(input)
      || Object.getPrototypeOf(input) !== Object.prototype || Reflect.ownKeys(input).length !== names.length) fail();
  const texts = {};
  for (let i = 0; i < names.length; i++) {
    const name = names[i], d = Object.getOwnPropertyDescriptor(input, name);
    if (!d?.enumerable || !Object.hasOwn(d, 'value') || typeof d.value !== 'string'
        || Buffer.byteLength(d.value) > caps[i] || Buffer.from(d.value).toString('utf8') !== d.value) fail();
    texts[name] = d.value;
  }
  return texts;
}

export function captureLinuxObserverInputs(input) {
  if (arguments.length !== 1) fail();
  const cap = 256 * 1024;
  const { providerProfile, request, envelope, replies } = captureTexts(input,
    ['providerProfile', 'request', 'envelope', 'replies'], [cap, cap, cap, cap]);
  return F({ providerProfile, request: json(request, cap), envelope: json(envelope, cap), replies: json(replies, cap) });
}

function captureInclusion(text) {
  const position = json(text, 4096);
  shape(position, ['transactionHash', 'momentumHeight', 'momentumHash']);
  return position;
}

const GRANT_FIELDS = ['runProfile', 'providerProfile', 'originalFunding', 'inclusion'];
const GRANT_CAPS = [CAPS[0], 256 * 1024, 65536, 4096];
const REQUEST_PLAN_CAP = 32768;

export function captureLinuxObserverPlan(input) {
  if (arguments.length !== 1) fail();
  const cap = 256 * 1024;
  const { replies, ...selection } = captureTexts(input, [...GRANT_FIELDS, 'replies'], [...GRANT_CAPS, cap]);
  return F({ selection: F(selection), replies: json(replies, cap) });
}

// The original funding identity is available before handoff or service proofs.
export function captureApiCreditLinuxGrantInputs(input) {
  if (arguments.length !== 1) fail();
  const { runProfile, providerProfile, originalFunding, inclusion } = captureTexts(input, GRANT_FIELDS, GRANT_CAPS);
  const bootstrap = decodeNonDpApiCreditOperatorBootstrap(runProfile);
  try {
    if (bootstrap.operatorBootstrapVersion !== 3) fail();
    const buyer = json(runProfile, CAPS[0]);
    // Bind the numeric reservation to this immutable selection. Callers
    // cannot substitute a smaller CA or an unrelated funding budget.
    FUNDING_FLOORS.set(buyer, readApiCreditOperatorByteFloors(bootstrap).funding);
    return F({ buyer, providerProfile,
      originalFunding: json(originalFunding, 65536), inclusion: captureInclusion(inclusion) });
  } finally {
    bootstrap.release();
  }
}

// Original request text has a fixed wire field order. Keep the reviewed
// grant and each explicit cost ceiling intact before any proof is supplied.
export function captureLinuxRequestPlan(input) {
  if (arguments.length !== 1) fail();
  const { requestPlan, ...selection } = captureTexts(input, [...GRANT_FIELDS, 'requestPlan'], [...GRANT_CAPS, REQUEST_PLAN_CAP]);
  const plan = json(requestPlan, REQUEST_PLAN_CAP);
  shape(plan, ['selectedGrantId', 'originals']);
  if (!Array.isArray(plan.originals) || plan.originals.length !== 100) fail();
  const seen = new Set();
  const canonicalBodyDigest = 'sha256:' + createHash('sha256').digest('hex');
  const requests = plan.originals.map(item => {
    shape(item, ['requestId', 'maxCostUnits']);
    const { grantId, requestId } = snapshotOriginalServiceRequestCustodyKey({
      grantId: plan.selectedGrantId, requestId: item.requestId,
    });
    if (seen.has(requestId) || !Number.isSafeInteger(item.maxCostUnits) || item.maxCostUnits < 1) fail();
    seen.add(requestId);
    return F({ modelVersion: 1, grantId, requestId, method: 'POST', routeId: 'service-credit.execute.v1',
      canonicalBodyDigest, selectedContentType: 'application/json', maxCostUnits: item.maxCostUnits });
  });
  return F({ selection: F(selection), requests: F(requests) });
}

// Use the same funding frames as the buyer transcript. The service proofs
// and recovery reply are unnecessary when preparing the synthetic RPC reads.
export function captureApiCreditLinuxRpcInputs(input) {
  if (arguments.length !== 1) fail();
  const { runProfile, providerProfile, fundingCommands, inclusion, rpcCycle } = captureTexts(input,
    ['runProfile', 'providerProfile', 'fundingCommands', 'inclusion', 'rpcCycle'],
    [CAPS[0], 256 * 1024, CAPS[1], 4096, 4 * 1024 * 1024]);
  const position = captureInclusion(inclusion);
  const bootstrap = decodeNonDpApiCreditOperatorBootstrap(runProfile);
  try {
    const { maxInputBytes, maxLineBytes } = bootstrap.limits;
    const operations = FUNDING_OPERATIONS;
    const commands = lines(fundingCommands, maxInputBytes, operations.length, maxLineBytes)
      .map(row => decodeBuyerApiCreditCommand(row, maxLineBytes));
    if (commands.some((command, i) => command.operation !== operations[i])
        || new Set(commands.map(command => command.id)).size !== operations.length) fail();
    const buyer = json(runProfile, CAPS[0]);
    requirePurchaseInputs(bootstrap, buyer, commands, position.transactionHash);
    return F({ buyer, providerProfile, commands: F(commands), inclusion: position, rpcCycle });
  } finally {
    bootstrap.release();
  }
}

function serviceId(index) { return 'g1-service.' + (index + 1); }
const REPLAY_ID = 'g1-replay', CLOSE_ID = 'g1-close';
function closeLine(limit) {
  return encodeBuyerApiCreditCommand({ version: 1, id: CLOSE_ID, operation: 'close', input: {} }, limit);
}
function receiptLine(command, replayed, limit) {
  return encodeBuyerApiCreditCommandResult(command, F({
    apiCreditServiceResultVersion: 1,
    grantId: command.input.grantId, requestId: command.input.requestId,
    responseJson: canonicalJson({ ok: true, resultCode: EXECUTION_RECEIPT_TEMPLATE }),
    resultCode: EXECUTION_RECEIPT_TEMPLATE, replayed, newDispatchRequested: !replayed,
    source: 'LOCAL_RECORDED_RESPONSE', authority: 'NONE', serviceDelivery: 'NOT_ESTABLISHED',
  }), limit);
}

// Both the grant lookup and service use unpadded base64url. The fixed
// key and signature widths add no JSON escapes. Neither value is needed.
export function projectLinuxAuthorizationBytes({ grantId, requestId, maxCostUnits }) {
  return projectApiCreditAuthorizationBytes(grantId, requestId, maxCostUnits);
}

export function projectLinuxBuyerServiceBytes(buyer, requests) {
  const funding = FUNDING_FLOORS.get(buyer);
  if (arguments.length !== 2 || !funding) fail();
  const { maxLineBytes, maxInputBytes, maxOutputBytes } = captureBuyerApiCreditCommandLimits(buyer.limits);
  const serviceResourceUrl = buyer.configuration.storeOptions.custodyPolicy.serviceResourceUrl;
  let input = Buffer.byteLength(closeLine(maxLineBytes)), output = 0, longestLine = input - 1;
  let largestAuthorizationBytes = 0;
  function count(request, id, replayed) {
    const { grantId, requestId } = request;
    const headerBytes = projectLinuxAuthorizationBytes(request);
    largestAuthorizationBytes = Math.max(largestAuthorizationBytes, headerBytes);
    const command = { version: 1, id, operation: replayed ? 'replayService' : 'submitService', input: {
      grantId, requestId, originalRequestJson: JSON.stringify(request), originalBodyBase64: '',
      serviceResourceUrl, authorizationHeader: '',
    } };
    const sent = Buffer.byteLength(encodeBuyerApiCreditCommand(command, maxLineBytes)) + headerBytes;
    const received = Buffer.byteLength(receiptLine(command, replayed, maxLineBytes));
    input += sent;
    output += received;
    longestLine = Math.max(longestLine, sent - 1, received - 1);
  }
  requests.forEach((request, i) => count(request, serviceId(i), false));
  count(requests[0], REPLAY_ID, true);
  // The service plan already includes its IDs, replay and close. Reserve
  // the same four funding exchanges as the buyer before returning the plan.
  if (Math.max(longestLine, funding.minimumLineBytes) > maxLineBytes
      || input + funding.minimumInputBytes > maxInputBytes
      || output + funding.minimumOutputBytes > maxOutputBytes) {
    throw new TypeError('FIXTURE_BUYER_CHANNEL_CAPACITY');
  }
  return F({ input, output, longestLine, largestAuthorizationBytes });
}

/** Assemble the clean G1 receipt transcript from independently supplied
 * funding frames, recovery template and exactly 100 existing request/proof
 * pairs. Receipt placeholders select the wire shape, never a result. */
export function buildApiCreditLinuxBuyerTranscript(input) {
  if (arguments.length !== 1) fail();
  const { runProfile, fundingCommands, fundingReplies, serviceOriginals, recoveryProfile, recoveryReply } =
    captureTexts(input, ['runProfile', 'fundingCommands', 'fundingReplies', 'serviceOriginals', 'recoveryProfile', 'recoveryReply'],
      [CAPS[0], CAPS[1], CAPS[2], CAPS[1], CAPS[3], CAPS[4]]);
  const bootstrap = decodeNonDpApiCreditOperatorBootstrap(runProfile);
  try {
    const { maxCommands, maxLineBytes, maxInputBytes, maxOutputBytes } = bootstrap.limits;
    if (maxCommands < 106) fail();
    lines(fundingCommands, maxInputBytes, 4, maxLineBytes);
    lines(fundingReplies, maxOutputBytes, 4, maxLineBytes);
    const originals = json(serviceOriginals, CAPS[1]);
    if (!Array.isArray(originals) || originals.length !== 100) fail();
    const service = originals.map((original, index) => {
      shape(original, ['originalRequestJson', 'authorizationHeader']);
      return captureApiCreditServiceCommand({
        ...original, id: serviceId(index), serviceResourceUrl: bootstrap.product.serviceResourceUrl, maxLineBytes,
      });
    });
    const replay = captureApiCreditServiceReplayCommand(service[0], REPLAY_ID);
    const ordered = [...service, replay];
    const commands = fundingCommands + ordered.map(command => command.line).join('') + closeLine(maxLineBytes);
    const runReplies = fundingReplies + ordered.map(({ command }) =>
      receiptLine(command, command === replay.command, maxLineBytes)).join('');
    const summary = captureApiCreditLinuxAcceptanceFixture({ runProfile, commands, runReplies, recoveryProfile, recoveryReply });
    const { commands: commandsPin, runReplies: runRepliesPin } = summary.inputPins;
    return F({ commands, runReplies, fixturePins: F({ commands: commandsPin, runReplies: runRepliesPin }) });
  } finally {
    bootstrap.release();
  }
}

// Check the buyer's inputs even when all declared replies agree. Both product
// captures operate on DATA before custody, wallet work or any provider call.
// The buyer selects the hash from its reviewed reply. RPC preparation
// selects it from the independent inclusion position before expanding any rows.
function requirePurchaseInputs(bootstrap, profile, commands, transactionHash) {
  const preparation = commands[0].input, committed = commands[1].input, handoff = commands[3].input;
  const { originalPayment } = handoff;
  same(committed.expectedPins, commands[2].input.expectedPins);
  same(committed.expectedPins, originalPayment.expectedPins);
  if (originalPayment.resourceUrl !== profile.configuration.storeOptions.resourceUrl
      || handoff.paymentRequiredHeader !== profile.paymentRequiredHeader) fail();
  captureNonDpOriginalFundingSignerPreparation(preparation, originalPayment.resourceUrl);
  const { binding, originalBytes } = restoreOriginalPaymentCheckpoint(originalPayment.serializedCheckpoint, committed.expectedPins);
  const request = preparation.originalRequest;
  if (preparation.challenge.paymentRequiredHeader !== profile.paymentRequiredHeader
      || preparation.plannerContext.readInput.payerAddress !== bootstrap.expectedIdentity.expectedAddress
      || binding.paymentHash !== transactionHash || binding.requestId !== request.requestId
      || binding.contextId !== request.contextId || originalBytes.context !== request.contextBase64
      || originalBytes.requestBody !== request.requestBodyBase64
      || originalBytes.paymentRequirements !== profile.paymentRequiredHeader) fail();
  captureApiCreditPurchasedGrantQuery(bootstrap.product.purchase, committed.originalGrantQueryProfile,
    originalPayment, F({
      caBase64: Buffer.from(profile.publicCaPem, 'ascii').toString('base64'),
      maxTotalMs: profile.configuration.serviceOptions.deadlineMs,
    }));
}

function requireExchange(command, reply, operation) {
  shape(reply, ['version', 'id', 'operation', 'outcome', 'result']);
  if (command.operation !== operation || reply.version !== 1 || reply.id !== command.id
      || reply.operation !== operation || reply.outcome !== 'CALLBACK_RETURNED') fail();
  noAuthority(reply.result);
}

function requireFundingExchange(bootstrap, profile, commands, replies) {
  if (new Set(commands.map(c => c.id)).size !== commands.length) fail();
  FUNDING_OPERATIONS.forEach((operation, i) => {
    requireExchange(commands[i], replies[i], operation);
    if (replies[i].result.phase !== EXPECTED_PHASES[i]) fail();
  });
  const prepared = replies[0].result;
  shape(prepared, ['phase', 'authority', 'serviceDelivery', 'serializedCheckpoint', 'paymentRequiredHeader',
    'candidatePins', 'independentPinsRequired', 'persistence', 'transactionHash']);
  if (prepared.independentPinsRequired !== true || prepared.persistence !== 'NOT_PERFORMED'
      || prepared.paymentRequiredHeader !== profile.paymentRequiredHeader) fail();
  const committed = replies[1].result;
  shape(committed, ['phase', 'authority', 'serviceDelivery', 'publication', 'transactionHash']);
  if (committed.publication !== 'NOT_PERFORMED' || committed.transactionHash !== prepared.transactionHash) fail();
  shape(replies[2].result, ['phase', 'authority', 'serviceDelivery', 'fundingIntakeStatus', 'chainPublication', 'inclusion', 'grant', 'transactionHash']);
  if (replies[2].result.fundingIntakeStatus !== 'BOUND' || replies[2].result.chainPublication !== 'NOT_ESTABLISHED'
      || replies[2].result.inclusion !== 'NOT_ESTABLISHED' || replies[2].result.grant !== 'NOT_ESTABLISHED'
      || replies[2].result.transactionHash !== prepared.transactionHash) fail();
  shape(replies[3].result, ['phase', 'authority', 'serviceDelivery', 'grantActivation']);
  if (replies[3].result.grantActivation !== 'NOT_ESTABLISHED') fail();
  const handoff = commands[3].input;
  same(commands[1].input.expectedPins, prepared.candidatePins);
  if (handoff.originalPayment.serializedCheckpoint !== prepared.serializedCheckpoint) fail();
  requirePurchaseInputs(bootstrap, profile, commands, prepared.transactionHash);
  return prepared;
}

function textPin(text) {
  return F({ bytes: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') });
}

function fundingPrefix(bootstrap, profile, fundingCommands, fundingReplies) {
  const { maxInputBytes, maxOutputBytes, maxLineBytes } = bootstrap.limits;
  if (bootstrap.operatorBootstrapVersion !== 3) fail();
  const rows = lines(fundingCommands, maxInputBytes, FUNDING_OPERATIONS.length, maxLineBytes);
  const output = lines(fundingReplies, maxOutputBytes, FUNDING_OPERATIONS.length, maxLineBytes);
  const commands = rows.map(row => decodeBuyerApiCreditCommand(row, maxLineBytes));
  const replies = output.map(row => json(row, maxLineBytes));
  const prepared = requireFundingExchange(bootstrap, profile, commands, replies);
  const retained = { resourceUrl: profile.configuration.storeOptions.resourceUrl,
    serializedCheckpoint: prepared.serializedCheckpoint, paymentRequiredHeader: prepared.paymentRequiredHeader };
  captureOriginalFundingServiceHandoffRequest(commands[3].input, retained);
  return { rows, output, commands, retained, transactionHash: prepared.transactionHash };
}

const COMMAND_INPUT_CAP = 262144, PAYMENT_CAP = 65536;

function captureFundingTexts(input, extraNames = [], extraCaps = []) {
  if (input === null || typeof input !== 'object' || types.isProxy(input)) fail();
  const commands = Object.hasOwn(input, 'fundingPlan') ? ['fundingPlan'] : ['prepareInput', 'commitInput'];
  return captureTexts(input,
    [...GRANT_FIELDS, 'requestPlan', ...commands, 'originalPayment', ...extraNames],
    [...GRANT_CAPS, REQUEST_PLAN_CAP, ...commands.map(() => COMMAND_INPUT_CAP), PAYMENT_CAP, ...extraCaps]);
}

// Reuse the selected challenge and original payment. The owner still supplies
// the original request, independent commit pins and existing lookup proof.
function plannedFundingInputs(text, buyer, originalFunding, payment) {
  const plan = json(text, COMMAND_INPUT_CAP);
  shape(plan, ['version', 'originalRequest', 'compiledSporkIds', 'policy', 'runtimeContextDigest',
    'expectedPins', 'query', 'transport']);
  if (plan.version !== 1) fail();
  shape(plan.query, ['requestId', 'proof']);
  shape(plan.transport, ['handshakeDeadlineMs', 'requestDeadlineMs', 'closeGraceMs']);
  same(plan.expectedPins, payment.expectedPins);
  const { paymentRequiredHeader, configuration, publicCaPem } = buyer;
  const paymentRequired = decodeB64Json(paymentRequiredHeader, { maxDecodedBytes: 4096, maxEncodedBytes: 5464 });
  if (!Array.isArray(paymentRequired.accepts) || paymentRequired.accepts.length !== 1) fail();
  const readInput = {
    observedUserSendReadVersion: 3, phase: 'UNSIGNED', paymentRequired, accepted: paymentRequired.accepts[0],
    payerAddress: configuration.fundingOptions.expectedAddress, compiledSporkIds: plan.compiledSporkIds,
    policy: plan.policy, runtimeContextDigest: plan.runtimeContextDigest,
  };
  const prepare = {
    originalRequest: plan.originalRequest, plannerContext: { plannerContextVersion: 7, readInput },
    challenge: { status: 'PAYMENT_REQUIRED', resourceUrl: configuration.storeOptions.resourceUrl,
      paymentRequiredHeader, paymentRequired },
  };
  const identity = json(originalFunding, GRANT_CAPS[2]);
  const { request } = captureServiceCreditOriginalFundingGrantQuery({
    queryVersion: 1, requestId: plan.query.requestId, originalFunding: identity,
  });
  const originalGrantQueryProfile = canonicalJson({
    originalGrantQueryVersion: 1, originalFunding: identity, originalPayment: payment,
    query: { ...plan.query, expectedQueryDigest: request.canonicalBodyDigest },
    transport: { ...plan.transport, caBase64: Buffer.from(publicCaPem, 'ascii').toString('base64') },
  });
  return { prepareInput: canonicalJson(prepare), commitInput: canonicalJson({
    expectedPins: plan.expectedPins, originalGrantQueryProfile,
  }) };
}

// Assemble a candidate for the channel planner. Keep the independently
// selected commit pins separate from the checkpoint's candidate pins.
export function buildLinuxFundingFrameSelection(input) {
  if (arguments.length !== 1) fail();
  const { prepareInput, commitInput, fundingPlan, originalPayment, ...selection } = captureFundingTexts(input);
  try {
    const buyer = json(selection.runProfile, CAPS[0]);
    const { paymentRequiredHeader } = buyer;
    const { selectedGrantId } = json(selection.requestPlan, REQUEST_PLAN_CAP);
    const payment = json(originalPayment, PAYMENT_CAP);
    shape(payment, ['resourceUrl', 'serializedCheckpoint', 'expectedPins']);
    const fields = fundingPlan === undefined ? { prepareInput, commitInput }
      : plannedFundingInputs(fundingPlan, buyer, selection.originalFunding, payment);
    const prepare = json(fields.prepareInput, COMMAND_INPUT_CAP);
    const commit = json(fields.commitInput, COMMAND_INPUT_CAP);
    shape(commit, ['expectedPins', 'originalGrantQueryProfile']);
    const transactionHash = payment.expectedPins.binding.paymentHash;
    const inputs = [prepare, commit, { expectedPins: commit.expectedPins },
      { originalPayment: payment, selectedGrantId, paymentRequiredHeader }];
    const ids = ['prepare', 'commit', 'funding', 'handoff'];
    const commands = FUNDING_OPERATIONS.map((operation, i) => ({
      version: 1, id: ids[i], operation, input: inputs[i],
    }));
    const results = freeze([
      { phase: EXPECTED_PHASES[0], packet: { transactionHash, serializedCheckpoint: payment.serializedCheckpoint,
        expectedPins: payment.expectedPins, pair: { challenge: { paymentRequiredHeader } } } },
      { phase: EXPECTED_PHASES[1], transactionHash },
      { phase: EXPECTED_PHASES[2], transactionHash, fundingIntakeStatus: 'BOUND' },
      { phase: EXPECTED_PHASES[3] },
    ]);
    return F({ ...selection,
      fundingCommands: commands.map(command => encodeBuyerApiCreditCommand(command)).join(''),
      fundingReplies: commands.map((command, i) => encodeBuyerApiCreditCommandResult(command, results[i])).join(''),
    });
  } catch { fail(); }
}

// Select only the independent inputs. No caller-supplied derived profile,
// transcript or reply can replace a field during the asynchronous projection.
export function captureLinuxBundleInputs(input) {
  if (arguments.length !== 1) fail();
  const maxHeaders = 100 * (1024 + 3) + 1;
  const { profilePlan, serviceAuthorizations, rpcCycle, ...funding } = captureFundingTexts(input,
    ['rpcCycle', 'serviceAuthorizations', 'profilePlan'], [4 * 1024 * 1024, maxHeaders, 8192]);
  const options = json(profilePlan, 8192);
  shape(options, ['version', 'recoveryDeadlineMs', 'expectedCostUnits', 'maximumUnresolvedAgeDays',
    'journalOperationBudgetMs', 'observerRecordKey', 'foreignGrantId', 'changedRequestId',
    'changedMaxCostUnits', 'refusedOfferVersion']);
  if (options.version !== 1 || options.expectedCostUnits !== 1) fail();
  const headers = json(serviceAuthorizations, maxHeaders);
  if (!Array.isArray(headers) || headers.length !== 100
      || headers.some(header => typeof header !== 'string' || Buffer.byteLength(header) > 1024)) fail();
  return F({ options, headers, rpcCycle, selection: buildLinuxFundingFrameSelection(funding) });
}

// The original four exchanges are available before the 100 service proofs.
// Validate them against the independent selection and reserve the IDs used
// by the transcript builder, including its unanswered close.
export function projectLinuxBuyerChannel(input, plan) {
  if (arguments.length !== 2) fail();
  const { runProfile, fundingCommands, fundingReplies } = captureTexts(input,
    ['runProfile', 'fundingCommands', 'fundingReplies'], CAPS.slice(0, 3));
  const bootstrap = decodeNonDpApiCreditOperatorBootstrap(runProfile);
  try {
    const { buyer, requests, originalFunding, inclusion, buyerServiceBytes } = plan;
    const { rows, output, commands, transactionHash } = fundingPrefix(bootstrap, buyer, fundingCommands, fundingReplies);
    same(JSON.parse(commands[1].input.originalGrantQueryProfile).originalFunding, originalFunding);
    if (transactionHash !== inclusion.transactionHash || commands[3].input.selectedGrantId !== requests[0].grantId) fail();
    const reserved = new Set([REPLAY_ID, CLOSE_ID, ...requests.map((_, i) => serviceId(i))]);
    if (commands.some(command => reserved.has(command.id))) fail();
    const inputBytes = Buffer.byteLength(fundingCommands) + buyerServiceBytes.input;
    const outputBytes = Buffer.byteLength(fundingReplies) + buyerServiceBytes.output;
    const longestLine = Math.max(buyerServiceBytes.longestLine, ...rows.concat(output).map(row => Buffer.byteLength(row)));
    if (inputBytes > bootstrap.limits.maxInputBytes || outputBytes > bootstrap.limits.maxOutputBytes) {
      throw new TypeError('FIXTURE_BUYER_CHANNEL_CAPACITY');
    }
    return { commands, buyerChannelBytes: F({ input: inputBytes, output: outputBytes, longestLine }) };
  } finally {
    bootstrap.release();
  }
}

// Separate alternative for a fresh selection. Return only the fourth pair,
// never a second funding prefix or any service or recovery commands.
export function planLinuxHandoffRefusal(input) {
  if (arguments.length !== 1) fail();
  const { runProfile, fundingCommands, fundingReplies } = captureTexts(input,
    ['runProfile', 'fundingCommands', 'fundingReplies'], CAPS.slice(0, 3));
  const bootstrap = decodeNonDpApiCreditOperatorBootstrap(runProfile);
  try {
    const { maxInputBytes, maxOutputBytes, maxLineBytes } = bootstrap.limits;
    const profile = json(runProfile, CAPS[0]);
    const { rows, output, retained } = fundingPrefix(bootstrap, profile, fundingCommands, fundingReplies);
    const different = JSON.parse(rows[3]);
    const binding = different.input.originalPayment.expectedPins.binding;
    if (!/^[0-9a-f]{64}$/u.test(binding.paymentHash)) fail();
    binding.paymentHash = (binding.paymentHash[0] === '0' ? '1' : '0') + binding.paymentHash.slice(1);
    const handoffCommand = encodeBuyerApiCreditCommand(different, maxLineBytes);
    const expectedRefusal = encodeBuyerApiCreditHandoffPaymentHashRefusal(different, maxLineBytes);
    const replaceLast = (frames, last) => frames.slice(0, 3).join('\n') + '\n' + last;
    const commandsPin = textPin(replaceLast(rows, handoffCommand));
    const repliesPin = textPin(replaceLast(output, expectedRefusal));
    if (commandsPin.bytes > maxInputBytes || repliesPin.bytes > maxOutputBytes) fail();
    try {
      captureOriginalFundingServiceHandoffRequest(different.input, retained);
    } catch (error) {
      if (error?.code !== 'original_funding_service_handoff_request_rejected') throw error;
      return F({ handoffCommand, expectedRefusal,
        fixturePins: F({ runProfile: textPin(runProfile), commands: commandsPin, runReplies: repliesPin }),
        authority: 'NONE', differentPaymentIdentityAcceptance: 'NOT_ESTABLISHED' });
    }
    fail();
  } finally {
    bootstrap.release();
  }
}

// Exercise the same batch decoder and selection that the stopped reader
// will consume. The runner builds its own line from the pinned originals.
function recordedHistoryInputPin({ selection, payerOptions, backendOptions }, commands) {
  const originals = commands.filter(command => command.operation === 'submitService');
  const requests = originals.map(({ input: { requestId, authorizationHeader } }) =>
    ({ requestId, authorizationHeader }));
  const text = canonicalJson({ recordedHistoryVersion: 1, selection, payerOptions, backendOptions, requests });
  const token = decodeApiCreditRecordedHistoryProfile(text);
  try {
    const items = consumeApiCreditRecordedHistoryProfile(token);
    if (items.length !== 100) fail();
    for (const [index, { manifest, authorizationHeader }] of items.entries()) {
      const { input } = originals[index];
      if (manifest.requestKey.grantId !== input.grantId || manifest.requestKey.requestId !== input.requestId
          || authorizationHeader !== input.authorizationHeader) fail();
    }
    return textPin(text + '\n');
  } finally {
    token.release();
  }
}

/** All expectations are supplied BEFORE launch. In particular, a prepare
 * response cannot become independent pins, a grant, a proof or a retry plan.
 * The returned digests are private fixture bindings, not authenticity proof. */
export function captureApiCreditLinuxAcceptanceFixture(input) {
  if (arguments.length !== 1) fail();
  const texts = captureTexts(input, NAMES, CAPS);
  let bootstrap = null, recovery = null;
  try {
    bootstrap = decodeNonDpApiCreditOperatorBootstrap(texts.runProfile);
    const profile = json(texts.runProfile, CAPS[0]), limits = bootstrap.limits;
    const commandRows = lines(texts.commands, limits.maxInputBytes, 106, limits.maxLineBytes);
    const replyRows = lines(texts.runReplies, limits.maxOutputBytes, 105, limits.maxLineBytes);
    const commands = commandRows.map(row => decodeBuyerApiCreditCommand(row, limits.maxLineBytes));
    const replies = replyRows.map(row => json(row, limits.maxLineBytes));
    const prepared = requireFundingExchange(bootstrap, profile, commands, replies);
    const handoff = commands[3].input, payerStore = profile.configuration.storeOptions;
    for (let i = 4; i < 104; i++) requireExchange(commands[i], replies[i], 'submitService');
    requireExchange(commands[104], replies[104], 'replayService');
    if (commands[105].operation !== 'close') fail();
    const service = [], requestIds = new Set();
    let firstCommand;
    for (let i = 4; i <= 104; i++) {
      const c = commands[i];
      const captured = i === 104 ? captureApiCreditServiceReplayCommand(firstCommand, c.id)
        : captureApiCreditServiceCommand({ id: c.id,
          serviceResourceUrl: c.input.serviceResourceUrl, originalRequestJson: c.input.originalRequestJson,
          authorizationHeader: c.input.authorizationHeader, maxLineBytes: limits.maxLineBytes });
      if (i === 4) firstCommand = captured;
      same(c, captured.command);
      if (c.input.grantId !== handoff.selectedGrantId || c.input.serviceResourceUrl !== bootstrap.product.serviceResourceUrl) fail();
      const result = decodeApiCreditServiceCommandResult(captured, replyRows[i] + '\n');
      if (i < 104) {
        if (requestIds.has(c.input.requestId) || result.replayed || !result.newDispatchRequested) fail();
        requestIds.add(c.input.requestId); service.push(result);
      } else {
        same(c.input, commands[4].input);
        same(result, { ...service[0], replayed: true, newDispatchRequested: false });
      }
    }
    if (requestIds.size !== 100) fail();
    const receiptTemplates = service.filter(result => result.resultCode === EXECUTION_RECEIPT_TEMPLATE).length;
    if (receiptTemplates !== 0 && receiptTemplates !== service.length) fail();
    recovery = decodeApiCreditRecoveryInspectionProfile(texts.recoveryProfile);
    const retained = consumeApiCreditRecoveryInspectionProfile(recovery), rawRecovery = json(texts.recoveryProfile, CAPS[3]);
    same(rawRecovery.selection, handoff);
    same(retained.manifest.requestKey, { grantId: commands[4].input.grantId, requestId: commands[4].input.requestId });
    if (retained.serializedCheckpoint !== prepared.serializedCheckpoint
        || retained.authorizationHeader !== commands[4].input.authorizationHeader
        || retained.manifest.payerDatabasePath !== payerStore.databasePath
        || retained.manifest.allowedRoot !== payerStore.allowedRoot
        || retained.manifest.fundingResourceUrl !== payerStore.resourceUrl) fail();
    same(retained.manifest.custodyPolicy, payerStore.custodyPolicy);
    const recoveredRows = lines(texts.recoveryReply, CAPS[4], 1, 4095);
    const recovered = captureApiCreditRecordedResultInspectionOutput(json(recoveredRows[0], 4095));
    // Every clean V6 response has a retained dispatch intent. The local
    // reader still requires reconciliation when the backend reports success.
    if (recovered.status !== 'CLIENT_RECONCILIATION_REQUIRED' || !recovered.localReconciliationRequired
        || !recovered.resultAvailable || recovered.source !== 'LOCAL_RESPONSE_AND_BACKEND_CACHE'
        || recovered.responseJson !== service[0].responseJson || recovered.cachedResult.resultCode !== service[0].resultCode
        || recovered.grantId !== commands[4].input.grantId || recovered.requestId !== commands[4].input.requestId) fail();
    const inputs = {};
    for (const name of NAMES) inputs[name] = textPin(texts[name]);
    return F({ version: 1, status: 'PREFLIGHT_PASS', inputPins: F(inputs), commandFrames: 106, runReplyFrames: 105,
      recordedHistoryInputPin: recordedHistoryInputPin(rawRecovery, commands),
      distinctRequests: 100, exactReplays: 1, freshReadProcesses: 1, credentialProcesses: 1,
      receiptCodesDeferred: receiptTemplates === service.length,
      candidatePinsAutomaticallyAdopted: false, authority: 'NONE', G1Acceptance: 'NOT_ESTABLISHED', G2Acceptance: 'NOT_ESTABLISHED' });
  } catch { fail(); }
  finally {
    if (bootstrap !== null) bootstrap.release(); if (recovery !== null) releaseApiCreditRecoveryInspectionProfile(recovery);
  }
}
