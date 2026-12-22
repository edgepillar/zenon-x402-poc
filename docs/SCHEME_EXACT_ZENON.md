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

- **Fee payer:** nobody. The client provides the Plasma of the block.
- **Replay primitive:** the next position in the account chain of the client, which is
  its address, `height` and `previousHash`. All transactions of the account share it.
  Only one payment built on the same block can settle, and other activity of the
  account can invalidate a payment.
- **Validity window:** none. A signed block stays valid until the account chain moves
  on. The client invalidates an unused payment with another block at the same height.
  A facilitator MUST send a block only as the answer to a `/settle` request.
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
    "intentDigest": "ab0fe20d6dc96cae489b5ed014fd7709bf83c450241076bb1757de07589634d2",
    "transaction": {
      "version": 1,
      "chainIdentifier": 73404,
      "blockType": 2,
      "hash": "6244d12dd9d49f6cbd34c0d31d653047952bf16a5bdcfcbcab1525e5491e47ab",
      "previousHash": "b5c2602160d9a2157b6cd545bbf62f784c837cc4b1790e84c210ebfb76bb7491",
      "height": 8,
      "momentumAcknowledged": {
        "hash": "f50d8ec1fbd64a5189bd470cc2374b2a69673264af1c293da039ca0f0e86efba",
        "height": 121547
      },
      "address": "z1qpqc8a473rn25e7fn9qs7eswkdl240d4c742ql",
      "toAddress": "z1qpn8lst2e79eqzmezm3qsqlt0e0vxs0m962w6g",
      "amount": "100000",
      "tokenStandard": "zts1znnxxxxxxxxxxxxx9z4ulx",
      "fromBlockHash": "0000000000000000000000000000000000000000000000000000000000000000",
      "data": "qw/iDW3JbK5Im17QFP13Cb+DxFAkEHa7F1feB1iWNNI=",
      "fusedPlasma": 0,
      "difficulty": 1000000,
      "nonce": "00000000003b01bf",
      "publicKey": "c+sqppCnjYaDJqQtEa7qMBxaE6XHh/xtDXi7E+f8br0=",
      "signature": "0Zng2vt/g+akeOKH8LdJNpFrC/c+f6lDuzJmBE4PJ/z1W+s0ylNJbQYfaiyBGu/J0gqnC0gd56WhswF21zWZBQ=="
    }
  }
}
```

`payload.transaction` is the signed account block in the JSON form of a Zenon node.
Hashes and the nonce are lower case hexadecimal. `data`, `publicKey` and `signature`
are Base64. Every value of this example is correct, but its proof of work is smaller
than the network demands, and the account does not exist.

### Intent digest

The block commits to the offer and to the resource. Its `data` MUST be the SHA-256 hash
of this object as canonical JSON ([RFC 8785](https://www.rfc-editor.org/rfc/rfc8785)):

```text
{ "x402Version": 2, "resource": <resource>, "accepted": <accepted> }
```

`payload.intentDigest` repeats the hash in hexadecimal.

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

## Facilitator verification rules

A facilitator MUST enforce these rules on `/verify`, and again on `/settle` before it
sends the block. The first six need no node.

1. **Requirements.** `x402Version` is 2, and `accepted` equals the requirements.
2. **Block.** It has version 1, block type 2, the chain identifier of
   `extra.zenonChain` and a zero `fromBlockHash`.
3. **Transfer.** `toAddress`, `tokenStandard` and `amount` equal `payTo`, `asset` and
   `amount`.
4. **Intent.** `data` is the intent digest of the resource and the requirements.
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
    `fusedPlasma + W ≥ B`. The account has the fused Plasma.
11. **Funds.** The account owns the amount.

The facilitator cannot know what the server sells. The server MUST compare `resource`
in the payment with its own resource.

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
2. If the answer is unclear, it looks the block up by its hash. It MUST NOT ask for
   another payment.
3. It reports success when enough momentums confirm the block. `transaction` is the
   block hash, and `payer` is the address.
4. If that takes longer than `maxTimeoutSeconds`, it reports `settlement_pending` with
   the block hash. The client sends the same payment again later.

### Duplicate settlement (required)

A server delivers for every success. Each payment MUST therefore succeed only once,
also for two requests at the same time and after a restart of the facilitator. All
facilitator processes that serve one resource MUST share this record. A facilitator
SHOULD refuse a payment that is already on the network if its record does not know it.

## Security considerations

- **Another chain.** The block names the chain identifier, and the intent digest also
  covers the genesis hash. A payment for a chain with the same identifier fails.
- **Swapped goods.** The digest ties the payment to one offer for one resource.
- **Parallel payments.** Each payment builds on the block before it. An account pays
  one offer at a time.
- **No refund.** Nobody can take back a block. If the handler fails after the
  settlement, the seller has to return the amount with a new transaction.
- **Receiving.** The amount leaves the client with the momentum. The recipient spends
  it after a receive block of its own.
- **Trust.** A facilitator believes its node. More confirmations make a replaced
  momentum less likely. They are not finality.

## Open questions

- **Network identifier.** The namespace needs a registration. A reference that contains
  the start of the genesis hash, as Bitcoin has it, would also separate a testnet from
  the one before its reset. `extra.zenonChain` could go then.
- **Payment flow.** x402 prefers `authorization`: verify, run the handler, settle. The
  client then pays nothing if the handler fails. On Zenon the risk moves to the
  seller, because another block of the client can invalidate the payment meanwhile.
- **Validity window.** A maximum age of the acknowledged momentum could give payments
  an expiry that the facilitator enforces.
- **Experimental markers.** A final version drops `extra.poc` and `extra.settlement`.

## In this repository

The [client](../src/x402-exact-zenon-client-scheme.js),
[server](../src/x402-exact-zenon-server-scheme.js) and
[facilitator](../src/x402-exact-zenon-facilitator-scheme.js) schemes follow this draft
with the official packages. On a chain without Dynamic Plasma they leave two checks to
the network: rule 10, and whether the chain has the acknowledged momentum. A
[test](../test/scheme-exact-zenon-draft.test.mjs) recomputes the example from the rules
above, without the code of this repository.
