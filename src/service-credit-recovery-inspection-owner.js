import {
  hasServiceCreditExactOriginalBackendRecoveryReader,
  readServiceCreditExactOriginalBackendRecoveryState,
} from './service-credit-custodied-backend-recovery-core.js';
import { captureApiCreditQuarantinedResultOutput, captureApiCreditRecordedResultInspection, recoveryInspectionStatusMatchesBackend } from './api-credit-recorded-result-inspection.js';
import { types } from 'node:util';
import { performance } from 'node:perf_hooks';
import { setTimeout } from 'node:timers';
import { MAX_REQUEST_STARTS_PER_WINDOW, REQUEST_START_WINDOW_MS } from './service-credit-http.js';
import { serviceWindowCorrectionMs } from './api-credit-service-pacing.js';
import {
  decodeApiCreditRecoveryInspectionProfile, consumeApiCreditRecoveryInspectionProfile,
  releaseApiCreditRecoveryInspectionProfile, consumeApiCreditRecordedHistoryProfile, consumeApiCreditQuarantinedResultProfile,
} from './api-credit-recovery-inspection-profile.js';
import { encodeOriginalPaymentCheckpoint } from './service-credit-pilot-original-payment-checkpoint.js';
import { captureApiCreditFundingOriginal } from './api-credit-funding-inspection-profile.js';
import { createHash } from 'node:crypto';
import { assertServiceCreditGrantSnapshot, REQUEST_STATE, SERVICE_CREDIT_ACTIVATION_VERSION } from './service-credit-model.js';
import {
  ISSUED_RECEIPT_COST_POLICY, issuedExecutionReceiptCode, matchesIssuedReceiptRequest,
} from './service-credit-execution-receipt.js';
import { deriveZenonFundingObserverTarget, deriveZenonFundingSourceSettlementId } from './service-credit-zenon-funding-evidence.js';
import {
  captureOriginalServiceDispatchIntent,
  serializeOriginalServiceDispatchIntent, serializeOriginalServiceRequestCustody,
} from './service-credit-original-request-custody-contract.js';

const F = Object.freeze, DESC = Object.getOwnPropertyDescriptor, OWN = Object.hasOwn, NATIVE_PROMISE = Promise;
const KEYS = Reflect.ownKeys, APPLY = Reflect.apply;
const PP = NATIVE_PROMISE.prototype, THEN = DESC(PP, 'then');
const CONSTRUCTOR = DESC(PP, 'constructor'), SPECIES = DESC(NATIVE_PROMISE, Symbol.species);
const ACTIVE = new Set(), HELD = new Set(), BACKENDS = new WeakSet(), PAYERS = new WeakSet();
const milliseconds = performance.now.bind(performance);
function fail(stage) { const e = new TypeError('SERVICE_CREDIT_RECOVERY_INSPECTION_FAILED'); Object.defineProperty(e, 'stage', { value: stage, enumerable: true }); Object.defineProperty(e, 'stack', { value: e.message }); throw F(e); }
function fields(value, names) {
  if (value === null || typeof value !== 'object' || types.isProxy(value) || Object.getPrototypeOf(value) !== Object.prototype
      || Reflect.ownKeys(value).length !== names.length) fail('INPUT');
  const out = {};
  for (const name of names) { const d = DESC(value, name); if (!d?.enumerable || !OWN(d, 'value')) fail('INPUT'); out[name] = d.value; }
  return out;
}
function data(value, name) {
  if (value === null || typeof value !== 'object' || types.isProxy(value) || !Object.isFrozen(value)) fail('OBSERVATION');
  const d = DESC(value, name); if (!d?.enumerable || !OWN(d, 'value')) fail('OBSERVATION'); return d.value;
}
function method(owner, name) { const fn = data(owner, name); if (typeof fn !== 'function' || types.isProxy(fn) || !Object.isFrozen(fn)) fail('OBSERVATION'); return fn; }
function sameDescriptor(actual, expected) {
  if (actual === undefined || expected === undefined) return false;
  const keys = KEYS(expected);
  if (KEYS(actual).length !== keys.length) return false;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]; if (!OWN(actual, key) || actual[key] !== expected[key]) return false;
  }
  return true;
}
function observe(p, yes, no) {
  if (!sameDescriptor(DESC(PP, 'then'), THEN) || !sameDescriptor(DESC(PP, 'constructor'), CONSTRUCTOR)
      || !sameDescriptor(DESC(NATIVE_PROMISE, Symbol.species), SPECIES)
      || DESC(Object.prototype, 'then') !== undefined || !types.isPromise(p) || types.isProxy(p)
      || Object.getPrototypeOf(p) !== PP) fail('PROMISE');
  const keys = Object.getOwnPropertyNames(p);
  for (let i = 0; i < keys.length; i++) if (keys[i] !== 'constructor') fail('PROMISE');
  const d = DESC(p, 'constructor'); if (d && (!OWN(d, 'value') || d.value !== NATIVE_PROMISE)) fail('PROMISE');
  const bridge = APPLY(THEN.value, p, [yes, no]); APPLY(THEN.value, bridge, [() => {}, () => {}]);
}

