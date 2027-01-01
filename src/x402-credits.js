import { createHash, createPublicKey, verify } from 'node:crypto';

import { CreditRequests, signedBytes } from './credit-requests.js';
import { SentPayments } from './sent-payments.js';
import { inTransaction, openSharedDatabase } from './shared-database.js';
import { endAfter, isInParts, keepParts } from './shared-parts.js';

export { authorizeCreditRequest } from './credit-requests.js';

const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const KEY = /^[\w-]{43}$/;
const AUTHORIZATION = /^Credits ([0-9a-f]{64})\.([\w-]{1,64})\.([\w-]{86})$/;
const TYPE = 'application/json';

const refuse = (status, error) => ({ status, type: TYPE, body: Buffer.from(JSON.stringify({ error })) });

/**
 * A `fetch` that pays with a credit. After a lost connection it sends the same request once
 * more, which costs nothing. While a proxy answers for a seller who starts again, it does that for up to
 * 15 seconds.
 *
 * If the content of a reply breaks off, reading it fails as usual. The next request for the same then gets this
 * reply again for nothing. So it is if the seller has failed. Only this program knows that: pass your own `request`
 * id to repeat a request after a restart.
 */
export function createCreditFetch(credit) {
  const requests = new CreditRequests();
  return async (url, init) => await requests.repeat(url, init) ?? requests.send(credit, url, init);
}

/** The public key as it stands in the address of a credit: `/credits?key=...`. */
export function creditKey(privateKey) {
  return createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');
}

/**
 * The reply to a request without a credit. `buy` is the address where the shop sells them. A buyer with `createFetchWithCredits` then buys one
 * without knowing this shop.
 */
export const creditNeeded = buy => ({ status: 401, headers: { 'WWW-Authenticate': `Credits buy="${buy}"` }, body: { error: 'credit_needed', buy } });

/**
 * Credits: a buyer pays once and then makes many requests without waiting for the network.
 *
 * The buyer pays for a resource whose address contains a public key. The payment signs this
 * address, so only the owner of the key can use the credit. Every request has an id and is
 * charged once. If its reply is lost, the same request gets the same reply again.
 *
 * Several processes of one computer can share the file. If the same request arrives at two of
 * them at the same moment, both do the work, but it is charged once and the first reply counts.
 * The file keeps every credit, because a payment must never open two.
 * `acceptUsedPayments` lets a buyer whose purchase got no reply send the same payment again.
 */
export class X402Credits {
  #database;
  #running = new Map();
  #credit;
  #insertCredit;
  #end;
  #charge;
  #request;
  #insertRequest;
  #finishRequest;
  #payer;
  #insertPayer;

  /** For `acceptOldPrices`. */
  sent;

