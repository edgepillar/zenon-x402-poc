// Actual pure buyer/provider/journal/control codecs. No Python harness,
// process, native module, installed package, key, SQL or RPC is executed.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { Readable, Writable } from 'node:stream';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { InMemoryServiceCreditModel } from '../src/service-credit-model.js';
import { createServiceCreditExecutionContract } from '../src/service-credit-execution-contract.js';
import { providerSnapshotPorts } from './api-credit-linux-ledger-probe.mjs';
import { canonicalJson, sha256Hex } from '../src/canonical.js';
import { decodeIssuedProviderOperatorBootstrap, decodeIssuedProviderStartupProfile, readIssuedProviderHeaderMinimums, requiredIssuedProviderHeaderBytes,
  requireInitialIssuedProviderJournal, requireIssuedProviderOperatorFunding } from '../src/issued-provider-operator-bootstrap.js';
import { captureIssuedProviderChainSelection } from '../src/issued-provider-chain-selection.js';
import { issuedProviderRunDiagnostic } from '../src/issued-provider-cli-invocation.js';
import { createIssuedProviderNativeFundingRoles } from '../src/issued-provider-native-funding-roles.js';
import { SettlementJournal, createSettlementJournalInitialization,
  measureFirstIncludedSettlementJournalBytes } from '../src/settlement-journal.js';
import { captureOriginalSelectedFundingJournalBinding, createOriginalJournalReplyBudget } from '../src/official-funding-post-original-journal-observation.js';
import { createWitnessedOriginalFundingJournalObservation } from '../src/official-funding-post-transition-witness.js';
import { originalJournalObservationDataFixture } from './original-journal-observation.behavior.mjs';
import { ExactZenonFacilitator } from '../src/zenon-payment.js';
import { captureZenonFundingResourceConfiguration, deriveZenonFundingObserverTarget } from '../src/service-credit-zenon-funding-evidence.js';
import { createFixedZenonFundingPolicy } from '../src/service-credit-zenon-fixed-funding-policy.js';
import { restoreOriginalPaymentCheckpoint } from '../src/service-credit-pilot-original-payment-checkpoint.js';
import { captureServiceCreditOriginalFundingGrantQuery, createServiceCreditOriginalFundingGrantResult } from '../src/service-credit-original-funding-grant.js';
import { applyZenonFundingInclusionObservation, applyZenonFundingMomentumVersionLineage, applyZenonFundingObserverPage,
  createZenonFundingObserverState, planZenonFundingObserverBackfill, projectZenonFundingObservationCandidate,
  deriveZenonFundingObserverStoreRecordKey } from '../src/service-credit-zenon-funding-observer-state.js';
import { decodeB64Json } from '../src/x402-wire.js';
import { captureOfficialFundingPostCustodyContext, createOfficialFundingPostEnteredRecord,
  createOfficialFundingPostExpiredRecord, createOfficialFundingPostObservationRecord,
  createOfficialFundingPostOutcomeRecord, inspectOfficialFundingPostCustodyRecord } from '../src/official-funding-post-custody-record.js';
import { captureLinuxFixtureProofInputs, predictFixtureGrantIdentity,
  prepareLinuxObserverFixture, prepareSelectedObserver, replaySelectedObserver } from './api-credit-linux-observer-preparation.mjs';
import { closeApiCreditOperatorDataFixtures } from './api-credit-operator.behavior.mjs';
import { createApiCreditLinuxProviderDataFixture } from './api-credit-linux-provider.fixture.mjs';
import { issuedProviderCliDataFixture } from './issued-provider-cli.behavior.mjs';
import { createIssuedProviderStoreOwnerDataFixture } from './issued-provider-store-owner.behavior.mjs';
import { issuedProviderDataFixture, issuedProviderFundingRequest, issuedProviderFlush } from './issued-grant-provider.behavior.mjs';
import { createBuyerCommandLineChannel } from '../src/buyer-command-line-channel.js';
import { captureIssuedExpiredFundingResult } from '../src/issued-expired-funding-receipt.js';
import { createIssuedProviderOperatorControl, measureIssuedProviderControlReplies, decodeIssuedProviderControlCommand,
  observeIssuedProviderReceiptService, requireIssuedProviderReceiptObservationCurrent } from '../src/issued-provider-operator-control.js';
import { captureApiCreditProviderAcceptanceSelection as capture,apiCreditProviderAcceptancePlan as plan, linuxProviderRequestHeadersFit,
  apiCreditProviderAcceptanceSignerSelection as signer, captureApiCreditProviderLedgerProbeEnvelope as ledgerProbe,
  apiCreditProviderStartupPins as startupPins, readHandoffRefusalProvider as readRefusal,
  readApiCreditProviderAcceptanceIntake as readIntake } from './api-credit-linux-provider-contract.mjs';

const F=Object.freeze,checks=[];let saved=null;
function check(id,run){checks.push(F({id,run}));}
async function fixture(){if(saved===null)saved=await createApiCreditLinuxProviderDataFixture();return {...saved.input};}
function edit(input,key,change){const value=JSON.parse(input[key]);change(value);input[key]=canonicalJson(value);}
async function refused(key,change){const input=await fixture();edit(input,key,change);assert.throws(()=>capture(input),/API_CREDIT_LINUX_PROVIDER_ACCEPTANCE/);}

check('provider-startup-decodes-the-same-reviewed-public-profile', async () => {
  const { providerProfile } = await fixture();
  const bytes = Buffer.from(providerProfile);
  const prepared = decodeIssuedProviderStartupProfile(bytes);
  assert.ok(prepared);
  assert.deepEqual(prepared, decodeIssuedProviderOperatorBootstrap(providerProfile));
  assert.equal(bytes.toString(), providerProfile);
});

check('provider-startup-distinguishes-decoder-failure-from-empty-or-invalid-utf8', () => {
  for (const text of ['{}', '{', 'null', '{"private":"unreported"}']) {
    assert.equal(decodeIssuedProviderStartupProfile(Buffer.from(text)), null);
  }
  for (const raw of [null, '{}', Buffer.alloc(0), Buffer.from([0xff])]) {
    assert.throws(() => decodeIssuedProviderStartupProfile(raw));
  }
});

check('provider-startup-diagnostic-keeps-held-and-requires-a-decoder-observation', () => {
  const held = { status: 'HELD', exitCode: 4 };
  const failure = { ...held, publicProfileDecodeFailed: true };
  assert.equal(issuedProviderRunDiagnostic(failure), 'ISSUED_PROVIDER_PUBLIC_PROFILE_DECODE_FAILED\nISSUED_PROVIDER_HELD\n');
  for (const result of [held, { ...failure, status: 'UNKNOWN' }, { ...held, publicProfileDecodeFailed: 1 },
    Object.assign(Object.create(failure), held), { ...held, get publicProfileDecodeFailed() { assert.fail(); } }]) {
    assert.equal(issuedProviderRunDiagnostic(result), 'ISSUED_PROVIDER_HELD\n');
  }
  assert.equal(issuedProviderRunDiagnostic({ exitCode: 0 }), 'ISSUED_PROVIDER_CLOSED\n');
  assert.equal(issuedProviderRunDiagnostic({ exitCode: 1 }), 'ISSUED_PROVIDER_INPUT_REFUSED\n');
});

check('historical clean provider selects the reviewed loopback endpoint through its facilitator configuration', async () => {
  const { providerProfile } = await fixture();
  const provider = JSON.parse(providerProfile);
  const requirement = provider.funding.terms.requirement;
  const selected = captureIssuedProviderChainSelection(provider.chain, requirement);
  const journal = new SettlementJournal({ ...provider.journal, existingOnly: true });
  const roles = createIssuedProviderNativeFundingRoles({ chain: provider.chain, requirement,
    serviceSelection: provider.funding.selection, journal,
    maximumPendingReconciliations: provider.funding.maxPendingReconciliations,
    pendingObservationMode: provider.funding.pendingObservationMode, currentGuard: F(() => {}) });
  // The official core gets two methods with plain results. The facilitator, its
  // endpoint and its journal stay behind them.
  assert.deepEqual(Object.keys(roles.official.localFacilitator), ['verify', 'settle']);
  assert.equal(roles.remoteChainAuthenticated, false);
  assert.deepEqual(roles.chainProfile, requirement.extra.zenonChain);
  roles.close();
  assert.equal(selected.environment.ZENON_RPC_URL, provider.chain.rpcUrl);
  assert.equal(selected.boundRpcUrl, undefined);
  assert.throws(() => new ExactZenonFacilitator({ environment: selected.environment, rpcUrl: selected.rpcUrl,
    operatorTrustedChainPolicy: selected.operatorTrustedChainPolicy, rpcTimeoutMs: selected.rpcTimeoutMs }),
  { code: 'operator_trusted_local_devnet_rpc_policy_mismatch' });
  assert.deepEqual(Object.keys(selected.environment).sort(), ['ZENON_LIVE_ACK', 'ZENON_NETWORK_ID', 'ZENON_RPC_URL']);
  assert.equal(Object.isFrozen(selected.environment), true);
});

check('clean provider accepts only its explicit numeric loopback port range', async () => {
  const provider = JSON.parse((await fixture()).providerProfile);
  const requirement = provider.funding.terms.requirement;
  for (const port of [1024, 65535]) {
    const rpcUrl = 'ws://127.0.0.1:' + port + '/';
    const other = captureIssuedProviderChainSelection({ ...provider.chain, rpcUrl }, requirement);
    assert.equal(other.environment.ZENON_RPC_URL, rpcUrl);
    assert.equal(other.boundRpcUrl, undefined);
  }
  for (const rpcUrl of ['wss://rpc.example.invalid/', 'ws://127.0.0.1:1023/', 'ws://127.0.0.1/',
    'ws://[::1]:35997/', 'ws://127.0.0.1:35997/?', 'ws://127.0.0.1:35997/#']) {
    await refused('providerProfile', value => { value.chain.rpcUrl = rpcUrl; });
    const other = captureIssuedProviderChainSelection({ ...provider.chain, rpcUrl }, requirement);
    assert.equal(other.boundRpcUrl, rpcUrl);
    assert.equal(Object.hasOwn(other.environment, 'ZENON_RPC_URL'), false);
  }
});

check('fixture-proof-selection-covers-the-exact-originals-and-the-grant-query-scope', async () => {
  const input = await fixture();
  capture(input);
  const commands = input.commands.trimEnd().split('\n').map(JSON.parse);
  const purchase = JSON.parse(JSON.parse(input.runProfile).purchaseExpectationJson);
  const commitment = purchase.selection.capabilityCommitment;
  const { originalFunding, originalGrantQuery, service } = captureLinuxFixtureProofInputs(commands, commitment);
  const profile = JSON.parse(commands[1].input.originalGrantQueryProfile);
  assert.deepEqual(originalFunding, profile.originalFunding);
  assert.deepEqual(originalGrantQuery.proof, profile.query.proof);
  assert.equal(originalGrantQuery.request.canonicalBodyDigest, profile.query.expectedQueryDigest);
  assert.notEqual(originalGrantQuery.grant.grantId, service[0].grant.grantId);
  assert.equal(service.length, 100);
  assert.equal(new Set(service.map(({ request }) => request.requestId)).size, 100);
  for (const [index, candidate] of service.entries()) {
    const { originalRequestJson, authorizationHeader, requestId } = commands[index + 4].input;
    assert.equal(JSON.stringify(candidate.request), originalRequestJson);
    assert.equal(candidate.proof.requestId, requestId);
    assert.equal('ServiceCredit ' + Buffer.from(JSON.stringify(candidate.proof)).toString('base64url'), authorizationHeader);
    assert.deepEqual(candidate.grant, { grantId: commands[3].input.selectedGrantId, capabilityCommitment: commitment });
  }
  assert.throws(() => captureLinuxFixtureProofInputs(commands, 'sha256:' + '0'.repeat(64)),
    /FIXTURE_QUERY_COMMITMENT_MISMATCH/u);
});

