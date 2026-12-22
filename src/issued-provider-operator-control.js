import {
  requireIssuedProviderClosedAuxiliary,
  requireIssuedProviderClosedOwners
} from './issued-provider-close-observation.js';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { types } from 'node:util';
import { canonicalJson } from './canonical.js';
import { captureBuyerOriginalFundingCommandLimits } from './buyer-original-funding-command.js';
import { maximumIssuedExpiredFundingResultBytes } from './issued-expired-funding-receipt.js';
import { maximumIssuedOriginalGrantControlResultBytes } from './issued-original-grant-admission-owner.js';
import {
  createOriginalJournalReplyBudget,
  originalJournalReplyRefused
} from './official-funding-post-original-journal-observation.js';

const F = Object.freeze,
  D = Object.getOwnPropertyDescriptor,
  A = Reflect.apply,
  NP = Promise,
  PP = NP.prototype;
const THEN = D(PP, 'then'),
  CTOR = D(PP, 'constructor'),
  SPECIES = D(NP, Symbol.species),
  HELD = new Set();
const NS_PER_MS = 1_000_000n;
const GRANT_OPERATIONS = F(['READ_ORIGINAL_GRANT', 'ADMIT_ORIGINAL_RESULTS', 'ADMIT_ORIGINAL']);
const BEFORE_PAYMENT = F(['STATUS', 'RESUME', 'ACTIVATE', 'CLOSE', 'CLOSE_RECEIPTS']);
const OPS = F({
  FRESH: BEFORE_PAYMENT,
  UNPAID: BEFORE_PAYMENT,
  RECORDED: F(['STATUS', 'ACTIVATE', 'RESOLVE_INTERRUPTED', ...GRANT_OPERATIONS, 'CLOSE']),
  JOURNAL: F(['STATUS', 'RESOLVE_INTERRUPTED', ...GRANT_OPERATIONS, 'RECONCILE', 'RECOVER_FIRST', 'CLOSE']),
  WITNESSED: F([
    'STATUS', 'RESOLVE_INTERRUPTED', ...GRANT_OPERATIONS, 'RECONCILE', 'RECOVER_FIRST', 'HISTORY', 'CLOSE',
  ]),
});
const PORTS = F([
  'startProvider',
  'inspectProvider',
  'closeProvider',
  'resumeOriginalSettlement',
  'activateOriginalCommittedFunding',
  'admitOriginalCommittedServiceGrant',
  'admitOriginalCommittedServiceGrantResults',
  'inspectOriginalCommittedServiceGrant',
  'resolveInterruptedExecutions',
  'reconcileOriginalFunding',
  'recoverOriginalFundingFirstResult',
  'inspectOriginalFundingHistory',
  'readCommand',
  'writeResult',
  'closeChannel',
  'inspectChannel',
  'closeAuxiliary',
  'inspectAuxiliary',
  'clock',
  'armTimer',
  'cancelTimer'
]);

function fail() {
  throw new TypeError('ISSUED_PROVIDER_OPERATOR_CONTROL');
}

function fields(v, names) {
  if (
    v === null
    || typeof v !== 'object'
    || types.isProxy(v)
    || Object.getPrototypeOf(v) !== Object.prototype
    || Reflect.ownKeys(v).length !== names.length
  ) fail();
  const out = {};
  for (const k of names) {
    const d = D(v, k);
    if (!d?.enumerable || !Object.hasOwn(d, 'value')) fail();
    Object.defineProperty(out, k, { value: d.value, enumerable: true });
  }
  return out;
}

function same(a, b) {
  return !!a
    && !!b
    && Reflect.ownKeys(a).length === Reflect.ownKeys(b).length
    && Reflect.ownKeys(b).every(k => Object.hasOwn(a, k) && a[k] === b[k]);
}

function invariant() {
  return D(Object.prototype, 'then') === undefined
    && D(Object.prototype, 'toJSON') === undefined
    && same(D(PP, 'then'), THEN)
    && same(D(PP, 'constructor'), CTOR)
    && same(D(NP, Symbol.species), SPECIES);
}

function safe(v) {
  if (
    v === null
    || typeof v !== 'object'
    || types.isProxy(v)
    || !types.isPromise(v)
    || Object.getPrototypeOf(v) !== PP
    || D(v, 'then') !== undefined
    || !invariant()
  )
    return false;
  const d = D(v, 'constructor');
  return d === undefined
    || Object.hasOwn(d, 'value') && d.value === NP && !d.enumerable && !d.configurable && !d.writable;
}

