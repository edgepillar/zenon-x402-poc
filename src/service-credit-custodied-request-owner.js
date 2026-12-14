import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { types as utilTypes } from 'node:util';
import {
  snapshotOriginalServiceRequestCustodyPolicy,
  snapshotOriginalServiceRequestCustodyKey,
  captureOriginalServiceRequestCustody,
  parseOriginalServiceRequestCustody,
  serializeOriginalServiceRequestCustody,
  captureOriginalServiceDispatchIntent,
  parseOriginalServiceDispatchIntent,
  serializeOriginalServiceDispatchIntent,
} from './service-credit-original-request-custody-contract.js';

const FREEZE = Object.freeze;
const OWN_KEYS = Reflect.ownKeys;
const DESCRIPTOR = Object.getOwnPropertyDescriptor;
const PROTOTYPE = Object.getPrototypeOf;
const HAS_OWN = Object.hasOwn;
const DEFINE = Object.defineProperty;
const IS = Object.is;
const APPLY = Reflect.apply;
const IS_PROXY = utilTypes.isProxy;
const IS_PROMISE = utilTypes.isPromise;
const IS_SAFE = Number.isSafeInteger;
const BYTE_LENGTH = Buffer.byteLength;
const REGEXP_TEST = RegExp.prototype.test;
const OBJECT_PROTOTYPE = Object.prototype;
const ARRAY_PROTOTYPE = Array.prototype;
const ARRAY_IS_ARRAY = Array.isArray;
const IS_FROZEN = Object.isFrozen;
const STRING = String;
const CREATE = Object.create;
const STRINGIFY = JSON.stringify;
const JSON_PARSE = JSON.parse;
const CREATE_HASH = createHash;
const TYPE_ERROR = TypeError;
const NativePromise = Promise;
const PROMISE_PROTOTYPE = NativePromise.prototype;
const THEN = PROMISE_PROTOTYPE.then;
const SPECIES = Symbol.species;
const NATIVE_SPECIES = DESCRIPTOR(NativePromise, SPECIES);
const ERROR_CODES = new WeakMap();
const WEAK_GET = WeakMap.prototype.get;
const WEAK_SET = WeakMap.prototype.set;
const NativeMap = Map;
const MAP_GET = NativeMap.prototype.get;
const MAP_SET = NativeMap.prototype.set;
const MAP_SIZE = DESCRIPTOR(NativeMap.prototype, 'size').get;
const POLICY = snapshotOriginalServiceRequestCustodyPolicy;
const KEY = snapshotOriginalServiceRequestCustodyKey;
const CAPTURE = captureOriginalServiceRequestCustody;
const PARSE = parseOriginalServiceRequestCustody;
const SERIALIZE = serializeOriginalServiceRequestCustody;
const CAPTURE_INTENT = captureOriginalServiceDispatchIntent;
const PARSE_INTENT = parseOriginalServiceDispatchIntent;
const SERIALIZE_INTENT = serializeOriginalServiceDispatchIntent;
const PREFIX = 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_';
const HASH = /^[0-9a-f]{64}$/;
const QUARANTINE_DIGEST = /^sha256:[0-9a-f]{64}$/;
const QUARANTINE_FIELDS = FREEZE([
  'custodyQuarantineVersion', 'scope', 'grantId', 'fundingResourceUrl',
  'paymentHash', 'network', 'challengeDigest', 'paymentDigest', 'custodyPolicy',
  'status', 'authority', 'mayStartPayment', 'maySignPayment',
  'mayDispatchService', 'checksum',
]);
const RESPONSE_FIELDS = FREEZE([
  'responseObservationVersion', 'scope', 'grantId', 'requestId',
  'fundingResourceUrl', 'paymentHash', 'network', 'fundingRevision',
  'challengeDigest', 'paymentDigest', 'custodyPolicy', 'originalDigest',
  'dispatchIntentDigest', 'responseJson', 'resultCode', 'status', 'authority',
  'mayStartPayment', 'maySignPayment', 'mayDispatchService', 'deliveryConfirmed',
  'serviceDelivery', 'checksum',
]);
const RESPONSE_METHODS = FREEZE([
  'recordOriginalResponseObservation', 'getOriginalResponseObservation',
  'listUnobservedOriginalDispatchKeys',
]);
const SNAPSHOT_FIELDS = FREEZE([
  'grantId', 'requestId', 'funding', 'original', 'dispatchIntent', 'responseObservation', 'quarantine',
]);
const SUBMISSION_FIELDS = FREEZE([...SNAPSHOT_FIELDS, 'atCapacity', 'otherDispatchPending']);
const SNAPSHOT_FUNDING_FIELDS = FREEZE([
  'revision', 'status', 'ambiguityLatched', 'fundingResourceUrl', 'paymentHash', 'network',
]);
const CONFIG_FIELDS = FREEZE([
  'store', 'fundingResourceUrl', 'custodyPolicy', 'selectedGrantId',
]);
const INPUT_FIELDS = FREEZE([
  'grantId', 'requestId', 'originalRequestJson', 'originalBodyBase64',
  'serviceResourceUrl',
]);
const STORE_METHODS = FREEZE(['load', 'getOriginalRequest', 'retainOriginalRequest']);
const LOAD_FIELDS = FREEZE([
  'revision', 'status', 'ambiguityLatched', 'resourceUrl', 'challengeHeader',
  'paymentHeader', 'paymentRequired', 'paymentPayload', 'requirement',
]);
const LOAD_PICKS = FREEZE([
  'revision', 'status', 'ambiguityLatched', 'resourceUrl', 'paymentPayload',
  'requirement',
]);
const PAYLOAD_FIELDS = FREEZE(['x402Version', 'resource', 'accepted', 'payload']);
const REQUIREMENT_FIELDS = FREEZE([
  'scheme', 'network', 'asset', 'amount', 'payTo', 'maxTimeoutSeconds', 'extra',
]);
const STATUSES = FREEZE([
  'PREPARED', 'ATTEMPT_FENCED', 'OUTCOME_UNKNOWN', 'BOUND',
  'PAYMENT_REJECTED', 'PAYMENT_CONFLICT',
]);

/**
 * Explicit opt-in library connection to the synchronous v2 custody interface.
 * Provide an actual opened v2 store and independently match its custody policy.
 * Interface presence is not a store brand, SQL qualification or policy receipt.
 *
 * selectedGrantId is required immutable client scope. It is validated through
 * the pure key contract, not selected by the first request. It authenticates
 * no grant/proof and does not replace backend selected-grant authority.
 *
 * No proof/header/credential is accepted or emitted. Store-owned opaque fields
 * are checked as data descriptors without inspecting their credential values.
 * Only resource/hash/network and funding lifecycle metadata are projected.
 *
 * The caller's dispatch must already have independent current context,
 * payer/provider/policy and proof authority. BOUND alone establishes none of
 * those gates. This owner never funds, authorizes, prepares, signs or verifies.
 *
 * submitOriginal returns Promise<void>. A completed callback means only
 * CALLBACK_COMPLETED, never delivery/service success/settlement.
 * readOriginal is synchronous recovery metadata, not permission to send.
 *
 * Store methods are trusted to implement the reviewed synchronous interface.
 * No await or dispatch callback occurs before retain/readback/binding fencing.
 * No existing record is automatically replayed. A new owner is not restoration.
 * Validated original/intent observations are remembered as bounded key/checksum
 * witnesses, never cached bodies, proofs or response receipts. Later loss or
 * change latches custody uncertainty rather than reporting fresh absence.
 * They are not restored by a new owner or proof of durable/authentic contents;
 * secure memory erasure is not promised.
 * At most custodyPolicy.maxRequests distinct selected-grant keys are remembered.
 * The private request-id index avoids rescanning all witnesses on each recovery
 * read. Its immutable grant scope is checked before any indexed observation;
 * no body, proof, persisted index or new recovery authority is introduced.
 *
 * Native promises require the captured native prototype and a safe constructor/
 * species path. Own then getters are not read. Unobservable handles remain held.
 * Dispatch must not depend indirectly on this owner's close for completion.
 *
 * close only drains observable callback work. It never closes the borrowed
 * store or proves external resource cleanup, process restart or durability.
 */
