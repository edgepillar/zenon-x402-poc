import { WENT_BACK } from './refunds.js';
import { SentPayments } from './sent-payments.js';
import { openSharedDatabase } from './shared-database.js';
import { endAfter, isInParts, keepParts } from './shared-parts.js';

export { acceptOldPrices } from './old-prices.js';
export { forgetOldReplies } from './old-replies.js';

const TYPE = 'application/json';

/**
 * Wraps a facilitator client. A facilitator lets each payment succeed only once, so a buyer
 * who lost the reply would have paid for nothing. Here a used payment counts as paid again
 * if `isRepeatable(url)` allows it. The seller then has to give the same thing, not another
 * one: a kept reply, or a credit that is already open. A payment that the shop has sent back counts no more.
 *
 * This is only about payments on Zenon. Other networks have the same name for a payment that
 * comes twice, but there it does not say that the payment succeeded.
 */
export function acceptUsedPayments(client, isRepeatable = () => true) {
  return {
    getSupported: () => client.getSupported(),
    verify: (payload, requirements) => client.verify(payload, requirements),
    async settle(payload, requirements) {
      const result = await client.settle(payload, requirements);
      const { network } = requirements, isUsed = network.startsWith('zenon:') && result.errorReason === 'duplicate_settlement';
      if (!isUsed || result.errorMessage === WENT_BACK || !isRepeatable(new URL(payload.resource.url))) return result;
      const { hash: transaction, address: payer } = payload.payload.transaction;
      return { success: true, transaction, payer, network };
    },
  };
}

const problem = (status, error) => ({ status, type: TYPE, body: Buffer.from(JSON.stringify({ error })) });

/**
 * Keeps the reply to each payment. The same payment always gets the same reply, and the
 * work behind it is done once. Use it together with `acceptUsedPayments`.
 *
 * A payment names the address, not the content of a request. If your resource takes a body,
 * pass its hash as `request`. The payment of one request then never gets the reply to another.
 *
 * Several processes of one computer can share the file. If the same payment arrives at two of
 * them at the same moment, both do the work, but only the first reply counts. Without the file,
 * every old payment could buy once more.
 */
export class PaidReplies {
  #database;
  #running = new Map();
  #find;
  #keep;

  /** For `acceptOldPrices`. */
  sent;

  constructor(path) {
    const database = openSharedDatabase(path, `
      CREATE TABLE IF NOT EXISTS paid_replies (
        payment TEXT PRIMARY KEY, request TEXT NOT NULL, at INTEGER NOT NULL, status INTEGER NOT NULL, type TEXT NOT NULL,
        body BLOB
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS kept_replies ON paid_replies (at) WHERE body IS NOT NULL;
    `);
    this.#database = database;
    this.sent = new SentPayments(database, 'SELECT payment FROM paid_replies WHERE true');
    this.#find = database.prepare('SELECT request, status, type, body FROM paid_replies WHERE payment = ?');
    this.#keep = database.prepare(`
      INSERT INTO paid_replies (payment, request, at, status, type, body) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING
    `);
  }

  /**
   * Answers a settled payment. `handler` returns `{ status, type, body }`. It runs again
   * only if it failed before, or if the process ended before it was done.
   *
   * If the `body` comes in parts, so does the reply, and it is kept when it is complete. That goes on if the buyer
   * is gone. Until then, the same payment gets all parts from the first one on.
   *
   * If `payment` is null, which `paymentIdOf` gives for other networks, the handler just runs, and nothing is kept.
   */
  async serve(payment, handler, request = '') {
    if (payment === null) {
      const { status = 200, type = TYPE, body } = await handler();
      return { status, type, body: isInParts(body) ? body : Buffer.from(body) };
    }
    const known = this.#find.get(payment) ?? this.#running.get(payment);
    if (known === undefined) {
      const reply = endAfter(this.#run(payment, handler, request), () => this.#running.delete(payment));
      this.#running.set(payment, { request, reply });
      return reply;
    }
    if (known.request !== request) return problem(409, 'payment_used_for_another_request');
    if (known.reply !== undefined) return known.reply;
    if (known.body === null) return problem(410, 'reply_expired');
    return { status: known.status, type: known.type, body: Buffer.from(known.body) };
  }

  async #run(payment, handler, request) {
    const { status = 200, type = TYPE, body } = await handler();
    const keep = whole => status >= 500 || this.#keep.run(payment, request, Date.now(), status, type, whole).changes === 1;
    if (isInParts(body)) return { status, type, body: keepParts(body, keep) };
    const reply = { status, type, body: Buffer.from(body) };
    if (keep(reply.body)) return reply;
    // Another process was faster.
    this.#running.delete(payment);
    return this.serve(payment, handler, request);
  }

  /** Forgets the content of replies before this time in milliseconds, or only of the `most` oldest ones. Returns of how many. Their payments stay used. */
  forget(before, most = -1) {
    return Number(this.#database.prepare(`
      UPDATE paid_replies SET body = NULL WHERE payment IN (SELECT payment FROM paid_replies WHERE at < ? AND body IS NOT NULL ORDER BY at LIMIT ?)
    `).run(before, most).changes);
  }

  close() { this.#database.close(); }
}
