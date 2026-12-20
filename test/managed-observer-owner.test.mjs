// Run the actual observer owner and file checks against declared memory
// ports. No provider key import, SQLite engine or OS descriptor is available.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as paths from 'node:path';
import test from 'node:test';
import { types } from 'node:util';
import * as vm from 'node:vm';

const key = 'sha256:' + 'b'.repeat(64);
const name = 'funding-observer-' + 'a'.repeat(64) + '.sqlite';
const path = '/private/' + name;
const selected = { databasePath: path, allowedRoot: '/private', authorityRecord: 'declared' };
const state = {
  schemaVersion: 1, revision: 0, firstThreshold: null, target: { network: 'test' }, checkpoint: { height: 1, hash: 'anchor' },
  authorityGeneration: {}, chainProfile: {}, observerPolicy: {}, confirmationPolicy: {},
  catchUp: { maximumPageEntries: 1, maximumBackfillSpan: 1, maximumMembersPerMomentum: 1 },
};
const authority = {
  ...state, network: 'test', bootstrapCheckpoint: state.checkpoint,
  authorityRecordDigest: key, canonicalText: 'declared',
};

// Store only the exact inserted envelope and schema statements. Unrecognized
// reads fail. The owner still validates every field and checksum on reopen.
function connection(memory) {
  const table = 'zenon_funding_observer_state';
  const configuration = { journal_mode: 'delete', timeout: 5000, synchronous: 2, foreign_keys: 1,
    trusted_schema: 0, recursive_triggers: 0, application_id: 0x5a464f53, user_version: 1 };
  return class DatabaseSync {
    isOpen = true;
    constructor(databasePath) {
      assert.equal(databasePath, path);
      memory.opens++;
      memory.afterOpen?.();
    }
    close() { this.isOpen = false; memory.closes++; }
    exec(sql) {
      memory.statements++;
      if (sql.startsWith('CREATE TABLE')) memory.table = sql;
      if (sql.startsWith('CREATE UNIQUE INDEX')) memory.index = sql;
    }
    prepare(sql) {
      return {
        run(record_key, envelope) {
          assert.ok(sql.startsWith('INSERT INTO '));
          assert.equal(memory.row, undefined);
          memory.row = { record_key, envelope };
          memory.file.size = 4096n;
        },
        get() {
          if (sql.startsWith('PRAGMA ')) return configuration;
          if (sql.startsWith('SELECT count')) return { entries: 1 };
          if (sql.startsWith('SELECT singleton')) return { singleton: 1, record_kind: 'text', record_key_bytes: 71,
            envelope_kind: 'text', bytes: Buffer.byteLength(memory.row.envelope) };
          if (sql.startsWith('SELECT record_key,')) return memory.row;
          assert.fail(sql);
        },
        all() {
          if (sql.includes('main.sqlite_schema')) return [
            { type: 'index', name: table + '_record_key', tbl_name: table, sql: memory.index },
            { type: 'table', name: table, tbl_name: table, sql: memory.table },
          ];
          if (sql.startsWith('PRAGMA table_xinfo')) return [
            { name: 'singleton', type: 'INTEGER', pk: 1 }, { name: 'record_key', type: 'TEXT', notnull: 1 },
            { name: 'envelope', type: 'TEXT', notnull: 1 },
          ];
          if (sql.startsWith('PRAGMA index_xinfo')) return [
            { seqno: 0, cid: 1, name: 'record_key', key: 1 }, { cid: -1, key: 0 },
          ];
          if (sql === 'PRAGMA integrity_check') return [{ integrity_check: 'ok' }];
          if (sql === 'PRAGMA foreign_key_check') return [];
          if (sql === 'PRAGMA table_list') return [{ schema: 'main', name: table, type: 'table', ncol: 3, wr: 0, strict: 1 }];
          assert.fail(sql);
        },
      };
    }
  };
}