async function observerFundingFixture(source) {
  const input = source ?? await fixture();
  const run = JSON.parse(input.runProfile);
  const purchase = JSON.parse(run.purchaseExpectationJson);
  const { offer, terms, selection, authorityProfile } = purchase;
  const { resourceUrl } = run.configuration.storeOptions;
  const commands = input.commands.trimEnd().split('\n').map(JSON.parse);
  const { originalFunding, service } = captureLinuxFixtureProofInputs(commands, selection.capabilityCommitment);
  const transactionHash = originalFunding.transactionId.slice('zenontx:'.length);
  const { challenge } = captureZenonFundingResourceConfiguration({ offer, selection, resourceUrl, authorityProfile,
    deriveFundingTerms: createFixedZenonFundingPolicy({ offer, selection, terms }) });
  const target = deriveZenonFundingObserverTarget({ offer, challenge, authorityProfile, resourceUrl,
    transactionHash, payer: selection.holderId });
  const { providerId, serviceId, resourceId, scheme, paymentFlow, settlement, ...payment } = target;
  const evidence = { ...payment, evidenceVersion: 1, evidenceType: 'zenon-authenticated-funding-evidence',
    authorityProfileId: authorityProfile.profileId, authorityProfileVersion: authorityProfile.profileVersion,
    verifierVersion: authorityProfile.verifierVersion, authorityRecordDigest: authorityProfile.recordDigest,
    chainProfile: authorityProfile.chainProfile, confirmationPolicy: authorityProfile.confirmationPolicy,
    inclusionEvidence: { state: 'MOMENTUM_INCLUDED', transactionHash, momentumHeight: 104,
      momentumHash: '38'.repeat(32), observedConfirmations: authorityProfile.confirmationPolicy.minimumConfirmations } };
  const selected = { transactionId: originalFunding.transactionId, authorityProfile,
    attestation: { request: { unsignedFundingEvidence: evidence } } };
  return { input, purchase, resourceUrl, commands, originalFunding, service, target, selected };
}

function shortestRequests(service, grantId) {
  const ids = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  return service.map(({ request }, i) => ({ ...request, grantId, maxCostUnits: 1,
    requestId: i < ids.length ? ids[i] : 'a' + ids[i - ids.length] }));
}

check('fixture-grant-prediction-requires-the-exact-original-query-and-space-for-the-workload', async () => {
  const { input, purchase, resourceUrl, originalFunding, service, selected } = await observerFundingFixture();
  const { terms } = purchase;
  const beforeExpiry = terms.expiresAt - 2000;
  const { grantId } = await predictFixtureGrantIdentity(selected, purchase, resourceUrl, beforeExpiry, originalFunding);
  assert.match(grantId, /^grant_[a-f0-9]{64}$/u);
  assert.deepEqual(await predictFixtureGrantIdentity(selected, purchase, resourceUrl, beforeExpiry + 1000, originalFunding), { grantId });
  await assert.rejects(predictFixtureGrantIdentity(selected, purchase, resourceUrl, terms.expiresAt, originalFunding));
  for (const field of ['paymentIntentDigest', 'capabilityCommitment', 'grantFundingCommitment']) {
    await assert.rejects(predictFixtureGrantIdentity(selected, purchase, resourceUrl, beforeExpiry,
      { ...originalFunding, [field]: 'sha256:' + '0'.repeat(64) }), /FIXTURE_ORIGINAL_GRANT_MISMATCH/u);
  }
  const provider = JSON.parse(input.providerProfile);
  const { service: configuration, executionSetup, serviceStore } = provider;
  const workload = { service: configuration, executionSetup, serviceStore,
    requests: service.map(({ request }) => ({ ...request, grantId })) };
  const measured = await predictFixtureGrantIdentity(selected, purchase, resourceUrl, beforeExpiry, originalFunding, workload);
  assert.equal(measured.grantId, grantId);
  assert.ok(measured.minimumProviderStateBytes > 65536);
  assert.ok(measured.minimumProviderStateBytes <= serviceStore.maxStateBytes);
  serviceStore.maxStateBytes = measured.minimumProviderStateBytes;
  const admit = () => requireIssuedProviderOperatorFunding(decodeIssuedProviderOperatorBootstrap(canonicalJson(provider)),
    selected.authorityProfile, () => beforeExpiry);
  assert.equal(admit(), undefined);
  assert.deepEqual(await predictFixtureGrantIdentity(selected, purchase, resourceUrl, beforeExpiry, originalFunding, workload), measured);
  serviceStore.maxStateBytes -= 1;
  await assert.rejects(predictFixtureGrantIdentity(selected, purchase, resourceUrl, beforeExpiry, originalFunding, workload),
    /FIXTURE_PROVIDER_STATE_CAPACITY/u);
  // The operator has no request list yet. Only the planner knows these
  // longer IDs. With the shortest originals their limits must coincide.
  assert.equal(admit(), undefined);
  const planned = await predictFixtureGrantIdentity(selected, purchase, resourceUrl, beforeExpiry, originalFunding,
    { ...workload, requests: shortestRequests(service, grantId) });
  serviceStore.maxStateBytes = planned.minimumProviderStateBytes;
  assert.equal(admit(), undefined);
  serviceStore.maxStateBytes -= 1;
  assert.throws(admit, { code: 'ISSUED_PROVIDER_STATE_CAPACITY' });
});

check('fresh-provider-requires-an-execution-slot-for-each-offered-unit', async () => {
  const input = await fixture();
  const raw = JSON.parse(input.providerProfile);
  const decode = () => decodeIssuedProviderOperatorBootstrap(canonicalJson(raw));
  raw.serviceStore.maxRequests = 101;
  raw.funding.terms.totalUnits = 101;
  assert.throws(decode, { code: 'ISSUED_PROVIDER_STATE_CAPACITY' });
  assert.throws(() => capture({ ...input, providerProfile: canonicalJson(raw) }), { stage: 'PROVIDER_STATE_CAPACITY' });
  raw.executionSetup.capacity = 101;
  assert.equal(decode().applicationMode, 'FRESH');
  raw.serviceStore.maxRequests = raw.executionSetup.capacity = 10000;
  raw.funding.terms.totalUnits = Number.MAX_SAFE_INTEGER;
  assert.throws(decode, { code: 'ISSUED_PROVIDER_STATE_CAPACITY' });
});

check('fresh-provider-sizes-the-last-purchased-receipt-before-tls', async () => {
  const { input, purchase, resourceUrl, originalFunding, service, selected } = await observerFundingFixture();
  const raw = JSON.parse(input.providerProfile);
  const { serviceStore, executionSetup } = raw;
  serviceStore.maxRequests = executionSetup.capacity = 4155;
  const now = () => purchase.terms.expiresAt - 2000;
  const decode = () => decodeIssuedProviderOperatorBootstrap(canonicalJson(raw));
  const admit = () => requireIssuedProviderOperatorFunding(decode(), selected.authorityProfile, now);
  const { grantId } = await predictFixtureGrantIdentity(selected, purchase, resourceUrl, now(), originalFunding);
  const requests = shortestRequests(service, grantId);
  const measure = async count => (await predictFixtureGrantIdentity(selected, purchase, resourceUrl, now(),
    originalFunding, { executionSetup, serviceStore, service: raw.service, requests: requests.slice(0, count) }
  )).minimumProviderStateBytes;
  // One extra digit in consumedUnits at 99 -> 100. All other counters and
  // commitments have the same width for the 100th and 101st receipts.
  const hundred = await measure(100);
  const extraPair = hundred - await measure(99) - 1;
  serviceStore.maxStateBytes = hundred;
  assert.equal(admit(), undefined);
  raw.funding.terms.totalUnits = 101;
  assert.throws(admit, { code: 'ISSUED_PROVIDER_STATE_CAPACITY' });
  function exactFit(units, bytes) {
    raw.funding.terms.totalUnits = units;
    serviceStore.maxStateBytes = bytes;
    assert.equal(admit(), undefined);
    serviceStore.maxStateBytes -= 1;
    assert.throws(admit, { code: 'ISSUED_PROVIDER_STATE_CAPACITY' });
  }
  exactFit(101, hundred + extraPair);
  // Four-digit totals widen the activation, grant and consumed balance.
  // The 4155th ID needs another byte in each of the two arrays.
  const lastTwoByteId = hundred + 4054 * extraPair + 3;
  exactFit(4154, lastTwoByteId);
  exactFit(4155, lastTwoByteId + extraPair + 2);
});

check('fresh-provider-refuses-impossible-receipt-storage-without-blocking-recovery', async () => {
  const input = await fixture();
  const raw = JSON.parse(input.providerProfile);
  const decode = () => decodeIssuedProviderOperatorBootstrap(canonicalJson(raw));
  raw.serviceStore.maxStateBytes = 65536;
  assert.throws(decode, { code: 'ISSUED_PROVIDER_STATE_CAPACITY' });
  assert.throws(() => capture({ ...input, providerProfile: canonicalJson(raw) }), { stage: 'PROVIDER_STATE_CAPACITY' });
  raw.funding.terms.totalUnits = 101;
  raw.journal.maxFileBytes = 1024;
  raw.recovery = { boundRowDigest: 'sha256:' + 'b'.repeat(64), outcomeRecordDigest: 'sha256:' + 'c'.repeat(64) };
  for (const mode of ['RECORDED', 'JOURNAL', 'WITNESSED']) {
    raw.applicationMode = mode;
    if (mode === 'WITNESSED') raw.witness = { directory: '/synthetic/provider/witness',
      expectedDevice: '1', mode: 'READ_EXISTING' };
    assert.equal(decode().applicationMode, mode);
  }
});

check('fresh-provider-reserves-the-included-journal-before-tls', async () => {
  const input = await fixture();
  const raw = JSON.parse(input.providerProfile);
  const decode = () => decodeIssuedProviderOperatorBootstrap(canonicalJson(raw));
  const ready = JSON.parse(JSON.parse(input.commands.split('\n')[1]).input.originalGrantQueryProfile);
  const { originalBytes } = JSON.parse(ready.originalPayment.serializedCheckpoint);
  const read = value => decodeB64Json(value, { maxEncodedBytes: 5464, maxDecodedBytes: 4096 });
  const payload = read(originalBytes.paymentPayload);
  const binding = captureOriginalSelectedFundingJournalBinding(
    payload, payload.accepted, read(originalBytes.paymentRequirements));
  // Independently size the retained DATA through the real journal codec.
  // Only numeric widths change. No signing or payment verification.
  const original = structuredClone(binding.original);
  const block = original.signedAccountBlock;
  const width = Number.MAX_SAFE_INTEGER;
  block.height = block.momentumAcknowledged.height = block.fusedPlasma = block.difficulty = width;
  const bytes = measureFirstIncludedSettlementJournalBytes(original, {
    numConfirmations: width, momentumHeight: width, momentumTimestamp: width, momentumHash: '0'.repeat(64),
  }) + String(width).length - 1;
  assert.equal(bytes, 2886);
  for (const limit of [1024, bytes - 1]) {
    raw.journal.maxFileBytes = limit;
    assert.throws(decode, { code: 'ISSUED_PROVIDER_JOURNAL_CAPACITY' });
    assert.throws(() => capture({ ...input, providerProfile: canonicalJson(raw) }), { stage: 'PROVIDER_JOURNAL_CAPACITY' });
  }
  raw.journal.maxFileBytes = bytes;
  assert.equal(decode().applicationMode, 'FRESH');
  raw.funding.pendingObservationMode = 'ORIGINAL_RPC';
  assert.equal(decode().applicationMode, 'FRESH');
  // The public resource URL is stored with the original.
  raw.transport.bind.port = 44430;
  raw.transport.origin = 'https://127.0.0.1:44430';
  raw.funding.resourceUrl = raw.transport.origin + '/funding';
  assert.throws(decode, { code: 'ISSUED_PROVIDER_JOURNAL_CAPACITY' });
  raw.journal.maxFileBytes++;
  assert.equal(decode().applicationMode, 'FRESH');
  // The inspectable V1 and V2 profiles cannot launch the V3 product.
  raw.journal.maxFileBytes = 1024;
  delete raw.executionSetup;
  raw.providerBootstrapVersion = 2;
  assert.equal(decode().applicationMode, 'FRESH');
  raw.providerBootstrapVersion = 1;
  delete raw.funding.pendingObservationMode;
  assert.equal(decode().applicationMode, 'FRESH');
});

check('fresh-provider-requires-the-initial-journal-even-with-no-active-records', () => {
  const { serialized } = createSettlementJournalInitialization(1, 1024);
  const { schemaVersion, revision, records } = JSON.parse(serialized);
  const loaded = { schemaVersion, revision, records: Object.values(records) };
  assert.equal(requireInitialIssuedProviderJournal(loaded), undefined);
  // load() deliberately omits tombstones. An empty record list on a
  // later schema or revision does not prove an unused journal.
  for (const changed of [
    { schemaVersion: 2 }, { revision: 1 }, { schemaVersion: 2, revision: 3 },
    { revision: -0 }, { records: [{}] }, { records: { length: 0 } },
  ]) assert.throws(() => requireInitialIssuedProviderJournal({ ...loaded, ...changed }));
});

