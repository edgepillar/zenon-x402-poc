// A buyer has paid and got nothing, and the seller changes the price before the buyer comes back. The payment has to count for the
// price of then, and nobody may use that to pay an old price today.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { x402HTTPResourceServer, x402ResourceServer } from '@x402/core/server';
import { DatabaseSync } from 'node:sqlite';

import { OFFERED } from '../src/offered-resources.js';
import { ExactZenonServerScheme, paymentIdOf } from '../src/x402-exact-zenon-server-scheme.js';
import { PaidReplies, acceptOldPrices, acceptUsedPayments } from '../src/x402-paid-replies.js';
import { decodeB64Json, encodeB64Json } from '../src/x402-wire.js';
import { createZenonFacilitator } from '../src/zenon-facilitator.js';
import { ROOT, asset, createLab, createProject, mnemonic, network, programsOf } from '../test-support/command-lab.mjs';
import { accepted, openShop } from '../test-support/in-process-shop.mjs';
import { startTlsProxy } from '../test-support/tls-proxy.mjs';
import { PAYEE, createWorkspace, freePort } from '../test-support/workspace.mjs';

const PACKAGES = join(ROOT, 'test-support', 'official-packages', 'node_modules'), ORIGIN = 'https://shop.example';

/** An official server with two routes. `prices` can change at any time. Each work gives another number. */
async function openRoutes(t, { settings, folder }, prices, { works = () => true, description = () => 'A report' } = {}) {
  const file = join(folder, '..', 'replies.sqlite'), replies = new PaidReplies(file);
  t.after(() => replies.close());
  let count = 0;
  const open = async () => {
    const facilitator = acceptUsedPayments(createZenonFacilitator({ environment: settings, folder }));
    const official = new x402ResourceServer(facilitator).register(network, new ExactZenonServerScheme());
    const server = acceptOldPrices(official, replies);
    assert.equal(server, official);
    const http = new x402HTTPResourceServer(server, Object.fromEntries(Object.keys(prices).map(path => [`GET ${path}`, {
      description: description(), accepts: { scheme: 'exact', network, payTo: PAYEE, maxTimeoutSeconds: 60, price: () => ({ amount: prices[path], asset }) },
    }])));
    await http.initialize();
    return http;
  };
  let http = await open();
  /** The status, and the goods or the reason. Without a payment, the offer. */
  const ask = async (path, payment) => {
    const header = payment && encodeB64Json(payment), adapter = {
      getHeader: name => (name.toLowerCase() === 'payment-signature' ? header : undefined), getMethod: () => 'GET', getPath: () => path,
      getUrl: () => ORIGIN + path, getAcceptHeader: () => '', getUserAgent: () => '',
    };
    const result = await http.processHTTPRequest({ adapter, method: 'GET', path, paymentHeader: header });
    if (result.type === 'payment-error') {
      const { headers } = result.response, offer = headers['PAYMENT-REQUIRED'] && decodeB64Json(headers['PAYMENT-REQUIRED']);
      const receipt = headers['PAYMENT-RESPONSE'] && decodeB64Json(headers['PAYMENT-RESPONSE']);
      return payment === undefined ? offer : [402, receipt?.errorReason ?? offer?.error];
    }
    assert.equal(result.type, 'payment-verified');
    const settled = result.beforeHandlerSettlement ?? await http.processSettlement(result.paymentPayload, result.paymentRequirements);
    if (settled.success === false) return [402, settled.errorReason];
    const { status, body } = await replies.serve(paymentIdOf(header), async () => {
      if (!works()) return { status: 500, body: 'away' };
      return { body: `${path} ${count += 1}` };
    });
    return [status, String(body)];
  };
  return { ask, file, async restart() { http = await open(); } };
}

