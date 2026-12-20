import { Buffer } from 'node:buffer';
import { decodeApiCreditPayerInspectionProfile } from './api-credit-funding-inspection-profile.js';
import { canonicalJson, sha256Hex } from './canonical.js';
import { heldHistoryDigest, quarantinedHistorySelection } from './api-credit-quarantined-history.js';
import { captureBuyerApiCreditCommandLimits, decodeBuyerApiCreditCommand } from './buyer-original-funding-command.js';
import { matchesBuyerApiCreditInterruptedWrite, matchesBuyerApiCreditServiceCancellation,
  matchesBuyerApiCreditServiceRefusal } from './buyer-original-funding-command-session.js';
import { captureApiCreditServiceCommand, captureApiCreditServiceReplayCommand, decodeApiCreditServiceCommandResult } from './api-credit-service-command.js';
import { decodeApiCreditRecoveryInspectionProfile, decodeApiCreditRecordedResultProfile, decodeApiCreditRecordedHistoryProfile } from './api-credit-recovery-inspection-profile.js';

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
  return prepare(firstProfileText, commandsText, repliesText, 'originals');
}

/** Rebuild a read-only selection from a stopped buyer's issued transcript.
 * Every exact repeat references its earlier original. Never substitute
 * a retained object or a cache result for an absent wire reply. */
export function prepareApiCreditStoppedServiceRecoveryInputs(firstProfileText, issuedText, completedText) {
  if (arguments.length !== 3 || new.target) refuse();
  return prepare(firstProfileText, issuedText, completedText, 'stopped');
}

/** The clean reference exchange has no lost replies or prior cache hits.
 * Check these before reducing the wire transcript to distinct requests. */
export function prepareApiCreditCleanServiceRecoveryInputs(firstProfileText, issuedText, completedText) {
  if (arguments.length !== 3 || new.target) refuse();
  return prepare(firstProfileText, issuedText, completedText, 'clean');
}

/** Include the final refused submit in the transcript, but never query it
 * as a dispatched request. Only the same stopped buyer can establish this. */
export function prepareApiCreditRefusedServiceRecoveryInputs(firstProfileText, issuedText, completedText, retained) {
  if (arguments.length !== 4 || new.target) refuse();
  return prepare(firstProfileText, issuedText, completedText, 'refused', retained);
}

/** A confirmed close during pacing cancelled one decoded original. Only
 * this buyer's last completed reply can identify the undispatched tail. */
export function prepareApiCreditCancelledServiceRecoveryInputs(firstProfileText, issuedText, completedText, retained) {
  if (arguments.length !== 4 || new.target) refuse();
  return prepare(firstProfileText, issuedText, completedText, 'cancelled', retained);
}

/** Select only a final unanswered original. The profile is a question for
 * the stopped payer, never evidence that the grant is actually held. */
export function prepareApiCreditQuarantinedRequestInspection(firstProfileText, issuedText, completedText) {
  if (arguments.length !== 3 || new.target) refuse();
  return prepare(firstProfileText, issuedText, completedText, 'quarantine');
}

/** Use the retained proof of the unanswered request, never the first
 * proof as a substitute. Keep it outside serializable return fields. */
export function prepareApiCreditQuarantinedResultInspection(firstProfileText, issuedText, completedText) {
  if (arguments.length !== 3 || new.target) refuse();
  return prepare(firstProfileText, issuedText, completedText, 'held-result');
}

/** Bind the prefix and a single unanswered original before inspecting either
 * store. Keep the proof and both paths out of the comparison frame. */
export function prepareApiCreditQuarantinedIssuedHistory(firstProfileText, issuedText, completedText) {
  if (arguments.length !== 3 || new.target) refuse();
  return prepare(firstProfileText, issuedText, completedText, 'held-history');
}

/** Require a match against all original requests and local responses for
 * this grant in the stopped payer's single read transaction. */
export function prepareApiCreditQuarantinedBatchHistory(firstProfileText, issuedText, completedText) {
  if (arguments.length !== 3 || new.target) refuse();
  return prepare(firstProfileText, issuedText, completedText, 'held-batch');
}

