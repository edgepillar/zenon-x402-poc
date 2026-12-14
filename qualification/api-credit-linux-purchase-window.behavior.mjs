// Standalone DATA process. Capture a controlled clock in the fixed product
// before loading the operator and in-memory application fixtures.
import assert from 'node:assert/strict';

let now;
const original = Date.now;
Date.now = () => {
  if (now instanceof Error) throw now;
  return now;
};
const product = await import('../src/zenon/sdk105-api-credit-product-profile.js')
  .finally(() => { Date.now = original; });
const { apiCreditOperatorDataFixtures: operators, closeApiCreditOperatorDataFixtures } =
  await import('./api-credit-operator.behavior.mjs');
const { purchasedGrantHandoffFixture } = await import('./purchased-grant-handoff.fixture.mjs');
const { purchaseExpectationFixture } = await import('./api-credit-purchase-expectation.fixture.mjs');
const { isApiCreditPublicProfileRefusal } = await import('../src/api-credit-operator-result.js');
const checks = [], owned = [];
function check(id, run) { checks.push({ id, run }); }

const expiresAt = 2_000_000_010_000;
const refused = /SDK105_API_CREDIT_PRODUCT_INPUT/;
function buyer(options = {}) {
  const f = purchasedGrantHandoffFixture(options);
  owned.push(f);
  assert.equal(f.purchase.expiresAt, expiresAt);
  f.root = product.bindSdk105ApiCreditProductLifecycle(f.root, f.r.profile);
  now = expiresAt - 1;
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
  for (const delta of [-1, 1]) {
    const offer = purchaseExpectationFixture(e => { e.terms.expiresAt = now + delta; });
    const op = operators.declaredOperator({ edit: d => {
      d.purchaseExpectationJson = offer.purchaseExpectationJson;
      d.paymentRequiredHeader = offer.paymentRequiredHeader;
    } });
    const result = await op.start();
    assert.equal(result.publicProfileAdmission, 'ACCEPTED');
    assert.equal(result.status, delta > 0 ? 'CLOSED' : 'BOOTSTRAP_REFUSED');
    assert.equal(result.credentialReadEntered, delta > 0);
    assert.equal(op.calls.session, delta > 0 ? 1 : 0);
  }
});

check('expiry while reading the credential clears it before the key lease', async () => {
  now = expiresAt - 1;
  const op = operators.declaredOperator({ readCredential: async r => {
    now = expiresAt;
    return r.credential;
  } });
  const result = await op.start();
  assert.equal(result.status, 'BOOTSTRAP_REFUSED');
  assert.deepEqual(op.trace, ['profile', 'credential', 'inputs-close']);
  assert.equal(op.credential.every(b => b === 0), true);
});

check('expiry during key acquisition closes the known key and withholds the session', async () => {
  now = expiresAt - 1;
  const op = operators.declaredOperator({ createKey: async r => {
    now = expiresAt;
    return r.key;
  } });
  const result = await op.start();
  assert.equal(result.status, 'CLOSE_UNKNOWN');
  assert.equal(op.calls.keyStop, 1);
  assert.equal(op.calls.session + op.calls.host, 0);
  assert.equal(op.keyClosed, true);
});

for (const nonDp of [false, true]) {
  const mode = nonDp ? 'non-DP' : 'DP';
  check(mode + ' refuses at expiry before recovery claim or spending, including after clock rollback', async () => {
    const f = buyer({ nonDp });
    now = expiresAt;
    await assert.rejects(f.prepare(), refused);
    now--;
    await assert.rejects(f.prepare(), refused);
    assert.equal(f.root.inspect().grantQueryRecovery.prepareClaimed, false);
    assert.equal(f.h.raw(), null);
    assert.equal(f.h.counts.prepares, 0);
  });

  check(mode + ' retains an existing checkpoint at expiry but withholds the first funding post', async () => {
    const f = buyer({ nonDp });
    await f.prepare();
    now = expiresAt;
    await f.commit();
    assert.equal(f.retains, 1);
    const retained = f.raw, spending = f.h.raw();
    assert.ok(retained && spending);
    await assert.rejects(f.submit(), refused);
    now--;
    await assert.rejects(f.submit(), refused);
    assert.equal(f.root.inspect().grantQueryRecovery.submissionClaimed, false);
    assert.equal(f.raw, retained);
    assert.equal(f.h.raw(), spending);
    assert.equal(f.h.counts.funding + f.queries, 0);
  });

  check(mode + ' admits the final millisecond and keeps exact recorded replay readable after expiry', async () => {
    const f = buyer({ nonDp });
    await f.fund();
    await f.handoff();
    const first = await f.root.submitOriginal(f.r.request());
    now = expiresAt + 1;
    const replay = await f.root.replayOriginal(f.r.request());
    assert.equal(replay.replayed, true);
    assert.equal(replay.responseJson, first.responseJson);
    assert.deepEqual([f.h.counts.prepares, f.h.counts.funding, f.queries, f.r.submissions], [1, 1, 1, 1]);
  });
}

check('expiry during custody readback stops at the inner binding and keeps the claimed operation held', async () => {
  const f = buyer({ read: s => {
    if (s.reads === 2) now = expiresAt;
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
    now = expiresAt - 1;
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
  }
}
await closeApiCreditOperatorDataFixtures();
const failed = cases.filter(c => c.status !== 'PASS').length;
console.log(JSON.stringify({ qualification: 'G1_BUYER_PURCHASE_WINDOW_DATA', passed: cases.length - failed, failed, cases,
  nativeExecutions: 0, SDK: 0, SQLite: 0, keys: 0, signatures: 0, sockets: 0, nonceSearches: 0,
  nodeChildren: 0, actualPrepare: 0, payouts: 0, syntheticClock: true, nativeAcceptance: 'NOT_ESTABLISHED' }));
if (failed) process.exitCode = 1;
