import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { paidFetch, reconcilePayment } from '../src/buyer.js';
import { paymentIntentDigest } from '../src/canonical.js';
import { findPaid, isPaid, readPurchases } from '../src/purchases.js';
import { keepRefund } from '../src/refunds.js';
import { StoredZenonPayments } from '../src/stored-zenon-payments.js';
import { HEADERS, decodeB64Json, encodeB64Json } from '../src/x402-wire.js';
import { isPrivate, removeFolder } from '../test-support/workspace.mjs';

const url = 'https://seller.example/paid', network = 'zenon:testnet', payer = 'z1qpqc8a473rn25e7fn9qs7eswkdl240d4c742ql';
const offer = amount => ({
  scheme: 'exact', network, amount, asset: 'zts1znnxxxxxxxxxxxxx9z4ulx', payTo: 'z1qpn8lst2e79eqzmezm3qsqlt0e0vxs0m962w6g',
  maxTimeoutSeconds: 60,
  extra: {
    paymentFlow: 'upfront', poc: true, settlement: 'account-block',
    zenonChain: { version: 1, chainIdentifier: '73404', genesisMomentumHash: 'e'.repeat(64) },
  },
});
const challengeOf = accepted => ({ x402Version: 2, resource: { url }, accepts: [accepted] });

/** Signs nothing, but every payment is another one. */
function createWallet() {
  let signed = 0;
  return {
    get signed() { return signed; },
    async placeOf() { return 'open'; },
    async createPaymentPayload({ x402Version, resource }, accepted) {
      signed += 1;
      const intentDigest = paymentIntentDigest({ x402Version, resource }, accepted);
      const hash = String(signed).padStart(64, '0');
      return { x402Version, resource, accepted, payload: { intentDigest, transaction: { hash, address: payer } } };
    },
  };
}

function createFolder(t) {
  const directory = mkdtempSync(join(tmpdir(), 'stored-payments-'));
  t.after(() => removeFolder(directory));
  return join(directory, 'payments');
}

test('a resource gets the same payment until it has an outcome', async t => {
  const folder = createFolder(t), wallet = createWallet();
  const payments = new StoredZenonPayments(wallet, { folder }), pay = (store = payments) => store.createPaymentPayload(challengeOf(offer('1')));
  const first = await pay();
  payments.close();
  assert.deepEqual(await pay(), first);
  payments.close();
  const next = new StoredZenonPayments(wallet, { folder });
  assert.deepEqual(await pay(next), first);
  next.close();
  assert.equal(isPrivate(payments.unfinished(first)), true);
  assert.equal(wallet.signed, 1);

  for (const receipt of [
    undefined,
    { success: false, errorReason: 'settlement_pending' },
    { success: false, errorReason: 'unexpected_settle_error' },
    { success: false, errorReason: 'Facilitator settle timed out after 30000ms' },
    { success: false, errorReason: 'momentum_inclusion_timeout', retrySamePayment: true },
  ]) {
    await payments.finish(first, receipt);
    assert.deepEqual(await pay(), first, JSON.stringify(receipt));
  }

  await payments.finish(first, { success: true });
  assert.equal(payments.unfinished(first), null);
  const second = await pay();
  assert.notDeepEqual(second.payload, first.payload);
  // A late reply to the first payment does not touch the second one, which another request still uses.
  await payments.finish(first, { success: true });
  assert.equal(existsSync(`${payments.unfinished(second)}.use`), true);
  await payments.finish(second);
  assert.deepEqual(await pay(), second);
});

test('only a payment that succeeded leads to work for the next one', async t => {
  const paid = [], wallet = createWallet();
  const payments = new StoredZenonPayments(wallet, { folder: createFolder(t), onPaid: block => { paid.push(block.hash); } });
  const refused = await payments.createPaymentPayload(challengeOf(offer('1')));
  await payments.finish(refused, { success: false, errorReason: 'insufficient_funds' });
  assert.deepEqual(paid, []);
  const payment = await payments.createPaymentPayload(challengeOf(offer('1')));
  for (let index = 0; index < 2; index += 1) await payments.finish(payment, { success: true });
  assert.deepEqual(paid, [payment.payload.transaction.hash]);
});

