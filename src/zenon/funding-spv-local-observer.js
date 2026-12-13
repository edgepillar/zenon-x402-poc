import { Buffer } from 'node:buffer';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import process from 'node:process';
import { performance } from 'node:perf_hooks';
import { promisify, TextDecoder, types } from 'node:util';

import { validateZenonChainProfile } from '../x402-wire.js';
import {
  buildFundingSpvCommitmentExpectations, observeFundingSpvCommitment,
} from './funding-spv-commitment-expectations.js';

const execute = promisify(execFile);
const EXPECTATIONS_FILE = 'funding-spv-expectations.json';
const MAX_BINARY_BYTES = 128 * 1024 * 1024;
const MAX_GENESIS_CONFIG_BYTES = 16 * 1024;
const MAX_EXPECTATIONS_BYTES = 256 * 1024;
// Input limits mirror the reviewed SPV verifier's file readers and policy.
const MAX_PROTOCOL_PROFILE_BYTES = 16 * 1024;
const MAX_SCHEDULE_BYTES = 256 * 1024 * 1024;
const MAX_STATE_BYTES = 64 * 1024 * 1024;
const PINNED_JSON_READ_BYTES = 64 * 1024;
const MAX_PERSISTED_HEADERS = 100001;
const MAX_BUNDLE_BYTES = 64 * 1024 * 1024;
// Matches the pinned SPV verifier's strict-past depth selections.
const WINDOW_DEPTH = Object.freeze({ low: 6, medium: 60, high: 360 });
const OPEN_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const HASH = /^[0-9a-f]{64}$/u;

function reject() {
  throw new TypeError('funding_spv_local_observer_rejected');
}

function dataProperty(value, key) {
  const field = Object.getOwnPropertyDescriptor(value, key);
  if (!field?.enumerable || !Object.hasOwn(field, 'value')) reject();
  return field.value;
}

function record(value, keys) {
  if (value === null || typeof value !== 'object' || types.isProxy(value)
      || Object.getPrototypeOf(value) !== Object.prototype
      || Reflect.ownKeys(value).length !== keys.length) reject();
  return Object.fromEntries(keys.map(key => [key, dataProperty(value, key)]));
}

function path(value) {
  if (typeof value !== 'string' || value.includes('\0') || !isAbsolute(value)
      || Buffer.byteLength(value) > 4096 || resolve(value) !== value) reject();
  return value;
}

function digest(value) {
  if (typeof value !== 'string' || value.length !== 64 || !HASH.test(value)) reject();
  return value;
}

function retainedHash(value) {
  if (typeof value !== 'string') reject();
  return digest((value.startsWith('0x') ? value.slice(2) : value).toLowerCase());
}

function binary(value) {
  const selected = record(value, ['path', 'sha256']);
  return { path: path(selected.path), sha256: digest(selected.sha256) };
}

function inputFile(value, maxBytes) {
  const selected = record(value, ['path', 'bytes', 'sha256']);
  if (!Number.isSafeInteger(selected.bytes) || selected.bytes < 1 || selected.bytes > maxBytes) reject();
  return Object.freeze({ path: path(selected.path), bytes: selected.bytes, sha256: digest(selected.sha256) });
}

/** Match the verifier's genesis anchor to the selected x402 network. */
export function assertFundingSpvGenesisAnchor(genesisJson, chainProfile) {
  try {
    const chain = record(chainProfile, ['version', 'chainIdentifier', 'genesisMomentumHash']);
    validateZenonChainProfile(chain);
    if (typeof genesisJson !== 'string' || genesisJson.length > MAX_GENESIS_CONFIG_BYTES
        || Buffer.byteLength(genesisJson) > MAX_GENESIS_CONFIG_BYTES) reject();
    // The three permitted fields are scalars with comma-free values. Testing
    // the member count independently rejects duplicates before trusting JSON.parse.
    if (genesisJson.split(',').length !== 3) reject();
    const anchor = record(JSON.parse(genesisJson, (key, value, context) => {
      if ((key === 'chain_id' || key === 'height')
          && (!Number.isSafeInteger(value) || context?.source !== String(value))) reject();
      return value;
    }), ['chain_id', 'height', 'header_hash']);
    if (anchor.height !== 1 || String(anchor.chain_id) !== chain.chainIdentifier
        || retainedHash(anchor.header_hash) !== chain.genesisMomentumHash) reject();
  } catch {
    reject();
  }
}

