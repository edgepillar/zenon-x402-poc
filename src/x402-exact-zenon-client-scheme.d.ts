import type { SchemeNetworkClient } from '@x402/core/types';

import type { ZenonWallet } from './zenon-wallet.js';

export interface ExactZenonScheme extends SchemeNetworkClient {}

/** Zenon for the official x402 client. */
export class ExactZenonScheme {
  constructor(wallet: ZenonWallet);
}