test('a refused payment, or one for an old offer, stays if the network may have it', async t => {
  const folder = createFolder(t), wallet = createWallet(), payments = new StoredZenonPayments(wallet, { folder });
  const pay = amount => payments.createPaymentPayload(challengeOf(offer(amount)));
  const refuse = payment => payments.finish(payment, { success: false, errorReason: 'insufficient_funds' });
  const first = await pay('1');
  for (const answer of [async () => 'published', async () => { throw new Error('the node is away'); }]) {
    wallet.placeOf = answer;
    await refuse(first);
    await assert.rejects(pay('2'), /^Error: The offer has changed since the payment in .*Ask the seller/);
    assert.deepEqual(await pay('1'), first);
  }
  await payments.finish(first);
  wallet.placeOf = async payment => {
    assert.deepEqual(payment, first);
    return 'open';
  };
  const second = await pay('2');
  assert.equal(second.accepted.amount, '2');
  assert.equal(payments.unfinished(first), null);
  wallet.placeOf = async () => 'open';
  await refuse(second);
  assert.equal(payments.unfinished(second), null);
});

test('a payment for an old offer can be sent again, until its money has come back', async t => {
  const folder = createFolder(t), wallet = createWallet(), payments = new StoredZenonPayments(wallet, { folder });
  const now = challengeOf(offer('2')), first = await payments.createPaymentPayload(challengeOf(offer('1')));
  // Its request still runs.
  assert.equal(await payments.paidBefore(now), null);
  await payments.finish(first);
  // For the same offer, the wallet uses it anyway. A block that never reached the network buys nothing at an old price.
  assert.equal(await payments.paidBefore(challengeOf(offer('1'))), null);
  wallet.placeOf = async () => 'open';
  assert.equal(await payments.paidBefore(now), null);
  wallet.placeOf = async () => 'published';
  assert.deepEqual(await payments.paidBefore(now), first);
  // One request at a time.
  assert.equal(await payments.paidBefore(now), null);
  await payments.finish(first, { success: false, errorReason: 'No matching payment requirements' });
  await assert.rejects(payments.createPaymentPayload(now), /^Error: The offer has changed since the payment in /);

  keepRefund(folder, first.payload.transaction.hash, 'a'.repeat(64));
  assert.equal(await payments.paidBefore(now), null);
  assert.equal((await payments.createPaymentPayload(now)).accepted.amount, '2');
  // Both can have the same millisecond, so their order says nothing.
  assert.deepEqual(readPurchases(folder).map(({ outcome, transaction, refund }) => [outcome, transaction.at(-1), refund?.[0]]).sort(), [['open', '2', undefined], ['paid', '1', 'a']]);
});

