import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { canonicalJson } from '../src/canonical.js';
import { InMemoryServiceCreditModel, SERVICE_CREDIT_MODEL_VERSION } from '../src/service-credit-model.js';

const storeUrl = new URL('../src/service-credit-sqlite-store.js', import.meta.url).href;
const filePortUrl = 'data:text/javascript,' + encodeURIComponent(`
  export const files = new Map();
  export const constants = {};
  export const realpathSync = path => path;
  export function lstatSync(path) {
    const directory = path === '/declared';
    const inode = directory ? 1n : files.get(path);
    if (inode === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    return {
      dev: 1n, ino: inode, uid: BigInt(process.getuid()), gid: 1n, nlink: 1n,
      mode: directory ? 0o700n : 0o600n, size: 4096n, mtimeNs: 1n, ctimeNs: 1n,
      isDirectory: () => directory, isFile: () => !directory, isSymbolicLink: () => false,
    };
  }
  function unavailable() { throw new Error('unexpected file operation'); }
  export {
    unavailable as closeSync, unavailable as fchmodSync, unavailable as fstatSync,
    unavailable as fsyncSync, unavailable as openSync,
  };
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
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL === storeUrl) {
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
const { files } = await import(filePortUrl);
const { databasePort } = await import(databasePortUrl);
const closeFailed = { code: 'SERVICE_CREDIT_STORE_CLOSE_FAILED' };
const quarantined = { code: 'SERVICE_CREDIT_STORE_QUARANTINED' };
const deriveCost = () => 1;
const ledgerState = new InMemoryServiceCreditModel({ deriveCost }).exportState();
const table = 'service_credit_ledger';
const schema = `CREATE TABLE ${table}(singleton INTEGER PRIMARY KEY CHECK(singleton = 1), envelope TEXT NOT NULL) STRICT`;

function configuration(name, inode) {
  const databasePath = `/declared/${name}.sqlite`;
  files.set(databasePath, inode);
  return { allowedRoot: '/declared', databasePath, deriveCost };
}

function useDatabase({ failAt = [], onClose, readOnly = true, state = ledgerState } = {}) {
  const payload = { physicalVersion: 2, revision: 0, ledgerState: state, executionState: null };
  const checksum = 'sha256:' + createHash('sha256')
    .update('zenon-x402:service-credit-sqlite-physical-v2\0')
    .update(canonicalJson(payload))
    .digest('hex');
  const envelope = canonicalJson({ ...payload, checksum });
  const trace = [];
  const rows = new Map([
    ['PRAGMA journal_mode', { journal_mode: 'delete' }],
    ['PRAGMA busy_timeout', { timeout: 5000 }],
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
      { singleton: 1, kind: 'text', bytes: Buffer.byteLength(envelope) }],
    [`SELECT envelope FROM ${table} WHERE singleton = 1`, { envelope }],
  ]);
  databasePort.open = (path, options) => {
    trace.push(['open', path]);
    assert.equal(options.readOnly, readOnly);
    let opened = true;
    let transaction = false;
    const observeOpen = () => opened;
    return {
      observeOpen,
      get isTransaction() { return transaction; },
      exec(sql) {
        trace.push(sql);
        if (sql === 'BEGIN' || sql === 'BEGIN IMMEDIATE') transaction = true;
        if (failAt.includes(sql)) throw new Error('declared statement failure');
        if (sql === 'COMMIT' || sql === 'ROLLBACK') transaction = false;
      },
      prepare(sql) {
        if (failAt.includes(sql)) throw new Error('declared read failure');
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

function assertBlocked(config) {
  for (const open of [Store.create, Store.openExisting, Store.migrateExisting, Store.openExistingReadOnly]) {
    assert.throws(() => open(config), quarantined);
  }
}

test('read-only inspection projects both histories through one committed transaction', () => {
  const config = configuration('snapshot', 11n);
  const trace = useDatabase();
  const reader = Store.openExistingReadOnly(config);
  const start = trace.length;
  const snapshot = reader.getDurableLedgerSnapshot();
  assert.deepEqual(snapshot.ledger.state, ledgerState);
  assert.equal(snapshot.ledger.revision, snapshot.execution.revision);
  assert.ok(Object.isFrozen(snapshot.ledger) && Object.isFrozen(snapshot.execution));
  assert.deepEqual(trace.slice(start).filter(value => /^(?:BEGIN|COMMIT|ROLLBACK)/u.test(value)), ['BEGIN', 'COMMIT']);
  reader.close();
});

test('a confirmed read-only close releases the ledger for a new owner', () => {
  const config = configuration('released', 10n);
  const trace = useDatabase();
  const first = Store.openExistingReadOnly(config);
  assert.deepEqual(first.load().state, ledgerState);
  assertBlocked(config);
  assert.equal(first.close(), undefined);
  assert.equal(first.close(), undefined);
  const writable = useDatabase({ readOnly: false });
  Store.openExisting(config).close();
  assert.equal(trace.filter(event => event === 'close').length, 1);
  assert.deepEqual(writable.at(0), ['open', config.databasePath]);
});

test('the maximum offer count rolls back excess admission and preserves replay', () => {
  const config = { ...configuration('full-offers', 250n), maxOffers: 10_000 };
  const offers = Array.from({ length: config.maxOffers }, (_, index) => ({
    modelVersion: SERVICE_CREDIT_MODEL_VERSION,
    providerId: 'provider', serviceId: 'service', resourceId: 'resource',
    resourceBinding: 'sha256:' + 'a'.repeat(64),
    offerId: 'offer', offerVersion: index + 1,
    costPolicyId: 'cost', fundingPolicyId: 'funding', fundingPolicyVersion: 1,
  }));
  const trace = useDatabase({ readOnly: false, state: { ...ledgerState, offers } });
  const store = Store.openExisting(config);
  try {
    const last = offers.at(-1);
    const start = trace.length;
    assert.throws(() => store.registerOffer({ ...last, offerVersion: config.maxOffers + 1 }),
      { code: 'SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED' });
    assert.deepEqual(store.registerOffer(last), last);
    assert.deepEqual(trace.slice(start).filter(value => /^(?:BEGIN|COMMIT|ROLLBACK)/u.test(value)),
      ['BEGIN IMMEDIATE', 'ROLLBACK', 'BEGIN IMMEDIATE', 'COMMIT']);
  } finally {
    store.close();
  }
});

for (const [index, [label, onClose]] of [
  ['throws', () => { throw new Error('declared close failure'); }],
  ['returns another value', release => { release(); return false; }],
  ['leaves the handle open', () => {}],
].entries()) {
  test(`close that ${label} holds both the path and file identity`, () => {
    const config = configuration(`held-${index}`, BigInt(20 + index));
    const sameFile = configuration(`relocated-${index}`, BigInt(20 + index));
    const trace = useDatabase({ onClose });
    const store = Store.openExistingReadOnly(config);
    assert.throws(() => store.close(), closeFailed);
    assert.throws(() => store.close(), closeFailed);
    assert.throws(() => store.load(), { code: 'SERVICE_CREDIT_STORE_CLOSED' });
    files.set(config.databasePath, BigInt(30 + index));
    assertBlocked(config);
    assert.throws(() => Store.openExisting(sameFile), quarantined);
    assert.throws(() => Store.openExistingReadOnly(sameFile), quarantined);
    assert.equal(trace.filter(event => Array.isArray(event)).length, 1);
    assert.equal(trace.filter(event => event === 'close').length, 1);
  });
}

test('a connection settings failure only releases the frame after a checked close', () => {
  const config = configuration('setup', 40n);
  const trace = useDatabase({ failAt: ['PRAGMA journal_mode'], onClose() {} });
  assert.throws(() => Store.openExistingReadOnly(config), closeFailed);
  assertBlocked(config);
  assert.equal(trace.filter(event => event === 'close').length, 1);
});

test('a validation failure with a clean rollback and close permits reopening', () => {
  const config = configuration('validation', 50n);
  const trace = useDatabase({ failAt: ['PRAGMA integrity_check'] });
  assert.throws(() => Store.openExistingReadOnly(config), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  assert.deepEqual(trace.slice(-2), ['ROLLBACK', 'close']);
  useDatabase();
  Store.openExistingReadOnly(config).close();
});

test('failed rollback holds the active transaction without retrying rollback or close', () => {
  const config = configuration('rollback', 60n);
  const trace = useDatabase({ failAt: ['PRAGMA integrity_check', 'ROLLBACK'] });
  assert.throws(() => Store.openExistingReadOnly(config), closeFailed);
  assertBlocked(config);
  assert.equal(trace.filter(event => event === 'ROLLBACK').length, 1);
  assert.equal(trace.includes('close'), false);
});

test('an uncertain close after a failed commit is attempted only once during open', () => {
  const config = configuration('commit', 70n);
  const trace = useDatabase({ failAt: ['COMMIT'], onClose() {} });
  assert.throws(() => Store.openExistingReadOnly(config), closeFailed);
  assertBlocked(config);
  assert.deepEqual(trace.slice(-3), ['COMMIT', 'ROLLBACK', 'close']);
  assert.equal(trace.filter(event => event === 'close').length, 1);
});

test('a changed ledger generation retires the reader even if its original identity returns', () => {
  const config = configuration('changed', 80n);
  const trace = useDatabase();
  const store = Store.openExistingReadOnly(config);
  const begins = trace.filter(event => event === 'BEGIN').length;

  files.set(config.databasePath, 81n);
  assert.throws(() => store.load(), { code: 'SERVICE_CREDIT_STORE_UNSAFE_FILE' });
  files.set(config.databasePath, 80n);
  assert.throws(() => store.load(), { code: 'SERVICE_CREDIT_STORE_CLOSED' });
  assert.equal(trace.filter(event => event === 'BEGIN').length, begins);
  assert.equal(trace.filter(event => event === 'close').length, 1);
});

test('a rollback journal retires the reader and an uncertain close retains ownership', () => {
  const config = configuration('journal', 90n);
  const journal = `${config.databasePath}-journal`;
  const trace = useDatabase({ onClose() {} });
  const store = Store.openExistingReadOnly(config);

  files.set(journal, 91n);
  assert.throws(() => store.load(), { code: 'SERVICE_CREDIT_STORE_UNSAFE_FILE' });
  files.delete(journal);
  assert.throws(() => store.load(), { code: 'SERVICE_CREDIT_STORE_CLOSED' });
  assert.throws(() => store.close(), closeFailed);
  assertBlocked(config);
  assert.equal(trace.filter(event => event === 'close').length, 1);
});

test('a failed writable validation releases the ledger after rollback and confirmed close', () => {
  const config = configuration('writer-validation', 100n);
  const trace = useDatabase({ readOnly: false, failAt: ['PRAGMA integrity_check'] });
  assert.throws(() => Store.openExisting(config), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  assert.deepEqual(trace.slice(-2), ['ROLLBACK', 'close']);
  const reopened = useDatabase({ readOnly: false });
  const writer = Store.openExisting(config);
  writer.close();
  writer.close();
  assert.equal(reopened.filter(event => event === 'close').length, 1);
});

test('uncertain writable setup or close retains the ledger path and the original file', () => {
  for (const [index, stage] of ['connection', 'validation', 'close'].entries()) {
    const inode = BigInt(101 + index);
    const config = configuration(`writer-held-${stage}`, inode);
    const alias = configuration(`writer-renamed-${stage}`, inode);
    const failAt = stage === 'connection' ? ['PRAGMA journal_mode']
      : stage === 'validation' ? ['PRAGMA integrity_check'] : [];
    const trace = useDatabase({ readOnly: false, failAt, onClose() {} });
    if (stage === 'close') {
      const writer = Store.openExisting(config);
      assert.throws(() => writer.close(), closeFailed);
      assert.throws(() => writer.close(), closeFailed);
    } else {
      assert.throws(() => Store.openExisting(config), closeFailed);
    }
    assert.throws(() => Store.openExisting(alias), quarantined);
    assert.throws(() => Store.migrateExisting(alias), quarantined);
    assert.throws(() => Store.openExistingReadOnly(alias), quarantined);
    files.set(config.databasePath, inode + 100n);
    assertBlocked(config);
    assert.equal(trace.filter(Array.isArray).length, 1);
    assert.equal(trace.filter(event => event === 'close').length, 1);
  }
});

test('a migration with failed rollback holds the SQLite transaction without a second attempt', () => {
  const config = configuration('writer-migration-rollback', 110n);
  const trace = useDatabase({ readOnly: false, failAt: ['ROLLBACK'] });
  assert.throws(() => Store.migrateExisting(config), { code: 'SERVICE_CREDIT_STORE_ROLLBACK_FAILED' });
  assertBlocked(config);
  assert.equal(trace.filter(event => event === 'BEGIN IMMEDIATE').length, 1);
  assert.equal(trace.filter(event => event === 'ROLLBACK').length, 1);
  assert.equal(trace.includes('close'), false);
});

test('a writable post-commit error preserves its outcome and permits only a verified reopen', () => {
  for (const confirmed of [true, false]) {
    const base = configuration(`writer-commit-${confirmed}`, confirmed ? 111n : 112n);
    const config = { ...base, testHooks: { afterCommit() { throw new Error('declared acknowledgment failure'); } } };
    const trace = useDatabase({ readOnly: false, onClose: confirmed ? undefined : () => {} });
    assert.throws(() => Store.openExisting(config), { code: 'SERVICE_CREDIT_STORE_COMMIT_FAILED' });
    assert.deepEqual(trace.slice(-2), ['COMMIT', 'close']);
    if (confirmed) {
      useDatabase({ readOnly: false });
      Store.openExisting(base).close();
    } else {
      assertBlocked(base);
    }
    assert.equal(trace.filter(Array.isArray).length, 1);
    assert.equal(trace.filter(event => event === 'close').length, 1);
  }
});
