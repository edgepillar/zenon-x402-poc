// Exercise the actual journal serializer, queue and state transitions against
// memory descriptors. All account-block fields are inert format placeholders.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as vm from 'node:vm';

const url = new URL('../src/settlement-journal.js', import.meta.url);
const source = readFileSync(url, 'utf8');
const root = '/memory', directory = root + '/journal';
const live = 'settlement-journal.json', marker = '.settlement-journal.initialized';
const pending = n => '.settlement-journal.' + n + '.pending';
const digest = text => createHash('sha256').update(text).digest('hex');
const stamp = '2026-01-01T00:00:00.000Z';
const held = { code: 'journal_managed_held', message: 'journal_managed_held' };

function record() {
  const chainProfile = { chainIdentifier: '7', genesisMomentumHash: '4'.repeat(64), version: 1 };
  const resourceIdentity = { description: 'fixture', mimeType: 'application/json', url: 'urn:test:paid' };
  const binding = {
    chainProfile, domain: 'zenon-x402-authorization-v1', intentDigest: '2'.repeat(64),
    resourceDigest: digest(JSON.stringify(resourceIdentity)), transactionHash: '1'.repeat(64),
  };
  const { domain, ...identity } = binding;
  return {
    ...identity, authorizationKey: digest(JSON.stringify(binding)), resourceIdentity, payer: 'synthetic-payer',
    signedAccountBlock: {
      version: 1, chainIdentifier: 7, blockType: 2, hash: identity.transactionHash,
      previousHash: '5'.repeat(64), height: 2, momentumAcknowledged: { hash: '6'.repeat(64), height: 10 },
      address: 'synthetic-payer', toAddress: 'synthetic-recipient', amount: '100',
      tokenStandard: 'synthetic-asset', fromBlockHash: '0'.repeat(64),
      data: Buffer.from(identity.intentDigest, 'hex').toString('base64'),
      fusedPlasma: 0, difficulty: 0, nonce: '0'.repeat(16),
      publicKey: Buffer.alloc(32).toString('base64'), signature: Buffer.alloc(64).toString('base64'),
    },
  };
}