export function createServiceCreditCustodiedRequestOwner(configuration) {
  if (arguments.length !== 1) throw failure('INVALID_CONFIGURATION');
  return createOwner(configuration, 2);
}
/** V3 opts into a committed original-bound fence before the actual callback. */
export function createServiceCreditCustodiedRequestOwnerV3(configuration) {
  if (arguments.length !== 1) throw failure('INVALID_CONFIGURATION');
  return createOwner(configuration, 3);
}
/**
 * V4 additionally requires the synchronous V4 grant-quarantine store interface.
 * Constructor/read refreshes are read-only. A detected custody or submission
 * uncertainty attempts one insert-only latch before reporting that failure.
 * A confirmed readback means LOCAL PERSISTED UNKNOWN, never service success.
 * Unavailable/invalid reads or an unconfirmed write stay PERSISTENCE_UNKNOWN;
 * neither retry, reset, clear nor automatic resend is provided. A fresh owner
 * reads a persisted quarantine but cannot restore its historical local cause.
 *
 * This validates frozen DATA grammar, configured scope/policy and exact latch
 * readback equality. It trusts the store's funding/checksum validation; method
 * presence is not a native-store brand or independently authenticated receipt.
 * Absence is not action authority. Crash-before-detection and actual process
 * restart/durability remain unqualified. V2/V3 and default wiring stay unchanged.
 */
export function createServiceCreditCustodiedRequestOwnerV4(configuration) {
  if (arguments.length !== 1) throw failure('INVALID_CONFIGURATION');
  return createOwner(configuration, 4);
}
/**
 * V5 additionally binds the synchronous V5 response-observation interface.
 * Dispatch returns a native Promise of the canonical successful response JSON.
 * A void/invalid reply is UNKNOWN, never a synthetic success observation.
 * Before reporting CALLBACK_COMPLETED, this owner verifies the original/intent
 * and funding fences, writes the declared observation, and confirms readback.
 *
 * A read-only capability probe refuses incompatible/invalid interfaces before
 * quarantine writes. Admission then checks selected-grant unobserved intents;
 * an existing one attempts the same insert-only quarantine latch as V4.
 * Observed intents are retained, never consumed or used to replay an original.
 * Empty pending metadata grants no independent payer/provider/send authority.
 *
 * This remains a trusted callback/local store contract, not an HTTP response,
 * authenticated receipt, delivery, crash durability or automatic V4 migration.
 * V2/V3/V4 factories and HTTP/default wiring do not opt in.
 */
export function createServiceCreditCustodiedRequestOwnerV5(configuration) {
  if (arguments.length !== 1) throw failure('INVALID_CONFIGURATION');
  return createOwner(configuration, 5);
}
/** V6 requires linked recovery and admission reads plus insert-only submission.
 * A listed selected-grant key is evidence of presence until this owner closes.
 * Only a full read can add original, intent or response checksums. */
export function createServiceCreditCustodiedRequestOwnerV6(configuration) {
  if (arguments.length !== 1) throw failure('INVALID_CONFIGURATION');
  return createOwner(configuration, 6);
}
/** Read-only V6 history can report a missing response without acquiring
 * submission rights or attempting to write a grant quarantine. */
