import { EventEmitter } from 'node:events';
import { OutgoingMessage } from 'node:http';
import { isIP } from 'node:net';
import { types as utilTypes } from 'node:util';
import { captureServiceCreditBoundedHttpsIngressLimits } from './service-credit-bounded-https-ingress-limits.js';
import { captureOriginalFundingGrantSelectedRoute, captureOriginalFundingGrantHttpsRequest } from './service-credit-original-grant-http-binding.js';
import { captureIssuedFundingGrantRoutes, captureIssuedFundingGrantRequest } from './x402-issued-funding-grant-request-binding.js';
import {
  captureOfficialUpfrontHttpsRoute,
  captureOfficialUpfrontHttpsRequest,
} from './x402-official-https-request-binding.js';

const NATIVE_ARRAY = Array;
const ARRAY_IS_ARRAY = NATIVE_ARRAY.isArray;
const ARRAY_PROTOTYPE = NATIVE_ARRAY.prototype;
const NATIVE_BUFFER = Buffer;
const BUFFER_BYTE_LENGTH = NATIVE_BUFFER.byteLength;
const BUFFER_FROM = NATIVE_BUFFER.from;
const NATIVE_NUMBER = Number;
const NUMBER_IS_SAFE_INTEGER = NATIVE_NUMBER.isSafeInteger;
const NUMBER_MAX_SAFE_INTEGER = NATIVE_NUMBER.MAX_SAFE_INTEGER;
const NATIVE_OBJECT = Object;
const OBJECT_CREATE = NATIVE_OBJECT.create;
const OBJECT_DEFINE_PROPERTY = NATIVE_OBJECT.defineProperty;
const OBJECT_FREEZE = NATIVE_OBJECT.freeze;
const OBJECT_HAS_OWN = NATIVE_OBJECT.hasOwn;
const OBJECT_IS_EXTENSIBLE = NATIVE_OBJECT.isExtensible;
const OBJECT_IS_FROZEN = NATIVE_OBJECT.isFrozen;
const OBJECT_PROTOTYPE = NATIVE_OBJECT.prototype;
const EVENT_EMITTER_ON = EventEmitter.prototype.on;
const EVENT_EMITTER_REMOVE_LISTENER = EventEmitter.prototype.removeListener;
const NATIVE_PROMISE = Promise;
const NATIVE_REFLECT = Reflect;
const REFLECT_APPLY = NATIVE_REFLECT.apply;
const REFLECT_GET_OWN_PROPERTY_DESCRIPTOR = NATIVE_REFLECT.getOwnPropertyDescriptor;
const REFLECT_GET_PROTOTYPE_OF = NATIVE_REFLECT.getPrototypeOf;
const REFLECT_OWN_KEYS = NATIVE_REFLECT.ownKeys;
const OUTGOING_MESSAGE_PROTOTYPE = OutgoingMessage.prototype;
const OUTGOING_MESSAGE_HEADERS_SENT_DESCRIPTOR = OBJECT_FREEZE(REFLECT_APPLY(
  REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
  NATIVE_REFLECT,
  [OUTGOING_MESSAGE_PROTOTYPE, 'headersSent'],
));
const OUTGOING_MESSAGE_WRITABLE_ENDED_DESCRIPTOR = OBJECT_FREEZE(REFLECT_APPLY(
  REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
  NATIVE_REFLECT,
  [OUTGOING_MESSAGE_PROTOTYPE, 'writableEnded'],
));
const NATIVE_REGEXP = RegExp;
const REGEXP_EXEC = NATIVE_REGEXP.prototype.exec;
const NATIVE_SET = Set;
const NATIVE_MAP = Map;
const NATIVE_WEAK_MAP = WeakMap;
const NATIVE_WEAK_SET = WeakSet;
const SET_ADD = NATIVE_SET.prototype.add;
const SET_DELETE = NATIVE_SET.prototype.delete;
const SET_HAS = NATIVE_SET.prototype.has;
const SET_SIZE_GETTER = REFLECT_APPLY(
  REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
  NATIVE_REFLECT,
  [NATIVE_SET.prototype, 'size'],
).get;
const SET_VALUES = NATIVE_SET.prototype.values;
const SET_ITERATOR_PROTOTYPE = REFLECT_APPLY(
  REFLECT_GET_PROTOTYPE_OF,
  NATIVE_REFLECT,
  [REFLECT_APPLY(SET_VALUES, new NATIVE_SET(), [])],
);
const SET_ITERATOR_NEXT = REFLECT_APPLY(
  REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
  NATIVE_REFLECT,
  [SET_ITERATOR_PROTOTYPE, 'next'],
).value;
const MAP_DELETE = NATIVE_MAP.prototype.delete;
const MAP_GET = NATIVE_MAP.prototype.get;
const MAP_HAS = NATIVE_MAP.prototype.has;
const MAP_SET = NATIVE_MAP.prototype.set;
const MAP_SIZE_GETTER = REFLECT_APPLY(
  REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
  NATIVE_REFLECT,
  [NATIVE_MAP.prototype, 'size'],
).get;
const MAP_VALUES = NATIVE_MAP.prototype.values;
const MAP_ITERATOR_PROTOTYPE = REFLECT_APPLY(
  REFLECT_GET_PROTOTYPE_OF,
  NATIVE_REFLECT,
  [REFLECT_APPLY(MAP_VALUES, new NATIVE_MAP(), [])],
);
const MAP_ITERATOR_NEXT = REFLECT_APPLY(
  REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
  NATIVE_REFLECT,
  [MAP_ITERATOR_PROTOTYPE, 'next'],
).value;
const WEAK_MAP_DELETE = NATIVE_WEAK_MAP.prototype.delete;
const WEAK_MAP_GET = NATIVE_WEAK_MAP.prototype.get;
const WEAK_MAP_SET = NATIVE_WEAK_MAP.prototype.set;
const WEAK_SET_ADD = NATIVE_WEAK_SET.prototype.add;
const WEAK_SET_HAS = NATIVE_WEAK_SET.prototype.has;
const NATIVE_STRING = String;
const STRING_FROM = NATIVE_STRING;
const STRING_TO_LOWER_CASE = NATIVE_STRING.prototype.toLowerCase;
const NATIVE_SYMBOL = Symbol;
const NATIVE_TYPE_ERROR = TypeError;
const NATIVE_URL = URL;
const IS_IP = isIP;
const IS_PROXY = utilTypes.isProxy;
const INERT_CALLBACK_DISPATCH = OBJECT_FREEZE({});

function setAdd(collection, value) {
  return REFLECT_APPLY(SET_ADD, collection, [value]);
}

function setDelete(collection, value) {
  return REFLECT_APPLY(SET_DELETE, collection, [value]);
}

function setHas(collection, value) {
  return REFLECT_APPLY(SET_HAS, collection, [value]);
}

function setSize(collection) {
  return REFLECT_APPLY(SET_SIZE_GETTER, collection, []);
}

function mapDelete(collection, key) {
  return REFLECT_APPLY(MAP_DELETE, collection, [key]);
}

function mapGet(collection, key) {
  return REFLECT_APPLY(MAP_GET, collection, [key]);
}

function mapHas(collection, key) {
  return REFLECT_APPLY(MAP_HAS, collection, [key]);
}

function mapSet(collection, key, value) {
  return REFLECT_APPLY(MAP_SET, collection, [key, value]);
}

function mapSize(collection) {
  return REFLECT_APPLY(MAP_SIZE_GETTER, collection, []);
}

function weakMapGet(collection, key) {
  return REFLECT_APPLY(WEAK_MAP_GET, collection, [key]);
}

function weakMapDelete(collection, key) {
  return REFLECT_APPLY(WEAK_MAP_DELETE, collection, [key]);
}

function weakMapSet(collection, key, value) {
  return REFLECT_APPLY(WEAK_MAP_SET, collection, [key, value]);
}

function snapshotSetValues(collection) {
  const snapshot = [];
  const iterator = REFLECT_APPLY(SET_VALUES, collection, []);
  while (true) {
    const step = REFLECT_APPLY(SET_ITERATOR_NEXT, iterator, []);
    if (step.done) return snapshot;
    snapshot[snapshot.length] = step.value;
  }
}

function snapshotMapValues(collection) {
  const snapshot = [];
  const iterator = REFLECT_APPLY(MAP_VALUES, collection, []);
  while (true) {
    const step = REFLECT_APPLY(MAP_ITERATOR_NEXT, iterator, []);
    if (step.done) return snapshot;
    snapshot[snapshot.length] = step.value;
  }
}

function invokeOperationCompletion(cell, clean) {
  const dispatch = cell.dispatch;
  if (dispatch === null) return;
  if (!cell.callReturned) {
    if (cell.pending === null) cell.pending = clean;
    else if (cell.pending !== clean) cell.conflicted = true;
    return;
  }
  if (!cell.settled) {
    cell.settled = true;
    cell.result = clean;
    REFLECT_APPLY(dispatch.settle, undefined, [clean]);
    return;
  }
  if (cell.result !== clean && !cell.conflictReported) {
    cell.conflictReported = true;
    REFLECT_APPLY(dispatch.conflict, undefined, []);
  }
}

function createOperationCompletion(dispatch) {
  const cell = {
    dispatch,
    capability: null,
    callReturned: false,
    pending: null,
    conflicted: false,
    settled: false,
    result: null,
    conflictReported: false,
  };
  const success = OBJECT_FREEZE(() => {
    invokeOperationCompletion(cell, true);
  });
  const failure = OBJECT_FREEZE(() => {
    invokeOperationCompletion(cell, false);
  });
  cell.capability = OBJECT_FREEZE({ success, failure });
  return cell;
}

function finishOperationCall(cell, returnedNormally, returnedValue) {
  const dispatch = cell.dispatch;
  if (dispatch === null) return;
  cell.callReturned = true;
  if (!returnedNormally || returnedValue !== undefined) {
    cell.pending = null;
    cell.conflicted = false;
    cell.settled = true;
    cell.result = false;
    REFLECT_APPLY(dispatch.violation, undefined, []);
    return;
  }
  if (cell.conflicted) {
    cell.pending = null;
    cell.settled = true;
    cell.result = false;
    cell.conflictReported = true;
    REFLECT_APPLY(dispatch.conflict, undefined, []);
    return;
  }
  if (cell.pending !== null) {
    const clean = cell.pending;
    cell.pending = null;
    cell.settled = true;
    cell.result = clean;
    REFLECT_APPLY(dispatch.settle, undefined, [clean]);
  }
}

function detachOperationCompletion(cell) {
  if (cell === null || cell === undefined) return;
  cell.dispatch = null;
  cell.capability = null;
  cell.pending = null;
  cell.conflicted = false;
  cell.callReturned = true;
}

const CONFIGURATION_KEYS = OBJECT_FREEZE([
  'origin',
  'requestTargets',
  'generation',
  'limits',
  'downstream',
  'deadlineRuntime',
  'httpsServerFactory',
]);
const GENERATION_KEYS = OBJECT_FREEZE(['generationId', 'generationVersion']);
const DOWNSTREAM_KEYS = OBJECT_FREEZE(['handle', 'close']);
const DEADLINE_RUNTIME_KEYS = OBJECT_FREEZE(['schedule', 'cancel']);
const SERVER_CAPABILITY_KEYS = OBJECT_FREEZE(['listen', 'close', 'closeAllConnections']);
const SERVER_CALLBACK_KEYS = OBJECT_FREEZE([
  'connection',
  'secureConnection',
  'request',
  'checkContinue',
  'checkExpectation',
  'upgrade',
  'connect',
  'clientError',
  'tlsClientError',
  'dropRequest',
  'drop',
  'timeout',
  'listening',
  'close',
  'error',
]);

const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const REQUEST_TARGET = /^\/[A-Za-z0-9\-._~!$&'()*+,;=:@]+(?:\/[A-Za-z0-9\-._~!$&'()*+,;=:@]+)*$/;
const DOT_SEGMENT = /(?:^|\/)\.{1,2}(?:\/|$)/;
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const HEADER_VALUE = /^[\t\x20-\x7e\x80-\xff]*$/;
const MAX_ORIGIN_BYTES = 2_048;
const MAX_REQUEST_TARGET_BYTES = 2_048;
const MAX_REQUEST_TARGETS = 16;
const MAX_GENERATION_VERSION = 1_000_000;
const MAX_HEADER_BYTES = 65_536;
const MAX_HEADER_COUNT = 256;
const MAX_PROPERTY_PROTOTYPE_DEPTH = 32;
const FAILURE_TEXT = '{"error":"unavailable"}';

const PHASE = OBJECT_FREEZE({
  DORMANT: 'DORMANT',
  STARTING: 'STARTING',
  LISTENING: 'LISTENING',
  EXHAUSTED: 'EXHAUSTED',
  QUARANTINED: 'QUARANTINED',
  CLOSING: 'CLOSING',
  CLOSED: 'CLOSED',
  CLOSE_UNCERTAIN: 'CLOSE_UNCERTAIN',
});

const SECURE_SETUP = OBJECT_FREEZE({
  INSTALLING_HEADER_DEADLINE: 'INSTALLING_HEADER_DEADLINE',
  REQUEST_ELIGIBLE: 'REQUEST_ELIGIBLE',
});

const CONNECTION_STATE = OBJECT_FREEZE({
  PROMOTING: 'PROMOTING',
  REQUEST_ELIGIBLE: 'REQUEST_ELIGIBLE',
  REQUEST_ACTIVE: 'REQUEST_ACTIVE',
  TERMINATING: 'TERMINATING',
  RELEASED: 'RELEASED',
});

const CODE = OBJECT_FREEZE({
  invalidConfiguration:
    'SERVICE_CREDIT_BOUNDED_HTTPS_INGRESS_OWNER_INVALID_CONFIGURATION',
  invalidInput: 'SERVICE_CREDIT_BOUNDED_HTTPS_INGRESS_OWNER_INVALID_INPUT',
  startUncertain: 'SERVICE_CREDIT_BOUNDED_HTTPS_INGRESS_OWNER_START_UNCERTAIN',
  closeUncertain: 'SERVICE_CREDIT_BOUNDED_HTTPS_INGRESS_OWNER_CLOSE_UNCERTAIN',
});

function failure(code) {
  const error = new NATIVE_TYPE_ERROR(code);
  OBJECT_DEFINE_PROPERTY(error, 'code', {
    value: code,
    enumerable: true,
    writable: false,
    configurable: false,
  });
  OBJECT_DEFINE_PROPERTY(error, 'stack', {
    value: `TypeError: ${code}`,
    enumerable: false,
    writable: false,
    configurable: false,
  });
  return OBJECT_FREEZE(error);
}

function nativePromiseCapability() {
  let resolve;
  let reject;
  const promise = new NATIVE_PROMISE((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return OBJECT_FREEZE({ promise, resolve, reject });
}

function nativeRejected(error) {
  const capability = nativePromiseCapability();
  capability.reject(error);
  return capability.promise;
}

function allowedKey(expected, candidate) {
  if (typeof candidate !== 'string') return false;
  for (let index = 0; index < expected.length; index += 1) {
    if (expected[index] === candidate) return true;
  }
  return false;
}

function exactDataObject(value, expected, requireFrozen = false) {
  try {
    if (
      value === null
      || typeof value !== 'object'
      || REFLECT_APPLY(ARRAY_IS_ARRAY, NATIVE_ARRAY, [value])
      || REFLECT_APPLY(IS_PROXY, undefined, [value])
      || REFLECT_APPLY(REFLECT_GET_PROTOTYPE_OF, NATIVE_REFLECT, [value]) !== OBJECT_PROTOTYPE
      || (requireFrozen && !REFLECT_APPLY(OBJECT_IS_FROZEN, NATIVE_OBJECT, [value]))
    ) return null;
    const keys = REFLECT_APPLY(REFLECT_OWN_KEYS, NATIVE_REFLECT, [value]);
    if (keys.length !== expected.length) return null;
    const captured = REFLECT_APPLY(OBJECT_CREATE, NATIVE_OBJECT, [null]);
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index];
      if (!allowedKey(expected, key)) return null;
      const descriptor = REFLECT_APPLY(
        REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
        NATIVE_REFLECT,
        [value, key],
      );
      if (
        descriptor === undefined
        || descriptor.enumerable !== true
        || !OBJECT_HAS_OWN(descriptor, 'value')
      ) return null;
      captured[key] = descriptor.value;
    }
    for (let index = 0; index < expected.length; index += 1) {
      if (!OBJECT_HAS_OWN(captured, expected[index])) return null;
    }
    return captured;
  } catch {
    return null;
  }
}

function safeCallable(value, requireFrozen = false) {
  try {
    return typeof value === 'function'
      && !REFLECT_APPLY(IS_PROXY, undefined, [value])
      && (!requireFrozen || REFLECT_APPLY(OBJECT_IS_FROZEN, NATIVE_OBJECT, [value]));
  } catch {
    return false;
  }
}

function regexpMatches(expression, value) {
  return REFLECT_APPLY(REGEXP_EXEC, expression, [value]) !== null;
}

function byteLength(value) {
  try {
    return REFLECT_APPLY(BUFFER_BYTE_LENGTH, NATIVE_BUFFER, [value, 'utf8']);
  } catch {
    return NUMBER_MAX_SAFE_INTEGER;
  }
}

function captureOrigin(value) {
  try {
    if (
      typeof value !== 'string'
      || value.length === 0
      || byteLength(value) > MAX_ORIGIN_BYTES
    ) return null;
    const parsed = new NATIVE_URL(value);
    if (
      parsed.protocol !== 'https:'
      || parsed.username !== ''
      || parsed.password !== ''
      || parsed.pathname !== '/'
      || parsed.search !== ''
      || parsed.hash !== ''
      || parsed.origin !== value
      || parsed.hostname.length === 0
      || parsed.hostname.endsWith('.')
    ) return null;
    const unbracketed = parsed.hostname.startsWith('[') && parsed.hostname.endsWith(']')
      ? parsed.hostname.slice(1, -1)
      : parsed.hostname;
    const ipVersion = REFLECT_APPLY(IS_IP, undefined, [unbracketed]);
    return OBJECT_FREEZE({
      canonicalOrigin: value,
      authority: parsed.host,
      servername: ipVersion === 0 ? parsed.hostname : null,
    });
  } catch {
    return null;
  }
}

