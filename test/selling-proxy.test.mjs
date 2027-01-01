// A program in front of a service that knows nothing about payments. Nobody gets anything of it for nothing or for the price of another thing.
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { request } from 'node:https';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { text } from 'node:stream/consumers';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { x402HTTPResourceServer, x402ResourceServer } from '@x402/core/server';

import { COINS } from '../src/amounts.js';
import { startPracticeNetwork } from '../src/practice-network.js';
import { readUndelivered } from '../src/sales.js';
import { NothingSold, askService, comparablePath, isClearPath, readRoutes, routeOf } from '../src/sold-service.js';
import { X402Credits, authorizeCreditRequest, creditKey } from '../src/x402-credits.js';
import { ExactZenonServerScheme } from '../src/x402-exact-zenon-server-scheme.js';
import { decodeB64Json, encodeB64Json } from '../src/x402-wire.js';
import { openZenonWallet } from '../src/zenon-wallet.js';
import { asset, createLab, isBun, isDeno, mnemonic } from '../test-support/command-lab.mjs';
import { PAYEE, freePort } from '../test-support/workspace.mjs';

const { ZNN } = COINS, options = { timeout: 120_000 };

test('what somebody sells is one line for each thing', () => {
  assert.deepEqual(readRoutes(['GET /reports/*=0.001', 'GET /reports/big=1 A big report', 'POST /words=0.00000001'], ZNN), [
    { method: 'GET', path: '/reports/big', amount: '100000000', description: 'A big report' },
    { method: 'POST', path: '/words', amount: '1' },
    { method: 'GET', path: '/reports/*', amount: '100000' },
  ]);
  // Nobody here knows the decimals of another token.
  assert.equal(readRoutes(['GET /a=25'], 'zts1another')[0].amount, '25');
  for (const text of ['/report=1', 'GET report=1', 'GET /report', 'GET /report=0', 'GET /report=-1', 'GET /report=1.000000001', 'GET /a/*/b=1', 'GET /a%2Fb=1', 'GET /:id=1', 'get /a=1', '']) {
    assert.throws(() => readRoutes([text], ZNN), { code: 'route_invalid' }, text);
  }
  assert.throws(() => readRoutes(['GET /a=1.5'], 'zts1another'), { code: 'route_invalid' });
  assert.throws(() => readRoutes(['GET /a=1', 'GET /a=2'], ZNN), { message: 'GET /a has two prices' });
  for (const other of ['/A', '/a/']) assert.throws(() => readRoutes(['GET /a=1', `GET ${other}=2`], ZNN), { message: `GET ${other} has two prices` });
  assert.throws(() => readRoutes([], ZNN), { code: 'route_invalid' });
});

test('a path that two programs could read in two ways is refused', () => {
  for (const path of ['/', '/report', '/report/', '/a/b.json', '/a%20b', '/%C3%BC/x', "/a(b)'c", '/a:b@c,d+e=f']) assert.equal(isClearPath(path), true, path);
  for (const path of ['//a', '/a//b', '/a%2fb', '/a%2Fb', '/a%5Cb', '/a\\b', '/%2e%2e/b', '/a%252fb', '/a;b=1', '/a%3Bb', '/a%00', '/a%0Ab', '/a%3Fb', '/a%23b', '/%41', '/a%', '/a%zz', '', 'a']) assert.equal(isClearPath(path), false, path);
});

/** A service with an own idea of each address, as many have. It notes everything that it is asked. */
async function openService(t) {
  const asked = [], answers = new Map();
  const server = createServer(async (incoming, response) => {
    const { method, url, headers } = incoming, body = (await incoming.toArray()).join('');
    asked.push({ method, url, headers, body });
    const answer = answers.get(url) ?? (() => response.writeHead(200, { 'Content-Type': 'text/plain', 'X-Secret': 'of the service' }).end(`${method} ${url} ${body} ${asked.length}`));
    answer(response);
  });
  const open = port => new Promise(resolve => { server.listen(port, '127.0.0.1', () => resolve(server.address().port)); });
  const port = await open(0), close = () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  t.after(close);
  return { asked, answers, port, close, open: () => open(port) };
}

