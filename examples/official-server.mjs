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
import { createListener, takePayment } from '../src/x402-node-http.js';
import { resolveZenonAsset } from '../src/zenon-payment.js';

loadDotEnv();
const { env } = process, network = 'zenon:testnet', port = envInt('PORT', 8402), origin = `https://127.0.0.1:${port}`;

// The facilitator waits this long for a momentum. Its answer needs a little more.
const maxTimeoutSeconds = envInt('ZENON_MAX_TIMEOUT_SECONDS', 60);
const facilitator = new HTTPFacilitatorClient({
  url: `http://127.0.0.1:${envInt('FACILITATOR_PORT', 8403)}`, timeoutMs: (maxTimeoutSeconds + 30) * 1000,
});
const confirmations = envInt('ZENON_MINIMUM_MOMENTUM_CONFIRMATIONS', 1);
const shop = new x402HTTPResourceServer(
  new x402ResourceServer(facilitator).register(network, new ExactZenonServerScheme()),
  {
    'GET /paid': {
      accepts: {
        scheme: 'exact', network, payTo: env.ZENON_PAY_TO, maxTimeoutSeconds,
        price: { amount: env.ZENON_AMOUNT ?? '1', asset: await resolveZenonAsset('ZNN') },
        extra: confirmations > 1 ? { minimumMomentumConfirmations: confirmations } : {},
      },
      description: 'One JSON document',
      mimeType: 'application/json',
    },
  },
);
await shop.initialize();

const tls = { cert: readFileSync(env.TLS_CERT_FILE), key: readFileSync(env.TLS_KEY_FILE) };
const server = createServer(tls, createListener(origin, async (request, url) => {
  const { settlement, reply } = await takePayment(shop, request, url);
  if (reply) return reply;
  return { status: 200, headers: settlement.headers, body: { message: 'Paid with Zenon', at: new Date().toISOString() } };
}));
server.listen(port, '127.0.0.1', () => console.log(`Selling ${origin}/paid`));
for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => server.close());