function captureRequestTargets(value) {
  try {
    if (
      !REFLECT_APPLY(ARRAY_IS_ARRAY, NATIVE_ARRAY, [value])
      || REFLECT_APPLY(IS_PROXY, undefined, [value])
      || REFLECT_APPLY(REFLECT_GET_PROTOTYPE_OF, NATIVE_REFLECT, [value]) !== ARRAY_PROTOTYPE
    ) return null;
    const lengthDescriptor = REFLECT_APPLY(
      REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
      NATIVE_REFLECT,
      [value, 'length'],
    );
    if (
      lengthDescriptor === undefined
      || !OBJECT_HAS_OWN(lengthDescriptor, 'value')
      || !NUMBER_IS_SAFE_INTEGER(lengthDescriptor.value)
      || lengthDescriptor.value < 1
      || lengthDescriptor.value > MAX_REQUEST_TARGETS
    ) return null;
    const keys = REFLECT_APPLY(REFLECT_OWN_KEYS, NATIVE_REFLECT, [value]);
    if (keys.length !== lengthDescriptor.value + 1 || keys[keys.length - 1] !== 'length') {
      return null;
    }
    const observed = new NATIVE_SET();
    const captured = [];
    for (let index = 0; index < lengthDescriptor.value; index += 1) {
      const key = STRING_FROM(index);
      if (keys[index] !== key) return null;
      const descriptor = REFLECT_APPLY(
        REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
        NATIVE_REFLECT,
        [value, key],
      );
      if (
        descriptor === undefined
        || descriptor.enumerable !== true
        || !OBJECT_HAS_OWN(descriptor, 'value')
        || typeof descriptor.value !== 'string'
        || byteLength(descriptor.value) > MAX_REQUEST_TARGET_BYTES
        || !regexpMatches(REQUEST_TARGET, descriptor.value)
        || regexpMatches(DOT_SEGMENT, descriptor.value)
        || setHas(observed, descriptor.value)
      ) return null;
      setAdd(observed, descriptor.value);
      captured.push(descriptor.value);
    }
    return OBJECT_FREEZE(captured);
  } catch {
    return null;
  }
}

function captureGeneration(value) {
  const captured = exactDataObject(value, GENERATION_KEYS);
  if (
    captured === null
    || typeof captured.generationId !== 'string'
    || !regexpMatches(IDENTIFIER, captured.generationId)
    || !NUMBER_IS_SAFE_INTEGER(captured.generationVersion)
    || captured.generationVersion < 1
    || captured.generationVersion > MAX_GENERATION_VERSION
  ) return null;
  return OBJECT_FREEZE({
    generationId: captured.generationId,
    generationVersion: captured.generationVersion,
  });
}

function captureLimits(value) {
  return captureServiceCreditBoundedHttpsIngressLimits(value);
}

function captureLifecycle(value) {
  const captured = exactDataObject(value, DOWNSTREAM_KEYS, true);
  if (
    captured === null
    || !safeCallable(captured.handle, true)
    || !safeCallable(captured.close, true)
  ) return null;
  return OBJECT_FREEZE({ handle: captured.handle, close: captured.close });
}

function captureDeadlineRuntime(value) {
  const captured = exactDataObject(value, DEADLINE_RUNTIME_KEYS, true);
  if (
    captured === null
    || !safeCallable(captured.schedule, true)
    || !safeCallable(captured.cancel, true)
  ) return null;
  return OBJECT_FREEZE({ schedule: captured.schedule, cancel: captured.cancel });
}

function captureServerCapability(value) {
  const captured = exactDataObject(value, SERVER_CAPABILITY_KEYS, true);
  if (captured === null) return null;
  for (let index = 0; index < SERVER_CAPABILITY_KEYS.length; index += 1) {
    if (!safeCallable(captured[SERVER_CAPABILITY_KEYS[index]], true)) return null;
  }
  return OBJECT_FREEZE({
    listen: captured.listen,
    close: captured.close,
    closeAllConnections: captured.closeAllConnections,
  });
}

function samePropertyDescriptor(left, right) {
  if (left === undefined || right === undefined) return left === right;
  if (left.configurable !== right.configurable || left.enumerable !== right.enumerable) {
    return false;
  }
  const leftIsData = OBJECT_HAS_OWN(left, 'value');
  if (leftIsData !== OBJECT_HAS_OWN(right, 'value')) return false;
  if (leftIsData) return left.writable === right.writable && left.value === right.value;
  return left.get === right.get && left.set === right.set;
}

function sameDataPropertyDescriptorSurface(left, right) {
  return left !== undefined
    && right !== undefined
    && OBJECT_HAS_OWN(left, 'value')
    && OBJECT_HAS_OWN(right, 'value')
    && left.configurable === right.configurable
    && left.enumerable === right.enumerable
    && left.writable === right.writable;
}

function ownOrInheritedValue(value, key) {
  try {
    if (value === null || (typeof value !== 'object' && typeof value !== 'function')) {
      return undefined;
    }
    return value[key];
  } catch {
    return undefined;
  }
}

function captureDataProperty(value, key) {
  try {
    if (
      value === null
      || (typeof value !== 'object' && typeof value !== 'function')
      || REFLECT_APPLY(IS_PROXY, undefined, [value])
    ) return null;
    let owner = value;
    for (let depth = 0; depth < MAX_PROPERTY_PROTOTYPE_DEPTH; depth += 1) {
      if (
        owner === null
        || (typeof owner !== 'object' && typeof owner !== 'function')
        || REFLECT_APPLY(IS_PROXY, undefined, [owner])
      ) return null;
      const descriptor = REFLECT_APPLY(
        REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
        NATIVE_REFLECT,
        [owner, key],
      );
      if (descriptor !== undefined) {
        if (!OBJECT_HAS_OWN(descriptor, 'value')) return null;
        return OBJECT_FREEZE({
          owner,
          descriptor: OBJECT_FREEZE(descriptor),
          value: descriptor.value,
        });
      }
      owner = REFLECT_APPLY(REFLECT_GET_PROTOTYPE_OF, NATIVE_REFLECT, [owner]);
    }
    return null;
  } catch {
    return null;
  }
}

function captureOwnDataProperty(value, key) {
  try {
    if (
      value === null
      || (typeof value !== 'object' && typeof value !== 'function')
      || REFLECT_APPLY(IS_PROXY, undefined, [value])
    ) return null;
    const descriptor = REFLECT_APPLY(
      REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
      NATIVE_REFLECT,
      [value, key],
    );
    if (descriptor === undefined || !OBJECT_HAS_OWN(descriptor, 'value')) return null;
    return OBJECT_FREEZE({
      descriptor: OBJECT_FREEZE(descriptor),
      value: descriptor.value,
    });
  } catch {
    return null;
  }
}

function sameCapturedOwnDataProperty(value, key, captured) {
  if (captured === null) return false;
  const current = captureOwnDataProperty(value, key);
  return current !== null
    && samePropertyDescriptor(captured.descriptor, current.descriptor);
}

function sameCapturedDataProperty(value, key, captured) {
  if (captured === null) return false;
  const current = captureDataProperty(value, key);
  return current !== null
    && current.owner === captured.owner
    && samePropertyDescriptor(captured.descriptor, current.descriptor);
}

function capturePropertyRoute(value, key) {
  try {
    if (
      value === null
      || (typeof value !== 'object' && typeof value !== 'function')
      || REFLECT_APPLY(IS_PROXY, undefined, [value])
    ) return null;
    let owner = value;
    for (let depth = 0; depth < MAX_PROPERTY_PROTOTYPE_DEPTH; depth += 1) {
      if (
        owner === null
        || (typeof owner !== 'object' && typeof owner !== 'function')
        || REFLECT_APPLY(IS_PROXY, undefined, [owner])
      ) return null;
      const descriptor = REFLECT_APPLY(
        REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
        NATIVE_REFLECT,
        [owner, key],
      );
      if (descriptor !== undefined) {
        return OBJECT_FREEZE({ owner, descriptor: OBJECT_FREEZE(descriptor) });
      }
      owner = REFLECT_APPLY(REFLECT_GET_PROTOTYPE_OF, NATIVE_REFLECT, [owner]);
    }
    return null;
  } catch {
    return null;
  }
}

function captureResponseTerminalProperty(response, key, nativeDescriptor, backingKey) {
  const route = capturePropertyRoute(response, key);
  if (route === null) return null;
  if (OBJECT_HAS_OWN(route.descriptor, 'value')) {
    if (route.owner !== response || route.descriptor.value !== false) return null;
    return OBJECT_FREEZE({ route, backing: null });
  }
  if (
    route.owner !== OUTGOING_MESSAGE_PROTOTYPE
    || nativeDescriptor === undefined
    || OBJECT_HAS_OWN(nativeDescriptor, 'value')
    || !safeCallable(nativeDescriptor.get)
    || nativeDescriptor.set !== undefined
    || !samePropertyDescriptor(nativeDescriptor, route.descriptor)
  ) return null;
  const backing = captureDataProperty(response, backingKey);
  const expectedBacking = backingKey === '_header' ? null : false;
  if (
    backing === null
    || backing.owner !== response
    || backing.value !== expectedBacking
  ) return null;
  try {
    if (REFLECT_APPLY(nativeDescriptor.get, response, []) !== false) return null;
  } catch {
    return null;
  }
  return OBJECT_FREEZE({ route, backing });
}

function sameResponseTerminalProperty(
  response,
  key,
  captured,
  nativeDescriptor,
  backingKey,
) {
  if (captured === null) return false;
  const route = capturePropertyRoute(response, key);
  if (
    route === null
    || route.owner !== captured.route.owner
    || !samePropertyDescriptor(captured.route.descriptor, route.descriptor)
  ) return false;
  if (captured.backing === null) return true;
  if (
    route.owner !== OUTGOING_MESSAGE_PROTOTYPE
    || nativeDescriptor === undefined
    || !samePropertyDescriptor(nativeDescriptor, route.descriptor)
    || !sameCapturedDataProperty(response, backingKey, captured.backing)
  ) return false;
  try {
    return REFLECT_APPLY(nativeDescriptor.get, response, []) === false;
  } catch {
    return false;
  }
}

function captureEmitter(value) {
  const once = captureDataProperty(value, 'once');
  const removeListener = captureDataProperty(value, 'removeListener');
  if (
    once === null
    || removeListener === null
    || !safeCallable(once.value)
    || !safeCallable(removeListener.value)
  ) return null;
  return OBJECT_FREEZE({ once: once.value, removeListener: removeListener.value });
}

function captureResponseEmitter(value) {
  const on = captureDataProperty(value, 'on');
  const removeListener = captureDataProperty(value, 'removeListener');
  if (
    on === null
    || removeListener === null
    || on.value !== EVENT_EMITTER_ON
    || removeListener.value !== EVENT_EMITTER_REMOVE_LISTENER
  ) return null;
  return OBJECT_FREEZE({
    on: EVENT_EMITTER_ON,
    removeListener: EVENT_EMITTER_REMOVE_LISTENER,
    onProperty: on,
    removeListenerProperty: removeListener,
  });
}

function sameResponseMethodSurface(response, emitter, setHeader) {
  return emitter !== null
    && sameCapturedDataProperty(response, 'setHeader', setHeader)
    && sameCapturedDataProperty(response, 'on', emitter.onProperty)
    && sameCapturedDataProperty(
      response,
      'removeListener',
      emitter.removeListenerProperty,
    );
}

function captureResponseBookkeeping(response) {
  const eventsCount = captureDataProperty(response, '_eventsCount');
  const maxListeners = captureDataProperty(response, '_maxListeners');
  if (
    eventsCount === null
    || maxListeners === null
    || eventsCount.owner !== response
    || maxListeners.owner !== response
    || !NUMBER_IS_SAFE_INTEGER(eventsCount.value)
    || eventsCount.value < 0
    || eventsCount.descriptor.writable !== true
    || (
      maxListeners.value !== undefined
      && (
        !NUMBER_IS_SAFE_INTEGER(maxListeners.value)
        || maxListeners.value < 0
      )
    )
  ) return null;
  return OBJECT_FREEZE({ eventsCount, maxListeners });
}

/**
 * The listeners of a response. Node 24 keeps them in an object without a prototype, and Node 26 in an
 * ordinary one. Neither may have a listener that would run code of somebody else at each change.
 */
function isListenerTable(value) {
  const prototype = REFLECT_APPLY(REFLECT_GET_PROTOTYPE_OF, NATIVE_REFLECT, [value]);
  if (prototype !== null && prototype !== OBJECT_PROTOTYPE) return false;
  for (const owner of prototype === null ? [value] : [value, prototype]) {
    for (const name of ['newListener', 'removeListener']) {
      if (REFLECT_APPLY(REFLECT_GET_OWN_PROPERTY_DESCRIPTOR, NATIVE_REFLECT, [owner, name]) !== undefined) return false;
    }
  }
  return true;
}

function captureResponseAdmission(response) {
  try {
    if (
      response === null
      || (typeof response !== 'object' && typeof response !== 'function')
      || REFLECT_APPLY(IS_PROXY, undefined, [response])
    ) return null;
    const finished = REFLECT_APPLY(
      REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
      NATIVE_REFLECT,
      [response, 'finished'],
    );
    const destroyed = REFLECT_APPLY(
      REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
      NATIVE_REFLECT,
      [response, 'destroyed'],
    );
    const events = REFLECT_APPLY(
      REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
      NATIVE_REFLECT,
      [response, '_events'],
    );
    const headersSent = captureResponseTerminalProperty(
      response,
      'headersSent',
      OUTGOING_MESSAGE_HEADERS_SENT_DESCRIPTOR,
      '_header',
    );
    const writableEnded = captureResponseTerminalProperty(
      response,
      'writableEnded',
      OUTGOING_MESSAGE_WRITABLE_ENDED_DESCRIPTOR,
      'finished',
    );
    const bookkeeping = captureResponseBookkeeping(response);
    if (
      finished === undefined
      || destroyed === undefined
      || events === undefined
      || headersSent === null
      || writableEnded === null
      || bookkeeping === null
      || !OBJECT_HAS_OWN(finished, 'value')
      || !OBJECT_HAS_OWN(destroyed, 'value')
      || !OBJECT_HAS_OWN(events, 'value')
      || finished.value !== false
      || destroyed.value !== false
      || events.value === null
      || typeof events.value !== 'object'
      || REFLECT_APPLY(IS_PROXY, undefined, [events.value])
      || !isListenerTable(events.value)
      || !REFLECT_APPLY(OBJECT_IS_EXTENSIBLE, NATIVE_OBJECT, [events.value])
    ) return null;
    return OBJECT_FREEZE({
      finished: OBJECT_FREEZE(finished),
      destroyed: OBJECT_FREEZE(destroyed),
      headersSent,
      writableEnded,
      events: OBJECT_FREEZE(events),
      eventsCount: bookkeeping.eventsCount,
      maxListeners: bookkeeping.maxListeners,
    });
  } catch {
    return null;
  }
}

function sameResponseAdmission(
  response,
  captured,
  expectedEventsCount,
  expectedMaxListeners,
) {
  if (
    captured === null
    || expectedEventsCount === null
    || expectedMaxListeners === null
  ) return false;
  try {
    const finished = REFLECT_APPLY(
      REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
      NATIVE_REFLECT,
      [response, 'finished'],
    );
    const destroyed = REFLECT_APPLY(
      REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
      NATIVE_REFLECT,
      [response, 'destroyed'],
    );
    const events = REFLECT_APPLY(
      REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
      NATIVE_REFLECT,
      [response, '_events'],
    );
    return samePropertyDescriptor(captured.finished, finished)
      && samePropertyDescriptor(captured.destroyed, destroyed)
      && sameResponseTerminalProperty(
        response,
        'headersSent',
        captured.headersSent,
        OUTGOING_MESSAGE_HEADERS_SENT_DESCRIPTOR,
        '_header',
      )
      && sameResponseTerminalProperty(
        response,
        'writableEnded',
        captured.writableEnded,
        OUTGOING_MESSAGE_WRITABLE_ENDED_DESCRIPTOR,
        'finished',
      )
      && samePropertyDescriptor(captured.events, events)
      && sameCapturedDataProperty(
        response,
        '_eventsCount',
        expectedEventsCount,
      )
      && sameCapturedDataProperty(
        response,
        '_maxListeners',
        expectedMaxListeners,
      );
  } catch {
    return false;
  }
}

function scanRawHeaders(rawHeaders, authority, limits) {
  try {
    if (
      !REFLECT_APPLY(ARRAY_IS_ARRAY, NATIVE_ARRAY, [rawHeaders])
      || REFLECT_APPLY(IS_PROXY, undefined, [rawHeaders])
      || REFLECT_APPLY(REFLECT_GET_PROTOTYPE_OF, NATIVE_REFLECT, [rawHeaders])
        !== ARRAY_PROTOTYPE
    ) return null;
    const lengthDescriptor = REFLECT_APPLY(
      REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
      NATIVE_REFLECT,
      [rawHeaders, 'length'],
    );
    if (
      lengthDescriptor === undefined
      || !OBJECT_HAS_OWN(lengthDescriptor, 'value')
      || !NUMBER_IS_SAFE_INTEGER(lengthDescriptor.value)
      || lengthDescriptor.value < 2
      || lengthDescriptor.value % 2 !== 0
      || lengthDescriptor.value / 2 > limits.maxHeaderCount
    ) return null;
    const keys = REFLECT_APPLY(REFLECT_OWN_KEYS, NATIVE_REFLECT, [rawHeaders]);
    if (keys.length !== lengthDescriptor.value + 1 || keys[keys.length - 1] !== 'length') {
      return null;
    }
    const names = new NATIVE_SET();
    const descriptors = [];
    let hostCount = 0;
    let bytes = 2;
    for (let index = 0; index < lengthDescriptor.value; index += 2) {
      const nameKey = STRING_FROM(index);
      const valueKey = STRING_FROM(index + 1);
      if (keys[index] !== nameKey || keys[index + 1] !== valueKey) return null;
      const nameDescriptor = REFLECT_APPLY(
        REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
        NATIVE_REFLECT,
        [rawHeaders, nameKey],
      );
      const valueDescriptor = REFLECT_APPLY(
        REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
        NATIVE_REFLECT,
        [rawHeaders, valueKey],
      );
      if (
        nameDescriptor === undefined
        || valueDescriptor === undefined
        || nameDescriptor.enumerable !== true
        || valueDescriptor.enumerable !== true
        || !OBJECT_HAS_OWN(nameDescriptor, 'value')
        || !OBJECT_HAS_OWN(valueDescriptor, 'value')
        || typeof nameDescriptor.value !== 'string'
        || typeof valueDescriptor.value !== 'string'
        || !regexpMatches(HEADER_NAME, nameDescriptor.value)
        || !regexpMatches(HEADER_VALUE, valueDescriptor.value)
      ) return null;
      descriptors.push(OBJECT_FREEZE(nameDescriptor), OBJECT_FREEZE(valueDescriptor));
      const lowerName = REFLECT_APPLY(
        STRING_TO_LOWER_CASE,
        nameDescriptor.value,
        [],
      );
      if (setHas(names, lowerName)) return null;
      setAdd(names, lowerName);
      bytes += byteLength(nameDescriptor.value) + byteLength(valueDescriptor.value) + 4;
      if (bytes > limits.maxHeaderBytes) return null;
      if (lowerName === 'host') {
        hostCount += 1;
        if (valueDescriptor.value !== authority) return null;
      }
      if (
        lowerName === 'expect'
        || lowerName === 'upgrade'
        || lowerName === 'transfer-encoding'
      ) return null;
      if (lowerName === 'connection') {
        // Keep-alive is the default of HTTP/1.1, and clients such as fetch also
        // ask for it. Every reply still closes the connection.
        const option = REFLECT_APPLY(STRING_TO_LOWER_CASE, valueDescriptor.value, []);
        if (option !== 'close' && option !== 'keep-alive') return null;
      }
    }
    if (hostCount !== 1) return null;
    return OBJECT_FREEZE({
      rawHeaders,
      lengthDescriptor: OBJECT_FREEZE(lengthDescriptor),
      descriptors: OBJECT_FREEZE(descriptors),
    });
  } catch {
    return null;
  }
}

