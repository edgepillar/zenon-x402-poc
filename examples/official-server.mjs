// Sells one JSON document for ZNN with the official x402 server.
//
//   node src/facilitator-cli.js
//   node examples/official-server.mjs
//
// The settings are those of `npm run server`. See docs/OFFICIAL_X402_SERVER.md.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { HTTPFacilitatorClient, x402HTTPResourceServer, x402ResourceServer } from '@x402/core/server';

import { envInt, loadDotEnv } from '../src/env.js';
import { ExactZenonServerScheme } from '../src/x402-exact-zenon-server-scheme.js';
import { resolveZenonAsset } from '../src/zenon-payment.js';

loadDotEnv();
const { env } = process, network = 'zenon:testnet', port = envInt('PORT', 8402), origin = `https://127.0.0.1:${port}`;

const facilitator = new HTTPFacilitatorClient({
  url: `http://127.0.0.1:${envInt('FACILITATOR_PORT', 8403)}`,
  // The next momentum can be ten seconds away.
  timeoutMs: 90_000,
});
const confirmations = envInt('ZENON_MINIMUM_MOMENTUM_CONFIRMATIONS', 1);
const shop = new x402HTTPResourceServer(
  new x402ResourceServer(facilitator).register(network, new ExactZenonServerScheme()),
  {
    'GET /paid': {
      accepts: {
        scheme: 'exact', network, payTo: env.ZENON_PAY_TO, maxTimeoutSeconds: envInt('ZENON_MAX_TIMEOUT_SECONDS', 60),
        price: { amount: env.ZENON_AMOUNT ?? '1', asset: await resolveZenonAsset('ZNN') },
        extra: confirmations > 1 ? { minimumMomentumConfirmations: confirmations } : {},
      },
      description: 'One JSON document',
      mimeType: 'application/json',
    },
  },
);
await shop.initialize();

/** What the official server needs to know about a Node request. */
function describe({ method, url, headers }) {
  const { href, pathname } = new URL(url, origin), getHeader = name => headers[name.toLowerCase()];
  const adapter = {
    getHeader, getMethod: () => method, getPath: () => pathname, getUrl: () => href,
    getAcceptHeader: () => headers.accept ?? '', getUserAgent: () => headers['user-agent'] ?? '',
  };
  return { adapter, method, path: pathname, paymentHeader: getHeader('PAYMENT-SIGNATURE') };
}

const server = createServer({ cert: readFileSync(env.TLS_CERT_FILE), key: readFileSync(env.TLS_KEY_FILE) }, async (request, response) => {
  const reply = (status, headers, body) => {
    response.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    response.end(JSON.stringify(body));
  };
  const context = describe(request), result = await shop.processHTTPRequest(context);
  if (result.type === 'no-payment-required') return reply(404, {}, { error: 'not_found' });
  if (result.type === 'payment-error') return reply(result.response.status, result.response.headers, result.response.body ?? {});
  const { paymentPayload, paymentRequirements, declaredExtensions, beforeHandlerSettlement } = result;
  const { headers } = await shop.processSettlement(
    paymentPayload, paymentRequirements, declaredExtensions, { request: context }, undefined, beforeHandlerSettlement,
  );
  return reply(200, headers, { message: 'Paid with Zenon', at: new Date().toISOString() });
});
server.listen(port, '127.0.0.1', () => console.log(`Selling ${origin}/paid`));
for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => server.close());
