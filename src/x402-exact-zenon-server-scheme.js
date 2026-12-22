import { sameResource } from './x402-wire.js';

/**
 * Zenon for the official x402 resource server (`@x402/core`).
 *
 * A price names the token and its atomic units, because ZNN is not pegged to the
 * dollar. The facilitator supplies the chain profile that every offer names. The
 * server settles before it runs the handler, because nobody can take back a
 * Zenon payment afterwards.
 */
export class ExactZenonServerScheme {
  #resources = new WeakMap();

  scheme = 'exact';
  defaultAssetTransferMethod = 'default';
  paymentFlows = { default: { supported: ['upfront'], default: 'upfront' } };

  schemeHooks = {
    // The buyer signs the resource too. A payment for another one is not for us.
    onBeforeSettle: async ({ paymentPayload, requirements }) => {
      const resource = this.#resources.get(requirements);
      if (resource !== undefined && sameResource(paymentPayload.resource, resource)) return undefined;
      return { abort: true, reason: 'invalid_exact_zenon_resource_mismatch' };
    },
  };

  async parsePrice({ amount, asset, extra }) {
    if (typeof amount !== 'string' || typeof asset !== 'string') {
      throw new Error('exact_zenon_price_needs_amount_and_asset');
    }
    return { amount, asset, extra };
  }

  validateFacilitatorSupport(network, { extra }) {
    return extra?.zenonChain === undefined ? `the facilitator names no chain for ${network}` : undefined;
  }

  async enhancePaymentRequirements(requirements, { extra }) {
    return { ...requirements, extra: { ...extra, ...requirements.extra } };
  }

  /** Remembers which resource each offer of a request belongs to. */
  async enrichPaymentRequiredResponse({ requirements, resourceInfo }) {
    for (const offer of requirements) this.#resources.set(offer, resourceInfo);
  }
}
