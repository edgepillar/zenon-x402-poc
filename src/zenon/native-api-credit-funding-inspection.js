// SOURCE/PARSER ONLY. Existing SQLite/physical close acceptance remains OPEN.
import { types } from 'node:util';
import { consumeApiCreditFundingInspectionProfile, releaseApiCreditFundingInspectionProfile } from '../api-credit-funding-inspection-profile.js';
import { runApiCreditFundingSnapshotInspection } from '../api-credit-funding-inspection-owner.js';

const F = Object.freeze;
export async function inspectNativeApiCreditFundingOriginal(profile, requireOpening) {
  if (arguments.length !== 2 || typeof requireOpening !== 'function' || types.isProxy(requireOpening) || !Object.isFrozen(requireOpening)) throw new TypeError('API_CREDIT_NATIVE_FUNDING_INSPECTION');
  try {
    requireOpening(); const captured = consumeApiCreditFundingInspectionProfile(profile);
    requireOpening(); const { readZenonFundingPayerFundingSnapshotV6 } =
      await import('../service-credit-zenon-funding-post-v1-payer-recovery-sqlite-store.js');
    const readSnapshot = F(c => readZenonFundingPayerFundingSnapshotV6({
      databasePath: c.databasePath, allowedRoot: c.allowedRoot, resourceUrl: c.fundingResourceUrl, custodyPolicy: c.custodyPolicy,
    }));
    return runApiCreditFundingSnapshotInspection(F({ profile: captured, readSnapshot, requireOpening }));
  } finally { releaseApiCreditFundingInspectionProfile(profile); }
}