function captureRequestAdmission(request, authority, limits, allowedTargets, officialRoute, originalGrantRoute, issuedGrantRoutes) {
  try {
    if (
      request === null
      || (typeof request !== 'object' && typeof request !== 'function')
      || REFLECT_APPLY(IS_PROXY, undefined, [request])
    ) return null;
    const descriptors = REFLECT_APPLY(OBJECT_CREATE, NATIVE_OBJECT, [null]);
    for (const key of ['socket', 'method', 'url', 'httpVersion', 'rawHeaders']) {
      const descriptor = REFLECT_APPLY(
        REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
        NATIVE_REFLECT,
        [request, key],
      );
      if (descriptor === undefined || !OBJECT_HAS_OWN(descriptor, 'value')) return null;
      descriptors[key] = OBJECT_FREEZE(descriptor);
    }
    const rawHeaders = scanRawHeaders(descriptors.rawHeaders.value, authority, limits);
    let selectedMethod = descriptors.method.value === 'POST'
      && (officialRoute === null || descriptors.url.value !== '/paid');
    if (officialRoute !== null && descriptors.method.value === 'GET'
        && descriptors.url.value === '/paid') {
      try {
        // The same bounded application binding is checked again on every
        // admission reinspection. Native TLS/socket ownership stays here.
        captureOfficialUpfrontHttpsRequest(request, officialRoute);
        selectedMethod = true;
      } catch { selectedMethod = false; }
    }
    if (issuedGrantRoutes !== null) {
      selectedMethod = false;
      try { captureIssuedFundingGrantRequest(request, issuedGrantRoutes); selectedMethod = true; }
      catch { selectedMethod = false; }
    } else if (originalGrantRoute !== null) {
      selectedMethod = false;
      try { captureOriginalFundingGrantHttpsRequest(request, originalGrantRoute); selectedMethod = true; }
      catch { selectedMethod = false; }
    }
    const protocolValid = selectedMethod
      && typeof descriptors.url.value === 'string'
      && setHas(allowedTargets, descriptors.url.value)
      && descriptors.httpVersion.value === '1.1'
      && rawHeaders !== null;
    return OBJECT_FREEZE({
      request,
      descriptors: OBJECT_FREEZE(descriptors),
      rawHeaders,
      protocolValid,
      socket: descriptors.socket.value,
    });
  } catch {
    return null;
  }
}

function sameRequestAdmission(left, right) {
  if (
    left === null
    || right === null
    || left.request !== right.request
    || left.socket !== right.socket
    || left.protocolValid !== true
    || right.protocolValid !== true
    || left.rawHeaders === null
    || right.rawHeaders === null
    || left.rawHeaders.rawHeaders !== right.rawHeaders.rawHeaders
    || !samePropertyDescriptor(
      left.rawHeaders.lengthDescriptor,
      right.rawHeaders.lengthDescriptor,
    )
    || left.rawHeaders.descriptors.length !== right.rawHeaders.descriptors.length
  ) return false;
  for (const key of ['socket', 'method', 'url', 'httpVersion', 'rawHeaders']) {
    if (!samePropertyDescriptor(left.descriptors[key], right.descriptors[key])) return false;
  }
  for (let index = 0; index < left.rawHeaders.descriptors.length; index += 1) {
    if (!samePropertyDescriptor(
      left.rawHeaders.descriptors[index],
      right.rawHeaders.descriptors[index],
    )) return false;
  }
  return true;
}

/**
 * Creates one default-off owner for a bounded HTTPS generation. The injected
 * factory is the sole trusted seam for server-authentication material and bind
 * configuration; construction never invokes it.
 */
export function createServiceCreditBoundedHttpsIngressOwner(options) {
  if (arguments.length !== 1) throw failure(CODE.invalidConfiguration);
  return createBoundedHttpsIngressOwner(options, false);
}

/**
 * Explicit mixed application profile: exact zero-body GET /paid for the
 * official x402 entry, POST for the other declared targets. It reuses the
 * existing native generation, reservations, response ownership and close path.
 * The original POST-only factory and all ordinary server defaults are unchanged.
 */
export function createServiceCreditBoundedHttpsIngressOwnerForOfficialX402(options) {
  if (arguments.length !== 1) throw failure(CODE.invalidConfiguration);
  return createBoundedHttpsIngressOwner(options, true);
}

/** An independent, fixed GET history endpoint. Never widens the POST factory. */
export function createServiceCreditBoundedHttpsIngressOwnerForOriginalFundingGrant(options, route) {
  if (arguments.length !== 2) throw failure(CODE.invalidConfiguration);
  return createBoundedHttpsIngressOwner(options, false, captureOriginalFundingGrantSelectedRoute(route));
}

/** Explicit source-selected POST funding/service plus GET original-grant
 * recovery on one origin/listener. Ordinary POST/official factories stay fixed. */
export function createServiceCreditBoundedHttpsIngressOwnerForIssuedFundingGrant(options, route) {
  if (arguments.length !== 2) throw failure(CODE.invalidConfiguration);
  return createBoundedHttpsIngressOwner(options, false, captureOriginalFundingGrantSelectedRoute(route), true);
}

