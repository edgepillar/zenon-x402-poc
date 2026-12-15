import { captureApiCreditRecordedResultInspectionOutput, captureApiCreditQuarantinedResultOutput } from './api-credit-recorded-result-inspection.js';
import { Buffer } from 'node:buffer';
import { types } from 'node:util';
import { createHash } from 'node:crypto';
import { decodeApiCreditPayerInspectionProfile } from './api-credit-funding-inspection-profile.js';
import { captureApiCreditFundingInspectionOutput, captureApiCreditQuarantinedRequestOutput,
  captureApiCreditQuarantinedHistoryOutput } from './api-credit-funding-inspection-owner.js';
import { decodeApiCreditOriginalGrantQueryProfile } from './api-credit-original-grant-query-profile.js';
import { captureApiCreditOriginalGrantQueryOutput } from './api-credit-original-grant-query-owner.js';
import { canonicalJson } from './canonical.js';
import { decodeApiCreditRecoveryInspectionProfile, decodeApiCreditRecordedResultProfile, decodeApiCreditRecordedHistoryProfile, RECORDED_HISTORY_LINE_BYTES } from './api-credit-recovery-inspection-profile.js';
import { captureServiceCreditRecoveryInspectionOutput } from './service-credit-recovery-inspection-owner.js';
import { decodeApiCreditSignerInspectionProfile } from './api-credit-signer-inspection-profile.js';
import { captureApiCreditSignerInspectionOutput } from './original-funding-signer-inspection-owner.js';

const F = Object.freeze, DESC = Object.getOwnPropertyDescriptor, OWN = Object.hasOwn, PP = Promise.prototype, THEN = PP.then, FAILED = new Set();
export const RECORDED_HISTORY_CHANNEL_LIMITS = F({
  maxCommands: 2, maxLineBytes: RECORDED_HISTORY_LINE_BYTES,
  maxInputBytes: RECORDED_HISTORY_LINE_BYTES + 1, maxOutputBytes: RECORDED_HISTORY_LINE_BYTES + 1, closeWaitMs: 1000,
});
export async function readApiCreditInspectionEnvelope(channel, guard) {
  guard();
  const line = await channel.readCommand();
  guard();
  if (typeof line !== 'string' || await channel.readCommand() !== null) fail();
  guard();
  return line;
}
function fail() { throw new TypeError('API_CREDIT_RECOVERY_INSPECTION_UNKNOWN'); }
function fields(value, names) {
  if (value === null || typeof value !== 'object' || types.isProxy(value) || Object.getPrototypeOf(value) !== Object.prototype
      || Reflect.ownKeys(value).length !== names.length) fail();
  const out = {};
  for (const name of names) { const d = DESC(value, name); if (!d?.enumerable || !OWN(d, 'value')) fail(); out[name] = d.value; }
  return out;
}
function observe(p, yes, no) {
  if (PP.then !== THEN || DESC(Object.prototype, 'then') !== undefined || !types.isPromise(p) || types.isProxy(p)
      || Object.getPrototypeOf(p) !== PP || Object.getOwnPropertyNames(p).some(k => k !== 'constructor')) fail();
  const d = DESC(p, 'constructor'); if (d && (!OWN(d, 'value') || d.value !== Promise)) fail();
  const bridge = Reflect.apply(THEN, p, [yes, no]); Reflect.apply(THEN, bridge, [() => {}, () => {}]);
}
function signal() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; });
  Object.defineProperty(promise, 'constructor', { value: Promise }); observe(promise, () => {}, () => {}); return { promise, resolve, reject }; }
/** Trusted fixed inspection/pipe ports only. JSON cannot select them. One
 * startup budget includes EOF, admission, native inspection and result write.
 * Expiry is observation, never cancellation or a competing store close. */
