// A buyer who has never heard of a shop finds out where it sells credits, buys one and uses it. So do programs in any language, through the proxy.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';

import { readPurchases } from '../src/purchases.js';
import { X402Credits, creditNeeded } from '../src/x402-credits.js';
import { decodeB64Json, encodeB64Json } from '../src/x402-wire.js';
import { createFetchWithCredits } from '../src/zenon-credit-fetch.js';
import { asset, createLab, mnemonic } from '../test-support/command-lab.mjs';
import { offerFor, openShop } from '../test-support/in-process-shop.mjs';
import { PAYEE, freePort, isPrivate } from '../test-support/workspace.mjs';

const SHOP = 'https://shop.example';

/** A shop with credits for two requests at `/report`, whose `rules` a test can change, and a buyer. */
async function open(t, { day = '9' } = {}) {
  const { settle, node, directory, settings } = await openShop(t), { fetch } = globalThis, credits = new X402Credits(join(directory, 'credits.sqlite'));
  t.after(() => credits.close());
  const asked = [], rules = { buy: `${SHOP}/credits` }, price = url => new Response(null, { status: 402, headers: { 'PAYMENT-REQUIRED': encodeB64Json({ ...offerFor(), resource: { url } }) } });
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const request = new Request(input, init), { url, headers, method } = request, payment = headers.get('PAYMENT-SIGNATURE'), authorization = headers.get('Authorization');
    if (!url.startsWith(SHOP)) return fetch(input, init);
    asked.push(`${method} ${new URL(url).pathname} ${payment === null ? /^\w*/.exec(authorization ?? '')[0] : 'paid'}`.trim());
    const reply = async () => {
      if (new URL(url).pathname.startsWith('/credits')) {
        if (payment === null) return price(url);
        const receipt = await settle(decodeB64Json(payment));
        return Response.json(credits.open({ transaction: receipt.transaction, key: new URL(url).searchParams.get('key'), requests: 2 }), { headers: { 'PAYMENT-RESPONSE': encodeB64Json(receipt) } });
      }
      if (rules.isPriced || rules.priced === new URL(url).pathname) {
        if (payment === null) return price(url);
        return new Response('paid for this one', { headers: { 'PAYMENT-RESPONSE': encodeB64Json(await settle(decodeB64Json(payment))) } });
      }
      if (authorization === null || !authorization.startsWith('Credits ')) {
        const { status, headers: more, body } = creditNeeded(rules.buy);
        return Response.json(body, { status, headers: rules.headers ?? more });
      }
      const body = new Uint8Array(await request.arrayBuffer()), kept = await credits.serve({ authorization, method, url, body }, async () => ({ body: `${method} ${new URL(url).search} ${Buffer.from(body)} ${headers.get('X-More')}` }));
      return new Response(kept.body, { status: kept.status });
    };
    return Object.defineProperty(await reply(), 'url', { value: rules.url ?? url });
  });
  const creditFolder = join(directory, 'keys'), start = () => createFetchWithCredits({ limits: { [asset]: { day } }, environment: { ...settings, ZENON_MNEMONIC: mnemonic }, folder: join(directory, 'buyer'), creditFolder });
  return { node, asked, rules, start, creditFolder, folder: join(directory, 'buyer') };
}

test('a buyer finds the credit of a shop, buys it once and uses it', { timeout: 60_000 }, async t => {
  const { node, asked, start, creditFolder, folder } = await open(t), more = { headers: { 'X-More': 'yes' } };
  let ask = start();
  const post = { method: 'POST', body: 'one two', ...more }, read = async reply => [(await reply).status, await (await reply).text()];
  assert.deepEqual(await read(ask(`${SHOP}/report?a=1#top`, more)), [200, 'GET ?a=1  yes']);
  assert.deepEqual(asked.splice(0), ['GET /report', 'POST /credits', 'POST /credits paid', 'GET /report Credits']);
  // After that, the shop is known. A credit is good for everything that needs it there, also in a request with a content.
  assert.deepEqual(await read(ask(new Request(`${SHOP}/report?a=2`, post))), [200, 'POST ?a=2 one two yes']);
  assert.deepEqual([asked.splice(0), node.published.length], [['POST /report', 'POST /report Credits'], 1]);
  // It is used up, so this one buys the next. Requests at the same time share it.
  assert.deepEqual(await Promise.all(['3', '4'].map(a => read(ask(`${SHOP}/report?a=${a}`, more)))), [[200, 'GET ?a=3  yes'], [200, 'GET ?a=4  yes']]);
  assert.equal(node.published.length, 2);
  // The key stays in one private file for this shop, and the next start uses it.
  const files = readdirSync(creditFolder).filter(name => name.endsWith('.json'));
  assert.deepEqual([files.length, isPrivate(join(creditFolder, files[0])), readPurchases(folder).length], [1, true, 2]);
  assert.match(JSON.parse(readFileSync(join(creditFolder, files[0]), 'utf8')).privateKey, /PRIVATE KEY/);
  ask = start();
  assert.deepEqual(await read(ask(`${SHOP}/report?a=5`, more)), [200, 'GET ?a=5  yes']);
  assert.equal(node.published.length, 3);
  assert.deepEqual(await read(start()(`${SHOP}/report?a=6`, more)), [200, 'GET ?a=6  yes']);
  assert.equal(node.published.length, 3);
});

test('a shop that goes back to a price for each request gets no money for another credit', { timeout: 60_000 }, async t => {
  const { node, asked, rules, start } = await open(t), ask = start();
  assert.equal((await ask(`${SHOP}/report`)).status, 200);
  rules.isPriced = true;
  asked.length = 0;
  assert.equal(await (await ask(`${SHOP}/report`)).text(), 'paid for this one');
  assert.deepEqual([asked.splice(0), node.published.length], [['GET /report Credits', 'GET /report', 'GET /report paid'], 2]);
  // And once more to credits. What is left of the first one is still good.
  rules.isPriced = false;
  assert.equal((await ask(`${SHOP}/report`)).status, 200);
  assert.equal(node.published.length, 2);
});

