// Build the real graphs in memory. No VM module is evaluated.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compareExistingLinks, linkApplicationSources, linkPackageModules, linkProbeSources, linkRpcSources,
  linkSuiteSources, managedLinkLine, preflightLinkedCatalog }
  from './full-package-smoke.mjs';

const read = path => {
  assert.ok(!path.startsWith('node_modules/'));
  return readFileSync(new URL('../' + path, import.meta.url));
};
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function managedHost() {
  return {
    platform: 'linux', versions: { node: '24.19.0' }, env: { SPV_TASK_SCRATCH: '/managed' },
    stdin: [Buffer.from('li'), Buffer.from('nk\n')], permission: { has: () => false },
    execArgv: [
      '--no-addons', '--no-experimental-sqlite', '--experimental-import-meta-resolve',
      '--experimental-vm-modules', '--disable-warning=ExperimentalWarning', '--permission',
      '--allow-fs-read=src', '--allow-fs-read=qualification',
      '--allow-fs-read=scripts/x402-runtime-dependency-contract.mjs', '--allow-fs-read=node_modules',
      '--allow-fs-read=package.json', '--allow-fs-read=package-lock.json',
    ],
  };
}

const linked = {
  status: 'SELECTED_PACKAGE_SOURCES_LINKED', applicationsExecuted: 0, packagesEvaluated: 0,
  sourceGuards: {
    buyer: { rows: 587, absentScopes: 69, resolvedEdges: 9 },
    provider: { rows: 513, absentScopes: 69, resolvedEdges: 4 },
  },
  buyer: { packageImports: 5, deferredPackageImports: 4 }, provider: { packageImports: 1, deferredPackageImports: 3 },
  rpc: { packageImports: 1 }, probes: { packageImports: 0, deferredPackageImports: 3 },
  moduleAdmission: 'NOT_ESTABLISHED', packages: { modules: 168, commonjs: 157, json: 79 },
  packageRowsSha256: 'c0d46a22c2122e1a7dda5e5f5bc46d1316b9b464efae67029160f8d124ce6623',
  requires: { sha256: '8915ac310279fcf84916463b3844766b977a03e72c57afb7ee9b531adb30d0e8' },
};

const existing = { ...linked, suites: { official: { packageImports: 10 }, funding: { packageImports: 4 } } };
function catalogFixture() {
  const root = new URL('file:///packages%20only/');
  const parent = 'src/entry.js', path = 'node_modules/example/dist/index.js';
  const specifier = 'example', parentURL = new URL(parent, root).href;
  const target = new URL(path, root).href;
  const data = new Map([
    ['package.json', Buffer.from('{}')], [parent, Buffer.from('import "example"')],
    ['node_modules/example/package.json', Buffer.from('{"type":"module"}')],
    [path, Buffer.from('throw Error("unexpected execution")')],
  ]);
  const rows = Array.from(data, ([path, bytes]) => ({
    path, bytes: bytes.length, sha256: hash(bytes), format: path.endsWith('.json') ? 'json' : 'module',
  }));
  const manifest = { version: 1, rows, edges: [{ parent, specifier, path }] };
  const scopes = [], reads = [], stages = [];
  const ports = {
    root,
    source(name, expected) {
      const bytes = data.get(name);
      assert.equal(bytes.length, expected);
      reads.push(name);
      return bytes;
    },
    metadata(url, options) {
      assert.deepEqual(options, { throwIfNoEntry: false });
      scopes.push(url.href);
    },
    resolve(name, from) {
      assert.deepEqual([name, from], [specifier, parentURL]);
      return target;
    },
  };
  return { manifest, data, path, parent, parentURL, specifier, target, scopes, reads, stages, ports,
    start: () => preflightLinkedCatalog('buyer', manifest, ports, stage => stages.push(stage)) };
}

test('the unmodified catalog preflights every row and checks the actual caller resolution', () => {
  const f = catalogFixture();
  const caller = f.start();
  assert.deepEqual(f.reads, [...f.data.keys()]);
  assert.equal(caller.lookup(f.specifier, f.parentURL), f.target);
  assert.deepEqual(f.reads.slice(-2), [f.parent, f.path]);
  assert.deepEqual(caller.finish(), { rows: 4, absentScopes: 3, resolvedEdges: 1 });
  const expected = [new URL('node_modules/example/dist/package.json', f.ports.root).href,
    new URL('node_modules/package.json', f.ports.root).href, new URL('../src/package.json', import.meta.url).href];
  assert.deepEqual(f.scopes, [...expected, ...expected]);
});

test('a source guard rejects invalid catalog data and changed local or installed bytes', () => {
  const extra = catalogFixture();
  extra.manifest.unselected = true;
  assert.throws(extra.start);
  assert.deepEqual(extra.reads, []);
  for (const path of catalogFixture().data.keys()) {
    const f = catalogFixture();
    f.data.get(path)[0] ^= 1;
    assert.throws(f.start, /API_CREDIT_MODULE_SOURCE_REFUSED/);
    assert.equal(f.stages.at(-1), 'buyer-guard-row-' + f.reads.length);
    assert.equal(f.reads.at(-1), path);
  }
});

test('unexpected scope entries and unreadable scopes stop the guard before resolution', () => {
  for (const index of [1, 2, 3]) {
    for (const failure of ['present', 'unreadable']) {
      const f = catalogFixture();
      let i = 0;
      f.ports.metadata = () => {
        if (++i !== index) return;
        if (failure === 'unreadable') throw new Error('metadata unavailable');
        return { isSymbolicLink: () => true };
      };
      assert.throws(f.start);
      assert.equal(f.stages.at(-1), 'buyer-guard-before-scope-' + index);
      assert.deepEqual(f.reads, []);
    }
  }
});

test('a new package scope between resolution and completion prevents a source result', () => {
  const f = catalogFixture();
  let visible = false;
  f.ports.metadata = url => visible && url.href.endsWith('dist/package.json') ? {} : undefined;
  const caller = f.start();
  caller.lookup(f.specifier, f.parentURL);
  visible = true;
  assert.throws(() => caller.finish());
  assert.equal(f.stages.at(-1), 'buyer-guard-after-scope-1');
});

test('every declared edge needs its own parent and target before completion', () => {
  const f = catalogFixture();
  const caller = f.start();
  assert.throws(() => caller.lookup(f.specifier, f.target));
  assert.throws(() => caller.finish());
  caller.lookup(f.specifier, f.parentURL);
  assert.throws(() => caller.lookup(f.specifier, f.parentURL));
  const other = catalogFixture();
  other.ports.resolve = () => other.parentURL;
  const wrong = other.start();
  assert.throws(() => wrong.lookup(other.specifier, other.parentURL), /API_CREDIT_MODULE_SOURCE_REFUSED/);
  assert.throws(() => wrong.finish());
});

