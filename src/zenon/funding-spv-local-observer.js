import { Buffer } from 'node:buffer';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import process from 'node:process';
import { performance } from 'node:perf_hooks';
import { promisify, types } from 'node:util';

import { validateZenonChainProfile } from '../x402-wire.js';
import { observeFundingSpvCommitment } from './funding-spv-commitment-expectations.js';

const execute = promisify(execFile);
const EXPECTATIONS_FILE = 'funding-spv-expectations.json';
const MAX_BINARY_BYTES = 128 * 1024 * 1024;
const MAX_GENESIS_CONFIG_BYTES = 16 * 1024;
const MAX_EXPECTATIONS_BYTES = 256 * 1024;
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

function binary(value) {
  const selected = record(value, ['path', 'sha256']);
  return { path: path(selected.path), sha256: digest(selected.sha256) };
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
    if (typeof anchor.header_hash !== 'string') reject();
    const headerHash = anchor.header_hash.startsWith('0x') ? anchor.header_hash.slice(2) : anchor.header_hash;
    if (anchor.height !== 1 || String(anchor.chain_id) !== chain.chainIdentifier
        || digest(headerHash.toLowerCase()) !== chain.genesisMomentumHash) reject();
  } catch {
    reject();
  }
}

/** The launcher accepts a local bundle and no alternate command or transport. */
export function buildFundingSpvLocalInvocation(configuration, scratchPath, contextFingerprint) {
  const selected = record(configuration, [
    'observer', 'verifier', 'consumer', 'genesisConfig', 'protocolProfile', 'schedule',
    'state', 'bundle', 'window', 'retainHeaders', 'childTimeoutMs',
  ]);
  const observer = binary(selected.observer);
  const verifier = binary(selected.verifier);
  const consumer = binary(selected.consumer);
  const scratch = path(scratchPath);
  const genesisConfigPath = path(selected.genesisConfig);
  const expectationsPath = join(scratch, EXPECTATIONS_FILE);
  const { window, retainHeaders, childTimeoutMs } = selected;
  if (!['low', 'medium', 'high'].includes(window)
      || !Number.isInteger(retainHeaders) || retainHeaders < 1 || retainHeaders > 4096
      || !Number.isInteger(childTimeoutMs) || childTimeoutMs < 1 || childTimeoutMs > 60_000) reject();

  return Object.freeze({
    executable: observer.path,
    observerSha256: observer.sha256,
    genesisConfigPath,
    expectationsPath,
    timeoutMs: 2 * childTimeoutMs + 3000,
    argv: Object.freeze([
      '--verifier', verifier.path, '--verifier-sha256', verifier.sha256,
      '--consumer', consumer.path, '--consumer-sha256', consumer.sha256,
      '--command', 'verify-commitment',
      '--genesis-config', genesisConfigPath, '--protocol-profile', path(selected.protocolProfile),
      '--schedule', path(selected.schedule), '--state', path(selected.state),
      '--bundle', path(selected.bundle), '--expectations', expectationsPath,
      '--private-dir', scratch, '--expect-context', digest(contextFingerprint),
      '--window', window, '--retain-headers', String(retainHeaders), '--timeout', `${childTimeoutMs}ms`,
    ]),
  });
}

function sameFile(before, after) {
  return before.dev === after.dev && before.ino === after.ino && before.size === after.size
    && before.mode === after.mode && before.mtimeNs === after.mtimeNs && before.ctimeNs === after.ctimeNs;
}

async function checkedFile(filename, cap, verify) {
  const file = await open(filename, OPEN_FLAGS);
  try {
    const before = await file.stat({ bigint: true });
    if (!before.isFile() || before.size <= 0n || before.size > BigInt(cap)
        || before.nlink !== 1n || (before.mode & 0o022n) !== 0n) reject();
    await verify(file, before);
    if (!sameFile(before, await file.stat({ bigint: true }))
        || !sameFile(before, await lstat(filename, { bigint: true }))) reject();
  } finally {
    await file.close();
  }
}