/** With `isTimed`, the network has the time of today, which the list of what a shop has not delivered needs. */
async function openShop(t, sold, env = {}, isTimed = false) {
  const lab = await createLab(t), practice = isTimed ? await startPracticeNetwork({ momentumSeconds: 0.5 }) : undefined, service = await openService(t), PORT = String(await freePort()), origin = `https://127.0.0.1:${PORT}`, ca = readFileSync(lab.certPath);
  lab.node.setBalance(1_000_000_000n);
  t.after(() => practice?.stop());
  const said = [], open = list => lab.start('examples/selling-proxy.mjs', [`http://127.0.0.1:${service.port}/inner/`, ...list], { PORT, ...lab.server, ...practice?.settings, ...env });
  let program = open(sold);
  program.lines.on('line', line => said.push(line));
  await lab.waitUntil(() => said.length === sold.length);
  const lines = [...said];
  /** The shop stops, `change` happens to its files, and it sells something else. */
  const restart = async (list, change = () => {}) => {
    await program.stop();
    change();
    program = open(list);
    await program.ready('Selling ');
  };
  const wallet = openZenonWallet({ limits: { [asset]: {} }, environment: { ...lab.settings, ZENON_MNEMONIC: mnemonic, ...practice?.settings }, folder: join(lab.directory, 'buyer') });
  /** A request as it stands, because `fetch` would repair the path. */
  const send = (path, { method = 'GET', headers, body, onPart = () => {} } = {}) => new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port: PORT, path, method, headers, ca, agent: false }, async reply => {
      reply.setEncoding('utf8').on('data', onPart);
      const content = await text(reply), read = name => (reply.headers[name] === undefined ? undefined : decodeB64Json(reply.headers[name]));
      resolve({ status: reply.statusCode, headers: reply.headers, body: content, offer: read('payment-required'), receipt: read('payment-response') });
    }).once('error', reject).end(body);
  });
  /** Pays for an address and returns the reply and how to send the same payment again. */
  const buy = async (path, more = {}) => {
    const { offer } = await send(path, { ...more, onPart: undefined }), payment = await wallet.createPaymentPayload(offer), again = (extra = {}) => send(extra.path ?? path, {
      ...more, ...extra, headers: { ...more.headers, ...extra.headers, 'PAYMENT-SIGNATURE': encodeB64Json(payment) },
    });
    const reply = await again();
    await wallet.finish(payment, reply.receipt);
    return { reply, again, payment, price: payment.accepted.amount };
  };
  const paid = () => (practice === undefined ? lab.node.published : practice.payments()).length;
  return { ...lab, ...service, origin, lines, said, send, buy, paid, restart, undelivered: () => readUndelivered({ folder: join(lab.directory, '.runtime', 'facilitator'), replies: join(lab.directory, '.runtime', 'replies.sqlite') }) };
}

test('a service sells without a change, and sees who has paid', options, async t => {
  const shop = await openShop(t, ['GET /report=0.001 The report of today', 'POST /words=0.002'], { SERVICE_AUTHORIZATION: 'Bearer of-the-shop' }), { asked } = shop;
  assert.deepEqual(shop.lines, [`Selling GET ${shop.origin}/report for 0.001 ZNN`, `Selling POST ${shop.origin}/words for 0.002 ZNN`].sort((a, b) => b.length - a.length));
  const { status, offer } = await shop.send('/report?day=1');
  assert.deepEqual([status, offer.resource.url, offer.resource.description, offer.accepts[0].amount], [402, `${shop.origin}/report?day=1`, 'The report of today', '100000']);
  assert.equal(asked.length, 0);

  // A buyer cannot say who has paid, and not change what the service does.
  const tricks = { 'X-Paid-By': 'somebody', 'X-Paid-With': 'nothing', 'X-HTTP-Method-Override': 'DELETE', 'X-Original-URL': '/admin', 'X-Forwarded-For': '1.2.3.4', Cookie: 'a=b', Accept: 'text/plain' };
  const { reply, again, payment } = await shop.buy('/report?day=1', { headers: tricks });
  assert.deepEqual([reply.status, reply.body, reply.headers['content-type'], reply.headers['x-secret'], reply.receipt.success], [200, 'GET /inner/report?day=1  1', 'text/plain', undefined, true]);
  const { transaction: { hash, address } } = payment.payload, [{ headers }] = asked;
  assert.deepEqual([headers['x-paid-by'], headers['x-paid-with'], headers.authorization, headers.accept], [address, hash, 'Bearer of-the-shop', 'text/plain']);
  for (const name of ['x-http-method-override', 'x-original-url', 'x-forwarded-for', 'cookie', 'payment-signature']) assert.equal(headers[name], undefined, name);
  // The same payment gets the same reply, and the service works once.
  assert.deepEqual([(await again()).body, asked.length], [reply.body, 1]);

  // The content belongs to the payment.
  const words = await shop.buy('/words', { method: 'POST', body: 'one two', headers: { 'Content-Type': 'text/plain' } });
  assert.deepEqual([words.reply.status, words.reply.body, words.price], [200, 'POST /inner/words one two 2', '200000']);
  assert.equal((await words.again({ body: 'three' })).status, 409);
  assert.equal(asked.length, 2);
  assert.equal(shop.paid(), 2);
  // The seller sees each sale once, without the question of the buyer.
  assert.deepEqual(shop.said.slice(2), [`Sold GET /report for 0.001 ZNN to ${address}`, `Sold POST /words for 0.002 ZNN to ${address}`]);
  // A person sees what it costs.
  assert.match((await shop.send('/report', { headers: { Accept: 'text/html', 'User-Agent': 'Mozilla/5.0' } })).body, /<h1>The report of today<\/h1>[^]*0\.001 ZNN/);
});