function existingTree() {
  const runtime = { ...managedHost(), env: {}, versions: { node: '24.22.3' } };
  const info = { isDirectory: () => true, dev: 1n, ino: 2n, ctimeNs: 3n };
  const calls = [];
  const ports = {
    runtime, physical: path => path,
    metadata(path, options) {
      assert.deepEqual(options, { bigint: true });
      calls.push(path);
      return info;
    },
    async link(mark, withSuites, root) {
      calls.push([root.href, withSuites]);
      return existing;
    },
  };
  return { calls, info, ports, run: (tree = '/checkout') => compareExistingLinks(tree, () => {}, ports) };
}

test('compare both suite graphs with one physical installation and report only source evidence', async () => {
  const { run, calls } = existingTree();
  const result = await run('/previous #1');
  assert.deepEqual(calls, ['/previous #1/node_modules', ['file:///previous%20%231/', true], '/previous #1/node_modules']);
  assert.deepEqual(result, { ...existing, status: 'EXISTING_PACKAGE_SOURCES_LINKED',
    nodeVersion: '24.22.3', testsExecuted: 0, freshInstall: 'NOT_ESTABLISHED' });
});

test('the comparison rejects ambiguous roots, runtime selections and missing controls before reading files', async () => {
  const { run, calls, ports } = existingTree();
  for (const tree of ['relative', '/', '/tmp/../other', '/tmp/', '//tmp']) await assert.rejects(run(tree));
  const runtime = ports.runtime;
  for (const change of [
    { env: { X402_PACKAGE_INPUTS: '{}' } }, { env: { X402_PACKAGE_SMOKE: 'hosted' } },
    { env: { SPV_TASK_SCRATCH: '/managed' } }, { execArgv: runtime.execArgv.slice(1) },
    ...['child', 'fs.write'].map(name => ({ permission: { has: value => name === value } })),
  ]) {
    ports.runtime = { ...runtime, ...change };
    await assert.rejects(run());
  }
  assert.deepEqual(calls, []);
});

test('the comparison refuses aliases, nondirectories and replacements during linking', async () => {
  const { run, calls, ports } = existingTree();
  ports.physical = () => '/elsewhere/node_modules';
  await assert.rejects(run());
  assert.deepEqual(calls, []);
  ports.physical = path => path;
  ports.metadata = () => ({ isDirectory: () => false });
  await assert.rejects(run());
  assert.deepEqual(calls, []);
  for (const field of ['dev', 'ino', 'ctimeNs']) {
    const tree = existingTree();
    tree.ports.link = async () => { tree.info[field]++; return existing; };
    await assert.rejects(tree.run());
    assert.equal(tree.calls.length, 2);
  }
});

test('a missing package, incomplete links or runtime result cannot produce a comparison', async () => {
  const { run, ports } = existingTree();
  ports.link = async () => { throw Error('missing package'); };
  await assert.rejects(run(), /missing package/);
  for (const change of [{ suites: undefined }, { suites: { ...existing.suites, funding: { packageImports: 3 } } },
    { suites: { ...existing.suites, official: { packageImports: 9 } } }, { requires: { sha256: '' } },
    { packageRowsSha256: '' }, { moduleAdmission: 'READY' }, { applicationsExecuted: 1 }, { packagesEvaluated: 1 },
    { sourceGuards: { ...existing.sourceGuards, buyer: existing.sourceGuards.provider } }]) {
    ports.link = async () => ({ ...existing, ...change });
    await assert.rejects(run());
  }
});

test('managed linker reads one request through EOF and emits only the fixed source receipt', async () => {
  let calls = 0, ended = false;
  const input = managedHost();
  const chunks = input.stdin;
  input.stdin = (async function* () { yield* chunks; ended = true; })();
  const line = await managedLinkLine(input, async (...args) => {
    calls++;
    assert.ok(ended);
    assert.deepEqual(args, []);
    return linked;
  });
  assert.equal(calls, 1);
  assert.equal(line, '{"applicationsExecuted":0,"moduleAdmission":"NOT_ESTABLISHED","nodeVersion":"24.19.0",'
    + '"packageFiles":404,"packagesEvaluated":0,"status":"SELECTED_PACKAGE_SOURCES_LINKED"}\n');
});

test('managed linker rejects mismatched roles, hosts, permissions and dispatch inputs before linking', async () => {
  let calls = 0;
  for (const change of [
    { stdin: [] }, { stdin: [Buffer.from('link')] }, { stdin: [Buffer.from('link\n\n')] },
    { stdin: [Buffer.from('buyer\n')] }, { stdin: Object.assign(managedHost().stdin, { isTTY: true }) },
    { platform: 'darwin' }, { versions: { node: '24.18.0' } }, { env: {} },
    { env: { SPV_TASK_SCRATCH: '/managed', X402_PACKAGE_SMOKE: 'hosted' } },
    { env: { SPV_TASK_SCRATCH: '/managed', X402_PACKAGE_INPUTS: '{}' } },
    { execArgv: managedHost().execArgv.slice(1) }, { execArgv: [...managedHost().execArgv, '--allow-fs-read=test'] },
    ...['child', 'fs.write'].map(name => ({ permission: { has: value => name === value } })),
  ]) {
    await assert.rejects(managedLinkLine({ ...managedHost(), ...change }, () => { calls++; return linked; }));
  }
  assert.equal(calls, 0);
});

test('managed linker refuses incomplete, evaluated or suite results and propagates a link failure', async () => {
  for (const change of [
    { status: 'APPLICATION_SOURCES_LINKED' }, { packageRowsSha256: '' }, { requires: { sha256: '' } },
    { packages: { modules: 167, commonjs: 158, json: 79 } }, { applicationsExecuted: 1 },
    { packagesEvaluated: 1 }, { moduleAdmission: 'READY' }, { suites: {} },
    { probes: { packageImports: 0, deferredPackageImports: 2 } }, { rpc: {} }, { buyer: {} }, { provider: {} },
    { sourceGuards: undefined }, { sourceGuards: { buyer: linked.sourceGuards.buyer } },
  ]) {
    await assert.rejects(managedLinkLine(managedHost(), () => ({ ...linked, ...change })));
  }
  await assert.rejects(managedLinkLine(managedHost(), async () => { throw new Error('link failed'); }), /link failed/);
});

