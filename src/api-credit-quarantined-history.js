import { canonicalJson, sha256Hex } from './canonical.js';
import { snapshotOriginalServiceRequestCustodyKey } from './service-credit-original-request-custody-contract.js';

// The stopped buyer knows the reply prefix and both inspection inputs.
// The comparison knows the independent payment and both output digests.
// Reconstruct the same private frame on either side without passing proofs.
export function quarantinedHistorySelection(originalPayment, fundingDigest, resultDigest, grantId, requests) {
  if (!Array.isArray(requests) || requests.length < 1 || requests.length > 100) refuse();
  const ids = new Set(), codes = new Set();
  const rows = requests.map(({ requestId, resultCode }, index) => {
    snapshotOriginalServiceRequestCustodyKey({ grantId, requestId });
    if (ids.has(requestId)) refuse();
    ids.add(requestId);
    if (index === requests.length - 1) {
      if (resultCode !== null) refuse();
    } else {
      if (typeof resultCode !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(resultCode) || codes.has(resultCode)) refuse();
      codes.add(resultCode);
    }
    return { requestId, resultCode };
  });
  const selection = { quarantinedHistoryVersion: 1, grantId, requests: rows };
  const comparisonDigest = sha256Hex({ domain: 'zenon-x402:quarantined-history-v1',
    originalPayment, fundingDigest, resultDigest, selection });
  return canonicalJson({ ...selection, comparisonDigest });
}

function refuse() { throw new TypeError('API_CREDIT_QUARANTINED_HISTORY'); }
