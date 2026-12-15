import { Buffer } from 'node:buffer';
import { types } from 'node:util';
import { canonicalJson } from './canonical.js';
import { encodeOriginalPaymentCheckpoint } from './service-credit-pilot-original-payment-checkpoint.js';

const F = Object.freeze, D = Object.getOwnPropertyDescriptor, OWN = Object.hasOwn, USED = new WeakSet(), HELD = new Set();
const HELD_SNAPSHOT_RECEIPTS = new Set();
const NP = Promise, PP = NP.prototype, THEN = PP.then;
const APPLY = Reflect.apply, PROTOTYPE = Object.getPrototypeOf, KEYS = Reflect.ownKeys;
const NAMES = Object.getOwnPropertyNames;
const OBJECT_PROTOTYPE = Object.prototype, IS_PROXY = types.isProxy, IS_PROMISE = types.isPromise;
const THEN_DESCRIPTOR = D(PP, 'then'), CONSTRUCTOR_DESCRIPTOR = D(PP, 'constructor'), SPECIES_DESCRIPTOR = D(NP, Symbol.species);
const STATUSES = F(['PREPARED', 'ATTEMPT_FENCED', 'OUTCOME_UNKNOWN', 'BOUND', 'PAYMENT_REJECTED', 'PAYMENT_CONFLICT']);
const PROFILE = F(['databasePath', 'allowedRoot', 'custodyPolicy', 'fundingResourceUrl', 'serializedCheckpoint',
  'expectedPins', 'paymentHash', 'challengeHeader', 'paymentHeader']);
const SNAPSHOT = F(['status', 'revision', 'ambiguityLatched', 'challengeHeader', 'paymentHeader',
  'serializedCheckpoint', 'serviceRecordsAbsent']);
const RESULT = ['apiCreditFundingInspectionVersion', 'fundingResourceUrl', 'paymentHash', 'recordPresent', 'localStatus', 'revision',
  'ambiguityLatched', 'originalCheckpointMatched', 'serializedCheckpoint', 'historicalObservation', 'reconciliationRequired',
  'mayStartPayment', 'maySignPayment', 'maySubmitFunding', 'mayDispatchService', 'mayActivateGrant', 'fundingAcknowledgement',
  'providerFundingStatus', 'grantActivation', 'serviceDelivery', 'spendingReservation', 'storeCloseObserved', 'nativeResourceRelease', 'authority'];
