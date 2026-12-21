// Actual pure model/execution contracts and acceptance verifier over memory.
// No actual provider, SQLite, process, capability authentication or key exists.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { canonicalJson } from '../src/canonical.js';
import { prepareApiCreditServiceRecoveryInputs as prepare, prepareApiCreditStoppedServiceRecoveryInputs as stopped,
  prepareApiCreditInterruptedServiceRecoveryInputs as interrupted,
  prepareApiCreditQuarantinedIssuedHistory as heldHistory,
  prepareApiCreditQuarantinedBatchHistory as heldBatch,
  prepareApiCreditQuarantinedRequestInspection as quarantine,
  prepareApiCreditQuarantinedResultInspection as heldResult } from '../src/api-credit-prepare-service-recovery.js';
import { settlementFixture } from './api-credit-purchase-expectation.fixture.mjs';
import { InMemoryServiceCreditModel } from '../src/service-credit-model.js';
import { createServiceCreditExecutionContract, hydrateServiceCreditExecutionContract, prepareServiceCreditExecution,
  fenceServiceCreditExecution, completeServiceCreditExecution } from '../src/service-credit-execution-contract.js';
import { bindIssuedProviderOperatorBootstrap, decodeIssuedProviderOperatorBootstrap } from '../src/issued-provider-operator-bootstrap.js';
import { observeIssuedProviderReceiptService } from '../src/issued-provider-operator-control.js';
import { providerLedgerPorts } from './api-credit-linux-ledger-probe.mjs';
import { createServiceCreditOriginalFundingGrantResult, captureServiceCreditOriginalFundingGrantQuery } from '../src/service-credit-original-funding-grant.js';
import { createIssuedProviderExecutionSetupOwner } from '../src/issued-provider-execution-setup.js';
import { createApiCreditLinuxAcceptanceDataFixture } from './api-credit-linux-acceptance.behavior.mjs';
import { createApiCreditLinuxProviderDataFixture } from './api-credit-linux-provider.fixture.mjs';
import { captureApiCreditProviderLedgerProbeEnvelope as ledgerProbe, apiCreditProviderStartupPins } from './api-credit-linux-provider-contract.mjs';
import { captureApiCreditLedgerAcceptanceSelection as select, apiCreditLedgerProbeOptions as options,
  verifyApiCreditAcceptanceLedger as verify, readApiCreditAcceptanceLedger as read,
  readApiCreditAcceptancePayerHistory as readPayer } from './api-credit-linux-ledger-contract.mjs';

const F = Object.freeze, checks = [], clone = v => JSON.parse(JSON.stringify(v));
let saved = null;
const hash = v => 'sha256:' + createHash('sha256').update(canonicalJson(v)).digest('hex');
function envelope(state, revision = 303) { const v = { schemaVersion: 1, revision, state }; return { ...v, checksum: hash(v) }; }
function check(id, run) { checks.push(F({ id, run })); }
function bindGrant(input, activate) {
  const profile = JSON.parse(input.runProfile);
  const purchase = JSON.parse(profile.purchaseExpectationJson), commands = input.commands.trimEnd().split('\n').map(JSON.parse);
  const replies = input.runReplies.trimEnd().split('\n').map(JSON.parse), funding = JSON.parse(commands[1].input.originalGrantQueryProfile).originalFunding;
  const a = purchase.authorityProfile, offer = purchase.offer;
  const activation = { activationVersion: 2, evidenceVersion: 1, inclusionAuthorizationDigest: 'sha256:' + 'e'.repeat(64), authorityProfileId: a.profileId, authorityProfileVersion: a.profileVersion,
    verifierVersion: a.verifierVersion, authorityRecordDigest: a.recordDigest, fundingPolicyId: offer.fundingPolicyId, fundingPolicyVersion: offer.fundingPolicyVersion,
    sourceSettlementId: settlementFixture(a, funding.transactionId), ...funding, providerId: offer.providerId, serviceId: offer.serviceId, resourceId: offer.resourceId,
    resourceBinding: offer.resourceBinding, totalUnits: purchase.terms.totalUnits, expiresAt: purchase.terms.expiresAt,
    scheme: 'exact', paymentFlow: 'upfront', payer: funding.holderId, evidenceState: 'MOMENTUM_INCLUDED', confirmationPolicy: a.confirmationPolicy };
  const grant = activate(activation, a, offer);
  commands[3].input.selectedGrantId = grant.grantId;
  for (let i = 4; i < 105; i++) {
    const c = commands[i], request = { ...JSON.parse(c.input.originalRequestJson), grantId: grant.grantId };
    const proof = JSON.parse(Buffer.from(c.input.authorizationHeader.slice('ServiceCredit '.length), 'base64url'));
    c.input.grantId = grant.grantId; c.input.originalRequestJson = JSON.stringify(request);
    c.input.authorizationHeader = 'ServiceCredit ' + Buffer.from(JSON.stringify({ ...proof, grantId: grant.grantId })).toString('base64url');
    replies[i].result.grantId = grant.grantId;
  }
  const recovery = JSON.parse(input.recoveryProfile); recovery.selection.selectedGrantId = grant.grantId; recovery.payerOptions.selectedGrantId = grant.grantId;
  recovery.requestKey.grantId = grant.grantId; recovery.authorizationHeader = commands[4].input.authorizationHeader;
  const recovered = JSON.parse(input.recoveryReply); recovered.grantId = grant.grantId;
  input.commands = commands.map(c => canonicalJson(c) + '\n').join(''); input.runReplies = replies.map(r => canonicalJson(r) + '\n').join('');
  input.recoveryProfile = canonicalJson(recovery); input.recoveryReply = canonicalJson(recovered) + '\n';
  input.ledgerProfile = canonicalJson({ ledgerAcceptanceVersion: 1, backendOptions: recovery.backendOptions,
    allowedRoot: recovery.payerOptions.allowedRoot, expectedCostUnits: 1 });
  return { commands, replies };
}

async function fixture(change) {
  let sample = change ? null : saved;
  if (sample === null) {
    const input = await createApiCreditLinuxAcceptanceDataFixture();
    const model = new InMemoryServiceCreditModel({ now: () => 2_000_000_000_000, deriveCost: () => 1 });
    const { commands, replies } = bindGrant(input, (activation, profile, offer) => {
      change?.(activation, profile, offer);
      model.registerOffer(offer);
      return model.activateGrantFromTrustedRecord(activation);
    });
    const { input: selection, provider } = await createApiCreditLinuxProviderDataFixture();
    const { expectedExecution } = ledgerProbe({ version: 1, maximumOpenMs: 8000, selection });
    const { policy } = provider.executionSetup;
    let execution = createServiceCreditExecutionContract(provider.executionSetup);
    for (let i = 4; i < 104; i++) {
      const request = JSON.parse(commands[i].input.originalRequestJson);
      const r = model.reserveRequest(request).request;
      const projected = {}; for (const k of ['modelVersion', 'grantId', 'requestId', 'requestDigest', 'method', 'routeId', 'canonicalBodyDigest', 'selectedContentType', 'maxCostUnits', 'costUnits']) projected[k] = r[k];
      const prepared = prepareServiceCreditExecution({ state: execution, request: projected, policy,
        selectedDurationMs: provider.service.selectedDurationMs, wallClockStartMs: i * 10 });
      const fenced = fenceServiceCreditExecution({ state: prepared.state, executionId: prepared.execution.executionId, wallClockNowMs: i * 10 + 1 }).fenceTransitionCandidate;
      model.beginExecution({ grantId: r.grantId, requestId: r.requestId });
      const cachedResult = { statusCode: 200, contentType: 'application/json', resultCode: replies[i].result.resultCode };
      model.completeExecution({ grantId: r.grantId, requestId: r.requestId, cachedResult });
      const commitment = 'sha256:' + createHash('sha256').update('zenon-x402:service-credit-sqlite-result-v1\0').update(canonicalJson(cachedResult)).digest('hex');
      execution = completeServiceCreditExecution({ state: fenced.state, executionId: fenced.execution.executionId, resultCommitment: commitment, wallClockNowMs: i * 10 + 2 }).state;
    }
    sample = F({ input: F(input), expectedExecution, before: canonicalJson(envelope(model.exportState())), execution: canonicalJson({ revision: 303, executionState: execution }) });
    if (!change) saved = sample;
  }
  const input = { ...sample.input };
  return { ...sample, input, token: select(input), after: sample.before };
}
function mutated(text, change) { const v = JSON.parse(text); change(v); if (v.state) v.checksum = hash({ schemaVersion: v.schemaVersion, revision: v.revision, state: v.state }); return canonicalJson(v); }
async function refused(change) { const r = await fixture(); change(r); assert.throws(() => verify(r.token, r.before, r.execution, r.after, r.expectedExecution), /API_CREDIT_LINUX_LEDGER_ACCEPTANCE/); }
export function ledgerDataFundingLookup(r) {
  const forbidden = () => assert.fail('unexpected clock or pricing call');
  const model = InMemoryServiceCreditModel.fromState({ now: forbidden, deriveCost: forbidden }, JSON.parse(r.before).state);
  return identity => model.readOriginalFundingGrant(identity);
}
const fundingChecks = F({ original: 'RECORDED', otherTransaction: 'NOT_RECORDED', otherIntent: 'NOT_RECORDED',
  snapshotMatched: true, atomicAcrossReads: false });
