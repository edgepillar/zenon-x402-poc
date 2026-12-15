import { types } from 'node:util';
import { createSingleOriginalSpendingBoundedSdk105FundingServiceLifecycle } from './sdk105-funding-service-lifecycle.js';
import { captureSdk105OriginalFundingSpendingConfiguration } from './sdk105-spending-bounded-client.js';

const F = Object.freeze, NP = Promise, PP = NP.prototype, THEN = PP.then;
const OPERATIONS = ['prepareOriginalFunding', 'commitOriginalFunding', 'submitOriginalFunding', 'handoffToService', 'submitOriginal'];
function fail(code) { throw new TypeError('SDK105_API_CREDIT_' + code); }
function fields(value, names) {
  if (value === null || typeof value !== 'object' || types.isProxy(value) || Object.getPrototypeOf(value) !== Object.prototype
      || Reflect.ownKeys(value).length !== names.length) fail('INPUT');
  const out = {};
  for (const name of names) { const d = Object.getOwnPropertyDescriptor(value, name); if (!d?.enumerable || !Object.hasOwn(d, 'value')) fail('INPUT'); out[name] = d.value; }
  return out;
}
function data(value, name) {
  if (value === null || typeof value !== 'object' || types.isProxy(value) || !Object.isFrozen(value) || Object.getPrototypeOf(value) !== Object.prototype) fail('CHILD');
  const d = Object.getOwnPropertyDescriptor(value, name); if (!d?.enumerable || !Object.hasOwn(d, 'value')) fail('CHILD'); return d.value;
}
function method(value, name) { const fn = data(value, name); if (typeof fn !== 'function' || types.isProxy(fn) || !Object.isFrozen(fn)) fail('CHILD'); return fn; }
function safe(value) {
  if (!types.isPromise(value) || types.isProxy(value) || Object.getPrototypeOf(value) !== PP || Object.getOwnPropertyNames(value).some(k => k !== 'constructor')) return false;
  const d = Object.getOwnPropertyDescriptor(value, 'constructor'); return d === undefined || Object.hasOwn(d, 'value') && d.value === NP;
}
function fileState(view, phase) {
  const closed = phase === 'CLOSED';
  return data(view, 'lifecycle') === phase && data(view, 'held') === false && data(view, 'busy') === false
    && data(view, 'backendClosed') === (phase !== 'OPEN') && data(view, 'databaseOpen') === !closed
    && data(view, 'physicalCloseEntered') === closed && data(view, 'physicalCloseReturned') === closed;
}
/** Join the existing spending/lifecycle owner to its actual file owner. Native
 * bindings supply these children; DATA controls declare their capabilities.
 * Revoke the budget synchronously, then request physical close only after the
 * original client/wallet close completes and its current view is clean. */
