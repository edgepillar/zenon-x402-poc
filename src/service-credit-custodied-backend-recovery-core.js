import { Buffer } from 'node:buffer';
import { types as utilTypes } from 'node:util';
import {
  snapshotOriginalServiceRequestCustodyKey,
  serializeOriginalServiceRequestCustody,
  serializeOriginalServiceDispatchIntent,
} from './service-credit-original-request-custody-contract.js';
import { encodeOriginalPaymentCheckpoint } from './service-credit-pilot-original-payment-checkpoint.js';

const APPLY = Reflect.apply;
const FREEZE = Object.freeze;
const DEFINE = Object.defineProperty;
const NativePromise = Promise;
const BYTE_LENGTH = Buffer.byteLength;
const PARSE = JSON.parse;
const STRINGIFY = JSON.stringify;
const KEY = snapshotOriginalServiceRequestCustodyKey;
const SERIALIZE = serializeOriginalServiceRequestCustody;
const SERIALIZE_INTENT = serializeOriginalServiceDispatchIntent;
const CHECKPOINT_TEXT = encodeOriginalPaymentCheckpoint;
const EXACT_CHECKPOINT_READERS = new WeakMap();
const CLOSE_PROMISE_PROTOTYPE = NativePromise.prototype;
const CLOSE_DESCRIPTOR = Object.getOwnPropertyDescriptor;
const CLOSE_PROTOTYPE = Object.getPrototypeOf;
const CLOSE_NAMES = Object.getOwnPropertyNames;
const CLOSE_OWN = Object.hasOwn;
const CLOSE_KEYS = Reflect.ownKeys;
const CLOSE_IS_PROMISE = utilTypes.isPromise;
const CLOSE_IS_PROXY = utilTypes.isProxy;
const CLOSE_THEN = CLOSE_DESCRIPTOR(CLOSE_PROMISE_PROTOTYPE, 'then');
const CLOSE_CONSTRUCTOR = CLOSE_DESCRIPTOR(CLOSE_PROMISE_PROTOTYPE, 'constructor');
const CLOSE_SPECIES = CLOSE_DESCRIPTOR(NativePromise, Symbol.species);