  constructor(path) {
    const database = openSharedDatabase(path, `
      CREATE TABLE IF NOT EXISTS credits (
        id TEXT PRIMARY KEY, key TEXT NOT NULL, granted INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0,
        CHECK (used <= granted)
      ) STRICT, WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS requests (
        credit TEXT NOT NULL REFERENCES credits, id TEXT NOT NULL, signed TEXT NOT NULL, at INTEGER NOT NULL,
        status INTEGER, type TEXT, body BLOB, PRIMARY KEY (credit, id)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS kept_requests ON requests (at) WHERE body IS NOT NULL;
      CREATE TABLE IF NOT EXISTS terms (
        asset TEXT NOT NULL, amount TEXT NOT NULL, requests INTEGER NOT NULL, PRIMARY KEY (asset, amount)
      ) STRICT, WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS payers (credit TEXT PRIMARY KEY, payer TEXT NOT NULL) STRICT, WITHOUT ROWID;
    `);
    this.#database = database;
    this.sent = new SentPayments(database, 'SELECT id FROM credits WHERE true');
    this.#credit = database.prepare('SELECT key, granted, used FROM credits WHERE id = ?');
    this.#insertCredit = database.prepare('INSERT INTO credits (id, key, granted) VALUES (?, ?, ?) ON CONFLICT DO NOTHING');
    this.#payer = database.prepare('SELECT payer FROM payers WHERE credit = ?');
    this.#insertPayer = database.prepare('INSERT INTO payers (credit, payer) VALUES (?, ?) ON CONFLICT DO NOTHING');
    this.#end = database.prepare('UPDATE credits SET granted = used WHERE id = ?');
    this.#charge = database.prepare('UPDATE credits SET used = used + ? WHERE id = ? AND used + ? <= granted');
    this.#request = database.prepare('SELECT signed, status, type, body FROM requests WHERE credit = ? AND id = ?');
    this.#insertRequest = database.prepare('INSERT INTO requests (credit, id, signed, at) VALUES (?, ?, ?, ?)');
    this.#finishRequest = database.prepare(`
      UPDATE requests SET status = ?, type = ?, body = ? WHERE credit = ? AND id = ? AND status IS NULL
    `);
  }

  /** Check this before the payment. Nobody could use a credit for a malformed key. */
  static isKey(key) { return typeof key === 'string' && KEY.test(key); }

  /** Notes that this price buys so many requests from now on. Call it at each start of the shop. */
  sell({ amount, asset, requests }) {
    this.#database.prepare('INSERT INTO terms (asset, amount, requests) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET requests = excluded.requests').run(asset, amount, requests);
  }

  /**
   * How many requests this price has bought, the last time that the shop had it, or undefined. After a new price, a buyer can come back with a payment
   * of before, for example if the reply got lost. That one bought what `sell` has noted then, and not what it would buy today.
   */
  soldFor({ amount, asset }) {
    return this.#database.prepare('SELECT requests FROM terms WHERE asset = ? AND amount = ?').get(asset, amount)?.requests;
  }

  /** Opens the credit that a settled payment bought. The same payment always gets the same one. With `payer`, the `handler` of `serve` learns who has paid. */
  open({ transaction, key, requests, payer }) {
    return inTransaction(this.#database, () => {
      this.#insertCredit.run(transaction, key, requests);
      if (payer !== undefined) this.#insertPayer.run(transaction, payer);
      const { granted, used } = this.#credit.get(transaction);
      return { credit: transaction, requests: granted, left: granted - used };
    });
  }

  /** Whether a payment has opened its credit. */
  has(transaction) { return Boolean(this.#credit.get(transaction)?.key); }

  /** The credits that still have requests, with the payment and, if `open` had it, who has made it. */
  unused() {
    return this.#database.prepare(`
      SELECT id AS "transaction", granted AS requests, granted - used AS "left", payer FROM credits LEFT JOIN payers ON credit = id WHERE used < granted ORDER BY id
    `).all().map(({ payer, ...credit }) => ({ ...credit, ...payer === null ? {} : { payer } }));
  }

  /**
   * Ends the credit of a payment that goes back to its buyer, also if the payment has not opened one yet. Returns how many
   * requests were left. A request that was served before still gets its reply again.
   */
  cancel(transaction) {
    return inTransaction(this.#database, () => {
      const { granted, used } = this.#credit.get(transaction) ?? { granted: 0, used: 0 };
      this.#insertCredit.run(transaction, '', 0);
      this.#end.run(transaction);
      return granted - used;
    });
  }

  /**
   * Serves one request. `handler` returns `{ status, type, body }` and runs for new requests
   * only, or again if the first attempt failed. Such a repeated request costs nothing. It gets `{ transaction, payer }` of the
   * payment for the credit, and `payer` is missing if `open` did not have it.
   *
   * An expensive request can use `cost` requests of the credit at once. If fewer are left, it gets 402 like a used-up credit, and the rest stays for smaller ones.
   *
   * If the `body` comes in parts, so does the reply, and it is kept when it is complete. That goes on if the buyer
   * is gone. Until then, the same request gets all parts from the first one on.
   */
  async serve({ authorization, method, url, body = '', cost = 1 }, handler) {
    const [, credit, request, signature] = AUTHORIZATION.exec(authorization) ?? [];
    const account = credit === undefined ? undefined : this.#credit.get(credit);
    // One that ended before it was opened has no key.
    if (account === undefined || account.key === '') return refuse(401, 'unknown_credit');
    const key = createPublicKey({
      key: Buffer.concat([SPKI_ED25519_PREFIX, Buffer.from(account.key, 'base64url')]), format: 'der', type: 'spki',
    });
    const bytes = signedBytes({ credit, request, method, url, body });
    if (!verify(null, bytes, key, Buffer.from(signature, 'base64url'))) return refuse(401, 'invalid_signature');

    const signed = createHash('sha256').update(bytes).digest('hex'), id = `${credit}.${request}`;
    const known = this.#begin(credit, request, signed, cost);
    if (known === null) return refuse(402, 'no_requests_left');
    if (known.signed !== signed) return refuse(409, 'request_id_already_used');
    if (known.status !== null && known.body === null) return refuse(410, 'reply_expired');
    if (known.status !== null) return { status: known.status, type: known.type, body: Buffer.from(known.body) };
    if (!this.#running.has(id)) {
      this.#running.set(id, endAfter(this.#run(credit, request, handler), () => this.#running.delete(id)));
    }
    return this.#running.get(id);
  }

  /** Charges a new request. Returns null if the credit is used up. */
  #begin(credit, request, signed, cost) {
    return inTransaction(this.#database, () => {
      let known = this.#request.get(credit, request) ?? null;
      if (known === null && this.#charge.run(cost, credit, cost).changes === 1) {
        this.#insertRequest.run(credit, request, signed, Date.now());
        known = { signed, status: null };
      }
      return known;
    });
  }

  async #run(credit, request, handler) {
    const { status = 200, type = TYPE, body } = await handler({ transaction: credit, payer: this.#payer.get(credit)?.payer });
    const keep = whole => status >= 500 || this.#finishRequest.run(status, type, whole, credit, request).changes === 1;
    if (isInParts(body)) return { status, type, body: keepParts(body, keep) };
    const reply = { status, type, body: Buffer.from(body) };
    if (keep(reply.body)) return reply;
    // Another process was faster.
    const first = this.#request.get(credit, request) ?? reply;
    return { status: first.status, type: first.type, body: Buffer.from(first.body ?? reply.body) };
  }

  /**
   * Forgets the replies to requests before this time in milliseconds, or only the `most` oldest of them. Returns how many it has forgotten. A request
   * stays used: while its credit is good for others, the same one gets 410, and it is neither charged nor served again.
   */
  forgetReplies(before, most = -1) {
    const { changes } = this.#database.prepare(`
      UPDATE requests SET body = NULL WHERE (credit, id) IN (SELECT credit, id FROM requests WHERE at < ? AND body IS NOT NULL ORDER BY at LIMIT ?)
    `).run(before, most);
    // Nobody can use a new number with these credits, so nobody has to know the old ones.
    this.#database.exec(`
      DELETE FROM requests WHERE body IS NULL AND status IS NOT NULL AND credit IN (SELECT id FROM credits WHERE used = granted)
    `);
    return Number(changes);
  }

  close() { this.#database.close(); }
}
