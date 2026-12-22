import { createHash, createPublicKey, randomUUID, sign, verify } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const KEY = /^[\w-]{43}$/;
const AUTHORIZATION = /^Credits ([0-9a-f]{64})\.([\w-]{1,64})\.([\w-]{86})$/;
const TYPE = 'application/json';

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
 * more, which costs nothing. Pass your own `request` id to repeat a request later.
 */
export function createCreditFetch({ privateKey, credit }) {
  return async (url, { method = 'GET', body, headers, request = randomUUID(), ...options } = {}) => {
    const authorization = authorizeCreditRequest(privateKey, { credit, request, method, url, body });
    const send = () => fetch(url, { ...options, method, body, headers: { ...headers, Authorization: authorization } });
    return send().catch(send);
  };
}

/** The public key as it stands in the address of a credit: `/credits?key=...`. */
export function creditKey(privateKey) {
  return createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');
}

/**
 * Wraps the facilitator client of a server that sells credits. If the reply to a payment was
 * lost, the buyer sends the same payment again. For `isCredit(url)` this counts as paid,
 * because the same payment always opens the same credit.
 */
export function reopenCredits(client, isCredit) {
  return {
    getSupported: () => client.getSupported(),
    verify: (payload, requirements) => client.verify(payload, requirements),
    async settle(payload, requirements) {
      const result = await client.settle(payload, requirements);
      if (result.errorReason !== 'duplicate_settlement' || !isCredit(new URL(payload.resource.url))) return result;
      const { hash: transaction, address: payer } = payload.payload.transaction;
      return { success: true, transaction, payer, network: requirements.network };
    },
  };
}

/**
 * Credits: a buyer pays once and then makes many requests without waiting for the network.
 *
 * The buyer pays for a resource whose address contains a public key. The payment signs this
 * address, so only the owner of the key can use the credit. Every request has an id and is
 * charged once. If its reply is lost, the same request gets the same reply again.
 *
 * One process owns the file. It keeps every credit, because a payment must never open two.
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
    const database = new DatabaseSync(path);
    database.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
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
    this.#finishRequest = database.prepare('UPDATE requests SET status = ?, type = ?, body = ? WHERE credit = ? AND id = ?');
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
      const reply = this.#run(credit, request, handler).finally(() => this.#running.delete(id));
      this.#running.set(id, reply);
    }
    return this.#running.get(id);
  }

  /** Charges a new request. Returns null if the credit is used up. */
  #begin(credit, request, signed) {
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      let known = this.#request.get(credit, request) ?? null;
      if (known === null && this.#charge.run(credit).changes === 1) {
        this.#insertRequest.run(credit, request, signed, Date.now());
        known = { signed, status: null };
      }
      this.#database.exec('COMMIT');
      return known;
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
  }

  async #run(credit, request, handler) {
    const { status = 200, type = TYPE, body } = await handler();
    const reply = { status, type, body: Buffer.from(body) };
    if (status < 500) this.#finishRequest.run(status, type, reply.body, credit, request);
    return reply;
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
