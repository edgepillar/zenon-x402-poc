// Actual pure buyer/provider/journal/control codecs. No Python harness,
// process, native module, installed package, key, SQL or RPC is executed.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { canonicalJson, sha256Hex } from '../src/canonical.js';
import { createApiCreditModuleSourceGuard } from '../src/api-credit-module-source-guard.js';
import { captureZenonFundingResourceConfiguration, deriveZenonFundingObserverTarget } from '../src/service-credit-zenon-funding-evidence.js';
import { createFixedZenonFundingPolicy } from '../src/service-credit-zenon-fixed-funding-policy.js';
import { restoreOriginalPaymentCheckpoint } from '../src/service-credit-pilot-original-payment-checkpoint.js';
import { captureOriginalSelectedFundingJournalBinding } from '../src/official-funding-post-original-journal-observation.js';
import { captureOfficialFundingPostCustodyContext, createOfficialFundingPostEnteredRecord, createOfficialFundingPostObservationRecord,
  createOfficialFundingPostOutcomeRecord } from '../src/official-funding-post-custody-record.js';
import { closeApiCreditOperatorDataFixtures } from './api-credit-operator.behavior.mjs';
import { createApiCreditLinuxProviderDataFixture } from './api-credit-linux-provider.fixture.mjs';
import { predictFixtureGrantIdentity, prepareSelectedObserver } from './api-credit-linux-observer-preparation.mjs';
import { captureLinuxFixtureProofInputs } from './api-credit-linux-acceptance-preflight.mjs';
import { createApiCreditServiceLossProviderPorts } from './api-credit-linux-service-loss-provider.mjs';
import { createApiCreditFundingLossProviderPorts } from './api-credit-linux-funding-loss-provider.mjs';
import { projectZenonFundingObserverStoreMaxStateBytes } from '../src/service-credit-zenon-funding-observer-state.js';
import { captureApiCreditProviderAcceptanceSelection as capture,apiCreditProviderAcceptancePlan as plan,
  apiCreditProviderAcceptanceSignerSelection as signer, captureApiCreditProviderLedgerProbeEnvelope as ledgerProbe,
  apiCreditFundingAckLossCutpointPin as fundingLossPin,
  apiCreditFundingAckLossJournalOriginalSha256 as fundingJournalPin,
  readApiCreditFundingAckLossJournal as readFundingJournal,
  readApiCreditFundingAckLossPayerFunding as readLostPayer, readApiCreditFundingAckLossProviderIntake as readLostIntake,
  readApiCreditProviderAcceptanceIntake as readIntake } from './api-credit-linux-provider-contract.mjs';

const F=Object.freeze,checks=[];let saved=null;
function check(id,run){checks.push(F({id,run}));}
async function fixture(){if(saved===null)saved=await createApiCreditLinuxProviderDataFixture();return {...saved.input};}
function edit(input,key,change){const value=JSON.parse(input[key]);change(value);input[key]=canonicalJson(value);}
async function refused(key,change){const input=await fixture();edit(input,key,change);assert.throws(()=>capture(input),/API_CREDIT_LINUX_PROVIDER_ACCEPTANCE/);}

check('observer preparation and reopening use the observer capacity range', () => {
  const project = projectZenonFundingObserverStoreMaxStateBytes;
  assert.deepEqual([512, 4096, 16384, 1048576, 4194304].map(project), [4096, 4096, 16384, 1048576, 1048576]);
  for (const invalid of [0, 1.5, '4096', Infinity]) assert.throws(() => project(invalid));
});

