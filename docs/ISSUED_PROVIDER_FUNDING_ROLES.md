# Issued-provider funding roles

Source candidate for the one-funding, one-grant API-credit provider. The
[purchase test](../test/purchase-commands.test.mjs) runs these roles with a
synthetic node. The single operator command is documented in
[the source command contract](ISSUED_PROVIDER_OPERATOR_CLI.md); Linux and full
G1/G2 acceptance remain OPEN.

`createIssuedProviderNativeFundingRoles` takes an actual borrowed
`SettlementJournal` constructed with immutable `existingOnly: true`, the
original upfront requirement and service selection, the explicit existing
operator-trusted testnet policy/RPC/timeout, a 0..16 pending budget, an explicit
pendingObservationMode and the native owner's current-admission check. It
constructs the real `ExactZenonFacilitator` for the owned provider's
funding.official configuration. Its challenge validator returns only void.
The first verify/settle retains its original separate operational authority.
No arbitrary verifier, settlement callback, module path, implicit environment
or mock facilitator is selected.

The official core accepts only plain x402 results. The facilitator's own results
also carry journal fields and a hidden `then`, so the roles translate them:

| Facilitator evidence | Official result |
| --- | --- |
| Enough confirmations | succeeded |
| Published or included, but not enough confirmations | pending |
| Publication uncertain, or reconciliation abandoned | unknown |
| Stopped before the publication | failed |

A pending payment is not lost. The provider replies BOUND without a receipt, and
RESUME continues the observation.

JOURNAL_ONLY retains the existing original-journal reader. Bootstrap version 1
always selects this mode and rejects new mode fields. Bootstrap version 2
requires JOURNAL_ONLY or ORIGINAL_RPC explicitly. ORIGINAL_RPC is permitted only
for FRESH and UNPAID; restored RECORDED/JOURNAL/WITNESSED modes cannot regain
live pending continuation. RUN still refuses missing journals, and nonempty ones
before the payment.

The selected pending observer captures the same payload, requirement and
challenge, compares all eight original journal fields and applies the original
confirmation threshold. ACK remains PENDING. In JOURNAL_ONLY mode no fresh
chain read is produced; absent a separately admitted journal update it may
remain pending or exhaust its original budget.

[Explicit ORIGINAL_RPC](ORIGINAL_FUNDING_CHAIN_OBSERVER.md) uses the same actual
facilitator's fixed payer queue, owned SDK session/readiness, one original-hash
ledger lookup and existing journal CAS. It checks the returned full block/hash
with the existing validator. Only ACK-to-inclusion or a stronger count for the
same Momentum can update the original record, followed by exact revision and
record readback. Missing/opaque/changed records and contradictory inclusion
cannot become settlement success. General reconciliation maintenance and its
worklist/tombstone policy are never the pending fallback. There is no new
publication, signature, record creation, grant activation or delivery entry.

The real pending intake reserves its durable observation before invoking this
callback. The separate observer binds one tuple and admits at most the original
0..16 local entries without refund. Concurrent entry is refused. A failed or
opaque queue/read/RPC/CAS receipt keeps HELD. Stop is requested before the same
provider closes, fences queued or late work and never grants retry, rebind or
restart. The owned SDK session remains its own closer. Roles borrow the journal
and never close it or assert physical release.

## Public testnet epochs

The public testnet is wiped from time to time, and every reset starts a new
chain. The provider selects one pinned epoch by its exact name, event ID and
endpoint. It compares the chain identifier and the height-2 momentum of the
connected node with the profile and refuses any other network.

`PUBLIC_TESTNET_EPOCHS` in the [profile module](../src/zenon/operator-trusted-testnet-profile.js)
lists the epochs since 24 September 2026:

| Field | Current epoch |
| --- | --- |
| `profileName` | `public-testnet-epoch-2026-12-26t12-15-56-694z-v1` |
| `eventId` | `2026-12-26T12:15:56.694Z` |
| `rpcEndpoint` | `wss://rpc.testnet.zenon.info/` |
| Chain identifier | 73404 |
| Genesis momentum | `31be176083f8df9f416786d2d5519d9b3df4f467839e9015568307b040fa54f9` |

The selection uses the acknowledgements of the reset-epoch profile. After the
next reset the provider refuses the network until its epoch is listed. This
command says whether that has happened, and prints the entry to add:

```sh
node scripts/describe-testnet-epoch.mjs
```

It reads the [published node plan](https://testnet.zenon.info/node-plan.json), the
published genesis, and heights 1 and 2 of the node over TLS. The profile tests
check the entry, the example settings and the table above.

These values come from the node itself. Nobody recomputed the genesis hash from
the published genesis, and a match does not authenticate the node.

On 26 December 2026, two and a half hours after the reset, a check with this profile
passed at the public endpoint. It signed one payment with a new, empty key. The key had
no Plasma, so the payment needed a proof of work. The facilitator accepted the chain
identity, the asset, the signature, the proof of work and the price, and refused the
payment only because the key has no coins. The payment was never sent. Eleven hours after
the reset, a provider sold its [grant](evidence/public-testnet-2026-12-26.json#L1014) with this
profile, and with the one before it [another](evidence/public-testnet-2026-12-23.json#L917).

A proof of work can take longer than the ten seconds between two momentums, so a
payment may acknowledge an earlier momentum. It must pay the current price. A payer
with fused Plasma needs no proof of work.

## Selection and trust

Only the repository's explicit historical/current/DP testnet policy selectors
are admitted, retaining the original acknowledgements and matching chain
profile. DP selections retain their exact event/endpoint and reset-epoch
expected payer. Plaintext remote RPC, credentials, URL aliases and missing
settings are refused. Operator trust does not authenticate a running network,
binary, genesis, active rules, canonicality or finality. G3a and applicable DP
G3b acceptance remain separate and OPEN.

The purchase test covers the actual SDK, core, SQLite, HTTPS and pipes for one
grant and 100 calls with a synthetic node. Linux acceptance, a live network and
physical release have not been executed. Existing native evidence keeps its
original source/runtime scope; source changes do not extend its qualification.
