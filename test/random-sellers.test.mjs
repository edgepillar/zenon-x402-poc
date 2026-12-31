// Thousands of sellers who cheat at random, against the real files of a wallet. A seller can use every payment that it
// has seen, at any moment. Each call of a buyer may cost one payment at most, however many accounts the wallet has.
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';

import { SeveralAccounts, folderOf } from '../src/several-accounts.js';
import { StoredZenonPayments } from '../src/stored-zenon-payments.js';
import { decodeB64Json, encodeB64Json } from '../src/x402-wire.js';
import { createCreditFetchFor, createFetchWithCreditsFor } from '../src/zenon-credit-fetch.js';
import { createFetchFor } from '../src/zenon-fetch.js';
import { creditNeeded } from '../src/x402-credits.js';
import { asset, network } from '../test-support/command-lab.mjs';
import { WORDS, createNetwork, offerAt, skipPauses } from '../test-support/quick-network.mjs';
import { createDice } from '../test-support/strange.mjs';

// A long game has another value, for example TRIAL_ROUNDS=6000.
const { TRIAL_ROUNDS = '400' } = process.env, ROUNDS = Number(TRIAL_ROUNDS), TIMEOUT_MS = 100_000 + ROUNDS * 1_000, CALLS = 4, ADDRESS = 'https://shop.example/goods', CREDITS = 'https://shop.example/credits', PAGES = [`${ADDRESS}?of=ZNN`, `${ADDRESS}?of=QSR`];

/** `goodsFor` makes what the seller gives for a payment. */
function createSeller({ roll, pick }, chain, goodsFor = () => 'goods') {
  const seen = [], cheats = () => { for (const payment of seen) if (roll() < 0.3) chain.publish(payment); };
  return async (input, init) => {
    const { url, headers } = new Request(input, init), header = headers.get('PAYMENT-SIGNATURE'), payment = header && decodeB64Json(header);
    if (payment && roll() < 0.9) seen.push(payment);
    cheats();
    if (roll() < 0.05) throw new TypeError('fetch failed');
    const error = pick(WORDS), offer = {
      x402Version: 2, resource: { url: pick([url, url, url, ADDRESS]) }, accepts: [offerAt(pick(['1', '1', '2', '3']))], ...payment && error !== undefined ? { error } : {},
    };
    const answers = {}, status = payment ? pick([200, 402, 402, 402, 409, 409, 500, 502, 429]) : 402;
    if (status === 402 && roll() < 0.9) answers['PAYMENT-REQUIRED'] = encodeB64Json(offer);
    if (payment && roll() < 0.5) {
      const success = status === 200 || roll() < (status === 409 ? 0.7 : 0.1);
      answers['PAYMENT-RESPONSE'] = encodeB64Json({ success, network, transaction: '', ...success ? {} : { errorReason: error ?? 'refused' } });
    }
    cheats();
    return Object.defineProperty(new Response(goodsFor(status), { status, headers: answers }), 'url', { value: url });
  };
}

/**
 * Buys from many sellers and counts what each call has cost. `sellerOf` makes a seller, and `buyerOf` the program of a buyer, which
 * can start again between two calls.
 */
async function buyFromMany(t, sellerOf, buyerOf) {
  skipPauses(t);
  const directory = mkdtempSync(join(tmpdir(), 'random-sellers-')), most = {};
  t.after(() => rmSync(directory, { recursive: true }));
  for (const seed of [1, randomInt(2 ** 31)]) {
    const dice = createDice(seed);
    for (let round = 0; round < ROUNDS / 2; round += 1) {
      const chain = createNetwork(), folder = join(directory, `${seed}-${round}`), accounts = dice.pick([1, 1, 3]);
      t.mock.method(globalThis, 'fetch', sellerOf(dice, chain));
      const open = () => {
        const wallets = Array.from({ length: accounts }, (_, index) => (
          new StoredZenonPayments(chain.clientOf(`z1${index}`), { folder: index === 0 ? folder : folderOf(folder, index) })
        ));
        return buyerOf(accounts === 1 ? wallets[0] : new SeveralAccounts(wallets), folder);
      };
      let pay = open();
      for (let call = 1; call <= CALLS; call += 1) {
        const before = chain.sold(), page = dice.pick(PAGES);
        const outcome = await pay(page).then(({ status }) => status, error => error.message);
        const cost = chain.sold() - before;
        most[cost] = (most[cost] ?? 0) + 1;
        assert(chain.sold() <= call, `seed ${seed}, round ${round}, call ${call}, ${accounts} account(s): ${chain.sold()} payments, the last one with ${outcome}`);
        // Sometimes the program starts again.
        if (dice.roll() < 0.3) pay = open();
      }
    }
  }
  t.diagnostic(JSON.stringify(most));
  assert(most[1] > ROUNDS / 4, JSON.stringify(most));
}

