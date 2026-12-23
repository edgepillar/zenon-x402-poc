// A node can be far away. Then a payment takes as long as the questions that wait for each other.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { createZenonFacilitator } from '../src/zenon-facilitator.js';
import { openZenonWallet } from '../src/zenon-wallet.js';
import { OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE as zenonChain } from '../src/zenon/operator-trusted-testnet-profile.js';
import { asset, createLab, mnemonic, network } from '../test-support/command-lab.mjs';
import { PAYEE } from '../test-support/workspace.mjs';

const accepted = {
  scheme: 'exact', network, asset, amount: '1', payTo: PAYEE, maxTimeoutSeconds: 60,
  extra: { paymentFlow: 'upfront', poc: true, settlement: 'account-block', zenonChain },
};
const PUBLISH = 'ledger.publishRawTransaction';

async function openShop(t) {
  const lab = await createLab(t), wallet = openZenonWallet({
    limits: { [asset]: {} }, environment: { ...lab.settings, ZENON_MNEMONIC: mnemonic }, folder: join(lab.directory, 'payments'),
  });
  const facilitator = createZenonFacilitator({ environment: lab.settings, folder: join(lab.directory, 'facilitator') });
  return {
    ...lab,
    pay: () => wallet.createPaymentPayload({ x402Version: 2, resource: { url: 'https://shop.example/' }, accepts: [accepted] }, accepted),
    settle: payment => facilitator.settle(payment, accepted),
  };
}

test('a payment waits for the node only seven times before it is published', { timeout: 60_000 }, async t => {
  const { node, pay, settle } = await openShop(t);
  node.answerAfter(() => sleep(100));
  assert.equal((await settle(await pay())).success, true);
  const [buyer, facilitator] = node.rounds();
  assert.deepEqual(buyer.map(({ length }) => length), [4, 1, 4, 1, 1]);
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
  // The facilitator has asked for this payment. Now somebody else publishes it.
  node.call(PUBLISH, [payment.payload.transaction]);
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
