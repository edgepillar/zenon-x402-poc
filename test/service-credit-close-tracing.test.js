import assert from 'node:assert/strict';
import test from 'node:test';
import { createHook } from 'node:async_hooks';
import { registerHooks } from 'node:module';
import { createServiceCreditBoundedCloseCompletion } from '../src/service-credit-bounded-close-completion.js';
import { selectBoundedJsonRpcReadAdmissionProfile } from '../src/zenon/bounded-json-rpc-read-admission.js';
import { createDynamicPlasmaJsonRpcReadTransport } from '../src/zenon/dynamic-plasma-json-rpc-read-transport.js';
import { createRetainedAccountStateExchangeGate } from '../src/zenon/dynamic-plasma-retained-account-exchange-gate.js';
import { createRetainedDynamicPlasmaReadSessionCore } from '../src/zenon/dynamic-plasma-retained-read-session-core.js';
import { createNativeOriginalFundingCloseSession } from '../src/zenon/dynamic-plasma-native-funding-close-session.js';
import { createOriginalFundingBoundedReadCloseCoordinator } from '../src/zenon/dynamic-plasma-original-funding-bounded-read-close.js';
import { apiCreditApplicationDataFixtures } from '../qualification/api-credit-application.behavior.mjs';
import { canonicalJson } from '../src/canonical.js';
import { runApiCreditFundingSnapshotInspection } from '../src/api-credit-funding-inspection-owner.js';
import { decodeApiCreditFundingInspectionProfile, consumeApiCreditFundingInspectionProfile,
  releaseApiCreditFundingInspectionProfile } from '../src/api-credit-funding-inspection-profile.js';
import { resolveApiCreditStoredGrantQueryOwner } from '../src/api-credit-stored-grant-query-owner.js';
import { createServiceCreditOriginalFundingGrantReaderCore } from '../src/service-credit-original-funding-grant-reader-core.js';
import { storedGrantQueryDataFixture } from '../qualification/stored-grant-query.behavior.mjs';
import { captured } from '../qualification/purchased-grant-recovery.fixture.mjs';

const freeze = Object.freeze;

function checkReserved(promise) {
  assert.equal(Object.isExtensible(promise), true);
  assert.deepEqual(Object.getOwnPropertyDescriptor(promise, 'constructor'), {
    value: Promise, enumerable: false, writable: false, configurable: false,
  });
}

async function withTracing(run) {
  let observedPromises = 0;
  const hook = createHook({ init(_id, type) { if (type === 'PROMISE') observedPromises++; } });
  hook.enable();
  try {
    await run();
    assert.ok(observedPromises > 0);
  } finally {
    hook.disable();
  }
}

// Load before the first test. The runner itself can enable Promise tracking
// and mask late attachment to the pilot's reserved wait. No loopback demo runs.
async function memoryPilot() {
  const pilot = new URL('../src/service-credit-durable-local-load-pilot.js?memory-lanes', import.meta.url);
  const lanes = 'data:text/javascript,' + encodeURIComponent(`
    export let calls = 0;
    export const sibling = Promise.withResolvers();
    export function runDurableServiceCreditLoopbackDemo() {
      calls++;
      // An existing own constructor prevents the pilot from admitting this lane.
      if (calls === 1) return Object.defineProperty(Promise.resolve(), 'constructor', { value: Promise });
      return sibling.promise;
    }
  `);
  let substituted = false;
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (context.parentURL === pilot.href && name !== 'node:util') {
        assert.equal(name, './service-credit-durable-loopback-demo.js');
        substituted = true;
        return { url: lanes, shortCircuit: true };
      }
      return next(name, context);
    },
  });
  try {
    const { runDurableServiceCreditLocalLoadPilot: run } = await import(pilot.href);
    assert.equal(substituted, true);
    return { run, lanes: await import(lanes) };
  } finally {
    hooks.deregister();
  }
}

const pilot = await memoryPilot();
await test('late tracing preserves pilot quarantine after the observable sibling settles', async () => {
  const { run, lanes } = pilot;
  let settled = false;
  const finish = () => { settled = true; };
  run().then(finish, finish);
  assert.equal(lanes.calls, 2);
  checkReserved(lanes.sibling.promise);
  await withTracing(async () => {
    lanes.sibling.reject(new Error('observable lane stopped'));
    await new Promise(resolve => setImmediate(resolve));
  });
  assert.equal(settled, false);
  await assert.rejects(run(), { code: 'SERVICE_CREDIT_DURABLE_LOCAL_LOAD_PILOT_FAILED' });
  assert.equal(lanes.calls, 2);
});

await test('a close started under tracing joins the reserved completion', async () => {
  const close = createServiceCreditBoundedCloseCompletion(1000);
  checkReserved(close.promise);
  await withTracing(async () => {
    assert.equal(close.start(), close.promise);
    assert.equal(close.complete(), true);
    await close.promise;
    assert.equal(close.inspect().outcome, 'CLOSED');
  });
});

