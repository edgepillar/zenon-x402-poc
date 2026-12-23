import crypto from 'node:crypto';
import {
  findDurableExecutionByRequest,
  findLedgerRequest,
  findLedgerRequestIndex,
  freshPreparationBlocker,
  hasNonterminalExecution,
  inspectServiceCreditExecutionPreparation,
  requestSortsBefore,
  reservationMatchesLedger,
  selectServiceCreditExecutionOwnershipClaim,
  selectServiceCreditExecutionPreparation,
} from './service-credit-execution-revision-owner.js';
import {
  closeSync,
  constants as fsConstants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  realpathSync,
} from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual, types as utilTypes } from 'node:util';
import { allocateFreshSqliteFile, readOwnedSqliteOpenState, sqliteFileAllocationPending } from './sqlite-database-open-state.js';
import { canonicalJson } from './canonical.js';
import {
  createServiceCreditOriginalFundingGrantResult,
  matchesServiceCreditOriginalFundingGrant,
} from './service-credit-original-funding-grant.js';
import {
  captureServiceCreditHistoryKey,
  GRANT_LIFECYCLE,
  InMemoryServiceCreditModel,
  normalizeExportedRequest,
  REQUEST_STATE,
  SERVICE_CREDIT_MODEL_VERSION,
  SERVICE_CREDIT_STATE_SCHEMA_VERSION,
  ServiceCreditModelError,
} from './service-credit-model.js';
import {
  completeServiceCreditExecution,
  createServiceCreditExecutionContract,
  fenceServiceCreditExecution,
  hydrateServiceCreditExecutionContract,
  markServiceCreditExecutionUnknown,
  prepareServiceCreditExecution,
  recoverServiceCreditExecutions,
  resolveInterruptedServiceCreditExecutions,
} from './service-credit-execution-contract.js';
import { ISSUED_RECEIPT_COST_POLICY, ISSUED_RECEIPT_GROWTH, matchesIssuedReceiptExecution } from './service-credit-execution-receipt.js';

export const SERVICE_CREDIT_SQLITE_SCHEMA_VERSION = 2;

const APPLICATION_ID = 0x53435244;
const TABLE_NAME = 'service_credit_ledger';
const TABLE_SQL = 'CREATE TABLE service_credit_ledger(singleton INTEGER PRIMARY KEY CHECK(singleton = 1), envelope TEXT NOT NULL) STRICT';
const LEGACY_SQLITE_SCHEMA_VERSION = 1;
const PUBLIC_LEDGER_ENVELOPE_SCHEMA_VERSION = 1;
const PHYSICAL_V2_CHECKSUM_DOMAIN = 'zenon-x402:service-credit-sqlite-physical-v2';
const DURABLE_RESULT_COMMITMENT_DOMAIN = 'zenon-x402:service-credit-sqlite-result-v1';
const MAX_PHYSICAL_ENVELOPE_OVERHEAD_BYTES = 4_096;
const DEFAULT_BUSY_TIMEOUT_MS = 5_000;
const MAX_BUSY_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_STATE_BYTES = 4 * 1024 * 1024;
const HARD_MAX_STATE_BYTES = 16 * 1024 * 1024;
const DEFAULT_MAX_OFFERS = 256;
const DEFAULT_MAX_GRANTS = 1_024;
const DEFAULT_MAX_REQUESTS = 4_096;
const HARD_MAX_RECORDS = 10_000;
const CHECKSUM = /^sha256:[0-9a-f]{64}$/;
const RECORDED_GRANT_ID = /^grant_[0-9a-f]{64}$/;
const RECORDED_PAYMENT_HASH = /^[0-9a-f]{64}$/;
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const METHOD = /^[A-Z][A-Z0-9_-]{0,15}$/;
const CONTENT_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}$/;
const CONSTRUCTOR_TOKEN = Symbol('ServiceCreditSqliteStore');
const OBJECT_PROTOTYPE = Object.prototype;
const ARRAY_IS_ARRAY = Array.isArray;
const NUMBER_IS_SAFE_INTEGER = Number.isSafeInteger;
const OBJECT_HAS_OWN = Object.hasOwn;
const OBJECT_FREEZE = Object.freeze;
const OBJECT_IS = Object.is;
const MODEL_GET_GRANT = InMemoryServiceCreditModel.prototype.getGrant;
const READ_ONLY_MODEL_METHODS = OBJECT_FREEZE({
  getOffer: InMemoryServiceCreditModel.prototype.getOffer,
  getActivation: InMemoryServiceCreditModel.prototype.getActivation,
  readOriginalFundingGrant: InMemoryServiceCreditModel.prototype.readOriginalFundingGrant,
  getRequest: InMemoryServiceCreditModel.prototype.getRequest,
});
const OBJECT_DEFINE_PROPERTY = Object.defineProperty;
const OBJECT_CREATE = Object.create;
const OBJECT_KEYS = Object.keys;
const REFLECT_GET_PROTOTYPE_OF = Reflect.getPrototypeOf;
const REFLECT_GET_OWN_PROPERTY_DESCRIPTOR = Reflect.getOwnPropertyDescriptor;
const REFLECT_OWN_KEYS = Reflect.ownKeys;
const REFLECT_APPLY = Reflect.apply;
const REGEXP_TEST = RegExp.prototype.test;
const STRING_INCLUDES = String.prototype.includes;
const STRING_SLICE = String.prototype.slice;
const UINT32_ARRAY = Uint32Array;
const ARRAY_INCLUDES = Array.prototype.includes;
const ARRAY_SORT = Array.prototype.sort;
const STRING_FROM = String;
const SET_CONSTRUCTOR = Set;
const SET_HAS = Set.prototype.has;
const LEDGER_FILE_HOLDS = new Set();
const JSON_PARSE = JSON.parse;
const JSON_STRINGIFY = JSON.stringify;
const IS_PROXY = utilTypes.isProxy;
const IS_NATIVE_ERROR = utilTypes.isNativeError;

export class ServiceCreditSqliteStoreError extends Error {
  constructor(code) {
    super(code);
    this.name = 'ServiceCreditSqliteStoreError';
    this.code = code;
    this.stack = `ServiceCreditSqliteStoreError: ${code}`;
  }
}

function storeFailure(code) {
  return new ServiceCreditSqliteStoreError(code);
}

function failStore(code) {
  throw storeFailure(code);
}

function regexpMatches(pattern, value) {
  return REFLECT_APPLY(REGEXP_TEST, pattern, [value]);
}

function validIdentifier(value) {
  return typeof value === 'string'
    && regexpMatches(IDENTIFIER, value)
    && !REFLECT_APPLY(STRING_INCLUDES, value, ['://']);
}

function captureDurableObject(value, requiredKeys) {
  try {
    if (
      value === null
      || typeof value !== 'object'
      || IS_PROXY(value)
      || ARRAY_IS_ARRAY(value)
      || REFLECT_GET_PROTOTYPE_OF(value) !== OBJECT_PROTOTYPE
    ) {
      failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
    }
    const keys = REFLECT_OWN_KEYS(value);
    if (keys.length !== requiredKeys.length) {
      failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
    }
    const captured = OBJECT_CREATE(null);
    for (let index = 0; index < requiredKeys.length; index += 1) {
      const key = requiredKeys[index];
      if (!REFLECT_APPLY(ARRAY_INCLUDES, keys, [key])) {
        failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
      }
      const descriptor = REFLECT_GET_OWN_PROPERTY_DESCRIPTOR(value, key);
      if (!descriptor?.enumerable || !OBJECT_HAS_OWN(descriptor, 'value')) {
        failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
      }
      OBJECT_DEFINE_PROPERTY(captured, key, {
        value: descriptor.value,
        enumerable: true,
        writable: false,
        configurable: false,
      });
    }
    for (let index = 0; index < keys.length; index += 1) {
      if (typeof keys[index] !== 'string') {
        failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
      }
    }
    return captured;
  } catch (error) {
    const code = storeErrorCode(error);
    throw storeFailure(code ?? 'SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
  }
}

function captureExpectedRevision(value) {
  if (!NUMBER_IS_SAFE_INTEGER(value) || value < 0) {
    failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
  }
  return value;
}

function captureReservationInput(value) {
  const input = captureDurableObject(value, [
    'modelVersion',
    'grantId',
    'requestId',
    'method',
    'routeId',
    'canonicalBodyDigest',
    'selectedContentType',
    'maxCostUnits',
  ]);
  if (
    input.modelVersion !== SERVICE_CREDIT_MODEL_VERSION
    || !validIdentifier(input.grantId)
    || !validIdentifier(input.requestId)
    || typeof input.method !== 'string'
    || !regexpMatches(METHOD, input.method)
    || !validIdentifier(input.routeId)
    || typeof input.canonicalBodyDigest !== 'string'
    || !regexpMatches(CHECKSUM, input.canonicalBodyDigest)
    || typeof input.selectedContentType !== 'string'
    || !regexpMatches(CONTENT_TYPE, input.selectedContentType)
    || !NUMBER_IS_SAFE_INTEGER(input.maxCostUnits)
    || input.maxCostUnits < 1
  ) {
    failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
  }
  return OBJECT_FREEZE({ ...input });
}

function captureCachedResult(value) {
  const input = captureDurableObject(value, ['statusCode', 'contentType', 'resultCode']);
  if (
    !NUMBER_IS_SAFE_INTEGER(input.statusCode)
    || input.statusCode < 100
    || input.statusCode > 599
    || typeof input.contentType !== 'string'
    || !regexpMatches(CONTENT_TYPE, input.contentType)
    || !validIdentifier(input.resultCode)
  ) {
    failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
  }
  return OBJECT_FREEZE({
    statusCode: input.statusCode,
    contentType: input.contentType,
    resultCode: input.resultCode,
  });
}

function captureInterruptedCompletions(value) {
  if (!ARRAY_IS_ARRAY(value) || IS_PROXY(value) || value.length > HARD_MAX_RECORDS) {
    failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
  }
  const captured = [];
  for (let index = 0; index < value.length; index += 1) {
    const slot = REFLECT_GET_OWN_PROPERTY_DESCRIPTOR(value, index);
    if (slot === undefined || !OBJECT_HAS_OWN(slot, 'value')) {
      failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
    }
    const entry = captureDurableObject(slot.value, ['executionId', 'cachedResult']);
    if (!validIdentifier(entry.executionId)) failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
    captured.push(OBJECT_FREEZE({
      executionId: entry.executionId, cachedResult: captureCachedResult(entry.cachedResult),
    }));
  }
  return OBJECT_FREEZE(captured);
}

function executionContractErrorCode(error) {
  try {
    const descriptor = REFLECT_GET_OWN_PROPERTY_DESCRIPTOR(error, 'code');
    return descriptor && OBJECT_HAS_OWN(descriptor, 'value')
      && typeof descriptor.value === 'string'
      && (
        descriptor.value === 'SERVICE_CREDIT_EXECUTION_CONTRACT_INVALID_INPUT'
        || descriptor.value === 'SERVICE_CREDIT_EXECUTION_CONTRACT_INVALID_STATE'
        || descriptor.value === 'SERVICE_CREDIT_EXECUTION_CONTRACT_CONFLICT'
        || descriptor.value === 'SERVICE_CREDIT_EXECUTION_CONTRACT_GENERATION_SEALED'
        || descriptor.value === 'SERVICE_CREDIT_EXECUTION_CONTRACT_CAPACITY_EXCEEDED'
        || descriptor.value === 'SERVICE_CREDIT_EXECUTION_CONTRACT_INVALID_TRANSITION'
      )
      ? descriptor.value
      : null;
  } catch {
    return null;
  }
}

function mappedExecutionFailure(error, persistedState = false) {
  const code = executionContractErrorCode(error);
  if (persistedState || code === 'SERVICE_CREDIT_EXECUTION_CONTRACT_INVALID_STATE') {
    return storeFailure('SERVICE_CREDIT_STORE_CORRUPT');
  }
  const mapped = {
    SERVICE_CREDIT_EXECUTION_CONTRACT_INVALID_INPUT:
      'SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT',
    SERVICE_CREDIT_EXECUTION_CONTRACT_CONFLICT:
      'SERVICE_CREDIT_STORE_EXECUTION_CONFLICT',
    SERVICE_CREDIT_EXECUTION_CONTRACT_GENERATION_SEALED:
      'SERVICE_CREDIT_STORE_EXECUTION_GENERATION_SEALED',
    SERVICE_CREDIT_EXECUTION_CONTRACT_CAPACITY_EXCEEDED:
      'SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED',
    SERVICE_CREDIT_EXECUTION_CONTRACT_INVALID_TRANSITION:
      'SERVICE_CREDIT_STORE_EXECUTION_INVALID_TRANSITION',
  }[code];
  return storeFailure(mapped ?? 'SERVICE_CREDIT_STORE_EXECUTION_FAILED');
}

function invokeExecutionContract(operation, persistedState = false) {
  try {
    return operation();
  } catch (error) {
    throw mappedExecutionFailure(error, persistedState);
  }
}

function fixedModelFailure(code) {
  const error = new ServiceCreditModelError(code);
  error.stack = `ServiceCreditModelError: ${code}`;
  return error;
}

function modelErrorCode(error) {
  try {
    if (!(error instanceof ServiceCreditModelError)) return null;
    const descriptor = Reflect.getOwnPropertyDescriptor(error, 'code');
    return descriptor && Object.hasOwn(descriptor, 'value')
      && typeof descriptor.value === 'string'
      ? descriptor.value
      : null;
  } catch {
    return null;
  }
}

function storeErrorCode(error) {
  try {
    if (!(error instanceof ServiceCreditSqliteStoreError)) return null;
    const descriptor = Reflect.getOwnPropertyDescriptor(error, 'code');
    return descriptor && Object.hasOwn(descriptor, 'value')
      && typeof descriptor.value === 'string'
      ? descriptor.value
      : null;
  } catch {
    return null;
  }
}

function isSqliteBusy(error) {
  if (!IS_NATIVE_ERROR(error)) return false;
  const code = REFLECT_GET_OWN_PROPERTY_DESCRIPTOR(error, 'code');
  const resultCode = REFLECT_GET_OWN_PROPERTY_DESCRIPTOR(error, 'errcode');
  if (!code || !OBJECT_HAS_OWN(code, 'value') || code.value !== 'ERR_SQLITE_ERROR'
      || !resultCode || !OBJECT_HAS_OWN(resultCode, 'value')) return false;
  const value = resultCode.value;
  // Node preserves the extended SQLite result code. Its low byte is primary.
  return NUMBER_IS_SAFE_INTEGER(value) && value >= 0 && value <= 0x7fff_ffff
    && (value & 0xff) === 5;
}

function captureDataObject(value, requiredKeys, optionalKeys = []) {
  try {
    if (
      value === null
      || typeof value !== 'object'
      || Array.isArray(value)
      || Reflect.getPrototypeOf(value) !== Object.prototype
    ) {
      failStore('SERVICE_CREDIT_STORE_INVALID_CONFIGURATION');
    }
    const allowed = new SET_CONSTRUCTOR([...requiredKeys, ...optionalKeys]);
    const keys = Reflect.ownKeys(value);
    if (keys.some(
      key => typeof key !== 'string' || !REFLECT_APPLY(SET_HAS, allowed, [key]),
    )) {
      failStore('SERVICE_CREDIT_STORE_INVALID_CONFIGURATION');
    }
    const captured = Object.create(null);
    for (const key of keys) {
      const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
        failStore('SERVICE_CREDIT_STORE_INVALID_CONFIGURATION');
      }
      captured[key] = descriptor.value;
    }
    if (requiredKeys.some(key => !Object.hasOwn(captured, key))) {
      failStore('SERVICE_CREDIT_STORE_INVALID_CONFIGURATION');
    }
    return captured;
  } catch (error) {
    const code = storeErrorCode(error);
    throw storeFailure(code ?? 'SERVICE_CREDIT_STORE_INVALID_CONFIGURATION');
  }
}

