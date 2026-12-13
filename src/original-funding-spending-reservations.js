import { types } from 'node:util';
import { Buffer } from 'node:buffer';

const F = Object.freeze, MAX = (1n << 255n) - 1n;
const POLICY = ['version', 'policyId', 'accountId', 'network', 'asset', 'recipients', 'maxPayment', 'maxTotal', 'maxDaily', 'maxRecords'];
const STATE = ['version', 'policy', 'revision', 'lastDay', 'reservations'];
const ROW = ['paymentId', 'originalDigest', 'network', 'asset', 'recipient', 'amount', 'reservedDay', 'status', 'spentDay'];
const ORIGINAL_FIELDS = ROW.slice(0, 7);
function fail(suffix) { const e = new TypeError('ORIGINAL_FUNDING_SPENDING_' + suffix); Object.defineProperty(e, 'stack', { value: e.message }); throw F(e); }
function fields(value, names) {
  if (value === null || typeof value !== 'object' || types.isProxy(value) || Object.getPrototypeOf(value) !== Object.prototype
      || Reflect.ownKeys(value).length !== names.length) fail('INPUT');
  const out = {};
  for (const name of names) { const d = Object.getOwnPropertyDescriptor(value, name); if (!d?.enumerable || !Object.hasOwn(d, 'value')) fail('INPUT'); out[name] = d.value; }
  return out;
}
function text(value) { if (typeof value !== 'string' || /^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/.exec(value)?.[0] !== value) fail('INPUT'); return value; }
function day(value) { if (!Number.isSafeInteger(value) || value < 0 || value > 2147483647 || Object.is(value, -0)) fail('DAY'); return value; }
function amount(value) { if (typeof value !== 'string' || /^[1-9][0-9]{0,76}$/.exec(value)?.[0] !== value || BigInt(value) > MAX) fail('AMOUNT'); return BigInt(value); }
function hash(value) { if (typeof value !== 'string' || /^sha256:[a-f0-9]{64}$/.exec(value)?.[0] !== value) fail('INPUT'); return value; }
function list(value, maximum) {
  if (!Array.isArray(value) || types.isProxy(value) || Object.getPrototypeOf(value) !== Array.prototype
      || value.length < 1 || value.length > maximum || Reflect.ownKeys(value).length !== value.length + 1) fail('INPUT');
  const out = [];
  for (let i = 0; i < value.length; i++) { const d = Object.getOwnPropertyDescriptor(value, String(i)); if (!d?.enumerable || !Object.hasOwn(d, 'value')) fail('INPUT'); out.push(d.value); }
  return out;
}
export function captureOriginalFundingSpendingPolicy(input) {
  if (arguments.length !== 1) fail('INPUT'); const p = fields(input, POLICY);
  if (p.version !== 1) fail('POLICY');
  for (const k of ['policyId', 'accountId', 'network', 'asset']) text(p[k]);
  p.recipients = F(list(p.recipients, 16).map(text));
  if (new Set(p.recipients).size !== p.recipients.length) fail('POLICY');
  for (const k of ['maxPayment', 'maxTotal', 'maxDaily']) amount(p[k]);
  if (amount(p.maxPayment) > amount(p.maxTotal) || amount(p.maxPayment) > amount(p.maxDaily)
      || !Number.isSafeInteger(p.maxRecords) || p.maxRecords < 1 || p.maxRecords > 1024) fail('POLICY');
  return F(p);
}
function method(owner, name) {
  if (owner === null || typeof owner !== 'object' || types.isProxy(owner) || Object.getPrototypeOf(owner) !== Object.prototype) fail('BACKEND');
  const d = Object.getOwnPropertyDescriptor(owner, name);
  if (!d?.enumerable || !Object.hasOwn(d, 'value') || typeof d.value !== 'function' || types.isProxy(d.value)) fail('BACKEND');
  return (...args) => Reflect.apply(d.value, owner, args);
}
function reservation(input, policy, selectedDay) {
  const r = fields(input, ['paymentId', 'originalDigest', 'network', 'asset', 'recipient', 'amount']);
  text(r.paymentId); hash(r.originalDigest); text(r.network); text(r.asset); text(r.recipient); amount(r.amount);
  if (r.network !== policy.network || r.asset !== policy.asset || !policy.recipients.includes(r.recipient)) fail('ALLOWLIST');
  if (amount(r.amount) > amount(policy.maxPayment)) fail('PER_PAYMENT_LIMIT');
  return { ...r, reservedDay: selectedDay, status: 'RESERVED', spentDay: null };
}
function totals(rows, selectedDay) {
  let total = 0n, daily = 0n, unresolved = 0;
  for (const r of rows) {
    const value = amount(r.amount); total += value;
    // All unresolved originals carry into every later admission day. A late
    // BOUND observation moves the same exposure into that observed day's spend.
    if (r.status !== 'SPENT' || r.spentDay === selectedDay) daily += value;
    if (r.status !== 'SPENT') unresolved++;
  }
  return { total, daily, unresolved };
}
function decode(raw, policy) {
  if (raw === null) return { version: 1, policy, revision: 0, lastDay: 0, reservations: [] };
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > 1048576) fail('CORRUPT');
  let parsed; try { parsed = JSON.parse(raw); } catch { fail('CORRUPT'); }
  const s = fields(parsed, STATE);
  if (s.version !== 1 || JSON.stringify(captureOriginalFundingSpendingPolicy(s.policy)) !== JSON.stringify(policy)
      || !Number.isSafeInteger(s.revision) || s.revision < 1 || s.revision === Number.MAX_SAFE_INTEGER) fail('CORRUPT');
  day(s.lastDay);
  if (!Array.isArray(s.reservations) || s.reservations.length < 1 || s.reservations.length > policy.maxRecords) fail('CORRUPT');
  const ids = new Set(), originals = new Set();
  for (const item of s.reservations) {
    const r = fields(item, ROW); reservation(Object.fromEntries(ROW.slice(0, 6).map(k => [k, r[k]])), policy, day(r.reservedDay));
    if (r.reservedDay > s.lastDay || ids.has(r.paymentId) || originals.has(r.originalDigest) || !['RESERVED', 'UNKNOWN', 'SPENT'].includes(r.status)) fail('CORRUPT');
    ids.add(r.paymentId); originals.add(r.originalDigest);
    if (r.status === 'SPENT' ? day(r.spentDay) < r.reservedDay || r.spentDay > s.lastDay : r.spentDay !== null) fail('CORRUPT');
  }
  const exposure = totals(s.reservations, s.lastDay);
  if (exposure.total > amount(policy.maxTotal) || exposure.daily > amount(policy.maxDaily) || JSON.stringify(s) !== raw) fail('CORRUPT');
  // A SPENT original occupies its spend day too. Admit every start before
  // checking that day's peak, then remove only that day's completed originals.
  const events = new Map(), dailyLimit = amount(policy.maxDaily);
  function event(d) {
    let value = events.get(d);
    if (value === undefined) { value = { starts: 0n, ends: 0n }; events.set(d, value); }
    return value;
  }
  for (const r of s.reservations) {
    const value = amount(r.amount); event(r.reservedDay).starts += value;
    if (r.spentDay !== null) event(r.spentDay).ends += value;
  }
  let historical = 0n;
  for (const d of [...events.keys()].sort((a, b) => a - b)) {
    const value = events.get(d); historical += value.starts;
    if (historical > dailyLimit) fail('CORRUPT');
    historical -= value.ends;
  }
  return s;
}

