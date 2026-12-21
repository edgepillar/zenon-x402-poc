import { createHash } from 'node:crypto';
import { validateApiCreditStoreOwnerAdmission, requireApiCreditStoreOwnerStage } from './api-credit-wire-owner-guard.js';
import {
  closeSync,
  constants as fsConstants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readSync,
  readdirSync,
  realpathSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { types as utilTypes } from 'node:util';
import { readOwnedSqliteOpenState } from './sqlite-database-open-state.js';
import {
  captureOriginalPaymentCheckpoint,
  encodeOriginalPaymentCheckpoint,
  restoreOriginalPaymentCheckpoint,
} from './service-credit-pilot-original-payment-checkpoint.js';
import {
  snapshotOriginalServiceRequestCustodyPolicy,
  createOriginalServiceRequestCustodyParser,
  snapshotOriginalServiceRequestCustodyKey,
  captureOriginalServiceRequestCustody,
  parseOriginalServiceRequestCustody,
  serializeOriginalServiceRequestCustody,
  captureOriginalServiceDispatchIntent,
  parseOriginalServiceDispatchIntent,
  serializeOriginalServiceDispatchIntent,
} from './service-credit-original-request-custody-contract.js';

import {
  decodeB64Json,
  encodeB64Json,
  EXPERIMENTAL_LIVE_NETWORK,
  MAX_X402_HEADER_ENCODED_BYTES,
  sameRequirements,
  sameResource,
  validateActiveUpfrontRequirement,
  validatePaymentPayloadEnvelope,
  validatePaymentRequired,
} from './x402-wire.js';

export const ZENON_FUNDING_PAYER_RECOVERY_SQLITE_SCHEMA_VERSION = 1;
export const ZENON_FUNDING_PAYER_RECOVERY_CUSTODY_SQLITE_SCHEMA_VERSION = 2;
export const ZENON_FUNDING_PAYER_RECOVERY_DISPATCH_INTENT_SQLITE_SCHEMA_VERSION = 3;
export const ZENON_FUNDING_PAYER_RECOVERY_CUSTODY_QUARANTINE_SQLITE_SCHEMA_VERSION = 4;
export const ZENON_FUNDING_PAYER_RECOVERY_RESPONSE_OBSERVATION_SQLITE_SCHEMA_VERSION = 5;
export const ZENON_FUNDING_PAYER_RECOVERY_ORIGINAL_PAYMENT_SQLITE_SCHEMA_VERSION = 6;
export const ZENON_FUNDING_PAYER_RECOVERY_STATUS = Object.freeze({
  PREPARED: 'PREPARED',
  ATTEMPT_FENCED: 'ATTEMPT_FENCED',
  OUTCOME_UNKNOWN: 'OUTCOME_UNKNOWN',
  BOUND: 'BOUND',
  PAYMENT_REJECTED: 'PAYMENT_REJECTED',
  PAYMENT_CONFLICT: 'PAYMENT_CONFLICT',
});

const APPLICATION_ID = 0x5a505252;
const DATABASE_USER_VERSION = 1;
const ENVELOPE_SCHEMA_VERSION = 1;
const MAX_RESOURCE_URL_BYTES = 4096;
const MAX_RECORD_BYTES = 48 * 1024;
const MAX_NODES = 4096;
const MAX_DEPTH = 32;
const REQUEST_TARGET = /^\/[A-Za-z0-9\-._~!$&'()*+,;=:@]+(?:\/[A-Za-z0-9\-._~!$&'()*+,;=:@]+)*$/;
const DOT_SEGMENT = /(?:^|\/)\.{1,2}(?:\/|$)/;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const TERMINAL_STATUSES = Object.freeze([
  ZENON_FUNDING_PAYER_RECOVERY_STATUS.BOUND,
  ZENON_FUNDING_PAYER_RECOVERY_STATUS.PAYMENT_REJECTED,
  ZENON_FUNDING_PAYER_RECOVERY_STATUS.PAYMENT_CONFLICT,
]);
// Reserve the path during acquisition, then keep the opening stat as the
// ownership token. A rename must not admit another handle to the same file.
const OPEN_DATABASE_FILES = new Map();
// At most one hidden guarded acquisition is retained. A stale budget-owner
// observation after native entry never launches competing rollback/close.
// Only a separate reviewed recovery may resolve this held physical owner.
const API_CREDIT_HELD_DATABASES = new Map();
function apiCreditStoreStage(admission, stage, config, database) {
  if (admission === null) return;
  try { requireApiCreditStoreOwnerStage(admission, stage); }
  catch {
    if (database !== undefined && database !== null) {
      API_CREDIT_HELD_DATABASES.set(config.databasePath, database);
      fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_API_CREDIT_OWNER_HELD');
    }
    fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_API_CREDIT_OWNER_REFUSED');
  }
}
const TABLE_META = 'CREATE TABLE payer_recovery_meta(singleton INTEGER PRIMARY KEY CHECK(singleton = 1), resource_url TEXT NOT NULL, owner_epoch INTEGER NOT NULL CHECK(owner_epoch >= 0)) STRICT';
const TABLE_STATE = 'CREATE TABLE payer_recovery_state(singleton INTEGER PRIMARY KEY CHECK(singleton = 1), revision INTEGER NOT NULL CHECK(revision >= 1), status TEXT NOT NULL CHECK(status IN (\'PREPARED\',\'ATTEMPT_FENCED\',\'OUTCOME_UNKNOWN\',\'BOUND\',\'PAYMENT_REJECTED\',\'PAYMENT_CONFLICT\')), ambiguity_latched INTEGER NOT NULL CHECK(ambiguity_latched IN (0,1)), challenge_digest TEXT NOT NULL, payment_digest TEXT NOT NULL, envelope TEXT NOT NULL) STRICT';
const STORE_CLOSE_FAILED = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CLOSE_FAILED';
const CUSTODY_DATABASE_USER_VERSION = 2;
const CUSTODY_POLICY = snapshotOriginalServiceRequestCustodyPolicy;
const CUSTODY_KEY = snapshotOriginalServiceRequestCustodyKey;
const CUSTODY_CAPTURE = captureOriginalServiceRequestCustody;
const CUSTODY_PARSE = parseOriginalServiceRequestCustody;
const CUSTODY_SERIALIZE = serializeOriginalServiceRequestCustody;
const TABLE_CUSTODY_POLICY = 'CREATE TABLE original_request_custody_policy(singleton INTEGER PRIMARY KEY CHECK(singleton = 1), policy_version INTEGER NOT NULL CHECK(policy_version = 1), max_requests INTEGER NOT NULL CHECK(max_requests >= 1 AND max_requests <= 1024), service_resource_url TEXT NOT NULL) STRICT';
const TABLE_ORIGINAL_REQUESTS = 'CREATE TABLE original_service_requests(grant_id TEXT NOT NULL, request_id TEXT NOT NULL, funding_singleton INTEGER NOT NULL CHECK(funding_singleton = 1) REFERENCES payer_recovery_state(singleton), payment_hash TEXT NOT NULL, network TEXT NOT NULL, service_resource_url TEXT NOT NULL, envelope TEXT NOT NULL, PRIMARY KEY(grant_id,request_id)) STRICT';

function custodyEnabled(config) {
  return Object.hasOwn(config, 'custodyPolicy');
}

const TABLE_DISPATCH_INTENTS = 'CREATE TABLE original_dispatch_intents(grant_id TEXT NOT NULL, request_id TEXT NOT NULL, envelope TEXT NOT NULL, PRIMARY KEY(grant_id,request_id), FOREIGN KEY(grant_id,request_id) REFERENCES original_service_requests(grant_id,request_id)) STRICT';
const TABLE_CUSTODY_QUARANTINES = 'CREATE TABLE original_custody_quarantines(grant_id TEXT NOT NULL PRIMARY KEY, funding_singleton INTEGER NOT NULL CHECK(funding_singleton = 1) REFERENCES payer_recovery_state(singleton), envelope TEXT NOT NULL) STRICT';
const TABLE_RESPONSE_OBSERVATIONS = 'CREATE TABLE original_response_observations(grant_id TEXT NOT NULL, request_id TEXT NOT NULL, envelope TEXT NOT NULL, PRIMARY KEY(grant_id,request_id), FOREIGN KEY(grant_id,request_id) REFERENCES original_dispatch_intents(grant_id,request_id)) STRICT';
const TABLE_ORIGINAL_PAYMENT_CHECKPOINT = 'CREATE TABLE original_payment_checkpoint(singleton INTEGER PRIMARY KEY CHECK(singleton = 1) REFERENCES payer_recovery_state(singleton), envelope TEXT NOT NULL) STRICT';
const RESTORE_PAYMENT_CHECKPOINT = restoreOriginalPaymentCheckpoint;
const INTENT_CAPTURE = captureOriginalServiceDispatchIntent;
const INTENT_PARSE = parseOriginalServiceDispatchIntent;
const INTENT_SERIALIZE = serializeOriginalServiceDispatchIntent;
function dispatchIntentEnabled(config) {
  return config.dispatchIntentVersion === 3;
}
function custodyQuarantineEnabled(config) {
  return config.custodyQuarantineVersion === 4;
}
function databaseVersion(config) {
  if (originalPaymentCheckpointEnabled(config)) return 6;
  if (responseObservationEnabled(config)) return 5;
  if (custodyQuarantineEnabled(config)) return 4;
  if (dispatchIntentEnabled(config)) return 3;
  return custodyEnabled(config) ? CUSTODY_DATABASE_USER_VERSION : DATABASE_USER_VERSION;
}

function originalPaymentCheckpointEnabled(config) {
  return config.originalPaymentCheckpointVersion === 6;
}

const CHECKPOINT_PIN_FIELDS = Object.freeze({
  binding: Object.freeze(['requestId', 'paymentHash', 'origin', 'contextId']),
  digests: Object.freeze(['requestBody', 'paymentPayload', 'paymentRequirements', 'context']),
});

function originalPaymentCheckpointPins(value, code) {
  const pins = exactDataObject(snapshotJson(value, code), ['binding', 'digests'], code);
  exactDataObject(pins.binding, CHECKPOINT_PIN_FIELDS.binding, code);
  exactDataObject(pins.digests, CHECKPOINT_PIN_FIELDS.digests, code);
  return pins;
}

function matchCheckpointPins(checkpoint, pins) {
  for (const group of ['binding', 'digests']) {
    for (const key of CHECKPOINT_PIN_FIELDS[group]) {
      if (checkpoint[group][key] !== pins[group][key]) {
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_ORIGINAL_PAYMENT_CHECKPOINT_MISMATCH');
      }
    }
  }
}

// The V6 profile gives the existing opaque checkpoint an explicit funding
// binding: payload and requirements are the EXACT decoded-header bytes (their
// canonical base64 is the stored PAYMENT-SIGNATURE/PAYMENT-REQUIRED header).
// Body/context and their IDs are caller-declared originals, never reconstructed
// from funding/grant metadata. Self-checks are not independent authentication.
function checkedOriginalPaymentCheckpoint(checkpoint, current, code) {
  if (current === null
      || checkpoint.binding.paymentHash !== current.paymentPayload.payload.transaction.hash
      || checkpoint.binding.origin !== new URL(current.resourceUrl).origin
      || checkpoint.originalBytes.paymentPayload !== current.paymentHeader
      || checkpoint.originalBytes.paymentRequirements !== current.challengeHeader) fail(code);
  return checkpoint;
}

function originalPaymentCheckpointFromRow(row, current) {
  const code = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT';
  try {
    if (row?.singleton !== 1 || typeof row.envelope !== 'string'
        || byteLength(row.envelope) > 32768) fail(code);
    // Recompute all four digests from this transaction's original bytes.
    // The exact encoding also checks version, authorization, fields and order.
    const { binding, originalBytes } = JSON.parse(row.envelope);
    const { checkpoint } = captureOriginalPaymentCheckpoint({ binding, originalBytes });
    if (encodeOriginalPaymentCheckpoint(checkpoint) !== row.envelope) fail(code);
    return checkedOriginalPaymentCheckpoint(checkpoint, current, code);
  } catch { fail(code); }
}

function validateOriginalPaymentCheckpoint(database, current) {
  const rows = database.prepare('SELECT singleton,envelope FROM original_payment_checkpoint LIMIT 2').all();
  if (rows.length !== (current === null ? 0 : 1)) {
    fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
  }
  if (rows.length === 0) return null;
  return {
    checkpoint: originalPaymentCheckpointFromRow(rows[0], current),
    serializedCheckpoint: rows[0].envelope,
  };
}

// The validated checkpoint binds both funding headers, the original body
// and its context. Retain only a comparison value for this open V6 handle.
// The caller's independent pins are still required for checkpoint reads.
function v6OwnerWitness(ownerEpoch, current, serializedCheckpoint) {
  if (current === null) return `empty:${ownerEpoch}`;
  const { revision, status, ambiguityLatched } = current;
  return digest('zenon-x402:v6-payer-owner-v1',
    `${ownerEpoch}\0${revision}\0${status}\0${Number(ambiguityLatched)}\0${serializedCheckpoint}`);
}

// A failed close leaves descriptor ownership uncertain. The numeric handle
// may already have been reused, so never attempt to close it a second time.
function closePayerDescriptor(descriptor) {
  try {
    if (closeSync(descriptor) === undefined) return;
  } catch {}
  fail(STORE_CLOSE_FAILED);
}

// Read the fixed SQLite header without opening a writable SQLite connection.
// This does not migrate, recover or rewrite a wrong-version existing file.
function assertVersionHeader(config, identity) {
  let descriptor;
  try {
    const noFollow = fsConstants.O_NOFOLLOW ?? 0;
    if (noFollow === 0) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_UNSAFE_FILE');
    descriptor = openSync(
      config.databasePath,
      fsConstants.O_RDONLY | noFollow | (fsConstants.O_CLOEXEC ?? 0),
    );
    const stat = fstatSync(descriptor, { bigint: true });
    if (!safeFile(stat) || !sameFile(stat, identity)) {
      fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_UNSAFE_FILE');
    }
    const header = Buffer.alloc(100);
    if (readSync(descriptor, header, 0, 100, 0) !== 100
        || header.subarray(0, 16).toString('ascii') !== 'SQLite format 3\0'
        || header.readUInt32BE(60) !== databaseVersion(config)
        || header.readUInt32BE(68) !== APPLICATION_ID) {
      fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_SCHEMA_UNSUPPORTED');
    }
    inspectFile(config, identity);
  } catch (error) {
    throw failure(
      knownCode(error) ?? 'ZENON_FUNDING_PAYER_RECOVERY_STORE_SCHEMA_UNSUPPORTED',
    );
  } finally {
    if (descriptor !== undefined) closePayerDescriptor(descriptor);
  }
}

function custodyBinding(current) {
  return {
    fundingResourceUrl: current.resourceUrl,
    paymentHash: current.paymentPayload.payload.transaction.hash,
    network: current.requirement.network,
  };
}

function fundingHeaderDigests(pair) {
  return Object.freeze({
    challengeDigest: digest('zenon-x402:payer-recovery-challenge-v1', pair.challengeHeader),
    paymentDigest: digest('zenon-x402:payer-recovery-payment-v1', pair.paymentHeader),
  });
}

