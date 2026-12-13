import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { canonicalJson } from '../src/canonical.js';
import {
  captureOriginalServiceDispatchIntent, captureOriginalServiceRequestCustody,
  serializeOriginalServiceDispatchIntent, serializeOriginalServiceRequestCustody,
} from '../src/service-credit-original-request-custody-contract.js';
import { fundingPostPreparationInputFixture } from '../qualification/dynamic-plasma-funding-post-input.fixture.mjs';

// The payer module receives only in-memory file and database ports.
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

async function fixture(selection = config) {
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
        if (readOnly) assert.ok(['BEGIN', 'COMMIT', 'ROLLBACK', 'PRAGMA trusted_schema = OFF'].includes(sql), sql);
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
          file.meta.owner_epoch += 1;
          return { changes: 1 };
        } };
        if (sql.startsWith('SELECT singleton,resource_url,owner_epoch FROM payer_recovery_meta')) {
          return { all: () => [file.meta] };
        }
        if (sql.startsWith('SELECT singleton,policy_version,max_requests,service_resource_url')) {
          return { all: () => [file.policy] };
        }
        const count = /^SELECT COUNT\(\*\) AS count FROM (original_\w+)$/u.exec(sql);
        if (count) return { get: () => ({ count: file.rows?.[count[1]]?.length ?? 0 }) };
        if (sql === 'SELECT i.grant_id,i.request_id FROM original_dispatch_intents AS i'
            + ' LEFT JOIN original_response_observations AS r ON r.grant_id=i.grant_id AND r.request_id=i.request_id'
            + ' WHERE i.grant_id=? AND r.grant_id IS NULL ORDER BY i.grant_id,i.request_id LIMIT ?') {
          return { all(grant, limit) {
            return file.rows.original_dispatch_intents.filter(row => row.grant_id === grant
              && !file.rows.original_response_observations.some(response => response.grant_id === grant
                && response.request_id === row.request_id)).slice(0, limit)
              .map(({ grant_id, request_id }) => ({ grant_id, request_id }));
          } };
        }
        const select = /^SELECT (?:\*|singleton,envelope) FROM (original_\w+|payer_recovery_state)\b/u.exec(sql);
        if (select) {
          const rows = file.rows?.[select[1]] ?? [];
          if (sql === 'SELECT * FROM payer_recovery_state'
              || sql === 'SELECT singleton,envelope FROM original_payment_checkpoint WHERE singleton=1') return { get: () => rows[0], all: () => rows.slice() };
          if (sql.endsWith(' WHERE grant_id=?')) return { get: grant => rows.find(row => row.grant_id === grant) };
          if (sql.endsWith(' WHERE grant_id=? AND request_id=?')) return {
            get(grant, request) {
              trace.push(transaction ? 'snapshot lookup' : 'live lookup');
              return rows.find(row => row.grant_id === grant && row.request_id === request);
            },
          };
          return { all: limit => rows.slice(0, limit) };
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
  store.createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6(selection).close();
  trace.length = 0;
  return {
    store, storeUrl,
    create: store.createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6,
    readOnly: store.openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6ReadOnly,
    readFunding: store.readZenonFundingPayerFundingSnapshotV6,
    readHistory: store.readZenonFundingPayerOriginalServiceHistoryV6,
    writer: store.openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6,
    controls, trace,
  };
}

// Construct independent declared rows for the real reader. The payment bytes
// are the unsigned DATA fixture and all statements use the memory port above.
const sha = value => createHash('sha256').update(value).digest('hex');
const digest = (domain, value) => 'sha256:' + sha('zenon-x402:' + domain + '-v1\0'
  + (typeof value === 'string' ? value : canonicalJson(value)));
