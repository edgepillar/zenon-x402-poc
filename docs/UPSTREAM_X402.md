# Mapping this PoC to the official x402 SDK

This repository intentionally keeps the runnable demo dependency-light and implements the x402 v2 HTTP wire shape directly. An upstream-quality integration should use `@x402/core` instead of maintaining its own HTTP helpers.

The [draft specification](SCHEME_EXACT_ZENON.md) describes the payment itself. A
[short list](X402_SUPPORT.md) says which parts of x402 work with ZNN.

## Proposed package API

```ts
import { x402Client } from '@x402/core/client';
import { ExactZenonScheme } from '@x402/zenon/exact/client';

const client = new x402Client()
  .register('zenon:*', new ExactZenonScheme(zenonSigner));
```

The client part exists in this repository. [`ExactZenonScheme`](../src/x402-exact-zenon-client-scheme.js)
takes an `ExactZenonClient`, which holds the wallet and the chain policy, instead
of a bare signer. The [page for buyers](OFFICIAL_X402_CLIENT.md) shows how a program uses it.

- The official client pays only in tokens that `setSpendControls` allows. ZNN is
  not pegged to the dollar, so the scheme names no default asset.
- The official client does not compare the resource in the offer with the address
  you asked for. The example does.
- One challenge is paid once. If the reply is unclear, send the same payment again.
  [`StoredZenonPayments`](../src/stored-zenon-payments.js) keeps it for a program that
  may stop in between.
- Pay one offer at a time with each account. Each block of a Zenon account builds on
  the one before it, so the provider refuses the second of two parallel payments.
  `StoredZenonPayments` makes the payments of one program take turns.

Server:

```ts
import { x402ResourceServer } from '@x402/core/server';
import { ExactZenonScheme } from '@x402/zenon/exact/server';

const server = new x402ResourceServer(facilitatorClient)
  .register('zenon:*', new ExactZenonScheme());
```

This part exists as [`ExactZenonServerScheme`](../src/x402-exact-zenon-server-scheme.js).

Facilitator:

```ts
import { x402Facilitator } from '@x402/core/facilitator';
import { registerExactZenonScheme } from '@x402/zenon/exact/facilitator';

const facilitator = new x402Facilitator();
registerExactZenonScheme(facilitator, {
  networks: ['zenon:<experimental-reference>'],
  rpcUrl: '...',
});
```