test('a request pays for itself, also if another one has just bought a credit', { timeout: 60_000 }, async t => {
  const { node, asked, rules, start } = await open(t), ask = start();
  // The buyer learns that both addresses need a credit, and uses it up. Then one of them gets a price of its own.
  for (const path of ['/report', '/other']) assert.equal((await ask(`${SHOP}${path}`)).status, 200);
  rules.priced = '/other';
  asked.length = 0;
  const report = ask(`${SHOP}/report?a=2`);
  while (!asked.includes('POST /credits')) await new Promise(setImmediate);
  // This one waits for the credit that the other one buys. It has not paid for anything itself.
  const other = await ask(`${SHOP}/other`);
  assert.deepEqual([other.status, await other.text(), (await report).status, node.published.length], [200, 'paid for this one', 200, 3]);
});

test('nobody buys a credit for a strange answer', { timeout: 60_000 }, async t => {
  const { node, rules, start } = await open(t), ask = start(), statusOf = async (path = '/report', init) => (await ask(`${SHOP}${path}`, init)).status;
  for (const buy of ['https://evil.example/credits', 'http://shop.example/credits', 'https://shop.example.evil.example/credits', '//evil.example/credits', 'mailto:somebody', 'https://', '']) {
    rules.buy = buy;
    assert.equal(await statusOf(), 401, buy);
  }
  rules.buy = `${SHOP}/credits`;
  for (const value of ['Bearer realm="shop"', 'Credits', 'Credits buy=/credits', 'NoCredits buy="/credits"', undefined]) {
    rules.headers = value === undefined ? {} : { 'WWW-Authenticate': value };
    assert.equal(await statusOf(), 401, value);
  }
  rules.headers = undefined;
  // A HEAD brings no content, and the shop would refuse what somebody has signed for another address.
  assert.equal(await statusOf('/report', { method: 'HEAD' }), 401);
  rules.url = `${SHOP}/moved`;
  assert.equal(await statusOf(), 401);
  assert.equal(node.published.length, 0);
  rules.url = undefined;
  // Next to other ways to sign in, and without the name of the shop.
  rules.headers = { 'WWW-Authenticate': 'Bearer realm="shop", credits buy="/credits"' };
  assert.equal(await statusOf(), 200);
  assert.equal(node.published.length, 1);
});

test('the limits hold for credits too', { timeout: 60_000 }, async t => {
  const { node, start } = await open(t, { day: '1' }), ask = start();
  for (const _ of [1, 2]) assert.equal((await ask(`${SHOP}/report`)).status, 200);
  await assert.rejects(ask(`${SHOP}/report`), { code: 'spending_limit' });
  assert.equal(node.published.length, 1);
});

test('a service in any language sells credits to programs in any language', { timeout: 120_000 }, async t => {
  const lab = await createLab(t), [PORT, PAYING_PROXY_PORT] = (await Promise.all([freePort(), freePort()])).map(String), origin = `https://127.0.0.1:${PORT}`, seen = [];
  const service = createServer(async (request, response) => {
    seen.push(request.headers['x-paid-by']);
    response.end(`${request.method} ${request.url} ${(await request.toArray()).join('')}`);
  });
  await new Promise(resolve => { service.listen(0, '127.0.0.1', resolve); });
  t.after(() => service.close());
  await lab.start('examples/selling-proxy.mjs', [`http://127.0.0.1:${service.address().port}`, '3 requests=0.00000002', 'GET /report=credit', 'POST /words=credit', 'GET /single=0.00000001'], { PORT, ...lab.server }).ready('Selling 3 requests at POST ');
  // Without a wallet, the seller sees that buyers can pay. The simple client says where the credit is.
  const trust = { NODE_EXTRA_CA_CERTS: lab.certPath }, [place, price, ...more] = await lab.start('examples/check-shop.mjs', [`${origin}/report`], trust).output();
  assert.deepEqual([place, price, more.length], [`This needs a credit. Buyers get one at ${origin}/credits`, `Price: 0.00000002 ZNN, paid to ${PAYEE}`, 1]);
  assert.match(await lab.start('examples/official-client.mjs', [`${origin}/report`], { ...trust, ZENON_MNEMONIC: mnemonic }).failure(), new RegExp(`^Stopped: ${origin}/report needs a credit, which ${origin}/credits sells\\. Start examples/credits-client\\.mjs with both addresses$`, 'm'));
  assert.deepEqual([seen.length, lab.node.published.length], [0, 0]);
  await lab.start('examples/paying-proxy.mjs', ['2', '9'], { PAYING_PROXY_PORT, ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: lab.certPath }).ready('Paying at ');
  const address = readFileSync(join(lab.directory, '.runtime', 'paying-proxy.txt'), 'utf8').trim(), ask = async (path, init) => (await fetch(`${address}${origin}${path}`, init)).text();
  assert.equal(await ask('/report?a=1'), 'GET /report?a=1 ');
  assert.equal(await ask('/words', { method: 'POST', body: 'one two' }), 'POST /words one two');
  assert.equal(await ask('/report?a=2'), 'GET /report?a=2 ');
  assert.deepEqual(lab.node.published.map(({ amount }) => amount), ['2']);
  assert.equal(await ask('/single'), 'GET /single ');
  assert.deepEqual(lab.node.published.map(({ amount }) => amount), ['2', '1']);
  assert.deepEqual([new Set(seen).size, seen.length, seen[0]], [1, 4, lab.node.published[0].address]);
});
