// Shared closed receipt DATA. No store, proof, clock or grant authority.
import { types } from 'node:util';
import { canonicalJson } from './canonical.js';
const F=Object.freeze,D=Object.getOwnPropertyDescriptor;
const RECEIPT = ['expiredFundingVersion', 'status', 'transactionHash', 'sourceSettlementId', 'fundingCommitment',
  'expiresAt', 'eligibilityObservedAt', 'paymentAt', 'grantActivation', 'grantExistence', 'deliveryLiability',
  'serviceDelivery', 'compensation', 'verification', 'mayStartPayment', 'maySignPayment', 'mayDispatchService',
  'mayActivateGrant', 'mayStartCompensation', 'authority'];
const FIXED = F({
  expiredFundingVersion: 1, status: 'FUNDED_NO_NEW_GRANT', paymentAt: null,
  grantActivation: 'NOT_ENTERED_THIS_OPERATION', grantExistence: 'NOT_QUERIED',
  deliveryLiability: 'RECONCILIATION_REQUIRED', serviceDelivery: 'NOT_ESTABLISHED',
  compensation: 'NOT_ESTABLISHED', verification: 'SELECTED_ORIGINAL_VERIFIER',
  mayStartPayment: false, maySignPayment: false, mayDispatchService: false,
  mayActivateGrant: false, mayStartCompensation: false, authority: 'NONE',
});
const FIXED_KEYS = F(Object.keys(FIXED));

// Every field is ASCII. Sorting the keys does not change the wire length.
// Non-hex padding measures the three identities without creating a receipt.
export function maximumIssuedExpiredFundingResultBytes() {
  if (arguments.length !== 0) fail();
  const width = 'x'.repeat(64);
  return canonicalJson({ ...FIXED, transactionHash: width, sourceSettlementId: 'settlement_' + width,
    fundingCommitment: 'sha256:' + width, expiresAt: Number.MAX_SAFE_INTEGER,
    eligibilityObservedAt: Number.MAX_SAFE_INTEGER }).length;
}
function fail(){throw new TypeError('ISSUED_EXPIRED_ORIGINAL_FUNDING');}
function own(value, key) {
  if (value === null || typeof value !== 'object' || types.isProxy(value) || Object.getPrototypeOf(value) !== Object.prototype) fail();
  const d = D(value, key); if (!d?.enumerable || !Object.hasOwn(d, 'value')) fail(); return d.value;
}
function fields(value, keys) {
  const out = {}; for (const key of keys) out[key] = own(value, key);
  if (Reflect.ownKeys(value).length !== keys.length) fail(); return out;
}
function integer(value, minimum = 0) { if (!Number.isSafeInteger(value) || Object.is(value, -0) || value < minimum) fail(); return value; }
function matches(re, value) { return typeof value === 'string' && re.exec(value)?.[0] === value; }

export function captureIssuedExpiredFundingResult(input, expected) {
  if (arguments.length !== 2) fail(); const r = fields(input, RECEIPT), e = fields(expected, ['transactionHash', 'fundingCommitment', 'expiresAt']);
  if (r.transactionHash !== e.transactionHash
      || !matches(/^[0-9a-f]{64}$/, r.transactionHash) || !matches(/^settlement_[0-9a-f]{64}$/, r.sourceSettlementId)
      || r.fundingCommitment !== e.fundingCommitment || !matches(/^sha256:[0-9a-f]{64}$/, r.fundingCommitment)
      || integer(r.expiresAt, 1) !== e.expiresAt || integer(r.eligibilityObservedAt) < r.expiresAt) fail();
  for (const key of FIXED_KEYS) if (r[key] !== FIXED[key]) fail();
  return F(r);
}
