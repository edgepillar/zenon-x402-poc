import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { canonicalJson } from '../src/canonical.js';
import {
  captureOriginalServiceDispatchIntent, captureOriginalServiceRequestCustody,
  serializeOriginalServiceDispatchIntent, serializeOriginalServiceRequestCustody,
} from '../src/service-credit-original-request-custody-contract.js';
import { fundingPostPreparationInputFixture } from './dynamic-plasma-funding-post-input.fixture.mjs';

// The payer module receives only in-memory file and database ports.
const storeLocation = new URL('../src/service-credit-zenon-funding-post-v1-payer-recovery-sqlite-store.js', import.meta.url);
const fixturePortUrl = 'data:text/javascript,' + encodeURIComponent(`
  export const files = new Map();
  export const databasePort = {};
  export const constants = { O_RDONLY: 0, O_NOFOLLOW: 1, O_RDWR: 2, O_CREAT: 4, O_EXCL: 8, O_DIRECTORY: 16, O_NONBLOCK: 32 };
  export const realpathSync = path => path;
  export const readdirSync = () => Array.from(files.keys(), path => path.slice(databasePort.root.length + 1));
  export function lstatSync(path) {
    const directory = path === databasePort.root;
    const inode = directory ? 1n : files.get(path)?.inode;
    if (inode === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    return {
      dev: 1n, ino: inode, uid: BigInt(process.getuid()), nlink: 1n,
      mode: directory ? 0o700n : 0o600n, size: files.get(path)?.size ?? 4096n, mtimeNs: 1n, ctimeNs: 1n,
      isDirectory: () => directory, isFile: () => !directory, isSymbolicLink: () => false,
    };
  }
  export function openSync(path, flags) {
    if (flags & constants.O_CREAT) {
      if (files.has(path)) throw new Error('file already exists');
      files.set(path, { inode: 2n, rows: { payer_recovery_state: [], original_payment_checkpoint: [] } });
    }
    lstatSync(path);
    return path;
  }
  export const fstatSync = lstatSync;
  export function readSync(path, buffer) {
    if (path.endsWith('-journal') && files.get(path)?.size === 0n) return 0;
    buffer.write('SQLite format 3\0', 'ascii');
    buffer.writeUInt32BE(files.get(path).version, 60);
    buffer.writeUInt32BE(files.get(path).application, 68);
    return buffer.length;
  }
  export function fchmodSync() {}
  export function fsyncSync(path) { databasePort.fsync?.(path); }
  export function closeSync(path) { return databasePort.closeFile(path); }
  export class DatabaseSync {
    constructor(path, options) {
      const database = databasePort.open(path, options);
      Object.setPrototypeOf(database, DatabaseSync.prototype);
      Object.defineProperty(database, 'isOpen', {
        get() { return this.observeOpen(); }, enumerable: true, configurable: false,
      });
      return database;
    }
  }
`);
export const { files, databasePort } = await import(fixturePortUrl);
// Count only fixed digest domains in this store and its custody module. The actual
// hash consumes every byte. No header or payload text enters the counters.
const countingHashUrl = 'data:text/javascript,' + encodeURIComponent(`
  import { createHash as hash } from 'node:crypto';
  export const counts = { challenge: 0, payment: 0, policy: 0, original: 0, intent: 0, response: 0 };
  export const writerHashes = { started: 0, copies: 0 };
  export const rowUpdates = { writer: 0, stopped: 0 };
  export function createHash(...args) {
    let scope;
    const h = hash(...args);
    const update = h.update;
    h.update = function (domain, ...rest) {
      // Count calls after the first domain update, excluding the domain itself.
      if (scope !== undefined) {
        if (scope !== null) rowUpdates[scope]++;
        return update.call(this, domain, ...rest);
      }
      scope = null;
      if (domain === 'zenon-x402:v6-writer-result-v2\\0') {
        scope = 'writer';
        writerHashes.started++;
        const copy = h.copy;
        h.copy = function (...options) {
          writerHashes.copies++;
          return copy.apply(this, options);
        };
      } else if (domain === 'zenon-x402:v6-stopped-custody-rows-v2\\0') scope = 'stopped';
      if (domain === 'zenon-x402:payer-recovery-challenge-v1') counts.challenge++;
      if (domain === 'zenon-x402:payer-recovery-payment-v1') counts.payment++;
      if (domain === 'zenon-x402:dispatch-intent-policy-v1') counts.policy++;
      if (domain === 'zenon-x402:original-service-request-custody-v1') counts.original++;
      if (domain === 'zenon-x402:original-dispatch-intent-v1') counts.intent++;
      if (domain === 'zenon-x402:original-response-observation-v1') counts.response++;
      return update.call(this, domain, ...rest);
    };
    return h;
  }
`);
// Observe just the payer store's calls. Both modules still validate the
// actual bytes. No header, identifier or checkpoint goes into a counter.
const wirePath = './x402-wire.js';
const checkpointPath = './service-credit-pilot-original-payment-checkpoint.js';
const wire = JSON.stringify(new URL(wirePath, storeLocation).href);
const checkpoint = JSON.stringify(new URL(checkpointPath, storeLocation).href);
const fundingCounterUrl = 'data:text/javascript,' + encodeURIComponent(`
  export * from ${wire};
  export * from ${checkpoint};
  import * as wire from ${wire};
  import * as checkpoint from ${checkpoint};
  export const counts = { challenge: 0, payment: 0, checkpoint: 0 };
  export function decodeB64Json(...args) {
    const decoded = wire.decodeB64Json(...args);
    if (Object.hasOwn(decoded, 'accepts')) counts.challenge++;
    else if (Object.hasOwn(decoded, 'accepted')) counts.payment++;
    return decoded;
  }
  export function captureOriginalPaymentCheckpoint(...args) {
    counts.checkpoint++;
    return checkpoint.captureOriginalPaymentCheckpoint(...args);
  }
  export function restoreOriginalPaymentCheckpoint(...args) {
    counts.checkpoint++;
    return checkpoint.restoreOriginalPaymentCheckpoint(...args);
  }
`);
let fixtureNumber = 0;

