# Current API-credit application status

Target: one Zenon funding -> one grant -> many metered API requests, with exact
replay and recovery using the original payment and request.
**All G0-G5 product acceptance gates remain OPEN.**

## Current source and evidence

The [source observation manifest](qualification/acceptance/api-credit-current.source-observation.json)
pins the buyer and provider catalog inputs at `edd619e7540554431eb0cb403d5eaa71d7cac963`.
Verify the catalogs and their selected source files with the reviewed manifest digest.

```sh
node scripts/report-current-api-credit-profile.mjs \
  --source-only-sha256 9851ff1ba69f5ecd385c4494b6d8a0046bd3277546f76f50c652f97661c28cca
```

To verify the manifest in a committed revision against its named Git baseline,
run the read-only Git check. It defaults to `HEAD` and also accepts a full
observation commit ID. It checks both catalogs and every selected application
source in the named baseline and then in the observation commit. Both checks
must match for the command to succeed. The report gives a status for each
revision. Both commits and their selected Git objects must be available locally.

```sh
node scripts/check-current-api-credit-baseline.mjs
```

The source observation carries zero DATA controls. Its runtime selections are
Node 24.19.0, SDK 1.0.5 and x402 core 2.23.0. The [retained source profile](qualification/acceptance/api-credit-current.source-profile.json)
continues to select the [V98 application candidate](qualification/profiles/api-credit-application-source-v98.json)
and its historical evidence.

**The issued provider runs natively from its first challenge to recovery.**
The [native application test](test/issued-provider-native-application.test.mjs)
uses the actual profile decoder, SQLite stores, x402 core and HTTPS listener.
One synthetic funding buys one grant. The provider serves 100 distinct requests
and stops. A new process then replays all 100 results without another
settlement, debit or execution. The facilitator, chain observations and keys
are synthetic. The [provider command](test/issued-provider-command.test.mjs)
starts from an installation with only the cataloged files, serves its challenge
and stops. A [separate workflow](.github/workflows/installed-tests.yml) runs the
native tests on pull requests and `main`.

