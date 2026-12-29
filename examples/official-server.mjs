// Sells one JSON document for ZNN with the official x402 server.
//
//   node examples/official-server.mjs
//
// The settings are those of `npm run server`. With `FACILITATOR_PORT` it uses the facilitator
// of `node src/facilitator-cli.js` instead of its own. See docs/OFFICIAL_X402_SERVER.md.
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { HTTPFacilitatorClient, x402HTTPResourceServer, x402ResourceServer } from '@x402/core/server';

import { readPayTo } from '../src/config.js';
import { envInt, loadDotEnv } from '../src/env.js';
import { explainFailures } from '../src/explain-failure.js';
import { ExactZenonServerScheme } from '../src/x402-exact-zenon-server-scheme.js';
import { createListener, takePayment } from '../src/x402-node-http.js';
import { PaidReplies, acceptOldPrices, acceptUsedPayments } from '../src/x402-paid-replies.js';
import { zenonPaywall } from '../src/x402-paywall.js';
import { createZenonFacilitator } from '../src/zenon-facilitator.js';
import { resolveZenonAsset } from '../src/zenon-payment.js';

explainFailures();
loadDotEnv();
const { env } = process, network = 'zenon:testnet', port = envInt('PORT', 8402), origin = `https://127.0.0.1:${port}`;

// The facilitator waits this long for a momentum. If it is another program, its answer
// needs a little more.
const maxTimeoutSeconds = envInt('ZENON_MAX_TIMEOUT_SECONDS', 60);
const facilitator = env.FACILITATOR_PORT === undefined ? createZenonFacilitator() : new HTTPFacilitatorClient({
  url: `http://127.0.0.1:${env.FACILITATOR_PORT}`, timeoutMs: (maxTimeoutSeconds + 30) * 1000,
});
// If a reply is lost, the buyer sends the same payment again and gets the same reply, also after a new price.
mkdirSync('.runtime', { recursive: true, mode: 0o700 });
const replies = new PaidReplies('.runtime/replies.sqlite');
const confirmations = envInt('ZENON_MINIMUM_MOMENTUM_CONFIRMATIONS', 1);
const shop = new x402HTTPResourceServer(
  acceptOldPrices(new x402ResourceServer(acceptUsedPayments(facilitator)).register(network, new ExactZenonServerScheme()), replies),
  {
    'GET /paid': {
      accepts: {
        scheme: 'exact', network, payTo: readPayTo(env), maxTimeoutSeconds,
        price: { amount: env.ZENON_AMOUNT ?? '1', asset: await resolveZenonAsset(env.ZENON_ASSET || 'ZNN') },
        extra: confirmations > 1 ? { minimumMomentumConfirmations: confirmations } : {},
      },
      description: 'One JSON document',
      mimeType: 'application/json',
    },
  },
);
// What a person sees who opens the address in a browser.
shop.registerPaywallProvider(zenonPaywall);
await shop.initialize();

const tls = { cert: readFileSync(env.TLS_CERT_FILE), key: readFileSync(env.TLS_KEY_FILE) };
const server = createServer(tls, createListener(origin, async (request, url) => {
  const { settlement, reply } = await takePayment(shop, request, url);
  if (reply) return reply;
  const document = () => ({ body: JSON.stringify({ message: 'Paid with Zenon', at: new Date().toISOString() }) });
  return { ...await replies.serve(settlement.transaction, document), headers: settlement.headers };
}));
server.listen(port, '127.0.0.1', () => console.log(`Selling ${origin}/paid`));
for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => server.close(() => replies.close()));
