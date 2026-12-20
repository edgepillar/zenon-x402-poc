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

async function invoke(argv, { opening = 'READY', states = ['READY', 'READY'], fault, result = { exitCode: 0 } } = {}) {
  const context = vm.createContext();
  const events = [];
  let stderr = '', stdout = '';
  const process = vm.runInContext("({ argv: [], execArgv: [], versions: {node:'24.19.0'}, release: {name:'node'}, " +
    "platform:'linux', arch:'x64', env:{} })", context);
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
