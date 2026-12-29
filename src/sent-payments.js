import { inTransaction } from './shared-database.js';

/**
 * The payments that a shop has given to its facilitator, except the refused ones, in two tables of its `database`: those on trial, and those
 * that the network has or may have. So a refusal in one copy of the shop never removes what another copy has learned at the same moment. The first
 * time, `earlier` is a query for the ids of those that an older version has kept.
 */
export class SentPayments {
  #database;
  #find;
  #try;
  #keep;
  #end;

  constructor(database, earlier) {
    this.#database = database;
    database.exec(`
      CREATE TABLE IF NOT EXISTS sent_payments (payment TEXT PRIMARY KEY) STRICT, WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS tried_payments (payment TEXT PRIMARY KEY) STRICT, WITHOUT ROWID;
    `);
    if (database.prepare('SELECT 1 FROM sent_payments LIMIT 1').get() === undefined) database.exec(`INSERT INTO sent_payments ${earlier} ON CONFLICT DO NOTHING`);
    this.#find = database.prepare('SELECT 1 FROM sent_payments WHERE payment = ?1 UNION ALL SELECT 1 FROM tried_payments WHERE payment = ?1');
    this.#try = database.prepare('INSERT INTO tried_payments (payment) VALUES (?) ON CONFLICT DO NOTHING');
    this.#keep = database.prepare('INSERT INTO sent_payments (payment) VALUES (?) ON CONFLICT DO NOTHING');
    this.#end = database.prepare('DELETE FROM tried_payments WHERE payment = ?');
  }

  /** Whether the network may have this payment. If the shop has stopped during the trial, nobody knows. */
  has(payment) { return this.#find.get(payment) !== undefined; }

  /** Call this before the facilitator gets the payment. */
  begin(payment) { this.#try.run(payment); }

  /** The facilitator has sent it, or nobody knows. */
  keep(payment) {
    inTransaction(this.#database, () => {
      this.#keep.run(payment);
      this.#end.run(payment);
    });
  }

  /** The facilitator has refused it. */
  drop(payment) { this.#end.run(payment); }
}
