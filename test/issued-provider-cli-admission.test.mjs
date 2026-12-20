// Run the CLI and its argument parsers with a memory process and synthetic
// imports. No native admission, descriptor, journal or operator is available.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { captureApiCreditCliInvocation } from '../src/api-credit-cli-invocation.js';
import { types } from 'node:util';
import * as vm from 'node:vm';

const run = ['--profile-fd', '3', '--tls-fd', '4', '--input-fd', '5', '--output-fd', '6', '--bootstrap-ms', '1000'];
const journal = ['--initialize-journal-fd', '3', '--output-fd', '6', '--bootstrap-ms', '1000'];
const held = 'ISSUED_PROVIDER_HELD\n';
const unknown = 'ISSUED_PROVIDER_PACKAGES_UNKNOWN\n' + held;

async function invoke(argv, { opening = 'READY', states = ['READY', 'READY', 'READY'], fault, result = { exitCode: 0 },
  platform = 'linux', enter } = {}) {
  const context = vm.createContext();
  const events = [];
  let stderr = '', stdout = '';
  const process = vm.runInContext("({ argv: [], execArgv: [], versions: {node:'24.19.0'}, release: {name:'node'}, " +
    "platform:'linux', arch:'x64', env:{} })", context);
  process.platform = platform;
  process.stdout = { write(text) { stdout += text; } };
  process.stderr = { write(text) { stderr += text; } };

  function moduleOf(entries) {
    return new vm.SyntheticModule(Object.keys(entries), function () {
      for (const [name, value] of Object.entries(entries)) this.setExport(name, value);
    }, { context });
  }
  function observe(event) {
    events.push(event);
    if (event === fault) throw new Error('private detail');
  }
  let reads = 0;
  function readState() {
    observe('state-' + (reads + 1));
    return states[reads++];
  }
  const launcher = async (args, state) => {
    observe('enter-' + args.mode);
    assert.equal(state, readState);
    enter?.(args);
    await Promise.resolve();
    observe('return-' + args.mode);
    return result;
  };
  const dynamic = new Map([
    ['./issued-provider-native-package-admission.js', ['admission', {
      admitNativeIssuedProviderPackages() { observe('open'); return opening; },
      readNativeIssuedProviderPackageAdmissionState: readState,
    }]],
    ['./issued-provider-native-journal-setup.js', ['journal', { runNativeIssuedProviderJournalSetup: launcher }]],
    ['./issued-provider-native-operator.js', ['operator', { runNativeIssuedProviderOperator: launcher }]],
  ]);
  async function importModuleDynamically(name) {
    const [event, exports] = dynamic.get(name);
    observe(event);
    const mod = moduleOf(exports);
    await mod.link(() => assert.fail());
    await mod.evaluate();
    return mod;
  }

  const sources = new Map([
    ['node:process', moduleOf({ default: process })],
    ['node:util', moduleOf({ types })],
    ['node:url', moduleOf({ pathToFileURL: () => assert.fail() })],
  ]);
  for (const name of ['issued-provider-cli', 'issued-provider-cli-invocation', 'api-credit-cli-execution-context',
    'api-credit-cli-invocation', 'api-credit-cli-arguments']) {
    const text = readFileSync(new URL('../src/' + name + '.js', import.meta.url), 'utf8');
    sources.set('./' + name + '.js', new vm.SourceTextModule(text, { context, importModuleDynamically }));
  }
  const entry = sources.get('./issued-provider-cli.js');
  await entry.link(name => sources.get(name));
  await entry.evaluate();
  const status = await entry.namespace.runIssuedProviderCli(vm.runInContext(JSON.stringify(argv), context));
  return { status, stderr, stdout, events };
}

test('provider help does not open package admission', async () => {
  const { status, stderr, stdout, events } = await invoke(['--help']);
  assert.deepEqual({ status, stderr, events }, { status: 0, stderr: '', events: [] });
  assert.match(stdout, /^Issued API-credit provider/);
});

