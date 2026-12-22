import { canonicalJson, sha256Hex } from './canonical.js';
import { commitServiceCreditExecutionResult } from './service-credit-execution-contract.js';

export const ISSUED_RECEIPT_COST_POLICY = 'execution-receipt-unit-v1';
const EMPTY_BODY = 'sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
export const ISSUED_RECEIPT_REQUEST = Object.freeze({
  modelVersion: 1, method: 'POST', routeId: 'service-credit.execute.v1',
  canonicalBodyDigest: EMPTY_BODY, selectedContentType: 'application/json',
});

function cachedReceipt(resultCode) {
  return { statusCode: 200, contentType: 'application/json', resultCode };
}

// All values here are ASCII. A receipt code and a result commitment each
// occupy one SHA-256 string. Count only the fields replaced on success.
const completed = 'SUCCEEDED'.length - 'NONE'.length + canonicalJson(EMPTY_BODY).length - 'null'.length;
export const ISSUED_RECEIPT_GROWTH = Object.freeze({
  request: 'SUCCEEDED'.length - 'EXECUTING'.length + canonicalJson(cachedReceipt(EMPTY_BODY)).length - 'null'.length,
  PREPARED: 'MAY_HAVE_STARTED'.length - 'PREPARED'.length + completed,
  MAY_HAVE_STARTED: completed,
});

// Callers have already captured the request's primitive fields.
export function matchesIssuedReceiptRequest(request) {
  const fixed = ISSUED_RECEIPT_REQUEST;
  return request.modelVersion === fixed.modelVersion && request.method === fixed.method
    && request.routeId === fixed.routeId && request.canonicalBodyDigest === fixed.canonicalBodyDigest
    && request.selectedContentType === fixed.selectedContentType;
}

export function issuedExecutionReceiptCode(executionId) {
  if (typeof executionId !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(executionId)) {
    throw new TypeError('ISSUED_PROVIDER_EXECUTION_SETUP');
  }
  return 'sha256:' + sha256Hex({ domain: 'zenon-x402-execution-receipt-v1', executionId });
}

/** The complete stored result, derived again from the execution identity. */
export function issuedExecutionReceiptResult(executionId) {
  return Object.freeze(cachedReceipt(issuedExecutionReceiptCode(executionId)));
}

// The execution contract binds the ID to the original and its timing.
// Derive the expected success independently of either cached value.
export function matchesIssuedReceiptExecution(row) {
  if (row.request.costUnits !== 1 || !matchesIssuedReceiptRequest(row.request)) return false;
  if (row.terminalClassification !== 'SUCCEEDED') return true;
  return row.resultCommitment === commitServiceCreditExecutionResult(issuedExecutionReceiptResult(row.executionId));
}