// Check which journal events could account for the revisions since the last
// confirmed read, or since the empty budget on a fresh connection.
function checkObservedHistory(previous, next) {
  function check(valid) { if (!valid) fail('HISTORY'); }
  check(next.lastDay >= previous.lastDay && next.reservations.length >= previous.reservations.length);
  const revisions = next.revision - previous.revision;
  let changes = 0, lastReservationDay = previous.lastDay, latest = previous.lastDay;
  let canRepeatUnknown = false, retainedUnknown = false;
  for (const [i, row] of next.reservations.entries()) {
    const old = previous.reservations[i];
    if (old === undefined) {
      check(row.reservedDay >= lastReservationDay);
      lastReservationDay = row.reservedDay;
      latest = Math.max(latest, row.reservedDay);
      changes++;
    } else {
      for (const key of ORIGINAL_FIELDS) check(row[key] === old[key]);
      if (old.status === 'SPENT') {
        check(row.status === 'SPENT' && row.spentDay === old.spentDay);
        continue;
      }
      if (old.status === 'UNKNOWN') check(row.status !== 'RESERVED');
    }
    if (row.status === 'RESERVED') continue;
    // Extra UNKNOWN observations can precede a newly recorded spend.
    canRepeatUnknown = true;
    if (row.status === 'SPENT') {
      check(row.spentDay >= previous.lastDay);
      latest = Math.max(latest, row.spentDay);
      changes++;
    } else if (old?.status === 'UNKNOWN') {
      retainedUnknown = true;
    } else {
      // The first UNKNOWN has no stored date and can fall on the last day.
      latest = next.lastDay;
      changes++;
    }
  }
  check(changes <= revisions && (changes === revisions || canRepeatUnknown));
  // Advancing beyond every required event needs a separate observation.
  check(latest === next.lastDay || (retainedUnknown && changes < revisions));
}