/** The launcher accepts a local bundle and no alternate command or transport. */
export function buildFundingSpvLocalInvocation(configuration, scratchPath, contextFingerprint) {
  return captureInvocation(configuration, scratchPath, contextFingerprint).invocation;
}

function captureInvocation(configuration, scratchPath, contextFingerprint) {
  const selected = record(configuration, [
    'observer', 'verifier', 'consumer', 'genesisConfig', 'protocolProfile', 'schedule',
    'state', 'bundle', 'window', 'retainHeaders', 'childTimeoutMs',
  ]);
  const observer = binary(selected.observer);
  const verifier = binary(selected.verifier);
  const consumer = binary(selected.consumer);
  const scratch = path(scratchPath);
  const genesisConfig = inputFile(selected.genesisConfig, MAX_GENESIS_CONFIG_BYTES);
  const protocolProfile = inputFile(selected.protocolProfile, MAX_PROTOCOL_PROFILE_BYTES);
  const schedule = inputFile(selected.schedule, MAX_SCHEDULE_BYTES);
  const state = inputFile(selected.state, MAX_STATE_BYTES);
  const bundle = inputFile(selected.bundle, MAX_BUNDLE_BYTES);
  const expectationsPath = join(scratch, EXPECTATIONS_FILE);
  const { window, retainHeaders, childTimeoutMs } = selected;
  if (typeof window !== 'string' || !Object.hasOwn(WINDOW_DEPTH, window)) reject();
  const requiredDepth = WINDOW_DEPTH[window];
  if (!Number.isInteger(retainHeaders) || retainHeaders <= requiredDepth || retainHeaders > 4096
      || !Number.isInteger(childTimeoutMs) || childTimeoutMs < 1 || childTimeoutMs > 60_000) reject();

  const invocation = Object.freeze({
    executable: observer.path,
    observerSha256: observer.sha256,
    childExecutables: Object.freeze([verifier.path, consumer.path]),
    genesisConfig,
    retainedInputs: Object.freeze([protocolProfile, schedule, state, bundle]),
    expectationsPath,
    requiredDepth,
    retainHeaders,
    timeoutMs: 2 * childTimeoutMs + 3000,
    argv: Object.freeze([
      '--verifier', verifier.path, '--verifier-sha256', verifier.sha256,
      '--consumer', consumer.path, '--consumer-sha256', consumer.sha256,
      '--command', 'verify-commitment',
      '--genesis-config', genesisConfig.path, '--protocol-profile', protocolProfile.path,
      '--schedule', schedule.path, '--state', state.path,
      '--bundle', bundle.path, '--expectations', expectationsPath,
      '--private-dir', scratch, '--expect-context', digest(contextFingerprint),
      '--window', window, '--retain-headers', String(retainHeaders), '--timeout', `${childTimeoutMs}ms`,
    ]),
  });
  return { invocation, children: [verifier, consumer], state };
}

function sameFile(before, after) {
  return before.dev === after.dev && before.ino === after.ino && before.size === after.size
    && before.uid === after.uid && before.gid === after.gid && before.nlink === after.nlink
    && before.mode === after.mode && before.mtimeNs === after.mtimeNs && before.ctimeNs === after.ctimeNs;
}

async function requireFileIdentity(filename, before) {
  if (await realpath(filename) !== filename || !sameFile(before, await lstat(filename, { bigint: true }))) reject();
}

async function requireScratchIdentity(filename, before = null) {
  const info = await lstat(filename, { bigint: true });
  if (!info.isDirectory() || info.uid !== BigInt(process.getuid())
      || (info.mode & 0o777n) !== 0o700n || await realpath(filename) !== filename
      || (before !== null && (info.dev !== before.dev || info.ino !== before.ino
        || info.gid !== before.gid || info.mode !== before.mode))) reject();
  return info;
}

function requireRegularFile(info, cap) {
  if (!info.isFile() || info.size <= 0n || info.size > BigInt(cap)
      || info.nlink !== 1n || (info.mode & 0o022n) !== 0n) reject();
}

// The pinned observer checks the child executables' bytes. Retain their
// identities in the outer owner for the entire observer invocation.
async function captureChildExecutable(filename) {
  const before = await lstat(filename, { bigint: true });
  requireRegularFile(before, MAX_BINARY_BYTES);
  if ((before.mode & 0o111n) === 0n) reject();
  return { filename, before };
}

