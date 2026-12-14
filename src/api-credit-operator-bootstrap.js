import { Buffer } from 'node:buffer';
import { types } from 'node:util';
import { ISSUED_RECEIPT_COST_POLICY } from './service-credit-execution-receipt.js';
import { canonicalJson } from './canonical.js';
import { captureBuyerApiCreditOperatorCommandLimits, encodeBuyerApiCreditCommand, encodeBuyerApiCreditCommandResult } from './buyer-original-funding-command.js';
import { captureSdk105ApiCreditProductOperatorData, captureSdk105ApiCreditProductSelection, captureSdk105NonDpApiCreditProductOperatorData, captureSdk105NonDpApiCreditProductSelection } from './zenon/sdk105-api-credit-product-profile.js';

const F = Object.freeze, DESC = Object.getOwnPropertyDescriptor, OWN = Object.hasOwn, PREPARED = new WeakMap();
function fail() { throw new TypeError('API_CREDIT_OPERATOR_BOOTSTRAP'); }
function fields(value, names) {
  if (value === null || typeof value !== 'object' || types.isProxy(value) || Object.getPrototypeOf(value) !== Object.prototype
      || Reflect.ownKeys(value).length !== names.length) fail();
  const out = {};
  for (const name of names) { const d = DESC(value, name); if (!d?.enumerable || !OWN(d, 'value')) fail(); out[name] = d.value; }
  return out;
}
function freezeJson(value, depth = 0, budget = { nodes: 4096 }) {
  if (--budget.nodes < 0 || depth > 16) fail();
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') { if (!Number.isSafeInteger(value) || Object.is(value, -0)) fail(); return value; }
  if (typeof value !== 'object' || types.isProxy(value)) fail();
  if (Array.isArray(value)) { for (const item of value) freezeJson(item, depth + 1, budget); return F(value); }
  if (Object.getPrototypeOf(value) !== Object.prototype) fail();
  for (const name of Reflect.ownKeys(value)) { const d = DESC(value, name); if (typeof name !== 'string' || !d?.enumerable || !OWN(d, 'value')) fail(); freezeJson(d.value, depth + 1, budget); }
  return F(value);
}
/** Minimum wire sizes for a successful fixed 100-call scenario. Without
 * a purchase selection the result code can be as short as one byte. */
export function captureApiCreditOperatorCommandByteFloor(paymentRequiredHeader, serviceResourceUrl) {
  if (arguments.length !== 2 || typeof paymentRequiredHeader !== 'string' || typeof serviceResourceUrl !== 'string') fail();
  return commandByteFloor(captureApiCreditFundingFrameByteFloor(paymentRequiredHeader), serviceByteFloor(serviceResourceUrl, false));
}

const GRANT_ID_WIDTH_SAMPLE = 'grant_' + '0'.repeat(64);
const bytes = text => Buffer.byteLength(text, 'utf8');
const command = (operation, input) => F({ version: 1, id: 'a', operation, input });

/** Lower bound for four funding exchanges, with one-byte command IDs.
 * A service plan with its own IDs can add these totals without counting
 * the close, replay or any of the 100 service exchanges twice. */
export function captureApiCreditFundingFrameByteFloor(paymentRequiredHeader) {
  if (arguments.length !== 1 || typeof paymentRequiredHeader !== 'string'
      || paymentRequiredHeader.length > 5464) fail();
  return fundingFrameByteFloor(paymentRequiredHeader);
}