test('the wallet lists what it has paid for', async t => {
  const folder = createFolder(t), wallet = createWallet(), payments = new StoredZenonPayments(wallet, { folder });
  assert.deepEqual(readPurchases(folder), []);
  wallet.placeOf = async () => 'open';
  const pay = async (name, amount, receipt) => {
    const resource = { url: `${url}/${name}`, description: name };
    const payment = await payments.createPaymentPayload({ ...challengeOf(offer(amount)), resource });
    await payments.finish(payment, receipt);
    await sleep(5); // The list has the order of the outcomes.
    return payment;
  };
  const { accepted: { asset, payTo, extra: { zenonChain: { genesisMomentumHash: genesis } } } } = await pay('first', '5', { success: true });
  const purchase = (number, name, amount, outcome) => ({
    url: `${url}/${name}`, description: name, amount, asset, payTo, transaction: String(number).padStart(64, '0'), genesis, ...outcome,
  });
  const list = () => readPurchases(folder).map(({ at, ...rest }) => {
    assert.equal(Math.abs(Date.now() - Date.parse(at)) < 60_000, true);
    return rest;
  });
  const file = join(folder, 'purchases.jsonl');
  assert.equal(isPrivate(file), true);

  await pay('second', '6', { success: false, errorReason: 'offer_expired' });
  // The disk was full, so this line ends early. The next one must not become a part of it.
  appendFileSync(file, '{"at":"2026');
  await pay('third', '6', { success: true });
  const last = await pay('fourth', '7'), lines = [
    purchase(1, 'first', '5', { outcome: 'paid' }), purchase(2, 'second', '6', { outcome: 'refused', reason: 'offer_expired' }),
    purchase(3, 'third', '6', { outcome: 'paid' }),
  ];
  assert.deepEqual(list(), [...lines, purchase(4, 'fourth', '7', { outcome: 'open' })]);

  // The computer stopped after the line of a payment was written, and before its file went.
  const path = payments.unfinished(last);
  await payments.finish(last, { success: true });
  writeFileSync(path, JSON.stringify(last));
  assert.deepEqual(list(), [...lines, purchase(4, 'fourth', '7', { outcome: 'paid' })]);
  rmSync(path);

  // Nothing came for the next two: the seller failed, and another one says that the payment was used already.
  const failed = await payments.createPaymentPayload({ ...challengeOf(offer('8')), resource: { url: `${url}/fifth`, description: 'fifth' } });
  payments.undelivered(failed);
  await payments.finish(failed, { success: true });
  await sleep(5);
  const used = await pay('sixth', '9', { success: false, errorReason: 'duplicate_settlement' });
  const owed = { outcome: 'paid', isOwed: true };
  assert.deepEqual(list().slice(4), [purchase(5, 'fifth', '8', owed), purchase(6, 'sixth', '9', { ...owed, reason: 'duplicate_settlement' })]);
  // The next request gets the goods for the first one, and the money for the second one comes back.
  await payments.finish(await payments.createPaymentPayload({ ...challengeOf(offer('8')), resource: { url: `${url}/fifth`, description: 'fifth' } }), { success: true });
  keepRefund(folder, used.payload.transaction.hash, 'a'.repeat(64));
  assert.deepEqual(list().slice(4).map(({ url, isOwed, refund }) => [url.slice(-5), isOwed, refund?.[0]]).sort(), [['fifth', undefined, undefined], ['sixth', undefined, 'a']]);
});

test('a long history is read in pieces, from its end', t => {
  const folder = createFolder(t), file = join(folder, 'purchases.jsonl'), hash = number => String(number).padStart(64, '0');
  // Several megabytes. The pieces end anywhere, also inside of a character.
  const lines = Array.from({ length: 9_000 }, (_, number) => JSON.stringify({
    at: new Date(number).toISOString(),
    payment: {
      resource: { url: `${url}/${number % 7_000}`, description: '€'.repeat(number % 211) }, accepted: { amount: String(number) },
      payload: { transaction: { hash: hash(number) } },
    },
    receipt: number % 10 === 0 ? { success: false, errorReason: number === 10 ? 'duplicate_settlement' : 'offer_expired' } : { success: true },
  }));
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, `${lines.slice(0, 4_000).join('\n')}\n{"at":"2026\n${lines.slice(4_000).join('\n')}\n`);
  assert.equal(statSync(file).size > 3 << 20, true);
  const list = readPurchases(folder);
  assert.deepEqual(list.map(({ amount, description }) => [amount, description]), lines.map((_, number) => [String(number), '€'.repeat(number % 211)]));
  // The last one for an address counts, and only if it succeeded.
  const amountOf = number => findPaid(folder, `${url}/${number}`)?.accepted.amount;
  assert.deepEqual([1, 1_999, 2_001, 6_999, 2_000, 7_000].map(amountOf), ['7001', '8999', '2001', '6999', undefined, undefined]);
  assert.deepEqual([0, 1, 10, 8_999, 9_000].map(number => isPaid(folder, hash(number))), [false, true, true, true, false]);
});