function custodyParserForScan(database, config) {
  const code = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_SCHEMA_UNSUPPORTED';
  try {
    const rows = database.prepare(
      'SELECT singleton,policy_version,max_requests,service_resource_url FROM original_request_custody_policy'
        + (dispatchIntentEnabled(config) ? ' LIMIT 2' : ''),
    ).all();
    if (rows.length !== 1 || rows[0].singleton !== 1) fail(code);
    const parser = createOriginalServiceRequestCustodyParser({
      policyVersion: rows[0].policy_version,
      maxRequests: rows[0].max_requests,
      serviceResourceUrl: rows[0].service_resource_url,
    }, config.resourceUrl);
    const actual = parser.policy;
    if (actual.policyVersion !== config.custodyPolicy.policyVersion
        || actual.maxRequests !== config.custodyPolicy.maxRequests
        || actual.serviceResourceUrl !== config.custodyPolicy.serviceResourceUrl) fail(code);
    return parser;
  } catch {
    fail(code);
  }
}

function custodyRecordFromRow(row, current, config, parse = CUSTODY_PARSE) {
  const code = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT';
  try {
    if (current === null || row === null || typeof row !== 'object') fail(code);
    // Parsing already reconstructs the request and checks its checksum
    // and exact canonical bytes. Compare every binding field to this row.
    const stored = parse(row.envelope);
    const funding = custodyBinding(current);
    if (row.funding_singleton !== 1
        || row.grant_id !== stored.grantId || row.request_id !== stored.requestId
        || row.payment_hash !== stored.paymentHash || row.network !== stored.network
        || row.service_resource_url !== stored.serviceResourceUrl
        || stored.serviceResourceUrl !== config.custodyPolicy.serviceResourceUrl
        || stored.fundingResourceUrl !== funding.fundingResourceUrl
        || stored.paymentHash !== funding.paymentHash || stored.network !== funding.network) fail(code);
    return stored;
  } catch {
    fail(code);
  }
}

// Both identifiers have passed CUSTODY_KEY or the custody record contract.
// Neither can contain NUL. A request ID by itself can belong to several grants.
function custodyLinkKey({ grantId, requestId }) {
  return grantId + '\0' + requestId;
}

function custodySelection(key) {
  return { key, original: null, intent: null, response: null, quarantine: null, current: null, count: null };
}

function requireCustodyKeyOrder(prior, key) {
  if (prior && (prior.grantId > key.grantId
      || (prior.grantId === key.grantId && prior.requestId >= key.requestId))) {
    fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
  }
}

function appendCustodyKey(keys, original) {
  const key = CUSTODY_KEY({ grantId: original.grantId, requestId: original.requestId });
  requireCustodyKeyOrder(keys.at(-1), key);
  keys.push(key);
}

// Compare every column, including the keys and funding fields outside
// the envelopes. Lengths count UTF-16 code units so field boundaries
// and distinct JS strings survive encoding. Both digests are local to
// the handle. Frame one bounded row per update, never the whole table.
function hashCustodyRow(hash, tag, row) {
  const code = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT';
  function field(value) {
    if (typeof value !== 'string' || value.length > MAX_RECORD_BYTES) fail(code);
    return value.length + ':' + value;
  }
  if ((tag === 'O' || tag === 'Q') && row.funding_singleton !== 1) fail(code);
  let frame = tag + field(row.grant_id);
  if (tag !== 'Q') frame += field(row.request_id);
  if (tag === 'O') {
    frame += field(row.payment_hash) + field(row.network) + field(row.service_resource_url);
  }
  hash.update(frame + field(row.envelope), 'utf16le');
}

function newWriterHistory() {
  return { checksums: new Set(), completed: new Map() };
}

// A canonical original ends with its sha256 checksum followed by '"}'.
// This bounded slice is only a lookup hint. A miss takes the normal parser
// path. Only validated checksums become keys in the committed index.
function completedCandidate(previous, envelope) {
  if (!previous?.size) return undefined;
  const trailer = '"}'.length;
  const width = 'sha256:'.length + 64;
  return previous.get(envelope.slice(-width - trailer, -trailer));
}

// Re-read all three rows and match their combined fingerprint before
// counting any of them as present. Every candidate must reach that check.
// Raw keys and incremental hashes live only for this transaction.
function writerCustodyScan(previous, next, selection, visitRequest, remember) {
  const code = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT';
  // Only original rows create entries. Both lookups below require exact
  // matches to the validated strings, without joining or coercing row keys.
  const grants = new Map();
  let unmatched = 0;
  function include(tag, row) {
    if (tag === 'Q') return true;
    if (tag === 'O') {
      let key;
      try { key = CUSTODY_KEY({ grantId: row.grant_id, requestId: row.request_id }); }
      catch { fail(code); }
      let pairs = grants.get(key.grantId);
      if (!pairs) {
        pairs = new Map();
        grants.set(key.grantId, pairs);
      }
      if (pairs.has(key.requestId)) fail(code);
      const hash = createHash('sha256').update('zenon-x402:v6-writer-result-v2\0');
      hashCustodyRow(hash, tag, row);
      const selected = selection !== null && selection.key.grantId === key.grantId
        && selection.key.requestId === key.requestId;
      // Always rebuild records that can escape the transaction. Completed
      // siblings still count against capacity but cannot be pending.
      const prior = selected ? undefined : completedCandidate(previous, row.envelope);
      pairs.set(key.requestId, { hash, prior, stage: 'O', checksums: prior ? null : {} });
      if (prior) {
        unmatched++;
        visitRequest(key);
      }
      return !prior;
    }
    const pairs = grants.get(row?.grant_id);
    const requestId = row?.request_id;
    const pair = pairs?.get(requestId);
    if (!pair || pair.stage !== (tag === 'I' ? 'O' : 'I')) fail(code);
    hashCustodyRow(pair.hash, tag, row);
    pair.stage = tag;
    if (!pair.prior) return true;
    if (tag === 'R') {
      if (pair.hash.digest('hex') !== pair.prior.fingerprint) fail(code);
      for (const kind of ['O', 'I', 'R']) remember(kind, pair.prior[kind]);
      next.set(pair.prior.O, pair.prior);
      unmatched--;
      pairs.delete(requestId);
    }
    return false;
  }
  function validated(tag, record) {
    if (tag === 'Q') return;
    const pairs = grants.get(record.grantId);
    const pair = pairs?.get(record.requestId);
    if (!pair || pair.stage !== tag || pair.prior) fail(code);
    pair.checksums[tag] = record.checksum;
    if (tag === 'R') {
      next.set(pair.checksums.O, { ...pair.checksums, fingerprint: pair.hash.digest('hex') });
      pairs.delete(record.requestId);
    }
  }
  function finish() {
    // An extra unfinished original could repeat a valid sibling's checksum
    // while leaving every committed row present.
    if (unmatched !== 0) fail(code);
  }
  return { include, validated, finish };
}

function validateCustodyRows(database, config, current, {
  captureServiceHistory = false, requestKeys = null, checkRequestOrder = false, selection = null, unobserved = null,
  compareCustody = false, writerHistory = null, previousCompleted = null, inspection = null,
} = {}, headerDigests = null) {
  const { policy, parse } = custodyParserForScan(database, config);
  if (inspection !== null || writerHistory !== null) {
    if (!originalPaymentCheckpointEnabled(config) || database.isTransaction !== true || captureServiceHistory
        || (inspection !== null && (compareCustody || writerHistory !== null))
        || (compareCustody && previousCompleted !== null)) {
      fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
    }
  }
  // A submission needs the validated count and strict order across
  // reused and rebuilt originals. Only a list operation needs key copies.
  let previous = null;
  function visitRequest(original) {
    if (requestKeys !== null) appendCustodyKey(requestKeys, original);
    else if (checkRequestOrder) {
      requireCustodyKeyOrder(previous, original);
      previous = original;
    }
  }
  const writer = writerHistory === null ? null
    : writerCustodyScan(previousCompleted, writerHistory.completed, selection, visitRequest, remember);
  const stoppedHash = inspection === null ? null
    : createHash('sha256').update('zenon-x402:v6-stopped-custody-rows-v2\0');
  // Lists need all links. Single reads need only the selected pair and its
  // grant quarantine. The caller checks the complete digest and owner witness
  // before releasing any result, including an empty selection or a miss.
  const selectOnly = inspection === 'READ' && !checkRequestOrder && requestKeys === null && unobserved === null;
  function include(tag, row) {
    if (writer !== null) return writer.include(tag, row);
    if (stoppedHash === null) return true;
    hashCustodyRow(stoppedHash, tag, row);
    if (!selectOnly) return true;
    return selection !== null && row.grant_id === selection.key.grantId
      && (tag === 'Q' || row.request_id === selection.key.requestId);
  }
  // Taking ownership changes only the epoch. Compare the ordered, validated
  // checksums on either side of a writer's epoch advance.
  const custodyHash = compareCustody ? createHash('sha256').update('zenon-x402:v6-payer-custody-v1\0') : null;
  // A live writer allows additions in any key order. Keep one tagged
  // checksum per validated row, never a request or response body.
  function remember(tag, checksum) {
    if (custodyHash === null && writerHistory === null) return;
    const entry = tag + checksum;
    custodyHash?.update(entry);
    if (writerHistory !== null) {
      if (writerHistory.checksums.has(entry)) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
      writerHistory.checksums.add(entry);
    }
  }
  const count = database.prepare(
    'SELECT COUNT(*) AS count FROM original_service_requests',
  ).get()?.count;
  if (!Number.isSafeInteger(count) || count < 0 || count > policy.maxRequests
      || (current === null && count !== 0)) {
    fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
  }
  const rows = database.prepare(
    'SELECT * FROM original_service_requests ORDER BY grant_id,request_id LIMIT ?',
  ).all(policy.maxRequests + 1);
  if (rows.length !== count) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
  // Only a transaction gives all three scans a common snapshot. Keep the
  // bounded links local to this validation, including for a writable owner.
  // Live reads outside a transaction still fetch each dependency afresh.
  const links = dispatchIntentEnabled(config) && database.isTransaction === true ? new Map() : null;
  function validated(tag, record) {
    remember(tag, record.checksum);
    writer?.validated(tag, record);
  }
  const scan = { links, headerDigests, validated, selection, captureServiceHistory, include };
  for (const row of rows) {
    if (!include('O', row)) continue;
    const original = custodyRecordFromRow(row, current, config, parse);
    if (selection?.history && original.grantId === selection.key.grantId) {
      if (selection.history.size >= 100) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT');
      selection.history.set(original.requestId, {
        requestId: original.requestId,
        requestDigest: createHash('sha256').update(original.originalRequestJson).digest('hex'),
        resultCode: null,
      });
    }
    validated('O', original);
    visitRequest(original);
    if (links !== null) {
      const key = custodyLinkKey(original);
      if (links.has(key)) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
      links.set(key, { original, intent: null });
    }
  }
  if (dispatchIntentEnabled(config)) validateDispatchIntentRows(database, config, current, policy, scan);
  // Keep only the requested pair before the response scan consumes its link.
  // No selected record is released until the rest of the database validates.
  if (selection !== null) {
    if (links === null || captureServiceHistory) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
    if (selection.key.requestId !== undefined) {
      const link = links.get(custodyLinkKey(selection.key));
      if (link) {
        selection.original = link.original;
        selection.intent = link.intent;
      }
    }
  }
  const quarantineCount = custodyQuarantineEnabled(config)
    ? validateCustodyQuarantines(database, config, current, policy, scan) : 0;
  const responses = responseObservationEnabled(config)
    ? validateResponseObservations(database, config, current, policy, scan) : null;
  writer?.finish();
  if (unobserved !== null) {
    if (links === null) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
    // Linked responses removed their pairs. The remaining entries retain
    // the original scan order and may include requests with no intent yet.
    for (const { original, intent } of links.values()) {
      if (intent !== null && original.grantId === unobserved.grantId) appendCustodyKey(unobserved.keys, original);
    }
  }
  return { count, quarantineCount, responses, custodyDigest: (stoppedHash ?? custodyHash)?.digest('hex') };
}


function responseObservationEnabled(config) {
  return config.responseObservationVersion === 5;
}

function responseObservationText(value, code) {
  try {
    if (typeof value !== 'string' || byteLength(value) < 1 || byteLength(value) > 512) fail(code);
    const parsed = exactDataObject(JSON.parse(value), ['ok', 'resultCode'], code);
    if (parsed.ok !== true) fail(code);
    CUSTODY_KEY({ grantId: 'result', requestId: parsed.resultCode });
    if (JSON.stringify({ ok: true, resultCode: parsed.resultCode }) !== value) fail(code);
    return parsed.resultCode;
  } catch { fail(code); }
}

function responseObservationRecord(key, current, config, original, intent, responseJson) {
  const core = {
    responseObservationVersion: 1,
    scope: 'LOCAL_DECLARED_HTTP_SUCCESS_RESPONSE',
    grantId: key.grantId,
    requestId: key.requestId,
    ...custodyBinding(current),
    fundingRevision: current.revision,
    // dispatchIntentForRow rebuilt this intent from the current funding row.
    challengeDigest: intent.challengeDigest,
    paymentDigest: intent.paymentDigest,
    custodyPolicy: config.custodyPolicy,
    originalDigest: digest('zenon-x402:response-observation-original-v1', CUSTODY_SERIALIZE(original)),
    dispatchIntentDigest: digest('zenon-x402:response-observation-intent-v1', INTENT_SERIALIZE(intent)),
    responseJson,
    resultCode: responseObservationText(responseJson, 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT'),
    status: 'DECLARED_SUCCESS_RESPONSE_OBSERVED',
    authority: 'NONE',
    mayStartPayment: false,
    maySignPayment: false,
    mayDispatchService: false,
    deliveryConfirmed: false,
    serviceDelivery: 'NOT_ESTABLISHED',
  };
  return deepFreeze({
    ...core,
    checksum: digest('zenon-x402:original-response-observation-v1', core),
  });
}

function responseObservationForRow(row, database, config, current, captureServiceHistory = false, links = null) {
  const code = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT';
  try {
    if (current === null || current.status !== 'BOUND' || row === undefined
        || typeof row.envelope !== 'string' || byteLength(row.envelope) > MAX_RECORD_BYTES) fail(code);
    const key = CUSTODY_KEY({ grantId: row.grant_id, requestId: row.request_id });
    const parsed = JSON.parse(row.envelope);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) fail(code);
    let original, intent;
    if (links !== null) {
      const id = custodyLinkKey(key);
      const link = links.get(id);
      if (!link || link.intent === null) fail(code);
      ({ original, intent } = link);
      links.delete(id); // A second response for the same pair must fail.
    } else {
      const originalRow = database.prepare(
        'SELECT * FROM original_service_requests WHERE grant_id=? AND request_id=?',
      ).get(key.grantId, key.requestId);
      const intentRow = database.prepare(
        'SELECT * FROM original_dispatch_intents WHERE grant_id=? AND request_id=?',
      ).get(key.grantId, key.requestId);
      original = custodyRecordFromRow(originalRow, current, config);
      intent = dispatchIntentForRow(intentRow, database, config, current);
    }
    const expected = responseObservationRecord(key, current, config, original, intent, parsed.responseJson);
    if (canonicalJson(expected) !== row.envelope) fail(code);
    if (captureServiceHistory) {
      return { request: Object.freeze({ ...key, originalRequestJson: original.originalRequestJson,
        resultCode: expected.resultCode }), checksum: expected.checksum };
    }
    return expected;
  } catch { fail(code); }
}

