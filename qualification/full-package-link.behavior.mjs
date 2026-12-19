// Build the real graphs in memory. No VM module is evaluated.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { linkApplicationSources } from './full-package-smoke.mjs';

const read = path => {
  assert.ok(!path.startsWith('node_modules/'));
  return readFileSync(new URL('../' + path, import.meta.url));
};
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

// Change one member and its declaring pins together. A refusal must come
// from the linker, not from a stale source or catalog digest.
function changed(role, path, extra) {
  const catalog = 'src/' + role + '-module-catalog.json';
  const admission = 'src/' + role + '-native-package-admission.js';
  const original = read(catalog);
  const selected = JSON.parse(original);
  const bytes = Buffer.concat([read(path), Buffer.from('\n' + extra + '\n')]);
  const row = selected.rows.find(item => item.path === path);
  Object.assign(row, { bytes: bytes.length, sha256: hash(bytes) });
  const raw = Buffer.from(JSON.stringify(selected));
  const guard = read(admission).toString().replace('CATALOG_BYTES = ' + original.length, 'CATALOG_BYTES = ' + raw.length)
    .replace(hash(original), hash(raw));
  return name => name === catalog ? raw : name === admission ? Buffer.from(guard) : name === path ? bytes : read(name);
}

const buyer = 'src/api-credit-cli.js', provider = 'src/issued-provider-cli.js';
async function refused(role, path, extra, expected) {
  let stage;
  await assert.rejects(linkApplicationSources(changed(role, path, extra), value => { stage = value; }));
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
    buyer: { modules: 181, relativeImports: 485, builtinImports: 336, packageImports: 5 },
    provider: { modules: 107, relativeImports: 321, builtinImports: 215, packageImports: 1 },
    installedFilesChecked: 0, applicationsExecuted: 0,
  });
  for (const path of [buyer, provider, 'src/zenon/native-api-credit-operator-key.js']) assert.equal(counts.get(path), 1);
  assert.equal(counts.get('src/zenon-payment.js'), 2);
});

test('top-level statements and dynamic imports remain unevaluated', async () => {
  const result = await linkApplicationSources(changed('api-credit', buyer,
    "throw new Error('evaluation'); await import('./unused.js');"));
  assert.equal(result.applicationsExecuted, 0);
  assert.equal(result.buyer.relativeImports, 485);
});

test('a named import or re-export missing from an existing module fails linking', async () => {
  await refused('api-credit', buyer, "import { absent } from './api-credit-operator-result.js';", /^buyer-link-/);
  await refused('issued-provider', provider, "export { absent } from './issued-provider-cli-invocation.js';",
    /^provider-link-/);
});

test('the other role cannot supply a local module or authorize a different package caller', async () => {
  await refused('api-credit', buyer, "import './issued-provider-cli.js';", /^buyer-resolve-/);
  await refused('issued-provider', provider, "import '@x402/core/server';", /^provider-resolve-/);
  await refused('api-credit', buyer, "import './canonical.js?other';", /^buyer-resolve-/);
  await refused('api-credit', buyer, "import '../../catalog/src/canonical.js';", /^buyer-resolve-/);
});

test('unavailable builtin, SQLite and package names fail before evaluation', async () => {
  for (const name of ['node:fs', 'node:sqlite']) {
    await refused('api-credit', buyer, "import { absent } from '" + name + "';", /^buyer-link-/);
  }
  await refused('api-credit', 'src/api-credit-native-package-entries.js',
    "import { absent } from '@x402/core/client';", /^buyer-link-/);
});

test('an invalid deferred module stops parsing before any linking of that role', async () => {
  await refused('api-credit', 'src/zenon/sdk105-native-api-credit-application.js', 'export {', /^buyer-parse-/);
});