test('a full disk costs no reply, and the wallet notes the payment later', async t => {
  const folder = createFolder(t), wallet = createWallet(), payments = new StoredZenonPayments(wallet, { folder });
  const pay = path => payments.createPaymentPayload({ ...challengeOf(offer('1')), resource: { url: `${url}/${path}` } });
  const warnings = [], file = join(folder, 'purchases.jsonl'), outcomes = () => readPurchases(folder).map(({ outcome }) => outcome).sort();
  t.mock.method(process, 'emitWarning', text => { warnings.push(text); });
  const first = await pay('first');
  // Nobody can write to a folder. Neither the buyer nor the goods wait for that.
  mkdirSync(file);
  await payments.finish(first, { success: true });
  assert.match(warnings.join(), /^The wallet will note the payment in .* later: E/);
  // The wallet does not go on until it has noted what it paid. Otherwise it could lose count.
  await assert.rejects(pay('second'));
  rmSync(file, { recursive: true });
  const second = await pay('second');
  assert.deepEqual([outcomes(), wallet.signed], [['open', 'paid'], 2]);

  // The reply to this one gets lost as well, so the next request uses the payment once more.
  rmSync(file);
  mkdirSync(file);
  await payments.finish(second, { success: true });
  payments.reopen(second);
  rmSync(file, { recursive: true });
  assert.deepEqual(await pay('second'), second);
  await payments.finish(second, { success: true });
  assert.deepEqual([outcomes(), wallet.signed], [['paid'], 2]);
});

test('goods without a receipt are paid if the network has the payment', async t => {
  const folder = createFolder(t), wallet = createWallet(), payments = new StoredZenonPayments(wallet, { folder });
  const payment = await payments.createPaymentPayload(challengeOf(offer('1'))), outcomes = () => readPurchases(folder).map(({ outcome }) => outcome);
  assert.deepEqual([await payments.delivered(payment), outcomes()], [false, ['open']]);
  wallet.placeOf = async () => 'published';
  assert.deepEqual([await payments.delivered(payment), outcomes()], [true, ['paid']]);
  assert.equal(payments.unfinished(payment), null);
});

test('a program that ended before it had its turn holds nobody up', async t => {
  const folder = createFolder(t), wallet = createWallet(), payments = new StoredZenonPayments(wallet, { folder });
  mkdirSync(folder);
  // It could not even write its name, so nobody can tell whether it still runs.
  const turn = join(folder, 'turn'), from = performance.now(), moment = new Date(Date.now() - 3_000);
  writeFileSync(turn, '');
  utimesSync(turn, moment, moment);
  await payments.createPaymentPayload(challengeOf(offer('1')));
  const waited = performance.now() - from;
  assert(waited > 1_000 && waited < 20_000, `${waited}`);
});

test('a payment from before the clock was corrected holds nobody up', async t => {
  const folder = createFolder(t), wallet = createWallet(), open = () => new StoredZenonPayments(wallet, { folder });
  const stopped = open(), path = stopped.unfinished(await stopped.createPaymentPayload(challengeOf(offer('1')))), inAnHour = new Date(Date.now() + 3_600_000);
  utimesSync(path, inAnHour, inAnHour);
  // The program has ended, and the clock was one hour fast.
  const from = performance.now();
  await open().createPaymentPayload({ ...challengeOf(offer('1')), resource: { url: `${url}/another` } });
  assert(performance.now() - from < 20_000);
  assert.equal(wallet.signed, 2);
});