// Change one member and its declaring pins together. A refusal must come
// from the linker, not from a stale source or catalog digest.
function changed(path, extra) {
  const text = read(path).toString();
  const updated = typeof extra === 'function' ? extra(text) : text + '\n' + extra + '\n';
  assert.notEqual(updated, text);
  const bytes = Buffer.from(updated);
  const files = new Map([[path, bytes]]);
  // The payment module belongs to both roles. Repin every declaring catalog.
  for (const role of ['api-credit', 'issued-provider']) {
    const catalog = 'src/' + role + '-module-catalog.json';
    const admission = 'src/' + role + '-native-package-admission.js';
    const original = read(catalog);
    const selected = JSON.parse(original);
    const row = selected.rows.find(item => item.path === path);
    if (!row) continue;
    Object.assign(row, { bytes: bytes.length, sha256: hash(bytes) });
    const raw = Buffer.from(JSON.stringify(selected));
    const guard = read(admission).toString().replace('CATALOG_BYTES = ' + original.length, 'CATALOG_BYTES = ' + raw.length)
      .replace(hash(original), hash(raw));
    files.set(catalog, raw);
    files.set(admission, Buffer.from(guard));
  }
  assert.ok(files.size > 1);
  return name => files.get(name) ?? read(name);
}

const buyer = 'src/api-credit-cli.js', provider = 'src/issued-provider-cli.js';
async function refused(path, extra, expected) {
  let stage;
  await assert.rejects(linkApplicationSources(changed(path, extra), value => { stage = value; }));
  assert.match(stage, expected);
}

test('link both full role catalogs once from the selected bytes without installed packages', async () => {
  const counts = new Map();
  const result = await linkApplicationSources(path => {
    counts.set(path, (counts.get(path) ?? 0) + 1);
    return read(path);
  });
  assert.deepEqual(result, {
    status: 'APPLICATION_SOURCES_LINKED',
    buyer: { modules: 182, relativeImports: 487, builtinImports: 341, packageImports: 5,
      deferredPackageImports: 4, deferredLocalImports: 25 },
    provider: { modules: 108, relativeImports: 325, builtinImports: 220, packageImports: 1,
      deferredPackageImports: 3, deferredLocalImports: 3 },
    rpc: { modules: 72, relativeImports: 178, builtinImports: 127, packageImports: 1 },
    probes: { modules: 135, relativeImports: 426, builtinImports: 278, packageImports: 0,
      deferredPackageImports: 3, deferredBuiltinImports: 1, deferredLocalImports: 8 },
    installedFilesChecked: 0, applicationsExecuted: 0,
  });
  for (const path of [buyer, provider, 'src/zenon/native-api-credit-operator-key.js']) assert.equal(counts.get(path), 1);
  assert.equal(counts.get('src/zenon-payment.js'), 2);
  for (const path of ['src/api-credit-native-package-admission.js', 'src/issued-provider-native-package-admission.js',
    'src/api-credit-module-source-guard.js']) assert.equal(counts.get(path), 1);
  assert.equal(counts.get('qualification/api-credit-linux-rpc-server.mjs'), 1);
  assert.equal(counts.get('qualification/api-credit-linux-rpc-fixture.mjs'), 1);
  assert.ok([...counts.keys()].every(path => !path.startsWith('test/')));
  for (const entry of ['acceptance-preflight', 'payer-setup', 'observer-preparation', 'negative-probe', 'ledger-probe']) {
    assert.equal(counts.get('qualification/api-credit-linux-' + entry + '.mjs'), 1);
  }
});

test('RPC linking requires the server, fixture and selected wrapper without starting a listener', async () => {
  const server = 'qualification/api-credit-linux-rpc-server.mjs';
  const fixture = 'qualification/api-credit-linux-rpc-fixture.mjs';
  const wrapper = '../node_modules/ws/wrapper.mjs';
  for (const [path, find, replacement, expected] of [
    [server, wrapper, '../node_modules/other/wrapper.mjs', 'rpc-resolve-1'],
    [server, wrapper, 'ws', 'rpc-resolve-1'],
    [server, 'WebSocketServer', 'MissingServer', 'rpc-link-1'],
    [fixture, 'sha256Hex', 'absent', 'rpc-link-1'],
    [server, "import { WebSocketServer } from '" + wrapper + "';", '', 'rpc-inputs'],
  ]) {
    const updated = read(path).toString().replace(find, replacement);
    assert.notEqual(updated, read(path).toString());
    let stage;
    await assert.rejects(linkApplicationSources(name => name === path ? Buffer.from(updated) : read(name),
      value => { stage = value; }));
    assert.equal(stage, expected);
  }
});

function selectedSources() {
  const selected = {};
  for (const [role, catalog] of [['buyer', 'api-credit'], ['provider', 'issued-provider']]) {
    const { rows, edges } = JSON.parse(read('src/' + catalog + '-module-catalog.json'));
    selected[role] = { edges, modules: new Map(rows.filter(row => row.path.startsWith('src/'))
      .map(row => [row.path, read(row.path).toString()])) };
  }
  return selected;
}

test('the RPC entry binds the selected ESM wrapper without evaluating it or a same-name substitute', async () => {
  const path = 'node_modules/ws/wrapper.mjs';
  const selected = selectedSources();
  for (const name of ['WebSocketServer', 'OtherServer']) {
    const graph = packageGraph({}, [
      [path, ['module', 'export class ' + name + ' {} throw Error();']],
      ['node_modules/other/wrapper.mjs', ['module', 'export class WebSocketServer {}']],
    ]);
    const packages = await graph.run();
    let stage;
    const linking = linkRpcSources(selected, read, value => { stage = value; }, packages);
    if (name === 'WebSocketServer') assert.equal((await linking).modules, 72);
    else {
      await assert.rejects(linking, { name: 'SyntaxError' });
      assert.equal(stage, 'rpc-link-1');
    }
    assert.equal(packages.modules.get(path).status, 'linked');
  }
});

const linux = name => 'qualification/api-credit-linux-' + name + '.mjs';

async function refuseProbe(path, before, after, expected) {
  const original = read(path).toString();
  const replacement = original.replace(before, after);
  assert.notEqual(original, replacement);
  let stage;
  await assert.rejects(linkProbeSources(selectedSources(),
    name => name === path ? Buffer.from(replacement) : read(name), value => { stage = value; }));
  assert.match(stage, expected);
}