function fail() { throw new TypeError('API_CREDIT_FUNDING_INSPECTION_UNKNOWN'); }
function fields(value, names) {
  if (value === null || typeof value !== 'object' || types.isProxy(value) || Object.getPrototypeOf(value) !== Object.prototype
      || !Object.isFrozen(value) || Reflect.ownKeys(value).length !== names.length) fail();
  const out = {}; for (const name of names) { const d = D(value, name); if (!d?.enumerable || !OWN(d, 'value')) fail(); out[name] = d.value; } return out;
}
function data(value, name) {
  if (value === null || typeof value !== 'object' || types.isProxy(value) || !Object.isFrozen(value) || Object.getPrototypeOf(value) !== Object.prototype) fail();
  const d = D(value, name); if (!d?.enumerable || !OWN(d, 'value')) fail(); return d.value;
}
function fundingState(c, profile) {
  if (!Number.isSafeInteger(c.revision) || c.revision < 1 || !STATUSES.includes(c.status) || typeof c.ambiguityLatched !== 'boolean'
      || c.status === 'OUTCOME_UNKNOWN' && !c.ambiguityLatched || ['PREPARED', 'PAYMENT_REJECTED', 'PAYMENT_CONFLICT'].includes(c.status) && c.ambiguityLatched
      || c.challengeHeader !== profile.challengeHeader || c.paymentHeader !== profile.paymentHeader) fail();
  return F({ revision: c.revision, status: c.status, ambiguityLatched: c.ambiguityLatched });
}
function state(raw, profile) {
  if (raw === null) return null;
  const c = fields(raw, ['revision', 'status', 'ambiguityLatched', 'resourceUrl', 'challengeHeader', 'paymentHeader', 'paymentRequired', 'paymentPayload', 'requirement']);
  if (c.resourceUrl !== profile.fundingResourceUrl) fail();
  return fundingState(c, profile);
}
function view(raw, closed, allowQuarantine = false) {
  const quarantined = data(raw, 'quarantined');
  return data(raw, 'payerFundingInspectionLifecycleVersion') === 1 && data(raw, 'active') === false
    && (quarantined === false || (allowQuarantine && quarantined === true))
    && data(raw, 'closed') === closed && data(raw, 'databaseOpen') === !closed;
}
function checkpoint(raw) {
  const c = fields(raw, ['version', 'authorization', 'binding', 'originalBytes', 'digests']);
  const binding = fields(c.binding, ['requestId', 'paymentHash', 'origin', 'contextId']);
  const originalBytes = fields(c.originalBytes, ['requestBody', 'paymentPayload', 'paymentRequirements', 'context']);
  const digests = fields(c.digests, ['requestBody', 'paymentPayload', 'paymentRequirements', 'context']);
  for (const value of [...Object.values(binding), ...Object.values(originalBytes), ...Object.values(digests)]) if (typeof value !== 'string') fail();
  return encodeOriginalPaymentCheckpoint(F({ version: c.version, authorization: c.authorization, binding: F(binding), originalBytes: F(originalBytes), digests: F(digests) }));
}
function sameDescriptor(actual, expected) {
  if (actual === undefined || expected === undefined) return false;
  const actualKeys = KEYS(actual), expectedKeys = KEYS(expected);
  if (actualKeys.length !== expectedKeys.length) return false;
  for (let i = 0; i < expectedKeys.length; i++) {
    const key = expectedKeys[i];
    if (!OWN(actual, key) || actual[key] !== expected[key]) return false;
  }
  return true;
}
function discard(value) {
  // Retain an unsupported receipt without looking up then, constructor,
  // mutable array methods or an altered promise species getter.
  try {
    if (IS_PROXY(value) || !IS_PROMISE(value) || PROTOTYPE(value) !== PP
        || D(OBJECT_PROTOTYPE, 'then') !== undefined || D(OBJECT_PROTOTYPE, 'toJSON') !== undefined
        || !sameDescriptor(D(PP, 'then'), THEN_DESCRIPTOR)
        || !sameDescriptor(D(PP, 'constructor'), CONSTRUCTOR_DESCRIPTOR)
        || !sameDescriptor(D(NP, Symbol.species), SPECIES_DESCRIPTOR)) return;
    // Node tracing adds symbol slots. Only inspect named overrides on the Promise.
    const keys = NAMES(value);
    for (let i = 0; i < keys.length; i++) if (keys[i] !== 'constructor') return;
    const ctor = D(value, 'constructor');
    if (ctor && (!OWN(ctor, 'value') || ctor.value !== NP)) return;
    const bridge = APPLY(THEN, value, [() => {}, () => {}]);
    APPLY(THEN, bridge, [() => {}, () => {}]);
  } catch {}
}

function inspectionResult(profile, observed) {
  const recordPresent = observed !== null;
  return F({ apiCreditFundingInspectionVersion: 1, fundingResourceUrl: profile.fundingResourceUrl, paymentHash: profile.paymentHash,
    recordPresent, localStatus: observed?.status ?? 'ABSENT', revision: observed?.revision ?? null,
    ambiguityLatched: observed?.ambiguityLatched ?? false, originalCheckpointMatched: recordPresent,
    serializedCheckpoint: recordPresent ? profile.serializedCheckpoint : null,
    historicalObservation: true, reconciliationRequired: true, mayStartPayment: false, maySignPayment: false, maySubmitFunding: false,
    mayDispatchService: false, mayActivateGrant: false, fundingAcknowledgement: 'NOT_ESTABLISHED', providerFundingStatus: 'NOT_QUERIED',
    grantActivation: 'NOT_ESTABLISHED', serviceDelivery: 'NOT_ESTABLISHED', spendingReservation: 'UNCHANGED', storeCloseObserved: true,
    nativeResourceRelease: 'NOT_ESTABLISHED', authority: 'NONE' });
}

