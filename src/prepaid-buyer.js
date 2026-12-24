import { createHash, createPublicKey, sign } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

import { canonicalJson } from './canonical.js';
import {
  createServiceCreditCapabilitySigningBytes, deriveServiceCreditCapabilityCommitment,
} from './service-credit-capability.js';
import { REQUEST_START_WINDOW_MS, SERVICE_CREDIT_HTTP_PATH, SERVICE_CREDIT_HTTP_ROUTE_ID } from './service-credit-http.js';
import { captureServiceCreditOriginalFundingGrantQuery } from './service-credit-original-funding-grant.js';
import {
  captureOriginalFundingGrantHttpResponse, captureOriginalFundingGrantRoute, createOriginalFundingGrantWireRequest,
} from './service-credit-original-grant-http-binding.js';
import { createFixedZenonFundingPolicy } from './service-credit-zenon-fixed-funding-policy.js';
import { captureZenonFundingResourceConfiguration } from './service-credit-zenon-funding-evidence.js';
import {
  parseZenonFundingProviderAttestationAuthorityRecord,
} from './service-credit-zenon-funding-provider-attestation.js';

const ATTEMPTS = 3;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const digest = (domain, value) => `sha256:${sha256(`${domain}\0${canonicalJson(value)}`)}`;

/** The public half of the key that signs the requests, as a provider's settings need it. */
export const capabilityPublicKey = key => (
  createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url')
);

function prove(capabilityKey, request) {
  const { grantId, requestId, maxCostUnits } = request;
  return {
    proofVersion: 1,
    grantId,
    requestId,
    publicKey: capabilityPublicKey(capabilityKey),
    maxCostUnits,
    signature: sign(null, createServiceCreditCapabilitySigningBytes(request), capabilityKey).toString('base64url'),
  };
}

/** The Authorization header that spends one request of a grant. */
export function authorizeServiceRequest(capabilityKey, grantId, requestId) {
  const proof = prove(capabilityKey, {
    modelVersion: 1,
    grantId,
    requestId,
    method: 'POST',
    routeId: SERVICE_CREDIT_HTTP_ROUTE_ID,
    canonicalBodyDigest: `sha256:${sha256('')}`,
    selectedContentType: 'application/json',
    maxCostUnits: 1,
  });
  return `ServiceCredit ${Buffer.from(canonicalJson(proof)).toString('base64url')}`;
}

/** The signed question for the grant that a payment bought. Only its buyer gets an answer. */
export function createGrantQuery(capabilityKey, { offerId, offerVersion, holderId, capabilityCommitment }, payment) {
  const { resource, accepted: { network, asset, amount, payTo, extra }, payload } = payment;
  const query = {
    queryVersion: 1,
    requestId: 'grant.lookup',
    originalFunding: {
      transactionId: `zenontx:${payload.transaction.hash}`,
      network,
      chainProfile: extra.zenonChain,
      asset,
      amount,
      payee: payTo,
      offerId,
      offerVersion,
      holderId,
      capabilityCommitment,
      paymentResourceDigest: digest('zenon-x402-service-credit-payment-resource-v1', resource),
      paymentRequirementDigest: digest('zenon-x402-service-credit-payment-requirement-v1', payment.accepted),
      paymentIntentDigest: `sha256:${payload.intentDigest}`,
      grantFundingCommitment: `sha256:${resource.tags[1]}${resource.tags[2]}`,
    },
  };
  const { request } = captureServiceCreditOriginalFundingGrantQuery(query);
  return { query, digest: request.canonicalBodyDigest, proof: prove(capabilityKey, request) };
}

/** The only challenge that fits the offer. It commits to the buyer, the number of requests and the expiry. */
function expectedChallenge({ resourceUrl, requests, expiresAt, requirement, provider: { offer, authorityRecord }, ...selected }) {
  const { offerId, offerVersion, holderId, capabilityCommitment } = selected, { fundingPolicyId, fundingPolicyVersion } = offer;
  const selection = { offerId, offerVersion, holderId, capabilityCommitment };
  return captureZenonFundingResourceConfiguration({
    offer,
    selection,
    resourceUrl,
    deriveFundingTerms: createFixedZenonFundingPolicy({
      offer, selection, terms: { fundingPolicyId, fundingPolicyVersion, totalUnits: requests, expiresAt, requirement },
    }),
    authorityProfile: parseZenonFundingProviderAttestationAuthorityRecord(authorityRecord).authorityProfile,
  }).challenge.paymentRequired;
}

