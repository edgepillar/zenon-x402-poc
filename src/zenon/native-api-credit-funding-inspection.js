// SOURCE/PARSER ONLY. Existing SQLite/physical close acceptance remains OPEN.
import { types } from 'node:util';
import { consumeApiCreditFundingInspectionProfile, releaseApiCreditFundingInspectionProfile } from '../api-credit-funding-inspection-profile.js';
import { runApiCreditFundingSnapshotInspection, runApiCreditQuarantinedRequestInspection } from '../api-credit-funding-inspection-owner.js';

const F = Object.freeze;
export async function inspectNativeApiCreditFundingOriginal(profile, requireOpening) {
  if (arguments.length !== 2 || typeof requireOpening !== 'function' || types.isProxy(requireOpening) || !Object.isFrozen(requireOpening)) throw new TypeError('API_CREDIT_NATIVE_FUNDING_INSPECTION');
  try {
    requireOpening(); const captured = consumeApiCreditFundingInspectionProfile(profile);
    requireOpening();
    const store = await import('../service-credit-zenon-funding-post-v1-payer-recovery-sqlite-store.js');
    const batch = profile.fundingInspectionVersion === 3;
    const held = batch || profile.fundingInspectionVersion === 2;
    const inspect = held ? runApiCreditQuarantinedRequestInspection : runApiCreditFundingSnapshotInspection;
    const readSnapshot = F(c => {
      const options = { databasePath: c.databasePath, allowedRoot: c.allowedRoot, resourceUrl: c.fundingResourceUrl, custodyPolicy: c.custodyPolicy };
      if (!held) return store.readZenonFundingPayerFundingSnapshotV6(options);
      const { grantId, requestId } = c.original;
      if (batch) return store.readZenonFundingPayerQuarantinedHistoryV6(options, { grantId, requestId });
      return store.readZenonFundingPayerQuarantinedRequestV6(options, { grantId, requestId });
    });
    return inspect(F({ profile: captured, readSnapshot, requireOpening }));
  } finally { releaseApiCreditFundingInspectionProfile(profile); }
}