test('G1 helper entries and their deferred store bodies link without evaluation', async () => {
  const selected = selectedSources();
  const store = 'src/service-credit-zenon-funding-post-v1-payer-recovery-sqlite-store.js';
  for (const { modules } of Object.values(selected)) {
    if (modules.has(store)) modules.set(store, modules.get(store) + '\nthrow Error("store evaluated");');
  }
  const result = await linkProbeSources(selected, path =>
    Buffer.concat([read(path), Buffer.from('\nthrow Error("helper evaluated");')]), () => {});
  assert.equal(result.modules, 135);
  assert.equal(result.deferredLocalImports, 8);
});

test('the G1 loader rejects absent preflight and negative probe exports and unselected helper files', async () => {
  await refuseProbe(linux('acceptance-preflight'), 'captureLinuxBundleInputs', 'missingBundle', /^probes-link-1$/);
  await refuseProbe(linux('acceptance-preflight'), 'createSettlementJournalInitialization', 'missingState', /^probes-link-1$/);
  await refuseProbe(linux('acceptance-preflight'), 'decodeIssuedProviderJournalSetup', 'missingProfile', /^probes-link-1$/);
  await refuseProbe(linux('negative-probe'), 'collectApiCreditNegativeHttpReply', 'missingReply', /^probes-link-4$/);
  await refuseProbe(linux('ledger-probe'), './api-credit-linux-signer-contract.mjs',
    './api-credit-linux-unselected.mjs', /^probes-resolve-5$/);
  await refuseProbe(linux('negative-reply'), 'export ', 'export { ', /^probes-parse-/);
});

test('G1 checks the requested export behind aliases, the observer producer and the deferred filesystem call', async () => {
  await refuseProbe(linux('payer-setup'), 'createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6: create',
    'missingFactory: create', /^probes-local-2$/);
  await refuseProbe(linux('payer-setup'), 'createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6WithAllocator: createOwned',
    'missingAllocator: createOwned', /^probes-local-2$/);
  const io = '{ lstatSync, fstatSync, readSync, writeSync }';
  for (const name of ['lstatSync', 'fstatSync', 'readSync', 'writeSync']) {
    await refuseProbe(linux('payer-setup'), io, io.replace(name, 'missingStat'), /^probes-local-1$/);
  }
  await refuseProbe('src/service-credit-zenon-funding-observation-producer.js',
    'export function createZenonFundingObservationProducer(', 'function createZenonFundingObservationProducer(',
    /^probes-local-4$/);
  await refuseProbe(linux('ledger-probe'), 'readZenonFundingPayerFundingAndServiceHistoryV6',
    'missingHistory', /^probes-local-9$/);
});

test('G1 retains both intake reads and refuses a different valid payer store export', async () => {
  await refuseProbe(linux('ledger-probe'), /^ +const \{ readExistingZenonFundingIntakeOfficialSnapshot \} = .*$/m,
    '', /^probes-local-coverage$/);
  await refuseProbe(linux('payer-setup'), 'createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6: create',
    'readZenonFundingPayerFundingAndServiceHistoryV6: create', /^probes-local-coverage$/);
  await refuseProbe(linux('payer-setup'), 'createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6WithAllocator: createOwned',
    'createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6: createOwned', /^probes-local-coverage$/);
  await refuseProbe(linux('ledger-probe'), "import('../src/service-credit-sqlite-store.js')",
    "import('../src/' + 'service-credit-sqlite-store.js')", /^probes-deferred-5$/);
});

test('the installed G1 link path needs the selected deferred SHA-512 export in the package graph', async () => {
  const selected = selectedSources();
  const edges = selected.buyer.edges.filter(edge => edge.parent === 'src/zenon-payment.js');
  for (const exported of ['sha512', 'other']) {
    const graph = packageGraph({}, [
      ...edges.map(({ path }) => [path, ['module',
        'export const ' + exported + ' = null; throw Error("package evaluated");']]),
      moduleScope('znn-typescript-sdk'), moduleScope('@noble/ed25519'), moduleScope('@noble/hashes/esm'),
    ]);
    const packages = await graph.run();
    let stage;
    const linking = linkProbeSources(selected, read, value => { stage = value; }, packages);
    if (exported === 'sha512') assert.equal((await linking).deferredPackageImports, 3);
    else {
      await assert.rejects(linking, { name: 'SyntaxError' });
      assert.match(stage, /^probes-deferred-/);
    }
    for (const { path } of edges) assert.equal(packages.modules.get(path).status, 'linked');
  }
});

test('top-level statements and dynamic imports remain unevaluated', async () => {
  const selected = changed(buyer, "throw new Error('evaluation');");
  const result = await linkApplicationSources(path => path === 'src/api-credit-module-source-guard.js'
    ? Buffer.concat([read(path), Buffer.from("\nthrow new Error('guard evaluation');")]) : selected(path));
  assert.equal(result.applicationsExecuted, 0);
  assert.equal(result.buyer.relativeImports, 487);
});

test('each deferred launcher must exist in its own role even when the caller pins are updated', async () => {
  for (const path of ['./missing.js', './issued-provider-native-operator.js', './api-credit-module-source-guard.js']) {
    await refused(buyer, text => text.replace('./zenon/native-api-credit-operator-launcher.js', path), /^buyer-local-9$/);
  }
  await refused(provider, text => text.replace('./issued-provider-native-journal-setup.js',
    './api-credit-native-package-admission.js'), /^provider-local-2$/);
  await refused(buyer, "await import('./unused.js');", /^buyer-deferred-/);
});

test('deferred destructuring checks each export including aliases and repeated targets', async () => {
  await refused(provider, text => text.replace('{ runNativeIssuedProviderOperator }', '{ absent }'), /^provider-local-3$/);
  await refused(buyer, text => text.replace('{ runNativeApiCreditSignerInspection }', '{ absent }'), /^buyer-local-7$/);
  await refused('src/service-credit-recovery-inspect-cli.js', text => text.replace(
    'openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6ReadOnly: open', 'absent: open'), /^buyer-local-10$/);
});

test('both deferred namespaces and the target exports participate in the check', async () => {
  await refused('src/zenon/sdk105-native-api-credit-command-session.js', text =>
    text.replace('native.openSdk105NativeApiCreditApplication', 'native.missing'), /^buyer-local-25$/);
  await refused('src/zenon/native-api-credit-funding-inspection.js', text =>
    text.replace('store.readZenonFundingPayerQuarantinedRequestV6', 'store.absent'), /^buyer-local-14$/);
  await refused('src/issued-provider-native-operator.js', text =>
    text.replace('export async function runNativeIssuedProviderOperator', 'async function runNativeIssuedProviderOperator'),
    /^provider-local-3$/);
});