// The interval codec also accepts unordered, synthetic exposure data.
// A journal must be reachable through ordered reservations and observations.
function decodeJournal(raw, policy) {
  const state = decode(raw, policy);
  if (raw !== null) checkObservedHistory({ revision: 0, lastDay: 0, reservations: [] }, state);
  return state;
}

/** Synchronous exact-CAS journal. Backend durability is a separate integration
 * requirement. No timeout, expiry, release, prune or reauthorization operation
 * exists. Reopening a reservation supplies inspection, never dispatch rights. */
export function createOriginalFundingSpendingReservations(policyInput, backend) {
  if (arguments.length !== 2) fail('INPUT');
  const policy = captureOriginalFundingSpendingPolicy(policyInput);
  const LOAD = method(backend, 'load'), CAS = method(backend, 'compareAndSwap');
  let current = null, state = null, busy = false, closed = false, held = false;
  function usable() { if (busy || closed || held) fail(closed ? 'CLOSED' : held ? 'HELD' : 'BUSY'); }
  function after() { if (closed) { held = true; fail('CLOSED'); } }
  busy = true;
  try { current = LOAD(policy.accountId); state = decodeJournal(current, policy); } catch { held = true; fail('READ_UNKNOWN'); }
  finally { busy = false; }
  // A write checks the complete previous record in CAS. Reads and
  // idempotent observations must also confirm that record under the
  // current owner before reporting success. Never adopt a peer's state.
  function confirmCurrent() {
    let observed;
    try { observed = LOAD(policy.accountId); }
    catch { held = true; fail(closed ? 'CLOSED' : 'READ_UNKNOWN'); }
    after();
    if (observed !== current) {
      held = true;
      fail(observed === null || typeof observed === 'string' ? 'CONFLICT' : 'READ_UNKNOWN');
    }
  }
  function change(work) {
    usable(); busy = true;
    try {
      const proposed = work(state);
      if (proposed === state) return confirmCurrent();
      if (state.revision >= Number.MAX_SAFE_INTEGER - 1) fail('REVISION_EXHAUSTED');
      proposed.revision = state.revision + 1;
      const raw = JSON.stringify(proposed); decode(raw, policy);
      let observed;
      try { observed = CAS(policy.accountId, current, raw); after(); } catch { held = true; fail(closed ? 'CLOSED' : 'COMMIT_UNKNOWN'); }
      if (observed !== raw) { held = true; fail(observed === null ? 'CONFLICT' : 'COMMIT_UNKNOWN'); }
      current = raw; state = proposed;
    } finally { busy = false; }
  }
  function selectedDay(value) { day(value); if (value < state.lastDay) fail('CLOCK_ROLLBACK'); return value; }
  function reserve(input, nowDay, singleOriginal) {
      let selected;
      change(s => {
        const d = selectedDay(nowDay); selected = reservation(input, policy, d);
        // A different payment/context cannot bypass the unresolved account
        // original. This check and the new reservation share one exact CAS.
        // A stale reader still loses that CAS before preparation can enter.
        if (singleOriginal && s.reservations.some(r => r.status !== 'SPENT')) {
          held = true; fail('UNRESOLVED_ORIGINAL');
        }
        if (s.reservations.some(r => r.paymentId === selected.paymentId || r.originalDigest === selected.originalDigest)) fail('ORIGINAL_ALREADY_RESERVED');
        if (s.reservations.length >= policy.maxRecords) fail('RECORD_LIMIT');
        const rows = [...s.reservations, selected], exposure = totals(rows, d);
        if (exposure.total > amount(policy.maxTotal)) fail('TOTAL_LIMIT');
        if (exposure.daily > amount(policy.maxDaily)) fail('DAILY_LIMIT');
        return { ...s, lastDay: d, reservations: rows };
      });
      // Only this successful live reserve call may precede one preparation.
      // The receipt is not persisted authority and is never accepted on reopen.
      return F({ paymentId: selected.paymentId, originalDigest: selected.originalDigest, status: 'RESERVED' });
  }
  return F({
    reserve(input, nowDay) {
      if (arguments.length !== 2) fail('INPUT'); return reserve(input, nowDay, false);
    },
    /** Product admission: one unresolved original per account. No expiry,
     * replacement, reset or inferred signature/settlement is provided. */
    reserveSingleOriginal(input, nowDay) {
      if (arguments.length !== 2) fail('INPUT'); return reserve(input, nowDay, true);
    },
    observe(paymentId, originalDigest, status, nowDay) {
      if (arguments.length !== 4) fail('INPUT'); text(paymentId); hash(originalDigest);
      if (!['UNKNOWN', 'SPENT'].includes(status)) fail('STATUS');
      change(s => {
        const d = selectedDay(nowDay), index = s.reservations.findIndex(r => r.paymentId === paymentId);
        if (index < 0 || s.reservations[index].originalDigest !== originalDigest) fail('ORIGINAL_MISMATCH');
        const old = s.reservations[index];
        if (old.status === 'SPENT') { if (status !== 'SPENT') fail('DOWNGRADE'); return s; }
        const rows = s.reservations.map((r, i) => i === index ? { ...r, status, spentDay: status === 'SPENT' ? d : null } : r);
        return { ...s, lastDay: d, reservations: rows };
      });
    },
    inspect(nowDay) {
      if (arguments.length !== 1) fail('INPUT');
      usable();
      const d = selectedDay(nowDay);
      busy = true;
      try {
        confirmCurrent();
        const exposure = totals(state.reservations, d);
        return F({ version: 1, accountId: policy.accountId, policyId: policy.policyId, revision: state.revision,
          totalExposure: String(exposure.total), dailyExposure: String(exposure.daily), unresolved: exposure.unresolved,
          records: state.reservations.length, lastDay: state.lastDay, held, closed, authority: 'NONE', durability: 'BACKEND_REQUIRED' });
      } finally { busy = false; }
    },
    close() { if (arguments.length !== 0) fail('INPUT'); closed = true; },
    snapshot() { if (arguments.length !== 0) fail('INPUT'); return F({ busy, closed, held, authority: 'NONE' }); },
  });
}