export async function payerRecoveryFixture(selection, {
  countDigests = false, countFunding = false, withClients = false, initialize = true,
} = {}) {
  files.clear();
  databasePort.root = selection.allowedRoot;
  const storeUrl = new URL(storeLocation);
  storeUrl.searchParams.set('fixture', ++fixtureNumber);
  const clientUrl = new URL('../src/service-credit-custodied-sqlite-http-client.js', import.meta.url);
  clientUrl.search = storeUrl.search;
  const custodyPath = './service-credit-original-request-custody-contract.js';
  const custodyUrl = new URL(custodyPath, storeUrl);
  custodyUrl.search = storeUrl.search;
  // Count only direct key snapshots requested by the payer store. Keep the
  // original custody validator and hash instrumentation on the same module.
  const keyCounterUrl = countDigests ? 'data:text/javascript,' + encodeURIComponent(`
    export * from ${JSON.stringify(custodyUrl.href)};
    import { snapshotOriginalServiceRequestCustodyKey as snapshot } from ${JSON.stringify(custodyUrl.href)};
    export const keyCalls = { count: 0 };
    export function snapshotOriginalServiceRequestCustodyKey(...args) {
      keyCalls.count++;
      return snapshot(...args);
    }
  `) : null;
  const counterUrl = fundingCounterUrl + '#' + fixtureNumber;
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (withClients && context.parentURL === clientUrl.href && new URL(specifier, clientUrl).href === storeLocation.href) {
        return { url: storeUrl.href, shortCircuit: true };
      }
      if (countFunding && context.parentURL === storeUrl.href
          && (specifier === wirePath || specifier === checkpointPath)) {
        return { url: counterUrl, shortCircuit: true };
      }
      if (countDigests && context.parentURL === storeUrl.href && specifier === custodyPath) {
        return { url: keyCounterUrl, shortCircuit: true };
      }
      if (countDigests && specifier === 'node:crypto'
          && (context.parentURL === storeUrl.href || context.parentURL === custodyUrl.href)) {
        return { url: countingHashUrl, shortCircuit: true };
      }
      if (context.parentURL === storeUrl.href && ['node:sqlite', 'node:fs'].includes(specifier)) {
        return { url: fixturePortUrl, shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
  });
  let store, clients;
  try {
    store = await import(storeUrl.href);
    if (withClients) clients = await import(clientUrl.href);
  } finally {
    hook.deregister();
  }
  const trace = [];
  const controls = { failAt: [], close: null };
  databasePort.closeFile = path => controls.closeFile?.(path);
  const settings = {
    'PRAGMA journal_mode': { journal_mode: 'delete' },
    'PRAGMA journal_mode = DELETE': { journal_mode: 'delete' },
    'PRAGMA busy_timeout': { timeout: 0 },
    'PRAGMA synchronous': { synchronous: 2 },
    'PRAGMA foreign_keys': { foreign_keys: 1 },
    'PRAGMA trusted_schema': { trusted_schema: 0 },
    'PRAGMA recursive_triggers': { recursive_triggers: 0 },
    'PRAGMA locking_mode': { locking_mode: 'exclusive' },
    'PRAGMA fullfsync': { fullfsync: 1 },
    'PRAGMA integrity_check': { integrity_check: 'ok' },
  };
  databasePort.open = (path, { readOnly }) => {
    trace.push(['open', path, readOnly]);
    const file = files.get(path);
    file.tables ??= [];
    let open = true;
    let transaction = false;
    // The memory port can undo the owner epoch, funding pair or one custody append
    // in a transaction. No file or SQLite connection backs these rows.
    let priorEpoch = null;
    let priorFunding = null;
    let appended = null;
    function append(table, row) {
      assert.equal(appended, null);
      const rows = (file.rows[table] ??= []);
      // These arrays represent the ORDER BY scans, not insertion order.
      // Keep deliberate malformed scan results supplied by tests observable.
      const next = rows.findIndex(other => other.grant_id > row.grant_id
        || (other.grant_id === row.grant_id && other.request_id > row.request_id));
      const index = next === -1 ? rows.length : next;
      appended = { rows, row, index };
      rows.splice(index, 0, row);
    }
    function fundingWrite() {
      assert.equal(readOnly, false);
      assert.equal(transaction, true);
      priorFunding ??= structuredClone({
        payer_recovery_state: file.rows.payer_recovery_state,
        original_payment_checkpoint: file.rows.original_payment_checkpoint,
      });
    }
    const observeOpen = () => controls.observeOpen ? controls.observeOpen() : open;
    return {
      observeOpen,
      get isTransaction() { return transaction; },
      exec(sql) {
        trace.push(sql);
        controls.beforeExec?.(sql);
        if (readOnly) assert.ok(['BEGIN', 'COMMIT', 'ROLLBACK', 'PRAGMA trusted_schema = OFF'].includes(sql), sql);
        if (controls.failAt.includes(sql)) throw new Error('declared statement failure');
        if (sql === 'BEGIN' || sql === 'BEGIN IMMEDIATE') {
          assert.equal(transaction, false);
          transaction = true;
        } else if (sql === 'COMMIT' || sql === 'ROLLBACK') {
          assert.equal(transaction, true);
          if (sql === 'ROLLBACK' && priorEpoch !== null) file.meta.owner_epoch = priorEpoch;
          priorEpoch = null;
          if (sql === 'ROLLBACK' && priorFunding) Object.assign(file.rows, priorFunding);
          if (sql === 'ROLLBACK' && appended) assert.equal(appended.rows.splice(appended.index, 1)[0], appended.row);
          priorFunding = null;
          appended = null;
          transaction = false;
          if (sql === 'COMMIT') controls.afterCommit?.();
        } else if (sql.startsWith('CREATE TABLE ')) {
          assert.equal(readOnly, false);
          file.tables.push({ type: 'table', name: sql.split(/[ (]/u)[2], sql });
        } else if (sql.startsWith('PRAGMA application_id = ')) file.application = Number(sql.split(' = ')[1]);
        else if (sql.startsWith('PRAGMA user_version = ')) file.version = Number(sql.split(' = ')[1]);
        else assert.ok(sql.startsWith('PRAGMA '), sql);
      },
      prepare(sql) {
        if (readOnly) assert.match(sql, /^(?:SELECT |PRAGMA )/u);
        if (controls.failAt.includes(sql)) throw new Error('declared read failure');
        if (Object.hasOwn(settings, sql)) return { get: () => settings[sql] };
        if (sql === 'PRAGMA application_id') return { get: () => ({ application_id: file.application }) };
        if (sql === 'PRAGMA user_version') return { get: () => ({ user_version: file.version }) };
        if (sql.startsWith('SELECT type,name,sql FROM sqlite_master')) {
          return { all: () => [...file.tables].sort((a, b) => a.name.localeCompare(b.name, 'en')) };
        }
        if (sql.startsWith('INSERT INTO payer_recovery_meta')) return { run: url => {
          file.meta = { singleton: 1, resource_url: url, owner_epoch: 0 };
        } };
        if (sql.startsWith('INSERT INTO original_request_custody_policy')) return { run: (version, max, service) => {
          file.policy = { singleton: 1, policy_version: version, max_requests: max, service_resource_url: service };
        } };
        if (sql.startsWith('UPDATE payer_recovery_meta')) return { run: () => {
          assert.equal(transaction, true);
          priorEpoch ??= file.meta.owner_epoch;
          file.meta.owner_epoch += 1;
          return { changes: 1 };
        } };
        if (sql.startsWith('SELECT singleton,resource_url,owner_epoch FROM payer_recovery_meta')) {
          return { all: () => [file.meta] };
        }
        if (sql.startsWith('SELECT singleton,policy_version,max_requests,service_resource_url')) {
          return { all: () => [file.policy] };
        }
        if (sql.startsWith('INSERT INTO payer_recovery_state(')) return { run(
          revision, status, ambiguity_latched, challenge_digest, payment_digest, envelope,
        ) {
          fundingWrite();
          assert.equal(file.rows.payer_recovery_state.length, 0);
          if (controls.keepPriorFunding) return { changes: 1 };
          file.rows.payer_recovery_state.push({
            singleton: 1, revision, status, ambiguity_latched, challenge_digest, payment_digest, envelope,
          });
          return { changes: 1 };
        } };
        if (sql.startsWith('INSERT INTO original_payment_checkpoint(')) return { run(envelope) {
          fundingWrite();
          assert.equal(file.rows.original_payment_checkpoint.length, 0);
          file.rows.original_payment_checkpoint.push({ singleton: 1, envelope });
          return { changes: 1 };
        } };
        if (sql.startsWith('UPDATE payer_recovery_state SET revision=')) return { run(...args) {
          fundingWrite();
          const row = file.rows.payer_recovery_state[0];
          const [revision, status, ambiguity_latched, envelope, prior, expected = 'ATTEMPT_FENCED'] =
            sql.includes("SET revision=?,status='OUTCOME_UNKNOWN'")
              ? [args[0], 'OUTCOME_UNKNOWN', 1, args[1], args[2]] : args;
          if (row.revision !== prior || row.status !== expected) return { changes: 0 };
          if (!controls.keepPriorFunding) Object.assign(row, { revision, status, ambiguity_latched, envelope });
          return { changes: 1 };
        } };
        if (sql.startsWith('INSERT INTO original_custody_quarantines(')) return { run(grant_id, envelope) {
          assert.equal(readOnly, false);
          assert.equal(transaction, true);
          append('original_custody_quarantines', { grant_id, funding_singleton: 1, envelope });
          return { changes: 1 };
        } };
        const insert = /^INSERT INTO (original_service_requests|original_dispatch_intents|original_response_observations)\(/u.exec(sql);
        if (insert) return { run(grant_id, request_id, ...values) {
          assert.equal(readOnly, false);
          assert.equal(transaction, true);
          const table = insert[1];
          const row = { grant_id, request_id, envelope: values.at(-1) };
          if (table === 'original_service_requests') {
            Object.assign(row, { funding_singleton: 1, payment_hash: values[0], network: values[1], service_resource_url: values[2] });
          }
          trace.push('insert ' + table);
          append(table, row);
          return { changes: 1 };
        } };
        const count = /^SELECT COUNT\(\*\) AS count FROM (original_\w+)$/u.exec(sql);
        if (count) return { get: () => ({ count: file.rows?.[count[1]]?.length ?? 0 }) };
        if (sql === 'SELECT i.grant_id,i.request_id FROM original_dispatch_intents AS i'
            + ' LEFT JOIN original_response_observations AS r ON r.grant_id=i.grant_id AND r.request_id=i.request_id'
            + ' WHERE i.grant_id=? AND r.grant_id IS NULL ORDER BY i.grant_id,i.request_id LIMIT ?') {
          return { all(grant, limit) {
            trace.push('legacy pending join');
            return file.rows.original_dispatch_intents.filter(row => row.grant_id === grant
              && !file.rows.original_response_observations.some(response => response.grant_id === grant
                && response.request_id === row.request_id)).slice(0, limit)
              .map(({ grant_id, request_id }) => ({ grant_id, request_id }));
          } };
        }
        const select = /^SELECT (?:\*|singleton,envelope) FROM (original_\w+|payer_recovery_state)\b/u.exec(sql);
        if (select) {
          const rows = file.rows?.[select[1]] ?? [];
          if (sql === 'SELECT * FROM payer_recovery_state') return {
            get() { trace.push('funding lookup'); return rows[0]; }, all: () => rows.slice(),
          };
          if (sql.endsWith(' WHERE singleton=1')) return { get() {
            trace.push('singleton lookup');
            return rows[0];
          } };
          if (sql.endsWith(' WHERE grant_id=?')) return { get(grant) {
            trace.push('grant lookup');
            return rows.find(row => row.grant_id === grant);
          } };
          if (sql.endsWith(' WHERE grant_id=? AND request_id=?')) return {
            get(grant, request) {
              trace.push(transaction ? 'snapshot lookup' : 'live lookup');
              return rows.find(row => row.grant_id === grant && row.request_id === request);
            },
          };
          return { all(limit) {
            if (sql.includes(' ORDER BY grant_id')) trace.push('scan ' + select[1]);
            return rows.slice(0, limit);
          } };
        }
        assert.fail(sql);
      },
      close() {
        trace.push('close');
        const release = () => { open = false; };
        if (controls.close) return controls.close(release);
        release();
      },
    };
  };
  if (initialize) store.createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6(selection).close();
  trace.length = 0;
  const counters = countDigests ? await import(countingHashUrl) : null;
  return {
    store, storeUrl, clients,
    keyCalls: countDigests ? (await import(keyCounterUrl)).keyCalls : null,
    fundingCounts: countFunding ? (await import(counterUrl)).counts : null,
    writerHashes: counters?.writerHashes ?? null,
    counts: counters?.counts ?? null, rowUpdates: counters?.rowUpdates ?? null,
    create: store.createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6,
    readOnly: store.openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6ReadOnly,
    readFunding: store.readZenonFundingPayerFundingSnapshotV6,
    readQuarantined: store.readZenonFundingPayerQuarantinedRequestV6,
    readHistory: store.readZenonFundingPayerOriginalServiceHistoryV6,
    readFundingAndHistory: store.readZenonFundingPayerFundingAndServiceHistoryV6,
    writer: store.openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6,
    legacy: [
      store.createZenonFundingPayerRecoveryCustodySqliteStoreV2,
      store.createZenonFundingPayerRecoveryDispatchIntentSqliteStoreV3,
      store.createZenonFundingPayerRecoveryCustodyQuarantineSqliteStoreV4,
      store.createZenonFundingPayerRecoveryResponseObservationSqliteStoreV5,
    ],
    controls, trace,
  };
}

// Construct independent declared rows for the real reader. The payment bytes
// are the unsigned DATA fixture and all statements use the memory port above.
const sha = value => createHash('sha256').update(value).digest('hex');
const digest = (domain, value) => 'sha256:' + sha('zenon-x402:' + domain + '-v1\0'
  + (typeof value === 'string' ? value : canonicalJson(value)));
export function populateHistory(selection, count, grants = 1, transcript = null,
  { revision = 3, status = 'BOUND', ambiguityLatched = false } = {}) {
  const { resourceUrl } = selection;
  const custodyPolicy = selection.custodyPolicy;
  const { serviceResourceUrl } = custodyPolicy;
  const { serializedCheckpoint } = transcript ?? fundingPostPreparationInputFixture({ resourceUrl }).checkpoint();
  const { binding, originalBytes } = JSON.parse(serializedCheckpoint);
  const { paymentPayload: paymentHeader, paymentRequirements: challengeHeader } = originalBytes;
  const state = { schemaVersion: 1, revision, status, ambiguityLatched,
    resourceUrl, challengeHeader, paymentHeader };
  const envelope = canonicalJson({ ...state, checksum: digest('payer-recovery-envelope', state) });
  const challengeDigest = digest('payer-recovery-challenge', challengeHeader);
  const paymentDigest = digest('payer-recovery-payment', paymentHeader);
  const funding = { fundingResourceUrl: resourceUrl, paymentHash: binding.paymentHash, network: 'zenon:testnet' };
  const intentBinding = { fundingRevision: revision, challengeDigest, paymentDigest, custodyPolicy };
  const rows = {
    payer_recovery_state: [{ singleton: 1, revision, status, ambiguity_latched: Number(ambiguityLatched),
      challenge_digest: challengeDigest, payment_digest: paymentDigest, envelope }],
    original_payment_checkpoint: [{ singleton: 1, envelope: serializedCheckpoint }],
    original_service_requests: [], original_dispatch_intents: [], original_response_observations: [],
  };
  const requests = [], responses = [];
  const perGrant = count / grants;
  for (let i = 0; i < count; i++) {
    // Each grant starts at the same request ID to exercise both parts of the key.
    const row = transcript?.requests[i];
    const grantId = row?.grantId ?? 'grant.' + Math.floor(i / perGrant);
    const requestId = row?.requestId ?? 'item.' + String(i % perGrant).padStart(3, '0');
    const key = { grant_id: grantId, request_id: requestId };
    const originalRequestJson = row?.originalRequestJson ?? JSON.stringify({ modelVersion: 1, grantId, requestId, method: 'POST',
      routeId: 'service-credit.execute.v1', canonicalBodyDigest: 'sha256:' + sha(''),
      selectedContentType: 'application/json', maxCostUnits: 1 });
    const original = captureOriginalServiceRequestCustody({
      originalRequestJson, originalBodyBase64: '', serviceResourceUrl,
    }, funding);
    const originalText = serializeOriginalServiceRequestCustody(original);
    const intentText = serializeOriginalServiceDispatchIntent(captureOriginalServiceDispatchIntent(original, intentBinding));
    const resultCode = row?.resultCode ?? 'result.' + i;
    const response = { responseObservationVersion: 1, scope: 'LOCAL_DECLARED_HTTP_SUCCESS_RESPONSE',
      grantId, requestId, ...funding, ...intentBinding,
      originalDigest: digest('response-observation-original', originalText),
      dispatchIntentDigest: digest('response-observation-intent', intentText),
      responseJson: JSON.stringify({ ok: true, resultCode }), resultCode, status: 'DECLARED_SUCCESS_RESPONSE_OBSERVED',
      authority: 'NONE', mayStartPayment: false, maySignPayment: false, mayDispatchService: false,
      deliveryConfirmed: false, serviceDelivery: 'NOT_ESTABLISHED' };
    const checksum = digest('original-response-observation', response);
    rows.original_service_requests.push({ ...key, funding_singleton: 1, payment_hash: funding.paymentHash,
      network: funding.network, service_resource_url: serviceResourceUrl, envelope: originalText });
    rows.original_dispatch_intents.push({ ...key, envelope: intentText });
    rows.original_response_observations.push({ ...key, envelope: canonicalJson({ ...response, checksum }) });
    requests.push({ grantId, requestId, originalRequestJson, resultCode });
    responses.push(checksum);
  }
  const file = files.get(selection.databasePath);
  file.rows = rows;
  return { rows, expected: { requests, ownerEpoch: file.meta.owner_epoch, fundingCheckpointSha256: sha(serializedCheckpoint),
    historyDigest: digest('v6-original-service-history', { state: envelope, serializedCheckpoint, responses }) } };
}
