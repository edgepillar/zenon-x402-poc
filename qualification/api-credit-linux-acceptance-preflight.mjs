// Fixed harness boundary. Not the application CLI; no credential is accepted.
import { Buffer } from 'node:buffer';
import { TextDecoder } from 'node:util';
import process from 'node:process';
import { createHash } from 'node:crypto';
import { canonicalJson, sha256Hex } from '../src/canonical.js';
import { createSettlementJournalInitialization } from '../src/settlement-journal.js';
import { decodeIssuedProviderJournalSetup } from '../src/issued-provider-journal-setup.js';
import { apiCreditBudgetExpectedOriginal, apiCreditBudgetProbeOptions,
  captureApiCreditBudgetAcceptanceSelection } from './api-credit-linux-budget-contract.mjs';
import { buildApiCreditLinuxBuyerTranscript, buildLinuxFundingFrameSelection, captureLinuxBundleInputs, captureLinuxObserverPlan,
  EXECUTION_RECEIPT_TEMPLATE, planLinuxHandoffRefusal } from './api-credit-linux-acceptance-contract.mjs';
import { apiCreditNegativeAcceptanceProviderSelection } from './api-credit-linux-negative-contract.mjs';
import { apiCreditProviderStartupPins, captureLinuxChannelSelection, captureLinuxGrantSelection, captureLinuxRequestSelection,
  captureLinuxRpcSelection } from './api-credit-linux-provider-contract.mjs';
import { captureLinuxRpcCycle, checkCleanFundingRpcSelection, RPC_FIXTURE_MAX_BYTES } from './api-credit-linux-rpc-fixture.mjs';
import { verifyServiceCreditCapability } from '../src/service-credit-capability.js';
import { verifyZenonFundingProviderAttestationEnvelope } from '../src/service-credit-zenon-funding-provider-attestation.js';
import { apiCreditOfferRefusalNegativeSelection, captureApiCreditOfferRefusalAcceptanceSelection,
  captureCleanFixtureInputs } from './api-credit-linux-offer-refusal-contract.mjs';
import { captureLinuxFixtureProofInputs, predictFixtureGrantIdentity, prepareLinuxObserverFixture, projectCleanGrant,
  projectObserverRequest, replaySelectedObserver, selectObserverPreparation } from './api-credit-linux-observer-preparation.mjs';

function grantWorkload({ serviceStore, executionSetup, service }, requests) {
  return { serviceStore, executionSetup, service, requests };
}

// Only the positive selection supplies inputs. Neither an observed ledger
// nor a buyer response can choose any of the alternative expectations.
function refusalSelection(selection, base) {
  const provider = apiCreditNegativeAcceptanceProviderSelection(apiCreditOfferRefusalNegativeSelection(selection));
  const firstFour = text => text.split('\n', 4).join('\n') + '\n';
  const { fixturePins } = planLinuxHandoffRefusal({
    runProfile: base.runProfile, fundingCommands: firstFour(base.commands), fundingReplies: firstFour(base.runReplies),
  });
  const handoffRefusal = Object.freeze({
    version: 1, referenceSelectionDigest: selection.summary.selectionDigest,
    providerSelectionDigest: provider.summary.selectionDigest, buyerPins: fixturePins,
    startupPins: apiCreditProviderStartupPins(provider),
    commandFrames: 4, replyFrames: 4, providerActivationCommands: 0,
    authority: 'NONE', differentPaymentIdentityAcceptance: 'NOT_ESTABLISHED',
  });
  return { handoffRefusal, handoffRefusalSha256: sha256Hex(canonicalJson(handoffRefusal)) };
}

export function prepareLinuxHandoffRefusal(input) {
  if (arguments.length !== 1) throw new TypeError('SELECTION');
  return refusalSelection(captureApiCreditOfferRefusalAcceptanceSelection(input), input);
}

// The index is the submission position, independent of request IDs and proof batches.
export function* preflightCapabilityChecks(originalGrantQuery, service) {
  if (service.length !== 100) throw new TypeError('SERVICE_COUNT');
  yield ['QUERY_PROOF', originalGrantQuery];
  for (const [index, proof] of service.entries()) {
    yield ['SERVICE_PROOF_' + String(index + 1).padStart(3, '0'), proof];
  }
}