check('fresh-provider-bootstrap-checks-funding-and-lookup-limits-before-tls', async () => {
  const { providerProfile, commands } = await fixture();
  const raw = JSON.parse(providerProfile);
  const { origin, limits } = raw.transport;
  const ready = JSON.parse(JSON.parse(commands.split('\n')[1]).input.originalGrantQueryProfile);
  const checkpoint = JSON.parse(ready.originalPayment.serializedCheckpoint);
  const payload = JSON.parse(Buffer.from(checkpoint.originalBytes.paymentPayload, 'base64'));
  // Collapse only the unknown numeric widths in the independent retained payload.
  const block = payload.payload.transaction;
  block.height = block.momentumAcknowledged.height = 1;
  block.fusedPlasma = block.difficulty = 0;
  const value = Buffer.from(JSON.stringify(payload)).toString('base64');
  const framing = 'Host: ' + new URL(origin).host + '\r\nConnection: close\r\nContent-Length: 0\r\n';
  const fundingMinimum = Buffer.byteLength(framing + 'PAYMENT-SIGNATURE: ' + value + '\r\n\r\n');
  const query = { queryVersion: 1, requestId: 'a', originalFunding: ready.originalFunding };
  const proof = { ...ready.query.proof, requestId: 'a', publicKey: '.'.repeat(43), signature: '.'.repeat(86) };
  const encoded = data => Buffer.from(canonicalJson(data)).toString('base64url');
  const grantLookupMinimum = Buffer.byteLength(framing + 'Original-Funding-Query: ' + encoded(query)
    + '\r\nAuthorization: ServiceCredit ' + encoded(proof) + '\r\n\r\n');
  const minimum = Math.max(fundingMinimum, grantLookupMinimum + 20);
  assert.equal(requiredIssuedProviderHeaderBytes(fundingMinimum, 4, '/funding'), fundingMinimum);
  assert.equal(requiredIssuedProviderHeaderBytes(grantLookupMinimum, 5, '/service-credit/v1/original-funding-grant'),
    grantLookupMinimum + 20);
  const decode = () => decodeIssuedProviderOperatorBootstrap(canonicalJson(raw));
  for (const [maxHeaderCount, maxHeaderBytes] of [[4, 16384], [5, 512], [5, minimum - 1]]) {
    Object.assign(limits, { maxHeaderCount, maxHeaderBytes });
    assert.throws(decode, { code: 'ISSUED_PROVIDER_HEADER_LIMITS' });
  }
  Object.assign(limits, { maxHeaderCount: 5, maxHeaderBytes: minimum });
  assert.deepEqual(readIssuedProviderHeaderMinimums(decode()), { fundingMinimum, grantLookupMinimum });
});

check('provider-ingress-limits-fit-the-original-funding-and-grant-lookup-frames', async () => {
  const input = await fixture();
  const { origin } = JSON.parse(input.providerProfile).transport;
  const commit = JSON.parse(input.commands.split('\n')[1]).input;
  const { serializedCheckpoint, expectedPins } = JSON.parse(commit.originalGrantQueryProfile).originalPayment;
  const { originalBytes } = restoreOriginalPaymentCheckpoint(serializedCheckpoint, expectedPins);
  const fundingBytes = Buffer.byteLength(
    `Host: ${new URL(origin).host}\r\nConnection: close\r\nContent-Length: 0\r\n`
    + `PAYMENT-SIGNATURE: ${originalBytes.paymentPayload}\r\n\r\n`,
  );
  const withLimits = (maxHeaderCount, maxHeaderBytes) => {
    const candidate = { ...input };
    edit(candidate, 'providerProfile', profile => Object.assign(profile.transport.limits, { maxHeaderCount, maxHeaderBytes }));
    return candidate;
  };
  assert.throws(() => capture(withLimits(4, 16384)), { stage: 'PROVIDER_WIRE_LIMITS' });
  assert.throws(() => capture(withLimits(5, fundingBytes - 1)), { stage: 'PROVIDER_WIRE_LIMITS' });
  assert.equal(capture(withLimits(5, fundingBytes)).summary.status, 'PREFLIGHT_PASS');
});

check('provider-preflight-budgets-the-lookup-target-before-funding', async () => {
  const input = await fixture();
  const commands = input.commands.trimEnd().split('\n').map(JSON.parse);
  const commit = commands[1].input;
  const profile = JSON.parse(commit.originalGrantQueryProfile);
  const { query, request } = captureServiceCreditOriginalFundingGrantQuery({
    queryVersion: 1, requestId: 'q'.repeat(128), originalFunding: profile.originalFunding,
  });
  // Fixed-width DATA only. No credentials are generated or authenticated.
  const proof = { ...profile.query.proof, requestId: query.requestId, publicKey: '.'.repeat(43), signature: '.'.repeat(86) };
  profile.query = { requestId: query.requestId, proof, expectedQueryDigest: request.canonicalBodyDigest };
  commit.originalGrantQueryProfile = canonicalJson(profile);
  input.commands = commands.map(command => canonicalJson(command) + '\n').join('');

  const encoded = data => Buffer.from(canonicalJson(data)).toString('base64url');
  const fields = {
    Host: new URL(profile.originalPayment.resourceUrl).host, Connection: 'close', 'Content-Length': '0',
    'Original-Funding-Query': encoded(query), Authorization: 'ServiceCredit ' + encoded(proof),
  };
  const entries = Object.entries(fields);
  const rawBytes = Buffer.byteLength(entries.map(([k, v]) => k + ': ' + v + '\r\n').join('') + '\r\n');
  const parserBytes = Buffer.byteLength('/service-credit/v1/original-funding-grant'
    + entries.map(([k, v]) => k + v).join(''));
  const select = maxHeaderBytes => {
    edit(input, 'providerProfile', p => Object.assign(p.transport.limits, { maxHeaderCount: 5, maxHeaderBytes }));
    return capture(input);
  };
  assert.equal(parserBytes - rawBytes, 19);
  assert.equal(select(parserBytes + 1).summary.status, 'PREFLIGHT_PASS');
  for (const limit of [rawBytes, parserBytes]) assert.throws(() => select(limit), { stage: 'PROVIDER_WIRE_LIMITS' });

  const service = { 'Content-Length': '0', Authorization: 'ServiceCredit ' + 'x'.repeat(512) };
  const serviceBytes = Buffer.byteLength('/service-credit/v1/execute' + 'Host' + fields.Host
    + 'Connectionclose' + 'Content-Length0' + 'Authorization' + service.Authorization);
  const fits = maxHeaderBytes => linuxProviderRequestHeadersFit({ maxHeaderCount: 4, maxHeaderBytes }, fields.Host, service);
  assert.equal(fits(serviceBytes), false);
  assert.equal(fits(serviceBytes + 1), true);
});

// Independent full-width receipt and actual JSONL bytes. The provider
// operations are declared ports. The channel owns only memory streams.
const hash = '7'.repeat(64);
const lateIdentity = F({ transactionHash: hash, fundingCommitment: 'sha256:' + hash, expiresAt: Number.MAX_SAFE_INTEGER });
const late = F({ ...lateIdentity, expiredFundingVersion: 1, status: 'FUNDED_NO_NEW_GRANT',
  sourceSettlementId: 'settlement_' + hash, eligibilityObservedAt: Number.MAX_SAFE_INTEGER, paymentAt: null,
  grantActivation: 'NOT_ENTERED_THIS_OPERATION', grantExistence: 'NOT_QUERIED',
  deliveryLiability: 'RECONCILIATION_REQUIRED', serviceDelivery: 'NOT_ESTABLISHED', compensation: 'NOT_ESTABLISHED',
  verification: 'SELECTED_ORIGINAL_VERIFIER', mayStartPayment: false, maySignPayment: false,
  mayDispatchService: false, mayActivateGrant: false, mayStartCompensation: false, authority: 'NONE' });
const reply = (id, operation, result) => canonicalJson({ version: 1, id, operation, outcome: 'RETURNED', result }) + '\n';
const startLine = reply('startup', 'START', { status: 'LISTENING' });
function minimumControl(id) {
  const activation = reply(id, 'ACTIVATE', late);
  const maxLineBytes = Buffer.byteLength(activation) - 1;
  return { maxCommands: 1, maxLineBytes, maxInputBytes: maxLineBytes,
    maxOutputBytes: Buffer.byteLength(startLine + activation), closeWaitMs: 100 };
}

const closeReceipts = canonicalJson({ version: 1, id: 'acceptance-close', operation: 'CLOSE_RECEIPTS', argument: null });
export async function observeReceiptClose(observation, options = {}) {
  const { s, ports } = issuedProviderCliDataFixture({ input: [closeReceipts], ...options });
  const limits = { maxCommands: 2, maxLineBytes: 2048, maxInputBytes: 4096, maxOutputBytes: 4096, closeWaitMs: 100 };
  const owner = createIssuedProviderOperatorControl({ mode: 'FRESH', limits, operationBudgetMs: 1000, ports,
    ...(observation === undefined ? {} : { receiptObservation: observation }) });
  const outcome = await owner.run();
  return { outcome, writes: s.writes };
}

function counter(execute) {
  return observeIssuedProviderReceiptService(F({ execute: F(execute), selectedDurationMs: 100 }));
}

check('provider-close-counts-callbacks-including-duplicate-receipts-in-wire-order', async () => {
  const measured = counter(value => F({ resultCode: value }));
  const codes = ['b', 'a', 'b'].map(value => 'sha256:' + value.repeat(64));
  for (const code of codes) assert.equal(measured.service.execute(code).resultCode, code);
  const { outcome, writes } = await observeReceiptClose(measured.observation);
  assert.equal(outcome.exitCode, 0);
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1].result, { status: 'CLOSED', executionCalls: 3, receiptCodesDigest: sha256Hex(codes) });
  assert.equal(writes[1].operation, 'CLOSE_RECEIPTS');
  requireIssuedProviderReceiptObservationCurrent(measured.observation);
  await assert.rejects(observeReceiptClose(measured.observation));
  await assert.rejects(observeReceiptClose(F({})));
  assert.equal((await observeReceiptClose()).outcome.status, 'INPUT_REFUSED');
  assert.throws(() => decodeIssuedProviderControlCommand(closeReceipts, 'RECORDED', 1024));
  assert.throws(() => decodeIssuedProviderControlCommand(closeReceipts.replace('null', '{}'), 'FRESH', 1024));
});

check('provider-close-cannot-certify-a-failed-or-malformed-receipt', async () => {
  for (const shouldThrow of [true, false]) {
    const measured = counter(value => {
      if (value === null && shouldThrow) throw new Error('declared failure');
      return F({ resultCode: value });
    });
    if (shouldThrow) assert.throws(() => measured.service.execute(null), /declared failure/);
    else assert.equal(measured.service.execute(null).resultCode, null);
    const next = 'sha256:' + 'a'.repeat(64);
    assert.equal(measured.service.execute(next).resultCode, next);
    const { outcome, writes } = await observeReceiptClose(measured.observation);
    assert.equal(outcome.status, 'HELD');
    assert.equal(writes.length, 1);
  }
});

check('provider-close-rechecks-late-execution-across-reply-and-channel-close', async () => {
  for (const cut of ['write', 'channel', 'final']) {
    let calls = 0;
    const measured = counter(() => { calls++; return F({ resultCode: 'sha256:' + 'a'.repeat(64) }); });
    const enter = () => assert.throws(() => measured.service.execute('late'));
    const { outcome, writes } = await observeReceiptClose(measured.observation, {
      write: async s => { if (cut === 'write' && s.writes.length === 2) enter(); },
      closeChannel: async () => { if (cut === 'channel') enter(); },
    });
    assert.deepEqual(writes[1].result, { status: 'CLOSED', executionCalls: 0, receiptCodesDigest: sha256Hex([]) });
    assert.equal(outcome.status, cut === 'final' ? 'CLOSED' : 'HELD');
    if (cut === 'final') enter();
    assert.throws(() => requireIssuedProviderReceiptObservationCurrent(measured.observation));
    assert.equal(calls, 0);
  }
});

async function runControlStream(commands, limits, overrides, observation, mode = 'FRESH') {
  const input = new Readable({ read() {} });
  let wire = '';
  const output = new Writable({ write(bytes, encoding, done) { wire += bytes.toString('utf8'); done(); } });
  const channel = createBuyerCommandLineChannel({ input, output, limits });
  const { ports, s } = issuedProviderCliDataFixture();
  const owner = createIssuedProviderOperatorControl({ mode, limits, operationBudgetMs: 1000,
    ...(observation ? { receiptObservation: observation } : {}),
    ports: F({ ...ports, ...overrides, readCommand: channel.readCommand, writeResult: channel.writeResult,
      inspectChannel: channel.inspect, closeChannel: channel.close }) });
  const pending = owner.run();
  input.push(commands.map(value => canonicalJson(value) + '\n').join(''));
  input.push(null);
  const outcome = await pending;
  assert.deepEqual(s.trace.filter(step => step.endsWith('-close')), ['provider-close', 'aux-close']);
  assert.deepEqual([outcome.channelClosedObserved, outcome.outputOutcomeUnknown], [true, false], JSON.stringify(outcome));
  assert.equal(channel.inspect().outputBytes, Buffer.byteLength(wire));
  return { wire, outcome };
}

