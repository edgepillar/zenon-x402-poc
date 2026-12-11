// Fixed harness boundary. Not the application CLI; no credential is accepted.
import { Buffer } from 'node:buffer';
import { TextDecoder } from 'node:util';
import process from 'node:process';
import { createHash } from 'node:crypto';
import { canonicalJson } from '../src/canonical.js';
import {
  parseZenonFundingProviderAttestationAuthorityRecord, parseZenonFundingProviderAttestationRequest,
  verifyZenonFundingProviderAttestationEnvelope,
} from '../src/service-credit-zenon-funding-provider-attestation.js';
import { captureApiCreditOfferRefusalAcceptanceSelection } from './api-credit-linux-offer-refusal-contract.mjs';
import { predictFixtureGrantIdentity, selectObserverPreparation } from './api-credit-linux-observer-preparation.mjs';

export async function summarizeLinuxAcceptancePreflight(input, scratch, nowMs) {
  const nowEpochSeconds = Math.floor(nowMs / 1000);
  const { observerPreparation, ...base } = input;
  const { summary } = captureApiCreditOfferRefusalAcceptanceSelection(base);
  const { providerProfile, providerActivation } = base;
  const selected = selectObserverPreparation({ providerProfile, providerActivation, observerPreparation }, scratch, nowEpochSeconds);
  const buyer = JSON.parse(base.runProfile);
  const { request, envelope } = selected.attestation;
  verifyZenonFundingProviderAttestationEnvelope({
    authorityRecord: selected.database.authorityRecord, request, envelope, nowEpochSeconds, replayMode: 'INITIAL',
  });
  const predicted = await predictFixtureGrantIdentity(
    selected, JSON.parse(buyer.purchaseExpectationJson), buyer.configuration.storeOptions.resourceUrl, nowMs,
  );
  const handoff = JSON.parse(base.commands.split('\n', 5)[3]);
  if (predicted.grantId !== handoff.input.selectedGrantId) throw new TypeError('SELECTED_GRANT_MISMATCH');
  const observerPreparationPin = {
    bytes: Buffer.byteLength(observerPreparation),
    sha256: createHash('sha256').update(observerPreparation).digest('hex'),
  };
  return { ...summary, observerPreparationPin, predictedGrantId: predicted.grantId };
}

export async function predictLinuxFixtureGrant(input, nowMs) {
  const keys = ['version', 'authorityRecord', 'purchaseExpectationJson', 'resourceUrl', 'request'];
  if (input === null || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== keys.length
      || !keys.every(key => Object.hasOwn(input, key)) || input.version !== 1
      || typeof input.purchaseExpectationJson !== 'string' || Buffer.byteLength(input.purchaseExpectationJson) > 16384) {
    throw new TypeError('FIXTURE_GRANT_INPUT');
  }
  const authority = parseZenonFundingProviderAttestationAuthorityRecord(input.authorityRecord);
  const request = parseZenonFundingProviderAttestationRequest({ authorityRecord: authority, request: input.request });
  const purchase = JSON.parse(input.purchaseExpectationJson);
  if (canonicalJson(purchase) !== input.purchaseExpectationJson || purchase.purchaseExpectationVersion !== 1) {
    throw new TypeError('FIXTURE_PURCHASE');
  }
  const predicted = await predictFixtureGrantIdentity({
    transactionId: request.unsignedFundingEvidence.transactionId,
    authorityProfile: authority.authorityProfile, attestation: { request },
  }, purchase, input.resourceUrl, nowMs);
  return { version: 1, status: 'FIXTURE_GRANT_PREDICTED', ...predicted };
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
  if (args.length === 1 && args[0] === '--predict-fixture-grant') {
    const prediction = await predictLinuxFixtureGrant(await readInput(256 * 1024), Date.now());
    process.stdout.write(JSON.stringify(prediction) + '\n');
    return;
  }
  if (args.length !== 0 || process.versions.node !== '24.19.0' || process.platform !== 'linux') throw new TypeError('RUNTIME');
  const summary = await summarizeLinuxAcceptancePreflight(await readInput(10 * 1024 * 1024), process.env.SPV_TASK_SCRATCH, Date.now());
  process.stdout.write(JSON.stringify(summary) + '\n');
}

if (import.meta.main) {
  try {
    await run();
  } catch {
    process.stderr.write('API_CREDIT_LINUX_ACCEPTANCE_PREFLIGHT_REFUSED\n'); process.exitCode = 1;
  }
}
