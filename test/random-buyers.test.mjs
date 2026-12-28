// Buyers who cheat at random: they show a payment to several shops at once, for another thing or with parts of another
// payment, sign two payments for one place in their account, and send payments to the network themselves. Two
// copies of a shop share their files and start again now and then. Nobody may get two things for one payment, or one
// that costs more or that the payment was not for.
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { x402HTTPResourceServer, x402ResourceServer } from '@x402/core/server';

import { ExactZenonServerScheme } from '../src/x402-exact-zenon-server-scheme.js';
import { takePayment } from '../src/x402-node-http.js';
import { PaidReplies, acceptUsedPayments } from '../src/x402-paid-replies.js';
import { decodeB64Json, encodeB64Json } from '../src/x402-wire.js';
import { createZenonFacilitator } from '../src/zenon-facilitator.js';
import { openZenonWallet } from '../src/zenon-wallet.js';
import { asset, mnemonic, network } from '../test-support/command-lab.mjs';
import { openShop } from '../test-support/in-process-shop.mjs';
import { createDice } from '../test-support/strange.mjs';
import { PAYEE } from '../test-support/workspace.mjs';

const { TRIAL_STEPS = '200' } = process.env, STEPS = Number(TRIAL_STEPS), ORIGIN = 'https://shop.example';
// Only the last one keeps its replies, so only there a used payment is good again.
const PRICES = { '/cheap': '1', '/other': '1', '/dear': '3', '/kept': '2' }, PATHS = Object.keys(PRICES);

test('no buyer gets more than they have paid for', { timeout: 600_000 }, async t => {
  const { node, settings, directory } = await openShop(t), seed = randomInt(2 ** 31), { roll, pick } = createDice(seed), story = [];
  t.mock.method(console, 'error', () => {});
  node.setBalance(1_000_000n);
  mkdirSync(join(directory, 'shop'));
  /** What the shop has made, with the payment for it. */
  const made = [], delivered = [];
  function openCopy() {
    const facilitator = createZenonFacilitator({ environment: settings, folder: join(directory, 'shop', 'facilitator'), onProblem: () => {} });
    const server = new x402ResourceServer(acceptUsedPayments(facilitator, ({ pathname }) => pathname === '/kept')).register(network, new ExactZenonServerScheme());
    const shop = new x402HTTPResourceServer(server, Object.fromEntries(PATHS.map(path => [`GET ${path}`, {
      accepts: { scheme: 'exact', network, payTo: PAYEE, maxTimeoutSeconds: 5, price: { amount: PRICES[path], asset } },
    }])));
    const replies = new PaidReplies(join(directory, 'shop', 'replies.sqlite')), ready = shop.initialize();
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

  // Programs with the same words that do not know of each other. So two of them can sign for the same place.
  let programs = 0;
  const openProgram = accountIndex => openZenonWallet({
    limits: { [asset]: {} }, accountIndex, folder: join(directory, 'buyers', String(programs += 1)), environment: { ...settings, ZENON_MNEMONIC: mnemonic },
  });
  const payments = [], offers = {};
  for (const path of PATHS) offers[path] = decodeB64Json((await copies[0].ask(path)).headers['PAYMENT-REQUIRED']);
  async function sign(path) {
    // The address may have a query that the offer does not know, or that only the offer has.
    const offer = structuredClone(offers[path]);
    if (roll() < 0.2) offer.resource.url += '?for=me';
    const count = pick([1, 1, 1, 2]), accountIndex = pick([0, 0, 1]);
    const signed = await Promise.allSettled(Array.from({ length: count }, () => openProgram(accountIndex).createPaymentPayload(offer)));
    for (const { value } of signed) if (value !== undefined) payments.push({ path, payment: value });
    story.push(`signs ${count} for ${path} with account ${accountIndex}`);
  }
  /** A payment, or something that has parts of two. */
  function forge() {
    const { payment } = pick(roll() < 0.6 ? payments.slice(-3) : payments);
    if (roll() < 0.6) return payment;
    const forged = structuredClone(payment), other = structuredClone(pick(payments).payment), path = pick(PATHS);
    for (const change of [pick(['resource', 'accepted', 'transaction', 'salt', 'digest', 'query']), pick(['resource', 'none'])]) {
      if (change === 'resource') forged.resource = pick([offers[path].resource, other.resource]);
      if (change === 'accepted') forged.accepted = pick([offers[path].accepts[0], other.accepted]);
      if (change === 'transaction') forged.payload.transaction = other.payload.transaction;
      if (change === 'salt') forged.payload.salt = other.payload.salt;
      if (change === 'digest') forged.payload.intentDigest = other.payload.intentDigest;
      if (change === 'query') forged.resource.url = `${forged.resource.url.split('?')[0]}${pick(['', '?for=me', '?', '#a', '/'])}`;
    }
    return forged;
  }

  for (let step = 0; step < STEPS; step += 1) {
    const action = payments.length === 0 ? 'sign' : pick(['sign', 'show', 'show', 'show', 'show', 'publish', 'restart', 'wait']);
    // A wallet signs only after the last block of its account has a momentum.
    if (action === 'sign') node.advance(1);
    if (action === 'sign') await sign(pick(PATHS));
    if (action === 'show') {
      const shown = Array.from({ length: pick([1, 1, 2, 3]) }, forge), sameFor = roll() < 0.5 ? shown[0] : undefined;
      const answers = await Promise.all(shown.map(payment => {
        const path = roll() < 0.6 ? new URL((sameFor ?? payment).resource.url).pathname : pick(PATHS);
        return pick(copies).ask(`${path in PRICES ? path : pick(PATHS)}${pick(['', '', '?for=me'])}`, sameFor ?? payment).then(({ status }) => status, error => error.message);
      }));
      story.push(`shows ${shown.length}: ${answers.join()}`);
      for (const answer of answers) assert([200, 402].includes(answer), `seed ${seed}, step ${step}: ${answer}`);
    }
    if (action === 'publish') try { node.publish(pick(payments).payment.payload.transaction); } catch { /* The network does not want it. */ }
    if (action === 'restart') {
      copies[1].close();
      copies = [openCopy(), copies[0]];
    }
    if (action === 'wait') node.advance(1);

    const where = () => `seed ${seed}, step ${step}\n${story.slice(-12).join('\n')}`;
    const blocks = new Map(node.published.map(block => [block.hash, block])), intended = new Map(payments.map(({ path, payment }) => [payment.payload.transaction.hash, path]));
    assert.equal(new Set(made.map(({ hash }) => hash)).size, made.length, `One payment has bought two things: ${where()}`);
    for (const { path, hash } of delivered) {
      const block = blocks.get(hash);
      assert(block !== undefined && node.isIncluded(block), `Nobody has paid for ${path}: ${where()}`);
      assert.deepEqual([block.toAddress, block.amount, intended.get(hash)], [PAYEE, PRICES[path], path], where());
    }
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
