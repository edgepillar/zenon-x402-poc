// Buyers who cheat at random: they show a payment to several shops at once, for another thing or with parts of another
// payment, sign two payments for one place in their account, and send payments to the network themselves. Two
// copies of a shop share their files, change their prices and start again now and then, and sometimes their facilitator is away. Nobody may get two things for one payment, or
// one that the payment was not for, or that cost another price at the moment when the shop sent the payment to the network.
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { x402HTTPResourceServer, x402ResourceServer } from '@x402/core/server';

import { ExactZenonServerScheme } from '../src/x402-exact-zenon-server-scheme.js';
import { takePayment } from '../src/x402-node-http.js';
import { PaidReplies, acceptOldPrices, acceptUsedPayments } from '../src/x402-paid-replies.js';
import { decodeB64Json, encodeB64Json } from '../src/x402-wire.js';
import { createZenonFacilitator } from '../src/zenon-facilitator.js';
import { assertAllPaid, createCheats } from '../test-support/cheating-buyers.mjs';
import { asset, network } from '../test-support/command-lab.mjs';
import { openShop } from '../test-support/in-process-shop.mjs';
import { createDice } from '../test-support/strange.mjs';
import { PAYEE } from '../test-support/workspace.mjs';

const { TRIAL_STEPS = '200', TRIAL_SEED = randomInt(2 ** 31) } = process.env, STEPS = Number(TRIAL_STEPS), ORIGIN = 'https://shop.example';
// Only the last one keeps its replies, so only there a used payment is good again.
const PRICES = { '/cheap': '1', '/other': '1', '/dear': '3', '/kept': '2' }, PATHS = Object.keys(PRICES);

