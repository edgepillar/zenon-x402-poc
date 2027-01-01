# Sell for ZNN with the official x402 server

A server that uses the official `@x402/core` packages can take ZNN. It needs two
parts of this repository: a class that explains Zenon payments to the official
server, and a facilitator, which checks the payments and sends them to the network.
This works only on the testnet.

## Try it

[A practice network](PRACTICE_NETWORK.md) is the quickest way. It needs no coins, and it runs in your own tests too.
With coins of the public testnet, it goes like this:

1. Follow steps 1 to 3 of [the first payment](PUBLIC_TESTNET_PAYMENT.md#step-by-step). They
   install the dependencies, make a certificate and fill `.env`.

2. Start the example server.

   ```sh
   node examples/official-server.mjs
   ```

3. Type the mnemonic of the test wallet in a second terminal, as in step 5 of the
   first payment. Then pay with the official client.

   ```sh
   node examples/official-client.mjs https://127.0.0.1:8402/paid
   ```

   `npm run buyer -- https://127.0.0.1:8402/paid` works as well.

## In your own server

Add this repository and the official packages to your project.

```sh
npm install --allow-git=root @x402/core@2.35.0 @x402/express@2.35.0 express github:edgepillar/zenon-x402-poc
```

npm 12 [needs the option](X402_SUPPORT.md#the-parts-of-the-package), because this package comes from GitHub.

```js
import { x402ResourceServer } from '@x402/core/server';
import { ExactZenonServerScheme } from 'zenon-x402-poc/exact/server';
import { createZenonFacilitator } from 'zenon-x402-poc/facilitator';

const server = new x402ResourceServer(createZenonFacilitator())
  .register('zenon:testnet', new ExactZenonServerScheme());
```

The official middlewares take this server object, for example with Express:

```js
import express from 'express';
import { paymentMiddleware } from '@x402/express';
import { zenonPaywall } from 'zenon-x402-poc/paywall';

const app = express();
app.use(paymentMiddleware({
  'GET /report': {
    accepts: {
      scheme: 'exact', network: 'zenon:testnet', payTo: 'z1...', maxTimeoutSeconds: 60,
      price: { amount: '100000', asset: 'zts1znnxxxxxxxxxxxxx9z4ulx' },
    },
  },
}, server, undefined, zenonPaywall));
app.get('/report', (request, response) => { response.json({ report: '...' }); });
```

Save both parts as `shop.mjs`. In the place of `'z1...'`, write the address that receives the money, or `process.env.ZENON_PAY_TO` to
take it from your settings. These are the last lines:

```javascript
// A payment needs HTTPS. A proxy in front of the shop adds it, and the shop believes what a proxy on this computer says.
app.set('trust proxy', 'loopback');
// Express also calls this if another program has the port.
app.listen(3000, '127.0.0.1', error => {
  if (error) throw error;
  console.log('Selling at the port 3000');
});
```

Now try it without coins, on a [practice network](PRACTICE_NETWORK.md). It adds the HTTPS too:

```sh
node node_modules/zenon-x402-poc/examples/practice-network.mjs practice 3000
```

The shop starts in a second terminal, with the settings of this network:

```sh
cd practice
node --env-file=.env ../shop.mjs
```

And this buys the report in a third one. The number is the most that it may pay:

```sh
cd practice
node ../node_modules/zenon-x402-poc/examples/official-client.mjs https://127.0.0.1:8443/report 100000
```

### Next to USDC

If your shop already takes USDC, add ZNN as a second offer. Each buyer pays with what their
wallet has. This shop offers both on their testnets. It can also [keep its replies](#settings), which then happens for ZNN only.
People with a wallet for USDC in their browser need the page of `@x402/paywall`, [together with ours](#settings). The first offer decides which
page they see.
You can keep an older version of the official packages, but not one before 2.29.0. Those let
some requests pass without a payment: with Fastify a [complete address](https://github.com/x402-foundation/x402/pull/3577)
in the first line, and everywhere the [method `HEAD`](https://github.com/x402-foundation/x402/pull/3796),
for which your shop does its work but sends no content. The tests run the programs of these pages
with 2.35.0 and again with 2.23.0, and the types of this repository fit both.

```sh
npm install @x402/evm@2.35.0
```

```js
import express from 'express';
import { HTTPFacilitatorClient, x402ResourceServer } from '@x402/core/server';
import { ExactEvmScheme } from '@x402/evm/exact/server';
import { paymentMiddleware } from '@x402/express';
import { ExactZenonServerScheme } from 'zenon-x402-poc/exact/server';
import { createZenonFacilitator } from 'zenon-x402-poc/facilitator';

const server = new x402ResourceServer([
  new HTTPFacilitatorClient({ url: 'https://x402.org/facilitator' }), createZenonFacilitator(),
])
  .register('eip155:84532', new ExactEvmScheme())
  .register('zenon:testnet', new ExactZenonServerScheme());

const app = express();
app.use(paymentMiddleware({
  'GET /report': {
    accepts: [
      { scheme: 'exact', network: 'eip155:84532', payTo: '0x...', price: '$0.001' },
      {
        scheme: 'exact', network: 'zenon:testnet', payTo: 'z1...', maxTimeoutSeconds: 60,
        price: { amount: '100000', asset: 'zts1znnxxxxxxxxxxxxx9z4ulx' },
      },
    ],
  },
}, server));
app.get('/report', (request, response) => { response.json({ report: '...' }); });
```

### With Next.js

A route of Next sells with its own package. Next reads the settings from the file `.env.local` in your project:

```sh
npm install --allow-git=root @x402/next@2.35.0 github:edgepillar/zenon-x402-poc
node node_modules/zenon-x402-poc/examples/settings.mjs .env.local
```

```js
// app/report/route.js
import { withX402, x402ResourceServer } from '@x402/next';
import { NextResponse } from 'next/server';
import { ExactZenonServerScheme } from 'zenon-x402-poc/exact/server';
import { createZenonFacilitator } from 'zenon-x402-poc/facilitator';

const server = new x402ResourceServer(createZenonFacilitator())
  .register('zenon:testnet', new ExactZenonServerScheme());

export const GET = withX402(async () => NextResponse.json({ report: '...' }), {
  resource: 'https://shop.example/report',
  accepts: {
    scheme: 'exact', network: 'zenon:testnet', payTo: 'z1...', maxTimeoutSeconds: 60,
    price: { amount: '100000', asset: 'zts1znnxxxxxxxxxxxxx9z4ulx' },
  },
}, server);
```

`resource` is [the address that buyers ask for](#behind-a-proxy). The route itself only knows
`localhost`. Next must not bundle this repository:

```js
// next.config.mjs
export default { serverExternalPackages: ['zenon-x402-poc'] };
```

To try it without coins, start a [practice network](PRACTICE_NETWORK.md#with-your-own-programs) for the port 3000, copy its
settings with `cp practice/.env .env.local`, and use `https://127.0.0.1:8443/report` as the `resource`. `npx next dev` then sells there.

A platform that runs each route as a function, such as Vercel, keeps no folder for the used
payments. Let the route use [a facilitator that runs on its own](#several-servers) there.

### On Cloudflare Workers

A Worker has no folder for the used payments and no connection to a Zenon node. It uses [a facilitator that runs on its
own](#several-servers), on a server of yours. The official package needs version 4 of Hono:

```sh
npm install --allow-git=root hono@4 @x402/hono@2.35.0 @x402/core@2.35.0 github:edgepillar/zenon-x402-poc wrangler
```

```js
// shop.js
import { HTTPFacilitatorClient, x402ResourceServer } from '@x402/core/server';
import { paymentMiddleware } from '@x402/hono';
import { Hono } from 'hono';
import { ExactZenonServerScheme } from 'zenon-x402-poc/exact/server';
import { zenonPaywall } from 'zenon-x402-poc/paywall';

const routes = {
  'GET /report': {
    accepts: {
      scheme: 'exact', network: 'zenon:testnet', payTo: 'z1...', maxTimeoutSeconds: 60,
      price: { amount: '100000', asset: 'zts1znnxxxxxxxxxxxxx9z4ulx' },
    },
  },
};
const app = new Hono();
let pay;
app.use((context, next) => {
  // A Worker gets its settings with a request.
  const { FACILITATOR, FACILITATOR_TOKEN } = context.env, headers = { Authorization: `Bearer ${FACILITATOR_TOKEN}` };
  pay ??= paymentMiddleware(routes, new x402ResourceServer(new HTTPFacilitatorClient({
    url: FACILITATOR, timeoutMs: 90_000, createAuthHeaders: async () => ({ supported: headers, verify: headers, settle: headers }),
  })).register('zenon:testnet', new ExactZenonServerScheme()), undefined, zenonPaywall);
  return pay(context, next);
});
app.get('/report', context => context.json({ report: '...' }));
export default app;
```

Save this as `wrangler.jsonc`, with the address of your facilitator:

```json
{
  "name": "shop",
  "main": "shop.js",
  "compatibility_date": "2026-12-01",
  "compatibility_flags": ["nodejs_compat"],
  "vars": { "FACILITATOR": "https://facilitator.example" }
}
```

`npx wrangler secret put FACILITATOR_TOKEN` stores the token, and `npx wrangler deploy` publishes the shop. The test sells from
the local runtime of Cloudflare, `npx wrangler dev`, and not from its network.

To try it without coins, start a [practice network](PRACTICE_NETWORK.md) and, in its folder, the facilitator with
`node ../node_modules/zenon-x402-poc/src/facilitator-cli.js`. Write `http://127.0.0.1:8403` into `FACILITATOR`. This shop then sells at
`https://127.0.0.1:8787/report`:

```sh
npx wrangler dev --local-protocol https --https-key-path practice/tls-key.pem --https-cert-path practice/tls-cert.pem
```

This shop keeps no replies, so a buyer who loses one has paid for nothing. With a namespace of Workers KV, it can give the same
reply to the same payment again. Start [the facilitator](#several-servers) with `FACILITATOR_ACCEPTS_USED_PAYMENTS=yes`
then, add `"kv_namespaces": [{ "binding": "REPLIES" }]` to the settings, import `paymentIdOf` from
`zenon-x402-poc/exact/server` too, and let this take the place of the last route:

```js
app.get('/report', async context => {
  // A payment on another network has no id here, because nobody can use it twice.
  const { REPLIES } = context.env, id = paymentIdOf(context.req.header('PAYMENT-SIGNATURE')), kept = id === null ? null : await REPLIES.get(id);
  const reply = kept ?? JSON.stringify({ report: '...' });
  // A month is long enough for a buyer to come back.
  if (id !== null && kept === null) await REPLIES.put(id, reply, { expirationTtl: 30 * 86_400 });
  return context.body(reply, 200, { 'Content-Type': 'application/json' });
});
```

### Changing prices

A price can depend on the request. Write a function instead of it, here for a text that costs 0.000001 ZNN for each letter.
Give all paid routes of your shop to one call of `paymentMiddleware`:

```js
app.use(express.text());
app.use(paymentMiddleware({
  'POST /translation': {
    accepts: {
      scheme: 'exact', network: 'zenon:testnet', payTo: 'z1...', maxTimeoutSeconds: 60,
      price: ({ adapter }) => ({ amount: String(100 * (String(adapter.getBody() ?? '').length || 1)), asset: 'zts1znnxxxxxxxxxxxxx9z4ulx' }),
    },
  },
}, server));
```

The server asks for the price again when the payment arrives. So a buyer who then sends a longer text gets a new offer and no
translation.

A buyer needs some seconds between your offer and the payment. If the price follows a rate, it can change just then. The buyer
of this repository takes the new offer once, within its limits, but others only get an error. So also accept the
price from before the last change. This sells for one cent, with a rate from a source of your choice:

```js
const readRate = async () => 0.5; // Dollars for one ZNN, from a source that you trust.
let rates = [await readRate()];
setInterval(async () => {
  try { rates = [await readRate(), rates[0]]; } catch { /* The last rate stays. */ }
}, 5 * 60_000).unref();

const ZNN = 'zts1znnxxxxxxxxxxxxx9z4ulx', inZnn = (dollars, rate) => ({ amount: String(Math.ceil(dollars / rate * 1e8)), asset: ZNN });
const offer = { scheme: 'exact', network: 'zenon:testnet', payTo: 'z1...', maxTimeoutSeconds: 60 };
app.use(paymentMiddleware({
  'GET /quote': { accepts: [{ ...offer, price: () => inZnn(0.01, rates[0]) }, { ...offer, price: () => inZnn(0.01, rates.at(-1)) }] },
}, server));
```

**Payments for an old price.** Somebody can have paid just before you change a price, and get no reply, because the connection broke or the
work of your shop failed. The official server compares a payment only with your offers of now, so the buyer could never come back with it. If your
shop [keeps its replies](#settings), one more line lets it take a payment that it has sent to the network itself, for the price of then:

```javascript
acceptOldPrices(server, replies); // From 'zenon-x402-poc/paid-replies', like PaidReplies.
```

A payment says only for which address it was, not for which method or content, and both can change the price. So it is good for the price of then only
with the same method, and never for a request with content, such as the translation above. The price must not depend on a header. For all other payments that got
nothing, [give the money back](#give-money-back).

The buyer gets what the address gives today. If you sell something larger for a higher price, give it an address of its own.

It does the same after another change of the offer, such as a new description. A payment that never reached the network has to fit your
offers of now, so nobody can keep a cheap one for later. `createZenonFetch` sends such a payment again by itself. The
[shop on a server](SHOP_ON_A_SERVER.md) has this line already.

### Replies in parts

A text that an AI model writes comes part by part, and a large file should not fill the memory of your shop. The official
middlewares for Express and Hono keep the whole reply until your handler has ended. The one for Fastify sends each part
at once. With Express, a route can take the payment itself, below the program [from above](#in-your-own-server):

```js
import { x402HTTPResourceServer } from '@x402/core/server';
import { takePayment } from 'zenon-x402-poc/node-http';

const stories = new x402HTTPResourceServer(server, {
  'GET /story': {
    accepts: {
      scheme: 'exact', network: 'zenon:testnet', payTo: 'z1...', maxTimeoutSeconds: 60,
      price: { amount: '100000', asset: 'zts1znnxxxxxxxxxxxxx9z4ulx' },
    },
  },
});
await stories.initialize();
app.get('/story', async (request, response) => {
  const url = new URL(`${request.protocol}://${request.host}${request.originalUrl}`);
  const { settlement, reply } = await takePayment(stories, request, url);
  if (reply) return response.status(reply.status).set(reply.headers).send(reply.body);
  response.set(settlement.headers).type('text/event-stream');
  for (const word of ['Once', 'upon', 'a', 'time']) {
    response.write(`data: ${word}\n\n`);
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  return response.end();
});
```

A plain Node server can return a stream as the `body` of a reply, with `createListener` as in the
[example](../examples/official-server.mjs). [The page for Python](PYTHON_X402_SERVER.md#replies-in-parts) has a route for
FastAPI. The buyers of this repository and their [proxy](OFFICIAL_X402_CLIENT.md#from-other-languages) pass on each part at
once.

If the connection breaks, the buyer has only what came until then, unless you keep the reply:
[`PaidReplies.serve`](#settings) also takes an async generator or a stream as its `body`. It sends each part on and keeps
the whole reply, even if the buyer is gone. The same payment then gets it from the start. A kept reply has to fit into
memory. In a route of Express, send it [with `pipeline`](CREDITS.md#answers-that-come-in-parts).

### Settings

Your program needs the settings of the public testnet. This writes them into a file for
`node --env-file=.env`, which Next also reads by itself:

```sh
node node_modules/zenon-x402-poc/examples/settings.mjs .env
```

The [example](../examples/official-server.mjs) shows a plain Node server without a framework. If your
shop is ready, [another page](SHOP_ON_A_SERVER.md) shows how to run it on a server.

- **Price.** Name the token and its atomic units, for example
  `{ amount: '100000', asset: 'zts1znnxxxxxxxxxxxxx9z4ulx' }` for 0.001 ZNN. A price
  in dollars is refused, because ZNN has no fixed value in dollars. Any other token of the
  network works in the same way. The examples take its address from `ZENON_ASSET`.
- **Many requests.** A payment is too slow for every single request. Sell
  [credits](CREDITS.md) instead: one payment for many requests.
- **Order.** The server settles before your handler runs. That takes about ten
  seconds, until the next momentum. If your handler fails afterwards, the buyer has
  already paid.
- **Waiting.** If no momentum includes the payment within `maxTimeoutSeconds`, the
  buyer gets 402 with the reason `settlement_pending`. The buyer can send the same
  payment again. It is not taken twice. The buyers of this repository
  [keep their payment](OFFICIAL_X402_CLIENT.md) for this.
- **Lost replies.** If your reply gets lost, the buyer has paid and has nothing. The
  example therefore keeps each reply with
  [`PaidReplies`](../src/x402-paid-replies.js) in a SQLite file. With `acceptUsedPayments`
  around the facilitator, the same payment gets the same reply again. Your handler does not
  run a second time. The file grows with each reply, so `forgetOldReplies(30 * 24, { replies })`, from the same
  module, forgets the content of those that are older than 30 days, and goes on with that every hour. Behind a middleware, the id of the
  payment is `paymentIdOf(header)`, with the `PAYMENT-SIGNATURE` header and the function from
  `zenon-x402-poc/exact/server`. For a payment in [another coin, such as USDC](#next-to-usdc), the id is null,
  and `PaidReplies` then only runs your handler.
- **Requests with a body.** A payment names the address, not the content of the request. Give
  `PaidReplies.serve` the hash of the body as its third argument. The same payment with
  another body then gets 409, not the reply to the first one.
- **Your money.** On Zenon a transfer waits until its recipient receives it. Wallet apps
  usually do this by themselves while they are open. Until then the balance does not show it.
  For a test wallet without an app, [one command](PUBLIC_TESTNET_PAYMENT.md#your-test-wallet)
  does it.
- **Time.** `maxTimeoutSeconds` can be 300 at most for an offer in ZNN.
- **A proxy for the internet.** If your server reaches the internet only through the proxy in `HTTPS_PROXY`, start your
  shop or the facilitator with `NODE_USE_ENV_PROXY=1`. Otherwise it cannot reach the Zenon node.
- **People with a browser.** A browser cannot pay. `zenonPaywall` is the page that somebody sees who
  opens your address in one: what it costs, and that a program or an AI agent can buy it. Without it, the
  official server shows a note for you as the developer. The adapters for Hono, Fastify and Next.js take it in
  the same place, and a plain Node server with `registerPaywallProvider`, as in the
  [example](../examples/official-server.mjs). Next to the wallets of `@x402/paywall`, add it to
  `createPaywall()` with `withNetwork(zenonPaywall)`.
- **Extensions.** Extensions of x402, for example the directory Bazaar, payment identifiers or
  signed receipts, work as on other networks. They make an offer larger. Keep the examples for Bazaar short: programs in Python with
  aiohttp take 8,190 bytes for one header, and Node.js takes 16 KB for all headers together. [The check](#check-your-shop) says if an offer has more.
- **Confirmations.** `extra: { minimumMomentumConfirmations: 3 }` next to the price
  asks for more momentums. The buyer sends the same payment again until they exist,
  as the [example client](../examples/official-client.mjs) does. The network can replace its newest
  momentum, and then a payment with one confirmation can get lost after you have delivered. So
  ask for more if you sell something expensive.

### Behind a proxy

Buyers pay only for the address that they asked for, and it has to start with `https://`. If a
proxy such as nginx or Caddy adds TLS in front of your server, the server does not know this
address. With Express, add `app.set('trust proxy', 'loopback')`, and with Fastify the option
`trustProxy: 'loopback'`. If the proxy is not on the same computer, write its address instead of
`loopback`. The proxy has to pass on the header `Host` and to set `X-Forwarded-Proto`. Caddy does
both by itself. nginx needs a `proxy_set_header` for each, as [below](#many-requests).

Other servers for JavaScript need the address in the route:

```js
'GET /report': {
  resource: 'https://shop.example/report',
  accepts: { /* as above */ },
},
```

A payment for this address is good for every query behind it. The pages for
[Python](PYTHON_X402_SERVER.md#behind-a-proxy) and [Go](GO_X402_SERVER.md#behind-a-proxy) say what
their servers need.

The proxy should wait about 30 seconds longer than `maxTimeoutSeconds` for a reply. nginx gives
up after 60 seconds, unless you change `proxy_read_timeout`. Hosting platforms and some programs that run a shop, such as
[gunicorn](PYTHON_X402_SERVER.md#flask-on-a-server) and [`Bun.serve`](X402_SUPPORT.md#with-bun-or-deno), have limits of their
own. If one of them ends the request, the buyer has often paid already. `maxTimeoutSeconds: 20` keeps it short where you
cannot change the limit. A buyer who gets `settlement_pending` then sends the same payment again.

Offers and payments travel in headers. An offer has about 0.7 KB and a payment 2 KB, and both grow with
the address, the description and extensions. nginx takes 4 or 8 KB from your server and 8 KB from a
buyer. If your addresses have more than 2,000 letters, raise `proxy_buffer_size` and
`large_client_header_buffers`.

### Many requests

Anybody can send worthless payments, and your facilitator asks its node about each of them. In a trial on one computer, 300 programs
did that at once. The shop refused about 300 payments in a second, and an honest buyer waited four seconds instead of one. A node far away is
slower, and it may belong to somebody else. So let the proxy limit how often each visitor may ask. This is a whole site for nginx, for example
`/etc/nginx/conf.d/shop.conf`:

```nginx
limit_req_zone $binary_remote_addr zone=shop:10m rate=5r/s;

server {
  listen 443 ssl;
  server_name shop.example;
  ssl_certificate /etc/letsencrypt/live/shop.example/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/shop.example/privkey.pem;

  location / {
    # A visitor may ask 20 times at once, and then five times in a second.
    limit_req zone=shop burst=20 nodelay;
    limit_req_status 429;
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    # A payment waits for the network.
    proxy_read_timeout 90s;
  }
}
```

A purchase needs two requests, and a few more while the payment waits. If a buyer of this repository gets 429 for a paid request, it
waits a little and sends the same payment again. Caddy needs a [module](https://github.com/mholt/caddy-ratelimit) for such a limit. For
[credits](CREDITS.md), allow as many requests as your buyers may make.

## Check your shop

A wrong character in the address that receives the money, a price of `0.001` or an old network: buyers then leave without a word. This
looks at your shop as a buyer does, and says what would keep somebody from paying:

```sh
node node_modules/zenon-x402-poc/examples/check-shop.mjs https://shop.example/report
```

```text
Price: 0.001 ZNN, paid to z1qzal...
Buyers on the public testnet can pay here
```

It needs no wallet and no coins. At the end, it sends one payment from a new account that has nothing. Your facilitator refuses that, but it has
to ask its Zenon node first, so both of them work. Nothing reaches the network or your list of sales. For another method than GET, write it
behind the address. The exit status is 1 if there is a problem, so a program can watch your shop with it.

If the address needs a [credit](CREDITS.md) and says where buyers get one, this looks at that place.

The shop can be in any language. [For a tool of an MCP server](PAID_MCP_TOOLS.md#sell-it-from-your-server), write its name behind the address.
This cannot see whether your shop keeps its replies, or what it delivers.
The simple server of `npm run server` does not tell a buyer whether its node answers, and then this says so.

## What you have sold

This shows the sales of each day. Start it in the folder of your shop:

```sh
node node_modules/zenon-x402-poc/examples/sales.mjs
```

```text
2026-12-22  0.012 ZNN from 12 payments of 3 buyers
2026-12-23  0.003 ZNN from 3 payments of 2 buyers
Sum: 0.015 ZNN from 15 payments of 4 buyers
```

With a day behind it, such as `2026-12-23`, it lists every payment of this day with its buyer, the
address that was paid for and the transaction. A program gets the same list from `readSales()` of
`zenon-x402-poc/sales`. Both read what the facilitator has kept in `.runtime/facilitator`.

On Zenon, money waits until its recipient receives it. `examples/wallet.mjs` does that with
the words of the wallet that your shop is paid to, and shows its balance. The shop itself never
needs these words.

### What your buyers can still ask for

If you sell [credits](CREDITS.md), your buyers have paid for requests that they have not made yet. Look at this before you close a shop or move it:

```sh
node node_modules/zenon-x402-poc/examples/sales.mjs credits
```

```text
2026-12-31 08:15:46  37 of 100 requests left for z1qr...
  https://explorer.testnet.zenon.info/transaction/2569d0cf...
Sum: 37 requests left, for which the buyers have paid 0.0185 ZNN
```

It reads the credits in `.runtime/credits.sqlite`. If yours are elsewhere, name the folder of the facilitator and then the file: `credits .runtime/facilitator other/credits.sqlite`. A
program gets the list from `readUnusedCredits()` of `zenon-x402-poc/sales`.

### What you have not delivered

The work of your shop can fail after a payment. If your shop [keeps its replies](#settings) in `.runtime/replies.sqlite`, or
[credits](CREDITS.md) in `.runtime/credits.sqlite`, as in our guides, this lists the payments for which it has neither:

```sh
node node_modules/zenon-x402-poc/examples/sales.mjs undelivered
```

It also lists a payment whose work still runs, one whose buyer has not come back for the reply, and one that your shop has sent
before it stopped, without seeing it on the network. The same payment is good for another
try, so most of them end by themselves. If one stays, give the money back.

A sale whose file is broken is not in the list. Its transaction stands below. The list knows only these files. An address of your shop that keeps no replies shows here with every sale, although you have delivered.
Sales from before your shop kept anything are left out. If the replies are elsewhere, name the folder of the facilitator and then the
file: `undelivered .runtime/facilitator other/replies.sqlite`. That also works for a shop in
[Python](PYTHON_X402_SERVER.md#keep-your-replies) or [Go](GO_X402_SERVER.md#keep-your-replies). A program gets the list from
`readUndelivered()` of `zenon-x402-poc/sales`.

### Give money back

Nobody can take a payment back from the network. If you could not deliver, send the money back yourself. This takes the transaction from
the list above, and the words of the wallet that your shop is paid to:

```sh
node --env-file=.env --env-file=wallet.env node_modules/zenon-x402-poc/examples/wallet.mjs refund 0283ee71...
```

It sends the same amount to the buyer who has paid. The refund names the payment, and everybody can read that on the
network. So the same command does nothing the second time, also on another computer. Receive the money of your shop first, with
the command from above. In the folder of your shop, the list of sales then shows what went back:

```text
Sum: 0.015 ZNN from 15 payments of 4 buyers, 0.001 ZNN went back
```

The payment is good for nothing any more before the money goes, or its buyer could have both. A facilitator that
[accepts used payments](#several-servers) refuses it, and a [credit](CREDITS.md) that it has bought ends. So start the command in the folder of
your shop. If the shop is on another computer than your wallet, start it [there first](SHOP_ON_A_SERVER.md#if-you-give-money-back). It knows
the credits in `.runtime/credits.sqlite`. If yours are in another file, call `credits.cancel(transaction)` first.

If the command stops before the money has gone, start it again. Until then, the [list from above](#what-you-have-not-delivered) shows the payment, because its
buyer has nothing for it.

The wallet of the buyer [shows the refund too](OFFICIAL_X402_CLIENT.md#what-your-program-has-bought) as soon as it has received the money.

## The facilitator

It has no wallet and only sends blocks that buyers have signed. `createZenonFacilitator` runs it
inside of your program.

If you already run an official `x402Facilitator` for other networks, this adds Zenon to it:

```js
import { createZenonFacilitatorScheme } from 'zenon-x402-poc/facilitator';

facilitator.register('zenon:testnet', createZenonFacilitatorScheme());
```

It works on up to 16 payments at the same time, each with its own connection to the
node. Others wait for their turn. A payment that only waits for its momentum gives its place to another one, and up to
240 can wait like this. With a fast disk, 250 buyers who pay at the same moment get their reply after the same momentum. If the node does not answer in time, only that
payment fails, and the buyer can send it again. If the payment got lost on its way to the
network, the facilitator then sends the same block once more. A worthless payment also
occupies a connection for a few seconds until it is refused. If your server is public,
[limit the requests of each visitor](#many-requests) in front of it.

Each payment succeeds once. After that, the facilitator answers `duplicate_settlement`. It
remembers used payments in `.runtime/facilitator`, with one small folder for each. Their
number does not matter, but a million payments need about 6 GB and three million small files. This makes one line of each sale that is older than
30 days, and removes its folder. Start it now and then, also while the shop runs:

```sh
node node_modules/zenon-x402-poc/examples/sales.mjs compact 30
```

All [lists of your sales](#what-you-have-sold) still have them. They read the lines from a file for each month, such as `.runtime/facilitator/sales-2026-12.jsonl`. Without its folder, the
facilitator refuses a payment that is already on the network, so nobody can use it twice. A sale keeps its folder if its buyer can still come back for something: you have [not delivered](#what-you-have-not-delivered),
or its credit has requests left. The command looks for your replies as that list does, so name them in the same way if they are elsewhere: `compact 30 .runtime/facilitator other/replies.sqlite`. Choose more days than your shop keeps its replies, because a buyer
of the official middleware who comes back after that hears only that the payment is used. A program does the same with `compactSales({ days: 30 })` of `zenon-x402-poc/sales`.

Problems have the names of the x402 specification where it has one, such as
`insufficient_funds`. The others start with `invalid_exact_zenon_`. The message next
to the name says what exactly was wrong.

Everybody can see a payment on the network. A secret salt in it proves that the buyer
sends it. Do not write payments to a public log.

The [draft specification](SCHEME_EXACT_ZENON.md) lists all rules and names.

### If payments fail

[The check](#check-your-shop) finds most mistakes in the settings of a shop.
Some problems no buyer can solve: the disk of your shop is full, its Zenon node does not answer or does
not send transactions, or the testnet was reset. The facilitator then writes a line such as this one to the error output, for each
problem at most once in ten minutes:

```text
A payment failed: The facilitator cannot write its files. The disk may be full
```

To send these messages somewhere else, give `createZenonFacilitator` a function as `onProblem`. The buyers
get the reason `unexpected_settle_error` or `settlement_pending`. Their payment stays good, and those of
this repository send it again.

### Several servers

Several copies of your server on one computer, for example in PM2, can each run their own
facilitator. They have to share its folder, `.runtime/facilitator` or the one that you pass as
`folder`. A payment that reaches two copies at the same moment then still succeeds only once.
They also have to share the files of `PaidReplies` and [`X402Credits`](CREDITS.md), if you use
them. If two copies get the same request at the same moment, both do the work. It still counts
once, and the buyer gets the same reply from both. [In containers](SHOP_ON_A_SERVER.md), all of this
needs a common volume.

Servers on several computers have no common folder. They need one facilitator that runs on its
own, and they cannot use `PaidReplies` or `X402Credits` together. Servers in
[Python](PYTHON_X402_SERVER.md) and [Go](GO_X402_SERVER.md) use such a facilitator too. Start it
in the folder with the `.env` file:

```sh
node node_modules/zenon-x402-poc/src/facilitator-cli.js
```

It answers `GET /supported`, `POST /verify` and `POST /settle` as the x402 specification
describes. `FACILITATOR_PORT` changes its port, 8403, and `FACILITATOR_HOST` the address on which it
listens, 127.0.0.1. In your servers, replace `createZenonFacilitator()` by
`new HTTPFacilitatorClient({ url, timeoutMs })` from `@x402/core/server`. Let `timeoutMs` be about 30
seconds longer than the `maxTimeoutSeconds` of your offers.

Everybody who can reach it can use it. For servers on other computers, start it with a long random text in
`FACILITATOR_TOKEN`, for example from `openssl rand -hex 32`. Each request then needs the header `Authorization: Bearer <token>`,
which the official client sends with `createAuthHeaders`, as in [the shop for Cloudflare](#on-cloudflare-workers). Shops in
[Python](PYTHON_X402_SERVER.md#a-facilitator-on-another-computer) and [Go](GO_X402_SERVER.md#a-facilitator-on-another-computer) send it too. Put a proxy
with TLS in front of it, so that nobody can read the token on its way:

```sh
caddy reverse-proxy --from facilitator.example --to 127.0.0.1:8403
```

For servers in [other containers](SHOP_ON_A_SERVER.md#a-shop-in-python-or-go), it can listen on their network.

One facilitator can also serve the shops of other people. It has no wallet and cannot change where a payment goes, so they
only trust it to say the truth about their payments:

- **Tokens.** Give each shop its own token. `FACILITATOR_TOKEN` takes several of them, with commas in between. To lock out
  one shop, remove its token and start the facilitator again.
- **Used payments.** Do not accept them, as described below, unless you know that every shop keeps its replies.
- **Its folder.** The payments of all shops are in `.runtime/facilitator`. `node examples/sales.mjs` lists them, and each has the
  address of its shop.
- **Load.** Use a node of your own if many shops share it. Each payment also waits for the disk several times, so that a
  power cut costs no sale. On a slow disk, that takes longer than everything else.

A payment succeeds once, so a buyer who lost the reply gets nothing for it any more. A shop that keeps its replies can do
better: with `FACILITATOR_ACCEPTS_USED_PAYMENTS=yes`, a used payment succeeds again, and the shop gives the reply that it
has kept. The pages for [Python](PYTHON_X402_SERVER.md#keep-your-replies) and [Go](GO_X402_SERVER.md#keep-your-replies) and
the shop [for Cloudflare](#on-cloudflare-workers) show how. All shops that use this facilitator have to do that. Any other one
would sell twice for one payment.

## What the test shows

The [test](../test/simple-commands.test.mjs) starts the facilitator and the example
server and pays with the official client on a synthetic node with active Dynamic
Plasma. It covers an empty wallet, a payment for another address, a late inclusion,
three confirmations, two buyers at the same time, a node that is away, and a payment that
a stranger copied from the network. The buyer gets the same reply again after a restart of
both servers. Without its journal, the facilitator refuses the used payment.
[A test with three copies](../test/several-copies.test.mjs) gives all of them the same payments
and requests at the same moment.

[Another test](../test/official-packages.test.mjs) runs the Express program of this page as
it stands. Its buyer is the program of the [page for buyers](OFFICIAL_X402_CLIENT.md). It also
runs shops with the official adapters for Hono and Fastify, a buyer with the one for axios, and
three shops behind a proxy. It asks these shops for their report with 22 spellings of its address
and other methods, and none of them gives it away. A [third test](../test/official-next.test.mjs) builds the shop for
Next.js, starts it behind a proxy, and lets another route of it buy there. They use version 2.35.0
of the official packages. All of this except Next.js
[runs again](../test/older-official-packages.test.mjs) with 2.23.0. A real payment is not part of
the tests. [Another page](X402_SUPPORT.md) lists the payments on the public testnet.
