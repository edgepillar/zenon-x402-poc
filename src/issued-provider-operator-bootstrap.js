import {
  issuedProviderDatabasePaths,
  issuedProviderDirectoryFits
} from './issued-provider-database-paths.js';
import {
  captureIssuedProviderExecutionSetup,
  ISSUED_RECEIPT_COST_POLICY,
  issuedExecutionReceiptCode,
  matchesIssuedReceiptRequest
} from './issued-provider-execution-setup.js';
import { Buffer } from 'node:buffer';
import { types, TextDecoder } from 'node:util';
import { dirname, isAbsolute, resolve } from 'node:path';
import { canonicalJson } from './canonical.js';
import { captureServiceCreditOriginalFundingGrantQuery } from './service-credit-original-funding-grant.js';
import {
  ORIGINAL_FUNDING_GRANT_PATH,
  projectServiceCreditAuthorizationBytes
} from './service-credit-original-grant-http-binding.js';
import {
  InMemoryServiceCreditModel,
  normalizeExportedRequest,
  measureClosedServiceCreditGrantBytes,
  SERVICE_CREDIT_ZENON_ACTIVATION_RECORD_VERSION
} from './service-credit-model.js';
import {
  captureIssuedProviderFundingResourceAdmission
} from './issued-provider-funding-resource-admission.js';
import { deriveZenonFundingObserverTarget } from './service-credit-zenon-funding-evidence.js';
import {
  createServiceCreditExecutionContract,
  prepareServiceCreditExecution
} from './service-credit-execution-contract.js';
import { ISSUED_RECEIPT_GROWTH, ISSUED_RECEIPT_REQUEST } from './service-credit-execution-receipt.js';
import { createFixedZenonFundingPolicy } from './service-credit-zenon-fixed-funding-policy.js';
import { captureZenonFundingObserverCatchUp } from './service-credit-zenon-funding-observer-state.js';
import { captureIssuedProviderChainSelection } from './issued-provider-chain-selection.js';
import { captureIssuedFundingPostServiceSelection } from './x402-issued-funding-post-application-binding.js';
import { captureIssuedFundingGrantRecoveryExpectation } from './x402-issued-funding-grant-recovery.js';
import {
  captureServiceCreditBoundedHttpsIngressLimits
} from './service-credit-bounded-https-ingress-limits.js';
import { captureBuyerOriginalFundingCommandLimits } from './buyer-original-funding-command.js';
import { measureIssuedProviderControlReplies } from './issued-provider-operator-control.js';

const F = Object.freeze,
  D = Object.getOwnPropertyDescriptor,
  PREPARED = new WeakMap(),
  REGISTER = InMemoryServiceCreditModel.prototype.registerOffer;
const ABORTED = D(AbortSignal.prototype, 'aborted').get;
const TP = Object.getPrototypeOf(Uint8Array.prototype),
  LENGTH = D(TP, 'byteLength').get,
  AB = D(TP, 'buffer').get,
  READ32 = Buffer.prototype.readUInt32BE,
  SUBARRAY = Buffer.prototype.subarray,
  FILL = Buffer.prototype.fill;

function fail() {
  throw new TypeError('ISSUED_PROVIDER_OPERATOR_BOOTSTRAP');
}

function fields(v, names) {
  if (
    v === null
    || typeof v !== 'object'
    || types.isProxy(v)
    || Object.getPrototypeOf(v) !== Object.prototype
    || Reflect.ownKeys(v).length !== names.length
  ) fail();
  const out = {};
  for (const k of names) {
    const d = D(v, k);
    if (!d?.enumerable || !Object.hasOwn(d, 'value')) fail();
    Object.defineProperty(out, k, { value: d.value, enumerable: true });
  }
  return out;
}

function integer(v, min, max) {
  if (!Number.isSafeInteger(v) || Object.is(v, -0) || v < min || v > max) fail();
  return v;
}

function text(v, max) {
  if (
    typeof v !== 'string'
    || !v.length
    || Buffer.byteLength(v) > max
    || Buffer.from(v).toString('utf8') !== v
  ) fail();
  return v;
}

function path(v) {
  text(v, 4096);
  if (v.includes('\0') || !isAbsolute(v) || resolve(v) !== v) fail();
  return v;
}

