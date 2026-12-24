import type { ZenonWallet, ZenonWalletOptions } from './zenon-wallet.js';

/** A `fetch` that pays within the `limits` when a seller asks for it. */
export function createZenonFetch(options: ZenonWalletOptions): typeof fetch;

/** The same for a wallet that is open already, with the limits of this wallet. */
export function createFetchFor(wallet: ZenonWallet, limits: ZenonWalletOptions['limits']): typeof fetch;
