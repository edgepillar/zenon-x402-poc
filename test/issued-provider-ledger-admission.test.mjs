// Exercise real admission, execution and close logic with declared memory ports.
// No provider listener, SQL connection, signed authority or live grant.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { canonicalJson } from '../src/canonical.js';
import { InMemoryServiceCreditModel, SERVICE_CREDIT_MODEL_VERSION } from '../src/service-credit-model.js';
import { createIssuedProviderExecutionSetupOwner } from '../src/issued-provider-execution-setup.js';
import { createServiceCreditRecordedHttpSessionCore } from '../src/service-credit-recorded-http-session-core.js';
import { Store, configuration, storedEnvelope, useDatabase } from '../qualification/service-credit-ledger-memory.fixture.mjs';

const { createDurableServiceCreditExecutionOwner: createOwner } =
  await import('../src/service-credit-durable-execution-owner.js');
const quarantined = { code: 'SERVICE_CREDIT_STORE_QUARANTINED' };

function issuedStoreInputs(inode, { issued, issuedActivation: activation }) {
  const start = 2_000_000_000_000;
  const { offer, serviceStore } = issued;
  const price = serviceStore.deriveCost;
  const model = new InMemoryServiceCreditModel({ deriveCost: price, now: () => start });
  model.registerOffer(offer);
  const expectedGrant = model.activateGrantFromTrustedRecord(activation);
  const { grantId } = expectedGrant;
  const calls = { now: 0, price: 0 };
  const config = {
    ...serviceStore,
    ...configuration(`durable-${inode}`, inode),
    now() { calls.now++; return start; },
    deriveCost(context) { calls.price++; return price(context); },
  };
  function runInput(id) {
    const request = {
      modelVersion: SERVICE_CREDIT_MODEL_VERSION, grantId, requestId: `request.${id}`,
      method: 'POST', routeId: 'service-credit.execute.v1',
      canonicalBodyDigest: 'sha256:' + createHash('sha256').update('').digest('hex'),
      selectedContentType: 'application/json', maxCostUnits: 1,
    };
    return { request, selectedDurationMs: issued.service.selectedDurationMs };
  }
  return { config, calls, runInput, expectedGrant, model };
}

function durableStore(t, inode, fixture) {
  const { issued, issuedActivation: activation } = fixture;
  const { offer } = issued;
  const { config, calls, runInput, expectedGrant, model } = issuedStoreInputs(inode, fixture);
  const trace = useDatabase({ readOnly: false, compoundWrites: true });
  const store = Store.openExisting(config);
  t.after(() => store.close());
  // Start at an empty memory row. Register the offer and initialize the
  // execution policy before accepting the declared activation record.
  assert.deepEqual(store.registerOffer(offer), offer);
  const setup = createIssuedProviderExecutionSetupOwner(issued.executionSetup, 'CREATE_NEW', Object.freeze({
    read: Object.freeze(() => store.getDurableExecutionSnapshot()),
    initialize: Object.freeze(input => store.initializeDurableExecution(input)),
  }), Object.freeze({ costPolicyId: offer.costPolicyId, selectedDurationMs: issued.service.selectedDurationMs }));
  assert.deepEqual(setup.run(), { status: 'INITIALIZED', revision: 2, generationState: 'OPEN', authority: 'NONE' });
  assert.deepEqual(store.activateGrantFromTrustedRecord(activation), expectedGrant);
  const initial = store.load();
  assert.equal(initial.revision, 3);
  assert.deepEqual(initial.state, model.exportState());
  return { store, trace, calls, runInput, config, activation };
}

async function issuedLedgerFixture(inode) {
  const { createApiCreditLinuxProviderProfile } = await import('../qualification/api-credit-linux-provider.fixture.mjs');
  const { purchaseExpectationFixture, settlementFixture } = await import('../qualification/api-credit-purchase-expectation.fixture.mjs');
  const { decodeIssuedProviderOperatorBootstrap, bindIssuedProviderOperatorBootstrap } =
    await import('../src/issued-provider-operator-bootstrap.js');
  const { captureZenonFundingResourceConfiguration, deriveZenonFundingObserverTarget } =
    await import('../src/service-credit-zenon-funding-evidence.js');
  const { issuedFundingGrantBoundRowDigest } = await import('../src/x402-issued-funding-grant-recovery.js');
  const { admitRetainedIssuedProviderFundingResource } = await import('../src/issued-provider-funding-resource-admission.js');
  const { encodeB64Json } = await import('../src/x402-wire.js');
  const { provider, expectation, url } = createApiCreditLinuxProviderProfile(purchaseExpectationFixture().purchaseExpectationJson, {
    allowedRoot: '/declared', databasePath: `/declared/durable-${inode}.sqlite`,
    busyTimeoutMs: 5000, maxStateBytes: 1048576, maxOffers: 1, maxGrants: 1, maxRequests: 100,
  });
  const issued = bindIssuedProviderOperatorBootstrap(decodeIssuedProviderOperatorBootstrap(canonicalJson(provider)),
    null, null, Object.freeze(() => 0), null);
  // Use the public purchase terms and the provider's fixed policy. The
  // transaction, inclusion digest and authority are unauthenticated DATA.
  const { authorityProfile, offer, selection } = expectation;
  const resource = {
    offer, selection, resourceUrl: url, deriveFundingTerms: issued.funding.intake.deriveFundingTerms, authorityProfile,
  };
  const { challenge } = captureZenonFundingResourceConfiguration(resource);
  const paymentHash = '1'.repeat(64);
  const { settlement, ...target } = deriveZenonFundingObserverTarget({
    offer, challenge, authorityProfile, resourceUrl: url, transactionHash: paymentHash, payer: selection.holderId,
  });
  assert.equal(settlement, 'account-block');
  const issuedActivation = {
    ...target, activationVersion: 2, evidenceVersion: 1, inclusionAuthorizationDigest: 'sha256:' + 'e'.repeat(64),
    authorityProfileId: authorityProfile.profileId, authorityProfileVersion: authorityProfile.profileVersion,
    verifierVersion: authorityProfile.verifierVersion, authorityRecordDigest: authorityProfile.recordDigest,
    confirmationPolicy: authorityProfile.confirmationPolicy, chainProfile: authorityProfile.chainProfile,
    sourceSettlementId: settlementFixture(authorityProfile, target.transactionId),
    holderId: selection.holderId, evidenceState: 'MOMENTUM_INCLUDED',
  };
  const admission = Object.freeze({
    offer: issued.offer, serviceSelection: issued.funding.intake.selection,
    executionSetup: issued.executionSetup, selectedDurationMs: issued.service.selectedDurationMs,
  });
  const { authorityRecord } = issued.funding.intake;
  const row = {
    status: 'BOUND', binding: { transactionHash: paymentHash },
    issue: {
      authorityRecord, authorityRecordDigest: authorityProfile.recordDigest, selection, resourceUrl: url,
      challenge, frame: { paymentRequiredHeader: encodeB64Json(challenge.paymentRequired) },
    },
  };
  const pins = { boundRowDigest: issuedFundingGrantBoundRowDigest(row), outcomeRecordDigest: 'sha256:' + 'b'.repeat(64) };
  function match(grant, applicationMode = 'RECORDED') {
    let reads = 0;
    const result = admitRetainedIssuedProviderFundingResource({ applicationMode, ...resource }, pins, authorityRecord,
      Object.freeze(() => { reads++; return [row]; }), grant);
    assert.equal(reads, 2);
    assert.equal(result.authority, 'NONE');
    assert.equal(result.clockEligibilityChecked, false);
    assert.equal(result.outcomeRecordChecked, false);
    assert.equal(result.mayDispatchService, false);
  }
  return { provider, issued, issuedActivation, admission, match, authorityProfile };
}

