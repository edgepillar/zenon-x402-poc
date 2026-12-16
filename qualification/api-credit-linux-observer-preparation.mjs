// Qualification-only bridge for retained synthetic observer DATA and an
// independently issued test attestation. Native entry remains unexecuted.
import { Buffer } from 'node:buffer';
import { join, resolve, sep } from 'node:path';
import process from 'node:process';
import { performance } from 'node:perf_hooks';
import { TextDecoder } from 'node:util';
import { canonicalJson, sha256Hex } from '../src/canonical.js';
import { decodeIssuedProviderOperatorBootstrap, readIssuedProviderOperatorBootstrap } from '../src/issued-provider-operator-bootstrap.js';
import { commitServiceCreditExecutionResult, completeServiceCreditExecution, createServiceCreditExecutionContract,
  fenceServiceCreditExecution, prepareServiceCreditExecution } from '../src/service-credit-execution-contract.js';
import { captureServiceCreditOriginalFundingGrantQuery } from '../src/service-credit-original-funding-grant.js';
import { InMemoryServiceCreditModel } from '../src/service-credit-model.js';
import { captureVerifiedZenonIssuedFunding, captureZenonFundingResourceConfiguration,
  createZenonFundingEvidenceActivation, deriveZenonFundingObserverTarget } from '../src/service-credit-zenon-funding-evidence.js';
import { parseZenonFundingProviderAttestationAuthorityRecord, parseZenonFundingProviderAttestationRequest,
  projectStoredZenonFundingAuthorityProfile } from '../src/service-credit-zenon-funding-provider-attestation.js';
import { createFixedZenonFundingPolicy } from '../src/service-credit-zenon-fixed-funding-policy.js';
import { applyZenonFundingInclusionObservation, applyZenonFundingMomentumVersionLineage, applyZenonFundingObserverPage,
  createZenonFundingObserverState, deriveZenonFundingObserverCandidateDigests, deriveZenonFundingObserverStoreRecordKey,
  planZenonFundingObserverBackfill, projectZenonFundingObservationCandidate,
  projectZenonFundingObserverStoreMaxStateBytes } from '../src/service-credit-zenon-funding-observer-state.js';
import { createZenonFundingObservationProducerCore } from '../src/service-credit-zenon-funding-observation-producer-core.js';
import { captureLinuxObserverInputs, EXECUTION_RECEIPT_TEMPLATE } from './api-credit-linux-acceptance-contract.mjs';

const MAX_FIXTURE_BYTES = 256 * 1024;
const MAX_INPUT_BYTES = 2 * 1024 * 1024;
const DIGEST = /^sha256:[a-f0-9]{64}$/u;
const UNKNOWN = 'API_CREDIT_OBSERVER_PREPARATION_UNKNOWN';
// Matches the v2 physical envelope allowance in the provider ledger store.
const PHYSICAL_ENVELOPE_ALLOWANCE = 4096;

function requireThat(condition) {
  if (!condition) throw new TypeError(UNKNOWN);
}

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

