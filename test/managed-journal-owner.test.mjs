// Run the journal setup state machine and its owner channel with memory
// descriptors, a fixed clock and a synthetic serializer. No real journal I/O.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, posix } from 'node:path';
import test from 'node:test';
import { types } from 'node:util';
import * as vm from 'node:vm';

const root = '/memory', directory = root + '/journal';
const initial = {
  fileName: 'settlement-journal.json', markerFileName: '.settlement-journal.initialized',
  serialized: '{"revision":0}\n',
};
const profile = JSON.stringify({ expectedDevice: '9', journal: {
  allowedRoot: root, directory, maxFileBytes: 4096, maxRecords: 1,
}, operationBudgetMs: 500, providerJournalSetupVersion: 1 });
const expected = 'journal ' + createHash('sha256').update(profile).digest('hex') + '\n';

async function simulate(fault = '') {
  const selected = Buffer.from(profile), closed = [], opened = [], reads = [], results = [];
  const statePath = directory + '/' + initial.fileName, markerPath = directory + '/' + initial.markerFileName;
  const files = new Map([[7, ''], [8, ''], [22, initial.serialized], [23, '']]);
  const paths = new Map([[root, 20], [directory, 21], [statePath, 22], [markerPath, 23]]);
  const constants = { O_RDONLY: 0, O_DIRECTORY: 1, O_NOFOLLOW: 2, O_NONBLOCK: 4 };
  let now = 0n, created = fault === 'occupied', mutations = 0;
  const proc = { platform: 'linux', getuid: () => 7, hrtime: { bigint: () => now }, on() {}, off() {} };
  function info(fd) {
    assert.ok(Number.isInteger(fd));
    const folder = fd === 20 || fd === 21;
    return {
      dev: 9n, ino: BigInt(fd), uid: 7n, gid: 7n, mode: folder ? 0o700n : 0o600n,
      size: BigInt(files.get(fd)?.length ?? 0), nlink: 1n,
      isDirectory: () => folder, isFile: () => files.has(fd),
    };
  }
  function pathOf(value) {
    return value.replace(/^\/proc\/self\/fd\/(20|21)/, (_, fd) => fd === '20' ? root : directory);
  }
  class Dir {
    names = [initial.fileName, initial.markerFileName, ...(fault === 'extra' ? ['other'] : [])];
    readSync() { return this.names.length ? { name: this.names.shift() } : null; }
    closeSync() { closed.push('listing'); }
  }
  const fs = {
    constants, Dir, opendirSync: () => new Dir(), fstatSync: info, realpathSync: pathOf,
    lstatSync(path, options) {
      const name = pathOf(path);
      if (!created && name !== root) {
        assert.equal(options.throwIfNoEntry, false);
        return;
      }
      return info(paths.get(name));
    },
    statSync: path => info(paths.get(pathOf(path))),
    mkdirSync() { mutations++; throw new Error(); },
    openSync(path, flags) {
      const fd = paths.get(pathOf(path));
      if (fd !== 20 && !created) throw new Error();
      opened.push([fd, flags]);
      return fd;
    },
    closeSync(fd) {
      closed.push(fd);
      if (fault === 'close' && fd === 22) throw new Error();
    },
    fsyncSync(fd) { assert.equal(fd, 20); },
    writeSync(fd, bytes) {
      if (fd !== 7) { mutations++; throw new Error(); }
      files.set(7, files.get(7) + bytes.toString());
      created = true;
      const replies = {
        folder: 'journal 24:22:23\n', state: 'journal 21:24:23\n', marker: 'journal 21:22:24\n',
        wrong: 'service 21:22:23\n', alias: 'journal 21:22:22\n', padded: 'journal 21:022:23\n',
        timeout: '', duplicate: 'journal 21:22:23\njournal 21:22:23\n',
      };
      files.set(8, replies[fault] ?? 'journal 21:22:23\n');
      if (fault === 'content') files.set(22, initial.serialized.replace('0', '1'));
      if (fault === 'nonempty') files.set(23, 'x');
      return bytes.length;
    },
    readSync(fd, buffer, offset, length, position) {
      if (fd !== 8) reads.push(fd);
      return Buffer.from(files.get(fd)).copy(buffer, offset, position, position + length);
    },
  };
  const context = vm.createContext({ selected, results, Atomics: { wait() { now += 100000000n; } } });
  const ports = {
    'node:buffer': { Buffer }, 'node:util': { types, TextDecoder }, 'node:fs': fs,
    'node:crypto': { createHash, default: { createHash } }, 'node:path': { basename, posix },
    'node:process': { default: proc, hrtime: proc.hrtime },
    'node:timers': { setTimeout: () => ({}), clearTimeout() {} },
    './settlement-journal.js': { createSettlementJournalInitialization: () => initial },
    './issued-provider-native-pipes.js': vm.runInContext('({ createNativeIssuedProviderOperatorPipes: () => ({' +
      'readProfile: async () => selected, writeSetupResult: async s => { results.push(JSON.parse(s)); },' +
      'close: async () => {} }) })', context),
  };
  const modules = new Map();
  function link(name) {
    if (modules.has(name)) return modules.get(name);
    let module;
    if (Object.hasOwn(ports, name)) {
      module = new vm.SyntheticModule(Object.keys(ports[name]), function () {
        for (const [key, value] of Object.entries(ports[name])) this.setExport(key, value);
      }, { context });
    } else {
      assert.ok(['./issued-provider-native-journal-setup.js', './issued-provider-journal-setup.js',
        './sqlite-store-owner-channel.js', './issued-provider-startup-stop.js', './canonical.js'].includes(name));
      module = new vm.SourceTextModule(readFileSync(new URL('../src/' + name.slice(2), import.meta.url), 'utf8'),
        { context, identifier: name });
    }
    modules.set(name, module);
    return module;
  }
  const entry = link('./issued-provider-native-journal-setup.js');
  await entry.link(link);
  await entry.evaluate();
  const args = vm.runInContext("Object.freeze({ mode: 'INITIALIZE_JOURNAL', profileFd: 3, outputFd: 6, " +
    'bootstrapMs: 1000, journalRequestFd: 7, journalReplyFd: 8 })', context);
  const result = await entry.namespace.runNativeIssuedProviderJournalSetup(args, () => 'READY');
  assert.equal(mutations, 0);
  assert.ok(selected.every(b => b === 0));
  assert.equal(files.get(7), fault === 'occupied' ? '' : expected);
  assert.equal(new Set(closed).size, closed.length);
  assert.ok([7, 8, ...opened.map(([fd]) => fd)].every(fd => closed.includes(fd)));
  assert.equal(result.nativeAcceptance, 'NOT_ESTABLISHED');
  return { result, results, closed, opened, reads };
}

