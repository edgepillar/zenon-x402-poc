// Pending native qualification. Uses one new synthetic database in managed scratch.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { checkReadOnlyPayerInspection, recordedPayerOptions } from './api-credit-recorded-payer-readonly.fixture.mjs';

async function run() {
  assert.equal(process.platform, 'linux');
  assert.equal(process.versions.node, '24.19.0');
  assert.equal(process.argv.length, 2);
  const root = process.env.SPV_TASK_SCRATCH;
  assert.ok(typeof root === 'string' && isAbsolute(root) && realpathSync(root) === root);
  const directory = lstatSync(root);
  assert.ok(directory.isDirectory() && directory.uid === process.getuid() && (directory.mode & 0o777) === 0o700);
  const databasePath = join(root, 'recorded-payer-readonly.sqlite');
  assert.throws(() => lstatSync(databasePath), { code: 'ENOENT' });
  function snapshot() {
    const stat = lstatSync(databasePath);
    assert.ok(stat.isFile() && stat.nlink === 1 && stat.uid === process.getuid() && stat.size > 0 && stat.size <= 1024 * 1024);
    return createHash('sha256').update(readFileSync(databasePath)).digest('hex');
  }
  const store = await import('../src/service-credit-zenon-funding-post-v1-payer-recovery-sqlite-store.js');
  const clients = await import('../src/service-credit-custodied-sqlite-http-client.js');
  await checkReadOnlyPayerInspection(recordedPayerOptions(root, databasePath),
    { store, clients, snapshot });
}

if (import.meta.main) {
  try {
    await run();
    process.stdout.write('RECORDED_PAYER_READ_ONLY_PASS\n');
  } catch {
    process.stderr.write('RECORDED_PAYER_READ_ONLY_UNKNOWN\n');
    process.exitCode = 1;
  }
}
