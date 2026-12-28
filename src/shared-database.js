import { DatabaseSync } from 'node:sqlite';

const PATIENCE_MS = 10_000, BUSY = 5;

/**
 * Opens a database that several processes may use, and creates its tables.
 *
 * SQLite waits while another process writes. It does not wait while another one creates the
 * same file, as the copies of a program do if they start together. This tries again then.
 */
export function openSharedDatabase(path, tables) {
  const fail = error => { throw Object.assign(error, { path }); }, end = Date.now() + PATIENCE_MS;
  let database;
  try { database = new DatabaseSync(path, { timeout: PATIENCE_MS }); } catch (error) { fail(error); }
  for (;;) {
    try {
      database.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; ${tables}`);
      return database;
    } catch (error) {
      if ((error.errcode & 0xff) === BUSY && Date.now() < end) continue;
      database.close();
      fail(error);
    }
  }
}

/** Does all the changes of `work` or none, and returns its result. */
export function inTransaction(database, work) {
  database.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    database.exec('COMMIT');
    return result;
  } catch (error) {
    // SQLite has already gone back by itself after some errors, for example on a full disk.
    if (database.isTransaction) database.exec('ROLLBACK');
    throw error;
  }
}