const fullRead = ['snapshot', 'lookup', 'lookup', 'lookup', 'snapshot', 'close'];
function ports(r, overrides = {}) {
  const trace = [], lookup = ledgerDataFundingLookup(r);
  return { trace, value: {
    expectedExecution: r.expectedExecution,
    readOriginalFundingGrant(identity) { trace.push('lookup'); return lookup(identity); },
    snapshot() { trace.push('snapshot'); return { ledger: r.before, execution: r.execution }; },
    close() { trace.push('close'); },
    ...overrides,
  } };
}
function payerHistory(r) {
  const commands = r.input.commands.trimEnd().split('\n').map(JSON.parse);
  const replies = r.input.runReplies.trimEnd().split('\n').map(JSON.parse);
  const serialized = commands[3].input.originalPayment.serializedCheckpoint;
  const requests = commands.slice(4, 104).map(({ input }, i) => ({
    grantId: input.grantId, requestId: input.requestId, originalRequestJson: input.originalRequestJson,
    resultCode: replies[i + 4].result.resultCode,
  }));
  return { fundingCheckpointSha256: createHash('sha256').update(serialized).digest('hex'), historyDigest: 'sha256:' + '1'.repeat(64),
    ownerEpoch: 3, fundingRevision: 3, ambiguityLatched: false, requests: requests.reverse() };
}

// Rebuild the envelopes for each comparison. A mismatch must come from
// comparing the two histories, even when the payer rows are valid alone.
async function comparePayerRows(r, requests, mismatch, funding = { revision: 3, ambiguityLatched: false }) {
  const { files, payerRecoveryFixture, populateHistory } = await import('./payer-recovery.fixture.mjs');
  const { databasePath, allowedRoot, fundingResourceUrl, custodyPolicy } = JSON.parse(r.input.recoveryProfile).payerOptions;
  const selection = { databasePath, allowedRoot, resourceUrl: fundingResourceUrl, custodyPolicy };
  const { readHistory, readFundingAndHistory, trace } = await payerRecoveryFixture(selection);
  // These independent, preloaded comparison rows represent the stopped payer.
  files.get(databasePath).meta.owner_epoch = 3;
  const { serializedCheckpoint } = JSON.parse(r.input.commands.split('\n')[3]).input.originalPayment;
  const ordered = requests.toSorted((a, b) => Buffer.compare(Buffer.from(a.requestId), Buffer.from(b.requestId)));
  const { expected } = populateHistory(selection, ordered.length, 1, { serializedCheckpoint, requests: ordered }, funding);
  const inspect = () => readPayer(r.token, F(options => {
    assert.deepEqual(options, selection);
    const history = readFundingAndHistory(options);
    assert.ok(Object.isFrozen(history));
    assert.deepEqual(history, { ...expected, fundingRevision: funding.revision, ambiguityLatched: funding.ambiguityLatched });
    return history;
  }));
  let matched;
  if (mismatch) assert.throws(inspect, { stage: 'PAYER_HISTORY' });
  else {
    matched = inspect();
    assert.equal(matched.historyDigest, expected.historyDigest);
  }
  assert.deepEqual(trace.filter(Array.isArray), [['open', databasePath, true]]);
  assert.deepEqual(trace.filter(e => ['BEGIN', 'COMMIT', 'close'].includes(e)), ['BEGIN', 'COMMIT', 'close']);
  if (funding.ambiguityLatched) {
    // A clean-run refusal must not hide this history from recovery readers.
    const original = readHistory(selection);
    assert.ok(Object.isFrozen(original));
    assert.deepEqual(original, expected);
  }
  return matched;
}

// Exercise the probe adapter and the store's stopped transaction index
// twice on declared memory ports. No database or filesystem is opened.
async function checkStoppedLookups(r, provider, execution) {
  const { Store, configuration, useDatabase } = await import('./service-credit-ledger-memory.fixture.mjs');
  const config = configuration('linux-funding-lookup', 641n);
  const forbidden = () => assert.fail('unexpected clock or pricing call');
  const trace = useDatabase({ state: provider.state, ...execution });
  const inspect = () => {
    const reader = Store.openExistingReadOnly({ ...config, deriveCost: forbidden, now: forbidden });
    const start = trace.length;
    let checks = 0;
    const result = read(select(r.input), providerLedgerPorts(reader, r.expectedExecution, () => { checks++; }));
    assert.equal(checks, 5);
    assert.deepEqual(trace.slice(start).filter(step => /^(?:BEGIN|COMMIT|ROLLBACK|close)/u.test(step)),
      [...Array(5).fill(['BEGIN', 'COMMIT']).flat(), 'close']);
    assert.deepEqual(result.fundingLookups, fundingChecks);
    return result;
  };
  const first = inspect();
  assert.deepEqual(inspect(), first);
  assert.equal(trace.filter(Array.isArray).length, 2);
  assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
}

