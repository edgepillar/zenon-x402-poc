import { Buffer } from 'node:buffer';
import { canonicalJson } from './canonical.js';
import { captureBuyerApiCreditCommandLimits, decodeBuyerApiCreditCommand } from './buyer-original-funding-command.js';
import { matchesBuyerApiCreditInterruptedWrite } from './buyer-original-funding-command-session.js';
import { captureApiCreditServiceCommand, captureApiCreditServiceReplayCommand, decodeApiCreditServiceCommandResult } from './api-credit-service-command.js';
import { decodeApiCreditRecoveryInspectionProfile, decodeApiCreditRecordedHistoryProfile } from './api-credit-recovery-inspection-profile.js';

function refuse() { throw new TypeError('API_CREDIT_SERVICE_RECOVERY_INPUTS_UNAVAILABLE'); }

// Accept a complete prefix of correlated replies. A torn final frame is
// evidence of an ambiguous output, not permission to discard its suffix.
function lines(text, maximum, count) {
  if (typeof text !== 'string' || text.length > maximum || Buffer.byteLength(text) > maximum) refuse();
  if (!text.length) return [];
  if (!text.endsWith('\n')) refuse();
  const rows = text.slice(0, -1).split('\n', count + 1);
  if (rows.length > count) refuse();
  return rows;
}

/** Select a stopped history read and the independent receipt comparison
 * from an existing V1 first-request profile and the original service frames.
 * Supply only issued submitService commands, never a queued replay or close.
 * No store access, proof authentication, dispatch or new payment authority.
 */
export function prepareApiCreditServiceRecoveryInputs(firstProfileText, commandsText, repliesText) {
  if (arguments.length !== 3 || new.target) refuse();
  return prepare(firstProfileText, commandsText, repliesText, null);
}

/** A failed local output write has a complete retained result, but no
 * acknowledgement. Only the exact object from that session can supply it.
 * A final replay verifies the original receipt without adding a row.
 */
export function prepareApiCreditInterruptedServiceRecoveryInputs(firstProfileText, issuedText, completedText, retained) {
  if (arguments.length !== 4 || new.target || retained === null || typeof retained !== 'object') refuse();
  return prepare(firstProfileText, issuedText, completedText, retained);
}

function prepare(firstProfileText, commandsText, repliesText, retained) {
  try {
    const first = decodeApiCreditRecoveryInspectionProfile(firstProfileText);
    first.release();
    const { selection, payerOptions, backendOptions, requestKey, authorizationHeader } = JSON.parse(firstProfileText);
    const { selectedGrantId: grantId } = selection;
    const { maxLineBytes, maxInputBytes, maxOutputBytes } = captureBuyerApiCreditCommandLimits();
    const count = Math.min(100, payerOptions.custodyPolicy.maxRequests, backendOptions.limits.maxRequests);
    const interrupted = retained !== null;
    const commands = lines(commandsText, maxInputBytes, count + (interrupted ? 1 : 0));
    const replies = lines(repliesText, maxOutputBytes, commands.length);
    if (!commands.length || replies.length < commands.length - 1) refuse();
    if (interrupted) {
      if (replies.length !== commands.length - 1
          || !matchesBuyerApiCreditInterruptedWrite(retained, canonicalJson(selection), commandsText, repliesText)
          || Buffer.byteLength(repliesText) + Buffer.byteLength(retained.line) > maxOutputBytes) refuse();
      replies.push(retained.line.slice(0, -1));
    }

    const ids = new Set(), originals = new Map(), requests = [], receipts = [];
    let interruptedPosition, replayed;
    for (const [index, line] of commands.entries()) {
      const { operation, id, input } = decodeBuyerApiCreditCommand(line, maxLineBytes);
      if (ids.has(id)) refuse();
      ids.add(id);
      const lastWrite = interrupted && index === commands.length - 1;
      if (lastWrite && operation === 'replayService') {
        const prior = originals.get(input.requestId);
        if (!prior) refuse();
        const replay = captureApiCreditServiceReplayCommand(prior.captured, id);
        if (replay.line !== line + '\n') refuse();
        decodeApiCreditServiceCommandResult(replay, retained.line);
        interruptedPosition = prior.position;
        replayed = true;
        continue;
      }
      if (operation !== 'submitService' || input.grantId !== grantId
          || input.serviceResourceUrl !== payerOptions.custodyPolicy.serviceResourceUrl) refuse();
      const { requestId, originalRequestJson, serviceResourceUrl } = input;
      const prior = originals.get(requestId);
      if (prior && !lastWrite) refuse();
      if (!index && (requestId !== requestKey.requestId || input.authorizationHeader !== authorizationHeader)) refuse();
      const original = captureApiCreditServiceCommand({ id, serviceResourceUrl, originalRequestJson,
        authorizationHeader: input.authorizationHeader, maxLineBytes });
      // Includes the wire-derived grant and request IDs and the empty body.
      if (original.line !== line + '\n') refuse();
      const result = index < replies.length
        ? decodeApiCreditServiceCommandResult(original, replies[index] + '\n') : null;
      const resultCode = result?.resultCode ?? null;
      if (lastWrite) replayed = result.replayed;
      // An exact repeated submit enters the session's history reader while
      // retaining submitService as its wire operation.
      if (prior) {
        if (!replayed || canonicalJson(prior.captured.command.input) !== canonicalJson(input)
            || resultCode !== receipts[prior.position - 1].resultCode) refuse();
        interruptedPosition = prior.position;
        continue;
      }
      if (requests.length >= count) refuse();
      requests.push({ requestId, authorizationHeader: input.authorizationHeader });
      receipts.push({ requestId, resultCode });
      originals.set(requestId, { captured: original, position: requests.length });
      if (lastWrite) interruptedPosition = requests.length;
    }

    const recordedHistoryText = canonicalJson({ recordedHistoryVersion: 1, selection, payerOptions, backendOptions, requests });
    // Use the actual consumer's duplicate, per-item and aggregate bounds.
    decodeApiCreditRecordedHistoryProfile(recordedHistoryText).release();
    const serviceSelectionText = canonicalJson({ serviceHistoryVersion: 1, grantId, requests: receipts });
    // The comparison frame limit includes its final LF.
    if (Buffer.byteLength(serviceSelectionText) + 1 > 32768) refuse();
    return Object.freeze(Object.defineProperties({}, {
      recordedHistoryText: { value: recordedHistoryText },
      serviceSelectionText: { value: serviceSelectionText },
      ...(interrupted ? { interruptedWrite: { value: Object.freeze({
        operation: retained.operation, position: interruptedPosition, replayed, deliveryConfirmed: false, authority: 'NONE',
      }) } } : {}),
    }));
  } catch { refuse(); }
}