// Project the successful trace with full-width runtime clocks and revision.
// Receipt codes and checksums have fixed lengths. No SQLite file is allocated.
function minimumProviderStateBytes(model, { requests, executionSetup, service, serviceStore }) {
  const wallClockStartMs = Number.MAX_SAFE_INTEGER - service.selectedDurationMs;
  let executionState = createServiceCreditExecutionContract(executionSetup);
  const cachedResult = { statusCode: 200, contentType: 'application/json', resultCode: EXECUTION_RECEIPT_TEMPLATE };
  const resultCommitment = commitServiceCreditExecutionResult(cachedResult);
  for (const request of requests) {
    model.reserveRequest(request);
    const key = { grantId: request.grantId, requestId: request.requestId };
    const { request: { requestDigest, costUnits }, executionAuthorized } = model.beginExecution(key);
    requireThat(executionAuthorized === true);
    const prepared = prepareServiceCreditExecution({
      state: executionState, request: { ...request, requestDigest, costUnits }, policy: executionSetup.policy,
      selectedDurationMs: service.selectedDurationMs, wallClockStartMs,
    });
    const { executionId } = prepared.execution;
    const fenced = fenceServiceCreditExecution({ state: prepared.state, executionId, wallClockNowMs: wallClockStartMs });
    executionState = completeServiceCreditExecution({
      state: fenced.fenceTransitionCandidate.state, executionId, wallClockNowMs: wallClockStartMs, resultCommitment,
    }).state;
    model.completeExecution({ ...key, cachedResult });
  }
  // Measure the larger terminal grant with the real lifecycle codec.
  // Only this disposable projection changes. The clean run stays ACTIVE.
  model.revokeGrant({ grantId: requests[0].grantId });
  const ledgerState = model.exportState();
  const ledgerBytes = Buffer.byteLength(canonicalJson(ledgerState));
  const envelopeBytes = Buffer.byteLength(canonicalJson({
    checksum: EXECUTION_RECEIPT_TEMPLATE, executionState, ledgerState, physicalVersion: 2, revision: Number.MAX_SAFE_INTEGER,
  }));
  const minimum = Math.max(ledgerBytes, envelopeBytes - PHYSICAL_ENVELOPE_ALLOWANCE);
  if (serviceStore.maxStateBytes < minimum) throw new TypeError('FIXTURE_PROVIDER_STATE_CAPACITY');
  return minimum;
}

function grantChallenge(purchase, resourceUrl) {
  const { offer, terms, selection, authorityProfile } = purchase;
  const deriveFundingTerms = createFixedZenonFundingPolicy({ offer, selection, terms });
  const { challenge } = captureZenonFundingResourceConfiguration({
    offer, selection, resourceUrl, authorityProfile, deriveFundingTerms,
  });
  return { challenge, deriveFundingTerms };
}

// Pre-assembly projection only. The inclusion commitment uses the selected
// position and satisfied policy, independent of later confirmation counts.
// The declared record stays inside the disposable model. Native preflight
// must still use the independently verified observer request below.
export async function projectCleanGrant(purchase, resourceUrl, nowMs, originalFunding, inclusion, workload) {
  const { offer, authorityProfile, selection } = purchase;
  const context = grantChallenge(purchase, resourceUrl);
  const target = deriveZenonFundingObserverTarget({
    offer, challenge: context.challenge, authorityProfile, resourceUrl,
    transactionHash: inclusion.transactionHash, payer: selection.holderId,
  });
  const record = declaredEvidence(target, authorityProfile, inclusion, authorityProfile.confirmationPolicy.minimumConfirmations);
  return modelGrant({ purchase, resourceUrl, nowMs, originalFunding, workload,
    context, transactionId: target.transactionId, record });
}

function declaredEvidence(target, authorityProfile, inclusion, observedConfirmations) {
  const { providerId, serviceId, resourceId, scheme, paymentFlow, settlement, ...payment } = target;
  const { chainProfile, confirmationPolicy, verifierVersion } = authorityProfile;
  return {
    ...payment, evidenceVersion: 1, evidenceType: 'zenon-authenticated-funding-evidence',
    authorityProfileId: authorityProfile.profileId, authorityProfileVersion: authorityProfile.profileVersion,
    authorityRecordDigest: authorityProfile.recordDigest, verifierVersion, chainProfile, confirmationPolicy,
    inclusionEvidence: { state: 'MOMENTUM_INCLUDED', transactionHash: inclusion.transactionHash,
      momentumHeight: inclusion.momentumHeight, momentumHash: inclusion.momentumHash,
      observedConfirmations },
  };
}

export async function predictFixtureGrantIdentity(selection, purchase, resourceUrl, nowMs, originalFunding, workload) {
  requireThat(canonicalJson(purchase.authorityProfile) === canonicalJson(selection.authorityProfile));
  return modelGrant({ purchase, resourceUrl, nowMs, originalFunding, workload,
    context: grantChallenge(purchase, resourceUrl), transactionId: selection.transactionId,
    record: selection.attestation.request.unsignedFundingEvidence });
}

