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
