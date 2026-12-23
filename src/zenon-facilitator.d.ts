import type { FacilitatorClient } from '@x402/core/server';

export interface ZenonFacilitatorOptions {
  /** The settings of the network. `process.env` by default. */
  environment?: Record<string, string | undefined>;
  /** Remembers the used payments. `.runtime/facilitator` by default. Only one program may use it. */
  folder?: string;
}

/** Checks payments and sends them to the network, inside of the program that sells. */
export function createZenonFacilitator(options?: ZenonFacilitatorOptions): FacilitatorClient;
