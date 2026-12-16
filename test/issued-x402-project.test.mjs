import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkFundingReceipts, checkInteropReceipt, fullPackagePlan, requireReady } from '../qualification/full-package-smoke.mjs';
import recoverySummary from '../scripts/recovery-data-reporter.mjs';
import { applicationSources, checkBytes, packageRows, projectFiles, projectInputs }
  from '../qualification/issued-x402-project.mjs';

const PACKAGE = readFileSync(new URL('../package.json', import.meta.url), 'utf8');
const LOCK = readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8');
const text = value => JSON.stringify(value) + '\n';
const fixture = () => ({ pkg: JSON.parse(PACKAGE), lock: JSON.parse(LOCK) });

test('the full install plan checks both catalogs without touching installed packages', () => {
  const reads = new Set();
  const plan = fullPackagePlan(path => {
    assert.ok(!path.startsWith('node_modules/'));
    reads.add(path);
    return readFileSync(new URL('../' + path, import.meta.url));
  });
  for (const path of ['package-lock.json', 'package.json', 'src/api-credit-cli.js', 'src/issued-provider-cli.js']) {
    assert.ok(reads.has(path));
  }
  assert.deepEqual([plan.status, plan.installedFilesChecked, plan.applicationsExecuted], ['SOURCE_PLAN_ONLY', 0, 0]);
  assert.deepEqual([plan.sdkVersion, plan.coreVersion, plan.packageRows, plan.manifests], ['1.0.5', '2.23.0', 404, 77]);
  assert.deepEqual([plan.buyerSources, plan.providerSources], [182, 108]);
});

test('a changed lock, admission, catalog or selected source stops the full install plan', () => {
  for (const file of ['package-lock.json', 'src/api-credit-module-catalog.json', 'src/issued-provider-module-catalog.json',
    'src/issued-provider-native-package-admission.js', 'src/api-credit-cli.js', 'src/issued-provider-cli.js']) {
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
