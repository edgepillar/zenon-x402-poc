import { Buffer } from 'node:buffer';
import { types as utilTypes } from 'node:util';
import { constants, openSync, closeSync, lstatSync, fstatSync, readSync, writeSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout, clearTimeout } from 'node:timers';
import {
  snapshotOriginalServiceRequestCustodyPolicy,
  snapshotOriginalServiceRequestCustodyKey,
} from './service-credit-original-request-custody-contract.js';
import {
  prepareServiceCreditRecordedHistoryInspection,
  requireServiceCreditRecoveryOpeningReceipt,
  runServiceCreditRecoveryInspectionOwner,
  runServiceCreditRecordedResultInspectionOwner,
  runServiceCreditQuarantinedResultInspection,
} from './service-credit-recovery-inspection-owner.js';
import { consumeApiCreditRecoveryInspectionProfile, isApiCreditQuarantinedResultProfile, releaseApiCreditRecoveryInspectionProfile } from './api-credit-recovery-inspection-profile.js';

const FREEZE = Object.freeze, KEYS = Reflect.ownKeys, DESC = Object.getOwnPropertyDescriptor;
const OWN = Object.hasOwn, PROTO = Object.getPrototypeOf, APPLY = Reflect.apply;
const IS_PROXY = utilTypes.isProxy, SAFE = Number.isSafeInteger, IS = Object.is;
const PARSE = JSON.parse, STRINGIFY = JSON.stringify, NativeError = TypeError;
const NativePromise = Promise, SET_INPUT_TIMEOUT = setTimeout, CLEAR_INPUT_TIMEOUT = clearTimeout;
const OPEN = openSync, CLOSE = closeSync, LSTAT = lstatSync, FSTAT = fstatSync;
const READ = readSync, WRITE = writeSync, FROM = Buffer.from;
const POLICY = snapshotOriginalServiceRequestCustodyPolicy, KEY = snapshotOriginalServiceRequestCustodyKey;
const MANIFEST_BYTES = 16384, PROOF_BYTES = 1024, RESULT_BYTES = 2048;
const PROOF_INPUT_MS = 5000;
const FAILURE = 'SERVICE_CREDIT_RECOVERY_INSPECTION_FAILED\n';
const FIELDS = FREEZE(['inspectionVersion', 'payerDatabasePath', 'backendDatabasePath',
  'fundingResourceUrl', 'custodyPolicy', 'selectedGrantId', 'deadlineMs', 'requestKey',
  'expectedCheckpointPins', 'backendLimits']);
const LIMITS = FREEZE(['busyTimeoutMs', 'maxStateBytes', 'maxOffers', 'maxGrants', 'maxRequests']);

/**
 * Operator entry over the EXISTING V6 payer/backend recovery connection.
 * No new store, migration, grant, request, proof, retry, reconciliation action,
 * signer, payment, transport or pricing policy is created. Only the current
 * backend openExisting method and V6 no-dispatch client are used.
 *
 * Usage: node src/service-credit-recovery-inspect-cli.js
 *   --manifest <absolute-private-file> --allowed-root <absolute-private-root>
 * Supply the ORIGINAL service Authorization value on stdin, not argv/env or the
 * manifest. It is never persisted or echoed. Strings cannot be reliably erased.
 * The private manifest supplies INDEPENDENT original checkpoint pins; they are
 * never learned from the database to manufacture a new trust root.
 *
 * Opening is NOT SQLite readOnly: native transactions and V6 owner_epoch
 * acquisition remain real local writes. Both stores must already exist.
 * No-dispatch is API attenuation, not an OS/network/same-UID sandbox. A fixed
 * throwing deriveCost forbids a cost decision; it does not invent economics.
 *
 * Own one backend handle and one V6 payer connection, query once, close the
 * payer once and then the backend only after a proven quiescent payer close.
 * Unreturned/unknown payer ownership retains the borrowed backend. A close
 * failure refuses output and is never retried or represented as release. Only native
 * stdin acquisition has a 5000 ms application timer. It is not a store-operation
 * timeout, forced cancellation, file cleanup or hard OS/native lifetime promise.
 *
 * Returned JSON is redacted DATA: backend CACHED_SUCCESS is a recorded claim,
 * never confirmed delivery, current authority, safe retry, funding, finality,
 * crash/restart durability, live readiness or permission to replace/pay.
 * Existing default CLIs, stores and original payment bytes/hash remain unchanged.
 * Preserve the VALIDATED same-signed-block rule versus UNKNOWN/ACKNOWLEDGED.
 */
