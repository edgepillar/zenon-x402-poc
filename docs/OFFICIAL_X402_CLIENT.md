# Pay with ZNN from your own program

A program can pay sellers in ZNN on its own, within limits that you set. This works only on
the testnet.

## In your own program

```sh
npm install --allow-git=root github:edgepillar/zenon-x402-poc
```

```js
import { createZenonFetch } from 'zenon-x402-poc/fetch';

const ZNN = 'zts1znnxxxxxxxxxxxxx9z4ulx';
const fetchWithPayment = createZenonFetch({ limits: { [ZNN]: { payment: '100000', day: '1000000' } } });

const reply = await fetchWithPayment('https://seller.example/report');
```

It works like `fetch`. If the seller asks for a payment, it pays and returns the reply to the
paid request. After a lost connection, and while the network needs more time, it sends the same
payment again, for up to ten minutes. All modules on these pages have types for TypeScript.

The program needs the settings of the public testnet, and the words of a test wallet in
`ZENON_MNEMONIC`. [One command](PUBLIC_TESTNET_PAYMENT.md) makes such a wallet and shows how to
get free test coins. This one writes the settings into a file for `node --env-file=.env`:

```sh
node node_modules/zenon-x402-poc/examples/settings.mjs .env
```

You can also practice without coins first. Start [the network and its shop](PRACTICE_NETWORK.md#buy-something), and save the program as
`buyer.mjs`, with `https://127.0.0.1:8402/paid` as the address and `console.log(reply.status, await reply.text());` as its last
line. This starts it with the settings and the wallet of this network:

```sh
cd practice
NODE_EXTRA_CA_CERTS=tls-cert.pem node --env-file=.env ../buyer.mjs
```

- **Limits.** The wallet never spends more than `limits` allows, in atomic units: here
  0.001 ZNN for one payment and 0.01 ZNN in 24 hours. It refuses every token without an
  entry. A payment that the seller refused counts too, because the seller could still send
  it to the network. Programs that start in the same folder share the limits, and what one without a
  limit for 24 hours spends counts for the others. The wallet remembers what it has spent in
  `.runtime/payments` below this folder. Without these files, for example in a new container without a
  volume, the limits start again. The 24 hours are those of the clock of your computer. If somebody corrects a slow clock, what was
  paid before that can count for less than a day.
- **Only some sellers.** `sellers: ['https://shop.example']` next to `limits` lets the wallet pay only this shop. So does the setting
  `ZENON_SELLERS`, with spaces between several of them. A Zenon address such as `z1...` works too, and is the only way for a tool of an MCP server. For
  everybody else, the call fails with the code `seller_not_allowed`, and nothing is signed. With an official client, use
  [`onlyOwnOffers`](#with-the-official-x402-client) too, because a seller writes the address into the offer.
- **Too few coins.** The call then fails with the code `insufficient_payer_balance`, before the
  wallet signs anything.
- **Several offers.** If a shop also takes other coins, such as USDC, the wallet chooses the
  offer in a token that you allowed.
- **Another address.** If the offer is for another address than the one you asked for, the call
  fails with the code `offer_for_other_address`. Only the query may be missing. The shop may be [behind a
  proxy](OFFICIAL_X402_SERVER.md#behind-a-proxy) and not know its own address.
- **Only a look.** A `HEAD` gets no content, so nobody pays for it. `createZenonFetch` returns the 402, with the offer in its headers, and
  [`onlyOwnOffers`](#with-the-official-x402-client) fails with the code `no_content`.
- **Redirects.** If another site sends your request on to a shop, only the shop gets the payment.
  The first site could use it there itself. A request with a content, such as a `POST`, then fails and
  names the address to ask for.
- **Waiting.** A payment takes about ten seconds, until the next momentum. A wallet without
  fused Plasma first computes a [proof of work](PUBLIC_TESTNET_PAYMENT.md#the-proof-of-work).
  That takes a few seconds on a laptop, and your program goes on meanwhile. After each payment,
  the wallet prepares the work for the next one.
  [Fused QSR](PUBLIC_TESTNET_PAYMENT.md#your-test-wallet) makes this work unnecessary.
- **A bad line.** If the node does not answer, the wallet asks again on a new connection, for up to
  20 seconds. If the node or the facilitator of the shop does not answer, the shop says so, and your
  program sends the same payment again for up to a minute. It does the same while the shop starts again and
  a proxy in front of it answers with 502, 503 or 504, and with 429 if you ask too often. After that you get this reply or the 402, and the next
  request goes on with the same payment.
- **What went wrong.** The error of a broken connection only says "fetch failed". `explainFailure(error)`, from the same
  package as `createZenonFetch`, says in one sentence what it was and what helps, or gives `null`.
- **A proxy for the internet.** Some networks let programs out only through a proxy, whose address is in `HTTPS_PROXY`.
  Start your program with `NODE_USE_ENV_PROXY=1` there. Node.js then uses it for the shop and for the Zenon node.
- **Lost replies.** If the reply breaks off, or no reply comes, the next request to this address
  sends the same payment again. A shop that keeps its replies then repeats the lost one. Another
  shop answers 402 with the reason `duplicate_settlement`: it has your money, and it gives nothing
  more for it. The request after that pays anew. It is the same if a shop has lost its files and does not know the payment any more. If a shop uses the extension `payment-identifier`
  of x402, each payment gets an identifier for this. If your next request asks for something else at this address and the shop answers 409,
  because the payment belongs to the first one, `createZenonFetch` pays for the new request at once.
- **Status 500 after a payment.** The seller has the money, but its work failed. The next request to this address uses the same
  payment. A seller who [keeps the replies](OFFICIAL_X402_SERVER.md#settings) then tries the work again for nothing. Another one
  answers 402 with `duplicate_settlement`, and the request after that pays anew.
- **A new price before the reply.** You have paid and got no reply, and meanwhile the seller has changed the offer. The next request first sends
  your payment, because the seller [can still take it](OFFICIAL_X402_SERVER.md#changing-prices). If the seller refuses it and has never confirmed
  it, you get an error with the name of its file. Ask the seller then. If the money comes back, and
  [your wallet has received it](PUBLIC_TESTNET_PAYMENT.md#your-test-wallet), the next request pays anew.
- **Status 402 after a payment.** The seller refused the payment. `readReceipt(reply)`, from the same
  module as `createZenonFetch`, reads the `PAYMENT-RESPONSE` header. The reason is its `errorReason`. If
  there is no receipt, the new offer in `PAYMENT-REQUIRED` can have an `error`.
- **A strange receipt.** A shop can deliver and send a receipt that nobody can read, or none.
  `readReceipt` then returns `null`, and the wallet asks the network whether the payment is there.
- **Time.** Give a request a `signal`, for example `AbortSignal.timeout(60_000)`, if your program cannot
  wait. It ends the payment, the request and a reply that does not go on. The payment then waits for the
  next request to the same address.
- **Stops.** The wallet keeps each payment in `.runtime/payments` until it has an outcome.
  If your program stops before that, call the same address again after the restart. Nothing
  is paid twice.
- **Several requests at once.** Each gets its own payment, also if two have the same address
  and different contents. Each block of a Zenon account builds on the one before it, so the
  wallet pays for one after the other, unless it has [several accounts](#pay-at-the-same-time). A seller who works for a long time
  after the payment holds up only the next purchase at the same address.
- **Several programs.** They can use the same wallet. If they start in the same folder, they take
  turns and share the limits. In different folders, two of them can sign at the same moment. The
  network then takes only one of the payments, and the other program pays anew. To pay at the same
  time, give each program an account of its own with `accountIndex`, or let them share [several
  accounts](#pay-at-the-same-time) in the same folder.
- **Many requests.** Paying for every single request is slow. If the seller offers
  [credits](CREDITS.md), one payment buys many requests. [`createFetchWithCredits`](CREDITS.md#for-any-shop) takes the place of `createZenonFetch` and buys them where
  a shop asks for one.
- **Next.js.** The build of Next.js has to [leave this repository
  out](OFFICIAL_X402_SERVER.md#with-nextjs). It has no wallet, so call `createZenonFetch` only
  inside of a route. Keep what it returns for the next request: `pay ??= createZenonFetch({ limits })`.
- **AI agents.** They can buy with [a wallet of their own](AGENT_WALLET.md), and pay for [the tools
  of an MCP server](PAID_MCP_TOOLS.md) in the same way.

## Pay at the same time

An account makes one payment in each momentum, so ten purchases take almost two minutes. The words of your wallet lead to
more than one account, and all of them can pay at the same time. First give the others some coins. This sends 0.05 ZNN to each of the
next three, and they receive it:

```sh
node --env-file=.env --env-file=wallet.env node_modules/zenon-x402-poc/examples/wallet.mjs share 4 0.05
```

Then put `ZENON_ACCOUNTS=4` into the settings of your program, or `accounts: 4` next to the `limits` of `createZenonFetch`.
The [proxy](#from-other-languages) and the [wallet of an agent](AGENT_WALLET.md) understand the setting too.

- **Limits.** They hold for all accounts together.
- **Coins.** An account without enough coins is left out. `share` fills up whoever has less than you say, so use it again
  from time to time. With `ZENON_ACCOUNTS` in its settings, the command without `share` shows what each account has.
- **Refunds.** They go to the account that has paid. Both commands receive them there, and
  [the list](#what-your-program-has-bought) shows them.
- **Lost replies.** The account that has paid for an address also answers for it. The other accounts have folders in
  `.runtime/payments`, so do not lower the number while a payment is open.
- **Plasma.** Fused QSR belongs to one account. The others need a proof of work for each payment.
- **Privacy.** Everybody can see on the network that these accounts got their coins from the first one.

## What your program has bought

The wallet keeps a line for each payment. This lists them, in the folder in which your program
starts:

```sh
node node_modules/zenon-x402-poc/examples/wallet.mjs purchases
```

```text
2026-12-23 15:25:00  paid 0.001 ZNN for https://seller.example/report
  One JSON document
  https://explorer.testnet.zenon.info/transaction/0283ee71...
Paid: 0.001 ZNN
```

It also shows the payments that a seller refused, with the reason, and those without an outcome.
If a seller has the money and your program got no complete reply, the list says so, and its last lines have the sum. Such a payment
is a reason to write to the seller. With `duplicate_settlement`, another try does not help any more. With `network_changed`, the
[testnet was reset](PUBLIC_TESTNET_PAYMENT.md#when-the-network-was-reset) before the wallet knew the outcome.
A program gets the same list from `readPurchases()` of `zenon-x402-poc/purchases`.

If a shop [gives money back](OFFICIAL_X402_SERVER.md#give-money-back), `examples/wallet.mjs` receives it like other coins. Started in the
folder of your program, it also says for which purchase, and the list has a line `Came back`. It believes that only if the money comes from
the seller and is the whole price.

A shop closes such a payment before the money leaves. If your program asks for the thing again after that, it gets 402 with
`the payment went back to its buyer` once, and no new payment leaves. The request after that pays anew, also if the money has not arrived yet.

The lines are in `.runtime/payments/purchases.jsonl`. Each has the complete payment, including its
[secret salt](SCHEME_EXACT_ZENON.md#intent-digest-and-salt). The network shows only a hash of the
offer, so this line is what proves which purchase a transaction paid for. It also shows every
address that your program paid, so keep the file as private as your receipts. Nothing deletes old
lines.

## From other languages

Programs in other languages pay through a small proxy on the same computer. Only the proxy has
the wallet, so your program never sees its words. Start it in the folder of this repository:

```sh
node examples/paying-proxy.mjs 100000 1000000
```

The numbers are the limits for one payment and for 24 hours. The settings are those from above.
The proxy writes its own address into `.runtime/paying-proxy.txt` in the same folder. Your program
puts it in front of the address of the seller, for example in Python:

```python
from urllib.request import urlopen

proxy = open('.runtime/paying-proxy.txt').read().strip()
print(urlopen(proxy + 'https://seller.example/report').read().decode())
```

The method, the headers and the content of the request go to the seller, and the reply comes
back with the receipt in its `PAYMENT-RESPONSE` header. If the proxy cannot pay, it answers with
502 and the reason.

- **Without coins.** Start the proxy and your program in the folder of a [practice network](PRACTICE_NETWORK.md), the proxy
  with `NODE_EXTRA_CA_CERTS=tls-cert.pem`. Your program needs no certificate.
- **Time.** A payment can take a minute or more. If your program gives up earlier, the payment
  waits for its next request to the same address.
- **Many requests.** If a shop sells [credits](CREDITS.md) and asks for one, the proxy buys it within the limits. The requests after that need no payment, and your
  program notices nothing of it.
- **Containers.** The proxy listens on 127.0.0.1, which another container cannot reach. `PAYING_PROXY_HOST`
  changes that. [The part below](#from-another-container) shows it.
- **Secret.** Whoever knows the address of the proxy can spend up to the limits. The random part
  in it keeps web pages in your browser from guessing it. The proxy also refuses every browser, because a
  page that came through it could read this address.

### From another container

An agent that runs in Docker gets the proxy as a container next to it. Put the [settings](#in-your-own-program) into
`network.env` and [a new wallet](PUBLIC_TESTNET_PAYMENT.md#your-test-wallet) into `wallet.env`. Save this as
`wallet.Dockerfile`:

```dockerfile
FROM node:24-slim
WORKDIR /wallet
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev --ignore-scripts
RUN mkdir .runtime && chown node .runtime
USER node
CMD ["node", "node_modules/zenon-x402-poc/examples/paying-proxy.mjs", "100000", "1000000"]
```

This is the service in your `compose.yaml`. The proxy listens on the name of its own service, and only your other
services can reach that. Do not give it a port of the computer.

```yaml
services:
  wallet:
    build:
      context: .
      dockerfile: wallet.Dockerfile
    env_file:
      - network.env
      - wallet.env
    environment:
      PAYING_PROXY_HOST: wallet
    volumes:
      - payments:/wallet/.runtime
    restart: unless-stopped
  agent:
    build: .
    depends_on:
      - wallet
    volumes:
      - payments:/payments:ro
volumes:
  payments:
```

The agent finds the address of the proxy in `/payments/paying-proxy.txt`. Only root and the user 1000 can read this file.
The volume also has the list of purchases, but not the words of the wallet. The file `.npmrc` has the line `allow-git=root`, as on [the page about
servers](SHOP_ON_A_SERVER.md#the-shop).

## With the official x402 client

The official client can pay on several networks. Add Zenon to it, for example with the official
`fetch` wrapper:

```sh
npm install --allow-git=root @x402/fetch@2.35.0 github:edgepillar/zenon-x402-poc
```

```js
import { wrapFetchWithPayment, x402Client } from '@x402/fetch';
import { onlyOwnOffers } from 'zenon-x402-poc/offers';
import { ExactZenonScheme } from 'zenon-x402-poc/exact/client';
import { openZenonWallet } from 'zenon-x402-poc/wallet';

const network = 'zenon:testnet', asset = 'zts1znnxxxxxxxxxxxxx9z4ulx';
const wallet = openZenonWallet({ limits: { [asset]: { payment: '100000', day: '1000000' } } });
const client = new x402Client()
  .setSpendControls({ allowedAssets: [{ network, asset }] })
  .register(network, new ExactZenonScheme(wallet));
const fetchWithPayment = wrapFetchWithPayment(onlyOwnOffers(fetch, wallet), client);

const reply = await fetchWithPayment('https://seller.example/report');
```

The wallet is the same one, with the same limits. The wrapper leaves more to your program:

- After the reasons `settlement_pending` and `unexpected_settle_error`, call the same address again a
  few seconds later. The wallet then sends the same payment.
- After the reason `invalid_exact_zenon_chain_state`, something else has usually used the wallet
  meanwhile. Call the same address again. The wallet then pays anew, unless the network has the
  payment after all.
- If a connection breaks and your program goes on, the wallet waits up to 90 seconds before it
  uses the payment again. It cannot know that the first request has ended.
- The wrapper does not notice if the content of a paid reply breaks off. `onlyOwnOffers` does, and the
  next request uses the same payment again.
- The official client pays only for the offer of now. If you have paid and got no reply, and the seller
  [has changed the price](OFFICIAL_X402_SERVER.md#changing-prices) meanwhile, `onlyOwnOffers` first sends the payment of before.
- The wrapper does not compare the address in the offer with the one that you asked for. A seller
  could offer something of another one and use your payment there. `onlyOwnOffers` fails then, and also
  if another site sent your request on to the shop.
- The wrapper for axios does not compare it either, and `onlyOwnOffers` works only with `fetch`. So use
  axios only for shops that you trust.

## From the command line

`npm run buyer` and the [example client](../examples/official-client.mjs) take the address
and the most that this payment may cost, in atomic units. Without the second number, they
pay at most 1. `ZENON_DAILY_LIMIT` limits 24 hours.

```sh
ZENON_DAILY_LIMIT=1000000 npm run buyer -- https://seller.example/report 100000
```

## What the tests show

The [limits](../test/spending-limits.test.mjs) and the
[kept payments](../test/stored-zenon-payments.test.mjs) have their own tests. The
[command test](../test/simple-commands.test.mjs) pays with both clients on a synthetic node,
reaches both limits and buys three resources at once with one wallet.
[Another test](../test/official-packages.test.mjs) runs both programs above as they stand.
Their seller is the Express program of the [page for sellers](OFFICIAL_X402_SERVER.md). The
[first program](../test/zenon-fetch.test.mjs) also meets a shop that loses connections, needs
more time or offers something else. An agent in a container [pays through the proxy](../test/shop-on-a-server.test.mjs) in
another one. The tests use the versions 2.35.0 and 2.23.0 of the official
packages. A real payment is not part of them. [Another page](X402_SUPPORT.md) lists the payments on
the public testnet.
