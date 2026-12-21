// The default source plan never reads node_modules. The managed Linux
// checks and the inactive hosted proposal have distinct entry conditions.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs';
import { createRequire, isBuiltin, registerHooks } from 'node:module';
import { posix } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { types } from 'node:util';
import * as vm from 'node:vm';
import { inspectX402RuntimeDependencyText } from '../scripts/x402-runtime-dependency-contract.mjs';
import { createApiCreditModuleSourceGuard } from '../src/api-credit-module-source-guard.js';
import { checkPackageAdmission } from './api-credit-linux-package-admission.mjs';
export { requireReady } from './api-credit-linux-package-admission.mjs';

const LOCK = '44bf8922c9937b7d1175a666017f0a2fcbc48f1f8f8a3ccb39e2c31b5b205e91';
const PACKAGES = 'c0d46a22c2122e1a7dda5e5f5bc46d1316b9b464efae67029160f8d124ce6623';
const REQUIRE_SITES = '8915ac310279fcf84916463b3844766b977a03e72c57afb7ee9b531adb30d0e8';
// Ordered [caller, specifier, compact binding, export reads] in catalog order.
const LOCAL_SITES = {
  buyer: '134f96eb7754f04b2da77492bf0e9e6f6b3319f16b36ffae0de92b53cc42ffd0',
  provider: 'bebfa0cd8c194d8498aaccc17abede1cf4e7105eddb16a56d2e36ae60aac5fba',
};
const SOURCE_GUARD = 'src/api-credit-module-source-guard.js';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const read = path => readFileSync(new URL('../' + path, import.meta.url));
const SMOKE_PARENT = 'qualification/full-package-smoke.mjs';
const ISSUED_FIXTURE = 'qualification/issued-x402-interop.mjs';
const RPC_SERVER = 'qualification/api-credit-linux-rpc-server.mjs';
const RPC_FIXTURE = 'qualification/api-credit-linux-rpc-fixture.mjs';
// The five Node entries used by bounded_stage for a clean G1 run.
const linuxFile = name => 'qualification/api-credit-linux-' + name + '.mjs';
const probeEntries = [
  'acceptance-preflight', 'payer-setup', 'observer-preparation', 'negative-probe', 'ledger-probe',
].map(linuxFile);
const probeSources = [
  ...probeEntries, RPC_FIXTURE,
  ...['acceptance-contract', 'budget-contract', 'ledger-contract', 'negative-contract',
    'negative-reply', 'offer-refusal-contract', 'provider-contract', 'signer-contract'].map(linuxFile),
  'src/api-credit-prepare-buyer-recovery.js', 'src/api-credit-prepare-grant-recovery.js',
  'src/api-credit-service-command.js', 'src/service-credit-zenon-funding-observation-producer.js',
  'src/service-credit-zenon-funding-observation-producer-core.js',
];
const WS_ENTRY = 'node_modules/ws/wrapper.mjs';
const RPC_WS_IMPORT = '../' + WS_ENTRY;

function catalog(role, source, retainModules) {
  const raw = source('src/' + role + '-module-catalog.json');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const entry = 'src/' + role + '-native-package-admission.js';
  const admission = decoder.decode(source(entry));
  const sha256 = hash(raw);
  assert.ok(admission.includes('const CATALOG_BYTES = ' + raw.length + ';'));
  assert.ok(admission.includes("const CATALOG_SHA256 = '" + sha256 + "';"));
  const manifest = JSON.parse(raw);
  const { version, rows, edges } = manifest;
  assert.equal(version, 1);
  const paths = new Set(rows.map(row => row.path));
  assert.equal(paths.size, rows.length);
  const packages = rows.filter(row => row.path.startsWith('node_modules/'));
  assert.equal(packages.length, 404);
  assert.equal(hash(JSON.stringify(packages) + '\n'), PACKAGES);
  assert.ok(rows.some(row => row.path === 'package.json'));
  const modules = new Map();
  for (const row of rows) {
    if (row.path.startsWith('node_modules/')) continue;
    assert.match(row.path, /^(?:package\.json|src\/(?:[\w-]+\/)*[\w-]+\.js)$/);
    const bytes = source(row.path);
    assert.equal(bytes.length, row.bytes);
    assert.equal(hash(bytes), row.sha256);
    if (retainModules && row.path.startsWith('src/')) {
      assert.equal(row.format, 'module');
      modules.set(row.path, decoder.decode(bytes));
    }
  }
  assert.ok(Array.isArray(edges));
  assert.equal(edges.length, role === 'api-credit' ? 9 : 4);
  assert.equal(new Set(edges.map(e => e.parent + '\n' + e.specifier)).size, edges.length);
  for (const { parent, path } of edges) {
    assert.ok(parent.startsWith('src/') && paths.has(parent));
    assert.ok(path.startsWith('node_modules/') && paths.has(path));
  }
  const bootstrap = { cli: 'src/' + role + '-cli.js', entry, admission };
  return { sha256, sources: rows.length - packages.length, manifest, rows, packages, edges, modules, bootstrap };
}

function planInputs(source, retainModules = false) {
  const lock = source('package-lock.json');
  assert.equal(hash(lock), LOCK);
  const { coreVersion } = inspectX402RuntimeDependencyText(source('package.json').toString(), lock.toString());
  const sdkVersion = JSON.parse(lock).packages['node_modules/znn-typescript-sdk'].version;
  const buyer = catalog('api-credit', source, retainModules);
  const provider = catalog('issued-provider', source, retainModules);
  assert.deepEqual(buyer.packages, provider.packages);
  if (retainModules) {
    const guard = new TextDecoder('utf-8', { fatal: true }).decode(source(SOURCE_GUARD));
    buyer.bootstrap.guard = guard;
    provider.bootstrap.guard = guard;
  }
  return { buyer, provider, coreVersion, sdkVersion };
}

export function fullPackagePlan(source = read) {
  const { buyer, provider, coreVersion, sdkVersion } = planInputs(source);
  return {
    status: 'SOURCE_PLAN_ONLY', coreVersion, sdkVersion, lockSha256: LOCK, packageRowsSha256: PACKAGES,
    buyerCatalog: buyer.sha256, providerCatalog: provider.sha256,
    buyerSources: buyer.sources, providerSources: provider.sources,
    buyerImports: buyer.edges.length, providerImports: provider.edges.length,
    packageRows: buyer.packages.length, manifests: buyer.packages.filter(r => r.path.endsWith('/package.json')).length,
    installedFilesChecked: 0, applicationsExecuted: 0,
  };
}

// The manual workflow passes the typed inputs as JSON. Validate them before
// installation and again before any installed-mode dispatch. The two startup
// probes are Python commands, never Node modes.
const runtimeOptions = {
  rpc_server: ['rpc-server'],
  application_imports: ['buyer-callers', 'provider-callers'],
  asset_resolution: ['buyer-assets', 'provider-assets'],
  issued_exchange: ['buyer-issued', 'provider-issued'],
  buyer_startup: [],
  provider_startup: [],
  official_interop: ['receipt'],
  zenon_funding: ['funding-receipts'],
};

export function packageDispatch(raw) {
  const inputs = JSON.parse(raw);
  assert.deepEqual(Object.keys(inputs).sort(), ['scope', ...Object.keys(runtimeOptions)].sort());
  const { scope } = inputs;
  assert.ok(scope === 'admission' || scope === 'runtime');
  const modes = ['link-installed', 'buyer', 'provider'];
  if (scope === 'runtime') modes.push('exports');
  const options = [];
  for (const [name, checks] of Object.entries(runtimeOptions)) {
    assert.equal(typeof inputs[name], 'boolean');
    if (inputs[name]) {
      assert.equal(scope, 'runtime');
      options.push(name);
      modes.push(...checks);
    }
  }
  return { scope, modes, options };
}

const smokeImports = Object.freeze({
  sdk: 'znn-typescript-sdk', ed: '@noble/ed25519', hashes: '@noble/hashes/sha2',
  client: '@x402/core/client', server: '@x402/core/server', http: '@x402/core/http', schemas: '@x402/core/schemas',
  ws: 'ws',
});

// The adapters and the four official interop suites share the same classes.
// Only the installed exports check can inspect the initialized methods.
const x402Methods = {
  client: {
    x402Client: ['register', 'setSpendControls', 'createPaymentPayload'],
    x402HTTPClient: ['createPaymentPayload', 'getPaymentRequiredResponse', 'encodePaymentSignatureHeader',
      'getPaymentSettleResponse', 'parsePaymentResult'],
  },
  server: {
    x402ResourceServer: ['register', 'onBeforeSettle', 'hasRegisteredScheme', 'findMatchingRequirements',
      'validateExtensions', 'getPaymentFlow', 'getExtensions'],
    x402HTTPResourceServer: ['initialize', 'processHTTPRequest', 'processSettlement'],
  },
};
const x402Limit = 'DEFAULT_MAX_AMOUNT_PER_PAYMENT';
const x402Codecs = ['decodePaymentRequiredHeader', 'decodePaymentResponseHeader',
  'decodePaymentSignatureHeader', 'encodePaymentRequiredHeader', 'encodePaymentSignatureHeader'];
const x402Schemas = ['PaymentPayloadV2Schema', 'PaymentRequiredV2Schema'];

