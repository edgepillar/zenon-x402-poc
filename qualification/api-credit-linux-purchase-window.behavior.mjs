// Standalone DATA process. Capture a controlled clock in the fixed product
// before loading the operator and in-memory application fixtures.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Keep the provider and the close owners on their original clocks.
const clockUrl = 'data:text/javascript,' + encodeURIComponent(`
  import { performance as real } from 'node:perf_hooks';
  import * as timers from 'node:timers';
  export const clock = {};
  export const performance = { now: () => clock.active ? clock.ms : real.now() };
  export const setTimeout = (wake, ms) => clock.active ? clock.arm(wake, ms) : timers.setTimeout(wake, ms);
  export const clearTimeout = timer => clock.active ? clock.cancel(timer) : timers.clearTimeout(timer);
`);
const { clock } = await import(clockUrl);
const pacingUrl = new URL('../src/api-credit-service-pacing.js', import.meta.url);
const hooks = registerHooks({
  resolve(name, context, next) {
    if (context.parentURL === pacingUrl.href && (name === 'node:perf_hooks' || name === 'node:timers')) {
      return { url: clockUrl, shortCircuit: true };
    }
    return next(name, context);
  },
});

let now;
const original = Date.now;
Date.now = () => {
  if (now instanceof Error) throw now;
  return now;
};
const product = await import('../src/zenon/sdk105-api-credit-product-profile.js')
  .finally(() => { Date.now = original; hooks.deregister(); });
const { apiCreditOperatorDataFixtures: operators, closeApiCreditOperatorDataFixtures } =
  await import('./api-credit-operator.behavior.mjs');
const { purchasedGrantHandoffFixture } = await import('./purchased-grant-handoff.fixture.mjs');
const { purchaseExpectationFixture } = await import('./api-credit-purchase-expectation.fixture.mjs');
const { isApiCreditPublicProfileRefusal } = await import('../src/api-credit-operator-result.js');
const { decodeNonDpApiCreditOperatorBootstrap } = await import('../src/api-credit-operator-bootstrap.js');
const { canonicalJson } = await import('../src/canonical.js');
const { encodeBuyerApiCreditCommand } = await import('../src/buyer-original-funding-command.js');
const { matchesBuyerApiCreditServiceRefusal } = await import('../src/buyer-original-funding-command-session.js');
const { firstServiceRecoveryProfile } = await import('./api-credit-recorded-result.fixture.mjs');
const recovery = await import('../src/api-credit-prepare-service-recovery.js');
const checks = [], owned = [];
function check(id, run) { checks.push({ id, run }); }

const expiresAt = 2_000_000_010_000;
// The fixed contract needs 100 starts. The 65th needs a full second
// after the first completion, and the absolute deadline is exclusive.
const lastFundingMs = expiresAt - 1_001;
const refused = /SDK105_API_CREDIT_PRODUCT_INPUT/;
function buyer(options = {}) {
  const f = purchasedGrantHandoffFixture(options);
  owned.push(f);
  assert.equal(f.purchase.expiresAt, expiresAt);
  f.root = product.bindSdk105ApiCreditProductLifecycle(f.root, f.r.profile);
  now = lastFundingMs;
  return f;
}

check('a coherent expired offer stops before credentials without proving a changed public offer', async () => {
  const op = operators.declaredOperator();
  now = expiresAt;
  const result = await op.start();
  assert.equal(result.status, 'BOOTSTRAP_REFUSED');
  assert.equal(result.publicProfileAdmission, 'ACCEPTED');
  assert.equal(isApiCreditPublicProfileRefusal(result), false);
  assert.deepEqual(op.trace, ['profile', 'inputs-close']);
  assert.equal(op.profile.every(b => b === 0), true);
});