const recoveredPorts = {
  READ_ORIGINAL_GRANT: 'inspectOriginalCommittedServiceGrant',
  ADMIT_ORIGINAL: 'admitOriginalCommittedServiceGrant',
  ADMIT_ORIGINAL_RESULTS: 'admitOriginalCommittedServiceGrantResults',
};
const recoveredCommand = (operation, id) => ({ version: 1, argument: null, operation, id });
async function recoveredOwner() {
  const { expiredFundingHistoryFixture } = await import('./expired-funding-history.behavior.mjs');
  const f = await expiredFundingHistoryFixture();
  f.ledger.activate();
  return f.owner;
}

// Measure independently of the budget functions. Start with the actual
// returned objects and widen only variable fields to their codec limits.
async function widestRecoveredResults() {
  const owner = await recoveredOwner();
  const read = owner.inspectOriginalCommittedServiceGrant();
  const admission = owner.admitOriginalCommittedServiceGrantResults();
  await owner.close();
  const max = Number.MAX_SAFE_INTEGER, id = 'a'.repeat(128);
  const original = { ...read.grantHistory.originalFunding, asset: id, payee: id, holderId: id, offerId: id,
    offerVersion: max, amount: '9'.repeat(77), network: 'zenon:' + 'a'.repeat(110),
    chainProfile: F({ ...read.grantHistory.originalFunding.chainProfile, chainIdentifier: String(max) }) };
  const history = createServiceCreditOriginalFundingGrantResult(original, F({ ...read.grantHistory.record,
    activation: F(original), offerVersion: max, offerId: id, holderId: id, lifecycle: 'REVOKED', expiresAt: max,
    availableUnits: 3000000000000000, consumedUnits: 3000000000000000, heldUnits: 3000000000000000,
    totalUnits: 9000000000000000 }));
  const admitted = { ...admission, history };
  return { READ_ORIGINAL_GRANT: { ...read, grantHistory: history,
    expiredFundingHistory: { ...read.expiredFundingHistory, receipt: late } },
    ADMIT_ORIGINAL: admitted, ADMIT_ORIGINAL_RESULTS: admitted };
}

check('provider-recovered-grant-replies-fit-at-the-exact-wire-boundary', async () => {
  const results = await widestRecoveredResults();
  for (const [operation, name] of Object.entries(recoveredPorts)) {
    for (const id of ['a', 'a'.repeat(128)]) {
      const line = reply(id, operation, results[operation]);
      const limits = { maxCommands: 1, maxInputBytes: 8192, maxLineBytes: Buffer.byteLength(line) - 1,
        maxOutputBytes: Buffer.byteLength(startLine + line), closeWaitMs: 100 };
      const { outcome, wire } = await runControlStream([recoveredCommand(operation, id)], limits,
        { [name]: F(() => results[operation]) }, undefined, 'RECORDED');
      assert.equal(outcome.status, 'CLOSED');
      assert.equal(wire, startLine + line);
    }
  }
});

check('provider-short-grant-replies-consume-no-read-or-admission-attempt', async () => {
  const results = await widestRecoveredResults();
  const status = recoveredCommand('STATUS', 'before');
  const prior = startLine + reply(status.id, status.operation, {
    phase: 'OPEN', held: false, released: false, activeOperations: 0 });
  for (const mode of ['RECORDED', 'JOURNAL', 'WITNESSED']) {
    for (const [operation, name] of Object.entries(recoveredPorts)) {
      const command = recoveredCommand(operation, 'r'.repeat(128));
      const line = reply(command.id, operation, results[operation]);
      for (const field of ['maxLineBytes', 'maxOutputBytes']) {
        const limits = { maxCommands: 2, maxInputBytes: 8192, maxLineBytes: Buffer.byteLength(line) - 1,
          maxOutputBytes: Buffer.byteLength(prior + line), closeWaitMs: 100 };
        limits[field]--;
        const owner = await recoveredOwner();
        const { outcome, wire } = await runControlStream([status, command], limits, { [name]: owner[name] }, undefined, mode);
        const { attempts, lookupCalls, admissionCalls, admissionEntered } = owner.snapshot();
        await owner.close();
        assert.deepEqual([attempts, lookupCalls, admissionCalls, admissionEntered], [0, 0, 0, false]);
        assert.deepEqual([outcome.status, outcome.commands, wire], ['INPUT_REFUSED', 1, prior]);
      }
    }
  }
});

check('provider-recovered-read-charges-only-the-actual-bytes-before-admission', async () => {
  const owner = await recoveredOwner();
  const read = recoveredCommand('READ_ORIGINAL_GRANT', 'check');
  const admit = recoveredCommand('ADMIT_ORIGINAL_RESULTS', 'results');
  const sample = await recoveredOwner();
  const first = reply(read.id, read.operation, sample.inspectOriginalCommittedServiceGrant());
  const last = reply(admit.id, admit.operation, sample.admitOriginalCommittedServiceGrantResults());
  await sample.close();
  const widest = await widestRecoveredResults();
  const limits = { maxCommands: 2, maxInputBytes: 8192,
    maxLineBytes: Buffer.byteLength(reply(read.id, read.operation, widest[read.operation])) - 1,
    maxOutputBytes: Buffer.byteLength(startLine + first + reply(admit.id, admit.operation, widest[admit.operation])),
    closeWaitMs: 100 };
  const { outcome, wire } = await runControlStream([read, admit], limits, {
    inspectOriginalCommittedServiceGrant: owner.inspectOriginalCommittedServiceGrant,
    admitOriginalCommittedServiceGrantResults: owner.admitOriginalCommittedServiceGrantResults,
  }, undefined, 'JOURNAL');
  const { attempts, admissionCalls, serviceMode } = owner.snapshot();
  await owner.close();
  assert.deepEqual([attempts, admissionCalls, serviceMode], [2, 1, 'RECORDED_RESULT_ONLY']);
  assert.equal(outcome.status, 'CLOSED');
  assert.equal(wire, startLine + first + last);
});

check('provider-recovered-reply-refusal-preserves-close-and-write-uncertainty', async () => {
  for (const short of [false, true]) {
    const owner = await recoveredOwner();
    const { ports, s } = issuedProviderCliDataFixture({ mode: 'RECORDED',
      input: [canonicalJson(recoveredCommand('ADMIT_ORIGINAL', 'admit'))],
      write: async state => { if (state.writes.length === 2) throw new Error('declared write loss'); },
      closeChannel: async () => { if (short) throw new Error('declared close loss'); } });
    const limits = { maxCommands: 1, maxInputBytes: 4096, maxLineBytes: short ? 256 : 4096,
      maxOutputBytes: 8192, closeWaitMs: 100 };
    const control = createIssuedProviderOperatorControl({ mode: 'RECORDED', limits, operationBudgetMs: 1000,
      ports: F({ ...ports, admitOriginalCommittedServiceGrant: owner.admitOriginalCommittedServiceGrant }) });
    const outcome = await control.run();
    const { attempts, admissionCalls } = owner.snapshot();
    await owner.close();
    assert.deepEqual([outcome.status, outcome.outputOutcomeUnknown], ['HELD', !short]);
    assert.deepEqual([attempts, admissionCalls, s.writes.length], short ? [0, 0, 1] : [1, 1, 2]);
  }
});

async function runActivation(id, limits, prefix = []) {
  const command = { version: 1, id, operation: 'ACTIVATE', argument: {
    observerFileName: 'funding-observer-' + hash + '.sqlite', recordKey: 'sha256:' + hash } };
  let calls = 0;
  const result = await runControlStream([...prefix, command], limits, {
    resumeOriginalSettlement: F(async () => F({ phase: 'PENDING', authority: 'NONE' })),
    activateOriginalCommittedFunding: F(async () => { calls++; return late; }),
  });
  return { ...result, calls };
}

check('provider-close-fits-the-actual-hundred-receipt-digest-after-status-replies', async () => {
  const planned = plan(capture(await fixture()));
  const activate = JSON.parse(planned.activationCommand), admitted = JSON.parse(planned.activationReply).result;
  const statuses = Array.from({ length: 5 }, (_, i) => ({ version: 1, id: 's' + i, operation: 'STATUS', argument: null }));
  const view = { phase: 'OPEN', held: false, released: false, activeOperations: 0 };
  const before = startLine + planned.activationReply + statuses.map(c => reply(c.id, c.operation, view)).join('');
  const codes = Array.from({ length: 100 }, (_, i) => 'sha256:' + sha256Hex({ index: i }));
  for (const operation of ['CLOSE_RECEIPTS', 'CLOSE']) {
    const end = { ...JSON.parse(planned.closeCommand), operation };
    const final = reply(end.id, operation, operation === 'CLOSE' ? { status: 'CLOSED' }
      : { status: 'CLOSED', executionCalls: 100, receiptCodesDigest: sha256Hex(codes) });
    for (const short of [0, 1]) {
      const measured = counter(resultCode => F({ resultCode }));
      const limits = { maxCommands: 7, maxInputBytes: 4096, maxLineBytes: 1024,
        maxOutputBytes: Buffer.byteLength(before + final) - short, closeWaitMs: 100 };
      const { outcome, wire } = await runControlStream([activate, ...statuses, end], limits, {
        activateOriginalCommittedFunding: F(async () => {
          for (const code of codes) measured.service.execute(code);
          return admitted;
        }),
      }, measured.observation);
      assert.deepEqual([outcome.status, outcome.exitCode], short ? ['INPUT_REFUSED', 1] : ['CLOSED', 0]);
      assert.equal(outcome.providerClosedObserved && outcome.auxiliaryClosedObserved, true);
      assert.equal(wire, short ? before : before + final);
      if (operation === 'CLOSE_RECEIPTS') assert.throws(() => measured.service.execute('late'));
    }
  }
});

check('provider-status-output-refusal-stops-before-the-next-operation', async () => {
  const status = { version: 1, id: 's'.repeat(128), operation: 'STATUS', argument: null };
  const next = { ...status, id: 'resume', operation: 'RESUME' };
  const limits = { maxCommands: 2, maxInputBytes: 1024, maxLineBytes: 256, maxOutputBytes: 4096, closeWaitMs: 100 };
  let resumed = 0;
  const { outcome, wire } = await runControlStream([status, next], limits, {
    resumeOriginalSettlement: F(async () => { resumed++; }),
  });
  assert.equal(outcome.status, 'INPUT_REFUSED');
  assert.equal(wire, startLine);
  assert.equal(resumed, 0);
});

check('provider-reply-budget-does-not-clear-uncertain-close-or-write-results', async () => {
  const lost = await observeReceiptClose(counter(() => {}).observation, {
    write: async s => { if (s.writes.length === 2) throw new Error('declared close reply loss'); },
  });
  assert.equal(lost.outcome.status, 'HELD');
  assert.equal(lost.outcome.outputOutcomeUnknown, true);
  assert.equal(lost.writes.length, 2);
  const limits = { maxCommands: 1, maxInputBytes: 512, maxLineBytes: 256, maxOutputBytes: 256, closeWaitMs: 100 };
  // RESUME has already entered the provider, even if its result cannot fit.
  let resumed = 0;
  const continued = await runControlStream([{ version: 1, id: 'resume', operation: 'RESUME', argument: null }], limits, {
    resumeOriginalSettlement: F(async () => { resumed++; return F({ detail: 'x'.repeat(100) }); }),
  });
  assert.equal(continued.outcome.status, 'HELD');
  assert.equal(continued.wire, startLine);
  assert.equal(resumed, 1);
  for (const stage of ['observation', 'channel', 'late']) {
    const measured = counter(() => F({ resultCode: 'invalid' }));
    if (stage === 'observation') measured.service.execute('invalid');
    const { s, ports } = issuedProviderCliDataFixture({ input: [closeReceipts], closeChannel: async () => {
      if (stage === 'channel') throw new Error('declared channel close loss');
      if (stage === 'late') assert.throws(() => measured.service.execute('late'));
    } });
    const owner = createIssuedProviderOperatorControl({ mode: 'FRESH', limits, operationBudgetMs: 1000,
      ports, receiptObservation: measured.observation });
    const result = await owner.run();
    assert.equal(result.status, 'HELD');
    assert.equal(result.outputOutcomeUnknown, false);
    assert.deepEqual(s.writes.map(frame => frame.operation), ['START']);
    assert.equal(s.trace.filter(step => step === 'channel-close').length, 1);
  }
});

check('provider-control-sizing-keeps-the-expired-receipt-contract-closed', () => {
  assert.deepEqual(captureIssuedExpiredFundingResult(late, lateIdentity), late);
  for (const key of Object.keys(late)) {
    const changed = { ...late, [key]: late[key] === null ? 0 : late[key] === false ? true : null };
    assert.throws(() => captureIssuedExpiredFundingResult(changed, lateIdentity), /ISSUED_EXPIRED_ORIGINAL_FUNDING/);
  }
  for (const id of ['startup', 'shutdown', 'a'.repeat(129), 'a b', null]) {
    assert.throws(() => measureIssuedProviderControlReplies(id));
  }
});

