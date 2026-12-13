// One direct Node invocation per file. Emit a fixed receipt only after EOF.
// The hosted job also requires a zero process exit and an exact stdout match.
import { relative, sep } from 'node:path';
import process from 'node:process';

const OWNER = 'test/service-credit-durable-execution-owner.test.js';
const MINIMUM = new Map([
  ['test/service-credit-sqlite-store.test.js', 150],
  [OWNER, 71],
  ['test/service-credit-durable-http-session.test.js', 17],
  ['test/service-credit-durable-http-integration.test.js', 18],
  ['test/service-credit-durable-loopback-demo.test.js', 48],
  ['test/service-credit-durable-local-load-pilot.test.js', 24],
  ['test/service-credit-local-benchmark.test.js', 27],
]);
const RACE = 'real-process SQLite contention admits exactly one fresh callback fence winner';
const CASES = ['same original', 'distinct originals'];

export default async function* durableSummary(events) {
  let file, summary, passed = 0, topLevel = 0;
  const stack = [];
  let raceComplete = false, children = 0;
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
    if (data.nesting === 0) {
      topLevel++;
      if (data.name === RACE) {
        if (raceComplete || children !== CASES.length) return false;
        raceComplete = true;
      }
    } else if (stack[0] === RACE) {
      if (data.nesting !== 1 || children >= CASES.length || data.name !== CASES[children]) return false;
      children++;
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
  if (!MINIMUM.has(path) || passed < MINIMUM.get(path) || (path === OWNER) !== raceComplete
      || counts.tests !== passed || counts.passed !== passed || counts.topLevel !== topLevel
      || ['failed', 'skipped', 'cancelled', 'todo'].some(key => counts[key] !== 0)) return;
  yield `DURABLE_SUITE_PASS ${path}\n`;
}