async function fixture(fault) {
  const identity = { dev: 7n, ino: 46n, uid: 12n, gid: 12n, nlink: 1n, ctimeNs: 201n, mtimeNs: 100n,
    isSymbolicLink: () => false };
  const parent = { ...identity, ino: 10n, mode: 0o700n, isDirectory: () => true };
  const file = { ...identity, mode: 0o600n, size: 0n, isFile: () => true };
  const memory = { file, exists: fault === 'existing', allocations: 0, statements: 0, opens: 0, closes: 0 };
  memory.afterOpen = () => {
    if (fault === 'replaced') file.ino++;
    if (fault === 'parent') parent.ino++;
    if (fault === 'sidecar') memory.sidecar = true;
  };
  const fs = {
    constants: { O_NOFOLLOW: 2, O_NONBLOCK: 4, O_RDWR: 8 },
    realpathSync: p => p,
    lstatSync(p) {
      if (p === '/private') return { ...parent };
      if (p === path && memory.exists) return { ...file };
      throw Object.assign(Error(), { code: 'ENOENT' });
    },
    readdirSync: () => memory.sidecar ? [name, name + '-extra'] : memory.exists ? [name] : [],
    openSync(p, flags) { assert.equal(p, path); assert.equal(flags, 14); return 9; },
    fstatSync: () => ({ ...file }), fsyncSync() {}, closeSync() {},
    fchmodSync() { assert.fail('unmanaged allocation'); },
  };
  const context = vm.createContext({ Buffer, process: { getuid: () => 12, platform: 'linux' } });
  const imports = new Map([
    ['node:fs', fs], ['node:crypto', { createHash }], ['node:util', { types }], ['node:path', paths],
    ['node:sqlite', { DatabaseSync: connection(memory) }],
    ['./service-credit-zenon-funding-provider-attestation.js', {
      parseZenonFundingProviderAttestationAuthorityRecord: () => authority,
      parseZenonFundingProviderAttestationRequest: assert.fail, verifyZenonFundingProviderAttestationEnvelope: assert.fail,
      ZenonFundingProviderAttestationError: class extends Error {},
    }],
    ['./service-credit-zenon-funding-observer-state.js', {
      applyZenonFundingMomentumVersionLineage: assert.fail, applyZenonFundingInclusionObservation: assert.fail,
      applyZenonFundingObserverPage: assert.fail, deriveZenonFundingObserverCandidateDigests: assert.fail,
      planZenonFundingObserverBackfill: assert.fail, createZenonFundingObserverState: () => state,
      deriveZenonFundingObserverStoreRecordKey: () => key, parseZenonFundingObserverState: JSON.parse,
      projectZenonFundingObservationCandidate: () => null, serializeZenonFundingObserverState: JSON.stringify,
      ZENON_FUNDING_OBSERVER_SQLITE_STORE_SCHEMA_VERSION: 1, ZENON_FUNDING_OBSERVER_STATE_SCHEMA_VERSION: 1,
      ZENON_FUNDING_OBSERVER_STORE_STATE_LIMITS: { minimum: 1, maximum: 1048576 },
      ZENON_FUNDING_OBSERVER_STATUS: { QUARANTINED: 'QUARANTINED' },
      ZENON_FUNDING_OBSERVATION_CANDIDATE_TYPE: 'test', ZENON_FUNDING_OBSERVER_TRUST_CLASSIFICATION: 'test',
      ZenonFundingObserverStateError: class extends Error {},
    }],
  ]);
  const source = module => new vm.SourceTextModule(readFileSync(new URL('../src/' + module, import.meta.url), 'utf8'), { context });
  const entry = source('service-credit-zenon-funding-observer-sqlite-store.js');
  function synthetic(specifier) {
    const values = imports.get(specifier);
    return new vm.SyntheticModule(Object.keys(values), function () {
      for (const [k, v] of Object.entries(values)) this.setExport(k, v);
    }, { context });
  }
  await entry.link(specifier => specifier === './sqlite-database-open-state.js' ? source(specifier) : synthetic(specifier));
  await entry.evaluate();
  const allocate = p => {
    assert.equal(p, path);
    memory.allocations++;
    memory.exists = true;
    if (fault === 'nonempty') file.size = 1n;
    if (fault === 'refusal') throw Error();
    return fault === 'receipt' ? '7:46:202' : '7:46:201';
  };
  const open = entry.namespace.ZenonFundingObserverSqliteStore.managedOpener(allocate);

  async function intakeOwner() {
    class Intake {
      ledgerDomain = 'test';
      loadBound() {
        const issue = { authorityRecord: 'declared', authorityRecordDigest: key, ledgerDomain: this.ledgerDomain,
          observerRoot: '/private', observerRootIdentity: { dev: '7', ino: '10', uid: '12', mode: String(0o700) } };
        return [{ issue, status: 'BOUND', binding: { transactionHash: 'a'.repeat(64), observerFileName: name,
          observerInitialState: state, observerTarget: state.target, observerRecordKey: key } }];
      }
    }
    class Service {}
    imports.set('./service-credit-zenon-funding-intake-sqlite-store.js', {
      ZenonFundingIntakeSqliteStore: Intake, createZenonFundingIntakeOfficialCustodySqliteStoreWithAllocator: () => new Intake(),
      deriveZenonFundingIntakeSelectionKey: assert.fail, snapshotZenonFundingIntakeJson: assert.fail,
      ZenonFundingIntakeSqliteStoreError: class extends Error {},
    });
    imports.set('./service-credit-sqlite-store.js', { ServiceCreditSqliteStore: Service });
    imports.set('./canonical.js', { canonicalJson: JSON.stringify, paymentIntentDigest: assert.fail });
    imports.set('./service-credit-zenon-funding-evidence.js', {
      deriveZenonFundingObserverTarget: assert.fail, prepareZenonFundingResource: assert.fail,
    });
    imports.get('./service-credit-zenon-funding-observer-state.js').captureZenonFundingObserverCatchUp = () => state.catchUp;
    imports.set('./zenon-payment.js', { preflightZenonPayment: assert.fail });
    imports.set('./x402-wire.js', { MAX_X402_HEADER_ENCODED_BYTES: 8192 });
    const intake = source('service-credit-zenon-funding-intake.js');
    await intake.link(specifier => {
      if (specifier === './service-credit-zenon-funding-observer-sqlite-store.js') return entry;
      return synthetic(specifier);
    });
    await intake.evaluate();
    const store = intake.namespace.createIntakeStoreWithManagedObserver({}, assert.fail, allocate);
    return () => {
      const options = vm.runInContext('({ authorityRecord: "declared", observerRoot: "/private", observerCatchUp: {} })', context);
      return intake.namespace.createZenonFundingIntake(Object.assign(options, {
        store, serviceCreditStore: new Service(), deriveFundingTerms: assert.fail, now: assert.fail,
      }));
    };
  }
  return { open: (recordKey = key) => open(selected, state, recordKey), memory, intakeOwner };
}

