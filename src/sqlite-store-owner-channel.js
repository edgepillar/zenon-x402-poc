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
  const revisions = Object.hasOwn(args, 'revisionRequestFd') || Object.hasOwn(args, 'revisionReplyFd');
  if (!Object.hasOwn(args, 'observerRequestFd') && !Object.hasOwn(args, 'observerReplyFd')) {
    if (revisions) { channel.close(); fail(); }
    return F({ ...channel, bind });
  }
  // The provider may be listening for some time before a binding is
  // committed. Start a separate bounded exchange only at observer creation.
  const { observerRequestFd: request, observerReplyFd: reply } = args;
  let observer, journal;
  try {
    if (new Set([request, reply, args.storeRequestFd, args.storeReplyFd]).size !== 4) fail();
    observer = capture({ ...args, storeRequestFd: request, storeReplyFd: reply },
      args.tlsFd, ['observer'], 72, [args.storeRequestFd, args.storeReplyFd]);
    if (revisions) journal = revisionChannel(args, () => channel.completed() && observer.completed(),
      [args.storeRequestFd, args.storeReplyFd, request, reply]);
  } catch (error) {
    try { channel.close(); } finally { observer?.close(); }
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
    try { channel.close(); } finally {
      try { observer.close(); } finally { journal?.close(); }
    }
  });
  return F({
    bind, bindObserver, close,
    ...(journal ? { bindRevisions: journal.bindRevisions, verifyRevisions: journal.verifyRevisions } : {}),
    completed: F(() => channel.completed() && observer.completed() && (!journal || journal.completed())),
  });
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
// read-only reply file. Only fixed roles, file metadata, revision numbers and
// digests cross this channel. Neither side accepts a path from its peer.
function transport(args, credentialFd, journal, maxBytes, reserved) {
  const { storeRequestFd: request, storeReplyFd: reply, bootstrapMs } = args;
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
  let closed = false;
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
  const pause = new Int32Array(new SharedArrayBuffer(4));
  let written = 0, received = '';
  function read() {
    const size = inspect(reply, input).size;
    if (size < BigInt(received.length) || size > BigInt(maxBytes)) fail();
    const bytes = Buffer.alloc(Number(size));
    if (size && readSync(reply, bytes, 0, bytes.length, 0) !== bytes.length) fail();
    const text = bytes.toString('latin1');
    if (!text.startsWith(received)) fail();
    return text;
  }
  function verify() {
    if (closed || inspect(request, out).size !== BigInt(written) || read() !== received) fail();
  }
  function ask(message, answerCap, deadline, guard) {
    const check = () => {
      guard();
      if (closed || process.hrtime.bigint() >= deadline) fail();
    };
    check();
    verify();
    const line = Buffer.from(message + '\n', 'ascii');
    if (writeSync(request, line) !== line.length) fail();
    written += line.length;
    for (;;) {
      check();
      if (inspect(request, out).size !== BigInt(written)) fail();
      const text = read(), answer = text.slice(received.length);
      if (answer.includes('\n')) {
        if (answer.length > answerCap || answer.indexOf('\n') !== answer.length - 1) fail();
        received = text;
        check();
        verify();
        return answer.slice(0, -1);
      }
      if (answer.length >= answerCap) fail();
      Atomics.wait(pause, 0, 0, 5);
    }
  }
  return { ask, close, verify, closed: () => closed, device: out.dev };
}

function capture(args, credentialFd, roles, maxBytes, reserved = []) {
  const { bootstrapMs } = args;
  const { ask, close, closed } = transport(args, credentialFd, roles[0] === 'journal', maxBytes, reserved);
  let bound = false, complete = false;
  const bind = F((paths, digest, guard) => {
    if (bound || closed() || typeof guard !== 'function'
        || typeof digest !== 'string' || !/^[0-9a-f]{64}$/u.test(digest)) fail();
    bound = true;
    let next = 0, deadline;
    return F((role, path) => {
      const index = next;
      next = -1;
      if (index < 0 || index >= roles.length || role !== roles[index] || path !== paths[index]) fail();
      if (index === 0) deadline = process.hrtime.bigint() + BigInt(bootstrapMs) * 1000000n;
      const answer = ask(role + ' ' + digest, role.length + 64, deadline, guard);
      const match = /^(service|intake|spending|observer|journal) ([0-9]{1,20}:[0-9]{1,20}:[0-9]{1,20})$/u.exec(answer);
      if (!match || match[1] !== role) fail();
      if (index === roles.length - 1) {
        close();
        complete = true;
      } else next = index + 1;
      return match[2];
    });
  });
  return F({ bind, close, completed: F(() => complete) });
}

