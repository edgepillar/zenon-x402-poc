// SOURCE ONLY. Native process/reopen/release acceptance remains OPEN.
import process, { hrtime } from 'node:process';
import { Buffer } from 'node:buffer';
import { setTimeout, clearTimeout } from 'node:timers';
import { createBuyerOwnedPipeStreams } from '../buyer-owned-pipe-streams.js';
import { createBuyerCommandLineChannel } from '../buyer-command-line-channel.js';
import {
  RECORDED_HISTORY_CHANNEL_LIMITS, readApiCreditInspectionEnvelope,
  createApiCreditRecoveryInspectionCoordinator,
  createApiCreditSignerInspectionCoordinator,
  createApiCreditRecordedResultInspectionCoordinator,
  createApiCreditRecordedHistoryInspectionCoordinator,
  createApiCreditFundingInspectionCoordinator,
  createApiCreditOriginalGrantQueryCoordinator,
} from '../api-credit-recovery-inspection-coordinator.js';

const F = Object.freeze, CLOCK = hrtime.bigint, SIGNAL_ON = process.on, SIGNAL_OFF = process.off, FAILED = new Set();
let entered = false;
function fail() { throw new TypeError('API_CREDIT_NATIVE_RECOVERY_INSPECTION_UNKNOWN'); }
/** Same operator entry, no wallet/key pipe or funding/service dispatch input.
 * One framed canonical envelope AND EOF precede every native store import. */
