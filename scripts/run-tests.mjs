// Runs every JavaScript test file under test/ and every qualification file that
// needs no explicit selection, each in its own process.
//
//   node scripts/run-tests.mjs                       all files
//   node scripts/run-tests.mjs --shard 2/4           the second of four parts
//   node scripts/run-tests.mjs test/security.test.js selected files
//
// Install the locked packages first. The required V3 check (npm test) selects
// a fixed subset and does not replace this run. Python tests are separate.
import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { basename, join, relative } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FILE_TIMEOUT_MS = 10 * 60_000;
const TEST_FILE = /\.(?:test\.m?js|behavior\.mjs)$/;

// A qualification file that reads such a variable refuses a plain run. An
// operator or a script of its own selects its exact runtime and inputs.
const SELECTION = /\benv\.X402_\w+/;
const OPTIONAL_SELECTION = new Set(['bounded-json-rpc-result-byte-budget']);

// These files belong to records of exactly this version of Node, and refuse every other one.
const RECORDED_NODE = '24.19.0';
const RECORDED = new Set(['api-credit-command', 'current-qualification-profile-v3']);

// These files link or replace modules through APIs that Node still gates.
const FLAGS = new Map([
  ...['full-package-link', 'issued-provider-cli-admission', 'managed-journal-owner', 'managed-journal-revision',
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

const nameOf = file => basename(file).replace(TEST_FILE, '');

/** Large files take longest. Deal them out first, so that the parts finish together. */
function selectFiles({ files, shard }) {
  if (files.length > 0) return files.map(file => relative(ROOT, join(process.cwd(), file)));
  const found = ['test', 'qualification']
    .flatMap(folder => readdirSync(join(ROOT, folder), { recursive: true }).map(file => join(folder, file)))
    .filter(file => TEST_FILE.test(file))
    .map(file => ({ file, text: readFileSync(join(ROOT, file), 'utf8') }));
  const selected = found
    .filter(({ file, text }) => file.startsWith('test') || !SELECTION.test(text) || OPTIONAL_SELECTION.has(nameOf(file)));
  const all = selected
    .filter(({ file }) => process.versions.node === RECORDED_NODE || !RECORDED.has(nameOf(file)))
    .sort((a, b) => b.text.length - a.text.length || (a.file < b.file ? -1 : 1))
    .map(({ file }) => file);
  process.stdout.write(`${found.length - selected.length} qualification files need an explicit selection and do not run here.\n`);
  if (all.length < selected.length) process.stdout.write(`${selected.length - all.length} files need Node.js ${RECORDED_NODE} and do not run here.\n`);
  return shard === null ? all : all.filter((_, index) => index % shard.count === shard.index);
}

/** Test files report TAP. Most qualification files print one line of JSON instead. */
function readCounts(output) {
  const count = key => Number(new RegExp(`^# ${key} (\\d+)$`, 'm').exec(output)?.[1] ?? NaN);
  const counts = Object.fromEntries(['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'].map(key => [key, count(key)]));
  if (counts.tests > 0) return counts;
  let summary = {};
  try { summary = JSON.parse(output.trim().split('\n').at(-1)); } catch {}
  const pass = summary?.passed === true ? summary.cases : summary?.passed, fail = summary?.failed ?? 0;
  return { tests: pass + fail, pass, fail };
}

/**
 * A provider does not start while its installation changes, so no test may write into the repository. The
 * time of a folder shows it, also after the file is gone. On your own computer you may do this yourself.
 * The test for Next needs a place in the repository, below `.runtime`.
 */
mkdirSync(join(ROOT, '.runtime'), { recursive: true, mode: 0o700 });
const timesOfFolders = () => ['.', 'src'].map(folder => statSync(join(ROOT, folder)).mtimeMs).join();
let knownTimes = timesOfFolders();
function hasChanged() {
  const before = knownTimes;
  knownTimes = timesOfFolders();
  return process.env.CI !== undefined && knownTimes !== before;
}

function run(file) {
  const name = nameOf(file), flag = FLAGS.get(name);
  const started = performance.now();
  return new Promise(resolve => {
    const child = spawn(process.execPath, [
      '--no-addons', ...(flag === undefined ? [] : [flag]), '--test-reporter=tap', file,
    ], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], timeout: FILE_TIMEOUT_MS, killSignal: 'SIGKILL' });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', text => { output += text; });
    child.once('error', error => { output += error.message; });
    child.once('close', (code, signal) => {
      const counts = readCounts(output);
      let problem = null;
      if (signal !== null) problem = `stopped by ${signal}`;
      else if (code !== 0) problem = `exit code ${code}`;
      // A file that exits early can succeed without reporting its tests.
      else if (!(counts.tests > 0)) problem = 'no test summary';
      else if (counts.skipped > 0 && process.platform === 'linux' && !MACOS_ONLY.has(name)) {
        problem = `${counts.skipped} unexpectedly skipped`;
      }
      if (hasChanged()) problem ??= 'this test, or one beside it, has written into the repository';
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