test('a payment that the network has counts for the price of then, and only for its own address', { timeout: 120_000 }, async t => {
  const shop = await openShop(t, { day: '100' }), prices = { '/cheap': '1', '/dear': '1' };
  shop.node.setBalance(50n);
  let isAway = true, description = 'A report';
  const routes = await openRoutes(t, shop, prices, { works: () => !isAway, description: () => description });
  const cheap = await shop.wallet.createPaymentPayload(await routes.ask('/cheap'));
  assert.deepEqual(await routes.ask('/cheap', cheap), [500, 'away']);
  await shop.wallet.finish(cheap, { success: true });

  // Everything about the offer changes, and the shop starts again.
  Object.assign(prices, { '/cheap': '7', '/dear': '9' });
  description = 'A better report';
  await routes.restart();
  // It is a payment for the cheap thing.
  assert.deepEqual((await routes.ask('/dear', cheap))[0], 402);
  // Everybody can read the hash of a block. Only the buyer knows what it is for.
  const forged = structuredClone(cheap);
  delete forged.payload.salt;
  assert.deepEqual(await routes.ask('/cheap', forged), [402, 'invalid_payload']);
  const another = structuredClone(cheap);
  another.accepted.amount = '2';
  assert.equal((await routes.ask('/cheap', another))[0], 402);
  isAway = false;
  for (let index = 0; index < 2; index += 1) assert.deepEqual(await routes.ask('/cheap', cheap), [200, '/cheap 1']);
  assert.equal(shop.node.published.length, 1);
  // The next purchase has the price of now.
  assert.equal((await routes.ask('/cheap')).accepts[0].amount, '7');
});

test('nobody can keep a cheap payment for a time with higher prices', { timeout: 120_000 }, async t => {
  const shop = await openShop(t, { day: '100' }), prices = { '/cheap': '1' };
  const routes = await openRoutes(t, shop, prices);
  shop.node.setBalance(50n);
  const early = await shop.wallet.createPaymentPayload(await routes.ask('/cheap'));
  // At this moment, the account has nothing. So the facilitator refuses the payment, and the network never sees it.
  shop.node.setBalance(0n);
  assert.deepEqual(await routes.ask('/cheap', early), [402, 'insufficient_funds']);
  prices['/cheap'] = '7';
  shop.node.setBalance(50n);
  assert.deepEqual(await routes.ask('/cheap', early), [402, 'No matching payment requirements']);
  assert.equal(shop.node.published.length, 0);
  prices['/cheap'] = '1';
  assert.deepEqual(await routes.ask('/cheap', early), [200, '/cheap 1']);
  const database = new DatabaseSync(routes.file, { readOnly: true });
  assert.deepEqual(database.prepare('SELECT payment FROM sent_payments').all().map(({ payment }) => payment), [`GET ${early.payload.transaction.hash}`]);
  database.close();
});