export async function inspectServiceCreditOriginal(configuration) {
  let stage = 'INPUT';
  try {
    if (arguments.length !== 1) fail();
    const top = exact(configuration, ['manifestPath', 'allowedRoot', 'authorizationHeader']);
    stage = 'MANIFEST'; const config = loadManifest(top.manifestPath, top.allowedRoot), proof = top.authorizationHeader;
    if (typeof proof !== 'string' || !proof.startsWith('ServiceCredit ') || proof.length > PROOF_BYTES
        || Buffer.byteLength(proof, 'utf8') > PROOF_BYTES || /[\r\n\0]/.test(proof)) fail();
    stage = 'MODULES'; return await inspectCaptured(config, proof, null, FREEZE(function requireLegacyInput() {}));
  } catch (error) {
    const descriptor = error !== null && typeof error === 'object' && !IS_PROXY(error) ? DESC(error, 'stage') : null;
    fail(descriptor && OWN(descriptor, 'value') && typeof descriptor.value === 'string' ? descriptor.value : stage);
  }
}

/** Fixed operator pipe input: all DATA is admitted before native imports.
 * Only existing stores and the actual V6 no-dispatch connection are opened.
 * A pending consumer owns its profile release, including after outer expiry. */
export async function inspectServiceCreditCapturedOriginal(profile, requireOpening) {
  if (arguments.length !== 2) fail(); return inspectCapturedProfile(profile, requireOpening, false);
}
/** Explicit product-only cache output; the legacy redacted mode is unchanged. */
export async function inspectServiceCreditCapturedRecordedResult(profile, requireOpening) {
  if (arguments.length !== 2) fail();
  if (!isApiCreditQuarantinedResultProfile(profile)) return inspectCapturedProfile(profile, requireOpening, true);
  try {
    if (typeof requireOpening !== 'function' || IS_PROXY(requireOpening) || !Object.isFrozen(requireOpening)) fail();
    const ports = await loadHeldResultPorts(requireOpening);
    return runServiceCreditQuarantinedResultInspection(profile, ports, requireOpening);
  } finally { profile.release(); }
}
async function inspectCapturedProfile(profile, requireOpening, recorded) {
  try {
    if (typeof requireOpening !== 'function' || IS_PROXY(requireOpening) || !Object.isFrozen(requireOpening)) fail();
    requireServiceCreditRecoveryOpeningReceipt(requireOpening(), 'INPUT');
    const captured = consumeApiCreditRecoveryInspectionProfile(profile);
    return await inspectCaptured(captured.manifest, captured.authorizationHeader, captured.serializedCheckpoint, requireOpening, recorded);
  } finally { try { releaseApiCreditRecoveryInspectionProfile(profile); } catch {} }
}
/** Ordered recovery from existing stores only. Keep the caller's opening
 * guard through module loads, admission pacing, reads and both closes. */
export async function inspectServiceCreditRecordedHistory(profiles, requireOpening) {
  if (arguments.length !== 2 || typeof requireOpening !== 'function'
      || IS_PROXY(requireOpening) || !Object.isFrozen(requireOpening)) fail('INPUT');
  const inspect = prepareServiceCreditRecordedHistoryInspection(profiles);
  const ports = await loadInspectionPorts(requireOpening, true);
  return inspect(ports, requireOpening);
}

async function inspectCaptured(manifest, proof, serializedCheckpoint, requireOpening, recorded = false) {
  const ports = await loadInspectionPorts(requireOpening, recorded);
  return (recorded ? runServiceCreditRecordedResultInspectionOwner : runServiceCreditRecoveryInspectionOwner)({ manifest, authorizationHeader: proof, serializedCheckpoint, ports, requireOpening });
}

