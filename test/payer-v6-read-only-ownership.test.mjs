import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { canonicalJson } from '../src/canonical.js';
import {
  createServiceCreditCustodiedRequestOwnerV5, createServiceCreditCustodiedRequestOwnerV6,
} from '../src/service-credit-custodied-request-owner.js';
import {
  createApiCreditRecordedServiceResultApplication, validateApiCreditRecordedResponseBinding,
} from '../src/api-credit-recorded-service-result.js';
import {
  captureOriginalServiceDispatchIntent, captureOriginalServiceRequestCustody,
  parseOriginalServiceRequestCustody, snapshotOriginalServiceRequestCustodyPolicy,
  serializeOriginalServiceDispatchIntent, serializeOriginalServiceRequestCustody,
} from '../src/service-credit-original-request-custody-contract.js';
import { fundingPostPreparationInputFixture } from '../qualification/dynamic-plasma-funding-post-input.fixture.mjs';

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
// Count only fixed digest domains in this store and its custody module. The actual
// hash consumes every byte. No header or payload text enters the counters.
const countingHashUrl = 'data:text/javascript,' + encodeURIComponent(`
  import { createHash as hash } from 'node:crypto';
  export const counts = { challenge: 0, payment: 0, policy: 0, original: 0, intent: 0, response: 0 };
  export function createHash(...args) {
    const h = hash(...args);
    const update = h.update;
    h.update = function (domain, ...rest) {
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

async function fixture(selection = config, { countDigests = false } = {}) {
  files.clear();
  const storeUrl = new URL(storeLocation);
  storeUrl.searchParams.set('fixture', ++fixtureNumber);
  const clientUrl = new URL('../src/service-credit-custodied-sqlite-http-client.js', import.meta.url);
  clientUrl.search = storeUrl.search;
  const custodyPath = './service-credit-original-request-custody-contract.js';
  const custodyUrl = new URL(custodyPath, storeUrl);
  custodyUrl.search = storeUrl.search;
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (countDigests && context.parentURL === storeUrl.href && specifier === custodyPath) {
        return { url: custodyUrl.href, shortCircuit: true };
      }
      if (countDigests && specifier === 'node:crypto'
          && (context.parentURL === storeUrl.href || context.parentURL === custodyUrl.href)) {
        return { url: countingHashUrl, shortCircuit: true };
      }
      if (context.parentURL === clientUrl.href && new URL(specifier, clientUrl).href === storeLocation.href) {
        return { url: storeUrl.href, shortCircuit: true };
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
    clients = await import(clientUrl.href);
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
    // The memory port can undo the funding pair or one custody append
    // in a transaction. No file or SQLite connection backs these rows.
    let priorFunding = null;
    let appended = null;
    function append(table, row) {
      assert.equal(appended, null);
      const rows = file.rows[table];
      appended = { rows, row };
      rows.push(row);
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
        if (controls.failAt.includes(sql)) throw new Error('declared statement failure');
        if (sql === 'BEGIN' || sql === 'BEGIN IMMEDIATE') {
          assert.equal(transaction, false);
          transaction = true;
        } else if (sql === 'COMMIT' || sql === 'ROLLBACK') {
          assert.equal(transaction, true);
          if (sql === 'ROLLBACK' && priorFunding) Object.assign(file.rows, priorFunding);
          if (sql === 'ROLLBACK' && appended) assert.equal(appended.rows.pop(), appended.row);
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
        if (sql.startsWith('INSERT INTO payer_recovery_state(')) return { run(
          revision, status, ambiguity_latched, challenge_digest, payment_digest, envelope,
        ) {
          fundingWrite();
          assert.equal(file.rows.payer_recovery_state.length, 0);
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
        if (sql.startsWith('SELECT i.grant_id,i.request_id FROM original_dispatch_intents AS i')) {
          return { all(grant, limit) {
            trace.push('legacy pending join');
            return file.rows.original_dispatch_intents.filter(row => row.grant_id === grant
              && !file.rows.original_response_observations.some(response => response.grant_id === grant
                && response.request_id === row.request_id)).slice(0, limit);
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
  store.createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6(selection).close();
  trace.length = 0;
  return {
    clients,
    create: store.createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6,
    readOnly: store.openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6ReadOnly,
    readFunding: store.readZenonFundingPayerFundingSnapshotV6,
    readHistory: store.readZenonFundingPayerOriginalServiceHistoryV6,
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
function populateHistory(selection, count, grants = 1, { revision = 3, ambiguityLatched = false } = {}) {
  const custodyPolicy = selection.custodyPolicy;
  const { serviceResourceUrl } = custodyPolicy;
  const { serializedCheckpoint } = fundingPostPreparationInputFixture({ resourceUrl }).checkpoint();
  const { binding, originalBytes } = JSON.parse(serializedCheckpoint);
  const { paymentPayload: paymentHeader, paymentRequirements: challengeHeader } = originalBytes;
  const state = { schemaVersion: 1, revision, status: 'BOUND', ambiguityLatched,
    resourceUrl, challengeHeader, paymentHeader };
  const envelope = canonicalJson({ ...state, checksum: digest('payer-recovery-envelope', state) });
  const challengeDigest = digest('payer-recovery-challenge', challengeHeader);
  const paymentDigest = digest('payer-recovery-payment', paymentHeader);
  const funding = { fundingResourceUrl: resourceUrl, paymentHash: binding.paymentHash, network: 'zenon:testnet' };
  const intentBinding = { fundingRevision: revision, challengeDigest, paymentDigest, custodyPolicy };
  const rows = {
    payer_recovery_state: [{ singleton: 1, revision, status: 'BOUND', ambiguity_latched: Number(ambiguityLatched),
      challenge_digest: challengeDigest, payment_digest: paymentDigest, envelope }],
    original_payment_checkpoint: [{ singleton: 1, envelope: serializedCheckpoint }],
    original_service_requests: [], original_dispatch_intents: [], original_response_observations: [],
    original_custody_quarantines: [],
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
    assert.deepEqual(readHistory(selection), expected);
    assert.equal(trace.filter(entry => entry === 'snapshot lookup' || entry === 'live lookup').length, 0);
    assert.deepEqual(trace.filter(entry => ['BEGIN', 'COMMIT', 'close'].includes(entry)), ['BEGIN', 'COMMIT', 'close']);
  }
});

const corrupt = { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT' };

test('V6 hashes each funding header and policy once per scan and each linked record once', async () => {
  const selection = { ...config, custodyPolicy: { ...policy, maxRequests: 100 } };
  const { readHistory, readOnly, writer } = await fixture(selection, { countDigests: true });
  const { counts } = await import(countingHashUrl);
  function verifyScan(read) {
    for (const key of Object.keys(counts)) counts[key] = 0;
    read();
    assert.deepEqual(counts, { challenge: 1, payment: 1, policy: 1, original: 100, intent: 100, response: 100 });
  }
  const oneGrant = populateHistory(selection, 100);
  verifyScan(() => assert.deepEqual(readHistory(selection), oneGrant.expected));
  const { rows, expected } = populateHistory(selection, 100, 2);
  verifyScan(() => assert.deepEqual(readHistory(selection), expected));
  const owner = writer(selection);
  try {
    for (const grantId of ['grant.2', 'grant.3']) owner.latchOriginalRequestCustodyQuarantine({ grantId });
  } finally { owner.close(); }
  const reader = readOnly(selection);
  try {
    verifyScan(() => assert.equal(reader.getOriginalRequestCustodyQuarantine({ grantId: 'grant.3' }).grantId, 'grant.3'));
    verifyScan(() => assert.equal(reader.getOriginalRecoverySnapshotV6(serviceKey).responseObservation.resultCode, 'result.0'));
    verifyScan(() => assert.equal(reader.getOriginalSubmissionSnapshotV6(serviceKey).atCapacity, true));
    rows.payer_recovery_state[0].payment_digest = 'sha256:' + 'a'.repeat(64);
    assert.throws(() => reader.load(), corrupt);
  } finally { reader.close(); }
});

test('V6 dispatch intent retains canonical bytes for parsed and reordered original records', async () => {
  await fixture();
  const { rows } = populateHistory(config, 1);
  const text = rows.original_service_requests[0].envelope;
  const original = parseOriginalServiceRequestCustody(text);
  const reordered = Object.freeze(Object.fromEntries(Object.entries(original).reverse()));
  const custodyPolicy = snapshotOriginalServiceRequestCustodyPolicy(policy, resourceUrl);
  const { revision, challenge_digest, payment_digest } = rows.payer_recovery_state[0];
  const binding = { fundingRevision: revision, challengeDigest: challenge_digest, paymentDigest: payment_digest,
    custodyPolicy };
  const core = {
    intentVersion: 1, profile: original.profile, state: 'INTENT_RECORDED',
    grantId: original.grantId, requestId: original.requestId, originalChecksum: original.checksum,
    originalEnvelopeDigest: 'sha256:' + sha(text), fundingResourceUrl: resourceUrl,
    paymentHash: original.paymentHash, network: original.network, fundingRevision: revision,
    challengeDigest: challenge_digest, paymentDigest: payment_digest,
    custodyPolicyDigest: digest('dispatch-intent-policy', policy),
  };
  const expected = canonicalJson({ ...core, checksum: digest('original-dispatch-intent', core) });
  for (const input of [original, reordered, original]) {
    const intent = captureOriginalServiceDispatchIntent(input, binding);
    assert.equal(serializeOriginalServiceDispatchIntent(intent), expected);
  }
  const supplied = { ...policy };
  binding.custodyPolicy = supplied;
  assert.equal(serializeOriginalServiceDispatchIntent(captureOriginalServiceDispatchIntent(original, binding)), expected);
  supplied.maxRequests++;
  const changed = captureOriginalServiceDispatchIntent(original, binding);
  assert.equal(changed.custodyPolicyDigest, digest('dispatch-intent-policy', supplied));
  assert.notEqual(changed.custodyPolicyDigest, core.custodyPolicyDigest);
});

test('V6 rejects foreign origins and unverified copies after computing the policy digest', async () => {
  await fixture();
  const { rows } = populateHistory(config, 1);
  const original = parseOriginalServiceRequestCustody(rows.original_service_requests[0].envelope);
  const { fundingRevision, challengeDigest, paymentDigest } = JSON.parse(rows.original_dispatch_intents[0].envelope);
  const custodyPolicy = snapshotOriginalServiceRequestCustodyPolicy(policy, resourceUrl);
  const binding = { fundingRevision, challengeDigest, paymentDigest, custodyPolicy };
  captureOriginalServiceDispatchIntent(original, binding);
  const foreign = captureOriginalServiceRequestCustody({
    originalRequestJson: original.originalRequestJson, originalBodyBase64: '',
    serviceResourceUrl: 'https://other.invalid/service-credit/v1/execute',
  }, { fundingResourceUrl: 'https://other.invalid/funding', paymentHash: original.paymentHash, network: original.network });
  const rejected = { code: 'service_credit_original_request_custody_rejected' };
  let touches = 0;
  const trap = () => { touches++; throw new Error('unexpected input access'); };
  for (const input of [foreign, Object.freeze({ ...original, requestId: 'other' }),
    Object.freeze({ ...original, checksum: paymentDigest }), new Proxy(original, { get: trap })]) {
    assert.throws(() => captureOriginalServiceDispatchIntent(input, binding), rejected);
  }
  for (const input of [Object.freeze({ ...policy, maxRequests: 0 }), new Proxy(custodyPolicy, { get: trap }),
    Object.freeze({ ...policy, get serviceResourceUrl() { return trap(); } })]) {
    assert.throws(() => captureOriginalServiceDispatchIntent(original, { ...binding, custodyPolicy: input }), rejected);
  }
  assert.equal(touches, 0);
});

test('V6 checks the stored policy again after a complete history scan on the same handle', async () => {
  const { readOnly, trace } = await fixture();
  populateHistory(config, 4);
  const reader = readOnly(config);
  try {
    assert.equal(reader.getOriginalRecoverySnapshotV6(serviceKey).responseObservation.resultCode, 'result.0');
    files.get(config.databasePath).policy.max_requests++;
    trace.length = 0;
    assert.throws(() => reader.getOriginalRecoverySnapshotV6(serviceKey), corrupt);
    assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK']);
  } finally { reader.close(); }
});

test('V6 revalidates every link on a fresh snapshot and rolls back inconsistent rows', async () => {
  const { readHistory, readFunding, trace } = await fixture();
  for (const mutate of [
    rows => { rows.original_service_requests[0].payment_hash = 'f'.repeat(64); },
    rows => { rows.original_service_requests[1] = rows.original_service_requests[0]; },
    rows => { rows.original_service_requests.shift(); },
    rows => { rows.original_dispatch_intents.shift(); },
    rows => { rows.original_dispatch_intents[0].request_id = 'other'; },
    rows => { rows.original_dispatch_intents.at(-1).envelope += ' '; },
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

test('V6 checks the funding binding even for a canonical original with no intent', async () => {
  const { readFunding, trace } = await fixture();
  for (const change of [
    { paymentHash: 'f'.repeat(64) }, { network: 'zenon:other' },
    { fundingResourceUrl: 'https://payer.synthetic.invalid/other' },
  ]) {
    const { rows } = populateHistory(config, 4, 2);
    rows.original_response_observations.pop();
    rows.original_dispatch_intents.pop();
    assert.equal(readFunding(config).serviceRecordsAbsent, false);
    const row = rows.original_service_requests.at(-1);
    const { originalRequestJson, originalBodyBase64, serviceResourceUrl,
      fundingResourceUrl, paymentHash, network } = JSON.parse(row.envelope);
    const other = captureOriginalServiceRequestCustody({
      originalRequestJson, originalBodyBase64, serviceResourceUrl,
    }, { fundingResourceUrl, paymentHash, network, ...change });
    row.envelope = serializeOriginalServiceRequestCustody(other);
    row.payment_hash = other.paymentHash;
    row.network = other.network;
    trace.length = 0;
    assert.throws(() => readFunding(config), corrupt);
    assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK']);
  }
});

test('V6 rejects canonical pending intents for a different funding revision, header or policy', async () => {
  const { readFunding, trace } = await fixture();
  for (const change of [
    { fundingRevision: 4 }, { challengeDigest: 'sha256:' + 'e'.repeat(64) },
    { paymentDigest: 'sha256:' + 'd'.repeat(64) }, { custodyPolicy: { ...policy, maxRequests: 5 } },
  ]) {
    const { rows } = populateHistory(config, 4, 2);
    rows.original_response_observations.pop();
    assert.equal(readFunding(config).serviceRecordsAbsent, false);
    const original = JSON.parse(rows.original_service_requests.at(-1).envelope);
    const row = rows.original_dispatch_intents.at(-1);
    const { fundingRevision, challengeDigest, paymentDigest } = JSON.parse(row.envelope);
    const other = captureOriginalServiceDispatchIntent(original, {
      fundingRevision, challengeDigest, paymentDigest, custodyPolicy: policy, ...change,
    });
    row.envelope = serializeOriginalServiceDispatchIntent(other);
    trace.length = 0;
    assert.throws(() => readFunding(config), corrupt);
    assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK']);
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
    assert.equal(trace.includes('live lookup'), false);
    assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', 'COMMIT', 'BEGIN', 'COMMIT']);
    assert.deepEqual(custodyScans(trace), [...oneScan, ...oneScan]);
    const key = { grantId: 'grant.0', requestId: 'item.000' };
    assert.equal(owner.getOriginalRequest(key).grantId, key.grantId);
    rows.original_dispatch_intents[0].envelope = rows.original_dispatch_intents[2].envelope;
    assert.throws(() => owner.getOriginalRequest(key), corrupt);
  } finally { owner.close(); }
});

const serviceKey = { grantId: 'grant.0', requestId: 'item.000' };
const boundaries = trace => trace.filter(sql => ['BEGIN', 'BEGIN IMMEDIATE', 'COMMIT', 'ROLLBACK'].includes(sql));
const custodyScans = trace => trace.filter(entry => typeof entry === 'string' && entry.startsWith('scan '));
const oneScan = [
  'scan original_service_requests', 'scan original_dispatch_intents',
  'scan original_custody_quarantines', 'scan original_response_observations',
];

test('V6 rechecks custody after advancing the epoch and closes on inconsistent readback', async () => {
  const { writer, controls, trace } = await fixture();
  const { rows } = populateHistory(config, 4, 2);
  controls.afterCommit = () => { rows.original_dispatch_intents[3].envelope += ' '; };
  assert.throws(() => writer(config), corrupt);
  assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', 'COMMIT', 'BEGIN', 'ROLLBACK']);
  assert.equal(trace.at(-1), 'close');
});

// Keep the funding, epoch, file metadata and all remaining row links valid.
// Each case changes just one table except for the loss of a complete request.
async function changingHistory(change) {
  const selected = { ...config, custodyPolicy: { ...policy, maxRequests: 100 } };
  const ports = await fixture(selected);
  const { rows } = populateHistory(selected, 100, 2);
  const { original_service_requests: originals, original_dispatch_intents: intents,
    original_response_observations: responses, original_custody_quarantines: quarantines } = rows;
  if (change === 'original' || change === 'intent') responses.shift();
  if (change === 'original') intents.shift();
  if (change === 'quarantine') {
    const owner = ports.writer(selected);
    try { owner.latchOriginalRequestCustodyQuarantine({ grantId: serviceKey.grantId }); }
    finally { owner.close(); }
  }
  ports.trace.length = 0;
  function replace() {
    if (change === 'complete request') {
      originals.shift();
      intents.shift();
      responses.shift();
    } else if (change === 'original') originals.shift();
    else if (change === 'intent') intents.shift();
    else if (change === 'response') responses.shift();
    else if (change === 'quarantine') quarantines.shift();
    else {
      assert.equal(change, 'result');
      const core = JSON.parse(responses[0].envelope);
      delete core.checksum;
      core.resultCode = 'result.changed';
      core.responseJson = JSON.stringify({ ok: true, resultCode: core.resultCode });
      responses[0].envelope = canonicalJson({ ...core, checksum: digest('original-response-observation', core) });
    }
  }
  return { ...ports, selected, replace };
}

for (const change of ['complete request', 'original', 'intent', 'response', 'result', 'quarantine']) {
  test('V6 ownership requires the same validated history across COMMIT: ' + change, async () => {
    const { selected, writer, readFunding, controls, trace, replace } = await changingHistory(change);
    controls.afterCommit = () => { controls.afterCommit = null; replace(); };
    assert.throws(() => writer(selected), corrupt);
    assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', 'COMMIT', 'BEGIN', 'ROLLBACK']);
    assert.deepEqual(custodyScans(trace), [...oneScan, ...oneScan]);
    assert.equal(trace.at(-1), 'close');
    // The replacement alone passes every within-snapshot check on a new handle.
    assert.equal(readFunding(selected).status, 'BOUND');
  });

  test('V6 stopped reader refuses a changed history before its first lookup: ' + change, async () => {
    const { selected, readOnly, trace, replace } = await changingHistory(change);
    const reader = readOnly(selected);
    try {
      trace.length = 0;
      replace();
      // First ask about the same request ID under the other, unchanged grant.
      assert.throws(() => reader.getOriginalRecoverySnapshotV6({ ...serviceKey, grantId: 'grant.1' }), corrupt);
      assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK']);
      assert.deepEqual(custodyScans(trace), oneScan);
      assert.throws(() => reader.getOriginalRecoverySnapshotV6(serviceKey),
        { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_QUARANTINED' });
    } finally { reader.close(); }
  });

  test('V6 active writer preserves opening history across grants before another lookup: ' + change, async () => {
    const { selected, writer, trace, replace } = await changingHistory(change);
    const store = writer(selected);
    try {
      trace.length = 0;
      replace();
      // The changed row belongs to grant.0. No prior lookup selected it.
      assert.throws(() => store.getOriginalSubmissionSnapshotV6({ ...serviceKey, grantId: 'grant.1' }), corrupt);
      assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK']);
      assert.deepEqual(custodyScans(trace), oneScan);
      assert.throws(() => store.load(), { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_QUARANTINED' });
    } finally { store.close(); }
  });
}

test('V6 opening requires exactly one committed epoch advance', async () => {
  for (const change of [-1, 1]) {
    const { writer, controls, trace } = await fixture();
    controls.afterCommit = () => { files.get(config.databasePath).meta.owner_epoch += change; };
    assert.throws(() => writer(config), corrupt);
    assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', 'COMMIT', 'BEGIN', 'ROLLBACK']);
    assert.equal(trace.at(-1), 'close');
  }
});

const otherCheckpoint = () => fundingPostPreparationInputFixture({
  resourceUrl, bodyBase64: 'YQ==',
}).checkpoint();

function declaredFunding() {
  const data = fundingPostPreparationInputFixture({ resourceUrl });
  const { serializedCheckpoint, expectedPins } = data.checkpoint();
  const paymentSignatureHeader = JSON.parse(serializedCheckpoint).originalBytes.paymentPayload;
  return { pair: { challenge: data.input.challenge, paymentSignatureHeader }, serializedCheckpoint, expectedPins };
}

test('V6 continuity follows only committed funding changes and keeps the same checkpoint on reopen', async () => {
  for (const ending of ['BOUND', 'PAYMENT_REJECTED', 'PAYMENT_CONFLICT', 'interrupted']) {
    const { writer, readOnly } = await fixture();
    const { rows } = populateHistory(config, 0);
    rows.payer_recovery_state.pop();
    rows.original_payment_checkpoint.pop();
    const funding = declaredFunding();
    let owner = writer(config);
    try {
      assert.equal(owner.load(), null);
      assert.equal(owner.recoverAfterRestart(), null);
      const prepared = owner.prepareWithOriginalPaymentCheckpoint(funding);
      assert.equal(prepared.status, 'PREPARED');
      assert.deepEqual(owner.load(), prepared);
      assert.equal(owner.fenceAttempt('PREPARED').status, 'ATTEMPT_FENCED');
      assert.equal(owner.load().revision, 2);
      if (ending === 'interrupted') {
        owner.close();
        owner = writer(config);
        assert.equal(owner.recoverAfterRestart().status, 'OUTCOME_UNKNOWN');
        assert.equal(owner.load().ambiguityLatched, true);
        assert.equal(owner.fenceAttempt('OUTCOME_UNKNOWN').revision, 4);
      }
      const terminal = owner.finishAttempt(ending === 'interrupted' ? 'BOUND' : ending);
      assert.equal(terminal.revision, ending === 'interrupted' ? 5 : 3);
      assert.equal(terminal.ambiguityLatched, ending === 'interrupted');
      assert.deepEqual(owner.load(), terminal);
      assert.deepEqual(owner.prepareWithOriginalPaymentCheckpoint(funding), terminal);
      assert.deepEqual(owner.recoverAfterRestart(), terminal);
      owner.close();
      owner = readOnly(config);
      assert.deepEqual(owner.load(), terminal);
      assert.deepEqual(owner.getOriginalPaymentCheckpoint(funding.expectedPins).digests, funding.expectedPins.digests);
      assert.deepEqual(rows.original_payment_checkpoint, [{ singleton: 1, envelope: funding.serializedCheckpoint }]);
    } finally { owner.close(); }
  }
});

test('V6 continuity keeps the prior funding state after a write rolls back', async () => {
  const { writer, trace } = await fixture();
  const { rows } = populateHistory(config, 0);
  rows.payer_recovery_state.pop();
  rows.original_payment_checkpoint.pop();
  let stop = null;
  const owner = writer({ ...config, testHooks: { beforeCommit(name) {
    if (name === stop) throw new Error('declared stop before commit');
  } } });
  try {
    const funding = declaredFunding();
    for (const [name, write] of [
      ['prepareWithOriginalPaymentCheckpoint', () => owner.prepareWithOriginalPaymentCheckpoint(funding)],
      ['fenceAttempt', () => owner.fenceAttempt('PREPARED')],
      ['finishAttempt', () => owner.finishAttempt('BOUND')],
    ]) {
      const previous = owner.load();
      stop = name;
      trace.length = 0;
      assert.throws(write, { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_TRANSACTION_FAILED' });
      assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', 'ROLLBACK']);
      assert.deepEqual(owner.load(), previous);
      stop = null;
      const committed = write();
      assert.deepEqual(owner.load(), committed);
    }
    assert.equal(owner.load().status, 'BOUND');
  } finally { owner.close(); }
});

test('V6 continuity refuses a reported update if the funding readback still has the previous state', async () => {
  const { writer, controls, trace } = await fixture();
  const { rows } = populateHistory(config, 0);
  rows.payer_recovery_state.pop();
  rows.original_payment_checkpoint.pop();
  const owner = writer(config);
  try {
    owner.prepareWithOriginalPaymentCheckpoint(declaredFunding());
    owner.fenceAttempt('PREPARED');
    controls.keepPriorFunding = true;
    trace.length = 0;
    assert.throws(() => owner.finishAttempt('BOUND'), corrupt);
    assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', 'ROLLBACK']);
    assert.equal(owner.inspectFundingOriginalLifecycle().quarantined, true);
    assert.equal(rows.payer_recovery_state[0].status, 'ATTEMPT_FENCED');
  } finally { owner.close(); }
});

test('V6 continuity refuses unexpected funding on an empty connection until a fresh open', async () => {
  for (const mode of ['writer', 'readOnly']) {
    const ports = await fixture();
    const owner = ports[mode](config);
    try {
      assert.equal(owner.load(), null);
      populateHistory(config, 1);
      ports.trace.length = 0;
      assert.throws(() => owner.getOriginalRecoverySnapshotV6(serviceKey), corrupt);
      assert.deepEqual(boundaries(ports.trace), ['BEGIN', 'ROLLBACK']);
    } finally { owner.close(); }
    // The in-memory comparison is local to the closed connection.
    const fresh = ports.readOnly(config);
    try {
      const { expectedPins } = declaredFunding();
      assert.deepEqual(fresh.getOriginalPaymentCheckpoint(expectedPins).binding, expectedPins.binding);
    } finally { fresh.close(); }
  }
});

test('V6 continuity rejects an epoch change before a writer reads or inserts', async () => {
  for (const write of [false, true]) {
    const { writer, trace } = await fixture();
    const { rows, expected } = populateHistory(config, 1);
    const { originalRequestJson } = expected.requests[0];
    for (const table of [rows.original_service_requests, rows.original_dispatch_intents,
      rows.original_response_observations]) table.pop();
    const owner = writer(config);
    try {
      const epoch = files.get(config.databasePath).meta.owner_epoch;
      files.get(config.databasePath).meta.owner_epoch = epoch + (write ? 1 : -1);
      trace.length = 0;
      const operation = write ? () => owner.retainNewOriginalRequestV6({
        ...serviceKey, originalRequestJson, originalBodyBase64: '', serviceResourceUrl: policy.serviceResourceUrl,
      }) : () => owner.getOriginalSubmissionSnapshotV6(serviceKey);
      assert.throws(operation, corrupt);
      assert.deepEqual(boundaries(trace), [write ? 'BEGIN IMMEDIATE' : 'BEGIN', 'ROLLBACK']);
      assert.deepEqual(rows.original_service_requests, []);
      files.get(config.databasePath).meta.owner_epoch = epoch;
      assert.throws(() => owner.load(), { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_QUARANTINED' });
    } finally { owner.close(); }
  }
});

test('V6 continuity keeps the same original checkpoint across the opening epoch commit', async () => {
  const { writer, trace, controls } = await fixture();
  const { rows } = populateHistory(config, 1);
  controls.afterCommit = () => {
    rows.original_payment_checkpoint[0].envelope = otherCheckpoint().serializedCheckpoint;
  };
  assert.throws(() => writer(config), corrupt);
  assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', 'COMMIT', 'BEGIN', 'ROLLBACK']);
  assert.equal(trace.at(-1), 'close');
});

test('V6 continuity checks the checkpoint even if the caller supplies matching replacement pins', async () => {
  for (const mode of ['writer', 'readOnly']) {
    const ports = await fixture();
    const { rows } = populateHistory(config, 1);
    const owner = ports[mode](config);
    try {
      const next = otherCheckpoint();
      const prior = JSON.parse(rows.original_payment_checkpoint[0].envelope);
      assert.equal(prior.binding.paymentHash, next.expectedPins.binding.paymentHash);
      assert.notEqual(prior.digests.requestBody, next.expectedPins.digests.requestBody);
      rows.original_payment_checkpoint[0].envelope = next.serializedCheckpoint;
      ports.trace.length = 0;
      assert.throws(() => owner.getOriginalPaymentCheckpoint(next.expectedPins), corrupt);
      assert.deepEqual(boundaries(ports.trace), ['BEGIN', 'ROLLBACK']);
      assert.equal(owner.inspectFundingOriginalLifecycle().quarantined, true);
    } finally { owner.close(); }
  }
});

test('V6 continuity rejects coherent funding changes between complete reads of different keys', async () => {
  for (const mode of ['writer', 'readOnly']) {
    for (const change of ['revision', 'ambiguity', 'absent']) {
      const ports = await fixture();
      populateHistory(config, 2);
      const owner = ports[mode](config);
      try {
        assert.equal(owner.getOriginalRecoverySnapshotV6(serviceKey).responseObservation.resultCode, 'result.0');
        if (change === 'absent') files.get(config.databasePath).rows = {};
        else populateHistory(config, 2, 1, change === 'revision' ? { revision: 5 } : { ambiguityLatched: true });
        ports.trace.length = 0;
        assert.throws(() => owner.getOriginalRecoverySnapshotV6({ ...serviceKey, requestId: 'item.001' }), corrupt);
        assert.deepEqual(boundaries(ports.trace), ['BEGIN', 'ROLLBACK']);
      } finally { owner.close(); }
    }
  }
});

test('V6 live reads validate 100 responses once per call on both kinds of owner', async () => {
  const selected = { ...config, custodyPolicy: { ...policy, maxRequests: 100 } };
  const { writer, readOnly, trace } = await fixture(selected);
  const { expected } = populateHistory(selected, 100, 2);
  for (const open of [writer, readOnly]) {
    const owner = open(selected);
    try {
      const other = { ...serviceKey, grantId: 'grant.1' };
      for (const check of [
        () => assert.equal(owner.load().status, 'BOUND'),
        () => assert.deepEqual(owner.listOriginalRequestKeys(),
          expected.requests.map(({ grantId, requestId }) => ({ grantId, requestId }))),
        () => assert.equal(owner.getOriginalRequest(serviceKey).originalRequestJson,
          expected.requests[0].originalRequestJson),
        () => assert.equal(owner.getOriginalDispatchIntent(other).grantId, other.grantId),
        () => assert.equal(owner.getOriginalResponseObservation(other).resultCode, 'result.50'),
        () => assert.equal(owner.getOriginalResponseObservation(serviceKey).resultCode, 'result.0'),
        () => assert.equal(owner.getOriginalRequestCustodyQuarantine({ grantId: serviceKey.grantId }), null),
      ]) {
        trace.length = 0;
        check();
        assert.deepEqual(boundaries(trace), ['BEGIN', 'COMMIT']);
        assert.deepEqual(custodyScans(trace), oneScan);
        assert.deepEqual(trace.filter(value => typeof value === 'string' && value.endsWith(' lookup')), []);
      }
    } finally { owner.close(); }
  }
});

test('V6 original reads refuse changed checkpoints, owner epochs and unrelated invalid responses', async () => {
  for (const mutate of [
    rows => { rows.original_payment_checkpoint[0].envelope += ' '; },
    () => { files.get(config.databasePath).meta.owner_epoch++; },
    rows => { rows.original_response_observations.at(-1).envelope += ' '; },
  ]) {
    const { readOnly, trace } = await fixture();
    const { rows } = populateHistory(config, 4, 2);
    const owner = readOnly(config);
    try {
      assert.equal(owner.getOriginalRequest(serviceKey).grantId, serviceKey.grantId);
      mutate(rows);
      trace.length = 0;
      assert.throws(() => owner.getOriginalRequest(serviceKey), corrupt);
      assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK']);
      assert.throws(() => owner.getOriginalResponseObservation(serviceKey),
        { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_QUARANTINED' });
    } finally { owner.close(); }
  }
});

test('V6 keeps absent, retained, fenced and observed states distinct across reads', async () => {
  const { writer } = await fixture();
  const { rows } = populateHistory(config, 4, 2);
  const original = rows.original_service_requests.shift();
  const intent = rows.original_dispatch_intents.shift();
  const response = rows.original_response_observations.shift();
  const owner = writer(config);
  try {
    assert.equal(owner.getOriginalRequest(serviceKey), null);
    assert.equal(owner.getOriginalDispatchIntent(serviceKey), null);
    assert.equal(owner.getOriginalResponseObservation(serviceKey), null);
    rows.original_service_requests.unshift(original);
    assert.equal(owner.getOriginalRequest(serviceKey).grantId, serviceKey.grantId);
    assert.equal(owner.getOriginalDispatchIntent(serviceKey), null);
    rows.original_dispatch_intents.unshift(intent);
    assert.equal(owner.getOriginalDispatchIntent(serviceKey).requestId, serviceKey.requestId);
    assert.equal(owner.getOriginalResponseObservation(serviceKey), null);
    rows.original_response_observations.unshift(response);
    const observed = owner.getOriginalResponseObservation(serviceKey);
    assert.equal(observed.resultCode, 'result.0');
    assert.ok(Object.isFrozen(observed));
  } finally { owner.close(); }
});

test('V6 reads a grant quarantine without requiring a matching request or reusing another grant', async () => {
  const { writer, readOnly, trace } = await fixture();
  const { rows } = populateHistory(config, 4, 2);
  const grant = { grantId: 'grant.2' };
  const owner = writer(config);
  let latched;
  try {
    latched = owner.latchOriginalRequestCustodyQuarantine(grant);
    assert.equal(latched.status, 'CUSTODY_OUTCOME_UNKNOWN');
  } finally { owner.close(); }
  const reader = readOnly(config);
  try {
    trace.length = 0;
    assert.equal(reader.getOriginalRequestCustodyQuarantine({ grantId: 'grant.1' }), null);
    assert.deepEqual(reader.getOriginalRequestCustodyQuarantine(grant), latched);
    assert.equal(trace.includes('grant lookup'), false);
    rows.original_custody_quarantines[0].envelope += ' ';
    assert.throws(() => reader.getOriginalResponseObservation(serviceKey), corrupt);
  } finally { reader.close(); }
});

test('V6 pending keys include only the selected grant and only fenced requests without a response', async () => {
  const selected = { ...config, custodyPolicy: { ...policy, maxRequests: 100 } };
  const { writer, readOnly, trace } = await fixture(selected);
  const { rows } = populateHistory(selected, 100, 2);
  rows.original_dispatch_intents.shift();
  rows.original_response_observations.splice(50, 1);
  rows.original_response_observations.splice(0, 3);
  const grant = { grantId: 'grant.0' };
  for (const open of [writer, readOnly]) {
    const owner = open(selected);
    try {
      trace.length = 0;
      const keys = owner.listUnobservedOriginalDispatchKeys(grant);
      assert.deepEqual(keys, [{ ...grant, requestId: 'item.001' }, { ...grant, requestId: 'item.002' }]);
      assert.ok(Object.isFrozen(keys) && keys.every(Object.isFrozen));
      assert.deepEqual(custodyScans(trace), oneScan);
      assert.deepEqual(boundaries(trace), ['BEGIN', 'COMMIT']);
      assert.deepEqual(owner.listUnobservedOriginalDispatchKeys({ grantId: 'grant.1' }),
        [{ grantId: 'grant.1', requestId: 'item.000' }]);
      assert.deepEqual(owner.listUnobservedOriginalDispatchKeys({ grantId: 'grant.2' }), []);
    } finally { owner.close(); }
  }
});

function clientOptions(selection, grantId = serviceKey.grantId) {
  const { databasePath, allowedRoot, resourceUrl, custodyPolicy } = selection;
  return {
    databasePath, allowedRoot, fundingResourceUrl: resourceUrl, custodyPolicy, selectedGrantId: grantId,
    deadlineMs: 1000, requestImpl() { assert.fail('recovery must not dispatch'); },
  };
}

test('V6 owned clients read one linked result between independent funding reads after 100 requests', async () => {
  const selected = { ...config, custodyPolicy: { ...policy, maxRequests: 100 } };
  const { clients, trace } = await fixture(selected);
  const { expected } = populateHistory(selected, 100, 2);
  for (const open of [clients.openServiceCreditCustodiedSqliteHttpClientV6,
    clients.openServiceCreditCustodiedSqliteHistoryV6]) {
    const client = open(clientOptions(selected));
    try {
      const before = client.snapshot().client.owner.counts;
      assert.throws(() => client.readOriginalRecoveryState({ ...serviceKey, grantId: 'grant.1' }),
        { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_FOREIGN_GRANT' });
      assert.deepEqual(client.snapshot().client.owner.counts, before);
      for (const [index, requestId] of [[0, 'item.000'], [49, 'item.049'], [0, 'item.000'], [null, 'missing']]) {
        trace.length = 0;
        const state = client.readOriginalRecoveryState({ ...serviceKey, requestId });
        if (index === null) assert.equal(state, null);
        else {
          assert.equal(state.original.originalRequestJson, expected.requests[index].originalRequestJson);
          assert.equal(state.responseObservation.resultCode, expected.requests[index].resultCode);
          assert.equal(state.authority, 'NONE');
          assert.deepEqual(Object.values(state.uncertainty), [false, false, false, false]);
          validateApiCreditRecordedResponseBinding(state.original, state.funding, state.dispatchIntent,
            state.responseObservation);
        }
        assert.deepEqual(boundaries(trace), ['BEGIN', 'COMMIT', 'BEGIN', 'COMMIT', 'BEGIN', 'COMMIT']);
        assert.deepEqual(custodyScans(trace), [...oneScan, ...oneScan, ...oneScan]);
      }
      const { counts } = client.snapshot().client.owner;
      assert.equal(counts.recoverySnapshotReads - before.recoverySnapshotReads, 4);
      assert.equal(counts.loadReads - before.loadReads, 8);
      assert.equal(counts.dispatchCalls, 0);
      assert.equal(counts.retainCalls + counts.intentWrites + counts.responseWrites + counts.quarantineWrites, 0);
    } finally { await client.close(); }
  }
});

const custodyUnknown = { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_CUSTODY_OUTCOME_UNKNOWN' };
const childUnknown = { code: 'SERVICE_CREDIT_CUSTODIED_SQLITE_HTTP_CLIENT_CHILD_OUTCOME_UNKNOWN' };

async function submissionFixture({ count = 1, grants = 1, funding, observed = false, beforeOpen } = {}) {
  const selection = { ...config, custodyPolicy: { ...policy, maxRequests: Math.max(policy.maxRequests, count) } };
  const { writer, controls, trace } = await fixture(selection);
  const { rows, expected } = populateHistory(selection, count, grants, funding);
  const { grantId, requestId, originalRequestJson, resultCode } = expected.requests.at(-1);
  const key = { grantId, requestId };
  const input = { ...key, originalRequestJson, originalBodyBase64: '', serviceResourceUrl: policy.serviceResourceUrl };
  function removeLast() {
    rows.original_service_requests.pop();
    rows.original_dispatch_intents.pop();
    return rows.original_response_observations.pop();
  }
  const response = observed ? null : removeLast();
  // A pending request at open is distinct from a previously committed
  // response disappearing on this live handle.
  beforeOpen?.(rows);
  const store = writer(selection);
  const owner = createServiceCreditCustodiedRequestOwnerV6({
    store, fundingResourceUrl: resourceUrl, custodyPolicy: selection.custodyPolicy, selectedGrantId: grantId,
  });
  trace.length = 0;
  const calls = [];
  const submit = (request = input) => owner.submitOriginal(request, async original => {
    calls.push(original.originalRequestJson);
    return JSON.stringify({ ok: true, resultCode });
  });
  async function close() {
    try {
      const { custody, submission } = owner.snapshot().uncertainty;
      if (custody || submission) {
        await assert.rejects(owner.close(), { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_CLOSE_FAILED' });
      } else await owner.close();
    } finally { store.close(); }
  }
  return { owner, controls, trace, rows, response, key, input, calls, submit, removeLast, close };
}

test('V6 dispatches the 100th original once and keeps its recorded result on repeat and conflict', async () => {
  const { owner, trace, rows, response, key, input, calls, submit, close } = await submissionFixture({ count: 100 });
  try {
    await submit();
    assert.deepEqual(custodyScans(trace), Array.from({ length: 14 }, () => oneScan).flat());
    assert.equal(owner.snapshot().counts.recoverySnapshotReads, 4);
    assert.deepEqual(rows.original_response_observations.at(-1), response);
    assert.equal(owner.readOriginalRecoveryState(key).responseObservation.resultCode, 'result.99');
    await assert.rejects(submit(), { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_RECOVERY_REQUIRED' });
    const changed = JSON.stringify({ ...JSON.parse(input.originalRequestJson), maxCostUnits: 2 });
    await assert.rejects(submit({ ...input, originalRequestJson: changed }),
      { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_CONFLICT' });
    assert.deepEqual(calls, [input.originalRequestJson]);
    assert.deepEqual(trace.filter(entry => typeof entry === 'string' && entry.startsWith('insert ')), [
      'insert original_service_requests', 'insert original_dispatch_intents', 'insert original_response_observations',
    ]);
    assert.equal(owner.snapshot().uncertainty.custody, false);
  } finally { await close(); }
});

test('V6 checks a pending request on the same grant before retention and inside the write', async () => {
  for (const stage of ['same key', 'different key', 'late intent', 'lost response']) {
    let intent;
    const { owner, trace, rows, controls, calls, submit, close } = await submissionFixture({
      count: 2, observed: stage === 'same key',
      beforeOpen(data) {
        if (stage !== 'lost response') data.original_response_observations.pop();
        if (stage === 'late intent') intent = data.original_dispatch_intents.pop();
      },
    });
    const afterAdmission = stage === 'late intent' || stage === 'lost response';
    if (afterAdmission) {
      let commits = 0;
      controls.afterCommit = () => {
        if (++commits !== 3) return;
        if (stage === 'late intent') rows.original_dispatch_intents.push(intent);
        else rows.original_response_observations.shift();
      };
    }
    try {
      await assert.rejects(submit(), custodyUnknown);
      assert.equal(owner.snapshot().counts.retainCalls, afterAdmission ? 1 : 0);
      assert.equal(owner.snapshot().counts.quarantineWrites, 1);
      assert.equal(trace.includes('insert original_service_requests'), false);
      assert.equal(boundaries(trace).includes('ROLLBACK'), afterAdmission);
      assert.equal(calls.length, 0);
    } finally { await close(); }
  }
});

test('V6 binds the admission decision to both funding reads before retaining a new original', async () => {
  for (const changeAfter of [1, 2]) {
    const { owner, trace, controls, calls, submit, close } = await submissionFixture();
    let commits = 0;
    controls.afterCommit = () => {
      if (++commits === changeAfter) populateHistory(config, 0, 1, { revision: 4 });
    };
    try {
      await assert.rejects(submit(), custodyUnknown);
      assert.equal(owner.snapshot().counts.retainCalls, 0);
      assert.equal(trace.includes('insert original_service_requests'), false);
      assert.equal(calls.length, 0);
    } finally { await close(); }
  }
});

test('V6 refuses a second intent when another response disappears before the fence transaction', async () => {
  const { owner, trace, rows, controls, calls, submit, close } = await submissionFixture({ count: 2 });
  controls.afterCommit = () => {
    if (trace.includes('insert original_service_requests')) {
      controls.afterCommit = null;
      rows.original_response_observations.shift();
    }
  };
  try {
    await assert.rejects(submit(), custodyUnknown);
    assert.equal(calls.length, 0);
    assert.equal(owner.snapshot().counts.quarantineWrites, 1);
    assert.equal(trace.includes('insert original_dispatch_intents'), false);
    assert.equal(rows.original_dispatch_intents.length, 1);
    assert.ok(boundaries(trace).includes('ROLLBACK'));
  } finally { await close(); }
});

test('V6 withholds dispatch if a different request of this grant becomes pending after fencing', async () => {
  const { owner, trace, rows, controls, calls, submit, close } = await submissionFixture({ count: 2 });
  controls.afterCommit = () => {
    if (trace.includes('insert original_dispatch_intents')) {
      controls.afterCommit = null;
      rows.original_response_observations.shift();
    }
  };
  try {
    await assert.rejects(submit(), custodyUnknown);
    await assert.rejects(submit(), custodyUnknown);
    assert.equal(calls.length, 0);
    assert.equal(rows.original_dispatch_intents.length, 2);
    assert.equal(owner.snapshot().counts.quarantineWrites, 1);
    assert.equal(owner.snapshot().counts.responseWrites, 0);
  } finally { await close(); }
});

test('V6 allows the same request ID under a different grant with a pending intent', async () => {
  const { owner, rows, calls, submit, close } = await submissionFixture({
    count: 2, grants: 2, beforeOpen(data) { data.original_response_observations.pop(); },
  });
  try {
    assert.deepEqual(owner.readOriginalRecoveryKeys().keys, []);
    await submit();
    assert.equal(calls.length, 1);
    assert.equal(owner.snapshot().counts.quarantineWrites, 0);
    assert.deepEqual(rows.original_dispatch_intents.map(row => row.request_id), ['item.000', 'item.000']);
    assert.deepEqual(rows.original_response_observations.map(row => row.grant_id), ['grant.1']);
  } finally { await close(); }
});

test('V6 refuses to adopt a matching original that appears between admission and retention', async () => {
  const { owner, trace, controls, calls, submit, close } = await submissionFixture();
  let commits = 0;
  controls.afterCommit = () => {
    if (++commits !== 3) return;
    const { rows } = populateHistory(config, 1);
    rows.original_dispatch_intents.pop();
    rows.original_response_observations.pop();
  };
  try {
    await assert.rejects(submit(), custodyUnknown);
    assert.equal(calls.length, 0);
    assert.equal(owner.snapshot().counts.intentWrites, 0);
    assert.ok(boundaries(trace).includes('ROLLBACK'));
    assert.equal(trace.includes('insert original_service_requests'), false);
  } finally { await close(); }
});

test('V6 applies global capacity even when a pending intent belongs to a different grant', async () => {
  const { owner, trace, key, input, calls, submit, close } = await submissionFixture({
    count: 4, grants: 2, observed: true, beforeOpen(data) { data.original_response_observations.shift(); },
  });
  const extra = { ...input, requestId: 'new', originalRequestJson: JSON.stringify({
    ...JSON.parse(input.originalRequestJson), requestId: 'new',
  }) };
  try {
    await assert.rejects(submit(extra), { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_CAPACITY' });
    assert.equal(calls.length, 0);
    assert.equal(owner.snapshot().counts.retainCalls, 0);
    assert.equal(owner.snapshot().uncertainty.custody, false);
    assert.equal(owner.readOriginalRecoveryState(key).responseObservation.resultCode, 'result.3');
    assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
  } finally { await close(); }
});

test('V6 submission reports only two additional flags from the selected transaction', async () => {
  const { readOnly, trace } = await fixture();
  const { rows } = populateHistory(config, 4, 2);
  rows.original_response_observations.shift();
  const missing = { ...serviceKey, requestId: 'new' };
  let reader = readOnly(config);
  try {
    const pending = reader.getOriginalRecoverySnapshotV6(serviceKey);
    trace.length = 0;
    const selected = reader.getOriginalSubmissionSnapshotV6(serviceKey);
    assert.ok(Object.isFrozen(selected));
    assert.deepEqual(selected, { ...pending, atCapacity: true, otherDispatchPending: false });
    assert.deepEqual(custodyScans(trace), oneScan);
    assert.deepEqual(boundaries(trace), ['BEGIN', 'COMMIT']);
    assert.equal(reader.getOriginalSubmissionSnapshotV6(missing).otherDispatchPending, true);
    rows.original_dispatch_intents.shift();
    assert.throws(() => reader.getOriginalSubmissionSnapshotV6(missing), corrupt);
  } finally { reader.close(); }
  // Only a fresh reader can start at the new, retained-only state.
  reader = readOnly(config);
  try {
    assert.equal(reader.getOriginalSubmissionSnapshotV6(missing).otherDispatchPending, false);
    rows.original_response_observations.at(-1).envelope += ' ';
    assert.throws(() => reader.getOriginalSubmissionSnapshotV6(missing), corrupt);
  } finally { reader.close(); }
});

test('V6 continuity withholds submission and callback completion on a changed checkpoint', async () => {
  for (const stage of ['before admission', 'before retention', 'during callback']) {
    const { owner, trace, rows, controls, calls, submit, close } = await submissionFixture();
    const duringCallback = stage === 'during callback';
    try {
      const pending = duringCallback ? submit() : null;
      const replace = () => { rows.original_payment_checkpoint[0].envelope = otherCheckpoint().serializedCheckpoint; };
      if (stage === 'before retention') {
        let commits = 0;
        controls.afterCommit = () => { if (++commits === 3) replace(); };
      } else replace();
      trace.length = 0;
      const failure = duringCallback
        ? { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_SUBMISSION_OUTCOME_UNKNOWN' } : custodyUnknown;
      await assert.rejects(pending ?? submit(), failure);
      await assert.rejects(submit(), failure);
      assert.equal(calls.length, duringCallback ? 1 : 0);
      assert.equal(owner.snapshot().counts.callbackCompletions, 0);
      assert.equal(rows.original_service_requests.length, duringCallback ? 1 : 0);
      assert.deepEqual(rows.original_response_observations, []);
      assert.deepEqual(rows.original_custody_quarantines, []);
      assert.deepEqual(boundaries(trace), stage === 'before retention'
        ? ['BEGIN', 'COMMIT', 'BEGIN', 'COMMIT', 'BEGIN', 'COMMIT', 'BEGIN IMMEDIATE', 'ROLLBACK']
        : ['BEGIN', 'ROLLBACK']);
    } finally { await close(); }
  }
});

for (const stage of ['during callback', 'after response commit']) {
  test('V6 withholds completion if another grant loses its request ' + stage, async () => {
    const { owner, rows, controls, calls, submit, trace, close } =
      await submissionFixture({ count: 2, grants: 2 });
    const unknown = { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_SUBMISSION_OUTCOME_UNKNOWN' };
    const committed = stage === 'after response commit';
    function loseEarlierRequest() {
      controls.afterCommit = null;
      rows.original_service_requests.shift();
      rows.original_dispatch_intents.shift();
      rows.original_response_observations.shift();
    }
    try {
      const pending = submit();
      assert.equal(calls.length, 1);
      if (committed) {
        controls.afterCommit = () => {
          if (rows.original_response_observations.length === 2) loseEarlierRequest();
        };
      } else loseEarlierRequest();
      await assert.rejects(pending, unknown);
      const { counts, uncertainty } = owner.snapshot();
      assert.equal(uncertainty.submission, true);
      assert.equal(counts.callbackCompletions, 0);
      assert.equal(counts.responseWrites, committed ? 1 : 0);
      assert.equal(counts.responseReadbackConfirmations, 0);
      assert.deepEqual(rows.original_dispatch_intents.map(row => row.grant_id), ['grant.1']);
      assert.deepEqual(rows.original_response_observations.map(row => row.grant_id), committed ? ['grant.1'] : []);
      assert.deepEqual(boundaries(trace).slice(-2), ['BEGIN', 'ROLLBACK']);
      trace.length = 0;
      await assert.rejects(submit(), unknown);
      assert.equal(calls.length, 1);
      assert.deepEqual(trace, []);
    } finally { await close(); }
  });
}

test('V6 direct submission refuses a BOUND payment with historical uncertainty before any write', async () => {
  const { owner, trace, calls, submit, close } = await submissionFixture({
    funding: { revision: 5, ambiguityLatched: true },
  });
  try {
    await assert.rejects(submit(), { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_FUNDING_AMBIGUITY' });
    assert.equal(owner.snapshot().uncertainty.declaredFundingAmbiguitySeen, true);
    assert.equal(owner.snapshot().uncertainty.custody, false);
    assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
    assert.equal(calls.length, 0);
  } finally { await close(); }
});

test('V6 direct submission cannot recreate an original previously seen through recovery', async () => {
  const { owner, key, removeLast, calls, submit, close } = await submissionFixture({ observed: true });
  try {
    assert.equal(owner.readOriginalRecoveryState(key).responseObservation.resultCode, 'result.0');
    removeLast();
    await assert.rejects(submit(), custodyUnknown);
    assert.equal(owner.snapshot().counts.retainCalls, 0);
    assert.equal(owner.snapshot().counts.quarantineWrites, 1);
    assert.equal(calls.length, 0);
  } finally { await close(); }
});

test('V6 refuses fresh submission when a complete original vanished before its first client lookup', async () => {
  const { owner, removeLast, calls, submit, trace, close } = await submissionFixture({ count: 100, observed: true });
  try {
    removeLast();
    const outcome = await submit().then(() => null, error => error.code);
    assert.equal(calls.length, 0);
    assert.equal(outcome, custodyUnknown.code);
    const { counts, uncertainty } = owner.snapshot();
    assert.equal(uncertainty.custody, true);
    assert.equal(counts.retainCalls + counts.intentWrites + counts.dispatchCalls + counts.responseWrites, 0);
    assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
    assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK']);
  } finally { await close(); }
});

test('V6 remembers an original seen only in the selected grant catalog before submission', async () => {
  const { owner, key, removeLast, calls, submit, close } =
    await submissionFixture({ count: 2, grants: 2, observed: true });
  try {
    assert.deepEqual(owner.readOriginalRecoveryKeys().keys, [key]);
    removeLast(); // The other grant still has the same request ID.
    await assert.rejects(submit(), custodyUnknown);
    assert.equal(owner.snapshot().counts.retainCalls, 0);
    assert.equal(owner.snapshot().counts.quarantineWrites, 1);
    assert.equal(calls.length, 0);
  } finally { await close(); }
});

test('V6 read-only history withholds a miss for a listed original without opening a writer', async () => {
  const { clients, trace } = await fixture();
  const { rows } = populateHistory(config, 2, 2);
  const reader = clients.openServiceCreditCustodiedSqliteHistoryV6(clientOptions(config));
  try {
    trace.length = 0;
    assert.deepEqual(reader.readOriginalRecoveryKeys().keys, [serviceKey]);
    rows.original_service_requests.shift();
    rows.original_dispatch_intents.shift();
    rows.original_response_observations.shift();
    assert.throws(() => reader.readOriginalRecoveryState(serviceKey), custodyUnknown);
    assert.equal(reader.snapshot().client.owner.uncertainty.custody, true);
    assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
    assert.deepEqual(rows.original_custody_quarantines, []);
  } finally { await assert.rejects(reader.close(), childUnknown); }
});

test('V6 remembers a retained original seen on duplicate or conflicting submission', async () => {
  for (const conflict of [false, true]) {
    const { owner, key, input, removeLast, calls, submit, close } = await submissionFixture({ observed: true });
    try {
      const changed = JSON.stringify({ ...JSON.parse(input.originalRequestJson), maxCostUnits: 2 });
      await assert.rejects(submit(conflict ? { ...input, originalRequestJson: changed } : input),
        { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_' + (conflict ? 'CONFLICT' : 'RECOVERY_REQUIRED') });
      assert.equal(owner.snapshot().uncertainty.custody, false);
      removeLast();
      assert.throws(() => owner.readOriginalRecoveryState(key), custodyUnknown);
      await assert.rejects(submit(), custodyUnknown);
      assert.equal(owner.snapshot().counts.retainCalls, 0);
      assert.equal(owner.snapshot().counts.quarantineWrites, 1);
      assert.equal(calls.length, 0);
    } finally { await close(); }
  }
});

test('V6 detects a missing original in a later catalog even when another key replaces it', async () => {
  const tables = ['original_service_requests', 'original_dispatch_intents', 'original_response_observations'];
  for (const beforeQuarantineRead of [true, false]) {
    let first;
    const { owner, rows, key, close, controls, trace } = await submissionFixture({
      count: 2, observed: true, beforeOpen(data) { first = tables.map(name => data[name].shift()); },
    });
    try {
      assert.deepEqual(owner.readOriginalRecoveryKeys().keys, [key]);
      function replace() {
        controls.afterCommit = null;
        for (const [i, table] of tables.entries()) rows[table][0] = first[i];
      }
      if (beforeQuarantineRead) replace();
      else controls.afterCommit = replace;
      assert.throws(() => owner.readOriginalRecoveryKeys(), custodyUnknown);
      // An unconfirmed quarantine read prevents even an attempted latch.
      const { counts, custodyQuarantine, uncertainty } = owner.snapshot();
      assert.equal(counts.quarantineWrites, beforeQuarantineRead ? 0 : 1);
      assert.equal(counts.quarantineReadbackConfirmations, 0);
      assert.equal(uncertainty.custody, true);
      assert.equal(custodyQuarantine.status, 'PERSISTENCE_UNKNOWN');
      assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
    } finally { await close(); }
  }
});

test('V6 upgrades a catalog entry to an original at capacity and keeps it across later listings', async () => {
  const { owner, rows, key, trace, close } = await submissionFixture({
    count: 100, observed: true,
    beforeOpen(data) {
      data.original_dispatch_intents.pop();
      data.original_response_observations.pop();
    },
  });
  try {
    const keys = owner.readOriginalRecoveryKeys().keys;
    assert.equal(keys.length, 100);
    const original = owner.readOriginal(key);
    assert.equal(owner.readOriginalRecoveryState(key).original.checksum, original.checksum);
    assert.deepEqual(owner.readOriginalRecoveryKeys().keys, keys);
    assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
    const { fundingResourceUrl, paymentHash, network, serviceResourceUrl } = original;
    const changed = captureOriginalServiceRequestCustody({
      originalRequestJson: JSON.stringify({ ...JSON.parse(original.originalRequestJson), maxCostUnits: 2 }),
      originalBodyBase64: '', serviceResourceUrl,
    }, { fundingResourceUrl, paymentHash, network });
    rows.original_service_requests.at(-1).envelope = serializeOriginalServiceRequestCustody(changed);
    assert.throws(() => owner.readOriginal(key), custodyUnknown);
    assert.equal(owner.snapshot().counts.quarantineWrites, 1);
  } finally { await close(); }
});

test('V6 detects lost intent and response observations after a refused duplicate', async () => {
  for (const lost of ['intent', 'response']) {
    const { owner, rows, key, calls, submit, close } = await submissionFixture({ observed: true });
    try {
      await assert.rejects(submit(), { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_RECOVERY_REQUIRED' });
      rows.original_response_observations.pop();
      if (lost === 'intent') rows.original_dispatch_intents.pop();
      assert.throws(() => owner.readOriginalRecoveryState(key), custodyUnknown);
      assert.equal(owner.snapshot().counts.quarantineWrites, 1);
      assert.equal(calls.length, 0);
    } finally { await close(); }
  }
});

test('V6 refuses a newly free slot before retention when the selected grant filled the catalog', async () => {
  const { owner, trace, input, removeLast, calls, submit, close } = await submissionFixture({ count: 4, observed: true });
  const next = { ...input, requestId: 'new', originalRequestJson: JSON.stringify({
    ...JSON.parse(input.originalRequestJson), requestId: 'new',
  }) };
  try {
    assert.equal(owner.readOriginalRecoveryKeys().keys.length, 4);
    await assert.rejects(submit(next), { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_CAPACITY' });
    assert.equal(owner.snapshot().uncertainty.custody, false);
    removeLast();
    await assert.rejects(submit(next), custodyUnknown);
    assert.equal(owner.snapshot().counts.retainCalls, 0);
    assert.equal(trace.includes('insert original_service_requests'), false);
    assert.equal(owner.snapshot().counts.quarantineWrites, 1);
    assert.equal(calls.length, 0);
  } finally { await close(); }
});

test('V6 verifies the fenced original and absence of a response together just before dispatch', async () => {
  for (const change of ['lost intent', 'observed response', 'new revision']) {
    const { owner, rows, response, trace, controls, calls, submit, close } = await submissionFixture();
    let commits = 0;
    controls.afterCommit = () => {
      // Change valid DATA after the fence commit and one independent read.
      if (!trace.includes('insert original_dispatch_intents') || ++commits !== 2) return;
      if (change === 'lost intent') rows.original_dispatch_intents.pop();
      if (change === 'observed response') rows.original_response_observations.push(response);
      if (change === 'new revision') {
        populateHistory(config, 1, 1, { revision: 4 }).rows.original_response_observations.pop();
      }
    };
    try {
      await assert.rejects(submit(), custodyUnknown, change);
      assert.ok(commits >= 2);
      assert.equal(calls.length, 0, change);
      const { counts, uncertainty } = owner.snapshot();
      assert.equal(uncertainty.custody, true);
      assert.equal(uncertainty.submission, false);
      assert.equal(counts.dispatchCalls + counts.responseWrites, 0);
      assert.equal(counts.quarantineWrites, 1);
    } finally { await close(); }
  }
});

test('V6 does not claim a response already recorded while the callback was pending', async () => {
  const { owner, rows, response, calls, submit, close } = await submissionFixture();
  try {
    const pending = submit();
    assert.equal(calls.length, 1);
    rows.original_response_observations.push(response);
    await assert.rejects(pending, { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_SUBMISSION_OUTCOME_UNKNOWN' });
    assert.deepEqual(rows.original_response_observations, [response]);
    const { counts, uncertainty } = owner.snapshot();
    assert.equal(uncertainty.submission, true);
    assert.equal(counts.responseWrites + counts.callbackCompletions, 0);
    assert.equal(counts.quarantineWrites, 1);
  } finally { await close(); }
});

test('V6 withholds callback completion when the response disappears during readback', async () => {
  const { owner, rows, trace, controls, calls, submit, close } = await submissionFixture();
  let commits = 0;
  controls.afterCommit = () => {
    if (trace.includes('insert original_response_observations') && ++commits === 2) {
      rows.original_response_observations.pop();
    }
  };
  try {
    const unknown = { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_SUBMISSION_OUTCOME_UNKNOWN' };
    await assert.rejects(submit(), unknown);
    await assert.rejects(submit(), unknown);
    assert.ok(commits >= 2);
    assert.equal(calls.length, 1);
    const { counts, uncertainty } = owner.snapshot();
    assert.equal(uncertainty.submission, true);
    assert.equal(counts.responseWrites, 1);
    assert.equal(counts.responseReadbackConfirmations + counts.callbackCompletions, 0);
    assert.equal(counts.quarantineWrites, 1);
  } finally { await close(); }
});

test('V5 still confirms an original and response using the separate store reads', async () => {
  const { legacy } = await fixture();
  const selected = { ...config, databasePath: root + '/v5.sqlite' };
  const store = legacy[3](selected);
  const { rows, expected } = populateHistory(selected, 1);
  delete rows.original_payment_checkpoint;
  rows.original_service_requests.pop();
  rows.original_dispatch_intents.pop();
  const response = rows.original_response_observations.pop();
  const { originalRequestJson, resultCode } = expected.requests[0];
  const owner = createServiceCreditCustodiedRequestOwnerV5({
    store, fundingResourceUrl: resourceUrl, custodyPolicy: policy, selectedGrantId: serviceKey.grantId,
  });
  try {
    await owner.submitOriginal({ ...serviceKey, originalRequestJson, originalBodyBase64: '',
      serviceResourceUrl: policy.serviceResourceUrl }, async () => JSON.stringify({ ok: true, resultCode }));
    assert.deepEqual(rows.original_response_observations, [response]);
    const { counts } = owner.snapshot();
    assert.equal(Object.hasOwn(counts, 'recoverySnapshotReads'), false);
    assert.equal(counts.intentReads, 2);
    assert.equal(counts.responseReads, 1);
    assert.equal(counts.callbackCompletions, 1);
  } finally {
    try { await owner.close(); } finally { store.close(); }
  }
});

test('the recorded-result application replays the first of 100 V6 requests without a second submission', async () => {
  const selected = { ...config, custodyPolicy: { ...policy, maxRequests: 100 } };
  const { clients, writer, readHistory, trace } = await fixture(selected);
  const { rows, expected } = populateHistory(selected, 100);
  const before = structuredClone(rows);
  // Keep only the declared funding and checkpoint. All 100 originals,
  // intents and observations below must come from the submission path.
  rows.original_service_requests.length = 0;
  rows.original_dispatch_intents.length = 0;
  rows.original_response_observations.length = 0;
  const store = writer(selected);
  const owner = createServiceCreditCustodiedRequestOwnerV6({
    store, fundingResourceUrl: resourceUrl, custodyPolicy: selected.custodyPolicy, selectedGrantId: serviceKey.grantId,
  });
  const dispatched = [];
  try {
    trace.length = 0;
    for (const { grantId, requestId, originalRequestJson, resultCode } of expected.requests) {
      await owner.submitOriginal({ grantId, requestId, originalRequestJson, originalBodyBase64: '',
        serviceResourceUrl: policy.serviceResourceUrl }, async original => {
        dispatched.push(original.originalRequestJson);
        return JSON.stringify({ ok: true, resultCode });
      });
    }
    assert.deepEqual(dispatched, expected.requests.map(request => request.originalRequestJson));
    assert.equal(owner.snapshot().counts.responseReadbackConfirmations, 100);
    assert.equal(owner.snapshot().counts.quarantineWrites, 0);
    assert.equal(boundaries(trace).filter(sql => sql === 'BEGIN IMMEDIATE').length, 300);
    assert.deepEqual(rows, before);
  } finally {
    try { await owner.close(); } finally { store.close(); }
  }
  assert.deepEqual(readHistory(selected), { ...expected, ownerEpoch: expected.ownerEpoch + 1 });
  const reader = clients.openServiceCreditCustodiedSqliteHistoryV6(clientOptions(selected));
  // Only the service phase is declared. No wallet, signature or transport runs.
  const hash = JSON.parse(rows.original_payment_checkpoint[0].envelope).binding.paymentHash;
  const freeze = Object.freeze;
  const view = freeze({
    lifecycle: 'OPEN', held: false, publicOperationActive: false, closeRequested: false, phase: 'SERVICE',
    fundingBound: true, walletClose: 'CLOSED',
    wallet: freeze({ held: false, lifecycle: 'CLOSED', signingOutcome: 'RETURNED_DATA',
      wallet: freeze({ signedOriginal: freeze({ hash }) }) }),
  });
  let calls = 0;
  const unexpected = freeze(() => { calls++; assert.fail('unexpected submission'); });
  const application = freeze({
    prepareOriginalFunding: unexpected, commitOriginalFunding: unexpected, submitOriginalFunding: unexpected,
    handoffToService: unexpected, submitOriginal: unexpected, inspect: freeze(() => view), close: reader.close,
  });
  const root = createApiCreditRecordedServiceResultApplication({
    application, readState: reader.readOriginalRecoveryState, fundingResourceUrl: resourceUrl,
    serviceResourceUrl: policy.serviceResourceUrl, network: 'zenon:testnet',
  });
  const request = expected.requests[0];
  function input(maxCostUnits) {
    const proof = { grantId: request.grantId, maxCostUnits, proofVersion: 1, publicKey: 'DECLARED_PUBLIC_BYTES',
      requestId: request.requestId, signature: 'DECLARED_INVALID_SIGNATURE_BYTES' };
    return {
      ...serviceKey, originalBodyBase64: '', serviceResourceUrl: policy.serviceResourceUrl,
      originalRequestJson: JSON.stringify({ ...JSON.parse(request.originalRequestJson), maxCostUnits }),
      authorizationHeader: 'ServiceCredit ' + Buffer.from(JSON.stringify(proof)).toString('base64url'),
    };
  }
  try {
    trace.length = 0;
    await assert.rejects(root.submitOriginal(input(2)), { code: 'ORIGINAL_CONFLICT' });
    const result = await root.submitOriginal(input(1));
    assert.equal(result.replayed, true);
    assert.equal(result.newDispatchRequested, false);
    assert.equal(result.responseJson, JSON.stringify({ ok: true, resultCode: request.resultCode }));
    assert.equal(root.inspect().recordedServiceResults.submissionCallbacksEntered, 0);
    assert.equal(calls, 0);
    assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
    assert.deepEqual(rows, before);
    assert.equal(root.inspect().recordedServiceResults.held, false);
  } finally {
    const stop = root.close();
    const child = reader.close();
    // node:test may attach async tracking symbols to the child's promise.
    // Keep the strict wrapper contract and verify the child's own close.
    const tracking = Object.getOwnPropertySymbols(Promise.resolve());
    assert.deepEqual(Reflect.ownKeys(child), tracking);
    if (tracking.length) await assert.rejects(stop, { code: 'CLOSE_UNKNOWN' });
    else await stop;
    await child;
    assert.equal(root.inspect().recordedServiceResults.held, tracking.length > 0);
    assert.equal(reader.snapshot().resource.storeCloseAttempts, 1);
    assert.equal(reader.snapshot().resource.storeCloseOutcome, 'RETURNED');
  }
});

test('V6 readOriginal returns only the original after checking the same linked history on hits and misses', async () => {
  const { owner, key, input, trace, close } = await submissionFixture({ count: 100, observed: true });
  try {
    const before = owner.snapshot().counts;
    assert.throws(() => owner.readOriginal(key, undefined), { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_INVALID_INPUT' });
    assert.throws(() => owner.readOriginal({ ...key, grantId: 'other' }),
      { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_FOREIGN_GRANT' });
    assert.deepEqual(owner.snapshot().counts, before);
    const original = owner.readOriginal(key);
    assert.equal(original.originalRequestJson, input.originalRequestJson);
    assert.equal(Object.isFrozen(original), true);
    assert.deepEqual(custodyScans(trace), [...oneScan, ...oneScan, ...oneScan]);
    trace.length = 0;
    assert.equal(owner.readOriginal({ ...key, requestId: 'absent' }), null);
    assert.deepEqual(custodyScans(trace), [...oneScan, ...oneScan, ...oneScan]);
    const { counts } = owner.snapshot();
    assert.equal(counts.recoverySnapshotReads - before.recoverySnapshotReads, 2);
    assert.equal(counts.loadReads - before.loadReads, 4);
    assert.equal(counts.recordReads, before.recordReads);
    assert.equal(counts.quarantineReads, before.quarantineReads);
    assert.equal(counts.dispatchCalls + counts.quarantineWrites, 0);
    assert.deepEqual(owner.readOriginalRecoveryState(key).original, original);
  } finally { await close(); }
});

test('V6 readOriginal and full recovery retain the same evidence of prior intent and response', async () => {
  for (const [first, second] of [['readOriginal', 'readOriginalRecoveryState'],
    ['readOriginalRecoveryState', 'readOriginal'], ['readOriginal', 'readOriginal']]) {
    for (const loseIntent of [false, true]) {
      const { owner, key, rows, calls, close } = await submissionFixture({
        observed: true,
        beforeOpen(data) { if (loseIntent) data.original_response_observations.pop(); },
      });
      try {
        assert.ok(owner[first](key));
        if (loseIntent) rows.original_dispatch_intents.pop();
        else rows.original_response_observations.pop();
        assert.throws(() => owner[second](key), custodyUnknown);
        assert.equal(owner.snapshot().counts.quarantineWrites, 1);
        assert.equal(calls.length, 0);
      } finally { await close(); }
    }
  }
});

async function checkFundingReads(method) {
  for (const key of [serviceKey, { ...serviceKey, requestId: 'absent' }]) {
    for (const changeAfter of [1, 2]) {
      const { clients, controls, trace } = await fixture();
      populateHistory(config, 4, 2);
      const reader = clients.openServiceCreditCustodiedSqliteHistoryV6(clientOptions(config));
      let commits = 0;
      controls.afterCommit = () => {
        if (++commits === changeAfter) populateHistory(config, 4, 2, { revision: 4 });
      };
      trace.length = 0;
      try {
        assert.throws(() => reader[method](key), custodyUnknown);
        // The first scan that sees the changed funding now rolls back
        // inside the store, before the owner can consume that snapshot.
        assert.equal(commits, changeAfter);
        assert.deepEqual(boundaries(trace), [
          ...Array.from({ length: changeAfter }, () => ['BEGIN', 'COMMIT']).flat(), 'BEGIN', 'ROLLBACK',
        ]);
        assert.equal(reader.snapshot().client.owner.uncertainty.custody, true);
        assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
      } finally { await assert.rejects(reader.close(), childUnknown); }
    }
  }
}

test('V6 binds the middle snapshot to both funding reads even when the requested key is absent',
  () => checkFundingReads('readOriginalRecoveryState'));

test('V6 readOriginal withholds both a hit and a miss when funding changes between reads',
  () => checkFundingReads('readOriginal'));

test('V6 cannot report a missing or stale first result if custody changes between client reads', async () => {
  for (const method of ['readOriginal', 'readOriginalRecoveryState']) {
    for (const changeAfter of [1, 2]) {
      const { selected, clients, controls, trace, replace } = await changingHistory('complete request');
      const reader = clients.openServiceCreditCustodiedSqliteHistoryV6(clientOptions(selected));
      let commits = 0;
      controls.afterCommit = () => { if (++commits === changeAfter) replace(); };
      trace.length = 0;
      try {
        assert.throws(() => reader[method](serviceKey), custodyUnknown);
        assert.equal(commits, changeAfter);
        assert.deepEqual(boundaries(trace), [
          ...Array.from({ length: changeAfter }, () => ['BEGIN', 'COMMIT']).flat(), 'BEGIN', 'ROLLBACK',
        ]);
        const { counts, uncertainty, custodyQuarantine } = reader.snapshot().client.owner;
        assert.equal(uncertainty.custody, true);
        assert.equal(counts.dispatchCalls, 0);
        // The counter tracks calls. The read-only store refuses the latch
        // before any write transaction and cannot confirm persistence.
        assert.equal(counts.quarantineWrites, 1);
        assert.equal(counts.quarantineReadbackConfirmations, 0);
        assert.equal(custodyQuarantine.status, 'PERSISTENCE_UNKNOWN');
        assert.deepEqual(files.get(selected.databasePath).rows.original_custody_quarantines, []);
      } finally { await assert.rejects(reader.close(), childUnknown); }
    }
  }
});

test('V6 withholds a previously observed response that disappears on the next read', async () => {
  const { clients } = await fixture();
  const { rows } = populateHistory(config, 4, 2);
  const reader = clients.openServiceCreditCustodiedSqliteHistoryV6(clientOptions(config));
  try {
    assert.equal(reader.readOriginalRecoveryState(serviceKey).responseObservation.resultCode, 'result.0');
    rows.original_response_observations.shift();
    assert.throws(() => reader.readOriginalRecoveryState(serviceKey), custodyUnknown);
    assert.equal(reader.snapshot().client.owner.counts.dispatchCalls, 0);
  } finally { await assert.rejects(reader.close(), childUnknown); }
});

test('V6 grant quarantine cannot return an ordinary miss for a new request', async () => {
  const { clients, writer } = await fixture();
  populateHistory(config, 4, 2);
  const owner = writer(config);
  try { owner.latchOriginalRequestCustodyQuarantine({ grantId: serviceKey.grantId }); }
  finally { owner.close(); }
  const reader = clients.openServiceCreditCustodiedSqliteHistoryV6(clientOptions(config));
  try {
    assert.throws(() => reader.readOriginal({ ...serviceKey, requestId: 'absent' }), custodyUnknown);
    assert.equal(reader.readOriginalRecoveryState(serviceKey).uncertainty.custody, true);
    assert.throws(() => reader.readOriginalRecoveryState({ ...serviceKey, requestId: 'absent' }), custodyUnknown);
    assert.equal(reader.snapshot().client.owner.counts.dispatchCalls, 0);
  } finally { await assert.rejects(reader.close(), childUnknown); }
});

test('V6 retains historical funding uncertainty on a miss without creating a custody quarantine', async () => {
  const { clients, trace } = await fixture();
  populateHistory(config, 4, 2, { revision: 5, ambiguityLatched: true });
  const reader = clients.openServiceCreditCustodiedSqliteHttpClientV6(clientOptions(config));
  try {
    trace.length = 0;
    assert.throws(() => reader.readOriginal({ ...serviceKey, requestId: 'absent' }),
      { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_FUNDING_AMBIGUITY' });
    const state = reader.readOriginalRecoveryState(serviceKey);
    assert.equal(state.funding.status, 'BOUND');
    assert.equal(state.uncertainty.declaredFundingAmbiguitySeen, true);
    assert.throws(() => reader.readOriginalRecoveryState({ ...serviceKey, requestId: 'absent' }),
      { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_FUNDING_AMBIGUITY' });
    const owner = reader.snapshot().client.owner;
    assert.equal(owner.uncertainty.custody, false);
    assert.equal(owner.counts.quarantineWrites + owner.counts.dispatchCalls, 0);
    assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
  } finally { await reader.close(); }
});

test('V6 linked reads omit raw payment and checkpoint data and still validate foreign records', async () => {
  const { readOnly } = await fixture();
  const { rows } = populateHistory(config, 4, 2);
  const owner = readOnly(config);
  try {
    const value = owner.getOriginalRecoverySnapshotV6(serviceKey);
    assert.ok(Object.isFrozen(value) && Object.isFrozen(value.funding));
    assert.deepEqual(Object.keys(value).sort(),
      ['dispatchIntent', 'funding', 'grantId', 'original', 'quarantine', 'requestId', 'responseObservation']);
    assert.deepEqual(Object.keys(value.funding).sort(),
      ['ambiguityLatched', 'fundingResourceUrl', 'network', 'paymentHash', 'revision', 'status']);
    assert.equal(value.quarantine, null);
    assert.equal(value.responseObservation.resultCode, 'result.0');
    rows.original_response_observations.at(-1).envelope += ' ';
    assert.throws(() => owner.getOriginalRecoverySnapshotV6(serviceKey), corrupt);
  } finally { owner.close(); }
});

test('V6 repeated custody writes validate once and keep the original outcomes', async () => {
  const { writer, trace } = await fixture();
  const { expected } = populateHistory(config, 4, 2);
  const { originalRequestJson } = expected.requests[0];
  const owner = writer(config);
  try {
    for (const [outcome, check] of [
      ['COMMIT', () => assert.equal(owner.retainOriginalRequest({
        ...serviceKey, originalRequestJson, originalBodyBase64: '', serviceResourceUrl: policy.serviceResourceUrl,
      }).originalRequestJson, originalRequestJson)],
      ['ROLLBACK', () => assert.throws(() => owner.fenceOriginalDispatchIntent(serviceKey),
        { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_DISPATCH_INTENT_EXISTS' })],
      ['COMMIT', () => assert.equal(owner.recordOriginalResponseObservation({
        ...serviceKey, responseJson: JSON.stringify({ ok: true, resultCode: 'result.0' }),
      }).resultCode, 'result.0')],
    ]) {
      trace.length = 0;
      check();
      assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', outcome]);
      assert.deepEqual(custodyScans(trace), oneScan);
    }
  } finally { owner.close(); }
});

for (const kind of ['original', 'intent', 'response', 'quarantine']) {
  test('V6 tracks only the committed custody write before the next operation: ' + kind, async () => {
    const { writer, trace } = await fixture();
    const { rows, expected } = populateHistory(config, 2);
    const { grantId, requestId, originalRequestJson, resultCode } = expected.requests.at(-1);
    const key = { grantId, requestId };
    const writes = {
      original: ['original_service_requests', store => store.retainNewOriginalRequestV6({
        ...key, originalRequestJson, originalBodyBase64: '', serviceResourceUrl: policy.serviceResourceUrl,
      })],
      intent: ['original_dispatch_intents', store => store.fenceOriginalDispatchIntent(key)],
      response: ['original_response_observations', store => store.recordOriginalResponseObservation({
        ...key, responseJson: JSON.stringify({ ok: true, resultCode }),
      })],
      quarantine: ['original_custody_quarantines', store => store.latchOriginalRequestCustodyQuarantine({ grantId })],
    };
    if (kind !== 'quarantine') rows.original_response_observations.pop();
    if (kind === 'original' || kind === 'intent') rows.original_dispatch_intents.pop();
    if (kind === 'original') rows.original_service_requests.pop();
    const [table, write] = writes[kind];
    const previous = structuredClone(rows);
    let stop = true;
    const store = writer({ ...config, testHooks: {
      beforeCommit() { if (stop) throw new Error('declared rollback'); },
    } });
    try {
      trace.length = 0;
      assert.throws(() => write(store), { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_TRANSACTION_FAILED' });
      assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', 'ROLLBACK']);
      assert.deepEqual(rows, previous);
      assert.equal(store.load().status, 'BOUND');
      stop = false;
      trace.length = 0;
      const receipt = write(store);
      assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', 'COMMIT']);
      assert.deepEqual(custodyScans(trace), oneScan);
      assert.equal(JSON.parse(rows[table].pop().envelope).checksum, receipt.checksum);
      assert.deepEqual(rows, previous);
      // Removing just the new row restores an otherwise valid snapshot.
      // The next transaction must refuse it before trying a second write.
      trace.length = 0;
      assert.throws(() => write(store), corrupt);
      assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', 'ROLLBACK']);
      assert.deepEqual(custodyScans(trace), oneScan);
      assert.deepEqual(rows, previous);
      assert.equal(store.inspectFundingOriginalLifecycle().quarantined, true);
    } finally { store.close(); }
  });
}

test('V6 remembers additional completed requests observed by a successful read', async () => {
  const { writer, trace } = await fixture();
  const { rows } = populateHistory(config, 2);
  const tables = [rows.original_service_requests, rows.original_dispatch_intents, rows.original_response_observations];
  const first = tables.map(table => table.shift());
  const store = writer(config);
  try {
    for (const [i, table] of tables.entries()) table.unshift(first[i]);
    assert.equal(store.load().status, 'BOUND');
    for (const table of tables) table.shift();
    trace.length = 0;
    assert.throws(() => store.getOriginalRequest(serviceKey), corrupt);
    assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK']);
  } finally { store.close(); }
});

test('V6 reads back each new row and enforces the new count on the next write', async () => {
  const { writer, readOnly, readHistory, trace } = await fixture();
  const { rows, expected } = populateHistory(config, 4, 2);
  const { grantId, requestId, originalRequestJson, resultCode } = expected.requests.at(-1);
  const key = { grantId, requestId };
  const input = { ...key, originalRequestJson, originalBodyBase64: '', serviceResourceUrl: policy.serviceResourceUrl };
  const finalRows = structuredClone(rows);
  rows.original_service_requests.pop();
  rows.original_dispatch_intents.pop();
  rows.original_response_observations.pop();
  const hooks = [];
  const owner = writer({ ...config, testHooks: { beforeCommit: name => hooks.push(name) } });
  try {
    trace.length = 0;
    assert.equal(owner.retainOriginalRequest(input).originalRequestJson, originalRequestJson);
    assert.equal(owner.fenceOriginalDispatchIntent(key).requestId, requestId);
    assert.equal(owner.recordOriginalResponseObservation({
      ...key, responseJson: JSON.stringify({ ok: true, resultCode }),
    }).resultCode, resultCode);
    assert.deepEqual(custodyScans(trace), [...oneScan, ...oneScan, ...oneScan]);
    assert.deepEqual(rows, finalRows);
    for (const table of ['original_service_requests', 'original_dispatch_intents', 'original_response_observations']) {
      const inserted = trace.indexOf('insert ' + table);
      assert.ok(inserted >= 0);
      assert.equal(trace[inserted + 1], 'snapshot lookup');
    }
    const extra = { ...input, requestId: 'extra', originalRequestJson: JSON.stringify({
      ...JSON.parse(originalRequestJson), requestId: 'extra',
    }) };
    assert.throws(() => owner.retainOriginalRequest(extra), { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CUSTODY_CAPACITY' });
    assert.equal(owner.getOriginalResponseObservation(key).resultCode, resultCode);
    assert.deepEqual(hooks, ['retainOriginalRequest', 'fenceOriginalDispatchIntent', 'recordOriginalResponseObservation']);
  } finally { owner.close(); }
  assert.deepEqual(readHistory(config), { ...expected, ownerEpoch: expected.ownerEpoch + 1 });

  // Bridge the actual V6 encoder and reader to the product output check.
  // File and database operations still go through the declared memory ports.
  const reader = readOnly(config);
  try {
    const original = reader.getOriginalRequest(key);
    const intent = reader.getOriginalDispatchIntent(key);
    const response = reader.getOriginalResponseObservation(key);
    const state = reader.load();
    const funding = Object.freeze({ revision: state.revision, fundingResourceUrl: state.resourceUrl,
      network: state.requirement.network, paymentHash: state.paymentPayload.payload.transaction.hash });
    assert.equal(validateApiCreditRecordedResponseBinding(original, funding, intent, response), undefined);
    const reordered = Object.freeze(Object.fromEntries(Object.entries(response).reverse()));
    assert.equal(validateApiCreditRecordedResponseBinding(original, funding, intent, reordered), undefined);
    const differentPayment = Object.freeze({ ...funding, paymentHash: 'f'.repeat(64) });
    assert.throws(() => validateApiCreditRecordedResponseBinding(original, differentPayment, intent, response));
    const changed = Object.freeze({ ...response, resultCode: 'changed', responseJson: '{"ok":true,"resultCode":"changed"}' });
    assert.throws(() => validateApiCreditRecordedResponseBinding(original, funding, intent, changed));
  } finally { reader.close(); }
});

test('V6 writer keeps independent checkpoint pins mandatory and recovers from a caller mismatch', async () => {
  const { writer, trace } = await fixture();
  populateHistory(config, 4, 2);
  const { expectedPins } = fundingPostPreparationInputFixture({ resourceUrl }).checkpoint();
  const mismatch = fundingPostPreparationInputFixture({ resourceUrl, bodyBase64: 'YQ==' }).checkpoint().expectedPins;
  const owner = writer(config);
  try {
    trace.length = 0;
    assert.throws(() => owner.getOriginalPaymentCheckpoint(mismatch),
      { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_ORIGINAL_PAYMENT_CHECKPOINT_MISMATCH' });
    assert.deepEqual(owner.getOriginalPaymentCheckpoint(expectedPins).binding, expectedPins.binding);
    assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK', 'BEGIN', 'COMMIT']);
    assert.equal(trace.includes('singleton lookup'), false);
    assert.equal(trace.includes('funding lookup'), false);
  } finally { owner.close(); }
});

test('V6 writer withholds results on read transaction failure and refuses further operations', async () => {
  for (const [failAt, expected] of [
    [['BEGIN'], ['BEGIN']],
    [['COMMIT'], ['BEGIN', 'COMMIT', 'ROLLBACK']],
    [['PRAGMA integrity_check', 'ROLLBACK'], ['BEGIN', 'ROLLBACK']],
  ]) {
    const { writer, controls, trace } = await fixture();
    populateHistory(config, 4, 2);
    const owner = writer(config);
    try {
      trace.length = 0;
      controls.failAt = failAt;
      assert.throws(() => owner.load(), { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_TRANSACTION_FAILED' });
      controls.failAt = [];
      assert.throws(() => owner.fenceOriginalDispatchIntent(serviceKey),
        { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_QUARANTINED' });
      assert.deepEqual(boundaries(trace), expected);
    } finally { owner.close(); }
  }
});

test('V6 keys require the full ordered snapshot including other grants and the original owner epoch', async () => {
  for (const mutate of [
    rows => { rows.original_service_requests.reverse(); },
    rows => { rows.original_response_observations[3].envelope += ' '; },
    () => { files.get(config.databasePath).meta.owner_epoch++; },
  ]) {
    const { readOnly, trace } = await fixture();
    const { rows } = populateHistory(config, 4, 2);
    const owner = readOnly(config);
    try {
      const keys = owner.listOriginalRequestKeys();
      assert.ok(Object.isFrozen(keys) && keys.every(Object.isFrozen));
      trace.length = 0;
      mutate(rows);
      assert.throws(() => owner.listOriginalRequestKeys(), corrupt);
      assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK']);
    } finally { owner.close(); }
  }
});

test('V2 through V5 keep their existing read boundaries and reject duplicate dispatches where enabled', async () => {
  const { legacy, trace, clients } = await fixture();
  const openers = [clients.openServiceCreditCustodiedSqliteHttpClient,
    clients.openServiceCreditCustodiedSqliteHttpClientV3, clients.openServiceCreditCustodiedSqliteHttpClientV4,
    clients.openServiceCreditCustodiedSqliteHttpClientV5];
  for (const [index, create] of legacy.entries()) {
    const selected = { ...config, databasePath: root + '/v' + (index + 2) + '.sqlite' };
    const owner = create(selected);
    try {
      const { rows, expected } = populateHistory(selected, 4, 2);
      delete rows.original_payment_checkpoint;
      if (index < 3) delete rows.original_response_observations;
      if (index === 0) delete rows.original_dispatch_intents;
      trace.length = 0;
      const { originalRequestJson } = expected.requests[0];
      assert.throws(() => owner.getOriginalRecoverySnapshotV6(serviceKey),
        { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_ORIGINAL_PAYMENT_CHECKPOINT_NOT_ENABLED' });
      assert.throws(() => owner.getOriginalSubmissionSnapshotV6(serviceKey),
        { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_ORIGINAL_PAYMENT_CHECKPOINT_NOT_ENABLED' });
      assert.throws(() => owner.retainNewOriginalRequestV6(serviceKey),
        { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_ORIGINAL_PAYMENT_CHECKPOINT_NOT_ENABLED' });
      assert.equal(owner.getOriginalRequest(serviceKey).originalRequestJson, originalRequestJson);
      if (index > 0) {
        assert.deepEqual(owner.listOriginalRequestKeys()[0], serviceKey);
        assert.equal(owner.getOriginalDispatchIntent(serviceKey).requestId, serviceKey.requestId);
      }
      assert.deepEqual(boundaries(trace), []);
      assert.equal(owner.retainOriginalRequest({
        ...serviceKey, originalRequestJson, originalBodyBase64: '', serviceResourceUrl: policy.serviceResourceUrl,
      }).originalRequestJson, originalRequestJson);
      assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', 'COMMIT']);
      if (index > 0) assert.throws(() => owner.fenceOriginalDispatchIntent(serviceKey),
        { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_DISPATCH_INTENT_EXISTS' });
    } finally { owner.close(); }
    const client = openers[index](clientOptions(selected));
    try {
      assert.equal(trace.includes('legacy pending join'), index === 3);
      trace.length = 0;
      const state = client.readOriginalRecoveryState(serviceKey);
      assert.equal(state.original.grantId, serviceKey.grantId);
      assert.equal(Object.hasOwn(state, 'dispatchIntent'), index > 0);
      assert.equal(Object.hasOwn(state, 'responseObservation'), index === 3);
      assert.equal(Object.hasOwn(client.snapshot().client.owner.counts, 'recoverySnapshotReads'), false);
      assert.deepEqual(boundaries(trace), []);
    } finally { await client.close(); }
  }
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
