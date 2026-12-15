// Declared client calls and shared in-memory spending records only.
import assert from 'node:assert/strict';
import { fundingPostPreparationInputFixture } from './dynamic-plasma-funding-post-input.fixture.mjs';
import { createOriginalFundingSpendingReservations } from '../src/original-funding-spending-reservations.js';
import {
  bindSdk105OriginalFundingSpending, bindSdk105SingleOriginalFundingSpending,
} from '../src/zenon/sdk105-spending-bounded-client.js';

const cases = [];
function check(id, run) { cases.push(Object.freeze({ id, run })); }

function fixture({ bind = bindSdk105SingleOriginalFundingSpending, onePerDay = false } = {}) {
  const { input, resourceUrl } = fundingPostPreparationInputFixture();
  const { payerAddress, accepted } = input.plannerContext.readInput;
  const policy = { version: 1, policyId: 'budget.single', accountId: payerAddress, network: accepted.network,
    asset: accepted.asset, recipients: [accepted.payTo], maxPayment: onePerDay ? accepted.amount : '10',
    maxDaily: onePerDay ? accepted.amount : '30', maxTotal: '100', maxRecords: 10 };
  const state = { calls: [], raw: null, reads: 0, writes: 0, day: 10, dayReads: 0, onLoad: null, onSubmit: null };
  const backend = Object.freeze({
    load() { state.reads++; state.onLoad?.(); return state.raw; },
    compareAndSwap(account, expected, proposed) {
      assert.equal(account, payerAddress);
      if (expected !== state.raw) return null;
      state.writes++;
      state.raw = proposed;
      return proposed;
    },
  });
  const call = (name, result = {}) => () => {
    state.calls.push(name);
    if (name === 'submit') state.onSubmit?.();
    return Promise.resolve(Object.freeze(result));
  };
  const client = Object.freeze({
    prepareOriginalFunding: call('prepare'), commitOriginalFunding: call('commit'),
    submitOriginalFunding: call('submit', { phase: 'FUNDING_INTAKE_BOUND', fundingIntakeStatus: 'BOUND' }),
    handoffToService: call('handoff'), submitOriginal: call('service'),
    inspect: () => Object.freeze({ held: false, lifecycle: 'OPEN' }), close: () => Promise.resolve(),
  });
  const open = paymentId => bind(client, resourceUrl, { policy, backend, paymentId, readDay() { state.dayReads++; return state.day; } });
  const owner = open('original');
  function observe(status) {
    const peer = createOriginalFundingSpendingReservations(policy, backend);
    const [row] = JSON.parse(state.raw).reservations;
    peer.observe(row.paymentId, row.originalDigest, status, state.day);
    peer.close();
  }
  return { owner, open, input, observe, state };
}

check('single-original-admits-one-bound-and-keeps-service-available', async () => {
  const { owner, input, state } = fixture();
  await owner.prepareOriginalFunding(input);
  await owner.commitOriginalFunding({});
  state.day++;
  await owner.submitOriginalFunding({});
  assert.equal(state.reads, 5); // Open, prepare return, both commit checks and submit admission.
  assert.equal(state.dayReads, 4); // Reserve, commit, submit and BOUND.
  await assert.rejects(owner.submitOriginalFunding({}), /RESERVATION_REQUIRED/);
  const reads = state.reads;
  await owner.handoffToService({});
  await owner.submitOriginal({});
  assert.equal(state.reads, reads);
  assert.deepEqual(state.calls, ['prepare', 'commit', 'submit', 'handoff', 'service']);
  assert.equal(state.writes, 2);
  assert.equal(JSON.parse(state.raw).reservations[0].status, 'SPENT');
  await owner.close();
});

check('general-spending-keeps-its-original-read-schedule', async () => {
  const { owner, input, state } = fixture({ bind: bindSdk105OriginalFundingSpending });
  await owner.prepareOriginalFunding(input);
  await owner.commitOriginalFunding({});
  await owner.submitOriginalFunding({});
  assert.equal(state.reads, 1);
  assert.equal(state.writes, 2);
  await owner.close();
});

for (const step of ['commit', 'submit']) {
  for (const change of ['UNKNOWN', 'SPENT', 'missing', 'read error']) {
    check('single-original-refuses-' + step + '-on-' + change.toLowerCase().replace(' ', '-'), async () => {
      const { owner, input, observe, state } = fixture();
      await owner.prepareOriginalFunding(input);
      if (step === 'submit') await owner.commitOriginalFunding({});
      if (change === 'missing') state.raw = null;
      else if (change === 'read error') state.onLoad = () => { throw Error('unavailable'); };
      else observe(change);
      const { raw, writes } = state;
      const attempt = () => step === 'commit' ? owner.commitOriginalFunding({}) : owner.submitOriginalFunding({});
      await assert.rejects(attempt(), /JOURNAL_UNKNOWN/);
      state.onLoad = null;
      assert.equal(owner.inspect().held, true);
      await assert.rejects(attempt(), /UNAVAILABLE/);
      assert.deepEqual(state.calls, step === 'commit' ? ['prepare'] : ['prepare', 'commit']);
      assert.equal(state.raw, raw);
      assert.equal(state.writes, writes);
      await assert.rejects(owner.close(), /CLOSE_UNKNOWN/);
    });
  }
}