test('a payment for a cheap request is no way to an expensive one at the same address', { timeout: 120_000 }, async t => {
  const { settings, folder, wallet, node } = await openShop(t, { day: '100000' }), replies = new PaidReplies(join(folder, '..', 'replies.sqlite')), url = `${ORIGIN}/text`;
  t.after(() => replies.close());
  node.setBalance(100_000n);
  const official = new x402ResourceServer(acceptUsedPayments(createZenonFacilitator({ environment: settings, folder }))).register(network, new ExactZenonServerScheme());
  const factor = { GET: 1, POST: 10, PUT: 10 }, http = new x402HTTPResourceServer(acceptOldPrices(official, replies), Object.fromEntries(Object.keys(factor).map(method => [`${method} /text`, {
    // As in the example of our page: the price depends on the content.
    accepts: { scheme: 'exact', network, payTo: PAYEE, maxTimeoutSeconds: 60, price: ({ adapter }) => ({ amount: String(factor[method] * (adapter.getBody().length || 1)), asset }) },
  }])));
  await http.initialize();
  let works = false;
  /** The status, and what the shop has worked for. Without a payment, the offer. `length` is the header, which a request does not need. */
  const ask = async (method, body = '', payment = undefined, length = String(body.length)) => {
    const headers = { 'payment-signature': payment && encodeB64Json(payment), 'content-length': length }, adapter = {
      getHeader: name => headers[name.toLowerCase()], getMethod: () => method, getPath: () => '/text', getUrl: () => url, getAcceptHeader: () => '', getUserAgent: () => '', getBody: () => body,
    };
    const result = await http.processHTTPRequest({ adapter, method, path: '/text', paymentHeader: headers['payment-signature'] });
    if (result.type === 'payment-error') return payment === undefined ? decodeB64Json(result.response.headers['PAYMENT-REQUIRED']) : [result.response.status];
    const { status, body: goods } = await replies.serve(paymentIdOf(payment), async () => (works ? { body: `${method} ${body}` } : { status: 500, body: 'away' }));
    return [status, String(goods)];
  };
  const buy = async (method, body) => {
    const payment = await wallet.createPaymentPayload(await ask(method, body));
    works = false;
    assert.deepEqual(await ask(method, body, payment), [500, 'away']);
    // Somebody who cheats has no wallet that stops them.
    await wallet.finish(payment, { success: true });
    works = true;
    return payment;
  };
  // The work for the cheap request has failed, so nothing is kept for its payment, and it is good for another try.
  const long = 'x'.repeat(500), read = await buy('GET');
  for (const [method, body, length] of [['POST'], ['PUT'], ['POST', long], ['GET', long], ['POST', '', undefined], ['get', long]]) assert.deepEqual(await ask(method, body, read, length), [402], `${method} ${body?.length}`);
  assert.deepEqual(await ask('GET', '', read), [200, 'GET ']);
  const short = await buy('POST', 'ab');
  for (const [method, body, length] of [['POST', long], ['POST', long, undefined], ['PUT', long], ['GET', long]]) assert.deepEqual(await ask(method, body, short, length), [402], `${method} ${body.length}`);
  assert.deepEqual(await ask('POST', 'ab', short), [200, 'POST ab']);
  assert.deepEqual(node.published.map(({ amount }) => amount), ['1', '20']);

  // A request without content, such as one that buys credits, is good for the price of then with any method.
  const plain = await buy('POST');
  Object.assign(factor, { POST: 30, PUT: 50 });
  assert.deepEqual(await ask('POST', long, plain), [402]);
  assert.deepEqual(await ask('PUT', '', plain), [402]);
  assert.deepEqual(await ask('POST', '', plain), [200, 'POST ']);
});

/** An official server in small. The facilitator answers each payment when the test says so. */
function openSmallShop(t) {
  const { directory } = createWorkspace(t), replies = new PaidReplies(join(directory, 'replies.sqlite')), asked = [];
  t.after(() => replies.close());
  const server = acceptOldPrices({
    findMatchingRequirements: (offers, payment) => offers.find(offer => isDeepStrictEqual(offer, payment.accepted)),
    settlePayment: payment => new Promise((resolve, reject) => { asked.push({ payment, resolve, reject }); }),
  }, replies);
  /** What an address asks for now. */
  const offerAt = (url, amount) => {
    const offer = { ...accepted, amount };
    OFFERED.set(offer, { url });
    return offer;
  };
  const show = (payment, offer) => {
    const found = server.findMatchingRequirements([offer], payment);
    return found === undefined ? undefined : { settled: server.settlePayment(payment, found).catch(error => error) };
  };
  return { asked, offerAt, show };
}