/** A failed local output write has a complete retained result, but no
 * acknowledgement. Only the exact object from that session can supply it.
 * Replays verify the original receipt without adding a row.
 */
export function prepareApiCreditInterruptedServiceRecoveryInputs(firstProfileText, issuedText, completedText, retained) {
  if (arguments.length !== 4 || new.target || retained === null || typeof retained !== 'object') refuse();
  return prepare(firstProfileText, issuedText, completedText, 'interrupted', retained);
}

function prepare(firstProfileText, commandsText, repliesText, mode, retained) {
  try {
    const first = decodeApiCreditRecoveryInspectionProfile(firstProfileText);
    first.release();
    const { selection, payerOptions, backendOptions, requestKey, authorizationHeader } = JSON.parse(firstProfileText);
    const { selectedGrantId: grantId } = selection;
    const { maxCommands, maxLineBytes, maxInputBytes, maxOutputBytes } = captureBuyerApiCreditCommandLimits();
    const count = Math.min(100, payerOptions.custodyPolicy.maxRequests, backendOptions.limits.maxRequests);
    const interrupted = mode === 'interrupted', stopped = mode === 'stopped', clean = mode === 'clean';
    const cancelled = mode === 'cancelled', undispatched = mode === 'refused' || cancelled;
    const batch = mode === 'held-batch', heldHistory = batch || mode === 'held-history';
    const quarantine = mode === 'quarantine' || mode === 'held-result' || heldHistory;
    // Prepare, commit, funding submission and handoff precede service.
    // Every read consumes a command, but only originals consume custody rows.
    const commands = lines(commandsText, maxInputBytes, mode === 'originals' ? count : maxCommands - 4);
    const replies = lines(repliesText, maxOutputBytes, commands.length);
    if (!commands.length || replies.length < commands.length - 1) refuse();
    if (clean && (commands.length !== 101 || replies.length !== commands.length)) refuse();
    if (undispatched) {
      const matches = cancelled ? matchesBuyerApiCreditServiceCancellation : matchesBuyerApiCreditServiceRefusal;
      if (!replies.length || replies.length !== commands.length - 1
          || !matches(retained, canonicalJson(selection), commandsText, repliesText)) refuse();
    }
    if (interrupted) {
      if (replies.length !== commands.length - 1
          || !matchesBuyerApiCreditInterruptedWrite(retained, canonicalJson(selection), commandsText, repliesText)
          || Buffer.byteLength(repliesText) + Buffer.byteLength(retained.line) > maxOutputBytes) refuse();
      replies.push(retained.line.slice(0, -1));
    }

    const ids = new Set(), originals = new Map(), requests = [], receipts = [];
    let lastCommand;
    for (const [index, line] of commands.entries()) {
      const { operation, id, input } = decodeBuyerApiCreditCommand(line, maxLineBytes);
      if (ids.has(id)) refuse();
      ids.add(id);
      const final = index === commands.length - 1;
      if (clean && operation !== (final ? 'replayService' : 'submitService')) refuse();
      // A held request must end in a new, unanswered submission. A missing
      // reply to a history read cannot select a different original for it.
      const allowRepeat = mode !== 'originals' && !((quarantine || undispatched) && final);
      const reply = index < replies.length ? replies[index] + '\n' : null;
      if (allowRepeat && operation === 'replayService') {
        const prior = originals.get(input.requestId);
        if (!prior || (clean && prior.position !== 1)) refuse();
        const replay = captureApiCreditServiceReplayCommand(prior.captured, id);
        if (replay.line !== line + '\n') refuse();
        if (reply !== null) decodeApiCreditServiceCommandResult(replay, reply);
        lastCommand = { operation, position: prior.position, repeat: true };
        continue;
      }
      if (operation !== 'submitService' || input.grantId !== grantId
          || input.serviceResourceUrl !== payerOptions.custodyPolicy.serviceResourceUrl) refuse();
      const { requestId, originalRequestJson, serviceResourceUrl } = input;
      const prior = originals.get(requestId);
      if (prior && (clean || !allowRepeat)) refuse();
      if (!index && (requestId !== requestKey.requestId || input.authorizationHeader !== authorizationHeader)) refuse();
      const original = captureApiCreditServiceCommand({ id, serviceResourceUrl, originalRequestJson,
        authorizationHeader: input.authorizationHeader, maxLineBytes });
      // Includes the wire-derived grant and request IDs and the empty body.
      if (original.line !== line + '\n') refuse();
      // The last command was read but created no custody row. Check its
      // full original even when every prior slot is occupied.
      if (undispatched && final) continue;
      const result = reply === null ? null : decodeApiCreditServiceCommandResult(original, reply);
      const resultCode = result?.resultCode ?? null;
      // An exact repeated submit enters the session's history reader while
      // retaining submitService as its wire operation.
      if (prior) {
        if (canonicalJson(prior.captured.command.input) !== canonicalJson(input)
            || (result && (!result.replayed || resultCode !== receipts[prior.position - 1].resultCode))) refuse();
        lastCommand = { operation, position: prior.position, repeat: true };
        continue;
      }
      if (requests.length >= count) refuse();
      // A first sighting from an older session cannot count as a callback
      // in the selected FRESH provider's measured close.
      if ((heldHistory || clean) && result?.replayed) refuse();
      requests.push({ requestId, authorizationHeader: input.authorizationHeader });
      receipts.push({ requestId, resultCode, ...(batch && { requestDigest: sha256Hex(originalRequestJson) }) });
      originals.set(requestId, { captured: original, position: requests.length });
      if (final) lastCommand = { operation, position: requests.length, repeat: false, replayed: result?.replayed };
    }

    if (quarantine) {
      if (replies.length !== commands.length - 1) refuse();
      const { requestId, authorizationHeader: proof } = requests.at(-1);
      const { originalRequestJson } = originals.get(requestId).captured.command.input;
      const batchDigest = batch ? heldHistoryDigest(grantId, receipts) : null;
      const output = {};
      let fundingDigest, resultDigest;
      if (mode !== 'quarantine') {
        const text = canonicalJson({ recoveryInspectionVersion: 2, selection, payerOptions, backendOptions,
          requestKey: { grantId, requestId }, originalRequestJson, authorizationHeader: proof });
        const token = decodeApiCreditRecordedResultProfile(text);
        resultDigest = token.selectionDigest;
        token.release();
        Object.defineProperty(output, 'recordedResultText', { value: text });
      }
      if (mode !== 'held-result') {
        const { databasePath, allowedRoot, custodyPolicy } = payerOptions;
        const text = canonicalJson({ fundingInspectionVersion: batch ? 3 : 2, originalPayment: selection.originalPayment,
          ...(batch && { heldRequestCount: receipts.length, heldHistoryDigest: batchDigest }),
          payerOptions: { databasePath, allowedRoot, custodyPolicy }, originalRequestJson });
        const token = decodeApiCreditPayerInspectionProfile(text);
        fundingDigest = token.selectionDigest;
        token.release();
        Object.defineProperty(output, 'fundingInspectionText', { value: text });
      }
      if (heldHistory) {
        const text = quarantinedHistorySelection(selection.originalPayment, fundingDigest, resultDigest, grantId, receipts, batchDigest);
        if (Buffer.byteLength(text) + 1 > 32768) refuse();
        Object.defineProperty(output, 'quarantinedSelectionText', { value: text });
      }
      return Object.freeze(output);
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
      ...(undispatched ? { [cancelled ? 'cancelledCommand' : 'refusedCommand']: { value: Object.freeze({
        operation: 'submitService', serviceCommandNumber: commands.length, dispatchStarted: false, authority: 'NONE',
      }) } } : {}),
      ...(interrupted ? { interruptedWrite: { value: Object.freeze({
        operation: retained.operation, position: lastCommand.position, replayed: lastCommand.repeat || lastCommand.replayed,
        deliveryConfirmed: false, authority: 'NONE',
      }) } } : {}),
      ...(stopped ? { stoppedCommand: { value: Object.freeze({
        operation: lastCommand.operation, position: lastCommand.position, repeat: lastCommand.repeat,
        replyPresent: replies.length === commands.length, deliveryConfirmed: false, authority: 'NONE',
      }) } } : {}),
    }));
  } catch { refuse(); }
}
