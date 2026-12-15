import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applicationSources, checkBytes, packageRows, projectFiles, projectInputs }
  from '../qualification/issued-x402-project.mjs';

const PACKAGE = readFileSync(new URL('../package.json', import.meta.url), 'utf8');
const LOCK = readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8');
const text = value => JSON.stringify(value) + '\n';
const fixture = () => ({ pkg: JSON.parse(PACKAGE), lock: JSON.parse(LOCK) });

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