export function createServiceCreditCustodiedHistoryOwnerV6(configuration) {
  if (arguments.length !== 1) throw failure('INVALID_CONFIGURATION');
  return createOwner(configuration, 6, 'STANDALONE');
}
// The backend recovery core checks the original payment checkpoint before
// and after the provider lookup. Standalone history keeps its three reads.
export function createServiceCreditCustodiedPairedHistoryOwnerV6(configuration) {
  if (arguments.length !== 1) throw failure('INVALID_CONFIGURATION');
  return createOwner(configuration, 6, 'PAIRED');
}
function createOwner(configuration, version, historyMode = null) {
  const inspectionOnly = historyMode !== null;
  const pairedHistory = historyMode === 'PAIRED';
  const dispatchIntentEnabled = version >= 3;
  const persistentCustody = version >= 4;
  const responseObservationEnabled = version >= 5;
  const linkedRecovery = version === 6;
  let config, policy, methods, selectedKey;
  const pendingHistory = inspectionOnly ? new NativeMap() : null;
  try {
    config = exact(configuration, CONFIG_FIELDS);
    policy = POLICY(config.custodyPolicy, config.fundingResourceUrl);
    selectedKey = KEY({ grantId: config.selectedGrantId, requestId: 'scope' });
    methods = captureMethods(config.store, { dispatchIntentEnabled, persistentCustody,
      responseObservationEnabled, linkedRecovery, pairedHistory });
    if (responseObservationEnabled) {
      const probe = APPLY(methods.listUnobservedOriginalDispatchKeys, config.store,
        [{ grantId: selectedKey.grantId }]);
      observeStorePromise(probe);
      const keys = captureRecoveryKeys(probe, false);
      for (const key of keys) {
        if (key.grantId !== selectedKey.grantId) throw failure('INVALID_DATA');
        if (inspectionOnly) APPLY(MAP_SET, pendingHistory, [key.requestId, true]);
      }
    }
  } catch {
    throw failure('INVALID_CONFIGURATION');
  }
  const store = config.store;
  const fundingResourceUrl = config.fundingResourceUrl;
  const selectedGrantId = selectedKey.grantId;
  const entries = [];
  const knownRecords = new NativeMap();
  const responseWitnesses = responseObservationEnabled ? new NativeMap() : null;
  const counts = {
    loadReads: 0,
    recordReads: 0,
    retainCalls: 0,
    readbackConfirmations: 0,
    dispatchCalls: 0,
    callbackCompletions: 0,
  };
  if (linkedRecovery) counts.recoverySnapshotReads = 0;
  if (dispatchIntentEnabled) {
    counts.intentWrites = 0;
    counts.intentReads = 0;
    counts.intentReadbackConfirmations = 0;
  }
  if (persistentCustody) {
    counts.quarantineReads = 0;
    counts.quarantineWrites = 0;
    counts.quarantineReadbackConfirmations = 0;
  }
  if (responseObservationEnabled) {
    counts.responseWrites = 0;
    counts.responseReads = 0;
    counts.responseReadbackConfirmations = 0;
    counts.unobservedIntentReads = 1; // Read-only constructor capability probe.
  }
  let active = false;
  let closed = false;
  let phase = 'IDLE';
  let custodyUncertainty = false;
  let submissionUncertainty = false;
  let unknownUndrained = false;
  let fundingAmbiguityObserved = false;
  let drainStatus = 'NONE';
  let closeCapability = null;
  let closeOutcome = 'NOT_REQUESTED';
  let quarantineStatus = 'NOT_RECORDED';
  let quarantineWriteAttempted = false;
  let quarantineWitness = null;

  function bump(field) {
    if (counts[field] === Number.MAX_SAFE_INTEGER) throw failure('LIMIT');
    counts[field]++;
  }

  function holdCustody() {
    custodyUncertainty = true;
    if (!unknownUndrained && !submissionUncertainty) phase = 'CUSTODY_OUTCOME_UNKNOWN';
    if (persistentCustody) persistQuarantine();
  }

  function holdSubmission(unobservable) {
    submissionUncertainty = true;
    if (unobservable) unknownUndrained = true;
    phase = unknownUndrained ? 'UNKNOWN_UNDRAINED' : 'SUBMISSION_OUTCOME_UNKNOWN';
    if (persistentCustody) persistQuarantine();
  }

  function quarantineText(raw) {
    const record = exact(raw, QUARANTINE_FIELDS);
    if (!IS_FROZEN(raw) || record.custodyQuarantineVersion !== 1
        || record.scope !== 'LOCAL_GRANT_CUSTODY_UNCERTAINTY'
        || record.grantId !== selectedGrantId
        || record.fundingResourceUrl !== fundingResourceUrl
        || record.status !== 'CUSTODY_OUTCOME_UNKNOWN' || record.authority !== 'NONE'
        || record.mayStartPayment !== false || record.maySignPayment !== false
        || record.mayDispatchService !== false) throw failure('INVALID_DATA');
    bounded(record.paymentHash, 64);
    bounded(record.network, 256);
    if (!APPLY(REGEXP_TEST, HASH, [record.paymentHash])) throw failure('INVALID_DATA');
    for (const field of ['challengeDigest', 'paymentDigest', 'checksum']) {
      bounded(record[field], 71);
      if (!APPLY(REGEXP_TEST, QUARANTINE_DIGEST, [record[field]])) throw failure('INVALID_DATA');
    }
    const capturedPolicy = POLICY(record.custodyPolicy, fundingResourceUrl);
    if (!IS_FROZEN(record.custodyPolicy) || capturedPolicy.policyVersion !== policy.policyVersion
        || capturedPolicy.maxRequests !== policy.maxRequests
        || capturedPolicy.serviceResourceUrl !== policy.serviceResourceUrl) throw failure('INVALID_DATA');
    // Null-prototype detached DATA avoids inherited toJSON hooks. Field order
    // is fixed here; native storage independently validates its own checksum.
    const detached = CREATE(null), detachedPolicy = CREATE(null);
    for (const field of ['policyVersion', 'maxRequests', 'serviceResourceUrl']) {
      detachedPolicy[field] = capturedPolicy[field];
    }
    for (let index = 0; index < QUARANTINE_FIELDS.length; index++) {
      const field = QUARANTINE_FIELDS[index];
      detached[field] = field === 'custodyPolicy' ? FREEZE(detachedPolicy) : record[field];
    }
    return STRINGIFY(FREEZE(detached));
  }

  function callQuarantine(name, counter) {
    bump(counter);
    const raw = APPLY(methods[name], store, [{ grantId: selectedGrantId }]);
    observeStorePromise(raw);
    return raw;
  }

  function refreshQuarantine(snapshot = null) {
    if (!persistentCustody || quarantineStatus === 'PERSISTENCE_UNKNOWN') return;
    try {
      const raw = snapshot === null
        ? callQuarantine('getOriginalRequestCustodyQuarantine', 'quarantineReads') : snapshot.quarantine;
      if (raw === null) {
        if (quarantineWitness !== null) throw failure('INVALID_DATA');
        return;
      }
      const text = quarantineText(raw);
      if (quarantineWitness !== null && text !== quarantineWitness) throw failure('INVALID_DATA');
      quarantineWitness = text;
      quarantineStatus = 'PERSISTED_UNKNOWN';
      holdCustody();
    } catch {
      quarantineStatus = 'PERSISTENCE_UNKNOWN';
      holdCustody();
    }
  }

  function persistQuarantine() {
    if (quarantineWriteAttempted || quarantineStatus !== 'NOT_RECORDED') return;
    if (inspectionOnly) {
      // A read failure cannot confirm persistence. Preserve the hold
      // without calling a write method on the read-only store.
      quarantineStatus = 'PERSISTENCE_UNKNOWN';
      return;
    }
    // Latch before the call: throwing, reentrancy and ambiguous commit never
    // permit a second automatic write from this owner.
    quarantineWriteAttempted = true;
    try {
      const written = quarantineText(callQuarantine('latchOriginalRequestCustodyQuarantine',
        'quarantineWrites'));
      const readback = quarantineText(callQuarantine('getOriginalRequestCustodyQuarantine',
        'quarantineReads'));
      if (written !== readback) throw failure('INVALID_DATA');
      quarantineWitness = readback;
      quarantineStatus = 'PERSISTED_UNKNOWN';
      bump('quarantineReadbackConfirmations');
    } catch {
      quarantineStatus = 'PERSISTENCE_UNKNOWN';
    }
  }

  function held() {
    return custodyUncertainty || submissionUncertainty || unknownUndrained;
  }

  function settleClose() {
    if (closeCapability === null || active) return;
    if (held()) {
      closeOutcome = 'UNKNOWN';
      closeCapability.reject(failure('CLOSE_FAILED'));
    } else {
      closeOutcome = 'DRAINED';
      closeCapability.resolve(undefined);
    }
  }

  function callStore(name, args, counter) {
    bump(counter);
    try {
      const returned = APPLY(methods[name], store, args);
      observeStorePromise(returned);
      return returned;
    } catch {
      holdCustody();
      throw failure('CUSTODY_OUTCOME_UNKNOWN');
    }
  }

  function currentFunding() {
    return checkedFunding(callStore('load', [], 'loadReads'));
  }

  function checkedFunding(raw) {
    if (raw === null) throw failure('FUNDING_REQUIRED');
    try {
      const top = project(raw, LOAD_FIELDS, [], LOAD_PICKS);
      if (!IS_SAFE(top.revision) || top.revision < 1 || IS(top.revision, -0)
          || !contains(STATUSES, top.status)
          || typeof top.ambiguityLatched !== 'boolean'
          || top.resourceUrl !== fundingResourceUrl) throw failure('INVALID_DATA');
      if ((top.status === 'PREPARED' && top.ambiguityLatched)
          || (top.status === 'OUTCOME_UNKNOWN' && !top.ambiguityLatched)
          || ((top.status === 'PAYMENT_REJECTED' || top.status === 'PAYMENT_CONFLICT')
            && top.ambiguityLatched)) throw failure('INVALID_DATA');
      const payload = project(top.paymentPayload, PAYLOAD_FIELDS, ['extensions'],
        ['x402Version', 'payload']);
      if (payload.x402Version !== 2) throw failure('INVALID_DATA');
      const inner = project(payload.payload, ['transaction', 'intentDigest'], [],
        ['transaction']);
      // Transaction members are opaque store-owned data. Only hash is read.
      const transaction = project(inner.transaction, ['hash'], null, ['hash']);
      const requirement = project(top.requirement, REQUIREMENT_FIELDS, [], ['network']);
      bounded(transaction.hash, 64);
      bounded(requirement.network, 256);
      if (transaction.hash.length !== 64
          || !APPLY(REGEXP_TEST, HASH, [transaction.hash])) throw failure('INVALID_DATA');
      if (top.ambiguityLatched) fundingAmbiguityObserved = true;
      return FREEZE({
        revision: top.revision,
        status: top.status,
        ambiguityLatched: top.ambiguityLatched,
        fundingResourceUrl: top.resourceUrl,
        paymentHash: transaction.hash,
        network: requirement.network,
      });
    } catch {
      holdCustody();
      throw failure('CUSTODY_OUTCOME_UNKNOWN');
    }
  }

  function sameFunding(left, right) {
    return left.revision === right.revision && left.status === right.status
      && left.ambiguityLatched === right.ambiguityLatched
      && left.fundingResourceUrl === right.fundingResourceUrl
      && left.paymentHash === right.paymentHash && left.network === right.network;
  }

  function readLinkedRecovery(key, current, submission = false) {
    const method = submission ? 'getOriginalSubmissionSnapshotV6' : 'getOriginalRecoverySnapshotV6';
    return checkedLinkedRecovery(callStore(method, [key], 'recoverySnapshotReads'), key, current, submission);
  }

  function checkedLinkedRecovery(raw, key, current, submission) {
    try {
      const snapshot = exact(raw, submission ? SUBMISSION_FIELDS : SNAPSHOT_FIELDS);
      const funding = exact(snapshot.funding, SNAPSHOT_FUNDING_FIELDS);
      if (!IS_FROZEN(raw) || !IS_FROZEN(snapshot.funding)
          || snapshot.grantId !== key.grantId || snapshot.requestId !== key.requestId
          || !sameFunding(current, funding)
          || (submission && (typeof snapshot.atCapacity !== 'boolean'
            || typeof snapshot.otherDispatchPending !== 'boolean'))
          || (snapshot.original === null && snapshot.dispatchIntent !== null)
          || (snapshot.dispatchIntent === null && snapshot.responseObservation !== null)) {
        throw failure('INVALID_DATA');
      }
      return snapshot;
    } catch {
      custodyChanged();
    }
  }

  function readPairedHistory(key) {
    const raw = callStore('loadWithOriginalRecoverySnapshotV6', [key], 'recoverySnapshotReads');
    if (closed) throw failure('CLOSED');
    let pair;
    try {
      pair = exact(raw, ['current', 'snapshot']);
      if (!IS_FROZEN(raw)) throw failure('INVALID_DATA');
    } catch {
      custodyChanged();
    }
    const current = checkedFunding(pair.current);
    return { current, snapshot: checkedLinkedRecovery(pair.snapshot, key, current, false) };
  }

  function binding(current) {
    return {
      fundingResourceUrl: current.fundingResourceUrl,
      paymentHash: current.paymentHash,
      network: current.network,
    };
  }

  function recordForCurrent(raw, key, current) {
    try {
      const text = SERIALIZE(raw);
      const record = PARSE(text);
      if (record.grantId !== key.grantId || record.requestId !== key.requestId
          || record.serviceResourceUrl !== policy.serviceResourceUrl
          || record.fundingResourceUrl !== current.fundingResourceUrl
          || record.paymentHash !== current.paymentHash
          || record.network !== current.network) throw failure('INVALID_DATA');
      return { record, text };
    } catch {
      holdCustody();
      throw failure('CUSTODY_OUTCOME_UNKNOWN');
    }
  }

  function intentForCurrent(raw, key, current, original) {
    try {
      const text = SERIALIZE_INTENT(raw), intent = PARSE_INTENT(text);
      const expected = CAPTURE_INTENT(original, {
        fundingRevision: current.revision,
        challengeDigest: intent.challengeDigest,
        paymentDigest: intent.paymentDigest,
        custodyPolicy: policy,
      });
      if (current.status !== 'BOUND' || intent.grantId !== key.grantId
          || intent.requestId !== key.requestId
          || intent.fundingResourceUrl !== current.fundingResourceUrl
          || intent.paymentHash !== current.paymentHash || intent.network !== current.network
          || SERIALIZE_INTENT(expected) !== text) throw failure('INVALID_DATA');
      return { record: intent, text };
    } catch {
      holdCustody();
      throw failure('CUSTODY_OUTCOME_UNKNOWN');
    }
  }


  function responseForCurrent(raw, key, current, original, intent) {
    try {
      const value = exact(raw, RESPONSE_FIELDS);
      if (!IS_FROZEN(raw) || current.status !== 'BOUND'
          || value.responseObservationVersion !== 1
          || value.scope !== 'LOCAL_DECLARED_HTTP_SUCCESS_RESPONSE'
          || value.grantId !== key.grantId || value.requestId !== key.requestId
          || value.fundingResourceUrl !== current.fundingResourceUrl
          || value.paymentHash !== current.paymentHash || value.network !== current.network
          || value.fundingRevision !== current.revision
          || value.challengeDigest !== intent.challengeDigest
          || value.paymentDigest !== intent.paymentDigest
          || value.originalDigest !== responseDigest('zenon-x402:response-observation-original-v1',
            SERIALIZE(original))
          || value.dispatchIntentDigest !== responseDigest('zenon-x402:response-observation-intent-v1',
            SERIALIZE_INTENT(intent))
          || value.resultCode !== responseSuccessCode(value.responseJson)
          || value.status !== 'DECLARED_SUCCESS_RESPONSE_OBSERVED'
          || value.authority !== 'NONE' || value.mayStartPayment !== false
          || value.maySignPayment !== false || value.mayDispatchService !== false
          || value.deliveryConfirmed !== false
          || value.serviceDelivery !== 'NOT_ESTABLISHED') throw failure('INVALID_DATA');
      const capturedPolicy = POLICY(value.custodyPolicy, fundingResourceUrl);
      if (!IS_FROZEN(value.custodyPolicy) || capturedPolicy.policyVersion !== policy.policyVersion
          || capturedPolicy.maxRequests !== policy.maxRequests
          || capturedPolicy.serviceResourceUrl !== policy.serviceResourceUrl) throw failure('INVALID_DATA');
      for (const field of ['challengeDigest', 'paymentDigest', 'originalDigest',
        'dispatchIntentDigest', 'checksum']) {
        bounded(value[field], 71);
        if (!APPLY(REGEXP_TEST, QUARANTINE_DIGEST, [value[field]])) throw failure('INVALID_DATA');
      }
      const known = APPLY(MAP_GET, responseWitnesses, [key.requestId]);
      if (known !== undefined && known !== value.checksum) throw failure('INVALID_DATA');
      // All projected fields are bounded primitives or detached frozen policy.
      // As with V4, checksum authenticity is not inferred from interface shape.
      const record = {};
      for (const field of RESPONSE_FIELDS) {
        record[field] = field === 'custodyPolicy' ? capturedPolicy : value[field];
      }
      return FREEZE(record);
    } catch {
      holdCustody();
      throw failure('CUSTODY_OUTCOME_UNKNOWN');
    }
  }

  function responseText(record) {
    const detached = CREATE(null), detachedPolicy = CREATE(null);
    for (const field of RESPONSE_FIELDS) detached[field] = record[field];
    for (const field of ['policyVersion', 'maxRequests', 'serviceResourceUrl']) {
      detachedPolicy[field] = record.custodyPolicy[field];
    }
    detached.custodyPolicy = FREEZE(detachedPolicy);
    return STRINGIFY(FREEZE(detached));
  }

  function rememberResponse(key, observation) {
    const known = APPLY(MAP_GET, responseWitnesses, [key.requestId]);
    if (observation === null) {
      if (known !== undefined) custodyChanged();
      return;
    }
    if ((known !== undefined && known !== observation.checksum)
        || (known === undefined && APPLY(MAP_SIZE, responseWitnesses, []) >= policy.maxRequests)) {
      custodyChanged();
    }
    APPLY(MAP_SET, responseWitnesses, [key.requestId, observation.checksum]);
  }

  function optionalFunding() {
    try { return currentFunding(); }
    catch (error) {
      if (known(error) === 'FUNDING_REQUIRED') return null;
      throw error;
    }
  }

  function refreshUnobservedDispatches() {
    const before = optionalFunding();
    const captured = captureRecoveryKeys(callStore('listUnobservedOriginalDispatchKeys',
      [{ grantId: selectedGrantId }], 'unobservedIntentReads'));
    const after = optionalFunding();
    if ((before === null) !== (after === null)
        || (before !== null && !sameFunding(before, after))) custodyChanged();
    for (const key of captured) {
      if (key.grantId !== selectedGrantId) custodyChanged();
    }
    if (!inspectionOnly) {
      if (captured.length !== 0) custodyChanged();
      return;
    }
    // Both lists are unique and grant-scoped. Keep their membership as
    // presence evidence and require every linked read to agree with it.
    if (captured.length !== APPLY(MAP_SIZE, pendingHistory, [])) custodyChanged();
    for (const key of captured) {
      if (!APPLY(MAP_GET, pendingHistory, [key.requestId])) custodyChanged();
    }
    rememberCatalogKeys(captured);
  }

  function hasPendingHistory() {
    return inspectionOnly && APPLY(MAP_SIZE, pendingHistory, []) !== 0;
  }

  function readSubmissionAdmission(key, current) {
    const snapshot = readLinkedRecovery(key, current, true);
    refreshQuarantine(snapshot);
    if (closed) throw failure('CLOSED');
    if (held()) throw failure('CUSTODY_OUTCOME_UNKNOWN');
    if (snapshot.otherDispatchPending
        || (snapshot.dispatchIntent !== null && snapshot.responseObservation === null)) custodyChanged();
    const after = optionalFunding();
    if (after === null || !sameFunding(current, after)) custodyChanged();
    if (closed) throw failure('CLOSED');
    if (snapshot.original === null) {
      requireUnobservedAbsence(key);
      // A full selected-grant history cannot gain a free slot in this
      // insert-only store. Refuse before retaining even a different key.
      if (!snapshot.atCapacity && APPLY(MAP_SIZE, knownRecords, []) >= policy.maxRequests) custodyChanged();
      return { existing: null, atCapacity: snapshot.atCapacity };
    }
    // A refused submission still observed the existing V6 history. Record
    // only stored values, independently of the incoming candidate.
    const existing = recordForCurrent(snapshot.original, key, current);
    const { dispatchIntent } = readDispatchHistory(key, current, existing.record, snapshot);
    rememberRecord(key, existing.record, dispatchIntent);
    return { existing, atCapacity: snapshot.atCapacity };
  }

  // End each V6 check with one linked read. A later quarantine-only read
  // could succeed even if the original, fence or response had disappeared.
  function readLinkedDispatch(key, context, beforeDispatch = false) {
    const { funding, original, intent } = context;
    if (!sameFunding(funding, currentFunding())) custodyChanged();
    const snapshot = readLinkedRecovery(key, funding, beforeDispatch);
    refreshQuarantine(snapshot);
    if (held()) throw failure('CUSTODY_OUTCOME_UNKNOWN');
    if (beforeDispatch && snapshot.otherDispatchPending) custodyChanged();
    const retained = recordForCurrent(snapshot.original, key, funding);
    const confirmed = intentForCurrent(snapshot.dispatchIntent, key, funding, retained.record);
    if (retained.text !== SERIALIZE(original) || confirmed.text !== SERIALIZE_INTENT(intent)) custodyChanged();
    return snapshot.responseObservation;
  }

  function checkResponseContext(key, context) {
    if (linkedRecovery) {
      if (readLinkedDispatch(key, context) !== null) custodyChanged();
      return;
    }
    refreshQuarantine();
    if (held()) throw failure('CUSTODY_OUTCOME_UNKNOWN');
    const before = currentFunding();
    if (!sameFunding(before, context.funding)) custodyChanged();
    const original = recordForCurrent(callStore('getOriginalRequest', [key],
      'recordReads'), key, before);
    const intent = intentForCurrent(callStore('getOriginalDispatchIntent', [key],
      'intentReads'), key, before, original.record);
    if (original.text !== SERIALIZE(context.original)
        || intent.text !== SERIALIZE_INTENT(context.intent)) custodyChanged();
    if (!sameFunding(before, currentFunding())) custodyChanged();
  }

  function retainResponse(value, key, context) {
    responseSuccessCode(value);
    checkResponseContext(key, context);
    const { funding, original, intent } = context;
    const written = responseForCurrent(callStore('recordOriginalResponseObservation',
      [{ grantId: key.grantId, requestId: key.requestId, responseJson: value }],
      'responseWrites'), key, funding, original, intent);
    const writtenText = responseText(written);
    const raw = linkedRecovery ? readLinkedDispatch(key, context)
      : callStore('getOriginalResponseObservation', [key], 'responseReads');
    const readback = responseForCurrent(raw, key, funding, original, intent);
    if (writtenText !== responseText(readback) || readback.responseJson !== value) custodyChanged();
    if (!linkedRecovery) {
      if (!sameFunding(funding, currentFunding())) custodyChanged();
      refreshQuarantine();
      if (held()) throw failure('CUSTODY_OUTCOME_UNKNOWN');
    }
    rememberResponse(key, readback);
    bump('responseReadbackConfirmations');
  }

  function find(key) {
    for (let index = 0; index < entries.length; index++) {
      if (entries[index].grantId === key.grantId
          && entries[index].requestId === key.requestId) return entries[index];
    }
    return null;
  }

  function requireScope(key) {
    if (key.grantId !== selectedGrantId) throw failure('FOREIGN_GRANT');
  }

  function knownRecord(key) {
    const known = APPLY(MAP_GET, knownRecords, [key.requestId]);
    return known !== undefined && known.grantId === key.grantId ? known : null;
  }

  function custodyChanged() {
    holdCustody();
    throw failure('CUSTODY_OUTCOME_UNKNOWN');
  }

  function requireUnobservedAbsence(key) {
    if (find(key) !== null || knownRecord(key) !== null) custodyChanged();
  }

  // A V6 catalog proves only that these selected-grant keys were present.
  // The keys are already strictly ordered and unique. Compare membership
  // before adding new keys so a replacement cannot hide an earlier loss.
  function rememberCatalogKeys(keys) {
    let matched = 0;
    for (let i = 0; i < keys.length; i++) {
      if (knownRecord(keys[i]) !== null) matched++;
    }
    if (matched !== APPLY(MAP_SIZE, knownRecords, [])) custodyChanged();
    if (matched === keys.length) return;
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (knownRecord(key) === null) {
        APPLY(MAP_SET, knownRecords, [key.requestId, FREEZE({
          grantId: key.grantId, requestId: key.requestId, originalChecksum: null, intentChecksum: null,
        })]);
      }
    }
  }

  function rememberRecord(key, original, intent = null) {
    const known = knownRecord(key);
    if (known !== null && known.originalChecksum !== null) {
      if (known.originalChecksum !== original.checksum
          || (intent !== null && known.intentChecksum !== null
            && known.intentChecksum !== intent.checksum)) custodyChanged();
      if (intent === null || known.intentChecksum === intent.checksum) return;
    }
    if (known === null && APPLY(MAP_SIZE, knownRecords, []) >= policy.maxRequests) custodyChanged();
    const next = FREEZE({ grantId: key.grantId, requestId: key.requestId,
      originalChecksum: original.checksum,
      intentChecksum: intent === null ? null : intent.checksum });
    APPLY(MAP_SET, knownRecords, [key.requestId, next]);
  }

  function readDispatchHistory(key, current, original, snapshot) {
    let dispatchIntent = null;
    if (dispatchIntentEnabled && original !== null) {
      const intentRaw = snapshot === null
        ? callStore('getOriginalDispatchIntent', [key], 'intentReads') : snapshot.dispatchIntent;
      const known = knownRecord(key);
      if (intentRaw === null && known !== null && known.intentChecksum !== null) custodyChanged();
      if (intentRaw !== null) dispatchIntent = intentForCurrent(intentRaw, key, current, original).record;
    }
    let responseObservation = null;
    if (responseObservationEnabled && original !== null) {
      const responseRaw = snapshot === null
        ? callStore('getOriginalResponseObservation', [key], 'responseReads') : snapshot.responseObservation;
      if (responseRaw !== null) {
        if (dispatchIntent === null) custodyChanged();
        responseObservation = responseForCurrent(responseRaw, key, current, original, dispatchIntent);
      }
      rememberResponse(key, responseObservation);
    }
    return { dispatchIntent, responseObservation };
  }

  function submitOriginal(...args) {
    if (closed) return rejected('CLOSED');
    if (active) return rejected('BUSY');
    if (held()) {
      return rejected(submissionUncertainty
        ? 'SUBMISSION_OUTCOME_UNKNOWN' : 'CUSTODY_OUTCOME_UNKNOWN');
    }
    let input, key, dispatch;
    try {
      if (args.length !== 2) throw failure('INVALID_INPUT');
      input = exact(args[0], INPUT_FIELDS);
      key = KEY({ grantId: input.grantId, requestId: input.requestId });
      dispatch = args[1];
      if (typeof dispatch !== 'function' || IS_PROXY(dispatch)) {
        throw failure('INVALID_INPUT');
      }
      requireScope(key);
    } catch (error) {
      return rejected(known(error) === 'FOREIGN_GRANT'
        ? 'FOREIGN_GRANT' : 'INVALID_INPUT');
    }

    const operation = capability();
    active = true;
    phase = 'CHECKING_CUSTODY';
    let retentionStarted = false;
    let handedOff = false;
    let finished = false;
    let responseContext = null;

    function submissionFailed(unobservable) {
      if (finished) return;
      finished = true;
      holdSubmission(unobservable);
      drainStatus = unobservable ? 'UNOBSERVABLE' : 'OBSERVED';
      active = false;
      operation.reject(failure('SUBMISSION_OUTCOME_UNKNOWN'));
      settleClose();
    }

    function callbackCompleted(value) {
      if (finished) return;
      if (responseObservationEnabled) {
        try { retainResponse(value, key, responseContext); }
        catch { submissionFailed(false); return; }
      } else if (value !== undefined) {
        submissionFailed(false);
        return;
      }
      finished = true;
      counts.callbackCompletions++;
      drainStatus = 'OBSERVED';
      phase = 'CALLBACK_COMPLETED';
      active = false;
      operation.resolve(undefined);
      settleClose();
    }

    try {
      if (persistentCustody && !linkedRecovery) {
        refreshQuarantine();
        if (closed) throw failure('CLOSED');
        if (held()) throw failure('CUSTODY_OUTCOME_UNKNOWN');
      }
      if (responseObservationEnabled && !linkedRecovery) {
        refreshUnobservedDispatches();
        if (closed) throw failure('CLOSED');
        if (held()) throw failure('CUSTODY_OUTCOME_UNKNOWN');
      }
      const current = currentFunding();
      if (closed) throw failure('CLOSED');
      if (current.status !== 'BOUND') throw failure('FUNDING_NOT_BOUND');
      if (linkedRecovery && fundingAmbiguityObserved) throw failure('FUNDING_AMBIGUITY');
      const admission = linkedRecovery ? readSubmissionAdmission(key, current) : null;
      const prior = linkedRecovery ? admission.existing : callStore('getOriginalRequest', [key], 'recordReads');
      if (closed) throw failure('CLOSED');
      if (prior === undefined) {
        holdCustody();
        throw failure('CUSTODY_OUTCOME_UNKNOWN');
      }
      let candidate, candidateText;
      try {
        candidate = CAPTURE({
          originalRequestJson: input.originalRequestJson,
          originalBodyBase64: input.originalBodyBase64,
          serviceResourceUrl: input.serviceResourceUrl,
        }, binding(current));
        if (candidate.grantId !== key.grantId || candidate.requestId !== key.requestId
            || candidate.serviceResourceUrl !== policy.serviceResourceUrl) {
          throw failure('INVALID_INPUT');
        }
        candidateText = SERIALIZE(candidate);
      } catch {
        throw failure(prior === null ? 'INVALID_INPUT' : 'CONFLICT');
      }
      if (prior !== null) {
        const existing = linkedRecovery ? prior : recordForCurrent(prior, key, current);
        if (existing.text !== candidateText) throw failure('CONFLICT');
        throw failure('RECOVERY_REQUIRED');
      }
      if (!linkedRecovery && find(key) !== null) custodyChanged();
      if (entries.length >= policy.maxRequests || admission?.atCapacity) throw failure('CAPACITY');
      if (!linkedRecovery && dispatchIntentEnabled && methods.listOriginalRequestKeys !== null) {
        // The complete global catalog can refuse before retention starts.
        // It reserves no capacity; the later store write stays authoritative.
        const keys = captureRecoveryKeys(callStore('listOriginalRequestKeys', [], 'recordReads'));
        let afterCatalog;
        try {
          afterCatalog = currentFunding();
        } catch (error) {
          if (known(error) === 'FUNDING_REQUIRED') holdCustody();
          throw error;
        }
        if (!sameFunding(current, afterCatalog)) {
          holdCustody();
          throw failure('CUSTODY_OUTCOME_UNKNOWN');
        }
        if (closed) throw failure('CLOSED');
        for (let index = 0; index < keys.length; index++) {
          if (keys[index].grantId === key.grantId && keys[index].requestId === key.requestId) {
            holdCustody();
            throw failure('CUSTODY_OUTCOME_UNKNOWN');
          }
        }
        if (keys.length === policy.maxRequests) throw failure('CAPACITY');
      }
      entries[entries.length] = FREEZE({
        grantId: key.grantId, requestId: key.requestId,
      });
      phase = 'PERSISTING';
      retentionStarted = true;
      const retain = linkedRecovery ? 'retainNewOriginalRequestV6' : 'retainOriginalRequest';
      const retainedRaw = callStore(retain, [{
        grantId: key.grantId,
        requestId: key.requestId,
        originalRequestJson: input.originalRequestJson,
        originalBodyBase64: input.originalBodyBase64,
        serviceResourceUrl: input.serviceResourceUrl,
      }], 'retainCalls');
      const retained = recordForCurrent(retainedRaw, key, current);
      if (retained.text !== candidateText) {
        holdCustody();
        throw failure('CUSTODY_OUTCOME_UNKNOWN');
      }
      let readbackRaw;
      if (linkedRecovery) {
        // Read the committed V6 original and its funding together. The insert
        // may have filled the last slot. Only a fresh intent can follow it.
        const snapshot = readLinkedRecovery(key, current, true);
        refreshQuarantine(snapshot);
        if (held()) throw failure('CUSTODY_OUTCOME_UNKNOWN');
        if (snapshot.otherDispatchPending || snapshot.dispatchIntent !== null) custodyChanged();
        readbackRaw = snapshot.original;
      } else {
        readbackRaw = callStore('getOriginalRequest', [key], 'recordReads');
      }
      const readback = recordForCurrent(readbackRaw, key, current);
      if (readback.text !== candidateText) custodyChanged();
      if (!linkedRecovery) {
        const latest = currentFunding();
        if (latest.status !== 'BOUND' || !sameFunding(current, latest)) custodyChanged();
      }
      rememberRecord(key, readback.record);
      counts.readbackConfirmations++;
      if (closed) throw failure('RECOVERY_REQUIRED');
      if (dispatchIntentEnabled) {
        phase = 'FENCING_DISPATCH_INTENT';
        const fenced = intentForCurrent(callStore('fenceOriginalDispatchIntent', [key],
          'intentWrites'), key, current, readback.record);
        if (responseObservationEnabled) {
          responseContext = FREEZE({ funding: current, original: readback.record, intent: fenced.record });
        }
        if (linkedRecovery) {
          if (readLinkedDispatch(key, responseContext, true) !== null) custodyChanged();
        } else {
          const confirmed = intentForCurrent(callStore('getOriginalDispatchIntent', [key],
            'intentReads'), key, current, readback.record);
          if (confirmed.text !== fenced.text || !sameFunding(current, currentFunding())) custodyChanged();
        }
        rememberRecord(key, readback.record, fenced.record);
        counts.intentReadbackConfirmations++;
        if (closed) throw failure('RECOVERY_REQUIRED');
      }

      if (persistentCustody && !linkedRecovery) {
        refreshQuarantine();
        if (closed) throw failure('RECOVERY_REQUIRED');
        if (held()) throw failure('CUSTODY_OUTCOME_UNKNOWN');
      }
      handedOff = true;
      counts.dispatchCalls++;
      drainStatus = 'PENDING';
      phase = 'DISPATCH_PENDING';
      const returned = APPLY(dispatch, undefined, [PARSE(candidateText)]);
      if (returned === undefined) {
        callbackCompleted(undefined);
      } else if (returned === operation.promise
          || returned === closeCapability?.promise || !safePromise(returned)) {
        submissionFailed(true);
      } else {
        APPLY(THEN, returned, [
          callbackCompleted,
          () => { submissionFailed(false); },
        ]);
      }
    } catch (error) {
      if (handedOff) {
        submissionFailed(true);
      } else {
        if (retentionStarted && known(error) !== 'RECOVERY_REQUIRED') holdCustody();
        const code = held() ? 'CUSTODY_OUTCOME_UNKNOWN' : known(error);
        if (code === undefined) holdCustody();
        if (!held()) {
          phase = code === 'RECOVERY_REQUIRED' ? 'RECOVERY_REQUIRED'
            : closed ? 'CLOSED' : 'IDLE';
        }
        active = false;
        operation.reject(failure(code ?? 'CUSTODY_OUTCOME_UNKNOWN'));
        settleClose();
      }
    }
    return operation.promise;
  }

  function readOriginal(...args) {
    // V6 projects the same linked read as full recovery. A narrower return
    // value must not forget observed history or turn uncertainty into a miss.
    if (linkedRecovery) {
      const state = APPLY(readOriginalRecoveryState, undefined, args);
      return state === null ? null : state.original;
    }
    if (closed) throw failure('CLOSED');
    if (active) throw failure('BUSY');
    let key;
    try {
      if (args.length !== 1) throw failure('INVALID_INPUT');
      key = KEY(args[0]);
      requireScope(key);
    } catch (error) {
      throw failure(known(error) ?? 'INVALID_INPUT');
    }
    active = true;
    try {
      if (persistentCustody) refreshQuarantine();
      if (closed) throw failure('CLOSED');
      const current = currentFunding();
      if (closed) throw failure('CLOSED');
      const raw = callStore('getOriginalRequest', [key], 'recordReads');
      if (raw === null) {
        if (closed) throw failure('CLOSED');
        requireUnobservedAbsence(key);
        return null;
      }
      if (raw === undefined) {
        holdCustody();
        throw failure('CUSTODY_OUTCOME_UNKNOWN');
      }
      const record = recordForCurrent(raw, key, current).record;
      let latest;
      try {
        latest = currentFunding();
      } catch {
        holdCustody();
        throw failure('CUSTODY_OUTCOME_UNKNOWN');
      }
      if (!sameFunding(current, latest)) {
        holdCustody();
        throw failure('CUSTODY_OUTCOME_UNKNOWN');
      }
      // Reentrant close fences output after complete custody validation.
      if (closed) throw failure('CLOSED');
      rememberRecord(key, record);
      return record;
    } catch (error) {
      const code = known(error);
      if (code === undefined) holdCustody();
      throw failure(code ?? 'CUSTODY_OUTCOME_UNKNOWN');
    } finally {
      active = false;
      settleClose();
    }
  }

  /**
   * Frozen redacted DATA: { original, funding, uncertainty, evidence,
   * qualification, authority, serviceOutcome }. Funding is the existing
   * validated local-store projection, including its exact raw status. It is
   * not independently authenticated funding/inclusion or permission to send.
   * The complete funding fence also applies when no original is retained.
   */
  function readOriginalRecoveryState(keyValue) {
    if (closed) throw failure('CLOSED');
    if (active) throw failure('BUSY');
    let key;
    try {
      if (arguments.length !== 1) throw failure('INVALID_INPUT');
      key = KEY(keyValue);
      requireScope(key);
    } catch (error) {
      throw failure(known(error) ?? 'INVALID_INPUT');
    }
    active = true;
    try {
      if (persistentCustody && !linkedRecovery) refreshQuarantine();
      if (closed) throw failure('CLOSED');
      let current, snapshot;
      if (pairedHistory) {
        ({ current, snapshot } = readPairedHistory(key));
      } else {
        current = currentFunding();
        if (closed) throw failure('CLOSED');
        snapshot = linkedRecovery ? readLinkedRecovery(key, current) : null;
      }
      if (snapshot !== null) refreshQuarantine(snapshot);
      if (closed) throw failure('CLOSED');
      const raw = snapshot === null ? callStore('getOriginalRequest', [key], 'recordReads') : snapshot.original;
      if (raw === undefined) {
        holdCustody();
        throw failure('CUSTODY_OUTCOME_UNKNOWN');
      }
      const original = raw === null
        ? null : recordForCurrent(raw, key, current).record;
      const { dispatchIntent, responseObservation } = readDispatchHistory(key, current, original, snapshot);
      if (inspectionOnly) {
        const listed = APPLY(MAP_GET, pendingHistory, [key.requestId]) === true;
        if (listed !== (dispatchIntent !== null && responseObservation === null)) custodyChanged();
      }
      let latest;
      try {
        latest = currentFunding();
      } catch {
        holdCustody();
        throw failure('CUSTODY_OUTCOME_UNKNOWN');
      }
      if (!sameFunding(current, latest)) {
        holdCustody();
        throw failure('CUSTODY_OUTCOME_UNKNOWN');
      }
      if (closed) throw failure('CLOSED');
      if (original === null) {
        requireUnobservedAbsence(key);
        // A null result carries no uncertainty fields. The recorded-result
        // caller would treat it as a fresh request and enter submission.
        if (linkedRecovery && (held() || hasPendingHistory())) throw failure('CUSTODY_OUTCOME_UNKNOWN');
        if (linkedRecovery && fundingAmbiguityObserved) throw failure('FUNDING_AMBIGUITY');
        return null;
      }
      rememberRecord(key, original, dispatchIntent);
      return FREEZE({
        original,
        funding: latest,
        uncertainty: FREEZE({
          custody: custodyUncertainty,
          submission: submissionUncertainty || hasPendingHistory(),
          undrained: unknownUndrained,
          declaredFundingAmbiguitySeen: fundingAmbiguityObserved,
        }),
        evidence: 'LOCAL_STORE_DECLARED_RECOVERY_STATE',
        qualification: 'UNQUALIFIED',
        authority: 'NONE',
        serviceOutcome: 'NOT_ESTABLISHED',
        ...(dispatchIntentEnabled ? {
          dispatchIntent,
          dispatchStatus: dispatchIntent === null ? 'NO_INTENT_RECORDED' : 'POSSIBLY_ATTEMPTED',
        } : {}),
        ...(responseObservationEnabled ? {
          responseObservation,
          responseStatus: responseObservation === null ? 'NOT_OBSERVED'
            : 'LOCAL_DECLARED_SUCCESS_RESPONSE_OBSERVED',
        } : {}),
      });
    } catch (error) {
      const code = known(error);
      if (code === undefined) holdCustody();
      throw failure(code ?? 'CUSTODY_OUTCOME_UNKNOWN');
    } finally {
      active = false;
      settleClose();
    }
  }

  function captureRecoveryKeys(raw, holdOnInvalid = true) {
    const captured = [];
    try {
      if (typeof raw !== 'object' || raw === null || IS_PROXY(raw) || IS_PROMISE(raw)
          || !ARRAY_IS_ARRAY(raw) || PROTOTYPE(raw) !== ARRAY_PROTOTYPE || !IS_FROZEN(raw)) {
        throw failure('INVALID_DATA');
      }
      const length = DESCRIPTOR(raw, 'length');
      if (!length || !HAS_OWN(length, 'value') || length.enumerable || length.writable
          || length.configurable || !IS_SAFE(length.value) || length.value < 0
          || IS(length.value, -0) || length.value > policy.maxRequests) {
        throw failure('INVALID_DATA');
      }
      const names = OWN_KEYS(raw);
      if (names.length !== length.value + 1 || names[length.value] !== 'length') {
        throw failure('INVALID_DATA');
      }
      let prior = null;
      for (let index = 0; index < length.value; index++) {
        if (names[index] !== STRING(index)) throw failure('INVALID_DATA');
        const element = DESCRIPTOR(raw, names[index]);
        if (!element || !HAS_OWN(element, 'value') || !element.enumerable
            || element.writable || element.configurable) throw failure('INVALID_DATA');
        const value = element.value;
        if (typeof value !== 'object' || value === null || IS_PROXY(value) || IS_PROMISE(value)
            || PROTOTYPE(value) !== OBJECT_PROTOTYPE || !IS_FROZEN(value)) {
          throw failure('INVALID_DATA');
        }
        const fields = OWN_KEYS(value);
        if (fields.length !== 2 || fields[0] !== 'grantId' || fields[1] !== 'requestId') {
          throw failure('INVALID_DATA');
        }
        for (let field = 0; field < fields.length; field++) {
          const descriptor = DESCRIPTOR(value, fields[field]);
          if (!descriptor || !HAS_OWN(descriptor, 'value') || !descriptor.enumerable
              || descriptor.writable || descriptor.configurable) throw failure('INVALID_DATA');
        }
        const key = KEY(value);
        if (prior !== null && (prior.grantId > key.grantId
            || (prior.grantId === key.grantId && prior.requestId >= key.requestId))) {
          throw failure('INVALID_DATA');
        }
        captured[captured.length] = key;
        prior = key;
      }
    } catch {
      if (holdOnInvalid) holdCustody();
      throw failure('CUSTODY_OUTCOME_UNKNOWN');
    }
    return captured;
  }

  /**
   * V3-only scoped local snapshot, never journal completeness or send authority.
   * One logical recordReads increment denotes one full store catalog call,
   * including an empty result; existing action/intent counters are unchanged.
   * The optional capability is not required of older injected V3 stores.
   */
  function readOriginalRecoveryKeys() {
    if (closed) throw failure('CLOSED');
    if (active) throw failure('BUSY');
    if (arguments.length !== 0) throw failure('INVALID_INPUT');
    if (methods.listOriginalRequestKeys === null) throw failure('RECOVERY_KEYS_UNAVAILABLE');
    active = true;
    try {
      if (persistentCustody) refreshQuarantine();
      if (closed) throw failure('CLOSED');
      const current = currentFunding();
      if (closed) throw failure('CLOSED');
      const captured = captureRecoveryKeys(callStore('listOriginalRequestKeys', [], 'recordReads'));
      let latest;
      try {
        latest = currentFunding();
      } catch {
        holdCustody();
        throw failure('CUSTODY_OUTCOME_UNKNOWN');
      }
      if (!sameFunding(current, latest)) {
        holdCustody();
        throw failure('CUSTODY_OUTCOME_UNKNOWN');
      }
      if (closed) throw failure('CLOSED');
      const keys = [];
      for (let index = 0; index < captured.length; index++) {
        if (captured[index].grantId === selectedGrantId) keys[keys.length] = captured[index];
      }
      if (linkedRecovery) rememberCatalogKeys(keys);
      return FREEZE({
        grantId: selectedGrantId,
        keys: FREEZE(keys),
        funding: latest,
        uncertainty: FREEZE({
          custody: custodyUncertainty,
          submission: submissionUncertainty || hasPendingHistory(),
          undrained: unknownUndrained,
          declaredFundingAmbiguitySeen: fundingAmbiguityObserved,
        }),
        evidence: 'LOCAL_STORE_DECLARED_RECOVERY_KEYS',
        qualification: 'UNQUALIFIED',
        authority: 'NONE',
        serviceOutcome: 'NOT_ESTABLISHED',
        mayStartPayment: false,
        maySignPayment: false,
        mayDispatchService: false,
        deliveryConfirmed: false,
      });
    } catch (error) {
      const code = known(error);
      if (code === undefined) holdCustody();
      throw failure(code ?? 'CUSTODY_OUTCOME_UNKNOWN');
    } finally {
      active = false;
      settleClose();
    }
  }

  function snapshot(...args) {
    if (args.length !== 0) throw failure('INVALID_INPUT');
    return FREEZE({
      phase,
      closed,
      active,
      grantScoped: true,
      trackedRequests: entries.length,
      maxRequests: policy.maxRequests,
      drainStatus,
      closeOutcome,
      counts: FREEZE({ ...counts }),
      uncertainty: FREEZE({
        custody: custodyUncertainty,
        submission: submissionUncertainty,
        undrained: unknownUndrained,
        declaredFundingAmbiguitySeen: fundingAmbiguityObserved,
      }),
      qualification: 'DECLARED_CALLBACK_LIFECYCLE_ONLY',
      serviceOutcome: 'NOT_ESTABLISHED',
      durability: 'NOT_ESTABLISHED',
      recoveryAuthority: 'NONE',
      ...(persistentCustody ? { custodyQuarantine: FREEZE({
        status: quarantineStatus,
        writeAttempted: quarantineWriteAttempted,
        evidence: 'TRUSTED_STORE_QUARANTINE_INTERFACE',
        qualification: 'UNQUALIFIED',
        authority: 'NONE',
        mayStartPayment: false,
        maySignPayment: false,
        mayDispatchService: false,
      }) } : {}),
    });
  }

  function close(...args) {
    if (args.length !== 0) return rejected('INVALID_INPUT');
    if (closeCapability !== null) return closeCapability.promise;
    closed = true;
    closeCapability = capability();
    closeOutcome = 'WAITING';
    settleClose();
    return closeCapability.promise;
  }

  if (persistentCustody) refreshQuarantine();
  if (responseObservationEnabled && !held()) {
    try { refreshUnobservedDispatches(); }
    catch { holdCustody(); }
  }
  return FREEZE({
    ...(inspectionOnly ? {} : { submitOriginal: FREEZE(submitOriginal) }),
    readOriginal: FREEZE(readOriginal),
    readOriginalRecoveryState: FREEZE(readOriginalRecoveryState),
    ...(dispatchIntentEnabled ? { readOriginalRecoveryKeys: FREEZE(readOriginalRecoveryKeys) } : {}),
    snapshot: FREEZE(snapshot),
    close: FREEZE(close),
  });
}