export async function summarizeLinuxAcceptancePreflight(input, scratch, nowMs, handoffRefusal = false, mark = () => {}) {
  mark('SELECTION');
  if (typeof handoffRefusal !== 'boolean') throw new TypeError('SELECTION');
  const nowEpochSeconds = Math.floor(nowMs / 1000);
  const { observerPreparation, rpcFixture, ...base } = input;
  const selection = captureApiCreditOfferRefusalAcceptanceSelection(base);
  const { summary } = selection;
  if (handoffRefusal) mark('HANDOFF');
  const alternative = handoffRefusal ? refusalSelection(selection, base) : {};
  mark('OBSERVER');
  const { providerProfile, providerActivation } = base;
  const selected = selectObserverPreparation({ providerProfile, providerActivation, observerPreparation }, scratch, nowEpochSeconds);
  replaySelectedObserver(selected);
  const buyer = JSON.parse(base.runProfile);
  const purchase = JSON.parse(buyer.purchaseExpectationJson);
  const { authorityRecord, request, envelope } = selected.attestation;
  mark('ATTESTATION');
  verifyZenonFundingProviderAttestationEnvelope({
    authorityRecord, request, envelope, nowEpochSeconds, replayMode: 'INITIAL',
  });
  mark('RPC');
  const commands = base.commands.trimEnd().split('\n').map(JSON.parse);
  const provider = JSON.parse(providerProfile);
  const rpcSelection = await checkCleanFundingRpcSelection(rpcFixture, buyer, provider, commands,
    request.unsignedFundingEvidence.inclusionEvidence);
  mark('PROOF_INPUTS');
  const { originalFunding, originalGrantQuery, service } = captureLinuxFixtureProofInputs(
    commands, purchase.selection.capabilityCommitment,
  );
  mark('GRANT');
  const workload = grantWorkload(provider, service.map(row => row.request));
  const { grantId: predictedGrantId, minimumProviderStateBytes } = await predictFixtureGrantIdentity(
    selected, purchase, buyer.configuration.storeOptions.resourceUrl, nowMs, originalFunding,
    workload,
  );
  if (predictedGrantId !== commands[3].input.selectedGrantId) throw new TypeError('SELECTED_GRANT_MISMATCH');
  for (const [step, proof] of preflightCapabilityChecks(originalGrantQuery, service)) {
    mark(step);
    verifyServiceCreditCapability(proof);
  }
  mark('SUMMARY');
  const observerPreparationPin = {
    bytes: Buffer.byteLength(observerPreparation),
    sha256: createHash('sha256').update(observerPreparation).digest('hex'),
  };
  return { ...summary, ...alternative, observerPreparationPin, rpcSelection, predictedGrantId, minimumProviderStateBytes,
    observerRecordIdentityMatched: true, observerCandidateMatched: true,
    originalGrantQueryProofVerified: true, serviceProofsVerified: service.length,
    fundingWindow: { ...selected.attestationWindow, purchaseExpiresAtMs: purchase.terms.expiresAt } };
}

// The clean buyer observes quote, assembly, unsigned validation, post-sign
// reads and custody. Repeat the reviewed cycle independently on each route.
export async function prepareLinuxRpcFixture(input) {
  if (arguments.length !== 1) throw new TypeError('RPC_SELECTION');
  const selection = captureLinuxRpcSelection(input);
  const { buyer, provider, commands, inclusion } = selection;
  const { cycle, bytes: cycleBytes } = captureLinuxRpcCycle(selection);
  const cycles = 5;
  let bytes = cycleBytes;
  for (const route of ['/rpc/first', '/rpc/second', '/rpc/account']) {
    const rows = cycle.transcript[route];
    if (!rows.length) throw new TypeError('RPC_CYCLE');
    // Each extra copy replaces its opening bracket with a comma and
    // shares the original closing bracket. Count UTF-8 bytes before expansion.
    bytes += (cycles - 1) * (Buffer.byteLength(canonicalJson(rows)) - 1);
    if (bytes > RPC_FIXTURE_MAX_BYTES) throw new TypeError('RPC_CYCLE');
    cycle.transcript[route] = Array(cycles).fill(rows).flat();
  }
  const rpcFixture = canonicalJson(cycle);
  const rpcSelection = await checkCleanFundingRpcSelection(rpcFixture, buyer, provider, commands, inclusion);
  if (rpcSelection.buyerReadCycles !== cycles || rpcSelection.rpcFixturePin.bytes !== bytes) {
    throw new TypeError('RPC_CYCLE');
  }
  return { rpcFixture, fixturePins: { rpcFixture: rpcSelection.rpcFixturePin },
    expectedRpcCalls: rpcSelection.expectedRpcCalls, minimumProviderJournalBytes: rpcSelection.minimumProviderJournalBytes };
}

