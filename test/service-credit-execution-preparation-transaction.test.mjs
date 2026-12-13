import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createServiceCreditExecutionPreparationOwner,
  inspectServiceCreditExecutionPreparation as inspect,
  selectServiceCreditExecutionOwnershipClaim,
  selectServiceCreditExecutionPreparation as select,
} from '../src/service-credit-execution-revision-owner.js';
import {
  commitServiceCreditExecutionResult,
  completeServiceCreditExecution,
  createServiceCreditExecutionContract,
  fenceServiceCreditExecution,
  hydrateServiceCreditExecutionContract,
  prepareServiceCreditExecution,
} from '../src/service-credit-execution-contract.js';
import { InMemoryServiceCreditModel } from '../src/service-credit-model.js';

const now = 2_000_000_000_000;
const digest = char => 'sha256:' + char.repeat(64);
const policy = { policyId: 'deadline.reference.v1', policyVersion: 1, maxDurationMs: 1000 };

function seed(capacity = 2) {
  const model = new InMemoryServiceCreditModel({ now: () => now, deriveCost: () => 1 });
  const terms = {
    providerId: 'provider.alpha', serviceId: 'service.lookup', resourceId: 'resource.lookup',
    resourceBinding: digest('e'), offerId: 'offer.standard', offerVersion: 1,
    fundingPolicyId: 'funding.fixed', fundingPolicyVersion: 1,
  };
  model.registerOffer({ modelVersion: 1, ...terms, costPolicyId: 'policy.fixed' });
  const { grantId } = model.activateGrantFromTrustedRecord({
    ...terms, activationVersion: 1, authorityProfileId: 'authority.mock.reference',
    authorityProfileVersion: 1, verifierVersion: 1, authorityRecordDigest: digest('d'),
    sourceSettlementId: 'settlement.mock.1', transactionId: 'mocktx:' + 'f'.repeat(64),
    holderId: 'holder.mock.1', capabilityCommitment: digest('a'), totalUnits: 1, expiresAt: now + 10_000,
    scheme: 'exact', paymentFlow: 'upfront', network: 'zenon:mock',
    chainProfile: { version: 1, chainIdentifier: String(Number.MAX_SAFE_INTEGER), genesisMomentumHash: '0'.repeat(64) },
    asset: 'zts1mockasset', amount: '1', payee: 'payee.mock.1', payer: 'holder.mock.1',
    paymentResourceDigest: digest('4'), paymentRequirementDigest: digest('2'),
    paymentIntentDigest: digest('1'), grantFundingCommitment: digest('3'),
    evidenceState: 'MOMENTUM_INCLUDED',
    confirmationPolicy: { policyId: 'mock.momentum-included', policyVersion: 1, minimumConfirmations: 1 },
  });
  return {
    request: {
      modelVersion: 1, grantId, requestId: 'original', method: 'POST', routeId: 'lookup.v1',
      canonicalBodyDigest: digest('b'), selectedContentType: 'application/json', maxCostUnits: 1,
    },
    envelope: {
      revision: 2, ledgerState: model.exportState(),
      executionState: createServiceCreditExecutionContract({ ledgerId: 'ledger.mock', policy, capacity }),
    },
  };
}

// Serialize two observed revisions in memory. No database or transport is opened.
function competition(fixture = seed()) {
  let { envelope, request } = fixture;
  const effects = { samples: 0, prices: 0, writes: 0 };
  const unresolved = new Error('UNRESOLVED_EXECUTION');
  function invoke(operation, [input]) {
    let start = null;
    const model = InMemoryServiceCreditModel.fromState({
      now: () => { assert.notEqual(start, null); return start; },
      deriveCost: () => { effects.prices++; return 1; },
    }, envelope.ledgerState);
    const decision = select(envelope, input, 2, operation === 'readDurableExecutionPreparation');
    if (decision.disposition === 'REFUSED' && decision.code === unresolved.message) throw unresolved;
    if (decision.disposition !== 'FRESH') return decision;
    assert.equal(operation, 'prepareDurableExecution');
    effects.samples++;
    start = now;
    model.reserveRequest(input.request);
    const { grantId, requestId } = input.request;
    const began = model.beginExecution({ grantId, requestId });
    assert.equal(began.executionAuthorized, true);
    const { requestDigest, costUnits } = began.request;
    const prepared = prepareServiceCreditExecution({
      state: envelope.executionState, request: { ...input.request, requestDigest, costUnits },
      policy, selectedDurationMs: input.selectedDurationMs, wallClockStartMs: start,
    });
    const revision = envelope.revision + 1;
    envelope = { revision, ledgerState: model.exportState(), executionState: prepared.state };
    effects.writes++;
    return Object.freeze({ disposition: 'APPLIED', revision, request: began.request, execution: prepared.execution });
  }
  const owner = () => createServiceCreditExecutionPreparationOwner(Object.freeze({
    readSnapshot: Object.freeze(() => Object.freeze({
      revision: envelope.revision, executionState: envelope.executionState,
    })),
    invoke: Object.freeze(invoke),
    knownRefusal: Object.freeze(error => error === unresolved),
  }));
  return { owner, effects, current: () => envelope, input: { request, selectedDurationMs: 10, expectedRevision: 2 } };
}