test('nobody gets anything for nothing or for another price', options, async t => {
  const shop = await openShop(t, ['GET /reports/*=0.001', 'GET /reports/big=1']), { asked } = shop;
  const statusOf = async (path, more) => (await shop.send(path, more)).status;
  for (const path of ['/', '/admin', '/reportsx', '/inner/report', '/reports/../admin', '/reports/%2e%2e/admin']) assert.equal(await statusOf(path), 404, path);
  for (const path of ['//reports/big', '/reports//big', '/reports%2Fbig', '/reports/..%2fadmin', '/reports/big;x', '/reports/big%3Bx', '/reports/%62ig', '/reports/a%252fb']) assert.equal(await statusOf(path), 400, path);
  for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) assert.equal(await statusOf('/reports/big', { method }), 404, method);
  // Many services read these as the same address, so they have the same price.
  for (const path of ['/reports/big', '/reports/BIG', '/reports/big/', '/reports/x;/../big']) assert.equal((await shop.send(path)).offer.accepts[0].amount, '100000000', path);
  assert.equal(asked.length, 0);
  // Newer versions of the official server sell a HEAD like a GET. What the shop keeps for it has the content, which the buyer can get with the same payment.
  const { status: head } = await shop.send('/reports/head', { method: 'HEAD' });
  assert([402, 404].includes(head), String(head));
  if (head === 402) {
    const { again: ask, reply: empty } = await shop.buy('/reports/head', { method: 'HEAD' });
    assert.deepEqual([empty.status, empty.body, (await ask({ method: 'GET' })).body], [200, '', 'GET /inner/reports/head  1']);
  }
  const asks = asked.length, payments = shop.paid();
  // A payment is only for its own address.
  const { again, reply } = await shop.buy('/reports/small');
  assert.equal(reply.status, 200);
  for (const path of ['/reports/other', '/reports/big', '/reports/small?more=1']) assert.equal((await again({ path })).status, 402, path);
  assert.deepEqual([asked.length - asks, shop.paid() - payments], [1, 1]);
});

test('a failure of the service costs no second payment, and the seller sees it', options, async t => {
  const shop = await openShop(t, ['GET /*=0.001'], {}, true), { asked, answers } = shop;
  // Nobody pays while the service is away, and not even an offer goes out.
  await shop.close();
  assert.deepEqual([(await shop.send('/a')).status, (await shop.send('/a')).body], [503, '{"error":"service_away","message":"The program behind this shop does not answer. Nothing was paid"}']);
  await shop.open();
  const failures = { '/inner/broken': [500, response => response.writeHead(500).end('no')], '/inner/unknown': [404, response => response.writeHead(404, { 'Content-Type': 'text/plain' }).end('unknown')],
    '/inner/moved': [500, response => response.writeHead(302, { Location: '/admin' }).end()], '/inner/gone': [502, response => response.destroy()],
    '/inner/half': [502, response => { response.writeHead(200, { 'Content-Length': '100' }); response.write('half'); setTimeout(() => response.destroy(), 50); }] };
  let count = 0;
  for (const [path, [status, answer]] of Object.entries(failures)) {
    answers.set(path, answer);
    const { reply, again } = await shop.buy(path.slice('/inner'.length));
    assert.deepEqual([reply.status, reply.receipt.success], [status, true]);
    assert.equal((await shop.undelivered()).length, 1);
    // The service is repaired, and the same payment gets what it was for.
    answers.delete(path);
    assert.equal((await again()).status, 200);
    assert.deepEqual([(await shop.undelivered()).length, shop.paid()], [0, count += 1], path);
  }
  // Bun and Deno ask once more by themselves if a connection ends without an answer.
  assert.equal(asked.length - (isBun || isDeno ? 1 : 0), 2 * count);
});