function child(file, root) {
  path(file);
  path(root);
  if (dirname(file) !== root) fail();
}

function json(v, depth = 0, budget = { nodes: 8192, bytes: 262144 }) {
  if (--budget.nodes < 0 || depth > 24) fail();
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    budget.bytes -= Buffer.byteLength(v);
    if (budget.bytes < 0 || Buffer.from(v).toString('utf8') !== v) fail();
    return v;
  }
  if (typeof v === 'number') {
    if (!Number.isSafeInteger(v) || Object.is(v, -0)) fail();
    return v;
  }
  if (
    v === null
    || typeof v !== 'object'
    || types.isProxy(v)
    || Object.getPrototypeOf(v) !== Object.prototype
  ) fail();
  const names = Reflect.ownKeys(v);
  if (names.length > 64) fail();
  const out = {};
  for (const k of names) {
    if (typeof k !== 'string' || ['then', 'toJSON', '__proto__', 'constructor', 'prototype'].includes(k))
      fail();
    const d = D(v, k);
    if (!d?.enumerable || !Object.hasOwn(d, 'value')) fail();
    Object.defineProperty(out, k, { value: json(d.value, depth + 1, budget), enumerable: true });
  }
  return F(out);
}

function refuseHeaders() {
  const error = new TypeError('ISSUED_PROVIDER_OPERATOR_BOOTSTRAP');
  Object.defineProperty(error, 'code', { value: 'ISSUED_PROVIDER_HEADER_LIMITS' });
  throw error;
}

// Only field widths are needed before issuance. The provider fixes the
// resource URL, funding tag and two 32-character commitment fragments.
// Height and plasma quantities each need at least one digit.
function fundingLayout(accepted, holderId, url) {
  const fragment = '0'.repeat(32);
  const resource = { url, tags: ['x402-service-credit-funding-v1', fragment, fragment] };
  const transaction = {
    version: 1,
    chainIdentifier: Number(accepted.extra.zenonChain.chainIdentifier),
    blockType: 2,
    hash: '',
    previousHash: '',
    height: 1,
    momentumAcknowledged: { hash: '', height: 1 },
    address: holderId,
    toAddress: accepted.payTo,
    amount: accepted.amount,
    tokenStandard: accepted.asset,
    fromBlockHash: '',
    data: '',
    fusedPlasma: 0,
    difficulty: 0,
    nonce: '',
    publicKey: '',
    signature: '',
  };

  // Four hashes and the intent digest are 64 hex characters each, the
  // nonce is 16. Data, public key and signature use padded base64.
  const paddedLength = bytes => 4 * Math.ceil(bytes / 3);
  const omittedBlockBytes = 4 * 64 + 16 + 2 * paddedLength(32) + paddedLength(64);
  const minBytes = Buffer.byteLength(JSON.stringify({
    x402Version: 2,
    resource,
    accepted,
    payload: { transaction, intentDigest: '' }
  })) + omittedBlockBytes + 64;
  if (minBytes > 4096) refuseHeaders();
  return { resource, transaction, omittedBlockBytes, minimumHeaderValueBytes: paddedLength(minBytes) };
}

