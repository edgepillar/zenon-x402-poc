import { createHash } from 'node:crypto';
import {
  closeSync,
  constants as fsConstants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readdirSync,
  realpathSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { types as utilTypes } from 'node:util';
import { allocateFreshSqliteFile, readOwnedSqliteOpenState, sqliteFileAllocationPending } from './sqlite-database-open-state.js';
import { paymentIntentDigest } from './canonical.js';
import {
  MAX_X402_HEADER_ENCODED_BYTES,
  validatePaymentPayloadEnvelope,
  validatePaymentRequired,
} from './x402-wire.js';
import { deriveZenonFundingObserverSqliteRecordKey } from './service-credit-zenon-funding-observer-sqlite-store.js';
import { requireIssuedExpiredFundingSettlement } from './issued-expired-funding-preparation.js';
import { inspectOfficialFundingPostCustodyRecord, requireOfficialFundingPostCustodyTransition,
  inspectOfficialFundingPostExpiredReceipt } from './official-funding-post-custody-record.js';

// Physical table grammar; database user_version is a separate store-wide marker.
export const ZENON_FUNDING_INTAKE_SQLITE_STORE_SCHEMA_VERSION = 1;
export const ZENON_FUNDING_INTAKE_ENVELOPE_SCHEMA_VERSION = 2;
export const ZENON_FUNDING_INTAKE_STATUS = Object.freeze({
  ISSUED: 'ISSUED',
  BOUND: 'BOUND',
});

const APPLICATION_ID = 0x5a464953;
const OFFICIAL_CUSTODY_APPLICATION_ID = 0x5a464952;
const OFFICIAL_CUSTODY_MAX_PAGES = 1024;
const INITIAL_DATABASE_USER_VERSION = 1;
const RETAINED_PAYMENT_DATABASE_USER_VERSION = 2;
const MAX_CHALLENGES = 16;
const MAX_RECORD_BYTES = 64 * 1024;
const INTAKE_FILE_HOLDS = new Set();
const MAX_NODES = 4096;
const MAX_DEPTH = 24;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const HASH = /^[0-9a-f]{64}$/;
const OBSERVER_FILE = /^funding-observer-[0-9a-f]{64}\.sqlite$/;
const INITIAL_ENVELOPE_SCHEMA_VERSION = 1;
const PUBLICATION_INPUT_VERSION = 1;
const BINDING_FIELDS = Object.freeze([
  'transactionHash', 'authorizationKey', 'payloadDigest', 'payer',
  'observerTarget', 'observerInitialState', 'observerRecordKey', 'observerFileName',
]);
const PUBLICATION_FIELDS = Object.freeze([
  'version', 'paymentPayload', 'acceptedRequirement', 'paymentRequired',
]);
const TABLE_META = 'CREATE TABLE intake_meta(singleton INTEGER PRIMARY KEY CHECK(singleton = 1), ledger_domain TEXT NOT NULL) STRICT';
const TABLE_CHALLENGES = 'CREATE TABLE intake_challenges(selection_key TEXT PRIMARY KEY, funding_commitment TEXT NOT NULL UNIQUE, intent_digest TEXT NOT NULL UNIQUE, status TEXT NOT NULL CHECK(status IN (\'ISSUED\',\'BOUND\')), transaction_hash TEXT UNIQUE, authorization_key TEXT UNIQUE, payload_digest TEXT, observer_record_key TEXT UNIQUE, observer_file_name TEXT UNIQUE, envelope TEXT NOT NULL, CHECK((status = \'ISSUED\' AND transaction_hash IS NULL AND authorization_key IS NULL AND payload_digest IS NULL AND observer_record_key IS NULL AND observer_file_name IS NULL) OR (status = \'BOUND\' AND transaction_hash IS NOT NULL AND authorization_key IS NOT NULL AND payload_digest IS NOT NULL AND observer_record_key IS NOT NULL AND observer_file_name IS NOT NULL))) STRICT';
const TABLE_OFFICIAL = 'CREATE TABLE intake_official_outcomes(selection_key TEXT PRIMARY KEY REFERENCES intake_challenges(selection_key), record_json TEXT NOT NULL CHECK(length(record_json) <= 65536)) STRICT';

export class ZenonFundingIntakeSqliteStoreError extends Error {
  constructor(code) {
    super(code);
    this.name = 'ZenonFundingIntakeSqliteStoreError';
    this.code = code;
    this.stack = `ZenonFundingIntakeSqliteStoreError: ${code}`;
  }
}

function fail(code) {
  throw new ZenonFundingIntakeSqliteStoreError(code);
}

function knownCode(error) {
  return error instanceof ZenonFundingIntakeSqliteStoreError ? error.code : null;
}

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

function digest(domain, value) {
  return `sha256:${createHash('sha256').update(domain).update('\0').update(canonicalJson(value)).digest('hex')}`;
}

function snapshot(value) {
  const seen = new Set();
  let nodes = 0;
  function visit(input, depth) {
    nodes += 1;
    if (nodes > MAX_NODES || depth > MAX_DEPTH) fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
    if (input === null || typeof input === 'boolean') return input;
    if (typeof input === 'string' && Buffer.byteLength(input, 'utf8') <= MAX_RECORD_BYTES) return input;
    if (typeof input === 'number' && Number.isSafeInteger(input)) return input;
    if (typeof input !== 'object' || utilTypes.isProxy(input) || seen.has(input)) {
      fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
    }
    const prototype = Object.getPrototypeOf(input);
    if (Array.isArray(input)) {
      if (prototype !== Array.prototype || input.length > 256) {
        fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
      }
    } else if (prototype !== Object.prototype && prototype !== null) {
      fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
    }
    seen.add(input);
    const keys = Reflect.ownKeys(input);
    if (keys.length > 256) fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
    const output = Array.isArray(input) ? [] : {};
    let arrayMembers = 0;
    for (const key of keys) {
      if (typeof key !== 'string') fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
      if (Array.isArray(input) && key === 'length') continue;
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
      }
      const descriptor = Object.getOwnPropertyDescriptor(input, key);
      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
        fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
      }
      if (Array.isArray(input) && (!/^(?:0|[1-9][0-9]*)$/.test(key) || Number(key) >= input.length)) {
        fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
      }
      if (Array.isArray(input)) arrayMembers += 1;
      output[key] = visit(descriptor.value, depth + 1);
    }
    seen.delete(input);
    if (Array.isArray(input) && arrayMembers !== input.length) {
      fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
    }
    return output;
  }
  try {
    const copy = visit(value, 0);
    if (Buffer.byteLength(canonicalJson(copy), 'utf8') > MAX_RECORD_BYTES) {
      fail('ZENON_FUNDING_INTAKE_STORE_CAPACITY_EXCEEDED');
    }
    return copy;
  } catch (error) {
    throw new ZenonFundingIntakeSqliteStoreError(
      knownCode(error) ?? 'ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT',
    );
  }
}