test('managed spending requires the selected deferred product binding', async () => {
  const session = 'src/zenon/sdk105-native-api-credit-command-session.js';
  const method = 'native.openManagedNonDpApiCreditProductApplication';
  await refused(session, text => text.replace(method, 'native.absent'), /^buyer-local-25$/);
  await refused(session, text => text.replace(method, 'native.openSdk105NativeNonDpApiCreditProductApplication'),
    /^buyer-local-coverage$/);
});

test('each CLI needs its own pre-admission exports and a linked source guard', async () => {
  for (const [path, find, replacement, expected] of [
    ['src/api-credit-native-package-admission.js', 'function admitNativeApiCreditPackages', 'function absent', 'buyer-local-1'],
    ['src/issued-provider-native-package-admission.js', 'function readNativeIssuedProviderPackageAdmissionState',
      'function absent', 'provider-local-1'],
    ['src/api-credit-module-source-guard.js', 'function createApiCreditModuleSourceGuard', 'function absent', 'buyer-bootstrap'],
    ['src/issued-provider-native-package-admission.js', 'node:module', 'node:sqlite', 'provider-bootstrap'],
    ['src/api-credit-native-package-admission.js', 'export function', "import('./canonical.js'); export function", 'buyer-bootstrap'],
  ]) {
    const text = read(path).toString(), updated = text.replace(find, replacement);
    assert.notEqual(updated, text);
    let stage;
    await assert.rejects(linkApplicationSources(name => name === path ? Buffer.from(updated) : read(name),
      value => { stage = value; }));
    assert.equal(stage, expected);
  }
});

test('an eager, dropped or commented load cannot replace the buyer package entry call', async () => {
  const call = "await import('./api-credit-native-package-entries.js');";
  await refused(buyer, text => text.replace(call, ''), /^buyer-local-coverage$/);
  await refused(buyer, text => "import './api-credit-native-package-entries.js';\n" + text.replace(call, ''),
    /^buyer-local-coverage$/);
  await refused(buyer, text => text.replace(call, '/*\n      ' + call + '\n*/'), /^buyer-deferred-/);
});

test('another valid export from the same launcher cannot silently replace a reviewed call', async () => {
  await refused(buyer, text => text.replace('runNativeApiCreditSignerInspection', 'runNativeApiCreditFundingInspection'),
    /^buyer-local-coverage$/);
});

const payment = 'src/zenon-payment.js', operator = 'src/zenon/native-api-credit-operator-key.js';
const sdkCall = "const sdk = await import('znn-typescript-sdk');";
test('every reviewed caller must account for its own package edges, including the second SDK caller', async () => {
  await refused(operator, text => text.replace(sdkCall, ''), /^buyer-coverage$/);
  await refused(payment, text => text.replace(sdkCall, ''), /^buyer-coverage$/);
  await refused(provider, sdkCall, /^provider-deferred-/);
  await refused(buyer, sdkCall, /^buyer-deferred-/);
  await refused(operator, '{ ' + sdkCall + ' }', /^buyer-deferred-/);
});

test('an eager import cannot replace a deferred one or consume the same package edge twice', async () => {
  const eager = "import * as sdk from 'znn-typescript-sdk';";
  await refused(operator, text => eager + '\n' + text.replace(sdkCall, ''), /^buyer-coverage$/);
  await refused(payment, eager, /^buyer-deferred-/);
});

test('comment and string contents cannot stand in for a deferred package import', async () => {
  for (const replacement of ['// ' + sdkCall, '/* ' + sdkCall + ' */', JSON.stringify(sdkCall) + ';']) {
    await refused(operator, text => text.replace(sdkCall, replacement), /^buyer-deferred-/);
  }
});

test('computed requests, changed targets and altered deferred bindings require review', async () => {
  for (const replacement of ["import(name)", "import /* note */ ('znn-typescript-sdk')",
    "import('znn-typescript-sdk/other')", "import('@noble/ed25519')", "import('znn-typescript-sdk').default"]) {
    await refused(payment, text => text.replace("import('znn-typescript-sdk')", replacement),
      /^buyer-deferred-/);
  }
  await refused(payment, text => text.replace('{ sha512 }', '{ absent }'), /^buyer-deferred-/);
});

test('a named import or re-export missing from an existing module fails linking', async () => {
  await refused(buyer, "import { absent } from './api-credit-operator-result.js';", /^buyer-link-/);
  await refused(provider, "export { absent } from './issued-provider-cli-invocation.js';",
    /^provider-link-/);
});

test('the other role cannot supply a local module or authorize a different package caller', async () => {
  await refused(buyer, "import './issued-provider-cli.js';", /^buyer-resolve-/);
  await refused(provider, "import '@x402/core/server';", /^provider-resolve-/);
  await refused(buyer, "import './canonical.js?other';", /^buyer-resolve-/);
  await refused(buyer, "import '../../catalog/src/canonical.js';", /^buyer-resolve-/);
});

test('unavailable builtin, SQLite and package names fail before evaluation', async () => {
  for (const name of ['node:fs', 'node:sqlite']) {
    await refused(buyer, "import { absent } from '" + name + "';", /^buyer-link-/);
  }
  await refused('src/api-credit-native-package-entries.js',
    "import { absent } from '@x402/core/client';", /^buyer-link-/);
});

test('an invalid deferred module stops parsing before any linking of that role', async () => {
  await refused('src/zenon/sdk105-native-api-credit-application.js', 'export {', /^buyer-parse-/);
});

function moduleScope(dir) {
  return ['node_modules/' + dir + '/package.json', ['json', '{"type":"module"}']];
}

// No installed files or filesystem resolution. The throwing bodies also
// distinguish parsing and instantiation from running either kind of module.
function packageGraph(changes = {}, extra = []) {
  const root = 'file:///selected/';
  const sources = new Map([
    ['node_modules/example/index.js', ['module',
      "import { Buffer } from 'node:buffer'; import { value } from './cycle.js'; export { value }; throw Error();"]],
    ['node_modules/example/cycle.js', ['module',
      "import './index.js'; import { bech32 } from 'bech32'; export const value = bech32; await import('./deferred.js');"]],
    ['node_modules/bech32/dist/index.js', ['commonjs', "throw Error();"]],
    moduleScope('example'),
    ...extra,
    ['node_modules/bech32/package.json', ['json', '{}']],
  ]);
  const reads = [], requests = [], stages = [];
  const data = new Map(), rows = [];
  for (const [path, [format, original]] of sources) {
    const bytes = Buffer.from(changes[path] ?? original);
    data.set(path, bytes);
    rows.push({ path, format, bytes: bytes.length, sha256: hash(bytes) });
  }
  const ports = {
    root,
    resolveRequire() { assert.fail('unexpected CommonJS request'); },
    readPackage(path) { reads.push(path); return data.get(path); },
    resolve(name, parent) {
      requests.push([name, parent]);
      if (name === 'bech32') return root + 'node_modules/bech32/dist/index.js';
      return new URL(name, parent).href;
    },
  };
  return { data, reads, requests, stages, ports, run: () => linkPackageModules(rows, ports, stage => stages.push(stage)) };
}

