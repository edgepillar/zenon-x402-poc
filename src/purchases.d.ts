import type { PaymentPayload, SettleResponse } from '@x402/core/types';

/** What a wallet has paid for once. The texts come from the seller. */
export interface Purchase {
  /** When the wallet learned the outcome. As long as it is `open`, when the wallet signed the payment. */
  at: string;
  outcome: 'paid' | 'refused' | 'open';
  /** Why the seller refused the payment. `duplicate_settlement` with `paid` means that its reply got lost. */
  reason?: string;
  url: string;
  description?: string;
  /** In atomic units of the token `asset`. */
  amount: string;
  asset: string;
  payTo: string;
  /** The hash of the block that pays. */
  transaction: string;
  /** The hash of the first momentum of the network. After a reset, the testnet is another network. */
  genesis: string;
  /** The hash of the block that brought the money back, if the wallet has noted one. */
  refund?: string;
  /** The seller has the money, but the program has got no complete reply for it. Not there if the money came back. */
  isOwed?: true;
}

/** What a wallet has paid for, the oldest first. `folder` is the one of the wallet, `.runtime/payments` by default. */
export function readPurchases(folder?: string): Purchase[];

/** The last payment for an address that succeeded. The wallet uses it when the reply got lost. */
export function findPaid(folder: string, url: string): PaymentPayload | undefined;

/** True if the seller got the payment with this hash. */
export function isPaid(folder: string, hash: string): boolean;

/** Keeps a payment that has an outcome. The wallet does this itself. */
export function keepPurchase(folder: string, payment: PaymentPayload, receipt: SettleResponse): void;