const QUARANTINE = F({
  apiCreditFundingInspectionVersion: 2, localStatus: 'BOUND', originalCheckpointMatched: true, originalRequestMatched: true,
  custodyStatus: 'CUSTODY_OUTCOME_UNKNOWN', quarantineScope: 'GRANT', dispatchIntentPresent: true, localResponsePresent: false,
  historicalObservation: true, reconciliationRequired: true, storeCloseObserved: true, nativeResourceRelease: 'NOT_ESTABLISHED',
  mayStartPayment: false, maySignPayment: false, maySubmitFunding: false, mayDispatchService: false, mayActivateGrant: false,
  fundingAcknowledgement: 'NOT_ESTABLISHED', providerFundingStatus: 'NOT_QUERIED', providerServiceStatus: 'NOT_QUERIED',
  grantActivation: 'NOT_ESTABLISHED', serviceDelivery: 'NOT_ESTABLISHED', spendingReservation: 'UNCHANGED', authority: 'NONE',
});

export function captureApiCreditQuarantinedRequestOutput(input) {
  if (arguments.length !== 1) fail();
  return captureQuarantine(input, false);
}

const HISTORY_FIELDS = F(['heldRequestCount', 'heldHistoryDigest']);
const BATCH_QUARANTINE = F({ ...QUARANTINE, apiCreditFundingInspectionVersion: 3 });

export function captureApiCreditQuarantinedHistoryOutput(input) {
  if (arguments.length !== 1) fail();
  return captureQuarantine(input, true);
}

function captureQuarantine(input, batch) {
  const fixed = batch ? BATCH_QUARANTINE : QUARANTINE;
  const c = fields(input, [...Object.keys(fixed), 'selectionDigest', 'revision', 'ambiguityLatched',
    ...(batch ? HISTORY_FIELDS : [])]);
  for (const [key, value] of Object.entries(fixed)) if (c[key] !== value) fail();
  if (batch && (!Number.isSafeInteger(c.heldRequestCount) || c.heldRequestCount < 1 || c.heldRequestCount > 100
      || typeof c.heldHistoryDigest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(c.heldHistoryDigest))) fail();
  if (typeof c.selectionDigest !== 'string' || !/^[0-9a-f]{64}$/.test(c.selectionDigest)
      || !Number.isSafeInteger(c.revision) || c.revision < 1 || typeof c.ambiguityLatched !== 'boolean') fail();
  return F(c);
}

export function runApiCreditQuarantinedRequestInspection(configuration) {
  if (arguments.length !== 1) fail();
  return inspectSnapshot(configuration, true);
}

/** The fixed snapshot reader returns only after its read transaction closes.
 * Compare that observation with independent original bytes before output. */
export function runApiCreditFundingSnapshotInspection(configuration) {
  if (arguments.length !== 1) fail();
  return inspectSnapshot(configuration, false);
}

