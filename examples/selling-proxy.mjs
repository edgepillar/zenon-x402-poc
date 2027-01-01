// Sells a service that knows nothing about payments, in any language. Buyers ask this program, and it asks the service
// for those who have paid.
//
//   node examples/selling-proxy.mjs http://127.0.0.1:5001 "GET /report=0.001 The report of today" "POST /words=0.002"
//
// The first value is the address of the service. Each of the others is something to sell, with its price in ZNN and, if you like, a
// description. Nothing else of the service can be reached through this program. The settings are those of `npm run server`.
//
// One payment can also buy many requests: "100 requests=0.05" sells such a credit, and "GET /report=credit" costs one request of it.
// "GET /large=10credits" costs ten of them.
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
import { openApiOf, plainListOf } from '../src/price-list.js';
import { NothingSold, askService, comparablePath, isClearPath, isThere, nameOfBody, readBody, readRoutes, requestsFor, routeOf } from '../src/sold-service.js';
import { X402Credits, creditNeeded } from '../src/x402-credits.js';
import { ExactZenonServerScheme } from '../src/x402-exact-zenon-server-scheme.js';
import { createListener, takePayment } from '../src/x402-node-http.js';
import { PaidReplies, acceptOldPrices, acceptUsedPayments, forgetOldReplies } from '../src/x402-paid-replies.js';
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

const maxTimeoutSeconds = envInt('ZENON_MAX_TIMEOUT_SECONDS', 60), most = envInt('MAX_BODY_BYTES', 10_000_000), hours = envInt('KEEP_REPLIES_HOURS', 30 * 24);
if (hours < 1) refuse('KEEP_REPLIES_HOURS has to be 1 or more');
const facilitator = env.FACILITATOR_PORT === undefined ? createZenonFacilitator() : new HTTPFacilitatorClient({
  url: `http://127.0.0.1:${env.FACILITATOR_PORT}`, timeoutMs: (maxTimeoutSeconds + 30) * 1000,
});
mkdirSync('.runtime', { recursive: true, mode: 0o700 });
const replies = new PaidReplies('.runtime/replies.sqlite'), credit = routes.find(({ requests }) => requests !== undefined);
const credits = credit === undefined ? undefined : new X402Credits('.runtime/credits.sqlite');
credits?.sell({ amount: credit.amount, asset, requests: credit.requests });
const shop = new x402HTTPResourceServer(
  acceptOldPrices(new x402ResourceServer(acceptUsedPayments(facilitator)).register(network, new ExactZenonServerScheme()), replies),
  Object.fromEntries(routes.filter(({ isCredit }) => !isCredit).map(({ method, path, amount, description }) => [`${method} ${comparablePath(path)}`, {
    accepts: { scheme: 'exact', network, payTo: readPayTo(env), maxTimeoutSeconds, price: { amount, asset } }, ...description === undefined ? {} : { description },
  }])),
);
shop.registerPaywallProvider(zenonPaywall);
await shop.initialize();

const authorization = env.SERVICE_AUTHORIZATION || undefined, tooLarge = { status: 413, body: { error: 'content_too_large' } };
/** The buyer has paid and has nothing for it. The same payment or request is good for another try, and `examples/sales.mjs undelivered` shows such a payment. */
function giveNothing(error, transaction) {
  if (!(error instanceof NothingSold)) throw error;
  console.error(`${plainText(error.message)}. The payment is ${transaction}`);
  return error.reply;
}

// If nobody reads these lines any more, the shop goes on.
process.stdout.on('error', () => {});
/** One line for each sale. What a buyer writes behind the `?` can be private, so it is not here. */
function saySold(what, { payer, requirements }) { console.log(plainText(`Sold ${what} for ${showAmount(requirements.amount, requirements.asset)} to ${payer}`)); }

/** One request of a credit. Its header `Authorization` belongs to the credit, and not to the service. */
async function serveCredit(request, url, { cost }) {
  const { authorization: header, ...headers } = request.headers, [, transaction] = /^Credits ([0-9a-f]{64})\./.exec(header) ?? [];
  if (transaction === undefined) return creditNeeded(`${origin}${credit.path}`);
  const body = await readBody(request, most);
  if (body === null) return tooLarge;
  const work = settlement => askService({ service, authorization, request: { method: request.method, headers }, url, body, settlement });
  try { return await credits.serve({ authorization: header, method: request.method, url: url.href, body, cost }, work); } catch (error) { return giveNothing(error, transaction); }
}

// What is for sale, for programs and AI agents. If the service sells one of these addresses itself, that one counts.
const list = { origin, routes, asset }, lists = new Map([
  ['/openapi.json', { status: 200, body: openApiOf(list) }], ['/llms.txt', { status: 200, type: 'text/plain; charset=utf-8', body: plainListOf(list) }],
].filter(([path]) => routeOf(routes, 'GET', path) === undefined)), notFound = { status: 404, body: { error: 'not_found', ...lists.has('/llms.txt') ? { list: `${origin}/llms.txt` } : {} } };

const listener = createListener(origin, async (request, url) => {
  if (!isClearPath(url.pathname)) return { status: 400, body: { error: 'unclear_address' } };
  if (request.method === 'GET' && lists.has(url.pathname)) return lists.get(url.pathname);
  if (!await isThere(service)) return { status: 503, body: { error: 'service_away', message: 'The program behind this shop does not answer. Nothing was paid' } };
  const isHead = request.method === 'HEAD', route = routeOf(routes, isHead ? 'GET' : request.method, url.pathname), key = url.searchParams.get('key');
  // Without this, a HEAD could get the price of a star, and its payment is good for the content later.
  if (route === undefined) return notFound;
  if (route.isCredit) return isHead ? notFound : serveCredit(request, url, route);
  if (route === credit && !X402Credits.isKey(key)) return { status: 400, body: { error: 'key_missing' } };
  const hasPayment = request.headers['payment-signature'] !== undefined, body = hasPayment ? await readBody(request, most) : null;
  if (hasPayment && body === null) return tooLarge;
  const { settlement, reply } = await takePayment(shop, request, url);
  if (reply) return reply;
  const { transaction, headers } = settlement;
  if (route === credit) {
    const isNew = !credits.has(transaction), opened = credits.open({ transaction, key, requests: credits.soldFor(settlement.requirements) ?? requestsFor(credit, asset, settlement.requirements), payer: settlement.payer });
    if (isNew) saySold(`${opened.requests} requests`, settlement);
    return { status: 200, headers, body: opened };
  }
  const work = async () => {
    const answer = await askService({ service, authorization, request, url, body, settlement });
    saySold(`${request.method} ${url.pathname}`, settlement);
    return answer;
  };
  try { return { ...await replies.serve(transaction, work, nameOfBody(body)), headers }; } catch (error) { return { ...giveNothing(error, transaction), headers }; }
});
const server = isSecure ? createSecureServer({ cert: readFileSync(env.TLS_CERT_FILE), key: readFileSync(env.TLS_KEY_FILE) }, listener) : createServer(listener);
const stopForgetting = forgetOldReplies(hours, { replies, credits });
server.listen(port, host, () => {
  for (const { method, path, amount, requests, cost } of routes) {
    const price = amount === undefined ? `${cost === 1 ? 'one request' : `${cost} requests`} of a credit` : showAmount(amount, asset);
    console.log(`Selling ${requests === undefined ? '' : `${requests} requests at `}${method} ${origin}${path} for ${price}`);
  }
});
for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => server.close(() => {
  stopForgetting();
  replies.close();
  credits?.close();
}));
