import type { Buffer } from 'node:buffer';

/** The client of a facilitator from any version of the official packages. */
export interface Facilitator {
  getSupported(): Promise<object>;
  verify(...values: never[]): Promise<object>;
  settle(...values: never[]): Promise<object>;
}

/** What a handler returns. Without a `status` it is 200, without a `type` it is JSON. */
export interface HandlerReply {
  status?: number;
  type?: string;
  body: string | Uint8Array;
}

/** The same with a `body` that comes in parts, such as a stream or an async generator. */
export interface HandlerParts {
  status?: number;
  type?: string;
  body: AsyncIterable<string | Uint8Array>;
}

export interface KeptReply {
  status: number;
  type: string;
  body: Buffer;
}

/** A reply that is not complete yet. Its body gives each part as soon as it is there. */
export interface KeptParts {
  status: number;
  type: string;
  body: AsyncIterable<Buffer>;
}

/** Lets a used payment count as paid again. Use it only where the same payment gets the same thing. */
export function acceptUsedPayments<Client extends Facilitator>(
  client: Client, isRepeatable?: (url: URL) => boolean,
): Pick<Client, 'getSupported' | 'verify' | 'settle'>;

/** What `acceptOldPrices` needs of an official server from any version. */
interface Server {
  findMatchingRequirements(...values: never[]): object | undefined;
  settlePayment(...values: never[]): Promise<object>;
}

/** The payments that a shop has given to its facilitator, by the hash of the transaction, or by all that a payment says before the facilitator has checked it. */
export interface SentPayments {
  has(hash: string, exact: string | null): boolean;
  begin(exact: string): void;
  keep(name: string, exact: string): void;
  drop(exact: string): void;
}

/**
 * Lets a server take a payment that it has sent to the network before, although its price or its description has changed since then. `store` is
 * the `PaidReplies` or the `X402Credits` of the shop. Returns the same server. Use it together with `acceptUsedPayments`.
 */
export function acceptOldPrices<Official extends Server>(server: Official, store: { readonly sent: SentPayments }): Official;

/** Keeps the reply to each payment in a SQLite file. */
export class PaidReplies {
  constructor(path: string);
  /** For `acceptOldPrices`. */
  readonly sent: SentPayments;
  /** `payment` comes from `paymentIdOf`. If it is null, nothing is kept. `request` names the content of the request, if it has one. */
  serve(payment: string | null, handler: () => Promise<HandlerReply>, request?: string): Promise<KeptReply>;
  /** In parts for the first request, and for others until the reply is complete. After that, it is a whole one. */
  serve(payment: string | null, handler: () => Promise<HandlerParts>, request?: string): Promise<KeptReply | KeptParts>;
  /** Forgets the content of replies before this time in milliseconds, or only of the `most` oldest ones. Returns their number. */
  forget(before: number, most?: number): number;
  close(): void;
}

/**
 * Forgets what a shop has answered more than so many `hours` ago, now and every hour after that, in small steps. Payments and requests stay used.
 * `credits` are the `X402Credits` of the shop. Returns a function that ends it.
 */
export function forgetOldReplies(hours: number, stores: {
  replies?: PaidReplies; credits?: { forgetReplies(before: number, most?: number): number };
}): () => void;
