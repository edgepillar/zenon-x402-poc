# Draft of `scheme_exact_zenon.md`

> This is a draft for the specifications of the
> [x402 repository](https://github.com/x402-foundation/x402/tree/main/specs/schemes/exact).
> It describes what this repository implements. Nobody has proposed it there yet. The
> [last section](#open-questions) lists what a proposal would have to settle.

# Scheme: `exact` on `Zenon`

## Versions supported

- ❌ `v1`
- ✅ `v2`

## Supported networks

- `zenon:testnet`: the public testnet. The namespace `zenon` is not registered. The
  testnet is reset from time to time, so every offer also names its chain in
  `extra.zenonChain`.

## Summary

The client signs one complete Zenon account block of the type user send. It transfers
the exact amount of one token to the recipient. The facilitator only relays the block.
It cannot change the amount, the token or the recipient, and it needs no wallet. Zenon
is feeless. Instead of a fee, the client pays with Plasma: with fused QSR, with a proof
of work, or with both.

This **facilitator-submitted** method uses the `upfront` flow: settle, run the handler,
respond.

- **Fee payer:** self-funded by the client, which provides the Plasma of the block. That
  costs no token, so there is no fee to sponsor, and the facilitator only relays.
- **Replay primitive:** the next position in the account chain of the client, which is
  its address, `height` and `previousHash`. All transactions of the account share it.
  Only one payment built on the same block can settle, so a client has one pending
  payment at a time. Other activity of the account can invalidate a payment, but with
  `upfront` never after the handler has run.
- **Validity window:** none. A signed block stays valid until the account chain moves
  on. The client invalidates an unused payment with another block at the same height.
  A facilitator MUST send a block only as the answer to a `/settle` request. It MAY keep
  the block until the payment has an outcome.
- **Duplicate submission:** not distinguishable. The network knows a block by its hash
  and takes it once. A facilitator therefore MUST deduplicate settlements itself.

## `PaymentRequirements` for `exact`

```json
{
  "scheme": "exact",
  "network": "zenon:testnet",
  "asset": "zts1znnxxxxxxxxxxxxx9z4ulx",
  "amount": "100000",
  "payTo": "z1qpn8lst2e79eqzmezm3qsqlt0e0vxs0m962w6g",
  "maxTimeoutSeconds": 60,
  "extra": {
    "paymentFlow": "upfront",
    "poc": true,
    "settlement": "account-block",
    "zenonChain": {
      "version": 1,
      "chainIdentifier": "73404",
      "genesisMomentumHash": "e4dbf88a917a8c3c283b854ff5e378a860b5c9949ab495f4ddf8d7fa58dd0a47"
    }
  }
}
```

- `amount` MUST be a decimal string of atomic units from 1 to 2^255 - 1.
- `asset` MUST be a token standard, Bech32 with the prefix `zts`.
- `payTo` MUST be a user address, Bech32 with the prefix `z`.
- `maxTimeoutSeconds` limits how long the facilitator waits for the first momentum. A
  momentum is the block of the network that includes account blocks, about every ten
  seconds.
- `extra.paymentFlow` MUST be `upfront`.
- `extra.zenonChain` MUST name the chain: its identifier and the hash of its first
  momentum. Two chains can have the same identifier, for example a testnet before and
  after a reset.
- `extra.minimumMomentumConfirmations` is optional, from 2 to 30. It is the number of
  momentums that must confirm the payment. Without it, one is enough.
- `extra.poc` and `extra.settlement` mark this experimental format.
- Any other field in `extra` asks for something that this method does not have. The client
  and the facilitator MUST refuse it instead of ignoring it. With `extra.splits`, for
  example, one recipient would get the parts of all the others.

## PaymentPayload `payload` field

```json
{
  "x402Version": 2,
  "resource": {
    "url": "https://api.example.com/weather",
    "description": "Weather report",
    "mimeType": "application/json"
  },
  "accepted": {
    "scheme": "exact",
    "network": "zenon:testnet",
    "asset": "zts1znnxxxxxxxxxxxxx9z4ulx",
    "amount": "100000",
    "payTo": "z1qpn8lst2e79eqzmezm3qsqlt0e0vxs0m962w6g",
    "maxTimeoutSeconds": 60,
    "extra": {
      "paymentFlow": "upfront",
      "poc": true,
      "settlement": "account-block",
      "zenonChain": {
        "version": 1,
        "chainIdentifier": "73404",
        "genesisMomentumHash": "e4dbf88a917a8c3c283b854ff5e378a860b5c9949ab495f4ddf8d7fa58dd0a47"
      }
    }
  },
  "payload": {
    "salt": "8c2745e1822c84cf8f1ab0f5f82f878a4b73d4e12d8f0097454cf96b05c59e8a",
    "intentDigest": "d8858028a3473a08f7e175bb7b80d741e828b36148e3f5294bf492264a29a484",
    "transaction": {
      "version": 1,
      "chainIdentifier": 73404,
      "blockType": 2,
      "hash": "0d4b0696b4b24c712dac14447b93f91d9824e77ced5ccaff315802185c599502",
      "previousHash": "b5c2602160d9a2157b6cd545bbf62f784c837cc4b1790e84c210ebfb76bb7491",
      "height": 8,
      "momentumAcknowledged": {
        "hash": "f50d8ec1fbd64a5189bd470cc2374b2a69673264af1c293da039ca0f0e86efba",
        "height": 121547
      },
      "address": "z1qqa36d95fmm7zngnwmqey9xkjjlk4u9e9qjtjy",
      "toAddress": "z1qpn8lst2e79eqzmezm3qsqlt0e0vxs0m962w6g",
      "amount": "100000",
      "tokenStandard": "zts1znnxxxxxxxxxxxxx9z4ulx",
      "fromBlockHash": "0000000000000000000000000000000000000000000000000000000000000000",
      "data": "2IWAKKNHOgj34XW7e4DXQegos2FI4/UpS/SSJkoppIQ=",
      "fusedPlasma": 0,
      "difficulty": 1000000,
      "nonce": "00000000001df72e",
      "publicKey": "t39ikZsS1DgnDgsk7b1sqixvMyE+1BIcW4DC48lwq6M=",
      "signature": "i1S5Ro8+e4E8jtjYPgMyFY6O0HBxTbl74Z6sZZ+t6pNx80W2MatX2H+CCmGa+LTkij3p9+TtJ1/mBUDL/nhjBw=="
    }
  }
}
```

`payload.transaction` is the signed account block in the JSON form of a Zenon node.
Hashes and the nonce are lower case hexadecimal. `data`, `publicKey` and `signature`
are Base64. Every value of this example is correct, but its proof of work is smaller
than the network demands, and the account does not exist.

### Intent digest and salt

The block commits to the offer and to the resource. Its `data` MUST be the SHA-256 hash
of this object as canonical JSON ([RFC 8785](https://www.rfc-editor.org/rfc/rfc8785)):

```text
{ "x402Version": 2, "resource": <resource>, "accepted": <accepted>, "salt": <salt> }
```

`payload.intentDigest` repeats the hash in hexadecimal. The `extensions` of a payment are not
part of the digest, so the block does not prove them.

`payload.salt` MUST be 32 random bytes in hexadecimal, new for every payment. The client
keeps it with the payment until the payment has an outcome. The server and the
facilitator MUST NOT publish it.

### Block hash and signature

The hash is SHA3-256 over these fields. Integers are big endian.

| Field | Bytes |
| --- | --- |
| `version`, `chainIdentifier`, `blockType` | 8 each |
| `previousHash` | 32 |
| `height` | 8 |
| `momentumAcknowledged.hash`, `momentumAcknowledged.height` | 32, 8 |
| `address`, `toAddress` | 20 each |
| `amount` | 32 |
| `tokenStandard` | 10 |
| `fromBlockHash` | 32 |
| SHA3-256 of nothing, for the missing descendant blocks | 32 |
| SHA3-256 of `data` | 32 |
| `fusedPlasma`, `difficulty`, `nonce` | 8 each |

The signature is Ed25519 over the 32 bytes of the hash. The address is a zero byte and
the first 19 bytes of the SHA3-256 hash of the public key.

## `/supported`

The facilitator names its chain in `extra`:

```json
{
  "x402Version": 2,
  "scheme": "exact",
  "network": "zenon:testnet",
  "extra": {
    "paymentFlow": "upfront",
    "poc": true,
    "settlement": "account-block",
    "zenonChain": {
      "version": 1,
      "chainIdentifier": "73404",
      "genesisMomentumHash": "e4dbf88a917a8c3c283b854ff5e378a860b5c9949ab495f4ddf8d7fa58dd0a47"
    }
  }
}
```

The server MUST copy these fields into its offers without a change. It MAY add
`minimumMomentumConfirmations`.

## Account requirements

- **Client.** The account owns the amount, so it has received at least one transfer before.
  It also needs Plasma for the block: fused QSR, a proof of work, or both.
- **Recipient.** The account may be new. A transfer waits until its recipient receives it.
- **Facilitator.** It needs no account.

## Facilitator verification rules

A facilitator MUST enforce these rules on `/verify`, and again on `/settle` before it
sends the block. The first six need no node.

1. **Requirements.** `x402Version` is 2, and `accepted` equals the requirements.
2. **Block.** It has version 1, block type 2, the chain identifier of
   `extra.zenonChain` and a zero `fromBlockHash`.
3. **Transfer.** `toAddress`, `tokenStandard` and `amount` equal `payTo`, `asset` and
   `amount`.
4. **Intent.** `data` is the intent digest of the resource, the requirements and the
   salt. A payment without a salt is not valid.
5. **Signature.** The hash, the address and the signature are correct.
6. **Proof of work.** The first 8 bytes of
   `SHA3-256(nonce ‖ SHA3-256(address ‖ previousHash))`, read as a little endian
   integer, are at least `2^64 - floor(2^64 / difficulty)`. A `difficulty` of 0 claims
   no work.
7. **Chain.** The node is synchronized and follows the chain in `extra.zenonChain`.
8. **Position.** `height` is one more than the newest block of the account, and
   `previousHash` is the hash of that block. The first block has height 1 and a zero
   hash. No other unconfirmed block of the account competes.
9. **Acknowledged momentum.** `momentumAcknowledged` is a momentum of this chain and
   not older than the one that the previous block acknowledges.
10. **Plasma.** `W = floor(difficulty / 1500)` is the Plasma from the proof of work, and
    `B` is the base Plasma from the node, 23,176 for a payment. With active Dynamic
    Plasma, `F` and `P` are `nextFusionPrice` and `nextWorkPrice` of the newest
    momentum, and `(fusedPlasma × P + W × F) × 1000 ≥ F × P × B`. Without it,
    `fusedPlasma + W ≥ B`. The account has the fused Plasma, already at the acknowledged
    momentum. An earlier block of the account uses its Plasma until a momentum includes it.
11. **Funds.** The account owns the amount.

Some servers check a payment again when its client comes back after `settlement_pending`. If the
facilitator has sent the payment itself, and nobody has got anything for it yet, `/verify` SHOULD
then accept the payment although it is no longer the next block of its account.

The facilitator cannot know what the server sells. The server MUST compare `resource`
in the payment with its own resource.

The client MUST refuse an offer whose `resource` is not the address that gave it. If the
client asked another site, which sent it on to this address, the client MUST NOT send the
payment to that first site. The first site could use the payment itself.

### Error reasons

| Reason | Meaning |
| --- | --- |
| `invalid_x402_version`, `invalid_network` | Another version or chain |
| `invalid_payment_requirements` | `accepted` differs from the requirements |
| `invalid_payload` | A malformed payment or block |
| `invalid_exact_zenon_recipient_mismatch`, `invalid_exact_zenon_asset_mismatch`, `invalid_exact_zenon_amount_mismatch` | Rule 3 |
| `invalid_exact_zenon_intent_mismatch` | Rule 4 |
| `invalid_exact_zenon_signature` | Rule 5 |
| `invalid_exact_zenon_plasma` | Rules 6 and 10 |
| `invalid_exact_zenon_chain_state` | Rules 8 and 9 |
| `insufficient_funds` | Rule 11 |
| `invalid_exact_zenon_resource_mismatch` | The server sells another resource |
| `unexpected_verify_error`, `unexpected_settle_error` | The node gave no usable answer, or it does not know the acknowledged momentum yet. The same payment can still be good |
| `settlement_pending` | The network may have the block, but too few momentums confirm it |
| `duplicate_settlement` | The payment was already used |

## Settlement

1. The facilitator records the payment, then sends the block with
   `ledger.publishRawTransaction`.
2. If the answer is unclear, it looks the block up by its hash. A node finds it that way only
   after a momentum has included it. The facilitator MUST NOT ask for another payment.
3. A node can refuse a block that passed all rules, because no question to it shows the Plasma at
   an older momentum. If its answer means that the block can never be good, the facilitator reports
   the reason from the table. Otherwise the client would send the same payment for ever.
4. It reports success when enough momentums confirm the block. `transaction` is the
   block hash, and `payer` is the address.
5. If that takes longer than `maxTimeoutSeconds`, it reports `settlement_pending` with
   the block hash. The client sends the same payment again later. A server can ask once more right after this answer. The
   facilitator SHOULD then repeat it, because another wait would take twice as long as the offer says.
6. If the network then has neither the block nor another one in its place, the block got lost on its
   way. The facilitator SHOULD send the same block again. An account has only one block at each
   height, so the client cannot pay twice.
7. The network can replace its newest momentums, and a node does not take back the blocks of a momentum
   that it removes. So a facilitator that waits for more confirmations looks the block up again each time.
   If another momentum has it now, the confirmations count from there. If none has it, step 6 applies.

```json
{
  "success": true,
  "payer": "z1qqa36d95fmm7zngnwmqey9xkjjlk4u9e9qjtjy",
  "transaction": "0d4b0696b4b24c712dac14447b93f91d9824e77ced5ccaff315802185c599502",
  "network": "zenon:testnet"
}
```

```json
{
  "success": false,
  "errorReason": "settlement_pending",
  "transaction": "0d4b0696b4b24c712dac14447b93f91d9824e77ced5ccaff315802185c599502",
  "network": "zenon:testnet"
}
```

### Duplicate settlement and state (required)

A server delivers for every success. Each payment MUST therefore succeed only once, also for
two requests at the same time and after a restart of the facilitator.

A Zenon node takes the same block twice without an error, so the network cannot say who sent
it first. The facilitator MUST record a payment before it sends the block. It MUST refuse a
payment that is already on the network and not in its record. This keeps the state small:

- The record matters only until the payment has an outcome. After that, every facilitator
  finds the block on the network and refuses it. A server can change its facilitator at any
  time, and old records can be deleted.
- A lost record never leads to a second delivery. But a payment without an outcome is then
  refused although the client has paid, so the record SHOULD survive a restart.
- Facilitators that serve the same resource at the same time MUST share the record, because
  two of them could send the block at the same moment. Only one of them may then mark the
  payment as used. Reading the record first and writing it afterwards is not enough.

### Lost replies

A client cannot tell a lost reply from a lost request. It sends the same payment again,
never a new one. It SHOULD do the same if the server reports a success and an error of its own, such as the HTTP status 500: the
server can then try its work again for this payment. If the payment was used, the facilitator reports `duplicate_settlement`, and
the client has paid without a reply. It MAY then forget this payment and pay anew for the next
request. A server that wants to repeat its reply uses the extension
[`payment-identifier`](https://github.com/x402-foundation/x402/blob/main/specs/extensions/payment_identifier.md).

A server can also refuse a payment that it has sent. Before a client pays again, it MUST ask a node
for the block at the `height` of the payment. If that is the payment, the network has it, with or
without a momentum. If a momentum has another block there, the payment can never succeed.

A payment names the resource, but not the method or the body of a request. The server SHOULD
bind its reply to both.

## Security considerations

- **Another chain.** The block names the chain identifier, and the intent digest also
  covers the genesis hash. A payment for a chain with the same identifier fails.
- **Transport.** Whoever sees a payment on its way to the server can use it first. The
  resource MUST be an HTTPS address or a tool of an MCP server, such as `mcp://tool/report`.
  The name of a tool says nothing about the connection, so the client has to choose a safe one.
- **Swapped goods.** The digest ties the payment to one offer for one resource. The client MUST
  refuse an offer for another address or tool than the one it asked for. Otherwise a server
  could pass on the offer of another one and use the payment there. An offer may leave out the
  query of an address.
- **Another request at the same address.** A payment names the resource and the offer, but not the method,
  the body or a header of the request. The price can depend on all of them. While a server compares each payment
  with its offers for the current request, a cheap payment buys nothing expensive. A server that also takes a
  payment for an offer that it does not make any more, for example after a new price, MUST make sure that it was for the
  same method, and MUST NOT do so if anything else than the resource can change the price. Otherwise a client pays for a cheap request
  whose handler fails, and then uses the same payment for an expensive one at the same address.
- **Copied payments.** Everybody can read the block on the network, and the offer is
  public. Without a secret, a stranger could rebuild the payment and collect the goods
  while the client still waits for the momentum. The salt is this secret. It also hides
  what the client bought.
- **Parallel payments.** Each payment builds on the block before it, so an account pays one
  offer at a time. With the `upfront` flow it is free again after the next momentum, however
  long the handler takes.
- **Refused payments.** A server that refuses a payment still has it, and the block stays
  valid until the account makes another one. A client that limits its spending counts it.
- **No refund.** Nobody can take back a block. If the handler fails after the
  settlement, the seller tries again for the same payment, or returns the amount with a new transaction.
- **Receiving.** The amount leaves the client with the momentum. The recipient spends
  it after a receive block of its own.
- **Trust.** A facilitator believes its node. More confirmations make a replaced
  momentum less likely. They are not finality.

## Open questions

The x402 repository has a specification for a similar network since 8 December 2026:
[Atto](https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_atto.md)
has no fees either, a chain for each account, and a proof of work. It answers some of these
questions.

- **Network identifier.** The namespace needs a registration. For Atto, a pending one was
  enough. A reference that contains the start of the genesis hash, as Bitcoin has it, would
  also separate a testnet from the one before its reset. `extra.zenonChain` could go then.
- **Payment flow.** x402 prefers `authorization`: verify, run the handler, settle. The
  client then pays nothing if the handler fails. On Zenon the account of the client would be
  locked until the handler is done, and the risk moves to the seller, because another block of
  the client can invalidate the payment meanwhile. Atto uses this flow and names the risk.
- **A second method.** Since 16 December 2026, x402 has
  [`transaction-proof`](https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_transaction_proof.md) for every
  network: the client sends the transfer itself and then proves it. That family is for payers who cannot sign a payment without sending it. A
  Zenon account can, so this draft stays with a block that the facilitator sends. It checks the offer, the funds and the Plasma before any money
  moves, so a refused payment costs nothing, and it needs no record of a payment after its outcome. A wallet app that only sends could use the
  other method. Zenon would need a short binding for it: the `commitment` mode with its 32 bytes in `data`, the hash of the block as
  `transactionId`, and a momentum that contains the block as finality. Nobody has built that.
- **The content of a request.** A payment names the resource, but not the method or the body. `transaction-proof` has an optional hash of
  the request in the offer, `extra.requestHash`, for the same gap. The intent digest covers all of `extra`, so such a field would bind a payment on Zenon
  too, without another rule for the block. A client then also knows what an open payment was for.
- **Validity window.** A maximum age of the acknowledged momentum could give payments
  an expiry that the facilitator enforces. Atto does this with the time in its block.
- **Fields without a use.** Every field of an x402 payment should be necessary. A final version
  drops `extra.poc`, `extra.settlement` and `payload.intentDigest`, which repeats `data`.

## In this repository

The [client](../src/x402-exact-zenon-client-scheme.js),
[server](../src/x402-exact-zenon-server-scheme.js) and
[facilitator](../src/x402-exact-zenon-facilitator-scheme.js) schemes follow this draft
with the official packages. On a chain without Dynamic Plasma they leave two checks to
the network: rule 10, and whether the chain has the acknowledged momentum. A
[test](../test/scheme-exact-zenon-draft.test.mjs) recomputes the example from the rules
above, without the code of this repository.

On 23 December 2026, payments [on the public testnet](PUBLIC_TESTNET_PAYMENT.md#what-this-does-and-does-not-show)
followed this draft. Their records have every block, its proof of work and the salt, so everybody can
check them.

Our servers can also [repeat a reply](OFFICIAL_X402_SERVER.md) without an identifier. The same
payment is enough, because only the client knows its salt.