// The public profile precedes the selected block and its confirmation.
// Reserve full numeric widths in the first included, undelivered record.
// Keep the unknown binary fields blank and count their encoded widths once.
function requireFreshJournalSpace(layout, chainProfile, maxFileBytes) {
  const { resource, transaction, omittedBlockBytes } = layout;
  const width = Number.MAX_SAFE_INTEGER;
  const hash = '0'.repeat(64);
  const timestamp = '2000-01-01T00:00:00.000Z';
  const record = {
    authorizationKey: hash,
    transactionHash: hash,
    chainProfile,
    intentDigest: hash,
    resourceIdentity: resource,
    resourceDigest: hash,
    payer: transaction.address,
    signedAccountBlock: {
      ...transaction,
      height: width,
      fusedPlasma: width,
      difficulty: width,
      momentumAcknowledged: { ...transaction.momentumAcknowledged, height: width }
    },
    evidenceState: 'MOMENTUM_INCLUDED',
    momentumEvidence: {
      observedAt: timestamp,
      confirmationDetail: {
        numConfirmations: width,
        momentumHeight: width,
        momentumHash: hash,
        momentumTimestamp: width,
      }
    },
    deliveryState: 'NONE',
    cachedResponse: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const journal = {
    schemaVersion: 1,
    revision: width,
    records: { [hash + ':' + hash]: record },
    checksum: hash
  };
  const bytes = Buffer.byteLength(JSON.stringify(journal, null, 2)) + omittedBlockBytes + 1;

  // final LF
  if (bytes > maxFileBytes) {
    const error = new TypeError('ISSUED_PROVIDER_OPERATOR_BOOTSTRAP');
    Object.defineProperty(error, 'code', { value: 'ISSUED_PROVIDER_JOURNAL_CAPACITY' });
    throw error;
  }
}

// The validated load view omits tombstones. Only the initial schema at
// revision zero with no records matches the dedicated setup owner.
export function requireInitialIssuedProviderJournal(loaded) {
  if (arguments.length !== 1) fail();
  const { schemaVersion, revision, records } = fields(loaded, ['schemaVersion', 'revision', 'records']);
  if (
    schemaVersion !== 1
    || !Object.is(revision, 0)
    || types.isProxy(records)
    || !Array.isArray(records)
    || records.length !== 0
  ) fail();
}

// The ingress owner accepts equality for its canonical raw header count.
// Node 24.19.0 TrackHeader counts the request target and field names and
// values, excluding ": ", line endings and the blank line. Equality fails.
export function requiredIssuedProviderHeaderBytes(rawBytes, fieldCount, requestTarget) {
  if (arguments.length !== 3) fail();
  integer(fieldCount, 1, 256);
  integer(rawBytes, 2 + 4 * fieldCount, Number.MAX_SAFE_INTEGER);
  if (typeof requestTarget !== 'string' || !requestTarget.startsWith('/')) fail();
  const parserBytes = rawBytes - 2 - 4 * fieldCount + Buffer.byteLength(requestTarget);
  if (!Number.isSafeInteger(parserBytes + 1)) fail();
  return Math.max(rawBytes, parserBytes + 1);
}

// No transaction, credential or signature is available at this point.
// Use the shortest lookup ID and the selected terms. Unknown identifiers
// and digests have fixed wire widths, including the lookup namespace.
function freshHeaderMinimums(authority, funding, selection, limits, layout) {
  if (limits.maxHeaderCount < 5) refuseHeaders();
  const accepted = funding.terms.requirement;
  const hash = '0'.repeat(64), digest = 'sha256:' + hash;
  const originalFunding = {
    ...selection,
    transactionId: 'zenontx:' + hash,
    network: accepted.network,
    chainProfile: accepted.extra.zenonChain,
    asset: accepted.asset,
    amount: accepted.amount,
    payee: accepted.payTo,
    paymentResourceDigest: digest,
    paymentRequirementDigest: digest,
    paymentIntentDigest: digest,
    grantFundingCommitment: digest
  };
  const { query, request } = captureServiceCreditOriginalFundingGrantQuery({
    queryVersion: 1,
    requestId: 'a',
    originalFunding,
  });
  const queryBytes = Math.ceil(4 * Buffer.byteLength(canonicalJson(query)) / 3);
  const proofBytes = projectServiceCreditAuthorizationBytes(
    request.grantId,
    request.requestId,
    request.maxCostUnits
  );

  // Match the raw ingress count, including every CRLF and the blank line.
  const common = Buffer.byteLength(
    'Host: ' + authority + '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'
  );
  const fundingMinimum = common + 'PAYMENT-SIGNATURE: \r\n'.length + layout.minimumHeaderValueBytes;
  const grantLookupMinimum = common
    + 'Original-Funding-Query: \r\nAuthorization: \r\n'.length
    + queryBytes + proofBytes;
  if (
    requiredIssuedProviderHeaderBytes(fundingMinimum, 4, '/funding') > limits.maxHeaderBytes
    || requiredIssuedProviderHeaderBytes(
      grantLookupMinimum,
      5,
      ORIGINAL_FUNDING_GRANT_PATH
    ) > limits.maxHeaderBytes
  ) {
    refuseHeaders();
  }
  return F({ fundingMinimum, grantLookupMinimum });
}

const ORIGINAL_COUNT = 100;

function requireStateCapacity(limit, required) {
  if (required <= limit) return;
  const error = new TypeError('ISSUED_PROVIDER_OPERATOR_BOOTSTRAP');
  Object.defineProperty(error, 'code', { value: 'ISSUED_PROVIDER_STATE_CAPACITY' });
  throw error;
}

// Reject impossible limits before authority parsing. Retain the cost of
// full-width execution clocks and revision for the subsequent funding check.
function freshReceiptSpace(model, offer, setup, selectedDurationMs, maxStateBytes, count) {
  // Each distinct success permanently occupies one request and execution.
  // The setup already fits maxRequests, so this also bounds count at 10000.
  requireStateCapacity(setup.capacity, count);
  const request = {
    ...ISSUED_RECEIPT_REQUEST,
    grantId: 'grant_' + '0'.repeat(64),
    requestId: 'a',
    requestDigest: 'sha256:' + '0'.repeat(64),
    maxCostUnits: 1,
    costUnits: 1
  };
  const row = normalizeExportedRequest({
    ...request,
    offerId: offer.offerId,
    offerVersion: offer.offerVersion,
    state: 'EXECUTING',
    cachedResult: null
  });
  const executionState = createServiceCreditExecutionContract(setup);
  const { execution } = prepareServiceCreditExecution({
    state: executionState,
    request,
    policy: setup.policy,
    selectedDurationMs,
    wallClockStartMs: 0,
  });

  // The first byte is alphanumeric. Each later byte can also be . _ : -
  // All admitted counts fit in three bytes per ID. Both arrays store it.
  const bytes = value => Buffer.byteLength(canonicalJson(value));
  const separatorsAndIds = count - 1 + Math.max(0, count - 62) + Math.max(0, count - 62 - 62 * 66);
  const requestBytes = count * (bytes(row) + ISSUED_RECEIPT_GROWTH.request) + separatorsAndIds;
  const executionBytes = count * (bytes(execution) + ISSUED_RECEIPT_GROWTH.PREPARED) + separatorsAndIds;
  const ledgerState = model.exportState();
  const envelope = {
    physicalVersion: 2,
    revision: 3 + 3 * count,
    checksum: request.requestDigest,
    ledgerState,
    executionState
  };

  // The V2 store limits the ledger itself and allows 4096 extra bytes for
  // the enclosing record, including all executions.
  const ledger = bytes(ledgerState) + requestBytes;
  const envelopeLimit = bytes(envelope) + requestBytes + executionBytes - 4096;
  requireStateCapacity(maxStateBytes, Math.max(ledger, envelopeLimit));
  const width = bytes(Number.MAX_SAFE_INTEGER);
  const extraClockBytes = 2 * width
    - bytes(execution.wallClockStartMs)
    - bytes(execution.wallClockDeadlineMs);
  return Math.max(ledger, envelopeLimit + count * extraClockBytes + width - bytes(envelope.revision));
}

// UNPAID is FRESH again on the stores that it created, while no payment is bound.
const beforePayment = mode => mode === 'FRESH' || mode === 'UNPAID';

/** Check the original funding terms before TLS input. Only a provider before
 * its payment needs room for new receipts. Recovery does not read the issuance
 * clock. */
export function requireIssuedProviderOperatorFunding(prepared, authorityProfile, now) {
  const state = PREPARED.get(prepared);
  if (arguments.length !== 3 || !state || state.consumed || prepared.providerBootstrapVersion !== 3)
    fail();
  const { applicationMode, offer, funding, serviceStore } = state.configuration;
  const { selection, resourceUrl } = funding;
  const fresh = beforePayment(applicationMode);
  const { challenge } = captureIssuedProviderFundingResourceAdmission({
    applicationMode: fresh ? 'FRESH' : applicationMode,
    offer,
    selection,
    resourceUrl,
    authorityProfile,
    deriveFundingTerms: state.deriveFundingTerms,
    ...(fresh ? { now } : {}),
  });
  if (!fresh) return;

  // The submitted hash, settlement ID and inclusion commitment have fixed
  // encoded lengths. Use the selected challenge for all variable terms.
  const hash = '0'.repeat(64);
  const { settlement, ...target } = deriveZenonFundingObserverTarget({
    offer,
    challenge,
    resourceUrl,
    authorityProfile,
    transactionHash: hash,
    payer: selection.holderId,
  });
  if (settlement !== 'account-block') fail();
  const grantBytes = measureClosedServiceCreditGrantBytes({
    ...target,
    activationVersion: SERVICE_CREDIT_ZENON_ACTIVATION_RECORD_VERSION,
    evidenceVersion: 1,
    inclusionAuthorizationDigest: 'sha256:' + hash,
    authorityProfileId: authorityProfile.profileId,
    authorityProfileVersion: authorityProfile.profileVersion,
    verifierVersion: authorityProfile.verifierVersion,
    authorityRecordDigest: authorityProfile.recordDigest,
    confirmationPolicy: authorityProfile.confirmationPolicy,
    chainProfile: authorityProfile.chainProfile,
    sourceSettlementId: 'settlement_' + hash,
    holderId: selection.holderId,
    evidenceState: 'MOMENTUM_INCLUDED',
  }, funding.terms.totalUnits);

  // Both limits include the same single grant between existing array brackets.
  requireStateCapacity(serviceStore.maxStateBytes, state.receiptSpace + grantBytes);
}

// Only a nonempty, decoded UTF-8 profile can report a decoder failure.
// Missing bytes and invalid UTF-8 keep the generic startup failure.
export function decodeIssuedProviderStartupProfile(raw) {
  if (arguments.length !== 1 || !Buffer.isBuffer(raw) || raw.length === 0) fail();
  const text = new TextDecoder('utf8', { fatal: true, ignoreBOM: true }).decode(raw);
  try {
    return decodeIssuedProviderOperatorBootstrap(text);
  } catch {
    return null;
  }
}

/** Canonical public configuration; no file, key, clock, native store or user
 * callback is entered. Economics are explicit fixed terms, never defaults.
 * The receipt product hashes the durable execution identity; it performs no
 * external business effect and is not a provider signature or delivery proof.
 */
export function decodeIssuedProviderOperatorBootstrap(raw) {
  if (arguments.length !== 1) fail();
  text(raw, 262144);
  let c;
  try {
    c = json(JSON.parse(raw));
    if (canonicalJson(c) !== raw) fail();
  } catch {
    fail();
  }
  const names = [
    'providerBootstrapVersion',
    'applicationMode',
    'serviceStore',
    'intakeStore',
    'offer',
    'funding',
    'service',
    'transport',
    'journal',
    'chain',
    'recovery',
    'witness',
    'control'
  ];
  c = fields(c, c.providerBootstrapVersion === 3 ? [...names, 'executionSetup'] : names);
  if (
    ![1, 2, 3].includes(c.providerBootstrapVersion)
    || !['FRESH', 'UNPAID', 'RECORDED', 'JOURNAL', 'WITNESSED'].includes(c.applicationMode)
  ) fail();
  const s = fields(c.serviceStore, [
    'databasePath',
    'allowedRoot',
    'busyTimeoutMs',
    'maxStateBytes',
    'maxOffers',
    'maxGrants',
    'maxRequests'
  ]);
  child(s.databasePath, s.allowedRoot);
  integer(s.busyTimeoutMs, 1, 60000);
  integer(s.maxStateBytes, 512, 16777216);
  integer(s.maxRequests, ORIGINAL_COUNT, 10000);
  if (s.maxOffers !== 1 || s.maxGrants !== 1) fail();
  const i = fields(c.intakeStore, ['databasePath', 'allowedRoot', 'ledgerDomain', 'maxChallenges']);
  child(i.databasePath, i.allowedRoot);
  text(i.ledgerDomain, 128);
  integer(i.maxChallenges, 1, 16);
  const model = new InMemoryServiceCreditModel({ deriveCost: F(() => 1), now: F(() => 0) }),
    offer = Reflect.apply(REGISTER, model, [c.offer]);
  if (offer.costPolicyId !== ISSUED_RECEIPT_COST_POLICY) fail();
  const fundingFields = [
    'authorityRecord',
    'terms',
    'observerRoot',
    'observerCatchUp',
    'selection',
    'resourceUrl',
    'maxPendingReconciliations',
    'maxIntakeAttempts',
    'closeBudgetMs'
  ];
  const f = fields(c.funding, c.providerBootstrapVersion === 1 ? fundingFields : [
    ...fundingFields,
    'pendingObservationMode'
  ]);
  if (
    c.providerBootstrapVersion >= 2
    && (!['JOURNAL_ONLY', 'ORIGINAL_RPC'].includes(f.pendingObservationMode)
      || f.pendingObservationMode === 'ORIGINAL_RPC' && !beforePayment(c.applicationMode))
  ) fail();
  text(f.authorityRecord, 65536);
  path(f.observerRoot);
  const selection = captureIssuedFundingPostServiceSelection(f.selection);
  const paths = issuedProviderDatabasePaths(s, i, f.observerRoot);
  if (paths === null) fail();
  const deriveFundingTerms = createFixedZenonFundingPolicy({ offer, selection, terms: f.terms });
  if (f.terms.totalUnits < ORIGINAL_COUNT) fail();
  const chain = captureIssuedProviderChainSelection(c.chain, f.terms.requirement);
  integer(f.maxPendingReconciliations, 0, 16);
  integer(f.maxIntakeAttempts, 1, 16);
  integer(f.closeBudgetMs, 1, 1000);
  const catchup = captureZenonFundingObserverCatchUp(f.observerCatchUp);
  if (catchup === null) fail();
  const service = fields(c.service, ['productId', 'selectedDurationMs']);
  if (service.productId !== 'execution-receipt-v1') fail();
  integer(service.selectedDurationMs, 1, 60000);
  const executionSetup = c.providerBootstrapVersion === 3
    ? captureIssuedProviderExecutionSetup(c.executionSetup, service.selectedDurationMs, s.maxRequests)
    : null;
  const transport = fields(c.transport, ['origin', 'generation', 'limits', 'bind']),
    u = new URL(transport.origin);
  if (
    u.protocol !== 'https:'
    || u.origin !== transport.origin
    || f.resourceUrl !== transport.origin + '/funding'
  ) fail();
  const generation = fields(transport.generation, ['generationId', 'generationVersion']);
  text(generation.generationId, 128);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(generation.generationId)) fail();
  integer(generation.generationVersion, 1, Number.MAX_SAFE_INTEGER);
  const limits = captureServiceCreditBoundedHttpsIngressLimits(transport.limits);
  if (limits === null) fail();
  if (limits.maxRequestStarts < 106 || limits.maxConnectionStarts < 106) fail();
  const layout = beforePayment(c.applicationMode)
    ? fundingLayout(f.terms.requirement, selection.holderId, f.resourceUrl)
    : null;
  const headerMinimums = layout === null ? null : freshHeaderMinimums(u.host, f, selection, limits, layout);
  const receiptSpace = layout !== null && executionSetup !== null
    ? freshReceiptSpace(
      model,
      offer,
      executionSetup,
      service.selectedDurationMs,
      s.maxStateBytes,
      f.terms.totalUnits
    )
    : null;
  const bind = fields(transport.bind, ['host', 'port', 'exclusive']);
  text(bind.host, 255);
  if (!/^[A-Za-z0-9.:[\]-]+$/.test(bind.host) || bind.exclusive !== true) fail();
  integer(bind.port, 1, 65535);
  if (bind.port !== Number(u.port || 443)) fail();
  const j = fields(c.journal, ['directory', 'allowedRoot', 'maxRecords', 'maxFileBytes']);
  child(j.directory, j.allowedRoot);
  integer(j.maxRecords, 1, 10000);
  integer(j.maxFileBytes, 1024, 16777216);
  if (layout !== null && executionSetup !== null)
    requireFreshJournalSpace(layout, f.terms.requirement.extra.zenonChain, j.maxFileBytes);
  const recovery = beforePayment(c.applicationMode)
    ? null
    : captureIssuedFundingGrantRecoveryExpectation(c.recovery);
  if (beforePayment(c.applicationMode) && c.recovery !== null) fail();
  let witness = null;
  if (c.applicationMode === 'WITNESSED') {
    witness = fields(c.witness, ['directory', 'expectedDevice', 'mode']);
    path(witness.directory);
    if (
      !['CREATE_NEW', 'READ_EXISTING'].includes(witness.mode)
      || typeof witness.expectedDevice !== 'string'
      || !/^(0|[1-9][0-9]{0,19})$/.test(witness.expectedDevice)
    ) fail();
    witness = F(witness);
  } else if (c.witness !== null) fail();
  if (
    !issuedProviderDirectoryFits(paths, j.directory)
    || witness !== null && !issuedProviderDirectoryFits(paths, witness.directory)
  ) fail();
  const control = fields(c.control, [
    'maxCommands',
    'maxLineBytes',
    'maxInputBytes',
    'maxOutputBytes',
    'closeWaitMs',
    'operationBudgetMs'
  ]);
  integer(control.operationBudgetMs, 1, 60000);
  const channelLimits = captureBuyerOriginalFundingCommandLimits(F({
    maxCommands: control.maxCommands,
    maxLineBytes: control.maxLineBytes,
    maxInputBytes: control.maxInputBytes,
    maxOutputBytes: control.maxOutputBytes,
    closeWaitMs: control.closeWaitMs
  }));
  if (beforePayment(c.applicationMode)) {
    // One shortest ACTIVATE followed by EOF. The input command fits inside
    // the reply line bound. Explicit CLOSE and longer IDs need extra room.
    const { startupBytes, activationBytes } = measureIssuedProviderControlReplies('a');
    if (
      activationBytes - 1 > channelLimits.maxLineBytes
      || startupBytes + activationBytes > channelLimits.maxOutputBytes
    ) {
      const error = new TypeError('ISSUED_PROVIDER_OPERATOR_BOOTSTRAP');
      Object.defineProperty(error, 'code', { value: 'ISSUED_PROVIDER_CONTROL_LIMITS' });
      throw error;
    }
  }
  const state = {
    headerMinimums,
    receiptSpace,
    configuration: F({
      ...c,
      ...(c.providerBootstrapVersion === 3 ? { executionSetup } : {}),
      serviceStore: F(s),
      intakeStore: F(i),
      offer,
      funding: F({ ...f, selection, observerCatchUp: catchup }),
      service: F(service),
      transport: F({ ...transport, generation: F(generation), limits, bind: F(bind) }),
      journal: F(j),
      recovery,
      witness,
      control: F(control)
    }),
    deriveFundingTerms,
    chain,
    channelLimits,
    consumed: false
  };
  const prepared = F({
    providerBootstrapVersion: c.providerBootstrapVersion,
    applicationMode: c.applicationMode,
    productId: service.productId,
    channelLimits,
    operationBudgetMs: control.operationBudgetMs
  });
  PREPARED.set(prepared, state);
  return prepared;
}