// A ready V1 query is a JSON string inside commit. Measure its additional
// escaped fields independently of the checkpoint, which grows at prepare.
// One-byte placeholders are lower bounds, not usable proof material.
function readyQueryExtraBytes(profile, caBytes) {
  const { purchase, network, asset, amount, recipient } = profile;
  const hash = '0'.repeat(64), digest = 'sha256:' + hash;
  const originalFunding = { transactionId: 'zenontx:' + hash, network,
    chainProfile: { version: 1, chainIdentifier: '1', genesisMomentumHash: hash },
    asset, amount, payee: recipient, offerId: purchase.offerId, offerVersion: purchase.offerVersion,
    holderId: purchase.holderId, capabilityCommitment: purchase.capabilityCommitment,
    paymentResourceDigest: digest, paymentRequirementDigest: digest, paymentIntentDigest: digest,
    grantFundingCommitment: purchase.fundingCommitment };
  const query = { requestId: 'a', expectedQueryDigest: digest, proof: { proofVersion: 1,
    grantId: 'funding_lookup_' + hash, requestId: 'a', maxCostUnits: 1, publicKey: '.', signature: '.' } };
  const transport = { caBase64: '', requestDeadlineMs: 1, handshakeDeadlineMs: 1, closeGraceMs: 1 };
  const nested = value => bytes(canonicalJson(canonicalJson(value)));
  const base = { originalPayment: {} };
  // Standard padded base64 does not expand under JSON escaping.
  return nested({ ...base, originalGrantQueryVersion: 1, originalFunding, query, transport })
    - nested(base) + 4 * Math.ceil(caBytes / 3);
}

function fundingFrameByteFloor(paymentRequiredHeader, readyQueryBytes = 0, resourceUrl = undefined) {
  // Count the same challenge in preparation, the committed query and
  // both handoff fields. Omit the unknown payment payload and pin values.
  // Each successful purchased prepare, commit and BOUND reply carries the same hash.
  const transactionHash = '0'.repeat(64);
  const challenge = F({ paymentRequiredHeader });
  const serializedCheckpoint = canonicalJson({ originalBytes: { paymentRequirements: paymentRequiredHeader } });
  const originalPayment = { serializedCheckpoint, expectedPins: {} };
  if (resourceUrl !== undefined) originalPayment.resourceUrl = resourceUrl;
  const phases = [
    [command('prepare', { challenge }), F({ phase: 'AWAITING_INDEPENDENT_PINS',
      packet: F({ transactionHash, serializedCheckpoint, expectedPins: F({}), pair: F({ challenge }) }) })],
    [command('commit', { expectedPins: {}, originalGrantQueryProfile: canonicalJson({ originalPayment }) }),
      F({ phase: 'LOCAL_STORE_READBACK_MATCHED', transactionHash })],
    [command('submitFunding', { expectedPins: {} }), F({ phase: 'FUNDING_INTAKE_BOUND', fundingIntakeStatus: 'BOUND', transactionHash })],
    [command('handoff', { originalPayment, selectedGrantId: GRANT_ID_WIDTH_SAMPLE, paymentRequiredHeader }),
      F({ phase: 'SERVICE_CLIENT_OPEN_ORIGINAL_RESTORED' })],
  ];
  const inputs = phases.map(([c]) => bytes(encodeBuyerApiCreditCommand(c)));
  inputs[1] += readyQueryBytes; // Only commit carries the ready query.
  const outputs = phases.map(([c, r]) => bytes(encodeBuyerApiCreditCommandResult(c, r)));
  const total = sizes => sizes.reduce((sum, n) => sum + n, 0);
  return F({ commands: phases.length, minimumLineBytes: Math.max(...inputs, ...outputs) - 1,
    minimumInputBytes: total(inputs), minimumOutputBytes: total(outputs) });
}

// Unpadded base64url widths for the public key, signature and then the
// entire proof. Use only the admitted identifiers and cost ceiling.
export function projectApiCreditAuthorizationBytes(grantId, requestId, maxCostUnits) {
  if (arguments.length !== 3 || typeof grantId !== 'string' || typeof requestId !== 'string'
      || !Number.isSafeInteger(maxCostUnits) || maxCostUnits < 1) fail();
  const identifier = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
  if (!identifier.test(grantId) || !identifier.test(requestId)) fail();
  const width = size => Math.ceil(4 * size / 3);
  const proofBytes = bytes(canonicalJson({ grantId, maxCostUnits, proofVersion: 1,
    publicKey: '', requestId, signature: '' })) + width(32) + width(64);
  return 'ServiceCredit '.length + width(proofBytes);
}

