import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const intakeUrl = new URL('../src/service-credit-zenon-funding-intake-sqlite-store.js', import.meta.url).href;
const filePortUrl = 'data:text/javascript,' + encodeURIComponent(`
  export const file = { inode: 2n };
  export const constants = {};
  export const realpathSync = path => path;
  export const readdirSync = () => ['intake.sqlite'];
  export function lstatSync(path) {
    const directory = path === '/declared';
    return {
      dev: 1n, ino: directory ? 1n : file.inode, uid: BigInt(process.getuid()),
      mode: directory ? 0o700n : 0o600n, nlink: 1n,
      isDirectory: () => directory, isFile: () => !directory, isSymbolicLink: () => false,
    };
  }
  function unavailable() { throw new Error('unexpected file operation'); }
  export {
    unavailable as closeSync, unavailable as fchmodSync, unavailable as fstatSync,
    unavailable as fsyncSync, unavailable as openSync,
  };
`);
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'node:sqlite') {
      return { url: 'data:text/javascript,export class DatabaseSync {}', shortCircuit: true };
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
