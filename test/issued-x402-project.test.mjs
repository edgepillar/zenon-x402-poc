import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { checkApplicationImports, checkAssetResolution, checkFundingReceipts, checkInstalledExports, checkInteropReceipt,
  checkIssuedExchange, checkRpcServer, managedExportsLine, packageDispatch,
  fullPackagePlan, installApplicationGuard, installSmokeGuard } from '../qualification/full-package-smoke.mjs';
import { admissionLine, requireReady } from '../qualification/api-credit-linux-package-admission.mjs';
import { staticImportSpecifiers } from './helpers/service-credit-source-boundaries.js';
import recoverySummary from '../scripts/recovery-data-reporter.mjs';
import { applicationSources, checkBytes, packageRows, projectFiles, projectInputs }
  from '../qualification/issued-x402-project.mjs';

const PACKAGE = readFileSync(new URL('../package.json', import.meta.url), 'utf8');
const LOCK = readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8');
const text = value => JSON.stringify(value) + '\n';
const fixture = () => ({ pkg: JSON.parse(PACKAGE), lock: JSON.parse(LOCK) });

const dispatchDefaults = {
  scope: 'admission', rpc_server: false, application_imports: false, asset_resolution: false,
  issued_exchange: false, buyer_startup: false, provider_startup: false, official_interop: false, zenon_funding: false,
};

