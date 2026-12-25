export interface ZenonFacilitatorOptions {
  /** The settings of the network. `process.env` by default. */
  environment?: Record<string, string | undefined>;
  /** Remembers the used payments. `.runtime/facilitator` by default. Programs on one computer can share it. */
  folder?: string;
  /** Gets a sentence about a problem that no buyer can solve. It goes to the error output by default. */
  onProblem?: (message: string) => void;
}

type Network = `${string}:${string}`;

interface Checks {
  verify(payment: object, requirements: object): Promise<{
    isValid: boolean; payer?: string; invalidReason?: string; invalidMessage?: string;
  }>;
  settle(payment: object, requirements: object): Promise<{
    success: boolean; transaction: string; network: Network; payer?: string; errorReason?: string; errorMessage?: string;
  }>;
}

/** A facilitator for any version of the official x402 resource server. */
export interface ZenonFacilitator extends Checks {
  getSupported(): Promise<{
    kinds: { x402Version: number; scheme: string; network: Network; extra?: Record<string, unknown> }[];
    extensions: string[];
    signers: Record<string, string[]>;
  }>;
}

/** Zenon for any version of the official `x402Facilitator`. */
export interface ZenonFacilitatorScheme extends Checks {
  readonly scheme: 'exact';
  readonly caipFamily: 'zenon:*';
  getExtra(): Record<string, unknown>;
  getSigners(): string[];
}

/** Adds Zenon to a facilitator that also serves other networks. */
export function createZenonFacilitatorScheme(options?: ZenonFacilitatorOptions): ZenonFacilitatorScheme;

/** Checks payments and sends them to the network, inside of the program that sells. */
export function createZenonFacilitator(options?: ZenonFacilitatorOptions): ZenonFacilitator;
