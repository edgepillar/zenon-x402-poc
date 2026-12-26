// The public testnet is reset from time to time. The next network has other momentums and none of the old
// coins. Here a buyer and a shop keep their files and go on, as after an update of this repository.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { explainFailure } from '../src/explain-failure.js';
import { readPurchases } from '../src/purchases.js';
import { createZenonFacilitatorScheme } from '../src/zenon-facilitator.js';
import { PUBLIC_TESTNET_EPOCHS } from '../src/zenon/operator-trusted-testnet-profile.js';
import { offerFor, openShop } from '../test-support/in-process-shop.mjs';

const options = { timeout: 60_000 };
const [before, after] = PUBLIC_TESTNET_EPOCHS.slice(-2);
const hashOf = ({ payload }) => payload.transaction.hash;
const purchasesIn = directory => readPurchases(join(directory, 'payments')).map(({ transaction, outcome, reason }) => [transaction, outcome, reason]);

test('a payment that the old network left open does not stop the buyer', options, async t => {
  const old = await openShop(t, { epoch: before, day: '2' }), lost = await old.pay('report'), { directory } = old;
  // The buyer never learned what became of it.
  await old.wallet.finish(lost);
  assert.deepEqual(purchasesIn(directory), [[hashOf(lost), 'open', undefined]]);

  const { node, wallet, pay, settle, verify } = await openShop(t, { epoch: after, day: '2', directory });
  const payment = await pay('report'), receipt = await settle(payment);
  assert.equal(receipt.success, true, receipt.errorMessage);
  await wallet.finish(payment, receipt);
  assert.deepEqual(node.published.map(({ hash }) => hash), [hashOf(payment)]);
  assert.deepEqual(purchasesIn(directory), [[hashOf(lost), 'refused', 'network_changed'], [hashOf(payment), 'paid', undefined]]);
  // The old one may have cost something, so it still counts for a day.
  await assert.rejects(pay('another report'), { code: 'spending_limit' });
  // The shop gives nothing for it, and its owner learns why somebody may still send such payments.
  const { isValid, invalidMessage } = await verify(lost);
  assert.equal(isValid, false);
  assert.match(explainFailure({ code: invalidMessage }), /^The offer of the shop is for another Zenon network/);
  assert.equal((await settle(lost)).success, false);
  assert.equal(node.published.length, 1);
});

test('a payment that succeeded on the old network stays in the list as paid', options, async t => {
  const old = await openShop(t, { epoch: before }), paid = await old.pay('report'), { directory } = old, receipt = await old.settle(paid);
  await old.wallet.finish(paid, receipt);
  // Its reply got lost, so the wallet wants to ask for it once more.
  old.wallet.reopen(paid);
  const { pay } = await openShop(t, { epoch: after, directory }), payment = await pay('report');
  assert.deepEqual(purchasesIn(directory), [[hashOf(paid), 'paid', undefined], [hashOf(payment), 'open', undefined]]);
});

test('an offer for the old network costs nothing, and it does not take a payment out of the wallet', options, async t => {
  const old = await openShop(t, { epoch: before }), lost = await old.pay('report');
  await old.wallet.finish(lost);
  const { node, wallet, openWallet } = await openShop(t, { epoch: after, directory: old.directory });
  // This shop has not been updated yet.
  await assert.rejects(openWallet('new').createPaymentPayload(offerFor('report', before)), error => (
    explainFailure(error) === 'The shop is on another Zenon network than this wallet'
  ));
  assert.deepEqual(await wallet.createPaymentPayload(offerFor('report', before)), lost);
  assert.deepEqual([node.published.length, existsSync(wallet.unfinished(lost))], [0, true]);
});

test('settings from before the reset lead to the lines that have to change', options, async t => {
  const old = await openShop(t, { epoch: before }), payment = await old.pay(), problems = [];
  const { node } = await openShop(t, { epoch: after, directory: old.directory }), name = 'ZENON_CHAIN_PROFILE_NAME', kept = process.env[name];
  const scheme = createZenonFacilitatorScheme({
    environment: old.settings, folder: join(old.directory, 'not-updated'), onProblem: problem => problems.push(problem),
  });
  t.after(() => {
    if (kept === undefined) delete process.env[name];
    else process.env[name] = kept;
  });
  process.env[name] = before.profileName;
  assert.equal((await scheme.settle(payment, payment.accepted)).errorReason, 'unexpected_settle_error');
  assert.deepEqual([problems.length, node.published.length], [1, 0]);
  for (const text of ['no longer exists', `${name}=${after.profileName}`, `EVENT_ID=${after.eventId}`]) assert(problems[0].includes(text), problems[0]);
  // Nobody can solve this one in the settings: this version does not know the network yet.
  for (const other of [after.profileName, 'something else']) {
    process.env[name] = other;
    assert.match(explainFailure({ code: 'operator_trusted_chain_observation_invalid' }), /^The node is on another network/);
  }
});
