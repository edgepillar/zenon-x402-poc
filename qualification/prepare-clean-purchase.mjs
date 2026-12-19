// Offline DATA only. Prepare the challenge, an independently pinned
// synthetic payment or the unsigned read-only grant lookup.
import { Buffer } from 'node:buffer';
import { canonicalJson } from '../src/canonical.js';
import { encodeB64Json } from '../src/x402-wire.js';
import { captureApiCreditPurchaseExpectation } from '../src/api-credit-purchase-expectation.js';
import { captureApiCreditOriginalGrantPayment } from '../src/api-credit-original-grant-query-profile.js';
import { captureApiCreditFundingOriginal } from '../src/api-credit-funding-inspection-profile.js';
import { captureFundingPostCheckpointData } from '../src/x402-original-payment-checkpoint-client.js';
import { captureZenonDynamicPlasmaFundingPostPreparationInput } from '../src/zenon/dynamic-plasma-funding-post-preparation-input.js';
import { assembleZenonDynamicPlasmaOriginalFundingDataV2 } from '../src/zenon/dynamic-plasma-original-funding-data.js';
import { captureNonDpFusedResourcePolicy } from '../src/zenon/non-dp-fused-resource-policy.js';
import { captureServiceCreditOriginalFundingGrantQuery } from '../src/service-credit-original-funding-grant.js';
import { createFixedZenonFundingPolicy } from '../src/service-credit-zenon-fixed-funding-policy.js';
import { captureZenonFundingResourceConfiguration, deriveZenonFundingObserverTarget } from '../src/service-credit-zenon-funding-evidence.js';
import { projectStoredZenonFundingAuthorityProfile } from '../src/service-credit-zenon-funding-provider-attestation.js';

function prepareOriginalPayment(candidate, holderId, resourceUrl, paymentRequired, paymentRequiredHeader) {
  const { originalUnsignedBlock, accountBlock, funding, expectedAddress, expectedPublicKey, expectedPins } = candidate;
  const { originalRequest, compiledSporkIds, policy, runtimeContextDigest } = funding;
  const { maxFusedPlasma } = captureNonDpFusedResourcePolicy(policy);
  if (expectedAddress !== holderId) throw new TypeError();
  // Only the fixed fusion-only shape used by the clean scenario. Never
  // repair either retained block or infer the unsigned one from the other.
  for (const block of [originalUnsignedBlock, accountBlock]) {
    if (block.difficulty !== 0 || block.nonce !== '0000000000000000'
        || block.fusedPlasma < 1 || block.fusedPlasma > maxFusedPlasma
        || block.address !== expectedAddress || block.publicKey !== expectedPublicKey) throw new TypeError();
  }
  const readInput = {
    observedUserSendReadVersion: 3, phase: 'UNSIGNED', payerAddress: expectedAddress,
    paymentRequired, accepted: paymentRequired.accepts[0], compiledSporkIds, policy, runtimeContextDigest,
  };
  const original = captureZenonDynamicPlasmaFundingPostPreparationInput({
    originalRequest, plannerContext: { plannerContextVersion: 7, readInput },
    challenge: { status: 'PAYMENT_REQUIRED', resourceUrl, paymentRequired, paymentRequiredHeader },
  }, resourceUrl);
  const packet = assembleZenonDynamicPlasmaOriginalFundingDataV2(
    original, { originalUnsignedBlock, accountBlock }, resourceUrl,
  );
  if (canonicalJson(packet.expectedPins) !== canonicalJson(expectedPins)) throw new TypeError();
  const payment = { resourceUrl, serializedCheckpoint: packet.serializedCheckpoint, expectedPins };
  const checked = captureApiCreditFundingOriginal(payment);
  if (checked.holderId !== holderId || checked.checkpoint.originalBytes.paymentRequirements !== paymentRequiredHeader) {
    throw new TypeError();
  }
  return { originalPayment: canonicalJson(payment), authority: packet.authority, signatureValidation: packet.signatureValidation };
}

