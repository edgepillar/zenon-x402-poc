// A shop that makes trouble on purpose, and a program that buys there with `createZenonFetch`.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:https';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import { OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE as zenonChain } from '../src/zenon/operator-trusted-testnet-profile.js';
import { decodeB64Json, encodeB64Json } from '../src/x402-wire.js';
import { createFetchFor } from '../src/zenon-fetch.js';
import { ROOT, asset, createLab, mnemonic, network } from '../test-support/command-lab.mjs';
import { PAYEE } from '../test-support/workspace.mjs';

const accepted = {
  scheme: 'exact', network, asset, amount: '1', payTo: PAYEE, maxTimeoutSeconds: 60,
  extra: { paymentFlow: 'upfront', poc: true, settlement: 'account-block', zenonChain },
};
const PROGRAM = `
import { createZenonFetch } from '${pathToFileURL(ROOT).href}src/zenon-fetch.js';
const pay = createZenonFetch({ limits: { '${asset}': { payment: '1' } } });
for (const [url, init] of JSON.parse(process.argv[2])) {
  try {
    const reply = await pay(url, init.abort ? { signal: AbortSignal.timeout(init.abort) } : init);
    console.log('RESULT', JSON.stringify([reply.status, await reply.text()]));
  } catch (error) {
    // Node.js, Bun and Deno have other words for their own errors.
    const isOwn = ['TypeError', 'TimeoutError'].includes(error.name);
    console.log('RESULT', JSON.stringify(isOwn ? [error.name] : [error.name, error.message, ...typeof error.code === 'string' ? [error.code] : []]));
  }
}
`;

setFlagsFromString('--expose-gc');
const collectGarbage = runInNewContext('gc');

// The connection ends in the middle of this reply.
const BROKEN = 'half';

/** Answers each request with the next step. A step gets the request, its body and its payment. */
async function openShop(t, { tls }, steps) {
  const server = createServer(tls, async (request, response) => {
    const body = (await request.toArray()).join(''), header = request.headers['payment-signature'];
    const [status, headers = {}, content = ''] = steps.shift()({ body, payment: header && decodeB64Json(header) }) ?? [];
    if (status === undefined) return request.socket.destroy();
    if (content === BROKEN) {
      response.writeHead(status, { ...headers, 'Content-Length': 100 }).write(content);
      return setTimeout(() => request.socket.destroy(), 100);
    }
    response.writeHead(status, headers);
    return response.end(content);
  });
  await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => server.close());
  return `https://127.0.0.1:${server.address().port}`;
}

