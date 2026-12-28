import { createHash, createPublicKey, randomUUID, sign, verify } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

import { inTransaction, openSharedDatabase } from './shared-database.js';
import { endAfter, isInParts, keepParts } from './shared-parts.js';
import { discard, isWithoutShop } from './watched-reply.js';

const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const KEY = /^[\w-]{43}$/;
const AUTHORIZATION = /^Credits ([0-9a-f]{64})\.([\w-]{1,64})\.([\w-]{86})$/;
const TYPE = 'application/json';
const PAUSE_MS = 3_000, TRIES = 6;

const refuse = (status, error) => ({ status, type: TYPE, body: Buffer.from(JSON.stringify({ error })) });

/** The signature covers everything that the seller acts on. */
function signedBytes({ credit, request, method, url, body }) {
  const digest = createHash('sha256').update(body).digest('hex');
  return Buffer.from(['zenon-x402-credits-v1', credit, request, method, new URL(url).href, digest].join('\n'));
}

/** The `Authorization` of one request. `request` is an id of the buyer's choice, new for each request. */
export function authorizeCreditRequest(privateKey, { credit, request, method = 'GET', url, body = '' }) {
  const signature = sign(null, signedBytes({ credit, request, method, url, body }), privateKey);
  return `Credits ${credit}.${request}.${signature.toString('base64url')}`;
}

/**
 * A `fetch` that pays with a credit. After a lost connection it sends the same request once
 * more, which costs nothing. While a proxy answers for a seller who starts again, it does that for up to
 * 15 seconds. Pass your own `request` id to repeat a request later.
 */
export function createCreditFetch({ privateKey, credit }) {
  return async (url, { method = 'GET', body, headers, request = randomUUID(), ...options } = {}) => {
    const all = new Headers(headers);
    all.set('Authorization', authorizeCreditRequest(privateKey, { credit, request, method, url, body }));
    const send = () => fetch(url, { ...options, method, body, headers: all });
    for (let left = TRIES; ; left -= 1) {
      const reply = await send().catch(send);
      if (left === 1 || !isWithoutShop(reply)) return reply;
      discard(reply);
      // If the request ends meanwhile, the next one fails at once.
      await sleep(PAUSE_MS, undefined, { signal: options.signal ?? undefined }).catch(() => {});
    }
  };
}

/** The public key as it stands in the address of a credit: `/credits?key=...`. */
export function creditKey(privateKey) {
  return createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');
}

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
  #charge;
  #request;
  #insertRequest;
  #finishRequest;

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
    `);
    this.#database = database;
    this.#credit = database.prepare('SELECT key, granted, used FROM credits WHERE id = ?');
    this.#insertCredit = database.prepare('INSERT INTO credits (id, key, granted) VALUES (?, ?, ?) ON CONFLICT DO NOTHING');
    this.#charge = database.prepare('UPDATE credits SET used = used + 1 WHERE id = ? AND used < granted');
    this.#request = database.prepare('SELECT signed, status, type, body FROM requests WHERE credit = ? AND id = ?');
    this.#insertRequest = database.prepare('INSERT INTO requests (credit, id, signed, at) VALUES (?, ?, ?, ?)');
    this.#finishRequest = database.prepare(`
      UPDATE requests SET status = ?, type = ?, body = ? WHERE credit = ? AND id = ? AND status IS NULL
    `);
  }

  /** Check this before the payment. Nobody could use a credit for a malformed key. */
  static isKey(key) { return typeof key === 'string' && KEY.test(key); }

  /** Opens the credit that a settled payment bought. The same payment always gets the same one. */
  open({ transaction, key, requests }) {
    this.#insertCredit.run(transaction, key, requests);
    const { granted, used } = this.#credit.get(transaction);
    return { credit: transaction, requests: granted, left: granted - used };
  }

  /**
   * Serves one request. `handler` returns `{ status, type, body }` and runs for new requests
   * only, or again if the first attempt failed. Such a repeated request costs nothing.
   *
   * If the `body` comes in parts, so does the reply, and it is kept when it is complete. That goes on if the buyer
   * is gone. Until then, the same request gets all parts from the first one on.
   */
  async serve({ authorization, method, url, body = '' }, handler) {
    const [, credit, request, signature] = AUTHORIZATION.exec(authorization) ?? [];
    const account = credit === undefined ? undefined : this.#credit.get(credit);
    if (account === undefined) return refuse(401, 'unknown_credit');
    const key = createPublicKey({
      key: Buffer.concat([SPKI_ED25519_PREFIX, Buffer.from(account.key, 'base64url')]), format: 'der', type: 'spki',
    });
    const bytes = signedBytes({ credit, request, method, url, body });
    if (!verify(null, bytes, key, Buffer.from(signature, 'base64url'))) return refuse(401, 'invalid_signature');

    const signed = createHash('sha256').update(bytes).digest('hex'), id = `${credit}.${request}`;
    const known = this.#begin(credit, request, signed);
    if (known === null) return refuse(402, 'no_requests_left');
    if (known.signed !== signed) return refuse(409, 'request_id_already_used');
    if (known.status !== null) return { status: known.status, type: known.type, body: Buffer.from(known.body) };
    if (!this.#running.has(id)) {
      this.#running.set(id, endAfter(this.#run(credit, request, handler), () => this.#running.delete(id)));
    }
    return this.#running.get(id);
  }

  /** Charges a new request. Returns null if the credit is used up. */
  #begin(credit, request, signed) {
    return inTransaction(this.#database, () => {
      let known = this.#request.get(credit, request) ?? null;
      if (known === null && this.#charge.run(credit).changes === 1) {
        this.#insertRequest.run(credit, request, signed, Date.now());
        known = { signed, status: null };
      }
      return known;
    });
  }

  async #run(credit, request, handler) {
    const { status = 200, type = TYPE, body } = await handler();
    const keep = whole => status >= 500 || this.#finishRequest.run(status, type, whole, credit, request).changes === 1;
    if (isInParts(body)) return { status, type, body: keepParts(body, keep) };
    const reply = { status, type, body: Buffer.from(body) };
    if (keep(reply.body)) return reply;
    // Another process was faster.
    const first = this.#request.get(credit, request) ?? reply;
    return { status: first.status, type: first.type, body: Buffer.from(first.body) };
  }

  /** Forgets the replies of used-up credits to requests before this time in milliseconds. */
  forgetReplies(before) {
    return Number(this.#database.prepare(`
      DELETE FROM requests WHERE at < ? AND status IS NOT NULL
        AND credit IN (SELECT id FROM credits WHERE used = granted)
    `).run(before).changes);
  }

  close() { this.#database.close(); }
}
