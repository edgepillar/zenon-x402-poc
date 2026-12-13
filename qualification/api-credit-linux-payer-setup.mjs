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

async function main() {
  const start = process.hrtime.bigint();
  requireSetup(process.platform === 'linux' && ['x64', 'arm64'].includes(process.arch)
    && process.versions.node === '24.19.0' && process.argv.length === 2 && process.execArgv.length === 0);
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
  const { lstatSync } = await import('node:fs');
  const { createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6: create } =
    await import('../src/service-credit-zenon-funding-post-v1-payer-recovery-sqlite-store.js');
  const receipt = initializeEmptyPayer(selected, create, lstatSync, requireTime);
  process.stdout.write(canonicalJson(receipt) + '\n');
}

if (import.meta.main) {
  try { await main(); }
  catch {
    process.stderr.write('PAYER_SETUP_UNKNOWN\n');
    process.exitCode = 4;
  }
}
