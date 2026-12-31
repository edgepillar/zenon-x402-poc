import assert from 'node:assert/strict';
import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { decodeB64Json, encodeB64Json } from '../src/x402-wire.js';
import { createZenonCreditFetch } from '../src/zenon-credit-fetch.js';
import { X402Credits, createCreditFetch } from '../src/x402-credits.js';
import { ROOT, asset, createLab, createProject, mnemonic, programsOf } from '../test-support/command-lab.mjs';
import { offerFor, openShop } from '../test-support/in-process-shop.mjs';
import { PAYEE, freePort } from '../test-support/workspace.mjs';

const PRICE = '100000';
// After the request of the page, it asks about several topics at once and prints the replies.
const ASK = `
const replies = await Promise.all(process.argv.slice(2).map(async about => {
  try {
    const reply = await fetchWithCredit('ORIGIN/report?about=' + about), { about: topic, error } = await reply.json();
    return [reply.status, topic ?? error];
  } catch (error) { return [error.message]; }
}));
console.log('RESULT', JSON.stringify(replies));
`;

test('the program of the page buys credits when it needs them, within its limits', { timeout: 120_000 }, async t => {
  const { node, directory, certPath, server, start } = await createLab(t), project = createProject(directory);
  const [PORT, FACILITATOR_PORT] = (await Promise.all([freePort(), freePort()])).map(String), origin = `https://127.0.0.1:${PORT}`;
  node.setBalance(10n * BigInt(PRICE));
  await start('src/facilitator-cli.js', [], { FACILITATOR_PORT }).ready('x402 facilitator listening');
  const openShop = async settings => {
    const shop = start('examples/credits-server.mjs', [], { PORT, FACILITATOR_PORT, ...server, ZENON_AMOUNT: PRICE, ...settings });
    await shop.ready('Selling ');
    return shop;
  };
  // Three purchases are allowed in 24 hours.
  const [program] = programsOf('CREDITS.md', [['https://seller.example', origin], ["day: '1000000'", "day: '300000'"]]);
  writeFileSync(join(project, 'agent.mjs'), program + ASK.replace('ORIGIN', origin));
  const run = topics => start(join(project, 'agent.mjs'), topics, { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: certPath }, project);
  const ask = async (...topics) => {
    const output = await run(topics).output();
    return JSON.parse(output.find(line => line.startsWith('RESULT ')).slice(7));
  };
  const file = join(project, 'credit.json'), kept = () => JSON.parse(readFileSync(file, 'utf8')), key = () => kept().privateKey;

  // Five requests need three credits for two requests each. One request is left over.
  let shop = await openShop({ CREDIT_REQUESTS: '2' });
  const [, address, method] = /check-shop\.mjs "https:\/\/seller\.example(\S+)" (\w+)$/m.exec(readFileSync(join(ROOT, 'docs', 'CREDITS.md'), 'utf8'));
  const checked = await start('examples/check-shop.mjs', [origin + address, method], { NODE_EXTRA_CA_CERTS: certPath }).output();
  assert.deepEqual([checked[0], checked.length, node.published.length], [`Price: 0.001 ZNN, paid to ${PAYEE}`, 2, 0]);
  assert.deepEqual(await ask('a', 'b', 'c', 'd'), ['a', 'b', 'c', 'd'].map(about => [200, about]));
  assert.deepEqual(node.published.map(({ toAddress, amount }) => [toAddress, amount]), Array(3).fill([PAYEE, PRICE]));
  const [[refusal]] = await ask('e');
  assert.match(refusal, /The price is 0\.001 ZNN, and 0\.003 ZNN of the 0\.003 ZNN for 24 hours/);
  await shop.stop();

  // The key of the refused purchase is good for the next one.
  const waiting = key();
  shop = await openShop({ CREDIT_REQUESTS: '1' });
  writeFileSync(join(project, 'agent.mjs'), program.replace("day: '300000'", "day: '1000000'") + ASK.replace('ORIGIN', origin));
  assert.deepEqual(await ask(), []);
  assert.deepEqual([key(), node.published.length], [waiting, 4]);
  await shop.stop();
  // A program has paid and stopped before it could keep its credit. It gets the same one again, and
  // buys another one only when nothing is left of it.
  shop = await openShop({ CREDIT_REQUESTS: '3' });
  rmSync(file);
  assert.deepEqual(await ask(), []);
  const bought = kept();
  writeFileSync(file, JSON.stringify({ privateKey: bought.privateKey }));
  assert.deepEqual(await ask('f'), [[200, 'f']]);
  assert.deepEqual([kept(), node.published.length], [bought, 5]);
  assert.deepEqual(await ask('g'), [[200, 'g']]);
  assert.equal(node.published.length, 6);
  await shop.stop();
  // The same after the seller has doubled the price. The payment of before still opens its credit.
  writeFileSync(file, JSON.stringify({ privateKey: kept().privateKey }));
  shop = await openShop({ CREDIT_REQUESTS: '3', ZENON_AMOUNT: String(2 * PRICE) });
  // The request of the page is the last one of this credit. Only the next one needs a new credit for the new price.
  const [[tooDear]] = await ask('h');
  assert.match(tooDear, /^The price is 0\.002 ZNN, but one payment may cost at most 0\.001 ZNN$/);
  assert.equal(node.published.length, 6);
  await shop.stop();
  // A seller of empty credits gets no more than one payment.
  shop = await openShop({ CREDIT_REQUESTS: '0' });
  rmSync(file);
  assert.match(await run([]).failure(), /The seller took the payment and gave no credit for it\. .* To pay anew, delete credit\.json/);
  assert.equal(node.published.length, 7);
  await shop.stop();
});