// The disposable model applies the provider's unit-cost policy and has no
// transport. Only the expected grant and capacity metadata are returned.
async function modelGrant({ purchase, resourceUrl, nowMs, originalFunding, workload,
  context, transactionId, record: recordInput }) {
  requireThat(revision(nowMs));
  const { offer, authorityProfile } = purchase;
  const { challenge, deriveFundingTerms } = context;
  const { verifiedRecord } = captureVerifiedZenonIssuedFunding({
    verifiedRecord: recordInput, offer, challenge, authorityProfile, resourceUrl,
    transactionHash: transactionId.slice('zenontx:'.length), payer: purchase.selection.holderId,
  });
  const now = () => nowMs;
  const store = new InMemoryServiceCreditModel({ now, deriveCost: () => 1 });
  store.registerOffer(offer);
  const activation = createZenonFundingEvidenceActivation({
    store, deriveFundingTerms, authorityProfile, now, verifyFundingEvidence: async () => verifiedRecord,
  });
  const { grant } = await activation.activate({
    intent: challenge.activationIntent, paymentRequired: challenge.paymentRequired,
    fundingEvidence: { evidenceVersion: 1, artifact: { scope: 'DECLARED_FIXTURE' } },
  });
  const { record } = store.readOriginalFundingGrant(originalFunding);
  if (record === null || record.grantId !== grant.grantId || record.activationId !== grant.activationId) {
    throw new TypeError('FIXTURE_ORIGINAL_GRANT_MISMATCH');
  }
  if (workload?.requests.some(request => request.grantId !== grant.grantId)) {
    throw new TypeError('SELECTED_GRANT_MISMATCH');
  }
  return { grantId: grant.grantId,
    ...(workload === undefined ? {} : { minimumProviderStateBytes: minimumProviderStateBytes(store, workload) }) };
}

function exact(value, names) {
  requireThat(value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name)));
}

function revision(value) {
  return Number.isSafeInteger(value) && !Object.is(value, -0) && value >= 0;
}