check('fresh-provider-reserves-startup-and-late-funding-before-tls-but-recovery-does-not', async () => {
  const raw = JSON.parse((await fixture()).providerProfile);
  const decode = () => decodeIssuedProviderOperatorBootstrap(canonicalJson(raw));
  Object.assign(raw.control, minimumControl('a'));
  assert.equal(decode().applicationMode, 'FRESH');
  for (const field of ['maxLineBytes', 'maxOutputBytes']) {
    raw.control[field]--;
    assert.throws(decode, { code: 'ISSUED_PROVIDER_CONTROL_LIMITS' });
    raw.control[field]++;
  }
  Object.assign(raw.control, { maxInputBytes: 512, maxLineBytes: 512, maxOutputBytes: 650 });
  assert.throws(decode, { code: 'ISSUED_PROVIDER_CONTROL_LIMITS' });
  raw.recovery = { boundRowDigest: 'sha256:' + 'b'.repeat(64), outcomeRecordDigest: 'sha256:' + 'c'.repeat(64) };
  for (const mode of ['RECORDED', 'JOURNAL', 'WITNESSED']) {
    raw.applicationMode = mode;
    if (mode === 'WITNESSED') raw.witness = { directory: '/synthetic/provider/witness',
      expectedDevice: '1', mode: 'READ_EXISTING' };
    assert.equal(decode().applicationMode, mode);
  }
});

check('provider-control-delivers-the-largest-expired-receipt-followed-by-eof', async () => {
  for (const id of ['a', 'b'.repeat(128)]) {
    const limits = minimumControl(id);
    const result = await runActivation(id, limits);
    assert.equal(result.outcome.status, 'CLOSED');
    assert.equal(result.calls, 1);
    assert.equal(result.wire, startLine + reply(id, 'ACTIVATE', late));
    assert.equal(Buffer.byteLength(result.wire), limits.maxOutputBytes);
  }
});

check('provider-control-declines-long-activation-before-entry-one-byte-short', async () => {
  const id = 'b'.repeat(128);
  for (const field of ['maxLineBytes', 'maxOutputBytes']) {
    const limits = minimumControl(id);
    limits[field]--;
    const result = await runActivation(id, limits);
    assert.equal(result.outcome.status, 'INPUT_REFUSED');
    assert.equal(result.calls, 0);
    assert.equal(result.wire, startLine);
  }
});

check('provider-resume-reserves-the-longest-reply-before-observing-the-original', async () => {
  const statuses = Array.from({ length: 8 }, (_, i) => ({ version: 1, id: 's' + i, operation: 'STATUS', argument: null }));
  const view = { phase: 'OPEN', held: false, released: false, activeOperations: 0 };
  const before = startLine + statuses.map(c => reply(c.id, c.operation, view)).join('');
  const resume = { version: 1, id: 'r'.repeat(128), operation: 'RESUME', argument: null };
  const frame = phase => reply(resume.id, 'RESUME', { phase, authority: 'NONE' });
  const maximum = Buffer.byteLength(before + frame('EXHAUSTED'));
  for (const short of [false, true]) {
    const { s, send } = await issuedProviderDataFixture({ pending: true });
    try {
      send(issuedProviderFundingRequest(true));
      await issuedProviderFlush();
      assert.equal(s.root.snapshot().binding.officialPhase, 'PENDING');
      const limits = { ...minimumControl('a'), maxCommands: statuses.length + 1, maxOutputBytes: maximum - Number(short) };
      const { outcome, wire } = await runControlStream([...statuses, resume], limits, {
        resumeOriginalSettlement: s.root.resumeOriginalSettlement,
      });
      const state = s.root.snapshot();
      assert.equal(state.pendingObservations, short ? 0 : 1);
      assert.equal(state.binding.officialPhase, short ? 'PENDING' : 'SETTLED');
      assert.deepEqual([s.paid, s.serviceCreates, s.model.exportState().grants.length], [1, 0, 0]);
      assert.equal(outcome.status, short ? 'INPUT_REFUSED' : 'CLOSED');
      assert.equal(outcome.commands, statuses.length + Number(!short));
      assert.equal(wire, short ? before : before + frame('SETTLED'));
    } finally { await s.root.close(); }
  }
});

check('provider-resume-charges-actual-pending-bytes-and-fits-exhaustion-exactly', async () => {
  const commands = Array.from({ length: 12 }, (_, i) => ({ version: 1, id: 'r' + i, operation: 'RESUME', argument: null }));
  const results = commands.map((_, i) => F({ phase: i === commands.length - 1 ? 'EXHAUSTED' : 'PENDING', authority: 'NONE' }));
  const frames = commands.map((c, i) => reply(c.id, c.operation, results[i]));
  const maximum = Buffer.byteLength(startLine + frames.join(''));
  for (const short of [false, true]) {
    let observations = 0;
    const limits = { ...minimumControl('a'), maxCommands: commands.length, maxOutputBytes: maximum - Number(short) };
    const { outcome, wire } = await runControlStream(commands, limits, {
      resumeOriginalSettlement: F(async () => results[observations++]),
    });
    assert.equal(observations, commands.length - Number(short));
    assert.equal(outcome.commands, observations);
    assert.equal(outcome.status, short ? 'INPUT_REFUSED' : 'CLOSED');
    assert.equal(wire, startLine + frames.slice(0, observations).join(''));
  }
});

check('provider-resume-preserves-unknown-close-and-write-outcomes', async () => {
  const id = 'r'.repeat(128);
  const input = [canonicalJson({ version: 1, id, operation: 'RESUME', argument: null })];
  const bytes = Buffer.byteLength(startLine + reply(id, 'RESUME', { phase: 'EXHAUSTED', authority: 'NONE' }));
  for (const short of [false, true]) {
    const { s, ports } = issuedProviderCliDataFixture({
      input,
      operation: async () => F({ phase: 'PENDING', authority: 'NONE' }),
      write: async state => { if (state.writes.length === 2) throw new Error('declared write loss'); },
      closeChannel: async () => { if (short) throw new Error('declared close loss'); },
    });
    const limits = { maxCommands: 1, maxInputBytes: 512, maxLineBytes: 256,
      maxOutputBytes: bytes - Number(short), closeWaitMs: 100 };
    const owner = createIssuedProviderOperatorControl({ mode: 'FRESH', limits, operationBudgetMs: 1000, ports });
    const outcome = await owner.run();
    assert.deepEqual([outcome.status, outcome.exitCode, outcome.outputOutcomeUnknown], ['HELD', 4, !short]);
    assert.deepEqual(s.operations, short ? [] : ['RESUME']);
    assert.equal(s.writes.length, short ? 1 : 2);
  }
});

async function journalCommand(operation, mode, pending, limits = {}, fault = null) {
  const first = operation === 'RECOVER_FIRST';
  const f = originalJournalObservationDataFixture({ phase: first ? 'FIRST_IN_FLIGHT' : 'PENDING', maximum: 1 });
  const witnesses = [];
  const witness = F({
    retain: F(raw => { witnesses.push(raw); return raw; }),
    read: F(raw => witnesses.find(value => value === raw)),
    readAll: F(() => F([...witnesses])),
  });
  const owner = mode === 'WITNESSED'
    ? createWitnessedOriginalFundingJournalObservation({ ...f.configuration, witness }) : f.owner;
  const { owner: stores } = createIssuedProviderStoreOwnerDataFixture({
    methods: F(['recoverOriginalFundingFirstResult', 'reconcileOriginalFunding']),
    shape: root => {
      root.recoverOriginalFundingFirstResult = owner.recoverFirstResult;
      root.reconcileOriginalFunding = owner.observe;
    },
    close: async state => { await owner.close(); state.rootClosed = true; },
  });
  f.s.journal.revision = Number.MAX_SAFE_INTEGER;
  if (pending) {
    f.s.journal.entry.evidenceState = 'SUBMISSION_ACKNOWLEDGED';
    f.s.journal.entry.momentumEvidence = null;
  }
  const input = [
    canonicalJson({ version: 1, operation: 'STATUS', id: 'prior', argument: null }),
    canonicalJson({ version: 1, operation, id: 'j'.repeat(128), argument: null }),
  ];
  const { s, ports } = issuedProviderCliDataFixture({
    mode, input,
    write: async state => { if (fault === 'write' && state.writes.length === 3) throw new Error('declared write loss'); },
    closeChannel: async () => { if (fault === 'close') throw new Error('declared close loss'); },
  });
  const control = createIssuedProviderOperatorControl({
    mode, operationBudgetMs: 1000,
    limits: { maxCommands: 2, maxLineBytes: 16384, maxInputBytes: 32768, maxOutputBytes: 32768, closeWaitMs: 100, ...limits },
    ports: F({ ...ports, startProvider: stores.start,
      recoverOriginalFundingFirstResult: stores.recoverOriginalFundingFirstResult, reconcileOriginalFunding: stores.reconcileOriginalFunding,
      closeProvider: F(async () => { await stores.close(); await ports.closeProvider(); }) }),
  });
  const outcome = await control.run();
  assert.equal(stores.snapshot().released, true);
  return { outcome, replies: s.writes, state: f.s, original: f.d.raw, witnesses, view: owner.snapshot() };
}

async function journalBounds(operation) {
  const first = operation === 'RECOVER_FIRST';
  for (const mode of ['JOURNAL', 'WITNESSED']) {
    const lengths = [];
    for (const pending of [true, false]) {
      const { outcome, replies, state, witnesses } = await journalCommand(operation, mode, pending);
      assert.equal(outcome.status, 'CLOSED');
      assert.equal(replies.length, 3);
      const { history, recoveryExpectation } = replies[2].result;
      assert.equal(history.recordJson, state.raw);
      assert.equal(history.recordDigest, recoveryExpectation.outcomeRecordDigest);
      assert.equal(history.phase, pending ? (first ? 'PENDING' : 'EXHAUSTED') : 'SETTLED');
      assert.equal(history.observations, first ? 0 : 1);
      assert.equal(state.writes, first ? 1 : 2);
      assert.equal(witnesses.length, mode === 'WITNESSED' ? state.writes : 0);
      lengths.push(replies.map(value => Buffer.byteLength(canonicalJson(value))));
    }
    const longest = Number(lengths[1][2] > lengths[0][2]);
    const [start, prior, line] = lengths[longest];
    const total = start + prior + line + 3;
    for (const max of [{ maxLineBytes: line }, { maxOutputBytes: total, maxLineBytes: line + 1 }]) {
      const exact = await journalCommand(operation, mode, longest === 0, max);
      assert.equal(exact.outcome.status, 'CLOSED');
      assert.equal(Buffer.byteLength(canonicalJson(exact.replies[2])), line);
      const key = max.maxOutputBytes ? 'maxOutputBytes' : 'maxLineBytes';
      // Even the smaller eventual branch must wait for space for both.
      const short = await journalCommand(operation, mode, longest !== 0, { ...max, [key]: max[key] - 1 });
      assert.deepEqual([short.outcome.status, short.outcome.commands, short.outcome.outputOutcomeUnknown],
        ['INPUT_REFUSED', 2, false]);
      assert.deepEqual(short.replies, exact.replies.slice(0, 2));
      assert.equal(short.state.raw, short.original);
      assert.equal(short.state.writes + short.state.journalReads + short.witnesses.length + short.view.firstResultEntries, 0);
      assert.equal(short.view.closed && short.view.providerClosed && !short.view.held, true);
    }
  }
}
check('provider-journal-reserves-first-recovery-before-recording-a-result', () => journalBounds('RECOVER_FIRST'));
check('provider-journal-reserves-reconciliation-before-spending-an-observation', () => journalBounds('RECONCILE'));
check('provider-journal-preserves-unknown-write-and-close-outcomes', async () => {
  for (const fault of ['write', 'close']) {
    const r = await journalCommand('RECONCILE', 'WITNESSED', false, { maxLineBytes: fault === 'write' ? 16384 : 256 }, fault);
    assert.deepEqual([r.outcome.status, r.outcome.exitCode, r.outcome.outputOutcomeUnknown], ['HELD', 4, fault === 'write']);
    assert.equal(r.state.writes, fault === 'write' ? 2 : 0);
    assert.equal(r.witnesses.length, r.state.writes);
  }
});
check('provider-journal-refuses-foreign-and-reused-reply-budgets', async () => {
  const { owner, s } = originalJournalObservationDataFixture({ phase: 'FIRST_IN_FLIGHT' });
  const budget = createOriginalJournalReplyBudget(1);
  await assert.rejects(owner.recoverFirstResult(F({})));
  await assert.rejects(owner.recoverFirstResult(budget, budget));
  assert.equal(s.closeCalls, 0);
  assert.equal((await owner.recoverFirstResult(budget)).status, 'OUTPUT_REFUSED');
  await assert.rejects(owner.recoverFirstResult(budget));
  assert.equal(owner.snapshot().operations, 1);
  assert.equal(s.writes + s.journalReads, 0);
  assert.equal((await owner.recoverFirstResult()).history.phase, 'SETTLED');
  await owner.close();
});

