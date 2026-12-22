import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { canonicalJson, paymentIntentDigest } from '../src/canonical.js';
import { expiredFundingHistoryFixture } from '../qualification/expired-funding-history.behavior.mjs';
import { checkIntakeReopens } from '../qualification/sqlite-reopen.fixture.mjs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const intakeUrl = new URL('../src/service-credit-zenon-funding-intake-sqlite-store.js', import.meta.url).href;
const historyUrl = intakeUrl + '?declared-observer';
const filePortUrl = 'data:text/javascript,' + encodeURIComponent(`
  export const file = { inode: 2n, mtime: 1n, sidecars: [] };
  export const constants = { O_DIRECTORY: 1, O_NOFOLLOW: 2, O_CREAT: 4, O_EXCL: 8, O_RDWR: 16, O_RDONLY: 0, O_NONBLOCK: 32 };
  export const realpathSync = path => path;
  export const readdirSync = () => ['intake.sqlite', ...file.sidecars];
  export function lstatSync(path) {
    const directory = path === '/declared';
    if (file.managed && !directory && (path !== file.managed || !file.created)) {
      throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    }
    return {
      dev: 1n, ino: directory ? 1n : file.inode, uid: BigInt(process.getuid()),
      mode: directory ? 0o700n : 0o600n, nlink: 1n,
      size: file.managed && !directory ? 0n : 4096n, mtimeNs: file.mtime, ctimeNs: 1n,
      isDirectory: () => directory, isFile: () => !directory, isSymbolicLink: () => false,
    };
  }
  export function openSync(path, flags) {
    if (!file.create) throw new Error('unexpected file operation');
    if (file.managed && path !== '/declared' && (path !== file.managed || flags !== 50)) throw new Error('unexpected open');
    return path;
  }
  export function fchmodSync() { if (file.managed) throw new Error('unexpected permission change'); }
  export function fstatSync(path) { return lstatSync(path); }
  export function fsyncSync(path) {
    if (path === '/declared' && file.failDirectorySync) throw new Error('declared directory sync failure');
  }
  export function closeSync() {}
`);
const databasePortUrl = 'data:text/javascript,' + encodeURIComponent(`
  // Keep this module identity separate from the ledger's in-memory database.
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
    if (specifier === 'node:sqlite') {
      return { url: databasePortUrl, shortCircuit: true };
    }
    if (specifier === 'node:fs' && [intakeUrl, historyUrl].includes(context.parentURL)) {
      return { url: filePortUrl, shortCircuit: true };
    }
    if (context.parentURL === historyUrl && specifier === './service-credit-zenon-funding-observer-sqlite-store.js') {
      // The observer and its key import are outside this memory-only intake test.
      const source = 'export const deriveZenonFundingObserverSqliteRecordKey = state => state.declaredRecordKey;';
      return { url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
let intake, historyIntake;
try {
  intake = await import(intakeUrl);
  historyIntake = await import(historyUrl);
} finally {
  hooks.deregister();
}
const { file } = await import(filePortUrl);
const { databasePort } = await import(databasePortUrl);
const configuration = { databasePath: '/declared/intake.sqlite', allowedRoot: '/declared', ledgerDomain: 'synthetic.intake' };
const selection = { offerId: 'offer.synthetic', offerVersion: 1, holderId: 'holder.synthetic', capabilityCommitment: 'sha256:' + 'a'.repeat(64) };

function fixture(readRow, isTransaction = false, adapter = intake) {
  const trace = [];
  const key = intake.deriveZenonFundingIntakeSelectionKey({ ledgerDomain: configuration.ledgerDomain, selection });
  const database = {
    isOpen: true,
    isTransaction,
    exec(sql) {
      trace.push(sql);
      throw new Error('declared peer writer reservation');
    },
    prepare(sql) {
      trace.push('select');
      if (sql.includes('LIMIT 2')) {
        assert.match(sql, /SELECT challenge\.\*, outcome\.record_json AS official_record_json/u);
        assert.match(sql, /LEFT JOIN intake_official_outcomes AS outcome ON outcome\.selection_key = challenge\.selection_key\s+WHERE challenge\.status = 'BOUND'\s+LIMIT 2/u);
        return { all() { return readRow(); } };
      }
      assert.match(sql, /SELECT challenge\.\*, outcome\.selection_key AS official_selection_key, outcome\.record_json AS official_record_json/u);
      assert.match(sql, /FROM intake_challenges AS challenge\s+LEFT JOIN intake_official_outcomes AS outcome ON outcome\.selection_key = challenge\.selection_key\s+WHERE challenge\.selection_key = \?/u);
      return { get(selectedKey) { assert.equal(selectedKey, key); return readRow(); } };
    },
  };
  const hooks = { beforeCommit() { trace.push('beforeCommit'); }, afterCommit() { trace.push('afterCommit'); } };
  const store = new adapter.ZenonFundingIntakeSqliteStore(configuration, database, { dev: 1n, ino: file.inode }, hooks, true);
  return { store, custody: store.officialOutcomeCustody(selection), trace };
}

test('official history reads one joined snapshot without entering the writer transaction', () => {
  const { custody, trace } = fixture(() => ({ official_selection_key: null, official_record_json: null }));
  assert.equal(custody.read(), null);
  assert.deepEqual(trace, ['select']);
});

test('a missing challenge is distinct from an existing challenge with no official outcome', () => {
  const { custody, trace } = fixture(() => undefined);
  assert.throws(custody.read, { code: 'ZENON_FUNDING_INTAKE_STORE_MISSING' });
  assert.deepEqual(trace, ['select']);
});

test('an existing official outcome still requires original challenge validation', () => {
  const { custody, trace } = fixture(() => ({ official_selection_key: 'selected', official_record_json: '{}' }));
  assert.throws(custody.read, { code: 'ZENON_FUNDING_INTAKE_STORE_CORRUPT' });
  assert.deepEqual(trace, ['select']);
});

test('replacement of the selected file during the read withholds the snapshot', () => {
  const { custody, trace } = fixture(() => {
    file.inode = 3n;
    return { official_selection_key: null, official_record_json: null };
  });
  try {
    assert.throws(custody.read, { code: 'ZENON_FUNDING_INTAKE_STORE_QUARANTINED' });
  } finally {
    file.inode = 2n;
  }
  assert.throws(custody.read, { code: 'ZENON_FUNDING_INTAKE_STORE_QUARANTINED' });
  assert.deepEqual(trace, ['select']);
});

test('recorded recovery checks the single-original BOUND snapshot in one read', () => {
  for (const [rows, code] of [
    [[], 'ZENON_FUNDING_INTAKE_STORE_MISSING'],
    [[{}, {}], 'ZENON_FUNDING_INTAKE_STORE_CONFLICT'],
    [[{ official_record_json: null }], 'ZENON_FUNDING_INTAKE_STORE_CORRUPT'],
  ]) {
    const { store, trace } = fixture(() => rows);
    assert.throws(() => store.readBoundOfficialSnapshot(), { code });
    assert.deepEqual(trace, ['select']);
  }
});

test('history uses an unbranded profile while authority parsing still requires the public key check', async () => {
  const history = await expiredFundingHistoryFixture();
  const { authorityRecord, authorityRecordDigest } = history.f.x.row.issue;
  await history.owner.close();
  const source = new URL('../src/service-credit-zenon-funding-provider-attestation.js?history-test', import.meta.url).href;
  const port = 'data:text/javascript,' + encodeURIComponent(`
    export { createHash } from 'node:crypto';
    export let calls = 0;
    export function createPublicKey() { calls++; throw Error('declared refusal'); }
    export function verify() { throw Error('unexpected verification'); }
  `);
  const guard = registerHooks({
    resolve(name, context, next) {
      if (context.parentURL === source && name === 'node:crypto') return { url: port, shortCircuit: true };
      return next(name, context);
    },
  });
  try {
    const api = await import(source);
    const observer = await import(port);
    const rejected = { code: 'ZENON_FUNDING_PROVIDER_ATTESTATION_INVALID_AUTHORITY' };
    const profile = api.projectStoredZenonFundingAuthorityProfile(authorityRecord, authorityRecordDigest);
    assert.equal(profile.recordDigest, authorityRecordDigest);
    assert.ok(Object.isFrozen(profile));
    assert.equal(Object.hasOwn(profile, 'publicKey'), false);
    assert.throws(() => api.parseZenonFundingProviderAttestationRequest({ authorityRecord: profile, request: {} }), rejected);
    const malformed = canonicalJson({ ...JSON.parse(authorityRecord), publicKey: 'invalid' });
    const repinned = 'sha256:' + createHash('sha256')
      .update('zenon-x402:funding-provider-attestation-authority-v1\0').update(malformed).digest('hex');
    assert.throws(() => api.projectStoredZenonFundingAuthorityProfile(malformed, repinned), rejected);
    assert.equal(observer.calls, 0);
    assert.throws(() => api.parseZenonFundingProviderAttestationAuthorityRecord(authorityRecord), rejected);
    assert.equal(observer.calls, 1);
  } finally { guard.deregister(); }
});

function boundRow({ issue, binding }) {
  const digest = (domain, data) => 'sha256:' + createHash('sha256').update(domain + '\0').update(canonicalJson(data)).digest('hex');
  const { ledgerDomain } = configuration;
  const { selection } = issue;
  const selectionKey = intake.deriveZenonFundingIntakeSelectionKey({ ledgerDomain, selection });
  const paymentRequired = JSON.parse(Buffer.from(issue.frame.paymentRequiredHeader, 'base64'));
  const { paymentPayload } = binding.publication;
  const { x402Version, resource, accepted, payload: { transaction, intentDigest } } = paymentPayload;
  const { fundingCommitment, activationIntent } = issue.challenge;
  const paymentIntent = paymentIntentDigest(paymentRequired, accepted);
  const payloadDigest = digest('zenon-x402:funding-intake-payment-payload-v1',
    { x402Version, resource, accepted, transaction, intentDigest });
  const observerTarget = { transactionId: 'zenontx:' + binding.transactionHash, payer: selection.holderId,
    grantFundingCommitment: fundingCommitment, paymentIntentDigest: 'sha256:' + paymentIntent };
  const core = {
    schemaVersion: 2,
    issue: { ...issue, version: 1, ledgerDomain, selectionKey, issuedAt: 1, observerRoot: '/declared',
      offer: { offerId: selection.offerId, offerVersion: selection.offerVersion }, observerCatchUp: {},
      observerRootIdentity: { dev: '1', ino: '1', mode: '448', uid: '1' },
      challenge: { paymentRequired, fundingCommitment, activationIntent: { ...activationIntent, ...selection } } },
    binding: { ...binding, authorizationKey: '1'.repeat(64), payloadDigest, payer: selection.holderId, observerTarget,
      observerInitialState: { target: observerTarget, declaredRecordKey: binding.observerRecordKey },
      publication: { version: 1, paymentPayload, acceptedRequirement: accepted, paymentRequired } },
  };
  return { selection_key: selectionKey, funding_commitment: fundingCommitment, intent_digest: paymentIntent,
    status: 'BOUND', transaction_hash: binding.transactionHash, authorization_key: core.binding.authorizationKey,
    payload_digest: payloadDigest, observer_record_key: binding.observerRecordKey, observer_file_name: binding.observerFileName,
    envelope: canonicalJson({ ...core, checksum: digest('zenon-x402:funding-intake-envelope-v2', core) }) };
}

test('joined intake checks the settlement against the original issue before returning a late receipt', async () => {
  for (const options of [{}, { otherTransaction: true }, { otherAuthority: true }]) {
    const history = await expiredFundingHistoryFixture(options);
    const row = boundRow(history.f.x.row);
    const outcome = history.f.s.raw;
    await history.owner.close();
    const { store, trace } = fixture(() => [{ ...row, official_record_json: outcome }], false, historyIntake);
    if (options.otherTransaction || options.otherAuthority) {
      assert.throws(() => store.readBoundOfficialSnapshot(), { code: 'ZENON_FUNDING_INTAKE_STORE_CORRUPT' });
    } else {
      assert.equal(store.readBoundOfficialSnapshot().outcome, outcome);
    }
    assert.deepEqual(trace, ['select']);
  }
});

test('late settlement mismatch rolls back before replacing the original custody record', async () => {
  for (const options of [{}, { otherTransaction: true }, { otherAuthority: true }]) {
    const history = await expiredFundingHistoryFixture(options);
    const row = boundRow(history.f.x.row);
    const proposed = history.f.s.raw;
    await history.owner.close();
    const trace = [];
    let current = history.oldRecord;
    const database = {
      isOpen: true,
      exec(sql) { trace.push(sql); },
      prepare(sql) {
        if (sql.startsWith('SELECT * FROM intake_challenges')) return { get: () => row };
        if (sql.startsWith('SELECT record_json FROM intake_official_outcomes')) return { get: () => ({ record_json: current }) };
        assert.match(sql, /^UPDATE intake_official_outcomes /);
        return { run(next, key, previous) {
          trace.push('update');
          assert.equal(key, row.selection_key);
          assert.equal(previous, current);
          current = next;
          return { changes: 1 };
        } };
      },
    };
    const store = new historyIntake.ZenonFundingIntakeSqliteStore(configuration, database, { dev: 1n, ino: file.inode }, null, true);
    const custody = store.officialOutcomeCustody(history.f.x.row.issue.selection);
    if (options.otherTransaction || options.otherAuthority) {
      assert.throws(() => custody.compareAndSwap(history.oldRecord, proposed), { code: 'ZENON_FUNDING_INTAKE_STORE_CORRUPT' });
      assert.deepEqual(trace, ['BEGIN IMMEDIATE', 'ROLLBACK']);
      assert.equal(current, history.oldRecord);
    } else {
      assert.equal(custody.compareAndSwap(history.oldRecord, proposed), proposed);
      assert.deepEqual(trace, ['BEGIN IMMEDIATE', 'update', 'COMMIT']);
      assert.equal(current, proposed);
    }
  }
});

test('official history never reads through the same connection while a write is active', () => {
  const { store, custody, trace } = fixture(() => assert.fail('unexpected read'), true);
  const expected = { code: 'ZENON_FUNDING_INTAKE_STORE_REJECTED' };
  assert.throws(custody.read, expected);
  assert.throws(() => store.readBoundOfficialSnapshot(), expected);
  assert.deepEqual(trace, []);
});

const stoppedConfiguration = { ...configuration, maxChallenges: 1 };
const officialTables = [
  {
    type: 'table', name: 'intake_challenges',
    sql: 'CREATE TABLE intake_challenges(selection_key TEXT PRIMARY KEY, funding_commitment TEXT NOT NULL UNIQUE, intent_digest TEXT NOT NULL UNIQUE, status TEXT NOT NULL CHECK(status IN (\'ISSUED\',\'BOUND\')), transaction_hash TEXT UNIQUE, authorization_key TEXT UNIQUE, payload_digest TEXT, observer_record_key TEXT UNIQUE, observer_file_name TEXT UNIQUE, envelope TEXT NOT NULL, CHECK((status = \'ISSUED\' AND transaction_hash IS NULL AND authorization_key IS NULL AND payload_digest IS NULL AND observer_record_key IS NULL AND observer_file_name IS NULL) OR (status = \'BOUND\' AND transaction_hash IS NOT NULL AND authorization_key IS NOT NULL AND payload_digest IS NOT NULL AND observer_record_key IS NOT NULL AND observer_file_name IS NOT NULL))) STRICT',
  },
  {
    type: 'table', name: 'intake_meta',
    sql: 'CREATE TABLE intake_meta(singleton INTEGER PRIMARY KEY CHECK(singleton = 1), ledger_domain TEXT NOT NULL) STRICT',
  },
  {
    type: 'table', name: 'intake_official_outcomes',
    sql: 'CREATE TABLE intake_official_outcomes(selection_key TEXT PRIMARY KEY REFERENCES intake_challenges(selection_key), record_json TEXT NOT NULL CHECK(length(record_json) <= 65536)) STRICT',
  },
];

function withStoppedDatabase(options, run) {
  const trace = [];
  const settings = {
    journal_mode: 'delete', busy_timeout: 5000, foreign_keys: 1, trusted_schema: 0,
    recursive_triggers: 0, query_only: options.queryOnly ?? 1, synchronous: 2, fullfsync: 1,
    page_size: 4096, page_count: options.pageCount ?? 1, user_version: 1,
    application_id: options.officialEmpty ? 0x5a464952 : 0, integrity_check: options.integrity ?? 'ok',
  };
  databasePort.open = (path, openOptions) => {
    trace.push(['open', path, openOptions.readOnly]);
    options.open?.();
    let opened = true;
    let transaction = false;
    return {
      get isTransaction() { return transaction; },
      exec(sql) {
        trace.push(sql);
        if (sql === 'ROLLBACK' && options.rollbackFails) throw Error('declared rollback failure');
        if (sql === 'BEGIN') transaction = true;
        else if (sql === 'COMMIT' || sql === 'ROLLBACK') transaction = false;
      },
      prepare(sql) {
        trace.push(sql);
        if (options.officialEmpty) {
          if (sql.startsWith('INSERT INTO intake_meta')) return { run: () => ({ changes: 1 }) };
          if (sql === 'SELECT ledger_domain FROM intake_meta WHERE singleton = 1') {
            return { get: () => ({ ledger_domain: stoppedConfiguration.ledgerDomain }) };
          }
          if (sql === "SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name") {
            return { all: () => officialTables };
          }
          if (sql === 'SELECT * FROM intake_challenges ORDER BY selection_key'
              || sql === 'SELECT selection_key,record_json FROM intake_official_outcomes ORDER BY selection_key'
              || /WHERE challenge\.status = 'BOUND'\s+LIMIT 2/u.test(sql)) {
            return { all: () => [] };
          }
        }
        const rawSetting = sql.slice('PRAGMA '.length);
        const [setting, value] = rawSetting.split(' = ');
        if (setting === 'max_page_count' && value !== undefined) {
          return { get: () => ({ max_page_count: Number(value) }) };
        }
        assert.ok(Object.hasOwn(settings, setting), sql);
        return { get: () => ({ [setting === 'busy_timeout' ? 'timeout' : setting]: settings[setting] }) };
      },
      close() {
        trace.push('close');
        const receipt = options.close?.();
        if (!options.remainsOpen) opened = false;
        return receipt;
      },
      observeOpen() { trace.push('isOpen'); return options.observeOpen ? options.observeOpen() : opened; },
    };
  };
  try {
    run(trace);
  } finally {
    delete databasePort.open;
    file.inode = 2n;
    file.mtime = 1n;
    file.sidecars = [];
    delete file.create;
    delete file.managed;
    delete file.created;
    delete file.failDirectorySync;
  }
}

function freshIntake(options = stoppedConfiguration) {
  file.create = true;
  file.managed = options.databasePath;
  return path => {
    assert.equal(path, file.managed);
    assert.equal(file.created, undefined);
    file.created = true;
    return '1:2:1';
  };
}

const createManaged = intake.createZenonFundingIntakeOfficialCustodySqliteStoreWithAllocator;
test('only a fresh allocation can initialize the official custody tables', () => {
  withStoppedDatabase({ officialEmpty: true }, trace => {
    const allocate = freshIntake();
    const store = createManaged(stoppedConfiguration, path => {
      assert.deepEqual(trace, []);
      const receipt = allocate(path);
      assert.throws(() => intake.openZenonFundingIntakeOfficialCustodySqliteStore(stoppedConfiguration),
        { code: 'ZENON_FUNDING_INTAKE_STORE_QUARANTINED' });
      return receipt;
    });
    store.close();
    assert.deepEqual(trace[0], ['open', stoppedConfiguration.databasePath, false]);
    assert.ok(trace.includes(officialTables[2].sql));
    assert.deepEqual(trace.slice(-2), ['close', 'isOpen']);
    assert.throws(() => createManaged(stoppedConfiguration, allocate), { code: 'ZENON_FUNDING_INTAKE_STORE_UNSAFE_FILE' });
    assert.equal(trace.filter(Array.isArray).length, 1);
  });
});

test('managed intake rejects any reserved sibling before and after the owner runs', () => {
  for (const timing of ['before', 'after']) withStoppedDatabase({}, trace => {
    const allocate = freshIntake();
    if (timing === 'before') file.sidecars.push('intake.sqlite-other');
    assert.throws(() => createManaged(stoppedConfiguration, path => {
      file.sidecars.push('intake.sqlite-other');
      return allocate(path);
    }), { code: 'ZENON_FUNDING_INTAKE_STORE_UNEXPECTED_SIDECAR' });
    assert.equal(file.created === true, timing === 'after');
    assert.deepEqual(trace, []);
  });
});

test('managed intake refuses hooks, stale owner receipts and generation changes before its first statement', () => {
  withStoppedDatabase({}, trace => {
    const allocate = freshIntake();
    assert.throws(() => createManaged({ ...stoppedConfiguration, testHooks: {} }, allocate),
      { code: 'ZENON_FUNDING_INTAKE_STORE_INVALID_CONFIGURATION' });
    assert.equal(file.created, undefined);
    assert.throws(() => createManaged(stoppedConfiguration, path => { allocate(path); return '1:3:1'; }),
      { code: 'ZENON_FUNDING_INTAKE_STORE_UNSAFE_FILE' });
    assert.deepEqual(trace, []);
  });
  withStoppedDatabase({ open() { file.mtime++; } }, trace => {
    assert.throws(() => createManaged(stoppedConfiguration, freshIntake()), { code: 'ZENON_FUNDING_INTAKE_STORE_UNSAFE_FILE' });
    assert.deepEqual(trace, [['open', stoppedConfiguration.databasePath, false], 'close', 'isOpen']);
  });
});

// Exercise the real owner, both store factories and execution setup. Supply
// captured configuration directly and stop at the provider factory boundary.
async function providerOnMemoryPorts() {
  const app = new URL('../src/x402-issued-funding-grant-owned-native-application.js', import.meta.url).href;
  const owner = new URL('./issued-provider-store-owner.js', app).href;
  const binding = new URL('./service-credit-zenon-funding-intake.js', app).href;
  const excluded = new Map([
    ['./issued-provider-funding-resource-admission.js', ['admitRetainedIssuedProviderFundingResource']],
    ['./service-credit-zenon-funding-provider-attestation.js', ['parseZenonFundingProviderAttestationAuthorityRecord']],
    ['./x402-issued-funding-grant-native-recovery-application.js', ['restoreIssuedFundingGrantNativeApplication']],
    ['./x402-issued-funding-grant-native-journal-recovery.js',
      ['restoreIssuedFundingGrantNativeJournalRecovery', 'restoreIssuedFundingGrantNativeWitnessedJournalRecovery']],
    ['./official-funding-post-original-journal-observation.js', ['isOriginalJournalReplyBudget']],
  ]);
  const substitute = source => ({ url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true });
  const hook = registerHooks({
    resolve(name, context, next) {
      if (context.parentURL === binding) {
        // Load the real managed intake constructor. No binding takes place
        // during startup, so payment, evidence and authority cannot run.
        if (name === 'node:fs') return { url: filePortUrl, shortCircuit: true };
        if (name === './zenon-payment.js') return substitute('export function preflightZenonPayment(){throw Error()}');
        if (name === './service-credit-zenon-funding-evidence.js') {
          return substitute('export function deriveZenonFundingObserverTarget(){throw Error()}'
            + 'export function prepareZenonFundingResource(){throw Error()}');
        }
        if (name === './service-credit-zenon-funding-provider-attestation.js') {
          return substitute('export function parseZenonFundingProviderAttestationAuthorityRecord(){throw Error()}');
        }
        if (!['node:crypto', 'node:path', 'node:util', './canonical.js', './x402-wire.js',
          './service-credit-zenon-funding-intake-sqlite-store.js', './service-credit-sqlite-store.js',
          './service-credit-zenon-funding-observer-sqlite-store.js',
          './service-credit-zenon-funding-observer-state.js'].includes(name)) throw Error('unexpected binding dependency');
      }
      if (context.parentURL === app || context.parentURL === owner) {
        if (excluded.has(name)) {
          return substitute(excluded.get(name).map(key => 'export function ' + key + '(){throw Error()}').join('\n'));
        }
        if (name === './issued-provider-owned-configuration.js') {
          return substitute(`export function captureIssuedProviderOwnedConfiguration(configuration) {
            return { configuration, methods: Object.freeze(['resumeOriginalSettlement']), release: configuration.release };
          }`);
        }
        if (name === './x402-issued-funding-grant-native-application.js') {
          return substitute(`export function createIssuedFundingGrantNativeApplication(options) {
            options.transport.stop(options);
            throw new Error('declared end of memory test');
          }`);
        }
        if (!['./issued-provider-store-owner.js', './issued-provider-database-paths.js', './issued-provider-execution-setup.js',
          './issued-provider-interrupted-executions.js',
          './service-credit-sqlite-store.js', './service-credit-zenon-funding-intake-sqlite-store.js',
          './service-credit-zenon-funding-intake.js', 'node:util', './canonical.js'].includes(name)) {
          throw Error('unexpected owner dependency');
        }
      }
      return next(name, context);
    },
  });
  try { return await import(app); } finally { hook.deregister(); }
}

test('fresh provider allocates service then intake only after confirming durable execution setup', async () => {
  const ledger = await import('../qualification/service-credit-ledger-memory.fixture.mjs');
  const { createOwnedIssuedFundingGrantNativeApplication: ordinary,
    createOwnedIssuedFundingGrantNativeApplicationWithAllocator: managed } = await providerOnMemoryPorts();
  for (const stop of ['service', 'setup', 'intake', 'provider', 'managed-observer']) {
    const reachedProvider = stop === 'provider' || stop === 'managed-observer';
    const servicePath = '/declared/' + stop + '-ledger.sqlite';
    const intakePath = '/declared/' + stop + '-intake.sqlite';
    const serviceStore = {
      databasePath: servicePath, allowedRoot: '/declared', deriveCost: ledger.deriveCost, now: () => 2_000_000_000_000,
      maxOffers: 1, maxGrants: 1, maxRequests: 100, maxStateBytes: 1048576, busyTimeoutMs: 5000,
    };
    const intakeStore = { ...stoppedConfiguration, databasePath: intakePath };
    const calls = [];
    let released = 0;
    const config = {
      applicationMode: 'FRESH', storageMode: 'CREATE_NEW', serviceStore, intakeStore,
      executionSetup: { ledgerId: 'ledger.local', capacity: 100,
        policy: { policyId: 'execution.fixed', policyVersion: 1, maxDurationMs: 5000 } },
      offer: {
        modelVersion: 1, costPolicyId: 'fixed', providerId: 'provider', serviceId: 'service', resourceId: 'resource',
        resourceBinding: 'sha256:' + 'e'.repeat(64), offerId: 'offer', offerVersion: 1,
        fundingPolicyId: 'funding', fundingPolicyVersion: 1,
      },
      service: { selectedDurationMs: 1000 }, funding: { intake: { observerRoot: '/declared/observer' } },
      release() { released++; },
      transport: { stop(options) {
        assert.equal(options.service.store, options.funding.intake.serviceCreditStore);
        assert.ok(options.funding.intake.store instanceof intake.ZenonFundingIntakeSqliteStore);
        calls.push('provider');
      } },
    };
    const refuse = () => { calls.push('unexpected'); };
    assert.throws(() => ordinary(config, refuse));
    assert.throws(() => managed({ ...config, applicationMode: 'RECORDED', storageMode: 'OPEN_EXISTING' }, refuse));
    assert.equal(released, 1);
    const row = {};
    const failAt = [];
    const trace = ledger.useDatabase({ readOnly: false, compoundWrites: true, row, failAt, onRead() {
      if (stop === 'setup' && JSON.parse(row.envelope).revision === 1 && failAt.length === 0) {
        failAt.push('UPDATE service_credit_ledger SET envelope = ? WHERE singleton = 1 AND envelope = ?');
      }
    } });
    Object.assign(ledger.allocation, { path: servicePath, size: 0n, events: [] });
    let startup, controller;
    try {
      withStoppedDatabase({ officialEmpty: true }, intakeTrace => {
        const allocate = freshIntake(intakeStore);
        controller = managed(config, (role, path) => {
          calls.push([role, path]);
          if (role === 'service') {
            ledger.files.set(path, 800n);
            return stop === 'service' ? 'wrong' : '1:800:1';
          }
          assert.equal(JSON.parse(row.envelope).executionState.ledgerId, 'ledger.local');
          assert.deepEqual(intakeTrace, []);
          const receipt = allocate(path);
          return stop === 'intake' ? 'wrong' : receipt;
        }, ...(stop === 'managed-observer' ? [refuse] : []));
        assert.deepEqual(calls, []);
        startup = controller.start();
      });
      await assert.rejects(startup, /ISSUED_PROVIDER_START_UNKNOWN/);
      const reachedIntake = stop === 'intake' || reachedProvider;
      const expected = [['service', servicePath]];
      if (reachedIntake) expected.push(['intake', intakePath]);
      if (reachedProvider) expected.push('provider');
      assert.deepEqual(calls, expected);
      assert.equal(trace.filter(item => item === 'update').length, stop === 'service' ? 0 : reachedIntake ? 2 : 1);
      if (stop === 'setup') assert.equal(trace.at(-1), 'ROLLBACK');
      const state = controller.snapshot();
      assert.equal(state.held, true);
      assert.equal(state.intakeOpenCalls, Number(reachedIntake));
      assert.equal(state.providerOpenCalls, Number(reachedProvider));
      assert.equal(state.providerStartCalls, 0);
      await assert.rejects(controller.start());
      assert.deepEqual(calls, expected);
      assert.equal(released, 1);
    } finally {
      ledger.files.delete(servicePath);
      for (const key of Object.keys(ledger.allocation)) delete ledger.allocation[key];
    }
  }
});

test('a stopped inspection refuses any SQLite sidecar before it opens a connection', () => {
  withStoppedDatabase({}, trace => {
    for (const suffix of ['-journal', '-shm', '-other']) {
      file.sidecars = ['intake.sqlite' + suffix];
      assert.throws(() => intake.readExistingZenonFundingIntakeOfficialSnapshot(stoppedConfiguration),
        { code: 'ZENON_FUNDING_INTAKE_STORE_UNEXPECTED_SIDECAR' });
    }
    assert.deepEqual(trace, []);
  });
});

test('a stopped inspection opens read-only and closes after refusing a foreign profile', () => {
  withStoppedDatabase({}, trace => {
    assert.throws(() => intake.readExistingZenonFundingIntakeOfficialSnapshot(stoppedConfiguration),
      { code: 'ZENON_FUNDING_INTAKE_STORE_SCHEMA_UNSUPPORTED' });
    assert.deepEqual(trace[0], ['open', stoppedConfiguration.databasePath, true]);
    assert.deepEqual(trace.slice(trace.indexOf('PRAGMA query_only')), [
      'PRAGMA query_only', 'BEGIN', 'PRAGMA page_size', 'PRAGMA page_count',
      'PRAGMA user_version', 'PRAGMA application_id', 'ROLLBACK', 'close', 'isOpen',
    ]);
    assert.ok(trace.includes('PRAGMA query_only = ON'));
    assert.ok(!trace.some(sql => typeof sql === 'string' && /^(BEGIN IMMEDIATE|PRAGMA (journal_mode|synchronous|fullfsync|max_page_count) = )/u.test(sql)));
  });
});

test('a refused profile rechecks the original file after closing', () => {
  withStoppedDatabase({ close() { file.mtime = 2n; } }, trace => {
    assert.throws(() => intake.readExistingZenonFundingIntakeOfficialSnapshot(stoppedConfiguration),
      { code: 'ZENON_FUNDING_INTAKE_STORE_UNSAFE_FILE' });
    assert.deepEqual(trace.slice(-3), ['ROLLBACK', 'close', 'isOpen']);
  });
  withStoppedDatabase({ queryOnly: 0, close() { file.sidecars = ['intake.sqlite-journal']; } }, trace => {
    assert.throws(() => intake.readExistingZenonFundingIntakeOfficialSnapshot(stoppedConfiguration),
      { code: 'ZENON_FUNDING_INTAKE_STORE_UNEXPECTED_SIDECAR' });
    assert.ok(!trace.includes('BEGIN'));
    assert.deepEqual(trace.slice(-2), ['close', 'isOpen']);
  });
});

test('empty stopped intake is reported only after closing and rechecking the original file', () => {
  withStoppedDatabase({ officialEmpty: true }, trace => {
    checkIntakeReopens(intake, stoppedConfiguration, () => {
      if (trace.length) assert.deepEqual(trace.slice(-3), ['ROLLBACK', 'close', 'isOpen']);
      return structuredClone(file);
    });
    assert.equal(trace.filter(event => Array.isArray(event)).length, 2);
    assert.equal(trace.filter(event => event === 'close').length, 2);
  });
  withStoppedDatabase({ officialEmpty: true, close() { file.mtime = 2n; } }, trace => {
    assert.throws(() => intake.readExistingZenonFundingIntakeOfficialSnapshot(stoppedConfiguration),
      { code: 'ZENON_FUNDING_INTAKE_STORE_UNSAFE_FILE' });
    assert.deepEqual(trace.slice(-3), ['ROLLBACK', 'close', 'isOpen']);
  });
});

test('a stopped inspection refuses missing read-only protection and an oversized file', () => {
  withStoppedDatabase({ queryOnly: 0 }, trace => {
    assert.throws(() => intake.readExistingZenonFundingIntakeOfficialSnapshot(stoppedConfiguration),
      { code: 'ZENON_FUNDING_INTAKE_STORE_SCHEMA_UNSUPPORTED' });
    assert.ok(!trace.includes('BEGIN'));
    assert.deepEqual(trace.slice(-2), ['close', 'isOpen']);
  });
  withStoppedDatabase({ pageCount: 1025 }, trace => {
    assert.throws(() => intake.readExistingZenonFundingIntakeOfficialSnapshot(stoppedConfiguration),
      { code: 'ZENON_FUNDING_INTAKE_STORE_SCHEMA_UNSUPPORTED' });
    assert.deepEqual(trace.slice(-4), ['PRAGMA page_count', 'ROLLBACK', 'close', 'isOpen']);
  });
});

test('a stopped inspection closes on file generation drift before releasing its ownership', () => {
  withStoppedDatabase({ open() { file.mtime = 2n; } }, trace => {
    assert.throws(() => intake.readExistingZenonFundingIntakeOfficialSnapshot(stoppedConfiguration),
      { code: 'ZENON_FUNDING_INTAKE_STORE_UNSAFE_FILE' });
    assert.equal(trace.length, 3);
    assert.deepEqual(trace.slice(-2), ['close', 'isOpen']);
  });
});

test('an in-progress stopped inspection refuses another opener until its close is observed', () => {
  withStoppedDatabase({
    open() {
      for (const open of [intake.readExistingZenonFundingIntakeOfficialSnapshot,
        intake.openZenonFundingIntakeOfficialCustodySqliteStore]) {
        assert.throws(() => open(stoppedConfiguration), { code: 'ZENON_FUNDING_INTAKE_STORE_QUARANTINED' });
      }
    },
  }, trace => {
    for (let attempt = 0; attempt < 2; attempt++) {
      assert.throws(() => intake.readExistingZenonFundingIntakeOfficialSnapshot(stoppedConfiguration),
        { code: 'ZENON_FUNDING_INTAKE_STORE_SCHEMA_UNSUPPORTED' });
    }
    assert.equal(trace.filter(event => Array.isArray(event)).length, 2);
    assert.equal(trace.filter(event => event === 'isOpen').length, 2);
  });
});

test('uncertain stopped intake close quarantines the path and original file identity', () => {
  const cases = [
    ['throws', { close() { throw Error('declared close failure'); } }],
    ['opaque', { close() { return { get then() { assert.fail('opaque close was inspected'); } }; } }],
    ['open', { remainsOpen: true }],
    ['inspection', { observeOpen() { throw Error('declared state failure'); } }],
  ];
  for (const [index, [name, options]] of cases.entries()) {
    const selected = { ...stoppedConfiguration, databasePath: '/declared/held-' + name + '.sqlite' };
    withStoppedDatabase(options, trace => {
      file.inode = BigInt(index + 10);
      assert.throws(() => intake.readExistingZenonFundingIntakeOfficialSnapshot(selected),
        { code: 'ZENON_FUNDING_INTAKE_STORE_CLOSE_FAILED' }, name);
      const renamed = { ...selected, databasePath: '/declared/renamed.sqlite' };
      assert.throws(() => intake.readExistingZenonFundingIntakeOfficialSnapshot(renamed),
        { code: 'ZENON_FUNDING_INTAKE_STORE_QUARANTINED' });
      assert.throws(() => intake.openZenonFundingIntakeOfficialCustodySqliteStore(renamed),
        { code: 'ZENON_FUNDING_INTAKE_STORE_QUARANTINED' });
      file.inode = 20n;
      assert.throws(() => intake.readExistingZenonFundingIntakeOfficialSnapshot(selected),
        { code: 'ZENON_FUNDING_INTAKE_STORE_QUARANTINED' });
      assert.throws(() => intake.createZenonFundingIntakeOfficialCustodySqliteStore(selected),
        { code: 'ZENON_FUNDING_INTAKE_STORE_QUARANTINED' });
      assert.equal(trace.filter(event => Array.isArray(event)).length, 1);
      assert.equal(trace.filter(event => event === 'close').length, 1);
    });
  }
  withStoppedDatabase({}, trace => {
    assert.throws(() => intake.readExistingZenonFundingIntakeOfficialSnapshot(stoppedConfiguration),
      { code: 'ZENON_FUNDING_INTAKE_STORE_SCHEMA_UNSUPPORTED' });
    assert.equal(trace.filter(event => event === 'close').length, 1);
  });
});

test('failed rollback holds the read-only intake without closing or reopening it', () => {
  const config = { ...stoppedConfiguration, databasePath: '/declared/active-rollback.sqlite' };
  withStoppedDatabase({ rollbackFails: true }, trace => {
    file.inode = 41n;
    assert.throws(() => intake.readExistingZenonFundingIntakeOfficialSnapshot(config),
      { code: 'ZENON_FUNDING_INTAKE_STORE_CLOSE_FAILED' });
    assert.throws(() => intake.openZenonFundingIntakeOfficialCustodySqliteStore(config),
      { code: 'ZENON_FUNDING_INTAKE_STORE_QUARANTINED' });
    assert.equal(trace.filter(event => event === 'ROLLBACK').length, 1);
    assert.equal(trace.includes('close'), false);
  });
});

test('failed writable intake validation preserves its error after a confirmed close', () => {
  const selected = { ...stoppedConfiguration, databasePath: '/declared/bad-schema.sqlite' };
  withStoppedDatabase({ officialEmpty: true, integrity: 'bad' }, trace => {
    for (let attempt = 0; attempt < 2; attempt++) {
      assert.throws(() => intake.openZenonFundingIntakeOfficialCustodySqliteStore(selected),
        { code: 'ZENON_FUNDING_INTAKE_STORE_SCHEMA_UNSUPPORTED' });
      assert.deepEqual(trace.slice(-2), ['close', 'isOpen']);
    }
    assert.equal(trace.filter(Array.isArray).length, 2);
  });
});

test('failed writable intake directory sync preserves its error after a confirmed close', () => {
  withStoppedDatabase({ officialEmpty: true }, trace => {
    file.create = true;
    file.failDirectorySync = true;
    assert.throws(() => intake.createZenonFundingIntakeOfficialCustodySqliteStore(stoppedConfiguration),
      { code: 'ZENON_FUNDING_INTAKE_STORE_DIRECTORY_SYNC_FAILED' });
    assert.deepEqual(trace.slice(-2), ['close', 'isOpen']);
    const reopened = intake.openZenonFundingIntakeOfficialCustodySqliteStore(stoppedConfiguration);
    reopened.close();
    reopened.close();
    assert.equal(trace.filter(Array.isArray).length, 2);
    assert.equal(trace.filter(event => event === 'close').length, 2);
  });
});

test('uncertain writable intake cleanup holds both the database path and original file', () => {
  const closeFailed = { code: 'ZENON_FUNDING_INTAKE_STORE_CLOSE_FAILED' };
  const quarantined = { code: 'ZENON_FUNDING_INTAKE_STORE_QUARANTINED' };
  for (const [index, stage] of ['open', 'sync', 'close'].entries()) {
    const selected = { ...stoppedConfiguration, databasePath: '/declared/writable-' + stage + '.sqlite' };
    withStoppedDatabase({
      officialEmpty: true,
      integrity: stage === 'open' ? 'bad' : 'ok',
      remainsOpen: true,
    }, trace => {
      file.inode = BigInt(51 + index);
      if (stage === 'open') {
        assert.throws(() => intake.openZenonFundingIntakeOfficialCustodySqliteStore(selected), closeFailed);
      } else if (stage === 'sync') {
        file.create = true;
        file.failDirectorySync = true;
        assert.throws(() => intake.createZenonFundingIntakeOfficialCustodySqliteStore(selected), closeFailed);
      } else {
        const store = intake.openZenonFundingIntakeOfficialCustodySqliteStore(selected);
        assert.throws(() => store.close(), closeFailed);
        assert.throws(() => store.close(), closeFailed);
      }
      const alias = { ...selected, databasePath: '/declared/writable-renamed.sqlite' };
      assert.throws(() => intake.openZenonFundingIntakeOfficialCustodySqliteStore(alias), quarantined);
      assert.throws(() => intake.readExistingZenonFundingIntakeOfficialSnapshot(alias), quarantined);
      file.inode += 100n;
      assert.throws(() => intake.openZenonFundingIntakeOfficialCustodySqliteStore(selected), quarantined);
      assert.equal(trace.filter(Array.isArray).length, 1);
      assert.equal(trace.filter(event => event === 'close').length, 1);
    });
  }
});