function contains(values, value) {
  for (let index = 0; index < values.length; index++) {
    if (values[index] === value) return true;
  }
  return false;
}

function project(value, required, optional, picks) {
  if (typeof value !== 'object' || value === null || IS_PROXY(value)
      || PROTOTYPE(value) !== OBJECT_PROTOTYPE) throw failure('INVALID_DATA');
  const keys = OWN_KEYS(value);
  if (keys.length > 512 || keys.length < required.length
      || (optional !== null && keys.length > required.length + optional.length)) {
    throw failure('INVALID_DATA');
  }
  const result = {};
  for (let index = 0; index < keys.length; index++) {
    const key = keys[index];
    if (typeof key !== 'string'
        || (optional !== null && !contains(required, key) && !contains(optional, key))) {
      throw failure('INVALID_DATA');
    }
    const descriptor = DESCRIPTOR(value, key);
    if (descriptor === undefined || descriptor.enumerable !== true
        || !HAS_OWN(descriptor, 'value')) throw failure('INVALID_DATA');
    if (contains(picks, key)) result[key] = descriptor.value;
  }
  for (let index = 0; index < required.length; index++) {
    if (!contains(keys, required[index])) throw failure('INVALID_DATA');
  }
  return result;
}

function exact(value, fields) {
  return project(value, fields, [], fields);
}