const suiteCounts = {
  official: { modules: 13, relativeImports: 25, builtinImports: 23, packageImports: 10 },
  funding: { modules: 73, relativeImports: 198, builtinImports: 154, packageImports: 4 },
};

test('the optional source pass links eight real test entries without evaluating them', async () => {
  const inputs = [];
  const result = await linkApplicationSources(path => {
    if (!path.startsWith('test/')) return read(path);
    inputs.push(path);
    return Buffer.concat([Buffer.from('throw Error("test executed");\n'), read(path)]);
  }, () => {}, true);
  assert.equal(inputs.length, 8);
  assert.equal(new Set(inputs).size, 8);
  assert.deepEqual(result.suites, suiteCounts);
  assert.equal(result.installedFilesChecked, 0);
  assert.equal(result.applicationsExecuted, 0);
});

test('suite imports check aliases, local exports and the builtin selection for each group', async () => {
  const selected = selectedSources();
  const http = 'test/official-x402-http-interop.test.js';
  const intake = 'test/service-credit-zenon-intake-to-credit-offline.test.js';
  for (const [file, before, after, expected] of [
    [http, 'encodePaymentRequiredHeader as', 'missing as', 'official-link-3'],
    [http, "import test from 'node:test';", "import 'node:sqlite';", 'official-resolve-3'],
    [intake, 'createServiceCreditAuthorization }', 'absent }', 'funding-link-3'],
    [intake, "import * as sdk from 'znn-typescript-sdk';", '', 'funding-coverage'],
  ]) {
    const changed = read(file).toString().replace(before, after);
    assert.notEqual(changed, read(file).toString());
    let stage;
    await assert.rejects(linkSuiteSources(selected, path => path === file ? Buffer.from(changed) : read(path),
      value => { stage = value; }));
    assert.equal(stage, expected);
  }
});

// The real installed path supplies the checked modules and resolves again
// from each suite's file URL. Here every package body is deliberately inert.
async function suitePackages(missing) {
  const names = new Map([
    ['@x402/core/client', ['x402Client', 'x402HTTPClient', 'DEFAULT_MAX_AMOUNT_PER_PAYMENT']],
    ['@x402/core/server', ['x402HTTPResourceServer', 'x402ResourceServer']],
    ['@x402/core/http', ['encodePaymentRequiredHeader', 'encodePaymentSignatureHeader',
      'decodePaymentRequiredHeader', 'decodePaymentSignatureHeader', 'decodePaymentResponseHeader']],
    ['@x402/core/schemas', ['PaymentRequiredV2Schema', 'PaymentPayloadV2Schema']],
    ['znn-typescript-sdk', ['Zenon']],
  ]);
  const targets = new Map([...names.keys()].map(name => [name, 'node_modules/' + name + '/index.js']));
  const graph = packageGraph({}, [
    ...[...names].map(([name, exports]) => [
      targets.get(name), ['module', 'throw Error();\n' + exports.filter(key => key !== missing)
        .map(key => 'export const ' + key + ' = 1;').join('\n')],
    ]),
    moduleScope('@x402/core'), moduleScope('znn-typescript-sdk'),
  ]);
  const requests = [];
  const resolve = (name, parent) => {
    requests.push([name, parent]);
    return graph.ports.root + targets.get(name);
  };
  return { ...await graph.run(), targets, resolve, root: graph.ports.root, requests };
}

test('suite package lookups retain all 14 caller pairs and leave every module linked', async () => {
  const packages = await suitePackages();
  assert.deepEqual(await linkSuiteSources(selectedSources(), read, () => {}, packages), suiteCounts);
  const { requests } = packages;
  assert.equal(requests.length, 14);
  assert.equal(new Set(requests.map(pair => JSON.stringify(pair))).size, 14);
  assert.equal(new Set(requests.map(([, parent]) => parent)).size, 8);
  for (const [name, parent] of requests) {
    assert.ok(parent.startsWith(packages.root + 'test/'));
    assert.equal(name === 'znn-typescript-sdk', parent.includes('service-credit-zenon-'));
  }
  for (const mod of packages.modules.values()) assert.equal(mod.status, 'linked');
});

test('a missing suite-only binding fails even when the adapter exports are present', async () => {
  for (const name of ['PaymentPayloadV2Schema', 'DEFAULT_MAX_AMOUNT_PER_PAYMENT']) {
    const packages = await suitePackages(name);
    let stage;
    await assert.rejects(linkSuiteSources(selectedSources(), read, value => { stage = value; }, packages),
      { name: 'SyntaxError' });
    assert.equal(stage, 'official-link-1');
  }
});

test('one suite resolving a different installation stops both groups before any evaluation', async () => {
  const packages = await suitePackages();
  const { resolve, root } = packages;
  packages.resolve = (name, parent) => {
    const path = resolve(name, parent);
    return parent.endsWith('-payer-recovery.test.js') ? path.replace(root, root + 'test/') : path;
  };
  let stage;
  await assert.rejects(linkSuiteSources(selectedSources(), read, value => { stage = value; }, packages));
  assert.equal(stage, 'funding-import-2-sdk');
  assert.equal(packages.requests.length, 12);
  for (const mod of packages.modules.values()) assert.equal(mod.status, 'linked');
});

test('selected ESM cycles link from the declaring parents while CommonJS and deferred code stay inert', async () => {
  const graph = packageGraph();
  const { counts, modules } = await graph.run();
  assert.deepEqual(counts, { modules: 2, commonjs: 1, json: 2, moduleImports: 2, commonjsImports: 1, builtinImports: 1 });
  assert.deepEqual(graph.reads, [...graph.data.keys()]);
  assert.deepEqual([...modules.values()].map(mod => mod.status), ['linked', 'linked']);
  assert.deepEqual(graph.requests, [
    ['node:buffer', 'file:///selected/node_modules/example/index.js'],
    ['./cycle.js', 'file:///selected/node_modules/example/index.js'],
    ['./index.js', 'file:///selected/node_modules/example/cycle.js'],
    ['bech32', 'file:///selected/node_modules/example/cycle.js'],
  ]);
});