/** Bounded descriptor-only JSON capture for the separate untrusted-payment ingress. */
export function snapshotZenonFundingIntakeJson(value) {
  return snapshot(value);
}

function exact(value, keys) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
  }
  const actual = Object.keys(value).sort();
  if (canonicalJson(actual) !== canonicalJson([...keys].sort())) {
    fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
  }
  return value;
}

function safeClockValue(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

export function deriveZenonFundingIntakeSelectionKey(input) {
  const value = exact(snapshot(input), ['ledgerDomain', 'selection']);
  if (
    typeof value.ledgerDomain !== 'string'
    || value.ledgerDomain.length === 0
    || value.ledgerDomain.length > 128
  ) fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
  exact(value.selection, ['offerId', 'offerVersion', 'holderId', 'capabilityCommitment']);
  return digest('zenon-x402:funding-intake-selection-v1', value);
}

function canonicalHeader(paymentRequired) {
  try {
    validatePaymentRequired(paymentRequired);
    const encoded = Buffer.from(canonicalJson(paymentRequired), 'utf8').toString('base64');
    if (encoded.length > MAX_X402_HEADER_ENCODED_BYTES) {
      fail('ZENON_FUNDING_INTAKE_STORE_CAPACITY_EXCEEDED');
    }
    return encoded;
  } catch (error) {
    throw new ZenonFundingIntakeSqliteStoreError(
      knownCode(error) ?? 'ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT',
    );
  }
}

function validateIssueUnchecked(raw, ledgerDomain) {
  const issue = exact(snapshot(raw), [
    'version', 'ledgerDomain', 'selectionKey', 'selection', 'resourceUrl', 'offer',
    'challenge', 'authorityRecord', 'authorityRecordDigest', 'observerCatchUp',
    'observerRoot', 'observerRootIdentity', 'issuedAt', 'frame',
  ]);
  if (
    issue.version !== 1
    || issue.ledgerDomain !== ledgerDomain
    || !DIGEST.test(issue.selectionKey)
    || issue.selectionKey !== deriveZenonFundingIntakeSelectionKey({
      ledgerDomain,
      selection: issue.selection,
    })
    || typeof issue.authorityRecord !== 'string'
    || issue.authorityRecord.length > MAX_RECORD_BYTES
    || !DIGEST.test(issue.authorityRecordDigest)
    || typeof issue.observerRoot !== 'string'
    || !isAbsolute(issue.observerRoot)
    || resolve(issue.observerRoot) !== issue.observerRoot
    || !safeClockValue(issue.issuedAt)
  ) fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
  exact(issue.observerRootIdentity, ['dev', 'ino', 'uid', 'mode']);
  if (Object.values(issue.observerRootIdentity).some(part => typeof part !== 'string' || !/^[0-9]+$/.test(part))) {
    fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
  }
  exact(issue.challenge, ['activationIntent', 'fundingCommitment', 'paymentRequired']);
  const challenge = issue.challenge;
  if (
    !DIGEST.test(challenge.fundingCommitment)
    || challenge.paymentRequired.resource?.url !== issue.resourceUrl
    || !Array.isArray(challenge.paymentRequired.accepts)
    || challenge.paymentRequired.accepts.length !== 1
    || !safeClockValue(challenge.activationIntent.expiresAt)
    || challenge.activationIntent.expiresAt <= issue.issuedAt
    || challenge.activationIntent.offerId !== issue.selection.offerId
    || challenge.activationIntent.offerVersion !== issue.selection.offerVersion
    || challenge.activationIntent.holderId !== issue.selection.holderId
    || challenge.activationIntent.capabilityCommitment !== issue.selection.capabilityCommitment
    || issue.offer.offerId !== issue.selection.offerId
    || issue.offer.offerVersion !== issue.selection.offerVersion
  ) fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
  exact(issue.frame, ['status', 'paymentRequiredHeader', 'body']);
  if (
    issue.frame.status !== 402
    || issue.frame.body !== 'Payment Required'
    || issue.frame.paymentRequiredHeader !== canonicalHeader(challenge.paymentRequired)
  ) fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
  return issue;
}

function validateIssue(raw, ledgerDomain) {
  try {
    return validateIssueUnchecked(raw, ledgerDomain);
  } catch (error) {
    throw new ZenonFundingIntakeSqliteStoreError(
      knownCode(error) ?? 'ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT',
    );
  }
}

function retainedPaymentPayloadDigest(paymentPayload) {
  return digest('zenon-x402:funding-intake-payment-payload-v1', {
    x402Version: paymentPayload.x402Version,
    resource: paymentPayload.resource,
    accepted: paymentPayload.accepted,
    transaction: paymentPayload.payload.transaction,
    intentDigest: paymentPayload.payload.intentDigest,
  });
}

function validatePublicationUnchecked(raw, issue, binding) {
  const publication = exact(raw, PUBLICATION_FIELDS);
  try {
    validatePaymentRequired(publication.paymentRequired);
    validatePaymentPayloadEnvelope(publication.paymentPayload);
  } catch {
    fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
  }
  const accepted = publication.acceptedRequirement;
  const payment = publication.paymentPayload;
  const required = publication.paymentRequired;
  if (
    publication.version !== PUBLICATION_INPUT_VERSION
    || canonicalJson(required) !== canonicalJson(issue.challenge.paymentRequired)
    || required.accepts.length !== 1
    || canonicalJson(accepted) !== canonicalJson(required.accepts[0])
    || canonicalJson(payment.accepted) !== canonicalJson(accepted)
    || canonicalJson(payment.resource) !== canonicalJson(required.resource)
    || payment.x402Version !== required.x402Version
    || payment.payload.intentDigest !== paymentIntentDigest(required, accepted)
    || payment.payload.transaction?.hash !== binding.transactionHash
    || payment.payload.transaction?.address !== binding.payer
    || retainedPaymentPayloadDigest(payment) !== binding.payloadDigest
  ) fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
  return publication;
}

function validateBindingUnchecked(raw, issue, schemaVersion) {
  const binding = exact(snapshot(raw), schemaVersion === ZENON_FUNDING_INTAKE_ENVELOPE_SCHEMA_VERSION
    ? [...BINDING_FIELDS, 'publication']
    : BINDING_FIELDS);
  if (
    !HASH.test(binding.transactionHash)
    || !HASH.test(binding.authorizationKey)
    || !DIGEST.test(binding.payloadDigest)
    || typeof binding.payer !== 'string'
    || binding.payer.length === 0
    || binding.payer.length > 128
    || !DIGEST.test(binding.observerRecordKey)
    || !OBSERVER_FILE.test(binding.observerFileName)
    || binding.observerFileName !== `funding-observer-${binding.transactionHash}.sqlite`
    || binding.observerTarget.transactionId !== `zenontx:${binding.transactionHash}`
    || binding.observerTarget.payer !== binding.payer
    || binding.payer !== issue.selection.holderId
    || binding.observerTarget.grantFundingCommitment !== issue.challenge.fundingCommitment
    || binding.observerTarget.paymentIntentDigest !== `sha256:${paymentIntentDigest(issue.challenge.paymentRequired, issue.challenge.paymentRequired.accepts[0])}`
    || canonicalJson(binding.observerInitialState.target) !== canonicalJson(binding.observerTarget)
    || deriveZenonFundingObserverSqliteRecordKey(binding.observerInitialState, issue.authorityRecord)
      !== binding.observerRecordKey
  ) fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
  if (schemaVersion === ZENON_FUNDING_INTAKE_ENVELOPE_SCHEMA_VERSION) {
    validatePublicationUnchecked(binding.publication, issue, binding);
  }
  return binding;
}

function validateBinding(raw, issue, schemaVersion) {
  try {
    return validateBindingUnchecked(raw, issue, schemaVersion);
  } catch (error) {
    throw new ZenonFundingIntakeSqliteStoreError(
      knownCode(error) ?? 'ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT',
    );
  }
}

function envelope(issue, binding) {
  const schemaVersion = binding !== null && Object.hasOwn(binding, 'publication')
    ? ZENON_FUNDING_INTAKE_ENVELOPE_SCHEMA_VERSION
    : INITIAL_ENVELOPE_SCHEMA_VERSION;
  const core = { schemaVersion, issue, binding };
  return {
    ...core,
    checksum: digest(`zenon-x402:funding-intake-envelope-v${schemaVersion}`, core),
  };
}

function privateRoot(path) {
  try {
    if (typeof process.getuid !== 'function' || !isAbsolute(path) || resolve(path) !== path) {
      fail('ZENON_FUNDING_INTAKE_STORE_UNSAFE_DIRECTORY');
    }
    const stat = lstatSync(path, { bigint: true });
    if (
      !stat.isDirectory()
      || stat.isSymbolicLink()
      || stat.uid !== BigInt(process.getuid())
      || (stat.mode & 0o777n) !== 0o700n
      || (stat.mode & 0o7000n) !== 0n
      || realpathSync(path) !== path
    ) fail('ZENON_FUNDING_INTAKE_STORE_UNSAFE_DIRECTORY');
    return stat;
  } catch (error) {
    throw new ZenonFundingIntakeSqliteStoreError(
      knownCode(error) ?? 'ZENON_FUNDING_INTAKE_STORE_UNSAFE_DIRECTORY',
    );
  }
}

function safeFile(stat) {
  return stat.isFile()
    && !stat.isSymbolicLink()
    && stat.uid === BigInt(process.getuid())
    && stat.nlink === 1n
    && (stat.mode & 0o777n) === 0o600n
    && (stat.mode & 0o7000n) === 0n;
}

function sameFile(left, right) {
  return left.dev === right.dev && left.ino === right.ino;
}

function requireNoIntakeFileHold(config, identity) {
  if (sqliteFileAllocationPending(config.databasePath)) fail('ZENON_FUNDING_INTAKE_STORE_QUARANTINED');
  for (const hold of INTAKE_FILE_HOLDS) {
    if (hold.databasePath === config.databasePath || (identity && sameFile(identity, hold.identity))) {
      fail('ZENON_FUNDING_INTAKE_STORE_QUARANTINED');
    }
  }
}

function confirmIntakeClose(database) {
  return database.close() === undefined
    && readOwnedSqliteOpenState(database, DatabaseSync.prototype) === false;
}

function closeStoppedIntakeInspection(database, inspection) {
  try {
    if (database.isTransaction === true) database.exec('ROLLBACK');
    if (database.isTransaction === false && confirmIntakeClose(database)) return;
  } catch {}
  // Keep the acquired handle reachable. Another opener or close would lose
  // the only known ownership record for this uncertain connection.
  inspection.heldDatabase = database;
  fail('ZENON_FUNDING_INTAKE_STORE_CLOSE_FAILED');
}

function closeWritableIntake(config, identity, database) {
  const hold = { databasePath: config.databasePath, identity, heldDatabase: database };
  INTAKE_FILE_HOLDS.add(hold);
  try {
    if (confirmIntakeClose(database)) {
      INTAKE_FILE_HOLDS.delete(hold);
      return;
    }
  } catch {}
  fail('ZENON_FUNDING_INTAKE_STORE_CLOSE_FAILED');
}

function inspectFile(configuration, expected, rejectSidecars = false) {
  try {
    privateRoot(configuration.allowedRoot);
    for (const entry of readdirSync(configuration.allowedRoot)) {
      if (!entry.startsWith(`${basename(configuration.databasePath)}-`)) continue;
      if (rejectSidecars || entry !== `${basename(configuration.databasePath)}-journal`) {
        fail('ZENON_FUNDING_INTAKE_STORE_UNEXPECTED_SIDECAR');
      }
      const journal = lstatSync(join(configuration.allowedRoot, entry), { bigint: true, throwIfNoEntry: false });
      // Its writer removed it meanwhile, before or after the path was resolved.
      if (journal === undefined || journal.nlink === 0n) continue;
      if (!safeFile(journal)) fail('ZENON_FUNDING_INTAKE_STORE_UNSAFE_FILE');
    }
    const current = lstatSync(configuration.databasePath, { bigint: true });
    if (
      !safeFile(current)
      || realpathSync(configuration.databasePath) !== configuration.databasePath
      || (expected && !sameFile(expected, current))
    ) fail('ZENON_FUNDING_INTAKE_STORE_UNSAFE_FILE');
    return current;
  } catch (error) {
    throw new ZenonFundingIntakeSqliteStoreError(
      knownCode(error) ?? 'ZENON_FUNDING_INTAKE_STORE_UNSAFE_FILE',
    );
  }
}

function inspectStoppedFile(config, expected) {
  const current = inspectFile(config, expected, true);
  if (expected && (current.size !== expected.size || current.mtimeNs !== expected.mtimeNs
      || current.ctimeNs !== expected.ctimeNs)) {
    fail('ZENON_FUNDING_INTAKE_STORE_UNSAFE_FILE');
  }
  return current;
}

function configuration(options) {
  const value = exact(snapshot(options), [
    'databasePath', 'allowedRoot', 'ledgerDomain', 'maxChallenges',
  ]);
  if (
    typeof value.databasePath !== 'string'
    || typeof value.allowedRoot !== 'string'
    || !isAbsolute(value.databasePath)
    || !isAbsolute(value.allowedRoot)
    || resolve(value.databasePath) !== value.databasePath
    || resolve(value.allowedRoot) !== value.allowedRoot
    || dirname(value.databasePath) !== value.allowedRoot
    || typeof value.ledgerDomain !== 'string'
    || value.ledgerDomain.length === 0
    || value.ledgerDomain.length > 128
    || !Number.isSafeInteger(value.maxChallenges)
    || value.maxChallenges < 1
    || value.maxChallenges > MAX_CHALLENGES
  ) fail('ZENON_FUNDING_INTAKE_STORE_INVALID_CONFIGURATION');
  privateRoot(value.allowedRoot);
  return value;
}

function createFile(config) {
  let descriptor;
  try {
    const { O_CLOEXEC = 0, O_CREAT, O_EXCL, O_NOFOLLOW = 0, O_RDWR } = fsConstants;
    if (O_NOFOLLOW === 0) fail('ZENON_FUNDING_INTAKE_STORE_UNSAFE_FILE');
    descriptor = openSync(config.databasePath, O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600);
    fchmodSync(descriptor, 0o600);
    const opened = fstatSync(descriptor, { bigint: true });
    if (!safeFile(opened)) fail('ZENON_FUNDING_INTAKE_STORE_UNSAFE_FILE');
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptor = undefined;
    return inspectFile(config, opened, true);
  } catch (error) {
    if (descriptor !== undefined) {
      try { closeSync(descriptor); } catch {}
    }
    throw new ZenonFundingIntakeSqliteStoreError(
      knownCode(error) ?? 'ZENON_FUNDING_INTAKE_STORE_CREATE_FAILED',
    );
  }
}

function syncParentDirectory(parent) {
  let descriptor;
  try {
    const { O_CLOEXEC = 0, O_DIRECTORY = 0, O_NOFOLLOW = 0, O_RDONLY } = fsConstants;
    if (O_DIRECTORY === 0 || O_NOFOLLOW === 0) {
      fail('ZENON_FUNDING_INTAKE_STORE_DIRECTORY_SYNC_FAILED');
    }
    descriptor = openSync(parent, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
    fsyncSync(descriptor);
    closeSync(descriptor);
  } catch (error) {
    if (descriptor !== undefined) {
      try { closeSync(descriptor); } catch {}
    }
    throw new ZenonFundingIntakeSqliteStoreError(
      knownCode(error) ?? 'ZENON_FUNDING_INTAKE_STORE_DIRECTORY_SYNC_FAILED',
    );
  }
}

function pragmaValue(database, sql, field) {
  return database.prepare(sql).get()?.[field];
}

function openDatabase(config, identity, { creating, officialCustody, inspection = null, allocation = null }) {
  const readOnly = inspection !== null;
  const inspect = readOnly ? inspectStoppedFile : inspectFile;
  let database;
  try {
    database = new DatabaseSync(config.databasePath, {
      allowExtension: false,
      enableDoubleQuotedStringLiterals: false,
      enableForeignKeyConstraints: true,
      readOnly,
      timeout: 5000,
    });
    if (allocation !== null) {
      inspectStoppedFile(config, identity);
      try { allocation.recheck(); } catch { fail('ZENON_FUNDING_INTAKE_STORE_UNSAFE_FILE'); }
    } else {
      inspect(config, identity);
    }
    database.exec('PRAGMA busy_timeout = 5000');
    const journalMode = database.prepare(creating ? 'PRAGMA journal_mode = DELETE' : 'PRAGMA journal_mode').get()?.journal_mode;
    if (journalMode !== 'delete') fail('ZENON_FUNDING_INTAKE_STORE_SCHEMA_UNSUPPORTED');
    if (!readOnly) database.exec('PRAGMA synchronous = FULL');
    database.exec('PRAGMA foreign_keys = ON');
    database.exec('PRAGMA trusted_schema = OFF');
    database.exec('PRAGMA recursive_triggers = OFF');
    if (!readOnly && process.platform === 'darwin') database.exec('PRAGMA fullfsync = ON');
    if (readOnly) database.exec('PRAGMA query_only = ON');
    if (
      pragmaValue(database, 'PRAGMA journal_mode', 'journal_mode') !== 'delete'
      || pragmaValue(database, 'PRAGMA busy_timeout', 'timeout') !== 5000
      || (!readOnly && pragmaValue(database, 'PRAGMA synchronous', 'synchronous') !== 2)
      || pragmaValue(database, 'PRAGMA foreign_keys', 'foreign_keys') !== 1
      || pragmaValue(database, 'PRAGMA trusted_schema', 'trusted_schema') !== 0
      || pragmaValue(database, 'PRAGMA recursive_triggers', 'recursive_triggers') !== 0
      || (readOnly && pragmaValue(database, 'PRAGMA query_only', 'query_only') !== 1)
      || (!readOnly && process.platform === 'darwin'
        && pragmaValue(database, 'PRAGMA fullfsync', 'fullfsync') !== 1)
    ) fail('ZENON_FUNDING_INTAKE_STORE_SCHEMA_UNSUPPORTED');
    if (readOnly) {
      database.exec('BEGIN');
      const pageSize = pragmaValue(database, 'PRAGMA page_size', 'page_size');
      const pages = pragmaValue(database, 'PRAGMA page_count', 'page_count');
      if (pageSize !== 4096 || !Number.isInteger(pages) || pages < 1 || pages > OFFICIAL_CUSTODY_MAX_PAGES) {
        fail('ZENON_FUNDING_INTAKE_STORE_SCHEMA_UNSUPPORTED');
      }
    }
    if (officialCustody && creating) database.exec('PRAGMA page_size = 4096');
    const selectedApplicationId = officialCustody ? OFFICIAL_CUSTODY_APPLICATION_ID : APPLICATION_ID;
    if (creating) {
      database.exec(`PRAGMA application_id = ${selectedApplicationId}`);
      database.exec(`PRAGMA user_version = ${INITIAL_DATABASE_USER_VERSION}`);
      database.exec(TABLE_META);
      database.exec(TABLE_CHALLENGES);
      if (officialCustody) database.exec(TABLE_OFFICIAL);
      database.prepare('INSERT INTO intake_meta(singleton,ledger_domain) VALUES(1,?)').run(config.ledgerDomain);
    }
    const databaseUserVersion = database.prepare('PRAGMA user_version').get()?.user_version;
    if (
      database.prepare('PRAGMA application_id').get()?.application_id !== selectedApplicationId
      || ![
        INITIAL_DATABASE_USER_VERSION,
        RETAINED_PAYMENT_DATABASE_USER_VERSION,
      ].includes(databaseUserVersion)
      || database.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok'
      || database.prepare('SELECT ledger_domain FROM intake_meta WHERE singleton = 1').get()?.ledger_domain !== config.ledgerDomain
    ) fail('ZENON_FUNDING_INTAKE_STORE_SCHEMA_UNSUPPORTED');
    const definitions = database.prepare('SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE \'sqlite_%\' ORDER BY name').all();
    if (
      definitions.length !== (officialCustody ? 3 : 2)
      || definitions[0].type !== 'table'
      || definitions[0].name !== 'intake_challenges'
      || definitions[0].sql !== TABLE_CHALLENGES
      || definitions[1].type !== 'table'
      || definitions[1].name !== 'intake_meta'
      || definitions[1].sql !== TABLE_META
      || (officialCustody && (definitions[2].type !== 'table'
        || definitions[2].name !== 'intake_official_outcomes' || definitions[2].sql !== TABLE_OFFICIAL))
    ) fail('ZENON_FUNDING_INTAKE_STORE_SCHEMA_UNSUPPORTED');
    let hasRetainedPayment = false;
    const rows = database.prepare('SELECT * FROM intake_challenges ORDER BY selection_key').all();
    if (readOnly && rows.length > config.maxChallenges) fail('ZENON_FUNDING_INTAKE_STORE_CORRUPT');
    for (const row of rows) {
      parseRow(row, config.ledgerDomain);
      if (JSON.parse(row.envelope).schemaVersion
        === ZENON_FUNDING_INTAKE_ENVELOPE_SCHEMA_VERSION) {
        hasRetainedPayment = true;
      }
    }
    if (databaseUserVersion !== (hasRetainedPayment
      ? RETAINED_PAYMENT_DATABASE_USER_VERSION
      : INITIAL_DATABASE_USER_VERSION)) {
      fail('ZENON_FUNDING_INTAKE_STORE_SCHEMA_UNSUPPORTED');
    }
    if (officialCustody) {
      const officialRows = database.prepare('SELECT selection_key,record_json FROM intake_official_outcomes ORDER BY selection_key').all();
      if (officialRows.length > config.maxChallenges) fail('ZENON_FUNDING_INTAKE_STORE_CORRUPT');
      for (const row of officialRows) {
        const source = database.prepare('SELECT * FROM intake_challenges WHERE selection_key = ?').get(row.selection_key);
        if (!source) fail('ZENON_FUNDING_INTAKE_STORE_CORRUPT');
        validateOfficialRecord(row.record_json, parseRow(source, config.ledgerDomain));
      }
      // Establish the connection cap only AFTER identifying the selected
      // three-table profile. A refused legacy/foreign file is never rebound.
      if (!readOnly && (pragmaValue(database, 'PRAGMA page_size', 'page_size') !== 4096
          || pragmaValue(database, 'PRAGMA page_count', 'page_count') > OFFICIAL_CUSTODY_MAX_PAGES
          || pragmaValue(database, `PRAGMA max_page_count = ${OFFICIAL_CUSTODY_MAX_PAGES}`, 'max_page_count') !== OFFICIAL_CUSTODY_MAX_PAGES)) {
        fail('ZENON_FUNDING_INTAKE_STORE_SCHEMA_UNSUPPORTED');
      }
    }
    inspect(config, identity);
    return database;
  } catch (error) {
    if (readOnly && database !== undefined) {
      closeStoppedIntakeInspection(database, inspection);
      inspectStoppedFile(config, identity);
    } else if (database !== undefined) {
      closeWritableIntake(config, identity, database);
    }
    throw new ZenonFundingIntakeSqliteStoreError(
      knownCode(error) ?? 'ZENON_FUNDING_INTAKE_STORE_OPEN_FAILED',
    );
  }
}

function parseRow(row, ledgerDomain) {
  try {
    if (!row || typeof row.envelope !== 'string' || Buffer.byteLength(row.envelope, 'utf8') > MAX_RECORD_BYTES * 2) {
      fail('ZENON_FUNDING_INTAKE_STORE_CORRUPT');
    }
    const parsed = JSON.parse(row.envelope);
    exact(parsed, ['schemaVersion', 'issue', 'binding', 'checksum']);
    if (
      ![
        INITIAL_ENVELOPE_SCHEMA_VERSION,
        ZENON_FUNDING_INTAKE_ENVELOPE_SCHEMA_VERSION,
      ].includes(parsed.schemaVersion)
      || (parsed.schemaVersion === ZENON_FUNDING_INTAKE_ENVELOPE_SCHEMA_VERSION
        && parsed.binding === null)
      || canonicalJson(parsed) !== row.envelope
    ) {
      fail('ZENON_FUNDING_INTAKE_STORE_CORRUPT');
    }
    const issue = validateIssue(parsed.issue, ledgerDomain);
    const binding = parsed.binding === null
      ? null
      : validateBinding(parsed.binding, issue, parsed.schemaVersion);
    const expected = envelope(issue, binding);
    if (
      canonicalJson(expected) !== row.envelope
      || row.selection_key !== issue.selectionKey
      || row.funding_commitment !== issue.challenge.fundingCommitment
      || row.intent_digest !== paymentIntentDigest(issue.challenge.paymentRequired, issue.challenge.paymentRequired.accepts[0])
      || row.status !== (binding === null ? 'ISSUED' : 'BOUND')
      || row.transaction_hash !== (binding?.transactionHash ?? null)
      || row.authorization_key !== (binding?.authorizationKey ?? null)
      || row.payload_digest !== (binding?.payloadDigest ?? null)
      || row.observer_record_key !== (binding?.observerRecordKey ?? null)
      || row.observer_file_name !== (binding?.observerFileName ?? null)
    ) fail('ZENON_FUNDING_INTAKE_STORE_CORRUPT');
    return { issue, binding, status: row.status };
  } catch {
    fail('ZENON_FUNDING_INTAKE_STORE_CORRUPT');
  }
}

function validateOfficialRecord(raw, source) {
  try {
    const r = inspectOfficialFundingPostCustodyRecord(raw), b = source.binding;
    if (source.status !== 'BOUND' || b === null || !Object.hasOwn(b, 'publication')
        || r.resourceUrl !== source.issue.resourceUrl || r.issuedFrameJson !== canonicalJson(source.issue.frame)
        || r.serviceSelectionJson !== canonicalJson(source.issue.selection) || r.transactionHash !== b.transactionHash
        || r.boundJson !== canonicalJson({ status: 'BOUND', transactionHash: b.transactionHash,
          observerRecordKey: b.observerRecordKey, observerFileName: b.observerFileName })) fail('ZENON_FUNDING_INTAKE_STORE_CORRUPT');
    const decoded = JSON.parse(Buffer.from(r.originalHeader, 'base64').toString('utf8'));
    if (canonicalJson(decoded) !== canonicalJson(b.publication.paymentPayload)) fail('ZENON_FUNDING_INTAKE_STORE_CORRUPT');
    const expired = inspectOfficialFundingPostExpiredReceipt(raw, Object.freeze({
      transactionHash: b.transactionHash,
      fundingCommitment: source.issue.challenge.fundingCommitment,
      expiresAt: source.issue.challenge.activationIntent.expiresAt,
    }));
    if (expired !== null) requireIssuedExpiredFundingSettlement(expired, source.issue);
    return r;
  } catch { fail('ZENON_FUNDING_INTAKE_STORE_CORRUPT'); }
}

function readBoundOfficialRows(database, ledgerDomain) {
  const rows = database.prepare(`
    SELECT challenge.*, outcome.record_json AS official_record_json
    FROM intake_challenges AS challenge
    LEFT JOIN intake_official_outcomes AS outcome ON outcome.selection_key = challenge.selection_key
    WHERE challenge.status = 'BOUND'
    LIMIT 2
  `).all();
  if (rows.length === 0) fail('ZENON_FUNDING_INTAKE_STORE_MISSING');
  if (rows.length !== 1) fail('ZENON_FUNDING_INTAKE_STORE_CONFLICT');
  const source = rows[0];
  const row = parseRow(source, ledgerDomain);
  const outcome = source.official_record_json;
  if (outcome !== null) validateOfficialRecord(outcome, row);
  return Object.freeze({ rows: Object.freeze([row]), outcome });
}

export class ZenonFundingIntakeSqliteStore {
  #configuration;
  #database;
  #identity;
  #closed = false;
  #closeConfirmed = false;
  #quarantined = false;
  #testHooks;
  #officialCustody;

  constructor(config, database, identity, testHooks, officialCustody = false) {
    this.#configuration = config;
    this.#database = database;
    this.#identity = identity;
    this.#testHooks = testHooks;
    this.#officialCustody = officialCustody === true;
  }

  get ledgerDomain() {
    return this.#configuration.ledgerDomain;
  }

  #assertUsable() {
    if (this.#closed) fail('ZENON_FUNDING_INTAKE_STORE_CLOSED');
    if (this.#quarantined) fail('ZENON_FUNDING_INTAKE_STORE_QUARANTINED');
    try {
      inspectFile(this.#configuration, this.#identity);
      if (this.#database.isOpen !== true) fail('ZENON_FUNDING_INTAKE_STORE_QUARANTINED');
    } catch {
      this.#quarantined = true;
      fail('ZENON_FUNDING_INTAKE_STORE_QUARANTINED');
    }
  }

  #assertCommittedRead() {
    this.#assertUsable();
    if (this.#database.isTransaction !== false) fail('ZENON_FUNDING_INTAKE_STORE_REJECTED');
  }

  #readWhere(field, value) {
    this.#assertUsable();
    try {
      const row = this.#database.prepare(`SELECT * FROM intake_challenges WHERE ${field} = ?`).get(value);
      return row ? parseRow(row, this.#configuration.ledgerDomain) : null;
    } catch {
      this.#quarantined = true;
      fail('ZENON_FUNDING_INTAKE_STORE_CORRUPT');
    }
  }

  loadBySelectionKey(selectionKey) {
    if (!DIGEST.test(selectionKey)) fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
    return this.#readWhere('selection_key', selectionKey);
  }

  loadByFundingCommitment(fundingCommitment) {
    if (!DIGEST.test(fundingCommitment)) fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
    return this.#readWhere('funding_commitment', fundingCommitment);
  }

  loadBound() {
    this.#assertUsable();
    try {
      return this.#database.prepare('SELECT * FROM intake_challenges WHERE status = \'BOUND\' ORDER BY selection_key').all()
        .map(row => parseRow(row, this.#configuration.ledgerDomain));
    } catch {
      this.#quarantined = true;
      fail('ZENON_FUNDING_INTAKE_STORE_CORRUPT');
    }
  }

  /** Read one BOUND challenge with its official outcome in the same snapshot.
   * This entry is for the fixed single-original recovery profile. */
  readBoundOfficialSnapshot() {
    if (arguments.length !== 0) fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
    this.#assertCommittedRead();
    if (!this.#officialCustody) fail('ZENON_FUNDING_INTAKE_STORE_OFFICIAL_PROFILE_REQUIRED');
    try {
      const observed = readBoundOfficialRows(this.#database, this.#configuration.ledgerDomain);
      this.#assertCommittedRead();
      return observed;
    } catch (error) {
      throw new ZenonFundingIntakeSqliteStoreError(knownCode(error) ?? 'ZENON_FUNDING_INTAKE_STORE_REJECTED');
    }
  }

  /** New explicit three-table profile only. The returned capabilities borrow
   * this same connection and never authenticate, enter SDK or close it. */
  officialOutcomeCustody(selection) {
    this.#assertUsable();
    if (!this.#officialCustody) fail('ZENON_FUNDING_INTAKE_STORE_OFFICIAL_PROFILE_REQUIRED');
    const key = deriveZenonFundingIntakeSelectionKey({ ledgerDomain: this.#configuration.ledgerDomain, selection });
    const owner = this;
    return Object.freeze({
      read: Object.freeze(function read() {
        if (arguments.length !== 0) fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
        owner.#assertCommittedRead();
        try {
          // A single SELECT sees the challenge and outcome together without
          // reserving a writer or running the custody write hooks.
          const row = owner.#database.prepare(`
            SELECT challenge.*, outcome.selection_key AS official_selection_key, outcome.record_json AS official_record_json
            FROM intake_challenges AS challenge
            LEFT JOIN intake_official_outcomes AS outcome ON outcome.selection_key = challenge.selection_key
            WHERE challenge.selection_key = ?
          `).get(key);
          if (!row) fail('ZENON_FUNDING_INTAKE_STORE_MISSING');
          if (row.official_selection_key !== null) {
            validateOfficialRecord(row.official_record_json, parseRow(row, owner.#configuration.ledgerDomain));
          }
          owner.#assertCommittedRead();
          return row.official_record_json;
        } catch (error) {
          throw new ZenonFundingIntakeSqliteStoreError(knownCode(error) ?? 'ZENON_FUNDING_INTAKE_STORE_REJECTED');
        }
      }),
      compareAndSwap: Object.freeze(function compareAndSwap(expected, proposed) {
        if (arguments.length !== 2) fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
        requireOfficialFundingPostCustodyTransition(expected, proposed);
        return owner.#write(() => {
          const source = owner.#database.prepare('SELECT * FROM intake_challenges WHERE selection_key = ?').get(key);
          if (!source) fail('ZENON_FUNDING_INTAKE_STORE_MISSING');
          const row = owner.#database.prepare('SELECT record_json FROM intake_official_outcomes WHERE selection_key = ?').get(key);
          const current = row?.record_json ?? null;
          // Strict old-value comparison. A second writer proposing identical
          // bytes has NOT acquired the first SDK/observation claim.
          if (current !== expected) fail('ZENON_FUNDING_INTAKE_STORE_CONFLICT');
          validateOfficialRecord(proposed, parseRow(source, owner.#configuration.ledgerDomain));
          if (current === null) owner.#database.prepare('INSERT INTO intake_official_outcomes(selection_key,record_json) VALUES(?,?)').run(key, proposed);
          else {
            const changed = owner.#database.prepare('UPDATE intake_official_outcomes SET record_json = ? WHERE selection_key = ? AND record_json = ?').run(proposed, key, expected);
            if (changed.changes !== 1) fail('ZENON_FUNDING_INTAKE_STORE_OUTCOME_UNKNOWN');
          }
          return proposed;
        });
      }),
    });
  }

  #write(operation) {
    this.#assertUsable();
    let begun = false;
    let commitAttempted = false;
    try {
      this.#database.exec('BEGIN IMMEDIATE');
      begun = true;
      const result = operation();
      if (this.#testHooks?.beforeCommit) this.#testHooks.beforeCommit();
      commitAttempted = true;
      this.#database.exec('COMMIT');
      this.#identity = inspectFile(this.#configuration, this.#identity);
      if (this.#testHooks?.afterCommit) this.#testHooks.afterCommit();
      return result;
    } catch (error) {
      if (begun && !commitAttempted) {
        try { this.#database.exec('ROLLBACK'); } catch { this.#quarantined = true; }
      }
      if (commitAttempted || this.#quarantined) {
        this.#quarantined = true;
        fail('ZENON_FUNDING_INTAKE_STORE_OUTCOME_UNKNOWN');
      }
      throw new ZenonFundingIntakeSqliteStoreError(
        knownCode(error) ?? 'ZENON_FUNDING_INTAKE_STORE_REJECTED',
      );
    }
  }

  issue(rawIssue) {
    const issue = validateIssue(rawIssue, this.#configuration.ledgerDomain);
    const intentDigest = paymentIntentDigest(
      issue.challenge.paymentRequired,
      issue.challenge.paymentRequired.accepts[0],
    );
    return this.#write(() => {
      const existing = this.#database.prepare('SELECT * FROM intake_challenges WHERE selection_key = ?').get(issue.selectionKey);
      if (existing) return parseRow(existing, this.#configuration.ledgerDomain);
      const count = this.#database.prepare('SELECT COUNT(*) AS n FROM intake_challenges').get()?.n;
      if (count >= this.#configuration.maxChallenges) fail('ZENON_FUNDING_INTAKE_STORE_CAPACITY_EXCEEDED');
      const collision = this.#database.prepare('SELECT selection_key FROM intake_challenges WHERE funding_commitment = ? OR intent_digest = ?').get(issue.challenge.fundingCommitment, intentDigest);
      if (collision) fail('ZENON_FUNDING_INTAKE_STORE_CONFLICT');
      this.#database.prepare('INSERT INTO intake_challenges(selection_key,funding_commitment,intent_digest,status,transaction_hash,authorization_key,payload_digest,observer_record_key,observer_file_name,envelope) VALUES(?,?,?,\'ISSUED\',NULL,NULL,NULL,NULL,NULL,?)').run(
        issue.selectionKey,
        issue.challenge.fundingCommitment,
        intentDigest,
        canonicalJson(envelope(issue, null)),
      );
      return { issue, binding: null, status: 'ISSUED' };
    });
  }

  bind(selectionKey, rawBinding) {
    if (!DIGEST.test(selectionKey)) fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
    const prior = this.loadBySelectionKey(selectionKey);
    if (prior === null) fail('ZENON_FUNDING_INTAKE_STORE_MISSING');
    const binding = validateBinding(
      rawBinding,
      prior.issue,
      ZENON_FUNDING_INTAKE_ENVELOPE_SCHEMA_VERSION,
    );
    return this.#write(() => {
      const row = this.#database.prepare('SELECT * FROM intake_challenges WHERE selection_key = ?').get(selectionKey);
      if (!row) fail('ZENON_FUNDING_INTAKE_STORE_MISSING');
      const current = parseRow(row, this.#configuration.ledgerDomain);
      if (current.binding !== null) {
        const compatibleLegacy = !Object.hasOwn(current.binding, 'publication')
          && canonicalJson(current.binding) === canonicalJson(Object.fromEntries(
            BINDING_FIELDS.map(field => [field, binding[field]]),
          ));
        if (!compatibleLegacy && canonicalJson(current.binding) !== canonicalJson(binding)) {
          fail('ZENON_FUNDING_INTAKE_STORE_CONFLICT');
        }
        return current;
      }
      const collision = this.#database.prepare('SELECT selection_key FROM intake_challenges WHERE transaction_hash = ? OR authorization_key = ? OR observer_record_key = ? OR observer_file_name = ?').get(
        binding.transactionHash,
        binding.authorizationKey,
        binding.observerRecordKey,
        binding.observerFileName,
      );
      if (collision) fail('ZENON_FUNDING_INTAKE_STORE_CONFLICT');
      const updated = this.#database.prepare('UPDATE intake_challenges SET status = \'BOUND\',transaction_hash = ?,authorization_key = ?,payload_digest = ?,observer_record_key = ?,observer_file_name = ?,envelope = ? WHERE selection_key = ? AND status = \'ISSUED\'').run(
        binding.transactionHash,
        binding.authorizationKey,
        binding.payloadDigest,
        binding.observerRecordKey,
        binding.observerFileName,
        canonicalJson(envelope(current.issue, binding)),
        selectionKey,
      );
      if (updated.changes !== 1) fail('ZENON_FUNDING_INTAKE_STORE_OUTCOME_UNKNOWN');
      const databaseUserVersion = pragmaValue(
        this.#database,
        'PRAGMA user_version',
        'user_version',
      );
      if (databaseUserVersion === INITIAL_DATABASE_USER_VERSION) {
        this.#database.exec(
          `PRAGMA user_version = ${RETAINED_PAYMENT_DATABASE_USER_VERSION}`,
        );
      } else if (databaseUserVersion !== RETAINED_PAYMENT_DATABASE_USER_VERSION) {
        fail('ZENON_FUNDING_INTAKE_STORE_SCHEMA_UNSUPPORTED');
      }
      if (pragmaValue(this.#database, 'PRAGMA user_version', 'user_version')
        !== RETAINED_PAYMENT_DATABASE_USER_VERSION) {
        fail('ZENON_FUNDING_INTAKE_STORE_SCHEMA_UNSUPPORTED');
      }
      return { issue: current.issue, binding, status: 'BOUND' };
    });
  }

  close() {
    if (this.#closed) {
      if (!this.#closeConfirmed) fail('ZENON_FUNDING_INTAKE_STORE_CLOSE_FAILED');
      return;
    }
    this.#closed = true;
    closeWritableIntake(this.#configuration, this.#identity, this.#database);
    this.#closeConfirmed = true;
  }
}

function open(options, creating, officialCustody = false, allocate = null) {
  if (options === null || typeof options !== 'object' || utilTypes.isProxy(options)) {
    fail('ZENON_FUNDING_INTAKE_STORE_INVALID_CONFIGURATION');
  }
  const permitted = ['databasePath', 'allowedRoot', 'ledgerDomain', 'maxChallenges', 'testHooks'];
  const keys = Reflect.ownKeys(options);
  if (keys.some(key => !permitted.includes(key)) || keys.length < 4 || keys.length > 5) {
    fail('ZENON_FUNDING_INTAKE_STORE_INVALID_CONFIGURATION');
  }
  const configurationInput = {};
  for (const key of permitted.slice(0, 4)) {
    const descriptor = Object.getOwnPropertyDescriptor(options, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      fail('ZENON_FUNDING_INTAKE_STORE_INVALID_CONFIGURATION');
    }
    configurationInput[key] = descriptor.value;
  }
  const hookDescriptor = Object.getOwnPropertyDescriptor(options, 'testHooks');
  if (hookDescriptor && (allocate !== null || !hookDescriptor.enumerable || !Object.hasOwn(hookDescriptor, 'value'))) {
    fail('ZENON_FUNDING_INTAKE_STORE_INVALID_CONFIGURATION');
  }
  const testHooks = hookDescriptor?.value;
  if (testHooks !== undefined && (
    testHooks === null
    || typeof testHooks !== 'object'
    || Reflect.ownKeys(testHooks).some(
      key => key !== 'beforeCommit' && key !== 'afterCommit',
    )
    || (testHooks.beforeCommit !== undefined && typeof testHooks.beforeCommit !== 'function')
    || (testHooks.afterCommit !== undefined && typeof testHooks.afterCommit !== 'function')
  )) fail('ZENON_FUNDING_INTAKE_STORE_INVALID_CONFIGURATION');
  const config = configuration(configurationInput);
  requireNoIntakeFileHold(config);
  let allocation = null;
  if (allocate !== null) {
    const prefix = basename(config.databasePath) + '-';
    try {
      if (readdirSync(config.allowedRoot).some(name => name.startsWith(prefix))) {
        fail('ZENON_FUNDING_INTAKE_STORE_UNEXPECTED_SIDECAR');
      }
      allocation = allocateFreshSqliteFile(config, allocate, {
        constants: fsConstants, lstatSync, realpathSync, openSync, fstatSync, fsyncSync, closeSync,
      });
      inspectStoppedFile(config, allocation.identity);
    } catch (error) {
      fail(knownCode(error) ?? 'ZENON_FUNDING_INTAKE_STORE_UNSAFE_FILE');
    }
  }
  const identity = allocation !== null ? allocation.identity : creating ? createFile(config) : inspectFile(config);
  requireNoIntakeFileHold(config, identity);
  const database = openDatabase(config, identity, { creating, officialCustody, allocation });
  if (creating) {
    try { syncParentDirectory(config.allowedRoot); } catch (error) {
      closeWritableIntake(config, identity, database);
      throw error;
    }
  }
  return new ZenonFundingIntakeSqliteStore(config, database, identity, testHooks, officialCustody);
}

export function createZenonFundingIntakeSqliteStore(options) {
  return open(options, true);
}

export function openZenonFundingIntakeSqliteStore(options) {
  return open(options, false);
}

/** New files only; no legacy adoption, migration or profile fallback. */
export function createZenonFundingIntakeOfficialCustodySqliteStore(options) {
  return open(options, true, true);
}
export function createZenonFundingIntakeOfficialCustodySqliteStoreWithAllocator(options, allocate) {
  if (arguments.length !== 2 || typeof allocate !== 'function') fail('ZENON_FUNDING_INTAKE_STORE_INVALID_CONFIGURATION');
  return open(options, true, true, allocate);
}
export function openZenonFundingIntakeOfficialCustodySqliteStore(options) {
  return open(options, false, true);
}

/** Read one existing, stopped official intake in a single read transaction.
 * The caller receives the snapshot only after the connection has closed. */
export function readExistingZenonFundingIntakeOfficialSnapshot(options) {
  if (arguments.length !== 1) fail('ZENON_FUNDING_INTAKE_STORE_INVALID_INPUT');
  const config = configuration(options);
  requireNoIntakeFileHold(config);
  const identity = inspectStoppedFile(config);
  requireNoIntakeFileHold(config, identity);
  const inspection = { databasePath: config.databasePath, identity, heldDatabase: null };
  INTAKE_FILE_HOLDS.add(inspection);
  try {
    const database = openDatabase(config, identity, { creating: false, officialCustody: true, inspection });
    let observed;
    let refusal;
    try {
      observed = readBoundOfficialRows(database, config.ledgerDomain);
      database.exec('COMMIT');
    } catch (error) {
      refusal = new ZenonFundingIntakeSqliteStoreError(knownCode(error) ?? 'ZENON_FUNDING_INTAKE_STORE_REJECTED');
    } finally {
      closeStoppedIntakeInspection(database, inspection);
    }
    inspectStoppedFile(config, identity);
    if (refusal !== undefined) throw refusal;
    return observed;
  } finally {
    if (inspection.heldDatabase === null) INTAKE_FILE_HOLDS.delete(inspection);
  }
}