// One clean original: validation, optional acknowledgement, inclusion.
// The owner selects all names and must account for both sides of each swap.
function revisionChannel(args, storesReady, reserved) {
  const { revisionRequestFd: request, revisionReplyFd: reply, bootstrapMs } = args;
  if (new Set([...reserved, request, reply]).size !== 6) fail();
  const port = transport({ ...args, storeRequestFd: request, storeReplyFd: reply },
    args.tlsFd, false, 456, reserved);
  const hash = value => typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value);
  const id = value => typeof value === 'bigint' && value > 0n && value < 10n ** 20n;
  let phase = 'new', revision = 0, complete = false;
  function enter(expected) {
    const previous = phase;
    phase = 'held';
    if (previous !== expected) fail();
  }
  const bindRevisions = F((config, digest, guard) => {
    enter('new');
    const budget = config.control.operationBudgetMs, limit = config.journal.maxFileBytes;
    if (config.applicationMode !== 'FRESH' || !hash(digest) || typeof guard !== 'function'
        || !Number.isInteger(budget) || budget < 1 || budget > 60000
        || !Number.isInteger(limit) || limit < 1024 || limit > 4194304) fail();
    const start = () => process.hrtime.bigint() + BigInt(Math.min(bootstrapMs, budget)) * 1000000n;
    const answer = port.ask('revision ' + digest, 72, start(), guard);
    const parsed = /^revision ([1-9]\d{0,19}):([1-9]\d{0,19}):([1-9]\d{0,19})$/u.exec(answer);
    if (!parsed) fail();
    const [directory, state, marker] = parsed.slice(1).map(BigInt);
    const used = new Set([directory, state, marker]);
    if (used.size !== 3) fail();
    const identity = F({ device: port.device, directory, state, marker });
    let live = state, priorDigest, pending, deadline;
    phase = 'ready';
    const reserve = F(row => {
      enter('ready');
      if (!storesReady() || revision >= 3 || row.revision !== revision + 1 || row.previous !== live
          || !hash(row.previousDigest) || !hash(row.digest) || row.previousDigest === row.digest
          || (revision && row.previousDigest !== priorDigest)
          || !Number.isInteger(row.bytes) || row.bytes < 1 || row.bytes > limit) fail();
      deadline = start();
      const prefix = 'reserve ' + row.revision + ' ';
      const line = prefix + [live, row.previousDigest, row.bytes, row.digest].join(' ');
      const result = port.ask(line, 52, deadline, guard);
      const receipt = result.slice(prefix.length);
      if (!result.startsWith(prefix) || !/^[1-9]\d{0,19}:[1-9]\d{0,19}$/u.test(receipt)) fail();
      const candidate = BigInt(receipt.split(':')[0]);
      if (used.has(candidate)) fail();
      used.add(candidate);
      pending = { candidate, digest: row.digest, bytes: row.bytes, previousDigest: row.previousDigest };
      phase = 'reserved';
      return receipt;
    });
    const exchange = F(row => {
      enter('reserved');
      if (row.revision !== revision + 1 || row.previous !== live || row.previousDigest !== pending.previousDigest
          || row.candidate !== pending.candidate || row.digest !== pending.digest || row.bytes !== pending.bytes
          || !id(row.previousTime) || !id(row.candidateTime)) fail();
      const prefix = 'exchange ' + row.revision + ' ';
      const line = prefix + [row.candidate, row.candidateTime, row.previousTime].join(' ');
      if (port.ask(line, 76, deadline, guard) !== prefix + pending.digest) fail();
      live = pending.candidate;
      priorDigest = pending.digest;
      revision++;
      phase = 'ready';
      return priorDigest;
    });
    return F({ identity, reserve, exchange });
  });
  const verifyRevisions = F(final => {
    enter('ready');
    if (revision < 2 || final.revision !== revision || final.records.length !== 1
        || final.records[0].evidenceState !== 'MOMENTUM_INCLUDED') fail();
    port.verify();
    phase = 'verified';
  });
  const close = F(() => {
    if (phase === 'closed') return;
    const verified = phase === 'verified';
    phase = 'closed';
    try {
      if (verified) port.verify();
    } finally {
      port.close();
    }
    complete = verified;
  });
  return F({ bindRevisions, verifyRevisions, close, completed: F(() => complete) });
}