function cap() {
  let resolve, reject;
  const promise = new NP((yes, no) => {
    resolve = yes;
    reject = no;
  });
  Object.defineProperty(promise, 'constructor', { value: NP });
  A(THEN.value, promise, [() => {}, () => {}]);
  return { promise, resolve, reject };
}

function data(v, depth = 0, b = { nodes: 4096, bytes: 65536 }) {
  if (--b.nodes < 0 || depth > 20) fail();
  if (v === undefined || v === null || typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    b.bytes -= Buffer.byteLength(v);
    if (b.bytes < 0 || Buffer.from(v).toString('utf8') !== v) fail();
    return v;
  }
  if (typeof v === 'number') {
    if (!Number.isSafeInteger(v) || Object.is(v, -0)) fail();
    return v;
  }
  if (typeof v !== 'object' || types.isProxy(v)) fail();
  const array = Array.isArray(v), keys = Reflect.ownKeys(v);
  if (Object.getPrototypeOf(v) !== (array ? Array.prototype : Object.prototype)) fail();
  if (array) {
    const n = D(v, 'length')?.value;
    if (!Number.isSafeInteger(n) || n > 1024 || keys.length !== n + 1) fail();
    const out = [];
    for (let i = 0; i < n; i++) {
      const d = D(v, String(i));
      if (!d?.enumerable || !Object.hasOwn(d, 'value')) fail();
      out.push(data(d.value, depth + 1, b));
    }
    return F(out);
  }
  if (keys.length > 64) fail();
  const out = {};
  for (const k of keys) {
    if (typeof k !== 'string' || ['then', 'toJSON', '__proto__', 'constructor', 'prototype'].includes(k))
      fail();
    const d = D(v, k);
    if (!d?.enumerable || !Object.hasOwn(d, 'value')) fail();
    Object.defineProperty(out, k, { value: data(d.value, depth + 1, b), enumerable: true });
  }
  return F(out);
}

function validId(id) {
  return typeof id === 'string'
    && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id)
    && id !== 'startup'
    && id !== 'shutdown';
}

function replyLine(id, operation, result) {
  return canonicalJson({
    version: 1,
    id,
    operation,
    outcome: 'RETURNED',
    result: result === undefined ? null : result
  }) + '\n';
}

const START = F({ id: 'startup', operation: 'START' }), LISTENING = F({ status: 'LISTENING' });

// The verified late-funding receipt is longer than ADMITTED or NOT_READY.
// Count the actual reply envelope and replace only its null result. Both
// totals include the LF, which the channel excludes from its line limit.
export function measureIssuedProviderControlReplies(activationId) {
  if (arguments.length !== 1 || !validId(activationId)) fail();
  const empty = replyLine(activationId, 'ACTIVATE', null);
  return F({
    startupBytes: Buffer.byteLength(replyLine(START.id, START.operation, LISTENING)),
    activationBytes: Buffer.byteLength(empty) - 'null'.length + maximumIssuedExpiredFundingResultBytes()
  });
}

export function decodeIssuedProviderControlCommand(line, mode, maximumBytes) {
  if (
    arguments.length !== 3
    || !Object.hasOwn(OPS, mode)
    || typeof line !== 'string'
    || Buffer.byteLength(line) > maximumBytes
  ) fail();
  const c = fields(data(JSON.parse(line)), ['version', 'id', 'operation', 'argument']);
  if (c.version !== 1 || !validId(c.id) || !OPS[mode].includes(c.operation) || canonicalJson(c) !== line)
    fail();
  if (c.operation === 'ACTIVATE') {
    const v = fields(c.argument, ['observerFileName', 'recordKey']);
    if (
      typeof v.observerFileName !== 'string'
      || !/^funding-observer-[0-9a-f]{64}\.sqlite$/.test(v.observerFileName)
      || typeof v.recordKey !== 'string'
      || !/^sha256:[0-9a-f]{64}$/.test(v.recordKey)
    ) fail();
  } else if (c.argument !== null) fail();
  return F(c);
}

// The fixed receipt service returns synchronously. Observe the actual callback,
// independently of store rows, transport replies and the buyer's replay flag.
// The stream hashes exactly the canonical JSON array in invocation order.
const observations = new WeakMap();

