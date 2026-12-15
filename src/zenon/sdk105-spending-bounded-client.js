import { types } from 'node:util';
import { createHash } from 'node:crypto';
import { createOriginalFundingSpendingReservations, captureOriginalFundingSpendingPolicy } from '../original-funding-spending-reservations.js';
import { captureZenonDynamicPlasmaFundingPostPreparationInput } from './dynamic-plasma-funding-post-preparation-input.js';

const F = Object.freeze, NP = Promise, PP = NP.prototype, THEN = PP.then;
const METHODS = ['prepareOriginalFunding', 'commitOriginalFunding', 'submitOriginalFunding', 'handoffToService', 'submitOriginal', 'inspect', 'close'];
function fail(code) { const e = new TypeError('SDK105_SPENDING_' + code); Object.defineProperty(e, 'stack', { value: e.message }); throw F(e); }
function fields(value, names) {
  if (value === null || typeof value !== 'object' || types.isProxy(value) || Object.getPrototypeOf(value) !== Object.prototype
      || Reflect.ownKeys(value).length !== names.length) fail('INPUT');
  const out = {};
  for (const name of names) { const d = Object.getOwnPropertyDescriptor(value, name); if (!d?.enumerable || !Object.hasOwn(d, 'value')) fail('INPUT'); out[name] = d.value; }
  return out;
}
function own(value, name) {
  if (value === null || typeof value !== 'object' || types.isProxy(value) || !Object.isFrozen(value)) fail('CHILD_RESULT');
  const d = Object.getOwnPropertyDescriptor(value, name); if (!d?.enumerable || !Object.hasOwn(d, 'value')) fail('CHILD_RESULT'); return d.value;
}
function safePromise(value) {
  if (PP.then !== THEN || !types.isPromise(value) || types.isProxy(value) || Object.getPrototypeOf(value) !== PP) return false;
  // Node attaches symbol metadata to traced promises. Only named overrides affect this await.
  if (Object.getOwnPropertyNames(value).some(k => k !== 'constructor')) return false;
  const d = Object.getOwnPropertyDescriptor(value, 'constructor');
  return d === undefined || Object.hasOwn(d, 'value') && d.value === NP;
}
export function captureSdk105OriginalFundingSpendingConfiguration(input) {
  const c = fields(input, ['policy', 'backend', 'paymentId', 'readDay']);
  if (typeof c.paymentId !== 'string' || /^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/.exec(c.paymentId)?.[0] !== c.paymentId
      || typeof c.readDay !== 'function' || types.isProxy(c.readDay)) fail('INPUT');
  return F({ ...c, policy: captureOriginalFundingSpendingPolicy(c.policy) });
}
/** Wrap the actual existing lifecycle, not a replacement signer or planner.
 * The existing preparation codec supplies the exact accepted terms and frozen
 * original input. A successful exact-CAS reservation precedes child preparation.
 * Existing reservations cannot authorize preparation after reopen. */
export function bindSdk105OriginalFundingSpending(client, fundingResourceUrl, configuration) {
  if (arguments.length !== 3) fail('INPUT');
  return bindSpending(client, fundingResourceUrl, configuration, false);
}
/** Fixed single-original product lane. A prior RESERVED/UNKNOWN account row
 * prevents a second preparation even with a new id and different input bytes.
 * This does not recover a missing signature or authorize a funding replay. */
