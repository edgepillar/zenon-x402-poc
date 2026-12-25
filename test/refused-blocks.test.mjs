// A node checks each block that it gets, and the synthetic one does it with the same words. The script
// scripts/compare-synthetic-node.mjs sends the same blocks to the public testnet.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import * as sdk from 'znn-typescript-sdk';

import { createZenonFacilitatorScheme } from '../src/zenon-facilitator.js';
import { OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE as chainProfile } from '../src/zenon/operator-trusted-testnet-profile.js';
import { createLab, mnemonic } from '../test-support/command-lab.mjs';
import { accepted, openShop } from '../test-support/in-process-shop.mjs';
import { refusedBlocks, signBlock } from '../test-support/refused-blocks.mjs';
import { DISCOUNT } from '../test-support/synthetic-zenon-node.mjs';

const PUBLISH = 'ledger.publishRawTransaction', options = { timeout: 60_000 };
const ONE_PAYMENT = 25_200; // The Plasma of 12 QSR, as docs/PUBLIC_TESTNET_PAYMENT.md advises.

/** The same payment for an older momentum. */
async function forMomentum(payment, momentumAcknowledged) {
  const changed = structuredClone(payment), { transaction } = payment.payload;
  changed.payload.transaction = await signBlock({ ...transaction, momentumAcknowledged }, sdk.KeyStore.fromMnemonic(mnemonic).getKeyPair(0));
  return changed;
}

test('the node of the tests refuses each block that breaks a rule', options, async t => {
  const { node } = await createLab(t, { empty: true }), chainIdentifier = Number(chainProfile.chainIdentifier);
  for (const { name, words, block } of await refusedBlocks({ chainIdentifier, momentum: node.checkpoint(), discount: DISCOUNT })) {
    assert.equal(node.call(PUBLISH, [block])?.message, words, name);
  }
  assert.equal(node.published.length, 0);
});

test('a payment that no node will ever take is given up', options, async t => {
  const { node, wallet, pay, verify, settle } = await openShop(t);
  node.setPlasma(ONE_PAYMENT);
  const first = await pay('first'), receipt = await settle(first);
  assert.equal(receipt.success, true);
  await wallet.finish(first, receipt);
  // The Plasma is free again, but not for a block that knows only the momentum before that.
  const payment = await pay('second'), late = await forMomentum(payment, first.payload.transaction.momentumAcknowledged);
  assert.equal((await verify(late)).isValid, true);
  const { success, transaction, errorReason, errorMessage } = await settle(late);
  assert.deepEqual([success, transaction, errorReason, errorMessage], [false, '', 'invalid_exact_zenon_plasma', 'insufficient_plasma']);
  await wallet.finish(payment, { success, errorReason });
  assert.equal(wallet.unfinished(payment), null);
  assert.equal((await settle(await pay('second'))).success, true);
  assert.equal(node.published.length, 2);
});

test('a seller learns why the node does not send a payment, and it stays good', options, async t => {
  const { node, settings, directory, wallet, pay } = await openShop(t), problems = [];
  const scheme = createZenonFacilitatorScheme({
    environment: settings, folder: join(directory, 'another-facilitator'), onProblem: problem => problems.push(problem),
  });
  const payment = await pay();
  node.refuse(PUBLISH);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const receipt = await scheme.settle(payment, accepted);
    assert.deepEqual([receipt.success, receipt.errorReason], [false, 'settlement_pending']);
    await wallet.finish(payment, receipt);
  }
  assert.deepEqual(problems, ['A payment failed: the Zenon node does not send it: This node has no such method']);
  node.refuse(null);
  assert.equal((await scheme.settle(await pay(), accepted)).success, true);
  assert.deepEqual(node.published.map(({ hash }) => hash), [payment.payload.transaction.hash]);
});