/** The caller may proceed only after a synchronous void guard receipt. */
export function requireServiceCreditRecoveryOpeningReceipt(receipt, stage, retainUnknown) {
  if (receipt === undefined) return;
  if (retainUnknown !== undefined) retainUnknown(receipt);
  try { observe(receipt, () => {}, () => {}); } catch {}
  fail(stage);
}

function signal() {
  let resolve, reject;
  const promise = new NATIVE_PROMISE((a, b) => { resolve = a; reject = b; });
  Object.defineProperty(promise, 'constructor', { value: NATIVE_PROMISE });
  observe(promise, () => {}, () => {});
  return { promise, resolve, reject };
}
function closedPayer(payer) {
  const view = Reflect.apply(method(payer, 'snapshot'), payer, []), owned = data(view, 'client');
  const resource = data(owned, 'resource'), close = data(owned, 'close');
  return data(view, 'closed') === true && data(view, 'reading') === false && typeof data(view, 'unavailable') === 'boolean'
    && DESC(view, 'readCompletionUnknown') === undefined
    && data(view, 'storeOwnership') === 'PAYER_OWNED_BACKEND_BORROWED'
    && data(resource, 'phase') === 'RELEASED' && data(resource, 'slotHeld') === false && data(resource, 'admissionClosed') === true
    && data(resource, 'storeCloseAttempts') === 1 && data(resource, 'storeCloseOutcome') === 'RETURNED'
    && data(close, 'requested') === true && data(close, 'outcome') === 'DRAINED'
    && data(close, 'childUncertainty') === false && data(close, 'unknownUndrained') === false;
}
/** Redact the actual no-dispatch connection's observation. A cached assertion
 * is history only; proof strings, original bodies and signed bytes never exit. */
export function captureServiceCreditRecoveryInspectionResult(observed) {
  for (const name of ['mayDispatchService', 'mayStartPayment', 'maySignPayment', 'deliveryConfirmed']) if (data(observed, name) !== false) fail('REDACTED_RESULT');
  if (data(observed, 'authority') !== 'NONE' || data(observed, 'serviceDelivery') !== 'NOT_ESTABLISHED') fail('REDACTED_RESULT');
  const status = data(observed, 'status'), backend = data(observed, 'backend'), backendStatus = backend === null ? null : data(backend, 'status');
  if ((backend !== null && backendStatus === null)
      || !recoveryInspectionStatusMatchesBackend(status, backendStatus)) fail('REDACTED_RESULT');
  return F({ inspectionVersion: 1, status, backendStatus, originalCheckpointPinsMatched: true,
    localReconciliationRequired: status === 'CLIENT_RECONCILIATION_REQUIRED', authority: 'NONE', mayDispatchService: false,
    mayStartPayment: false, maySignPayment: false, deliveryConfirmed: false, serviceDelivery: 'NOT_ESTABLISHED',
    currentAuthority: 'NOT_ESTABLISHED', sameProcessObservationOnly: true });
}
/** Closed output grammar: no extra proof, body, checkpoint or result payload. */
export function captureServiceCreditRecoveryInspectionOutput(value) {
  if (arguments.length !== 1) fail('REDACTED_RESULT');
  const c = fields(value, ['inspectionVersion', 'status', 'backendStatus', 'originalCheckpointPinsMatched', 'localReconciliationRequired',
    'authority', 'mayDispatchService', 'mayStartPayment', 'maySignPayment', 'deliveryConfirmed', 'serviceDelivery', 'currentAuthority', 'sameProcessObservationOnly']);
  if (c.inspectionVersion !== 1 || c.originalCheckpointPinsMatched !== true || c.authority !== 'NONE' || c.currentAuthority !== 'NOT_ESTABLISHED'
      || c.serviceDelivery !== 'NOT_ESTABLISHED' || c.sameProcessObservationOnly !== true
      || !recoveryInspectionStatusMatchesBackend(c.status, c.backendStatus)
      || c.localReconciliationRequired !== (c.status === 'CLIENT_RECONCILIATION_REQUIRED')) fail('REDACTED_RESULT');
  for (const k of ['mayDispatchService', 'mayStartPayment', 'maySignPayment', 'deliveryConfirmed']) if (c[k] !== false) fail('REDACTED_RESULT');
  return F(c);
}
// V6 commits to encoded wire strings. Checkpoint fingerprints cover the
// decoded bytes and cannot be substituted for these two commitments.
function headerDigest(domain, header) {
  return 'sha256:' + createHash('sha256').update(domain).update('\0').update(header, 'utf8').digest('hex');
}

// Both history decoders require a single canonical payment selection.
// Keep decoded inputs private to this inspection. Neither store supplies them.
function captureRecordedPayment(item) {
  try {
    const { checkpoint, required, holderId, intentDigest } = captureApiCreditFundingOriginal({
      resourceUrl: data(item.manifest, 'fundingResourceUrl'),
      serializedCheckpoint: item.serializedCheckpoint,
      expectedPins: data(item.manifest, 'expectedCheckpointPins'),
    });
    const { paymentRequirements, paymentPayload } = checkpoint.originalBytes;
    return F({
      paymentHash: checkpoint.binding.paymentHash, paymentRequired: required, holderId, intentDigest,
      challengeDigest: headerDigest('zenon-x402:payer-recovery-challenge-v1', paymentRequirements),
      paymentDigest: headerDigest('zenon-x402:payer-recovery-payment-v1', paymentPayload),
    });
  } catch { fail('RECORDED_FUNDING'); }
}