// Match the runner's strict purchase expiry boundary. Attestation age
// and any retained observer allowance still need the complete fixture.
export function linuxCleanPurchaseWindowFits(nowMs, expiresAt, fundingMs) {
  const servicePauseMs = 1050;
  return Number.isSafeInteger(nowMs) && nowMs >= 0 && Number.isSafeInteger(expiresAt)
    && Number.isSafeInteger(fundingMs) && fundingMs >= 1 && fundingMs <= 60000
    && expiresAt - nowMs > fundingMs + servicePauseMs;
}

async function projectReadyGrant(buyer, purchase, originalFunding, inclusion, workload) {
  const { storeOptions, fundingOptions } = buyer.configuration;
  const start = Date.now();
  const fits = now => linuxCleanPurchaseWindowFits(now, purchase.terms.expiresAt, fundingOptions.deadlineMs);
  if (!fits(start)) throw new TypeError('FIXTURE_PURCHASE_WINDOW');
  const result = await projectCleanGrant(purchase, storeOptions.resourceUrl, start, originalFunding, inclusion, workload);
  // Projection of all 100 requests also consumes wall time.
  const end = Date.now();
  if (end < start || !fits(end)) throw new TypeError('FIXTURE_PURCHASE_WINDOW');
  return result;
}

export async function planLinuxCleanGrant(input) {
  if (arguments.length !== 1) throw new TypeError('SELECTION');
  return planGrant(captureLinuxGrantSelection(input));
}

export async function planLinuxObserverRequest(input) {
  if (arguments.length !== 1) throw new TypeError('SELECTION');
  const { selection, replies } = captureLinuxObserverPlan(input);
  const grant = captureLinuxGrantSelection(selection);
  const { authorityProfile } = JSON.parse(grant.buyer.purchaseExpectationJson);
  const projected = projectObserverRequest(grant.provider, authorityProfile, grant.inclusion, replies);
  return { ...await planGrant(grant), ...projected };
}

async function planGrant({ buyer, originalFunding, inclusion, providerHeaderBytes }) {
  const purchase = JSON.parse(buyer.purchaseExpectationJson);
  const { grantId } = await projectReadyGrant(buyer, purchase, originalFunding, inclusion);
  return { predictedGrantId: grantId, providerHeaderBytes, authority: 'NONE', grantActivation: 'NOT_ESTABLISHED' };
}

// Check the same provider projection as full preparation before returning
// the original bytes. A different predicted grant never replaces the input.
export async function planLinuxCleanRequests(input) {
  if (arguments.length !== 1) throw new TypeError('SELECTION');
  return projectRequests(captureLinuxRequestSelection(input));
}

export async function planLinuxCleanChannel(input) {
  if (arguments.length !== 1) throw new TypeError('SELECTION');
  const plan = captureLinuxChannelSelection(input);
  const projection = await projectRequests(plan);
  return { ...projection, buyerChannelBytes: plan.buyerChannelBytes };
}

// Only release expected bytes after the same independent checks as a
// supplied transcript prefix, including capacity for all service requests.
export async function prepareLinuxFundingFrames(input) {
  if (arguments.length !== 1) throw new TypeError('SELECTION');
  const selection = buildLinuxFundingFrameSelection(input);
  const projection = await planLinuxCleanChannel(selection);
  return { ...projection, expectationsOnly: true,
    fundingCommands: selection.fundingCommands, fundingReplies: selection.fundingReplies };
}

