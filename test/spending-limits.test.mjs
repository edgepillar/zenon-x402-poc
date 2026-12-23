import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { StoredZenonPayments } from '../src/stored-zenon-payments.js';

const HOUR = 3_600_000, ZNN = 'zts1znnxxxxxxxxxxxxx9z4ulx', QSR = 'zts1qsrxxxxxxxxxxxxxmrhjll';

/** A wallet that signs nothing. Each resource costs what its address says. */
function openWallet(t, limits) {
  // An hour ahead, so that no payment looks new to the next one, which would wait for it.
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + HOUR });
  const directory = mkdtempSync(join(tmpdir(), 'limits-')), folder = join(directory, 'payments');
  t.after(() => rmSync(directory, { recursive: true }));
  const client = {
    signed: 0, broken: false, published: false,
    async isPublished() { return client.published; },
    async createPaymentPayload({ resource }, accepted) {
      if (client.broken) throw new Error('the node is away');
      client.signed += 1;
      return { resource, accepted, payload: { intentDigest: '', transaction: { hash: String(client.signed) } } };
    },
  };
  const open = () => new StoredZenonPayments(client, { folder, limits });
  let wallet = open();
  return {
    client, folder, open,
    pay: (name, amount, asset = ZNN) => wallet.createPaymentPayload({ resource: { url: `https://shop.example/${name}` } }, { asset, amount }),
    finish: (payment, receipt) => wallet.finish(payment, receipt),
    restart() { wallet = open(); },
  };
}
const refusal = message => ({ code: 'spending_limit', message });
const spent = (price, sum, day) => refusal(`The price is ${price}, and ${sum} of the ${day} for 24 hours are already spent or reserved`);

test('each payment and each token has its limit', async t => {
  const { client, folder, pay } = openWallet(t, { [ZNN]: { payment: '10' }, [QSR]: {} });
  await pay('a', '10');
  await assert.rejects(pay('b', '11'), refusal('The price is 11, but one payment may cost at most 10'));
  await assert.rejects(pay('b', '1', 'zts1other'), refusal('This wallet has no limit for the token zts1other, so it does not pay with it'));
  await pay('b', '1000000000000000000000000000000', QSR);
  assert.equal(client.signed, 2);
  // Only a limit for a day needs a database.
  assert.deepEqual(readdirSync(folder).filter(name => !name.endsWith('.json')), []);
});

test('the payments of 24 hours stay below the limit, also after a restart', async t => {
  const { client, pay, finish, restart } = openWallet(t, { [ZNN]: { day: '10' }, [QSR]: { day: '1' } });
  const first = await pay('a', '6');
  await assert.rejects(pay('b', '5'), spent(5, 6, 10));
  await pay('q', '1', QSR);
  restart();
  await assert.rejects(pay('b', '5'), spent(5, 6, 10));
  await finish(first, { success: true });
  await assert.rejects(pay('b', '5'), spent(5, 6, 10));
  await pay('b', '4');
  t.mock.timers.tick(24 * HOUR - 1);
  await assert.rejects(pay('c', '1'), spent(1, 10, 10));
  t.mock.timers.tick(1);
  // The second payment has no outcome yet, so it still counts.
  await assert.rejects(pay('c', '7'), spent(7, 4, 10));
  await pay('c', '6');
  assert.equal(client.signed, 4);
});

test('a payment that the network never got does not count', async t => {
  const { client, pay, finish } = openWallet(t, { [ZNN]: { day: '10' } });
  client.broken = true;
  await assert.rejects(pay('a', '10'), { message: 'the node is away' });
  client.broken = false;
  const refused = await pay('a', '10');
  for (const receipt of [undefined, { success: false, errorReason: 'settlement_pending' }]) await finish(refused, receipt);
  client.published = true;
  await finish(refused, { success: false, errorReason: 'duplicate_settlement' });
  await assert.rejects(pay('b', '1'), spent(1, 10, 10));
  client.published = false;
  await finish(refused, { success: false, errorReason: 'insufficient_funds' });
  const old = await pay('b', '10');
  // The seller has changed the price. The old payment goes, because the network does not have it.
  assert.notDeepEqual(await pay('b', '9'), old);
  await pay('c', '1');
});

test('a payment counts for one more day after somebody has deleted its file', async t => {
  const { folder, pay } = openWallet(t, { [ZNN]: { day: '10' } });
  await pay('a', '10');
  t.mock.timers.tick(100 * HOUR);
  await assert.rejects(pay('b', '1'), spent(1, 10, 10));
  for (const name of readdirSync(folder)) if (name.endsWith('.json')) rmSync(join(folder, name));
  await assert.rejects(pay('b', '1'), spent(1, 10, 10));
  t.mock.timers.tick(24 * HOUR);
  await pay('b', '10');
});

test('programs that pay at the same time share the limit', async t => {
  const { open } = openWallet(t, { [ZNN]: { day: '3' } });
  const attempts = Array.from({ length: 8 }, (_, index) => (
    open().createPaymentPayload({ resource: { url: `https://shop.example/${index}` } }, { asset: ZNN, amount: '1' })
  ));
  const outcomes = await Promise.allSettled(attempts);
  assert.equal(outcomes.filter(({ status }) => status === 'fulfilled').length, 3);
});
