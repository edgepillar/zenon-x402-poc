/**
 * Connects the official `x402HTTPResourceServer` to a plain Node server, for sellers who
 * use none of the frameworks with an official middleware.
 */

/**
 * A request listener. `answer(request, url)` returns `{ status, headers, type, body }`. A
 * body that is neither text nor a buffer becomes JSON. A failure ends in a 500, not in the
 * end of the process.
 */
export function createListener(origin, answer) {
  return async (request, response) => {
    let reply = { status: 400, body: { error: 'invalid_request' } };
    // A client can also send a complete address or "*". Only a path stays below our origin.
    if (request.url.startsWith('/')) {
      try { reply = await answer(request, new URL(origin + request.url)); }
      catch (error) {
        console.error(`The request failed: ${error.message}`);
        reply = { status: 500, body: { error: 'internal_error' } };
      }
    }
    const { status, headers, type = 'application/json', body } = reply;
    response.writeHead(status, { 'Content-Type': type, ...headers });
    response.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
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