export function selectObserverPreparation(selection, scratch, nowEpochSeconds) {
  exact(selection, ['providerProfile', 'providerActivation', 'observerPreparation']);
  const { offer, funding, serviceStore } = JSON.parse(selection.providerProfile);
  const { argument } = JSON.parse(selection.providerActivation);
  const { observerFileName, recordKey } = argument;
  requireThat(typeof observerFileName === 'string' && /^funding-observer-[a-f0-9]{64}\.sqlite$/u.test(observerFileName)
    && typeof recordKey === 'string' && DIGEST.test(recordKey));
  const observerRoot = funding.observerRoot;
  requireThat(typeof scratch === 'string' && scratch !== '/' && scratch.startsWith('/')
    && resolve(scratch) === scratch && observerRoot.startsWith(scratch + sep) && resolve(observerRoot) === observerRoot);
  requireThat(typeof selection.observerPreparation === 'string'
    && Buffer.byteLength(selection.observerPreparation) <= MAX_FIXTURE_BYTES);
  const fixture = JSON.parse(selection.observerPreparation);
  exact(fixture, ['version', 'observations', 'attestation']);
  requireThat(canonicalJson(fixture) + '\n' === selection.observerPreparation && fixture.version === 2
    && Array.isArray(fixture.observations) && fixture.observations.length >= 1 && fixture.observations.length <= 4);
  let previous = -1;
  for (const observation of fixture.observations) {
    exact(observation, ['expectedRevision', 'reply']);
    requireThat(revision(observation.expectedRevision) && observation.expectedRevision > previous
      && typeof observation.reply === 'string' && Buffer.byteLength(observation.reply) > 0
      && Buffer.from(observation.reply).toString('utf8') === observation.reply);
    previous = observation.expectedRevision;
  }
  requireThat(fixture.observations[0].expectedRevision === 0);
  const { attestation } = fixture;
  exact(attestation, ['observerRevision', 'outboxRevision', 'request', 'envelope']);
  requireThat(revision(attestation.observerRevision) && attestation.observerRevision > previous
    && revision(attestation.outboxRevision) && attestation.outboxRevision > 0);
  const { envelope } = attestation;
  const authority = parseZenonFundingProviderAttestationAuthorityRecord(funding.authorityRecord);
  const request = parseZenonFundingProviderAttestationRequest({ authorityRecord: authority, request: attestation.request });
  const transactionHash = observerFileName.slice('funding-observer-'.length, -'.sqlite'.length);
  const transactionId = 'zenontx:' + transactionHash;
  requireThat(request.recordKey === recordKey && request.unsignedFundingEvidence.transactionId === transactionId);
  const initial = initialObserver(offer, funding, authority, transactionHash, request);
  checkEnvelope(envelope, request, authority);
  requireThat(revision(nowEpochSeconds) && envelope.validUntil > nowEpochSeconds
    && envelope.issuedAt - nowEpochSeconds <= authority.maximumFutureSkewSeconds
    && nowEpochSeconds - envelope.issuedAt <= authority.maximumInitialAgeSeconds);
  return {
    database: { databasePath: join(observerRoot, observerFileName), allowedRoot: observerRoot,
      expectedRecordKey: recordKey, authorityRecord: funding.authorityRecord,
      busyTimeoutMs: serviceStore.busyTimeoutMs,
      maxStateBytes: projectZenonFundingObserverStoreMaxStateBytes(serviceStore.maxStateBytes) },
    transactionId,
    ...initial,
    observations: fixture.observations,
    attestation: { ...attestation, authorityRecord: authority, request },
    attestationWindow: Object.freeze({ issuedAtSeconds: envelope.issuedAt, validUntilSeconds: envelope.validUntil,
      maximumFutureSkewSeconds: authority.maximumFutureSkewSeconds, maximumInitialAgeSeconds: authority.maximumInitialAgeSeconds }),
  };
}

function observerContext(offer, funding, authority, transactionHash) {
  // Recreate the initial observer that funding intake will provision.
  const { selection: fundingSelection, terms, resourceUrl, observerCatchUp } = funding;
  const { authorityProfile, observerPolicy, authorityGeneration, chainProfile, confirmationPolicy, bootstrapCheckpoint } = authority;
  const deriveFundingTerms = createFixedZenonFundingPolicy({ offer, selection: fundingSelection, terms });
  const { challenge } = captureZenonFundingResourceConfiguration({
    offer, selection: fundingSelection, resourceUrl, authorityProfile, deriveFundingTerms,
  });
  const target = deriveZenonFundingObserverTarget({
    offer, challenge, authorityProfile, transactionHash, payer: fundingSelection.holderId, resourceUrl,
  });
  const initialState = createZenonFundingObserverState({
    observerPolicy, authorityGeneration, chainProfile, confirmationPolicy, target,
    checkpoint: bootstrapCheckpoint, catchUp: observerCatchUp,
  });
  return { initialState, authorityProfile,
    sourceBinding: Object.freeze({ sourcePolicyCommitment: authority.sourcePolicyCommitment,
      authorityGeneration: initialState.authorityGeneration, chainProfile: initialState.chainProfile,
      bootstrapCheckpoint: initialState.checkpoint }) };
}

function initialObserver(offer, funding, authority, transactionHash, request) {
  const context = observerContext(offer, funding, authority, transactionHash);
  const { observerRecordId, targetBindingDigest } = context.initialState;
  if (request.observerRecordId !== observerRecordId || request.targetBindingDigest !== targetBindingDigest
      || request.recordKey !== deriveZenonFundingObserverStoreRecordKey(observerRecordId, targetBindingDigest, authority.authorityRecordDigest)) {
    throw new TypeError('FIXTURE_OBSERVER_IDENTITY_MISMATCH');
  }
  return context;
}

