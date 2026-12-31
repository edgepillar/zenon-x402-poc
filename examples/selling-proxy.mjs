// Sells a service that knows nothing about payments, in any language. Buyers ask this program, and it asks the service
// for those who have paid.
//
//   node examples/selling-proxy.mjs http://127.0.0.1:5000 "GET /report=0.001 The report of today" "POST /words=0.002"
//
// The first value is the address of the service. Each of the others is something to sell, with its price in ZNN and, if you like, a
// description. Nothing else of the service can be reached through this program. The settings are those of `npm run server`.
//
// `SHOP_ORIGIN` is the address that buyers use, for example https://shop.example, with a proxy in front that adds HTTPS. Without it,
// this program sells on this computer only, with the certificate in `TLS_CERT_FILE` and `TLS_KEY_FILE`. See docs/SELL_A_SERVICE.md.
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import { HTTPFacilitatorClient, x402HTTPResourceServer, x402ResourceServer } from '@x402/core/server';

import { showAmount } from '../src/amounts.js';
import { readPayTo } from '../src/config.js';
import { envInt, loadDotEnv } from '../src/env.js';
import { explainFailures } from '../src/explain-failure.js';
import { plainText } from '../src/plain-text.js';
import { NothingSold, askService, isClearPath, isThere, nameOfBody, readBody, readRoutes } from '../src/sold-service.js';
import { ExactZenonServerScheme } from '../src/x402-exact-zenon-server-scheme.js';
import { createListener, takePayment } from '../src/x402-node-http.js';
import { PaidReplies, acceptOldPrices, acceptUsedPayments } from '../src/x402-paid-replies.js';
import { zenonPaywall } from '../src/x402-paywall.js';
import { createZenonFacilitator } from '../src/zenon-facilitator.js';
import { resolveZenonAsset } from '../src/zenon-payment.js';

explainFailures();
loadDotEnv();
const { env } = process, network = 'zenon:testnet', port = envInt('PORT', 8402), host = env.HOST || '127.0.0.1', isSecure = !env.SHOP_ORIGIN && Boolean(env.TLS_CERT_FILE);
const [address, ...sold] = process.argv.slice(2), refuse = message => { throw Object.assign(new Error(message), { code: 'route_invalid' }); };
if (!URL.canParse(address) || !/^https?:$/.test(new URL(address).protocol)) refuse('Usage: node examples/selling-proxy.mjs <address of your service> "GET /report=0.001" ...');
const service = new URL(address), asset = await resolveZenonAsset(env.ZENON_ASSET || 'ZNN'), routes = readRoutes(sold, asset);
const origin = env.SHOP_ORIGIN || (isSecure ? `https://127.0.0.1:${port}` : '');
if (!/^https:\/\/[^/?#\s]+$/.test(origin)) refuse('SHOP_ORIGIN has to be the address that buyers use, for example https://shop.example');

const maxTimeoutSeconds = envInt('ZENON_MAX_TIMEOUT_SECONDS', 60), most = envInt('MAX_BODY_BYTES', 10_000_000);
const facilitator = env.FACILITATOR_PORT === undefined ? createZenonFacilitator() : new HTTPFacilitatorClient({
  url: `http://127.0.0.1:${env.FACILITATOR_PORT}`, timeoutMs: (maxTimeoutSeconds + 30) * 1000,
});
mkdirSync('.runtime', { recursive: true, mode: 0o700 });
const replies = new PaidReplies('.runtime/replies.sqlite');
const shop = new x402HTTPResourceServer(
  acceptOldPrices(new x402ResourceServer(acceptUsedPayments(facilitator)).register(network, new ExactZenonServerScheme()), replies),
  Object.fromEntries(routes.map(({ method, path, amount, description }) => [`${method} ${path}`, {
    accepts: { scheme: 'exact', network, payTo: readPayTo(env), maxTimeoutSeconds, price: { amount, asset } }, ...description === undefined ? {} : { description },
  }])),
);
shop.registerPaywallProvider(zenonPaywall);
await shop.initialize();

const listener = createListener(origin, async (request, url) => {
  if (!isClearPath(url.pathname)) return { status: 400, body: { error: 'unclear_address' } };
  if (!await isThere(service)) return { status: 503, body: { error: 'service_away' } };
  const hasPayment = request.headers['payment-signature'] !== undefined, body = hasPayment ? await readBody(request, most) : null;
  if (hasPayment && body === null) return { status: 413, body: { error: 'content_too_large' } };
  const { settlement, reply } = await takePayment(shop, request, url);
  if (reply) return reply;
  const { transaction, headers } = settlement;
  try {
    const work = () => askService({ service, authorization: env.SERVICE_AUTHORIZATION || undefined, request, url, body, settlement });
    return { ...await replies.serve(transaction, work, nameOfBody(body)), headers };
  } catch (error) {
    if (!(error instanceof NothingSold)) throw error;
    // The buyer has paid and has nothing for it. The same payment is good for another try, and `examples/sales.mjs undelivered` shows it.
    console.error(`${plainText(error.message)}. The payment is ${transaction}`);
    return { ...error.reply, headers };
  }
});
const server = isSecure ? createSecureServer({ cert: readFileSync(env.TLS_CERT_FILE), key: readFileSync(env.TLS_KEY_FILE) }, listener) : createServer(listener);
server.listen(port, host, () => {
  for (const { method, path, amount } of routes) console.log(`Selling ${method} ${origin}${path} for ${showAmount(amount, asset)}`);
});
for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => server.close(() => replies.close()));