test('a paying fetch buys once, whatever happens to the replies', { timeout: 120_000 }, async t => {
  const lab = await createLab(t), payments = [], program = join(lab.directory, 'program.mjs');
  let origin;
  const offer = (path, { url, extensions, error } = {}) => () => [402, {
    'PAYMENT-REQUIRED': encodeB64Json({ x402Version: 2, error, resource: { url: url ?? origin + path }, accepts: [accepted], extensions }),
  }];
  // This shop wants an identifier for each payment.
  const identified = { extensions: { 'payment-identifier': { info: { required: true }, schema: {} } } };
  const receipt = fields => ({ 'PAYMENT-RESPONSE': encodeB64Json({ network, transaction: '', ...fields }) });
  const pending = () => [402, receipt({ success: false, errorReason: 'settlement_pending' })];
  // The node of the shop does not answer, or its facilitator. A shop can notice that before it settles, or while it does.
  const silent = [
    offer('/paid', { error: 'unexpected_verify_error' }),
    ...['unexpected_settle_error', 'fetch failed'].map(errorReason => () => [402, receipt({ success: false, errorReason })]),
  ];
  const take = answer => ({ body, payment }) => {
    payments.push([body, payment.payload.transaction.hash, payment.extensions?.['payment-identifier'].info]);
    return answer(payment);
  };
  const sellWith = content => ({ payload: { transaction: { hash, address } } }) => (
    [200, receipt({ success: true, transaction: hash, payer: address }), content]
  );
  const sell = sellWith('goods'), used = () => [402, receipt({ success: false, errorReason: 'duplicate_settlement' })];
  const steps = [
    () => [200, {}, 'free'],
    () => [402, {}, 'not x402'],
    // Somebody only wants to know whether it is there.
    offer('/paid'),
    offer('/other', { url: 'https://other.example/paid' }),
    offer('/other?day=2'),
    // While the shop starts again, the proxy in front of it answers.
    offer('/paid'), take(() => undefined), take(() => [502, {}, 'Bad Gateway']), take(() => [429, {}, 'Too Many Requests']), take(pending), ...silent.map(take), take(sell),
    offer('/paid'), take(() => [402, receipt({ success: false, errorReason: 'insufficient_funds' })]),
    offer('/slow', identified), ...Array(9).fill(take(pending)),
  ];
  origin = await openShop(t, lab, steps);
  writeFileSync(program, PROGRAM);
  async function buy(requests) {
    const list = JSON.stringify(requests.map(([path, init = {}]) => [origin + path, init]));
    const buyer = lab.start(program, [list], { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: lab.certPath });
    return (await buyer.output()).filter(line => line.startsWith('RESULT ')).map(line => JSON.parse(line.slice(7)));
  }
  assert.deepEqual(await buy([
    ['/free'], ['/strange'], ['/paid', { method: 'HEAD' }], ['/other'], ['/other?day=1'],
    // The offer may leave out the query.
    ['/paid?day=1', { method: 'POST', body: 'a question' }], ['/paid'], ['/slow', { abort: 8000 }],
  ]), [
    [200, 'free'], [402, 'not x402'], [402, ''], ['Error', `The offer is for https://other.example/paid, not for ${origin}/other`, 'offer_for_other_address'],
    ['Error', `The offer is for ${origin}/other?day=2, not for ${origin}/other?day=1`, 'offer_for_other_address'],
    [200, 'goods'], [402, ''], ['TimeoutError'],
  ]);
  // The first purchase needed seven requests with the same content and the same payment.
  const [[question, first]] = payments, slow = payments.at(-1);
  assert.equal(question, 'a question');
  assert.deepEqual(payments.slice(0, 7), Array(7).fill([question, first, undefined]));
  assert.equal(new Set(payments.map(([, hash]) => hash)).size, 3);

  // After a restart, the unfinished payment still has the same identifier.
  steps.splice(0, Infinity, offer('/slow', identified), take(sell));
  assert.deepEqual(await buy([['/slow']]), [[200, 'goods']]);
  assert.deepEqual(payments.at(-1), slow);
  assert.match(slow[2].id, /^pay_[0-9a-f]{64}$/);
  assert.equal(slow[2].required, true);

  // The content of a reply gets lost, and the next request gets it for the same payment. Another shop
  // keeps no replies. There the payment is gone, and the next request needs a new one.
  const bought = payments.length;
  steps.splice(
    0, Infinity, offer('/broken'), take(sellWith(BROKEN)), offer('/broken'), take(sell), offer('/broken'), take(sell),
    offer('/forgetful'), take(() => undefined), take(used), offer('/forgetful'), take(sell),
  );
  assert.deepEqual(await buy([['/broken'], ['/broken'], ['/broken'], ['/forgetful'], ['/forgetful']]), [
    ['TypeError'], [200, 'goods'], [200, 'goods'], [402, ''], [200, 'goods'],
  ]);
  const names = new Map(), order = payments.slice(bought).map(([, hash]) => names.get(hash) ?? names.set(hash, names.size).get(hash));
  assert.deepEqual(order, [0, 0, 1, 2, 2, 3]);

  // This shop has the money, and its work fails twice. The next requests use the same payment until it works. After a shop that
  // keeps nothing for a payment, only the one after the next request pays again.
  const worked = payments.length, fail = step => (...values) => [500, step(...values)[1], 'the work failed'];
  steps.splice(
    0, Infinity, offer('/failing'), take(fail(sell)), offer('/failing'), take(fail(sell)), offer('/failing'), take(sell), offer('/failing'), take(sell),
    offer('/careless'), take(fail(sell)), offer('/careless'), take(used), offer('/careless'), take(sell),
  );
  assert.deepEqual(await buy([...Array(4).fill(['/failing']), ...Array(3).fill(['/careless'])]), [
    [500, 'the work failed'], [500, 'the work failed'], [200, 'goods'], [200, 'goods'], [500, 'the work failed'], [402, ''], [200, 'goods'],
  ]);
  names.clear();
  assert.deepEqual(payments.slice(worked).map(([, hash]) => names.get(hash) ?? names.set(hash, names.size).get(hash)), [0, 0, 0, 1, 2, 2, 3]);

  // Some shops refuse without a receipt, or say something that nobody can read. A refusal is an outcome, so
  // neither the same address nor another one has to wait.
  const before = payments.length, from = performance.now(), again = offer('/rude', { error: 'pay_more' });
  steps.splice(
    0, Infinity, offer('/rude'), take(again), offer('/rude'), take(again), () => [402, { 'PAYMENT-REQUIRED': 'hello' }], offer('/polite'), take(sell),
  );
  assert.deepEqual(await buy([['/rude'], ['/rude'], ['/unreadable'], ['/polite']]), [
    [402, ''], [402, ''], ['Error', 'The shop wants a payment, but nobody can read its offer'], [200, 'goods'],
  ]);
  assert.equal(new Set(payments.slice(before).map(([, hash]) => hash)).size, 3);
  assert(performance.now() - from < 30_000);

  // A program, or the AI agent behind it, learns what to do about an empty wallet.
  lab.node.setBalance(0n);
  steps.splice(0, Infinity, offer('/paid'));
  const [[name, message, code]] = await buy([['/paid']]);
  assert.deepEqual([name, code], ['Error', 'insufficient_payer_balance']);
  assert.match(message, /^The wallet does not have enough coins\. docs\/PUBLIC_TESTNET_PAYMENT\.md shows/);

  // These shops deliver without a receipt, or with one that says nothing. The network has the payments, so
  // each of them has an outcome, and the next purchase does not wait for it.
  const odd = [{}, ...['', 'nonsense', 'null', '{}'].map(text => ({ 'PAYMENT-RESPONSE': Buffer.from(text).toString('base64') }))];
  lab.node.setBalance(BigInt(odd.length));
  steps.splice(0, Infinity, ...odd.flatMap((headers, index) => [offer(`/odd-${index}`), take(({ payload }) => {
    lab.node.publish(payload.transaction);
    lab.node.advance(1);
    return [200, headers, 'goods'];
  })]));
  const start = performance.now();
  assert.deepEqual(await buy(odd.map((_headers, index) => [`/odd-${index}`])), odd.map(() => [200, 'goods']));
  assert(performance.now() - start < 30_000);
});

