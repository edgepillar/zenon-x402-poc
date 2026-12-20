// Run the CLI and its argument parsers with a memory process and synthetic
// imports. No native admission, descriptor, journal or operator is available.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { types } from 'node:util';
import * as vm from 'node:vm';

const run = ['--profile-fd', '3', '--tls-fd', '4', '--input-fd', '5', '--output-fd', '6', '--bootstrap-ms', '1000'];
const journal = ['--initialize-journal-fd', '3', '--output-fd', '6', '--bootstrap-ms', '1000'];
const held = 'ISSUED_PROVIDER_HELD\n';
const unknown = 'ISSUED_PROVIDER_PACKAGES_UNKNOWN\n' + held;

async function invoke(argv, { opening = 'READY', states = ['READY', 'READY'], fault, result = { exitCode: 0 },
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
  const launcher = (args, state) => {
    observe('enter-' + args.mode);
    assert.equal(state, readState);
    enter?.(args);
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

test('provider refuses partial, aliased, noncanonical or journal owner options', async () => {
  for (const value of ['2', '3', '4', '5', '6', '7', '08', '8\n', '1024']) {
    await assert.rejects(invoke(owned.with(13, value)), /ISSUED_PROVIDER_CLI_ARGUMENTS/);
  }
  for (const argv of [owned.slice(0, 12), owned.with(10, '--store-reply-fd'), [...journal, ...owned.slice(10)]]) {
    await assert.rejects(invoke(argv));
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
  const state = { sent: '', reply: '', closed: [], now: 0n, waits: 0 };
  const context = vm.createContext({ Atomics: { wait() {
    state.now += 5000000n;
    state.waits++;
    state.pause?.();
  } } });
  const process = { platform: 'linux', getuid: () => 7, hrtime: { bigint: () => state.now } };
  const ports = {
    fstatSync(fd) {
      const size = BigInt(fd === 7 ? state.sent.length : state.reply.length);
      return { dev: 9n, ino: BigInt(fd), uid: 7n, gid: 7n, mode: 0o600n, nlink: 1n, isFile: () => fd >= 7,
        size, ...state.override?.(fd) };
    },
    readSync(fd, bytes, offset, length, position) {
      assert.deepEqual([fd, offset, length, position], [8, 0, state.reply.length, 0]);
      return bytes.write(state.reply, 'latin1') - Number(!!state.shortRead);
    },
    writeSync(fd, bytes) {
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
  const unexpected = () => assert.fail('unexpected native dependency');
  const imports = new Map([
    ['node:buffer', { Buffer }], ['node:fs', ports], ['node:net', { Socket: unexpected }],
    ['node:process', { default: process }], ['node:stream', { Readable: class {}, Writable: class {} }],
    ['node:timers', { setTimeout: unexpected, clearTimeout: unexpected }], ['node:util', { types }],
    ['./buyer-owned-pipe-streams.js', { createBuyerOwnedPipeStreams: unexpected }],
  ]);
  const source = readFileSync(new URL('../src/issued-provider-native-pipes.js', import.meta.url), 'utf8');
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
  return { capture, bind, args, state, profile, digest };
}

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

  test(mode + ' passes the state reader once and preserves launcher outcomes', async () => {
    assert.deepEqual(await invoke(argv), { status: 0, stderr: success, stdout: '', events: entered });
    assert.deepEqual(await invoke(argv, { fault: target }), stop(held, [...checked, target]));
    assert.deepEqual(await invoke(argv, { fault: 'enter-' + mode }), stop(held, entered));
    assert.deepEqual(await invoke(argv, { result: { exitCode: 4, status: 'HELD' } }), stop(held, entered));
    if (mode === 'RUN') {
      const result = { exitCode: 4, status: 'HELD', publicProfileDecodeFailed: true };
      assert.deepEqual(await invoke(argv, { result }), stop('ISSUED_PROVIDER_PUBLIC_PROFILE_DECODE_FAILED\n' + held, entered));
    }
  });
}
