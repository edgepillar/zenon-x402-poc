import { createServer } from 'node:http';

import { createListener } from './x402-node-http.js';

const OPERATIONS = new Map([['/verify', 'verify'], ['/settle', 'settle']]);
const MAXIMUM_BODY_BYTES = 65_536;

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The content of a request, or null if it is too long. */
async function readBody(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > MAXIMUM_BODY_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Serves a facilitator with the three endpoints that official servers call:
 * GET /supported, POST /verify and POST /settle. It has no authentication, so keep
 * it on the computer or in the network of the servers that use it.
 */
export function createFacilitatorServer(facilitator) {
  const reply = (status, body) => ({ status, headers: { 'Cache-Control': 'no-store' }, body });
  return createServer(createListener('http://facilitator', async (request, { pathname: path }) => {
    if (request.method === 'GET' && path === '/supported') return reply(200, await facilitator.getSupported());
    const operation = request.method === 'POST' ? OPERATIONS.get(path) : undefined;
    if (operation === undefined) return reply(404, { error: 'not_found' });
    // A request that breaks off has no content either.
    const body = await readBody(request).catch(() => '');
    if (body === null) return reply(413, { error: 'request_too_large' });
    let paymentPayload, paymentRequirements;
    try { ({ paymentPayload, paymentRequirements } = JSON.parse(body)); } catch { /* The next line answers. */ }
    if (!isObject(paymentPayload) || !isObject(paymentRequirements)) return reply(400, { error: 'invalid_request' });
    try { return reply(200, await facilitator[operation](paymentPayload, paymentRequirements)); } catch (error) {
      console.error(`${operation} failed: ${error?.message ?? error}`);
      return reply(500, { error: `${operation}_failed` });
    }
  }));
}
