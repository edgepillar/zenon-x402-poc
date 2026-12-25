import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { explainFailure } from '../src/explain-failure.js';
import { inTransaction, openSharedDatabase } from '../src/shared-database.js';
import { removeFolder } from '../test-support/workspace.mjs';

test('a transaction does everything or nothing, and a full disk stays the reason', t => {
  const directory = mkdtempSync(join(tmpdir(), 'shared-database-'));
  t.after(() => removeFolder(directory));
  const database = openSharedDatabase(join(directory, 'numbers.sqlite'), 'CREATE TABLE numbers (number INTEGER, filler BLOB) STRICT;');
  const add = (number, bytes = 1) => database.prepare('INSERT INTO numbers VALUES (?, zeroblob(?))').run(number, bytes);
  const numbers = () => database.prepare('SELECT number FROM numbers').all().map(({ number }) => number);
  assert.equal(inTransaction(database, () => add(1).changes), 1);
  assert.throws(() => inTransaction(database, () => {
    add(2);
    throw new Error('something else');
  }), { message: 'something else' });
  // SQLite then goes back by itself.
  database.exec('PRAGMA max_page_count = 5');
  assert.throws(() => inTransaction(database, () => {
    add(3);
    add(4, 100_000);
  }), error => explainFailure(error) === 'The disk is full');
  assert.deepEqual([numbers(), database.isTransaction], [[1], false]);
  database.close();
});
