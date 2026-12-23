// What happens to a payment between its publication and the momentum that includes it. In this
// time a node does not find it by its hash, and another block of the account can take its place.
import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { PaymentJournals } from '../src/payment-journals.js';
import { ExactZenonFacilitatorScheme } from '../src/x402-exact-zenon-facilitator-scheme.js';
import { ExactZenonClient, ExactZenonFacilitator } from '../src/zenon-payment.js';
import { selectOperatorTrustedExecutionPolicy } from '../src/zenon/operator-trusted-execution-policy-selector.js';
import { mnemonic } from '../test-support/command-lab.mjs';
import { accepted, offerFor, openShop } from '../test-support/in-process-shop.mjs';

const PUBLISH = 'ledger.publishRawTransaction', options = { timeout: 60_000 };

const publish = (node, { payload: { transaction } }) => assert.equal(node.call(PUBLISH, [transaction]), null);
const refusal = (errorReason, errorMessage) => ({ success: false, transaction: '', network: accepted.network, errorReason, errorMessage });
const movedOn = refusal('invalid_exact_zenon_chain_state', 'stale_height');

test('the wallet knows what the network has in the place of a payment', options, async t => {
  const { node, settings, pay, openWallet } = await openShop(t), payment = await pay();
  const other = await openWallet('another-program').createPaymentPayload(offerFor());
  const { policy, rpcUrl } = selectOperatorTrustedExecutionPolicy(settings);
  const client = new ExactZenonClient({ mnemonic, environment: settings, operatorTrustedChainPolicy: policy, rpcUrl });
  const places = async () => [await client.placeOf(payment), await client.placeOf(other)];
  assert.deepEqual(await places(), ['open', 'open']);
  node.hold(true);
  publish(node, payment);
  assert.equal(node.call('ledger.getAccountBlockByHash', [payment.payload.transaction.hash]), null);
  // Until a momentum comes, the other payment could still take the place.
  assert.deepEqual(await places(), ['published', 'open']);
  node.hold(false);
  node.advance(1);
  assert.deepEqual(await places(), ['published', 'replaced']);
});

test('the wallet signs nothing while its last block waits for a momentum', options, async t => {
  const { node, pay, openWallet } = await openShop(t), { payload: { transaction: first } } = await pay();
  node.hold(true);
  assert.equal(node.call(PUBLISH, [first]), null);
  const other = openWallet('another-program').createPaymentPayload(offerFor()), asked = node.connections();
  while (node.connections() < asked + 3) await sleep(20, undefined, { signal: t.signal });
  node.hold(false);
  node.advance(1);
  const { payload: { transaction: next } } = await other;
  assert.deepEqual([next.height, next.previousHash], [first.height + 1, first.hash]);
});

test('a shop that publishes a payment and refuses it does not get another one', options, async t => {
  const { node, wallet, pay } = await openShop(t), payment = await pay();
  node.hold(true);
  publish(node, payment);
  await wallet.finish(payment, { success: false, errorReason: 'insufficient_funds' });
  assert.deepEqual(await pay(), payment);
});

test('a payment whose place is taken is given up, and it does not count', options, async t => {
  const { node, wallet, openWallet, pay, settle } = await openShop(t), other = openWallet('another-program');
  const payment = await pay(), faster = await other.createPaymentPayload(offerFor());
  node.hold(true);
  publish(node, faster);
  assert.deepEqual(await settle(payment), movedOn);
  await wallet.finish(payment, { success: false, errorReason: 'settlement_pending' });
  // The other payment waits for its momentum, so nothing is certain yet.
  assert.deepEqual(await pay(), payment);
  await wallet.finish(payment);
  node.hold(false);
  node.advance(1);
  assert.deepEqual(await settle(payment), movedOn);
  // The wallet may pay three times a day. The payment that it has given up is none of them.
  for (const name of ['', 'b', 'c']) {
    const next = await pay(name), receipt = await settle(next);
    assert.equal(receipt.success, true);
    await wallet.finish(next, receipt);
  }
  await assert.rejects(pay('d'), { code: 'spending_limit' });
  assert.equal(node.published.length, 4);
});

/** A facilitator that stops after it has published a payment, before it can write that down. */
function openStoppedFacilitator({ settings, folder }) {
  const journal = new PaymentJournals({ directory: folder, allowedRoot: folder });
  journal.updateEvidence = async () => { throw new Error('stopped'); };
  const { policy, rpcUrl, chainProfile } = selectOperatorTrustedExecutionPolicy(settings);
  return new ExactZenonFacilitatorScheme({
    chainProfile, facilitator: new ExactZenonFacilitator({ operatorTrustedChainPolicy: policy, rpcUrl, environment: settings, journal }),
  });
}

test('a facilitator that stopped after the publication continues with it', options, async t => {
  const shop = await openShop(t), { node, pay, settle } = shop, payment = await pay();
  node.hold(true);
  assert.equal((await openStoppedFacilitator(shop).settle(payment, accepted)).success, false);
  assert.equal(node.published.length, 1);
  const result = settle(payment);
  await shop.waitUntil(() => node.rounds().at(-1).length > 3);
  node.hold(false);
  assert.equal((await result).success, true);
  assert.equal(node.published.length, 1);
});

test('a payment that somebody else has sent is refused before its momentum too', options, async t => {
  const { node, pay, settle } = await openShop(t), payment = await pay();
  node.hold(true);
  publish(node, payment);
  assert.deepEqual(await settle(payment), refusal('invalid_exact_zenon_chain_state', 'payment_already_on_network'));
});