function validateResponseObservations(database, config, current, policy, {
  captureServiceHistory, links, selection, validated, include,
}) {
  const code = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT';
  const count = database.prepare('SELECT COUNT(*) AS count FROM original_response_observations').get()?.count;
  if (!Number.isSafeInteger(count) || count < 0 || count > policy.maxRequests
      || (current === null && count !== 0)) fail(code);
  const rows = database.prepare(
    'SELECT * FROM original_response_observations ORDER BY grant_id,request_id LIMIT ?',
  ).all(policy.maxRequests + 1);
  if (rows.length !== count) fail(code);
  const history = captureServiceHistory ? [] : null;
  for (const row of rows) {
    if (!include('R', row)) continue;
    const observed = responseObservationForRow(row, database, config, current, captureServiceHistory, links);
    validated('R', observed);
    if (selection?.history && observed.grantId === selection.key.grantId) {
      // responseObservationForRow has checked the original and its dispatch
      // intent and consumed the unique link for this pair.
      selection.history.get(observed.requestId).resultCode = observed.resultCode;
    }
    if (captureServiceHistory) history.push(observed);
    else if (selection !== null && selection.key.grantId === observed.grantId
        && selection.key.requestId === observed.requestId) selection.response = observed;
  }
  return history;
}

function custodyQuarantineGrant(input) {
  const code = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT';
  const value = exactDataObject(input, ['grantId'], code);
  try { return CUSTODY_KEY({ grantId: value.grantId, requestId: 'scope' }).grantId; }
  catch { fail(code); }
}

function custodyQuarantineRecord(grantId, current, config, headerDigests) {
  const core = {
    custodyQuarantineVersion: 1,
    scope: 'LOCAL_GRANT_CUSTODY_UNCERTAINTY',
    grantId,
    ...custodyBinding(current),
    ...(headerDigests ?? fundingHeaderDigests(current)),
    custodyPolicy: config.custodyPolicy,
    status: 'CUSTODY_OUTCOME_UNKNOWN',
    authority: 'NONE',
    mayStartPayment: false,
    maySignPayment: false,
    mayDispatchService: false,
  };
  return deepFreeze({
    ...core,
    checksum: digest('zenon-x402:grant-custody-quarantine-v1', core),
  });
}

function custodyQuarantineForRow(row, current, config, headerDigests) {
  const code = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT';
  try {
    if (current === null || row === undefined || row.funding_singleton !== 1
        || typeof row.envelope !== 'string' || byteLength(row.envelope) > MAX_RECORD_BYTES) fail(code);
    const grantId = custodyQuarantineGrant({ grantId: row.grant_id });
    const expected = custodyQuarantineRecord(grantId, current, config, headerDigests);
    if (row.envelope !== canonicalJson(expected)) fail(code);
    return expected;
  } catch { fail(code); }
}

function validateCustodyQuarantines(database, config, current, policy, { selection, headerDigests, validated, include }) {
  const code = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT';
  const count = database.prepare('SELECT COUNT(*) AS count FROM original_custody_quarantines').get()?.count;
  if (!Number.isSafeInteger(count) || count < 0 || count > policy.maxRequests
      || (current === null && count !== 0)) fail(code);
  const rows = database.prepare(
    'SELECT * FROM original_custody_quarantines ORDER BY grant_id LIMIT ?',
  ).all(policy.maxRequests + 1);
  if (rows.length !== count) fail(code);
  for (const row of rows) {
    if (!include('Q', row)) continue;
    const record = custodyQuarantineForRow(row, current, config, headerDigests);
    validated('Q', record);
    if (selection !== null && selection.key.grantId === record.grantId) selection.quarantine = record;
  }
  return count;
}

function dispatchIntentBinding(current, custodyPolicy, headerDigests = null) {
  return {
    fundingRevision: current.revision,
    ...(headerDigests ?? fundingHeaderDigests(current)),
    custodyPolicy,
  };
}

function dispatchIntentForRow(row, database, config, current, links = null, binding = null) {
  const code = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT';
  try {
    if (current === null || current.status !== 'BOUND' || row === undefined) fail(code);
    let original, link;
    if (links !== null) {
      // In a single snapshot the validated original and funding determine
      // every intent byte. Only the independently rebuilt intent is used.
      const key = CUSTODY_KEY({ grantId: row.grant_id, requestId: row.request_id });
      link = links.get(custodyLinkKey(key));
      if (!link || link.intent !== null) fail(code);
      original = link.original;
    } else {
      const stored = INTENT_PARSE(row.envelope);
      if (stored.grantId !== row.grant_id || stored.requestId !== row.request_id) fail(code);
      const originalRow = database.prepare(
        'SELECT * FROM original_service_requests WHERE grant_id=? AND request_id=?',
      ).get(row.grant_id, row.request_id);
      original = custodyRecordFromRow(originalRow, current, config);
    }
    const expected = INTENT_CAPTURE(original, binding ?? dispatchIntentBinding(current, config.custodyPolicy));
    if (INTENT_SERIALIZE(expected) !== row.envelope) fail(code);
    if (link) link.intent = expected;
    return expected;
  } catch { fail(code); }
}
function validateDispatchIntentRows(database, config, current, policy, { links, headerDigests, validated, include }) {
  const code = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT';
  const count = database.prepare('SELECT COUNT(*) AS count FROM original_dispatch_intents').get()?.count;
  if (!Number.isSafeInteger(count) || count < 0 || count > policy.maxRequests
      || (current === null && count !== 0)) fail(code);
  const rows = database.prepare(
    'SELECT * FROM original_dispatch_intents ORDER BY grant_id,request_id LIMIT ?',
  ).all(policy.maxRequests + 1);
  if (rows.length !== count) fail(code);
  if (count > 0) {
    // The policy was freshly read and checked against configuration in this
    // scan. Share only this scan's binding while rebuilding each intent.
    const binding = dispatchIntentBinding(current, policy, headerDigests);
    for (const row of rows) {
      if (!include('I', row)) continue;
      const intent = dispatchIntentForRow(row, database, config, current, links, binding);
      validated('I', intent);
    }
  }
  return count;
}

function custodyRetainInput(input) {
  const code = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT';
  if (input === null || typeof input !== 'object' || utilTypes.isProxy(input)
      || Object.getPrototypeOf(input) !== Object.prototype) fail(code);
  const values = exactDataObject(input, [
    'grantId', 'requestId', 'originalRequestJson', 'originalBodyBase64',
    'serviceResourceUrl',
  ], code);
  let key;
  try { key = CUSTODY_KEY({ grantId: values.grantId, requestId: values.requestId }); }
  catch { fail(code); }
  return {
    key,
    original: {
      originalRequestJson: values.originalRequestJson,
      originalBodyBase64: values.originalBodyBase64,
      serviceResourceUrl: values.serviceResourceUrl,
    },
  };
}

export class ZenonFundingPayerRecoverySqliteStoreError extends Error {
  constructor(code) {
    super(code);
    this.name = 'ZenonFundingPayerRecoverySqliteStoreError';
    this.code = code;
    Object.defineProperty(this, 'stack', {
      value: `ZenonFundingPayerRecoverySqliteStoreError: ${code}`,
      writable: true,
      enumerable: false,
      configurable: true,
    });
  }
}

function failure(code) {
  return new ZenonFundingPayerRecoverySqliteStoreError(code);
}

function fail(code) {
  throw failure(code);
}

function knownCode(error) {
  return error instanceof ZenonFundingPayerRecoverySqliteStoreError ? error.code : null;
}

function byteLength(value) {
  return Buffer.byteLength(value, 'utf8');
}

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

function digest(domain, value) {
  return `sha256:${createHash('sha256')
    .update(domain)
    .update('\0')
    .update(typeof value === 'string' ? value : canonicalJson(value))
    .digest('hex')}`;
}

function exactDataObject(value, keys, code) {
  if (
    value === null
    || typeof value !== 'object'
    || Array.isArray(value)
    || utilTypes.isProxy(value)
  ) fail(code);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) fail(code);
  const observed = Reflect.ownKeys(value);
  if (
    observed.length !== keys.length
    || observed.some(key => typeof key !== 'string' || !keys.includes(key))
  ) fail(code);
  const output = Object.create(null);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) fail(code);
    output[key] = descriptor.value;
  }
  return output;
}

function snapshotJson(value, code) {
  const seen = new Set();
  let nodes = 0;
  function visit(input, depth) {
    nodes += 1;
    if (nodes > MAX_NODES || depth > MAX_DEPTH) fail(code);
    if (input === null || typeof input === 'boolean') return input;
    if (typeof input === 'string') {
      if (byteLength(input) > MAX_RECORD_BYTES) fail(code);
      return input;
    }
    if (typeof input === 'number' && Number.isSafeInteger(input)) return input;
    if (typeof input !== 'object' || utilTypes.isProxy(input) || seen.has(input)) fail(code);
    const prototype = Object.getPrototypeOf(input);
    if (Array.isArray(input)) {
      if (prototype !== Array.prototype || input.length > 512) fail(code);
    } else if (prototype !== Object.prototype && prototype !== null) {
      fail(code);
    }
    seen.add(input);
    const keys = Reflect.ownKeys(input);
    if (keys.length > 512) fail(code);
    const output = Array.isArray(input) ? [] : {};
    let members = 0;
    for (const key of keys) {
      if (typeof key !== 'string') fail(code);
      if (Array.isArray(input) && key === 'length') continue;
      if (key === '__proto__' || key === 'prototype' || key === 'constructor') fail(code);
      const descriptor = Object.getOwnPropertyDescriptor(input, key);
      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) fail(code);
      if (Array.isArray(input)) {
        if (!/^(?:0|[1-9][0-9]*)$/.test(key) || Number(key) >= input.length) fail(code);
        members += 1;
      }
      output[key] = visit(descriptor.value, depth + 1);
    }
    if (Array.isArray(input) && members !== input.length) fail(code);
    seen.delete(input);
    return output;
  }
  return visit(value, 0);
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function canonicalResourceUrl(value, code) {
  if (
    typeof value !== 'string'
    || value.length === 0
    || value.length > MAX_RESOURCE_URL_BYTES
    || byteLength(value) > MAX_RESOURCE_URL_BYTES
    || value.includes('\r')
    || value.includes('\n')
    || value.includes('#')
  ) fail(code);
  let parsed;
  try { parsed = new URL(value); } catch { fail(code); }
  if (
    parsed.protocol !== 'https:'
    || parsed.username !== ''
    || parsed.password !== ''
    || parsed.hostname === ''
    || parsed.search !== ''
    || parsed.hash !== ''
    || parsed.href !== value
    || parsed.pathname === '/'
    || parsed.pathname.length > MAX_RESOURCE_URL_BYTES
    || byteLength(parsed.pathname) > MAX_RESOURCE_URL_BYTES
    || !REQUEST_TARGET.test(parsed.pathname)
    || DOT_SEGMENT.test(parsed.pathname)
  ) fail(code);
  return value;
}

function parseCanonicalHeader(value, validator, code) {
  try {
    if (
      typeof value !== 'string'
      || value.length === 0
      || value.length > MAX_X402_HEADER_ENCODED_BYTES
      || byteLength(value) > MAX_X402_HEADER_ENCODED_BYTES
      || !BASE64.test(value)
    ) fail(code);
    const decoded = decodeB64Json(value, {
      maxDecodedBytes: MAX_X402_HEADER_ENCODED_BYTES,
      maxEncodedBytes: MAX_X402_HEADER_ENCODED_BYTES,
    });
    validator(decoded);
    if (encodeB64Json(decoded, {
      maxEncodedBytes: MAX_X402_HEADER_ENCODED_BYTES,
    }) !== value) fail(code);
    return decoded;
  } catch (error) {
    if (error instanceof ZenonFundingPayerRecoverySqliteStoreError) throw error;
    fail(code);
  }
}

export function captureZenonFundingPostV1PayerRecoveryPair(input, resourceUrl) {
  const code = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT';
  const fixedResource = canonicalResourceUrl(resourceUrl, code);
  const values = exactDataObject(input, ['challenge', 'paymentSignatureHeader'], code);
  const challenge = exactDataObject(values.challenge, [
    'status', 'resourceUrl', 'paymentRequiredHeader', 'paymentRequired',
  ], code);
  if (challenge.status !== 'PAYMENT_REQUIRED' || challenge.resourceUrl !== fixedResource) {
    fail(code);
  }
  const paymentRequired = parseCanonicalHeader(
    challenge.paymentRequiredHeader,
    validatePaymentRequired,
    code,
  );
  let suppliedRequired;
  try {
    suppliedRequired = snapshotJson(challenge.paymentRequired, code);
    validatePaymentRequired(suppliedRequired);
  } catch {
    fail(code);
  }
  if (canonicalJson(paymentRequired) !== canonicalJson(suppliedRequired)) fail(code);
  return pairFromChallenge(fixedResource, challenge.paymentRequiredHeader, paymentRequired,
    values.paymentSignatureHeader, code);
}

function pairFromChallenge(fixedResource, challengeHeader, paymentRequired, paymentHeader, code) {
  if (
    paymentRequired.resource.url !== fixedResource
    || !Array.isArray(paymentRequired.accepts)
    || paymentRequired.accepts.length !== 1
  ) fail(code);
  try { validateActiveUpfrontRequirement(paymentRequired.accepts[0]); }
  catch { fail(code); }
  if (paymentRequired.accepts[0].network !== EXPERIMENTAL_LIVE_NETWORK) fail(code);
  const paymentPayload = parseCanonicalHeader(
    paymentHeader,
    validatePaymentPayloadEnvelope,
    code,
  );
  const requirement = paymentRequired.accepts[0];
  if (
    paymentPayload.x402Version !== paymentRequired.x402Version
    || !sameRequirements(paymentPayload.accepted, requirement)
    || !sameResource(paymentPayload.resource, paymentRequired.resource)
  ) fail(code);
  return deepFreeze({
    resourceUrl: fixedResource,
    challengeHeader,
    paymentHeader,
    paymentRequired,
    paymentPayload,
    requirement,
  });
}

// Revision 1 prepares the original pair. Each attempt adds one fence and
// one outcome. Only an unknown outcome allows a retry, and the latch sticks.
function stateInvariant({ revision, status, ambiguityLatched }) {
  if (!Number.isSafeInteger(revision) || revision < 1 || typeof ambiguityLatched !== 'boolean') return false;
  switch (status) {
    case ZENON_FUNDING_PAYER_RECOVERY_STATUS.PREPARED:
      return revision === 1 && !ambiguityLatched;
    case ZENON_FUNDING_PAYER_RECOVERY_STATUS.ATTEMPT_FENCED:
      return revision % 2 === 0 && ambiguityLatched === (revision > 2);
    case ZENON_FUNDING_PAYER_RECOVERY_STATUS.OUTCOME_UNKNOWN:
      return revision >= 3 && revision % 2 === 1 && ambiguityLatched;
    case ZENON_FUNDING_PAYER_RECOVERY_STATUS.BOUND:
      return revision >= 3 && revision % 2 === 1 && ambiguityLatched === (revision > 3);
    case ZENON_FUNDING_PAYER_RECOVERY_STATUS.PAYMENT_REJECTED:
    case ZENON_FUNDING_PAYER_RECOVERY_STATUS.PAYMENT_CONFLICT:
      return revision === 3 && !ambiguityLatched;
    default:
      return false;
  }
}

function envelope(pair, revision, status, ambiguityLatched) {
  const core = {
    schemaVersion: ENVELOPE_SCHEMA_VERSION,
    revision,
    status,
    ambiguityLatched,
    resourceUrl: pair.resourceUrl,
    challengeHeader: pair.challengeHeader,
    paymentHeader: pair.paymentHeader,
  };
  return {
    ...core,
    checksum: digest('zenon-x402:payer-recovery-envelope-v1', core),
  };
}

