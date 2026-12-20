// Initialize only the synthetic Linux candidate. Ordinary recovery must
// never create a missing payer. The parent supplies no credential here.
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { dirname, isAbsolute, resolve, sep } from 'node:path';
import process from 'node:process';
import { decodeNonDpApiCreditOperatorBootstrap } from '../src/api-credit-operator-bootstrap.js';
import { canonicalJson } from '../src/canonical.js';

const CAP = 1024 * 1024;
function requireSetup(ok) {
  if (!ok) throw new TypeError('PAYER_SETUP_UNKNOWN');
}

export function capturePayerSetup(bytes, scratch) {
  requireSetup(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= CAP);
  const text = bytes.toString('utf8');
  const { maximumOpenMs, selection: { runProfile } } = JSON.parse(text);
  requireSetup(Number.isSafeInteger(maximumOpenMs) && maximumOpenMs >= 1 && maximumOpenMs <= 120000
    && typeof runProfile === 'string' && Buffer.byteLength(runProfile) <= 262144
    && Buffer.from(JSON.stringify({ version: 1, maximumOpenMs, selection: { runProfile } })).equals(bytes));
  const bootstrap = decodeNonDpApiCreditOperatorBootstrap(runProfile);
  try {
    requireSetup(bootstrap.operatorBootstrapVersion === 3);
    const options = JSON.parse(runProfile).configuration.storeOptions;
    const { allowedRoot, databasePath } = options;
    requireSetup(isAbsolute(scratch) && scratch !== sep && resolve(scratch) === scratch
      && allowedRoot.startsWith(scratch + sep) && resolve(allowedRoot) === allowedRoot
      && dirname(databasePath) === allowedRoot && resolve(databasePath) === databasePath);
    return { maximumOpenMs, options, runProfileSha256: createHash('sha256').update(runProfile).digest('hex') };
  } finally {
    bootstrap.release();
  }
}

export function initializeEmptyPayer(selected, create, stat, requireTime) {
  const { options, runProfileSha256 } = selected;
  requireTime();
  const store = create(options);
  let file;
  try {
    requireTime();
    requireSetup(store.load() === null);
    file = stat(options.databasePath, { bigint: true });
    requireSetup(file.isFile() && file.nlink === 1n && (file.mode & 0o7777n) === 0o600n);
  } finally {
    requireSetup(store.close() === undefined);
  }
  const state = store.inspectFundingOriginalLifecycle();
  requireSetup(state.payerFundingInspectionLifecycleVersion === 1 && state.closed === true
    && state.databaseOpen === false && state.active === false && state.quarantined === false
    && state.authority === 'NONE');
  requireTime();
  return { payerSetupVersion: 1, status: 'EMPTY_V6_CREATED', runProfileSha256,
    databaseDevice: String(file.dev), databaseInode: String(file.ino), storeCloseReturned: true,
    authority: 'NONE', nativeAcceptance: 'NOT_ESTABLISHED' };
}

// The supervisor selects the destination independently. Only the profile
// digest and the file identity cross these inherited descriptors.
export function payerFileAllocator(selected, descriptors, io, requireTime, pause) {
  requireSetup(descriptors.length === 2 && descriptors[0] !== descriptors[1]
    && descriptors.every(s => /^[1-9][0-9]{0,8}$/u.test(s) && Number(s) >= 3));
  const [request, reply] = descriptors.map(Number);
  let used = false;
  return path => {
    requireSetup(!used && path === selected.options.databasePath);
    used = true;
    requireTime();
    const [out, input] = [request, reply].map(fd => io.fstatSync(fd, { bigint: true }));
    requireSetup(out.dev === input.dev && out.ino !== input.ino
      && [out, input].every(s => s.isFile() && s.size === 0n && s.nlink === 1n
        && (s.mode & 0o7777n) === 0o600n && s.uid === BigInt(process.getuid())));
    const message = Buffer.from(selected.runProfileSha256 + '\n', 'ascii');
    requireSetup(io.writeSync(request, message) === message.length);
    const bytes = Buffer.alloc(65);
    for (;;) {
      requireTime();
      const n = io.readSync(reply, bytes, 0, bytes.length, 0);
      requireSetup(n < bytes.length);
      if (n && bytes[n - 1] === 10) {
        const id = bytes.toString('latin1', 0, n - 1);
        requireSetup(/^[0-9]{1,20}:[0-9]{1,20}:[0-9]{1,20}$/u.test(id));
        requireTime();
        return id;
      }
      pause();
    }
  };
}

async function main() {
  const start = process.hrtime.bigint();
  const managed = process.argv.length === 5 && process.argv[2] === '--owner-create';
  requireSetup(process.platform === 'linux' && ['x64', 'arm64'].includes(process.arch)
    && process.versions.node === '24.19.0' && (process.argv.length === 2 || managed) && process.execArgv.length === 0);
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    requireSetup(size <= CAP);
    chunks.push(chunk);
  }
  const selected = capturePayerSetup(Buffer.concat(chunks), process.env.SPV_TASK_SCRATCH);
  const deadline = start + BigInt(selected.maximumOpenMs) * 1000000n;
  const requireTime = () => requireSetup(process.hrtime.bigint() < deadline);
  requireTime();
  const { lstatSync, fstatSync, readSync, writeSync } = await import('node:fs');
  const { createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6: create,
    createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6WithAllocator: createOwned } =
    await import('../src/service-credit-zenon-funding-post-v1-payer-recovery-sqlite-store.js');
  let initialize = create;
  if (managed) {
    const timer = new Int32Array(new SharedArrayBuffer(4));
    const allocate = payerFileAllocator(selected, process.argv.slice(3), { fstatSync, readSync, writeSync }, requireTime,
      () => Atomics.wait(timer, 0, 0, 10));
    initialize = options => createOwned(options, allocate);
  }
  const receipt = initializeEmptyPayer(selected, initialize, lstatSync, requireTime);
  process.stdout.write(canonicalJson(receipt) + '\n');
}

if (import.meta.main) {
  try { await main(); }
  catch {
    process.stderr.write('PAYER_SETUP_UNKNOWN\n');
    process.exitCode = 4;
  }
}