function checkEnvelope(envelope, request, authority) {
  exact(envelope, ['envelopeVersion', 'attestationId', 'issuedAt', 'keyId', 'signature', 'validUntil']);
  requireThat(envelope.envelopeVersion === 1 && typeof envelope.attestationId === 'string' && DIGEST.test(envelope.attestationId)
    && envelope.attestationId === request.attestationId
    && envelope.keyId === authority.keyId && revision(envelope.issuedAt) && revision(envelope.validUntil)
    && envelope.validUntil > envelope.issuedAt && typeof envelope.signature === 'string'
    && /^[A-Za-z0-9_-]{86}$/u.test(envelope.signature));
  requireThat(envelope.validUntil - envelope.issuedAt <= authority.maximumValiditySeconds);
}

// Use the same raw reply admission and ordering as the native producer.
// This port projects observer transitions in memory and owns no outbox.
export function replaySelectedObserver(selection) {
  const trace = traceObserver(selection);
  requireThat(trace.observerRevision === selection.attestation.observerRevision);
}

function applyObservations(selection, authorityRecord, recordKey, replies) {
  let state = selection.initialState;
  const store = Object.freeze({
    load() {
      return { state, recordKey, authorityRecordDigest: authorityRecord.authorityRecordDigest, outbox: { status: 'NONE' } };
    },
    admitMomentumVersionLineage(input) {
      return advance(applyZenonFundingMomentumVersionLineage({ state, ...input }));
    },
    planBackfill({ expectedRevision, frontier }) {
      return advance(planZenonFundingObserverBackfill({ state, expectedRevision, ...context(), source: {
        status: 'AVAILABLE', frontier, checkpointHash: frontier.height < state.checkpoint.height ? null : state.checkpoint.hash,
      } }));
    },
    applyPage({ expectedRevision, plan, momentums }) {
      return advance(applyZenonFundingObserverPage({ state, expectedRevision, plan: structuredClone(plan), page: {
        pageVersion: 1, ...context(), planId: plan.planId, startCheckpoint: structuredClone(plan.startCheckpoint),
        frontier: structuredClone(plan.frontier), entries: momentums,
      } }));
    },
    applyInclusion({ expectedRevision, target, observation }) {
      requireThat(canonicalJson(target) === canonicalJson(state.target));
      return advance(applyZenonFundingInclusionObservation({ state, expectedRevision, ...context(), observation }));
    },
  });
  function context() {
    const { observerRecordId, targetBindingDigest, authorityGeneration, chainProfile } = state;
    return { observerRecordId, targetBindingDigest, authorityGeneration: structuredClone(authorityGeneration),
      chainProfile: structuredClone(chainProfile) };
  }
  function advance(outcome) {
    state = outcome.state;
    return outcome;
  }
  // Only the native selector imports the authority key. Neither DATA port
  // can write the store, issue an attestation or authenticate a payment.
  const producer = createZenonFundingObservationProducerCore(Object.freeze({
    fundingObserverStore: store, authorityRecord,
    sourceBinding: selection.sourceBinding,
    limits: Object.freeze({ maximumReplyBytes: MAX_FIXTURE_BYTES, maximumContentHeaders: 1024 }),
  }), (selected, authority) => ({ store: selected, authority }));
  const observations = [];
  for (const item of replies ?? selection.observations) {
    const observation = replies === undefined ? item : { expectedRevision: state.revision, reply: item };
    requireThat(observation.expectedRevision === state.revision);
    requireThat(producer.apply({ ...observation, sourceBinding: selection.sourceBinding }).status === 'APPLIED');
    requireThat(state.revision > observation.expectedRevision);
    observations.push(observation);
  }
  const candidate = projectZenonFundingObservationCandidate(state);
  requireThat(candidate !== null);
  return { observations, observerRevision: state.revision, candidate };
}

