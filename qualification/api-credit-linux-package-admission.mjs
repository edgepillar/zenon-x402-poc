// One role per process. Register the real application hooks without importing
// an installed module, launching a CLI or accepting an application profile.
import assert from 'node:assert/strict';
import process from 'node:process';

export function requireReady(admit, state) {
  const opened = admit();
  if (opened === 'REFUSED') throw new Error('ADMISSION_REFUSED');
  if (opened !== 'READY' || state() !== 'READY') throw new Error('ADMISSION_UNKNOWN');
}

export async function checkPackageAdmission(role, load) {
  if (role === 'buyer') {
    const buyer = await load('../src/api-credit-native-package-admission.js');
    requireReady(buyer.admitNativeApiCreditPackages, buyer.readNativeApiCreditPackageAdmissionState);
  } else {
    assert.equal(role, 'provider');
    const provider = await load('../src/issued-provider-native-package-admission.js');
    requireReady(provider.admitNativeIssuedProviderPackages, provider.readNativeIssuedProviderPackageAdmissionState);
  }
  return { role, status: 'READY' };
}

export async function admissionLine(input, load, nodeVersion) {
  assert.equal(nodeVersion, '24.19.0');
  let line = '';
  for await (const chunk of input) {
    assert.ok(Buffer.isBuffer(chunk) && line.length + chunk.length <= 9);
    line += chunk.toString('latin1');
  }
  assert.ok(line === 'buyer\n' || line === 'provider\n');
  const result = await checkPackageAdmission(line.slice(0, -1), load);
  return JSON.stringify({ nodeVersion, ...result }) + '\n';
}

if (import.meta.main) {
  try {
    assert.equal(process.platform, 'linux');
    assert.deepEqual(process.execArgv, ['--no-addons', '--no-experimental-sqlite']);
    assert.equal(process.argv.length, 2);
    assert.ok(process.env.SPV_TASK_SCRATCH && !process.stdin.isTTY);
    process.stdout.write(await admissionLine(process.stdin, name => import(name), process.versions.node));
  } catch (error) {
    const refused = error?.message === 'ADMISSION_REFUSED';
    process.stderr.write(refused ? 'PACKAGE_ADMISSION_REFUSED\n' : 'PACKAGE_ADMISSION_UNKNOWN\n');
    process.exitCode = 1;
  }
}