const observe = owner => owner.call('getDurableExecutionSnapshot', []).revision;

test('a lost comparison takes precedence over disabled execution and a busy read cannot start work', () => {
  const { request, envelope } = seed();
  const input = { expectedRevision: 2, request, selectedDurationMs: 10 };
  const disabled = { ...envelope, executionState: null };
  for (const inspectOnly of [true, false]) {
    assert.deepEqual(select(disabled, { ...input, expectedRevision: 1 }, 2, inspectOnly), {
      disposition: 'STALE', revision: 2, request: null, execution: null,
    });
    assert.equal(select(disabled, input, 2, inspectOnly).code, 'SERVICE_CREDIT_STORE_DURABLE_EXECUTION_DISABLED');
  }
  const tooLong = { ...input, selectedDurationMs: policy.maxDurationMs + 1 };
  assert.equal(select(envelope, tooLong, 2, true), null);
  assert.equal(select(envelope, tooLong, 2, false).code, 'SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT');
  assert.equal(select(envelope, input, 2, true), null);
  assert.equal(select(envelope, input, 2, false).disposition, 'FRESH');
});

test('an indexed inspection checks the revision first and never selects fresh work', () => {
  const { request, envelope } = seed();
  const { revision, executionState } = envelope;
  const view = { revision, executionState, requestCount: 0 };
  const input = { expectedRevision: revision, request, selectedDurationMs: 10 };
  let reads = 0;
  const lookup = key => {
    assert.equal(key, request);
    reads++;
    return null;
  };
  assert.equal(inspect(view, { ...input, expectedRevision: revision - 1 }, 2, lookup).disposition, 'STALE');
  assert.equal(inspect({ ...view, executionState: null }, input, 2, lookup).code,
    'SERVICE_CREDIT_STORE_DURABLE_EXECUTION_DISABLED');
  assert.equal(reads, 0);
  assert.equal(inspect(view, input, 2, lookup), null);
  assert.equal(reads, 1);
  assert.equal(inspect({ ...view, requestCount: 2 }, input, 2, lookup).code,
    'SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED');
  assert.equal(reads, 2);
});

for (const same of [true, false]) {
  test('competing preparations with ' + (same ? 'the same original' : 'distinct originals'), () => {
    const { owner, effects, current, input } = competition();
    const first = owner();
    const second = owner();
    const contender = same ? input : { ...input, request: { ...input.request, requestId: 'second' } };
    assert.equal(observe(first), 2);
    assert.equal(observe(second), 2);
    assert.equal(select(current(), contender, 2, true), null);
    const winner = first.call('prepareDurableExecution', [input]);
    assert.equal(winner.disposition, 'APPLIED');
    assert.deepEqual(second.call('prepareDurableExecution', [contender]), {
      disposition: 'STALE', revision: 3, request: null, execution: null,
    });
    assert.equal(observe(second), 3);
    const read = () => second.call('readDurableExecutionPreparation', [{ ...contender, expectedRevision: 3 }]);
    if (same) {
      assert.deepEqual(read(), { ...winner, disposition: 'UNCHANGED' });
    } else {
      assert.throws(read, { message: 'UNRESOLVED_EXECUTION' });
    }
    first.assertCurrent();
    assert.equal(second.snapshot().claimed, false);
    assert.equal(second.snapshot().held, false);
    assert.deepEqual(effects, { samples: 1, prices: 1, writes: 1 });
    const { ledgerState, executionState } = current();
    assert.equal(ledgerState.requests.length, 1);
    assert.equal(executionState.executions.length, 1);
    assert.equal(ledgerState.grants[0].heldUnits, 1);
    assert.equal(ledgerState.grants[0].availableUnits, 0);
  });
}

test('replay and conflicts precede capacity, including an inspection after a busy write', () => {
  const { owner, current, input } = competition(seed(1));
  const writer = owner();
  observe(writer);
  const winner = writer.call('prepareDurableExecution', [input]);
  const snapshot = current();
  for (const inspectOnly of [true, false]) {
    const choose = patch => select(snapshot, { ...input, expectedRevision: 3, ...patch }, 1, inspectOnly);
    assert.deepEqual(choose({}), { ...winner, disposition: 'UNCHANGED' });
    assert.equal(choose({ selectedDurationMs: 11 }).code, 'SERVICE_CREDIT_STORE_EXECUTION_CONFLICT');
    assert.equal(choose({ request: { ...input.request, canonicalBodyDigest: digest('c') } }).code, 'REQUEST_ID_CONFLICT');
    assert.equal(choose({ request: { ...input.request, requestId: 'other' } }).code, 'SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED');
  }
});