/** Read only the numeric FRESH bounds from an unconsumed public profile. */
export function readIssuedProviderHeaderMinimums(prepared) {
  const state = PREPARED.get(prepared);
  if (arguments.length !== 1 || !state || state.consumed || !state.headerMinimums)
    fail();
  return state.headerMinimums;
}

/** One explicit attachment of fixed native roles and TLS copies. Operational
 * capabilities cannot be supplied by public JSON or an arbitrary module path.
 * The actual owned provider repeats its original configuration admission.
 */
export function bindIssuedProviderOperatorBootstrap(prepared, official, tlsMaterial, now, observation) {
  if (arguments.length !== 5 || prepared === null || typeof prepared !== 'object' || types.isProxy(prepared))
    fail();
  const state = PREPARED.get(prepared);
  if (!state || state.consumed || typeof now !== 'function' || types.isProxy(now) || !Object.isFrozen(now))
    fail();
  state.consumed = true;
  const c = state.configuration, f = c.funding;

  // The receipt product uses the existing service-credit HTTP wire route.
  // Product and cost-policy names are not alternative request route IDs.
  const deriveCost = F(function deriveCost(input) {
    const v = fields(input, ['modelVersion', 'offer', 'grant', 'request']),
      o = fields(v.offer, ['providerId', 'serviceId', 'offerId', 'offerVersion', 'costPolicyId']),
      g = fields(v.grant, ['grantId', 'offerId', 'offerVersion']),
      r = fields(v.request, [
        'modelVersion',
        'grantId',
        'requestId',
        'method',
        'routeId',
        'canonicalBodyDigest',
        'selectedContentType'
      ]);
    if (
      v.modelVersion !== 1
      || r.grantId !== g.grantId
      || g.offerId !== c.offer.offerId
      || g.offerVersion !== c.offer.offerVersion
      || Object.keys(o).some(k => o[k] !== c.offer[k])
      || !matchesIssuedReceiptRequest(r)
    ) fail();
    return 1;
  });

  const execute = F(function execute(input) {
    if (arguments.length !== 1) fail();
    const v = fields(input, ['executionId', 'signal']);
    if (
      typeof v.executionId !== 'string'
      || !/^sha256:[0-9a-f]{64}$/.test(v.executionId)
      || types.isProxy(v.signal)
      || Reflect.apply(ABORTED, v.signal, [])
    ) fail();
    return F({ resultCode: issuedExecutionReceiptCode(v.executionId) });
  });
  return F({
    applicationMode: c.applicationMode,
    ...(c.providerBootstrapVersion === 3 ? { executionSetup: c.executionSetup } : {}),
    serviceStore: F({ ...c.serviceStore, deriveCost, now }),
    intakeStore: c.intakeStore,
    offer: c.offer,
    funding: F({ intake: F({
      authorityRecord: f.authorityRecord,
      deriveFundingTerms: state.deriveFundingTerms,
      now,
      observerRoot: f.observerRoot,
      observerCatchUp: f.observerCatchUp,
      selection: f.selection,
      resourceUrl: f.resourceUrl
    }), official, maxIntakeAttempts: f.maxIntakeAttempts, closeBudgetMs: f.closeBudgetMs }),
    service: F({ execute, selectedDurationMs: c.service.selectedDurationMs }),
    transport: F({ ...c.transport, tlsMaterial }),
    recovery: c.recovery,
    observation
  });
}

