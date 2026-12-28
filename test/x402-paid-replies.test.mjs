import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { PaidReplies, acceptUsedPayments } from '../src/x402-paid-replies.js';

const [first, second] = ['a'.repeat(64), 'b'.repeat(64)];

/** A seller who counts how often the work was done. */
function openShop(t) {
  const directory = mkdtempSync(join(tmpdir(), 'replies-')), path = join(directory, 'replies.sqlite');
  let replies = new PaidReplies(path), served = 0;
  t.after(() => {
    replies.close();
    rmSync(directory, { recursive: true });
  });
  async function ask(payment, run = async () => ({ type: 'text/plain', body: `reply ${served += 1}` }), request) {
    const { status, type, body } = await replies.serve(payment, run, request);
    return [status, type, body.toString()];
  }
  return {
    ask,
    forget: before => replies.forget(before),
    restart() {
      replies.close();
      replies = new PaidReplies(path);
    },
  };
}

test('a payment always gets the same reply, and the work is done once', async t => {
  const { ask, restart } = openShop(t);
  assert.deepEqual(await Promise.all([ask(first), ask(first)]), Array(2).fill([200, 'text/plain', 'reply 1']));
  assert.deepEqual(await ask(second), [200, 'text/plain', 'reply 2']);
  restart();
  assert.deepEqual(await ask(first), [200, 'text/plain', 'reply 1']);
});

test('the payment of one request never gets the reply to another', async t => {
  const { ask, restart } = openShop(t), refused = [409, 'application/json', '{"error":"payment_used_for_another_request"}'];
  const replies = await Promise.all([ask(first, undefined, 'one'), ask(first, undefined, 'two')]);
  assert.deepEqual(replies, [[200, 'text/plain', 'reply 1'], refused]);
  restart();
  assert.deepEqual([await ask(first, undefined, 'two'), await ask(first)], [refused, refused]);
  assert.deepEqual(await ask(first, undefined, 'one'), [200, 'text/plain', 'reply 1']);
});

test('failed work is done again, but a refusal is a reply', async t => {
  const { ask } = openShop(t);
  await assert.rejects(ask(first, async () => { throw new Error('no data'); }), { message: 'no data' });
  assert.deepEqual(await ask(first, async () => ({ status: 503, body: '{}' })), [503, 'application/json', '{}']);
  assert.deepEqual(await ask(first), [200, 'text/plain', 'reply 1']);
  for (const run of [async () => ({ status: 404, body: 'none' }), undefined]) {
    assert.deepEqual(await ask(second, run), [404, 'application/json', 'none']);
  }
});

test('an expired reply cannot be bought again with the old payment', async t => {
  const { ask, forget } = openShop(t);
  await ask(first);
  assert.equal(forget(0), 0);
  assert.deepEqual([forget(Date.now() + 1000), forget(Date.now() + 1000)], [1, 0]);
  assert.deepEqual(await ask(first), [410, 'application/json', '{"error":"reply_expired"}']);
  assert.deepEqual(await ask(second), [200, 'text/plain', 'reply 2']);
});

test('only a used payment for a repeatable resource counts as paid again', async () => {
  let reason = 'duplicate_settlement';
  const client = acceptUsedPayments({
    getSupported: async () => 'kinds', verify: async () => 'verified',
    settle: async () => ({ success: false, errorReason: reason, transaction: first }),
  }, ({ pathname }) => pathname === '/credits');
  const settle = path => client.settle({
    resource: { url: `https://seller.example${path}` }, payload: { transaction: { hash: first, address: 'z1' } },
  }, { network: 'zenon:testnet' });
  assert.deepEqual(await settle('/credits?key=k'), { success: true, transaction: first, payer: 'z1', network: 'zenon:testnet' });
  assert.equal((await settle('/paid?at=/credits')).success, false);
  reason = 'settlement_pending';
  assert.equal((await settle('/credits?key=k')).success, false);
  assert.deepEqual([await client.getSupported(), await client.verify()], ['kinds', 'verified']);
});

test('a used payment of another network never counts as paid again', async () => {
  // Other networks have the same name for a payment that comes twice. It says nothing about the first one.
  const payments = {
    'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1': { transaction: 'AQAAAA==' },
    'eip155:84532': { signature: '0x00', authorization: {} },
  };
  for (const [network, payload] of Object.entries(payments)) {
    const refusal = { success: false, errorReason: 'duplicate_settlement', transaction: '', network };
    const client = acceptUsedPayments({ settle: async () => refusal });
    assert.equal(await client.settle({ resource: { url: 'https://seller.example/paid' }, payload }, { network }), refusal);
  }
});

/** A reply whose parts come when somebody calls `next`. */
function inParts(...words) {
  let served = 0, tell = Promise.withResolvers();
  const next = () => {
    const { resolve } = tell;
    tell = Promise.withResolvers();
    resolve();
    return sleep(5);
  };
  const run = async () => ({ type: 'text/plain', body: (async function* () {
    const number = served += 1;
    for (const word of words) {
      await tell.promise;
      if (word instanceof Error) throw word;
      yield `${number} ${word},`;
    }
  })() });
  return { run, next, count: () => served };
}

test('a reply in parts goes out at once and is kept, also if its buyer is gone', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'parts-')), replies = new PaidReplies(join(directory, 'replies.sqlite'));
  t.after(() => {
    replies.close();
    rmSync(directory, { recursive: true });
  });
  const { run, next, count } = inParts('Once', 'upon', 'a', 'time'), whole = '1 Once,1 upon,1 a,1 time,';
  const { status, type, body } = await replies.serve(first, run), buyer = body[Symbol.asyncIterator](), one = buyer.next();
  await next();
  assert.deepEqual([status, type, String((await one).value)], [200, 'text/plain', '1 Once,']);
  // The connection of this buyer breaks. They ask again while the shop still works, and get everything from the start.
  await buyer.return();
  const again = await replies.serve(first, run), heard = [], listening = (async () => { for await (const part of again.body) heard.push(String(part)); })();
  await next();
  assert.deepEqual(heard, ['1 Once,', '1 upon,']);
  await next();
  await next();
  await listening;
  assert.equal(heard.join(''), whole);
  // Now it is complete, and the work was done once.
  await sleep(5);
  const kept = await replies.serve(first, run);
  assert.deepEqual([Buffer.isBuffer(kept.body), String(kept.body), count()], [true, whole, 1]);
});

test('a reply in parts that breaks off is not kept, and the same payment starts anew', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'parts-')), replies = new PaidReplies(join(directory, 'replies.sqlite'));
  t.after(() => {
    replies.close();
    rmSync(directory, { recursive: true });
  });
  const broken = inParts('Once', new Error('the model has failed')), { body } = await replies.serve(first, broken.run), heard = [];
  const listening = (async () => { for await (const part of body) heard.push(String(part)); })();
  listening.catch(() => {});
  await broken.next();
  await broken.next();
  await assert.rejects(listening, { message: 'the model has failed' });
  assert.deepEqual(heard, ['1 Once,']);
  assert.equal(String((await replies.serve(first, async () => ({ body: 'whole' }))).body), 'whole');
});