test('a payment counts for a day and not longer, also if the clock was fast', async t => {
  const folder = createFolder(t), wallet = createWallet(), { asset } = offer('1'), payments = new StoredZenonPayments(wallet, { folder, limits: { [asset]: { day: '2' } } });
  t.after(() => payments.close());
  const DAY = 86_400_000, begin = Date.now(), clock = t.mock.method(Date, 'now', () => begin);
  let count = 0;
  const pay = async (days, isAnswered = true) => {
    clock.mock.mockImplementation(() => begin + days * DAY);
    const payment = await payments.createPaymentPayload({ ...challengeOf(offer('1')), resource: { url: `${url}/${count += 1}` } });
    if (isAnswered) await payments.finish(payment, { success: true });
  }, isTooMuch = { code: 'spending_limit' };
  // The clock is thirty days fast for one payment. It counts for a day after the correction.
  await pay(30);
  await pay(0);
  await assert.rejects(pay(0.5), isTooMuch);
  await pay(1.1);
  await pay(1.2);
  await assert.rejects(pay(2), isTooMuch);
  // One without an outcome counts for as long as it has none.
  await pay(2.3, false);
  await pay(2.3);
  await assert.rejects(pay(3), isTooMuch);
  await pay(9);
  await assert.rejects(pay(9), isTooMuch);
});

test('a program that stopped while it wrote a payment can buy again', async t => {
  const folder = createFolder(t), wallet = createWallet(), { asset } = offer('1');
  const open = () => new StoredZenonPayments(wallet, { folder, limits: { [asset]: { day: '2' } } });
  const stopped = open(), path = stopped.unfinished(await stopped.createPaymentPayload(challengeOf(offer('1'))));
  writeFileSync(path, readFileSync(path, 'utf8').slice(0, 100));
  stopped.close();
  // Nobody has seen the incomplete payment, so nobody waits for it, and it does not count in the limit.
  for (const resource of [{ url }, { url: `${url}/another` }]) {
    const payments = open(), payment = await payments.createPaymentPayload({ ...challengeOf(offer('1')), resource });
    await payments.finish(payment, { success: true });
  }
  assert.deepEqual([wallet.signed, readPurchases(folder).length], [3, 2]);
});

test('a payment whose reply got lost is used again, but never for another offer', async t => {
  const folder = createFolder(t), wallet = createWallet(), payments = new StoredZenonPayments(wallet, { folder });
  wallet.placeOf = async () => 'published';
  const pay = (amount = '1') => payments.createPaymentPayload(challengeOf(offer(amount))), first = await pay();
  await payments.finish(first, { success: true });
  payments.reopen(first);
  const asked = performance.now();
  // Another payment does not wait for it.
  await payments.finish(await payments.createPaymentPayload({ ...challengeOf(offer('1')), resource: { url: `${url}/other` } }), { success: true });
  assert.equal(performance.now() - asked < 5_000, true);
  assert.deepEqual(await pay(), first);
  // The seller has nothing for it any more. The money is gone, and the next request pays anew.
  await payments.finish(first, { success: false, errorReason: 'duplicate_settlement' });
  const second = await pay();
  assert.notDeepEqual(second, first);
  await payments.finish(second, { success: true });
  payments.reopen(second);
  // The price has changed, so nobody would take the old payment.
  const third = await pay('2');
  await payments.finish(third, { success: true });
  assert.deepEqual(
    readPurchases(folder).map(({ amount, outcome, reason }) => [amount, outcome, reason]).sort(),
    [['1', 'paid', 'duplicate_settlement'], ['1', 'paid', undefined], ['1', 'paid', undefined], ['2', 'paid', undefined]].sort(),
  );
});