// No writer, service submission or paired-client close on the held path.
// Both readers own only stopped, existing databases. The proof reader borrows
// the backend for one synchronous exact query and is retired before return.
async function loadHeldResultPorts(requireOpening) {
  const { openBackend, readFunding, closeBackend } = await loadInspectionPorts(requireOpening, true);
  requireServiceCreditRecoveryOpeningReceipt(requireOpening(), 'MODULES');
  const { openZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6ReadOnly: open,
    ZenonFundingPayerRecoverySqliteStore } = await import('./service-credit-zenon-funding-post-v1-payer-recovery-sqlite-store.js');
  requireServiceCreditRecoveryOpeningReceipt(requireOpening(), 'MODULES');
  const { createServiceCreditRecordedHttpOutcomeReader } = await import('./service-credit-backend-original-outcome-reader.js');
  const { getOriginalPaymentCheckpoint, loadWithOriginalRecoverySnapshotV6, close, inspectFundingOriginalLifecycle } =
    ZenonFundingPayerRecoverySqliteStore.prototype;
  return FREEZE({
    openBackend, readFunding, closeBackend,
    openPayer: FREEZE(c => open({ databasePath: c.payerDatabasePath, allowedRoot: c.allowedRoot,
      resourceUrl: c.fundingResourceUrl, custodyPolicy: c.custodyPolicy })),
    readCheckpoint: FREEZE((store, pins) => APPLY(getOriginalPaymentCheckpoint, store, [pins])),
    readCustody: FREEZE((store, key) => APPLY(loadWithOriginalRecoverySnapshotV6, store, [key]).snapshot),
    closePayer: FREEZE(store => {
      if (APPLY(close, store, []) !== undefined) fail('PAYER_CLOSE');
      const state = APPLY(inspectFundingOriginalLifecycle, store, []);
      if (state.closed !== true || state.active !== false || state.databaseOpen !== false || state.quarantined !== false) fail('PAYER_CLOSE');
    }),
    readExactOriginal: FREEZE((store, envelope, request) => {
      const reader = createServiceCreditRecordedHttpOutcomeReader({ store, admittedGrantId: request.grantId });
      try { return reader.readExactOriginal(envelope, request); }
      finally { if (reader.close().status !== 'CLOSED') fail('BACKEND_CLOSE'); }
    }),
  });
}

async function loadInspectionPorts(requireOpening, recorded) {
  requireServiceCreditRecoveryOpeningReceipt(requireOpening(), 'MODULES');
  const { ServiceCreditSqliteStore } = await import('./service-credit-sqlite-store.js');
  const OPEN_RECORDED_BACKEND = ServiceCreditSqliteStore.openExistingReadOnly;
  const READ_FUNDING = ServiceCreditSqliteStore.prototype.getStoppedGrantAccountingSnapshot;
  requireServiceCreditRecoveryOpeningReceipt(requireOpening(), 'MODULES');
  const { openServiceCreditCustodiedSqliteBackendRecoveryClientV6,
    openServiceCreditCustodiedSqliteBackendRecordedResultClientV6 } = await import('./service-credit-custodied-backend-recovery-client.js');
  requireServiceCreditRecoveryOpeningReceipt(requireOpening(), 'MODULES');
  const OPEN_BACKEND = ServiceCreditSqliteStore.openExisting, CLOSE_BACKEND = ServiceCreditSqliteStore.prototype.close;
  const openPayer = recorded ? openServiceCreditCustodiedSqliteBackendRecordedResultClientV6
    : openServiceCreditCustodiedSqliteBackendRecoveryClientV6;
  // The inspection owner checks the receipt immediately before each opener.
  return FREEZE({
    ...(recorded ? { readFunding: FREEZE(function readFunding(store, grantId, paymentHash) {
      return APPLY(READ_FUNDING, store, [grantId, paymentHash]);
    }) } : {}),
    openBackend: FREEZE(function openExistingBackend(c) {
      const opener = recorded ? OPEN_RECORDED_BACKEND : OPEN_BACKEND;
      return APPLY(opener, ServiceCreditSqliteStore, [{ databasePath: c.backendDatabasePath, allowedRoot: c.allowedRoot,
        deriveCost: FREEZE(function inspectionCannotDeriveCost() { fail(); }), ...c.backendLimits }]);
    }),
    openPayer: FREEZE(function openExistingPayer(c, backendStore) {
      return openPayer({ databasePath: c.payerDatabasePath, allowedRoot: c.allowedRoot,
        backendStore, fundingResourceUrl: c.fundingResourceUrl, custodyPolicy: c.custodyPolicy, selectedGrantId: c.selectedGrantId, deadlineMs: c.deadlineMs });
    }),
    closeBackend: FREEZE(function closeExistingBackend(store) { return APPLY(CLOSE_BACKEND, store, []); })
  });
}

/** Same bounded argument/manifest/owner path as the launcher; no output hook. */
export async function runServiceCreditRecoveryInspectCli(argv, authorizationHeader) {
  try {
    if (arguments.length !== 2) fail();
    const args = captureArgs(argv);
    const result = await inspectServiceCreditOriginal({
      manifestPath: args[1], allowedRoot: args[3], authorizationHeader,
    });
    const stdout = STRINGIFY(result) + '\n';
    if (Buffer.byteLength(stdout, 'utf8') > RESULT_BYTES) fail();
    return FREEZE({ exitCode: 0, stdout, stderr: '' });
  } catch { return FREEZE({ exitCode: 1, stdout: '', stderr: FAILURE }); }
  finally { argv = null; authorizationHeader = null; }
}