/** Native bootstrap reads this admitted public DATA before binding. No handles,
 * credentials, executor or loader authority is exposed by this accessor. */
export function readIssuedProviderOperatorBootstrap(prepared) {
  if (arguments.length !== 1 || prepared === null || typeof prepared !== 'object' || types.isProxy(prepared))
    fail();
  const state = PREPARED.get(prepared);
  if (!state || state.consumed) fail();
  return state.configuration;
}

/** Binary TLS frame: two uint32-be lengths, then existing key and certificate
 * bytes. No private PEM string, generated key, file path or secret in argv. */
export function captureIssuedProviderTlsFrame(bytes) {
  if (
    arguments.length !== 1
    || types.isProxy(bytes)
    || !Buffer.isBuffer(bytes)
    || Object.getPrototypeOf(bytes) !== Buffer.prototype
    || D(bytes, 'length') !== undefined
    || D(bytes, 'buffer') !== undefined
    || D(bytes, 'byteOffset') !== undefined
  ) fail();
  const size = Reflect.apply(LENGTH, bytes, []);
  if (
    size < 10
    || size > 131080
    || Object.getPrototypeOf(Reflect.apply(AB, bytes, [])) !== ArrayBuffer.prototype
  ) fail();
  const keyBytes = Reflect.apply(READ32, bytes, [0]), certBytes = Reflect.apply(READ32, bytes, [4]);
  if (
    keyBytes < 1
    || keyBytes > 65536
    || certBytes < 1
    || certBytes > 65536
    || 8 + keyBytes + certBytes !== size
  ) fail();
  const copies = [];
  try {
    const key = Buffer.from(Reflect.apply(SUBARRAY, bytes, [8, 8 + keyBytes]));
    copies.push(key);
    const cert = Buffer.from(Reflect.apply(SUBARRAY, bytes, [8 + keyBytes]));
    copies.push(cert);
    let released = false;
    return F({
      material: F({ key, cert }),
      release: F(function release() {
        if (arguments.length !== 0) fail();
        if (!released) {
          released = true;
          for (const b of copies)
            Reflect.apply(FILL, b, [0]);
        }
      })
    });
  } catch {
    for (const b of copies)
      Reflect.apply(FILL, b, [0]);
    fail();
  }
}
