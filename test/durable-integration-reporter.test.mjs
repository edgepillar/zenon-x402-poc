import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import durableSummary from '../qualification/durable-integration-reporter.mjs';

const owner = 'durable-execution-owner';
const suites = [
  ['sqlite-store', 150], [owner, 71], ['durable-http-session', 17],
  ['durable-http-integration', 18], ['durable-loopback-demo', 48],
  ['durable-local-load-pilot', 24], ['local-benchmark', 27],
];
const path = suite => `test/service-credit-${suite}.test.js`;
const race = 'real-process SQLite contention admits exactly one fresh callback fence winner';

function stream(suite, count) {
  const file = resolve(path(suite));
  const events = [];
  function emit(type, name, nesting) {
    events.push({ type, data: { file, name, nesting } });
  }
  function pair(name, nesting = 0) {
    emit('test:start', name, nesting);
    emit('test:pass', name, nesting);
  }
  if (suite === owner) {
    emit('test:start', race, 0);
    pair('same original', 1);
    pair('distinct originals', 1);
    emit('test:pass', race, 0);
  }
  for (let i = suite === owner ? 3 : 0; i < count; i++) pair(`test ${i}`);
  const counts = { tests: count, passed: count, topLevel: count - (suite === owner ? 2 : 0),
    failed: 0, skipped: 0, todo: 0, cancelled: 0 };
  events.push({ type: 'test:summary', data: { file, success: true, counts } });
  return events;
}

async function output(events) {
  return Array.fromAsync(durableSummary(events));
}

test('each hosted file has its own minimum and emits only its fixed receipt', async () => {
  for (const [suite, minimum] of suites) {
    for (const n of [minimum, minimum + 1]) {
      assert.deepEqual(await output(stream(suite, n)), [`DURABLE_SUITE_PASS ${path(suite)}\n`]);
    }
    assert.deepEqual(await output(stream(suite, minimum - 1)), []);
  }
  assert.deepEqual(await output(stream('unselected', 200)), []);
});

test('a pass for an unrelated or duplicated child cannot replace either contention case', async () => {
  for (const [index, name] of [[2, 'other'], [4, 'same original']]) {
    const events = stream(owner, 71);
    events[index - 1].data.name = name;
    events[index].data.name = name;
    assert.deepEqual(await output(events), []);
  }
  const unrelated = stream(owner, 71);
  unrelated[0].data.name = unrelated[5].data.name = 'different parent';
  assert.deepEqual(await output(unrelated), []);
});

test('completion requires a single terminal summary for the observed file', async () => {
  const events = stream(owner, 71);
  for (const input of [[], events.slice(0, -1), [...events, events.at(-1)], [...events, events[0]],
    events.slice(1), events.slice(0, -2).concat(events.at(-1)),
    [...events, { type: 'test:fail' }], events.slice(0, -3).concat(events.at(-1))]) {
    assert.deepEqual(await output(input), []);
  }
  for (const i of [0, 4, -1]) {
    const mixed = stream(owner, 71);
    mixed.at(i).data.file = resolve(path('durable-http-session'));
    assert.deepEqual(await output(mixed), []);
  }
});

test('rejection drains the runner through the terminal event', async () => {
  let drained = false;
  async function* events() {
    yield { type: 'test:fail' };
    yield* stream(owner, 71);
    drained = true;
  }
  assert.deepEqual(await output(events()), []);
  assert.equal(drained, true);
});

test('missing, skipped, failed or inconsistent results withhold the entire receipt', async () => {
  for (const key of ['failed', 'cancelled', 'todo', 'skipped', 'tests', 'passed', 'topLevel']) {
    const events = stream(owner, 71);
    const counts = events.at(-1).data.counts;
    counts[key]++;
    assert.deepEqual(await output(events), []);
    delete counts[key];
    assert.deepEqual(await output(events), []);
  }
  for (const key of ['skip', 'todo']) {
    const events = stream(owner, 71);
    events[4].data[key] = 'not run';
    assert.deepEqual(await output(events), []);
  }
  const events = stream(owner, 71);
  events.at(-1).data.success = false;
  assert.deepEqual(await output(events), []);
});