check('the buyer uses each matched absolute expiry without renewing the original offer', async () => {
  now = expiresAt;
  for (const delta of [-1, 0, 1, 999, 1_000, 1_001]) {
    const offer = purchaseExpectationFixture(e => { e.terms.expiresAt = now + delta; });
    const op = operators.declaredOperator({ edit: d => {
      d.purchaseExpectationJson = offer.purchaseExpectationJson;
      d.paymentRequiredHeader = offer.paymentRequiredHeader;
    } });
    const result = await op.start();
    assert.equal(result.publicProfileAdmission, 'ACCEPTED');
    const eligible = delta > 1_000;
    assert.equal(result.status, eligible ? 'CLOSED' : 'BOOTSTRAP_REFUSED');
    assert.equal(result.credentialReadEntered, eligible);
    assert.equal(op.calls.session, eligible ? 1 : 0);
    if (!eligible) assert.deepEqual(op.trace, ['profile', 'inputs-close']);
  }
});

const fundingStops = [['expiry', expiresAt], ['loss of the service window', lastFundingMs + 1]];
for (const [reason, stopAt] of fundingStops) {
  check(reason + ' while reading the credential clears it before the key lease', async () => {
    now = lastFundingMs;
    const op = operators.declaredOperator({ readCredential: async r => {
      now = stopAt;
      return r.credential;
    } });
    const result = await op.start();
    assert.equal(result.status, 'BOOTSTRAP_REFUSED');
    assert.deepEqual(op.trace, ['profile', 'credential', 'inputs-close']);
    assert.equal(op.credential.every(b => b === 0), true);
  });

  check(reason + ' during key acquisition closes the known key and withholds the session', async () => {
    now = lastFundingMs;
    const op = operators.declaredOperator({ createKey: async r => {
      now = stopAt;
      return r.key;
    } });
    const result = await op.start();
    assert.equal(result.status, 'CLOSE_UNKNOWN');
    assert.equal(op.calls.keyStop, 1);
    assert.equal(op.calls.session + op.calls.host, 0);
    assert.equal(op.keyClosed, true);
  });

  check(reason + ' during custody readback stops at the inner binding and keeps the claimed operation held', async () => {
    const f = buyer({ read: s => {
      if (s.reads === 2) now = stopAt;
      return s.raw;
    } });
    await f.prepare();
    await f.commit();
    const retained = f.raw;
    await assert.rejects(f.submit());
    const state = f.root.inspect().grantQueryRecovery;
    assert.equal(state.submissionClaimed, true);
    assert.equal(state.phase, 'HELD');
    assert.equal(f.raw, retained);
    assert.equal(f.h.counts.funding, 0);
  });
}

