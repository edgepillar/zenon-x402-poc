import { pipeline } from 'node:stream/promises';

import { plainText } from './plain-text.js';
import { isInParts } from './shared-parts.js';

/**
 * Connects the official `x402HTTPResourceServer` to a plain Node server, for sellers who
 * use none of the frameworks with an official middleware.
 */

/** Whatever is wrong with a reply shows here, before anything of it is on its way. Only a stream can still fail later. */
async function send(response, { status, headers, type = 'application/json', body }) {
  const content = typeof body === 'string' || Buffer.isBuffer(body) || isInParts(body) ? body : JSON.stringify(body);
  response.writeHead(status, { 'Content-Type': type, ...headers });
  if (!isInParts(content)) return response.end(content);
  // The buyer sees each part at once, and also if the stream breaks off.
  response.flushHeaders();
  return pipeline(content, response);
}

/**
 * A request listener. `answer(request, url)` returns `{ status, headers, type, body }`. A stream or another
 * async iterable goes out part by part. A body that is neither that nor text nor a buffer becomes JSON. A
 * failure ends in a 500, not in the end of the process. So does a reply that nobody can send, for example
 * without a status.
 */
export function createListener(origin, answer) {
  return async (request, response) => {
    // A client can also send a complete address or "*". Only a path stays below our origin.
    if (!request.url.startsWith('/')) return send(response, { status: 400, body: { error: 'invalid_request' } });
    try { return await send(response, await answer(request, new URL(origin + request.url))); } catch (error) {
      // A buyer can have caused it with a strange request, and it can say what was in there.
      console.error(`The request failed: ${plainText(error?.message ?? error)}`);
      // Of a stream, the first part is on its way already.
      return response.headersSent ? response.destroy() : send(response, { status: 500, body: { error: 'internal_error' } });
    }
  };
}

/**
 * Asks for the payment of one request. Returns the settlement of a paid one, with the
 * `headers` for its reply. Otherwise `reply` is what the buyer has to get, usually the 402
 * with the offer.
 */
export async function takePayment(shop, { method, headers }, { href, pathname: path }) {
  const getHeader = name => headers[name.toLowerCase()];
  const request = {
    method, path, paymentHeader: getHeader('PAYMENT-SIGNATURE'),
    adapter: {
      getHeader, getMethod: () => method, getPath: () => path, getUrl: () => href,
      getAcceptHeader: () => headers.accept ?? '', getUserAgent: () => headers['user-agent'] ?? '',
    },
  };
  const result = await shop.processHTTPRequest(request);
  if (result.type === 'no-payment-required') return { reply: { status: 404, body: { error: 'not_found' } } };
  if (result.type === 'payment-error') return { reply: { body: {}, ...result.response } };
  const { paymentPayload, paymentRequirements, declaredExtensions, beforeHandlerSettlement } = result;
  return {
    settlement: await shop.processSettlement(
      paymentPayload, paymentRequirements, declaredExtensions, { request }, undefined, beforeHandlerSettlement,
    ),
  };
}