function prepareGrantQuery(lookup, funding, paymentRequiredHeader) {
  const { originalPayment, expectedPins, expectedAddress, expectedPublicKey, requestId } = lookup;
  if (typeof originalPayment !== 'string' || Buffer.byteLength(originalPayment) > 65536) throw new TypeError();
  const payment = JSON.parse(originalPayment);
  if (canonicalJson(payment) !== originalPayment || payment.resourceUrl !== funding.resourceUrl
      || canonicalJson(payment.expectedPins) !== canonicalJson(expectedPins)) throw new TypeError();
  const { payload } = captureFundingPostCheckpointData(payment);
  if (payload.transaction.publicKey !== expectedPublicKey) throw new TypeError();

  const transactionHash = expectedPins.binding.paymentHash;
  const { transactionId, network, asset, amount, payee, offerId, offerVersion, capabilityCommitment,
    paymentResourceDigest, paymentRequirementDigest, paymentIntentDigest, grantFundingCommitment,
  } = deriveZenonFundingObserverTarget({ ...funding, payer: expectedAddress, transactionHash });
  const checked = captureApiCreditOriginalGrantPayment(payment, {
    transactionId, network, chainProfile: funding.authorityProfile.chainProfile, asset, amount, payee,
    offerId, offerVersion, holderId: expectedAddress, capabilityCommitment, paymentResourceDigest,
    paymentRequirementDigest, paymentIntentDigest, grantFundingCommitment,
  });
  if (checked.paymentRequirements !== paymentRequiredHeader || checked.paymentHash !== transactionHash) {
    throw new TypeError();
  }
  const { grant, request } = captureServiceCreditOriginalFundingGrantQuery({
    queryVersion: 1, requestId, originalFunding: checked.identity,
  });
  return { originalFunding: canonicalJson(checked.identity), grant, request };
}

async function prepare() {
  const mode = process.argv[2];
  if (process.stdout.isTTY || (process.argv.length !== 2
      && (process.argv.length !== 3 || !['--grant-query', '--original-payment'].includes(mode)))) throw new TypeError();
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > (mode ? 524288 : 131072)) throw new RangeError();
    chunks.push(chunk);
  }
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks, bytes));
  const { httpsPort, offer, selection, terms, authorityRecord, purchaseExpectation, lookup, candidate } = JSON.parse(text);
  const input = { httpsPort, offer, selection, terms, authorityRecord, purchaseExpectation };
  if (mode === '--grant-query') {
    const { originalPayment, expectedPins, expectedAddress, expectedPublicKey, requestId } = lookup;
    input.lookup = { originalPayment, expectedPins, expectedAddress, expectedPublicKey, requestId };
  } else if (mode === '--original-payment') {
    const { originalUnsignedBlock, accountBlock, funding, expectedAddress, expectedPublicKey, expectedPins } = candidate;
    const { originalRequest, compiledSporkIds, policy, runtimeContextDigest } = funding;
    input.candidate = { originalUnsignedBlock, accountBlock, expectedAddress, expectedPublicKey, expectedPins,
      funding: { originalRequest, compiledSporkIds, policy, runtimeContextDigest } };
  }
  if (text !== canonicalJson(input) + '\n'
      || !Number.isInteger(httpsPort) || httpsPort < 1024 || httpsPort > 65535) throw new TypeError();
  const resourceUrl = 'https://127.0.0.1:' + httpsPort + '/funding';

  // Compare the record to the buyer's selected digest without importing a key.
  const authorityProfile = projectStoredZenonFundingAuthorityProfile(
    authorityRecord, purchaseExpectation.authorityProfile.recordDigest,
  );
  const purchaseExpectationJson = canonicalJson(purchaseExpectation);
  if (purchaseExpectationJson !== canonicalJson({
    purchaseExpectationVersion: 1, offer, selection, terms, authorityProfile,
  })) throw new TypeError();
  const { challenge } = captureZenonFundingResourceConfiguration({
    offer, selection, resourceUrl, authorityProfile,
    deriveFundingTerms: createFixedZenonFundingPolicy({ offer, selection, terms }),
  });
  // The buyer checkpoint retains the exact wire bytes. The provider separately
  // canonicalizes its own intake frame. Never substitute that frame here.
  const paymentRequiredHeader = encodeB64Json(challenge.paymentRequired, { maxEncodedBytes: 5464 });
  captureApiCreditPurchaseExpectation(purchaseExpectationJson, paymentRequiredHeader, resourceUrl);
  let result;
  if (mode === '--original-payment') {
    result = prepareOriginalPayment(candidate, selection.holderId, resourceUrl, challenge.paymentRequired, paymentRequiredHeader);
  } else if (mode === '--grant-query') {
    result = prepareGrantQuery(lookup, { offer, challenge, authorityProfile, resourceUrl }, paymentRequiredHeader);
  } else {
    result = { paymentRequiredHeader, purchaseExpectationJson };
  }
  process.stdout.write(canonicalJson(result) + '\n');
}

try {
  await prepare();
} catch {
  process.stderr.write('CLEAN_PURCHASE_PREPARATION_REFUSED\n');
  process.exitCode = 1;
}
