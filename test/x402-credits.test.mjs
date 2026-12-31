import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { X402Credits, authorizeCreditRequest, createCreditFetch, creditKey } from '../src/x402-credits.js';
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
    forget: (...values) => credits.forgetReplies(...values),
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

test('old replies can be forgotten while a credit is in use, and nobody gets one of them for nothing', async t => {
  const { ask, forget, left, served, restart } = openShop(t, 5), soon = Date.now() + 60_000, gone = [410, '{"error":"reply_expired"}'];
  for (const name of ['one', 'two', 'three']) {
    await ask(name);
    // Two of them in the same millisecond are equally old.
    await sleep(5);
  }
  await assert.rejects(ask('four', { run: async () => { throw new Error('no data'); } }));
  assert.deepEqual([forget(0), forget(soon, 2)], [0, 2]);
  // The oldest go first. The same request is neither charged nor served again.
  assert.deepEqual([await ask('one'), await ask('two'), await ask('three')], [gone, gone, [200, 'reply 3']]);
  assert.deepEqual([forget(soon, 2), forget(soon, 2), left(), served()], [1, 0, 1, 3]);
  restart();
  assert.deepEqual([await ask('three'), left()], [gone, 1]);
  // One without a reply is still good, and after the last one nobody can use the credit for anything.
  assert.deepEqual([await ask('four'), await ask('five')], [[200, 'reply 4'], [200, 'reply 5']]);
  assert.equal(forget(soon), 2);
  for (const name of ['one', 'five', 'six']) assert.deepEqual(await ask(name), [402, '{"error":"no_requests_left"}'], name);
  assert.equal(served(), 5);
});

test('old replies of a used-up credit can be forgotten, but not the credit', async t => {
  const { ask, forget, left } = openShop(t, 2), soon = Date.now() + 60_000;
  await ask('one');
  await assert.rejects(ask('two', { run: async () => { throw new Error('no data'); } }));
  // The buyer has paid for the second request, but has no reply yet.
  assert.equal(forget(0), 0);
  assert.equal(forget(soon), 1);
  assert.equal(left(), 0);
  assert.deepEqual(await ask('one'), [402, '{"error":"no_requests_left"}']);
  assert.deepEqual(await ask('two'), [200, 'reply 2']);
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
    // The next request is charged. Then the shop ends, and the proxy in front of it answers.
    return lost === -2 ? { status: 502, body: 'Bad Gateway' } : lost === -3 ? { status: 429, body: 'Too Many Requests' } : reply;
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

test('a credit takes the headers of its caller in every form of fetch', async t => {
  const sent = [], pay = createCreditFetch({ privateKey, credit: transaction });
  t.mock.method(globalThis, 'fetch', async (address, init) => {
    const { headers } = new Request(address, init);
    sent.push([headers.get('X-About'), headers.get('Authorization')]);
    return new Response();
  });
  const about = { 'X-About': 'zenon' };
  for (const headers of [about, new Headers(about), Object.entries(about), { ...about, authorization: 'Bearer another' }]) {
    await pay(url, { headers, request: 'mine' });
  }
  const authorization = authorizeCreditRequest(privateKey, { credit: transaction, request: 'mine', url });
  assert.deepEqual(sent, Array(4).fill(['zenon', authorization]));
});

test('an answer in parts costs one request, also if its connection breaks', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'answers-')), credits = new X402Credits(join(directory, 'credits.sqlite'));
  credits.open({ transaction, key, requests: 5 });
  let asked = 0, goOn, breaks = false;
  /** A model that writes the second word only when it may. */
  const answer = async function* () {
    asked += 1;
    yield 'data: Once\n\n';
    await new Promise(resolve => { goOn = resolve; });
    yield 'data: upon\n\n';
  };
  const server = createServer(createListener('http://seller.example', async (request, { href }) => {
    const { method, headers: { authorization } } = request, body = (await request.toArray()).join('');
    if (breaks) setTimeout(() => request.socket.destroy(), 50);
    return credits.serve({ authorization, method, url: href, body }, async () => ({ type: 'text/event-stream', body: answer() }));
  }));
  await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => {
    server.close();
    credits.close();
    rmSync(directory, { recursive: true });
  });
  // The buyer signs the public address. Here it leads to this computer.
  const { fetch } = globalThis;
  t.mock.method(globalThis, 'fetch', (to, init) => fetch(String(to).replace('http://seller.example', `http://127.0.0.1:${server.address().port}`), init));
  const pay = createCreditFetch({ privateKey, credit: transaction }), left = () => credits.open({ transaction, key, requests: 5 }).left;
  const ask = request => pay('http://seller.example/chat', { method: 'POST', body: 'a question', request });

  const reader = (await ask('one')).body.pipeThrough(new TextDecoderStream()).getReader();
  assert.equal((await reader.read()).value, 'data: Once\n\n');
  goOn();
  assert.deepEqual([(await reader.read()).value, (await reader.read()).done], ['data: upon\n\n', true]);
  assert.deepEqual([left(), asked], [4, 1]);

  t.mock.method(console, 'error', () => {});
  breaks = true;
  await assert.rejects(async () => (await ask('two')).text());
  breaks = false;
  // The model goes on writing, and the same request gets the whole answer.
  goOn();
  assert.equal(await (await ask('two')).text(), 'data: Once\n\ndata: upon\n\n');
  assert.deepEqual([left(), asked], [3, 2]);
});