test('a checked manifest must agree with the catalog even for bodies valid in both formats', async () => {
  for (const [path, type, row] of [
    ['example', 'commonjs', 1], ['example', undefined, 1], ['bech32', 'module', 3],
  ]) {
    const graph = packageGraph({
      'node_modules/example/index.js': 'throw Error();',
      ['node_modules/' + path + '/package.json']: JSON.stringify({ type }),
    });
    await assert.rejects(graph.run());
    assert.equal(graph.stages.at(-1), 'package-format-' + row);
    assert.deepEqual(graph.requests, []);
  }
});

test('a malformed manifest or unknown type cannot default to CommonJS', async () => {
  for (const value of [null, [], { type: null }, { type: 'unknown' }]) {
    const graph = packageGraph({ 'node_modules/bech32/package.json': JSON.stringify(value) });
    await assert.rejects(graph.run());
    assert.equal(graph.stages.at(-1), 'package-parse-5');
    assert.deepEqual(graph.requests, []);
  }
});

test('the nearest checked scope wins in both directions regardless of catalog order', async () => {
  const submodule = 'node_modules/bech32/esm/sub/index.js';
  const nested = 'node_modules/example/lib/index.js';
  for (const manifest of ['{}', '{"type":"commonjs"}']) {
    const graph = packageGraph({}, [
      [submodule, ['module', 'export const value = 1; throw Error();']],
      moduleScope('bech32/esm'),
      ['node_modules/example/lib/package.json', ['json', manifest]],
      [nested, ['commonjs', 'throw Error();']],
    ]);
    assert.equal((await graph.run()).modules.get(submodule).status, 'linked');
    assert.deepEqual(graph.reads, [...graph.data.keys()]);
  }
});

test('a nested dependency cannot borrow the scope of its caller or a top-level copy', async () => {
  const graph = packageGraph({ 'node_modules/bech32/dist/index.js': "const a = require('buffer');" }, [
    moduleScope('@scope/lib'),
    ['node_modules/example/node_modules/@scope/lib/index.js', ['module', 'throw Error();']],
  ]);
  await assert.rejects(graph.run());
  assert.equal(graph.stages.at(-1), 'package-format-6');
  assert.deepEqual(graph.requests, []);
});

test('fixed extensions take precedence and contradictory catalog formats fail before resolution', async () => {
  const file = 'node_modules/example/plain.cjs';
  const module = 'node_modules/bech32/wrapper.mjs';
  const graph = packageGraph({}, [[file, ['commonjs', 'throw Error();']], [module, ['module', 'throw Error();']]]);
  assert.equal((await graph.run()).modules.get(module).status, 'linked');
  for (const [path, format] of [[file, 'module'], [module, 'commonjs'], ['node_modules/example/data.json', 'module']]) {
    const wrong = packageGraph({}, [[path, [format, 'null']]]);
    await assert.rejects(wrong.run());
    assert.equal(wrong.stages.at(-1), 'package-format-5');
    assert.deepEqual(wrong.requests, []);
  }
});

test('the package linker rejects changed bytes before resolution, including unused JSON', async () => {
  for (const [index, path] of [...packageGraph().data.keys()].entries()) {
    const graph = packageGraph();
    graph.data.get(path)[0] ^= 1;
    await assert.rejects(graph.run());
    assert.equal(graph.stages.at(-1), 'package-read-' + (index + 1));
    assert.deepEqual(graph.requests, []);
  }
});

test('even newly pinned syntax errors in ESM, CommonJS and JSON fail before linking', async () => {
  for (const [index, path] of [...packageGraph().data.keys()].entries()) {
    const graph = packageGraph({ [path]: '{' });
    // Errors created in the VM have a different constructor.
    await assert.rejects(graph.run(), { name: 'SyntaxError' });
    assert.equal(graph.stages.at(-1), 'package-parse-' + (index + 1));
    assert.deepEqual(graph.requests, []);
  }
});

test('a sibling installation, a builtin substitution or a request with attributes cannot satisfy the graph', async () => {
  for (const resolved of ['file:///sibling/node_modules/example/cycle.js', 'node:events',
    'file:///selected/node_modules/example/cycle.js?other', 'file:///selected/node_modules/example/package.json']) {
    const graph = packageGraph();
    const original = graph.ports.resolve;
    graph.ports.resolve = (name, parent) => name === './cycle.js' ? resolved : original(name, parent);
    await assert.rejects(graph.run());
    assert.equal(graph.stages.at(-1), 'package-resolve-1-2');
  }
  const graph = packageGraph({ 'node_modules/example/index.js': "import './package.json' with { type: 'json' };" });
  await assert.rejects(graph.run());
  assert.equal(graph.stages.at(-1), 'package-resolve-1-1');
});

test('relative imports must select the declared file even when a sibling exports the same binding', async () => {
  const sibling = 'node_modules/example/other.js';
  const graph = packageGraph({}, [[sibling, ['module', 'export const value = 1; throw Error();']]]);
  const original = graph.ports.resolve;
  graph.ports.resolve = (name, parent) => name === './cycle.js' ? graph.ports.root + sibling : original(name, parent);
  await assert.rejects(graph.run());
  assert.equal(graph.stages.at(-1), 'package-resolve-1-2');
});

test('transitive imports share the application entry without conflating scoped subpaths', async () => {
  const client = 'node_modules/@x402/core/dist/esm/client/index.mjs';
  const server = 'node_modules/@x402/core/dist/esm/server/index.mjs';
  const body = ['module', "import '#local'; export const value = 1; throw Error();"];
  const graph = packageGraph({
    'node_modules/example/index.js': "import { value } from '@x402/core/client'; import '@x402/core/server';",
    'node_modules/example/cycle.js': "import '#local'; import 'bech32';",
  }, [[client, body], [server, body]]);
  graph.ports.targets = new Map([['@x402/core/client', client], ['@x402/core/server', server]]);
  const original = graph.ports.resolve;
  graph.ports.resolve = (name, parent) => {
    if (name === '#local') return parent.includes('/example/') ? parent : graph.ports.root + client;
    if (graph.ports.targets.has(name)) return graph.ports.root + graph.ports.targets.get(name);
    return original(name, parent);
  };
  await graph.run();
  assert.equal(graph.ports.targets.size, 2);
  const resolve = graph.ports.resolve;
  graph.ports.resolve = (name, parent) => name === '@x402/core/client' ? graph.ports.root + server : resolve(name, parent);
  await assert.rejects(graph.run());
  assert.equal(graph.stages.at(-1), 'package-resolve-1-1');
});

