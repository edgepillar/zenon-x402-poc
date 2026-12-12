// Fixed harness boundary. Not the application CLI; no credential is accepted.
import { Buffer } from 'node:buffer';
import { TextDecoder } from 'node:util';
import process from 'node:process';
import { createHash } from 'node:crypto';
import { canonicalJson } from '../src/canonical.js';
import { buildApiCreditLinuxBuyerTranscript } from './api-credit-linux-acceptance-contract.mjs';
import { checkCleanFundingRpcSelection } from './api-credit-linux-rpc-fixture.mjs';
import { verifyServiceCreditCapability } from '../src/service-credit-capability.js';
import { captureServiceCreditOriginalFundingGrantQuery } from '../src/service-credit-original-funding-grant.js';
import { verifyZenonFundingProviderAttestationEnvelope } from '../src/service-credit-zenon-funding-provider-attestation.js';
import { captureApiCreditOfferRefusalAcceptanceSelection } from './api-credit-linux-offer-refusal-contract.mjs';
import { predictFixtureGrantIdentity, replaySelectedObserver, selectObserverPreparation } from './api-credit-linux-observer-preparation.mjs';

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
  const { observerPreparation, rpcFixture, ...base } = input;
  const { summary } = captureApiCreditOfferRefusalAcceptanceSelection(base);
  const { providerProfile, providerActivation } = base;
  const selected = selectObserverPreparation({ providerProfile, providerActivation, observerPreparation }, scratch, nowEpochSeconds);
  replaySelectedObserver(selected);
  const buyer = JSON.parse(base.runProfile);
  const purchase = JSON.parse(buyer.purchaseExpectationJson);
  const { authorityRecord, request, envelope } = selected.attestation;
  verifyZenonFundingProviderAttestationEnvelope({
    authorityRecord, request, envelope, nowEpochSeconds, replayMode: 'INITIAL',
  });
  const commands = base.commands.trimEnd().split('\n').map(JSON.parse);
  const provider = JSON.parse(providerProfile);
  const rpcSelection = await checkCleanFundingRpcSelection(rpcFixture, buyer, provider, commands,
    request.unsignedFundingEvidence.inclusionEvidence);
  const { originalFunding, originalGrantQuery, service } = captureLinuxFixtureProofInputs(
    commands, purchase.selection.capabilityCommitment,
  );
  const { serviceStore, executionSetup, service: serviceConfiguration } = provider;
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
  return { ...summary, observerPreparationPin, rpcSelection, predictedGrantId, minimumProviderStateBytes,
    observerRecordIdentityMatched: true, observerCandidateMatched: true,
    originalGrantQueryProofVerified: true, serviceProofsVerified: service.length,
    fundingWindow: { ...selected.attestationWindow, purchaseExpiresAtMs: purchase.terms.expiresAt } };
}

async function run() {
  const args = process.argv.slice(2);
  const prepareBuyer = args.length === 1 && args[0] === '--prepare-buyer-transcript';
  if (!prepareBuyer && (args.length !== 0 || process.versions.node !== '24.19.0' || process.platform !== 'linux')) {
    throw new TypeError('RUNTIME');
  }
  const maximumBytes = 16 * 1024 * 1024;
  const chunks = [];
  let total = 0;
  // A gap between writes on the runner's input pipe is not EOF.
  for await (const chunk of process.stdin) {
    total += chunk.length;
    if (total > maximumBytes) throw new TypeError('BOUND');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks, total);
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: prepareBuyer }).decode(bytes);
  const input = JSON.parse(text);
  if (prepareBuyer) {
    if (input === null || typeof input !== 'object' || Array.isArray(input)
        || Object.values(input).some(value => typeof value !== 'string')) throw new TypeError('BUYER_SELECTION');
    const canonical = canonicalJson(input);
    if (text !== canonical && text !== canonical + '\n') throw new TypeError('BUYER_SELECTION');
    const prepared = buildApiCreditLinuxBuyerTranscript(input);
    process.stdout.write(JSON.stringify({ version: 1, status: 'BUYER_TRANSCRIPT_PREPARED',
      nativeExecutions: 0, ...prepared }) + '\n');
    return;
  }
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
