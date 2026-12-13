// Native source candidate. Parser checks do not execute or qualify SQLite.
import { createApiCreditFundingGrantRecoveryRecord, inspectApiCreditFundingGrantRecoveryRecord } from './api-credit-funding-grant-recovery-record.js';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { types } from 'node:util';
import { inspectOriginalFundingSpendingState, requireOriginalFundingSpendingStateTransition } from './original-funding-spending-reservations.js';
import { captureOriginalFundingSpendingSqliteProfile, requireOriginalFundingSpendingSqliteOwnership,
  nextOriginalFundingSpendingSqliteOwnership } from './original-funding-spending-sqlite-profile.js';
import { createOriginalFundingSignerIntent, inspectOriginalFundingSignerRecord, completeOriginalFundingSignerRecord,
  requireOriginalFundingSignerRecordTransition } from './original-funding-signer-custody.js';
import { createOriginalFundingSignerContextIntent, inspectOriginalFundingSignerContextRecord,
  completeOriginalFundingSignerContextRecord } from './original-funding-signer-context-custody.js';

const F = Object.freeze, EXEC = DatabaseSync.prototype.exec, PREPARE = DatabaseSync.prototype.prepare;
const SCHEMA = new Map([
  ['original_spending_meta_v1', 'CREATE TABLE original_spending_meta_v1(singleton INTEGER PRIMARY KEY CHECK(singleton=1), version INTEGER NOT NULL CHECK(version=1), store_id TEXT NOT NULL CHECK(length(store_id) BETWEEN 1 AND 128), policy_json TEXT NOT NULL CHECK(length(CAST(policy_json AS BLOB)) BETWEEN 1 AND 8192), owner_id TEXT NOT NULL CHECK(length(owner_id) BETWEEN 1 AND 128), owner_epoch INTEGER NOT NULL CHECK(owner_epoch BETWEEN 1 AND 9007199254740990)) STRICT'],
  ['original_spending_state_v1', 'CREATE TABLE original_spending_state_v1(singleton INTEGER PRIMARY KEY CHECK(singleton=1), revision INTEGER NOT NULL CHECK(revision BETWEEN 0 AND 9007199254740990), state_json TEXT NOT NULL CHECK(length(CAST(state_json AS BLOB)) BETWEEN 1 AND 1048576)) STRICT'],
]);
const SIGNER_SCHEMA = ['original_spending_signer_v1', 'CREATE TABLE original_spending_signer_v1(payment_id TEXT PRIMARY KEY CHECK(length(payment_id) BETWEEN 1 AND 128), record_json TEXT NOT NULL CHECK(length(CAST(record_json AS BLOB)) BETWEEN 1 AND 16384)) STRICT'];
const SIGNER_CONTEXT_SCHEMA = ['original_spending_signer_v2', 'CREATE TABLE original_spending_signer_v2(payment_id TEXT PRIMARY KEY CHECK(length(payment_id) BETWEEN 1 AND 128), record_json TEXT NOT NULL CHECK(length(CAST(record_json AS BLOB)) BETWEEN 1 AND 196608)) STRICT'];
const GRANT_QUERY_SCHEMA = ['original_spending_grant_query_v1', 'CREATE TABLE original_spending_grant_query_v1(payment_id TEXT PRIMARY KEY CHECK(length(payment_id) BETWEEN 1 AND 128), record_json TEXT NOT NULL CHECK(length(CAST(record_json AS BLOB)) BETWEEN 1 AND 131072)) STRICT'];
function fail(code) { const e = new TypeError('ORIGINAL_SPENDING_SQLITE_' + code); Object.defineProperty(e, 'stack', { value: e.message }); throw F(e); }
function check(value) { if (!value) fail('CORRUPT'); }

// Signer and grant-query writes do not advance the budget revision. Bind
// both ordered tables to the exact journal text seen on this inspection.
function inspectionFingerprint(journal, signerRecords, grantRecords) {
  const hash = createHash('sha256');
  function field(text) {
    hash.update(String(text.length) + ':').update(text, 'utf16le');
  }
  field(journal);
  for (const records of [signerRecords, grantRecords]) {
    hash.update(String(records.size) + ':');
    for (const [paymentId, record] of records) {
      field(paymentId);
      field(record.raw);
    }
  }
  return hash.digest('hex');
}

