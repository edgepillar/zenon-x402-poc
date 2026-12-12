import { types } from 'node:util';

const { apply, getOwnPropertyDescriptor, getPrototypeOf } = Reflect;
const { isProxy } = types;

// Node installs isOpen on each DatabaseSync instance. Its getter remains
// available after close, so use it to observe the same owned connection.
export function readOwnedSqliteOpenState(database, prototype) {
  if (database === null || typeof database !== 'object' || isProxy(database)
      || getPrototypeOf(database) !== prototype) {
    throw new TypeError('SQLITE_OPEN_STATE_UNKNOWN');
  }
  const descriptor = getOwnPropertyDescriptor(database, 'isOpen');
  if (descriptor?.configurable !== false || descriptor.set !== undefined
      || typeof descriptor.get !== 'function' || isProxy(descriptor.get)) {
    throw new TypeError('SQLITE_OPEN_STATE_UNKNOWN');
  }
  const open = apply(descriptor.get, database, []);
  if (typeof open !== 'boolean') throw new TypeError('SQLITE_OPEN_STATE_UNKNOWN');
  return open;
}
