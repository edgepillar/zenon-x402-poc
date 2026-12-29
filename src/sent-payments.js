/**
 * The payments that a shop has given to its facilitator, except the refused ones, in a table of its `database`. The first time, `earlier` is
 * a query for the ids of those that an older version has kept.
 */
export class SentPayments {
  #find;
  #note;
  #forget;

  constructor(database, earlier) {
    database.exec('CREATE TABLE IF NOT EXISTS sent_payments (payment TEXT PRIMARY KEY) STRICT, WITHOUT ROWID');
    if (database.prepare('SELECT 1 FROM sent_payments LIMIT 1').get() === undefined) database.exec(`INSERT INTO sent_payments ${earlier} ON CONFLICT DO NOTHING`);
    this.#find = database.prepare('SELECT 1 FROM sent_payments WHERE payment = ?');
    this.#note = database.prepare('INSERT INTO sent_payments (payment) VALUES (?) ON CONFLICT DO NOTHING');
    this.#forget = database.prepare('DELETE FROM sent_payments WHERE payment = ?');
  }

  has(payment) { return this.#find.get(payment) !== undefined; }

  /** Returns whether it is new. */
  note(payment) { return this.#note.run(payment).changes === 1; }

  forget(payment) { this.#forget.run(payment); }
}
