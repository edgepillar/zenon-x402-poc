import { Buffer } from 'node:buffer';
import { canonicalJson } from './canonical.js';
import { decodeNonDpApiCreditOperatorBootstrap } from './api-credit-operator-bootstrap.js';
import { decodeBuyerApiCreditCommand } from './buyer-original-funding-command.js';
import { captureNonDpOriginalFundingSignerPreparation } from './original-funding-signer-context-custody.js';
import { captureOriginalFundingSpendingSqliteProfile } from './original-funding-spending-sqlite-profile.js';
import { restoreOriginalPaymentCheckpoint } from './service-credit-pilot-original-payment-checkpoint.js';
import { captureApiCreditPurchasedGrantQuery } from './api-credit-purchased-grant-handoff.js';
import { prepareApiCreditGrantRecoveryProfile } from './api-credit-prepare-grant-recovery.js';

function refuse() { throw new TypeError('API_CREDIT_BUYER_RECOVERY_INPUTS_UNAVAILABLE'); }

/** Select both private history readers after prepare, before commit or POST.
 * Only the checkpoint comes from the prepare result. The caller must select
 * the commit pins independently. No handoff, provider reply or grant needed. */
export function prepareApiCreditBuyerRecoveryInputs(runText, signerText, prepareLine, commitLine, serializedCheckpoint) {
  if (arguments.length !== 5 || new.target) refuse();
  let bootstrap;
  try {
    bootstrap = decodeNonDpApiCreditOperatorBootstrap(runText);
    const run = JSON.parse(runText);
    const { maxLineBytes, maxInputBytes } = bootstrap.limits;
    const prepare = decodeBuyerApiCreditCommand(prepareLine, maxLineBytes);
    const commit = decodeBuyerApiCreditCommand(commitLine, maxLineBytes);
    if (prepare.operation !== 'prepare' || commit.operation !== 'commit' || prepare.id === commit.id
        || Buffer.byteLength(prepareLine) + Buffer.byteLength(commitLine) + 2 > maxInputBytes) refuse();

    const { resourceUrl, databasePath, allowedRoot, custodyPolicy } = run.configuration.storeOptions;
    const { originalDigest } = captureNonDpOriginalFundingSignerPreparation(prepare.input, resourceUrl);
    const { expectedPins, originalGrantQueryProfile } = commit.input;
    const { binding, originalBytes } = restoreOriginalPaymentCheckpoint(serializedCheckpoint, expectedPins);
    const request = prepare.input.originalRequest;
    if (prepare.input.plannerContext.readInput.payerAddress !== bootstrap.expectedIdentity.expectedAddress
        || prepare.input.challenge.paymentRequiredHeader !== run.paymentRequiredHeader
        || originalBytes.paymentRequirements !== run.paymentRequiredHeader
        || binding.requestId !== request.requestId || binding.contextId !== request.contextId
        || originalBytes.context !== request.contextBase64 || originalBytes.requestBody !== request.requestBodyBase64) refuse();

    const originalPayment = { resourceUrl, serializedCheckpoint, expectedPins };
    captureApiCreditPurchasedGrantQuery(bootstrap.product.purchase, originalGrantQueryProfile, originalPayment,
      Object.freeze({ caBase64: Buffer.from(run.publicCaPem, 'ascii').toString('base64'),
        maxTotalMs: run.configuration.serviceOptions.deadlineMs }));
    const fundingInspectionText = canonicalJson({ fundingInspectionVersion: 1, originalPayment,
      payerOptions: { databasePath, allowedRoot, custodyPolicy } });
    const grantQueryText = prepareApiCreditGrantRecoveryProfile(signerText, fundingInspectionText,
      run.purchaseExpectationJson, originalGrantQueryProfile);

    // Compare the reader's complete opening selection to the original writer.
    // A different store under the same account policy is not interchangeable.
    const { expectedOriginal, spendingFile } = JSON.parse(grantQueryText);
    const writer = captureOriginalFundingSpendingSqliteProfile(run.spendingFile.storageProfile);
    if (writer.mode !== 'CREATE_NEW' || expectedOriginal.paymentId !== run.spending.paymentId
        || expectedOriginal.originalDigest !== originalDigest
        || canonicalJson(spendingFile) !== canonicalJson({ ...run.spendingFile, storageProfile: {
          version: 1, mode: 'OPEN_EXISTING', databasePath: writer.databasePath, policy: writer.policy,
          ownerToken: writer.ownerToken } })) refuse();

    // These contain original payment bytes. Keep them out of ordinary JSON
    // and object spreads. Only explicit property reads select a private frame.
    return Object.freeze(Object.defineProperties({}, {
      fundingInspectionText: { value: fundingInspectionText },
      grantQueryText: { value: grantQueryText },
    }));
  } catch {
    refuse();
  } finally {
    bootstrap?.release();
  }
}
