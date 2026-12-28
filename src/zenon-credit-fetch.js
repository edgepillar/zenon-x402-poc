import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

import { CreditRequests } from './credit-requests.js';
import { saveFile } from './saved-file.js';
import { inTurn } from './turn-file.js';
import { creditKey } from './x402-credits.js';
import { createFetchFor } from './zenon-fetch.js';
import { openZenonWallet } from './zenon-wallet.js';

// As `X402Credits` names a credit: the hash of the payment.
const CREDIT = /^[0-9a-f]{64}$/;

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
 */
export function createZenonCreditFetch({ credits, file, ...options }) {
  return createCreditFetchFor(openZenonWallet(options), { credits, file, limits: options.limits });
}

/** The same for a wallet that is open already. */
export function createCreditFetchFor(wallet, { credits, file, limits }) {
  let used;
  const pay = createFetchFor(wallet, limits, payment => { used = payment.payload.transaction.hash; });
  const requests = new CreditRequests();
  const save = content => saveFile(file, JSON.stringify(content));
  /** `left` is how many requests this program can make at most. A credit that others have used too `works` already. */
  const open = ({ privateKey, credit }, left, works = false) => (
    { credit, left, works, privateKey: createPrivateKey(privateKey) }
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
    if (!reply.ok) throw new Error(`The seller of the credits answered ${reply.status} ${await reply.text()}`);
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

  /** The credit in the file, or a new one if that is `used` up. */
  const next = used => inTurn(`${file}.turn`, async () => {
    const kept = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    if (!CREDIT.test(kept.credit)) return buy(kept.privateKey);
    // Nobody knows how many requests an earlier start or another program has left.
    return kept.credit === used ? buy() : open(kept, Infinity, true);
  });

  let current;
  return async (url, init) => {
    const repeated = await requests.repeat(url, init);
    if (repeated !== null) return repeated;
    for (;;) {
      const purchase = current ??= next();
      const credit = await purchase.catch(error => {
        if (current === purchase) current = undefined;
        throw error;
      });
      if (credit.left > 0) {
        credit.left -= 1;
        const reply = await requests.send(credit, url, init);
        // If a new credit does not work, another purchase would not help.
        if (reply.status !== 402 || !credit.works) {
          credit.works ||= ![401, 402].includes(reply.status);
          return reply;
        }
        credit.left = 0;
      }
      // Requests at the same time share the next credit.
      if (current === purchase) current = next(credit.credit);
    }
  };
}