function traceObserver(selection, replies) {
  const { request, outboxRevision, authorityRecord } = selection.attestation;
  requireThat(outboxRevision === 1 && request.authorityRecordDigest === authorityRecord.authorityRecordDigest);
  const { observations, observerRevision, candidate } =
    applyObservations(selection, authorityRecord, selection.database.expectedRecordKey, replies);
  const inclusion = request.unsignedFundingEvidence.inclusionEvidence;
  const { audienceDigest, candidateDigest } = deriveZenonFundingObserverCandidateDigests(selection.initialState.target, candidate);
  if (request.audienceDigest !== audienceDigest || request.candidateDigest !== candidateDigest
      || request.inclusionAuthorizationId !== candidate.inclusionAuthorizationId
      || inclusion.momentumHeight !== candidate.inclusion.momentumHeight || inclusion.momentumHash !== candidate.inclusion.momentumHash
      || inclusion.observedConfirmations !== candidate.firstThreshold.confirmations) {
    throw new TypeError('FIXTURE_OBSERVER_CANDIDATE_MISMATCH');
  }
  return { observations, observerRevision };
}

function commitment(kind, value) {
  return 'sha256:' + sha256Hex('zenon-x402:funding-provider-attestation-' + kind + '-v1\0' + canonicalJson(value));
}

// Compare the public DATA to the recorded generation without importing a
// key. This projection stays private and is never a native authority.
function declaredAuthority(text, expectedDigest) {
  const authorityProfile = projectStoredZenonFundingAuthorityProfile(text, expectedDigest);
  const fields = JSON.parse(text);
  const { providerAuthorityId, generationId, generationVersion, keyId, algorithm, publicKey, network,
    chainProfile, observerPolicy, confirmationPolicy, bootstrapCheckpoint, sourcePolicyCommitment } = fields;
  const generationCommitment = commitment('generation', { providerAuthorityId, generationId, generationVersion,
    keyId, algorithm, publicKey, network, chainProfile, observerPolicy, confirmationPolicy,
    bootstrapCheckpoint, sourcePolicyCommitment });
  return Object.freeze({ ...fields, authorityProfile, authorityRecordDigest: authorityProfile.recordDigest,
    chainProfile: authorityProfile.chainProfile, bootstrapCheckpoint: Object.freeze(bootstrapCheckpoint),
    authorityGeneration: Object.freeze({ generationId, generationVersion, generationCommitment }) });
}

function requireReplies(replies) {
  requireThat(Array.isArray(replies) && replies.length >= 1 && replies.length <= 4
    && replies.every(reply => typeof reply === 'string' && reply.length > 0 && Buffer.from(reply).toString('utf8') === reply));
}

// Predict the first outbox request from the actual page boundaries. The
// independent inclusion and buyer's authority profile must already agree.
export function projectObserverRequest(provider, profile, inclusion, replies) {
  requireReplies(replies);
  const authority = declaredAuthority(provider.funding.authorityRecord, profile.recordDigest);
  requireThat(canonicalJson(profile) === canonicalJson(authority.authorityProfile));
  const initial = observerContext(provider.offer, provider.funding, authority, inclusion.transactionHash);
  const { observerRecordId, targetBindingDigest, target } = initial.initialState;
  const { authorityRecordDigest, keyId, bootstrapCheckpoint, sourcePolicyCommitment } = authority;
  const recordKey = deriveZenonFundingObserverStoreRecordKey(observerRecordId, targetBindingDigest, authorityRecordDigest);
  const { candidate, observerRevision } = applyObservations(initial, authority, recordKey, replies);
  requireThat(candidate.transactionId === 'zenontx:' + inclusion.transactionHash
    && candidate.inclusion.momentumHeight === inclusion.momentumHeight
    && candidate.inclusion.momentumHash === inclusion.momentumHash);
  const { audienceDigest, candidateDigest } = deriveZenonFundingObserverCandidateDigests(target, candidate);
  const unsignedFundingEvidence = declaredEvidence(target, profile, inclusion, candidate.firstThreshold.confirmations);
  const identity = {
    requestVersion: 1, requestType: 'zenon-funding-provider-attestation-request', recordKey, authorityRecordDigest,
    generationCommitment: authority.authorityGeneration.generationCommitment, keyId, audienceDigest,
    observerRecordId, targetBindingDigest, candidateDigest, inclusionAuthorizationId: candidate.inclusionAuthorizationId,
    bootstrapCheckpoint, sourcePolicyCommitment, unsignedFundingEvidenceDigest: commitment('evidence', unsignedFundingEvidence),
  };
  const observerRequest = canonicalJson({ ...identity, attestationId: commitment('id', identity), unsignedFundingEvidence });
  requireThat(Buffer.byteLength(observerRequest) <= authority.maximumCanonicalBytes);
  return { observerRequest, observerRevision, attestationVerification: 'NOT_ESTABLISHED' };
}