test('a cheap payment of before stays worthless while the shop looks at it somewhere else', async t => {
  const [cheap, other] = ['https://shop.example/cheap', 'https://shop.example/other'], hash = 'a'.repeat(64), refused = { success: false, errorReason: 'invalid_exact_zenon_intent_mismatch' };
  // Signed for the other thing when that cost 1. The network has never got it, and now that thing costs 3.
  const old = { x402Version: 2, resource: { url: other }, accepted: { ...accepted, amount: '1' }, payload: { salt: 'b'.repeat(64), transaction: { hash } } };
  // The same payment, dressed up as one for the cheap thing. The facilitator sees that only when it checks it.
  const dressed = { ...structuredClone(old), resource: { url: cheap } };
  for (const [name, shown] of [['the same payment', old], ['a copy for the cheap thing', dressed]]) {
    const { asked, offerAt, show } = openSmallShop(t), dear = offerAt(other, '3');
    const trial = show(shown, offerAt(cheap, '1'));
    assert.notEqual(trial, undefined);
    assert.equal(show(old, dear), undefined, name);
    asked[0].resolve(refused);
    await trial.settled;
    assert.equal(show(old, dear), undefined, name);
  }
  // The facilitator is away, so nobody knows what became of the copy. That says nothing about the real one.
  const { asked, offerAt, show } = openSmallShop(t), trial = show(dressed, offerAt(cheap, '1'));
  asked[0].reject(new Error('fetch failed'));
  await trial.settled;
  assert.equal(show(old, offerAt(other, '3')), undefined);
});

test('a payment for the price of then is good while and after the shop tries it, also if nobody knows the outcome', async t => {
  const url = 'https://shop.example/other', payment = { x402Version: 2, resource: { url }, accepted: { ...accepted, amount: '1' }, payload: { salt: 'b'.repeat(64), transaction: { hash: 'a'.repeat(64) } } };
  const { asked, offerAt, show } = openSmallShop(t), first = show(payment, offerAt(url, '1')), dear = offerAt(url, '3');
  // The price rises while the facilitator still works.
  assert.notEqual(show(payment, dear), undefined);
  asked[0].reject(new Error('fetch failed'));
  await first.settled;
  const second = show(payment, dear);
  assert.equal(asked.at(-1).payment.accepted.amount, '1');
  asked.at(-1).resolve({ success: true });
  await second.settled;
  assert.notEqual(show(payment, dear), undefined);
  // The address stays the same.
  assert.equal(show(payment, offerAt('https://shop.example/dear', '3')), undefined);
});

test('a shop knows a payment that one of its copies has refused while another one took it', async t => {
  const { directory } = createWorkspace(t), replies = new PaidReplies(join(directory, 'replies.sqlite')), answers = [], resource = { url: 'https://shop.example/report' };
  t.after(() => replies.close());
  const copy = () => acceptOldPrices({ findMatchingRequirements() {}, settlePayment: () => new Promise(resolve => { answers.push(resolve); }) }, replies);
  const paymentOf = name => ({ x402Version: 2, resource, accepted, payload: { salt: name.repeat(64), transaction: { hash: name.repeat(64) } } });
  const [now, dear] = ['1', '3'].map(amount => ({ ...accepted, amount }));
  for (const offer of [now, dear]) OFFERED.set(offer, resource);
  const good = { success: true }, refused = { success: false, errorReason: 'invalid_exact_zenon_chain_state' }, isKnown = payment => copy().findMatchingRequirements([dear], payment) !== undefined;
  // The first copy heard from the network that the payment is there already, before or after the second one got the money.
  for (const [index, order] of [[1, 0], [0, 1]].entries()) {
    const payment = paymentOf(String(index)), settled = [copy(), copy()].map(server => server.settlePayment(payment, now));
    assert.equal(isKnown(payment), true);
    for (const place of order) {
      answers.splice(place, 1, answers[place](place === 0 ? refused : good));
      await settled[place];
    }
    assert.equal(isKnown(payment), true, `${order}`);
    answers.length = 0;
  }
  // Both refuse it.
  const payment = paymentOf('f'), settled = [copy(), copy()].map(server => server.settlePayment(payment, now));
  for (const answer of answers) answer(refused);
  await Promise.all(settled);
  assert.equal(isKnown(payment), false);
});

