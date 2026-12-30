import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import { showAmount } from '../src/amounts.js';
import { StoredZenonPayments } from '../src/stored-zenon-payments.js';
import { removeFolder } from '../test-support/workspace.mjs';

const HOUR = 3_600_000, ZNN = 'zts1znnxxxxxxxxxxxxx9z4ulx', QSR = 'zts1qsrxxxxxxxxxxxxxmrhjll', OTHER = 'zts1another';

/** A wallet that signs nothing. Each resource costs what its address says. */
function openWallet(t, given) {
  // An hour ahead, so that no payment looks new to the next one, which would wait for it.
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + HOUR });
  const directory = mkdtempSync(join(tmpdir(), 'limits-')), folder = join(directory, 'payments');
  t.after(() => removeFolder(directory));
  const client = {
    signed: 0, broken: false, place: 'open',
    async placeOf() { return client.place; },
    async createPaymentPayload({ resource }, accepted) {
      if (client.broken) throw new Error('the node is away');
      client.signed += 1;
      return { resource, accepted, payload: { intentDigest: '', transaction: { hash: String(client.signed) } } };
    },
  };
  const open = (limits = given) => new StoredZenonPayments(client, { folder, limits });
  let wallet = open();
  return {
    client, folder, open,
    pay: (name, amount, asset = ZNN) => wallet.createPaymentPayload({ resource: { url: `https://shop.example/${name}` } }, { asset, amount }),
    finish: (payment, receipt) => wallet.finish(payment, receipt),
    restart(limits) { wallet = open(limits); },
  };
}
const refusal = message => ({ code: 'spending_limit', message });
/** Nobody knows the decimals of another token than the two coins, so its amounts stay as they are. */
function spent(price, sum, day, asset = ZNN) {
  const show = value => ([ZNN, QSR].includes(asset) ? showAmount(value, asset) : value);
  return refusal(`The price is ${show(price)}, and ${show(sum)} of the ${show(day)} for 24 hours are already spent or reserved`);
}

test('each payment and each token has its limit', async t => {
  const { client, pay } = openWallet(t, { [ZNN]: { payment: '10' }, [QSR]: {} });
  await pay('a', '10');
  await assert.rejects(pay('b', '11'), refusal('The price is 0.00000011 ZNN, but one payment may cost at most 0.0000001 ZNN'));
  await assert.rejects(pay('b', '1', 'zts1other'), refusal('This wallet has no limit for the token zts1other, so it does not pay with it'));
  for (const amount of ['-5', '0', '', '0x10', ' 5']) {
    await assert.rejects(pay('b', amount), refusal(`The price ${amount} is not an amount that somebody can pay`));
  }
  await pay('b', '1000000000000000000000000000000', QSR);
  assert.equal(client.signed, 2);
});

test('a limit for the day also counts what was spent without one', async t => {
  const { pay, finish, open, restart } = openWallet(t, { [ZNN]: { payment: '10' }, [QSR]: {} });
  await finish(await pay('a', '6'), { success: true });
  await pay('q', '7', QSR);
  // Another program in the same folder has such a limit, and so has this one after its next start.
  const limits = { [ZNN]: { day: '10' }, [QSR]: { day: '7' } };
  await assert.rejects(open(limits).createPaymentPayload({ resource: { url: 'https://shop.example/b' } }, { asset: ZNN, amount: '5' }), spent(5, 6, 10));
  restart(limits);
  await assert.rejects(pay('b', '5'), spent(5, 6, 10));
  await assert.rejects(pay('r', '1', QSR), spent(1, 7, 7, QSR));
  await pay('b', '4');
  t.mock.timers.tick(24 * HOUR);
  await pay('c', '6');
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

test('only a payment that nobody has seen does not count', async t => {
  const { client, pay, finish } = openWallet(t, { [ZNN]: { day: '10' } });
  client.broken = true;
  await assert.rejects(pay('a', '10'), { message: 'the node is away' });
  client.broken = false;
  // The seller says no. It still has the payment and could send it to the network later.
  await finish(await pay('a', '4'), { success: false, errorReason: 'insufficient_funds' });
  await assert.rejects(pay('a', '7'), spent(7, 4, 10));
  await finish(await pay('a', '3'));
  // The price is another one now, so the wallet drops its unfinished payment.
  await assert.rejects(pay('a', '4'), spent(4, 7, 10));
  await pay('a', '2');
  t.mock.timers.tick(24 * HOUR);
  // The last payment has no outcome yet.
  await assert.rejects(pay('b', '9'), spent(9, 2, 10));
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

test('a token with 18 decimals has a limit too, and earlier payments still count', async t => {
  const { folder, pay, restart } = openWallet(t, { [ZNN]: { day: '10' }, [OTHER]: { day: `20${'0'.repeat(18)}` } }), price = `15${'0'.repeat(18)}`;
  mkdirSync(folder);
  // An earlier version has left this. Its amounts ended at about nine such tokens.
  const database = new DatabaseSync(join(folder, 'spending.sqlite'));
  database.exec(`
    CREATE TABLE payments (id INTEGER PRIMARY KEY, asset TEXT NOT NULL, amount INTEGER NOT NULL, until INTEGER NOT NULL, file TEXT) STRICT;
    INSERT INTO payments (asset, amount, until) VALUES ('${ZNN}', 6, ${Date.now() + HOUR});
  `);
  database.close();
  await pay('a', price, OTHER);
  await assert.rejects(pay('b', price, OTHER), spent(price, price, `20${'0'.repeat(18)}`, OTHER));
  restart();
  await assert.rejects(pay('b', price, OTHER), spent(price, price, `20${'0'.repeat(18)}`, OTHER));
  await assert.rejects(pay('c', '5'), spent(5, 6, 10));
  await pay('c', '4');
});

test('a closed wallet leaves its files, and opens them again if somebody uses it', async t => {
  const { client, folder, pay, open } = openWallet(t, { [ZNN]: { day: '10' } }), limits = { [ZNN]: { day: '10' } }, wallet = open(limits);
  const buy = async amount => {
    const payment = await wallet.createPaymentPayload({ resource: { url: `https://shop.example/${amount}` } }, { asset: ZNN, amount });
    await wallet.finish(payment, { success: true });
  };
  await buy('3');
  wallet.close();
  // SQLite removes these two when nobody has the database open any more.
  assert.deepEqual(readdirSync(folder).filter(name => /-(wal|shm)$/.test(name)), []);
  await buy('4');
  await assert.rejects(pay('b', '5'), spent(5, 7, 10));
  wallet.close();
  wallet.close();

  // Somebody closes it while it signs. The payment and its place in the limit are safe.
  const { createPaymentPayload } = client;
  client.createPaymentPayload = async (...offer) => {
    wallet.close();
    return createPaymentPayload(...offer);
  };
  await buy('2');
  await assert.rejects(pay('b', '2'), spent(2, 9, 10));
});

test('programs that pay at the same time share the limit', async t => {
  const { open } = openWallet(t, { [ZNN]: { day: '3' } });
  const attempts = Array.from({ length: 8 }, (_, index) => (
    open().createPaymentPayload({ resource: { url: `https://shop.example/${index}` } }, { asset: ZNN, amount: '1' })
  ));
  const outcomes = await Promise.allSettled(attempts);
  assert.equal(outcomes.filter(({ status }) => status === 'fulfilled').length, 3);
});