test('requests at the same time get a payment each and take turns', async t => {
  const wallet = createWallet(), payments = new StoredZenonPayments(wallet, { folder: createFolder(t) });
  const pay = name => payments.createPaymentPayload({ ...challengeOf(offer('1')), resource: { url: `${url}/${name}` } });
  // The first two can have different contents, although their address is the same.
  const attempts = ['a', 'a', 'b'].map(pay), first = await attempts[0];
  // The first payment exists already, but its request still runs.
  attempts.push(pay('a'));
  await sleep(700);
  assert.equal(wallet.signed, 1);
  // The network needs more time, so the first request is sent again. It keeps its payment.
  await payments.finish(first, { success: false, errorReason: 'settlement_pending' });
  assert.deepEqual(await pay('a'), first);
  await payments.finish(first, { success: true });
  const second = await attempts[1];
  assert.deepEqual([second.resource, wallet.signed], [first.resource, 2]);
  assert.notDeepEqual(second.payload, first.payload);
  // Nobody learns the outcome of the second one. After a while the third one takes its place.
  const longAgo = new Date(Date.now() - 100_000);
  utimesSync(payments.unfinished(second), longAgo, longAgo);
  const noticed = performance.now();
  const third = await attempts[2];
  assert.equal(third.resource.url, `${url}/b`);
  assert.equal(performance.now() - noticed < 30_000, true);
  await payments.finish(third, { success: true });
  // The last request for "a" has the same content as the second one, as far as the wallet knows.
  await payments.finish(second);
  assert.deepEqual(await attempts[3], second);
});

test('tools of two MCP servers can have the same name', async t => {
  const wallet = createWallet(), payments = new StoredZenonPayments(wallet, { folder: createFolder(t) });
  const pay = payTo => payments.createPaymentPayload({ ...challengeOf({ ...offer('1'), payTo }), resource: { url: 'mcp://tool/report' } });
  const first = await pay('z1first'), longAgo = new Date(Date.now() - 100_000);
  // The network has the first payment, but it has no outcome yet.
  await payments.finish(first, { success: false, errorReason: 'settlement_pending' });
  utimesSync(payments.unfinished(first), longAgo, longAgo);
  assert.equal((await pay('z1second')).accepted.payTo, 'z1second');
  assert.deepEqual(await pay('z1first'), first);
});

test('programs that share the folder take turns', async t => {
  const folder = createFolder(t), wallet = createWallet();
  const programs = Array.from({ length: 3 }, () => new StoredZenonPayments(wallet, { folder })), paid = [];
  // The last one asks for the same thing as the first one.
  await Promise.all(['a', 'b', 'a'].map(async (name, index) => {
    const payment = await programs[index].createPaymentPayload({ ...challengeOf(offer('1')), resource: { url: `${url}/${name}` } });
    assert.equal(wallet.signed, paid.length + 1);
    await sleep(700);
    assert.equal(wallet.signed, paid.length + 1);
    paid.push(name);
    await programs[index].finish(payment, { success: true });
  }));
  assert.deepEqual(paid.sort(), ['a', 'a', 'b']);
  // A program has stopped while it was signing. The others wait for it only for a while.
  const turn = join(folder, 'turn'), longAgo = new Date(Date.now() - 100_000);
  writeFileSync(turn, '');
  utimesSync(turn, longAgo, longAgo);
  await programs[0].finish(await programs[0].createPaymentPayload(challengeOf(offer('1'))), { success: true });
  assert.equal(existsSync(turn), false);
  // Nobody waits for a program that has ended on this computer.
  const { pid } = spawnSync(process.execPath, ['--version']);
  writeFileSync(turn, `${pid} ${hostname()}`);
  const asked = performance.now(), payment = await programs[0].createPaymentPayload(challengeOf(offer('1')));
  assert.equal(performance.now() - asked < 5_000, true);
  await programs[0].finish(payment, { success: true });
  // Nobody can know that of a program on another computer. The one with this number here still runs.
  for (const owner of [`${pid} another-computer`, `${process.pid} ${hostname()}`]) {
    writeFileSync(turn, owner);
    let isSigned = false;
    const waiting = programs[0].createPaymentPayload(challengeOf(offer('1'))).then(signed => {
      isSigned = true;
      return programs[0].finish(signed, { success: true });
    });
    await sleep(1_500);
    assert.equal(isSigned, false, owner);
    rmSync(turn);
    await waiting;
  }
});

