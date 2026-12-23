export interface ZenonFacilitatorOptions {
  /** The settings of the network. `process.env` by default. */
  environment?: Record<string, string | undefined>;
  /** Remembers the used payments. `.runtime/facilitator` by default. Only one program may use it. */
  folder?: string;
}

type Network = `${string}:${string}`;

/** A facilitator for any version of the official x402 resource server. */
export interface ZenonFacilitator {
  getSupported(): Promise<{
    kinds: { x402Version: number; scheme: string; network: Network; extra?: Record<string, unknown> }[];
    extensions: string[];
    signers: Record<string, string[]>;
  }>;
  verify(payment: object, requirements: object): Promise<{
    isValid: boolean; payer?: string; invalidReason?: string; invalidMessage?: string;
  }>;
  settle(payment: object, requirements: object): Promise<{
    success: boolean; transaction: string; network: Network; payer?: string; errorReason?: string; errorMessage?: string;
  }>;
}

/** Checks payments and sends them to the network, inside of the program that sells. */
export function createZenonFacilitator(options?: ZenonFacilitatorOptions): ZenonFacilitator;
