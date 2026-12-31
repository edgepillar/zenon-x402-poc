// Buyers of credits ask an honest shop many questions at the same moment, over a bad connection, and start again now and then. Every question gets its
// answer, is charged once, and no part of a credit is left behind that is still good for something.
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { StoredZenonPayments } from '../src/stored-zenon-payments.js';
import { X402Credits, creditNeeded } from '../src/x402-credits.js';
import { PaidReplies } from '../src/x402-paid-replies.js';
import { decodeB64Json, encodeB64Json } from '../src/x402-wire.js';
import { createCreditFetchFor, createFetchWithCreditsFor } from '../src/zenon-credit-fetch.js';
import { asset, network } from '../test-support/command-lab.mjs';
import { createNetwork, offerAt, skipPauses } from '../test-support/quick-network.mjs';
import { createDice } from '../test-support/strange.mjs';

// A long game has another value, for example TRIAL_ROUNDS=1000.
const { TRIAL_ROUNDS = '40', SEED } = process.env, SHOP = 'https://shop.example', CREDITS = `${SHOP}/credits`;

/**
 * Plays with the program that `buyerOf` makes. With `hasPrices`, some addresses of the shop have a price of their own, and the shop changes its mind about
 * that. Then the buyer has to find out what each address needs.
 */
