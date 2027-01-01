# Give an AI agent a wallet

With this program, an AI agent such as Claude can buy from any shop that takes ZNN over x402. It
gets two tools: one asks for a web address and pays if the shop wants a payment, the other one
lists what the wallet has bought. You set the limits. This works only on the testnet.

The program needs these packages, in a folder of its own:

```sh
npm install --allow-git=root @modelcontextprotocol/sdk zod@4 github:edgepillar/zenon-x402-poc
```

Save it there as `agent-wallet.mjs`:

```js
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { readPurchases } from 'zenon-x402-poc/purchases';
import { createFetchWithCredits } from 'zenon-x402-poc/credit-fetch';
import { explainFailure, readReceipt } from 'zenon-x402-poc/fetch';
import { z } from 'zod';

// The standard output belongs to the protocol.
console.log = console.error;
// The client chooses where this program starts. The wallet and its limits always stay in this folder.
process.chdir(import.meta.dirname);

// At most 0.001 ZNN for one payment, and 0.01 ZNN in 24 hours.
const limits = { zts1znnxxxxxxxxxxxxx9z4ulx: { payment: '100000', day: '1000000' } };
const fetchWithPayment = createFetchWithCredits({ limits });
const show = text => ({ content: [{ type: 'text', text }] });

const server = new McpServer({ name: 'zenon-wallet', version: '1.0.0' });
server.tool('fetch_and_pay', 'Asks for a web address. If it costs something, this pays up to 0.001 ZNN.', {
  url: z.string().startsWith('https://'),
  method: z.enum(['GET', 'POST']).default('GET'),
  body: z.string().optional(),
}, async ({ url, method, body }, { signal }) => {
  const before = new Set(readPurchases().map(({ transaction }) => transaction));
  // If the agent gives up, its next request to this address uses the payment.
  const reply = await fetchWithPayment(url, { method, body, signal }).catch(error => {
    // The agent sees only this message.
    throw new Error(explainFailure(error) ?? error.message, { cause: error });
  });
  const receipt = readReceipt(reply);
  // A credit for many requests has a payment of its own, at an address with the key of its owner.
  const credit = readPurchases().find(({ transaction, url: paid }) => !before.has(transaction) && new URL(paid).searchParams.has('key'));
  const payment = receipt?.success ? `Paid with the transaction ${receipt.transaction}\n`
    : credit !== undefined ? `Paid for many requests at once with the transaction ${credit.transaction}\n` : '';
  // A long page would fill the memory of the agent.
  return show(`Status ${reply.status}\n${payment}\n${(await reply.text()).slice(0, 50_000)}`);
});
server.tool('list_purchases', 'Lists the last purchases of this wallet, the newest at the end. With isOwed, the seller has the money but did not deliver. Those are always in the list.', {
  last: z.number().int().min(1).max(100).default(20),
}, ({ last }) => {
  // The whole list of a busy wallet would fill the memory of the agent too.
  const all = readPurchases(), shown = all.filter(({ isOwed }, index) => isOwed || index >= all.length - last), { content } = show(JSON.stringify(shown, null, 2));
  return shown.length === all.length ? { content } : { content: [...content, { type: 'text', text: `These are ${shown.length} of ${all.length} purchases` }] };
});
await server.connect(new StdioServerTransport());
```

## Connect it to the agent

1. Write the settings of the public testnet into a file.

   ```sh
   node node_modules/zenon-x402-poc/examples/settings.mjs network.env
   ```

