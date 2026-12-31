import type { KeyObject } from 'node:crypto';

import type { HandlerParts, HandlerReply, KeptParts, KeptReply, SentPayments } from './x402-paid-replies.js';

export interface CreditRequest {
  /** The name of the credit, from the reply to its payment. */
  credit: string;
  /** An id of the buyer's choice, new for each request. */
  request: string;
  method?: string;
  url: string;
  body?: string | Uint8Array;
}

export interface CreditState {
  credit: string;
  requests: number;
  left: number;
}

/** The `Authorization` header of one request. */
export function authorizeCreditRequest(privateKey: KeyObject, request: CreditRequest): string;

/**
 * A `fetch` that pays with a credit. The next request for the same gets a lost reply for nothing. Pass your own
 * `request` id to repeat a request after a restart.
 */
export function createCreditFetch(credit: { privateKey: KeyObject; credit: string }): (
  url: string, init?: Omit<RequestInit, 'body'> & { body?: string | Uint8Array; request?: string },
) => Promise<Response>;

/** The public key as it stands in the address of a credit. */
export function creditKey(privateKey: KeyObject): string;

/** Credits: one payment for many signed requests, in a SQLite file. */
/** The reply to a request without a credit. `buy` is the address where the shop sells them. */
export function creditNeeded(buy: string): { status: 401; headers: { 'WWW-Authenticate': string }; body: { error: 'credit_needed'; buy: string } };

/** The payment that has bought a credit. `payer` is missing if `open` did not have it. */
export interface CreditOwner { transaction: string; payer?: string }

/** A credit with requests that its buyer has paid for and not used. `payer` is missing if `open` did not have it. */
export interface UnusedCredit { transaction: string; requests: number; left: number; payer?: string }

/** A request as it arrived. An expensive one can use `cost` requests of the credit at once, 1 by default. */
export interface ArrivedRequest { authorization: string | undefined; method: string; url: string; body?: string | Uint8Array; cost?: number }

export class X402Credits {
  constructor(path: string);
  /** For `acceptOldPrices`. */
  readonly sent: SentPayments;
  static isKey(key: unknown): key is string;
  /** Notes that this price buys so many requests from now on. Call it at each start of the shop. */
  sell(terms: { amount: string; asset: string; requests: number }): void;
  /** How many requests this price has bought, the last time that the shop had it. */
  soldFor(price: { amount: string; asset: string }): number | undefined;
  /** With `payer`, the `handler` of `serve` learns who has paid. */
  open(credit: { transaction: string; key: string; requests: number; payer?: string }): CreditState;
  /** Whether a payment has opened its credit. */
  has(transaction: string): boolean;
  /** The credits that still have requests. */
  unused(): UnusedCredit[];
  /** Ends the credit of a payment that goes back to its buyer. Do it before the money goes. Returns how many requests were left. */
  cancel(transaction: string): number;
  serve(
    request: ArrivedRequest,
    handler: (credit: CreditOwner) => Promise<HandlerReply>,
  ): Promise<KeptReply>;
  /** In parts for the first request, and for the same one until the reply is complete. After that, it is a whole one. */
  serve(
    request: ArrivedRequest,
    handler: (credit: CreditOwner) => Promise<HandlerParts>,
  ): Promise<KeptReply | KeptParts>;
  /** Forgets the replies to requests before this time in milliseconds, or only the `most` oldest of them. Returns how many it has forgotten. */
  forgetReplies(before: number, most?: number): number;
  close(): void;
}
