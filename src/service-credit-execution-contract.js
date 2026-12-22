import { hash as cryptoHash } from 'node:crypto';
import { types as utilTypes } from 'node:util';

const REFLECT_APPLY = Reflect.apply;
const REFLECT_OWN_KEYS = Reflect.ownKeys;
const REFLECT_GET_PROTOTYPE_OF = Reflect.getPrototypeOf;
const REFLECT_GET_OWN_PROPERTY_DESCRIPTOR = Reflect.getOwnPropertyDescriptor;
const OBJECT_CREATE = Object.create;
const OBJECT_DEFINE_PROPERTY = Object.defineProperty;
const OBJECT_FREEZE = Object.freeze;
const OBJECT_HAS_OWN = Object.hasOwn;
const OBJECT_KEYS = Object.keys;
const OBJECT_PROTOTYPE = Object.prototype;
const ARRAY_IS_ARRAY = Array.isArray;
const ARRAY_PROTOTYPE = Array.prototype;
const ARRAY_TO_SPLICED = ARRAY_PROTOTYPE.toSpliced;
const NUMBER_IS_SAFE_INTEGER = Number.isSafeInteger;
const REGEXP_EXEC = RegExp.prototype.exec;
const STRING_INCLUDES = String.prototype.includes;
const STRING_FROM = String;
const JSON_STRINGIFY = JSON.stringify;
const SET_CONSTRUCTOR = Set;
const SET_HAS = Set.prototype.has;
const SET_ADD = Set.prototype.add;
const WEAK_SET_HAS = WeakSet.prototype.has;
const WEAK_SET_ADD = WeakSet.prototype.add;
const NORMALIZED_STATES = new WeakSet();
const IS_PROXY = utilTypes.isProxy;

const CONTRACT_VERSION = 1;
const GENERATION_VERSION = 1;
const EXECUTION_VERSION = 1;
const MAX_EXECUTIONS = 100_000;
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const METHOD = /^[A-Z][A-Z0-9_-]{0,15}$/;
const CONTENT_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}$/;
const SHA256_COMMITMENT = /^sha256:[0-9a-f]{64}$/;
const GENERATION_DOMAIN = 'zenon-x402-service-credit-execution-generation-v1\0';
const EXECUTION_DOMAIN = 'zenon-x402-service-credit-execution-contract-v1\0';
const STORED_RESULT_DOMAIN = 'zenon-x402:service-credit-sqlite-result-v1\0';
const STORED_RESULT_KEYS = OBJECT_FREEZE(['statusCode', 'contentType', 'resultCode'].sort());

const CODE = OBJECT_FREEZE({
  invalidInput: 'SERVICE_CREDIT_EXECUTION_CONTRACT_INVALID_INPUT',
  invalidState: 'SERVICE_CREDIT_EXECUTION_CONTRACT_INVALID_STATE',
  conflict: 'SERVICE_CREDIT_EXECUTION_CONTRACT_CONFLICT',
  sealed: 'SERVICE_CREDIT_EXECUTION_CONTRACT_GENERATION_SEALED',
  capacity: 'SERVICE_CREDIT_EXECUTION_CONTRACT_CAPACITY_EXCEEDED',
  invalidTransition: 'SERVICE_CREDIT_EXECUTION_CONTRACT_INVALID_TRANSITION',
});

