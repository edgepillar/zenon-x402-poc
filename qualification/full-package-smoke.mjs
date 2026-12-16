// The default source plan never reads node_modules. Only the separate,
// inactive hosted proposal supplies the installed-mode environment.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { inspectX402RuntimeDependencyText } from '../scripts/x402-runtime-dependency-contract.mjs';

const LOCK = '44bf8922c9937b7d1175a666017f0a2fcbc48f1f8f8a3ccb39e2c31b5b205e91';
const PACKAGES = 'c0d46a22c2122e1a7dda5e5f5bc46d1316b9b464efae67029160f8d124ce6623';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const read = path => readFileSync(new URL('../' + path, import.meta.url));

function catalog(role, source) {
  const raw = source('src/' + role + '-module-catalog.json');
  const admission = source('src/' + role + '-native-package-admission.js').toString('utf8');
  const sha256 = hash(raw);
  assert.ok(admission.includes('const CATALOG_BYTES = ' + raw.length + ';'));
  assert.ok(admission.includes("const CATALOG_SHA256 = '" + sha256 + "';"));
  const { version, rows } = JSON.parse(raw);
  assert.equal(version, 1);
  assert.equal(new Set(rows.map(row => row.path)).size, rows.length);
  const packages = rows.filter(row => row.path.startsWith('node_modules/'));
  assert.equal(packages.length, 404);
  assert.equal(hash(JSON.stringify(packages) + '\n'), PACKAGES);
  assert.ok(rows.some(row => row.path === 'package.json'));
  for (const row of rows) {
    if (row.path.startsWith('node_modules/')) continue;
    assert.match(row.path, /^(?:package\.json|src\/(?:[\w-]+\/)*[\w-]+\.js)$/);
    const bytes = source(row.path);
    assert.equal(bytes.length, row.bytes);
    assert.equal(hash(bytes), row.sha256);
  }
  return { sha256, sources: rows.length - packages.length, packages };
}

export function fullPackagePlan(source = read) {
  const lock = source('package-lock.json');
  assert.equal(hash(lock), LOCK);
  const { coreVersion } = inspectX402RuntimeDependencyText(source('package.json').toString(), lock.toString());
  const sdkVersion = JSON.parse(lock).packages['node_modules/znn-typescript-sdk'].version;
  const buyer = catalog('api-credit', source);
  const provider = catalog('issued-provider', source);
  assert.deepEqual(buyer.packages, provider.packages);
  return {
    status: 'SOURCE_PLAN_ONLY', coreVersion, sdkVersion, lockSha256: LOCK, packageRowsSha256: PACKAGES,
    buyerCatalog: buyer.sha256, providerCatalog: provider.sha256,
    buyerSources: buyer.sources, providerSources: provider.sources,
    packageRows: buyer.packages.length, manifests: buyer.packages.filter(r => r.path.endsWith('/package.json')).length,
    installedFilesChecked: 0, applicationsExecuted: 0,
  };
}

// Both gates install process-lifetime module hooks. Never run them in the
// same process, and never load tests or an SDK through the smoke entry's hook.
export function requireReady(admit, state) {
  const opened = admit();
  if (opened === 'REFUSED') throw new Error('ADMISSION_REFUSED');
  if (opened !== 'READY' || state() !== 'READY') throw new Error('ADMISSION_UNKNOWN');
}

async function installed(mode) {
  if (mode === 'buyer') {
    const buyer = await import('../src/api-credit-native-package-admission.js');
    requireReady(buyer.admitNativeApiCreditPackages, buyer.readNativeApiCreditPackageAdmissionState);
  } else if (mode === 'provider') {
    const provider = await import('../src/issued-provider-native-package-admission.js');
    requireReady(provider.admitNativeIssuedProviderPackages, provider.readNativeIssuedProviderPackageAdmissionState);
  } else {
    assert.equal(mode, 'exports');
    const sdk = await import('znn-typescript-sdk');
    for (const entry of [sdk.Address?.parse, sdk.Hash?.digest, sdk.AccountBlockTemplate?.send,
      sdk.Zenon?.getInstance, sdk.KeyPair?.fromPrivateKey,
      (await import('@x402/core/client')).x402Client, (await import('@x402/core/server')).x402ResourceServer,
      (await import('@x402/core/http')).decodePaymentRequiredHeader,
      (await import('@x402/core/schemas')).PaymentRequiredV2Schema?.parse]) {
      assert.equal(typeof entry, 'function');
    }
  }
}

const suites = new Map([
  ['test/official-x402-client-interop.test.js', 4],
  ['test/official-x402-client-resource-server-interop.test.js', 3],
  ['test/official-x402-http-interop.test.js', 6],
  ['test/official-x402-resource-server-interop.test.js', 4],
]);

export function checkInteropReceipt(file, line) {
  const total = suites.get(file);
  assert.ok(total);
  const expected = { file, success: true, counts: { tests: total, failed: 0, passed: total,
    cancelled: 0, skipped: 0, todo: 0, topLevel: total, suites: 0 } };
  const receipt = JSON.parse(line);
  assert.equal(line, JSON.stringify(receipt) + '\n');
  assert.deepEqual(receipt, expected);
}

if (import.meta.main) {
  let stage = 'plan';
  try {
    const [mode, file] = process.argv.slice(2);
    assert.equal(process.argv.length, mode === 'receipt' ? 4 : 3);
    if (mode === '--plan') {
      process.stdout.write(JSON.stringify(fullPackagePlan()) + '\n');
    } else {
      assert.equal(process.env.X402_PACKAGE_SMOKE, 'hosted');
      assert.equal(process.platform, 'linux');
      assert.equal(process.versions.node, '24.19.0');
      assert.ok(['buyer', 'provider', 'exports', 'receipt'].includes(mode));
      stage = mode;
      if (mode === 'receipt') {
        let line = '';
        for await (const chunk of process.stdin) {
          assert.ok(line.length + chunk.length <= 1024);
          line += chunk.toString('utf8');
        }
        checkInteropReceipt(file, line);
      } else {
        fullPackagePlan();
        await installed(mode);
      }
      process.stdout.write('FULL_PACKAGE_CHECK_PASS ' + mode + '\n');
    }
  } catch (error) {
    const status = error?.message === 'ADMISSION_REFUSED' ? 'REFUSED' : 'UNKNOWN';
    process.stderr.write('FULL_PACKAGE_CHECK_' + status + ' stage=' + stage + '\n');
    process.exitCode = 1;
  }
}
