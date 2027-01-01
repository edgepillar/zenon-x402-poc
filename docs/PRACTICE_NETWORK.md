# Try a shop without coins

A practice network is a Zenon network that exists only on your computer. Its wallet has 1000 ZNN from the start, and
a payment takes one or two seconds. You need no faucet and no connection, and nothing of it reaches another network.
It also runs in [your own tests](#in-your-own-tests).

To see a whole purchase first, in one command and one terminal, use [the one on the first page](../README.md#see-it-in-one-minute).

## Buy something

Start the network in your project. The first line installs this package, if you do not have it yet:

```sh
npm install --allow-git=root github:edgepillar/zenon-x402-poc
node node_modules/zenon-x402-poc/examples/practice-network.mjs practice
```

It makes the folder `practice`. Everything that starts in this folder uses the practice network. This starts a shop
in a second terminal:

```sh
cd practice
node ../node_modules/zenon-x402-poc/examples/official-server.mjs
```

And this buys from it in a third one. The number is the most that it may pay, in atomic units:

```sh
cd practice
node ../node_modules/zenon-x402-poc/examples/official-client.mjs https://127.0.0.1:8402/paid 100000
```

The first terminal then shows the payment.

## With your own programs

Your [shop](OFFICIAL_X402_SERVER.md) and your [buyer](OFFICIAL_X402_CLIENT.md) need no change. Start them in the
folder `practice` too. A payment needs an address with `https://`, here as well. If your shop listens without it, as
[behind a proxy](OFFICIAL_X402_SERVER.md#behind-a-proxy), give its port to the network:

```sh
node node_modules/zenon-x402-poc/examples/practice-network.mjs practice 3000
```

```sh
cd practice
node --env-file=.env ../shop.mjs
```

```sh
cd practice
node --env-file=.env ../buyer.mjs
```

The shop at the port 3000 then has the address `https://127.0.0.1:8443`. `PRACTICE_HTTPS_PORT` changes that port.

- **Settings.** The file `.env` in the folder has them. `ZENON_MNEMONIC` has the words of the wallet with the coins, and
  `ZENON_PAY_TO` is an address for your shop.
- **Certificate.** `tls-cert.pem` in the folder is good only for this computer, and `tls-key.pem` is its key. `NODE_EXTRA_CA_CERTS` in `.env` names it, and a
  program that opens a wallet of this package trusts it then. Node.js itself does not read this setting from a file. So a program without such a wallet needs it from your terminal
  before it starts, for example with `NODE_EXTRA_CA_CERTS=tls-cert.pem node my-test.mjs`.
- **Files.** Programs keep their payments and limits in `.runtime` below the folder in which they start. So your
  practice does not count for the limits of your real wallet, and it is not in the list of what you have sold.
- **Later.** The network stays in the folder, with all payments. The same command goes on with it. Remove the folder
  to begin anew.
- **Coins.** [`examples/wallet.mjs`](PUBLIC_TESTNET_PAYMENT.md#your-test-wallet) works here as well. It shows the wallet,
  and with `ZENON_ACCOUNT_INDEX=1` it receives what the shop has earned.
- **Agents.** These pages have the lines for [an AI agent with a wallet](AGENT_WALLET.md#try-it-without-coins), for
  [paid tools](PAID_MCP_TOOLS.md#sell-a-tool) and for [agents that pay agents](PAID_AGENTS.md#try-it-without-coins).
- **Other languages.** [Python](PYTHON_X402_SERVER.md#try-it-without-coins) and [Go](GO_X402_SERVER.md#try-it-without-coins)
  have theirs too. In short, start the [facilitator](OFFICIAL_X402_SERVER.md#the-facilitator) or the
  [paying proxy](OFFICIAL_X402_CLIENT.md#from-other-languages) in the folder. Shops and buyers in other languages then
  use the practice network through them.
- **Port.** The network listens on 127.0.0.1 and the port 8406. `PRACTICE_NETWORK_PORT` changes it for a new folder.

## In your own tests

`startPracticeNetwork` runs the same network inside of a test. This one buys the report of the
[Express shop](OFFICIAL_X402_SERVER.md#in-your-own-server). Save the shop as `shop.mjs`, with `export { app };` as its
last line, and this next to it as `shop.test.mjs`:

```js
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setDefaultCACertificates } from 'node:tls';
import { createZenonFetch } from 'zenon-x402-poc/fetch';
import { startPracticeNetwork } from 'zenon-x402-poc/practice';

test('the shop sells its report', async t => {
  const network = await startPracticeNetwork();
  t.after(() => network.stop());
  Object.assign(process.env, network.settings);
  // The shop and the buyer keep their files below the current folder, and they trust this certificate.
  process.chdir(mkdtempSync(join(tmpdir(), 'shop-')));
  setDefaultCACertificates([network.tls.cert]);

  const { app } = await import('./shop.mjs');
  const server = createServer(network.tls, app).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');

  const pay = createZenonFetch({ limits: { zts1znnxxxxxxxxxxxxx9z4ulx: { payment: '100000' } } });
  const reply = await pay(`https://127.0.0.1:${server.address().port}/report`);
  assert.equal(reply.status, 200);
  assert.deepEqual(network.payments().map(({ amount }) => amount), ['100000']);
});
```

```sh
node --test shop.test.mjs
```

`network.give(address, amount)` sends coins to another wallet, which then has to receive them.

## What is different on the real network

The node of the practice network checks each payment with the rules of the real one. The tests of this repository
use the same node, and [a program](../scripts/compare-synthetic-node.mjs) compares it with the public testnet. Some
things are easier here:

- A momentum comes every second, and not every ten seconds. `PRACTICE_MOMENTUM_SECONDS=10` in front of the command
  makes the network as slow as the real one. Try your shop with it once, because servers and proxies can give up while
  a buyer waits. In a test, use `startPracticeNetwork({ momentumSeconds: 10 })`.
- The [proof of work](PUBLIC_TESTNET_PAYMENT.md#the-proof-of-work) is 210 times smaller. It takes no time.
- The node always answers, no momentum is full, and nobody resets the network.
- There are only transfers and fused QSR, and no other contract.

So [pay once on the public testnet](PUBLIC_TESTNET_PAYMENT.md) before you open your shop.