const ROOT_KEYS = OBJECT_FREEZE([
  'contractVersion',
  'ledgerId',
  'policy',
  'capacity',
  'generation',
  'executions',
]);
// Sort the primitive identity fields once. Public snapshots retain their
// existing property order, independent of the bytes used for commitments.
const POLICY_KEYS = OBJECT_FREEZE(['policyId', 'policyVersion', 'maxDurationMs'].sort());
const GENERATION_KEYS = OBJECT_FREEZE([
  'generationVersion',
  'generationId',
  'sequence',
  'state',
  'seal',
]);
const SEAL_KEYS = OBJECT_FREEZE(['executionId', 'reason']);
const REQUEST_KEYS = OBJECT_FREEZE([
  'modelVersion',
  'grantId',
  'requestId',
  'requestDigest',
  'method',
  'routeId',
  'canonicalBodyDigest',
  'selectedContentType',
  'maxCostUnits',
  'costUnits',
].sort());
const EXECUTION_KEYS = OBJECT_FREEZE([
  'executionVersion',
  'executionId',
  'generationId',
  'request',
  'policy',
  'selectedDurationMs',
  'wallClockStartMs',
  'wallClockDeadlineMs',
  'fencePhase',
  'terminalClassification',
  'terminalReason',
  'resultCommitment',
  'uncertaintyReason',
]);
const CREATE_KEYS = OBJECT_FREEZE(['ledgerId', 'policy', 'capacity']);
const PREPARE_KEYS = OBJECT_FREEZE([
  'state',
  'request',
  'policy',
  'selectedDurationMs',
  'wallClockStartMs',
]);
const FENCE_KEYS = OBJECT_FREEZE(['state', 'executionId', 'wallClockNowMs']);
const COMPLETE_KEYS = OBJECT_FREEZE([
  'state',
  'executionId',
  'resultCommitment',
  'wallClockNowMs',
]);
const UNKNOWN_KEYS = OBJECT_FREEZE(['state', 'executionId', 'reason']);
const RECOVER_KEYS = OBJECT_FREEZE(['state', 'wallClockNowMs']);
const RESOLVE_KEYS = OBJECT_FREEZE(['state', 'completions']);
const COMPLETION_KEYS = OBJECT_FREEZE(['executionId', 'resultCommitment']);
const FENCE_PHASES = OBJECT_FREEZE(['PREPARED', 'MAY_HAVE_STARTED']);
const TERMINAL_CLASSIFICATIONS = OBJECT_FREEZE([
  'NONE',
  'NOT_INVOKED',
  'SUCCEEDED',
  'OUTCOME_UNKNOWN',
]);
const NO_INVOCATION_REASONS = OBJECT_FREEZE([
  'CLOCK_REGRESSION',
  'DEADLINE_REACHED',
  'RECOVERY_PREPARED',
]);
const EXTERNAL_UNCERTAINTY_REASONS = OBJECT_FREEZE([
  'ABORT_REQUESTED',
  'DEADLINE_EXPIRED',
  'DISCONNECTED',
  'LOST_CONTROL',
  'SHUTDOWN_UNCERTAIN',
]);
const ALL_UNCERTAINTY_REASONS = OBJECT_FREEZE([
  'ABORT_REQUESTED',
  'DEADLINE_EXPIRED',
  'DISCONNECTED',
  'LOST_CONTROL',
  'SHUTDOWN_UNCERTAIN',
  'CLOCK_REGRESSION',
  'RESTART_LOST_CONTROL',
]);

function defineOwnData(target, key, value, enumerable = true) {
  OBJECT_DEFINE_PROPERTY(target, key, {
    value,
    enumerable,
    writable: true,
    configurable: true,
  });
}

function setArrayValue(target, index, value) {
  defineOwnData(target, STRING_FROM(index), value);
}

function appendArrayValue(target, value) {
  setArrayValue(target, target.length, value);
}

class ServiceCreditExecutionContractError extends Error {
  constructor(code) {
    super(code);
    defineOwnData(this, 'name', 'ServiceCreditExecutionContractError');
    defineOwnData(this, 'code', code);
    defineOwnData(this, 'stack', `ServiceCreditExecutionContractError: ${code}`, false);
  }
}

function fail(code) {
  throw new ServiceCreditExecutionContractError(code);
}

function arrayHas(value, expected) {
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] === expected) return true;
  }
  return false;
}

function regexpMatches(expression, value) {
  return REFLECT_APPLY(REGEXP_EXEC, expression, [value]) !== null;
}

function setHas(set, value) {
  return REFLECT_APPLY(SET_HAS, set, [value]);
}

function setAdd(set, value) {
  REFLECT_APPLY(SET_ADD, set, [value]);
}

function exactDataObject(value, keys, code) {
  try {
    if (
      value === null
      || typeof value !== 'object'
      || ARRAY_IS_ARRAY(value)
      || IS_PROXY(value)
      || REFLECT_GET_PROTOTYPE_OF(value) !== OBJECT_PROTOTYPE
    ) {
      fail(code);
    }
    // The schema keys are distinct. Matching the total count and requiring
    // every own descriptor also excludes extra symbols and hidden fields.
    if (REFLECT_OWN_KEYS(value).length !== keys.length) fail(code);
    const captured = OBJECT_CREATE(null);
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index];
      const descriptor = REFLECT_GET_OWN_PROPERTY_DESCRIPTOR(value, key);
      if (!descriptor?.enumerable || !OBJECT_HAS_OWN(descriptor, 'value')) fail(code);
      captured[key] = descriptor.value;
    }
    return captured;
  } catch {
    fail(code);
  }
}

function exactDataArray(value, maximum, code) {
  try {
    if (
      !ARRAY_IS_ARRAY(value)
      || IS_PROXY(value)
      || REFLECT_GET_PROTOTYPE_OF(value) !== ARRAY_PROTOTYPE
    ) {
      fail(code);
    }
    const length = REFLECT_GET_OWN_PROPERTY_DESCRIPTOR(value, 'length');
    if (
      !length
      || length.enumerable
      || !OBJECT_HAS_OWN(length, 'value')
      || !NUMBER_IS_SAFE_INTEGER(length.value)
      || length.value < 0
      || length.value > maximum
    ) {
      fail(code);
    }
    const keys = REFLECT_OWN_KEYS(value);
    if (keys.length !== length.value + 1 || keys[length.value] !== 'length') fail(code);
    const captured = [];
    for (let index = 0; index < length.value; index += 1) {
      const key = STRING_FROM(index);
      if (keys[index] !== key) fail(code);
      const descriptor = REFLECT_GET_OWN_PROPERTY_DESCRIPTOR(value, key);
      if (!descriptor?.enumerable || !OBJECT_HAS_OWN(descriptor, 'value')) fail(code);
      appendArrayValue(captured, descriptor.value);
    }
    return captured;
  } catch {
    fail(code);
  }
}