export async function runApiCreditRecoveryInspectionCoordinator(configuration) {
  if (arguments.length !== 1) fail(); return createCoordinator(configuration, 'INSPECT').run();
}
export async function runApiCreditSignerInspectionCoordinator(configuration) {
  if (arguments.length !== 1) fail(); return createCoordinator(configuration, 'SIGNER_INSPECT').run();
}
export async function runApiCreditRecordedResultInspectionCoordinator(configuration) {
  if (arguments.length !== 1) fail(); return createCoordinator(configuration, 'RECORDED_RESULT').run();
}
export async function runApiCreditRecordedHistoryInspectionCoordinator(configuration) {
  if (arguments.length !== 1) fail(); return createCoordinator(configuration, 'RECORDED_HISTORY').run();
}
export async function runApiCreditFundingInspectionCoordinator(configuration) {
  if (arguments.length !== 1) fail(); return createCoordinator(configuration, 'FUNDING_INSPECT').run();
}
export async function runApiCreditOriginalGrantQueryCoordinator(configuration) {
  if (arguments.length !== 1) fail(); return createCoordinator(configuration, 'ORIGINAL_GRANT_QUERY').run();
}
/** The same coordinator frame with a cached run and an immediate stop guard.
 * No extra store, owner, timer window, inspection, output retry or authority. */
export function createApiCreditRecoveryInspectionCoordinator(configuration) {
  if (arguments.length !== 1) fail(); return createCoordinator(configuration, 'INSPECT');
}
export function createApiCreditSignerInspectionCoordinator(configuration) {
  if (arguments.length !== 1) fail(); return createCoordinator(configuration, 'SIGNER_INSPECT');
}
export function createApiCreditRecordedResultInspectionCoordinator(configuration) {
  if (arguments.length !== 1) fail(); return createCoordinator(configuration, 'RECORDED_RESULT');
}
export function createApiCreditRecordedHistoryInspectionCoordinator(configuration) {
  if (arguments.length !== 1) fail(); return createCoordinator(configuration, 'RECORDED_HISTORY');
}
export function createApiCreditFundingInspectionCoordinator(configuration) {
  if (arguments.length !== 1) fail(); return createCoordinator(configuration, 'FUNDING_INSPECT');
}
export function createApiCreditOriginalGrantQueryCoordinator(configuration) {
  if (arguments.length !== 1) fail(); return createCoordinator(configuration, 'ORIGINAL_GRANT_QUERY');
}

