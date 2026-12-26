# Issued-provider operator command: source candidate

```sh
node src/issued-provider-cli.js --profile-fd 3 --tls-fd 4 --input-fd 5 --output-fd 6 --bootstrap-ms 1000
```

To sell something without writing a profile and control requests by hand, see
[Sell prepaid requests on the public testnet](PREPAID_PROVIDER.md). To buy, see
[Buy prepaid requests on the public testnet](PREPAID_BUYER.md).

This is the single candidate provider entry for the existing one-funding,
one-grant, metered-call and exact-original-recovery application. The
[command test](../test/issued-provider-command.test.mjs) runs it on hosted Linux
from an installation with only the cataloged files. It starts, serves its
original challenge, reports its status and stops cleanly. The
[purchase test](../test/purchase-commands.test.mjs) takes one payment through it
on a synthetic node. It is not Linux support, installation, native integration,
economic acceptance, a deployment instruction or a completed G0/G1/G2 gate.
Existing successful native records retain their original source/runtime scope.

The entry accepts stable Node.js 24.x and 26.x on Linux/macOS x64 or arm64, no Node flags and unset
NODE_OPTIONS, NODE_PATH and NODE_PRESERVE_SYMLINKS. These metadata predicates are
compatibility checks, not binary authentication. `--help` imports no native
launcher, package admission, SDK, credential or file owner.

RUN first admits its separate fixed module catalog through the existing ordinary
resolve/load guard, then imports and checks the fixed native launcher before
adopting any descriptor. The provider catalog includes the existing pinned
SDK/core/Noble package rows and the explicit core/server entry. The buyer entry and package policy remain unchanged; its source graph and
catalog/reader are repinned for the original-only chain observer imported by
the shared facilitator. No installer, module path, loader choice,
mock mode or implicit operator environment is accepted. The native guard and
ordinary installed namespace remain unqualified; trusted early boot source and
unchanged runtime intrinsics are premises, not a hostile-process sandbox.

RUN and journal initialization require `READY` at opening, before importing
the selected launcher, before calling it and after it returns.
Only an explicit opening refusal prints
`ISSUED_PROVIDER_PACKAGES_REFUSED`. An unavailable admission module,
an uncertain opening or a failed check before entry prints
`ISSUED_PROVIDER_PACKAGES_UNKNOWN` followed by `ISSUED_PROVIDER_HELD`.
Both outcomes exit 4 without calling the launcher.

When the final read fails or returns anything other than `READY`, the CLI
prints only `ISSUED_PROVIDER_HELD` and exits 4. This suppresses success,
input refusal and profile diagnostics. A launcher import or execution
exception also produces the generic held diagnostic. The final check reads
the existing guard state. It cannot undo earlier journal writes, replies
or other work. No diagnostic authorizes retry, cleanup or journal reuse.