async function projectRequests({ buyer, provider, originalFunding, inclusion, requests, buyerServiceBytes, providerHeaderBytes }) {
  const purchase = JSON.parse(buyer.purchaseExpectationJson);
  const workload = grantWorkload(provider, requests);
  const { grantId, minimumProviderStateBytes } = await projectReadyGrant(buyer, purchase, originalFunding, inclusion, workload);
  return { predictedGrantId: grantId, minimumProviderStateBytes, buyerServiceBytes, providerHeaderBytes,
    originalRequests: requests.map(request => JSON.stringify(request)),
    authority: 'NONE', grantActivation: 'NOT_ESTABLISHED' };
}

// A single snapshot supplies the original funding frames to both builders.
// Check the whole public selection before returning any generated bytes.
export async function prepareLinuxCleanFixtures(input) {
  if (arguments.length !== 1) throw new TypeError('SELECTION');
  const { fundingCommands, fundingReplies, serviceOriginals, inclusion, rpcCycle, ...profiles } =
    captureCleanFixtureInputs(input);
  const { runProfile, recoveryProfile, recoveryReply } = profiles;
  const { commands, runReplies } = buildApiCreditLinuxBuyerTranscript({
    runProfile, recoveryProfile, recoveryReply, fundingCommands, fundingReplies, serviceOriginals,
  });
  return completeCleanFixtures(profiles, commands, runReplies, fundingCommands, inclusion, rpcCycle);
}

async function completeCleanFixtures(profiles, commands, runReplies, fundingCommands, inclusion, rpcCycle) {
  const { runProfile, providerProfile } = profiles;
  const { summary } = captureApiCreditOfferRefusalAcceptanceSelection({ ...profiles, commands, runReplies });
  const buyer = JSON.parse(runProfile);
  const purchase = JSON.parse(buyer.purchaseExpectationJson);
  const frames = commands.trimEnd().split('\n').map(JSON.parse);
  const { originalFunding, service } = captureLinuxFixtureProofInputs(frames, purchase.selection.capabilityCommitment);
  const rpc = await prepareLinuxRpcFixture({ runProfile, providerProfile, fundingCommands, inclusion, rpcCycle });
  const { grantId } = await projectReadyGrant(buyer, purchase, originalFunding, JSON.parse(inclusion),
    grantWorkload(JSON.parse(providerProfile), service.map(row => row.request)));
  if (grantId !== frames[3].input.selectedGrantId) throw new TypeError('SELECTED_GRANT_MISMATCH');
  return {
    commands, runReplies, rpcFixture: rpc.rpcFixture, expectedRpcCalls: rpc.expectedRpcCalls,
    recordedHistoryInputPin: summary.recordedHistoryInputPin,
    minimumProviderJournalBytes: rpc.minimumProviderJournalBytes,
    fixturePins: { ...summary.inputPins, ...rpc.fixturePins },
  };
}

// This is the expected template for a stopped reader. The measured result
// must replace the marker later. No service or funding outcome is observed.
function recoveryTemplate(requestKey) {
  const resultCode = EXECUTION_RECEIPT_TEMPLATE;
  return canonicalJson({
    recordedResultInspectionVersion: 1, ...requestKey,
    status: 'CLIENT_RECONCILIATION_REQUIRED', backendStatus: 'CACHED_SUCCESS',
    resultAvailable: true, source: 'LOCAL_RESPONSE_AND_BACKEND_CACHE',
    cachedResult: { contentType: 'application/json', resultCode, statusCode: 200 },
    responseJson: canonicalJson({ ok: true, resultCode }),
    originalCheckpointPinsMatched: true, localReconciliationRequired: true, authority: 'NONE',
    mayStartPayment: false, maySignPayment: false, mayDispatchService: false, deliveryConfirmed: false,
    currentAuthority: 'NOT_ESTABLISHED', serviceDelivery: 'NOT_ESTABLISHED',
    sameProcessObservationOnly: true, snapshotAtomicAcrossStores: false,
  }) + '\n';
}

