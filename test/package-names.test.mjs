// Other projects use the parts of this package by the names in its package.json.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { dirname, join, relative } from 'node:path';
import test from 'node:test';

import { ROOT } from '../test-support/command-lab.mjs';

const { name, exports } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const parts = Object.entries(exports).filter(([, target]) => typeof target === 'object');

test('each part of the package has a name, its types and what they promise', async () => {
  for (const [part, target] of parts) {
    assert.deepEqual(Object.keys(target), ['types', 'default'], part);
    const promised = [...readFileSync(join(ROOT, target.types), 'utf8').matchAll(/^export (?:class|function|const) (\w+)/gm)].map(([, word]) => word);
    const given = await import(name + part.slice(1));
    assert.deepEqual(promised.sort(), Object.keys(given).sort(), part);
    // Programs from before these names keep working.
    assert.equal(await import(`${name}/${target.default.slice(2)}`), given, part);
  }
});

test('every module with types for other projects has a name', () => {
  const typed = readdirSync(join(ROOT, 'src')).filter(file => file.endsWith('.d.ts')).map(file => `./src/${file}`);
  const named = parts.map(([, { types }]) => types), internal = ['./src/service-credit-pilot-original-payment-checkpoint.d.ts'];
  assert.deepEqual(typed.filter(file => !named.includes(file)), internal);
});

// The tests run in the repository, where every file exists. npm installs only `src`, `examples` and the guides.
test('the parts and the examples need no file that npm leaves out', () => {
  const files = new Set([...parts.map(([, target]) => join(ROOT, target.default)), ...readdirSync(join(ROOT, 'examples')).map(file => join(ROOT, 'examples', file))]);
  for (const file of files) {
    for (const [, path] of readFileSync(file, 'utf8').matchAll(/(?:\bfrom |\bimport |\bimport\()'(\.[^']+)'/g)) files.add(join(dirname(file), path));
  }
  assert(files.size > 50);
  assert.deepEqual([...files].map(file => relative(ROOT, file)).filter(file => !/^(?:src|examples)\b/.test(file)), []);
});

test('the guides use names that exist', () => {
  let uses = 0;
  for (const page of readdirSync(join(ROOT, 'docs')).filter(file => file.endsWith('.md'))) {
    for (const [, path] of readFileSync(join(ROOT, 'docs', page), 'utf8').matchAll(/from '[^']*zenon-x402-poc\/([^']+)'/g)) {
      uses += 1;
      assert.equal(`./${path}` in exports || existsSync(join(ROOT, path)), true, `${page}: ${path}`);
    }
  }
  assert(uses > 10);
});

// npm 12 takes no package from GitHub without this option. Older ones at most warn about it.
test('each command of the guides that installs this package works with npm 12', () => {
  let commands = 0;
  for (const page of readdirSync(join(ROOT, 'docs')).filter(file => file.endsWith('.md'))) {
    const text = readFileSync(join(ROOT, 'docs', page), 'utf8'), isAllowed = text.includes('\necho "allow-git=root" > .npmrc\n');
    for (const [command] of text.matchAll(/^.*npm install .*github:edgepillar.*$/gm)) {
      commands += 1;
      if (!isAllowed) assert.match(command, /^npm install --allow-git=root /, page);
    }
  }
  assert(commands > 9);
});

// Windows PowerShell knows no `NAME=value` in front of a command and no `&&`. It removes double quotation marks within single ones, and takes a
// `--` without quotation marks for itself. A server runs Linux.
test('the commands of the guides work in each terminal', () => {
  let commands = 0;
  for (const page of readdirSync(join(ROOT, 'docs')).filter(file => file.endsWith('.md') && file !== 'SHOP_ON_A_SERVER.md')) {
    const text = readFileSync(join(ROOT, 'docs', page), 'utf8');
    if (!/^ *(?:npm install .*github:edgepillar|git clone .*edgepillar)/m.test(text)) continue;
    for (const [, block] of text.matchAll(/^ *```sh\n([^]*?)^ *```$/gm)) {
      for (const command of block.trimEnd().split('\n').map(line => line.trim())) {
        commands += 1;
        assert.doesNotMatch(command, /^\w+=\S* \S|^export |&&|\\$|'[^']*"[^']*'|^claude .* -- /, `${page}: ${command}`);
      }
    }
  }
  assert(commands > 60);
});

// The tests of the guides have every package already, so they do not notice a missing one.
test('each guide installs every package that its programs use', () => {
  const nameOf = path => path.split('/').slice(0, path.startsWith('@') ? 2 : 1).join('/');
  let guides = 0;
  for (const page of readdirSync(join(ROOT, 'docs')).filter(file => file.endsWith('.md'))) {
    const text = readFileSync(join(ROOT, 'docs', page), 'utf8'), commands = [...text.matchAll(/^ *npm install (.*)$/gm)].flatMap(([, packages]) => packages.split(' '));
    if (commands.length === 0) continue;
    guides += 1;
    const installed = new Set(commands.map(given => (given.startsWith('github:edgepillar/') ? name : given.replace(/(?<=.)@.*$/, ''))));
    const programs = [...text.matchAll(/^ *```(?:js|javascript)\n([\s\S]*?)^ *```$/gm)].map(([, program]) => program).join('\n');
    const used = new Set([...programs.matchAll(/(?:\bfrom |\bimport |\bimport\()'([^'.][^']*)'/g)].map(([, path]) => path).filter(path => !isBuiltin(path)).map(nameOf));
    // Whoever adds a route to a project with Next has it.
    assert.deepEqual([...used].filter(needed => !installed.has(needed) && needed !== 'next'), [], page);
  }
  assert(guides > 6);
});