const owned = [...run, '--store-request-fd', '7', '--store-reply-fd', '8'];
test('only an explicit Linux run can pass both owner descriptors through package admission', async () => {
  let args;
  const enter = value => { args = value; };
  assert.equal((await invoke(owned, { enter })).status, 0);
  assert.ok(Object.isFrozen(args));
  assert.deepEqual({ ...args }, { mode: 'RUN', profileFd: 3, tlsFd: 4, inputFd: 5, outputFd: 6, bootstrapMs: 1000,
    storeRequestFd: 7, storeReplyFd: 8 });
  args = null;
  assert.equal((await invoke(owned, { enter, opening: 'REFUSED' })).status, 4);
  assert.deepEqual((await invoke(owned, { enter, platform: 'darwin' })).events, []);
  assert.equal(args, null);
  await invoke(run, { enter });
  assert.ok(!Object.hasOwn(args, 'storeRequestFd') && !Object.hasOwn(args, 'storeReplyFd'));
});

const managedJournal = [...journal, '--journal-request-fd', '7', '--journal-reply-fd', '8'];
test('only explicit Linux journal setup can request the task-owned journal', async () => {
  let selected;
  const enter = args => { selected = args; };
  assert.equal((await invoke(managedJournal, { enter })).status, 0);
  assert.ok(Object.isFrozen(selected));
  assert.deepEqual({ ...selected }, { mode: 'INITIALIZE_JOURNAL', profileFd: 3, outputFd: 6, bootstrapMs: 1000,
    journalRequestFd: 7, journalReplyFd: 8 });
  selected = null;
  assert.equal((await invoke(managedJournal, { enter, opening: 'REFUSED' })).status, 4);
  assert.deepEqual((await invoke(managedJournal, { enter, platform: 'darwin' })).events, []);
  assert.equal(selected, null);
  assert.equal((await invoke(journal, { enter })).status, 0);
  assert.ok(!Object.hasOwn(selected, 'journalRequestFd') && !Object.hasOwn(selected, 'journalReplyFd'));
});

test('reject malformed, mixed and aliased journal descriptors before loading any adapter', async () => {
  for (const value of ['2', '3', '6', '7', '08', '8\n', '1024']) {
    await assert.rejects(invoke(managedJournal.with(9, value)), /ISSUED_PROVIDER_CLI_ARGUMENTS/);
  }
  for (const argv of [managedJournal.slice(0, 8), managedJournal.with(6, '--store-request-fd'),
    [...run, ...managedJournal.slice(6)], [...managedJournal, ...owned.slice(10)]]) {
    await assert.rejects(invoke(argv), /ISSUED_PROVIDER_CLI_ARGUMENTS/);
  }
});

test('provider refuses partial, aliased, noncanonical or journal owner options', async () => {
  for (const value of ['2', '3', '4', '5', '6', '7', '08', '8\n', '1024']) {
    await assert.rejects(invoke(owned.with(13, value)), /ISSUED_PROVIDER_CLI_ARGUMENTS/);
  }
  for (const argv of [owned.slice(0, 12), owned.with(10, '--store-reply-fd'), [...journal, ...owned.slice(10)]]) {
    await assert.rejects(invoke(argv));
  }
});

test('observer pair requires the managed provider and four distinct private descriptors', async () => {
  const argv = [...owned, '--observer-request-fd', '9', '--observer-reply-fd', '10'];
  let args;
  assert.equal((await invoke(argv, { enter(value) { args = value; } })).status, 0);
  assert.equal(args.observerRequestFd, 9);
  assert.equal(args.observerReplyFd, 10);
  assert.deepEqual((await invoke(argv, { platform: 'darwin' })).events, []);
  for (const bad of [[...run, ...argv.slice(14)], argv.slice(0, 16), argv.with(14, '--store-request-fd'),
    ...['3', '7', '8', '9', '010', '1024'].map(fd => argv.with(17, fd))]) {
    await assert.rejects(invoke(bad), /ISSUED_PROVIDER_CLI_ARGUMENTS/);
  }
});

test('only Linux managed startup accepts a dedicated revision pair after both store channels', async () => {
  const argv = [...owned, '--observer-request-fd', '9', '--observer-reply-fd', '10',
    '--revision-request-fd', '11', '--revision-reply-fd', '12'];
  let args;
  assert.equal((await invoke(argv, { enter(selected) { args = selected; } })).status, 0);
  assert.deepEqual([args.revisionRequestFd, args.revisionReplyFd], [11, 12]);
  assert.deepEqual((await invoke(argv, { platform: 'darwin' })).events, []);
  for (const bad of [[...owned, ...argv.slice(18)], argv.slice(0, 20), argv.with(18, '--journal-request-fd'),
    ...['6', '8', '10', '11', '012', '1024'].map(fd => argv.with(21, fd))]) {
    await assert.rejects(invoke(bad), /ISSUED_PROVIDER_CLI_ARGUMENTS/);
  }
});

