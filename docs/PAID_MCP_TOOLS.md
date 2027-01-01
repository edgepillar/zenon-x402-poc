# Sell and buy MCP tools with ZNN

An MCP server gives tools to AI agents. With the official x402 package for MCP it can ask for
a payment for each call, and an agent can pay in ZNN without a person. This works only on the
testnet. To let an agent buy from websites and APIs, [give it a wallet](AGENT_WALLET.md).

A tool can run on the computer of the agent, as in the first example, or [on your server](#sell-it-from-your-server).
An agent can pay for each call, or once for [many fast ones](#many-calls-for-one-payment). Whoever
owns a computer can change what runs on it, so a tool that people should pay for belongs on your server.

The programs below need these packages:

```sh
npm install --allow-git=root @x402/mcp@2.35.0 @x402/core@2.35.0 @modelcontextprotocol/sdk zod@4 github:edgepillar/zenon-x402-poc
```

They also need the settings of the public testnet. This writes them into `network.env`:

```sh
node node_modules/zenon-x402-poc/examples/settings.mjs network.env
```

## Sell a tool

Save this as `tools.mjs`, and write the address that receives the money into `payTo`.

```js
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createPaymentWrapper, x402ResourceServer } from '@x402/mcp';
import { ExactZenonServerScheme } from 'zenon-x402-poc/exact/server';
import { createZenonFacilitator } from 'zenon-x402-poc/facilitator';
import { z } from 'zod';

// The standard output belongs to the protocol.
console.log = console.error;
// The client chooses where this program starts. What it has sold stays in this folder.
process.chdir(import.meta.dirname);

const payments = new x402ResourceServer(createZenonFacilitator())
  .register('zenon:testnet', new ExactZenonServerScheme());
await payments.initialize();
const accepts = await payments.buildPaymentRequirements({
  scheme: 'exact', network: 'zenon:testnet', payTo: 'z1...', maxTimeoutSeconds: 60,
  price: { amount: '100000', asset: 'zts1znnxxxxxxxxxxxxx9z4ulx' },
});
const paid = createPaymentWrapper(payments, { accepts, resource: { url: 'mcp://tool/report' } });

const server = new McpServer({ name: 'reports', version: '1.0.0' });
server.tool('report', 'Writes a report. Costs 0.001 ZNN.', { about: z.string() }, paid(
  async ({ about }) => ({ content: [{ type: 'text', text: `All about ${about}` }] }),
));
await server.connect(new StdioServerTransport());
```

[The facilitator](OFFICIAL_X402_SERVER.md#the-facilitator) inside of this program checks the
payments and sends them to the network.

Do not give a paid tool an `outputSchema`. The official client compares each reply with it, also the offer, and then refuses to pay.

## Buy it as an agent

Save this as `agent.mjs` next to the other file. It starts the server and calls the tool.

```js
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { x402Client } from '@x402/core/client';
import { x402MCPClient } from '@x402/mcp';
import { ExactZenonScheme } from 'zenon-x402-poc/exact/client';
import { leaveUnanswered, onceMoreAfterFailure } from 'zenon-x402-poc/offers';
import { openZenonWallet } from 'zenon-x402-poc/wallet';

const network = 'zenon:testnet', asset = 'zts1znnxxxxxxxxxxxxx9z4ulx';
const wallet = openZenonWallet({ limits: { [asset]: { payment: '100000', day: '1000000' } } });
const payer = new x402Client()
  .setSpendControls({ allowedAssets: [{ network, asset }] })
  .register(network, new ExactZenonScheme(wallet));
// The address of a server far away. Without one, the agent starts the server from above.
const [address] = process.argv.slice(2);
// With an offer for something else, the server could use the payment there.
const options = {
  autoPayment: true,
  onPaymentRequested: ({ toolName, paymentRequired }) => paymentRequired.resource.url === `${address ?? 'mcp://tool'}/${toolName}`,
};
const agent = new x402MCPClient(leaveUnanswered(new Client({ name: 'agent', version: '1.0.0' }), wallet), payer, options);
// If the tool fails after the payment, the next call tries it once more with the same one.
agent.onAfterPayment(onceMoreAfterFailure(wallet));
await agent.connect(address ? new StreamableHTTPClientTransport(new URL(address)) : new StdioClientTransport({
  command: process.execPath, args: ['--env-file=network.env', 'tools.mjs'],
}));

const { content } = await agent.callTool('report', { about: 'Zenon' }, { timeout: 120_000 });
console.log(content[0].text);
await agent.close();
```

The wallet and its limits are those of the [page for buyers](OFFICIAL_X402_CLIENT.md). It also
[lists what the agent has bought](OFFICIAL_X402_CLIENT.md#what-your-program-has-bought). Give the
words of a test wallet in `ZENON_MNEMONIC`:

```sh
node --env-file=network.env agent.mjs
```

The server gets none of the agent's settings, so it never sees the words of the wallet.

- **Without coins.** Start a [practice network](PRACTICE_NETWORK.md) and save both programs in its folder. There,
  `cp .env network.env` makes the settings for the tool, and `node --env-file=.env agent.mjs` buys.
- **Several calls at once.** Each call gets its own payment and its own reply. The wallet pays
  for one after the other.
- **Late payments.** If the network needs more time, the reply names `settlement_pending`. Call
  the tool again. The wallet then sends the same payment.
- **Calls that end early.** If you give up, or the connection breaks, the next call uses the same payment. `leaveUnanswered` tells the
  wallet about that.
- **A tool that fails.** If a tool fails after its payment, the next call uses the same payment. A seller who keeps the replies then
  tries the work again for nothing. This happens once for each payment, because an error can also mean something else.
- **A person in between.** `onPaymentRequested` sees each offer first and returns `false` to
  refuse it. It can also wait for the answer of a person.
- **Lost replies.** The seller can [keep the replies](OFFICIAL_X402_SERVER.md), with the
  arguments of the call as the third argument of `PaidReplies.serve`. The payment is in
  `context.meta['x402/payment']`, where `context` is the second argument of the tool.

## Let any MCP client pay

Most MCP clients cannot pay. This program stands between such a client and a paid server. It
shows the same tools, pays for each call within the limits of the wallet, and adds the
transaction to the reply. Save it as `paying-proxy.mjs`:

```js
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { x402Client } from '@x402/core/client';
import { x402MCPClient } from '@x402/mcp';
import { ExactZenonScheme } from 'zenon-x402-poc/exact/client';
import { explainFailure } from 'zenon-x402-poc/fetch';
import { leaveUnanswered, onceMoreAfterFailure } from 'zenon-x402-poc/offers';
import { openZenonWallet } from 'zenon-x402-poc/wallet';

// The standard output belongs to the protocol.
console.log = console.error;
// The client chooses where this program starts. The wallet and its limits always stay in this folder.
process.chdir(import.meta.dirname);

const network = 'zenon:testnet', asset = 'zts1znnxxxxxxxxxxxxx9z4ulx';
const wallet = openZenonWallet({ limits: { [asset]: { payment: '100000', day: '1000000' } } });
const payer = new x402Client()
  .setSpendControls({ allowedAssets: [{ network, asset }] })
  .register(network, new ExactZenonScheme(wallet));
// The command of the paid server, or its address.
const [command, ...args] = process.argv.slice(2), isFarAway = command.startsWith('https://');
// With an offer for something else, the server could use the payment there.
const options = {
  autoPayment: true,
  onPaymentRequested: ({ toolName, paymentRequired }) => paymentRequired.resource.url === `${isFarAway ? command : 'mcp://tool'}/${toolName}`,
};
const buyer = new x402MCPClient(leaveUnanswered(new Client({ name: 'paying-proxy', version: '1.0.0' }), wallet), payer, options);
// If the tool fails after the payment, the next call tries it once more with the same one.
buyer.onAfterPayment(onceMoreAfterFailure(wallet));
await buyer.connect(isFarAway ? new StreamableHTTPClientTransport(new URL(command)) : new StdioClientTransport({ command, args }));

const proxy = new Server({ name: 'paying-proxy', version: '1.0.0' }, { capabilities: { tools: {} } });
proxy.setRequestHandler(ListToolsRequestSchema, () => buyer.listTools());
proxy.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
  const { content, isError, paymentResponse } = await buyer.callTool(params.name, params.arguments, { timeout: 120_000, signal }).catch(error => {
    // The client shows only this message to its model.
    throw new Error(explainFailure(error) ?? error.message, { cause: error });
  });
  const receipt = paymentResponse?.success ? [{ type: 'text', text: `Paid with ${paymentResponse.transaction}` }] : [];
  return { content: [...content, ...receipt], isError };
});
// Without its client, this program and the paid server would otherwise run on.
process.stdin.once('end', () => buyer.close());
await proxy.connect(new StdioServerTransport());
```

It ends with its client. Give your client this command instead of the one of the paid server, for
example in Claude Code:

```sh
claude mcp add --scope user reports "--" node --env-file="$PWD/network.env" --env-file="$PWD/wallet.env" "$PWD/paying-proxy.mjs" node --env-file="$PWD/network.env" "$PWD/tools.mjs"
```

Every file needs its whole path, because the client can start the proxy in any folder. For a server far away, its
address such as `https://shop.example/mcp` takes the place of everything behind `paying-proxy.mjs`.

The client starts the program, so `ZENON_MNEMONIC` has to be in a file, here `wallet.env`. Use
a wallet that has nothing but test coins. [One command](AGENT_WALLET.md#connect-it-to-the-agent)
makes such a file with a new wallet.

If the client gives up before a call is paid, the next call of this tool uses the payment.

The model behind the client decides which tools it calls. The limits of the wallet are what
keeps it from spending more, so choose them with care.

## Sell it from your server

This server sells the same tool over HTTP. It needs one more package:

```sh
npm install express
```

Save this as `shop.mjs`, and write your own address into `ADDRESS` and the one that receives the money into `payTo`:

```js
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createPaymentWrapper, x402ResourceServer } from '@x402/mcp';
import express from 'express';
import { ExactZenonServerScheme, paymentIdOf } from 'zenon-x402-poc/exact/server';
import { createZenonFacilitator } from 'zenon-x402-poc/facilitator';
import { PaidReplies, acceptOldPrices, acceptUsedPayments } from 'zenon-x402-poc/paid-replies';
import { z } from 'zod';

const ADDRESS = 'https://shop.example/mcp';

const payments = new x402ResourceServer(acceptUsedPayments(createZenonFacilitator()))
  .register('zenon:testnet', new ExactZenonServerScheme());
await payments.initialize();
const accepts = await payments.buildPaymentRequirements({
  scheme: 'exact', network: 'zenon:testnet', payTo: 'z1...', maxTimeoutSeconds: 60,
  price: { amount: '100000', asset: 'zts1znnxxxxxxxxxxxxx9z4ulx' },
});
// A payment is good for this tool of this server only.
const paid = createPaymentWrapper(payments, { accepts, resource: { url: `${ADDRESS}/report` } });
// The same payment gets the same reply, in case the first one gets lost, also after a new price.
const replies = new PaidReplies('.runtime/replies.sqlite');
acceptOldPrices(payments, replies);

function createServer() {
  const server = new McpServer({ name: 'reports', version: '1.0.0' });
  server.tool('report', 'Writes a report. Costs 0.001 ZNN.', { about: z.string() }, paid(async ({ about }, { meta }) => {
    const { status, body } = await replies.serve(paymentIdOf(meta['x402/payment']), () => ({ body: `All about ${about}` }), about);
    return { content: [{ type: 'text', text: body.toString() }], isError: status !== 200 };
  }));
  return server;
}

const app = express();
// Every request stands alone, so this program can stop and start again at any time.
app.post('/mcp', express.json(), async (request, response) => {
  const server = createServer(), transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  response.once('close', () => server.close());
  await server.connect(transport);
  await transport.handleRequest(request, response, request.body);
});
app.all('/mcp', (request, response) => response.sendStatus(405));
// Express also calls this if another program has the port.
app.listen(3000, '127.0.0.1', error => {
  if (error) throw error;
  console.log('Selling');
});
```

```sh
node --env-file=network.env shop.mjs
```

It needs a proxy with HTTPS in front of it, because a payment contains a secret.
[The page about servers](SHOP_ON_A_SERVER.md) shows how to run it with one. To try it on your own computer, give the port 3000 to a
[practice network](PRACTICE_NETWORK.md#with-your-own-programs), which adds HTTPS, and write `https://127.0.0.1:8443/mcp` into `ADDRESS`.
Agents then buy at your address:

```sh
node --env-file=network.env agent.mjs https://shop.example/mcp
```

- **Mistakes.** This looks at your tool as an agent does, without coins, and says what would keep one from paying. Behind the name of the tool
  are arguments that it takes:

  ```sh
  node node_modules/zenon-x402-poc/examples/check-shop.mjs https://shop.example/mcp report about=Zenon
  ```

- **The address.** A payment names it, together with the tool. If all servers used `mcp://tool/report`, a dishonest one could
  pass on your offer and collect your report with the payment of its own visitor. The agent and the proxy
  above refuse such an offer.
- **Lost connections.** If an agent loses the reply and calls the tool again with the same arguments, it gets it
  without another payment. The wallet waits up to 90 seconds before it does that.
- **Time.** A call takes as long as its payment, ten seconds or more. Some clients give up after a minute. The proxy
  in front of your server should wait [longer than that](OFFICIAL_X402_SERVER.md#behind-a-proxy).

## Many calls for one payment

A payment for each call makes an agent wait ten seconds every time. With [credits](CREDITS.md), one payment buys many
calls. Only the first one waits, and the others take as long as the tool. This server sells 100 calls at once. It needs
`express` and one more package:

```sh
npm install express @x402/express@2.35.0
```

Save this as `credit-shop.mjs`, and write your own address into `SHOP` and the one that receives the money into `payTo`:

```js
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { decodePaymentSignatureHeader } from '@x402/core/http';
import { x402ResourceServer } from '@x402/core/server';
import { paymentMiddleware } from '@x402/express';
import express from 'express';
import { X402Credits } from 'zenon-x402-poc/credits';
import { ExactZenonServerScheme } from 'zenon-x402-poc/exact/server';
import { createZenonFacilitator } from 'zenon-x402-poc/facilitator';
import { acceptOldPrices, acceptUsedPayments } from 'zenon-x402-poc/paid-replies';
import { z } from 'zod';

const SHOP = 'https://shop.example', CALLS = 100;
const PRICE = { amount: '100000', asset: 'zts1znnxxxxxxxxxxxxx9z4ulx' };

// The same payment always opens the same credit, so it may come again, also after a new price.
const payments = new x402ResourceServer(acceptUsedPayments(createZenonFacilitator()))
  .register('zenon:testnet', new ExactZenonServerScheme());
const credits = new X402Credits('.runtime/credits.sqlite');
acceptOldPrices(payments, credits);
// After a new price, a payment of before still buys what it was for.
credits.sell({ ...PRICE, requests: CALLS });

/** `isPaid` is true only for the one call that a credit has paid for. */
function createServer(isPaid) {
  const server = new McpServer({ name: 'reports', version: '1.0.0' });
  const show = (text, isError = false) => ({ content: [{ type: 'text', text }], isError });
  server.tool('report', `Writes a report. ${CALLS} calls cost 0.001 ZNN.`, { about: z.string() }, async ({ about }) => (
    isPaid ? show(`All about ${about}`) : show(`This tool needs a credit from ${SHOP}/credits`, true)
  ));
  return server;
}

/** The reply of the MCP server to one message. */
async function answer({ headers, body }, isPaid) {
  const server = createServer(isPaid);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  const message = new Request(`${SHOP}/mcp`, { method: 'POST', headers });
  const reply = await transport.handleRequest(message, { parsedBody: JSON.parse(body) });
  const text = await reply.text();
  await server.close();
  return { status: reply.status, type: reply.headers.get('Content-Type') ?? 'text/plain', body: text };
}

const app = express();
// Only a proxy on this computer or in its own network may say for which address a buyer has asked.
app.set('trust proxy', ['loopback', 'uniquelocal']);
app.post('/credits', (request, response, next) => (X402Credits.isKey(request.query.key) ? next() : response.sendStatus(400)));
app.use(paymentMiddleware({
  'POST /credits': {
    accepts: {
      scheme: 'exact', network: 'zenon:testnet', payTo: 'z1...', maxTimeoutSeconds: 60, price: PRICE,
    },
  },
}, payments));
app.post('/credits', (request, response) => {
  const { payload, accepted } = decodePaymentSignatureHeader(request.get('PAYMENT-SIGNATURE'));
  response.json(credits.open({ transaction: payload.transaction.hash, key: request.query.key, requests: credits.soldFor(accepted) ?? CALLS }));
});
app.post('/mcp', express.text({ type: 'application/json' }), async (request, response) => {
  const { body } = request, authorization = request.get('Authorization');
  const isPaidCall = authorization !== undefined && JSON.parse(body).method === 'tools/call';
  const { status, type, body: reply } = isPaidCall
    ? await credits.serve({ authorization, method: 'POST', url: `${SHOP}/mcp`, body }, () => answer(request, true))
    : await answer(request, false);
  response.status(status).type(type).send(reply);
});
app.all('/mcp', (request, response) => response.sendStatus(405));
// Express also calls this if another program has the port.
app.listen(3000, '127.0.0.1', error => {
  if (error) throw error;
  console.log('Selling');
});
```

```sh
node --env-file=network.env credit-shop.mjs
```

Everybody can list the tools, and only a call needs a credit. This program lets any MCP client buy there. It pays for the
credits within the limits of its wallet. Save it as `credit-proxy.mjs`:

```js
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { createZenonCreditFetch } from 'zenon-x402-poc/credit-fetch';
import { explainFailure } from 'zenon-x402-poc/fetch';

// The standard output belongs to the protocol.
console.log = console.error;
// The client chooses where this program starts. The wallet, its limits and the credit always stay in this folder.
process.chdir(import.meta.dirname);

const [shop] = process.argv.slice(2);
const fetchWithCredit = createZenonCreditFetch({
  credits: `${shop}/credits`, file: 'credit.json',
  limits: { zts1znnxxxxxxxxxxxxx9z4ulx: { payment: '100000', day: '1000000' } },
});
const isCall = ({ body } = {}) => typeof body === 'string' && JSON.parse(body).method === 'tools/call';
const seller = new Client({ name: 'credit-proxy', version: '1.0.0' });
await seller.connect(new StreamableHTTPClientTransport(new URL(`${shop}/mcp`), {
  fetch: (url, init) => (isCall(init) ? fetchWithCredit : fetch)(url, init),
}));

const proxy = new Server({ name: 'credit-proxy', version: '1.0.0' }, { capabilities: { tools: {} } });
proxy.setRequestHandler(ListToolsRequestSchema, () => seller.listTools());
proxy.setRequestHandler(CallToolRequestSchema, ({ params }, { signal }) => (
  seller.callTool(params, undefined, { timeout: 120_000, signal }).catch(error => {
    // The client shows only this message to its model.
    throw new Error(explainFailure(error) ?? error.message, { cause: error });
  })
));
process.stdin.once('end', () => seller.close());
await proxy.connect(new StdioServerTransport());
```

Your client gets this command, for example in Claude Code:

```sh
claude mcp add --scope user reports "--" node --env-file="$PWD/network.env" --env-file="$PWD/wallet.env" "$PWD/credit-proxy.mjs" https://shop.example
```

An agent of your own needs only the part with `StreamableHTTPClientTransport`.

- **Lost connections.** Each call has an id and counts once. If its reply gets lost, the same call is sent again and gets the
  same reply.
- **The credit.** `credit.json` has its private key. Whoever has it can use the calls that are left, but not the wallet.
  Each session of a client starts its own copy of this program. The copies share the credit, and one of them buys the
  next one for all.
- **Your server.** Keep `.runtime` as [the page about servers](SHOP_ON_A_SERVER.md#what-to-keep) says. Without it, your
  buyers lose the calls that they have paid for.

## Sell the tools of a server that exists already

You have an MCP server and want ZNN for its tools. It can be in any language, and you do not have to change it. This one in Python stands for yours. It needs
`pip install mcp`:

```python
from mcp.server import MCPServer

server = MCPServer('reports')


@server.tool()
def report(about: str) -> str:
    """Writes a report."""
    return f'All about {about}'


server.run(transport='streamable-http', port=8000)
```

The next program stands in front of it: it shows the tools that have a price, takes the payment for a call, and then asks your server. It also sells [many calls for one payment](#many-calls-for-one-payment). It needs two more packages:

```sh
npm install express @x402/express@2.35.0
```

Save this as `tool-shop.mjs`. Write your own address into `SHOP`, the one that receives the money into `PAY_TO`, and your tools with their prices into `PRICES`:

```js
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js';
import { decodePaymentSignatureHeader } from '@x402/core/http';
import { paymentMiddleware } from '@x402/express';
import { createPaymentWrapper, x402ResourceServer } from '@x402/mcp';
import express from 'express';
import { X402Credits } from 'zenon-x402-poc/credits';
import { ExactZenonServerScheme, paymentIdOf } from 'zenon-x402-poc/exact/server';
import { createZenonFacilitator } from 'zenon-x402-poc/facilitator';
import { PaidReplies, acceptOldPrices, acceptUsedPayments, forgetOldReplies } from 'zenon-x402-poc/paid-replies';

const SHOP = 'https://shop.example', ADDRESS = `${SHOP}/mcp`, PAY_TO = 'z1...';
// The price of each tool, in atomic units: 100000 is 0.001 ZNN. A tool for 0 is free, and nobody sees a tool that is not here.
const PRICES = { report: 100_000 };
// What one payment for many calls of the cheapest tool costs. One that is ten times as expensive uses ten of these calls.
const CREDIT = { calls: 100, amount: 5_000_000 };
const cheapest = Math.min(...Object.values(PRICES).filter(Boolean)), callsFor = name => Math.ceil((PRICES[name] ?? 0) / cheapest);
if (Object.keys(PRICES).some(name => callsFor(name) > CREDIT.calls)) throw new Error('One of the tools costs more than a whole credit');

// The address of your server, or the command that starts it.
const [command, ...args] = process.argv.slice(2);
const isFarAway = /^https?:/.test(command), WAIT = { timeout: 120_000 };
async function open() {
  const client = new Client({ name: 'tool-shop', version: '1.0.0' });
  await client.connect(isFarAway ? new StreamableHTTPClientTransport(new URL(command)) : new StdioClientTransport({ command, args }));
  return client;
}
let connection = open();
// This program also starts before your server, for example after a new start of the computer.
connection.catch(error => { console.error('Your server is away, so nobody can pay yet:', error); });
/** The connection to your server. If that has ended or started again meanwhile, this opens another one. */
async function connect() {
  const known = connection, client = await known.catch(() => null);
  try {
    await client.ping(WAIT);
    return client;
  } catch (error) {
    // It is there and busy.
    if (error.code === ErrorCode.RequestTimeout) throw error;
    if (connection === known) {
      connection = open();
      client?.close();
    }
    return connection;
  }
}
const call = async (name, input) => (await connect()).callTool({ name, arguments: input }, undefined, WAIT), AWAY = 'The server of this tool is away. Nothing was paid';

const payments = new x402ResourceServer(acceptUsedPayments(createZenonFacilitator()))
  .register('zenon:testnet', new ExactZenonServerScheme());
await payments.initialize();
// The same payment gets the same reply, in case the first one gets lost, also after a new price.
const replies = new PaidReplies('.runtime/replies.sqlite'), credits = new X402Credits('.runtime/credits.sqlite');
acceptOldPrices(payments, replies);
forgetOldReplies(30 * 24, { replies, credits });
const priceOf = amount => ({
  scheme: 'exact', network: 'zenon:testnet', payTo: PAY_TO, maxTimeoutSeconds: 60,
  price: { amount: String(amount), asset: 'zts1znnxxxxxxxxxxxxx9z4ulx' },
});
// After a new price, a payment of before still buys what it was for.
credits.sell({ ...priceOf(CREDIT.amount).price, requests: CREDIT.calls });

const tools = new Map();
for (const [name, amount] of Object.entries(PRICES)) {
  if (amount === 0) {
    tools.set(name, input => call(name, input));
    continue;
  }
  const accepts = await payments.buildPaymentRequirements(priceOf(amount));
  // A payment is good for this tool of this server only.
  const paid = createPaymentWrapper(payments, { accepts, resource: { url: `${ADDRESS}/${name}` } });
  tools.set(name, paid(async (input, { meta }) => {
    const { status, body } = await replies.serve(paymentIdOf(meta['x402/payment']), async () => {
      const result = await call(name, input);
      // The shop does not keep the reply of a tool that has failed, so the same payment is good for another try.
      return { status: result.isError ? 500 : 200, body: JSON.stringify(result) };
    }, JSON.stringify(input));
    return [200, 500].includes(status) ? JSON.parse(body) : { content: [{ type: 'text', text: body.toString() }], isError: true };
  }));
}

/** `isPaid` is true only for the one call that a credit has paid for. */
function createServer(isPaid) {
  const server = new Server({ name: 'tool-shop', version: '1.0.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async ({ params }) => {
    const { tools: all, ...page } = await (await connect()).listTools(params);
    // A client compares each reply with the schema of the output. An offer never fits, so it would refuse to pay.
    const priced = all.filter(({ name }) => PRICES[name] > 0).map(({ outputSchema, ...tool }) => ({
      ...tool, description: `${tool.description ?? ''} Costs ${PRICES[tool.name] / 1e8} ZNN.`.trim(),
    }));
    return { ...page, tools: [...priced, ...all.filter(({ name }) => PRICES[name] === 0)] };
  });
  server.setRequestHandler(CallToolRequestSchema, async ({ params: { name, arguments: input = {} } }, extra) => {
    if (!tools.has(name)) throw new McpError(ErrorCode.InvalidParams, `There is no tool ${name}`);
    // Nobody pays while your server is away.
    await connect().catch(error => {
      console.error(error);
      throw new Error(AWAY);
    });
    return isPaid ? call(name, input) : tools.get(name)(input, extra);
  });
  return server;
}

/** The reply to one message. Every message stands alone, so this program can stop and start again at any time. */
async function answer({ headers, body }, isPaid) {
  const server = createServer(isPaid), transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  const reply = await transport.handleRequest(new Request(ADDRESS, { method: 'POST', headers }), { parsedBody: JSON.parse(body) });
  const text = await reply.text();
  await server.close();
  return { status: reply.status, type: reply.headers.get('Content-Type') ?? 'text/plain', body: text };
}

const app = express();
// Only a proxy on this computer or in its own network may say for which address a buyer has asked.
app.set('trust proxy', ['loopback', 'uniquelocal']);
app.post('/credits', (request, response, next) => (X402Credits.isKey(request.query.key) ? next() : response.sendStatus(400)));
app.use(paymentMiddleware({ 'POST /credits': { accepts: priceOf(CREDIT.amount), description: `${CREDIT.calls} calls` } }, payments));
app.post('/credits', (request, response) => {
  const { payload: { transaction }, accepted } = decodePaymentSignatureHeader(request.get('PAYMENT-SIGNATURE')), requests = credits.soldFor(accepted) ?? CREDIT.calls;
  response.json(credits.open({ transaction: transaction.hash, payer: transaction.address, key: request.query.key, requests }));
});
app.post('/mcp', express.text({ type: 'application/json' }), async (request, response) => {
  const { body } = request, authorization = request.get('Authorization'), { method, params, id } = JSON.parse(body);
  // A free tool costs nothing of a credit.
  const cost = method === 'tools/call' ? callsFor(params?.name) : 0;
  const isCreditCall = authorization?.startsWith('Credits ') && cost > 0;
  // While your server is away, no call does.
  if (isCreditCall && !await connect().then(() => true, () => false)) return response.json({ jsonrpc: '2.0', id, error: { code: ErrorCode.InternalError, message: AWAY } });
  const { status, type, body: reply } = isCreditCall
    ? await credits.serve({ authorization, method: 'POST', url: ADDRESS, body, cost }, () => answer(request, true))
    : await answer(request, false);
  return response.status(status).type(type).send(reply);
});
app.all('/mcp', (request, response) => response.sendStatus(405));
// Express also calls this if another program has the port.
app.listen(3000, '127.0.0.1', error => {
  if (error) throw error;
  console.log('Selling');
});
```

Behind it stands the address of your server, or the command that starts it:

```sh
node --env-file=network.env tool-shop.mjs http://127.0.0.1:8000/mcp
```

```sh
node --env-file=network.env tool-shop.mjs python3 server.py
```

It needs HTTPS in front of it, like [the shop above](#sell-it-from-your-server). Agents that pay for each call buy there with [`agent.mjs`](#buy-it-as-an-agent) or
[`paying-proxy.mjs`](#let-any-mcp-client-pay) and `https://shop.example/mcp`. With [`credit-proxy.mjs`](#many-calls-for-one-payment) and `https://shop.example`, one payment buys 100 calls, and only the first
one waits for the network. The limit for one payment in that program has to allow this price: `payment: '5000000', day: '10000000'`.

On 31 December 2026, it sold the tools of five servers on a synthetic network, without a change of any of them: two with the official Python package, in the versions 2.4 and 1.30, one with `fastmcp` 4.2, one
in Python that it started by its command, and `@modelcontextprotocol/server-everything`, which somebody else has written. With a credit, a call after the first one took 0.02 seconds.

- **Your server** must not be open to the internet, or people ask it without paying. It never sees a payment, because that contains a secret.
- **Only tools.** Resources, prompts, reports about the progress and questions back to the agent do not go through.
- **What a credit is good for.** A call of the cheapest tool uses one call of a credit, and a tool with ten times its price uses ten. That also goes for one that answers with an error, but not for a free
  tool, and not while your server is away.
- **Your server is away.** Then nobody can pay. This program asks it before each call, and connects again after a new start. It does not matter which of them starts first. If your server ends during a call, the agent has paid and gets the error. Its next call uses the same payment.

## What the test shows

The [test](../test/official-packages.test.mjs) runs the seven programs in JavaScript as they stand, on a
synthetic node. An ordinary MCP client buys through the proxy, and a call above the limit of
the day is refused. It uses the versions 2.35.0 and 2.23.0 of the official packages. A real
payment is not part of it. [Another page](X402_SUPPORT.md) lists the payments on the public testnet.
