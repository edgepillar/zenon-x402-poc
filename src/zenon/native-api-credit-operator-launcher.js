// Fixed first-product non-DP binding. The native buyer test runs it on a loopback
// chain; no runtime acceptance is established.
import { Readable, Writable } from 'node:stream';
import process, { hrtime } from 'node:process';
import { setTimeout, clearTimeout } from 'node:timers';
import { createNonDpApiCreditOperatorCoordinator } from '../api-credit-operator-coordinator.js';
import { captureApiCreditOperatorUtcDay } from '../api-credit-operator-clock.js';
import { runBuyerOriginalCommandHost } from '../buyer-original-command-host.js';
import { createNativeApiCreditOperatorPipes } from './native-api-credit-operator-pipes.js';
import { createNativeApiCreditOperatorKeyLease } from './native-api-credit-operator-key.js';
import { createHash } from 'node:crypto';
import { captureSpendingStoreChannel } from '../sqlite-store-owner-channel.js';
import { openManagedNonDpApiCreditProductSession, openSdk105NativeNonDpApiCreditProductSelectionCommandSession } from './sdk105-native-api-credit-command-session.js';

const F = Object.freeze, ON = Readable.prototype.on, RD = Readable.prototype.destroy, WD = Writable.prototype.destroy;
const NOW = Date.now, DATE = Date, CLOCK = hrtime.bigint, SIGNAL_ON = process.on, SIGNAL_OFF = process.off;
const FAILED = new Set();
let entered = false;
function fail() { throw new TypeError('API_CREDIT_NATIVE_OPERATOR_UNKNOWN'); }
/** One explicit transfer of four operator-owned FIFO ends. Public profile and
 * a separate 32-byte credential are bootstrap inputs; command JSON is not a
 * loader. These fixed ports cannot be supplied through argv, JSON or env. */