export function observeIssuedProviderReceiptService(service) {
  if (arguments.length !== 1 || new.target) fail();
  const { execute, selectedDurationMs } = fields(service, ['execute', 'selectedDurationMs']);
  if (typeof execute !== 'function' || types.isProxy(execute) || !Object.isFrozen(execute))
    fail();
  const hash = createHash('sha256').update('[');
  let entered = 0, returned = 0, sealed = null, invalid = false;

  const measured = F(function executeReceipt(input) {
    if (sealed) {
      invalid = true;
      fail();
    }

    // Invalid observations cannot produce a receipt. They must not suppress
    // another service call or convert its outcome into an observer error.
    if (arguments.length !== 1 || new.target || entered !== returned || entered >= Number.MAX_SAFE_INTEGER)
      invalid = true;
    if (invalid) return A(execute, undefined, arguments);
    entered++;
    let result;
    try {
      result = A(execute, undefined, [input]);
    } catch (error) {
      invalid = true;
      throw error;
    }
    try {
      const { resultCode } = fields(result, ['resultCode']);
      if (typeof resultCode !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(resultCode))
        fail();
      hash.update((returned ? ',' : '') + canonicalJson(resultCode));
      returned++;
    } catch {
      invalid = true;
    }
    return result;
  });
  const observation = F({});
  observations.set(observation, {
    claimed: false,
    check() {
      if (sealed && invalid) fail();
    },
    seal() {
      if (invalid || sealed || returned !== entered) fail();
      sealed = F({
        status: 'CLOSED',
        executionCalls: entered,
        receiptCodesDigest: hash.update(']').digest('hex')
      });
      return sealed;
    },
  });
  return F({ service: F({ execute: measured, selectedDurationMs }), observation });
}

// Recheck after the final asynchronous channel and pipe shutdown steps.
export function requireIssuedProviderReceiptObservationCurrent(observation) {
  if (arguments.length !== 1 || !observations.has(observation)) fail();
  observations.get(observation).check();
}

/** The same actual provider/channel are supplied by the fixed native launcher.
 * No HTTP operation chooses an operator capability. No command signs, submits,
 * replaces, activates from ACK/history, clears HELD or resets a budget. Pending
 * reads and activation stay the existing explicit original-owner operations.
 * Idle control input has no automatic polling or wall-time claim. Each entered
 * operation/write and the whole shutdown have explicit observation budgets.
 */
