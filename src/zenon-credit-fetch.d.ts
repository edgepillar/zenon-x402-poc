import type { ZenonWallet, ZenonWalletOptions } from './zenon-wallet.js';

export interface ZenonCreditOptions extends ZenonWalletOptions {
  /** The address where the seller sells credits. */
  credits: string;
  /** Keeps the key and the name of the credit. Programs with the same file share it. */
  file: string;
}

/** A `fetch` that buys credits, uses them, and buys the next ones within the `limits`. */
export function createZenonCreditFetch(options: ZenonCreditOptions): CreditFetch;

/** The same for a wallet that is open already, with the limits of this wallet. */
export function createCreditFetchFor(wallet: ZenonWallet, options: Pick<ZenonCreditOptions, 'credits' | 'file' | 'limits'> & { onPayment?: () => void }): CreditFetch;

/** Works like `fetch`. Pass your own `request` id to repeat a request after a restart. */
export type CreditFetch = (
  url: string, init?: Omit<RequestInit, 'body'> & { body?: string | Uint8Array; request?: string },
) => Promise<Response>;

/** The same for a wallet that is open already, with the limits of this wallet. */
export function createFetchWithCreditsFor(wallet: ZenonWallet, options: Pick<ZenonWalletOptions, 'limits'> & { creditFolder?: string }): typeof fetch;

/** Like `createZenonFetch`, and it also buys the credits that a shop asks for. Their keys stay in `creditFolder`, `.runtime/credits` by default. */
export function createFetchWithCredits(options: ZenonWalletOptions & { creditFolder?: string }): typeof fetch;
