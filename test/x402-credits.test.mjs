import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { X402Credits, authorizeCreditRequest, createCreditFetch, creditKey, reopenCredits } from '../src/x402-credits.js';
import { createListener } from '../src/x402-node-http.js';

const transaction = 'a'.repeat(64), url = 'https://seller.example/report?about=zenon';
const { privateKey } = generateKeyPairSync('ed25519'), key = creditKey(privateKey);

/** A seller with one credit, and a buyer who signs each request. */
function openShop(t, requests) {
  const directory = mkdtempSync(join(tmpdir(), 'credits-')), path = join(directory, 'credits.sqlite');
  let credits = new X402Credits(path), served = 0;
  t.after(() => {
    credits.close();
    rmSync(directory, { recursive: true });
  });
  credits.open({ transaction, key, requests });
  const handler = async () => ({ body: `reply ${served += 1}` });
  /** `change` replaces what the seller receives, after the buyer has signed. */
  async function ask(request, { change, run = handler, signer = privateKey } = {}) {
    const authorization = authorizeCreditRequest(signer, { credit: transaction, request, url });
    const { status, body } = await credits.serve({ authorization, method: 'GET', url, ...change }, run);
    return [status, body.toString()];
  }
  return {
    ask, left: () => credits.open({ transaction, key, requests }).left, served: () => served,
    forget: before => credits.forgetReplies(before),
    restart() {
      credits.close();
      credits = new X402Credits(path);
    },
  };
}

test('each request is charged once and always gets the same reply', async t => {
  const { ask, left, restart, served } = openShop(t, 2);
  assert.deepEqual(await ask('one'), [200, 'reply 1']);
  assert.deepEqual(await ask('one'), [200, 'reply 1']);
  assert.equal(left(), 1);
  // The same payment opens no second credit.
  restart();
  assert.equal(left(), 1);
  assert.deepEqual(await ask('two'), [200, 'reply 2']);
  assert.deepEqual(await ask('three'), [402, '{"error":"no_requests_left"}']);
  assert.deepEqual(await ask('one'), [200, 'reply 1']);
  assert.equal(served(), 2);
});

test('only the owner of the key uses the credit, and only as signed', async t => {
  const { ask, left } = openShop(t, 5), { privateKey: other } = generateKeyPairSync('ed25519');
  const invalid = [401, '{"error":"invalid_signature"}'], unknown = [401, '{"error":"unknown_credit"}'];
  assert.deepEqual(await ask('one', { signer: other }), invalid);
  for (const change of [{ method: 'POST' }, { url: 'https://seller.example/report?about=ether' }, { url: url.replace('seller', 'other') }, { body: 'x' }]) {
    assert.deepEqual(await ask('one', { change }), invalid, JSON.stringify(change));
  }
  const foreign = authorizeCreditRequest(privateKey, { credit: 'b'.repeat(64), request: 'one', url });
  for (const authorization of [undefined, '', 'Bearer x', foreign, `${foreign} `]) {
    assert.deepEqual(await ask('one', { change: { authorization } }), unknown, authorization);
  }
  assert.equal(left(), 5);
  assert.deepEqual(await ask('one'), [200, 'reply 1']);
  const elsewhere = 'https://seller.example/other';
  const authorization = authorizeCreditRequest(privateKey, { credit: transaction, request: 'one', url: elsewhere });
  assert.deepEqual(await ask('one', { change: { authorization, url: elsewhere } }), [409, '{"error":"request_id_already_used"}']);
  assert.equal(left(), 4);
});

test('a failed or interrupted request can be repeated for nothing', async t => {
  const { ask, left, restart } = openShop(t, 1);
  await assert.rejects(ask('one', { run: async () => { throw new Error('no data'); } }), { message: 'no data' });
  assert.deepEqual(await ask('one', { run: async () => ({ status: 503, body: 'later' }) }), [503, 'later']);
  restart();
  assert.equal(left(), 0);
  assert.deepEqual(await ask('two'), [402, '{"error":"no_requests_left"}']);
  assert.deepEqual(await ask('one'), [200, 'reply 1']);
});

