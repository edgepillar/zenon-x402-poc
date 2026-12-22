import { types } from 'node:util';
import {
  ISSUED_RECEIPT_COST_POLICY,
  issuedExecutionReceiptResult,
  matchesIssuedReceiptRequest,
} from './service-credit-execution-receipt.js';

const F = Object.freeze, A = Reflect.apply;

function fail() { throw new TypeError('ISSUED_PROVIDER_INTERRUPTED_EXECUTIONS'); }

function isUnresolved(execution) {
  return execution.terminalClassification === 'NONE' || execution.terminalClassification === 'OUTCOME_UNKNOWN';
}

/**
 * What STATUS reports about the ledger. While a request is unresolved, the
 * ledger admits no other one. A request that is running right now also counts,
 * so only a value that stays above zero needs a restart and a resolution.
 */
export function summarizeIssuedProviderExecutions(executionState) {
  if (arguments.length !== 1) fail();
  return F({
    generation: executionState.generation.state,
    unresolved: executionState.executions.filter(isUnresolved).length,
  });
}

/**
 * Resolve the requests that an earlier process left unfinished.
 *
 * A receipt depends only on its execution identity and has no outside effect.
 * Computing it again gives the result that the interrupted request would have
 * returned, so the original keeps its one charge and can be replayed. This
 * holds for the receipt product only. Any other cost policy is refused.
 */
export function resolveInterruptedIssuedReceipts(port) {
  if (arguments.length !== 1 || port === null || typeof port !== 'object' || types.isProxy(port)) fail();
  const { costPolicyId, readExecutions, resolveExecutions } = port;
  if (costPolicyId !== ISSUED_RECEIPT_COST_POLICY) fail();
  const { revision, executionState } = A(readExecutions, undefined, []);
  const interrupted = executionState.executions.filter(isUnresolved);
  if (interrupted.some(({ request }) => request.costUnits !== 1 || !matchesIssuedReceiptRequest(request))) fail();
  const completions = interrupted
    .filter(({ fencePhase }) => fencePhase === 'MAY_HAVE_STARTED')
    .map(({ executionId }) => ({ executionId, cachedResult: issuedExecutionReceiptResult(executionId) }));
  const outcome = A(resolveExecutions, undefined, [{ expectedRevision: revision, completions }]);
  if (outcome.disposition !== (interrupted.length === 0 ? 'UNCHANGED' : 'APPLIED')
      || outcome.completedCount !== completions.length
      || outcome.noInvocationCount !== interrupted.length - completions.length) fail();
  return F({
    status: 'RESOLVED', completed: outcome.completedCount, released: outcome.noInvocationCount, authority: 'NONE',
  });
}