test('other bare imports keep one selected package and file across ESM callers', async () => {
  const primary = 'node_modules/@scope/lib/index.js';
  const alternate = 'node_modules/@scope/lib/other.js';
  const sibling = 'node_modules/@scope/library/index.js';
  const nested = 'node_modules/example/node_modules/@scope/lib/index.js';
  const graph = packageGraph({
    'node_modules/example/index.js': "import '@scope/lib';",
    'node_modules/example/cycle.js': "import '@scope/lib';",
  }, [
    ...[primary, alternate, sibling, nested].map(path => [path, ['module', 'throw Error();']]),
    moduleScope('@scope/lib'), moduleScope('@scope/library'), moduleScope('example/node_modules/@scope/lib'),
  ]);
  graph.ports.resolve = () => graph.ports.root + primary;
  await graph.run();
  for (const [firstTarget, secondTarget, stage] of [
    [primary, alternate, 'package-resolve-2-1'],
    [sibling, sibling, 'package-resolve-1-1'],
    [nested, nested, 'package-resolve-1-1'],
    ['node_modules/bech32/dist/index.js', primary, 'package-resolve-1-1'],
  ]) {
    graph.ports.resolve = (_, parent) => graph.ports.root + (parent.endsWith('/index.js') ? firstTarget : secondTarget);
    await assert.rejects(graph.run());
    assert.equal(graph.stages.at(-1), stage);
  }
});

test('missing named bindings in a real ESM dependency or a declared CommonJS boundary fail instantiation', async () => {
  for (const name of ['./cycle.js', 'bech32', 'node:buffer']) {
    const graph = packageGraph({ 'node_modules/example/index.js': "export { absent } from '" + name + "';" });
    await assert.rejects(graph.run(), /absent/);
    assert.equal(graph.stages.at(-1), 'package-link-1');
  }
});

const first = 'node_modules/bech32/dist/index.js';
const second = 'node_modules/example/second.cjs';
const local = path => '/selected/' + path;

test('CommonJS links retain duplicate sites, cycles, JSON and builtins without running a body', async () => {
  const graph = packageGraph({
    [first]: "throw Error(); const a = require('second'); const b = require('second');",
  }, [[second, ['commonjs', 'const back = require("first"); const data = require("./package.json"); ' +
    "const sys = fallback || require('buffer'); throw Error();"]]]);
  const seen = [];
  graph.ports.resolveRequire = (name, parent) => {
    seen.push([name, parent]);
    return ({ first: local(first), second: local(second), buffer: 'buffer',
      './package.json': local('node_modules/example/package.json') })[name];
  };
  const { requires } = await graph.run();
  assert.deepEqual(seen, [
    ['second', graph.ports.root + first], ['second', graph.ports.root + first], ['first', graph.ports.root + second],
    ['./package.json', graph.ports.root + second], ['buffer', graph.ports.root + second],
  ]);
  const sites = [[3, 'second', 5], [3, 'second', 5], [5, 'first', 3], [5, './package.json', 4], [5, 'buffer', 'buffer']];
  assert.deepEqual(requires,
    { commonjs: 3, json: 1, builtins: 1, optional: 0, sha256: hash(JSON.stringify(sites) + '\n') });
});

test('CommonJS checks distinguish different selected copies of the same package by parent', async () => {
  const code = "const dependency = require('same');";
  const nested = 'node_modules/example/node_modules/same/index.js';
  const top = 'node_modules/same/index.js';
  const graph = packageGraph({ [first]: code }, [[second, ['commonjs', code]],
    [nested, ['commonjs', 'throw Error();']], [top, ['commonjs', 'throw Error();']],
    ['node_modules/example/node_modules/same/package.json', ['json', '{"type":"commonjs"}']],
    ['node_modules/same/package.json', ['json', '{}']]]);
  graph.ports.resolveRequire = (_, parent) => local(parent === graph.ports.root + second ? nested : top);
  const correct = await graph.run();
  graph.ports.resolveRequire = () => local(top);
  const flattened = await graph.run();
  assert.equal(correct.requires.commonjs, 2);
  assert.notEqual(correct.requires.sha256, flattened.requires.sha256);
});

test('missing, external, wrong-format and substituted CommonJS requests identify the precise site', async () => {
  for (const target of [null, '/other/node_modules/example/second.js', local('node_modules/example/index.js'),
    'node:buffer', 'buffer', second]) {
    const graph = packageGraph({ [first]: "const one = require('crypto'); const two = require('second');" },
      [[second, ['commonjs', 'throw Error();']]]);
    graph.ports.resolveRequire = name => {
      if (name === 'crypto') return name;
      if (target === null) throw Error('missing');
      return target;
    };
    await assert.rejects(graph.run());
    assert.equal(graph.stages.at(-1), 'package-require-3-2');
  }
  const graph = packageGraph({ [first]: "const one = require('buffer');" });
  graph.ports.resolveRequire = () => 'crypto';
  await assert.rejects(graph.run());
  assert.equal(graph.stages.at(-1), 'package-require-3-1');
});

test('only the two optional ws requests at their reviewed parents are excluded', async () => {
  const graph = packageGraph({ [first]: "const required = require('bufferutil');" }, [
    ['node_modules/ws/lib/buffer-util.js', ['commonjs', "const b = require('bufferutil');"]],
    ['node_modules/ws/lib/validation.js', ['commonjs', "const t = require('utf-8-validate');"]],
    ['node_modules/ws/package.json', ['json', '{}']],
  ]);
  const requests = [];
  graph.ports.resolveRequire = (name, parent) => {
    requests.push([name, parent]);
    return local(first);
  };
  const { requires } = await graph.run();
  assert.deepEqual(requests, [['bufferutil', graph.ports.root + first]]);
  assert.equal(requires.optional, 2);
  assert.equal(requires.commonjs, 1);
});

test('unknown require forms stop before resolution and malformed later rows cannot trigger lookups', async () => {
  for (const body of ["const a = require(name);", "const r = require;", "const a = require('a' + 'b');"]) {
    const graph = packageGraph({ [first]: body });
    await assert.rejects(graph.run());
    assert.equal(graph.stages.at(-1), 'package-parse-3');
  }
  const graph = packageGraph({ [first]: "const a = require('second');" });
  graph.data.get('node_modules/example/package.json')[0] ^= 1;
  await assert.rejects(graph.run());
  assert.equal(graph.stages.at(-1), 'package-read-4');
});
