// Actual pure buyer/provider/journal/control codecs. No Python harness,
// process, native module, installed package, key, SQL or RPC is executed.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { canonicalJson, sha256Hex } from '../src/canonical.js';
import { restoreOriginalPaymentCheckpoint } from '../src/service-credit-pilot-original-payment-checkpoint.js';
import { verifyServiceCreditCapability } from '../src/service-credit-capability.js';
import { captureZenonFundingResourceConfiguration, deriveZenonFundingObserverTarget } from '../src/service-credit-zenon-funding-evidence.js';
import { parseZenonFundingProviderAttestationAuthorityRecord } from '../src/service-credit-zenon-funding-provider-attestation.js';
import { createFixedZenonFundingPolicy } from '../src/service-credit-zenon-fixed-funding-policy.js';
import { issuedFundingGrantBoundRowDigest } from '../src/x402-issued-funding-grant-recovery.js';
import { writeIssuedApplicationResponse } from '../src/x402-issued-application-response-writer.js';
import { closeApiCreditOperatorDataFixtures } from './api-credit-operator.behavior.mjs';
import { captureOfficialFundingPostCustodyContext, createOfficialFundingPostEnteredRecord, createOfficialFundingPostObservationRecord,
  createOfficialFundingPostOutcomeRecord } from '../src/official-funding-post-custody-record.js';
import { createApiCreditLinuxProviderDataFixture } from './api-credit-linux-provider.fixture.mjs';
import { apiCreditSignerServiceCommitLossCutpointPin } from './api-credit-linux-signer-contract.mjs';
import { createApiCreditFundingAckLossDownstream } from './api-credit-linux-funding-loss-downstream.mjs';
import { createApiCreditFundingLossProviderPorts } from './api-credit-linux-funding-loss-provider.mjs';
import {
  predictFixtureGrantIdentity, prepareSelectedObserver, replayFixtureObserverCandidate,
  requireFixtureObserverCandidate, requireFixtureObserverIdentity, selectObserverPreparation,
} from './api-credit-linux-observer-preparation.mjs';
import {
  captureLinuxFixtureProofInputs, predictLinuxFixtureGrant, predictLinuxFixtureObserver,
} from './api-credit-linux-acceptance-preflight.mjs';
import { captureApiCreditProviderAcceptanceSelection as capture,apiCreditProviderAcceptancePlan as plan,
  apiCreditProviderAcceptanceSignerSelection as signer, captureApiCreditProviderLedgerProbeEnvelope as ledgerProbe,
  readApiCreditProviderAcceptanceIntake as readIntake,
  readApiCreditHandoffRefusalPayerFunding as readRefusedPayer,
  readApiCreditFundingAckLossPayerFunding as readUncertainPayer,
  apiCreditFundingAckLossCutpointPin as lossCutpointPin,
  createApiCreditFundingAckLossCutpoint as createLossCutpoint } from './api-credit-linux-provider-contract.mjs';

const F=Object.freeze,checks=[];let saved=null;
function check(id,run){checks.push(F({id,run}));}
async function fixture(){if(saved===null)saved=await createApiCreditLinuxProviderDataFixture();return {...saved.input};}

async function fundingLossFixture() {
  const input = await fixture();
  const provider = JSON.parse(input.providerProfile), run = JSON.parse(input.runProfile);
  const purchase = JSON.parse(run.purchaseExpectationJson);
  const { serializedCheckpoint, expectedPins } = JSON.parse(input.commands.split('\n')[3]).input.originalPayment;
  const checkpoint = restoreOriginalPaymentCheckpoint(serializedCheckpoint, expectedPins);
  const { paymentRequirements, paymentPayload } = checkpoint.originalBytes;
  const required = JSON.parse(Buffer.from(paymentRequirements, 'base64').toString('utf8'));
  const payment = JSON.parse(Buffer.from(paymentPayload, 'base64').toString('utf8'));
  const { selection, terms, offer, authorityProfile } = purchase;
  const resourceUrl = provider.funding.resourceUrl;
  const configuration = captureZenonFundingResourceConfiguration({ offer, selection, resourceUrl,
    deriveFundingTerms: createFixedZenonFundingPolicy({ offer, selection, terms }), authorityProfile });
  const digest = (domain, data) => 'sha256:' + sha256Hex(domain + '\0' + canonicalJson(data));
  const { x402Version, resource, accepted, payload: { transaction, intentDigest } } = payment;
  const selectionKey = digest('zenon-x402:funding-intake-selection-v1', {
    ledgerDomain: provider.intakeStore.ledgerDomain, selection,
  });
  const payloadDigest = digest('zenon-x402:funding-intake-payment-payload-v1', {
    x402Version, resource, accepted, transaction, intentDigest,
  });
  const row = { status: 'BOUND', issue: { selectionKey, resourceUrl, challenge: configuration.challenge,
    frame: { paymentRequiredHeader: Buffer.from(canonicalJson(required)).toString('base64') } },
  binding: { transactionHash: transaction.hash, payloadDigest, publication: { paymentPayload: payment } } };
  const request = { method: 'POST', url: '/funding', httpVersion: '1.1', socket: { encrypted: true },
    rawHeaders: ['Host', new URL(resourceUrl).host, 'Content-Length', '0', 'Payment-Signature', paymentPayload] };
  return { token: capture(input), input, row, request, selectionKey };
}