function boundedInteger(value, minimum, maximum) {
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

function captureHooks(input) {
  if (input === undefined) return Object.freeze({});
  const value = captureDataObject(input, [], [
    'beforeBegin',
    'afterBegin',
    'beforeCommit',
    'afterCommit',
  ]);
  for (const hook of Object.values(value)) {
    if (typeof hook !== 'function') failStore('SERVICE_CREDIT_STORE_INVALID_CONFIGURATION');
  }
  return Object.freeze({ ...value });
}

function captureConfiguration(options, readOnly = false) {
  const value = captureDataObject(options, [
    'databasePath',
    'allowedRoot',
    'deriveCost',
  ], [
    'now',
    'busyTimeoutMs',
    'maxStateBytes',
    'maxOffers',
    'maxGrants',
    'maxRequests',
    ...(readOnly ? [] : ['testHooks']),
  ]);
  if (
    typeof value.databasePath !== 'string'
    || typeof value.allowedRoot !== 'string'
    || !isAbsolute(value.databasePath)
    || !isAbsolute(value.allowedRoot)
    || typeof value.deriveCost !== 'function'
    || (Object.hasOwn(value, 'now') && typeof value.now !== 'function')
  ) {
    failStore('SERVICE_CREDIT_STORE_INVALID_CONFIGURATION');
  }
  const databasePath = resolve(value.databasePath);
  const allowedRoot = resolve(value.allowedRoot);
  if (databasePath !== value.databasePath || allowedRoot !== value.allowedRoot) {
    failStore('SERVICE_CREDIT_STORE_INVALID_CONFIGURATION');
  }
  const busyTimeoutMs = value.busyTimeoutMs ?? DEFAULT_BUSY_TIMEOUT_MS;
  const maxStateBytes = value.maxStateBytes ?? DEFAULT_MAX_STATE_BYTES;
  const maxOffers = value.maxOffers ?? DEFAULT_MAX_OFFERS;
  const maxGrants = value.maxGrants ?? DEFAULT_MAX_GRANTS;
  const maxRequests = value.maxRequests ?? DEFAULT_MAX_REQUESTS;
  if (
    !boundedInteger(busyTimeoutMs, 1, MAX_BUSY_TIMEOUT_MS)
    || !boundedInteger(maxStateBytes, 512, HARD_MAX_STATE_BYTES)
    || !boundedInteger(maxOffers, 1, HARD_MAX_RECORDS)
    || !boundedInteger(maxGrants, 1, HARD_MAX_RECORDS)
    || !boundedInteger(maxRequests, 1, HARD_MAX_RECORDS)
  ) {
    failStore('SERVICE_CREDIT_STORE_INVALID_CONFIGURATION');
  }
  return Object.freeze({
    databasePath,
    allowedRoot,
    deriveCost: value.deriveCost,
    now: value.now ?? Date.now,
    busyTimeoutMs,
    maxStateBytes,
    maxOffers,
    maxGrants,
    maxRequests,
    testHooks: captureHooks(value.testHooks),
  });
}

function within(root, candidate) {
  const fromRoot = relative(root, candidate);
  return fromRoot === '' || (
    fromRoot !== '..'
    && !fromRoot.startsWith(`..${sep}`)
    && !isAbsolute(fromRoot)
  );
}

function privateDirectory(stat, uid) {
  return stat.isDirectory()
    && !stat.isSymbolicLink()
    && stat.uid === BigInt(uid)
    && (stat.mode & 0o777n) === 0o700n
    && (stat.mode & 0o7000n) === 0n;
}

function safeDatabaseFile(stat, uid) {
  return stat.isFile()
    && !stat.isSymbolicLink()
    && stat.uid === BigInt(uid)
    && stat.nlink === 1n
    && (stat.mode & 0o777n) === 0o600n
    && (stat.mode & 0o7000n) === 0n;
}

function sameIdentity(left, right) {
  return left.dev === right.dev && left.ino === right.ino;
}

function requireNoLedgerFileHold(databasePath, identity) {
  if (sqliteFileAllocationPending(databasePath)) failStore('SERVICE_CREDIT_STORE_QUARANTINED');
  for (const hold of LEDGER_FILE_HOLDS) {
    if (hold.databasePath === databasePath || (identity && sameIdentity(hold.identity, identity))) {
      failStore('SERVICE_CREDIT_STORE_QUARANTINED');
    }
  }
}

function ledgerConnectionOwnership(databasePath, identity) {
  return { databasePath, identity, closeState: 'OPEN', heldDatabase: null };
}

function closeLedgerConnection(ownership, database) {
  if (ownership.closeState === 'CLOSED') return;
  if (ownership.closeState === 'OPEN') {
    ownership.closeState = 'CLOSING';
    LEDGER_FILE_HOLDS.add(ownership);
    try {
      if (database.isTransaction === false && database.close() === undefined
        && readOwnedSqliteOpenState(database, DatabaseSync.prototype) === false) {
        ownership.closeState = 'CLOSED';
        LEDGER_FILE_HOLDS.delete(ownership);
        return;
      }
    } catch {}
    // Keep the owner and handle so the process cannot reacquire this ledger.
    ownership.closeState = 'HELD';
    ownership.heldDatabase = database;
  }
  failStore('SERVICE_CREDIT_STORE_CLOSE_FAILED');
}

function sameInitialGeneration(left, right) {
  return sameIdentity(left, right)
    && left.uid === right.uid
    && left.gid === right.gid
    && left.mode === right.mode
    && left.nlink === right.nlink
    && left.size === right.size
    && left.mtimeNs === right.mtimeNs
    && left.ctimeNs === right.ctimeNs;
}

function validatePathBoundary(configuration) {
  try {
    if (typeof process.getuid !== 'function') {
      failStore('SERVICE_CREDIT_STORE_UNSAFE_DIRECTORY');
    }
    const uid = process.getuid();
    if (!Number.isSafeInteger(uid) || uid < 0) {
      failStore('SERVICE_CREDIT_STORE_UNSAFE_DIRECTORY');
    }
    const parent = dirname(configuration.databasePath);
    if (
      configuration.databasePath === configuration.allowedRoot
      || !within(configuration.allowedRoot, configuration.databasePath)
      || !within(configuration.allowedRoot, parent)
    ) {
      failStore('SERVICE_CREDIT_STORE_PATH_OUTSIDE_ALLOWED_ROOT');
    }
    const fromRoot = relative(configuration.allowedRoot, parent);
    const components = fromRoot === '' ? [] : fromRoot.split(sep);
    let current = configuration.allowedRoot;
    for (const component of ['', ...components]) {
      if (component !== '') current = resolve(current, component);
      const stat = lstatSync(current, { bigint: true });
      if (!privateDirectory(stat, uid) || realpathSync(current) !== current) {
        failStore('SERVICE_CREDIT_STORE_UNSAFE_DIRECTORY');
      }
    }
    const realRoot = realpathSync(configuration.allowedRoot);
    const realParent = realpathSync(parent);
    if (!within(realRoot, realParent)) {
      failStore('SERVICE_CREDIT_STORE_PATH_OUTSIDE_ALLOWED_ROOT');
    }
    return { parent, uid };
  } catch (error) {
    const code = storeErrorCode(error);
    throw storeFailure(code ?? 'SERVICE_CREDIT_STORE_UNSAFE_DIRECTORY');
  }
}

function createExclusiveDatabaseFile(configuration, boundary) {
  let descriptor;
  try {
    const { O_CLOEXEC = 0, O_CREAT, O_EXCL, O_NOFOLLOW = 0, O_RDWR } = fsConstants;
    if (
      ![O_CLOEXEC, O_CREAT, O_EXCL, O_NOFOLLOW, O_RDWR].every(Number.isInteger)
      || O_NOFOLLOW === 0
    ) {
      failStore('SERVICE_CREDIT_STORE_UNSAFE_FILE');
    }
    descriptor = openSync(
      configuration.databasePath,
      O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC,
      0o600,
    );
    fchmodSync(descriptor, 0o600);
    const opened = fstatSync(descriptor, { bigint: true });
    if (!safeDatabaseFile(opened, boundary.uid)) {
      failStore('SERVICE_CREDIT_STORE_UNSAFE_FILE');
    }
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptor = undefined;
    const pathStat = lstatSync(configuration.databasePath, { bigint: true });
    if (!safeDatabaseFile(pathStat, boundary.uid) || !sameInitialGeneration(opened, pathStat)) {
      failStore('SERVICE_CREDIT_STORE_UNSAFE_FILE');
    }
    return pathStat;
  } catch (error) {
    if (descriptor !== undefined) {
      try { closeSync(descriptor); } catch {}
    }
    const code = storeErrorCode(error);
    if (code !== null) throw storeFailure(code);
    let alreadyExists = false;
    try {
      const descriptor = Reflect.getOwnPropertyDescriptor(error, 'code');
      alreadyExists = descriptor && Object.hasOwn(descriptor, 'value')
        && descriptor.value === 'EEXIST';
    } catch {}
    throw storeFailure(
      alreadyExists
        ? 'SERVICE_CREDIT_STORE_ALREADY_EXISTS'
        : 'SERVICE_CREDIT_STORE_CREATE_FAILED',
    );
  }
}

function inspectExistingDatabaseFile(configuration, boundary) {
  try {
    const stat = lstatSync(configuration.databasePath, { bigint: true });
    if (
      !safeDatabaseFile(stat, boundary.uid)
      || realpathSync(configuration.databasePath) !== configuration.databasePath
    ) {
      failStore('SERVICE_CREDIT_STORE_UNSAFE_FILE');
    }
    return stat;
  } catch (error) {
    const code = storeErrorCode(error);
    if (code !== null) throw storeFailure(code);
    let missing = false;
    try {
      const descriptor = Reflect.getOwnPropertyDescriptor(error, 'code');
      missing = descriptor && Object.hasOwn(descriptor, 'value')
        && descriptor.value === 'ENOENT';
    } catch {}
    throw storeFailure(
      missing ? 'SERVICE_CREDIT_STORE_MISSING' : 'SERVICE_CREDIT_STORE_UNSAFE_FILE',
    );
  }
}

function rejectWalSidecars(configuration) {
  for (const suffix of ['-wal', '-shm']) {
    try {
      lstatSync(`${configuration.databasePath}${suffix}`, { bigint: true });
      failStore('SERVICE_CREDIT_STORE_UNSAFE_FILE');
    } catch (error) {
      const code = storeErrorCode(error);
      if (code !== null) throw storeFailure(code);
      let missing = false;
      try {
        const descriptor = Reflect.getOwnPropertyDescriptor(error, 'code');
        missing = descriptor && Object.hasOwn(descriptor, 'value')
          && descriptor.value === 'ENOENT';
      } catch {}
      if (!missing) failStore('SERVICE_CREDIT_STORE_UNSAFE_FILE');
    }
  }
}

function inspectHotJournal(configuration, uid) {
  try {
    const stat = lstatSync(`${configuration.databasePath}-journal`, { bigint: true });
    // Its writer removed it after the path was resolved. No path leads to it any more.
    if (stat.nlink === 0n) return false;
    if (!safeDatabaseFile(stat, uid)) failStore('SERVICE_CREDIT_STORE_UNSAFE_FILE');
    return true;
  } catch (error) {
    const code = storeErrorCode(error);
    if (code !== null) throw storeFailure(code);
    let missing = false;
    try {
      const descriptor = Reflect.getOwnPropertyDescriptor(error, 'code');
      missing = descriptor && Object.hasOwn(descriptor, 'value')
        && descriptor.value === 'ENOENT';
    } catch {}
    if (!missing) failStore('SERVICE_CREDIT_STORE_UNSAFE_FILE');
    return false;
  }
}

function openDatabase(configuration, ownership, creating, readOnly = false, allocation = null) {
  const before = ownership.identity;
  let database;
  try {
    if (!creating) rejectWalSidecars(configuration);
    const hotJournal = !creating && inspectHotJournal(configuration, process.getuid());
    if (readOnly && hotJournal) failStore('SERVICE_CREDIT_STORE_UNSAFE_FILE');
    database = new DatabaseSync(configuration.databasePath, {
      allowExtension: false,
      enableDoubleQuotedStringLiterals: false,
      enableForeignKeyConstraints: true,
      readOnly,
      timeout: configuration.busyTimeoutMs,
    });
    const after = lstatSync(configuration.databasePath, { bigint: true });
    if (
      !safeDatabaseFile(after, process.getuid())
      || (hotJournal ? !sameIdentity(before, after) : !sameInitialGeneration(before, after))
    ) {
      failStore('SERVICE_CREDIT_STORE_UNSAFE_FILE');
    }
    if (allocation !== null) {
      try { allocation.recheck(); } catch { failStore('SERVICE_CREDIT_STORE_UNSAFE_FILE'); }
    }
    configureConnection(database, configuration.busyTimeoutMs, creating, readOnly);
    return database;
  } catch (error) {
    if (database !== undefined) {
      closeLedgerConnection(ownership, database);
    } else {
      LEDGER_FILE_HOLDS.delete(ownership);
    }
    const code = storeErrorCode(error);
    if (!creating && code === 'SERVICE_CREDIT_STORE_CONFIGURATION_FAILED') {
      throw storeFailure('SERVICE_CREDIT_STORE_CORRUPT');
    }
    throw storeFailure(
      code ?? (creating ? 'SERVICE_CREDIT_STORE_OPEN_FAILED' : 'SERVICE_CREDIT_STORE_CORRUPT'),
    );
  }
}

function pragmaValue(database, sql, field) {
  const row = database.prepare(sql).get();
  return row?.[field];
}

function configureConnection(database, busyTimeoutMs, creating, readOnly) {
  try {
    database.exec(`PRAGMA busy_timeout = ${busyTimeoutMs}`);
    const journal = pragmaValue(
      database,
      creating ? 'PRAGMA journal_mode = DELETE' : 'PRAGMA journal_mode',
      'journal_mode',
    );
    if (journal !== 'delete') failStore('SERVICE_CREDIT_STORE_SCHEMA_UNSUPPORTED');
    database.exec('PRAGMA synchronous = FULL');
    database.exec('PRAGMA foreign_keys = ON');
    database.exec('PRAGMA trusted_schema = OFF');
    database.exec('PRAGMA recursive_triggers = OFF');
    if (process.platform === 'darwin') database.exec('PRAGMA fullfsync = ON');
    if (readOnly) database.exec('PRAGMA query_only = ON');
    assertConnectionSettings(database, busyTimeoutMs, readOnly);
  } catch (error) {
    const code = storeErrorCode(error);
    throw storeFailure(code ?? 'SERVICE_CREDIT_STORE_CONFIGURATION_FAILED');
  }
}

function assertConnectionSettings(database, busyTimeoutMs, readOnly) {
  try {
    if (
      pragmaValue(database, 'PRAGMA journal_mode', 'journal_mode') !== 'delete'
      || pragmaValue(database, 'PRAGMA busy_timeout', 'timeout') !== busyTimeoutMs
      || pragmaValue(database, 'PRAGMA synchronous', 'synchronous') !== 2
      || pragmaValue(database, 'PRAGMA foreign_keys', 'foreign_keys') !== 1
      || pragmaValue(database, 'PRAGMA trusted_schema', 'trusted_schema') !== 0
      || pragmaValue(database, 'PRAGMA recursive_triggers', 'recursive_triggers') !== 0
      || (readOnly && pragmaValue(database, 'PRAGMA query_only', 'query_only') !== 1)
      || (
        process.platform === 'darwin'
        && pragmaValue(database, 'PRAGMA fullfsync', 'fullfsync') !== 1
      )
    ) {
      failStore('SERVICE_CREDIT_STORE_CONFIGURATION_FAILED');
    }
  } catch (error) {
    const code = storeErrorCode(error);
    throw storeFailure(code ?? 'SERVICE_CREDIT_STORE_CONFIGURATION_FAILED');
  }
}

function isPlainObject(value) {
  return value !== null
    && typeof value === 'object'
    && !IS_PROXY(value)
    && !ARRAY_IS_ARRAY(value)
    && REFLECT_GET_PROTOTYPE_OF(value) === OBJECT_PROTOTYPE;
}

function exactKeys(value, expected) {
  if (!isPlainObject(value)) return false;
  const keys = REFLECT_OWN_KEYS(value);
  if (keys.length !== expected.length) return false;
  for (let keyIndex = 0; keyIndex < keys.length; keyIndex += 1) {
    const key = keys[keyIndex];
    if (typeof key !== 'string') return false;
    let allowed = false;
    for (let index = 0; index < expected.length; index += 1) {
      if (expected[index] === key) {
        allowed = true;
        break;
      }
    }
    if (!allowed) return false;
    const descriptor = REFLECT_GET_OWN_PROPERTY_DESCRIPTOR(value, key);
    if (!descriptor?.enumerable || !OBJECT_HAS_OWN(descriptor, 'value')) return false;
  }
  return true;
}

function sameLedgerState(state, restoredState, stateJson) {
  // Both states contain detached JSON data. Preserve the canonical check when
  // a representation difference prevents the direct comparison.
  return isDeepStrictEqual(state, restoredState) || canonicalJson(restoredState) === stateJson;
}

function publicChecksumFor(schemaVersion, revision, stateJson) {
  const header = `{"revision":${JSON_STRINGIFY(revision)},"schemaVersion":${JSON_STRINGIFY(schemaVersion)},"state":`;
  return `sha256:${crypto.createHash('sha256')
    .update(header).update(stateJson).update('}').digest('hex')}`;
}

function durableResultCommitmentFor(cachedResult) {
  return `sha256:${crypto.createHash('sha256')
    .update(DURABLE_RESULT_COMMITMENT_DOMAIN)
    .update('\0')
    .update(canonicalJson(cachedResult))
    .digest('hex')}`;
}

function frozenSnapshot(value) {
  if (value === null || typeof value !== 'object') return value;
  if (ARRAY_IS_ARRAY(value)) {
    const copy = [];
    for (let index = 0; index < value.length; index += 1) {
      OBJECT_DEFINE_PROPERTY(copy, STRING_FROM(index), {
        value: frozenSnapshot(value[index]),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return OBJECT_FREEZE(copy);
  }
  const copy = {};
  const keys = OBJECT_KEYS(value);
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index];
    OBJECT_DEFINE_PROPERTY(copy, key, {
      value: frozenSnapshot(value[key]),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return OBJECT_FREEZE(copy);
}

function publicEnvelopeFor(revision, state, stateJson = canonicalJson(state)) {
  const envelope = {
    schemaVersion: PUBLIC_LEDGER_ENVELOPE_SCHEMA_VERSION,
    revision,
    state,
  };
  return OBJECT_FREEZE({
    ...envelope,
    checksum: publicChecksumFor(envelope.schemaVersion, envelope.revision, stateJson),
  });
}

// Keep the canonical key and array order. Each set of offsets belongs to
// one array in this transaction's verified text. Execution rows have their
// own positions because a legacy request may have no linked execution.
function encodeStateRows(state, field, offsets, source = null) {
  if (offsets === null) return canonicalJson(state);
  const names = OBJECT_KEYS(state);
  REFLECT_APPLY(ARRAY_SORT, names, []);
  let text = '{';
  let cursor = 0;
  function key(row) { return field === 'executions' ? row.request : row; }

  function reuseRun(rows, next) {
    const { rows: prior, offsets: ranges, start } = source;
    // A replacement can have the same key but a different fence or outcome.
    // Only identical frozen objects can share the previous encoding.
    while (cursor < prior.length && prior[cursor] !== rows[next]
      && requestSortsBefore(key(prior[cursor]), key(rows[next]))) cursor++;
    if (cursor === prior.length || prior[cursor] !== rows[next]) return next;
    const first = ranges[2 * cursor];
    const shift = text.length - first;
    do {
      offsets[2 * next] = ranges[2 * cursor] + shift;
      offsets[2 * next + 1] = ranges[2 * cursor + 1] + shift;
      cursor++;
      next++;
    } while (cursor < prior.length && next < rows.length && prior[cursor] === rows[next]);
    // Include canonical commas between consecutive unchanged rows.
    text += REFLECT_APPLY(STRING_SLICE, source.text, [start + first, start + ranges[2 * cursor - 1]]);
    return next;
  }

  for (let index = 0; index < names.length; index += 1) {
    const name = names[index];
    if (index > 0) text += ',';
    text += JSON_STRINGIFY(name) + ':';
    if (name !== field) {
      text += canonicalJson(state[name]);
      continue;
    }
    const rows = state[name];
    text += '[';
    for (let i = 0; i < rows.length;) {
      if (i > 0) text += ',';
      const next = source === null ? i : reuseRun(rows, i);
      if (next !== i) {
        i = next;
        continue;
      }
      offsets[2 * i] = text.length;
      text += canonicalJson(rows[i]);
      offsets[2 * i + 1] = text.length;
      i++;
    }
    text += ']';
  }
  return text + '}';
}

// The envelope limit is well below 2^32 UTF-16 code units. Validate the
// count before allocating for a cold read.
function rowOffsetsFor(rows) {
  if (!ARRAY_IS_ARRAY(rows) || rows.length > HARD_MAX_RECORDS) return null;
  return new UINT32_ARRAY(2 * rows.length);
}

function encodeLedgerUpdate(state, previous) {
  const offsets = previous.executionState === null ? null : rowOffsetsFor(state.requests);
  const source = previous.requestOffsets === null ? null : {
    rows: previous.physicalEnvelope.ledgerState.requests,
    text: previous.ledgerStateJson, start: 0, offsets: previous.requestOffsets,
  };
  return { text: encodeStateRows(state, 'requests', offsets, source), offsets };
}

function physicalEnvelopeFor(revision, ledgerState, ledgerStateJson, executionState,
  { previous = null, offsets = null } = {}) {
  const content = {
    physicalVersion: SERVICE_CREDIT_SQLITE_SCHEMA_VERSION,
    revision,
    ledgerState,
    executionState,
  };
  // Hash the canonical payload fragments without assembling another envelope.
  const executionKey = '"executionState":';
  const ledgerKey = ',"ledgerState":';
  const executionOffsets = offsets === null || executionState === null
    ? null : rowOffsetsFor(executionState.executions);
  const prior = previous?.executionLayout ?? null;
  const source = prior === null ? null : {
    rows: previous.executionState.executions, text: previous.physicalEnvelopeJson,
    start: prior.start, offsets: prior.offsets,
  };
  const executionStateJson = encodeStateRows(executionState, 'executions', executionOffsets, source);
  const tail = `,"physicalVersion":${JSON_STRINGIFY(content.physicalVersion)},"revision":${JSON_STRINGIFY(revision)}}`;
  const checksum = `sha256:${crypto.createHash('sha256')
    .update(PHYSICAL_V2_CHECKSUM_DOMAIN)
    .update('\0{' + executionKey)
    .update(executionStateJson)
    .update(ledgerKey)
    .update(ledgerStateJson)
    .update(tail)
    .digest('hex')}`;
  // The checksum sorts before every content key in the canonical envelope.
  const header = `{"checksum":${JSON_STRINGIFY(checksum)},${executionKey}`;
  const text = `${header}${executionStateJson}${ledgerKey}${ledgerStateJson}${tail}`;
  const end = text.length - tail.length;
  const executionLayout = executionOffsets === null ? null : { start: header.length, offsets: executionOffsets };
  const layout = offsets === null ? null : { start: end - ledgerStateJson.length, end, offsets, executionLayout };
  return { envelope: OBJECT_FREEZE({ ...content, checksum }), text, layout };
}

function preservesRequest(previous, next, grantClosed, resolving) {
  if (previous.requestDigest !== next.requestDigest || previous.executionId !== next.executionId) return false;
  if (previous.fencePhase === 'MAY_HAVE_STARTED' && next.fencePhase !== 'MAY_HAVE_STARTED') return false;
  if (previous.state === REQUEST_STATE.RESERVED) {
    return !grantClosed || next.state === REQUEST_STATE.RESERVED || next.state === REQUEST_STATE.FAILED_RELEASED;
  }
  if (previous.state === REQUEST_STATE.EXECUTING) return next.state !== REQUEST_STATE.RESERVED;
  // Only a legacy, unlinked unknown can still be reconciled by the model.
  if (previous.state === REQUEST_STATE.OUTCOME_UNKNOWN && previous.executionId === null) {
    return next.state === REQUEST_STATE.OUTCOME_UNKNOWN || next.state === REQUEST_STATE.SUCCEEDED
      || next.state === REQUEST_STATE.FAILED_RELEASED;
  }
  // Only the connection that resolves a linked unknown may see it succeed. A
  // process that still holds this ledger refuses the resolution of another one.
  if (resolving && previous.state === REQUEST_STATE.OUTCOME_UNKNOWN) {
    return next.state === REQUEST_STATE.SUCCEEDED && next.reason === null && next.resultCommitment !== null;
  }
  return previous.state === next.state && previous.reason === next.reason
    && previous.resultCommitment === next.resultCommitment;
}

// Include the checksum and preserve every returned UTF-16 code unit.
function envelopeFingerprint(text) {
  return crypto.createHash('sha256').update(text, 'utf16le').digest('hex');
}

function executionView({ revision, executionState, ledgerState }) {
  // Legacy requests without a linked execution also count towards capacity.
  return { revision, executionState, requestCount: ledgerState.requests.length };
}

// The model exports frozen offers ordered by ID and numeric version.
// New keys may appear anywhere, but an existing version has fixed terms.
function preservesOffers(prior, offers) {
  if (offers.length < prior.length) return false;
  let retained = 0;
  for (let i = 0; i < offers.length && retained < prior.length; i++) {
    const old = prior[retained];
    const offer = offers[i];
    if (offer.offerId !== old.offerId || offer.offerVersion !== old.offerVersion) continue;
    if (!isDeepStrictEqual(old, offer)) return false;
    retained++;
  }
  return retained === prior.length;
}

// Hydration checks unique grant IDs against the full activation and
// derives balances from the requests. Retain only the lifecycle per ID.
function advanceGrantHistory(previous, grants) {
  const lifecycles = OBJECT_CREATE(null);
  let retained = 0;
  for (let i = 0; i < grants.length; i++) {
    const { grantId, lifecycle } = grants[i];
    const old = previous?.lifecycles[grantId];
    if (old !== undefined) {
      if (old !== GRANT_LIFECYCLE.ACTIVE && old !== lifecycle) return null;
      retained++;
    }
    lifecycles[grantId] = lifecycle;
  }
  return retained === (previous?.grantCount ?? 0) ? lifecycles : null;
}

// Each input has already passed hydration and the execution link checks.
// A peer can advance several revisions and insert keys anywhere in sort
// order. Merge the two histories without retaining models or result bodies.
function advanceWriterHistory(previous, encoded, text, resolving) {
  const { envelope, layout } = encoded;
  const { revision, checksum, ledgerState, executionState } = envelope;
  const generationId = executionState?.generation.generationId ?? null;
  if (previous !== null) {
    if (revision === previous.revision) return checksum === previous.checksum ? previous : null;
    if (revision < previous.revision || ledgerState.requests.length < previous.requests.length
        || (previous.generationId !== null && previous.generationId !== generationId)) return null;
  }
  const { offers, grants } = ledgerState;
  if (previous !== null && !preservesOffers(previous.offers, offers)) return null;
  const lifecycles = advanceGrantHistory(previous, grants);
  if (lifecycles === null) return null;
  const prior = previous?.requests ?? [];
  const executions = executionState?.executions ?? [];
  const requests = [];
  let reusable = executionState !== null;
  let oldIndex = 0;
  let executionIndex = 0;
  for (let index = 0; index < ledgerState.requests.length; index++) {
    const request = ledgerState.requests[index];
    const { grantId, requestId, requestDigest, state } = request;
    const candidate = executionIndex < executions.length ? executions[executionIndex] : null;
    const execution = candidate !== null && candidate.request.grantId === grantId && candidate.request.requestId === requestId
      ? candidate : null;
    if (execution !== null) {
      executionIndex++;
      // JSON stores a clock sample of -0 as 0. In that case let the next
      // read rebuild the execution from the persisted representation.
      if (OBJECT_IS(execution.wallClockStartMs, -0)) reusable = false;
    }
    const next = {
      grantId, requestId, requestDigest, state,
      executionId: execution?.executionId ?? null,
      fencePhase: execution?.fencePhase ?? null,
      reason: execution?.terminalReason ?? execution?.uncertaintyReason ?? null,
      // A successful request predating durable execution has no linked commitment.
      resultCommitment: execution !== null ? execution.resultCommitment
        : request.cachedResult === null ? null : durableResultCommitmentFor(request.cachedResult),
    };
    // A peer may have started work and closed the grant between reads.
    // Only an earlier observation of closure rules out a new request.
    const priorLifecycle = previous?.lifecycles[grantId];
    const closed = priorLifecycle !== undefined && priorLifecycle !== GRANT_LIFECYCLE.ACTIVE;
    const old = oldIndex < prior.length ? prior[oldIndex] : null;
    // A new key can precede the next retained key but cannot skip it.
    if (old !== null && requestSortsBefore(old, next)) return null;
    if (old?.grantId === grantId && old.requestId === requestId) {
      if (!preservesRequest(old, next, closed, resolving)) return null;
      oldIndex++;
    } else if (closed) return null;
    requests[index] = next;
  }
  if (oldIndex !== prior.length || executionIndex !== executions.length) return null;
  return {
    revision, checksum, generationId, lifecycles, grantCount: grants.length, requests,
    // The fence may use transaction-local JSON. Keep only the immutable
    // offer set already compared above when no new version was added.
    offers: previous?.offers.length === offers.length ? previous.offers : offers,
    fingerprint: reusable ? envelopeFingerprint(text) : null,
    view: reusable ? executionView(envelope) : null,
    layout: reusable && encoded.text === text ? layout : null,
  };
}

function requiresExecutionLink(request) {
  return request.state === REQUEST_STATE.RESERVED
    || request.state === REQUEST_STATE.EXECUTING
    || request.state === REQUEST_STATE.OUTCOME_UNKNOWN;
}

// Read from this transaction's row, never from a retained result body.
// The positions belong to the sorted ledger, including requests without
// executions. A peer insertion can shift every position after it.
function readOriginal(view, key) {
  if (!OBJECT_HAS_OWN(view, 'history')) {
    return findLedgerRequest(view.physicalEnvelope.ledgerState, key.grantId, key.requestId);
  }
  const { history, text } = view;
  const index = findLedgerRequestIndex(history, key);
  if (index < 0) return null;
  const match = history.requests[index];
  const { start, end, offsets } = history.layout;
  const from = start + offsets[2 * index];
  const to = start + offsets[2 * index + 1];
  if (!(start <= from && from < to && to <= end)) failStore('SERVICE_CREDIT_STORE_CORRUPT');
  let request;
  try {
    request = JSON_PARSE(REFLECT_APPLY(STRING_SLICE, text, [from, to]));
  } catch {
    failStore('SERVICE_CREDIT_STORE_CORRUPT');
  }
  if (request?.grantId !== key.grantId || request.requestId !== key.requestId
      || request.requestDigest !== match.requestDigest || request.state !== match.state) {
    failStore('SERVICE_CREDIT_STORE_CORRUPT');
  }
  return request;
}

function receiptSource(view) {
  return OBJECT_HAS_OWN(view, 'history') ? view.history : view.physicalEnvelope.ledgerState;
}

function executionRequestProjection(request) {
  return {
    modelVersion: request.modelVersion,
    grantId: request.grantId,
    requestId: request.requestId,
    requestDigest: request.requestDigest,
    method: request.method,
    routeId: request.routeId,
    canonicalBodyDigest: request.canonicalBodyDigest,
    selectedContentType: request.selectedContentType,
    maxCostUnits: request.maxCostUnits,
    costUnits: request.costUnits,
  };
}

function grantLifecycleUnchanged(ledgerState, grant) {
  if (grant === null) return true;
  for (let index = 0; index < ledgerState.grants.length; index += 1) {
    const previous = ledgerState.grants[index];
    if (previous.grantId === grant.grantId) return previous.lifecycle === grant.lifecycle;
  }
  return false;
}

// The exported ledger orders offers by ID, then numeric version. Select
// from that immutable revision without retaining a mutable model on readers.
function findLedgerOffer(ledgerState, key) {
  const { offers } = ledgerState;
  let first = 0;
  let last = offers.length;
  while (first < last) {
    const middle = (first + last) >>> 1;
    const offer = offers[middle];
    if (offer.offerId < key.offerId
        || (offer.offerId === key.offerId && offer.offerVersion < key.offerVersion)) first = middle + 1;
    else last = middle;
  }
  const offer = first < offers.length ? offers[first] : null;
  return offer !== null && offer.offerId === key.offerId && offer.offerVersion === key.offerVersion ? offer : null;
}

function checkExecutionReceipt(ledgerState, original, execution) {
  if (execution?.terminalClassification !== 'SUCCEEDED') return;
  const offer = original === null ? null : findLedgerOffer(ledgerState, original);
  if (offer === null || (offer.costPolicyId === ISSUED_RECEIPT_COST_POLICY && !matchesIssuedReceiptExecution(execution))) {
    failStore('SERVICE_CREDIT_STORE_INVARIANT_VIOLATION');
  }
}

function originalReceipt(ledgerState, value) {
  const { request, execution } = value;
  checkExecutionReceipt(ledgerState, request, execution);
  // A parsed request has canonical JSON key order. Restore the model's
  // receipt order, including the cached result, for just this request.
  return receipt({ ...value, request: request === null ? null : normalizeExportedRequest(request) });
}

// Hydration already established unique transactions, activations and
// capabilities. Index references to those frozen records only once per open.
function indexStoppedGrants({ grants, requests }) {
  const byTransaction = OBJECT_CREATE(null);
  const activations = OBJECT_CREATE(null);
  for (let i = 0; i < grants.length; i++) {
    const grant = grants[i];
    byTransaction[grant.transactionId] = grant;
    activations[grant.activationId] = grant.activation;
  }
  // Released requests and legacy rows without executions also occupy a
  // position in the history. Count the validated ledger once per open.
  const requestCounts = OBJECT_CREATE(null);
  for (let i = 0; i < requests.length; i++) {
    const id = requests[i].grantId;
    requestCounts[id] = (requestCounts[id] ?? 0) + 1;
  }
  return OBJECT_FREEZE({ byTransaction: OBJECT_FREEZE(byTransaction), activations: OBJECT_FREEZE(activations),
    requestCounts: OBJECT_FREEZE(requestCounts) });
}

function readProjectedHistory(view, operation, input) {
  const key = captureServiceCreditHistoryKey(operation, input);
  if (operation === 'getRequest') {
    const request = readOriginal(view, key);
    return request === null ? null : normalizeExportedRequest(request);
  }
  const state = view.physicalEnvelope.ledgerState;
  switch (operation) {
    case 'getOffer':
      return frozenSnapshot(findLedgerOffer(state, key));
    case 'getActivation':
      return frozenSnapshot(view.grantIndex.activations[key] ?? null);
    case 'readOriginalFundingGrant': {
      // A transaction selects a candidate only. Compare the full identity,
      // including the capability, chain, resource and payment commitments.
      const grant = view.grantIndex.byTransaction[key.transactionId];
      const original = grant && matchesServiceCreditOriginalFundingGrant(key, grant) ? grant : null;
      return createServiceCreditOriginalFundingGrantResult(key, original);
    }
    default:
      failStore('SERVICE_CREDIT_STORE_INVARIANT_VIOLATION');
  }
}

// A terminal request from before durable cutover takes a ledger slot without
// an execution row. Keep this routing hint on the exact frozen snapshot only.
// The preparation transaction checks its own ledger after matching revision.
const FULL_REQUEST_LEDGERS = new WeakSet();
const WEAK_SET_ADD = WeakSet.prototype.add;
const WEAK_SET_HAS = WeakSet.prototype.has;

/** Select a deferred read from the validated snapshot. Only the transaction
 * can classify the request, after checking the revision and original terms. */
export function canReadDurableExecutionPreparation(state, request) {
  return findDurableExecutionByRequest(state, request.grantId, request.requestId) !== null
    || freshPreparationBlocker(state, REFLECT_APPLY(WEAK_SET_HAS, FULL_REQUEST_LEDGERS, [state])) !== null;
}

function findDurableExecution(executionState, executionId) {
  for (let index = 0; index < executionState.executions.length; index += 1) {
    if (executionState.executions[index].executionId === executionId) {
      return executionState.executions[index];
    }
  }
  return null;
}

const WEAK_MAP_CONSTRUCTOR = WeakMap;
const WEAK_MAP_GET = WeakMap.prototype.get;
const WEAK_MAP_SET = WeakMap.prototype.set;

// Keep public model failures unchanged. Only the error created after a
// confirmed expiry write carries an acknowledgement for the revision owner.
const COMMITTED_EXPIRIES = new WEAK_MAP_CONSTRUCTOR();
export function committedPreparationExpiry(error) {
  return REFLECT_APPLY(WEAK_MAP_GET, COMMITTED_EXPIRIES, [error]) ?? null;
}

// Called only after matching the entire canonical row against the last
// committed fingerprint. That row already bound each success to the frozen
// execution in the writer view. Take its result from the fresh JSON before
// model hydration. Neither this map nor any result body survives the transaction.
function confirmedResultLinks(history, requests) {
  const links = new WEAK_MAP_CONSTRUCTOR();
  const executions = history.view.executionState.executions;
  let index = 0;
  for (let i = 0; i < requests.length; i++) {
    const prior = history.requests[i];
    if (prior.executionId === null) continue; // Legacy request without an execution.
    const execution = executions[index++];
    if (execution.terminalClassification !== 'SUCCEEDED') continue;
    const request = requests[i];
    if (prior.executionId !== execution.executionId || prior.resultCommitment !== execution.resultCommitment
        || prior.grantId !== request.grantId || prior.requestId !== request.requestId
        || prior.requestDigest !== request.requestDigest || request.state !== REQUEST_STATE.SUCCEEDED
        || request.cachedResult === null) failStore('SERVICE_CREDIT_STORE_CORRUPT');
    REFLECT_APPLY(WEAK_MAP_SET, links, [execution, OBJECT_FREEZE(request.cachedResult)]);
  }
  return links;
}

function assertDurableCrossLinks(configuration, ledgerState, executionState, verifiedResults = null) {
  if (executionState === null) return null;
  if (executionState.capacity > configuration.maxRequests) {
    failStore('SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED');
  }
  // Both validated lists are ordered by grant and request ID. Each request
  // is consumed at most once, and unlinked rows must be settled or released.
  const requests = ledgerState.requests;
  let requestIndex = 0;
  let pending = null;
  let lastResult = null;
  let lastResultCommitment = null;
  for (let index = 0; index < executionState.executions.length; index += 1) {
    const execution = executionState.executions[index];
    while (requestIndex < requests.length
      && requestSortsBefore(requests[requestIndex], execution.request)) {
      if (requiresExecutionLink(requests[requestIndex])) failStore('SERVICE_CREDIT_STORE_CORRUPT');
      requestIndex += 1;
    }
    const request = requestIndex < requests.length ? requests[requestIndex] : undefined;
    // Both records have already been normalized to their exact shapes.
    if (
      request === undefined
      || !reservationMatchesLedger(request, execution.request)
      || request.requestDigest !== execution.request.requestDigest
      || request.costUnits !== execution.request.costUnits
    ) {
      failStore('SERVICE_CREDIT_STORE_CORRUPT');
    }
    requestIndex += 1;
    if (execution.terminalClassification === 'NONE') {
      if (pending !== null) failStore('SERVICE_CREDIT_STORE_CORRUPT');
      pending = { request, execution };
      if (
        request.state !== REQUEST_STATE.EXECUTING
        || !REFLECT_APPLY(
          ARRAY_INCLUDES,
          ['PREPARED', 'MAY_HAVE_STARTED'],
          [execution.fencePhase],
        )
      ) {
        failStore('SERVICE_CREDIT_STORE_CORRUPT');
      }
    } else if (execution.terminalClassification === 'NOT_INVOKED') {
      if (request.state !== REQUEST_STATE.FAILED_RELEASED) {
        failStore('SERVICE_CREDIT_STORE_CORRUPT');
      }
    } else if (execution.terminalClassification === 'SUCCEEDED') {
      const result = request.cachedResult;
      if (request.state !== REQUEST_STATE.SUCCEEDED || result === null) {
        failStore('SERVICE_CREDIT_STORE_CORRUPT');
      }
      // Reuse requires the identical frozen execution and the result from
      // this read. Check both the restored ledger and any proposed write.
      const verified = verifiedResults === null ? undefined
        : REFLECT_APPLY(WEAK_MAP_GET, verifiedResults, [execution]);
      if (verified !== undefined) {
        if (!isDeepStrictEqual(result, verified)) failStore('SERVICE_CREDIT_STORE_CORRUPT');
        continue;
      }
      // New executions still have to match their own commitment.
      if (lastResult === null || !isDeepStrictEqual(result, lastResult)) {
        lastResult = result;
        lastResultCommitment = durableResultCommitmentFor(result);
      }
      if (execution.resultCommitment !== lastResultCommitment) {
        failStore('SERVICE_CREDIT_STORE_CORRUPT');
      }
      if (verifiedResults !== null) REFLECT_APPLY(WEAK_MAP_SET, verifiedResults, [execution, result]);
    } else if (
      execution.terminalClassification !== 'OUTCOME_UNKNOWN'
      || request.state !== REQUEST_STATE.OUTCOME_UNKNOWN
    ) {
      failStore('SERVICE_CREDIT_STORE_CORRUPT');
    }
  }
  for (; requestIndex < requests.length; requestIndex += 1) {
    if (requiresExecutionLink(requests[requestIndex])) failStore('SERVICE_CREDIT_STORE_CORRUPT');
  }
  return pending;
}

// EXPIRED and REVOKED each take one more ASCII byte than ACTIVE. Either
// transition can occur before or after the single outstanding receipt.
const GRANT_CLOSURE_BYTES = GRANT_LIFECYCLE.EXPIRED.length - GRANT_LIFECYCLE.ACTIVE.length;

function issuedAdmissionGrowth(ledger, pending, revision) {
  let revisionsNeeded = 0;
  let ledgerBytes = 0;
  let executionBytes = 0;
  let linked = pending === null;
  for (let index = 0; index < ledger.grants.length; index++) {
    const grant = ledger.grants[index];
    const ownsPending = pending !== null && grant.grantId === pending.request.grantId;
    if (ownsPending) {
      if (grant.offerId !== pending.request.offerId || grant.offerVersion !== pending.request.offerVersion) {
        failStore('SERVICE_CREDIT_STORE_CORRUPT');
      }
      linked = true;
    }
    if (!ownsPending && grant.lifecycle !== GRANT_LIFECYCLE.ACTIVE) continue;
    const offer = findLedgerOffer(ledger, grant);
    if (offer === null) failStore('SERVICE_CREDIT_STORE_CORRUPT');
    if (offer.costPolicyId !== ISSUED_RECEIPT_COST_POLICY) continue;
    if (grant.lifecycle === GRANT_LIFECYCLE.ACTIVE) {
      revisionsNeeded++;
      ledgerBytes += GRANT_CLOSURE_BYTES;
    }
    if (!ownsPending) continue;
    const { request, execution } = pending;
    revisionsNeeded += execution.fencePhase === 'PREPARED' ? 2 : 1;
    executionBytes = ISSUED_RECEIPT_GROWTH[execution.fencePhase];
    ledgerBytes += ISSUED_RECEIPT_GROWTH.request
      + STRING_FROM(grant.heldUnits - request.costUnits).length - STRING_FROM(grant.heldUnits).length
      + STRING_FROM(grant.consumedUnits + request.costUnits).length - STRING_FROM(grant.consumedUnits).length;
  }
  if (!linked) failStore('SERVICE_CREDIT_STORE_CORRUPT');
  if (revisionsNeeded === 0) return null;
  const finalRevision = revision + revisionsNeeded;
  if (!NUMBER_IS_SAFE_INTEGER(finalRevision)) failStore('SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED');
  return { ledgerBytes, envelopeBytes: ledgerBytes + executionBytes
    + STRING_FROM(finalRevision).length - STRING_FROM(revision).length };
}

function legacyRequestMutation(operation) {
  return operation === 'reserveRequest'
    || operation === 'beginExecution'
    || operation === 'releaseBeforeExecution'
    || operation === 'completeExecution'
    || operation === 'markOutcomeUnknown'
    || operation === 'reconcileRequest';
}

function sameExecutionConfiguration(state, candidate) {
  return state.contractVersion === candidate.contractVersion
    && state.ledgerId === candidate.ledgerId
    && state.capacity === candidate.capacity
    && canonicalJson(state.policy) === canonicalJson(candidate.policy)
    && state.generation.generationId === candidate.generation.generationId;
}

function hasNonterminalLedgerRequest(ledgerState) {
  for (let index = 0; index < ledgerState.requests.length; index += 1) {
    if (requiresExecutionLink(ledgerState.requests[index])) return true;
  }
  return false;
}

function receipt(value) {
  return frozenSnapshot(value);
}

function serializeLedgerState(configuration, state, stateJson, offsets = null, additionalBytes = 0) {
  if (
    !exactKeys(state, ['schemaVersion', 'modelVersion', 'offers', 'grants', 'requests'])
    || !Array.isArray(state.offers)
    || !Array.isArray(state.grants)
    || !Array.isArray(state.requests)
  ) {
    failStore('SERVICE_CREDIT_STORE_CORRUPT');
  }
  if (
    state.offers.length > configuration.maxOffers
    || state.grants.length > configuration.maxGrants
    || state.requests.length > configuration.maxRequests
  ) {
    failStore('SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED');
  }
  const text = stateJson ?? encodeStateRows(state, 'requests', offsets);
  if (Buffer.byteLength(text) + additionalBytes > configuration.maxStateBytes) {
    failStore('SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED');
  }
  return text;
}

function assertPhysicalEnvelopeSize(configuration, text, additionalBytes = 0) {
  if (
    Buffer.byteLength(text) + additionalBytes
      > configuration.maxStateBytes + MAX_PHYSICAL_ENVELOPE_OVERHEAD_BYTES
  ) {
    failStore('SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED');
  }
}

function syncParentDirectory(parent) {
  let descriptor;
  try {
    const { O_CLOEXEC = 0, O_DIRECTORY = 0, O_NOFOLLOW = 0, O_RDONLY } = fsConstants;
    if (
      ![O_CLOEXEC, O_DIRECTORY, O_NOFOLLOW, O_RDONLY].every(Number.isInteger)
      || O_DIRECTORY === 0
      || O_NOFOLLOW === 0
    ) {
      failStore('SERVICE_CREDIT_STORE_DIRECTORY_SYNC_FAILED');
    }
    descriptor = openSync(parent, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptor = undefined;
  } catch (error) {
    if (descriptor !== undefined) {
      try { closeSync(descriptor); } catch {}
    }
    const code = storeErrorCode(error);
    throw storeFailure(code ?? 'SERVICE_CREDIT_STORE_DIRECTORY_SYNC_FAILED');
  }
}

/**
 * Crash-safe, single-host reference persistence for InMemoryServiceCreditModel
 * on a reliable local filesystem. SQLite serializes writers across processes;
 * no process-local queue is used. Network and cloud-synchronized filesystems
 * are outside the supported boundary.
 *
 * Clock and pricing callbacks are synchronous, bounded, trusted server policy.
 * They can run while BEGIN IMMEDIATE is held so the transition is checked
 * against the exact ledger revision being committed. They must never perform
 * external effects. The fixed busy timeout therefore makes callback duration
 * and writer contention an explicit availability limit.
 *
 * Physical format v2 stores the current ledger state and nullable exact
 * execution-contract state under one revision and integrity commitment. New
 * and migrated stores retain null until explicit one-way initialization. Public
 * load and metadata results intentionally retain the legacy schema-v1 envelope
 * projection used by the current HTTP and composition boundaries. Physical-v1
 * files are accepted only by the explicit fail-closed migrator; ordinary open
 * never migrates, repairs, downgrades, or deletes a database.
 * Durable writes recompute execution transitions under BEGIN IMMEDIATE.
 * Deferred reads check committed state without taking a writer reservation.
 * Invocation authority stays with the runtime owner.
 *
 * This persistence class does not itself perform HTTP handling, capability
 * proof verification, or settlement verification. The separate inactive mock
 * activation adapter verifies its exact synthetic evidence before atomically
 * asking this store to persist the activation and grant. Authoritative live
 * activation, capability issuance, and live service-credit wiring remain
 * unimplemented. This class also does not implement wallet or RPC integration,
 * live payments, callback invocation, runtime deadline enforcement,
 * reconciliation evidence, deletion, retention, compaction, tombstones,
 * downgrade, automatic migration, or distributed transactions,
 * and it is not a production-readiness claim.
 * Same-UID code and the host kernel are trusted;
 * no portable ACL claim is made. reconcileRequest remains a privileged
 * server-only method and is not authority granted to a capability holder.
 * A raw store handle exposes activateGrantFromTrustedRecord and therefore is
 * grant-minting/admin authority. That method is deliberately conspicuous but is
 * not cryptographically inaccessible; never expose the store handle or method
 * to clients or HTTP handlers. deriveCost and funding-policy implementations are
 * trusted server code whose semantics are not hashed or authenticated. Semantic
 * changes require new policy identifiers or versions and a new offer version;
 * identifier reuse cannot be detected here.
 */
export class ServiceCreditSqliteStore {
  #database;
  #configuration;
  #readOnly;
  #stoppedView = null;
  #writerHistory = null;
  #pendingHistory = null;
  #ownership;
  #closed = false;
  #quarantined = false;
  #operationActive = false;
  #callbackActive = false;
  #callbackReentryAttempted = false;

  constructor(token, configuration, database, ownership, readOnly = false) {
    if (token !== CONSTRUCTOR_TOKEN) failStore('SERVICE_CREDIT_STORE_INVALID_CONFIGURATION');
    this.#configuration = configuration;
    this.#database = database;
    this.#ownership = ownership;
    this.#readOnly = readOnly;
  }

  static create(options) {
    return ServiceCreditSqliteStore.#create(options, null);
  }

  static createWithAllocator(options, allocate) {
    if (arguments.length !== 2 || typeof allocate !== 'function' || options === null
        || typeof options !== 'object' || utilTypes.isProxy(options) || Object.hasOwn(options, 'testHooks')) {
      failStore('SERVICE_CREDIT_STORE_INVALID_CONFIGURATION');
    }
    return ServiceCreditSqliteStore.#create(options, allocate);
  }

  static #create(options, allocate) {
    const configuration = captureConfiguration(options);
    requireNoLedgerFileHold(configuration.databasePath);
    const boundary = validatePathBoundary(configuration);
    let allocation = null;
    if (allocate !== null) {
      if (boundary.parent !== configuration.allowedRoot) failStore('SERVICE_CREDIT_STORE_UNSAFE_DIRECTORY');
      try {
        allocation = allocateFreshSqliteFile(configuration, allocate, {
          constants: fsConstants, lstatSync, realpathSync, openSync, fstatSync, fsyncSync, closeSync,
        });
      } catch { failStore('SERVICE_CREDIT_STORE_UNSAFE_FILE'); }
      requireNoLedgerFileHold(configuration.databasePath, allocation.identity);
    }
    const before = allocation === null ? createExclusiveDatabaseFile(configuration, boundary) : allocation.identity;
    const ownership = ledgerConnectionOwnership(configuration.databasePath, before);
    const database = openDatabase(configuration, ownership, true, false, allocation);
    const store = new ServiceCreditSqliteStore(
      CONSTRUCTOR_TOKEN,
      configuration,
      database,
      ownership,
    );
    try {
      store.#initializeNew();
      syncParentDirectory(boundary.parent);
      store.#assertFileIdentity();
      return store;
    } catch (error) {
      store.#failFactory(error, 'SERVICE_CREDIT_STORE_CREATE_FAILED');
    }
  }

  static openExisting(options) {
    return ServiceCreditSqliteStore.#openExisting(options, false);
  }

  /** Read a stopped V2 ledger without opening a SQLite writer or recovering a journal. */
  static openExistingReadOnly(options) {
    return ServiceCreditSqliteStore.#openExisting(options, true);
  }

  static #openExisting(options, readOnly) {
    const configuration = captureConfiguration(options, readOnly);
    const boundary = validatePathBoundary(configuration);
    const before = inspectExistingDatabaseFile(configuration, boundary);
    requireNoLedgerFileHold(configuration.databasePath, before);
    const ownership = ledgerConnectionOwnership(configuration.databasePath, before);
    if (readOnly) LEDGER_FILE_HOLDS.add(ownership);
    const database = openDatabase(configuration, ownership, false, readOnly);
    const store = new ServiceCreditSqliteStore(
      CONSTRUCTOR_TOKEN,
      configuration,
      database,
      ownership,
      readOnly,
    );
    try {
      // Validate either handle against a committed snapshot. A writable
      // handle takes its reservation only when an operation needs one.
      store.#runTransaction('openExisting', () => {
        store.#validateDatabase();
        store.#readLedger();
        return null;
      }, 'BEGIN');
      store.#assertFileIdentity();
      return store;
    } catch (error) {
      store.#failFactory(error, 'SERVICE_CREDIT_STORE_OPEN_FAILED');
    }
  }

  static migrateExisting(options) {
    const configuration = captureConfiguration(options);
    const boundary = validatePathBoundary(configuration);
    const before = inspectExistingDatabaseFile(configuration, boundary);
    requireNoLedgerFileHold(configuration.databasePath, before);
    const ownership = ledgerConnectionOwnership(configuration.databasePath, before);
    const database = openDatabase(configuration, ownership, false);
    const store = new ServiceCreditSqliteStore(
      CONSTRUCTOR_TOKEN,
      configuration,
      database,
      ownership,
    );
    try {
      store.#runTransaction('migrateExisting', () => {
        store.#validateDatabase(LEGACY_SQLITE_SCHEMA_VERSION);
        const { envelope, ledgerStateJson } = store.#readLegacyLedger();
        const state = envelope.state;
        for (let index = 0; index < state.requests.length; index += 1) {
          const requestState = state.requests[index].state;
          if (
            requestState === REQUEST_STATE.EXECUTING
            || requestState === REQUEST_STATE.OUTCOME_UNKNOWN
          ) {
            failStore('SERVICE_CREDIT_STORE_MIGRATION_UNSAFE');
          }
        }
        const { text } = physicalEnvelopeFor(envelope.revision, state, ledgerStateJson, null);
        assertPhysicalEnvelopeSize(configuration, text);
        const updated = store.#database.prepare(
          `UPDATE ${TABLE_NAME} SET envelope = ? WHERE singleton = 1`,
        ).run(text);
        if (updated.changes !== 1) failStore('SERVICE_CREDIT_STORE_CORRUPT');
        store.#database.exec(`PRAGMA user_version = ${SERVICE_CREDIT_SQLITE_SCHEMA_VERSION}`);
        store.#validateDatabase();
        store.#readLedger();
        return { changed: true };
      });
      return store;
    } catch (error) {
      store.#failFactory(error, 'SERVICE_CREDIT_STORE_MIGRATION_FAILED');
    }
  }

  registerOffer(input) {
    return this.#modelOperation('registerOffer', input);
  }

  getOffer(input) {
    return this.#modelOperation('getOffer', input);
  }

  activateGrantFromTrustedRecord(input) {
    return this.#modelOperation('activateGrantFromTrustedRecord', input);
  }

  getActivation(activationId) {
    return this.#modelOperation('getActivation', activationId);
  }

  getGrant(grantId) {
    return this.#modelOperation('getGrant', grantId);
  }

  /** Existing validated ledger, original identity only. The model operation
   * leaves canonical state unchanged, so no revision or grant write occurs. */
  readOriginalFundingGrant(input) {
    if (arguments.length !== 1) failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
    return this.#modelOperation('readOriginalFundingGrant', input);
  }

  /** Historical terms for an already selected recorded result. Use the
   * stopped index without running a clock or exporting unrelated requests.
   * The caller must still match the original challenge and receipt revision. */
  getStoppedFundingSnapshot(grantId, paymentHash) {
    if (arguments.length !== 2) failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
    return this.#readStoppedFunding(grantId, paymentHash, false);
  }

  /** Reconcile the selected grant's counters without disclosing other rows. */
  getStoppedGrantAccountingSnapshot(grantId, paymentHash) {
    if (arguments.length !== 2) failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
    return this.#readStoppedFunding(grantId, paymentHash, true);
  }

  #readStoppedFunding(grantId, paymentHash, includeCount) {
    if (typeof grantId !== 'string' || grantId.length !== 70
        || !REFLECT_APPLY(REGEXP_TEST, RECORDED_GRANT_ID, [grantId])
        || typeof paymentHash !== 'string' || paymentHash.length !== 64
        || !REFLECT_APPLY(REGEXP_TEST, RECORDED_PAYMENT_HASH, [paymentHash])) {
      failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
    }
    return this.#runPublicOperation(() => {
      if (!this.#readOnly) failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
      return this.#runTransaction('getStoppedFundingSnapshot', () => {
        this.#validateDatabase();
        const { physicalEnvelope, grantIndex } = this.#readProjection();
        const grant = grantIndex.byTransaction['zenontx:' + paymentHash];
        if (!grant || grant.grantId !== grantId) return null;
        const offer = findLedgerOffer(physicalEnvelope.ledgerState, grant);
        const snapshot = { revision: physicalEnvelope.revision, grant, offer };
        if (includeCount) snapshot.grantRequestCount = grantIndex.requestCounts[grantId] ?? 0;
        return receipt(snapshot);
      }, 'BEGIN');
    });
  }

  revokeGrant(input) {
    return this.#modelOperation('revokeGrant', input);
  }

  reserveRequest(input) {
    return this.#modelOperation('reserveRequest', input);
  }

  getRequest(input) {
    return this.#modelOperation('getRequest', input);
  }

  beginExecution(input) {
    return this.#modelOperation('beginExecution', input);
  }

  releaseBeforeExecution(input) {
    return this.#modelOperation('releaseBeforeExecution', input);
  }

  completeExecution(input) {
    return this.#modelOperation('completeExecution', input);
  }

  markOutcomeUnknown(input) {
    return this.#modelOperation('markOutcomeUnknown', input);
  }

  reconcileRequest(input) {
    return this.#modelOperation('reconcileRequest', input);
  }

  getDurableExecutionSnapshot() {
    if (arguments.length !== 0) {
      failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
    }
    return this.#runPublicOperation(() => this.#runTransaction(
      'getDurableExecutionSnapshot',
      () => {
        this.#validateDatabase();
        const { executionState, revision, requestCount } = this.#readLedger('execution');
        if (executionState !== null && requestCount >= this.#configuration.maxRequests) {
          REFLECT_APPLY(WEAK_SET_ADD, FULL_REQUEST_LEDGERS, [executionState]);
        }
        return OBJECT_FREEZE({ revision, executionState });
      },
      'BEGIN',
    ));
  }

  /** Project both histories from one validated committed provider revision. */
  getDurableLedgerSnapshot() {
    if (arguments.length !== 0) {
      failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
    }
    return this.#runPublicOperation(() => this.#runTransaction('getDurableLedgerSnapshot', () => {
      this.#validateDatabase();
      const { physicalEnvelope, ledgerStateJson, executionState } = this.#readProjection();
      const { revision, ledgerState } = physicalEnvelope;
      return OBJECT_FREEZE({
        ledger: frozenSnapshot(publicEnvelopeFor(revision, ledgerState, ledgerStateJson)),
        execution: OBJECT_FREEZE({ revision, executionState }),
      });
    }, 'BEGIN'));
  }

  /**
   * Reads one exact original request and its linked execution from one validated
   * compound revision. This is not admission or invocation permission: a missing
   * record never reserves credit, and this method never prepares or recovers work.
   * A deferred read transaction can use committed state while a peer holds
   * the write reservation on the same ledger.
   */
  getOriginalRequestExecutionSnapshot(request) {
    if (arguments.length !== 1) {
      failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
    }
    return this.#runPublicOperation(() => {
      const input = captureReservationInput(request);
      return this.#runTransaction('getOriginalRequestExecutionSnapshot', () => {
        this.#validateDatabase();
        const view = this.#readLedger('request');
        const { executionState } = view;
        const original = readOriginal(view, input);
        if (original !== null && !reservationMatchesLedger(original, input)) {
          throw fixedModelFailure('REQUEST_ID_CONFLICT');
        }
        const execution = executionState === null ? null : findDurableExecutionByRequest(
          executionState,
          input.grantId,
          input.requestId,
        );
        const revision = OBJECT_HAS_OWN(view, 'history') ? view.history.revision : view.physicalEnvelope.revision;
        return originalReceipt(receiptSource(view), { revision, request: original, execution });
      }, 'BEGIN');
    });
  }

  initializeDurableExecution(options) {
    if (arguments.length !== 1) {
      failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
    }
    return this.#runPublicOperation(() => {
      const input = captureDurableObject(options, [
        'expectedRevision',
        'ledgerId',
        'policy',
        'capacity',
      ]);
      const expectedRevision = captureExpectedRevision(input.expectedRevision);
      const candidate = invokeExecutionContract(() => createServiceCreditExecutionContract({
        ledgerId: input.ledgerId,
        policy: input.policy,
        capacity: input.capacity,
      }));
      const outcome = this.#runTransaction('initializeDurableExecution', () => {
        this.#validateDatabase();
        const previous = this.#readLedger();
        const { executionState, physicalEnvelope } = previous;
        if (physicalEnvelope.revision !== expectedRevision) {
          return {
            changed: false,
            result: receipt({
              disposition: 'STALE',
              revision: physicalEnvelope.revision,
              executionState,
            }),
          };
        }
        if (candidate.capacity > this.#configuration.maxRequests) {
          failStore('SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED');
        }
        if (executionState !== null) {
          if (!sameExecutionConfiguration(executionState, candidate)) {
            failStore('SERVICE_CREDIT_STORE_EXECUTION_CONFLICT');
          }
          return {
            changed: false,
            result: receipt({
              disposition: 'UNCHANGED',
              revision: physicalEnvelope.revision,
              executionState,
            }),
          };
        }
        if (hasNonterminalLedgerRequest(physicalEnvelope.ledgerState)) {
          failStore('SERVICE_CREDIT_STORE_EXECUTION_INITIALIZATION_UNSAFE');
        }
        const next = this.#persistCompound(
          previous,
          physicalEnvelope.ledgerState,
          candidate,
        );
        return {
          changed: true,
          result: receipt({
            disposition: 'APPLIED',
            revision: next.revision,
            executionState: candidate,
          }),
        };
      });
      return outcome.result;
    });
  }

  /** Reserve the current revision for one runtime without changing credit,
   * execution, generation or policy state. A lost receipt never permits a
   * read-based claim repair. Runtime fencing still requires the fixed owner. */
  claimDurableExecutionOwnership(options) {
    if (arguments.length !== 1) failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
    return this.#runPublicOperation(() => {
      const input = captureDurableObject(options, ['expectedRevision']);
      const expectedRevision = captureExpectedRevision(input.expectedRevision);
      const outcome = this.#runTransaction('claimDurableExecutionOwnership', () => {
        this.#validateDatabase();
        const previous = this.#readLedger('update');
        const { executionState, physicalEnvelope } = previous;
        const claim = selectServiceCreditExecutionOwnershipClaim(OBJECT_FREEZE({
          revision: physicalEnvelope.revision, ledgerState: physicalEnvelope.ledgerState,
          executionState,
        }), expectedRevision);
        if (claim.disposition === 'STALE' || claim.disposition === 'BUSY') {
          return { changed: false, result: receipt({ disposition: claim.disposition,
            revision: physicalEnvelope.revision, executionState: null }) };
        }
        if (claim.disposition === 'DISABLED') failStore('SERVICE_CREDIT_STORE_DURABLE_EXECUTION_DISABLED');
        if (claim.disposition !== 'APPLIED') failStore('SERVICE_CREDIT_STORE_INVARIANT_VIOLATION');
        const next = this.#persistCompound(previous, claim.ledgerState, claim.executionState);
        if (next.revision !== claim.nextRevision) failStore('SERVICE_CREDIT_STORE_INVARIANT_VIOLATION');
        return { changed: true, result: OBJECT_FREEZE({ disposition: 'APPLIED',
          revision: next.revision, executionState }) };
      });
      return outcome.result;
    });
  }

  prepareDurableExecution(options) {
    if (arguments.length !== 1) {
      failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
    }
    return this.#prepareOrReadDurableExecution(options, false);
  }

  readDurableExecutionPreparation(options) {
    if (arguments.length !== 1) {
      failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
    }
    return this.#prepareOrReadDurableExecution(options, true);
  }

  #prepareOrReadDurableExecution(options, readOnly) {
    return this.#runPublicOperation(() => {
      const input = captureDurableObject(options, [
        'expectedRevision',
        'request',
        'selectedDurationMs',
      ]);
      const expectedRevision = captureExpectedRevision(input.expectedRevision);
      const requestInput = captureReservationInput(input.request);
      if (!NUMBER_IS_SAFE_INTEGER(input.selectedDurationMs) || input.selectedDurationMs < 1) {
        failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
      }
      const prepare = (inspectOnly) => {
        this.#validateDatabase();
        // Hydration is clock-free. Only a fresh reservation samples time, once,
        // after the revision, replay and capacity checks in this transaction.
        let wallClockStartMs = null;
        const previous = this.#readLedger(inspectOnly ? 'request' : 'update', () => wallClockStartMs);
        const { executionState, physicalEnvelope } = previous;
        const selection = { expectedRevision, request: requestInput, selectedDurationMs: input.selectedDurationMs };
        const { maxRequests } = this.#configuration;
        const decision = OBJECT_HAS_OWN(previous, 'history')
          ? inspectServiceCreditExecutionPreparation(previous.history.view, selection, maxRequests,
            key => readOriginal(previous, key))
          : selectServiceCreditExecutionPreparation(physicalEnvelope, selection, maxRequests, inspectOnly);
        if (decision === null) return null;
        if (decision.disposition === 'REFUSED') {
          if (decision.code === 'REQUEST_ID_CONFLICT' || decision.code === 'UNRESOLVED_EXECUTION') {
            throw fixedModelFailure(decision.code);
          }
          failStore(decision.code);
        }
        if (decision.disposition === 'STALE') return { changed: false, result: receipt(decision) };
        if (decision.disposition === 'UNCHANGED') {
          return { changed: false, result: originalReceipt(receiptSource(previous), decision) };
        }
        if (inspectOnly || decision.disposition !== 'FRESH') {
          failStore('SERVICE_CREDIT_STORE_INVARIANT_VIOLATION');
        }
        wallClockStartMs = this.#captureTrustedNow();
        if (!NUMBER_IS_SAFE_INTEGER(wallClockStartMs + input.selectedDurationMs)) {
          failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
        }
        const { model } = previous;
        let reserved;
        try {
          reserved = model.reserveRequest(requestInput);
        } catch (error) {
          // The model can observe expiry while rejecting a fresh request.
          // Preserve that transition even if a later clock sample regresses.
          if (modelErrorCode(error) !== 'GRANT_NOT_ACTIVE') throw error;
          const grant = model.getGrant(requestInput.grantId);
          if (grant?.lifecycle !== GRANT_LIFECYCLE.EXPIRED
              || grantLifecycleUnchanged(physicalEnvelope.ledgerState, grant)) throw error;
          const next = this.#persistCompound(previous, model.exportState(), executionState);
          return { changed: true, expiredRevision: next.revision };
        }
        const began = model.beginExecution({
          grantId: reserved.request.grantId,
          requestId: reserved.request.requestId,
        });
        if (began.executionAuthorized !== true) {
          failStore('SERVICE_CREDIT_STORE_EXECUTION_INVALID_TRANSITION');
        }
        const prepared = invokeExecutionContract(() => prepareServiceCreditExecution({
          state: executionState,
          request: executionRequestProjection(began.request),
          policy: executionState.policy,
          selectedDurationMs: input.selectedDurationMs,
          wallClockStartMs,
        }));
        if (prepared.replayed || prepared.execution.fencePhase !== 'PREPARED') {
          failStore('SERVICE_CREDIT_STORE_INVARIANT_VIOLATION');
        }
        const ledgerState = model.exportState();
        const next = this.#persistCompound(previous, ledgerState, prepared.state);
        return {
          changed: true,
          result: receipt({
            disposition: 'APPLIED',
            revision: next.revision,
            request: began.request,
            execution: prepared.execution,
          }),
        };
      };
      if (readOnly) {
        const recorded = this.#runTransaction('readDurableExecutionPreparation', () => prepare(true), 'BEGIN');
        if (recorded === null) failStore('SERVICE_CREDIT_STORE_INVARIANT_VIOLATION');
        return recorded.result;
      }
      try {
        const outcome = this.#runTransaction('prepareDurableExecution', () => prepare(false));
        if (OBJECT_HAS_OWN(outcome, 'expiredRevision')) {
          const error = fixedModelFailure('GRANT_NOT_ACTIVE');
          REFLECT_APPLY(WEAK_MAP_SET, COMMITTED_EXPIRIES, [error, OBJECT_FREEZE({
            kind: 'GRANT_EXPIRY_COMMITTED', revision: outcome.expiredRevision,
          })]);
          throw error;
        }
        return outcome.result;
      } catch (error) {
        if (storeErrorCode(error) !== 'SERVICE_CREDIT_STORE_PREPARATION_BUSY') throw error;
        // BEGIN IMMEDIATE failed before any write. Use the committed
        // snapshot to classify an existing original, pending work or a stale revision.
        const recorded = this.#runTransaction(
          'readDurableExecutionAfterBusyPreparation',
          () => prepare(true),
          'BEGIN',
        );
        if (recorded === null) throw error;
        return recorded.result;
      }
    });
  }

  persistDurableExecutionFence(options) {
    if (arguments.length !== 1) {
      failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
    }
    return this.#runPublicOperation(() => {
      const input = captureDurableObject(options, ['expectedRevision', 'executionId']);
      const expectedRevision = captureExpectedRevision(input.expectedRevision);
      if (!validIdentifier(input.executionId)) {
        failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
      }
      const outcome = this.#runTransaction('persistDurableExecutionFence', () => {
        this.#validateDatabase();
        const previous = this.#readLedger('fence');
        const { executionState, physicalEnvelope } = previous;
        if (physicalEnvelope.revision !== expectedRevision) {
          return {
            changed: false,
            result: receipt({
              disposition: 'STALE',
              revision: physicalEnvelope.revision,
              fenceWallClockNowMs: null,
              execution: null,
            }),
          };
        }
        if (executionState === null) {
          failStore('SERVICE_CREDIT_STORE_DURABLE_EXECUTION_DISABLED');
        }
        const current = findDurableExecution(executionState, input.executionId);
        if (current === null) failStore('SERVICE_CREDIT_STORE_EXECUTION_NOT_FOUND');
        if (
          current.terminalClassification !== 'NONE'
          || current.fencePhase === 'MAY_HAVE_STARTED'
        ) {
          return {
            changed: false,
            result: receipt({
              disposition: 'UNCHANGED',
              revision: physicalEnvelope.revision,
              fenceWallClockNowMs: null,
              execution: current,
            }),
          };
        }
        if (executionState.generation.state === 'SEALED') {
          failStore('SERVICE_CREDIT_STORE_EXECUTION_GENERATION_SEALED');
        }
        const wallClockNowMs = this.#captureTrustedNow();
        const fenced = invokeExecutionContract(() => fenceServiceCreditExecution({
          state: executionState,
          executionId: input.executionId,
          wallClockNowMs,
        })).fenceTransitionCandidate;
        let ledgerState = physicalEnvelope.ledgerState;
        if (fenced.execution.terminalClassification === 'NOT_INVOKED') {
          // A missed deadline or regressing clock changes the ledger. Restore
          // from this same transaction before releasing the held units.
          const model = previous.model ?? this.#hydrateLedgerState(
            ledgerState, undefined, null, previous.ledgerStateJson,
          ).model;
          this.#releaseExecutingWithoutDurableUnknown(model, fenced.execution.request);
          ledgerState = model.exportState();
        } else if (fenced.execution.fencePhase !== 'MAY_HAVE_STARTED') {
          failStore('SERVICE_CREDIT_STORE_INVARIANT_VIOLATION');
        }
        const next = this.#persistCompound(previous, ledgerState, fenced.state);
        return {
          changed: true,
          result: receipt({
            disposition: 'APPLIED',
            revision: next.revision,
            fenceWallClockNowMs: wallClockNowMs,
            execution: fenced.execution,
          }),
        };
      });
      return outcome.result;
    });
  }

  completeDurableExecution(options) {
    if (arguments.length !== 1) {
      failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
    }
    return this.#runPublicOperation(() => {
      const input = captureDurableObject(options, [
        'expectedRevision',
        'executionId',
        'cachedResult',
      ]);
      const expectedRevision = captureExpectedRevision(input.expectedRevision);
      if (!validIdentifier(input.executionId)) {
        failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
      }
      const cachedResult = captureCachedResult(input.cachedResult);
      const resultCommitment = durableResultCommitmentFor(cachedResult);
      const outcome = this.#runTransaction('completeDurableExecution', () => {
        this.#validateDatabase();
        const previous = this.#readLedger('update');
        const { executionState, physicalEnvelope } = previous;
        if (physicalEnvelope.revision !== expectedRevision) {
          return {
            changed: false,
            result: receipt({
              disposition: 'STALE',
              revision: physicalEnvelope.revision,
              winner: null,
              completionWallClockNowMs: null,
              request: null,
              execution: null,
            }),
          };
        }
        if (executionState === null) {
          failStore('SERVICE_CREDIT_STORE_DURABLE_EXECUTION_DISABLED');
        }
        const current = findDurableExecution(executionState, input.executionId);
        if (current === null) failStore('SERVICE_CREDIT_STORE_EXECUTION_NOT_FOUND');
        if (cachedResult.contentType !== current.request.selectedContentType) {
          failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
        }
        const completionWallClockNowMs = (
          current.terminalClassification === 'NONE'
          && current.fencePhase === 'MAY_HAVE_STARTED'
        )
          ? this.#captureTrustedNow()
          : null;
        const completed = invokeExecutionContract(() => completeServiceCreditExecution({
          state: executionState,
          executionId: input.executionId,
          resultCommitment,
          wallClockNowMs: completionWallClockNowMs,
        }));
        const requestState = findLedgerRequest(
          physicalEnvelope.ledgerState,
          current.request.grantId,
          current.request.requestId,
        );
        checkExecutionReceipt(physicalEnvelope.ledgerState, requestState, completed.execution);
        if (!completed.transitioned) {
          if (completed.winner === 'SUCCEEDED') {
            previous.model.completeExecution({
              grantId: current.request.grantId,
              requestId: current.request.requestId,
              cachedResult,
            });
          }
          return {
            changed: false,
            result: receipt({
              disposition: 'UNCHANGED',
              revision: physicalEnvelope.revision,
              winner: completed.winner,
              completionWallClockNowMs: null,
              request: requestState,
              execution: completed.execution,
            }),
          };
        }
        const { model } = previous;
        let modelResult;
        if (completed.winner === 'SUCCEEDED') {
          modelResult = model.completeExecution({
            grantId: current.request.grantId,
            requestId: current.request.requestId,
            cachedResult,
          });
        } else if (completed.winner === 'OUTCOME_UNKNOWN') {
          modelResult = model.markOutcomeUnknown({
            grantId: current.request.grantId,
            requestId: current.request.requestId,
          });
        } else {
          failStore('SERVICE_CREDIT_STORE_INVARIANT_VIOLATION');
        }
        const ledgerState = model.exportState();
        const next = this.#persistCompound(previous, ledgerState, completed.state);
        return {
          changed: true,
          result: receipt({
            disposition: 'APPLIED',
            revision: next.revision,
            winner: completed.winner,
            completionWallClockNowMs,
            request: modelResult.request,
            execution: completed.execution,
          }),
        };
      });
      return outcome.result;
    });
  }

  markDurableExecutionUnknown(options) {
    if (arguments.length !== 1) {
      failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
    }
    return this.#runPublicOperation(() => {
      const input = captureDurableObject(options, [
        'expectedRevision',
        'executionId',
        'reason',
      ]);
      const expectedRevision = captureExpectedRevision(input.expectedRevision);
      if (!validIdentifier(input.executionId) || typeof input.reason !== 'string') {
        failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
      }
      const outcome = this.#runTransaction('markDurableExecutionUnknown', () => {
        this.#validateDatabase();
        const previous = this.#readLedger('update');
        const { executionState, physicalEnvelope } = previous;
        if (physicalEnvelope.revision !== expectedRevision) {
          return {
            changed: false,
            result: receipt({
              disposition: 'STALE',
              revision: physicalEnvelope.revision,
              winner: null,
              request: null,
              execution: null,
            }),
          };
        }
        if (executionState === null) {
          failStore('SERVICE_CREDIT_STORE_DURABLE_EXECUTION_DISABLED');
        }
        const current = findDurableExecution(executionState, input.executionId);
        if (current === null) failStore('SERVICE_CREDIT_STORE_EXECUTION_NOT_FOUND');
        const unknown = invokeExecutionContract(() => markServiceCreditExecutionUnknown({
          state: executionState,
          executionId: input.executionId,
          reason: input.reason,
        }));
        if (!unknown.transitioned) {
          const requestState = findLedgerRequest(
            physicalEnvelope.ledgerState,
            current.request.grantId,
            current.request.requestId,
          );
          return {
            changed: false,
            result: receipt({
              disposition: 'UNCHANGED',
              revision: physicalEnvelope.revision,
              winner: unknown.winner,
              request: requestState,
              execution: unknown.execution,
            }),
          };
        }
        const { model } = previous;
        const modelResult = model.markOutcomeUnknown({
          grantId: current.request.grantId,
          requestId: current.request.requestId,
        });
        const ledgerState = model.exportState();
        const next = this.#persistCompound(previous, ledgerState, unknown.state);
        return {
          changed: true,
          result: receipt({
            disposition: 'APPLIED',
            revision: next.revision,
            winner: unknown.winner,
            request: modelResult.request,
            execution: unknown.execution,
          }),
        };
      });
      return outcome.result;
    });
  }

  recoverDurableExecutionsAfterRestart(options) {
    if (arguments.length !== 1) {
      failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
    }
    return this.#runPublicOperation(() => {
      const input = captureDurableObject(options, ['expectedRevision']);
      const expectedRevision = captureExpectedRevision(input.expectedRevision);
      const outcome = this.#runTransaction('recoverDurableExecutionsAfterRestart', () => {
        this.#validateDatabase();
        const previous = this.#readLedger('update');
        const { executionState, physicalEnvelope } = previous;
        if (physicalEnvelope.revision !== expectedRevision) {
          return {
            changed: false,
            result: receipt({
              disposition: 'STALE',
              revision: physicalEnvelope.revision,
              noInvocationCount: 0,
              outcomeUnknownCount: 0,
              executionState: null,
            }),
          };
        }
        if (executionState === null) {
          failStore('SERVICE_CREDIT_STORE_DURABLE_EXECUTION_DISABLED');
        }
        const wallClockNowMs = this.#captureTrustedNow();
        // The ledger read already hydrated the state. Terminal executions
        // do not need another hydration to decide that recovery has no work.
        const recovered = hasNonterminalExecution(executionState)
          ? invokeExecutionContract(() => recoverServiceCreditExecutions({
            state: executionState,
            wallClockNowMs,
          }))
          : null;
        if (recovered === null || !recovered.transitioned) {
          return {
            changed: false,
            result: OBJECT_FREEZE({
              disposition: 'UNCHANGED',
              revision: physicalEnvelope.revision,
              noInvocationCount: 0,
              outcomeUnknownCount: 0,
              executionState,
            }),
          };
        }
        const { model } = previous;
        for (let index = 0; index < executionState.executions.length; index += 1) {
          const before = executionState.executions[index];
          // Terminal records have no recovery transition. Skip them before
          // searching the recovered history for the unfinished execution.
          if (before.terminalClassification !== 'NONE') continue;
          const after = findDurableExecution(recovered.state, before.executionId);
          if (after === null) continue;
          if (after.terminalClassification === 'NOT_INVOKED') {
            this.#releaseExecutingWithoutDurableUnknown(model, before.request);
          } else if (after.terminalClassification === 'OUTCOME_UNKNOWN') {
            model.markOutcomeUnknown({
              grantId: before.request.grantId,
              requestId: before.request.requestId,
            });
          }
        }
        const ledgerState = model.exportState();
        const next = this.#persistCompound(previous, ledgerState, recovered.state);
        return {
          changed: true,
          result: OBJECT_FREEZE({
            disposition: 'APPLIED',
            revision: next.revision,
            noInvocationCount: recovered.noInvocationCount,
            outcomeUnknownCount: recovered.outcomeUnknownCount,
            executionState: recovered.state,
          }),
        };
      });
      return outcome.result;
    });
  }

  /**
   * Complete every interrupted request with the only result that its execution
   * identity can produce, release those that never started, and reopen the
   * generation. The caller owns both premises. No earlier process may still run
   * a callback for this ledger, and each supplied result must be the one that a
   * repeated call would return. Nothing is invoked here.
   */
  resolveInterruptedDurableExecutions(options) {
    if (arguments.length !== 1) {
      failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
    }
    return this.#runPublicOperation(() => {
      const input = captureDurableObject(options, ['expectedRevision', 'completions']);
      const expectedRevision = captureExpectedRevision(input.expectedRevision);
      const completions = captureInterruptedCompletions(input.completions);
      const outcome = this.#runTransaction('resolveInterruptedDurableExecutions', () => {
        this.#validateDatabase();
        const previous = this.#readLedger('update');
        const { executionState, physicalEnvelope } = previous;
        if (physicalEnvelope.revision !== expectedRevision) {
          return {
            changed: false,
            result: receipt({
              disposition: 'STALE',
              revision: physicalEnvelope.revision,
              noInvocationCount: 0,
              completedCount: 0,
            }),
          };
        }
        if (executionState === null) {
          failStore('SERVICE_CREDIT_STORE_DURABLE_EXECUTION_DISABLED');
        }
        const resolved = invokeExecutionContract(() => resolveInterruptedServiceCreditExecutions({
          state: executionState,
          completions: completions.map(({ executionId, cachedResult }) => ({
            executionId, resultCommitment: durableResultCommitmentFor(cachedResult),
          })),
        }));
        const { noInvocationCount, completedCount } = resolved;
        if (!resolved.transitioned) {
          return {
            changed: false,
            result: receipt({
              disposition: 'UNCHANGED', revision: physicalEnvelope.revision, noInvocationCount, completedCount,
            }),
          };
        }
        const { model } = previous;
        for (let index = 0; index < executionState.executions.length; index += 1) {
          const { executionId, request, terminalClassification } = executionState.executions[index];
          if (terminalClassification !== 'NONE' && terminalClassification !== 'OUTCOME_UNKNOWN') continue;
          const reference = { grantId: request.grantId, requestId: request.requestId };
          checkExecutionReceipt(
            physicalEnvelope.ledgerState,
            findLedgerRequest(physicalEnvelope.ledgerState, request.grantId, request.requestId),
            resolved.state.executions[index],
          );
          const completion = completions.find(entry => entry.executionId === executionId);
          if (completion === undefined) {
            this.#releaseExecutingWithoutDurableUnknown(model, request);
          } else if (completion.cachedResult.contentType !== request.selectedContentType) {
            failStore('SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
          } else if (terminalClassification === 'NONE') {
            model.completeExecution({ ...reference, cachedResult: completion.cachedResult });
          } else {
            model.reconcileRequest({
              ...reference, outcome: REQUEST_STATE.SUCCEEDED, cachedResult: completion.cachedResult,
            });
          }
        }
        const next = this.#persistCompound(previous, model.exportState(), resolved.state, null, true);
        return {
          changed: true,
          result: receipt({
            disposition: 'APPLIED', revision: next.revision, noInvocationCount, completedCount,
          }),
        };
      });
      return outcome.result;
    });
  }

  load() {
    // Recovery admission can read the last committed ledger under a peer's
    // writer reservation, just like the subsequent exact original lookup.
    return this.#runPublicOperation(() => this.#runTransaction('load', () => {
      this.#validateDatabase();
      const { physicalEnvelope, ledgerStateJson } = this.#readProjection();
      return frozenSnapshot(publicEnvelopeFor(
        physicalEnvelope.revision, physicalEnvelope.ledgerState, ledgerStateJson,
      ));
    }, 'BEGIN'));
  }

  getMetadata() {
    return this.#runPublicOperation(() => this.#runTransaction('getMetadata', () => {
      this.#validateDatabase();
      const { physicalEnvelope, ledgerStateJson } = this.#readProjection();
      const publicEnvelope = publicEnvelopeFor(
        physicalEnvelope.revision, physicalEnvelope.ledgerState, ledgerStateJson,
      );
      return frozenSnapshot({
        schemaVersion: publicEnvelope.schemaVersion,
        modelVersion: publicEnvelope.state.modelVersion,
        revision: publicEnvelope.revision,
        checksum: publicEnvelope.checksum,
      });
    }, 'BEGIN'));
  }

  close() {
    return this.#runPublicOperation(() => this.#closeConnection());
  }

  #captureTrustedNow() {
    const value = this.#invokeTrustedCallback(this.#configuration.now, []);
    if (!NUMBER_IS_SAFE_INTEGER(value) || value < 0) {
      failStore('SERVICE_CREDIT_STORE_INVALID_CLOCK');
    }
    return value;
  }

  #releaseExecutingWithoutDurableUnknown(model, request) {
    const reference = {
      grantId: request.grantId,
      requestId: request.requestId,
    };
    const unknown = model.markOutcomeUnknown(reference);
    if (!unknown.transitioned || unknown.request.state !== REQUEST_STATE.OUTCOME_UNKNOWN) {
      failStore('SERVICE_CREDIT_STORE_INVARIANT_VIOLATION');
    }
    const released = model.reconcileRequest({
      ...reference,
      outcome: REQUEST_STATE.FAILED_RELEASED,
    });
    if (!released.transitioned || released.request.state !== REQUEST_STATE.FAILED_RELEASED) {
      failStore('SERVICE_CREDIT_STORE_INVARIANT_VIOLATION');
    }
    return released.request;
  }

  #stageWriterHistory(encoded, persisted, text = encoded.text, resolving = false) {
    const next = advanceWriterHistory(this.#pendingHistory ?? this.#writerHistory, encoded, text, resolving);
    if (next === null) {
      if (persisted) this.#quarantined = true;
      failStore('SERVICE_CREDIT_STORE_CORRUPT');
    }
    this.#pendingHistory = next;
  }

  #persistCompound(previous, ledgerState, executionState, candidate = null, resolving = false) {
    const { physicalEnvelope, physicalEnvelopeJson } = previous;
    // A fence can reuse the ledger verified in this transaction.
    // Recheck the links whenever either side changes.
    const sameLedger = ledgerState === physicalEnvelope.ledgerState;
    let { ledgerStateJson, requestOffsets } = previous;
    if (!sameLedger) {
      const encoded = this.#persistableLedger(ledgerState, candidate, previous);
      ledgerStateJson = encoded.text;
      requestOffsets = encoded.offsets;
    }
    const pending = !sameLedger || executionState !== physicalEnvelope.executionState
      ? assertDurableCrossLinks(this.#configuration, ledgerState, executionState, previous.verifiedResults)
      : null;
    if (physicalEnvelope.revision === Number.MAX_SAFE_INTEGER) {
      failStore('SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED');
    }
    // Reserve on setup, ownership claim, new offers/grants and pending
    // writes (including a fence after reopen). Historical completion,
    // recovery and standalone grant closure need only their actual bytes.
    const prior = physicalEnvelope.ledgerState;
    const admitting = executionState !== null && (sameLedger || pending !== null
      || ledgerState.grants.length > prior.grants.length || ledgerState.offers.length > prior.offers.length);
    const growth = admitting ? issuedAdmissionGrowth(ledgerState, pending, physicalEnvelope.revision + 1) : null;
    if (!sameLedger || growth !== null) {
      serializeLedgerState(this.#configuration, ledgerState, ledgerStateJson, null, growth?.ledgerBytes);
    }
    // Stage an independent index. A rollback cannot mutate the confirmed one.
    const encoded = physicalEnvelopeFor(
      physicalEnvelope.revision + 1,
      ledgerState,
      ledgerStateJson,
      executionState,
      { previous, offsets: requestOffsets },
    );
    const { envelope: next, text } = encoded;
    assertPhysicalEnvelopeSize(this.#configuration, text, growth?.envelopeBytes);
    this.#stageWriterHistory(encoded, false, text, resolving);
    const updated = this.#database.prepare(
      `UPDATE ${TABLE_NAME} SET envelope = ? WHERE singleton = 1 AND envelope = ?`,
    ).run(text, physicalEnvelopeJson);
    if (updated.changes !== 1) failStore('SERVICE_CREDIT_STORE_CORRUPT');
    return next;
  }

  #initializeNew() {
    const model = new InMemoryServiceCreditModel({
      deriveCost: this.#configuration.deriveCost,
      now: this.#configuration.now,
    });
    const state = model.exportState();
    const ledgerStateJson = serializeLedgerState(this.#configuration, state);
    const { text } = physicalEnvelopeFor(0, state, ledgerStateJson, null);
    assertPhysicalEnvelopeSize(this.#configuration, text);
    this.#runTransaction('create', () => {
      this.#database.exec(`PRAGMA application_id = ${APPLICATION_ID}`);
      this.#database.exec(`PRAGMA user_version = ${SERVICE_CREDIT_SQLITE_SCHEMA_VERSION}`);
      this.#database.exec(TABLE_SQL);
      this.#database.prepare(
        `INSERT INTO ${TABLE_NAME}(singleton, envelope) VALUES (1, ?)`,
      ).run(text);
      this.#validateDatabase();
      this.#readLedger();
      return null;
    });
  }

  #modelOperation(operation, input) {
    const readOnly = OBJECT_HAS_OWN(READ_ONLY_MODEL_METHODS, operation);
    return this.#runPublicOperation(() => {
      const outcome = this.#runTransaction(operation, () => {
        this.#validateDatabase();
        const stoppedRead = this.#readOnly && readOnly;
        const mode = operation === 'getRequest' ? 'request' : readOnly ? 'read' : 'update';
        const previous = stoppedRead ? this.#readProjection() : this.#readLedger(mode);
        const { executionState, physicalEnvelope, model, ledgerStateJson } = previous;
        if (executionState !== null && legacyRequestMutation(operation)) {
          failStore('SERVICE_CREDIT_STORE_LEGACY_EXECUTION_MUTATION_BLOCKED');
        }
        let result;
        const projectedRead = stoppedRead || (mode === 'request' && model === undefined);
        let exactRead = projectedRead;
        let deferredDomainError = null;
        const grantRead = operation === 'getGrant';
        try {
          if (!projectedRead && (grantRead || readOnly)) {
            const prototype = REFLECT_GET_PROTOTYPE_OF(model);
            const descriptor = prototype === InMemoryServiceCreditModel.prototype
              ? REFLECT_GET_OWN_PROPERTY_DESCRIPTOR(prototype, operation)
              : undefined;
            exactRead = descriptor !== undefined
              && OBJECT_HAS_OWN(descriptor, 'value')
              && descriptor.value === (grantRead ? MODEL_GET_GRANT : READ_ONLY_MODEL_METHODS[operation])
              && REFLECT_GET_OWN_PROPERTY_DESCRIPTOR(model, operation) === undefined;
          }
          result = projectedRead ? readProjectedHistory(previous, operation, input) : model[operation](input);
        } catch (error) {
          const code = modelErrorCode(error);
          if (code === null) throw error;
          // At the maximum store limits the model can reject growth before serialization.
          if (
            (operation === 'registerOffer' && code === 'OFFER_CAPACITY_EXCEEDED')
            || (operation === 'activateGrantFromTrustedRecord' && code === 'GRANT_CAPACITY_EXCEEDED')
          ) {
            failStore('SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED');
          }
          deferredDomainError = fixedModelFailure(code);
        }
        // Recorded delivery can read a request by key alone. Give a linked
        // success the same receipt check as the compound request reader.
        if (operation === 'getRequest' && result?.state === REQUEST_STATE.SUCCEEDED && executionState !== null) {
          const linked = findDurableExecutionByRequest(executionState, result.grantId, result.requestId);
          checkExecutionReceipt(receiptSource(previous), result, linked);
        }
        // The exact getGrant method refreshes only the matched grant's lifecycle.
        // A changed lifecycle or a failed read still takes the full write checks.
        if (exactRead && (!grantRead || (deferredDomainError === null
          && grantLifecycleUnchanged(physicalEnvelope.ledgerState, result)))) {
          return { changed: false, deferredDomainError, result };
        }
        const afterState = model.exportState();
        const candidate = encodeLedgerUpdate(afterState, previous);
        const changed = ledgerStateJson !== candidate.text;
        if (changed) {
          // A history lookup must never upgrade its deferred read into a write.
          if (readOnly) failStore('SERVICE_CREDIT_STORE_INVARIANT_VIOLATION');
          // Grant and offer updates must match the same prior envelope
          // used to validate the ledger and its retained executions.
          this.#persistCompound(previous, afterState, executionState, candidate);
        }
        return { changed, deferredDomainError, result };
      }, readOnly ? 'BEGIN' : 'BEGIN IMMEDIATE');
      if (outcome.deferredDomainError) throw outcome.deferredDomainError;
      return outcome.result;
    });
  }

  #readProjection() {
    return this.#readLedger('projection');
  }

  #readLedger(mode = 'read', now) {
    try {
      const text = this.#readEnvelopeText();
      // Always reread the row. A peer change goes through full validation.
      const history = this.#writerHistory;
      const updating = mode === 'update' || mode === 'fence';
      const confirmed = (mode === 'execution' || mode === 'request' || updating)
        && history?.view && envelopeFingerprint(text) === history.fingerprint;
      if (confirmed && mode === 'execution') return history.view;
      const fingerprint = this.#readOnly ? envelopeFingerprint(text) : null;
      if (this.#stoppedView !== null) {
        if (fingerprint !== this.#stoppedView.fingerprint) failStore('SERVICE_CREDIT_STORE_CORRUPT');
        if (mode === 'execution') return executionView(this.#stoppedView.physicalEnvelope);
        if (mode === 'projection' || mode === 'request') return this.#stoppedView;
      }
      // The range belongs to a committed canonical envelope. Match the
      // entire live row before reusing its immutable execution records.
      // Result bodies still come from the ledger in this transaction.
      const layout = confirmed ? history.layout : null;
      if (layout !== null && mode === 'request') {
        return { history, text, executionState: history.view.executionState };
      }
      const confirmedLedgerJson = layout === null ? undefined
        : REFLECT_APPLY(STRING_SLICE, text, [layout.start, layout.end]);
      const envelope = layout === null ? JSON_PARSE(text) : {
        physicalVersion: SERVICE_CREDIT_SQLITE_SCHEMA_VERSION,
        revision: history.revision,
        ledgerState: JSON_PARSE(confirmedLedgerJson),
        executionState: history.view.executionState,
        checksum: history.checksum,
      };
      if (confirmed && mode === 'request') {
        envelope.executionState = history.view.executionState;
        return { physicalEnvelope: envelope, executionState: envelope.executionState };
      }
      if (!exactKeys(envelope, [
        'physicalVersion',
        'revision',
        'ledgerState',
        'executionState',
        'checksum',
      ])) {
        failStore('SERVICE_CREDIT_STORE_CORRUPT');
      }
      if (envelope.physicalVersion !== SERVICE_CREDIT_SQLITE_SCHEMA_VERSION) {
        failStore('SERVICE_CREDIT_STORE_SCHEMA_UNSUPPORTED');
      }
      if (
        !Number.isSafeInteger(envelope.revision)
        || envelope.revision < 0
        || !regexpMatches(CHECKSUM, envelope.checksum ?? '')
      ) {
        failStore('SERVICE_CREDIT_STORE_CORRUPT');
      }
      // A cold read or a peer change builds new ranges from scratch.
      const collect = !this.#readOnly && !confirmed && (updating || history?.revision !== envelope.revision);
      const requestOffsets = layout?.offsets ?? (collect && envelope.executionState !== null
        ? rowOffsetsFor(envelope.ledgerState?.requests) : null);
      const confirmedLinks = layout === null ? null : confirmedResultLinks(history, envelope.ledgerState.requests);
      if (mode === 'fence' && layout !== null) {
        // Only a committed canonical row with an identical full fingerprint
        // reaches this path. A normal fence changes just the execution. Check
        // every link against the fresh ledger before the clock callback and
        // retain these checks only for this transaction's conditional write.
        assertDurableCrossLinks(this.#configuration, envelope.ledgerState, envelope.executionState, confirmedLinks);
        return {
          physicalEnvelope: envelope, physicalEnvelopeJson: text, ledgerStateJson: confirmedLedgerJson,
          executionState: envelope.executionState, executionLayout: layout.executionLayout,
          verifiedResults: confirmedLinks, requestOffsets, model: null,
        };
      }
      const { model, normalizedState, ledgerStateJson } = this.#hydrateLedgerState(
        envelope.ledgerState, now, requestOffsets, confirmedLedgerJson,
      );
      let normalizedExecutionState = null;
      if (confirmed) {
        // The row fingerprint covers the execution state. Model updates
        // still restore the ledger and recheck every link below.
        normalizedExecutionState = history.view.executionState;
      } else if (envelope.executionState !== null) {
        normalizedExecutionState = invokeExecutionContract(
          () => hydrateServiceCreditExecutionContract(envelope.executionState),
          true,
        );
      }
      // Keep links local to this read and its proposed write. A new
      // transaction always starts with an independent history check.
      const updatingHistory = updating && normalizedExecutionState?.executions.length;
      const verifiedResults = confirmedLinks ?? (updatingHistory ? new WEAK_MAP_CONSTRUCTOR() : null);
      assertDurableCrossLinks(
        this.#configuration,
        normalizedState,
        normalizedExecutionState,
        verifiedResults,
      );
      if (!sameLedgerState(envelope.ledgerState, normalizedState, ledgerStateJson)) {
        failStore('SERVICE_CREDIT_STORE_CORRUPT');
      }
      if (layout !== null) {
        // A committed canonical layout and a matching full-row fingerprint
        // bind this exact text to the validated checksum. Preserve the fresh
        // row for SQL comparison and the restored ledger for model updates.
        return {
          executionState: normalizedExecutionState, verifiedResults,
          executionLayout: layout.executionLayout, requestOffsets,
          physicalEnvelope: OBJECT_FREEZE({ ...envelope, ledgerState: normalizedState }),
          physicalEnvelopeJson: text, model, ledgerStateJson,
        };
      }
      const encoded = physicalEnvelopeFor(
        envelope.revision,
        normalizedState,
        ledgerStateJson,
        normalizedExecutionState,
        { offsets: requestOffsets },
      );
      const { envelope: normalizedEnvelope, text: physicalEnvelopeJson } = encoded;
      if (
        normalizedEnvelope.checksum !== envelope.checksum
        // An independently parsed row must be canonical even if the
        // restored model uses a different representation.
        || (physicalEnvelopeJson !== text && canonicalJson(envelope) !== text)
      ) {
        failStore('SERVICE_CREDIT_STORE_CORRUPT');
      }
      assertPhysicalEnvelopeSize(this.#configuration, physicalEnvelopeJson);
      if (!this.#readOnly) {
        this.#stageWriterHistory(encoded, true, text);
      } else if (this.#stoppedView === null) {
        // Retain only immutable data. Operations requiring a model still
        // hydrate it afresh. Writers never use this view.
        this.#stoppedView = OBJECT_FREEZE({
          fingerprint,
          grantIndex: indexStoppedGrants(normalizedState),
          physicalEnvelope: normalizedEnvelope,
          executionState: normalizedExecutionState,
          // The public checksum can be rebuilt from the frozen state.
          ledgerStateJson: undefined,
        });
      }
      if (mode === 'execution') return executionView(normalizedEnvelope);
      return {
        executionState: normalizedExecutionState,
        verifiedResults,
        executionLayout: physicalEnvelopeJson === text ? encoded.layout?.executionLayout ?? null : null,
        requestOffsets,
        physicalEnvelope: normalizedEnvelope,
        physicalEnvelopeJson,
        model,
        ledgerStateJson,
      };
    } catch (error) {
      if (this.#readOnly) this.#quarantined = true;
      const code = storeErrorCode(error);
      throw storeFailure(code ?? 'SERVICE_CREDIT_STORE_CORRUPT');
    }
  }

  #readLegacyLedger() {
    try {
      const text = this.#readEnvelopeText();
      const envelope = JSON.parse(text);
      if (!exactKeys(envelope, ['schemaVersion', 'revision', 'state', 'checksum'])) {
        failStore('SERVICE_CREDIT_STORE_CORRUPT');
      }
      if (envelope.schemaVersion !== LEGACY_SQLITE_SCHEMA_VERSION) {
        failStore('SERVICE_CREDIT_STORE_SCHEMA_UNSUPPORTED');
      }
      if (
        !Number.isSafeInteger(envelope.revision)
        || envelope.revision < 0
        || !regexpMatches(CHECKSUM, envelope.checksum ?? '')
      ) {
        failStore('SERVICE_CREDIT_STORE_CORRUPT');
      }
      const { normalizedState, ledgerStateJson } = this.#hydrateLedgerState(envelope.state);
      const normalizedEnvelope = publicEnvelopeFor(envelope.revision, normalizedState);
      if (
        !sameLedgerState(envelope.state, normalizedState, ledgerStateJson)
        || normalizedEnvelope.checksum !== envelope.checksum
        || canonicalJson(envelope) !== text
      ) {
        failStore('SERVICE_CREDIT_STORE_CORRUPT');
      }
      return { envelope: normalizedEnvelope, ledgerStateJson };
    } catch (error) {
      const code = storeErrorCode(error);
      throw storeFailure(code ?? 'SERVICE_CREDIT_STORE_CORRUPT');
    }
  }

  #readEnvelopeText() {
    const countRow = this.#database.prepare(
      `SELECT count(*) AS entries FROM ${TABLE_NAME}`,
    ).get();
    if (countRow?.entries !== 1) failStore('SERVICE_CREDIT_STORE_CORRUPT');
    const sizeRow = this.#database.prepare(
      `SELECT singleton, typeof(envelope) AS kind, length(CAST(envelope AS BLOB)) AS bytes FROM ${TABLE_NAME}`,
    ).get();
    if (
      sizeRow?.singleton !== 1
      || sizeRow?.kind !== 'text'
      || !Number.isSafeInteger(sizeRow?.bytes)
      || sizeRow.bytes < 1
      || sizeRow.bytes
        > this.#configuration.maxStateBytes + MAX_PHYSICAL_ENVELOPE_OVERHEAD_BYTES
    ) {
      failStore('SERVICE_CREDIT_STORE_CORRUPT');
    }
    const text = this.#database.prepare(
      `SELECT envelope FROM ${TABLE_NAME} WHERE singleton = 1`,
    ).get()?.envelope;
    if (typeof text !== 'string' || Buffer.byteLength(text) !== sizeRow.bytes) {
      failStore('SERVICE_CREDIT_STORE_CORRUPT');
    }
    return text;
  }

  #hydrateLedgerState(state, now = () => this.#invokeTrustedCallback(this.#configuration.now, []),
    offsets = null, confirmedLedgerJson = undefined) {
    if (
      !isPlainObject(state)
      || !Object.hasOwn(state, 'schemaVersion')
      || !Object.hasOwn(state, 'modelVersion')
      || !Number.isSafeInteger(state.schemaVersion)
      || !Number.isSafeInteger(state.modelVersion)
    ) {
      failStore('SERVICE_CREDIT_STORE_CORRUPT');
    }
    if (
      state.schemaVersion !== SERVICE_CREDIT_STATE_SCHEMA_VERSION
      || state.modelVersion !== SERVICE_CREDIT_MODEL_VERSION
    ) {
      failStore('SERVICE_CREDIT_STORE_SCHEMA_UNSUPPORTED');
    }
    if (
      !Array.isArray(state.offers)
      || !Array.isArray(state.grants)
      || !Array.isArray(state.requests)
    ) {
      failStore('SERVICE_CREDIT_STORE_CORRUPT');
    }
    const ledgerStateJson = serializeLedgerState(this.#configuration, state, confirmedLedgerJson, offsets);
    let model;
    try {
      model = InMemoryServiceCreditModel.fromState({
        deriveCost: context => this.#invokeTrustedCallback(
          this.#configuration.deriveCost,
          [context],
        ),
        now,
      }, state);
    } catch {
      failStore('SERVICE_CREDIT_STORE_CORRUPT');
    }
    return { model, normalizedState: model.exportState(), ledgerStateJson };
  }

  #validateDatabase(expectedVersion = SERVICE_CREDIT_SQLITE_SCHEMA_VERSION) {
    try {
      assertConnectionSettings(this.#database, this.#configuration.busyTimeoutMs, this.#readOnly);
      const integrityRows = this.#database.prepare('PRAGMA integrity_check').all();
      if (
        integrityRows.length !== 1
        || integrityRows[0]?.integrity_check !== 'ok'
      ) {
        failStore('SERVICE_CREDIT_STORE_CORRUPT');
      }
      if (
        pragmaValue(this.#database, 'PRAGMA application_id', 'application_id') !== APPLICATION_ID
        || pragmaValue(this.#database, 'PRAGMA user_version', 'user_version')
          !== expectedVersion
      ) {
        failStore('SERVICE_CREDIT_STORE_SCHEMA_UNSUPPORTED');
      }
      const schema = this.#database.prepare(
        "SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite!_%' ESCAPE '!' ORDER BY type, name",
      ).all();
      if (
        schema.length !== 1
        || schema[0]?.type !== 'table'
        || schema[0]?.name !== TABLE_NAME
        || schema[0]?.tbl_name !== TABLE_NAME
        || schema[0]?.sql !== TABLE_SQL
      ) {
        failStore('SERVICE_CREDIT_STORE_CORRUPT');
      }
      const columns = this.#database.prepare(`PRAGMA table_xinfo(${TABLE_NAME})`).all();
      if (
        columns.length !== 2
        || columns[0]?.cid !== 0
        || columns[0]?.name !== 'singleton'
        || columns[0]?.type !== 'INTEGER'
        || columns[0]?.notnull !== 0
        || columns[0]?.dflt_value !== null
        || columns[0]?.pk !== 1
        || columns[0]?.hidden !== 0
        || columns[1]?.cid !== 1
        || columns[1]?.name !== 'envelope'
        || columns[1]?.type !== 'TEXT'
        || columns[1]?.notnull !== 1
        || columns[1]?.dflt_value !== null
        || columns[1]?.pk !== 0
        || columns[1]?.hidden !== 0
        || this.#database.prepare('PRAGMA foreign_key_check').all().length !== 0
      ) {
        failStore('SERVICE_CREDIT_STORE_CORRUPT');
      }
      const table = this.#database.prepare('PRAGMA table_list').all()
        .find(row => row?.schema === 'main' && row?.name === TABLE_NAME);
      if (table?.type !== 'table' || table?.ncol !== 2 || table?.wr !== 0 || table?.strict !== 1) {
        failStore('SERVICE_CREDIT_STORE_CORRUPT');
      }
    } catch (error) {
      const code = storeErrorCode(error);
      throw storeFailure(code ?? 'SERVICE_CREDIT_STORE_CORRUPT');
    }
  }

  #runTransaction(operation, body, begin = 'BEGIN IMMEDIATE') {
    this.#assertUsable();
    if (this.#readOnly && begin !== 'BEGIN') failStore('SERVICE_CREDIT_STORE_READ_ONLY');
    try {
      this.#assertFileIdentity();
    } catch (error) {
      this.#quarantine();
      throw error;
    }
    let commitAttempted = false;
    let commitState;
    try {
      this.#invokeHook('beforeBegin', operation, false);
      try {
        this.#database.exec(begin);
      } catch (error) {
        if (operation === 'prepareDurableExecution' && begin === 'BEGIN IMMEDIATE'
            && isSqliteBusy(error) && this.#transactionState() === false) {
          this.#assertFileIdentity();
          failStore('SERVICE_CREDIT_STORE_PREPARATION_BUSY');
        }
        throw error;
      }
      if (this.#transactionState() !== true) {
        this.#quarantine();
        failStore('SERVICE_CREDIT_STORE_TRANSACTION_FAILED');
      }
      this.#invokeHook('afterBegin', operation, false);
      const value = body();
      const changed = value !== null && typeof value === 'object' && value.changed === true;
      this.#invokeHook('beforeCommit', operation, changed);
      commitAttempted = true;
      this.#database.exec('COMMIT');
      // Never publish a receipt or promote history that cleanup could roll back.
      commitState = this.#transactionState();
      if (commitState !== false) failStore('SERVICE_CREDIT_STORE_COMMIT_FAILED');
      this.#assertFileIdentity();
      if (this.#configuration.testHooks.afterCommit) {
        this.#invokeHook('afterCommit', operation, changed);
        this.#assertFileIdentity();
      }
      // A read can observe a peer's commit. A successful local write also
      // protects its new result before the next lookup on this connection.
      if (this.#pendingHistory !== null) this.#writerHistory = this.#pendingHistory;
      return value;
    } catch (error) {
      if (!this.#closed) {
        const active = commitState === undefined ? this.#transactionState() : commitState;
        if (active === true) this.#rollbackTransaction();
        if (commitAttempted || active === null) {
          this.#quarantine();
          throw storeFailure(commitAttempted
            ? 'SERVICE_CREDIT_STORE_COMMIT_FAILED' : 'SERVICE_CREDIT_STORE_TRANSACTION_FAILED');
        }
      }
      const modelCode = modelErrorCode(error);
      if (modelCode !== null) throw fixedModelFailure(modelCode);
      const storeCode = storeErrorCode(error);
      throw storeFailure(storeCode ?? 'SERVICE_CREDIT_STORE_TRANSACTION_FAILED');
    } finally {
      this.#pendingHistory = null;
    }
  }

  #persistableLedger(state, candidate, previous) {
    try {
      const recovered = InMemoryServiceCreditModel.fromState({
        deriveCost: this.#configuration.deriveCost,
        now: this.#configuration.now,
      }, state);
      const encoded = candidate ?? encodeLedgerUpdate(state, previous);
      if (!sameLedgerState(state, recovered.exportState(), encoded.text)) {
        failStore('SERVICE_CREDIT_STORE_INVARIANT_VIOLATION');
      }
      return encoded;
    } catch (error) {
      const code = storeErrorCode(error);
      throw storeFailure(code ?? 'SERVICE_CREDIT_STORE_INVARIANT_VIOLATION');
    }
  }

  #runPublicOperation(operation) {
    if (this.#operationActive) {
      if (this.#callbackActive) this.#callbackReentryAttempted = true;
      throw storeFailure('SERVICE_CREDIT_STORE_REENTRANT_OPERATION');
    }
    this.#operationActive = true;
    try {
      return operation();
    } finally {
      this.#operationActive = false;
    }
  }

  #invokeTrustedCallback(callback, args) {
    if (this.#callbackActive) {
      this.#callbackReentryAttempted = true;
      throw storeFailure('SERVICE_CREDIT_STORE_REENTRANT_OPERATION');
    }
    this.#callbackActive = true;
    this.#callbackReentryAttempted = false;
    let value;
    let failed = false;
    try {
      value = Reflect.apply(callback, undefined, args);
    } catch {
      failed = true;
    }
    const reentered = this.#callbackReentryAttempted;
    this.#callbackActive = false;
    this.#callbackReentryAttempted = false;
    if (failed || reentered) {
      throw storeFailure('SERVICE_CREDIT_STORE_CALLBACK_FAILED');
    }
    return value;
  }

  #invokeHook(name, operation, changed) {
    const hook = this.#configuration.testHooks[name];
    if (!hook) return;
    const value = this.#invokeTrustedCallback(hook, [Object.freeze({ operation, changed })]);
    if (value !== undefined) failStore('SERVICE_CREDIT_STORE_TEST_HOOK_FAILED');
  }

  #rollbackTransaction() {
    try {
      this.#database.exec('ROLLBACK');
      if (this.#transactionState() === false) return;
    } catch {}
    this.#quarantine();
    failStore('SERVICE_CREDIT_STORE_ROLLBACK_FAILED');
  }

  #transactionState() {
    try {
      if (readOwnedSqliteOpenState(this.#database, DatabaseSync.prototype) === true) {
        const active = this.#database.isTransaction;
        if (typeof active === 'boolean') return active;
      }
    } catch {}
    return null;
  }

  #assertUsable() {
    if (this.#closed) failStore('SERVICE_CREDIT_STORE_CLOSED');
    if (this.#quarantined) failStore('SERVICE_CREDIT_STORE_QUARANTINED');
    if (this.#transactionState() !== false) {
      this.#quarantine();
      failStore('SERVICE_CREDIT_STORE_QUARANTINED');
    }
  }

  #assertFileIdentity() {
    try {
      validatePathBoundary(this.#configuration);
      rejectWalSidecars(this.#configuration);
      if (this.#readOnly && inspectHotJournal(this.#configuration, process.getuid())) {
        failStore('SERVICE_CREDIT_STORE_UNSAFE_FILE');
      }
      const current = lstatSync(this.#configuration.databasePath, { bigint: true });
      if (
        !safeDatabaseFile(current, process.getuid())
        || !sameIdentity(this.#ownership.identity, current)
        || (this.#readOnly && !sameInitialGeneration(this.#ownership.identity, current))
        || realpathSync(this.#configuration.databasePath) !== this.#configuration.databasePath
      ) {
        failStore('SERVICE_CREDIT_STORE_UNSAFE_FILE');
      }
    } catch (error) {
      const code = storeErrorCode(error);
      throw storeFailure(code ?? 'SERVICE_CREDIT_STORE_UNSAFE_FILE');
    }
  }

  #quarantine() {
    this.#quarantined = true;
    try { this.#closeConnection(); } catch {}
  }

  #closeConnection() {
    this.#closed = true;
    this.#stoppedView = null;
    this.#writerHistory = null;
    try {
      closeLedgerConnection(this.#ownership, this.#database);
    } catch (error) {
      this.#quarantined = true;
      throw error;
    }
  }

  #failFactory(error, fallback) {
    // A writable transaction that already retired its connection reported
    // the commit or rollback failure. Do not replace it or retry the close.
    if (!this.#closed || this.#readOnly) this.#closeConnection();
    throw storeFailure(storeErrorCode(error) ?? fallback);
  }
}

export function createServiceCreditSqliteStore(options) {
  return ServiceCreditSqliteStore.create(options);
}

export function openServiceCreditSqliteStore(options) {
  return ServiceCreditSqliteStore.openExisting(options);
}

export function migrateServiceCreditSqliteStore(options) {
  return ServiceCreditSqliteStore.migrateExisting(options);
}