function readerProfiles(selection, channel, options, headers) {
  const { buyer, provider, requests } = channel;
  const { databasePath, allowedRoot, custodyPolicy, resourceUrl } = buyer.configuration.storeOptions;
  const { busyTimeoutMs, maxStateBytes, maxOffers, maxGrants, maxRequests } = provider.serviceStore;
  const backendOptions = { databasePath: provider.serviceStore.databasePath,
    limits: { busyTimeoutMs, maxStateBytes, maxOffers, maxGrants, maxRequests } };
  const handoff = JSON.parse(selection.fundingCommands.split('\n')[3]).input;
  const { grantId, requestId } = requests[0];
  const requestKey = { grantId, requestId };
  const recoveryProfile = canonicalJson({
    recoveryInspectionVersion: 1, selection: handoff, requestKey, authorizationHeader: headers[0], backendOptions,
    payerOptions: { databasePath, allowedRoot, custodyPolicy, fundingResourceUrl: resourceUrl,
      selectedGrantId: grantId, deadlineMs: options.recoveryDeadlineMs },
  });
  const ledgerProfile = canonicalJson({ ledgerAcceptanceVersion: 1, allowedRoot, backendOptions,
    expectedCostUnits: options.expectedCostUnits });
  return { recoveryProfile, recoveryReply: recoveryTemplate(requestKey), ledgerProfile };
}

function remainingProfiles(budget, channel, options) {
  const { buyer, provider, inclusion } = channel;
  // Use the budget codec's original digest and epoch-one reader selection.
  // Re-serializing the preparation in sorted order changes its digest.
  const { paymentId, originalDigest } = apiCreditBudgetExpectedOriginal(budget);
  const spendingFile = apiCreditBudgetProbeOptions(budget).spending;
  const signerProfile = canonicalJson({ signerInspectionVersion: 3, spendingStoreProfile: 'GRANT_RECOVERY_V1',
    spendingFile, expectedOriginal: { paymentId, originalDigest, fundingResourceUrl: buyer.configuration.storeOptions.resourceUrl },
    uncertaintyAgeLimits: { version: 1, maximumUnresolvedAgeDays: options.maximumUnresolvedAgeDays } });
  const providerJournalProfile = canonicalJson({ providerJournalSetupVersion: 1, journal: provider.journal,
    expectedDevice: spendingFile.filePolicy.expectedDevice, operationBudgetMs: options.journalOperationBudgetMs });
  const providerActivation = canonicalJson({ version: 1, id: 'acceptance-activate', operation: 'ACTIVATE',
    argument: { observerFileName: 'funding-observer-' + inclusion.transactionHash + '.sqlite',
      recordKey: options.observerRecordKey } });
  const negativeProfile = canonicalJson({ negativeAcceptanceVersion: 1, foreignGrantId: options.foreignGrantId,
    changedRequestId: options.changedRequestId, changedMaxCostUnits: options.changedMaxCostUnits });
  const offerRefusalProfile = canonicalJson({ offerRefusalVersion: 1, offerVersion: options.refusedOfferVersion });
  return { signerProfile, providerJournalProfile, providerActivation, negativeProfile, offerRefusalProfile };
}

// Rebuild the same ten profile texts and v2 receipt from the reviewed
// funding inputs, request order and profile choices. No key or store access.
export async function prepareLinuxCleanBundle(input) {
  if (arguments.length !== 1) throw new TypeError('SELECTION');
  const { selection, options, headers, rpcCycle } = captureLinuxBundleInputs(input);
  const channel = captureLinuxChannelSelection(selection);
  const { runProfile, providerProfile, fundingCommands, fundingReplies, inclusion } = selection;
  const { recoveryProfile, recoveryReply, ledgerProfile } = readerProfiles(selection, channel, options, headers);
  // Keep the product's original field order inside each nested request.
  const serviceOriginals = canonicalJson(channel.requests.map((request, index) => ({
    originalRequestJson: JSON.stringify(request), authorizationHeader: headers[index],
  })));
  const { commands, runReplies } = buildApiCreditLinuxBuyerTranscript({
    runProfile, recoveryProfile, recoveryReply, fundingCommands, fundingReplies, serviceOriginals,
  });
  const budget = captureApiCreditBudgetAcceptanceSelection({
    runProfile, commands, runReplies, recoveryProfile, recoveryReply, ledgerProfile,
  });
  const profiles = { runProfile, providerProfile, recoveryProfile, recoveryReply, ledgerProfile,
    ...remainingProfiles(budget, channel, options) };
  const result = await completeCleanFixtures(profiles, commands, runReplies, fundingCommands, inclusion, rpcCycle);
  return { profiles, prepared: preparationLine('CLEAN_FIXTURES_PREPARED', 2, result) };
}

