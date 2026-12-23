// A node can be far away. Then a payment takes as long as the questions that wait for each other.
import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { network } from '../test-support/command-lab.mjs';
import { openShop } from '../test-support/in-process-shop.mjs';

const PUBLISH = 'ledger.publishRawTransaction';

test('a payment waits for the node only seven times before it is published', { timeout: 60_000 }, async t => {
  const { node, pay, settle } = await openShop(t);
  node.answerAfter(() => sleep(100));
  assert.equal((await settle(await pay())).success, true);
  const [buyer, facilitator] = node.rounds();
  assert.deepEqual(buyer.map(({ length }) => length), [4, 1, 5, 1, 1]);
  assert.deepEqual(facilitator.slice(0, 3).map(({ length }) => length), [9, 2, 1]);
  assert.deepEqual(facilitator[2], [PUBLISH]);
});

test('an early answer counts once, and the next one is newer', { timeout: 60_000 }, async t => {
  const { node, pay, settle, waitUntil } = await openShop(t), payment = await pay();
  let answer;
  const isPublished = new Promise(resolve => { answer = resolve; });
  node.answerAfter(() => isPublished);
  const result = settle(payment);
  await waitUntil(() => node.rounds()[1]?.[0].length === 9);
  // The facilitator has asked for this payment. Now somebody else publishes it, and a momentum comes.
  node.call(PUBLISH, [payment.payload.transaction]);
  node.advance(1);
  answer();
  assert.deepEqual(await result, {
    success: false, transaction: '', network, errorReason: 'invalid_exact_zenon_chain_state', errorMessage: 'payment_already_on_network',
  });
  assert.equal(node.rounds()[1].flat().includes(PUBLISH), false);
});

test('a node that refuses an early question fails the payment by its name', { timeout: 60_000 }, async t => {
  const { node, pay, settle } = await openShop(t);
  node.refuse('stats.syncInfo');
  await assert.rejects(pay(), { code: 'node_health_unavailable' });
  node.refuse(null);
  const payment = await pay();
  for (const [method, reason] of [
    ['stats.syncInfo', 'node_health_unavailable'], ['ledger.getFrontierAccountBlock', 'frontier_lookup_failed'],
  ]) {
    node.refuse(method);
    assert.equal((await settle(payment)).errorMessage, reason);
  }
  node.refuse(null);
  assert.equal((await settle(payment)).success, true);
});
