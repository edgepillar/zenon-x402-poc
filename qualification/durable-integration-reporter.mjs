// One direct Node invocation per file. Emit a fixed receipt only after EOF.
// The hosted job also requires a zero process exit and an exact stdout match.
import { relative, sep } from 'node:path';
import process from 'node:process';

const OWNER = 'test/service-credit-durable-execution-owner.test.js';
const SQLITE = 'test/service-credit-sqlite-store.test.js';
const SESSION = 'test/service-credit-durable-http-session.test.js';
const HTTP = 'test/service-credit-durable-http-integration.test.js';
const MINIMUM = new Map([
  [SQLITE, 150],
  [OWNER, 71],
  [SESSION, 17],
  [HTTP, 20],
  ['test/service-credit-durable-loopback-demo.test.js', 48],
  ['test/service-credit-durable-local-load-pilot.test.js', 24],
  ['test/service-credit-local-benchmark.test.js', 27],
]);
// A file can still reach its minimum after losing a critical regression.
// Require each named top-level pass once in its own file, together with
// its direct subtests in the order in which the parent awaits them.
const REQUIRED = new Map([
  ['real-process SQLite contention admits exactly one fresh callback fence winner',
    { path: OWNER, children: ['same original', 'distinct originals'] }],
  ...['prepare-committed', 'fence-committed', 'callback-started'].map(cutpoint => [
    `process death at ${cutpoint} preserves the original through restart recovery`, { path: OWNER },
  ]),
  ['process death after durable completion reopens the exact original without a second debit', { path: OWNER }],
  ['process death around COMMIT recovers conservatively across restart', { path: SQLITE, children: [
    'death before commit rolls back the authorization', 'death after commit leaves execution non-reauthorizable',
  ] }],
  ['the durable HTTP session succeeds and exact replay is byte-identical without another debit', { path: SESSION }],
  ['real socket disconnects around durable success never cause double execution or debit', { path: HTTP, children: [
    'disconnect before terminal persistence', 'disconnect after durable success',
  ] }],
  ['durable commit ambiguity at the HTTP boundary never returns false success or retries', {
    path: HTTP,
    children: ['prepareDurableExecution', 'persistDurableExecutionFence', 'completeDurableExecution']
      .flatMap(operation => [operation + '-beforeCommit', operation + '-afterCommit']),
  }],
  ['two durable HTTP sessions converge an overlapping identical request through cached replay', { path: HTTP }],
  ['distinct HTTP requests competing for the last unit preserve 100 exact charges after reopen', { path: HTTP }],
  ['two holders sharing one request ID keep separate charges and private replay after reopen', { path: HTTP }],
  ['a fresh durable HTTP session replays the committed response during a peer writer reservation', { path: HTTP }],
]);

export default async function* durableSummary(events) {
  let file, summary, passed = 0, topLevel = 0;
  const stack = [];
  const completed = new Set();
  let children = 0;
  function observe(type, data) {
    if (type === 'test:fail') return false;
    if (!['test:start', 'test:pass', 'test:summary'].includes(type)) return true;
    if (summary || typeof data?.file !== 'string') return false;
    file ??= data.file;
    if (file !== data.file) return false;
    if (type === 'test:summary') {
      summary = data;
      return true;
    }
    if (type === 'test:start') {
      if (data.nesting !== stack.length || typeof data.name !== 'string') return false;
      stack.push(data.name);
      return true;
    }
    if (data.skip || data.todo || !stack.length
        || stack.pop() !== data.name || data.nesting !== stack.length) return false;
    passed++;
    const required = REQUIRED.get(data.name);
    if (required && (data.nesting !== 0 || completed.has(data.name))) return false;
    if (data.nesting === 0) {
      topLevel++;
      if (required) {
        if (children !== (required.children?.length ?? 0)) return false;
        completed.add(data.name);
        children = 0;
      }
    } else {
      const parent = REQUIRED.get(stack[0]);
      if (parent) {
        if (data.nesting !== 1 || parent.children?.[children] !== data.name) return false;
        children++;
      }
    }
    return true;
  }

  // Returning early closes Node's event stream while tests may still be running.
  let valid = true;
  for await (const { type, data } of events) {
    if (valid) valid = observe(type, data);
  }
  if (!valid || summary?.success !== true || !summary.counts || !topLevel || stack.length) return;
  const path = relative(process.cwd(), file).split(sep).join('/');
  const counts = summary.counts;
  for (const [name, required] of REQUIRED) {
    if (completed.has(name) !== (path === required.path)) return;
  }
  if (!MINIMUM.has(path) || passed < MINIMUM.get(path)
      || counts.tests !== passed || counts.passed !== passed || counts.topLevel !== topLevel
      || ['failed', 'skipped', 'cancelled', 'todo'].some(key => counts[key] !== 0)) return;
  yield `DURABLE_SUITE_PASS ${path}\n`;
}