function spendingStateSnapshot(state, policy) {
  return F({ ...state, policy, reservations: F(state.reservations.map(r => F({ ...r }))) });
}

// Exposure arithmetic alone does not establish the order or count of writes.
// Use requireOriginalFundingSpendingHistory for a retained journal.
export function inspectOriginalFundingSpendingState(raw, policyInput) {
  if (arguments.length !== 2) fail('INPUT');
  const policy = captureOriginalFundingSpendingPolicy(policyInput);
  return spendingStateSnapshot(decode(raw, policy), policy);
}

// Use null for a fresh observation. A previously observed budget also
// constrains which revisions can be accounted for by later events.
export function requireOriginalFundingSpendingHistory(previous, current, policyInput) {
  if (arguments.length !== 3) fail('INPUT');
  const policy = captureOriginalFundingSpendingPolicy(policyInput);
  if (previous === null || previous === current) return spendingStateSnapshot(decodeJournal(current, policy), policy);
  const prior = decodeJournal(previous, policy);
  const state = decode(current, policy);
  if (state.revision <= prior.revision) fail('HISTORY');
  checkObservedHistory(prior, state);
  return spendingStateSnapshot(state, policy);
}

/** The native backend uses the SAME history contract as the actual owner. */
export function requireOriginalFundingSpendingStateTransition(expected, proposed, policyInput) {
  if (arguments.length !== 3 || proposed === null) fail('INPUT');
  const policy = captureOriginalFundingSpendingPolicy(policyInput);
  const a = decodeJournal(expected, policy);
  if (expected === proposed) return spendingStateSnapshot(a, policy);
  const b = decode(proposed, policy);
  if (b.revision !== a.revision + 1 || b.lastDay < a.lastDay) fail('TRANSITION_VERSION');
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  if (expected === null) {
    if (b.revision !== 1 || b.reservations.length !== 1 || b.reservations[0].status !== 'RESERVED'
        || b.reservations[0].reservedDay !== b.lastDay) fail('INITIAL_RESERVATION');
  } else if (b.reservations.length === a.reservations.length + 1) {
    if (!a.reservations.every((r, i) => same(r, b.reservations[i]))) fail('HISTORY_REPLACEMENT');
    const added = b.reservations.at(-1);
    if (added.status !== 'RESERVED' || added.spentDay !== null || added.reservedDay !== b.lastDay) fail('INITIAL_RESERVATION');
  } else {
    if (a.reservations.length !== b.reservations.length) fail('HISTORY_REMOVAL');
    let changed = 0;
    for (let i = 0; i < a.reservations.length; i++) {
      const old = a.reservations[i], item = b.reservations[i];
      if (same(old, item)) continue;
      changed++;
      if (!ORIGINAL_FIELDS.every(k => old[k] === item[k])) fail('ORIGINAL_REPLACEMENT');
      if (old.status === 'SPENT' || item.status === 'RESERVED') fail('DOWNGRADE');
      if (item.status === 'SPENT' && item.spentDay !== b.lastDay) fail('SPENT_DAY');
    }
    if (changed > 1) fail('BATCH_TRANSITION');
    // Only a repeated UNKNOWN commits without a visible row change.
    // Repeating SPENT returns the old state without advancing the revision.
    if (changed === 0 && !a.reservations.some(row => row.status === 'UNKNOWN')) fail('NO_OBSERVATION');
  }
  return spendingStateSnapshot(b, policy);
}
