import type { PaymentPayload, PaymentRequired, PaymentRequirements, SettleResponse } from '@x402/core/types';

/** What a wallet may spend of one token, in atomic units. */
export interface SpendingLimit {
  /** The most for one payment. */
  payment?: string;
  /** The most in 24 hours. */
  day?: string;
}

export interface ZenonWalletOptions {
  /** One entry for each token that the wallet may use, by its token standard (`zts1...`). */
  limits: Record<string, SpendingLimit>;
  /**
   * Who can get money: the addresses of shops without a path, such as `https://shop.example`, and Zenon addresses. By default the ones in
   * `ZENON_SELLERS`, with spaces or commas between them. Without both, everybody can, within the limits.
   */
  sellers?: string[];
  /** The settings of the network, and the words of the wallet in `ZENON_MNEMONIC`. `process.env` by default. */
  environment?: Record<string, string | undefined>;
  accountIndex?: number;
  /** So many accounts of the wallet pay at the same time, from `accountIndex` on. `ZENON_ACCOUNTS` or 1 by default. Each needs coins of its own. */
  accounts?: number;
  /** Where the wallet keeps its payments. `.runtime/payments` by default. */
  folder?: string;
}

/** Keeps each payment until it has an outcome, and pays for one request after the other. */
export interface ZenonWallet {
  createPaymentPayload(paymentRequired: PaymentRequired, accepted?: PaymentRequirements): Promise<PaymentPayload>;
  /**
   * The payment of an earlier request for the address in this offer, if the network has it and it was for another offer than the ones of now. The
   * seller can still deliver for it. Call `finish` after its request. Null if there is none.
   */
  paidBefore(paymentRequired: PaymentRequired): Promise<PaymentPayload | null>;
  /**
   * The request with this payment goes on, for up to ten minutes, for example with another try after `finish`. Without this, the wallet takes it
   * for ended after `finish`, or after ninety seconds, and the next request for the address uses the payment.
   */
  goesOn(payment: PaymentPayload): void;
  /** This program does not use the wallet any more. Another one with the same folder can go on with its open payments at once. Its files are closed. */
  close(): void;
  /** The file of a payment that has no outcome yet, or null. */
  unfinished(payment: PaymentPayload): string | null;
  /** The payment was made for an earlier request, which perhaps asked for something else at the same address. */
  isEarlier(payment: PaymentPayload): boolean;
  /** Another block of the account has taken the place of the payment, so it never costs anything. */
  isReplaced(payment: PaymentPayload): boolean;
  /** The request with this payment has ended, with the receipt of the server if there is one. */
  finish(payment: PaymentPayload, receipt?: SettleResponse): Promise<void>;
  /** The seller has delivered without a receipt. Returns whether the network has the payment. */
  delivered(payment: PaymentPayload): Promise<boolean>;
  /** The seller got the money, but its work failed. Call this before `finish`, and the next request uses the same payment again. */
  undelivered(payment: PaymentPayload): void;
  /** The reply to a payment that succeeded got lost. The next request uses the same payment again. */
  reopen(payment: PaymentPayload): void;
  /** The same after a restart, for the last payment that succeeded at this address. Returns it. */
  reopenLast(url: string): PaymentPayload | undefined;
}

/** Opens the wallet of a program that pays on its own. */
export function openZenonWallet(options: ZenonWalletOptions): ZenonWallet;