check('provider-control-charges-the-prior-resume-reply-before-activation', async () => {
  const resume = { version: 1, id: 'r', operation: 'RESUME', argument: null };
  const pending = reply('r', 'RESUME', { phase: 'PENDING', authority: 'NONE' });
  const limits = { ...minimumControl('a'), maxCommands: 2 };
  limits.maxOutputBytes += Buffer.byteLength(pending);
  const exact = await runActivation('a', limits, [resume]);
  assert.equal(exact.outcome.status, 'CLOSED');
  assert.equal(exact.calls, 1);
  assert.equal(exact.wire, startLine + pending + reply('a', 'ACTIVATE', late));
  const short = await runActivation('a', { ...limits, maxOutputBytes: limits.maxOutputBytes - 1 }, [resume]);
  assert.equal(short.outcome.status, 'INPUT_REFUSED');
  assert.equal(short.calls, 0);
  assert.equal(short.wire, startLine + pending);
});

check('provider-control-limits-fit-the-complete-start-activate-close-transcript', async () => {
  const input = await fixture();
  const expected = plan(capture(input));
  const { activationCommand, closeCommand, startupReply, activationReply, closeReply } = expected;
  const lateReply = reply(JSON.parse(activationCommand).id, 'ACTIVATE', late);
  assert.ok(Buffer.byteLength(lateReply) > Buffer.byteLength(activationReply));
  const maxLineBytes = Buffer.byteLength(lateReply) - 1;
  const limits = {
    maxCommands: 2,
    maxInputBytes: Math.max(maxLineBytes, Buffer.byteLength(activationCommand + closeCommand)),
    maxOutputBytes: Buffer.byteLength(startupReply + lateReply + closeReply),
    maxLineBytes,
  };
  const withLimits = overrides => {
    const candidate = { ...input };
    edit(candidate, 'providerProfile', profile => Object.assign(profile.control, overrides));
    return candidate;
  };
  assert.deepEqual(plan(capture(withLimits(limits))), expected);
  for (const name of Object.keys(limits)) {
    assert.throws(() => capture(withLimits({ ...limits, [name]: limits[name] - 1 })),
      { stage: 'PROVIDER_CONTROL_LIMITS' }, name);
  }
});

async function observerExample(source, generationCommitment = 'sha256:' + 'a'.repeat(64), split = false) {
  const { commands, originalFunding, selected, target } = await observerFundingFixture(source);
  const { serializedCheckpoint, expectedPins } = commands[3].input.originalPayment;
  const { originalBytes } = restoreOriginalPaymentCheckpoint(serializedCheckpoint, expectedPins);
  const { transaction } = decodeB64Json(originalBytes.paymentPayload,
    { maxEncodedBytes: 5464, maxDecodedBytes: 4096 }).payload;
  assert.equal(transaction.hash, expectedPins.binding.paymentHash);
  assert.equal(originalFunding.transactionId, 'zenontx:' + transaction.hash);
  assert.equal(transaction.momentumAcknowledged.height, 100);

  // Start with declared authority fields. No public key or envelope is evaluated.
  const { chainProfile, confirmationPolicy, recordDigest: authorityRecordDigest } = selected.authorityProfile;
  const bootstrapCheckpoint = { height: 103, hash: '37'.repeat(32) };
  const initialState = createZenonFundingObserverState({
    observerPolicy: { policyId: 'zenon.injected-observer', policyVersion: 1, verifierVersion: 1 },
    authorityGeneration: { generationId: 'generation.fixture', generationVersion: 1,
      generationCommitment },
    chainProfile, confirmationPolicy, target, checkpoint: bootstrapCheckpoint,
    catchUp: { maximumPageEntries: 2, maximumBackfillSpan: 2, maximumMembersPerMomentum: 1 },
  });
  const { observerRecordId, targetBindingDigest, authorityGeneration, observerPolicy } = initialState;
  const sourceBinding = F({ sourcePolicyCommitment: 'sha256:' + 'b'.repeat(64), authorityGeneration,
    chainProfile: initialState.chainProfile, bootstrapCheckpoint: initialState.checkpoint });
  const authorityRecord = F({ ...sourceBinding, observerPolicy, confirmationPolicy: initialState.confirmationPolicy,
    authorityRecordDigest });
  const expectedRecordKey = deriveZenonFundingObserverStoreRecordKey(observerRecordId, targetBindingDigest, authorityRecordDigest);
  const { unsignedFundingEvidence } = selected.attestation.request;
  const { momentumHash, observedConfirmations } = unsignedFundingEvidence.inclusionEvidence;
  assert.equal(observedConfirmations, 2);

  // Derive the expected candidate via the state transitions. The replay
  // below must reach it independently from the buyer's original block.
  const frontier = { height: 105, hash: '39'.repeat(32) };
  const members = [{ transactionId: target.transactionId, targetBindingDigest }];
  const momentums = [
    { height: 104, hash: momentumHash, previousHash: bootstrapCheckpoint.hash, members },
    { ...frontier, previousHash: momentumHash, members: [] },
  ];
  const context = { observerRecordId, targetBindingDigest, authorityGeneration, chainProfile };
  function observePage(state, entries) {
    const { height, hash } = entries.at(-1);
    const frontier = { height, hash };
    const { state: lineage } = applyZenonFundingMomentumVersionLineage({
      state, expectedRevision: state.revision, maxV1Height: height, minV2Height: null,
    });
    const expectedRevision = lineage.revision;
    const { plan } = planZenonFundingObserverBackfill({
      state: lineage, expectedRevision, ...context, source: {
        status: 'AVAILABLE', frontier, checkpointHash: state.checkpoint.hash,
      },
    });
    return applyZenonFundingObserverPage({
      state: lineage, expectedRevision, plan, page: {
        pageVersion: 1, ...context, planId: plan.planId, startCheckpoint: state.checkpoint, frontier, entries,
      },
    }).state;
  }
  const paged = observePage(initialState, split ? [momentums[0]] : momentums);
  const { state: included } = applyZenonFundingInclusionObservation({
    state: paged, expectedRevision: 2, ...context, observation: { status: 'FOUND',
      transactionId: target.transactionId, targetBindingDigest, momentumHeight: 104, momentumHash,
      pageDigest: paged.catchUp.lastAppliedPage.pageDigest },
  });
  const candidate = projectZenonFundingObservationCandidate(split ? observePage(included, [momentums[1]]) : included);
  const commit = (kind, value) => 'sha256:' + sha256Hex('zenon-x402:funding-provider-attestation-' + kind + '-v1\0'
    + canonicalJson(value));
  const request = { authorityRecordDigest, unsignedFundingEvidence,
    audienceDigest: commit('audience', target), candidateDigest: commit('candidate', candidate),
    inclusionAuthorizationId: candidate.inclusionAuthorizationId };
  const rawMomentum = ({ height, hash }, previousHash, content = []) => ({
    version: 1, chainIdentifier: transaction.chainIdentifier, height, hash, previousHash, timestamp: height, content,
    changesHash: '0'.repeat(64), data: '', producer: 'producer.fixture', publicKey: '', signature: '',
  });
  const checkpoint = rawMomentum(bootstrapCheckpoint, '0'.repeat(64));
  const header = { address: transaction.address, hash: transaction.hash, height: transaction.height };
  const inclusionMomentum = rawMomentum(momentums[0], checkpoint.hash, [header]);
  const end = rawMomentum(frontier, inclusionMomentum.hash);
  const accountBlock = { ...transaction, confirmationDetail: {
    numConfirmations: 2, momentumHeight: 104, momentumHash, momentumTimestamp: inclusionMomentum.timestamp,
  } };
  const reply = { checkpoint, frontier: end, momentums: { count: 2, list: [inclusionMomentum, end] },
    inclusionMomentum, accountBlock };
  return { initialState, sourceBinding, expectedRecordKey, authorityRecord, request, reply, accountBlock,
    unsignedFundingEvidence, end };
}

check('linux-provider-replays-the-original-buyer-block-at-the-first-confirmation-threshold', async () => {
  const { initialState, sourceBinding, expectedRecordKey, authorityRecord, request, reply, accountBlock,
    unsignedFundingEvidence, end } = await observerExample();
  function replay(block, evidence = unsignedFundingEvidence, observerRevision = 3, expectedRevision = 0) {
    return replaySelectedObserver({ initialState, sourceBinding, database: { expectedRecordKey },
      observations: [{ expectedRevision, reply: JSON.stringify({ ...reply, accountBlock: block }) }],
      attestation: { authorityRecord, observerRevision, outboxRevision: 1,
        request: { ...request, unsignedFundingEvidence: evidence } } });
  }
  assert.equal(replay(accountBlock), undefined);
  assert.throws(() => replay(accountBlock, unsignedFundingEvidence, 4));
  assert.throws(() => replay(accountBlock, unsignedFundingEvidence, 3, 1));
  for (const changed of [{ hash: 'ef'.repeat(32) }, { amount: '6' }, { data: Buffer.alloc(32).toString('base64') }]) {
    assert.throws(() => replay({ ...accountBlock, ...changed }), /OBSERVATION_PRODUCER_TARGET_MISMATCH/u);
  }
  for (const changed of [{ momentumHash: end.hash }, { momentumHeight: end.height }, { observedConfirmations: 3 }]) {
    assert.throws(() => replay(accountBlock, { ...unsignedFundingEvidence,
      inclusionEvidence: { ...unsignedFundingEvidence.inclusionEvidence, ...changed } }),
    /FIXTURE_OBSERVER_CANDIDATE_MISMATCH/u);
  }
  assert.equal(initialState.revision, 0);
});

function dataCommitment(kind, value) {
  return 'sha256:' + sha256Hex('zenon-x402:funding-provider-attestation-' + kind + '-v1\0' + canonicalJson(value));
}

function requestData({ unsignedFundingEvidence, attestationId, ...base }) {
  const identity = { ...base, unsignedFundingEvidenceDigest: dataCommitment('evidence', unsignedFundingEvidence) };
  return { ...identity, unsignedFundingEvidence, attestationId: dataCommitment('id', identity) };
}

export async function observerPreparationExample(split = false) {
  const { input, observerInput } = await observedPurchaseExample(split);
  return { providerProfile: input.providerProfile, ...observerInput };
}

// Share the exact original buyer command bytes with the candidate example.
export async function observedPurchaseExample(split) {
  let generation;
  const { input } = await createApiCreditLinuxProviderDataFixture(profile => {
    generation = { providerAuthorityId: 'provider.fixed', generationId: 'generation.fixture', generationVersion: 1,
      keyId: 'declared.public', algorithm: 'Ed25519', publicKey: Buffer.alloc(32, 7).toString('base64url'),
      network: profile.network, chainProfile: profile.chainProfile, confirmationPolicy: profile.confirmationPolicy,
      observerPolicy: { policyId: 'zenon.injected-observer', policyVersion: 1, verifierVersion: 1 },
      bootstrapCheckpoint: { height: 103, hash: '37'.repeat(32) }, sourcePolicyCommitment: 'sha256:' + 'b'.repeat(64) };
    return { ...generation, authorityRecordVersion: 1, authorityProfileId: profile.profileId,
      authorityProfileVersion: profile.profileVersion, verifierVersion: profile.verifierVersion,
      maximumAttestationBytes: 4096, maximumCanonicalBytes: 8192, maximumInitialAgeSeconds: 60,
      maximumFutureSkewSeconds: 5, maximumValiditySeconds: 300 };
  });
  const generationCommitment = dataCommitment('generation', generation);
  const example = await observerExample(input, generationCommitment, split);
  const { keyId, bootstrapCheckpoint, sourcePolicyCommitment } = generation;
  const { observerRecordId, targetBindingDigest } = example.initialState;
  const request = requestData({ ...example.request, requestVersion: 1,
    requestType: 'zenon-funding-provider-attestation-request', recordKey: example.expectedRecordKey,
    generationCommitment, observerRecordId, targetBindingDigest, keyId, bootstrapCheckpoint, sourcePolicyCommitment });
  const envelope = { envelopeVersion: 1, attestationId: request.attestationId, keyId, issuedAt: 15, validUntil: 75,
    signature: 'A'.repeat(86) };
  const { reply } = example;
  const first = { ...reply, frontier: reply.inclusionMomentum, momentums: { count: 1, list: [reply.inclusionMomentum] },
    accountBlock: { ...reply.accountBlock, confirmationDetail: { ...reply.accountBlock.confirmationDetail, numConfirmations: 1 } } };
  const second = { ...reply, checkpoint: reply.inclusionMomentum, momentums: { count: 1, list: [reply.frontier] } };
  return { input, observerInput: { request: canonicalJson(request), envelope: canonicalJson(envelope),
    replies: canonicalJson((split ? [first, second] : [reply]).map(item => JSON.stringify(item))) } };
}

