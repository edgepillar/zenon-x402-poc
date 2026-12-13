import test from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

import * as durableOwnerModule from '../src/service-credit-durable-execution-owner.js';
import {
  REQUEST_STATE,
  SERVICE_CREDIT_ACTIVATION_VERSION,
  SERVICE_CREDIT_MODEL_VERSION,
} from '../src/service-credit-model.js';
import { ServiceCreditSqliteStore } from '../src/service-credit-sqlite-store.js';

const {
  createDurableServiceCreditExecutionOwner: createReviewedDurableExecutionOwner,
} = durableOwnerModule;
const NOW = 2_000_000_000_000;
const EXPECTED_ABORT_REASON = 'SERVICE_CREDIT_DURABLE_EXECUTION_OUTCOME_UNKNOWN';
const TEST_DEFINE_PROPERTY = Object.defineProperty;
const TEST_GET_OWN_PROPERTY_DESCRIPTOR = Object.getOwnPropertyDescriptor;
const TEST_DELETE_PROPERTY = Reflect.deleteProperty;

function digest(fill) {
  return `sha256:${fill.repeat(64)}`;
}

function offer() {
  return {
    modelVersion: SERVICE_CREDIT_MODEL_VERSION,
    providerId: 'provider.owner',
    serviceId: 'service.owner',
    resourceId: 'resource.owner',
    resourceBinding: digest('e'),
    offerId: 'offer.owner',
    offerVersion: 1,
    costPolicyId: 'cost.owner',
    fundingPolicyId: 'funding.owner',
    fundingPolicyVersion: 1,
  };
}

function grant(overrides = {}) {
  const transactionLabel = overrides.transactionId ?? 'transaction.owner';
  const { transactionId: ignoredTransactionId, ...rest } = overrides;
  return {
    activationVersion: SERVICE_CREDIT_ACTIVATION_VERSION,
    authorityProfileId: 'authority.owner',
    authorityProfileVersion: 1,
    verifierVersion: 1,
    authorityRecordDigest: digest('d'),
    fundingPolicyId: 'funding.owner',
    fundingPolicyVersion: 1,
    sourceSettlementId: 'settlement.owner',
    transactionId: `mocktx:${createHash('sha256').update(transactionLabel).digest('hex')}`,
    providerId: 'provider.owner',
    serviceId: 'service.owner',
    resourceId: 'resource.owner',
    resourceBinding: digest('e'),
    offerId: 'offer.owner',
    offerVersion: 1,
    holderId: 'holder.owner',
    capabilityCommitment: digest('a'),
    totalUnits: 100,
    expiresAt: NOW + 1_000_000,
    scheme: 'exact',
    paymentFlow: 'upfront',
    network: 'zenon:mock',
    chainProfile: {
      version: 1,
      chainIdentifier: Number.MAX_SAFE_INTEGER.toString(),
      genesisMomentumHash: '0'.repeat(64),
    },
    asset: 'zts1mockasset',
    amount: '1',
    payee: 'payee.owner',
    payer: 'holder.owner',
    paymentResourceDigest: digest('4'),
    paymentRequirementDigest: digest('2'),
    paymentIntentDigest: digest('1'),
    grantFundingCommitment: digest('3'),
    evidenceState: 'MOMENTUM_INCLUDED',
    confirmationPolicy: {
      policyId: 'mock.momentum-included',
      policyVersion: 1,
      minimumConfirmations: 1,
    },
    ...rest,
  };
}

function request(grantId, overrides = {}) {
  return {
    modelVersion: SERVICE_CREDIT_MODEL_VERSION,
    grantId,
    requestId: 'request.owner.1',
    method: 'POST',
    routeId: 'owner.v1',
    canonicalBodyDigest: digest('b'),
    selectedContentType: 'application/json',
    maxCostUnits: Number.MAX_SAFE_INTEGER,
    ...overrides,
  };
}

function policy(overrides = {}) {
  return {
    policyId: 'execution.owner',
    policyVersion: 1,
    maxDurationMs: 5_000,
    ...overrides,
  };
}

function directoryFor(t) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'service-credit-owner-')));
  chmodSync(directory, 0o700);
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function configuration(directory, overrides = {}) {
  return {
    databasePath: join(directory, 'ledger.sqlite'),
    allowedRoot: directory,
    now: () => NOW,
    deriveCost: () => 2,
    ...overrides,
  };
}

function safeClose(store) {
  try { store.close(); } catch {}
}