// Reconstruct from the independent selection, never from the response's
// own commitments. A lost response can still have a durable dispatch intent.
function requireRecordedDispatch(local, manifest, payment) {
  const original = data(local, 'original'), policy = data(manifest, 'custodyPolicy');
  const intent = data(local, 'dispatchIntent');
  if (data(original, 'serviceResourceUrl') !== data(policy, 'serviceResourceUrl')
      || data(local, 'dispatchStatus') !== (intent === null ? 'NO_INTENT_RECORDED' : 'POSSIBLY_ATTEMPTED')) {
    fail('RECORDED_FUNDING');
  }
  // A cache alone still requires reconciliation. Never manufacture an intent.
  if (intent === null) return;
  const expected = captureOriginalServiceDispatchIntent(original, {
    fundingRevision: data(data(local, 'funding'), 'revision'),
    challengeDigest: payment.challengeDigest,
    paymentDigest: payment.paymentDigest,
    custodyPolicy: policy,
  });
  if (serializeOriginalServiceDispatchIntent(intent) !== serializeOriginalServiceDispatchIntent(expected)) {
    fail('RECORDED_FUNDING');
  }
}

// A confirmed store read can report an uncertain grant. Do not turn that
// record into a clean paired-client close, or use the client's earlier image.
function heldOriginal(snapshot, item, payment) {
  const { original, manifest } = item;
  const funding = data(snapshot, 'funding'), quarantine = data(snapshot, 'quarantine');
  const revision = data(funding, 'revision'), ambiguity = data(funding, 'ambiguityLatched');
  if (data(snapshot, 'grantId') !== original.grantId || data(snapshot, 'requestId') !== original.requestId
      || data(snapshot, 'responseObservation') !== null || data(snapshot, 'dispatchIntent') === null
      || data(funding, 'status') !== 'BOUND' || !Number.isSafeInteger(revision) || revision < 1 || typeof ambiguity !== 'boolean'
      || serializeOriginalServiceRequestCustody(data(snapshot, 'original')) !== serializeOriginalServiceRequestCustody(original)
      || data(quarantine, 'scope') !== 'LOCAL_GRANT_CUSTODY_UNCERTAINTY'
      || data(quarantine, 'status') !== 'CUSTODY_OUTCOME_UNKNOWN' || data(quarantine, 'grantId') !== original.grantId
      || data(quarantine, 'challengeDigest') !== payment.challengeDigest || data(quarantine, 'paymentDigest') !== payment.paymentDigest
      || data(quarantine, 'authority') !== 'NONE') fail('HELD_ORIGINAL');
  for (const name of ['paymentHash', 'network', 'fundingResourceUrl']) {
    if (data(funding, name) !== original[name] || data(quarantine, name) !== original[name]) fail('HELD_ORIGINAL');
  }
  requireSameFundingRecord(data(quarantine, 'custodyPolicy'), manifest.custodyPolicy);
  const local = F({ funding, original, dispatchIntent: data(snapshot, 'dispatchIntent'), dispatchStatus: 'POSSIBLY_ATTEMPTED',
    responseObservation: null, responseStatus: 'NOT_OBSERVED' });
  requireRecordedDispatch(local, manifest, payment);
  return local;
}

// The first provider snapshot establishes a frozen reference for this inspection only.
// Grant -> activation -> chain profile or confirmation policy is the deepest
// model record. Compare own data without invoking accessors or serialization.
function requireSameFundingRecord(current, first = current, levels = 3) {
  if (levels === 0 || current === null || typeof current !== 'object' || types.isProxy(current)
      || Object.getPrototypeOf(current) !== Object.prototype || !Object.isFrozen(current)) fail('RECORDED_FUNDING');
  const keys = KEYS(current);
  if (first !== current && keys.length !== KEYS(first).length) fail('RECORDED_FUNDING');
  for (const key of keys) {
    const entry = DESC(current, key);
    if (typeof key !== 'string' || !entry?.enumerable || !OWN(entry, 'value')) fail('RECORDED_FUNDING');
    const reference = first === current ? entry : DESC(first, key);
    if (!reference) fail('RECORDED_FUNDING');
    const expected = reference.value;
    if (expected !== null && typeof expected === 'object') {
      requireSameFundingRecord(entry.value, expected, levels - 1);
    } else if ((typeof expected !== 'string' && typeof expected !== 'number') || !Object.is(expected, entry.value)) {
      fail('RECORDED_FUNDING');
    }
  }
}

