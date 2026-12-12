// Unexecuted native-only acceptance stage. No application listener or signer.
import { readSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { TextDecoder } from 'node:util';
import { canonicalJson } from '../src/canonical.js';
import { apiCreditSignerAcceptanceLedgerOptions, readApiCreditFundingAckLossSignerSpending,
  readApiCreditSignerAcceptanceProviderLedger, readApiCreditSignerAcceptancePayerHistory,
  readApiCreditAcceptanceSignerSpending, readApiCreditSignerServiceCommitLossLedger } from './api-credit-linux-signer-contract.mjs';
import { readApiCreditHandoffRefusalLedger, readApiCreditFundingAckLossLedger } from './api-credit-linux-ledger-contract.mjs';
import { captureApiCreditProviderLedgerProbeEnvelope, readApiCreditHandoffRefusalPayerFunding,
  readApiCreditProviderAcceptanceIntake, readApiCreditFundingAckLossPayerFunding,
  apiCreditProviderAcceptanceSignerSelection } from './api-credit-linux-provider-contract.mjs';
import { captureApiCreditOperatorUtcDay } from '../src/api-credit-operator-clock.js';

async function run() {
  const started = process.hrtime.bigint();
  if (process.versions.node !== '24.19.0' || process.platform !== 'linux' || !['x64', 'arm64'].includes(process.arch)) throw new TypeError('RUNTIME');
  const args = process.argv.slice(2);
  const handoffRefusal = args.length === 1 && args[0] === '--handoff-refusal';
  const acknowledgementLost = args.length === 1 && args[0] === '--funding-ack-loss';
  const serviceCommitLost = args.length === 1 && args[0] === '--service-commit-loss';
  const stoppedBeforeGrant = handoffRefusal || acknowledgementLost;
  if (!stoppedBeforeGrant && !serviceCommitLost && args.length !== 0) throw new TypeError('MODE');
  const chunks = []; let total = 0;
  for (;;) {
    const bytes = Buffer.alloc(Math.min(65536, 9437185 - total)), n = readSync(0, bytes);
    if (n === 0) break; total += n; if (total > 9437184) throw new TypeError('BOUND'); chunks.push(bytes.subarray(0, n));
  }
  const input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, total)));
  const envelope = captureApiCreditProviderLedgerProbeEnvelope(input, stoppedBeforeGrant);
  const selection = envelope.selection, deadline = started + BigInt(envelope.maximumOpenMs) * 1000000n;
  const requireOpening = Object.freeze(() => { if (process.hrtime.bigint() > deadline) throw new TypeError('OPENING_EXPIRED'); });
  requireOpening();
  // Fixed read-only store import, after complete EOF and pure fixture admission.
  const { ServiceCreditSqliteStore } = await import('../src/service-credit-sqlite-store.js');
  const options = stoppedBeforeGrant ? selection.options : apiCreditSignerAcceptanceLedgerOptions(selection);
  requireOpening();
  const store = ServiceCreditSqliteStore.openExistingReadOnly({ ...options, deriveCost() { throw new TypeError('NO_PRICING'); } });
  const ports = Object.freeze({
    snapshot: () => {
      requireOpening();
      const { ledger, execution } = store.getDurableLedgerSnapshot();
      return { ledger: canonicalJson(ledger), execution: canonicalJson(execution) };
    },
    close: () => store.close(),
  });
  const readLedger = acknowledgementLost ? readApiCreditFundingAckLossLedger
    : handoffRefusal ? readApiCreditHandoffRefusalLedger : serviceCommitLost ? readApiCreditSignerServiceCommitLossLedger
    : readApiCreditSignerAcceptanceProviderLedger;
  const ledger = readLedger(selection, ports);
  requireOpening();
  const { readExistingZenonFundingIntakeOfficialSnapshot } = await import('../src/service-credit-zenon-funding-intake-sqlite-store.js');
  const providerIntake = readApiCreditProviderAcceptanceIntake(envelope.provider, intakeOptions => {
    requireOpening();
    const snapshot = readExistingZenonFundingIntakeOfficialSnapshot(intakeOptions);
    requireOpening();
    return snapshot;
  }, stoppedBeforeGrant);
  if (serviceCommitLost) {
    requireOpening();
    const { ledger: providerLedger, recoveryReply } = ledger;
    process.stdout.write(canonicalJson({ version: 1, status: 'SERVICE_COMMIT_LOSS_PROVIDER_SNAPSHOT_MATCHED',
      ledger: { ...providerLedger, atomicSnapshot: true }, recoveryReply, providerIntake,
      snapshotAtomicAcrossStores: false, authority: 'NONE', G2Acceptance: 'NOT_ESTABLISHED' }) + '\n');
    return;
  }
  if (stoppedBeforeGrant) {
    const { readZenonFundingPayerFundingSnapshotV6 } =
      await import('../src/service-credit-zenon-funding-post-v1-payer-recovery-sqlite-store.js');
    const readPayer = acknowledgementLost ? readApiCreditFundingAckLossPayerFunding : readApiCreditHandoffRefusalPayerFunding;
    const payerFunding = readPayer(envelope.provider,
      Object.freeze(options => readZenonFundingPayerFundingSnapshotV6(options)), requireOpening);
    const observations = acknowledgementLost
      ? await readSpending(apiCreditProviderAcceptanceSignerSelection(envelope.provider), requireOpening, true)
      : {};
    requireOpening();
    process.stdout.write(canonicalJson({ version: acknowledgementLost ? 4 : 2, ledger, providerIntake,
      payerFunding, ...observations, snapshotAtomicAcrossStores: false }) + '\n');
    return;
  }
  const { readZenonFundingPayerOriginalServiceHistoryV6 } =
    await import('../src/service-credit-zenon-funding-post-v1-payer-recovery-sqlite-store.js');
  const payerHistory = readApiCreditSignerAcceptancePayerHistory(selection, Object.freeze(payerOptions => {
    requireOpening();
    const snapshot = readZenonFundingPayerOriginalServiceHistoryV6(payerOptions);
    requireOpening();
    return snapshot;
  }));
  const retained = await readSpending(selection, requireOpening);
  requireOpening();
  const observed = Object.freeze({ version: 7, status: 'LEDGER_PAYER_SPENDING_AND_SIGNER_OBSERVATIONS_MATCHED',
    selectionDigest: selection.summary.selectionDigest, ledger: { ...ledger, atomicSnapshot: true },
    providerIntake, payerHistory, spending: retained.spending, signer: retained.signer, snapshotAtomicAcrossStores: false,
    authority: 'NONE', G1Acceptance: 'NOT_ESTABLISHED', G2Acceptance: 'NOT_ESTABLISHED' });
  process.stdout.write(canonicalJson(observed) + '\n');
}

// Provider and payer observations have closed before acquiring the actual
// four-table grant-recovery history owned by the product.
async function readSpending(selection, requireOpening, acknowledgementLost = false) {
  requireOpening();
  const { openOriginalFundingSpendingInspectionFileOwner } = await import('../src/original-funding-spending-file-owner.js');
  requireOpening();
  const inspect = acknowledgementLost ? readApiCreditFundingAckLossSignerSpending : readApiCreditAcceptanceSignerSpending;
  return inspect(selection, Object.freeze({
    openers: Object.freeze({ signerContext: Object.freeze(() => { throw new TypeError('UNSELECTED_SCHEMA'); }),
      grantRecovery: Object.freeze(configuration => openOriginalFundingSpendingInspectionFileOwner(configuration, 'GRANT_RECOVERY_V1')) }),
    requireOpening, readDay: Object.freeze(() => captureApiCreditOperatorUtcDay(Date.now())),
  }));
}

try {
  await run();
} catch {
  process.stderr.write('API_CREDIT_LINUX_LEDGER_UNKNOWN\n'); process.exitCode = 4;
}
