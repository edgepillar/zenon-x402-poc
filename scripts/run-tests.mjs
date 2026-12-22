// Runs every JavaScript test file under test/, each in its own process.
//
//   node scripts/run-tests.mjs                       all files
//   node scripts/run-tests.mjs --shard 2/4           the second of four parts
//   node scripts/run-tests.mjs test/security.test.js selected files
//
// Install the locked packages first. The required V3 check (npm test) selects
// a fixed subset and does not replace this run. Python tests are separate.
import { spawn } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { basename, join, relative } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FILE_TIMEOUT_MS = 10 * 60_000;
const TEST_FILE = /\.test\.m?js$/;

// These files link or replace modules through APIs that Node still gates.
const FLAGS = new Map([
  ...['issued-provider-cli-admission', 'managed-journal-owner', 'managed-journal-revision',
    'managed-observer-owner', 'managed-spending-owner'].map(name => [name, '--experimental-vm-modules']),
  ...['service-credit-loopback-response', 'service-credit-recorded-http-adapter']
    .map(name => [name, '--experimental-test-module-mocks']),
]);

// Some tests in these files need macOS and skip themselves elsewhere. A skip in
// any other file means that a test lost its prerequisites, so Linux refuses it.
const MACOS_ONLY = new Set([
  'gate-b-buyer-wallet', 'gate-b-operator-coordinator', 'gate-b-public-ws-inputs',
  'provider-attestor-bootstrap-gui', 'provider-attestor-development-provision', 'provider-attestor-native-conformance',
]);

function usage(message) {
  process.stderr.write(`${message}\nUsage: node scripts/run-tests.mjs [--shard INDEX/COUNT] [--jobs COUNT] [FILE...]\n`);
  process.exit(2);
}

function parseArguments(argv) {
  const options = { shard: null, jobs: Math.max(1, Math.floor(availableParallelism() / 2)), files: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--shard') {
      const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(argv[index += 1] ?? '');
      if (match === null || Number(match[1]) > Number(match[2])) usage('Expected a shard such as 2/4.');
      options.shard = { index: Number(match[1]) - 1, count: Number(match[2]) };
    } else if (argument === '--jobs') {
      options.jobs = Number(argv[index += 1]);
      if (!Number.isSafeInteger(options.jobs) || options.jobs < 1) usage('Expected a positive job count.');
    } else if (TEST_FILE.test(argument)) options.files.push(argument);
    else usage(`Unknown argument: ${argument}`);
  }
  if (options.files.length > 0 && options.shard !== null) usage('Select files or a shard, not both.');
  return options;
}

/** Large files take longest. Deal them out first, so that the parts finish together. */
function selectFiles({ files, shard }) {
  if (files.length > 0) return files.map(file => relative(ROOT, join(process.cwd(), file)));
  const all = readdirSync(join(ROOT, 'test'), { recursive: true })
    .map(file => join('test', file))
    .filter(file => TEST_FILE.test(file))
    .map(file => ({ file, size: statSync(join(ROOT, file)).size }))
    .sort((a, b) => b.size - a.size || (a.file < b.file ? -1 : 1))
    .map(({ file }) => file);
  return shard === null ? all : all.filter((_, index) => index % shard.count === shard.index);
}

function run(file) {
  const name = basename(file).replace(TEST_FILE, ''), flag = FLAGS.get(name);
  const started = performance.now();
  return new Promise(resolve => {
    const child = spawn(process.execPath, [
      '--no-addons', ...(flag === undefined ? [] : [flag]), '--test-reporter=tap', file,
    ], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], timeout: FILE_TIMEOUT_MS, killSignal: 'SIGKILL' });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', text => { output += text; });
    child.once('error', error => { output += error.message; });
    child.once('close', (code, signal) => {
      const count = key => Number(new RegExp(`^# ${key} (\\d+)$`, 'm').exec(output)?.[1] ?? NaN);
      const counts = Object.fromEntries(['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'].map(key => [key, count(key)]));
      let problem = null;
      if (signal !== null) problem = `stopped by ${signal}`;
      else if (code !== 0) problem = `exit code ${code}`;
      // A file that exits early can succeed without reporting its tests.
      else if (!(counts.tests > 0)) problem = 'no test summary';
      else if (counts.skipped > 0 && process.platform === 'linux' && !MACOS_ONLY.has(name)) {
        problem = `${counts.skipped} unexpectedly skipped`;
      }
      resolve({ file, counts, problem, output, seconds: (performance.now() - started) / 1_000 });
    });
  });
}

const options = parseArguments(process.argv.slice(2));
const queue = selectFiles(options);
if (queue.length === 0) usage('No test file matches the selection.');
const results = [], total = queue.length;
await Promise.all(Array.from({ length: Math.min(options.jobs, total) }, async () => {
  while (queue.length > 0) {
    const result = await run(queue.shift());
    results.push(result);
    const { file, counts, problem, seconds } = result;
    const skipped = counts.skipped > 0 ? `, ${counts.skipped} skipped` : '';
    process.stdout.write(problem === null
      ? `ok   ${seconds.toFixed(1).padStart(6)} s  ${file} (${counts.pass} passed${skipped})\n`
      : `FAIL ${seconds.toFixed(1).padStart(6)} s  ${file} (${problem})\n${result.output}\n`);
  }
}));

const sum = name => results.reduce((value, { counts }) => value + (counts[name] || 0), 0);
const failures = results.filter(({ problem }) => problem !== null);
process.stdout.write(`\n${total} files, ${sum('tests')} tests: ${sum('pass')} passed, ${sum('fail')} failed, `
  + `${sum('cancelled')} cancelled, ${sum('skipped')} skipped, ${sum('todo')} todo\n`);
if (failures.length > 0) {
  process.stdout.write(`Failed files:\n${failures.map(({ file, problem }) => `  ${file} (${problem})`).join('\n')}\n`);
  process.exitCode = 1;
}