test('managed setup reads the registered state and marker without creating either file', async () => {
  const { result, results, opened, reads, closed } = await simulate();
  assert.equal(result.exitCode, 0);
  assert.deepEqual(results.map(row => row.status), ['INITIALIZED']);
  assert.deepEqual(opened, [[20, 3], [21, 3], [22, 6], [23, 6]]);
  assert.deepEqual(reads, [22, 22, 23]);
  assert.deepEqual(closed, [7, 8, 'listing', 23, 22, 21, 20]);
});

test('refuse an occupied destination before asking for a new journal', async () => {
  const { result, opened } = await simulate('occupied');
  assert.equal(result.status, 'HELD');
  assert.deepEqual(opened, [[20, 3]]);
});

test('reject a partial, ambiguous or non-journal response before opening the directory', async () => {
  for (const fault of ['timeout', 'wrong', 'alias', 'padded', 'duplicate']) {
    const { result, opened } = await simulate(fault);
    assert.equal(result.status, 'HELD', fault);
    assert.deepEqual(opened, [[20, 3]]);
  }
});

test('journal initialization requires all three original inodes, exact contents and closed handles', async () => {
  for (const fault of ['folder', 'state', 'marker', 'content', 'nonempty', 'extra', 'close']) {
    const { result, results } = await simulate(fault);
    assert.equal(result.exitCode, 4, fault);
    assert.ok(results.every(row => row.status === 'HELD'), fault);
  }
});
