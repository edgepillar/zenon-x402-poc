import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const commands = [
  ['service-credit-demo', 'runServiceCreditMockDemo', 'SERVICE_CREDIT_MOCK_DEMO'],
  ['service-credit-loopback-demo', 'runServiceCreditLoopbackDemo', 'SERVICE_CREDIT_LOOPBACK_DEMO'],
  ['service-credit-durable-loopback-demo', 'runDurableServiceCreditLoopbackDemo', 'SERVICE_CREDIT_DURABLE_LOOPBACK_DEMO'],
  ['service-credit-durable-local-load-pilot', 'runDurableServiceCreditLocalLoadPilot', 'SERVICE_CREDIT_DURABLE_LOCAL_LOAD_PILOT'],
];

function runWithCompletion(source, name, runner, completion) {
  const fixture = `data:text/javascript,${encodeURIComponent(`export function ${runner}() { return ${completion}; }`)}`;
  const importPath = `'./${name}.js'`;
  assert.ok(source.includes(importPath));
  const result = spawnSync(process.execPath, [
    '--no-experimental-sqlite',
    '--input-type=module',
    '--eval', source.replace(importPath, JSON.stringify(fixture)),
    '--', 'synthetic-cli',
  ], {
    encoding: 'utf8',
    env: {},
    maxBuffer: 64 * 1024,
    timeout: 5_000,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}

for (const [name, runner, marker] of commands) {
  test(`${name} waits for its completion before reporting success`, () => {
    const source = readFileSync(new URL(`../src/${name}-cli.js`, import.meta.url), 'utf8');

    const succeeded = runWithCompletion(source, name, runner, 'Promise.resolve()');
    assert.equal(succeeded.status, 0);
    assert.equal(succeeded.stdout.split('\n')[0], `${marker}_SUCCESS`);
    assert.equal(succeeded.stderr, '');

    const failed = runWithCompletion(source, name, runner, 'Promise.reject(new Error("private fixture"))');
    assert.equal(failed.status, 1);
    assert.equal(failed.stdout, '');
    assert.equal(failed.stderr, `${marker}_FAILED\n`);

    const unfinished = runWithCompletion(source, name, runner, 'new Promise(() => {})');
    assert.equal(unfinished.status, 13);
    assert.equal(unfinished.stdout, '');
  });
}