function createBoundedHttpsIngressOwner(options, officialProfile, originalGrantRoute = null, issuedGrantProfile = false) {
  let configuration = exactDataObject(options, CONFIGURATION_KEYS);
  const origin = configuration === null ? null : captureOrigin(configuration.origin);
  const requestTargets = configuration === null
    ? null
    : captureRequestTargets(configuration.requestTargets);
  const generation = configuration === null
    ? null
    : captureGeneration(configuration.generation);
  const limits = configuration === null ? null : captureLimits(configuration.limits);
  let downstream = configuration === null
    ? null
    : captureLifecycle(configuration.downstream);
  let deadlineRuntime = configuration === null
    ? null
    : captureDeadlineRuntime(configuration.deadlineRuntime);
  if (
    configuration === null
    || origin === null
    || requestTargets === null
    || generation === null
    || limits === null
    || downstream === null
    || deadlineRuntime === null
    || !safeCallable(configuration.httpsServerFactory, true)
  ) throw failure(CODE.invalidConfiguration);

  const issuedGrantRoutes = issuedGrantProfile ? captureIssuedFundingGrantRoutes(originalGrantRoute) : null;
  if (issuedGrantRoutes !== null) {
    if (origin.canonicalOrigin !== issuedGrantRoutes.origin || requestTargets.length !== 3
        || issuedGrantRoutes.requestTargets.some(target => !requestTargets.includes(target)))
      throw failure(CODE.invalidConfiguration);
  } else if (originalGrantRoute !== null && (origin.canonicalOrigin !== originalGrantRoute.origin
      || requestTargets.length !== 1 || requestTargets[0] !== originalGrantRoute.requestTarget))
    throw failure(CODE.invalidConfiguration);

  let officialRoute = null;
  if (officialProfile) {
    let paidTargetDeclared = false;
    for (let index = 0; index < requestTargets.length; index += 1) {
      if (requestTargets[index] === '/paid') paidTargetDeclared = true;
    }
    if (!paidTargetDeclared) throw failure(CODE.invalidConfiguration);
    try { officialRoute = captureOfficialUpfrontHttpsRoute(origin.canonicalOrigin + '/paid'); }
    catch { throw failure(CODE.invalidConfiguration); }
  }

  let trustedFactory = configuration.httpsServerFactory;
  let downstreamHandle = downstream.handle;
  let downstreamClose = downstream.close;
  let schedule = deadlineRuntime.schedule;
  let cancel = deadlineRuntime.cancel;
  configuration = null;
  downstream = null;
  deadlineRuntime = null;
  options = null;
  const allowedTargets = new NATIVE_SET();
  for (let index = 0; index < requestTargets.length; index += 1) {
    setAdd(allowedTargets, requestTargets[index]);
  }

  const clientLimits = OBJECT_HAS_OWN(limits, 'maxSocketsPerClient')
    ? {
      clientLimits: OBJECT_FREEZE({
        maxSockets: limits.maxSocketsPerClient,
        maxConnectionStarts: limits.maxConnectionStartsPerClient,
        periodMs: limits.startPeriodMs,
      }),
    }
    : {};
  const serverOptions = OBJECT_FREEZE({
    minVersion: 'TLSv1.3',
    maxVersion: 'TLSv1.3',
    ALPNProtocols: OBJECT_FREEZE(['http/1.1']),
    requestCert: false,
    handshakeTimeout: limits.tlsHandshakeDeadlineMs,
    maxHeaderSize: limits.maxHeaderBytes,
    insecureHTTPParser: false,
    requireHostHeader: true,
    joinDuplicateHeaders: false,
    rejectNonStandardBodyWrites: true,
    headersTimeout: limits.headerDeadlineMs,
    requestTimeout: limits.requestResponseDeadlineMs,
    keepAliveTimeout: limits.idleSocketDeadlineMs,
    maxHeadersCount: limits.maxHeaderCount,
    maxRequestsPerSocket: 1,
    maxConnections: limits.maxConcurrentSockets,
    timeout: limits.idleSocketDeadlineMs,
    ...clientLimits,
  });

  let phase = PHASE.DORMANT;
  let admissionOpen = true;
  let acceptingConnections = true;
  let acceptingRequests = true;
  let permanentUncertainty = false;
  let serverCapability = null;
  let listenerCloseRequested = false;
  let listenerClosed = false;
  let closeAllInvoked = false;
  let factoryReturned = false;
  let listenInvoked = false;
  let listenReturned = false;
  let listeningObserved = false;
  let startCapability = null;
  let startPromise = null;
  let startSettled = false;
  let closeCapability = null;
  let closePromise = null;
  let closeTerminal = false;
  let terminalMetricsSnapshot = null;
  let downstreamCloseInvoked = false;
  let downstreamCloseSettled = false;
  let downstreamCloseClean = false;
  let downstreamCloseCompletionCell = null;
  let timerRuntimeOperationsInFlight = 0;
  let rawConnectionOperationsInFlight = 0;
  let serverShutdownOperationsInFlight = 0;
  let socketLifecycleOperationsInFlight = 0;
  let closeSetupOperationsInFlight = 0;
  let outstandingAcceptedHandshakes = 0;

  const timerState = { start: null, close: null, startPeriod: null };
  const ownedTimers = new NATIVE_SET();
  const trackedSockets = new NATIVE_SET();
  const connectionReservations = new NATIVE_SET();
  const socketCapabilities = new NATIVE_WEAK_MAP();
  const socketReservations = new NATIVE_WEAK_MAP();
  const seenTlsOutcomeSockets = new NATIVE_WEAK_SET();
  const secureSockets = new NATIVE_MAP();
  const activeRequests = new NATIVE_SET();
  const activeHandlers = new NATIVE_SET();
  const downstreamOwnedRequests = new NATIVE_SET();
  const activeAbortCapabilities = new NATIVE_SET();
  const callbackDispatchCell = { target: INERT_CALLBACK_DISPATCH };

  const counters = {
    startAttempts: 0,
    startSucceeded: 0,
    startUncertain: 0,
    connectionStarts: 0,
    connectionsAccepted: 0,
    connectionsRejected: 0,
    tlsRejected: 0,
    requestStarts: 0,
    requestsAdmitted: 0,
    requestsRejected: 0,
    handlersSettled: 0,
    handlerFailures: 0,
    aborts: 0,
    socketsDestroyed: 0,
    deadlineExpirations: 0,
    listenerErrors: 0,
    closeStarted: 0,
    closeClean: 0,
    closeUncertain: 0,
  };

  // Without a start period the two start budgets cover the whole generation and
  // the listener stops once either is used up. With one they renew, so a flood
  // of connections can delay other clients but cannot stop the listener.
  const startPeriodMs = OBJECT_HAS_OWN(limits, 'startPeriodMs') ? limits.startPeriodMs : null;
  const usedBefore = { connectionStarts: 0, requestStarts: 0 };

  function startsUsed(name) {
    return counters[name] - usedBefore[name];
  }

  // A period begins with its first connection, so an idle listener has no timer.
  function beginStartPeriod() {
    if (startPeriodMs === null || timerState.startPeriod !== null || !admissionOpen || permanentUncertainty) return;
    const scheduled = scheduleTicket(timerState, 'startPeriod', startPeriodMs, () => {
      usedBefore.connectionStarts = counters.connectionStarts;
      usedBefore.requestStarts = counters.requestStarts;
    });
    if (!scheduled) markPermanentUncertainty();
  }

  function increment(name) {
    if (closeTerminal) return false;
    const current = counters[name];
    if (!NUMBER_IS_SAFE_INTEGER(current) || current < 0 || current >= limits.metricsCounterLimit) {
      permanentUncertainty = true;
      admissionOpen = false;
      acceptingConnections = false;
      acceptingRequests = false;
      if (!closeTerminal) phase = PHASE.QUARANTINED;
      return false;
    }
    counters[name] = current + 1;
    return true;
  }

  function cancelHandle(handle, cancellationOperation = cancel) {
    let result;
    try {
      result = REFLECT_APPLY(cancellationOperation, undefined, [handle]);
    } catch {
      markPermanentUncertainty();
      return false;
    }
    const cancellationClean = result === true;
    if (!cancellationClean) markPermanentUncertainty();
    return cancellationClean;
  }

  function cancelTicket(owner, slot) {
    const ticket = owner[slot];
    if (ticket === null) return true;
    if (owner[slot] === ticket) owner[slot] = null;
    if (ticket.active !== true) return true;
    ticket.active = false;
    setDelete(ownedTimers, ticket);
    if (!ticket.handleReady) return true;
    timerRuntimeOperationsInFlight += 1;
    const cancellationClean = cancelHandle(ticket.handle);
    timerRuntimeOperationsInFlight -= 1;
    return cancellationClean;
  }

  function scheduleTicket(owner, slot, milliseconds, callback) {
    const ticket = {
      active: true,
      handle: undefined,
      handleReady: false,
    };
    const cancellationOperation = cancel;
    owner[slot] = ticket;
    setAdd(ownedTimers, ticket);
    const onDeadline = OBJECT_FREEZE(() => {
      if (owner[slot] !== ticket || ticket.active !== true) return;
      ticket.active = false;
      owner[slot] = null;
      setDelete(ownedTimers, ticket);
      REFLECT_APPLY(callback, undefined, []);
    });
    let handle;
    timerRuntimeOperationsInFlight += 1;
    try {
      handle = REFLECT_APPLY(schedule, undefined, [onDeadline, milliseconds]);
    } catch {
      if (owner[slot] === ticket) owner[slot] = null;
      ticket.active = false;
      setDelete(ownedTimers, ticket);
      timerRuntimeOperationsInFlight -= 1;
      return false;
    }
    if (handle === null || handle === undefined) {
      if (owner[slot] === ticket) owner[slot] = null;
      ticket.active = false;
      setDelete(ownedTimers, ticket);
      timerRuntimeOperationsInFlight -= 1;
      return false;
    }
    if (owner[slot] === ticket && ticket.active === true) {
      ticket.handle = handle;
      ticket.handleReady = true;
      timerRuntimeOperationsInFlight -= 1;
      return true;
    }
    ticket.active = false;
    setDelete(ownedTimers, ticket);
    const cancellationClean = cancelHandle(handle, cancellationOperation);
    timerRuntimeOperationsInFlight -= 1;
    return cancellationClean;
  }

  function markPermanentUncertainty() {
    permanentUncertainty = true;
    admissionOpen = false;
    acceptingConnections = false;
    acceptingRequests = false;
    if (!closeTerminal && phase !== PHASE.CLOSED) phase = PHASE.QUARANTINED;
  }

  function beginServerShutdownOperation() {
    if (closeTerminal) return false;
    if (
      !NUMBER_IS_SAFE_INTEGER(serverShutdownOperationsInFlight)
      || serverShutdownOperationsInFlight < 0
      || serverShutdownOperationsInFlight === NUMBER_MAX_SAFE_INTEGER
    ) {
      markPermanentUncertainty();
      return false;
    }
    serverShutdownOperationsInFlight += 1;
    return true;
  }

  function endServerShutdownOperation() {
    if (
      !NUMBER_IS_SAFE_INTEGER(serverShutdownOperationsInFlight)
      || serverShutdownOperationsInFlight < 1
    ) {
      serverShutdownOperationsInFlight = 0;
      markPermanentUncertainty();
    } else {
      serverShutdownOperationsInFlight -= 1;
    }
    maybeFinishClose();
  }

  function beginSocketLifecycleOperation() {
    if (closeTerminal) return false;
    if (
      !NUMBER_IS_SAFE_INTEGER(socketLifecycleOperationsInFlight)
      || socketLifecycleOperationsInFlight < 0
      || socketLifecycleOperationsInFlight === NUMBER_MAX_SAFE_INTEGER
    ) {
      markPermanentUncertainty();
      return false;
    }
    socketLifecycleOperationsInFlight += 1;
    return true;
  }

  function endSocketLifecycleOperation() {
    if (
      !NUMBER_IS_SAFE_INTEGER(socketLifecycleOperationsInFlight)
      || socketLifecycleOperationsInFlight < 1
    ) {
      socketLifecycleOperationsInFlight = 0;
      markPermanentUncertainty();
    } else {
      socketLifecycleOperationsInFlight -= 1;
    }
    maybeFinishClose();
  }

  function beginCloseSetupOperation() {
    if (closeTerminal) return false;
    if (
      !NUMBER_IS_SAFE_INTEGER(closeSetupOperationsInFlight)
      || closeSetupOperationsInFlight !== 0
    ) {
      markPermanentUncertainty();
      return false;
    }
    closeSetupOperationsInFlight = 1;
    return true;
  }

  function endCloseSetupOperation() {
    if (closeSetupOperationsInFlight !== 1) {
      closeSetupOperationsInFlight = 0;
      markPermanentUncertainty();
    } else {
      closeSetupOperationsInFlight = 0;
    }
    maybeFinishClose();
  }

  function deactivateAbortCapability(abortCapabilityCell) {
    if (abortCapabilityCell === null) return;
    abortCapabilityCell.operation = null;
    abortCapabilityCell.socket = null;
    abortCapabilityCell.context = null;
    setDelete(activeAbortCapabilities, abortCapabilityCell);
  }

  function captureSocketCapability(socket) {
    if (!beginSocketLifecycleOperation()) return null;
    try {
      if (
        socket === null
        || (typeof socket !== 'object' && typeof socket !== 'function')
        || REFLECT_APPLY(IS_PROXY, undefined, [socket])
        || closeTerminal
      ) return null;
      const existing = weakMapGet(socketCapabilities, socket);
      if (existing !== undefined) return existing;
      const emitter = captureEmitter(socket);
      const destroy = ownOrInheritedValue(socket, 'destroy');
      if (emitter === null || !safeCallable(destroy) || closeTerminal) return null;
      const reentrantCapability = weakMapGet(socketCapabilities, socket);
      if (reentrantCapability !== undefined) return reentrantCapability;
      const capability = {
        socket,
        emitter,
        destroy,
        destroyRequested: false,
        tracked: false,
        listenersInstalled: false,
        closed: false,
        onClose: null,
        onError: null,
      };
      if (closeTerminal) return null;
      weakMapSet(socketCapabilities, socket, capability);
      return capability;
    } catch {
      return null;
    } finally {
      endSocketLifecycleOperation();
    }
  }

  function removeListener(target, emitter, name, callback) {
    if (emitter === null || callback === null) return true;
    if (!beginSocketLifecycleOperation()) return false;
    try {
      REFLECT_APPLY(emitter.removeListener, target, [name, callback]);
      return true;
    } catch {
      markPermanentUncertainty();
      return false;
    } finally {
      endSocketLifecycleOperation();
    }
  }

  function removeSocketSetupListenersBestEffort(
    socket,
    emitter,
    onClose,
    onError,
  ) {
    for (const [name, callback] of [['close', onClose], ['error', onError]]) {
      try {
        REFLECT_APPLY(emitter.removeListener, socket, [name, callback]);
      } catch {
        // Setup cleanup cannot revise an already fixed terminal result.
      }
    }
  }

  function socketSetupOwned(socket, capability) {
    return !closeTerminal
      && closePromise === null
      && !permanentUncertainty
      && setHas(trackedSockets, socket)
      && weakMapGet(socketCapabilities, socket) === capability
      && capability.socket === socket
      && capability.closed === false
      && capability.destroyRequested === false
      && capability.tracked === true;
  }

  function maybeFinishClose() {
    if (closeCapability === null || closeTerminal) return;
    if (timerRuntimeOperationsInFlight !== 0) return;
    if (rawConnectionOperationsInFlight !== 0) return;
    if (serverShutdownOperationsInFlight !== 0) return;
    if (socketLifecycleOperationsInFlight !== 0) return;
    if (closeSetupOperationsInFlight !== 0) return;
    if (permanentUncertainty) {
      finishCloseUncertain();
      return;
    }
    if (
      !downstreamCloseSettled
      || !downstreamCloseClean
      || !listenerClosed
      || outstandingAcceptedHandshakes !== 0
      || setSize(trackedSockets) !== 0
      || setSize(connectionReservations) !== 0
      || mapSize(secureSockets) !== 0
      || setSize(activeRequests) !== 0
      || setSize(activeHandlers) !== 0
      || setSize(downstreamOwnedRequests) !== 0
    ) return;
    const cancellationClean = cancelTicket(timerState, 'close');
    if (closeTerminal) return;
    if (permanentUncertainty || !cancellationClean || setSize(ownedTimers) !== 0) {
      markPermanentUncertainty();
      finishCloseUncertain();
      return;
    }
    if (!increment('closeClean')) {
      finishCloseUncertain();
      return;
    }
    phase = PHASE.CLOSED;
    closeTerminal = true;
    const terminalCloseCapability = closeCapability;
    const terminalCleanup = detachTerminalOwnerReferences();
    terminalMetricsSnapshot = captureMetricsSnapshot();
    terminalCloseCapability.resolve(OBJECT_FREEZE({ status: 'CLOSED' }));
    runBestEffortTerminalCleanup(terminalCleanup);
  }

  function destroySocket(socket) {
    if (closeTerminal) return false;
    if (!beginSocketLifecycleOperation()) return false;
    try {
      const capability = captureSocketCapability(socket);
      if (capability === null) {
        markPermanentUncertainty();
        maybeFinishClose();
        return false;
      }
      if (capability.closed || capability.destroyRequested) return true;
      capability.destroyRequested = true;
      increment('socketsDestroyed');
      try {
        REFLECT_APPLY(capability.destroy, socket, []);
        return true;
      } catch {
        markPermanentUncertainty();
        maybeFinishClose();
        return false;
      }
    } finally {
      endSocketLifecycleOperation();
    }
  }

  function destroyUntrackedSocket(socket) {
    if (closeTerminal) return false;
    if (!beginSocketLifecycleOperation()) return false;
    try {
      let destroy;
      if (
        socket === null
        || (typeof socket !== 'object' && typeof socket !== 'function')
        || REFLECT_APPLY(IS_PROXY, undefined, [socket])
      ) {
        markPermanentUncertainty();
        maybeFinishClose();
        return false;
      }
      destroy = ownOrInheritedValue(socket, 'destroy');
      if (!safeCallable(destroy)) {
        markPermanentUncertainty();
        maybeFinishClose();
        return false;
      }
      if (!increment('socketsDestroyed')) return false;
      const returned = REFLECT_APPLY(destroy, socket, []);
      void returned;
      return true;
    } catch {
      markPermanentUncertainty();
      maybeFinishClose();
      return false;
    } finally {
      endSocketLifecycleOperation();
    }
  }

  function removeResponseListener(
    requestState,
    name,
    callback,
    slotSnapshot,
    eventObserved,
  ) {
    if (slotSnapshot === null) return true;
    if (callback === null) {
      markPermanentUncertainty();
      destroySocket(requestState.socket);
      return false;
    }
    let matches = 0;
    for (let index = 0; index < slotSnapshot.entries.length; index += 1) {
      if (slotSnapshot.entries[index].listener === callback) matches += 1;
    }
    if (
      matches !== 1
      || slotSnapshot.entries[slotSnapshot.entries.length - 1].listener !== callback
    ) {
      markPermanentUncertainty();
      destroySocket(requestState.socket);
      return false;
    }
    const currentSlot = captureResponseEventSlot(requestState, name);
    const exactSnapshot = sameResponseEventSlotSnapshot(slotSnapshot, currentSlot);
    const settledSubset = !exactSnapshot
      && eventObserved
      && sameSettledResponseEventSlotSubset(slotSnapshot, currentSlot, callback);
    if (exactSnapshot || settledSubset) {
      const removed = removeListener(
        requestState.response,
        requestState.responseEmitter,
        name,
        callback,
      );
      if (!removed) destroySocket(requestState.socket);
      return removed;
    }
    markPermanentUncertainty();
    destroySocket(requestState.socket);
    return false;
  }

  function cleanupRequest(requestState) {
    const connectionReservation = requestState.connectionReservation;
    const secureState = requestState.secureState;
    cancelTicket(requestState, 'deadline');
    removeResponseListener(
      requestState,
      'finish',
      requestState.onResponseFinish,
      requestState.responseFinishSlotSnapshot,
      requestState.responseFinishObserved,
    );
    removeResponseListener(
      requestState,
      'close',
      requestState.onResponseClose,
      requestState.responseCloseSlotSnapshot,
      requestState.responseCloseObserved,
    );
    removeResponseListener(
      requestState,
      'error',
      requestState.onResponseError,
      requestState.responseErrorSlotSnapshot,
      requestState.responseErrorObserved,
    );
    detachOperationCompletion(requestState.handlerCompletionCell);
    requestState.handlerCompletionCell = null;
    requestState.socket = null;
    requestState.request = null;
    requestState.response = null;
    requestState.responseEmitter = null;
    requestState.onResponseFinish = null;
    requestState.onResponseClose = null;
    requestState.onResponseError = null;
    requestState.responseFinishSlotSnapshot = null;
    requestState.responseCloseSlotSnapshot = null;
    requestState.responseErrorSlotSnapshot = null;
    requestState.transportContext = null;
    requestState.requestAdmission = null;
    requestState.responseAdmission = null;
    requestState.responseEventsCount = null;
    requestState.responseMaxListeners = null;
    requestState.socketCapability = null;
    requestState.connectionReservation = null;
    requestState.secureState = null;
    requestState.responseSetHeader = null;
    requestState.responseSetHeaderProperty = null;
    requestState.responseListenersInstalled = false;
    requestState.responseFinishObserved = false;
    requestState.responseCloseObserved = false;
    requestState.responseErrorObserved = false;
    setDelete(downstreamOwnedRequests, requestState);
    if (secureState?.requestState === requestState) secureState.requestState = null;
    if (connectionReservation?.requestState === requestState) {
      connectionReservation.requestState = null;
      maybeReleaseConnectionReservation(connectionReservation);
    }
  }

  function maybeCompleteRequest(requestState) {
    if (
      requestState.terminalDetached
      || closeTerminal
      || requestState.completed
      || !requestState.handlerSettled
      || !requestState.responseSettled
    ) return;
    requestState.completed = true;
    cleanupRequest(requestState);
    setDelete(activeRequests, requestState);
    maybeFinishClose();
  }

  function settleResponse(requestState, clean) {
    if (requestState.terminalDetached || closeTerminal || requestState.responseSettled) return;
    requestState.responseSettled = true;
    requestState.responseClean = clean;
    maybeCompleteRequest(requestState);
  }

  function connectionReservationIsOwned(reservation) {
    return reservation !== null
      && reservation !== undefined
      && reservation.released === false
      && reservation.state !== CONNECTION_STATE.RELEASED
      && setHas(connectionReservations, reservation);
  }

  function maybeReleaseConnectionReservation(reservation) {
    if (
      !connectionReservationIsOwned(reservation)
      || reservation.secureLive
      || reservation.requestEligible
      || reservation.requestState !== null
    ) return false;
    reservation.released = true;
    reservation.state = CONNECTION_STATE.RELEASED;
    setDelete(connectionReservations, reservation);
    if (
      reservation.secureSocket !== null
      && weakMapGet(socketReservations, reservation.secureSocket) === reservation
    ) weakMapDelete(socketReservations, reservation.secureSocket);
    reservation.secureSocket = null;
    reservation.secureLive = false;
    reservation.requestEligible = false;
    reservation.requestState = null;
    reservation.revoking = false;
    return true;
  }

  function detachSecureStateForTerminal(reservation) {
    if (reservation.secureSocket === null) return;
    const secureState = mapGet(secureSockets, reservation.secureSocket);
    if (secureState === undefined) return;
    cancelTicket(secureState, 'headerDeadline');
    mapDelete(secureSockets, reservation.secureSocket);
    secureState.setupState = null;
    deactivateAbortCapability(secureState.abortCapabilityCell);
    if (secureState.requestState !== null) settleResponse(secureState.requestState, false);
  }

  function revokeConnectionReservation(reservation, candidateSocket = null) {
    if (!connectionReservationIsOwned(reservation)) {
      if (candidateSocket !== null) destroySocket(candidateSocket);
      return false;
    }
    reservation.state = CONNECTION_STATE.TERMINATING;
    reservation.requestEligible = false;
    detachSecureStateForTerminal(reservation);
    if (reservation.revoking) {
      maybeReleaseConnectionReservation(reservation);
      return true;
    }
    reservation.revoking = true;
    const secureSocket = reservation.secureSocket;
    if (secureSocket !== null) destroySocket(secureSocket);
    if (
      candidateSocket !== null
      && candidateSocket !== secureSocket
    ) destroySocket(candidateSocket);
    reservation.revoking = false;
    maybeReleaseConnectionReservation(reservation);
    return true;
  }

  function onSocketClose(socket) {
    if (closeTerminal) return;
    if (!beginSocketLifecycleOperation()) return;
    try {
      const capability = weakMapGet(socketCapabilities, socket);
      if (capability !== undefined) {
        if (capability.closed) return;
        capability.closed = true;
        capability.tracked = false;
        capability.listenersInstalled = false;
        removeListener(socket, capability.emitter, 'close', capability.onClose);
        removeListener(socket, capability.emitter, 'error', capability.onError);
        capability.onClose = null;
        capability.onError = null;
      }
      setDelete(trackedSockets, socket);
      const reservation = weakMapGet(socketReservations, socket);
      if (connectionReservationIsOwned(reservation)) {
        if (reservation.secureSocket === socket) reservation.secureLive = false;
        reservation.requestEligible = false;
        reservation.state = CONNECTION_STATE.TERMINATING;
        if (weakMapGet(socketReservations, socket) === reservation) {
          weakMapDelete(socketReservations, socket);
        }
        detachSecureStateForTerminal(reservation);
        if (!reservation.revoking) revokeConnectionReservation(reservation);
        else maybeReleaseConnectionReservation(reservation);
      } else {
        const secureState = mapGet(secureSockets, socket);
        if (secureState !== undefined) {
          cancelTicket(secureState, 'headerDeadline');
          mapDelete(secureSockets, socket);
          secureState.setupState = null;
          deactivateAbortCapability(secureState.abortCapabilityCell);
          if (secureState.requestState !== null) settleResponse(secureState.requestState, false);
        }
      }
      maybeFinishClose();
    } finally {
      endSocketLifecycleOperation();
    }
  }

  function trackSocket(socket) {
    if (closeTerminal || closePromise !== null) return null;
    if (!beginSocketLifecycleOperation()) return null;
    try {
      if (!setHas(trackedSockets, socket)) setAdd(trackedSockets, socket);
      if (closeTerminal || closePromise !== null || !setHas(trackedSockets, socket)) {
        return null;
      }
      const capability = captureSocketCapability(socket);
      if (capability === null) {
        setDelete(trackedSockets, socket);
        return null;
      }
      if (
        closeTerminal
        || closePromise !== null
        || weakMapGet(socketCapabilities, socket) !== capability
        || !setHas(trackedSockets, socket)
      ) return null;
      if (capability.closed || capability.destroyRequested) {
        if (!capability.tracked) setDelete(trackedSockets, socket);
        return null;
      }
      if (capability.tracked) {
        if (socketSetupOwned(socket, capability) && capability.listenersInstalled) {
          return capability;
        }
        markPermanentUncertainty();
        return null;
      }
      const onClose = OBJECT_FREEZE(() => onSocketClose(socket));
      const onError = OBJECT_FREEZE(() => {
        if (closeTerminal) return;
        const reservation = weakMapGet(socketReservations, socket);
        if (!revokeConnectionReservation(reservation)) destroySocket(socket);
      });
      const emitter = capability.emitter;
      const abandonTracking = () => {
        const reservation = weakMapGet(socketReservations, socket);
        const setupSealed = connectionReservationIsOwned(reservation)
          && reservation.secureSocket === socket
          && reservation.state === CONNECTION_STATE.TERMINATING
          && reservation.requestEligible === false
          && reservation.requestState === null;
        removeSocketSetupListenersBestEffort(socket, emitter, onClose, onError);
        if (closeTerminal) return;
        capability.onClose = null;
        capability.onError = null;
        capability.listenersInstalled = false;
        capability.tracked = false;
        setDelete(trackedSockets, socket);
        if (!capability.closed && !setupSealed) markPermanentUncertainty();
      };
      capability.onClose = onClose;
      capability.onError = onError;
      capability.tracked = true;
      try {
        REFLECT_APPLY(emitter.once, socket, ['close', onClose]);
        if (!socketSetupOwned(socket, capability)) {
          abandonTracking();
          return null;
        }
        REFLECT_APPLY(emitter.once, socket, ['error', onError]);
      } catch {
        abandonTracking();
        return null;
      }
      if (!socketSetupOwned(socket, capability)) {
        abandonTracking();
        return null;
      }
      capability.listenersInstalled = true;
      return capability;
    } finally {
      endSocketLifecycleOperation();
    }
  }

  function markFirstTlsOutcomeSocket(socket) {
    try {
      if (
        socket === null
        || (typeof socket !== 'object' && typeof socket !== 'function')
        || REFLECT_APPLY(IS_PROXY, undefined, [socket])
      ) return 'INVALID';
      if (REFLECT_APPLY(WEAK_SET_HAS, seenTlsOutcomeSockets, [socket])) {
        return 'DUPLICATE';
      }
      REFLECT_APPLY(WEAK_SET_ADD, seenTlsOutcomeSockets, [socket]);
      return 'FIRST';
    } catch {
      return 'INVALID';
    }
  }

  function consumeAcceptedHandshakeOutcome() {
    if (outstandingAcceptedHandshakes === 0) return false;
    outstandingAcceptedHandshakes -= 1;
    return true;
  }

  function sendUnavailable(response) {
    try {
      if (
        response === null
        || (typeof response !== 'object' && typeof response !== 'function')
        || ownOrInheritedValue(response, 'headersSent') === true
        || ownOrInheritedValue(response, 'writableEnded') === true
      ) return false;
      const setHeader = ownOrInheritedValue(response, 'setHeader');
      const end = ownOrInheritedValue(response, 'end');
      if (!safeCallable(setHeader) || !safeCallable(end)) return false;
      const body = REFLECT_APPLY(BUFFER_FROM, NATIVE_BUFFER, [FAILURE_TEXT, 'utf8']);
      response.statusCode = 503;
      REFLECT_APPLY(setHeader, response, ['Cache-Control', 'private, no-store, max-age=0']);
      REFLECT_APPLY(setHeader, response, ['Connection', 'close']);
      REFLECT_APPLY(setHeader, response, ['Content-Length', STRING_FROM(body.length)]);
      REFLECT_APPLY(setHeader, response, ['Content-Type', 'application/json']);
      REFLECT_APPLY(setHeader, response, ['X-Content-Type-Options', 'nosniff']);
      REFLECT_APPLY(end, response, [body]);
      return true;
    } catch {
      return false;
    }
  }

  function rejectParsed(response, socket, destroy = false) {
    increment('requestsRejected');
    const framed = sendUnavailable(response);
    if (destroy || !framed) destroySocket(socket);
    return framed;
  }

  function invokeServerShutdownOperation(operation) {
    if (!beginServerShutdownOperation()) return false;
    let clean = false;
    try {
      const result = REFLECT_APPLY(operation, undefined, []);
      if (result === undefined) clean = true;
      else markPermanentUncertainty();
    } catch {
      markPermanentUncertainty();
    } finally {
      endServerShutdownOperation();
    }
    return clean;
  }

  function stopAccepting() {
    acceptingConnections = false;
    if (serverCapability === null || listenerClosed || listenerCloseRequested) return true;
    listenerCloseRequested = true;
    const operation = serverCapability.close;
    return invokeServerShutdownOperation(operation);
  }

  function detachTerminalTicket(owner, slot, cancellationHandles) {
    const ticket = owner[slot];
    if (ticket === null) return;
    if (owner[slot] === ticket) owner[slot] = null;
    const cancellationRequired = ticket.active === true && ticket.handleReady === true;
    ticket.active = false;
    setDelete(ownedTimers, ticket);
    if (cancellationRequired) {
      cancellationHandles[cancellationHandles.length] = ticket.handle;
    }
    ticket.handle = undefined;
    ticket.handleReady = false;
  }

  function detachTerminalOwnerReferences() {
    const cleanup = {
      cancelOperation: cancel,
      cancellationHandles: [],
      responseOperations: [],
      socketOperations: [],
    };
    const cancellationHandles = cleanup.cancellationHandles;
    const responseOperations = cleanup.responseOperations;
    const socketOperations = cleanup.socketOperations;
    const terminalRequests = new NATIVE_SET();
    const terminalSecureStates = new NATIVE_SET();
    const terminalReservations = new NATIVE_SET();
    const terminalSockets = new NATIVE_SET();

    callbackDispatchCell.target = INERT_CALLBACK_DISPATCH;

    let values = snapshotSetValues(activeRequests);
    for (let index = 0; index < values.length; index += 1) {
      setAdd(terminalRequests, values[index]);
    }
    values = snapshotSetValues(activeHandlers);
    for (let index = 0; index < values.length; index += 1) {
      setAdd(terminalRequests, values[index]);
    }
    values = snapshotSetValues(downstreamOwnedRequests);
    for (let index = 0; index < values.length; index += 1) {
      setAdd(terminalRequests, values[index]);
    }
    values = snapshotMapValues(secureSockets);
    for (let index = 0; index < values.length; index += 1) {
      setAdd(terminalSecureStates, values[index]);
    }
    values = snapshotSetValues(connectionReservations);
    for (let index = 0; index < values.length; index += 1) {
      setAdd(terminalReservations, values[index]);
    }

    const reservations = snapshotSetValues(terminalReservations);
    for (let index = 0; index < reservations.length; index += 1) {
      const reservation = reservations[index];
      if (reservation.requestState !== null) {
        setAdd(terminalRequests, reservation.requestState);
      }
      if (reservation.secureSocket !== null) {
        setAdd(terminalSockets, reservation.secureSocket);
      }
    }

    let secureStates = snapshotSetValues(terminalSecureStates);
    for (let index = 0; index < secureStates.length; index += 1) {
      const secureState = secureStates[index];
      if (secureState.requestState !== null) {
        setAdd(terminalRequests, secureState.requestState);
      }
      if (secureState.socket !== null) setAdd(terminalSockets, secureState.socket);
    }
    let requestStates = snapshotSetValues(terminalRequests);
    for (let index = 0; index < requestStates.length; index += 1) {
      const requestState = requestStates[index];
      if (requestState.secureState !== null) {
        setAdd(terminalSecureStates, requestState.secureState);
      }
      if (requestState.socket !== null) setAdd(terminalSockets, requestState.socket);
    }
    secureStates = snapshotSetValues(terminalSecureStates);
    for (let index = 0; index < secureStates.length; index += 1) {
      const secureState = secureStates[index];
      if (secureState.requestState !== null) {
        setAdd(terminalRequests, secureState.requestState);
      }
      if (secureState.socket !== null) setAdd(terminalSockets, secureState.socket);
    }
    requestStates = snapshotSetValues(terminalRequests);

    values = snapshotSetValues(trackedSockets);
    for (let index = 0; index < values.length; index += 1) {
      setAdd(terminalSockets, values[index]);
    }
    for (let index = 0; index < requestStates.length; index += 1) {
      const requestState = requestStates[index];
      requestState.terminalDetached = true;
      detachOperationCompletion(requestState.handlerCompletionCell);
      setDelete(activeRequests, requestState);
      setDelete(activeHandlers, requestState);
      setDelete(downstreamOwnedRequests, requestState);
      detachTerminalTicket(requestState, 'deadline', cancellationHandles);
      requestState.abortRequested = true;
      if (
        requestState.response !== null
        && requestState.responseEmitter !== null
        && requestState.onResponseFinish !== null
      ) responseOperations[responseOperations.length] = {
        target: requestState.response,
        emitter: requestState.responseEmitter,
        name: 'finish',
        callback: requestState.onResponseFinish,
      };
      if (
        requestState.response !== null
        && requestState.responseEmitter !== null
        && requestState.onResponseClose !== null
      ) responseOperations[responseOperations.length] = {
        target: requestState.response,
        emitter: requestState.responseEmitter,
        name: 'close',
        callback: requestState.onResponseClose,
      };
      if (
        requestState.response !== null
        && requestState.responseEmitter !== null
        && requestState.onResponseError !== null
      ) responseOperations[responseOperations.length] = {
        target: requestState.response,
        emitter: requestState.responseEmitter,
        name: 'error',
        callback: requestState.onResponseError,
      };
      if (requestState.secureState?.requestState === requestState) {
        requestState.secureState.requestState = null;
      }
      if (requestState.connectionReservation?.requestState === requestState) {
        requestState.connectionReservation.requestState = null;
      }
    }

    for (let index = 0; index < secureStates.length; index += 1) {
      const secureState = secureStates[index];
      detachTerminalTicket(secureState, 'headerDeadline', cancellationHandles);
      if (secureState.socket !== null) mapDelete(secureSockets, secureState.socket);
      secureState.requestState = null;
    }
    values = snapshotSetValues(activeRequests);
    for (let index = 0; index < values.length; index += 1) {
      setDelete(activeRequests, values[index]);
    }
    values = snapshotSetValues(activeHandlers);
    for (let index = 0; index < values.length; index += 1) {
      setDelete(activeHandlers, values[index]);
    }
    values = snapshotSetValues(downstreamOwnedRequests);
    for (let index = 0; index < values.length; index += 1) {
      setDelete(downstreamOwnedRequests, values[index]);
    }
    const sockets = snapshotSetValues(terminalSockets);
    for (let index = 0; index < sockets.length; index += 1) {
      const socket = sockets[index];
      setDelete(trackedSockets, socket);
      weakMapDelete(socketReservations, socket);
      const capability = weakMapGet(socketCapabilities, socket);
      if (capability === undefined) continue;
      weakMapDelete(socketCapabilities, socket);
      const operation = {
        socket,
        emitter: capability.emitter,
        onClose: capability.onClose,
        onError: capability.onError,
        destroy: null,
      };
      if (
        !capability.closed
        && !capability.destroyRequested
        && capability.destroy !== null
      ) {
        capability.destroyRequested = true;
        operation.destroy = capability.destroy;
      }
      capability.tracked = false;
      capability.listenersInstalled = false;
      capability.socket = null;
      capability.emitter = null;
      capability.destroy = null;
      capability.onClose = null;
      capability.onError = null;
      socketOperations[socketOperations.length] = operation;
    }
    for (let index = 0; index < reservations.length; index += 1) {
      const reservation = reservations[index];
      setDelete(connectionReservations, reservation);
      reservation.released = true;
      reservation.state = CONNECTION_STATE.RELEASED;
      reservation.secureSocket = null;
      reservation.secureLive = false;
      reservation.requestEligible = false;
      reservation.requestState = null;
      reservation.revoking = false;
    }

    detachTerminalTicket(timerState, 'start', cancellationHandles);
    detachTerminalTicket(timerState, 'close', cancellationHandles);
    detachTerminalTicket(timerState, 'startPeriod', cancellationHandles);
    values = snapshotSetValues(ownedTimers);
    for (let index = 0; index < values.length; index += 1) {
      const ticket = values[index];
      const cancellationRequired = ticket.active === true && ticket.handleReady === true;
      ticket.active = false;
      setDelete(ownedTimers, ticket);
      if (cancellationRequired) {
        cancellationHandles[cancellationHandles.length] = ticket.handle;
      }
      ticket.handle = undefined;
      ticket.handleReady = false;
    }

    values = snapshotSetValues(activeAbortCapabilities);
    for (let index = 0; index < values.length; index += 1) {
      const abortCapabilityCell = values[index];
      abortCapabilityCell.operation = null;
      abortCapabilityCell.socket = null;
      abortCapabilityCell.context = null;
      setDelete(activeAbortCapabilities, abortCapabilityCell);
    }

    for (let index = 0; index < requestStates.length; index += 1) {
      const requestState = requestStates[index];
      requestState.socket = null;
      requestState.request = null;
      requestState.response = null;
      requestState.responseEmitter = null;
      requestState.onResponseFinish = null;
      requestState.onResponseClose = null;
      requestState.onResponseError = null;
      requestState.responseFinishSlotSnapshot = null;
      requestState.responseCloseSlotSnapshot = null;
      requestState.responseErrorSlotSnapshot = null;
      requestState.transportContext = null;
      requestState.requestAdmission = null;
      requestState.responseAdmission = null;
      requestState.responseEventsCount = null;
      requestState.responseMaxListeners = null;
      requestState.socketCapability = null;
      requestState.handlerCompletionCell = null;
      requestState.connectionReservation = null;
      requestState.secureState = null;
      requestState.responseSetHeader = null;
      requestState.responseSetHeaderProperty = null;
      requestState.responseListenersInstalled = false;
      requestState.deadline = null;
    }
    for (let index = 0; index < secureStates.length; index += 1) {
      const secureState = secureStates[index];
      secureState.socket = null;
      secureState.abort = null;
      secureState.abortCapabilityCell = null;
      secureState.transportContext = null;
      secureState.requestState = null;
      secureState.connectionReservation = null;
      secureState.tlsPolicySnapshot = null;
      secureState.headerDeadline = null;
      secureState.setupState = null;
    }
    outstandingAcceptedHandshakes = 0;
    serverShutdownOperationsInFlight = 0;
    socketLifecycleOperationsInFlight = 0;
    closeSetupOperationsInFlight = 0;
    trustedFactory = null;
    detachOperationCompletion(downstreamCloseCompletionCell);
    downstreamCloseCompletionCell = null;
    downstreamHandle = null;
    downstreamClose = null;
    schedule = null;
    cancel = null;
    serverCapability = null;
    startCapability = null;
    closeCapability = null;
    return cleanup;
  }

  function runBestEffortTerminalCleanup(cleanup) {
    const cancelOperation = cleanup.cancelOperation;
    if (cancelOperation !== null) {
      for (let index = 0; index < cleanup.cancellationHandles.length; index += 1) {
        let result;
        try {
          result = REFLECT_APPLY(
            cancelOperation,
            undefined,
            [cleanup.cancellationHandles[index]],
          );
        } catch {
          continue;
        }
        void result;
      }
    }
    for (let index = 0; index < cleanup.responseOperations.length; index += 1) {
      const operation = cleanup.responseOperations[index];
      try {
        REFLECT_APPLY(operation.emitter.removeListener, operation.target, [
          operation.name,
          operation.callback,
        ]);
      } catch {
        // Terminal cleanup is advisory and cannot rewrite the published result.
      }
      operation.target = null;
      operation.emitter = null;
      operation.callback = null;
    }
    for (let index = 0; index < cleanup.socketOperations.length; index += 1) {
      const operation = cleanup.socketOperations[index];
      if (operation.emitter !== null && operation.onClose !== null) {
        try {
          REFLECT_APPLY(operation.emitter.removeListener, operation.socket, [
            'close',
            operation.onClose,
          ]);
        } catch {
          // Terminal cleanup is advisory and cannot rewrite the published result.
        }
      }
      if (operation.emitter !== null && operation.onError !== null) {
        try {
          REFLECT_APPLY(operation.emitter.removeListener, operation.socket, [
            'error',
            operation.onError,
          ]);
        } catch {
          // Terminal cleanup is advisory and cannot rewrite the published result.
        }
      }
      if (operation.destroy !== null) {
        let result;
        try {
          result = REFLECT_APPLY(operation.destroy, operation.socket, []);
        } catch {
          result = undefined;
        }
        void result;
      }
      operation.socket = null;
      operation.emitter = null;
      operation.onClose = null;
      operation.onError = null;
      operation.destroy = null;
    }
    cleanup.cancelOperation = null;
    cleanup.cancellationHandles.length = 0;
    cleanup.responseOperations.length = 0;
    cleanup.socketOperations.length = 0;
  }

  function finishCloseUncertain() {
    if (closeCapability === null || closeTerminal) return;
    permanentUncertainty = true;
    admissionOpen = false;
    acceptingConnections = false;
    acceptingRequests = false;
    phase = PHASE.CLOSE_UNCERTAIN;
    if (timerRuntimeOperationsInFlight !== 0) return;
    if (rawConnectionOperationsInFlight !== 0) return;
    if (serverShutdownOperationsInFlight !== 0) return;
    if (socketLifecycleOperationsInFlight !== 0) return;
    if (closeSetupOperationsInFlight !== 0) return;
    if (startCapability !== null && !startSettled) {
      startSettled = true;
      if (counters.startUncertain === 0) increment('startUncertain');
      startCapability.reject(failure(CODE.startUncertain));
    }
    if (counters.closeUncertain === 0) increment('closeUncertain');
    closeTerminal = true;
    const terminalCloseCapability = closeCapability;
    const terminalCleanup = detachTerminalOwnerReferences();
    terminalMetricsSnapshot = captureMetricsSnapshot();
    terminalCloseCapability.reject(failure(CODE.closeUncertain));
    runBestEffortTerminalCleanup(terminalCleanup);
  }

  function failStart() {
    markPermanentUncertainty();
    stopAccepting();
    const sockets = snapshotSetValues(trackedSockets);
    for (let index = 0; index < sockets.length; index += 1) {
      destroySocket(sockets[index]);
    }
    if (startCapability === null || startSettled) return;
    const cancellationClean = cancelTicket(timerState, 'start');
    if (!cancellationClean) markPermanentUncertainty();
    startSettled = true;
    if (counters.startUncertain === 0) increment('startUncertain');
    startCapability.reject(failure(CODE.startUncertain));
  }

  function finishStartIfReady() {
    if (
      startCapability === null
      || startSettled
      || !factoryReturned
      || !listenInvoked
      || !listenReturned
      || !listeningObserved
      || permanentUncertainty
    ) return;
    if (!cancelTicket(timerState, 'start')) {
      failStart();
      return;
    }
    if (
      startSettled
      || permanentUncertainty
      || listenerCloseRequested
      || listenerClosed
      || counters.listenerErrors !== 0
      || phase !== PHASE.STARTING
    ) {
      failStart();
      return;
    }
    if (!increment('startSucceeded')) {
      failStart();
      return;
    }
    startSettled = true;
    phase = PHASE.LISTENING;
    startCapability.resolve(OBJECT_FREEZE({ status: 'LISTENING' }));
  }

  function onConnection(socket) {
    if (!startSettled || !listeningObserved) {
      increment('connectionsRejected');
      markPermanentUncertainty();
      destroyUntrackedSocket(socket);
      failStart();
      return;
    }
    beginStartPeriod();
    if (
      permanentUncertainty
      || !admissionOpen
      || !acceptingConnections
      || rawConnectionOperationsInFlight !== 1
      || startsUsed('connectionStarts') >= limits.maxConnectionStarts
    ) {
      increment('connectionsRejected');
      destroyUntrackedSocket(socket);
      return;
    }
    if (!increment('connectionStarts')) {
      destroyUntrackedSocket(socket);
      return;
    }
    const connectionBudgetSealed = startPeriodMs === null
      && counters.connectionStarts === limits.maxConnectionStarts;
    if (connectionBudgetSealed) {
      acceptingConnections = false;
      if (phase === PHASE.LISTENING) phase = PHASE.EXHAUSTED;
    }
    outstandingAcceptedHandshakes += 1;
    if (!increment('connectionsAccepted')) {
      outstandingAcceptedHandshakes -= 1;
      if (connectionBudgetSealed) stopAccepting();
      destroyUntrackedSocket(socket);
      return;
    }
    if (connectionBudgetSealed) stopAccepting();
  }

  function applicableServernameValid(value) {
    if (origin.servername === null) {
      return value === undefined || value === null || value === false || value === '';
    }
    return value === origin.servername;
  }

  function captureTlsPolicySnapshot(socket) {
    const alpn = captureOwnDataProperty(socket, 'alpnProtocol');
    // Node reports false for a client that offered no protocol at all. HTTPS
    // means HTTP/1.1 then. Any other negotiated protocol is refused.
    if (alpn === null || (alpn.value !== 'http/1.1' && alpn.value !== false)) return null;
    const servername = captureOwnDataProperty(socket, 'servername');
    if (servername === null || !applicableServernameValid(servername.value)) return null;
    return OBJECT_FREEZE({ alpn, servername });
  }

  function sameTlsPolicySnapshot(socket, snapshot) {
    return snapshot !== null
      && sameCapturedOwnDataProperty(socket, 'alpnProtocol', snapshot.alpn)
      && sameCapturedOwnDataProperty(socket, 'servername', snapshot.servername);
  }

  function secureHeaderSetupOwned(socket, capability, secureState) {
    const ticket = secureState.headerDeadline;
    const connectionReservation = secureState.connectionReservation;
    return !closeTerminal
      && closePromise === null
      && startSettled
      && listeningObserved
      && !permanentUncertainty
      && admissionOpen
      && timerRuntimeOperationsInFlight === 0
      && secureState.setupState === SECURE_SETUP.INSTALLING_HEADER_DEADLINE
      && secureState.socket === socket
      && secureState.requestStarted === false
      && secureState.requestState === null
      && connectionReservationIsOwned(connectionReservation)
      && connectionReservation.state === CONNECTION_STATE.PROMOTING
      && connectionReservation.secureSocket === socket
      && connectionReservation.secureLive === true
      && connectionReservation.requestEligible === false
      && connectionReservation.requestState === null
      && weakMapGet(socketReservations, socket) === connectionReservation
      && secureState.tlsPolicySnapshot !== null
      && secureState.abort !== null
      && secureState.abortCapabilityCell !== null
      && secureState.abortCapabilityCell.socket === socket
      && secureState.abortCapabilityCell.context === secureState.transportContext
      && secureState.transportContext !== null
      && setHas(activeAbortCapabilities, secureState.abortCapabilityCell)
      && mapGet(secureSockets, socket) === secureState
      && weakMapGet(socketCapabilities, socket) === capability
      && capability.socket === socket
      && capability.closed === false
      && capability.destroyRequested === false
      && capability.tracked === true
      && capability.listenersInstalled === true
      && setHas(trackedSockets, socket)
      && ticket !== null
      && ticket.active === true
      && ticket.handleReady === true
      && setHas(ownedTimers, ticket);
  }

  function destroyTlsOutcomeSocket(socket) {
    const reservation = weakMapGet(socketReservations, socket);
    if (
      connectionReservationIsOwned(reservation)
      && reservation.secureSocket === socket
    ) return revokeConnectionReservation(reservation);
    if (setHas(trackedSockets, socket)) return destroySocket(socket);
    return destroyUntrackedSocket(socket);
  }

  function onSecureConnection(socket) {
    const outcome = markFirstTlsOutcomeSocket(socket);
    if (outcome !== 'FIRST') {
      increment('tlsRejected');
      destroyTlsOutcomeSocket(socket);
      return;
    }
    if (!startSettled || !listeningObserved) {
      increment('tlsRejected');
      markPermanentUncertainty();
      destroyUntrackedSocket(socket);
      failStart();
      return;
    }
    if (!consumeAcceptedHandshakeOutcome()) {
      increment('tlsRejected');
      destroyUntrackedSocket(socket);
      return;
    }
    if (
      permanentUncertainty
      || !admissionOpen
      || closePromise !== null
      || setSize(connectionReservations) >= limits.maxConcurrentSockets
    ) {
      increment('tlsRejected');
      destroyUntrackedSocket(socket);
      return;
    }
    if (
      weakMapGet(socketReservations, socket) !== undefined
      || weakMapGet(socketCapabilities, socket) !== undefined
      || mapGet(secureSockets, socket) !== undefined
      || setHas(trackedSockets, socket)
    ) {
      increment('tlsRejected');
      destroyTlsOutcomeSocket(socket);
      return;
    }
    const connectionReservation = {
      state: CONNECTION_STATE.PROMOTING,
      secureSocket: socket,
      secureLive: true,
      requestEligible: false,
      requestState: null,
      revoking: false,
      released: false,
    };
    setAdd(connectionReservations, connectionReservation);
    weakMapSet(socketReservations, socket, connectionReservation);
    const secureCapability = trackSocket(socket);
    if (
      closeTerminal
    ) return;
    if (
      permanentUncertainty
      || !admissionOpen
      || secureCapability === null
      || secureCapability === undefined
      || secureCapability.closed
      || secureCapability.destroyRequested
      || !secureCapability.tracked
      || !secureCapability.listenersInstalled
      || !connectionReservationIsOwned(connectionReservation)
      || connectionReservation.state !== CONNECTION_STATE.PROMOTING
      || connectionReservation.secureSocket !== socket
      || connectionReservation.secureLive !== true
      || connectionReservation.requestEligible !== false
      || connectionReservation.requestState !== null
      || weakMapGet(socketReservations, socket) !== connectionReservation
      || !setHas(trackedSockets, socket)
    ) {
      increment('tlsRejected');
      if (connectionReservationIsOwned(connectionReservation)) {
        revokeConnectionReservation(connectionReservation);
      } else {
        destroyTlsOutcomeSocket(socket);
      }
      return;
    }
    const tlsPolicySnapshot = captureTlsPolicySnapshot(socket);
    if (
      permanentUncertainty
      || !admissionOpen
      || secureCapability.closed
      || secureCapability.destroyRequested
      || !secureCapability.tracked
      || !secureCapability.listenersInstalled
      || !connectionReservationIsOwned(connectionReservation)
      || connectionReservation.state !== CONNECTION_STATE.PROMOTING
      || connectionReservation.secureSocket !== socket
      || connectionReservation.secureLive !== true
      || connectionReservation.requestEligible !== false
      || connectionReservation.requestState !== null
      || weakMapGet(socketReservations, socket) !== connectionReservation
      || !setHas(trackedSockets, socket)
      || tlsPolicySnapshot === null
    ) {
      increment('tlsRejected');
      revokeConnectionReservation(connectionReservation);
      return;
    }
    const peerToken = REFLECT_APPLY(NATIVE_SYMBOL, undefined, []);
    const secureState = {
      socket,
      abort: null,
      abortCapabilityCell: null,
      transportContext: null,
      requestStarted: false,
      requestState: null,
      connectionReservation,
      tlsPolicySnapshot,
      headerDeadline: null,
      setupState: SECURE_SETUP.INSTALLING_HEADER_DEADLINE,
    };
    const abortCapabilityCell = {
      operation: null,
      socket,
      context: null,
    };
    const abort = OBJECT_FREEZE(function abortOwnedHttpsSocket() {
      const operation = abortCapabilityCell.operation;
      if (operation === null) return;
      REFLECT_APPLY(operation, undefined, []);
    });
    const transportContext = OBJECT_FREEZE({
      peerToken,
      abort,
    });
    abortCapabilityCell.context = transportContext;
    abortCapabilityCell.operation = OBJECT_FREEZE(function performOwnedHttpsSocketAbort() {
      const ownedSocket = abortCapabilityCell.socket;
      if (ownedSocket === null) return;
      increment('aborts');
      destroySocket(ownedSocket);
    });
    secureState.abort = abort;
    secureState.abortCapabilityCell = abortCapabilityCell;
    secureState.transportContext = transportContext;
    setAdd(activeAbortCapabilities, abortCapabilityCell);
    mapSet(secureSockets, socket, secureState);
    const scheduled = scheduleTicket(
      secureState,
      'headerDeadline',
      limits.headerDeadlineMs,
      () => {
        increment('deadlineExpirations');
        destroySocket(socket);
      },
    );
    if (closeTerminal) return;
    if (!scheduled) {
      markPermanentUncertainty();
      revokeConnectionReservation(connectionReservation);
      return;
    }
    if (
      !secureHeaderSetupOwned(socket, secureCapability, secureState)
      || !sameTlsPolicySnapshot(socket, tlsPolicySnapshot)
    ) {
      markPermanentUncertainty();
      revokeConnectionReservation(connectionReservation);
      return;
    }
    secureState.setupState = SECURE_SETUP.REQUEST_ELIGIBLE;
    connectionReservation.state = CONNECTION_STATE.REQUEST_ELIGIBLE;
    connectionReservation.requestEligible = true;
  }

  function settleHandler(requestState, clean) {
    if (requestState.terminalDetached || closeTerminal || requestState.handlerSettled) return;
    requestState.handlerSettled = true;
    setDelete(activeHandlers, requestState);
    increment('handlersSettled');
    if (!clean) {
      increment('handlerFailures');
      destroySocket(requestState.socket);
    }
    maybeCompleteRequest(requestState);
  }

  function failHandlerCompletionContract(requestState) {
    if (requestState.terminalDetached || closeTerminal) return;
    markPermanentUncertainty();
    if (!requestState.handlerSettled) settleHandler(requestState, false);
    else {
      increment('handlerFailures');
      destroySocket(requestState.socket);
    }
  }

  function captureResponseListener(listener) {
    try {
      if (
        typeof listener !== 'function'
        || REFLECT_APPLY(IS_PROXY, undefined, [listener])
      ) return null;
      const listenerDescriptor = REFLECT_APPLY(
        REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
        NATIVE_REFLECT,
        [listener, 'listener'],
      );
      if (
        listenerDescriptor !== undefined
        && !OBJECT_HAS_OWN(listenerDescriptor, 'value')
      ) return null;
      return OBJECT_FREEZE({
        listener,
        listenerDescriptor: listenerDescriptor === undefined
          ? undefined
          : OBJECT_FREEZE(listenerDescriptor),
      });
    } catch {
      return null;
    }
  }

  function captureResponseEventSlot(requestState, name, requireExactEvents = true) {
    try {
      const eventsDescriptor = REFLECT_APPLY(
        REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
        NATIVE_REFLECT,
        [requestState.response, '_events'],
      );
      if (
        !(requireExactEvents
          ? samePropertyDescriptor(requestState.responseAdmission.events, eventsDescriptor)
          : sameDataPropertyDescriptorSurface(
            requestState.responseAdmission.events,
            eventsDescriptor,
          ))
        || !OBJECT_HAS_OWN(eventsDescriptor, 'value')
        || eventsDescriptor.value === null
        || typeof eventsDescriptor.value !== 'object'
        || REFLECT_APPLY(IS_PROXY, undefined, [eventsDescriptor.value])
        || !isListenerTable(eventsDescriptor.value)
      ) return null;
      const eventDescriptor = REFLECT_APPLY(
        REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
        NATIVE_REFLECT,
        [eventsDescriptor.value, name],
      );
      // Node 26 keeps a place for each usual event, also without a listener.
      if (eventDescriptor === undefined || (OBJECT_HAS_OWN(eventDescriptor, 'value') && eventDescriptor.value === undefined)) {
        return OBJECT_FREEZE({
          eventsDescriptor: OBJECT_FREEZE(eventsDescriptor),
          eventDescriptor: undefined,
          container: undefined,
          array: false,
          lengthDescriptor: undefined,
          indexDescriptors: OBJECT_FREEZE([]),
          entries: OBJECT_FREEZE([]),
        });
      }
      if (!OBJECT_HAS_OWN(eventDescriptor, 'value')) return null;
      const container = eventDescriptor.value;
      if (
        container === null
        || (typeof container !== 'object' && typeof container !== 'function')
        || REFLECT_APPLY(IS_PROXY, undefined, [container])
      ) return null;
      const entries = [];
      const indexDescriptors = [];
      let lengthDescriptor;
      const array = REFLECT_APPLY(ARRAY_IS_ARRAY, NATIVE_ARRAY, [container]);
      if (array) {
        if (
          REFLECT_APPLY(REFLECT_GET_PROTOTYPE_OF, NATIVE_REFLECT, [container])
            !== ARRAY_PROTOTYPE
        ) return null;
        lengthDescriptor = REFLECT_APPLY(
          REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
          NATIVE_REFLECT,
          [container, 'length'],
        );
        if (
          lengthDescriptor === undefined
          || !OBJECT_HAS_OWN(lengthDescriptor, 'value')
          || !NUMBER_IS_SAFE_INTEGER(lengthDescriptor.value)
          || lengthDescriptor.value < 1
          || lengthDescriptor.value > MAX_HEADER_COUNT
        ) return null;
      } else {
        const entry = captureResponseListener(container);
        if (entry === null) return null;
        entries.push(entry);
        return OBJECT_FREEZE({
          eventsDescriptor: OBJECT_FREEZE(eventsDescriptor),
          eventDescriptor: OBJECT_FREEZE(eventDescriptor),
          container,
          array: false,
          lengthDescriptor: undefined,
          indexDescriptors: OBJECT_FREEZE(indexDescriptors),
          entries: OBJECT_FREEZE(entries),
        });
      }
      for (let index = 0; index < lengthDescriptor.value; index += 1) {
        const candidateDescriptor = REFLECT_APPLY(
          REFLECT_GET_OWN_PROPERTY_DESCRIPTOR,
          NATIVE_REFLECT,
          [container, STRING_FROM(index)],
        );
        if (
          candidateDescriptor === undefined
          || !OBJECT_HAS_OWN(candidateDescriptor, 'value')
        ) return null;
        const entry = captureResponseListener(candidateDescriptor.value);
        if (entry === null) return null;
        indexDescriptors.push(OBJECT_FREEZE(candidateDescriptor));
        entries.push(entry);
      }
      return OBJECT_FREEZE({
        eventsDescriptor: OBJECT_FREEZE(eventsDescriptor),
        eventDescriptor: OBJECT_FREEZE(eventDescriptor),
        container,
        array: true,
        lengthDescriptor: OBJECT_FREEZE(lengthDescriptor),
        indexDescriptors: OBJECT_FREEZE(indexDescriptors),
        entries: OBJECT_FREEZE(entries),
      });
    } catch {
      return null;
    }
  }

  function sameResponseEventSlotSnapshot(expected, current) {
    if (expected === null || current === null) return false;
    if (
      !samePropertyDescriptor(expected.eventsDescriptor, current.eventsDescriptor)
      || !samePropertyDescriptor(expected.eventDescriptor, current.eventDescriptor)
      || expected.container !== current.container
      || expected.array !== current.array
      || !samePropertyDescriptor(expected.lengthDescriptor, current.lengthDescriptor)
      || expected.indexDescriptors.length !== current.indexDescriptors.length
      || expected.entries.length !== current.entries.length
    ) return false;
    for (let index = 0; index < expected.entries.length; index += 1) {
      if (
        !samePropertyDescriptor(
          expected.indexDescriptors[index],
          current.indexDescriptors[index],
        )
        || expected.entries[index].listener !== current.entries[index].listener
        || !samePropertyDescriptor(
          expected.entries[index].listenerDescriptor,
          current.entries[index].listenerDescriptor,
        )
      ) return false;
    }
    return true;
  }

  function sameSettledResponseEventSlotSubset(expected, current, callback) {
    if (
      expected === null
      || current === null
      || !expected.array
      || expected.entries.length < 2
      || expected.indexDescriptors.length !== expected.entries.length
      || !samePropertyDescriptor(expected.eventsDescriptor, current.eventsDescriptor)
      || !sameDataPropertyDescriptorSurface(
        expected.eventDescriptor,
        current.eventDescriptor,
      )
      || current.entries.length < 1
      || current.entries.length > expected.entries.length
    ) return false;
    const expectedOwnerIndex = expected.entries.length - 1;
    const currentOwnerIndex = current.entries.length - 1;
    if (
      expected.entries[expectedOwnerIndex].listener !== callback
      || expected.entries[expectedOwnerIndex].listenerDescriptor !== undefined
      || current.entries[currentOwnerIndex].listener !== callback
      || current.entries[currentOwnerIndex].listenerDescriptor !== undefined
    ) return false;
    let ownerMatches = 0;
    for (let index = 0; index < current.entries.length; index += 1) {
      const entry = current.entries[index];
      if (entry.listener === callback) ownerMatches += 1;
      if (entry.listenerDescriptor?.value === callback) return false;
    }
    if (ownerMatches !== 1) return false;
    if (current.array) {
      if (
        current.entries.length < 2
        || !sameDataPropertyDescriptorSurface(
          expected.lengthDescriptor,
          current.lengthDescriptor,
        )
        || current.lengthDescriptor.value !== current.entries.length
        || current.indexDescriptors.length !== current.entries.length
      ) return false;
    } else if (
      current.entries.length !== 1
      || current.container !== callback
      || current.lengthDescriptor !== undefined
      || current.indexDescriptors.length !== 0
    ) return false;
    let expectedIndex = 0;
    for (let currentIndex = 0; currentIndex < currentOwnerIndex; currentIndex += 1) {
      let matched = false;
      while (expectedIndex < expectedOwnerIndex) {
        if (
          expected.entries[expectedIndex].listener
            === current.entries[currentIndex].listener
          && samePropertyDescriptor(
            expected.entries[expectedIndex].listenerDescriptor,
            current.entries[currentIndex].listenerDescriptor,
          )
          && samePropertyDescriptor(
            expected.indexDescriptors[expectedIndex],
            current.indexDescriptors[currentIndex],
          )
        ) {
          matched = true;
          expectedIndex += 1;
          break;
        }
        expectedIndex += 1;
      }
      if (!matched) return false;
    }
    return !current.array || samePropertyDescriptor(
      expected.indexDescriptors[expectedOwnerIndex],
      current.indexDescriptors[currentOwnerIndex],
    );
  }

  function responseEventSlotCanAppend(slot) {
    if (slot === null || slot.entries.length >= MAX_HEADER_COUNT) return false;
    if (slot.eventDescriptor === undefined) {
      return REFLECT_APPLY(
        OBJECT_IS_EXTENSIBLE,
        NATIVE_OBJECT,
        [slot.eventsDescriptor.value],
      );
    }
    if (slot.eventDescriptor.writable !== true) return false;
    if (!slot.array) return true;
    return slot.lengthDescriptor.writable === true
      && REFLECT_APPLY(OBJECT_IS_EXTENSIBLE, NATIVE_OBJECT, [slot.container]);
  }

  function standardAssignedDataProperty(descriptor, value) {
    return descriptor !== undefined
      && OBJECT_HAS_OWN(descriptor, 'value')
      && descriptor.value === value
      && descriptor.configurable === true
      && descriptor.enumerable === true
      && descriptor.writable === true;
  }

  function captureRegisteredResponseCallback(
    requestState,
    name,
    callback,
    beforeSlot,
    beforeEventsCount,
  ) {
    const afterBookkeeping = captureResponseBookkeeping(requestState.response);
    const afterSlot = captureResponseEventSlot(requestState, name);
    const countIncrement = beforeSlot.eventDescriptor === undefined ? 1 : 0;
    const expectedCount = beforeEventsCount.value + countIncrement;
    if (
      afterBookkeeping === null
      || afterSlot === null
      || !NUMBER_IS_SAFE_INTEGER(expectedCount)
      || afterBookkeeping.eventsCount.owner !== beforeEventsCount.owner
      || !sameDataPropertyDescriptorSurface(
        beforeEventsCount.descriptor,
        afterBookkeeping.eventsCount.descriptor,
      )
      || afterBookkeeping.eventsCount.value !== expectedCount
      || !sameCapturedDataProperty(
        requestState.response,
        '_maxListeners',
        requestState.responseMaxListeners,
      )
      || !samePropertyDescriptor(beforeSlot.eventsDescriptor, afterSlot.eventsDescriptor)
      || afterSlot.entries.length !== beforeSlot.entries.length + 1
      || afterSlot.entries[afterSlot.entries.length - 1].listener !== callback
      || afterSlot.entries[afterSlot.entries.length - 1].listenerDescriptor !== undefined
    ) return null;
    for (let index = 0; index < beforeSlot.entries.length; index += 1) {
      if (
        beforeSlot.entries[index].listener !== afterSlot.entries[index].listener
        || !samePropertyDescriptor(
          beforeSlot.entries[index].listenerDescriptor,
          afterSlot.entries[index].listenerDescriptor,
        )
      ) return null;
    }
    if (beforeSlot.eventDescriptor === undefined) {
      if (
        afterSlot.array
        || afterSlot.container !== callback
        || !standardAssignedDataProperty(afterSlot.eventDescriptor, callback)
        || afterSlot.lengthDescriptor !== undefined
        || afterSlot.indexDescriptors.length !== 0
      ) return null;
    } else if (!beforeSlot.array) {
      if (
        !afterSlot.array
        || !sameDataPropertyDescriptorSurface(
          beforeSlot.eventDescriptor,
          afterSlot.eventDescriptor,
        )
        || afterSlot.container === beforeSlot.container
        || afterSlot.lengthDescriptor?.value !== 2
        || afterSlot.indexDescriptors.length !== 2
        || !standardAssignedDataProperty(
          afterSlot.indexDescriptors[0],
          beforeSlot.container,
        )
        || !standardAssignedDataProperty(afterSlot.indexDescriptors[1], callback)
      ) return null;
    } else {
      if (
        !afterSlot.array
        || afterSlot.container !== beforeSlot.container
        || !samePropertyDescriptor(
          beforeSlot.eventDescriptor,
          afterSlot.eventDescriptor,
        )
        || !sameDataPropertyDescriptorSurface(
          beforeSlot.lengthDescriptor,
          afterSlot.lengthDescriptor,
        )
        || afterSlot.lengthDescriptor.value !== beforeSlot.lengthDescriptor.value + 1
        || afterSlot.indexDescriptors.length !== beforeSlot.indexDescriptors.length + 1
      ) return null;
      for (let index = 0; index < beforeSlot.indexDescriptors.length; index += 1) {
        if (!samePropertyDescriptor(
          beforeSlot.indexDescriptors[index],
          afterSlot.indexDescriptors[index],
        )) return null;
      }
      if (!standardAssignedDataProperty(
        afterSlot.indexDescriptors[afterSlot.indexDescriptors.length - 1],
        callback,
      )) return null;
    }
    return OBJECT_FREEZE({
      slotSnapshot: afterSlot,
      eventsCount: afterBookkeeping.eventsCount,
    });
  }

  function responseSettlementOwned(requestState) {
    for (const [name, callback] of [
      ['finish', requestState.onResponseFinish],
      ['close', requestState.onResponseClose],
      ['error', requestState.onResponseError],
    ]) {
      const slotSnapshot = name === 'finish'
        ? requestState.responseFinishSlotSnapshot
        : name === 'close'
          ? requestState.responseCloseSlotSnapshot
          : requestState.responseErrorSlotSnapshot;
      if (callback === null || slotSnapshot === null) return false;
      const currentSlot = captureResponseEventSlot(requestState, name);
      if (!sameResponseEventSlotSnapshot(slotSnapshot, currentSlot)) return false;
      const entries = currentSlot.entries;
      let matches = 0;
      for (let index = 0; index < entries.length; index += 1) {
        const entry = entries[index];
        if (entry.listener === callback) {
          if (entry.listenerDescriptor !== undefined) return false;
          matches += 1;
          continue;
        }
        if (entry.listenerDescriptor?.value === callback) return false;
      }
      if (
        matches !== 1
        || entries[entries.length - 1].listener !== callback
      ) return false;
    }
    return true;
  }

  function inspectRequestAdmission(requestState, requireDeadline = false) {
    if (
      requestState.terminalDetached
      || closeTerminal
      || requestState.completed
    ) return 'DETACHED';
    if (closePromise !== null || !admissionOpen) return 'CLOSED';
    const currentAdmission = captureRequestAdmission(
      requestState.request,
      origin.authority,
      limits,
      allowedTargets,
      officialRoute,
      originalGrantRoute,
      issuedGrantRoutes,
    );
    if (!sameRequestAdmission(requestState.requestAdmission, currentAdmission)) {
      return 'DRIFT';
    }
    if (requestState.responseSettled) return 'SETTLED';
    if (!sameResponseAdmission(
      requestState.response,
      requestState.responseAdmission,
      requestState.responseEventsCount,
      requestState.responseMaxListeners,
    )) {
      return 'OWNERSHIP';
    }
    if (!sameResponseMethodSurface(
      requestState.response,
      requestState.responseEmitter,
      requestState.responseSetHeaderProperty,
    )) return 'OWNERSHIP';
    if (
      requestState.responseListenersInstalled
      && !responseSettlementOwned(requestState)
    ) return 'OWNERSHIP';
    if (permanentUncertainty) return 'UNCERTAIN';
    if (
      requestState.completed
      || requestState.handlerSettled
      || !setHas(activeRequests, requestState)
      || !setHas(activeHandlers, requestState)
      || weakMapGet(socketCapabilities, requestState.socket) !== requestState.socketCapability
      || requestState.socketCapability.closed
      || requestState.socketCapability.destroyRequested
      || !requestState.socketCapability.tracked
      || !requestState.socketCapability.listenersInstalled
      || !setHas(trackedSockets, requestState.socket)
      || mapGet(secureSockets, requestState.socket) !== requestState.secureState
      || !connectionReservationIsOwned(requestState.connectionReservation)
      || requestState.connectionReservation.state !== CONNECTION_STATE.REQUEST_ACTIVE
      || requestState.connectionReservation.secureSocket !== requestState.socket
      || requestState.connectionReservation.secureLive !== true
      || requestState.connectionReservation.requestEligible !== false
      || requestState.connectionReservation.requestState !== requestState
      || weakMapGet(socketReservations, requestState.socket)
        !== requestState.connectionReservation
      || requestState.secureState.connectionReservation
        !== requestState.connectionReservation
      || requestState.secureState.setupState !== SECURE_SETUP.REQUEST_ELIGIBLE
      || requestState.secureState.requestStarted !== true
      || requestState.secureState.requestState !== requestState
    ) return 'OWNERSHIP';
    if (!sameTlsPolicySnapshot(
      requestState.socket,
      requestState.secureState.tlsPolicySnapshot,
    )) return 'TLS_POLICY';
    if (
      !requestState.requestStartReserved
      && (
        !acceptingRequests
        || startsUsed('requestStarts') >= limits.maxRequestStarts
      )
    ) return 'CAPACITY';
    if (requireDeadline && requestState.deadline === null) return 'DEADLINE';
    if (setSize(activeRequests) > limits.maxConcurrentRequests) return 'CAPACITY';
    return 'READY';
  }

  function settleUnstartedHandler(requestState) {
    if (requestState.handlerSettled) return;
    requestState.handlerSettled = true;
    setDelete(activeHandlers, requestState);
  }

  function abandonRequestAdmission(requestState, uncertain) {
    increment('requestsRejected');
    if (uncertain) markPermanentUncertainty();
    destroySocket(requestState.socket);
    settleUnstartedHandler(requestState);
    maybeCompleteRequest(requestState);
  }

  function rejectOwnedRequest(requestState) {
    increment('requestsRejected');
    const framed = sendUnavailable(requestState.response);
    if (!framed) destroySocket(requestState.socket);
    settleUnstartedHandler(requestState);
    maybeCompleteRequest(requestState);
  }

  function handleRequestAdmissionFailure(requestState, status) {
    if (status === 'DETACHED') return;
    if (status === 'CAPACITY') {
      rejectOwnedRequest(requestState);
      return;
    }
    const uncertain = status === 'DRIFT'
      || status === 'OWNERSHIP'
      || status === 'TLS_POLICY'
      || status === 'DEADLINE'
      || (status === 'SETTLED' && closePromise === null);
    abandonRequestAdmission(requestState, uncertain);
  }

  function registerResponse(requestState) {
    const emitter = requestState.responseEmitter;
    const onFinish = OBJECT_FREEZE(() => {
      if (requestState.terminalDetached || closeTerminal) return;
      requestState.responseFinishObserved = true;
      settleResponse(requestState, true);
    });
    const onClose = OBJECT_FREEZE(() => {
      if (requestState.terminalDetached || closeTerminal) return;
      requestState.responseCloseObserved = true;
      settleResponse(requestState, false);
    });
    const onError = OBJECT_FREEZE(() => {
      if (requestState.terminalDetached || closeTerminal) return;
      requestState.responseErrorObserved = true;
      settleResponse(requestState, false);
    });
    requestState.onResponseFinish = onFinish;
    requestState.onResponseClose = onClose;
    requestState.onResponseError = onError;
    try {
      const beforeFinish = captureResponseEventSlot(requestState, 'finish');
      if (
        !responseEventSlotCanAppend(beforeFinish)
        || requestState.responseEventsCount.value === NUMBER_MAX_SAFE_INTEGER
      ) return 'OWNERSHIP';
      REFLECT_APPLY(emitter.on, requestState.response, ['finish', onFinish]);
      const finishCapture = captureRegisteredResponseCallback(
        requestState,
        'finish',
        onFinish,
        beforeFinish,
        requestState.responseEventsCount,
      );
      if (finishCapture === null) return 'OWNERSHIP';
      requestState.responseFinishSlotSnapshot = finishCapture.slotSnapshot;
      requestState.responseEventsCount = finishCapture.eventsCount;
      let status = inspectRequestAdmission(requestState);
      if (status !== 'READY') return status;
      const beforeClose = captureResponseEventSlot(requestState, 'close');
      if (
        !responseEventSlotCanAppend(beforeClose)
        || requestState.responseEventsCount.value === NUMBER_MAX_SAFE_INTEGER
      ) return 'OWNERSHIP';
      REFLECT_APPLY(emitter.on, requestState.response, ['close', onClose]);
      const closeCapture = captureRegisteredResponseCallback(
        requestState,
        'close',
        onClose,
        beforeClose,
        requestState.responseEventsCount,
      );
      if (closeCapture === null) return 'OWNERSHIP';
      requestState.responseCloseSlotSnapshot = closeCapture.slotSnapshot;
      requestState.responseEventsCount = closeCapture.eventsCount;
      status = inspectRequestAdmission(requestState);
      if (status !== 'READY') return status;
      const beforeError = captureResponseEventSlot(requestState, 'error');
      if (
        !responseEventSlotCanAppend(beforeError)
        || requestState.responseEventsCount.value === NUMBER_MAX_SAFE_INTEGER
      ) return 'OWNERSHIP';
      REFLECT_APPLY(emitter.on, requestState.response, ['error', onError]);
      const errorCapture = captureRegisteredResponseCallback(
        requestState,
        'error',
        onError,
        beforeError,
        requestState.responseEventsCount,
      );
      if (errorCapture === null) return 'OWNERSHIP';
      requestState.responseErrorSlotSnapshot = errorCapture.slotSnapshot;
      requestState.responseEventsCount = errorCapture.eventsCount;
      requestState.responseListenersInstalled = true;
      return inspectRequestAdmission(requestState);
    } catch {
      return 'OWNERSHIP';
    }
  }

  function requestAbort(requestState) {
    if (requestState.abortRequested) return true;
    requestState.abortRequested = true;
    try {
      REFLECT_APPLY(requestState.transportContext.abort, undefined, []);
      return true;
    } catch {
      markPermanentUncertainty();
      return false;
    }
  }

  function requestDeadline(requestState) {
    if (requestState.terminalDetached || closeTerminal) return;
    increment('deadlineExpirations');
    markPermanentUncertainty();
    detachOperationCompletion(requestState.handlerCompletionCell);
    requestState.handlerCompletionCell = null;
    requestAbort(requestState);
    settleHandler(requestState, false);
  }

  function onRequest(request, response, forcedRejection = false) {
    const requestAdmission = captureRequestAdmission(
      request,
      origin.authority,
      limits,
      allowedTargets,
      officialRoute,
      originalGrantRoute,
      issuedGrantRoutes,
    );
    if (requestAdmission === null) {
      increment('requestsRejected');
      markPermanentUncertainty();
      const sockets = snapshotSetValues(trackedSockets);
      for (let index = 0; index < sockets.length; index += 1) {
        destroySocket(sockets[index]);
      }
      return;
    }
    const socket = requestAdmission.socket;
    const secureState = mapGet(secureSockets, socket);
    if (secureState === undefined) {
      const setupReservation = weakMapGet(socketReservations, socket);
      if (
        connectionReservationIsOwned(setupReservation)
        && setupReservation.secureSocket === socket
        && setupReservation.requestEligible === false
        && setupReservation.requestState === null
      ) {
        setupReservation.state = CONNECTION_STATE.TERMINATING;
        setupReservation.requestEligible = false;
        increment('requestsRejected');
        sendUnavailable(response);
        revokeConnectionReservation(setupReservation);
        return;
      }
    }
    if (!startSettled || !listeningObserved || secureState === undefined) {
      increment('requestsRejected');
      if (!startSettled || !listeningObserved) {
        markPermanentUncertainty();
        destroySocket(socket);
        failStart();
      } else {
        const framed = sendUnavailable(response);
        if (!framed) destroySocket(socket);
      }
      return;
    }
    const connectionReservation = secureState.connectionReservation;
    const socketCapability = weakMapGet(socketCapabilities, socket);
    if (
      socketCapability === undefined
      || socketCapability.closed
      || socketCapability.destroyRequested
      || !socketCapability.tracked
      || !socketCapability.listenersInstalled
      || !setHas(trackedSockets, socket)
    ) {
      increment('requestsRejected');
      destroySocket(socket);
      return;
    }
    if (
      secureState.setupState !== SECURE_SETUP.REQUEST_ELIGIBLE
      || !connectionReservationIsOwned(connectionReservation)
      || connectionReservation.state !== CONNECTION_STATE.REQUEST_ELIGIBLE
      || connectionReservation.secureSocket !== socket
      || connectionReservation.secureLive !== true
      || connectionReservation.requestEligible !== true
      || connectionReservation.requestState !== null
      || weakMapGet(socketReservations, socket) !== connectionReservation
      || !sameTlsPolicySnapshot(socket, secureState.tlsPolicySnapshot)
    ) {
      secureState.requestStarted = true;
      if (connectionReservationIsOwned(connectionReservation)) {
        connectionReservation.state = CONNECTION_STATE.TERMINATING;
        connectionReservation.requestEligible = false;
      }
      increment('requestsRejected');
      markPermanentUncertainty();
      destroySocket(socket);
      return;
    }
    if (secureState.requestStarted) {
      increment('requestsRejected');
      destroySocket(socket);
      return;
    }
    secureState.requestStarted = true;
    connectionReservation.state = CONNECTION_STATE.REQUEST_ACTIVE;
    connectionReservation.requestEligible = false;
    if (
      !admissionOpen
      || !acceptingRequests
      || startsUsed('requestStarts') >= limits.maxRequestStarts
    ) {
      cancelTicket(secureState, 'headerDeadline');
      rejectParsed(response, socket);
      return;
    }
    if (!increment('requestStarts')) {
      destroySocket(socket);
      return;
    }
    const requestBudgetSealed = startPeriodMs === null
      && counters.requestStarts === limits.maxRequestStarts;
    if (requestBudgetSealed) {
      acceptingRequests = false;
      if (phase === PHASE.LISTENING) phase = PHASE.EXHAUSTED;
    }
    if (
      forcedRejection
      || setSize(activeRequests) >= limits.maxConcurrentRequests
      || requestAdmission.protocolValid !== true
    ) {
      cancelTicket(secureState, 'headerDeadline');
      rejectParsed(response, socket);
      if (requestBudgetSealed) stopAccepting();
      return;
    }
    const responseAdmission = captureResponseAdmission(response);
    const responseEmitter = responseAdmission === null
      ? null
      : captureResponseEmitter(response);
    const responseSetHeader = captureDataProperty(response, 'setHeader');
    if (
      responseEmitter === null
      || responseAdmission === null
      || responseSetHeader === null
      || !safeCallable(responseSetHeader.value)
    ) {
      increment('requestsRejected');
      markPermanentUncertainty();
      if (requestBudgetSealed) stopAccepting();
      destroySocket(socket);
      return;
    }
    const requestState = {
      socket,
      request,
      response,
      responseEmitter,
      onResponseFinish: null,
      onResponseClose: null,
      onResponseError: null,
      responseFinishSlotSnapshot: null,
      responseCloseSlotSnapshot: null,
      responseErrorSlotSnapshot: null,
      transportContext: secureState.transportContext,
      requestAdmission,
      responseAdmission,
      responseEventsCount: responseAdmission.eventsCount,
      responseMaxListeners: responseAdmission.maxListeners,
      socketCapability,
      connectionReservation,
      secureState,
      responseSetHeader: responseSetHeader.value,
      responseSetHeaderProperty: responseSetHeader,
      responseListenersInstalled: false,
      responseFinishObserved: false,
      responseCloseObserved: false,
      responseErrorObserved: false,
      requestStartReserved: true,
      abortRequested: false,
      terminalDetached: false,
      handlerCompletionCell: null,
      handlerSettled: false,
      responseSettled: false,
      responseClean: false,
      completed: false,
      deadline: null,
    };
    secureState.requestState = requestState;
    connectionReservation.requestState = requestState;
    setAdd(activeRequests, requestState);
    setAdd(activeHandlers, requestState);
    let status = registerResponse(requestState);
    if (status !== 'READY') {
      handleRequestAdmissionFailure(requestState, status);
      return;
    }
    if (requestBudgetSealed) {
      stopAccepting();
      status = inspectRequestAdmission(requestState);
      if (status !== 'READY') {
        handleRequestAdmissionFailure(requestState, status);
        return;
      }
    }
    cancelTicket(secureState, 'headerDeadline');
    status = inspectRequestAdmission(requestState);
    if (status !== 'READY') {
      handleRequestAdmissionFailure(requestState, status);
      return;
    }
    if (!scheduleTicket(
      requestState,
      'deadline',
      limits.requestResponseDeadlineMs,
      () => requestDeadline(requestState),
    )) {
      markPermanentUncertainty();
      handleRequestAdmissionFailure(requestState, 'UNCERTAIN');
      return;
    }
    status = inspectRequestAdmission(requestState, true);
    if (status !== 'READY') {
      handleRequestAdmissionFailure(requestState, status);
      return;
    }
    try {
      REFLECT_APPLY(requestState.responseSetHeader, response, ['Connection', 'close']);
    } catch {
      handleRequestAdmissionFailure(requestState, 'OWNERSHIP');
      return;
    }
    status = inspectRequestAdmission(requestState, true);
    if (status !== 'READY') {
      handleRequestAdmissionFailure(requestState, status);
      return;
    }
    setAdd(downstreamOwnedRequests, requestState);
    if (!increment('requestsAdmitted')) {
      handleRequestAdmissionFailure(requestState, 'UNCERTAIN');
      return;
    }
    status = inspectRequestAdmission(requestState, true);
    if (status !== 'READY') {
      handleRequestAdmissionFailure(requestState, status);
      return;
    }
    const handlerCompletionCell = createOperationCompletion(OBJECT_FREEZE({
      settle: OBJECT_FREEZE(clean => settleHandler(requestState, clean)),
      conflict: OBJECT_FREEZE(() => failHandlerCompletionContract(requestState)),
      violation: OBJECT_FREEZE(() => failHandlerCompletionContract(requestState)),
    }));
    requestState.handlerCompletionCell = handlerCompletionCell;
    let returnedNormally = false;
    let returnedValue;
    try {
      returnedValue = REFLECT_APPLY(downstreamHandle, undefined, [
        request,
        response,
        secureState.transportContext,
        handlerCompletionCell.capability,
      ]);
      returnedNormally = true;
    } catch {}
    finishOperationCall(handlerCompletionCell, returnedNormally, returnedValue);
    returnedValue = undefined;
  }

  function onRawSocketEvent(socket) {
    increment('connectionsRejected');
    if (!startSettled || !listeningObserved) {
      markPermanentUncertainty();
      failStart();
    }
    const reservation = weakMapGet(socketReservations, socket);
    if (!revokeConnectionReservation(reservation)) destroySocket(socket);
  }

  function onListening() {
    if (!listenInvoked || startSettled || listeningObserved || listenerCloseRequested) {
      failStart();
      return;
    }
    listeningObserved = true;
    finishStartIfReady();
  }

  function onListenerClose() {
    outstandingAcceptedHandshakes = 0;
    if (!listenerCloseRequested) {
      listenerClosed = true;
      if (!startSettled) failStart();
      else markPermanentUncertainty();
    } else {
      listenerClosed = true;
    }
    maybeFinishClose();
  }

  function onListenerError() {
    increment('listenerErrors');
    failStart();
    maybeFinishClose();
  }

  callbackDispatchCell.target = OBJECT_FREEZE({
    connection: OBJECT_FREEZE(function activeBoundedHttpsConnection(socket) {
      rawConnectionOperationsInFlight += 1;
      try {
        onConnection(socket);
      } finally {
        rawConnectionOperationsInFlight -= 1;
        maybeFinishClose();
      }
    }),
    secureConnection: OBJECT_FREEZE(function activeBoundedHttpsSecureConnection(socket) {
      onSecureConnection(socket);
    }),
    request: OBJECT_FREEZE(function activeBoundedHttpsRequest(request, response) {
      onRequest(request, response, false);
    }),
    checkContinue: OBJECT_FREEZE(function activeBoundedHttpsCheckContinue(request, response) {
      onRequest(request, response, true);
    }),
    checkExpectation: OBJECT_FREEZE(function activeBoundedHttpsCheckExpectation(request, response) {
      onRequest(request, response, true);
    }),
    upgrade: OBJECT_FREEZE(function activeBoundedHttpsUpgrade(_request, socket, _head) {
      onRawSocketEvent(socket);
    }),
    connect: OBJECT_FREEZE(function activeBoundedHttpsConnect(_request, socket, _head) {
      onRawSocketEvent(socket);
    }),
    clientError: OBJECT_FREEZE(function activeBoundedHttpsClientError(_error, socket) {
      onRawSocketEvent(socket);
    }),
    tlsClientError: OBJECT_FREEZE(function activeBoundedHttpsTlsClientError(_error, socket) {
      increment('tlsRejected');
      if (!startSettled || !listeningObserved) {
        markPermanentUncertainty();
        destroyTlsOutcomeSocket(socket);
        failStart();
        return;
      }
      const outcome = markFirstTlsOutcomeSocket(socket);
      if (outcome === 'FIRST') consumeAcceptedHandshakeOutcome();
      destroyTlsOutcomeSocket(socket);
    }),
    dropRequest: OBJECT_FREEZE(function activeBoundedHttpsDropRequest(_request, socket) {
      onRawSocketEvent(socket);
    }),
    drop: OBJECT_FREEZE(function activeBoundedHttpsDrop(_data) {
      increment('connectionsRejected');
      if (!startSettled || !listeningObserved) {
        markPermanentUncertainty();
        failStart();
      }
    }),
    timeout: OBJECT_FREEZE(function activeBoundedHttpsTimeout(socket) {
      increment('deadlineExpirations');
      if (!startSettled || !listeningObserved) {
        markPermanentUncertainty();
        failStart();
      }
      const reservation = weakMapGet(socketReservations, socket);
      if (!revokeConnectionReservation(reservation)) destroySocket(socket);
    }),
    listening: OBJECT_FREEZE(function activeBoundedHttpsListening() {
      onListening();
    }),
    close: OBJECT_FREEZE(function activeBoundedHttpsClose() {
      onListenerClose();
    }),
    error: OBJECT_FREEZE(function activeBoundedHttpsError(_error) {
      onListenerError();
    }),
  });

  const callbacks = OBJECT_FREEZE({
    connection: OBJECT_FREEZE(function boundedHttpsConnection(socket) {
      const dispatchTarget = callbackDispatchCell.target;
      if (dispatchTarget === INERT_CALLBACK_DISPATCH) return;
      REFLECT_APPLY(dispatchTarget.connection, undefined, [socket]);
    }),
    secureConnection: OBJECT_FREEZE(function boundedHttpsSecureConnection(socket) {
      const dispatchTarget = callbackDispatchCell.target;
      if (dispatchTarget === INERT_CALLBACK_DISPATCH) return;
      REFLECT_APPLY(dispatchTarget.secureConnection, undefined, [socket]);
    }),
    request: OBJECT_FREEZE(function boundedHttpsRequest(request, response) {
      const dispatchTarget = callbackDispatchCell.target;
      if (dispatchTarget === INERT_CALLBACK_DISPATCH) return;
      REFLECT_APPLY(dispatchTarget.request, undefined, [request, response]);
    }),
    checkContinue: OBJECT_FREEZE(function boundedHttpsCheckContinue(request, response) {
      const dispatchTarget = callbackDispatchCell.target;
      if (dispatchTarget === INERT_CALLBACK_DISPATCH) return;
      REFLECT_APPLY(dispatchTarget.checkContinue, undefined, [request, response]);
    }),
    checkExpectation: OBJECT_FREEZE(function boundedHttpsCheckExpectation(request, response) {
      const dispatchTarget = callbackDispatchCell.target;
      if (dispatchTarget === INERT_CALLBACK_DISPATCH) return;
      REFLECT_APPLY(dispatchTarget.checkExpectation, undefined, [request, response]);
    }),
    upgrade: OBJECT_FREEZE(function boundedHttpsUpgrade(request, socket, head) {
      const dispatchTarget = callbackDispatchCell.target;
      if (dispatchTarget === INERT_CALLBACK_DISPATCH) return;
      REFLECT_APPLY(dispatchTarget.upgrade, undefined, [request, socket, head]);
    }),
    connect: OBJECT_FREEZE(function boundedHttpsConnect(request, socket, head) {
      const dispatchTarget = callbackDispatchCell.target;
      if (dispatchTarget === INERT_CALLBACK_DISPATCH) return;
      REFLECT_APPLY(dispatchTarget.connect, undefined, [request, socket, head]);
    }),
    clientError: OBJECT_FREEZE(function boundedHttpsClientError(error, socket) {
      const dispatchTarget = callbackDispatchCell.target;
      if (dispatchTarget === INERT_CALLBACK_DISPATCH) return;
      REFLECT_APPLY(dispatchTarget.clientError, undefined, [error, socket]);
    }),
    tlsClientError: OBJECT_FREEZE(function boundedHttpsTlsClientError(error, socket) {
      const dispatchTarget = callbackDispatchCell.target;
      if (dispatchTarget === INERT_CALLBACK_DISPATCH) return;
      REFLECT_APPLY(dispatchTarget.tlsClientError, undefined, [error, socket]);
    }),
    dropRequest: OBJECT_FREEZE(function boundedHttpsDropRequest(request, socket) {
      const dispatchTarget = callbackDispatchCell.target;
      if (dispatchTarget === INERT_CALLBACK_DISPATCH) return;
      REFLECT_APPLY(dispatchTarget.dropRequest, undefined, [request, socket]);
    }),
    drop: OBJECT_FREEZE(function boundedHttpsDrop(data) {
      const dispatchTarget = callbackDispatchCell.target;
      if (dispatchTarget === INERT_CALLBACK_DISPATCH) return;
      REFLECT_APPLY(dispatchTarget.drop, undefined, [data]);
    }),
    timeout: OBJECT_FREEZE(function boundedHttpsTimeout(socket) {
      const dispatchTarget = callbackDispatchCell.target;
      if (dispatchTarget === INERT_CALLBACK_DISPATCH) return;
      REFLECT_APPLY(dispatchTarget.timeout, undefined, [socket]);
    }),
    listening: OBJECT_FREEZE(function boundedHttpsListening() {
      const dispatchTarget = callbackDispatchCell.target;
      if (dispatchTarget === INERT_CALLBACK_DISPATCH) return;
      REFLECT_APPLY(dispatchTarget.listening, undefined, []);
    }),
    close: OBJECT_FREEZE(function boundedHttpsClose() {
      const dispatchTarget = callbackDispatchCell.target;
      if (dispatchTarget === INERT_CALLBACK_DISPATCH) return;
      REFLECT_APPLY(dispatchTarget.close, undefined, []);
    }),
    error: OBJECT_FREEZE(function boundedHttpsError(error) {
      const dispatchTarget = callbackDispatchCell.target;
      if (dispatchTarget === INERT_CALLBACK_DISPATCH) return;
      REFLECT_APPLY(dispatchTarget.error, undefined, [error]);
    }),
  });

  function requestDownstreamClose() {
    if (downstreamCloseInvoked) return;
    downstreamCloseInvoked = true;
    const settle = OBJECT_FREEZE(clean => {
      if (closeTerminal || downstreamCloseSettled) return;
      downstreamCloseSettled = true;
      downstreamCloseClean = clean;
      if (!clean) markPermanentUncertainty();
      maybeFinishClose();
    });
    const failContract = OBJECT_FREEZE(() => {
      if (closeTerminal) return;
      downstreamCloseSettled = true;
      downstreamCloseClean = false;
      markPermanentUncertainty();
      maybeFinishClose();
    });
    downstreamCloseCompletionCell = createOperationCompletion(OBJECT_FREEZE({
      settle,
      conflict: failContract,
      violation: failContract,
    }));
    let returnedNormally = false;
    let returnedValue;
    try {
      returnedValue = REFLECT_APPLY(downstreamClose, undefined, [
        downstreamCloseCompletionCell.capability,
      ]);
      returnedNormally = true;
    } catch {}
    finishOperationCall(
      downstreamCloseCompletionCell,
      returnedNormally,
      returnedValue,
    );
    returnedValue = undefined;
  }

  function disposeLocalServerCapabilityBestEffort(capability) {
    for (const operation of [capability.close, capability.closeAllConnections]) {
      try {
        REFLECT_APPLY(operation, undefined, []);
      } catch {
        continue;
      }
    }
  }

  const start = OBJECT_FREEZE(function startServiceCreditBoundedHttpsIngressOwner(...args) {
    if (args.length !== 0) return nativeRejected(failure(CODE.invalidInput));
    if (startPromise !== null) return startPromise;
    if (closeTerminal) return nativeRejected(failure(CODE.startUncertain));
    startCapability = nativePromiseCapability();
    startPromise = startCapability.promise;
    increment('startAttempts');
    if (phase !== PHASE.DORMANT || closePromise !== null) {
      startSettled = true;
      increment('startUncertain');
      startCapability.reject(failure(CODE.startUncertain));
      return startPromise;
    }
    phase = PHASE.STARTING;
    if (!scheduleTicket(timerState, 'start', limits.startDeadlineMs, failStart)) {
      failStart();
      return startPromise;
    }
    if (startSettled || permanentUncertainty || timerState.start === null) {
      failStart();
      return startPromise;
    }
    const attemptStartCapability = startCapability;
    const attemptStartPromise = startPromise;
    const attemptStartTicket = timerState.start;
    let returned;
    try {
      returned = REFLECT_APPLY(trustedFactory, undefined, [serverOptions, callbacks]);
    } catch {
      failStart();
      return startPromise;
    }
    let returnedCapability = captureServerCapability(returned);
    returned = null;
    if (returnedCapability === null) {
      if (!closeTerminal) failStart();
      return startPromise;
    }
    if (
      closeTerminal
      || closePromise !== null
      || phase !== PHASE.STARTING
      || startSettled
      || permanentUncertainty
      || startCapability !== attemptStartCapability
      || startPromise !== attemptStartPromise
      || timerState.start !== attemptStartTicket
      || attemptStartTicket.active !== true
      || attemptStartTicket.handleReady !== true
    ) {
      disposeLocalServerCapabilityBestEffort(returnedCapability);
      returnedCapability = null;
      if (!closeTerminal) failStart();
      return startPromise;
    }
    factoryReturned = true;
    serverCapability = returnedCapability;
    returnedCapability = null;
    listenInvoked = true;
    let listenResult;
    try {
      listenResult = REFLECT_APPLY(serverCapability.listen, undefined, []);
    } catch {
      failStart();
      return startPromise;
    }
    listenReturned = true;
    if (listenResult !== undefined) {
      failStart();
      return startPromise;
    }
    finishStartIfReady();
    return startPromise;
  });

  const close = OBJECT_FREEZE(function closeServiceCreditBoundedHttpsIngressOwner(...args) {
    if (args.length !== 0) return nativeRejected(failure(CODE.invalidInput));
    if (closePromise !== null) return closePromise;
    closeCapability = nativePromiseCapability();
    closePromise = closeCapability.promise;
    admissionOpen = false;
    acceptingConnections = false;
    acceptingRequests = false;
    increment('closeStarted');
    if (!permanentUncertainty && phase !== PHASE.CLOSED) phase = PHASE.CLOSING;
    if (!beginCloseSetupOperation()) {
      finishCloseUncertain();
      return closePromise;
    }
    try {
      requestDownstreamClose();
      if (startPromise !== null && !startSettled) failStart();
      if (serverCapability === null) {
        listenerClosed = true;
      } else {
        stopAccepting();
      }
      if (!cancelTicket(timerState, 'startPeriod')) markPermanentUncertainty();
      const secureStates = snapshotMapValues(secureSockets);
      for (let index = 0; index < secureStates.length; index += 1) {
        if (!cancelTicket(secureStates[index], 'headerDeadline')) markPermanentUncertainty();
      }
      const requestStates = snapshotSetValues(activeRequests);
      for (let index = 0; index < requestStates.length; index += 1) {
        const requestState = requestStates[index];
        if (!cancelTicket(requestState, 'deadline')) markPermanentUncertainty();
        detachOperationCompletion(requestState.handlerCompletionCell);
        requestState.handlerCompletionCell = null;
        requestAbort(requestState);
        settleHandler(requestState, false);
      }
      const sockets = snapshotSetValues(trackedSockets);
      for (let index = 0; index < sockets.length; index += 1) {
        destroySocket(sockets[index]);
      }
      if (serverCapability !== null && !closeAllInvoked) {
        closeAllInvoked = true;
        const operation = serverCapability.closeAllConnections;
        invokeServerShutdownOperation(operation);
      }
      if (
        !closeTerminal
        && !scheduleTicket(timerState, 'close', limits.closeGraceMs, finishCloseUncertain)
      ) {
        markPermanentUncertainty();
      }
      if (permanentUncertainty) finishCloseUncertain();
      else maybeFinishClose();
    } finally {
      endCloseSetupOperation();
    }
    return closePromise;
  });

  function captureMetricsSnapshot() {
    return OBJECT_FREEZE({
      phase,
      startAttempts: counters.startAttempts,
      startSucceeded: counters.startSucceeded,
      startUncertain: counters.startUncertain,
      connectionStarts: counters.connectionStarts,
      connectionsAccepted: counters.connectionsAccepted,
      connectionsRejected: counters.connectionsRejected,
      tlsRejected: counters.tlsRejected,
      requestStarts: counters.requestStarts,
      requestsAdmitted: counters.requestsAdmitted,
      requestsRejected: counters.requestsRejected,
      handlersSettled: counters.handlersSettled,
      handlerFailures: counters.handlerFailures,
      aborts: counters.aborts,
      socketsDestroyed: counters.socketsDestroyed,
      deadlineExpirations: counters.deadlineExpirations,
      listenerErrors: counters.listenerErrors,
      closeStarted: counters.closeStarted,
      closeClean: counters.closeClean,
      closeUncertain: counters.closeUncertain,
      trackedSockets: setSize(trackedSockets),
      trackedRequests: setSize(activeRequests),
      trackedHandlers: setSize(activeHandlers),
      ownedTimers: setSize(ownedTimers),
    });
  }

  const snapshotMetrics = OBJECT_FREEZE(function snapshotBoundedHttpsIngressMetrics(...args) {
    if (args.length !== 0) throw failure(CODE.invalidInput);
    if (terminalMetricsSnapshot !== null) return terminalMetricsSnapshot;
    return captureMetricsSnapshot();
  });

  return OBJECT_FREEZE({ start, close, snapshotMetrics });
}