function recordFromEnvelope(parsed, pair) {
  return deepFreeze({
    revision: parsed.revision,
    status: parsed.status,
    ambiguityLatched: parsed.ambiguityLatched,
    resourceUrl: pair.resourceUrl,
    challengeHeader: pair.challengeHeader,
    paymentHeader: pair.paymentHeader,
    paymentRequired: pair.paymentRequired,
    paymentPayload: pair.paymentPayload,
    requirement: pair.requirement,
  });
}

function parseRow(row, resourceUrl) {
  const code = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT';
  try {
    if (
      row === null
      || typeof row !== 'object'
      || typeof row.envelope !== 'string'
      || byteLength(row.envelope) > MAX_RECORD_BYTES
    ) fail(code);
    const parsed = JSON.parse(row.envelope);
    exactDataObject(parsed, [
      'schemaVersion', 'revision', 'status', 'ambiguityLatched', 'resourceUrl',
      'challengeHeader', 'paymentHeader', 'checksum',
    ], code);
    if (
      parsed.schemaVersion !== ENVELOPE_SCHEMA_VERSION
      || parsed.resourceUrl !== resourceUrl
      || !stateInvariant(parsed)
      || !DIGEST.test(parsed.checksum)
      || canonicalJson(parsed) !== row.envelope
    ) fail(code);
    const expectedCore = {
      schemaVersion: parsed.schemaVersion,
      revision: parsed.revision,
      status: parsed.status,
      ambiguityLatched: parsed.ambiguityLatched,
      resourceUrl: parsed.resourceUrl,
      challengeHeader: parsed.challengeHeader,
      paymentHeader: parsed.paymentHeader,
    };
    if (
      parsed.checksum !== digest('zenon-x402:payer-recovery-envelope-v1', expectedCore)
    ) fail(code);
    const paymentRequired = parseCanonicalHeader(
      parsed.challengeHeader,
      validatePaymentRequired,
      code,
    );
    // A stored row has one canonical header and no separately supplied
    // challenge. Keep the bounded DATA check on its decoded contents.
    const pair = pairFromChallenge(canonicalResourceUrl(resourceUrl, code), parsed.challengeHeader,
      snapshotJson(paymentRequired, code), parsed.paymentHeader, code);
    const headerDigests = fundingHeaderDigests(pair);
    if (
      row.singleton !== 1
      || row.revision !== parsed.revision
      || row.status !== parsed.status
      || row.ambiguity_latched !== Number(parsed.ambiguityLatched)
      || row.challenge_digest !== headerDigests.challengeDigest
      || row.payment_digest !== headerDigests.paymentDigest
    ) fail(code);
    return { current: recordFromEnvelope(parsed, pair), headerDigests };
  } catch {
    fail(code);
  }
}