async function revisions() {
  const setup = await observerChannel();
  Object.assign(setup.args, { revisionRequestFd: 11, revisionReplyFd: 12 });
  const { profile, digest, state } = setup;
  profile.control = { operationBudgetMs: 15 };
  profile.journal = { maxFileBytes: 4096 };
  const start = channel => channel.bindRevisions(profile, digest, () => {
    if (state.stopped) throw Error('stopped');
  });
  function openStores(channel) {
    const allocate = setup.bind(channel);
    state.respond = () => { state.reply += state.reply ? 'intake 9:21:31\n' : 'service 9:20:30\n'; };
    allocate('service', '/memory/service');
    allocate('intake', '/memory/intake');
    state.answerObserver = () => { state.observerReply = 'observer 9:22:32\n'; };
    channel.bindObserver(profile, digest, () => {})('/private/funding-observer-' + digest + '.sqlite');
  }
  state.answerRevision = () => { state.replies += 'revision 31:32:33\n'; };
  return { ...setup, start, openStores };
}

const first = { revision: 1, previous: 32n, previousDigest: 'a'.repeat(64), bytes: 1800, digest: 'c'.repeat(64) };
const staged = { ...first, candidate: 34n, candidateTime: 200n, previousTime: 123n };

test('a revision requires the registered initial trio and a complete store startup', async () => {
  for (const fault of ['alias', 'extra', 'zero', 'duplicate', 'wrong', 'early', 'silent']) {
    const { state, capture, start } = await revisions();
    if (fault === 'alias') {
      state.override = fd => fd === 12 ? { ino: 8n } : {};
      assert.throws(capture);
      continue;
    }
    const channel = capture();
    if (fault === 'early') {
      const owner = start(channel);
      assert.throws(() => owner.reserve(first));
    } else {
      state.answerRevision = () => {
        state.replies = { extra: 'revision 1:2:3\nx', zero: 'revision 01:2:3\n', duplicate: 'revision 1:1:2\n',
          wrong: 'journal 1:2:3\n', silent: '' }[fault];
      };
      assert.throws(() => start(channel));
    }
    assert.throws(() => start(channel));
    channel.close();
    assert.equal(state.requests.split('\n').length, 2);
    assert.equal(channel.completed(), false);
  }
});

test('a stale, inconsistent or late revision reply cannot authorize another exchange', async () => {
  for (const fault of ['reused', 'changed', 'oversize', 'wrong', 'forged', 'late', 'stopped', 'lost']) {
    const { state, capture, start, openStores } = await revisions();
    const channel = capture(), owner = start(channel);
    openStores(channel);
    state.answerRevision = () => { state.replies += fault === 'reused' ? 'reserve 1 32:123\n' : 'reserve 1 34:123\n'; };
    if (fault === 'reused') assert.throws(() => owner.reserve(first));
    else if (fault === 'oversize') assert.throws(() => owner.reserve({ ...first, bytes: 4097 }));
    else {
      assert.equal(owner.reserve(first), '34:123');
      if (fault === 'changed') state.replies = state.replies.replace('31:', '30:');
      if (fault === 'late') state.now += 15000000n;
      if (fault === 'stopped') state.stopped = true;
      state.answerRevision = () => {
        if (fault !== 'lost') state.replies += 'exchange 1 ' + first.previousDigest + '\n';
      };
      assert.throws(() => owner.exchange(fault === 'forged' ? { ...staged, bytes: 1799 } : staged));
    }
    const sent = state.requests;
    assert.throws(() => owner.exchange(staged));
    assert.throws(() => owner.reserve(first));
    assert.equal(state.requests, sent);
    assert.equal(sent.includes('exchange '), ['wrong', 'lost'].includes(fault));
    channel.close();
    assert.equal(channel.completed(), false);
  }
});