function populateHistory(selection, count, grants = 1) {
  const custodyPolicy = selection.custodyPolicy;
  const { serviceResourceUrl } = custodyPolicy;
  const { serializedCheckpoint } = fundingPostPreparationInputFixture({ resourceUrl }).checkpoint();
  const { binding, originalBytes } = JSON.parse(serializedCheckpoint);
  const { paymentPayload: paymentHeader, paymentRequirements: challengeHeader } = originalBytes;
  const state = { schemaVersion: 1, revision: 3, status: 'BOUND', ambiguityLatched: false,
    resourceUrl, challengeHeader, paymentHeader };
  const envelope = canonicalJson({ ...state, checksum: digest('payer-recovery-envelope', state) });
  const challengeDigest = digest('payer-recovery-challenge', challengeHeader);
  const paymentDigest = digest('payer-recovery-payment', paymentHeader);
  const funding = { fundingResourceUrl: resourceUrl, paymentHash: binding.paymentHash, network: 'zenon:testnet' };
  const intentBinding = { fundingRevision: 3, challengeDigest, paymentDigest, custodyPolicy };
  const rows = {
    payer_recovery_state: [{ singleton: 1, revision: 3, status: 'BOUND', ambiguity_latched: 0,
      challenge_digest: challengeDigest, payment_digest: paymentDigest, envelope }],
    original_payment_checkpoint: [{ singleton: 1, envelope: serializedCheckpoint }],
    original_service_requests: [], original_dispatch_intents: [], original_response_observations: [],
  };
  const requests = [], responses = [];
  const perGrant = count / grants;
  for (let i = 0; i < count; i++) {
    // Each grant starts at the same request ID to exercise both parts of the key.
    const grantId = 'grant.' + Math.floor(i / perGrant);
    const requestId = 'item.' + String(i % perGrant).padStart(3, '0');
    const key = { grant_id: grantId, request_id: requestId };
    const originalRequestJson = JSON.stringify({ modelVersion: 1, grantId, requestId, method: 'POST',
      routeId: 'service-credit.execute.v1', canonicalBodyDigest: 'sha256:' + sha(''),
      selectedContentType: 'application/json', maxCostUnits: 1 });
    const original = captureOriginalServiceRequestCustody({
      originalRequestJson, originalBodyBase64: '', serviceResourceUrl,
    }, funding);
    const originalText = serializeOriginalServiceRequestCustody(original);
    const intentText = serializeOriginalServiceDispatchIntent(captureOriginalServiceDispatchIntent(original, intentBinding));
    const resultCode = 'result.' + i;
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

test('V6 history verifies 100 linked responses in one snapshot without per-row lookups', async () => {
  const selection = { ...config, custodyPolicy: { ...policy, maxRequests: 100 } };
  const { readHistory, trace } = await fixture(selection);
  for (const grants of [1, 2]) {
    trace.length = 0;
    const { expected } = populateHistory(selection, 100, grants);
    const before = structuredClone(files.get(selection.databasePath));
    assert.deepEqual(readHistory(selection), expected);
    assert.deepEqual(files.get(selection.databasePath), before);
    assert.deepEqual(trace.filter(Array.isArray), [['open', selection.databasePath, true]]);
    assert.equal(trace.filter(entry => entry === 'snapshot lookup' || entry === 'live lookup').length, 0);
    assert.deepEqual(trace.filter(entry => ['BEGIN', 'COMMIT', 'close'].includes(entry)), ['BEGIN', 'COMMIT', 'close']);
  }
});

const corrupt = { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT' };

test('V6 revalidates every link on a fresh snapshot and rolls back inconsistent rows', async () => {
  const { readHistory, readFunding, trace } = await fixture();
  for (const mutate of [
    rows => { rows.original_service_requests[0].payment_hash = 'f'.repeat(64); },
    rows => { rows.original_service_requests[1] = rows.original_service_requests[0]; },
    rows => { rows.original_service_requests.shift(); },
    rows => { rows.original_dispatch_intents.shift(); },
    rows => { rows.original_dispatch_intents[1] = rows.original_dispatch_intents[0]; },
    rows => { rows.original_dispatch_intents[0].envelope = rows.original_dispatch_intents[2].envelope; },
    rows => { rows.original_response_observations[0].envelope = rows.original_response_observations[2].envelope; },
    rows => { rows.original_response_observations[1] = rows.original_response_observations[0]; },
    rows => { rows.original_response_observations[0].envelope += ' '; },
  ]) {
    const { rows, expected } = populateHistory(config, 4, 2);
    assert.deepEqual(readHistory(config), expected);
    mutate(rows);
    for (const read of [readHistory, readFunding]) {
      trace.length = 0;
      assert.throws(() => read(config), corrupt, String(mutate));
      assert.deepEqual(trace.filter(entry => ['BEGIN', 'COMMIT', 'ROLLBACK', 'close'].includes(entry)),
        ['BEGIN', 'ROLLBACK', 'close']);
    }
  }
});

test('V6 permits pending requests in funding snapshots but withholds incomplete history', async () => {
  const { readFunding, readHistory } = await fixture();
  const { rows } = populateHistory(config, 4, 2);
  rows.original_dispatch_intents.shift();
  rows.original_response_observations.splice(0, 2);
  assert.equal(readFunding(config).serviceRecordsAbsent, false);
  assert.throws(() => readHistory(config), corrupt);
});

test('V6 writer uses fresh records after committing its opening transaction', async () => {
  const { writer, trace } = await fixture();
  const { rows } = populateHistory(config, 4, 2);
  const owner = writer(config);
  try {
    assert.equal(trace.includes('snapshot lookup'), false);
    assert.ok(trace.includes('COMMIT'));
    assert.ok(trace.indexOf('live lookup') > trace.indexOf('COMMIT'));
    const key = { grantId: 'grant.0', requestId: 'item.000' };
    assert.equal(owner.getOriginalRequest(key).grantId, key.grantId);
    rows.original_dispatch_intents[0].envelope = rows.original_dispatch_intents[2].envelope;
    assert.throws(() => owner.getOriginalRequest(key), corrupt);
  } finally { owner.close(); }
});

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
  let thenReads = 0;
  for (const hooks of [
    { close() { throw new Error('declared close failure'); } },
    { close(release) { release(); return { get then() { thenReads++; } }; } },
    { close() {} },
    { observeOpen() { return null; } },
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
  assert.equal(thenReads, 0);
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

test('the recorded payer client can read the original checkpoint without advancing the epoch or dispatching', async () => {
  const { storeUrl, readFunding, trace } = await fixture();
  populateHistory(config, 2);
  const checkpoint = fundingPostPreparationInputFixture({ resourceUrl }).checkpoint();
  const before = structuredClone(files.get(config.databasePath));
  const clientUrl = new URL('../src/service-credit-custodied-sqlite-http-client.js', import.meta.url);
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL === clientUrl.href && specifier === './service-credit-zenon-funding-post-v1-payer-recovery-sqlite-store.js') {
        return { url: storeUrl.href, shortCircuit: true };
      }
      return next(specifier, context);
    },
  });
  let open;
  try {
    ({ openServiceCreditCustodiedSqliteHistoryV6: open } = await import(clientUrl.href));
  } finally {
    hook.deregister();
  }
  const client = open({
    databasePath: config.databasePath, allowedRoot: root, fundingResourceUrl: resourceUrl, custodyPolicy: policy,
    selectedGrantId: 'grant.0', deadlineMs: 1000, requestImpl: () => assert.fail('unexpected dispatch'),
  });
  try {
    assert.equal(Object.hasOwn(client, 'submitOriginal'), false);
    assert.deepEqual(client.readOriginalPaymentCheckpoint(checkpoint.expectedPins), JSON.parse(checkpoint.serializedCheckpoint));
    const key = { grantId: 'grant.0', requestId: 'item.001' };
    const state = client.readOriginalRecoveryState(key);
    assert.equal(state.responseObservation.resultCode, 'result.1');
    assert.equal(state.authority, 'NONE');
    assert.throws(() => client.readOriginalRecoveryState({ ...key, grantId: 'grant.1' }),
      { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_FOREIGN_GRANT' });
    assert.deepEqual(client.readOriginalPaymentCheckpoint(checkpoint.expectedPins), JSON.parse(checkpoint.serializedCheckpoint));
  } finally {
    await client.close();
  }
  assert.equal(client.snapshot().resource.storeCloseOutcome, 'RETURNED');
  assert.equal(readFunding(config).serializedCheckpoint, checkpoint.serializedCheckpoint);
  assert.deepEqual(files.get(config.databasePath), before);
  assert.deepEqual(trace.filter(Array.isArray), Array(2).fill(['open', config.databasePath, true]));
  assert.equal(trace.filter(event => event === 'close').length, 2);
});

test('recorded payer inspection refuses a write and a changed owner epoch', async () => {
  const { readOnly, trace } = await fixture();
  populateHistory(config, 2);
  const reader = readOnly(config);
  try {
    assert.throws(() => reader.recoverAfterRestart(), { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_READ_ONLY' });
    assert.equal(reader.load().status, 'BOUND');
    files.get(config.databasePath).meta.owner_epoch++;
    assert.throws(() => reader.load(), corrupt);
    assert.equal(reader.inspectFundingOriginalLifecycle().quarantined, true);
    assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
  } finally {
    reader.close();
  }
});

for (const [version, suffix] of [
  [1, 'SqliteStore'],
  [2, 'CustodySqliteStoreV2'],
  [3, 'DispatchIntentSqliteStoreV3'],
  [4, 'CustodyQuarantineSqliteStoreV4'],
  [5, 'ResponseObservationSqliteStoreV5'],
]) {
  test(`V${version} releases only a confirmed writable owner`, async () => {
    const { store, controls, trace } = await fixture();
    const options = { databasePath: `${root}/v${version}.sqlite`, allowedRoot: root, resourceUrl };
    if (version > 1) options.custodyPolicy = policy;
    const create = store[`createZenonFundingPayerRecovery${suffix}`];
    const open = store[`openZenonFundingPayerRecovery${suffix}`];
    create(options).close();
    const owner = open(options);
    controls.close = () => {};
    assert.throws(() => owner.close(), closeFailed);
    assert.throws(() => owner.close(), closeFailed);
    assert.throws(() => open(options), ownerBusy);
    assert.equal(trace.filter(Array.isArray).length, 2);
    assert.equal(trace.filter(value => value === 'close').length, 2);
  });
}
