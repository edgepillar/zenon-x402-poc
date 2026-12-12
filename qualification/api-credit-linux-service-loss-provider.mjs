// Fixed Linux qualification entry. Product startup uses its ordinary CLI.
import { Buffer } from 'node:buffer';
import { fstatSync, readSync } from 'node:fs';
import process from 'node:process';
import { TextDecoder } from 'node:util';
import { canonicalJson } from '../src/canonical.js';
import { captureIssuedProviderCliInvocation } from '../src/issued-provider-cli-invocation.js';
import { apiCreditProviderAcceptanceSignerSelection, captureApiCreditProviderAcceptanceSelection } from './api-credit-linux-provider-contract.mjs';
import { createApiCreditServiceCommitLossDownstream } from './api-credit-linux-service-loss-downstream.mjs';

const F = Object.freeze;
const selectionCap = 9 * 1024 * 1024;
function fail() { throw new TypeError('API_CREDIT_LINUX_SERVICE_LOSS_PROVIDER'); }

export function createApiCreditServiceLossProviderPorts(text) {
  if (arguments.length !== 1 || typeof text !== 'string' || Buffer.byteLength(text) > selectionCap) fail();
  const input = JSON.parse(text);
  const provider = captureApiCreditProviderAcceptanceSelection(input);
  if (provider.summary.selectedBuyerReadProfile !== 'LOOPBACK_QUALIFICATION_V1'
      || canonicalJson(input) + '\n' !== text) fail();
  const selection = apiCreditProviderAcceptanceSignerSelection(provider);
  let profileEntered = false;
  let profileMatched = false;
  let mountEntered = false;
  let delivery;
  return F({
    selectProfile: F(function selectProfile(profile) {
      if (arguments.length !== 1 || profileEntered) fail();
      profileEntered = true;
      if (profile !== input.providerProfile) fail();
      profileMatched = true;
      return profile;
    }),
    mount: F(function mount(readCommittedSnapshot, downstream) {
      if (arguments.length !== 2 || !profileMatched || mountEntered) fail();
      mountEntered = true;
      delivery = createApiCreditServiceCommitLossDownstream(selection, readCommittedSnapshot, downstream);
      return delivery.downstream;
    }),
    receipt: F(function receipt() {
      if (arguments.length !== 0 || delivery === undefined) fail();
      return delivery.receipt();
    }),
  });
}

function readSelection() {
  if (!fstatSync(0).isFIFO()) fail();
  const parts = [];
  let total = 0;
  for (;;) {
    const part = Buffer.alloc(Math.min(65536, selectionCap + 1 - total));
    const count = readSync(0, part);
    if (count === 0) break;
    total += count;
    if (total > selectionCap) fail();
    parts.push(part.subarray(0, count));
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts, total));
}

async function run(argv) {
  if (process.platform !== 'linux' || process.versions.node !== '24.19.0') fail();
  const args = captureIssuedProviderCliInvocation(argv, process.versions.node, process.release.name,
    process.platform, process.arch, { execArgv: process.execArgv, nodeOptions: process.env.NODE_OPTIONS,
      nodePath: process.env.NODE_PATH, preserveSymlinks: process.env.NODE_PRESERVE_SYMLINKS });
  if (args.mode !== 'RUN') fail();
  const ports = createApiCreditServiceLossProviderPorts(readSelection());
  const admission = await import('../src/issued-provider-native-package-admission.js');
  if (admission.admitNativeIssuedProviderPackages() !== 'READY') fail();
  const { runNativeIssuedProviderServiceLossOperator } = await import('../src/issued-provider-native-operator.js');
  if (admission.readNativeIssuedProviderPackageAdmissionState() !== 'READY') fail();
  const result = await runNativeIssuedProviderServiceLossOperator(args, admission.readNativeIssuedProviderPackageAdmissionState,
    ports.selectProfile, ports.mount);
  if (result.exitCode !== 0 || result.status !== 'CLOSED') fail();
  const line = canonicalJson(ports.receipt()) + '\n';
  if (Buffer.byteLength(line) > 4096) fail();
  process.stdout.write(line);
  process.stderr.write('ISSUED_PROVIDER_CLOSED\n');
}

if (import.meta.main) {
  try { await run(process.argv.slice(2)); }
  catch {
    process.stderr.write('ISSUED_PROVIDER_HELD\n');
    process.exitCode = 4;
  }
}
