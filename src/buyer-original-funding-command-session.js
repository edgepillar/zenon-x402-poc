import { Buffer } from 'node:buffer';
import { performance } from 'node:perf_hooks';
import { clearTimeout, setTimeout } from 'node:timers';
import { types as utilTypes } from 'node:util';
import { MAX_REQUEST_STARTS_PER_WINDOW, REQUEST_START_WINDOW_MS } from './service-credit-http.js';
import { canonicalJson, sha256Hex } from './canonical.js';
import { createServiceCreditBoundedCloseCompletion } from './service-credit-bounded-close-completion.js';
import { isApiCreditHandoffPaymentHashRefusal, isApiCreditServiceWindowRefusal } from './api-credit-funding-grant-recovery-application.js';
import {
  buyerApiCreditOperatorReserve, encodeBuyerApiCreditCommand,
  captureBuyerOriginalFundingCommandLimits, captureBuyerApiCreditCommandLimits, decodeBuyerOriginalFundingCommand, decodeBuyerApiCreditCommand,
  encodeBuyerOriginalFundingCommandResult, encodeBuyerApiCreditCommandResult,
  encodeBuyerApiCreditHandoffPaymentHashRefusal,
  decodeBuyerOriginalRecoveryCommand, encodeBuyerOriginalRecoveryCommandResult,
  decodeBuyerOriginalBackendRecoveryCommand, encodeBuyerOriginalBackendRecoveryCommandResult,
} from './buyer-original-funding-command.js';

const F = Object.freeze, APPLY = Reflect.apply, DESC = Object.getOwnPropertyDescriptor;
const OWN = Object.hasOwn, PROTO = Object.getPrototypeOf, PROXY = utilTypes.isProxy;
const NativeURL = URL;
const now = performance.now.bind(performance);

// A failed result write can leave the buyer with a validated receipt that
// never reached the caller. Bind its existing private object to the exact
// handoff and ordered service exchange. Never retain a second proof or body.
const INTERRUPTED_WRITES = new WeakMap();
const interruptedDigest = INTERRUPTED_WRITES.get.bind(INTERRUPTED_WRITES);
const retainInterruptedDigest = INTERRUPTED_WRITES.set.bind(INTERRUPTED_WRITES);
// A refused submission has no result line. Its key is the last completed
// reply. An intervening inspect can replace that object without changing
// the digest of completed service commands and replies.
const REFUSED_SUBMISSIONS = new WeakMap();
const refusedDigest = REFUSED_SUBMISSIONS.get.bind(REFUSED_SUBMISSIONS);
const retainRefusedDigest = REFUSED_SUBMISSIONS.set.bind(REFUSED_SUBMISSIONS);
function extendServiceHistory(digest, command, reply) {
  return sha256Hex([digest, command, reply]);
}

/** Same-process correlation only. A matching prefix cannot establish
 * delivery, release a held owner or authorize a new operation. */
export function matchesBuyerApiCreditInterruptedWrite(retained, selectionText, issuedText, completedText) {
  if (new.target) fail('input_rejected');
  if (arguments.length !== 4) return false;
  const digest = interruptedDigest(retained);
  return !!digest && matchesServiceHistory(digest, selectionText, issuedText, completedText, retained.line);
}

export function matchesBuyerApiCreditServiceRefusal(retained, selectionText, issuedText, completedText) {
  if (new.target) fail('input_rejected');
  if (arguments.length !== 4) return false;
  return matchesServiceHistory(refusedDigest(retained), selectionText, issuedText, completedText, null);
}

function matchesServiceHistory(digest, selectionText, issuedText, completedText, finalReply) {
  if (!digest || typeof selectionText !== 'string' || selectionText.length > 65536
      || typeof issuedText !== 'string' || issuedText.length > 2097152
      || typeof completedText !== 'string' || completedText.length > 2097152) return false;
  // The session admits at most 128 commands, including funding.
  const issued = issuedText.split('\n', 130), completed = completedText.split('\n', 130);
  if (issued.pop() !== '' || completed.pop() !== '' || issued.length > 128
      || issued.length !== completed.length + 1) return false;
  let actual = sha256Hex(selectionText);
  for (let i = 0; i < issued.length; i++) {
    const reply = i < completed.length ? completed[i] + '\n' : finalReply;
    actual = extendServiceHistory(actual, issued[i], reply);
  }
  return actual === digest;
}
const NativePromise = Promise, PROMISE = NativePromise.prototype, THEN = PROMISE.then;
const METHODS = F({ prepare: 'prepareOriginalFunding', commit: 'commitOriginalFunding',
  submitFunding: 'submitOriginalFunding', handoff: 'handoffToService', submitService: 'submitOriginal' });