For a nonempty UTF-8 public profile that fails decoding, RUN can emit
`ISSUED_PROVIDER_PUBLIC_PROFILE_DECODE_FAILED` immediately before
`ISSUED_PROVIDER_HELD`. The exit code remains 4. A stop, a failed
cleanup or lost package readiness suppresses the extra line. Treat both
forms as held. The stage grants no retry or release authority. See the
[optional startup check](linux-acceptance/hosted.md#check-the-installed-provider-cli-before-supplying-tls-material).

## Input ownership

Supply four distinct, exclusive POSIX FIFO ends, owned by the operator and
distinct from stdin/stdout/stderr. The program creates no FIFO, discovers no
credential source and takes no secret-file path. All descriptor values are
canonical integers 3..1023. `bootstrap-ms` is explicit, 1..60000.

On macOS, supply anonymous pipes, for example from process substitution. Node
does not report the end of a named FIFO there, so the command would wait for
the rest of the profile until `bootstrap-ms` runs out.

The profile channel supplies canonical UTF-8 public JSON, at most 262144 bytes,
terminated by EOF. It is admitted before reading the separate TLS channel. The
TLS channel supplies two unsigned 32-bit big-endian lengths, followed by the
existing key bytes and certificate bytes, then EOF. Each byte field is 1..65536;
the complete frame is at most 131080 bytes. No private PEM string, generated key,
wallet key, mnemonic or secret environment variable is used. Owned TLS copies
are wiped after the actual owned provider has taken its independent copies;
this is source behavior, not verified native erasure or key-custody acceptance.

The control/output channels use canonical JSON lines and remain private operator
channels. Output may include original payment/grant/history DATA and must not be
published as a diagnostic. Stderr contains fixed status labels only. A local
write callback does not establish a remote receipt, delivery or settlement.

## Explicit new-journal setup

The same entry also has a distinct Linux-only source mode:

```sh
node src/issued-provider-cli.js --initialize-journal-fd 3 --output-fd 6 --bootstrap-ms 1000
```

This mode requires only two distinct exclusive operator-owned FIFO ends. It
reads at most 8192 canonical UTF-8 bytes then EOF, and writes one bounded local
JSON result. It never reads TLS material or creates an application, SQLite
store, payment, key, grant, SDK session or service authority. The ordinary fixed
provider package admission still precedes acquisition. macOS setup is refused;
RUN retains its existing Linux/macOS source compatibility predicate.

The public input is exactly providerJournalSetupVersion=1, journal,
expectedDevice and operationBudgetMs. journal contains directory, allowedRoot,
maxRecords (1..10000) and maxFileBytes (1024..4194304). directory must be one
canonical absolute direct child of allowedRoot. expectedDevice is the selected
device's canonical decimal identifier, not a default or mount authentication.
operationBudgetMs is 1..60000. No adoption, overwrite, recursion or cleanup flag
exists. The operator supplies an already existing private allowedRoot; this
mode does not provision a parent tree or repair permissions.

The Linux source opens that exact real operator-owned 0700 root, comparing its
selected device and identity. It creates only the new child with nonrecursive
mkdir. Linux /proc/self/fd paths anchor creation to the original open root and
child directory handles; mutable selected paths are rechecked. The two 0600
files use O_EXCL/O_NOFOLLOW, single-link checks, explicit bounded writes, file
and directory sync, exact readback and the same directory identity. Existing
paths are refused. Neither legacy load() nor its marker-adoption behavior is
used. The additive createSettlementJournalInitialization serializer uses the
actual journal's existing empty-state/checksum/validation/serialization code;
all old class methods and existingOnly behavior are unchanged. Actual codec
and filesystem compatibility remain source/parser-only, not DATA execution.

The setup protocol requests the original handle close once, marker/state before
child/root, and requires its clean closed view before INITIALIZED. Reentry,
partial writes, lost receipts, deadline expiry, unreturned/opaque borrowers and
unknown close remain HELD. There is no deletion, rename, automatic retry or
adoption of a prior partial attempt. A pending unknown borrower is retained
without a competing close. Late completion cannot restart setup or confer
service authority. SIGINT/SIGTERM handlers precede acquisition and retain the
existing sticky bootstrap/control stop selection. A lost output may follow
completed setup; it is not permission to rerun against the same directory.

The filesystem protocol has one operationBudgetMs deadline across its legs and
close. The outer command uses one bootstrap-ms observation window across input,
native admission checks, output and pipe close; new operations check that
window. These are callback observation limits, not OS syscall/sandbox bounds or
power-loss guarantees. Source identity checks do not establish cross-process
owner fencing. Physical release, real signals, Linux command execution,
native journal durability and the complete G1/G2 product acceptance remain OPEN.

## Funding close budget admission

funding.closeBudgetMs is an explicit integer from 1 through 1000 milliseconds.
The bootstrap now enforces the actual funding backend and operation-drain
helper's existing range, before TLS material or application stores are acquired.
It previously admitted up to 60000 although the backend would refuse anything
above 1000 later in construction. Oversized values are rejected, never clamped
or replaced with a default. The backend/drain code and their cooperative
observation semantics are unchanged. Other selected deadlines retain their own
bounds; this is not OS cancellation or physical-release qualification.

## Restore the original resource after expiry

FRESH and UNPAID use the original issuance preparer and actual clock. A new
issuance at or after the configured expiresAt is rejected. No expiry, terms,
clock or grant policy is refreshed or defaulted.

RECORDED, JOURNAL and WITNESSED now capture resource configuration without a
new-issuance clock decision. Previously the ordinary command applied the fresh
expiry check to every mode, refusing an expired original before it could open
the selected historical stores. The configuration-only candidate creates no
persisted issue, payment, verification receipt or grant and grants no authority.

The owned restored opener compares this candidate with the exact independently
pinned bound row before constructing the provider. It requires the original raw
authority record and digest, complete challenge, decoded payment-required frame,
selection and resource URL. Two exact bound-row reads must agree. Changed amount,
payee, asset, units, expiry or authority is refused; no row is repaired or
replaced. The actual recorded backend still separately checks the independently
selected outcome digest and original complete custody context before serving.
The early bound-row comparison does not claim to verify that outcome itself.

The existing actual fresh preparer, activation/verifier methods and grant clock
rules are unchanged. This permits restoration of original evidence; it does not
mint or reactivate an expired grant, erase a paid obligation, authorize dispatch,
prove delivery or authorize compensation. The separate late-payment/delivery
contract, real fresh-process reopen and full G0/G1/G2 acceptance remain OPEN.

Local controls use the actual pure configuration/mode/row functions with declared
synthetic authority, row and clock DATA. Actual SDK, SQLite, journal, TLS/socket,
keys/signatures, native command and physical release are not exercised.

## Explicit durable execution setup

The native source entry now requires providerBootstrapVersion=3. It keeps the
version-2 funding observation selection and adds executionSetup with exactly
ledgerId, policy and capacity. policy has policyId, policyVersion and
maxDurationMs. The selected service duration must fit that explicit 1..60000 ms
policy. Capacity is 100..serviceStore.maxRequests. For a new FRESH offer it
must also cover `funding.terms.totalUnits`. Each distinct successful request
costs one unit and permanently occupies one request and one execution slot.
For example, selling 101 units requires at least 101 request slots and 101
execution slots, even if the buyer plans to use only 100 in its first session.
Transport budgets apply separately. No ledger identity, policy or capacity is
generated or defaulted. Version-1/2 DATA decoders remain available
for historical inspection; native startup refuses them before reading TLS or
opening the journal/stores. A direct owned native application also requires the
explicit setup before opening its stores.

FRESH creates the new service store, registers the original offer, then reads
its actual durable snapshot. Only a missing execution contract may be initialized
using that exact revision and the existing initializeDurableExecution method.
One APPLIED acknowledgement, revision + 1, the exact initial contract and a
matching durable readback are required before opening intake or starting funding.
Previously this entry omitted initialization, although the real HTTP session
requires it when admitting the grant. An initialization error or lost result is
HELD; there is no retry, rollback, file replacement or implicit adoption.

RECORDED, JOURNAL and WITNESSED use one `getDurableLedgerSnapshot()` read
after the store's separate open validation. The provider compares the entire
selected offer and checks the execution ledger, policy, capacity, generation
and receipt history at that same revision. The snapshot describes the read
transaction only. It does not exclude later writes by another process.

On provider restart, the service ledger can be empty of grants when payment
binding preceded activation. If a grant exists, the provider checks its offer,
holder and capability commitment alongside the execution history before
opening intake. It then compares that same grant with the transaction in the
pinned intake row and the original challenge, including the purchased units,
expiry and authority profile. The provider derives the source settlement ID
from the bound Zenon transaction ID, authority profile ID, profile version
and authority record digest. Both the grant and its nested activation must
carry that ID, even when their own identifiers are internally consistent.
A mismatch stops startup before the listener opens. These checks neither
renew the grant nor authorize a service call.
The two stores are read separately. The comparison provides no cross-store
transaction or proof of an actual restart.

These modes receive no initializer port. Startup preserves units, executions and
sealed generations. Grant admission, dispatch and recovery remain separate. An
operator can [resolve interrupted requests](#resolve-interrupted-requests) after
startup.
The SQLite methods and their transaction contracts are unchanged.

The new setup owner and configuration seams are tested with declared memory
ports. Actual SQL initialization/readback, Linux startup, the native 100-call
scenario, physical release and full G0/G1/G2 acceptance remain OPEN. No native
program is executed by those DATA controls.

## Explicit public profile

All top-level fields are required:

`providerBootstrapVersion` (3 for native startup), `applicationMode`, `serviceStore`, `intakeStore`,
`offer`, `funding`, `service`, `transport`, `journal`, `chain`, `recovery`,
`witness`, `control` and the explicit `executionSetup` in version 3.

- `serviceStore` has databasePath, allowedRoot, busyTimeoutMs, maxStateBytes,
  maxOffers=1, maxGrants=1 and maxRequests=100..10000. `intakeStore` has its distinct
  databasePath/allowedRoot, ledgerDomain and maxChallenges. Database paths are
  canonical absolute direct children. Admission reserves the service database
  and its SQLite companions, plus the intake database and every sibling starting
  with its filename followed by a hyphen. The observer root, journal directory
  and selected witness directory must stay clear of those names. For example,
  an intake database named `funding` cannot share its parent with the observer.
  Its reserved `funding-` prefix would include the observer created during
  funding. The check covers the derived `funding-observer-<64 lowercase hex>.sqlite`
  names and their hyphen-prefixed companions before a transaction is selected.
  The process-local owner also checks each provider's two owned stores against
  the other provider's stores and observer names before opening either store.
  This comparison does not grant exclusive ownership of an observer directory.
  Native owners repeat path, private ownership and format admission.
  FRESH V3 checks the state limit twice before reading TLS material.
  Decoding rejects limits that cannot hold even the shortest successful
  request and execution pair for each unit. Once the authority profile and
  funding terms are known, the operator adds the grant with its nested activation, room
  for expiry or revocation after the last debit, and full-width execution clocks
  and revision. This check sizes a single grant without issuing one.
  It assumes the shortest distinct request IDs and one-unit ceilings. Use the
  [request planner](linux-acceptance/requests.md#plan-the-100-original-service-requests)
  to size the actual IDs and cost ceilings. Restored modes still validate the
  original terms without a fresh issuance clock or the new receipt reserve.
- For the fixed receipt policy, each proposed write with a pending execution
  must leave room for its successful result. The store checks the ledger
  and the complete envelope separately, including counters and remaining
  revision numbers. Each active grant on this policy also needs one byte
  and one revision for expiry or revocation, even after the final debit.
  Setup, new grants and ownership claims preserve this room. Closing the
  grant while a receipt is pending uses the reserve once.
  If preparation would exceed either limit, it rolls back
  before holding units or invoking the service. The owner returns
  `RECOVERY_REQUIRED`. An existing receipt can still be replayed.
  A previously filled store may need a higher limit to persist expiry or
  revocation. Historical completion and restart recovery do not require
  unused space beyond their actual writes. Logical
  byte checks cannot reserve disk space or guarantee a successful commit.
- `offer` is the existing complete model-v1 fixed offer. `funding` contains the
  public authorityRecord, complete five-field fixed terms, observerRoot,
  observerCatchUp, exact offer/holder/capability selection, resourceUrl,
  maxPendingReconciliations, maxIntakeAttempts and closeBudgetMs. No amount,
  payee, asset, expiration or unit total is defaulted; at least 100 units are
  explicit. Terms are never refreshed per call. Authority/chain/confirmation
  consistency is checked again by the actual native authority parser before
  opening the application stores. The existing resource preparer also checks
  exact resource/offer/terms/authority before TLS; FRESH also checks absolute expiry, while restored modes require the pinned original resource without a new issuance clock decision.
  Its candidate is not persisted or served; actual intake issuance still
  rechecks its own contract.
- `funding.maxIntakeAttempts` (1 to 16) counts only payments that carry the
  selected holder's signature and that the node accepts. Anyone can read the
  public challenge, so a forged payment returns 400 and uses no attempt. A
  payment after the expiry also returns 400 and does not hold the provider.
- The provider asks its node about a payment before it records it. A payment that
  the network would refuse, for example because the payer owns too little,
  returns 402 with the original challenge and the reason in `error`. If the node
  gives no answer, the reply is 503. Both change nothing: the buyer can send the
  same payment again or another one.
- Version 1 keeps the exact original funding fields and selects JOURNAL_ONLY.
  Version 2 requires one additional funding.pendingObservationMode field,
  exactly JOURNAL_ONLY or ORIGINAL_RPC. ORIGINAL_RPC is for FRESH and UNPAID;
  recorded, journal and witnessed recovery remain journal-only. There is no default RPC
  activation or broad maintenance fallback. See the
  [original-only observation contract](ORIGINAL_FUNDING_CHAIN_OBSERVER.md).
- `chain` is the existing explicit selection, RPC URL and timeout contract from
  [fixed funding roles](ISSUED_PROVIDER_FUNDING_ROLES.md). Trust acknowledgements,
  chain profile and any DP event/endpoint match the original requirement. This
  does not establish running-network, canonicality or finality acceptance.
- `transport` has origin, generation, the complete existing bounded HTTPS limit
  record and bind. Its fixed nonzero port equals the selected HTTPS origin port;
  funding is exactly origin plus `/funding`. Existing TLS material is separate.
  Request/connection-start budgets must explicitly cover at least 106 starts
  for the 100-call/replay scenario and protocol overhead; no limit is raised or
  defaulted on the operator's behalf. This is not a capacity claim.
  Both budgets count every start since the process began, and a connection
  counts even before TLS. Anyone who can reach the port can therefore use up a
  budget, and the listener then stays closed until a restart. The optional
  `startPeriodMs` (1000 to 86400000) renews both budgets after each period. A
  flood can still delay other clients, but the listener serves them again in the
  next period. It requires `metricsCounterLimit` 9007199254740991, because the
  counters cover the whole process. Set it for a provider that others can reach.
  With a period, `maxSocketsPerClient` and `maxConnectionStartsPerClient` keep one
  client from using up what all clients share. A client is an IPv4 address or an
  IPv6 network of 64 bits. A refused connection ends before TLS and does not count
  against the budgets. Leave both out behind a proxy, where all clients have the
  same address. They do not help against an attack from many addresses.
  FRESH needs room for four headers on the funding POST and five on
  the subsequent grant lookup. Before reading TLS material the provider
  checks both header sets against the per-request byte limit. The estimate
  counts the selected authority, funding terms and holder, fixed transaction
  widths and the shortest lookup ID. It includes separators and the final
  blank line. The same limit must fit the HTTP parser's separate count
  of the request target, names and values with one byte to spare. This
  requires 20 bytes above the raw lookup count. Larger numeric values
  or a longer ID can require more room.
  The [Linux planner](linux-acceptance/requests.md#plan-the-clean-grant-before-preparing-service-requests)
  also checks the supplied original and the full request headers when
  available. Existing recovery modes keep their original admission rules.
- `journal` explicitly names directory, allowedRoot, maxRecords and maxFileBytes.
  RUN requires an already initialized dedicated journal. It constructs
  the actual class with immutable existingOnly=true and loads it before store
  startup. A missing file/marker is refused; no initializer or empty replacement
  is selected. FRESH and UNPAID require the initial schema (1), revision zero and
  an empty record list. The load view omits tombstones, so checking the
  list alone could admit a previously used journal. Restored modes continue
  to use the original journal.
  Before reading TLS material, FRESH V3 checks that the file limit covers
  one included funding record with the selected terms, holder and resource.
  It reserves full numeric widths for both heights, plasma, difficulty, the
  confirmation and the journal revision, including indentation and final LF.
  The [Linux fixture](API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) also measures
  the exact retained payment. Additional records, delivery data, temporary
  files and physical disk space are outside this calculation.
  Journal loading uses the operation observation budget. A timeout retains
  the pending read and stops startup. RUN never falls back to journal
  provisioning. Native provisioning and lifecycle acceptance remain OPEN.
- FRESH requires new service/intake files and null recovery/witness. UNPAID is
  the same provider after a stop before its payment: it opens the stores that
  FRESH created and serves the same offer. It refuses to start if they hold a
  payment. RECORDED,
  JOURNAL and WITNESSED require existing stores and independent complete bound
  and official-outcome digest pins. JOURNAL supplies the same journal to the
  existing recovery entry. WITNESSED additionally takes directory, expectedDevice
  and explicit CREATE_NEW or READ_EXISTING witness mode. Existing witness rules
  remain unchanged; a read-only witness cannot authorize new writes.
- `control` explicitly supplies maxCommands, maxLineBytes, maxInputBytes,
  maxOutputBytes, closeWaitMs and operationBudgetMs. Existing channel ceilings
  remain 64 commands, 2 MiB input/output and a 1000 ms close observation maximum.
  Before TLS, FRESH requires room for START and one ACTIVATE with a one-byte
  ID followed by EOF. If the offer expires after funding, the provider must
  be able to return the longer `FUNDED_NO_NEW_GRANT` receipt with both
  timestamps at full width. The minimum line limit is 883 bytes excluding LF.
  The minimum total output is 986 bytes including both LFs. Longer IDs and
  an explicit CLOSE require extra space. Recovery modes skip this check.
  Before each activation the controller checks the actual ID and deducts
  all earlier output, including STATUS and RESUME replies. A short budget
  stops the command before observer entry. A confirmed clean shutdown then
  reports `INPUT_REFUSED`. An uncertain close still reports `HELD`.
  Each operation/write is observed within its selected 1..60000 ms budget. Idle
  input waits without polling or a claimed wall-time bound. A timeout
  fences output and retains HELD; it does not cancel a chain transaction.

## Which clients can connect

The provider speaks HTTP/1.1 over TLS 1.3. A client can offer the ALPN protocol
`http/1.1` or none, and it can send `Connection: keep-alive`. The provider
answers one request per connection and then closes it. HTTP/2 is not available.
Both routes take POST requests without a body.

The [native application test](../test/issued-provider-native-application.test.mjs)
pays with the official `@x402/core` client and `fetch`. The test client only adds
the Zenon signature. The official client refuses assets that it does not know, so
a buyer has to allow the token in its spending controls.

The reply to a settled payment is 202 `BOUND` with the official receipt in
`PAYMENT-RESPONSE`. While the settlement is pending, the same reply has no
receipt. After `RESUME` reports `SETTLED`, the client gets the receipt by sending
the same payment header again. Neither reply activates a grant.

Update the buyer of this project before the provider. Its earlier versions refuse
a reply with a receipt and report the payment as `OUTCOME_UNKNOWN`. The current
buyer also works with an earlier provider.

## Fixed receipt API candidate

The source profile explicitly selects service.productId=`execution-receipt-v1`
and offer.costPolicyId=`execution-receipt-unit-v1`; no arbitrary executor is loaded.
The existing authenticated service route accepts POST metadata for routeId
`service-credit.execute.v1`, the empty-body SHA-256 commitment and application/json.
The cost callback admits only the original selected offer/grant binding and
charges one unit. The executor returns a domain-separated SHA-256 result code
over the actual durable execution ID, refusing an already aborted signal.

When reopening this product, use the original selected service duration.
An existing generation can share a maximum duration with another profile
while its requests used a different duration. The provider checks each
execution's selected duration, request format and unit charge. For each
success it derives the expected receipt from that execution ID and compares
the commitment of the expected status, content type and result code with
the stored commitment.
The store independently checks that the cached result matches that commitment.
The provider never invokes the executor to validate history. Pending requests,
requests that expired before invocation and unknown outcomes retain their
original classifications.

The provider also compares the grant's usage with all executions in the
same snapshot. Each success accounts for one consumed unit. An unfinished
execution or an unknown outcome accounts for one held unit. Work released
before invocation counts toward neither balance. An empty execution history
is valid before activation or when no units have been consumed or held.

The generic store can initialize execution tracking after earlier requests
settle. A previously charged request can therefore have a cached result
without a corresponding execution. For this product, 99 valid receipts
cannot explain 100 consumed units. The provider refuses that history before
opening intake. It leaves the original rows available for reconciliation
and never generates a replacement receipt.

If the offer is missing, differs from the original, or the recorded receipts
disagree with this product, the provider closes the service store before
opening intake. Only a confirmed close and release allow `INPUT_REFUSED`
(exit 1). A failed read, inconsistent revisions, a malformed execution contract
or an uncertain close leave the owner `HELD` (exit 4). Neither path emits
`LISTENING` or accepts commands. Memory-backed tests cover both close outcomes
with a 100-request history and a mismatched receipt whose cache commitment
matches the stored bytes. Native startup and release still need separate evidence.

This is a deterministic receipt API source candidate, with no external business
effect or provider signature. It is not evidence that a production API product
has been selected or delivered. The roadmap's complete native 100-call/replay,
restart budgets, real pilot product, external buyer and economic acceptance are
still required. The receipt candidate cannot close those gates through a DATA
test or by narrowing the target to the receipt algorithm.

## Local control protocol

Each command is exactly `{version:1,id,operation,argument}` in canonical JSON plus
LF. IDs are distinct bounded identifiers; startup/shutdown are reserved. The
startup output is a local LISTENING callback observation. Command IDs and budgets
are not reset, and a duplicate ID never reenters an operation.

| Mode | Explicit operations |
| --- | --- |
| All | STATUS, CLOSE |
| FRESH, UNPAID | RESUME, ACTIVATE, CLOSE_RECEIPTS |
| RECORDED | ACTIVATE, RESOLVE_INTERRUPTED, READ_ORIGINAL_GRANT, ADMIT_ORIGINAL_RESULTS, ADMIT_ORIGINAL |
| JOURNAL | RESOLVE_INTERRUPTED, READ_ORIGINAL_GRANT, ADMIT_ORIGINAL_RESULTS, ADMIT_ORIGINAL, RECONCILE, RECOVER_FIRST |
| WITNESSED | RESOLVE_INTERRUPTED, READ_ORIGINAL_GRANT, ADMIT_ORIGINAL_RESULTS, ADMIT_ORIGINAL, RECONCILE, RECOVER_FIRST, HISTORY |

STATUS reports the phase of the HTTPS listener in `listener` while the provider
is open. `LISTENING` is the normal value. `EXHAUSTED` means that a start budget is
used up and no client can connect until a restart. `QUARANTINED` means that the
listener could not confirm an operation. The field is null before the start and
after the close, and `UNAVAILABLE` if it could not be read. The same reply shows
[interrupted requests](#resolve-interrupted-requests).

Arguments are null except ACTIVATE, whose argument is exactly observerFileName
and recordKey. The filename must be the existing `funding-observer-<hash>.sqlite`
name beneath the selected observer root. At most one actual existing observer
store is acquired. The existing activation path still verifies original bound
identity, committed observer evidence and authority; an ACK, BOUND, raw READY
flag, journal history or a supplied grant ID does not mint authority. A provider
that stopped after its payment settled activates the grant in RECORDED, with the
same evidence. The [test](../test/issued-provider-native-application.test.mjs)
stops before the payment and again before the activation.

RESUME uses only the original pending continuation and the selected observer
(`JOURNAL_ONLY` or the explicit `ORIGINAL_RPC` selection). It never
starts general settlement maintenance.

A payment that needs more than one confirmation is normally still pending after
its first settlement, because that settlement ends with the first inclusion. With
`ORIGINAL_RPC`, RESUME asks the node again. With `JOURNAL_ONLY` it only rereads the
journal, which nothing else updates while the provider runs. Every RESUME uses one
of the `maxPendingReconciliations`, so wait for the confirmations first.

Before spending an observation, the controller checks that the longest
possible reply (`EXHAUSTED`) fits with the actual command ID and all earlier
output. If it falls short, the controller stops before calling the provider.
Clean shutdown returns `INPUT_REFUSED`. No observation is spent on the
refused command. A shorter `PENDING` or `SETTLED` reply uses only the bytes
actually written. This check does not renew the observation budget or
authorize a retry. Recorded recovery does not regain a live continuation.

For `RECOVER_FIRST` and `RECONCILE`, the journal owner first closes the
provider and checks the original records and pins. It measures both possible
replies using the original record, the longest applicable evidence label
and the widest journal revision. The limit includes the actual command ID
and earlier output. The stream budget counts the trailing LF and the line
budget excludes it. The encoded result must also fit within 64 KiB.

If either reply would exceed the limit, clean shutdown returns
`INPUT_REFUSED` without reading the settlement journal, writing a witness
or changing the record. A command that reached the owner counts toward
the command limit but spends no original observation. A failed write or
uncertain close still returns `HELD`. No reply space check guarantees delivery.

HISTORY only reads records. No control operation replaces/resigns/resubmits a payment,
clears UNKNOWN, issues a second grant or resets spending/observation budgets.

A FRESH operator may end the session with `CLOSE_RECEIPTS` and a null
argument. The ordinary `CLOSE` result is unchanged. The measured form
returns `status: "CLOSED"`, `executionCalls` and `receiptCodesDigest` together
in the result object. Reserve enough line and stream space for all three
fields. The receipt service counts actual callback entries, including
duplicates. It hashes the canonical JSON array of their result codes in
invocation order with SHA-256, without an LF. The lowercase hexadecimal
digest has no prefix. An empty session hashes `[]`. The observer streams the
hash and retains no list of codes.

Before each write the controller measures the serialized reply in bytes.
The line limit excludes LF. The total includes every LF and all prior
replies. An exact fit is accepted. If a STATUS, CLOSE or CLOSE_RECEIPTS
reply cannot fit, the controller skips that write, stops reading commands
and reports `INPUT_REFUSED` (exit 1) only after clean shutdown. There is no
partial receipt or retry. A missing receipt cannot establish the callback
count. An uncertain write, invalid measurement or failed shutdown retains
`HELD` (exit 4). An operation such as RESUME that has already run also
retains `HELD` if its result cannot fit.

Only the fixed FRESH service supplies the observation. A failed, reentrant
or malformed callback prevents a measured success. It cannot convert a
service error into a successful execution. The observation is sealed after
provider and auxiliary closure. A later entry is refused and invalidates
the observation on subsequent shutdown checks. Require clean channel and
process exit even after matching the reply. This is one process's callback
history. It establishes neither physical release nor external delivery.

CLOSE, CLOSE_RECEIPTS or input EOF fences new commands and closes the same provider first.
Only its known quiescent CLOSED/released view permits auxiliary observer/witness
retirement. A CLOSE reply follows those observations, then both command streams
close. One exact monotonic deadline covers provider and auxiliary close
observations, the CLOSE reply and command-stream close. The controller checks
the cutoff again after setting the timer and after owner inspection. A
regressing clock or late receipt retains HELD. The original provider and stream
stop requests still enter once. Bootstrap descriptors have their same remaining
native close observation window. Unknown partial acquisition or release retains
the frame; there is no raw-close fallback after transfer, force-close, reopen,
automatic retry, migration or historical cleanup. SIGINT/SIGTERM handlers are
installed before the first descriptor acquisition. A sticky stop selector is
cached before callback entry: before control handoff it requests only the same
bootstrap pipe stop, and afterwards only the same control close. Repeated or
reentrant signals reuse that receipt. A stop before handoff refuses a later
handoff and every subsequent guarded acquisition. Late profile/TLS bytes are
wiped without opening the next resource. A stop interrupts startup journal
observation without canceling or releasing its entered read; the original
promise remains retained and cannot start roles on a late result. The first
stop begins the native close window; neither finalization nor a later signal
renews it. Both signal subscriptions are removed on the finalization path,
including partial subscription failures. The entry never uses process.exit
to manufacture release. Actual OS signal delivery is unqualified.

When a restored profile selects an offer that differs from the existing
ledger, the provider closes the service store and releases its paths before
it opens the intake store. The operator can report `INPUT_REFUSED` after
observing clean shutdown of the provider, auxiliary resources and channel.
An uncertain offer read, store close or resource release retains `HELD`.

Exit 0 means the observed control/provider/channel closure completed; exit 1
means input was refused with known closure; exit 4 retains HELD/unknown. None
proves physical release, native durability, G1/G2, current chain identity,
testnet/pilot readiness or production behavior. Current qualification of this
command is pure DATA with declared ports and parser-only native sources. The
[native application test](../test/issued-provider-native-application.test.mjs)
runs the owned provider below the command with the actual SQLite stores, x402
core and HTTPS listener, including recovery in a new process. Its facilitator
and chain observations are synthetic. The command test covers the FIFOs, an
initialized journal, a clean stop and a RECORDED start after a crash. Payments
through the command, its journal setup mode and the JOURNAL and WITNESSED modes
remain unexecuted.

## Observe the payment

`ACTIVATE` needs a signed observation of the accepted payment. A separate command
makes it:

```sh
node src/issued-provider-observer-cli.js provider.json attestation-key.pem
```

The first file is the provider's profile. The second one holds the Ed25519 private
key, as PEM, whose public key is in the profile's authority record. The provider
command never needs this key.

The observer follows the chain from the checkpoint in the authority record until
the payment has the confirmations that the record demands. It stays three momentums
behind the newest one, because a short fork can still replace the last ones. Then
it signs the observation, stores it in the observer record of the payment and
prints the argument of `ACTIVATE`:

```json
{"observerFileName":"funding-observer-<hash>.sqlite","recordKey":"sha256:<hash>"}
```

It waits for ten minutes. A third argument sets another number of seconds. Every
step is stored, so you can stop the observer and start it again. Two observers at
the same time do no harm. The command publishes nothing and holds no wallet.

`NO_ANSWER` means that this attempt recorded nothing. A momentum that arrives
between two reads is the usual reason, and the next attempt follows after five
seconds. If it goes on for minutes, the node cannot be reached or no longer knows
the last recorded momentum.

### Create the authority record

The record names the public key, the chain, the confirmations, the first momentum
to read and the node of the observer. It belongs to the offer that the buyer sees,
so create it before the first sale and never change it afterwards:

```js
import { createIssuedProviderAuthorityRecord } from './src/issued-provider-observer.js';

profile.funding.authorityRecord = createIssuedProviderAuthorityRecord({
  providerId, attestationKey, network, chainProfile, minimumConfirmations,
  checkpoint: { height, hash }, // a recent momentum
  rpcUrl: profile.chain.rpcUrl,
  rpcTimeoutMs: profile.chain.rpcTimeoutMs,
});
```

The observer reads one page of momentums per step, `maximumPageEntries` in
`observerCatchUp`, 64 at most. With 64 it needs about ten minutes for a checkpoint
that is one day old. It reads the same node as the provider and does not check that
this node tells the truth.

## Resolve interrupted requests

A provider can stop after a request passed its fence and before its result was
stored. A result can also arrive after its deadline. In both cases the ledger
holds one unit and admits no other request. A restart does not change this.
Recorded results still replay, but the interrupted request and every new one
return 503.

STATUS reports this in `executions` while the provider is open. `generation` is
`OPEN` or `SEALED`, and `unresolved` counts the requests without a final result.
A request that is still running also counts. The field is null before the start
and after the close. It is `UNAVAILABLE` if the ledger could not be read, which
does not stop the provider.

After a crash, stop every other process that uses the ledger and start the
provider in a restored mode. Then send STATUS, RESOLVE_INTERRUPTED and
ADMIT_ORIGINAL. RESOLVE_INTERRUPTED takes a null argument and handles every
unresolved request in one ledger write:

- A request that passed its fence gets its receipt and keeps its one charge. The
  receipt depends only on the execution ID, so it equals the one that the
  original process would have returned. The buyer reads it by repeating the
  original request.
- A request that never passed its fence is released without a charge. Repeating
  it returns 409.

The reply is `{status:"RESOLVED",completed,released,authority:"NONE"}` with both
counts, and the ledger accepts new requests again. Without interrupted requests
both counts are zero, so the command can be repeated after a lost reply. Once a
service session is open it returns `NOT_READY` and changes nothing. An uncertain
write holds the provider. The next start reads what was stored.

The command accepts only the receipt cost policy, because a receipt has no
effect outside the ledger. A service with an outside effect needs evidence of
what happened. The ledger does not record which results were completed this way.
A process that has seen the unknown outcome and still has the ledger open
refuses the ledger after the resolution.

The [native application test](../test/issued-provider-native-application.test.mjs)
kills the provider between the fence and the result, resolves the request after a
restart and replays it. The [command test](../test/issued-provider-command.test.mjs)
repeats this through the operator command.

## Recorded results for inactive grants

In RECORDED, JOURNAL and WITNESSED, the existing local ADMIT_ORIGINAL command
still derives the original funding identity from the independently pinned BOUND
row and settled custody record. It then reads the actual committed grant. An
ACTIVE grant selects DURABLE_EXECUTION, whose existing store checks decide each
new request. An EXPIRED or REVOKED original selects RECORDED_RESULT_ONLY. Its
admission result and provider snapshot report that mode explicitly. An ACTIVE
stored history row may also select result-only mode when the current grant read
observes expiry. No expiry, lifecycle, original payment, unit counter or authority
is refreshed. Fresh grant admission keeps its existing ACTIVE-only binding.

The result-only session uses the same existing scoped capability-proof admission
and getOriginalRequestExecutionSnapshot reader on the same borrowed store. It
accepts the original POST path and proof-bound request tuple. A committed original
success returns the same canonical success body. Before returning it, the
session checks the completion fence, both terminal reason fields and the
request fields in the ledger and execution. It recomputes the request digest
from the stored offer, cost and original ceiling without calling a pricing
function. A contradictory success returns 503 and holds the session.
A new request ID, conflicting
request or NOT_INVOKED result returns 409. Unresolved and OUTCOME_UNKNOWN results
return 503; their reservations remain held. Known admission UNAVAILABLE also
returns 503 without replacing the reader or resetting its request budget.
Authentication and framing refusals
retain their ordinary 400/401/404/405 responses. No executor, reserve, prepare,
clock or timer port is passed to the result-only controller. No new HTTP endpoint,
grant, debit, execution, retry or payout is created. Reader close fences only
that reader; the existing provider owner retains store and ingress close order.
These reads still use the store's existing transaction machinery; this is not
an OS-readonly database mode or a distributed atomicity claim.

The [provider admission test](../test/issued-provider-ledger-admission.test.mjs)
reopens a revoked grant at the selected storage limit with memory file and
database ports. It reads all 100 original execution snapshots in reverse
submission order and checks the exact response bodies, unchanged ledger and
absence of writes. The proof decision and HTTP writer use declared ports.

The current DATA controls use declared memory store/proof/writer/listener ports
and synthetic unsigned activation metadata. They do not execute native proof
authentication, SQLite, SDK, HTTPS or process reopen. The new source branch and
one current parser check are recorded in
[the local result](../qualification/inactive-grant-recorded-result.actual-local-result.json).
The failed close fixture is preserved in the failure inventory; the native reader
was unchanged. Native/Linux 100-call/replay/restart, physical release, late paid
obligations and delivery/compensation acceptance remain separate OPEN gates.

## Expired original funding without grant activation

The existing explicit ACTIVATE command distinguishes an original intent
that is already expired when preparation observes the trusted clock. The
selected native observer must still match the original row, authority, target,
chain profile and confirmation policy, with a READY outbox. A READY or SETTLED
tag alone is insufficient. The expired branch runs before construction of the
ordinary activation composition. It reads the actual selected offer and parsed
authority, then uses the existing committed-evidence projector/matcher and
verifyZenonIssuedFundingWithoutActivation to authenticate and rebind the whole
original funding context. No grant-store, activation, signing, payout, clock or
timer port is passed to the expired verification controller.

After verification the same owner rechecks its provider and exact BOUND row.
A known result returns FUNDED_NO_NEW_GRANT, grantActivation
NOT_ENTERED_THIS_OPERATION, grantExistence NOT_QUERIED and deliveryLiability
RECONCILIATION_REQUIRED. paymentAt is null: eligibilityObservedAt is preparation
time, not proof that the payment itself was late. Delivery and compensation
remain NOT_ESTABLISHED. Every action flag is false and authority is NONE. The
existing committed observer evidence and original funding rows remain the
recovery source. No database, schema, migration, endpoint, economic transaction
or compensation permission is added; net quantity owed is not established.

The known verification-only result leaves the provider open without grant
admission or a service session. The same owner cannot repeat verification or
switch to activation after a clock regression. Normal activation, commit/admission
receipt loss, invalid proof, row drift, opaque work and close during verification
retain their existing HELD boundaries. No generic activation error is converted
to a known no-grant result. Expiry first observed inside an ordinary activation
attempt still follows its existing outcome contract. Reconstructing this
observation after a lost operator response remains a separate recovery gate.

The 20 new DATA cases declare memory projector/verifier/provider/store ports and
synthetic unsigned records. They do not perform native signature verification,
SQLite, SDK or HTTPS. Twenty-five affected activation controls were rerun; the
remaining source-exact scopes were retained. See the
[local result](../qualification/expired-original-funding.actual-local-result.json)
and [V52 source profile](../qualification/profiles/api-credit-application-source-v52.json).
Native authentication, Linux, physical release and full G0-G5 remain OPEN.

## Read original grant without service admission

After an operator response is lost, select the existing RECORDED, JOURNAL or
WITNESSED profile with the original independent bound/outcome digests. The
canonical local control command is READ_ORIGINAL_GRANT, with argument null and
a new bounded command ID. FRESH refuses it. It uses the same already opened
provider, original funding identity and native readOriginalFundingGrant method.
It does not open another database or authenticate the funding again.

The original fourteen identity fields come from the pinned retained payment
and issued frame. Exact original BOUND/outcome rows and the same settled, idle
provider are checked before and after the synchronous history read. Version-one
outcomes return grant history directly. RECORDED includes original grant ID,
stored lifecycle, expiry and available/held/consumed units; NOT_RECORDED has no
grant record. Neither result revalidates current grant authority or authenticates
current-chain payment evidence. Historical ACTIVE is not fresh service authority.
NOT_RECORDED does not prove no payment, no prior grant or no delivery liability.
The grant history alone leaves delivery liability NOT_QUERIED. Reservations
are UNCHANGED, reconciliation is required and every action flag is false.
Keep the command and complete version-one reply for the buyer's
[local comparison](API_CREDIT_FUNDING_INSPECTION.md#compare-a-local-provider-grant-after-a-lost-funding-reply)
when the original funding response is missing.
After service, retain the same pair from a post-run read and the original
FRESH close pair for [stopped receipt comparison](API_CREDIT_FUNDING_INSPECTION.md#compare-stopped-receipts-using-a-local-provider-read).

A version-two outcome wraps this history with its [stored expiry
obligation](EXPIRED_FUNDING_HISTORY.md). Keep the independent outcome digest,
command and full reply for the [buyer comparison](API_CREDIT_FUNDING_INSPECTION.md#compare-a-providers-stored-expiry-obligation).
The obligation survives both NOT_RECORDED and a revoked grant. No compensation
is authorized.

READ_ORIGINAL_GRANT never calls service admission, activation, execution, signing
or submission. ADMIT_ORIGINAL remains a separate explicit decision. Reads and
admission share the same sixteen-attempt owner budget; the existing outer
128-operation cap, command-ID deduplication and observation/output budgets stay
in force. A missing record cannot reset those budgets. Unknown lookup, changed
pins/rows/provider identity, opaque asynchronous work or close during lookup
remain HELD. Lost output is not retried and does not repair the old operation.
A later explicit read in a newly admitted recorded process observes existing
records only; it does not reconstruct a missing verification receipt or reopen
HELD ownership in the old process. No store, schema, migration or HTTP endpoint
is added. The SQLite format and original-history comparison rules stay the same.

Before each read or admission, the controller checks that the largest permitted
reply fits the line limit and the remaining output budget. The read includes
space for a recorded grant and the retained expiry receipt. Either admission
can return the original history in RECORDED_RESULT_ONLY mode. Even a shorter
actual result requires this space before entry. Only bytes written count
against the next command.

| Command with a one-byte ID | Minimum line bytes, excluding LF | Minimum remaining output bytes, including LF |
| --- | ---: | ---: |
| READ_ORIGINAL_GRANT | 4357 | 4358 |
| ADMIT_ORIGINAL | 3065 | 3066 |
| ADMIT_ORIGINAL_RESULTS | 3073 | 3074 |

Add one byte to both values per additional ID byte. Include START and all
earlier replies in the total output limit. A short budget consumes no command
slot or grant attempt and opens no session. Clean shutdown then reports
`INPUT_REFUSED`. A lost write or uncertain shutdown still reports `HELD`.

The 22 new DATA cases use memory store, provider, channel and timer ports and
synthetic unauthenticated activation metadata. State reconstruction here is
model reconstruction, not native fresh-process persistence evidence. Together
with 205 affected controls and three parser-only checks they passed locally;
1264 exact DATA controls and 44 parser receipts were retained without repetition.
See the [local result](../qualification/original-grant-inspection.actual-local-result.json)
and [V53 source profile](../qualification/profiles/api-credit-application-source-v53.json).
Native/Linux 100-call/replay/reopen, physical release and full G0-G5 remain OPEN.

## Explicit original result-only admission

RECORDED, JOURNAL and WITNESSED accept ADMIT_ORIGINAL_RESULTS with argument null
and a fresh bounded command ID. It derives the same original grant identity
from independently pinned BOUND/outcome records, reads existing original history,
and asks the same provider to open RECORDED_RESULT_ONLY on the existing POST
execution path. An actual matching stored grant is still required. It accepts
ACTIVE, EXPIRED and REVOKED originals without making stored lifecycle fresh
service authority. The default inactive-only comparator remains strict; a
separately named original-result comparator permits ACTIVE only for this reader.

ADMIT_ORIGINAL keeps its existing active execution admission. The new explicit
choice is for recovering committed results without opening an execution owner.
It reaches the unchanged native replayOnly branch and its existing scoped proof
admission and original request/execution snapshot reader. Cached original success
returns the existing canonical body. A new or conflicting request cannot reserve
or execute and receives 409; unfinished or UNKNOWN originals remain 503 with
reservations unchanged. Reading stored success does not prove service delivery
or authorize compensation. No payment, signing, SDK, funding reauthentication,
new grant, database, schema, migration or HTTP endpoint is introduced.

The same actual getGrant may observe an already elapsed expiry. This feature
never reactivates a grant, extends expiry/terms or resets units/budgets. All
fourteen original funding fields plus scheme, flow, payer and intent remain
compared. Exact original rows and provider transaction hash are rechecked around
the history read. Sixteen attempts are shared by grant inspection and both
admission choices. There is one session: a result-only owner cannot upgrade to
execution or create another session. The outer 128-operation limit is unchanged;
the fixed owned method allowlist is bounded at eight. FRESH refuses the command
and the internal restored-only mode selector. Lost/opaque admission receipts,
row/provider drift and uncertain close remain HELD and never retry or upgrade.

Qualification selected 466 pure DATA controls (24 new, 442 affected). The first
owned task completed 425 successfully, then reached its configured 16-command
record limit before the final DATA command; its UNKNOWN/CLOSED-FAILURE is retained.
With all source bytes unchanged, a separate four-command task ran only the
remaining 41 DATA controls and three parser checks. No completed DATA command was
repeated and no task policy or quota was raised. The combined proof identifies
each actual command origin; it does not reclassify the failed task as successful.
Another 1049 earlier source-exact DATA controls and 44 parser receipts were
retained without repetition.

All provider/store/session/proof/channel ports and activation metadata in these
cases are declared memory DATA. Model reconstruction and the 100-unit scenario
are not native persistence, fresh-process, Linux or 100-call acceptance. See the
[local result](../qualification/active-original-results.actual-local-result.json),
[failure inventory](../qualification/active-original-results.failure-inventory.json)
and [V54 source profile](../qualification/profiles/api-credit-application-source-v54.json).
Native/Linux, physical release, delivery/compensation and full G0-G5 remain OPEN.

## Current returned-owner close observations

The actual operator controller now reads the same provider and auxiliary owners again after auxiliary close, after a CLOSE result write and after command-channel close. Earlier successful stop observations cannot substitute for a current CLOSED, unheld, released provider with no active operations and a closed, unheld, inactive auxiliary owner. The final channel view must also have no read, write or write callback pending, both ends closed and a fulfilled void historical close. A conflict leaves the existing controller HELD and its final exit 4.

The fixed native launcher uses the same small pure contract after its final pipe and signal cleanup before preserving exit 0 or 1. It cannot upgrade an existing unknown result. The helper receives current observations and returns no authority or owner; it calls no stop, release, store, retry, funding, signing, activation or dispatch capability. Stop ordering and the same cached stop promises are preserved. A CLOSE reply already written is a historical observation; a later failure does not rewrite or resend that reply or turn it into final release proof.

These cooperative observations are not atomic owner fencing, an OS deadline or proof of physical release. The command test runs the native launcher through a clean stop. Its failure paths remain unexecuted. Current ownership can still require HELD; this change provides no takeover, reset or force-close protocol.

The provider catalog adds the one shared observation module and updates the controller/launcher rows. Its existing shared recorded-service-result row is also rebound to the already-current source: that row had retained a prior hash after the shared result change. The result implementation itself is unchanged here. All 504 catalog rows, 404 retained package rows, four bare edges and the 101-file provider source graph are checked as source policy; the buyer catalog and 167-file buyer graph are unchanged. Installed namespace, package hooks and native startup have not been qualified.

[Twenty-six new DATA controls](../qualification/provider-current-close-owners.actual-local-result.json) use the actual controller and shared contract over explicitly declared provider, auxiliary, channel, clock and timer memory ports. They cover clean shutdown, late provider/auxiliary changes, historical close output, EOF, one-stop behavior and irreversible HELD. The 160 affected controls were rerun; 1,431 retain exact runtime-input matches, giving 1,617 distinct DATA controls. Two changed native files passed parser-only checks; 45 prior file-parser receipts are retained. One CLOSED/SUCCESS 4 MiB task used ten commands under the unchanged sixteen-command policy.

Two preceding preparation records remain UNKNOWN with zero Node commands and no managed task: a private predecessor-reference error and the stale catalog row. Both original source/report versions are retained; the later prepared plan and qualification do not reclassify those records. No SDK/core package, SQLite, TLS/socket, key/proof/signature, nonce search, native child, real PREPARE or payment ran. The existing hosted 108-control profile and its 22 inputs remain separate and exclude the 26 new cases. Linux, native release and G0-G5 acceptance remain OPEN.

## Verification that crosses the original expiry

The existing activation operation has no new argument or command. Its fixed preparation explicitly chooses the original-verification expiry outcome mode. An eligible original that expires while the selected verifier is awaited can yield the same closed `FUNDED_NO_NEW_GRANT` receipt as an already-expired original, after every original funding field is checked. It cannot yield a fresh grant or refreshed terms. The owner rechecks its original BOUND row and lifecycle before presenting the result.

Reconcile the same original and its `RECONCILIATION_REQUIRED` delivery liability. Neither an expired receipt nor a callback-entry diagnostic authorizes grant admission, service, a second payment or compensation. UNKNOWN after grant-store entry remains HELD. The shared receipt validator preserves the existing closed fields and authority flags. See the [expiry-during-verification contract](ISSUED_ORIGINAL_FUNDING_ACTIVATION.md#expiry-during-original-verification). Native authentication, durable reconciliation and physical resource release have not been executed or established.