function preparationLine(status, version, result) {
  return JSON.stringify({ version, status, nativeExecutions: 0, ...result }) + '\n';
}

const preparations = new Map([
  ['--plan-observer-request', ['OBSERVER_REQUEST_PLANNED', planLinuxObserverRequest]],
  ['--prepare-observer-fixture', ['OBSERVER_FIXTURE_PREPARED', prepareLinuxObserverFixture]],
  ['--prepare-funding-frames', ['FUNDING_FRAMES_PREPARED', prepareLinuxFundingFrames]],
  ['--prepare-clean-bundle', ['CLEAN_BUNDLE_PREPARED', prepareLinuxCleanBundle]],
  ['--prepare-handoff-refusal', ['HANDOFF_REFUSAL_SELECTED', prepareLinuxHandoffRefusal]],
  ['--plan-clean-grant', ['CLEAN_GRANT_PROJECTED', planLinuxCleanGrant]],
  ['--plan-clean-requests', ['CLEAN_REQUESTS_PLANNED', planLinuxCleanRequests]],
  ['--plan-clean-channel', ['CLEAN_CHANNEL_PLANNED', planLinuxCleanChannel]],
  ['--plan-handoff-refusal', ['HANDOFF_REFUSAL_PLANNED', planLinuxHandoffRefusal]],
  ['--prepare-buyer-transcript', ['BUYER_TRANSCRIPT_PREPARED', buildApiCreditLinuxBuyerTranscript]],
  ['--prepare-rpc-fixture', ['RPC_FIXTURE_PREPARED', prepareLinuxRpcFixture]],
  ['--prepare-clean-fixtures', ['CLEAN_FIXTURES_PREPARED', prepareLinuxCleanFixtures, 2]],
]);

// Only the empty state crosses the process boundary. The task owner
// independently selects the destination from the reviewed fixture.
export function initialJournalState(profile) {
  const { journal } = decodeIssuedProviderJournalSetup(profile);
  const initial = createSettlementJournalInitialization(journal.maxRecords, journal.maxFileBytes);
  if (initial.fileName !== 'settlement-journal.json' || initial.markerFileName !== '.settlement-journal.initialized'
      || Buffer.byteLength(initial.serialized) > 1024) throw new TypeError('JOURNAL');
  return initial.serialized;
}

async function run(mark) {
  const args = process.argv.slice(2);
  const preparation = args.length === 1 && preparations.get(args[0]);
  const preparing = Boolean(preparation);
  const handoffRefusal = args.length === 1 && args[0] === '--handoff-refusal';
  const ownerState = args.length === 1 && args[0] === '--initial-journal-state';
  if (!preparing && ((args.length !== 0 && !handoffRefusal && !ownerState)
      || process.versions.node !== '24.19.0' || process.platform !== 'linux')) {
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
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: preparing }).decode(bytes);
  const input = JSON.parse(text);
  if (preparing) {
    if (input === null || typeof input !== 'object' || Array.isArray(input)
        || Object.values(input).some(value => typeof value !== 'string')) throw new TypeError('SELECTION');
    const canonical = canonicalJson(input);
    if (text !== canonical && text !== canonical + '\n') throw new TypeError('SELECTION');
    const [status, prepare, version = 1] = preparation;
    const prepared = await prepare(input);
    const line = preparationLine(status, version, prepared);
    if (args[0] === '--prepare-clean-bundle' && Buffer.byteLength(line) > maximumBytes) throw new TypeError('BOUND');
    process.stdout.write(line);
    return;
  }
  const summary = await summarizeLinuxAcceptancePreflight(input, process.env.SPV_TASK_SCRATCH, Date.now(), handoffRefusal, mark);
  if (ownerState) summary.initialJournalState = initialJournalState(input.providerJournalProfile);
  process.stdout.write(JSON.stringify(summary) + '\n');
}

if (import.meta.main) {
  let stage;
  try {
    await run(step => { stage = step; });
  } catch {
    // Keep preparation modes and early runtime/input failures on the generic marker.
    const detail = stage === undefined ? '' : `stage=${stage}\n`;
    process.stderr.write('API_CREDIT_LINUX_ACCEPTANCE_PREFLIGHT_REFUSED\n' + detail);
    process.exitCode = 1;
  }
}