function snapshot(value) {
  if (value === null || typeof value !== 'object') return value;
  if (ARRAY_IS_ARRAY(value)) {
    const result = [];
    for (let index = 0; index < value.length; index += 1) {
      setArrayValue(result, index, snapshot(value[index]));
    }
    return OBJECT_FREEZE(result);
  }
  const result = {};
  const keys = OBJECT_KEYS(value);
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index];
    defineOwnData(result, key, snapshot(value[key]));
  }
  return OBJECT_FREEZE(result);
}

// Both inputs have already been reduced to the exact primitive fields.
function sameFields(left, right, keys) {
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index];
    if (left[key] !== right[key]) return false;
  }
  return true;
}

function orderedFields(value, keys) {
  const out = OBJECT_CREATE(null);
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index];
    out[key] = value[key];
  }
  return out;
}

// Hash only private records with null prototypes and lexically ordered
// fields at every level. No caller object or inherited toJSON is consulted.
function sha256(domain, value) {
  return `sha256:${cryptoHash('sha256', `${domain}${JSON_STRINGIFY(value)}`, 'hex')}`;
}

function validIdentifier(value) {
  return typeof value === 'string'
    && regexpMatches(IDENTIFIER, value)
    && !REFLECT_APPLY(STRING_INCLUDES, value, ['://']);
}

function positiveSafeInteger(value) {
  return NUMBER_IS_SAFE_INTEGER(value) && value > 0;
}

function nonnegativeSafeInteger(value) {
  return NUMBER_IS_SAFE_INTEGER(value) && value >= 0;
}

function normalizePolicy(value, code) {
  const input = exactDataObject(value, POLICY_KEYS, code);
  if (
    !validIdentifier(input.policyId)
    || !positiveSafeInteger(input.policyVersion)
    || !positiveSafeInteger(input.maxDurationMs)
  ) {
    fail(code);
  }
  return {
    policyId: input.policyId,
    policyVersion: input.policyVersion,
    maxDurationMs: input.maxDurationMs,
  };
}

function normalizeRequest(value, code) {
  const input = exactDataObject(value, REQUEST_KEYS, code);
  if (
    !positiveSafeInteger(input.modelVersion)
    || !validIdentifier(input.grantId)
    || !validIdentifier(input.requestId)
    || typeof input.requestDigest !== 'string'
    || !regexpMatches(SHA256_COMMITMENT, input.requestDigest)
    || typeof input.method !== 'string'
    || !regexpMatches(METHOD, input.method)
    || !validIdentifier(input.routeId)
    || typeof input.canonicalBodyDigest !== 'string'
    || !regexpMatches(SHA256_COMMITMENT, input.canonicalBodyDigest)
    || typeof input.selectedContentType !== 'string'
    || !regexpMatches(CONTENT_TYPE, input.selectedContentType)
    || !positiveSafeInteger(input.maxCostUnits)
    || !positiveSafeInteger(input.costUnits)
    || input.costUnits > input.maxCostUnits
  ) {
    fail(code);
  }
  return {
    modelVersion: input.modelVersion,
    grantId: input.grantId,
    requestId: input.requestId,
    requestDigest: input.requestDigest,
    method: input.method,
    routeId: input.routeId,
    canonicalBodyDigest: input.canonicalBodyDigest,
    selectedContentType: input.selectedContentType,
    maxCostUnits: input.maxCostUnits,
    costUnits: input.costUnits,
  };
}

function generationIdentity(ledgerId, policy, capacity) {
  return sha256(GENERATION_DOMAIN, {
    __proto__: null,
    capacity,
    contractVersion: CONTRACT_VERSION,
    ledgerId,
    policy: orderedFields(policy, POLICY_KEYS),
    sequence: 1,
  });
}

function executionIdentity(ledgerId, generationId, request, policy, selectedDurationMs,
  wallClockStartMs, wallClockDeadlineMs) {
  return sha256(EXECUTION_DOMAIN, {
    __proto__: null,
    contractVersion: CONTRACT_VERSION,
    generationId,
    ledgerId,
    policy: orderedFields(policy, POLICY_KEYS),
    request: orderedFields(request, REQUEST_KEYS),
    selectedDurationMs,
    wallClockDeadlineMs,
    wallClockStartMs,
  });
}

function requestKey(request) {
  return `${request.grantId}\0${request.requestId}`;
}

function requestInsertionIndex(executions, key) {
  let first = 0;
  let last = executions.length;
  while (first < last) {
    const middle = (first + last) >>> 1;
    if (requestKey(executions[middle].request) < key) {
      first = middle + 1;
    } else {
      last = middle;
    }
  }
  return first;
}

