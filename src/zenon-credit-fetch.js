import { createHash, createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { readCreditOffer } from './credit-offer.js';
import { CreditRequests } from './credit-requests.js';
import { plainText } from './plain-text.js';
import { saveFile } from './saved-file.js';
import { inTurn } from './turn-file.js';
import { discard } from './watched-reply.js';
import { creditKey } from './x402-credits.js';
import { createFetchFor, readReceipt } from './zenon-fetch.js';
import { openZenonWallet } from './zenon-wallet.js';

// As `X402Credits` names a credit: the hash of the payment.
const CREDIT = /^[0-9a-f]{64}$/;

/** True if the seller has lost its credits. Only its own short words count: a seller can also say 401 for a reason that has nothing to do with them. */
async function isUnknown(reply) {
  if (reply.status !== 401) return false;
  try {
    let text = '';
    for await (const part of reply.clone().body.pipeThrough(new TextDecoderStream())) {
      text += part;
      if (text.length > 100) return false;
    }
    return JSON.parse(text).error === 'unknown_credit';
  } catch { return false; }
}

/** Waits until one of the other requests with this credit gets something for it. False if none does. One whose reply got lost may have used the credit. */
const worksForOthers = ({ running }) => Promise.any([...running].map(async other => {
  if ([401, 402].includes(await other.then(({ status }) => status, () => undefined))) throw new Error('This one got nothing either');
})).then(() => true, () => false);

/**
 * A `fetch` for a seller of credits. It buys a credit with one payment, uses it for many
 * requests at full speed, and buys the next one when it is used up.
 *
 * `credits` is the address where the seller sells them. `file` keeps the key and the name of
 * the credit for the next start. Programs that use the same file share this credit, and one of them buys
 * the next one for all. The other options are those of `openZenonWallet`, so their `limits` hold for all
 * purchases together.
 *
 * If the content of a reply breaks off or the seller fails, the next request for the same costs nothing, also if its
 * credit is used up.
 *
 * If the seller does not know a credit any more that has worked before, this shows the payment once more. A seller who still knows
 * that opens the same credit again. If it does not, this fails with the code `credit_lost`, and the next request buys a new one.
 */
export function createZenonCreditFetch({ credits, file, ...options }) {
  return createCreditFetchFor(openZenonWallet(options), { credits, file, limits: options.limits });
}

/** The same for a wallet that is open already. `onPayment` hears of each payment before the seller gets it. */
export function createCreditFetchFor(wallet, { credits, file, limits, onPayment = () => {} }) {
  let used;
  const pay = createFetchFor(wallet, limits, payment => {
    used = payment.payload.transaction.hash;
    onPayment();
  });
  const requests = new CreditRequests();
  const save = content => saveFile(file, JSON.stringify(content));
  /**
   * With nothing `left`, it needs no question. Otherwise only the seller knows what is left, because some requests cost nothing, and others more than one. `running` has
   * the requests that wait for their answers. A credit that others have used too `works` already.
   */
  const open = ({ privateKey, credit }, left, works = false) => (
    { credit, left, works, running: new Set(), privateKey: createPrivateKey(privateKey) }
  );

  /** `known` is the key of a purchase that an earlier start has begun. */
  async function buy(known) {
    const privateKey = known ?? generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' });
    // The payment is for this key, so the key has to be safe before.
    save({ privateKey });
    const url = new URL(credits);
    url.searchParams.set('key', creditKey(createPrivateKey(privateKey)));
    // An earlier start may have paid for this key and stopped before it had the credit.
    const earlier = known === undefined ? undefined : wallet.reopenLast(url.href);
    used = undefined;
    const reply = await pay(url, { method: 'POST' });
    if (!reply.ok) {
      const answer = `The seller of the credits answered ${reply.status} ${plainText(readReceipt(reply)?.errorMessage ?? await reply.text()).slice(0, 300)}`;
      // While the wallet keeps the payment, the seller can still take it.
      if (earlier === undefined || used !== earlier.payload.transaction.hash || wallet.unfinished(earlier) !== null) throw new Error(answer);
      save({});
      throw Object.assign(new Error(`${answer}. It gives nothing for the last payment any more. The next request buys a new credit`), { code: 'credit_lost' });
    }
    const { credit, requests, left = requests } = await reply.json().catch(() => null) ?? {};
    // Only a credit that works goes into the file.
    if (!CREDIT.test(credit) || !(requests > 0)) {
      throw new Error(`The seller took the payment and gave no credit for it. The next request asks again. To pay anew, delete ${file}`);
    }
    save({ privateKey, credit });
    // The earlier start may also have used a part of it, or all. If this had to pay anew, nothing is used yet. A
    // seller who says something else only wants the next payment.
    return open({ privateKey, credit }, used !== undefined && used === earlier?.payload.transaction.hash ? left : requests);
  }

  /** The key and the credit in the file. Without the key, nobody can use the credit. */
  function readKept() {
    if (!existsSync(file)) return {};
    const text = readFileSync(file, 'utf8');
    try {
      const { privateKey, credit, isShared } = JSON.parse(text);
      if (privateKey !== undefined) createPrivateKey(privateKey);
      return { privateKey, credit, isShared };
    } catch (error) {
      throw Object.assign(new Error(`The file ${file} is broken, so nobody can use its credit any more. Delete it to buy a new one`, { cause: error }), { code: 'credit_file_broken' });
    }
  }

  /** The credit in the file, or a new one if that is `used` up. If the seller has lost it, its payment opens it again. */
  const next = (used, isLost) => inTurn(`${file}.turn`, async () => {
    const kept = readKept();
    if (!CREDIT.test(kept.credit)) return buy(kept.privateKey);
    if (kept.credit !== used) {
      // The program that has bought this credit may not have used it yet. It has to know that it is not alone.
      if (!kept.isShared) save({ ...kept, isShared: true });
      // Nobody knows how many requests an earlier start or another program has left.
      return open(kept, Infinity, true);
    }
    return buy(isLost ? kept.privateKey : undefined);
  });

  /** Whether another program uses this credit too, or has bought the next one already. */
  function isShared({ credit }) {
    const kept = readKept();
    return kept.isShared === true || kept.credit !== credit;
  }

  let current;
  return async (url, init) => {
    const repeated = await requests.repeat(url, init);
    if (repeated !== null) return repeated;
    for (;;) {
      let isLost = false;
      const purchase = current ??= next();
      const credit = await purchase.catch(error => {
        if (current === purchase) current = undefined;
        throw error;
      });
      if (credit.left > 0) {
        const running = requests.send(credit, url, init);
        credit.running.add(running);
        const reply = await running.catch(error => {
          // The seller may have got it.
          credit.works = true;
          throw error;
        }).finally(() => credit.running.delete(running));
        isLost = credit.works && await isUnknown(reply);
        // With an offer, the shop wants a payment for this request. It has not used the credit, and the next one would not help.
        if (reply.status === 402 && reply.headers.has('PAYMENT-REQUIRED')) return reply;
        // If a new credit does not work, another purchase would not help. But several requests at once can use it up before the first of them has its answer.
        const isUsedUp = reply.status === 402 && (credit.works || await worksForOthers(credit) || isShared(credit));
        if (!isLost && !isUsedUp) {
          credit.works ||= ![401, 402].includes(reply.status);
          return reply;
        }
        credit.left = 0;
      }
      // Requests at the same time share the next credit.
      if (current === purchase) current = next(credit.credit, isLost);
    }
  };
}

/** Without the part after `#`, which no shop sees. */
const addressOf = url => url.split('#')[0];

/**
 * Like `createZenonFetch`, and it also buys credits. If a shop answers 401 and says where it sells the credit for this address, this
 * buys one within the `limits` and uses it for all requests that need it. A shop says so with `creditNeeded`.
 *
 * The keys of the credits stay in `creditFolder`, one file for each shop.
 *
 * No request costs two payments. A shop that takes one and then asks for another kind gets nothing more for this request, and its reply comes back.
 */
export function createFetchWithCredits({ creditFolder, ...options }) {
  return createFetchWithCreditsFor(openZenonWallet(options), { creditFolder, limits: options.limits });
}

/** The same for a wallet that is open already. */
export function createFetchWithCreditsFor(wallet, { creditFolder = '.runtime/credits', limits }) {
  const shops = new Map(), places = new Map();

  /** One for each address where somebody sells credits, so requests at the same time share a purchase. `payments` counts what went there. */
  function shopAt(credits) {
    if (!shops.has(credits)) {
      mkdirSync(creditFolder, { recursive: true, mode: 0o700 });
      const file = join(creditFolder, `${createHash('sha256').update(credits).digest('hex').slice(0, 32)}.json`);
      const shop = { payments: 0, ask: createCreditFetchFor(wallet, { credits, file, limits, onPayment: () => { shop.payments += 1; } }) };
      shops.set(credits, shop);
    }
    return shops.get(credits);
  }

  return async (input, init) => {
    const request = new Request(input, init), { method, url, headers } = request, signal = init?.signal ?? input.signal ?? request.signal;
    const body = request.body === null ? undefined : new Uint8Array(await request.arrayBuffer()), content = { ...init, method, headers, body, signal, redirect: request.redirect };
    const { origin, pathname } = new URL(url), place = `${method} ${origin}${pathname}`;
    let hasPaid = false;
    const pay = createFetchFor(wallet, limits, () => { hasPaid = true; });
    if (!places.has(place)) {
      const reply = await pay(url, content), credits = readCreditOffer(reply);
      // Nobody pays for a HEAD. A credit is good for the address that its owner has signed, so another site cannot send on such a request.
      if (credits === null || hasPaid || method === 'HEAD' || addressOf(reply.url) !== addressOf(url)) return reply;
      discard(reply);
      places.set(place, credits);
    }
    const shop = shopAt(places.get(place)), { payments } = shop, reply = await shop.ask(url, content);
    if (reply.status !== 402 || !reply.headers.has('PAYMENT-REQUIRED')) return reply;
    // The shop now has a price for each request at this address.
    places.delete(place);
    if (shop.payments !== payments) return reply;
    discard(reply);
    return pay(url, content);
  };
}