async function checkObserverBinary(invocation) {
  await checkedFile(invocation.executable, MAX_BINARY_BYTES, async (file, info) => {
    if ((info.mode & 0o111n) === 0n) reject();
    const hash = createHash('sha256');
    let bytes = 0;
    for await (const chunk of file.createReadStream({ autoClose: false, end: MAX_BINARY_BYTES })) {
      bytes += chunk.length;
      hash.update(chunk);
    }
    if (BigInt(bytes) !== info.size || hash.digest('hex') !== invocation.observerSha256) reject();
  });
}

async function checkExpectations(filename, expected) {
  await checkedFile(filename, MAX_EXPECTATIONS_BYTES, async (file, info) => {
    if (info.uid !== BigInt(process.getuid()) || (info.mode & 0o777n) !== 0o600n
        || info.size !== BigInt(expected.length)) reject();
    let offset = 0;
    for await (const chunk of file.createReadStream({ autoClose: false, end: expected.length })) {
      if (!chunk.equals(expected.subarray(offset, offset + chunk.length))) reject();
      offset += chunk.length;
    }
    if (offset !== expected.length) reject();
  });
}

async function checkGenesisAnchor(filename, chainProfile) {
  await checkedFile(filename, MAX_GENESIS_CONFIG_BYTES, async (file, info) => {
    const expectedSize = Number(info.size);
    const buffer = Buffer.alloc(expectedSize + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset !== expectedSize) reject();
    const bytes = buffer.subarray(0, offset);
    const text = bytes.toString('utf8');
    if (!Buffer.from(text).equals(bytes)) reject();
    assertFundingSpvGenesisAnchor(text, chainProfile);
  });
}

/** Execute from an approved managed task whose registered expectations are
 * already staged. The task owner supplies stable trusted input paths and the
 * whole-task deadline. This entry neither provisions nor removes task files. */
export async function observeFundingSpvCommitmentFromLocalBundle(input, configuration) {
  if (arguments.length !== 2 || !['linux', 'darwin'].includes(process.platform)) reject();
  const { selection: selected } = record(input, ['serializedCheckpoint', 'expectedPins', 'selection']);
  if (selected === null || typeof selected !== 'object' || types.isProxy(selected)) reject();
  const chainProfile = record(dataProperty(selected, 'chainProfile'), [
    'version', 'chainIdentifier', 'genesisMomentumHash',
  ]);
  return observeFundingSpvCommitment(input, async selection => {
    const scratch = path(process.env.SPV_TASK_SCRATCH);
    const invocation = buildFundingSpvLocalInvocation(configuration, scratch, selection.contextFingerprint);
    const info = await lstat(scratch);
    if (!info.isDirectory() || info.uid !== process.getuid()
        || (info.mode & 0o777) !== 0o700 || await realpath(scratch) !== scratch) reject();
    await checkGenesisAnchor(invocation.genesisConfigPath, chainProfile);
    await checkExpectations(invocation.expectationsPath, Buffer.from(selection.expectationsJson));
    await checkObserverBinary(invocation);

    const started = performance.now();
    const running = execute(invocation.executable, invocation.argv, {
      cwd: scratch,
      env: { LANG: 'C', LC_ALL: 'C', TMPDIR: scratch },
      encoding: 'buffer',
      maxBuffer: 1024,
      timeout: invocation.timeoutMs,
      killSignal: 'SIGTERM',
    });
    const { stdout } = await running;
    if (performance.now() - started >= invocation.timeoutMs) reject();
    const { child } = running;
    return {
      exitCode: child.exitCode, signal: child.signalCode, stdout: stdout.toString('utf8'),
      stdoutComplete: child.stdout.readableEnded, stderrComplete: child.stderr.readableEnded,
    };
  });
}