function recordDigest(raw) {
  return createHash('sha256').update(raw, 'utf16le').digest('hex');
}
// Both signer formats use flat canonical objects. Only these two fields
// may differ when a second handle completes a previously observed intent.
function intentDigest(validatedResult) {
  const intent = JSON.parse(validatedResult);
  intent.phase = 'INTENT';
  intent.signedBlockJson = null;
  return recordDigest(JSON.stringify(intent));
}

// Check which journal events could account for the revisions since the last
// confirmed read, or since the empty budget on a fresh connection.
function checkObservedHistory(previous, next) {
  check(next.lastDay >= previous.lastDay && next.reservations.length >= previous.reservations.length);
  const revisions = next.revision - previous.revision;
  let changes = 0, earliest = previous.lastDay, latest = previous.lastDay;
  let canRepeatUnknown = false, retainedUnknown = false;
  for (const [i, row] of next.reservations.entries()) {
    const old = previous.reservations[i];
    if (old === undefined) {
      check(row.reservedDay >= earliest);
      earliest = row.reservedDay;
      latest = Math.max(latest, row.reservedDay);
      changes++;
    } else {
      for (const key of ['paymentId', 'originalDigest', 'network', 'asset', 'recipient', 'amount', 'reservedDay']) {
        check(row[key] === old[key]);
      }
      if (old.status === 'SPENT') {
        check(row.status === 'SPENT' && row.spentDay === old.spentDay);
        continue;
      }
      if (old.status === 'UNKNOWN') check(row.status !== 'RESERVED');
    }
    if (row.status === 'RESERVED') continue;
    // Extra UNKNOWN observations can precede a newly recorded spend.
    canRepeatUnknown = true;
    if (row.status === 'SPENT') {
      check(row.spentDay >= previous.lastDay);
      latest = Math.max(latest, row.spentDay);
      changes++;
    } else if (old?.status === 'UNKNOWN') {
      retainedUnknown = true;
    } else {
      // The first UNKNOWN has no stored date and can fall on the last day.
      latest = next.lastDay;
      changes++;
    }
  }
  check(changes <= revisions && (changes === revisions || canRepeatUnknown));
  // Advancing beyond every required event needs a separate observation.
  check(latest === next.lastDay || (retainedUnknown && changes < revisions));
}

/** Borrow a dedicated, already configured connection. The caller owns physical
 * file admission, mount/quota checks and physical close. No connection is opened
 * here. Every operation checks the selected owner epoch inside BEGIN IMMEDIATE.
 * This is not independent authentication against an actor rewriting the file. */
export function openOriginalFundingSpendingSqliteStore(database, profileInput) {
  if (arguments.length !== 2) fail('INPUT');
  return openStore(database, profileInput, false);
}
/** Source-only application data profile: the original two budget tables plus
 * one bounded signer-evidence table under the SAME epoch/transaction checks.
 * No adoption/migration of a two-table file, signer call inside SQL, automatic
 * recovery, replacement, intent reset or permission from a historical row. */
export function openOriginalFundingSpendingSignerCustodySqliteStore(database, profileInput) {
  if (arguments.length !== 2) fail('INPUT');
  return openStore(database, profileInput, true);
}
/** Current application profile; v1 signer files are retained/refused, not migrated. */
export function openOriginalFundingSpendingSignerContextSqliteStore(database, profileInput) {
  if (arguments.length !== 2) fail('INPUT'); return openStore(database, profileInput, true, true);
}
/** Four-table first-product profile. Old budget/signer files remain unchanged
 * and are refused rather than migrated. No external callback is run in SQL. */
export function openOriginalFundingSpendingGrantRecoverySqliteStore(database, profileInput) {
  if (arguments.length !== 2) fail('INPUT'); return openStore(database, profileInput, true, true, true);
}

