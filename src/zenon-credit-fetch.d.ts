import type { ZenonWalletOptions } from './zenon-wallet.js';

export interface ZenonCreditOptions extends ZenonWalletOptions {
  /** The address where the seller sells credits. */
  credits: string;
  /** Keeps the key and the name of the credit. */
  file: string;
}

/** A `fetch` that buys credits, uses them, and buys the next ones within the `limits`. */
export function createZenonCreditFetch(options: ZenonCreditOptions): (
  url: string, init?: Omit<RequestInit, 'body' | 'headers'> & {
    body?: string | Uint8Array; headers?: Record<string, string>; request?: string;
  },
) => Promise<Response>;
