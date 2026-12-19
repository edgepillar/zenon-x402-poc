// Build the real graphs in memory. No VM module is evaluated.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { linkApplicationSources, linkPackageModules, linkRpcSources } from './full-package-smoke.mjs';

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
    rpc: { modules: 72, relativeImports: 178, builtinImports: 127, packageImports: 1 },
    installedFilesChecked: 0, applicationsExecuted: 0,
  });
  for (const path of [buyer, provider, 'src/zenon/native-api-credit-operator-key.js']) assert.equal(counts.get(path), 1);
  assert.equal(counts.get('src/zenon-payment.js'), 2);
  assert.equal(counts.get('qualification/api-credit-linux-rpc-server.mjs'), 1);
  assert.equal(counts.get('qualification/api-credit-linux-rpc-fixture.mjs'), 1);
});

test('RPC linking requires the server, fixture and selected wrapper without starting a listener', async () => {
  const server = 'qualification/api-credit-linux-rpc-server.mjs';
  const fixture = 'qualification/api-credit-linux-rpc-fixture.mjs';
  const wrapper = '../node_modules/ws/wrapper.mjs';
  for (const [path, find, replacement, expected] of [
    [server, wrapper, '../node_modules/other/wrapper.mjs', 'rpc-resolve-1'],
    [server, wrapper, 'ws', 'rpc-resolve-1'],
    [server, 'WebSocketServer', 'MissingServer', 'rpc-link-1'],
    [fixture, 'sha256Hex', 'absent', 'rpc-link-1'],
    [server, "import { WebSocketServer } from '" + wrapper + "';", '', 'rpc-inputs'],
  ]) {
    const updated = read(path).toString().replace(find, replacement);
    assert.notEqual(updated, read(path).toString());
    let stage;
    await assert.rejects(linkApplicationSources(name => name === path ? Buffer.from(updated) : read(name),
      value => { stage = value; }));
    assert.equal(stage, expected);
  }
});