// Source-only linking supplies these names. Namespace imports bind no names.
const packageNames = new Map([
  [smokeImports.sdk, []], [smokeImports.ed, []], [smokeImports.hashes, ['sha512']],
  [smokeImports.client, Object.keys(x402Methods.client)],
  [smokeImports.server, Object.keys(x402Methods.server)],
]);
// Use the same SDK names at link time and at runtime. Only the latter
// has initialized values. Never construct a key or invoke a method here.
const sdkClasses = {
  Address: { statics: ['parse', 'fromPublicKey'], methods: ['getBytes', 'toString'] },
  TokenStandard: { statics: ['parse'], methods: ['getBytes', 'toString'] },
  Hash: { statics: ['parse', 'digest'], methods: ['getBytes', 'toString'] },
  HashHeight: { methods: ['getBytes'] },
  KeyPair: { statics: ['fromPrivateKey'], methods: ['getPublicKey', 'getAddress', 'sign', 'clear'] },
  AccountBlockTemplate: { statics: ['send', 'fromJson'], methods: ['toJson'] },
  Zenon: { statics: ['getInstance', 'setNetworkID', 'setChainID', 'getChainIdentifier', 'getNetworkID'] },
  AccountInfo: {}, BalanceInfoListItem: {}, Token: {},
};
const sdkInstances = { EMPTY_ADDRESS: 'Address', EMPTY_HASH: 'Hash', ZNN_ZTS: 'TokenStandard', QSR_ZTS: 'TokenStandard' };
const sdkFields = [
  ['Address', 'coreSize', 20], ['Address', 'userByte', 0], ['TokenStandard', 'coreSize', 10],
  ['BlockTypeEnum', 'UserSend', 2], ['SyncState', 'SyncDone', 2],
];
const entryNames = new Map([
  ...packageNames,
  [smokeImports.sdk, new Set([...Object.keys(sdkClasses), ...Object.keys(sdkInstances), ...sdkFields.map(([name]) => name)])],
  [smokeImports.ed, ['verify', 'etc']],
  [smokeImports.client, [...packageNames.get(smokeImports.client), x402Limit]],
  [smokeImports.http, x402Codecs],
  [smokeImports.schemas, x402Schemas],
  [smokeImports.ws, ['WebSocketServer', 'WebSocket']],
]);
const sourceBuiltins = new Set([
  'node:async_hooks', 'node:buffer', 'node:crypto', 'node:events', 'node:fs', 'node:fs/promises', 'node:http',
  'node:https', 'node:net', 'node:path', 'node:perf_hooks', 'node:process', 'node:stream', 'node:timers',
  'node:tls', 'node:url', 'node:util',
]);

// V8 omits import() from moduleRequests. Recognize only the literal calls
// in the reviewed catalogs. Local calls can bind a destructured alias,
// read namespace members directly, or load the buyer's package entries.
const deferredBindings = new Map([
  [smokeImports.sdk, 'sdk'], [smokeImports.ed, 'ed'], [smokeImports.hashes, '{ sha512 }'],
]);
function localSite(identifier, specifier, before, after) {
  const declaration = /\bconst\s+(\{[\w\s,:]+\}|[A-Za-z_]\w*)\s*=\s*await $/u.exec(before);
  if (!declaration) {
    assert.ok(identifier === 'src/api-credit-cli.js' && specifier === './api-credit-native-package-entries.js');
    assert.match(before, /\n[ \t]*await $/u);
    return [identifier, specifier, '', []];
  }
  const binding = declaration[1].replace(/\s+/gu, '');
  let names;
  if (binding.startsWith('{')) {
    names = binding.slice(1, -1).split(',').map(item => {
      assert.match(item, /^\w+(?::\w+)?$/u);
      return item.split(':')[0];
    });
  } else {
    const reads = new RegExp('(?<![\\w.-])' + binding + '\\.(\\w+)', 'gu');
    names = Array.from(after.matchAll(reads), match => match[1]);
    assert.ok(names.length);
  }
  return [identifier, specifier, binding, names];
}

