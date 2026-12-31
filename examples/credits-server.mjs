// Sells credits with the official x402 server: one payment for many requests.
//
//   node examples/credits-server.mjs
//
// The settings are those of `npm run server`. With `FACILITATOR_PORT` it uses the facilitator
// of `node src/facilitator-cli.js` instead of its own. See docs/CREDITS.md.
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { HTTPFacilitatorClient, x402HTTPResourceServer, x402ResourceServer } from '@x402/core/server';

import { readPayTo } from '../src/config.js';
import { envInt, loadDotEnv } from '../src/env.js';
import { explainFailures } from '../src/explain-failure.js';
import { X402Credits, creditNeeded } from '../src/x402-credits.js';
import { ExactZenonServerScheme } from '../src/x402-exact-zenon-server-scheme.js';
import { createListener, takePayment } from '../src/x402-node-http.js';
import { acceptOldPrices, acceptUsedPayments } from '../src/x402-paid-replies.js';
import { createZenonFacilitator } from '../src/zenon-facilitator.js';
import { resolveZenonAsset } from '../src/zenon-payment.js';

explainFailures();
loadDotEnv();
const { env } = process, network = 'zenon:testnet', port = envInt('PORT', 8402), origin = `https://127.0.0.1:${port}`;
const requests = envInt('CREDIT_REQUESTS', 100);

mkdirSync('.runtime', { recursive: true, mode: 0o700 });
const credits = new X402Credits('.runtime/credits.sqlite'), price = { amount: env.ZENON_AMOUNT ?? '1', asset: await resolveZenonAsset(env.ZENON_ASSET || 'ZNN') };
// A payment of before a new price still buys what it was for.
credits.sell({ ...price, requests });
// The facilitator waits this long for a momentum. If it is another program, its answer
// needs a little more.
const maxTimeoutSeconds = envInt('ZENON_MAX_TIMEOUT_SECONDS', 60);
const facilitator = env.FACILITATOR_PORT === undefined ? createZenonFacilitator() : new HTTPFacilitatorClient({
  url: `http://127.0.0.1:${env.FACILITATOR_PORT}`, timeoutMs: (maxTimeoutSeconds + 30) * 1000,
});
const shop = new x402HTTPResourceServer(
  // The same payment always opens the same credit, so it may come again, also after a new price.
  acceptOldPrices(new x402ResourceServer(acceptUsedPayments(facilitator, ({ pathname }) => pathname === '/credits'))
    .register(network, new ExactZenonServerScheme()), credits),
  {
    'POST /credits': {
      accepts: {
        scheme: 'exact', network, payTo: readPayTo(env), maxTimeoutSeconds, price,
      },
      description: `${requests} requests to /report`,
      mimeType: 'application/json',
    },
  },
);
await shop.initialize();

/** This is what the seller sells. */
async function report(url) {
  return { body: JSON.stringify({ about: url.searchParams.get('about'), at: new Date().toISOString() }) };
}

const tls = { cert: readFileSync(env.TLS_CERT_FILE), key: readFileSync(env.TLS_KEY_FILE) };
const server = createServer(tls, createListener(origin, async (request, url) => {
  if (url.pathname === '/report' && request.method === 'GET') {
    const { authorization } = request.headers;
    if (authorization === undefined) return creditNeeded(`${origin}/credits`);
    return credits.serve({ authorization, method: 'GET', url: url.href }, () => report(url));
  }
  const key = url.searchParams.get('key');
  if (url.pathname === '/credits' && !X402Credits.isKey(key)) return { status: 400, body: { error: 'key_missing' } };
  const { settlement, reply } = await takePayment(shop, request, url);
  if (reply) return reply;
  const { transaction, headers, requirements } = settlement;
  return { status: 200, headers, body: credits.open({ transaction, key, requests: credits.soldFor(requirements) ?? requests }) };
}));
server.listen(port, '127.0.0.1', () => console.log(`Selling ${origin}/credits`));
for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => server.close(() => credits.close()));
