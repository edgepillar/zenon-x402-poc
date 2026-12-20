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

// Exercise the CLI and launcher with a memory process. No real admission
// hooks, signals, pipes, command session, credential, SDK or timer are available.
async function handoff(mode, fault) {
  const context = vm.createContext();
  const events = [], plain = { mode: 'RUN', profileFd: 3, keyFd: 4, inputFd: 5, outputFd: 6, bootstrapMs: 100 };
  const args = mode === 'ordinary' ? plain : { ...plain, storeRequestFd: 7, storeReplyFd: 8 };
  const bytes = Buffer.from('{"fixture":true}\n');
  const digest = createHash('sha256').update(bytes).digest('hex');
  let stage = 'admission', lost = false, expired = false, stderr = '', checks = 0;
  const guard = Object.freeze(() => {
    checks++;
    if (expired) throw Error('expired stage');
  });
  function readState() {
    if (stage === 'expire') {
      expired = true;
      return 'READY';
    }
    if (!lost && stage === fault) {
      lost = true;
      if (stage === 'key') throw Error('private detail');
      return 'UNKNOWN';
    }
    if (stage === 'launcher') stage = 'before-signals';
    // A subsequent READY must not erase an earlier loss.
    return 'READY';
  }
  const rejected = () => assert.fail('unselected port');
  const process = {
    argv: [], env: {}, stderr: { write(value) { stderr += value; } },
    on(name) { events.push('on-' + name); },
    off(name) { events.push('off-' + name); stage = 'cleanup'; },
  };
  class Stream {
    constructor(name) { this.name = name; }
    on(event, listener) { if (event === 'close') this.end = listener; }
    destroy() { events.push('destroy-' + this.name); this.end(); }
  }
  const pipes = {
    async readProfile(current) { stage = 'profile'; current(); events.push('profile'); return bytes; },
    async readCredential(current) { stage = 'credential'; current(); events.push('credential'); },
    adoptCommands() {
      events.push('adopt');
      stage = 'adopted';
      return { input: new Stream('input'), output: new Stream('output') };
    },
    close() { events.push('inputs-closed'); },
  };
  let sessionGuard;
  async function openSession(config, current, bind) {
    sessionGuard = current;
    events.push(bind ? 'managed' : 'ordinary');
    try {
      current();
      await Promise.resolve();
      stage = 'deferred';
      current();
      if (bind && mode !== 'partial') bind('selected', current);
    } finally { config.selection.release(); }
  }
  const coordinator = input => {
    assert.deepEqual({ ...input.arguments }, plain);
    const p = input.ports;
    return { async run() {
      try {
        const profile = await p.readProfile(guard);
        assert.equal(profile, bytes);
        profile.fill(0);
        await p.readCredential(guard);
        await p.createKeyLease(null, null, guard);
        stage = fault === 'expire' ? 'expire' : 'session';
        await p.openSession({ release() { events.push('release'); } }, guard, {});
        stage = 'host';
        const receipt = p.runHost({});
        events.push(types.isPromise(receipt) ? 'receipt' : 'invalid');
        await receipt;
        return { exitCode: mode === 'partial' ? 1 : 0 };
      } catch {
        events.push('stopped');
        return { exitCode: 1 };
      } finally { await p.closeInputs(); }
    } };
  };
  const modules = new Map([
    ['node:stream', { Readable: Stream, Writable: Stream }],
    ['node:timers', { setTimeout: rejected, clearTimeout: rejected }],
    ['node:process', { default: process, hrtime: { bigint: rejected } }],
    ['node:crypto', { createHash }],
    ['../api-credit-operator-coordinator.js', { createNonDpApiCreditOperatorCoordinator: coordinator }],
    ['../api-credit-operator-clock.js', { captureApiCreditOperatorUtcDay: rejected }],
    ['../buyer-original-command-host.js', { async runBuyerOriginalCommandHost() { events.push('host'); } }],
    ['./native-api-credit-operator-pipes.js', { createNativeApiCreditOperatorPipes: () => pipes }],
    ['./native-api-credit-operator-key.js', { async createNativeApiCreditOperatorKeyLease(_bytes, _identity, current) {
      current();
      await Promise.resolve();
      stage = 'key';
      current();
      events.push('lease');
    } }],
    ['../sqlite-store-owner-channel.js', { captureSpendingStoreChannel(selected) {
      assert.equal(selected, args);
      return { completed: () => mode !== 'partial', close() { events.push('close'); },
        bind(file, actual, check) {
          assert.equal(check, sessionGuard);
          assert.ok(Object.isFrozen(check));
          const before = checks;
          check();
          assert.equal(checks, before + 2);
          assert.equal(actual, digest);
          assert.equal(file, 'selected');
          events.push('bind');
        } };
    } }],
    ['./sdk105-native-api-credit-command-session.js', {
      openManagedNonDpApiCreditProductSession: openSession,
      openSdk105NativeNonDpApiCreditProductSelectionCommandSession: openSession,
    }],
    ['node:url', { pathToFileURL: rejected }],
    ['./api-credit-cli-execution-context.js', { captureApiCreditCliExecutionContext: () => args }],
    ['./api-credit-operator-result.js', { isApiCreditPublicProfileRefusal: () => false,
      API_CREDIT_PUBLIC_PROFILE_REFUSAL_STDERR: 'unexpected' }],
    ['./api-credit-native-package-admission.js', {
      admitNativeApiCreditPackages: () => fault === 'refused' ? 'REFUSED' : 'READY',
      readNativeApiCreditPackageAdmissionState: readState,
    }],
    ['./api-credit-native-package-entries.js', {}],
  ]);
  function mock(name) {
    const values = modules.get(name);
    return new vm.SyntheticModule(Object.keys(values), function () {
      for (const [key, value] of Object.entries(values)) this.setExport(key, value);
    }, { context });
  }
  const source = name => readFileSync(new URL('../src/' + name, import.meta.url), 'utf8');
  const launcher = './zenon/native-api-credit-operator-launcher.js';
  async function importModuleDynamically(name) {
    if (name === './api-credit-native-package-entries.js') stage = 'entries';
    if (name === launcher) stage = 'launcher';
    events.push(stage);
    const module = name === launcher ? new vm.SourceTextModule(source(name), { context }) : mock(name);
    await module.link(mock);
    await module.evaluate();
    return module;
  }
  const entry = new vm.SourceTextModule(source('api-credit-cli.js'), { context, importModuleDynamically });
  await entry.link(mock);
  await entry.evaluate();
  const code = await entry.namespace.runApiCreditCli([]);
  const beforeEntry = ['admission', 'entries', 'launcher'].includes(fault);
  const status = fault === 'refused' ? 'PACKAGES_REFUSED' : beforeEntry ? 'PACKAGES_UNKNOWN'
    : fault === 'expire' ? 'BOOTSTRAP_REFUSED' : fault || mode === 'partial' ? 'CLOSE_UNKNOWN' : 'CLOSED';
  assert.equal(stderr, 'API_CREDIT_OPERATOR_' + status + '\n');
  assert.equal(code, status === 'CLOSED' ? 0 : status.endsWith('REFUSED') ? 1 : 4);
  assert.equal(lost, Boolean(fault && fault !== 'refused' && fault !== 'expire'));
  return events;
}