test('the RPC entry binds the selected ESM wrapper without evaluating it or a same-name substitute', async () => {
  const path = 'node_modules/ws/wrapper.mjs';
  const selected = {};
  for (const [role, catalog] of [['buyer', 'api-credit'], ['provider', 'issued-provider']]) {
    const { rows } = JSON.parse(read('src/' + catalog + '-module-catalog.json'));
    selected[role] = { modules: new Map(rows.filter(row => row.path.startsWith('src/'))
      .map(row => [row.path, read(row.path).toString()])) };
  }
  for (const name of ['WebSocketServer', 'OtherServer']) {
    const graph = packageGraph({}, [
      [path, ['module', 'export class ' + name + ' {} throw Error();']],
      ['node_modules/other/wrapper.mjs', ['module', 'export class WebSocketServer {}']],
    ]);
    const packages = await graph.run();
    let stage;
    const linking = linkRpcSources(selected, read, value => { stage = value; }, packages);
    if (name === 'WebSocketServer') assert.equal((await linking).modules, 72);
    else {
      await assert.rejects(linking, { name: 'SyntaxError' });
      assert.equal(stage, 'rpc-link-1');
    }
    assert.equal(packages.modules.get(path).status, 'linked');
  }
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

// No installed files or filesystem resolution. The throwing bodies also
// distinguish parsing and instantiation from running either kind of module.
function packageGraph(changes = {}, extra = []) {
  const root = 'file:///selected/';
  const sources = new Map([
    ['node_modules/example/index.js', ['module',
      "import { Buffer } from 'node:buffer'; import { value } from './cycle.js'; export { value }; throw Error();"]],
    ['node_modules/example/cycle.js', ['module',
      "import './index.js'; import { bech32 } from 'bech32'; export const value = bech32; await import('./deferred.js');"]],
    ['node_modules/bech32/dist/index.js', ['commonjs', "throw Error();"]],
    ['node_modules/example/package.json', ['json', '{"type":"module"}']],
    ...extra,
  ]);
  const reads = [], requests = [], stages = [];
  const data = new Map(), rows = [];
  for (const [path, [format, original]] of sources) {
    const bytes = Buffer.from(changes[path] ?? original);
    data.set(path, bytes);
    rows.push({ path, format, bytes: bytes.length, sha256: hash(bytes) });
  }
  const ports = {
    root,
    resolveRequire() { assert.fail('unexpected CommonJS request'); },
    readPackage(path) { reads.push(path); return data.get(path); },
    resolve(name, parent) {
      requests.push([name, parent]);
      if (name === 'bech32') return root + 'node_modules/bech32/dist/index.js';
      return new URL(name, parent).href;
    },
  };
  return { data, reads, requests, stages, ports, run: () => linkPackageModules(rows, ports, stage => stages.push(stage)) };
}

test('selected ESM cycles link from the declaring parents while CommonJS and deferred code stay inert', async () => {
  const graph = packageGraph();
  const { counts, modules } = await graph.run();
  assert.deepEqual(counts, { modules: 2, commonjs: 1, json: 1, moduleImports: 2, commonjsImports: 1, builtinImports: 1 });
  assert.deepEqual(graph.reads, [...graph.data.keys()]);
  assert.deepEqual([...modules.values()].map(mod => mod.status), ['linked', 'linked']);
  assert.deepEqual(graph.requests, [
    ['node:buffer', 'file:///selected/node_modules/example/index.js'],
    ['./cycle.js', 'file:///selected/node_modules/example/index.js'],
    ['./index.js', 'file:///selected/node_modules/example/cycle.js'],
    ['bech32', 'file:///selected/node_modules/example/cycle.js'],
  ]);
});

test('the package linker rejects changed bytes before resolution, including unused JSON', async () => {
  for (const [index, path] of [...packageGraph().data.keys()].entries()) {
    const graph = packageGraph();
    graph.data.get(path)[0] ^= 1;
    await assert.rejects(graph.run());
    assert.equal(graph.stages.at(-1), 'package-read-' + (index + 1));
    assert.deepEqual(graph.requests, []);
  }
});

test('even newly pinned syntax errors in ESM, CommonJS and JSON fail before linking', async () => {
  for (const [index, path] of [...packageGraph().data.keys()].entries()) {
    const graph = packageGraph({ [path]: '{' });
    // Errors created in the VM have a different constructor.
    await assert.rejects(graph.run(), { name: 'SyntaxError' });
    assert.equal(graph.stages.at(-1), 'package-parse-' + (index + 1));
    assert.deepEqual(graph.requests, []);
  }
});

test('a sibling installation, a builtin substitution or a request with attributes cannot satisfy the graph', async () => {
  for (const resolved of ['file:///sibling/node_modules/example/cycle.js', 'node:events',
    'file:///selected/node_modules/example/cycle.js?other', 'file:///selected/node_modules/example/package.json']) {
    const graph = packageGraph();
    const original = graph.ports.resolve;
    graph.ports.resolve = (name, parent) => name === './cycle.js' ? resolved : original(name, parent);
    await assert.rejects(graph.run());
    assert.equal(graph.stages.at(-1), 'package-resolve-1');
  }
  const graph = packageGraph({ 'node_modules/example/index.js': "import './package.json' with { type: 'json' };" });
  await assert.rejects(graph.run());
  assert.equal(graph.stages.at(-1), 'package-resolve-1');
});

test('missing named bindings in a real ESM dependency or a declared CommonJS boundary fail instantiation', async () => {
  for (const name of ['./cycle.js', 'bech32', 'node:buffer']) {
    const graph = packageGraph({ 'node_modules/example/index.js': "export { absent } from '" + name + "';" });
    await assert.rejects(graph.run(), /absent/);
    assert.equal(graph.stages.at(-1), 'package-link-1');
  }
});

const first = 'node_modules/bech32/dist/index.js';
const second = 'node_modules/example/second.js';
const local = path => '/selected/' + path;

test('CommonJS links retain duplicate sites, cycles, JSON and builtins without running a body', async () => {
  const graph = packageGraph({
    [first]: "throw Error(); const a = require('second'); const b = require('second');",
  }, [[second, ['commonjs', 'const back = require("first"); const data = require("./package.json"); ' +
    "const sys = fallback || require('buffer'); throw Error();"]]]);
  const seen = [];
  graph.ports.resolveRequire = (name, parent) => {
    seen.push([name, parent]);
    return ({ first: local(first), second: local(second), buffer: 'buffer',
      './package.json': local('node_modules/example/package.json') })[name];
  };
  const { requires } = await graph.run();
  assert.deepEqual(seen, [
    ['second', graph.ports.root + first], ['second', graph.ports.root + first], ['first', graph.ports.root + second],
    ['./package.json', graph.ports.root + second], ['buffer', graph.ports.root + second],
  ]);
  const sites = [[3, 'second', 5], [3, 'second', 5], [5, 'first', 3], [5, './package.json', 4], [5, 'buffer', 'buffer']];
  assert.deepEqual(requires,
    { commonjs: 3, json: 1, builtins: 1, optional: 0, sha256: hash(JSON.stringify(sites) + '\n') });
});

test('CommonJS checks distinguish different selected copies of the same package by parent', async () => {
  const code = "const dependency = require('same');";
  const nested = 'node_modules/example/node_modules/same/index.js';
  const top = 'node_modules/same/index.js';
  const graph = packageGraph({ [first]: code }, [[second, ['commonjs', code]],
    [nested, ['commonjs', 'throw Error();']], [top, ['commonjs', 'throw Error();']]]);
  graph.ports.resolveRequire = (_, parent) => local(parent === graph.ports.root + second ? nested : top);
  const correct = await graph.run();
  graph.ports.resolveRequire = () => local(top);
  const flattened = await graph.run();
  assert.equal(correct.requires.commonjs, 2);
  assert.notEqual(correct.requires.sha256, flattened.requires.sha256);
});

test('missing, external, wrong-format and substituted CommonJS requests identify the precise site', async () => {
  for (const target of [null, '/other/node_modules/example/second.js', local('node_modules/example/index.js'),
    'node:buffer', 'buffer', second]) {
    const graph = packageGraph({ [first]: "const one = require('crypto'); const two = require('second');" },
      [[second, ['commonjs', 'throw Error();']]]);
    graph.ports.resolveRequire = name => {
      if (name === 'crypto') return name;
      if (target === null) throw Error('missing');
      return target;
    };
    await assert.rejects(graph.run());
    assert.equal(graph.stages.at(-1), 'package-require-3-2');
  }
  const graph = packageGraph({ [first]: "const one = require('buffer');" });
  graph.ports.resolveRequire = () => 'crypto';
  await assert.rejects(graph.run());
  assert.equal(graph.stages.at(-1), 'package-require-3-1');
});

test('only the two optional ws requests at their reviewed parents are excluded', async () => {
  const graph = packageGraph({ [first]: "const required = require('bufferutil');" }, [
    ['node_modules/ws/lib/buffer-util.js', ['commonjs', "const b = require('bufferutil');"]],
    ['node_modules/ws/lib/validation.js', ['commonjs', "const t = require('utf-8-validate');"]],
  ]);
  const requests = [];
  graph.ports.resolveRequire = (name, parent) => {
    requests.push([name, parent]);
    return local(first);
  };
  const { requires } = await graph.run();
  assert.deepEqual(requests, [['bufferutil', graph.ports.root + first]]);
  assert.equal(requires.optional, 2);
  assert.equal(requires.commonjs, 1);
});

test('unknown require forms stop before resolution and malformed later rows cannot trigger lookups', async () => {
  for (const body of ["const a = require(name);", "const r = require;", "const a = require('a' + 'b');"]) {
    const graph = packageGraph({ [first]: body });
    await assert.rejects(graph.run());
    assert.equal(graph.stages.at(-1), 'package-parse-3');
  }
  const graph = packageGraph({ [first]: "const a = require('second');" });
  graph.data.get('node_modules/example/package.json')[0] ^= 1;
  await assert.rejects(graph.run());
  assert.equal(graph.stages.at(-1), 'package-read-4');
});
