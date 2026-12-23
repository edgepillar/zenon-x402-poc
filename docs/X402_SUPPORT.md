# What works with ZNN

x402 has a specification and official packages. This list says which parts of them work with ZNN
today. Everything here is limited to the testnet.

**Test** means that a test of this repository runs it after every change, with a synthetic Zenon
node. The tests use version 2.23.0 of the official packages for JavaScript, 2.32.0 for Python and
2.35.0 for Go. On 23 December 2026 the programs also ran with 2.35.0 for JavaScript.

| Part of x402 | Works with ZNN | Proof |
| --- | --- | --- |
| Shops with Express or plain Node | [Yes](OFFICIAL_X402_SERVER.md) | Test |
| Shops with Hono or Fastify | Yes, with the same scheme and facilitator | Test |
| Shops with Next.js | [Yes](OFFICIAL_X402_SERVER.md#with-nextjs) | Test |
| Shops in Python with Flask or FastAPI | [Yes](PYTHON_X402_SERVER.md) | Test |
| Shops in Go | [Yes](GO_X402_SERVER.md) | Test |
| Buyers with `fetch` | [Yes](OFFICIAL_X402_CLIENT.md) | Test |
| Buyers with axios | Yes, with the same scheme | Test |
| Buyers in other languages | [Through a local proxy](OFFICIAL_X402_CLIENT.md#from-other-languages) | Test with Python |
| AI agents that buy from any shop | [Yes](AGENT_WALLET.md), with an MCP server as their wallet | Test |
| Paid tools over MCP | [Yes](PAID_MCP_TOOLS.md), also for clients that cannot pay | Test |
| Paid tasks between agents over A2A | [Yes](PAID_AGENTS.md) | Test |
| Your own facilitator | [Yes](OFFICIAL_X402_SERVER.md#the-facilitator), in the shop or as a program of its own | Test |
| ZNN next to USDC in one shop | [Yes](OFFICIAL_X402_SERVER.md#next-to-usdc) | Test |
| Extensions Bazaar, `payment-identifier` and `offer-receipt` | Yes | Test |
| Extensions `sign-in-with-x`, `builder-code` and gas sponsoring | No, they are made for Ethereum or Solana | |
| Payment flow `upfront` | Yes | Test |
| Payment flow `authorization` | No, for [these reasons](SCHEME_EXACT_ZENON.md#open-questions) | |
| Splits between several recipients | No. Such an offer is refused, as the specification demands | Test |
| Schemes other than `exact` | No. For many small requests there are [credits](CREDITS.md) | |
| Facilitators for several networks | [Yes](OFFICIAL_X402_SERVER.md#the-facilitator), one line adds Zenon | Test |
| Public facilitators, such as the one of x402.org | No, none of them has added it | |
| Shops in Java | No. The official Java package speaks only version 1 of x402 | |
| Linux and macOS | Yes | Test |
| Windows | Yes, but not the [prepaid provider](PREPAID_PROVIDER.md) | Test |

On 23 December 2026 the official client also paid an official server with coins, on the public
testnet: [this transaction](https://explorer.testnet.zenon.info/transaction/0283ee71f1b0085e73935a237857bd647a39591f859bcaf4d65267c49e78af8f).
[One command](PUBLIC_TESTNET_PAYMENT.md) does the same for you.

One thing is missing outside of the code: a place in the specification. The
[draft](SCHEME_EXACT_ZENON.md) is complete, but nobody has proposed it to the x402 project.