function captureArgs(argv) {
  if (IS_PROXY(argv) || !Array.isArray(argv) || PROTO(argv) !== Array.prototype
      || KEYS(argv).length !== 5) fail();
  const length = DESC(argv, 'length');
  if (!length || !OWN(length, 'value') || length.value !== 4) fail();
  const args = [];
  for (let i = 0; i < 4; i++) {
    const d = DESC(argv, String(i));
    if (!d || !OWN(d, 'value') || d.enumerable !== true || typeof d.value !== 'string') fail();
    args[i] = d.value;
  }
  if (args[0] !== '--manifest' || args[2] !== '--allowed-root') fail();
  return args;
}

function exact(value, fields) {
  if (value === null || typeof value !== 'object' || IS_PROXY(value)
      || PROTO(value) !== Object.prototype || KEYS(value).length !== fields.length) fail();
  const captured = Object.create(null);
  for (const key of fields) {
    const d = DESC(value, key);
    if (!d || !OWN(d, 'value') || d.enumerable !== true) fail();
    captured[key] = d.value;
  }
  return captured;
}
function absolute(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096
      || value.includes('\0') || !isAbsolute(value) || resolve(value) !== value) fail();
  return value;
}
function within(root, path) {
  const rel = relative(root, path);
  return rel !== '' && rel !== '..' && !rel.startsWith('../') && !isAbsolute(rel);
}
function identity(s) {
  return ['dev','ino','uid','gid','mode','nlink','size','mtimeNs','ctimeNs'].map(k => String(s[k]));
}
function sameIdentity(a, b) {
  const x = identity(a), y = identity(b);
  return x.length === y.length && x.every((v, i) => v === y[i]);
}
function readManifest(path, root) {
  if (typeof process.getuid !== 'function') fail();
  const uid = BigInt(process.getuid()), rootStat = LSTAT(root, { bigint: true });
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink() || rootStat.uid !== uid
      || (rootStat.mode & 0o077n) !== 0n) fail();
  for (let p = path;; p = dirname(p)) {
    if (LSTAT(p, { bigint: true }).isSymbolicLink()) fail();
    if (dirname(p) === p) break;
  }
  const before = LSTAT(path, { bigint: true });
  if (!before.isFile() || before.isSymbolicLink() || before.uid !== uid || before.nlink !== 1n
      || (before.mode & 0o077n) !== 0n || before.size < 1n || before.size > BigInt(MANIFEST_BYTES)) fail();
  const fd = OPEN(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  const raw = Buffer.alloc(Number(before.size) + 1);
  let used = 0;
  try {
    if (!sameIdentity(before, FSTAT(fd, { bigint: true }))) fail();
    while (used < raw.length) {
      const n = READ(fd, raw, used, raw.length - used, null);
      if (n === 0) break;
      used += n;
    }
    if (!sameIdentity(before, FSTAT(fd, { bigint: true }))) fail();
  } finally { CLOSE(fd); }
  try {
    if (!sameIdentity(before, LSTAT(path, { bigint: true }))
        || !sameIdentity(rootStat, LSTAT(root, { bigint: true })) || used !== Number(before.size)) fail();
    const text = new TextDecoder('utf-8', { fatal: true }).decode(raw.subarray(0, used));
    return PARSE(text);
  } finally { raw.fill(0); }
}
function loadManifest(manifestPath, allowedRoot) {
  const root = absolute(allowedRoot), path = absolute(manifestPath);
  if (!within(root, path)) fail();
  const c = exact(readManifest(path, root), FIELDS);
  if (c.inspectionVersion !== 1) fail();
  for (const field of ['payerDatabasePath', 'backendDatabasePath'])
    if (!within(root, absolute(c[field]))) fail();
  if (c.payerDatabasePath === c.backendDatabasePath || c.payerDatabasePath === path
      || c.backendDatabasePath === path) fail();
  const policy = POLICY(c.custodyPolicy, c.fundingResourceUrl), key = KEY(c.requestKey);
  if (key.grantId !== c.selectedGrantId || !SAFE(c.deadlineMs) || c.deadlineMs < 1
      || c.deadlineMs > 60000 || IS(c.deadlineMs, -0)
      || typeof c.fundingResourceUrl !== 'string' || c.fundingResourceUrl.length > 8192) fail();
  const limits = exact(c.backendLimits, LIMITS);
  for (const field of LIMITS)
    if (!SAFE(limits[field]) || limits[field] < 1 || IS(limits[field], -0)) fail();
  if (limits.busyTimeoutMs > 5000 || limits.maxStateBytes < 512 || limits.maxStateBytes > 1048576
      || limits.maxOffers > 1024 || limits.maxGrants > 1024 || limits.maxRequests > 1024) fail();
  // Parsed bounded JSON is DATA; the real V6 checkpoint reader validates exact
  // binding/digest semantics against these independently supplied pins.
  exact(c.expectedCheckpointPins, ['binding', 'digests']);
  return FREEZE({ ...c, allowedRoot: root, custodyPolicy: policy, requestKey: key,
    backendLimits: FREEZE({ ...limits }) });
}
function fail(stage = 'INPUT') {
  const error = new NativeError('SERVICE_CREDIT_RECOVERY_INSPECTION_FAILED');
  Object.defineProperty(error, 'code', { value: 'SERVICE_CREDIT_RECOVERY_INSPECTION_FAILED', enumerable: true });
  Object.defineProperty(error, 'stack', { value: 'TypeError: SERVICE_CREDIT_RECOVERY_INSPECTION_FAILED' });
  Object.defineProperty(error, 'stage', { value: stage, enumerable: true });
  throw FREEZE(error);
}
function writeLine(fd, line) {
  if (!line) return;
  const bytes = APPLY(FROM, Buffer, [line, 'utf8']);
  if (WRITE(fd, bytes, 0, bytes.length) !== bytes.length) fail();
}
function stdinProof() {
  // The native launcher owns this stdin stream. Do not use an uncancellable
  // blocking fd read or accept a credential before EOF. No store is open yet.
  const input = process.stdin;
  return new NativePromise((resolveInput, rejectInput) => {
    const raw = Buffer.alloc(PROOF_BYTES + 2);
    let used = 0, settled = false, timer = null;
    function finish(complete) {
      if (settled) return;
      settled = true;
      if (timer !== null) { CLEAR_INPUT_TIMEOUT(timer); timer = null; }
      try {
        input.pause();
        input.removeListener('data', onData);
        input.removeListener('end', onEnd);
        // Keep the fixed error guard until native close; late input events
        // cannot change the outcome or authorize opening either store.
        if (!input.destroyed) input.destroy();
        if (!complete) fail();
        let text = new TextDecoder('utf-8', { fatal: true }).decode(raw.subarray(0, used));
        if (text.endsWith('\n')) text = text.slice(0, -1);
        if (text.length > PROOF_BYTES || Buffer.byteLength(text, 'utf8') > PROOF_BYTES
            || /[\r\n\0]/.test(text)) fail();
        resolveInput(text);
      } catch (error) { rejectInput(error); }
      finally { raw.fill(0); }
    }
    function onData(chunk) {
      if (settled) return;
      try {
        if (!Buffer.isBuffer(chunk) || chunk.length > PROOF_BYTES + 1 - used) {
          finish(false); return;
        }
        chunk.copy(raw, used); used += chunk.length;
      } catch { finish(false); }
    }
    function onEnd() { finish(true); }
    function onError() { finish(false); }
    function onClose() {
      if (!settled) finish(false);
      input.removeListener('error', onError);
    }
    try {
      input.on('error', onError); input.once('close', onClose);
      input.on('data', onData); input.once('end', onEnd);
      // One TOTAL budget, never reset by partial bytes or renewed input.
      timer = SET_INPUT_TIMEOUT(() => finish(false), PROOF_INPUT_MS);
      input.resume();
    } catch { finish(false); }
  });
}
if (typeof process.argv[1] === 'string' && pathToFileURL(process.argv[1]).href === import.meta.url) {
  void (async () => {
    let result;
    try {
      const args = captureArgs(process.argv.slice(2)); // Refuse bad flags before waiting on stdin.
      result = await runServiceCreditRecoveryInspectCli(args, await stdinProof());
    }
    catch { result = { exitCode: 1, stdout: '', stderr: FAILURE }; }
    process.exitCode = result.exitCode;
    writeLine(result.exitCode === 0 ? 1 : 2, result.exitCode === 0 ? result.stdout : result.stderr);
  })().catch(() => { process.exitCode = 1; try { writeLine(2, FAILURE); } catch {} });
}