// Build an independent reference with the real execution owner. Reopen
// the penultimate snapshot at the measured limit and one byte below it.
async function receiptBoundary(t, inode, count, supplied) {
  const fixture = supplied ?? await issuedLedgerFixture(inode);
  const { store, config, runInput } = durableStore(t, inode, fixture);
  const started = [];
  function ownerFor(writer) {
    return createOwner({
      store: writer, deadlineRuntime: { monotonicNowNs: () => 0n, schedule: wake => wake, cancel() {} },
      execute(identity) { started.push(identity.executionId); return fixture.issued.service.execute(identity); },
    });
  }
  const owner = ownerFor(store);
  let before, after, revoked;
  try {
    for (let id = 1; id <= count; id++) {
      if (id === count) before = store.getDurableLedgerSnapshot();
      assert.equal((await owner.run(runInput(id))).status, 'SUCCEEDED');
    }
    after = store.getDurableLedgerSnapshot();
    store.revokeGrant({ grantId: runInput(count).request.grantId });
    revoked = store.getDurableLedgerSnapshot();
  } finally { await owner.close(); store.close(); }
  started.length = 0;
  // Measure an actual terminal grant, independently of the store's estimate.
  const ledger = Buffer.byteLength(canonicalJson(revoked.ledger.state));
  const envelope = Buffer.byteLength(storedEnvelope(revoked.ledger.state, revoked.execution.executionState, revoked.ledger.revision));
  const limit = Math.max(ledger, envelope - 4096);
  function reopen(maxStateBytes, snapshot = before, revision = snapshot.ledger.revision) {
    const row = {};
    const trace = useDatabase({ readOnly: false, compoundWrites: true, row,
      state: snapshot.ledger.state, executionState: snapshot.execution.executionState, revision });
    let clock;
    const writer = Store.openExisting({ ...config, maxStateBytes, now: () => clock ?? config.now() });
    t.after(() => writer.close());
    return { writer, trace, row, setTime(ms) { clock = ms; } };
  }
  return { provider: fixture.provider, activation: fixture.issuedActivation,
    before, after, revoked, ledger, limit, reopen, ownerFor, started, runInput };
}

function shortestId(index) {
  const chars = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  return index < chars.length ? chars[index] : 'a' + chars[index - chars.length];
}

test('fresh funding admission reserves the terminal grant with 100 distinct receipts', async t => {
  const { decodeIssuedProviderOperatorBootstrap: decode, requireIssuedProviderOperatorFunding: requireFunding } =
    await import('../src/issued-provider-operator-bootstrap.js');
  const fixture = await issuedLedgerFixture(285n);
  const { provider, authorityProfile } = fixture;
  const { revoked } = await receiptBoundary(t, 285n, 100, fixture);
  const { state } = structuredClone(revoked.ledger);
  const { executionState } = structuredClone(revoked.execution);
  assert.equal(state.grants[0].lifecycle, 'REVOKED');
  assert.equal(state.grants[0].consumedUnits, 100);
  // Measure the actual closed row with the shortest unique IDs and the
  // same full-width clocks and revision as the Linux request planner.
  for (const [index, execution] of executionState.executions.entries()) {
    execution.request.requestId = state.requests[index].requestId = shortestId(index);
    execution.wallClockDeadlineMs = Number.MAX_SAFE_INTEGER;
    execution.wallClockStartMs = Number.MAX_SAFE_INTEGER - execution.selectedDurationMs;
  }
  const minimum = Buffer.byteLength(storedEnvelope(state, executionState, Number.MAX_SAFE_INTEGER)) - 4096;
  const withoutGrant = { ...state, grants: [] };
  const receiptsOnly = Buffer.byteLength(storedEnvelope(withoutGrant, executionState, Number.MAX_SAFE_INTEGER)) - 4096;
  assert.equal(minimum - receiptsOnly, Buffer.byteLength(canonicalJson(state.grants[0])));
  t.diagnostic(`Full-width receipt limit without the grant: ${receiptsOnly}, with the closed grant: ${minimum}`);
  const admit = (bytes, authority = authorityProfile) => {
    provider.serviceStore.maxStateBytes = bytes;
    const prepared = decode(canonicalJson(provider));
    return requireFunding(prepared, authority, () => 0);
  };
  const refusal = { code: 'ISSUED_PROVIDER_STATE_CAPACITY' };
  assert.throws(() => admit(receiptsOnly), refusal);
  assert.throws(() => admit(minimum - 1), refusal);
  assert.equal(admit(minimum), undefined);
  const wider = { ...authorityProfile, profileId: authorityProfile.profileId + 'x', profileVersion: 10 };
  assert.throws(() => admit(minimum + 1, wider), refusal);
  assert.equal(admit(minimum + 2, wider), undefined);
  // Increasing the offer alone cannot create more durable slots.
  provider.funding.terms.totalUnits = 1100;
  assert.throws(() => admit(16777216), refusal);
  provider.executionSetup.capacity = provider.serviceStore.maxRequests = 1100;
  // Every additional ID still fits in two bytes. Count a comma in each
  // array and wider capacity, activation total, grant total and debit count.
  const pairBytes = Buffer.byteLength(canonicalJson(state.requests.at(-1)))
    + Buffer.byteLength(canonicalJson(executionState.executions.at(-1))) + 2;
  const expanded = minimum + 1000 * pairBytes + 4;
  assert.throws(() => admit(expanded - 1), refusal);
  assert.equal(admit(expanded), undefined);
});

test('funding admission keeps the fresh expiry check and restores smaller histories without a clock', async () => {
  const { decodeIssuedProviderOperatorBootstrap: decode, requireIssuedProviderOperatorFunding: requireFunding,
    bindIssuedProviderOperatorBootstrap: bind } = await import('../src/issued-provider-operator-bootstrap.js');
  const { provider, authorityProfile } = await issuedLedgerFixture(286n);
  const expired = Object.freeze(() => provider.funding.terms.expiresAt);
  const fresh = decode(canonicalJson(provider));
  assert.throws(() => requireFunding(fresh, authorityProfile, expired),
    { code: 'SERVICE_CREDIT_ZENON_FUNDING_EVIDENCE_REJECTED' });
  const now = Object.freeze(() => 0);
  assert.equal(requireFunding(fresh, authorityProfile, now), undefined);
  bind(fresh, null, null, now, null);
  assert.throws(() => requireFunding(fresh, authorityProfile, now), /ISSUED_PROVIDER_OPERATOR_BOOTSTRAP/);
  provider.funding.terms.totalUnits = 101;
  provider.serviceStore.maxStateBytes = 65536;
  provider.recovery = { boundRowDigest: 'sha256:' + 'b'.repeat(64), outcomeRecordDigest: 'sha256:' + 'c'.repeat(64) };
  for (const mode of ['RECORDED', 'JOURNAL', 'WITNESSED']) {
    provider.applicationMode = mode;
    if (mode === 'WITNESSED') provider.witness = { directory: '/declared/witness',
      expectedDevice: '1', mode: 'READ_EXISTING' };
    const prepared = decode(canonicalJson(provider));
    assert.equal(requireFunding(prepared, authorityProfile, () => assert.fail('unexpected clock read')), undefined);
    assert.throws(() => requireFunding(prepared, { ...authorityProfile, profileId: '' }, now),
      { code: 'SERVICE_CREDIT_ZENON_FUNDING_EVIDENCE_INVALID_CONFIGURATION' });
  }
});