test('a payment whose work failed is no way to another method or another content', options, async t => {
  const shop = await openShop(t, ['GET /text=0.001', 'POST /text=1']), { answers, asked } = shop;
  answers.set('/inner/text', response => response.writeHead(500).end());
  const cheap = await shop.buy('/text');
  assert.equal(cheap.reply.status, 500);
  answers.clear();
  assert.equal((await cheap.again({ method: 'POST', body: 'a long text' })).status, 402);
  assert.equal((await cheap.again({ method: 'POST' })).status, 402);
  assert.deepEqual([(await cheap.again()).status, asked.length], [200, 2]);
  // The same method costs the same with each content. But what is kept for one is no answer to another one.
  const dear = await shop.buy('/text', { method: 'POST', body: 'one' });
  assert.deepEqual([dear.reply.status, (await dear.again({ body: 'two' })).status, (await dear.again()).body], [200, 409, dear.reply.body]);
});

test('a reply in parts reaches the buyer part by part, and too much content is refused before the payment', options, async t => {
  const shop = await openShop(t, ['GET /story=0.001', 'POST /words=0.001'], { MAX_BODY_BYTES: '10' });
  let end;
  shop.answers.set('/inner/story', response => {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.write('data: one\n\n');
    end = () => response.end('data: two\n\n');
  });
  const parts = [], { reply, again } = await shop.buy('/story', { onPart: part => {
    parts.push(part);
    // The service writes the second part only after the buyer has the first one.
    if (parts.length === 1) end();
  } });
  assert.deepEqual([reply.status, reply.headers['content-type'], parts], [200, 'text/event-stream', ['data: one\n\n', 'data: two\n\n']]);
  assert.equal((await again({ onPart: undefined })).body, 'data: one\n\ndata: two\n\n');
  assert.equal(shop.asked.length, 1);

  const { reply: refused, again: later } = await shop.buy('/words', { method: 'POST', body: '12345678901' });
  assert.deepEqual([refused.status, refused.body, shop.paid()], [413, '{"error":"content_too_large"}', 1]);
  assert.equal((await later({ body: '1234567890' })).status, 200);
});

test('credits need a price and something that they are good for', () => {
  assert.deepEqual(readRoutes(['100 requests=0.05', 'GET /report=credit The report', 'GET /big=1'], ZNN), [
    { method: 'POST', path: '/credits', amount: '5000000', requests: 100, description: '100 requests' },
    { method: 'GET', path: '/report', isCredit: true, cost: 1, description: 'The report' }, { method: 'GET', path: '/big', amount: '100000000' },
  ]);
  assert.deepEqual(readRoutes(['100 requests=0.05', 'GET /a=1credit', 'GET /b=100credits The largest'], ZNN).slice(1), [
    { method: 'GET', path: '/a', isCredit: true, cost: 1 }, { method: 'GET', path: '/b', isCredit: true, cost: 100, description: 'The largest' },
  ]);
  // A price of ten ZNN and a description would be a bad surprise.
  assert.throws(() => readRoutes(['100 requests=0.05', 'GET /c=10 credits for all'], ZNN), { message: '"GET /c=10 credits for all" has a space before "credits". Write "10credits"' });
  assert.equal(readRoutes(['100 requests=0.05 All of my reports', 'GET /*=credit'], ZNN)[0].description, 'All of my reports');
  for (const texts of [
    ['100 requests=0.05'], ['GET /a=credit'], ['100 requests=0.05', 'GET /a=1'], ['100 requests=0.05', '10 requests=0.01', 'GET /a=credit'], ['0 requests=0.05', 'GET /a=credit'], ['100 requests=0', 'GET /a=credit'],
    ['100 requests=0.05', 'GET /a=101credits'], ['100 requests=0.05', 'GET /a=0credits'], ['100 requests=0.05', 'GET /a=1.5credits'], ['100 requests=0.05', 'GET /a=-1credits'],
    ['100 requests=credit', 'GET /a=credit'], ['1.5 requests=1', 'GET /a=credit'], ['100 requests=0.05', 'GET /a=credit', 'POST /*=1'], ['100 requests=0.05', 'POST /credits=credit'], ['100 requests=0.05', 'POST /Credits/=credit'],
  ]) assert.throws(() => readRoutes(texts, ZNN), { code: 'route_invalid' }, texts.join());
  // The official server cannot sell these, so nobody has to find that out after the start.
  for (const path of ['/a%20b', '/a%5Bb%5D', '/%FF']) assert.throws(() => readRoutes([`GET ${path}=1`], ZNN), { code: 'route_invalid' }, path);
});

