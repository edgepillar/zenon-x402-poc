import { DatabaseSync } from 'node:sqlite';

const TYPE = 'application/json';

/**
 * Wraps a facilitator client. A facilitator lets each payment succeed only once, so a buyer
 * who lost the reply would have paid for nothing. Here a used payment counts as paid again
 * if `isRepeatable(url)` allows it. The seller then has to give the same thing, not another
 * one: a kept reply, or a credit that is already open.
 */
export function acceptUsedPayments(client, isRepeatable = () => true) {
  return {
    getSupported: () => client.getSupported(),
    verify: (payload, requirements) => client.verify(payload, requirements),
    async settle(payload, requirements) {
      const result = await client.settle(payload, requirements);
      if (result.errorReason !== 'duplicate_settlement' || !isRepeatable(new URL(payload.resource.url))) return result;
      const { hash: transaction, address: payer } = payload.payload.transaction;
      return { success: true, transaction, payer, network: requirements.network };
    },
  };
}

/**
 * Keeps the reply to each payment. The same payment always gets the same reply, and the
 * work behind it is done once. Use it together with `acceptUsedPayments`.
 *
 * One process owns the file. Without the file, every old payment could buy once more.
 */
export class PaidReplies {
  #database;
  #running = new Map();
  #find;
  #keep;

  constructor(path) {
    const database = new DatabaseSync(path);
    database.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS replies (
        payment TEXT PRIMARY KEY, at INTEGER NOT NULL, status INTEGER NOT NULL, type TEXT NOT NULL, body BLOB
      ) STRICT, WITHOUT ROWID;
    `);
    this.#database = database;
    this.#find = database.prepare('SELECT status, type, body FROM replies WHERE payment = ?');
    this.#keep = database.prepare('INSERT INTO replies (payment, at, status, type, body) VALUES (?, ?, ?, ?, ?)');
  }

  /**
   * Answers a settled payment. `handler` returns `{ status, type, body }`. It runs again
   * only if it failed before, or if the process ended before it was done.
   */
  async serve(payment, handler) {
    const kept = this.#find.get(payment);
    if (kept?.body === null) return { status: 410, type: TYPE, body: Buffer.from('{"error":"reply_expired"}') };
    if (kept !== undefined) return { status: kept.status, type: kept.type, body: Buffer.from(kept.body) };
    if (!this.#running.has(payment)) {
      this.#running.set(payment, this.#run(payment, handler).finally(() => this.#running.delete(payment)));
    }
    return this.#running.get(payment);
  }

  async #run(payment, handler) {
    const { status = 200, type = TYPE, body } = await handler();
    const reply = { status, type, body: Buffer.from(body) };
    if (status < 500) this.#keep.run(payment, Date.now(), status, type, reply.body);
    return reply;
  }

  /** Forgets the content of replies before this time in milliseconds. Their payments stay used. */
  forget(before) {
    return Number(this.#database.prepare('UPDATE replies SET body = NULL WHERE at < ? AND body IS NOT NULL').run(before).changes);
  }

  close() { this.#database.close(); }
}
