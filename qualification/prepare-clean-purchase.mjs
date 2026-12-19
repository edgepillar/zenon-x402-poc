// Offline DATA only. Reconstruct the buyer challenge, optionally binding an
// existing synthetic original to the read-only grant lookup.
import { Buffer } from 'node:buffer';
import { canonicalJson } from '../src/canonical.js';
import { encodeB64Json } from '../src/x402-wire.js';
import { captureApiCreditPurchaseExpectation } from '../src/api-credit-purchase-expectation.js';
import { captureApiCreditOriginalGrantPayment } from '../src/api-credit-original-grant-query-profile.js';
import { captureFundingPostCheckpointData } from '../src/x402-original-payment-checkpoint-client.js';
import { captureServiceCreditOriginalFundingGrantQuery } from '../src/service-credit-original-funding-grant.js';
import { createFixedZenonFundingPolicy } from '../src/service-credit-zenon-fixed-funding-policy.js';
import { captureZenonFundingResourceConfiguration, deriveZenonFundingObserverTarget } from '../src/service-credit-zenon-funding-evidence.js';
import { projectStoredZenonFundingAuthorityProfile } from '../src/service-credit-zenon-funding-provider-attestation.js';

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
  const query = process.argv.length === 3 && process.argv[2] === '--grant-query';
  if ((!query && process.argv.length !== 2) || process.stdout.isTTY) throw new TypeError();
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > (query ? 524288 : 131072)) throw new RangeError();
    chunks.push(chunk);
  }
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks, bytes));
  const { httpsPort, offer, selection, terms, authorityRecord, purchaseExpectation, lookup } = JSON.parse(text);
  const input = { httpsPort, offer, selection, terms, authorityRecord, purchaseExpectation };
  if (query) {
    const { originalPayment, expectedPins, expectedAddress, expectedPublicKey, requestId } = lookup;
    input.lookup = { originalPayment, expectedPins, expectedAddress, expectedPublicKey, requestId };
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
  const result = query
    ? prepareGrantQuery(lookup, { offer, challenge, authorityProfile, resourceUrl }, paymentRequiredHeader)
    : { paymentRequiredHeader, purchaseExpectationJson };
  process.stdout.write(canonicalJson(result) + '\n');
}

try {
  await prepare();
} catch {
  process.stderr.write('CLEAN_PURCHASE_PREPARATION_REFUSED\n');
  process.exitCode = 1;
}