test('this program and the official server find the same price for each address', options, async () => {
  const pick = list => list[Math.floor(Math.random() * list.length)], parts = ['a', 'A', 'ab', 'a.b', 'a+b', '(a)', '$', '%C3%BC', '%C3%9C', '%7Ba%7D', '%FF', '%E2%84%AA', 'k', '%C5%BF', 's', 'a%20b'];
  const pathOf = most => `/${Array.from({ length: Math.floor(Math.random() * (most + 1)) }, () => pick(parts)).join('/')}`, seen = new Set();
  const extra = { paymentFlow: 'upfront', poc: true, settlement: 'account-block', zenonChain: { version: 1, chainIdentifier: '7', genesisMomentumHash: '1'.repeat(64) } }, facilitator = { getSupported: async () => ({ kinds: [{ x402Version: 2, scheme: 'exact', network: 'zenon:testnet', extra }], extensions: [], signers: {} }) };
  for (let round = 0; round < 400; round += 1) {
    let routes;
    try { routes = readRoutes(Array.from({ length: 1 + Math.floor(Math.random() * 4) }, (_, index) => `${pick(['GET', 'POST'])} ${pick([pathOf(2), `${pathOf(2)}/`.replace('//', '/'), `${pathOf(2)}/*`.replace('//', '/')])}=${index + 1}`), 'zts1another'); } catch (error) {
      assert.equal(error.code, 'route_invalid');
      continue;
    }
    const shop = new x402HTTPResourceServer(new x402ResourceServer(facilitator).register('zenon:testnet', new ExactZenonServerScheme()), Object.fromEntries(routes.map(({ method, path, amount }) => [`${method} ${comparablePath(path)}`, {
      accepts: { scheme: 'exact', network: 'zenon:testnet', payTo: PAYEE, price: { amount, asset: ZNN } },
    }])));
    await shop.initialize();
    for (let turn = 0; turn < 12; turn += 1) {
      const method = pick(['GET', 'POST']), path = pathOf(3) + pick(['', '/']);
      if (!isClearPath(path)) continue;
      const result = await shop.processHTTPRequest({ method, path, adapter: { getHeader: () => undefined, getMethod: () => method, getPath: () => path, getUrl: () => `https://shop.example${path}`, getAcceptHeader: () => '', getUserAgent: () => '' } });
      const price = result.type === 'no-payment-required' ? undefined : decodeB64Json(result.response.headers['PAYMENT-REQUIRED']).accepts[0].amount;
      assert.equal(routeOf(routes, method, path)?.amount, price, `${method} ${path} of ${JSON.stringify(routes)}`);
      seen.add(price);
    }
  }
  assert.deepEqual([...seen].sort(), ['1', '2', '3', '4', undefined]);
});

test('one payment buys many requests, and each of them is charged once', options, async t => {
  const shop = await openShop(t, ['3 requests=0.05', 'GET /report=credit', 'POST /words=credit', 'GET /*=0.001'], { SERVICE_AUTHORIZATION: 'Bearer of-the-shop' }), { asked, answers, origin } = shop;
  assert.equal(shop.lines.includes(`Selling 3 requests at POST ${origin}/credits for 0.05 ZNN`), true);
  assert.equal(shop.lines.includes(`Selling GET ${origin}/report for one request of a credit`), true);
  const { privateKey } = generateKeyPairSync('ed25519'), key = creditKey(privateKey), statusOf = async (path, more) => (await shop.send(path, more)).status;
  // Without a key that works, nobody can pay for a credit.
  for (const path of ['/credits', '/credits?key=short', '/CREDITS/']) assert.deepEqual([await statusOf(path, { method: 'POST' }), (await shop.send(path, { method: 'POST' })).offer], [400, undefined], path);
  const { reply, again, price, payment } = await shop.buy(`/credits?key=${key}`, { method: 'POST' }), { credit, ...counts } = JSON.parse(reply.body);
  assert.deepEqual([reply.status, counts, price], [200, { requests: 3, left: 3 }, '5000000']);
  assert.deepEqual([JSON.parse((await again()).body).credit, shop.paid(), asked.length], [credit, 1, 0]);
  assert.deepEqual(shop.said.slice(4), [`Sold 3 requests for 0.05 ZNN to ${payment.payload.transaction.address}`]);

  const use = (path, { request = randomUUID(), method = 'GET', body, signed = {}, headers } = {}) => shop.send(path, {
    method, body, headers: { ...headers, Authorization: authorizeCreditRequest(privateKey, { credit, request, method, url: `${origin}${path}`, body, ...signed }) },
  });
  // Nobody gets anything without a credit, for another address or at the price of the star.
  for (const [path, more] of [['/report'], ['/REPORT/'], ['/words', { method: 'POST' }], ['/report', { headers: { Authorization: 'Bearer x' } }]]) assert.equal(await statusOf(path, more), 401, path);
  assert.equal(await statusOf('/report', { method: 'HEAD' }), 404);
  for (const signed of [{ url: `${origin}/report?b` }, { method: 'POST' }, { body: 'x' }]) assert.equal((await use('/report?a', { signed })).status, 401);
  assert.equal((await use('/other')).status, 402);
  assert.equal(asked.length, 0);

  // What the service sees is as with a payment, and it does not get the key to the credit.
  const request = randomUUID(), first = await use('/report?a=1', { request, headers: { 'X-Paid-By': 'somebody', Accept: 'text/plain' } });
  assert.deepEqual([first.status, first.body, first.headers['content-type']], [200, 'GET /inner/report?a=1  1', 'text/plain']);
  assert.deepEqual(['authorization', 'x-paid-by', 'x-paid-with', 'accept'].map(name => asked[0].headers[name]), ['Bearer of-the-shop', payment.payload.transaction.address, credit, 'text/plain']);
  assert.deepEqual([(await use('/report?a=1', { request })).body, asked.length], [first.body, 1]);
  assert.equal((await use('/report?a=2', { request })).status, 409);
  assert.equal((await use('/words', { method: 'POST', body: 'one two' })).body, 'POST /inner/words one two 2');

  // An error is no goods. The same request is good for another try, and costs nothing more.
  answers.set('/inner/report?bad', response => response.writeHead(500).end('broken'));
  const lost = randomUUID();
  assert.equal((await use('/report?bad', { request: lost })).status, 500);
  assert.equal((await use('/report?more')).status, 402);
  answers.delete('/inner/report?bad');
  assert.deepEqual([(await use('/report?bad', { request: lost })).status, (await use('/report?bad', { request: lost })).status, asked.length, shop.paid()], [200, 200, 4, 1]);

  // The seller sees what buyers can still ask for, and what they have paid for that.
  const listed = async () => (await shop.start('examples/sales.mjs', ['credits']).output());
  assert.deepEqual(await listed(), ['No credit has requests left']);
  const { reply: other, payment: second } = await shop.buy(`/credits?key=${creditKey(generateKeyPairSync('ed25519').privateKey)}`, { method: 'POST' }), { transaction: { hash, address } } = second.payload;
  const [line, link, sum, ...more] = await listed();
  assert.match(line, new RegExp(`^\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d:\\d\\d  3 of 3 requests left for ${address}$`));
  assert.deepEqual([link.endsWith(`/${hash}`), sum, more, JSON.parse(other.body).left], [true, 'Sum: 3 requests left, for which the buyers have paid 0.05 ZNN', [], 3]);
  const store = new X402Credits(join(shop.directory, '.runtime', 'credits.sqlite'));
  store.open({ transaction: 'b'.repeat(64), key: 'A'.repeat(43), requests: 1 });
  store.close();
  // Another program has opened this one. The facilitator of this shop does not know it.
  assert.deepEqual([(await listed())[0], (await listed()).at(-1)], ['At an unknown time  1 of 1 request left for a buyer whom this file does not name', 'Sum: 4 requests left, for which the buyers have paid 0.05 ZNN']);
  assert.match((await shop.start('examples/sales.mjs', ['credits', '.runtime/facilitator', 'nowhere.sqlite']).failure()), /^There are no credits at nowhere\.sqlite$/m);
});

test('a payment of before a new price gets what it was sold for, or what its money is worth now', options, async t => {
  const shop = await openShop(t, ['100 requests=0.05', 'GET /*=credit']), key = creditKey(generateKeyPairSync('ed25519').privateKey);
  const { again, reply } = await shop.buy(`/credits?key=${key}`, { method: 'POST' });
  assert.equal(JSON.parse(reply.body).requests, 100);
  // As after a stop between the payment and the credit: the shop knows the payment and has no credit for it. It remembers what this price has bought.
  const folder = join(shop.directory, '.runtime');
  for (const [list, requests] of [[['1000 requests=0.5'], 100], [['100 requests=0.02'], 100], [['7 requests=1'], 100], [['10 requests=0.05'], 10], [['1000 requests=0.5'], 10]]) {
    await shop.restart([...list, 'GET /*=credit'], () => {
      const database = new DatabaseSync(join(folder, 'credits.sqlite'));
      database.exec('DELETE FROM credits');
      database.close();
    });
    assert.deepEqual(JSON.parse((await again()).body).requests, requests, list[0]);
  }
  // Without this memory, only the money says something.
  for (const [list, requests] of [[['1000 requests=0.5'], 100], [['100 requests=0.02'], 250], [['3 requests=1'], 1], [['10 requests=0.05'], 10]]) {
    await shop.restart([...list, 'GET /*=credit'], () => { for (const end of ['', '-wal', '-shm']) rmSync(join(folder, `credits.sqlite${end}`), { force: true }); });
    assert.deepEqual(JSON.parse((await again()).body).requests, requests, list[0]);
  }
  assert.equal(shop.paid(), 1);
});

test('a large request costs more of a credit than a small one', options, async t => {
  const shop = await openShop(t, ['10 requests=0.05', 'GET /small=credit', 'GET /large=4credits']), { privateKey } = generateKeyPairSync('ed25519');
  assert.equal(shop.lines.includes(`Selling GET ${shop.origin}/large for 4 requests of a credit`), true);
  const buy = async () => JSON.parse((await shop.buy(`/credits?key=${creditKey(privateKey)}`, { method: 'POST' })).reply.body), { credit } = await buy();
  const use = async (path, request = randomUUID()) => (await shop.send(path, { headers: { Authorization: authorizeCreditRequest(privateKey, { credit, request, url: `${shop.origin}${path}` }) } })).status;
  assert.deepEqual([await use('/large', 'same'), await use('/large', 'same'), await use('/large'), await use('/small')], [200, 200, 200, 200]);
  // One is left. That is too little for a large request, and still good for a small one.
  assert.deepEqual([await use('/large'), await use('/small'), await use('/small')], [402, 200, 402]);
  assert.deepEqual([shop.asked.length, shop.paid()], [4, 1]);
  // The program of a buyer gets the next credit by itself.
  const buyer = { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: shop.certPath }, ask = async path => (await shop.start('examples/credits-client.mjs', [`${shop.origin}/credits`, `${shop.origin}${path}`, '5000000'], buyer).output()).join('\n');
  for (const _ of [1, 2, 3]) assert.match(await ask('/large'), /^200 GET \/inner\/large/m);
  assert.equal(shop.paid(), 3);
});

test('a buyer of credits pays once, also if the service itself says 402', options, async t => {
  const shop = await openShop(t, ['5 requests=0.05', 'GET /*=credit'], { SERVICE_AUTHORIZATION: 'Bearer of-the-shop' }), { asked, answers, origin } = shop;
  const buyer = { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: shop.certPath }, ask = async path => (await shop.start('examples/credits-client.mjs', [`${origin}/credits`, `${origin}${path}`, '5000000'], buyer).output()).join('\n');
  assert.match(await ask('/report?a=1'), /^200 GET \/inner\/report\?a=1 {2}1$/m);
  answers.set('/inner/own-price', response => response.writeHead(402).end());
  for (const _ of [1, 2]) assert.match(await ask('/own-price'), /^500 \{"error":"service_failed"\}$/m);
  assert.deepEqual([asked.length, shop.paid()], [3, 1]);
  // The next credit costs one more payment.
  await ask('/report?a=2');
  await ask('/report?a=3');
  assert.equal(shop.paid(), 1);
  await ask('/report?a=4');
  assert.equal(shop.paid(), 2);
});

test('a shop has to keep its replies for an hour at least', options, async t => {
  const lab = await createLab(t), open = hours => lab.start('examples/selling-proxy.mjs', ['http://127.0.0.1:9', 'GET /a=1'], { ...lab.server, PORT: '0', KEEP_REPLIES_HOURS: hours });
  for (const hours of ['0', '-5']) assert.match(await open(hours).failure(), /^Stopped: KEEP_REPLIES_HOURS has to be 1 or more$/m);
  assert.match(await open('a day').failure(), /KEEP_REPLIES_HOURS must be an integer/);
  await open('1').ready('Selling ');
});

test('a slow answer in parts may take its time, and one that never begins may not', options, async t => {
  const { answers, port } = await openService(t), ask = path => askService({
    service: new URL(`http://127.0.0.1:${port}`), request: { method: 'GET', headers: {} }, url: new URL(`https://shop.example${path}`), body: Buffer.alloc(0), settlement: { payer: PAYEE, transaction: 'a'.repeat(64) }, patienceMs: 300,
  });
  answers.set('/slow', async response => {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    for (const word of ['once', 'upon', 'a', 'time']) {
      response.write(word);
      await sleep(200);
    }
    response.end();
  });
  assert.equal(await text((await ask('/slow')).body), 'onceuponatime');
  answers.set('/never', () => {});
  await assert.rejects(ask('/never'), error => error instanceof NothingSold && error.reply.status === 502 && /gave no answer to GET \/never: It took too long$/.test(error.message));
  // Without parts, all of it has to be there.
  answers.set('/half', response => response.writeHead(200, { 'Content-Length': '10' }).write('half'));
  await assert.rejects(ask('/half'), error => error instanceof NothingSold && /broke off: It took too long$/.test(error.message));
});

test('a shop says what it sells, to programs and to AI agents', options, async t => {
  const shop = await openShop(t, ['100 requests=0.05', 'GET /report=0.001 The report of today', 'POST /words=5credits', 'GET /files/*=credit']), { origin, asked } = shop, { host } = new URL(origin);
  const { status, headers, body } = await shop.send('/llms.txt');
  assert.deepEqual([status, headers['content-type'], body.split('\n').filter(line => line.startsWith('- ')).sort()], [200, 'text/plain; charset=utf-8', [
    `- GET ${origin}/files/*: Costs 1 request of a credit`, `- GET ${origin}/report: The report of today. Costs 0.001 ZNN`, `- POST ${origin}/credits: 100 requests. Costs 0.05 ZNN`, `- POST ${origin}/words: Costs 5 requests of a credit`,
  ]]);
  const { openapi, info, servers, paths, components } = JSON.parse((await shop.send('/openapi.json')).body), { get: report } = paths['/report'], { post: words } = paths['/words'], { post: credit } = paths['/credits'];
  assert.deepEqual([openapi, info.title, servers, Object.keys(paths).sort()], ['3.1.0', host, [{ url: origin }], ['/credits', '/files/{rest}', '/report', '/words']]);
  assert.deepEqual([report.summary, report['x-payment-info'], Object.keys(report.responses), report.security], ['The report of today', { protocols: ['x402'], price: { mode: 'fixed', currency: 'ZNN', amount: '0.001' } }, ['200', '402'], undefined]);
  assert.deepEqual([words.security, Object.keys(words.responses), words['x-payment-info'], components.securitySchemes.credit.scheme], [[{ credit: [] }], ['200', '401'], undefined, 'Credits']);
  assert.deepEqual([credit.parameters[0].name, credit['x-payment-info'].price.amount, paths['/files/{rest}'].get.parameters[0].name], ['key', '0.05', 'rest']);
  // Whoever asks for something else learns where the list is. It stays there while the service is away.
  assert.deepEqual([JSON.parse((await shop.send('/')).body), (await shop.send('/openapi.json', { method: 'POST' })).status], [{ error: 'not_found', list: `${origin}/llms.txt` }, 404]);
  await shop.close();
  assert.equal((await shop.send('/llms.txt')).status, 200);
  assert.deepEqual([asked.length, shop.paid()], [0, 0]);
});

test('a service that sells its own list keeps it', options, async t => {
  const shop = await openShop(t, ['GET /openapi.json=0.001', 'GET /llms.txt=0.002']);
  assert.deepEqual([(await shop.send('/openapi.json')).offer.accepts[0].amount, (await shop.send('/llms.txt')).status, JSON.parse((await shop.send('/other')).body)], ['100000', 402, { error: 'not_found' }]);
});