test('a request that ends does not wait for its payment', async t => {
  const url = 'https://shop.example/paid', signed = Promise.withResolvers(), finished = Promise.withResolvers();
  const offered = encodeB64Json({ x402Version: 2, resource: { url }, accepts: [accepted] });
  t.mock.method(globalThis, 'fetch', async () => (
    Object.defineProperty(new Response(null, { status: 402, headers: { 'PAYMENT-REQUIRED': offered } }), 'url', { value: url })
  ));
  const payment = { x402Version: 2, resource: { url }, accepted, payload: { salt: 'b'.repeat(64), transaction: {} } };
  const pay = createFetchFor({ paidBefore: async () => null, goesOn() {}, isEarlier: () => false, createPaymentPayload: () => signed.promise, finish: async (...values) => finished.resolve(values) }, { [asset]: {} });
  await assert.rejects(pay(url, { signal: AbortSignal.timeout(50) }), { name: 'TimeoutError' });
  // The payment comes too late. The wallet keeps it for the next request to this address.
  signed.resolve(payment);
  const [late, receipt] = await finished.promise;
  assert.deepEqual([late.payload, receipt], [payment.payload, undefined]);
});

test('a request that ends does not wait until the wallet has looked for an earlier payment', { timeout: 30_000 }, async t => {
  const url = 'https://shop.example/paid', offered = encodeB64Json({ x402Version: 2, resource: { url }, accepts: [accepted] }), looked = Promise.withResolvers(), finished = Promise.withResolvers();
  t.mock.method(globalThis, 'fetch', async () => (
    Object.defineProperty(new Response(null, { status: 402, headers: { 'PAYMENT-REQUIRED': offered } }), 'url', { value: url })
  ));
  const pay = createFetchFor({ paidBefore: () => looked.promise, finish: async (...values) => finished.resolve(values), createPaymentPayload: () => assert.fail('nobody waits for it') }, { [asset]: {} });
  await assert.rejects(pay(url, { signal: AbortSignal.timeout(50) }), { name: 'TimeoutError' });
  // The next request can use what the wallet has found.
  looked.resolve('an earlier payment');
  assert.deepEqual(await finished.promise, ['an earlier payment']);
});

