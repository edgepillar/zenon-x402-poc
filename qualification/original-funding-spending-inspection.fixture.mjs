// Memory-only file and statement ports shared by the spending owner and
// Linux ledger tests. Resolve only these two modules against the declared ports.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const storeUrl = new URL('../src/original-funding-spending-sqlite-store.js', import.meta.url).href;
const ownerUrl = new URL('../src/original-funding-spending-file-owner.js', import.meta.url).href;
const portUrl = 'data:text/javascript,' + encodeURIComponent(`
  import { basename, dirname } from 'node:path';
  export const files = new Map();
  export class DatabaseSync {
    #open = true;
    constructor(port, options) {
      if (options !== undefined) {
        const file = files.get(port);
        file.opens.push(options);
        port = file.port;
      }
      this.port = port;
      Object.defineProperty(this, 'isOpen', {
        get() { return this.#open; }, enumerable: true, configurable: false,
      });
    }
    exec(sql) { this.port.exec(sql); }
    prepare(sql) { return this.port.prepare(sql); }
    close() { this.port.closes++; this.#open = false; }
  }
  export function lstatSync(path) {
    const file = files.get(path);
    const directory = Array.from(files.keys()).find(name => name.startsWith(path + '/'));
    return { dev: (file ?? files.get(directory))?.device ?? 1n, ino: file ? 2n : directory ? 3n : 4n,
      uid: BigInt(process.getuid()), gid: 1n, mode: file ? 0o600n : 0o700n, nlink: 1n, size: 4096n,
      isFile: () => file !== undefined, isDirectory: () => !!directory || path === '/', isSymbolicLink: () => false };
  }
  export const constants = {};
  export const readdirSync = root => Array.from(files.keys()).filter(name => dirname(name) === root).map(name => basename(name));
  export const statfsSync = () => ({ bavail: 3_000_000n, bsize: 4096n });
  export function realpathSync() { throw new Error('unexpected allocation during inspection'); }
  export function openSync() { throw new Error('unexpected raw file open'); }
  export { openSync as fstatSync, openSync as fsyncSync, openSync as closeSync };
`);
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if ((specifier === 'node:sqlite' && [storeUrl, ownerUrl].includes(context.parentURL))
        || (specifier === 'node:fs' && context.parentURL === ownerUrl)) {
      return { url: portUrl, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
let spendingStore;
let spendingFileOwner;
try {
  spendingStore = await import(storeUrl);
  spendingFileOwner = await import(ownerUrl);
} finally {
  hooks.deregister();
}
const { DatabaseSync, files } = await import(portUrl);

export function spendingInspectionFixture(grantRecovery, history) {
  const openWriter = grantRecovery ? spendingStore.openOriginalFundingSpendingGrantRecoverySqliteStore
    : spendingStore.openOriginalFundingSpendingSignerContextSqliteStore;
  return spendingFixture(openWriter, history);
}

// The two-table budget profile can record a spend without a signer fixture.
export function spendingBudgetFixture(limits) {
  return spendingFixture(spendingStore.openOriginalFundingSpendingSqliteStore, undefined, limits);
}

function spendingFixture(openWriter, history, limits = {}) {
  const policy = {
    version: 1, policyId: 'synthetic.policy', accountId: 'synthetic.account', network: 'synthetic.network',
    asset: 'synthetic.asset', recipients: ['synthetic.provider'],
    maxPayment: limits.maxPayment ?? '1', maxTotal: limits.maxTotal ?? '10',
    maxDaily: limits.maxDaily ?? '2', maxRecords: 4,
  };
  const selected = history?.creation;
  const databasePath = selected?.storageProfile.databasePath ?? '/declared/spending.sqlite';
  const ownerToken = {
    version: 1, storeId: 'synthetic.store', ownerId: 'synthetic.owner', accountId: policy.accountId,
    epoch: 1, minimumRevision: 0,
  };
  const create = selected?.storageProfile ?? { version: 1, mode: 'CREATE_NEW', databasePath, policy, storeId: ownerToken.storeId, ownerId: ownerToken.ownerId };
  const existing = history?.existing ?? { version: 1, mode: 'OPEN_EXISTING', databasePath, policy, ownerToken };
  const statements = [];
  const tables = [];
  let meta;
  let state;
  const pages = (selected?.filePolicy.maxDatabaseBytes ?? 65536) / 4096;
  const settings = {
    'PRAGMA page_size': { page_size: 4096 },
    'PRAGMA page_count': { page_count: 4 },
    ['PRAGMA max_page_count=' + pages]: { max_page_count: pages },
    'PRAGMA main.journal_mode': { journal_mode: 'delete' },
    'PRAGMA main.synchronous': { synchronous: 2 },
    'PRAGMA temp_store': { temp_store: 2 },
    'PRAGMA foreign_keys': { foreign_keys: 1 },
    'PRAGMA ignore_check_constraints': { ignore_check_constraints: 0 },
    'PRAGMA busy_timeout': { timeout: 0 },
  };
  const port = {
    closes: 0,
    queryOnly: 0,
    writerReserved: false,
    exec(sql) {
      statements.push(sql);
      if (sql.startsWith('PRAGMA temp_store=')) return;
      if (sql === 'PRAGMA query_only=ON') { this.queryOnly = 1; return; }
      if (sql === 'BEGIN IMMEDIATE' && this.writerReserved) throw new Error('declared writer reservation');
      if (sql.startsWith('CREATE TABLE ')) tables.push({ type: 'table', name: sql.split(/[ (]/u)[2], sql });
      else assert.ok(['BEGIN', 'BEGIN IMMEDIATE', 'COMMIT', 'ROLLBACK'].includes(sql), sql);
    },
    prepare(sql) {
      if (sql === 'PRAGMA query_only') return { get: () => ({ query_only: this.queryOnly }) };
      if (Object.hasOwn(settings, sql)) return { get: () => settings[sql] };
      if (sql === 'PRAGMA database_list') return { all: () => [{ name: 'main', file: databasePath }] };
      if (sql.startsWith('SELECT name,type,sql FROM main.sqlite_schema')) return { all: () => tables };
      if (sql.startsWith('SELECT name FROM main.sqlite_schema')) return { all: () => [] };
      if (sql === 'SELECT * FROM main.original_spending_meta_v1') return { all: () => [meta] };
      if (sql === 'SELECT * FROM main.original_spending_state_v1') return { all: () => [state] };
      if (sql.startsWith('SELECT payment_id,record_json FROM main.original_spending_')) return { all: () => {
        if (!history || state.state_json === 'null') return [];
        const signer = sql.includes('original_spending_signer_v2 ');
        assert.ok(signer || sql.includes('original_spending_grant_query_v1 '));
        const record = signer ? history.signedRecord : history.grantRecord;
        return record === null ? [] : [{ payment_id: history.paymentId, record_json: record }];
      } };
      assert.equal(this.queryOnly, 0, 'inspection attempted a write');
      if (sql === 'INSERT INTO main.original_spending_signer_v2 VALUES(?,?)') {
        return { run(id, raw) {
          assert.equal(id, history.paymentId);
          assert.equal(history.signedRecord, null);
          history.signedRecord = raw;
          return { changes: 1 };
        } };
      }
      if (sql === 'UPDATE main.original_spending_signer_v2 SET record_json=? WHERE payment_id=? AND record_json=?') {
        return { run(raw, id, expected) {
          if (id !== history.paymentId || expected !== history.signedRecord) return { changes: 0 };
          history.signedRecord = raw;
          return { changes: 1 };
        } };
      }
      if (sql === 'INSERT INTO main.original_spending_grant_query_v1 VALUES(?,?)') {
        return { run(id, raw) {
          assert.equal(id, history.paymentId);
          assert.equal(history.grantRecord, null);
          history.grantRecord = raw;
          return { changes: 1 };
        } };
      }
      if (sql === 'SELECT record_json FROM main.original_spending_signer_v2 WHERE payment_id=?'
          || sql === 'SELECT record_json FROM main.original_spending_grant_query_v1 WHERE payment_id=?') {
        return { get(id) {
          assert.equal(id, history.paymentId);
          return { record_json: sql.includes('signer_v2') ? history.signedRecord : history.grantRecord };
        } };
      }
      if (sql.startsWith('INSERT INTO main.original_spending_meta_v1')) return { run: (store_id, policy_json, owner_id, owner_epoch) => {
        meta = { singleton: 1, version: 1, store_id, policy_json, owner_id, owner_epoch };
      } };
      if (sql.startsWith('INSERT INTO main.original_spending_state_v1')) return { run: () => {
        state = { singleton: 1, revision: 0, state_json: 'null' };
      } };
      if (sql === 'UPDATE main.original_spending_state_v1 SET revision=?,state_json=? WHERE singleton=1 AND revision=? AND state_json=?') {
        return { run(revision, raw, previous, expected) {
          if (previous !== state.revision || expected !== state.state_json) return { changes: 0 };
          setState(raw);
          assert.equal(revision, state.revision);
          return { changes: 1 };
        } };
      }
      assert.fail(sql);
    },
  };
  const database = new DatabaseSync(port);
  openWriter(database, create).close();
  function setState(raw) {
    state = { singleton: 1, revision: JSON.parse(raw).revision, state_json: raw };
  }
  // A selected file profile can also start before the first reservation.
  if (history && history.raw !== null) setState(history.raw);
  statements.length = 0;
  return { database, create, existing, openWriter, port, statements, setState, advanceEpoch() { meta.owner_epoch += 1; } };
}

export { files, spendingStore, spendingFileOwner };