// The grant ID selects a service record. It cannot establish which purchase
// the payer retained. Rebuild the funding commitment with the stored terms
// and the independently pinned challenge, without pricing or renewing credit.
function recordedTarget(grant, a, offer, resourceUrl, payment) {
  const authorityProfile = {
    profileId: data(a, 'authorityProfileId'), profileVersion: data(a, 'authorityProfileVersion'),
    verifierVersion: data(a, 'verifierVersion'), recordDigest: data(a, 'authorityRecordDigest'),
    network: data(a, 'network'), chainProfile: data(a, 'chainProfile'), confirmationPolicy: data(a, 'confirmationPolicy'),
  };
  const activationIntent = { modelVersion: data(grant, 'modelVersion'), activationVersion: SERVICE_CREDIT_ACTIVATION_VERSION };
  for (const key of ['providerId', 'serviceId', 'resourceId', 'offerId', 'offerVersion',
    'holderId', 'capabilityCommitment', 'totalUnits', 'expiresAt']) activationIntent[key] = data(grant, key);
  const { paymentRequired, holderId, paymentHash } = payment;
  const target = deriveZenonFundingObserverTarget({
    offer, authorityProfile, resourceUrl,
    challenge: { activationIntent, paymentRequired, fundingCommitment: data(a, 'grantFundingCommitment') },
    transactionHash: paymentHash, payer: holderId,
  });
  // A self-consistent grant ID can still describe a different settlement.
  const sourceSettlementId = deriveZenonFundingSourceSettlementId(authorityProfile, target.transactionId);
  if (data(grant, 'sourceSettlementId') !== sourceSettlementId
      || data(a, 'sourceSettlementId') !== sourceSettlementId) fail('RECORDED_FUNDING');
  return target;
}

function requireRecordedFunding(snapshot, observed, manifest, payment, first) {
  const backend = data(observed, 'backend'), request = data(backend, 'originalRequest');
  const revision = data(snapshot, 'revision'), grant = data(snapshot, 'grant'), offer = data(snapshot, 'offer');
  if (!Number.isSafeInteger(revision) || revision < 0 || revision !== data(backend, 'revision')
      || data(grant, 'grantId') !== data(data(manifest, 'requestKey'), 'grantId')) fail('RECORDED_FUNDING');
  // A completed NOT_RECORDED lookup has no request. The grant must still
  // belong to the selected payment at the same provider revision.
  if (request !== null && (data(grant, 'grantId') !== data(request, 'grantId')
      || data(grant, 'offerId') !== data(request, 'offerId')
      || data(grant, 'offerVersion') !== data(request, 'offerVersion'))) fail('RECORDED_FUNDING');

  const resourceUrl = data(manifest, 'fundingResourceUrl');
  if (first && first.resourceUrl !== resourceUrl) fail('RECORDED_FUNDING');
  requireSameFundingRecord(grant, first?.grant);
  requireSameFundingRecord(offer, first?.offer);
  // The payment target omits settlement and inclusion evidence. Rebuild
  // both IDs on the first snapshot, then require that exact frozen record above.
  if (!first) assertServiceCreditGrantSnapshot(grant);
  const a = data(grant, 'activation');
  const [accepted] = payment.paymentRequired.accepts;
  const target = first?.target ?? recordedTarget(grant, a, offer, resourceUrl, payment);
  // Settlement belongs to the requirement only. The model's activation
  // carries all other target fields and the corresponding chain profile.
  for (const key of Object.keys(target)) {
    if (key !== 'settlement' && data(a, key) !== target[key]) fail('RECORDED_FUNDING');
  }
  // The original block already matches the selected requirement. Compare
  // that same requirement and sender to each observed activation.
  if (data(grant, 'transactionId') !== target.transactionId || data(a, 'holderId') !== payment.holderId
      || data(data(data(observed, 'local'), 'funding'), 'network') !== target.network
      || accepted.extra.zenonChain.chainIdentifier !== data(data(a, 'chainProfile'), 'chainIdentifier')
      || accepted.payTo !== target.payee || accepted.asset !== target.asset || accepted.amount !== target.amount
      || 'sha256:' + payment.intentDigest !== target.paymentIntentDigest) fail('RECORDED_FUNDING');
  return first ?? { grant, offer, resourceUrl, target };
}