test('restoring a completed original returns its committed result without another charge', () => {
  const { owner, current, input } = competition(seed(1));
  const writer = owner();
  observe(writer);
  const { execution } = writer.call('prepareDurableExecution', [input]);
  const { ledgerState, executionState } = current();
  const { executionId } = execution;
  const { grantId, requestId } = input.request;
  const cachedResult = { statusCode: 200, contentType: 'application/json', resultCode: 'lookup.completed' };
  const fenced = fenceServiceCreditExecution({ state: executionState, executionId, wallClockNowMs: now + 1 });
  const done = completeServiceCreditExecution({
    state: fenced.fenceTransitionCandidate.state, executionId, wallClockNowMs: now + 2,
    resultCommitment: commitServiceCreditExecutionResult(cachedResult),
  });
  const options = { now: () => now + 2, deriveCost: () => assert.fail('repriced original') };
  const model = InMemoryServiceCreditModel.fromState(options, ledgerState);
  model.completeExecution({ grantId, requestId, cachedResult });
  const saved = JSON.parse(JSON.stringify({ ledger: model.exportState(), contract: done.state }));
  const restored = {
    revision: 5, ledgerState: InMemoryServiceCreditModel.fromState(options, saved.ledger).exportState(),
    executionState: hydrateServiceCreditExecutionContract(saved.contract),
  };
  const replay = select(restored, { ...input, expectedRevision: 5 }, 1, true);
  assert.equal(replay.disposition, 'UNCHANGED');
  assert.equal(replay.execution.executionId, executionId);
  assert.deepEqual(replay.request.cachedResult, cachedResult);
  assert.equal(restored.ledgerState.grants[0].consumedUnits, 1);
  assert.equal(restored.ledgerState.grants[0].heldUnits, 0);
});

function withReleasedRequest(capacity) {
  const { request, envelope } = seed(capacity);
  const options = { now: () => now, deriveCost: () => 1 };
  const model = InMemoryServiceCreditModel.fromState(options, envelope.ledgerState);
  model.reserveRequest(request);
  model.releaseBeforeExecution({ grantId: request.grantId, requestId: request.requestId });
  return { request, envelope: { ...envelope, ledgerState: model.exportState() } };
}

test('a pre-cutover request occupies a ledger slot even with an empty execution history', () => {
  const { request, envelope: snapshot } = withReleasedRequest(1);
  const input = { expectedRevision: 2, request, selectedDurationMs: 10 };
  const fresh = { ...input, request: { ...request, requestId: 'new' } };
  assert.equal(snapshot.executionState.executions.length, 0);
  for (const inspectOnly of [true, false]) {
    assert.equal(select(snapshot, input, 1, inspectOnly).code, 'SERVICE_CREDIT_STORE_EXECUTION_INVALID_TRANSITION');
    assert.equal(select(snapshot, fresh, 1, inspectOnly).code, 'SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED');
  }
  assert.equal(select(snapshot, fresh, 2, true), null);
  assert.equal(select(snapshot, fresh, 2, false).disposition, 'FRESH');
});

test('a separate ownership claim cannot free a slot occupied before cutover', () => {
  const { request, envelope } = withReleasedRequest(1);
  const claim = selectServiceCreditExecutionOwnershipClaim(Object.freeze(envelope), envelope.revision);
  assert.equal(claim.disposition, 'APPLIED');
  const claimed = {
    revision: claim.nextRevision, ledgerState: claim.ledgerState, executionState: claim.executionState,
  };
  const input = {
    expectedRevision: envelope.revision, request: { ...request, requestId: 'later' }, selectedDurationMs: 10,
  };
  assert.equal(select(claimed, input, 1, false).disposition, 'STALE');
  assert.deepEqual(select(claimed, { ...input, expectedRevision: claim.nextRevision }, 1, false), {
    disposition: 'REFUSED', code: 'SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED',
  });
  assert.equal(claimed.ledgerState.grants[0].availableUnits, 1);
  assert.equal(claimed.ledgerState.requests.length, 1);
});

test('a replay finds its execution at a different index from its ledger request', () => {
  const fixture = withReleasedRequest(2);
  const { owner, current, input } = competition(fixture);
  const writer = owner();
  observe(writer);
  const next = { ...input, request: { ...input.request, requestId: 'second' } };
  const winner = writer.call('prepareDurableExecution', [next]);
  const snapshot = current();
  assert.equal(snapshot.ledgerState.requests[1].requestId, 'second');
  assert.equal(snapshot.executionState.executions[0].request.requestId, 'second');
  for (const inspectOnly of [true, false]) {
    const choose = request => select(snapshot, { ...input, request, expectedRevision: snapshot.revision }, 2, inspectOnly);
    assert.deepEqual(choose(next.request), { ...winner, disposition: 'UNCHANGED' });
    assert.equal(choose(input.request).code, 'SERVICE_CREDIT_STORE_EXECUTION_INVALID_TRANSITION');
    assert.equal(choose({ ...input.request, requestId: 'third' }).code, 'SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED');
  }
});
