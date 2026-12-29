// Thousands of shops that answer something strange at random. None of them may get a second payment, keep the
// buyer waiting for ever, cost it a reply that has arrived, or make it fail with an error of its own.
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import test from 'node:test';
import timers from 'node:timers/promises';

import { onlyOwnOffers } from '../src/offered-address.js';
import { isUndecided } from '../src/undecided-reasons.js';
import { createFetchFor } from '../src/zenon-fetch.js';
import { asset, network } from '../test-support/command-lab.mjs';
import { JUNK, createDice } from '../test-support/strange.mjs';
import { PAYEE } from '../test-support/workspace.mjs';

const ROUNDS = 3_000, LONGEST_MS = 11 * 60_000, url = 'https://shop.example/paid';
const accepted = { scheme: 'exact', network, asset, amount: '1', payTo: PAYEE, maxTimeoutSeconds: 60, extra: { paymentFlow: 'upfront' } };
const offer = { x402Version: 2, resource: { url }, accepts: [accepted] }, good = { success: true, transaction: 'a', network };
const REASONS = [
  'settlement_pending', 'insufficient_funds', 'duplicate_settlement', 'unexpected_settle_error', 'unexpected_verify_error', 'fetch failed',
  'invalid_exact_zenon_chain_state', 'x'.repeat(3_000), ...JUNK,
];
const SENTENCES = [
  /^fetch failed$/, /^The shop wants a payment, but nobody can read its offer$/, /^The offer is for .*, not for https:/s,
  /^The shop makes no offer that this wallet can pay/, /^This wallet has no limit for a token that the shop takes/,
  // These come from the official client.
  /^No payment requirements with a recognized paymentFlow/, /^No client registered for x402 version/,
];

function createShop({ roll, pick, spoil }) {
  function encode(value) {
    const text = Buffer.from(JSON.stringify(value)).toString('base64');
    return pick([text, text, text, text.replace(/=+$/, ''), 'junk!', '', 'bm90IEpTT04=']);
  }
  const offers = () => pick([offer, offer, offer, { ...offer, accepts: [{ ...accepted, amount: '2' }] }, spoil(offer), spoil(offer), pick(JUNK), { ...offer, error: pick(REASONS) }]);
  const receipts = () => pick([good, spoil(good), pick(JUNK), { success: false, errorReason: pick(REASONS), network, transaction: '' }]);
  return isPaid => {
    if (roll() < 0.08) throw new TypeError('fetch failed');
    const status = pick([...isPaid ? [] : [402, 402, 402, 402], 200, 200, 201, 204, 304, 400, 402, 402, 402, 404, 409, 429, 500, 503]), headers = {};
    if (roll() < (isPaid ? 0.4 : 0.95)) headers['PAYMENT-REQUIRED'] = encode(offers());
    if (isPaid && roll() < 0.8) headers['PAYMENT-RESPONSE'] = encode(receipts());
    return Object.defineProperty(new Response([204, 304].includes(status) ? null : 'goods', { status, headers }), 'url', { value: url });
  };
}

/** Nobody waits really. The clock goes on as far as the buyer wants to sleep. */
function skipPauses(t) {
  const { setTimeout: sleep } = timers;
  let now = performance.now();
  t.mock.method(performance, 'now', () => now);
  timers.setTimeout = async ms => { now += ms; };
  syncBuiltinESMExports();
  t.after(() => {
    timers.setTimeout = sleep;
    syncBuiltinESMExports();
  });
}

test('no shop confuses a buyer, whatever it answers', { timeout: 120_000 }, async t => {
  skipPauses(t);
  const outcomes = new Set();
  let mostRenewed = 0;
  for (const seed of [1, randomInt(2 ** 31)]) {
    const dice = createDice(seed), answer = createShop(dice);
    t.mock.method(globalThis, 'fetch', async (input, init) => answer(new Request(input, init).headers.has('PAYMENT-SIGNATURE')));
    for (let round = 0; round < ROUNDS / 2; round += 1) {
      const where = `seed ${seed}, round ${round}`, replaced = new Set(), from = performance.now();
      let signed = 0, open = null, renewed = 0;
      const hashOf = ({ payload }) => payload.transaction.hash, wallet = {
        async createPaymentPayload({ x402Version, resource }) {
          // The real wallet has asked the network about the open payment, and signs the new one in its place.
          if (open !== null) renewed += 1;
          open = String(signed += 1);
          return { x402Version, resource, accepted, payload: { salt: 'b'.repeat(64), transaction: { hash: open } } };
        },
        async finish(payment, receipt) {
          if (receipt?.errorReason === 'invalid_exact_zenon_chain_state' && dice.roll() < 0.5) replaced.add(hashOf(payment));
          // The real one keeps a payment as long as it can still succeed.
          if (receipt?.success === true || (receipt?.errorReason !== undefined && !isUndecided(receipt.errorReason))) open = null;
        },
        unfinished: payment => (hashOf(payment) === open ? 'a file' : null),
        isReplaced: payment => replaced.has(hashOf(payment)), reopen() {}, undelivered() {},
        // Sometimes the network has the open payment, and it was for another price.
        goesOn() {}, isEarlier: () => false,
        paidBefore: async ({ x402Version, resource }) => (open === null || dice.roll() < 0.5 ? null : {
          x402Version, resource, accepted: { ...accepted, amount: '9' }, payload: { salt: 'b'.repeat(64), transaction: { hash: open } },
        }),
        delivered: async () => dice.roll() < 0.5,
      };
      const check = async (buyer, buying) => {
        try {
          const reply = await buying;
          if (reply.body !== null) assert.equal(await reply.text(), 'goods', where);
          outcomes.add(`${buyer} ${reply.status}`);
        } catch (error) {
          assert(SENTENCES.some(sentence => sentence.test(error.message)), `${where}: ${error.stack}`);
          outcomes.add(`${buyer} refuses`);
        }
      };
      await check('ours', createFetchFor(wallet, { [asset]: {} })(url));
      assert(signed <= 1 + replaced.size + renewed && renewed <= 1, `${where}: ${signed} payments, ${renewed} in the place of another one`);
      mostRenewed = Math.max(mostRenewed, renewed);
      assert(performance.now() - from < LONGEST_MS, `${where}: too long`);
      const headers = { 'PAYMENT-SIGNATURE': Buffer.from(JSON.stringify({ accepted })).toString('base64') };
      await check('official', onlyOwnOffers(async () => answer(true), wallet)(url, { headers }));
    }
  }
  assert.equal(mostRenewed > 0, true);
  // It has seen every kind of end.
  for (const end of ['ours 200', 'ours 402', 'ours 503', 'ours refuses', 'official 200', 'official 402', 'official refuses']) assert(outcomes.has(end), end);
});