// A partial selection can omit both successes and outstanding reservations.
// Both lower bounds become exact once every provider row is accounted for.
function recordedChargeCheck(manifest) {
  const maxRequests = data(data(manifest, 'backendLimits'), 'maxRequests');
  if (!Number.isSafeInteger(maxRequests) || maxRequests < 1 || maxRequests > 1024) fail('INPUT');
  const executions = new Set();
  let balance = null, matched = 0, charged = 0, reserved = 0;
  return (snapshot, observed, result) => {
    const grant = data(snapshot, 'grant'), policy = data(data(snapshot, 'offer'), 'costPolicyId');
    const total = data(grant, 'totalUnits'), consumed = data(grant, 'consumedUnits');
    const held = data(grant, 'heldUnits'), available = data(grant, 'availableUnits');
    if (![total, consumed, held, available].every(n => Number.isSafeInteger(n) && n >= 0)
        || consumed > total || held > total - consumed || total - consumed - held !== available) fail('RECORDED_FUNDING');
    const count = data(snapshot, 'grantRequestCount');
    if (!Number.isSafeInteger(count) || count < 0 || Object.is(count, -0) || count > maxRequests) fail('RECORDED_FUNDING');
    if (balance === null) balance = { policy, total, consumed, held, available, count };
    else if (count !== balance.count || policy !== balance.policy || total !== balance.total || consumed !== balance.consumed
        || held !== balance.held || available !== balance.available) fail('RECORDED_FUNDING');

    const backend = data(observed, 'backend'), request = data(backend, 'originalRequest');
    // The profile and projection already bind distinct keys to this grant.
    // Misses contribute no row. Released requests count even at zero debit.
    if (request !== null) {
      matched++;
      if (matched > count) fail('RECORDED_FUNDING');
      checkRequest(backend, request, result);
    }
    if (matched === count && (charged !== consumed || reserved !== held)) fail('RECORDED_FUNDING');
  };
  function checkRequest(backend, request, result) {
    const { total, consumed, held, policy } = balance;
    const cost = data(request, 'costUnits'), state = data(request, 'state');
    if (!Number.isSafeInteger(cost) || cost <= 0 || cost > total) fail('RECORDED_FUNDING');
    if (state === REQUEST_STATE.SUCCEEDED) {
      // A legacy or unsupported response can still have a committed charge.
      if (cost > consumed - charged) fail('RECORDED_FUNDING');
      charged += cost;
    } else if (state === REQUEST_STATE.RESERVED || state === REQUEST_STATE.EXECUTING
        || state === REQUEST_STATE.OUTCOME_UNKNOWN) {
      if (cost > held - reserved) fail('RECORDED_FUNDING');
      reserved += cost;
    } else if (state !== REQUEST_STATE.FAILED_RELEASED) fail('RECORDED_FUNDING');

    const execution = data(backend, 'execution');
    const id = execution === null ? null : data(execution, 'executionId');
    if (execution !== null) {
      if (typeof id !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(id) || executions.has(id)) fail('RECORDED_FUNDING');
      executions.add(id);
    }
    if (policy === ISSUED_RECEIPT_COST_POLICY) {
      const original = {};
      for (const key of ['modelVersion', 'method', 'routeId', 'canonicalBodyDigest', 'selectedContentType']) {
        original[key] = data(request, key);
      }
      if (cost !== 1 || !matchesIssuedReceiptRequest(original)
          || (result.resultAvailable && result.cachedResult.resultCode !== issuedExecutionReceiptCode(id))) fail('RECORDED_FUNDING');
    }
  }
}

/** Single synchronous historical query over stopped stores. The V6 handle
 * checks its opening witness on every transaction. The backend reader checks
 * the original proof before lookup. Neither handle owns the other one. */
export function runServiceCreditQuarantinedResultInspection(profile, ports, requireOpening) {
  if (arguments.length !== 3 || ACTIVE.size + HELD.size >= 16) fail('INPUT');
  const p = fields(ports, ['openPayer', 'readCheckpoint', 'readCustody', 'closePayer',
    'openBackend', 'readExactOriginal', 'readFunding', 'closeBackend']);
  for (const fn of [...Object.values(p), requireOpening]) {
    if (typeof fn !== 'function' || types.isProxy(fn) || !Object.isFrozen(fn)) fail('INPUT');
  }
  const item = consumeApiCreditQuarantinedResultProfile(profile);
  const { manifest, original, authorizationHeader, selectionDigest } = item;
  const payment = captureRecordedPayment(item);
  const frame = { payer: null, backend: null, held: new Set(), receipts: [] };
  function retain(owner, value) {
    frame.held.add(owner);
    frame.receipts.push(value);
  }
  function guard() {
    requireServiceCreditRecoveryOpeningReceipt(requireOpening(), 'HELD_QUERY', value => retain('guard', value));
  }
  function read(owner, fn, ...args) {
    guard();
    const value = fn(...args);
    if (value === null || value === undefined) fail('HELD_QUERY');
    // The store can be a class instance. Reject even inherited thenables
    // without reading a getter or walking an untrusted prototype chain.
    const proto = typeof value === 'object' && !types.isProxy(value) ? Object.getPrototypeOf(value) : null;
    if (typeof value !== 'object' || types.isProxy(value) || types.isPromise(value)
        || DESC(value, 'then') || DESC(Object.prototype, 'then')
        || (proto && proto !== Object.prototype && (types.isProxy(proto) || DESC(proto, 'then')
          || Object.getPrototypeOf(proto) !== Object.prototype))) {
      requireServiceCreditRecoveryOpeningReceipt(value, 'HELD_QUERY', receipt => retain(owner, receipt));
    }
    return value;
  }
  function localSnapshot() {
    const checkpoint = read('payer', p.readCheckpoint, frame.payer, manifest.expectedCheckpointPins);
    if (encodeOriginalPaymentCheckpoint(checkpoint) !== item.serializedCheckpoint) fail('CHECKPOINT');
    return heldOriginal(read('payer', p.readCustody, frame.payer, manifest.requestKey), item, payment);
  }
  function acquire(name, open, seen) {
    const store = read(name, open, manifest);
    if (PAYERS.has(store) || BACKENDS.has(store)) fail('HELD_OPEN');
    seen.add(store);
    frame[name] = store;
  }
  // A pending read can still be borrowing its own handle. The other
  // independent handle is safe to retire unless a guard itself is opaque.
  function close(name, stop) {
    if (frame[name] === null || frame.held.has(name) || frame.held.has('guard')) return;
    try { requireServiceCreditRecoveryOpeningReceipt(stop(frame[name]), 'HELD_CLOSE', value => retain(name, value)); }
    catch { frame.held.add(name); }
  }
  let result;
  ACTIVE.add(frame);
  try {
    acquire('payer', p.openPayer, PAYERS);
    const local = localSnapshot();
    acquire('backend', p.openBackend, BACKENDS);
    const envelope = F({ method: 'POST', url: '/service-credit/v1/execute', rawHeaders: F(['Authorization', authorizationHeader]) });
    const backend = read('backend', p.readExactOriginal, frame.backend, envelope, F(JSON.parse(original.originalRequestJson)));
    if (data(backend, 'status') !== 'CACHED_SUCCESS') fail('HELD_RESULT');
    const observed = F({ status: 'CLIENT_RECONCILIATION_REQUIRED', local, backend, authority: 'NONE',
      mayStartPayment: false, maySignPayment: false, mayDispatchService: false,
      deliveryConfirmed: false, serviceDelivery: 'NOT_ESTABLISHED' });
    const cached = captureApiCreditRecordedResultInspection(observed, manifest);
    const snapshot = read('backend', p.readFunding, frame.backend, original.grantId, payment.paymentHash);
    requireRecordedFunding(snapshot, observed, manifest, payment);
    recordedChargeCheck(manifest)(snapshot, observed, cached);
    const after = localSnapshot();
    if (local.funding.revision !== after.funding.revision || local.funding.ambiguityLatched !== after.funding.ambiguityLatched) {
      fail('HELD_ORIGINAL');
    }
    result = captureApiCreditQuarantinedResultOutput(F({ ...cached, recordedResultInspectionVersion: 2,
      selectionDigest, custodyStatus: 'CUSTODY_OUTCOME_UNKNOWN', quarantineScope: 'GRANT',
      fundingRevision: local.funding.revision, ambiguityLatched: local.funding.ambiguityLatched, spendingReservation: 'UNCHANGED' }));
  } catch { fail('HELD_QUERY'); }
  finally {
    close('backend', p.closeBackend);
    close('payer', p.closePayer);
    try { if (result && !frame.held.size) guard(); }
    finally {
      ACTIVE.delete(frame);
      if (frame.held.size) HELD.add(frame);
    }
  }
  if (frame.held.size) fail('HELD_CLOSE');
  return result;
}