async function play(t, buyerOf, hasPrices) {
  skipPauses(t, { isReal: true });
  const directory = mkdtempSync(join(tmpdir(), 'credit-buyers-')), counts = { questions: 0, payments: 0, troubles: 0, starts: 0, ...hasPrices ? { single: 0, changes: 0 } : {} };
  t.after(() => rmSync(directory, { recursive: true }));
  for (let round = 0; round < Number(TRIAL_ROUNDS); round += 1) {
    const seed = Number(SEED ?? randomInt(2 ** 31)), { roll, pick } = createDice(seed), where = `seed ${seed}`, folder = join(directory, String(round));
    const chain = createNetwork(), credits = new X402Credits(join(directory, `${round}.sqlite`)), replies = new PaidReplies(join(directory, `${round}-replies.sqlite`)), single = new Map(), requests = pick([1, 2, 3, 5, 10]), costs = [0, 1, 1, 2, 4].filter(cost => cost <= requests), badness = pick([0, 0, 0.1, 0.3]);
    const costOf = url => Number(new URL(url).searchParams.get('cost')), opened = new Set(), wait = async () => { for (let left = pick([0, 1, 3, 9]); left > 0; left -= 1) await new Promise(setImmediate); };
    /** Whether a question at this place has a price of its own at the moment. */
    const priced = new Set(), placeOf = url => new URL(url).pathname;
    const isTrouble = () => roll() < badness && (counts.troubles += 1) > 0;
    t.mock.method(globalThis, 'fetch', async (input, init) => {
      const request = new Request(input, init), { url, method, headers } = request, header = headers.get('PAYMENT-SIGNATURE');
      await wait();
      if (isTrouble()) throw new TypeError('fetch failed');
      const answer = async () => {
        if (!url.startsWith(CREDITS) && header !== null) {
          // The same payment always gets the same answer, also if this address needs a credit by now.
          const payment = decodeB64Json(header), { transaction: { hash } } = payment.payload;
          chain.publish(payment);
          assert(chain.has(payment), `${where}: the shop got a payment that another one had replaced`);
          assert.equal(payment.resource.url, url);
          single.set(hash, url);
          const { status, body } = await replies.serve(hash, async () => {
            await wait();
            return isTrouble() ? { status: 500, body: 'broken' } : { body: `answer to ${url}` };
          });
          return new Response(body, { status, headers: { 'PAYMENT-RESPONSE': encodeB64Json({ success: true, network, transaction: hash }) } });
        }
        if (!url.startsWith(CREDITS) && priced.has(placeOf(url))) return new Response(null, { status: 402, headers: { 'PAYMENT-REQUIRED': encodeB64Json({ x402Version: 2, resource: { url }, accepts: [offerAt('1')] }) } });
        if (!url.startsWith(CREDITS) && !headers.has('Authorization')) {
          const { status, headers: more, body } = creditNeeded(CREDITS);
          return Response.json(body, { status, headers: more });
        }
        // A shop can also answer without a charge, for example while its server is away.
        if (!url.startsWith(CREDITS) && costOf(url) === 0) return new Response(`answer to ${url}`);
        if (!url.startsWith(CREDITS)) {
          const { status, body } = await credits.serve({ authorization: headers.get('Authorization'), method, url, cost: costOf(url) }, async () => {
            await wait();
            return isTrouble() ? { status: 500, body: 'broken' } : { body: `answer to ${url}` };
          });
          return new Response(body, { status });
        }
        if (header === null) return new Response(null, { status: 402, headers: { 'PAYMENT-REQUIRED': encodeB64Json({ x402Version: 2, resource: { url }, accepts: [offerAt('1')] }) } });
        const payment = decodeB64Json(header), { transaction: { hash } } = payment.payload, transaction = hash.padStart(64, '0');
        chain.publish(payment);
        assert(chain.has(payment), `${where}: the shop got a payment that another one had replaced`);
        opened.add(transaction);
        return Response.json(credits.open({ transaction, key: new URL(url).searchParams.get('key'), requests }), { headers: { 'PAYMENT-RESPONSE': encodeB64Json({ success: true, network, transaction: hash }) } });
      };
      const reply = await answer();
      await wait();
      // The shop has done its work, and the buyer does not hear of it.
      if (isTrouble()) throw new TypeError('fetch failed');
      return Object.defineProperty(reply, 'url', { value: url });
    });

    const start = () => buyerOf(new StoredZenonPayments(chain.clientOf('z1a'), { folder }), join(directory, `${round}-credits`));
    // Some rounds have two programs with the same file. A new start forgets which requests have lost their replies, so those can be charged twice.
    const programs = Array.from({ length: pick([1, 1, 2]) }, start), startsAgain = roll() < 0.3;
    const costOfAll = new Map();
    // After a mistake, the other questions end too.
    let number = 0, changes = 0, refusals = 0, isOver = false;
    async function ask(url) {
      let program = pick(programs);
      for (let tries = 0; !isOver; tries += 1) {
        assert(tries < 200, `${where}: no answer to ${url}`);
        const before = changes;
        let status, text;
        try {
          const reply = await program(url);
          ({ status } = reply);
          text = await reply.text();
        } catch (error) { text = error.message; }
        if (status === 200) return assert.equal(text, `answer to ${url}`, where);
        if (hasPrices && [401, 402].includes(status)) {
          // The shop can change its mind while this request runs. Or a request buys a credit, and only then hears that this address has a price by now. It does
          // not pay twice, so the next one has to.
          if (changes === before) refusals += 1;
          continue;
        }
        // The shop is honest, so a buyer never hears that a credit is no good.
        assert(status === undefined || status >= 500, `${where}: ${status} ${text}`);
        assert(badness > 0, `${where}: ${status} ${text}`);
        // Another start asks once more.
        if (!programs.includes(program)) program = pick(programs);
      }
    }
    await Promise.all(Array.from({ length: pick([1, 2, 5, 8]) }, async () => {
      for (let left = pick([1, 3, 6]); left > 0; left -= 1) {
        const cost = pick(costs), place = hasPrices ? pick(['/a', '/b', '/c']) : '/report';
        if (hasPrices && roll() < 0.1) {
          priced[priced.has(place) ? 'delete' : 'add'](place);
          counts.changes += 1;
          changes += 1;
        }
        const url = `${SHOP}${place}?number=${number += 1}&cost=${cost}`;
        costOfAll.set(url, cost);
        await ask(url).catch(error => {
          isOver = true;
          throw error;
        });
        if (startsAgain && roll() < 0.1) {
          programs[Math.floor(roll() * programs.length)] = start();
          counts.starts += 1;
        }
      }
    }));
    counts.questions += number;
    counts.payments += opened.size;
    assert.equal(chain.sold(), opened.size + single.size, `${where}: a payment has bought nothing`);
    if (hasPrices) counts.single += single.size;
    // Each credit was bought by one request, so it can keep only that one from paying.
    assert(refusals <= opened.size, `${where}: ${refusals} requests without an answer after ${opened.size} credits`);
    // Nobody pays twice for a question. What was paid for by itself needs no credit.
    assert.equal(new Set(single.values()).size, single.size, `${where}: two payments for one question`);
    const charged = [...costOfAll].filter(([url]) => ![...single.values()].includes(url)).reduce((sum, [, cost]) => sum + cost, 0);
    const unused = credits.unused(), used = opened.size * requests - unused.reduce((sum, { left }) => sum + left, 0);
    // If a reply got lost, and the shop has a price for this question by now, the buyer cannot know that a credit has paid for it.
    if (startsAgain || (changes > 0 && badness > 0)) assert(used >= charged, `${where}: ${used} parts for questions that cost ${charged}`);
    else assert.equal(used, charged, `${where}: ${used} parts for questions that cost ${charged}`);
    // The last credit can have anything left. An earlier one has less than the most expensive question costs.
    const wasted = unused.filter(({ left }) => left >= Math.max(...costs));
    assert(wasted.length <= 1, `${where}: ${JSON.stringify(unused)}`);
    credits.close();
    replies.close();
  }
  t.diagnostic(JSON.stringify(counts));
  assert(Object.values(counts).every(count => count > 0), JSON.stringify(counts));
}

const options = { timeout: 100_000 + 2_000 * Number(TRIAL_ROUNDS) };
test('many questions at once are each answered and charged once', options, t => (
  play(t, (wallet, folder) => createCreditFetchFor(wallet, { credits: CREDITS, file: `${folder}.json`, limits: { [asset]: {} } }), false)
));

test('so are they in a shop that sells single answers too and changes its mind', options, t => (
  play(t, (wallet, folder) => createFetchWithCreditsFor(wallet, { creditFolder: folder, limits: { [asset]: {} } }), true)
));
