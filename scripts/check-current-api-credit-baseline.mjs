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
const CATALOGS = ['src/api-credit-module-catalog.json', 'src/issued-provider-module-catalog.json'];
const COMMIT = /^[0-9a-f]{40}$/u;
const MAX_FILE = 1024 * 1024;
const MAX_BYTES = 16 * MAX_FILE;
const CATALOG_ROOT = new URL('file:///reviewed-source/');
const STATIC_IMPORT_PARSER = `
  import { readFileSync } from 'node:fs';
  import { SourceTextModule } from 'node:vm';
  const modules = JSON.parse(readFileSync(0, 'utf8'));
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const rows = modules.map(([path, base64]) => {
    const source = decoder.decode(Buffer.from(base64, 'base64'));
    const requested = new SourceTextModule(source).moduleRequests;
    const relative = requested.map(({ specifier }) => specifier)
      .filter(specifier => specifier.startsWith('./') || specifier.startsWith('../'));
    return [path, relative];
  });
  process.stdout.write(JSON.stringify(rows));
`;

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

function readManifest(commit) {
  const manifest = readBlobs(commit, [MANIFEST]).get(MANIFEST);
  if (!manifest || manifest.length > 262_144) throw new Error('Missing source observation manifest');
  return manifest;
}

function blobPin(raw) {
  if (!raw) throw new Error('Missing source observation input');
  return { bytes: raw.length, sha256: createHash('sha256').update(raw).digest('hex') };
}

function planObservation(manifest, catalogs) {
  const plan = planCurrentApiCreditSourceProfile(
    manifest, blobPin(manifest).sha256, Object.freeze(path => catalogs.get(path)),
  );
  if (plan.profileVersion !== 2) throw new Error('Expected the source-only profile');
  return plan;
}