2. Make a wallet for the agent. This writes its words into another file and prints its address.

   ```sh
   node node_modules/zenon-x402-poc/examples/wallet.mjs create wallet.env
   ```

   Ask the [faucet](https://faucet.zenonhub.io/) for free test coins for this address. On Zenon, the
   wallet has to receive them:

   ```sh
   node --env-file=wallet.env node_modules/zenon-x402-poc/examples/wallet.mjs
   ```

3. Add the program to the agent, for example to Claude Code. It then has the wallet in every folder.

   ```sh
   claude mcp add --scope user zenon-wallet "--" node --env-file="$PWD/network.env" --env-file="$PWD/wallet.env" "$PWD/agent-wallet.mjs"
   ```

   Without the quotation marks around `--`, PowerShell keeps it for itself.

   Claude Desktop, Cursor and others have a settings file with `mcpServers`. This prints the lines for it, with the whole paths. Such a
   program starts its tools in a folder of its own, and often does not find Node.js by itself:

   ```sh
   node -p "JSON.stringify({ mcpServers: { 'zenon-wallet': { command: process.execPath, args: [...['network.env', 'wallet.env'].map(file => '--env-file=' + path.resolve(file)), path.resolve('agent-wallet.mjs')] } } }, null, 2)"
   ```

   In Claude Desktop, "Edit Config" under Settings, Developer shows this file. If it has `mcpServers` already, add only the part
   `"zenon-wallet"`. Then quit the program and start it again. After a new version of Node.js, print the lines once more.

Now ask the agent for something that costs money, for example "What does
https://seller.example/report say?" The [page for sellers](OFFICIAL_X402_SERVER.md) shows how to make
such a shop.

## Try it without coins

A [practice network](PRACTICE_NETWORK.md) is a Zenon network on your computer, with a wallet that has coins already. Start it
in the folder of the program:

```sh
node node_modules/zenon-x402-poc/examples/practice-network.mjs practice
```

Start a shop in a second terminal:

```sh
cd practice
node ../node_modules/zenon-x402-poc/examples/official-server.mjs
```

A copy of the program in the folder `practice` keeps its purchases and limits apart from those of your real wallet. Add it to
the agent in a third terminal, again from the folder of the program:

```sh
cp agent-wallet.mjs practice
claude mcp add --scope user practice-wallet "--" node --env-file="$PWD/practice/.env" "$PWD/practice/agent-wallet.mjs"
```

Now ask a new session of the agent "What does https://127.0.0.1:8402/paid say?" The first terminal shows the payment. This
takes the practice wallet away again:

```sh
claude mcp remove --scope user practice-wallet
```

## Lock it into its folder

The wallet uses many packages, and an attacker could get into one of them. Node.js can forbid a program everything that it
does not need. This wallet reads only its own folder, writes only its `.runtime`, and starts no other program:

```sh
mkdir -p .runtime
```

```sh
claude mcp add --scope user zenon-wallet "--" node --permission --allow-fs-read="$PWD" --allow-fs-write="$PWD/.runtime" --env-file="$PWD/network.env" --env-file="$PWD/wallet.env" "$PWD/agent-wallet.mjs"
```

Node.js 26 also needs `--allow-net`, which Node.js 24 does not know. The [proof of
work](PUBLIC_TESTNET_PAYMENT.md#the-proof-of-work) then uses only one processor and takes about ten seconds. With [fused
QSR](PUBLIC_TESTNET_PAYMENT.md#your-test-wallet), the wallet needs none. The words of the wallet are still in the
program, so the limit for an attacker is what the wallet contains.

## What to know

- **The model decides what it buys.** A web page or a message can talk it into a purchase. The
  limits in the program say how much that can cost. Start with small ones.
- **You decide who gets money.** If the agent needs only some shops, name them in `network.env`, for example with the line
  `ZENON_SELLERS=https://shop.example https://other.example`. The wallet then pays nobody else, whatever the agent has read. The agent gets the
  reason, and can still look at every address.
- **The wallet stays yours.** The model sees the replies of the shops and the list of purchases. It
  never sees the words of the wallet.
- **Your own network.** The tool reaches every https address that this computer reaches, also in
  your own network. Do not run it where that matters.
- **Prices above the limit.** The agent gets the reason, for example that one payment may cost at
  most 0.001 ZNN, and nothing is paid.
- **Many requests.** Some shops sell [credits](CREDITS.md): one payment for many requests. If the limit for one payment allows it, the wallet buys such a credit, and the
  requests after that take no time. The agent hears of this payment, as of any other.
- **Time.** A payment takes ten seconds or more. If the agent gives up earlier, its next request to
  the same address uses the same payment.
- **A closed network.** An agent often runs where only a proxy leads to the internet. Add `NODE_USE_ENV_PROXY=1` and
  `HTTPS_PROXY` to the environment of the program, for example with `--env` of `claude mcp add`.
- **Several sessions.** Each session of an agent starts its own copy of the program. The copies take
  turns with the wallet and share its limits, wherever the agents work.
- **Without Node.js.** [Bun](X402_SUPPORT.md#in-one-file) turns the program into one file that runs on its own.
- **A new version.** `npm update --allow-git=root zenon-x402-poc` in the folder of the program brings it. The purchases and the
  limits [stay](SHOP_ON_A_SERVER.md#a-new-version-of-this-package). Start the agent again.
- **What it bought.** Ask the agent. It sees the last 20 purchases, or up to 100 if it asks for more, and everything that a seller still owes.
  `node node_modules/zenon-x402-poc/examples/wallet.mjs purchases` in the folder of the program shows all of them.

Tools that cost money themselves are another matter. [This page](PAID_MCP_TOOLS.md) shows how to
sell and buy them.

The [test](../test/official-packages.test.mjs) runs the program as it stands, with the official MCP
client and an Express shop on a synthetic node.