// Execute the actual channel with synthetic imports. No descriptor, timer,
// native pipe, package or database is acquired by this fixture.
async function storeChannel() {
  const digest = 'b'.repeat(64);
  const profile = { applicationMode: 'FRESH', serviceStore: { databasePath: '/memory/service' },
    intakeStore: { databasePath: '/memory/intake' } };
  const args = { mode: 'RUN', profileFd: 3, tlsFd: 4, inputFd: 5, outputFd: 6, bootstrapMs: 25,
    storeRequestFd: 7, storeReplyFd: 8 };
  const state = { requests: '', replies: '', sent: '', reply: '', observerSent: '', observerReply: '', closed: [], now: 0n, waits: 0 };
  const context = vm.createContext({ Atomics: { wait() {
    state.now += 5000000n;
    state.waits++;
    state.pause?.();
  } } });
  const process = { platform: 'linux', getuid: () => 7, hrtime: { bigint: () => state.now } };
  const ports = {
    fstatSync(fd) {
      const size = BigInt(({ 7: state.sent, 8: state.reply, 9: state.observerSent, 10: state.observerReply,
        11: state.requests, 12: state.replies })[fd]?.length ?? 0);
      return { dev: 9n, ino: BigInt(fd), uid: 7n, gid: 7n, mode: 0o600n, nlink: 1n, isFile: () => fd >= 7,
        size, ...state.override?.(fd) };
    },
    readSync(fd, bytes, offset, length, position) {
      if (fd === 12) return bytes.write(state.replies, 'latin1');
      if (fd === 10) {
        assert.deepEqual([offset, length, position], [0, state.observerReply.length, 0]);
        return bytes.write(state.observerReply, 'latin1');
      }
      assert.deepEqual([fd, offset, length, position], [8, 0, state.reply.length, 0]);
      return bytes.write(state.reply, 'latin1') - Number(!!state.shortRead);
    },
    writeSync(fd, bytes) {
      if (fd === 11) {
        state.requests += bytes.toString('ascii');
        state.answerRevision?.();
        return bytes.length;
      }
      if (fd === 9) {
        state.observerSent += bytes.toString('ascii');
        state.answerObserver?.();
        return bytes.length;
      }
      assert.equal(fd, 7);
      state.sent += bytes.toString('ascii');
      state.respond?.();
      return bytes.length - Number(!!state.shortWrite);
    },
    closeSync(fd) {
      state.closed.push(fd);
      if (state.closeFailure === fd) throw new Error('close failed');
    },
  };
  const imports = new Map([
    ['node:crypto', { createHash }], ['node:buffer', { Buffer }], ['node:fs', ports], ['node:process', { default: process }],
  ]);
  const source = readFileSync(new URL('../src/sqlite-store-owner-channel.js', import.meta.url), 'utf8');
  const entry = new vm.SourceTextModule(source, { context });
  await entry.link(name => {
    const values = imports.get(name);
    return new vm.SyntheticModule(Object.keys(values), function () {
      for (const [key, value] of Object.entries(values)) this.setExport(key, value);
    }, { context });
  });
  await entry.evaluate();
  const capture = () => entry.namespace.captureProviderStoreChannel(args);
  const bind = channel => channel.bind(profile, digest, () => { if (state.stopped) throw Error('stopped'); });
  const spending = () => entry.namespace.captureSpendingStoreChannel({ ...args, keyFd: 4 });
  return { capture, spending, bind, args, state, profile, digest };
}

async function observerChannel() {
  const setup = await storeChannel();
  setup.profile.funding = { intake: { observerRoot: '/private' } };
  Object.assign(setup.args, { observerRequestFd: 9, observerReplyFd: 10 });
  return setup;
}