/** Observe retained history on a dedicated query-only connection. */
export function openOriginalFundingSpendingInspectionSqliteStore(database, profileInput, spendingStoreProfile) {
  if (arguments.length !== 3
      || (spendingStoreProfile !== 'SIGNER_CONTEXT_V1' && spendingStoreProfile !== 'GRANT_RECOVERY_V1')) fail('INPUT');
  return openStore(database, profileInput, true, true, spendingStoreProfile === 'GRANT_RECOVERY_V1', true);
}

function openStore(database, profileInput, signerCustodyEnabled, signerContextEnabled = false, grantRecoveryEnabled = false, inspectionOnly = false) {
  const profile = captureOriginalFundingSpendingSqliteProfile(profileInput);
  if (inspectionOnly && profile.mode !== 'OPEN_EXISTING') fail('INPUT');
  if (database === null || typeof database !== 'object' || types.isProxy(database) || Object.getPrototypeOf(database) !== DatabaseSync.prototype) fail('DATABASE');
  const policy = profile.policy, token = profile.ownerToken, policyJson = JSON.stringify(policy), cache = new Map();
  const selectedSignerSchema = signerContextEnabled ? SIGNER_CONTEXT_SCHEMA : SIGNER_SCHEMA;
  const schema = new Map(SCHEMA); if (signerCustodyEnabled) schema.set(...selectedSignerSchema); if (grantRecoveryEnabled) schema.set(...GRANT_QUERY_SCHEMA);
  const signerTable = selectedSignerSchema[0], inspectSigner = signerContextEnabled ? inspectOriginalFundingSignerContextRecord : inspectOriginalFundingSignerRecord;
  let closed = false, busy = false, held = false, lastRevision = null, transactions = 0, transferred = false;
  let openingFingerprint = null, confirmedBudget = null;
  const confirmedSigners = new Map(), confirmedGrants = new Map();
  const exec = sql => Reflect.apply(EXEC, database, [sql]);
  function statement(sql) { if (!cache.has(sql)) cache.set(sql, Reflect.apply(PREPARE, database, [sql])); return cache.get(sql); }
  const get = (sql, ...args) => statement(sql).get(...args);
  const all = (sql, ...args) => statement(sql).all(...args);
  const run = (sql, ...args) => statement(sql).run(...args);
  function retire() {
    if (!busy && closed) {
      cache.clear(); database = null; openingFingerprint = null;
      confirmedBudget = null; confirmedSigners.clear(); confirmedGrants.clear();
    }
  }
  function usable() { if (closed || held || busy) fail(closed ? 'CLOSED' : held ? 'HELD' : 'BUSY'); }
  function settings() {
    check(get('PRAGMA main.journal_mode').journal_mode === 'delete');
    if (inspectionOnly) check(get('PRAGMA query_only').query_only === 1);
    check([2, 3].includes(get('PRAGMA main.synchronous').synchronous));
    check(get('PRAGMA temp_store').temp_store === 2 && get('PRAGMA foreign_keys').foreign_keys === 1);
    check(get('PRAGMA ignore_check_constraints').ignore_check_constraints === 0);
    const timeout = get('PRAGMA busy_timeout').timeout; check(Number.isSafeInteger(timeout) && timeout >= 0 && timeout <= 100);
    const databases = all('PRAGMA database_list'), main = databases.find(r => r.name === 'main');
    check(main !== undefined && main.file === profile.databasePath && databases.every(r => r.name === 'main' || r.name === 'temp'));
    if (databases.some(r => r.name === 'temp')) check(all("SELECT name FROM temp.sqlite_schema WHERE name NOT GLOB 'sqlite_*'").length === 0);
  }
  function readRecords(table) {
    const rows = all('SELECT payment_id,record_json FROM main.' + table + ' ORDER BY payment_id LIMIT ?', policy.maxRecords + 1);
    check(rows.length <= policy.maxRecords);
    const records = new Map();
    for (const { payment_id: id, record_json: raw } of rows) {
      check(typeof id === 'string' && typeof raw === 'string' && !records.has(id));
      records.set(id, { raw, phase: null });
    }
    return records;
  }
  function checkSpent(current, state) {
    for (const { paymentId: id, status } of state.reservations) {
      if (status !== 'SPENT') continue;
      const signer = current.signerRecords.get(id), grant = current.grantRecords.get(id);
      check(signer?.phase === 'SIGNED' && (!grantRecoveryEnabled || grant !== undefined));
    }
  }
  function validate() {
    settings();
    const tables = all("SELECT name,type,sql FROM main.sqlite_schema WHERE name NOT GLOB 'sqlite_*'");
    check(tables.length === schema.size && tables.every(r => r.type === 'table' && schema.get(r.name) === r.sql));
    const metadata = all('SELECT * FROM main.original_spending_meta_v1'), records = all('SELECT * FROM main.original_spending_state_v1');
    check(metadata.length === 1 && records.length === 1);
    const m = metadata[0], r = records[0];
    check(m.singleton === 1 && m.version === 1 && m.store_id === token.storeId && m.policy_json === policyJson && r.singleton === 1);
    const journal = r.state_json;
    check(typeof journal === 'string');
    const raw = journal === 'null' ? null : journal;
    const changed = !inspectionOnly && lastRevision !== null && raw !== confirmedBudget;
    const adjacent = changed && r.revision === lastRevision + 1;
    const state = adjacent ? requireOriginalFundingSpendingStateTransition(confirmedBudget, raw, policy)
      : inspectOriginalFundingSpendingState(raw, policy);
    check(r.revision === state.revision);
    if (lastRevision === null && raw !== null) {
      checkObservedHistory({ revision: 0, lastDay: 0, reservations: [] }, state);
    } else if (changed && !adjacent) {
      check(state.revision > lastRevision);
      checkObservedHistory(inspectOriginalFundingSpendingState(confirmedBudget, policy), state);
    }
    requireOriginalFundingSpendingSqliteOwnership(token, { version: 1, storeId: m.store_id, accountId: policy.accountId,
      ownerId: m.owner_id, epoch: m.owner_epoch, minimumRevision: state.revision }, policy);
    const signerRecords = signerCustodyEnabled ? readRecords(signerTable) : new Map();
    const grantRecords = grantRecoveryEnabled ? readRecords(GRANT_QUERY_SCHEMA[0]) : new Map();
    const current = { raw, state, signerRecords, grantRecords, newSigners: new Map(), newGrants: new Map() };
    const fingerprint = inspectionOnly ? inspectionFingerprint(journal, signerRecords, grantRecords) : null;
    if (inspectionOnly && openingFingerprint !== null) {
      // Return only the freshly read strings. The opening validation covers
      // these exact inputs. No decoded custody data survives a transaction.
      check(fingerprint === openingFingerprint);
      return current;
    }
    if (signerCustodyEnabled) {
      const reservations = new Map(state.reservations.map(r => [r.paymentId, r]));
      // SIGNED records and grant queries are write-once even while funding
      // is unresolved. Only a matching INTENT can advance to SIGNED.
      for (const id of confirmedSigners.keys()) check(signerRecords.has(id));
      for (const id of confirmedGrants.keys()) check(grantRecords.has(id));
      for (const [id, record] of signerRecords) {
        const reservation = reservations.get(id); check(reservation !== undefined);
        const prior = confirmedSigners.get(id), digest = inspectionOnly ? null : recordDigest(record.raw);
        if (prior && prior.digest === digest) { record.phase = prior.phase; continue; }
        const captured = inspectSigner(record.raw, reservation);
        check(captured.paymentId === id && captured.accountAddress === policy.accountId);
        record.phase = captured.phase;
        if (prior) check(prior.phase === 'INTENT' && record.phase === 'SIGNED' && intentDigest(record.raw) === prior.digest);
        if (!inspectionOnly) current.newSigners.set(id, { phase: record.phase, digest });
      }
      for (const [id, record] of grantRecords) {
        const reservation = reservations.get(id), signer = signerRecords.get(id);
        check(reservation !== undefined && signer?.phase === 'SIGNED');
        const digest = inspectionOnly ? null : recordDigest(record.raw);
        if (confirmedGrants.has(id)) { check(confirmedGrants.get(id) === digest); continue; }
        check(inspectApiCreditFundingGrantRecoveryRecord(record.raw, reservation, signer.raw).paymentId === id);
        if (!inspectionOnly) current.newGrants.set(id, digest);
      }
      checkSpent(current, state);
    }
    if (inspectionOnly) openingFingerprint = fingerprint;
    return current;
  }
  function transaction(work, mode = 'WRITE') {
    usable();
    if (inspectionOnly && mode !== 'READ') fail('INSPECTION_ONLY');
    busy = true; let began = false, committing = false;
    try {
      exec(inspectionOnly ? 'BEGIN' : 'BEGIN IMMEDIATE'); began = true;
      if (mode === 'CREATE') {
        settings(); check(all("SELECT name FROM main.sqlite_schema WHERE name NOT GLOB 'sqlite_*'").length === 0);
        for (const sql of schema.values()) exec(sql);
        run('INSERT INTO main.original_spending_meta_v1 VALUES(1,1,?,?,?,?)', token.storeId, policyJson, token.ownerId, token.epoch);
        run("INSERT INTO main.original_spending_state_v1 VALUES(1,0,'null')");
      }
      const current = validate(), value = work(current);
      if (closed) fail('CLOSED');
      committing = true; exec('COMMIT'); began = false;
      if (closed) fail('ACK_UNKNOWN');
      lastRevision = current.state.revision;
      if (!inspectionOnly) {
        confirmedBudget = current.raw;
        for (const [id, signer] of current.newSigners) confirmedSigners.set(id, signer);
        for (const [id, digest] of current.newGrants) confirmedGrants.set(id, digest);
      }
      transactions++; return value;
    } catch {
      held = true;
      if (began) { try { exec('ROLLBACK'); } catch { fail('ROLLBACK_UNKNOWN'); } }
      fail(committing ? 'COMMIT_UNKNOWN' : 'STORE_UNAVAILABLE');
    } finally { busy = false; retire(); }
  }
  try { transaction(() => undefined, profile.mode === 'CREATE_NEW' ? 'CREATE' : 'READ'); }
  catch { fail('OPEN_REFUSED'); }
  function account(value) { if (value !== policy.accountId) fail('ACCOUNT'); }
  return F({
    load(accountId) {
      if (arguments.length !== 1) fail('INPUT'); account(accountId); return transaction(current => current.raw, 'READ');
    },
    compareAndSwap(accountId, expected, proposed) {
      if (arguments.length !== 3) fail('INPUT'); account(accountId); usable();
      const next = requireOriginalFundingSpendingStateTransition(expected, proposed, policy);
      return transaction(current => {
        if (current.raw !== expected) return null;
        if (proposed === expected) return proposed;
        if (signerCustodyEnabled) checkSpent(current, next);
        const changed = run('UPDATE main.original_spending_state_v1 SET revision=?,state_json=? WHERE singleton=1 AND revision=? AND state_json=?',
          next.revision, proposed, current.state.revision, expected === null ? 'null' : expected);
        check(changed.changes === 1); current.state = next; current.raw = proposed; return proposed;
      });
    },
    ...(signerCustodyEnabled ? {
      beginSignerAttempt(paymentId, unsignedBlock, context) {
        if (arguments.length !== (signerContextEnabled ? 3 : 2)) fail('INPUT');
        return transaction(current => {
          const reservation = current.state.reservations.find(r => r.paymentId === paymentId);
          check(reservation !== undefined && reservation.status === 'RESERVED' && !current.signerRecords.has(paymentId));
          const raw = signerContextEnabled ? createOriginalFundingSignerContextIntent(reservation, unsignedBlock, context) : createOriginalFundingSignerIntent(reservation, unsignedBlock);
          const captured = signerContextEnabled ? inspectSigner(raw, reservation) : requireOriginalFundingSignerRecordTransition(null, raw, reservation); check(captured.accountAddress === policy.accountId);
          const changed = run('INSERT INTO main.' + signerTable + ' VALUES(?,?)', paymentId, raw); check(changed.changes === 1);
          check(get('SELECT record_json FROM main.' + signerTable + ' WHERE payment_id=?', paymentId).record_json === raw);
          current.newSigners.set(paymentId, { phase: 'INTENT', digest: recordDigest(raw) });
          return raw;
        });
      },
      retainSignerResult(paymentId, expected, signedBlock) {
        if (arguments.length !== 3) fail('INPUT');
        return transaction(current => {
          const reservation = current.state.reservations.find(r => r.paymentId === paymentId), prior = current.signerRecords.get(paymentId);
          check(reservation !== undefined && prior !== undefined && prior.raw === expected && prior.phase === 'INTENT');
          const raw = (signerContextEnabled ? completeOriginalFundingSignerContextRecord : completeOriginalFundingSignerRecord)(expected, signedBlock, reservation);
          if (!signerContextEnabled) requireOriginalFundingSignerRecordTransition(expected, raw, reservation);
          const changed = run('UPDATE main.' + signerTable + ' SET record_json=? WHERE payment_id=? AND record_json=?', raw, paymentId, expected); check(changed.changes === 1);
          check(get('SELECT record_json FROM main.' + signerTable + ' WHERE payment_id=?', paymentId).record_json === raw);
          current.newSigners.set(paymentId, { phase: 'SIGNED', digest: recordDigest(raw) });
          return raw;
        });
      },
      readSignerRecord(paymentId) {
        if (arguments.length !== 1 || typeof paymentId !== 'string' || /^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/.exec(paymentId)?.[0] !== paymentId) fail('INPUT');
        return transaction(current => current.signerRecords.get(paymentId)?.raw ?? null, 'READ');
      },
    } : {}),
    ...(grantRecoveryEnabled ? {
      retainGrantQuery(paymentId, profileJson) {
        if (arguments.length !== 2) fail('INPUT');
        return transaction(current => {
          const reservation = current.state.reservations.find(r => r.paymentId === paymentId), signer = current.signerRecords.get(paymentId);
          check(reservation !== undefined && signer !== undefined && !current.grantRecords.has(paymentId));
          const raw = createApiCreditFundingGrantRecoveryRecord(reservation, signer.raw, profileJson);
          check(run('INSERT INTO main.original_spending_grant_query_v1 VALUES(?,?)', paymentId, raw).changes === 1);
          check(get('SELECT record_json FROM main.original_spending_grant_query_v1 WHERE payment_id=?', paymentId).record_json === raw);
          current.newGrants.set(paymentId, recordDigest(raw));
          return raw;
        });
      },
      readGrantQuery(paymentId) {
        if (arguments.length !== 1 || typeof paymentId !== 'string' || /^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/.exec(paymentId)?.[0] !== paymentId) fail('INPUT');
        return transaction(current => current.grantRecords.get(paymentId)?.raw ?? null, 'READ');
      },
    } : {}),
    transferOwnership(nextOwnerId) {
      if (arguments.length !== 1) fail('INPUT');
      nextOriginalFundingSpendingSqliteOwnership(token, nextOwnerId, token.minimumRevision, policy);
      const next = transaction(current => {
        const selected = nextOriginalFundingSpendingSqliteOwnership(token, nextOwnerId, current.state.revision, policy);
        const changed = run('UPDATE main.original_spending_meta_v1 SET owner_id=?,owner_epoch=? WHERE singleton=1 AND owner_id=? AND owner_epoch=?',
          selected.ownerId, selected.epoch, token.ownerId, token.epoch);
        check(changed.changes === 1); return selected;
      });
      transferred = true; closed = true; retire(); return F({ ownerToken: next, authority: 'NONE', physicalRelease: 'NOT_QUALIFIED' });
    },
    close() { if (arguments.length !== 0) fail('INPUT'); closed = true; if (busy) held = true; retire(); },
    snapshot() { if (arguments.length !== 0) fail('INPUT'); return F({ closed, busy, held, transferred, lastRevision, ownerEpoch: token.epoch, transactions,
      authority: 'NONE', physicalRelease: 'NOT_QUALIFIED' }); },
  });
}