check('service-loss-preflight-carries-only-the-cutpoint-pin-from-the-selected-provider', async () => {
  const input = await fixture();
  const readPin = () => apiCreditSignerServiceCommitLossCutpointPin(signer(capture(input)));
  const observed = readPin();
  assert.deepEqual(Object.keys(observed), ['bytes', 'sha256']);
  assert.ok(observed.bytes > 0 && observed.bytes <= 8192);
  assert.match(observed.sha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(readPin(), observed);
});

check('funding-loss-cutpoint-arms-only-the-selected-post-and-observes-bound-before-one-stop', async () => {
  const { token, input, row, request, selectionKey } = await fundingLossFixture();
  const events = [];
  const reviewedPin = lossCutpointPin(token);
  const cutpoint = createLossCutpoint(token, F(key => {
    assert.equal(key, selectionKey);
    events.push('read');
    return row;
  }));
  const stop = F(() => { events.push('stop'); });
  for (const foreign of [
    { ...request, method: 'GET' },
    { ...request, url: '/service-credit/v1/execute' },
    { ...request, rawHeaders: ['Host', 'foreign.invalid:4443', ...request.rawHeaders.slice(2)] },
    { ...request, rawHeaders: [...request.rawHeaders.slice(0, -1), 'c3ludGhldGlj'] },
    { ...request, rawHeaders: request.rawHeaders.slice(0, 4) },
  ]) assert.equal(cutpoint.armOriginal(foreign, stop), false);
  assert.deepEqual(events, []);
  assert.equal(cutpoint.armOriginal(request, stop), true);
  assert.deepEqual(events, []);
  assert.throws(() => cutpoint.receipt());
  assert.equal(cutpoint.observeBound(), true);
  assert.deepEqual(cutpoint.receipt(), { version: 1, status: 'BOUND_STOP_REQUESTED',
    cutpointPin: cutpoint.cutpointPin, boundRowDigest: issuedFundingGrantBoundRowDigest(row),
    authority: 'NONE', nativeDeliveryLoss: 'NOT_ESTABLISHED', physicalResourceRelease: 'NOT_QUALIFIED' });
  assert.equal(cutpoint.observeBound(), false);
  assert.equal(cutpoint.armOriginal(request, stop), false);
  assert.throws(() => cutpoint.receipt());
  assert.throws(() => createLossCutpoint(token, F(() => row)));
  assert.deepEqual(events, ['read', 'stop']);
  assert.equal(cutpoint.inspect().boundMatched, true);
  assert.equal(cutpoint.inspect().nativeDeliveryLoss, 'NOT_ESTABLISHED');
  assert.equal(cutpoint.inspect().authority, 'NONE');
  assert.deepEqual(cutpoint.cutpointPin, reviewedPin);
  assert.deepEqual(cutpoint.cutpointPin, lossCutpointPin(capture(input)));
  const changed = { ...input };
  edit(changed, 'providerProfile', profile => { profile.intakeStore.ledgerDomain = 'provider.other'; });
  assert.notDeepEqual(cutpoint.cutpointPin, createLossCutpoint(capture(changed), F(() => row)).cutpointPin);
});

check('funding-loss-cutpoint-never-qualifies-missing-foreign-or-opaque-stored-originals', async () => {
  const { input, row, request } = await fundingLossFixture();
  let getterEntered = false;
  const candidates = [
    null,
    { ...row, status: 'ISSUED', binding: null },
    { ...row, issue: { ...row.issue, selectionKey: 'sha256:' + 'a'.repeat(64) } },
    { ...row, binding: { ...row.binding, payloadDigest: 'sha256:' + 'b'.repeat(64) } },
    { ...row, binding: { ...row.binding, get publication() { getterEntered = true; } } },
  ];
  for (const candidate of candidates) {
    const cutpoint = createLossCutpoint(capture(input), F(() => candidate));
    let stops = 0;
    assert.equal(cutpoint.armOriginal(request, F(() => { stops++; })), true);
    assert.equal(cutpoint.observeBound(), false);
    assert.equal(cutpoint.inspect().boundMatched, false);
    assert.equal(cutpoint.inspect().unknown, true);
    assert.equal(cutpoint.observeBound(), false);
    assert.equal(stops, 1);
    assert.throws(() => cutpoint.receipt());
  }
  assert.equal(getterEntered, false);
});

function fundingLossDelivery(token, row, frame, abort = F(() => {})) {
  const events = [];
  const response = {
    setHeader(name, value) { events.push(['header', name, value]); },
    end(body) { events.push(['body', body]); },
  };
  const transport = F({ abort: F(() => { events.push(['abort']); return abort(); }) });
  const delivery = createApiCreditFundingAckLossDownstream(token, F(key => {
    events.push(['read', key]);
    return row;
  }), F({
    handle: F((_request, output) => {
      events.push(['handle']);
      events.push(['writer', writeIssuedApplicationResponse(output, frame, '/funding')]);
    }),
    close: F(done => done.success()),
  }));
  return { ...delivery, events, response, transport };
}
function fundingResponse(statusCode = 202, body = 'BOUND') {
  return F({ statusCode, body, headers: F({}), contentType: 'text/plain; charset=utf-8' });
}

check('funding-loss-downstream-withholds-the-bound-headers-and-body-before-the-single-owned-abort', async () => {
  const { token, row, request, selectionKey } = await fundingLossFixture();
  const { downstream, receipt, events, response, transport } = fundingLossDelivery(token, row, fundingResponse());
  assert.throws(() => receipt());
  downstream.handle(request, response, transport, undefined);
  assert.deepEqual(events, [['handle'], ['read', selectionKey], ['abort'], ['writer', true]]);
  assert.equal(response.statusCode, undefined);
  assert.equal(receipt().boundRowDigest, issuedFundingGrantBoundRowDigest(row));
  assert.throws(() => downstream.handle(request, response, transport, undefined));
  assert.throws(() => receipt());
  assert.equal(events.filter(([event]) => event === 'handle').length, 1);
  assert.equal(events.filter(([event]) => event === 'abort').length, 1);
  let closed = false;
  downstream.close({ success() { closed = true; } });
  assert.equal(closed, true);
});

check('funding-loss-downstream-passes-foreign-and-non-bound-responses-without-a-cutpoint-receipt', async () => {
  const { input, row, request } = await fundingLossFixture();
  const foreign = { ...request, rawHeaders: [...request.rawHeaders.slice(0, -1), 'c3ludGhldGlj'] };
  for (const [incoming, status, body] of [[foreign, 202, 'BOUND'], [request, 503, 'Service Unavailable']]) {
    const { downstream, receipt, events, response, transport } =
      fundingLossDelivery(capture(input), row, fundingResponse(status, body));
    downstream.handle(incoming, response, transport, undefined);
    assert.equal(response.statusCode, status);
    assert.deepEqual(events.slice(-2), [['body', body], ['writer', true]]);
    assert.equal(events.some(([event]) => event === 'read' || event === 'abort'), false);
    assert.throws(() => receipt());
  }
});

check('funding-loss-downstream-rejects-unmatched-rows-malformed-202-and-uncertain-aborts', async () => {
  const { input, row, request } = await fundingLossFixture();
  for (const [stored, frame, abort, stops] of [
    [null, fundingResponse(), F(() => {}), 1],
    [row, fundingResponse(202, 'unexpected'), F(() => {}), 0],
    [row, fundingResponse(), F(() => false), 1],
  ]) {
    const { downstream, receipt, events, response, transport } = fundingLossDelivery(capture(input), stored, frame, abort);
    downstream.handle(request, response, transport, undefined);
    assert.equal(response.statusCode, undefined);
    assert.deepEqual(events.at(-1), ['writer', false]);
    assert.equal(events.some(([event]) => event === 'header' || event === 'body'), false);
    assert.equal(events.filter(([event]) => event === 'abort').length, stops);
    assert.throws(() => receipt());
  }
});

check('funding-loss-downstream-refuses-an-accessor-actuator-before-forwarding-the-original', async () => {
  const { token, row, request } = await fundingLossFixture();
  const { downstream, receipt, events, response } = fundingLossDelivery(token, row, fundingResponse());
  let entered = false;
  const transport = F({ get abort() { entered = true; return F(() => {}); } });
  assert.throws(() => downstream.handle(request, response, transport, undefined));
  assert.deepEqual(events, []);
  assert.equal(entered, false);
  assert.throws(() => receipt());
});

function fundingLossBootstrap(input, token) {
  return {
    providerProfile: input.providerProfile,
    originalPayment: JSON.parse(input.commands.split('\n')[3]).input.originalPayment,
    providerSelectionDigest: token.summary.selectionDigest,
    cutpointPin: lossCutpointPin(token),
  };
}

check('funding-loss-provider-bootstrap-mounts-once-with-the-independent-cutpoint-pin', async () => {
  const { token, input, row, request, selectionKey } = await fundingLossFixture();
  const ports = createApiCreditFundingLossProviderPorts();
  const selection = fundingLossBootstrap(input, token);
  const events = [];
  const read = F(key => { assert.equal(key, selectionKey); events.push('read'); return row; });
  const sink = F({
    handle: F((_request, response) => {
      assert.equal(writeIssuedApplicationResponse(response, fundingResponse(), '/funding'), true);
    }),
    close: F(() => {}),
  });
  assert.throws(() => ports.mount(read, sink));
  assert.equal(ports.selectProfile(canonicalJson(selection)), input.providerProfile);
  assert.throws(() => ports.selectProfile(canonicalJson(selection)));
  const downstream = ports.mount(read, sink);
  assert.throws(() => ports.mount(read, sink));
  assert.throws(() => ports.receipt());
  downstream.handle(request, {}, F({ abort: F(() => { events.push('abort'); }) }), undefined);
  assert.deepEqual(events, ['read', 'abort']);
  assert.deepEqual(ports.receipt().cutpointPin, selection.cutpointPin);
  assert.equal(ports.receipt().boundRowDigest, issuedFundingGrantBoundRowDigest(row));
});

check('funding-loss-provider-bootstrap-refuses-drift-before-mounting', async () => {
  const { input, token } = await fundingLossFixture();
  const selected = fundingLossBootstrap(input, token);
  const changed = { ...input };
  edit(changed, 'providerProfile', profile => { profile.intakeStore.ledgerDomain = 'provider.other'; });
  for (const text of [
    canonicalJson({ ...selected, providerProfile: changed.providerProfile }),
    canonicalJson({ ...selected, providerSelectionDigest: 'a'.repeat(64) }),
    canonicalJson({ ...selected, originalPayment: { ...selected.originalPayment, resourceUrl: 'https://127.0.0.1:443/funding' } }),
    canonicalJson({ ...selected, credential: 'forbidden-extra-field' }),
    canonicalJson(selected) + '\n',
  ]) {
    const ports = createApiCreditFundingLossProviderPorts();
    assert.throws(() => ports.selectProfile(text));
    assert.throws(() => ports.selectProfile(canonicalJson(selected)));
    assert.throws(() => ports.mount(F(() => { throw Error('read entered'); }), {}));
    assert.throws(() => ports.receipt());
  }
});

function edit(input,key,change){const value=JSON.parse(input[key]);change(value);input[key]=canonicalJson(value);}
async function refused(key,change){const input=await fixture();edit(input,key,change);assert.throws(()=>capture(input),/API_CREDIT_LINUX_PROVIDER_ACCEPTANCE/);}

function refreshRequestDigests(request) {
  const { unsignedFundingEvidence, attestationId: _previous, ...identity } = request;
  request.unsignedFundingEvidenceDigest = 'sha256:' + sha256Hex(
    'zenon-x402:funding-provider-attestation-evidence-v1\0' + canonicalJson(unsignedFundingEvidence),
  );
  identity.unsignedFundingEvidenceDigest = request.unsignedFundingEvidenceDigest;
  request.attestationId = 'sha256:' + sha256Hex(
    'zenon-x402:funding-provider-attestation-id-v1\0' + canonicalJson(identity),
  );
}

export async function createLinuxObserverPreparationDataFixture({ transactionHash = 'a'.repeat(64) } = {}) {
  const scratch = '/synthetic';
  const hash = transactionHash, recordKey = 'sha256:' + 'b'.repeat(64);
  const run = JSON.parse((await fixture()).runProfile);
  const purchase = JSON.parse(run.purchaseExpectationJson);
  const resourceUrl = run.configuration.storeOptions.resourceUrl;
  const authorityRecord = canonicalJson({
    authorityRecordVersion: 1, authorityProfileId: 'zenon.provider-attestation', authorityProfileVersion: 1,
    verifierVersion: 1, providerAuthorityId: 'provider.fixture', generationId: 'generation.fixture',
    generationVersion: 1, keyId: 'test.key', algorithm: 'Ed25519',
    publicKey: Buffer.alloc(32, 1).toString('base64url'), network: 'zenon:testnet',
    chainProfile: purchase.terms.requirement.extra.zenonChain,
    observerPolicy: { policyId: 'zenon.injected-observer', policyVersion: 1, verifierVersion: 1 },
    confirmationPolicy: purchase.authorityProfile.confirmationPolicy,
    bootstrapCheckpoint: { height: 20, hash: 'a'.repeat(64) }, sourcePolicyCommitment: recordKey,
    maximumAttestationBytes: 4096, maximumCanonicalBytes: 524288, maximumInitialAgeSeconds: 300,
    maximumFutureSkewSeconds: 5, maximumValiditySeconds: 300,
  });
  const authority = parseZenonFundingProviderAttestationAuthorityRecord(authorityRecord);
  purchase.authorityProfile = authority.authorityProfile;
  const { offer, selection, terms, authorityProfile } = purchase;
  const { challenge } = captureZenonFundingResourceConfiguration({ offer, selection, resourceUrl, authorityProfile,
    deriveFundingTerms: createFixedZenonFundingPolicy({ offer, selection, terms }) });
  const target = deriveZenonFundingObserverTarget({ offer, challenge, authorityProfile, resourceUrl,
    transactionHash: hash, payer: selection.holderId });
  const { providerId: _providerId, serviceId: _serviceId, resourceId: _resourceId,
    scheme: _scheme, paymentFlow: _paymentFlow, settlement: _settlement, ...payment } = target;
  const request = {
    requestVersion: 1, requestType: 'zenon-funding-provider-attestation-request', recordKey,
    authorityRecordDigest: authority.authorityRecordDigest, keyId: authority.keyId,
    generationCommitment: authority.authorityGeneration.generationCommitment,
    audienceDigest: recordKey, observerRecordId: recordKey, targetBindingDigest: recordKey,
    candidateDigest: recordKey, inclusionAuthorizationId: recordKey,
    bootstrapCheckpoint: authority.bootstrapCheckpoint, sourcePolicyCommitment: authority.sourcePolicyCommitment,
    unsignedFundingEvidence: {
      ...payment, evidenceVersion: 1, evidenceType: 'zenon-authenticated-funding-evidence',
      authorityProfileId: authority.authorityProfileId, authorityProfileVersion: authority.authorityProfileVersion,
      verifierVersion: authority.verifierVersion, authorityRecordDigest: authority.authorityRecordDigest,
      chainProfile: authority.chainProfile, confirmationPolicy: authority.confirmationPolicy,
      inclusionEvidence: { state: 'MOMENTUM_INCLUDED', transactionHash: hash, momentumHeight: 21,
        momentumHash: 'd'.repeat(64), observedConfirmations: authority.confirmationPolicy.minimumConfirmations },
    },
  };
  refreshRequestDigests(request);
  const observerPlan = {
    version: 2, observations: [{ expectedRevision: 0, reply: '{"declared":"first"}' },
      { expectedRevision: 2, reply: '{"declared":"second"}' }],
    attestation: { observerRevision: 4, outboxRevision: 1, request, envelope: {
      envelopeVersion: 1, attestationId: request.attestationId, keyId: authority.keyId,
      issuedAt: 1_000_000, validUntil: 1_000_030, signature: 'A'.repeat(86),
    } },
  };
  const input = {
    providerProfile: canonicalJson({ funding: { observerRoot: scratch + '/observers', authorityRecord },
      serviceStore: { busyTimeoutMs: 10, maxStateBytes: 1048576 } }),
    providerActivation: canonicalJson({ argument: { observerFileName: `funding-observer-${hash}.sqlite`, recordKey } }),
    observerPreparation: canonicalJson(observerPlan) + '\n',
  };
  return { scratch, hash, recordKey, input, purchase, resourceUrl };
}

check('observer-preparation-selects-one-task-local-original-and-one-bounded-attestation', async () => {
  const { scratch, hash, recordKey, input } = await createLinuxObserverPreparationDataFixture();
  const selected = selectObserverPreparation(input, scratch, 1_000_005);
  assert.equal(selected.transactionId, 'zenontx:' + hash);
  assert.equal(selected.database.databasePath, scratch + '/observers/funding-observer-' + hash + '.sqlite');
  assert.equal(selected.database.expectedRecordKey, recordKey);
  assert.deepEqual(selected.attestationWindow, {
    issuedAtSeconds: 1_000_000, validUntilSeconds: 1_000_030,
    maximumFutureSkewSeconds: 5, maximumInitialAgeSeconds: 300,
  });
  for (const alter of [
    data => { data.observations[0].expectedRevision = 1; },
    data => { data.observations[1].expectedRevision = 0; },
    data => { data.attestation.outboxRevision = 2; },
    data => { data.observations = Array.from({ length: 5 }, (_, index) => ({ expectedRevision: index, reply: '{}' })); },
    data => { data.attestation.envelope.keyId = 'foreign'; },
    data => { data.attestation.envelope.signerPath = '/unselected'; },
    data => { data.attestation.envelope.attestationId = 'sha256:' + 'c'.repeat(64); },
    data => {
      data.attestation.request.recordKey = 'sha256:' + 'c'.repeat(64);
      refreshRequestDigests(data.attestation.request);
      data.attestation.envelope.attestationId = data.attestation.request.attestationId;
    },
  ]) {
    const changed = JSON.parse(input.observerPreparation);
    alter(changed);
    assert.throws(() => selectObserverPreparation({ ...input, observerPreparation: canonicalJson(changed) + '\n' }, scratch, 1_000_005));
  }
  assert.throws(() => selectObserverPreparation(input, '/different-scratch', 1_000_005));
  assert.throws(() => selectObserverPreparation(input, scratch, 1_000_030));
  assert.throws(() => selectObserverPreparation(input, scratch, 999_994));
});

check('observer-preparation-projects-valid-service-capacities-into-the-observer-store-range', async () => {
  const { scratch, input } = await createLinuxObserverPreparationDataFixture();
  const profile = JSON.parse(input.providerProfile);
  for (const [serviceBytes, observerBytes] of [
    [512, 4_096],
    [4_096, 4_096],
    [256 * 1024, 256 * 1024],
    [1024 * 1024, 1024 * 1024],
    [4 * 1024 * 1024, 1024 * 1024],
    [16 * 1024 * 1024, 1024 * 1024],
  ]) {
    profile.serviceStore.maxStateBytes = serviceBytes;
    const selected = selectObserverPreparation({ ...input, providerProfile: canonicalJson(profile) }, scratch, 1_000_005);
    assert.equal(selected.database.maxStateBytes, observerBytes);
    assert.equal(selected.database.busyTimeoutMs, profile.serviceStore.busyTimeoutMs);
    assert.equal(profile.serviceStore.maxStateBytes, serviceBytes);
  }
});

check('unsigned-fixture-observer-prediction-binds-the-selected-original-and-preserves-the-store-key-format', async () => {
  const { scratch, hash, input, purchase, resourceUrl } = await createLinuxObserverPreparationDataFixture();
  const profile = JSON.parse(input.providerProfile);
  const { authorityRecord } = profile.funding;
  const observerCatchUp = { maximumPageEntries: 5, maximumBackfillSpan: 8, maximumMembersPerMomentum: 4 };
  const predictionInput = { version: 1, authorityRecord, purchaseExpectationJson: canonicalJson(purchase),
    resourceUrl, transactionHash: hash, observerCatchUp };
  const expected = predictLinuxFixtureObserver(predictionInput);
  const { authorityRecordDigest } = parseZenonFundingProviderAttestationAuthorityRecord(authorityRecord);
  const legacyKeyBytes = 'zenon-x402:funding-observer-sqlite-record-v3\0' + canonicalJson({
    storeSchemaVersion: 3, observerRecordId: expected.observerRecordId,
    targetBindingDigest: expected.targetBindingDigest, authorityRecordDigest,
  });
  assert.equal(expected.recordKey, 'sha256:' + sha256Hex(legacyKeyBytes));
  assert.equal(expected.status, 'FIXTURE_OBSERVER_PREDICTED');
  assert.equal(expected.authority, 'NONE');
  assert.equal(expected.transactionId, 'zenontx:' + hash);
  assert.equal(expected.observerFileName, `funding-observer-${hash}.sqlite`);

  const preparation = JSON.parse(input.observerPreparation);
  const { request, envelope } = preparation.attestation;
  const selectedActivation = { argument: { observerFileName: expected.observerFileName, recordKey: expected.recordKey } };
  Object.assign(request, { recordKey: expected.recordKey, observerRecordId: expected.observerRecordId,
    targetBindingDigest: expected.targetBindingDigest });
  refreshRequestDigests(request);
  envelope.attestationId = request.attestationId;
  const selected = selectObserverPreparation({ ...input, providerActivation: canonicalJson(selectedActivation),
    observerPreparation: canonicalJson(preparation) + '\n' }, scratch, 1_000_005);
  assert.equal(requireFixtureObserverIdentity(selected.attestation.request, expected), undefined);

  const foreign = predictLinuxFixtureObserver({ ...predictionInput, transactionHash: 'e'.repeat(64) });
  assert.notEqual(foreign.recordKey, expected.recordKey);
  for (const field of ['recordKey', 'observerRecordId', 'targetBindingDigest']) {
    assert.throws(() => requireFixtureObserverIdentity({ ...selected.attestation.request, [field]: foreign[field] }, expected),
      /FIXTURE_OBSERVER_IDENTITY_MISMATCH/u);
  }
  assert.throws(() => predictLinuxFixtureObserver({ ...predictionInput, observerCatchUp: { ...observerCatchUp, maximumPageEntries: 65 } }));
  assert.throws(() => predictLinuxFixtureObserver({ ...predictionInput, resourceUrl: resourceUrl + '/different' }));
});

check('fixture-observer-candidate-commits-the-first-threshold-lineage-before-funding', async () => {
  const { scratch, hash, input, purchase, resourceUrl } = await createLinuxObserverPreparationDataFixture();
  const fixture = JSON.parse(input.observerPreparation);
  fixture.observations[1].expectedRevision = 3;
  fixture.attestation.observerRevision = 5;
  const selected = selectObserverPreparation({ ...input, observerPreparation: canonicalJson(fixture) + '\n' },
    scratch, 1_000_005);
  const { request } = selected.attestation;
  const options = { authorityRecord: selected.database.authorityRecord, purchase, resourceUrl,
    transactionHash: hash, observerCatchUp: { maximumPageEntries: 5, maximumBackfillSpan: 8, maximumMembersPerMomentum: 4 } };
  const inclusion = request.unsignedFundingEvidence.inclusionEvidence;
  const firstCheckpoint = { height: 22, hash: 'e'.repeat(64) };
  let previousHash = firstCheckpoint.hash;
  const laterEntries = Array.from({ length: 5 }, (_, index) => {
    const height = index + 23;
    const entry = { height, hash: height.toString(16).padStart(64, '0'), previousHash, containsOriginal: false };
    previousHash = entry.hash;
    return entry;
  });
  const steps = [
    { expectedRevision: 0, maxV1Height: 22, minV2Height: null, frontier: firstCheckpoint, confirmed: true, entries: [
      { height: 21, hash: inclusion.momentumHash, previousHash: request.bootstrapCheckpoint.hash, containsOriginal: true },
      { ...firstCheckpoint, previousHash: inclusion.momentumHash, containsOriginal: false },
    ] },
    { expectedRevision: 3, maxV1Height: 27, minV2Height: null, frontier: { height: 27, hash: previousHash },
      confirmed: true, entries: laterEntries },
  ];
  const expected = replayFixtureObserverCandidate(options, selected, steps);
  const matchedRequest = { ...request, ...expected };
  assert.equal(requireFixtureObserverCandidate(matchedRequest, expected), undefined);
  for (const key of Object.keys(expected)) {
    assert.match(expected[key], /^sha256:[a-f0-9]{64}$/u);
    assert.throws(() => requireFixtureObserverCandidate({ ...matchedRequest, [key]: 'sha256:' + 'f'.repeat(64) }, expected),
      /FIXTURE_OBSERVER_CANDIDATE_MISMATCH/u);
  }

  const changed = structuredClone(steps);
  const foreignCheckpoint = 'c'.repeat(64);
  changed[0].frontier.hash = foreignCheckpoint;
  changed[0].entries[1].hash = foreignCheckpoint;
  changed[1].entries[0].previousHash = foreignCheckpoint;
  const different = replayFixtureObserverCandidate(options, selected, changed);
  assert.equal(different.audienceDigest, expected.audienceDigest);
  assert.equal(different.inclusionAuthorizationId, expected.inclusionAuthorizationId);
  assert.notEqual(different.candidateDigest, expected.candidateDigest);
  assert.throws(() => requireFixtureObserverCandidate(matchedRequest, different), /FIXTURE_OBSERVER_CANDIDATE_MISMATCH/u);
});

check('fixture-grant-prediction-binds-the-complete-selected-attestation-to-the-purchase', async () => {
  const { scratch, input, purchase, resourceUrl } = await createLinuxObserverPreparationDataFixture();
  const selected = selectObserverPreparation(input, scratch, 1_000_005);
  const now = 1_000_005_000;
  const expected = await predictFixtureGrantIdentity(selected, purchase, resourceUrl, now);
  assert.equal(expected.authority, 'NONE');
  assert.match(expected.grantId, /^grant_[a-f0-9]{64}$/u);
  assert.match(expected.activationId, /^activation_[a-f0-9]{64}$/u);
  for (const field of ['amount', 'grantFundingCommitment', 'totalUnits', 'expiresAt']) {
    const evidence = JSON.parse(input.observerPreparation);
    const { request, envelope } = evidence.attestation;
    const original = request.unsignedFundingEvidence[field];
    request.unsignedFundingEvidence[field] = typeof original === 'number' ? original + 1
      : field === 'amount' ? '999' : 'sha256:' + 'f'.repeat(64);
    refreshRequestDigests(request);
    envelope.attestationId = request.attestationId;
    const changed = selectObserverPreparation({ ...input, observerPreparation: canonicalJson(evidence) + '\n' }, scratch, 1_000_005);
    await assert.rejects(predictFixtureGrantIdentity(changed, purchase, resourceUrl, now));
  }
});

check('fixture-grant-prediction-works-before-signing-and-rejects-stale-or-foreign-purchases', async () => {
  const { input, purchase, resourceUrl } = await createLinuxObserverPreparationDataFixture();
  const { request } = JSON.parse(input.observerPreparation).attestation;
  const { authorityRecord } = JSON.parse(input.providerProfile).funding;
  const planned = { version: 1, authorityRecord, purchaseExpectationJson: canonicalJson(purchase), resourceUrl, request };
  const now = 1_000_005_000;
  const first = await predictLinuxFixtureGrant(planned, now);
  assert.deepEqual(Object.keys(first).sort(), ['activationId', 'authority', 'grantId', 'status', 'transactionId', 'version']);
  assert.equal(first.transactionId, request.unsignedFundingEvidence.transactionId);
  assert.equal(first.status, 'FIXTURE_GRANT_PREDICTED');
  assert.equal(first.grantId, 'grant_6d410af3f81bfb4557828dd2223a0467c03bd2e481abeab9d5eb85f48940accc');
  assert.equal(first.authority, 'NONE');
  assert.deepEqual(await predictLinuxFixtureGrant(planned, now + 1_000), first);
  await assert.rejects(predictLinuxFixtureGrant(planned, purchase.terms.expiresAt));
  await assert.rejects(predictLinuxFixtureGrant({ ...planned, resourceUrl: resourceUrl + '/different' }, now));

  const differentInclusion = structuredClone(request);
  differentInclusion.unsignedFundingEvidence.inclusionEvidence.momentumHash = 'e'.repeat(64);
  refreshRequestDigests(differentInclusion);
  const second = await predictLinuxFixtureGrant({ ...planned, request: differentInclusion }, now);
  assert.equal(second.transactionId, first.transactionId);
  assert.notEqual(second.activationId, first.activationId);
  assert.notEqual(second.grantId, first.grantId);
});

check('unsigned-fixture-prediction-matches-the-independently-retained-buyer-original', async () => {
  const now = 1_000_005_000;
  const { purchase: seedPurchase } = await createLinuxObserverPreparationDataFixture();
  const { input: buyer } = await createApiCreditLinuxProviderDataFixture({ authorityProfile: seedPurchase.authorityProfile });
  const commit = JSON.parse(buyer.commands.split('\n')[1]);
  const { originalFunding } = JSON.parse(commit.input.originalGrantQueryProfile);
  const { input, resourceUrl } = await createLinuxObserverPreparationDataFixture({
    transactionHash: commit.input.expectedPins.binding.paymentHash,
  });
  const { request } = JSON.parse(input.observerPreparation).attestation;
  const { authorityRecord } = JSON.parse(input.providerProfile).funding;
  const { purchaseExpectationJson } = JSON.parse(buyer.runProfile);
  const planInput = { version: 2, authorityRecord, purchaseExpectationJson, resourceUrl, request, originalFunding };

  const legacy = await predictLinuxFixtureGrant({ version: 1, authorityRecord, purchaseExpectationJson, resourceUrl, request }, now);
  const matched = await predictLinuxFixtureGrant(planInput, now);
  assert.deepEqual(matched, { ...legacy, version: 2, status: 'FIXTURE_ORIGINAL_FUNDING_MATCHED' });
  assert.equal(matched.authority, 'NONE');
  assert.equal(matched.transactionId, originalFunding.transactionId);
  assert.equal(Object.hasOwn(matched, 'serviceProofsVerified'), false);

  for (const mismatch of [
    { transactionId: 'zenontx:' + 'f'.repeat(64) },
    { amount: String(BigInt(originalFunding.amount) + 1n) },
    { offerVersion: originalFunding.offerVersion + 1 },
    { paymentIntentDigest: 'sha256:' + 'f'.repeat(64) },
    { grantFundingCommitment: 'sha256:' + 'f'.repeat(64) },
  ]) {
    await assert.rejects(predictLinuxFixtureGrant({ ...planInput, originalFunding: { ...originalFunding, ...mismatch } }, now),
      /FIXTURE_ORIGINAL_GRANT_MISMATCH/u);
  }
  await assert.rejects(predictLinuxFixtureGrant({ ...planInput, originalFunding: undefined }, now));
  await assert.rejects(predictLinuxFixtureGrant({ ...planInput, version: 1 }, now), /FIXTURE_GRANT_INPUT/u);
});

check('fixture-proof-selection-binds-every-original-and-the-separate-grant-read', async () => {
  const input = await fixture();
  capture(input);
  const commands = input.commands.trimEnd().split('\n').map(JSON.parse);
  const purchase = JSON.parse(JSON.parse(input.runProfile).purchaseExpectationJson);
  const commitment = purchase.selection.capabilityCommitment;
  const { service, originalFunding, originalGrantQuery } = captureLinuxFixtureProofInputs(commands, commitment);
  assert.equal(service.length, 100);
  assert.equal(new Set(service.map(({ request }) => request.requestId)).size, 100);
  for (const [index, candidate] of service.entries()) {
    const original = commands[4 + index].input;
    assert.deepEqual(candidate.grant, { grantId: commands[3].input.selectedGrantId, capabilityCommitment: commitment });
    assert.equal(JSON.stringify(candidate.request), original.originalRequestJson);
    assert.equal(candidate.proof.requestId, original.requestId);
    assert.equal('ServiceCredit ' + Buffer.from(JSON.stringify(candidate.proof)).toString('base64url'), original.authorizationHeader);
  }
  const profile = JSON.parse(commands[1].input.originalGrantQueryProfile);
  assert.deepEqual(originalFunding, profile.originalFunding);
  assert.equal(originalGrantQuery.request.routeId, 'original-funding-grant-read-v1');
  assert.equal(originalGrantQuery.request.canonicalBodyDigest, profile.query.expectedQueryDigest);
  assert.equal(originalGrantQuery.grant.capabilityCommitment, commitment);
  assert.notEqual(originalGrantQuery.grant.grantId, service[0].grant.grantId);
  assert.deepEqual(originalGrantQuery.proof, profile.query.proof);
  assert.throws(() => captureLinuxFixtureProofInputs(commands, 'sha256:' + '0'.repeat(64)),
    /FIXTURE_QUERY_COMMITMENT_MISMATCH/u);
});

check('predicted-grant-is-discoverable-only-by-the-exact-original-funding-identity', async () => {
  const { scratch, input, purchase, resourceUrl } = await createLinuxObserverPreparationDataFixture();
  const selected = selectObserverPreparation(input, scratch, 1_000_005);
  const now = 1_000_005_000;
  const provider = await createApiCreditLinuxProviderDataFixture({ authorityProfile: purchase.authorityProfile });
  capture(provider.input);
  const commands = provider.input.commands.trimEnd().split('\n').map(JSON.parse);
  const { originalFunding } = captureLinuxFixtureProofInputs(commands, purchase.selection.capabilityCommitment);
  const original = { ...originalFunding, transactionId: selected.transactionId };
  const prediction = await predictFixtureGrantIdentity(selected, purchase, resourceUrl, now);
  assert.deepEqual(await predictFixtureGrantIdentity(selected, purchase, resourceUrl, now, { originalFunding: original }), prediction);

  const mismatches = {
    transactionId: originalFunding.transactionId,
    offerId: original.offerId + '.different',
    offerVersion: original.offerVersion + 1,
    chainProfile: { ...original.chainProfile, genesisMomentumHash: '2'.repeat(64) },
    capabilityCommitment: 'sha256:' + '3'.repeat(64),
    paymentIntentDigest: 'sha256:' + '4'.repeat(64),
    grantFundingCommitment: 'sha256:' + '5'.repeat(64),
  };
  for (const [field, value] of Object.entries(mismatches)) {
    await assert.rejects(predictFixtureGrantIdentity(selected, purchase, resourceUrl, now,
      { originalFunding: { ...original, [field]: value } }),
      /FIXTURE_ORIGINAL_GRANT_MISMATCH/u, field);
  }
});

check('provider-byte-capacity-includes-full-width-execution-clocks-and-revision', async () => {
  const { scratch, input, purchase, resourceUrl } = await createLinuxObserverPreparationDataFixture();
  const selected = selectObserverPreparation(input, scratch, 1_000_005);
  const now = 1_000_005_000;
  const provider = await createApiCreditLinuxProviderDataFixture({ authorityProfile: purchase.authorityProfile });
  capture(provider.input);
  const { grantId } = await predictFixtureGrantIdentity(selected, purchase, resourceUrl, now);
  const commands = provider.input.commands.trimEnd().split('\n').map(JSON.parse);
  const { originalFunding, service: requests } = captureLinuxFixtureProofInputs(commands, purchase.selection.capabilityCommitment);
  const { service, executionSetup, serviceStore } = JSON.parse(provider.input.providerProfile);
  const work = { originalFunding: { ...originalFunding, transactionId: selected.transactionId },
    workload: { service, executionSetup, serviceStore, requests: requests.map(({ request }) => ({ ...request, grantId })) } };
  const predicted = await predictFixtureGrantIdentity(selected, purchase, resourceUrl, now, work);
  assert.equal(predicted.grantId, grantId);
  assert.ok(predicted.minimumProviderStateBytes > 65_536);
  assert.ok(predicted.minimumProviderStateBytes <= serviceStore.maxStateBytes);
  serviceStore.maxStateBytes = predicted.minimumProviderStateBytes;
  assert.deepEqual(await predictFixtureGrantIdentity(selected, purchase, resourceUrl, now, work), predicted);
  serviceStore.maxStateBytes -= 1;
  await assert.rejects(predictFixtureGrantIdentity(selected, purchase, resourceUrl, now, work), /FIXTURE_PROVIDER_STATE_CAPACITY/u);
  // The former zero-start, zero-revision projection admitted this exact cap.
  serviceStore.maxStateBytes = 166_431;
  await assert.rejects(predictFixtureGrantIdentity(selected, purchase, resourceUrl, now, work), /FIXTURE_PROVIDER_STATE_CAPACITY/u);
});

check('structurally-valid-placeholder-proofs-are-refused-by-the-fixed-verifier', async () => {
  const input = await fixture();
  capture(input);
  const commands = input.commands.trimEnd().split('\n').map(JSON.parse);
  const purchase = JSON.parse(JSON.parse(input.runProfile).purchaseExpectationJson);
  const { service, originalGrantQuery } = captureLinuxFixtureProofInputs(commands, purchase.selection.capabilityCommitment);
  for (const candidate of [originalGrantQuery, service[0], service.at(-1)]) {
    assert.throws(() => verifyServiceCreditCapability(candidate), /SERVICE_CREDIT_CAPABILITY_REJECTED/u);
  }
});

check('observer-preparation-commits-the-preselected-envelope-once-and-closes-before-ready', async () => {
  const { scratch, input } = await createLinuxObserverPreparationDataFixture();
  const selected = selectObserverPreparation(input, scratch, 1_000_005);
  const { momentumHeight, observedConfirmations } = selected.attestation.request.unsignedFundingEvidence.inclusionEvidence;
  const threshold = { height: momentumHeight + observedConfirmations - 1, hash: 'e'.repeat(64) };
  assert.equal(observedConfirmations, 2);
  const laterTip = { height: momentumHeight + 6, hash: 'f'.repeat(64) };
  for (const outcome of ['clean', 'foreign', 'not-prepared', 'wrong-attestation', 'refused-envelope', 'close-unknown',
    'spv-later-tip', 'spv-wrong-hash', 'spv-missing-threshold', 'spv-early-tip',
    'spv-stopped-at-threshold', 'spv-changed-confirmations']) {
    const trace = [];
    let step = 0;
    const checkpoint = outcome === 'spv-stopped-at-threshold' ? threshold
      : outcome === 'spv-wrong-hash' ? { ...laterTip, hash: 'c'.repeat(64) } : laterTip;
    const store = {
      load() {
        return { recordKey: selected.database.expectedRecordKey, state: {
          target: { transactionId: outcome === 'foreign' ? 'foreign' : selected.transactionId },
          revision: step === 0 ? 0 : 4,
          checkpoint,
          firstThreshold: step === 0 || outcome === 'spv-missing-threshold' ? null
            : { checkpoint: threshold, confirmations: observedConfirmations + Number(outcome === 'spv-changed-confirmations') },
        }, outbox: { status: step === 0 || outcome === 'not-prepared' ? 'NONE' : 'PREPARED',
          revision: 1 } };
      },
      peekPreparedAttestation() {
        trace.push('peek');
        const request = selected.attestation.request;
        return outcome === 'wrong-attestation' ? { ...request, audienceDigest: 'foreign' } : request;
      },
      commitAuthenticatedEnvelope(input) {
        trace.push('commit');
        assert.deepEqual(input, { expectedObserverRevision: 4, expectedOutboxRevision: 1,
          attestationId: selected.attestation.envelope.attestationId, envelope: selected.attestation.envelope,
          nowEpochSeconds: 1_000_005 });
        return { disposition: outcome === 'refused-envelope' ? 'EQUIVOCATED' : 'READY' };
      },
      close() { trace.push('close'); if (outcome === 'close-unknown') throw Error('declared close uncertainty'); },
    };
    const ports = {
      open(options) { trace.push('open'); assert.equal(options, selected.database); return store; },
      createProducer(configuration) {
        assert.equal(configuration.fundingObserverStore, store);
        return { apply(input) {
          assert.equal(input.expectedRevision, selected.observations[step].expectedRevision);
          assert.equal(input.reply, selected.observations[step].reply);
          assert.equal(input.sourceBinding, selected.sourceBinding);
          trace.push('apply'); step++;
          return { status: 'APPLIED' };
        } };
      },
      check() {},
      nowEpochSeconds: () => 1_000_005,
      spvVerificationTip: outcome === 'spv-early-tip' ? { ...threshold, height: threshold.height - 1 }
        : outcome.startsWith('spv-') ? laterTip : null,
    };
    if (outcome === 'clean') assert.deepEqual(prepareSelectedObserver(selected, ports),
      { version: 1, status: 'RETAINED_OBSERVER_READY', authority: 'NONE' });
    else if (outcome === 'spv-later-tip') assert.deepEqual(prepareSelectedObserver(selected, ports),
      { version: 2, status: 'RETAINED_OBSERVER_READY', authority: 'NONE', spvTipMatched: true });
    else assert.throws(() => prepareSelectedObserver(selected, ports));
    if (outcome === 'spv-early-tip') {
      assert.deepEqual(trace, []);
      continue;
    }
    assert.deepEqual(trace, ['open',
      ...(outcome === 'foreign' ? [] : ['apply', 'apply']),
      ...(['foreign', 'not-prepared'].includes(outcome) ? [] : ['peek']),
      ...(['foreign', 'not-prepared', 'wrong-attestation', 'spv-wrong-hash', 'spv-missing-threshold',
        'spv-stopped-at-threshold', 'spv-changed-confirmations']
        .includes(outcome) ? [] : ['commit']), 'close']);
  }
});

check('linux-provider-selection-binds-the-same-ten-independent-text-inputs',async()=>{
  const input=await fixture(),s=capture(input).summary;assert.equal(s.version,5);assert.equal(s.status,'PREFLIGHT_PASS');
  assert.equal(Object.keys(s.inputPins).length,10);assert.equal(s.commandFrames,106);assert.equal(s.distinctRequests,100);
  assert.equal(s.providerProcesses,1);assert.equal(s.journalSetupProcesses,1);assert.equal(s.providerActivationCommands,1);
  assert.equal(s.afterBuyerReply,2);assert.equal(s.providerBeforeCredential,true);assert.equal(s.providerClosedBeforeLedgerProbe,true);
  assert.ok(Buffer.byteLength(JSON.stringify(s)+'\n')<=8192);
});
check('linux-provider-keeps-the-existing-signer-and-budget-observation-bindings',async()=>{
  const token=capture(await fixture());assert.equal(signer(token).summary.version,4);
  assert.equal(token.summary.signerSelectionDigest,signer(token).summary.selectionDigest);
  assert.equal(token.summary.budgetSelectionDigest,signer(token).summary.budgetSelectionDigest);
  assert.notEqual(token.summary.selectionDigest,token.summary.signerSelectionDigest);
});
check('linux-provider-ledger-probe-retains-the-exact-preflight-execution-selection', async () => {
  const input = await fixture(), provider = capture(input);
  const envelope = { version: 1, maximumOpenMs: 12000, selection: input };
  assert.equal(ledgerProbe(envelope).selection.summary.selectionDigest, provider.summary.signerSelectionDigest);
  assert.equal(ledgerProbe(envelope).maximumOpenMs, 12000);

  const changed = { ...input };
  edit(changed, 'providerProfile', profile => { profile.service.selectedDurationMs++; });
  const different = ledgerProbe({ ...envelope, selection: changed }).selection.summary;
  assert.notEqual(different.selectionDigest, provider.summary.signerSelectionDigest);
  assert.notEqual(different.budgetSelectionDigest, provider.summary.budgetSelectionDigest);

  const missing = { ...input };
  delete missing.providerProfile;
  assert.throws(() => ledgerProbe({ ...envelope, selection: missing }), /API_CREDIT_LINUX_PROVIDER_ACCEPTANCE/u);
});
check('handoff-refusal keeps the exact stopped payer original without service records', async () => {
  const input = await fixture();
  const envelope = { version: 1, maximumOpenMs: 12000, selection: input };
  const { originalPayment } = JSON.parse(input.commands.split('\n')[3]).input;
  const { serializedCheckpoint, expectedPins, resourceUrl } = originalPayment;
  const { originalBytes } = restoreOriginalPaymentCheckpoint(serializedCheckpoint, expectedPins);
  const payer = JSON.parse(input.recoveryProfile).payerOptions;
  const receipt = F({ status: 'BOUND', revision: 3, ambiguityLatched: false, serializedCheckpoint,
    challengeHeader: originalBytes.paymentRequirements, paymentHeader: originalBytes.paymentPayload, serviceRecordsAbsent: true });
  const token = () => ledgerProbe(envelope, true).provider;
  const refusal = ledgerProbe(envelope, true);
  assert.equal(refusal.maximumOpenMs, 12000);
  assert.throws(() => ledgerProbe({ ...envelope, maximumOpenMs: 0 }, true));
  assert.throws(() => ledgerProbe({ ...envelope, selection: { providerProfile: input.providerProfile } }, true));
  assert.equal(refusal.selection.options.databasePath, JSON.parse(input.providerProfile).serviceStore.databasePath);
  let reads = 0, checks = 0;
  const guard = F(() => { checks++; });
  const reader = F(options => {
    reads++;
    assert.deepEqual(options, { databasePath: payer.databasePath, allowedRoot: payer.allowedRoot,
      custodyPolicy: payer.custodyPolicy, resourceUrl });
    return receipt;
  });
  assert.deepEqual(readRefusedPayer(refusal.provider, reader, guard), {
    status: 'HANDOFF_REFUSAL_PAYER_FUNDING_MATCHED', localStatus: 'BOUND', revision: 3,
    paymentHash: expectedPins.binding.paymentHash, fundingCheckpointSha256: sha256Hex(serializedCheckpoint),
    serviceRecordsAbsent: true, ambiguityLatched: false, storeCloseObserved: true, authority: 'NONE',
  });
  assert.throws(() => readRefusedPayer(refusal.provider, reader, guard));
  assert.deepEqual({ reads, checks }, { reads: 1, checks: 2 });
  for (const changed of [
    { status: 'OUTCOME_UNKNOWN', ambiguityLatched: true },
    { ambiguityLatched: true },
    { revision: 5 },
    { serviceRecordsAbsent: false },
    { serializedCheckpoint: 'different' },
    { challengeHeader: 'different' },
    { paymentHeader: 'different' },
  ]) assert.throws(() => readRefusedPayer(token(), F(() => F({ ...receipt, ...changed })), guard));
  assert.throws(() => readRefusedPayer(token(), F(() => { throw Error('declared close failure'); }), guard),
    /declared close failure/u);
  let deadlineChecks = 0;
  assert.throws(() => readRefusedPayer(token(), reader, F(() => {
    if (++deadlineChecks === 2) throw Error('expired before admitting receipt');
  })), /expired before admitting receipt/u);
});
check('funding ACK loss keeps revision three ambiguous and matches the exact payer bytes', async () => {
  const input = await fixture();
  const token = () => ledgerProbe({ version: 1, maximumOpenMs: 12000, selection: input }, true).provider;
  const { serializedCheckpoint, expectedPins } = JSON.parse(input.commands.split('\n')[3]).input.originalPayment;
  const { originalBytes } = restoreOriginalPaymentCheckpoint(serializedCheckpoint, expectedPins);
  const receipt = F({ status: 'OUTCOME_UNKNOWN', revision: 3, ambiguityLatched: true, serializedCheckpoint,
    challengeHeader: originalBytes.paymentRequirements, paymentHeader: originalBytes.paymentPayload, serviceRecordsAbsent: true });
  const selection = token(), trace = [];
  const guard = F(() => { trace.push('guard'); });
  const read = F(() => { trace.push('read'); return receipt; });
  assert.deepEqual(readUncertainPayer(selection, read, guard), {
    status: 'FUNDING_ACK_LOSS_PAYER_ORIGINAL_MATCHED', localStatus: 'OUTCOME_UNKNOWN', revision: 3,
    paymentHash: expectedPins.binding.paymentHash, fundingCheckpointSha256: sha256Hex(serializedCheckpoint),
    serviceRecordsAbsent: true, ambiguityLatched: true, storeCloseObserved: true, authority: 'NONE',
  });
  assert.throws(() => readUncertainPayer(selection, read, guard), { stage: 'FUNDING_ACK_LOSS_PAYER' });
  assert.throws(() => readRefusedPayer(selection, read, guard), { stage: 'REFUSAL_PAYER' });
  assert.deepEqual(trace, ['guard', 'read', 'guard']);
  for (const changed of [
    { status: 'BOUND', ambiguityLatched: false },
    { status: 'ATTEMPT_FENCED', revision: 2 },
    { ambiguityLatched: false },
    { revision: 4 },
    { serviceRecordsAbsent: false },
    { serializedCheckpoint: serializedCheckpoint + ' ' },
    { paymentHeader: 'different' },
  ]) {
    assert.throws(() => readUncertainPayer(token(), F(() => F({ ...receipt, ...changed })), F(() => {})));
  }
});
check('linux-provider-intake-probe-requires-the-same-original-and-settled-history', async () => {
  const input = await fixture(), provider = capture(input);
  const profile = JSON.parse(input.providerProfile);
  const { originalPayment } = JSON.parse(input.commands.split('\n')[3]).input;
  const checkpoint = restoreOriginalPaymentCheckpoint(originalPayment.serializedCheckpoint, originalPayment.expectedPins);
  const originalHeader = checkpoint.originalBytes.paymentPayload;
  const transactionHash = checkpoint.binding.paymentHash;
  const requirements = JSON.parse(Buffer.from(checkpoint.originalBytes.paymentRequirements, 'base64'));
  const issuedHeader = Buffer.from(canonicalJson(requirements)).toString('base64');
  assert.notEqual(issuedHeader, checkpoint.originalBytes.paymentRequirements);
  const { resourceUrl, selection } = profile.funding;
  const issuedFrame = { status: 402, paymentRequiredHeader: issuedHeader, body: 'Payment Required' };
  const context = captureOfficialFundingPostCustodyContext({
    issuedFrame, resourceUrl, serviceSelection: selection, maximumPendingReconciliations: 2,
  });
  const bound = Object.freeze(Object.assign(Object.create(null), {
    status: 'BOUND', transactionHash, observerRecordKey: 'sha256:' + '2'.repeat(64),
    observerFileName: 'funding-observer-' + transactionHash + '.sqlite',
  }));
  const entered = createOfficialFundingPostEnteredRecord(context, originalHeader, bound);
  const settle = raw => createOfficialFundingPostOutcomeRecord(raw, {
    phase: 'INTAKE_BOUND_OFFICIAL_SETTLED', intake: bound, transactionHash,
    official: { type: 'settled', settlement: { success: true, transaction: transactionHash, network: requirements.accepts[0].network } },
    acknowledgementDomainsIndependent: true, authority: 'NONE', grantActivation: 'NOT_ESTABLISHED', serviceDelivery: 'NOT_ESTABLISHED',
  });
  const outcome = settle(entered);
  const row = { status: 'BOUND', issue: { resourceUrl, selection, frame: issuedFrame }, binding: { transactionHash } };
  const read = (snapshot, handoffRefusal = false) => readIntake(provider, options => {
    assert.deepEqual(options, profile.intakeStore);
    return snapshot;
  }, handoffRefusal);
  const result = read({ rows: [row], outcome });
  assert.equal(result.originals, 1);
  assert.equal(result.purchaseRequirementsSha256, checkpoint.digests.paymentRequirements);
  assert.equal(result.paymentPayloadSha256, checkpoint.digests.paymentPayload);
  assert.equal(result.officialRecordSha256, sha256Hex(outcome));
  assert.equal(result.transactionHash, transactionHash);
  assert.equal(read({ rows: [row], outcome }, true).officialPhase, 'SETTLED');
  const pendingResult = { phase: 'INTAKE_BOUND_OFFICIAL_PENDING', intake: bound, transactionHash,
    official: { type: 'payment-error', response: { status: 402, body: 'pending', headers: {} } },
    acknowledgementDomainsIndependent: true, authority: 'NONE', grantActivation: 'NOT_ESTABLISHED', serviceDelivery: 'NOT_ESTABLISHED' };
  const pending = createOfficialFundingPostOutcomeRecord(entered, pendingResult);
  assert.equal(read({ rows: [row], outcome: pending }, true).officialPhase, 'PENDING');
  assert.throws(() => read({ rows: [row], outcome: pending }));
  const attemptedObservation = createOfficialFundingPostObservationRecord(pending);
  assert.throws(() => read({ rows: [row], outcome: attemptedObservation }, true));
  const settledAfterObservation = settle(attemptedObservation);
  assert.throws(() => read({ rows: [row], outcome: settledAfterObservation }, true));
  assert.throws(() => readIntake(provider, () => { throw Error('declared close failed'); }), /declared close failed/u);
  const reencodedHeader = Buffer.from(canonicalJson(JSON.parse(Buffer.from(originalHeader, 'base64')))).toString('base64');
  assert.notEqual(reencodedHeader, originalHeader);
  for (const candidate of [
    { rows: [], outcome },
    { rows: [row, row], outcome },
    { rows: [row], outcome: null },
    { rows: [row], outcome: entered },
    { rows: [row], outcome: settle(createOfficialFundingPostEnteredRecord(context, reencodedHeader, bound)) },
    { rows: [{ ...row, binding: { transactionHash: 'a'.repeat(64) } }], outcome },
    { rows: [{ ...row, issue: { ...row.issue, frame: { ...issuedFrame, paymentRequiredHeader: originalHeader } } }], outcome },
  ]) assert.throws(() => read(candidate));
});
check('linux-provider-start-and-close-frames-match-the-existing-control-protocol',async()=>{
  const p=plan(capture(await fixture()));assert.deepEqual(JSON.parse(p.startupReply),{version:1,id:'startup',operation:'START',outcome:'RETURNED',result:{status:'LISTENING'}});
  assert.deepEqual(JSON.parse(p.closeCommand),{version:1,id:'acceptance-close',operation:'CLOSE',argument:null});
  assert.deepEqual(JSON.parse(p.closeReply),{version:1,id:'acceptance-close',operation:'CLOSE',outcome:'RETURNED',result:{status:'CLOSED'}});
});
check('linux-provider-control-limits-must-fit-the-complete-start-activate-close-transcript', async () => {
  const input = await fixture();
  const expected = plan(capture(input));
  const { activationCommand, closeCommand, startupReply, activationReply, closeReply } = expected;
  const limits = {
    maxCommands: 2,
    maxInputBytes: Buffer.byteLength(activationCommand + closeCommand),
    maxOutputBytes: Buffer.byteLength(startupReply + activationReply + closeReply),
    maxLineBytes: Math.max(...[activationCommand, closeCommand, startupReply, activationReply, closeReply]
      .map(frame => Buffer.byteLength(frame.slice(0, -1)))),
  };
  const withLimits = selected => {
    const value = { ...input };
    edit(value, 'providerProfile', profile => Object.assign(profile.control, selected));
    return value;
  };
  assert.deepEqual(plan(capture(withLimits(limits))), expected);
  for (const name of Object.keys(limits)) {
    const reduced = { ...limits, [name]: limits[name] - 1 };
    assert.throws(() => capture(withLimits(reduced)), error => error.stage === 'PROVIDER_CONTROL_LIMITS', name);
  }
});
check('linux-provider-explicit-journal-initialization-retains-no-authority-or-release-claim',async()=>{
  const p=plan(capture(await fixture())),v=JSON.parse(p.journalReply);
  assert.equal(v.status,'INITIALIZED');assert.equal(v.exitCode,0);assert.equal(v.records,0);assert.equal(v.revision,0);
  assert.equal(v.authority,'NONE');assert.equal(v.physicalRelease,'NOT_ESTABLISHED');assert.equal(v.nativeAcceptance,'NOT_ESTABLISHED');
});
check('linux-provider-activate-ack-is-selected-before-output-and-matches-the-original-grant',async()=>{
  const input=await fixture(),token=capture(input),p=plan(token),commands=input.commands.trimEnd().split('\n').map(JSON.parse),v=JSON.parse(p.activationReply);
  assert.equal(p.activationCommand,input.providerActivation+'\n');assert.equal(v.operation,'ACTIVATE');assert.equal(v.id,'acceptance-activate');
  assert.equal(v.result.status,'ADMITTED');assert.equal(v.result.grantId,commands[3].input.selectedGrantId);
  assert.equal(v.result.transactionHash,commands[1].input.expectedPins.binding.paymentHash);
  assert.equal(v.result.activation,'EXPLICIT_LOCAL_OPERATOR');assert.equal(v.result.authority,'NONE');
  assert.equal(token.summary.fundingAcknowledgementCreatesGrantAuthority,false);
});
check('linux-provider-declared-observer-key-is-bound-but-not-authenticated-by-data-preflight',async()=>{
  const a=await fixture(),b={...a};edit(b,'providerActivation',v=>v.argument.recordKey='sha256:'+'c'.repeat(64));
  const x=capture(a),y=capture(b);assert.notEqual(x.summary.selectionDigest,y.summary.selectionDigest);
  assert.equal(x.summary.observerAuthentication,'NOT_ESTABLISHED');assert.equal(y.summary.observerAuthentication,'NOT_ESTABLISHED');
  assert.equal(plan(x).activationReply,plan(y).activationReply);
});
check('linux-provider-summary-does-not-expose-private-originals-command-frames-or-paths',async()=>{
  const input=await fixture(),text=JSON.stringify(capture(input).summary),commands=input.commands.trimEnd().split('\n').map(JSON.parse);
  for(const value of ['/synthetic/',commands[3].input.originalPayment.serializedCheckpoint,JSON.parse(input.providerActivation).argument.recordKey,
    JSON.parse(input.providerJournalProfile).journal.directory,'ServiceCredit '])assert.equal(text.includes(value),false);
});
check('linux-provider-frozen-plan-and-internal-token-cannot-be-forged',async()=>{
  const t=capture(await fixture());assert.equal(Object.isFrozen(plan(t)),true);assert.equal(Object.isFrozen(t.summary.providerReplyPins),true);
  assert.throws(()=>plan(F({...t})));assert.throws(()=>signer(F({...t})));assert.throws(()=>plan(t,{}));
});
check('linux-provider-selection-refuses-extra-input-accessors-and-proxies-without-hooks',async()=>{
  const input=await fixture();let hooks=0;const getter={...input};Object.defineProperty(getter,'providerProfile',{enumerable:true,get(){hooks++;return input.providerProfile;}});
  assert.throws(()=>capture(getter));assert.throws(()=>capture({...input,key:'unselected'}));
  assert.throws(()=>capture(new Proxy({},{ownKeys(){hooks++;return [];}})));assert.equal(hooks,0);
});
check('linux-provider-profile-is-explicit-v3-fresh-and-journal-only',async()=>{
  await refused('providerProfile',v=>{v.providerBootstrapVersion=2;delete v.executionSetup;});
  await refused('providerProfile',v=>{v.applicationMode='RECORDED';v.recovery={boundRowDigest:'sha256:'+'b'.repeat(64),outcomeRecordDigest:'sha256:'+'c'.repeat(64)};});
  await refused('providerProfile',v=>v.funding.pendingObservationMode='ORIGINAL_RPC');
});
check('linux-provider-offer-and-funding-terms-must-equal-the-independent-purchase',async()=>{
  await refused('providerProfile',v=>v.offer.providerId='foreign.provider');
  await refused('providerProfile',v=>v.funding.terms.totalUnits=101);
  await refused('providerProfile',v=>v.funding.selection.capabilityCommitment='sha256:'+'f'.repeat(64));
});
check('linux-provider-rejects-a-different-product-or-cost-policy',async()=>{
  await refused('providerProfile',v=>v.service.productId='another-product');
  await refused('providerProfile',v=>v.offer.costPolicyId='fixed.synthetic');
});
check('linux-provider-service-store-file-root-and-all-limits-must-match-the-ledger-probe',async()=>{
  await refused('providerProfile',v=>v.serviceStore.databasePath=v.serviceStore.allowedRoot+'/foreign.sqlite');
  await refused('providerProfile',v=>{v.serviceStore.allowedRoot='/other';v.serviceStore.databasePath='/other/backend.sqlite';});
  await refused('providerProfile',v=>v.serviceStore.maxRequests=101);
});
check('linux-provider-intake-cannot-alias-the-payer-or-spending-database',async()=>{
  const input=await fixture(),run=JSON.parse(input.runProfile);
  for(const [databasePath,allowedRoot]of [[run.configuration.storeOptions.databasePath,run.configuration.storeOptions.allowedRoot],
    [run.spendingFile.storageProfile.databasePath,run.spendingFile.allowedRoot]]){
    const v={...input};edit(v,'providerProfile',p=>{p.intakeStore.databasePath=databasePath;p.intakeStore.allowedRoot=allowedRoot;});assert.throws(()=>capture(v));
  }
});
check('linux-provider-https-origin-bind-port-and-original-funding-url-are-fixed',async()=>{
  await refused('providerProfile',v=>{v.transport.origin='https://other.invalid';v.funding.resourceUrl='https://other.invalid/funding';});
  await refused('providerProfile',v=>v.transport.bind.host='0.0.0.0');await refused('providerProfile',v=>v.transport.bind.port=4444);
});
check('linux-provider-request-limits-cover-the-ready-grant-query-and-original-funding-header', async () => {
  const input = await fixture();
  const { origin } = JSON.parse(input.providerProfile).transport;
  const commit = JSON.parse(input.commands.split('\n')[1]).input;
  const { serializedCheckpoint, expectedPins } = JSON.parse(commit.originalGrantQueryProfile).originalPayment;
  const { originalBytes } = restoreOriginalPaymentCheckpoint(serializedCheckpoint, expectedPins);
  const paidHeaders = Buffer.byteLength(
    `Host: ${new URL(origin).host}\r\nConnection: close\r\nContent-Length: 0\r\n`
    + `PAYMENT-SIGNATURE: ${originalBytes.paymentPayload}\r\n\r\n`,
  );
  const withLimits = (maxHeaderCount, maxHeaderBytes) => {
    const selected = { ...input };
    edit(selected, 'providerProfile', v => Object.assign(v.transport.limits, { maxHeaderCount, maxHeaderBytes }));
    return selected;
  };
  const refusedWire = error => error.stage === 'PROVIDER_WIRE_LIMITS';
  assert.throws(() => capture(withLimits(4, 16384)), refusedWire);
  assert.throws(() => capture(withLimits(5, paidHeaders - 1)), refusedWire);
  assert.equal(capture(withLimits(5, paidHeaders)).summary.status, 'PREFLIGHT_PASS');
});
check('linux-provider-rpc-selection-refuses-external-hosts-credentials-paths-and-query',async()=>{
  for(const rpcUrl of ['wss://other.invalid/','ws://0.0.0.0:35997/','ws://127.0.0.1:35997/path','ws://127.0.0.1:35997/?changed',
    'ws://user@127.0.0.1:35997/'])await refused('providerProfile',v=>v.chain.rpcUrl=rpcUrl);
});
check('linux-provider-journal-selection-cannot-change-directory-or-selected-device',async()=>{
  await refused('providerJournalProfile',v=>v.journal.directory=v.journal.allowedRoot+'/foreign');
  await refused('providerJournalProfile',v=>v.expectedDevice='999');
});
check('linux-provider-activation-rejects-another-command-id-operation-or-observer-file',async()=>{
  await refused('providerActivation',v=>v.id='other');
  await refused('providerActivation',v=>{v.operation='RESUME';v.argument=null;});
  await refused('providerActivation',v=>v.argument.observerFileName='funding-observer-'+'f'.repeat(64)+'.sqlite');
});
check('linux-provider-activation-rejects-traversal-and-incomplete-original-key',async()=>{
  await refused('providerActivation',v=>v.argument.observerFileName='../funding.sqlite');
  await refused('providerActivation',v=>v.argument.recordKey='not-a-record-key');
});
check('linux-provider-added-inputs-refuse-noncanonical-or-oversized-frames',async()=>{
  const input=await fixture();for(const key of ['providerProfile','providerJournalProfile','providerActivation']){
    assert.throws(()=>capture({...input,[key]:input[key]+'\n'}));assert.throws(()=>capture({...input,[key]:' '.repeat(262145)}));
  }
});
check('linux-provider-reply-pins-cover-every-selected-bootstrap-activation-and-close-frame',async()=>{
  const token=capture(await fixture()),p=plan(token);assert.equal(Object.keys(p).length,6);
  for(const [name,text]of Object.entries(p)){assert.equal(token.summary.providerReplyPins[name].bytes,Buffer.byteLength(text));assert.match(token.summary.providerReplyPins[name].sha256,/^[0-9a-f]{64}$/);assert.equal(text.endsWith('\n'),true);}
});
check('linux-provider-data-never-claims-linux-transport-chain-authentication-or-gate-completion',async()=>{
  const s=capture(await fixture()).summary;assert.equal(s.authority,'NONE');assert.equal(s.providerLifecycleAcceptance,'NOT_EXECUTED');
  assert.equal(s.loopbackRPCAuthentication,'NOT_ESTABLISHED');assert.equal(s.G1Acceptance,'NOT_ESTABLISHED');assert.equal(s.G2Acceptance,'NOT_ESTABLISHED');
});

export const apiCreditLinuxProviderDataCases=F(checks);
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const cases=[];for(const {id,run}of checks){try{await run();cases.push({id,status:'PASS'});}catch(e){cases.push({id,status:'FAIL',error:String(e?.message??'unknown').slice(0,160),stage:typeof e?.stage==='string'?e.stage:null});break;}}
  await closeApiCreditOperatorDataFixtures();const failed=cases.filter(c=>c.status==='FAIL').length;
  process.stdout.write(JSON.stringify({qualification:'G1_LINUX_PROVIDER_LIFECYCLE_SELECTION_DATA',passed:cases.length-failed,failed,cases,
    nativeExecutions:0,pythonHarnessExecutions:0,installedSDKOrCoreEvaluation:0,SDK:0,SQLite:0,keys:0,signatures:0,sockets:0,nonceSearches:0,nodeChildren:0,actualPrepare:0,
    fixtureAuthentication:'NOT_ESTABLISHED',Linux:'NOT_ESTABLISHED',providerProcessLifecycle:'NOT_EXECUTED',G0G5:'OPEN'})+'\n');
  if(failed)process.exitCode=1;
}
