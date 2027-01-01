# Zenon x402 Prototype

[x402](https://www.x402.org/) lets a program pay for a web page or an API call. The server answers
`402 Payment Required` with its price, and the program pays and asks again. It needs no account at the
shop, no card and no API key, so this suits AI agents. This project brings x402 to Zenon, a network
without transaction fees. It works with the official x402 packages for JavaScript, Python and Go.

It is a research prototype. Everything here works only on the testnet, and nobody has audited it.

## See it in one minute

This shows a whole purchase on your own computer, without coins. You need Node.js 24.5 or later, npm and Git:

```sh
git clone https://github.com/edgepillar/zenon-x402-poc.git
cd zenon-x402-poc
npm ci --ignore-scripts
node examples/try-it.mjs
```

```text
A program asks for https://127.0.0.1:56403/report
  The shop answers 402 Payment Required: 0.001 ZNN, please

It asks again with a fetch that can pay
  It has signed a transfer, and the network has it: 9a1d64c1...
  The shop answers 200 after 1.1 seconds: {"report":"All about Zenon"}

Another report costs 1 ZNN. The program may pay 0.01 ZNN at most
  The price is 1 ZNN, but one payment may cost at most 0.01 ZNN

The shop has earned 0.001 ZNN. Nobody paid a fee, and nothing has left this computer.
```

Only the network is a small copy. The [program](examples/try-it.mjs) has the official x402 server, a wallet that signs
real blocks and the check of the payment. npm also lists known problems of the packages. [Here](SECURITY.md#what-npm-audit-reports) is what
they mean for this project.

## How a payment works

```mermaid
sequenceDiagram
    participant P as Program with a wallet
    participant S as Shop
    participant F as Facilitator
    participant Z as Zenon
    P->>S: GET /report
    S-->>P: 402 with the price
    Note over P: Checks its limits and signs a transfer
    P->>S: GET /report with the signed transfer
    S->>F: Settle this payment
    Note over F: Checks the offer, the signature and the funds
    F->>Z: Sends the transfer
    Z-->>F: A momentum contains it, after about ten seconds
    F-->>S: Paid
    S-->>P: 200 with the report and a receipt
```

The words of the wallet never leave the program that buys. The signature is for this one shop, address and price, so
nobody can change it or use it for something else. The facilitator needs no wallet and holds no money: the transfer
goes from the buyer to the seller. It can be a part of the shop, as in the command above, or a program of its own.

## In your own program

A program that buys needs one function, and says how much it may spend:

```js
import { createZenonFetch } from 'zenon-x402-poc/fetch';

const ZNN = 'zts1znnxxxxxxxxxxxxx9z4ulx';
// In the smallest units: 0.001 ZNN for one payment and 0.01 ZNN for a day.
const pay = createZenonFetch({ limits: { [ZNN]: { payment: '100000', day: '1000000' } } });
const reply = await pay('https://seller.example/report');
```

A server that sells names a price for a route of Express, Hono, Fastify or Next.js. The pages for [buyers](docs/OFFICIAL_X402_CLIENT.md) and
[sellers](docs/OFFICIAL_X402_SERVER.md) have the complete programs.

## What you can do with it

| You want to | Read |
| --- | --- |
| see a real payment | [One command](docs/PUBLIC_TESTNET_PAYMENT.md) makes one with free test coins, like [this one](docs/evidence/public-testnet-2026-12-26.json#L220). [Another one](docs/PUBLIC_TESTNET_PAYMENT.md#pay-in-every-other-way) pays in every other way |
| try it without coins | [A practice network](docs/PRACTICE_NETWORK.md) on your own computer, also for your own tests |
| pay from your own program | [A `fetch` that pays](docs/OFFICIAL_X402_CLIENT.md), within limits that you set, with [a list](docs/OFFICIAL_X402_CLIENT.md#what-your-program-has-bought) of what it bought, and [a proxy for other languages](docs/OFFICIAL_X402_CLIENT.md#from-other-languages) |
| take ZNN in your server | [The official x402 server](docs/OFFICIAL_X402_SERVER.md) with [a list](docs/OFFICIAL_X402_SERVER.md#what-you-have-sold) of what you sold, for example with Express or [Next.js](docs/OFFICIAL_X402_SERVER.md#with-nextjs), also [next to USDC](docs/OFFICIAL_X402_SERVER.md#next-to-usdc), from [Python](docs/PYTHON_X402_SERVER.md) or from [Go](docs/GO_X402_SERVER.md). [It runs](docs/SHOP_ON_A_SERVER.md) in containers or as a service of Linux |
| sell a service that exists already | [A proxy](docs/SELL_A_SERVICE.md) takes the payments for it. The service can be in any language and does not change |
| sell the answers of your own AI model | [The same proxy](docs/SELL_A_SERVICE.md#sell-the-answers-of-your-own-ai-model) in front of Ollama or another server of this kind |
| know whether buyers can pay in your shop | [One command](docs/OFFICIAL_X402_SERVER.md#check-your-shop) looks at a shop in any language as a buyer does, or at [an MCP tool](docs/PAID_MCP_TOOLS.md#sell-it-from-your-server), and needs no coins |
| give an AI agent a wallet | [An MCP server](docs/AGENT_WALLET.md) with which it buys from any shop, within limits that you set |
| sell tools to AI agents, or buy them | [Paid MCP tools](docs/PAID_MCP_TOOLS.md), also [from your server](docs/PAID_MCP_TOOLS.md#sell-it-from-your-server) or from [one that exists already](docs/PAID_MCP_TOOLS.md#sell-the-tools-of-a-server-that-exists-already), with a proxy for clients that cannot pay, and [paid tasks](docs/PAID_AGENTS.md) between agents over A2A |
| sell many requests for one payment | [Credits](docs/CREDITS.md), which renew themselves, also for a [service in any language](docs/SELL_A_SERVICE.md#one-payment-for-many-requests) and for [MCP tools](docs/PAID_MCP_TOOLS.md#many-calls-for-one-payment) |
| sell to one buyer with a complete record | [A prepaid provider](docs/PREPAID_PROVIDER.md) and [its buyer](docs/PREPAID_BUYER.md) |
| know which parts of x402 work | [The list](docs/X402_SUPPORT.md) of what is tested and what is missing |
| understand the payment | [The draft](docs/SCHEME_EXACT_ZENON.md) in the layout of the x402 specifications |

## Develop and test

### Demos without packages

`npm run demo` shows the HTTP 402 challenge, a mock settlement and the protected response in one process. It uses a local fetch
adapter and requires no package installation, wallet, listener or network connection. `npm run --silent demo:service-credit` does
the same for the separate prepaid credit example: three unique requests and exact replay against a mock grant.

### Offline checks

Start from a Git checkout with Node.js 24 or 26, npm and Python 3.10 or later
available as `python3`. The Python of macOS is older. These commands work without
installing dependencies.

```sh
npm run check:baseline
npm run test:recovery
npm run test:linux-data
```

| Command | What it checks |
| --- | --- |
| `check:baseline` | Compares committed source at HEAD with the recorded baseline. Keep the pinned ancestor in local Git history. |
| `test:recovery` | Checks the service credit model, execution transitions, replay and recovery in memory, then runs the simulated exchange. |
| `test:linux-data` | Checks the Linux acceptance logic with declared data. The simulated exchange runs only in `test:recovery`. |

The two test commands read the working tree. They do not start the product,
open SQLite databases or establish Linux acceptance. For a clean checkout
bound to an exact revision, use the [offline integration driver](scripts/test-offline-integration.sh)
with its `all` mode. It checks the published observation and candidate
imports before running both groups. The [integration guide](docs/API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md#check-an-integration-revision-offline)
describes revision and PR parent selection.

### Generate the G1 example in memory

Run `python3 -I -S -B qualification/check-clean-preparation.py --candidate`
to assemble the 17 synthetic inputs and v11 manifest without installing
packages or writing files. The [workload example](docs/linux-acceptance/purchase.md#try-a-custom-g1-workload-in-memory)
shows how to supply your own 100 request IDs and cost limits, inspect
the resulting bytes and check replay and recovery. Use
[`--handoff-refusal`](docs/linux-acceptance/requests.md#rehearse-the-handoff-refusal-in-memory)
to compare that reference with the expected v12 response to a changed
payment hash. Both examples use invalid credentials and proofs.
Linux acceptance remains open.

For a new synthetic purchase, [prepare and rehearse a selected workload](docs/linux-acceptance/fresh.md#try-the-version-3-rehearsal-in-memory)
in one command. Version 3 of the public input binds the 100 requests and
batch size to the same reviewed document as the public identities, ports
and funding window. The [version 4 example](docs/linux-acceptance/fresh.md#choose-disk-limits-and-confirmation-timing-in-version-4)
also sets disk and timing limits and rehearses two waits before confirmation.
Keep the two output lines private.
Use the [fresh refusal rehearsal](docs/linux-acceptance/fresh.md#rehearse-a-fresh-payment-mismatch)
to check the expected response to a changed payment hash before opening a task.

### All JavaScript tests

Install the locked dependencies, then run every JavaScript test file in its own
process. This includes each `qualification/*.behavior.mjs` file, except those
that need an explicit selection. The other lines install the official x402 packages for
[one test](test/official-packages.test.mjs), once the newest ones and once older ones. It skips
itself without them:

```sh
npm ci --ignore-scripts
npm ci --ignore-scripts --prefix test-support/official-packages
npm ci --ignore-scripts --prefix test-support/official-packages-2.23
node scripts/run-tests.mjs
```

Pass file names to run only those files, or `--shard 1/4` for one of four parts.
GitHub Actions runs all four parts with Node.js 24 and 26 on pull requests and
`main`. Use Node.js 24.19.0 for a complete run, because two files belong to records
of this version and do not run with another one. No test needs a live node, a wallet
or a real key.

### Capacity checks and runtime dependencies

Use `npm ci --ignore-scripts` when working on code that needs the locked runtime
dependencies. The mock demo can run directly from the checkout.

Use a stable Node.js 24 release on a supported platform to inspect the selection
with `npm run test:plan`. Use Node.js 24.19.0 with `npm test` to run the same 108
controls used by GitHub Actions. These controls cover the current source,
dependency contract, and selected components. Native SDK, SQLite, HTTPS, and
payment behavior have their own acceptance lane.

## Product status

The buyer authorizes a Zenon `UserSend` block. The facilitator checks its binding to the selected resource and payment terms before
settlement. The prepaid API-credit candidate extends that design to one Zenon funding operation, one grant, and many metered API
requests. The provider accounts for service units locally and ties recovery to the original payment and request.

All G0–G5 product acceptance gates remain open. The Linux acceptance target is
one funding operation, one grant, 100 distinct metered API requests, exact replay,
and recovery after interruption. The operator commands remain research candidates.

- [Current status and accepted evidence](STATUS.md)
- [Roadmap and qualification gates](docs/ROADMAP.md)
- [Buyer command](docs/API_CREDIT_OPERATOR_CLI.md) and [provider command](docs/ISSUED_PROVIDER_OPERATOR_CLI.md)
- [Linux acceptance harness](docs/API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md)
- [Qualification history](docs/QUALIFICATION_HISTORY.md)
- [Long-form design reference](PROJECT_REFERENCE.md)

Use disposable testnet resources only in separately qualified runs. For trust
boundaries, sensitive records, and vulnerability reporting, see the
[security policy](SECURITY.md).

Licensed under [Apache 2.0](LICENSE).
