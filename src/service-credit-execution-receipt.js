import { sha256Hex } from './canonical.js';
import { commitServiceCreditExecutionResult } from './service-credit-execution-contract.js';

export const ISSUED_RECEIPT_COST_POLICY = 'execution-receipt-unit-v1';
const EMPTY_BODY = 'sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

// Callers have already captured the request's primitive fields.
export function matchesIssuedReceiptRequest(request) {
  return request.modelVersion === 1 && request.method === 'POST'
    && request.routeId === 'service-credit.execute.v1'
    && request.canonicalBodyDigest === EMPTY_BODY && request.selectedContentType === 'application/json';
}

export function issuedExecutionReceiptCode(executionId) {
  if (typeof executionId !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(executionId)) {
    throw new TypeError('ISSUED_PROVIDER_EXECUTION_SETUP');
  }
  return 'sha256:' + sha256Hex({ domain: 'zenon-x402-execution-receipt-v1', executionId });
}

// The execution contract binds the ID to the original and its timing.
// Derive the expected success independently of either cached value.
export function matchesIssuedReceiptExecution(row) {
  if (row.request.costUnits !== 1 || !matchesIssuedReceiptRequest(row.request)) return false;
  if (row.terminalClassification !== 'SUCCEEDED') return true;
  return row.resultCommitment === commitServiceCreditExecutionResult({
    statusCode: 200, contentType: 'application/json', resultCode: issuedExecutionReceiptCode(row.executionId),
  });
}
