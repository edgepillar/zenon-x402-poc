// The network can replace its newest momentums, for example if two pillars made one at the same time. So a
// careful shop waits for more than one confirmation. Nobody may lose their money because of that.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';

import { createZenonFacilitatorScheme } from '../src/zenon-facilitator.js';
import { accepted, offerFor, openShop } from '../test-support/in-process-shop.mjs';

const CONFIRMATIONS = 3, options = { timeout: 60_000 };
const offer = { ...accepted, maxTimeoutSeconds: 3, extra: { ...accepted.extra, minimumMomentumConfirmations: CONFIRMATIONS } };

/** A payment with one confirmation, and the momentum before that one. */
async function payOnce(t) {
  const { node, wallet, openWallet, settings, directory } = await openShop(t);
  const openFacilitator = () => createZenonFacilitatorScheme({ environment: settings, folder: join(directory, 'careful') });
  const payment = await wallet.createPaymentPayload({ x402Version: 2, resource: { url: 'https://shop.example/' }, accepts: [offer] }, offer);
  const settle = () => openFacilitator().settle(payment, offer), before = node.checkpoint().height;
  assert.equal((await settle()).errorReason, 'settlement_pending');
  return { node, wallet, openWallet, payment, settle, before };
}

for (const [name, loses] of [['another momentum has the payment', false], ['the payment gets lost with its momentum', true]]) {
  test(`${name}, and the shop still delivers once`, options, async t => {
    const { node, wallet, payment, settle, before } = await payOnce(t);
    node.advance(CONFIRMATIONS - 2);
    node.fork(before, { loses });
    assert.equal(node.published.length, loses ? 0 : 1);
    assert.equal((await settle()).errorReason, 'settlement_pending');
    assert.equal(node.published.length, 1);
    await wallet.finish(payment, { success: false, errorReason: 'settlement_pending' });
    assert.notEqual(wallet.unfinished(payment), null);
    node.advance(CONFIRMATIONS);
    assert.equal((await settle()).success, true);
    assert.equal((await settle()).errorReason, 'duplicate_settlement');
    assert.deepEqual(node.published.map(({ hash }) => hash), [payment.payload.transaction.hash]);
  });
}

test('the confirmations count from the new momentum', options, async t => {
  const { node, settle, before } = await payOnce(t);
  node.advance(CONFIRMATIONS - 2);
  assert.equal((await settle()).errorReason, 'settlement_pending');
  // The new chain has the payment later. It needs all of its confirmations there.
  node.fork(before, { loses: true });
  assert.equal((await settle()).errorReason, 'settlement_pending');
  node.advance(CONFIRMATIONS - 2);
  assert.equal((await settle()).errorReason, 'settlement_pending');
  node.advance(1);
  assert.equal((await settle()).success, true);
});

test('another block of the buyer can take the place, and then the shop does not deliver', options, async t => {
  const { node, wallet, openWallet, payment, settle, before } = await payOnce(t);
  node.fork(before, { loses: true });
  // The buyer pays somebody else with the same coins.
  node.publish((await openWallet('another-program').createPaymentPayload(offerFor('other'))).payload.transaction);
  node.advance(CONFIRMATIONS);
  const receipt = await settle();
  assert.equal(receipt.success, false);
  await wallet.finish(payment, receipt);
  assert.equal(wallet.unfinished(payment), null);
  assert.equal(wallet.isReplaced(payment), true);
});