const ONE_BYTE_IDS = 62;
const DISTINCT_REQUESTS = 100;

function serviceByteFloor(serviceResourceUrl, issuedReceipts) {
  const grantId = GRANT_ID_WIDTH_SAMPLE;
  const closeInput = bytes(encodeBuyerApiCreditCommand(command('close', {})));
  const resultCode = issuedReceipts ? 'sha256:' + '0'.repeat(64) : 'a';
  const responseJson = canonicalJson({ ok: true, resultCode });
  function serviceBytes(requestId, replayed) {
    const originalRequestJson = canonicalJson({ modelVersion: 1, grantId, requestId, method: 'POST',
      routeId: 'service-credit.execute.v1', canonicalBodyDigest: 'sha256:' + '0'.repeat(64),
      selectedContentType: 'application/json', maxCostUnits: 1 });
    const service = command(replayed ? 'replayService' : 'submitService', { grantId, requestId, originalRequestJson,
      originalBodyBase64: '', serviceResourceUrl, authorizationHeader: '' });
    const result = F({ apiCreditServiceResultVersion: 1, grantId, requestId, responseJson,
      resultCode, replayed, source: 'LOCAL_RECORDED_RESPONSE', newDispatchRequested: !replayed,
      authority: 'NONE', serviceDelivery: 'NOT_ESTABLISHED' });
    return {
      input: bytes(encodeBuyerApiCreditCommand(service)) + projectApiCreditAuthorizationBytes(grantId, requestId, 1),
      output: bytes(encodeBuyerApiCreditCommandResult(service, result)),
    };
  }
  // Both ID grammars start with an ASCII letter or digit. Only 62 IDs
  // can fit in one byte in each namespace. Replay reuses its request ID
  // but needs a fresh command ID, and close consumes only an input ID.
  const short = serviceBytes('a', false), longer = serviceBytes('aa', false), replay = serviceBytes('a', true);
  // The command and request samples each use a one-byte ID. Remove
  // all three IDs so the session can substitute the actual widths.
  const sampleIds = 2 + bytes(grantId);
  const serviceTotal = direction => ONE_BYTE_IDS * short[direction]
    + (DISTINCT_REQUESTS - ONE_BYTE_IDS) * longer[direction] + replay[direction];
  // These totals still use one-byte command IDs. The number available
  // depends on the prefix already consumed by the session.
  return F({ commands: DISTINCT_REQUESTS + 2, input: serviceTotal('input') + closeInput, output: serviceTotal('output'),
    submitReplyBaseBytes: short.output - sampleIds, replayReplyBaseBytes: replay.output - sampleIds,
    line: Math.max(longer.input, longer.output, closeInput) - 1 });
}

function commandByteFloor(funding, service) {
  const minimumCommands = funding.commands + service.commands;
  return F({ version: 1, minimumCommands,
    minimumLineBytes: Math.max(funding.minimumLineBytes, service.line),
    minimumInputBytes: funding.minimumInputBytes + service.input + (minimumCommands - ONE_BYTE_IDS),
    minimumOutputBytes: funding.minimumOutputBytes + service.output + (minimumCommands - 1 - ONE_BYTE_IDS),
    distinctServiceRequests: DISTINCT_REQUESTS, exactReplays: 1, lowerBoundOnly: true });
}