// Real close coordinators with memory ports only. No read or funding dispatch.
function fundingClose(clean) {
  const calls = [];
  const unused = () => freeze(() => assert.fail('unexpected dispatch'));
  const stop = name => freeze(() => {
    calls.push(name);
    return !clean && name === 'first' ? Promise.reject(new Error('read close unknown')) : Promise.resolve();
  });
  const dp = name => freeze({
    transport: freeze({ callRead: unused() }), close: stop(name),
    requestBudget: selectBoundedJsonRpcReadAdmissionProfile('dynamic_plasma_retained_candidate'),
  });
  const reads = createRetainedDynamicPlasmaReadSessionCore(freeze({
    firstOwner: dp('first'), secondOwner: dp('second'),
    accountOwner: freeze({
      exchange: unused(), close: stop('account'),
      requestBudget: selectBoundedJsonRpcReadAdmissionProfile('zenon_account_state_retained_candidate'),
    }),
  }));
  const owners = freeze(Array.from({ length: 3 }, () => freeze({
    nativeReadCustodyVersion: 1, closeRequested: true, closePromiseSettled: true, uncertaintyLatched: false,
    retiredErrorObserved: false, activeGeneration: false, closeObserved: true, trackedRequests: 0,
    trackedResponses: 0, trackedSockets: 0, trackedAgents: 0, ownedTimers: 0,
  })));
  const post = freeze({
    phase: 'CLOSED', unknown: false, trackedRequests: 0, trackedSockets: 0, ownedTimers: 0,
    close: freeze({
      phase: 'CLOSED', unknown: false, closeRequested: true, closePromiseOutcome: 'CLOSED',
      observing: false, quiescenceObserved: true, lastObservedCounts: freeze({ requests: 0, sockets: 0, timers: 0 }),
      localMaterialRelease: freeze({ attempts: 1, outcome: 'RETURNED' }),
    }),
  });
  const session = createNativeOriginalFundingCloseSession(freeze({
    ...reads, inspectNativeCustody: freeze(() => freeze({ nativeReadSessionCustodyVersion: 2, owners })),
  }), freeze({
    fetchImpl: unused(), snapshot: freeze(() => post),
    close: freeze(() => { calls.push('post'); return Promise.resolve(post); }),
  }));
  const join = createOriginalFundingBoundedReadCloseCoordinator(freeze({
    startReadClose: session.readSession.close, canCloseFunding: session.canCloseFunding,
    snapshotOperation: freeze(() => null),
    closeFunding: freeze(() => { calls.push('store'); return Promise.resolve(freeze({ status: 'CLOSED' })); }),
  }), 1000);
  return { calls, reads, session, join };
}

for (const clean of [true, false]) {
  await test(`late tracing preserves funding close when a read owner ${clean ? 'closes' : 'rejects'}`, async () => {
    const { calls, reads, session, join } = fundingClose(clean);
    assert.ok(Object.isFrozen(join));
    checkReserved(join.promise);
    assert.deepEqual(calls, []);
    await withTracing(async () => {
      assert.equal(join.start(), join.promise);
      assert.equal(join.start(), join.promise);
      assert.deepEqual(calls, ['first', 'second', 'account', 'post']);
      checkReserved(reads.close());
      checkReserved(session.readSession.close());
      if (clean) {
        assert.equal((await join.promise).lifecycle, 'CLOSED');
        assert.deepEqual(calls, ['first', 'second', 'account', 'post', 'store']);
      } else {
        await assert.rejects(join.promise, { code: 'original_funding_bounded_read_close_close_unknown' });
        assert.equal(session.canCloseFunding(), false);
        assert.equal(join.inspect().lifecycle, 'CLOSE_OUTCOME_UNKNOWN');
        assert.deepEqual(calls, ['first', 'second', 'account', 'post']);
      }
      assert.equal(join.start(), join.promise);
    });
  });
}

await test('retained account and JSON-RPC refusals tolerate tracing after reservation', async () => {
  const exchange = freeze(() => assert.fail('unexpected exchange'));
  let stops = 0;
  const gate = createRetainedAccountStateExchangeGate(freeze({ exchange, close: freeze(() => { stops++; }) }));
  const transport = createDynamicPlasmaJsonRpcReadTransport({ exchange });
  const refusal = gate.exchange();
  const invalid = transport.callRead();
  checkReserved(refusal);
  checkReserved(invalid);
  for (const result of [refusal, invalid]) {
    assert.equal(Object.getOwnPropertyDescriptor(result, 'then').value, Promise.prototype.then);
    assert.throws(() => { result.then = () => {}; }, TypeError);
  }
  await withTracing(async () => {
    assert.equal(gate.exchange(), refusal);
    assert.equal(transport.callRead(), invalid);
    await assert.rejects(refusal, { code: 'retained_account_state_exchange_unavailable' });
    await assert.rejects(invalid, { code: 'dynamic_plasma_json_rpc_read_transport_input_rejected' });
    assert.equal(stops, 1);
  });
});

