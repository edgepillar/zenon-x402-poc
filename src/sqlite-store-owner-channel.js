import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { closeSync, fstatSync, readSync, writeSync } from 'node:fs';
import process from 'node:process';

const F = Object.freeze, GETUID = process.getuid;
function fail() { throw new TypeError('SQLITE_STORE_OWNER_CHANNEL'); }
function same(a, b) {
  return a.dev === b.dev && a.ino === b.ino && a.uid === b.uid && a.gid === b.gid && a.mode === b.mode;
}

export function captureProviderStoreChannel(args) {
  const channel = capture(args, args.tlsFd, ['service', 'intake'], 144);
  const bind = F((configuration, digest, guard) => {
    if (configuration.applicationMode !== 'FRESH') fail();
    return channel.bind([configuration.serviceStore.databasePath, configuration.intakeStore.databasePath], digest, guard);
  });
  if (!Object.hasOwn(args, 'observerRequestFd') && !Object.hasOwn(args, 'observerReplyFd')) {
    return F({ ...channel, bind });
  }
  // The provider may be listening for some time before a binding is
  // committed. Start a separate bounded exchange only at observer creation.
  const { observerRequestFd: request, observerReplyFd: reply } = args;
  let observer;
  try {
    if (new Set([request, reply, args.storeRequestFd, args.storeReplyFd]).size !== 4) fail();
    observer = capture({ ...args, storeRequestFd: request, storeReplyFd: reply },
      args.tlsFd, ['observer'], 72, [args.storeRequestFd, args.storeReplyFd]);
  } catch (error) {
    channel.close();
    throw error;
  }
  const bindObserver = F((configuration, digest, guard) => {
    if (configuration.applicationMode !== 'FRESH' || typeof digest !== 'string'
        || !/^[0-9a-f]{64}$/u.test(digest)) fail();
    const root = configuration.funding.intake.observerRoot;
    if (typeof root !== 'string' || !root.startsWith('/') || root.endsWith('/')) fail();
    return F(path => {
      if (!channel.completed() || typeof path !== 'string' || !path.startsWith(root + '/')) fail();
      const name = path.slice(root.length + 1);
      if (!/^funding-observer-[a-f0-9]{64}\.sqlite$/u.test(name)) fail();
      const pin = createHash('sha256').update(digest + '\n' + name, 'ascii').digest('hex');
      return observer.bind([path], pin, guard)('observer', path);
    });
  });
  const close = F(() => {
    try { channel.close(); } finally { observer.close(); }
  });
  return F({ bind, bindObserver, close, completed: F(() => channel.completed() && observer.completed()) });
}

export function captureSpendingStoreChannel(args) {
  const channel = capture(args, args.keyFd, ['spending'], 72);
  const bind = F((configuration, digest, guard) => {
    if (configuration.storageProfile.mode !== 'CREATE_NEW') fail();
    const request = channel.bind([configuration.storageProfile.databasePath], digest, guard);
    return F(path => request('spending', path));
  });
  return F({ ...channel, bind });
}

// The journal owner replies with three inode numbers on the independently
// selected device, in directory, state, marker order.
export function captureJournalChannel(args) {
  if (args.mode !== 'INITIALIZE_JOURNAL') fail();
  const channel = capture({ ...args, storeRequestFd: args.journalRequestFd, storeReplyFd: args.journalReplyFd },
    null, ['journal'], 71);
  return F({
    close: channel.close,
    bind(directory, digest, guard) {
      const request = channel.bind([directory], digest, guard);
      return F(() => {
        const receipt = request('journal', directory);
        const ids = receipt.split(':').map(BigInt);
        if (ids.join(':') !== receipt) fail();
        if (!channel.completed() || ids.some(id => id <= 0n) || new Set(ids).size !== 3) fail();
        return F({ directory: ids[0], state: ids[1], marker: ids[2] });
      });
    },
  });
}

