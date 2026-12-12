import { types } from 'node:util';
import { canonicalJson, sha256Hex } from './canonical.js';
import { commitServiceCreditExecutionResult, createServiceCreditExecutionContract,
  hydrateServiceCreditExecutionContract } from './service-credit-execution-contract.js';

const F = Object.freeze, D = Object.getOwnPropertyDescriptor, A = Reflect.apply;
function fail() { throw new TypeError('ISSUED_PROVIDER_EXECUTION_SETUP'); }
function fields(value, names) {
  if (value === null || typeof value !== 'object' || types.isProxy(value)
      || Object.getPrototypeOf(value) !== Object.prototype || Reflect.ownKeys(value).length !== names.length) fail();
  const out = {};
  for (const name of names) {
    const d = D(value, name);
    if (!d?.enumerable || !Object.hasOwn(d, 'value')) fail();
    Object.defineProperty(out, name, { value: d.value, enumerable: true });
  }
  return F(out);
}
function integer(value, minimum, maximum) {
  if (!Number.isSafeInteger(value) || Object.is(value, -0) || value < minimum || value > maximum) fail();
}

export const ISSUED_RECEIPT_COST_POLICY = 'execution-receipt-unit-v1';
const EMPTY_BODY = 'sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

// Both callers have already captured the request's primitive fields.
export function matchesIssuedReceiptRequest(request) {
  return request.modelVersion === 1 && request.method === 'POST'
    && request.routeId === 'service-credit.execute.v1'
    && request.canonicalBodyDigest === EMPTY_BODY && request.selectedContentType === 'application/json';
}

export function issuedExecutionReceiptCode(executionId) {
  if (typeof executionId !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(executionId)) fail();
  return 'sha256:' + sha256Hex({ domain: 'zenon-x402-execution-receipt-v1', executionId });
}

function matchesReceiptHistory(state, duration) {
  // Hydration has already bound each execution ID to its request and timing.
  // The store checks that the cached bytes match the stored result commitment.
  // Independently derive which commitment this product could have produced.
  for (let i = 0; i < state.executions.length; i++) {
    const row = state.executions[i];
    if (row.selectedDurationMs !== duration || row.request.costUnits !== 1
        || !matchesIssuedReceiptRequest(row.request)) return false;
    if (row.terminalClassification !== 'SUCCEEDED') continue;
    const resultCode = issuedExecutionReceiptCode(row.executionId);
    if (row.resultCommitment !== commitServiceCreditExecutionResult({
      statusCode: 200, contentType: 'application/json', resultCode,
    })) return false;
  }
  return true;
}

/** Explicit DATA configuration. No store, clock, initializer or executor is entered. */
export function captureIssuedProviderExecutionSetup(value, selectedDurationMs, maxRequests) {
  if (arguments.length !== 3) fail();
  integer(selectedDurationMs, 1, 60000); integer(maxRequests, 100, 10000);
  const input = fields(value, ['ledgerId', 'policy', 'capacity']);
  const state = createServiceCreditExecutionContract(input);
  integer(state.capacity, 100, maxRequests); integer(state.policy.maxDurationMs, selectedDurationMs, 60000);
  return F({ ledgerId: state.ledgerId, policy: state.policy, capacity: state.capacity });
}

/** One local cutover attempt before intake/funding startup. The native caller
 * supplies fixed actual-store methods; tests supply explicitly declared memory
 * ports. A lost result stays HELD, with no retry, reset, recovery or close. */
export function createIssuedProviderExecutionSetupOwner(setup, storageMode, port, service) {
  if (![3, 4].includes(arguments.length) || !['CREATE_NEW', 'OPEN_EXISTING'].includes(storageMode)) fail();
  // Standalone contract inspection has no product selection. The owned
  // provider always supplies the admitted offer policy and service duration.
  const terms = arguments.length === 4 ? fields(service, ['costPolicyId', 'selectedDurationMs']) : null;
  if (terms !== null && (typeof terms.costPolicyId !== 'string'
      || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(terms.costPolicyId))) fail();
  const duration = terms === null ? 1 : terms.selectedDurationMs;
  const selected = captureIssuedProviderExecutionSetup(setup, duration, 10000);
  const candidate = createServiceCreditExecutionContract(selected);
  const p = fields(port, storageMode === 'CREATE_NEW' ? ['read', 'initialize'] : ['read']);
  for (const fn of Object.values(p)) if (typeof fn !== 'function' || types.isProxy(fn) || !Object.isFrozen(fn)) fail();
  let entered = false, phase = 'NEW', initializationCalls = 0;
  function current() { if (phase !== 'ENTERED') fail(); }
  function snapshot() {
    current();
    const value = fields(A(p.read, undefined, []), ['revision', 'executionState']);
    current();
    integer(value.revision, 0, Number.MAX_SAFE_INTEGER);
    return value;
  }
  function existing(value) {
    const state = hydrateServiceCreditExecutionContract(value);
    if (state.ledgerId !== candidate.ledgerId || state.capacity !== candidate.capacity
        || canonicalJson(state.policy) !== canonicalJson(candidate.policy)
        || state.generation.generationId !== candidate.generation.generationId) fail();
    return state;
  }
  const run = F(function run() {
    if (arguments.length !== 0 || entered) { if (entered) phase = 'HELD'; fail(); }
    entered = true; phase = 'ENTERED';
    try {
      const before = snapshot();
      if (storageMode === 'OPEN_EXISTING') {
        const state = existing(before.executionState);
        const mismatch = terms?.costPolicyId === ISSUED_RECEIPT_COST_POLICY && !matchesReceiptHistory(state, duration);
        current();
        if (mismatch) {
          phase = 'REFUSED';
          return F({ status: 'OFFER_MISMATCH', revision: before.revision, authority: 'NONE' });
        }
        phase = 'READY';
        return F({ status: 'EXISTING', revision: before.revision, generationState: state.generation.state, authority: 'NONE' });
      }
      if (before.executionState !== null || before.revision === Number.MAX_SAFE_INTEGER) fail();
      initializationCalls++;
      const ack = fields(A(p.initialize, undefined, [F({ expectedRevision: before.revision, ...selected })]),
        ['disposition', 'revision', 'executionState']);
      current();
      if (ack.disposition !== 'APPLIED' || ack.revision !== before.revision + 1
          || canonicalJson(existing(ack.executionState)) !== canonicalJson(candidate)) fail();
      const after = snapshot();
      if (after.revision !== ack.revision || canonicalJson(existing(after.executionState)) !== canonicalJson(candidate)) fail();
      phase = 'READY';
      return F({ status: 'INITIALIZED', revision: after.revision, generationState: 'OPEN', authority: 'NONE' });
    } catch { phase = 'HELD'; fail(); }
  });
  return F({ run, inspect: F(() => F({ phase, entered, initializationCalls, authority: 'NONE' })) });
}