for (const nonDp of [false, true]) {
  const mode = nonDp ? 'non-DP' : 'DP';
  for (const [reason, stopAt] of fundingStops) {
    check(mode + ' refuses at ' + reason + ' before recovery claim or spending, including after clock rollback', async () => {
      const f = buyer({ nonDp });
      now = stopAt;
      await assert.rejects(f.prepare(), refused);
      now = lastFundingMs;
      await assert.rejects(f.prepare(), refused);
      assert.equal(f.root.inspect().grantQueryRecovery.prepareClaimed, false);
      assert.equal(f.h.raw(), null);
      assert.equal(f.h.counts.prepares, 0);
    });

    check(mode + ' retains an existing checkpoint at ' + reason + ' but withholds the first funding post', async () => {
      const f = buyer({ nonDp });
      await f.prepare();
      now = stopAt;
      await f.commit();
      assert.equal(f.retains, 1);
      const retained = f.raw, spending = f.h.raw();
      assert.ok(retained && spending);
      await assert.rejects(f.submit(), refused);
      now = lastFundingMs;
      await assert.rejects(f.submit(), refused);
      assert.equal(f.root.inspect().grantQueryRecovery.submissionClaimed, false);
      assert.equal(f.raw, retained);
      assert.equal(f.h.raw(), spending);
      assert.equal(f.h.counts.funding + f.queries, 0);
    });
  }

  check(mode + ' admits the final millisecond and keeps exact recorded replay readable after expiry', async () => {
    const f = buyer({ nonDp });
    await f.fund();
    now = expiresAt - 1;
    assert.throws(() => product.requireCurrentSdk105ApiCreditPurchase(f.r.profile));
    await f.handoff();
    const first = await f.root.submitOriginal(f.r.request());
    now = expiresAt + 1;
    const replay = await f.root.replayOriginal(f.r.request());
    assert.equal(replay.replayed, true);
    assert.equal(replay.responseJson, first.responseJson);
    assert.deepEqual([f.h.counts.prepares, f.h.counts.funding, f.queries, f.r.submissions], [1, 1, 1, 1]);
  });

  check(mode + ' rechecks the purchase after a service miss and keeps recorded results readable', async () => {
    const f = buyer({ nonDp });
    await f.fund();
    await f.handoff();
    const first = f.r.request('first'), response = await f.root.submitOriginal(first);
    const before = JSON.stringify(f.h.model.exportState()), spending = f.h.raw();
    f.r.onRead = (row, key) => {
      if (key.requestId === 'second') now = expiresAt;
      return row;
    };
    await assert.rejects(f.root.submitOriginal(f.r.request('second')));
    assert.equal(now, expiresAt);
    f.r.onRead = null;
    now--;
    await assert.rejects(f.root.submitOriginal(f.r.request('third')));
    assert.equal(f.root.inspect().held, false);
    assert.equal(f.root.inspect().recordedServiceResults.submissionCallbacksEntered, 1);
    for (const read of [f.root.submitOriginal, f.root.replayOriginal]) {
      const replay = await read(first);
      assert.equal(replay.replayed, true);
      assert.equal(replay.newDispatchRequested, false);
      assert.equal(replay.responseJson, response.responseJson);
    }
    assert.equal(JSON.stringify(f.h.model.exportState()), before);
    assert.equal(f.h.raw(), spending);
    assert.deepEqual([f.h.counts.funding, f.queries, f.r.submissions, f.r.reserves, f.r.begins, f.r.completes],
      [1, 1, 1, 1, 1, 1]);
    await f.root.close();
  });

  check(mode + ' retains an already admitted response when the purchase expires during execution', async () => {
    const f = buyer({ nonDp });
    await f.fund();
    await f.handoff();
    f.r.onSubmit = () => { now = expiresAt; };
    const first = f.r.request('last'), result = await f.root.submitOriginal(first);
    assert.equal(result.replayed, false);
    assert.equal(now, expiresAt);
    await assert.rejects(f.root.submitOriginal(f.r.request('late')));
    const replay = await f.root.replayOriginal(first);
    assert.equal(replay.responseJson, result.responseJson);
    assert.deepEqual([f.r.submissions, f.r.reserves, f.r.begins, f.r.completes], [1, 1, 1, 1]);
  });
}

check('an unreliable service clock blocks new work across bindings without suppressing history', async () => {
  for (const invalid of [expiresAt - 2, NaN, new Error('declared clock failure')]) {
    const f = buyer({ nonDp: true });
    await f.fund();
    await f.handoff();
    now = expiresAt - 1;
    const input = f.r.request(), first = await f.root.submitOriginal(input);
    now = invalid;
    await assert.rejects(f.root.submitOriginal(f.r.request('different')));
    now = expiresAt - 1;
    const rebound = f.r.bind();
    try {
      await assert.rejects(rebound.submitOriginal(f.r.request('late')));
      const replay = await rebound.submitOriginal(input);
      assert.equal(replay.replayed, true);
      assert.equal(replay.responseJson, first.responseJson);
      assert.equal(f.r.submissions, 1);
    } finally { await rebound.close(); }
  }
});

async function fullReaderWindow(nonDp) {
  const f = buyer({ nonDp });
  await f.fund();
  await f.handoff();
  const { r } = f, second = r.bind();
  const alarms = [], starts = [];
  clock.active = true;
  clock.ms = 0;
  clock.arm = (wake, ms) => {
    const timer = { wake, ms, cancelled: false };
    alarms.push(timer);
    return timer;
  };
  clock.cancel = timer => { timer.cancelled = true; };
  r.onSubmit = () => {
    starts.push(clock.ms);
    if (starts.length === 1) clock.ms += 25;
  };
  const first = r.request('item.1');
  for (let i = 1; i <= 64; i++) {
    const reader = i % 2 ? r.root : second;
    await reader.submitOriginal(r.request('item.' + i));
  }
  const next = r.bind();
  for (const read of [second.replayOriginal, next.submitOriginal]) {
    assert.equal((await read(first)).replayed, true);
  }
  assert.deepEqual([r.starts, r.reads, alarms.length], [64, 130, 0]);
  return { f, r, first, next, alarms, starts };
}

