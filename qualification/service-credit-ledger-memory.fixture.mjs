// File identities and transaction effects are declared in memory.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { canonicalJson } from '../src/canonical.js';
import { ISSUED_RECEIPT_COST_POLICY } from '../src/service-credit-execution-receipt.js';
import { InMemoryServiceCreditModel, SERVICE_CREDIT_MODEL_VERSION } from '../src/service-credit-model.js';

const storeUrl = new URL('../src/service-credit-sqlite-store.js', import.meta.url).href;
const filePortUrl = 'data:text/javascript,' + encodeURIComponent(`
  export const files = new Map(), roots = new Set(['/declared']);
  export const allocation = {};
  export const constants = { O_DIRECTORY: 1, O_NOFOLLOW: 2, O_NONBLOCK: 4, O_RDWR: 8, O_RDONLY: 0 };
  export const realpathSync = path => path;
  export function lstatSync(path) {
    const directory = roots.has(path);
    const inode = directory ? (allocation.directoryInode ?? 1n) : files.get(path);
    if (inode === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    return {
      dev: 1n, ino: inode, uid: BigInt(process.getuid()), gid: 1n, nlink: 1n,
      mode: directory ? 0o700n : 0o600n, size: path === allocation.path ? allocation.size : 4096n,
      mtimeNs: 1n, ctimeNs: 1n,
      isDirectory: () => directory, isFile: () => !directory, isSymbolicLink: () => false,
      ...(path === allocation.path ? allocation.attributes : {}),
    };
  }
  export function fchmodSync() { throw new Error('unexpected permission change'); }
  export function openSync(path, flags) {
    if (!allocation.path || (path !== allocation.path && path !== '/declared')) throw new Error('unexpected open');
    allocation.events.push(['open', path, flags]);
    return path;
  }
  export function fstatSync(path) {
    const stat = lstatSync(path);
    if (allocation.drift) stat.ino++;
    return stat;
  }
  export function fsyncSync(path) {
    allocation.events.push(['sync', path]);
    if (allocation.failSync) throw new Error('declared failure');
  }
  export function closeSync(path) { allocation.events.push(['close', path]); }
`);
const databasePortUrl = 'data:text/javascript,' + encodeURIComponent(`
  export const databasePort = {};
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
// Count store checksums, fingerprints and result commitments. Keep SHA-256 inputs
// and outputs, without retaining calls or patching the shared crypto module.
const hashPortUrl = 'data:text/javascript,' + encodeURIComponent(`
  import { createHash } from 'node:crypto';
  export let resultHashes = 0, fingerprints = 0, physicalChecksums = 0, physicalChecksumBytes = 0;
  export default {
    createHash(...args) {
      const hash = createHash(...args);
      const update = hash.update;
      let physical = false;
      hash.update = function (value, encoding) {
        if (value === 'zenon-x402:service-credit-sqlite-result-v1') resultHashes++;
        if (encoding === 'utf16le') fingerprints++;
        if (value === 'zenon-x402:service-credit-sqlite-physical-v2') {
          physical = true;
          physicalChecksums++;
        }
        if (physical) physicalChecksumBytes += Buffer.byteLength(value, encoding);
        return update.call(this, value, encoding);
      };
      return hash;
    },
  };
`);
// Observe full-state and individual record encodings at the store boundary.
// The reference envelope and all other modules keep the original import.
const encoderUrl = 'data:text/javascript,' + encodeURIComponent(`
  import { canonicalJson as encode } from ${JSON.stringify(new URL('./canonical.js', storeUrl).href)};
  export let records = 0, requests = 0;
  export function canonicalJson(value) {
    if (value !== null && typeof value === 'object') {
      if (Object.hasOwn(value, 'executions')) records += value.executions.length;
      else if (Object.hasOwn(value, 'executionVersion')) records++;
      if (Object.hasOwn(value, 'requests')) requests += value.requests.length;
      else if (Object.hasOwn(value, 'requestDigest') && Object.hasOwn(value, 'cachedResult')) requests++;
    }
    return encode(value);
  }
`);
const encodings = await import(encoderUrl);
const hashes = await import(hashPortUrl);
const intercepted = new Set();
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL === storeUrl) {
      if (specifier === './canonical.js') {
        intercepted.add(specifier);
        return { url: encoderUrl, shortCircuit: true };
      }
      if (specifier === 'node:crypto') {
        intercepted.add(specifier);
        return { url: hashPortUrl, shortCircuit: true };
      }
      if (specifier === 'node:sqlite' || specifier === 'node:fs') intercepted.add(specifier);
      if (specifier === 'node:sqlite') return { url: databasePortUrl, shortCircuit: true };
      if (specifier === 'node:fs') return { url: filePortUrl, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
let Store;
try {
  ({ ServiceCreditSqliteStore: Store } = await import(storeUrl));
} finally {
  hooks.deregister();
}
assert.equal(intercepted.size, 4, 'store must use the memory ports and counters');
const { files, roots, allocation } = await import(filePortUrl);
export { allocation };
const { databasePort } = await import(databasePortUrl);
const deriveCost = () => 1;
const ledgerState = new InMemoryServiceCreditModel({ deriveCost }).exportState();
const table = 'service_credit_ledger';
const schema = `CREATE TABLE ${table}(singleton INTEGER PRIMARY KEY CHECK(singleton = 1), envelope TEXT NOT NULL) STRICT`;

function configuration(name, inode, allowedRoot = '/declared') {
  roots.add(allowedRoot);
  const databasePath = `${allowedRoot}/${name}.sqlite`;
  files.set(databasePath, inode);
  return { allowedRoot, databasePath, deriveCost };
}

function storedEnvelope(state, executionState, revision) {
  const payload = { physicalVersion: 2, revision, ledgerState: state, executionState };
  const checksum = 'sha256:' + createHash('sha256')
    .update('zenon-x402:service-credit-sqlite-physical-v2\0')
    .update(canonicalJson(payload))
    .digest('hex');
  return canonicalJson({ ...payload, checksum });
}

function useDatabase({
  failAt = [], onClose, readOnly = true, state = ledgerState, compoundWrites = false, executionState = null, revision = 0,
  observe, onRead, missUpdate = false, row = {}, boundary = null, busyTimeoutMs = 5000, reuse = false,
} = {}) {
  if (reuse) assert.equal(typeof row.envelope, 'string');
  else row.envelope = storedEnvelope(state, executionState, revision);
  const selected = () => observe ? observe(row.envelope) : row.envelope;
  const trace = [];
  const rows = new Map([
    ['PRAGMA journal_mode = DELETE', { journal_mode: 'delete' }],
    ['PRAGMA journal_mode', { journal_mode: 'delete' }],
    ['PRAGMA busy_timeout', { timeout: busyTimeoutMs }],
    ['PRAGMA synchronous', { synchronous: 2 }],
    ['PRAGMA foreign_keys', { foreign_keys: 1 }],
    ['PRAGMA trusted_schema', { trusted_schema: 0 }],
    ['PRAGMA recursive_triggers', { recursive_triggers: 0 }],
    ['PRAGMA query_only', { query_only: 1 }],
    ['PRAGMA fullfsync', { fullfsync: 1 }],
    ['PRAGMA application_id', { application_id: 0x53435244 }],
    ['PRAGMA user_version', { user_version: 2 }],
    ['PRAGMA integrity_check', [{ integrity_check: 'ok' }]],
    [`PRAGMA table_xinfo(${table})`, [
      { cid: 0, name: 'singleton', type: 'INTEGER', notnull: 0, dflt_value: null, pk: 1, hidden: 0 },
      { cid: 1, name: 'envelope', type: 'TEXT', notnull: 1, dflt_value: null, pk: 0, hidden: 0 },
    ]],
    ['PRAGMA foreign_key_check', []],
    ['PRAGMA table_list', [{ schema: 'main', name: table, type: 'table', ncol: 2, wr: 0, strict: 1 }]],
    [`SELECT count(*) AS entries FROM ${table}`, { entries: 1 }],
    [`SELECT singleton, typeof(envelope) AS kind, length(CAST(envelope AS BLOB)) AS bytes FROM ${table}`,
      { singleton: 1, kind: 'text', get bytes() { return Buffer.byteLength(selected()); } }],
    [`SELECT envelope FROM ${table} WHERE singleton = 1`, { get envelope() { onRead?.(); return selected(); } }],
  ]);
  databasePort.open = (path, options) => {
    trace.push(['open', path]);
    allocation.onOpen?.();
    assert.equal(options.readOnly, readOnly);
    let opened = true;
    let transaction = null;
    let pending = null;
    const observeOpen = () => opened;
    return {
      observeOpen,
      get isTransaction() {
        const active = transaction !== null;
        return boundary?.observe ? boundary.observe(active) : active;
      },
      exec(sql) {
        trace.push(sql);
        // Model one command that returns without making its state transition.
        if (boundary?.ignore === sql) {
          boundary.ignore = null;
          return;
        }
        if (sql === 'BEGIN' || sql === 'BEGIN IMMEDIATE') transaction = sql;
        if (failAt.includes(sql)) throw new Error('declared statement failure');
        if (sql === 'COMMIT' && pending !== null) row.envelope = pending;
        if (sql === 'COMMIT' || sql === 'ROLLBACK') {
          transaction = null;
          pending = null;
        }
      },
      prepare(sql) {
        if (failAt.includes(sql)) throw new Error('declared read failure');
        if (path === allocation.path && sql === `INSERT INTO ${table}(singleton, envelope) VALUES (1, ?)`) {
          return { run(text) {
            assert.equal(transaction, 'BEGIN IMMEDIATE');
            assert.equal(readOnly, false);
            assert.equal(text, row.envelope);
            trace.push('initialize');
            return { changes: 1 };
          } };
        }
        if (compoundWrites && sql === `UPDATE ${table} SET envelope = ? WHERE singleton = 1 AND envelope = ?`) {
          return { run(next, previous) {
            assert.equal(readOnly, false);
            assert.equal(transaction, 'BEGIN IMMEDIATE');
            assert.equal(pending, null);
            if (previous !== row.envelope || missUpdate) return { changes: 0 };
            const { ledgerState, executionState, revision } = JSON.parse(next);
            assert.ok(next === storedEnvelope(ledgerState, executionState, revision));
            trace.push('update');
            pending = next;
            return { changes: 1 };
          } };
        }
        const value = sql.includes('FROM sqlite_schema')
          ? [{ type: 'table', name: table, tbl_name: table, sql: schema }]
          : rows.get(sql);
        assert.notEqual(value, undefined, sql);
        return { get: () => value, all: () => value };
      },
      close() {
        trace.push('close');
        const release = () => { opened = false; };
        if (onClose) return onClose(release);
        release();
      },
    };
  };
  return trace;
}

function durableStore(t, inode, testHooks = {}, {
  capacity = 100, row, receipt = false, twoHolders = false, legacyRelease = false, maxRequests,
  offerVersion = 1, otherOffers = [], boundary = null,
} = {}) {
  const start = 2_000_000_000_000;
  const digest = value => 'sha256:' + value.repeat(64);
  const offer = {
    modelVersion: SERVICE_CREDIT_MODEL_VERSION, costPolicyId: receipt ? ISSUED_RECEIPT_COST_POLICY : 'fixed',
    providerId: 'provider', serviceId: 'service', resourceId: 'resource',
    resourceBinding: digest('e'), offerId: 'offer', offerVersion,
    fundingPolicyId: 'funding', fundingPolicyVersion: 1,
  };
  const { modelVersion, costPolicyId, ...scope } = offer;
  const model = new InMemoryServiceCreditModel({ deriveCost, now: () => start });
  model.registerOffer(offer);
  for (const other of otherOffers) model.registerOffer({ ...offer, ...other });
  const activation = {
    ...scope, activationVersion: 1, authorityProfileId: 'authority.mock.reference',
    authorityProfileVersion: 1, verifierVersion: 1, authorityRecordDigest: digest('d'),
    sourceSettlementId: 'settlement', transactionId: 'mocktx:' + '1'.repeat(64),
    holderId: 'holder', capabilityCommitment: digest('a'), totalUnits: receipt ? 100 : 125, expiresAt: start + 10_000,
    scheme: 'exact', paymentFlow: 'upfront', network: 'zenon:mock',
    chainProfile: { version: 1, chainIdentifier: String(Number.MAX_SAFE_INTEGER), genesisMomentumHash: '0'.repeat(64) },
    asset: 'zts1mockasset', amount: '1', payee: 'payee', payer: 'holder',
    paymentResourceDigest: digest('4'), paymentRequirementDigest: digest('2'),
    paymentIntentDigest: digest('1'), grantFundingCommitment: digest('3'),
    evidenceState: 'MOMENTUM_INCLUDED',
    confirmationPolicy: { policyId: 'mock.momentum-included', policyVersion: 1, minimumConfirmations: 1 },
  };
  const expectedGrant = model.activateGrantFromTrustedRecord(activation);
  const { grantId } = expectedGrant;
  const otherGrant = twoHolders ? model.activateGrantFromTrustedRecord({
    ...activation, holderId: 'other.holder', payer: 'other.holder', capabilityCommitment: digest('b'),
    sourceSettlementId: 'other.settlement', transactionId: 'mocktx:' + '2'.repeat(64),
  }) : null;
  if (legacyRelease) {
    const { request } = runInput('legacy');
    model.reserveRequest(request);
    model.releaseBeforeExecution({ grantId, requestId: request.requestId });
  }
  const trace = useDatabase({ readOnly: false, state: model.exportState(), compoundWrites: true, row, boundary });
  const calls = { now: 0, price: 0 };
  let time = start;
  const config = {
    ...configuration('durable-' + inode, inode),
    ...(maxRequests === undefined ? {} : { maxRequests }),
    testHooks,
    now() { calls.now++; return time; },
    deriveCost(context) { calls.price++; return deriveCost(context); },
  };
  const store = Store.openExisting(config);
  t.after(() => store.close());
  store.initializeDurableExecution({
    expectedRevision: 0, ledgerId: 'ledger.local', capacity,
    policy: { policyId: 'execution.fixed', policyVersion: 1, maxDurationMs: 5_000 },
  });
  function runInput(id) {
    const request = {
      modelVersion: SERVICE_CREDIT_MODEL_VERSION, grantId, requestId: `request.${id}`,
      method: 'POST', routeId: 'service-credit.execute.v1',
      canonicalBodyDigest: 'sha256:' + createHash('sha256').update('').digest('hex'),
      selectedContentType: 'application/json', maxCostUnits: 1,
    };
    return { request, selectedDurationMs: 1_000 };
  }
  const prepare = (expectedRevision, id) => store.prepareDurableExecution({ expectedRevision, ...runInput(id) });
  return { store, trace, calls, prepare, runInput, config, activation, otherGrant, advance(ms) { time += ms; } };
}

export { Store, hashes, encodings, files, deriveCost, durableStore, ledgerState, configuration, storedEnvelope, useDatabase };