test('observer request starts its own deadline after intake and sends only the profile and name digest', async () => {
  const { capture, bind, state, profile, digest } = await observerChannel();
  const channel = capture(), allocate = bind(channel);
  const observer = channel.bindObserver(profile, digest, () => {});
  const name = 'funding-observer-' + 'a'.repeat(64) + '.sqlite';
  const path = '/private/' + name;
  assert.throws(() => observer(path));
  state.respond = () => { state.reply += state.reply ? 'intake 9:21:31\n' : 'service 9:20:30\n'; };
  allocate('service', '/memory/service');
  allocate('intake', '/memory/intake');
  assert.deepEqual(state.closed, [7, 8]);
  assert.equal(channel.completed(), false);
  state.now += 1000000000n;
  for (const wrong of ['/other/' + name, '/private/../' + name, path + '-wal']) assert.throws(() => observer(wrong));
  assert.equal(state.observerSent, '');
  state.answerObserver = () => { state.observerReply = 'observer 9:22:32\n'; };
  assert.equal(observer(path), '9:22:32');
  assert.throws(() => observer(path));
  assert.equal(state.observerSent, 'observer ' + createHash('sha256').update(digest + '\n' + name).digest('hex') + '\n');
  assert.equal(channel.completed(), true);
  channel.close();
  assert.deepEqual(state.closed, [7, 8, 9, 10]);
});

test('observer cannot share an inode, accept another role or retry after silence', async () => {
  for (const fault of ['alias', 'role', 'timeout']) {
    const { capture, bind, state, profile, digest } = await observerChannel();
    if (fault === 'alias') {
      state.override = fd => fd === 10 ? { ino: 7n } : {};
      assert.throws(capture);
      continue;
    }
    const channel = capture(), allocate = bind(channel);
    const observer = channel.bindObserver(profile, digest, () => {});
    const path = '/private/funding-observer-' + 'a'.repeat(64) + '.sqlite';
    state.respond = () => { state.reply += state.reply ? 'intake 9:21:31\n' : 'service 9:20:30\n'; };
    allocate('service', '/memory/service');
    allocate('intake', '/memory/intake');
    if (fault === 'role') state.answerObserver = () => { state.observerReply = 'spending 9:22:32\n'; };
    assert.throws(() => observer(path));
    assert.throws(() => observer(path));
    assert.equal(state.observerSent.length, 74);
    channel.close();
    assert.equal(channel.completed(), false);
    assert.deepEqual(state.closed, [7, 8, 9, 10]);
  }
});

test('owner channel preserves ordered role and profile requests and closes after the second receipt', async () => {
  const { capture, bind, state, digest } = await storeChannel();
  const channel = capture(), allocate = bind(channel);
  assert.throws(() => bind(channel));
  assert.equal(state.sent, '');
  state.respond = () => { state.reply = 'service 9:20:'; };
  state.pause = () => { state.reply += '30\n'; };
  assert.equal(allocate('service', '/memory/service'), '9:20:30');
  assert.deepEqual(state.closed, []);
  assert.equal(channel.completed(), false);
  state.respond = () => { state.reply += 'intake 9:21:31\n'; };
  assert.equal(allocate('intake', '/memory/intake'), '9:21:31');
  assert.equal(channel.completed(), true);
  assert.throws(() => allocate('intake', '/memory/intake'));
  channel.close();
  assert.deepEqual(state.closed, [7, 8]);
  assert.equal(state.sent, 'service ' + digest + '\nintake ' + digest + '\n');
  assert.equal(state.waits, 1);
});

test('owner channel excludes foreign, shared, nonempty and aliased regular files', async () => {
  const { capture, state, profile, bind } = await storeChannel();
  for (const attrs of [{ uid: 1n }, { mode: 0o640n }, { nlink: 2n }, { size: 1n }, { ino: 7n },
    { ino: 1n }, { dev: 5n }, { isFile: () => false }]) {
    state.override = fd => fd === 8 ? attrs : {};
    assert.throws(capture);
  }
  state.override = null;
  profile.applicationMode = 'RECORDED';
  assert.throws(() => bind(capture()));
  assert.equal(state.sent, '');
});

test('a wrong store, loss of readiness or an expired budget cannot initiate another request', async () => {
  for (const fault of ['order', 'path', 'guard', 'timeout', 'shortWrite']) {
    const { capture, state, bind } = await storeChannel();
    const channel = capture(), allocate = bind(channel);
    state.shortWrite = fault === 'shortWrite';
    state.stopped = fault === 'guard';
    assert.throws(() => allocate(fault === 'order' ? 'intake' : 'service', fault === 'path' ? '/other' : '/memory/service'));
    const before = state.sent;
    assert.equal(before.length, ['timeout', 'shortWrite'].includes(fault) ? 73 : 0);
    assert.equal(state.waits, fault === 'timeout' ? 5 : 0);
    assert.throws(() => allocate('service', '/memory/service'));
    assert.equal(state.sent, before);
    channel.close();
    assert.deepEqual(state.closed, [7, 8]);
    assert.equal(channel.completed(), false);
  }
});