test('programs that share a file also share its credit', { timeout: 120_000 }, async t => {
  const { node, directory, certPath, server, start } = await createLab(t), project = createProject(directory), PORT = String(await freePort());
  node.setBalance(10n * BigInt(PRICE));
  await start('examples/credits-server.mjs', [], { PORT, ...server, ZENON_AMOUNT: PRICE, CREDIT_REQUESTS: '8' }).ready('Selling ');
  const origin = `https://127.0.0.1:${PORT}`, [program] = programsOf('CREDITS.md', [['https://seller.example', origin]]);
  writeFileSync(join(project, 'agent.mjs'), program + ASK.replace('ORIGIN', origin));
  const ask = async (...topics) => {
    const output = await start(join(project, 'agent.mjs'), topics, { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: certPath }, project).output();
    return JSON.parse(output.find(line => line.startsWith('RESULT ')).slice(7));
  };
  // Three of them start at the same moment. Their first request and two more use the credit that one of them buys.
  const all = [['a', 'b'], ['c'], ['d', 'e']], replies = await Promise.all(all.map(topics => ask(...topics)));
  assert.deepEqual(replies, all.map(topics => topics.map(about => [200, about])));
  assert.equal(node.published.length, 1);
  // Nothing is left of it, and the next three share another one.
  assert.deepEqual(await Promise.all(['f', 'g', 'h'].map(topic => ask(topic))), ['f', 'g', 'h'].map(about => [[200, about]]));
  assert.equal(node.published.length, 2);
});