function initializedLedger(t, overrides = {}) {
  const directory = overrides.directory ?? directoryFor(t);
  const config = configuration(directory, overrides.configuration);
  const store = ServiceCreditSqliteStore.create(config);
  t.after(() => safeClose(store));
  store.registerOffer(offer());
  const activeGrant = store.activateGrantFromTrustedRecord(grant(overrides.grant));
  if (overrides.releasedBeforeSetup) {
    const { grantId } = activeGrant;
    const requestId = 'request.owner.released';
    store.reserveRequest(request(grantId, { requestId }));
    store.releaseBeforeExecution({ grantId, requestId });
  }
  const initialized = store.initializeDurableExecution({
    expectedRevision: store.getMetadata().revision,
    ledgerId: overrides.ledgerId ?? 'ledger.owner',
    policy: policy(overrides.policy),
    capacity: overrides.capacity ?? 8,
  });
  return { activeGrant, config, directory, initialized, store };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function passiveDeadlineRuntime() {
  return {
    monotonicNowNs: () => 0n,
    schedule: () => Object.freeze({}),
    cancel: () => undefined,
  };
}

function createDurableServiceCreditExecutionOwner({
  store,
  execute,
  deadlineRuntime = passiveDeadlineRuntime(),
}) {
  return createReviewedDurableExecutionOwner({ store, execute, deadlineRuntime });
}

function controlledDeadlineRuntime(initialNowNs = 0n) {
  let nowNs = initialNowNs;
  let nextIdentifier = 1;
  const scheduled = new Set();
  const runtime = {
    monotonicNowNs: () => nowNs,
    schedule(callback, delayMs) {
      const handle = { callback, delayMs, identifier: nextIdentifier };
      nextIdentifier += 1;
      scheduled.add(handle);
      return handle;
    },
    cancel(handle) {
      scheduled.delete(handle);
    },
  };
  return {
    runtime,
    setNowNs(value) { nowNs = value; },
    fireNext() {
      const [handle] = scheduled;
      assert.notEqual(handle, undefined);
      scheduled.delete(handle);
      handle.callback();
    },
    nextDelayMs() {
      const [handle] = scheduled;
      return handle?.delayMs ?? null;
    },
    scheduledCount() { return scheduled.size; },
  };
}

async function expectRejectedCode(promise, code) {
  await assert.rejects(promise, error => {
    assert.equal(error?.code, code);
    assert.equal(error?.message, code);
    assert.equal(Object.hasOwn(error, 'cause'), false);
    assert.equal(Object.isFrozen(error), true);
    return true;
  });
}

function callbackResult(resultCode = 'owner.completed') {
  return { resultCode };
}

function directPrepare(store, initialized, input, selectedDurationMs = 1_000) {
  return store.prepareDurableExecution({
    expectedRevision: initialized.revision,
    request: input,
    selectedDurationMs,
  });
}

test('durable execution owner exposes only the reviewed inert factory', () => {
  assert.deepEqual(Object.keys(durableOwnerModule), [
    'createDurableServiceCreditExecutionOwner',
  ]);
  assert.equal(createReviewedDurableExecutionOwner.length, 1);
  const source = readFileSync(
    new URL('../src/service-credit-durable-execution-owner.js', import.meta.url),
    'utf8',
  );
  assert.doesNotMatch(source, /\b(?:setTimeout|setInterval|Date)\b/);
  assert.doesNotMatch(
    source,
    /from ['"]node:(?:http|https|net|tls|timers|worker_threads|child_process|fs)['"]/,
  );
  assert.doesNotMatch(source, /\bprocess\.(?:on|once|addListener|env)\b/);
});

test('documentation classifies the opt-in deadline runtime as implemented and narrows future gates', () => {
  const readme = readFileSync(new URL('../PROJECT_REFERENCE.md', import.meta.url), 'utf8');
  const security = readFileSync(new URL('../SECURITY_REFERENCE.md', import.meta.url), 'utf8');
  const plan = readFileSync(
    new URL('../docs/IMPLEMENTATION_PLAN.md', import.meta.url),
    'utf8',
  );

  assert.doesNotMatch(readme, /does not implement the runtime callback-deadline contract/);
  assert.doesNotMatch(
    readme,
    /Runtime monotonic enforcement and late-settlement draining[\s\S]*future work/,
  );
  assert.doesNotMatch(security, /unchanged by this documentation gate/);
  assert.doesNotMatch(plan, /\*\*Required future red tests\.\*\*/);
  assert.doesNotMatch(plan, /The deadline milestone remains deferred/);
  for (const document of [readme, security, plan]) {
    assert.match(document, /trusted same-process/);
    assert.match(document, /abort listener/);
    assert.match(document, /not process-isolated/);
  }
});

test('factory is inert, captures exact dependencies, and exposes a frozen two-method surface', async t => {
  const directory = directoryFor(t);
  let clockCalls = 0;
  let pricingCalls = 0;
  let callbackCalls = 0;
  let runtimeCalls = 0;
  const store = ServiceCreditSqliteStore.create(configuration(directory, {
    now: () => { clockCalls += 1; return NOW; },
    deriveCost: () => { pricingCalls += 1; return 2; },
  }));
  t.after(() => safeClose(store));
  const before = store.load();
  const beforeClock = clockCalls;
  const beforePricing = pricingCalls;
  const execute = () => { callbackCalls += 1; return callbackResult(); };
  const runtime = {
    monotonicNowNs: () => { runtimeCalls += 1; return 0n; },
    schedule: () => { runtimeCalls += 1; return Object.freeze({}); },
    cancel: () => { runtimeCalls += 1; },
  };
  const options = { store, execute, deadlineRuntime: runtime };
  const owner = createReviewedDurableExecutionOwner(options);

  assert.deepEqual(Reflect.ownKeys(owner), ['run', 'close']);
  assert.equal(Object.isFrozen(owner), true);
  assert.equal(Object.isFrozen(owner.run), true);
  assert.equal(Object.isFrozen(owner.close), true);
  assert.equal(owner.run.length, 1);
  assert.equal(owner.close.length, 0);
  assert.equal(Object.hasOwn(owner.run, 'prototype'), false);
  assert.equal(Object.hasOwn(owner.close, 'prototype'), false);
  assert.deepEqual(store.load(), before);
  assert.equal(clockCalls, beforeClock);
  assert.equal(pricingCalls, beforePricing);
  assert.equal(callbackCalls, 0);
  assert.equal(runtimeCalls, 0);

  options.store = null;
  options.execute = () => { throw new Error('replacement'); };
  options.deadlineRuntime = null;
  assert.deepEqual(await owner.run({
    request: request('grant_unavailable'),
    selectedDurationMs: 1,
  }), { status: 'RECOVERY_REQUIRED', cachedResult: null });
  assert.equal(runtimeCalls, 0);
  await owner.close();
  assert.deepEqual(store.load(), before);
});

test('factory rejects wrong arity, hostile shapes, callback proxies, and reused store handles', async t => {
  const ledger = initializedLedger(t);
  const execute = () => callbackResult();
  assert.throws(
    () => createReviewedDurableExecutionOwner(),
    error => error?.code === 'SERVICE_CREDIT_DURABLE_OWNER_INVALID_CONFIGURATION',
  );
  assert.throws(
    () => createReviewedDurableExecutionOwner({
      store: ledger.store,
      execute,
      extra: true,
    }),
    error => error?.code === 'SERVICE_CREDIT_DURABLE_OWNER_INVALID_CONFIGURATION',
  );
  let trapCalls = 0;
  const hostile = new Proxy({
    store: ledger.store,
    execute,
    deadlineRuntime: passiveDeadlineRuntime(),
  }, {
    ownKeys() { trapCalls += 1; throw new Error('hostile'); },
  });
  assert.throws(
    () => createReviewedDurableExecutionOwner(hostile),
    error => error?.code === 'SERVICE_CREDIT_DURABLE_OWNER_INVALID_CONFIGURATION',
  );
  assert.equal(trapCalls, 0);
  assert.throws(
    () => createReviewedDurableExecutionOwner({
      store: ledger.store,
      execute: new Proxy(execute, {}),
      deadlineRuntime: passiveDeadlineRuntime(),
    }),
    error => error?.code === 'SERVICE_CREDIT_DURABLE_OWNER_INVALID_CONFIGURATION',
  );
  assert.throws(
    () => createReviewedDurableExecutionOwner({ store: ledger.store, execute }),
    error => error?.code === 'SERVICE_CREDIT_DURABLE_OWNER_INVALID_CONFIGURATION',
  );
  assert.throws(
    () => createReviewedDurableExecutionOwner({
      store: ledger.store,
      execute,
      deadlineRuntime: { ...passiveDeadlineRuntime(), extra: true },
    }),
    error => error?.code === 'SERVICE_CREDIT_DURABLE_OWNER_INVALID_CONFIGURATION',
  );
  assert.throws(
    () => createReviewedDurableExecutionOwner({
      store: ledger.store,
      execute,
      deadlineRuntime: {
        ...passiveDeadlineRuntime(),
        schedule: new Proxy(() => Object.freeze({}), {}),
      },
    }),
    error => error?.code === 'SERVICE_CREDIT_DURABLE_OWNER_INVALID_CONFIGURATION',
  );
  const capturedRuntime = passiveDeadlineRuntime();
  const owner = createReviewedDurableExecutionOwner({
    store: ledger.store,
    execute,
    deadlineRuntime: capturedRuntime,
  });
  capturedRuntime.monotonicNowNs = () => { throw new Error('replacement'); };
  capturedRuntime.schedule = () => { throw new Error('replacement'); };
  capturedRuntime.cancel = () => { throw new Error('replacement'); };
  assert.throws(
    () => createReviewedDurableExecutionOwner({
      store: ledger.store,
      execute,
      deadlineRuntime: passiveDeadlineRuntime(),
    }),
    error => error?.code === 'SERVICE_CREDIT_DURABLE_OWNER_INVALID_CONFIGURATION',
  );
  assert.equal((await owner.run({
    request: request(ledger.activeGrant.grantId),
    selectedDurationMs: 1_000,
  })).status, 'SUCCEEDED');
  await owner.close();
});

test('run validates and detaches exact input before store, clock, pricing, or callback effects', async t => {
  let beginCalls = 0;
  let clockCalls = 0;
  let pricingCalls = 0;
  let callbackCalls = 0;
  const ledger = initializedLedger(t, {
    configuration: {
      now: () => { clockCalls += 1; return NOW; },
      deriveCost: () => { pricingCalls += 1; return 2; },
      testHooks: {
        beforeBegin() { beginCalls += 1; },
      },
    },
  });
  const owner = createDurableServiceCreditExecutionOwner({
    store: ledger.store,
    execute: () => { callbackCalls += 1; return callbackResult(); },
  });
  const baseline = { beginCalls, clockCalls, pricingCalls, callbackCalls };
  await expectRejectedCode(owner.run(), 'SERVICE_CREDIT_DURABLE_OWNER_INVALID_INPUT');
  await expectRejectedCode(
    owner.run({ request: request(ledger.activeGrant.grantId), selectedDurationMs: 1 }, 1),
    'SERVICE_CREDIT_DURABLE_OWNER_INVALID_INPUT',
  );
  const accessor = { selectedDurationMs: 1 };
  Object.defineProperty(accessor, 'request', {
    enumerable: true,
    get() { callbackCalls += 1; throw new Error('accessor'); },
  });
  await expectRejectedCode(owner.run(accessor), 'SERVICE_CREDIT_DURABLE_OWNER_INVALID_INPUT');
  assert.deepEqual({ beginCalls, clockCalls, pricingCalls, callbackCalls }, baseline);
  await owner.close();
});

test('fresh execution succeeds once and exact replay returns cached success without reinvocation', async t => {
  const ledger = initializedLedger(t);
  const identities = [];
  const owner = createDurableServiceCreditExecutionOwner({
    store: ledger.store,
    execute: identity => {
      identities.push(identity);
      return callbackResult();
    },
  });
  const input = { request: request(ledger.activeGrant.grantId), selectedDurationMs: 1_000 };
  const first = await owner.run(input);
  assert.deepEqual(first, {
    status: 'SUCCEEDED',
    cachedResult: {
      statusCode: 200,
      contentType: 'application/json',
      resultCode: 'owner.completed',
    },
  });
  assert.equal(Object.isFrozen(first), true);
  assert.equal(Object.isFrozen(first.cachedResult), true);
  assert.equal(identities.length, 1);
  assert.deepEqual(Reflect.ownKeys(identities[0]), ['executionId', 'signal']);
  assert.equal(Object.isFrozen(identities[0]), true);
  const revision = ledger.store.getMetadata().revision;
  const replay = await owner.run(input);
  assert.deepEqual(replay, { status: 'CACHED_SUCCESS', cachedResult: first.cachedResult });
  assert.notEqual(replay.cachedResult, first.cachedResult);
  assert.equal(identities.length, 1);
  assert.equal(ledger.store.getMetadata().revision, revision);
  const close = owner.close();
  assert.equal(owner.close(), close);
  await close;
  assert.equal(ledger.store.getDurableExecutionSnapshot().executionState !== null, true);
});

test('asynchronous callback success is observed and persisted before deadline without retry', async t => {
  const ledger = initializedLedger(t);
  let calls = 0;
  const owner = createDurableServiceCreditExecutionOwner({
    store: ledger.store,
    execute: async () => {
      calls += 1;
      await Promise.resolve();
      return callbackResult('owner.async');
    },
  });
  const outcome = await owner.run({
    request: request(ledger.activeGrant.grantId),
    selectedDurationMs: 1_000,
  });
  assert.equal(outcome.status, 'SUCCEEDED');
  assert.equal(outcome.cachedResult.resultCode, 'owner.async');
  assert.equal(calls, 1);
  await owner.close();
});

test('deadline equality is a latest-start rejection with zero callback starts', async t => {
  const clock = { value: NOW };
  let callbackCalls = 0;
  let armed = false;
  const ledger = initializedLedger(t, {
    configuration: {
      now: () => clock.value,
      testHooks: {
        afterCommit({ operation }) {
          if (armed && operation === 'prepareDurableExecution') clock.value = NOW + 1_000;
        },
      },
    },
  });
  const owner = createDurableServiceCreditExecutionOwner({
    store: ledger.store,
    execute: () => { callbackCalls += 1; return callbackResult(); },
  });
  armed = true;
  const outcome = await owner.run({
    request: request(ledger.activeGrant.grantId),
    selectedDurationMs: 1_000,
  });
  armed = false;
  assert.deepEqual(outcome, { status: 'NOT_INVOKED', cachedResult: null });
  assert.equal(callbackCalls, 0);
  assert.equal(ledger.store.getRequest({
    grantId: ledger.activeGrant.grantId,
    requestId: 'request.owner.1',
  }).state, REQUEST_STATE.FAILED_RELEASED);
  await owner.close();
});

test('transactional completion adjudication rejects callback success after the deadline', async t => {
  let now = NOW;
  const ledger = initializedLedger(t, {
    configuration: {
      now: () => now,
      testHooks: {
        afterCommit({ operation }) {
          if (operation === 'prepareDurableExecution') now = NOW + 999;
        },
      },
    },
  });
  let callbackCalls = 0;
  let aborts = 0;
  let signal;
  const owner = createDurableServiceCreditExecutionOwner({
    store: ledger.store,
    execute: identity => {
      callbackCalls += 1;
      signal = identity.signal;
      signal.addEventListener('abort', () => { aborts += 1; }, { once: true });
      now = NOW + 10_000;
      return callbackResult();
    },
  });
  const outcome = await owner.run({
    request: request(ledger.activeGrant.grantId),
    selectedDurationMs: 1_000,
  });
  assert.equal(outcome.status, 'OUTCOME_UNKNOWN');
  assert.equal(callbackCalls, 1);
  assert.equal(signal.aborted, true);
  assert.equal(aborts, 1);
  assert.equal(now > NOW + 1_000, true);
  await owner.close();
});

test('runtime deadline persists unknown, aborts once, returns early, and drains before close', async t => {
  let now = NOW;
  const runtime = controlledDeadlineRuntime(1_000_000n);
  const ledger = initializedLedger(t, { configuration: { now: () => now } });
  const callback = deferred();
  let callbackCalls = 0;
  let observedIdentity;
  let observedSignal;
  const owner = createDurableServiceCreditExecutionOwner({
    store: ledger.store,
    deadlineRuntime: runtime.runtime,
    execute: identity => {
      callbackCalls += 1;
      observedIdentity = identity;
      observedSignal = identity.signal;
      return callback.promise;
    },
  });
  const operation = owner.run({
    request: request(ledger.activeGrant.grantId),
    selectedDurationMs: 1_000,
  });
  await Promise.resolve();
  assert.equal(callbackCalls, 1);
  assert.deepEqual(Reflect.ownKeys(observedIdentity), ['executionId', 'signal']);
  assert.equal(Object.isFrozen(observedIdentity), true);
  assert.equal(observedSignal.aborted, false);
  assert.equal(runtime.scheduledCount(), 1);

  const closing = owner.close();
  let closed = false;
  closing.then(() => { closed = true; });
  await Promise.resolve();
  assert.equal(closed, false);

  now = NOW + 1_000;
  runtime.setNowNs(1_001_000_000n);
  runtime.fireNext();
  assert.deepEqual(await operation, { status: 'OUTCOME_UNKNOWN', cachedResult: null });
  assert.equal(observedSignal.aborted, true);
  await Promise.resolve();
  assert.equal(closed, false);
  callback.resolve(callbackResult('owner.late'));
  await closing;
  assert.equal(closed, true);
  assert.equal(callbackCalls, 1);
});

test('deadline unknown drains a late rejection without another durable transition', async t => {
  let now = NOW;
  let unknownAttempts = 0;
  let completionAttempts = 0;
  const runtime = controlledDeadlineRuntime();
  const ledger = initializedLedger(t, {
    ledgerId: 'ledger.owner.timer.late-rejection',
    configuration: {
      now: () => now,
      testHooks: {
        beforeBegin({ operation }) {
          if (operation === 'markDurableExecutionUnknown') unknownAttempts += 1;
          if (operation === 'completeDurableExecution') completionAttempts += 1;
        },
      },
    },
  });
  const callback = deferred();
  let callbackCalls = 0;
  let observedSignal;
  let abortReason;
  const owner = createDurableServiceCreditExecutionOwner({
    store: ledger.store,
    deadlineRuntime: runtime.runtime,
    execute: identity => {
      callbackCalls += 1;
      observedSignal = identity.signal;
      identity.signal.addEventListener('abort', () => {
        abortReason = identity.signal.reason;
      }, { once: true });
      return callback.promise;
    },
  });
  const operation = owner.run({
    request: request(ledger.activeGrant.grantId),
    selectedDurationMs: 1_000,
  });
  await Promise.resolve();
  now = NOW + 1_000;
  runtime.setNowNs(1_000_000_000n);
  runtime.fireNext();
  assert.deepEqual(await operation, { status: 'OUTCOME_UNKNOWN', cachedResult: null });
  assert.equal(observedSignal.aborted, true);
  assert.equal(abortReason, EXPECTED_ABORT_REASON);
  assert.equal(typeof abortReason, 'string');
  assert.equal(Object.hasOwn(Object(abortReason), 'stack'), false);
  assert.equal(Object.hasOwn(Object(abortReason), 'cause'), false);
  assert.equal(abortReason.includes(ledger.activeGrant.grantId), false);
  assert.equal(abortReason.includes('request.owner.1'), false);
  assert.equal(callbackCalls, 1);
  assert.equal(unknownAttempts, 1);
  assert.equal(completionAttempts, 0);
  const durableRevision = ledger.store.getMetadata().revision;

  const closing = owner.close();
  let closed = false;
  closing.then(() => { closed = true; });
  await Promise.resolve();
  assert.equal(closed, false);
  callback.reject(new Error('private late rejection'));
  await closing;
  assert.equal(closed, true);
  assert.equal(unknownAttempts, 1);
  assert.equal(completionAttempts, 0);
  assert.equal(ledger.store.getMetadata().revision, durableRevision);
  assert.equal(ledger.store.getRequest({
    grantId: ledger.activeGrant.grantId,
    requestId: 'request.owner.1',
  }).state, REQUEST_STATE.OUTCOME_UNKNOWN);
});

test('a durable success that precedes timer uncertainty suppresses abort and waits for local drain', async t => {
  let unknownAttempts = 0;
  let completionAttempts = 0;
  const runtime = controlledDeadlineRuntime();
  const ledger = initializedLedger(t, {
    ledgerId: 'ledger.owner.timer.success-winner',
    configuration: {
      testHooks: {
        beforeBegin({ operation }) {
          if (operation === 'markDurableExecutionUnknown') unknownAttempts += 1;
          if (operation === 'completeDurableExecution') completionAttempts += 1;
        },
      },
    },
  });
  const competingStore = ServiceCreditSqliteStore.openExisting(ledger.config);
  t.after(() => safeClose(competingStore));
  const callback = deferred();
  let callbackCalls = 0;
  let aborts = 0;
  let observedSignal;
  const owner = createDurableServiceCreditExecutionOwner({
    store: ledger.store,
    deadlineRuntime: runtime.runtime,
    execute: identity => {
      callbackCalls += 1;
      observedSignal = identity.signal;
      identity.signal.addEventListener('abort', () => { aborts += 1; }, { once: true });
      return callback.promise;
    },
  });
  const operation = owner.run({
    request: request(ledger.activeGrant.grantId),
    selectedDurationMs: 1_000,
  });
  await Promise.resolve();
  const snapshot = competingStore.getDurableExecutionSnapshot();
  const execution = snapshot.executionState.executions[0];
  const competingResult = competingStore.completeDurableExecution({
    expectedRevision: snapshot.revision,
    executionId: execution.executionId,
    cachedResult: {
      statusCode: 200,
      contentType: 'application/json',
      resultCode: 'owner.completed',
    },
  });
  assert.equal(competingResult.winner, 'SUCCEEDED');
  const durableRevision = competingStore.getMetadata().revision;
  const completionAttemptsAfterWinner = completionAttempts;

  runtime.setNowNs(1_000_000_000n);
  runtime.fireNext();
  await expectRejectedCode(operation, 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED');
  assert.equal(callbackCalls, 1);
  assert.equal(observedSignal.aborted, false);
  assert.equal(aborts, 0);
  assert.equal(unknownAttempts, 1);
  assert.equal(completionAttempts, completionAttemptsAfterWinner);
  assert.equal(ledger.store.getMetadata().revision, durableRevision);
  assert.equal(ledger.store.getRequest({
    grantId: ledger.activeGrant.grantId,
    requestId: 'request.owner.1',
  }).state, REQUEST_STATE.SUCCEEDED);

  const closing = owner.close();
  let closed = false;
  closing.then(() => { closed = true; });
  await Promise.resolve();
  assert.equal(closed, false);
  callback.resolve(callbackResult());
  await closing;
  assert.equal(closed, true);
  assert.equal(aborts, 0);
  assert.equal(unknownAttempts, 1);
  assert.equal(completionAttempts, completionAttemptsAfterWinner);
  assert.equal(ledger.store.getMetadata().revision, durableRevision);
});

test('deadline runtime handles early wakes, delayed control, chunking, and clock regression', async t => {
  await t.test('early wake reschedules and pre-target completion succeeds', async t => {
    const runtime = controlledDeadlineRuntime();
    const ledger = initializedLedger(t, { ledgerId: 'ledger.owner.timer.early' });
    const callback = deferred();
    const owner = createDurableServiceCreditExecutionOwner({
      store: ledger.store,
      deadlineRuntime: runtime.runtime,
      execute: () => callback.promise,
    });
    const operation = owner.run({
      request: request(ledger.activeGrant.grantId),
      selectedDurationMs: 1_000,
    });
    await Promise.resolve();
    assert.equal(runtime.nextDelayMs(), 1_000);
    runtime.setNowNs(500_000_000n);
    runtime.fireNext();
    assert.equal(runtime.nextDelayMs(), 500);
    runtime.setNowNs(999_000_000n);
    callback.resolve(callbackResult('owner.early'));
    assert.equal((await operation).status, 'SUCCEEDED');
    assert.equal(runtime.scheduledCount(), 0);
    await owner.close();
  });

  await t.test('delayed event-loop control at exact target invokes no callback', async t => {
    const ledger = initializedLedger(t, { ledgerId: 'ledger.owner.timer.delayed' });
    let reads = 0;
    let schedules = 0;
    let callbackCalls = 0;
    const owner = createDurableServiceCreditExecutionOwner({
      store: ledger.store,
      deadlineRuntime: {
        monotonicNowNs() {
          reads += 1;
          return reads === 1 ? 0n : 1_000_000_000n;
        },
        schedule() { schedules += 1; return Object.freeze({}); },
        cancel() {},
      },
      execute: () => { callbackCalls += 1; return callbackResult(); },
    });
    assert.deepEqual(await owner.run({
      request: request(ledger.activeGrant.grantId),
      selectedDurationMs: 1_000,
    }), { status: 'OUTCOME_UNKNOWN', cachedResult: null });
    assert.equal(reads, 2);
    assert.equal(schedules, 0);
    assert.equal(callbackCalls, 0);
    await owner.close();
  });

  await t.test('the final revision read can exhaust the deadline before the first wake', async t => {
    const clock = controlledDeadlineRuntime();
    const ledger = initializedLedger(t, {
      configuration: {
        testHooks: {
          afterCommit({ operation }) {
            if (operation === 'getDurableExecutionSnapshot' && clock.scheduledCount() === 1) {
              clock.setNowNs(1_000_000_000n);
            }
          },
        },
      },
    });
    let starts = 0;
    const openOwner = store => createDurableServiceCreditExecutionOwner({
      store,
      deadlineRuntime: clock.runtime,
      execute() { starts += 1; return callbackResult(); },
    });
    const owner = openOwner(ledger.store);
    const input = { request: request(ledger.activeGrant.grantId), selectedDurationMs: 1_000 };
    const unknown = { status: 'OUTCOME_UNKNOWN', cachedResult: null };
    assert.deepEqual(await owner.run(input), unknown);
    assert.equal(clock.scheduledCount(), 0);
    const before = ledger.store.getDurableExecutionSnapshot();
    assert.equal(before.executionState.executions[0].uncertaintyReason, 'DEADLINE_EXPIRED');
    await expectRejectedCode(owner.run(input), 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED');
    await owner.close();
    ledger.store.close();
    const reopened = ServiceCreditSqliteStore.openExisting(ledger.config);
    t.after(() => safeClose(reopened));
    const reader = openOwner(reopened);
    assert.deepEqual(await reader.run(input), unknown);
    await reader.close();
    assert.deepEqual(reopened.getDurableExecutionSnapshot(), before);
    assert.equal(starts, 0);
    const grantView = reopened.getGrant(ledger.activeGrant.grantId);
    assert.equal(grantView.heldUnits, 2);
    assert.equal(grantView.consumedUnits, 0);
  });

  await t.test('duplicate synchronous wakes are collapsed before callback start', async t => {
    const ledger = initializedLedger(t, { ledgerId: 'ledger.owner.timer.synchronous' });
    let nowNs = 0n;
    let schedules = 0;
    let cancels = 0;
    let callbackCalls = 0;
    const owner = createDurableServiceCreditExecutionOwner({
      store: ledger.store,
      deadlineRuntime: {
        monotonicNowNs: () => nowNs,
        schedule(wake) {
          schedules += 1;
          nowNs = 1_000_000_000n;
          wake();
          wake();
          return Object.freeze({});
        },
        cancel() { cancels += 1; },
      },
      execute: () => { callbackCalls += 1; return callbackResult(); },
    });
    assert.equal((await owner.run({
      request: request(ledger.activeGrant.grantId),
      selectedDurationMs: 1_000,
    })).status, 'OUTCOME_UNKNOWN');
    assert.equal(schedules, 1);
    assert.equal(cancels, 1);
    assert.equal(callbackCalls, 0);
    await owner.close();
  });

  await t.test('large safe duration is scheduled in bounded chunks', async t => {
    const selectedDurationMs = 3_000_000_000;
    const runtime = controlledDeadlineRuntime();
    const ledger = initializedLedger(t, {
      ledgerId: 'ledger.owner.timer.chunked',
      policy: { maxDurationMs: selectedDurationMs },
    });
    const callback = deferred();
    const owner = createDurableServiceCreditExecutionOwner({
      store: ledger.store,
      deadlineRuntime: runtime.runtime,
      execute: () => callback.promise,
    });
    const operation = owner.run({
      request: request(ledger.activeGrant.grantId),
      selectedDurationMs,
    });
    await Promise.resolve();
    assert.equal(runtime.nextDelayMs(), 2_147_483_646);
    callback.resolve(callbackResult('owner.chunked'));
    assert.equal((await operation).status, 'SUCCEEDED');
    assert.equal(runtime.scheduledCount(), 0);
    await owner.close();
  });

  await t.test('synchronous callback crossing the monotonic target cannot complete', async t => {
    const runtime = controlledDeadlineRuntime();
    const ledger = initializedLedger(t, { ledgerId: 'ledger.owner.timer.crossed' });
    let signal;
    const owner = createDurableServiceCreditExecutionOwner({
      store: ledger.store,
      deadlineRuntime: runtime.runtime,
      execute: identity => {
        signal = identity.signal;
        runtime.setNowNs(1_000_000_000n);
        return callbackResult('owner.crossed');
      },
    });
    assert.equal((await owner.run({
      request: request(ledger.activeGrant.grantId),
      selectedDurationMs: 1_000,
    })).status, 'OUTCOME_UNKNOWN');
    assert.equal(signal.aborted, true);
    assert.equal(runtime.scheduledCount(), 0);
    await owner.close();
  });

  await t.test('monotonic regression persists uncertainty and latches', async t => {
    const ledger = initializedLedger(t, { ledgerId: 'ledger.owner.timer.regression' });
    let reads = 0;
    let callbackCalls = 0;
    const owner = createDurableServiceCreditExecutionOwner({
      store: ledger.store,
      deadlineRuntime: {
        monotonicNowNs() { reads += 1; return reads === 1 ? 10n : 9n; },
        schedule() { return Object.freeze({}); },
        cancel() {},
      },
      execute: () => { callbackCalls += 1; return callbackResult(); },
    });
    await expectRejectedCode(owner.run({
      request: request(ledger.activeGrant.grantId),
      selectedDurationMs: 1_000,
    }), 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED');
    assert.equal(callbackCalls, 0);
    assert.equal(ledger.store.getRequest({
      grantId: ledger.activeGrant.grantId,
      requestId: 'request.owner.1',
    }).state, REQUEST_STATE.OUTCOME_UNKNOWN);
    await owner.close();
  });
});

test('deadline runtime control faults report no success and retain uncertain cleanup', async t => {
  for (const fault of ['schedule', 'cancel']) {
    await t.test(fault, async t => {
      const ledger = initializedLedger(t, { ledgerId: `ledger.owner.timer.${fault}` });
      let callbackCalls = 0;
      const owner = createDurableServiceCreditExecutionOwner({
        store: ledger.store,
        deadlineRuntime: {
          monotonicNowNs: () => 0n,
          schedule() {
            if (fault === 'schedule') throw new Error('private');
            return Object.freeze({});
          },
          cancel() {
            if (fault === 'cancel') throw new Error('private');
          },
        },
        execute: () => { callbackCalls += 1; return callbackResult(); },
      });
      await expectRejectedCode(owner.run({
        request: request(ledger.activeGrant.grantId),
        selectedDurationMs: 1_000,
      }), 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED');
      assert.equal(callbackCalls, fault === 'cancel' ? 1 : 0);
      assert.equal(ledger.store.getRequest({
        grantId: ledger.activeGrant.grantId,
        requestId: 'request.owner.1',
      }).state, REQUEST_STATE.OUTCOME_UNKNOWN);
      const closing = owner.close();
      let closed = false;
      closing.then(() => { closed = true; });
      await Promise.resolve();
      assert.equal(closed, false);
    });
  }
});

test('deadline abort context rejects same-owner and cross-owner reentry before effects', async t => {
  const firstLedger = initializedLedger(t, { ledgerId: 'ledger.owner.abort.1' });
  const secondLedger = initializedLedger(t, {
    directory: directoryFor(t),
    ledgerId: 'ledger.owner.abort.2',
  });
  const runtime = controlledDeadlineRuntime();
  const callback = deferred();
  const reentry = [];
  let firstOwner;
  const secondOwner = createDurableServiceCreditExecutionOwner({
    store: secondLedger.store,
    execute: () => callbackResult('owner.second'),
  });
  firstOwner = createDurableServiceCreditExecutionOwner({
    store: firstLedger.store,
    deadlineRuntime: runtime.runtime,
    execute: identity => {
      identity.signal.addEventListener('abort', () => {
        reentry.push(firstOwner.run({
          request: request(firstLedger.activeGrant.grantId, {
            requestId: 'request.abort.reentry',
          }),
          selectedDurationMs: 1,
        }));
        reentry.push(firstOwner.close());
        reentry.push(secondOwner.run({
          request: request(secondLedger.activeGrant.grantId),
          selectedDurationMs: 1,
        }));
        reentry.push(secondOwner.close());
      }, { once: true });
      return callback.promise;
    },
  });
  const operation = firstOwner.run({
    request: request(firstLedger.activeGrant.grantId),
    selectedDurationMs: 1_000,
  });
  await Promise.resolve();
  runtime.setNowNs(1_000_000_000n);
  runtime.fireNext();
  assert.equal((await operation).status, 'OUTCOME_UNKNOWN');
  assert.equal(reentry.length, 4);
  for (const rejected of reentry) {
    await expectRejectedCode(rejected, 'SERVICE_CREDIT_DURABLE_OWNER_CALLBACK_CONTEXT');
  }
  callback.resolve(callbackResult('owner.late'));
  await firstOwner.close();
  assert.equal((await secondOwner.run({
    request: request(secondLedger.activeGrant.grantId),
    selectedDurationMs: 1_000,
  })).status, 'SUCCEEDED');
  await secondOwner.close();
});

test('expired grant denial performs no callback and no automatic retry', async t => {
  let clock = NOW;
  let callbackCalls = 0;
  let prepareAttempts = 0;
  const ledger = initializedLedger(t, {
    grant: { expiresAt: NOW + 10 },
    configuration: {
      now: () => clock,
      testHooks: {
        beforeBegin({ operation }) {
          if (operation === 'prepareDurableExecution') prepareAttempts += 1;
        },
      },
    },
  });
  clock = NOW + 10;
  const owner = createDurableServiceCreditExecutionOwner({
    store: ledger.store,
    execute: () => { callbackCalls += 1; return callbackResult(); },
  });
  await expectRejectedCode(owner.run({
    request: request(ledger.activeGrant.grantId),
    selectedDurationMs: 1_000,
  }), 'SERVICE_CREDIT_DURABLE_OWNER_OPERATION_FAILED');
  assert.equal(prepareAttempts, 1);
  assert.equal(callbackCalls, 0);
  assert.equal(ledger.store.getRequest({
    grantId: ledger.activeGrant.grantId,
    requestId: 'request.owner.1',
  }), null);
  await owner.close();
});

test('close before run is exact, idempotent, and never closes the borrowed store', async t => {
  const ledger = initializedLedger(t);
  const owner = createDurableServiceCreditExecutionOwner({
    store: ledger.store,
    execute: () => callbackResult(),
  });
  await expectRejectedCode(
    owner.close('extra'),
    'SERVICE_CREDIT_DURABLE_OWNER_INVALID_INPUT',
  );
  const closing = owner.close();
  assert.equal(owner.close(), closing);
  await closing;
  await expectRejectedCode(owner.run({
    request: request(ledger.activeGrant.grantId),
    selectedDurationMs: 1_000,
  }), 'SERVICE_CREDIT_DURABLE_OWNER_CLOSED');
  assert.equal(ledger.store.getDurableExecutionSnapshot().executionState !== null, true);
});

test('callback loss modes converge through exactly one conservative unknown attempt', async t => {
  const cases = [
    ['synchronous throw', () => { throw new Error('private'); }],
    ['asynchronous rejection', async () => { throw new Error('private'); }],
    ['throwing then getter', () => Object.defineProperty({}, 'then', {
      get() { throw new Error('private'); },
    })],
    ['malformed result', () => ({ resultCode: '' })],
    ['accessor result', () => Object.defineProperty({}, 'resultCode', {
      enumerable: true,
      get() { throw new Error('private'); },
    })],
    ['proxied result', () => new Proxy({ resultCode: 'owner.proxy' }, {
      get() { throw new Error('private'); },
    })],
  ];
  for (const [name, execute] of cases) {
    await t.test(name, async t => {
      let unknownAttempts = 0;
      const ledger = initializedLedger(t, {
        ledgerId: `ledger.owner.loss.${name.replaceAll(' ', '.')}`,
        configuration: {
          testHooks: {
            beforeBegin({ operation }) {
              if (operation === 'markDurableExecutionUnknown') unknownAttempts += 1;
            },
          },
        },
      });
      const owner = createDurableServiceCreditExecutionOwner({ store: ledger.store, execute });
      const outcome = await owner.run({
        request: request(ledger.activeGrant.grantId),
        selectedDurationMs: 1_000,
      });
      assert.deepEqual(outcome, { status: 'OUTCOME_UNKNOWN', cachedResult: null });
      assert.equal(unknownAttempts, 1);
      assert.equal(ledger.store.getRequest({
        grantId: ledger.activeGrant.grantId,
        requestId: 'request.owner.1',
      }).state, REQUEST_STATE.OUTCOME_UNKNOWN);
      await owner.close();
    });
  }
});

test('owner never initializes or automatically recovers null, prepared, fenced, or unknown state', async t => {
  await t.test('null execution state', async t => {
    const directory = directoryFor(t);
    const store = ServiceCreditSqliteStore.create(configuration(directory));
    t.after(() => safeClose(store));
    const revision = store.getMetadata().revision;
    let calls = 0;
    const owner = createDurableServiceCreditExecutionOwner({
      store,
      execute: () => { calls += 1; return callbackResult(); },
    });
    assert.deepEqual(await owner.run({
      request: request('grant_missing'),
      selectedDurationMs: 1,
    }), { status: 'RECOVERY_REQUIRED', cachedResult: null });
    assert.equal(store.getMetadata().revision, revision);
    assert.equal(calls, 0);
    await owner.close();
  });

  for (const phase of ['PREPARED', 'MAY_HAVE_STARTED', 'OUTCOME_UNKNOWN']) {
    await t.test(phase, async t => {
      const ledger = initializedLedger(t, { ledgerId: `ledger.owner.reopen.${phase}` });
      const input = request(ledger.activeGrant.grantId);
      const prepared = directPrepare(ledger.store, ledger.initialized, input);
      let revision = prepared.revision;
      if (phase !== 'PREPARED') {
        const fenced = ledger.store.persistDurableExecutionFence({
          expectedRevision: revision,
          executionId: prepared.execution.executionId,
        });
        revision = fenced.revision;
        if (phase === 'OUTCOME_UNKNOWN') {
          revision = ledger.store.markDurableExecutionUnknown({
            expectedRevision: revision,
            executionId: prepared.execution.executionId,
            reason: 'LOST_CONTROL',
          }).revision;
        }
      }
      ledger.store.close();
      const reopened = ServiceCreditSqliteStore.openExisting(ledger.config);
      t.after(() => safeClose(reopened));
      const before = reopened.getDurableExecutionSnapshot();
      const requestKey = { grantId: ledger.activeGrant.grantId, requestId: input.requestId };
      const storedRequest = reopened.getRequest(requestKey);
      assert.equal(before.revision, revision);
      let calls = 0;
      const owner = createDurableServiceCreditExecutionOwner({
        store: reopened,
        execute: () => { calls += 1; return callbackResult(); },
      });
      const outcome = await owner.run({ request: input, selectedDurationMs: 1_000 });
      assert.equal(
        outcome.status,
        phase === 'OUTCOME_UNKNOWN' ? 'OUTCOME_UNKNOWN' : 'RECOVERY_REQUIRED',
      );
      const after = reopened.getDurableExecutionSnapshot();
      assert.equal(after.revision, revision);
      assert.deepEqual(after.executionState, before.executionState);
      assert.deepEqual(reopened.getRequest(requestKey), storedRequest);
      assert.equal(calls, 0);
      await owner.close();
    });
  }
});

test('a foreign revision after the first observation rejects the stale prepare without reserving', async t => {
  let competingStore;
  let armed = false;
  let competingRevision;
  let prepareAttempts = 0;
  let activeGrantId;
  const ledger = initializedLedger(t, {
    configuration: {
      testHooks: {
        beforeBegin({ operation }) {
          if (armed && operation === 'prepareDurableExecution') prepareAttempts += 1;
        },
        afterCommit({ operation }) {
          if (armed && competingRevision === undefined && operation === 'getDurableExecutionSnapshot') {
            competingStore.revokeGrant({ grantId: activeGrantId });
            competingRevision = competingStore.getMetadata().revision;
          }
        },
      },
    },
  });
  activeGrantId = ledger.activeGrant.grantId;
  competingStore = ServiceCreditSqliteStore.openExisting(ledger.config);
  t.after(() => safeClose(competingStore));
  let callbackCalls = 0;
  const owner = createDurableServiceCreditExecutionOwner({
    store: ledger.store,
    execute: () => { callbackCalls += 1; return callbackResult(); },
  });
  const input = { request: request(activeGrantId), selectedDurationMs: 1_000 };
  armed = true;
  assert.deepEqual(await owner.run(input), { status: 'STALE', cachedResult: null });
  armed = false;
  assert.equal(competingRevision, ledger.initialized.revision + 1);
  assert.equal(prepareAttempts, 1);
  assert.equal(ledger.store.getMetadata().revision, competingRevision);
  assert.deepEqual(ledger.store.getDurableExecutionSnapshot().executionState.executions, []);
  assert.equal(callbackCalls, 0);
  assert.equal(ledger.store.getRequest({
    grantId: ledger.activeGrant.grantId,
    requestId: 'request.owner.1',
  }), null);
  await owner.close();
});

test('post-callback contention preserves the foreign terminal record and retires the runtime', async t => {
  for (const winner of ['SUCCEEDED_MATCH', 'SUCCEEDED_MISMATCH', 'OUTCOME_UNKNOWN']) {
    await t.test(winner, async t => {
      const ledger = initializedLedger(t, { ledgerId: `ledger.owner.winner.${winner}` });
      const competingStore = ServiceCreditSqliteStore.openExisting(ledger.config);
      t.after(() => safeClose(competingStore));
      let calls = 0;
      let aborts = 0;
      let winnerSnapshot;
      let winnerRequest;
      const requestKey = { grantId: ledger.activeGrant.grantId, requestId: 'request.owner.1' };
      const execute = identity => ({
        then(resolve) {
          calls += 1;
          identity.signal.addEventListener('abort', () => { aborts += 1; }, { once: true });
          const snapshot = competingStore.getDurableExecutionSnapshot();
          const execution = snapshot.executionState.executions[0];
          if (winner !== 'OUTCOME_UNKNOWN') {
            competingStore.completeDurableExecution({
              expectedRevision: snapshot.revision,
              executionId: execution.executionId,
              cachedResult: {
                statusCode: 200,
                contentType: 'application/json',
                resultCode: winner === 'SUCCEEDED_MATCH'
                  ? 'owner.completed'
                  : 'owner.competing',
              },
            });
          } else {
            competingStore.markDurableExecutionUnknown({
              expectedRevision: snapshot.revision,
              executionId: execution.executionId,
              reason: 'LOST_CONTROL',
            });
          }
          winnerSnapshot = competingStore.getDurableExecutionSnapshot();
          winnerRequest = competingStore.getRequest(requestKey);
          resolve(callbackResult());
        },
      });
      const owner = createDurableServiceCreditExecutionOwner({ store: ledger.store, execute });
      const input = {
        request: request(ledger.activeGrant.grantId),
        selectedDurationMs: 1_000,
      };
      await expectRejectedCode(owner.run(input), 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED');
      await expectRejectedCode(owner.run(input), 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED');
      const terminalStatus = winner === 'OUTCOME_UNKNOWN' ? REQUEST_STATE.OUTCOME_UNKNOWN : REQUEST_STATE.SUCCEEDED;
      assert.equal(winnerSnapshot.executionState.executions[0].terminalClassification, terminalStatus);
      assert.equal(winnerRequest.state, terminalStatus);
      if (terminalStatus === REQUEST_STATE.SUCCEEDED) {
        assert.equal(winnerRequest.cachedResult.resultCode,
          winner === 'SUCCEEDED_MATCH' ? 'owner.completed' : 'owner.competing');
      } else {
        assert.equal(winnerRequest.cachedResult, null);
      }
      assert.deepEqual(ledger.store.getDurableExecutionSnapshot(), winnerSnapshot);
      assert.deepEqual(ledger.store.getRequest(requestKey), winnerRequest);
      assert.equal(calls, 1);
      assert.equal(aborts, 0);
      await owner.close();
    });
  }
});

test('same-owner overlap is rejected before store effects while close waits for terminal persistence', async t => {
  const ledger = initializedLedger(t);
  const gate = deferred();
  let callbackCalls = 0;
  const owner = createDurableServiceCreditExecutionOwner({
    store: ledger.store,
    execute: async () => {
      callbackCalls += 1;
      await gate.promise;
      return callbackResult();
    },
  });
  const input = { request: request(ledger.activeGrant.grantId), selectedDurationMs: 1_000 };
  const first = owner.run(input);
  const revision = ledger.store.getMetadata().revision;
  await expectRejectedCode(owner.run({
    request: request(ledger.activeGrant.grantId, { requestId: 'request.owner.2' }),
    selectedDurationMs: 1_000,
  }), 'SERVICE_CREDIT_DURABLE_OWNER_BUSY');
  assert.equal(ledger.store.getMetadata().revision, revision);
  assert.equal(callbackCalls, 1);
  const close = owner.close();
  let closed = false;
  close.then(() => { closed = true; });
  await Promise.resolve();
  assert.equal(closed, false);
  await expectRejectedCode(owner.run(input), 'SERVICE_CREDIT_DURABLE_OWNER_CLOSED');
  gate.resolve();
  assert.equal((await first).status, 'SUCCEEDED');
  await close;
  assert.equal(closed, true);
});

test('callback-context run and close fail promptly across owners without changing lifecycle', async t => {
  const firstLedger = initializedLedger(t, { ledgerId: 'ledger.owner.context.1' });
  const secondLedger = initializedLedger(t, {
    directory: directoryFor(t),
    ledgerId: 'ledger.owner.context.2',
  });
  let firstOwner;
  const secondOwner = createDurableServiceCreditExecutionOwner({
    store: secondLedger.store,
    execute: () => callbackResult('owner.second'),
  });
  firstOwner = createDurableServiceCreditExecutionOwner({
    store: firstLedger.store,
    execute: async () => {
      await expectRejectedCode(
        firstOwner.run({
          request: request(firstLedger.activeGrant.grantId, {
            requestId: 'request.reentrant',
          }),
          selectedDurationMs: 1,
        }),
        'SERVICE_CREDIT_DURABLE_OWNER_CALLBACK_CONTEXT',
      );
      await expectRejectedCode(
        firstOwner.close(),
        'SERVICE_CREDIT_DURABLE_OWNER_CALLBACK_CONTEXT',
      );
      await expectRejectedCode(
        secondOwner.run({
          request: request(secondLedger.activeGrant.grantId),
          selectedDurationMs: 1,
        }),
        'SERVICE_CREDIT_DURABLE_OWNER_CALLBACK_CONTEXT',
      );
      await expectRejectedCode(
        secondOwner.close(),
        'SERVICE_CREDIT_DURABLE_OWNER_CALLBACK_CONTEXT',
      );
      return callbackResult();
    },
  });
  assert.equal((await firstOwner.run({
    request: request(firstLedger.activeGrant.grantId),
    selectedDurationMs: 1_000,
  })).status, 'SUCCEEDED');
  assert.equal((await secondOwner.run({
    request: request(secondLedger.activeGrant.grantId),
    selectedDurationMs: 1_000,
  })).status, 'SUCCEEDED');
  await firstOwner.close();
  await secondOwner.close();
});

test('two cooperating SQLite handles start at most one callback and never coalesce', async t => {
  const ledger = initializedLedger(t);
  const secondStore = ServiceCreditSqliteStore.openExisting(ledger.config);
  t.after(() => safeClose(secondStore));
  let callbackCalls = 0;
  const firstOwner = createDurableServiceCreditExecutionOwner({
    store: ledger.store,
    execute: () => { callbackCalls += 1; return callbackResult(); },
  });
  const secondOwner = createDurableServiceCreditExecutionOwner({
    store: secondStore,
    execute: () => { callbackCalls += 1; return callbackResult(); },
  });
  const input = { request: request(ledger.activeGrant.grantId), selectedDurationMs: 1_000 };
  const outcomes = await Promise.all([firstOwner.run(input), secondOwner.run(input)]);
  assert.equal(outcomes.filter(value => value.status === 'SUCCEEDED').length, 1);
  assert.equal(outcomes.filter(value => value.status === 'RECOVERY_REQUIRED').length, 1);
  assert.equal(callbackCalls, 1);
  await firstOwner.close();
  await secondOwner.close();
});

test('commit-boundary ambiguity never reports success or retries and latches the owner', async t => {
  for (const target of [
    'prepareDurableExecution',
    'persistDurableExecutionFence',
    'completeDurableExecution',
  ]) {
    await t.test(target, async t => {
      let armed = false;
      let callbackCalls = 0;
      let targetAttempts = 0;
      const ledger = initializedLedger(t, {
        ledgerId: `ledger.owner.ambiguity.${target}`,
        configuration: {
          testHooks: {
            afterCommit({ operation }) {
              if (armed && operation === target) {
                targetAttempts += 1;
                throw new Error('private');
              }
            },
          },
        },
      });
      const owner = createDurableServiceCreditExecutionOwner({
        store: ledger.store,
        execute: () => { callbackCalls += 1; return callbackResult(); },
      });
      armed = true;
      await expectRejectedCode(owner.run({
        request: request(ledger.activeGrant.grantId),
        selectedDurationMs: 1_000,
      }), 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED');
      armed = false;
      assert.equal(targetAttempts, 1);
      assert.equal(callbackCalls, target === 'completeDurableExecution' ? 1 : 0);
      await expectRejectedCode(owner.run({
        request: request(ledger.activeGrant.grantId),
        selectedDurationMs: 1_000,
      }), 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED');
      await owner.close();
      const reopened = ServiceCreditSqliteStore.openExisting(ledger.config);
      t.after(() => safeClose(reopened));
      const execution = reopened.getDurableExecutionSnapshot().executionState.executions[0];
      assert.equal(
        execution.fencePhase,
        target === 'prepareDurableExecution' ? 'PREPARED' : 'MAY_HAVE_STARTED',
      );
      assert.equal(
        execution.terminalClassification,
        target === 'completeDurableExecution' ? 'SUCCEEDED' : 'NONE',
      );
    });
  }
});

test('unknown-transition commit boundaries make one attempt and remain conservative', async t => {
  for (const boundary of ['beforeCommit', 'afterCommit']) {
    await t.test(boundary, async t => {
      let armed = false;
      let callbackCalls = 0;
      let unknownAttempts = 0;
      const hook = ({ operation }) => {
        if (armed && operation === 'markDurableExecutionUnknown') {
          unknownAttempts += 1;
          throw new Error('private');
        }
      };
      const ledger = initializedLedger(t, {
        ledgerId: `ledger.owner.unknown.${boundary}`,
        configuration: {
          testHooks: { [boundary]: hook },
        },
      });
      const owner = createDurableServiceCreditExecutionOwner({
        store: ledger.store,
        execute: () => {
          callbackCalls += 1;
          throw new Error('private');
        },
      });
      armed = true;
      await expectRejectedCode(owner.run({
        request: request(ledger.activeGrant.grantId),
        selectedDurationMs: 1_000,
      }), 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED');
      armed = false;
      assert.equal(callbackCalls, 1);
      assert.equal(unknownAttempts, 1);
      await expectRejectedCode(owner.run({
        request: request(ledger.activeGrant.grantId),
        selectedDurationMs: 1_000,
      }), 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED');
      await owner.close();

      const reopened = ServiceCreditSqliteStore.openExisting(ledger.config);
      t.after(() => safeClose(reopened));
      const execution = reopened.getDurableExecutionSnapshot().executionState.executions[0];
      assert.equal(execution.fencePhase, 'MAY_HAVE_STARTED');
      assert.equal(
        execution.terminalClassification,
        boundary === 'afterCommit' ? 'OUTCOME_UNKNOWN' : 'NONE',
      );
      assert.equal(reopened.getRequest({
        grantId: ledger.activeGrant.grantId,
        requestId: 'request.owner.1',
      }).state, boundary === 'afterCommit'
        ? REQUEST_STATE.OUTCOME_UNKNOWN
        : REQUEST_STATE.EXECUTING);
    });
  }
});

test('before-commit failure invokes no callback and owner remains fail-closed', async t => {
  let armed = false;
  let attempts = 0;
  let callbackCalls = 0;
  let ownershipClaims = 0;
  const ledger = initializedLedger(t, {
    configuration: {
      testHooks: {
        afterCommit({ operation, changed }) {
          if (armed && changed && operation === 'claimDurableExecutionOwnership') ownershipClaims += 1;
        },
        beforeCommit({ operation }) {
          if (armed && operation === 'prepareDurableExecution') {
            attempts += 1;
            throw new Error('private');
          }
        },
      },
    },
  });
  const before = ledger.store.load();
  const beforeExecution = ledger.store.getDurableExecutionSnapshot().executionState;
  const owner = createDurableServiceCreditExecutionOwner({
    store: ledger.store,
    execute: () => { callbackCalls += 1; return callbackResult(); },
  });
  armed = true;
  await expectRejectedCode(owner.run({
    request: request(ledger.activeGrant.grantId),
    selectedDurationMs: 1_000,
  }), 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED');
  armed = false;
  assert.equal(ownershipClaims, 0);
  assert.equal(attempts, 1);
  assert.equal(callbackCalls, 0);
  const after = ledger.store.load();
  assert.equal(after.revision, before.revision);
  assert.deepEqual(after.state, before.state);
  assert.deepEqual(ledger.store.getDurableExecutionSnapshot(), {
    revision: after.revision,
    executionState: beforeExecution,
  });
  await owner.close();
});

test('failure after callback settlement but before completion commit reports no success', async t => {
  let armed = false;
  let completionAttempts = 0;
  let callbackCalls = 0;
  const ledger = initializedLedger(t, {
    configuration: {
      testHooks: {
        beforeCommit({ operation }) {
          if (armed && operation === 'completeDurableExecution') {
            completionAttempts += 1;
            throw new Error('private');
          }
        },
      },
    },
  });
  const owner = createDurableServiceCreditExecutionOwner({
    store: ledger.store,
    execute: () => { callbackCalls += 1; return callbackResult(); },
  });
  armed = true;
  await expectRejectedCode(owner.run({
    request: request(ledger.activeGrant.grantId),
    selectedDurationMs: 1_000,
  }), 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED');
  armed = false;
  assert.equal(callbackCalls, 1);
  assert.equal(completionAttempts, 1);
  assert.equal(ledger.store.getRequest({
    grantId: ledger.activeGrant.grantId,
    requestId: 'request.owner.1',
  }).state, REQUEST_STATE.EXECUTING);
  await owner.close();
});

test('an ignored abort can return unknown while a never-settling callback keeps close pending', async t => {
  const ledger = initializedLedger(t);
  const runtime = controlledDeadlineRuntime();
  const never = new Promise(() => {});
  let signal;
  const owner = createDurableServiceCreditExecutionOwner({
    store: ledger.store,
    deadlineRuntime: runtime.runtime,
    execute: identity => {
      signal = identity.signal;
      return never;
    },
  });
  const run = owner.run({
    request: request(ledger.activeGrant.grantId),
    selectedDurationMs: 1_000,
  });
  await Promise.resolve();
  const close = owner.close();
  let closeSettled = false;
  close.then(() => { closeSettled = true; }, () => { closeSettled = true; });
  runtime.setNowNs(1_000_000_000n);
  runtime.fireNext();
  assert.deepEqual(await run, { status: 'OUTCOME_UNKNOWN', cachedResult: null });
  assert.equal(signal.aborted, true);
  await Promise.resolve();
  assert.equal(closeSettled, false);
  assert.equal(ledger.store.getRequest({
    grantId: ledger.activeGrant.grantId,
    requestId: 'request.owner.1',
  }).state, REQUEST_STATE.OUTCOME_UNKNOWN);
});

test('captured exercised intrinsics and inherited setters survive bounded poisoning', async t => {
  const secondLedger = initializedLedger(t, {
    directory: directoryFor(t),
    ledgerId: 'ledger.owner.poison.second',
  });
  let poisonCalls = 0;
  let inheritedSetterCalls = 0;
  const poison = () => {
    poisonCalls += 1;
    throw new Error('poison');
  };
  const poisonedMethods = [
    [Reflect, 'apply'],
    [Reflect, 'getOwnPropertyDescriptor'],
    [Reflect, 'getPrototypeOf'],
    [Reflect, 'ownKeys'],
    [RegExp.prototype, 'exec'],
    [String.prototype, 'includes'],
    [WeakSet.prototype, 'has'],
    [WeakSet.prototype, 'add'],
  ];
  const originalMethodDescriptors = poisonedMethods.map(([target, name]) => (
    [target, name, TEST_GET_OWN_PROPERTY_DESCRIPTOR(target, name)]
  ));
  const inheritedKeys = [
    'request',
    'selectedDurationMs',
    'status',
    'cachedResult',
    'executionId',
    'signal',
  ];
  const originalInheritedDescriptors = inheritedKeys.map(name => (
    [name, TEST_GET_OWN_PROPERTY_DESCRIPTOR(Object.prototype, name)]
  ));
  let secondOwner;
  let invalidOperation;
  try {
    for (const [target, name] of poisonedMethods) {
      TEST_DEFINE_PROPERTY(target, name, {
        value: poison,
        configurable: true,
        writable: true,
      });
    }
    for (const name of inheritedKeys) {
      TEST_DEFINE_PROPERTY(Object.prototype, name, {
        set() { inheritedSetterCalls += 1; },
        configurable: true,
      });
    }
    secondOwner = createDurableServiceCreditExecutionOwner({
      store: secondLedger.store,
      execute: () => callbackResult('owner.second'),
    });
    invalidOperation = secondOwner.run({
      request: request(secondLedger.activeGrant.grantId, { maxCostUnits: 0 }),
      selectedDurationMs: 1_000,
    });
  } finally {
    for (const [target, name, descriptor] of originalMethodDescriptors) {
      TEST_DEFINE_PROPERTY(target, name, descriptor);
    }
    for (const [name, descriptor] of originalInheritedDescriptors) {
      if (descriptor === undefined) TEST_DELETE_PROPERTY(Object.prototype, name);
      else TEST_DEFINE_PROPERTY(Object.prototype, name, descriptor);
    }
  }
  await expectRejectedCode(
    invalidOperation,
    'SERVICE_CREDIT_DURABLE_OWNER_INVALID_INPUT',
  );
  assert.equal(poisonCalls, 0);
  assert.equal(inheritedSetterCalls, 0);

  const asyncCases = [
    ['Promise', globalThis, 'Promise'],
    ['AsyncLocalStorage.run', AsyncLocalStorage.prototype, 'run'],
    ['AsyncLocalStorage.getStore', AsyncLocalStorage.prototype, 'getStore'],
    [
      'captured store snapshot method',
      ServiceCreditSqliteStore.prototype,
      'getDurableExecutionSnapshot',
    ],
  ];
  for (let index = 0; index < asyncCases.length; index += 1) {
    const [label, target, name] = asyncCases[index];
    await t.test(label, async t => {
      const ledger = initializedLedger(t, {
        directory: directoryFor(t),
        ledgerId: `ledger.owner.poison.async.${index}`,
      });
      let callbackCalls = 0;
      const owner = createDurableServiceCreditExecutionOwner({
        store: ledger.store,
        execute: () => { callbackCalls += 1; return callbackResult(); },
      });
      const descriptor = TEST_GET_OWN_PROPERTY_DESCRIPTOR(target, name);
      let successfulOperation;
      try {
        TEST_DEFINE_PROPERTY(target, name, {
          value: name === 'Promise'
            ? class PoisonPromise {
              constructor() { poisonCalls += 1; throw new Error('poison'); }
              static resolve() { poisonCalls += 1; throw new Error('poison'); }
            }
            : poison,
          configurable: true,
          writable: true,
        });
        successfulOperation = owner.run({
          request: request(ledger.activeGrant.grantId),
          selectedDurationMs: 1_000,
        });
      } finally {
        TEST_DEFINE_PROPERTY(target, name, descriptor);
      }
      assert.equal((await successfulOperation).status, 'SUCCEEDED');
      assert.equal(callbackCalls, 1);
      await owner.close();
    });
  }

  await t.test('captured abort constructor and prototype operations', async t => {
    const ledger = initializedLedger(t, {
      directory: directoryFor(t),
      ledgerId: 'ledger.owner.poison.abort',
    });
    const runtime = controlledDeadlineRuntime();
    const callback = deferred();
    let signal;
    const owner = createDurableServiceCreditExecutionOwner({
      store: ledger.store,
      deadlineRuntime: runtime.runtime,
      execute: identity => {
        signal = identity.signal;
        return callback.promise;
      },
    });
    const controllerDescriptor = TEST_GET_OWN_PROPERTY_DESCRIPTOR(globalThis, 'AbortController');
    const abortDescriptor = TEST_GET_OWN_PROPERTY_DESCRIPTOR(AbortController.prototype, 'abort');
    const signalDescriptor = TEST_GET_OWN_PROPERTY_DESCRIPTOR(AbortController.prototype, 'signal');
    let operation;
    try {
      TEST_DEFINE_PROPERTY(globalThis, 'AbortController', {
        ...controllerDescriptor,
        value: poison,
      });
      TEST_DEFINE_PROPERTY(controllerDescriptor.value.prototype, 'abort', {
        ...abortDescriptor,
        value: poison,
      });
      TEST_DEFINE_PROPERTY(controllerDescriptor.value.prototype, 'signal', {
        configurable: true,
        get: poison,
      });
      operation = owner.run({
        request: request(ledger.activeGrant.grantId),
        selectedDurationMs: 1_000,
      });
      await Promise.resolve();
      runtime.setNowNs(1_000_000_000n);
      runtime.fireNext();
    } finally {
      TEST_DEFINE_PROPERTY(globalThis, 'AbortController', controllerDescriptor);
      TEST_DEFINE_PROPERTY(controllerDescriptor.value.prototype, 'abort', abortDescriptor);
      TEST_DEFINE_PROPERTY(controllerDescriptor.value.prototype, 'signal', signalDescriptor);
    }
    assert.equal((await operation).status, 'OUTCOME_UNKNOWN');
    assert.equal(signal.aborted, true);
    callback.resolve(callbackResult('owner.late'));
    await owner.close();
  });
  assert.equal(poisonCalls, 0);
  await secondOwner.close();
});

const EXECUTION_CUTPOINT_SOURCE = String.raw`
  import { writeSync } from 'node:fs';
  import { ServiceCreditSqliteStore } from './src/service-credit-sqlite-store.js';
  import { createDurableServiceCreditExecutionOwner } from './src/service-credit-durable-execution-owner.js';
  const pause = new Int32Array(new SharedArrayBuffer(4));
  process.once('message', message => {
    let callbackCalls = 0;
    function stopAtCutpoint() {
      const marker = JSON.stringify({ cutpoint: message.cutpoint, callbackCalls }) + '\n';
      if (writeSync(3, marker) !== Buffer.byteLength(marker)) process.exit(2);
      // Stay inside the selected callback or post-COMMIT hook until the parent
      // has observed the marker and stopped this owned execution process.
      Atomics.wait(pause, 0, 0, 10000);
      process.exit(3);
    }
    const store = ServiceCreditSqliteStore.openExisting({
      databasePath: message.databasePath,
      allowedRoot: message.allowedRoot,
      busyTimeoutMs: 10000,
      now: () => message.now,
      deriveCost: () => message.cost,
      testHooks: {
        afterCommit({ operation, changed }) {
          if (changed && (
            (message.cutpoint === 'prepare-committed' && operation === 'prepareDurableExecution')
            || (message.cutpoint === 'fence-committed' && operation === 'persistDurableExecutionFence')
            || (message.cutpoint === 'completion-committed' && operation === 'completeDurableExecution')
          )) {
            stopAtCutpoint();
          }
        },
      },
    });
    const owner = createDurableServiceCreditExecutionOwner({
      store,
      deadlineRuntime: {
        monotonicNowNs: () => 0n,
        schedule: () => Object.freeze({}),
        cancel: () => undefined,
      },
      execute: () => {
        callbackCalls++;
        if (message.cutpoint === 'callback-started') stopAtCutpoint();
        return { resultCode: 'owner.committed-before-stop' };
      },
    });
    // Completing normally or refusing without the expected boundary is a test failure.
    owner.run(message.input).then(() => process.exit(4), () => process.exit(4));
  });
`;

function interruptOwnedExecution(config, input, cutpoint, signal) {
  assert.ok(['prepare-committed', 'fence-committed', 'callback-started', 'completion-committed'].includes(cutpoint));
  signal.throwIfAborted();
  return new Promise((resolveCrash, rejectCrash) => {
    const child = spawn(process.execPath, [
      '--input-type=module',
      '--eval',
      EXECUTION_CUTPOINT_SOURCE,
    ], {
      cwd: new URL('..', import.meta.url),
      stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'ipc'],
    });
    const callbackCalls = cutpoint === 'callback-started' || cutpoint === 'completion-committed' ? 1 : 0;
    const expected = JSON.stringify({ cutpoint, callbackCalls }) + '\n';
    let received = '', stopped = false, failure = null;
    const timer = setTimeout(() => fail(new Error('execution cutpoint timeout')), 15_000);
    const onAbort = () => fail(new Error('execution cutpoint cancelled'));
    signal.addEventListener('abort', onAbort, { once: true });
    function stop() {
      if (stopped || child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
      stopped = true;
      if (!child.kill('SIGKILL')) fail(new Error('execution cutpoint stop refused'));
    }
    function fail(error) {
      if (failure === null) failure = error;
      stop();
    }
    child.on('error', fail);
    child.stdio[3].on('error', fail);
    child.stdio[3].on('data', chunk => {
      if (failure !== null) return;
      if (received.length + chunk.length > expected.length) return fail(new Error('oversized execution cutpoint marker'));
      received += chunk.toString('utf8');
      if (!expected.startsWith(received)) return fail(new Error('wrong execution cutpoint marker'));
      if (received === expected) stop();
    });
    child.once('close', (code, exitSignal) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      if (failure !== null) rejectCrash(failure);
      else if (received === expected && stopped && code === null && exitSignal === 'SIGKILL') resolveCrash();
      else rejectCrash(new Error('execution child did not stop at the selected cutpoint'));
    });
    child.send({
      databasePath: config.databasePath,
      allowedRoot: config.allowedRoot,
      now: NOW,
      cost: 2,
      input, cutpoint,
    }, error => { if (error) fail(error); });
  });
}

for (const [cutpoint, phase, classification, requestState, available, held] of [
  ['prepare-committed', 'PREPARED', 'NOT_INVOKED', REQUEST_STATE.FAILED_RELEASED, 100, 0],
  ['fence-committed', 'MAY_HAVE_STARTED', 'OUTCOME_UNKNOWN', REQUEST_STATE.OUTCOME_UNKNOWN, 98, 2],
  ['callback-started', 'MAY_HAVE_STARTED', 'OUTCOME_UNKNOWN', REQUEST_STATE.OUTCOME_UNKNOWN, 98, 2],
]) {
  test(`process death at ${cutpoint} preserves the original through restart recovery`, async t => {
    const ledger = initializedLedger(t);
    ledger.store.close();
    const grantId = ledger.activeGrant.grantId;
    const original = { request: request(grantId), selectedDurationMs: 1_000 };
    const key = { grantId, requestId: original.request.requestId };
    await interruptOwnedExecution(ledger.config, original, cutpoint, t.signal);

    const reopened = ServiceCreditSqliteStore.openExisting(ledger.config);
    t.after(() => safeClose(reopened));
    const before = reopened.getDurableExecutionSnapshot();
    assert.equal(before.executionState.executions.length, 1);
    const interrupted = before.executionState.executions[0];
    assert.equal(interrupted.fencePhase, phase);
    assert.equal(interrupted.terminalClassification, 'NONE');
    const { requestDigest, costUnits, ...retainedInput } = interrupted.request;
    assert.deepEqual(retainedInput, original.request);
    const reserved = reopened.getRequest(key);
    assert.equal(reserved.state, REQUEST_STATE.EXECUTING);
    assert.equal(reserved.requestDigest, requestDigest);
    assert.equal(costUnits, 2);
    const priorGrant = reopened.getGrant(grantId);
    assert.deepEqual([priorGrant.availableUnits, priorGrant.heldUnits, priorGrant.consumedUnits], [98, 2, 0]);

    let replayCalls = 0;
    const reader = createDurableServiceCreditExecutionOwner({
      store: reopened,
      execute: () => { replayCalls += 1; return callbackResult('unexpected.repeat'); },
    });
    try {
      const beforeRecovery = reopened.load();
      assert.deepEqual(await reader.run(original), { status: 'RECOVERY_REQUIRED', cachedResult: null });
      assert.deepEqual(reopened.load(), beforeRecovery);
      assert.deepEqual(reopened.getDurableExecutionSnapshot(), before);

      const recovered = reopened.recoverDurableExecutionsAfterRestart({ expectedRevision: before.revision });
      assert.equal(recovered.disposition, 'APPLIED');
      assert.equal(recovered.noInvocationCount, phase === 'PREPARED' ? 1 : 0);
      assert.equal(recovered.outcomeUnknownCount, phase === 'MAY_HAVE_STARTED' ? 1 : 0);
      assert.equal(recovered.executionState.executions.length, 1);
      const terminal = recovered.executionState.executions[0];
      assert.equal(terminal.executionId, interrupted.executionId);
      assert.deepEqual(terminal.request, interrupted.request);
      assert.equal(terminal.terminalClassification, classification);
      assert.equal(reopened.getRequest(key).state, requestState);
      const grant = reopened.getGrant(grantId);
      assert.deepEqual([grant.availableUnits, grant.heldUnits, grant.consumedUnits], [available, held, 0]);

      const afterRecovery = reopened.load();
      const after = reopened.getDurableExecutionSnapshot();
      assert.equal(after.revision, before.revision + 1);
      const repeated = reopened.recoverDurableExecutionsAfterRestart({ expectedRevision: before.revision });
      assert.equal(repeated.disposition, 'STALE');
      assert.equal(repeated.revision, after.revision);
      assert.equal(repeated.noInvocationCount, 0);
      assert.equal(repeated.outcomeUnknownCount, 0);
      const current = reopened.recoverDurableExecutionsAfterRestart({ expectedRevision: after.revision });
      assert.equal(current.disposition, 'UNCHANGED');
      assert.equal(current.revision, after.revision);
      assert.deepEqual(reopened.load(), afterRecovery);
      assert.deepEqual(reopened.getDurableExecutionSnapshot(), after);

      assert.deepEqual(await reader.run(original), { status: classification, cachedResult: null });
      assert.equal(replayCalls, 0);
      assert.deepEqual(reopened.load(), afterRecovery);
      assert.deepEqual(reopened.getDurableExecutionSnapshot(), after);
    } finally {
      await reader.close();
    }
  });
}

test('process death after durable completion reopens the exact original without a second debit', async t => {
  const ledger = initializedLedger(t);
  ledger.store.close();
  const grantId = ledger.activeGrant.grantId;
  const original = { request: request(grantId), selectedDurationMs: 1_000 };
  const key = { grantId, requestId: original.request.requestId };
  await interruptOwnedExecution(ledger.config, original, 'completion-committed', t.signal);

  const reopened = ServiceCreditSqliteStore.openExisting(ledger.config);
  t.after(() => safeClose(reopened));
  const prior = reopened.load(), committed = reopened.getDurableExecutionSnapshot();
  const expected = { statusCode: 200, contentType: 'application/json', resultCode: 'owner.committed-before-stop' };
  assert.equal(committed.revision, ledger.initialized.revision + 3);
  assert.equal(committed.executionState.executions.length, 1);
  assert.equal(committed.executionState.executions[0].terminalClassification, 'SUCCEEDED');
  assert.equal(reopened.getRequest(key).state, REQUEST_STATE.SUCCEEDED);
  assert.deepEqual(reopened.getRequest(key).cachedResult, expected);
  const grantView = reopened.getGrant(grantId);
  assert.deepEqual([grantView.availableUnits, grantView.heldUnits, grantView.consumedUnits], [98, 0, 2]);

  const recovery = reopened.recoverDurableExecutionsAfterRestart({ expectedRevision: committed.revision });
  assert.equal(recovery.disposition, 'UNCHANGED');
  assert.equal(recovery.revision, committed.revision);
  assert.deepEqual(reopened.load(), prior);
  assert.deepEqual(reopened.getDurableExecutionSnapshot(), committed);

  let replayCalls = 0;
  const reader = createDurableServiceCreditExecutionOwner({
    store: reopened,
    execute: () => { replayCalls++; return callbackResult('unexpected.repeat'); },
  });
  try {
    assert.deepEqual(await reader.run(original), { status: 'CACHED_SUCCESS', cachedResult: expected });
    assert.equal(replayCalls, 0);
    assert.deepEqual(reopened.load(), prior);
    assert.deepEqual(reopened.getDurableExecutionSnapshot(), committed);
  } finally {
    await reader.close();
  }
});

const PROCESS_RACE_SOURCE = String.raw`
  import { existsSync, writeFileSync } from 'node:fs';
  import { ServiceCreditSqliteStore } from './src/service-credit-sqlite-store.js';
  import { createDurableServiceCreditExecutionOwner } from './src/service-credit-durable-execution-owner.js';
  const pause = new Int32Array(new SharedArrayBuffer(4));
  let store;
  let owner;
  let input;
  let callbackCalls = 0;
  let snapshotBarrierPassed = false;
  process.on('message', async message => {
    if (message.type === 'initialize') {
      let firstSnapshot = true;
      store = ServiceCreditSqliteStore.openExisting({
        databasePath: message.databasePath,
        allowedRoot: message.allowedRoot,
        busyTimeoutMs: 10000,
        now: () => message.now,
        deriveCost: () => message.cost,
        testHooks: {
          afterCommit({ operation }) {
            if (operation !== 'getDurableExecutionSnapshot' || !firstSnapshot) return;
            firstSnapshot = false;
            // The snapshot transaction released its lock. Both owners must
            // observe the same revision before either can try to prepare.
            writeFileSync(message.marker, '', { flag: 'wx', mode: 0o600 });
            const deadline = process.hrtime.bigint() + 10_000_000_000n;
            while (!existsSync(message.peerMarker)) {
              if (process.hrtime.bigint() >= deadline) throw new Error('snapshot barrier timeout');
              Atomics.wait(pause, 0, 0, 10);
            }
            snapshotBarrierPassed = true;
          },
        },
      });
      owner = createDurableServiceCreditExecutionOwner({
        store,
        deadlineRuntime: {
          monotonicNowNs: () => 0n,
          schedule: () => Object.freeze({}),
          cancel: () => undefined,
        },
        execute: () => {
          callbackCalls += 1;
          return { resultCode: message.resultCode };
        },
      });
      input = message.input;
      process.send({ type: 'ready' });
      return;
    }
    if (message.type !== 'go') return;
    let outcome;
    try {
      outcome = await owner.run(input);
    } catch (error) {
      const code = typeof error?.code === 'string' && /^[A-Z_]{1,100}$/.test(error.code)
        ? error.code : 'UNCLASSIFIED';
      outcome = { status: 'REJECTED', cachedResult: null, code };
    }
    await owner.close();
    store.close();
    process.send({ type: 'done', outcome, callbackCalls, snapshotBarrierPassed }, error => {
      if (error) process.exitCode = 1;
      if (process.connected) process.disconnect();
    });
  });
`;

function processRace(config, inputs, signal) {
  return new Promise((resolveRace, rejectRace) => {
    signal.throwIfAborted();
    const children = [0, 1].map(() => spawn(process.execPath, [
      '--input-type=module',
      '--eval',
      PROCESS_RACE_SOURCE,
    ], {
      cwd: new URL('..', import.meta.url),
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    }));
    const outcomes = new Array(children.length);
    const ready = new Set();
    let closed = 0;
    let failure;
    const timer = setTimeout(() => abortRace(new Error('race timeout')), 15_000);
    const onAbort = () => abortRace(new Error('race cancelled'));
    signal.addEventListener('abort', onAbort, { once: true });
    function abortRace(error) {
      if (failure) return;
      failure = error;
      clearTimeout(timer);
      for (const child of children) {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }
    }
    children.forEach((child, index) => {
      child.on('error', abortRace);
      child.once('close', (code, exitSignal) => {
        if (code !== 0 || exitSignal !== null || !outcomes[index]) {
          abortRace(new Error(`race child ${index} exited without a complete result`));
        }
        closed += 1;
        if (closed !== children.length) return;
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        if (failure) rejectRace(failure);
        else resolveRace(outcomes);
      });
      child.on('message', message => {
        if (failure) return;
        if (message?.type === 'ready') {
          if (ready.has(index)) return abortRace(new Error('duplicate race readiness'));
          ready.add(index);
          if (ready.size === children.length) {
            for (const candidate of children) {
              candidate.send({ type: 'go' }, error => { if (error) abortRace(error); });
            }
          }
        } else if (message?.type === 'done') {
          if (outcomes[index]) return abortRace(new Error('duplicate race result'));
          if (message.snapshotBarrierPassed !== true || ready.size !== children.length) {
            return abortRace(new Error('race result without both workers at the snapshot barrier'));
          }
          outcomes[index] = { ...message.outcome, callbackCalls: message.callbackCalls };
        }
      });
      child.send({
        type: 'initialize',
        databasePath: config.databasePath,
        allowedRoot: config.allowedRoot,
        now: NOW,
        cost: 2,
        resultCode: `owner.process.${index}`,
        input: inputs[index],
        marker: join(config.allowedRoot, `snapshot-${index}`),
        peerMarker: join(config.allowedRoot, `snapshot-${1 - index}`),
      }, error => { if (error) abortRace(error); });
    });
  });
}

test('a SQLite writer lock refuses first preparation without retiring its contender', async t => {
  let prepareAttempts = 0;
  let preparationTransactions = 0;
  const ledger = initializedLedger(t, {
    configuration: {
      busyTimeoutMs: 20,
      testHooks: {
        beforeBegin({ operation }) {
          if (operation === 'prepareDurableExecution') prepareAttempts += 1;
        },
        afterBegin({ operation }) {
          if (operation === 'prepareDurableExecution') preparationTransactions += 1;
        },
      },
    },
  });
  let callbacks = 0;
  const owner = createDurableServiceCreditExecutionOwner({
    store: ledger.store,
    execute: () => { callbacks += 1; return callbackResult(); },
  });
  t.after(() => owner.close());
  const input = { request: request(ledger.activeGrant.grantId), selectedDurationMs: 1_000 };
  const before = ledger.store.getDurableExecutionSnapshot();
  const blocker = new DatabaseSync(ledger.config.databasePath);
  try {
    blocker.exec('BEGIN IMMEDIATE');
    assert.deepEqual(await owner.run(input), { status: 'RECOVERY_REQUIRED', cachedResult: null });
    assert.equal(prepareAttempts, 1);
    assert.equal(preparationTransactions, 0);
    assert.equal(callbacks, 0);
    assert.deepEqual(ledger.store.getDurableExecutionSnapshot(), before);
  } finally {
    if (blocker.isTransaction) blocker.exec('ROLLBACK');
    blocker.close();
  }

  assert.deepEqual(ledger.store.getDurableExecutionSnapshot(), before);
  assert.equal((await owner.run(input)).status, 'SUCCEEDED');
  assert.equal(callbacks, 1);
  assert.equal(preparationTransactions, 1);
  assert.equal(ledger.store.getDurableExecutionSnapshot().revision, before.revision + 3);
});

async function observeCommittedReplayUnderWriterLock(t, capacity, { releasedBeforeSetup = false } = {}) {
  const configuration = { busyTimeoutMs: 20 };
  if (releasedBeforeSetup) configuration.maxRequests = capacity;
  const ledger = initializedLedger(t, { capacity, configuration, releasedBeforeSetup });
  const input = { request: request(ledger.activeGrant.grantId), selectedDurationMs: 1_000 };
  const owner = createDurableServiceCreditExecutionOwner({
    store: ledger.store,
    execute: () => callbackResult(),
  });
  t.after(() => owner.close());
  const first = await owner.run(input);
  assert.equal(first.status, 'SUCCEEDED');
  const before = ledger.store.getDurableExecutionSnapshot();
  const stored = ledger.store.getOriginalRequestExecutionSnapshot(input.request);
  const metadata = ledger.store.getMetadata();
  const reference = { grantId: input.request.grantId, requestId: input.request.requestId };
  if (releasedBeforeSetup) {
    assert.equal(ledger.store.load().state.requests.length, 2);
    assert.equal(before.executionState.executions.length, 1);
    assert.equal(before.executionState.capacity, 2);
  }
  assert.equal(stored.request.state, REQUEST_STATE.SUCCEEDED);
  assert.equal(stored.execution.terminalClassification, 'SUCCEEDED');
  await owner.close();
  ledger.store.close();

  const attempted = [];
  let callbacks = 0;
  let reopened;
  const blocker = new DatabaseSync(ledger.config.databasePath);
  try {
    blocker.exec('BEGIN IMMEDIATE');
    reopened = ServiceCreditSqliteStore.openExisting({
      ...ledger.config,
      testHooks: {
        beforeBegin({ operation }) {
          if (operation === 'prepareDurableExecution' || operation === 'readDurableExecutionPreparation') {
            attempted.push(operation);
          }
        },
      },
    });
    t.after(() => safeClose(reopened));
    const reader = createDurableServiceCreditExecutionOwner({
      store: reopened,
      execute: () => { callbacks += 1; return callbackResult(); },
    });
    t.after(() => reader.close());
    assert.deepEqual(reopened.getMetadata(), metadata);
    assert.deepEqual(reopened.getRequest(reference), stored.request);
    assert.equal(reopened.getRequest({ ...reference, requestId: 'request.owner.unrecorded' }), null);
    assert.deepEqual(reopened.getOriginalRequestExecutionSnapshot(input.request), stored);
    assert.throws(() => reopened.getOriginalRequestExecutionSnapshot({
      ...input.request, canonicalBodyDigest: digest('c'),
    }), { code: 'REQUEST_ID_CONFLICT' });
    assert.deepEqual(reopened.getOriginalRequestExecutionSnapshot({
      ...input.request, requestId: 'request.owner.unrecorded',
    }), { revision: stored.revision, request: null, execution: null });
    assert.deepEqual(await reader.run(input), {
      status: 'CACHED_SUCCESS',
      cachedResult: first.cachedResult,
    });
    await expectRejectedCode(reader.run({
      ...input,
      request: { ...input.request, canonicalBodyDigest: digest('c') },
    }), 'SERVICE_CREDIT_DURABLE_OWNER_CONFLICT');
    await expectRejectedCode(reader.run({
      ...input,
      selectedDurationMs: input.selectedDurationMs + 1,
    }), 'SERVICE_CREDIT_DURABLE_OWNER_CONFLICT');
    assert.deepEqual(attempted, Array(3).fill('readDurableExecutionPreparation'));
    assert.deepEqual(await reader.run({
      ...input,
      request: { ...input.request, requestId: 'request.owner.unrecorded' },
    }), { status: 'RECOVERY_REQUIRED', cachedResult: null });
    const full = capacity === 1 || releasedBeforeSetup;
    assert.equal(attempted.at(-1), full ? 'readDurableExecutionPreparation' : 'prepareDurableExecution');
    assert.equal(attempted.length, 4);
    assert.deepEqual(reopened.getDurableExecutionSnapshot(), before);
  } finally {
    if (blocker.isTransaction) blocker.exec('ROLLBACK');
    blocker.close();
  }
  assert.equal(callbacks, 0);
  const grantView = reopened.getGrant(ledger.activeGrant.grantId);
  assert.equal(grantView.consumedUnits, 2);
  assert.equal(grantView.heldUnits, 0);
}

test('a SQLite reserved writer leaves the exact committed replay readable after reopen',
  t => observeCommittedReplayUnderWriterLock(t, 8));
test('a full SQLite execution history refuses fresh work under a reserved writer without a write attempt',
  t => observeCommittedReplayUnderWriterLock(t, 1));
test('a full ledger including a pre-cutover release refuses new work without a writer reservation',
  t => observeCommittedReplayUnderWriterLock(t, 2, { releasedBeforeSetup: true }));

test('a SQLite reserved writer preserves V2 in-flight recovery and conflict results', async t => {
  let startedPreparations = 0;
  const attempted = [];
  const ledger = initializedLedger(t, {
    configuration: {
      busyTimeoutMs: 20,
      testHooks: {
        beforeBegin({ operation }) {
          if (operation === 'prepareDurableExecution' || operation === 'readDurableExecutionPreparation') {
            attempted.push(operation);
          }
        },
        afterBegin({ operation }) {
          if (operation === 'prepareDurableExecution') startedPreparations += 1;
        },
      },
    },
  });
  const input = { request: request(ledger.activeGrant.grantId), selectedDurationMs: 1_000 };
  const prepared = directPrepare(ledger.store, ledger.initialized, input.request, input.selectedDurationMs);
  assert.equal(prepared.disposition, 'APPLIED');
  const contender = createDurableServiceCreditExecutionOwner({
    store: ledger.store,
    execute: () => assert.fail('a contender cannot invoke an in-flight original'),
  });
  t.after(() => contender.close());
  const other = {
    request: request(ledger.activeGrant.grantId, { requestId: 'request.owner.waiting' }),
    selectedDurationMs: input.selectedDurationMs,
  };

  async function observeUnderWriterLock(fencePhase, originalStatus = 'RECOVERY_REQUIRED') {
    const before = ledger.store.getDurableExecutionSnapshot();
    assert.equal(before.executionState.executions[0].fencePhase, fencePhase);
    const writer = new DatabaseSync(ledger.config.databasePath);
    try {
      writer.exec('BEGIN IMMEDIATE');
      assert.deepEqual(await contender.run(input), { status: originalStatus, cachedResult: null });
      await expectRejectedCode(contender.run({ ...input, selectedDurationMs: 1_001 }),
        'SERVICE_CREDIT_DURABLE_OWNER_CONFLICT');
      assert.deepEqual(await contender.run(other), { status: 'RECOVERY_REQUIRED', cachedResult: null });
      assert.deepEqual(ledger.store.getDurableExecutionSnapshot(), before);
      assert.equal(startedPreparations, 1);
    } finally {
      if (writer.isTransaction) writer.exec('ROLLBACK');
      writer.close();
    }
  }

  await observeUnderWriterLock('PREPARED');
  const fenced = ledger.store.persistDurableExecutionFence({
    expectedRevision: prepared.revision,
    executionId: prepared.execution.executionId,
  });
  assert.equal(fenced.disposition, 'APPLIED');
  await observeUnderWriterLock('MAY_HAVE_STARTED');
  const unknown = ledger.store.markDurableExecutionUnknown({
    expectedRevision: fenced.revision, executionId: fenced.execution.executionId, reason: 'LOST_CONTROL',
  });
  assert.equal(unknown.winner, 'OUTCOME_UNKNOWN');
  await observeUnderWriterLock('MAY_HAVE_STARTED', 'OUTCOME_UNKNOWN');
  assert.deepEqual(attempted, ['prepareDurableExecution', ...Array(9).fill('readDurableExecutionPreparation')]);
});

test('real-process SQLite contention admits exactly one fresh callback fence winner', async t => {
  for (const sameRequest of [true, false]) {
    await t.test(sameRequest ? 'same original' : 'distinct originals', async child => {
      const ledger = initializedLedger(child);
      ledger.store.close();
      const grantId = ledger.activeGrant.grantId;
      const inputs = ['request.owner.1', sameRequest ? 'request.owner.1' : 'request.owner.2']
        .map(requestId => ({
          request: request(grantId, { requestId }),
          selectedDurationMs: 1_000,
        }));
      const outcomes = await processRace(ledger.config, inputs, child.signal);
      const winnerIndex = outcomes.findIndex(({ status }) => status === 'SUCCEEDED');
      assert.ok(winnerIndex >= 0, `no successful worker: ${JSON.stringify(outcomes)}`);
      const expectedResult = { statusCode: 200, contentType: 'application/json', resultCode: `owner.process.${winnerIndex}` };
      assert.deepEqual(outcomes[winnerIndex], { status: 'SUCCEEDED', callbackCalls: 1, cachedResult: expectedResult });
      assert.deepEqual(outcomes[1 - winnerIndex], { status: 'STALE', callbackCalls: 0, cachedResult: null });
      const original = inputs[winnerIndex];
      const reopened = ServiceCreditSqliteStore.openExisting(ledger.config);
      child.after(() => safeClose(reopened));
      const snapshot = reopened.getDurableExecutionSnapshot();
      assert.equal(snapshot.revision, ledger.initialized.revision + 3);
      assert.equal(snapshot.executionState.executions.length, 1);
      assert.equal(snapshot.executionState.executions[0].request.requestId, original.request.requestId);
      const grantView = reopened.getGrant(grantId);
      assert.equal(grantView.availableUnits, 98);
      assert.equal(grantView.heldUnits, 0);
      assert.equal(grantView.consumedUnits, 2);
      const winnerKey = { grantId, requestId: original.request.requestId };
      const persisted = reopened.getRequest(winnerKey);
      assert.equal(persisted.state, REQUEST_STATE.SUCCEEDED);
      assert.deepEqual(persisted.cachedResult, expectedResult);

      let replayCallbacks = 0;
      const replayOwner = createDurableServiceCreditExecutionOwner({
        store: reopened,
        execute: () => {
          replayCallbacks += 1;
          return callbackResult('owner.process.retry');
        },
      });
      try {
        assert.deepEqual(await replayOwner.run(original), { status: 'CACHED_SUCCESS', cachedResult: expectedResult });
        assert.equal(replayCallbacks, 0);
        assert.deepEqual(reopened.getDurableExecutionSnapshot(), snapshot);

        if (!sameRequest) {
          const loser = inputs[1 - winnerIndex];
          const loserKey = { grantId, requestId: loser.request.requestId };
          assert.equal(reopened.getRequest(loserKey), null);

          const retryResult = { statusCode: 200, contentType: 'application/json', resultCode: 'owner.process.retry' };
          assert.deepEqual(await replayOwner.run(loser), { status: 'SUCCEEDED', cachedResult: retryResult });
          assert.equal(replayCallbacks, 1);
          assert.deepEqual(reopened.getRequest(winnerKey), persisted);
          const loserRecord = reopened.getRequest(loserKey);
          assert.equal(loserRecord.state, REQUEST_STATE.SUCCEEDED);
          assert.deepEqual(loserRecord.cachedResult, retryResult);
          const retriedSnapshot = reopened.getDurableExecutionSnapshot();
          assert.equal(retriedSnapshot.revision, snapshot.revision + 3);
          assert.equal(retriedSnapshot.executionState.executions.length, 2);
          const retriedGrant = reopened.getGrant(grantId);
          assert.deepEqual([retriedGrant.availableUnits, retriedGrant.heldUnits, retriedGrant.consumedUnits], [96, 0, 4]);

          assert.deepEqual(await replayOwner.run(loser), { status: 'CACHED_SUCCESS', cachedResult: retryResult });
          assert.equal(replayCallbacks, 1);
          assert.deepEqual(reopened.getDurableExecutionSnapshot(), retriedSnapshot);
        }
      } finally {
        await replayOwner.close();
      }
    });
  }
});
