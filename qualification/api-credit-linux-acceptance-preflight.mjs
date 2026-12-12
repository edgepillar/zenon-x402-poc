// Fixed harness boundary. Not the application CLI; no credential is accepted.
import { Buffer } from 'node:buffer';
import { TextDecoder } from 'node:util';
import process from 'node:process';
import { createHash } from 'node:crypto';
import { canonicalJson } from '../src/canonical.js';
import { verifyServiceCreditCapability } from '../src/service-credit-capability.js';
import {
  captureServiceCreditOriginalFundingGrantQuery, captureServiceCreditOriginalFundingIdentity,
} from '../src/service-credit-original-funding-grant.js';
import {
  parseZenonFundingProviderAttestationAuthorityRecord, parseZenonFundingProviderAttestationRequest,
  verifyZenonFundingProviderAttestationEnvelope,
} from '../src/service-credit-zenon-funding-provider-attestation.js';
import { captureApiCreditOfferRefusalAcceptanceSelection,
  apiCreditOfferRefusalNegativeSelection } from './api-credit-linux-offer-refusal-contract.mjs';
import { apiCreditNegativeAcceptanceProviderSelection } from './api-credit-linux-negative-contract.mjs';
import { apiCreditFundingAckLossCutpointPin, apiCreditProviderAcceptanceSignerSelection } from './api-credit-linux-provider-contract.mjs';
import { apiCreditSignerServiceCommitLossCutpointPin } from './api-credit-linux-signer-contract.mjs';
import {
  predictFixtureGrantIdentity, predictFixtureObserverIdentity, replayFixtureObserverCandidate,
  requireFixtureObserverCandidate, requireFixtureObserverIdentity, selectObserverPreparation,
} from './api-credit-linux-observer-preparation.mjs';

const REFUSAL = 'API_CREDIT_LINUX_ACCEPTANCE_PREFLIGHT_REFUSED';
class PreflightRefusal extends Error {
  constructor(stage) {
    super(REFUSAL + ' ' + stage);
  }
}

// The acceptance contract already checked the canonical command transcript.
// Replay and recovery reuse the first service request and its proof verbatim.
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
  let stage = 'SCENARIO';
  try {
    const nowEpochSeconds = Math.floor(nowMs / 1000);
    const { observerPreparation, observerSteps, ...base } = input;
    const acceptance = captureApiCreditOfferRefusalAcceptanceSelection(base);
    const { summary } = acceptance;
    const { providerProfile, providerActivation } = base;

    stage = 'OBSERVER';
    const selected = selectObserverPreparation({ providerProfile, providerActivation, observerPreparation }, scratch, nowEpochSeconds);
    const buyer = JSON.parse(base.runProfile);
    const purchase = JSON.parse(buyer.purchaseExpectationJson);
    const { request, envelope } = selected.attestation;
    const { funding, serviceStore, executionSetup, service: serviceConfiguration } = JSON.parse(providerProfile);
    const resourceUrl = buyer.configuration.storeOptions.resourceUrl;
    const observer = {
      authorityRecord: selected.database.authorityRecord, purchase, resourceUrl,
      transactionHash: selected.transactionId.slice('zenontx:'.length), observerCatchUp: funding.observerCatchUp,
    };
    requireFixtureObserverIdentity(request, predictFixtureObserverIdentity(observer));
    if (observerSteps !== undefined) {
      requireFixtureObserverCandidate(request, replayFixtureObserverCandidate(observer, selected, observerSteps));
    }

    stage = 'ATTESTATION';
    verifyZenonFundingProviderAttestationEnvelope({
      authorityRecord: selected.database.authorityRecord, request, envelope, nowEpochSeconds, replayMode: 'INITIAL',
    });

    stage = 'GRANT_AND_CAPACITY';
    const commands = base.commands.trimEnd().split('\n').map(JSON.parse);
    const { originalFunding, originalGrantQuery, service } = captureLinuxFixtureProofInputs(commands, purchase.selection.capabilityCommitment);
    const workload = { serviceStore, executionSetup, service: serviceConfiguration, requests: service.map(({ request }) => request) };
    const predicted = await predictFixtureGrantIdentity(
      selected, purchase, resourceUrl, nowMs, { originalFunding, workload },
    );
    if (predicted.grantId !== commands[3].input.selectedGrantId) throw new TypeError('SELECTED_GRANT_MISMATCH');

    stage = 'CAPABILITY_PROOFS';
    verifyServiceCreditCapability(originalGrantQuery);
    for (const proofInput of service) verifyServiceCreditCapability(proofInput);
    const observerPreparationPin = {
      bytes: Buffer.byteLength(observerPreparation),
      sha256: createHash('sha256').update(observerPreparation).digest('hex'),
    };
    stage = 'FUNDING_ACK_LOSS_SELECTION';
    const provider = apiCreditNegativeAcceptanceProviderSelection(apiCreditOfferRefusalNegativeSelection(acceptance));
    const fundingAckLossCutpointPin = apiCreditFundingAckLossCutpointPin(provider);
    stage = 'SERVICE_COMMIT_LOSS_SELECTION';
    const serviceCommitLossCutpointPin = apiCreditSignerServiceCommitLossCutpointPin(apiCreditProviderAcceptanceSignerSelection(provider));
    return { ...summary, observerPreparationPin, fundingAckLossCutpointPin,
      serviceCommitLossCutpointPin,
      fundingAckLossProviderSelectionDigest: provider.summary.selectionDigest, predictedGrantId: predicted.grantId,
      observerRecordIdentityMatched: true, observerCandidateMatched: observerSteps !== undefined,
      fundingWindow: { ...selected.attestationWindow, purchaseExpiresAtMs: purchase.terms.expiresAt },
      originalGrantQueryProofVerified: true, serviceProofsVerified: service.length,
      minimumProviderStateBytes: predicted.minimumProviderStateBytes };
  } catch {
    throw new PreflightRefusal(stage);
  }
}