export function createSdk105ApiCreditApplicationLifecycle(configuration) {
  if (arguments.length !== 1) fail('INPUT');
  const c = fields(configuration, ['client', 'walletOwner', 'fileOwner', 'fundingResourceUrl', 'spending']);
  const owner = c.fileOwner, VIEW = method(owner, 'inspect'), CURRENT = method(owner, 'assertCurrent');
  const REVOKE = method(owner, 'revoke'), CLOSE = method(owner, 'close');
  const backend = data(owner, 'backend'), spending = fields(c.spending, ['policy', 'paymentId', 'readDay']);
  const selected = captureSdk105OriginalFundingSpendingConfiguration({ ...spending, backend });
  let closing = null, held = false, clientClose = null, fileCloseEntered = false, closeReturned = false;
  let active = false, inspecting = false;
  function fileCall(method) {
    const value = Reflect.apply(method, owner, []);
    // File methods are synchronous. Observe a stray ordinary rejection without
    // waiting for it or accepting an asynchronous receipt.
    if (safe(value)) { Reflect.apply(THEN, value, [undefined, () => {}]); fail('FILE_OWNER'); }
    return value;
  }
  function fileView() { const v = fileCall(VIEW); if (data(v, 'spendingFileOwnerVersion') !== 1) fail('FILE_OWNER'); return v; }
  function checkLocalView() {
    if (!fileState(fileView(), 'OPEN') || closing !== null || held) fail('FILE_OWNER');
  }
  function requireOpen(checkEpoch) {
    try {
      checkLocalView();
      if (checkEpoch) {
        if (fileCall(CURRENT) !== undefined || closing !== null || held) fail('FILE_OWNER');
        checkLocalView();
      }
    } catch { held = true; fail('FILE_OWNER'); }
  }
  requireOpen(false);
  const client = createSingleOriginalSpendingBoundedSdk105FundingServiceLifecycle({ client: c.client, walletOwner: c.walletOwner,
    fundingResourceUrl: c.fundingResourceUrl, spending: selected });
  function clientStopped(v) { return data(v, 'lifecycle') === 'CLOSED' && data(v, 'held') === false && data(v, 'publicOperationActive') === false; }
  const out = {};
  for (const name of OPERATIONS) out[name] = F(async function (input) {
    if (arguments.length !== 1 || active || inspecting || closing !== null || held) fail('UNAVAILABLE');
    // The child does not own admission yet. Reserve this turn before any
    // owner callback, and keep it through the completion check.
    active = true;
    try {
      requireOpen(true);
      let result;
      try { result = await Reflect.apply(client[name], client, [input]); }
      catch (error) {
        // The journal can be the first reader to see a lost file owner.
        // Keep the file error and hold without starting another transaction.
        if (closing === null && (name === 'prepareOriginalFunding' || name === 'commitOriginalFunding')) requireOpen(false);
        throw error;
      }
      // The local file can still look open after another owner took over.
      // Recheck in a fresh transaction. Never roll back or repeat child work.
      requireOpen(true);
      return result;
    } finally { active = false; }
  });
  out.inspect = F(function inspect() {
    if (arguments.length !== 0 || inspecting) fail('INPUT');
    inspecting = true;
    try { return snapshot(); } catch { held = true; fail('CHILD'); } finally { inspecting = false; }
  });
  function snapshot() {
    const v = client.inspect(), file = fileView(), result = {};
    if (data(file, 'held') !== false || (!active && closing === null && !fileState(file, 'OPEN'))
        || (closeReturned && (!fileState(file, 'CLOSED') || !clientStopped(v)))) held = true;
    for (const key of Reflect.ownKeys(v)) { if (typeof key !== 'string' || key === 'apiCredit') fail('CHILD'); Object.defineProperty(result, key, { value: data(v, key), enumerable: true, configurable: true }); }
    if (active) Object.defineProperty(result, 'publicOperationActive', { value: true, enumerable: true });
    if (held) { Object.defineProperty(result, 'held', { value: true, enumerable: true }); Object.defineProperty(result, 'lifecycle', { value: 'HELD', enumerable: true }); }
    else if (closing !== null && !closeReturned) Object.defineProperty(result, 'lifecycle', { value: 'CLOSING', enumerable: true });
    Object.defineProperty(result, 'apiCredit', { value: F({ applicationVersion: 1, closeRequested: closing !== null, fileCloseEntered,
      file, nativeProductAcceptance: 'NOT_ESTABLISHED', authority: 'NONE' }), enumerable: true }); return F(result);
  }
  out.close = F(function close() {
    if (arguments.length !== 0) return NP.reject(new TypeError('SDK105_API_CREDIT_INPUT'));
    if (closing !== null) return closing;
    let resolve, reject; closing = new NP((yes, no) => { resolve = yes; reject = no; }); Object.defineProperty(closing, 'constructor', { value: NP });
    const bad = () => { held = true; reject(new TypeError('SDK105_API_CREDIT_CLOSE_UNKNOWN')); };
    if (active) held = true;
    // Existing close synchronously records active UNKNOWN and revokes all
    // operation admission. The separate backend is logically revoked once.
    try { clientClose = client.close(); } catch { held = true; }
    try { if (fileCall(REVOKE) !== undefined) held = true; } catch { held = true; }
    if (!safe(clientClose)) { bad(); return closing; }
    Reflect.apply(THEN, clientClose, [value => {
      try {
        if (value !== undefined || held || !clientStopped(client.inspect())) fail('CLOSE_UNKNOWN');
        if (!fileState(fileView(), 'REVOKED') || held) fail('CLOSE_UNKNOWN');
        fileCloseEntered = true;
        if (fileCall(CLOSE) !== undefined || !fileState(fileView(), 'CLOSED') || !clientStopped(client.inspect()) || held) fail('CLOSE_UNKNOWN');
        closeReturned = true; resolve(undefined);
      } catch { bad(); }
    }, bad]);
    return closing;
  });
  return F(out);
}