test('the owner channel refuses an early, malformed, short, changed or extra reply', async () => {
  const good = 'service 9:20:30\n';
  for (const message of ['intake 9:20:30\n', good + 'x', good + good, 'service 1:2\n', 'x'.repeat(145), 'early', 'short']) {
    const { capture, state, bind } = await storeChannel();
    const channel = capture(), allocate = bind(channel);
    if (message === 'early') state.reply = good;
    state.shortRead = message === 'short';
    state.respond = () => { state.reply = state.shortRead ? good : message; };
    assert.throws(() => allocate('service', '/memory/service'));
    if (message === 'early') assert.equal(state.sent, '');
    channel.close();
  }
  const { capture, state, bind } = await storeChannel();
  const channel = capture(), allocate = bind(channel);
  state.respond = () => { state.reply = good; };
  allocate('service', '/memory/service');
  state.reply = 'service 9:20:31\n';
  assert.throws(() => allocate('intake', '/memory/intake'));
  assert.equal(state.sent.length, 73);
  channel.close();
});

test('uncertain close or a replaced descriptor prevents intake completion without a second close', async () => {
  for (const fault of ['close', 'changed']) {
    const { capture, state, bind } = await storeChannel();
    const channel = capture(), allocate = bind(channel);
    state.respond = () => { state.reply = 'service 9:20:30\n'; };
    allocate('service', '/memory/service');
    state.respond = () => { state.reply += 'intake 9:21:31\n'; };
    if (fault === 'close') state.closeFailure = 7;
    else state.override = fd => fd === 7 ? { ino: 44n } : {};
    assert.throws(() => allocate('intake', '/memory/intake'));
    if (fault === 'changed') assert.throws(() => channel.close());
    channel.close();
    assert.deepEqual(state.closed, fault === 'close' ? [7, 8] : [8]);
    assert.equal(channel.completed(), false);
  }
});

for (const [argv, mode, target, success] of [
  [run, 'RUN', 'operator', 'ISSUED_PROVIDER_CLOSED\n'],
  [journal, 'INITIALIZE_JOURNAL', 'journal', 'ISSUED_PROVIDER_JOURNAL_INITIALIZED\n'],
]) {
  const opened = ['admission', 'open'];
  const checked = [...opened, 'state-1'];
  const loaded = [...checked, target, 'state-2'];
  const entered = [...loaded, 'enter-' + mode];
  const returned = [...entered, 'return-' + mode, 'state-3'];
  const stop = (stderr, events) => ({ status: 4, stderr, stdout: '', events });

  test(mode + ' reserves package refusal for an explicit refusal', async () => {
    assert.deepEqual(await invoke(argv, { opening: 'REFUSED' }), stop('ISSUED_PROVIDER_PACKAGES_REFUSED\n', opened));
    for (const opening of ['UNKNOWN', null, 'unexpected']) {
      assert.deepEqual(await invoke(argv, { opening }), stop(unknown, opened));
    }
    assert.deepEqual(await invoke(argv, { fault: 'admission' }), stop(unknown, ['admission']));
    assert.deepEqual(await invoke(argv, { fault: 'open' }), stop(unknown, opened));
  });

  test(mode + ' requires live readiness before loading the launcher and before entry', async () => {
    for (const state of ['UNKNOWN', 'REFUSED']) {
      assert.deepEqual(await invoke(argv, { states: [state] }), stop(unknown, checked));
      assert.deepEqual(await invoke(argv, { states: ['READY', state] }), stop(unknown, loaded));
    }
    assert.deepEqual(await invoke(argv, { fault: 'state-1' }), stop(unknown, checked));
    assert.deepEqual(await invoke(argv, { fault: 'state-2' }), stop(unknown, loaded));
  });

  test(mode + ' withholds the result if admission is lost after entry', async () => {
    const outcomes = [{ exitCode: 0 }];
    if (mode === 'RUN') {
      outcomes.push({ exitCode: 1 }, { exitCode: 4, status: 'HELD', publicProfileDecodeFailed: true });
    }
    for (const result of outcomes) {
      for (const state of ['UNKNOWN', 'REFUSED', undefined]) {
        assert.deepEqual(await invoke(argv, { result, states: ['READY', 'READY', state] }), stop(held, returned));
      }
      assert.deepEqual(await invoke(argv, { result, fault: 'state-3' }), stop(held, returned));
    }
  });

  test(mode + ' passes the state reader once and preserves launcher outcomes', async () => {
    assert.deepEqual(await invoke(argv), { status: 0, stderr: success, stdout: '', events: returned });
    assert.deepEqual(await invoke(argv, { fault: target }), stop(held, [...checked, target]));
    assert.deepEqual(await invoke(argv, { fault: 'enter-' + mode }), stop(held, entered));
    assert.deepEqual(await invoke(argv, { fault: 'return-' + mode }), stop(held, [...entered, 'return-' + mode]));
    assert.deepEqual(await invoke(argv, { result: { exitCode: 4, status: 'HELD' } }), stop(held, returned));
    if (mode === 'RUN') {
      assert.deepEqual(await invoke(argv, { result: { exitCode: 1 } }),
        { status: 1, stderr: 'ISSUED_PROVIDER_INPUT_REFUSED\n', stdout: '', events: returned });
      const result = { exitCode: 4, status: 'HELD', publicProfileDecodeFailed: true };
      assert.deepEqual(await invoke(argv, { result }), stop('ISSUED_PROVIDER_PUBLIC_PROFILE_DECODE_FAILED\n' + held, returned));
    }
  });
}