function normalizeSeal(value, code) {
  if (value === null) return null;
  const input = exactDataObject(value, SEAL_KEYS, code);
  if (
    typeof input.executionId !== 'string'
    || !regexpMatches(SHA256_COMMITMENT, input.executionId)
    || typeof input.reason !== 'string'
    || !arrayHas(ALL_UNCERTAINTY_REASONS, input.reason)
  ) {
    fail(code);
  }
  return { executionId: input.executionId, reason: input.reason };
}

function normalizeExecution(value, ledgerId, generationId, rootPolicy, code) {
  const input = exactDataObject(value, EXECUTION_KEYS, code);
  const request = normalizeRequest(input.request, code);
  const policy = normalizePolicy(input.policy, code);
  if (
    input.executionVersion !== EXECUTION_VERSION
    || input.generationId !== generationId
    || !sameFields(policy, rootPolicy, POLICY_KEYS)
    || !positiveSafeInteger(input.selectedDurationMs)
    || input.selectedDurationMs > policy.maxDurationMs
    || !nonnegativeSafeInteger(input.wallClockStartMs)
    || !nonnegativeSafeInteger(input.wallClockDeadlineMs)
    || input.wallClockStartMs + input.selectedDurationMs !== input.wallClockDeadlineMs
    || !NUMBER_IS_SAFE_INTEGER(input.wallClockDeadlineMs)
    || typeof input.executionId !== 'string'
    || !regexpMatches(SHA256_COMMITMENT, input.executionId)
    || !arrayHas(FENCE_PHASES, input.fencePhase)
    || !arrayHas(TERMINAL_CLASSIFICATIONS, input.terminalClassification)
  ) {
    fail(code);
  }
  const expectedIdentity = executionIdentity(
    ledgerId,
    generationId,
    request,
    policy,
    input.selectedDurationMs,
    input.wallClockStartMs,
    input.wallClockDeadlineMs,
  );
  if (input.executionId !== expectedIdentity) fail(code);

  const commonNulls = input.terminalReason === null
    && input.resultCommitment === null
    && input.uncertaintyReason === null;
  if (input.terminalClassification === 'NONE') {
    if (!commonNulls) fail(code);
  } else if (input.terminalClassification === 'NOT_INVOKED') {
    if (
      input.fencePhase !== 'PREPARED'
      || typeof input.terminalReason !== 'string'
      || !arrayHas(NO_INVOCATION_REASONS, input.terminalReason)
      || input.resultCommitment !== null
      || input.uncertaintyReason !== null
    ) {
      fail(code);
    }
  } else if (input.terminalClassification === 'SUCCEEDED') {
    if (
      input.fencePhase !== 'MAY_HAVE_STARTED'
      || input.terminalReason !== null
      || typeof input.resultCommitment !== 'string'
      || !regexpMatches(SHA256_COMMITMENT, input.resultCommitment)
      || input.uncertaintyReason !== null
    ) {
      fail(code);
    }
  } else if (
    input.fencePhase !== 'MAY_HAVE_STARTED'
    || input.terminalReason !== null
    || input.resultCommitment !== null
    || typeof input.uncertaintyReason !== 'string'
    || !arrayHas(ALL_UNCERTAINTY_REASONS, input.uncertaintyReason)
  ) {
    fail(code);
  }

  // Both nested records were rebuilt from validated primitive fields above.
  return OBJECT_FREEZE({
    executionVersion: EXECUTION_VERSION,
    executionId: input.executionId,
    generationId,
    request: OBJECT_FREEZE(request),
    policy: OBJECT_FREEZE(policy),
    selectedDurationMs: input.selectedDurationMs,
    wallClockStartMs: input.wallClockStartMs,
    wallClockDeadlineMs: input.wallClockDeadlineMs,
    fencePhase: input.fencePhase,
    terminalClassification: input.terminalClassification,
    terminalReason: input.terminalReason,
    resultCommitment: input.resultCommitment,
    uncertaintyReason: input.uncertaintyReason,
  });
}