test('no buyer gets more than they have paid for', { timeout: 600_000 }, async t => {
  const { node, settings, directory } = await openShop(t), seed = Number(TRIAL_SEED), { roll, pick } = createDice(seed), story = [];
  t.mock.method(console, 'error', () => {});
  node.setBalance(1_000_000n);
  mkdirSync(join(directory, 'shop'));
  /** What the shop has made, with the payment for it. */
  const made = [], delivered = [], prices = { ...PRICES }, agreed = new Map();
  let isReal, isAway = false;
  function openCopy() {
    const real = createZenonFacilitator({ environment: settings, folder: join(directory, 'shop', 'facilitator'), onProblem: () => {} }), facilitator = {
      getSupported: () => real.getSupported(), verify: (...values) => real.verify(...values),
      async settle(payment, offer) {
        const { hash } = payment.payload.transaction, price = prices[new URL(payment.resource.url).pathname];
        if (roll() < (isAway ? 0.5 : 0.02)) {
          // Nobody can tell whether it has sent the payment. So the shop has to take a real one for the price of this moment later.
          if (isReal(payment) && !agreed.has(hash)) agreed.set(hash, price);
          throw new Error('fetch failed');
        }
        const receipt = await real.settle(payment, offer);
        if ((receipt.success || receipt.errorReason === 'settlement_pending') && !agreed.has(hash)) agreed.set(hash, price);
        return receipt;
      },
    };
    const replies = new PaidReplies(join(directory, 'shop', 'replies.sqlite'));
    const server = new x402ResourceServer(acceptUsedPayments(facilitator, ({ pathname }) => pathname === '/kept')).register(network, new ExactZenonServerScheme());
    acceptOldPrices(server, replies);
    const shop = new x402HTTPResourceServer(server, Object.fromEntries(PATHS.map(path => [`GET ${path}`, {
      accepts: { scheme: 'exact', network, payTo: PAYEE, maxTimeoutSeconds: 5, price: () => ({ amount: prices[path], asset }) },
    }])));
    const ready = shop.initialize();
    return {
      close: () => replies.close(),
      async ask(path, payment) {
        await ready;
        const headers = payment === undefined ? {} : { 'payment-signature': encodeB64Json(payment) };
        const { settlement, reply } = await takePayment(shop, { method: 'GET', headers }, new URL(ORIGIN + path));
        if (reply !== undefined) return reply;
        if (!settlement.success) return { status: 402 };
        const hash = settlement.transaction, make = async () => {
          made.push({ path: path.split('?')[0], hash });
          return { body: `${path.split('?')[0]} ${made.length}` };
        };
        const goods = path.startsWith('/kept') ? String((await replies.serve(hash, make)).body) : (await make()).body;
        delivered.push({ path: path.split('?')[0], hash, goods });
        return { status: 200 };
      },
    };
  }
  let copies = [openCopy(), openCopy()];

  const offers = {};
  const readOffer = async path => { offers[path] = decodeB64Json((await copies[0].ask(path)).headers['PAYMENT-REQUIRED']); };
  for (const path of PATHS) await readOffer(path);
  const { payments, sign, forge } = createCheats({ dice: { roll, pick }, offers, directory, settings });
  isReal = shown => payments.some(({ payment }) => isDeepStrictEqual(payment, shown));

  for (let step = 0; step < STEPS; step += 1) {
    const action = payments.length === 0 ? 'sign' : pick(['sign', 'show', 'show', 'show', 'show', 'keep', 'publish', 'restart', 'wait', 'price']);
    // A wallet signs only after the last block of its account has a momentum.
    if (action === 'sign') node.advance(1);
    if (action === 'sign') story.push(await sign());
    if (action === 'show') {
      const shown = Array.from({ length: pick([1, 1, 2, 3]) }, forge), sameFor = roll() < 0.5 ? shown[0] : undefined;
      const answers = await Promise.all(shown.map(payment => {
        const path = roll() < 0.6 ? new URL((sameFor ?? payment).resource.url).pathname : pick(PATHS);
        return pick(copies).ask(`${path in PRICES ? path : pick(PATHS)}${pick(['', '', '?for=me'])}`, sameFor ?? payment).then(({ status }) => status, error => error.message);
      }));
      story.push(`shows ${shown.length}: ${answers.join()}`);
      for (const answer of answers) assert([200, 402].includes(answer), `seed ${seed}, step ${step}: ${answer}`);
    }
    if (action === 'keep') {
      // A buyer signs for one thing, keeps the payment until that costs more, and shows it at every address a moment apart. Another
      // thing has the price of before, so the payment fits there. A forged one says that it is for that thing.
      node.advance(1);
      await sign();
      const { path, payment } = payments.at(-1), { amount } = payment.accepted, copy = structuredClone(payment), other = pick(PATHS.filter(name => name !== path));
      Object.assign(prices, { [path]: String(Number(amount) + 1), [other]: amount });
      await readOffer(other);
      Object.assign(copy, { resource: offers[other].resource, accepted: offers[other].accepts[0] });
      isAway = roll() < 0.4;
      const visits = Array.from({ length: 8 }, () => [pick(copies), ...pick([[path, payment], [path, payment], [other, payment], [other, copy]])]);
      const answers = await Promise.all(visits.map(async ([shop, where, shown]) => {
        await sleep(roll() * pick([1, 5, 50]));
        return shop.ask(where, shown).then(({ status }) => status, error => error.message);
      }));
      isAway = false;
      story.push(`keeps one for ${path} at ${amount}, which costs ${prices[path]} now: ${visits.map(([, where, shown], index) => `${where}${shown === copy ? ' (forged)' : ''} ${answers[index]}`).join()}`);
      // Everybody can buy again as before.
      for (const name of [path, other]) {
        prices[name] = PRICES[name];
        await readOffer(name);
      }
      for (const answer of answers) assert([200, 402].includes(answer), `seed ${seed}, step ${step}: ${answer}`);
    }
    if (action === 'publish') try { node.publish(pick(payments).payment.payload.transaction); } catch { /* The network does not want it. */ }
    if (action === 'restart') {
      copies[1].close();
      copies = [openCopy(), copies[0]];
    }
    if (action === 'wait') node.advance(1);
    if (action === 'price') {
      const path = pick(PATHS);
      prices[path] = String(pick([1, 2, 3]) * Number(PRICES[path]));
      story.push(`${path} costs ${prices[path]}`);
      // Some buyers have not heard of it, or do as if.
      if (roll() < 0.7) await readOffer(path);
    }

    const where = () => `seed ${seed}, step ${step}\n${story.slice(-12).join('\n')}`;
    assert.equal(new Set(made.map(({ hash }) => hash)).size, made.length, `One payment has bought two things: ${where()}`);
    assertAllPaid({ delivered, payments, agreed, node, where });
    const goodsOf = Map.groupBy(delivered, ({ hash }) => hash);
    for (const [hash, list] of goodsOf) {
      assert.equal(new Set(list.map(({ goods }) => goods)).size, 1, `${hash} has two replies: ${where()}`);
      if (list[0].path !== '/kept') assert.equal(list.length, 1, `${hash} was good twice: ${where()}`);
    }
  }
  // Windows removes no file that is still open.
  for (const copy of copies) copy.close();
  t.diagnostic(`${payments.length} signed, ${node.published.length} on the network, ${made.length} made, ${delivered.length} delivered`);
  // Usually there are about ten.
  assert(made.length > 0, `Nobody could buy: ${story.join('\n')}`);
});