function sameCloseDescriptor(left, right) {
  if (left === undefined || right === undefined) return false;
  const leftKeys = CLOSE_KEYS(left), rightKeys = CLOSE_KEYS(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (let index = 0; index < rightKeys.length; index++) {
    const key = rightKeys[index];
    if (!CLOSE_OWN(left, key) || left[key] !== right[key]) return false;
  }
  return true;
}

function isSynchronousRecord(receipt) {
  return receipt !== null && typeof receipt === 'object' && !CLOSE_IS_PROXY(receipt)
    && !CLOSE_IS_PROMISE(receipt) && CLOSE_PROTOTYPE(receipt) === Object.prototype
    && CLOSE_DESCRIPTOR(receipt, 'then') === undefined
    && CLOSE_DESCRIPTOR(Object.prototype, 'then') === undefined;
}

function recordStatus(receipt) {
  if (!isSynchronousRecord(receipt)) return null;
  const status = CLOSE_DESCRIPTOR(receipt, 'status');
  return status?.enumerable === true && CLOSE_OWN(status, 'value')
    && typeof status.value === 'string' && status.value.length > 0 ? status.value : null;
}

// Retain uncertain read and close receipts. Observe a supported genuine
// promise without allowing a late settlement to confirm the operation.
function observeUnconfirmedReceipt(value) {
  try {
    if (CLOSE_IS_PROXY(value) || !CLOSE_IS_PROMISE(value)
        || CLOSE_PROTOTYPE(value) !== CLOSE_PROMISE_PROTOTYPE
        || CLOSE_DESCRIPTOR(Object.prototype, 'then') !== undefined
        || CLOSE_DESCRIPTOR(Object.prototype, 'toJSON') !== undefined
        || !sameCloseDescriptor(CLOSE_DESCRIPTOR(CLOSE_PROMISE_PROTOTYPE, 'then'), CLOSE_THEN)
        || !sameCloseDescriptor(CLOSE_DESCRIPTOR(CLOSE_PROMISE_PROTOTYPE, 'constructor'), CLOSE_CONSTRUCTOR)
        || !sameCloseDescriptor(CLOSE_DESCRIPTOR(NativePromise, Symbol.species), CLOSE_SPECIES)) return;
    // These arrays come from captured intrinsics. Do not look up mutable array
    // methods after a borrowed stop callback has had an opportunity to change
    // the realm; that lookup could itself enter an unrelated callback or make
    // a changed promise descriptor appear supported.
    const names = CLOSE_NAMES(value);
    for (let index = 0; index < names.length; index++) {
      if (names[index] !== 'constructor') return;
    }
    const constructor = CLOSE_DESCRIPTOR(value, 'constructor');
    if (constructor !== undefined && (!CLOSE_OWN(constructor, 'value') || constructor.value !== NativePromise)) return;
    const ignored = APPLY(CLOSE_THEN.value, value, [() => {}, () => {}]);
    APPLY(CLOSE_THEN.value, ignored, [() => {}, () => {}]);
  } catch {}
}

/**
 * Internal connection for already captured private child capabilities.
 * This module acquires no payer/backend, SQL store, transport or grant.
 * The native bindings retain their exact acquisition and ownership contracts.
 * Mocked capability DATA tests do not qualify those native contracts.
 */
function failure(suffix) {
  const code = `SERVICE_CREDIT_CUSTODIED_BACKEND_RECOVERY_${suffix}`;
  const error = new TypeError(code);
  DEFINE(error, 'code', { value: code, enumerable: true });
  DEFINE(error, 'stack', { value: `TypeError: ${code}` });
  return FREEZE(error);
}

function rejected(suffix) {
  return new NativePromise((resolve, reject) => { reject(failure(suffix)); });
}

function intentText(state) {
  return state.dispatchIntent === null ? null : SERIALIZE_INTENT(state.dispatchIntent);
}

function view(status, local = null, backend = null) {
  return FREEZE({
    recoveryVersion: 1,
    status,
    local,
    backend,
    authority: 'NONE',
    mayStartPayment: false,
    maySignPayment: false,
    mayDispatchService: false,
    deliveryConfirmed: false,
    serviceDelivery: 'NOT_ESTABLISHED',
    currentAuthority: 'NOT_ESTABLISHED',
    nextStep: 'RECONCILIATION_REQUIRED',
  });
}

export function hasServiceCreditExactOriginalBackendRecoveryReader(connection) {
  return EXACT_CHECKPOINT_READERS.has(connection);
}

/** Match both sides of a branded V6 no-dispatch query to independently
 * retained bytes. The backend connection never exposes these witnesses. */
export function readServiceCreditExactOriginalBackendRecoveryState(connection, key, authorizationHeader, expectedPins, serializedCheckpoint) {
  if (arguments.length !== 5 || typeof serializedCheckpoint !== 'string' || serializedCheckpoint.length === 0
      || APPLY(BYTE_LENGTH, Buffer, [serializedCheckpoint, 'utf8']) > 32768) throw failure('INVALID_INPUT');
  const read = EXACT_CHECKPOINT_READERS.get(connection);
  if (read === undefined) throw failure('EXACT_CHECKPOINT_CONNECTION_REQUIRED');
  return read(key, authorizationHeader, expectedPins, serializedCheckpoint);
}

export function createServiceCreditCustodiedBackendRecoveryCore(client, backend, selectedGrantId, storeOwnership, serviceDispatchEnabled = false,
  responseObservationEnabled = false, originalPaymentCheckpointEnabled = false, pairedHistory = false) {
  const PAIRED_READ = pairedHistory ? CLOSE_DESCRIPTOR(client, 'readOriginalRecoveryStateAtCheckpoint')?.value : null;
  if (pairedHistory && (serviceDispatchEnabled || !responseObservationEnabled || !originalPaymentCheckpointEnabled
      || typeof PAIRED_READ !== 'function' || CLOSE_IS_PROXY(PAIRED_READ))) throw failure('INVALID_INPUT');
  const LOCAL_READ = client.readOriginalRecoveryState;
  const LOCAL_CLOSE = client.close;
  const LOCAL_SNAPSHOT = client.snapshot;
  const BACKEND_READ = backend.readExactOriginal;
  const BACKEND_CLOSE = backend.close;
  const LOCAL_ORIGINAL = client.readOriginal;
  const LOCAL_KEYS = client.readOriginalRecoveryKeys;
  const LOCAL_SUBMIT = serviceDispatchEnabled ? client.submitOriginal : null;
  const LOCAL_CHECKPOINT = originalPaymentCheckpointEnabled ? client.readOriginalPaymentCheckpoint : null;
  client = null;
  backend = null;
  let closed = false, reading = false, unavailable = false, readCompletionUnknown = false;
  let closeRequested = false, closeComplete = false, closeFailed = false, closeFailure;
  let closeReceipt;
  const closeFailures = { backend: null, local: null, reentry: null };
  function rememberCloseFailure(owner, value, receipt = value) {
    unavailable = true;
    if (closeFailures[owner] === null) closeFailures[owner] = FREEZE({ value: receipt });
    if (!closeFailed) { closeFailed = true; closeFailure = value; }
    observeUnconfirmedReceipt(receipt);
  }

  function refuseUnjoinedRead(owner, receipt) {
    readCompletionUnknown = true;
    const error = failure(owner === 'local' ? 'LOCAL_READ_UNCONFIRMED' : 'BACKEND_READ_UNCONFIRMED');
    rememberCloseFailure(owner, error, receipt);
    throw error;
  }

  function readLocalRecord(read, input) {
    const receipt = read(input);
    if (receipt !== null && !isSynchronousRecord(receipt)) refuseUnjoinedRead('local', receipt);
    return receipt;
  }

  // Exact reads on this connection share one stopped payer. Independent
  // checkpoint bytes do not bind the payer revision or its ambiguity latch.
  // Retain only the six scalar fields, never a proof, checkpoint or result.
  let stoppedFunding = null;
  function requireStoppedFunding(funding) {
    const { revision, status, ambiguityLatched, paymentHash, network, fundingResourceUrl } = funding;
    if (!Number.isSafeInteger(revision) || revision < 1 || typeof ambiguityLatched !== 'boolean'
        || !['PREPARED', 'ATTEMPT_FENCED', 'OUTCOME_UNKNOWN', 'BOUND', 'PAYMENT_REJECTED', 'PAYMENT_CONFLICT'].includes(status)
        // Match the payer store even on the first read. BOUND and
        // ATTEMPT_FENCED may carry ambiguity from a previous attempt.
        || (status === 'OUTCOME_UNKNOWN' && !ambiguityLatched)
        || (ambiguityLatched && ['PREPARED', 'PAYMENT_REJECTED', 'PAYMENT_CONFLICT'].includes(status))) {
      throw failure('CLIENT_BINDING_CHANGED');
    }
    if (stoppedFunding === null) {
      stoppedFunding = { revision, status, ambiguityLatched, paymentHash, network, fundingResourceUrl };
    } else if (revision !== stoppedFunding.revision || status !== stoppedFunding.status
        || ambiguityLatched !== stoppedFunding.ambiguityLatched || paymentHash !== stoppedFunding.paymentHash
        || network !== stoppedFunding.network || fundingResourceUrl !== stoppedFunding.fundingResourceUrl) {
      throw failure('CLIENT_BINDING_CHANGED');
    }
  }

  function readBackendRecoveryState(keyValue, authorizationHeader, expectedPins, exactCheckpoint, actualArity) {
    if (closed) throw failure('CLOSED');
    if (reading) throw failure('BUSY');
    if (unavailable) throw failure('UNAVAILABLE');
    if (LOCAL_SUBMIT !== null) {
      let active;
      try { active = LOCAL_SNAPSHOT().client.owner.active; }
      catch { unavailable = true; throw failure('UNAVAILABLE'); }
      if (closed) throw failure('CLOSED');
      if (active === true) throw failure('BUSY');
      if (active !== false) { unavailable = true; throw failure('UNAVAILABLE'); }
    }
    if (actualArity !== (originalPaymentCheckpointEnabled ? 3 : 2)
        || (originalPaymentCheckpointEnabled && expectedPins === undefined)
        || typeof authorizationHeader !== 'string'
        || authorizationHeader.length === 0 || authorizationHeader.length > 1024
        || APPLY(BYTE_LENGTH, Buffer, [authorizationHeader, 'utf8']) > 1024) {
      throw failure('INVALID_INPUT');
    }
    let key = KEY(keyValue);
    if (key.grantId !== selectedGrantId) throw failure('FOREIGN_GRANT');
    reading = true;
    let before = null, after = null, expected = null, envelope = null;
    let checkpoint = null, checkpointText = null, checkpointPins = null;
    const paired = PAIRED_READ !== null && exactCheckpoint !== null;
    function readState() {
      if (!paired) return readLocalRecord(LOCAL_READ, key);
      const pair = PAIRED_READ(key, checkpointPins ?? expectedPins);
      if (!isSynchronousRecord(pair)) refuseUnjoinedRead('local', pair);
      const stored = CLOSE_DESCRIPTOR(pair, 'checkpoint')?.value;
      const state = CLOSE_DESCRIPTOR(pair, 'state')?.value;
      if (!isSynchronousRecord(stored)) refuseUnjoinedRead('local', stored);
      if (state !== null && !isSynchronousRecord(state)) refuseUnjoinedRead('local', state);
      if (CHECKPOINT_TEXT(stored) !== exactCheckpoint) throw failure('ORIGINAL_PAYMENT_CHECKPOINT_CHANGED');
      checkpointPins ??= FREEZE({ binding: stored.binding, digests: stored.digests });
      return state;
    }
    try {
      if (originalPaymentCheckpointEnabled && !paired) {
        checkpoint = readLocalRecord(LOCAL_CHECKPOINT, expectedPins);
        // Child reads can synchronously close this connection.
        if (closed) throw failure('CLOSED');
        if (checkpoint === null) throw failure('ORIGINAL_PAYMENT_CHECKPOINT_UNAVAILABLE');
        checkpointText = CHECKPOINT_TEXT(checkpoint);
        if (exactCheckpoint !== null && checkpointText !== exactCheckpoint) throw failure('ORIGINAL_PAYMENT_CHECKPOINT_CHANGED');
        // The first read matched the caller's independent pins. Its frozen
        // binding/digests are now this query's fixed witness, not mutable pins
        // borrowed from the backend callback or a new trust root from the DB.
        checkpointPins = FREEZE({ binding: checkpoint.binding, digests: checkpoint.digests });
        checkpoint = null;
      }
      before = readState();
      if (closed) throw failure('CLOSED');
      if (before === null) {
        // The exact-byte product lane still closes its witness around an
        // absent-original observation, even though no backend query is made.
        if (exactCheckpoint !== null) {
          if (!paired) {
            checkpoint = readLocalRecord(LOCAL_CHECKPOINT, checkpointPins);
            if (closed) throw failure('CLOSED');
            if (checkpoint === null || CHECKPOINT_TEXT(checkpoint) !== checkpointText) {
              throw failure('ORIGINAL_PAYMENT_CHECKPOINT_CHANGED');
            }
            checkpoint = null;
          }
          const rechecked = readState();
          if (closed) throw failure('CLOSED');
          if (rechecked !== null) throw failure('CLIENT_BINDING_CHANGED');
        }
        return view('CLIENT_ORIGINAL_NOT_RECORDED');
      }
      const originalText = SERIALIZE(before.original);
      const original = PARSE(originalText);
      if (original.grantId !== key.grantId || original.requestId !== key.requestId) {
        throw failure('CLIENT_BINDING_CHANGED');
      }
      const fundingText = STRINGIFY(before.funding);
      if (checkpointPins !== null) {
        // Compare the same funding snapshot used by the post-read check.
        // Stable grant and request IDs alone do not identify the payment.
        const funding = fundingText === undefined ? null : PARSE(fundingText);
        if (funding === null || original.paymentHash !== checkpointPins.binding.paymentHash
            || funding.paymentHash !== original.paymentHash
            || funding.network !== original.network
            || funding.fundingResourceUrl !== original.fundingResourceUrl) {
          throw failure('CLIENT_BINDING_CHANGED');
        }
        if (exactCheckpoint !== null) requireStoppedFunding(funding);
      }
      expected = PARSE(original.originalRequestJson);
      const uncertaintyText = STRINGIFY(before.uncertainty);
      const dispatchText = intentText(before);
      const responseText = responseObservationEnabled ? STRINGIFY(before.responseObservation) : null;
      const responseStatus = responseObservationEnabled ? before.responseStatus : null;
      envelope = FREEZE({ url: '/service-credit/v1/execute', method: 'POST',
        rawHeaders: FREEZE(['Authorization', authorizationHeader]) });
      const observed = BACKEND_READ(envelope, expected);
      const status = recordStatus(observed);
      if (status === null) refuseUnjoinedRead('backend', observed);
      if (closed) throw failure('CLOSED');
      after = readState();
      if (closed) throw failure('CLOSED');
      if (originalPaymentCheckpointEnabled && !paired) {
        checkpoint = readLocalRecord(LOCAL_CHECKPOINT, checkpointPins);
        if (checkpoint === null || CHECKPOINT_TEXT(checkpoint) !== checkpointText) {
          throw failure('ORIGINAL_PAYMENT_CHECKPOINT_CHANGED');
        }
        if (closed) throw failure('CLOSED');
        checkpoint = null;
      }
      if (after === null || SERIALIZE(after.original) !== originalText
          || STRINGIFY(after.funding) !== fundingText || STRINGIFY(after.uncertainty) !== uncertaintyText
          || intentText(after) !== dispatchText
          || (responseObservationEnabled && (STRINGIFY(after.responseObservation) !== responseText
            || after.responseStatus !== responseStatus))) {
        throw failure('CLIENT_BINDING_CHANGED');
      }
      if (recordStatus(observed) !== status) throw failure('BACKEND_OUTCOME_CHANGED');
      const uncertain = after.funding.status !== 'BOUND' || after.funding.ambiguityLatched
        || after.uncertainty.custody || after.uncertainty.submission || after.uncertainty.undrained
        || after.uncertainty.declaredFundingAmbiguitySeen
        || after.dispatchIntent !== null;
      if (status === 'UNAVAILABLE' || status === 'CLOSED') unavailable = true;
      return view(uncertain ? 'CLIENT_RECONCILIATION_REQUIRED' : status, after, observed);
    } catch (error) {
      if (closed) throw failure('CLOSED');
      unavailable = true;
      // Preserve the actual client's fixed read error instead of retrying it.
      throw error;
    } finally {
      reading = false;
      key = null;
      keyValue = null;
      authorizationHeader = null;
      before = null;
      after = null;
      expected = null;
      envelope = null;
      checkpoint = null;
      checkpointText = null;
      checkpointPins = null;
    }
  }
  const readOriginalBackendRecoveryState = FREEZE(function readOriginalBackendRecoveryState(keyValue, authorizationHeader) {
    return readBackendRecoveryState(keyValue, authorizationHeader, arguments[2], null, arguments.length);
  });
  const readOriginalPaymentCheckpoint = LOCAL_CHECKPOINT === null ? null
    : FREEZE(function readOriginalPaymentCheckpoint(expectedPins) {
      if (arguments.length !== 1) throw failure('INVALID_INPUT');
      if (closed) throw failure('CLOSED');
      if (reading) throw failure('BUSY');
      if (readCompletionUnknown) throw failure('UNAVAILABLE');
      // The standalone read joins the same synchronous admission fence.
      reading = true;
      try {
        const value = readLocalRecord(LOCAL_CHECKPOINT, expectedPins);
        if (closed) throw failure('CLOSED');
        return value;
      } catch (error) {
        if (closed) throw failure('CLOSED');
        throw error;
      } finally {
        reading = false;
        expectedPins = null;
      }
    });
  const submitOriginal = LOCAL_SUBMIT === null ? null : FREEZE(function submitOriginal(...args) {
    if (args.length !== 1) return rejected('INVALID_INPUT');
    if (closed) return rejected('CLOSED');
    if (reading) return rejected('BUSY');
    if (unavailable) return rejected('UNAVAILABLE');
    return LOCAL_SUBMIT(args[0]);
  });
  const close = FREEZE(function close(...args) {
    if (args.length !== 0) {
      if (readCompletionUnknown && closeFailures.local !== null) throw closeFailure;
      return APPLY(LOCAL_CLOSE, undefined, args);
    }
    if (closeRequested) {
      if (!closeComplete && !closeFailed) rememberCloseFailure('reentry', failure('CLOSE_REENTRY'));
      if (closeFailed) throw closeFailure;
      return closeReceipt;
    }
    // Cache entry and revoke reads before either borrowed stop can reenter.
    // The backend reader is borrowed; its refusal cannot suppress the same
    // known client's cleanup, authorize another stop or repair a prior failure.
    closeRequested = true;
    closed = true;
    stoppedFunding = null;
    // A read without a synchronous receipt can still borrow its owner.
    if (closeFailures.backend === null) {
      try {
        const receipt = BACKEND_CLOSE();
        if (receipt !== undefined && recordStatus(receipt) !== 'CLOSED') {
          rememberCloseFailure('backend', failure('BACKEND_CLOSE_UNCONFIRMED'), receipt);
        }
      } catch (value) { rememberCloseFailure('backend', value); }
    }
    if (closeFailures.local === null) {
      try { closeReceipt = LOCAL_CLOSE(); } catch (value) { rememberCloseFailure('local', value); }
    }
    closeComplete = true;
    if (closeFailed) {
      observeUnconfirmedReceipt(closeReceipt);
      throw closeFailure;
    }
    return closeReceipt;
  });
  const snapshot = FREEZE(function snapshot() {
    if (arguments.length !== 0) throw failure('INVALID_INPUT');
    return FREEZE({ client: LOCAL_SNAPSHOT(), closed, reading, unavailable,
      storeOwnership, authority: 'NONE', serviceDelivery: 'NOT_ESTABLISHED',
      ...(readCompletionUnknown ? { readCompletionUnknown: true } : {}),
      ...(LOCAL_SUBMIT === null ? {} : { serviceDispatchCapability: 'EXPLICIT_CALLER_TRANSPORT_ONLY' }) });
  });
  const consumer = FREEZE({
    ...(LOCAL_SUBMIT === null ? {} : { submitOriginal }),
    readOriginal: LOCAL_ORIGINAL,
    readOriginalRecoveryState: LOCAL_READ,
    readOriginalRecoveryKeys: LOCAL_KEYS,
    readOriginalBackendRecoveryState,
    ...(LOCAL_CHECKPOINT === null ? {} : { readOriginalPaymentCheckpoint }),
    snapshot,
    close,
  });
  if (LOCAL_CHECKPOINT !== null && LOCAL_SUBMIT === null) {
    EXACT_CHECKPOINT_READERS.set(consumer, FREEZE(function exactCheckpointRead(key, proof, pins, bytes) {
      return readBackendRecoveryState(key, proof, pins, bytes, 3);
    }));
  }
  return consumer;
}
