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

    // The profile decoder supplies the initial token for a new store and
    // preserves the exact owner, epoch and revision floor for an existing one.
    // Only the reader's open mode is fixed here.
    const { expectedOriginal, spendingFile } = JSON.parse(grantQueryText);
    const writer = captureOriginalFundingSpendingSqliteProfile(run.spendingFile.storageProfile);
    const reader = { ...run.spendingFile, storageProfile: { ...writer, mode: 'OPEN_EXISTING' } };
    if (expectedOriginal.paymentId !== run.spending.paymentId || expectedOriginal.originalDigest !== originalDigest
        || canonicalJson(spendingFile) !== canonicalJson(reader)) refuse();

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