function checkRoleStaticImports(observation, catalogs, inputs) {
  const roles = observation.catalogs.map(({ role, path }) => {
    const { rows } = JSON.parse(catalogs.get(path));
    const paths = new Set(rows.map(row => row.path));
    const modules = rows.filter(row => row.format === 'module' && row.path.startsWith('src/'))
      .map(row => row.path);
    return { role, paths, modules };
  });
  const uniqueModules = [...new Set(roles.flatMap(({ modules }) => modules))];
  const encoded = uniqueModules.map(path => [path, inputs.get(path).toString('base64')]);
  // Parse Git blob bytes on stdin. Never link or evaluate a candidate module.
  const parsed = execFileSync(process.execPath, [
    '--permission', '--experimental-vm-modules', '--no-warnings', '--input-type=module', '-e', STATIC_IMPORT_PARSER,
  ], {
    env: {}, input: JSON.stringify(encoded), maxBuffer: MAX_FILE, timeout: 30_000,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const requests = new Map(JSON.parse(parsed));
  return roles.map(({ role, paths, modules }) => {
    const missing = [];
    let relativeImports = 0;
    for (const importer of modules) {
      for (const specifier of requests.get(importer)) {
        relativeImports++;
        const url = new URL(specifier, new URL(importer, CATALOG_ROOT));
        const path = url.href.startsWith(CATALOG_ROOT.href) && !url.search && !url.hash
          ? fileURLToPath(url, { windows: false }).slice(CATALOG_ROOT.pathname.length) : null;
        if (!paths.has(path)) missing.push({ importer, specifier });
      }
    }
    return { role, sourceModules: modules.length, relativeImports, missing };
  });
}

function prepareObservation(commit) {
  const templateCommit = resolveCommit('HEAD');
  const template = readManifest(templateCommit);
  const observation = JSON.parse(template);
  if (!COMMIT.test(observation.sourceBaseline)) throw new Error('Invalid template baseline');
  const previous = resolveCommit(observation.sourceBaseline);
  const templatePlan = planObservation(template, readBlobs(previous, CATALOGS));
  const templatePins = JSON.stringify([observation.catalogs, observation.supplementalSources]);

  const catalogs = readBlobs(commit, CATALOGS);
  const supplemental = readBlobs(commit, observation.supplementalSources.map(source => source.path));
  for (const [index, entry] of observation.catalogs.entries()) {
    const raw = catalogs.get(entry.path);
    const pin = blobPin(raw);
    const catalog = JSON.parse(raw);
    const sourceRows = catalog.rows.filter(row => row.path.startsWith('src/')).length;
    const packageRows = catalog.rows.filter(row => row.path.startsWith('node_modules/')).length;
    const admission = supplemental.get(observation.supplementalSources[index].path)?.toString('utf8') ?? '';
    const declarations = [
      [/^const CATALOG = '([^'\r\n]+)';\r?$/gmu, entry.path],
      [/^const CATALOG_BYTES = ([0-9]+);(?:[ \t]*\/\/[^\r\n]*)?\r?$/gmu, String(pin.bytes)],
      [/^const CATALOG_SHA256 = '([0-9a-f]{64})';\r?$/gmu, pin.sha256],
    ];
    if (!declarations.every(([pattern, expected]) => {
      const matches = [...admission.matchAll(pattern)];
      return matches.length === 1 && matches[0][1] === expected;
    })) throw new Error('Catalog admission changed');
    Object.assign(entry, pin, { sourceRows, packageRows, bareEdges: catalog.edges.length });
  }
  for (const source of observation.supplementalSources) {
    Object.assign(source, blobPin(supplemental.get(source.path)));
  }
  const candidatePins = JSON.stringify([observation.catalogs, observation.supplementalSources]);
  observation.sourceBaseline = commit;
  const manifest = Buffer.from(JSON.stringify(observation, null, 2) + '\n');
  const plan = planObservation(manifest, catalogs);
  const inputs = readBlobs(commit, listCurrentApiCreditSourceProfileInputPaths(plan));
  const result = compareCurrentApiCreditSourceProfile(plan, Object.freeze(path => inputs.get(path) ?? null));
  const roleStaticImports = result.status === 'BASELINE_INPUTS_MATCH'
    ? checkRoleStaticImports(observation, catalogs, inputs) : null;
  const complete = roleStaticImports?.every(role => role.missing.length === 0) ?? false;
  let status = result.status;
  if (roleStaticImports !== null) status = complete ? 'CANDIDATE_INPUTS_MATCH' : 'CANDIDATE_ROLE_IMPORT_MISSING';
  return {
    manifest,
    result,
    status,
    roleStaticImports,
    templateCommit,
    templateManifestSha256: templatePlan.profileSha256,
    publicationRefreshRequired: complete ? candidatePins !== templatePins : null,
  };
}

function verifyObservation(commit) {
  const plan = planObservation(readManifest(commit), readBlobs(commit, CATALOGS));
  const baseline = resolveCommit(plan.sourceBaseline);
  const paths = listCurrentApiCreditSourceProfileInputPaths(plan);
  const baselineResult = compareCommit(baseline, plan, paths);
  let observationResult = null;
  if (baselineResult.status === 'BASELINE_INPUTS_MATCH') {
    observationResult = commit === baseline ? baselineResult : compareCommit(commit, plan, paths);
  }
  const result = observationResult ?? baselineResult;
  const observationStatus = observationResult?.status === 'BASELINE_INPUTS_MATCH'
    ? 'OBSERVATION_INPUTS_MATCH' : observationResult?.status ?? 'NOT_CHECKED';
  process.stdout.write(JSON.stringify({ ...result, observationCommit: commit, baselineStatus: baselineResult.status,
    observationStatus }) + '\n');
  if (result.status !== 'BASELINE_INPUTS_MATCH') process.exitCode = result.status === 'SOURCE_DRIFT' ? 2 : 1;
}

try {
  const args = process.argv.slice(2);
  if (args[0] === '--emit-source-observation' || args[0] === '--check-candidate') {
    const [mode, ref] = args;
    if (args.length !== 2 || !COMMIT.test(ref)) throw new Error('Expected an exact candidate commit');
    const { manifest, result, status, ...report } = prepareObservation(resolveCommit(ref));
    if (mode === '--emit-source-observation') {
      if (status !== 'CANDIDATE_INPUTS_MATCH') throw new Error('Candidate source drift');
      process.stdout.write(manifest);
    } else {
      process.stdout.write(JSON.stringify({
        ...result,
        ...report,
        kind: 'API_CREDIT_GIT_SOURCE_CANDIDATE_REPORT',
        status,
        publicationObservationVerified: false,
      }) + '\n');
      if (status === 'SOURCE_DRIFT' || status === 'CANDIDATE_ROLE_IMPORT_MISSING') process.exitCode = 2;
      else if (status !== 'CANDIDATE_INPUTS_MATCH') process.exitCode = 1;
    }
  } else {
    const [ref = 'HEAD', ...extra] = args;
    if (extra.length || (ref !== 'HEAD' && !COMMIT.test(ref))) throw new Error('Invalid revision');
    verifyObservation(resolveCommit(ref));
  }
} catch {
  process.stderr.write('API_CREDIT_GIT_BASELINE_CHECK_REFUSED\n');
  process.exitCode = 1;
}