// Only the fixed wrappers above select a mode. Never choose a decoder from
// an untrusted profile or from a caller's descriptor name.
const MODES = {
  INSPECT: {
    fd: 'inspectionFd', version: 'apiCreditRecoveryInspectionVersion',
    decodeProfile: decodeApiCreditRecoveryInspectionProfile, captureOutput: captureServiceCreditRecoveryInspectionOutput,
  },
  SIGNER_INSPECT: {
    fd: 'signerInspectionFd', version: 'apiCreditSignerInspectionVersion',
    decodeProfile: decodeApiCreditSignerInspectionProfile, captureOutput: captureApiCreditSignerInspectionOutput,
  },
  RECORDED_RESULT: {
    fd: 'recordedResultFd', version: 'apiCreditRecordedResultInspectionVersion',
    decodeProfile: decodeApiCreditRecordedResultProfile, captureOutput: captureApiCreditRecordedResultInspectionOutput,
  },
  RECORDED_HISTORY: {
    fd: 'recordedHistoryFd', version: 'apiCreditRecordedHistoryInspectionVersion',
    decodeProfile: decodeApiCreditRecordedHistoryProfile, captureOutput: captureHistoryOutput,
  },
  FUNDING_INSPECT: {
    fd: 'fundingInspectionFd', version: 'apiCreditFundingInspectionVersion',
    decodeProfile: decodeApiCreditPayerInspectionProfile, captureOutput: captureApiCreditFundingInspectionOutput,
  },
  ORIGINAL_GRANT_QUERY: {
    fd: 'originalGrantQueryFd', version: 'apiCreditOriginalGrantQueryVersion',
    decodeProfile: decodeApiCreditOriginalGrantQueryProfile, captureOutput: captureApiCreditOriginalGrantQueryOutput,
  },
};
function captureHistoryOutput(rows, keys) {
  if (types.isProxy(rows) || !Array.isArray(rows) || Object.getPrototypeOf(rows) !== Array.prototype
      || !Object.isFrozen(rows) || rows.length !== keys.length || Reflect.ownKeys(rows).length !== keys.length + 1) fail();
  const results = [];
  for (let i = 0; i < keys.length; i++) {
    const d = DESC(rows, String(i));
    if (!d?.enumerable || !OWN(d, 'value')) fail();
    const result = captureApiCreditRecordedResultInspectionOutput(d.value);
    if (result.grantId !== keys[i].grantId || result.requestId !== keys[i].requestId
        || result.backendStatus === 'CLOSED' || result.backendStatus === 'UNAVAILABLE') fail();
    results.push(result);
  }
  return F(results);
}
function createCoordinator(configuration, mode) {
  if (FAILED.size >= 16) fail();
  const { fd, version, decodeProfile, captureOutput } = MODES[mode];
  const grantQuery = mode === 'ORIGINAL_GRANT_QUERY', funding = mode === 'FUNDING_INSPECT';
  const signer = mode === 'SIGNER_INSPECT', recorded = mode === 'RECORDED_RESULT', history = mode === 'RECORDED_HISTORY';
  const c = fields(configuration, ['arguments', 'ports']), a = fields(c.arguments, ['mode', fd, 'outputFd', 'bootstrapMs']);
  if (a.mode !== mode || !Number.isSafeInteger(a.bootstrapMs) || a.bootstrapMs < 1 || a.bootstrapMs > 60000
      || [a[fd], a.outputFd].some(n => !Number.isSafeInteger(n) || n < 3 || n > 1023) || a[fd] === a.outputFd) fail();
  const p = fields(c.ports, ['readProfile', 'inspectOriginal', 'writeResult', 'close', 'inspect', 'clock', 'armTimer', 'cancelTimer']);
  for (const fn of Object.values(p)) if (typeof fn !== 'function' || types.isProxy(fn) || !Object.isFrozen(fn)) fail();
  const frame = { stage: 'PROFILE', prepared: null, inspectionEntered: false, outputWritten: false, opening: true, unknown: false,
    current: null, value: null, deadline: null, last: null, timer: null, timerCancelHandle: null, opaque: [],
    closeDeadline: null, closeRequested: false, closeReceipt: null, closeTimer: null, closed: false,
    runReceipt: null, stopRequested: false, terminal: false };
  function clock() { const n = p.clock(); if (typeof n !== 'bigint' || frame.last !== null && n < frame.last) fail(); frame.last = n; return n; }
  function expire() { if (!frame.opening) return; frame.opening = false; frame.unknown = true;
    if (frame.current !== null) frame.current.reject(Error('inspection expired')); FAILED.add(frame); }
  const guard = F(function requireOpening() {
    if (arguments.length !== 0 || !frame.opening || frame.unknown) fail();
    try {
      const now = clock();
      // The borrowed clock may synchronously stop or expire this run. Its
      // numeric result cannot restore permission to enter the next port.
      if (!frame.opening || frame.unknown || now >= frame.deadline) { expire(); fail(); }
    } catch { expire(); fail(); }
  });
  function stage(invoke) {
    guard(); const out = signal(); frame.current = out;
    const current = F(function requireCurrentStage() { if (arguments.length !== 0 || frame.current !== out) fail(); guard(); });
    try { observe(invoke(current), value => {
      if (frame.current !== out || !frame.opening) return;
      try { guard(); frame.current = null; frame.value = value; out.resolve(undefined); }
      catch { out.reject(Error('inspection expired')); }
    }, () => { if (frame.current === out) { frame.current = null; out.reject(Error('inspection refused')); } }); }
    catch { frame.unknown = true; frame.opening = false; out.reject(Error('inspection unknown')); }
    return out.promise;
  }
  function channelClosed() {
    const v = p.inspect(); if (v === null || typeof v !== 'object' || types.isProxy(v) || !Object.isFrozen(v)) fail();
    for (const [name, expected] of [['lifecycle', 'CLOSED'], ['held', false], ['reading', false], ['writing', false]]) {
      const d = DESC(v, name); if (!d || !OWN(d, 'value') || d.value !== expected) return false;
    }
    return true;
  }
  function keepOpaque(value) {
    frame.opaque.push(value);
    // Only observe genuine native promises; never assimilate a thenable or
    // call an opaque timer receipt as a cleanup capability.
    try { observe(value, () => {}, () => {}); } catch {}
  }
  function timerToken(value) {
    if (value === null || value === undefined || types.isPromise(value) || types.isProxy(value)) {
      frame.unknown = true; keepOpaque(value); fail();
    }
    return value;
  }
  function cancelOwnedTimer(token) {
    let value;
    try { value = p.cancelTimer(token); } catch { frame.unknown = true; throw Error('timer cancel unknown'); }
    if (value !== undefined) { frame.unknown = true; keepOpaque(value); fail(); }
  }
  function closedNow() {
    // The last channel view must also return before the close deadline.
    return frame.closeDeadline !== null && clock() < frame.closeDeadline && channelClosed()
      && clock() < frame.closeDeadline && channelClosed() && clock() < frame.closeDeadline;
  }
  async function closeKnown() {
    frame.closeRequested = true;
    const out = signal(); let terminal = false, finishing = false, arming = false, requested = false, failed = false, timer = null;
    function finish(clean) {
      if (terminal) return;
      requested = true; if (clean !== true) failed = true;
      if (arming || finishing) return;
      finishing = true;
      try {
        if (!failed && !closedNow()) failed = true;
        if (timer !== null) {
          const token = timer; timer = null;
          // A reentrant expiry during cancellation sets failed while this
          // finish is active. It cannot publish a provisional clean verdict.
          cancelOwnedTimer(token);
        }
        if (!failed && !closedNow()) failed = true;
      } catch { failed = true; }
      terminal = true; finishing = false;
      if (failed) frame.unknown = true;
      out.resolve(!failed);
    }
    try { frame.closeReceipt = p.close(); } catch { finish(false); }
    try { observe(frame.closeReceipt, value => finish(value === undefined), () => finish(false)); }
    catch { finish(false); }
    if (!terminal) {
      arming = true;
      try {
        const remaining = frame.closeDeadline === null ? 0n : frame.closeDeadline - clock();
        if (remaining <= 0n) finish(false);
        else { frame.closeTimer = p.armTimer(Number((remaining + 999999n) / 1000000n), F(() => finish(false))); timer = timerToken(frame.closeTimer); }
      } catch { finish(false); }
      finally { arming = false; }
      // An arm callback may have fired before its handle was returned. Now
      // cancel that known handle once before resolving the latched UNKNOWN.
      if (requested) finish(!failed);
    }
    return out.promise;
  }
  async function execute() {
  try {
    if (frame.stopRequested) fail();
    frame.deadline = clock() + BigInt(a.bootstrapMs) * 1000000n;
    if (frame.stopRequested) fail();
    try { frame.timer = p.armTimer(a.bootstrapMs, F(expire)); timerToken(frame.timer); }
    catch { frame.unknown = true; frame.timer = null; throw Error('timer arm unknown'); }
    await stage(g => p.readProfile(g)); const text = frame.value; frame.value = null;
    frame.prepared = decodeProfile(text); guard(); frame.stage = 'INSPECTION';
    await stage(g => { frame.inspectionEntered = true; return p.inspectOriginal(frame.prepared, g); });
    const batch = funding && frame.prepared.fundingInspectionVersion === 3;
    const held = batch || (funding && frame.prepared.fundingInspectionVersion === 2);
    const heldResult = recorded && frame.prepared.recoveryInspectionVersion === 2;
    let result;
    if (batch) result = captureApiCreditQuarantinedHistoryOutput(frame.value);
    else if (held) result = captureApiCreditQuarantinedRequestOutput(frame.value);
    else if (heldResult) result = captureApiCreditQuarantinedResultOutput(frame.value);
    else result = history ? captureOutput(frame.value, frame.prepared.requestKeys) : captureOutput(frame.value);
    frame.value = null;
    if ((held || heldResult) && result.selectionDigest !== frame.prepared.selectionDigest) fail();
    if (batch && (result.heldRequestCount !== frame.prepared.heldRequestCount
        || result.heldHistoryDigest !== frame.prepared.heldHistoryDigest)) fail();
    if (grantQuery && ['fundingResourceUrl', 'paymentHash', 'requestId', 'checkpointDigest', 'queryDigest'].some(k => result[k] !== frame.prepared[k])) fail();
    if (funding && !held && (result.fundingResourceUrl !== frame.prepared.fundingResourceUrl || result.paymentHash !== frame.prepared.paymentHash
      || result.recordPresent && createHash('sha256').update(result.serializedCheckpoint).digest('hex') !== frame.prepared.checkpointDigest)) fail();
    if (signer && (result.paymentId !== frame.prepared.paymentId || result.originalDigest !== frame.prepared.originalDigest || result.fundingResourceUrl !== frame.prepared.fundingResourceUrl)) fail();
    // Profile V3 selects the four-table current store. Historical output keeps
    // the existing closed V2 age grammar and carries no new authority.
    if (signer && (result.signerInspectionVersion !== (frame.prepared.signerInspectionVersion === 3 ? 2 : frame.prepared.signerInspectionVersion)
        || result.signerInspectionVersion === 2 && (result.uncertaintyAge.maximumUnresolvedAgeDays !== frame.prepared.uncertaintyAgeLimits.maximumUnresolvedAgeDays
          || result.uncertaintyAge.policyId !== frame.prepared.spendingPolicyId))) fail();
    if (recorded && (result.grantId !== frame.prepared.requestKey.grantId || result.requestId !== frame.prepared.requestKey.requestId)) fail();
    guard(); frame.stage = 'OUTPUT';
    const line = canonicalJson(result) + '\n';
    if (history && Buffer.byteLength(line) - 1 > RECORDED_HISTORY_LINE_BYTES) fail();
    await stage(g => p.writeResult(line, g)); if (frame.value !== undefined) fail(); frame.value = null;
    frame.outputWritten = true;
  } catch { if (frame.inspectionEntered) frame.unknown = true; }
  finally {
    frame.opening = false;
    // One absolute channel-close window includes retiring the startup timer.
    // It is never renewed by callback latency or a late clean receipt.
    try { frame.closeDeadline = clock() + 1000000000n; } catch { frame.unknown = true; }
    if (frame.timer !== null) {
      frame.timerCancelHandle = frame.timer; frame.timer = null;
      try { cancelOwnedTimer(frame.timerCancelHandle); } catch { frame.unknown = true; }
    }
    if (frame.prepared !== null && !frame.inspectionEntered) frame.prepared.release();
    try { frame.closed = await closeKnown(); if (frame.closed && !closedNow()) { frame.closed = false; frame.unknown = true; } }
    catch { frame.closed = false; frame.unknown = true; }
  }
  const clean = frame.closed && !frame.unknown, success = clean && frame.outputWritten;
  if (!clean) FAILED.add(frame);
  const result = F({ [version]: 1, status: success ? 'CLOSED' : clean ? 'BOOTSTRAP_REFUSED' : 'CLOSE_UNKNOWN',
    exitCode: success ? 0 : clean ? 1 : 4, stage: frame.stage, inspectionEntered: frame.inspectionEntered,
    outputWriteObserved: frame.outputWritten, channelClosedObserved: frame.closed, historicalObservation: true,
    authority: 'NONE', mayDispatchService: false, mayStartPayment: false, maySignPayment: false,
    nativeResourceRelease: 'NOT_ESTABLISHED', serviceDelivery: 'NOT_ESTABLISHED', automaticRetry: false });
  frame.terminal = true; return result;
  }
  function stop() {
    if (frame.terminal) return;
    frame.stopRequested = true; frame.unknown = true; FAILED.add(frame); expire();
  }
  const run = F(function run() {
    if (arguments.length !== 0) fail();
    if (frame.runReceipt !== null) return frame.runReceipt;
    // Reserve the one run BEFORE clock, timer or inspection port reentry.
    const out = signal(); frame.runReceipt = out.promise; let execution;
    try {
      execution = execute();
      observe(execution, value => out.resolve(value), () => {
        frame.terminal = true; frame.unknown = true; FAILED.add(frame); out.reject(Error('inspection unknown'));
      });
    } catch { stop(); if (execution !== undefined) keepOpaque(execution); out.reject(Error('inspection unknown')); }
    return out.promise;
  });
  const requestStop = F(function requestStop() { if (arguments.length !== 0) fail(); stop(); });
  return F({ run, requestStop });
}
