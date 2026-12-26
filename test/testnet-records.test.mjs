// The other tests pay on a synthetic node. These check our rules against payments that the public
// testnet accepted: the first one with coins, and one or two for each way to pay.
import assert from 'node:assert/strict';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import * as sdk from 'znn-typescript-sdk';

import { paymentIntentDigest } from '../src/canonical.js';
import { computeBlockHash, validateAccountBlockJson } from '../src/zenon-payment.js';
import { PUBLIC_TESTNET_EPOCHS } from '../src/zenon/operator-trusted-testnet-profile.js';

const read = name => JSON.parse(readFileSync(new URL(`../docs/evidence/${name}`, import.meta.url), 'utf8'));
const PREPAID = { grants: [{ consumedUnits: 100, heldUnits: 0 }], differentResults: 100, restartedAfter: 60, repeated: 100 };
const sha3 = (...parts) => createHash('sha3-256').update(Buffer.concat(parts)).digest();

/** A block that the network accepted has to pass every rule that we apply before we publish one. */
function checkPayment({ block, momentum }, { payer, payTo, amount, asset, chain }, digest) {
  const { data, publicKey, signature } = validateAccountBlockJson(block);
  assert.equal(computeBlockHash(sdk.AccountBlockTemplate.fromJson(block), sdk).toString(), block.hash);
  // The buyer signed exactly this block, and its data names exactly this purchase.
  const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: publicKey.toString('base64url') }, format: 'jwk' });
  assert(verify(null, Buffer.from(block.hash, 'hex'), key, signature));
  assert.equal(sdk.Address.fromPublicKey(publicKey).toString(), payer);
  assert.equal(data.toString('hex'), digest);
  assert.deepEqual(
    [block.address, block.toAddress, block.amount, block.tokenStandard, String(block.chainIdentifier)],
    [payer, payTo, amount, asset, chain.chainIdentifier],
  );
  // It has the proof of work that it claims, or enough fused Plasma.
  const account = sha3(sdk.Address.parse(block.address).getBytes(), Buffer.from(block.previousHash, 'hex'));
  const work = sha3(Buffer.from(block.nonce, 'hex'), account).readBigUInt64LE();
  assert(block.difficulty === 0 ? block.fusedPlasma >= 23_176 : work >= 2n ** 64n - 2n ** 64n / BigInt(block.difficulty));
  // A momentum after the one that it names included it.
  assert(momentum.height > block.momentumAcknowledged.height);
}

/** Whoever knows the offer and the salt can compute what the network has. */
function checkPurchase(payment, record) {
  const { x402Version, resource, accepted, salt } = payment.purchase;
  checkPayment(payment, record, paymentIntentDigest({ x402Version, resource }, accepted, salt));
  assert.deepEqual([accepted.payTo, accepted.amount, accepted.asset], [record.payTo, record.amount, record.asset]);
}