const imports = ['admission', 'entries', 'launcher'];
const start = [...imports, 'on-SIGINT', 'on-SIGTERM'];
const opened = [...start, 'profile', 'credential', 'lease', 'adopt'];
const finish = ['inputs-closed', 'off-SIGINT', 'off-SIGTERM'];
const managedFinish = ['inputs-closed', 'close', 'off-SIGINT', 'off-SIGTERM'];

test('launcher passes the digest of the original profile only to the selected spending owner', async () => {
  assert.deepEqual(await handoff('ordinary'), [...opened, 'ordinary', 'release', 'host', 'receipt', ...finish]);
  assert.deepEqual(await handoff('managed'), [...opened, 'managed', 'bind', 'release', 'host', 'receipt', ...managedFinish]);
  assert.deepEqual(await handoff('partial'), [...opened, 'managed', 'release', 'host', 'receipt', ...managedFinish]);
});

test('buyer requires current admission before each import and before entering the launcher', async () => {
  assert.deepEqual(await handoff('ordinary', 'refused'), ['admission']);
  for (const [i, stage] of imports.entries())
    assert.deepEqual(await handoff('ordinary', stage), imports.slice(0, i + 1));
  assert.deepEqual(await handoff('ordinary', 'before-signals'), imports);
});

test('a lost or throwing package reader stops the next bootstrap operation and keeps cleanup available', async () => {
  for (const [i, stage] of ['profile', 'credential', 'key'].entries())
    assert.deepEqual(await handoff('managed', stage), [...opened.slice(0, start.length + i), 'stopped', ...managedFinish]);
});

test('the launcher releases a selection exactly once if package or stage admission ends before adoption', async () => {
  for (const fault of ['session', 'expire'])
    assert.deepEqual(await handoff('ordinary', fault), [...opened.slice(0, -1), 'release', 'stopped', ...finish]);
});

test('loss between command adoption and session entry closes both orphan streams exactly once', async () => {
  assert.deepEqual(await handoff('managed', 'adopted'),
    [...opened, 'release', 'destroy-input', 'destroy-output', 'stopped', ...managedFinish]);
});

test('a deferred session import can prevent binding and hosting without duplicating a transferred release', async () => {
  for (const mode of ['ordinary', 'managed'])
    assert.deepEqual(await handoff(mode, 'deferred'),
      [...opened, mode, 'release', 'stopped', ...(mode === 'ordinary' ? finish : managedFinish)]);
});

test('the buyer rechecks packages before host entry and after cleanup before reporting success', async () => {
  const session = [...opened, 'managed', 'bind', 'release'];
  assert.deepEqual(await handoff('managed', 'host'), [...session, 'receipt', 'stopped', ...managedFinish]);
  assert.deepEqual(await handoff('managed', 'cleanup'), [...session, 'host', 'receipt', ...managedFinish]);
});