/**
 * Buys one offer with the official x402 client and uses its requests. The offer is
 * the file `offer.json` of the provider. Every step can be repeated: the same
 * payment is taken once, and the same request ID costs once.
 */
export class PrepaidBuyer {
  #offer;
  #client;
  #capabilityKey;

  /** `client` is an `x402HTTPClient` with the Zenon scheme and the buyer's own limit. */
  constructor({ offer, client, capabilityKey }) {
    this.#offer = offer;
    this.#client = client;
    this.#capabilityKey = capabilityKey;
  }

  /** Signs a payment for exactly this offer and sends nothing. Keep it before `pay`. */
  async preparePayment() {
    const { resourceUrl, capabilityCommitment, holderId } = this.#offer;
    const own = deriveServiceCreditCapabilityCommitment({ publicKey: capabilityPublicKey(this.#capabilityKey) });
    if (capabilityCommitment !== own) throw new Error('the offer is for the key of another buyer');
    const { headers } = await fetch(resourceUrl, { method: 'POST' });
    const challenge = this.#client.getPaymentRequiredResponse(name => headers.get(name));
    if (canonicalJson(challenge) !== canonicalJson(expectedChallenge(this.#offer))) {
      throw new Error('the provider asks for something else than its offer');
    }
    const payment = await this.#client.createPaymentPayload(challenge);
    if (payment.payload.transaction.address !== holderId) throw new Error('the offer is for another wallet');
    return payment;
  }

  /** Sends the payment. Returns null, or the reason if the provider refused it. */
  async pay(payment) {
    const { status, headers } = await fetch(this.#offer.resourceUrl, {
      method: 'POST', headers: this.#client.encodePaymentSignatureHeader(payment),
    });
    if (status === 202) return null;
    if (status === 402) return this.#client.getPaymentRequiredResponse(name => headers.get(name)).error;
    throw Object.assign(new Error(`the provider did not take the payment (${status}). Start again to send the same one`), { status });
  }

  /** The grant that the payment bought. Null until the provider has activated it, and while it is busy. */
  async findGrant(payment) {
    const { query, proof } = createGrantQuery(this.#capabilityKey, this.#offer, payment);
    const { paymentResourceDigest } = query.originalFunding;
    const route = captureOriginalFundingGrantRoute(this.#offer.resourceUrl, paymentResourceDigest);
    const { url, headers: { 'Content-Length': _, ...headers } } = createOriginalFundingGrantWireRequest(route, query, proof);
    const reply = await fetch(url, { headers });
    if (reply.status === 503) return null;
    const { record } = captureOriginalFundingGrantHttpResponse({
      statusCode: reply.status, rawHeaders: [...reply.headers].flat(), body: await reply.text(),
    }, query.originalFunding);
    return record;
  }

  /**
   * Uses one request and returns its result. A request counts once, however often it is sent. So
   * this sends it again while the provider is busy, for example with too many in one second.
   */
  async request(grantId, requestId) {
    const url = new URL(SERVICE_CREDIT_HTTP_PATH, this.#offer.resourceUrl);
    for (let attempt = 1; ; attempt += 1) {
      const reply = await fetch(url, {
        method: 'POST', headers: { Authorization: authorizeServiceRequest(this.#capabilityKey, grantId, requestId) },
      });
      if (reply.status === 200) return reply.json();
      await reply.body?.cancel();
      const { status } = reply;
      if (status !== 503 || attempt === ATTEMPTS) {
        throw Object.assign(new Error(`the provider did not serve ${requestId} (${status})`), { status });
      }
      await sleep(REQUEST_START_WINDOW_MS + 100);
    }
  }
}
