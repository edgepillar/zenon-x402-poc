import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const mockUrl = 'mock:sqlite-database-open-state';
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'node:sqlite') return { url: mockUrl, shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === mockUrl) {
      return { format: 'module', shortCircuit: true, source: `
        export class DatabaseSync {
          #open = true;
          constructor() {
            Object.defineProperty(this, 'isOpen', {
              get() { return this.#open; }, enumerable: true, configurable: false,
            });
          }
          close() { this.#open = false; }
        }
      ` };
    }
    return next(url, context);
  },
});
const [{ DatabaseSync }, { readOwnedSqliteOpenState }, spendingOwner, payerStore] = await (async () => {
  try {
    return [await import('node:sqlite'), await import('../src/sqlite-database-open-state.js'),
      await import('../src/original-funding-spending-file-owner.js'),
      await import('../src/service-credit-zenon-funding-post-v1-payer-recovery-sqlite-store.js')];
  } finally {
    hooks.deregister();
  }
})();

test('both main store modules load before an instance exists', () => {
  assert.equal(typeof spendingOwner.openOriginalFundingSpendingFileOwner, 'function');
  assert.equal(typeof payerStore.ZenonFundingPayerRecoverySqliteStore, 'function');
});

test('observes the same nonconfigurable instance accessor across close', () => {
  const database = new DatabaseSync();
  assert.equal(Object.getOwnPropertyDescriptor(DatabaseSync.prototype, 'isOpen'), undefined);
  assert.equal(readOwnedSqliteOpenState(database, DatabaseSync.prototype), true);
  database.close();
  assert.equal(readOwnedSqliteOpenState(database, DatabaseSync.prototype), false);
});

test('rejects missing, configurable, nonboolean and proxied open state', () => {
  const missing = Object.create(DatabaseSync.prototype);
  const configurable = Object.create(DatabaseSync.prototype, { isOpen: { configurable: true, get: () => false } });
  const nonboolean = Object.create(DatabaseSync.prototype, { isOpen: { get: () => null } });
  let trapCalls = 0;
  const proxy = new Proxy(new DatabaseSync(), {
    getPrototypeOf() { trapCalls++; return DatabaseSync.prototype; },
    getOwnPropertyDescriptor() { trapCalls++; },
  });
  for (const database of [missing, configurable, nonboolean, proxy]) {
    assert.throws(() => readOwnedSqliteOpenState(database, DatabaseSync.prototype), /SQLITE_OPEN_STATE_UNKNOWN/);
  }
  assert.equal(trapCalls, 0);
});
