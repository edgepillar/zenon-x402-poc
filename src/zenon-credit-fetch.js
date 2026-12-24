import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

import { createCreditFetch, creditKey } from './x402-credits.js';
import { createFetchFor } from './zenon-fetch.js';
import { openZenonWallet } from './zenon-wallet.js';

/**
 * A `fetch` for a seller of credits. It buys a credit with one payment, uses it for many
 * requests at full speed, and buys the next one when it is used up.
 *
 * `credits` is the address where the seller sells them. `file` keeps the key and the name of
 * the credit for the next start. The other options are those of `openZenonWallet`, so their
 * `limits` hold for all purchases together. One program uses a file.
 */
export function createZenonCreditFetch({ credits, file, ...options }) {
  const wallet = openZenonWallet(options), pay = createFetchFor(wallet, options.limits);
  const save = content => {
    writeFileSync(`${file}.new`, JSON.stringify(content), { mode: 0o600 });
    renameSync(`${file}.new`, file);
  };
  const open = ({ privateKey, credit }, left) => ({ left, ask: createCreditFetch({ privateKey: createPrivateKey(privateKey), credit }) });

  async function buy(privateKey = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' })) {
    // The payment is for this key, so the key has to be safe before.
    save({ privateKey });
    const url = new URL(credits);
    url.searchParams.set('key', creditKey(createPrivateKey(privateKey)));
    // An earlier start may have paid for this key and stopped before it had the credit.
    wallet.reopenLast(url.href);
    const reply = await pay(url, { method: 'POST' });
    if (!reply.ok) throw new Error(`The seller of the credits answered ${reply.status} ${await reply.text()}`);
    // An earlier start may also have used a part of it.
    const { credit, requests, left = requests } = await reply.json();
    save({ privateKey, credit });
    if (!(requests > 0)) throw new Error('The seller sold a credit without requests');
    return open({ privateKey, credit }, left);
  }

  async function start() {
    const kept = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    // Nobody knows how many requests an earlier start has left.
    return kept.credit === undefined ? buy(kept.privateKey) : open(kept, Infinity);
  }

  let current;
  return async (url, init) => {
    for (;;) {
      const purchase = current ??= start();
      const credit = await purchase.catch(error => {
        if (current === purchase) current = undefined;
        throw error;
      });
      const { left } = credit;
      if (left > 0) {
        credit.left -= 1;
        const reply = await credit.ask(url, init);
        // If a new credit does not work, another purchase would not help.
        if (reply.status !== 402 || left < Infinity) return reply;
        credit.left = 0;
      }
      // Requests at the same time share the next credit.
      if (current === purchase) current = buy();
    }
  };
}
