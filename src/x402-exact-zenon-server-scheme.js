import { decodePaymentSignatureHeader } from '@x402/core/http';

import { ASKED, OFFERED } from './offered-resources.js';
import { sameResource, validateActiveUpfrontRequirement } from './x402-wire.js';

const ADDRESS = /^z1[0-9a-z]{38}$/;
const refuse = (code, message) => Object.assign(new Error(message), { code });

/**
 * The id under which a shop keeps the reply to a payment: the hash of its block. `payment` is the header `PAYMENT-SIGNATURE`, or
 * what is in it. Null for a payment on another network, such as one in USDC. If that comes twice, nobody says that it succeeded
 * before, so there is no reply to repeat. The official server reads the header in the same way, and a payment in another form fails here.
 */
export function paymentIdOf(payment) {
  const { accepted, payload } = typeof payment === 'string' ? decodePaymentSignatureHeader(payment) : payment;
  if (!accepted.network.startsWith('zenon:')) return null;
  const { hash } = payload.transaction;
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('This payment has no hash');
  return hash;
}

/** Without a length, only these methods are known to come without content. */
const EMPTY = ['GET', 'HEAD', 'DELETE', 'OPTIONS'];

function askedBy(request) {
  if (request?.adapter === undefined) return {};
  const { adapter } = request, method = String(request.method ?? adapter.getMethod()).toUpperCase(), length = adapter.getHeader('content-length');
  // Some adapters say null for a header that is not there.
  return { method, hasContent: adapter.getHeader('transfer-encoding') != null || (length == null ? !EMPTY.includes(method) : Number(length) !== 0) };
}

/**
 * Zenon for the official x402 resource server (`@x402/core`).
 *
 * A price names the token and its atomic units, because ZNN is not pegged to the
 * dollar. The facilitator supplies the chain profile that every offer names. The
 * server settles before it runs the handler, because nobody can take back a
 * Zenon payment afterwards.
 */
export class ExactZenonServerScheme {
  scheme = 'exact';
  defaultAssetTransferMethod = 'default';
  paymentFlows = { default: { supported: ['upfront'], default: 'upfront' } };

  schemeHooks = {
    // The buyer signs the resource too. A payment for another one is not for us.
    onBeforeSettle: async ({ paymentPayload, requirements }) => {
      const resource = OFFERED.get(requirements);
      if (resource !== undefined && sameResource(paymentPayload.resource, resource)) return undefined;
      return { abort: true, reason: 'invalid_exact_zenon_resource_mismatch' };
    },
  };

  async parsePrice({ amount, asset, extra }) {
    if (typeof amount !== 'string' || typeof asset !== 'string') {
      throw refuse('exact_zenon_price_needs_amount_and_asset', 'The price needs an amount and an asset, for example '
        + "{ amount: '100000', asset: 'zts1znnxxxxxxxxxxxxx9z4ulx' } for 0.001 ZNN. ZNN has no fixed value in dollars");
    }
    return { amount, asset, extra };
  }

  validateFacilitatorSupport(network, { extra }) {
    return extra?.zenonChain === undefined ? `the facilitator names no chain for ${network}` : undefined;
  }

  /** Completes an offer. The seller hears of a mistake at once, because buyers could only refuse it. */
  async enhancePaymentRequirements(requirements, { extra }) {
    const offer = { ...requirements, extra: { ...extra, ...requirements.extra } };
    if (!ADDRESS.test(offer.payTo)) throw refuse('exact_zenon_pay_to_needs_an_address', `payTo has to be the Zenon address that receives the money, not ${offer.payTo}`);
    validateActiveUpfrontRequirement(offer);
    return offer;
  }

  /** Remembers which resource each offer of a request belongs to, and how the request asks for it. */
  async enrichPaymentRequiredResponse({ requirements, resourceInfo, transportContext }) {
    const asked = askedBy(transportContext?.request);
    for (const offer of requirements) {
      OFFERED.set(offer, resourceInfo);
      ASKED.set(offer, asked);
    }
  }
}