function privateRoot(path) {
  const code = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_UNSAFE_DIRECTORY';
  try {
    if (
      typeof process.getuid !== 'function'
      || !isAbsolute(path)
      || resolve(path) !== path
    ) fail(code);
    const stat = lstatSync(path, { bigint: true });
    if (
      !stat.isDirectory()
      || stat.isSymbolicLink()
      || stat.uid !== BigInt(process.getuid())
      || (stat.mode & 0o777n) !== 0o700n
      || (stat.mode & 0o7000n) !== 0n
      || realpathSync(path) !== path
    ) fail(code);
    return stat;
  } catch (error) {
    throw failure(knownCode(error) ?? code);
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

function releaseStorePath(databasePath, identity) {
  if (OPEN_DATABASE_FILES.get(databasePath) === identity) OPEN_DATABASE_FILES.delete(databasePath);
}

function inspectFile(configuration, expected, creating = false) {
  try {
    privateRoot(configuration.allowedRoot);
    const prefix = `${basename(configuration.databasePath)}-`;
    for (const entry of readdirSync(configuration.allowedRoot)) {
      if (!entry.startsWith(prefix)) continue;
      if (creating || entry !== `${basename(configuration.databasePath)}-journal`) {
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_UNEXPECTED_SIDECAR');
      }
      if (!safeFile(lstatSync(join(configuration.allowedRoot, entry), { bigint: true }))) {
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_UNSAFE_FILE');
      }
    }
    const current = lstatSync(configuration.databasePath, { bigint: true });
    if (
      !safeFile(current)
      || realpathSync(configuration.databasePath) !== configuration.databasePath
      || (expected && !sameFile(expected, current))
    ) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_UNSAFE_FILE');
    return current;
  } catch (error) {
    throw failure(
      knownCode(error) ?? 'ZENON_FUNDING_PAYER_RECOVERY_STORE_UNSAFE_FILE',
    );
  }
}

function sameReadIdentity(before, after) {
  if (before === null || after === null) return before === after;
  return sameFile(before, after) && before.uid === after.uid
    && before.mode === after.mode && before.nlink === after.nlink
    && before.size === after.size && before.mtimeNs === after.mtimeNs
    && before.ctimeNs === after.ctimeNs;
}

// An exclusive writer can leave an inactive rollback journal after COMMIT.
function inspectInactiveRollbackJournal(config) {
  const path = `${config.databasePath}-journal`;
  let before;
  try { before = lstatSync(path, { bigint: true }); }
  catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
  const code = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_UNEXPECTED_SIDECAR';
  const { O_NOFOLLOW, O_CLOEXEC = 0, O_NONBLOCK, O_RDONLY } = fsConstants;
  if (!safeFile(before) || !O_NOFOLLOW || !O_NONBLOCK) fail(code);
  const fd = openSync(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
  try {
    if (!sameReadIdentity(before, fstatSync(fd, { bigint: true }))) fail(code);
    const header = Buffer.alloc(28);
    const length = readSync(fd, header, 0, header.length, 0);
    if (before.size === 0n ? length !== 0 : length !== header.length || header.some(byte => byte !== 0)) fail(code);
    if (!sameReadIdentity(before, fstatSync(fd, { bigint: true }))
        || !sameReadIdentity(before, lstatSync(path, { bigint: true }))) fail(code);
    return before;
  } finally {
    closePayerDescriptor(fd);
  }
}

function requireV6ReadIdentity(config, identity, journal) {
  if (!sameReadIdentity(identity, inspectFile(config, identity))
      || !sameReadIdentity(journal, inspectInactiveRollbackJournal(config))) {
    fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_UNSAFE_FILE');
  }
}

// The task owner performs the exclusive create only after this store has
// claimed the path. Never initialize a pre-existing file, even an empty one.
function allocateFreshFile(configuration, allocate) {
  const code = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_UNSAFE_FILE';
  const parent = privateRoot(configuration.allowedRoot);
  const path = configuration.databasePath;
  const prefix = basename(path) + '-';
  if (readdirSync(configuration.allowedRoot).some(name => name.startsWith(prefix))) fail(code);
  try {
    lstatSync(path, { bigint: true });
    fail(code);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const receipt = allocate(path);
  const file = inspectFile(configuration, null, true);
  if (file.size !== 0n || file.dev !== parent.dev
      || !sameFile(parent, privateRoot(configuration.allowedRoot))
      || receipt !== `${file.dev}:${file.ino}:${file.ctimeNs}`) fail(code);
  return file;
}

function createFile(configuration, allocate, claimFile) {
  let descriptor, allocated, opened;
  try {
    const {
      O_CLOEXEC = 0,
      O_CREAT,
      O_EXCL,
      O_NOFOLLOW = 0,
      O_RDWR,
    } = fsConstants;
    if (O_NOFOLLOW === 0) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_UNSAFE_FILE');
    allocated = allocate === null ? null : allocateFreshFile(configuration, allocate);
    if (allocated === null) {
      descriptor = openSync(
        configuration.databasePath,
        O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC,
        0o600,
      );
      fchmodSync(descriptor, 0o600);
    } else {
      if (!fsConstants.O_NONBLOCK) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_UNSAFE_FILE');
      descriptor = openSync(configuration.databasePath, O_RDWR | O_NOFOLLOW | O_CLOEXEC | fsConstants.O_NONBLOCK);
    }
    opened = fstatSync(descriptor, { bigint: true });
    claimFile(opened);
    if (!safeFile(opened) || (allocated && !sameReadIdentity(allocated, opened))) {
      fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_UNSAFE_FILE');
    }
    fsyncSync(descriptor);
  } catch (error) {
    throw failure(
      knownCode(error) ?? 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CREATE_FAILED',
    );
  } finally {
    if (descriptor !== undefined) closePayerDescriptor(descriptor);
  }
  const file = inspectFile(configuration, opened, true);
  if (allocated && !sameReadIdentity(allocated, file)) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_UNSAFE_FILE');
}

function syncParentDirectory(parent) {
  let descriptor;
  try {
    const {
      O_CLOEXEC = 0,
      O_DIRECTORY = 0,
      O_NOFOLLOW = 0,
      O_RDONLY,
    } = fsConstants;
    if (O_DIRECTORY === 0 || O_NOFOLLOW === 0) {
      fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_DIRECTORY_SYNC_FAILED');
    }
    descriptor = openSync(parent, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
    fsyncSync(descriptor);
  } catch (error) {
    throw failure(
      knownCode(error) ?? 'ZENON_FUNDING_PAYER_RECOVERY_STORE_DIRECTORY_SYNC_FAILED',
    );
  } finally {
    if (descriptor !== undefined) closePayerDescriptor(descriptor);
  }
}

function pragmaValue(database, sql, field) {
  return database.prepare(sql).get()?.[field];
}

function configuration(options) {
  const code = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_CONFIGURATION';
  const input = exactDataObject(options, [
    'databasePath', 'allowedRoot', 'resourceUrl',
  ], code);
  if (
    typeof input.databasePath !== 'string'
    || typeof input.allowedRoot !== 'string'
    || !isAbsolute(input.databasePath)
    || !isAbsolute(input.allowedRoot)
    || resolve(input.databasePath) !== input.databasePath
    || resolve(input.allowedRoot) !== input.allowedRoot
    || dirname(input.databasePath) !== input.allowedRoot
  ) fail(code);
  privateRoot(input.allowedRoot);
  return Object.freeze({
    databasePath: input.databasePath,
    allowedRoot: input.allowedRoot,
    resourceUrl: canonicalResourceUrl(input.resourceUrl, code),
  });
}

function validateDefinitions(database, config) {
  const schemaCode = dispatchIntentEnabled(config)
    ? 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT'
    : 'ZENON_FUNDING_PAYER_RECOVERY_STORE_SCHEMA_UNSUPPORTED';
  const definitions = database
    .prepare("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite!_%' ESCAPE '!' ORDER BY name"
      + (originalPaymentCheckpointEnabled(config) ? " LIMIT 9"
        : responseObservationEnabled(config) ? " LIMIT 8" : custodyQuarantineEnabled(config) ? " LIMIT 7"
        : dispatchIntentEnabled(config) ? " LIMIT 6" : ""))
    .all();
  if (custodyEnabled(config)) {
    const expected = [
      ['original_request_custody_policy', TABLE_CUSTODY_POLICY],
      ['original_service_requests', TABLE_ORIGINAL_REQUESTS],
      ['payer_recovery_meta', TABLE_META],
      ['payer_recovery_state', TABLE_STATE],
    ];
    if (dispatchIntentEnabled(config)) expected.unshift(['original_dispatch_intents', TABLE_DISPATCH_INTENTS]);
    if (custodyQuarantineEnabled(config)) expected.unshift(['original_custody_quarantines', TABLE_CUSTODY_QUARANTINES]);
    if (responseObservationEnabled(config)) expected.splice(3, 0, ['original_response_observations', TABLE_RESPONSE_OBSERVATIONS]);
    if (originalPaymentCheckpointEnabled(config)) expected.splice(2, 0, ['original_payment_checkpoint', TABLE_ORIGINAL_PAYMENT_CHECKPOINT]);
    if (definitions.length !== expected.length) {
      fail(schemaCode);
    }
    for (let index = 0; index < expected.length; index += 1) {
      if (definitions[index].type !== 'table'
          || definitions[index].name !== expected[index][0]
          || definitions[index].sql !== expected[index][1]) {
        fail(schemaCode);
      }
    }
    return;
  }
  if (
    definitions.length !== 2
    || definitions[0].type !== 'table'
    || definitions[0].name !== 'payer_recovery_meta'
    || definitions[0].sql !== TABLE_META
    || definitions[1].type !== 'table'
    || definitions[1].name !== 'payer_recovery_state'
    || definitions[1].sql !== TABLE_STATE
  ) fail(schemaCode);
}

function validateDatabase(database, config, options = {}) {
  if (
    pragmaValue(database, 'PRAGMA application_id', 'application_id') !== APPLICATION_ID
    || pragmaValue(database, 'PRAGMA user_version', 'user_version') !== databaseVersion(config)
    || pragmaValue(database, 'PRAGMA integrity_check', 'integrity_check') !== 'ok'
  ) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_SCHEMA_UNSUPPORTED');
  validateDefinitions(database, config);
  const meta = database
    .prepare('SELECT singleton,resource_url,owner_epoch FROM payer_recovery_meta'
      + (dispatchIntentEnabled(config) ? ' LIMIT 2' : ''))
    .all();
  if (
    meta.length !== 1
    || meta[0].singleton !== 1
    || meta[0].resource_url !== config.resourceUrl
    || !Number.isSafeInteger(meta[0].owner_epoch)
    || meta[0].owner_epoch < 0
  ) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_SCHEMA_UNSUPPORTED');
  const rows = database.prepare('SELECT * FROM payer_recovery_state'
    + (dispatchIntentEnabled(config) ? ' LIMIT 2' : '')).all();
  if (rows.length > 1) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
  // Reuse only freshly computed digests within this scan. Do not add them
  // to the public funding projection or retain them on the store.
  const funding = rows.length === 1 ? parseRow(rows[0], config.resourceUrl) : null;
  const current = funding?.current ?? null;
  const custody = custodyEnabled(config)
    ? validateCustodyRows(database, config, current, options, funding?.headerDigests) : null;
  const serviceRecordsAbsent = custody === null || (custody.count === 0 && custody.quarantineCount === 0);
  const payment = originalPaymentCheckpointEnabled(config)
    ? validateOriginalPaymentCheckpoint(database, current) : null;
  const serializedCheckpoint = payment?.serializedCheckpoint ?? null;
  if (options.captureServiceHistory) {
    if (current?.status !== 'BOUND' || serializedCheckpoint === null || custody.quarantineCount !== 0
        || custody.responses.length !== custody.count) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
    return Object.freeze({
      fundingRevision: current.revision,
      ambiguityLatched: current.ambiguityLatched,
      fundingCheckpointSha256: createHash('sha256').update(serializedCheckpoint).digest('hex'),
      historyDigest: digest('zenon-x402:v6-original-service-history-v1', {
        state: rows[0].envelope, serializedCheckpoint, responses: custody.responses.map(row => row.checksum),
      }),
      ownerEpoch: meta[0].owner_epoch,
      requests: Object.freeze(custody.responses.map(row => row.request)),
    });
  }
  return { ownerEpoch: meta[0].owner_epoch, current, serializedCheckpoint, checkpoint: payment?.checkpoint ?? null,
    serviceRecordsAbsent,
    count: custody?.count, custodyDigest: custody?.custodyDigest };
}

function runV6ReadTransaction(database, read) {
  database.exec('BEGIN');
  try {
    if (pragmaValue(database, 'PRAGMA journal_mode', 'journal_mode') !== 'delete') {
      fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_SCHEMA_UNSUPPORTED');
    }
    const value = read();
    database.exec('COMMIT');
    return value;
  } catch (error) {
    if (database.isTransaction) database.exec('ROLLBACK');
    throw error;
  }
}

function closeReadOnlyV6Database(config, database) {
  const path = config.databasePath;
  if (API_CREDIT_HELD_DATABASES.has(path)) fail(STORE_CLOSE_FAILED);
  // Publish the in-flight owner before close. Only a verified close releases it.
  API_CREDIT_HELD_DATABASES.set(path, database);
  try {
    if (database.isTransaction === false && database.close() === undefined
        && readOwnedSqliteOpenState(database, DatabaseSync.prototype) === false) {
      API_CREDIT_HELD_DATABASES.delete(path);
      return;
    }
  } catch {}
  fail(STORE_CLOSE_FAILED);
}

function configureConnection(database, creating) {
  database.exec('PRAGMA busy_timeout = 0');
  if (creating) {
    const journalMode = database.prepare(
      'PRAGMA journal_mode = DELETE',
    ).get()?.journal_mode;
    if (journalMode !== 'delete') {
      fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_SCHEMA_UNSUPPORTED');
    }
  }
  database.exec('PRAGMA synchronous = FULL');
  database.exec('PRAGMA foreign_keys = ON');
  database.exec('PRAGMA trusted_schema = OFF');
  database.exec('PRAGMA recursive_triggers = OFF');
  database.exec('PRAGMA locking_mode = EXCLUSIVE');
  if (process.platform === 'darwin') database.exec('PRAGMA fullfsync = ON');
  if (
    pragmaValue(database, 'PRAGMA busy_timeout', 'timeout') !== 0
    || pragmaValue(database, 'PRAGMA synchronous', 'synchronous') !== 2
    || pragmaValue(database, 'PRAGMA foreign_keys', 'foreign_keys') !== 1
    || pragmaValue(database, 'PRAGMA trusted_schema', 'trusted_schema') !== 0
    || pragmaValue(database, 'PRAGMA recursive_triggers', 'recursive_triggers') !== 0
    || pragmaValue(database, 'PRAGMA locking_mode', 'locking_mode') !== 'exclusive'
    || (process.platform === 'darwin'
      && pragmaValue(database, 'PRAGMA fullfsync', 'fullfsync') !== 1)
    || (
      creating
      && pragmaValue(database, 'PRAGMA journal_mode', 'journal_mode') !== 'delete'
    )
  ) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_SCHEMA_UNSUPPORTED');
}

function validateConnection(database) {
  if (
    pragmaValue(database, 'PRAGMA journal_mode', 'journal_mode') !== 'delete'
    || pragmaValue(database, 'PRAGMA busy_timeout', 'timeout') !== 0
    || pragmaValue(database, 'PRAGMA synchronous', 'synchronous') !== 2
    || pragmaValue(database, 'PRAGMA foreign_keys', 'foreign_keys') !== 1
    || pragmaValue(database, 'PRAGMA trusted_schema', 'trusted_schema') !== 0
    || pragmaValue(database, 'PRAGMA recursive_triggers', 'recursive_triggers') !== 0
    || pragmaValue(database, 'PRAGMA locking_mode', 'locking_mode') !== 'exclusive'
    || (process.platform === 'darwin'
      && pragmaValue(database, 'PRAGMA fullfsync', 'fullfsync') !== 1)
  ) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_SCHEMA_UNSUPPORTED');
}

function closeWritablePayerDatabase(database) {
  try {
    if (database.close() === undefined
        && readOwnedSqliteOpenState(database, DatabaseSync.prototype) === false) return;
  } catch {}
  fail(STORE_CLOSE_FAILED);
}

function isSqliteBusy(error) {
  if (!utilTypes.isNativeError(error)) return false;
  const code = Reflect.getOwnPropertyDescriptor(error, 'code');
  const result = Reflect.getOwnPropertyDescriptor(error, 'errcode');
  if (!code || !Object.hasOwn(code, 'value') || code.value !== 'ERR_SQLITE_ERROR'
      || !result || !Object.hasOwn(result, 'value')) return false;
  const value = result.value;
  // The low byte of an extended SQLite result is the primary result code.
  return Number.isSafeInteger(value) && value >= 0 && value <= 0x7fff_ffff
    && (value & 0xff) === 5;
}

function openDatabase(config, identity, creating, storeAdmission = null, allocated = false) {
  if (!creating) assertVersionHeader(config, identity);
  let database;
  let phase = 'OPEN';
  try {
    apiCreditStoreStage(storeAdmission, 'DATABASE_ENTRY', config, database);
    database = new DatabaseSync(config.databasePath, {
      allowExtension: false,
      enableDoubleQuotedStringLiterals: false,
      enableForeignKeyConstraints: true,
      readOnly: false,
      timeout: 0,
    });
    const current = inspectFile(config, identity, allocated);
    if (allocated && !sameReadIdentity(identity, current)) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_UNSAFE_FILE');
    if (!creating) phase = 'ACQUIRE';
    configureConnection(database, creating);
    database.exec('BEGIN IMMEDIATE');
    phase = 'WRITE';
    validateConnection(database);
    const v6 = originalPaymentCheckpointEnabled(config);
    let witness = v6 ? v6OwnerWitness(1, null, null) : null;
    let openingCustody;
    if (creating) {
      database.exec(`PRAGMA application_id = ${APPLICATION_ID}`);
      database.exec(`PRAGMA user_version = ${databaseVersion(config)}`);
      database.exec(TABLE_META);
      database.exec(TABLE_STATE);
      database.prepare(
        'INSERT INTO payer_recovery_meta(singleton,resource_url,owner_epoch) VALUES(1,?,0)',
      ).run(config.resourceUrl);
      if (custodyEnabled(config)) {
        database.exec(TABLE_CUSTODY_POLICY);
        database.exec(TABLE_ORIGINAL_REQUESTS);
        if (dispatchIntentEnabled(config)) database.exec(TABLE_DISPATCH_INTENTS);
        if (custodyQuarantineEnabled(config)) database.exec(TABLE_CUSTODY_QUARANTINES);
        if (responseObservationEnabled(config)) database.exec(TABLE_RESPONSE_OBSERVATIONS);
        if (originalPaymentCheckpointEnabled(config)) database.exec(TABLE_ORIGINAL_PAYMENT_CHECKPOINT);
        database.prepare(
          'INSERT INTO original_request_custody_policy(singleton,policy_version,max_requests,service_resource_url) VALUES(1,?,?,?)',
        ).run(
          config.custodyPolicy.policyVersion,
          config.custodyPolicy.maxRequests,
          config.custodyPolicy.serviceResourceUrl,
        );
      }
    } else {
      const prior = validateDatabase(database, config, { compareCustody: v6 });
      openingCustody = prior.custodyDigest;
      if (v6) witness = v6OwnerWitness(prior.ownerEpoch + 1, prior.current, prior.serializedCheckpoint);
    }
    apiCreditStoreStage(storeAdmission, 'EPOCH_ENTRY', config, database);
    const advanced = database.prepare(
      'UPDATE payer_recovery_meta SET owner_epoch = owner_epoch + 1 WHERE singleton = 1 AND owner_epoch < 9007199254740991',
    ).run();
    if (advanced.changes !== 1) {
      fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_SCHEMA_UNSUPPORTED');
    }
    apiCreditStoreStage(storeAdmission, 'COMMIT_ENTRY', config, database);
    phase = 'COMMIT';
    database.exec('COMMIT');
    phase = 'READBACK';
    validateConnection(database);
    // Read the committed owner and custody history in a fresh snapshot.
    const writerHistory = v6 ? newWriterHistory() : null;
    if (v6) {
      runV6ReadTransaction(database, () => {
        const committed = validateDatabase(database, config, { compareCustody: !creating, writerHistory });
        if ((!creating && committed.custodyDigest !== openingCustody)
            || v6OwnerWitness(committed.ownerEpoch, committed.current, committed.serializedCheckpoint) !== witness) {
          fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
        }
      });
    } else {
      validateDatabase(database, config);
    }
    inspectFile(config, identity);
    return { database, witness, writerHistory };
  } catch (error) {
    if (API_CREDIT_HELD_DATABASES.has(config.databasePath)) {
      throw failure('ZENON_FUNDING_PAYER_RECOVERY_STORE_API_CREDIT_OWNER_HELD');
    }
    let rollbackFailed = false;
    if (phase === 'WRITE' || phase === 'COMMIT') {
      try {
        if (database.isTransaction) database.exec('ROLLBACK');
      } catch { rollbackFailed = true; }
    }
    if (database !== undefined) closeWritablePayerDatabase(database);
    // Cleanup cannot establish whether a throwing COMMIT advanced the epoch.
    if (phase === 'COMMIT') fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_COMMIT_OUTCOME_UNKNOWN');
    if (rollbackFailed) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_ROLLBACK_FAILED');
    if (phase === 'ACQUIRE' && isSqliteBusy(error)) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_OWNER_BUSY');
    throw failure(
      knownCode(error) ?? 'ZENON_FUNDING_PAYER_RECOVERY_STORE_OPEN_FAILED',
    );
  }
}

function captureHooks(value) {
  if (value === undefined) return undefined;
  const code = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_CONFIGURATION';
  if (value === null || typeof value !== 'object'
      || utilTypes.isProxy(value)) fail(code);
  const keys = Reflect.ownKeys(value);
  if (keys.some(key => key !== 'beforeCommit' && key !== 'afterCommit')) fail(code);
  const hooks = Object.create(null);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) fail(code);
    if (typeof descriptor.value !== 'function') fail(code);
    hooks[key] = descriptor.value;
  }
  return Object.freeze(hooks);
}

export class ZenonFundingPayerRecoverySqliteStore {
  #configuration;
  #database;
  #identity;
  #hooks;
  #inspection;
  #checkpointRead = null;
  #v6Witness;
  #writerHistory;
  #pendingHistory = null;
  #closed = false;
  #closeConfirmed = false;
  #journalCloseFailed = false;
  #quarantined = false;
  #active = false;

  constructor(config, database, identity, hooks, inspection = null, witness = null, writerHistory = null) {
    this.#configuration = config;
    this.#database = database;
    this.#identity = identity;
    this.#hooks = hooks;
    this.#inspection = inspection;
    this.#v6Witness = witness;
    this.#writerHistory = writerHistory;
  }

  get resourceUrl() {
    return this.#configuration.resourceUrl;
  }

  #assertUsable() {
    if (this.#closed) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CLOSED');
    if (this.#quarantined) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_QUARANTINED');
    try {
      inspectFile(this.#configuration, this.#identity);
      if (this.#database.isOpen !== true) {
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_QUARANTINED');
      }
    } catch {
      this.#quarantined = true;
      fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_QUARANTINED');
    }
  }

  #run(operation, mode = 'READ') {
    this.#assertUsable();
    if (this.#active) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_REENTRANT_OPERATION');
    this.#active = true;
    try {
      // V6 reads on a writable handle need the same consistent view as an
      // inspector. Writes already own a separate BEGIN IMMEDIATE boundary.
      if (this.#inspection === null) {
        if (!originalPaymentCheckpointEnabled(this.#configuration)) return operation();
        let result;
        if (mode === 'WRITE') result = operation();
        else {
          try {
            result = runV6ReadTransaction(this.#database, operation);
            // The last linked read can authorize a service callback. Check
            // the file again before releasing the result or cached history.
            this.#assertUsable();
          } catch (error) {
            // A caller's mismatched pins leave the writer usable after rollback.
            // A failed rollback supersedes that error and quarantines the handle.
            const code = knownCode(error);
            if (code !== 'ZENON_FUNDING_PAYER_RECOVERY_STORE_ORIGINAL_PAYMENT_CHECKPOINT_MISMATCH') {
              this.#quarantined = true;
            }
            throw failure(code ?? 'ZENON_FUNDING_PAYER_RECOVERY_STORE_TRANSACTION_FAILED');
          }
        }
        // Publish only after COMMIT and all applicable receipt checks.
        if (this.#pendingHistory !== null && !this.#closed) this.#writerHistory = this.#pendingHistory;
        return result;
      }
      try {
        const { journal } = this.#inspection;
        requireV6ReadIdentity(this.#configuration, this.#identity, journal);
        const result = runV6ReadTransaction(this.#database, operation);
        requireV6ReadIdentity(this.#configuration, this.#identity, journal);
        return result;
      } catch (error) {
        this.#quarantined = true;
        if (knownCode(error) === STORE_CLOSE_FAILED) this.#journalCloseFailed = true;
        throw error;
      }
    } finally {
      this.#pendingHistory = null;
      this.#active = false;
    }
  }

  #read(expectedEnvelope) {
    const row = this.#database.prepare('SELECT * FROM payer_recovery_state').get();
    // Every funding write must read back its exact transition before commit.
    // A valid previous row cannot confirm the new attempt fence.
    if (expectedEnvelope !== undefined && row?.envelope !== expectedEnvelope) {
      this.#quarantined = true;
      fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
    }
    return row ? parseRow(row, this.#configuration.resourceUrl).current : null;
  }

  #write(name, operation, validationOptions) {
    if (this.#inspection !== null) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_READ_ONLY');
    return this.#run(() => {
      let begun = false;
      let commitAttempted = false;
      let rollbackAttempted = false;
      try {
        this.#database.exec('BEGIN IMMEDIATE');
        begun = true;
        const snapshot = dispatchIntentEnabled(this.#configuration)
          ? this.#validateDispatchProfile(validationOptions) : null;
        const result = operation(snapshot);
        if (this.#hooks?.beforeCommit) this.#hooks.beforeCommit(name);
        commitAttempted = true;
        this.#database.exec('COMMIT');
        begun = false;
        inspectFile(this.#configuration, this.#identity);
        if (this.#hooks?.afterCommit) this.#hooks.afterCommit(name);
        return result;
      } catch (error) {
        if (begun && !commitAttempted) {
          try {
            rollbackAttempted = true;
            this.#database.exec('ROLLBACK');
            begun = false;
          } catch {
            this.#quarantined = true;
            fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_ROLLBACK_FAILED');
          }
        }
        if (commitAttempted) {
          this.#quarantined = true;
          fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_COMMIT_OUTCOME_UNKNOWN');
        }
        throw failure(
          knownCode(error) ?? 'ZENON_FUNDING_PAYER_RECOVERY_STORE_TRANSACTION_FAILED',
        );
      } finally {
        if (begun && !rollbackAttempted) {
          try { this.#database.exec('ROLLBACK'); }
          catch { this.#quarantined = true; }
        }
      }
    }, 'WRITE');
  }

  // Include the verified readback in the committing transaction. Waiting
  // for the next lookup would miss a loss immediately after this write.
  #writeCustody(tag, name, operation, { key = null, unobserved = null } = {}) {
    // V3+ request writes select the pair during the full BEGIN IMMEDIATE
    // scan. The selection expires here and never substitutes for readback.
    const selection = key !== null && dispatchIntentEnabled(this.#configuration)
      ? custodySelection(key) : null;
    return this.#write(name, snapshot => {
      if (selection !== null && snapshot === null) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
      const record = operation(snapshot, selection);
      this.#pendingHistory?.checksums.add(tag + record.checksum);
      return record;
    }, { selection, unobserved });
  }

  // Only a funding operation can advance the witness. Compute it from the
  // readback in the transaction, but publish it only after #write confirms
  // commit. A rollback leaves the last committed witness in place.
  #writeFunding(name, operation, checkpoint) {
    if (!originalPaymentCheckpointEnabled(this.#configuration)) return this.#write(name, operation);
    let next;
    const result = this.#write(name, snapshot => {
      const current = operation();
      next = v6OwnerWitness(snapshot.ownerEpoch, current, checkpoint ?? snapshot.serializedCheckpoint);
      return current;
    });
    // A completion is tied to the funding view that validated its links.
    this.#writerHistory?.completed.clear();
    this.#v6Witness = next;
    return result;
  }

  load() {
    return this.#run(() => {
      try {
        const snapshot = dispatchIntentEnabled(this.#configuration) ? this.#validateDispatchProfile() : null;
        const read = this.#checkpointRead;
        if (read !== null) {
          if (read.checkpoint === null || read.confirmed || snapshot?.serializedCheckpoint !== read.serialized) {
            fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
          }
          read.confirmed = true;
        }
        return snapshot === null ? this.#read() : snapshot.current;
      }
      catch {
        this.#quarantined = true;
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
      }
    });
  }

  #requireCustody() {
    if (!custodyEnabled(this.#configuration)) {
      fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CUSTODY_NOT_ENABLED');
    }
  }

  #custodyState() {
    try {
      const current = this.#read();
      const { count } = validateCustodyRows(this.#database, this.#configuration, current);
      return { current, count };
    } catch (error) {
      this.#quarantined = true;
      throw failure(
        knownCode(error) ?? 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT',
      );
    }
  }

  #checkedCustodyRow(row, current) {
    try { return custodyRecordFromRow(row, current, this.#configuration); }
    catch {
      this.#quarantined = true;
      fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
    }
  }

  /**
   * V2/V3/V4 custody. Exact input: grantId, requestId, originalRequestJson,
   * originalBodyBase64 and serviceResourceUrl. The explicit key must match
   * the canonical request JSON. No funding binding or credential is accepted.
   */
  retainOriginalRequest(input) {
    this.#requireCustody();
    if (arguments.length !== 1) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT');
    return this.#retainOriginal(input, false);
  }

  /** A V6 submitter must win a fresh insert, even for identical request bytes. */
  retainNewOriginalRequestV6(input) {
    if (!originalPaymentCheckpointEnabled(this.#configuration)) {
      fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_ORIGINAL_PAYMENT_CHECKPOINT_NOT_ENABLED');
    }
    if (arguments.length !== 1) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT');
    return this.#retainOriginal(input, true);
  }

  #retainOriginal(input, fresh) {
    const captured = custodyRetainInput(input);
    const unobserved = fresh ? { grantId: captured.key.grantId, keys: [] } : null;
    return this.#writeCustody('O', 'retainOriginalRequest', (snapshot, selection) => {
      const { current, count } = snapshot ?? this.#custodyState();
      if (current === null) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_TRANSITION');
      if (fresh && (current.status !== 'BOUND' || current.ambiguityLatched || unobserved.keys.length !== 0)) {
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CUSTODY_OUTCOME_UNKNOWN');
      }
      this.#rejectCustodyQuarantine(selection);
      const existing = selection === null ? this.#originalForKey(captured.key, current) : selection.original;
      if (fresh && existing !== null) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CONFLICT');
      let candidate;
      let serialized;
      try {
        candidate = CUSTODY_CAPTURE(captured.original, custodyBinding(current));
        if (candidate.grantId !== captured.key.grantId
            || candidate.requestId !== captured.key.requestId
            || candidate.serviceResourceUrl
              !== this.#configuration.custodyPolicy.serviceResourceUrl) {
          fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT');
        }
        serialized = CUSTODY_SERIALIZE(candidate);
      } catch {
        fail(existing === null
          ? 'ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT'
          : 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CONFLICT');
      }
      if (existing !== null) {
        if (CUSTODY_SERIALIZE(existing) !== serialized) {
          fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CONFLICT');
        }
        return existing;
      }
      if (count >= this.#configuration.custodyPolicy.maxRequests) {
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CUSTODY_CAPACITY');
      }
      const inserted = this.#database.prepare(
        'INSERT INTO original_service_requests(grant_id,request_id,funding_singleton,payment_hash,network,service_resource_url,envelope) VALUES(?,?,1,?,?,?,?)',
      ).run(
        candidate.grantId,
        candidate.requestId,
        candidate.paymentHash,
        candidate.network,
        candidate.serviceResourceUrl,
        serialized,
      );
      if (inserted.changes !== 1) {
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_TRANSACTION_FAILED');
      }
      const stored = this.#database.prepare(
        'SELECT * FROM original_service_requests WHERE grant_id=? AND request_id=?',
      ).get(candidate.grantId, candidate.requestId);
      if (stored?.envelope !== serialized) {
        this.#quarantined = true;
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
      }
      return this.#checkedCustodyRow(stored, current);
    }, { key: captured.key, unobserved });
  }

  #originalForKey(key, current) {
    const row = this.#database.prepare(
      'SELECT * FROM original_service_requests WHERE grant_id=? AND request_id=?',
    ).get(key.grantId, key.requestId);
    return row === undefined ? null : this.#checkedCustodyRow(row, current);
  }

  getOriginalRequest(input) {
    this.#requireCustody();
    if (arguments.length !== 1) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT');
    let key;
    try { key = CUSTODY_KEY(input); }
    catch { fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT'); }
    return this.#run(() => {
      if (originalPaymentCheckpointEnabled(this.#configuration)) return this.#readV6Custody(key).original;
      try {
        const { current } = this.#custodyState();
        return this.#originalForKey(key, current);
      } catch (error) {
        this.#quarantined = true;
        throw failure(
          knownCode(error) ?? 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT',
        );
      }
    });
  }


  #requireDispatchIntent() {
    if (!dispatchIntentEnabled(this.#configuration)) {
      fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_DISPATCH_INTENT_NOT_ENABLED');
    }
  }

  #requireCustodyQuarantine() {
    if (!custodyQuarantineEnabled(this.#configuration)) {
      fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CUSTODY_QUARANTINE_NOT_ENABLED');
    }
  }

  #rejectCustodyQuarantine(selection) {
    if (!custodyQuarantineEnabled(this.#configuration)) return;
    if (selection === null) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
    if (selection.quarantine !== null) {
      fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CUSTODY_OUTCOME_UNKNOWN');
    }
  }

  /**
   * V4-only, insert-only grant quarantine, bound to the exact stored funding
   * headers and custody policy. Repeated identical latches return the existing
   * record without resetting it. There is no clear/delete/reset API.
   *
   * This records caller-declared local uncertainty, not an authenticated event,
   * a funding transition, response receipt, crash journal or retry authority.
   * Native retain/intent-write paths refuse this grant while records remain
   * readable. Another grant is not implicitly quarantined or authorized.
   * Callers must explicitly latch after detecting uncertainty; older owners do
   * not automatically persist their volatile flags through this new method.
   */
  latchOriginalRequestCustodyQuarantine(input) {
    this.#requireCustodyQuarantine();
    if (arguments.length !== 1) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT');
    const grantId = custodyQuarantineGrant(input);
    return this.#writeCustody('Q', 'latchOriginalRequestCustodyQuarantine', () => {
      const current = this.#read();
      if (current === null) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_TRANSITION');
      const prior = this.#database.prepare(
        'SELECT * FROM original_custody_quarantines WHERE grant_id=?',
      ).get(grantId);
      if (prior !== undefined) return custodyQuarantineForRow(prior, current, this.#configuration);
      const count = this.#database.prepare('SELECT COUNT(*) AS count FROM original_custody_quarantines').get()?.count;
      if (count >= this.#configuration.custodyPolicy.maxRequests) {
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CUSTODY_QUARANTINE_CAPACITY');
      }
      const record = custodyQuarantineRecord(grantId, current, this.#configuration);
      const text = canonicalJson(record);
      const inserted = this.#database.prepare(
        'INSERT INTO original_custody_quarantines(grant_id,funding_singleton,envelope) VALUES(?,1,?)',
      ).run(grantId, text);
      const stored = this.#database.prepare(
        'SELECT * FROM original_custody_quarantines WHERE grant_id=?',
      ).get(grantId);
      if (inserted.changes !== 1 || stored?.envelope !== text) {
        this.#quarantined = true;
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
      }
      return custodyQuarantineForRow(stored, current, this.#configuration);
    });
  }

  /** V4 DATA only. Null is no recorded quarantine, never permission to send. */
  getOriginalRequestCustodyQuarantine(input) {
    this.#requireCustodyQuarantine();
    if (arguments.length !== 1) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT');
    const grantId = custodyQuarantineGrant(input);
    return this.#run(() => {
      if (originalPaymentCheckpointEnabled(this.#configuration)) return this.#readV6Custody({ grantId }).quarantine;
      this.#validateDispatchProfile();
      const row = this.#database.prepare(
        'SELECT * FROM original_custody_quarantines WHERE grant_id=?',
      ).get(grantId);
      return row === undefined ? null
        : custodyQuarantineForRow(row, this.#read(), this.#configuration);
    });
  }


  #requireResponseObservation() {
    if (!responseObservationEnabled(this.#configuration)) {
      fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_RESPONSE_OBSERVATION_NOT_ENABLED');
    }
  }

  /**
   * V5-only insert-only caller-declared response observation. This is NOT a
   * server receipt, authenticated event, delivery proof or permission to send.
   * The raw store handle is a trusted local writer; it must not be exposed to
   * untrusted clients. Only the strict existing 200-response JSON grammar is
   * accepted. Original, intent, funding and policy bindings are store-derived.
   * No intent is removed. A quarantine is never cleared; even an identical
   * write is refused once this grant is quarantined. Existing records remain
   * readable as powerless DATA. There is no migration, repair or reset API.
   */
  recordOriginalResponseObservation(input) {
    this.#requireResponseObservation();
    const code = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT';
    if (arguments.length !== 1) fail(code);
    const value = exactDataObject(input, ['grantId', 'requestId', 'responseJson'], code);
    let key;
    try { key = CUSTODY_KEY({ grantId: value.grantId, requestId: value.requestId }); }
    catch { fail(code); }
    responseObservationText(value.responseJson, code);
    return this.#writeCustody('R', 'recordOriginalResponseObservation', ({ current }, selection) => {
      if (current === null || current.status !== 'BOUND') {
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_TRANSITION');
      }
      this.#rejectCustodyQuarantine(selection);
      const { original, intent, response } = selection;
      if (original === null || intent === null) {
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_TRANSITION');
      }
      const candidate = responseObservationRecord(
        key, current, this.#configuration, original, intent, value.responseJson,
      );
      const text = canonicalJson(candidate);
      if (response !== null) {
        if (canonicalJson(response) !== text) {
          fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_RESPONSE_OBSERVATION_CONFLICT');
        }
        return response;
      }
      const inserted = this.#database.prepare(
        'INSERT INTO original_response_observations(grant_id,request_id,envelope) VALUES(?,?,?)',
      ).run(key.grantId, key.requestId, text);
      const stored = this.#database.prepare(
        'SELECT * FROM original_response_observations WHERE grant_id=? AND request_id=?',
      ).get(key.grantId, key.requestId);
      if (inserted.changes !== 1 || stored?.envelope !== text) {
        this.#quarantined = true;
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
      }
      return responseObservationForRow(stored, this.#database, this.#configuration, current);
    }, { key });
  }

  /** V5 DATA only; null is absence of an observation, never a failed-send proof. */
  getOriginalResponseObservation(input) {
    this.#requireResponseObservation();
    if (arguments.length !== 1) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT');
    let key;
    try { key = CUSTODY_KEY(input); }
    catch { fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT'); }
    return this.#run(() => {
      if (originalPaymentCheckpointEnabled(this.#configuration)) return this.#readV6Custody(key).response;
      this.#validateDispatchProfile();
      const row = this.#database.prepare(
        'SELECT * FROM original_response_observations WHERE grant_id=? AND request_id=?',
      ).get(key.grantId, key.requestId);
      return row === undefined ? null
        : responseObservationForRow(row, this.#database, this.#configuration, this.#read());
    });
  }

  /**
   * V5 bounded selected-grant DATA after full-store validation. An unobserved
   * intent remains POSSIBLY_ATTEMPTED, not retry authority. An empty list is
   * neither a quarantine clear nor current funding/payer/provider permission.
   */
  listUnobservedOriginalDispatchKeys(input) {
    this.#requireResponseObservation();
    if (arguments.length !== 1) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT');
    const grantId = custodyQuarantineGrant(input);
    return this.#run(() => {
      if (originalPaymentCheckpointEnabled(this.#configuration)) {
        const keys = [];
        this.#validateDispatchProfile({ unobserved: { grantId, keys } });
        return Object.freeze(keys);
      }
      this.#validateDispatchProfile();
      try {
        const rows = this.#database.prepare(
          'SELECT i.grant_id,i.request_id FROM original_dispatch_intents AS i'
          + ' LEFT JOIN original_response_observations AS r ON r.grant_id=i.grant_id AND r.request_id=i.request_id'
          + ' WHERE i.grant_id=? AND r.grant_id IS NULL ORDER BY i.grant_id,i.request_id LIMIT ?',
        ).all(grantId, this.#configuration.custodyPolicy.maxRequests + 1);
        if (rows.length > this.#configuration.custodyPolicy.maxRequests) {
          fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
        }
        return deepFreeze(rows.map(row => CUSTODY_KEY({ grantId: row.grant_id, requestId: row.request_id })));
      } catch {
        this.#quarantined = true;
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
      }
    });
  }

  /** Single-key V6 DATA. No headers, checkpoint bytes or dispatch authority. */
  getOriginalRecoverySnapshotV6(input) {
    if (arguments.length !== 1) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT');
    return this.#linkedSnapshotV6(input, 'RECOVERY');
  }

  /** Admission reads include global capacity and pending work on this grant only. */
  getOriginalSubmissionSnapshotV6(input) {
    if (arguments.length !== 1) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT');
    return this.#linkedSnapshotV6(input, 'SUBMISSION');
  }

  // The fixed paired owner reads a linked row and then independently loads
  // funding. Join the caller's checkpoint to both committed reads without
  // retaining any payment bytes on the handle after this synchronous call.
  readStoppedOriginalAtCheckpointV6(key, expectedPins, readState) {
    const invalid = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT';
    if (arguments.length !== 3 || this.#inspection === null || this.#active
        || this.#checkpointRead !== null || typeof readState !== 'function') fail(invalid);
    this.#assertUsable();
    const selected = CUSTODY_KEY(key);
    const pins = originalPaymentCheckpointPins(expectedPins, invalid);
    const read = { selected, checkpoint: null, serialized: null, present: false, confirmed: false };
    this.#checkpointRead = read;
    try {
      // The fixed owner runs outside transactions. Both reads must return
      // through the normal commit and file-identity checks.
      const state = readState(selected);
      if (!read.confirmed || this.#closed || this.#quarantined || read.present !== (state !== null)
          || (state !== null && (typeof state !== 'object' || utilTypes.isProxy(state)
            || utilTypes.isPromise(state) || !Object.isFrozen(state)))) fail(invalid);
      // The second transaction reconstructed the identical bytes. Never
      // expose the first checkpoint unless all eight external pins match.
      try { matchCheckpointPins(read.checkpoint, pins); }
      catch (error) { this.#quarantined = true; throw error; }
      return Object.freeze({ state, checkpoint: read.checkpoint });
    } finally {
      this.#checkpointRead = null;
    }
  }

  // Only a stopped reader can pair the full load with the selected records.
  // The load stays inside the owner. The public recovery snapshot remains redacted.
  loadWithOriginalRecoverySnapshotV6(input) {
    if (arguments.length !== 1 || this.#inspection === null) {
      fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT');
    }
    return this.#linkedSnapshotV6(input, 'PAIRED');
  }

  #linkedSnapshotV6(input, mode) {
    const submission = mode === 'SUBMISSION';
    if (!originalPaymentCheckpointEnabled(this.#configuration)) {
      fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_ORIGINAL_PAYMENT_CHECKPOINT_NOT_ENABLED');
    }
    let key;
    try { key = CUSTODY_KEY(input); }
    catch { fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT'); }
    return this.#run(() => {
      // Derive both decisions from the same validated, ordered rows. Neither
      // the global key list nor another request's identity leaves this call.
      const options = submission
        ? { checkRequestOrder: true, unobserved: { grantId: key.grantId, keys: [] } } : undefined;
      const { current, original, intent, response, quarantine, count } =
        this.#readV6Custody(key, options, mode === 'PAIRED');
      const snapshot = Object.freeze({
        grantId: key.grantId, requestId: key.requestId,
        funding: current === null ? null : Object.freeze({
          ...custodyBinding(current), revision: current.revision, status: current.status,
          ambiguityLatched: current.ambiguityLatched,
        }),
        original, dispatchIntent: intent, responseObservation: response, quarantine,
        ...(submission ? {
          atCapacity: count === this.#configuration.custodyPolicy.maxRequests,
          otherDispatchPending: options.unobserved.keys.some(item => item.requestId !== key.requestId),
        } : {}),
      });
      return mode === 'PAIRED' ? Object.freeze({ current, snapshot }) : snapshot;
    });
  }

  #readV6Custody(key, options, paired = false) {
    const selection = custodySelection(key);
    const snapshot = this.#validateDispatchProfile({ ...options, selection });
    if (snapshot === null) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
    const read = this.#checkpointRead;
    if (read !== null) {
      if (!paired || read.checkpoint !== null || snapshot.checkpoint === null
          || key.grantId !== read.selected.grantId || key.requestId !== read.selected.requestId) {
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
      }
      read.present = selection.original !== null;
      read.checkpoint = snapshot.checkpoint;
      read.serialized = snapshot.serializedCheckpoint;
    }
    selection.current = snapshot.current;
    selection.count = snapshot.count;
    return selection;
  }

  #validateDispatchProfile(options) {
    try {
      const writerHistory = this.#writerHistory === null ? null : newWriterHistory();
      const { ownerEpoch, current, count, serializedCheckpoint, checkpoint, custodyDigest } = validateDatabase(
        this.#database, this.#configuration, {
          ...options, writerHistory, previousCompleted: this.#writerHistory?.completed,
          inspection: this.#inspection === null ? null : 'READ',
        },
      );
      if (originalPaymentCheckpointEnabled(this.#configuration)
          && (v6OwnerWitness(ownerEpoch, current, serializedCheckpoint) !== this.#v6Witness
            || (this.#inspection !== null && custodyDigest !== this.#inspection.custodyDigest))) {
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
      }
      if (writerHistory !== null) {
        for (const entry of this.#writerHistory.checksums) {
          if (!writerHistory.checksums.has(entry)) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
        }
        this.#pendingHistory = writerHistory;
      }
      // Only the current operation can use this pre-mutation observation.
      return this.#database.isTransaction === true ? { ownerEpoch, current, count, serializedCheckpoint, checkpoint } : null;
    }
    catch {
      this.#quarantined = true;
      fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
    }
  }

  /**
   * V3 insert-only metadata fence. This is not an attempt receipt or send grant.
   * The original, BOUND funding and policy are derived from this actual store.
   * A repeated call is refused even when the canonical intent is identical.
   */
  fenceOriginalDispatchIntent(input) {
    this.#requireDispatchIntent();
    if (arguments.length !== 1) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT');
    let key;
    try { key = CUSTODY_KEY(input); }
    catch { fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT'); }
    const unobserved = originalPaymentCheckpointEnabled(this.#configuration)
      ? { grantId: key.grantId, keys: [] } : null;
    return this.#writeCustody('I', 'fenceOriginalDispatchIntent', ({ current }, selection) => {
      if (current === null || current.status !== 'BOUND') {
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_TRANSITION');
      }
      this.#rejectCustodyQuarantine(selection);
      const { original } = selection;
      if (original === null) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_TRANSITION');
      if (selection.intent !== null) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_DISPATCH_INTENT_EXISTS');
      // Recheck the grant under BEGIN IMMEDIATE. Admission reserved nothing.
      if (unobserved !== null && unobserved.keys.length !== 0) {
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CUSTODY_OUTCOME_UNKNOWN');
      }
      const intent = INTENT_CAPTURE(original, dispatchIntentBinding(current, this.#configuration.custodyPolicy));
      const text = INTENT_SERIALIZE(intent);
      const inserted = this.#database.prepare(
        'INSERT INTO original_dispatch_intents(grant_id,request_id,envelope) VALUES(?,?,?)',
      ).run(key.grantId, key.requestId, text);
      if (inserted.changes !== 1) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_TRANSACTION_FAILED');
      const stored = this.#database.prepare(
        'SELECT * FROM original_dispatch_intents WHERE grant_id=? AND request_id=?',
      ).get(key.grantId, key.requestId);
      if (stored?.envelope !== text) {
        this.#quarantined = true;
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_DISPATCH_INTENT_CONFLICT');
      }
      return dispatchIntentForRow(stored, this.#database, this.#configuration, current);
    }, { key, unobserved });
  }

  /**
   * V3-only bounded local key snapshot. Validate the complete store, including
   * every foreign-grant original and intent, before reducing records to keys.
   * This is neither an atomic/global catalog nor recovery or dispatch authority.
   */
  listOriginalRequestKeys() {
    this.#requireDispatchIntent();
    if (arguments.length !== 0) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT');
    return this.#run(() => {
      const keys = [];
      if (this.#database.isTransaction === true) {
        this.#validateDispatchProfile({ requestKeys: keys });
        return Object.freeze(keys);
      }
      this.#validateDispatchProfile();
      try {
        const { current, count } = this.#custodyState();
        const rows = this.#database.prepare(
          'SELECT * FROM original_service_requests ORDER BY grant_id,request_id LIMIT ?',
        ).all(this.#configuration.custodyPolicy.maxRequests + 1);
        if (rows.length !== count) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
        for (const row of rows) appendCustodyKey(keys, this.#checkedCustodyRow(row, current));
        return Object.freeze(keys);
      } catch {
        this.#quarantined = true;
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
      }
    });
  }

  getOriginalDispatchIntent(input) {
    this.#requireDispatchIntent();
    if (arguments.length !== 1) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT');
    let key;
    try { key = CUSTODY_KEY(input); }
    catch { fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT'); }
    return this.#run(() => {
      if (originalPaymentCheckpointEnabled(this.#configuration)) return this.#readV6Custody(key).intent;
      const snapshot = this.#validateDispatchProfile();
      try {
        const { current } = snapshot ?? this.#custodyState();
        const row = this.#database.prepare(
          'SELECT * FROM original_dispatch_intents WHERE grant_id=? AND request_id=?',
        ).get(key.grantId, key.requestId);
        return row === undefined ? null
          : dispatchIntentForRow(row, this.#database, this.#configuration, current);
      } catch {
        this.#quarantined = true;
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
      }
    });
  }

  prepare(input) {
    if (originalPaymentCheckpointEnabled(this.#configuration)) {
      fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_ORIGINAL_PAYMENT_CHECKPOINT_REQUIRED');
    }
    const pair = captureZenonFundingPostV1PayerRecoveryPair(
      input,
      this.#configuration.resourceUrl,
    );
    return this.#write('prepare', () => this.#preparePair(pair));
  }

  /**
   * V6 only: atomically retain the funding pair AND the original checkpoint.
   * Exact input: pair, serializedCheckpoint, expectedPins. Pins must come from
   * an independent retained caller reference, not be inferred from this DB.
   * An identical call reads the existing state without changing its revision,
   * status or ambiguity. No replacement, post-hoc attachment or reset exists.
   * This writes synthetic/local DATA; it does not prepare or sign a chain tx.
   */
  prepareWithOriginalPaymentCheckpoint(input) {
    if (!originalPaymentCheckpointEnabled(this.#configuration)) {
      fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_ORIGINAL_PAYMENT_CHECKPOINT_NOT_ENABLED');
    }
    const code = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT';
    if (arguments.length !== 1) fail(code);
    const values = exactDataObject(input, ['pair', 'serializedCheckpoint', 'expectedPins'], code);
    const pair = captureZenonFundingPostV1PayerRecoveryPair(values.pair, this.#configuration.resourceUrl);
    const pins = originalPaymentCheckpointPins(values.expectedPins, code);
    try {
      checkedOriginalPaymentCheckpoint(RESTORE_PAYMENT_CHECKPOINT(values.serializedCheckpoint, pins), pair, code);
    } catch { fail(code); }
    return this.#writeFunding('prepareWithOriginalPaymentCheckpoint', () => {
      const current = this.#read();
      if (current !== null) {
        const row = this.#database.prepare('SELECT singleton,envelope FROM original_payment_checkpoint WHERE singleton=1').get();
        if (current.challengeHeader !== pair.challengeHeader
            || current.paymentHeader !== pair.paymentHeader
            || row?.envelope !== values.serializedCheckpoint) {
          fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CONFLICT');
        }
        return current;
      }
      const prepared = this.#preparePair(pair);
      const inserted = this.#database.prepare('INSERT INTO original_payment_checkpoint(singleton,envelope) VALUES(1,?)')
        .run(values.serializedCheckpoint);
      const row = this.#database.prepare('SELECT singleton,envelope FROM original_payment_checkpoint WHERE singleton=1').get();
      if (inserted.changes !== 1 || row?.envelope !== values.serializedCheckpoint) {
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
      }
      originalPaymentCheckpointFromRow(row, prepared);
      return prepared;
    }, values.serializedCheckpoint);
  }

  /** V6 powerless DATA. External pins are required on EVERY read, even reopen. */
  getOriginalPaymentCheckpoint(expectedPins) {
    if (!originalPaymentCheckpointEnabled(this.#configuration)) {
      fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_ORIGINAL_PAYMENT_CHECKPOINT_NOT_ENABLED');
    }
    const code = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT';
    if (arguments.length !== 1) fail(code);
    const pins = originalPaymentCheckpointPins(expectedPins, code);
    return this.#run(() => {
      const snapshot = this.#validateDispatchProfile();
      if (snapshot === null) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT');
      // The scan rebuilt this frozen checkpoint from the current row. Match
      // every independent pin before release, including on repeated reads.
      const { checkpoint } = snapshot;
      if (checkpoint === null) return null;
      matchCheckpointPins(checkpoint, pins);
      return checkpoint;
    });
  }

  #preparePair(pair) {
    const current = this.#read();
    if (current !== null) {
      if (
        current.challengeHeader !== pair.challengeHeader
        || current.paymentHeader !== pair.paymentHeader
      ) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_CONFLICT');
      return current;
    }
    const persisted = envelope(
      pair,
      1,
      ZENON_FUNDING_PAYER_RECOVERY_STATUS.PREPARED,
      false,
    );
    const headerDigests = fundingHeaderDigests(pair);
    const text = canonicalJson(persisted);
    this.#database.prepare(
      'INSERT INTO payer_recovery_state(singleton,revision,status,ambiguity_latched,challenge_digest,payment_digest,envelope) VALUES(1,?,?,?,?,?,?)',
    ).run(
      persisted.revision,
      persisted.status,
      0,
      headerDigests.challengeDigest,
      headerDigests.paymentDigest,
      text,
    );
    return this.#read(text);
  }

  fenceAttempt(expectedStatus) {
    if (
      expectedStatus !== ZENON_FUNDING_PAYER_RECOVERY_STATUS.PREPARED
      && expectedStatus !== ZENON_FUNDING_PAYER_RECOVERY_STATUS.OUTCOME_UNKNOWN
    ) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT');
    return this.#writeFunding('fenceAttempt', () => {
      const current = this.#read();
      if (current === null || current.status !== expectedStatus) {
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_TRANSITION');
      }
      const nextEnvelope = envelope(
        current,
        current.revision + 1,
        ZENON_FUNDING_PAYER_RECOVERY_STATUS.ATTEMPT_FENCED,
        current.ambiguityLatched
          || expectedStatus === ZENON_FUNDING_PAYER_RECOVERY_STATUS.OUTCOME_UNKNOWN,
      );
      const text = canonicalJson(nextEnvelope);
      const updated = this.#database.prepare(
        'UPDATE payer_recovery_state SET revision=?,status=?,ambiguity_latched=?,envelope=? WHERE singleton=1 AND revision=? AND status=?',
      ).run(
        nextEnvelope.revision,
        nextEnvelope.status,
        Number(nextEnvelope.ambiguityLatched),
        text,
        current.revision,
        current.status,
      );
      if (updated.changes !== 1) {
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_TRANSITION');
      }
      return this.#read(text);
    });
  }

  finishAttempt(status) {
    if (
      status !== ZENON_FUNDING_PAYER_RECOVERY_STATUS.OUTCOME_UNKNOWN
      && !TERMINAL_STATUSES.includes(status)
    ) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT');
    return this.#writeFunding('finishAttempt', () => {
      const current = this.#read();
      if (
        current === null
        || current.status !== ZENON_FUNDING_PAYER_RECOVERY_STATUS.ATTEMPT_FENCED
      ) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_TRANSITION');
      if (
        current.ambiguityLatched
        && (
          status === ZENON_FUNDING_PAYER_RECOVERY_STATUS.PAYMENT_REJECTED
          || status === ZENON_FUNDING_PAYER_RECOVERY_STATUS.PAYMENT_CONFLICT
        )
      ) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_TRANSITION');
      const ambiguityLatched = status === ZENON_FUNDING_PAYER_RECOVERY_STATUS.OUTCOME_UNKNOWN
        ? true
        : current.ambiguityLatched;
      const nextEnvelope = envelope(
        current,
        current.revision + 1,
        status,
        ambiguityLatched,
      );
      const text = canonicalJson(nextEnvelope);
      const updated = this.#database.prepare(
        'UPDATE payer_recovery_state SET revision=?,status=?,ambiguity_latched=?,envelope=? WHERE singleton=1 AND revision=? AND status=\'ATTEMPT_FENCED\'',
      ).run(
        nextEnvelope.revision,
        nextEnvelope.status,
        Number(nextEnvelope.ambiguityLatched),
        text,
        current.revision,
      );
      if (updated.changes !== 1) {
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_TRANSITION');
      }
      return this.#read(text);
    });
  }

  recoverAfterRestart() {
    return this.#writeFunding('recoverAfterRestart', () => {
      const current = this.#read();
      if (
        current === null
        || current.status !== ZENON_FUNDING_PAYER_RECOVERY_STATUS.ATTEMPT_FENCED
      ) return current;
      const nextEnvelope = envelope(
        current,
        current.revision + 1,
        ZENON_FUNDING_PAYER_RECOVERY_STATUS.OUTCOME_UNKNOWN,
        true,
      );
      const text = canonicalJson(nextEnvelope);
      const updated = this.#database.prepare(
        'UPDATE payer_recovery_state SET revision=?,status=\'OUTCOME_UNKNOWN\',ambiguity_latched=1,envelope=? WHERE singleton=1 AND revision=? AND status=\'ATTEMPT_FENCED\'',
      ).run(
        nextEnvelope.revision,
        text,
        current.revision,
      );
      if (updated.changes !== 1) {
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_TRANSITION');
      }
      return this.#read(text);
    });
  }

  /** Bounded physical-state observation for the funding-only inspector.
   * No DB handle, SQL, path rebinding, retry or operation authority escapes. */
  inspectFundingOriginalLifecycle() {
    if (arguments.length !== 0) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT');
    let databaseOpen = null;
    try { databaseOpen = readOwnedSqliteOpenState(this.#database, DatabaseSync.prototype); }
    catch { this.#quarantined = true; }
    if (databaseOpen !== !this.#closed) this.#quarantined = true;
    return Object.freeze({ payerFundingInspectionLifecycleVersion: 1, closed: this.#closed, quarantined: this.#quarantined,
      active: this.#active, databaseOpen, authority: 'NONE' });
  }

  close() {
    if (this.#closed) {
      if (!this.#closeConfirmed) fail(STORE_CLOSE_FAILED);
      return;
    }
    if (this.#active && originalPaymentCheckpointEnabled(this.#configuration)) {
      fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_REENTRANT_OPERATION');
    }
    this.#closed = true;
    try {
      if (this.#inspection !== null) {
        closeReadOnlyV6Database(this.#configuration, this.#database);
        // Closing SQLite cannot confirm a separate journal descriptor.
        if (this.#journalCloseFailed) fail(STORE_CLOSE_FAILED);
      } else {
        closeWritablePayerDatabase(this.#database);
      }
    }
    catch {
      this.#quarantined = true;
      fail(STORE_CLOSE_FAILED);
    }
    this.#closeConfirmed = true;
    this.#writerHistory = null;
    if (this.#identity) releaseStorePath(this.#configuration.databasePath, this.#identity);
  }
}

function openStore(options, creating, custody = false, dispatchIntent = false, custodyQuarantine = false,
  responseObservation = false, originalPaymentCheckpoint = false, storeAdmission = null, inspection = null,
  heldKey = null, allocate = null) {
  const inspectionOnly = inspection !== null;
  const code = 'ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_CONFIGURATION';
  if (
    options === null
    || typeof options !== 'object'
    || Array.isArray(options)
    || utilTypes.isProxy(options)
    || Object.getPrototypeOf(options) !== Object.prototype
  ) fail(code);
  const keys = Reflect.ownKeys(options);
  if (
    keys.length < (custody ? 4 : 3)
    || keys.length > (custody ? 5 : 4)
    || keys.some(key => ![
      'databasePath', 'allowedRoot', 'resourceUrl', 'testHooks',
    ].includes(key) && (!custody || key !== 'custodyPolicy'))
  ) fail(code);
  const base = Object.create(null);
  for (const key of ['databasePath', 'allowedRoot', 'resourceUrl']) {
    const descriptor = Object.getOwnPropertyDescriptor(options, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) fail(code);
    base[key] = descriptor.value;
  }
  const hookDescriptor = Object.getOwnPropertyDescriptor(options, 'testHooks');
  if (hookDescriptor && (inspectionOnly || allocate !== null || !hookDescriptor.enumerable || !Object.hasOwn(hookDescriptor, 'value'))) {
    fail(code);
  }
  const hooks = captureHooks(hookDescriptor?.value);
  let config = configuration(base);
  if (custody) {
    const descriptor = Object.getOwnPropertyDescriptor(options, 'custodyPolicy');
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) fail(code);
    let policy;
    try { policy = CUSTODY_POLICY(descriptor.value, config.resourceUrl); }
    catch { fail(code); }
    config = Object.freeze({ ...config, custodyPolicy: policy });
  }
  if (dispatchIntent) config = Object.freeze({ ...config, dispatchIntentVersion: 3 });
  if (custodyQuarantine) config = Object.freeze({ ...config, custodyQuarantineVersion: 4 });
  if (responseObservation) config = Object.freeze({ ...config, responseObservationVersion: 5 });
  if (originalPaymentCheckpoint) config = Object.freeze({ ...config, originalPaymentCheckpointVersion: 6 });
  if (OPEN_DATABASE_FILES.has(config.databasePath)) {
    fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_OWNER_BUSY');
  }
  if (inspectionOnly && API_CREDIT_HELD_DATABASES.size !== 0) {
    fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_API_CREDIT_OWNER_HELD');
  }
  OPEN_DATABASE_FILES.set(config.databasePath, null);
  let database = null;
  let identity = null;
  // Retain the observed identity even if closing the fresh file fails.
  // A later rename must not make the same file available to another owner.
  function claimFile(file) {
    for (const owned of OPEN_DATABASE_FILES.values()) {
      if (owned !== null && sameFile(owned, file)) {
        fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_OWNER_BUSY');
      }
    }
    identity = file;
    OPEN_DATABASE_FILES.set(config.databasePath, identity);
  }
  try {
    if (creating) createFile(config, allocate, claimFile);
    else claimFile(inspectFile(config));
    if (inspectionOnly) {
      const journal = inspectInactiveRollbackJournal(config);
      assertVersionHeader(config, identity);
      database = new DatabaseSync(config.databasePath, {
        allowExtension: false,
        enableDoubleQuotedStringLiterals: false,
        enableForeignKeyConstraints: true,
        readOnly: true,
        timeout: 0,
      });
      requireV6ReadIdentity(config, identity, journal);
      database.exec('PRAGMA trusted_schema = OFF');
      // Retain the selected link and optionally its grant's receipt digests.
      // Never use the selected-only fast path for an initial observation.
      const selection = heldKey === null ? null : custodySelection(heldKey);
      if (inspection === 'QUARANTINED_HISTORY') selection.history = new Map();
      const observation = runV6ReadTransaction(database, () => validateDatabase(database, config, {
        selection,
        captureServiceHistory: inspection === 'SERVICE_HISTORY',
        inspection: inspection === 'RECORDED_RESULT' ? 'OPEN' : null,
      }));
      requireV6ReadIdentity(config, identity, journal);
      if (inspection !== 'RECORDED_RESULT') {
        closeReadOnlyV6Database(config, database);
        database = null;
        requireV6ReadIdentity(config, identity, journal);
        if (selection !== null && (observation.current?.status !== 'BOUND'
            || observation.serializedCheckpoint === null || selection?.original == null
            || selection.intent === null || selection.quarantine === null || selection.response !== null)) {
          fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT');
        }
        let history;
        if (selection?.history) {
          const requests = [...selection.history.values()].sort((a, b) =>
            a.requestId < b.requestId ? -1 : a.requestId > b.requestId ? 1 : 0);
          if (requests.some(row => (row.resultCode === null) !== (row.requestId === selection.key.requestId))) {
            fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT');
          }
          history = { heldRequestCount: requests.length,
            heldHistoryDigest: digest('zenon-x402:v6-quarantined-history-v1', { grantId: selection.key.grantId, requests }) };
        }
        releaseStorePath(config.databasePath, identity);
        if (inspection === 'SERVICE_HISTORY') return observation;
        const { current, serializedCheckpoint, serviceRecordsAbsent } = observation;
        return Object.freeze({
          status: current?.status ?? 'ABSENT', revision: current?.revision ?? null,
          ambiguityLatched: current?.ambiguityLatched ?? false,
          challengeHeader: current?.challengeHeader ?? null, paymentHeader: current?.paymentHeader ?? null,
          serializedCheckpoint, serviceRecordsAbsent,
          ...(selection === null ? {} : {
            originalRequestJson: selection.original.originalRequestJson,
            custodyChecksum: selection.original.checksum, custodyStatus: selection.quarantine.status,
            dispatchIntentPresent: true, localResponsePresent: false,
            ...history,
          }),
        });
      }
      return new ZenonFundingPayerRecoverySqliteStore(config, database, identity, hooks,
        { journal, custodyDigest: observation.custodyDigest },
        v6OwnerWitness(observation.ownerEpoch, observation.current, observation.serializedCheckpoint));
    }
    const opened = openDatabase(config, identity, creating, storeAdmission, allocate !== null);
    database = opened.database;
    if (creating) {
      syncParentDirectory(config.allowedRoot);
    }
    inspectFile(config, identity);
    apiCreditStoreStage(storeAdmission, 'STORE_RETURN', config, database);
    return new ZenonFundingPayerRecoverySqliteStore(
      config,
      database,
      identity,
      hooks,
      null,
      opened.witness,
      opened.writerHistory,
    );
  } catch (error) {
    if (API_CREDIT_HELD_DATABASES.has(config.databasePath)) {
      throw failure('ZENON_FUNDING_PAYER_RECOVERY_STORE_API_CREDIT_OWNER_HELD');
    }
    let closed = knownCode(error) !== STORE_CLOSE_FAILED;
    if (inspectionOnly && database !== null) {
      closeReadOnlyV6Database(config, database);
    } else if (database !== null) {
      try {
        if (readOwnedSqliteOpenState(database, DatabaseSync.prototype) === true) closeWritablePayerDatabase(database);
      }
      catch { closed = false; }
    }
    if (closed) releaseStorePath(config.databasePath, identity);
    else fail(STORE_CLOSE_FAILED);
    throw error;
  }
}

export function createZenonFundingPayerRecoverySqliteStore(options) {
  return openStore(options, true);
}

export function openZenonFundingPayerRecoverySqliteStore(options) {
  return openStore(options, false);
}

export function createZenonFundingPayerRecoveryCustodySqliteStoreV2(options) {
  if (arguments.length !== 1) {
    fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_CONFIGURATION');
  }
  return openStore(options, true, true);
}

export function openZenonFundingPayerRecoveryCustodySqliteStoreV2(options) {
  if (arguments.length !== 1) {
    fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_CONFIGURATION');
  }
  return openStore(options, false, true);
}

/** Explicit V3 profile; no V1/V2 adoption or migration. */
export function createZenonFundingPayerRecoveryDispatchIntentSqliteStoreV3(options) {
  if (arguments.length !== 1) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_CONFIGURATION');
  return openStore(options, true, true, true);
}
export function openZenonFundingPayerRecoveryDispatchIntentSqliteStoreV3(options) {
  if (arguments.length !== 1) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_CONFIGURATION');
  return openStore(options, false, true, true);
}

/** Explicit V4 profile. V1/V2/V3 files are refused, never adopted or migrated. */
export function createZenonFundingPayerRecoveryCustodyQuarantineSqliteStoreV4(options) {
  if (arguments.length !== 1) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_CONFIGURATION');
  return openStore(options, true, true, true, true);
}
export function openZenonFundingPayerRecoveryCustodyQuarantineSqliteStoreV4(options) {
  if (arguments.length !== 1) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_CONFIGURATION');
  return openStore(options, false, true, true, true);
}


/**
 * Explicit V5 response-observation profile; V1-V4 files are refused unchanged.
 * Reuses the existing native owner/epoch, custody, intent and quarantine rules.
 * Only new selected callers opt in. No HTTP/owner/default/CLI path adopts V5.
 * This is local declared DATA, not authenticated delivery, rollback resistance,
 * crash/power-loss qualification, reconciliation or payment/retry authority.
 */
export function createZenonFundingPayerRecoveryResponseObservationSqliteStoreV5(options) {
  if (arguments.length !== 1) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_CONFIGURATION');
  return openStore(options, true, true, true, true, true);
}
export function openZenonFundingPayerRecoveryResponseObservationSqliteStoreV5(options) {
  if (arguments.length !== 1) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_CONFIGURATION');
  return openStore(options, false, true, true, true, true);
}

/**
 * Explicit V6: reuses V5 plus one insert-only original-payment checkpoint.
 * V1-V5 files are refused before writable open, never adopted or migrated.
 * Checksums/binding are local consistency only: no rollback resistance, crash
 * durability, authenticated context, settlement/retry or payment authority.
 */
export function createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6(options) {
  if (arguments.length !== 1) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_CONFIGURATION');
  return openStore(options, true, true, true, true, true, true);
}

/** Synthetic setup only. The synchronous owner must exclusively create
 * and register the selected file, close it and return dev:ino:ctimeNs. */
export function createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6WithAllocator(options, allocate) {
  if (arguments.length !== 2 || typeof allocate !== 'function' || utilTypes.isProxy(allocate)
      || utilTypes.isAsyncFunction(allocate) || utilTypes.isGeneratorFunction(allocate)) {
    fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_CONFIGURATION');
  }
  return openStore(options, true, true, true, true, true, true, null, null, null, allocate);
}
export function openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6(options) {
  if (arguments.length !== 1) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_CONFIGURATION');
  return openStore(options, false, true, true, true, true, true);
}

/** Inspect an existing V6 payer without advancing its ownership epoch. */
export function openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6ReadOnly(options) {
  if (arguments.length !== 1) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_CONFIGURATION');
  return openStore(options, false, true, true, true, true, true, null, 'RECORDED_RESULT');
}

/** Return one validated original-funding observation after the V6 reader closes. */
export function readZenonFundingPayerFundingSnapshotV6(options) {
  if (arguments.length !== 1) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_CONFIGURATION');
  return openStore(options, false, true, true, true, true, true, null, 'FUNDING_SNAPSHOT');
}

/** Observe an unanswered intent under a grant-wide quarantine. This cannot
 * determine which request caused the hold or whether execution occurred. */
export function readZenonFundingPayerQuarantinedRequestV6(options, key) {
  if (arguments.length !== 2) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_CONFIGURATION');
  return openStore(options, false, true, true, true, true, true, null, 'QUARANTINED_REQUEST', CUSTODY_KEY(key));
}

/** Also bind every original and completed response in the selected grant.
 * Only the selected intent may be missing a response. Never return the prefix. */
export function readZenonFundingPayerQuarantinedHistoryV6(options, key) {
  if (arguments.length !== 2) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_CONFIGURATION');
  return openStore(options, false, true, true, true, true, true, null, 'QUARANTINED_HISTORY', CUSTODY_KEY(key));
}

/** Observe the original checkpoint and all completed service records together. */
export function readZenonFundingPayerOriginalServiceHistoryV6(options) {
  if (arguments.length !== 1) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_CONFIGURATION');
  const { fundingCheckpointSha256, historyDigest, ownerEpoch, requests } =
    readZenonFundingPayerFundingAndServiceHistoryV6(options);
  return Object.freeze({ fundingCheckpointSha256, historyDigest, ownerEpoch, requests });
}

/** Include the BOUND funding revision and ambiguity flag from the same read transaction. */
export function readZenonFundingPayerFundingAndServiceHistoryV6(options) {
  if (arguments.length !== 1) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_CONFIGURATION');
  return openStore(options, false, true, true, true, true, true, null, 'SERVICE_HISTORY');
}

/** SOURCE ONLY: the selected private owner reaches native open and the actual
 * epoch transaction. Existing V6 only; no caller hook or cleanup authority. */
export function openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6WithApiCreditStoreOwner(options, storeAdmission) {
  if (arguments.length !== 2) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_CONFIGURATION');
  validateApiCreditStoreOwnerAdmission(storeAdmission);
  if (API_CREDIT_HELD_DATABASES.size !== 0) fail('ZENON_FUNDING_PAYER_RECOVERY_STORE_API_CREDIT_OWNER_HELD');
  return openStore(options, false, true, true, true, true, true, storeAdmission);
}
