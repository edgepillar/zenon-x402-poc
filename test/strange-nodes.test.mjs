// A node can be broken, or somebody can stand between it and a program. Whatever it answers, nobody may lose
// money by it: a payment that is not on the network never counts as paid, and a good one stays good.
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import test from 'node:test';

import { ZenonTestWallet } from '../src/zenon-test-wallet.js';
import { selectOperatorTrustedExecutionPolicy } from '../src/zenon/operator-trusted-execution-policy-selector.js';
import { createLab, mnemonic } from '../test-support/command-lab.mjs';
import { accepted, offerFor, openShop } from '../test-support/in-process-shop.mjs';
import { createDice } from '../test-support/strange.mjs';

const seed = randomInt(2 ** 31), PUBLISH = 'ledger.publishRawTransaction';
// The buyer is not to blame for the answers of a node, so it never hears that its payment is broken.
const BLAME = /^(invalid_payload|invalid_network|invalid_payment_requirements|invalid_x402_version|unsupported|invalid_exact_zenon_(signature|recipient|asset|amount|intent))/;

/** Lets a part of the answers make no sense. */
function confuse(node, { roll, spoil }, share, isSpared = () => false) {
  node.distort((result, method) => (result instanceof Error || isSpared(method) || roll() > share ? result : spoil(result)));
}

test('no answer of a node makes a payment count that the network does not have', { timeout: 120_000 }, async t => {
  // The facilitator waits only a second for a momentum.
  const { node, wallet, verify, settle } = await openShop(t), dice = createDice(seed);
  const payment = await wallet.createPaymentPayload({ ...offerFor(), accepts: [{ ...accepted, maxTimeoutSeconds: 1 }] });
  let good = 0;
  for (let round = 0; round < 500; round += 1) {
    confuse(node, dice, dice.pick([0.02, 0.1]));
    const { isValid, invalidReason } = await verify(payment);
    if (isValid) good += 1;
    else assert.doesNotMatch(invalidReason, BLAME, `seed ${seed}, check ${round}`);
  }
  assert(good > 50 && good < 450, `${good}`);

  // Now the node takes no block, whatever else it says.
  for (let round = 0; round < 12; round += 1) {
    node.refuse(PUBLISH);
    confuse(node, dice, dice.pick([0.02, 0.1]), method => method === PUBLISH);
    const { success, errorReason } = await settle(payment);
    assert.equal(success, false, `seed ${seed}, settlement ${round}`);
    assert.doesNotMatch(errorReason, BLAME, `seed ${seed}, settlement ${round}`);
  }
  assert.equal(node.published.length, 0);

  // The payment has survived all of this.
  node.refuse(null);
  node.distort();
  assert.deepEqual(await verify(payment), { isValid: true, payer: payment.payload.transaction.address });
  let result;
  do result = await settle(payment); while (result.errorReason === 'settlement_pending');
  assert.deepEqual([result.success, node.published.length], [true, 1]);
});

test('no answer of a node makes the test wallet receive a transfer twice', { timeout: 120_000 }, async t => {
  const { node, settings } = await createLab(t, { empty: true }), { policy, chainProfile } = selectOperatorTrustedExecutionPolicy(settings);
  const wallet = new ZenonTestWallet({ mnemonic, policy, chainProfile, rpcUrl: node.rpcUrl, rpcTimeoutMs: 1_000 }), dice = createDice(seed);
  let failed = 0;
  for (let round = 0; round < 25; round += 1) {
    node.give(wallet.address, '1');
    // A block without a sense would only show that this node refuses it.
    confuse(node, dice, 0.05, method => method.startsWith('embedded.') || method === 'ledger.getFrontierAccountBlock');
    try { await wallet.receive(...(await wallet.status()).waiting.map(({ hash }) => hash)); } catch { failed += 1; }
  }
  node.distort();
  await wallet.receive(...(await wallet.status()).waiting.map(({ hash }) => hash));
  const received = node.published.map(({ fromBlockHash }) => fromBlockHash);
  assert.deepEqual([received.length, new Set(received).size, (await wallet.status()).balance.ZNN], [25, 25, 25n], `seed ${seed}, ${failed} failures`);
});

test('the test wallet also works with a node that does not tell its prices, or tells nonsense', { timeout: 60_000 }, async t => {
  const { node, settings } = await createLab(t, { empty: true }), { policy, chainProfile } = selectOperatorTrustedExecutionPolicy(settings);
  const wallet = new ZenonTestWallet({ mnemonic, policy, chainProfile, rpcUrl: node.rpcUrl });
  const strange = [{}, { nextFusionPrice: 1000 }, { nextFusionPrice: 1000, nextWorkPrice: null }, { nextFusionPrice: 'a lot', nextWorkPrice: -5 }, { nextFusionPrice: 0, nextWorkPrice: 0 }];
  for (const [index, prices] of strange.entries()) {
    node.distort((result, method) => {
      if (method !== 'ledger.getFrontierMomentum') return result;
      const { nextFusionPrice: _, nextWorkPrice: __, ...momentum } = result;
      return { ...momentum, ...prices };
    });
    node.give(wallet.address, '1');
    await wallet.receive(...(await wallet.status()).waiting.map(({ hash }) => hash));
    assert.equal(node.published.length, index + 1, JSON.stringify(prices));
  }
});
