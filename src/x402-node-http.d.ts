import type { IncomingMessage, RequestListener } from 'node:http';

export interface ServerReply {
  status: number;
  headers?: Record<string, string>;
  type?: string;
  /** A stream or another async iterable goes out part by part. Anything but that, a text or a buffer becomes JSON. */
  body: unknown;
}

/** A listener for a plain Node server. `origin` is its public address, such as `https://shop.example`. */
export function createListener(
  origin: string, answer: (request: IncomingMessage, url: URL) => ServerReply | Promise<ServerReply>,
): RequestListener;

/** The official `x402HTTPResourceServer`, in any version. */
export interface PaidShop {
  processHTTPRequest(...values: never[]): Promise<object>;
  processSettlement(...values: never[]): Promise<object>;
}

/** Asks for the payment of a request. Returns its settlement, or the reply that the buyer has to get. */
export function takePayment<Shop extends PaidShop>(shop: Shop, request: IncomingMessage, url: URL): Promise<
  { settlement: Awaited<ReturnType<Shop['processSettlement']>>; reply?: undefined } | { settlement?: undefined; reply: ServerReply }
>;
