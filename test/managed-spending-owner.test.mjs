// The file owner and empty-file verifier use synthetic filesystem, profile,
// connection and backend ports. No SQLite database or SDK is loaded.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as paths from 'node:path';
import test from 'node:test';
import { types } from 'node:util';
import * as vm from 'node:vm';

async function fixture(fault) {
  const root = '/memory', path = root + '/spending.sqlite', events = [];
  const config = { allowedRoot: root, storageProfile: { mode: 'CREATE_NEW', databasePath: path, policy: {} },
    filePolicy: { maxDatabaseBytes: 65536, expectedDevice: '9' } };
  const process = { getuid: () => 7 };
  const context = vm.createContext({ process });
  const file = { dev: 9n, ino: 43n, uid: 7n, gid: 7n, nlink: 1n, mode: 0o600n, size: 0n,
    ctimeNs: 201n, mtimeNs: 200n, isFile: () => true, isSymbolicLink: () => false };
  const parent = { ...file, ino: 22n, mode: 0o700n, isDirectory: () => true };
  let exists = fault === 'occupied', open = false;
  const fs = {
    constants: { O_RDONLY: 0, O_RDWR: 2, O_NONBLOCK: 4, O_NOFOLLOW: 8, O_EXCL: 16, O_CREAT: 32 },
    lstatSync(name) {
      if (name === root || name === '/') return { ...parent };
      if (exists && (name === path || (fault === 'sidecar' && name === path + '-journal'))) return { ...file };
      throw Object.assign(new Error(), { code: 'ENOENT' });
    },
    readdirSync: () => exists ? ['spending.sqlite'] : [],
    realpathSync: name => name,
    statfsSync: () => ({ bavail: fault === 'capacity' || (exists && fault === 'late-capacity') ? 0n : 100n, bsize: 1n }),
    openSync(name, flags) {
      events.push(['open', name, flags]);
      return name === root ? 2 : 1;
    },
    fstatSync: () => ({ ...file, ino: fault === 'wrong-descriptor' ? 44n : file.ino }),
    fsyncSync(fd) { events.push(['sync', fd]); },
    closeSync(fd) {
      events.push(['close', fd]);
      if (fault === 'close') throw Error();
    },
  };
  class DatabaseSync {
    constructor(name) {
      events.push(['connection', name]);
      open = true;
      Object.defineProperty(this, 'isOpen', { get: () => open });
      if (fault === 'changed') file.ctimeNs++;
      if (fault === 'parent') parent.ino++;
    }
    exec() { events.push('statement'); }
    prepare() { return { get: () => ({ page_size: 4096, page_count: 0, max_page_count: 16 }) }; }
    close() { open = false; events.push('closed'); }
  }
  const refused = () => assert.fail('other backend');
  const modules = new Map([
    ['node:path', paths], ['node:fs', fs], ['node:process', process], ['node:sqlite', { DatabaseSync }],
    ['node:util', { types }],
    ['./original-funding-spending-file-profile.js', {
      captureOriginalFundingSpendingFileProfile: input => input,
      requireOriginalFundingSpendingFileCapacity(_profile, bytes) { if (bytes === '0') throw Error(); },
    }],
    ['./original-funding-spending-sqlite-store.js', {
      openOriginalFundingSpendingSqliteStore: refused,
      openOriginalFundingSpendingSignerCustodySqliteStore: refused,
      openOriginalFundingSpendingSignerContextSqliteStore: refused,
      openOriginalFundingSpendingInspectionSqliteStore: refused,
      openOriginalFundingSpendingGrantRecoverySqliteStore() {
        events.push('backend');
        file.size = 4096n;
        return { close() {}, snapshot: () => ({ closed: true }) };
      },
    }],
  ]);
  const source = name => new vm.SourceTextModule(
    readFileSync(new URL('../src/' + name, import.meta.url), 'utf8'), { context });
  const entry = source('original-funding-spending-file-owner.js');
  await entry.link(name => {
    if (name === './sqlite-database-open-state.js') return source(name);
    const values = modules.get(name);
    return new vm.SyntheticModule(Object.keys(values), function () {
      for (const [key, value] of Object.entries(values)) this.setExport(key, value);
    }, { context });
  });
  await entry.evaluate();
  const api = entry.namespace;
  const allocate = name => {
    events.push(['allocate', name]);
    if (fault === 'reenter') {
      assert.throws(() => api.openOriginalFundingSpendingGrantRecoveryFileOwner(config), /OWNER_UNAVAILABLE/);
    }
    exists = true;
    if (fault === 'nonempty') file.size = 1n;
    return fault === 'identity' ? '9:42:201' : '9:43:201';
  };
  return { api, config, events, create: () => api.createManagedSpendingGrantRecoveryFileOwner(config, allocate) };
}

test('the managed spending owner checks the registered inode before initializing grant recovery', async () => {
  const { create, events } = await fixture('reenter');
  const owner = create();
  assert.deepEqual(events.slice(0, 6), [['allocate', '/memory/spending.sqlite'],
    ['open', '/memory/spending.sqlite', 14], ['sync', 1], ['close', 1],
    ['connection', '/memory/spending.sqlite'], 'statement']);
  assert.ok(events.includes('backend'));
  assert.equal(owner.inspect().lifecycle, 'OPEN');
  owner.revoke();
  owner.close();
  assert.equal(owner.inspect().lifecycle, 'CLOSED');
});