for (const [mode, nonDp] of [['DP', false], ['non-DP', true]]) {
  check(mode + ' shares the service window across 100 direct calls and a new reader', async () => {
    const { f, r, next, first, alarms, starts } = await fullReaderWindow(nonDp);
    clock.ms += 250.5;
    const input = r.request('item.65'), call = next.submitOriginal(input);
    input.requestId = 'changed.after.admission';
    assert.equal(alarms.length, 1);
    assert.equal(alarms[0].ms, 751);
    assert.deepEqual([r.starts, r.reads], [64, 130]);
    await assert.rejects(r.root.submitOriginal(r.request('overlap')), { code: 'INPUT_OR_UNAVAILABLE' });
    clock.ms += alarms[0].ms;
    alarms[0].wake();
    const result = await call;
    assert.equal(result.requestId, 'item.65');
    assert.equal(result.replayed, false);
    for (let i = 66; i <= 100; i++) await r.root.submitOriginal(r.request('item.' + i));
    assert.equal((await next.replayOriginal(first)).replayed, true);
    assert.deepEqual([f.h.counts.funding, f.queries, r.starts, r.completes, alarms.length], [1, 1, 100, 100, 1]);
    assert.equal(starts[64], 1026.5);
    assert.equal(f.h.model.getGrant(f.h.grant.grantId).consumedUnits, 100);
  });
}

check('a full window already elapsed before reader entry needs no second wait', async () => {
  const { r, next, alarms } = await fullReaderWindow(false);
  clock.ms += 1000;
  const call = next.submitOriginal(r.request('item.65'));
  assert.equal(alarms.length, 0);
  assert.equal((await call).replayed, false);
  assert.equal(r.starts, 65);
});

for (const mode of ['ready', 'still early', 'close', 'expiry', 'new record', 'invalid clock']) {
  check('reader correction rechecks ' + mode + ' before dispatch', async () => {
    const { f, r, next, first, alarms, starts } = await fullReaderWindow(true);
    const input = r.request('item.65'), pending = next.submitOriginal(input);
    const elapsed = mode === 'ready' ? 995 : 999.5;
    clock.ms += elapsed;
    alarms[0].wake();
    await Promise.resolve();
    assert.deepEqual(alarms.map(a => a.ms), [1001, Math.ceil(1000 - elapsed)]);
    assert.deepEqual([r.reads, r.starts, r.reserves], [130, 64, 64]);
    if (mode === 'close') {
      const closing = r.root.close();
      await assert.rejects(pending);
      await closing;
      assert.equal(alarms[1].cancelled, true);
      alarms[1].wake();
      assert.equal(r.reads, 130);
    } else {
      if (mode === 'expiry') now = expiresAt;
      if (mode === 'new record') r.records.set(input.requestId,
        r.recordForPayment(input, f.h.packet.expectedPins.binding.paymentHash));
      clock.ms += mode === 'invalid clock' ? NaN : mode === 'still early' ? 0.25 : 1000 - elapsed;
      alarms[1].wake();
      await Promise.resolve();
      assert.equal(alarms.length, 2);
      if (mode === 'ready' || mode === 'new record') {
        assert.equal((await pending).replayed, mode === 'new record');
        if (mode === 'ready') assert.equal(starts[64], 1025);
      } else {
        await assert.rejects(pending, { code: 'SERVICE_WINDOW_CLOSED' });
      }
      assert.equal((await next.replayOriginal(first)).replayed, true);
    }
    const calls = mode === 'ready' ? 65 : 64;
    assert.deepEqual([r.submissions, r.reserves, r.completes, alarms.length], [calls, calls, calls, 2]);
  });
}

