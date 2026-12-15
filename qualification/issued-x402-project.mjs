// Build only the two dependency rows needed by the installed interop job.
// Never run npm from this module or resolve packages during offline checks.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { staticImportSpecifiers } from '../test/helpers/service-credit-source-boundaries.js';
import { inspectX402RuntimeDependencyText } from '../scripts/x402-runtime-dependency-contract.mjs';

const core = 'node_modules/@x402/core';
const zod = 'node_modules/zod';
const json = path => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8'));

export function projectInputs(manifest, lockText) {
  const { coreVersion, zodVersion } = inspectX402RuntimeDependencyText(manifest, lockText);
  const { packages } = JSON.parse(lockText);
  const root = { name: 'issued-x402-interop', version: '1.0.0', dependencies: { '@x402/core': coreVersion } };
  function pinned(path, version) {
    const { resolved, integrity } = packages[path];
    return { version, resolved, integrity };
  }
  return {
    manifest: { ...root, private: true, type: 'module' },
    lock: { name: root.name, version: root.version, lockfileVersion: 3, requires: true, packages: {
      '': root,
      [core]: { ...pinned(core, coreVersion), dependencies: { zod: '^3.24.2' } },
      [zod]: pinned(zod, zodVersion),
    } },
  };
}

export function applicationSources() {
  const rows = ['api-credit', 'issued-provider'].flatMap(role => json('src/' + role + '-module-catalog.json').rows);
  const sources = new Map();
  const names = new Set(['x402-official-selected-payment-client.js', 'x402-official-selected-settlement-server.js']);
  for (const name of names) {
    const path = 'src/' + name;
    const bytes = readFileSync(new URL('../' + path, import.meta.url));
    const pins = rows.filter(row => row.path === path);
    assert.ok(pins.length > 0);
    for (const pin of pins) checkBytes(pin, bytes);
    sources.set(path, bytes);
    for (const specifier of staticImportSpecifiers(bytes.toString('utf8'))) {
      if (/^\.\/[a-z0-9-]+\.js$/.test(specifier)) names.add(specifier.slice(2));
      else assert.ok(['node:util', 'node:crypto', 'node:url', 'node:buffer',
        '@x402/core/client', '@x402/core/server'].includes(specifier), specifier);
    }
  }
  return sources;
}

export function packageRows() {
  function select(path) {
    return json(path).rows.filter(r => r.path.startsWith(core + '/') || r.path.startsWith(zod + '/'));
  }
  const rows = select('src/api-credit-module-catalog.json');
  assert.deepEqual(rows, select('src/issued-provider-module-catalog.json'));
  assert.equal(rows.length, 22);
  assert.equal(new Set(rows.map(row => row.path)).size, rows.length);
  for (const { path } of rows) {
    assert.match(path, /^node_modules\/(?:@x402\/core|zod)\/(?:[\w-]+\/)*[\w-]+\.(?:js|mjs|json)$/);
  }
  return rows;
}

// Validate the actual installed files before exposing them to the test process.
export function checkBytes(row, bytes) {
  assert.equal(bytes.byteLength, row.bytes);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), row.sha256);
}

export function projectFiles() {
  const text = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const { manifest, lock } = projectInputs(text('package.json'), text('package-lock.json'));
  const files = applicationSources();
  files.set('package.json', Buffer.from(JSON.stringify(manifest) + '\n'));
  files.set('package-lock.json', Buffer.from(JSON.stringify(lock) + '\n'));
  for (const name of ['issued-x402-interop', 'issued-x402-installed']) {
    const path = 'qualification/' + name + '.mjs';
    files.set(path, Buffer.from(text(path)));
  }
  return files;
}

// Only the proposed hosted job stages a new project outside the checkout.
if (import.meta.main) {
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.equal(process.platform, 'linux');
  assert.equal(process.versions.node, '24.19.0');
  const [mode, directory] = process.argv.slice(2);
  const root = realpathSync(process.env.RUNNER_TEMP);
  assert.match(directory, /^issued-[A-Za-z0-9]{10}$/);
  const work = join(root, directory);
  const files = projectFiles();
  const packages = packageRows();
  if (mode === '--stage') {
    mkdirSync(work, { mode: 0o700 });
    for (const dir of ['src', 'qualification']) mkdirSync(join(work, dir));
    for (const [path, bytes] of files) writeFileSync(join(work, path), bytes, { flag: 'wx' });
  } else {
    assert.equal(mode, '--verify');
    function read(path, bytes) {
      const file = join(work, path);
      const stat = lstatSync(file);
      assert.ok(stat.isFile() && stat.nlink === 1 && stat.size === bytes && realpathSync(file) === file);
      return readFileSync(file);
    }
    for (const [path, bytes] of files) assert.deepEqual(read(path, bytes.length), bytes);
    for (const row of packages) checkBytes(row, read(row.path, row.bytes));
    for (const path of [...files.keys(), ...packages.map(row => row.path)]) console.log(path);
  }
}
