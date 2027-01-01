# Changes of December 2026

These notes explain how the parts of this project came to work, and which faults were found on the
way. The [status](../STATUS.md) says what works today. The [notes of January 2027](CHANGES_JANUARY_2027.md) go on from here.

**The issued provider runs natively from its first challenge to recovery.**
The [native application test](../test/issued-provider-native-application.test.mjs)
uses the actual profile decoder, SQLite stores, x402 core and HTTPS listener.
One synthetic funding buys one grant. The provider serves 100 distinct requests
and stops. A new process then replays all 100 results without another
settlement, debit or execution. The facilitator, chain observations and keys
are synthetic. The [provider command](../test/issued-provider-command.test.mjs)
starts from an installation with only the cataloged files, serves its challenge
and stops. A [separate workflow](../.github/workflows/installed-tests.yml) runs the
native tests on pull requests and `main`.

**One payment between the operator commands buys 100 results.** The
[purchase test](../test/purchase-commands.test.mjs) starts the commands as their
operators would. The [buyer](API_CREDIT_OPERATOR_CLI.md) signs one payment.
The [provider](ISSUED_PROVIDER_OPERATOR_CLI.md) publishes it to a synthetic
node and waits for three confirmations. The provider's
[observer](ISSUED_PROVIDER_OPERATOR_CLI.md#observe-the-payment) reads the
inclusion from the node and signs it. The provider then activates one grant and
serves 100 requests. All commands stop cleanly. The node and the keys are
synthetic, so G1 remains open. The buyer command cannot pay on the public testnet
yet, because it needs a network without Dynamic Plasma.

The observer is new. The parts existed, but no command ran them, so an operator
had no way to activate a grant. On 22 December 2026 it followed the public testnet
for one minute, from 300 momentums back to the current one, for a payment that does
not exist there.

**Two commands set up a provider and run a whole sale.** A provider needed a
profile that only the tests could write. The [setup command](PREPAID_PROVIDER.md)
makes it from eight settings, and the run command waits for the payment, observes
it, activates the grant and serves the requests. The run command can stop at any
time and continues from what the provider recorded. The
[test](../test/issued-provider-run.test.mjs) stops it before the payment, during its
settlement, at the last check of the confirmations and after 60 of 100 requests.
Before, a stop between the payment and the activation left a paid buyer without a
grant.

**Three commands buy from it.** A buyer had to write code for the grant lookup and
for every signed request. The [buyer's commands](PREPAID_BUYER.md) make the key,
pay with the official x402 client and use the requests. They pay only for exactly the
offer that the provider published, and never twice. The provider now answers the
grant lookup of any HTTP/1.1 client, such as `fetch`.

**Official x402 servers can take ZNN.** The repository had the client half only. A
[server scheme and a facilitator](OFFICIAL_X402_SERVER.md) complete the official
`@x402/core` roles. The [test](../test/simple-commands.test.mjs) pays the official
server with the official client on a synthetic node. Each payment buys one delivery,
also after a restart of the facilitator. [Another test](../test/official-packages.test.mjs)
runs the programs of the pages for buyers and sellers as they stand, with the official
Express middleware and `fetch` wrapper. It also runs an [MCP server with a paid
tool](PAID_MCP_TOOLS.md), an agent that pays for it, and a proxy that pays for an
ordinary MCP client. Two other agents [trade over A2A](PAID_AGENTS.md), so all three
transports of x402 work with ZNN. All of this runs with version 2.35.0 of the official packages,
and [again](../test/older-official-packages.test.mjs) with 2.23.0. A [draft](SCHEME_EXACT_ZENON.md) in the
layout of the x402 specifications describes the payment and all checks.

**Programs in any language can pay, and shops in Python and Go can sell.**
[A small proxy](OFFICIAL_X402_CLIENT.md#from-other-languages) on the same computer has the
wallet and its limits. A shop with the official package for [Python](PYTHON_X402_SERVER.md)
or [Go](GO_X402_SERVER.md) needs one small file. Tests run the programs of these pages.

**A test wallet needs no app.** [One command](PUBLIC_TESTNET_PAYMENT.md#your-test-wallet)
shows its coins, receives what waits for it and locks QSR, so that payments need no proof of
work. On the public testnet, this wallet has received 16 payments of a shop and locked 12 QSR.

**ZNN works next to USDC.** Our buyers could not pay a shop that also took USDC, or one that used
extensions of x402, for example to be listed in the directory Bazaar. The facilitator refused
such payments too. [Both work now](OFFICIAL_X402_SERVER.md#next-to-usdc), and a test sells to
buyers of both coins with the official packages.

**A seller needs one program.** The facilitator, which checks the payments, had to run as a
second one. [`createZenonFacilitator`](OFFICIAL_X402_SERVER.md#the-facilitator) now runs it
inside of the shop. The command is still there for several shops that share it.

**Shops work behind a proxy and with Next.js.** A shop behind nginx or Caddy took itself for
`http://`, and buyers refused its offers. [The page for sellers](OFFICIAL_X402_SERVER.md#behind-a-proxy)
now says what each server needs. Next.js could not build a shop, because it tried to bundle the SDK
of Zenon. One line in its settings prevents this. A server with Next.js that wanted to buy waited
forever, because Next.js replaces `fetch`. A test now does all of this with a real build.

**Several copies of a shop can run at the same time.** Copies that shared their folder, as in PM2,
could each deliver for the same payment if it reached them at the same moment. In a trial with three
copies, 52 of 60 payments succeeded twice. Now [each payment succeeds once](OFFICIAL_X402_SERVER.md#several-servers),
and the copies share their replies and credits too. Copies that started together could also stop
with "database is locked". They now wait for each other.

**A stranger can no longer collect what somebody else has paid for.** Everybody can
read a payment on the network, and the offer is public. That was enough to rebuild the
payment, send it to the seller and get the goods before the buyer, who was still
waiting for the momentum. A payment now contains a
[secret salt](SCHEME_EXACT_ZENON.md#intent-digest-and-salt) that only its buyer
knows, and the facilitator refuses one without it. The prepaid provider needs no salt,
because its grant belongs to the key of the buyer.

**A lost reply no longer costs the purchase.** The facilitator lets each payment succeed
once. If the connection broke after that, the buyer had paid and could never get the
goods. The [example shop](OFFICIAL_X402_SERVER.md) now keeps its replies, and the
same payment gets the same one again.

**Buyers and shops run on Windows.** Nobody had tried it. No payment could settle there, because
Windows does not let a program sync a folder, and the proof of work of the SDK does not start. Both
work now, and the [tests of these parts](../.github/workflows/installed-tests.yml) run on Windows and
macOS after every change.

**A shop collects its money faster.** On Zenon, each payment needs a block of its recipient, and the
wallet waited about ten seconds for each. The network takes many blocks of one account at once, so
the wallet now sends them one after the other and waits only for the last.

**A prepaid buyer waits for a busy provider.** The provider starts at most 64 requests in a second.
Two quick commands of the buyer could exceed that, and the second one stopped with the wrong reason
that all requests are used. It now sends the same request again, which counts only once.

**A store no longer refuses its own journal.** SQLite removes a small journal file at the end of
each write. A second process that checked the files of the store at this moment could see the journal
without its name, took it for unsafe and refused the store. In a prepaid sale, the provider and its
observer share such stores. A removed journal now counts as absent.

**Several facilitators no longer write over each other.** Copies of a shop on one computer share the
records of its payments. If the same payment reached two of them at the same moment, one could write
back what it had read before the other one changed it, and answered with an error. A payment still
counted only once. Now they take turns for each payment.

**An AI agent can have a wallet.** Agents could pay for the tools of an MCP server, but not for a
website or an API. [A small MCP server](AGENT_WALLET.md) now lets any agent buy from every shop that
takes ZNN, within the limits of its owner.

**One command writes the settings.** Every guide asked its reader to copy seven lines out of a file
and to remove a sign in front of each. [The command](../examples/settings.mjs) writes them. Shops and
buyers still never choose a network by themselves.

**A certificate needs no `openssl`.** Small Linux systems and Windows often do not have it, and its
command line was the longest one of the guides. The one of macOS also made keys that everybody on
the computer could read. Now [one short command](../examples/certificate.mjs) makes the certificate.

**One command makes the first real payment.** It took a certificate, a settings file, a
wallet with coins and three terminals. The
[command](PUBLIC_TESTNET_PAYMENT.md) does all of this and only needs its user to ask
the public faucet for free test coins. On 23 December 2026 it made the
[first payment](evidence/first-payment-2026-12-23.json#L29)
in two and a half minutes, including the faucet.

**One command tries every way to pay on the real network.** The tests use a synthetic node. After
the first payment, [this command](PUBLIC_TESTNET_PAYMENT.md#pay-in-every-other-way) runs the
programs of all pages with coins. Writing it showed that the
[proxy for MCP clients](PAID_MCP_TOOLS.md#let-any-mcp-client-pay) stayed open with its wallet after
its client had crashed. It now ends with its client. On 23 December 2026 all 15 ways worked on the
public testnet, and the [list of what works](X402_SUPPORT.md) links the transactions.

**A wallet has limits.** `npm run buyer` paid whatever a seller asked. It now takes a limit
for the payment, and the wallet of every buyer can also
[limit what it spends in 24 hours](OFFICIAL_X402_CLIENT.md). Payments without an outcome
count as well, also after a restart and in other programs. Payments that one program starts
at the same time now take turns, and each request has its own. Before, all but one of them
failed.

**A wallet says what it has bought.** It deleted each payment as soon as the seller had answered,
and the network shows only a hash of the offer. So the owner of an agent could see that it had
paid, but not for what. The wallet now
[keeps a line for each payment](OFFICIAL_X402_CLIENT.md#what-your-program-has-bought), which also
proves what the transaction paid for. A shop sees
[what it has sold](OFFICIAL_X402_SERVER.md#what-you-have-sold) on each day.

**A program pays with one line.** The official `fetch` wrapper leaves lost connections and
late confirmations to the program. [`createZenonFetch`](OFFICIAL_X402_CLIENT.md) takes
care of both with the same payment. It also refuses an offer that names another address.

**Credits renew themselves.** With [credits](CREDITS.md), one payment buys many
requests, which then need no waiting. A program had to buy each credit with code of its own.
`createZenonCreditFetch` buys one when it is needed, within the limits of the wallet.

**The proof of work takes seconds, and the buyer's program goes on.** A wallet without fused
Plasma computes one for each payment. The SDK did this on one processor, and the whole program
stood still. Now [all processors but one](../src/proof-of-work.js) compute it. On a busy
laptop with six processors the average fell from 80 to 15 seconds.

The first payment with coins took 75 seconds, and about one minute of that was still this work. So
the search now has a [program of our own](../src/proof-of-work-program.js), which makes two or three
tries at the same time. Depending on the
[processor](PUBLIC_TESTNET_PAYMENT.md#the-proof-of-work), it is two to six times as fast as the one
of the SDK.

**The commands say what is wrong.** A missing `.env` file ended in
`operator_trusted_local_devnet_execution_invalid`, and `npm run buyer` gave no reason at
all. The usual mistakes now [get a sentence](../src/explain-failure.js) that says what to do.
A wallet without enough coins stops before its proof of work, which can take a minute.
This includes the next reset of the public testnet, which stops every command. A
[script](ISSUED_PROVIDER_FUNDING_ROLES.md#public-testnet-epochs) then prints the entry
for the new network.

**A crash during a request no longer blocks the grant.** The ledger used to keep
one unit held and refuse every later request, even after a restart. The operator
can now [resolve the interrupted request](ISSUED_PROVIDER_OPERATOR_CLI.md#resolve-interrupted-requests).
It keeps its one charge, the original request returns its result, and the other
units work again. Both provider tests kill the process between the fence and the
result. This applies only to the receipt product.

**An unauthenticated client can no longer stop the provider for good, if the
operator sets a start period.** 130 bare TCP connections used up the connection
budget of a test profile in 0.3 seconds, and the listener stayed closed until a
restart. The optional [`startPeriodMs`](ISSUED_PROVIDER_OPERATOR_CLI.md#explicit-public-profile)
renews the budgets after each period. `STATUS` now shows whether the listener
still accepts connections. The run command also limits how much of it one client can
take.

**One grant lookup from a stranger no longer stops the provider.** The HTTPS
listener and the [lookup route](ORIGINAL_FUNDING_GRANT_HTTP.md) disagreed
about the type of a connection token. Any well-formed lookup, even with a made-up
proof, made the provider refuse all later requests until a restart. No holder
could look up a grant either. A made-up proof now gets 401, and the holder gets
the recorded grant.

**A reset of the testnet does not stop a wallet.** The public testnet was reset on 26 December 2026, for the
first time since people could pay with this repository. Its programs refused the new network, as they
should, and this version knows it. Playing the reset with our own files showed what came next. A payment
without an outcome from the old network blocked its address for ever, and the wallet told its user to ask
the seller. It now notes `network_changed` and pays anew. Whoever updated this repository and kept the settings
file got the advice to update it. The programs now print the two lines that have to change. And the links to
our payments led to an explorer that no longer has them, so they lead to the
[records](evidence/public-testnet-2026-12-23.json) now. A [test](../test/network-reset.test.mjs) plays a
reset between the last two networks. Seven hours after the real one, the wallet from before made its
[first payment](evidence/public-testnet-2026-12-26.json#L220) on the new network, and four hours after that
[all 15 ways](PUBLIC_TESTNET_PAYMENT.md#pay-in-every-other-way) worked there.

**A full network no longer stops a wallet or a shop.** During a load test on the public testnet, with up to
2,000 transactions in each momentum, `scripts/try-public-testnet.mjs` stopped before its first payment. The node
had heard of the next momentum and was still applying it, and for that moment it said that it was behind. Three
of 109 connections met such a moment, and each time the program gave up. It now asks again after 0.3 seconds, up
to ten times. A node that is more than three momentums behind still counts as not ready at once.

The same test showed a second problem. A buyer and a shop send their first questions together, and the node
answers them side by side. If a momentum arrived meanwhile, one answer had it and the next one did not, and the
program took this for another network. It now drops these answers and asks once more. A
[test](../test/busy-network.test.mjs) plays both moments.

**A prepaid provider also sells on a full network.** On the same network its setup ended with "read transport
unavailable". It read each momentum with all its transactions, up to 400 kB, and its strict readers take no more
than 1,024 transactions. It only looks for one, so the others now stay in the
[reader of the node](../src/service-credit-zenon-funding-websocket-read-transport-owner.js). It also looks at one
momentum until the end, so that a newer one does not make it start again. On the real network it now reads 64 full
momentums in about six seconds. The readers of the [strict buyer](API_CREDIT_OPERATOR_CLI.md) had room for 1,020
transactions in a momentum, and now have it for 4,092.

**The prepaid provider also runs on Node.js 26.** Node.js 26 has had long-term support since 28 October 2026, and
the provider and the strict buyer refused everything but Node.js 24. Behind that check, only one thing was in the
way: Node.js 26 keeps the listeners of an HTTP response in an object of another kind, and our HTTPS server dropped
the connection at the first payment. It now knows both kinds. All other tests passed with Node.js 26 without a
change, and GitHub now runs them with both versions. Two files stay with the version of their records, 24.19.0. The
retained records of the product are still from Node.js 24.

**The commands of the start page say what they need.** We ran them in a fresh copy with a current Node.js and the
Python of macOS. `npm test` ended with `RUNTIME_NOT_SELECTED`, because it belongs to records of exactly Node.js
24.19.0. It now names this version and the command that runs all tests. The two groups of offline checks also run
with Node.js 26, without the plan of that record. With a Python before 3.10, the example of the start page ended
with a word that said nothing, and now it names the version that it needs.

**A trial says in its record why it stopped.** `scripts/try-public-testnet.mjs` now writes the sentence and the names
of the error into `results.json`, also if it stops before the first payment.

**The provider can select the current public testnet.** The network was reset on
6 December, and none of the pinned profiles matched it any more. The newest one
could not be selected at all, because its endpoint has no trailing slash. A
[new epoch profile](ISSUED_PROVIDER_FUNDING_ROLES.md#public-testnet-epochs)
passes a read-only check at the public endpoint, including a Dynamic Plasma
quote. No prepaid credit has been bought on this network.

**The simple server and buyer can use the public testnet too.** `npm run server`
and `npm run buyer` could not select the current network, and the server had no
HTTPS, which a live payment needs. [One page](PUBLIC_TESTNET_PAYMENT.md)
now leads to a real payment. The [test](../test/simple-commands.test.mjs) pays once
on a synthetic node with active Dynamic Plasma. On the real network both commands
ran with an empty wallet until the server refused it for the missing balance.

**A facilitator serves many buyers.** It could settle only one payment at a time, about
one in ten seconds, and one late answer of the node stopped it until a restart. The same
was true for `npm run server`. Now each payment has its own connection. The facilitator
also keeps a small journal for each payment, because a single one became slower with every
payment. `npm run server` still has a single one, for at most 256 payments.

**A payment reaches the network sooner.** A buyer and a shop ask the node 22 questions before a
payment is on the network, and each waited for the answer to the one before. At the distance of the
public node, that took about four seconds of the ten between two momentums. They now send
the questions that do not depend on each other [together](PUBLIC_TESTNET_PAYMENT.md#how-long-a-payment-takes).
Every check is still made, and a check for a change still asks the node again.

**The next payment does not wait for its proof of work.** This work takes seconds, and much longer on
a busy computer. It depends only on the last block of the account, so an agent or another program
that keeps running now does it right after each payment. See [the proof of
work](PUBLIC_TESTNET_PAYMENT.md#the-proof-of-work).

**One payment buys many requests from an official server.** A payment needs about ten
seconds, which is too slow for each request to an API. With [credits](CREDITS.md) a
buyer pays once and signs each request with a key of its own. The seller charges a request
once, also when a reply is lost. This serves any number of buyers.

**A stopped buyer does not pay twice.** The simple buyers held their payment only in
memory. If one stopped after it had paid, the next start paid again. They now keep each
payment in a file until it has an outcome. The test stops both while the network has the
payment. Their next start gets the resource for it.

**A refused payment is not paid twice.** A node finds a block by its hash only after a momentum has
included it. Our wallets asked for the hash, so for ten seconds they took a payment on its way for
one that nobody had sent. If the shop refused it in this time, the next request paid again. They now
ask for the [place in the account](SCHEME_EXACT_ZENON.md#lost-replies). The synthetic node had hidden
this, because it showed every block at once. It now follows the source of the real node, and a
[test](../test/unconfirmed-payments.test.mjs) covers the time before the momentum.

**A payment that can never succeed is given up.** If another program had used the wallet meanwhile,
the facilitator took this for a problem of its node, and the wallet sent the same payment again and
again. The facilitator now names the reason, and the wallet makes a new payment. The old one no
longer counts in the limit for the day.

**One lost answer of the node no longer ends anything.** After the node had left one question
without an answer, the wallet refused every later payment until its program started again. If the
connection ended at the wrong moment, a call never returned. And if a payment got lost between the
shop and the network, the shop and `npm run server` waited for it for ever. We lost each of the 26 answers of a purchase
once, in four different ways. Of these 104 purchases, 10 succeeded with the first call before, and 50
never did. Now all of them succeed with the first call, and each is paid once. A
[test](../test/lost-answers.test.mjs) does the same in two of these ways. The reason to look was a
command on a slow line: it had received the coins, but reported that the node does not answer.

**A lost reply no longer costs twice or closes an address.** If only the content of a paid reply broke
off, the wallet had already forgotten the payment, and the next request paid again. It now sends the
same payment, and a shop that keeps its replies gives the lost one for it. A shop that keeps none says
`duplicate_settlement`. The wallet then sent this used payment for ever and could never buy at the
address again. Now the next request pays anew. Buyers with the official `fetch` wrapper get the same if they
pass their wallet to [`onlyOwnOffers`](OFFICIAL_X402_CLIENT.md#with-the-official-x402-client).

**A shop without its facilitator does not make a buyer pay twice.** An official shop passes on the plain
error, such as `fetch failed`. The wallet took it for a refusal and gave the payment up, although the
facilitator could still send it. Only a reason with a name, such as `insufficient_funds`, is a refusal
now. After any other text the wallet sends the same payment again.

**A program can stop at any moment.** We killed a buyer and the example shop at 94 moments of a
purchase, before each change of a file and at each question to the node, and started them again. The
buyer paid once and got what it had paid for. There was one exception: a buyer that stopped between
creating the file of a payment and writing it could never buy at this address again. It now clears away
such a file. A buyer of [credits](CREDITS.md) that stopped right after its payment bought a second
credit. It now gets the first one for the same payment. The [buyer of a prepaid grant](PREPAID_BUYER.md)
passed the same trial, and a [test](../test/stopped-programs.test.mjs) repeats the others.
A buyer that ended while it signed also no longer keeps the next start waiting for up to 90 seconds.

**A full disk costs nothing.** We let each change of a file fail once, for a buyer and for the example
shop, and then bought on a small disk that was full again and again. No payment was lost or made twice.
But a buyer whose disk filled up right after its payment got an error instead of the goods, and the next
purchase could wait for 90 seconds. Now the buyer gets the reply, and the wallet notes the payment as
soon as it can. A shop whose disk filled up while it noted the payment as used answered with a refusal.
It now says that it could not settle yet, so the buyer sends the same payment again. The same
[test](../test/stopped-programs.test.mjs) covers this.

**The node of the tests answers like the real one.** Several faults of this month stayed hidden because the
synthetic node was simpler than a real one. We asked both the same 23 questions and compared the form of the
answers. The largest difference was about sellers: if the wallet of a seller is open, it receives a payment
at once, and a real node then adds the block of the seller to the payment. The synthetic one now does the
same, so every test sells to such a seller. No code had to change for that. [A command](../scripts/compare-synthetic-node.mjs)
repeats the comparison with the public testnet. It changes nothing there.

**A seller learns why its node does not send a payment.** The synthetic node took every block. It now checks
each one with the rules of a real node. We broke them in 39 ways, and the public testnet refuses these blocks
with the same words. The purchases of the tests keep all of the rules. But the facilitator ignored what the node
said. A seller whose node does not send transactions heard nothing. In a rare case a payment can never succeed:
the wallet signed it for a momentum at which the previous payment still used the Plasma. The buyer then sent it
for ten minutes, and the next request to the same address used it again. Now the seller gets the words of the node,
and the facilitator gives up such a payment, so the next one is new. A
[test](../test/refused-blocks.test.mjs) covers both.

**Payments work when the network is busy.** With Dynamic Plasma, a block costs more when many blocks want into
each momentum. The public testnet has been quiet: in 8,000 of its momentums that we looked at, the prices were
always the lowest. The SDK pays only those. A wallet with fused QSR could therefore not pay at all once the price rose, although it had enough
Plasma. The wallets now pay the current prices and a quarter more, because prices can rise by ten percent
with each momentum. Fused QSR that is enough for now still needs no proof of work. While the price went up and
down between one and four times the lowest, 52 of 52 purchases succeeded. A
[test](../test/busy-network.test.mjs) raises the prices before, during and after the signature.

**A payment on the public testnet waits less for the node.** The facilitator checked these prices only with the
settings of the public testnet, so no test with a synthetic node saw it. It asked three or four more
questions, one after the other. It now does this on every network with Dynamic Plasma, and it asks them together
with others. So a payment waits seven times for the node before it is on the network, and not eleven or twelve times.
On the public testnet, a shop checked a payment in 1.3 seconds, the average of ten. Before, it needed 1.9.

**Every problem with the node has a sentence.** A seller could read `account_lookup_failed` or
`node_behind_payment`, for example when their node got a momentum a little later than the node of the buyer. Each
of these codes now says in one sentence what is wrong. A buyer also learns with which words the node refused a question.

**A payment survives a changed momentum.** The network can replace its newest momentums, so a careful shop asks for
two or more confirmations. But if the first momentum with a payment was replaced meanwhile, such a shop never
delivered, and the buyer had paid. The payment is then in another momentum. Or it is nowhere, because a node does not
take back the blocks of a momentum that it removes. The facilitator now counts the confirmations from the new
momentum, or sends the same payment again. A [test](../test/changed-momentum.test.mjs) covers both, and a buyer who
uses the moment to pay somebody else with the same coins. A prepaid sale also sends its payment again if twelve
momentums pass without it.

**The tests use the settings of real buyers and shops.** The settings of the public testnet contain the address of its
node, so the tests used those of an older testnet. That hid the missing price check and the extra questions above. The
tests that run in one program now have the [real settings](../test-support/public-testnet.mjs), and their address leads
to the synthetic node. All of them passed at once. Another test does the same with the commands of buyers and shops.
The warning that these commands print is now one plain sentence. The synthetic node also tells a program about new blocks,
as a real one does. That was the last difference that we know of.

**A facilitator on Windows waits for a virus scanner.** It replaces a file with each step of a payment. Windows refuses
that while another program has the old file open. In a test with three copies of a shop, this happened in 3 of 240 runs.
The facilitator then said that its disk may be full, and the buyer had to try again. It now tries again by itself, for
up to a second.

**A shop can sell for any token.** The payment was made for every token of the network, but no test had tried
another one than ZNN. It worked, also with 18 decimals. But the examples ignored `ZENON_ASSET`, the test
wallet could not receive such a token, and a token that does not exist gave `asset_not_found`. All three
are repaired, and a [test](../test/other-tokens.test.mjs) sells for a token with 18 decimals. Two errors
of the official client, for a token without a limit and for a shop on other networks, have a sentence too.

**Worthless tokens no longer hide the coins of a seller.** Anyone can send tokens of their own to any address.
The test wallet looked only at the first 50 waiting transfers and left out unknown tokens. So 50 worthless
transfers could make it say that nothing waits, although a shop had sold a lot. It now looks at all 500 that
a node shows, takes the largest first, and receives the worthless ones if they hide the rest. In a trial it
found 30 sales behind 700 such transfers.

**No changed payment is good for anything.** We changed every field of a good payment, and of the offer
that it is for, in every way that we could think of. The facilitator refused all of these payments with a
reason, and none of them reached the network. A [test](../test/broken-payments.test.mjs) repeats this. The
facilitator command now also answers 400 instead of 500 if its caller sends something else than a payment.

**A buyer does not wait for ever.** A program can give `createZenonFetch` a `signal` that ends a request,
for example after ten seconds. If the reply had begun by then and stopped in the middle, the program waited
for ever, because Node.js forgets the signal of a copied request. Now the signal of the program itself ends
the reply. An endless reply of a shop that we built for this showed it.

**A rude shop holds up nobody else.** That shop also refused payments without a receipt, sent offers that
nobody can read, or gave its goods without a receipt. After a refusal without a receipt, the wallet did not
know the outcome. It then sent the same payment to this address again and again, and purchases at other shops
waited for up to 90 seconds. It now takes the reason in the new offer of the shop for the outcome. Goods
without a receipt count as paid if the network has the payment.

**No spelling of an address gets the goods for nothing.** We asked the shops of our pages for their report
with 22 spellings of its address and with other methods. All shops with the versions on our pages, and our own
servers, refused. But the page for sellers also allowed older official packages, and those before 2.29.0
have two known faults of this kind. It now names 2.29.0 as the oldest one. A folder for our own trials still
had such old packages, and nobody had noticed. The tests and the command for the public testnet now look at
the version.

**Buyers and shops may have different versions.** We let the versions of #963, #997, #1010 and #1016 buy
from each other, in all 16 pairs, once with a payment for each request and once with credits. All of them
worked. Then both sides stopped in the middle of a payment and went on with another version in the same
folders, also with an older one. Every sale was completed with one payment, and so were nine prepaid sales
that changed their version at three moments. There is one limit: a version before #1015 does not see what a newer one has
spent, so after a step back, the limit for 24 hours starts anew.

**A prepaid buyer waits for its provider.** The commands stopped if the provider did not answer, for example
while somebody started it again. They now try for a minute. A payment and a request count only once.

**Only the shop gets the payment.** If a web site sent a buyer on to a shop with a redirect, our buyers
took the offer of the shop, but then asked the first site again, now with the payment. That site could
use the payment at the shop, and the buyer had paid for nothing. `createZenonFetch` now takes the
payment directly to the shop, also without the `Authorization` for the first site. `onlyOwnOffers` for the
official `fetch` wrapper refuses such an offer. The programs that ask one fixed shop were not affected. A
[test](../test/redirected-offers.test.mjs) plays such a site.

**Unusual offers.** We tried 20 offers with descriptions in other alphabets, emoji and markup, with
addresses that contain spaces, codes and 3000 letters, and with very large amounts. A limit for 24 hours
failed for amounts above 2^63, which is only nine units of a token with 18 decimals. It now works for every
amount. The shops in [Go](GO_X402_SERVER.md) and [Python](PYTHON_X402_SERVER.md) also sell with such texts,
and their tests now use them. If a shop makes an offer that the wallet cannot pay, for example with a
description of more than 4096 letters, the error now says why.

**A copy of a shop no longer deletes the record of a payment.** Several copies of a shop can share the
records of its payments. If the same payment reached two of them within a few milliseconds, one could
write an empty record over the first one of the other, although it only wanted to look. The payment was on
the network by then, and all copies refused it for ever. We made this moment longer on purpose: before, 3
of 56 payments got lost, and now none. A test on a slow computer failed with
`journal_record_not_found` and led to this. Copies now only read a record that is there.

**A wallet may start with "replace".** The example settings say `replace with a disposable testnet
mnemonic`, and the wallet refused every mnemonic that starts with this word, as if nobody had filled it
in. But "replace" is one of the 2048 words of a wallet, so one wallet of 2048 could never pay. A test that
makes a new wallet each time found this by chance.

**A shop says why it cannot sell.** If its disk was full, its node did not answer or the testnet had been
reset, a shop refused every payment without a word to its owner. The facilitator now
[reports](OFFICIAL_X402_SERVER.md#if-payments-fail) such a problem, at most once in ten minutes.

**A shop can run for a long time.** Ten buyers bought 200 times each at the example shop on a synthetic
node, in seven minutes. Every purchase was paid once. After the first minutes, the memory of the shop and
of a buyer no longer grew. The shop keeps about 6 KB in three small files for each payment.

**A request ends when its program says so.** A `fetch` with a `signal` went on until its payment was
signed, which can take a while without fused QSR. It now ends at once, also while it waits three seconds
to send the payment again. The next request to the same address uses the payment that was on its way.

**A strange shop costs no more than one payment.** A review of the code listed faults, and we tried each of
them. A buyer of credits kept whatever the seller called a credit, and it then failed for ever. A seller who
said of each new credit that it is already used up got the whole limit of the day with one request. A receipt
that said nothing, such as `null`, left its payment open, and the next purchase had to wait. With the official
`fetch` wrapper, an unreadable receipt even cost the reply that was already paid. Now the wallet asks the
network about such a payment, only a credit that works is kept, and a new one counts as unused. A
[test](../test/strange-shops.test.mjs) lets thousands of shops answer something strange at random. None of
them gets a second payment, and an offer that nobody can read is refused with a sentence.

**A strange node costs nothing.** We let the node answer something strange at random while payments were
checked, sent and signed, thousands of times. No payment counted that the network did not have, and every
good one stayed good. Two faults showed up. A strange answer about waiting blocks was called an invalid
payment, so the buyer heard that it was to blame, and the seller heard nothing. And the test wallet could
not receive coins from a node that leaves out the prices for Plasma. A
[test](../test/strange-nodes.test.mjs) repeats a short trial.

**A power cut costs no sale.** The run command of the prepaid provider notes which payment it serves. If the
power failed in this moment, the file could stay empty, and the paid sale did not open again. The buyer had
the same weakness with its copy of the offer. Both files are now complete or not there. The words of a new
wallet are on the disk before its address is shown.

**A used payment counts again only on Zenon.** A shop that keeps its replies lets a buyer send the same
payment again. Other networks use the same name, `duplicate_settlement`, for a payment that comes twice. In
a shop that also takes Solana, such a payment would have counted as a new one.

**One bad answer does not end a shop.** If the program of a seller gave a reply without a status, or with a
header that nobody can send, the whole server ended. The facilitator command had the same weakness while it
listed what it supports. Both now answer with 500 and go on.

**Everything may break at once.** Four buyers bought at a shop while answers of the node got lost,
connections ended in the middle, momentums came late, the node forgot payments that no momentum had yet,
and all programs were killed again and again. In 368 purchases with 401 kills, every buyer paid exactly
once for what it wanted. On a bad line without any kills, the version of the day before completed 1 and
11 of 20 purchases, and this one all of them. A [test](../test/everything-at-once.test.mjs) repeats a
short trial.

**A prepaid sale goes on by itself.** If one answer of the node got lost after the payment had reached the
provider, the provider refused this payment until somebody started it again. It said nothing about that.
If a buyer connected while the provider was starting again, the provider ended without a message. And
nobody noticed if the command behind it had ended. It now continues by itself in each of these cases, also
with a payment that got lost before the network. We lost each answer of a sale once, in two ways. Before,
4 of 28 sales with a loss after the payment were completed. Now all 92 sales with a loss were. The sale
also starts once more if another program takes its port in the moment before the provider opens it.

**Several programs can use one wallet.** If two of them signed at the same moment, the network took
one payment, and the other program failed. This happens when an AI agent has two sessions. Programs
in the same folder now take turns. If something else uses the wallet, for example an app, a program
waits for its momentum, and it pays anew if its own payment came too late. In a
[test](../test/shared-wallet.test.mjs), three programs buy two things each.

**A buyer with the official `fetch` wrapper checks the address too.** The wrapper pays for an offer
of another shop as well, and the seller could then use the payment there. The program on the
[page for buyers](OFFICIAL_X402_CLIENT.md#with-the-official-x402-client) now refuses such offers.

**The buyer and the observer can read the public testnet node.** Their HTTPS
reader accepted only replies with a declared length. The node sends chunked
replies, so every read failed. The reader now accepts both kinds of framing with
the same size limit. Four read-only calls passed on the real node.

**The official x402 client can pay the provider with `fetch`.** Before, only the
buyer of this project could connect. The HTTPS listener dropped clients without
ALPN, such as Node's `https` module, and answered `fetch` with 503. It now serves
[ordinary HTTP/1.1 clients](ISSUED_PROVIDER_OPERATOR_CLI.md#which-clients-can-connect).
The reply to a settled payment now carries the official `PAYMENT-RESPONSE`, which
the client expects and the provider used to keep for itself. The native test
covers the challenge, the payment, its receipt and a metered request. A small
[Zenon scheme](UPSTREAM_X402.md#proposed-package-api) now connects the wallet
of this repository to the official client. Its test signs a real block and pays
the provider command on a synthetic node.

**The guides work with npm 12.** The newest npm no longer takes packages from GitHub by itself. Everybody who had
followed its advice to update got `EALLOWGIT` from the first command of each guide. The commands now
[allow it](X402_SUPPORT.md#the-parts-of-the-package) for this one package.

**A shop runs on a server.** The guides ended with a shop in a terminal. [A new page](SHOP_ON_A_SERVER.md) runs it in
containers or as a service of Linux, with a certificate from Caddy, and GitHub does the same after every change. The
facilitator only listened on 127.0.0.1, so a shop in Python or Go in another container could not reach it. It now has a
setting for that.

**The limits of an agent's wallet hold everywhere.** A program that speaks MCP starts its tools where it likes. The
[wallet for agents](AGENT_WALLET.md) and the [proxy for MCP clients](PAID_MCP_TOOLS.md#let-any-mcp-client-pay) kept their
payments in that folder, so an agent that worked in another folder could spend the limit of the day once more. Both now
always use their own folder. If you have saved one of them before, add the line with `process.chdir`.

**A buyer waits for a shop that starts again.** Behind a proxy, a shop that is away does not mean a lost connection. The
proxy answers with 502, and a program that had just paid gave up with it. It now sends the same payment again for up to a
minute. A request with [credits](CREDITS.md) had the same problem: whoever repeated it could pay for it twice. It is now
repeated as the same request, which counts once.

**A person who opens a paid address in a browser sees what it is.** The page of the official packages had no price and
no way to pay in ZNN. In Python and Go it even asked for a wallet of Ethereum. Shops now have
[a page of their own](OFFICIAL_X402_SERVER.md#settings), and the guides for the other languages say where to put one.

**The paying proxy refuses browsers.** Whoever knows [its address](OFFICIAL_X402_CLIENT.md#from-other-languages) can spend up
to the limits. Somebody who opened a paid page through it in a browser would have shown this address to the page.

**Shops and buyers run with Bun and Deno.** Bun already ran them, but nobody had tried it. With Deno, every program ended with
advice about its network settings, because the check of these settings did not take the environment of Deno.
[Both](X402_SUPPORT.md#with-bun-or-deno) now run the tests that start programs, after every change. The page also says
what a shop on `Bun.serve` needs, so that its buyers get what they have paid for.

**A shop can be tried without coins.** The only way to try one was the public testnet, with a wallet, a faucet with a check
for people, and ten seconds for each payment. A test of somebody's own shop could not do that at all.
[A practice network](PRACTICE_NETWORK.md) now runs on one computer, with a wallet that has coins and with the rules of the
real network. It is the network that the tests of this repository have used all along.

**MCP tools can be sold from a server.** The guide only had a tool that runs on the computer of the agent, whose owner can
change it. [A new program](PAID_MCP_TOOLS.md#sell-it-from-your-server) sells the tool over HTTP and keeps its replies, and
the agent and the proxy of that page also buy at an address.

**An agent that gives up does not pay twice.** MCP clients stop waiting after some time, often a minute. The
[wallet for agents](AGENT_WALLET.md) and the [proxy](PAID_MCP_TOOLS.md#let-any-mcp-client-pay) then finished the payment, and
the reply went to nobody. The next call paid again. Now it uses the first payment. If you have saved one of these
programs before, copy it once more.

**An agent in a container can pay.** The [paying proxy](OFFICIAL_X402_CLIENT.md#from-another-container) only listened on
127.0.0.1, so a program in another container could not reach it. It now has a setting for that, and the guide has the
container for it.

**An agent pays once for many calls of a tool.** Each call of a paid MCP tool waited ten seconds for its payment. With
[two new programs](PAID_MCP_TOOLS.md#many-calls-for-one-payment), a server sells 100 calls at once with
[credits](CREDITS.md), and any MCP client can buy them. Only the first call waits.

**A Flask shop on a server.** With its usual settings, gunicorn answers nobody else while one buyer waits for the network,
and after 30 seconds it ends the request of somebody who has paid. The page for Python has [the command that
works](PYTHON_X402_SERVER.md#flask-on-a-server).

**Several programs share a credit.** Two programs that started at the same moment with the same file of
[credits](CREDITS.md) each bought one, and one of them could end with an error about the file. MCP clients start a program
for each session, so this was easy to meet. They now take turns, and one of them buys for all.

**A buyer or a shop fits into one file.** The proof of work ran in a thread that needed a file of its own, so a program from
a bundler ended at its first payment. The thread now has its program inside, and Bun can make
[one program](X402_SUPPORT.md#in-one-file) of a wallet that runs without Node.js.

**Only one program has the turn.** Programs with one wallet take turns with a file. If one of them crashed in its turn,
two others could take it at the same moment, and on Windows a program could end with an error when another one gave
its turn back. Neither could pay twice for one purchase, but a payment could be in vain. The file now changes hands safely, and [a
test](../test/turn-file.test.mjs) lets eight programs fight for it while three of them crash.

**Buyers and shops work behind the proxy of a network.** Companies and the places where agents run often let programs out
only through a proxy. Node.js uses it for `fetch` with `NODE_USE_ENV_PROXY=1`, but the connection to the Zenon node went around
it. It [now uses it too](OFFICIAL_X402_CLIENT.md#in-your-own-program), and a program that needs the setting says so.

**No answer of a fast node gets lost.** If a node is close by, its answer can arrive before the system says that the question
was sent. Such an answer was lost, and the program waited ten seconds for it and then gave up. This happened with a node
on the same computer, a connection with TLS and Windows. [A test](../test/early-answers.test.mjs) now has every answer come early.

**An agent's wallet can be locked into its folder.** With its permissions, Node.js forbids a program to read other files or to
start programs. The wallet did not work that way, because it needed other threads and `fsync`. It now does without them
there, and [the guide](AGENT_WALLET.md#lock-it-into-its-folder) has the command.

**A shop runs on Cloudflare Workers.** The scheme for sellers already worked there, but nobody had tried it, and the page for
browsers did not. [The guide](OFFICIAL_X402_SERVER.md#on-cloudflare-workers) now has such a shop. Its facilitator runs
on another computer, so `src/facilitator-cli.js` can ask for a token.

**Shops in Python and Go and on Cloudflare keep their replies.** A buyer whose connection broke after the payment got the
reply again from a shop in JavaScript, but not from the others: their facilitator refuses a used payment. It can now
[accept it again](OFFICIAL_X402_SERVER.md#several-servers), and each of these pages has the code that keeps the replies.

**A paid reply can come in parts.** The official middlewares for Express and Hono keep a reply until it is complete. So the
buyer of a text from an AI model waited for its end, and a file of 300 MB took 2 GB of memory in the shop. The guide has
[a route that sends each part at once](OFFICIAL_X402_SERVER.md#replies-in-parts), and `createListener` for plain Node takes
streams. The page for Python has [one for FastAPI](PYTHON_X402_SERVER.md#replies-in-parts).

**A reply in parts is kept too.** `PaidReplies` and [credits](CREDITS.md#answers-that-come-in-parts) only knew replies that are
complete. They now send each part on at once and keep the whole. A buyer whose connection broke gets the answer again,
and the model does not have to write it twice.

**A broken reply costs a buyer of credits only one request.** The seller gives a lost reply again for nothing, but only to
the same request. A program whose reply had broken off asked again with a new id, and so it used up two. The same happened
after an error of the seller. The buyer now [remembers such a request](CREDITS.md#how-it-works) and repeats it.

**A wallet with a long history stays fast.** A program that bought credits read the whole list of its purchases each time.
After 100,000 purchases, that took 0.8 seconds and more than one gigabyte of memory, and a list above half a gigabyte
would have stopped it. The wallet now reads this list in small pieces from its end.

**A wrong clock holds nobody up.** No payment depends on the time of a computer. But after somebody had corrected a clock
that was one hour fast, a wallet with an unfinished payment waited for this hour, without a word. It now goes on at
once. And if a certificate does not fit the date of the computer, the commands say so. For the node they only said that
it did not answer.

**The commands say why they cannot connect.** They now name an address that does not exist, a computer without
internet, a certificate for another name, and a node or shop that is not running.

**Every usual bundler makes one file of a buyer or a shop.** esbuild, webpack, Vite and Rollup stopped at a package for encrypted
key files, which nothing here uses. The page about the state of the support has [the settings](X402_SUPPORT.md#in-one-file)
that leave it out.

**A buyer notices a broken reply on the practice network too.** The HTTPS that the practice network adds to a shop
hid the end of a connection. If the shop stopped in the middle of a reply, the buyer waited for ever. If the buyer left, the shop went on
with its work. Now each side learns it.

**The trial on the public testnet has two more ways.** It also [pays](PUBLIC_TESTNET_PAYMENT.md#pay-in-every-other-way) once for
two calls of an MCP tool from a server, and for a reply in parts. So far, both ran only on the synthetic node.

**Many buyers can pay at the same moment.** A payment kept one of 16 connections to the node until its momentum came. If 250
buyers paid at once, the last one waited two and a half minutes, and nobody else got an answer meanwhile. A payment that only
waits now gives its place to the next one. In the same trial, everybody had their reply after six seconds. Both ran on the
practice network with a disk that answers in a millisecond; on a laptop whose disk needs ten, 100 buyers waited 18 seconds
instead of 64. A facilitator for [the shops of several people](OFFICIAL_X402_SERVER.md#several-servers) takes a token for each of them.

**A wallet can pay for several things at the same time.** An account makes one payment in each momentum. With
`ZENON_ACCOUNTS=4`, [four accounts of the wallet](OFFICIAL_X402_CLIENT.md#pay-at-the-same-time) pay at once. They share the limits, and a
payment without an outcome still stays with the account that made it. `examples/wallet.mjs share` gives them coins.

**A price may change.** If a shop changed its price between the offer and the payment, the buyer got an error, although
the next try would have worked. It now takes the new offer once, within its limits. A seller who asks for another
payment on purpose can use only one of them. A new test with [thousands of cheating sellers](../test/random-sellers.test.mjs)
checks that no call costs more than one payment. The page for sellers shows [prices that depend on the request or follow a
rate](OFFICIAL_X402_SERVER.md#changing-prices).

**A shop can give money back.** `examples/wallet.mjs refund <transaction>` [sends a payment back](OFFICIAL_X402_SERVER.md#give-money-back) to its
buyer. The refund names the payment on the network, so nobody gets the same money back twice.

**Sellers of credits may cheat too.** The test with [thousands of cheating sellers](../test/random-sellers.test.mjs) now also has
sellers of credits, whose credits can be good for nothing. It found one who got two payments for a call: a program had stopped
before it had a credit, and after its restart the seller said that nothing was left of the one that it had just sold. The
program now believes that only if it has used the payment of an earlier start. The trial on the public testnet also lets [two accounts pay at the same time](PUBLIC_TESTNET_PAYMENT.md#pay-in-every-other-way) and gives one payment back. So
far, both ran only on the synthetic node.

**Buyers may cheat as they like.** Two more tests turn the last ones around. In [the first](../test/random-buyers.test.mjs), buyers show a
payment to two copies of a shop at once, for other things and with parts of other payments, or sign two payments for one place in
their account. In [the second](../test/random-credits.test.mjs), they use credits with other keys, old requests and changed ones, while the
work of the shop fails now and then. Long runs of both found nothing. If one of the protections is taken away, they
notice it at once. The same buyers also cheat the shops with [Flask, FastAPI](../test/official-python.test.mjs) and
[Go](../test/official-go.test.mjs), in vain. There they also write a payment in ways that two programs could read differently, for
example with a name twice or in capitals, and they try shops that keep their replies and accept a used payment again.

**Shops in Python and Go can change their prices too.** Both pages show a price that depends on the request, and how a price in dollars
follows its rate, both with a test: for [Python](PYTHON_X402_SERVER.md#changing-prices) and for [Go](GO_X402_SERVER.md#changing-prices). The
[list of what works](X402_SUPPORT.md) now also has prices, refunds and wallets with several accounts.

**Both lists show refunds.** A shop that had given money back still counted it as earned. Its [list of
sales](OFFICIAL_X402_SERVER.md#give-money-back) and the [purchases of the buyer](OFFICIAL_X402_CLIENT.md#what-your-program-has-bought) now have the
refund next to the payment, and their sums say how much went back.

**The first hour of a new seller.** I followed the page for sellers like somebody who sees it for the first time, and got stuck four
times. The page now says [how the shop starts](OFFICIAL_X402_SERVER.md#in-your-own-server) and how to buy from it without coins.
Missing settings, a missing address for the money and a shop that does not know about its HTTPS now get a sentence that says what
to do. A test follows the page from its first line to the first sale.

**A momentum at the wrong moment stops no transfer.** `examples/wallet.mjs` makes several blocks one after the other. If a momentum came
exactly while it prepared one, a wallet with fused QSR sometimes stopped with "not enough plasma on account", because the node counts
the Plasma for the momentum that a block names. It now makes this block again. A payment never had this problem.

**Every way to sell or buy can be tried without coins.** The pages for [Python](PYTHON_X402_SERVER.md#try-it-without-coins),
[Go](GO_X402_SERVER.md#try-it-without-coins), [the wallet of an AI agent](AGENT_WALLET.md#try-it-without-coins), [paid tools](PAID_MCP_TOOLS.md)
and [agents that pay agents](PAID_AGENTS.md#try-it-without-coins) now have the lines for the practice network. Following them in an
empty folder also showed two mistakes. The shop in Go did not build with the commands of its page, because `go get` left out some
packages. And the wallet of an agent only said "fetch failed" where it now gives the reason, with the new `explainFailure`.

**The remaining pages without coins.** [Credits](CREDITS.md), [Next.js](OFFICIAL_X402_SERVER.md#with-nextjs) and the
[proxy for other languages](OFFICIAL_X402_CLIENT.md#from-other-languages) also say how to try them on a practice network, and so does the
part about [Cloudflare Workers](OFFICIAL_X402_SERVER.md#on-cloudflare-workers). The part about Next.js did not say where the settings
belong, and the one about USDC gave no version for its package. A test now compares the packages that the programs of a guide use with
those that it installs. A command that gets an offer for another address stops with one sentence and no longer with a stack trace.

**A shop in Go waits for its facilitator.** After a new start of a server, the shop can be there before its facilitator. The one in
JavaScript and the one in Python ask again with the next request. The one in Go asked only once, and then made offers without the network
that no wallet could pay, until somebody started it again. `WaitFor` in [`zenon.go`](GO_X402_SERVER.md) now lets it wait. If you have
such a shop, copy this file again and put `WaitFor` around the facilitator in `main.go`.

**The guides for agents install `zod` 4.** Version 3 has a [known problem](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5): large lists can
use up the memory of a program. The package for MCP checks each message with the `zod` of your project, also those of strangers. If you
followed [the wallet of an agent](AGENT_WALLET.md) or [paid tools](PAID_MCP_TOOLS.md), run `npm install zod@4`. The programs stay the same.

**A limit for 24 hours counts every payment.** A wallet wrote down what it spent only if it had such a limit. So a program without one could
spend money that another program in the same folder did not see, and whoever set the limit later began at zero. Now each payment counts.
What an older version has spent without a limit for 24 hours is still missing on the first day.

**How to get a new version.** [This part](SHOP_ON_A_SERVER.md#a-new-version-of-this-package) has the command, and says what stays.

**Files of another user.** Somebody who once starts a program with `sudo` or in a container gets files that the next start may not write.
The commands then stopped with a stack trace. They now name the file and say what helps. Nothing is paid in this state, and a payment that a
shop could not write down goes on as soon as it can.

**The proxies for MCP clients say why a call fails.** A client that [cannot pay](PAID_MCP_TOOLS.md#let-any-mcp-client-pay) got a code such as
`insufficient_payer_balance` or "fetch failed" from its proxy. The model behind it now gets a sentence. The page also has the commands that
start both servers.

**The prepaid provider without coins.** [Its page](PREPAID_PROVIDER.md#try-it-without-coins) has the lines to be both the provider and the buyer
on a practice network, and a test follows them.

**A slow network keeps a buyer only once.** If no momentum has come when the time of the offer is over, the official servers for JavaScript,
Python and Go ask the facilitator once more. So a buyer waited for 120 seconds instead of the 60 of the offer, and a proxy such as
nginx or gunicorn could end the request before. The facilitator now gives this second question the same answer at once. The buyer then
sends the same payment again, as before. If the facilitator of your shop runs on its own, it needs the new version.

**The prepaid provider is ready for newer official servers.** Version 2.35.0 of `@x402/core` asks once more at once after a pending payment. The
provider took that for a second try that nobody had allowed, and answered 503. It now gives the same answer again without doing anything
for it. This repository itself still uses 2.23.0, which does not ask twice.

**Python and Go with a facilitator on another computer.** A facilitator that more than one computer can reach should have a
[token](OFFICIAL_X402_SERVER.md#several-servers). Only the page for JavaScript said how a shop sends it. The pages for
[Python](PYTHON_X402_SERVER.md#a-facilitator-on-another-computer) and [Go](GO_X402_SERVER.md#a-facilitator-on-another-computer) now have the
lines too.

**A shop in Go in a container.** The page about servers named Go in a title, but had only the file for Python. It now has
[one for Go](SHOP_ON_A_SERVER.md#a-shop-in-python-or-go), and a test sells with it through Caddy.

**Kept replies in containers of Python and Go.** The shops of these pages run without rights, and their images had no folder that they may
write. A shop in Python that keeps its replies did not start there. The one in Go started, took the payment and answered `reply_not_kept`.
Now [the images](SHOP_ON_A_SERVER.md#a-shop-in-python-or-go) have this folder, the page has the lines for its volume, and a shop in Go that
cannot write its replies does not start. If you have such a shop, copy `replies.go` again.

**After a refund, a payment is good for nothing any more.** A shop that keeps its replies accepts a used payment again, for buyers who have
lost the reply. It did so also for a payment that it had [sent back](OFFICIAL_X402_SERVER.md#give-money-back). And a [credit](CREDITS.md) kept
its requests after the refund. Now the command for refunds ends both. The words of the wallet do not belong on a server, so
[the same command](SHOP_ON_A_SERVER.md#if-you-give-money-back) finds the refund there without them.

**Refunds for wallets with several accounts.** Money goes back to the account that has paid. `examples/wallet.mjs` looked only at the first one,
and `share` received the money without a word, so [the list of purchases](OFFICIAL_X402_CLIENT.md#what-your-program-has-bought) did not
show it. Both now note it, and with `ZENON_ACCOUNTS` the command shows every account that pays.

**Kept replies next to USDC.** The programs that [keep their replies](OFFICIAL_X402_SERVER.md#settings) read the hash of a Zenon block out of each
payment. In a shop that also takes [USDC](OFFICIAL_X402_SERVER.md#next-to-usdc), every buyer with USDC therefore got the status 500 and paid
nothing. `paymentIdOf` from `zenon-x402-poc/exact/server` now gives the id of a payment in ZNN and null for another one, and `PaidReplies`
takes both. The pages for [Python](PYTHON_X402_SERVER.md#keep-your-replies) and [Go](GO_X402_SERVER.md#keep-your-replies) have the same in
`replies.py` and `replies.go`. All of them ask the official packages which network a payment is for, so nobody can hide a used one.

**A shop whose work fails after a payment.** A shop that keeps its replies runs the work again if it failed, for the same payment. Our buyers did not
use that: they took the status 500 for an outcome, and the next request paid a second time. Now
[the next request](OFFICIAL_X402_CLIENT.md#in-your-own-program) uses the same payment. In Go, `KeepReplies` had no way to say that the work failed, so an error
was kept as the reply for ever. The function for the work [now returns an error too](GO_X402_SERVER.md#keep-your-replies). If you have such a shop, copy
`replies.go` again and add `, nil` to what the work returns.

**A paid tool that fails.** An agent paid again if a [tool](PAID_MCP_TOOLS.md) had failed after its payment. `onceMoreAfterFailure` from
`zenon-x402-poc/offers` lets the next call use the same payment, once. Both programs of the page have this line. If you use them, add it.

**A shop sees what it has not delivered.** The list of sales showed every payment, also one for which the work of the shop had failed.
[`examples/sales.mjs undelivered`](OFFICIAL_X402_SERVER.md#what-you-have-not-delivered) lists the payments without a kept reply and without a credit, so that
the seller can look at them or give the money back. It also reads the replies of a shop in Python or Go. The [draft of the specification](SCHEME_EXACT_ZENON.md#lost-replies) now says when a client
sends a payment again after an error of the server.

**A seller can check a shop without coins.** A shop in Python or Go says nothing if its price, its token, the address for the money or its network
is wrong. Buyers only leave. [`examples/check-shop.mjs`](OFFICIAL_X402_SERVER.md#check-your-shop) looks at a shop in any language as a buyer does, and
sends one payment that can never succeed, to see whether the facilitator and its Zenon node answer. The tests now check every shop of our guides
with it. The draft of the specification says that a field that nobody knows, such as `splits`, has to be refused. Our programs did that already.

**An agent that has paid gets its report, or an error.** If the work of a selling agent failed after a payment, its task ended. The buying agent of
[our guide](PAID_AGENTS.md) printed `undefined` and stopped as if all was well, and its next start paid again. Now the task stays open, and the same
payment is good for another try. If a seller does not do that, the buyer stops with an error that names the task.

**A payment stays good after a new price.** Somebody had paid and got no reply, and then the seller changed the price. The official server compares a
payment only with its offers of now. So the buyer paid once more, or could never buy at this address again, and the list of the seller did not show the
payment. Now [`acceptOldPrices`](OFFICIAL_X402_SERVER.md#changing-prices) lets a shop take a payment that it has sent to the network itself, and
`createZenonFetch` sends it again. A payment that never reached the network has to fit the offers of now. A refund frees the wallet too, and
[the list of what is not delivered](OFFICIAL_X402_SERVER.md#what-you-have-not-delivered) shows a payment that the shop has sent and never seen again. The
guides for [Python](PYTHON_X402_SERVER.md#changing-prices) and [Go](GO_X402_SERVER.md#changing-prices) have a function for the price of a route that does the
same for a payment that has bought there before.

**An agent that stops after its payment does not pay again.** The buying agent of [our guide](PAID_AGENTS.md#the-agent-that-buys) began a new task at each start.
If it stopped after a payment, the next start waited for ninety seconds and paid once more. The payment names its task, so the program now goes on with
that one.

**The official client also sends a payment for an earlier price.** It can only pay for the offer of now. With
[`onlyOwnOffers(fetch, wallet)`](OFFICIAL_X402_CLIENT.md#with-the-official-x402-client) around its `fetch`, a payment that the network has already goes to
the seller first, as with `createZenonFetch`.

**The check for sellers also takes MCP tools.** Agents pay only if the offer of a tool names its server. A seller who had written another address into the
program heard nothing of it. [`check-shop.mjs`](PAID_MCP_TOOLS.md#sell-it-from-your-server) now looks at a tool as an agent does.

**Commands on Windows end with their own sentence.** Node.js on Windows stops with an error of its own if a program ends in the same moment as a `fetch`.
A person there saw our sentence and then this error, and a script got another exit status than 1. The commands now wait for a tenth of a second there.

**A limit for every visitor.** The guide said that a public shop should limit the requests of each visitor, but not how. It has [a whole site for
nginx](OFFICIAL_X402_SERVER.md#many-requests) now, and a test puts it in front of a shop. If such a limit stops a paid request, `createZenonFetch` waits a
little and sends the same payment again. Before, the program got the status 429 and had to ask again itself.

**A buyer sees what a seller owes.** The list of purchases said `paid`, also if the work of the seller had failed or the reply had broken off. It now
[says so](OFFICIAL_X402_CLIENT.md#what-your-program-has-bought) and has the sum of these payments. `readPurchases()` has `isOwed` for them, until the reply
arrives or the money comes back.

**Four faults that a second look at these changes found.** Each has a test now. Money that came back frees the address in a wallet with several accounts
too, whichever account had paid. Before, only the first account noticed it. A request that ends does not wait until the wallet has looked for an earlier
payment. If two copies of a shop get the same payment at the same moment, the refusal in one of them does not remove what the other one has noted for
[`acceptOldPrices`](OFFICIAL_X402_SERVER.md#changing-prices). And the check for sellers finds the tool of an MCP server that gives its list in pages.

**Another account pays if the first one has no coins.** In a wallet with several accounts, one of them can still have a payment for an address that is good
for nothing any more, for example after a reset of the public testnet. If this account had no coins for a new payment, the call failed, although another
account had some. Now the others are asked too.

**Programs in containers do not mistake each other.** Programs that share a wallet or a credit take turns with a small file, which has the number of its
process. The program of a container often gets the same number after a restart. If it had been stopped in the middle of a payment, it then waited up to
ninety seconds for itself. And if two containers had the same name, for example the one of their host, a program in one could take the turn away from a
program in the other one that was still at work. The file now also says when the process started, as Linux counts it, and to which container its number
belongs. [A test with real containers](../test/turn-file.test.mjs) kills them and starts them again, with Node.js, Bun and Deno. A container to
which you have given a name can still wait after a restart, because another one could have the same name.

**A slow seller does not hold up the other purchases.** An account signs its next payment when the one before has an outcome. If a seller had the money and
worked for a long time for its reply, the wallet could not pay anybody else for up to ninety seconds, and neither could a program that had stopped after a
payment and started again. After twenty seconds, the wallet now asks its node whether the network has that payment, and goes on if it does.

**Two programs can ask for different things at the same address.** A wallet knows a payment by its address. If a program was still waiting for its reply, and
another one with the same wallet asked for something else at the same address, as the sessions of an agent do with a service for AI, the second one took
the payment of the first for one that nobody needs any more. The seller then answered one of them with 409. A payment now has a file next to it as long as a
request uses it, and the other program waits and pays for itself. If the first program ends in the middle, the next one goes on with its payment at once.

**Each wallet of a program has its own payments.** The same happened inside of one program if it opened a wallet for each request that it got, as a route of
Next.js can do. Each wallet now uses only its own payments, and leaves them to the next one with `close()`, or when the program ends. With the official client
and `onlyOwnOffers`, a paid request that gets no reply at all leaves its payment to the next one at once. Before, the same program waited for up to ninety seconds.

**An agent can call a paid tool again at once.** If an agent gave up a call while the network had its payment, the official MCP client told nobody. The next call
through the same program waited for more than a minute until the wallet took the payment for free, and many agents give up before that. With
[`leaveUnanswered`](PAID_MCP_TOOLS.md) around the MCP client, the next call uses the payment at once. Both programs of the guide have it.

**A lost reply does not get in the way of the next question.** If a reply got lost and a program then asked for something else at the same address, the wallet sent the payment
of the lost one. A seller who keeps the replies answered with 409, because this payment belongs to the first question, and only the next try paid. `createZenonFetch` now
pays for its own question in the same call. A call still costs one new payment at most. A new test also lets four programs with one wallet ask at the same two addresses while
they are killed again and again: each gets its own answers, and nothing is paid twice.

**The draft for x402 names the new general method.** x402 got a method for every network in which the buyer sends the transfer itself and then proves it. The
[draft for Zenon](SCHEME_EXACT_ZENON.md#open-questions) now says why it uses a block that the facilitator sends, and what Zenon would need for the other method.

**An offer that is too large has a sentence.** The specification of x402 now names limits for the header with the offer, which grows with the examples of
extensions such as Bazaar. Above the first one, some buyers cannot read an offer, and [the check for sellers](OFFICIAL_X402_SERVER.md#check-your-shop) says so. Above
the second one, a buyer with Node.js only got `fetch failed`, and now gets the reason.

**The output of a program belongs to the program.** The SDK of Zenon wrote four lines about every connection, more about each proof of work and one about each block that
it sent. Of the ten lines that a buyer printed for two purchases, eight were from the SDK, and in an MCP server such a line breaks the protocol. Wallets and facilitators now turn these
lines off. The warnings of the SDK stay. If you use the SDK in the same program yourself, it writes only its warnings there too.

**The first page starts with a purchase.** It began with the words of the acceptance runs, and its demo showed made-up data. It now says what x402 is, and
[one command](../README.md#see-it-in-one-minute) shows a whole purchase in a few seconds, without coins and with real signatures. A limit of a wallet also speaks of coins now: "The price
is 1 ZNN, but one payment may cost at most 0.01 ZNN" in the place of the smallest units.

**A closed wallet lets go of its files.** `close()` left the payments of a wallet to the next one, but the file with its limits stayed open until the program ended, and
Windows does not remove such a file. `close()` closes it too now. Whoever uses the wallet again opens it again, also in the middle of a payment.

**Settings for Claude Desktop and Cursor.** The page for [agents](AGENT_WALLET.md#connect-it-to-the-agent) had a command for Claude Code only, and left the whole paths to the reader. One line
prints the settings for programs with a settings file now, with the path of Node.js, which such programs often do not find.

**Nobody gets the price of before with a trick.** [`acceptOldPrices`](OFFICIAL_X402_SERVER.md#changing-prices) lets a shop take a payment for an earlier price if it has given that payment to
its facilitator before. A random buyer in our tests found a way around that. It held back a payment for the low price, and after the price had risen, it showed this payment at two addresses
at once. While the shop tried it at the wrong one, the right one took it for a payment that was on its way. A copy of the payment for another thing, and a facilitator that was away, opened
the same door. A shop now notes a payment only for its own address and with all that it says, until the facilitator has checked it. This was possible from 29 to 30 December.

**The page for people says what x402 is.** Somebody who opened a paid address in a browser read that programs can pay "with x402", and nothing more about it. The word leads to
[the first page](../README.md) now, unless the shop takes only coins of other networks.

**A payment that goes back is closed before the money goes.** [The command for a refund](OFFICIAL_X402_SERVER.md#give-money-back) sent the money first, waited for the network, and only then told
the shop. In a test with 10 seconds for this wait, the buyer got 162 more answers for the credit whose money was on its way. The payment and its credit are now good for nothing before
the money goes, and the buyer gets none. A command that is stopped in between is started again: the money still goes only once, and until then the list of what the shop has not delivered shows the
payment. On [a server without the wallet](SHOP_ON_A_SERVER.md#if-you-give-money-back), the command comes first now.

**A shop gets its money almost three times as fast.** On Zenon, [a wallet has to receive each transfer](PUBLIC_TESTNET_PAYMENT.md#your-test-wallet) with a block of its own. For each of them, our wallet
opened two connections and asked the node who it is and whether it is up to date. All blocks share one connection now, and the proof of work for the next block begins while the node takes the
last one. With a node as far away as the public one, 40 sales took 159 seconds before and 59 now. If the connection ends, the wallet goes on with another one. A test ends it at every single
question, and no transfer is lost or sent twice.

**`share` gives the coins only once.** [This command](OFFICIAL_X402_CLIENT.md#pay-at-the-same-time) gives other accounts of a wallet the coins that they lack. If somebody stopped it and started it again at once, the
network did not show the first transfers yet, and each account got the coins twice. They stay in the wallet, but the first account had less than expected. The command now waits until the network
has everything that the account has sent.

**A fast clock does not lock a wallet.** The [limit for 24 hours](OFFICIAL_X402_CLIENT.md#in-your-own-program) counts a payment until a day after it. If the clock of the computer was thirty days fast at that moment and
somebody corrected it, the payment counted for thirty-one days, and the wallet refused to pay although it had spent nothing for weeks. It now counts for one day after the correction at most.

**Buyers go on if a shop has lost its files.** A buyer whose reply got lost shows its payment again. If the shop had lost its files meanwhile, it refused that payment, and the buyer showed it
again with each request, for ever. It now hears that once, and the request after that pays anew. With [credits](CREDITS.md#how-it-works), each request got 401. The buyer now shows its payment once more, and a seller
who still knows that opens the credit again for nothing. [The page for a shop on a server](SHOP_ON_A_SERVER.md#what-to-keep) was wrong about two of the files, and says now what is lost with each of them.

**Purchases while the disks break.** [A test](../test/broken-disk.test.mjs) lets the disks of a shop and of a buyer fail at random: they are full, the system opens no more files, or a write ends in the
middle. In long games, buyers saw more than 800 failed requests. No purchase cost more than one payment, and the shop never ended. When the disks worked again, each purchase ended, after 75 seconds at most. If a program may not open any more files, our commands and the
facilitator say that now. Before, they showed `EMFILE` with a path, or `journal_read_failed`.

**The trial of all ways says why one of them failed.** On 30 December, [one of them](PUBLIC_TESTNET_PAYMENT.md#pay-in-every-other-way) failed once in our checks on Windows. The buyer had paid, and its program ended without its answer. The trial
showed a warning of Node.js in place of a reason. It now shows the exit status of such a program and its last line. The cause is not known: 1,440 more purchases on Windows and 48 more trials there all worked.

**One broken file does not hide the other sales.** If the file of one payment was broken, [the list of sales](OFFICIAL_X402_SERVER.md#what-you-have-sold) and the one of what is not delivered ended with an error of JSON, and showed
nothing at all. They now show all others and name the payment that they cannot read. If a database is broken, or the file of a [credit](CREDITS.md#how-it-works), our commands say which file it is and what to do. Before,
they said `file is not a database`, or `Unexpected token`.

**A cheap request does not pay for an expensive one at the same address.** Since 29 December, shops can take [a payment for the price of then](OFFICIAL_X402_SERVER.md#changing-prices). A payment names only the address, but
the price can also depend on the method and on the content, as in our own example with a translation. Somebody could pay for one letter, and if that work failed, use the same payment for a text of any length. With
`acceptOldPrices`, a payment is now good for the price of then only with the same method, and never for a request with content. **If you have copied `replies.py` or `replies.go` from our pages, copy them again.** They had the same
gap. In Python, a route now calls `replies.serve(request, ...)`, and it no longer gives the header.

**Sell a service that exists already.** [A proxy](SELL_A_SERVICE.md) stands in front of a service in any language and takes ZNN for it. The service does not change, and hears who has paid. Only what has a price can be
reached. Nobody pays while the service is away, and after a failure the same payment is good for another try. Addresses that the proxy and the service could read in two ways are refused, and so are headers with which
a buyer could turn a cheap request into another one.

**The selling proxy on a server.** [Its page](SELL_A_SERVICE.md#in-containers) now has the lines for containers and for a service of Linux, and tests run both. While I wrote them, I found a mistake: the command for the settings
also writes the names of a certificate, and the program then wanted it behind another proxy too. With `SHOP_ORIGIN`, it now leaves HTTPS to that proxy. The trial of all ways sells through it as number 20.

**Nobody writes into your terminal.** A seller can put characters into a text with which a terminal removes a line, writes another one or fills the clipboard. Most of our commands showed such characters as question marks. The
client for [credits](CREDITS.md), the goods that the example clients print, the log of a shop and errors without a sentence did not. They do now.

**Nobody pays for a `HEAD`.** Since one of its last versions, the official server sells a `HEAD` like a `GET`. A program that only wants to know whether something is there paid for it, and got no content. The
[buyers of this repository](OFFICIAL_X402_CLIENT.md#in-your-own-program) do not pay for that any more. The [selling proxy](SELL_A_SERVICE.md) keeps the whole content for such a payment of somebody else, so it is good for a `GET` later.

**Another port for the service in the example.** The page for [a service that exists already](SELL_A_SERVICE.md) used the port 5000. On a Mac, AirPlay listens there. When I followed the page and stopped the service, a buyer paid, and
AirPlay answered 403. The example has the port 5001 now.

**Name the shops that a wallet may pay.** Until now, only limits protected the owner of a [wallet for an AI agent](AGENT_WALLET.md#what-to-know): a text that the agent reads can talk it into a purchase from somebody else. With `sellers`, or
the setting `ZENON_SELLERS`, a wallet pays only the shops or the Zenon addresses that its owner has named. It works for each way to pay with our wallet, also through the proxy for other languages and with credits.

**Credits for a service that exists already.** The [selling proxy](SELL_A_SERVICE.md#one-payment-for-many-requests) can now sell many requests for one payment, with `"100 requests=0.05"` and `"GET /report=credit"`. The
requests after the payment do not wait for the network. Three faults came to light on the way: an address for sale with a slash at its end, such as `/report/`, answered 404 to everybody; two prices for `/report` and `/Report` were no mistake at the
start; and a buyer repeated a request for 15 seconds if the service had sent it on to another address.

**Buyers find credits by themselves.** Until now, a buyer had to know that a shop sells [credits](CREDITS.md#for-any-shop), and where. A shop can now say that with its 401, and `createFetchWithCredits` buys one within the limits. The
[proxy for other languages](OFFICIAL_X402_CLIENT.md#from-other-languages) and the [wallet of an agent](AGENT_WALLET.md) use it, so programs in any language and agents make many requests for one payment. A buyer of credits also buys no
new one any more if a shop has gone back to a price for each request.

**Two commands understand credits.** For an address that needs a [credit](CREDITS.md), `check-shop.mjs` said that the shop does not ask for a payment, as if that were a fault. It now looks at the place where the shop sells them.
`official-client.mjs` names this place and the command that buys there.

**The trial with coins has two more ways.** Way 21 of `scripts/try-public-testnet.mjs` lets a program in Python get three reports for one payment, from a service in Python that knows nothing about payments. In way 22, one payment
buys two calls of a tool whose server knows nothing about them either. So far, both have run on a synthetic network only.

**A shop does not fill its disk any more.** Shops kept each reply for ever, and no program of this repository ever removed one. With credits, that can be thousands in an hour. `forgetOldReplies` forgets the content of old ones, every hour and in small
steps. The [selling proxy](SELL_A_SERVICE.md#settings) and the [shop on a server](SHOP_ON_A_SERVER.md) do that after 30 days. The payments and requests stay used, so nobody gets something twice. Before, only the replies of used-up credits could be forgotten.

**Sell the answers of your own AI model.** The [selling proxy](SELL_A_SERVICE.md#sell-the-answers-of-your-own-ai-model) sold a model of Ollama to the official packages of OpenAI, with each word at once. Two faults came to light: an answer in parts was
cut off after five minutes, also if it still went on; and the [paying proxy](OFFICIAL_X402_CLIENT.md#from-other-languages) took a purchase for incomplete if the program left right after the last part, as the package for Python does.

**Killed programs lose no credit.** A new test kills a shop that sells [credits](CREDITS.md) and the proxy of a buyer at any moment. In a long game with 240 kills, 627 questions got their own answers, and 128 payments bought them, where 127 were
the least possible. On the way, buyers sometimes only read "fetch failed". A connection that breaks now has a sentence, and so has an address where something else than HTTP or HTTPS answers.

**An agent that comes back at the wrong moment.** A [buying agent](PAID_AGENTS.md) that starts again after its payment shows the same payment once more. If the seller finished the work just then, the agent stopped with an error, and got the report only
at its next start. It now takes the report at once.

**Sell the tools of an MCP server that exists already.** Until now, a paid tool had to be written anew in JavaScript. [One program](PAID_MCP_TOOLS.md#sell-the-tools-of-a-server-that-exists-already) now stands in front of a server in any language, and
sold the tools of four servers in Python and one of somebody else without a change. A tool with a schema for its output could not be sold before: the official client took the offer for a broken reply. The libraries for Python add
such a schema by themselves.

**What your buyers can still ask for.** With [credits](CREDITS.md), a shop has money for requests that nobody has made yet, and no list showed that. [`sales.mjs credits`](OFFICIAL_X402_SERVER.md#what-your-buyers-can-still-ask-for) now does, with what the
buyers have paid for them.

**Many calls for one payment, for tools that exist already.** The [program in front of an MCP server](PAID_MCP_TOOLS.md#sell-the-tools-of-a-server-that-exists-already) sold each call for a payment of its own, which takes ten seconds. It now sells credits too, and
a client behind `credit-proxy.mjs` waits only once. A buyer of [credits](CREDITS.md) counted its requests itself, also those for which the seller had charged nothing, and then bought the next credit too early. Now only the seller counts.

**A payment buys what it was for.** A buyer pays for 100 requests, and the reply gets lost. Then the shop takes ten times as much. If the buyer came back, the [selling proxy](SELL_A_SERVICE.md#one-payment-for-many-requests) gave a credit for 10 requests, and our other
shops gave what they sell today. They now remember what each price has bought.

**Large requests can cost more of a credit.** Each request used one part of a [credit](SELL_A_SERVICE.md#one-payment-for-many-requests), whether it was a small question or the long answer of an AI model. With `"POST /v1/chat/completions=10credits"`, it uses ten at once.

**An expensive tool uses more of a credit.** In the [program in front of an MCP server](PAID_MCP_TOOLS.md#sell-the-tools-of-a-server-that-exists-already), each tool used one call of a credit. So somebody with a credit got the most expensive tool for the
price of the cheapest one. Now a tool uses as many calls as its price says, and a free one uses none.

**The wallet of an agent says when it buys a credit.** The [tool of this wallet](AGENT_WALLET.md) named the transaction of each payment for a single request. If it bought a [credit](CREDITS.md) for many, it said nothing, and only the list of purchases showed the payment. Now
it names that transaction too.

**A shop says what it sells.** Whoever only knew the address of a shop got 404 there, and could not find out what it sells. The [selling proxy](SELL_A_SERVICE.md#what-you-sell) now makes a list of its goods and prices, in words at `/llms.txt` and for programs at
`/openapi.json`. An independent program has checked that this is valid OpenAPI 3.1.

**Killed tool shops lose no call.** A new test kills the [program in front of an MCP server](PAID_MCP_TOOLS.md#sell-the-tools-of-a-server-that-exists-already), that server and the proxy of a buyer at any moment. In a long game with 180 kills, all 440 calls got their
answers, and 112 payments bought them, where 111 were the least possible. Once, a buyer with a credit read that a payment is needed, because the server came back between two questions of the shop. Now the buyer hears that the server is away.

**Several requests at once with a new credit.** For a few hours on 31 December, a buyer of [credits](CREDITS.md) could get 402 with `no_requests_left` in place of an answer: if more requests than a new credit has started at the same moment, the ones that came too late took it for a credit
that never works. Nothing was paid twice. They get the next credit again.

**The seller sees each sale.** The [selling proxy](SELL_A_SERVICE.md) said what it sells when it started, and nothing after that. It now writes a line for each sale.

**Many questions at once.** A new game lets buyers of [credits](CREDITS.md) ask an honest shop many questions at the same moment, over a bad connection. In 1,000 rounds with 13,504 questions, each one got its answer and was charged once, and no credit was left behind that was still
good for something. Before that, the game found two more cases in which a buyer took a used-up credit for one that never works: if the reply that had used it got lost, and if two programs share its file.

**The same game for buyers of any shop.** The buyer that [finds credits by itself](CREDITS.md#for-any-shop) now plays the game with many questions at once too, in a shop that sells single answers and credits and changes its mind about them. It found one fault: if a shop had just
given an address a price of its own, and another question bought a credit at the same moment, the buyer got the 402 back, although its own question had cost nothing yet. After the repair, 2,500 rounds of both kinds passed.