check('linux-observer-prepares-exact-replies-and-pins-without-attesting', async () => {
  const input = await observerPreparationExample();
  const result = prepareLinuxObserverFixture(input);
  const request = JSON.parse(input.request);
  const { transactionHash, momentumHeight, momentumHash } = request.unsignedFundingEvidence.inclusionEvidence;
  assert.equal(result.observerRecordKey, request.recordKey);
  assert.equal(result.inclusion, canonicalJson({ transactionHash, momentumHeight, momentumHash }));
  assert.equal(result.authority, 'NONE');
  assert.equal(result.attestationVerification, 'NOT_ESTABLISHED');
  const expected = canonicalJson({ version: 2, observations: [{ expectedRevision: 0, reply: JSON.parse(input.replies)[0] }],
    attestation: { observerRevision: 3, outboxRevision: 1, request, envelope: JSON.parse(input.envelope) } }) + '\n';
  assert.equal(result.observerPreparation, expected);
  assert.deepEqual(result.observerPreparationPin, { bytes: Buffer.byteLength(expected), sha256: sha256Hex(expected) });
});

check('linux-observer-derives-revisions-from-each-applied-reply', async () => {
  const input = await observerPreparationExample(true);
  const replies = JSON.parse(input.replies);
  const result = prepareLinuxObserverFixture(input);
  const fixture = JSON.parse(result.observerPreparation);
  assert.deepEqual(fixture.observations.map(item => item.reply), replies);
  assert.deepEqual(fixture.observations.map(item => item.expectedRevision), [0, 3]);
  assert.equal(fixture.attestation.observerRevision, 5);
  const single = await observerPreparationExample();
  assert.throws(() => prepareLinuxObserverFixture({ ...input, replies: single.replies }), /FIXTURE_OBSERVER_CANDIDATE_MISMATCH/u);
  for (const invalid of [[replies[0]], replies.toReversed(), [replies[0], ...replies]]) {
    assert.throws(() => prepareLinuxObserverFixture({ ...input, replies: canonicalJson(invalid) }));
  }
});

check('linux-observer-refuses-drift-even-with-recomputed-request-digests', async () => {
  const input = await observerPreparationExample();
  const original = JSON.parse(input.request);
  const changed = 'sha256:' + 'e'.repeat(64);
  for (const patch of [{ generationCommitment: changed }, { recordKey: changed }, { candidateDigest: changed },
    { targetBindingDigest: changed }, { authorityRecordDigest: changed }, { sourcePolicyCommitment: changed },
    { unsignedFundingEvidence: { ...original.unsignedFundingEvidence, amount: '6' } }]) {
    const request = requestData({ ...original, ...patch });
    const envelope = { ...JSON.parse(input.envelope), attestationId: request.attestationId };
    assert.throws(() => prepareLinuxObserverFixture({ ...input, request: canonicalJson(request), envelope: canonicalJson(envelope) }));
  }
  const reply = JSON.parse(JSON.parse(input.replies)[0]);
  reply.accountBlock.amount = '6';
  assert.throws(() => prepareLinuxObserverFixture({ ...input, replies: canonicalJson([JSON.stringify(reply)]) }),
    /OBSERVATION_PRODUCER_TARGET_MISMATCH/u);
});

check('linux-observer-requires-bounded-canonical-data-and-the-independent-envelope', async () => {
  const input = await observerPreparationExample();
  const envelope = JSON.parse(input.envelope);
  for (const change of [{ attestationId: 'sha256:' + 'e'.repeat(64) }, { keyId: 'other' }, { validUntil: 15 },
    { validUntil: 316 }, { signature: '' }, { signature: 'A'.repeat(85) + 'B' }, { extra: 1 }]) {
    assert.throws(() => prepareLinuxObserverFixture({ ...input, envelope: canonicalJson({ ...envelope, ...change }) }));
  }
  for (const replies of [[], [null], [''], [{}], ['\ud800'], [' '.repeat(262144)], Array(5).fill(JSON.parse(input.replies)[0])]) {
    assert.throws(() => prepareLinuxObserverFixture({ ...input, replies: canonicalJson(replies) }));
  }
  for (const key of Object.keys(input)) {
    assert.throws(() => prepareLinuxObserverFixture({ ...input, [key]: input[key] + '\n' }));
  }
  let calls = 0;
  assert.throws(() => prepareLinuxObserverFixture({ ...input, get request() { calls++; return input.request; } }));
  assert.equal(calls, 0);
  const provider = JSON.parse(input.providerProfile);
  provider.funding.pendingObservationMode = 'ORIGINAL_RPC';
  assert.throws(() => prepareLinuxObserverFixture({ ...input, providerProfile: canonicalJson(provider) }));
  assert.throws(() => prepareLinuxObserverFixture({ ...input, revision: '0' }));
});

check('linux-observer-preparation-requires-the-exact-request-and-known-close', () => {
  const request = { attestationId: 'declared-attestation', funding: 'original-funding' };
  const selected = {
    database: { expectedRecordKey: 'original-observer' },
    transactionId: 'original-transaction',
    sourceBinding: Object.freeze({}),
    observations: [{ expectedRevision: 0, reply: 'declared-observation' }],
    attestation: { observerRevision: 2, outboxRevision: 1, request,
      envelope: { attestationId: request.attestationId } },
  };
  for (const mode of ['ready', 'changed-request', 'refused-commit', 'uncertain-close']) {
    const calls = [];
    const store = {
      load() {
        const prepared = calls.includes('apply');
        return { recordKey: selected.database.expectedRecordKey,
          state: { target: { transactionId: selected.transactionId }, revision: prepared ? 2 : 0 },
          outbox: { status: prepared ? 'PREPARED' : 'NONE', revision: prepared ? 1 : 0 } };
      },
      peekPreparedAttestation() {
        calls.push('peek');
        return mode === 'changed-request' ? { ...request, funding: 'different-funding' } : request;
      },
      commitAuthenticatedEnvelope(input) {
        calls.push('commit');
        assert.deepEqual(input, { expectedObserverRevision: 2, expectedOutboxRevision: 1,
          attestationId: request.attestationId, envelope: selected.attestation.envelope, nowEpochSeconds: 10 });
        return { disposition: mode === 'refused-commit' ? 'EQUIVOCATED' : 'READY' };
      },
      close() {
        calls.push('close');
        if (mode === 'uncertain-close') throw Error('declared close uncertainty');
      },
    };
    const prepare = () => prepareSelectedObserver(selected, {
      open(options) { assert.equal(options, selected.database); calls.push('open'); return store; },
      createProducer({ fundingObserverStore }) {
        assert.equal(fundingObserverStore, store);
        return { apply(observation) {
          assert.deepEqual(observation, { ...selected.observations[0], sourceBinding: selected.sourceBinding });
          calls.push('apply');
          return { status: 'APPLIED' };
        } };
      },
      check() {},
      nowEpochSeconds: () => 10,
    });
    if (mode === 'ready') assert.deepEqual(prepare(), { version: 1, status: 'RETAINED_OBSERVER_READY', authority: 'NONE' });
    else assert.throws(prepare);
    assert.deepEqual(calls, mode === 'changed-request'
      ? ['open', 'apply', 'peek', 'close']
      : ['open', 'apply', 'peek', 'commit', 'close']);
  }
});

check('linux-provider-selection-binds-the-same-ten-independent-text-inputs',async()=>{
  const input=await fixture(),s=capture(input).summary;assert.equal(s.version,5);assert.equal(s.status,'PREFLIGHT_PASS');
  assert.equal(Object.keys(s.inputPins).length,10);assert.equal(s.commandFrames,106);assert.equal(s.distinctRequests,100);
  assert.equal(s.providerProcesses,1);assert.equal(s.journalSetupProcesses,1);assert.equal(s.providerActivationCommands,1);
  assert.equal(s.afterBuyerReply,2);assert.equal(s.providerBeforeCredential,true);assert.equal(s.providerClosedBeforeLedgerProbe,true);
  assert.ok(Buffer.byteLength(JSON.stringify(s)+'\n')<=8192);
});
check('linux-provider-requires-the-execution-receipt-template-for-its-live-product', async () => {
  const input = await fixture();
  const placeholder = 'sha256:' + '0'.repeat(64), declaredCode = 'sha256:' + '1'.repeat(64);
  assert.equal(capture(input).summary.receiptCodesDeferred, true);
  const fixed = { ...input, runReplies: input.runReplies.replaceAll(placeholder, declaredCode),
    recoveryReply: input.recoveryReply.replaceAll(placeholder, declaredCode) };
  assert.throws(() => capture(fixed), { stage: 'PROVIDER_RECEIPT_TEMPLATE' });
  const mixed = input.runReplies.replace(placeholder, declaredCode).replace(placeholder, declaredCode);
  assert.throws(() => capture({ ...input, runReplies: mixed }), /API_CREDIT_LINUX_PROVIDER_ACCEPTANCE/u);
});
check('linux-provider-keeps-the-existing-signer-and-budget-observation-bindings',async()=>{
  const token=capture(await fixture());assert.equal(signer(token).summary.version,4);
  assert.equal(token.summary.signerSelectionDigest,signer(token).summary.selectionDigest);
  assert.equal(token.summary.budgetSelectionDigest,signer(token).summary.budgetSelectionDigest);
  assert.notEqual(token.summary.selectionDigest,token.summary.signerSelectionDigest);
});
check('linux-provider-ledger-probe-requires-the-original-ten-input-selection', async () => {
  const selection = await fixture(), input = { version: 1, maximumOpenMs: 8000, selection };
  const admitted = ledgerProbe(input);
  assert.equal(admitted.provider.summary.selectionDigest, capture(selection).summary.selectionDigest);
  assert.equal(admitted.selection.summary.selectionDigest, signer(admitted.provider).summary.selectionDigest);
  const { providerProfile, ...missingProvider } = selection;
  assert.throws(() => ledgerProbe({ ...input, selection: missingProvider }));
  assert.throws(() => ledgerProbe({ ...input, maximumOpenMs: 0 }));
});

async function intakeFixture() {
  const input = await fixture();
  const profile = JSON.parse(input.providerProfile);
  const { recordKey, observerFileName } = JSON.parse(input.providerActivation).argument;
  const { originalPayment } = JSON.parse(input.commands.split('\n')[3]).input;
  const checkpoint = restoreOriginalPaymentCheckpoint(originalPayment.serializedCheckpoint, originalPayment.expectedPins);
  const originalHeader = checkpoint.originalBytes.paymentPayload;
  const transactionHash = checkpoint.binding.paymentHash;
  const requirements = JSON.parse(Buffer.from(checkpoint.originalBytes.paymentRequirements, 'base64'));
  const issuedHeader = Buffer.from(canonicalJson(requirements)).toString('base64');
  assert.notEqual(issuedHeader, checkpoint.originalBytes.paymentRequirements);
  const { resourceUrl, selection, maxPendingReconciliations, authorityRecord } = profile.funding;
  const issuedFrame = { status: 402, paymentRequiredHeader: issuedHeader, body: 'Payment Required' };
  const context = captureOfficialFundingPostCustodyContext({
    issuedFrame, resourceUrl, serviceSelection: selection, maximumPendingReconciliations: maxPendingReconciliations,
  });
  const bound = Object.freeze(Object.assign(Object.create(null), {
    status: 'BOUND', transactionHash, observerRecordKey: recordKey, observerFileName,
  }));
  const entered = createOfficialFundingPostEnteredRecord(context, originalHeader, bound);
  const receipt = { success: true, payer: selection.holderId, transaction: transactionHash, network: requirements.accepts[0].network };
  const headersFor = value => ({ 'PAYMENT-RESPONSE': Buffer.from(JSON.stringify(value)).toString('base64') });
  const settlement = { ...receipt, headers: headersFor(receipt), requirements: requirements.accepts[0] };
  const result = {
    phase: 'INTAKE_BOUND_OFFICIAL_SETTLED', intake: bound, transactionHash, official: { type: 'settled', settlement },
    acknowledgementDomainsIndependent: true, authority: 'NONE', grantActivation: 'NOT_ESTABLISHED', serviceDelivery: 'NOT_ESTABLISHED',
  };
  const settle = (raw, overrides = {}) => createOfficialFundingPostOutcomeRecord(raw, { ...result, ...overrides });
  const outcome = settle(entered);
  const row = { status: 'BOUND', issue: { resourceUrl, selection, frame: issuedFrame, authorityRecord },
    binding: { transactionHash, observerRecordKey: recordKey, observerFileName,
      publication: { paymentPayload: JSON.parse(Buffer.from(originalHeader, 'base64')) } } };
  const read = snapshot => readIntake(capture(input), F(options => {
    assert.deepEqual(options, profile.intakeStore);
    return snapshot;
  }));
  return { input, profile, checkpoint, originalHeader, transactionHash, requirements, issuedFrame, context,
    bound, entered, receipt, headersFor, settlement, settle, outcome, row, read };
}

