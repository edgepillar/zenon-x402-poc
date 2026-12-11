import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const storeUrl = new URL('../src/original-funding-spending-sqlite-store.js', import.meta.url).href;
const portUrl = 'data:text/javascript,' + encodeURIComponent(`
  export class DatabaseSync {
    constructor(port) { this.port = port; }
    exec(sql) { this.port.exec(sql); }
    prepare(sql) { return this.port.prepare(sql); }
  }
`);
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'node:sqlite' && context.parentURL === storeUrl) {
      return { url: portUrl, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
let spendingStore;
try {
  spendingStore = await import(storeUrl);
} finally {
  hooks.deregister();
}
const { DatabaseSync } = await import(portUrl);

function fixture(grantRecovery) {
  const policy = {
    version: 1, policyId: 'synthetic.policy', accountId: 'synthetic.account', network: 'synthetic.network',
    asset: 'synthetic.asset', recipients: ['synthetic.provider'], maxPayment: '1', maxTotal: '10',
    maxDaily: '2', maxRecords: 4,
  };
  const databasePath = '/declared/spending.sqlite';
  const ownerToken = {
    version: 1, storeId: 'synthetic.store', ownerId: 'synthetic.owner', accountId: policy.accountId,
    epoch: 1, minimumRevision: 0,
  };
  const create = { version: 1, mode: 'CREATE_NEW', databasePath, policy, storeId: ownerToken.storeId, ownerId: ownerToken.ownerId };
  const existing = { version: 1, mode: 'OPEN_EXISTING', databasePath, policy, ownerToken };
  const statements = [];
  const tables = [];
  let meta;
  let state;
  const settings = {
    'PRAGMA main.journal_mode': { journal_mode: 'delete' },
    'PRAGMA main.synchronous': { synchronous: 2 },
    'PRAGMA temp_store': { temp_store: 2 },
    'PRAGMA foreign_keys': { foreign_keys: 1 },
    'PRAGMA ignore_check_constraints': { ignore_check_constraints: 0 },
    'PRAGMA busy_timeout': { timeout: 0 },
  };
  const port = {
    queryOnly: 0,
    writerReserved: false,
    exec(sql) {
      statements.push(sql);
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
      if (sql.startsWith('SELECT payment_id,record_json FROM main.original_spending_')) return { all: () => [] };
      assert.equal(this.queryOnly, 0, 'inspection attempted a write');
      if (sql.startsWith('INSERT INTO main.original_spending_meta_v1')) return { run: (store_id, policy_json, owner_id, owner_epoch) => {
        meta = { singleton: 1, version: 1, store_id, policy_json, owner_id, owner_epoch };
      } };
      if (sql.startsWith('INSERT INTO main.original_spending_state_v1')) return { run: () => {
        state = { singleton: 1, revision: 0, state_json: 'null' };
      } };
      assert.fail(sql);
    },
  };
  const database = new DatabaseSync(port);
  const openWriter = grantRecovery ? spendingStore.openOriginalFundingSpendingGrantRecoverySqliteStore
    : spendingStore.openOriginalFundingSpendingSignerContextSqliteStore;
  openWriter(database, create).close();
  statements.length = 0;
  return { database, create, existing, openWriter, port, statements, advanceEpoch() { meta.owner_epoch += 1; } };
}

for (const profile of ['SIGNER_CONTEXT_V1', 'GRANT_RECOVERY_V1']) {
  test(`the ${profile} history uses deferred transactions under a writer reservation`, () => {
    const grantRecovery = profile === 'GRANT_RECOVERY_V1';
    const f = fixture(grantRecovery);
    f.port.writerReserved = true;
    assert.throws(() => f.openWriter(f.database, f.existing), { message: 'ORIGINAL_SPENDING_SQLITE_OPEN_REFUSED' });
    assert.deepEqual(f.statements.splice(0), ['BEGIN IMMEDIATE']);

    f.port.queryOnly = 1;
    const history = spendingStore.openOriginalFundingSpendingInspectionSqliteStore(f.database, f.existing, profile);
    assert.equal(history.load(f.existing.policy.accountId), null);
    assert.equal(history.readSignerRecord('synthetic.payment'), null);
    if (grantRecovery) assert.equal(history.readGrantQuery('synthetic.payment'), null);
    assert.throws(() => history.beginSignerAttempt('synthetic.payment', {}, {}), { message: 'ORIGINAL_SPENDING_SQLITE_INSPECTION_ONLY' });
    assert.throws(() => history.transferOwnership('synthetic.next'), { message: 'ORIGINAL_SPENDING_SQLITE_INSPECTION_ONLY' });
    assert.deepEqual(f.statements.splice(0), Array.from({ length: grantRecovery ? 4 : 3 }, () => ['BEGIN', 'COMMIT']).flat());

    f.advanceEpoch();
    assert.throws(() => history.readSignerRecord('synthetic.payment'), { message: 'ORIGINAL_SPENDING_SQLITE_STORE_UNAVAILABLE' });
    assert.equal(history.snapshot().held, true);
    assert.deepEqual(f.statements, ['BEGIN', 'ROLLBACK']);
    history.close();
  });
}

test('spending history refuses creation and a connection without query-only admission', () => {
  const f = fixture(true);
  const open = spendingStore.openOriginalFundingSpendingInspectionSqliteStore;
  assert.throws(() => open(f.database, f.create, 'GRANT_RECOVERY_V1'), { message: 'ORIGINAL_SPENDING_SQLITE_INPUT' });
  assert.deepEqual(f.statements, []);
  assert.throws(() => open(f.database, f.existing, 'GRANT_RECOVERY_V1'), { message: 'ORIGINAL_SPENDING_SQLITE_OPEN_REFUSED' });
  assert.deepEqual(f.statements, ['BEGIN', 'ROLLBACK']);
});
