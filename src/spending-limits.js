import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const DAY_MS = 86_400_000;
const OPEN = Number.MAX_SAFE_INTEGER;

function refuse(message) {
  throw Object.assign(new Error(message), { code: 'spending_limit' });
}

/**
 * Limits what a wallet spends, for programs that pay on their own.
 *
 * `limits` has an entry for each token that the wallet may use, in atomic units:
 * `{ [asset]: { payment: '100000', day: '1000000' } }`. Both numbers are optional. `day`
 * counts the payments of the last 24 hours.
 *
 * A payment counts from before its signature. While it has no outcome, it has a file and
 * counts for as long as that exists. After that it counts for one more day, even if the
 * seller refused it: a dishonest seller could still send it to the network. Programs that
 * use the same database share the limits.
 */
export class SpendingLimits {
  #limits;
  #path;
  #database;

  constructor(limits, path) {
    this.#limits = new Map(Object.entries(limits));
    this.#path = path;
  }

  async #open() {
    if (this.#database !== undefined) return this.#database;
    const { openSharedDatabase } = await import('./shared-database.js');
    mkdirSync(dirname(this.#path), { recursive: true, mode: 0o700 });
    this.#database = openSharedDatabase(this.#path, `
      CREATE TABLE IF NOT EXISTS payments (
        id INTEGER PRIMARY KEY, asset TEXT NOT NULL, amount INTEGER NOT NULL, until INTEGER NOT NULL, file TEXT
      ) STRICT;
    `);
    return this.#database;
  }

  /** Reserves the price of an offer before the payment is signed. Throws if a limit forbids it. */
  async reserve({ asset, amount }) {
    if (!this.#limits.has(asset)) refuse(`This wallet has no limit for the token ${asset}, so it does not pay with it`);
    if (!/^[1-9]\d*$/.test(amount)) refuse(`The price ${amount} is not an amount that somebody can pay`);
    const { payment, day } = this.#limits.get(asset), price = BigInt(amount);
    if (payment !== undefined && price > BigInt(payment)) refuse(`The price is ${amount}, but one payment may cost at most ${payment}`);
    if (day === undefined) return null;
    const database = await this.#open(), now = Date.now();
    for (const { id, file } of database.prepare('SELECT id, file FROM payments WHERE until = ?').all(OPEN)) {
      // Somebody has deleted it. It may still have been paid.
      if (!existsSync(file)) database.prepare('UPDATE payments SET until = ? WHERE id = ?').run(now + DAY_MS, id);
    }
    database.exec('BEGIN IMMEDIATE');
    try {
      database.prepare('DELETE FROM payments WHERE until <= ?').run(now);
      const sum = database.prepare('SELECT coalesce(sum(amount), 0) AS spent FROM payments WHERE asset = ?');
      sum.setReadBigInts(true);
      const { spent } = sum.get(asset);
      if (spent + price > BigInt(day)) {
        refuse(`The price is ${amount}, and ${spent} of the ${day} for 24 hours are already spent or reserved`);
      }
      const { lastInsertRowid } = database.prepare('INSERT INTO payments (asset, amount, until) VALUES (?, ?, ?)')
        .run(asset, price, now + DAY_MS);
      database.exec('COMMIT');
      return lastInsertRowid;
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  }

  /** The payment is signed. Call this before its file exists. */
  sign(reservation, file) {
    if (reservation === null) return;
    this.#database.prepare('UPDATE payments SET until = ?, file = ? WHERE id = ?').run(OPEN, file, reservation);
  }

  /** Nobody has seen the payment. */
  cancel(reservation) {
    if (reservation === null) return;
    this.#database.prepare('DELETE FROM payments WHERE id = ?').run(reservation);
  }

  /** The network can never take this payment any more. Call this before its file goes. */
  async cancelFile(file) {
    if (!existsSync(this.#path)) return;
    (await this.#open()).prepare('DELETE FROM payments WHERE file = ? AND until = ?').run(file, OPEN);
  }

  /** The payment has an outcome. Call this before its file goes. */
  async finish(file) {
    if (!existsSync(this.#path)) return;
    const database = await this.#open();
    database.prepare('UPDATE payments SET until = ? WHERE file = ? AND until = ?').run(Date.now() + DAY_MS, file, OPEN);
  }
}