test('a managed spending attempt cannot open existing state or extend the ordinary entry', async () => {
  const { create, config, api, events } = await fixture();
  config.storageProfile.mode = 'OPEN_EXISTING';
  assert.throws(create, /FILE_INPUT/);
  assert.throws(() => api.openOriginalFundingSpendingGrantRecoveryFileOwner(config, () => {}), /FILE_INPUT/);
  assert.deepEqual(events, []);
});

test('uncertain allocation and capacity failures hold the path without a connection or retry', async () => {
  for (const fault of ['capacity', 'occupied', 'nonempty', 'identity', 'sidecar', 'wrong-descriptor', 'close', 'late-capacity']) {
    const { create, events } = await fixture(fault);
    assert.throws(create, /OPEN_HELD/, fault);
    assert.throws(create, /OWNER_UNAVAILABLE/);
    assert.equal(events.filter(e => e[0] === 'allocate').length, ['capacity', 'occupied'].includes(fault) ? 0 : 1);
    assert.ok(!events.some(e => e[0] === 'connection'));
    if (fault === 'close') assert.equal(events.filter(e => e[0] === 'close').length, 1);
  }
});

test('the file and parent are still checked after connection construction and before any statement', async () => {
  for (const fault of ['changed', 'parent']) {
    const { create, events } = await fixture(fault);
    assert.throws(create, /OPEN_HELD/);
    assert.deepEqual(events.at(-1), ['connection', '/memory/spending.sqlite']);
    assert.throws(create, /OWNER_UNAVAILABLE/);
  }
});

// Drive only the launcher's handoff. No real process, signal, pipe,
// command session, credential, SDK or timer is available to this VM.
async function handoff(mode) {
  const context = vm.createContext();
  const events = [], plain = { mode: 'RUN', profileFd: 3, keyFd: 4, inputFd: 5, outputFd: 6, bootstrapMs: 100 };
  const args = mode === 'ordinary' ? plain : { ...plain, storeRequestFd: 7, storeReplyFd: 8 };
  const bytes = Buffer.from('{"fixture":true}\n');
  const digest = createHash('sha256').update(bytes).digest('hex');
  const guard = Object.freeze(() => {});
  const rejected = () => assert.fail('unselected port');
  const process = { on() {}, off() {} };
  const pipes = { readProfile: async () => bytes, adoptCommands: () => ({ input: {}, output: {} }) };
  const coordinator = input => {
    assert.deepEqual({ ...input.arguments }, plain);
    return { async run() {
      const profile = await input.ports.readProfile(guard);
      assert.equal(profile, bytes);
      profile.fill(0);
      await input.ports.openSession({}, guard, {});
      return { exitCode: mode === 'partial' ? 1 : 0 };
    } };
  };
  const modules = new Map([
    ['node:stream', { Readable: class {}, Writable: class {} }],
    ['node:timers', { setTimeout: rejected, clearTimeout: rejected }],
    ['node:process', { default: process, hrtime: { bigint: rejected } }],
    ['node:crypto', { createHash }],
    ['../api-credit-operator-coordinator.js', { createNonDpApiCreditOperatorCoordinator: coordinator }],
    ['../api-credit-operator-clock.js', { captureApiCreditOperatorUtcDay: rejected }],
    ['../buyer-original-command-host.js', { runBuyerOriginalCommandHost: rejected }],
    ['./native-api-credit-operator-pipes.js', { createNativeApiCreditOperatorPipes: () => pipes }],
    ['./native-api-credit-operator-key.js', { createNativeApiCreditOperatorKeyLease: rejected }],
    ['../sqlite-store-owner-channel.js', { captureSpendingStoreChannel(selected) {
      assert.equal(selected, args);
      return { completed: () => mode !== 'partial', close() { events.push('close'); },
        bind(file, actual, check) {
          assert.equal(check, guard);
          assert.equal(actual, digest);
          assert.equal(file, 'selected');
          events.push('bind');
        } };
    } }],
    ['./sdk105-native-api-credit-command-session.js', {
      async openManagedNonDpApiCreditProductSession(_config, current, bind) {
        events.push('managed');
        if (mode !== 'partial') bind('selected', current);
      },
      async openSdk105NativeNonDpApiCreditProductSelectionCommandSession() { events.push('ordinary'); },
    }],
  ]);
  const entry = new vm.SourceTextModule(readFileSync(
    new URL('../src/zenon/native-api-credit-operator-launcher.js', import.meta.url), 'utf8'), { context });
  await entry.link(name => {
    const values = modules.get(name);
    return new vm.SyntheticModule(Object.keys(values), function () {
      for (const [key, value] of Object.entries(values)) this.setExport(key, value);
    }, { context });
  });
  await entry.evaluate();
  const pending = entry.namespace.runNativeApiCreditOperator(args);
  if (mode === 'partial') await assert.rejects(pending, /API_CREDIT_NATIVE_OPERATOR_UNKNOWN/);
  else assert.equal((await pending).exitCode, 0);
  return events;
}

test('launcher passes the digest of the original profile only to the selected spending owner', async () => {
  assert.deepEqual(await handoff('ordinary'), ['ordinary']);
  assert.deepEqual(await handoff('managed'), ['managed', 'bind', 'close']);
  assert.deepEqual(await handoff('partial'), ['managed', 'close']);
});
