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

/** Keeps the reply to each payment in a SQLite file. */
export class PaidReplies {
  constructor(path: string);
  /** `payment` comes from `paymentIdOf`. If it is null, nothing is kept. `request` names the content of the request, if it has one. */
  serve(payment: string | null, handler: () => Promise<HandlerReply>, request?: string): Promise<KeptReply>;
  /** In parts for the first request, and for others until the reply is complete. After that, it is a whole one. */
  serve(payment: string | null, handler: () => Promise<HandlerParts>, request?: string): Promise<KeptReply | KeptParts>;
  /** Forgets the content of replies before this time in milliseconds. Returns their number. */
  forget(before: number): number;
  close(): void;
}