const dynamicStart = /\bimport\s*(?:\(|\/[/*])/gu;
function scanDeferredImports(identifier, source, context, sites) {
  const imports = [];
  for (const match of source.matchAll(dynamicStart)) {
    const literal = /^import\('(node:fs|[@\w./-]+)'\)/.exec(source.slice(match.index));
    assert.ok(literal);
    const specifier = literal[1];
    const before = source.slice(0, match.index), after = source.slice(match.index + literal[0].length);
    assert.ok(after.startsWith(';'));
    // The caller has already parsed. An inert match in a string or comment
    // would still parse with a missing argument and must not count as a call.
    const invalid = before + 'import(,)' + after;
    assert.throws(() => new vm.SourceTextModule(invalid, { context }), { name: 'SyntaxError' });
    if (specifier.startsWith('./') || specifier.startsWith('../')
        || (identifier === linuxFile('payer-setup') && specifier === 'node:fs')) {
      sites.push(localSite(identifier, specifier, before, after));
      continue;
    }
    const binding = deferredBindings.get(specifier);
    assert.ok(binding);
    assert.ok(identifier === 'src/zenon-payment.js' ||
      (identifier === 'src/zenon/native-api-credit-operator-key.js' && specifier === smokeImports.sdk));
    const prefix = 'const ' + binding + ' = await ';
    assert.ok(before.endsWith(prefix));
    const clause = binding.startsWith('{') ? binding : '* as ' + binding;
    imports.push("import " + clause + " from '" + specifier + "';");
  }
  if (imports.length) return new vm.SourceTextModule(imports.join('\n'), { identifier, context });
}

// The gate pins its own catalog. Link the two pre-admission sources apart
// from that catalog so other callers and the RPC server cannot reach them.
const bootstrapBuiltins = new Set([
  'node:buffer', 'node:crypto', 'node:fs', 'node:module', 'node:path', 'node:url', 'node:util',
]);
async function linkBootstrap({ entry, admission, guard }, context, boundary) {
  const gate = new vm.SourceTextModule(admission, { identifier: entry, context });
  const helper = new vm.SourceTextModule(guard, { identifier: SOURCE_GUARD, context });
  assert.equal(admission.search(dynamicStart), -1);
  assert.equal(guard.search(dynamicStart), -1);
  for (const mod of [helper, gate]) {
    const targets = [];
    for (const { specifier, phase, attributes } of mod.moduleRequests) {
      assert.equal(phase, 'evaluation');
      assert.equal(Object.keys(attributes).length, 0);
      if (mod === gate && specifier === './api-credit-module-source-guard.js') {
        targets.push(helper);
      } else {
        assert.ok(bootstrapBuiltins.has(specifier));
        targets.push(boundary(specifier, Object.keys(await import(specifier))));
      }
    }
    mod.linkRequests(targets);
  }
  gate.instantiate();
  assert.equal(helper.status, 'linked');
  assert.equal(gate.status, 'linked');
  return gate;
}

async function linkRole(role, { modules, edges, bootstrap, roots, suite }, mark, packages) {
  const local = new Map(), external = new Map();
  const sites = [];
  const counts = { modules: 0, relativeImports: 0, builtinImports: 0, packageImports: 0 };
  const unused = new Set(edges);
  const inspectDeferred = role !== 'rpc' && !suite;
  if (inspectDeferred) counts.deferredPackageImports = 0;
  if (role === 'probes') counts.deferredBuiltinImports = 0;
  const context = packages?.context ?? vm.createContext();
  function parse(identifier) {
    if (!local.has(identifier)) {
      assert.ok(modules.has(identifier));
      mark(role + '-parse-' + (local.size + 1));
      local.set(identifier, new vm.SourceTextModule(modules.get(identifier), { identifier, context }));
    }
    return local.get(identifier);
  }
  for (const identifier of roots ?? modules.keys()) parse(identifier);
  function boundary(specifier, names) {
    if (!external.has(specifier)) {
      external.set(specifier, new vm.SyntheticModule(names, () => assert.fail('unexpected evaluation'),
        { identifier: specifier, context }));
    }
    return external.get(specifier);
  }
  async function resolve(parent, { specifier, phase, attributes }, deferred = false) {
    assert.equal(phase, 'evaluation');
    assert.equal(Object.keys(attributes).length, 0);
    if (role === 'rpc' && parent.identifier === RPC_SERVER && specifier === RPC_WS_IMPORT) {
      counts.packageImports++;
      if (!packages) return boundary(specifier, ['WebSocketServer']);
      const target = packages.modules.get(WS_ENTRY);
      assert.ok(target);
      return target;
    }
    if (specifier.startsWith('./') || specifier.startsWith('../')) {
      if (role === 'rpc' && parent.identifier === RPC_SERVER && specifier === './api-credit-linux-rpc-fixture.mjs') {
        counts.relativeImports++;
        return parse(RPC_FIXTURE);
      }
      if (role === 'probes' && parent.identifier.startsWith('qualification/')
          && /^\.\/api-credit-linux-[\w-]+\.mjs$/.test(specifier)) {
        counts.relativeImports++;
        return parse('qualification/' + specifier.slice(2));
      }
      assert.match(specifier, /^[\w./-]+\.js$/);
      const target = posix.join(posix.dirname(parent.identifier), specifier);
      assert.ok(target.startsWith('src/'));
      counts.relativeImports++;
      return parse(target);
    }
    if (specifier.startsWith('node:')) {
      counts.builtinImports++;
      if (specifier === 'node:sqlite') {
        assert.notEqual(role, 'official');
        return boundary(specifier, ['DatabaseSync']);
      }
      if (suite && specifier === 'node:test') return boundary(specifier, ['default']);
      if (role === 'funding' && specifier === 'node:child_process') {
        return boundary(specifier, ['default', 'spawn', 'spawnSync']);
      }
      assert.ok((sourceBuiltins.has(specifier) || suite?.builtins.includes(specifier)) && isBuiltin(specifier));
      return external.get(specifier) ?? boundary(specifier, Object.keys(await import(specifier)));
    }
    const edge = edges.find(item => item.parent === parent.identifier && item.specifier === specifier);
    assert.ok(edge && unused.delete(edge));
    const names = suite ? suiteNames : packageNames;
    assert.ok(names.has(specifier));
    if (deferred) counts.deferredPackageImports++;
    else counts.packageImports++;
    if (packages) {
      const target = packages.modules.get(edge.path);
      assert.ok(target);
      return target;
    }
    return boundary(specifier, names.get(specifier));
  }
  // Include modules reached only after bootstrap, without executing the
  // dynamic import sites. V8 checks named imports and re-exports in cycles.
  // The RPC server and probes reach subsets of both catalogs. Map iteration
  // includes newly parsed dependencies and visits each member of a cycle once.
  for (const mod of local.values()) {
    counts.modules++;
    const stage = role + '-resolve-' + counts.modules;
    mark(stage);
    const imports = [];
    for (const request of mod.moduleRequests) {
      imports.push(await resolve(mod, request));
      if (roots) mark(stage);
    }
    mod.linkRequests(imports);
    if (inspectDeferred) {
      mark(role + '-deferred-' + counts.modules);
      const start = sites.length;
      const probe = scanDeferredImports(mod.identifier, modules.get(mod.identifier), context, sites);
      if (role === 'probes') {
        // These owners are opened only at their selected stage. Discover
        // their static dependencies now, then inspect the exports after linking.
        for (const [, specifier] of sites.slice(start)) {
          if (specifier === 'node:fs') continue;
          assert.match(specifier, /^\.\.\/src\/[\w-]+\.js$/);
          parse(posix.join(posix.dirname(mod.identifier), specifier));
        }
      }
      if (probe) {
        const targets = [];
        for (const request of probe.moduleRequests) targets.push(await resolve(mod, request, true));
        probe.linkRequests(targets);
        probe.instantiate();
        assert.equal(probe.status, 'linked');
      }
    }
  }
  if (role === 'rpc') {
    mark('rpc-inputs');
    assert.ok(local.has(RPC_FIXTURE));
    assert.equal(counts.packageImports, 1);
  } else {
    mark(role + '-coverage');
    assert.equal(unused.size, 0);
    if (inspectDeferred) assert.equal(counts.deferredPackageImports, role === 'buyer' ? 4 : 3);
    if (suite) for (const path of suite.extra) assert.ok(local.has(path));
    if (role === 'probes') {
      for (const path of probeSources) assert.ok(local.has(path));
    }
  }
  for (const [index, mod] of [...local.values()].entries()) {
    mark(role + '-link-' + (index + 1));
    if (mod.status === 'unlinked') mod.instantiate();
    assert.equal(mod.status, 'linked');
  }
  if (inspectDeferred) {
    await checkLocalImports(role, { bootstrap, local, sites, context, boundary }, mark, counts);
  }
  return counts;
}

async function checkLocalImports(role, { bootstrap, local, sites, context, boundary }, mark, counts) {
  let gate;
  if (role !== 'probes') {
    mark(role + '-bootstrap');
    assert.ok(!local.has(bootstrap.entry) && !local.has(SOURCE_GUARD));
    gate = await linkBootstrap(bootstrap, context, boundary);
  }
  counts.deferredLocalImports = 0;
  for (const [index, [caller, specifier, , names]] of sites.entries()) {
    mark(role + '-local-' + (index + 1));
    if (specifier === 'node:fs') {
      assert.ok(role === 'probes' && caller === linuxFile('payer-setup'));
      const fs = await import('node:fs');
      for (const name of names) assert.ok(Object.hasOwn(fs, name));
      counts.deferredBuiltinImports++;
      continue;
    }
    const path = posix.join(posix.dirname(caller), specifier);
    const target = bootstrap && caller === bootstrap.cli && path === bootstrap.entry ? gate : local.get(path);
    assert.ok(target);
    // Values are still uninitialized. Inspect only the linked export names.
    const provided = Object.getOwnPropertyNames(target.namespace);
    for (const name of names) assert.ok(provided.includes(name));
    counts.deferredLocalImports++;
  }
  mark(role + '-local-coverage');
  if (role === 'probes') checkProbeSites(sites);
  else assert.equal(hash(JSON.stringify(sites)), LOCAL_SITES[role]);
}

function combinedModules({ buyer, provider }) {
  const modules = new Map(buyer.modules);
  for (const [path, text] of provider.modules) {
    if (modules.has(path)) assert.equal(modules.get(path), text);
    modules.set(path, text);
  }
  return modules;
}

export function linkRpcSources(selected, source, mark, packages) {
  mark('rpc-inputs');
  const modules = combinedModules(selected);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (const path of [RPC_SERVER, RPC_FIXTURE]) modules.set(path, decoder.decode(source(path)));
  return linkRole('rpc', { modules, edges: [], roots: [RPC_SERVER] }, mark, packages);
}

function checkProbeSites(sites) {
  const payer = linuxFile('payer-setup'), observer = linuxFile('observer-preparation');
  const ledger = linuxFile('ledger-probe');
  const store = '../src/service-credit-zenon-funding-post-v1-payer-recovery-sqlite-store.js';
  const intake = [ledger, '../src/service-credit-zenon-funding-intake-sqlite-store.js',
    '{readExistingZenonFundingIntakeOfficialSnapshot}'];
  // Both ledger reads must survive. A second valid export on the same
  // module cannot stand in for the selected owner or the history reader.
  assert.deepEqual(sites.map(([caller, target, binding]) => [caller, target, binding]), [
    [payer, 'node:fs', '{lstatSync,fstatSync,readSync,writeSync}'],
    [payer, store, '{createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6:create,'
      + 'createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6WithAllocator:createOwned}'],
    [observer, '../src/service-credit-zenon-funding-observer-sqlite-store.js', '{openZenonFundingObserverSqliteStore}'],
    [observer, '../src/service-credit-zenon-funding-observation-producer.js', '{createZenonFundingObservationProducer}'],
    [ledger, '../src/original-funding-spending-file-owner.js', '{openOriginalFundingSpendingInspectionFileOwner}'],
    [ledger, '../src/service-credit-sqlite-store.js', '{ServiceCreditSqliteStore}'],
    intake, intake,
    [ledger, store, '{readZenonFundingPayerFundingAndServiceHistoryV6}'],
  ]);
}

export function linkProbeSources(selected, source, mark, packages) {
  mark('probes-inputs');
  const modules = combinedModules(selected);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (const path of probeSources) {
    assert.ok(!modules.has(path));
    modules.set(path, decoder.decode(source(path)));
  }
  const payment = role => role.edges.filter(edge => edge.parent === 'src/zenon-payment.js');
  const edges = payment(selected.buyer);
  assert.deepEqual(edges, payment(selected.provider));
  return linkRole('probes', { modules, edges, roots: probeEntries }, mark, packages);
}

async function linkGraphs(selected, source, mark, packages, withSuites) {
  const buyer = await linkRole('buyer', selected.buyer, mark, packages);
  const provider = await linkRole('provider', selected.provider, mark, packages);
  // Link in separate module maps using the same fixture bytes.
  const inputs = new Map();
  const shared = path => {
    if (!inputs.has(path)) inputs.set(path, source(path));
    return inputs.get(path);
  };
  const rpc = await linkRpcSources(selected, shared, mark, packages);
  const probes = await linkProbeSources(selected, shared, mark, packages);
  const result = { buyer, provider, rpc, probes };
  if (withSuites) result.suites = await linkSuiteSources(selected, shared, mark, packages);
  return result;
}

export async function linkApplicationSources(source = read, mark = () => {}, withSuites = false) {
  mark('source-inputs');
  const { buyer, provider } = planInputs(source, true);
  mark('source-vm');
  assert.equal(typeof vm.SourceTextModule?.prototype.linkRequests, 'function');
  assert.equal(typeof vm.SourceTextModule?.prototype.instantiate, 'function');
  return {
    status: 'APPLICATION_SOURCES_LINKED',
    ...await linkGraphs({ buyer, provider }, source, mark, undefined, withSuites),
    installedFilesChecked: 0, applicationsExecuted: 0,
  };
}

// The only named CommonJS imports in the reviewed package ESM graph.
// Their presence in a stand-in says nothing about runtime CJS exports.
const commonJsNames = new Map([
  ['node_modules/bech32/dist/index.js', ['bech32']],
  ['node_modules/ed25519-hd-key/dist/index.js', ['derivePath', 'getPublicKey']],
]);

// Only for the byte-pinned PACKAGES selection. Three occurrences of the word
// require are not calls. Account for each at its own source, then require the
// literal assignment form used by all 372 sites, including conditional code.
const nonCalls = new Map([
  ['node_modules/pbkdf2/index.js', '/* eslint global-require: 0 */'],
  ['node_modules/safe-buffer/index.js', "// Copy properties from require('buffer')"],
  ['node_modules/tweetnacl/nacl-fast.js', "typeof require !== 'undefined'"],
]);

function literalRequests(path, source) {
  if (nonCalls.has(path)) source = source.replace(nonCalls.get(path), '');
  const requests = [];
  for (const match of source.matchAll(/\brequire\b(?:\((['"])([\w./-]+)\1\))?/g)) {
    const prefix = source.slice(match.index - 2, match.index);
    assert.ok(match[2] && (prefix === '= ' || prefix === '| '));
    requests.push(match[2]);
  }
  return requests;
}

// The selected runtime sets both WS_NO_* flags. Do not search for native
// addons, but retain the two excluded sites in the ordered comparison.
const optionalWs = new Map([
  ['node_modules/ws/lib/buffer-util.js', 'bufferutil'],
  ['node_modules/ws/lib/validation.js', 'utf-8-validate'],
]);

function checkRequires(callers, rows, root, byUrl, resolveRequire, mark) {
  const positions = new Map(rows.map((row, index) => [row, index + 1]));
  const counts = { commonjs: 0, json: 0, builtins: 0, optional: 0 };
  const sites = [];
  for (const [row, requests] of callers) {
    const parent = new URL(row.path, root).href;
    const from = positions.get(row);
    for (const [index, name] of requests.entries()) {
      mark('package-require-' + from + '-' + (index + 1));
      if (optionalWs.get(row.path) === name) {
        counts.optional++;
        sites.push([from, name, 'optional']);
        continue;
      }
      const resolved = resolveRequire(name, parent);
      if (isBuiltin(name)) {
        assert.equal(resolved, name);
        counts.builtins++;
        sites.push([from, name, name]);
      } else {
        assert.ok(posix.isAbsolute(resolved));
        const target = byUrl.get(pathToFileURL(resolved).href);
        assert.ok(target?.format === 'commonjs' || target?.format === 'json');
        counts[target.format]++;
        sites.push([from, name, positions.get(target)]);
      }
    }
  }
  return { ...counts, sha256: hash(JSON.stringify(sites) + '\n') };
}

// In this selection ESM callers use top-level packages. The nested copies
// belong to CommonJS callers and are checked by the ordered require map.
function checkPackageTarget(specifier, parent, url, path, targets) {
  if (specifier.startsWith('./') || specifier.startsWith('../')) {
    assert.equal(url, new URL(specifier, parent).href);
    return;
  }
  // An imports alias is local to its package scope, not a bare package name.
  if (specifier.startsWith('#')) return;
  const parts = specifier.split('/');
  const owner = parts.slice(0, specifier.startsWith('@') ? 2 : 1).join('/');
  assert.ok(path.startsWith('node_modules/' + owner + '/') && !path.includes('/node_modules/'));
  if (targets.has(specifier)) assert.equal(path, targets.get(specifier));
  else targets.set(specifier, path);
}

// A VM parser accepts the format we choose, even for a body that would
// load under a different format. Only consult manifests from checked bytes.
function packageFormat(path, scopes) {
  switch (posix.extname(path)) {
    case '.mjs': return 'module';
    case '.cjs': return 'commonjs';
    case '.json': return 'json';
    case '.js': break;
    default: assert.fail('unexpected package file extension');
  }
  // A dependency cannot inherit the importing package's type. In this
  // selection every .js file has a manifest inside its own installation.
  let dir = posix.dirname(path);
  while (posix.basename(dir) !== 'node_modules' && dir !== posix.dirname(dir)) {
    if (scopes.has(dir)) return scopes.get(dir);
    dir = posix.dirname(dir);
  }
  assert.fail('missing selected package scope');
}

// Read each row once. Never call the compiled functions or evaluate the
// modules. A package request must resolve from its own parent to a selected
// URL. An unselected copy of the same package cannot stand in.
export async function linkPackageModules(rows, { root, resolve, readPackage, resolveRequire, targets }, mark = () => {}) {
  mark('package-vm');
  assert.equal(typeof vm.SourceTextModule?.prototype.linkRequests, 'function');
  assert.equal(typeof vm.SourceTextModule?.prototype.instantiate, 'function');
  const context = vm.createContext();
  const modules = new Map(), boundaries = new Map(), byUrl = new Map();
  const callers = new Map(), scopes = new Map();
  const counts = { modules: 0, commonjs: 0, json: 0, moduleImports: 0, commonjsImports: 0, builtinImports: 0 };
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (const [index, row] of rows.entries()) {
    mark('package-read-' + (index + 1));
    const bytes = readPackage(row.path, row.bytes);
    assert.equal(bytes.length, row.bytes);
    assert.equal(hash(bytes), row.sha256);
    const url = new URL(row.path, root).href;
    assert.ok(!byUrl.has(url));
    byUrl.set(url, row);
    mark('package-parse-' + (index + 1));
    const source = decoder.decode(bytes);
    if (row.format === 'module') {
      modules.set(row.path, new vm.SourceTextModule(source, { identifier: url, context }));
      counts.modules++;
    } else if (row.format === 'commonjs') {
      vm.compileFunction(source, ['exports', 'require', 'module', '__filename', '__dirname'], { parsingContext: context });
      callers.set(row, literalRequests(row.path, source));
      counts.commonjs++;
    } else {
      assert.equal(row.format, 'json');
      const data = JSON.parse(source);
      if (posix.basename(row.path) === 'package.json') {
        assert.ok(data !== null && typeof data === 'object' && !Array.isArray(data));
        const type = Object.hasOwn(data, 'type') ? data.type : 'commonjs';
        assert.ok(type === 'module' || type === 'commonjs');
        scopes.set(posix.dirname(row.path), type);
      }
      counts.json++;
    }
  }
  // Catalog order can put the governing manifest after the module.
  for (const [index, row] of rows.entries()) {
    mark('package-format-' + (index + 1));
    assert.equal(row.format, packageFormat(row.path, scopes));
  }
  const requires = checkRequires(callers, rows, root, byUrl, resolveRequire, mark);
  const packageTargets = new Map(targets);
  async function target(parent, request) {
    assert.equal(request.phase, 'evaluation');
    assert.deepEqual(Object.keys(request.attributes), []);
    const url = resolve(request.specifier, parent.identifier);
    let names;
    if (isBuiltin(request.specifier)) {
      assert.equal(url, request.specifier.startsWith('node:') ? request.specifier : 'node:' + request.specifier);
      assert.ok(['node:buffer', 'node:crypto', 'node:events', 'node:url'].includes(url));
      counts.builtinImports++;
      names = Object.keys(await import(url));
    } else {
      const row = byUrl.get(url);
      assert.ok(row);
      checkPackageTarget(request.specifier, parent.identifier, url, row.path, packageTargets);
      if (row.format === 'module') {
        counts.moduleImports++;
        return modules.get(row.path);
      }
      assert.equal(row.format, 'commonjs');
      counts.commonjsImports++;
      names = ['default', ...(commonJsNames.get(row.path) ?? [])];
    }
    if (!boundaries.has(url)) {
      boundaries.set(url, new vm.SyntheticModule(names, () => assert.fail('unexpected evaluation'),
        { identifier: url, context }));
    }
    return boundaries.get(url);
  }
  for (const [index, row] of rows.entries()) {
    if (row.format !== 'module') continue;
    const stage = 'package-resolve-' + (index + 1);
    const mod = modules.get(row.path);
    const imports = [];
    for (const [position, request] of mod.moduleRequests.entries()) {
      mark(stage + '-' + (position + 1));
      imports.push(await target(mod, request));
    }
    mark(stage);
    mod.linkRequests(imports);
  }
  for (const [index, row] of rows.entries()) {
    if (row.format !== 'module') continue;
    mark('package-link-' + (index + 1));
    const mod = modules.get(row.path);
    if (mod.status === 'unlinked') mod.instantiate();
    assert.equal(mod.status, 'linked');
  }
  return { context, modules, counts, requires };
}

// Read the selected installed file without following aliases.
function readInstalled(path, expected, root = new URL('../', import.meta.url)) {
  const file = fileURLToPath(new URL(path, root));
  assert.equal(realpathSync(file), file);
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    assert.ok(stat.isFile() && stat.nlink === 1 && stat.size === expected);
    const bytes = Buffer.alloc(expected + 1);
    let used = 0;
    while (used < bytes.length) {
      const n = readSync(fd, bytes, used, bytes.length - used, null);
      if (!n) break;
      used += n;
    }
    assert.equal(used, expected);
    return bytes.subarray(0, used);
  } finally {
    closeSync(fd);
  }
}

// A diagnostic must never evaluate package-provided getters or proxy traps.
function dataSlot(value, name) {
  if (value === null || typeof value !== 'object' || types.isProxy(value)) return;
  const slot = Object.getOwnPropertyDescriptor(value, name);
  if (slot && Object.hasOwn(slot, 'value')) return slot.value;
}

// Give the probe its own caller row. Keep the selected catalog's application
// parents intact so a resolution from a different caller cannot count.
export function installApplicationGuard(selected, register, source = readInstalled, onFailure) {
  const root = new URL('../', import.meta.url);
  assert.equal(new URL(SMOKE_PARENT, root).href, import.meta.url);
  const bytes = read(SMOKE_PARENT);
  const { edges } = selected;
  const rows = [{ path: SMOKE_PARENT, bytes: bytes.length, sha256: hash(bytes), format: 'module' }, ...selected.rows];
  const guard = createApiCreditModuleSourceGuard(root.href, { version: 1, rows, edges },
    Object.freeze((path, expected) => ({ mode: 'SOURCE', source: source(path, expected) })),
    Object.freeze(name => isBuiltin(name)));
  assert.equal(guard.preflight(), 'READY');
  const seen = new Set();
  const key = (url, specifier) => url + '\n' + specifier;
  const resolved = new Map(edges.map(edge => [key(new URL(edge.parent, root).href, edge.specifier), false]));
  // Row zero is this probe. Never include a URL, specifier or package error.
  const indices = onFailure && new Map(rows.map(({ path }, i) => [new URL(path, root).href, i]));
  function observe(operation, url) {
    if (!onFailure) return;
    let status;
    try { status = guard.status(); } catch { status = 'UNKNOWN'; }
    if (status === 'READY') return; // A normal optional lookup may fail.
    const row = indices.get(url);
    const location = row === undefined ? 'unlisted' : 'row-' + row;
    onFailure('hook-' + operation + '-' + status + '-' + location);
  }
  register({
    resolve(specifier, context, next) {
      let result;
      try { result = guard.resolve(specifier, context, next); }
      catch (error) { observe('resolve', dataSlot(context, 'parentURL')); throw error; }
      // The guard checked the original parent and the catalog target.
      const caller = key(context.parentURL, specifier);
      if (resolved.has(caller)) resolved.set(caller, true);
      return result;
    },
    load(url, context, next) {
      let result;
      try { result = guard.load(url, context, next); }
      catch (error) { observe('load', url); throw error; }
      seen.add(url);
      return result;
    },
  });
  return (path, required = [], { deferred = [], cached = false } = {}) => {
    // A package may have caught a hook refusal, or a cached import may
    // have returned a namespace without ever providing bytes to the hook.
    assert.equal(guard.status(), 'READY');
    if (path !== undefined) assert.ok(seen.has(new URL(path, root).href));
    for (const edge of deferred) {
      assert.equal(resolved.get(key(new URL(edge.parent, root).href, edge.specifier)), false);
      assert.equal(seen.has(new URL(edge.path, root).href), cached);
    }
    for (const edge of required) {
      assert.equal(resolved.get(key(new URL(edge.parent, root).href, edge.specifier)), true);
      assert.ok(seen.has(new URL(edge.path, root).href));
    }
  };
}

export function installSmokeGuard(packages, targets, register, source = readInstalled, onFailure) {
  const edges = Array.from(targets, ([specifier, path]) => ({ parent: SMOKE_PARENT, specifier, path }));
  const check = installApplicationGuard({ rows: packages, edges }, register, source, onFailure);
  return specifier => {
    if (specifier !== undefined) assert.ok(targets.has(specifier));
    check(targets.get(specifier));
  };
}

// Each role runs in a fresh process. Only the split issued case adds
// the shared synthetic fixture to the probe's private module map.
async function loadCallers(role, load, install, mark, issued) {
  assert.ok(role === 'buyer' || role === 'provider');
  mark('caller-plan');
  const selected = planInputs(read)[role];
  const entries = role === 'buyer' ? [
    ['src/api-credit-native-package-entries.js', 4, []],
    ['src/x402-official-selected-payment-client.js', 1, ['createOfficialSelectedPaymentClient']],
  ] : [
    ['src/x402-official-selected-settlement-server.js', 1,
      ['createOfficialSelectedSettlementServer', 'createOfficialIssuedFundingPostSelectedSettlementServer']],
  ];
  if (issued) {
    const bytes = read(ISSUED_FIXTURE);
    selected.rows.push({ path: ISSUED_FIXTURE, bytes: bytes.length, sha256: hash(bytes), format: 'module' });
  }
  mark('caller-guard');
  const check = install(selected);
  let adapter;
  for (const [index, [path, count, names]] of entries.entries()) {
    const stage = role + '-caller-' + (index + 1);
    mark(stage);
    const required = selected.edges.filter(edge => edge.parent === path);
    assert.equal(required.length, count);
    const namespace = await load('../' + path);
    mark(stage + '-exports');
    for (const name of names) assert.equal(typeof namespace[name], 'function');
    mark(stage + '-observations');
    check(path, required);
    if (names.length) adapter = namespace;
  }
  return { adapter, check };
}

// The import-only option never invokes a factory or an operator.
export async function checkApplicationImports(role, load, install, mark = () => {}) {
  await loadCallers(role, load, install, mark, false);
}

export async function checkIssuedExchange(role, load, install, line, mark = () => {}) {
  assert.ok(role === 'buyer' ? line === undefined : role === 'provider' && typeof line === 'string');
  const { adapter, check } = await loadCallers(role, load, install, mark, true);
  mark('issued-fixture');
  const fixture = await load('./issued-x402-interop.mjs');
  check(ISSUED_FIXTURE);
  mark('issued-' + role);
  let output;
  if (role === 'buyer') {
    output = await fixture.issuedBuyerLine(adapter.createOfficialSelectedPaymentClient);
  } else {
    await fixture.checkIssuedProviderLine(adapter.createOfficialIssuedFundingPostSelectedSettlementServer, line);
  }
  mark('issued-' + role + '-observations');
  check();
  return output;
}

// Separate opt-in processes. The buyer starts with cached package entries,
// while the provider loads the SDK and Noble on the first public lookup.
export async function checkAssetResolution(role, load, install, mark = () => {}) {
  assert.ok(role === 'buyer' || role === 'provider');
  mark('asset-plan');
  const selected = planInputs(read)[role];
  const payment = 'src/zenon-payment.js';
  const deferred = selected.edges.filter(edge => edge.parent === payment);
  assert.deepEqual(deferred.map(edge => edge.specifier), [...deferredBindings.keys()]);
  mark('asset-guard');
  const check = install(selected);
  if (role === 'buyer') {
    mark('asset-buyer-preload');
    const entries = 'src/api-credit-native-package-entries.js';
    const required = selected.edges.filter(edge => edge.parent === entries);
    assert.equal(required.length, 4);
    await load('../' + entries);
    check(entries, required);
  }
  mark('asset-caller');
  const namespace = await load('../' + payment);
  check(payment, [], { deferred, cached: role === 'buyer' });
  const resolveAsset = ownValue(namespace, 'resolveZenonAsset');
  assert.equal(typeof resolveAsset, 'function');
  for (const [name, token] of [['ZNN', 'zts1znnxxxxxxxxxxxxx9z4ulx'], ['QSR', 'zts1qsrxxxxxxxxxxxxxmrhjll']]) {
    for (const input of [name, token]) {
      const stage = 'asset-' + name + (input === name ? '-alias' : '-parse');
      mark(stage);
      const value = await resolveAsset(input);
      assert.ok(value === token);
      mark(stage + '-observations');
      check(payment, deferred);
    }
  }
}

// The smoke module and the application callers can have different resolution roots.
// Check every catalog edge, including repeated specifiers from different parents.
function resolvePackageTargets({ buyer, provider }, root, resolve, mark, callers) {
  const url = path => new URL(path, root).href;
  mark('parent-url');
  // Probe parent support against this checkout even when only the package
  // directory of a different checkout is readable.
  const probe = new URL('../src/zenon-payment.js', import.meta.url).href;
  assert.equal(resolve('./zenon-payment.js', probe), probe);
  const targets = new Map();
  for (const [role, edges] of [['buyer', buyer.edges], ['provider', provider.edges]]) {
    const lookup = callers ? callers[role].lookup : resolve;
    for (const [index, { parent, specifier, path }] of edges.entries()) {
      mark(role + '-import-' + (index + 1));
      assert.equal(lookup(specifier, url(parent)), url(path));
      if (targets.has(specifier)) assert.equal(targets.get(specifier), path);
      targets.set(specifier, path);
    }
  }
  // The two additional x402 subpaths are used by the smoke step itself.
  for (const subpath of ['http', 'schemas']) {
    const path = 'node_modules/@x402/core/dist/esm/' + subpath + '/index.mjs';
    assert.ok(buyer.packages.some(row => row.path === path));
    targets.set('@x402/core/' + subpath, path);
  }
  // The RPC server names the wrapper directly. Require the smoke import
  // through the package entry point to select the very same ESM file.
  mark('rpc-import');
  assert.ok(buyer.packages.some(row => row.path === WS_ENTRY && row.format === 'module'));
  assert.equal(resolve(RPC_WS_IMPORT, url(RPC_SERVER)), url(WS_ENTRY));
  targets.set(smokeImports.ws, WS_ENTRY);
  const imports = Object.values(smokeImports);
  assert.equal(targets.size, imports.length);
  for (const [index, name] of imports.entries()) {
    mark('smoke-import-' + (index + 1));
    assert.ok(targets.has(name));
    assert.equal(resolve(name, url(SMOKE_PARENT)), url(targets.get(name)));
  }
  return targets;
}

// Exercise the application's pure source guard on the unmodified catalog.
// No loader hooks are registered. The other checkout supplies only dependencies.
export function preflightLinkedCatalog(role, manifest, { root, source, resolve, metadata = lstatSync }, mark) {
  mark(role + '-guard');
  let checked = 0, preflight = true;
  const guard = createApiCreditModuleSourceGuard(root.href, manifest, Object.freeze((path, size) => {
    if (preflight) mark(role + '-guard-row-' + (++checked));
    return { mode: 'SOURCE', source: source(path, size) };
  }), Object.freeze(name => isBuiltin(name)));
  const paths = new Set(manifest.rows.map(row => row.path));
  const absent = new Set();
  for (const path of paths) {
    for (let dir = posix.dirname(path); dir !== '.'; dir = posix.dirname(dir)) {
      const scope = dir + '/package.json';
      if (!paths.has(scope)) absent.add(scope);
    }
  }
  const scopes = [...absent].sort();
  function checkScopes(phase) {
    for (const [index, name] of scopes.entries()) {
      mark(role + '-guard-' + phase + '-scope-' + (index + 1));
      const base = name.startsWith('node_modules/') ? root : new URL('../', import.meta.url);
      // A named entry of any type, including a dangling symlink, is a conflict.
      assert.equal(metadata(new URL(name, base), { throwIfNoEntry: false }), undefined);
    }
  }
  checkScopes('before');
  mark(role + '-guard-preflight');
  assert.equal(guard.preflight(), 'READY');
  assert.equal(checked, paths.size);
  preflight = false;
  const pending = new Set(manifest.edges.map(edge => new URL(edge.parent, root).href + '\n' + edge.specifier));
  return {
    lookup(specifier, parentURL) {
      const key = parentURL + '\n' + specifier;
      assert.ok(pending.has(key));
      const result = guard.resolve(specifier, { parentURL }, (name, context) => ({
        url: resolve(name, context.parentURL),
      }));
      pending.delete(key);
      return result.url;
    },
    finish() {
      checkScopes('after');
      mark(role + '-guard-final');
      assert.equal(pending.size, 0);
      assert.equal(guard.status(), 'READY');
      return { rows: paths.size, absentScopes: scopes.length, resolvedEdges: manifest.edges.length };
    },
  };
}

export async function linkSelectedSources(ports, mark = () => {}, withSuites = false) {
  mark('source-inputs');
  // Pass the very same bytes to both role guards and the VM linker.
  const bytes = new Map();
  function source(path, size) {
    if (!bytes.has(path)) {
      bytes.set(path, path.startsWith('node_modules/') ? ports.readPackage(path, size) : read(path));
    }
    return bytes.get(path);
  }
  const selected = planInputs(source, true);
  const callers = {};
  for (const role of ['buyer', 'provider']) {
    callers[role] = preflightLinkedCatalog(role, selected[role].manifest, { ...ports, source }, mark);
  }
  const targets = resolvePackageTargets(selected, ports.root, ports.resolve, mark, callers);
  const packages = await linkPackageModules(selected.buyer.packages, { ...ports, readPackage: source, targets }, mark);
  mark('package-require-map');
  assert.equal(packages.requires.sha256, REQUIRE_SITES);
  // Inspect namespace keys only. Binding values are uninitialized until evaluation.
  for (const [label, specifier] of Object.entries(smokeImports)) {
    mark('package-exports-' + label);
    const mod = packages.modules.get(targets.get(specifier));
    const provided = Object.getOwnPropertyNames(mod.namespace);
    for (const name of entryNames.get(specifier)) assert.ok(provided.includes(name));
  }
  const result = {
    status: 'SELECTED_PACKAGE_SOURCES_LINKED', packageRowsSha256: PACKAGES, packages: packages.counts,
    requires: packages.requires,
    ...await linkGraphs(selected, source, mark, { ...packages, targets, root: ports.root, resolve: ports.resolve }, withSuites),
    sourceGuards: { buyer: callers.buyer.finish(), provider: callers.provider.finish() },
    applicationsExecuted: 0, packagesEvaluated: 0, moduleAdmission: 'NOT_ESTABLISHED',
  };
  mark('package-link-result');
  requireLinkedCatalogs(result, withSuites);
  return result;
}

function linkInstalled(mark, withSuites = false, root = new URL('../', import.meta.url)) {
  return linkSelectedSources({
    root, resolve: import.meta.resolve, readPackage: (path, size) => readInstalled(path, size, root),
    resolveRequire: (name, parent) => createRequire(parent).resolve(name),
  }, mark, withSuites);
}

// A source comparison may use another checkout's dependencies. Keep the
// applications, suite files and both catalogs anchored to this module.
// The hosted and managed probes always use their own installation.
export async function compareExistingLinks(tree, mark, { runtime = process, physical = realpathSync,
  metadata = lstatSync, link = linkInstalled } = {}) {
  mark('existing-input');
  assert.equal(runtime.env.X402_PACKAGE_SMOKE, undefined);
  assert.equal(runtime.env.X402_PACKAGE_INPUTS, undefined);
  assert.equal(runtime.env.SPV_TASK_SCRATCH, undefined);
  assert.equal(runtime.permission.has('child'), false);
  assert.equal(runtime.permission.has('fs.write'), false);
  for (const flag of ['--no-addons', '--no-experimental-sqlite', '--experimental-import-meta-resolve',
    '--experimental-vm-modules', '--permission']) assert.ok(runtime.execArgv.includes(flag));
  assert.ok(posix.isAbsolute(tree) && tree === posix.resolve(tree) && tree !== '/');
  const path = tree + '/node_modules';
  mark('existing-directory');
  function directory() {
    assert.equal(physical(path), path);
    const info = metadata(path, { bigint: true });
    assert.ok(info.isDirectory());
    return [info.dev, info.ino, info.ctimeNs];
  }
  const before = directory();
  const result = await link(mark, true, pathToFileURL(tree + '/'));
  mark('existing-recheck');
  assert.deepEqual(directory(), before);
  requireLinkedCatalogs(result, true);
  return { ...result, status: 'EXISTING_PACKAGE_SOURCES_LINKED', nodeVersion: runtime.versions.node,
    testsExecuted: 0, freshInstall: 'NOT_ESTABLISHED' };
}

// No hosted dispatch or suite inputs. The source linker needs VM modules.
// The separate export check evaluates installed code without those flags.
async function managedRequest(runtime, request) {
  assert.equal(runtime.platform, 'linux');
  assert.equal(runtime.versions.node, '24.19.0');
  assert.ok(runtime.env.SPV_TASK_SCRATCH && !runtime.stdin.isTTY);
  assert.equal(runtime.env.X402_PACKAGE_SMOKE, undefined);
  assert.equal(runtime.env.X402_PACKAGE_INPUTS, undefined);
  assert.deepEqual(runtime.execArgv, [
    '--no-addons', '--no-experimental-sqlite', '--experimental-import-meta-resolve',
    ...(request === 'link' ? ['--experimental-vm-modules', '--disable-warning=ExperimentalWarning'] : []),
    '--permission',
    '--allow-fs-read=src', '--allow-fs-read=qualification',
    '--allow-fs-read=scripts/x402-runtime-dependency-contract.mjs', '--allow-fs-read=node_modules',
    '--allow-fs-read=package.json', '--allow-fs-read=package-lock.json',
  ]);
  assert.equal(runtime.permission.has('child'), false);
  assert.equal(runtime.permission.has('fs.write'), false);
  assert.equal(await readReceipts(runtime.stdin, request.length + 1), request + '\n');
}

function requireLinkedCatalogs(result, withSuites = false) {
  assert.equal(result.status, 'SELECTED_PACKAGE_SOURCES_LINKED');
  assert.deepEqual(result.sourceGuards, {
    buyer: { rows: 587, absentScopes: 69, resolvedEdges: 9 },
    provider: { rows: 513, absentScopes: 69, resolvedEdges: 4 },
  });
  if (withSuites) {
    assert.equal(result.suites.official.packageImports, 10);
    assert.equal(result.suites.funding.packageImports, 4);
  } else {
    assert.ok(!Object.hasOwn(result, 'suites'));
  }
  assert.equal(result.packageRowsSha256, PACKAGES);
  assert.equal(result.requires.sha256, REQUIRE_SITES);
  assert.equal(result.applicationsExecuted, 0);
  assert.equal(result.packagesEvaluated, 0);
  assert.equal(result.moduleAdmission, 'NOT_ESTABLISHED');
  assert.deepEqual([result.buyer.packageImports, result.buyer.deferredPackageImports,
    result.provider.packageImports, result.provider.deferredPackageImports,
    result.rpc.packageImports, result.probes.packageImports, result.probes.deferredPackageImports],
  [5, 4, 1, 3, 1, 0, 3]);
  const { modules, commonjs, json } = result.packages;
  assert.deepEqual([modules, commonjs, json], [168, 157, 79]);
  return modules + commonjs + json;
}

export async function managedLinkLine(runtime, link) {
  await managedRequest(runtime, 'link');
  const result = await link();
  const packageFiles = requireLinkedCatalogs(result);
  return JSON.stringify({ applicationsExecuted: 0, moduleAdmission: result.moduleAdmission,
    nodeVersion: runtime.versions.node, packageFiles, packagesEvaluated: 0,
    status: result.status }) + '\n';
}

export async function managedExportsLine(runtime, { resolve, load, install }, mark) {
  assert.equal(runtime.env.WS_NO_BUFFER_UTIL, '1');
  assert.equal(runtime.env.WS_NO_UTF_8_VALIDATE, '1');
  await managedRequest(runtime, 'exports');
  await checkInstalledExports(resolve, load, install, mark);
  return JSON.stringify({ applicationsExecuted: 0, checkedEntries: Object.keys(smokeImports).length,
    nodeVersion: runtime.versions.node, status: 'INSTALLED_EXPORTS_MATCHED' }) + '\n';
}

function installExportGuard(packages, targets, onFailure) {
  return installSmokeGuard(packages, targets, registerHooks, readInstalled, onFailure);
}

const importErrors = Object.freeze([
  'MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND', 'ERR_PACKAGE_PATH_NOT_EXPORTED',
  'ERR_REQUIRE_ESM', 'ERR_REQUIRE_ASYNC_MODULE', 'ERR_UNSUPPORTED_DIR_IMPORT',
  'ERR_UNKNOWN_FILE_EXTENSION', 'ERR_IMPORT_ATTRIBUTE_MISSING', 'ERR_ACCESS_DENIED',
]);

export async function checkInstalledExports(resolve, load, install, mark = () => {}) {
  const { buyer, provider } = planInputs(read);
  const targets = resolvePackageTargets({ buyer, provider }, new URL('../', import.meta.url), resolve, mark);
  mark('guard-install');
  let firstFailure;
  const check = install(buyer.packages, targets, detail => { firstFailure ??= detail; });
  const modules = {};
  for (const [label, specifier] of Object.entries(smokeImports)) {
    let stage = 'load-' + label;
    mark(stage);
    try {
      modules[label] = await load(specifier);
      stage = 'guard-' + label;
      mark(stage);
      check(specifier);
    } catch (error) {
      if (firstFailure) mark(stage + '-' + firstFailure);
      else if (stage === 'load-' + label) {
        const code = dataSlot(error, 'code');
        if (importErrors.includes(code)) mark(stage + '-' + code);
      }
      throw error;
    }
  }
  checkExportSurface(modules, mark);
  mark('guard-final');
  check();
}

function ownValue(receiver, name) {
  assert.ok(receiver !== null && (typeof receiver === 'object' || typeof receiver === 'function') && !types.isProxy(receiver));
  const slot = Object.getOwnPropertyDescriptor(receiver, name);
  assert.ok(slot && Object.hasOwn(slot, 'value') && !types.isProxy(slot.value));
  return slot.value;
}

function checkSdkSurface(sdk, mark) {
  // Diagnostics use only the fixed interface names, never values supplied by a package.
  const prototypes = new Map();
  for (const [name, { statics = [], methods = [] }] of Object.entries(sdkClasses)) {
    const stage = 'exports-sdk-' + name;
    mark(stage);
    const type = ownValue(sdk, name);
    assert.equal(typeof type, 'function');
    const prototype = ownValue(type, 'prototype');
    assert.ok(prototype !== null && typeof prototype === 'object');
    prototypes.set(name, prototype);
    for (const [receiver, keys] of [[type, statics], [prototype, methods]]) {
      for (const key of keys) {
        mark(stage + '-' + key);
        assert.equal(typeof ownValue(receiver, key), 'function');
      }
    }
  }
  for (const [name, field, expected] of sdkFields) {
    mark('exports-sdk-model-' + name + '-' + field);
    assert.equal(ownValue(ownValue(sdk, name), field), expected);
  }
  for (const [name, type] of Object.entries(sdkInstances)) {
    mark('exports-sdk-model-' + name);
    const value = ownValue(sdk, name);
    assert.ok(value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === prototypes.get(type));
  }
}

// Methods may live on a base prototype. Stop at the first declaration,
// including a non-callable override, without invoking package accessors.
function checkMethod(receiver, name) {
  while (receiver !== null && receiver !== Object.prototype) {
    assert.ok(typeof receiver === 'object' && !types.isProxy(receiver));
    if (Object.hasOwn(receiver, name)) {
      assert.equal(typeof ownValue(receiver, name), 'function');
      return;
    }
    receiver = Object.getPrototypeOf(receiver);
  }
  assert.fail('Missing method');
}

function checkX402Surface(modules, mark) {
  for (const [role, classes] of Object.entries(x402Methods)) {
    for (const [name, methods] of Object.entries(classes)) {
      const stage = 'exports-x402-' + name;
      mark(stage);
      const type = ownValue(modules[role], name);
      assert.equal(typeof type, 'function');
      const prototype = ownValue(type, 'prototype');
      for (const method of methods) {
        mark(stage + '-' + method);
        checkMethod(prototype, method);
      }
    }
  }
  mark('exports-x402-' + x402Limit);
  assert.ok(ownValue(modules.client, x402Limit) != null);
  for (const name of x402Codecs) {
    mark('exports-x402-' + name);
    assert.equal(typeof ownValue(modules.http, name), 'function');
  }
  for (const name of x402Schemas) {
    mark('exports-x402-' + name + '-parse');
    checkMethod(ownValue(modules.schemas, name), 'parse');
  }
}

function checkExportSurface(modules, mark) {
  const { sdk, ed, hashes, ws } = modules;
  checkSdkSurface(sdk, mark);
  mark('exports-noble');
  const etc = ownValue(ed, 'etc');
  for (const entry of [ownValue(ed, 'verify'), ownValue(etc, 'concatBytes'), ownValue(hashes, 'sha512')]) {
    assert.equal(typeof entry, 'function');
  }
  // The payment module assigns this slot on first use. Inspect it without mutating the package.
  mark('exports-noble-sha512Sync');
  assert.equal(Object.getOwnPropertyDescriptor(etc, 'sha512Sync')?.writable, true);
  checkX402Surface(modules, mark);
  checkRpcExports(ws, mark);
}

function checkRpcExports(ws, mark) {
  mark('exports-ws-WebSocketServer');
  const WebSocketServer = ownValue(ws, 'WebSocketServer');
  assert.equal(typeof WebSocketServer, 'function');
  const prototype = ownValue(WebSocketServer, 'prototype');
  for (const method of ['handleUpgrade', 'close']) {
    mark('exports-ws-' + method);
    assert.equal(typeof ownValue(prototype, method), 'function');
  }
  mark('exports-ws-on');
  checkMethod(prototype, 'on');
  mark('exports-ws-WebSocket');
  const WebSocket = ownValue(ws, 'WebSocket');
  assert.equal(typeof WebSocket, 'function');
  const peer = ownValue(WebSocket, 'prototype');
  for (const method of ['on', 'send']) {
    mark('exports-ws-peer-' + method);
    checkMethod(peer, method);
  }
  mark('exports-ws-peer-bufferedAmount');
  const getter = Object.getOwnPropertyDescriptor(peer, 'bufferedAmount')?.get;
  assert.ok(typeof getter === 'function' && !types.isProxy(getter));
  return { WebSocketServer, WebSocket };
}

// Separate opt-in process. Exercise only the idle server used before the
// provider's first upgrade. No HTTP server, peer or socket is supplied.
export async function checkRpcServer(resolve, load, install, mark = () => {}) {
  const selected = planInputs(read);
  const targets = resolvePackageTargets(selected, new URL('../', import.meta.url), resolve, mark);
  const name = smokeImports.ws;
  mark('guard-install');
  const check = install(selected.buyer.packages, new Map([[name, targets.get(name)]]));
  mark('load-ws');
  const ws = await load(name);
  mark('guard-ws');
  check(name);
  const { WebSocketServer, WebSocket } = checkRpcExports(ws, mark);
  mark('rpc-construct');
  const maxPayload = 64 * 1024;
  const server = new WebSocketServer({ noServer: true, maxPayload, perMessageDeflate: false });
  let failed = false;
  let callbacks = 0;
  try {
    server.on('error', () => { failed = true; });
    mark('rpc-options');
    assert.equal(server.options.noServer, true);
    assert.equal(server.options.maxPayload, maxPayload);
    assert.equal(server.options.perMessageDeflate, false);
    assert.equal(server.options.WebSocket, WebSocket);
    assert.equal(server.clients.size, 0);
    mark('rpc-close');
  } finally {
    server.close(error => { callbacks++; failed ||= error != null; });
  }
  // Allow next-tick completion without waiting on a missing callback.
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(callbacks, 1);
  assert.equal(failed, false);
  mark('guard-final');
  check();
}

async function installed(mode, mark) {
  if (mode === 'rpc-server') {
    assert.equal(process.env.X402_RPC_SERVER, 'true');
    assert.equal(process.permission.has('child'), false);
    assert.equal(process.permission.has('fs.write'), false);
    return checkRpcServer(import.meta.resolve, name => import(name),
      (packages, targets) => installSmokeGuard(packages, targets, registerHooks), mark);
  }
  if (mode === 'buyer-assets' || mode === 'provider-assets') {
    assert.equal(process.env.X402_ASSET_RESOLUTION, 'true');
    return checkAssetResolution(mode === 'buyer-assets' ? 'buyer' : 'provider', name => import(name),
      selected => installApplicationGuard(selected, registerHooks), mark);
  }
  if (mode === 'buyer-callers' || mode === 'provider-callers') {
    return checkApplicationImports(mode === 'buyer-callers' ? 'buyer' : 'provider', name => import(name),
      selected => installApplicationGuard(selected, registerHooks), mark);
  }
  if (mode === 'exports') {
    return checkInstalledExports(import.meta.resolve, name => import(name), installExportGuard, mark);
  }
  fullPackagePlan();
  await checkPackageAdmission(mode, name => import(name));
}

const suites = new Map([
  ['test/official-x402-client-interop.test.js', 4],
  ['test/official-x402-client-resource-server-interop.test.js', 3],
  ['test/official-x402-http-interop.test.js', 6],
  ['test/official-x402-resource-server-interop.test.js', 4],
]);

const fundingSuites = [
  ['test/service-credit-zenon-funding-intake-http-post-v1.test.js', 11],
  ['test/service-credit-zenon-funding-post-v1-payer-recovery.test.js', 11],
  ['test/service-credit-zenon-intake-to-credit-offline.test.js', 1],
  ['test/service-credit-zenon-https-funding-to-service-offline.test.js', 4],
];

// The suite callers use additional named exports beyond the two application
// adapters. These stand-ins are only for the pre-install source pass.
const suiteNames = new Map([
  ...['client', 'server', 'http', 'schemas'].map(label => [smokeImports[label], entryNames.get(smokeImports[label])]),
  [smokeImports.sdk, [...entryNames.get(smokeImports.sdk)]],
]);

// Use the same file order as the receipt checks. Keep these extra sources
// out of both CLI catalogs and the resolver for each of the other graphs.
const suiteGraphs = {
  official: {
    roots: [...suites.keys()],
    requests: [['client', 'schemas'], ['client', 'server', 'http', 'schemas'], ['http'], ['server', 'http', 'schemas']],
    builtins: ['node:assert/strict', 'node:stream/web'],
    extra: ['config', 'mock-payment', 'resource-server', 'buyer', 'env', 'buyer-challenge-body']
      .map(name => 'src/' + name + '.js'),
  },
  funding: {
    roots: fundingSuites.map(([file]) => file),
    requests: fundingSuites.map(() => ['sdk']),
    builtins: ['node:assert/strict', 'node:os'],
    extra: ['activation', 'zenon-funding-intake-http-post-v1', 'client', 'zenon-funding-intake-http',
      'external-holder-grant-descriptor-handoff', 'external-holder-grant-descriptor-handoff-http',
      'zenon-funding-intake-https-owner-v1', 'zenon-funding-observation-producer',
      'zenon-funding-publication-bridge', 'zenon-https-operator-pilot', 'zenon-funding-observation-producer-core',
      'external-holder-grant-descriptor-handoff-http-ingress', 'zenon-durable-http-composition',
      'zenon-durable-https-router'].map(name => 'src/service-credit-' + name + '.js'),
  },
};

export async function linkSuiteSources(selected, source, mark, packages) {
  const result = {};
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (const [role, suite] of Object.entries(suiteGraphs)) {
    mark(role + '-inputs');
    const modules = combinedModules(selected);
    const { roots, requests } = suite;
    assert.equal(roots.length, requests.length);
    for (const path of [...roots, ...suite.extra]) {
      assert.ok(!modules.has(path));
      modules.set(path, decoder.decode(source(path)));
    }
    const edges = [];
    for (const [index, parent] of roots.entries()) {
      for (const label of requests[index]) {
        const specifier = smokeImports[label];
        const edge = { parent, specifier };
        if (packages) {
          // Lookup from test/ may see a different copy than a caller in src/.
          mark(role + '-import-' + (index + 1) + '-' + label);
          edge.path = packages.targets.get(specifier);
          assert.ok(edge.path);
          const url = packages.resolve(specifier, new URL(parent, packages.root).href);
          assert.equal(url, new URL(edge.path, packages.root).href);
        }
        edges.push(edge);
      }
    }
    result[role] = await linkRole(role, { roots, edges, modules, suite }, mark, packages);
  }
  return result;
}

function checkSuite(file, total, line, markFailure) {
  assert.ok(total);
  const expected = { file, success: true, counts: { tests: total, failed: 0, passed: total,
    cancelled: 0, skipped: 0, todo: 0, topLevel: total, suites: 0 } };
  const receipt = JSON.parse(line);
  assert.equal(line, JSON.stringify(receipt) + '\n');
  if (receipt?.file === file && receipt.success === false
      && Number.isSafeInteger(receipt.counts?.failed) && receipt.counts.failed > 0
      && receipt.counts.failed <= total && receipt.counts.topLevel === total
      && Number.isSafeInteger(receipt.firstFailedTest)
      && receipt.firstFailedTest >= 1 && receipt.firstFailedTest <= total) {
    markFailure?.(receipt.firstFailedTest);
  }
  assert.deepEqual(receipt, expected);
}

export function checkInteropReceipt(file, line) {
  checkSuite(file, suites.get(file), line);
}

// Four independent processes write one summary each. Require every result
// in the declared order, even when two suites have identical case counts.
export function checkFundingReceipts(text, mark = () => {}) {
  const lines = text.split('\n');
  assert.equal(lines.pop(), '');
  // A failed process can stop the producer before the remaining suites run.
  // Check the available prefix before rejecting an incomplete group.
  for (const [index, [file, total]] of fundingSuites.entries()) {
    const stage = 'funding-suite-' + (index + 1);
    mark(stage);
    assert.ok(index < lines.length);
    checkSuite(file, total, lines[index] + '\n', number => mark(stage + '-case-' + number));
  }
  mark('funding-receipts');
  assert.equal(lines.length, fundingSuites.length);
}

async function readReceipts(stream, limit) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += chunk.length;
    assert.ok(bytes <= limit);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

if (import.meta.main) {
  let stage = 'plan';
  try {
    const [mode, file] = process.argv.slice(2);
    const withSuites = (mode === '--link-sources' || mode === 'link-installed') && file === '--suites';
    const dispatch = mode === '--plan' && file === '--dispatch';
    assert.equal(process.argv.length, mode === 'receipt' || mode === '--link-existing' || withSuites || dispatch ? 4 : 3);
    if (mode === '--plan') {
      const plan = fullPackagePlan();
      if (dispatch) {
        stage = 'dispatch';
        plan.dispatch = packageDispatch(process.env.X402_PACKAGE_INPUTS);
      }
      process.stdout.write(JSON.stringify(plan) + '\n');
    } else if (mode === '--link-sources') {
      const result = await linkApplicationSources(read, name => { stage = name; }, withSuites);
      process.stdout.write(JSON.stringify(result) + '\n');
    } else if (mode === '--link-existing') {
      const result = await compareExistingLinks(file, name => { stage = name; });
      process.stdout.write(JSON.stringify(result) + '\n');
    } else if (mode === '--managed-links') {
      stage = 'managed-links';
      process.stdout.write(await managedLinkLine(process, () => linkInstalled(name => { stage = name; })));
    } else if (mode === '--managed-exports') {
      stage = 'managed-exports';
      process.stdout.write(await managedExportsLine(process, {
        resolve: import.meta.resolve, load: name => import(name),
        install: installExportGuard,
      }, name => { stage = name; }));
    } else {
      assert.equal(process.env.X402_PACKAGE_SMOKE, 'hosted');
      assert.equal(process.platform, 'linux');
      assert.equal(process.versions.node, '24.19.0');
      stage = 'dispatch';
      assert.ok(packageDispatch(process.env.X402_PACKAGE_INPUTS).modes.includes(mode));
      stage = mode;
      if (mode === 'buyer-issued' || mode === 'provider-issued') {
        assert.equal(process.env.X402_ISSUED_EXCHANGE, 'true');
        assert.equal(process.permission.has('child'), false);
        assert.equal(process.permission.has('fs.write'), false);
        const buyer = mode === 'buyer-issued';
        assert.ok(!(buyer ? process.stdout : process.stdin).isTTY);
        let fetchCalls = 0;
        globalThis.fetch = () => { fetchCalls++; throw new Error('Unexpected fetch'); };
        const input = buyer ? undefined : await readReceipts(process.stdin, 8193);
        const output = await checkIssuedExchange(buyer ? 'buyer' : 'provider', name => import(name),
          selected => installApplicationGuard(selected, registerHooks), input, name => { stage = name; });
        assert.equal(fetchCalls, 0);
        process.stdout.write(buyer ? output : 'FULL_PACKAGE_CHECK_PASS provider-issued\n');
      } else if (mode === 'link-installed') {
        const report = await linkInstalled(name => { stage = name; }, withSuites);
        process.stdout.write(JSON.stringify(report) + '\n');
      } else {
        if (mode === 'receipt') {
          checkInteropReceipt(file, await readReceipts(process.stdin, 1024));
        } else if (mode === 'funding-receipts') {
          checkFundingReceipts(await readReceipts(process.stdin, 1024 * fundingSuites.length),
            name => { stage = name; });
        } else {
          await installed(mode, name => { stage = name; });
        }
        process.stdout.write('FULL_PACKAGE_CHECK_PASS ' + mode + '\n');
      }
    }
  } catch (error) {
    const status = dataSlot(error, 'message') === 'ADMISSION_REFUSED' ? 'REFUSED' : 'UNKNOWN';
    process.stderr.write('FULL_PACKAGE_CHECK_' + status + ' stage=' + stage + '\n');
    process.exitCode = 1;
  }
}