async function checkedFile(filename, cap, verify) {
  if (await realpath(filename) !== filename) reject();
  const file = await open(filename, OPEN_FLAGS);
  try {
    const before = await file.stat({ bigint: true });
    requireRegularFile(before, cap);
    await verify(file, before);
    if (!sameFile(before, await file.stat({ bigint: true }))) reject();
    await requireFileIdentity(filename, before);
    return { filename, before };
  } finally {
    await file.close();
  }
}

async function checkHashedFile(reference, requireTime, executable = false) {
  return checkedFile(reference.path, reference.bytes ?? MAX_BINARY_BYTES, async (file, info) => {
    requireTime();
    if ((executable && (info.mode & 0o111n) === 0n)
        || (reference.bytes !== undefined && info.size !== BigInt(reference.bytes))) reject();
    const hash = createHash('sha256');
    let bytes = 0;
    for await (const chunk of file.createReadStream({ autoClose: false, end: Number(info.size) })) {
      requireTime();
      bytes += chunk.length;
      hash.update(chunk);
    }
    if (BigInt(bytes) !== info.size || hash.digest('hex') !== reference.sha256) reject();
  });
}

async function checkExpectations(filename, expected, requireTime) {
  return checkedFile(filename, MAX_EXPECTATIONS_BYTES, async (file, info) => {
    requireTime();
    if (info.uid !== BigInt(process.getuid()) || (info.mode & 0o777n) !== 0o600n
        || info.size !== BigInt(expected.length)) reject();
    let offset = 0;
    for await (const chunk of file.createReadStream({ autoClose: false, end: expected.length })) {
      requireTime();
      if (!chunk.equals(expected.subarray(offset, offset + chunk.length))) reject();
      offset += chunk.length;
    }
    if (offset !== expected.length) reject();
  });
}