function normalizeState(value, previousState) {
  const code = CODE.invalidState;
  const input = exactDataObject(value, ROOT_KEYS, code);
  const policy = normalizePolicy(input.policy, code);
  if (
    input.contractVersion !== CONTRACT_VERSION
    || !validIdentifier(input.ledgerId)
    || !positiveSafeInteger(input.capacity)
    || input.capacity > MAX_EXECUTIONS
  ) {
    fail(code);
  }
  const generationInput = exactDataObject(input.generation, GENERATION_KEYS, code);
  const expectedGenerationId = generationIdentity(input.ledgerId, policy, input.capacity);
  const seal = normalizeSeal(generationInput.seal, code);
  if (
    generationInput.generationVersion !== GENERATION_VERSION
    || generationInput.generationId !== expectedGenerationId
    || generationInput.sequence !== 1
    || (generationInput.state !== 'OPEN' && generationInput.state !== 'SEALED')
    || (generationInput.state === 'OPEN' && seal !== null)
    || (generationInput.state === 'SEALED' && seal === null)
  ) {
    fail(code);
  }
  // External histories are captured into a detached array. Only makeState
  // passes a predecessor and an already private, densely built array.
  let prior = null;
  let executions;
  if (previousState === undefined) {
    executions = exactDataArray(input.executions, input.capacity, code);
  } else {
    if (
      !REFLECT_APPLY(WEAK_SET_HAS, NORMALIZED_STATES, [previousState])
      || input.ledgerId !== previousState.ledgerId
      || input.policy !== previousState.policy
      || input.capacity !== previousState.capacity
      || expectedGenerationId !== previousState.generation.generationId
      || input.executions.length > input.capacity
    ) fail(code);
    prior = previousState.executions;
    executions = input.executions;
  }
  const executionIds = new SET_CONSTRUCTOR();
  let hasUnknown = false;
  let sealMatched = false;
  let priorKey = null;
  for (let index = 0; index < executions.length; index += 1) {
    const value = executions[index];
    // Replacements preserve position. A single sorted insertion can shift
    // a retained row one place to the right. Always require object identity.
    const retained = prior !== null && (
      (index < prior.length && value === prior[index])
      || (index > 0 && index <= prior.length && value === prior[index - 1])
    );
    const execution = retained ? value
      : normalizeExecution(value, input.ledgerId, expectedGenerationId, policy, code);
    const key = requestKey(execution.request);
    // Strict ordering covers both duplicate and out-of-order request keys.
    if ((priorKey !== null && priorKey >= key) || setHas(executionIds, execution.executionId)) {
      fail(code);
    }
    setAdd(executionIds, execution.executionId);
    if (execution.terminalClassification === 'OUTCOME_UNKNOWN') {
      hasUnknown = true;
      if (
        seal !== null
        && execution.executionId === seal.executionId
        && execution.uncertaintyReason === seal.reason
      ) {
        sealMatched = true;
      }
    }
    // Both exactDataArray and our private copies own every slot.
    if (!retained) executions[index] = execution;
    priorKey = key;
  }
  if (hasUnknown !== (generationInput.state === 'SEALED')) fail(code);
  if (seal !== null && !sealMatched) fail(code);

  // Freeze the new container without recursively copying the validated history.
  const state = OBJECT_FREEZE({
    contractVersion: CONTRACT_VERSION,
    ledgerId: input.ledgerId,
    policy: OBJECT_FREEZE(policy),
    capacity: input.capacity,
    generation: OBJECT_FREEZE({
      generationVersion: GENERATION_VERSION,
      generationId: expectedGenerationId,
      sequence: 1,
      state: generationInput.state,
      seal: seal === null ? null : OBJECT_FREEZE(seal),
    }),
    executions: OBJECT_FREEZE(executions),
  });
  REFLECT_APPLY(WEAK_SET_ADD, NORMALIZED_STATES, [state]);
  return state;
}

function checkedState(value) {
  // Only this module's immutable states can be returned unchanged on replay.
  // External values, including frozen copies, always go through normalization.
  return REFLECT_APPLY(WEAK_SET_HAS, NORMALIZED_STATES, [value])
    ? value
    : normalizeState(value);
}

function makeState(state, executions, generation = state.generation) {
  return normalizeState({
    contractVersion: CONTRACT_VERSION,
    ledgerId: state.ledgerId,
    policy: state.policy,
    capacity: state.capacity,
    generation,
    executions,
  }, state);
}

function replaceExecution(state, position, replacement, generation = state.generation) {
  // Only copy dense, normalized histories. toSpliced creates own data
  // properties without consulting a caller's iterator or species.
  const executions = REFLECT_APPLY(ARRAY_TO_SPLICED, state.executions, [position, 1, replacement]);
  return makeState(state, executions, generation);
}

function findExecutionIndex(state, executionId) {
  if (typeof executionId !== 'string' || !regexpMatches(SHA256_COMMITMENT, executionId)) {
    fail(CODE.invalidInput);
  }
  for (let index = 0; index < state.executions.length; index += 1) {
    if (state.executions[index].executionId === executionId) return index;
  }
  fail(CODE.invalidTransition);
}

function sealFor(execution, reason) {
  return {
    generationVersion: GENERATION_VERSION,
    generationId: execution.generationId,
    sequence: 1,
    state: 'SEALED',
    seal: { executionId: execution.executionId, reason },
  };
}

