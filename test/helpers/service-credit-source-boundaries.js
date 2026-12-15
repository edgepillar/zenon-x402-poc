import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as vm from 'node:vm';
import { inspectX402RuntimeDependencyText } from '../../scripts/x402-runtime-dependency-contract.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SOURCE = join(ROOT, 'src');

const MODULE_EDGE_PARSER = [
  "import { readFileSync } from 'node:fs';",
  "import { SourceTextModule } from 'node:vm';",
  "const parsed = new SourceTextModule(readFileSync(0, 'utf8'));",
  'process.stdout.write(JSON.stringify(',
  'parsed.moduleRequests.map(request => request.specifier)',
  '));',
].join('');
const DYNAMIC_IMPORT_GUARD = /\bimport(?:(?:\s+)|(?:\/\*[\s\S]*?\*\/)|(?:\/\/[^\r\n\u2028\u2029]*(?:\r\n?|\n|\u2028|\u2029|$)))*\(/u;

// Parse imports and re-exports without linking or evaluating application code.
// The offline suite enables VM modules directly and has no child permission.
export function staticImportSpecifiers(source) {
  assert.doesNotMatch(source, DYNAMIC_IMPORT_GUARD);
  if (typeof vm.SourceTextModule === 'function') {
    return new vm.SourceTextModule(source).moduleRequests.map(request => request.specifier);
  }
  // Direct invocations of the existing suites can lack the VM flag.
  const parser = spawnSync(process.execPath, [
    '--no-warnings', '--no-addons', '--no-experimental-sqlite',
    '--experimental-vm-modules', '--input-type=module', '--eval', MODULE_EDGE_PARSER,
  ], { input: source, encoding: 'utf8', timeout: 5_000, maxBuffer: 64 * 1024 });
  assert.equal(parser.status, 0);
  const edges = JSON.parse(parser.stdout);
  assert.ok(Array.isArray(edges) && edges.every(edge => typeof edge === 'string'));
  return edges;
}

// Each entry combines reviewed layers. A demo's access to HTTP or storage
// must never make those interfaces available to its client or model.
const common = [
  'canonical', 'service-credit-capability',
  'service-credit-model', 'service-credit-original-funding-grant',
];
const client = [...common, 'service-credit-client'];
const http = 'service-credit-http';
const server = 'service-credit-loopback-server';
const ledger = [
  'mock-payment', 'service-credit-activation', 'service-credit-execution-contract',
  'service-credit-execution-receipt', 'service-credit-execution-revision-owner',
  'service-credit-sqlite-store', 'sqlite-database-open-state', 'x402-wire',
];
const composition = 'service-credit-composition';
const durable = [
  'service-credit-backend-original-outcome-reader', 'service-credit-durable-execution-owner',
  'service-credit-durable-http-session', 'service-credit-durable-session-close',
  'service-credit-recorded-http-session-core',
];
const demo = 'service-credit-demo';
const loopback = 'service-credit-loopback-demo';
const durableLoopback = 'service-credit-durable-loopback-demo';
const profiles = new Map([
  ['service-credit-client', client],
  [server, [...common, http, server]],
  [demo, [...client, http, ...ledger, composition, demo]],
  [loopback, [...client, http, ...ledger, server, composition, loopback]],
  [durableLoopback, [...client, http, ...ledger, server, ...durable, durableLoopback]],
]);

const demos = [demo, loopback, durableLoopback];
const interfaces = new Map([
  ['node:async_hooks', [composition, 'service-credit-durable-execution-owner']],
  ['node:buffer', ['service-credit-model']],
  ['node:fs', [...demos, 'service-credit-sqlite-store']],
  ['node:http', [server, loopback, durableLoopback]],
  ['node:os', demos],
  ['node:path', [...demos, 'service-credit-sqlite-store']],
  ['node:perf_hooks', [http]],
  ['node:sqlite', ['service-credit-sqlite-store']],
  ['node:url', [loopback, durableLoopback]],
]);

export function checkImport(name, specifier) {
  if (/^\.\/[a-z0-9-]+\.js$/u.test(specifier)) {
    const target = specifier.slice(2, -3);
    if (client.includes(name)) {
      assert.ok(client.includes(target), name + ' cannot import ' + specifier);
    }
    return target;
  }
  if (specifier !== 'node:crypto' && specifier !== 'node:util') {
    assert.ok(interfaces.get(specifier)?.includes(name), name + ' cannot import ' + specifier);
  }
  return null;
}

export function assertServiceImports(entry) {
  const root = basename(entry, '.js');
  assert.equal(entry, join(SOURCE, root + '.js'));
  assert.ok(lstatSync(SOURCE).isDirectory() && profiles.has(root));
  const allowed = new Set(profiles.get(root));
  const visited = new Set();
  const external = new Set();
  const pending = [root];
  while (pending.length) {
    const name = pending.pop();
    if (visited.has(name)) continue;
    assert.ok(allowed.has(name), root + ' cannot reach ' + name);
    visited.add(name);
    const path = join(SOURCE, name + '.js');
    assert.ok(lstatSync(path).isFile());
    for (const specifier of staticImportSpecifiers(readFileSync(path, 'utf8'))) {
      const local = checkImport(name, specifier);
      if (local === null) external.add(specifier);
      else pending.push(local);
    }
  }
  assert.deepEqual(visited, allowed);
  const required = new Set(['node:crypto', 'node:util']);
  for (const [specifier, owners] of interfaces) {
    if (owners.some(owner => allowed.has(owner))) required.add(specifier);
  }
  assert.deepEqual(external, required);
}

export function assertLoopbackDependencies() {
  const manifest = readFileSync(join(ROOT, 'package.json'), 'utf8');
  const lock = readFileSync(join(ROOT, 'package-lock.json'), 'utf8');
  const { coreDependencyKind } = inspectX402RuntimeDependencyText(manifest, lock);
  assert.equal(coreDependencyKind, 'runtime');
  const pkg = JSON.parse(manifest);
  const locked = JSON.parse(lock).packages[''];
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), [
    '@noble/ed25519', '@noble/hashes', '@x402/core', 'znn-typescript-sdk',
  ]);
  assert.deepEqual(pkg.devDependencies ?? {}, {});
  assert.deepEqual(locked.dependencies, pkg.dependencies);
  assert.deepEqual(locked.devDependencies ?? {}, {});
}