test('requests at the same time never use more than the credit', async t => {
  const { ask, served } = openShop(t, 3);
  const replies = await Promise.all(['one', 'one', 'two', 'three', 'four', 'five'].map(request => ask(request)));
  assert.deepEqual(replies.map(([status]) => status), [200, 200, 200, 200, 402, 402]);
  assert.deepEqual(replies[0], replies[1]);
  assert.equal(served(), 3);
});

test('old replies of a used-up credit can be forgotten, but not the credit', async t => {
  const { ask, forget, left } = openShop(t, 2), soon = Date.now() + 60_000;
  await ask('one');
  assert.equal(forget(soon), 0);
  await assert.rejects(ask('two', { run: async () => { throw new Error('no data'); } }));
  // The buyer has paid for the second request, but has no reply yet.
  assert.equal(forget(0), 0);
  assert.equal(forget(soon), 1);
  assert.equal(left(), 0);
  assert.deepEqual(await ask('one'), [402, '{"error":"no_requests_left"}']);
  assert.deepEqual(await ask('two'), [200, 'reply 2']);
});

test('a payment whose reply was lost opens its credit, but buys nothing else twice', async () => {
  const requirements = { network: 'zenon:testnet' };
  let reason = 'duplicate_settlement';
  const facilitator = {
    getSupported: async () => 'kinds', verify: async () => 'verified',
    settle: async () => ({ success: false, errorReason: reason, transaction }),
  };
  const client = reopenCredits(facilitator, ({ pathname }) => pathname === '/credits');
  const settle = async path => {
    const { success } = await client.settle({
      resource: { url: `https://seller.example${path}` }, payload: { transaction: { hash: transaction, address: 'z1' } },
    }, requirements);
    return success;
  };
  assert.equal(await settle(`/credits?key=${key}`), true);
  assert.equal(await settle('/paid?at=/credits'), false);
  reason = 'settlement_pending';
  assert.equal(await settle(`/credits?key=${key}`), false);
  assert.deepEqual([await client.getSupported(), await client.verify()], ['kinds', 'verified']);
});

test('a malformed key is noticed before the payment', () => {
  assert.equal(X402Credits.isKey(key), true);
  for (const value of [null, undefined, '', key.slice(1), `${key}=`, `${key}\n`]) assert.equal(X402Credits.isKey(value), false, value);
});

test('a program uses a credit like fetch, also over a bad connection', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'credits-')), credits = new X402Credits(join(directory, 'credits.sqlite'));
  credits.open({ transaction, key, requests: 5 });
  let lost = 1, served = 0;
  const server = createServer();
  await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => {
    server.close();
    credits.close();
    rmSync(directory, { recursive: true });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  server.on('request', createListener(origin, async (request, { href }) => {
    const { method, headers: { authorization } } = request, body = Buffer.concat(await request.toArray());
    const reply = await credits.serve({ authorization, method, url: href, body }, async () => ({ body: `${served += 1} ${body}` }));
    // The first reply never arrives.
    if ((lost -= 1) === 0) request.socket.destroy();
    return reply;
  }));

  const fetchWithCredit = createCreditFetch({ privateKey, credit: transaction }), ask = async (path, options) => {
    const reply = await fetchWithCredit(origin + path, options);
    return [reply.status, await reply.text()];
  };
  assert.deepEqual(await ask('/report?about=a b', { method: 'POST', body: '5 €' }), [200, '1 5 €']);
  assert.deepEqual(await ask('/report', { request: 'mine', headers: { Accept: 'text/plain' } }), [200, '2 ']);
  assert.deepEqual(await ask('/report', { request: 'mine' }), [200, '2 ']);
  assert.equal(credits.open({ transaction, key, requests: 5 }).left, 3);
});