export function createServiceCreditExecutionContract(options) {
  if (arguments.length !== 1) fail(CODE.invalidInput);
  const input = exactDataObject(options, CREATE_KEYS, CODE.invalidInput);
  const policy = normalizePolicy(input.policy, CODE.invalidInput);
  if (
    !validIdentifier(input.ledgerId)
    || !positiveSafeInteger(input.capacity)
    || input.capacity > MAX_EXECUTIONS
  ) {
    fail(CODE.invalidInput);
  }
  const generationId = generationIdentity(input.ledgerId, policy, input.capacity);
  return normalizeState({
    contractVersion: CONTRACT_VERSION,
    ledgerId: input.ledgerId,
    policy,
    capacity: input.capacity,
    generation: {
      generationVersion: GENERATION_VERSION,
      generationId,
      sequence: 1,
      state: 'OPEN',
      seal: null,
    },
    executions: [],
  });
}

export function hydrateServiceCreditExecutionContract(state) {
  if (arguments.length !== 1) fail(CODE.invalidState);
  return normalizeState(state);
}

export function prepareServiceCreditExecution(options) {
  if (arguments.length !== 1) fail(CODE.invalidInput);
  const input = exactDataObject(options, PREPARE_KEYS, CODE.invalidInput);
  const state = checkedState(input.state);
  const request = normalizeRequest(input.request, CODE.invalidInput);
  const policy = normalizePolicy(input.policy, CODE.invalidInput);
  if (
    !positiveSafeInteger(input.selectedDurationMs)
    || input.selectedDurationMs > policy.maxDurationMs
    || !nonnegativeSafeInteger(input.wallClockStartMs)
  ) {
    fail(CODE.invalidInput);
  }
  const wallClockDeadlineMs = input.wallClockStartMs + input.selectedDurationMs;
  if (!NUMBER_IS_SAFE_INTEGER(wallClockDeadlineMs)) fail(CODE.invalidInput);

  const key = requestKey(request);
  const insertion = requestInsertionIndex(state.executions, key);
  const existing = insertion < state.executions.length ? state.executions[insertion] : null;
  if (existing !== null && requestKey(existing.request) === key) {
    if (
      !sameFields(existing.request, request, REQUEST_KEYS)
      || !sameFields(existing.policy, policy, POLICY_KEYS)
      || existing.selectedDurationMs !== input.selectedDurationMs
      || existing.wallClockStartMs !== input.wallClockStartMs
      || existing.wallClockDeadlineMs !== wallClockDeadlineMs
    ) {
      fail(CODE.conflict);
    }
    return OBJECT_FREEZE({ state, execution: snapshot(existing), replayed: true });
  }
  if (!sameFields(policy, state.policy, POLICY_KEYS)) fail(CODE.conflict);
  if (state.generation.state === 'SEALED') fail(CODE.sealed);
  if (state.executions.length >= state.capacity) fail(CODE.capacity);

  const executionId = executionIdentity(
    state.ledgerId,
    state.generation.generationId,
    request,
    policy,
    input.selectedDurationMs,
    input.wallClockStartMs,
    wallClockDeadlineMs,
  );
  const execution = {
    executionVersion: EXECUTION_VERSION,
    executionId,
    generationId: state.generation.generationId,
    request,
    policy,
    selectedDurationMs: input.selectedDurationMs,
    wallClockStartMs: input.wallClockStartMs,
    wallClockDeadlineMs,
    fencePhase: 'PREPARED',
    terminalClassification: 'NONE',
    terminalReason: null,
    resultCommitment: null,
    uncertaintyReason: null,
  };
  const executions = REFLECT_APPLY(ARRAY_TO_SPLICED, state.executions, [insertion, 0, execution]);
  const next = makeState(state, executions);
  // makeState has already detached and frozen the entire next state.
  return OBJECT_FREEZE({
    state: next,
    execution: snapshot(next.executions[insertion]),
    replayed: false,
  });
}

export function fenceServiceCreditExecution(options) {
  if (arguments.length !== 1) fail(CODE.invalidInput);
  const input = exactDataObject(options, FENCE_KEYS, CODE.invalidInput);
  const state = checkedState(input.state);
  if (!nonnegativeSafeInteger(input.wallClockNowMs)) fail(CODE.invalidInput);
  const position = findExecutionIndex(state, input.executionId);
  const execution = state.executions[position];
  if (execution.terminalClassification !== 'NONE' || execution.fencePhase === 'MAY_HAVE_STARTED') {
    return OBJECT_FREEZE({
      fenceTransitionCandidate: OBJECT_FREEZE({ state, execution: snapshot(execution) }),
    });
  }
  if (state.generation.state === 'SEALED') fail(CODE.sealed);

  let replacement;
  if (input.wallClockNowMs < execution.wallClockStartMs) {
    replacement = {
      ...execution,
      terminalClassification: 'NOT_INVOKED',
      terminalReason: 'CLOCK_REGRESSION',
    };
  } else if (input.wallClockNowMs >= execution.wallClockDeadlineMs) {
    replacement = {
      ...execution,
      terminalClassification: 'NOT_INVOKED',
      terminalReason: 'DEADLINE_REACHED',
    };
  } else {
    replacement = { ...execution, fencePhase: 'MAY_HAVE_STARTED' };
  }
  const next = replaceExecution(state, position, replacement);
  return OBJECT_FREEZE({
    fenceTransitionCandidate: OBJECT_FREEZE({
      state: next,
      execution: snapshot(next.executions[position]),
    }),
  });
}

