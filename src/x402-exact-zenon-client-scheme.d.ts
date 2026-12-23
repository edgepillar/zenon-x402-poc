import type { ZenonWallet } from './zenon-wallet.js';

/** Zenon for the official x402 client. The types fit any version of it, because they name only what is here. */
export class ExactZenonScheme {
  constructor(wallet: ZenonWallet);
  readonly scheme: 'exact';
  readonly schemeHooks: {
    onBeforePaymentCreation(context: { paymentRequired: object; selectedRequirements: object }): Promise<void>;
    onPaymentResponse(context: { paymentPayload: object; settleResponse?: object }): Promise<void>;
  };
  createPaymentPayload(x402Version: number, requirements: object): Promise<{ x402Version: number; payload: Record<string, unknown> }>;
}