export function createIssuedProviderOperatorControl(options) {
  if (arguments.length !== 1 || !invariant() || HELD.size >= 32 || !options || types.isProxy(options))
    fail();
  const observed = Object.hasOwn(options, 'receiptObservation');
  const c = fields(options, [
    'mode',
    'limits',
    'operationBudgetMs',
    'ports',
    ...(observed ? ['receiptObservation'] : [])
  ]);
  const receipts = observed ? observations.get(c.receiptObservation) : null;
  if (observed && (OPS[c.mode] !== BEFORE_PAYMENT || !receipts || receipts.claimed)) fail();
  if (
    !Object.hasOwn(OPS, c.mode)
    || !Number.isSafeInteger(c.operationBudgetMs)
    || c.operationBudgetMs < 1
    || c.operationBudgetMs > 60000
  ) fail();
  const limits = captureBuyerOriginalFundingCommandLimits(c.limits), p = fields(c.ports, PORTS);
  for (const v of Object.values(p))
    if (typeof v !== 'function' || types.isProxy(v) || !Object.isFrozen(v)) fail();
  if (observed) receipts.claimed = true;
  let running = null,
    stopping = null,
    closed = false,
    held = false,
    phase = 'NEW',
    commands = 0,
    providerClosed = false,
    channelClosed = false,
    auxiliaryClosed = false,
    writeUnknown = false,
    faults = 0,
    closeReply = null;
  const ids = new Set(),
    pending = new Set(),
    opaque = [],
    retained = F(() => [c, p, ids, pending, opaque]);

  function hold(v) {
    held = true;
    faults++;
    phase = 'HELD';
    HELD.add(retained);
    if (v !== undefined) opaque.push(v);
  }

  function inspect(fn) {
    const v = A(fn, undefined, []);
    if (types.isPromise(v)) fail();
    return data(v);
  }
  let lastClock = 0n;

  function clock() {
    const now = A(p.clock, undefined, []);
    if (typeof now !== 'bigint' || now < lastClock) fail();
    lastClock = now;
    return now;
  }

  function requireBefore(deadline) {
    if (deadline === null || clock() >= deadline) fail();
  }

  function bounded(fn, args, budget, allowSync = false, ceiling = null) {
    const out = cap(), before = faults;
    let settled = false, armed = false, token = null, deadline = null;

    function finish(ok, value) {
      if (settled) return;
      settled = true;
      try {
        if (token !== null && A(p.cancelTimer, undefined, [token]) !== undefined) fail();
        if (!ok) fail();
        requireBefore(deadline);
        out.resolve(F({ ok: true, value }));
      } catch {
        hold();
        out.resolve(F({ ok: false }));
      }
    }
    try {
      const start = clock(), relativeDeadline = start + BigInt(budget) * NS_PER_MS;
      deadline = ceiling === null || relativeDeadline < ceiling ? relativeDeadline : ceiling;
      if (start >= deadline) fail();

      // The timer takes whole milliseconds. Admission and observation use the
      // exact cutoff even when the watchdog is rounded up or runs late.
      const waitMs = Number((deadline - start + NS_PER_MS - 1n) / NS_PER_MS);
      const handle = A(p.armTimer, undefined, [
        waitMs,
        F(() => {
          if (!armed) {
            hold();
            return;
          }
          finish(false);
        })
      ]);
      if (handle === null || handle === undefined || types.isProxy(handle) || types.isPromise(handle))
        fail();
      token = handle;
      armed = true;
      requireBefore(deadline);
      if (faults !== before || (ceiling === null && closed)) fail();
      const value = A(fn, undefined, args);
      if (safe(value)) {
        pending.add(value);
        A(THEN.value, value, [
          result => {
            pending.delete(value);
            if (settled) return;
            try {
              finish(true, data(result));
            } catch {
              finish(false);
            }
          },
          () => {
            pending.delete(value);
            finish(false);
          }
        ]);
      } else if (allowSync && !types.isPromise(value)) {
        finish(true, data(value));
      } else {
        hold(value);
        finish(false);
      }
    } catch {
      finish(false);
    }
    return out.promise;
  }

  async function requireCall(fn, args, budget, allowSync = false, ceiling = null) {
    const result = await bounded(fn, args, budget, allowSync, ceiling);
    if (!result.ok) fail();
    return result.value;
  }
  let writtenBytes = 0, refused = false;

  function fitsOutput(size) {
    return size - 1 <= limits.maxLineBytes && writtenBytes + size <= limits.maxOutputBytes;
  }

  async function write(command, result, budget = c.operationBudgetMs, ceiling = null) {
    const line = replyLine(command.id, command.operation, result);
    const size = Buffer.byteLength(line);
    if (!fitsOutput(size)) {
      // STATUS only observes. Close replies follow owner shutdown and still
      // require the final channel and owner checks. No write has started.
      if (
        command.operation === 'STATUS'
        || command.operation === 'CLOSE'
        || command.operation === 'CLOSE_RECEIPTS'
      ) {
        refused = true;
        return;
      }

      // An operation that already ran may have committed a result.
      fail();
    }
    try {
      if (await requireCall(p.writeResult, [line], budget, false, ceiling) !== undefined)
        fail();
      writtenBytes += size;
    } catch {
      writeUnknown = true;
      hold();
      fail();
    }
  }

  function cleanProvider() {
    const v = inspect(p.inspectProvider);
    if (v.phase !== 'CLOSED' || v.held !== false || v.released !== true || v.activeOperations !== 0)
      fail();
  }

  function cleanChannel() {
    const v = inspect(p.inspectChannel);
    if (
      v.lifecycle !== 'CLOSED'
      || v.held !== false
      || v.reading !== false
      || v.writing !== false
      || v.writeCallbackPending !== false
      || v.inputClosed !== true
      || v.outputClosed !== true
      || v.historicalClose !== 'FULFILLED_UNDEFINED'
    ) fail();
  }

  function cleanReturnedOwners(includeChannel = false) {
    const provider = inspect(p.inspectProvider), auxiliary = inspect(p.inspectAuxiliary);
    if (includeChannel)
      requireIssuedProviderClosedOwners(provider, auxiliary, inspect(p.inspectChannel));
    else requireIssuedProviderClosedAuxiliary(provider, auxiliary);
    if (observed) receipts.check();
  }

  const close = F(function close() {
    if (arguments.length !== 0) fail();
    closed = true;
    if (stopping !== null) return stopping.promise;
    stopping = cap();
    if (!held) phase = 'CLOSING';

    async function stop() {
      let deadline = null;
      const budget = limits.closeWaitMs;
      try {
        deadline = clock() + BigInt(budget) * NS_PER_MS;
      } catch {
        hold();
      }

      // Request the original stops once even when the observation clock fails.
      // A stop receipt can confirm closure only within the original deadline.
      let providerReceipt = null;
      try {
        providerReceipt = A(p.closeProvider, undefined, []);
        if (safe(providerReceipt)) A(THEN.value, providerReceipt, [() => {}, () => {}]);
      } catch {
        hold();
      }
      try {
        requireBefore(deadline);
        if (await requireCall(F(() => providerReceipt), [], budget, false, deadline) !== undefined)
          fail();
        cleanProvider();
        requireBefore(deadline);
        providerClosed = true;
        if (await requireCall(p.closeAuxiliary, [], budget, false, deadline) !== undefined)
          fail();
        cleanReturnedOwners();
        requireBefore(deadline);
        auxiliaryClosed = true;
        if (closeReply !== null && !held) {
          const result = closeReply.operation === 'CLOSE_RECEIPTS' ? receipts.seal() : F({
            status: 'CLOSED'
          });
          await write(closeReply, result, budget, deadline);
          cleanReturnedOwners();
          requireBefore(deadline);
        }
      } catch {
        hold();
      }
      let channelReceipt = null;
      try {
        channelReceipt = A(p.closeChannel, undefined, []);
        if (safe(channelReceipt)) A(THEN.value, channelReceipt, [() => {}, () => {}]);
      } catch {
        hold();
      }
      try {
        requireBefore(deadline);
        if (await requireCall(F(() => channelReceipt), [], budget, false, deadline) !== undefined)
          fail();
        cleanChannel();
        cleanReturnedOwners(true);
        requireBefore(deadline);
        channelClosed = true;
      } catch {
        hold();
      }
      if (!held) {
        phase = 'CLOSED';
        stopping.resolve(undefined);
      } else stopping.reject(new TypeError('ISSUED_PROVIDER_CONTROL_CLOSE_HELD'));
    }
    A(THEN.value, stop(), [
      () => {},
      () => {
        hold();
        stopping.reject(new TypeError('ISSUED_PROVIDER_CONTROL_CLOSE_HELD'));
      }
    ]);
    return stopping.promise;
  });

  const run = F(function run() {
    if (arguments.length !== 0 || running !== null || closed || held) fail();
    running = cap();
    phase = 'STARTING';

    async function work() {
      try {
        const started = await requireCall(p.startProvider, [], c.operationBudgetMs),
          view = inspect(p.inspectProvider);
        if (closed) fail();
        if (started?.status === 'OFFER_MISMATCH') {
          fields(started, ['status']);
          if (
            c.mode === 'FRESH'
            || view.phase !== 'REFUSED'
            || view.closed !== true
            || view.held !== false
            || view.claimed !== false
            || view.released !== true
            || view.opening !== false
            || view.started !== false
            || view.activeOperations !== 0
          ) fail();
          refused = true;
        } else {
          if (started?.status !== 'LISTENING' || view.phase !== 'OPEN' || view.held !== false)
            fail();
          phase = 'OPEN';
          await write(START, LISTENING);
        }
        while (!closed && !refused) {
          const raw = A(p.readCommand, undefined, []);
          if (!safe(raw)) fail();
          pending.add(raw);
          let line;
          try {
            line = await raw;
          } finally {
            pending.delete(raw);
          }
          if (closed) break;
          if (line === null) break;
          let command;
          try {
            if (commands >= limits.maxCommands) fail();
            command = decodeIssuedProviderControlCommand(line, c.mode, limits.maxLineBytes);
            if (ids.has(command.id)) fail();
          } catch {
            refused = true;
            break;
          }
          let journalBudget = null;
          if (command.operation === 'RECONCILE' || command.operation === 'RECOVER_FIRST') {
            // Only the journal owner has the validated original record. Give it
            // the space left for the result after the envelope and trailing LF.
            const envelope = Buffer.byteLength(
              replyLine(command.id, command.operation, null)
            ) - 'null'.length;
            const bytes = Math.min(limits.maxLineBytes + 1, limits.maxOutputBytes - writtenBytes) - envelope;
            if (bytes <= 0) {
              refused = true;
              break;
            }
            journalBudget = createOriginalJournalReplyBudget(bytes);
          }

          // RESUME consumes one of the original pending observations. Its phase
          // can be PENDING, SETTLED or EXHAUSTED. Check the longest reply before
          // entry and let write() account for the actual phase on success.
          if (command.operation === 'RESUME') {
            const longest = replyLine(command.id, 'RESUME', { phase: 'EXHAUSTED', authority: 'NONE' });
            if (!fitsOutput(Buffer.byteLength(longest))) {
              refused = true;
              break;
            }
          } else if (command.operation === 'RESOLVE_INTERRUPTED') {
            // The resolution commits before its reply. Refuse it while it still
            // has no effect if even the longest counts would not fit.
            const count = Number.MAX_SAFE_INTEGER;
            const longest = replyLine(command.id, command.operation, {
              status: 'RESOLVED', completed: count, released: count, authority: 'NONE',
            });
            if (!fitsOutput(Buffer.byteLength(longest))) {
              refused = true;
              break;
            }
          } else if (command.operation === 'ACTIVATE') {
            // A prior STATUS or RESUME may have used the remaining output budget.
            const { activationBytes } = measureIssuedProviderControlReplies(command.id);
            if (!fitsOutput(activationBytes)) {
              refused = true;
              break;
            }
          } else if (GRANT_OPERATIONS.includes(command.operation)) {
            // These commands share a finite attempt budget. Admission may also
            // open the only service session before the reply reaches the writer.
            const envelope = Buffer.byteLength(
              replyLine(command.id, command.operation, null)
            ) - 'null'.length;
            if (!fitsOutput(envelope + maximumIssuedOriginalGrantControlResultBytes(command.operation))) {
              refused = true;
              break;
            }
          }
          ids.add(command.id);
          commands++;
          let result;
          if (command.operation === 'CLOSE' || command.operation === 'CLOSE_RECEIPTS') {
            if (command.operation === 'CLOSE_RECEIPTS' && !observed)
              refused = true;
            else closeReply = command;
            break;
          }
          if (command.operation === 'STATUS')
            result = inspect(p.inspectProvider);
          else {
            const name = {
              RESUME: 'resumeOriginalSettlement',
              ACTIVATE: 'activateOriginalCommittedFunding',
              READ_ORIGINAL_GRANT: 'inspectOriginalCommittedServiceGrant',
              ADMIT_ORIGINAL_RESULTS: 'admitOriginalCommittedServiceGrantResults',
              ADMIT_ORIGINAL: 'admitOriginalCommittedServiceGrant',
              RESOLVE_INTERRUPTED: 'resolveInterruptedExecutions',
              RECONCILE: 'reconcileOriginalFunding',
              RECOVER_FIRST: 'recoverOriginalFundingFirstResult',
              HISTORY: 'inspectOriginalFundingHistory'
            }[command.operation];
            const args = journalBudget
              ? [journalBudget]
              : command.operation === 'ACTIVATE' ? [command.argument] : [];
            result = await requireCall(
              p[name],
              args,
              c.operationBudgetMs,
              GRANT_OPERATIONS.includes(command.operation)
                || command.operation === 'HISTORY'
                || command.operation === 'RESOLVE_INTERRUPTED'
            );
          }
          if (closed || held) fail();
          if (journalBudget && originalJournalReplyRefused(journalBudget)) {
            refused = true;
            break;
          }
          await write(command, result);
        }
      } catch {
        hold();
      } finally {
        try {
          await close();
        } catch {
          hold();
        }
      }
      const status = held ? 'HELD' : refused ? 'INPUT_REFUSED' : 'CLOSED';
      running.resolve(F({
        providerControlResultVersion: 1,
        status,
        exitCode: held ? 4 : refused ? 1 : 0,
        commands,
        providerClosedObserved: providerClosed,
        channelClosedObserved: channelClosed,
        auxiliaryClosedObserved: auxiliaryClosed,
        outputOutcomeUnknown: writeUnknown,
        physicalRelease: 'NOT_ESTABLISHED',
        nativeAcceptance: 'NOT_ESTABLISHED'
      }));
    }
    A(THEN.value, work(), [
      () => {},
      () => {
        hold();
        running.resolve(F({
          providerControlResultVersion: 1,
          status: 'HELD',
          exitCode: 4,
          physicalRelease: 'NOT_ESTABLISHED'
        }));
      }
    ]);
    return running.promise;
  });
  return F({
    run,
    close,
    inspect: F(function inspectControl() {
      if (arguments.length !== 0) fail();
      return F({
        phase,
        closed,
        held,
        commands,
        writeUnknown,
        providerClosed,
        channelClosed,
        auxiliaryClosed
      });
    })
  });
}