/** Preserve the stored result commitment across ledger layouts and replay. */
export function commitServiceCreditExecutionResult(cachedResult) {
  if (arguments.length !== 1) fail(CODE.invalidInput);
  const result = exactDataObject(cachedResult, STORED_RESULT_KEYS, CODE.invalidInput);
  if (!NUMBER_IS_SAFE_INTEGER(result.statusCode) || result.statusCode < 100 || result.statusCode > 599
      || typeof result.contentType !== 'string' || !regexpMatches(CONTENT_TYPE, result.contentType)
      || !validIdentifier(result.resultCode)) fail(CODE.invalidInput);
  return sha256(STORED_RESULT_DOMAIN, result);
}

function terminalReplay(state, execution) {
  return OBJECT_FREEZE({
    state,
    execution: snapshot(execution),
    transitioned: false,
    winner: execution.terminalClassification,
  });
}

export function completeServiceCreditExecution(options) {
  if (arguments.length !== 1) fail(CODE.invalidInput);
  const input = exactDataObject(options, COMPLETE_KEYS, CODE.invalidInput);
  const state = checkedState(input.state);
  if (
    typeof input.resultCommitment !== 'string'
    || !regexpMatches(SHA256_COMMITMENT, input.resultCommitment)
    || (
      input.wallClockNowMs !== null
      && !nonnegativeSafeInteger(input.wallClockNowMs)
    )
  ) {
    fail(CODE.invalidInput);
  }
  const position = findExecutionIndex(state, input.executionId);
  const execution = state.executions[position];
  if (execution.terminalClassification === 'SUCCEEDED') {
    if (execution.resultCommitment !== input.resultCommitment) fail(CODE.conflict);
    return terminalReplay(state, execution);
  }
  if (execution.terminalClassification === 'OUTCOME_UNKNOWN') {
    return terminalReplay(state, execution);
  }
  if (
    execution.terminalClassification !== 'NONE'
    || execution.fencePhase !== 'MAY_HAVE_STARTED'
  ) {
    fail(CODE.invalidTransition);
  }
  if (input.wallClockNowMs === null) fail(CODE.invalidInput);

  let replacement;
  let generation = state.generation;
  let winner;
  if (input.wallClockNowMs < execution.wallClockStartMs) {
    replacement = {
      ...execution,
      terminalClassification: 'OUTCOME_UNKNOWN',
      uncertaintyReason: 'CLOCK_REGRESSION',
    };
    generation = state.generation.state === 'OPEN'
      ? sealFor(replacement, replacement.uncertaintyReason)
      : state.generation;
    winner = 'OUTCOME_UNKNOWN';
  } else if (input.wallClockNowMs >= execution.wallClockDeadlineMs) {
    replacement = {
      ...execution,
      terminalClassification: 'OUTCOME_UNKNOWN',
      uncertaintyReason: 'DEADLINE_EXPIRED',
    };
    generation = state.generation.state === 'OPEN'
      ? sealFor(replacement, replacement.uncertaintyReason)
      : state.generation;
    winner = 'OUTCOME_UNKNOWN';
  } else {
    replacement = {
      ...execution,
      terminalClassification: 'SUCCEEDED',
      resultCommitment: input.resultCommitment,
    };
    winner = 'SUCCEEDED';
  }
  const next = replaceExecution(state, position, replacement, generation);
  return OBJECT_FREEZE({
    state: next,
    execution: snapshot(next.executions[position]),
    transitioned: true,
    winner,
  });
}

export function markServiceCreditExecutionUnknown(options) {
  if (arguments.length !== 1) fail(CODE.invalidInput);
  const input = exactDataObject(options, UNKNOWN_KEYS, CODE.invalidInput);
  const state = checkedState(input.state);
  if (
    typeof input.reason !== 'string'
    || !arrayHas(EXTERNAL_UNCERTAINTY_REASONS, input.reason)
  ) {
    fail(CODE.invalidInput);
  }
  const position = findExecutionIndex(state, input.executionId);
  const execution = state.executions[position];
  if (execution.terminalClassification === 'SUCCEEDED') {
    return terminalReplay(state, execution);
  }
  if (execution.terminalClassification === 'OUTCOME_UNKNOWN') {
    if (execution.uncertaintyReason !== input.reason) fail(CODE.conflict);
    return terminalReplay(state, execution);
  }
  if (
    execution.terminalClassification !== 'NONE'
    || execution.fencePhase !== 'MAY_HAVE_STARTED'
  ) {
    fail(CODE.invalidTransition);
  }
  const replacement = {
    ...execution,
    terminalClassification: 'OUTCOME_UNKNOWN',
    uncertaintyReason: input.reason,
  };
  const generation = state.generation.state === 'OPEN'
    ? sealFor(replacement, input.reason)
    : state.generation;
  const next = replaceExecution(state, position, replacement, generation);
  return OBJECT_FREEZE({
    state: next,
    execution: snapshot(next.executions[position]),
    transitioned: true,
    winner: 'OUTCOME_UNKNOWN',
  });
}