for (const step of ['prepare', 'commit']) {
  for (const change of ['UNKNOWN', 'SPENT', 'read-error', 'close']) {
    check('single-original-withholds-' + step + '-result-on-' + change.toLowerCase(), async () => {
      const { owner, input, observe, state } = fixture();
      if (step === 'commit') await owner.prepareOriginalFunding(input);
      const pending = step === 'prepare' ? owner.prepareOriginalFunding(input) : owner.commitOriginalFunding({});
      const calls = step === 'prepare' ? ['prepare'] : ['prepare', 'commit'];
      assert.deepEqual(state.calls, calls);
      // The child has entered. Change the journal before the owner resumes.
      let stopped;
      if (change === 'close') state.onLoad = () => { stopped = assert.rejects(owner.close(), /CLOSE_UNKNOWN/); };
      else if (change === 'read-error') state.onLoad = () => { throw Error('unavailable'); };
      else observe(change);
      const { raw, writes } = state;
      await assert.rejects(pending, /JOURNAL_UNKNOWN/);
      state.onLoad = null;
      assert.equal(owner.inspect().held, true);
      await assert.rejects(owner.submitOriginalFunding({}), /UNAVAILABLE/);
      if (change === 'close') {
        assert.ok(stopped);
        await stopped;
      } else await assert.rejects(owner.close(), /CLOSE_UNKNOWN/);
      assert.deepEqual(state.calls, calls);
      assert.equal(state.raw, raw);
      assert.equal(state.writes, writes);
    });
  }
}

function anotherRequest(input) {
  const second = structuredClone(input);
  second.originalRequest.requestId = 'different.original';
  return second;
}

check('single-original-refuses-submit-before-the-commit-day', async () => {
  const { owner, input, state } = fixture();
  await owner.prepareOriginalFunding(input);
  const reserved = state.raw;
  state.day = 11;
  await owner.commitOriginalFunding({});
  state.day = 10;
  await assert.rejects(owner.submitOriginalFunding({}), /JOURNAL_UNKNOWN/);
  assert.equal(state.raw, reserved);
  assert.equal(owner.inspect().held, true);
  assert.deepEqual(state.calls, ['prepare', 'commit']);
  await assert.rejects(owner.close(), /CLOSE_UNKNOWN/);
});

check('single-original-rollback-after-submit-cannot-reuse-the-daily-limit', async () => {
  const { owner, open, input, state } = fixture({ onePerDay: true });
  await owner.prepareOriginalFunding(input);
  const reserved = state.raw;
  await owner.commitOriginalFunding({});
  state.day = 11;
  state.onSubmit = () => { state.day = 10; };
  await assert.rejects(owner.submitOriginalFunding({}), /JOURNAL_UNKNOWN/);
  assert.equal(owner.inspect().held, true);
  state.day = 11;
  await assert.rejects(owner.submitOriginalFunding({}), /UNAVAILABLE/);
  await assert.rejects(owner.close(), /CLOSE_UNKNOWN/);
  const next = open('another');
  await assert.rejects(next.prepareOriginalFunding(anotherRequest(input)), /RESERVATION_REFUSED/);
  await assert.rejects(next.close(), /CLOSE_UNKNOWN/);
  assert.equal(state.raw, reserved);
  assert.equal(state.writes, 1);
  assert.deepEqual(state.calls, ['prepare', 'commit', 'submit']);
});

check('single-original-close-during-rollback-keeps-the-reservation', async () => {
  const { owner, input, state } = fixture();
  await owner.prepareOriginalFunding(input);
  const reserved = state.raw;
  await owner.commitOriginalFunding({});
  state.day = 11;
  let stopped;
  state.onSubmit = () => {
    state.day = 10;
    stopped = assert.rejects(owner.close(), /CLOSE_UNKNOWN/);
  };
  await assert.rejects(owner.submitOriginalFunding({}), /UNAVAILABLE/);
  await stopped;
  assert.equal(state.raw, reserved);
  assert.equal(state.writes, 1);
});