function startup(profile, revision = 2) {
  const forbid = () => assert.fail('unexpected model work');
  const model = new InMemoryServiceCreditModel({ now: forbid, deriveCost: forbid });
  model.registerOffer(profile.offer);
  const envelope = { schemaVersion: 1, revision, state: model.exportState() };
  return {
    ledger: canonicalJson({ ...envelope, checksum: 'sha256:' + sha256Hex(canonicalJson(envelope)) }),
    execution: canonicalJson({ revision, executionState: createServiceCreditExecutionContract(profile.executionSetup) }),
  };
}

check('handoff-refusal-requires-the-selected-startup-ledger-and-one-settled-intake', async () => {
  const { input, profile, row, outcome, transactionHash } = await intakeFixture();
  const provider = capture(input);
  const { Store, configuration, useDatabase } = await import('./service-credit-ledger-memory.fixture.mjs');
  const { ledger, execution } = startup(profile);
  const trace = useDatabase({ revision: 2, state: JSON.parse(ledger).state, executionState: JSON.parse(execution).executionState });
  const reader = Store.openExistingReadOnly(configuration('refusal-snapshot', 649n));
  const start = trace.length;
  let checks = 0;
  const ports = providerSnapshotPorts(reader, () => { checks++; });
  const intake = F(options => {
    assert.deepEqual(options, profile.intakeStore);
    assert.deepEqual(trace.slice(start).filter(x => ['BEGIN', 'COMMIT', 'close'].includes(x)), ['BEGIN', 'COMMIT', 'close']);
    return { rows: [row], outcome };
  });
  const expected = startupPins(provider);
  const result = readRefusal(provider, ports, intake);
  assert.equal(checks, 1);
  assert.equal(result.status, 'HANDOFF_REFUSAL_STOPPED_PROVIDER_MATCHED');
  assert.equal(result.providerSelectionDigest, provider.summary.selectionDigest);
  assert.deepEqual(result.ledger, { revision: 2, offers: 1, grants: 0, requests: 0, executions: 0,
    pins: expected, atomicSnapshot: true, storeCloseReturned: true });
  assert.equal(result.providerIntake.transactionHash, transactionHash);
  assert.equal(result.providerIntake.officialPhase, 'SETTLED');
  assert.equal(result.snapshotAtomicAcrossStores, false);
  assert.equal(result.physicalRelease, 'NOT_ESTABLISHED');
  assert.equal(result.G1Acceptance, 'NOT_ESTABLISHED');
  assert.equal(result.authority, 'NONE');
  assert.throws(() => readRefusal(provider, ports, intake), { stage: 'STARTUP_LEDGER' });
  assert.equal(checks, 1);
});

check('handoff-refusal-withholds-observation-on-drift-unknown-close-or-pending-intake', async () => {
  const { input, profile, row, entered, settle, outcome } = await intakeFixture();
  const pending = settle(entered, { phase: 'INTAKE_BOUND_OFFICIAL_PENDING', official: { type: 'payment-error', response: {} } });
  const initial = startup(profile);
  const other = structuredClone(profile);
  other.offer.offerVersion++;
  const changed = JSON.parse(initial.execution);
  changed.executionState.generation.state = 'CLOSED';
  for (const [value, closeResult, expected, history = outcome] of [
    [startup(profile, 3), undefined, ['read', 'close']],
    [startup(other), undefined, ['read', 'close']],
    [{ ...initial, execution: canonicalJson(changed) }, undefined, ['read', 'close']],
    [initial, false, ['read', 'close']],
    [null, undefined, ['read']],
    [initial, undefined, ['read', 'close', 'intake'], entered],
    [initial, undefined, ['read', 'close', 'intake'], pending],
  ]) {
    const provider = capture(input), calls = [];
    const ports = {
      snapshot() {
        calls.push('read');
        assert.throws(() => readIntake(provider, intake), { stage: 'INTAKE' });
        return value;
      },
      close() { calls.push('close'); return closeResult; },
    };
    const intake = F(() => { calls.push('intake'); return { rows: [row], outcome: history }; });
    assert.throws(() => readRefusal(provider, ports, intake), /API_CREDIT_LINUX_PROVIDER_ACCEPTANCE/);
    assert.throws(() => readRefusal(provider, ports, intake), { stage: 'STARTUP_LEDGER' });
    assert.throws(() => readIntake(provider, intake), { stage: 'INTAKE' });
    assert.deepEqual(calls, expected);
  }
});

check('linux-provider-intake-probe-requires-the-same-original-and-settled-history', async () => {
  const { input, checkpoint, originalHeader, transactionHash, issuedFrame, context, bound, entered, settle,
    outcome, row, read } = await intakeFixture();
  const provider = capture(input);
  const result = read({ rows: [row], outcome });
  assert.equal(result.originals, 1);
  assert.equal(result.purchaseRequirementsSha256, checkpoint.digests.paymentRequirements);
  assert.equal(result.paymentPayloadSha256, checkpoint.digests.paymentPayload);
  assert.equal(result.officialRecordSha256, sha256Hex(outcome));
  assert.equal(result.transactionHash, transactionHash);
  assert.equal(JSON.stringify(result).includes(bound.observerRecordKey), false);
  assert.equal(JSON.stringify(result).includes(originalHeader), false);
  assert.throws(() => readIntake(provider, F(() => { throw Error('declared close failed'); })), /declared close failed/u);
  assert.throws(() => readIntake(provider, F(() => assert.fail('uncertain read was retried'))),
    /API_CREDIT_LINUX_PROVIDER_ACCEPTANCE/u);
  const reencodedHeader = Buffer.from(canonicalJson(JSON.parse(Buffer.from(originalHeader, 'base64')))).toString('base64');
  assert.notEqual(reencodedHeader, originalHeader);
  for (const candidate of [
    { rows: [], outcome },
    { rows: [row, row], outcome },
    { rows: [row], outcome: null },
    { rows: [row], outcome: entered },
    { rows: [row], outcome: settle(createOfficialFundingPostEnteredRecord(context, reencodedHeader, bound)) },
    { rows: [{ ...row, binding: { ...row.binding, transactionHash: 'a'.repeat(64) } }], outcome },
    { rows: [{ ...row, binding: { ...row.binding, publication: { paymentPayload: {} } } }], outcome },
    { rows: [{ ...row, issue: { ...row.issue, authorityRecord: 'different authority' } }], outcome },
    { rows: [{ ...row, issue: { ...row.issue, frame: { ...issuedFrame, paymentRequiredHeader: originalHeader } } }], outcome },
  ]) assert.throws(() => read(candidate));
});
check('linux-provider-intake-matches-the-upfront-result-and-response-header-to-the-original-purchase', async () => {
  const { entered, receipt, headersFor, settlement, settle, row, read } = await intakeFixture();
  const foreign = { ...receipt, transaction: 'f'.repeat(64) };
  assert.notEqual(foreign.transaction, receipt.transaction);
  const duplicate = '{"success":false,' + JSON.stringify(receipt).slice(1);
  assert.deepEqual(JSON.parse(duplicate), receipt);
  const settled = replacement => settle(entered, { official: { type: 'settled', settlement: { ...settlement, ...replacement } } });
  for (const replacement of [
    { ...foreign, headers: headersFor(foreign) },
    { network: 'zenon:other' },
    { payer: 'other-holder' },
  ]) assert.throws(() => settled(replacement), { code: 'issued_funding_post_application_binding_rejected' });
  for (const replacement of [
    { amount: '0' },
    { requirements: { ...settlement.requirements, amount: '0' } },
    { headers: headersFor(foreign) },
    { headers: headersFor({ ...receipt, success: false }) },
    { headers: { 'PAYMENT-RESPONSE': Buffer.from(duplicate).toString('base64') } },
    { headers: {} },
    { headers: { 'PAYMENT-RESPONSE': 'invalid' } },
  ]) {
    const outcome = settled(replacement);
    assert.equal(inspectOfficialFundingPostCustodyRecord(outcome).phase, 'SETTLED');
    assert.throws(() => read({ rows: [row], outcome }), { stage: 'INTAKE' });
  }
});
check('linux-provider-intake-matches-the-activated-observer-even-when-both-stored-records-agree', async () => {
  const { input, context, bound, originalHeader, settle, outcome, row, read } = await intakeFixture();
  const observerRecordKey = 'sha256:' + '2'.repeat(64);
  assert.notEqual(observerRecordKey, bound.observerRecordKey);
  const other = F(Object.assign(Object.create(null), bound, { observerRecordKey }));
  const otherOutcome = settle(createOfficialFundingPostEnteredRecord(context, originalHeader, other), { intake: other });
  const otherRow = { ...row, binding: { ...row.binding, observerRecordKey } };
  assert.equal(inspectOfficialFundingPostCustodyRecord(otherOutcome).boundJson, canonicalJson(other));
  const provider = capture(input);
  assert.throws(() => readIntake(provider, F(() => ({ rows: [otherRow], outcome: otherOutcome }))), { stage: 'INTAKE' });
  assert.throws(() => readIntake(provider, F(() => assert.fail('mismatched read was retried'))), { stage: 'INTAKE' });
  assert.throws(() => read({ rows: [otherRow], outcome }), { stage: 'INTAKE' });
  assert.throws(() => read({ rows: [row], outcome: otherOutcome }), { stage: 'INTAKE' });
});
check('linux-provider-intake-requires-the-selected-custody-policy-and-no-resume', async () => {
  const { originalHeader, bound, context, row, read, settle, settlement, entered } = await intakeFixture();
  const changed = { ...context, maximumPendingReconciliations: 0 };
  assert.notEqual(changed.maximumPendingReconciliations, context.maximumPendingReconciliations);
  const other = settle(createOfficialFundingPostEnteredRecord(changed, originalHeader, bound));
  const pending = settle(entered, { phase: 'INTAKE_BOUND_OFFICIAL_PENDING', official: { type: 'payment-error', response: {} } });
  const observed = settle(entered, { official: { type: 'observed-settlement', settlement } });
  const resumed = settle(createOfficialFundingPostObservationRecord(pending));
  for (const outcome of [other, observed, resumed]) {
    assert.equal(inspectOfficialFundingPostCustodyRecord(outcome).phase, 'SETTLED');
    assert.throws(() => read({ rows: [row], outcome }), { stage: 'INTAKE' });
  }
});
check('linux-provider-intake-refuses-expired-funding-despite-the-preserved-settled-original', async () => {
  const { transactionHash, profile, requirements, row, read, outcome } = await intakeFixture();
  const pins = { transactionHash, expiresAt: profile.funding.terms.expiresAt,
    fundingCommitment: 'sha256:' + requirements.resource.tags[1] + requirements.resource.tags[2] };
  const expired = createOfficialFundingPostExpiredRecord(outcome, {
    expiredFundingVersion: 1, status: 'FUNDED_NO_NEW_GRANT', ...pins,
    sourceSettlementId: 'settlement_' + '6'.repeat(64), eligibilityObservedAt: pins.expiresAt, paymentAt: null,
    grantActivation: 'NOT_ENTERED_THIS_OPERATION', grantExistence: 'NOT_QUERIED', deliveryLiability: 'RECONCILIATION_REQUIRED',
    serviceDelivery: 'NOT_ESTABLISHED', compensation: 'NOT_ESTABLISHED', verification: 'SELECTED_ORIGINAL_VERIFIER',
    mayStartPayment: false, maySignPayment: false, mayDispatchService: false, mayActivateGrant: false,
    mayStartCompensation: false, authority: 'NONE',
  }, pins);
  assert.equal(canonicalJson(inspectOfficialFundingPostCustodyRecord(expired)), outcome);
  assert.throws(() => read({ rows: [row], outcome: expired }), { stage: 'INTAKE' });
});
check('linux-provider-start-and-close-frames-match-the-existing-control-protocol',async()=>{
  const p=plan(capture(await fixture()));assert.deepEqual(JSON.parse(p.startupReply),{version:1,id:'startup',operation:'START',outcome:'RETURNED',result:{status:'LISTENING'}});
  assert.equal(p.closeCommand, closeReceipts + '\n');
  assert.deepEqual(JSON.parse(p.closeReply), { version: 1, id: 'acceptance-close', operation: 'CLOSE_RECEIPTS',
    outcome: 'RETURNED', result: { status: 'CLOSED', executionCalls: 100, receiptCodesDigest: 'x'.repeat(64) } });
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
  await refused('providerProfile', v => {
    v.funding.terms.totalUnits = 101;
    v.serviceStore.maxRequests = v.executionSetup.capacity = 101;
  });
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