function captureMethods(store, { dispatchIntentEnabled, persistentCustody, responseObservationEnabled,
  linkedRecovery, pairedHistory }) {
  if (typeof store !== 'object' || store === null || IS_PROXY(store)) {
    throw failure('INVALID_CONFIGURATION');
  }
  const found = { load: null, getOriginalRequest: null, retainOriginalRequest: null };
  let names = dispatchIntentEnabled
    ? [...STORE_METHODS, 'fenceOriginalDispatchIntent', 'getOriginalDispatchIntent',
      'listOriginalRequestKeys'] : STORE_METHODS;
  if (dispatchIntentEnabled) {
    found.fenceOriginalDispatchIntent = null;
    found.getOriginalDispatchIntent = null;
    found.listOriginalRequestKeys = null;
  }
  if (persistentCustody) {
    names = [...names, 'getOriginalRequestCustodyQuarantine', 'latchOriginalRequestCustodyQuarantine'];
    found.getOriginalRequestCustodyQuarantine = null;
    found.latchOriginalRequestCustodyQuarantine = null;
  }
  if (responseObservationEnabled) {
    names = [...names, ...RESPONSE_METHODS];
    for (const name of RESPONSE_METHODS) found[name] = null;
  }
  if (linkedRecovery) {
    names = [...names, 'getOriginalRecoverySnapshotV6', 'getOriginalSubmissionSnapshotV6',
      'retainNewOriginalRequestV6'];
    found.getOriginalRecoverySnapshotV6 = null;
    found.getOriginalSubmissionSnapshotV6 = null;
    found.retainNewOriginalRequestV6 = null;
  }
  if (pairedHistory) {
    names = [...names, 'loadWithOriginalRecoverySnapshotV6'];
    found.loadWithOriginalRecoverySnapshotV6 = null;
  }
  let current = store;
  let depth = 0;
  while (current !== null && depth < 8) {
    if (IS_PROXY(current)) throw failure('INVALID_CONFIGURATION');
    for (let index = 0; index < names.length; index++) {
      const name = names[index];
      if (found[name] !== null) continue;
      const descriptor = DESCRIPTOR(current, name);
      if (descriptor === undefined) continue;
      if (!HAS_OWN(descriptor, 'value') || typeof descriptor.value !== 'function'
          || IS_PROXY(descriptor.value)) {
        if (name === 'listOriginalRequestKeys') {
          // An unusable optional descriptor is not a callable DATA capability.
          // Block prototype fallback without invoking a getter/proxy/function.
          found[name] = false;
          continue;
        }
        throw failure('INVALID_CONFIGURATION');
      }
      found[name] = descriptor.value;
    }
    current = PROTOTYPE(current);
    depth++;
  }
  if (current !== null || found.load === null || found.getOriginalRequest === null
      || (pairedHistory && found.loadWithOriginalRecoverySnapshotV6 === null)
      || (linkedRecovery && (found.getOriginalRecoverySnapshotV6 === null
        || found.getOriginalSubmissionSnapshotV6 === null || found.retainNewOriginalRequestV6 === null))
      || found.retainOriginalRequest === null
      || (dispatchIntentEnabled && (found.fenceOriginalDispatchIntent === null
        || found.getOriginalDispatchIntent === null))
      || (persistentCustody && (found.getOriginalRequestCustodyQuarantine === null
        || found.latchOriginalRequestCustodyQuarantine === null))) throw failure('INVALID_CONFIGURATION');
  if (responseObservationEnabled) {
    for (const name of RESPONSE_METHODS) {
      if (found[name] === null) throw failure('INVALID_CONFIGURATION');
    }
  }
  if (dispatchIntentEnabled && found.listOriginalRequestKeys === false) {
    found.listOriginalRequestKeys = null;
  }
  return FREEZE(found);
}

