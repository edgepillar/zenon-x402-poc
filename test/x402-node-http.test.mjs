import assert from 'node:assert/strict';
import { createServer, get } from 'node:http';
import test, { mock } from 'node:test';

import { createListener, takePayment } from '../src/x402-node-http.js';

const origin = 'https://seller.example';

/** Asks with exactly this address. `fetch` would tidy it up. */
async function serve(t, answer) {
  const server = createServer(createListener(origin, answer));
  await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => server.close());
  return path => new Promise((resolve, reject) => {
    get({ port: server.address().port, host: '127.0.0.1', path, agent: false }, async reply => {
      const { statusCode, headers } = reply;
      resolve([statusCode, headers['content-type'], (await reply.toArray()).join('')]);
    }).once('error', reject);
  });
}

test('no request ends the server or leaves its own origin', async t => {
  const seen = [], ask = await serve(t, async (_request, url) => {
    seen.push(url.href);
    return { status: 200, body: { path: url.pathname } };
  });
  assert.deepEqual(await ask('//'), [200, 'application/json', '{"path":"//"}']);
  assert.deepEqual(await ask('//other.example/paid'), [200, 'application/json', '{"path":"//other.example/paid"}']);
  for (const target of ['http://other.example/paid', '*']) {
    assert.deepEqual(await ask(target), [400, 'application/json', '{"error":"invalid_request"}'], target);
  }
  assert.equal(seen.every(href => href.startsWith(`${origin}/`)), true, String(seen));
});

test('a failure is a 500, and a text is sent as it is', async t => {
  const log = mock.method(console, 'error', () => {});
  t.after(() => log.mock.restore());
  const ask = await serve(t, async (_request, { pathname }) => {
    if (pathname === '/fail') throw new Error('private detail');
    return { status: 402, headers: { 'Content-Type': 'text/html' }, body: '<p>Pay</p>' };
  });
  assert.deepEqual(await ask('/fail'), [500, 'application/json', '{"error":"internal_error"}']);
  assert.deepEqual(await ask('/page'), [402, 'text/html', '<p>Pay</p>']);
  assert.equal(log.mock.callCount(), 1);
});

test('an answer that nobody can send does not end the server', async t => {
  t.mock.method(console, 'error', () => {});
  const answers = {
    '/nothing': undefined, '/no-status': { body: {} }, '/number': { status: 200, body: { amount: 1n } },
    '/header': { status: 200, headers: { 'X-About': 'two\nlines' }, body: {} }, '/good': { status: 200, body: {} },
  };
  const ask = await serve(t, async (_request, { pathname }) => {
    if (pathname === '/null') throw null;
    return answers[pathname];
  });
  for (const path of ['/null', '/nothing', '/no-status', '/number', '/header']) {
    assert.deepEqual(await ask(path), [500, 'application/json', '{"error":"internal_error"}'], path);
  }
  assert.deepEqual(await ask('/good'), [200, 'application/json', '{}']);
});

test('the official server decides what a request gets', async () => {
  const settled = { success: true, transaction: 'a'.repeat(64), headers: { 'PAYMENT-RESPONSE': 'receipt' } };
  const verified = { type: 'payment-verified', paymentPayload: 'payment', paymentRequirements: 'offer', beforeHandlerSettlement: 'before' };
  let result;
  const shop = {
    async processHTTPRequest({ method, path, paymentHeader, adapter }) {
      assert.deepEqual([method, path, paymentHeader, adapter.getUrl()], ['GET', '/paid', 'signed', `${origin}/paid?for=one`]);
      return result;
    },
    async processSettlement(...values) {
      assert.deepEqual([values[0], values[1], values[5]], ['payment', 'offer', 'before']);
      return settled;
    },
  };
  const take = () => takePayment(shop, { method: 'GET', headers: { 'payment-signature': 'signed' } }, new URL('/paid?for=one', origin));
  result = { type: 'no-payment-required' };
  assert.equal((await take()).reply.status, 404);
  result = { type: 'payment-error', response: { status: 402, headers: { 'PAYMENT-REQUIRED': 'offer' } } };
  assert.deepEqual(await take(), { reply: { status: 402, headers: { 'PAYMENT-REQUIRED': 'offer' }, body: {} } });
  result = verified;
  assert.deepEqual(await take(), { settlement: settled });
});

test('a stream goes out part by part, and shows if it breaks off', async t => {
  t.mock.method(console, 'error', () => {});
  let next;
  const parts = async function* () {
    yield 'one';
    await new Promise(resolve => { next = resolve; });
    yield 'two';
  };
  const broken = async function* () {
    yield 'half';
    throw new Error('the source has failed');
  };
  const answers = { '/parts': parts, '/web': () => new Blob(['from the web']).stream(), '/broken': broken };
  const server = createServer(createListener(origin, async (_request, { pathname }) => ({ status: 200, type: 'text/plain', body: answers[pathname]() })));
  await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => server.close());
  const ask = path => fetch(`http://127.0.0.1:${server.address().port}${path}`);
  const reader = (await ask('/parts')).body.pipeThrough(new TextDecoderStream()).getReader();
  assert.equal((await reader.read()).value, 'one');
  // Only now does the server have the second part.
  next();
  assert.deepEqual([(await reader.read()).value, (await reader.read()).done], ['two', true]);
  assert.equal(await (await ask('/web')).text(), 'from the web');
  await assert.rejects(async () => (await ask('/broken')).text());
});
