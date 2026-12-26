# What works with ZNN

x402 has a specification and official packages. This list says which parts of them work with ZNN
today. Everything here is limited to the testnet.

**Test** means that a test of this repository runs it after every change, with a synthetic Zenon
node. The tests use the versions 2.35.0 and 2.23.0 of the official packages for JavaScript, 2.32.0
for Python and 2.35.0 for Go. The payments on the public testnet used 2.23.0 for JavaScript, and
[a later one](https://explorer.testnet.zenon.info/transaction/1f80099d020d25bcaf22f3e538afd282f943a24b4cfcdbda0bdb5f3f91c6f6b1)
used 2.35.0.

**Paid** leads to a transaction on the public testnet, made with free coins on 23 December 2026.

| Part of x402 | Works with ZNN | Proof |
| --- | --- | --- |
| Shops with Express or plain Node | [Yes](OFFICIAL_X402_SERVER.md) | Test, paid ([Express](https://explorer.testnet.zenon.info/transaction/1707b8b10febab3a7dc21a093849c3093ad4eeb83cb54ed53536b5800856c680), [Node](https://explorer.testnet.zenon.info/transaction/0283ee71f1b0085e73935a237857bd647a39591f859bcaf4d65267c49e78af8f)) |
| Shops with Hono or Fastify | Yes, with the same scheme and facilitator | Test, paid ([Hono](https://explorer.testnet.zenon.info/transaction/05c81f4948792a1dd3df5682466594cc777001f50a0604557217027c42265979), [Fastify](https://explorer.testnet.zenon.info/transaction/c814aba76d7d6731b1e868508544b119763f0cc195d9accb85201dfdc0cfc8a7)) |
| Shops with Next.js | [Yes](OFFICIAL_X402_SERVER.md#with-nextjs) | Test |
| Shops in Python with Flask or FastAPI | [Yes](PYTHON_X402_SERVER.md) | Test, paid ([Flask](https://explorer.testnet.zenon.info/transaction/df45e4415d2689df913127bc1d5349bda8f198bef6d168a6cae3bb72dee5c3f7), [FastAPI](https://explorer.testnet.zenon.info/transaction/7a812c6bf9a190f95eb77e5c6c121a111598f8c07f290ba4c453f44ea058457f)) |
| Shops in Go | [Yes](GO_X402_SERVER.md) | Test, [paid](https://explorer.testnet.zenon.info/transaction/6be135c82498051fb899ede6ee27d94091f9cc93499ac63f33fd3c34deeee9b2) |
| Buyers with `fetch` | [Yes](OFFICIAL_X402_CLIENT.md) | Test, paid ([ours](https://explorer.testnet.zenon.info/transaction/1707b8b10febab3a7dc21a093849c3093ad4eeb83cb54ed53536b5800856c680), [official](https://explorer.testnet.zenon.info/transaction/8d350ac15f9c24540fe6ebda4ade86b727a91c1944b4899a130ba146169140db)) |
| Buyers with axios | Yes, for [shops that you trust](OFFICIAL_X402_CLIENT.md#with-the-official-x402-client) | Test, [paid](https://explorer.testnet.zenon.info/transaction/05c81f4948792a1dd3df5682466594cc777001f50a0604557217027c42265979) |
| Buyers in other languages | [Through a local proxy](OFFICIAL_X402_CLIENT.md#from-other-languages) | Test with Python, [paid](https://explorer.testnet.zenon.info/transaction/9b82e62de985aa89601ad6c04bd9ff209a8a5e6bfea1169fb728e50281fb4a91) |
| AI agents that buy from any shop | [Yes](AGENT_WALLET.md), with an MCP server as their wallet | Test, [paid](https://explorer.testnet.zenon.info/transaction/c4e8165a23d2bbcc3e072ad7bd5799796815d4d753c18232f172795414a90fea) |
| Paid tools over MCP | [Yes](PAID_MCP_TOOLS.md), also for clients that cannot pay | Test, paid ([agent](https://explorer.testnet.zenon.info/transaction/ec254b07da5d18bb78628cd9212bb6d21f56cb056de8c2b7065e51d524fdce7a), [proxy](https://explorer.testnet.zenon.info/transaction/0d306467667a8b149ea225fd00bfb80496c6d923d89b445090176ab93fe7ffde)) |
| Paid tasks between agents over A2A | [Yes](PAID_AGENTS.md) | Test, [paid](https://explorer.testnet.zenon.info/transaction/a0e30468ddc501d4f762e8dc5a6dc37de9a03ce6d31f34cb7068a64f592554dc) |
| Your own facilitator | [Yes](OFFICIAL_X402_SERVER.md#the-facilitator), in the shop or as a program of its own | Test, paid ([in the shop](https://explorer.testnet.zenon.info/transaction/1707b8b10febab3a7dc21a093849c3093ad4eeb83cb54ed53536b5800856c680), [on its own](https://explorer.testnet.zenon.info/transaction/6be135c82498051fb899ede6ee27d94091f9cc93499ac63f33fd3c34deeee9b2)) |
| Other tokens of the network, also with 18 decimals | [Yes](OFFICIAL_X402_SERVER.md#settings) | Test |
| ZNN next to USDC in one shop | [Yes](OFFICIAL_X402_SERVER.md#next-to-usdc) | Test |
| Extensions Bazaar, `payment-identifier` and `offer-receipt` | Yes | Test |
| Extensions `sign-in-with-x`, `builder-code` and gas sponsoring | No, they are made for Ethereum or Solana | |
| Payment flow `upfront` | Yes | Test, [paid](https://explorer.testnet.zenon.info/transaction/0283ee71f1b0085e73935a237857bd647a39591f859bcaf4d65267c49e78af8f) |
| Payment flow `authorization` | No, for [these reasons](SCHEME_EXACT_ZENON.md#open-questions) | |
| Splits between several recipients | No. Such an offer is refused, as the specification demands | Test |
| Schemes other than `exact` | No. For many small requests there are [credits](CREDITS.md) | |
| Facilitators for several networks | [Yes](OFFICIAL_X402_SERVER.md#the-facilitator), one line adds Zenon | Test |
| Public facilitators, such as the one of x402.org | No, none of them has added it | |
| Shops in Java | No. The official Java package speaks only version 1 of x402 | |
| Linux and macOS | Yes | Test |
| Windows | Yes, but not the [prepaid provider](PREPAID_PROVIDER.md) | Test |

[One command](PUBLIC_TESTNET_PAYMENT.md#pay-in-every-other-way) made these payments, and does the
same for you. It also paid for [credits](https://explorer.testnet.zenon.info/transaction/d76aa2d2a680d56ebf83e97c8956735e987ec8ca023b9935c431f3ecfb8c5988)
and for a [prepaid grant](https://explorer.testnet.zenon.info/transaction/7e7a4dc336715a873f9221fd134868e9b1453dc10703895f57b8312f1fbd4a97)
with 100 requests, and without a proof of work [from fused QSR](https://explorer.testnet.zenon.info/transaction/17cd505d3017332aacc8c0b6ee8337ec6a5dda2ee5535900d872b5780ea3529e).
The [record](evidence/public-testnet-2026-12-23.json) has every block and says what each payment was
for. One person owned both sides, and test coins have no value.

## The parts of the package

```sh
npm install github:edgepillar/zenon-x402-poc
```

npm writes the exact state into your `package-lock.json`, so nothing changes until you install it again.
Each part has a name and types for TypeScript:

| Name | For | What it gives |
| --- | --- | --- |
| `zenon-x402-poc/fetch` | Buyers | `createZenonFetch`, a `fetch` that pays |
| `zenon-x402-poc/credit-fetch` | Buyers | `createZenonCreditFetch`, a `fetch` that buys [credits](CREDITS.md) |
| `zenon-x402-poc/wallet` | Buyers | `openZenonWallet`, a wallet with limits for the official client |
| `zenon-x402-poc/exact/client` | Buyers | `ExactZenonScheme` for the official client |
| `zenon-x402-poc/offers` | Buyers | `onlyOwnOffers` for the official `fetch` wrapper |
| `zenon-x402-poc/purchases` | Buyers | `readPurchases`, what a wallet has paid for |
| `zenon-x402-poc/exact/server` | Shops | `ExactZenonServerScheme` for the official server |
| `zenon-x402-poc/facilitator` | Shops | `createZenonFacilitator`, and the scheme for a facilitator that you already have |
| `zenon-x402-poc/paid-replies` | Shops | `PaidReplies` and `acceptUsedPayments`, for replies that get lost |
| `zenon-x402-poc/credits` | Shops | `X402Credits`, many requests for one payment |
| `zenon-x402-poc/node-http` | Shops | `createListener` and `takePayment`, for plain Node |
| `zenon-x402-poc/sales` | Shops | `readSales`, what a shop has sold |

The paths below `zenon-x402-poc/src/` still work for older programs. They can change at any time.

One thing is missing outside of the code: a place in the specification. The
[draft](SCHEME_EXACT_ZENON.md) is complete, but nobody has proposed it to the x402 project.