This part exists as [`ExactZenonFacilitatorScheme`](../src/x402-exact-zenon-facilitator-scheme.js).
It [runs inside of the server](OFFICIAL_X402_SERVER.md#the-facilitator) or as a command of its own. The official
facilitator passes on the chosen offer and the payment, but not the challenge. A
Zenon payment signs the resource, so the facilitator takes the resource from the
payment, and the server scheme compares it with the resource that the server sells.

No canonical Zenon network identifier is asserted here. The current PoC label `zenon:testnet` is descriptive only and must not be used as authenticated chain identity.

## Official interoperability compatibility matrix

The evidence below is pinned to `@x402/core@2.23.0`. `EXECUTED` means that this repository's tests exercise the named public surface. It does not mean official Zenon scheme or network registration, complete stable-v2 compatibility, or production readiness.

| Slice | Status | Public surface | Evidence | Boundary |
| --- | --- | --- | --- | --- |
| Official HTTP codecs | EXECUTED | `@x402/core/http` codecs | `test/official-x402-http-interop.test.js` | Partial HTTP wire interoperability in mock/local tests. |
| Official client registration and HTTP lifecycle | EXECUTED | `@x402/core/client` `x402Client` and `x402HTTPClient`; `@x402/core/schemas` `PaymentRequiredV2Schema` | `test/official-x402-client-interop.test.js`, `test/x402-exact-zenon-client-scheme.test.mjs` | Version-pinned registration, selection, spend-control, and HTTP lifecycle characterization. The second test signs real blocks and pays the provider command on a synthetic node. |
| Official resource-server registration and upfront lifecycle | EXECUTED | `@x402/core/server` `x402ResourceServer` and `x402HTTPResourceServer`; `@x402/core/http` codecs; `@x402/core/schemas` `PaymentRequiredV2Schema` | `test/official-x402-resource-server-interop.test.js` | Version-pinned registration and upfront settlement characterization through a test-local bridge. |
| Direct official client-to-resource-server composition | EXECUTED | `@x402/core/client` `x402Client` and `x402HTTPClient`; `@x402/core/server` `x402ResourceServer` and `x402HTTPResourceServer`; `@x402/core/http` codecs; `@x402/core/schemas` `PaymentRequiredV2Schema` | `test/official-x402-client-resource-server-interop.test.js` | In-memory composition with independently bound client and server contexts. |
| Official facilitator registration | EXECUTED | `@x402/core/facilitator` `x402Facilitator`; `@x402/core/server` `HTTPFacilitatorClient`, `x402ResourceServer` and `x402HTTPResourceServer`; `@x402/core/client` `x402Client` and `x402HTTPClient` | `test/simple-commands.test.mjs` | Verification and upfront settlement over HTTP with real blocks on a synthetic node. The public callbacks omit the challenge, so the server scheme checks the resource. |

Selected-offer object identity continuity is characterized only for the pinned 2.23.0 runtime and is not a general public guarantee. The direct composition test keeps independently detached, test-local client and server contexts and crosses their boundary only through public `PAYMENT-REQUIRED`, `PAYMENT-SIGNATURE`, and `PAYMENT-RESPONSE` artifacts.

All evidence is mock/local only. Tests use local loopback where applicable, while direct composition is in-memory; no live chain or real funds are used. Absent or empty extension-container compatibility does not enable non-empty extensions. The local malformed-payment HTTP 400 lane and PoC-specific recovery HTTP 409 lane remain local behavior, not official behavior claims.

The facilitator needs no hidden context: the signed payment carries the resource, and the server scheme compares it before settlement. Dependency upgrades, CI setup, production adapters, official package implementation or publication, upstream issue filing, a canonical network identifier, authenticated chain identity, live-chain integration, hardware wallets, and Phase 2C remain out of scope.

## Local supported-offer negotiation boundary

The current PoC does not replace the official registered-scheme-handler model. Its dependency-light HTTP client uses an internal, immutable `paymentCapabilities` descriptor solely to route among advertised offers for the injected payment client. The built-in mock and live clients each declare their exact local Zenon network and `upfront` flow; wrappers must explicitly copy the descriptor for multi-offer support. This descriptor is a local compatibility mechanism, not a proposed substitute for `@x402/core` registration interfaces.

Every offer first receives generic stable-v2 structural validation. Selection preserves advertised order and skips structurally valid alternatives that do not match the client's x402 version, scheme, network, and exact `upfront` flow. A matching route then receives complete strict Zenon validation; failure invalidates the challenge before payment construction. Descriptor-less clients retain single-offer behavior but reject multi-offer challenges as ambiguous.

Selection performs no speculative payload construction, signing, SDK initialization, RPC, PoW, settlement, or resource delivery. For both single-offer and multi-offer challenges, payment construction receives a detached internal view containing only the selected offer. Success and recovery retain the untouched original challenge, so mutation of the client-owned view cannot change the authoritative resource or selected requirement. The missing-flow compatibility option remains confined to the single-offer Phase 2A characterization lane. This boundary does not establish complete stable-v2 compatibility, official registration, a canonical Zenon network identifier, Phase 2C activation, or hardware-wallet support.

## Local ResourceInfo metadata boundary

The strict local profile requires `ResourceInfo.url`. `description` and `mimeType` are optional strings, and empty strings are accepted for interoperability with official server defaults. `serviceName` is an optional 1–32 character printable-ASCII string. `tags` is an optional array containing zero through five printable-ASCII strings of 1–32 characters each. `iconUrl` is optional and, when present, must be a non-empty absolute HTTP or HTTPS URL of at most 2048 JavaScript UTF-16 code units with a hostname and no non-empty username or password. Selection, payment construction, intent binding, journal persistence, reload, success, and recovery preserve exact field presence, `tags: []`, tag order, duplicate multiplicity, and the original accepted `iconUrl` string without normalization. Buyer and server equality use the same strict representation; a valid but mismatched submitted resource fails with the current `402` challenge before facilitator invocation.

`iconUrl` remains inert metadata: the PoC neither normalizes nor fetches, renders, probes, resolves DNS for, or otherwise dereferences it. Parser-accepted IP literals, localhost and private hostnames, public hostnames, and internationalized hostnames are not rejected solely by host class. This is not an SSRF-safety claim for future dereferencing. Malformed types, descriptors, and overlength strings use the private `400` lane; correctly typed strings that fail the strict URL policy remain `402`. Explicit `null`, unknown ResourceInfo members, non-empty extensions maps, and valid mismatches also remain unsupported in the `402` lane; the PoC-specific uncertain-settlement lane remains `409`.

At the top-level wire envelope, an absent `extensions` property and an empty plain-object `extensions: {}` are treated as equivalent. Pinned `@x402/core@2.23.0` clients also return a `PaymentPayload` with an own enumerable data property `extensions: undefined` when no server or client extension exists; local PaymentPayload validation treats only that in-memory representation as absence. JSON transport omits the undefined property while preserving the empty object. `PaymentRequired.extensions: undefined` remains rejected. Malformed containers and unsafe descriptors use the private `400` lane, while `null` and non-empty well-formed maps use the unsupported-policy `402` lane. This is empty-container compatibility only: the PoC does not add or advertise the empty field by default, register, negotiate, execute, or echo extensions, or change payment-intent binding, signing, settlement, journal, or recovery behavior. It is not a claim of broader stable-v2 support.

The schemes for the official packages are different. They leave extensions, and offers for other networks, to the official client and server. A [test](../test/official-packages.test.mjs) sells through them with two extensions and next to USDC.

Pinned `@x402/core@2.23.0` paid-phase `PaymentRequired` objects may contain an own enumerable data property `error: undefined`. Local validation accepts an absent `error`, that exact undefined shape, or a string including the empty string. JSON omits undefined values while preserving empty strings. Explicit `null`, accessors, non-enumerable properties, and other value types remain unsupported. The field is informational and excluded from payment-intent binding; this narrow compatibility does not claim complete stable-v2 support or change signing, settlement, or delivery behavior.

The earlier ResourceInfo compatibility slice did not itself require a schema bump, and rollback across an `iconUrl`-bearing record must still retain that additive ResourceInfo reader. Current journals may be schema v1 or v2 under the separate retention/tombstone contract below. The ResourceInfo slice changes no dependency, signing, SDK, RPC, PoW, settlement, or delivery semantics and makes no complete stable-v2, official-registration, or production-readiness claim. Phase 2C, hardware wallets, and authenticated live-chain identity remain separate and deferred.

## Malformed paid-request boundary

The local HTTP server distinguishes definitely malformed submitted input from payment policy and settlement outcomes. Missing payment receives the ordinary `402` challenge. A present payment header with invalid transport encoding, excessive size or depth, a malformed V2 envelope, wrong required container or primitive types, or invalid primitive encoding for a declared local Zenon route receives a fixed private `400` response without `PAYMENT-REQUIRED` or `PAYMENT-RESPONSE`. Structurally valid but unsupported versions, routes, flows, optional members, local policy values, and exact-requirement mismatches remain `402`; rejected settlement also remains `402`, while uncertain settlement retains the PoC-specific `409` reconciliation response.

The pinned official package defines no 8 KiB x402 header cap. This PoC independently applies an inclusive 8,192 raw UTF-8 byte limit to each Base64 `PAYMENT-REQUIRED`, `PAYMENT-SIGNATURE`, and `PAYMENT-RESPONSE` value while retaining separate decoded JSON guards. It is a stricter local transport policy, not an upstream or stable-V2 mandate, and it does not add an aggregate HTTP header-section budget.

This boundary follows the normative HTTP transport distinction. It does not claim exact behavioral parity with the released TypeScript resource server, complete stable-V2 compatibility, or broader extension support.

## Why a signed prepared block is a reasonable v1 payload

The proposed mapping follows a general exact-payment pattern: the client creates and signs a chain-specific transaction, serializes it into the x402 mechanism payload, and the facilitator verifies and settles it. This repository does not locally verify behavior of any official chain-specific package.

Zenon does not require a facilitator fee-payer signature for a normal transfer. Instead, the buyer can prepare the complete signed account block, including Plasma/PoW, and the facilitator only publishes it.

That keeps the facilitator unable to redirect or increase the payment: recipient, amount, token, account-chain position, data, Plasma/PoW fields and signature are all part of the Zenon block commitment.

The selected `PaymentRequirements.extra` must also commit a versioned chain profile containing the exact `chainIdentifier` and genesis Momentum hash. The signed block commits the chain identifier directly, while the x402 intent digest commits the complete requirement and genesis identity. A future facilitator must authenticate that profile against its chain session; comparing a node self-report or network label is insufficient.

The canonical payment amount range is `1` through `2^255 - 1` atomic units. Wire implementations should reject non-canonical decimal spellings before SDK parsing.

## Recommended upstream split

Do not put Zenon-specific validation inside x402 core.

`@x402/core` should continue to know only the generic types and registration lifecycle. All of the following belong in `@x402/zenon`:

- Zenon address parsing
- ZTS parsing
- account-block hashing
- ed25519 verification
- frontier checks
- Plasma / PoW validation policy
- Zenon RPC publish/confirmation
- default-asset declarations

The client and facilitator interfaces should also make uncertain publication recoverable without encouraging a second payment. After `publish()` returns its asynchronous request promise, every promise rejection is reconciled by exact transaction lookup. If the exact block is not observed, the result remains `SUBMISSION_OUTCOME_UNKNOWN` whether the rejection appears to be a timeout, transport failure, or node-side refusal. A synchronous throw before the request promise is returned is a definite local pre-submission failure.

## Recovery semantics

This PoC uses evidence-oriented internal states:

- `VALIDATED`;
- `SUBMISSION_ACKNOWLEDGED`;
- `SUBMISSION_OUTCOME_UNKNOWN`;
- `MOMENTUM_INCLUDED`;
- `DELIVERY_PENDING`;
- `DELIVERED`.

`MOMENTUM_INCLUDED` is intentionally narrower than `FINAL` and does not imply merchant receipt. The recipient's receive account block remains separate.

The local PoC has an optional live-only confirmation-depth extension. `ZENON_MINIMUM_MOMENTUM_CONFIRMATIONS` absent, empty, or canonical string `1` preserves wire absence and an effective value of one. Canonical strings `2` through `30` emit numeric `extra.minimumMomentumConfirmations`. On the wire, absence means one and a present value must be a numeric integer from 2 through 30; explicit numeric `1` is noncanonical. Other environment or wire representations fail before effects, and mock mode neither reads the variable nor accepts the field. This is not an upstream x402 standard.

Under Option A, `maxTimeoutSeconds` budgets only first inclusion. The first exact inclusion is persisted immediately. Below the signed `N`, delivery remains `NONE` and the server returns an authenticated same-payment HTTP `409` with `PAYMENT-RESPONSE`, no `PAYMENT-REQUIRED`, `payment_reconciliation_required`, and `reuse_and_reconcile_same_payment`. A later identical payment request performs at most one fresh exact-hash lookup after readiness; it never creates, signs, replaces, or republishes a payment. Only a higher count for the same inclusion hash, height, and timestamp tuple strengthens the durable record. Equal, lower, drifting, absent, or unavailable observations retain the strongest evidence and authorize nothing. Generic clients may not retry this PoC extension, so non-default `N` requires explicit PoC retry support.

`SUBMISSION_ACKNOWLEDGED` and `SUBMISSION_OUTCOME_UNKNOWN` never republish; only the existing `VALIDATED` exact-block path remains idempotently publishable. The journal reauthenticates the full accepted requirement against the persisted payment-intent preimage under its writer lock before every delivery-claim early return. This adds no journal schema, record, checksum, or tombstone change; schema v2 and default-one compatibility remain. Configuration rotation is fail-closed, and rollback to a reader that cannot enforce unresolved threshold-bearing records is unsupported.

The count is one operator-trusted node observation, and delivery is eligible only when that observed count is at least the signed threshold. This is not protocol finality, canonicality or reorganization safety, authenticated chain identity, independent attestation, recipient receive, or spendability. Evidence version 1 remains default-one-only and rejects any explicit `minimumMomentumConfirmations` before filesystem, runtime, SDK, RPC, wallet, signing, payment, or publication effects. A future non-default-threshold evidence format needs a new version and separate design. This locally tested tranche executed no new live payment and makes no new evidence, release, activation, finality, or production-readiness claim. Issue #81 remains separate, deferred, and nonblocking; Phase 2C remains deferred.

While an official x402 extension is unresolved, the PoC returns HTTP `409` plus `PAYMENT-RESPONSE` and `retrySamePayment: true` for an uncertain or pending outcome. The body instructs the client to reuse and reconcile the same payment. This is an experimental compatibility extension, not a claim that x402 v2 standardizes that status.

The local PoC also supports an opt-in retention-abandonment profile. `reconciliationRetentionMs` defaults to `null`, accepts only 3,600,000 through 2,592,000,000 milliseconds, and is evaluated from persisted `createdAt` only by explicit serial maintenance calls of at most 64 entries. There is no environment activation, scheduler, CLI, request/startup hook, background worker, distributed lock, or mandated cadence. Backward clock movement delays terminalization and a forward jump can terminalize early.

Maintenance uses exact transaction lookup only: included and unconfirmed evidence strengthens the active record, unavailable lookup retains it, and only exact absence after age can atomically create a tombstone. The payer queue is acquired before the process-global SDK owner and both remain held through the final journal CAS, so the exclusion claim is same-process only. Existing tombstones are rechecked by exact hash and first late inclusion is retained as journal evidence without automatically delivering, retrying, refunding, crediting, releasing the resource, or authorizing replacement.

An exact tombstone match uses response-only HTTP `402` with a bound `PAYMENT-RESPONSE`, fixed `payment_reconciliation_terminal`, no `PAYMENT-REQUIRED`, and no retry or buyer recovery owner. This local wire profile represents retention abandonment, not inclusion, finality, supersession, or replacement permission. Malformed, mismatched, additional, accessor-backed, and dual-header candidates for the new reason remain outcome unknown locally. The existing dual-header `payment_settlement_failed` lane and PoC-specific `409` lane are unchanged. The installed official parser classifies the response-only shape as settlement failure and prioritizes `PAYMENT-RESPONSE` when both headers are present; those tests characterize one pinned package version and do not standardize this profile or claim official Zenon support, release, or activation.

A first-class package should define an interoperable recovery response that preserves transaction and payment-intent identity, prevents automatic replacement payment, and allows a delivered response to be replayed safely. A transaction hash alone must never authorize a different resource or requirement.

## Prepaid service-credit extension boundary

Only the funding transaction uses the Zenon `exact` and `upfront` settlement shape. The inactive mock-only adapter can convert one exact synthetic `zenon:mock` settlement into a bounded local service-credit grant and meter many subsequent API calls against it. Those calls are provider-local entitlement use, not separate x402 payments or Zenon transfers.

The completed capability module derives a domain-separated commitment from a canonical client Ed25519 public key and verifies proof of possession over a separately domain-separated request message. That signature binds the model version, grant and request identifiers, method, route, canonical body digest, selected content type, and `maxCostUnits`. The module handles no private key or raw bearer preimage, exports no signing operation, and does not establish human, wallet, settlement, or chain identity.

The completed standalone HTTP module accepts only exact `POST /service-credit/v1/execute` with an empty body and a canonical authorization proof, then returns only a fixed JSON result code. It fully validates and freezes one boot-time grant-admission snapshot, so later grants require handler reconstruction. Each handler permits 64 request starts per second and eight active executions with no queue or callback timeout. It verifies proof and maximum cost, then uses the durable reserve, begin, callback, and complete lifecycle with fixed replay and conservative unknown outcomes. These limits are not shared across processes or hosts.

The completed activation adapter captures one exact trusted mock verifier, authority profile/version/record digest, store, and clock. It accepts only synthetic `zenon:mock`, `exact`, `upfront`, first-use `MOMENTUM_INCLUDED` evidence with `deliveryState: "NONE"`; the signed payer must be the holder. The payer-signed `PaymentRequired.resource.tags` carries the fixed marker and two exact halves of a domain-separated grant-funding commitment. That commitment binds verifier-policy identifiers, immutable offer funding/cost-policy identifiers and versions, provider/service/resource/offer scope, holder and client-key commitment, exact units and expiry, scheme/flow/network/profile, and asset/amount/payee. The adapter recomputes the exact payment-resource digest, exact selected-requirement digest, payment-intent over the full one-offer resource-and-requirement envelope, signed transaction-data binding, authorization key, source-settlement identity, and canonical transaction reference. Description text has no funding authority.

`activateGrantFromTrustedRecord` is a privileged model/store composition operation. Holding the raw model or store handle is grant-minting and administration authority; its name is not a cryptographic access boundary. It must never be exposed through HTTP, to clients, or to client-controlled callbacks. The standalone HTTP module does not reference it and uses only already-created grants in its validated boot snapshot. Only the mock adapter verifies untrusted activation input.

The `deriveCost` callback and funding-policy implementation remain trusted server code. Their semantics are not hashed or authenticated; only their declared immutable identifiers and versions are bound. A semantic change must use a new policy identifier or version and a new offer version, and this model cannot detect reuse of an old identity for changed code. The exact `totalUnits` and expiry are still payer-signed, while each service request separately signs its `maxCostUnits` ceiling.

State schema v2 embeds one immutable activation record in each grant and atomically commits the activation plus `ACTIVE` grant in one SQLite transaction. Exact replay has no revision change; changed settlement, transaction, capability, activation, or grant bindings conflict before mutation. Hydration rejects corrupt, duplicate, orphaned, inconsistent, or noncanonical records. State-v1 databases are rejected without migration, downgrade, or deletion; the unchanged one-row SQLite envelope and `user_version` remain physical schema version 1. Expiry is checked before verification and again in the transaction. Positive settlement followed by expiry or definite pre-commit failure returns `SERVICE_CREDIT_ACTIVATION_SETTLED_NOT_GRANTED`; any failure after commit is attempted returns `SERVICE_CREDIT_ACTIVATION_OUTCOME_UNKNOWN`, quarantines the store, claims neither success nor rollback, and is never retried automatically. Recovery requires reopen and explicit exact re-verification.

These modules remain inactive and do not register an official x402 scheme or extension, consume live facilitator settlement callbacks, or participate in the current `/paid` lifecycle. The mock adapter neither accepts the operator-trusted live record nor establishes authoritative live chain identity, finality, recipient receipt, or production activation. It performs no key generation or recovery, wallet, RPC, signing, publication, refund, redemption, administration, general response persistence, distributed exactly-once execution, cross-store transaction, or multi-host coordination. Any future network exposure requires authenticated transport and authorization-proof and identifier redaction from logs.

This design must not be called official `batch-settlement`, a trustless channel, or portable value. It supplies no escrow, payer-enforceable refund, independent redemption, transferable balance, or multi-provider settlement. Depleted or expired credit may result in a new ordinary x402 funding challenge only under a separately specified and implemented HTTP profile; the current fixed service-credit route does not create that challenge.

## Facilitator persistence boundary

The current dependency-free settlement journal is deliberately limited to one writer in one process on one host. Schema v1 remains readable until the first successful tombstone conversion atomically writes schema v2; rollback to a v1-only reader is then unsupported. Tombstones have a fixed separate capacity of 4096, remain within the file-size bound, participate permanently in replay and uniqueness checks, and are never evicted or archived automatically. The separate SQLite service-credit store, mock activation adapter, capability verifier, and HTTP handler are inactive offline entitlement references; they neither replace this settlement journal nor satisfy the production persistence boundary. An upstream production integration needs a transactional settlement and entitlement store shared by every service instance, distributed coordination, and a resource-specific delivery policy. Neither an indexer nor a full node alone provides the atomic boundary between observed payment and protected-resource side effects.