async function fixture(fault = '', wired = false) {
  const files = new Map(), calls = [], forbidden = [], handles = new Set();
  const constants = { O_DIRECTORY: 1, O_NOFOLLOW: 2, O_NONBLOCK: 4, O_RDONLY: 0, O_WRONLY: 8 };
  const parent = { ino: 20n, folder: true }, folder = { ino: 21n, folder: true };
  const make = (ino, text = '') => ({ ino, text, ctimeNs: 100n });
  const info = file => ({
    dev: 9n, uid: 501n, mode: file.folder ? 0o700n : 0o600n, nlink: 1n,
    size: BigInt(Buffer.byteLength(file.text ?? '')), ...file,
    isDirectory: () => !!file.folder, isSymbolicLink: () => false, isFile: () => !file.folder,
  });
  const refuse = () => { forbidden.push(true); throw new Error('unmanaged operation'); };
  function find(name) {
    if (name === root) return parent;
    if (name === directory) return folder;
    assert.equal(path.dirname(name), '/proc/self/fd/20');
    const file = files.get(path.basename(name));
    if (!file) throw Object.assign(new Error(), { code: 'ENOENT' });
    return file;
  }
  const fs = {
    rename: refuse, unlink: refuse, mkdir: refuse,
    realpath: async name => name,
    lstat: async name => info(find(name)),
    async open(name, flags) {
      const file = find(name);
      const writing = flags === 14;
      if (writing) {
        assert.equal(path.basename(name), pending(calls.filter(c => c === 'reserve').length));
        if (fault === 'descriptor') file.ino++;
      } else assert.equal(flags, file.folder ? 7 : 6);
      const handle = {
        fd: 20, stat: async () => info(file),
        async read(buffer, offset, count, position) {
          assert.ok(!writing && !file.folder);
          const data = Buffer.from(file.text);
          return { bytesRead: data.copy(buffer, offset, position, position + Math.min(113, count)) };
        },
        async writeFile(text) {
          assert.ok(writing && file.text === '');
          calls.push('write');
          file.text = fault === 'partial' ? text.slice(0, -1) : text;
          file.ctimeNs++;
        },
        async sync() {
          calls.push(file.folder ? 'directory' : 'sync');
          if (fault === (file.folder ? 'directory' : 'sync')) throw new Error('private detail');
          if (fault === 'live-drift' && writing) files.get(live).ctimeNs++;
        },
        async close() {
          assert.ok(handles.delete(handle));
          if (writing && fault === 'close') throw new Error('private detail');
        },
      };
      handles.add(handle);
      return handle;
    },
  };
  const context = vm.createContext({ Buffer, process: { platform: 'linux', getuid: () => 501 } });
  const imports = {
    'node:fs': { constants }, 'node:fs/promises': fs,
    'node:path': path, 'node:url': { fileURLToPath }, 'node:crypto': { createHash, randomBytes: refuse },
    './journal-momentum-confirmation-advance.js': { captureJournalMomentumConfirmationAdvance: refuse },
    './x402-wire.js': { MAX_ZENON_AMOUNT: 1000n, snapshotActiveUpfrontRequirement: refuse,
      validateResource(value) { assert.equal(value.url, 'urn:test:paid'); } },
  };
  const module = new vm.SourceTextModule(source, {
    context, initializeImportMeta(meta) { meta.url = url.href; },
  });
  await module.link(name => {
    const exports = imports[name];
    return new vm.SyntheticModule(Object.keys(exports), function () {
      for (const [key, value] of Object.entries(exports)) this.setExport(key, value);
    }, { context });
  });
  await module.evaluate();
  const { createSettlementJournalInitialization, SettlementJournal } = module.namespace;
  const initial = createSettlementJournalInitialization(1, 4096);
  files.set(live, make(22n, initial.serialized));
  files.set(marker, make(23n));
  function reserve(request) {
    calls.push('reserve');
    assert.ok(Object.isFrozen(request));
    assert.deepEqual(Object.keys(request).sort(), ['bytes', 'digest', 'previous', 'previousDigest', 'revision']);
    assert.equal(request.previous, files.get(live).ino);
    assert.equal(request.previousDigest, digest(files.get(live).text));
    const file = make(BigInt(30 + request.revision));
    files.set(pending(request.revision), file);
    if (fault === 'dirty') file.text = 'preserve';
    if (fault === 'links') file.nlink = 2n;
    if (fault === 'mode') file.mode = 0o644n;
    if (fault === 'device') file.dev = 8n;
    if (fault === 'owner') file.uid = 502n;
    if (fault === 'alias') file.ino = 22n;
    if (fault === 'stale') return file.ino + ':101';
    if (fault === 'malformed') return '031:100';
    return file.ino + ':100';
  }
  function exchange(request) {
    calls.push('exchange');
    assert.ok(Object.isFrozen(request));
    const key = pending(request.revision), staged = files.get(key), old = files.get(live);
    assert.equal(request.previousTime, old.ctimeNs);
    assert.equal(request.candidateTime, staged.ctimeNs);
    assert.equal(request.candidate, staged.ino);
    assert.equal(request.bytes, Buffer.byteLength(staged.text));
    assert.equal(request.digest, digest(staged.text));
    if (fault === 'unchanged') return request.digest;
    files.set(live, staged);
    files.set(key, old);
    staged.ctimeNs++;
    old.ctimeNs++;
    if (fault === 'lost') throw new Error('private detail');
    if (fault === 'bad-ack') return request.previousDigest;
    if (fault === 'old') old.text = old.text.replace('0', '1');
    if (fault === 'new') staged.text = staged.text.replace('1', '2');
    if (fault === 'marker') files.get(marker).ino++;
    if (fault === 'folder') folder.ino++;
    if (fault === 'parent') parent.ino++;
    if (fault === 'marker-time') files.get(marker).ctimeNs++;
    return request.digest;
  }
  const link = wired ? await connect(context, reserve, exchange) : null;
  const owner = link?.owner ?? { identity: { device: 9n, directory: 21n, state: 22n, marker: 23n }, reserve, exchange };
  const journal = SettlementJournal.forManagedRevisions({
    directory, allowedRoot: root, maxRecords: 1, maxFileBytes: 4096, clock: () => stamp,
  }, owner.identity, owner.reserve, owner.exchange);
  const local = value => vm.runInContext('(' + JSON.stringify(value) + ')', context);
  const input = local(record());
  function closed() {
    assert.deepEqual(forbidden, []);
    assert.equal(handles.size, 0);
  }
  return { link, files, calls, journal, local, input, closed };
}