// Only numeric sizes cross into the command owner. Leave the escaped
// checkpoint and independent pins for the actual pre-submission check.
function fundingReserve(paymentRequiredHeader, resourceUrl, service, readyQueryBytes) {
  const handoff = command('handoff', { originalPayment: { resourceUrl, serializedCheckpoint: '', expectedPins: {} },
    selectedGrantId: GRANT_ID_WIDTH_SAMPLE, paymentRequiredHeader });
  const bound = F({ phase: 'FUNDING_INTAKE_BOUND', fundingIntakeStatus: 'BOUND', transactionHash: '0'.repeat(64) });
  const restored = F({ phase: 'SERVICE_CLIENT_OPEN_ORIGINAL_RESTORED' });
  return F({ readyQueryBytes, remainingCommands: service.commands + 1, serviceInputBytes: service.input,
    submitReplyBaseBytes: service.submitReplyBaseBytes, replayReplyBaseBytes: service.replayReplyBaseBytes,
    handoffBytes: bytes(encodeBuyerApiCreditCommand(handoff)),
    outputBytes: service.output + bytes(encodeBuyerApiCreditCommandResult(handoff, restored))
      + bytes(encodeBuyerApiCreditCommandResult(command('submitFunding', { expectedPins: {} }), bound)) });
}

/** Canonical non-secret operator DATA, completely admitted before reading the
 * separate credential channel. No key/clock placeholder or SDK is constructed. */
export function decodeApiCreditOperatorBootstrap(text) {
  if (arguments.length !== 1) fail();
  return decodeBootstrap(text, false);
}
/** Fixed source selection, not a JSON work/lane switch. */
export function decodeNonDpApiCreditOperatorBootstrap(text) {
  if (arguments.length !== 1) fail();
  return decodeBootstrap(text, true);
}
function decodeBootstrap(text, nonDp) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 262144 || Buffer.from(text).toString('utf8') !== text) fail();
  let raw; try { raw = freezeJson(JSON.parse(text)); } catch { fail(); }
  if (canonicalJson(raw) !== text) fail();
  const local = nonDp && raw.operatorBootstrapVersion === 3;
  const c = fields(raw, ['operatorBootstrapVersion', 'productProfileVersion', 'paymentRequiredHeader', 'purchaseExpectationJson', 'publicCaPem', 'configuration', 'spendingFile', 'spending', 'limits', ...(local ? ['loopbackRead'] : [])]);
  if (c.operatorBootstrapVersion !== (local ? 3 : 2) || c.productProfileVersion !== (local ? 3 : 2) || typeof c.publicCaPem !== 'string'
      || Buffer.byteLength(c.publicCaPem) > 65536 || !c.publicCaPem.startsWith('-----BEGIN CERTIFICATE-----\n')
      || !c.publicCaPem.endsWith('-----END CERTIFICATE-----\n') || /[^\x09\x0a\x0d\x20-\x7e]/.test(c.publicCaPem)) fail();
  const config = fields(c.configuration, ['storeOptions', 'fundingOptions', 'serviceOptions']);
  const funding = fields(config.fundingOptions, nonDp
    ? ['readSessionOptions', 'expectedPublicKey', 'expectedAddress', 'deadlineMs', 'fundingTransportOptions']
    : ['readSessionOptions', 'materialOptions', 'materialWaitMs', 'expectedAddress', 'deadlineMs', 'fundingTransportOptions']);
  const fundingTransport = fields(funding.fundingTransportOptions, ['resourceUrl', 'maxRequestStarts', 'requestDeadlineMs', 'handshakeDeadlineMs', 'closeGraceMs']);
  const service = fields(config.serviceOptions, ['assetInfo', 'contextLimit', 'transportOptions', 'deadlineMs']);
  const serviceTransport = fields(service.transportOptions, ['origin', 'maxRequestStarts', 'maxConcurrentRequests', 'requestDeadlineMs', 'handshakeDeadlineMs', 'closeGraceMs']);
  const loopback = local ? fields(c.loopbackRead, ['profile', 'port']) : null;
  if (local && loopback.profile !== 'LOOPBACK_QUALIFICATION_V1') fail();
  const ca = Buffer.from(c.publicCaPem, 'ascii');
  let admitted;
  try {
    admitted = (nonDp ? captureSdk105NonDpApiCreditProductOperatorData : captureSdk105ApiCreditProductOperatorData)({ productProfileVersion: local ? 3 : 2, paymentRequiredHeader: c.paymentRequiredHeader, purchaseExpectationJson: c.purchaseExpectationJson,
      configuration: { storeOptions: config.storeOptions, fundingOptions: { ...funding, fundingTransportOptions: { ...fundingTransport, ca } },
        serviceOptions: { ...service, transportOptions: { ...serviceTransport, ca } } }, spendingFile: c.spendingFile, spending: c.spending,
      ...(local ? { localReadOptions: F({ port: loopback.port, ca }) } : {}) });
    const serviceFloor = serviceByteFloor(admitted.profile.serviceResourceUrl,
      admitted.profile.purchase.costPolicyId === ISSUED_RECEIPT_COST_POLICY);
    const readyQueryBytes = readyQueryExtraBytes(admitted.profile, ca.length);
    const fundingFloor = fundingFrameByteFloor(c.paymentRequiredHeader, readyQueryBytes, admitted.profile.fundingResourceUrl);
    const floor = commandByteFloor(fundingFloor, serviceFloor);
    const limits = captureBuyerApiCreditOperatorCommandLimits(c.limits,
      fundingReserve(c.paymentRequiredHeader, admitted.profile.fundingResourceUrl, serviceFloor, readyQueryBytes));
    if (limits.maxCommands < floor.minimumCommands || limits.maxLineBytes < floor.minimumLineBytes
        || limits.maxInputBytes < floor.minimumInputBytes || limits.maxOutputBytes < floor.minimumOutputBytes) fail();
    const state = { byteFloors: F({ command: floor, funding: fundingFloor }),
      admitted, header: c.paymentRequiredHeader, purchaseExpectationJson: c.purchaseExpectationJson, consumed: false, released: false, nonDp, local };
    const release = F(function release() { if (arguments.length !== 0) fail(); if (!state.released) { state.released = true; ca.fill(0); } });
    const prepared = F({ operatorBootstrapVersion: local ? 3 : 2, expectedIdentity: admitted.walletIdentity, product: admitted.profile, limits, release });
    PREPARED.set(prepared, state); return prepared;
  } catch { ca.fill(0); fail(); }
}
/** Numeric lower bounds for the selected product, before credential binding. */
export function readApiCreditOperatorByteFloors(prepared) {
  const state = PREPARED.get(prepared);
  if (arguments.length !== 1 || !state || state.consumed || state.released) fail();
  return state.byteFloors;
}

