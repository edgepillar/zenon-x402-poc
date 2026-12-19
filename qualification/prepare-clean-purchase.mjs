// Public DATA only. Reconstruct the provider's challenge before an original
// payment exists. The buyer must independently select all purchase terms.
import { Buffer } from 'node:buffer';
import { canonicalJson } from '../src/canonical.js';
import { encodeB64Json } from '../src/x402-wire.js';
import { captureApiCreditPurchaseExpectation } from '../src/api-credit-purchase-expectation.js';
import { createFixedZenonFundingPolicy } from '../src/service-credit-zenon-fixed-funding-policy.js';
import { captureZenonFundingResourceConfiguration } from '../src/service-credit-zenon-funding-evidence.js';
import { projectStoredZenonFundingAuthorityProfile } from '../src/service-credit-zenon-funding-provider-attestation.js';

async function prepare() {
  if (process.argv.length !== 2 || process.stdout.isTTY) throw new TypeError();
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > 131072) throw new RangeError();
    chunks.push(chunk);
  }
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks, bytes));
  const { httpsPort, offer, selection, terms, authorityRecord, purchaseExpectation } = JSON.parse(text);
  if (text !== canonicalJson({ httpsPort, offer, selection, terms, authorityRecord, purchaseExpectation }) + '\n'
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
  process.stdout.write(canonicalJson({ paymentRequiredHeader, purchaseExpectationJson }) + '\n');
}

try {
  await prepare();
} catch {
  process.stderr.write('CLEAN_PURCHASE_PREPARATION_REFUSED\n');
  process.exitCode = 1;
}