const RECOVERY_METHODS = F({ restoreOriginal: 'restoreOriginalPayment',
  readRecoveryState: 'readOriginalRecoveryState', submitService: 'submitOriginal' });
const BACKEND_METHODS = F({ ...RECOVERY_METHODS, reconcileOriginal: 'readOriginalBackendRecoveryState' });

/**
 * Own one actual client and one command channel. Every critical step requires a
 * fresh explicit command; displayed candidate pins are never fed back as trust.
 * The native opener supplies the real SDK105 client. Component tests declare
 * its native children and execute the actual existing wallet/lifecycle owners.
 */
export function createBuyerOriginalFundingCommandSession(configuration) {
  if (arguments.length !== 1) fail('configuration_rejected');
  return createSession(configuration, false);
}

/** Separate opt-in command budget; the original operation/pin/result codecs
 * and single-owner lifecycle are shared without widening recovery authority. */
export function createBuyerApiCreditFundingCommandSession(configuration) {
  if (arguments.length !== 1) fail('configuration_rejected');
  return createSession(configuration, false, true);
}

/** Explicit recovery selection over the real retained-original owner; no
 * fake SDK105 facade or funding/preparation capability is manufactured. */
export function createBuyerOriginalRecoveryCommandSession(configuration) {
  if (arguments.length !== 1) fail('configuration_rejected');
  return createSession(configuration, true);
}

export function createBuyerOriginalBackendRecoveryCommandSession(configuration) {
  if (arguments.length !== 1) fail('configuration_rejected');
  return createSession(configuration, 'backend');
}

// A successful purchased commit returns a fixed-width hash. Its next
// command needs the same independent pins and at least a one-byte ID.
function commitFloor(command) {
  const committed = F({ phase: 'LOCAL_STORE_READBACK_MATCHED', transactionHash: '0'.repeat(64) });
  const submit = { version: 1, id: 'a', operation: 'submitFunding', input: { expectedPins: command.input.expectedPins } };
  return {
    commitReply: Buffer.byteLength(encodeBuyerApiCreditCommandResult(command, committed)),
    submitInput: Buffer.byteLength(encodeBuyerApiCreditCommand(submit)),
  };
}

// Only called on a decoded, bounded operator command. No transaction,
// signature, proof or accepted pin is constructed here. The checkpoint
// and ready query use empty fields wherever a lower bound suffices.
function preparationFloor(command, readyQueryBytes) {
  const challenge = data(command.input, 'challenge'), original = data(command.input, 'originalRequest');
  const paymentRequiredHeader = data(challenge, 'paymentRequiredHeader'), resourceUrl = data(challenge, 'resourceUrl');
  const resource = data(data(challenge, 'paymentRequired'), 'resource');
  const accepted = data(data(data(command.input, 'plannerContext'), 'readInput'), 'accepted');
  if (typeof resourceUrl !== 'string' || Buffer.byteLength(resourceUrl) > 4096
      || typeof paymentRequiredHeader !== 'string' || paymentRequiredHeader.length > 5464) fail('input_rejected');
  // The exact x402 resource and accepted requirement recur inside the
  // base64 payload. Count the four 64-character hashes (block, previous,
  // from-block and acknowledged Momentum) and the 88-character signature.
  // Omit all other transaction fields and the intent digest.
  const envelope = canonicalJson({ x402Version: 2, resource, accepted, payload: {} });
  const payloadBytes = 4 * Math.ceil((Buffer.byteLength(envelope) + 4 * 64 + 88) / 3);
  const transactionHash = '0'.repeat(64);
  const binding = { requestId: data(original, 'requestId'), contextId: data(original, 'contextId'),
    origin: new NativeURL(resourceUrl).origin, paymentHash: transactionHash };
  const digests = { requestBody: transactionHash, context: transactionHash,
    paymentRequirements: transactionHash, paymentPayload: transactionHash };
  const expectedPins = F({ binding, digests });
  const originalBytes = { requestBody: data(original, 'requestBodyBase64'), context: data(original, 'contextBase64'),
    paymentRequirements: paymentRequiredHeader, paymentPayload: '' };
  const serializedCheckpoint = canonicalJson({ version: 1, authorization: 'NONE', binding, digests, originalBytes });
  const originalPayment = { resourceUrl, serializedCheckpoint, expectedPins };
  const originalGrantQueryProfile = canonicalJson({ originalPayment });
  const commit = { version: 1, id: 'a', operation: 'commit', input: { expectedPins, originalGrantQueryProfile } };
  const packet = F({ transactionHash, serializedCheckpoint, expectedPins, pair: F({ challenge }) });
  const prepared = F({ phase: 'AWAITING_INDEPENDENT_PINS', packet });
  // Base64 adds no JSON escapes, even in the doubly nested commit input.
  return {
    prepareReply: Buffer.byteLength(encodeBuyerApiCreditCommandResult(command, prepared)) + payloadBytes,
    commitInput: Buffer.byteLength(encodeBuyerApiCreditCommand(commit)) + payloadBytes + readyQueryBytes,
    ...commitFloor(commit),
    checkpoint: Buffer.byteLength(canonicalJson(serializedCheckpoint)) - 2 + payloadBytes,
    pins: Buffer.byteLength(canonicalJson(expectedPins)) - 2,
  };
}

