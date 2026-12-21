# Funding, grant and service execution

[Linux acceptance guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [Current status](../../STATUS.md)

Follow one synthetic payment through activation, 100 requests and provider close. Continue with [request timing and storage observations](history.md) and [recovery](recovery.md).

Run examples from the repository root. Native G1 acceptance remains open.

- [Exact scenario](#exact-scenario)
- [Preflight checks and byte limits](#preflight-checks-and-byte-limits)
- [Offer refusal and payer setup](#offer-refusal-and-payer-setup)
- [Provider startup and buyer commands](#provider-startup-and-buyer-commands)
- [Service refusals and provider close](#service-refusals-and-provider-close)
- [Stopped ledger probes](#stopped-ledger-probes)
- [History validation and ledger costs](#history-validation-and-ledger-costs)

## Exact scenario

An independently reviewed synthetic fixture supplies all bytes before launch:

1. A canonical, keyless non-DP V3 loopback operator bootstrap and an existing 32-byte
   synthetic credential in a separate private file.
2. Exactly 106 command frames: prepare, commit with the ready original-grant
   query, submit funding, original handoff, 100 different service request IDs,
   an exact replay of the first request, and close.
   Each service request is a bodyless POST with no Content-Type or
   Transfer-Encoding and with Content-Length either omitted or set to zero.
   Provider routing and service admission use the same framing rule.
3. Exactly 105 expected reply frames. The first four match in full. Each
   service reply defers only the result code and its copy in the JSON body.
   If a request ID contains the same placeholder bytes, both the buyer and
   history comparisons preserve the ID. Reusing a receipt for a distinct
   original stops the exchange before the next command. The buyer sends the
   terminal close after reply 105 and waits for the clean close marker, EOF
   and zero exit.
4. A canonical keyless recorded-result inspection profile for the same original
   checkpoint, independently retained pins, payer file, grant, request and proof.
5. The first expected historical response, including its no-authority fields.
   The runner derives a complete expected row for each selected original and
   requires the first row to match the supplied template byte for byte before
   launch. Each clean response has a retained dispatch intent. The client
   reports `CLIENT_RECONCILIATION_REQUIRED` and `localReconciliationRequired=true`
   even when the backend reports `CACHED_SUCCESS`. Only the request ID and
   both copies of its execution receipt code vary by position. The stopped
   ledger must confirm the ordered buyer receipts before the runner fills
   those two fields in each row.
6. The explicit backend-ledger profile, matching the recovery database/limits
   and stating one expected unit per request. No unit-price default is inferred.
7. An independently selected canonical signer-inspection V3 profile, requiring
   `GRANT_RECOVERY_V1`, an explicit uncertainty-age maximum, the same existing
   spending-file owner/policy/root/device/limits and original payment/digest/URL.
8. A canonical provider V3 FRESH profile selecting JOURNAL_ONLY, the same
   purchase offer/selection/terms, execution-receipt product and provider ledger
   database/root/limits used by both historical probes. Provider HTTPS is bound
   to the exact selected `127.0.0.1` origin. The historical testnet profile
   requires an explicit `ws://127.0.0.1:<port>/` RPC endpoint with a port
   from 1024 through 65535. The facilitator receives this endpoint through
   the provider's fixed configuration. No process environment is inherited.
   This selection does not authenticate the remote chain.
9. An explicit new-journal profile for that same provider journal and selected
   device. Initialization is a separate fixed CLI mode; no existing directory
   is adopted, reset or removed.
10. Exactly one preselected ACTIVATE command, with ID `acceptance-activate`,
    the observer filename for the original payment hash and an independently
    retained record key. The actual provider validates that pair against its
    retained original before opening the observer. The fixture preflight
    independently recomputes the key. Chain and authority trust remain open.
11. An existing provider TLS key/certificate frame in its own private binary
    file. The harness generates no key, certificate, proof or signature.
12. The [service refusal profile](execution.md#v6-selected-service-authorization-negatives-unexecuted). It changes existing
    proof-bound DATA without generating a cryptographic signature.
13. A canonical `offerRefusalProfile` with `offerRefusalVersion: 1` and one
    explicit different positive safe-integer `offerVersion`.
14. A pinned [observer fixture](rpc.md#prepare-the-observer-from-retained-replies) with at most four retained
    synthetic observations and an independently signed attestation for the
    same original. Before funding, preflight derives the initial observer
    state from the provider configuration and transaction, then compares the
    record ID, target binding and SQLite record key with the attestation. It
    verifies the public envelope against the selected authority. Preparation
    repeats the identity check before opening the observer store.
15. The selected RPC transcript and a separate private RPC TLS frame for
    the loopback buyer listener. These files use distinct descriptors.

## Preflight checks and byte limits

Before funding, the same observation decoder and transition ordering used by
the SQLite-backed producer replay the retained replies against the initial
state in memory. The resulting revision, inclusion and first-threshold
commitments must match the attestation. The provider preparation stage still
requires a matching prepared request and known close from the real store.

Before the runner builds the recorded-history input, it checks each of
the 100 original authorization headers against the selected grant, request
ID and exact request descriptor, including the cost ceiling. Both candidate
file checking and execution reject a misplaced or noncanonical header
before starting Node. The replay must preserve the entire first input.
For a failure at `RECORDED_HISTORY_INPUT`, check the original calls,
first replay and recovery profile and reply together. This stage reports
no header bytes and does not verify signatures.

The pure preflight uses the real non-DP bootstrap, command, service-wire,
ready-query, original-checkpoint and recorded-result codecs before any TLS
material or buyer credential is read. Using the verified attestation and the
same activation rules over a disposable in-memory ledger, it checks the
expected grant ID and looks up that grant by the exact original funding
identity. It verifies the separate original-grant query proof and the 100
distinct service proofs with the product verifier. Replay reuses the
first proof. Recovery reuses each corresponding original proof.
The preflight generates no proof, signature or payment and
never adopts actual prepare output as an independent pin. The product performs
its own checks at execution time.

The fixture must fit the provider's configured header and control channel
limits. Preflight checks both commands and reserves output for START, the
larger of the ADMITTED and FUNDED_NO_NEW_GRANT replies to `acceptance-activate`,
and the explicit CLOSE_RECEIPTS reply. Line limits exclude LF and stream totals include
it. The late funding reply requires reconciliation. Only ADMITTED matches
the expected successful activation in this run.

Preflight projects the 100 successful executions in memory and checks
the ledger and physical envelope byte limits using full-width execution clocks
and revision. The projection checks the selected successful workload and
does not measure SQLite allocations or establish runtime capacity.

The [provider startup check](../ISSUED_PROVIDER_OPERATOR_CLI.md) has the
funding terms and authority profile but no list of requests. It reserves
the closed grant and one successful receipt per purchased unit with the
shortest distinct IDs and one-unit ceilings. For the 100-unit offer,
the [memory test](../../test/issued-provider-ledger-admission.test.mjs)
measures the corresponding state limit at 165,112 bytes without the grant
and 168,130 bytes with it. The latter includes 3,018 bytes for the grant
and its nested activation. These figures apply only to that fixture.
The [planner comparison](../../qualification/api-credit-linux-provider.behavior.mjs)
checks equality at the shortest IDs and a higher limit for longer IDs.
Use the selected workload's `minimumProviderStateBytes` for the clean run.

The settlement journal has a separate file limit. RPC preparation and
full preflight measure the first included record using the retained payment,
the normalized confirmation from the last lookup and the journal writer's
serializer. The measurement includes the record key, checksum, indentation
and trailing LF. The clean path starts empty, uses a single record and
reaches inclusion before delivery. Its earlier validation and acknowledgement
records are smaller. Timestamps have fixed width.

The DATA fixture needs 141 bytes for initialization and 2,777 bytes for
its exact included record. A longer confirmation field changes the size.
Full preflight returns that exact count in `rpcSelection.minimumProviderJournalBytes`.
The parent compares it with `journal.maxFileBytes` before the first
application process.

Do not use the exact transcript count as the startup limit. The FRESH V3
provider has no retained buyer block or final confirmation at startup.
Its independent reserve uses full numeric widths for the same public terms.
For this fixture the reserve is 2,886 bytes. Both compact and complete
preparation refuse 2,885 bytes even though the selected transcript fits.
Both checks concern a single file and exclude temporary copies, filesystem
overhead and later delivery records.

The prepare input must use a non-DP policy, the selected payer and the exact
payment challenge header. Its request and context IDs, request body and
context bytes must match the independently pinned checkpoint. The ready
query in the commit command must match the purchase and the same original
payment. It must carry the ASCII bytes of `publicCaPem` encoded as base64.
The sum of `requestDeadlineMs` and `closeGraceMs` may equal the buyer's
`configuration.serviceOptions.deadlineMs` but cannot exceed it. A mismatch
rejects the transcript without rewriting any input. These comparisons
establish neither certificate trust nor grant issuance.

## Offer refusal and payer setup

After pure preflight, the parent runs the selected
[public-offer refusal](execution.md#v7-public-offer-refusal-before-provider-or-credential-unexecuted). Its specific marker, exit and EOF barrier must match
before any new payer store can be created.

After the optional retained observation and before RPC startup, one
[payer setup process](../../qualification/api-credit-linux-payer-setup.mjs)
receives only the selected public RUN profile and its remaining time.
It creates the absent V6 payer exclusively, checks that it is empty
and closes it. The parent checks the profile digest, device and inode
against the closed file. It checks the file and journal metadata again
before reading the buyer credential and before launching the buyer.
After the buyer closes, the database must retain that device and inode.
The setup uses the startup budget. Neither file checks nor recovery can
initialize a missing payer. An interrupted attempt cannot reuse its files.

The four setup DATA cases use in-memory file and database ports. The
[clean ledger check](../../qualification/api-credit-issued-ledger-session.fixture.mjs)
also runs one buyer command session against both histories on memory
ports. It sends the next command only after matching the preceding reply
byte for byte. The session consumes 106 commands including close and
returns 105 replies.

A single spending reservation and a fenced V6 funding attempt precede
provider grant activation. The buyer reads the grant from that ledger
before handing off to the service owner. The check resolves each deferred
receipt from the provider execution result for the planned request ID.
It requires 100 distinct receipts, then replays the first request from
the buyer's V6 history with no new dispatch. A separate provider retry
must return the same cached receipt. The check retains the original
303-revision digest and compares the closed histories independently.

Two additional memory runs model a missing funding reply. Each uses a
[recovery profile prepared before commit](../API_CREDIT_FUNDING_INSPECTION.md#prepare-the-grant-query-before-commit).
The payer records OUTCOME_UNKNOWN after the fence. A queued handoff
cannot run. A separate reader finds either the original 100-unit grant
or no grant, using the retained query and the same V6 checkpoint. In
both cases the next day's spending journal refuses a different payment.
A changed transport deadline in custody prevents even the provider read.

Two further runs use the same stops with a declared SETTLED record
and the [provider's local grant read](../API_CREDIT_FUNDING_INSPECTION.md#compare-a-local-provider-grant-after-a-lost-funding-reply).
Each brackets the single ledger lookup with two provider funding reads.
There is no HTTP grant query or service admission. The buyer retains
its unresolved reservation with or without a recorded grant.

These cases inject the uncertain outcome at the funding client. They
do not interrupt a connection, establish provider intake or test restart.
The prepared packet, wallet observation, activation evidence, clock and
transport are declared data. This check does not authenticate a payment
or capability, run the Linux process harness or measure physical I/O.

For this fresh selection the payer epoch must equal three in both stopped
observations. Creation advances it from zero to one. The funding writer
takes the second epoch and closes before the service writer takes the
third. A lower or higher value fails even if both probes agree. Read-only
recovery must preserve the epoch. This count is specific to the selected
clean flow. It does not identify the writers or prove physical release.
Native creation, process handoff and SQLite reopen remain unverified.

## Provider startup and buyer commands

After RPC startup the parent runs the fixed journal initializer
with inherited profile/output FIFOs. The exact INITIALIZED response, EOF, zero
exit and existing clean CLI marker must match before provider startup. The
provider RUN child receives only its fixed profile/TLS/control/output
descriptors. Its exact START/LISTENING response must precede the first buyer
credential read or buyer process launch.

The first buyer application process receives only the fixed RUN arguments. The
parent waits for each complete exact predeclared reply before sending the next
command. A mismatch, refusal, unknown result, extra output, broken frame or
deadline ends advancement. No later command or automatic recovery is sent.

The parent checks the first control byte of each reply. All bootstrap writes
and the corresponding command (if any) must already be complete. A reply may
span reads. A read containing both the funding reply and any part of a later
reply stops the exchange before observer preparation or provider activation.
Control EOF cannot substitute for the final write or a required reply.
Within one readiness batch the parent processes provider reads first, then
buyer reads, then writes. This orders observed events only. It does not
establish when the child generated bytes between observations.

The preflight reports the selected purchase expiry and initial-attestation
window. Before journal initialization, before reading the buyer credential,
and at each write of the funding-submit frame, the parent checks that the
window covers the configured funding observation budget and that the parent
deadline leaves the same budget. If a check fails after a partial write, the
private process report records the number of bytes sent and keeps the
attempt UNKNOWN.

After matching the third buyer reply (the original funding BOUND response),
the parent pauses before handoff. A fixed prep process opens the observer
provisioned for that original, applies the selected observations, and commits
the attestation only if the prepared request equals the independently pinned
request. The observer must close and the prep process must return the exact
READY report, complete EOF and zero exit. The parent checks the purchase
expiry again before requesting ACTIVATE. Expiry during preparation leaves
the run UNKNOWN and blocks activation. Only the same provider's matching ADMITTED reply allows
handoff and the 100 requests plus exact replay. The parent drains bounded
provider output while preparation runs. A refusal or uncertainty withholds
ACTIVATE and handoff without retry, replacement or a repeated preparation.

## Service refusals and provider close

After the buyer's complete clean exit, the fixed negative probe must match all
three selected authorization refusals and known client-close observations while
the same provider remains live. The parent reconstructs the V6 selection digest
from the preflight provider digest, the checked input pins through the negative
profile and the three ordered request and authorization pin pairs. The probe
must record the pin of the exact `{"error":"unauthorized"}` body for each 401.
Duplicate fields, missing pins, extra claims or any mismatch stop the run
before ledger inspection and recovery. On success the parent sends one explicit
CLOSE_RECEIPTS command to that provider. Its exact CLOSED response, EOF, zero exit and
existing clean provider marker must all match before either ledger probe can
open the provider file. An activation/start/close ambiguity prevents later
stages. Parent endpoint closure does not establish physical release.

The [provider close observation](../ISSUED_PROVIDER_OPERATOR_CLI.md)
counts calls at the receipt service itself. The parent expects exactly 100
entries and the SHA-256 digest of the ordered JSON array of the original
buyer result codes. The replay and three refused requests must add no
entries. Both preflight implementations pin a 64-character non-hex
placeholder to reserve the wire size. The placeholder cannot pass as a
digest. The buyer supplies the expectation before the provider replies.
The stopped ledger must then reproduce that same digest before and after
recovery. The clean result includes `providerExecutionCalls` and
`executionReceiptCodesDigest`. These checks count the local service
callback, without making any external delivery claim.

## Stopped ledger probes

Only a zero exit, complete matching output, EOF and the existing clean CLI
status allow the first fixed provider-ledger probe. That separate process
opens the existing service ledger through `ServiceCreditSqliteStore.openExistingReadOnly`.
Its `getDurableLedgerSnapshot` method reads both histories in one deferred
SQLite transaction and projects them from the same revision. The parent
checks the provider ledger's selection digest against preflight in both
probes. One original grant, 100 distinct successful request/execution
cross-links, exact response commitments and purchased/consumed/held/remaining
units must match the same independent purchase and original command transcript.

In each version 8 ledger probe, that same read-only connection brackets
three original-funding lookups with matching compound snapshots. The first
lookup must return the selected grant, activation, stored lifecycle and
balances. Changing just the transaction ID must return no record. Changing
just the payment intent digest must also return no record even though the
transaction index still selects the original grant. Each change alters one
hex digit in a local lookup key. No payment, proof or HTTP request changes.

The five reads use separate deferred transactions. The two ledger and
execution snapshots must match byte for byte. The parent requires all three
outcomes and the snapshot comparison in both probes. A missing or opaque
read stops the sequence without a retry or forced close. A known mismatch
closes once and withholds the result. The observation covers historical
lookup only. It grants no live payment or service authority and cannot
establish rejection at a public endpoint.

Both observations must show one spent funding record for the original decimal
amount, one grant, 100 consumed units, zero held units and the exact unused
balance. A purchase of 125 units must retain 25 after replay and recovery.
A second debit fails even when the counters still add up. Keep amounts as
canonical decimal strings in the range 1 through 2^255 - 1, matching the
wire validator.

## History validation and ledger costs

Writers verify the complete history on every write transaction. When checking
the proposed write, the store reuses a result check only for the same frozen
execution object and an equal cached result. The comparison table stays
inside that transaction. Offer and grant changes use the same conditional
update as execution changes. A missing match for the previous envelope
causes a rollback.

A writable connection also remembers the revision and checksum of its
last successful transaction. The same revision must have the same
validated checksum. A newer revision can include a peer's work, even when
new keys sort before the original. The writer compares the ordered request
keys and charge digests with its previous snapshot. It checks that the
execution generation and recorded execution IDs persist, started work
cannot revert to preparation, and terminal results and reasons stay fixed.
The legacy model can still reconcile an unlinked unknown before durable
execution is initialized.

The writer also keeps the frozen terms of each offer version and one
lifecycle per grant ID. Hydration verifies each ID against the original
activation. A peer can add offers and grants, including earlier keys in
sort order. Existing terms and grant IDs must persist. Once a writer has
observed expiry or revocation, the grant must keep that state and cannot
gain new requests. A reservation can still be released, and already started
work can finish. When a writer first observes closure it may also see work
the peer started between snapshots.

The request comparison uses one entry per request. Linked successes reuse the
result commitments checked in the current transaction. For older successes
without an execution the writer computes the commitment from the cached
result. It keeps no result bodies in the comparison entries and issues no
additional SQL. Only a confirmed transaction advances the snapshot. An
inconsistent committed history rolls back the operation and quarantines
the connection. A fresh connection has no previous snapshot to compare.

In the [memory test](../../test/service-credit-ledger-writes.test.mjs), a
writer observes 100 charges and then sees the earlier 99-request history
at a higher revision. Two attempts to submit the missing request leave
both the pricing and execution counts at 100. This exercise uses the
execution owner and a shared memory row with declared time and execution
callbacks. Native concurrency and restart behavior remain unmeasured.

In another memory test, two writers alternate requests for different
holders using the same 50 request IDs. The first grant is revoked before
the second holder submits the last request. Each holder consumes 50 units.
The peer and the reopened memory store must each return the correct 100
results without another pricing call. This uses two existing grants and
sequential transactions. It does not establish overlapping process behavior
or satisfy the single-grant clean run.

For each update the writer reads the entire current row, including the
checksum. Only a matching fingerprint and a known canonical layout allow
it to associate the newly parsed results with the previously validated
executions. It freezes each successful result before model restoration.
The restored ledger and any proposed write must supply the same result
for that exact immutable execution. New executions require independent
commitments. The temporary map lasts for this transaction only.

In a separate memory test with 100 distinct results, preparation, fencing
and completion also took 200 result hashes. A peer change, a missing layout
or a fresh connection requires full validation. A rolled back peer read
cannot supply links for another transaction. The two-writer test counts
a fresh check of every earlier distinct result at each change of writer,
including requests with the same ID on different grants.

After reopening that memory ledger the writer validates the full history
once. Reading the 100 originals in reverse order takes 100 deferred
transactions. Each reads and hashes the full row, including the checksum.
For an unchanged row with confirmed ranges the writer parses only the
selected request and reuses the validated executions. It skips rebuilding the model
and rechecking all result commitments during these lookups. This
removed 100 model restores and 10,000 result hashes from the lookup loop.
The 100 reads leave the 25 available units, 100 consumed units and all
original results unchanged. A peer change requires full validation before
the writer can reuse the new revision.

For the same 100 originals, a separate in-memory measurement on Node
24.22.3 counted the UTF-16 code units passed to the store's JSON parser.
It excluded setup, opening the second writer, replay and snapshot checks.
The comparison below covers `c37601f7` and `089e7160`. The latter decoded
only the ledger for a matching row with a confirmed range. The first
preparation still decoded a full envelope with no executions.

| Operations | Full envelope parsing | Confirmed range parsing | Execution records decoded before / after |
| --- | ---: | ---: | ---: |
| 300 preparations, fences and completions combined | 25,368,363 | 9,712,726 | 15,050 / 0 |
| 100 original lookups in reverse order | 16,544,600 | 6,177,800 | 10,000 / 0 |

Both runs produced the same envelope digest at revision 301 and the
same 15,050 result hashes during updates. Changing only another execution
under the same revision and checksum invalidates reuse for both a lookup
and a fresh preparation. Writes still parse all requests and replace the
full envelope on a change.

For an individual read, a binary search of the confirmed grant and request
IDs now locates the request in the current row. Positions in the execution
list can differ because some requests predate durable execution. A released
request still occupies a ledger slot. If another writer inserts an earlier
key, the reader must validate the changed row and commit its read before it
can reuse the new positions.

The same parser counter measured each of these loops separately after
reopening the memory fixture. Hits used IDs 100 through 1. Misses used
IDs 101 through 200. Each hit returned its own `completed.<id>` result.

| 100 lookups | Request records decoded at 089e7160 | With single-request reads | UTF-16 code units before / after |
| --- | ---: | ---: | ---: |
| Original request and execution | 10,000 | 100 | 6,177,800 / 58,784 |
| Delivery by grant and request ID | 10,000 | 100 | 6,177,800 / 58,784 |
| Read-only preparation replay | 10,000 | 100 | 6,177,800 / 58,784 |
| Missing original | 10,000 | 0 | 6,177,800 / 0 |

The full row is still read and fingerprinted even on a miss. The figures
measure parser input only. They do not measure elapsed time or SQLite I/O.

---

[← Hosted package checks and runtime tests](hosted.md) · [Guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [→ Request timing and storage observations](history.md)
