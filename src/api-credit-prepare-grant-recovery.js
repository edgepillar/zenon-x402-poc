import { Buffer } from 'node:buffer';
import { canonicalJson, sha256Hex } from './canonical.js';
import { decodeApiCreditSignerInspectionProfile } from './api-credit-signer-inspection-profile.js';
import { decodeApiCreditFundingInspectionProfile } from './api-credit-funding-inspection-profile.js';
import { decodeApiCreditOriginalGrantQueryProfile } from './api-credit-original-grant-query-profile.js';
import { decodeApiCreditStoredGrantQueryProfile, consumeApiCreditStoredGrantQueryProfile }
  from './api-credit-stored-grant-query-profile.js';
import { claimApiCreditPurchasedGrantRecoverySelection, bindApiCreditPurchasedGrantRecoveryProfile }
  from './api-credit-purchased-grant-recovery.js';

function refuse() { throw new TypeError('API_CREDIT_GRANT_RECOVERY_SELECTION_UNAVAILABLE'); }

/**
 * Prepare the private V3 history selection before committing the original.
 * The caller supplies independent inspection inputs and the exact V1 text
 * selected for commit. Never derive these inputs from the row being checked.
 * No file, lookup, proof generation or payment operation is available here.
 */
export function prepareApiCreditGrantRecoveryProfile(signerText, fundingText, purchaseExpectationJson, readyText) {
  if (arguments.length !== 4 || new.target || typeof purchaseExpectationJson !== 'string'
      || Buffer.byteLength(purchaseExpectationJson) > 32768) refuse();
  let signer, funding, ready, stored;
  try {
    signer = decodeApiCreditSignerInspectionProfile(signerText);
    if (signer.signerInspectionVersion !== 3) refuse();
    funding = decodeApiCreditFundingInspectionProfile(fundingText);
    ready = decodeApiCreditOriginalGrantQueryProfile(readyText);
    if (ready.originalGrantQueryVersion !== 1 || signer.fundingResourceUrl !== funding.fundingResourceUrl
        || ready.fundingResourceUrl !== funding.fundingResourceUrl || ready.paymentHash !== funding.paymentHash
        || ready.checkpointDigest !== funding.checkpointDigest) refuse();

    // Only project the validated canonical inputs. Preserve the complete
    // transport and proof selection by digest, without copying it to V3.
    const { spendingFile, expectedOriginal } = JSON.parse(signerText);
    const { originalPayment } = JSON.parse(fundingText);
    const text = canonicalJson({
      originalGrantQueryVersion: 3, spendingFile, originalPayment, purchaseExpectationJson,
      expectedOriginal: { ...expectedOriginal, paymentHash: funding.paymentHash, requestId: ready.requestId,
        checkpointDigest: funding.checkpointDigest, queryDigest: ready.queryDigest, profileDigest: sha256Hex(readyText) },
    });

    // Use the recovery reader's own policy and exact purchase checks before
    // returning any bytes. Its one-use selection is private to this preflight.
    stored = decodeApiCreditStoredGrantQueryProfile(text);
    const selected = consumeApiCreditStoredGrantQueryProfile(stored);
    claimApiCreditPurchasedGrantRecoverySelection(selected.purchaseSelection, selected.expectedOriginal,
      selected.fileConfiguration.storageProfile.policy.accountId);
    bindApiCreditPurchasedGrantRecoveryProfile(selected.purchaseSelection, readyText);
    return text;
  } catch {
    refuse();
  } finally {
    stored?.release();
    ready?.release();
    funding?.release();
    signer?.release();
  }
}