// The task owner supplies a private append-only request file and a private
// read-only reply file. Only role names, the public profile hash and file
// identities cross this channel. Neither side accepts a path from its peer.
function capture(args, credentialFd, roles, maxBytes, reserved = []) {
  const { storeRequestFd: request, storeReplyFd: reply, bootstrapMs } = args;
  const journal = roles[0] === 'journal';
  const descriptors = [args.profileFd, args.outputFd, request, reply];
  if (!journal) descriptors.push(credentialFd, args.inputFd);
  if (process.platform !== 'linux' || args.mode !== (journal ? 'INITIALIZE_JOURNAL' : 'RUN')
      || !Number.isInteger(bootstrapMs) || bootstrapMs < 1 || bootstrapMs > 60000
      || new Set(descriptors).size !== descriptors.length
      || !descriptors.every(fd => Number.isInteger(fd) && fd >= 3 && fd <= 1023)) fail();
  const uid = BigInt(Reflect.apply(GETUID, process, []));
  const inspect = (fd, expected) => {
    const s = fstatSync(fd, { bigint: true });
    if (!s.isFile() || s.nlink !== 1n || (s.mode & 0o7777n) !== 0o600n || s.uid !== uid
        || (expected && !same(s, expected))) fail();
    return s;
  };
  const out = inspect(request), input = inspect(reply);
  if (out.size !== 0n || input.size !== 0n || out.dev !== input.dev || out.ino === input.ino) fail();
  for (const fd of [0, 1, 2, ...reserved]) {
    const s = fstatSync(fd, { bigint: true });
    if (s.dev === out.dev && (s.ino === out.ino || s.ino === input.ino)) fail();
  }
  let closed = false, bound = false, complete = false;
  const close = F(() => {
    if (closed) return;
    closed = true;
    let failed = false;
    for (const [fd, expected] of [[request, out], [reply, input]]) {
      try {
        inspect(fd, expected);
        if (closeSync(fd) !== undefined) failed = true;
      } catch { failed = true; }
    }
    if (failed) fail();
  });
  const bind = F((paths, digest, guard) => {
    if (bound || closed || typeof guard !== 'function'
        || typeof digest !== 'string' || !/^[0-9a-f]{64}$/u.test(digest)) fail();
    bound = true;
    const pause = new Int32Array(new SharedArrayBuffer(4));
    let next = 0, written = 0, received = '', deadline;
    const check = () => {
      guard();
      if (closed || process.hrtime.bigint() >= deadline) fail();
    };
    const read = () => {
      const size = inspect(reply, input).size;
      if (size < BigInt(received.length) || size > BigInt(maxBytes)) fail();
      const bytes = Buffer.alloc(Number(size));
      if (size && readSync(reply, bytes, 0, bytes.length, 0) !== bytes.length) fail();
      const text = bytes.toString('latin1');
      if (!text.startsWith(received)) fail();
      return text;
    };
    return F((role, path) => {
      const index = next;
      next = -1;
      if (index < 0 || index >= roles.length || role !== roles[index] || path !== paths[index]) fail();
      if (index === 0) deadline = process.hrtime.bigint() + BigInt(bootstrapMs) * 1000000n;
      check();
      if (inspect(request, out).size !== BigInt(written) || read() !== received) fail();
      const line = Buffer.from(role + ' ' + digest + '\n', 'ascii');
      if (writeSync(request, line) !== line.length) fail();
      written += line.length;
      for (;;) {
        check();
        if (inspect(request, out).size !== BigInt(written)) fail();
        const text = read(), answer = text.slice(received.length);
        if (answer.includes('\n')) {
          const match = /^(service|intake|spending|observer|journal) ([0-9]{1,20}:[0-9]{1,20}:[0-9]{1,20})\n$/u.exec(answer);
          if (!match || match[1] !== role || match[0] !== answer) fail();
          received = text;
          check();
          if (read() !== received) fail();
          if (index === roles.length - 1) {
            close();
            complete = true;
          } else next = index + 1;
          return match[2];
        }
        if (answer.length >= role.length + 64) fail();
        Atomics.wait(pause, 0, 0, 5);
      }
    });
  });
  return F({ bind, close, completed: F(() => complete) });
}