test('committed observer record reopens through the same owner without another allocation', async () => {
  const { open, memory } = await fixture();
  const first = open();
  assert.equal(first.load().recordKey, key);
  assert.throws(() => open());
  first.close();
  const original = memory.row;
  const again = open();
  assert.equal(again.load().recordKey, key);
  again.close();
  assert.equal(memory.row, original);
  assert.deepEqual([memory.allocations, memory.opens, memory.closes], [1, 2, 2]);
});

test('rebuilding an intake around the original bound store retains observer custody and holds uncertainty', async () => {
  const { intakeOwner, memory } = await fixture();
  const create = await intakeOwner();
  const first = create();
  assert.equal(first.recoverBound()[0].observerRecordKey, key);
  first.close();
  const rebuilt = create();
  assert.equal(rebuilt.recoverBound()[0].observerFileName, name);
  memory.exists = false;
  assert.throws(() => rebuilt.recoverBound(), /OBSERVER_UNCERTAIN/);
  assert.throws(() => rebuilt.recoverBound(), /QUARANTINED/);
  assert.throws(() => create().recoverBound(), /OBSERVER_UNCERTAIN/);
  assert.deepEqual([memory.allocations, memory.opens, memory.closes], [1, 2, 2]);
});

test('preexisting files, bad receipts and mismatched keys never enter the database constructor', async () => {
  for (const fault of ['existing', 'receipt', 'nonempty', 'refusal', 'record']) {
    const { open, memory } = await fixture(fault);
    assert.throws(() => open(fault === 'record' ? 'sha256:' + 'c'.repeat(64) : key));
    assert.throws(() => open());
    assert.equal(memory.allocations, ['existing', 'record'].includes(fault) ? 0 : 1, fault);
    assert.equal(memory.opens, 0);
  }
});

test('after connection construction recheck parent, file and sidecar namespace before any statement', async () => {
  for (const fault of ['parent', 'replaced', 'sidecar']) {
    const { open, memory } = await fixture(fault);
    assert.throws(() => open());
    assert.throws(() => open());
    assert.deepEqual([memory.allocations, memory.opens, memory.closes, memory.statements], [1, 1, 1, 0], fault);
  }
});

test('a missing, replaced, truncated or different observer cannot trigger fresh creation on replay', async () => {
  for (const fault of ['missing', 'replaced', 'empty', 'record']) {
    const { open, memory } = await fixture();
    open().close();
    if (fault === 'missing') memory.exists = false;
    if (fault === 'replaced') memory.file.ino++;
    if (fault === 'empty') memory.file.size = 0n;
    assert.throws(() => open(fault === 'record' ? 'sha256:' + 'c'.repeat(64) : key));
    assert.deepEqual([memory.allocations, memory.opens], [1, 1], fault);
  }
});
