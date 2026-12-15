import { Buffer } from 'node:buffer';
import { canonicalJson } from './canonical.js';
import { captureBuyerApiCreditCommandLimits, decodeBuyerApiCreditCommand } from './buyer-original-funding-command.js';
import { captureApiCreditServiceCommand, decodeApiCreditServiceCommandResult } from './api-credit-service-command.js';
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
  try {
    const first = decodeApiCreditRecoveryInspectionProfile(firstProfileText);
    first.release();
    const { selection, payerOptions, backendOptions, requestKey, authorizationHeader } = JSON.parse(firstProfileText);
    const { selectedGrantId: grantId } = selection;
    const { maxLineBytes, maxInputBytes, maxOutputBytes } = captureBuyerApiCreditCommandLimits();
    const count = Math.min(100, payerOptions.custodyPolicy.maxRequests, backendOptions.limits.maxRequests);
    const commands = lines(commandsText, maxInputBytes, count);
    const replies = lines(repliesText, maxOutputBytes, commands.length);
    if (!commands.length || replies.length < commands.length - 1) refuse();

    const ids = new Set(), requests = [], receipts = [];
    for (const [index, line] of commands.entries()) {
      const { operation, id, input } = decodeBuyerApiCreditCommand(line, maxLineBytes);
      if (operation !== 'submitService' || ids.has(id) || input.grantId !== grantId
          || input.serviceResourceUrl !== payerOptions.custodyPolicy.serviceResourceUrl) refuse();
      ids.add(id);
      const { requestId, originalRequestJson, serviceResourceUrl } = input;
      if (!index && (requestId !== requestKey.requestId || input.authorizationHeader !== authorizationHeader)) refuse();
      const original = captureApiCreditServiceCommand({ id, serviceResourceUrl, originalRequestJson,
        authorizationHeader: input.authorizationHeader, maxLineBytes });
      // Includes the wire-derived grant and request IDs and the empty body.
      if (original.line !== line + '\n') refuse();
      const resultCode = index < replies.length
        ? decodeApiCreditServiceCommandResult(original, replies[index] + '\n').resultCode : null;
      requests.push({ requestId, authorizationHeader: input.authorizationHeader });
      receipts.push({ requestId, resultCode });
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
    }));
  } catch { refuse(); }
}