for (const mode of ['expiry', 'early wake', 'close', 'changed transport', 'new record']) {
  check('reader wait rechecks ' + mode + ' before service entry', async () => {
    const { f, r, next, first, alarms } = await fullReaderWindow(true);
    const input = r.request('item.65'), pending = next.submitOriginal(input);
    assert.equal(alarms.length, 1);
    const alarm = alarms[0];
    assert.equal(alarm.ms, 1001);
    if (mode === 'close') {
      const closing = r.root.close();
      await assert.rejects(pending);
      await closing;
      assert.equal(alarm.cancelled, true);
      assert.equal(r.reads, 130);
    } else {
      if (mode === 'expiry') now = expiresAt;
      if (mode === 'changed transport') r.starts++;
      if (mode === 'new record') r.records.set(input.requestId,
        r.recordForPayment(input, f.h.packet.expectedPins.binding.paymentHash));
      clock.ms += mode === 'early wake' ? 994.99 : alarm.ms;
      alarm.wake();
      if (mode === 'new record') assert.equal((await pending).replayed, true);
      else await assert.rejects(pending, { code: mode === 'changed transport' ? 'UNKNOWN' : 'SERVICE_WINDOW_CLOSED' });
      if (mode === 'changed transport') {
        assert.equal(next.inspect().recordedServiceResults.held, true);
        assert.equal(r.reads, 130);
      } else assert.equal((await next.replayOriginal(first)).replayed, true);
    }
    assert.deepEqual([r.submissions, r.reserves, r.completes, alarms.length], [64, 64, 64, 1]);
  });
}

async function runQueuedServices({ afterEntry = false, inspect = false, prior = 64 } = {}) {
  const f = buyer({ nonDp: true }), h = f.h;
  if (afterEntry) {
    f.r.onSubmit = input => {
      if (input.requestId === 'item.' + (prior + 1)) {
        now = expiresAt;
        // A matching label from a started submission cannot prove a refusal.
        throw Object.assign(new TypeError('API_CREDIT_SERVICE_RESULT_SERVICE_WINDOW_CLOSED'),
          { code: 'SERVICE_WINDOW_CLOSED' });
      }
    };
  }
  const d = operators.publicData();
  const funding = d.configuration.fundingOptions;
  funding.expectedPublicKey = funding.materialOptions.publicKey;
  delete funding.materialOptions;
  delete funding.materialWaitMs;
  const selection = decodeNonDpApiCreditOperatorBootstrap(canonicalJson(d));
  try {
    h.root = f.root;
    const session = await h.open(undefined, selection.limits);
    const submitted = [];
    const send = (id, operation, input = {}) => {
      const line = encodeBuyerApiCreditCommand({ version: 1, id, operation, input });
      if (operation === 'submitService') submitted.push(line);
      h.input.write(line);
    };
    h.onWrite = (reply, done) => {
      if (reply.operation === 'prepare') send('commit', 'commit', {
        expectedPins: h.packet.expectedPins, originalGrantQueryProfile: f.d.text,
      });
      if (reply.operation === 'commit') send('fund', 'submitFunding', { expectedPins: h.packet.expectedPins });
      if (reply.operation === 'submitFunding') send('handoff', 'handoff', h.handoff());
      if (reply.operation === 'handoff') {
        for (let i = 1; i <= 100; i++) {
          if (inspect && i === prior + 1) send('status', 'inspect');
          send('s.' + i, 'submitService', f.r.request('item.' + i));
        }
        send('close', 'close');
      }
      if (!afterEntry && reply.id === (prior ? 's.' + prior : 'handoff')) now = expiresAt;
      done();
    };
    send('prepare', 'prepare', h.f.input);
    await assert.rejects(session.run(), /run_unknown/);
    const state = session.inspect();
    assert.equal(state.held, true);
    assert.equal(now, expiresAt);
    assert.equal(state.outputOutcomeUnknown, afterEntry);
    assert.equal(state.fundingOutcomeUnknown, false);
    if (afterEntry) assert.equal(state.serviceUncertainty, 'SUBMISSION');
    else assert.equal(Object.hasOwn(state, 'serviceUncertainty'), false);
    assert.equal(state.currentOwnersClosed, !afterEntry);
    assert.equal(session.retainedResult().id, inspect ? 'status' : 's.' + prior);
    assert.equal(session.retainedResult().writeCallbackCompleted, true);
    assert.deepEqual([h.counts.funding, h.counts.grants, f.queries, f.r.submissions, f.r.completes, h.replies.length],
      [1, 1, 1, prior + Number(afterEntry), prior, 4 + prior + Number(inspect)]);
    const grant = h.model.getGrant(h.grant.grantId);
    assert.deepEqual([grant.availableUnits, grant.heldUnits, grant.consumedUnits],
      [100 - prior - Number(afterEntry), Number(afterEntry), prior]);
    const profile = firstServiceRecoveryProfile(h.handoff(), JSON.parse(submitted[0]).input);
    const issued = submitted.slice(0, state.commands - 4 - Number(inspect)).join('');
    const completed = h.replies.filter(row => row.operation === 'submitService').map(row => canonicalJson(row) + '\n').join('');
    const all = recovery.prepareApiCreditStoppedServiceRecoveryInputs(profile, issued, completed);
    const rows = JSON.parse(all.serviceSelectionText).requests;
    assert.equal(rows.length, prior + 1);
    assert.equal(rows.at(-1).resultCode, null);
    assert.equal(matchesBuyerApiCreditServiceRefusal(session.retainedResult(), canonicalJson(h.handoff()), issued, completed),
      !afterEntry && prior > 0);
    const select = () => recovery.prepareApiCreditRefusedServiceRecoveryInputs(
      profile, issued, completed, session.retainedResult());
    if (afterEntry || !prior) {
      assert.throws(select, { message: 'API_CREDIT_SERVICE_RECOVERY_INPUTS_UNAVAILABLE' });
    } else {
      const pair = select();
      assert.equal(pair.refusedCommand.serviceCommandNumber, prior + 1);
      assert.deepEqual(JSON.parse(pair.serviceSelectionText).requests, rows.slice(0, prior));
      assert.equal(JSON.parse(pair.recordedHistoryText).requests.length, prior);
    }
  } finally { selection.release(); }
}
check('the fixed buyer stops at the 65th service request without reporting an uncertain dispatch',
  () => runQueuedServices());