function inspectSnapshot(configuration, held) {
  if (HELD_SNAPSHOT_RECEIPTS.size >= 16) fail();
  const c = fields(configuration, ['profile', 'readSnapshot', 'requireOpening']);
  const batch = held && c.profile != null && !IS_PROXY(c.profile) && OWN(c.profile, 'heldHistoryDigest');
  const extra = batch ? HISTORY_FIELDS : [];
  const profile = fields(c.profile, held ? [...PROFILE, 'original', 'selectionDigest', ...extra] : PROFILE);
  for (const fn of [c.readSnapshot, c.requireOpening]) {
    if (typeof fn !== 'function' || types.isProxy(fn) || !Object.isFrozen(fn)) fail();
  }
  if (USED.has(c.profile)) fail();
  USED.add(c.profile);
  const retain = value => {
    HELD_SNAPSHOT_RECEIPTS.add({ profile: c.profile, value });
    discard(value);
    fail();
  };
  const guard = () => {
    const receipt = c.requireOpening();
    if (receipt !== undefined) retain(receipt);
  };
  guard();
  const raw = c.readSnapshot(c.profile);
  if (IS_PROXY(raw) || IS_PROMISE(raw)) retain(raw);
  const observed = fields(raw, held ? [...SNAPSHOT, 'originalRequestJson', 'custodyChecksum', 'custodyStatus',
    'dispatchIntentPresent', 'localResponsePresent', ...extra] : SNAPSHOT);
  guard();
  if (held) {
    const { status, revision, ambiguityLatched } = fundingState(observed, profile);
    if (status !== 'BOUND' || observed.serviceRecordsAbsent !== false || observed.serializedCheckpoint !== profile.serializedCheckpoint
        || observed.custodyStatus !== QUARANTINE.custodyStatus || observed.dispatchIntentPresent !== true
        || observed.localResponsePresent !== false || observed.originalRequestJson !== data(profile.original, 'originalRequestJson')
        || observed.custodyChecksum !== data(profile.original, 'checksum')) fail();
    if (batch) {
      if (observed.heldRequestCount !== profile.heldRequestCount || observed.heldHistoryDigest !== profile.heldHistoryDigest) fail();
      return captureApiCreditQuarantinedHistoryOutput(F({ ...BATCH_QUARANTINE, selectionDigest: profile.selectionDigest,
        revision, ambiguityLatched, heldRequestCount: observed.heldRequestCount, heldHistoryDigest: observed.heldHistoryDigest }));
    }
    return captureApiCreditQuarantinedRequestOutput(F({ ...QUARANTINE, selectionDigest: profile.selectionDigest, revision, ambiguityLatched }));
  }
  if (typeof observed.serviceRecordsAbsent !== 'boolean') fail();
  if (observed.status === 'ABSENT') {
    if (observed.revision !== null || observed.ambiguityLatched !== false || observed.challengeHeader !== null
        || observed.paymentHeader !== null || observed.serializedCheckpoint !== null || !observed.serviceRecordsAbsent) fail();
    return captureApiCreditFundingInspectionOutput(inspectionResult(profile, null));
  }
  if (observed.serializedCheckpoint !== profile.serializedCheckpoint) fail();
  return captureApiCreditFundingInspectionOutput(inspectionResult(profile, fundingState(observed, profile)));
}

/** Synchronous existing-V6 owner: four bounded reads, same external pins and
 * exact original bytes before/after. No restart normalization, writer, SDK,
 * grant/proof query or transport exists in its fixed native ports. */
export function runApiCreditFundingInspectionOwner(configuration) {
  if (arguments.length !== 1 || HELD.size >= 16) fail();
  const c = fields(configuration, ['profile', 'ports', 'requireOpening']), profile = fields(c.profile, PROFILE);
  const p = fields(c.ports, ['openExisting', 'readState', 'readCheckpoint', 'inspectStore', 'closeStore']);
  for (const fn of [...Object.values(p), c.requireOpening]) if (typeof fn !== 'function' || types.isProxy(fn) || !Object.isFrozen(fn)) fail();
  if (USED.has(c.profile)) fail(); USED.add(c.profile);
  const frame = { profile: c.profile, store: null, openEntered: false, closeEntered: false, closeReturned: false, closed: false, unknown: false, opaqueOpen: null, opaqueClose: null, opaqueRead: null, opaqueGuard: null };
  let result = null, failed = false;
  const guard = () => {
    const receipt = c.requireOpening();
    if (receipt !== undefined) {
      // Opening permission is synchronous and void. An unjoined guard receipt
      // cannot authorize a store/read or a competing close of the same owner.
      frame.opaqueGuard = receipt; frame.unknown = true; discard(receipt); fail();
    }
  };
  function readReceipt(value, allowAbsent = false) {
    if (value === null && allowAbsent) return null;
    if (value !== null && typeof value === 'object' && !IS_PROXY(value) && !IS_PROMISE(value)
        && PROTOTYPE(value) === OBJECT_PROTOTYPE && D(value, 'then') === undefined
        && D(OBJECT_PROTOTYPE, 'then') === undefined) return value;
    frame.opaqueRead = value;
    frame.unknown = true;
    discard(value);
    fail();
  }
  function inspectStore(closed, allowQuarantine = false) {
    try {
      const observed = readReceipt(p.inspectStore(frame.store));
      if (!view(observed, closed, allowQuarantine)) fail();
      return observed;
    } catch (error) {
      frame.unknown = true;
      throw error;
    }
  }
  function read(invoke) {
    guard();
    const value = readReceipt(invoke(), true);
    guard();
    return value;
  }
  try {
    guard(); frame.openEntered = true; frame.opaqueOpen = p.openExisting(c.profile);
    if (frame.opaqueOpen === null || typeof frame.opaqueOpen !== 'object' || types.isProxy(frame.opaqueOpen) || types.isPromise(frame.opaqueOpen)) { discard(frame.opaqueOpen); fail(); }
    frame.store = frame.opaqueOpen;
    guard();
    if (data(inspectStore(false, true), 'quarantined')) fail();
    const firstCheckpoint = read(() => p.readCheckpoint(frame.store, profile.expectedPins));
    const before = state(read(() => p.readState(frame.store)), profile);
    const after = state(read(() => p.readState(frame.store)), profile);
    const lastCheckpoint = read(() => p.readCheckpoint(frame.store, profile.expectedPins));
    if (canonicalJson(before) !== canonicalJson(after)) fail();
    if (before === null ? firstCheckpoint !== null || lastCheckpoint !== null
      : checkpoint(firstCheckpoint) !== profile.serializedCheckpoint || checkpoint(lastCheckpoint) !== profile.serializedCheckpoint) fail();
    result = inspectionResult(profile, before);
    guard();
  } catch { failed = true; }
  finally {
    if (frame.store !== null && !frame.unknown) {
      try {
        // Cleanup can retire a known open, idle quarantined store once.
        // The outer observation window can expire independently of cleanup.
        inspectStore(false, true);
        frame.closeEntered = true; frame.opaqueClose = p.closeStore(frame.store); frame.closeReturned = frame.opaqueClose === undefined;
        if (!frame.closeReturned) { discard(frame.opaqueClose); fail(); }
        inspectStore(true);
        frame.closed = true;
      } catch { frame.unknown = true; }
    } else if (frame.openEntered) frame.unknown = true;
    if (frame.unknown) HELD.add(frame);
  }
  if (failed || !frame.closed || result === null) fail();
  return captureApiCreditFundingInspectionOutput(result);
}
/** Only bounded historical DATA. Even BOUND does not authorize a retry, grant,
 * delivery claim or a change to the separate spending reservation. */
