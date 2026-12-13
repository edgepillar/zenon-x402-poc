import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { canonicalJson } from '../src/canonical.js';
import { issuedExecutionReceiptCode } from '../src/service-credit-execution-receipt.js';
import { InMemoryServiceCreditModel } from '../src/service-credit-model.js';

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
  observe, onRead, row = {},
} = {}) {
  row.envelope = storedEnvelope(state, executionState, revision);
  const selected = () => observe ? observe(row.envelope) : row.envelope;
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
      { singleton: 1, kind: 'text', get bytes() { return Buffer.byteLength(selected()); } }],
    [`SELECT envelope FROM ${table} WHERE singleton = 1`, { get envelope() { onRead?.(); return selected(); } }],
  ]);
  databasePort.open = (path, options) => {
    trace.push(['open', path]);
    assert.equal(options.readOnly, readOnly);
    let opened = true;
    let transaction = null;
    let pending = null;
    const observeOpen = () => opened;
    return {
      observeOpen,
      get isTransaction() { return transaction !== null; },
      exec(sql) {
        trace.push(sql);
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
        if (compoundWrites && sql === `UPDATE ${table} SET envelope = ? WHERE singleton = 1 AND envelope = ?`) {
          return { run(next, previous) {
            assert.equal(readOnly, false);
            assert.equal(transaction, 'BEGIN IMMEDIATE');
            assert.equal(pending, null);
            if (previous !== row.envelope) return { changes: 0 };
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

function assertBlocked(config) {
  for (const open of [Store.create, Store.openExisting, Store.migrateExisting, Store.openExistingReadOnly]) {
    assert.throws(() => open(config), quarantined);
  }
}

test('read-only inspection projects both histories through one committed transaction', () => {
  const config = configuration('snapshot', 11n);
  let reads = 0;
  const trace = useDatabase({ onRead() { reads++; } });
  const reader = Store.openExistingReadOnly(config);
  const start = trace.length;
  const initialReads = reads;
  const snapshot = reader.getDurableLedgerSnapshot();
  assert.equal(reads - initialReads, 1);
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

function originalFunding(activation) {
  const { transactionId, network, chainProfile, asset, amount, payee, offerId, offerVersion, holderId,
    capabilityCommitment, paymentResourceDigest, paymentRequirementDigest, paymentIntentDigest,
    grantFundingCommitment } = activation;
  return { transactionId, network, chainProfile, asset, amount, payee, offerId, offerVersion, holderId,
    capabilityCommitment, paymentResourceDigest, paymentRequirementDigest, paymentIntentDigest, grantFundingCommitment };
}

function syntheticFunding() {
  // Declared model data only. No ledger or chain supplied this record.
  const digest = digit => 'sha256:' + digit.repeat(64);
  const paymentHash = '1'.repeat(64);
  const scope = {
    providerId: 'provider', serviceId: 'service', resourceId: 'resource', resourceBinding: digest('e'),
    offerId: 'offer', offerVersion: 1, fundingPolicyId: 'funding', fundingPolicyVersion: 1,
  };
  const offer = { ...scope, modelVersion: 1, costPolicyId: 'execution-receipt-unit-v1' };
  const issuedActivation = {
    ...scope, activationVersion: 2, evidenceVersion: 1, inclusionAuthorizationDigest: digest('e'),
    authorityProfileId: 'authority.synthetic', authorityProfileVersion: 1, verifierVersion: 1,
    authorityRecordDigest: digest('d'), sourceSettlementId: 'settlement', transactionId: 'zenontx:' + paymentHash,
    holderId: 'holder', capabilityCommitment: digest('a'), totalUnits: 100, expiresAt: 2_000_000_100_000,
    scheme: 'exact', paymentFlow: 'upfront', network: 'zenon:testnet',
    chainProfile: { version: 1, chainIdentifier: '321', genesisMomentumHash: '1'.repeat(64) },
    asset: 'asset', amount: '1', payee: 'payee', payer: 'holder',
    paymentResourceDigest: digest('4'), paymentRequirementDigest: digest('2'),
    paymentIntentDigest: digest('1'), grantFundingCommitment: digest('3'), evidenceState: 'MOMENTUM_INCLUDED',
    confirmationPolicy: { policyId: 'zenon.authenticated-momentum-inclusion', policyVersion: 1, minimumConfirmations: 2 },
  };
  return { offer, issuedActivation, paymentHash };
}

test('stopped history separates payments and identical request IDs across holders', t => {
  const { offer, issuedActivation } = syntheticFunding();
  let now = issuedActivation.expiresAt - 1;
  const model = new InMemoryServiceCreditModel({ now: () => now, deriveCost });
  model.registerOffer(offer);
  const other = {
    ...issuedActivation, sourceSettlementId: 'other.payment', transactionId: 'zenontx:' + '2'.repeat(64),
    holderId: 'other.holder', payer: 'other.holder', capabilityCommitment: 'sha256:' + '5'.repeat(64),
  };
  const grants = [issuedActivation, other].map(activation => model.activateGrantFromTrustedRecord(activation));
  const keys = grants.map(({ grantId }) => ({ grantId, requestId: 'shared' }));
  for (const key of keys) {
    model.reserveRequest({
      ...key, modelVersion: 1, method: 'POST', routeId: 'service-credit.execute.v1',
      canonicalBodyDigest: 'sha256:' + createHash('sha256').update('').digest('hex'),
      selectedContentType: 'application/json', maxCostUnits: 1,
    });
    model.beginExecution(key);
    model.completeExecution({ ...key, cachedResult: {
      statusCode: 200, contentType: 'application/json', resultCode: key.grantId,
    } });
  }
  model.revokeGrant({ grantId: grants[0].grantId });
  now++;
  assert.equal(model.getGrant(grants[1].grantId).lifecycle, 'EXPIRED');
  const state = model.exportState();
  const restores = t.mock.method(InMemoryServiceCreditModel, 'fromState').mock;
  const trace = useDatabase({ state });
  const reader = Store.openExistingReadOnly(configuration('histories', 277n));
  try {
    for (const [i, input] of [issuedActivation, other].entries()) {
      const query = originalFunding(input);
      const history = reader.readOriginalFundingGrant(query);
      assert.deepEqual(history, model.readOriginalFundingGrant(query));
      assert.equal(history.record.storedLifecycle, i ? 'EXPIRED' : 'REVOKED');
      assert.equal(history.record.consumedUnits, 1);
      assert.deepEqual(reader.getActivation(grants[i].activationId), model.getActivation(grants[i].activationId));
      assert.deepEqual(reader.getRequest(keys[i]), model.getRequest(keys[i]));
      assert.equal(reader.getRequest(keys[i]).cachedResult.resultCode, grants[i].grantId);
      const foreign = grants[1 - i];
      for (const change of [
        { transactionId: foreign.transactionId }, { capabilityCommitment: foreign.capabilityCommitment },
        { holderId: foreign.holderId }, { transactionId: 'zenontx:' + '3'.repeat(64) },
        { paymentIntentDigest: 'sha256:' + '8'.repeat(64) }, { amount: '300' },
        { chainProfile: { ...query.chainProfile, chainIdentifier: '12345' } },
      ]) {
        const changed = { ...query, ...change };
        const missing = reader.readOriginalFundingGrant(changed);
        assert.equal(missing.status, 'NOT_RECORDED');
        assert.deepEqual(missing, model.readOriginalFundingGrant(changed));
      }
    }
    assert.equal(reader.getRequest({ ...keys[0], requestId: 'absent' }), null);
    assert.equal(reader.getActivation('constructor'), null);
    assert.equal(reader.getOffer({ offerId: offer.offerId, offerVersion: 999 }), null);
    assert.throws(() => reader.getGrant(grants[0].grantId), { code: 'SERVICE_CREDIT_STORE_READ_ONLY' });
    assert.deepEqual(reader.load().state, state);
    assert.equal(restores.callCount(), 1);
    assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
  } finally { reader.close(); }
});

test('stopped funding snapshot keeps the original payment, offer and execution revision together', t => {
  const { offer, issuedActivation, paymentHash } = syntheticFunding();
  const model = new InMemoryServiceCreditModel({ now: () => issuedActivation.expiresAt - 1, deriveCost });
  model.registerOffer(offer);
  model.registerOffer({ ...offer, offerVersion: 2, costPolicyId: 'different.price' });
  const { grantId } = model.activateGrantFromTrustedRecord(issuedActivation);
  model.revokeGrant({ grantId });
  const state = model.exportState();
  const restores = t.mock.method(InMemoryServiceCreditModel, 'fromState').mock;
  const trace = useDatabase({ state, revision: 47 });
  const reader = Store.openExistingReadOnly(configuration('recorded-funding', 820n));
  const read = () => reader.getStoppedFundingSnapshot(grantId, paymentHash);
  try {
    const snapshot = read();
    assert.deepEqual(snapshot, { revision: 47, grant: state.grants[0], offer: offer });
    assert.equal(snapshot.grant.lifecycle, 'REVOKED');
    assert.ok(Object.isFrozen(snapshot) && Object.isFrozen(snapshot.grant.activation) && Object.isFrozen(snapshot.offer));
    assert.equal(reader.getStoppedFundingSnapshot(grantId, '2'.repeat(64)), null);
    assert.equal(reader.getStoppedFundingSnapshot('grant_' + '3'.repeat(64), paymentHash), null);
    assert.equal(restores.callCount(), 1);
    assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
    assert.deepEqual(trace.slice(-2), ['BEGIN', 'COMMIT']);
  } finally { reader.close(); }
  assert.throws(read, { code: 'SERVICE_CREDIT_STORE_CLOSED' });
});

test('funding snapshot refuses a writer or malformed payment before opening a transaction', () => {
  const grantId = 'grant_' + '3'.repeat(64), hash = '4'.repeat(64);
  for (const readOnly of [false, true]) {
    const trace = useDatabase({ readOnly });
    const config = configuration('funding-input-' + readOnly, readOnly ? 821n : 822n);
    const store = readOnly ? Store.openExistingReadOnly(config) : Store.openExisting(config);
    const start = trace.length;
    try {
      const bad = [[grantId, hash + '\n'], [grantId, null], [grantId], [grantId, hash, null], ['other', hash]];
      if (!readOnly) bad.push([grantId, hash]);
      for (const args of bad) assert.throws(() => store.getStoppedFundingSnapshot(...args),
        { code: 'SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT' });
      assert.equal(trace.length, start);
    } finally { store.close(); }
  }
});

test('stopped funding lookup refuses a changed row before reporting even a missing payment', () => {
  const row = {};
  const trace = useDatabase({ row });
  const reader = Store.openExistingReadOnly(configuration('funding-change', 823n));
  try {
    row.envelope += ' ';
    assert.throws(() => reader.getStoppedFundingSnapshot('grant_' + '3'.repeat(64), '4'.repeat(64)),
      { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
    assert.deepEqual(trace.slice(-2), ['BEGIN', 'ROLLBACK']);
    assert.throws(() => reader.load(), quarantined);
  } finally { reader.close(); }
});

test('stopped key errors follow the model contract and never mask a failed read commit', () => {
  let getters = 0;
  const bad = [
    ['getOffer', { offerId: 'offer', offerVersion: 0 }],
    ['getRequest', { requestId: 'request', get grantId() { getters++; return 'ignored'; } }],
    ['getActivation', 'not an ID'],
    ['readOriginalFundingGrant', { transactionId: 'partial' }],
  ];
  const failAt = [];
  const trace = useDatabase({ failAt });
  const reader = Store.openExistingReadOnly(configuration('lookup-errors', 278n));
  const model = new InMemoryServiceCreditModel({ deriveCost });
  try {
    for (const [method, input] of bad) {
      const failure = { name: 'ServiceCreditModelError', code: 'INVALID_INPUT' };
      assert.throws(() => model[method](input), failure);
      assert.throws(() => reader[method](input), failure);
      assert.deepEqual(trace.slice(-2), ['BEGIN', 'COMMIT']);
    }
    assert.equal(getters, 0);
    assert.equal(reader.getRequest(Object.assign(Object.create(null), { grantId: 'g', requestId: 'r' })), null);
    failAt.push('COMMIT');
    assert.throws(() => reader.readOriginalFundingGrant({}), { code: 'SERVICE_CREDIT_STORE_COMMIT_FAILED' });
    assert.throws(() => reader.load(), { code: 'SERVICE_CREDIT_STORE_CLOSED' });
    assert.deepEqual(trace.slice(-4), ['BEGIN', 'COMMIT', 'ROLLBACK', 'close']);
  } finally { reader.close(); }
  assert.equal(trace.filter(event => event === 'close').length, 1);
});

test('a stopped reader refuses a different valid revision before projecting either history', () => {
  const config = configuration('revision-change', 281n);
  const next = storedEnvelope(ledgerState, null, 2);
  let changed = false;
  const trace = useDatabase({ revision: 1, observe: text => changed ? next : text });
  const reader = Store.openExistingReadOnly(config);
  try {
    changed = true;
    assert.throws(() => reader.getDurableLedgerSnapshot(), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
    changed = false;
    assert.throws(() => reader.load(), quarantined);
    assert.deepEqual(trace.slice(-2), ['BEGIN', 'ROLLBACK']);
  } finally { reader.close(); }
});

test('a stopped reader compares the row itself, even with the opening checksum and revision', () => {
  const config = configuration('same-checksum', 283n);
  let changed = false;
  const trace = useDatabase({
    observe: text => changed ? text.replace('"grants":[]', '"grants":{}') : text,
    onClose() {},
  });
  const reader = Store.openExistingReadOnly(config);
  changed = true;
  assert.throws(() => reader.getDurableExecutionSnapshot(), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  changed = false;
  assert.throws(() => reader.getDurableLedgerSnapshot(), quarantined);
  assert.deepEqual(trace.slice(-2), ['BEGIN', 'ROLLBACK']);
  assert.throws(() => reader.close(), closeFailed);
  assert.throws(() => reader.close(), closeFailed);
  assert.equal(trace.filter(sql => sql === 'close').length, 1);
  assertBlocked(config);
});

test('stopped funding cannot switch to another valid ledger at the same revision and length', () => {
  const { offer, issuedActivation, paymentHash } = syntheticFunding();
  const stateFor = holderId => {
    const model = new InMemoryServiceCreditModel({ deriveCost, now: () => issuedActivation.expiresAt - 1 });
    model.registerOffer(offer);
    model.activateGrantFromTrustedRecord({ ...issuedActivation, holderId, payer: holderId });
    return model.exportState();
  };
  const first = stateFor('holder.a'), next = stateFor('holder.b');
  const row = {};
  const config = configuration('same-revision', 824n);
  const trace = useDatabase({ state: first, row, revision: 7 });
  const reader = Store.openExistingReadOnly(config);
  const original = row.envelope;
  try {
    assert.equal(reader.getStoppedFundingSnapshot(first.grants[0].grantId, paymentHash).grant.holderId, 'holder.a');
    row.envelope = storedEnvelope(next, null, 7);
    assert.equal(row.envelope.length, original.length);
    assert.throws(() => reader.getStoppedFundingSnapshot(next.grants[0].grantId, paymentHash),
      { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
    assert.deepEqual(trace.slice(-2), ['BEGIN', 'ROLLBACK']);
    row.envelope = original;
    assert.throws(() => reader.load(), quarantined);
  } finally { reader.close(); }

  useDatabase({ state: next, revision: 7 });
  const reopened = Store.openExistingReadOnly(config);
  try {
    assert.equal(reopened.getStoppedFundingSnapshot(next.grants[0].grantId, paymentHash).grant.holderId, 'holder.b');
  } finally { reopened.close(); }
});

test('100 recorded results use one validated opening history and recheck the full row on every read', t => {
  const { offer, issuedActivation, paymentHash } = syntheticFunding();
  const now = () => issuedActivation.expiresAt - 1;
  const model = new InMemoryServiceCreditModel({ deriveCost, now });
  model.registerOffer(offer);
  for (const offerVersion of [2, 11, 10]) model.registerOffer({ ...offer, offerVersion, costPolicyId: 'fixed' });
  const { grantId } = model.activateGrantFromTrustedRecord(issuedActivation);
  const trace = useDatabase({ state: model.exportState(), readOnly: false, compoundWrites: true });
  const config = { ...configuration('recorded-series', 284n), now };
  const writer = Store.openExisting(config);
  const requests = [];
  const invalid = { code: 'SERVICE_CREDIT_STORE_INVARIANT_VIOLATION' };
  let ledger, execution;
  try {
    writer.initializeDurableExecution({
      expectedRevision: 0, ledgerId: 'ledger.local', capacity: 100,
      policy: { policyId: 'execution.fixed', policyVersion: 1, maxDurationMs: 5_000 },
    });
    let revision = 1;
    for (let i = 0; i < 100; i++) {
      const request = {
        modelVersion: 1, grantId, requestId: 'r' + i, method: 'POST', routeId: 'service-credit.execute.v1',
        canonicalBodyDigest: 'sha256:' + createHash('sha256').update('').digest('hex'),
        selectedContentType: 'application/json', maxCostUnits: 1,
      };
      const prepared = writer.prepareDurableExecution({ expectedRevision: revision, request, selectedDurationMs: 1000 });
      const { executionId } = prepared.execution;
      const fenced = writer.persistDurableExecutionFence({ expectedRevision: prepared.revision, executionId });
      const input = {
        expectedRevision: fenced.revision, executionId,
        cachedResult: { statusCode: 200, contentType: 'application/json', resultCode: issuedExecutionReceiptCode(executionId) },
      };
      if (i === 0) {
        const wrong = { ...input.cachedResult, resultCode: 'different' };
        assert.throws(() => writer.completeDurableExecution({ ...input, cachedResult: wrong }), invalid);
        assert.deepEqual(trace.slice(-2), ['BEGIN IMMEDIATE', 'ROLLBACK']);
      }
      revision = writer.completeDurableExecution(input).revision;
      requests.push(request);
    }
    ({ ledger, execution } = writer.getDurableLedgerSnapshot());
    assert.equal(ledger.state.grants[0].consumedUnits, 100);
  } finally { writer.close(); }

  const restores = t.mock.method(InMemoryServiceCreditModel, 'fromState').mock;
  let reads = 0;
  const history = useDatabase({ state: ledger.state, ...execution, onRead() { reads++; } });
  const reader = Store.openExistingReadOnly({ ...config, now() { assert.fail('unexpected clock read'); } });
  try {
    for (const request of requests) {
      const key = { grantId, requestId: request.requestId };
      const result = reader.getOriginalRequestExecutionSnapshot(request);
      assert.equal(result.request.cachedResult.resultCode, issuedExecutionReceiptCode(result.execution.executionId));
      assert.deepEqual(reader.getRequest(key), result.request);
      const funding = reader.getStoppedFundingSnapshot(grantId, paymentHash);
      assert.equal(funding.revision, result.revision);
      assert.deepEqual(funding.offer, offer);
    }
    const replay = reader.readDurableExecutionPreparation({
      expectedRevision: execution.revision, request: requests[0], selectedDurationMs: 1000,
    });
    assert.equal(replay.disposition, 'UNCHANGED');
    assert.deepEqual(reader.getDurableLedgerSnapshot(), { ledger, execution });
    assert.equal(reads, 303);
    assert.equal(restores.callCount(), 1);
    assert.equal(history.includes('BEGIN IMMEDIATE'), false);
    assert.equal(history.filter(sql => sql === 'COMMIT').length, reads);
  } finally { reader.close(); }

  // A self-consistent result and commitment must still identify the selected execution.
  const changed = structuredClone({ ledger, execution });
  const cached = changed.ledger.state.requests[0].cachedResult;
  cached.resultCode = 'different';
  changed.execution.executionState.executions[0].resultCommitment = 'sha256:' + createHash('sha256')
    .update('zenon-x402:service-credit-sqlite-result-v1\0').update(canonicalJson(cached)).digest('hex');
  useDatabase({ ...changed.execution, state: changed.ledger.state });
  const reopened = Store.openExistingReadOnly(config);
  try {
    assert.throws(() => reopened.getRequest({ grantId, requestId: requests[0].requestId }), invalid);
    assert.throws(() => reopened.getOriginalRequestExecutionSnapshot(requests[0]), invalid);
    assert.throws(() => reopened.readDurableExecutionPreparation({
      expectedRevision: execution.revision, request: requests[0], selectedDurationMs: 1000,
    }), invalid);
  } finally { reopened.close(); }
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

test('a change during the compound read withholds both histories and retires the reader', () => {
  const config = configuration('retired-during-read', 120n);
  let changed = false;
  const trace = useDatabase({ onRead() {
    if (changed) files.set(config.databasePath, 121n);
  } });
  const reader = Store.openExistingReadOnly(config);
  changed = true;
  const start = trace.length;
  assert.throws(() => reader.getDurableLedgerSnapshot(), { code: 'SERVICE_CREDIT_STORE_COMMIT_FAILED' });
  assert.deepEqual(trace.slice(start), ['BEGIN', 'COMMIT', 'close']);
  files.set(config.databasePath, 120n);
  assert.throws(() => reader.getDurableLedgerSnapshot(), { code: 'SERVICE_CREDIT_STORE_CLOSED' });
  reader.close();
  assert.equal(trace.filter(event => event === 'close').length, 1);
});