export async function runNativeApiCreditOperator(argumentsData, readPackageState) {
  if (arguments.length !== 2 || typeof readPackageState !== 'function' || entered || FAILED.size !== 0) fail();
  entered = true;
  let pipes = null, spending = null, digest = null;
  const frame = { pipes: null, pipesEntered: false, commands: null, sessionEntered: false, orphanStop: null, orphanFacts: null,
    coordinator: null, stopRequested: false, cleanupUnknown: false, packagesUnknown: false, signals: [] };
  // A deferred import can catch a loader refusal. Keep that loss terminal
  // even if a later read succeeds. Cleanup must remain available throughout.
  function requirePackages() {
    if (frame.packagesUnknown) fail();
    try { if (readPackageState() === 'READY') return; } catch {}
    frame.packagesUnknown = true;
    fail();
  }
  function openingGuard(current) {
    return F(function requireCurrentOpening() {
      if (arguments.length !== 0) fail();
      current();
      requirePackages();
      current();
    });
  }
  function stopOrphanCommands() {
    if (frame.orphanStop !== null) return frame.orphanStop;
    const streams = [frame.commands.input, frame.commands.output];
    const facts = frame.orphanFacts = streams.map(() => ({ closed: false, destroyEntered: false, bad: false }));
    frame.orphanStop = new Promise((resolve, reject) => {
      function decide() {
        if (facts.some(f => f.bad)) { FAILED.add(frame); reject(new TypeError('API_CREDIT_COMMAND_CLOSE_UNKNOWN')); }
        else if (facts.every(f => f.closed)) resolve(undefined);
      }
      for (let i = 0; i < streams.length; i++) {
        const stream = streams[i], fact = facts[i];
        try {
          Reflect.apply(ON, stream, ['error', () => { fact.bad = true; decide(); }]);
          Reflect.apply(ON, stream, ['close', () => { fact.closed = true; decide(); }]);
          fact.closed = stream.closed === true;
          if (!fact.closed) { fact.destroyEntered = true; Reflect.apply(i === 0 ? RD : WD, stream, []); }
        } catch { fact.bad = true; }
      }
      decide();
    });
    // Ownership remains here only when the native session was never entered.
    frame.orphanStop.then(() => {}, () => {}); return frame.orphanStop;
  }
  const ports = F({
    readProfile: F(current => {
      const guard = openingGuard(current);
      const pending = pipes.readProfile(guard, argumentsData.bootstrapMs);
      if (!spending) return pending;
      return pending.then(bytes => {
        try {
          guard();
          digest = createHash('sha256').update(bytes).digest('hex');
          return bytes;
        } catch {
          bytes.fill(0);
          fail();
        }
      });
    }),
    readCredential: F(current => pipes.readCredential(openingGuard(current), argumentsData.bootstrapMs)),
    createKeyLease: F((bytes, identity, current) => createNativeApiCreditOperatorKeyLease(bytes, identity, openingGuard(current))),
    openSession: F(async (selection, current, limits) => {
      const guard = openingGuard(current);
      try {
        guard(); frame.commands = pipes.adoptCommands(guard); guard();
        frame.sessionEntered = true;
        const configuration = { selection, input: frame.commands.input, output: frame.commands.output, limits };
        if (spending) {
          const bind = F((file, current) => spending.bind(file, digest, current));
          return await openManagedNonDpApiCreditProductSession(configuration, guard, bind);
        }
        return await openSdk105NativeNonDpApiCreditProductSelectionCommandSession(configuration, guard);
      } catch {
        if (!frame.sessionEntered) {
          selection.release();
          if (frame.commands !== null) stopOrphanCommands();
        }
        FAILED.add(frame); fail();
      }
    }),
    runHost: F(session => {
      // Preserve the host's original promise on admission and the coordinator's
      // asynchronous observation path on refusal.
      try { requirePackages(); } catch (error) { return Promise.reject(error); }
      return runBuyerOriginalCommandHost(session);
    }),
    closeInputs: F(async () => {
      const closed = pipes.close();
      await closed;
      if (frame.orphanStop !== null) await frame.orphanStop;
    }),
    readDay: F(() => captureApiCreditOperatorUtcDay(Reflect.apply(NOW, DATE, []))),
    clock: F(() => Reflect.apply(CLOCK, hrtime, [])),
    armTimer: F((budgetMs, callback) => setTimeout(callback, budgetMs)),
    cancelTimer: F(token => { clearTimeout(token); })
  });
  const onSignal = F(() => {
    frame.stopRequested = true;
    try { if (frame.coordinator !== null) frame.coordinator.requestStop(); }
    catch { frame.cleanupUnknown = true; FAILED.add(frame); }
  });
  let result;
  try {
    requirePackages();
    // Subscribe before descriptor acquisition. Each entered subscription owns
    // exactly its matching removal, including a partial subscription failure.
    for (const name of ['SIGINT', 'SIGTERM']) {
      frame.signals.push(name); Reflect.apply(SIGNAL_ON, process, [name, onSignal]);
    }
    if (frame.stopRequested) fail();
    frame.pipesEntered = true; pipes = createNativeApiCreditOperatorPipes(argumentsData); frame.pipes = pipes;
    let run = argumentsData;
    if (Object.hasOwn(argumentsData, 'storeRequestFd') || Object.hasOwn(argumentsData, 'storeReplyFd')) {
      spending = captureSpendingStoreChannel(argumentsData);
      const { storeRequestFd, storeReplyFd, ...ordinary } = argumentsData;
      run = F(ordinary);
    }
    frame.coordinator = createNonDpApiCreditOperatorCoordinator({ arguments: run, ports });
    if (frame.stopRequested) frame.coordinator.requestStop();
    result = await frame.coordinator.run();
    if (spending && !spending.completed()) fail();
  } catch { FAILED.add(frame); fail(); }
  finally {
    try { spending?.close(); }
    catch { frame.cleanupUnknown = true; FAILED.add(frame); }
    for (const name of frame.signals) {
      try { Reflect.apply(SIGNAL_OFF, process, [name, onSignal]); }
      catch { frame.cleanupUnknown = true; FAILED.add(frame); }
    }
  }
  if (frame.cleanupUnknown) { FAILED.add(frame); fail(); }
  requirePackages();
  return result;
}