function responseSuccessCode(value) {
  bounded(value, 512);
  const parsed = exact(JSON_PARSE(value), ['ok', 'resultCode']);
  const result = KEY({ grantId: 'result', requestId: parsed.resultCode });
  if (parsed.ok !== true
      || STRINGIFY({ ok: true, resultCode: result.requestId }) !== value) throw failure('INVALID_DATA');
  return result.requestId;
}

function responseDigest(domain, value) {
  return 'sha256:' + CREATE_HASH('sha256').update(domain).update('\0').update(value).digest('hex');
}

function bounded(value, limit) {
  if (typeof value !== 'string' || value.length === 0 || value.length > limit
      || APPLY(BYTE_LENGTH, Buffer, [value, 'utf8']) > limit) {
    throw failure('INVALID_DATA');
  }
}

function safePromise(value) {
  try {
    if (typeof value !== 'object' || value === null || IS_PROXY(value)
        || !IS_PROMISE(value) || PROTOTYPE(value) !== PROMISE_PROTOTYPE) return false;
    const ownConstructor = DESCRIPTOR(value, 'constructor');
    if (ownConstructor !== undefined
        && (!HAS_OWN(ownConstructor, 'value') || ownConstructor.value !== NativePromise)) {
      return false;
    }
    const constructor = DESCRIPTOR(PROMISE_PROTOTYPE, 'constructor');
    if (!constructor || !HAS_OWN(constructor, 'value')
        || constructor.value !== NativePromise) return false;
    const species = DESCRIPTOR(NativePromise, SPECIES);
    if (!species || !NATIVE_SPECIES) return false;
    if (HAS_OWN(NATIVE_SPECIES, 'value')) {
      return HAS_OWN(species, 'value') && species.value === NATIVE_SPECIES.value;
    }
    return !HAS_OWN(species, 'value') && species.get === NATIVE_SPECIES.get
      && species.set === NATIVE_SPECIES.set;
  } catch {
    return false;
  }
}

function observeStorePromise(value) {
  if (!safePromise(value)) return;
  try {
    // Only observe supported native Promises; preserve the identical raw value
    // for synchronous validation. Neither reaction forwards values or reasons.
    APPLY(THEN, value, [() => undefined, () => undefined]);
  } catch {
    // Native/global observation faults remain unqualified. No async store
    // acceptance, successful outcome, resumption, cleanup or retry is inferred.
  }
}

function capability() {
  let resolve, reject;
  const promise = new NativePromise((yes, no) => { resolve = yes; reject = no; });
  return FREEZE({ promise, resolve, reject });
}

function rejected(code) {
  const result = capability();
  result.reject(failure(code));
  return result.promise;
}

function failure(suffix) {
  const code = PREFIX + suffix;
  const error = new TYPE_ERROR(code);
  DEFINE(error, 'code', { value: code, enumerable: true });
  DEFINE(error, 'stack', {
    value: 'TypeError: ' + code,
    enumerable: false,
    writable: false,
    configurable: false,
  });
  FREEZE(error);
  APPLY(WEAK_SET, ERROR_CODES, [error, suffix]);
  return error;
}

function known(error) {
  return APPLY(WEAK_GET, ERROR_CODES, [error]);
}