test('a request also ends while a reply does not go on', { timeout: 30_000 }, async t => {
  const server = createHttpServer(({ url, headers, socket }, response) => {
    const offered = encodeB64Json({ x402Version: 2, resource: { url: `http://127.0.0.1:${socket.localPort}${url}` }, accepts: [accepted] });
    const isPaid = headers['payment-signature'] !== undefined;
    if (url === '/paid' && !isPaid) return response.writeHead(402, { 'PAYMENT-REQUIRED': offered }).end();
    // The rest of this never comes.
    return response.writeHead(200, isPaid ? { 'PAYMENT-RESPONSE': encodeB64Json({ success: true, network, transaction: '' }) } : {}).write('half');
  });
  await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const reopened = [], pay = createFetchFor({
    createPaymentPayload: async ({ x402Version, resource }) => ({ x402Version, resource, accepted, payload: { salt: 'b'.repeat(64), transaction: {} } }),
    finish: async () => {}, isReplaced: () => false, goesOn() {}, isEarlier: () => false, paidBefore: async () => null, reopen: ({ resource }) => reopened.push(resource.url),
  }, { [asset]: {} });
  const origin = `http://127.0.0.1:${server.address().port}`;
  for (const path of ['/free', '/paid']) {
    const reply = await pay(origin + path, { signal: AbortSignal.timeout(1_000) });
    // Node.js can throw away the signal of a request that nobody needs any more.
    collectGarbage();
    await assert.rejects(reply.text(), { name: 'TimeoutError' }, path);
  }
  assert.deepEqual(reopened, [`${origin}/paid`]);
});

test('a request that waits for the network ends at once', { timeout: 30_000 }, async t => {
  const url = 'https://shop.example/paid', finished = [];
  t.mock.method(globalThis, 'fetch', async (input, { signal }) => {
    signal.throwIfAborted();
    const headers = input.headers.has('PAYMENT-SIGNATURE')
      ? { 'PAYMENT-RESPONSE': encodeB64Json({ success: false, errorReason: 'settlement_pending', network, transaction: '' }) }
      : { 'PAYMENT-REQUIRED': encodeB64Json({ x402Version: 2, resource: { url }, accepts: [accepted] }) };
    return Object.defineProperty(new Response(null, { status: 402, headers }), 'url', { value: url });
  });
  const pay = createFetchFor({
    createPaymentPayload: async ({ x402Version, resource }) => ({ x402Version, resource, accepted, payload: { salt: 'b'.repeat(64), transaction: {} } }),
    finish: async (_payment, receipt) => finished.push(receipt?.errorReason), isReplaced: () => false, goesOn() {}, isEarlier: () => false, paidBefore: async () => null,
  }, { [asset]: {} });
  const from = performance.now();
  await assert.rejects(pay(url, { signal: AbortSignal.timeout(200) }), { name: 'TimeoutError' });
  // It would send the payment again only after three seconds.
  assert(performance.now() - from < 2_000);
  assert.deepEqual(finished, ['settlement_pending', undefined]);
});