await test('late tracing keeps the application file open until its in-memory wallet stop completes', async () => {
  const { root, file } = apiCreditApplicationDataFixtures.appFixture({ delayedWallet: true });
  await withTracing(async () => {
    const closing = root.close();
    assert.equal(root.close(), closing);
    assert.equal(root.inspect().lifecycle, 'CLOSING');
    assert.deepEqual(file.trace, ['revoke']);
    file.resolveWallet();
    await closing;
    assert.equal(root.inspect().lifecycle, 'CLOSED');
    assert.deepEqual(file.trace, ['revoke', 'physical-close']);
    assert.equal(root.close(), closing);
  });
});

async function checkRefusedPromise(refuse) {
  await withTracing(async () => {
    const { promise, reject } = Promise.withResolvers();
    const check = refuse(promise);
    reject(new Error('late failure from a synchronous port'));
    // Let Node report any unhandled rejection before checking the retained state.
    await new Promise(resolve => setImmediate(resolve));
    check();
  });
}

for (const stage of ['verification', 'read']) {
  await test(`traced original grant ${stage} rejection holds the reader without another read`, async () => {
    const { originalFunding, query: { requestId, proof } } = storedGrantQueryDataFixture().profile;
    const query = { queryVersion: 1, requestId, originalFunding };
    await checkRefusedPromise(promise => {
      let symbolReads = 0;
      if (stage === 'read') {
        Object.defineProperty(promise, 'constructor', { value: Promise });
        Object.defineProperty(promise, Symbol('trace'), { get() { symbolReads++; } });
      }
      const reader = createServiceCreditOriginalFundingGrantReaderCore({
        verifyCapability: freeze(({ request }) => stage === 'verification' ? promise : freeze({
          verified: true, proofVersion: 1, grantId: request.grantId, requestId: request.requestId, maxCostUnits: 1,
        })),
        readOriginalFundingGrant: freeze(() => promise),
      });
      const refused = () => assert.throws(() => reader.read(query, proof),
        { code: 'SERVICE_CREDIT_ORIGINAL_FUNDING_GRANT_QUERY_REJECTED' });
      refused();
      assert.equal(reader.inspect().lifecycle, 'HELD');
      return () => {
        refused();
        const state = reader.inspect();
        assert.equal(state.lifecycle, 'HELD');
        assert.equal(state.proofChecks, 1);
        assert.equal(state.storeReads, stage === 'verification' ? 0 : 1);
        assert.equal(symbolReads, 0);
      };
    });
  });
}

await test('traced stored grant opening rejection never enters the file port', async () => {
  const profile = captured(storedGrantQueryDataFixture().envelope);
  await checkRefusedPromise(promise => {
    let guards = 0, opens = 0;
    const ports = freeze({ openFile: freeze(() => { opens++; }) });
    const requireOpening = freeze(() => { guards++; return promise; });
    assert.throws(() => resolveApiCreditStoredGrantQueryOwner(freeze({ profile, ports, requireOpening })),
      /API_CREDIT_STORED_GRANT_QUERY_UNAVAILABLE/);
    return () => {
      assert.equal(guards, 1);
      assert.equal(opens, 0);
    };
  });
});

await test('traced funding snapshot rejection keeps the inspection profile consumed', async () => {
  const { originalPayment } = storedGrantQueryDataFixture().profile;
  const token = decodeApiCreditFundingInspectionProfile(canonicalJson({
    fundingInspectionVersion: 1, originalPayment,
    payerOptions: { databasePath: '/synthetic/funding/payer.sqlite', allowedRoot: '/synthetic/funding',
      custodyPolicy: { policyVersion: 1, maxRequests: 128,
        serviceResourceUrl: new URL(originalPayment.resourceUrl).origin + '/service-credit/v1/execute' } },
  }));
  let profile;
  try { profile = consumeApiCreditFundingInspectionProfile(token); }
  finally { releaseApiCreditFundingInspectionProfile(token); }
  await checkRefusedPromise(promise => {
    let reads = 0;
    const input = freeze({ profile, requireOpening: freeze(() => {}),
      readSnapshot: freeze(() => { reads++; return promise; }) });
    const refused = () => assert.throws(() => runApiCreditFundingSnapshotInspection(input),
      /API_CREDIT_FUNDING_INSPECTION_UNKNOWN/);
    refused();
    return () => {
      refused();
      assert.equal(reads, 1);
    };
  });
});
