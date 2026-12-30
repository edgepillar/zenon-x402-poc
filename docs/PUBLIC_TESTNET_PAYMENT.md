# Make one payment on the public testnet

This page is about the real testnet. To try a shop without coins first, use [a practice network](PRACTICE_NETWORK.md).

One command makes a real x402 payment, from an empty folder to a receipt. You need
Node.js 24 or later and a browser. The coins are free and have no value. On Windows, type
the commands of these pages into the Git Bash that comes with Git.

```sh
npm ci --ignore-scripts
```

```sh
node examples/first-payment.mjs
```

The command makes a test wallet and prints its address. Open the
[faucet](https://faucet.zenonhub.io/), ask for ZNN for this address and wait. Everything
else happens by itself: the command receives the coins, starts a shop on your computer, pays
0.001 ZNN with the official x402 client and prints a link to the transaction in the public
explorer. Both accounts belong to the same wallet, so the coins stay yours.

Each block of a wallet without fused Plasma needs a [proof of work](#the-proof-of-work). It
takes a few seconds on a laptop, and longer on a busy or small computer. If the command stops,
start it again. It continues and does not pay twice for one purchase.

The wallet, the certificate and the receipt are in `.runtime/first-payment`. Use this wallet
only for tests, because its words are in a plain file there. The other guides can use it too:

```sh
export ZENON_MNEMONIC="$(cat .runtime/first-payment/wallet.txt)"
```

## Your test wallet

This shows the address and the coins of the wallet in `ZENON_MNEMONIC`:

```sh
node examples/wallet.mjs
```

It also receives the coins that wait for the wallet. If you sell for another token of the network, put its
address into `ZENON_ASSET`, and the command receives that one as well. On Zenon, a transfer counts only after
its recipient has received it. Run it after the faucet has sent more coins, or to collect
what a shop has earned. Each transfer needs a block with a proof of work. That is about one and a half
seconds on a laptop, so a hundred sales take three minutes and a thousand less than half an hour. With
[credits](CREDITS.md), one payment buys many requests, and is only one transfer. You can stop the command and start it again. The largest ones come first. Anyone can send worthless tokens to your address, and a node
shows only 500 waiting transfers. If they hide your coins, the command receives them out of the way.

This makes another wallet, for example for an AI agent. It writes the words into a new file for
`node --env-file=other.env` and prints the address:

```sh
node examples/wallet.mjs create other.env
```

The faucet also gives QSR. If you lock some of it for the wallet, its payments need no proof
of work and leave at once. 12 QSR are enough for one payment at a time:

```sh
node examples/wallet.mjs fuse 12
```

When many transactions want into each momentum, the network raises the price. The wallets of this
repository then pay the higher price. If the fused QSR are not enough for it, they add a proof of work
for the rest.

## The proof of work

A payment without fused Plasma needs about 35 million tries on average. All processors but one
make them, with a [program of our own](../src/proof-of-work-program.js). This is how many
million tries each processor made in a second, next to the program of the SDK:

| Processor | SDK | Ours | One payment with five free processors |
| --- | --- | --- | --- |
| Apple M1 | 1.2 | 5.7 | 1.2 seconds |
| Apple M2 | 0.8 | 5.0 | 1.4 seconds |
| ARM server | 0.8 | 4.4 | 1.6 seconds |
| Intel Xeon 8573C | 1.6 | 3.4 | 2.1 seconds |
| AMD EPYC 9V74 | 0.8 | 3.3 | 2.1 seconds |
| Intel Core i7-8700B | 0.4 | 1.7 | 4.1 seconds |

These are averages. The search is a matter of luck, so one of twenty takes three times as long.
A small server with one processor needs about ten seconds. If it pays often, lock some QSR.

The work depends only on the account and its last block, not on the payment. A program that goes on
after a payment therefore prepares the work for the next one at once. Only its first payment has to
wait for the work, unless something else uses the account in between.

## How long a payment takes

The network adds a momentum about every ten seconds, and a shop delivers when one contains the
payment. A payment that is not on the network by then waits for the next one. So everything before
that has to be short: the proof of work, and the questions to the node.

The public node can be far away. In our tests each answer took 0.19 seconds, and a buyer and a shop
ask more than 20 questions before the payment is on the network. They now send the questions that do
not depend on each other together, so they wait only seven times. On a synthetic node with the same
delay, this brought a payment to the network after 2.0 seconds instead of 5.0.

On the public testnet, a buyer needs about 2 seconds without its proof of work, and a shop 1.5. So on
a laptop with nothing else to do, a payment is on the network after about five seconds, and the next
momentum usually takes it. On a busy computer the proof of work takes longer.

On 24 December 2026 a buyer with fused QSR made
[this payment](evidence/public-testnet-2026-12-24.json#L132)
at a shop on the same laptop. It reached the shop's facilitator 3.6 seconds after the buyer had opened
its wallet. The next momentum came 1.3 seconds later, and the buyer had what it paid for half a second
after that, so 5.4 seconds in all. A payment that just misses a momentum takes about nine seconds
longer.

## Step by step

These steps run the simple server and buyer of this repository on one computer, each in
its own terminal. The buyer pays 0.00000001 ZNN for one JSON document. You need a testnet
wallet with a little ZNN, for example the one from above.

1. Install the locked dependencies.

   ```sh
   npm ci --ignore-scripts
   ```

2. Create a certificate for this computer. A live payment needs HTTPS.

   ```sh
   node examples/certificate.mjs
   ```

3. Write the settings into `.env`, with the testnet address that receives the payment. It can
   be the second account of your wallet. `ZENON_ACCOUNT_INDEX=1 node examples/wallet.mjs` shows
   it.

   ```sh
   node examples/settings.mjs .env z1...
   ```

   Shops and buyers never choose a network by themselves. The lines with `ACK` say in your name that
   this is only a testnet, and that nothing proves which network its node is on.

4. Start the server.

   ```sh
   npm run server
   ```

5. Open a second terminal in the same folder. Set `ZENON_MNEMONIC` as above, or type the
   mnemonic of another test wallet. It is not shown and not stored.

   ```sh
   read -rs ZENON_MNEMONIC && export ZENON_MNEMONIC
   ```

   ```sh
   NODE_EXTRA_CA_CERTS=tls-cert.pem npm run buyer -- https://127.0.0.1:8402/paid
   ```

   Or pay with the official x402 client. This prints the receipt with the
   transaction hash as well.

   ```sh
   NODE_EXTRA_CA_CERTS=tls-cert.pem node examples/official-client.mjs https://127.0.0.1:8402/paid
   ```

`HTTP status: 200` means that the server's node showed the payment in a momentum
and the server delivered the document. The payment then also appears in the
history of the wallet. `HTTP status: 402` means that the server refused or could
not complete the payment. If the wallet does not have enough ZNN, both commands stop
before they sign a payment.

Both commands keep a payment in `.runtime/payments` until it has an outcome. If one of
them stops early, or says that the payment is not finished, run it again. It then sends
the same payment, so nothing is paid twice. The file also stays if the network has a
payment that the server refuses, or whose offer has changed. If the seller sends the money back and your
wallet has received it, the next request pays anew. Ask the seller before you
delete it to pay anew.

Both commands pay at most 1 atomic unit, 0.00000001 ZNN. For a higher price, add your limit
after the address. `ZENON_DAILY_LIMIT` in `.env` limits what they spend in 24 hours.

The server keeps its settlement journal in `.runtime/`. Keep that folder until
every payment has an outcome.

## Pay in every other way

One more command pays in every way that this repository offers, with the wallet from above. It
buys from shops with Express, Hono, Fastify, Flask, FastAPI and Go, also as an AI agent. It pays
for MCP tools, also on a server, for the work of another agent, for credits, for a reply in parts and for
a prepaid grant with 100 requests. Two accounts pay at the same time, and the seller gives one payment back. A service in Python that knows nothing about payments sells through
[a proxy](SELL_A_SERVICE.md). The programs are the ones of the pages, as they stand there.

```sh
npm ci --ignore-scripts --prefix test-support/official-packages
```

```sh
node scripts/try-public-testnet.mjs
```

It makes about 20 payments of 0.001 ZNN, most of them from the first account of the wallet to the second one,
and takes about ten minutes. If the wallet has QSR, it locks 12 of them for a payment without a
proof of work. It leaves out what your computer does not have, such as Go. The file
`results.json` then names every transaction.

On 26 December 2026 all 15 ways that there were then worked, in eight minutes on a laptop with Node.js 26. A payment took
between 8 and 19 seconds, which is one momentum or two. Two others took 29 and 39 seconds, because the
network left out a momentum just then. Each shop saw its payment less than 0.7 seconds after the time
of the momentum.
Then the seller received its 16 payments with 16 blocks, of which up to four were in the same
momentum. The [record](evidence/public-testnet-2026-12-26.json) has every block and what each payment
was for.

Three days earlier, on the network before, the same 15 ways worked in eleven minutes. The
[record](evidence/public-testnet-2026-12-23.json) of that day has every block too.

Numbers after the command choose single ways. Eight such runs on 24 and 25 December 2026 paid Express
shops four times, which took between 6.7 and 12.8 seconds, and bought 100 requests from a prepaid
provider. That provider was killed after 60 of them and gave all 100 results once more at the end. The
seller has received all five payments. The [record](evidence/public-testnet-2026-12-24.json) also has the one
run that failed: the node answered too late, although the block was on its way. Programs
[ask again](CHANGES_DECEMBER_2026.md) since then.

## When the network was reset

The public testnet is wiped from time to time, the last time on 26 December 2026. Every command
then stops and says that the node is on another network. This brings everything back:

1. Update this repository. If the new network is not in it yet, the
   [provider notes](ISSUED_PROVIDER_FUNDING_ROLES.md#public-testnet-epochs) show how to add it.
2. A settings file such as `.env` names the old network. A buyer stops again and prints the two lines that have
   to change. A facilitator prints them at the next payment. Then start the shop and its facilitator again.
3. Test coins do not survive a reset. The first command above waits until the faucet has sent new ones. Fused QSR
   is gone too.

Your wallet and your files stay as they are. If the wallet did not know the outcome of a payment before the
reset, it notes `network_changed` for it and pays anew. This payment still counts for one more day of its
limits. Credits that a buyer has not used up stay good, and a paid [prepaid sale](PREPAID_PROVIDER.md) goes on. If
nobody has paid for such a sale yet, set it up again in a new folder.

## What this does and does not show

The [test](../test/simple-commands.test.mjs) runs the first command, the server and both
buyers against a synthetic node, which also plays the faucet. It interrupts the first
command during a payment and starts it again.

On 23 December 2026 the first command made
[this payment](evidence/first-payment-2026-12-23.json#L29)
with coins from the faucet. It took two and a half minutes from an empty folder to the
receipt. The shop delivered 1.9 seconds after its facilitator had received the payment,
because the next momentum was near. That can take ten seconds. The
[record](evidence/first-payment-2026-12-23.json) has the block. A
[test](../test/testnet-records.test.mjs) checks our rules against this payment and against the
ones of [every other way](#pay-in-every-other-way).

That payment was on the network before the reset of 26 December 2026, so the explorer no longer shows
it. Seven hours after the reset, the first command made
[this payment](evidence/public-testnet-2026-12-26.json#L220) on the new network, with the wallet from
before and new coins from the faucet. About 1,200 other transactions were in the same momentum. The
network was slower to show it, so the shop delivered 4.6 seconds after the time of the momentum.

One person owned both sides, and test coins have no value. So the payments show that the
software works on the real network, not that somebody bought something. They are also not the
G1 acceptance of the prepaid API credit product. See the [roadmap](ROADMAP.md).