// Raw reply text is retained byte for byte. Only observer bookkeeping is
// derived here. The caller must already have the independent request and envelope.
export function prepareLinuxObserverFixture(input) {
  requireThat(arguments.length === 1);
  const { providerProfile, request, envelope, replies } = captureLinuxObserverInputs(input);
  const { providerBootstrapVersion, applicationMode, offer, funding } =
    readIssuedProviderOperatorBootstrap(decodeIssuedProviderOperatorBootstrap(providerProfile));
  requireThat(providerBootstrapVersion === 3 && applicationMode === 'FRESH' && funding.pendingObservationMode === 'JOURNAL_ONLY');
  requireReplies(replies);
  exact(request, ['requestVersion', 'requestType', 'attestationId', 'recordKey', 'authorityRecordDigest',
    'generationCommitment', 'keyId', 'audienceDigest', 'observerRecordId', 'targetBindingDigest', 'candidateDigest',
    'inclusionAuthorizationId', 'bootstrapCheckpoint', 'sourcePolicyCommitment', 'unsignedFundingEvidenceDigest',
    'unsignedFundingEvidence']);
  const authority = declaredAuthority(funding.authorityRecord, request.authorityRecordDigest);
  requireThat(request.generationCommitment === authority.authorityGeneration.generationCommitment
    && request.keyId === authority.keyId && request.sourcePolicyCommitment === authority.sourcePolicyCommitment
    && canonicalJson(request.bootstrapCheckpoint) === canonicalJson(authority.bootstrapCheckpoint));
  const { attestationId, unsignedFundingEvidence, ...identity } = request;
  requireThat(request.requestVersion === 1 && request.requestType === 'zenon-funding-provider-attestation-request'
    && Buffer.byteLength(canonicalJson(request)) <= authority.maximumCanonicalBytes
    && commitment('evidence', unsignedFundingEvidence) === request.unsignedFundingEvidenceDigest
    && commitment('id', identity) === attestationId);
  checkEnvelope(envelope, request, authority);
  requireThat(Buffer.byteLength(canonicalJson(envelope)) <= authority.maximumAttestationBytes
    && Buffer.from(envelope.signature, 'base64url').toString('base64url') === envelope.signature);
  const { transactionHash, momentumHeight, momentumHash, observedConfirmations } = unsignedFundingEvidence.inclusionEvidence;
  const inclusion = { transactionHash, momentumHeight, momentumHash };
  const initial = initialObserver(offer, funding, authority, transactionHash, request);
  const evidence = declaredEvidence(initial.initialState.target, initial.authorityProfile, inclusion, observedConfirmations);
  requireThat(canonicalJson(evidence) === canonicalJson(unsignedFundingEvidence));
  const outboxRevision = 1;
  const { observations, observerRevision } = traceObserver({ ...initial, database: { expectedRecordKey: request.recordKey },
    attestation: { authorityRecord: authority, request, outboxRevision } }, replies);
  const observerPreparation = canonicalJson({ version: 2, observations,
    attestation: { observerRevision, outboxRevision, request, envelope } }) + '\n';
  const bytes = Buffer.byteLength(observerPreparation);
  requireThat(bytes <= MAX_FIXTURE_BYTES);
  return { observerPreparation, observerPreparationPin: { bytes, sha256: sha256Hex(observerPreparation) },
    observerRecordKey: request.recordKey, inclusion: canonicalJson(inclusion), authority: 'NONE',
    attestationVerification: 'NOT_ESTABLISHED' };
}