export function bindSdk105SingleOriginalFundingSpending(client, fundingResourceUrl, configuration) {
  if (arguments.length !== 3) fail('INPUT');
  return bindSpending(client, fundingResourceUrl, configuration, true);
}
function bindSpending(client, fundingResourceUrl, configuration, singleOriginal) {
  const c = captureSdk105OriginalFundingSpendingConfiguration(configuration);
  const methods = fields(client, METHODS);
  if (!Object.isFrozen(client) || METHODS.some(k => typeof methods[k] !== 'function' || types.isProxy(methods[k]))) fail('CLIENT');
  const journal = createOriginalFundingSpendingReservations(c.policy, c.backend);
  let started = false, originalDigest = null, active = false, closed = false, held = false, closing = null;
  function available() { if (closed || held || active) fail('UNAVAILABLE'); }
  // Commit and submit inspect the journal without advancing its stored day.
  // Keep those admissions as a lower bound until this owner stops. The
  // journal still validates each day and enforces the persisted lower bound.
  let lastAdmissionDay = 0;
  function readDay() {
    const value = Reflect.apply(c.readDay, undefined, []);
    if (singleOriginal && typeof value === 'number' && value < lastAdmissionDay) fail('CLOCK_ROLLBACK');
    return value;
  }
  function now() {
    const value = readDay();
    if (closed || held) fail('UNAVAILABLE'); return value;
  }
  function recordUnknown() {
    // If the clock regresses, the unresolved reservation remains charged.
    try { journal.observe(c.paymentId, originalDigest, 'UNKNOWN', readDay()); } catch {}
  }
  function uncertain() {
    held = true;
    if (!closed && originalDigest !== null) recordUnknown();
  }
  async function invoke(name, input, count) {
    if (count !== 1) fail('INPUT'); available(); active = true;
    try {
      let selected = input;
      if (name === 'prepareOriginalFunding') {
        if (started) fail('ORIGINAL_ALREADY_ENTERED');
        selected = captureZenonDynamicPlasmaFundingPostPreparationInput(input, fundingResourceUrl);
        if (selected.plannerContext.readInput.payerAddress !== c.policy.accountId) fail('PAYER_ACCOUNT');
        const accepts = selected.challenge.paymentRequired.accepts;
        if (accepts.length !== 1) fail('OFFER');
        const accepted = accepts[0];
        const digest = 'sha256:' + createHash('sha256').update(JSON.stringify(selected)).digest('hex');
        let receipt;
        try {
          const reserve = singleOriginal ? journal.reserveSingleOriginal : journal.reserve;
          const day = now();
          receipt = Reflect.apply(reserve, journal, [{ paymentId: c.paymentId, originalDigest: digest,
            network: accepted.network, asset: accepted.asset, recipient: accepted.payTo, amount: accepted.amount }, day]);
          if (singleOriginal) lastAdmissionDay = day;
        } catch (error) {
          if (!singleOriginal) throw error;
          if (journal.snapshot().held) held = true; fail('RESERVATION_REFUSED');
        }
        if (closed || held) fail('UNAVAILABLE');
        originalDigest = receipt.originalDigest; started = true;
      } else if (!started) fail('RESERVATION_REQUIRED');
      else if (singleOriginal && (name === 'commitOriginalFunding' || name === 'submitOriginalFunding')) {
        // reserveSingleOriginal admitted exactly one unresolved row. inspect
        // compares the complete journal against this owner's confirmed bytes
        // before counting, so a peer's replacement cannot supply that row.
        // A change during the child call still has to pass the final CAS.
        let current;
        try {
          const day = now();
          current = journal.inspect(day);
          lastAdmissionDay = day;
        } catch { held = true; fail('JOURNAL_UNKNOWN'); }
        if (current.unresolved !== 1) fail('RESERVATION_REQUIRED');
      }
      if (closed || held) fail('UNAVAILABLE');
      let returned;
      try { returned = Reflect.apply(methods[name], client, [selected]); }
      catch { uncertain(); fail('CHILD_UNKNOWN'); }
      if (!safePromise(returned)) { uncertain(); fail('CHILD_UNKNOWN'); }
      let result;
      try { result = await returned; } catch { uncertain(); fail('CHILD_UNKNOWN'); }
      if (closed || held) fail('UNAVAILABLE');
      if (singleOriginal && (name === 'prepareOriginalFunding' || name === 'commitOriginalFunding')) {
        // The child ran outside the reservation transaction. Confirm the
        // same bytes before returning its result, without another clock read
        // or a write over a peer's observation. Submit has its own final CAS.
        try { journal.inspect(lastAdmissionDay); }
        catch { held = true; fail('JOURNAL_UNKNOWN'); }
      }
      if (name === 'submitOriginalFunding') {
        let bound;
        try {
          bound = own(result, 'phase') === 'FUNDING_INTAKE_BOUND' && own(result, 'fundingIntakeStatus') === 'BOUND';
          journal.observe(c.paymentId, originalDigest, bound ? 'SPENT' : 'UNKNOWN', now());
        }
        catch { uncertain(); fail('JOURNAL_UNKNOWN'); }
        if (!bound) held = true;
      }
      return result;
    } finally { active = false; }
  }
  const out = {};
  for (const name of METHODS.slice(0, 5)) out[name] = F(function (input) { return invoke(name, input, arguments.length); });
  out.inspect = F(function inspect() {
    if (arguments.length !== 0) fail('INPUT');
    const view = Reflect.apply(methods.inspect, client, []);
    const snapshot = {};
    if (view === null || typeof view !== 'object' || types.isProxy(view) || Object.getPrototypeOf(view) !== Object.prototype || !Object.isFrozen(view)) fail('CHILD_RESULT');
    for (const key of Reflect.ownKeys(view)) {
      if (typeof key !== 'string' || key === 'spending') fail('CHILD_RESULT');
      Object.defineProperty(snapshot, key, { value: own(view, key), enumerable: true, configurable: true });
    }
    const journalHeld = journal.snapshot().held;
    Object.defineProperty(snapshot, 'held', { value: held || journalHeld || own(view, 'held'), enumerable: true });
    if (held || journalHeld) Object.defineProperty(snapshot, 'lifecycle', { value: 'HELD', enumerable: true });
    Object.defineProperty(snapshot, 'spending', { value: F({ ...journal.snapshot(), originalReserved: started, active,
      ...(singleOriginal ? { singleOriginalAdmission: true } : {}) }), enumerable: true });
    return F(snapshot);
  });
  out.close = F(function close() {
    if (arguments.length !== 0) return Promise.reject(new TypeError('SDK105_SPENDING_INPUT'));
    if (closing !== null) return closing;
    let resolve, reject;
    closing = new NP((yes, no) => { resolve = yes; reject = no; });
    Object.defineProperty(closing, 'constructor', { value: NP });
    // Revoke before day/backend/child callbacks. No late BOUND upgrades a
    // close-time UNKNOWN. The borrowed backend is never physically closed.
    closed = true;
    if (active && originalDigest !== null) {
      held = true;
      recordUnknown();
    }
    journal.close();
    try {
      const result = Reflect.apply(methods.close, client, []);
      if (!safePromise(result)) fail('CLOSE_UNKNOWN');
      Reflect.apply(THEN, result, [value => {
        if (value !== undefined || held || journal.snapshot().held) { held = true; reject(new TypeError('SDK105_SPENDING_CLOSE_UNKNOWN')); }
        else resolve(undefined);
      }, () => { held = true; reject(new TypeError('SDK105_SPENDING_CLOSE_UNKNOWN')); }]);
    } catch { held = true; reject(new TypeError('SDK105_SPENDING_CLOSE_UNKNOWN')); }
    return closing;
  });
  return F(out);
}