// The HTTP proof decision and writer are declared ports. Supply the actual
// compound snapshot from the memory-backed store to the result-only session.
function recordedSession(grantId, read) {
  const frames = [];
  const session = createServiceCreditRecordedHttpSessionCore(Object.freeze({
    admittedGrantId: grantId,
    readOriginal: Object.freeze(request => {
      const row = read(request);
      return Object.freeze({ status: 'CACHED_SUCCESS', revision: row.revision, originalRequest: row.request,
        execution: row.execution, cachedResult: row.request.cachedResult, executionAuthorized: false,
        paymentAuthorized: false, signingAuthorized: false, deliveryStatus: 'NOT_ESTABLISHED' });
    }),
    closeReader: Object.freeze(() => Object.freeze({ status: 'CLOSED', revision: null, originalRequest: null,
      execution: null, cachedResult: null, executionAuthorized: false, paymentAuthorized: false,
      signingAuthorized: false, deliveryStatus: 'NOT_ESTABLISHED' })),
    writeResponse: Object.freeze((_destination, frame) => { frames.push(frame); }),
  }));
  return { session, frames };
}

test('recorded HTTP refuses inconsistent completion and charge evidence before returning a cached result', async t => {
  const { runInput, reopen, revoked } = await receiptBoundary(t, 286n, 1);
  const { writer, trace } = reopen(1048576, revoked);
  const { request } = runInput(1);
  const row = writer.getOriginalRequestExecutionSnapshot(request);
  const alter = (charge, execution, reference) => ({
    ...row, request: Object.freeze({ ...row.request, ...charge }),
    execution: Object.freeze({ ...row.execution, ...execution,
      request: Object.freeze({ ...row.execution.request, ...reference }) }),
  });
  const digest = { requestDigest: 'sha256:' + '0'.repeat(64) };
  let reads = 0;
  const accessor = { ...row.request, get costUnits() { reads++; return 1; } };
  for (const inconsistent of [
    alter({}, { fencePhase: 'PREPARED' }),
    alter({}, { uncertaintyReason: 'CLOCK_FAILURE' }),
    alter({}, { terminalReason: 'NOT_INVOKED' }),
    alter({}, {}, { costUnits: 2 }),
    alter({ costUnits: 2 }, {}, { costUnits: 2 }),
    alter({ offerVersion: row.request.offerVersion + 1 }),
    alter(digest, {}, digest),
    alter({}, {}, { routeId: 'other.route' }),
    alter({ maxCostUnits: 2 }, {}, { maxCostUnits: 2 }),
    { ...row, request: Object.freeze(accessor) },
  ]) {
    const { session, frames } = recordedSession(request.grantId, () => inconsistent);
    await assert.rejects(session.handle(request, {}), /SERVICE_CREDIT_RECORDED_HTTP_SESSION/);
    assert.deepEqual(frames.map(frame => [frame.statusCode, frame.body]), [[503, '{"error":"service_unavailable"}']]);
    await assert.rejects(session.close(), /CLOSE_HELD/);
  }
  assert.equal(reads, 0);
  assert.equal(trace.includes('update'), false);
  assert.deepEqual(writer.getDurableLedgerSnapshot(), revoked);
});

test('issued ledger reserves the hundredth receipt before dispatch and still replays at capacity', async t => {
  const fixture = await issuedLedgerFixture(277n);
  const boundary = await receiptBoundary(t, 277n, 100, fixture);
  const { provider, before, after, revoked, ledger, limit, reopen, ownerFor, started, runInput } = boundary;
  assert.ok(limit > ledger);
  // Independently measure the bootstrap floor from actual completed rows,
  // removing the grant and shortening only the variable IDs and clocks.
  const { state } = structuredClone(after.ledger);
  const { executionState } = structuredClone(after.execution);
  state.grants = [];
  for (const [index, execution] of executionState.executions.entries()) {
    execution.request.requestId = state.requests[index].requestId = shortestId(index);
    execution.wallClockStartMs = 0;
    execution.wallClockDeadlineMs = execution.selectedDurationMs;
  }
  const floor = Buffer.byteLength(storedEnvelope(state, executionState, after.ledger.revision)) - 4096;
  const { decodeIssuedProviderOperatorBootstrap: decode } = await import('../src/issued-provider-operator-bootstrap.js');
  provider.serviceStore.maxStateBytes = floor;
  assert.equal(decode(canonicalJson(provider)).applicationMode, 'FRESH');
  provider.serviceStore.maxStateBytes--;
  assert.throws(() => decode(canonicalJson(provider)), { code: 'ISSUED_PROVIDER_STATE_CAPACITY' });

  // The fourth digit arrives at completion from 997, or only at grant
  // closure from 996. The reference includes the 99 to 100 debit.
  for (const [revision, bytes, fits] of [[997, limit, false], [996, limit, false], [300, limit - 1, false], [300, limit, true]]) {
    const { writer, trace, row } = reopen(bytes, before, revision);
    const original = row.envelope;
    const owner = ownerFor(writer);
    try {
      assert.equal((await owner.run(runInput(100))).status, fits ? 'SUCCEEDED' : 'RECOVERY_REQUIRED');
      assert.equal(started.length, fits ? 1 : 0);
      if (!fits) assert.equal(row.envelope, original);
      assert.equal((await owner.run(runInput(1))).status, 'CACHED_SUCCESS');
      const snapshot = writer.getDurableLedgerSnapshot();
      if (fits) assert.deepEqual(snapshot, after);
      else {
        assert.equal(snapshot.ledger.revision, revision);
        assert.deepEqual(snapshot.ledger.state, before.ledger.state);
      }
      assert.equal(trace.filter(event => event === 'update').length, fits ? 3 : 0);
    } finally { await owner.close(); writer.close(); }
  }
  const terminal = reopen(limit, after).writer;
  terminal.revokeGrant({ grantId: runInput(100).request.grantId });
  assert.deepEqual(terminal.getDurableLedgerSnapshot(), revoked);
  const replay = ownerFor(terminal);
  try {
    assert.equal((await replay.run(runInput(100))).status, 'CACHED_SUCCESS');
    assert.equal(started.length, 1);
  } finally { await replay.close(); terminal.close(); }
  await t.test('recorded HTTP replays all 100 original responses after revocation and reopen', async () => {
    const { writer, trace } = reopen(limit, revoked);
    const { session, frames } = recordedSession(runInput(1).request.grantId,
      request => writer.getOriginalRequestExecutionSnapshot(request));
    const results = new Map(revoked.ledger.state.requests.map(r => [r.requestId, r.cachedResult.resultCode]));
    try {
      for (let id = 100; id >= 1; id--) {
        const { request } = runInput(id);
        await session.handle(request, {});
        assert.equal(frames.at(-1).statusCode, 200);
        assert.equal(frames.at(-1).body, JSON.stringify({ ok: true, resultCode: results.get(request.requestId) }));
      }
      assert.equal(frames.length, 100);
      assert.deepEqual(writer.getDurableLedgerSnapshot(), revoked);
      assert.deepEqual(trace.filter(sql => sql === 'BEGIN IMMEDIATE' || sql === 'update'), []);
    } finally { await session.close(); writer.close(); }
  });
  // A claim may not spend the digit needed to persist a later expiry.
  const claimed = reopen(limit, after, 998);
  assert.throws(() => claimed.writer.claimDurableExecutionOwnership({ expectedRevision: 998 }),
    { code: 'SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED' });
  assert.equal(claimed.trace.includes('update'), false);
  assert.equal(claimed.writer.revokeGrant({ grantId: runInput(100).request.grantId }).lifecycle, 'REVOKED');
  claimed.writer.close();

  // Reuse the 99-receipt prefix, but keep the actual committed bytes of
  // each interrupted attempt across both subsequent opens.
  const missing = { revision: 300, status: 'MISSING', balance: [1, 0, 99] };
  const prepared = { revision: 301, status: 'NOT_INVOKED', balance: [1, 0, 99] };
  const fenced = { revision: 302, status: 'OUTCOME_UNKNOWN', balance: [0, 1, 99] };
  const completed = { revision: 303, status: 'CACHED_SUCCESS', balance: [0, 0, 100] };
  for (const [operation, rolledBack, committed] of [
    ['prepareDurableExecution', missing, prepared],
    ['persistDurableExecutionFence', prepared, fenced],
    ['completeDurableExecution', fenced, completed],
  ]) {
    await t.test(operation + '-beforeCommit', () => lastUnitLoss(fixture, boundary, operation, 'beforeCommit', rolledBack));
    await t.test(operation + '-afterCommit', () => lastUnitLoss(fixture, boundary, operation, 'afterCommit', committed));
  }
});

