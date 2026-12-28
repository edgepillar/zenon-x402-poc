import type { PaymentPayload } from '@x402/core/types';

import type { ZenonWallet, ZenonWalletOptions } from './zenon-wallet.js';

/** A `fetch` that pays within the `limits` when a seller asks for it. */
export function createZenonFetch(options: ZenonWalletOptions): typeof fetch;

/** The same for a wallet that is open already, with its limits. `onPayment` hears of each payment before the seller gets it. */
export function createFetchFor(
  wallet: ZenonWallet, limits: ZenonWalletOptions['limits'], onPayment?: (payment: PaymentPayload) => void,
): typeof fetch;

/** What the seller says about a payment. */
export interface Receipt {
  success: boolean;
  transaction?: string;
  network?: string;
  payer?: string;
  errorReason?: string;
}

/** The receipt of a reply, or null if there is none that somebody can read. It never fails. */
export function readReceipt(reply: { headers: Headers }): Receipt | null;

/** Says in one sentence why a request or a payment has failed and what helps, or gives null for an error that it does not know. */
export function explainFailure(error: unknown): string | null;
