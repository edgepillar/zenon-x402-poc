import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import durableSummary from '../qualification/durable-integration-reporter.mjs';

const owner = 'durable-execution-owner';
const suites = [
  ['sqlite-store', 150], [owner, 71], ['durable-http-session', 17],
  ['durable-http-integration', 20], ['durable-loopback-demo', 48],
  ['durable-local-load-pilot', 24], ['local-benchmark', 27],
];
const path = suite => `test/service-credit-${suite}.test.js`;
const race = 'real-process SQLite contention admits exactly one fresh callback fence winner';

// Model just the critical groups. Unrelated passing tests fill each file
// to the same summary count even when we substitute a required event.
const groups = new Map([
  [owner, [
    [race, 'same original', 'distinct originals'],
    ['process death at prepare-committed preserves the original through restart recovery'],
    ['process death at fence-committed preserves the original through restart recovery'],
    ['process death at callback-started preserves the original through restart recovery'],
    ['process death after durable completion reopens the exact original without a second debit'],
  ]],
  ['sqlite-store', [
    ['process death around COMMIT recovers conservatively across restart',
      'death before commit rolls back the authorization', 'death after commit leaves execution non-reauthorizable'],
  ]],
  ['durable-http-session', [
    ['the durable HTTP session succeeds and exact replay is byte-identical without another debit'],
  ]],
  ['durable-http-integration', [
    ['real socket disconnects around durable success never cause double execution or debit',
      'disconnect before terminal persistence', 'disconnect after durable success'],
    ['durable commit ambiguity at the HTTP boundary never returns false success or retries',
      'prepareDurableExecution-beforeCommit', 'prepareDurableExecution-afterCommit',
      'persistDurableExecutionFence-beforeCommit', 'persistDurableExecutionFence-afterCommit',
      'completeDurableExecution-beforeCommit', 'completeDurableExecution-afterCommit'],
    ['two durable HTTP sessions converge an overlapping identical request through cached replay'],
    ['distinct HTTP requests competing for the last unit preserve 100 exact charges after reopen'],
    ['two holders sharing one request ID keep separate charges and private replay after reopen'],
    ['a fresh durable HTTP session replays the committed response during a peer writer reservation'],
  ]],
]);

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
  let children = 0;
  const required = groups.get(suite) ?? [];
  for (const [parent, ...names] of required) {
    emit('test:start', parent, 0);
    for (const name of names) pair(name, 1);
    children += names.length;
    emit('test:pass', parent, 0);
  }
  for (let i = children + required.length; i < count; i++) pair(`test ${i}`);
  const counts = { tests: count, passed: count, topLevel: count - children,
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

test('unrelated passes cannot replace a restart, replay or response loss result at equal counts', async () => {
  for (const [suite, minimum] of suites) {
    for (const group of groups.get(suite) ?? []) {
      for (const name of group) {
        const events = stream(suite, minimum + 1);
        const pair = events.filter(event => event.data.name === name);
        assert.equal(pair.length, 2);
        for (const event of pair) event.data.name = 'unrelated';
        assert.deepEqual(await output(events), [], name);
      }
      for (let i = 1; i + 1 < group.length; i++) {
        const first = group[i], second = group[i + 1];
        const swapped = stream(suite, minimum);
        for (const { data } of swapped) {
          if (data.name === first) data.name = second;
          else if (data.name === second) data.name = first;
        }
        assert.deepEqual(await output(swapped), [], group[0]);
      }
    }
  }
});

test('a matching HTTP count cannot cover a missing or duplicated commit boundary', async () => {
  const suite = 'durable-http-integration';
  const target = 'completeDurableExecution-afterCommit';
  for (const replacement of ['completeDurableExecution-beforeCommit', 'other']) {
    const events = stream(suite, 20);
    for (const { data } of events) if (data.name === target) data.name = replacement;
    assert.deepEqual(await output(events), []);
  }
});

test('a duplicate, displaced or wrong-file recovery result cannot certify a suite', async () => {
  const committed = groups.get(owner).at(-1)[0];
  for (const suite of [owner, 'local-benchmark']) {
    const events = stream(suite, 71);
    events.at(-3).data.name = events.at(-2).data.name = committed;
    assert.deepEqual(await output(events), []);
  }
  const nested = stream(owner, 71);
  const pair = nested.filter(event => event.data.name === committed);
  for (const event of pair) event.data.nesting = 1;
  const wrapper = nested.splice(-3, 2);
  nested.splice(nested.indexOf(pair[0]), 2, wrapper[0], ...pair, wrapper[1]);
  nested.at(-1).data.counts.topLevel--;
  assert.deepEqual(await output(nested), []);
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
