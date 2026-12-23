# What works with ZNN

x402 has a specification and official packages. This list says which parts of them work with ZNN
today. Everything here is limited to the testnet.

**Test** means that a test of this repository runs it after every change. **Tried** means that it
ran once, on 23 December 2026, with version 2.35.0 of the official packages, or 2.32.0 for Python.
Both use a synthetic Zenon node.

| Part of x402 | Works with ZNN | Proof |
| --- | --- | --- |
| Shops with Express or plain Node | [Yes](OFFICIAL_X402_SERVER.md) | Test |
| Shops with Hono, Fastify or Next | Yes, with the same scheme and facilitator | Tried |
| Shops in Python with Flask | [Yes](PYTHON_X402_SERVER.md) | Test |
| Shops in Python with FastAPI | Yes, with the same class | Tried |
| Buyers with `fetch` | [Yes](OFFICIAL_X402_CLIENT.md) | Test |
| Buyers with axios | Yes, with the same scheme | Tried |
| Buyers in other languages | [Through a local proxy](OFFICIAL_X402_CLIENT.md#from-other-languages) | Test with Python |
| Paid tools over MCP | [Yes](PAID_MCP_TOOLS.md), also for clients that cannot pay | Test |
| Your own facilitator | [Yes](OFFICIAL_X402_SERVER.md#the-facilitator), in the shop or as a program of its own | Test |
| ZNN next to USDC in one shop | [Yes](OFFICIAL_X402_SERVER.md#next-to-usdc) | Test |
| Extensions Bazaar and `payment-identifier` | Yes | Test |
| Payment flow `upfront` | Yes | Test |
| Payment flow `authorization` | No, for [these reasons](SCHEME_EXACT_ZENON.md#open-questions) | |
| Splits between several recipients | No. Such an offer is refused, as the specification demands | Test |
| Schemes other than `exact` | No. For many small requests there are [credits](CREDITS.md) | |
| Public facilitators, such as the one of x402.org | No, they do not know Zenon | |
| Shops in Go or Java, payments over A2A, other extensions | Not tried | |

Two things are missing outside of the code:

- **A real payment.** [One command](PUBLIC_TESTNET_PAYMENT.md) makes one on the public testnet. So
  far, nobody has run it with coins.
- **A place in the specification.** The [draft](SCHEME_EXACT_ZENON.md) is complete, but nobody has
  proposed it to the x402 project.
