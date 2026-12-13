// The native entry remains unqualified. DATA tests use memory ports for the spending read.
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { TextDecoder } from 'node:util';
import { canonicalJson } from '../src/canonical.js';
import { apiCreditSignerAcceptanceLedgerOptions,
  readApiCreditSignerAcceptanceProviderLedger, readApiCreditSignerAcceptancePayerHistory,
  readApiCreditAcceptanceSignerSpending } from './api-credit-linux-signer-contract.mjs';
import { captureApiCreditProviderLedgerProbeEnvelope, readApiCreditProviderAcceptanceIntake } from './api-credit-linux-provider-contract.mjs';
import { captureApiCreditOperatorUtcDay } from '../src/api-credit-operator-clock.js';

export async function readLedgerSpendingHistory(selection, requireOpening) {
  requireOpening();
  const { openOriginalFundingSpendingInspectionFileOwner } = await import('../src/original-funding-spending-file-owner.js');
  requireOpening();
  return readApiCreditAcceptanceSignerSpending(selection, Object.freeze({
    openers: Object.freeze({
      signerContext: Object.freeze(() => { throw new TypeError('UNSELECTED_SCHEMA'); }),
      grantRecovery: Object.freeze(configuration =>
        openOriginalFundingSpendingInspectionFileOwner(configuration, 'GRANT_RECOVERY_V1')),
    }),
    requireOpening, readDay: Object.freeze(() => captureApiCreditOperatorUtcDay(Date.now())),
  }));
}

// The same stopped reader owns the two compound snapshots and all
// original-funding lookups. There is no writer or retry port.
export function providerLedgerPorts(store, expectedExecution, requireOpening) {
  return Object.freeze({
    expectedExecution,
    snapshot() {
      requireOpening();
      const { ledger, execution } = store.getDurableLedgerSnapshot();
      return { ledger: canonicalJson(ledger), execution: canonicalJson(execution) };
    },
    readOriginalFundingGrant(identity) {
      requireOpening();
      return store.readOriginalFundingGrant(identity);
    },
    close: () => store.close(),
  });
}

async function run() {
  const started = process.hrtime.bigint();
  if (process.versions.node !== '24.19.0' || process.platform !== 'linux' || !['x64', 'arm64'].includes(process.arch)) throw new TypeError('RUNTIME');
  const chunks = []; let total = 0;
  for await (const chunk of process.stdin) {
    total += chunk.length;
    if (total > 9437184) throw new TypeError('BOUND');
    chunks.push(chunk);
  }
  const envelope = captureApiCreditProviderLedgerProbeEnvelope(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, total))));
  const selection = envelope.selection, deadline = started + BigInt(envelope.maximumOpenMs) * 1000000n;
  const requireOpening = Object.freeze(() => { if (process.hrtime.bigint() > deadline) throw new TypeError('OPENING_EXPIRED'); });
  requireOpening();
  // Fixed actual store import, after complete EOF and pure fixture admission.
  // Use the read-only service ledger selected for recorded recovery.
  const { ServiceCreditSqliteStore } = await import('../src/service-credit-sqlite-store.js');
  const options = apiCreditSignerAcceptanceLedgerOptions(selection);
  requireOpening();
  const store = ServiceCreditSqliteStore.openExistingReadOnly({ ...options, deriveCost() { throw new TypeError('NO_PRICING'); } });
  const { fundingLookups, ...ledger } = readApiCreditSignerAcceptanceProviderLedger(selection,
    providerLedgerPorts(store, envelope.expectedExecution, requireOpening));
  requireOpening();
  const { readExistingZenonFundingIntakeOfficialSnapshot } = await import('../src/service-credit-zenon-funding-intake-sqlite-store.js');
  const providerIntake = readApiCreditProviderAcceptanceIntake(envelope.provider, Object.freeze(intakeOptions => {
    requireOpening();
    const snapshot = readExistingZenonFundingIntakeOfficialSnapshot(intakeOptions);
    requireOpening();
    return snapshot;
  }));
  requireOpening();
  const { readZenonFundingPayerOriginalServiceHistoryV6 } =
    await import('../src/service-credit-zenon-funding-post-v1-payer-recovery-sqlite-store.js');
  const payerHistory = readApiCreditSignerAcceptancePayerHistory(selection, Object.freeze(payerOptions => {
    requireOpening();
    const snapshot = readZenonFundingPayerOriginalServiceHistoryV6(payerOptions);
    requireOpening();
    return snapshot;
  }));
  // Close all three readers before inspecting the four-table spending history.
  const retained = await readLedgerSpendingHistory(selection, requireOpening);
  requireOpening();
  const observed = Object.freeze({ version: 7, status: 'LEDGER_INTAKE_PAYER_SPENDING_AND_SIGNER_OBSERVATIONS_MATCHED',
    selectionDigest: selection.summary.selectionDigest, providerSelectionDigest: envelope.provider.summary.selectionDigest,
    ledger: { ...ledger, atomicSnapshot: true }, fundingLookups, providerIntake, payerHistory, spending: retained.spending, signer: retained.signer,
    snapshotAtomicAcrossStores: false, authority: 'NONE', G1Acceptance: 'NOT_ESTABLISHED', G2Acceptance: 'NOT_ESTABLISHED' });
  process.stdout.write(canonicalJson(observed) + '\n');
}

if (import.meta.main) {
  try { await run(); }
  catch {
    process.stderr.write('API_CREDIT_LINUX_LEDGER_UNKNOWN\n'); process.exitCode = 4;
  }
}