test('fresh managed revisions preserve every previous image and serialize duplicate validation', async () => {
  const { journal, input, local, files, calls, closed } = await fixture();
  assert.ok(journal.existingOnly && Object.isFrozen(journal));
  assert.equal((await journal.load()).revision, 0);
  const key = [input.authorizationKey, input.transactionHash];
  await Promise.all([journal.putValidated(input), journal.putValidated(input)]);
  await journal.updateEvidence(...key, 'SUBMISSION_ACKNOWLEDGED');
  await journal.updateEvidence(...key, 'MOMENTUM_INCLUDED', local({
    observedAt: stamp, confirmationDetail: {
      numConfirmations: 1, momentumHeight: 10, momentumHash: '3'.repeat(64), momentumTimestamp: 1,
    },
  }));
  const loaded = await journal.load();
  assert.equal(loaded.revision, 3);
  assert.equal(loaded.records[0].evidenceState, 'MOMENTUM_INCLUDED');
  assert.deepEqual([1, 2, 3].map(n => JSON.parse(files.get(pending(n)).text).revision), [0, 1, 2]);
  assert.deepEqual(calls, Array(3).fill(['reserve', 'write', 'sync', 'exchange', 'directory']).flat());
  closed();
});

test('a different initialization or stale current image cannot repoint the journal', async () => {
  for (const fault of ['state', 'marker', 'bytes', 'rollback']) {
    const { journal, input, files, calls, closed } = await fixture();
    if (fault === 'rollback') await journal.putValidated(input);
    const before = calls.slice();
    if (fault === 'state') files.get(live).ino++;
    if (fault === 'marker') files.get(marker).text = 'x';
    if (fault === 'bytes') files.get(live).text += ' ';
    if (fault === 'rollback') files.set(live, files.get(pending(1)));
    await assert.rejects(journal.load(), held);
    await assert.rejects(journal.putValidated(input), held);
    assert.deepEqual(calls, before);
    closed();
  }
});

test('preexisting names and mismatched reservations never receive writes', async () => {
  for (const fault of ['existing', 'dirty', 'links', 'mode', 'device', 'owner', 'alias', 'stale', 'malformed', 'descriptor']) {
    const { journal, input, files, calls, closed } = await fixture(fault);
    if (fault === 'existing') files.set(pending(1), { text: 'preserve' });
    await assert.rejects(journal.putValidated(input), held);
    assert.deepEqual(calls, fault === 'existing' ? [] : ['reserve']);
    if (fault === 'existing' || fault === 'dirty') assert.equal(files.get(pending(1)).text, 'preserve');
    closed();
  }
});

test('stage, sync, close or precondition failure keeps the old live name and the candidate', async () => {
  for (const fault of ['partial', 'sync', 'close', 'live-drift']) {
    const { journal, input, files, calls, closed } = await fixture(fault);
    await assert.rejects(journal.putValidated(input), held);
    assert.equal(files.get(live).ino, 22n);
    assert.equal(files.get(pending(1)).ino, 31n);
    assert.ok(calls.includes('write') && !calls.includes('exchange'));
    closed();
  }
});

test('a lost reply, false receipt or failed readback holds the queue without a second exchange', async () => {
  for (const fault of ['lost', 'bad-ack', 'unchanged', 'old', 'new', 'marker', 'folder', 'parent', 'marker-time', 'directory']) {
    const { journal, input, files, calls, closed } = await fixture(fault);
    await Promise.all([assert.rejects(journal.putValidated(input), held), assert.rejects(journal.putValidated(input), held)]);
    assert.equal(calls.filter(name => name === 'exchange').length, 1);
    assert.equal(files.get(live).ino, fault === 'unchanged' ? 22n : 31n);
    assert.equal(files.get(pending(1)).ino, fault === 'unchanged' ? 31n : 22n);
    await assert.rejects(journal.load(), held);
    closed();
  }
});