check('an interrupted 65th submission remains uncertain even if the purchase just expired',
  () => runQueuedServices({ afterEntry: true }));
check('an inspection before the deadline refusal preserves all 64 completed requests',
  () => runQueuedServices({ inspect: true }));
check('an inspection cannot turn an interrupted submission into a deadline refusal',
  () => runQueuedServices({ afterEntry: true, inspect: true }));
check('an inspection alone cannot stand in for a completed service reply',
  () => runQueuedServices({ prior: 0, inspect: true }));


check('clock rollback before expiry cannot reopen the same purchase through a second binding', async () => {
  const f = buyer();
  await f.prepare();
  await f.commit();
  now--;
  await assert.rejects(f.submit(), refused);
  now++;
  await assert.rejects(f.r.root.submitOriginalFunding({ expectedPins: f.h.packet.expectedPins }), refused);
  assert.equal(f.h.counts.funding, 0);
});

check('invalid clock readings retire only the selected profile without coercion or an override', () => {
  let called = false;
  for (const invalid of [-1, -0, NaN, 0.5, '1', 1n, { valueOf() { called = true; } }, new Error('clock')]) {
    const { profile } = buyer().r;
    const requireCurrent = product.requireCurrentSdk105ApiCreditPurchase;
    assert.throws(() => requireCurrent({ ...profile }));
    assert.throws(() => requireCurrent(profile, 1));
    requireCurrent(profile);
    now = invalid;
    assert.throws(() => requireCurrent(profile));
    now = lastFundingMs;
    assert.throws(() => requireCurrent(profile));
  }
  assert.equal(called, false);
});

const cases = [];
for (const { id, run } of checks) {
  try {
    await run();
    cases.push({ id, status: 'PASS' });
  } catch {
    cases.push({ id, status: 'FAIL' });
  } finally {
    while (owned.length) await owned.pop().cleanup();
    clock.active = false;
  }
}
await closeApiCreditOperatorDataFixtures();
const failed = cases.filter(c => c.status !== 'PASS').length;
console.log(JSON.stringify({ qualification: 'G1_BUYER_PURCHASE_WINDOW_DATA', passed: cases.length - failed, failed, cases,
  nativeExecutions: 0, SDK: 0, SQLite: 0, keys: 0, signatures: 0, sockets: 0, nonceSearches: 0,
  nodeChildren: 0, actualPrepare: 0, payouts: 0, syntheticClock: true, nativeAcceptance: 'NOT_ESTABLISHED' }));
if (failed) process.exitCode = 1;
