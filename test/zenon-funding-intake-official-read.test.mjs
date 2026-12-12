import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const intakeUrl = new URL('../src/service-credit-zenon-funding-intake-sqlite-store.js', import.meta.url).href;
const filePortUrl = 'data:text/javascript,' + encodeURIComponent(`
  export const file = { inode: 2n, mtime: 1n, sidecars: [] };
  export const constants = { O_DIRECTORY: 1, O_NOFOLLOW: 2, O_CREAT: 4, O_EXCL: 8, O_RDWR: 16, O_RDONLY: 0 };
  export const realpathSync = path => path;
  export const readdirSync = () => ['intake.sqlite', ...file.sidecars];
  export function lstatSync(path) {
    const directory = path === '/declared';
    return {
      dev: 1n, ino: directory ? 1n : file.inode, uid: BigInt(process.getuid()),
      mode: directory ? 0o700n : 0o600n, nlink: 1n,
      size: 4096n, mtimeNs: file.mtime, ctimeNs: 1n,
      isDirectory: () => directory, isFile: () => !directory, isSymbolicLink: () => false,
    };
  }
  export function openSync(path) {
    if (!file.create) throw new Error('unexpected file operation');
    return path;
  }
  export function fchmodSync() {}
  export function fstatSync(path) { return lstatSync(path); }
  export function fsyncSync(path) {
    if (path === '/declared' && file.failDirectorySync) throw new Error('declared directory sync failure');
  }
  export function closeSync() {}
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
    if (specifier === 'node:sqlite') {
      return { url: databasePortUrl, shortCircuit: true };
    }
    if (specifier === 'node:fs' && context.parentURL === intakeUrl) {
      return { url: filePortUrl, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
let intake;
try {
  intake = await import(intakeUrl);
} finally {
  hooks.deregister();
}
const { file } = await import(filePortUrl);
const { databasePort } = await import(databasePortUrl);
const configuration = { databasePath: '/declared/intake.sqlite', allowedRoot: '/declared', ledgerDomain: 'synthetic.intake' };
const selection = { offerId: 'offer.synthetic', offerVersion: 1, holderId: 'holder.synthetic', capabilityCommitment: 'sha256:' + 'a'.repeat(64) };

function fixture(readRow, isTransaction = false) {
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
  const store = new intake.ZenonFundingIntakeSqliteStore(configuration, database, { dev: 1n, ino: file.inode }, hooks, true);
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
    delete file.failDirectorySync;
  }
}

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
    for (let attempt = 0; attempt < 2; attempt++) {
      assert.throws(() => intake.readExistingZenonFundingIntakeOfficialSnapshot(stoppedConfiguration),
        { code: 'ZENON_FUNDING_INTAKE_STORE_MISSING' });
      assert.deepEqual(trace.slice(-3), ['ROLLBACK', 'close', 'isOpen']);
    }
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