// Run the descriptor protocol and journal together. The simulated task
// owner sees each ASCII line, never the application record or its paths.
async function connect(context, reserve, exchange) {
  const traffic = Array(13).fill(''), closed = [];
  const profile = 'f'.repeat(64);
  let proposal;
  function answer(line) {
    if (line === 'revision ' + profile + '\n') return 'revision 21:22:23\n';
    assert.match(line, /^[a-z]+ [a-f0-9 ]+\n$/);
    const [role, n, a, b, c, d] = line.trim().split(' ');
    const revision = Number(n);
    if (role === 'reserve') {
      proposal = { revision, previous: BigInt(a), previousDigest: b, bytes: Number(c), digest: d };
      const receipt = reserve(Object.freeze(proposal));
      return 'reserve ' + n + ' ' + receipt + '\n';
    }
    assert.equal(role, 'exchange');
    assert.equal(proposal.revision, revision);
    assert.equal(d, undefined);
    const receipt = exchange(Object.freeze({ ...proposal, candidate: BigInt(a),
      candidateTime: BigInt(b), previousTime: BigInt(c) }));
    return 'exchange ' + n + ' ' + receipt + '\n';
  }
  let now = 0n;
  const ports = {
    'node:crypto': { createHash }, 'node:buffer': { Buffer },
    'node:process': { default: { platform: 'linux', getuid: () => 501, hrtime: { bigint: () => ++now } } },
    'node:fs': {
      fstatSync(fd) {
        return { dev: 9n, ino: BigInt(fd), uid: 501n, mode: 0o600n, nlink: 1n,
          size: BigInt(traffic[fd].length), isFile: () => true };
      },
      closeSync(fd) { closed.push(fd); },
      readSync(fd, bytes) { return bytes.write(traffic[fd], 'ascii'); },
      writeSync(fd, bytes) {
        const line = bytes.toString('ascii');
        traffic[fd] += line;
        if (fd === 11) traffic[12] += answer(line);
        else traffic[fd + 1] += line.split(' ')[0] + ' 9:' + traffic[fd].length + ':123\n';
        return bytes.length;
      },
    },
  };
  const file = new URL('../src/sqlite-store-owner-channel.js', import.meta.url);
  const entry = new vm.SourceTextModule(readFileSync(file, 'utf8'), { context });
  await entry.link(name => new vm.SyntheticModule(Object.keys(ports[name]), function () {
    for (const [key, value] of Object.entries(ports[name])) this.setExport(key, value);
  }, { context }));
  await entry.evaluate();
  const channel = entry.namespace.captureProviderStoreChannel({
    mode: 'RUN', bootstrapMs: 10, profileFd: 3, tlsFd: 4, inputFd: 5, outputFd: 6,
    storeRequestFd: 7, storeReplyFd: 8, observerRequestFd: 9, observerReplyFd: 10,
    revisionRequestFd: 11, revisionReplyFd: 12,
  });
  const config = { applicationMode: 'FRESH', journal: { maxFileBytes: 4096 },
    control: { operationBudgetMs: 25 }, serviceStore: { databasePath: '/a' },
    intakeStore: { databasePath: '/b' }, funding: { intake: { observerRoot: root } } };
  const owner = channel.bindRevisions(config, profile, () => {});
  const allocate = channel.bind(config, profile, () => {});
  allocate('service', '/a');
  allocate('intake', '/b');
  channel.bindObserver(config, profile, () => {})(root + '/funding-observer-' + profile + '.sqlite');
  return { owner, channel, closed, traffic };
}

test('the provider channel completes only after the writer reads back the included original', async () => {
  for (const fault of ['', 'reply', 'incomplete', 'lost']) {
    const { link, journal, input, local, closed } = await fixture(fault, true);
    const { channel, traffic } = link;
    await journal.load();
    if (fault === 'lost') await assert.rejects(journal.putValidated(input), held);
    else {
      await journal.putValidated(input);
      const key = [input.authorizationKey, input.transactionHash];
      await journal.updateEvidence(...key, 'SUBMISSION_ACKNOWLEDGED');
      if (fault !== 'incomplete') {
        await journal.updateEvidence(...key, 'MOMENTUM_INCLUDED', local({
          observedAt: stamp, confirmationDetail: {
            numConfirmations: 2, momentumHeight: 10, momentumHash: '3'.repeat(64), momentumTimestamp: 1,
          },
        }));
      }
      const final = await journal.load();
      if (fault === 'incomplete') assert.throws(() => channel.verifyRevisions(final));
      else channel.verifyRevisions(final);
    }
    assert.equal(channel.completed(), false);
    if (fault === 'reply') {
      traffic[12] += 'x';
      assert.throws(channel.close);
    }
    channel.close();
    assert.equal(channel.completed(), !fault);
    assert.deepEqual(link.closed, [7, 8, 9, 10, 11, 12]);
    assert.ok(traffic[11].length <= 803 && traffic[12].length <= 456);
    assert.ok(!traffic[11].includes('synthetic-payer') && !traffic[11].includes(directory));
    closed();
  }
});