test('a seller who works for a long time after the payment does not hold the other purchases up', async t => {
  const folder = createFolder(t), wallet = createWallet(), [payments, other] = [1, 2].map(() => new StoredZenonPayments(wallet, { folder })), asked = [];
  const pay = (name, store = payments) => store.createPaymentPayload({ ...challengeOf(offer('1')), resource: { url: `${url}/${name}` } });
  const first = await pay('slow'), file = payments.unfinished(first), set = ms => utimesSync(file, new Date(Date.now() - ms), new Date(Date.now() - ms));
  let place = async () => 'published';
  wallet.placeOf = async payment => {
    asked.push(payment.payload.transaction.hash);
    return place();
  };
  // For the first two momentums, nobody asks the node.
  const second = pay('b');
  await sleep(1_200);
  assert.deepEqual([wallet.signed, asked.length], [1, 0]);
  // The network does not have it, or the node does not answer.
  for (const answer of [async () => 'open', async () => { throw new Error('no answer'); }]) {
    place = answer;
    set(25_000);
    await sleep(6_000);
    assert.equal(wallet.signed, 1);
  }
  assert(asked.length > 0 && asked.length < 6, String(asked.length));
  place = async () => 'published';
  await payments.finish(await second, { success: true });
  // Another program sees that too, and the request of the first purchase still has its payment.
  await other.finish(await pay('c', other), { success: true });
  assert.deepEqual(new Set(asked), new Set([first.payload.transaction.hash]));
  let isSigned = false;
  const same = pay('slow').then(payment => { isSigned = true; return payment; });
  await sleep(1_200);
  assert.equal(isSigned, false);
  await payments.finish(first, { success: true });
  await payments.finish(await same, { success: true });
  assert.equal(wallet.signed, 4);
});

test('a payment that another program uses is not for the next request, until that program has gone', async t => {
  const folder = createFolder(t), wallet = createWallet(), payments = new StoredZenonPayments(wallet, { folder }), pay = () => payments.createPaymentPayload(challengeOf(offer('1')));
  const first = await pay(), file = payments.unfinished(first), mark = `${file}.use`, longAgo = new Date(Date.now() - 100_000);
  assert.equal(existsSync(mark), true);
  // The seller needs more time. Only a request that says so goes on with its payment.
  await payments.finish(first, { success: false, errorReason: 'settlement_pending' });
  assert.equal(existsSync(mark), false);
  payments.goesOn(first);
  assert.equal(existsSync(mark), true);
  await payments.finish(first);
  assert.equal(existsSync(mark), false);

  // A program on another computer uses it now, and says so again and again.
  writeFileSync(mark, `1 not-${hostname()} 1 pid:[1]`);
  utimesSync(file, longAgo, longAgo);
  let next;
  const waiting = pay().then(payment => { next = payment; });
  await sleep(1_500);
  assert.deepEqual([next, payments.isWaiting({ url }, offer('1')), await payments.paidBefore(challengeOf(offer('2')))], [undefined, false, null]);
  // It has stopped. Its payment is good for the next request.
  utimesSync(mark, longAgo, longAgo);
  await waiting;
  assert.deepEqual([next, wallet.signed], [first, 1]);
  await payments.finish(first, { success: true });
  assert.deepEqual(readdirSync(folder).filter(name => name.endsWith('.use')), []);
  // This has ended, so nobody can go on with it.
  payments.goesOn(first);
  assert.equal(existsSync(mark), false);
});