test('a dishonest seller of credits gets one payment, and a bad credit is not kept', { timeout: 60_000 }, async t => {
  const { settle, node, directory, settings } = await openShop(t), { fetch } = globalThis, name = 'a'.repeat(64);
  const file = join(directory, 'credit.json'), kept = () => JSON.parse(readFileSync(file, 'utf8')).credit;
  let sold, lies = false, price = '1', report = [null, { status: 402 }];
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const request = new Request(input, init), payment = request.headers.get('PAYMENT-SIGNATURE');
    if (!request.url.startsWith('https://shop.example/')) return fetch(input, init);
    const reply = async () => {
      if (request.url.endsWith('/report')) return new Response(...report);
      if (lies && payment !== null) return new Response('nothing', { headers: { 'PAYMENT-RESPONSE': encodeB64Json({ success: true, network: offerFor().accepts[0].network, transaction: '' }) } });
      if (payment !== null) {
        const receipt = await settle(decodeB64Json(payment));
        // It gives the same credit again for a used payment.
        const headers = { 'PAYMENT-RESPONSE': encodeB64Json(receipt.errorReason === 'duplicate_settlement' ? { success: true } : receipt) };
        return new Response(sold, { headers });
      }
      const offer = { ...offerFor(), accepts: [{ ...offerFor().accepts[0], amount: price }], resource: { url: request.url } };
      return new Response(null, { status: 402, headers: { 'PAYMENT-REQUIRED': encodeB64Json(offer) } });
    };
    return Object.defineProperty(await reply(), 'url', { value: request.url });
  });
  const start = () => createZenonCreditFetch({
    credits: 'https://shop.example/credits', file, folder: join(directory, 'buyer'), limits: { [asset]: { day: '9' } },
    environment: { ...settings, ZENON_MNEMONIC: mnemonic },
  });
  const ask = async pay => { try { return (await pay('https://shop.example/report')).status; } catch (error) { return error.message; } };

  // Nobody can use these. The payment stays good for the right credit, also after a restart.
  const nothing = `The seller took the payment and gave no credit for it. The next request asks again. To pay anew, delete ${file}`;
  let pay = start();
  for (sold of ['an error page', 'null', '{}', '{"requests":100}', '{"credit":"my\\ncredit","requests":100}', `{"credit":"${name}","requests":0}`]) {
    assert.deepEqual([await ask(pay), kept(), node.published.length], [nothing, undefined, 1], sold);
    pay = start();
  }
  // This one says that the credit is used up before anybody has used it. After the first payment, which
  // comes from an earlier start, that may be right. Then it gets one more, and no other one.
  sold = `{"credit":"${name}","requests":100,"left":0}`;
  assert.deepEqual([await ask(pay), await ask(pay), kept(), node.published.length], [402, 402, name, 2]);
  // The program stops before it has paid for its key. The next start pays for it, so nothing can be used of it yet.
  writeFileSync(file, JSON.stringify({ privateKey: generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }) }));
  assert.deepEqual([await ask(start()), kept(), node.published.length], [402, name, 3]);
  // An earlier start had a receipt for its payment, but the seller has not used it and asks for another price now. This
  // start pays anew, so again nothing can be used of the credit.
  writeFileSync(file, JSON.stringify({ privateKey: generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }) }));
  lies = true;
  assert.deepEqual([await ask(start()), node.published.length], [nothing, 3]);
  lies = false;
  price = '2';
  assert.deepEqual([await ask(start()), kept(), node.published.length], [402, name, 4]);
  // A file of an older version can have a credit that never worked.
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), credit: 'bad' }));
  sold = `{"credit":"${name}","requests":100}`;
  assert.deepEqual([await ask(start()), kept(), node.published.length], [402, name, 4]);
  // It says again and again that it does not know the credit. That is good for a look at the old payment, and not for a new one. With other
  // words, 401 has nothing to do with the credit.
  for (report of ['{"error":"unknown_credit"}', '{"error":"unknown_credit","more":"' + 'x'.repeat(100) + '"}', '{"error":"no_access"}', 'null', null].map(text => [text, { status: 401 }])) {
    pay = start();
    assert.deepEqual([await ask(pay), await ask(pay), kept(), node.published.length], [401, 401, name, 4], report[0]);
  }
});

