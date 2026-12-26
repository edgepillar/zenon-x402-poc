import type { ZenonWallet, ZenonWalletOptions } from './zenon-wallet.js';

/** A `fetch` that pays within the `limits` when a seller asks for it. */
export function createZenonFetch(options: ZenonWalletOptions): typeof fetch;

/** The same for a wallet that is open already, with the limits of this wallet. */
export function createFetchFor(wallet: ZenonWallet, limits: ZenonWalletOptions['limits']): typeof fetch;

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