function validPurchaseExpectationText(text) {
  return typeof text === 'string' && Buffer.byteLength(text) <= 16384;
}

function readPurchaseExpectation(text) {
  const purchase = JSON.parse(text);
  if (canonicalJson(purchase) !== text || purchase.purchaseExpectationVersion !== 1) throw new TypeError('FIXTURE_PURCHASE');
  return purchase;
}

export function predictLinuxFixtureObserver(input) {
  const keys = ['version', 'authorityRecord', 'purchaseExpectationJson', 'resourceUrl', 'transactionHash', 'observerCatchUp'];
  if (input === null || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== keys.length
      || !keys.every(key => Object.hasOwn(input, key)) || input.version !== 1
      || !validPurchaseExpectationText(input.purchaseExpectationJson)) {
    throw new TypeError('FIXTURE_OBSERVER_INPUT');
  }
  const { version, purchaseExpectationJson, ...observer } = input;
  return { version, status: 'FIXTURE_OBSERVER_PREDICTED', authority: 'NONE',
    ...predictFixtureObserverIdentity({ ...observer, purchase: readPurchaseExpectation(purchaseExpectationJson) }) };
}

export async function predictLinuxFixtureGrant(input, nowMs) {
  const keys = ['version', 'authorityRecord', 'purchaseExpectationJson', 'resourceUrl', 'request'];
  const matchOriginal = input?.version === 2;
  if (matchOriginal) keys.push('originalFunding');
  if (input === null || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== keys.length
      || !keys.every(key => Object.hasOwn(input, key)) || (input.version !== 1 && !matchOriginal)
      || !validPurchaseExpectationText(input.purchaseExpectationJson)) {
    throw new TypeError('FIXTURE_GRANT_INPUT');
  }
  const authority = parseZenonFundingProviderAttestationAuthorityRecord(input.authorityRecord);
  const request = parseZenonFundingProviderAttestationRequest({ authorityRecord: authority, request: input.request });
  const purchase = readPurchaseExpectation(input.purchaseExpectationJson);
  const originalFunding = matchOriginal ? captureServiceCreditOriginalFundingIdentity(input.originalFunding) : undefined;
  const predicted = await predictFixtureGrantIdentity({
    transactionId: request.unsignedFundingEvidence.transactionId,
    authorityProfile: authority.authorityProfile, attestation: { request },
  }, purchase, input.resourceUrl, nowMs, { originalFunding });
  return { version: input.version,
    status: matchOriginal ? 'FIXTURE_ORIGINAL_FUNDING_MATCHED' : 'FIXTURE_GRANT_PREDICTED', ...predicted };
}

async function readInput(maximumBytes) {
  const chunks = []; let total = 0;
  for await (const chunk of process.stdin) {
    total += chunk.length;
    if (total > maximumBytes) throw new TypeError('BOUND');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks, total);
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

async function run() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--predict-fixture-observer') {
    process.stdout.write(JSON.stringify(predictLinuxFixtureObserver(await readInput(256 * 1024))) + '\n');
    return;
  }
  if (args.length === 1 && args[0] === '--predict-fixture-grant') {
    const prediction = await predictLinuxFixtureGrant(await readInput(256 * 1024), Date.now());
    process.stdout.write(JSON.stringify(prediction) + '\n');
    return;
  }
  const fixtureOnly = args.length === 1 && args[0] === '--check-fixture-preflight';
  if (!fixtureOnly && args.length !== 0) throw new PreflightRefusal('ARGUMENTS');
  if (fixtureOnly && (process.execArgv.length !== 1 || process.execArgv[0] !== '--no-experimental-sqlite')) {
    throw new PreflightRefusal('CONTEXT');
  }
  if (process.versions.node !== '24.19.0' || process.release.name !== 'node'
      || (process.platform !== 'linux' && !(fixtureOnly && process.platform === 'darwin'))
      || !['x64', 'arm64'].includes(process.arch)) throw new PreflightRefusal('RUNTIME');
  let input;
  try {
    input = await readInput(10 * 1024 * 1024);
  } catch {
    throw new PreflightRefusal('INPUT');
  }
  const summary = await summarizeLinuxAcceptancePreflight(input, process.env.SPV_TASK_SCRATCH, Date.now());
  process.stdout.write(JSON.stringify(summary) + '\n');
}

if (import.meta.main) {
  try {
    await run();
  } catch (error) {
    process.stderr.write((error instanceof PreflightRefusal ? error.message : REFUSAL) + '\n');
    process.exitCode = 1;
  }
}
