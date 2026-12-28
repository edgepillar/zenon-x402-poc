// When many blocks want into each momentum, Dynamic Plasma raises its prices, up to ten percent with
// each momentum. A block that pays less waits until they fall again.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import * as sdk from 'znn-typescript-sdk';

import { explainFailure } from '../src/explain-failure.js';
import { ZenonTestWallet } from '../src/zenon-test-wallet.js';
import { openZenonWallet } from '../src/zenon-wallet.js';
import { selectOperatorTrustedExecutionPolicy } from '../src/zenon/operator-trusted-execution-policy-selector.js';
import { asset, createLab, mnemonic } from '../test-support/command-lab.mjs';
import { offerFor, openShop } from '../test-support/in-process-shop.mjs';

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

test('a momentum between two transfers of the test wallet stops none of them', options, async t => {
  const { node, settings } = await createLab(t, { empty: true }), { policy, chainProfile } = selectOperatorTrustedExecutionPolicy(settings);
  const [wallet, ...others] = Array.from({ length: 4 }, () => new ZenonTestWallet({ mnemonic: ZenonTestWallet.createMnemonic(), policy, chainProfile, rpcUrl: node.rpcUrl }));
  const receive = async () => wallet.receive(...(await wallet.status()).waiting.map(({ hash }) => hash));
  node.give(wallet.address, '1200000000', sdk.QSR_ZTS.toString());
  node.give(wallet.address, '1000');
  await receive();
  // This is enough for one block at a time.
  await wallet.fuse(1_200_000_000n);
  node.advance(2);
  const before = node.published.length;
  // While the wallet prepares a block, it asks for its last one and then for the newest momentum. The next momentum comes
  // right after that. It has the block before, so the Plasma of that one looks free again. But for the momentum
  // that the new block names, it is still in use.
  let last;
  node.distort((answer, method) => {
    if (method === 'ledger.getFrontierMomentum' && last === 'ledger.getFrontierAccountBlock') node.advance(1);
    last = method;
    return answer;
  });
  await wallet.send(5n, ...others.map(({ address }) => address));
  assert.deepEqual(node.published.slice(before).map(({ toAddress, amount }) => [toAddress, amount]), others.map(({ address }) => [address, '5']));
  assert.equal((await wallet.status()).balance.ZNN, 985n);
});

/** Changes the answers to the first question of each connection for `method`, and counts all of them. */
function changeFirst(node, method, change) {
  let connection = 0, asked = 0;
  node.distort((answer, name) => {
    if (name !== method) return answer;
    asked += 1;
    if (connection === node.connections()) return change(answer, false);
    connection = node.connections();
    return change(answer, true);
  });
  return () => asked;
}
const behind = (answer, momentums) => ({ ...answer, state: 1, targetHeight: answer.currentHeight + momentums });

test('a node that still applies the newest momentum stops nobody', options, async t => {
  // On the public testnet, with 2,000 blocks in each momentum, this happened to three of a hundred connections.
  const { node, settings, pay, verify, settle } = await openShop(t);
  let isApplying = false;
  const countAsked = changeFirst(node, 'stats.syncInfo', (answer, isFirst) => {
    if (isFirst) {
      isApplying = true;
      return behind(answer, 1);
    }
    if (!isApplying) return answer;
    isApplying = false;
    node.advance(1);
    return node.call('stats.syncInfo');
  });
  const payment = await pay();
  assert.equal((await verify(payment)).isValid, true);
  assert.equal((await settle(payment)).success, true);
  assert.equal(node.published.length, 1);
  // What the shop and the buyer asked together with the first question is from before that momentum.
  assert.equal(countAsked(), 3 * node.connections());

  const { policy, chainProfile } = selectOperatorTrustedExecutionPolicy(settings);
  const wallet = new ZenonTestWallet({ mnemonic: ZenonTestWallet.createMnemonic(), policy, chainProfile, rpcUrl: node.rpcUrl });
  assert.equal(typeof (await wallet.status()).balance.ZNN, 'bigint');
  assert.equal(countAsked(), 3 * node.connections() - 1);
});

test('a momentum between two early answers stops nobody', options, async t => {
  const { node, pay, verify, settle } = await openShop(t);
  // A node of another network says the same each time.
  node.distort((answer, method) => (method === 'ledger.getMomentumsByHeight' ? { ...answer, count: 1 } : answer));
  await assert.rejects(pay(), { code: 'operator_trusted_chain_observation_unavailable' });

  const from = node.connections(), countAsked = changeFirst(node, 'ledger.getMomentumsByHeight', (answer, isFirst) => (
    isFirst ? { ...answer, count: answer.count - 1 } : answer
  ));
  const payment = await pay();
  assert.equal((await verify(payment)).isValid, true);
  assert.equal((await settle(payment)).success, true);
  assert.equal(node.published.length, 1);
  assert(countAsked() >= 2 * (node.connections() - from));
});

test('nobody pays through a node that stays behind', options, async t => {
  const { node, pay } = await openShop(t);
  const ALONE = 3; // It has too few peers.
  for (const [momentums, questions, state] of [[1, 10], [3, 10], [4, 1], [1_000, 1], [1, 1, ALONE]]) {
    const countAsked = changeFirst(node, 'stats.syncInfo', answer => ({ ...behind(answer, momentums), ...state && { state } }));
    await assert.rejects(pay(`${momentums} behind`), error => {
      assert.equal(error.code, 'node_not_synchronized');
      assert.match(explainFailure(error), /has not received the newest momentum yet/);
      return true;
    });
    assert.equal(countAsked(), questions);
  }
  assert.equal(node.published.length, 0);
});

test('payments that wait for a momentum hold up nobody else', options, async t => {
  const shop = await openShop(t), { node, settings, directory, verify, settle, waitUntil } = shop, payments = [];
  // More buyers than the facilitator has connections for work.
  for (let accountIndex = 0; accountIndex <= 24; accountIndex += 1) {
    const wallet = openZenonWallet({
      limits: { [asset]: {} }, accountIndex, folder: join(directory, `wallet-${accountIndex}`), environment: { ...settings, ZENON_MNEMONIC: mnemonic },
    });
    payments.push(await wallet.createPaymentPayload(offerFor(`${accountIndex}`)));
  }
  const visitor = payments.pop();
  node.hold(true);
  const settled = Promise.all(payments.map(settle));
  await waitUntil(() => node.published.length === 24);
  assert.equal((await verify(visitor)).isValid, true);
  node.hold(false);
  node.advance(1);
  assert.deepEqual((await settled).map(({ success }) => success), Array(24).fill(true));
});

test('a momentum with a block of another program stops no buyer', options, async t => {
  // The fused Plasma is enough for one block at a time, and an app has just used the account.
  const { node, openWallet, pay, settle } = await openShop(t, { day: '100' });
  node.setBalance(100n);
  node.setPlasma(PAYMENT);
  const other = await openWallet('app').createPaymentPayload(offerFor('app'));
  node.publish(other.payload.transaction);
  // The buyer hears of the newest momentum. Right after that, the next one takes the block of the app. So nothing waits any more,
  // and all Plasma looks free, but not for the momentum that the buyer knows.
  let isFirst = true;
  node.distort((answer, method) => {
    if (method === 'ledger.getFrontierMomentum' && isFirst) {
      isFirst = false;
      node.advance(1);
    }
    return answer;
  });
  const payment = await pay('goods'), receipt = await settle(payment);
  assert.deepEqual([isFirst, receipt.success, receipt.errorMessage], [false, true, undefined]);
});