check('single-original-bound-across-midnight-charges-the-observation-day', async () => {
  const { owner, open, input, state } = fixture({ onePerDay: true });
  await owner.prepareOriginalFunding(input);
  state.day = 11;
  await owner.commitOriginalFunding({});
  state.day = 12;
  state.onSubmit = () => { state.day = 13; };
  await owner.submitOriginalFunding({});
  await owner.close();
  const spent = JSON.parse(state.raw);
  assert.equal(spent.reservations[0].spentDay, 13);
  assert.equal(spent.lastDay, 13);
  assert.equal(state.writes, 2);
  const next = open('another'), second = anotherRequest(input);
  await assert.rejects(next.prepareOriginalFunding(second), /RESERVATION_REFUSED/);
  assert.equal(state.writes, 2);
  state.day = 14;
  await next.prepareOriginalFunding(second);
  assert.equal(state.writes, 3);
  assert.deepEqual(state.calls, ['prepare', 'commit', 'submit', 'prepare']);
  await next.close();
});

check('single-original-two-owners-sharing-an-empty-budget-prepare-only-once', async () => {
  const { owner, open, input, state } = fixture();
  const peer = open('another');
  const pending = owner.prepareOriginalFunding(input);
  await assert.rejects(peer.prepareOriginalFunding(anotherRequest(input)), /RESERVATION_REFUSED/);
  await pending;
  assert.deepEqual(state.calls, ['prepare']);
  assert.equal(state.writes, 1);
  assert.equal(JSON.parse(state.raw).reservations[0].paymentId, 'original');
  await assert.rejects(peer.close(), /CLOSE_UNKNOWN/);
  await owner.close();
});

check('single-original-refuses-submit-after-peer-replaces-the-unresolved-original', async () => {
  const { owner, open, input, observe, state } = fixture();
  await owner.prepareOriginalFunding(input);
  await owner.commitOriginalFunding({});
  observe('SPENT');
  const next = open('another');
  const second = anotherRequest(input);
  await next.prepareOriginalFunding(second);
  const before = state.raw;
  assert.deepEqual(JSON.parse(before).reservations.map(r => r.status), ['SPENT', 'RESERVED']);
  await assert.rejects(owner.submitOriginalFunding({}), /JOURNAL_UNKNOWN/);
  assert.equal(state.raw, before);
  assert.deepEqual(state.calls, ['prepare', 'commit', 'prepare']);
  await assert.rejects(owner.close(), /CLOSE_UNKNOWN/);
  await next.close();
});

check('single-original-unknown-blocks-another-payment-and-request', async () => {
  const { owner, open, input, observe, state } = fixture();
  await owner.prepareOriginalFunding(input);
  observe('UNKNOWN');
  state.day++;
  const next = open('another');
  const second = anotherRequest(input);
  await assert.rejects(next.prepareOriginalFunding(second), /RESERVATION_REFUSED/);
  await assert.rejects(owner.commitOriginalFunding({}), /JOURNAL_UNKNOWN/);
  assert.deepEqual(state.calls, ['prepare']);
  assert.equal(state.writes, 2);
  await assert.rejects(owner.close(), /CLOSE_UNKNOWN/);
  await assert.rejects(next.close(), /CLOSE_UNKNOWN/);
});

check('single-original-retains-the-final-compare-and-swap-after-child-entry', async () => {
  const { owner, input, observe, state } = fixture();
  await owner.prepareOriginalFunding(input);
  await owner.commitOriginalFunding({});
  state.onSubmit = () => observe('UNKNOWN');
  await assert.rejects(owner.submitOriginalFunding({}), /JOURNAL_UNKNOWN/);
  assert.deepEqual(state.calls, ['prepare', 'commit', 'submit']);
  assert.equal(state.writes, 2);
  assert.equal(JSON.parse(state.raw).reservations[0].status, 'UNKNOWN');
  await assert.rejects(owner.submitOriginalFunding({}), /UNAVAILABLE/);
  await assert.rejects(owner.close(), /CLOSE_UNKNOWN/);
});

check('single-original-close-during-budget-read-stops-submit', async () => {
  const { owner, input, state } = fixture();
  await owner.prepareOriginalFunding(input);
  await owner.commitOriginalFunding({});
  let stopped;
  state.onLoad = () => { stopped = assert.rejects(owner.close(), /CLOSE_UNKNOWN/); };
  await assert.rejects(owner.submitOriginalFunding({}), /JOURNAL_UNKNOWN/);
  await stopped;
  assert.deepEqual(state.calls, ['prepare', 'commit']);
  assert.equal(state.writes, 1);
  assert.equal(JSON.parse(state.raw).reservations[0].status, 'RESERVED');
});

check('single-original-clock-before-reservation-day-stops-commit', async () => {
  const { owner, input, state } = fixture();
  await owner.prepareOriginalFunding(input);
  state.day--;
  await assert.rejects(owner.commitOriginalFunding({}), /JOURNAL_UNKNOWN/);
  assert.deepEqual(state.calls, ['prepare']);
  assert.equal(state.writes, 1);
  await assert.rejects(owner.close(), /CLOSE_UNKNOWN/);
});

export const fundingAdmissionCases = Object.freeze(cases);
