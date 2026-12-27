# Sell and buy MCP tools with ZNN

An MCP server gives tools to AI agents. With the official x402 package for MCP it can ask for
a payment for each call, and an agent can pay in ZNN without a person. This works only on the
testnet. To let an agent buy from websites and APIs, [give it a wallet](AGENT_WALLET.md).

A tool can run on the computer of the agent, as in the first example, or [on your server](#sell-it-from-your-server). Whoever
owns a computer can change what runs on it, so a tool that people should pay for belongs on your server.

The programs below need these packages:

```sh
npm install --allow-git=root @x402/mcp@2.35.0 @x402/core@2.35.0 @modelcontextprotocol/sdk zod@3 github:edgepillar/zenon-x402-poc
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

## Buy it as an agent

Save this as `agent.mjs` next to the other file. It starts the server and calls the tool.

```js
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { x402Client } from '@x402/core/client';
import { x402MCPClient } from '@x402/mcp';
import { ExactZenonScheme } from 'zenon-x402-poc/exact/client';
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
const agent = new x402MCPClient(new Client({ name: 'agent', version: '1.0.0' }), payer, options);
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

- **Several calls at once.** Each call gets its own payment and its own reply. The wallet pays
  for one after the other.
- **Late payments.** If the network needs more time, the reply names `settlement_pending`. Call
  the tool again. The wallet then sends the same payment.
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
const buyer = new x402MCPClient(new Client({ name: 'paying-proxy', version: '1.0.0' }), payer, options);
await buyer.connect(isFarAway ? new StreamableHTTPClientTransport(new URL(command)) : new StdioClientTransport({ command, args }));

const proxy = new Server({ name: 'paying-proxy', version: '1.0.0' }, { capabilities: { tools: {} } });
proxy.setRequestHandler(ListToolsRequestSchema, () => buyer.listTools());
proxy.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
  const { content, isError, paymentResponse } = await buyer.callTool(params.name, params.arguments, { timeout: 120_000, signal });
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
claude mcp add --scope user reports -- node --env-file="$PWD/network.env" --env-file="$PWD/wallet.env" "$PWD/paying-proxy.mjs" node --env-file="$PWD/network.env" "$PWD/tools.mjs"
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
import { ExactZenonServerScheme } from 'zenon-x402-poc/exact/server';
import { createZenonFacilitator } from 'zenon-x402-poc/facilitator';
import { PaidReplies, acceptUsedPayments } from 'zenon-x402-poc/paid-replies';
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
// The same payment gets the same reply, in case the first one gets lost.
const replies = new PaidReplies('.runtime/replies.sqlite');

function createServer() {
  const server = new McpServer({ name: 'reports', version: '1.0.0' });
  server.tool('report', 'Writes a report. Costs 0.001 ZNN.', { about: z.string() }, paid(async ({ about }, { meta }) => {
    const { payload } = meta['x402/payment'];
    const { status, body } = await replies.serve(payload.transaction.hash, () => ({ body: `All about ${about}` }), about);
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
app.listen(3000, '127.0.0.1', () => console.log('Selling'));
```

It needs a proxy with HTTPS in front of it, because a payment contains a secret.
[The page about servers](SHOP_ON_A_SERVER.md) shows how to run it with one, and with a
[practice network](PRACTICE_NETWORK.md#with-your-own-programs) you can try it on your own computer. Agents then buy at
your address:

```sh
node --env-file=network.env agent.mjs https://shop.example/mcp
```

- **The address.** A payment names it, together with the tool. If all servers used `mcp://tool/report`, a dishonest one could
  pass on your offer and collect your report with the payment of its own visitor. The agent and the proxy
  above refuse such an offer.
- **Lost connections.** If an agent loses the reply and calls the tool again with the same arguments, it gets it
  without another payment. The wallet waits up to 90 seconds before it does that.
- **Time.** A call takes as long as its payment, ten seconds or more. Some clients give up after a minute. The proxy
  in front of your server should wait [longer than that](OFFICIAL_X402_SERVER.md#behind-a-proxy).

## What the test shows

The [test](../test/official-packages.test.mjs) runs the four programs as they stand, on a
synthetic node. An ordinary MCP client buys through the proxy, and a call above the limit of
the day is refused. It uses the versions 2.35.0 and 2.23.0 of the official packages. A real
payment is not part of it. [Another page](X402_SUPPORT.md) lists the payments on the public testnet.