test('the pages link the line of a payment in its record', () => {
  const pages = ['README.md', 'STATUS.md', ...readdirSync(new URL('../docs/', import.meta.url)).filter(name => name.endsWith('.md')).map(name => `docs/${name}`)];
  const links = pages.flatMap(page => [...readFileSync(new URL(`../${page}`, import.meta.url), 'utf8').matchAll(/evidence\/([\w.-]+\.json)#L(\d+)\)/g)]);
  assert(links.length > 20);
  for (const [link, name, line] of links) {
    const text = readFileSync(new URL(`../docs/evidence/${name}`, import.meta.url), 'utf8').split('\n')[line - 1];
    assert.match(text, /^ +"hash": "[0-9a-f]{64}",?$/, link);
  }
});

test('our rules agree with the first payment on the public testnet', () => {
  const { receipt, intentDigest, ...payment } = read('first-payment-2026-12-23.json');
  checkPayment(payment, receipt, intentDigest);
  assert.equal(payment.block.hash, receipt.transaction);
  assert(Date.parse(receipt.paidAt) >= payment.momentum.timestamp * 1000);
});

test('our rules agree with a payment in each way on the public testnet', () => {
  const { ways, payments, received, ...record } = read('public-testnet-2026-12-23.json');
  assert.equal(ways.length, 15);
  for (const payment of payments) checkPurchase(payment, record);
  const hashes = payments.map(({ block }) => block.hash), paid = ways.slice(0, -1).flatMap(({ transactions }) => transactions);
  assert.deepEqual([...paid].sort(), [...hashes].sort());

  // One payment bought 100 requests, also after a restart, and one payment needed no proof of work.
  const { facts } = ways.find(way => way.facts !== undefined);
  assert.deepEqual(facts, PREPAID);
  assert.equal(payments.at(-1).block.difficulty, 0);

  // The seller received all of them and the first payment. Each block builds on the one before it, and
  // several are in one momentum.
  const first = read('first-payment-2026-12-23.json').receipt.transaction;
  assert.deepEqual(received.map(({ fromBlockHash }) => fromBlockHash).sort(), [first, ...hashes].sort());
  for (const [index, { previousHash }] of received.entries()) if (index > 0) assert.equal(previousHash, received[index - 1].hash);
  assert.equal(new Set(received.map(({ momentum }) => momentum)).size < received.length, true);
});

test('our rules agree with the later payments on the public testnet', () => {
  const { runs, payments, received, ...record } = read('public-testnet-2026-12-24.json');
  const earlier = read('public-testnet-2026-12-23.json');
  for (const payment of payments) checkPurchase(payment, record);
  const hashes = payments.map(({ block }) => block.hash);
  assert.deepEqual([...new Set(runs.flatMap(({ transactions }) => transactions))], hashes);
  // The later version also sold 100 requests for one payment, and repeated them after a restart.
  assert.deepEqual(runs.flatMap(({ facts }) => facts ?? []), [PREPAID]);

  // Both accounts go on where the earlier record ends, so nothing is missing in between.
  const chains = [[earlier.payments, payments].map(list => list.map(({ block }) => block)), [earlier.received, received]];
  for (const [before, after] of chains) {
    for (const [index, { previousHash, height }] of after.entries()) {
      const last = after[index - 1] ?? before.at(-1);
      assert.deepEqual([previousHash, height], [last.hash, last.height + 1]);
    }
  }
  assert.deepEqual(received.map(({ fromBlockHash }) => fromBlockHash), hashes);
});

test('our rules agree with the payments after the reset of the public testnet', () => {
  const { first, runs, payments, received, ...record } = read('public-testnet-2026-12-26.json');
  for (const payment of payments) checkPurchase(payment, record);
  const hashes = payments.map(({ block }) => block.hash);
  assert.deepEqual([...new Set([first.transaction, ...runs.flatMap(({ transactions }) => transactions)])], hashes);
  assert(Date.parse(first.paidAt) >= payments[0].momentum.timestamp * 1000);
  // Every way of the trial worked, also the prepaid provider that was killed, and the wallet with fused QSR.
  assert.deepEqual([runs.length, runs.filter(({ error, skipped }) => error ?? skipped)], [15, []]);
  assert.deepEqual(runs.flatMap(({ facts }) => facts ?? []), [PREPAID]);
  assert.equal(payments.at(-1).block.difficulty, 0);
  // The account of the seller has nothing else: it received all of them, one block after the other.
  assert.deepEqual(received.map(({ fromBlockHash }) => fromBlockHash).sort(), [...hashes].sort());
  assert.deepEqual(received.map(({ height, previousHash }) => [height, previousHash]), received.map((_, index) => [index + 1, received[index - 1]?.hash ?? '0'.repeat(64)]));

  // The same wallet had paid on the network before this one, and its account began anew.
  const earlier = read('public-testnet-2026-12-23.json');
  const indexOf = ({ chain: { genesisMomentumHash } }) => PUBLIC_TESTNET_EPOCHS.findIndex(({ chainProfile }) => chainProfile.genesisMomentumHash === genesisMomentumHash);
  assert(indexOf(earlier) >= 0);
  assert.equal(indexOf(record), indexOf(earlier) + 1);
  assert.deepEqual([payments[0].block.address, payments[0].block.height], [earlier.payer, 2]);
});
