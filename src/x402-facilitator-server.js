import { createServer } from 'node:http';

const OPERATIONS = new Map([['/verify', 'verify'], ['/settle', 'settle']]);
const MAXIMUM_BODY_BYTES = 65_536;

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

async function readBody(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > MAXIMUM_BODY_BYTES) throw new Error('request_too_large');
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
  return createServer(async (request, response) => {
    const reply = (status, body) => {
      response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify(body));
    };
    if (request.method === 'GET' && request.url === '/supported') {
      reply(200, await facilitator.getSupported());
      return;
    }
    const operation = request.method === 'POST' ? OPERATIONS.get(request.url) : undefined;
    if (operation === undefined) {
      reply(404, { error: 'not_found' });
      return;
    }
    let paymentPayload, paymentRequirements;
    try { ({ paymentPayload, paymentRequirements } = JSON.parse(await readBody(request))); } catch { /* The next line answers. */ }
    if (!isObject(paymentPayload) || !isObject(paymentRequirements)) {
      reply(400, { error: 'invalid_request' });
      return;
    }
    try { reply(200, await facilitator[operation](paymentPayload, paymentRequirements)); }
    catch (error) {
      console.error(`${operation} failed: ${error.message}`);
      reply(500, { error: `${operation}_failed` });
    }
  });
}
