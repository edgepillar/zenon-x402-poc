import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const storeLocation = new URL('../src/service-credit-zenon-funding-post-v1-payer-recovery-sqlite-store.js', import.meta.url);
const fixturePortUrl = 'data:text/javascript,' + encodeURIComponent(`
  export const files = new Map();
  export const databasePort = {};
  export const constants = { O_RDONLY: 0, O_NOFOLLOW: 1, O_RDWR: 2, O_CREAT: 4, O_EXCL: 8, O_DIRECTORY: 16 };
  export const realpathSync = path => path;
  export const readdirSync = () => Array.from(files.keys(), path => path.slice('/declared/'.length));
  export function lstatSync(path) {
    const directory = path === '/declared';
    const inode = directory ? 1n : files.get(path)?.inode;
    if (inode === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    return {
      dev: 1n, ino: inode, uid: BigInt(process.getuid()), nlink: 1n,
      mode: directory ? 0o700n : 0o600n, size: 4096n, mtimeNs: 1n, ctimeNs: 1n,
      isDirectory: () => directory, isFile: () => !directory, isSymbolicLink: () => false,
    };
  }
  export function openSync(path, flags) {
    if (flags & constants.O_CREAT) {
      if (files.has(path)) throw new Error('file already exists');
      files.set(path, { inode: 2n });
    }
    lstatSync(path);
    return path;
  }
  export const fstatSync = lstatSync;
  export function readSync(path, buffer) {
    buffer.write('SQLite format 3\0', 'ascii');
    buffer.writeUInt32BE(files.get(path).version, 60);
    buffer.writeUInt32BE(files.get(path).application, 68);
    return buffer.length;
  }
  export function fchmodSync() {}
  export function fsyncSync(path) { databasePort.fsync?.(path); }
  export function closeSync() {}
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
const { files, databasePort } = await import(fixturePortUrl);
const root = '/declared';
const resourceUrl = 'https://payer.synthetic.invalid/funding';
const policy = {
  policyVersion: 1, maxRequests: 4,
  serviceResourceUrl: 'https://payer.synthetic.invalid/service-credit/v1/execute',
};
const config = { databasePath: `${root}/payer.sqlite`, allowedRoot: root, resourceUrl, custodyPolicy: policy };
const relocated = { ...config, databasePath: `${root}/relocated.sqlite` };
const closeFailed = { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CLOSE_FAILED' };
const ownerBusy = { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_OWNER_BUSY' };
const held = { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_API_CREDIT_OWNER_HELD' };
let fixtureNumber = 0;

async function fixture() {
  files.clear();
  const storeUrl = new URL(storeLocation);
  storeUrl.searchParams.set('fixture', ++fixtureNumber);
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (context.parentURL === storeUrl.href && ['node:sqlite', 'node:fs'].includes(specifier)) {
        return { url: fixturePortUrl, shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
  });
  let store;
  try {
    store = await import(storeUrl.href);
  } finally {
    hook.deregister();
  }
  const trace = [];
  const controls = { failAt: [], close: null };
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
    const observeOpen = () => controls.observeOpen ? controls.observeOpen() : open;
    return {
      observeOpen,
      get isTransaction() { return transaction; },
      exec(sql) {
        trace.push(sql);
        if (controls.failAt.includes(sql)) throw new Error('declared statement failure');
        if (sql === 'BEGIN' || sql === 'BEGIN IMMEDIATE') transaction = true;
        else if (sql === 'COMMIT' || sql === 'ROLLBACK') transaction = false;
        else if (sql.startsWith('CREATE TABLE ')) {
          assert.equal(readOnly, false);
          file.tables.push({ type: 'table', name: sql.split(/[ (]/u)[2], sql });
        } else if (sql.startsWith('PRAGMA application_id = ')) file.application = Number(sql.split(' = ')[1]);
        else if (sql.startsWith('PRAGMA user_version = ')) file.version = Number(sql.split(' = ')[1]);
        else assert.ok(sql.startsWith('PRAGMA '), sql);
      },
      prepare(sql) {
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
          file.meta.owner_epoch += 1;
          return { changes: 1 };
        } };
        if (sql.startsWith('SELECT singleton,resource_url,owner_epoch FROM payer_recovery_meta')) {
          return { all: () => [file.meta] };
        }
        if (sql.startsWith('SELECT singleton,policy_version,max_requests,service_resource_url')) {
          return { all: () => [file.policy] };
        }
        if (/^SELECT COUNT\(\*\) AS count FROM original_/u.test(sql)) return { get: () => ({ count: 0 }) };
        if (/^SELECT (?:\*|singleton,envelope) FROM (?:original_|payer_recovery_state)/u.test(sql)) {
          return { all: () => [] };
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
  store.createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6(config).close();
  trace.length = 0;
  return {
    create: store.createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6,
    readOnly: store.openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6ReadOnly,
    readFunding: store.readZenonFundingPayerFundingSnapshotV6,
    writer: store.openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6,
    controls, trace,
  };
}

function relocateFile() {
  files.set(relocated.databasePath, files.get(config.databasePath));
  files.delete(config.databasePath);
}

test('a writable V6 retains its path until the native close is confirmed', async () => {
  const { writer, controls, trace } = await fixture();
  const owner = writer(config);
  controls.close = release => {
    assert.throws(() => owner.close(), closeFailed);
    assert.throws(() => writer(config), ownerBusy);
    release();
  };
  assert.equal(owner.close(), undefined);
  assert.equal(owner.close(), undefined);
  assert.equal(owner.inspectFundingOriginalLifecycle().databaseOpen, false);
  controls.close = null;
  writer(config).close();
  assert.equal(trace.filter(value => value === 'close').length, 2);
});

test('a writable V6 retains an uncertain close without calling SQLite again', async () => {
  for (const hooks of [
    { close() { throw new Error('declared close failure'); } },
    { close(release) { release(); return { get then() { assert.fail('unexpected receipt inspection'); } }; } },
    { close() {} },
    { observeOpen() { throw new Error('declared state failure'); } },
  ]) {
    const { writer, controls, trace } = await fixture();
    const owner = writer(config);
    Object.assign(controls, hooks);
    assert.throws(() => owner.close(), closeFailed);
    assert.throws(() => owner.close(), closeFailed);
    assert.equal(owner.inspectFundingOriginalLifecycle().quarantined, true);
    assert.throws(() => writer(config), ownerBusy);
    assert.deepEqual(trace.filter(Array.isArray), [['open', config.databasePath, false]]);
    assert.equal(trace.filter(value => value === 'close').length, 1);
  }
});

test('a failed writable V6 open releases its path only after verified cleanup', async () => {
  for (const closed of [true, false]) {
    const { writer, controls, trace } = await fixture();
    controls.failAt = ['PRAGMA integrity_check'];
    if (!closed) controls.close = () => {};
    assert.throws(() => writer(config), closed ? ownerBusy : closeFailed);
    assert.equal(trace.filter(value => value === 'ROLLBACK').length, 1);
    assert.equal(trace.filter(value => value === 'close').length, 1);
    controls.failAt = [];
    controls.close = null;
    if (closed) writer(config).close();
    else assert.throws(() => writer(config), ownerBusy);
    assert.equal(trace.filter(Array.isArray).length, closed ? 2 : 1);
  }
});

test('a failed writable V6 directory sync releases its path only after verified cleanup', async () => {
  const selected = { ...config, databasePath: `${root}/new-payer.sqlite` };
  const syncFailed = { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_DIRECTORY_SYNC_FAILED' };
  for (const outcome of ['closed', 'open', 'state unavailable']) {
    const { create, writer, controls, trace } = await fixture();
    if (outcome === 'open') controls.close = () => {};
    databasePort.fsync = path => {
      if (path !== root) return;
      if (outcome === 'state unavailable') {
        controls.observeOpen = () => { throw new Error('declared state failure'); };
      }
      throw new Error('declared parent sync failure');
    };
    try {
      assert.throws(() => create(selected), outcome === 'closed' ? syncFailed : closeFailed);
    } finally {
      delete databasePort.fsync;
    }
    assert.equal(trace.filter(value => value === 'close').length, outcome === 'state unavailable' ? 0 : 1);
    controls.close = null;
    if (outcome === 'closed') writer(selected).close();
    else assert.throws(() => writer(selected), ownerBusy);
    assert.equal(trace.filter(Array.isArray).length, outcome === 'closed' ? 2 : 1);
  }
});

test('V6 releases the original file for a new owner after a verified close', async () => {
  const { readOnly, writer, trace } = await fixture();
  const reader = readOnly(config);
  relocateFile();
  assert.throws(() => writer(relocated), ownerBusy);
  assert.throws(() => readOnly(relocated), ownerBusy);
  assert.equal(reader.close(), undefined);
  assert.equal(reader.close(), undefined);
  assert.equal(trace.filter(value => value === 'close').length, 1);
  writer(relocated).close();
  assert.deepEqual(trace.filter(Array.isArray), [
    ['open', config.databasePath, true],
    ['open', relocated.databasePath, false],
  ]);
});

for (const [name, onClose] of [
  ['throws', () => { throw new Error('declared close failure'); }],
  ['returns a value', release => { release(); return false; }],
  ['leaves the connection open', () => {}],
]) {
  test(`V6 close that ${name} holds the path and inode without another native call`, async () => {
    const { readOnly, writer, controls, trace } = await fixture();
    const reader = readOnly(config);
    controls.close = onClose;
    assert.throws(() => reader.close(), closeFailed);
    assert.throws(() => reader.close(), closeFailed);
    assert.equal(reader.inspectFundingOriginalLifecycle().quarantined, true);
    assert.throws(() => readOnly(config), ownerBusy);
    relocateFile();
    assert.throws(() => writer(relocated), ownerBusy);
    assert.deepEqual(trace.filter(Array.isArray), [['open', config.databasePath, true]]);
    assert.equal(trace.filter(value => value === 'close').length, 1);
  });
}

test('a reentrant close cannot report success while the native receipt is pending', async () => {
  const { readOnly, controls, trace } = await fixture();
  const reader = readOnly(config);
  let reentrantError;
  controls.close = release => {
    try { reader.close(); } catch (error) { reentrantError = error.code; }
    release();
  };
  assert.equal(reader.close(), undefined);
  assert.equal(reentrantError, closeFailed.code);
  assert.equal(trace.filter(value => value === 'close').length, 1);
});

test('funding inspection holds the original when rollback leaves its transaction active', async () => {
  const { readFunding, writer, controls, trace } = await fixture();
  controls.failAt = ['PRAGMA integrity_check', 'ROLLBACK'];
  assert.throws(() => readFunding(config), closeFailed);
  relocateFile();
  assert.throws(() => writer(relocated), ownerBusy);
  assert.throws(() => readFunding(relocated), held);
  assert.equal(trace.filter(value => value === 'ROLLBACK').length, 1);
  assert.equal(trace.includes('close'), false);
});

test('known funding snapshot closure releases the path for a later inspection', async () => {
  const { readFunding, trace } = await fixture();
  const first = readFunding(config);
  assert.equal(first.status, 'ABSENT');
  assert.deepEqual(readFunding(config), first);
  assert.equal(trace.filter(value => value === 'close').length, 2);
  assert.deepEqual(trace.filter(Array.isArray), [
    ['open', config.databasePath, true],
    ['open', config.databasePath, true],
  ]);
});
