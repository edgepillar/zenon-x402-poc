import { canonicalJson, sha256Hex } from './canonical.js';
import { snapshotOriginalServiceRequestCustodyKey } from './service-credit-original-request-custody-contract.js';

// Custody rows have no issue sequence. Compare by ID here, leaving the
// original order intact for the independent provider close comparison.
export function heldHistoryDigest(grantId, requests) {
  const sorted = [...requests].sort((a, b) => a.requestId < b.requestId ? -1 : a.requestId > b.requestId ? 1 : 0);
  return 'sha256:' + sha256Hex('zenon-x402:v6-quarantined-history-v1\0' + canonicalJson({ grantId, requests: sorted }));
}

// The stopped buyer knows the reply prefix and both inspection inputs.
// The comparison knows the independent payment and both output digests.
// Reconstruct the same private frame on either side without passing proofs.
export function quarantinedHistorySelection(originalPayment, fundingDigest, resultDigest, grantId, requests, batchDigest = null) {
  if (!Array.isArray(requests) || requests.length < 1 || requests.length > 100) refuse();
  const ids = new Set(), codes = new Set();
  const batch = batchDigest !== null;
  const rows = requests.map(({ requestId, resultCode, requestDigest }, index) => {
    snapshotOriginalServiceRequestCustodyKey({ grantId, requestId });
    if (ids.has(requestId)) refuse();
    ids.add(requestId);
    if (index === requests.length - 1) {
      if (resultCode !== null) refuse();
    } else {
      if (typeof resultCode !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(resultCode) || codes.has(resultCode)) refuse();
      codes.add(resultCode);
    }
    if (batch && (typeof requestDigest !== 'string' || !/^[0-9a-f]{64}$/.test(requestDigest))) refuse();
    return { requestId, resultCode, ...(batch && { requestDigest }) };
  });
  if (batch && heldHistoryDigest(grantId, rows) !== batchDigest) refuse();
  const selection = { quarantinedHistoryVersion: batch ? 2 : 1, grantId, requests: rows };
  const comparisonDigest = sha256Hex({ domain: batch ? 'zenon-x402:quarantined-history-v2' : 'zenon-x402:quarantined-history-v1',
    originalPayment, fundingDigest, resultDigest, selection });
  return canonicalJson({ ...selection, comparisonDigest });
}

function refuse() { throw new TypeError('API_CREDIT_QUARANTINED_HISTORY'); }
