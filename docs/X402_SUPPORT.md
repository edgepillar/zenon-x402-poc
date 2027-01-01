# What works with ZNN

x402 has a specification and official packages. This list says which parts of them work with ZNN
today. Everything here is limited to the testnet.

**Test** means that a test of this repository runs it after every change, with a synthetic Zenon
node. The tests use the versions 2.35.0 and 2.23.0 of the official packages for JavaScript, 2.32.0
for Python and 2.35.0 for Go. The payments on the public testnet used the newest of these.

**Paid** leads to the record of a payment on the public testnet, made with free coins on 26 December
2026, after its last [reset](PUBLIC_TESTNET_PAYMENT.md#when-the-network-was-reset). Until the next one,
anyone can look it up in the [explorer](https://explorer.testnet.zenon.info/) by its hash. Each record has
the block with its signature, and a [test](../test/testnet-records.test.mjs) checks it. The same ways had
worked on the network before, [three days earlier](evidence/public-testnet-2026-12-23.json).

| Part of x402 | Works with ZNN | Proof |
| --- | --- | --- |
| Shops with Express or plain Node | [Yes](OFFICIAL_X402_SERVER.md) | Test, paid ([Express](evidence/public-testnet-2026-12-26.json#L277), [Node](evidence/public-testnet-2026-12-26.json#L220)) |
| Shops with Hono or Fastify | Yes, with the same scheme and facilitator | Test, paid ([Hono](evidence/public-testnet-2026-12-26.json#L391), [Fastify](evidence/public-testnet-2026-12-26.json#L448)) |
| Shops on Cloudflare Workers | [Yes](OFFICIAL_X402_SERVER.md#on-cloudflare-workers), with a facilitator on a server | Test |
| Shops with Next.js | [Yes](OFFICIAL_X402_SERVER.md#with-nextjs) | Test |
| Shops in Python with Flask or FastAPI | [Yes](PYTHON_X402_SERVER.md) | Test, paid ([Flask](evidence/public-testnet-2026-12-26.json#L845), [FastAPI](evidence/public-testnet-2026-12-26.json#L902)) |
| Shops in Go | [Yes](GO_X402_SERVER.md) | Test, [paid](evidence/public-testnet-2026-12-26.json#L959) |
| Shops in any other language | [Through a proxy](SELL_A_SERVICE.md) in front of a service, which does not change | Test with Python, [tried once](SELL_A_SERVICE.md) with PHP, Java, Ruby, C# and Rust, and with [a model of Ollama](SELL_A_SERVICE.md#sell-the-answers-of-your-own-ai-model) |
| Buyers with `fetch` | [Yes](OFFICIAL_X402_CLIENT.md) | Test, paid ([ours](evidence/public-testnet-2026-12-26.json#L277), [official](evidence/public-testnet-2026-12-26.json#L334)) |
| Buyers with axios | Yes, for [shops that you trust](OFFICIAL_X402_CLIENT.md#with-the-official-x402-client) | Test, [paid](evidence/public-testnet-2026-12-26.json#L391) |
| Buyers in other languages | [Through a local proxy](OFFICIAL_X402_CLIENT.md#from-other-languages), also [from containers](OFFICIAL_X402_CLIENT.md#from-another-container) | Test with Python, [paid](evidence/public-testnet-2026-12-26.json#L788) |
| AI agents that buy from any shop | [Yes](AGENT_WALLET.md), with an MCP server as their wallet | Test, [paid](evidence/public-testnet-2026-12-26.json#L619) |
| Paid tools over MCP | [Yes](PAID_MCP_TOOLS.md), also [from your server](PAID_MCP_TOOLS.md#sell-it-from-your-server), in front of [a server in any language](PAID_MCP_TOOLS.md#sell-the-tools-of-a-server-that-exists-already), with [many calls for one payment](PAID_MCP_TOOLS.md#many-calls-for-one-payment), and for clients that cannot pay | Test, paid ([agent](evidence/public-testnet-2026-12-26.json#L505), [proxy](evidence/public-testnet-2026-12-26.json#L562)) |
| Paid tasks between agents over A2A | [Yes](PAID_AGENTS.md) | Test, [paid](evidence/public-testnet-2026-12-26.json#L676) |
| Replies that come in parts, such as the text of an AI model | [Yes](OFFICIAL_X402_SERVER.md#replies-in-parts) | Test |
| Prices that depend on the request or follow a rate | Yes, in [JavaScript](OFFICIAL_X402_SERVER.md#changing-prices), [Python](PYTHON_X402_SERVER.md#changing-prices) and [Go](GO_X402_SERVER.md#changing-prices) | Test |
| Many requests for one payment | Not a part of x402. [Credits](CREDITS.md) work for [services](SELL_A_SERVICE.md#one-payment-for-many-requests) and [buyers](CREDITS.md#for-any-shop) in any language | Test, paid ([in JavaScript](evidence/public-testnet-2026-12-26.json#L731)) |
| Payments of one wallet at the same time | [Yes](OFFICIAL_X402_CLIENT.md#pay-at-the-same-time), with several accounts | Test |
| Payments for an earlier price | [Yes](OFFICIAL_X402_SERVER.md#changing-prices), if the shop has sent them to the network before | Test |
| A check of a shop or an MCP tool | Not a part of x402. [One command](OFFICIAL_X402_SERVER.md#check-your-shop) needs no coins | Test |
| A list of what a shop sells | Not a part of x402. The [proxy for services](SELL_A_SERVICE.md#what-you-sell) makes `/openapi.json` and `/llms.txt`, which indexes and AI agents read | Test |
| Refunds | Not a part of x402. [One command](OFFICIAL_X402_SERVER.md#give-money-back) sends a payment back | Test |
| Your own facilitator | [Yes](OFFICIAL_X402_SERVER.md#the-facilitator), in the shop or as a program of its own | Test, paid ([in the shop](evidence/public-testnet-2026-12-26.json#L277), [on its own](evidence/public-testnet-2026-12-26.json#L959)) |
| Other tokens of the network, also with 18 decimals | [Yes](OFFICIAL_X402_SERVER.md#settings) | Test |
| ZNN next to USDC in one shop | [Yes](OFFICIAL_X402_SERVER.md#next-to-usdc) | Test |
| Extensions Bazaar, `payment-identifier` and `offer-receipt` | Yes | Test |
| Extensions `sign-in-with-x`, `builder-code` and gas sponsoring | No, they are made for Ethereum or Solana | |
| Payment flow `upfront` | Yes | Test, [paid](evidence/public-testnet-2026-12-26.json#L220) |
| Payment flow `authorization` | No, for [these reasons](SCHEME_EXACT_ZENON.md#open-questions) | |
| Splits between several recipients | No. Such an offer is refused, as the specification demands | Test |
| Schemes other than `exact` | No. For many small requests there are [credits](CREDITS.md) | |
| Facilitators for several networks | [Yes](OFFICIAL_X402_SERVER.md#the-facilitator), one line adds Zenon | Test |
| Public facilitators, such as the one of x402.org | No, none of them has added it | |
| Shops with the official Java package | No, it speaks only version 1 of x402. A service in Java can sell [through the proxy](SELL_A_SERVICE.md) | |
| Shops in containers or as a service of Linux | [Yes](SHOP_ON_A_SERVER.md) | Test |
| Programs with Bun or Deno in the place of Node.js | [Yes](#with-bun-or-deno) | Test |
| Programs in one file | [Yes](#in-one-file) | Test |
| Linux and macOS | Yes | Test |
| Node.js from 24.5 on | Yes | Test with 24.5, 24.19 and 26 |
| Windows | Yes, but not the [prepaid provider](PREPAID_PROVIDER.md) | Test |

[One command](PUBLIC_TESTNET_PAYMENT.md#pay-in-every-other-way) made these payments, and does the
same for you. It also paid for [credits](evidence/public-testnet-2026-12-26.json#L731)
and for a [prepaid grant](evidence/public-testnet-2026-12-26.json#L1014)
with 100 requests, and without a proof of work [from fused QSR](evidence/public-testnet-2026-12-26.json#L1074).
The [record](evidence/public-testnet-2026-12-26.json) has every block and says what each payment was
for. One person owned both sides, and test coins have no value.

## The parts of the package

```sh
npm install --allow-git=root github:edgepillar/zenon-x402-poc
```

npm writes the exact state into your `package-lock.json`, so nothing changes until you
[get a new version](SHOP_ON_A_SERVER.md#a-new-version-of-this-package).
This package comes from GitHub, and npm 12 refuses that with `EALLOWGIT` unless you allow it. `--allow-git=root`
allows it for one command. For `npm ci`, for example on your server, put the line `allow-git=root` into the file
`.npmrc` next to your `package.json`. The first installation also needs `git`, and `npm ci` does not.
`npm audit` then names some packages. [The security policy](../SECURITY.md#what-npm-audit-reports) says what that
means and how you get a repaired version of one of them.

The guides use npm. With pnpm 12, add this package with `pnpm add --ignore-scripts`, because pnpm otherwise ends with
an error about scripts that nothing here needs. Yarn 4 has to know the repository first, and the commands of the
guides need a folder `node_modules`. Write both into the file `.yarnrc.yml` next to your `package.json`:

```yaml
nodeLinker: node-modules
approvedGitRepositories:
  - https://github.com/edgepillar/zenon-x402-poc.git
```

```sh
yarn add zenon-x402-poc@github:edgepillar/zenon-x402-poc
```

Each part has a name and types for TypeScript:

| Name | For | What it gives |
| --- | --- | --- |
| `zenon-x402-poc/fetch` | Buyers | `createZenonFetch`, a `fetch` that pays, and `explainFailure`, which says why something failed |
| `zenon-x402-poc/credit-fetch` | Buyers | `createZenonCreditFetch`, a `fetch` that buys [credits](CREDITS.md), and `createFetchWithCredits` for shops that nobody knows before |
| `zenon-x402-poc/wallet` | Buyers | `openZenonWallet`, a wallet with limits for the official client |
| `zenon-x402-poc/exact/client` | Buyers | `ExactZenonScheme` for the official client |
| `zenon-x402-poc/offers` | Buyers | `onlyOwnOffers` for the official `fetch` wrapper, and `leaveUnanswered` and `onceMoreAfterFailure` for the official MCP client |
| `zenon-x402-poc/purchases` | Buyers | `readPurchases`, what a wallet has paid for |
| `zenon-x402-poc/exact/server` | Shops | `ExactZenonServerScheme` for the official server, and `paymentIdOf` for shops that keep their replies |
| `zenon-x402-poc/facilitator` | Shops | `createZenonFacilitator`, and the scheme for a facilitator that you already have |
| `zenon-x402-poc/paid-replies` | Shops | `PaidReplies`, `acceptUsedPayments` and `acceptOldPrices`, for replies that get lost, and `forgetOldReplies` for old ones |
| `zenon-x402-poc/credits` | Shops | `X402Credits`, many requests for one payment |
| `zenon-x402-poc/practice` | Both | `startPracticeNetwork`, a [network for practice](PRACTICE_NETWORK.md) and for your own tests |
| `zenon-x402-poc/paywall` | Shops | `zenonPaywall`, the page for people with a browser |
| `zenon-x402-poc/node-http` | Shops | `createListener` and `takePayment`, for plain Node |
| `zenon-x402-poc/sales` | Shops | `readUndelivered` and `readSales`, what a shop has sold, and `compactSales` |

The paths below `zenon-x402-poc/src/` still work for older programs. They can change at any time.

### With Bun or Deno

Bun 1.5 and Deno 2.9 run the shops and the buyers of these pages, and so does the
[facilitator](OFFICIAL_X402_SERVER.md#the-facilitator) as a program of its own. With Deno, use Express or Hono for a
shop, and Node.js for [MCP tools](PAID_MCP_TOOLS.md) that an agent starts by itself. The [prepaid provider](PREPAID_PROVIDER.md) needs Node.js, and so does
a buyer or a shop behind [a proxy for the internet](OFFICIAL_X402_CLIENT.md#in-your-own-program).

Bun installs this package without an option, and it reads the file `.env` by itself:

```sh
bun add github:edgepillar/zenon-x402-poc
bun shop.mjs
```

Deno cannot install a package from GitHub, so npm does that as [above](#the-parts-of-the-package):

```sh
deno run -A --env-file=.env shop.mjs
```

It trusts the certificate of a [practice network](PRACTICE_NETWORK.md) only if your terminal has `NODE_EXTRA_CA_CERTS=tls-cert.pem` before it starts.

Both have a server of their own, which can run a shop with Hono. `Bun.serve` closes a connection after ten seconds
without an answer, and a payment usually takes longer. The buyer has then paid and gets no reply, so give it more time:

```js
Bun.serve({ port: 3000, idleTimeout: 120, fetch: app.fetch });
```

`Deno.serve({ port: 3000 }, app.fetch)` needs no such setting, and neither does `app.listen` of Express.

### In one file

Bun can turn a buyer or a shop into one program that needs neither Node.js nor `node_modules`, for example the
[wallet of an AI agent](AGENT_WALLET.md):

```sh
bun build --compile agent-wallet.mjs --outfile agent-wallet
```

In such a program, `import.meta.dirname` is no real folder. Where a guide has `process.chdir(import.meta.dirname);`, write
this instead, so that the wallet stays in the folder of the program:

```js
process.chdir((await import('node:path')).dirname(process.execPath));
```

esbuild, webpack, Vite and Rollup make one file that needs Node.js and no `node_modules`. They all stop at two packages
for encrypted key files, which the Zenon SDK loads only for those. Nothing here uses them, so leave them out:

```sh
npx esbuild shop.mjs --bundle --platform=node --format=esm --outfile=shop.bundle.mjs --external:argon2 --external:argon2-browser --banner:js="import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);"
```

- **webpack:** `resolve: { alias: { 'argon2-browser': false } }`, with `target: 'node24'`.
- **Vite and Rollup:** both names in `external`. For Vite, build with `ssr` and `noExternal: true`.
- **Next.js** has [a setting of its own](OFFICIAL_X402_SERVER.md#with-nextjs), and leaves the packages in `node_modules`.

One thing is missing outside of the code: a place in the specification. The
[draft](SCHEME_EXACT_ZENON.md) is complete, but nobody has proposed it to the x402 project.