test('two wallets of one program do not use the payment of each other', async t => {
  // A server can open a wallet for each request that it gets.
  const folder = createFolder(t), wallet = createWallet(), open = () => new StoredZenonPayments(wallet, { folder }), [one, two] = [open(), open()];
  const pay = payments => payments.createPaymentPayload(challengeOf(offer('1'))), first = await pay(one);
  let second;
  const waiting = pay(two).then(payment => { second = payment; });
  await sleep(1_500);
  assert.equal(second, undefined);
  await one.finish(first, { success: true });
  await waiting;
  assert.deepEqual([second.payload.transaction.hash === first.payload.transaction.hash, wallet.signed], [false, 2]);
  // A wallet that the program closes leaves its payment to the next one.
  two.close();
  assert.deepEqual(await pay(open()), second);
});

test('the wallet waits for a momentum when something else has used the account', async t => {
  const wallet = createWallet(), payments = new StoredZenonPayments(wallet, { folder: createFolder(t) }), { createPaymentPayload } = wallet;
  let unconfirmed = 2;
  wallet.createPaymentPayload = async (...offered) => {
    unconfirmed -= 1;
    if (unconfirmed >= 0) throw Object.assign(new Error('waiting'), { code: 'payer_block_unconfirmed' });
    return createPaymentPayload(...offered);
  };
  const payment = await payments.createPaymentPayload(challengeOf(offer('1')));
  assert.equal(unconfirmed, -1);

  // The server says that the account has moved on. The block in the place of the payment has no momentum yet.
  const places = ['open', 'open', 'replaced'];
  wallet.placeOf = async () => places.shift();
  assert.equal(payments.isReplaced(payment), false);
  await payments.finish(payment, { success: false, errorReason: 'invalid_exact_zenon_chain_state' });
  assert.deepEqual([payments.isReplaced(payment), payments.unfinished(payment), places.length], [true, null, 0]);
  assert.deepEqual((await payments.createPaymentPayload(challengeOf(offer('1')))).resource, payment.resource);
  assert.equal(wallet.signed, 2);
});

test('the simple buyer understands the receipts of an official server', async () => {
  const hash = '1'.padStart(64, '0'), paid = { success: true, network, transaction: hash, payer };
  const refused = errorReason => ({ success: false, network, transaction: '', errorReason, errorMessage: 'in detail' });
  /** Answers with the challenge, then with one reply after the other. */
  const serve = (...replies) => async (_address, { headers } = {}) => {
    if (headers === undefined) {
      return new Response(null, { status: 402, headers: { [HEADERS.PAYMENT_REQUIRED]: encodeB64Json(challengeOf(offer('1'))) } });
    }
    assert.equal(decodeB64Json(headers[HEADERS.PAYMENT_SIGNATURE]).payload.transaction.hash, hash);
    const [status, receipt] = replies.shift();
    return new Response('goods', { status, headers: { [HEADERS.PAYMENT_RESPONSE]: encodeB64Json(receipt) } });
  };
  const buy = (...replies) => {
    const seller = serve(...replies);
    return { seller, result: paidFetch(url, createWallet(), seller) };
  };

  const { result } = buy([200, paid]);
  assert.deepEqual((await result).settlement, paid);
  assert.equal(await (await result).response.text(), 'goods');
  const refusal = await buy([402, refused('insufficient_funds')]).result;
  assert.equal(refusal.settlement.errorReason, 'insufficient_funds');
  assert.equal(refusal.recoveryHandle, undefined);

  const waiting = buy([402, { ...refused('settlement_pending'), transaction: hash }], [200, paid]);
  assert.deepEqual((await reconcilePayment(await waiting.result, waiting.seller)).settlement, paid);

  for (const [status, receipt] of [
    [402, paid], [200, refused('insufficient_funds')], [200, { ...paid, transaction: '2'.padStart(64, '0') }],
    [200, { ...paid, network: 'zenon:mainnet' }], [200, { ...paid, payer: 'z1other' }], [402, { ...refused(''), payer }],
    [200, { ...paid, errorReason: 'insufficient_funds' }], [402, { ...refused('insufficient_funds'), transaction: 'other' }],
  ]) await assert.rejects(buy([status, receipt]).result, { code: 'payment_submission_outcome_unknown' });
});
