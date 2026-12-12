// Unexecuted native-only acceptance stage. No application listener or signer.
import { readSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { TextDecoder } from 'node:util';
import { canonicalJson } from '../src/canonical.js';
import { apiCreditSignerAcceptanceLedgerOptions,
  readApiCreditSignerAcceptanceProviderLedger, readApiCreditSignerAcceptancePayerHistory,
  readApiCreditAcceptanceSignerSpending, readApiCreditFundingAckLossSignerSpending,
  readApiCreditSignerFundingAckLossLedger, readApiCreditSignerServiceCommitLossLedger } from './api-credit-linux-signer-contract.mjs';
import { captureApiCreditProviderLedgerProbeEnvelope, readApiCreditFundingAckLossPayerFunding,
  readApiCreditFundingAckLossJournal, readApiCreditFundingAckLossProviderIntake,
  readApiCreditProviderAcceptanceIntake } from './api-credit-linux-provider-contract.mjs';
import { captureApiCreditOperatorUtcDay } from '../src/api-credit-operator-clock.js';

async function probe() {
  const started = process.hrtime.bigint();
  if (process.versions.node !== '24.19.0' || process.platform !== 'linux' || !['x64', 'arm64'].includes(process.arch)) throw new TypeError('RUNTIME');
  const args = process.argv.slice(2);
  const serviceCommitLoss = args.length === 1 && args[0] === '--service-commit-loss';
  const fundingAckLoss = args.length === 1 && args[0] === '--funding-ack-loss';
  const handoffRefusal = args.length === 1 && args[0] === '--handoff-refusal';
  if (args.length !== 0 && !serviceCommitLoss && !fundingAckLoss && !handoffRefusal) throw new TypeError('MODE');
  const beforeActivation = fundingAckLoss || handoffRefusal;
  const chunks = []; let total = 0;
  for (;;) {
    const bytes = Buffer.alloc(Math.min(65536, 9437185 - total)), n = readSync(0, bytes);
    if (n === 0) break; total += n; if (total > 9437184) throw new TypeError('BOUND'); chunks.push(bytes.subarray(0, n));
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
  const readLedger = beforeActivation ? readApiCreditSignerFundingAckLossLedger : serviceCommitLoss
    ? readApiCreditSignerServiceCommitLossLedger : readApiCreditSignerAcceptanceProviderLedger;
  const observation = readLedger(selection, Object.freeze({
    snapshot: () => {
      requireOpening();
      const { ledger, execution } = store.getDurableLedgerSnapshot();
      return { ledger: canonicalJson(ledger), execution: canonicalJson(execution) };
    },
    close: () => store.close(),
  }));
  requireOpening();
  const { readExistingZenonFundingIntakeOfficialSnapshot } = await import('../src/service-credit-zenon-funding-intake-sqlite-store.js');
  const readIntake = beforeActivation ? readApiCreditFundingAckLossProviderIntake : readApiCreditProviderAcceptanceIntake;
  const providerIntake = readIntake(envelope.provider, Object.freeze(intakeOptions => {
    requireOpening();
    const snapshot = readExistingZenonFundingIntakeOfficialSnapshot(intakeOptions);
    requireOpening();
    return snapshot;
  }));
  if (handoffRefusal) {
    const ledger = { ...observation, status: 'HANDOFF_REFUSAL_PROVIDER_LEDGER_MATCHED', atomicSnapshot: true };
    const result = { version: 1, status: 'HANDOFF_REFUSAL_STOPPED_PROVIDER_MATCHED',
      providerSelectionDigest: envelope.provider.summary.selectionDigest, ledger, providerIntake,
      snapshotAtomicAcrossStores: false, authority: 'NONE', G1Acceptance: 'NOT_ESTABLISHED' };
    process.stdout.write(canonicalJson(result) + '\n');
    return;
  }
  if (serviceCommitLoss) {
    requireOpening();
    const { ledger, recoveryReply } = observation;
    const expected = Object.freeze({ version: 1, status: 'SERVICE_COMMIT_LOSS_PROVIDER_SNAPSHOT_MATCHED',
      providerSelectionDigest: envelope.provider.summary.selectionDigest, ledger: { ...ledger, atomicSnapshot: true },
      recoveryReply, providerIntake, snapshotAtomicAcrossStores: false, authority: 'NONE', G2Acceptance: 'NOT_ESTABLISHED' });
    process.stdout.write(canonicalJson(expected) + '\n');
    return;
  }
  requireOpening();
  const { readZenonFundingPayerFundingSnapshotV6, readZenonFundingPayerOriginalServiceHistoryV6 } =
    await import('../src/service-credit-zenon-funding-post-v1-payer-recovery-sqlite-store.js');
  const payerHistory = fundingAckLoss
    ? readApiCreditFundingAckLossPayerFunding(envelope.provider,
      Object.freeze(payerOptions => readZenonFundingPayerFundingSnapshotV6(payerOptions)), requireOpening)
    : readApiCreditSignerAcceptancePayerHistory(selection, Object.freeze(payerOptions => {
      requireOpening();
      const snapshot = readZenonFundingPayerOriginalServiceHistoryV6(payerOptions);
      requireOpening();
      return snapshot;
    }));
  // The ledger, intake and payer readers must close before acquiring the spending
  // owner. Use the actual four-table grant-recovery profile used by the product;
  // do not downgrade to the three-table signer-only profile.
  const { openOriginalFundingSpendingGrantRecoveryFileOwner } = await import('../src/original-funding-spending-file-owner.js');
  requireOpening();
  const readSpending = fundingAckLoss ? readApiCreditFundingAckLossSignerSpending : readApiCreditAcceptanceSignerSpending;
  const retained = readSpending(selection, Object.freeze({
    openers: Object.freeze({ signerContext: Object.freeze(() => { throw new TypeError('UNSELECTED_SCHEMA'); }),
      grantRecovery: Object.freeze(configuration => openOriginalFundingSpendingGrantRecoveryFileOwner(configuration)) }),
    requireOpening, readDay: Object.freeze(() => captureApiCreditOperatorUtcDay(Date.now())),
  }));
  requireOpening();
  if (fundingAckLoss) {
    const { SettlementJournal } = await import('../src/settlement-journal.js');
    const settlementJournal = await readApiCreditFundingAckLossJournal(envelope.provider, providerIntake.officialPhase,
      Object.freeze(async options => {
        requireOpening();
        const original = await new SettlementJournal({ ...options, existingOnly: true }).load();
        requireOpening();
        return original;
      }));
    const stopped = Object.freeze({ version: 1, status: 'FUNDING_ACK_LOSS_STOPPED_ORIGINAL_OBSERVATIONS_MATCHED',
      selectionDigest: selection.summary.selectionDigest, providerSelectionDigest: envelope.provider.summary.selectionDigest,
      ledger: { ...observation, atomicSnapshot: true }, providerIntake, settlementJournal, payerFunding: payerHistory,
      spending: retained.spending, signer: retained.signer, snapshotAtomicAcrossStores: false, authority: 'NONE',
      maySubmitFunding: false, mayActivateGrant: false, mayDispatchService: false, G2Acceptance: 'NOT_ESTABLISHED' });
    process.stdout.write(canonicalJson(stopped) + '\n');
    return;
  }
  const observed = Object.freeze({ version: 6, status: 'LEDGER_INTAKE_PAYER_SPENDING_AND_SIGNER_OBSERVATIONS_MATCHED',
    selectionDigest: selection.summary.selectionDigest, providerSelectionDigest: envelope.provider.summary.selectionDigest,
    ledger: { ...observation, atomicSnapshot: true }, providerIntake, payerHistory, spending: retained.spending, signer: retained.signer,
    snapshotAtomicAcrossStores: false, authority: 'NONE', G1Acceptance: 'NOT_ESTABLISHED', G2Acceptance: 'NOT_ESTABLISHED' });
  process.stdout.write(canonicalJson(observed) + '\n');
}

try {
  await probe();
} catch {
  process.stderr.write('API_CREDIT_LINUX_LEDGER_UNKNOWN\n'); process.exitCode = 4;
}