export function captureApiCreditFundingInspectionOutput(input) {
  if (arguments.length !== 1) fail(); const c = fields(input, RESULT);
  if (c.apiCreditFundingInspectionVersion !== 1 || typeof c.fundingResourceUrl !== 'string' || Buffer.byteLength(c.fundingResourceUrl) > 4096
      || typeof c.paymentHash !== 'string' || !/^[0-9a-fA-F]{64}$/.test(c.paymentHash) || typeof c.recordPresent !== 'boolean'
      || typeof c.ambiguityLatched !== 'boolean' || c.originalCheckpointMatched !== c.recordPresent
      || c.recordPresent && (c.localStatus === 'OUTCOME_UNKNOWN' && !c.ambiguityLatched
        || ['PREPARED', 'PAYMENT_REJECTED', 'PAYMENT_CONFLICT'].includes(c.localStatus) && c.ambiguityLatched)
      || (c.recordPresent ? !STATUSES.includes(c.localStatus) || !Number.isSafeInteger(c.revision) || c.revision < 1
        || typeof c.serializedCheckpoint !== 'string' || Buffer.byteLength(c.serializedCheckpoint) > 32768
        : c.localStatus !== 'ABSENT' || c.revision !== null || c.serializedCheckpoint !== null || c.ambiguityLatched)) fail();
  for (const name of ['historicalObservation', 'reconciliationRequired', 'storeCloseObserved']) if (c[name] !== true) fail();
  for (const name of ['mayStartPayment', 'maySignPayment', 'maySubmitFunding', 'mayDispatchService', 'mayActivateGrant']) if (c[name] !== false) fail();
  for (const name of ['fundingAcknowledgement', 'grantActivation', 'serviceDelivery', 'nativeResourceRelease']) if (c[name] !== 'NOT_ESTABLISHED') fail();
  if (c.providerFundingStatus !== 'NOT_QUERIED' || c.spendingReservation !== 'UNCHANGED' || c.authority !== 'NONE') fail();
  const out = F(c); if (Buffer.byteLength(canonicalJson(out)) + 1 > 65536) fail(); return out;
}
