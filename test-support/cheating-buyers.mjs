// What buyers can do to get more than they have paid for, with real payments and parts of them.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { get } from 'node:https';
import { join } from 'node:path';

import { decodeB64Json, encodeB64Json } from '../src/x402-wire.js';
import { openZenonWallet } from '../src/zenon-wallet.js';
import { asset, mnemonic } from './command-lab.mjs';
import { createDice } from './strange.mjs';
import { PAYEE } from './workspace.mjs';

/**
 * Buyers with the words of one wallet. `offers` has what the shop asks for at each path. `sign` makes one or two payments,
 * and `forge` gives one of them, often with parts of another one.
 */
export function createCheats({ dice: { roll, pick }, offers, directory, settings }) {
  const paths = Object.keys(offers), payments = [];
  // Programs that do not know of each other. So two of them can sign for the same place in the account.
  let programs = 0;
  const openProgram = accountIndex => openZenonWallet({
    limits: { [asset]: {} }, accountIndex, folder: join(directory, 'buyers', String(programs += 1)), environment: { ...settings, ZENON_MNEMONIC: mnemonic },
  });
  return {
    payments,
    async sign() {
      // The address may have a query that the shop does not know, or that only the offer has.
      const path = pick(paths), offer = structuredClone(offers[path]), count = pick([1, 1, 1, 2]), accountIndex = pick([0, 0, 1]);
      if (roll() < 0.2) offer.resource.url += '?for=me';
      const signed = await Promise.allSettled(Array.from({ length: count }, () => openProgram(accountIndex).createPaymentPayload(offer)));
      for (const { value } of signed) if (value !== undefined) payments.push({ path, payment: value });
      return `signs ${count} for ${path} with account ${accountIndex}`;
    },
    forge() {
      const { payment } = pick(roll() < 0.6 ? payments.slice(-3) : payments);
      if (roll() < 0.6) return payment;
      const forged = structuredClone(payment), other = structuredClone(pick(payments).payment), path = pick(paths);
      for (const change of [pick(['resource', 'accepted', 'transaction', 'salt', 'digest', 'query']), pick(['resource', 'none'])]) {
        if (change === 'resource') forged.resource = pick([offers[path].resource, other.resource]);
        if (change === 'accepted') forged.accepted = pick([offers[path].accepts[0], other.accepted]);
        if (change === 'transaction') forged.payload.transaction = other.payload.transaction;
        if (change === 'salt') forged.payload.salt = other.payload.salt;
        if (change === 'digest') forged.payload.intentDigest = other.payload.intentDigest;
        if (change === 'query') forged.resource.url = `${forged.resource.url.split('?')[0]}${pick(['', '?for=me', '?', '#a', '/'])}`;
      }
      return forged;
    },
  };
}

/**
 * The header of a payment, written in a way that two programs could read differently: names twice or in capitals, which Go does
 * not tell apart, or another kind of base64. `other` is what the second name says.
 */
function spell(payment, other, { roll, pick }) {
  const text = JSON.stringify(payment), { hash } = payment.payload.transaction, { url } = payment.resource, [first, second] = roll() < 0.5 ? [0, 1] : [1, 0];
  /** Puts another field in front of the known one or behind it. */
  const beside = (known, added) => text.replace(known, [known, added].toSorted(() => first - second).join(','));
  const changed = pick([
    () => beside(`"hash":"${hash}"`, `"${pick(['hash', 'Hash', 'HASH'])}":"${other.hash}"`),
    () => beside(`"url":${JSON.stringify(url)}`, `"${pick(['url', 'URL'])}":${JSON.stringify(other.url)}`),
    () => text.replace(/\}$/, `,"${pick(['Payload', 'PAYLOAD'])}":{"${pick(['transaction', 'Transaction'])}":{"hash":"${other.hash}"}}}`),
    () => text.replace('{', `{"${pick(['payload', 'Payload'])}":{"transaction":{"hash":"${other.hash}"}},`),
    () => text.replace('"payload":{', `"payload":{"Transaction":{"hash":"${other.hash}"},`),
    () => text.replace('"hash"', '"\\u0068ash"'),
    // A shop that keeps its replies keeps none for a payment on another network.
    () => beside('"network":"zenon:testnet"', `"${pick(['network', 'Network'])}":"eip155:84532"`),
    () => text.replace(/\}$/, `,"${pick(['accepted', 'Accepted'])}":{"network":"eip155:84532"}}`),
    () => text.replace('{', `{"${pick(['accepted', 'Accepted'])}":{"network":"eip155:84532"},`),
    () => JSON.stringify(payment, null, 2),
  ])();
  const header = Buffer.from(changed).toString(pick(['base64', 'base64', 'base64', 'base64url']));
  return roll() < 0.1 ? `${header.slice(0, 40)} ${header.slice(40)}` : header;
}

/**
 * Every delivered thing has a payment on the network, with the right price and for this thing. If the prices change, `agreed` has
 * the one of the moment at which the shop has sent a payment.
 */
export function assertAllPaid({ delivered, payments, prices, agreed, node, where }) {
  const blocks = new Map(node.published.map(block => [block.hash, block])), intended = new Map(payments.map(({ path, payment }) => [payment.payload.transaction.hash, path]));
  for (const { path, hash } of delivered) {
    const block = blocks.get(hash);
    assert(block !== undefined && node.isIncluded(block), `Nobody has paid for ${path}: ${where()}`);
    assert.deepEqual([block.toAddress, block.amount, intended.get(hash)], [PAYEE, agreed === undefined ? prices[path] : agreed.get(hash), path], where());
  }
}

