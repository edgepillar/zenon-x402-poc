// Qualification entry. Native modules are imported only by the admitted CLI.
import process from 'node:process';
import { Buffer } from 'node:buffer';
import { pathToFileURL } from 'node:url';
import { canonicalJson } from '../src/canonical.js';
import { captureIssuedProviderCliInvocation } from '../src/issued-provider-cli-invocation.js';
import { captureApiCreditFundingAckLossProviderSelection } from './api-credit-linux-provider-contract.mjs';
import { createApiCreditFundingAckLossDownstream } from './api-credit-linux-funding-loss-downstream.mjs';

const F = Object.freeze;
function fail() { throw new TypeError('API_CREDIT_LINUX_FUNDING_LOSS_PROVIDER'); }

export function createApiCreditFundingLossProviderPorts() {
  if (arguments.length !== 0) fail();
  let profileEntered = false, selection = null, mountEntered = false, delivery = null;
  const selectProfile = F(function selectProfile(text) {
    if (arguments.length !== 1 || profileEntered) fail();
    profileEntered = true;
    if (typeof text !== 'string' || Buffer.byteLength(text) > 262144) fail();
    const payload = JSON.parse(text);
    if (canonicalJson(payload) !== text) fail();
    selection = captureApiCreditFundingAckLossProviderSelection(payload);
    return payload.providerProfile;
  });
  const mount = F(function mount(readIntake, downstream) {
    if (arguments.length !== 2 || selection === null || mountEntered) fail();
    mountEntered = true;
    delivery = createApiCreditFundingAckLossDownstream(selection, readIntake, downstream);
    return delivery.downstream;
  });
  const receipt = F(function receipt() {
    if (arguments.length !== 0 || delivery === null) fail();
    return delivery.receipt();
  });
  return F({ selectProfile, mount, receipt });
}

async function run(argv) {
  if (process.platform !== 'linux') fail();
  const args = captureIssuedProviderCliInvocation(argv, process.versions.node, process.release.name,
    process.platform, process.arch, { execArgv: process.execArgv, nodeOptions: process.env.NODE_OPTIONS,
      nodePath: process.env.NODE_PATH, preserveSymlinks: process.env.NODE_PRESERVE_SYMLINKS });
  if (args.mode !== 'RUN') fail();
  const ports = createApiCreditFundingLossProviderPorts();
  const admission = await import('../src/issued-provider-native-package-admission.js');
  if (admission.admitNativeIssuedProviderPackages() !== 'READY') fail();
  const { runNativeIssuedProviderQualificationOperator } = await import('../src/issued-provider-native-operator.js');
  const result = await runNativeIssuedProviderQualificationOperator(args,
    admission.readNativeIssuedProviderPackageAdmissionState, ports.selectProfile, ports.mount);
  if (result.exitCode !== 0) fail();
  process.stdout.write(canonicalJson(ports.receipt()) + '\n');
  process.stderr.write('ISSUED_PROVIDER_CLOSED\n');
}

if (process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { await run(process.argv.slice(2)); }
  catch {
    process.stderr.write('ISSUED_PROVIDER_HELD\n');
    process.exitCode = 4;
  }
}