const BUYER = `
import { createZenonFetch } from 'zenon-x402-poc/fetch';
const pay = createZenonFetch({ limits: { zts1znnxxxxxxxxxxxxx9z4ulx: { payment: '1000000' } } });
const reply = await pay(process.argv[2]);
console.log('RESULT', reply.status, reply.ok ? await reply.text() : '');`;

const [, OFFICIAL] = /(import \{ wrapFetchWithPayment[\s\S]*?)\nconst reply = /.exec(readFileSync(join(ROOT, 'docs', 'OFFICIAL_X402_CLIENT.md'), 'utf8'));
const BUYERS = {
  'the paying fetch': BUYER,
  'the official client': `${OFFICIAL.replaceAll("'100000'", "'1000000'")}
const reply = await fetchWithPayment(process.argv[2]);
console.log('RESULT', reply.status, reply.ok ? await reply.text() : '');`,
};

for (const [name, buyerProgram] of Object.entries(BUYERS)) test(`a buyer with ${name} comes back to the shop of the page after a new price`, {
  timeout: 120_000, skip: existsSync(PACKAGES) ? false : 'The official packages are not installed',
}, async t => {
  const lab = await createLab(t), packages = readdirSync(PACKAGES).filter(name => !name.startsWith('.')).map(name => join(PACKAGES, name));
  const project = createProject(lab.directory, packages), PORT = String(await freePort()), origin = await startTlsProxy(t, lab.tls, Number(PORT));
  lab.node.setBalance(10_000_000n);
  mkdirSync(join(project, '.runtime'), { mode: 0o700 });
  const [program] = programsOf('SHOP_ON_A_SERVER.md', [['z1...', PAYEE], ["amount: '100000'", 'amount: process.env.PRICE']], 'js');
  const work = "    body: JSON.stringify({ report: '...' }),";
  assert(program.includes(work));
  const broken = program.replace(work, `    ...existsSync('broken') ? { status: 500, body: 'away' } : { body: JSON.stringify({ report: '...' }) },`);
  writeFileSync(join(project, 'shop.mjs'), `import { existsSync } from 'node:fs';\n${broken}`);
  writeFileSync(join(project, 'buyer.mjs'), buyerProgram);
  const open = async PRICE => {
    const shop = lab.start(join(project, 'shop.mjs'), [], { PORT, PRICE }, project);
    await shop.ready('Selling');
    return shop;
  };
  const start = () => lab.start(join(project, 'buyer.mjs'), [`${origin}/report`], { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: lab.certPath }, project);
  const buy = async () => (await start().output()).filter(line => line.startsWith('RESULT ')).join();
  const paid = () => lab.node.published.map(({ amount }) => amount);

  /** The last lines of the list of purchases. */
  const list = async () => (await lab.start('examples/wallet.mjs', ['purchases'], {}, project).output()).slice(-2);

  // The work fails after the payment.
  writeFileSync(join(project, 'broken'), '');
  let shop = await open('100000');
  assert.equal(await buy(), 'RESULT 500 ');
  assert.deepEqual(await list(), ['Paid: 0.001 ZNN', 'Paid without a reply: 0.001 ZNN']);
  await shop.stop();
  rmSync(join(project, 'broken'));
  shop = await open('200000');
  assert.equal(await buy(), 'RESULT 200 {"report":"..."}');
  assert.deepEqual(paid(), ['100000']);
  assert.equal((await list()).at(-1), 'Paid: 0.001 ZNN');

  // The buyer and the shop both stop while the network has the next payment.
  lab.node.hold(true);
  const buyer = start();
  await lab.waitUntil(() => paid().length === 2);
  await buyer.kill();
  await shop.kill();
  lab.node.hold(false);
  shop = await open('300000');
  for (const prices of [['100000', '200000'], ['100000', '200000', '300000']]) {
    assert.equal(await buy(), 'RESULT 200 {"report":"..."}');
    assert.deepEqual(paid(), prices);
  }
  await shop.stop();
});