export async function runNativeApiCreditRecoveryInspection(args) {
  if (arguments.length !== 1) fail(); return runInspection(args, 'INSPECT', 'inspectionFd', createApiCreditRecoveryInspectionCoordinator);
}
export async function runNativeApiCreditSignerInspection(args) {
  if (arguments.length !== 1) fail(); return runInspection(args, 'SIGNER_INSPECT', 'signerInspectionFd', createApiCreditSignerInspectionCoordinator);
}
export async function runNativeApiCreditRecordedResultInspection(args) {
  if (arguments.length !== 1) fail(); return runInspection(args, 'RECORDED_RESULT', 'recordedResultFd', createApiCreditRecordedResultInspectionCoordinator);
}
export async function runNativeApiCreditRecordedHistoryInspection(args) {
  if (arguments.length !== 1) fail(); return runInspection(args, 'RECORDED_HISTORY', 'recordedHistoryFd', createApiCreditRecordedHistoryInspectionCoordinator);
}
export async function runNativeApiCreditFundingInspection(args) {
  if (arguments.length !== 1) fail(); return runInspection(args, 'FUNDING_INSPECT', 'fundingInspectionFd', createApiCreditFundingInspectionCoordinator);
}
export async function runNativeApiCreditOriginalGrantQuery(args) {
  if (arguments.length !== 1) fail(); return runInspection(args, 'ORIGINAL_GRANT_QUERY', 'originalGrantQueryFd', createApiCreditOriginalGrantQueryCoordinator);
}
async function runInspection(args, mode, fd, createCoordinator) {
  if (entered || FAILED.size !== 0 || args.mode !== mode) fail();
  entered = true;
  const grantQuery = mode === 'ORIGINAL_GRANT_QUERY', funding = mode === 'FUNDING_INSPECT';
  const signer = mode === 'SIGNER_INSPECT', recorded = mode === 'RECORDED_RESULT', history = mode === 'RECORDED_HISTORY';
  const limits = history ? RECORDED_HISTORY_CHANNEL_LIMITS : signer
    ? { maxCommands: 2, maxLineBytes: 16384, maxInputBytes: 16385, maxOutputBytes: 131072, closeWaitMs: 1000 }
    : { maxCommands: 2, maxLineBytes: 65536, maxInputBytes: 65537, maxOutputBytes: 65536, closeWaitMs: 1000 };
  const resultLimit = grantQuery ? 8192 : recorded ? 4096 : mode === 'INSPECT' ? 2048 : limits.maxOutputBytes;
  const frame = { streams: null, channel: null, inspectionEntered: false,
    coordinator: null, stopRequested: false, signalUnknown: false, signals: [] };
  const onSignal = F(() => {
    frame.stopRequested = true;
    try { if (frame.coordinator !== null) frame.coordinator.requestStop(); }
    catch { frame.signalUnknown = true; FAILED.add(frame); }
  });
  let result;
  try {
    // Subscribe before descriptor adoption; retain each matching removal.
    for (const name of ['SIGINT', 'SIGTERM']) {
      frame.signals.push(name); Reflect.apply(SIGNAL_ON, process, [name, onSignal]);
    }
    if (frame.stopRequested) fail();
    frame.streams = createBuyerOwnedPipeStreams({ inputFd: args[fd], outputFd: args.outputFd });
    frame.channel = createBuyerCommandLineChannel({ ...frame.streams, limits });
    const ports = F({
      readProfile: F(guard => readApiCreditInspectionEnvelope(frame.channel, guard)),
      inspectOriginal: F(async (profile, guard) => {
        try {
          if (grantQuery) {
            guard(); const { inspectNativeApiCreditOriginalGrant } = await import('./native-api-credit-original-grant-query.js');
            guard(); frame.inspectionEntered = true; return await inspectNativeApiCreditOriginalGrant(profile, guard);
          }
          if (funding) {
            guard(); const { inspectNativeApiCreditFundingOriginal } = await import('./native-api-credit-funding-inspection.js');
            guard(); frame.inspectionEntered = true; return await inspectNativeApiCreditFundingOriginal(profile, guard);
          }
          if (signer) {
            guard(); const { inspectNativeApiCreditSignerOriginal } = await import('./native-api-credit-signer-inspection.js');
            guard(); frame.inspectionEntered = true; return await inspectNativeApiCreditSignerOriginal(profile, guard);
          }
          if (history) {
            guard(); const { inspectServiceCreditRecordedHistory } = await import('../service-credit-recovery-inspect-cli.js');
            guard(); frame.inspectionEntered = true; return await inspectServiceCreditRecordedHistory(profile, guard);
          }
          if (recorded) {
            guard(); const { inspectServiceCreditCapturedRecordedResult } = await import('../service-credit-recovery-inspect-cli.js');
            guard(); frame.inspectionEntered = true; return await inspectServiceCreditCapturedRecordedResult(profile, guard);
          }
          guard(); const { inspectServiceCreditCapturedOriginal } = await import('../service-credit-recovery-inspect-cli.js');
          guard(); frame.inspectionEntered = true; return await inspectServiceCreditCapturedOriginal(profile, guard);
        } finally { if (!frame.inspectionEntered) profile.release(); }
      }),
      writeResult: F((line, guard) => { guard(); if (typeof line !== 'string' || Buffer.byteLength(line) > resultLimit) fail(); return frame.channel.writeResult(line); }),
      close: F(() => frame.channel.close()), inspect: F(() => frame.channel.inspect()),
      clock: F(() => Reflect.apply(CLOCK, hrtime, [])), armTimer: F((budget, callback) => setTimeout(callback, budget)),
      cancelTimer: F(token => { clearTimeout(token); })
    });
    frame.coordinator = createCoordinator({ arguments: args, ports });
    if (frame.stopRequested) frame.coordinator.requestStop();
    result = await frame.coordinator.run();
  } catch { FAILED.add(frame); fail(); }
  finally {
    for (const name of frame.signals) {
      try { Reflect.apply(SIGNAL_OFF, process, [name, onSignal]); }
      catch { frame.signalUnknown = true; FAILED.add(frame); }
    }
  }
  if (frame.signalUnknown) { FAILED.add(frame); fail(); }
  return result;
  // A constructor that returned no channel retains its own quarantine. Never
  // compete with an entered constructor by raw-closing/reusing its descriptors.
}
