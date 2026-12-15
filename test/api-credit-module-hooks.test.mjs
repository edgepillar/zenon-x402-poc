import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire, isBuiltin, registerHooks } from 'node:module';
import test from 'node:test';
import { createApiCreditModuleSourceGuard } from '../src/api-credit-module-source-guard.js';

const root = new URL('../', import.meta.url);
const parent = 'test/api-credit-module-hooks.test.mjs';
const esm = 'src/canonical.js', cjs = 'qualification/api-credit-loader.fixture.cjs';
const url = path => new URL(path, root).href;
const buyer = 'src/api-credit-module-catalog.json', provider = 'src/issued-provider-module-catalog.json';
const files = [[parent, 'module'], [esm, 'module'], [cjs, 'commonjs'], [buyer, 'json'], [provider, 'json']];
const sources = new Map(files.map(([path]) => [path, readFileSync(new URL(path, root))]));
const rows = files.map(([path, format]) => ({
  path, format, bytes: sources.get(path).length,
  sha256: createHash('sha256').update(sources.get(path)).digest('hex'),
}));
function ready() {
  const edges = [{ parent, specifier: 'example', path: esm }];
  const guard = createApiCreditModuleSourceGuard(root.href, { version: 1, rows, edges },
    Object.freeze(path => ({ mode: 'SOURCE', source: sources.get(path) })),
    Object.freeze(name => isBuiltin(name)));
  assert.equal(guard.preflight(), 'READY');
  return guard;
}

test('ordinary Node hooks admit local ESM, CommonJS, JSON and their builtins', async () => {
  const guard = ready(), loaded = new Set();
  const hooks = registerHooks({
    resolve: guard.resolve,
    load(target, context, next) {
      const result = guard.load(target, context, next);
      loaded.add(target);
      return result;
    },
  });
  try {
    const { canonicalJson } = await import('../src/canonical.js');
    assert.equal(canonicalJson({ b: 2, a: 1 }), '{"a":1,"b":2}');
    const require = createRequire(import.meta.url);
    const original = rows.find(row => row.path === esm);
    assert.deepEqual(require('../qualification/api-credit-loader.fixture.cjs'), [original, original]);
    // The guard itself imports node:crypto before registration. Cached
    // dependencies need not receive another load callback.
    for (const target of [url(esm), url(cjs), url(buyer), url(provider), 'node:path']) {
      assert.ok(loaded.has(target), target);
    }
    assert.equal(guard.status(), 'READY');
  } finally {
    hooks.deregister();
  }
});

class ResolveContext {
  parentURL = url(parent);
  importAttributes = {};
  conditions = ['node', 'import'];
}
class LoadContext {
  format = 'module';
  importAttributes = {};
  conditions = ['node', 'import'];
}

test('both hook contexts and the ordinary results pass through by identity', () => {
  const guard = ready(), resolve = new ResolveContext(), load = new LoadContext();
  const target = { url: url(esm), format: 'module' };
  const result = { format: 'module', source: sources.get(esm) };
  assert.equal(guard.resolve('example', resolve, (name, ctx) => {
    assert.equal(ctx, resolve);
    return target;
  }), target);
  assert.equal(guard.load(target.url, load, (name, ctx) => {
    assert.equal(ctx, load);
    return result;
  }), result);
  assert.equal(guard.status(), 'READY');
});

test('incomplete, inherited, accessor and proxy contexts stop before delegation', () => {
  let calls = 0;
  function unexpected() { calls++; }
  for (const [method, Context, key, input] of [
    ['resolve', ResolveContext, 'parentURL', 'example'], ['load', LoadContext, 'format', url(esm)],
  ]) {
    const incomplete = new Context();
    delete incomplete[key];
    const accessor = Object.defineProperty(new Context(), 'conditions', { get: unexpected });
    const proxy = new Proxy(new Context(), { getPrototypeOf: unexpected });
    for (const context of [incomplete, Object.create(new Context()), accessor, proxy]) {
      const guard = ready();
      assert.throws(() => guard[method](input, context, unexpected), /API_CREDIT_MODULE_SOURCE_REFUSED/);
      assert.equal(guard.status(), 'REFUSED');
    }
  }
  assert.equal(calls, 0);
});

test('a class context leaves the original parent, edge, result and byte checks in force', () => {
  for (const next of [
    (name, ctx) => { ctx.parentURL = url(cjs); return { url: url(esm) }; },
    () => ({ url: url(cjs) }),
    () => Object.assign(new ResolveContext(), { url: url(esm) }),
  ]) {
    const guard = ready();
    assert.throws(() => guard.resolve('example', new ResolveContext(), next), /API_CREDIT_MODULE_SOURCE_REFUSED/);
    assert.equal(guard.status(), 'REFUSED');
  }
  const guard = ready();
  const source = Buffer.from(sources.get(esm));
  source[0] ^= 1;
  assert.throws(() => guard.load(url(esm), new LoadContext(), () => ({ format: 'module', source })),
    /API_CREDIT_MODULE_SOURCE_REFUSED/);
  assert.equal(guard.status(), 'REFUSED');
});