async function lastUnitLoss(fixture, boundary, operation, hook, expected) {
  const { admitRecordedIssuedProviderStore } = await import('../src/issued-provider-store-owner.js');
  const { before, after, limit, ownerFor, started, runInput } = boundary;
  const { config, calls } = issuedStoreInputs(277n, fixture);
  const options = { ...config, maxStateBytes: limit };
  const events = useDatabase({ readOnly: false, compoundWrites: true, state: before.ledger.state, ...before.execution });
  const original = runInput(100);
  const invocationStart = started.length;
  let losses = 0;
  const store = Store.openExisting({ ...options, testHooks: {
    [hook](event) {
      if (event.operation === operation && event.changed) {
        losses++;
        throw new Error('interrupted final request');
      }
    },
  } });
  const owner = ownerFor(store);
  const stopped = { code: 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED' };
  try {
    await assert.rejects(owner.run(original), stopped);
    await assert.rejects(owner.run(original), stopped);
    assert.equal(losses, 1);
  } finally { await owner.close(); store.close(); }

  const { status, revision, balance } = expected;
  const missing = status === 'MISSING', success = status === 'CACHED_SUCCESS';
  const execution = after.execution.executionState.executions.find(e => e.request.requestId === original.request.requestId);
  assert.deepEqual(started.slice(invocationStart), operation === 'completeDurableExecution' ? [execution.executionId] : []);
  const count = started.length;
  const reopened = Store.openExisting(options);
  let settled;
  try {
    assert.equal(admitRecordedIssuedProviderStore(reopened, fixture.admission, readCompound), reopened);
    const cut = reopened.getOriginalRequestExecutionSnapshot(original.request);
    assert.equal(cut.revision, revision);
    if (missing) {
      assert.equal(cut.request, null);
      assert.equal(cut.execution, null);
    } else {
      assert.equal(cut.execution.executionId, execution.executionId);
      assert.equal(cut.execution.fencePhase, status === 'NOT_INVOKED' ? 'PREPARED' : 'MAY_HAVE_STARTED');
      assert.equal(cut.execution.terminalClassification, success ? 'SUCCEEDED' : 'NONE');
    }
    const recovery = reopened.recoverDurableExecutionsAfterRestart({ expectedRevision: cut.revision });
    assert.equal(recovery.disposition, missing || success ? 'UNCHANGED' : 'APPLIED');
    assert.equal(recovery.noInvocationCount, status === 'NOT_INVOKED' ? 1 : 0);
    assert.equal(recovery.outcomeUnknownCount, status === 'OUTCOME_UNKNOWN' ? 1 : 0);
    settled = reopened.getDurableLedgerSnapshot();
    const [grant] = settled.ledger.state.grants;
    assert.deepEqual([grant.availableUnits, grant.heldUnits, grant.consumedUnits], balance);
    if (success) assert.deepEqual(settled, after);
    if (missing) assert.deepEqual(settled, before);
  } finally { reopened.close(); }

  const effects = { ...calls }, offset = events.length;
  const reader = Store.openExisting(options);
  const replay = ownerFor(reader);
  try {
    assert.equal(admitRecordedIssuedProviderStore(reader, fixture.admission, readCompound), reader);
    const receipt = request => after.ledger.state.requests.find(r => r.requestId === request.requestId).cachedResult;
    // A missing original is an inspection only. Calling run on a miss
    // would be a fresh submission, outside this recovery contract.
    if (missing) assert.equal(reader.getOriginalRequestExecutionSnapshot(original.request).request, null);
    else assert.deepEqual(await replay.run(original), {
      status, cachedResult: success ? receipt(original.request) : null,
    });
    const first = runInput(1);
    assert.deepEqual(await replay.run(first), { status: 'CACHED_SUCCESS', cachedResult: receipt(first.request) });
    assert.deepEqual(reader.getDurableLedgerSnapshot(), settled);
  } finally { await replay.close(); reader.close(); }
  assert.deepEqual(calls, effects);
  assert.equal(calls.price, 1);
  assert.equal(started.length, count);
  assert.deepEqual(events.slice(offset).filter(e => e === 'BEGIN IMMEDIATE' || e === 'update'), []);
}

test('an issued activation leaves room for expiry even before the first request', async t => {
  const { before, activation, reopen } = await receiptBoundary(t, 283n, 1);
  const initial = structuredClone(before);
  const [{ grantId, expiresAt }] = initial.ledger.state.grants.splice(0);
  const bytes = Buffer.byteLength(canonicalJson(before.ledger.state));
  const short = reopen(bytes, initial, 2);
  assert.throws(() => short.writer.activateGrantFromTrustedRecord(activation),
    { code: 'SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED' });
  assert.equal(short.writer.getGrant(grantId), null);
  assert.equal(short.trace.includes('update'), false);
  short.writer.close();
  const exact = reopen(bytes + 1, initial, 2);
  assert.equal(exact.writer.activateGrantFromTrustedRecord(activation).grantId, grantId);
  assert.deepEqual(exact.writer.getDurableLedgerSnapshot(), before);
  exact.setTime(expiresAt);
  assert.equal(exact.writer.getGrant(grantId).lifecycle, 'EXPIRED');
  assert.equal(exact.trace.filter(event => event === 'update').length, 2);
});

test('the ledger limit alone can refuse a first receipt without committing a hold', async t => {
  const { ledger, limit, reopen, runInput, before } = await receiptBoundary(t, 278n, 1);
  assert.equal(limit, ledger);
  const { writer, trace } = reopen(limit - 1);
  const input = { expectedRevision: before.ledger.revision, ...runInput(1) };
  assert.throws(() => writer.prepareDurableExecution(input), { code: 'SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED' });
  assert.deepEqual(writer.getDurableLedgerSnapshot(), before);
  assert.equal(trace.includes('update'), false);
  writer.close();
  const exact = reopen(limit).writer;
  assert.equal(exact.prepareDurableExecution(input).disposition, 'APPLIED');
  const prepared = exact.getDurableLedgerSnapshot();
  exact.close();
  const smaller = reopen(limit - 1, prepared);
  const { executionId } = prepared.execution.executionState.executions[0];
  assert.throws(() => smaller.writer.persistDurableExecutionFence({ executionId, expectedRevision: prepared.ledger.revision }),
    { code: 'SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED' });
  assert.deepEqual(smaller.writer.getDurableLedgerSnapshot(), prepared);
  assert.equal(smaller.trace.includes('update'), false);
  assert.equal(smaller.writer.recoverDurableExecutionsAfterRestart({
    expectedRevision: prepared.ledger.revision,
  }).noInvocationCount, 1);
  assert.equal(smaller.writer.getDurableLedgerSnapshot().ledger.state.grants[0].heldUnits, 0);
});

test('issued preparation keeps a revision for grant closure after hold, fence and completion', async t => {
  const { reopen, before, runInput } = await receiptBoundary(t, 279n, 1);
  for (const left of [1, 2, 3, 4]) {
    const expectedRevision = Number.MAX_SAFE_INTEGER - left;
    const { writer, trace } = reopen(1048576, before, expectedRevision);
    const prepare = () => writer.prepareDurableExecution({ expectedRevision, ...runInput(1) });
    if (left === 4) assert.equal(prepare().disposition, 'APPLIED');
    else assert.throws(prepare, { code: 'SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED' });
    assert.equal(trace.includes('update'), left === 4);
    writer.close();
  }
});

test('expiry at the issued ledger limit survives clock rollback and leaves the original replayable', async t => {
  const { after, limit, reopen, ownerFor, runInput, started } = await receiptBoundary(t, 280n, 1);
  const { grantId, expiresAt } = after.ledger.state.grants[0];
  const { writer, setTime } = reopen(limit, after);
  setTime(expiresAt);
  const next = expectedRevision => ({ expectedRevision, ...runInput(2) });
  const inactive = { code: 'GRANT_NOT_ACTIVE' };
  assert.throws(() => writer.prepareDurableExecution(next(after.ledger.revision)), inactive);
  const expired = writer.getDurableLedgerSnapshot();
  assert.equal(expired.ledger.revision, after.ledger.revision + 1);
  assert.equal(expired.ledger.state.grants[0].lifecycle, 'EXPIRED');
  writer.close();
  const restored = reopen(limit, expired);
  assert.equal(restored.writer.getGrant(grantId).lifecycle, 'EXPIRED');
  assert.throws(() => restored.writer.prepareDurableExecution(next(expired.ledger.revision)), inactive);
  const owner = ownerFor(restored.writer);
  try {
    assert.equal((await owner.run(runInput(1))).status, 'CACHED_SUCCESS');
    assert.equal(started.length, 0);
    assert.equal(restored.trace.includes('update'), false);
    assert.deepEqual(restored.writer.getDurableLedgerSnapshot(), expired);
  } finally { await owner.close(); }
});

test('grant closure during an issued execution preserves room for its receipt', async t => {
  const { before, after, revoked, limit, reopen, runInput } = await receiptBoundary(t, 281n, 1);
  const { grantId } = runInput(1).request;
  for (const phase of ['PREPARED', 'MAY_HAVE_STARTED']) {
    const { writer } = reopen(limit);
    const prepared = writer.prepareDurableExecution({ expectedRevision: before.ledger.revision, ...runInput(1) });
    const { executionId } = prepared.execution;
    if (phase === 'PREPARED') writer.revokeGrant({ grantId });
    const fenced = writer.persistDurableExecutionFence({ executionId, expectedRevision: writer.load().revision });
    assert.equal(fenced.disposition, 'APPLIED');
    if (phase === 'MAY_HAVE_STARTED') writer.revokeGrant({ grantId });
    const result = writer.completeDurableExecution({
      executionId, expectedRevision: writer.load().revision,
      cachedResult: after.ledger.state.requests[0].cachedResult,
    });
    assert.equal(result.winner, 'SUCCEEDED');
    assert.deepEqual(writer.getDurableLedgerSnapshot(), revoked);
    writer.close();
  }
});

test('an already fenced original can still settle at the old limit after reopen', async t => {
  const { before, after, limit, reopen, runInput } = await receiptBoundary(t, 282n, 1);
  const { writer } = reopen(limit);
  const prepared = writer.prepareDurableExecution({ expectedRevision: before.ledger.revision, ...runInput(1) });
  const { executionId } = prepared.execution;
  writer.persistDurableExecutionFence({ executionId, expectedRevision: prepared.revision });
  const fenced = writer.getDurableLedgerSnapshot();
  writer.close();
  const older = reopen(limit - 1, fenced);
  assert.equal(older.writer.completeDurableExecution({
    executionId, expectedRevision: fenced.ledger.revision, cachedResult: after.ledger.state.requests[0].cachedResult,
  }).winner, 'SUCCEEDED');
  assert.deepEqual(older.writer.getDurableLedgerSnapshot(), after);
  assert.equal(older.trace.filter(event => event === 'update').length, 1);
});

test('issued provider refuses a different holder or capability before reopening intake', async t => {
  const fixture = await issuedLedgerFixture(275n);
  const { config, store, calls } = durableStore(t, 275n, fixture);
  const { ledger, execution } = store.getDurableLedgerSnapshot();
  store.close();
  const effects = { ...calls };
  const { admission } = fixture;
  for (const changed of [{ holderId: 'another.holder' }, { capabilityCommitment: 'sha256:' + 'f'.repeat(64) }]) {
    const serviceSelection = Object.freeze({ ...admission.serviceSelection, ...changed });
    assert.notDeepEqual(serviceSelection, admission.serviceSelection);
    const reads = useDatabase({ readOnly: false, state: ledger.state, ...execution });
    await checkReceiptRefusal(config, Object.freeze({ ...admission, serviceSelection }),
      Object.freeze(reader => reader.getDurableLedgerSnapshot()), reads, true);
    assert.deepEqual(calls, effects);
  }
});

test('recorded funding must match the grant even when its own ledger is internally consistent', async () => {
  const { issued, issuedActivation, match } = await issuedLedgerFixture(276n);
  function grantWith(change) {
    const model = new InMemoryServiceCreditModel({ now: () => 2_000_000_000_000, deriveCost: () => 1 });
    model.registerOffer(issued.offer);
    return model.activateGrantFromTrustedRecord({ ...issuedActivation, ...change });
  }
  for (const mode of ['RECORDED', 'JOURNAL', 'WITNESSED']) {
    match(null, mode);
    match(grantWith({}), mode);
  }
  const refusal = { name: 'TypeError', message: 'ISSUED_PROVIDER_FUNDING_RESOURCE_ADMISSION' };
  for (const change of [
    { transactionId: 'zenontx:' + '2'.repeat(64) }, { totalUnits: 101 }, { expiresAt: issuedActivation.expiresAt + 1 },
    { authorityProfileVersion: 2 }, { chainProfile: { ...issuedActivation.chainProfile, chainIdentifier: '12345' } },
    { authorityRecordDigest: 'sha256:' + '9'.repeat(64) }, { amount: '31' }, { payee: 'another.payee' },
    { paymentIntentDigest: 'sha256:' + '8'.repeat(64) }, { grantFundingCommitment: 'sha256:' + '7'.repeat(64) },
  ]) {
    const other = grantWith(change);
    for (const mode of ['RECORDED', 'JOURNAL', 'WITNESSED']) {
      assert.throws(() => match(other, mode), refusal, mode + ' ' + Object.keys(change)[0]);
    }
  }
  assert.throws(() => match(undefined), refusal);
});

test('restoration binds both settlement references to the original transaction and authority', async () => {
  const { settlementFixture } = await import('../qualification/api-credit-purchase-expectation.fixture.mjs');
  const { issued, issuedActivation, match, authorityProfile } = await issuedLedgerFixture(286n);
  const { transactionId } = issuedActivation;
  const refusal = { message: 'ISSUED_PROVIDER_FUNDING_RESOURCE_ADMISSION' };
  for (const sourceSettlementId of [
    settlementFixture(authorityProfile, 'zenontx:' + '2'.repeat(64)),
    settlementFixture({ ...authorityProfile, recordDigest: 'sha256:' + '9'.repeat(64) }, transactionId),
  ]) {
    assert.notEqual(sourceSettlementId, issuedActivation.sourceSettlementId);
    // Let the model compute valid activation and grant IDs for the wrong reference.
    const model = new InMemoryServiceCreditModel({ now: () => 2_000_000_000_000, deriveCost: () => 1 });
    model.registerOffer(issued.offer);
    model.activateGrantFromTrustedRecord({ ...issuedActivation, sourceSettlementId });
    const [grant] = model.exportState().grants;
    assert.equal(grant.sourceSettlementId, grant.activation.sourceSettlementId);
    const corrected = { sourceSettlementId: issuedActivation.sourceSettlementId };
    for (const mode of ['RECORDED', 'JOURNAL', 'WITNESSED']) {
      assert.throws(() => match(grant, mode), refusal);
      assert.throws(() => match(Object.freeze({ ...grant, ...corrected }), mode), refusal);
      const activation = Object.freeze({ ...grant.activation, ...corrected });
      assert.throws(() => match(Object.freeze({ ...grant, activation }), mode), refusal);
    }
  }
});

const readCompound = Object.freeze(reader => reader.getDurableLedgerSnapshot());

// Use the generic store's supported transition from settled legacy work.
function initializeAfterLegacyWork({ issued, issuedActivation }, { config, runInput }, history) {
  const row = {};
  useDatabase({ readOnly: false, row, compoundWrites: true });
  const store = Store.openExisting(config);
  try {
    store.registerOffer(issued.offer);
    if (history !== 'EMPTY') {
      store.activateGrantFromTrustedRecord(issuedActivation);
      const { request } = runInput(1);
      const key = { grantId: request.grantId, requestId: request.requestId };
      store.reserveRequest(request);
      if (history === 'RELEASED') store.releaseBeforeExecution(key);
      else {
        assert.equal(history, 'CHARGED');
        store.beginExecution(key);
        store.completeExecution({ ...key, cachedResult: {
          statusCode: 200, contentType: 'application/json', resultCode: 'sha256:' + 'a'.repeat(64),
        } });
      }
    }
    const initialized = store.initializeDurableExecution({
      expectedRevision: store.load().revision, ...issued.executionSetup,
    });
    assert.equal(initialized.disposition, 'APPLIED');
    assert.equal(initialized.executionState.executions.length, 0);
    if (history === 'CHARGED') assert.equal(store.load().state.grants[0].consumedUnits, 1);
    return row;
  } finally { store.close(); }
}

test('recorded admission permits an empty history before activation or after a legacy release', async () => {
  const { admitRecordedIssuedProviderStore } = await import('../src/issued-provider-store-owner.js');
  const fixture = await issuedLedgerFixture(289n);
  const inputs = issuedStoreInputs(289n, fixture);
  const { config } = inputs, { admission } = fixture;
  for (const history of ['EMPTY', 'RELEASED']) {
    const row = initializeAfterLegacyWork(fixture, inputs, history);
    const prior = row.envelope;
    const reads = useDatabase({ readOnly: false, row, reuse: true });
    const reader = Store.openExisting(config);
    try {
      assert.equal(admitRecordedIssuedProviderStore(reader, admission, readCompound), reader);
      assert.equal(row.envelope, prior);
      assert.equal(reads.includes('update'), false);
    } finally { reader.close(); }
  }
});

test('a charge from before execution initialization cannot count as an issued receipt', async () => {
  const fixture = await issuedLedgerFixture(287n);
  const { issued, admission } = fixture;
  const inputs = issuedStoreInputs(287n, fixture);
  const { config, calls, runInput } = inputs;
  const row = initializeAfterLegacyWork(fixture, inputs, 'CHARGED');
  async function refuse() {
    const prior = row.envelope, effects = { ...calls };
    const reads = useDatabase({ readOnly: false, row, reuse: true });
    await checkReceiptRefusal(config, admission, readCompound, reads, true);
    assert.equal(row.envelope, prior);
    assert.deepEqual(calls, effects);
  }
  await refuse();

  // Fill the remaining balance through the generic execution owner. All
  // 99 receipts match their executions, but the grant has 100 charges.
  useDatabase({ readOnly: false, row, reuse: true, compoundWrites: true });
  const writer = Store.openExisting(config);
  const owner = createOwner({
    store: writer, deadlineRuntime: { monotonicNowNs: () => 0n, schedule: wake => wake, cancel() {} },
    execute: issued.service.execute,
  });
  try {
    for (let id = 2; id <= 100; id++) assert.equal((await owner.run(runInput(id))).status, 'SUCCEEDED');
    const { ledger, execution } = writer.getDurableLedgerSnapshot();
    assert.equal(ledger.state.grants[0].consumedUnits, 100);
    assert.equal(execution.executionState.executions.length, 99);
  } finally { await owner.close(); writer.close(); }
  await refuse();
});

test('recorded admission preserves held and released work alongside an issued success', async t => {
  const { admitRecordedIssuedProviderStore } = await import('../src/issued-provider-store-owner.js');
  const fixture = await issuedLedgerFixture(288n);
  const { before, reopen, runInput } = await receiptBoundary(t, 288n, 2, fixture);
  for (const stage of ['PREPARED', 'MAY_HAVE_STARTED', 'NOT_INVOKED', 'OUTCOME_UNKNOWN']) {
    const { writer } = reopen(1048576);
    const prepared = writer.prepareDurableExecution({ expectedRevision: before.ledger.revision, ...runInput(2) });
    if (stage === 'MAY_HAVE_STARTED' || stage === 'OUTCOME_UNKNOWN') {
      writer.persistDurableExecutionFence({ executionId: prepared.execution.executionId, expectedRevision: prepared.revision });
    }
    if (stage === 'NOT_INVOKED' || stage === 'OUTCOME_UNKNOWN') {
      writer.recoverDurableExecutionsAfterRestart({ expectedRevision: writer.load().revision });
    }
    const snapshot = writer.getDurableLedgerSnapshot();
    writer.close();
    const { consumedUnits, heldUnits, availableUnits } = snapshot.ledger.state.grants[0];
    const held = stage === 'NOT_INVOKED' ? 0 : 1;
    assert.deepEqual([consumedUnits, heldUnits, availableUnits], [1, held, 99 - held]);
    const pending = snapshot.execution.executionState.executions[1];
    assert.equal(pending.terminalClassification === 'NONE' ? pending.fencePhase : pending.terminalClassification, stage);
    const { writer: reader, trace } = reopen(1048576, snapshot);
    try {
      assert.equal(admitRecordedIssuedProviderStore(reader, fixture.admission, readCompound), reader);
      assert.deepEqual(reader.getDurableLedgerSnapshot(), snapshot);
      assert.equal(trace.includes('update'), false);
    } finally { reader.close(); }
  }
});

test('issued pricing charges 100 originals once and a new owner replays every receipt on reopen', async t => {
  const fixture = await issuedLedgerFixture(273n);
  const { issued, admission: selection } = fixture;
  const { store, runInput, calls, trace, config, activation } = durableStore(t, 273n, fixture);
  const started = [];
  function bindOwner(ledgerStore, invocations = started, gate) {
    return createOwner({
      store: ledgerStore, deadlineRuntime: { monotonicNowNs: () => 0n, schedule: wake => wake, cancel() {} },
      execute(identity) {
        invocations.push(identity.executionId);
        const receipt = issued.service.execute(identity);
        return gate ? gate.then(() => receipt) : receipt;
      },
    });
  }
  const owner = bindOwner(store);
  t.after(() => owner.close());
  const results = new Map();
  const checkpoints = new Map();
  for (let id = 1; id <= 100; id++) {
    if (id >= 99) checkpoints.set(id, store.getDurableLedgerSnapshot());
    const original = runInput(id);
    const result = await owner.run(original);
    assert.equal(result.status, 'SUCCEEDED');
    results.set(original.request.requestId, result.cachedResult);
  }
  const before = store.getDurableLedgerSnapshot();
  assert.equal(before.ledger.revision, 303);
  assert.equal(before.ledger.state.requests.length, 100);
  assert.equal(before.execution.executionState.executions.length, 100);
  for (const row of before.execution.executionState.executions) {
    const { executionId, request } = row;
    const resultCode = 'sha256:' + createHash('sha256')
      .update(canonicalJson({ domain: 'zenon-x402-execution-receipt-v1', executionId })).digest('hex');
    assert.deepEqual(results.get(request.requestId), { statusCode: 200, contentType: 'application/json', resultCode });
    assert.equal(request.costUnits, 1);
  }
  const [grant] = before.ledger.state.grants;
  assert.deepEqual([grant.availableUnits, grant.heldUnits, grant.consumedUnits], [0, 0, 100]);
  const effects = { ...calls };
  const repeatedGrant = store.activateGrantFromTrustedRecord(activation);
  assert.equal(repeatedGrant.grantId, grant.grantId);
  assert.equal(repeatedGrant.availableUnits, 0);
  assert.equal(repeatedGrant.consumedUnits, 100);
  assert.throws(() => store.activateGrantFromTrustedRecord({ ...activation, totalUnits: 101 }),
    { code: 'GRANT_IDENTITY_CONFLICT' });
  assert.equal(trace.filter(event => event === 'update').length, 303);
  assert.deepEqual(store.getDurableLedgerSnapshot(), before);
  const offset = trace.length;
  assert.deepEqual(await owner.run(runInput(101)), { status: 'RECOVERY_REQUIRED', cachedResult: null });
  const changed = runInput(1);
  changed.request.maxCostUnits = 2;
  await assert.rejects(owner.run(changed), { code: 'SERVICE_CREDIT_DURABLE_OWNER_CONFLICT' });
  assert.deepEqual(await owner.run(runInput(1)), {
    status: 'CACHED_SUCCESS', cachedResult: results.get('request.1'),
  });
  assert.equal(calls.price, 100);
  assert.deepEqual(calls, effects);
  assert.equal(started.length, 100);
  assert.equal(new Set(started).size, 100);
  assert.deepEqual(store.getDurableLedgerSnapshot(), before);
  const { admitRecordedIssuedProviderStore } = await import('../src/issued-provider-store-owner.js');
  let recordedGrant;
  const read = Object.freeze(reader => {
    const snapshot = reader.getDurableLedgerSnapshot();
    recordedGrant = snapshot.ledger.state.grants[0];
    return snapshot;
  });
  await owner.close();
  store.close();
  const reopened = Store.openExisting(config);
  const start = trace.length;
  try {
    assert.equal(admitRecordedIssuedProviderStore(reopened, selection, read), reopened);
    fixture.match(recordedGrant);
    assert.equal(recordedGrant.grantId, grant.grantId);
    assert.deepEqual(trace.slice(start), ['BEGIN', 'COMMIT']);

    // Bind a new owner to the exhausted grant. Replay every original in
    // reverse order, including IDs whose lexical and numeric order differ.
    const recovered = bindOwner(reopened);
    try {
      for (let id = 100; id >= 1; id--) {
        const original = runInput(id);
        assert.deepEqual(await recovered.run(original), {
          status: 'CACHED_SUCCESS', cachedResult: results.get(original.request.requestId),
        });
      }
      assert.deepEqual(reopened.getDurableLedgerSnapshot(), before);
      assert.deepEqual(calls, effects);
      assert.equal(started.length, 100);
    } finally {
      await recovered.close();
    }
  } finally {
    reopened.close();
  }
  assert.equal(trace.at(-1), 'close');
  assert.deepEqual(trace.slice(offset).filter(sql => sql === 'BEGIN IMMEDIATE' || sql === 'update'), []);

  // Repeat just the disputed suffixes of the serial run on independent
  // memory rows. In the first case both originals fit the remaining budget.
  await t.test('a distinct hundredth request waits for explicit resubmission',
    t => overlap(t, 99, false));
  await t.test('overlapping last-unit requests match the serial receipt',
    t => overlap(t, 100, false));
  await t.test('recovery keeps the last unit held despite a late receipt',
    t => overlap(t, 100, true));

  // Both the stored response and the execution commitment refer to the
  // first receipt. The ordinary store verifies their agreement on open.
  const { ledger, execution } = structuredClone(before);
  const history = execution.executionState.executions;
  const requests = ledger.state.requests;
  assert.equal(requests.at(-1).requestId, history.at(-1).request.requestId);
  requests.at(-1).cachedResult = { ...requests[0].cachedResult };
  history.at(-1).resultCommitment = history[0].resultCommitment;
  for (const confirmedClose of [true, false]) {
    const reads = useDatabase({
      readOnly: false, state: ledger.state, ...execution, onClose: confirmedClose ? undefined : () => {},
    });
    await checkReceiptRefusal(config, selection, read, reads, confirmedClose);
    assert.deepEqual(calls, effects);
    assert.equal(started.length, 100);
  }

  async function overlap(t, id, recover) {
    const { config, calls } = issuedStoreInputs(273n, fixture);
    const prior = checkpoints.get(id);
    const events = useDatabase({ readOnly: false, compoundWrites: true,
      state: prior.ledger.state, ...prior.execution });
    const first = Store.openExisting(config);
    const peer = Store.openExisting(config);
    const gate = Promise.withResolvers();
    const invocations = [];
    const original = bindOwner(first, invocations, gate.promise);
    const contender = bindOwner(peer, invocations);
    const receipt = n => results.get(`request.${n}`);
    const cached = n => ({ status: 'CACHED_SUCCESS', cachedResult: receipt(n) });
    const balance = snapshot => {
      const [g] = snapshot.ledger.state.grants;
      return [g.availableUnits, g.heldUnits, g.consumedUnits];
    };
    function expectReadOnly() {
      const offset = events.length, effects = { ...calls };
      return () => {
        assert.deepEqual(calls, effects);
        assert.deepEqual(events.slice(offset).filter(e => e === 'BEGIN IMMEDIATE' || e === 'update'), []);
      };
    }
    let settled;
    const running = original.run(runInput(id));
    try {
      const held = peer.getDurableLedgerSnapshot();
      assert.equal(held.ledger.revision, prior.ledger.revision + 2);
      assert.deepEqual(balance(held), [100 - id, 1, id - 1]);
      const active = held.execution.executionState.executions.find(e => e.request.requestId === `request.${id}`);
      assert.equal(active.fencePhase, 'MAY_HAVE_STARTED');
      assert.equal(active.terminalClassification, 'NONE');
      assert.deepEqual(invocations, [active.executionId]);
      const checkOverlap = expectReadOnly();
      assert.equal(admitRecordedIssuedProviderStore(peer, selection, readCompound), peer);
      await assert.rejects(original.run(runInput(id)), { code: 'SERVICE_CREDIT_DURABLE_OWNER_BUSY' });
      for (const n of [id, id + 1]) {
        assert.deepEqual(await contender.run(runInput(n)), { status: 'RECOVERY_REQUIRED', cachedResult: null });
      }
      const changed = runInput(id);
      changed.request.maxCostUnits = 2;
      await assert.rejects(contender.run(changed), { code: 'SERVICE_CREDIT_DURABLE_OWNER_CONFLICT' });
      assert.deepEqual(await contender.run(runInput(1)), cached(1));
      assert.deepEqual(peer.getDurableLedgerSnapshot(), held);
      checkOverlap();

      const closing = original.close();
      if (recover) {
        const recovery = peer.recoverDurableExecutionsAfterRestart({ expectedRevision: held.ledger.revision });
        assert.equal(recovery.outcomeUnknownCount, 1);
      }
      gate.resolve();
      if (recover) await assert.rejects(running, { code: 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED' });
      else assert.deepEqual(await running, { status: 'SUCCEEDED', cachedResult: receipt(id) });
      await closing;
      assert.deepEqual(invocations, [active.executionId]);
      if (id === 99) {
        assert.deepEqual(peer.getDurableLedgerSnapshot(), checkpoints.get(100));
        assert.deepEqual(await contender.run(runInput(100)), { status: 'SUCCEEDED', cachedResult: receipt(100) });
      }
      settled = peer.getDurableLedgerSnapshot();
      assert.equal(settled.ledger.revision, 303);
      if (recover) assert.deepEqual(balance(settled), [0, 1, 99]);
      else assert.deepEqual(settled, before);
    } finally {
      gate.resolve();
      await original.close();
      await contender.close();
      first.close();
      peer.close();
    }

    const checkReplay = expectReadOnly();
    const reader = Store.openExisting(config);
    t.after(() => reader.close());
    assert.equal(admitRecordedIssuedProviderStore(reader, selection, readCompound), reader);
    const replay = bindOwner(reader, invocations);
    try {
      for (const n of [1, 99, 100]) {
        assert.deepEqual(await replay.run(runInput(n)), recover && n === 100
          ? { status: 'OUTCOME_UNKNOWN', cachedResult: null } : cached(n));
      }
      assert.deepEqual(reader.getDurableLedgerSnapshot(), settled);
      checkReplay();
      assert.equal(events.filter(e => e === 'update').length, 303 - prior.ledger.revision);
      assert.deepEqual(invocations, started.slice(id - 1, 100));
      assert.equal(calls.price, invocations.length);
    } finally { await replay.close(); }
  }
});

async function checkReceiptRefusal(config, selection, read, reads, confirmedClose) {
  const { admitRecordedIssuedProviderStore, createIssuedProviderStoreOwner, startIssuedProviderForControl } =
    await import('../src/issued-provider-store-owner.js');
  const { issuedProviderCliDataFixture } = await import('../qualification/issued-provider-cli.behavior.mjs');
  const F = Object.freeze;
  const stores = createIssuedProviderStoreOwner({
    methods: F(['inspectOriginalCommittedServiceGrant']),
    port: F({
      claim: F(() => 'CLAIMED'),
      openServiceStore: F(() => admitRecordedIssuedProviderStore(Store.openExisting(config), selection, read)),
      openIntakeStore: F(() => assert.fail('unexpected intake')),
      openProvider: F(() => assert.fail('unexpected provider')),
      inspectExecutions: F(() => assert.fail('unexpected execution read')),
      closeIntakeStore: F(() => assert.fail('unexpected intake close')),
      closeServiceStore: F(reader => reader.close()),
      release: F(() => { reads.push('release'); }),
    }),
  });
  const control = issuedProviderCliDataFixture({
    mode: 'RECORDED',
    start: () => startIssuedProviderForControl(stores, F(() => {})),
    providerView: () => stores.snapshot(), closeProvider: () => stores.close(),
  });
  const refusal = await control.owner.run();
  assert.equal(stores.snapshot().intakeOpenCalls, 0);
  assert.equal(refusal.status, confirmedClose ? 'INPUT_REFUSED' : 'HELD');
  assert.equal(refusal.exitCode, confirmedClose ? 1 : 4);
  assert.deepEqual(control.s.trace, confirmedClose
    ? ['start', 'provider-close', 'aux-close', 'channel-close']
    : ['start', 'provider-close', 'channel-close']);
  assert.deepEqual(control.s.writes, []);
  assert.equal(stores.snapshot().providerOpenCalls, 0);
  assert.equal(stores.snapshot().held, !confirmedClose);
  assert.equal(stores.snapshot().released, confirmedClose);
  if (!confirmedClose) assert.throws(() => Store.openExisting(config), quarantined);
  // Open validation, one compound read, one close attempt, no retry or write.
  assert.deepEqual(reads.filter(event => !String(event).startsWith('PRAGMA ')),
    [['open', config.databasePath], 'BEGIN', 'COMMIT', 'BEGIN', 'COMMIT', 'close', ...(confirmedClose ? ['release'] : [])]);
}
