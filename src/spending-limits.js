import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

import { COINS, showAmount } from './amounts.js';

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
 * use the same database share the limits. What a program without a limit for the day spends
 * counts for the others, and for a limit that somebody sets later.
 */
export class SpendingLimits {
  #limits;
  #path;
  #shared;
  #database;

  constructor(limits, path) {
    this.#limits = new Map(Object.entries(limits));
    this.#path = path;
  }

  /** SQLite loads only for a wallet that needs it. */
  async #open() {
    this.#shared ??= await import('./shared-database.js');
    return this.#opened();
  }

  /** The database, also if somebody has closed it while a payment was on its way. */
  #opened() {
    if (this.#database !== undefined) return this.#database;
    const { inTransaction, openSharedDatabase } = this.#shared;
    mkdirSync(dirname(this.#path), { recursive: true, mode: 0o700 });
    // An amount of a token with 18 decimals is often too large for a number of SQLite.
    const database = openSharedDatabase(this.#path, `
      CREATE TABLE IF NOT EXISTS reservations (
        id INTEGER PRIMARY KEY, asset TEXT NOT NULL, amount TEXT NOT NULL, until INTEGER NOT NULL, file TEXT
      ) STRICT;
    `);
    // Before 25 December 2026, the table had another name and numbers. What it says still counts.
    const isOld = database.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'payments'");
    if (isOld.get() !== undefined) {
      inTransaction(database, () => {
        if (isOld.get() === undefined) return; // Another program has just done it.
        database.exec(`
          INSERT INTO reservations (asset, amount, until, file) SELECT asset, CAST(amount AS TEXT), until, file FROM payments;
          DROP TABLE payments;
        `);
      });
    }
    this.#database = database;
    return database;
  }

  /** Reserves the price of an offer before the payment is signed. Throws if a limit forbids it. */
  async reserve({ asset, amount }) {
    if (!this.#limits.has(asset)) refuse(`This wallet has no limit for the token ${asset}, so it does not pay with it`);
    if (!/^[1-9]\d*$/.test(amount)) refuse(`The price ${amount} is not an amount that somebody can pay`);
    const { payment, day } = this.#limits.get(asset), price = BigInt(amount);
    // Nobody knows the decimals of another token, so its amounts stay in the smallest units.
    const show = value => (Object.values(COINS).includes(asset) ? showAmount(value, asset) : String(value));
    if (payment !== undefined && price > BigInt(payment)) refuse(`The price is ${show(amount)}, but one payment may cost at most ${show(payment)}`);
    const database = await this.#open(), { inTransaction } = this.#shared, now = Date.now();
    for (const { id, file } of database.prepare('SELECT id, file FROM reservations WHERE until = ?').all(OPEN)) {
      // Somebody has deleted it. It may still have been paid.
      if (!existsSync(file)) database.prepare('UPDATE reservations SET until = ? WHERE id = ?').run(now + DAY_MS, id);
    }
    return inTransaction(database, () => {
      database.prepare('DELETE FROM reservations WHERE until <= ?').run(now);
      // Nothing counts longer than a day from now, unless the clock was fast at the time of the payment, and somebody has corrected it since.
      database.prepare('UPDATE reservations SET until = ? WHERE until > ? AND until <> ?').run(now + DAY_MS, now + DAY_MS, OPEN);
      if (day !== undefined) {
        const spent = database.prepare('SELECT amount FROM reservations WHERE asset = ?').all(asset)
          .reduce((sum, { amount }) => sum + BigInt(amount), 0n);
        if (spent + price > BigInt(day)) {
          refuse(`The price is ${show(amount)}, and ${show(spent)} of the ${show(day)} for 24 hours are already spent or reserved`);
        }
      }
      const { lastInsertRowid } = database.prepare('INSERT INTO reservations (asset, amount, until) VALUES (?, ?, ?)')
        .run(asset, amount, now + DAY_MS);
      return lastInsertRowid;
    });
  }

  /** The payment is signed. Call this before its file exists. */
  sign(reservation, file) {
    if (reservation === null) return;
    this.#opened().prepare('UPDATE reservations SET until = ?, file = ? WHERE id = ?').run(OPEN, file, reservation);
  }

  /** Nobody has seen the payment. */
  cancel(reservation) {
    if (reservation === null) return;
    this.#opened().prepare('DELETE FROM reservations WHERE id = ?').run(reservation);
  }

  /** The network can never take this payment any more. Call this before its file goes. */
  async cancelFile(file) {
    if (!existsSync(this.#path)) return;
    (await this.#open()).prepare('DELETE FROM reservations WHERE file = ? AND until = ?').run(file, OPEN);
  }

  /** The payment has an outcome. Call this before its file goes. */
  async finish(file) {
    if (!existsSync(this.#path)) return;
    const database = await this.#open();
    database.prepare('UPDATE reservations SET until = ? WHERE file = ? AND until = ?').run(Date.now() + DAY_MS, file, OPEN);
  }
  /** Lets go of the file. The next payment opens it again. */
  close() {
    this.#database?.close();
    this.#database = undefined;
  }
}