/** Attach explicit operational key/day capabilities to the previously admitted
 * product DATA. This calls no key method; the native wallet still verifies its
 * identity. The actual selector takes independent CA copies before release. */
export function bindApiCreditOperatorBootstrap(prepared, keyPair, readDay) {
  if (arguments.length !== 3 || prepared === null || typeof prepared !== 'object' || types.isProxy(prepared)) fail();
  const state = PREPARED.get(prepared); if (!state || state.consumed || state.released) fail(); state.consumed = true;
  const c = state.admitted, service = c.configuration.serviceOptions;
  try {
    return (state.nonDp ? captureSdk105NonDpApiCreditProductSelection : captureSdk105ApiCreditProductSelection)({ productProfileVersion: state.local ? 3 : 2, paymentRequiredHeader: state.header, purchaseExpectationJson: state.purchaseExpectationJson,
      configuration: { storeOptions: c.configuration.storeOptions, fundingOptions: { ...c.configuration.fundingOptions, keyPair, expectedAddress: c.walletIdentity.expectedAddress },
        serviceOptions: { assetInfo: service.official.assetInfo, contextLimit: service.official.contextLimit, transportOptions: service.transportOptions, deadlineMs: service.deadlineMs } },
      spendingFile: { storageProfile: c.spendingFile.storageProfile, allowedRoot: c.spendingFile.allowedRoot, filePolicy: c.spendingFile.filePolicy },
      spending: { paymentId: c.spending.paymentId, readDay }, ...(state.local ? { localReadOptions: c.localReadOptions } : {}) });
  } finally { prepared.release(); }
}
