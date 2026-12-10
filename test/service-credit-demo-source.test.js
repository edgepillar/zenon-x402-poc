import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CORE_PATH = join(ROOT, 'src', 'service-credit-demo.js');

const MODULE_EDGE_PARSER = [
  "import { readFileSync } from 'node:fs';",
  "import { SourceTextModule } from 'node:vm';",
  "const parsed = new SourceTextModule(readFileSync(0, 'utf8'));",
  'process.stdout.write(JSON.stringify(',
  'parsed.moduleRequests.map(request => request.specifier)',
  '));',
].join('');
const DYNAMIC_IMPORT_GUARD = /\bimport(?:(?:\s+)|(?:\/\*[\s\S]*?\*\/)|(?:\/\/[^\r\n\u2028\u2029]*(?:\r\n?|\n|\u2028|\u2029|$)))*\(/u;

function staticImportSpecifiers(source) {
  const parsed = spawnSync(process.execPath, [
    '--no-warnings',
    '--experimental-vm-modules',
    '--input-type=module',
    '--eval',
    MODULE_EDGE_PARSER,
  ], {
    encoding: 'utf8',
    input: source,
    timeout: 5_000,
    maxBuffer: 64 * 1024,
  });
  assert.equal(parsed.status, 0);
  assert.doesNotMatch(source, DYNAMIC_IMPORT_GUARD);
  const specifiers = JSON.parse(parsed.stdout);
  assert.equal(Array.isArray(specifiers), true);
  assert.equal(specifiers.every(specifier => typeof specifier === 'string'), true);
  return specifiers;
}

function localImportSpecifiers(path) {
  return staticImportSpecifiers(readFileSync(path, 'utf8'));
}

function importClosure(entry) {
  const visited = new Set();
  const external = new Set();
  const pending = [entry];
  while (pending.length > 0) {
    const current = pending.pop();
    if (visited.has(current)) continue;
    visited.add(current);
    for (const specifier of localImportSpecifiers(current)) {
      if (!specifier.startsWith('.')) {
        external.add(specifier);
        continue;
      }
      const target = resolve(dirname(current), specifier);
      const fromSourceRoot = relative(join(ROOT, 'src'), target);
      assert.equal(
        fromSourceRoot !== ''
          && fromSourceRoot !== '..'
          && !fromSourceRoot.startsWith('../')
          && !isAbsolute(fromSourceRoot),
        true,
      );
      pending.push(target);
    }
  }
  return external;
}

test('module-edge extraction covers same-line imports and both re-export forms', () => {
  assert.deepEqual(staticImportSpecifiers([
    "const local = 1; import primary from 'module-default';",
    "import { named } from 'module-named'; import 'module-side-effect';",
    "export * from 'module-star-export';",
    "export { named as renamed } from 'module-named-export'; export { local };",
  ].join(' ')), [
    'module-default',
    'module-named',
    'module-side-effect',
    'module-star-export',
    'module-named-export',
  ]);
  for (const dynamicImport of [
    "const loaded = import('module-direct');",
    "const loaded = import \n\t ('module-whitespace');",
    "const loaded = import/*comment*/('module-block-comment');",
    "const loaded = import /* first */ \n /* second */ ('module-multiple-comments');",
    "const loaded = import // comment\n ('module-line-comment');",
  ]) {
    assert.throws(() => staticImportSpecifiers(dynamicImport));
  }
});

test('core imports stay within local source and the offline Node interfaces', () => {
  const allowedBuiltins = new Set([
    'node:async_hooks',
    'node:buffer',
    'node:crypto',
    'node:fs',
    'node:os',
    'node:path',
    'node:perf_hooks',
    'node:sqlite',
    'node:util',
  ]);
  for (const specifier of importClosure(CORE_PATH)) {
    assert.ok(allowedBuiltins.has(specifier), `unexpected demo dependency: ${specifier}`);
  }
});

test('package script and documentation preserve the isolated non-benchmark boundary', () => {
  const packageJson = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.equal(packageJson.scripts['demo:service-credit'], 'node src/service-credit-demo-cli.js');
  assert.equal(packageJson.scripts.demo, 'node src/demo.js');
  assert.equal(packageJson.scripts.server, 'node src/server-cli.js');
  assert.equal(packageJson.scripts.buyer, 'node src/buyer-cli.js');
  const demoSource = readFileSync(CORE_PATH, 'utf8');
  assert.equal(
    demoSource.includes("import { createServiceCreditAuthorization } from './service-credit-client.js';"),
    true,
  );
  assert.equal(demoSource.includes('const authorization = `ServiceCredit ${'), false);
  for (const path of [
    join(ROOT, 'PROJECT_REFERENCE.md'),
    join(ROOT, 'SECURITY_REFERENCE.md'),
    join(ROOT, 'docs', 'IMPLEMENTATION_PLAN.md'),
  ]) {
    const document = readFileSync(path, 'utf8');
    assert.equal(document.includes('npm run --silent demo:service-credit'), true);
    assert.equal(document.includes('not a benchmark'), true);
    assert.equal(document.includes('three unique'), true);
    assert.equal(document.includes('exact replay'), true);
    assert.equal(document.includes('not additional Zenon transfers or x402 settlements'), true);
    assert.equal(
      document.includes('The filesystem boundary requires a POSIX reliable local filesystem'),
      true,
    );
    assert.equal(
      document.toLowerCase().includes('client-key generation, recovery, and lifecycle'),
      true,
    );
    assert.equal(document.toLowerCase().includes('not implemented'), true);
    assert.equal(document.includes('createServiceCreditAuthorization'), true);
    assert.equal(
      document.includes('bearer-like single-request credential material'),
      true,
    );
    assert.equal(document.includes('authenticated future transport'), true);
    assert.equal(document.includes('JavaScript strings cannot be reliably erased'), true);
    assert.equal(
      document.includes('Successful serialization proves only cryptographic consistency'),
      true,
    );
    assert.equal(document.includes('header payload contains only the six-field proof'), true);
    assert.equal(document.includes('identical out-of-band request context'), true);
    assert.equal(document.includes('route `service-credit.execute.v1`'), true);
    assert.equal(
      document.includes('shared client-and-handler wire module is a possible later refactor'),
      true,
    );
  }
});
