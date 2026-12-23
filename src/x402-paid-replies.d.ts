import type { Buffer } from 'node:buffer';

import type { FacilitatorClient } from '@x402/core/server';

/** What a handler returns. Without a `status` it is 200, without a `type` it is JSON. */
export interface HandlerReply {
  status?: number;
  type?: string;
  body: string | Uint8Array;
}

export interface KeptReply {
  status: number;
  type: string;
  body: Buffer;
}

/** Lets a used payment count as paid again. Use it only where the same payment gets the same thing. */
export function acceptUsedPayments(client: FacilitatorClient, isRepeatable?: (url: URL) => boolean): FacilitatorClient;

/** Keeps the reply to each payment in a SQLite file. */
export class PaidReplies {
  constructor(path: string);
  /** `payment` is the hash of the transaction. `request` names the content of the request, if it has one. */
  serve(payment: string, handler: () => Promise<HandlerReply>, request?: string): Promise<KeptReply>;
  /** Forgets the content of replies before this time in milliseconds. Returns their number. */
  forget(before: number): number;
  close(): void;
}