/** Fixed native ports own the real existing stores. DATA controls declare
 * them. An unreturned/unknown payer may already hold a borrowed backend reader:
 * only a returned payer's void stop AND fresh RELEASED view permit backend stop.
 * No retry, competing raw close, snapshot-based repair or external dispatch. */
export async function runServiceCreditRecoveryInspectionOwner(configuration) {
  if (arguments.length !== 1) fail('INPUT'); return runInspection(configuration, false);
}
export async function runServiceCreditRecordedResultInspectionOwner(configuration) {
  if (arguments.length !== 1) fail('INPUT'); return runInspection(configuration, true);
}

// Take a bounded copy before entering any port. Only the request key and
// its existing proof may differ across canonical V1 inspection profiles.
function captureHistory(profiles) {
  if (types.isProxy(profiles) || !Array.isArray(profiles) || profiles.length < 1 || profiles.length > 100
      || KEYS(profiles).length !== profiles.length + 1) fail('INPUT');
  const items = [], ids = new Set();
  let scope;
  for (let index = 0; index < profiles.length; index++) {
    const entry = DESC(profiles, String(index));
    if (!entry?.enumerable || !OWN(entry, 'value')) fail('INPUT');
    const profile = decodeApiCreditRecoveryInspectionProfile(entry.value);
    try {
      const item = consumeApiCreditRecoveryInspectionProfile(profile);
      // The decoder requires canonical JSON. Include the complete selection
      // (even fields not exposed by the manifest) and both store policies.
      const { selection, payerOptions, backendOptions } = JSON.parse(entry.value);
      const current = JSON.stringify([selection, payerOptions, backendOptions]);
      const { requestId } = item.manifest.requestKey;
      if (index === 0) scope = current;
      if (current !== scope || ids.has(requestId)) fail('INPUT');
      ids.add(requestId);
      items.push(item);
    } finally { releaseApiCreditRecoveryInspectionProfile(profile); }
  }
  return items;
}

// Capture every selection before a module load or guard can yield control.
// The returned operation neither exposes the profiles nor allows a retry.
export function prepareServiceCreditRecordedHistoryInspection(profiles) {
  if (arguments.length !== 1) fail('INPUT');
  let items;
  try {
    items = Array.isArray(profiles) ? captureHistory(profiles) : consumeApiCreditRecordedHistoryProfile(profiles);
  } catch { fail('INPUT'); }
  return F(function inspect(ports, requireOpening) {
    if (arguments.length !== 2 || items === null) fail('INPUT');
    const history = items;
    items = null;
    return runInspection({ ...history[0], ports, requireOpening }, true, history);
  });
}

/** Read up to 100 selected originals in order through one owned pair.
 * Each result still requires its own exact query and funding checks.
 * Only a confirmed close releases the complete list. */
