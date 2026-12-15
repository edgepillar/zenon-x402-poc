import test from 'node:test';
import assert from 'node:assert/strict';
import { assertLoopbackDependencies, assertServiceImports, checkImport, staticImportSpecifiers }
  from './helpers/service-credit-source-boundaries.js';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CORE_PATH = join(ROOT, 'src', 'service-credit-demo.js');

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

for (const role of ['client', 'loopback-server', 'demo', 'loopback-demo', 'durable-loopback-demo']) {
  test(role + ' imports only its reviewed service credit layers and Node interfaces', () => {
    assertServiceImports(join(ROOT, 'src', 'service-credit-' + role + '.js'));
  });
}

test('the client cannot inherit demo permissions through a new import or re-export', () => {
  for (const edge of [
    'node:http', 'node:fs', 'node:sqlite', 'node:child_process', 'child_process', 'node:net',
    'znn-typescript-sdk', '@x402/core', '../outside.js', './file.js?alias', 'file:///other.js',
    './service-credit-sqlite-store.js', './service-credit-loopback-server.js',
  ]) {
    assert.throws(() => checkImport('service-credit-client', edge), /cannot import/);
  }
  assert.throws(() => checkImport('service-credit-model', 'node:http'), /cannot import/);
  assert.throws(() => checkImport('service-credit-loopback-server', 'node:sqlite'), /cannot import/);
});

test('both loopback demos use the locked runtime dependency contract', assertLoopbackDependencies);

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
