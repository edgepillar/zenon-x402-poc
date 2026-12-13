import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import '../qualification/service-credit-execution-contract.cases.mjs';

const MODULE_URL = new URL('../src/service-credit-execution-contract.js', import.meta.url).href;

test('post-import intrinsic poisoning cannot alter selection, authorization, sealing, or errors', () => {
  const script = `
    import { createHash } from 'node:crypto';
    import { types as utilTypes } from 'node:util';
    const contract = await import(${JSON.stringify(MODULE_URL)});
    const safeDefine = Object.defineProperty;
    const safeGetDescriptor = Object.getOwnPropertyDescriptor;
    const safeGetPrototypeOf = Object.getPrototypeOf;
    const safeHasOwn = Object.hasOwn;
    const safeOwnKeys = Reflect.ownKeys;
    const safeDeleteProperty = Reflect.deleteProperty;
    const patches = [];
    let patchCount = 0;
    let hostileCalls = 0;
    const rememberAndDefine = (target, key, descriptor) => {
      const previous = safeGetDescriptor(target, key);
      patches[patchCount] = [target, key, previous];
      patchCount += 1;
      safeDefine(target, key, descriptor);
    };
    const rememberAndReplace = (target, key, replacement) => {
      rememberAndDefine(target, key, {
        ...safeGetDescriptor(target, key),
        value: replacement,
      });
    };
    const restore = () => {
      for (let index = patchCount - 1; index >= 0; index -= 1) {
        const patch = patches[index];
        if (patch[2] === undefined) safeDeleteProperty(patch[0], patch[1]);
        else safeDefine(patch[0], patch[1], patch[2]);
      }
      patchCount = 0;
    };
    const poison = () => {
      hostileCalls += 1;
      throw new Error('blocked');
    };
    const policy = Object.freeze({
      policyId: 'deadline.reference.v1',
      policyVersion: 1,
      maxDurationMs: 10000,
    });
    const options = Object.freeze({
      ledgerId: 'ledger.contract.reference',
      policy,
      capacity: 16,
    });
    const requestA = Object.freeze({
      modelVersion: 1,
      grantId: 'grant.contract.reference',
      requestId: 'request.contract.a',
      requestDigest: 'sha256:' + 'a'.repeat(64),
      method: 'POST',
      routeId: 'service-credit.execute.v1',
      canonicalBodyDigest: 'sha256:' + 'b'.repeat(64),
      selectedContentType: 'application/json',
      maxCostUnits: 3,
      costUnits: 2,
    });
    const requestB = Object.freeze({ ...requestA, requestId: 'request.contract.b' });
    const changedA = Object.freeze({ ...requestA, requestDigest: 'sha256:' + 'c'.repeat(64) });
    const initial = contract.createServiceCreditExecutionContract(options);
    const preparedA = contract.prepareServiceCreditExecution({
      state: initial,
      request: requestA,
      policy,
      selectedDurationMs: 1000,
      wallClockStartMs: 10000,
    });
    const preparedB = contract.prepareServiceCreditExecution({
      state: preparedA.state,
      request: requestB,
      policy,
      selectedDurationMs: 1000,
      wallClockStartMs: 10000,
    });
    const expectedGenerationId = initial.generation.generationId;
    const expectedA = preparedA.execution.executionId;
    const expectedB = preparedB.execution.executionId;
    let phaseOneSafe = false;
    rememberAndReplace(Array.prototype, 'find', function poisonedFind() {
      hostileCalls += 1;
      return this[0];
    });
    try {
      const selectedResult = contract.fenceServiceCreditExecution({
        state: preparedB.state,
        executionId: expectedB,
        wallClockNowMs: 10001,
      });
      const selected = selectedResult.fenceTransitionCandidate;
      phaseOneSafe = hostileCalls === 0
        && safeOwnKeys(selectedResult).length === 1
        && safeOwnKeys(selectedResult)[0] === 'fenceTransitionCandidate'
        && selected.execution.executionId === expectedB
        && selected.state.executions[0].fencePhase === 'PREPARED'
        && selected.state.executions[1].fencePhase === 'MAY_HAVE_STARTED';
    } catch {
      phaseOneSafe = false;
    } finally {
      restore();
      hostileCalls = 0;
    }

    const arrayMethods = ['includes', 'map', 'filter', 'find', 'sort', 'every', 'push'];
    const objectMethods = [
      'keys',
      'values',
      'entries',
      'freeze',
      'hasOwn',
      'create',
      'defineProperty',
      'getOwnPropertyDescriptor',
      'getPrototypeOf',
    ];
    const reflectMethods = [
      'apply',
      'ownKeys',
      'getOwnPropertyDescriptor',
      'getPrototypeOf',
    ];
    const functionMethods = ['apply', 'call', 'bind'];
    const setMethods = ['has', 'add'];
    const hashPrototype = safeGetPrototypeOf(createHash('sha256'));
    for (let index = 0; index < arrayMethods.length; index += 1) {
      rememberAndReplace(Array.prototype, arrayMethods[index], poison);
    }
    rememberAndReplace(Array.prototype, Symbol.iterator, poison);
    for (let index = 0; index < objectMethods.length; index += 1) {
      rememberAndReplace(Object, objectMethods[index], poison);
    }
    for (let index = 0; index < reflectMethods.length; index += 1) {
      rememberAndReplace(Reflect, reflectMethods[index], poison);
    }
    for (let index = 0; index < functionMethods.length; index += 1) {
      rememberAndReplace(Function.prototype, functionMethods[index], poison);
    }
    rememberAndReplace(Array, 'isArray', poison);
    rememberAndReplace(Number, 'isSafeInteger', poison);
    rememberAndReplace(utilTypes, 'isProxy', poison);
    for (let index = 0; index < setMethods.length; index += 1) {
      rememberAndReplace(Set.prototype, setMethods[index], poison);
    }
    rememberAndReplace(String.prototype, 'includes', poison);
    rememberAndReplace(RegExp.prototype, 'test', poison);
    rememberAndReplace(RegExp.prototype, 'exec', poison);
    rememberAndReplace(JSON, 'stringify', poison);
    rememberAndReplace(hashPrototype, 'update', poison);
    rememberAndReplace(hashPrototype, 'digest', poison);
    rememberAndReplace(globalThis, 'Set', function PoisonedSet() {
      hostileCalls += 1;
      throw new Error('blocked');
    });
    rememberAndReplace(globalThis, 'String', poison);
    rememberAndDefine(Object.prototype, 'ledgerId', {
      configurable: true,
      enumerable: false,
      set: poison,
    });
    rememberAndDefine(Array.prototype, '0', {
      configurable: true,
      enumerable: false,
      set: poison,
    });

    let passed = false;
    try {
      const recreated = contract.createServiceCreditExecutionContract(options);
      const replayA = contract.prepareServiceCreditExecution({
        state: preparedB.state,
        request: requestA,
        policy,
        selectedDurationMs: 1000,
        wallClockStartMs: 10000,
      });
      const fencedBResult = contract.fenceServiceCreditExecution({
        state: replayA.state,
        executionId: expectedB,
        wallClockNowMs: 10001,
      });
      const fencedB = fencedBResult.fenceTransitionCandidate;
      const unknownB = contract.markServiceCreditExecutionUnknown({
        state: fencedB.state,
        executionId: expectedB,
        reason: 'LOST_CONTROL',
      });
      const sealedReplayA = contract.prepareServiceCreditExecution({
        state: unknownB.state,
        request: requestA,
        policy,
        selectedDurationMs: 1000,
        wallClockStartMs: 10000,
      });
      const late = contract.completeServiceCreditExecution({
        state: unknownB.state,
        executionId: expectedB,
        resultCommitment: 'sha256:' + 'c'.repeat(64),
        wallClockNowMs: null,
      });
      let conflict = null;
      let sealed = null;
      try {
        contract.prepareServiceCreditExecution({
          state: unknownB.state,
          request: changedA,
          policy,
          selectedDurationMs: 1000,
          wallClockStartMs: 10000,
        });
      } catch (error) {
        conflict = error;
      }
      try {
        contract.fenceServiceCreditExecution({
          state: unknownB.state,
          executionId: expectedA,
          wallClockNowMs: 10001,
        });
      } catch (error) {
        sealed = error;
      }
      const fixedConflict = conflict !== null
        && conflict.name === 'ServiceCreditExecutionContractError'
        && conflict.code === 'SERVICE_CREDIT_EXECUTION_CONTRACT_CONFLICT'
        && conflict.message === conflict.code
        && conflict.stack === 'ServiceCreditExecutionContractError: ' + conflict.code
        && !safeHasOwn(conflict, 'cause');
      const fixedSeal = sealed !== null
        && sealed.name === 'ServiceCreditExecutionContractError'
        && sealed.code === 'SERVICE_CREDIT_EXECUTION_CONTRACT_GENERATION_SEALED'
        && sealed.message === sealed.code
        && sealed.stack === 'ServiceCreditExecutionContractError: ' + sealed.code
        && !safeHasOwn(sealed, 'cause');
      passed = phaseOneSafe
        && hostileCalls === 0
        && recreated.generation.generationId === expectedGenerationId
        && replayA.replayed === true
        && replayA.execution.executionId === expectedA
        && fencedB.execution.executionId === expectedB
        && fencedB.state.executions[0].fencePhase === 'PREPARED'
        && fencedB.state.executions[1].fencePhase === 'MAY_HAVE_STARTED'
        && unknownB.winner === 'OUTCOME_UNKNOWN'
        && unknownB.state.generation.state === 'SEALED'
        && unknownB.state.generation.seal.executionId === expectedB
        && sealedReplayA.replayed === true
        && late.winner === 'OUTCOME_UNKNOWN'
        && fixedConflict
        && fixedSeal;
    } catch {
      passed = false;
    } finally {
      restore();
    }
    process.exit(passed ? 0 : 71);
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
    encoding: 'utf8',
  });
  assert.equal(result.stdout.length, 0);
  assert.equal(result.stderr.length, 0);
  assert.equal(result.status, 0);
});
