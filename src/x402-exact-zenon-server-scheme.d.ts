/** What the facilitator says about a network. */
interface Kind {
  extra?: Record<string, unknown>;
}

/**
 * The id under which a shop keeps the reply to a payment, from the header `PAYMENT-SIGNATURE` or from what is in it. Null for a payment on
 * another network, such as one in USDC, whose reply nobody can ask for twice.
 */
export function paymentIdOf(payment: string | object): string | null;

/** Zenon for the official x402 resource server. The types fit any version of it, because they name only what is here. */
export class ExactZenonServerScheme {
  constructor();
  readonly scheme: 'exact';
  readonly defaultAssetTransferMethod: 'default';
  readonly paymentFlows: { readonly default: { readonly supported: readonly ['upfront']; readonly default: 'upfront' } };
  readonly schemeHooks: {
    onBeforeSettle(context: { paymentPayload: object; requirements: object }): Promise<{ abort: true; reason: string } | undefined>;
  };
  parsePrice(price: unknown): Promise<{ amount: string; asset: string; extra?: Record<string, unknown> }>;
  validateFacilitatorSupport(network: string, kind: Kind): string | undefined;
  enhancePaymentRequirements<Offer extends object>(offer: Offer, kind: Kind): Promise<Offer>;
  enrichPaymentRequiredResponse(context: { requirements: readonly object[]; resourceInfo: object }): Promise<void>;
}