// Drive the store's actual write path on declared memory ports. Start at
// the empty row, before the offer or execution generation exists.
async function freshLedger(loss, { interleaved = false, providerRead = false, invalidBound = null } = {}) {
  const serviceLoss = ['after-service-commit', 'submit-write', 'replay-write', 'repeat-write'].includes(loss);
  const { Store, configuration, useDatabase, storedEnvelope, encodings, hashes } =
    await import('./service-credit-ledger-memory.fixture.mjs');
  // Import the owner only after the store has been bound to memory ports.
  const { createDurableServiceCreditExecutionOwner } = await import('../src/service-credit-durable-execution-owner.js');
  const { runIssuedLedgerSession } = await import('./api-credit-issued-ledger-session.fixture.mjs');
  const fixture = await createApiCreditLinuxProviderDataFixture();
  const { input: selection } = fixture;
  const { runProfile, commands, runReplies, recoveryProfile, recoveryReply } = selection;
  const input = { runProfile, commands, runReplies, recoveryProfile, recoveryReply };
  const bootstrap = decodeIssuedProviderOperatorBootstrap(selection.providerProfile);
  const { serviceStore, offer, service, executionSetup } =
    bindIssuedProviderOperatorBootstrap(bootstrap, null, null, F(() => 2_000_000_000_000), null);
  const { service: { execute, selectedDurationMs }, observation } = observeIssuedProviderReceiptService(service);
  const writes = [], row = {}, samples = [];
  const history = createHash('sha256');
  let atRead = 0, recordEncodings = 0, requestsAtRead = 0, requestEncodings = 0;
  const trace = useDatabase({ readOnly: false, compoundWrites: true, row,
    onRead() { atRead = encodings.records; requestsAtRead = encodings.requests; },
  });
  // Count only the new UTF-8 envelope at each changed commit. Exclude the
  // initial row, reads and the previous value used for comparison.
  let cumulativeBytes = 0;
  const initialResultHashes = hashes.resultHashes;
  let checksumStart, byteStart;
  function sample(originals) {
    const envelope = JSON.parse(row.envelope);
    assert.equal(envelope.revision, writes.length);
    assert.equal(envelope.ledgerState.requests.length, originals);
    assert.equal(envelope.executionState.executions.length, originals);
    // Count physical checksum work only between grant activation and
    // the last completion. Fingerprints and result hashes are separate.
    if (originals === 0) {
      checksumStart = hashes.physicalChecksums;
      byteStart = hashes.physicalChecksumBytes;
    }
    samples.push({ originals, writes: writes.length, envelopeBytes: Buffer.byteLength(row.envelope),
      physicalChecksums: hashes.physicalChecksums - checksumStart,
      physicalChecksumBytes: hashes.physicalChecksumBytes - byteStart,
      cumulativeBytes, recordEncodings, requestEncodings, resultHashes: hashes.resultHashes - initialResultHashes });
  }
  const backend = configuration('backend', 647n, JSON.parse(recoveryProfile).payerOptions.allowedRoot);
  const store = Store.openExisting({ ...backend, now: serviceStore.now,
    deriveCost: serviceStore.deriveCost, maxRequests: serviceStore.maxRequests,
    testHooks: {
      afterCommit({ operation, changed }) {
        if (!changed) return;
        recordEncodings += encodings.records - atRead;
        requestEncodings += encodings.requests - requestsAtRead;
        writes.push(operation);
        history.update(row.envelope).update('\n');
        cumulativeBytes += Buffer.byteLength(row.envelope);
      },
    },
  });
  try {
    assert.equal(store.getDurableLedgerSnapshot().ledger.revision, 0);
    store.registerOffer(offer);
    const owner = createIssuedProviderExecutionSetupOwner(executionSetup, 'CREATE_NEW', {
      read: F(() => store.getDurableExecutionSnapshot()),
      initialize: F(options => store.initializeDurableExecution(options)),
    }, { costPolicyId: offer.costPolicyId, selectedDurationMs });
    assert.equal(owner.run().revision, 2);
    const initial = store.getDurableLedgerSnapshot();
    const pins = apiCreditProviderStartupPins(ledgerProbe({ version: 1, maximumOpenMs: 8000, selection }).provider);
    for (const key of ['ledger', 'execution']) {
      const text = canonicalJson(initial[key]);
      assert.deepEqual(pins[key], { bytes: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') });
    }
    // Select the expected grant for the command stream independently. The
    // actual ledger must remain at revision two until the funding attempt.
    let trusted;
    const bound = bindGrant(input, activation => {
      trusted = activation;
      const model = new InMemoryServiceCreditModel({ now: serviceStore.now, deriveCost: serviceStore.deriveCost });
      model.registerOffer(offer);
      return model.activateGrantFromTrustedRecord(activation);
    });
    function activate() {
      assert.equal(writes.length, 2);
      const grant = store.activateGrantFromTrustedRecord(trusted);
      assert.equal(store.getDurableLedgerSnapshot().ledger.revision, 3);
      assert.deepEqual(writes, ['registerOffer', 'initializeDurableExecution', 'activateGrantFromTrustedRecord']);
      return grant;
    }
    let lookups = 0;
    function lookup(original) {
      lookups++;
      const result = store.readOriginalFundingGrant(original);
      if (loss && !serviceLoss) return result;
      assert.equal(writes.length, 3);
      sample(0);
      return result;
    }
    let payer;
    const { expectedExecution } = ledgerProbe({ version: 1, maximumOpenMs: 8000, selection: { ...selection, ...input } });
    const codes = new Map();
    let calls = 0;
    const runner = createDurableServiceCreditExecutionOwner({
      store, execute(identity) { calls++; return execute(identity); },
      deadlineRuntime: { monotonicNowNs: () => 0n, schedule: wake => wake, cancel() {} },
    });
    try {
      async function dispatch(request) {
        const start = writes.length;
        const result = await runner.run({ request, selectedDurationMs });
        assert.equal(result.status, 'SUCCEEDED');
        assert.deepEqual(writes.slice(start), ['prepareDurableExecution', 'persistDurableExecutionFence', 'completeDurableExecution']);
        codes.set(request.requestId, result.cachedResult.resultCode);
        if ([1, 10, 25, 50, 75, 100].includes(codes.size)) sample(codes.size);
        return result.cachedResult.resultCode;
      }
      payer = await runIssuedLedgerSession({ fixture, input, ...bound, activate, lookup, dispatch, codes, loss, interleaved, providerRead, invalidBound });
      if (loss && !serviceLoss) {
        assert.equal(lookups, 1);
        assert.equal(calls, 0);
        assert.equal(codes.size, 0);
        assert.equal(writes.length, loss === 'after-grant' ? 3 : 2);
        const { ledger, execution } = store.getDurableLedgerSnapshot();
        assert.equal(ledger.revision, writes.length);
        assert.equal(ledger.state.requests.length, 0);
        assert.equal(execution.executionState.executions.length, 0);
        return payer;
      }
      if (!serviceLoss) {
        const request = JSON.parse(bound.commands[104].input.originalRequestJson);
        const replay = await runner.run({ request, selectedDurationMs });
        assert.equal(replay.status, 'CACHED_SUCCESS');
        assert.equal(replay.cachedResult.resultCode, codes.get(request.requestId));
        assert.equal(replay.cachedResult.resultCode, payer.firstCode);
      }
      assert.equal(hashes.resultHashes - initialResultHashes, samples.at(-1).resultHashes);
      assert.equal(calls, 100);
    } finally { await runner.close(); }
    const { observeReceiptClose } = await import('./api-credit-linux-provider.behavior.mjs');
    const closeCommand = canonicalJson({ version: 1, id: 'ledger-close', operation: 'CLOSE_RECEIPTS', argument: null });
    const { outcome, writes: control } = await observeReceiptClose(observation, { input: [closeCommand] });
    assert.equal(outcome.exitCode, 0);
    const closed = control.at(-1).result;
    assert.deepEqual(closed, { status: 'CLOSED', executionCalls: 100,
      receiptCodesDigest: hash([...codes.values()]).slice('sha256:'.length) });
    const { ledger, execution } = store.getDurableLedgerSnapshot();
    assert.equal(ledger.revision, 303);
    assert.equal(trace.filter(step => step === 'update').length, 303);
    assert.ok(row.envelope === storedEnvelope(ledger.state, execution.executionState, execution.revision));
    const final = samples.at(-1);
    assert.equal(final.originals, 100);
    // All 303 envelopes with LF separators, using the independent settlement
    // fixture. Each replacement is separately reconstructed by the memory port.
    assert.equal(history.digest('hex'), '745749068bb0c5160e141f4e7225ef21c70e62c40b35060077b0f1ea4816f0ef');
    assert.equal(final.writes, ledger.revision);
    assert.equal(final.envelopeBytes, Buffer.byteLength(row.envelope));
    assert.equal(final.cumulativeBytes, cumulativeBytes);
    for (const point of samples) {
      assert.equal(point.recordEncodings, point.originals * 3);
      assert.equal(point.requestEncodings, point.originals * 2);
      assert.equal(point.resultHashes, point.originals * 2);
      assert.equal(point.physicalChecksums, point.originals * 3);
      // The domain and separator replace the leading checksum field
      // in the UTF-8 hash input. Exclude the three setup writes.
      const removedBytes = Buffer.byteLength('"checksum":"sha256:' + '0'.repeat(64) + '",')
        - Buffer.byteLength('zenon-x402:service-credit-sqlite-physical-v2\0');
      assert.equal(point.physicalChecksumBytes,
        point.cumulativeBytes - samples[0].cumulativeBytes - removedBytes * point.physicalChecksums);
    }
    assert.equal(lookups, 1);
    assert.equal(trace[0][1], JSON.parse(input.recoveryProfile).backendOptions.databasePath);
    const closeFrames = closeCommand + '\n' + canonicalJson(control.at(-1)) + '\n';
    const result = { input, payer, codes, row, backend, selectedDurationMs, expectedExecution, closed, closeFrames };
    if (serviceLoss) return result;
    return { ...result, samples, before: canonicalJson(ledger), execution: canonicalJson(execution) };
  } finally { store.close(); }
}

// Explicit synthetic input for the comparison CLI. The ordinary DATA
// reporter must never include the private wire format in its JSON output.
export async function createCleanProviderHistoryFixture() {
  const session = await freshLedger();
  const { inspectStoppedProviderReceipts } = await import('./api-credit-service-loss.fixture.mjs');
  return inspectStoppedProviderReceipts(session);
}

async function checkReceiptHistory() {
  const r = await freshLedger();
  const provider = JSON.parse(r.before), execution = JSON.parse(r.execution);
  const executions = new Map(execution.executionState.executions.map(row => [row.request.requestId, row]));
  const { codes } = r;
  const replies = r.input.runReplies.trimEnd().split('\n').map(JSON.parse);
  const originalRequestIds = replies.slice(4, 104).map(row => row.result.requestId);
  r.token = select(r.input);
  const observation = read(r.token, ports(r).value);
  assert.equal(observation.receiptCodesDigest, hash(originalRequestIds.map(id => codes.get(id))).slice('sha256:'.length));
  assert.equal(observation.receiptCodesDigest, r.closed.receiptCodesDigest);
  assert.equal(observation.successfulExecutions, r.closed.executionCalls);

  // Both halves agree and the ledger checksum is valid, but the revision
  // cannot come from the selected clean trace.
  for (const revision of [302, 304, 401]) {
    const shifted = { ...r, before: canonicalJson(envelope(provider.state, revision)),
      execution: canonicalJson({ ...execution, revision }) };
    const token = select(r.input), p = ports(shifted);
    assert.throws(() => read(token, p.value), { stage: 'CLEAN_LEDGER_REVISION' });
    assert.deepEqual(p.trace, ['snapshot', 'close']);
    assert.throws(() => readPayer(token, F(() => payerHistory(r))), { stage: 'PAYER_HISTORY' });
  }

  await checkStoppedLookups(r, provider, execution);
  const observed = readPayer(r.token, r.payer.read);
  assert.equal(observed.ownerEpoch, 3);
  assert.equal(observed.fundingRevision, 3);
  assert.equal(observed.ambiguityLatched, false);
  assert.equal(observed.requests, 100);
  assert.deepEqual(r.payer.trace.filter(e => Array.isArray(e) || e === 'close').map(e => e === 'close' ? e : e[2]),
    [false, 'close', false, 'close', false, 'close', true, 'close']);

  const { inspectStoppedProviderReceipts } = await import('./api-credit-service-loss.fixture.mjs');
  await inspectStoppedProviderReceipts(r);

  // Another writable open changes only the epoch. A matching history
  // digest and all 100 correct receipts are insufficient for this run.
  r.payer.reopenWriter();
  const extraWriter = select(r.input);
  read(extraWriter, ports(r).value);
  assert.throws(() => readPayer(extraWriter, F(options => {
    const history = r.payer.read(options);
    assert.equal(history.historyDigest, observed.historyDigest);
    assert.equal(history.ownerEpoch, 4);
    return history;
  })), { stage: 'PAYER_HISTORY' });
  const payer = payerHistory(r);
  for (const row of payer.requests) row.resultCode = codes.get(row.requestId);
  const independent = select(r.input);
  read(independent, ports(r).value);
  assert.deepEqual(await comparePayerRows({ ...r, token: independent }, payer.requests, false), observed);
  const other = select(r.input);
  read(other, ports(r).value);
  payer.requests[0].resultCode = payer.requests[1].resultCode;
  await comparePayerRows({ ...r, token: other }, payer.requests, true);

  // A different receipt still refuses if its matching commitment and full
  // provider checksum were recomputed consistently.
  const row = provider.state.requests[0];
  row.cachedResult.resultCode = codes.get(provider.state.requests[1].requestId);
  executions.get(row.requestId).resultCommitment = 'sha256:' + createHash('sha256')
    .update('zenon-x402:service-credit-sqlite-result-v1\0').update(canonicalJson(row.cachedResult)).digest('hex');
  const wrong = canonicalJson(envelope(provider.state));
  assert.throws(() => verify(select(r.input), wrong, canonicalJson(execution), wrong, r.expectedExecution),
    { stage: 'REQUEST_EXECUTION_BINDING' });
  return r.samples;
}
// Rebuild the grant, transcript, 100 successful executions and checksums around
// the changed activation. The independently selected purchase stays untouched.
async function refuseForeignActivation(change, stage = 'FUNDING_AUTHORITY') {
  const r = await fixture(change);
  const p = ports(r);
  assert.throws(() => verify(r.token, r.before, r.execution, r.after, r.expectedExecution), { stage });
  assert.throws(() => read(r.token, p.value), { stage });
  assert.deepEqual(p.trace, ['snapshot', 'close']);
  assert.throws(() => readPayer(r.token, F(() => assert.fail('unexpected payer read'))), { stage: 'PAYER_HISTORY' });
}
check('ledger refuses a settlement for a different transaction after 100 successes', async () => {
  await refuseForeignActivation((activation, profile) => {
    const foreign = 'zenontx:' + 'f'.repeat(64);
    assert.notEqual(activation.transactionId, foreign);
    activation.sourceSettlementId = settlementFixture(profile, foreign);
  });
});
check('ledger refuses another authority even with a matching settlement and grant', async () => {
  await refuseForeignActivation((activation, profile) => {
    activation.authorityProfileVersion++;
    activation.sourceSettlementId = settlementFixture({ ...profile, profileVersion: activation.authorityProfileVersion }, activation.transactionId);
  });
});
check('ledger requires the selected verifier and confirmation policy for the same settlement', async () => {
  await refuseForeignActivation(activation => { activation.verifierVersion++; });
  await refuseForeignActivation(activation => { activation.confirmationPolicy.minimumConfirmations++; });
});
check('ledger refuses a substituted resource binding shared by the offer and activation', async () => {
  await refuseForeignActivation((activation, _profile, offer) => {
    const foreign = 'sha256:' + 'f'.repeat(64);
    assert.notEqual(offer.resourceBinding, foreign);
    activation.resourceBinding = foreign;
    offer.resourceBinding = foreign;
  }, 'GRANT_PURCHASE');
});
check('deferred receipts must match the real product and both durable request histories', checkReceiptHistory);
check('buyer recovery binds both private frames to the prepare reply and independent commit', async () => {
  const { checkBuyerRecoveryCommands } = await import('./api-credit-issued-ledger-session.fixture.mjs');
  checkBuyerRecoveryCommands(await createApiCreditLinuxProviderDataFixture());
});
check('buyer recovery rejects a different original, writer, trust root or query deadline', async () => {
  const { checkBuyerRecoveryIdentity } = await import('./api-credit-issued-ledger-session.fixture.mjs');
  checkBuyerRecoveryIdentity(await createApiCreditLinuxProviderDataFixture());
});
check('grant recovery selection binds the original query before funding', async () => {
  const { checkRecoverySelection } = await import('./api-credit-issued-ledger-session.fixture.mjs');
  checkRecoverySelection(await createApiCreditLinuxProviderDataFixture());
});
function serviceFrames(input) {
  const lines = text => text.trimEnd().split('\n').slice(4);
  return [input.recoveryProfile, lines(input.commands), lines(input.runReplies)];
}
const frame = lines => lines.map(line => line + '\n').join('');
function rejectsService(profile, commands, replies) {
  assert.throws(() => prepare(profile, frame(commands), frame(replies)),
    { name: 'TypeError', message: 'API_CREDIT_SERVICE_RECOVERY_INPUTS_UNAVAILABLE' });
}

check('service recovery binds the original profile to one or one hundred private requests', async () => {
  const [profile, commands, replies] = serviceFrames((await createApiCreditLinuxProviderDataFixture()).input);
  for (const n of [1, 100]) {
    for (const m of [n - 1, n]) {
      const pair = prepare(profile, frame(commands.slice(0, n)), frame(replies.slice(0, m)));
      assert.ok(Object.isFrozen(pair));
      assert.equal(JSON.stringify(pair), '{}');
      assert.deepEqual({ ...pair }, {});
      const history = JSON.parse(pair.recordedHistoryText);
      const selected = JSON.parse(pair.serviceSelectionText);
      assert.equal(selected.grantId, JSON.parse(profile).selection.selectedGrantId);
      assert.equal(selected.requests.length, n);
      assert.equal(history.requests.length, n);
      for (let i = 0; i < n; i++) {
        const { requestId, authorizationHeader } = JSON.parse(commands[i]).input;
        assert.deepEqual(history.requests[i], { requestId, authorizationHeader });
        assert.deepEqual(selected.requests[i], { requestId, resultCode: i < m ? JSON.parse(replies[i]).result.resultCode : null });
      }
    }
  }
});
check('service recovery refuses foreign selectors and repeated originals even with fresh command IDs', async () => {
  const [profile, commands, replies] = serviceFrames((await createApiCreditLinuxProviderDataFixture()).input);
  const [one, two] = commands.map(JSON.parse);
  const reject = item => rejectsService(profile, [commands[0], canonicalJson(item)], [replies[0]]);
  reject({ ...one, id: two.id });
  reject({ ...two, id: one.id });
  for (const patch of [
    { requestId: one.input.requestId }, { authorizationHeader: one.input.authorizationHeader },
    { grantId: 'another.grant' }, { serviceResourceUrl: 'https://example.invalid/service-credit/v1/execute' },
    { originalBodyBase64: 'eA==' },
  ]) reject({ ...two, input: { ...two.input, ...patch } });
  const other = JSON.parse(profile);
  other.authorizationHeader = two.input.authorizationHeader;
  rejectsService(canonicalJson(other), [commands[0]], []);
  rejectsService(profile, [commands[1]], []);
  const limited = JSON.parse(profile);
  limited.backendOptions.limits.maxRequests = 1;
  rejectsService(canonicalJson(limited), commands.slice(0, 2), [replies[0]]);
});
check('service recovery refuses torn frames, reply gaps, queued replays and extra output', async () => {
  const [profile, commands, replies] = serviceFrames((await createApiCreditLinuxProviderDataFixture()).input);
  const [one, two] = commands, [first, second] = replies;
  for (const [issued, delivered] of [
    [[], []], [[one, two], []], [[one, two], [second]], [[one, two], [second, first]],
    [[one], [first, second]], [[one, two], [first, first]], [[one, two], [first, '']],
    [[one, commands[100]], [first]], [[one, commands[101]], [first]],
    [commands.slice(0, 101), replies.slice(0, 100)], [[one + ' '], []], [[one], [first + ' ']],
  ]) rejectsService(profile, issued, delivered);
  for (const args of [
    [profile, one, ''], [profile, one + '\n', first], [profile + '\n', one + '\n', ''],
    [profile, one + '\n', first + '\n', null],
  ]) assert.throws(() => prepare(...args), /API_CREDIT_SERVICE_RECOVERY_INPUTS_UNAVAILABLE/);
});
check('stopped service recovery accepts one exact final repeat without inferring a reply', async () => {
  const [profile, commands, replies] = serviceFrames((await createApiCreditLinuxProviderDataFixture()).input);
  const [one, two] = commands, [answer, second] = replies;
  const replay = JSON.parse(commands[100]);
  const receipt = JSON.parse(replies[100]);
  const run = (issued, completed) => stopped(profile, frame(issued), frame(completed));
  const reject = (issued, completed) => assert.throws(() => run(issued, completed),
    { name: 'TypeError', message: 'API_CREDIT_SERVICE_RECOVERY_INPUTS_UNAVAILABLE' });
  const question = quarantine(profile, frame([one]), '');
  assert.equal(JSON.parse(question.fundingInspectionText).originalRequestJson, JSON.parse(one).input.originalRequestJson);
  assert.throws(() => quarantine(profile, frame([one]), frame([answer])));
  assert.throws(() => quarantine(profile, frame([one, two]), ''));
  const first = run([one], []);
  assert.equal(first.stoppedCommand.replyPresent, false);
  assert.equal(JSON.parse(first.serviceSelectionText).requests[0].resultCode, null);
  const original = run([one, two], [answer, second]);
  for (const operation of ['replayService', 'submitService']) {
    const last = canonicalJson({ ...replay, operation });
    const reply = canonicalJson({ ...receipt, operation });
    const issued = [one, two, last];
    assert.throws(() => quarantine(profile, frame(issued), frame([answer, second])));
    for (const replyPresent of [true, false]) {
      const pair = run(issued, replyPresent ? [answer, second, reply] : [answer, second]);
      assert.equal(JSON.stringify(pair), '{}');
      assert.deepEqual(pair.stoppedCommand, {
        operation, position: 1, repeat: true, replyPresent, authority: 'NONE', deliveryConfirmed: false,
      });
      assert.equal(pair.recordedHistoryText, original.recordedHistoryText);
      assert.equal(pair.serviceSelectionText, original.serviceSelectionText);
    }
    reject([one, last, two], [answer, second]);
    reject([one, canonicalJson({ ...replay, operation, id: JSON.parse(one).id })], [answer]);
    reject([one, canonicalJson({ ...replay, operation, input: { ...replay.input,
      authorizationHeader: JSON.parse(two).input.authorizationHeader } })], [answer]);
    reject(issued, [answer]);
    reject(issued, [answer, second, reply.slice(0, -1)]);
    reject(issued, [answer, second, canonicalJson({ ...JSON.parse(answer), id: replay.id, operation })]);
  }
  reject([commands[100]], []);
  reject([one, commands[101]], [answer]);
});
check('stopped recovery keeps interleaved replies on their original rows', async () => {
  const [profile, commands, replies] = serviceFrames((await createApiCreditLinuxProviderDataFixture()).input);
  const [one, two, three] = commands, [first, second, third] = replies;
  const repeat = { id: 'repeat-second', operation: 'submitService' };
  const repeated = canonicalJson({ ...JSON.parse(two), ...repeat });
  const answer = JSON.parse(second);
  const replayed = canonicalJson({ ...answer, ...repeat, result: { ...answer.result, replayed: true, newDispatchRequested: false } });
  const issued = [one, commands[100], two, repeated, three];
  const complete = [first, replies[100], second, replayed, third];
  for (const n of [2, 3]) {
    const expected = prepare(profile, frame([one, two, three]), frame(replies.slice(0, n)));
    const pair = stopped(profile, frame(issued), frame(complete.slice(0, n + 2)));
    assert.equal(pair.recordedHistoryText, expected.recordedHistoryText);
    assert.equal(pair.serviceSelectionText, expected.serviceSelectionText);
    assert.deepEqual(pair.stoppedCommand, { operation: 'submitService', position: 3, repeat: false,
      replyPresent: n === 3, deliveryConfirmed: false, authority: 'NONE' });
  }
  const last = stopped(profile, frame(issued.slice(0, 4)), frame(complete.slice(0, 3)));
  assert.equal(last.stoppedCommand.position, 2);
  assert.equal(last.stoppedCommand.repeat, true);
  assert.equal(last.stoppedCommand.replyPresent, false);
  assert.equal(JSON.parse(last.serviceSelectionText).requests[1].resultCode, answer.result.resultCode);
  const unresolved = frame(complete.slice(0, -1));
  const question = quarantine(profile, frame(issued), unresolved);
  assert.equal(JSON.parse(question.fundingInspectionText).originalRequestJson, JSON.parse(three).input.originalRequestJson);
  rejectsService(profile, issued, complete);
});
check('interleaved history refuses a changed repeat or a gap before the last original', async () => {
  const [profile, commands, replies] = serviceFrames((await createApiCreditLinuxProviderDataFixture()).input);
  const [one, two] = commands, [first] = replies;
  const replay = JSON.parse(commands[100]), receipt = JSON.parse(replies[100]);
  function reject(command, reply) {
    const issued = frame([one, canonicalJson(command), two]);
    const completed = frame(reply ? [first, canonicalJson(reply)] : [first]);
    for (const select of [stopped, quarantine, heldResult]) {
      assert.throws(() => select(profile, issued, completed), { message: 'API_CREDIT_SERVICE_RECOVERY_INPUTS_UNAVAILABLE' });
    }
  }
  for (const operation of ['replayService', 'submitService']) {
    const command = { ...replay, operation }, reply = { ...receipt, operation };
    const resultCode = 'another-code', responseJson = JSON.stringify({ ok: true, resultCode });
    reject(command, { ...reply, result: { ...reply.result, resultCode, responseJson } });
    reject(command, { ...reply, result: { ...reply.result, replayed: false, newDispatchRequested: true } });
    reject(command, { ...reply, id: 'unrelated' });
    reject(command, null);
    reject({ ...command, input: { ...command.input, authorizationHeader: JSON.parse(two).input.authorizationHeader } }, reply);
    assert.throws(() => heldResult(profile, frame([one, canonicalJson(command)]), frame([first])));
  }
});
check('repeated service reads share the session command budget without consuming original slots', async () => {
  const [profile, commands, replies] = serviceFrames((await createApiCreditLinuxProviderDataFixture()).input);
  const selection = JSON.parse(profile);
  selection.backendOptions.limits.maxRequests = 1;
  const limited = canonicalJson(selection);
  const repeats = line => Array.from({ length: 124 }, (_, i) => canonicalJson({ ...JSON.parse(line), id: 'again-' + i }));
  const issued = [commands[0], ...repeats(commands[100])], completed = [replies[0], ...repeats(replies[100])];
  const prefix = frame(completed.slice(0, 123));
  const pair = stopped(limited, frame(issued.slice(0, 124)), prefix);
  assert.equal(pair.stoppedCommand.position, 1);
  assert.equal(JSON.parse(pair.recordedHistoryText).requests.length, 1);
  assert.throws(() => stopped(limited, frame(issued), frame(completed.slice(0, 124))));
  assert.throws(() => stopped(limited, frame([...issued.slice(0, 123), commands[1]]), prefix));
  assert.throws(() => stopped(limited, frame([...issued.slice(0, 123), issued[1]]), prefix));
});
check('lost buyer output after interleaved reads matches exactly 100 provider executions', async () => {
  const result = await freshLedger('submit-write', { interleaved: true });
  const { input, payer } = result;
  const { issued, delivered, retained } = payer;
  // Omitting an acknowledged read can leave identical recovery rows, but
  // the in-process write receipt must still bind the entire session.
  const omit = text => text.split('\n').toSpliced(25, 1).join('\n');
  const detached = lines => stopped(input.recoveryProfile, lines(issued), lines(delivered));
  assert.equal(detached(omit).serviceSelectionText, detached(text => text).serviceSelectionText);
  assert.throws(() => interrupted(input.recoveryProfile, omit(issued), omit(delivered), retained),
    { message: 'API_CREDIT_SERVICE_RECOVERY_INPUTS_UNAVAILABLE' });
  const { recoverIssuedServiceLoss } = await import('./api-credit-service-loss.fixture.mjs');
  const observed = await recoverIssuedServiceLoss(result, 'submit-write');
  assert.equal(observed.successfulExecutions, 100);
  assert.equal(observed.receiptCodesDigest, result.closed.receiptCodesDigest);
});
check('quarantined history selects the first loss and refuses a replay or a gap as a fresh execution', async () => {
  const [profile, commands, replies] = serviceFrames((await createApiCreditLinuxProviderDataFixture()).input);
  const [one, two, three] = commands, [answer, next] = replies;
  const run = (issued, delivered) => heldHistory(profile, frame(issued), frame(delivered));
  const single = run([one], []);
  assert.equal(single.fundingInspectionText, quarantine(profile, frame([one]), '').fundingInspectionText);
  assert.equal(single.recordedResultText, heldResult(profile, frame([one]), '').recordedResultText);
  const selection = JSON.parse(single.quarantinedSelectionText);
  assert.deepEqual(selection.requests, [{ requestId: JSON.parse(one).input.requestId, resultCode: null }]);
  assert.doesNotMatch(single.quarantinedSelectionText, /ServiceCredit |\.sqlite|originalPayment|authorizationHeader/);
  const historical = JSON.parse(answer);
  historical.result.replayed = true;
  historical.result.newDispatchRequested = false;
  const cached = canonicalJson(historical);
  assert.doesNotThrow(() => heldResult(profile, frame([one, two]), frame([cached])));
  for (const [issued, delivered] of [
    [[one], [answer]], [[one, two], [cached]], [[one, two, three], [answer]],
    [[one, two, three], [next, answer]], [[one, commands[100]], [answer]],
    [[one, canonicalJson({ ...JSON.parse(one), id: 'again' })], [answer]],
  ]) assert.throws(() => run(issued, delivered), { message: 'API_CREDIT_SERVICE_RECOVERY_INPUTS_UNAVAILABLE' });
});
check('held payer history binds an unanswered first request without counting a reply', async () => {
  const [profile, [one]] = serviceFrames((await createApiCreditLinuxProviderDataFixture()).input);
  const { fundingInspectionText, quarantinedSelectionText } = heldBatch(profile, frame([one]), '');
  const { decodeApiCreditPayerInspectionProfile: decode, decodeApiCreditFundingInspectionProfile: fundingOnly } =
    await import('../src/api-credit-funding-inspection-profile.js');
  const payer = JSON.parse(fundingInspectionText);
  const selection = JSON.parse(quarantinedSelectionText);
  const { requestId, originalRequestJson } = JSON.parse(one).input;
  assert.equal(payer.fundingInspectionVersion, 3);
  assert.equal(payer.heldRequestCount, 1);
  assert.equal(selection.quarantinedHistoryVersion, 2);
  assert.deepEqual(selection.requests, [{ requestId, requestDigest: createHash('sha256').update(originalRequestJson).digest('hex'),
    resultCode: null }]);
  assert.throws(() => fundingOnly(fundingInspectionText));
  for (const change of [{ heldRequestCount: 0 }, { heldRequestCount: 101 }, { heldRequestCount: 1.5 },
    { heldHistoryDigest: null }, { heldHistoryDigest: '0'.repeat(64) }, { fundingInspectionVersion: 2 },
    { payerOptions: { ...payer.payerOptions, custodyPolicy: { ...payer.payerOptions.custodyPolicy, maxRequests: 1 } },
      heldRequestCount: 2 }]) assert.throws(() => decode(canonicalJson({ ...payer, ...change })));
});
check('held payer history keeps issue order while matching one hundred originals by ID', async () => {
  const [profile, commands, replies] = serviceFrames((await createApiCreditLinuxProviderDataFixture()).input);
  const order = [0, ...Array.from({ length: 98 }, (_, i) => 98 - i), 99];
  const prefix = order.slice(0, -1).map(i => {
    const reply = JSON.parse(replies[i]);
    const resultCode = 'sha256:' + createHash('sha256').update('receipt-' + i).digest('hex');
    Object.assign(reply.result, { resultCode, responseJson: JSON.stringify({ ok: true, resultCode }) });
    return canonicalJson(reply);
  });
  const pair = heldBatch(profile, frame(order.map(i => commands[i])), frame(prefix));
  const { grantId, requests } = JSON.parse(pair.quarantinedSelectionText);
  assert.equal(JSON.parse(pair.fundingInspectionText).heldRequestCount, 100);
  assert.deepEqual(requests.map(row => row.requestId), order.map(i => JSON.parse(commands[i]).input.requestId));
  const sorted = [...requests].sort((a, b) => a.requestId < b.requestId ? -1 : 1);
  const digest = createHash('sha256').update('zenon-x402:v6-quarantined-history-v1\0')
    .update(canonicalJson({ grantId, requests: sorted })).digest('hex');
  assert.equal(JSON.parse(pair.fundingInspectionText).heldHistoryDigest, 'sha256:' + digest);
  assert.ok(Buffer.byteLength(pair.quarantinedSelectionText) + 1 <= 32768);
  assert.doesNotMatch(pair.quarantinedSelectionText, /ServiceCredit |\.sqlite|originalPayment|authorizationHeader/);
});
check('quarantine after interleaved reads still selects the unanswered last original', async () => {
  const result = await freshLedger('after-service-commit', { interleaved: true });
  const { input, payer } = result;
  const { issued, delivered } = payer;
  const { originalRequestJson } = JSON.parse(input.commands.split('\n')[103]).input;
  const question = quarantine(input.recoveryProfile, issued, delivered);
  assert.equal(JSON.parse(question.fundingInspectionText).originalRequestJson, originalRequestJson);
  const { inspectHeldProviderReceipt } = await import('./api-credit-service-loss.fixture.mjs');
  await inspectHeldProviderReceipt(result, { injectCoordinatorFaults: false });
});

check('a lost final service response distinguishes a pending cut from callback quarantine', async () => {
  const result = await freshLedger('after-service-commit');
  const { recoverIssuedServiceLoss } = await import('./api-credit-service-loss.fixture.mjs');
  const observed = await recoverIssuedServiceLoss(result);
  assert.equal(observed.successfulExecutions, result.closed.executionCalls);
  assert.equal(observed.receiptCodesDigest, result.closed.receiptCodesDigest);
});
check('a quarantined grant identifies only its exact unanswered original without releasing custody', async () => {
  const { payer, input } = await freshLedger('after-service-commit');
  const { inspectQuarantinedOriginal } = await import('./api-credit-service-loss.fixture.mjs');
  await inspectQuarantinedOriginal(payer, input.recoveryProfile);
});
check('a stopped buyer matches the held last original to its provider receipt with no new service call', async () => {
  const result = await freshLedger('after-service-commit');
  const { inspectHeldProviderReceipt } = await import('./api-credit-service-loss.fixture.mjs');
  await inspectHeldProviderReceipt(result);
});
for (const loss of ['submit-write', 'replay-write', 'repeat-write']) {
  check('service recovery matches the retained result after ' + loss + ' interruption', async () => {
    const result = await freshLedger(loss);
    const { recoverIssuedServiceLoss } = await import('./api-credit-service-loss.fixture.mjs');
    const observed = await recoverIssuedServiceLoss(result, loss);
    assert.equal(observed.successfulExecutions, result.closed.executionCalls);
    assert.equal(observed.receiptCodesDigest, result.closed.receiptCodesDigest);
  });
}
check('lost funding reply finds the original grant without releasing the budget', async () => {
  await freshLedger('after-grant');
  // The fixture already issued its grant. A malformed response cannot permit handoff.
  for (const invalidBound of ['body-prefix', 'framing', 'partly-read']) {
    await freshLedger('after-grant', { invalidBound });
  }
});
check('lost funding reply with no grant cannot start another payment', () => freshLedger('before-grant'));
check('lost funding reply matches a recorded provider grant without an HTTP lookup', async () => {
  const text = await freshLedger('after-grant', { providerRead: true });
  const { compareApiCreditProviderGrantHistory: compare, compareApiCreditFundingHistory } =
    await import('../src/api-credit-compare-funding-history.js');
  const refused = { name: 'TypeError', message: 'FUNDING_HISTORY_COMPARISON_UNAVAILABLE' };
  assert.throws(() => compareApiCreditFundingHistory(text), refused);
  assert.throws(() => compare(text, {}), refused);
  assert.throws(() => new compare(text), refused);
  for (const input of [text.slice(0, -1), text + '\n', text.replace('\n', '\r\n'),
    text.replace('"authority":"NONE"', '"authority":"NONE","authority":"NONE"'), 'a'.repeat(110000)]) {
    assert.throws(() => compare(input), refused);
  }
  for (const change of [
    ([profile]) => { profile.expectedOriginal.requestId += '.other'; },
    ([,payer]) => { payer.serializedCheckpoint += ' '; },
    ([,,command]) => { command.id = 'different'; },
    ([,,command,reply]) => { command.operation = reply.operation = 'ADMIT_ORIGINAL'; },
    ([,,command]) => { command.argument = {}; },
    ([,,,reply]) => { reply.outcome = 'HELD'; },
    ([,,,reply]) => { reply.result.mayStartPayment = true; },
    ([,,,reply]) => { reply.result.record.grantId = 'grant_' + 'c'.repeat(64); },
    ([,,,reply]) => { reply.result.record.availableUnits--; },
  ]) {
    const rows = text.trimEnd().split('\n').map(JSON.parse);
    change(rows);
    assert.throws(() => compare(frame(rows.map(canonicalJson))), refused);
  }
});
check('lost funding reply with no local provider grant preserves the original reservation', async () => {
  const text = await freshLedger('before-grant', { providerRead: true });
  const { compareApiCreditProviderGrantHistory: compare } = await import('../src/api-credit-compare-funding-history.js');
  // Even a NOT_RECORDED reply must identify this payment. Recomputing the
  // query digest for a different transaction cannot change the checkpoint.
  const rows = text.trimEnd().split('\n').map(JSON.parse);
  const { originalFunding } = rows[3].result;
  originalFunding.transactionId = 'zenontx:' + 'f'.repeat(64);
  const expected = rows[0].expectedOriginal;
  const { request } = captureServiceCreditOriginalFundingGrantQuery({
    queryVersion: 1, requestId: expected.requestId, originalFunding,
  });
  assert.notEqual(expected.queryDigest, request.canonicalBodyDigest);
  expected.queryDigest = request.canonicalBodyDigest;
  assert.throws(() => compare(frame(rows.map(canonicalJson))), { message: 'FUNDING_HISTORY_COMPARISON_UNAVAILABLE' });
});

check('payer-history-matches-all-100-selected-originals-after-provider-close', async () => {
  const r = await fixture(), portsWithTrace = ports(r), expected = payerHistory(r);
  const selected = JSON.parse(r.input.recoveryProfile).payerOptions;
  assert.throws(() => readPayer(r.token, F(() => assert.fail('payer opened before provider close'))));
  read(r.token, portsWithTrace.value);
  let reads = 0;
  const reader = F(configuration => {
    reads++;
    assert.deepEqual(portsWithTrace.trace, fullRead);
    assert.deepEqual(configuration, { databasePath: selected.databasePath, allowedRoot: selected.allowedRoot,
      resourceUrl: selected.fundingResourceUrl, custodyPolicy: selected.custodyPolicy });
    return expected;
  });
  assert.deepEqual(readPayer(r.token, reader), { status: 'PAYER_REQUEST_HISTORY_MATCHED', requests: 100,
    fundingCheckpointSha256: expected.fundingCheckpointSha256, historyDigest: expected.historyDigest,
    ownerEpoch: 3, fundingRevision: 3, ambiguityLatched: false, storeCloseReturned: true, authority: 'NONE' });
  assert.throws(() => readPayer(r.token, reader));
  assert.equal(reads, 1);
});
check('payer-history-compares-real-v6-rows-with-the-provider-result-for-every-request', async () => {
  for (const changed of [false, true]) {
    const r = await fixture();
    const ledger = read(r.token, ports(r).value);
    const { requests } = payerHistory(r);
    if (changed) requests[50].resultCode = 'other.result';
    const matched = await comparePayerRows(r, requests, changed);
    if (!changed) assert.equal(matched.requests, ledger.successfulExecutions);
  }
  // Rebuild every intent, response and checksum for the alternative funding
  // history. The same originals, receipts and owner epoch still match.
  for (const revision of [5, 7]) {
    const r = await fixture();
    read(r.token, ports(r).value);
    await comparePayerRows(r, payerHistory(r).requests, true, { revision, ambiguityLatched: true });
  }
});
check('payer-history-refuses-missing-foreign-and-changed-custody', async () => {
  const mutations = [
    history => { history.requests.pop(); },
    history => { history.requests[0] = history.requests[1]; },
    history => { history.requests[0].grantId = 'foreign'; },
    history => { history.requests[0].originalRequestJson += ' '; },
    history => { history.requests[0].resultCode = 'changed'; },
    history => { history.fundingCheckpointSha256 = '0'.repeat(64); },
    history => { history.historyDigest = history.historyDigest.slice('sha256:'.length); },
    // Check each field independently at the reader port. These combinations
    // would already be refused by the persisted funding envelope parser.
    history => { history.fundingRevision = 5; },
    history => { history.ambiguityLatched = true; },
    history => { history.fundingRevision = '3'; },
    history => { history.ambiguityLatched = 0; },
    ...[0, 1, 2, 4, '3'].map(epoch => history => { history.ownerEpoch = epoch; }),
  ];
  for (const mutate of mutations) {
    const r = await fixture(), history = payerHistory(r);
    read(r.token, ports(r).value);
    mutate(history);
    assert.throws(() => readPayer(r.token, F(() => history)), { stage: 'PAYER_HISTORY' });
  }
});
check('payer-history-refuses-uncertain-close-without-another-read', async () => {
  const r = await fixture();
  let reads = 0;
  const refuse = F(() => { reads++; throw Error('declared payer close uncertainty'); });
  read(r.token, ports(r).value);
  assert.throws(() => readPayer(r.token, refuse), /declared payer close uncertainty/u);
  assert.throws(() => readPayer(r.token, refuse));
  assert.equal(reads, 1);
  const r2 = await fixture();
  assert.throws(() => read(r2.token, ports(r2, { close: () => true }).value));
  assert.throws(() => readPayer(r2.token, refuse));
  assert.equal(reads, 1);
});
check('one-original-grant-100-real-model-debits-and-execution-contract-results-match', async () => {
  const r = await fixture(), observed = verify(r.token, r.before, r.execution, r.after, r.expectedExecution);
  assert.deepEqual([observed.grants, observed.requests, observed.successfulExecutions, observed.consumedUnits, observed.heldUnits, observed.availableUnits], [1, 100, 100, 100, 0, 0]);
  assert.equal(observed.totalUnits, 100); assert.equal(observed.revision, 303); assert.equal(observed.atomicSnapshot, false);
});
check('a different provider ledger, policy or duration cannot explain the same 100 successes', async () => {
  const { input } = await createApiCreditLinuxProviderDataFixture();
  for (const change of [
    p => { p.executionSetup.ledgerId = 'another.ledger'; },
    p => { p.executionSetup.policy.policyVersion++; },
    p => { p.service.selectedDurationMs = p.executionSetup.policy.maxDurationMs; },
  ]) {
    const r = await fixture(), profile = JSON.parse(input.providerProfile);
    change(profile);
    const selection = { ...input, providerProfile: canonicalJson(profile) };
    const { expectedExecution } = ledgerProbe({ version: 1, maximumOpenMs: 8000, selection });
    const p = ports(r, { expectedExecution });
    assert.throws(() => read(r.token, p.value), { stage: 'EXECUTION_SELECTION' });
    assert.deepEqual(p.trace, ['snapshot', 'close']);
    assert.throws(() => readPayer(r.token, F(() => payerHistory(r))), { stage: 'PAYER_HISTORY' });
    assert.throws(() => read(r.token, p.value));
    assert.equal(p.trace.length, 2);
  }
});
check('all executions must use the selected duration even with valid IDs and commitments', async () => {
  const r = await fixture(), durable = JSON.parse(r.execution);
  const last = durable.executionState.executions.pop();
  const state = hydrateServiceCreditExecutionContract(durable.executionState);
  const prepared = prepareServiceCreditExecution({ state, request: last.request, policy: last.policy,
    selectedDurationMs: last.selectedDurationMs + 1, wallClockStartMs: last.wallClockStartMs });
  const fenced = fenceServiceCreditExecution({ state: prepared.state, executionId: prepared.execution.executionId,
    wallClockNowMs: last.wallClockStartMs + 1 }).fenceTransitionCandidate;
  durable.executionState = completeServiceCreditExecution({ state: fenced.state, executionId: fenced.execution.executionId,
    resultCommitment: last.resultCommitment, wallClockNowMs: last.wallClockStartMs + 2 }).state;
  assert.equal(hydrateServiceCreditExecutionContract(durable.executionState).executions.length, 100);
  assert.throws(() => verify(r.token, r.before, canonicalJson(durable), r.after, r.expectedExecution),
    { stage: 'EXECUTION_SELECTION' });
});
check('missing or malformed execution selection cannot start the snapshot read', async () => {
  const r = await fixture();
  for (const expectedExecution of [undefined, { ...r.expectedExecution, selectedDurationMs: 0 },
    { ...r.expectedExecution, generationId: 'invalid' }]) {
    const p = ports(r, { expectedExecution });
    assert.throws(() => read(r.token, p.value));
    assert.deepEqual(p.trace, []);
  }
  assert.throws(() => verify(r.token, r.before, r.execution, r.after));
  assert.equal(read(r.token, ports(r).value).successfulExecutions, 100);
});
check('selection-retains-the-existing-106-command-and-independent-original-preflight', async () => {
  const r = await fixture(); const wire = JSON.parse(r.input.commands.split('\n')[4]).input.originalRequestJson;
  assert.notEqual(wire, canonicalJson(JSON.parse(wire))); assert.equal(r.token.summary.commandFrames, 106); assert.equal(r.token.summary.distinctRequests, 100);
  assert.equal(r.token.summary.exactReplays, 1); assert.equal(r.token.summary.version, 2); assert.equal(r.token.summary.ledgerProbeProcesses, 2);
  const changed = { ...r.input, commands: r.input.commands.replace('"operation":"prepare"', '"operation":"inspect"') };
  assert.throws(() => select(changed));
});
check('database-and-limits-are-the-same-explicit-recovery-backend', async () => {
  const r = await fixture(), v = options(r.token), recovery = JSON.parse(r.input.recoveryProfile);
  assert.equal(v.databasePath, recovery.backendOptions.databasePath); assert.equal(v.allowedRoot, recovery.payerOptions.allowedRoot);
  assert.equal(v.maxRequests, recovery.backendOptions.limits.maxRequests);
  const p = JSON.parse(r.input.ledgerProfile); p.backendOptions.databasePath += '.other'; assert.throws(() => select({ ...r.input, ledgerProfile: canonicalJson(p) }));
});
check('missing-cost-or-a-raised-unit-price-cannot-select-a-different-scenario', async () => {
  const r = await fixture(); for (const value of [undefined, 0, 2, '1']) { const p = JSON.parse(r.input.ledgerProfile); p.expectedCostUnits = value; if (value === undefined) delete p.expectedCostUnits; assert.throws(() => select({ ...r.input, ledgerProfile: canonicalJson(p) })); }
});
check('snapshot-payload-and-output-digests-do-not-echo-originals-or-proof-data', async () => {
  const r = await fixture(), text = JSON.stringify(verify(r.token, r.before, r.execution, r.after, r.expectedExecution));
  for (const marker of ['grant_', 'zenontx:', '/synthetic/', 'ServiceCredit ', 'paymentRequired']) assert.equal(text.includes(marker), false);
  assert.equal(r.token.summary.persistedLedgerAcceptance, 'NOT_EXECUTED');
});
check('stale-execution-revision-refuses', async () => { await refused(r => { r.execution = mutated(r.execution, v => { v.revision--; }); }); });
check('changed-ledger-between-bracketing-reads-refuses-even-with-a-new-valid-checksum', async () => { await refused(r => { r.after = mutated(r.after, v => { v.revision++; }); }); });
check('tampered-public-ledger-checksum-refuses', async () => { await refused(r => { r.before = r.after = mutated(r.before, v => {}); const v = JSON.parse(r.before); v.checksum = 'sha256:' + 'f'.repeat(64); r.before = r.after = canonicalJson(v); }); });
check('missing-or-extra-request-cannot-be-counted-as-100', async () => { await refused(r => { r.before = r.after = mutated(r.before, v => { v.state.requests.pop(); }); }); });
check('missing-execution-with-100-successful-ledger-rows-refuses', async () => { await refused(r => { r.execution = mutated(r.execution, v => { v.executionState.executions.pop(); }); }); });
check('another-original-payment-cannot-be-used-for-the-selected-grant', async () => { await refused(r => { r.before = r.after = mutated(r.before, v => { v.state.grants[0].activation.transactionId = 'zenontx:' + 'f'.repeat(64); }); }); });
check('changed-purchase-lifetime-does-not-renew-the-original-grant', async () => { await refused(r => { r.before = r.after = mutated(r.before, v => { v.state.grants[0].expiresAt++; }); }); });
check('changed-request-identity-refuses-even-with-the-same-request-count', async () => { await refused(r => { r.before = r.after = mutated(r.before, v => { v.state.requests[0].routeId = 'foreign'; }); }); });
check('cached-result-must-match-the-original-response-and-execution-commitment', async () => { await refused(r => { r.before = r.after = mutated(r.before, v => { v.state.requests[0].cachedResult.resultCode = 'changed'; }); }); });
check('a-successful-execution-with-another-result-commitment-refuses', async () => { await refused(r => { r.execution = mutated(r.execution, v => { v.executionState.executions[0].resultCommitment = 'sha256:' + 'f'.repeat(64); }); }); });
check('unit-counters-must-preserve-the-purchased-total-and-no-held-units', async () => { await refused(r => { r.before = r.after = mutated(r.before, v => { v.state.grants[0].consumedUnits--; v.state.grants[0].availableUnits++; }); }); });
check('unknown-or-unfenced-execution-never-becomes-a-successful-run', async () => { await refused(r => { r.execution = mutated(r.execution, v => { v.executionState.executions[0].terminalClassification = 'NONE'; v.executionState.executions[0].resultCommitment = null; }); }); });
check('canonical-bounded-snapshot-strings-are-required', async () => {
  await refused(r => { r.before = ' ' + r.before; }); await refused(r => { r.execution = 'x'.repeat(1048577); });
});
check('one-owned-read-brackets-original-and-two-distinct-funding-lookups-before-close', async () => {
  const r = await fixture(), identities = [];
  const p = ports(r), lookup = p.value.readOriginalFundingGrant;
  p.value.readOriginalFundingGrant = identity => { identities.push(identity); return lookup(identity); };
  const observed = read(r.token, p.value);
  assert.deepEqual(p.trace, fullRead);
  assert.deepEqual(observed.fundingLookups, fundingChecks);
  assert.equal(observed.storeCloseReturned, true);
  assert.equal(observed.physicalRelease, 'NOT_ESTABLISHED');
  const { originalFunding } = JSON.parse(JSON.parse(r.input.commands.split('\n')[1]).input.originalGrantQueryProfile);
  assert.deepEqual(identities[0], originalFunding);
  for (const [index, key] of [[1, 'transactionId'], [2, 'paymentIntentDigest']]) {
    assert.notEqual(identities[index][key], originalFunding[key]);
    assert.deepEqual({ ...identities[index], [key]: originalFunding[key] }, originalFunding);
  }
  for (const identity of identities) {
    assert.equal(JSON.stringify(observed).includes(identity.transactionId), false);
    assert.equal(JSON.stringify(observed).includes(identity.paymentIntentDigest), false);
  }
  // Status and identity can both match while balances predate the last debit.
  const stale = ports(r), current = stale.value.readOriginalFundingGrant;
  stale.value.readOriginalFundingGrant = query => {
    const found = current(query), { record } = found;
    return F({ ...found, record: F({ ...record,
      consumedUnits: record.consumedUnits - 1, availableUnits: record.availableUnits + 1 }) });
  };
  assert.throws(() => read(select(r.input), stale.value), { stage: 'FUNDING_LOOKUP' });
  assert.deepEqual(stale.trace, ['snapshot', 'lookup', 'close']);
  for (const [index, identity] of identities.entries()) {
    const test = ports(r);
    const exact = test.value.readOriginalFundingGrant;
    test.value.readOriginalFundingGrant = query => {
      const found = exact(query);
      if (canonicalJson(query) !== canonicalJson(identity)) return found;
      if (index === 0) return createServiceCreditOriginalFundingGrantResult(query, null);
      const first = lookup(identities[0]);
      return F({ ...first, originalFunding: query, record: F({ ...first.record, transactionId: query.transactionId }) });
    };
    const token = select(r.input);
    assert.throws(() => read(token, test.value), { stage: 'FUNDING_LOOKUP' });
    assert.deepEqual(test.trace, ['snapshot', ...Array(index + 1).fill('lookup'), 'close']);
    assert.throws(() => readPayer(token, F(() => assert.fail('unexpected payer read'))), { stage: 'PAYER_HISTORY' });
  }
  for (const field of ['ledger', 'execution']) {
    const test = ports(r), snapshot = test.value.snapshot;
    test.value.snapshot = () => {
      const result = snapshot();
      if (test.trace.length > 1) result[field] = mutated(result[field], v => { v.revision++; });
      return result;
    };
    assert.throws(() => read(select(r.input), test.value), { stage: 'FUNDING_LOOKUP_SNAPSHOT' });
    assert.deepEqual(test.trace, fullRead);
  }
});
check('throwing-read-retains-the-owner-without-close-or-a-second-attempt', async () => {
  const r = await fixture(), p = ports(r, { snapshot() { p.trace.push('throw'); throw Error('declared read refusal'); } });
  assert.throws(() => read(r.token, p.value)); assert.deepEqual(p.trace, ['throw']); assert.throws(() => read(r.token, p.value)); assert.deepEqual(p.trace, ['throw']);
});
check('opaque-read-receipts-do-not-enter-then-getters-or-force-close', async () => {
  for (const at of ['lookup', 'opaque', 'after']) {
    const data = await fixture(), test = ports(data);
    let accessed = false;
    if (at !== 'after') {
      test.value.readOriginalFundingGrant = () => {
        test.trace.push('unknown');
        if (at === 'lookup') throw Error('lost lookup');
        return F({ get originalFundingGrantVersion() { accessed = true; throw Error(); } });
      };
    } else {
      const snapshot = test.value.snapshot;
      test.value.snapshot = () => test.trace.length ? null : snapshot();
    }
    assert.throws(() => read(data.token, test.value));
    assert.throws(() => read(data.token, test.value));
    assert.equal(accessed, false);
    assert.deepEqual(test.trace, at !== 'after' ? ['snapshot', 'unknown'] : fullRead.slice(0, 4));
  }
  const r = await fixture(); let entered = 0; const opaque = { get then() { entered++; throw Error(); } };
  const p = ports(r, { snapshot() { p.trace.push('opaque'); return opaque; } }); assert.throws(() => read(r.token, p.value)); assert.equal(entered, 0); assert.deepEqual(p.trace, ['opaque']);
});
check('known-semantic-conflict-closes-once-and-withholds-observation', async () => {
  const r = await fixture(); r.execution = mutated(r.execution, v => { v.revision++; }); const p = ports(r);
  assert.throws(() => read(r.token, p.value)); assert.deepEqual(p.trace, ['snapshot', 'close']); assert.throws(() => read(r.token, p.value)); assert.equal(p.trace.length, 2);
});
check('nonvoid-or-throwing-close-never-publishes-or-retries', async () => {
  for (const throws of [false, true]) { const r = await fixture(), p = ports(r, { close() { p.trace.push('bad-close'); if (throws) throw Error(); return true; } });
    assert.throws(() => read(r.token, p.value)); assert.throws(() => read(r.token, p.value)); assert.deepEqual(p.trace, [...fullRead.slice(0, -1), 'bad-close']); }
});
check('copied-tokens-and-proxy-callbacks-cannot-acquire-a-store-read', async () => {
  const r = await fixture(), p = ports(r); assert.throws(() => options({ ...r.token })); assert.throws(() => read(F({ ...r.token }), p.value));
  let entered = 0; assert.throws(() => read(r.token, new Proxy({}, { ownKeys() { entered++; return []; } }))); assert.equal(entered, 0); assert.deepEqual(p.trace, []);
});
check('successful-history-retains-none-authority-and-open-native-gates', async () => {
  const r = await fixture(), observed = verify(r.token, r.before, r.execution, r.after, r.expectedExecution);
  assert.equal(observed.authority, 'NONE'); assert.equal(observed.mayDispatchService, false); assert.equal(observed.serviceDelivery, 'NOT_ESTABLISHED');
  assert.equal(observed.G1Acceptance, 'NOT_ESTABLISHED'); assert.equal(observed.G2Acceptance, 'NOT_ESTABLISHED');
});

export const createApiCreditLinuxLedgerDataFixture = fixture;
export const apiCreditLinuxLedgerDataCases = F(checks);
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cases = [];
  let ledgerWriteSamples;
  for (const c of checks) {
    try {
      const result = await c.run();
      if (c.run === checkReceiptHistory) ledgerWriteSamples = result;
      cases.push({ id: c.id, status: 'PASS' });
    } catch (error) {
      const stage = typeof error?.stage === 'string' ? ':' + error.stage : '';
      cases.push({ id: c.id, status: 'FAIL', message: String(error?.message ?? error) + stage });
      break;
    }
  }
  const failed = cases.filter(c => c.status !== 'PASS').length;
  process.stdout.write(JSON.stringify({ qualification: 'G1_LINUX_LEDGER_ACCEPTANCE_DATA', passed: cases.length - failed, failed, cases,
    nativeExecutions: 0, SDK: 0, SQLite: 0, keys: 0, signatures: 0, sockets: 0, nonceSearches: 0, nodeChildren: 0, actualPrepare: 0,
    ...(failed ? {} : { ledgerWriteSamples }),
    fixtureProvenance: 'DECLARED_MEMORY_MODEL_AND_EXECUTION_CONTRACT', LinuxAcceptance: 'NOT_ESTABLISHED', G1: 'OPEN', G2: 'OPEN' }) + '\n');
  if (failed) process.exitCode = 1;
}