/**
 * Cheats a running shop for so many `steps`. It sells each path of `prices` once for each payment. If it `keepsReplies`, the same
 * payment gets the same `goods` again, and each work of the shop makes others. `ask(path, header)` resolves with the
 * status, and for something that was delivered also with the `goods` and the `hash` in the receipt.
 */
export async function cheatShop({ node, ask, prices, offers, dice, seed, steps, directory, settings, keepsReplies = false }) {
  const { roll, pick } = dice, paths = Object.keys(prices), story = [], delivered = [], cheats = createCheats({ dice, offers, directory, settings });
  // In a few of a thousand games, nobody buys anything within a hundred steps. Such a game goes on, because it shows nothing yet.
  for (let step = 0; step < steps || (delivered.length === 0 && step < 5 * steps); step += 1) {
    const action = cheats.payments.length === 0 ? 'sign' : pick(['sign', 'show', 'show', 'show', 'show', 'publish', 'wait']);
    node.advance(1);
    if (action === 'sign') story.push(await cheats.sign());
    if (action === 'publish') try { node.publish(pick(cheats.payments).payment.payload.transaction); } catch { /* The network does not want it. */ }
    if (action === 'show') {
      const shown = Array.from({ length: pick([1, 1, 2, 3]) }, cheats.forge), same = roll() < 0.5 ? shown[0] : undefined;
      const answers = await Promise.all(shown.map(async payment => {
        const own = new URL((same ?? payment).resource.url).pathname, path = roll() < 0.6 && own in prices ? own : pick(paths);
        const isSpelled = roll() < 0.3, { payment: another } = pick(cheats.payments);
        const other = { hash: roll() < 0.5 ? another.payload.transaction.hash : createHash('sha256').update(`${step}`).digest('hex'), url: pick([another.resource.url, offers[path].resource.url]) };
        const header = isSpelled ? spell(same ?? payment, other, dice) : encodeB64Json(same ?? payment);
        const { status, hash, goods } = await ask(`${path}${pick(['', '', '?for=me'])}`, header);
        if (status === 200) delivered.push({ path, hash, goods });
        // Nobody has to understand such a header.
        return isSpelled && [400, 500].includes(status) ? 402 : status;
      }));
      story.push(`shows ${shown.length}: ${answers.join()}`);
      for (const answer of answers) assert([200, 402].includes(answer), `seed ${seed}, step ${step}: ${answer}\n${story.slice(-12).join('\n')}`);
    }
    const where = () => `seed ${seed}, step ${step}\n${story.slice(-12).join('\n')}`;
    const bought = new Set(delivered.map(({ hash }) => hash)).size;
    assert.equal(keepsReplies ? new Set(delivered.map(({ goods }) => goods)).size : delivered.length, bought, `One payment has bought two things: ${where()}`);
    assertAllPaid({ delivered, payments: cheats.payments, prices, node, where });
  }
  return { signed: cheats.payments.length, delivered: delivered.length, bought: new Set(delivered.map(({ hash }) => hash)).size };
}

/** The header of a payment in ZNN for the address of a report. Nobody has signed it, so it is only for parts of a shop that come after the check. */
export const ZNN_HEADER = encodeB64Json({
  x402Version: 2, resource: { url: 'https://shop.example/report' },
  accepted: { scheme: 'exact', network: 'zenon:testnet', asset: 'zts1znnxxxxxxxxxxxxx9z4ulx', amount: '1', payTo: 'z1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqsggv2f', maxTimeoutSeconds: 60, extra: {} },
  payload: { transaction: { hash: 'a'.repeat(64) } },
});

/** The header of a payment in USDC, as the official client makes it. Its signature is not real, so only a shop that has checked it before takes it. */
export const USDC_HEADER = encodeB64Json({
  x402Version: 2, resource: { url: 'https://shop.example/report' },
  accepted: { scheme: 'exact', network: 'eip155:84532', asset: `0x${'1'.repeat(40)}`, amount: '1000', payTo: `0x${'2'.repeat(40)}`, maxTimeoutSeconds: 60, extra: { name: 'USDC', version: '2' } },
  payload: { signature: `0x${'3'.repeat(130)}`, authorization: { from: `0x${'4'.repeat(40)}`, to: `0x${'2'.repeat(40)}`, value: '1000', validAfter: '0', validBefore: '9999999999', nonce: `0x${'5'.repeat(64)}` } },
});

/** Three things, two of them for the same price. */
export const PRICES = { '/cheap': '1', '/other': '1', '/dear': '3' };

/** Cheats a shop at `origin` that sells `PRICES`, over its real connection. It may still be starting. */
export async function cheatShopAt(origin, { node, directory, settings, tls, waitUntil }, { seed, steps, keepsReplies }) {
  const ask = (path, header) => new Promise((resolve, reject) => {
    get(origin + path, { ca: tls.cert, headers: header === undefined ? {} : { 'PAYMENT-SIGNATURE': header } }, async reply => {
      try {
        const receipt = reply.headers['payment-response'], goods = Buffer.concat(await reply.toArray()).toString();
        resolve({ status: reply.statusCode, headers: reply.headers, goods, hash: receipt === undefined ? undefined : decodeB64Json(receipt).transaction });
      } catch (error) { reject(error); }
    }).once('error', reject);
  });
  await waitUntil(() => ask('/cheap').then(({ status }) => status === 402, () => false));
  const offers = {};
  for (const path of Object.keys(PRICES)) offers[path] = decodeB64Json((await ask(path)).headers['payment-required']);
  node.setBalance(1_000_000n);
  return cheatShop({ node, ask, prices: PRICES, offers, dice: createDice(seed), seed, steps, directory, settings, keepsReplies });
}
