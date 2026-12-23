import type { IncomingMessage, RequestListener } from 'node:http';

import type { ProcessSettleResultResponse, x402HTTPResourceServer } from '@x402/core/server';

export interface ServerReply {
  status: number;
  headers?: Record<string, string>;
  type?: string;
  body: unknown;
}

/** A listener for a plain Node server. `origin` is its public address, such as `https://shop.example`. */
export function createListener(
  origin: string, answer: (request: IncomingMessage, url: URL) => ServerReply | Promise<ServerReply>,
): RequestListener;

/** Asks for the payment of a request. Returns its settlement, or the reply that the buyer has to get. */
export function takePayment(shop: x402HTTPResourceServer, request: IncomingMessage, url: URL): Promise<
  { settlement: ProcessSettleResultResponse; reply?: undefined } | { settlement?: undefined; reply: ServerReply }
>;