test('the default installation reaches both admissions without selecting installed imports', () => {
  const workflow = readFileSync(new URL('../.github/workflows/package-smoke.yml', import.meta.url), 'utf8');
  const steps = workflow.split('\n      - name: ');
  const [header] = steps;
  const [dispatchHeader] = header.split('\npermissions:');
  assert.match(dispatchHeader, /\non:\n  workflow_dispatch:\n    inputs:\n(?:      .+\n)+$/);
  assert.match(header, /^    if: github\.ref == 'refs\/heads\/main'$/m);
  assert.match(header, /^      X402_PACKAGE_INPUTS: \$\{\{ toJSON\(inputs\) \}\}$/m);
  const inputs = [...dispatchHeader.matchAll(/^      (\w+):\n((?:        .+\n)+)/gm)];
  assert.deepEqual(inputs.map(([, name]) => name), Object.keys(dispatchDefaults));
  assert.match(inputs[0][2], /options:\n          - admission\n          - runtime\n$/);
  for (const [, name, definition] of inputs) {
    assert.match(definition, /^        required: true$/m);
    assert.equal(/^        type: (\w+)$/m.exec(definition)?.[1], name === 'scope' ? 'choice' : 'boolean', name);
    assert.equal(/^        default: (\w+)$/m.exec(definition)?.[1], String(dispatchDefaults[name]), name);
  }
  const plan = steps.findIndex(step => step.includes('full-package-smoke.mjs --plan --dispatch'));
  const install = steps.findIndex(step => step.includes('npm ci --ignore-scripts'));
  assert.ok(plan > 0 && install > plan);
  const dispatch = packageDispatch(text(dispatchDefaults));
  assert.deepEqual(dispatch, { scope: 'admission', modes: ['link-installed', 'buyer', 'provider'], options: [] });
  const checks = steps.slice(install + 1).filter(step => !step.includes('\n        if: inputs.'));
  assert.equal(checks.length, 5);
  const [link, buyer, provider, recheck, checkout] = checks;
  assert.match(link, /full-package-smoke\.mjs link-installed --suites/);
  assert.ok(steps[plan].includes('bash qualification/check-fresh-admission.behavior.sh'));
  assert.ok(steps[plan].includes('python3 -I -S -B qualification/compare-package-tree.behavior.py'));
  const lockCheck = steps[plan].indexOf('\n          python3 -I -S -B qualification/compare-package-tree.py --source-pins-sha256 "$pins" --source-lock\n');
  assert.ok(steps[plan].includes('pins=$(python3') && steps[plan].indexOf('pins=$(python3') < lockCheck);
  assert.ok(lockCheck < steps[plan].indexOf("printf 'pins="));
  assert.match(steps[plan], /digest=\$\(sha256sum < "\$binary"\)/);
  assert.doesNotMatch(steps[plan], /if \[\[.*STARTUP/);
  for (const [admission, role] of [[buyer, 'buyer'], [provider, 'provider']]) {
    assert.ok(admission.includes('\n        run: bash qualification/check-fresh-admission.sh ' + role + '\n'));
    assert.doesNotMatch(admission, /if:|continue-on-error:/);
    for (const [key, output] of Object.entries({
      PINS: 'plan.outputs.pins', ADMISSION_NODE: 'plan.outputs.binary',
      NODE_DIGEST: 'plan.outputs.node_digest', EXPECTED_REPORT: 'installation.outputs.report',
    })) assert.ok(admission.includes(key + ': ${{ steps.' + output + ' }}\n'));
  }
  for (const step of [steps[install], recheck]) {
    assert.match(step, /--check-installed-packages --source-pins-sha256 "\$PINS"/);
    assert.match(step, /compare-package-tree\.py --source-pins-sha256 "\$PINS" --fresh-install\)/);
  }
  assert.match(steps[install], /id: installation\n/);
  assert.ok(steps[install].includes('\'report=%s\\n\' "$report" >> "$GITHUB_OUTPUT"'));
  assert.match(recheck, /!cancelled\(\) && steps\.installation\.outcome == 'success'/);
  assert.match(recheck, /EXPECTED_REPORT: .*steps\.installation\.outputs\.report/);
  assert.ok(recheck.includes('-z "$EXPECTED_REPORT" || "$report" != "$EXPECTED_REPORT"'));
  assert.match(checkout, /git diff --exit-code/);
  assert.match(checkout, /if: always\(\)/);
  assert.ok(checkout.includes("expected='!! node_modules/'"));
  assert.ok(checkout.includes('"$changes" != "$expected"'));
  const runtime = steps.slice(steps.indexOf(provider) + 1, steps.indexOf(recheck));
  assert.equal(steps.at(-1), checkout);
  assert.match(runtime[0], /full-package-smoke\.mjs exports/);
  const scope = "inputs.scope == 'runtime'";
  assert.deepEqual(runtime.map(step => /^        if: (.+)$/m.exec(step)?.[1]),
    [scope, ...Object.keys(dispatchDefaults).slice(1).map(name => scope + ' && inputs.' + name)]);
});

test('each installed option requires runtime scope and selects only its own extra probes', () => {
  const flags = Object.keys(dispatchDefaults).slice(1);
  const probes = [['rpc-server'], ['buyer-callers', 'provider-callers'], ['buyer-assets', 'provider-assets'],
    ['buyer-issued', 'provider-issued'], [], [], ['receipt'], ['funding-receipts']];
  for (let mask = 0; mask < 2 ** flags.length; mask++) {
    const inputs = { ...dispatchDefaults };
    const modes = ['link-installed', 'buyer', 'provider', 'exports'];
    const options = [];
    for (const [index, key] of flags.entries()) {
      if (mask & (1 << index)) {
        inputs[key] = true;
        options.push(key);
        modes.push(...probes[index]);
      }
    }
    if (mask) assert.throws(() => packageDispatch(text(inputs)));
    assert.deepEqual(packageDispatch(text({ ...inputs, scope: 'runtime' })), { scope: 'runtime', modes, options });
  }
});

test('dispatch rejects missing, untyped and unrecognized selections before installation', () => {
  for (const change of [{ scope: undefined }, { scope: 'other' }, { extra: false }, { scope: true }]) {
    assert.throws(() => packageDispatch(text({ ...dispatchDefaults, ...change })));
  }
  for (const flag of Object.keys(dispatchDefaults).slice(1)) {
    for (const value of [undefined, 'false', 'true', 1, null]) {
      assert.throws(() => packageDispatch(text({ ...dispatchDefaults, scope: 'runtime', [flag]: value })));
    }
  }
});

test('the full install plan checks both catalogs without touching installed packages', () => {
  const reads = new Set();
  const plan = fullPackagePlan(path => {
    assert.ok(!path.startsWith('node_modules/'));
    reads.add(path);
    return readFileSync(new URL('../' + path, import.meta.url));
  });
  for (const path of ['package-lock.json', 'package.json', 'src/api-credit-cli.js', 'src/issued-provider-cli.js',
    'src/sqlite-store-owner-channel.js']) {
    assert.ok(reads.has(path));
  }
  assert.deepEqual([plan.status, plan.installedFilesChecked, plan.applicationsExecuted], ['SOURCE_PLAN_ONLY', 0, 0]);
  assert.deepEqual([plan.sdkVersion, plan.coreVersion, plan.packageRows, plan.manifests], ['1.0.5', '2.23.0', 404, 77]);
  assert.deepEqual([plan.buyerSources, plan.providerSources], [183, 110]);
  assert.deepEqual([plan.buyerImports, plan.providerImports], [9, 4]);
});

test('a changed lock, admission, catalog or selected source stops the full install plan', () => {
  for (const file of ['package-lock.json', 'src/api-credit-module-catalog.json', 'src/issued-provider-module-catalog.json',
    'src/issued-provider-native-package-admission.js', 'src/api-credit-cli.js', 'src/issued-provider-cli.js',
    'src/sqlite-store-owner-channel.js']) {
    const source = path => {
      const raw = readFileSync(new URL('../' + path, import.meta.url));
      if (path !== file) return raw;
      if (file.endsWith('admission.js')) return Buffer.from(raw.toString().replace('CATALOG_BYTES', 'CATALOG_OTHER'));
      return Buffer.concat([raw, Buffer.from(' ')]);
    };
    assert.throws(() => fullPackagePlan(source));
  }
});

test('each admission needs one opening and a separate ready observation', () => {
  for (const [opening, current] of [['READY', 'READY'], ['READY', 'UNKNOWN'], ['READY', 'REFUSED'],
    ['REFUSED', 'READY'], ['UNKNOWN', 'READY'], [true, 'READY']]) {
    const calls = [];
    const run = () => requireReady(() => { calls.push('admit'); return opening; }, () => {
      calls.push('state');
      return current;
    });
    if (opening === 'READY' && current === 'READY') run();
    else assert.throws(run, { message: opening === 'REFUSED' ? 'ADMISSION_REFUSED' : 'ADMISSION_UNKNOWN' });
    assert.deepEqual(calls, opening === 'READY' ? ['admit', 'state'] : ['admit']);
  }
});

test('the Linux probe opens only the selected role after its complete line and EOF', async () => {
  for (const [role, name, prefix] of [['buyer', 'api-credit', 'ApiCredit'], ['provider', 'issued-provider', 'IssuedProvider']]) {
    const calls = [];
    async function* input() {
      yield Buffer.from(role);
      yield Buffer.from('\n');
      calls.push('eof');
    }
    const result = await admissionLine(input(), async path => {
      calls.push(path);
      return {
        ['admitNative' + prefix + 'Packages']: () => { calls.push('open'); return 'READY'; },
        ['readNative' + prefix + 'PackageAdmissionState']: () => { calls.push('state'); return 'READY'; },
      };
    }, '24.19.0');
    assert.deepEqual(calls, ['eof', '../src/' + name + '-native-package-admission.js', 'open', 'state']);
    assert.equal(result, text({ nodeVersion: '24.19.0', role, status: 'READY' }));
  }
});

test('an incomplete or additional role never opens an admission and a lost READY yields no line', async () => {
  let calls = 0;
  for (const raw of ['', 'buyer', 'other\n', 'provider\r\n', 'buyer\nx', 'buyer\nprovider\n', 'BUYER\n']) {
    await assert.rejects(admissionLine([Buffer.from(raw)], () => { calls++; }, '24.19.0'));
  }
  await assert.rejects(admissionLine([Buffer.from('buyer\n')], () => { calls++; }, '24.18.0'));
  assert.equal(calls, 0);
  await assert.rejects(admissionLine([Buffer.from('provider\n')], () => ({
    admitNativeIssuedProviderPackages: () => 'READY',
    readNativeIssuedProviderPackageAdmissionState: () => 'UNKNOWN',
  }), '24.19.0'), { message: 'ADMISSION_UNKNOWN' });
});

// Parse the actual callers without linking or evaluating them. Substitute
// package bytes only and simulate a loader that loads each URL once.
function callerExample(fault) {
  const url = path => new URL('../' + path, import.meta.url).href;
  const smoke = 'qualification/full-package-smoke.mjs';
  const sources = new Map([[smoke, readFileSync(new URL(url(smoke)))]]);
  const formats = new Map(), loaded = new Set(), requests = [];
  let hooks, edges;
  function install(selected) {
    edges = selected.edges;
    const rows = selected.rows.map(row => {
      const { path, format } = row;
      formats.set(path, format);
      const synthetic = path.startsWith('node_modules/');
      const bytes = synthetic ? Buffer.from(path) : readFileSync(new URL(url(path)));
      sources.set(path, bytes);
      return synthetic ? { ...row, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') } : row;
    });
    return installApplicationGuard({ rows, edges }, callbacks => { hooks = callbacks; }, path => sources.get(path));
  }
  function visit(parent, specifier, followStatic = true) {
    if (specifier.startsWith('node:')) return;
    const path = specifier.startsWith('.') ? new URL(specifier, url(parent)).href.slice(url('').length)
      : edges.find(edge => edge.parent === parent && edge.specifier === specifier)?.path;
    assert.ok(formats.has(path));
    const format = formats.get(path), result = { url: url(path), format };
    const external = path.startsWith('node_modules/');
    if (external) requests.push(specifier);
    if (fault === 'late-refusal' && specifier === 'znn-typescript-sdk' && loaded.has(path)) {
      result.url = url(parent);
    }
    if (specifier === '@x402/core/client' && loaded.has(path)) {
      if (fault === 'missing-parent') return;
      if (fault === 'other-parent') parent = 'src/api-credit-native-package-entries.js';
      if (fault === 'wrong-target') result.url = url(parent);
    }
    assert.equal(hooks.resolve(specifier, { parentURL: url(parent) }, () => result), result);
    if (loaded.has(path) || (external && fault === 'missing-package') || (parent === smoke && fault === 'cached')) return;
    loaded.add(path);
    const source = sources.get(path);
    hooks.load(result.url, { format }, () => ({ format, source }));
    if (!external && followStatic) for (const child of staticImportSpecifiers(source.toString())) visit(path, child);
  }
  function load(specifier) {
    // Simulate a caught refusal that still returns a plausible namespace.
    if (fault === 'wrong-target' && specifier.endsWith('-payment-client.js')) {
      assert.throws(() => visit(smoke, specifier), /API_CREDIT_MODULE_SOURCE_REFUSED/);
    } else visit(smoke, specifier);
    const unused = () => assert.fail('unexpected factory invocation');
    return { createOfficialSelectedPaymentClient: unused, createOfficialSelectedSettlementServer: unused,
      createOfficialIssuedFundingPostSelectedSettlementServer: fault === 'missing-export' ? undefined : unused };
  }
  return { load, install, requests, loaded, visit };
}

test('both caller catalogs cover the six static package requests with one load per target', async () => {
  const buyer = callerExample(), provider = callerExample();
  await checkApplicationImports('buyer', buyer.load, buyer.install);
  await checkApplicationImports('provider', provider.load, provider.install);
  assert.deepEqual(buyer.requests, ['znn-typescript-sdk', '@x402/core/client', '@noble/ed25519',
    '@noble/hashes/sha2', '@x402/core/client']);
  assert.deepEqual(provider.requests, ['@x402/core/server']);
  assert.deepEqual([buyer.loaded.size, provider.loaded.size], [4 + 4, 10 + 1]);
});

function splitExample(fault) {
  const hooks = callerExample(fault);
  const events = [];
  const client = () => events.push('client');
  const server = line => events.push(['server', line]);
  function finish() {
    if (fault === 'late') {
      assert.throws(() => hooks.visit('qualification/unselected.mjs', '../src/x402-wire.js'),
        /API_CREDIT_MODULE_SOURCE_REFUSED/);
    }
  }
  function load(name) {
    if (name === './issued-x402-interop.mjs') {
      if (fault !== 'missing-fixture') hooks.load(name);
      return {
        issuedBuyerLine(factory) { factory(); finish(); return 'DECLARED\n'; },
        checkIssuedProviderLine(factory, line) { factory(line); finish(); },
      };
    }
    return { ...hooks.load(name), createOfficialSelectedPaymentClient: client,
      createOfficialIssuedFundingPostSelectedSettlementServer: server };
  }
  return { ...hooks, load, events };
}

test('the issued exchange carries only the buyer line across independently guarded roles', async () => {
  const buyer = splitExample(), provider = splitExample();
  const line = await checkIssuedExchange('buyer', buyer.load, buyer.install);
  assert.equal(line, 'DECLARED\n');
  assert.equal(await checkIssuedExchange('provider', provider.load, provider.install, line), undefined);
  assert.deepEqual(buyer.events, ['client']);
  assert.deepEqual(provider.events, [['server', line]]);
  for (const role of [buyer, provider]) assert.ok(role.loaded.has('qualification/issued-x402-interop.mjs'));
  assert.equal(buyer.requests.filter(name => name === '@x402/core/client').length, 2);
  assert.deepEqual(provider.requests, ['@x402/core/server']);
});

test('a missing fixture or package cannot reach either issued factory', async () => {
  for (const role of ['buyer', 'provider']) for (const fault of ['missing-fixture', 'missing-package']) {
    const s = splitExample(fault);
    let stage;
    await assert.rejects(checkIssuedExchange(role, s.load, s.install, role === 'buyer' ? undefined : 'DECLARED\n',
      name => { stage = name; }));
    assert.deepEqual(s.events, []);
    assert.equal(stage, fault === 'missing-fixture' ? 'issued-fixture' : role + '-caller-1-observations');
  }
});

test('neither role can finish after a caught guard refusal in the exchange', async () => {
  for (const role of ['buyer', 'provider']) {
    const s = splitExample('late');
    let stage;
    await assert.rejects(checkIssuedExchange(role, s.load, s.install, role === 'buyer' ? undefined : 'DECLARED\n',
      name => { stage = name; }));
    assert.equal(stage, 'issued-' + role + '-observations');
    assert.equal(s.events.length, 1);
  }
});

test('a shared package load cannot replace a resolution from the second buyer caller', async () => {
  for (const fault of ['missing-parent', 'other-parent', 'wrong-target']) {
    const { load, install, requests } = callerExample(fault);
    let stage;
    await assert.rejects(checkApplicationImports('buyer', load, install, value => { stage = value; }));
    assert.equal(stage, 'buyer-caller-2-observations');
    assert.equal(requests.filter(name => name === '@x402/core/client').length, 2);
  }
});

test('caller and dependency bytes must both reach the guard even when a namespace exists', async () => {
  for (const fault of ['cached', 'missing-package']) {
    const { load, install } = callerExample(fault);
    let stage;
    await assert.rejects(checkApplicationImports('provider', load, install, value => { stage = value; }));
    assert.equal(stage, 'provider-caller-1-observations');
  }
});

test('the caller probe requires the issued provider factory and accepts only known roles', async () => {
  const { load, install } = callerExample('missing-export');
  let stage;
  await assert.rejects(checkApplicationImports('provider', load, install, value => { stage = value; }));
  assert.equal(stage, 'provider-caller-1-exports');
  const calls = [];
  await assert.rejects(checkApplicationImports('other', load, install, value => calls.push(value)));
  assert.deepEqual(calls, []);
});

// Only simulate the public resolver and its three deferred requests. The
// separate source linker covers the payment module's local imports.
const assetTokens = ['zts1znnxxxxxxxxxxxxx9z4ulx', 'zts1qsrxxxxxxxxxxxxxmrhjll'];
const assetLookups = ['ZNN', assetTokens[0], 'QSR', assetTokens[1]];
const assetImports = ['znn-typescript-sdk', '@noble/ed25519', '@noble/hashes/sha2'];
function assetExample(fault, wrongAt) {
  const fixture = callerExample(fault);
  const payment = 'src/zenon-payment.js';
  const entries = 'src/api-credit-native-package-entries.js';
  const inputs = [], callers = [];
  function load(specifier) {
    callers.push(specifier);
    if (specifier === '../' + entries) return fixture.load(specifier);
    assert.equal(specifier, '../' + payment);
    fixture.visit('qualification/full-package-smoke.mjs', specifier, false);
    if (fault === 'early') fixture.visit(payment, assetImports[0]);
    if (fault === 'unexpected-cache') {
      fixture.visit('qualification/full-package-smoke.mjs', '../node_modules/znn-typescript-sdk/dist/index.js');
    }
    if (fault === 'missing-export') return {};
    return { async resolveZenonAsset(input) {
      if (inputs.length === 0) {
        for (const name of assetImports) {
          if (fault === 'omitted' && name === assetImports[2]) continue;
          fixture.visit(fault === 'preload-only' ? entries : payment, name);
        }
      }
      inputs.push(input);
      if (inputs.length === 4 && fault === 'late-refusal') {
        assert.throws(() => fixture.visit(payment, assetImports[0]), /API_CREDIT_MODULE_SOURCE_REFUSED/);
      }
      const index = assetLookups.indexOf(input);
      assert.notEqual(index, -1);
      const tokenIndex = index < 2 ? 0 : 1;
      return assetTokens[index === wrongAt ? 1 - tokenIndex : tokenIndex];
    } };
  }
  return { ...fixture, inputs, callers, load };
}

test('public asset resolution requires three deferred requests with cached and fresh targets', async () => {
  for (const role of ['buyer', 'provider']) {
    const example = assetExample();
    await checkAssetResolution(role, example.load, example.install);
    const buyer = role === 'buyer';
    assert.deepEqual(example.callers, [
      ...(buyer ? ['../src/api-credit-native-package-entries.js'] : []), '../src/zenon-payment.js']);
    assert.deepEqual(example.requests, [
      ...(buyer ? ['znn-typescript-sdk', '@x402/core/client', '@noble/ed25519', '@noble/hashes/sha2'] : []),
      ...assetImports]);
    assert.deepEqual(example.inputs, assetLookups);
    assert.equal(example.loaded.size, buyer ? 6 : 4);
  }
});

test('a preloaded package cannot stand in for a deferred payment request', async () => {
  for (const [role, fault, stage] of [
    ['buyer', 'preload-only', 'asset-ZNN-alias-observations'],
    ['buyer', 'early', 'asset-caller'],
    ['buyer', 'omitted', 'asset-ZNN-alias-observations'],
    ['provider', 'unexpected-cache', 'asset-caller'],
    ['provider', 'missing-package', 'asset-ZNN-alias-observations'],
    ['provider', 'missing-export', 'asset-caller'],
    ['provider', 'cached', 'asset-caller'],
  ]) {
    const example = assetExample(fault);
    let last;
    await assert.rejects(checkAssetResolution(role, example.load, example.install, tag => { last = tag; }));
    assert.equal(last, stage);
    if (fault === 'unexpected-cache') assert.ok(example.loaded.has('node_modules/znn-typescript-sdk/dist/index.js'));
    assert.deepEqual(example.inputs, stage === 'asset-caller' ? [] : ['ZNN']);
  }
});

test('a caught hook refusal on the last token parse invalidates otherwise correct asset results', async () => {
  const example = assetExample('late-refusal');
  let last;
  await assert.rejects(checkAssetResolution('provider', example.load, example.install, tag => { last = tag; }));
  assert.equal(last, 'asset-QSR-parse-observations');
  assert.deepEqual(example.inputs, assetLookups);
});

test('incorrect asset aliases or token round trips stop before the next lookup', async () => {
  for (const [index, stage] of ['ZNN-alias', 'ZNN-parse', 'QSR-alias', 'QSR-parse'].entries()) {
    const example = assetExample(null, index);
    let last;
    await assert.rejects(checkAssetResolution('provider', example.load, example.install, tag => { last = tag; }));
    assert.equal(last, 'asset-' + stage);
    assert.deepEqual(example.inputs, assetLookups.slice(0, index + 1));
  }
});

function smokeExample({ rpcOnly = false } = {}) {
  const url = path => new URL('../' + path, import.meta.url).href;
  const smoke = url('qualification/full-package-smoke.mjs');
  const targets = new Map();
  const requests = [['./zenon-payment.js', url('src/zenon-payment.js'), url('src/zenon-payment.js')]];
  for (const role of ['api-credit', 'issued-provider']) {
    const file = new URL('../src/' + role + '-module-catalog.json', import.meta.url);
    for (const { specifier, parent, path } of JSON.parse(readFileSync(file, 'utf8')).edges) {
      requests.push([specifier, url(parent), url(path)]);
      targets.set(specifier, url(path));
    }
  }
  for (const name of ['http', 'schemas']) {
    targets.set('@x402/core/' + name, url('node_modules/@x402/core/dist/esm/' + name + '/index.mjs'));
  }
  targets.set('ws', url('node_modules/ws/wrapper.mjs'));
  requests.push(['../node_modules/ws/wrapper.mjs', url('qualification/api-credit-linux-rpc-server.mjs'), targets.get('ws')]);
  const unused = () => assert.fail('the export check must not call package methods');
  function api(...names) {
    function Type() { assert.fail('the export check must not construct instances'); }
    for (const name of names) Type.prototype[name] = unused;
    return Type;
  }
  const Address = Object.assign(api('getBytes', 'toString'), { parse: unused, fromPublicKey: unused, coreSize: 20, userByte: 0 });
  const TokenStandard = Object.assign(api('getBytes', 'toString'), { parse: unused, coreSize: 10 });
  const Hash = Object.assign(api('getBytes', 'toString'), { parse: unused, digest: unused });
  const events = { on: unused };
  const WebSocketServer = api('handleUpgrade', 'close');
  const WebSocket = api('send');
  Object.setPrototypeOf(WebSocketServer.prototype, events);
  Object.setPrototypeOf(WebSocket.prototype, events);
  Object.defineProperty(WebSocket.prototype, 'bufferedAmount', { get: unused, configurable: true });
  const modules = {
    'znn-typescript-sdk': {
      Address, TokenStandard, Hash, HashHeight: api('getBytes'), AccountInfo: api(), BalanceInfoListItem: api(), Token: api(),
      Zenon: Object.assign(api(), { getInstance: unused, setNetworkID: unused, setChainID: unused,
        getChainIdentifier: unused, getNetworkID: unused }),
      KeyPair: Object.assign(api('getPublicKey', 'getAddress', 'sign', 'clear'), { fromPrivateKey: unused }),
      AccountBlockTemplate: Object.assign(api('toJson'), { send: unused, fromJson: unused }),
      EMPTY_ADDRESS: Object.create(Address.prototype), EMPTY_HASH: Object.create(Hash.prototype),
      ZNN_ZTS: Object.create(TokenStandard.prototype), QSR_ZTS: Object.create(TokenStandard.prototype),
      BlockTypeEnum: { UserSend: 2 }, SyncState: { SyncDone: 2 },
    },
    '@noble/ed25519': { verify: unused, etc: { concatBytes: unused, sha512Sync: undefined } },
    '@noble/hashes/sha2': { sha512: unused },
    '@x402/core/client': { DEFAULT_MAX_AMOUNT_PER_PAYMENT: 1n,
      x402Client: api('register', 'setSpendControls', 'createPaymentPayload'),
      x402HTTPClient: api('createPaymentPayload', 'getPaymentRequiredResponse', 'encodePaymentSignatureHeader',
        'getPaymentSettleResponse', 'parsePaymentResult') },
    '@x402/core/server': { x402ResourceServer: api('register', 'onBeforeSettle', 'hasRegisteredScheme',
      'findMatchingRequirements', 'validateExtensions', 'getPaymentFlow', 'getExtensions'),
      x402HTTPResourceServer: api('initialize', 'processHTTPRequest', 'processSettlement') },
    '@x402/core/http': { decodePaymentRequiredHeader: unused, decodePaymentResponseHeader: unused,
      decodePaymentSignatureHeader: unused, encodePaymentRequiredHeader: unused, encodePaymentSignatureHeader: unused },
    '@x402/core/schemas': { PaymentRequiredV2Schema: { parse: unused }, PaymentPayloadV2Schema: { parse: unused } },
    ws: { WebSocketServer, WebSocket },
  };
  for (const name of Object.keys(modules)) requests.push([name, smoke, targets.get(name)]);

  // Exercise the real source guard with inert bytes and captured callbacks.
  // No Node hook is registered and no installed path is read.
  let hooks;
  const child = 'node_modules/example/child.cjs';
  const sources = new Map();
  const entries = new Map();
  function install(packages, paths, onFailure) {
    assert.equal(packages.length, 404);
    if (rpcOnly) assert.deepEqual([...paths], [['ws', 'node_modules/ws/wrapper.mjs']]);
    else assert.equal(paths.size, 8);
    const rows = Array.from(paths, ([name, path]) => {
      assert.equal(url(path), targets.get(name));
      const { format } = packages.find(row => row.path === path);
      entries.set(name, { path, format });
      return { path, format };
    });
    rows.push({ path: child, format: 'commonjs' });
    for (const row of rows) {
      const bytes = Buffer.from(row.path);
      sources.set(row.path, bytes);
      row.bytes = bytes.length;
      row.sha256 = createHash('sha256').update(bytes).digest('hex');
    }
    sources.set('qualification/full-package-smoke.mjs', readFileSync(new URL(smoke)));
    return installSmokeGuard(rows, paths, callbacks => { hooks = callbacks; }, path => sources.get(path), onFailure);
  }
  function emit(target, result) {
    assert.equal(hooks.load(target, { format: result.format }, () => result), result);
  }
  function load(name, parentURL = smoke) {
    const target = targets.get(name);
    const { path, format } = entries.get(name);
    const resolved = { url: target, format };
    assert.equal(hooks.resolve(name, { parentURL }, () => resolved), resolved);
    emit(target, { format, source: sources.get(path) });
    return modules[name];
  }
  return { requests, modules, install, load, emit, child: url(child),
    result: { format: 'commonjs', source: Buffer.from(child) },
    miss: () => hooks.resolve('optional', { parentURL: targets.get('znn-typescript-sdk') },
      () => { throw Error('optional lookup'); }),
    failLoad: () => hooks.load(url(child), { format: 'commonjs' }, () => { throw Error('private details'); }),
    resolveChild: result => hooks.resolve('./child.cjs', { parentURL: targets.get('znn-typescript-sdk') }, () => result) };
}

function exportHost() {
  return {
    platform: 'linux', versions: { node: '24.19.0' }, permission: { has: () => false },
    env: { SPV_TASK_SCRATCH: '/managed', WS_NO_BUFFER_UTIL: '1', WS_NO_UTF_8_VALIDATE: '1' },
    stdin: [Buffer.from('exp'), Buffer.from('orts\n')],
    execArgv: [
      '--no-addons', '--no-experimental-sqlite', '--experimental-import-meta-resolve', '--permission',
      '--allow-fs-read=src', '--allow-fs-read=qualification',
      '--allow-fs-read=scripts/x402-runtime-dependency-contract.mjs', '--allow-fs-read=node_modules',
      '--allow-fs-read=package.json', '--allow-fs-read=package-lock.json',
    ],
  };
}

test('managed exports read through EOF and check eight inert entries against both catalogs', async () => {
  const host = exportHost();
  const chunks = host.stdin;
  let ended = false;
  host.stdin = (async function* () { yield* chunks; ended = true; })();
  const sample = smokeExample();
  const loaded = [];
  const result = await managedExportsLine(host, {
    resolve(name, parent) {
      assert.ok(ended);
      const [specifier, caller, url] = sample.requests.shift();
      assert.deepEqual([name, parent], [specifier, caller]);
      return url;
    },
    install: sample.install,
    load(name) {
      assert.equal(sample.requests.length, 0);
      loaded.push(name);
      return sample.load(name);
    },
  });
  assert.deepEqual(loaded, Object.keys(sample.modules));
  assert.equal(result, '{"applicationsExecuted":0,"checkedEntries":8,"nodeVersion":"24.19.0",'
    + '"status":"INSTALLED_EXPORTS_MATCHED"}\n');
});

test('managed exports reject link or hosted requests and altered permissions before resolution', async () => {
  const { env, execArgv } = exportHost();
  let calls = 0;
  for (const change of [
    { stdin: [] }, { stdin: [Buffer.from('link\n')] }, { stdin: [Buffer.from('exports')] },
    { stdin: [Buffer.from('exports\n'), Buffer.from('\n')] }, { stdin: Object.assign(exportHost().stdin, { isTTY: true }) },
    { platform: 'darwin' }, { versions: { node: '24.22.3' } }, { env: { ...env, SPV_TASK_SCRATCH: '' } },
    { env: { ...env, WS_NO_BUFFER_UTIL: '0' } }, { env: { ...env, WS_NO_UTF_8_VALIDATE: undefined } },
    { env: { ...env, X402_PACKAGE_SMOKE: 'hosted' } }, { env: { ...env, X402_PACKAGE_INPUTS: '{}' } },
    { execArgv: execArgv.slice(1) }, { execArgv: [...execArgv, '--experimental-vm-modules'] },
    { execArgv: [...execArgv, '--allow-fs-read=test'] },
    ...['child', 'fs.write'].map(name => ({ permission: { has: value => name === value } })),
  ]) {
    await assert.rejects(managedExportsLine({ ...exportHost(), ...change }, { resolve() { calls++; } }));
  }
  assert.equal(calls, 0);
});

test('managed exports do not report success after a missing SDK or x402 method', async () => {
  for (const [entry, field] of [['znn-typescript-sdk', 'Address'], ['@x402/core/http', 'encodePaymentRequiredHeader']]) {
    const sample = smokeExample();
    assert.ok(Object.hasOwn(sample.modules[entry], field));
    delete sample.modules[entry][field];
    let stage;
    await assert.rejects(managedExportsLine(exportHost(), {
      resolve: () => sample.requests.shift()[2], load: sample.load, install: sample.install,
    }, value => { stage = value; }));
    assert.equal(stage, 'exports-' + (entry.startsWith('@') ? 'x402-' : 'sdk-') + field);
  }
});

test('all application and smoke targets must resolve from their own parents before imports', async () => {
  const { requests, modules, install, load } = smokeExample();
  const loaded = [];
  let index = 0;
  await checkInstalledExports((name, parent) => {
    const [specifier, caller, result] = requests[index++];
    assert.deepEqual([name, parent], [specifier, caller]);
    return result;
  }, name => {
    assert.equal(index, 1 + 9 + 4 + 1 + 8);
    loaded.push(name);
    return load(name);
  }, install);
  assert.deepEqual(loaded, Object.keys(modules));
});

test('ignored parent, wrong target or failed lookup stops before any package load', async () => {
  const { requests } = smokeExample();
  for (const [position, expected] of [[0, 'parent-url'], [5, 'buyer-import-5'], [13, 'provider-import-4'],
    [14, 'rpc-import'], [15, 'smoke-import-1'], [21, 'smoke-import-7'], [22, 'smoke-import-8']]) {
    let stage, index = 0, loads = 0;
    await assert.rejects(checkInstalledExports(() => {
      const result = requests[index++][2];
      if (index - 1 !== position) return result;
      if (position === 13) throw Error('unavailable');
      return result + '?other';
    }, () => { loads++; }, () => assert.fail('early registration'), value => { stage = value; }));
    assert.deepEqual([stage, index, loads], [expected, position + 1, 0]);
  }
});

test('the RPC wrapper must expose the server and peer interfaces without running them', async () => {
  let calls = 0;
  for (const [expected, change] of [
    ['guard-ws', () => {}],
    ['exports-ws-WebSocketServer', ws => { delete ws.WebSocketServer; }],
    ['exports-ws-handleUpgrade', ws => { delete ws.WebSocketServer.prototype.handleUpgrade; }],
    ['exports-ws-close', ws => Object.defineProperty(ws.WebSocketServer.prototype, 'close',
      { get() { calls++; throw Error(); } })],
    ['exports-ws-on', ws => { ws.WebSocketServer.prototype.on = null; }],
    ['exports-ws-WebSocket', ws => { delete ws.WebSocket; }],
    ['exports-ws-peer-on', ws => { Object.setPrototypeOf(ws.WebSocket.prototype, null); }],
    ['exports-ws-peer-send', ws => Object.defineProperty(ws.WebSocket.prototype, 'send',
      { get() { calls++; throw Error(); } })],
    ['exports-ws-peer-bufferedAmount', ws => { delete ws.WebSocket.prototype.bufferedAmount; }],
    ['exports-ws-peer-bufferedAmount', ws => Object.defineProperty(ws.WebSocket.prototype, 'bufferedAmount',
      { value: 0 })],
    ['exports-ws-peer-bufferedAmount', ws => Object.defineProperty(ws.WebSocket.prototype, 'bufferedAmount',
      { get: new Proxy(() => 0, { apply() { calls++; throw Error(); } }) })],
  ]) {
    const s = smokeExample();
    change(s.modules.ws);
    let stage;
    await assert.rejects(checkInstalledExports(() => s.requests.shift()[2],
      name => name === 'ws' && expected === 'guard-ws' ? s.modules.ws : s.load(name),
      s.install, value => { stage = value; }), { code: 'ERR_ASSERTION' });
    assert.equal(stage, expected);
  }
  assert.equal(calls, 0);
});

function rpcExample({ configure = () => {}, close = done => done() } = {}) {
  const s = smokeExample({ rpcOnly: true });
  const log = [];
  const ws = s.modules.ws;
  ws.WebSocketServer = class {
    constructor(options) {
      log.push(options);
      this.options = { ...options, WebSocket: ws.WebSocket };
      this.clients = new Set();
      configure(this);
    }
    on(name, handler) {
      assert.equal(name, 'error');
      this.fail = handler;
    }
    handleUpgrade() { assert.fail('unexpected upgrade'); }
    close(done) {
      log.push('close');
      process.nextTick(() => close(done, this, s));
    }
  };
  const run = () => checkRpcServer(() => s.requests.shift()[2], name => {
    log.push(name);
    return s.load(name);
  }, s.install, stage => { s.stage = stage; });
  return { s, run, log };
}

test('the idle probe uses the G1 RPC options and closes without loading other package roots', async () => {
  const read = file => readFileSync(new URL('../qualification/api-credit-linux-rpc-' + file + '.mjs',
    import.meta.url), 'utf8');
  assert.ok(read('fixture').includes('export const RPC_REQUEST_MAX_BYTES = 64 * 1024;'));
  assert.ok(read('server').includes(
    'new WebSocketServer({ noServer: true, maxPayload: RPC_REQUEST_MAX_BYTES, perMessageDeflate: false })'));
  const { s, run, log } = rpcExample();
  await run();
  assert.deepEqual(log, ['ws', { noServer: true, maxPayload: 65536, perMessageDeflate: false }, 'close']);
  assert.equal(s.stage, 'guard-final');
});

test('the idle probe closes mismatched servers and rejects incomplete or failed close callbacks', async () => {
  for (const configure of [
    server => { server.options.noServer = false; },
    server => { server.options.maxPayload++; },
    server => { server.options.perMessageDeflate = {}; },
    server => { server.options.WebSocket = class {}; },
    server => { server.clients.add({}); },
  ]) {
    const { s, run, log } = rpcExample({ configure });
    await assert.rejects(run(), { code: 'ERR_ASSERTION' });
    assert.equal(s.stage, 'rpc-options');
    assert.equal(log.at(-1), 'close');
  }
  for (const close of [
    () => {},
    done => done(Error()),
    done => { done(); done(); },
    (done, server) => { server.fail(Error()); done(); },
  ]) {
    const { s, run } = rpcExample({ close });
    await assert.rejects(run(), { code: 'ERR_ASSERTION' });
    assert.equal(s.stage, 'rpc-close');
  }
});

test('a caught source refusal during idle close cannot produce a successful result', async () => {
  const { s, run } = rpcExample({ close(done, server, fixture) {
    assert.throws(() => fixture.emit(fixture.child + '?other', fixture.result), /API_CREDIT_MODULE_SOURCE_REFUSED/);
    done();
  } });
  await assert.rejects(run(), { code: 'ERR_ASSERTION' });
  assert.equal(s.stage, 'guard-final');
});

test('failed import or incomplete SDK, Noble or x402 surface cannot satisfy the smoke check', async () => {
  for (const [stage, change] of [
    ['load-ed', () => {}],
    ['exports-sdk-KeyPair-clear', m => { delete m['znn-typescript-sdk'].KeyPair.prototype.clear; }],
    ['exports-sdk-AccountBlockTemplate-fromJson', m => { m['znn-typescript-sdk'].AccountBlockTemplate.fromJson = true; }],
    ['exports-noble', m => { delete m['@noble/ed25519'].etc.concatBytes; }],
    ['exports-noble', m => { delete m['@noble/hashes/sha2'].sha512; }],
    ['exports-x402-x402HTTPClient', m => { delete m['@x402/core/client'].x402HTTPClient; }],
    ['exports-x402-DEFAULT_MAX_AMOUNT_PER_PAYMENT', m => { m['@x402/core/client'].DEFAULT_MAX_AMOUNT_PER_PAYMENT = undefined; }],
  ]) {
    const { requests, modules, install, load } = smokeExample();
    change(modules);
    let last;
    await assert.rejects(checkInstalledExports(() => requests.shift()[2], async name => {
      if (stage === 'load-ed' && name === '@noble/ed25519') throw Error('unavailable');
      return load(name);
    }, install, name => { last = name; }));
    assert.equal(last, stage);
  }
});

async function refusedExport(change, expected) {
  const s = smokeExample();
  change(s.modules);
  let last;
  await assert.rejects(checkInstalledExports(() => s.requests.shift()[2], s.load, s.install, name => { last = name; }),
    { code: 'ERR_ASSERTION' });
  assert.equal(last, expected);
}

function refusedX402(change, expected) {
  return refusedExport(change, 'exports-x402-' + expected);
}

test('the exports probe requires each interop method, header codec and schema parser', async () => {
  const { modules } = smokeExample();
  for (const pkg of ['@x402/core/client', '@x402/core/server']) {
    for (const [name, type] of Object.entries(modules[pkg])) {
      if (typeof type !== 'function') continue;
      for (const method of Object.keys(type.prototype)) {
        await refusedX402(m => { delete m[pkg][name].prototype[method]; }, name + '-' + method);
      }
    }
  }
  for (const name of Object.keys(modules['@x402/core/http'])) {
    await refusedX402(m => { m['@x402/core/http'][name] = true; }, name);
  }
  for (const name of Object.keys(modules['@x402/core/schemas'])) {
    await refusedX402(m => { delete m['@x402/core/schemas'][name].parse; }, name + '-parse');
  }
});

test('inherited methods are usable unless shadowed, without invoking accessors or proxy traps', async () => {
  const schema = m => m['@x402/core/schemas'].PaymentPayloadV2Schema;
  const inherit = m => {
    const value = schema(m);
    Object.setPrototypeOf(value, { parse: value.parse });
    delete value.parse;
    return value;
  };
  const s = smokeExample();
  inherit(s.modules);
  await checkInstalledExports(() => s.requests.shift()[2], s.load, s.install);
  let calls = 0;
  const unexpected = () => { calls++; throw Error(); };
  await refusedX402(m => { inherit(m).parse = null; }, 'PaymentPayloadV2Schema-parse');
  await refusedX402(m => Object.defineProperty(inherit(m), 'parse', { get: unexpected }), 'PaymentPayloadV2Schema-parse');
  await refusedX402(m => Object.setPrototypeOf(inherit(m), new Proxy({}, {
    getOwnPropertyDescriptor: unexpected, getPrototypeOf: unexpected,
  })), 'PaymentPayloadV2Schema-parse');
  await refusedX402(m => Object.defineProperty(m['@x402/core/http'], 'decodePaymentResponseHeader',
    { get: unexpected }), 'decodePaymentResponseHeader');
  await refusedX402(m => Object.defineProperty(m['@x402/core/client'].x402HTTPClient.prototype,
    'parsePaymentResult', { get: unexpected }), 'x402HTTPClient-parsePaymentResult');
  assert.equal(calls, 0);
});

function missingInterface(change, expected) {
  return refusedExport(m => change(m['znn-typescript-sdk'], m['@noble/ed25519'].etc), expected);
}

test('the buyer requires its SDK methods on the selected classes and their own prototypes', async () => {
  for (const [field, change] of [
    ['KeyPair-sign', sdk => { delete sdk.KeyPair.prototype.sign; }],
    ['Address-toString', sdk => { delete sdk.Address.prototype.toString; }], // Object.prototype is still present.
    ['Address-fromPublicKey', sdk => { delete sdk.Address.fromPublicKey; }],
    ['TokenStandard-parse', sdk => { delete sdk.TokenStandard.parse; }],
    ['Hash-parse', sdk => { sdk.Hash.parse = null; }],
    ['HashHeight-getBytes', sdk => { delete sdk.HashHeight.prototype.getBytes; }],
    ['AccountBlockTemplate-toJson', sdk => { delete sdk.AccountBlockTemplate.prototype.toJson; }],
    ['Zenon-setChainID', sdk => { delete sdk.Zenon.setChainID; }],
    ['Zenon-getChainIdentifier', sdk => { delete sdk.Zenon.getChainIdentifier; }],
    ['Zenon-getNetworkID', sdk => { sdk.Zenon.getNetworkID = 1; }],
    ['BalanceInfoListItem', sdk => { sdk.BalanceInfoListItem = () => {}; }],
  ]) await missingInterface(change, 'exports-sdk-' + field);
});

test('the SDK model sizes, enum values and singleton types must match the selected SDK', async () => {
  for (const [field, change] of [
    ['Address-coreSize', sdk => { sdk.Address.coreSize = 19; }],
    ['Address-userByte', sdk => { sdk.Address.userByte = false; }],
    ['TokenStandard-coreSize', sdk => { sdk.TokenStandard.coreSize = 20; }],
    ['BlockTypeEnum-UserSend', sdk => { sdk.BlockTypeEnum.UserSend = 1; }],
    ['SyncState-SyncDone', sdk => { sdk.SyncState.SyncDone = '2'; }],
    ['EMPTY_HASH', sdk => { sdk.EMPTY_HASH = sdk.EMPTY_ADDRESS; }],
    ['QSR_ZTS', sdk => { sdk.QSR_ZTS = {}; }],
    ['ZNN_ZTS', sdk => { delete sdk.ZNN_ZTS; }],
  ]) await missingInterface(change, 'exports-sdk-model-' + field);
});

test('the smoke check neither invokes SDK accessors nor assigns the Noble callback', async () => {
  let calls = 0;
  const get = () => { calls++; return () => {}; };
  await missingInterface(sdk => Object.defineProperty(sdk.KeyPair.prototype, 'getAddress', { get }), 'exports-sdk-KeyPair-getAddress');
  await missingInterface(sdk => Object.defineProperty(sdk.Hash, 'parse', { get }), 'exports-sdk-Hash-parse');
  await missingInterface((_, etc) => Object.defineProperty(etc, 'sha512Sync', { get }), 'exports-noble-sha512Sync');
  await missingInterface((_, etc) => Object.freeze(etc), 'exports-noble-sha512Sync');
  assert.equal(calls, 0);
  const s = smokeExample();
  await checkInstalledExports(() => s.requests.shift()[2], s.load, s.install);
  assert.equal(s.modules['@noble/ed25519'].etc.sha512Sync, undefined);
});

test('the bounded reader checks a repository fixture before installing any hook', () => {
  const path = 'qualification/api-credit-loader.fixture.cjs';
  const url = new URL('../' + path, import.meta.url).href;
  const source = readFileSync(new URL(url));
  const row = { path, format: 'commonjs', bytes: source.length, sha256: createHash('sha256').update(source).digest('hex') };
  const targets = new Map([['fixture', path]]);
  let hooks;
  const open = pin => installSmokeGuard([pin], targets, callbacks => { hooks = callbacks; });
  for (const change of [{ bytes: row.bytes - 1 }, { bytes: row.bytes + 1 }, { sha256: '0'.repeat(64) }]) {
    assert.throws(() => open({ ...row, ...change }), /API_CREDIT_MODULE_SOURCE_REFUSED/);
    assert.equal(hooks, undefined);
  }
  const check = open(row);
  const result = { format: row.format, source };
  assert.equal(hooks.load(url, { format: row.format }, () => result), result);
  check('fixture');
});

test('the smoke guard checks transitive loads and accepts a root already observed as a dependency', async () => {
  const s = smokeExample();
  await checkInstalledExports(() => s.requests.shift()[2], name => {
    if (name === '@noble/ed25519') return s.modules[name];
    const module = s.load(name);
    if (name === 'znn-typescript-sdk') {
      const resolved = { url: s.child, format: 'commonjs' };
      assert.equal(s.resolveChild(resolved), resolved);
      s.emit(s.child, s.result);
      s.load('@noble/ed25519', s.child);
      s.emit('node:path', { format: 'builtin', source: null });
    }
    return module;
  }, s.install);
});

test('the exports probe records the first sticky hook failure without exposing package text', async () => {
  let calls = 0;
  const unexpected = () => { calls++; };
  for (const [error, expected] of [
    [{ code: 'ERR_MODULE_NOT_FOUND' }, 'load-sdk-ERR_MODULE_NOT_FOUND'],
    [{ code: 'unselected error' }, 'load-sdk'],
    [Object.defineProperty({}, 'code', { get: unexpected }), 'load-sdk'],
    [new Proxy({}, { getOwnPropertyDescriptor: unexpected }), 'load-sdk'],
  ]) {
    const s = smokeExample();
    let last;
    await assert.rejects(checkInstalledExports(() => s.requests.shift()[2], () => {
      throw error;
    }, s.install, stage => { last = stage; }), caught => caught === error);
    assert.equal(last, expected);
  }
  assert.equal(calls, 0);
  for (const [detail, fail] of [
    ['resolve-REFUSED-row-2', s => s.resolveChild({ url: s.child + '?other' })],
    ['load-REFUSED-unlisted', s => s.emit(s.child + '?other', s.result)],
    ['load-REFUSED-row-9', s => s.emit(s.child, { ...s.result, format: 'module' })],
    ['load-REFUSED-row-9', s => s.emit(s.child, { ...s.result, responseURL: s.child + '?other' })],
    ['load-REFUSED-row-9', s => s.emit(s.child, { ...s.result, source: Buffer.alloc(s.result.source.length) })],
    ['load-REFUSED-row-9', s => s.emit(s.child, { ...s.result, source: null })],
    ['load-UNKNOWN-row-9', s => s.failLoad()],
    [null, null],
  ]) {
    for (const caught of [false, true]) {
      const s = smokeExample();
      let last, loads = 0;
      await assert.rejects(checkInstalledExports(() => s.requests.shift()[2], name => {
        loads++;
        assert.throws(s.miss, /optional lookup/);
        if (!fail) return s.modules[name];
        const module = s.load(name);
        if (!caught) return fail(s);
        assert.throws(() => fail(s), /API_CREDIT_MODULE_SOURCE_REFUSED/);
        assert.throws(() => s.emit(s.child + '?later', s.result), /API_CREDIT_MODULE_SOURCE_REFUSED/);
        return module;
      }, s.install, value => { last = value; }));
      const stage = caught || !fail ? 'guard-sdk' : 'load-sdk';
      assert.deepEqual([last, loads], [detail ? stage + '-hook-' + detail : stage, 1]);
    }
  }
});

test('a caught refusal during export inspection cannot produce a successful result', async () => {
  const s = smokeExample();
  let last;
  await assert.rejects(checkInstalledExports(() => s.requests.shift()[2], s.load, s.install, value => {
    last = value;
    if (value === 'exports-ws-close') {
      assert.throws(() => s.emit(s.child + '?other', s.result), /API_CREDIT_MODULE_SOURCE_REFUSED/);
    }
  }));
  assert.equal(last, 'guard-final');
});

test('one exact complete summary per official suite is required', () => {
  for (const [name, tests] of [['client', 4], ['client-resource-server', 3], ['http', 6], ['resource-server', 4]]) {
    const file = 'test/official-x402-' + name + '-interop.test.js';
    const counts = { tests, topLevel: tests, passed: tests, suites: 0, failed: 0, cancelled: 0, skipped: 0, todo: 0 };
    const summary = { file, success: true, counts };
    const line = text(summary);
    checkInteropReceipt(file, line);
    for (const invalid of [line + line, line.trim(), text({ ...summary, success: false }),
      text({ ...summary, file: 'other' }), text({ ...summary, counts: { ...counts, tests: tests - 1 } }),
      ...['skipped', 'failed', 'todo', 'cancelled'].map(key => text({ ...summary, counts: { ...counts, [key]: 1 } }))]) {
      assert.throws(() => checkInteropReceipt(file, invalid));
    }
    assert.throws(() => checkInteropReceipt('other', line));
  }
});

async function fundingExamples() {
  const events = [
    ['funding-intake-http-post-v1', 11], ['funding-post-v1-payer-recovery', 11],
    ['intake-to-credit-offline', 1], ['https-funding-to-service-offline', 4],
  ].map(([suite, tests]) => ({
    type: 'test:summary',
    data: { file: process.cwd() + '/test/service-credit-zenon-' + suite + '.test.js', success: true,
      counts: { tests, topLevel: tests, passed: tests, suites: 0, failed: 0, cancelled: 0, skipped: 0, todo: 0 } },
  }));
  return Array.fromAsync(recoverySummary(events));
}

test('Zenon funding requires all four separate SDK suite results in order', async () => {
  const lines = await fundingExamples();
  const [first, second, third, last] = lines;
  const complete = lines.join('');
  checkFundingReceipts(complete);
  assert.throws(() => checkInteropReceipt(JSON.parse(first).file, first));
  for (const other of ['', first, [second, first, third, last].join(''), [first, first, third, last].join(''),
    complete + last, complete.trimEnd(), complete + '\n', complete.replaceAll('\n', '\r\n')]) {
    assert.throws(() => checkFundingReceipts(other));
  }
});

test('no SDK suite can compensate for missing, skipped or failed funding checks', async () => {
  const lines = await fundingExamples();
  for (const line of lines) {
    const row = JSON.parse(line);
    for (const change of [{ success: false }, { file: 'test/official-x402-client-interop.test.js' },
      ...['skipped', 'failed', 'cancelled', 'todo', 'passed', 'tests', 'topLevel', 'suites'].map(key =>
        ({ counts: { ...row.counts, [key]: row.counts[key] + 1 } }))]) {
      assert.throws(() => checkFundingReceipts(lines.join('').replace(line, text({ ...row, ...change }))));
    }
  }
  const changed = lines.map((line, index) => {
    if (index > 1) return line;
    const row = JSON.parse(line);
    for (const key of ['tests', 'topLevel', 'passed']) row.counts[key] += index ? 1 : -1;
    return text(row);
  });
  assert.throws(() => checkFundingReceipts(changed.join('')));

  // A failing process ends the stream early. Keep only the first top-level
  // case number, and never promote the partial stream to a pass.
  const payer = JSON.parse(lines[1]);
  const file = process.cwd() + '/' + payer.file;
  const counts = { ...payer.counts, failed: 2, passed: 9 };
  const summary = { type: 'test:summary', data: { file, success: false, counts } };
  const failure = (testNumber, nesting = 0, source = file) => ({ type: 'test:fail',
    data: { testNumber, nesting, file: source, name: 'PRIVATE_NAME', details: { error: 'PRIVATE_ERROR' } } });
  const report = async (...events) => (await Array.fromAsync(recoverySummary([...events, summary]))).join('');
  const failed = await report(failure(1, 1), failure(7), failure(9));
  const rejectedStage = input => {
    let last;
    assert.throws(() => checkFundingReceipts(input, stage => { last = stage; }));
    return last;
  };
  const row = { file: payer.file, success: false, counts };
  assert.equal(failed, text({ ...row, firstFailedTest: 7 }));
  assert.equal(rejectedStage(lines[0] + failed), 'funding-suite-2-case-7');
  assert.equal(rejectedStage(lines[0] + failed + lines.slice(2).join('')), 'funding-suite-2-case-7');
  assert.equal(rejectedStage(lines[0]), 'funding-suite-2');
  assert.equal(rejectedStage(failed), 'funding-suite-1');
  assert.equal(rejectedStage(lines[0] + text({ ...payer, firstFailedTest: 7 })), 'funding-suite-2');
  for (const change of [{ failed: 0 }, { failed: '1' }, { failed: 12 }, { topLevel: 10 }]) {
    const invalid = { ...row, counts: { ...counts, ...change }, firstFailedTest: 7 };
    assert.equal(rejectedStage(lines[0] + text(invalid)), 'funding-suite-2');
  }
  assert.equal(await report(failure(7, 0, 'other')), text(row));
  for (const value of [0, 12, 1.5, 'PRIVATE_NAME']) {
    assert.equal(await report(failure(value)), text(row));
    assert.equal(rejectedStage(lines[0] + text({ ...row, firstFailedTest: value })), 'funding-suite-2');
  }
});

test('installed POST selects only locked core and Zod without project scripts or SDK', () => {
  const { pkg, lock } = fixture();
  pkg.scripts = { install: 'never copied' };
  lock.packages['node_modules/zod'].optionalDependencies = { unwanted: '*' };
  const selected = projectInputs(text(pkg), text(lock));
  const rows = selected.lock.packages;
  assert.deepEqual(Object.keys(rows), ['', 'node_modules/@x402/core', 'node_modules/zod']);
  assert.deepEqual(selected.manifest.dependencies, { '@x402/core': '2.23.0' });
  assert.deepEqual(rows[''].dependencies, selected.manifest.dependencies);
  assert.equal(selected.manifest.scripts, undefined);
  assert.deepEqual(rows['node_modules/@x402/core'].dependencies, { zod: '^3.24.2' });
  assert.equal(rows['node_modules/zod'].optionalDependencies, undefined);
  for (const name of ['node_modules/@x402/core', 'node_modules/zod']) {
    for (const key of ['resolved', 'integrity', 'version']) assert.equal(rows[name][key], lock.packages[name][key]);
  }
  lock.packages['node_modules/zod'].integrity += 'changed';
  assert.throws(() => projectInputs(text(pkg), text(lock)), { code: 'X402_RUNTIME_DEPENDENCY_CONTRACT' });
});

test('issued POST prepares both application entries and the two interop modules in memory', () => {
  const files = projectFiles();
  assert.deepEqual(JSON.parse(files.get('package.json')), projectInputs(PACKAGE, LOCK).manifest);
  assert.deepEqual(JSON.parse(files.get('package-lock.json')), projectInputs(PACKAGE, LOCK).lock);
  for (const path of ['src/x402-official-selected-payment-client.js',
    'src/x402-official-selected-settlement-server.js', 'src/x402-issued-funding-post-sdk-resource.js',
    'src/x402-official-funding-post-https-request-binding.js', 'qualification/issued-x402-interop.mjs',
    'qualification/issued-x402-installed.mjs']) {
    assert.deepEqual(files.get(path), readFileSync(new URL('../' + path, import.meta.url)));
  }
  assert.ok([...files.keys()].every(path => !path.startsWith('node_modules/')));
});

test('both catalogs agree on the interop package bytes and changed contents fail verification', () => {
  const paths = packageRows().map(row => row.path);
  for (const entry of ['client', 'server', 'http', 'schemas']) {
    assert.ok(paths.includes('node_modules/@x402/core/dist/esm/' + entry + '/index.mjs'));
  }
  assert.ok(paths.includes('node_modules/zod/index.js'));
  const path = 'src/x402-wire.js';
  const bytes = applicationSources().get(path);
  const pin = JSON.parse(readFileSync(new URL('../src/api-credit-module-catalog.json', import.meta.url))).rows
    .find(row => row.path === path);
  checkBytes(pin, bytes);
  assert.throws(() => checkBytes(pin, bytes.subarray(1)));
  bytes[0] ^= 1;
  assert.throws(() => checkBytes(pin, bytes));
});