test('no seller gets more than one payment for a call', { timeout: TIMEOUT_MS }, t => (
  buyFromMany(t, createSeller, wallet => createFetchFor(wallet, { [asset]: {} }))
));

/** It sells credits, which may be good for nothing, and answers what it likes to those who use them. */
function createCreditSeller(dice, chain) {
  const { roll, pick } = dice, sell = createSeller(dice, chain, status => (status === 200 ? JSON.stringify({
    credit: pick(['a', 'b', 'c', 'nothing']).repeat(64).slice(0, 64), requests: pick([1, 1, 2, 100, 0, -1, 'many', undefined]), left: pick([undefined, undefined, 0, 1, 100]),
  }) : 'no credit'));
  return async (input, init) => {
    if (new Request(input, init).url.startsWith(CREDITS)) return sell(input, init);
    if (roll() < 0.05) throw new TypeError('fetch failed');
    const body = roll() < 0.8 ? 'goods' : new ReadableStream({ pull(controller) { controller.error(new TypeError('terminated')); } });
    // It can also say that it has never heard of the credit, whether that is true or not.
    if (roll() < 0.15) return new Response('{"error":"unknown_credit"}', { status: 401 });
    return new Response(body, { status: pick([200, 200, 200, 402, 402, 401, 409, 410, 500, 503, 429]) });
  };
}

test('no seller of credits gets more than one payment for a call', { timeout: TIMEOUT_MS }, t => (
  buyFromMany(t, createCreditSeller, (wallet, folder) => {
    const ask = createCreditFetchFor(wallet, { credits: CREDITS, file: join(folder, '..', `${basename(folder)}.credit`), limits: { [asset]: {} } });
    return async page => {
      const reply = await ask(page);
      await reply.text();
      return reply;
    };
  })
));

/** It wants a payment for each request, or a credit, and changes its mind at any moment, also after it has the money. */
function createMovingSeller(dice, chain) {
  const { roll, pick } = dice, sell = createSeller(dice, chain), sellCredit = createCreditSeller(dice, chain);
  return async (input, init) => {
    const { url, headers } = new Request(input, init), way = url.startsWith(CREDITS) || (headers.has('Authorization') && roll() < 0.7) ? 'credit' : pick(['price', 'price', 'need']);
    const reply = way === 'credit' ? await sellCredit(input, init) : await sell(input, init);
    if (way !== 'need') return Object.defineProperty(reply, 'url', { value: url });
    const { status, headers: more, body } = creditNeeded(pick([CREDITS, CREDITS, `${CREDITS}?large`])), receipt = reply.headers.get('PAYMENT-RESPONSE');
    return Object.defineProperty(Response.json(body, { status, headers: { ...more, ...receipt === null ? {} : { 'PAYMENT-RESPONSE': receipt } } }), 'url', { value: url });
  };
}

test('no seller gets a payment for a request and one for a credit in the same call', { timeout: TIMEOUT_MS }, t => (
  buyFromMany(t, createMovingSeller, (wallet, folder) => {
    const ask = createFetchWithCreditsFor(wallet, { creditFolder: join(folder, '..', `${basename(folder)}.credits`), limits: { [asset]: {} } });
    return async page => {
      const reply = await ask(page);
      await reply.text();
      return reply;
    };
  })
));