function createSession(configuration, recovery, apiCredit = false) {
  const withBackend = recovery === 'backend';
  const c = fields(configuration, ['client', 'channel', 'limits']);
  const limits = (apiCredit ? captureBuyerApiCreditCommandLimits : captureBuyerOriginalFundingCommandLimits)(c.limits);
  const client = c.client, channel = c.channel;
  const operations = {};
  const methods = withBackend ? BACKEND_METHODS : recovery ? RECOVERY_METHODS : METHODS;
  const DECODE = withBackend ? decodeBuyerOriginalBackendRecoveryCommand : recovery ? decodeBuyerOriginalRecoveryCommand : apiCredit ? decodeBuyerApiCreditCommand : decodeBuyerOriginalFundingCommand;
  const ENCODE = withBackend ? encodeBuyerOriginalBackendRecoveryCommandResult : recovery ? encodeBuyerOriginalRecoveryCommandResult
    : apiCredit ? encodeBuyerApiCreditCommandResult : encodeBuyerOriginalFundingCommandResult;
  for (const operation of Object.keys(methods)) operations[operation] = method(client, methods[operation]);
  const CLIENT_VIEW = method(client, 'inspect'), CLIENT_CLOSE = method(client, 'close');
  const REPLAY = apiCredit && OWN(client, 'replayOriginal') ? method(client, 'replayOriginal') : null;
  const READ = method(channel, 'readCommand'), WRITE = method(channel, 'writeResult');
  const CHANNEL_VIEW = method(channel, 'inspect'), CHANNEL_CLOSE = method(channel, 'close');
  const completion = createServiceCreditBoundedCloseCompletion(limits.closeWaitMs);
  const ids = new Set();
  const reserve = apiCredit && buyerApiCreditOperatorReserve(limits);
  // A fixed operator may receive another command ID for the same service
  // request. Keep only digests for this run, bounded by maxCommands.
  const recorded = reserve ? new Map() : null;
  let serviceHistory = null, serviceGrantDigest = null, refusedHistory = null;
  const serviceCompletions = [];
  let lastTime = 0, cancelWait = null;
  let inputBytes = 0, outputBytes = 0, checkpointBytes = null, shortIdsLeft = 62;
  let handoffOutputFloor = null;
  let running = null, closing = null, executionDone = true, activeKind = null, held = false;
  let lifecycle = 'OPEN', clientLeg = 'NOT_REQUESTED', channelLeg = 'NOT_REQUESTED';
  let clientStop = null, channelStop = null, historicalClose = 'NOT_REQUESTED', closeTerminal = false;
  let commands = 0, admittedOperations = 0, outputUnknown = false, fundingUnknown = false, recoveryUnknown = false, retained = null;
  let unresolvedOperation = null, serviceUncertainty = null;
  // Input includes the current command. Output includes its projected
  // reply. Future IDs start at one byte, and close has no reply.
  function fits(remaining, longest, input, output) {
    return commands + 1 + remaining <= limits.maxCommands && longest - 1 <= limits.maxLineBytes
      && inputBytes + input + Math.max(0, remaining - shortIdsLeft) <= limits.maxInputBytes
      && outputBytes + output + Math.max(0, remaining - 1 - shortIdsLeft) <= limits.maxOutputBytes;
  }
  function hasPreparationCapacity(command) {
    // Commit and submit must still precede handoff. The prepare ID is
    // already charged to its actual input and projected reply.
    const remaining = reserve.remainingCommands + 2;
    const b = preparationFloor(command, reserve.readyQueryBytes);
    const handoff = reserve.handoffBytes + b.checkpoint + b.pins;
    const longest = Math.max(b.prepareReply, b.commitInput, b.commitReply, b.submitInput, handoff);
    const input = b.commitInput + b.submitInput + handoff + reserve.serviceInputBytes;
    const output = b.prepareReply + b.commitReply + reserve.outputBytes;
    return fits(remaining, longest, input, output);
  }
  function hasFundingCapacity(command) {
    if (checkpointBytes === null) return false;
    // Commit, submit and handoff require the same pins. Measuring their
    // encoded width does not establish their identity or authorize reuse.
    // The handoff template includes an empty object and an empty string.
    const handoff = reserve.handoffBytes + checkpointBytes + Buffer.byteLength(canonicalJson(command.input.expectedPins)) - 2;
    const input = handoff + reserve.serviceInputBytes;
    if (command.operation === 'commit') {
      // Preparation only knew a lower bound for the payment payload.
      // The full query is already in inputBytes. Charge only the next
      // submit input, the current reply and the remaining exchange.
      const { commitReply, submitInput } = commitFloor(command);
      return fits(reserve.remainingCommands + 1, Math.max(commitReply, submitInput, handoff),
        submitInput + input, commitReply + reserve.outputBytes);
    }
    return fits(reserve.remainingCommands, handoff, input, reserve.outputBytes + command.id.length - 1);
  }
  function hasHandoffCapacity(command) {
    // The current handoff input is already counted. Only the 100
    // submissions, exact replay and close still need command slots.
    const reply = encodeBuyerApiCreditCommandResult(command, F({ phase: 'SERVICE_CLIENT_OPEN_ORIGINAL_RESTORED' }));
    return fits(reserve.remainingCommands - 1, Buffer.byteLength(reply), reserve.serviceInputBytes,
      handoffOutputFloor + command.id.length - 1);
  }
  function hasServiceReplyCapacity(command, replay) {
    const { grantId, requestId } = command.input;
    if (typeof grantId !== 'string' || typeof requestId !== 'string') return false;
    // Valid IDs need no JSON escapes. The frame includes its final LF.
    // Issued receipt codes have a fixed width. Other codes can be longer.
    const base = replay ? reserve.replayReplyBaseBytes : reserve.submitReplyBaseBytes;
    const frame = base + command.id.length + Buffer.byteLength(grantId) + Buffer.byteLength(requestId);
    return frame - 1 <= limits.maxLineBytes && outputBytes + frame <= limits.maxOutputBytes;
  }
  // Each confirmed response follows its provider start. Spacing a new
  // submission from the oldest of the last 64 completions also covers
  // windows that straddle a caller's own pause or a slow response.
  function serviceTime() {
    // A clock failure must not discard a receipt already obtained.
    let value;
    try { value = now(); } catch { value = NaN; }
    lastTime = Number.isFinite(value) && value >= lastTime ? value : NaN;
    return lastTime;
  }
  async function waitForServiceWindow() {
    const elapsed = serviceTime() - serviceCompletions[0];
    if (!Number.isFinite(elapsed)) return false;
    if (elapsed >= REQUEST_START_WINDOW_MS) return true;
    const delay = REQUEST_START_WINDOW_MS + 1 - Math.floor(elapsed);
    try {
      const alarm = pending();
      const timer = setTimeout(alarm.resolve, delay);
      cancelWait = () => { clearTimeout(timer); alarm.resolve(); };
      if (closing !== null || held) cancelWait();
      await alarm.promise;
      return closing === null && !held && serviceTime() - serviceCompletions[0] >= REQUEST_START_WINDOW_MS;
    } catch {
      return false;
    } finally {
      cancelWait = null;
    }
  }
  function selectService(command) {
    if (!recorded || (command.operation !== 'submitService' && command.operation !== 'replayService')) return null;
    const { grantId, requestId } = command.input;
    const key = sha256Hex([grantId, requestId]);
    // The stopped reader requires the entire original input, including
    // the header. Only the command ID and operation may change on repeat.
    return { key, original: sha256Hex(command.input), prior: recorded.get(key) };
  }
  function confirmService({ key, original, prior }, result) {
    // Encoding checked the wire result and both IDs. A legacy void
    // callback cannot establish a recorded result for a fixed operator.
    const response = sha256Hex(data(result, 'responseJson'));
    if (prior) {
      if (data(result, 'replayed') !== true || prior.response !== response) fail('replay_unknown');
    } else {
      recorded.set(key, { original, response });
    }
  }
  // A decoded original can stop before command admission. Bind that
  // exact line to the completed prefix without entering the client.
  // Only terminal() can publish the association after both owners close.
  function stopBeforeServiceDispatch(command, line) {
    if (serviceHistory !== null && closing === null && !held
        && typeof command.input.grantId === 'string'
        && sha256Hex(command.input.grantId) === serviceGrantDigest) {
      refusedHistory = extendServiceHistory(serviceHistory, line, null);
    }
    hold();
  }
  function hold() {
    held = true; lifecycle = 'HELD';
    // An interrupted client call may already have recorded an outcome. Keep
    // the host's uncertainty even if the client eventually returns a result.
    if (unresolvedOperation === 'submitFunding') fundingUnknown = true;
    // Keep the first interruption. A late validated result may replace the
    // retained line but cannot turn a missing client reply into a lost write.
    if (serviceUncertainty === null) {
      if (unresolvedOperation === 'submitService') serviceUncertainty = 'SUBMISSION';
      else if (unresolvedOperation === 'replayService') serviceUncertainty = 'HISTORY_READ';
      else if (activeKind === 'WRITE' && (retained?.operation === 'submitService'
          || retained?.operation === 'replayService')) serviceUncertainty = 'RESULT_WRITE';
    }
    if (unresolvedOperation === 'readRecoveryState' || unresolvedOperation === 'reconcileOriginal') recoveryUnknown = true;
  }
  function clientView() {
    const v = APPLY(CLIENT_VIEW, client, []);
    if (data(v, withBackend ? 'buyerOriginalBackendRecoveryClientVersion'
      : recovery ? 'buyerOriginalRecoveryClientVersion' : 'sdk105FundingServiceLifecycleVersion') !== 1) fail('client_view_unknown');
    return F({ phase: data(v, 'phase'), lifecycle: data(v, 'lifecycle'), held: data(v, 'held'),
      publicOperationActive: data(v, 'publicOperationActive') });
  }
  function channelView() {
    const v = APPLY(CHANNEL_VIEW, channel, []);
    if (data(v, 'buyerCommandLineChannelVersion') !== 1) fail('channel_view_unknown');
    return F({ lifecycle: data(v, 'lifecycle'), held: data(v, 'held'),
      reading: data(v, 'reading'), writing: data(v, 'writing') });
  }
  function currentClean() {
    try {
      const a = clientView(), b = channelView();
      return a.lifecycle === 'CLOSED' && a.held === false && a.publicOperationActive === false
        && b.lifecycle === 'CLOSED' && b.held === false && b.reading === false && b.writing === false;
    } catch { return false; }
  }
  function checkCompletion() {
    if (closing === null || closeTerminal || !executionDone || clientLeg !== 'CLOSED' || channelLeg !== 'CLOSED') return;
    if (!currentClean()) { hold(); return; }
    completion.complete();
  }
  function terminal(clean) {
    if (closeTerminal) return;
    closeTerminal = true;
    const ownersClosed = clean && executionDone && clientLeg === 'CLOSED' && channelLeg === 'CLOSED' && currentClean();
    if (ownersClosed && !held) {
      lifecycle = 'CLOSED'; historicalClose = 'FULFILLED_UNDEFINED'; closing.resolve(undefined);
    } else {
      hold(); historicalClose = 'REJECTED';
      if (executionDone && serviceUncertainty === 'RESULT_WRITE' && serviceHistory !== null
          && retained?.writeCallbackCompleted === false) {
        retainInterruptedDigest(retained, serviceHistory);
      }
      if (ownersClosed && refusedHistory !== null && serviceUncertainty === null
          && !outputUnknown && !fundingUnknown && retained?.writeCallbackCompleted === true
          && (retained.operation === 'submitService' || retained.operation === 'replayService'
            || (retained.operation === 'inspect' && recorded?.size > 0))) {
        retainRefusedDigest(retained, refusedHistory);
      }
      closing.reject(error('close_unknown'));
      // A stuck private operation remains retained; the public run does not
      // wait forever or acquire a false stop/delivery receipt.
      if (running !== null) running.reject(error('run_unknown'));
    }
  }
  function stop(owner, fn, leg) {
    let returned;
    try {
      returned = APPLY(fn, owner, []);
      observe(returned, result => {
        const clean = result === undefined;
        if (leg === 'client') clientLeg = clean ? 'CLOSED' : 'UNKNOWN';
        else channelLeg = clean ? 'CLOSED' : 'UNKNOWN';
        if (!clean) hold();
        checkCompletion();
      }, () => {
        if (leg === 'client') clientLeg = 'UNKNOWN'; else channelLeg = 'UNKNOWN';
        hold(); checkCompletion();
      });
    } catch {
      if (leg === 'client') clientLeg = 'UNKNOWN'; else channelLeg = 'UNKNOWN';
      hold();
    }
    return returned;
  }
  const close = F(function close() {
    if (arguments.length !== 0) return rejected('input_rejected');
    if (closing !== null) return closing.promise;
    // Revoke admission before monitor, stream, wallet or store callbacks.
    closing = pending(); lifecycle = held ? 'HELD' : 'CLOSING';
    if (cancelWait) cancelWait();
    if (activeKind === 'EXECUTE' || activeKind === 'WRITE') { outputUnknown = true; hold(); }
    try { observe(completion.start(), () => terminal(true), () => terminal(false)); }
    catch { hold(); terminal(false); }
    clientLeg = 'PENDING'; channelLeg = 'PENDING';
    clientStop = stop(client, CLIENT_CLOSE, 'client');
    channelStop = stop(channel, CHANNEL_CLOSE, 'channel');
    checkCompletion();
    return closing.promise;
  });
  const inspect = F(function inspect() {
    if (arguments.length !== 0) fail('input_rejected');
    const ownersClosed = closing !== null && executionDone ? currentClean() : false;
    if (lifecycle === 'CLOSED' && !ownersClosed) hold();
    return F({ buyerOriginalFundingCommandSessionVersion: 1, lifecycle, held,
      mode: withBackend ? 'RECOVER_EXISTING_ORIGINAL_WITH_BACKEND' : recovery ? 'RECOVER_EXISTING_ORIGINAL'
        : apiCredit ? 'FUNDING_API_CREDIT' : 'FUNDING_ORIGINAL',
      runRequested: running !== null, closeRequested: closing !== null, executionDone, activeKind,
      commands, admittedOperations, clientClose: clientLeg, channelClose: channelLeg, historicalClose,
      outputOutcomeUnknown: outputUnknown, fundingOutcomeUnknown: fundingUnknown,
      ...(serviceUncertainty === null ? {} : { serviceUncertainty }),
      recoveryOutcomeUnknown: recoveryUnknown, retainedResult: retained !== null,
      retainedWriteCallbackCompleted: retained?.writeCallbackCompleted ?? false,
      clientStopRetained: clientStop !== null, channelStopRetained: channelStop !== null,
      currentOwnersClosed: ownersClosed,
      serviceDelivery: 'NOT_ESTABLISHED', grantActivation: 'NOT_ESTABLISHED', authority: 'NONE' });
  });
  async function execute() {
    let failed = false, fundingSubmitted = false;
    try {
      while (closing === null && !held) {
        activeKind = 'READ';
        const line = await native(APPLY(READ, channel, []));
        if (closing !== null) break;
        if (line === null) break;
        if (commands >= limits.maxCommands) fail('command_limit');
        const command = DECODE(line, limits.maxLineBytes);
        if (ids.has(command.id)) fail('duplicate_id');
        // Older clients can still submit. A replay requires a separate
        // history-only operation and may never fall back to submitOriginal.
        const replay = command.operation === 'replayService';
        const service = selectService(command);
        if (service?.prior && service.prior.original !== service.original) {
          // No read or write started. Preserve the last confirmed receipt.
          hold(); break;
        }
        const historyOnly = replay || (service !== null && service.prior !== undefined);
        if (historyOnly && (!REPLAY || REPLAY === operations.submitService)) fail('replay_unavailable');
        // A fresh command ID cannot start another funding sequence. Reject
        // before admission so the original intake reply remains observable.
        if (fundingSubmitted && (command.operation === 'prepare' || command.operation === 'commit'
            || command.operation === 'submitFunding')) fail('funding_already_submitted');
        if (reserve && serviceHistory === null) {
          // A read can buffer later commands. Count only the decoded prefix
          // and its LF so pipelined handoff/service bytes are never doubled.
          inputBytes += Buffer.byteLength(line) + 1;
          if (command.id.length === 1) shortIdsLeft--;
          if (command.operation === 'prepare' && !hasPreparationCapacity(command)) {
            // No spending reservation, preparation callback or reply yet.
            hold(); break;
          }
          if ((command.operation === 'commit' || command.operation === 'submitFunding') && !hasFundingCapacity(command)) {
            // Stop before retaining the query or submitting the original.
            // Preserve the preceding reply and its known callback state.
            hold(); break;
          }
          if (command.operation === 'handoff' && handoffOutputFloor !== null && !hasHandoffCapacity(command)) {
            // Funding already bound. Stop before claiming the one grant
            // lookup, preserving the last reply and the recorded spend.
            hold(); break;
          }
        }
        // Keep the submitted operation on the wire even for a history read.
        if (service && !hasServiceReplyCapacity(command, replay)) {
          // No service entry or history lookup. Preserve the previous reply.
          if (historyOnly) hold();
          else stopBeforeServiceDispatch(command, line);
          break;
        }
        if (service && !historyOnly) {
          if (!Number.isFinite(lastTime)) { stopBeforeServiceDispatch(command, line); break; }
          if (serviceCompletions.length === MAX_REQUEST_STARTS_PER_WINDOW) {
            // Still a read. No operation or output is pending during the wait.
            const ready = await waitForServiceWindow();
            if (closing !== null || held) break;
            if (!ready) { stopBeforeServiceDispatch(command, line); break; }
          }
        }
        if (command.operation === 'submitFunding') fundingSubmitted = true;
        ids.add(command.id); commands++;
        if (command.operation === 'close') { activeKind = null; break; }
        let result, paymentHashRefused = false;
        if (command.operation === 'inspect') {
          activeKind = 'INSPECT';
          result = F({ session: inspect(), client: clientView(), channel: channelView(),
            serviceDelivery: 'NOT_ESTABLISHED', authority: 'NONE' });
        } else {
          activeKind = 'EXECUTE'; admittedOperations++;
          // A repeated submit can enter the history reader under its original wire operation.
          unresolvedOperation = historyOnly ? 'replayService' : command.operation;
          let operation;
          try {
            operation = native(APPLY(historyOnly ? REPLAY : operations[command.operation], client, [command.input]));
            result = await operation;
          } catch (reason) {
            if (apiCredit && unresolvedOperation === 'submitService'
                && isApiCreditServiceWindowRefusal(command.input, operation)) {
              // The buyer confirmed that a local limit stopped dispatch.
              // Keep the previous reply and any earlier uncertainty intact.
              unresolvedOperation = null;
              stopBeforeServiceDispatch(command, line); break;
            }
            if (!apiCredit || command.operation !== 'handoff' || !isApiCreditHandoffPaymentHashRefusal(reason, command.input)) throw reason;
            paymentHashRefused = true;
          }
        }
        const resultLine = paymentHashRefused ? encodeBuyerApiCreditHandoffPaymentHashRefusal(command, limits.maxLineBytes)
          : ENCODE(command, result, limits.maxLineBytes);
        if (service) {
          confirmService(service, result);
          if (data(result, 'newDispatchRequested')) {
            if (serviceCompletions.length === MAX_REQUEST_STARTS_PER_WINDOW) serviceCompletions.shift();
            serviceCompletions.push(serviceTime());
          }
          if (serviceHistory !== null) serviceHistory = extendServiceHistory(serviceHistory, line, resultLine);
        } else if (reserve && command.operation === 'handoff' && !paymentHashRefused) {
          serviceHistory = sha256Hex(canonicalJson(command.input));
          serviceGrantDigest = sha256Hex(command.input.selectedGrantId);
        }
        if (reserve) {
          const size = Buffer.byteLength(resultLine);
          outputBytes += size;
          if (command.operation === 'prepare') {
            const checkpoint = data(data(result, 'packet'), 'serializedCheckpoint');
            checkpointBytes = Buffer.byteLength(canonicalJson(checkpoint)) - 2;
          } else if (command.operation === 'submitFunding' && data(result, 'phase') === 'FUNDING_INTAKE_BOUND'
              && data(result, 'fundingIntakeStatus') === 'BOUND') {
            // The reserve includes a BOUND reply with a one-byte ID.
            // Remove that frame exactly once. Intervening inspections
            // still count in outputBytes, including each final LF.
            handoffOutputFloor = reserve.outputBytes - (size - command.id.length + 1);
          }
        }
        // Keep the validated operation outcome even if the output callback
        // rejects or close interrupts it. Still attempt the one original reply.
        fundingUnknown ||= command.operation === 'submitFunding' && !knownIntakeOutcome(result);
        recoveryUnknown ||= (command.operation === 'readRecoveryState' || command.operation === 'reconcileOriginal')
          && data(result, 'reconciliationRequired') === true;
        unresolvedOperation = null;
        // Retain exact returned DATA even if the following output write fails.
        // Retrieval is read-only and never writes/resubmits the command.
        retained = F({ id: command.id, operation: command.operation, line: resultLine,
          writeCallbackCompleted: false, remoteReceipt: 'NOT_ESTABLISHED', authority: 'NONE' });
        if (closing !== null || held) { outputUnknown = true; hold(); break; }
        activeKind = 'WRITE';
        if (await native(APPLY(WRITE, channel, [resultLine])) !== undefined) fail('write_unknown');
        if (closing !== null || held) { outputUnknown = true; hold(); break; }
        retained = F({ ...retained, writeCallbackCompleted: true });
        activeKind = null;
        if (paymentHashRefused) { hold(); break; }
        if (fundingUnknown || recoveryUnknown) hold();
      }
    } catch {
      failed = true;
      if (closing === null || activeKind !== 'READ') {
        // A lost inspection write is uncertain too. Preserve an earlier latch,
        // including an external close that already revoked a pending write.
        outputUnknown = outputUnknown || activeKind === 'WRITE' || admittedOperations > 0;
        hold();
      }
    } finally {
      activeKind = null; unresolvedOperation = null;
      // Work-body completion is separate from the public run Promise: close
      // joins this flag and the original stop receipts, never its own waiter.
      executionDone = true;
      checkCompletion();
    }
    try { await close(); } catch { failed = true; }
    if (failed || held) running.reject(error('run_unknown'));
    else running.resolve(undefined);
  }
  return F({
    run: F(function run() {
      if (arguments.length !== 0) return rejected('input_rejected');
      if (running !== null) return running.promise;
      running = pending();
      if (closing !== null || held) { running.reject(error('run_unavailable')); return running.promise; }
      executionDone = false;
      try { observe(execute(), () => {}, () => { hold(); running.reject(error('run_unknown')); close(); }); }
      catch { hold(); running.reject(error('run_unknown')); close(); }
      return running.promise;
    }),
    close, inspect,
    retainedResult: F(function retainedResult() {
      if (arguments.length !== 0) fail('input_rejected');
      return retained;
    }),
  });
}
// The wire codec accepts bounded labels. Only matching terminal pairs from
// the original funding submission contract resolve the intake observation.
function knownIntakeOutcome(result) {
  const phase = data(result, 'phase'), status = data(result, 'fundingIntakeStatus');
  return (phase === 'FUNDING_INTAKE_BOUND' && status === 'BOUND')
    || (phase === 'FUNDING_INTAKE_REJECTED' && status === 'PAYMENT_REJECTED')
    || (phase === 'FUNDING_INTAKE_CONFLICT' && status === 'PAYMENT_CONFLICT');
}
function fields(value, names) {
  if (value === null || typeof value !== 'object' || PROXY(value) || PROTO(value) !== Object.prototype
      || Reflect.ownKeys(value).length !== names.length) fail('configuration_rejected');
  const out = {};
  for (const name of names) {
    const d = DESC(value, name);
    if (!d || !OWN(d, 'value') || !d.enumerable) fail('configuration_rejected');
    Object.defineProperty(out, name, { value: d.value, enumerable: true });
  }
  return out;
}
function method(owner, key) {
  if (owner === null || typeof owner !== 'object' || PROXY(owner) || !Object.isFrozen(owner)) fail('configuration_rejected');
  const d = DESC(owner, key);
  if (!d || !OWN(d, 'value') || typeof d.value !== 'function' || PROXY(d.value)) fail('configuration_rejected');
  return d.value;
}
function data(value, key) {
  if (value === null || typeof value !== 'object' || PROXY(value) || !Object.isFrozen(value)
      || (PROTO(value) !== Object.prototype && PROTO(value) !== null)) fail('observation_rejected');
  const d = DESC(value, key);
  if (!d || !OWN(d, 'value') || !d.enumerable) fail('observation_rejected');
  return d.value;
}
function native(value) {
  if (PROXY(value) || !utilTypes.isPromise(value) || PROTO(value) !== PROMISE) fail('observation_rejected');
  // Node async_hooks/AsyncLocalStorage attach private symbol slots to genuine
  // native Promises. They are not then/constructor overrides. Match the
  // existing bounded-close observer: restrict named own properties, without
  // reading/copying runtime symbol values or rejecting tracing contexts.
  if (Object.getOwnPropertyNames(value).some(key => key !== 'constructor')) fail('observation_rejected');
  const d = DESC(value, 'constructor');
  if (d !== undefined && (!OWN(d, 'value') || d.value !== NativePromise)) fail('observation_rejected');
  return value;
}
function observe(value, yes, no) {
  const bridge = APPLY(THEN, native(value), [yes, no]);
  APPLY(THEN, bridge, [() => {}, () => {}]);
}
function pending() {
  let resolve, reject;
  const promise = new NativePromise((yes, no) => { resolve = yes; reject = no; });
  Object.defineProperty(promise, 'constructor', { value: NativePromise });
  APPLY(THEN, promise, [() => {}, () => {}]);
  return { promise, resolve, reject };
}
function rejected(kind) { const out = pending(); out.reject(error(kind)); return out.promise; }
function error(kind) {
  const code = 'buyer_original_funding_command_session_' + kind, value = new TypeError(code);
  Object.defineProperty(value, 'code', { value: code, enumerable: true });
  Object.defineProperty(value, 'stack', { value: 'TypeError: ' + code });
  return F(value);
}
function fail(kind) { throw error(kind); }
