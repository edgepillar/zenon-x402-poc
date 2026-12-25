// When many blocks want into each momentum, Dynamic Plasma raises its prices, up to ten percent with
// each momentum. A block that pays less waits until they fall again.
import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import * as sdk from 'znn-typescript-sdk';

import { ZenonTestWallet } from '../src/zenon-test-wallet.js';
import { selectOperatorTrustedExecutionPolicy } from '../src/zenon/operator-trusted-execution-policy-selector.js';
import { createLab } from '../test-support/command-lab.mjs';
import { openShop } from '../test-support/in-process-shop.mjs';

const options = { timeout: 60_000 }, PAYMENT = 23_176; // The Plasma of a payment at the lowest price.
const costOf = ({ payload: { transaction: { fusedPlasma, difficulty } } }) => [fusedPlasma, difficulty / 1_500];

test('a wallet pays the prices of a busy network', options, async t => {
  const { node, wallet, pay, settle } = await openShop(t, { day: '100' });
  node.setBalance(100n);
  const buy = async name => {
    const payment = await pay(name), receipt = await settle(payment);
    assert.equal(receipt.success, true, receipt.errorMessage);
    await wallet.finish(payment, receipt);
    return costOf(payment);
  };
  assert.deepEqual(await buy('quiet'), [PAYMENT, 0]);
  // From now on it pays a quarter more, because the prices can still rise.
  node.setPrices(1_200);
  assert.deepEqual(await buy('busy'), [PAYMENT * 1.5, 0]);
  // Plasma that is enough for now needs no proof of work.
  node.setPlasma(28_000);
  assert.deepEqual(await buy('enough'), [28_000, 0]);
  node.setPlasma(27_000);
  assert.deepEqual(await buy('almost enough'), [27_000, (PAYMENT - 18_000) * 1.5]);
  assert.equal(node.published.length, 4);
});

test('a payment for the prices of a moment ago is given up at once', options, async t => {
  const { node, wallet, pay, settle } = await openShop(t), payment = await pay();
  node.setPrices(1_100);
  const receipt = await settle(payment);
  assert.deepEqual([receipt.success, receipt.errorReason], [false, 'invalid_exact_zenon_plasma']);
  await wallet.finish(payment, receipt);
  assert.equal((await settle(await pay())).success, true);
  assert.equal(node.published.length, 1);
});

test('a wallet signs again if the prices rise meanwhile', options, async t => {
  const { node, pay, settle } = await openShop(t);
  let isHigher = false;
  node.answerAfter(async () => {
    if (isHigher || !node.rounds().flat(2).includes('embedded.plasma.getRequiredPoWForAccountBlock')) return;
    isHigher = true;
    node.setPrices(1_100);
  });
  const payment = await pay();
  assert.equal(isHigher, true);
  assert(costOf(payment)[0] > PAYMENT);
  assert.equal((await settle(payment)).success, true);
});

test('after a proof of work, a wallet waits for the new price only once', options, async t => {
  const { node, pay } = await openShop(t);
  node.setPlasma(22_000);
  let isLater = false;
  node.answerAfter(async () => {
    if (!isLater && node.rounds()[0][2]?.length === 5) {
      // The node has said everything that the signature needs, and the proof of work takes longer than a momentum.
      isLater = true;
      node.advance(1);
    }
    await sleep(100);
  });
  const { payload: { transaction: { difficulty, momentumAcknowledged } } } = await pay();
  assert(difficulty > 0);
  assert(momentumAcknowledged.height < node.checkpoint().height);
  assert.deepEqual(node.rounds()[0].map(({ length }) => length), [4, 1, 5, 5]);
});

test('the test wallet pays them too', options, async t => {
  const { node, settings } = await createLab(t, { empty: true }), { policy, chainProfile } = selectOperatorTrustedExecutionPolicy(settings);
  const wallet = new ZenonTestWallet({ mnemonic: ZenonTestWallet.createMnemonic(), policy, chainProfile, rpcUrl: node.rpcUrl });
  const receive = async () => wallet.receive(...(await wallet.status()).waiting.map(({ hash }) => hash));
  node.setPrices(1_500);
  node.give(wallet.address, '2000000000', sdk.QSR_ZTS.toString());
  await receive();
  await wallet.fuse(2_000_000_000n);
  node.give(wallet.address, '7');
  await receive();
  assert.deepEqual(node.published.map(({ difficulty }) => difficulty > 0), [true, true, false]);
  assert.equal((await wallet.status()).balance.ZNN, 7n);
});
