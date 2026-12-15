// Inactive Linux qualification entry. No live wallet, signer or SDK.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { lstatSync, mkdirSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { spendingOptions } from './sqlite-reopen.fixture.mjs';
import { exerciseSpendingOwner, readSpendingBarrier, runSpendingRace, spendingCases } from './spending-reservation-race.fixture.mjs';

const scratch = process.env.SPV_TASK_SCRATCH;
const roles = ['stale', 'winner', 'restart'];

function privateDirectory(path) {
  assert.ok(isAbsolute(path) && realpathSync(path) === path);
  const info = lstatSync(path, { bigint: true });
  assert.ok(info.isDirectory() && info.uid === BigInt(process.getuid()) && (info.mode & 0o7777n) === 0o700n);
  return info;
}

function selection(status) {
  assert.ok(spendingCases.includes(status));
  const allowedRoot = join(scratch, 'spending-' + status);
  return { allowedRoot, databasePath: join(allowedRoot, 'state.sqlite') };
}

function identity(status, empty = false) {
  const { allowedRoot, databasePath } = selection(status);
  const root = privateDirectory(allowedRoot);
  assert.equal(root.dev, privateDirectory(scratch).dev);
  assert.deepEqual(readdirSync(allowedRoot), empty ? [] : ['state.sqlite']);
  const directory = [root.dev, root.ino].join(':');
  if (empty) return directory;
  const file = lstatSync(databasePath, { bigint: true });
  assert.ok(file.isFile() && file.dev === root.dev && file.uid === root.uid && file.nlink === 1n
    && (file.mode & 0o7777n) === 0o600n && file.size > 0n && file.size <= 65536n);
  return directory + ':' + file.ino;
}

async function worker(role, status, selected) {
  assert.ok(roles.includes(role));
  const creating = role === 'stale';
  const { openOriginalFundingSpendingGrantRecoveryFileOwner } = await import('../src/original-funding-spending-file-owner.js');
  const { createOptions, existing } = spendingOptions(selection(status), privateDirectory(scratch).dev);
  assert.equal(identity(status, creating), selected);
  const owner = openOriginalFundingSpendingGrantRecoveryFileOwner(creating ? createOptions : existing);
  let id = selected;
  await exerciseSpendingOwner(role, status, owner, existing.storageProfile.policy, async () => {
    id = identity(status);
    assert.ok(id.startsWith(selected + ':'));
    process.stdout.write('EMPTY\n');
    await readSpendingBarrier(process.stdin, 'COMMITTED');
    assert.equal(identity(status), id);
  });
  assert.equal(identity(status), id);
  process.stdout.write(role + ' ' + status + '\n');
}

// The stale process waits without an open transaction. Only after a
// confirmed winner exit may it try its original revision-zero reservation.
async function scenario(status) {
  mkdirSync(selection(status).allowedRoot, { mode: 0o700 });
  let selected = identity(status, true);
  await runSpendingRace(status, async (role, state, commitPeer) => {
    assert.equal(identity(state, role === 'stale'), selected);
    const args = ['--no-addons', fileURLToPath(import.meta.url), role, state, selected];
    const child = spawn(process.execPath, args, { stdio: [commitPeer ? 'pipe' : 'ignore', 'pipe', 'inherit'],
      env: { SPV_TASK_SCRATCH: scratch, TMPDIR: scratch, LANG: 'C' } });
    let failed = false;
    const closed = new Promise(resolve => {
      child.on('error', () => { failed = true; });
      child.stdin?.on('error', () => { failed = true; });
      child.once('close', (code, signal) => resolve(code === 0 && signal === null));
    });
    try {
      await readSpendingBarrier(child.stdout, role + ' ' + state, commitPeer && (async () => {
        const opened = identity(state);
        assert.ok(opened.startsWith(selected + ':'));
        selected = opened;
        await commitPeer();
        assert.ok(!failed && child.exitCode === null && child.signalCode === null);
        child.stdin.end('COMMITTED\n');
      }));
    } finally {
      // EOF without the complete command refuses the stale write.
      if (child.stdin && !child.stdin.writableEnded) child.stdin.end();
      assert.ok(await closed && !failed);
    }
    assert.equal(identity(state), selected);
    return role;
  });
}

try {
  assert.equal(process.platform, 'linux');
  assert.equal(process.versions.node, '24.19.0');
  privateDirectory(scratch);
  const args = process.argv.slice(2);
  if (args.length === 0) {
    assert.deepEqual(readdirSync(scratch), []);
    for (const status of spendingCases) await scenario(status);
    process.stdout.write('SPENDING_RESERVATION_RESTART_PASS\n');
  } else {
    assert.equal(args.length, 3);
    await worker(...args);
  }
} catch {
  process.stderr.write('SPENDING_RESERVATION_RESTART_UNKNOWN\n');
  process.exitCode = 1;
}