test('a lost reply needs no new credit, also if it was the last one of its credit', { timeout: 60_000 }, async t => {
  const { settle, node, directory, settings } = await openShop(t), { fetch } = globalThis, credits = new X402Credits(join(directory, 'credits.sqlite'));
  t.after(() => credits.close());
  let served = 0, lose = true, isOpen = true, granted = 1;
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const request = new Request(input, init), { url, headers, method } = request, payment = headers.get('PAYMENT-SIGNATURE');
    if (!url.startsWith('https://shop.example/')) return fetch(input, init);
    const reply = async () => {
      if (url.includes('/report')) {
        if (!isOpen) throw new TypeError('fetch failed');
        const { status, body } = await credits.serve({ authorization: headers.get('Authorization'), method, url }, async () => ({ body: `reply ${served += 1}` }));
        return new Response(lose ? new ReadableStream({ pull(controller) { controller.error(new TypeError('terminated')); } }) : body, { status });
      }
      if (payment === null) return new Response(null, { status: 402, headers: { 'PAYMENT-REQUIRED': encodeB64Json({ ...offerFor(), resource: { url } }) } });
      const receipt = await settle(decodeB64Json(payment));
      const credit = credits.open({ transaction: receipt.transaction, key: new URL(url).searchParams.get('key'), requests: granted });
      return Response.json(credit, { headers: { 'PAYMENT-RESPONSE': encodeB64Json(receipt) } });
    };
    return Object.defineProperty(await reply(), 'url', { value: url });
  });
  const pay = createZenonCreditFetch({
    credits: 'https://shop.example/credits', file: join(directory, 'credit.json'), folder: join(directory, 'buyer'), limits: { [asset]: { day: '9' } },
    environment: { ...settings, ZENON_MNEMONIC: mnemonic },
  });
  const ask = async topic => {
    try { return [await (await pay(`https://shop.example/report?about=${topic}`)).text(), node.published.length]; } catch (error) { return error.message; }
  };
  assert.equal(await ask('a'), 'terminated');
  lose = false;
  // The credit was for one request. Another one needs the next credit, and the lost one does not.
  assert.deepEqual([await ask('b'), await ask('a')], [['reply 2', 2], ['reply 1', 2]]);
  // This request never arrives, and another program uses what is left of the credit. So the next one for the same needs a new credit.
  granted = 2;
  assert.deepEqual(await ask('first'), ['reply 3', 3]);
  granted = 1;
  isOpen = false;
  assert.equal(await ask('c'), 'fetch failed');
  isOpen = true;
  const { privateKey, credit } = JSON.parse(readFileSync(join(directory, 'credit.json'), 'utf8'));
  const other = await createCreditFetch({ privateKey: createPrivateKey(privateKey), credit })('https://shop.example/report?about=other');
  assert.deepEqual([await other.text(), node.published.length], ['reply 4', 3]);
  assert.deepEqual([await ask('c'), await ask('d')], [['reply 5', 4], ['reply 6', 5]]);
});

test('requests at the same time with a new credit all get their answers', { timeout: 60_000 }, async t => {
  const { settle, node, directory, settings } = await openShop(t), { fetch } = globalThis, credits = new X402Credits(join(directory, 'credits.sqlite'));
  t.after(() => credits.close());
  node.setBalance(1_000n);
  let granted = 2;
  // A refusal is faster than any work, so it arrives before the first answer.
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const { url, headers, method } = new Request(input, init), payment = headers.get('PAYMENT-SIGNATURE');
    if (!url.startsWith('https://shop.example/')) return fetch(input, init);
    const reply = async () => {
      if (url.includes('/report')) {
        const { status, body } = await credits.serve({ authorization: headers.get('Authorization'), method, url, cost: url.includes('size=large') ? 4 : 1 }, async () => {
          await new Promise(resolve => { setTimeout(resolve, 200); });
          return { body: `about ${new URL(url).searchParams.get('about')}` };
        });
        return new Response(body, { status });
      }
      if (payment === null) return new Response(null, { status: 402, headers: { 'PAYMENT-REQUIRED': encodeB64Json({ ...offerFor(), resource: { url } }) } });
      const receipt = await settle(decodeB64Json(payment));
      return Response.json(credits.open({ transaction: receipt.transaction, key: new URL(url).searchParams.get('key'), requests: granted }), { headers: { 'PAYMENT-RESPONSE': encodeB64Json(receipt) } });
    };
    return Object.defineProperty(await reply(), 'url', { value: url });
  });
  const start = name => createZenonCreditFetch({
    credits: 'https://shop.example/credits', file: join(directory, `${name}.json`), folder: join(directory, 'buyer'), limits: { [asset]: { day: '99' } },
    environment: { ...settings, ZENON_MNEMONIC: mnemonic },
  });
  const askAll = async (ask, size, topics) => {
    const replies = await Promise.all(topics.map(async about => (await ask(`https://shop.example/report?about=${about}&size=${size}`)).text()));
    assert.deepEqual(replies, topics.map(about => `about ${about}`));
    return node.published.length;
  };
  assert.equal(await askAll(start('small'), 'small', ['a', 'b', 'c', 'd', 'e']), 3);
  // Two of these use up a credit for ten requests. The buyer does not know what they cost, only that there are fewer than ten of them.
  granted = 10;
  assert.equal(await askAll(start('large'), 'large', ['f', 'g', 'h', 'i', 'j']), 3 + 3);
});