export function recoverServiceCreditExecutions(options) {
  if (arguments.length !== 1) fail(CODE.invalidInput);
  const input = exactDataObject(options, RECOVER_KEYS, CODE.invalidInput);
  const state = checkedState(input.state);
  if (!nonnegativeSafeInteger(input.wallClockNowMs)) fail(CODE.invalidInput);

  let noInvocationCount = 0;
  let outcomeUnknownCount = 0;
  let trigger = null;
  let executions = null;
  for (let index = 0; index < state.executions.length; index += 1) {
    const execution = state.executions[index];
    if (execution.terminalClassification !== 'NONE') continue;
    // A terminal history needs no copy. Otherwise make one private array
    // on the first transition, preserving all earlier terminal records.
    executions ??= REFLECT_APPLY(ARRAY_TO_SPLICED, state.executions, []);
    if (execution.fencePhase === 'PREPARED') {
      noInvocationCount += 1;
      executions[index] = {
        ...execution,
        terminalClassification: 'NOT_INVOKED',
        terminalReason: 'RECOVERY_PREPARED',
      };
      continue;
    }
    let reason = 'RESTART_LOST_CONTROL';
    if (input.wallClockNowMs < execution.wallClockStartMs) reason = 'CLOCK_REGRESSION';
    else if (input.wallClockNowMs >= execution.wallClockDeadlineMs) reason = 'DEADLINE_EXPIRED';
    const replacement = {
      ...execution,
      terminalClassification: 'OUTCOME_UNKNOWN',
      uncertaintyReason: reason,
    };
    outcomeUnknownCount += 1;
    if (trigger === null) trigger = replacement;
    executions[index] = replacement;
  }
  if (executions === null) {
    return OBJECT_FREEZE({ state, transitioned: false, noInvocationCount: 0, outcomeUnknownCount: 0 });
  }
  const generation = state.generation.state === 'OPEN' && trigger !== null
    ? sealFor(trigger, trigger.uncertaintyReason)
    : state.generation;
  const next = makeState(state, executions, generation);
  return OBJECT_FREEZE({
    state: next,
    transitioned: true,
    noInvocationCount,
    outcomeUnknownCount,
  });
}

/**
 * Close every interrupted execution at once and reopen the generation.
 *
 * The caller must establish two facts that this pure function cannot check. No
 * earlier callback can still start or record a result, and a repeated call with
 * the same execution identity can only return the supplied result. A prepared
 * execution was never invoked, so it needs no result. Every fenced or unknown
 * execution needs exactly one, in state order. A partial resolution is refused.
 */
export function resolveInterruptedServiceCreditExecutions(options) {
  if (arguments.length !== 1) fail(CODE.invalidInput);
  const input = exactDataObject(options, RESOLVE_KEYS, CODE.invalidInput);
  const state = checkedState(input.state);
  const completions = exactDataArray(input.completions, state.capacity, CODE.invalidInput);

  let noInvocationCount = 0;
  let completedCount = 0;
  let executions = null;
  for (let index = 0; index < state.executions.length; index += 1) {
    const execution = state.executions[index];
    if (
      execution.terminalClassification !== 'NONE'
      && execution.terminalClassification !== 'OUTCOME_UNKNOWN'
    ) continue;
    executions ??= REFLECT_APPLY(ARRAY_TO_SPLICED, state.executions, []);
    if (execution.fencePhase === 'PREPARED') {
      noInvocationCount += 1;
      executions[index] = {
        ...execution,
        terminalClassification: 'NOT_INVOKED',
        terminalReason: 'RECOVERY_PREPARED',
      };
      continue;
    }
    if (completedCount >= completions.length) fail(CODE.invalidInput);
    const completion = exactDataObject(completions[completedCount], COMPLETION_KEYS, CODE.invalidInput);
    if (
      completion.executionId !== execution.executionId
      || typeof completion.resultCommitment !== 'string'
      || !regexpMatches(SHA256_COMMITMENT, completion.resultCommitment)
    ) fail(CODE.invalidInput);
    completedCount += 1;
    executions[index] = {
      ...execution,
      terminalClassification: 'SUCCEEDED',
      resultCommitment: completion.resultCommitment,
      uncertaintyReason: null,
    };
  }
  if (completedCount !== completions.length) fail(CODE.invalidInput);
  if (executions === null) {
    return OBJECT_FREEZE({ state, transitioned: false, noInvocationCount, completedCount });
  }
  const next = makeState(state, executions, { ...state.generation, state: 'OPEN', seal: null });
  return OBJECT_FREEZE({ state: next, transitioned: true, noInvocationCount, completedCount });
}