test('the next request for the same gets a lost reply for nothing', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'lost-')), credits = new X402Credits(join(directory, 'credits.sqlite'));
  t.after(() => {
    credits.close();
    rmSync(directory, { recursive: true });
  });
  const open = requests => credits.open({ transaction, key, requests }).left, pay = createCreditFetch({ privateKey, credit: transaction });
  open(6);
  let served = 0, status = 200, lose = false;
  // The seller answers whole, but the connection ends in the middle of the reply.
  t.mock.method(globalThis, 'fetch', async (address, init) => {
    const { method, url: href, headers } = new Request(address, init), body = init.body ?? '';
    const reply = await credits.serve({ authorization: headers.get('Authorization'), method, url: href, body }, async () => ({ status, body: `reply ${served += 1}` }));
    const content = reply.body.toString(), isLost = lose;
    return new Response(new ReadableStream({
      pull(controller) {
        if (!isLost) controller.enqueue(new TextEncoder().encode(content));
        if (isLost) controller.error(new TypeError('terminated'));
        else controller.close();
      },
    }), { status: reply.status });
  });
  const ask = async (init, address = url) => {
    try {
      const reply = await pay(address, init);
      return [reply.status, await reply.text(), open(6)];
    } catch (error) { return error.message; }
  };
  lose = true;
  // Two buyers in one program ask the same, and both replies are lost.
  assert.deepEqual(await Promise.all([ask(), ask()]), ['terminated', 'terminated']);
  // Lost once more.
  assert.equal(await ask(), 'terminated');
  lose = false;
  // Something else is a new request.
  assert.deepEqual(await ask({ method: 'POST', body: 'x' }), [200, 'reply 3', 3]);
  const replies = [await ask(), await ask()];
  assert.deepEqual(replies.toSorted(), [[200, 'reply 1', 3], [200, 'reply 2', 3]]);
  assert.deepEqual(await ask(), [200, 'reply 4', 2]);
  // The seller fails, and does the work again for the same request.
  status = 500;
  assert.deepEqual(await ask(), [500, 'reply 5', 1]);
  status = 200;
  assert.deepEqual(await ask(), [200, 'reply 6', 1]);
  // Who has an id of their own repeats the request with it.
  lose = true;
  assert.equal(await ask({ request: 'mine' }), 'terminated');
  lose = false;
  assert.deepEqual([await ask({ request: 'mine' }), await ask()], [[200, 'reply 7', 0], [402, '{"error":"no_requests_left"}', 0]]);
});
