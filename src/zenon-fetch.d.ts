import type { ZenonWalletOptions } from './zenon-wallet.js';

/** A `fetch` that pays within the `limits` when a seller asks for it. */
export function createZenonFetch(options: ZenonWalletOptions): typeof fetch;
