import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  compareCurrentApiCreditSourceProfile,
  listCurrentApiCreditSourceProfileInputPaths,
  planCurrentApiCreditSourceProfile,
} from '../qualification/acceptance/current-source-profile-core.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MANIFEST = 'qualification/acceptance/api-credit-current.source-observation.json';
const COMMIT = /^[0-9a-f]{40}$/u;
const MAX_FILE = 1024 * 1024;
const MAX_BYTES = 16 * MAX_FILE;

function git(args, input, maxBuffer = MAX_FILE) {
  return execFileSync('git', ['--no-replace-objects', '--literal-pathspecs', ...args], {
    cwd: ROOT,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
    input,
    maxBuffer,
    timeout: 30_000,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

function resolveCommit(ref) {
  const commit = git(['rev-parse', '--verify', '--end-of-options', ref + '^{commit}']).toString('ascii').trim();
  if (!COMMIT.test(commit) || (ref !== 'HEAD' && commit !== ref)) throw new Error('Expected an exact commit');
  return commit;
}

function readBlobs(commit, paths) {
  const entries = new Map();
  let bytes = 0;
  if (paths.length === 0 || paths.length > 2048) throw new Error('Invalid blob selection');
  const requested = new Set(paths);
  const listed = git(['ls-tree', '-r', '-z', '-l', '--full-tree', commit, '--', ...paths]);
  if (listed.length > 0 && listed.at(-1) !== 0) throw new Error('Incomplete tree listing');
  for (const row of listed.toString('utf8').split('\0').slice(0, -1)) {
    const match = /^100(?:644|755) blob ([0-9a-f]{40}) +([0-9]+)	(.+)$/u.exec(row);
    if (match === null) throw new Error('Expected a regular Git blob');
    const [, object, textSize, path] = match;
    const size = Number(textSize);
    if (!requested.has(path) || entries.has(path) || size > MAX_FILE || (bytes += size) > MAX_BYTES) {
      throw new Error('Invalid Git blob selection or size');
    }
    entries.set(path, { object, size });
  }
  if (entries.size === 0) return new Map();

  const objects = Array.from(entries.values(), ({ object }) => object + '\n').join('');
  const raw = git(['cat-file', '--batch'], objects, MAX_BYTES + entries.size * 80);
  const blobs = new Map();
  let offset = 0;
  for (const [path, { object, size }] of entries) {
    const header = object + ' blob ' + size + '\n';
    const start = offset + header.length;
    const end = start + size;
    if (raw.toString('ascii', offset, start) !== header || raw[end] !== 10) {
      throw new Error('Incomplete Git blob');
    }
    blobs.set(path, raw.subarray(start, end));
    offset = end + 1;
  }
  if (offset !== raw.length) throw new Error('Unexpected Git blob data');
  return blobs;
}

function compareCommit(commit, plan, paths) {
  const inputs = readBlobs(commit, paths);
  return compareCurrentApiCreditSourceProfile(plan, Object.freeze(path => inputs.get(path) ?? null));
}

try {
  const [ref = 'HEAD', ...extra] = process.argv.slice(2);
  if (extra.length || (ref !== 'HEAD' && !COMMIT.test(ref))) throw new Error('Invalid revision');
  const observationCommit = resolveCommit(ref);
  const manifest = readBlobs(observationCommit, [MANIFEST]).get(MANIFEST);
  if (!manifest || manifest.length > 262_144) throw new Error('Missing source observation manifest');
  const digest = createHash('sha256').update(manifest).digest('hex');
  const catalogs = readBlobs(observationCommit, [
    'src/api-credit-module-catalog.json',
    'src/issued-provider-module-catalog.json',
  ]);
  const plan = planCurrentApiCreditSourceProfile(manifest, digest, Object.freeze(path => catalogs.get(path)));
  if (plan.profileVersion !== 2) throw new Error('Expected the source-only profile');

  const baseline = resolveCommit(plan.sourceBaseline);
  const paths = listCurrentApiCreditSourceProfileInputPaths(plan);
  const baselineResult = compareCommit(baseline, plan, paths);
  let observationResult = null;
  if (baselineResult.status === 'BASELINE_INPUTS_MATCH') {
    observationResult = observationCommit === baseline ? baselineResult : compareCommit(observationCommit, plan, paths);
  }
  const result = observationResult ?? baselineResult;
  const observationStatus = observationResult?.status === 'BASELINE_INPUTS_MATCH'
    ? 'OBSERVATION_INPUTS_MATCH' : observationResult?.status ?? 'NOT_CHECKED';
  process.stdout.write(JSON.stringify({ ...result, observationCommit, baselineStatus: baselineResult.status,
    observationStatus }) + '\n');
  if (result.status !== 'BASELINE_INPUTS_MATCH') process.exitCode = result.status === 'SOURCE_DRIFT' ? 2 : 1;
} catch {
  process.stderr.write('API_CREDIT_GIT_BASELINE_CHECK_REFUSED\n');
  process.exitCode = 1;
}