// The fixed CLI is the only caller supplying native ports. An unknown attempt
// withholds success and never repeats an operation or opens a second handle.
export function prepareSelectedObserver(selection, { open, createProducer, check, nowEpochSeconds }) {
  check();
  const store = open(selection.database);
  try {
    check();
    const original = store.load();
    requireThat(original.recordKey === selection.database.expectedRecordKey
      && original.state.target.transactionId === selection.transactionId
      && original.state.revision === 0 && original.outbox.status === 'NONE');
    const sourceBinding = selection.sourceBinding;
    const producer = createProducer(Object.freeze({ fundingObserverStore: store,
      authorityRecord: selection.database.authorityRecord, sourceBinding,
      limits: Object.freeze({ maximumReplyBytes: MAX_FIXTURE_BYTES, maximumContentHeaders: 1024 }) }));
    for (const observation of selection.observations) {
      check();
      const outcome = producer.apply({ ...observation, sourceBinding });
      requireThat(outcome.status === 'APPLIED');
    }
    check();
    const prepared = store.load();
    const { observerRevision, outboxRevision, request, envelope } = selection.attestation;
    requireThat(prepared.recordKey === original.recordKey && prepared.state.target.transactionId === selection.transactionId
      && prepared.state.revision === observerRevision && prepared.outbox.revision === outboxRevision
      && prepared.outbox.status === 'PREPARED');
    requireThat(canonicalJson(store.peekPreparedAttestation()) === canonicalJson(request));
    check();
    const committed = store.commitAuthenticatedEnvelope({ expectedObserverRevision: observerRevision,
      expectedOutboxRevision: outboxRevision, attestationId: envelope.attestationId, envelope,
      nowEpochSeconds: nowEpochSeconds() });
    requireThat(committed.disposition === 'READY');
  } finally {
    requireThat(store.close() === undefined);
  }
  check();
  return { version: 1, status: 'RETAINED_OBSERVER_READY', authority: 'NONE' };
}

async function run() {
  requireThat(process.platform === 'linux' && process.versions.node === '24.19.0' && process.argv.length === 2);
  const started = performance.now();
  const chunks = [];
  let length = 0;
  for await (const chunk of process.stdin) {
    length += chunk.length;
    requireThat(length <= MAX_INPUT_BYTES);
    chunks.push(chunk);
  }
  const input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, length)));
  exact(input, ['version', 'maximumOpenMs', 'selection']);
  requireThat(input.version === 1 && revision(input.maximumOpenMs) && input.maximumOpenMs >= 1 && input.maximumOpenMs <= 120000);
  const check = () => requireThat(performance.now() - started < input.maximumOpenMs);
  const nowEpochSeconds = () => Math.floor(Date.now() / 1000);
  const selection = selectObserverPreparation(input.selection, process.env.SPV_TASK_SCRATCH, nowEpochSeconds());
  check();
  const { openZenonFundingObserverSqliteStore } = await import('../src/service-credit-zenon-funding-observer-sqlite-store.js');
  const { createZenonFundingObservationProducer } = await import('../src/service-credit-zenon-funding-observation-producer.js');
  const receipt = prepareSelectedObserver(selection, {
    open: openZenonFundingObserverSqliteStore, createProducer: createZenonFundingObservationProducer,
    check, nowEpochSeconds,
  });
  process.stdout.write(canonicalJson(receipt) + '\n');
}

if (import.meta.main) {
  try {
    await run();
  } catch {
    process.stderr.write(UNKNOWN + '\n');
    process.exitCode = 4;
  }
}