test('only an explicit Linux buyer run accepts two distinct spending descriptors', () => {
  const command = [...run.with(2, '--key-fd'), '--spending-request-fd', '7', '--spending-reply-fd', '8'];
  const parse = (args, platform = 'linux') => captureApiCreditCliInvocation(args, '24.19.0', 'node', platform, 'x64');
  assert.deepEqual(parse(command), { ...parse(command.slice(0, 10)), storeRequestFd: 7, storeReplyFd: 8 });
  assert.deepEqual(parse(command, 'darwin'), { mode: 'RUNTIME_REFUSED' });
  for (const raw of ['7', '08', '3', '4', '5', '6', '1024', '2', '8\n', 'Infinity']) {
    assert.throws(() => parse(command.with(13, raw)));
  }
  for (const args of [command.slice(0, 12), command.with(10, '--store-request-fd'),
    [...journal, ...command.slice(10)]]) assert.throws(() => parse(args));
});

test('spending uses one request bound to the buyer profile and closes before returning', async () => {
  const { spending, digest, state } = await storeChannel();
  const channel = spending(), path = '/memory/spending';
  const allocate = channel.bind({ storageProfile: { mode: 'CREATE_NEW', databasePath: path } }, digest, () => {});
  state.respond = () => { state.reply = 'spending 9:43:'; };
  state.pause = () => { state.reply += '201\n'; };
  assert.equal(allocate(path), '9:43:201');
  assert.equal(channel.completed(), true);
  assert.equal(state.sent, 'spending ' + digest + '\n');
  assert.deepEqual(state.closed, [7, 8]);
  assert.throws(() => allocate(path));
});

test('spending refuses another role, changed path, existing profile or expired opening', async () => {
  for (const fault of ['role', 'path', 'existing', 'expired', 'extra']) {
    const { spending, state, digest } = await storeChannel();
    const channel = spending(), path = '/memory/spending';
    const storageProfile = { mode: fault === 'existing' ? 'OPEN_EXISTING' : 'CREATE_NEW', databasePath: path };
    state.respond = () => {
      state.reply = (fault === 'role' ? 'service' : 'spending') + ' 9:43:201\n' + (fault === 'extra' ? 'x' : '');
    };
    const current = () => { if (fault === 'expired') throw Error('stopped'); };
    assert.throws(() => channel.bind({ storageProfile }, digest, current)(fault === 'path' ? '/other' : path));
    assert.equal(channel.completed(), false);
    if (!['role', 'extra'].includes(fault)) assert.equal(state.sent, '');
    channel.close();
  }
});
