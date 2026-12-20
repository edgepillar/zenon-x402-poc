import { types } from 'node:util';

const { apply, getOwnPropertyDescriptor, getPrototypeOf } = Reflect;
const { isProxy } = types;

const allocating = new Set();

export function sqliteFileAllocationPending(path) {
  return allocating.has(path);
}

// Only explicit fresh-store factories supply these filesystem operations.
// The trusted synchronous owner must register a NEW empty file at this path.
// No descriptor or filename from its response is used to open the database.
export function allocateFreshSqliteFile(config, allocate, io) {
  const { allowedRoot: root, databasePath: path } = config;
  const { O_CLOEXEC = 0, O_NOFOLLOW, O_NONBLOCK, O_RDWR } = io.constants;
  function requireFile(ok) {
    if (!ok) throw new TypeError('SQLITE_FILE_ALLOCATION_REFUSED');
  }
  requireFile(typeof allocate === 'function' && !isProxy(allocate)
    && !types.isAsyncFunction(allocate) && !types.isGeneratorFunction(allocate)
    && !allocating.has(path) && O_NONBLOCK && O_NOFOLLOW && Number.isInteger(O_RDWR));
  const uid = BigInt(process.getuid());
  const stat = name => io.lstatSync(name, { bigint: true });
  function absent(name) {
    try { stat(name); } catch (error) {
      if (error?.code === 'ENOENT') return;
      throw error;
    }
    requireFile(false);
  }
  function parent() {
    const s = stat(root);
    requireFile(s.isDirectory() && s.uid === uid && (s.mode & 0o7777n) === 0o700n
      && typeof s.dev === 'bigint' && typeof s.ino === 'bigint' && io.realpathSync(root) === root);
    for (const suffix of ['-journal', '-wal', '-shm']) absent(path + suffix);
    return s;
  }
  const before = parent();
  absent(path);
  let receipt;
  allocating.add(path);
  try { receipt = allocate(path); } finally { allocating.delete(path); }

  const identity = stat(path);
  requireFile(typeof identity.dev === 'bigint' && typeof identity.ino === 'bigint'
    && typeof identity.ctimeNs === 'bigint' && typeof identity.mtimeNs === 'bigint'
    && receipt === `${identity.dev}:${identity.ino}:${identity.ctimeNs}`);
  function verify(s) {
    requireFile(s.isFile() && s.uid === uid && s.nlink === 1n && (s.mode & 0o7777n) === 0o600n
      && s.dev === before.dev && s.dev === identity.dev && s.ino === identity.ino && s.size === 0n
      && s.ctimeNs === identity.ctimeNs && s.mtimeNs === identity.mtimeNs);
  }
  function recheck() {
    const current = parent();
    requireFile(current.dev === before.dev && current.ino === before.ino && io.realpathSync(path) === path);
    verify(stat(path));
  }
  verify(identity);
  recheck();
  const fd = io.openSync(path, O_RDWR | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
  try {
    verify(io.fstatSync(fd, { bigint: true }));
    io.fsyncSync(fd);
    verify(io.fstatSync(fd, { bigint: true }));
  } finally {
    io.closeSync(fd);
  }
  recheck();
  return { identity, recheck };
}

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
