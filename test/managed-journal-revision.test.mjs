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

async function fixture(fault = '') {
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
  const journal = SettlementJournal.forManagedRevisions({
    directory, allowedRoot: root, maxRecords: 1, maxFileBytes: 4096, clock: () => stamp,
  }, { device: 9n, directory: 21n, state: 22n, marker: 23n }, reserve, exchange);
  const local = value => vm.runInContext('(' + JSON.stringify(value) + ')', context);
  const input = local(record());
  function closed() {
    assert.deepEqual(forbidden, []);
    assert.equal(handles.size, 0);
  }
  return { files, calls, journal, local, input, closed };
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