**One payment between the operator commands buys 100 results.** The
[purchase test](test/purchase-commands.test.mjs) starts the commands as their
operators would. The [buyer](docs/API_CREDIT_OPERATOR_CLI.md) signs one payment.
The [provider](docs/ISSUED_PROVIDER_OPERATOR_CLI.md) publishes it to a synthetic
node and waits for three confirmations. The provider's
[observer](docs/ISSUED_PROVIDER_OPERATOR_CLI.md#observe-the-payment) reads the
inclusion from the node and signs it. The provider then activates one grant and
serves 100 requests. All commands stop cleanly. The node and the keys are
synthetic, so G1 remains open. The buyer command cannot pay on the public testnet
yet, because it needs a network without Dynamic Plasma.

The observer is new. The parts existed, but no command ran them, so an operator
had no way to activate a grant. On 22 December 2026 it followed the public testnet
for one minute, from 300 momentums back to the current one, for a payment that does
not exist there.

**Two commands set up a provider and run a whole sale.** A provider needed a
profile that only the tests could write. The [setup command](docs/PREPAID_PROVIDER.md)
makes it from eight settings, and the run command waits for the payment, observes
it, activates the grant and serves the requests. The run command can stop at any
time and continues from what the provider recorded. The
[test](test/issued-provider-run.test.mjs) stops it before the payment, during its
settlement, at the last check of the confirmations and after 60 of 100 requests.
Before, a stop between the payment and the activation left a paid buyer without a
grant.

**Three commands buy from it.** A buyer had to write code for the grant lookup and
for every signed request. The [buyer's commands](docs/PREPAID_BUYER.md) make the key,
pay with the official x402 client and use the requests. They pay only for exactly the
offer that the provider published, and never twice. The provider now answers the
grant lookup of any HTTP/1.1 client, such as `fetch`.

**Official x402 servers can take ZNN.** The repository had the client half only. A
[server scheme and a facilitator](docs/OFFICIAL_X402_SERVER.md) complete the official
`@x402/core` roles. The [test](test/simple-commands.test.mjs) pays the official
server with the official client on a synthetic node. Each payment buys one delivery,
also after a restart of the facilitator. [Another test](test/official-packages.test.mjs)
runs the programs of the pages for buyers and sellers as they stand, with the official
Express middleware and `fetch` wrapper. It also runs an [MCP server with a paid
tool](docs/PAID_MCP_TOOLS.md), an agent that pays for it, and a proxy that pays for an
ordinary MCP client. Two other agents [trade over A2A](docs/PAID_AGENTS.md), so all three
transports of x402 work with ZNN. A [draft](docs/SCHEME_EXACT_ZENON.md) in the
layout of the x402 specifications describes the payment and all checks.

**Programs in any language can pay, and shops in Python and Go can sell.**
[A small proxy](docs/OFFICIAL_X402_CLIENT.md#from-other-languages) on the same computer has the
wallet and its limits. A shop with the official package for [Python](docs/PYTHON_X402_SERVER.md)
or [Go](docs/GO_X402_SERVER.md) needs one small file. Tests run the programs of these pages.

**A test wallet needs no app.** [One command](docs/PUBLIC_TESTNET_PAYMENT.md#your-test-wallet)
shows its coins, receives what waits for it and locks QSR, so that payments need no proof of
work. It has read the public testnet, but it has not sent anything there yet.

**ZNN works next to USDC.** Our buyers could not pay a shop that also took USDC, or one that used
extensions of x402, for example to be listed in the directory Bazaar. The facilitator refused
such payments too. [Both work now](docs/OFFICIAL_X402_SERVER.md#next-to-usdc), and a test sells to
buyers of both coins with the official packages.

**A seller needs one program.** The facilitator, which checks the payments, had to run as a
second one. [`createZenonFacilitator`](docs/OFFICIAL_X402_SERVER.md#the-facilitator) now runs it
inside of the shop. The command is still there for several shops that share it.

**A stranger can no longer collect what somebody else has paid for.** Everybody can
read a payment on the network, and the offer is public. That was enough to rebuild the
payment, send it to the seller and get the goods before the buyer, who was still
waiting for the momentum. A payment now contains a
[secret salt](docs/SCHEME_EXACT_ZENON.md#intent-digest-and-salt) that only its buyer
knows, and the facilitator refuses one without it. The prepaid provider needs no salt,
because its grant belongs to the key of the buyer.

**A lost reply no longer costs the purchase.** The facilitator lets each payment succeed
once. If the connection broke after that, the buyer had paid and could never get the
goods. The [example shop](docs/OFFICIAL_X402_SERVER.md) now keeps its replies, and the
same payment gets the same one again.

**One command makes the first real payment.** It took a certificate, a settings file, a
wallet with coins and three terminals. The
[command](docs/PUBLIC_TESTNET_PAYMENT.md) does all of this and only needs its user to ask
the public faucet for free test coins. It has not made a real payment yet.

**A wallet has limits.** `npm run buyer` paid whatever a seller asked. It now takes a limit
for the payment, and the wallet of every buyer can also
[limit what it spends in 24 hours](docs/OFFICIAL_X402_CLIENT.md). Payments without an outcome
count as well, also after a restart and in other programs. Payments that one program starts
at the same time now take turns, and each request has its own. Before, all but one of them
failed.

**A program pays with one line.** The official `fetch` wrapper leaves lost connections and
late confirmations to the program. [`createZenonFetch`](docs/OFFICIAL_X402_CLIENT.md) takes
care of both with the same payment. It also refuses an offer that names another address.

**Credits renew themselves.** With [credits](docs/CREDITS.md), one payment buys many
requests, which then need no waiting. A program had to buy each credit with code of its own.
`createZenonCreditFetch` buys one when it is needed, within the limits of the wallet.

**The proof of work no longer stops the buyer's program.** A wallet without fused Plasma
computes one for each payment. The SDK did this on one processor, and the whole program
stood still. Now [all processors but one](src/proof-of-work.js) compute it. On a busy
laptop with six processors the average fell from 80 to 15 seconds.

**The commands say what is wrong.** A missing `.env` file ended in
`operator_trusted_local_devnet_execution_invalid`, and `npm run buyer` gave no reason at
all. The usual mistakes now [get a sentence](src/explain-failure.js) that says what to do.
A wallet without enough coins stops before its proof of work, which can take a minute.
This includes the next reset of the public testnet, which stops every command. A
[script](docs/ISSUED_PROVIDER_FUNDING_ROLES.md#public-testnet-epochs) then prints the entry
for the new network.

**A crash during a request no longer blocks the grant.** The ledger used to keep
one unit held and refuse every later request, even after a restart. The operator
can now [resolve the interrupted request](docs/ISSUED_PROVIDER_OPERATOR_CLI.md#resolve-interrupted-requests).
It keeps its one charge, the original request returns its result, and the other
units work again. Both provider tests kill the process between the fence and the
result. This applies only to the receipt product.

**An unauthenticated client can no longer stop the provider for good, if the
operator sets a start period.** 130 bare TCP connections used up the connection
budget of a test profile in 0.3 seconds, and the listener stayed closed until a
restart. The optional [`startPeriodMs`](docs/ISSUED_PROVIDER_OPERATOR_CLI.md#explicit-public-profile)
renews the budgets after each period. `STATUS` now shows whether the listener
still accepts connections. The run command also limits how much of it one client can
take.

**One grant lookup from a stranger no longer stops the provider.** The HTTPS
listener and the [lookup route](docs/ORIGINAL_FUNDING_GRANT_HTTP.md) disagreed
about the type of a connection token. Any well-formed lookup, even with a made-up
proof, made the provider refuse all later requests until a restart. No holder
could look up a grant either. A made-up proof now gets 401, and the holder gets
the recorded grant.

**The provider can select the current public testnet.** The network was reset on
6 December, and none of the pinned profiles matched it any more. The newest one
could not be selected at all, because its endpoint has no trailing slash. A
[new epoch profile](docs/ISSUED_PROVIDER_FUNDING_ROLES.md#public-testnet-epochs)
passes a read-only check at the public endpoint, including a Dynamic Plasma
quote. No payment has been made on this network.

**The simple server and buyer can use the public testnet too.** `npm run server`
and `npm run buyer` could not select the current network, and the server had no
HTTPS, which a live payment needs. [One page](docs/PUBLIC_TESTNET_PAYMENT.md)
now leads to a real payment. The [test](test/simple-commands.test.mjs) pays once
on a synthetic node with active Dynamic Plasma. On the real network both commands
ran with an empty wallet until the server refused it for the missing balance.

**A facilitator serves many buyers.** It could settle only one payment at a time, about
one in ten seconds, and one late answer of the node stopped it until a restart. The same
was true for `npm run server`. Now each payment has its own connection. The facilitator
also keeps a small journal for each payment, because a single one became slower with every
payment. `npm run server` still has a single one, for at most 256 payments.

**One payment buys many requests from an official server.** A payment needs about ten
seconds, which is too slow for each request to an API. With [credits](docs/CREDITS.md) a
buyer pays once and signs each request with a key of its own. The seller charges a request
once, also when a reply is lost. This serves any number of buyers.

**A stopped buyer does not pay twice.** The simple buyers held their payment only in
memory. If one stopped after it had paid, the next start paid again. They now keep each
payment in a file until it has an outcome. The test stops both while the network has the
payment. Their next start gets the resource for it.

**The buyer and the observer can read the public testnet node.** Their HTTPS
reader accepted only replies with a declared length. The node sends chunked
replies, so every read failed. The reader now accepts both kinds of framing with
the same size limit. Four read-only calls passed on the real node.

**The official x402 client can pay the provider with `fetch`.** Before, only the
buyer of this project could connect. The HTTPS listener dropped clients without
ALPN, such as Node's `https` module, and answered `fetch` with 503. It now serves
[ordinary HTTP/1.1 clients](docs/ISSUED_PROVIDER_OPERATOR_CLI.md#which-clients-can-connect).
The reply to a settled payment now carries the official `PAYMENT-RESPONSE`, which
the client expects and the provider used to keep for itself. The native test
covers the challenge, the payment, its receipt and a metered request. A small
[Zenon scheme](docs/UPSTREAM_X402.md#proposed-package-api) now connects the wallet
of this repository to the official client. Its test signs a real block and pays
the provider command on a synthetic node.

**All 44 installed runtime tests passed on [ee747dc7](https://github.com/edgepillar/zenon-x402-poc/commit/ee747dc7ca40c8694c75c93b9ec717501123951e).**
The [manual Ubuntu run](https://github.com/edgepillar/zenon-x402-poc/actions/runs/51071263454/job/157692157207)
enabled all eight options. Both roles reported `READY`. All 404 selected
package files matched before and after the 17 official x402 mock cases
and 27 synthetic Zenon funding cases. These included payer recovery,
SQLite reopen and loopback HTTPS replay. See the [run evidence](docs/linux-acceptance/hosted.md#installed-runtime-on-ee747dc7).
G1 still requires one grant, 100 distinct requests, exact replay and
recovery of the same results in a fresh process.

**The [second hosted runtime attempt](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50749382311/attempts/1)
failed in the Zenon funding step on [8f4d6f31](https://github.com/edgepillar/zenon-x402-poc/commit/8f4d6f314da30a0ed9f3e79aa64333b513b545b6).**
With all eight options enabled, both roles reported `READY`. The installed
SDK and other export checks, application probes, startup refusal checks
and all **17 official x402 mock interop cases** passed. The last suite
started was payer recovery. The job never verified the 27 funding cases
as a group. Both final integrity checks passed. The original cause remains unknown.

**The [first hosted runtime attempt](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50727604745/attempts/1)
failed during SDK import on [86508443](https://github.com/edgepillar/zenon-x402-poc/commit/865084436bc0d6c99ee79dfeb30b59e1974dc39c).**
Both roles reported `READY`. The export probe stopped at `load-sdk` with
an unknown cause. All eight options were selected and **0 of 44 installed
test cases ran**. The package recheck and final checkout check passed.

**Manual package admission passed on [81e64bd5](https://github.com/edgepillar/zenon-x402-poc/commit/81e64bd5dbc7960752f891ef8f394d9281d5376d).**
The [hosted run](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50726099381/attempts/1)
installed 112 packages and matched 404 files against both catalogs. The buyer
and provider each reported `READY`. The installation recheck and final Git
checkout check passed. The job linked installed sources without evaluating
them. This run selected admission only.

The [earlier run](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50719193504/attempts/1)
on [01c64020](https://github.com/edgepillar/zenon-x402-poc/commit/01c6402059b237c0895b08fccae40f5bca2cf97b)
passed the package and role checks but failed at the final checkout check.

| Lane | Published scope and acceptance boundary |
| --- | --- |
| Source-bound local DATA | The [V98 result](qualification/recovery-inspection-local-hold.actual-local-result.json) records 919 fresh application controls and 1,626 unchanged V97 application controls. The 181 Linux memory-harness controls were executed with the affected source. The 43 supervisor memory controls remain separate. |
| Recorded API delivery DATA | The [local result](qualification/recorded-order-delivery.actual-local-result.json) covers 163 memory controls, including 100 distinct deliveries, exact repeat, delivery acknowledgement loss, and preserved 64-entry policies. The [owned application result](qualification/recorded-order-application-owner.actual-local-result.json) adds 15 passing memory controls for receipt reuse, recovery and close. The funding-to-grant fixture uses a preloaded grant. These results are outside the V96 count. |
| Current offline checks | The [offline commands](docs/API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md#run-the-offline-checks) run the Linux DATA suites and simulated exchange or the separate recovery contracts. Both check the V3 plan without running its 108 tests. See [recorded result interpretation](docs/API_CREDIT_RECORDED_SERVICE_RESULTS.md#reading-an-inspection-result) for the distinction between a provider cache and an observed response. |
| Required hosted CI | [Current capacity profile V3](docs/CURRENT_CAPACITY_QUALIFICATION_PROFILE_V3.md) selects 108 controls over 22 inputs. Its workflow does not install dependencies or execute SDK/x402 packages, SQL, sockets, signing, nonce search or the native application. Each hosted result requires its own exact-head check. |
| All JavaScript tests | The [installed test workflow](.github/workflows/installed-tests.yml) runs every test file with the locked packages on pull requests and `main`, including the native provider tests. It also runs the qualification files that need no explicit selection. A file that exits without a test summary fails the run. This is not a required check. |
| Service credit integration | The [workflow](.github/workflows/integration.yml) runs on pull requests targeting `main` and pushes to `main`. [All seven jobs passed on PR 917](docs/linux-acceptance/hosted.md#service-credit-integration-on-pr-917). SQLite recovery, loopback HTTP and installed x402 ran in separate tests. The 100-request example ran in memory. G1 remains open. |
| Native Linux product | The [acceptance harness](docs/API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) and [operator command contract](docs/API_CREDIT_OPERATOR_CLI.md) describe the candidate flow. Payments through the operator commands, installed-namespace qualification and Linux product acceptance remain unestablished. |
| Retained qualification | Historical clean, bounded-pending, response-loss and recovery records keep their original source/runtime scopes. Reuse requires unchanged inputs and valid provenance; failures and UNKNOWN outcomes stay recorded. |

The funding recovery application retains the original operation and child
when inspection throws or returns an opaque receipt. The parent exposes a
local HELD view with unknown child activity. The cached close rejects
while the held operation awaits reconciliation.
The [V98 proof manifest](qualification/recovery-inspection-local-hold.proof-manifest.json) binds the DATA results and buyer source pins.
Native interruption and physical release acceptance remain open.

## Required product acceptance

| Gate | Remaining acceptance |
| --- | --- |
| G0 | Establish the complete supported graph, runtime and entry/data profile; verify uncovered changes and classify relevant failures. Required PR checks remain enabled. |
| G1 | Run the documented product flow with one funding, one grant and 100 distinct metered requests. Verify exact replay, reopen counts and concurrency/restart-safe spending limits on Linux. |
| G2 | Verify funding ACK loss, service commit loss, fresh-process reopen, signer response loss, stale-owner and late-close cutpoints, with observed physical release or controlled HELD. |
| G3a / G3b | Accept the pinned binary/genesis/active-rule trust profile before network use. Qualify Dynamic Plasma separately for the DP profile; it does not block the first non-DP slice. |
| G4 / G5 | Complete the prerequisite gates, bounded testnet operations and independent review before a separate economic/mainnet decision. |

See the [roadmap](docs/ROADMAP.md) for the full criteria and scope boundaries.

## Evidence navigation

- [Qualification history and frozen version record](docs/QUALIFICATION_HISTORY.md).
- [Source-bound acceptance evidence inventory](qualification/acceptance/api-credit-v1.evidence.json).
- [Inventory command and result](qualification/acceptance/api-credit-v1.inventory.actual-local-result.json).

`node scripts/report-acceptance-evidence.mjs` reproduces the retained inventory.
It does not execute the missing native product acceptance flow.