check('response-loss launch resolves the operator from the cataloged CLI', () => {
  const root = new URL('../', import.meta.url);
  const cli = 'src/issued-provider-cli.js';
  const operator = 'src/issued-provider-native-operator.js';
  const service = 'qualification/api-credit-linux-service-loss-provider.mjs';
  const funding = 'qualification/api-credit-linux-funding-loss-provider.mjs';
  const sources = new Map([cli, operator, service, funding].map(path => [path, readFileSync(new URL(path, root))]));
  const catalog = JSON.parse(readFileSync(new URL('src/issued-provider-module-catalog.json', root), 'utf8'));
  const rows = catalog.rows.filter(row => row.path === cli || row.path === operator);
  assert.equal(rows.length, 2);
  const importsOperator = /\bimport\s*\(\s*['"][^'"]*issued-provider-native-operator\.js['"]\s*\)/u;
  const source = path => sources.get(path).toString('utf8');
  assert.match(source(cli), importsOperator);
  assert.doesNotMatch(source(service), importsOperator);
  assert.doesNotMatch(source(funding), importsOperator);
  assert.match(source(service), /\bimport\s*\{\s*runIssuedProviderQualificationLoss\s*\}\s*from\s*'\.\.\/src\/issued-provider-cli\.js'/u);
  assert.match(source(service), /\bawait runIssuedProviderQualificationLoss\(/u);
  const guard = createApiCreditModuleSourceGuard(root.href, {
    version: 1, rows, edges: [{ parent: cli, specifier: 'declared-example', path: operator }],
  }, F(path => F({ mode: 'SOURCE', source: sources.get(path) })), F(() => false));
  assert.equal(guard.preflight(), 'READY');
  const destination = { url: new URL(operator, root).href, format: 'module' };
  const resolveFrom = (path, next) => guard.resolve('./issued-provider-native-operator.js',
    { parentURL: new URL(path, root).href }, next);
  assert.equal(resolveFrom(cli, () => destination), destination);
  assert.throws(() => resolveFrom(service, () => assert.fail('uncataloged parent entered resolution')));
  assert.equal(guard.status(), 'REFUSED');
});

check('service loss provider entry selects one loopback fixture and matches the exact provider profile before mounting', async () => {
  const input = await fixture();
  const line = () => canonicalJson(input) + '\n';
  assert.throws(() => createApiCreditServiceLossProviderPorts(line()), /API_CREDIT_LINUX_SERVICE_LOSS_PROVIDER/);
  edit(input, 'runProfile', run => {
    run.operatorBootstrapVersion = 3;
    run.productProfileVersion = 3;
    run.loopbackRead = { profile: 'LOOPBACK_QUALIFICATION_V1', port: 4444 };
    const endpoint = path => ({ route: { hostname: 'localhost', ipv4Address: '127.0.0.1', path }, timeoutMs: 200, closeGraceMs: 100 });
    run.configuration.fundingOptions.readSessionOptions = {
      endpoints: [endpoint('/rpc/first'), endpoint('/rpc/second')], accountEndpoint: endpoint('/rpc/account'),
    };
  });
  assert.throws(() => createApiCreditServiceLossProviderPorts(' ' + line()), /API_CREDIT_LINUX_SERVICE_LOSS_PROVIDER/);
  const downstream = F({ handle: F(() => assert.fail('unexpected service request')), close: F(() => {}) });
  const read = F(() => assert.fail('unexpected snapshot'));
  const refused = createApiCreditServiceLossProviderPorts(line());
  assert.throws(() => refused.selectProfile(input.providerProfile + ' '));
  assert.throws(() => refused.selectProfile(input.providerProfile));
  assert.throws(() => refused.mount(read, downstream));
  assert.throws(() => refused.receipt());
  const ports = createApiCreditServiceLossProviderPorts(line());
  assert.throws(() => ports.mount(read, downstream));
  assert.equal(ports.selectProfile(input.providerProfile), input.providerProfile);
  assert.throws(() => ports.selectProfile(input.providerProfile));
  assert.equal(ports.mount(read, downstream).close, downstream.close);
  assert.throws(() => ports.mount(read, downstream));
  assert.throws(() => ports.receipt());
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

check('fixture-grant-prediction-requires-the-exact-original-query-and-space-for-the-workload', async () => {
  const input = await fixture();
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
    inclusionEvidence: { state: 'MOMENTUM_INCLUDED', transactionHash, momentumHeight: 21,
      momentumHash: 'd'.repeat(64), observedConfirmations: authorityProfile.confirmationPolicy.minimumConfirmations } };
  const selected = { transactionId: originalFunding.transactionId, authorityProfile,
    attestation: { request: { unsignedFundingEvidence: evidence } } };
  const beforeExpiry = terms.expiresAt - 2000;
  const { grantId } = await predictFixtureGrantIdentity(selected, purchase, resourceUrl, beforeExpiry, originalFunding);
  assert.match(grantId, /^grant_[a-f0-9]{64}$/u);
  assert.deepEqual(await predictFixtureGrantIdentity(selected, purchase, resourceUrl, beforeExpiry + 1000, originalFunding), { grantId });
  await assert.rejects(predictFixtureGrantIdentity(selected, purchase, resourceUrl, terms.expiresAt, originalFunding));
  for (const field of ['paymentIntentDigest', 'capabilityCommitment', 'grantFundingCommitment']) {
    await assert.rejects(predictFixtureGrantIdentity(selected, purchase, resourceUrl, beforeExpiry,
      { ...originalFunding, [field]: 'sha256:' + '0'.repeat(64) }), /FIXTURE_ORIGINAL_GRANT_MISMATCH/u);
  }
  const { service: configuration, executionSetup, serviceStore } = JSON.parse(input.providerProfile);
  const workload = { service: configuration, executionSetup, serviceStore,
    requests: service.map(({ request }) => ({ ...request, grantId })) };
  const measured = await predictFixtureGrantIdentity(selected, purchase, resourceUrl, beforeExpiry, originalFunding, workload);
  assert.equal(measured.grantId, grantId);
  assert.ok(measured.minimumProviderStateBytes > 65536);
  assert.ok(measured.minimumProviderStateBytes <= serviceStore.maxStateBytes);
  serviceStore.maxStateBytes = measured.minimumProviderStateBytes;
  assert.deepEqual(await predictFixtureGrantIdentity(selected, purchase, resourceUrl, beforeExpiry, originalFunding, workload), measured);
  serviceStore.maxStateBytes -= 1;
  await assert.rejects(predictFixtureGrantIdentity(selected, purchase, resourceUrl, beforeExpiry, originalFunding, workload),
    /FIXTURE_PROVIDER_STATE_CAPACITY/u);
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

check('provider-control-limits-fit-the-complete-start-activate-close-transcript', async () => {
  const input = await fixture();
  const expected = plan(capture(input));
  const { activationCommand, closeCommand, startupReply, activationReply, closeReply } = expected;
  const frames = [activationCommand, closeCommand, startupReply, activationReply, closeReply];
  const limits = {
    maxCommands: 2,
    maxInputBytes: Buffer.byteLength(activationCommand + closeCommand),
    maxOutputBytes: Buffer.byteLength(startupReply + activationReply + closeReply),
    maxLineBytes: Math.max(...frames.map(frame => Buffer.byteLength(frame) - 1)),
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

async function fundingIntakeFixture() {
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
    issuedFrame, resourceUrl, serviceSelection: selection, maximumPendingReconciliations: 1,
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
  const pending = createOfficialFundingPostOutcomeRecord(entered, {
    phase: 'INTAKE_BOUND_OFFICIAL_PENDING', intake: bound, transactionHash,
    official: { type: 'payment-error', response: { status: 402, body: 'Declared pending', headers: {} } },
    acknowledgementDomainsIndependent: true, authority: 'NONE', grantActivation: 'NOT_ESTABLISHED', serviceDelivery: 'NOT_ESTABLISHED',
  });
  return { input, provider, profile, originalPayment, checkpoint, originalHeader, transactionHash, issuedFrame,
    context, bound, entered, settle, outcome, row, pending };
}

check('linux-provider-intake-probe-requires-the-same-original-and-settled-history', async () => {
  const { input, provider, profile, checkpoint, originalHeader, transactionHash, issuedFrame,
    context, bound, entered, settle, outcome, row, pending } = await fundingIntakeFixture();
  const read = snapshot => readIntake(capture(input), F(options => {
    assert.deepEqual(options, profile.intakeStore);
    return snapshot;
  }));
  const result = read({ rows: [row], outcome });
  assert.equal(result.originals, 1);
  assert.equal(result.purchaseRequirementsSha256, checkpoint.digests.paymentRequirements);
  assert.equal(result.paymentPayloadSha256, checkpoint.digests.paymentPayload);
  assert.equal(result.officialRecordSha256, sha256Hex(outcome));
  assert.equal(result.transactionHash, transactionHash);
  const readLoss = raw => readLostIntake(capture(input), F(() => ({ rows: [row], outcome: raw })));
  assert.equal(readLoss(pending).officialPhase, 'PENDING');
  assert.equal(readLoss(outcome).officialObservations, 0);
  assert.throws(() => read({ rows: [row], outcome: pending }));
  assert.throws(() => readLoss(settle(createOfficialFundingPostObservationRecord(pending))), { stage: 'INTAKE' });
  assert.throws(() => readLostIntake(capture(input), F(() => ({ rows: [row, row], outcome }))), { stage: 'INTAKE' });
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
    { rows: [{ ...row, binding: { transactionHash: 'a'.repeat(64) } }], outcome },
    { rows: [{ ...row, issue: { ...row.issue, frame: { ...issuedFrame, paymentRequiredHeader: originalHeader } } }], outcome },
  ]) assert.throws(() => read(candidate));
});
check('funding loss matches only the selected journal original and keeps settlement evidence separate', async () => {
  const { input, provider, profile, originalHeader, issuedFrame } = await fundingIntakeFixture();
  const payload = JSON.parse(Buffer.from(originalHeader, 'base64'));
  const challenge = JSON.parse(Buffer.from(issuedFrame.paymentRequiredHeader, 'base64'));
  const { original } = captureOriginalSelectedFundingJournalBinding(payload, payload.accepted, challenge);
  const expectedDigest = sha256Hex(original);
  assert.equal(fundingJournalPin(provider), expectedDigest);
  const at = '2026-12-12T00:00:00.000Z';
  const included = { ...original, evidenceState: 'MOMENTUM_INCLUDED', deliveryState: 'NONE', cachedResponse: null,
    momentumEvidence: { observedAt: at, confirmationDetail: {
      numConfirmations: payload.accepted.extra.minimumMomentumConfirmations, momentumHeight: 2,
      momentumHash: 'a'.repeat(64), momentumTimestamp: 1000,
    } }, createdAt: at, updatedAt: at };
  const unknown = { ...included, evidenceState: 'SUBMISSION_OUTCOME_UNKNOWN', momentumEvidence: null };
  const select = (records, revision = records.length ? 2 : 0, schemaVersion = 1) => F(() =>
    Promise.resolve({ records, revision, schemaVersion }));
  const none = await readFundingJournal(provider, 'PENDING', F(options => {
    assert.deepEqual(options, profile.journal);
    return select([])();
  }));
  assert.deepEqual([none.records, none.revision, none.evidenceState, none.recordSha256], [0, 0, null, null]);
  await assert.rejects(readFundingJournal(provider, 'PENDING', F(() => assert.fail('journal read repeated'))));
  const pending = await readFundingJournal(capture(input), 'PENDING', select([unknown]));
  assert.equal(pending.evidenceState, 'SUBMISSION_OUTCOME_UNKNOWN');
  assert.equal(pending.originalSha256, expectedDigest);
  const settled = await readFundingJournal(capture(input), 'SETTLED', select([included]));
  assert.equal(settled.recordSha256, sha256Hex(included));
  assert.equal(settled.currentCanonicality, 'NOT_ESTABLISHED');
  const shallow = { ...included, momentumEvidence: { ...included.momentumEvidence,
    confirmationDetail: { ...included.momentumEvidence.confirmationDetail, numConfirmations: 1 } } };
  for (const [phase, read] of [
    ['SETTLED', select([])], ['SETTLED', select([unknown])], ['SETTLED', select([shallow])],
    ['PENDING', select([], 1)], ['PENDING', select([unknown], 2, 2)], ['PENDING', select([unknown, unknown])],
    ['PENDING', select([{ ...unknown, transactionHash: 'f'.repeat(64) }])],
    ['PENDING', select([{ ...unknown, signedAccountBlock: { ...unknown.signedAccountBlock, data: '' } }])],
    ['PENDING', select([{ ...unknown, deliveryState: 'DELIVERED' }])],
  ]) await assert.rejects(readFundingJournal(capture(input), phase, read));
});

check('funding loss provider withholds only its selected original BOUND reply and binds the retained row', async () => {
  const { input, provider, originalPayment, originalHeader, row, pending, entered } = await fundingIntakeFixture();
  const payload = { providerProfile: input.providerProfile, originalPayment,
    providerSelectionDigest: provider.summary.selectionDigest,
    commandPin: provider.summary.fundingAckLossTranscriptPins.submitCommand, cutpointPin: fundingLossPin(provider) };
  const envelope = value => canonicalJson(value) + '\n';
  for (const changed of [{ providerSelectionDigest: 'f'.repeat(64) },
    { commandPin: { ...payload.commandPin, sha256: 'e'.repeat(64) } },
    { providerProfile: canonicalJson({ ...JSON.parse(input.providerProfile), chain: {
      ...JSON.parse(input.providerProfile).chain, rpcUrl: 'ws://127.0.0.1:39999/',
    } }) }]) {
    assert.throws(() => createApiCreditFundingLossProviderPorts(envelope({ ...payload, ...changed })));
  }
  const url = new URL(originalPayment.resourceUrl);
  for (const variant of ['selected', 'foreign', 'non-BOUND', 'unknown stop', 'uncommitted', 'normal refusal']) {
    const trace = [];
    const ports = createApiCreditFundingLossProviderPorts(envelope(payload));
    assert.equal(ports.selectProfile(input.providerProfile), input.providerProfile);
    const read = F(() => { trace.push('read'); return F({ rows: F([row]), outcome: variant === 'uncommitted' ? entered : pending }); });
    const downstream = ports.mount(read, F({
      handle: F((_request, response) => {
        trace.push('handle');
        response.statusCode = variant === 'normal refusal' ? 409 : 202;
        response.setHeader('Content-Type', 'text/plain');
        response.end(variant === 'non-BOUND' ? 'OTHER' : 'BOUND');
      }),
      close: F(() => { trace.push('close'); }),
    }));
    const request = { method: 'POST', url: url.pathname, httpVersion: '1.1', socket: { encrypted: true },
      rawHeaders: ['Host', url.host, 'Content-Length', '0', 'Payment-Signature', variant === 'foreign' ? 'foreign' : originalHeader] };
    const response = { setHeader() { trace.push('header'); }, end(body) { trace.push(body); } };
    const transport = F({ abort: F(() => { trace.push('stop'); if (variant === 'unknown stop') return false; }) });
    if (variant === 'selected') {
      downstream.handle(request, response, transport, undefined);
      assert.deepEqual(trace, ['handle', 'read', 'stop']);
      const reopened = readLostIntake(capture(input), F(() => ({ rows: [row], outcome: pending })));
      assert.deepEqual(ports.receipt(), { version: 1, status: 'FUNDING_ACK_LOSS_STOP_REQUESTED',
        commandPin: payload.commandPin, cutpointPin: payload.cutpointPin, transactionHash: reopened.transactionHash,
        boundRowDigest: reopened.boundRowDigest, officialRecordSha256: reopened.officialRecordSha256,
        authority: 'NONE', nativeDeliveryLoss: 'NOT_ESTABLISHED' });
    } else if (variant === 'foreign' || variant === 'normal refusal') {
      downstream.handle(request, response, transport, undefined);
      assert.deepEqual(trace, ['handle', 'header', 'BOUND']);
    } else {
      assert.throws(() => downstream.handle(request, response, transport, undefined));
      assert.deepEqual(trace, variant === 'unknown stop' ? ['handle', 'read', 'stop']
        : variant === 'uncommitted' ? ['handle', 'read'] : ['handle']);
    }
    if (variant !== 'foreign' && variant !== 'normal refusal') {
      const prior = [...trace];
      assert.throws(() => downstream.handle(request, response, transport, undefined));
      assert.deepEqual(trace, prior);
    }
    assert.throws(() => ports.receipt());
  }
});
check('lost acknowledgement retains the exact payer original with ambiguity latched and no service records', async () => {
  const input = await fixture();
  const { serializedCheckpoint, expectedPins } = JSON.parse(input.commands.split('\n')[3]).input.originalPayment;
  const checkpoint = restoreOriginalPaymentCheckpoint(serializedCheckpoint, expectedPins);
  const receipt = F({ status: 'OUTCOME_UNKNOWN', revision: 3, ambiguityLatched: true, serializedCheckpoint,
    challengeHeader: checkpoint.originalBytes.paymentRequirements, paymentHeader: checkpoint.originalBytes.paymentPayload, serviceRecordsAbsent: true });
  const token = capture(input), trace = [], guard = F(() => { trace.push('guard'); });
  const read = F(options => {
    assert.equal(options.resourceUrl, JSON.parse(input.providerProfile).funding.resourceUrl);
    trace.push('read');
    return receipt;
  });
  assert.deepEqual(readLostPayer(token, read, guard), {
    status: 'FUNDING_ACK_LOSS_PAYER_ORIGINAL_MATCHED', localStatus: 'OUTCOME_UNKNOWN', revision: 3,
    paymentHash: expectedPins.binding.paymentHash, fundingCheckpointSha256: sha256Hex(serializedCheckpoint),
    serviceRecordsAbsent: true, ambiguityLatched: true, storeCloseObserved: true, authority: 'NONE',
  });
  assert.throws(() => readLostPayer(token, read, guard), { stage: 'FUNDING_ACK_LOSS_PAYER' });
  assert.deepEqual(trace, ['guard', 'read', 'guard']);
  for (const changes of [{ status: 'BOUND', ambiguityLatched: false }, { ambiguityLatched: false },
    { revision: 4 }, { serviceRecordsAbsent: false }, { paymentHeader: 'foreign' }]) {
    assert.throws(() => readLostPayer(capture(input), F(() => F({ ...receipt, ...changes })), F(() => {})));
  }
});
check('linux-provider-start-and-close-frames-match-the-existing-control-protocol',async()=>{
  const p=plan(capture(await fixture()));assert.deepEqual(JSON.parse(p.startupReply),{version:1,id:'startup',operation:'START',outcome:'RETURNED',result:{status:'LISTENING'}});
  assert.deepEqual(JSON.parse(p.closeCommand),{version:1,id:'acceptance-close',operation:'CLOSE',argument:null});
  assert.deepEqual(JSON.parse(p.closeReply),{version:1,id:'acceptance-close',operation:'CLOSE',outcome:'RETURNED',result:{status:'CLOSED'}});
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
