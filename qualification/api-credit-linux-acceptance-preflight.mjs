// Fixed harness boundary. Not the application CLI; no credential is accepted.
import { readSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import { TextDecoder } from 'node:util';
import process from 'node:process';
import { createHash } from 'node:crypto';
import { verifyServiceCreditCapability } from '../src/service-credit-capability.js';
import { captureServiceCreditOriginalFundingGrantQuery } from '../src/service-credit-original-funding-grant.js';
import { verifyZenonFundingProviderAttestationEnvelope } from '../src/service-credit-zenon-funding-provider-attestation.js';
import { apiCreditOfferRefusalNegativeSelection, captureApiCreditOfferRefusalAcceptanceSelection } from './api-credit-linux-offer-refusal-contract.mjs';
import { apiCreditNegativeAcceptanceProviderSelection } from './api-credit-linux-negative-contract.mjs';
import { apiCreditFundingAckLossCutpointPin, apiCreditFundingAckLossJournalOriginalSha256 } from './api-credit-linux-provider-contract.mjs';
import { predictFixtureGrantIdentity, selectObserverPreparation } from './api-credit-linux-observer-preparation.mjs';

// The full acceptance codec validates these command frames first. Exact
// replay and recovery reuse the first service proof without a new signature.
export function captureLinuxFixtureProofInputs(commands, capabilityCommitment) {
  const profile = JSON.parse(commands[1].input.originalGrantQueryProfile);
  const selected = captureServiceCreditOriginalFundingGrantQuery({
    queryVersion: 1, requestId: profile.query.requestId, originalFunding: profile.originalFunding,
  });
  if (selected.grant.capabilityCommitment !== capabilityCommitment) {
    throw new TypeError('FIXTURE_QUERY_COMMITMENT_MISMATCH');
  }
  const originalGrantQuery = { grant: selected.grant, request: selected.request, proof: profile.query.proof };
  const grant = { grantId: commands[3].input.selectedGrantId, capabilityCommitment };
  const service = commands.slice(4, -2).map(({ input }) => ({
    grant,
    request: JSON.parse(input.originalRequestJson),
    proof: JSON.parse(Buffer.from(input.authorizationHeader.slice('ServiceCredit '.length), 'base64url').toString('utf8')),
  }));
  return { originalFunding: selected.query.originalFunding, originalGrantQuery, service };
}

export async function summarizeLinuxAcceptancePreflight(input, scratch, nowMs) {
  const nowEpochSeconds = Math.floor(nowMs / 1000);
  const { observerPreparation, ...base } = input;
  const selection = captureApiCreditOfferRefusalAcceptanceSelection(base);
  const { summary } = selection;
  const provider = apiCreditNegativeAcceptanceProviderSelection(apiCreditOfferRefusalNegativeSelection(selection));
  const { providerProfile, providerActivation } = base;
  const selected = selectObserverPreparation({ providerProfile, providerActivation, observerPreparation }, scratch, nowEpochSeconds);
  const buyer = JSON.parse(base.runProfile);
  const purchase = JSON.parse(buyer.purchaseExpectationJson);
  const { request, envelope } = selected.attestation;
  verifyZenonFundingProviderAttestationEnvelope({
    authorityRecord: selected.database.authorityRecord, request, envelope, nowEpochSeconds, replayMode: 'INITIAL',
  });
  const commands = base.commands.trimEnd().split('\n').map(JSON.parse);
  const { originalFunding, originalGrantQuery, service } = captureLinuxFixtureProofInputs(
    commands, purchase.selection.capabilityCommitment,
  );
  const { serviceStore, executionSetup, service: serviceConfiguration } = JSON.parse(providerProfile);
  const workload = { serviceStore, executionSetup, service: serviceConfiguration, requests: service.map(({ request }) => request) };
  const { grantId: predictedGrantId, minimumProviderStateBytes } = await predictFixtureGrantIdentity(
    selected, purchase, buyer.configuration.storeOptions.resourceUrl, nowMs, originalFunding,
    workload,
  );
  if (predictedGrantId !== commands[3].input.selectedGrantId) throw new TypeError('SELECTED_GRANT_MISMATCH');
  verifyServiceCreditCapability(originalGrantQuery);
  for (const proofInput of service) verifyServiceCreditCapability(proofInput);
  const observerPreparationPin = {
    bytes: Buffer.byteLength(observerPreparation),
    sha256: createHash('sha256').update(observerPreparation).digest('hex'),
  };
  return { ...summary, observerPreparationPin, predictedGrantId, minimumProviderStateBytes,
    fundingAckLossCutpointPin: apiCreditFundingAckLossCutpointPin(provider),
    fundingAckLossJournalOriginalSha256: apiCreditFundingAckLossJournalOriginalSha256(provider),
    originalGrantQueryProofVerified: true, serviceProofsVerified: service.length,
    fundingWindow: { ...selected.attestationWindow, purchaseExpiresAtMs: purchase.terms.expiresAt } };
}

async function run() {
  if (process.versions.node !== '24.19.0' || process.platform !== 'linux') throw new TypeError('RUNTIME');
  const maximumBytes = 10 * 1024 * 1024;
  const chunks = []; let total = 0;
  for (;;) {
    const chunk = Buffer.alloc(Math.min(65536, maximumBytes + 1 - total));
    const count = readSync(0, chunk);
    if (count === 0) break;
    total += count; if (total > maximumBytes) throw new TypeError('BOUND'); chunks.push(chunk.subarray(0, count));
  }
  const bytes = Buffer.concat(chunks, total);
  const input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  const summary = await summarizeLinuxAcceptancePreflight(input, process.env.SPV_TASK_SCRATCH, Date.now());
  process.stdout.write(JSON.stringify(summary) + '\n');
}

if (import.meta.main) {
  try {
    await run();
  } catch {
    process.stderr.write('API_CREDIT_LINUX_ACCEPTANCE_PREFLIGHT_REFUSED\n'); process.exitCode = 1;
  }
}