async function checkPinnedJson(reference, verify, requireTime) {
  return checkedFile(reference.path, reference.bytes, async (file, info) => {
    requireTime();
    const expectedSize = reference.bytes;
    if (info.size !== BigInt(expectedSize)) reject();
    const buffer = Buffer.alloc(expectedSize + 1);
    let offset = 0;
    while (offset < buffer.length) {
      requireTime();
      const length = Math.min(buffer.length - offset, PINNED_JSON_READ_BYTES);
      const { bytesRead } = await file.read(buffer, offset, length, offset);
      requireTime();
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset !== expectedSize) reject();
    const bytes = buffer.subarray(0, offset);
    if (createHash('sha256').update(bytes).digest('hex') !== reference.sha256) reject();
    verify(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
  });
}

// The reference consumer selects the commitment by height. Bind that height
// to the hash in the very same pinned retained window the verifier will use.
function requireRetainedCommitment(text, expectations, expectedHash) {
  const state = JSON.parse(text);
  if (state === null || typeof state !== 'object' || Array.isArray(state)
      || Object.keys(state).some(key => key !== 'retained_window' && /^retained_window$/iu.test(key))) reject();
  const headers = state.retained_window;
  const tip = expectations.verification_tip;
  const height = expectations.targets[0].momentum_height;
  if (!Array.isArray(headers) || headers.length === 0 || headers.length > MAX_PERSISTED_HEADERS
      || headers.length <= tip.height - height) reject();
  const firstHeight = tip.height - headers.length + 1;
  if (firstHeight <= 0) reject();
  for (const [index, header] of headers.entries()) {
    if (header === null || typeof header !== 'object' || Array.isArray(header)
        || Object.keys(header).some(key =>
          (key !== 'height' && /^height$/iu.test(key)) || (key !== 'hash' && /^hash$/iu.test(key)))
        || header.height !== firstHeight + index) reject();
  }
  if (retainedHash(headers.at(-1).hash) !== tip.hash
      || retainedHash(headers[height - firstHeight].hash) !== expectedHash) reject();
}

async function requireBundleIdentity(bundle) {
  for (const { filename, before } of bundle.checked) await requireFileIdentity(filename, before);
  await requireScratchIdentity(bundle.scratch, bundle.scratchIdentity);
}

async function checkLocalBundle(configuration, chainProfile, expectationsJson, deadline, verifyChildDigests, commitmentMomentumHash) {
  const requireTime = () => { if (performance.now() >= deadline) reject(); };
  requireTime();
  const scratch = path(process.env.SPV_TASK_SCRATCH);
  const expectations = JSON.parse(expectationsJson);
  const { invocation, children, state } = captureInvocation(configuration, scratch, expectations.context_fingerprint);
  const depth = expectations.verification_tip.height - expectations.targets[0].momentum_height;
  if (depth < invocation.requiredDepth || depth >= invocation.retainHeaders) reject();
  const scratchIdentity = await requireScratchIdentity(scratch);
  const checked = [await checkPinnedJson(invocation.genesisConfig, text => assertFundingSpvGenesisAnchor(text, chainProfile), requireTime)];
  for (const reference of invocation.retainedInputs) {
    requireTime();
    checked.push(reference === state && commitmentMomentumHash !== undefined
      ? await checkPinnedJson(reference, text => requireRetainedCommitment(text, expectations, commitmentMomentumHash), requireTime)
      : await checkHashedFile(reference, requireTime));
  }
  requireTime();
  checked.push(await checkExpectations(invocation.expectationsPath, Buffer.from(expectationsJson), requireTime));
  requireTime();
  checked.push(await checkHashedFile({ path: invocation.executable, sha256: invocation.observerSha256 }, requireTime, true));
  for (const child of children) {
    requireTime();
    checked.push(verifyChildDigests ? await checkHashedFile(child, requireTime, true) : await captureChildExecutable(child.path));
  }
  const bundle = { invocation, scratch, scratchIdentity, checked };
  await requireBundleIdentity(bundle);
  requireTime();
  return bundle;
}

function selectedChainProfile(input) {
  const { selection } = record(input, ['serializedCheckpoint', 'expectedPins', 'selection']);
  if (selection === null || typeof selection !== 'object' || types.isProxy(selection)) reject();
  return record(dataProperty(selection, 'chainProfile'), ['version', 'chainIdentifier', 'genesisMomentumHash']);
}

/** Check the staged bytes without launching an observer, verifier or consumer. */
export async function checkFundingSpvLocalBundle(input, configuration, openingDeadline, commitmentMomentumHash) {
  if (arguments.length < 3 || arguments.length > 4 || !['linux', 'darwin'].includes(process.platform)
      || !Number.isFinite(openingDeadline) || performance.now() >= openingDeadline) reject();
  if (arguments.length === 4 && digest(commitmentMomentumHash) === '0'.repeat(64)) reject();
  const chainProfile = selectedChainProfile(input);
  const expectations = buildFundingSpvCommitmentExpectations(input);
  const bundle = await checkLocalBundle(configuration, chainProfile, JSON.stringify(expectations) + '\n', openingDeadline, true, commitmentMomentumHash);
  return Object.freeze({ status: 'PINNED_LOCAL_BUNDLE_INPUTS_MATCH', checkedFiles: bundle.checked.length,
    nativeExecutions: 0, authority: 'NONE' });
}

/** Execute from an approved managed task whose registered expectations are
 * already staged. The task owner supplies stable trusted input paths and the
 * whole-task deadline. This entry neither provisions nor removes task files. */
export async function observeFundingSpvCommitmentFromLocalBundle(input, configuration, openingDeadline, commitmentMomentumHash) {
  if (arguments.length < 2 || arguments.length > 4 || !['linux', 'darwin'].includes(process.platform)
      || (openingDeadline !== undefined && !Number.isFinite(openingDeadline))) reject();
  if (arguments.length === 4 && (openingDeadline === undefined || digest(commitmentMomentumHash) === '0'.repeat(64))) reject();
  const deadline = openingDeadline ?? Infinity;
  if (performance.now() >= deadline) reject();
  const chainProfile = selectedChainProfile(input);
  return observeFundingSpvCommitment(input, async selection => {
    const bundle = await checkLocalBundle(configuration, chainProfile, selection.expectationsJson, deadline, false, commitmentMomentumHash);
    const { invocation, scratch } = bundle;

    const started = performance.now();
    const timeout = Math.min(invocation.timeoutMs, Math.floor(deadline - started));
    if (timeout < 1) reject();
    const running = execute(invocation.executable, invocation.argv, {
      cwd: scratch,
      env: { LANG: 'C', LC_ALL: 'C', TMPDIR: scratch },
      encoding: 'buffer',
      maxBuffer: 1024,
      timeout,
      killSignal: 'SIGTERM',
    });
    const { stdout } = await running;
    await requireBundleIdentity(bundle);
    if (performance.now() - started >= timeout) reject();
    const { child } = running;
    return {
      exitCode: child.exitCode, signal: child.signalCode, stdout: stdout.toString('utf8'),
      stdoutComplete: child.stdout.readableEnded, stderrComplete: child.stderr.readableEnded,
    };
  });
}