export async function runServiceCreditRecordedHistoryInspectionOwner(configuration) {
  if (arguments.length !== 1) fail('INPUT');
  const { profiles, ports, requireOpening } = fields(configuration, ['profiles', 'ports', 'requireOpening']);
  return prepareServiceCreditRecordedHistoryInspection(profiles)(ports, requireOpening);
}

async function runInspection(configuration, recorded, history = null) {
  if (ACTIVE.size + HELD.size >= 16) fail('INPUT');
  const c = fields(configuration, ['manifest', 'authorizationHeader', 'serializedCheckpoint', 'ports', 'requireOpening']);
  const p = fields(c.ports, ['openBackend', 'openPayer', 'closeBackend', ...(recorded ? ['readFunding'] : [])]);
  for (const fn of [...Object.values(p), c.requireOpening]) if (typeof fn !== 'function' || types.isProxy(fn) || !Object.isFrozen(fn)) fail('INPUT');
  if (typeof c.authorizationHeader !== 'string' || !c.authorizationHeader.startsWith('ServiceCredit ') || c.authorizationHeader.length > 1024
      || /[\r\n\0]/.test(c.authorizationHeader) || c.serializedCheckpoint !== null && typeof c.serializedCheckpoint !== 'string') fail('INPUT');
  if (recorded && (typeof c.serializedCheckpoint !== 'string' || c.serializedCheckpoint.length === 0 || c.serializedCheckpoint.length > 32768)) fail('INPUT');
  // One original covers the entire selection, including an all-miss
  // history. Do not open either store before checking that original.
  const payment = recorded ? captureRecordedPayment(c) : null;
  const checkCharge = recorded ? recordedChargeCheck(c.manifest) : null;
  const frame = { backend: null, backendEntered: false, backendKnown: false, payer: null, payerKnown: false, payerEntered: false,
    payerStopEntered: false, payerStop: null, backendStopEntered: false, backendStopReturned: false,
    openingUnknown: false, openingReceipt: null, stage: 'INPUT' };
  ACTIVE.add(frame); let result = null, bad = false, reason = 'INPUT';
  function retainOpeningReceipt(receipt) {
    // A returned receipt can still borrow the profile or an acquired owner.
    // Retain it without starting another read or competing with its cleanup.
    frame.openingReceipt = receipt;
    frame.openingUnknown = true;
  }
  function requireOpening() {
    requireServiceCreditRecoveryOpeningReceipt(c.requireOpening(), frame.stage, retainOpeningReceipt);
  }
  let historyRevision = null, funding = null;
  function checkHistoryRevision(backend) {
    if (backend === null) return; // No retained original, no provider read.
    // Both statuses retire the connection. The final item has no next
    // read on which the connection could otherwise report that failure.
    const status = data(backend, 'status');
    if (status === 'UNAVAILABLE' || status === 'CLOSED') fail('RECORDED_RESULT');
    const revision = data(backend, 'revision');
    // Admission refusals may precede a snapshot. They cannot establish
    // the revision for later rows or erase an earlier observation.
    if (revision === null) return;
    if (!Number.isSafeInteger(revision) || revision < 0
        || (historyRevision !== null && historyRevision !== revision)) fail('RECORDED_RESULT');
    historyRevision = revision;
  }
  function inspectOriginal(item) {
    // The fixed recovery reader can bind both byte witnesses inside its
    // guarded query. Older readers retain the independent outer checks.
    const useExactQuery = recorded || (item.serializedCheckpoint !== null
      && hasServiceCreditExactOriginalBackendRecoveryReader(frame.payer));
    const checkCheckpoint = () => {
      if (item.serializedCheckpoint === null) return;
      const current = Reflect.apply(method(frame.payer, 'readOriginalPaymentCheckpoint'), frame.payer, [item.manifest.expectedCheckpointPins]);
      if (encodeOriginalPaymentCheckpoint(current) !== item.serializedCheckpoint) fail('CHECKPOINT');
    };
    requireOpening(); if (!useExactQuery) checkCheckpoint(); frame.stage = 'ORIGINAL_READ';
    const observed = useExactQuery
      ? readServiceCreditExactOriginalBackendRecoveryState(frame.payer, item.manifest.requestKey, item.authorizationHeader, item.manifest.expectedCheckpointPins, item.serializedCheckpoint)
      : Reflect.apply(method(frame.payer, 'readOriginalBackendRecoveryState'), frame.payer,
        [item.manifest.requestKey, item.authorizationHeader, item.manifest.expectedCheckpointPins]);
    requireOpening(); if (!useExactQuery) checkCheckpoint(); frame.stage = recorded ? 'RECORDED_RESULT' : 'REDACTED_RESULT';
    const result = recorded ? captureApiCreditRecordedResultInspection(observed, item.manifest) : captureServiceCreditRecoveryInspectionResult(observed);
    const backend = recorded ? data(observed, 'backend') : null;
    if (history !== null) checkHistoryRevision(backend);
    // Projection has verified which statuses require a ledger revision.
    // Only a missing local original or a pre-lookup refusal skips funding.
    if (backend !== null && data(backend, 'revision') !== null) {
      frame.stage = 'RECORDED_FUNDING';
      requireRecordedDispatch(data(observed, 'local'), item.manifest, payment);
      requireOpening();
      const snapshot = p.readFunding(frame.backend, result.grantId, payment.paymentHash);
      // A null lookup is a completed miss. An asynchronous or opaque
      // receipt can still borrow the store, even after the caller times out.
      if (snapshot !== null && (typeof snapshot !== 'object' || types.isProxy(snapshot) || types.isPromise(snapshot)
          || Object.getPrototypeOf(snapshot) !== Object.prototype || DESC(snapshot, 'then') || DESC(Object.prototype, 'then'))) {
        retainOpeningReceipt(snapshot);
        try { observe(snapshot, () => {}, () => {}); } catch {}
        fail(frame.stage);
      }
      funding = requireRecordedFunding(snapshot, observed, item.manifest, payment, funding);
      checkCharge(snapshot, observed, result);
      requireOpening();
    }
    return result;
  }
  try {
    requireOpening(); frame.stage = 'BACKEND_OPEN'; frame.backendEntered = true;
    frame.backend = p.openBackend(c.manifest);
    if (frame.backend === null || typeof frame.backend !== 'object' || types.isProxy(frame.backend) || types.isPromise(frame.backend) || BACKENDS.has(frame.backend)) fail(frame.stage);
    BACKENDS.add(frame.backend); frame.backendKnown = true;
    const ready = signal();
    requireOpening(); frame.stage = 'PAYER_OPEN'; frame.payerEntered = true;
    observe(p.openPayer(c.manifest, frame.backend), owner => { frame.payer = owner; ready.resolve(undefined); }, ready.reject); await ready.promise;
    if (frame.payer === null || typeof frame.payer !== 'object' || types.isProxy(frame.payer) || PAYERS.has(frame.payer)) fail(frame.stage);
    method(frame.payer, 'close'); method(frame.payer, 'snapshot'); method(frame.payer, 'readOriginalBackendRecoveryState');
    PAYERS.add(frame.payer); frame.payerKnown = true; requireOpening();
    if (history === null) result = inspectOriginal(c);
    else {
      const results = [];
      // A window containing read 65 or later must exclude the first N - 64
      // reads. Only 64 then remain, even if every original costs a start.
      // Measure from completion so an earlier admission cannot fall later.
      const prefix = history.length - MAX_REQUEST_STARTS_PER_WINDOW;
      let prefixEnd;
      for (let i = 0; i < history.length; i++) {
        if (i === MAX_REQUEST_STARTS_PER_WINDOW) {
          frame.stage = 'ADMISSION_WINDOW';
          requireOpening();
          const elapsed = milliseconds() - prefixEnd;
          if (!Number.isFinite(elapsed) || elapsed < 0) fail(frame.stage);
          // Always yield for pending stops, even when reads covered the window.
          const delay = Math.max(1, REQUEST_START_WINDOW_MS + 1 - Math.floor(elapsed));
          await new NATIVE_PROMISE(resolve => setTimeout(resolve, delay));
          requireOpening();
          let span = milliseconds() - prefixEnd;
          const correction = serviceWindowCorrectionMs(elapsed, span);
          if (correction) {
            // Keep the same prefix, open handles and absolute deadline.
            // No query has started since the first timer was armed.
            await new NATIVE_PROMISE(resolve => setTimeout(resolve, correction));
            requireOpening();
            span = milliseconds() - prefixEnd;
          }
          if (!Number.isFinite(span) || span < elapsed || span < REQUEST_START_WINDOW_MS) fail(frame.stage);
        }
        results.push(inspectOriginal(history[i]));
        if (i + 1 === prefix) prefixEnd = milliseconds();
      }
      result = F(results);
    }
  } catch { bad = true; reason = frame.stage; }
  finally {
    let payerClean = !frame.payerEntered && !frame.openingUnknown;
    if (frame.payerKnown && !frame.openingUnknown) {
      frame.payerStopEntered = true;
      try {
        frame.payerStop = Reflect.apply(method(frame.payer, 'close'), frame.payer, []);
        const stopped = signal(); observe(frame.payerStop, value => { if (value === undefined) stopped.resolve(undefined); else stopped.reject(Error('nonvoid stop')); }, stopped.reject);
        await stopped.promise; payerClean = closedPayer(frame.payer);
      } catch { payerClean = false; }
      if (!payerClean) { bad = true; reason = 'PAYER_CLOSE'; }
    }
    if (frame.backendKnown && payerClean) {
      frame.backendStopEntered = true;
      try { const value = p.closeBackend(frame.backend); if (value !== undefined) { try { observe(value, () => {}, () => {}); } catch {} fail('BACKEND_CLOSE'); }
        frame.backendStopReturned = true;
      } catch { bad = true; reason = 'BACKEND_CLOSE'; }
    } else if (frame.backendKnown && !frame.openingUnknown) { bad = true; reason = 'PAYER_CLOSE'; }
    if (!bad && result !== null && frame.backendStopReturned) {
      frame.stage = 'AFTER_CLOSE';
      try { requireOpening(); } catch { bad = true; reason = frame.stage; }
    }
    ACTIVE.delete(frame);
    if (frame.openingUnknown || (frame.backendEntered && !frame.backendStopReturned)) HELD.add(frame);
  }
  if (bad || result === null || !frame.backendStopReturned) fail(reason);
  return result;
}
