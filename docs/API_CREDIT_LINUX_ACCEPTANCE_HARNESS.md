# Linux API-credit CLI acceptance harness: unexecuted source candidate

`qualification/api-credit-linux-acceptance.py` drives the existing documented
`src/api-credit-cli.js` and `src/issued-provider-cli.js` through inherited POSIX FIFO descriptors. It does
not introduce another buyer, payment, credential loader or provider product.
The harness has not been executed. Native execution remains disabled by the
current user decision. Do not interpret its DATA preflight results as Linux,
SDK/core, SQLite, HTTPS, signer, restart or release qualification.

The explicit version-11 manifest retains the fixed provider journal, start,
ACTIVATE and close sequence, the three selected service authorization
negatives and one pre-credential public-offer refusal attempt to the G1 one-funding/100-request
scenario, persisted provider-ledger, payer spending-budget and retained signer observations,
and the normal fresh-process original-result read. Full G1 additionally
requires the actual accepted native run, changed-offer/different-payment and concurrency evidence. G2 still requires
its specified interruption cutpoints, signer loss,
stale-owner and physical release or controlled HELD observations. Both gates
remain OPEN; a `PUBLIC_OFFER_REFUSAL_PROVIDER_NEGATIVES_LEDGER_INTAKE_PAYER_SPENDING_AND_SIGNER_OBSERVATIONS_MATCHED` report is insufficient
to close them by itself.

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
   service reply has two copies of one receipt template, in the result code
   and in its JSON body. A receipt repeated for a distinct original stops the
   exchange before the next command. The buyer sends the terminal close
   after reply 105 and waits for the clean close marker, EOF and zero exit.
4. A canonical keyless recorded-result inspection profile for the same original
   checkpoint, independently retained pins, payer file, grant, request and proof.
5. The expected historical response, including its no-authority fields.
   Both copies of its receipt template must match the verified first receipt.
6. The explicit backend-ledger profile, matching the recovery database/limits
   and stating one expected unit per request. No unit-price default is inferred.
7. An independently selected canonical signer-inspection V3 profile, requiring
   `GRANT_RECOVERY_V1`, an explicit uncertainty-age maximum, the same existing
   spending-file owner/policy/root/device/limits and original payment/digest/URL.
8. A canonical provider V3 FRESH profile selecting JOURNAL_ONLY, the same
   purchase offer/selection/terms, execution-receipt product and provider ledger
   database/root/limits used by both historical probes. Provider HTTPS is bound
   to the exact selected `127.0.0.1` origin; its independently selected RPC URL
   is the fixture's numeric loopback WebSocket URL with its explicit port.
   The historical testnet facilitator receives that URL through its explicit
   provider configuration. It applies the selected historical chain policy.
9. An explicit new-journal profile for that same provider journal and selected
   device. Initialization is a separate fixed CLI mode; no existing directory
   is adopted, reset or removed.
10. Exactly one preselected ACTIVATE command, with ID `acceptance-activate`,
    the observer filename for the original payment hash and an independently
    retained record key. The actual provider validates that pair against its
    retained original before opening the observer; DATA preflight does not
    authenticate the record key, grant, chain or authority record.
11. An existing provider TLS key/certificate frame in its own private binary
    file. The harness generates no key, certificate, proof or signature.
12. The closed selected negative profile described below. It changes existing
    proof-bound DATA without generating a cryptographic signature.
13. A canonical `offerRefusalProfile` with `offerRefusalVersion: 1` and one
    explicit different positive safe-integer `offerVersion`.
14. A pinned `observerPreparation` fixture with at most four retained
    synthetic observations and an independently signed attestation for the
    same original. Before funding, preflight derives the initial observer
    state from the provider configuration and transaction, then compares the
    record ID, target binding and SQLite record key with the attestation. It
    verifies the public envelope against the selected authority. Preparation
    repeats the identity check before opening the observer store.

Before funding, the same observation decoder and transition ordering used by
the SQLite-backed producer replay the retained replies against the initial
state in memory. The resulting revision, inclusion and first-threshold
commitments must match the attestation. The provider preparation stage still
requires a matching prepared request and known close from the real store.

The pure preflight uses the real non-DP bootstrap, command, service-wire,
ready-query, original-checkpoint and recorded-result codecs before any TLS
material or buyer credential is read. Using the verified attestation and the
same activation rules over a disposable in-memory ledger, it checks the
expected grant ID and looks up that grant by the exact original funding
identity. It verifies the separate original-grant query proof and the 100
distinct service proofs with the product verifier. Replay and recovery reuse
the first proof. The preflight generates no proof, signature or payment and
never adopts actual prepare output as an independent pin. The product performs
its own checks at execution time.

The fixture must fit the provider's configured header and control channel
limits. Preflight projects the 100 successful executions in memory and checks
the ledger and physical envelope byte limits using full-width execution clocks
and revision. The projection checks the selected successful workload and
does not measure SQLite allocations or establish runtime capacity.

After pure preflight, the parent first runs the selected public-offer refusal
attempt described below. Its specific marker, exit and EOF barrier must match
before the parent runs the existing fixed journal initializer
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
READY report, complete EOF and zero exit before the parent sends the single
preselected ACTIVATE. Only the same provider's matching ADMITTED reply allows
handoff and the 100 requests plus exact replay. The parent drains bounded
provider output while preparation runs. A refusal or uncertainty withholds
ACTIVATE and handoff without retry, replacement or a repeated preparation.

After the buyer's complete clean exit, the fixed negative probe must match all
three selected authorization refusals and known client-close observations while
the same provider remains live. The parent then sends exactly one explicit
CLOSE command to that provider. Its exact CLOSED response, EOF, zero exit and
existing clean provider marker must all match before either ledger probe can
open the provider file. An activation/start/close ambiguity prevents later
stages. Parent endpoint closure does not establish physical release.

Only a zero exit, complete matching output, EOF and the existing clean CLI
status allow the first fixed provider-ledger probe. That separate process
opens the existing service ledger through `ServiceCreditSqliteStore.openExistingReadOnly`.
Its `getDurableLedgerSnapshot` method reads both histories in one deferred
SQLite transaction and projects them from the same revision. The parent
checks the provider ledger's selection digest against preflight in both
probes. One original grant, 100 distinct successful request/execution
cross-links, exact response commitments and purchased/consumed/held/remaining
units must match the same independent purchase and original command transcript.
The parent checks both probe replies against the purchase terms. It requires
one spent funding record for the exact decimal amount, one grant, 100 units
consumed, zero held units and the purchased balance minus 100 still available.
For example, a 125-unit purchase must retain 25 units after replay and after
the fresh read. A second debit fails even if the counters still add up.

On provider restart, the service ledger can be empty of grants when payment
binding preceded activation. If a grant exists, the provider checks its offer,
holder and capability commitment alongside the execution history before
opening intake. It then compares that same grant with the transaction in the
pinned intake row and the original challenge, including the purchased units,
expiry and authority profile. A mismatch stops startup before the listener
opens. These checks neither renew the grant nor authorize a service call.
The two stores are read separately. The comparison provides no cross-store
transaction or proof of an actual restart.

The stopped provider reader keeps the immutable ledger and execution history
validated on open. Each projection still checks file identity, connection
settings, schema and integrity and reads the full bounded row in a new
transaction. The SHA-256 of the returned text must match the opening text,
including the checksum field. A mismatch rolls back the read and quarantines
the handle even if the revision number is unchanged. Closing the handle
drops the view. Writable connections continue to read the current revision.

The stopped reader indexes grants by transaction and activations by ID.
The original funding query compares the full identity before returning a grant.
It searches sorted offers by ID and numeric version and requests by grant
and request ID. On both read-only and writable handles, a successful
request linked to an issued receipt must pass the same receipt check
whether read by key or together with its execution.

In the memory test, the reader opens a 100-request store and performs
307 projections. Each original accounts for one funding lookup, one request
lookup and one compound receipt lookup. Seven other reads check the
surrounding state and replay. The trace still contains 308 full row reads,
including the opening read. Model reconstructions fell from 203 to one
on this trace. The native probe performs one compound projection per
opening and its latency is unmeasured.

Writers verify the complete history on every transaction. When checking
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

This comparison uses one entry per request. Linked successes reuse the
result commitments checked in the current transaction. For older successes
without an execution the writer computes the commitment from the cached
result. It keeps no result bodies in the comparison entries and issues no
additional SQL. Only a confirmed transaction advances the snapshot. An
inconsistent committed history rolls back the operation and quarantines
the connection. A fresh connection has no previous snapshot to compare.

In the issued receipt memory fixture, a writer opens with 100 charges and
then reads the earlier 99-request history at a higher revision. Two attempts
to submit the missing request leave both the pricing and execution counts
at 100. The fixture uses a shared memory row and establishes no native
concurrency or restart behavior.

In a separate memory test of 100 distinct results, preparation, fencing and
completion took 15,050 result hashes, down from 29,900. Each step checks
all earlier successes. Completion also hashes its input and the new linked
result independently. The count excludes replay and other kinds of hashes.
The store still reads and rewrites a single row. SQLite throughput remains
unmeasured.

The clean transcript uses two batches of 50 metered requests. After the
50th metered reply is matched, the runner leaves the next buyer command
unwritten for at least 1,050 ms. This crosses the provider's 1,000 ms
admission window, which permits 64 starts. The second batch and its exact
replay leave room for the three later refusal probes. The selector keeps
observing the processes during the pause. The grant expiry and run deadline
remain in effect throughout, and an early buyer EOF leaves the run unknown.

The parent checks the purchase expiry and the monotonic deadline after
observer preparation and before each write of ACTIVATE, handoff and service
commands. This includes each remaining fragment after a partial write.
Through the first batch, both clocks must leave more than 1,050 ms for
the mandatory pause. After that pause, the second batch and replay only
require both windows to remain open. The check reserves no time for I/O.
If this check refuses a write, the process outcome stays UNKNOWN and the
parent sends no more commands. The private `serviceWindowRefusal` entry
records the stage, bytes already sent in this frame, required pause and
which clock limits failed.

Before opening the ledger, each probe derives the expected execution
generation from the selected provider's ledger ID, policy and capacity.
The stored generation must match, and all 100 executions must use the
provider's selected duration. The policy maximum alone cannot determine
that duration. A mismatch withholds the observation and stops the probe
before it opens the payer history.

The provider ledger re-derives each receipt from the durable execution ID
after validating its link to the original request. The ordered digest must
match the 100 distinct receipts from the buyer transcript. The exact replay
and the fresh keyless result both reuse the first verified receipt.

After service ledger closure, the same probe opens the selected stopped
provider intake read-only. Any SQLite sidecar or file generation change
refuses the observation. One transaction reads the original BOUND row and its
retained official outcome. Both are compared against the independently
selected buyer checkpoint, including the purchase requirements, payment
payload and transaction identity. The stored row and official outcome must
name the observer file and record key selected by ACTIVATE. The probe also
matches the provider authority record, service selection, issued challenge
and pending reconciliation limit. Clean G1 sends no RESUME command, so
only first-attempt settlement with zero observations qualifies. Its upfront
result and encoded PAYMENT-RESPONSE must agree with the original payer,
transaction and network. An expired funding receipt preserves a SETTLED
record inside it but cannot qualify a new grant. These comparisons check
history consistency and confer no activation or chain authority.

The reader checks closure before returning.
If rollback or close is uncertain, the process holds the handle and refuses
another acquisition by path or file identity. The parent compares the two
complete observations across fresh-process recovery.

The probe next opens the stopped payer V6 store read-only. It projects the
retained original funding checkpoint, owner epoch and all original service
requests from one committed SQLite snapshot. The verifier requires exactly
the 100 selected request IDs, their original bytes and their exact result
codes. It publishes only the count, epoch and digests, after verified reader
closure. Changed, foreign or incomplete originals withhold the observation.

During a transaction, each payer custody scan links validated originals,
dispatch intents and responses by grant ID and request ID. The link table
holds at most the policy's request limit and lasts for one validation.
Every scan rebuilds the bindings and compares the stored envelopes. Reads
outside a transaction still fetch the referenced rows individually.

Each scan computes the challenge and payment digests from the funding
headers and checks both against the stored columns. It uses these values
to rebuild each intent and grant quarantine. A response must match the
rebuilt intent and its original request. Each scan reads the stored policy
again and checks it against configuration. Rebuilding an intent uses the
canonical bytes of its validated, immutable original and the digest of that
scan's policy. A caller-supplied copy still undergoes full validation.

In the 100-response memory fixture, the reader computes each funding
header digest once, the policy digest once (previously 100 times) and
100 original checksums (previously 200). It still checks all 100 intents
and all 100 responses. These counts cover the named hash operations only.
The scan still reads the full history. Native elapsed time remains unmeasured.

V6 performs each public data read in a fresh transaction on both writable
and read-only handles. Each lookup takes its original, intent, response or
grant quarantine from the validated scan. The reader checks every grant and
the payment checkpoint before returning a result, including a missing key.

Each open V6 reader or writer compares its owner epoch, funding revision,
status, ambiguity flag and complete original payment checkpoint with the
last committed state it observed. When taking ownership, a writer checks
that the epoch advances exactly once and funding stays unchanged. Each
subsequent scan checks a private comparison value before returning data
or starting a mutation. An empty store must
remain empty until this writer commits the original funding pair and
checkpoint. The writer compares the exact funding envelope with its
readback before committing. Only a confirmed funding transition updates
the comparison value. A rollback preserves the previous value.

Taking ownership must also preserve every grant's request history. V6
compares a private digest of the ordered original, intent, quarantine and
response checksums before and after the epoch change. A stopped result
reader compares each scan with its opening digest, even for a key it has
never read. This catches loss of a complete request or a different valid
result at the same key without another query.

An active writer allows additions in any key order. It remembers one
table tag and checksum per validated row, up to four times the request
limit per snapshot. It keeps no request or response bodies in this set.
The first snapshot comes from the read after the owner change. Each
subsequent scan must still contain every previously confirmed row across
all grants. The same scan builds the next snapshot without extra queries.
A write includes its verified row in that snapshot. The writer adopts
the snapshot only after a successful transaction. A rollback leaves the
previous snapshot intact.

In the memory fixture, losing the entire 100th request before its first
lookup prevents a second dispatch. If another grant loses a request during
the callback or just after the response commit, the client reports an
unknown outcome and refuses another submission. A committed response
remains in the fixture even when the client cannot confirm it.

An unexpected change stops the operation and quarantines that handle,
even if the replacement checkpoint has valid checksums for the same
payment. The comparison ends at close. Reopening still requires independent
pins to read the checkpoint. The memory tests cover these decisions and
do not establish rollback detection across restarts or SQLite durability.

Both V6 client methods, `readOriginal` and `readOriginalRecoveryState`,
read one request in three transactions. Independent funding
reads bracket a single snapshot of the selected original, dispatch intent,
response and grant quarantine. The client compares all three funding views,
including for a missing key. A quarantined grant cannot report a clean miss.
Previously observed funding ambiguity also prevents a clean miss, without
writing a new custody quarantine. Both methods remember the same linked
checksums, so alternating calls cannot hide a lost intent or response.
`readOriginal` returns only the original record on a hit. Use
`readOriginalRecoveryState` to inspect the uncertainty fields as well.
The snapshot omits payment headers and checkpoint bytes. The two funding
reads do not make the operation atomic across stores. V2 through V5 keep
their existing read interfaces.

V6 direct submission uses `getOriginalSubmissionSnapshotV6` between two
funding reads. It adds just two flags to the recovery data. Capacity covers
the whole store. Pending work covers other requests on the selected grant.
The submitted key's own intent and response are checked separately. A prior
funding ambiguity blocks a fresh request. A previously observed original
that disappears triggers a custody hold.

During the same V6 owner's lifetime, listing recovery keys records the
presence of each selected-grant request ID in the existing bounded index.
A later list must still contain each of those keys, even when the count is
unchanged. A matching ID on a different grant cannot satisfy this check.
Reading the original adds its checksum to the same entry. Listing keys
again preserves any known original, intent and response checksums.

When a duplicate or conflicting submission finds a stored original, V6
checks the linked history and remembers the stored checksums before
refusing the candidate. If the selected grant previously filled the store
and a later admission reports space for a new key, the owner stops before
retention. These checks use the existing reads. They retain no request or
response bodies in the index and do not survive owner replacement.

Admission reserves nothing. The owner uses `retainNewOriginalRequestV6`
to require a new row even when an identical original appears after admission.
The existing `retainOriginalRequest` API remains idempotent. The retention
and intent transactions each check for pending work on the grant under
`BEGIN IMMEDIATE`. Before dispatch, a fresh linked read must confirm the
same original and intent, no response, no quarantine and no other pending
dispatch on this grant. After dispatch the owner checks the selected pair
before recording the callback result and confirms its response on readback.
A mismatch leaves the outcome unknown and prevents another submission.

One memory-backed test starts with a declared funding row and checkpoint,
submits 100 distinct requests to the V6 owner, closes the writer and checks
the full history digest. A new reader returns the first result on exact
replay without a second submission. A separate last-slot test checks the
four-table scan sequence and changed-content refusal. These controls do
not measure native SQLite performance or establish provider delivery,
debit count or recovery after a process restart.

The pending list uses the ordered pairs left after matching the responses.
It includes only the selected grant's intents that lack a recorded response.
An original without an intent stays out of that list. No lookup result
survives as a cache for the next call.

Opening a writer still checks the history before and after the epoch update.
The second check uses a new snapshot and requires exactly one epoch advance.
Each request, intent or response write uses its own pre-write validation
and reads the inserted row back before commit. A later operation always
rechecks the stored state, including the current request count.

The memory tests count scans and keyed lookups for 100 requests, including
two grants with repeated request IDs. They also cover read transaction
failures and inconsistent epoch readback. SQLite latency, lock contention
and durable recovery still require a native run.

After the 100 submissions above, the recorded-result test rejects a changed
cost limit and retrieves the original response without another submission.
It checks a single child close separately. When the Node test runner adds
tracking symbols to the close promise, the wrapper must report
`CLOSE_UNKNOWN`. An uninstrumented close must resolve without a hold.

Before and after recovery, the probe opens the existing payer spending file
with the four-table `GRANT_RECOVERY_V1` inspection owner. Each connection
uses `readOnly`, enables `PRAGMA query_only=ON` and uses deferred `BEGIN`.
There is no fallback to a writer or `BEGIN IMMEDIATE`. A memory test checks
both opens, identical retained history, nine read transactions per connection
and both closes under a simulated writer reservation. Real SQLite locking
and the Linux run remain unverified.

Signer and grant-query records can change without advancing the spending
revision. Each inspection validates the complete history at open and keeps
a private SHA-256 digest of the journal text and the ordered payment IDs
and record text in each selected table. The digest includes table counts
and field lengths. Every read, including a missing payment lookup, checks
the owner, policy, schema and budget again and rereads all selected rows.
An exact digest match allows the reader to reuse the opening validation
of the signer and grant-query data. It returns only freshly read values
after commit. A change rolls back the read and holds the handle.

Closing drops the digest. A new connection must validate the history
independently. Comparisons across the two probes still require the buyer's
independent pins and the parent checks below.

The active buyer uses a writable spending owner for each service admission.
Every guard still enters `BEGIN IMMEDIATE`, validates the budget and owner
epoch and reads both tables. After commit the handle keeps the bounded
budget text, signer phases and a SHA-256 digest per retained record.
An unchanged record reuses its validation. The signer can complete the
same intent, and a grant query can first appear for that signed original.
Missing rows, replacements and changes to a completed spend hold the handle.
An uncertain commit never advances its last acknowledged revision.

The memory case for one spend and 100 owner guards checks 100 transactions
and 100 fresh reads of each table. It does not run the service commands or
measure SQLite throughput. The writer discards this history on close.
Across skipped revisions it checks the observed reservation prefix, spend
days and minimum number of changes. It cannot reconstruct intermediate
commits or establish continuity across independent opens.

The probe derives the OPEN_EXISTING profile from the independently declared
CREATE_NEW selection. It retains the same account, policy, store/owner
identity, epoch one, device, private root and file limits. It never adopts
metadata from a database,
transfers ownership, creates a missing file or falls back to a signer-only
schema. The opener also validates its retained signer and grant-query rows.
The probe has no signing, record-retention or grant-query-write operation.

Four current-owner guards bracket two complete spending loads and one retained
signer read through the actual same-owned signer/age protocol. That read also
observes the retained grant query through the same owner. Both spending strings
must be identical and pass the actual spending-history decoder and journal
arithmetic. Exactly one SPENT row must bind the same payment ID, accepted
network/asset/recipient/amount and preparation digest used by the real spending
wrapper. That digest uses the existing codec's captured JSON bytes; the
unrelated sorted snapshot encoding must not replace it. RESERVED, UNKNOWN,
missing, foreign, extra or changed originals fail the clean scenario. Money
exposure and provider service units are separate observations.

The selected signer record must contain SIGNED_DATA for that same original.
Its transaction hash, complete serialized checkpoint and all independent pins
must equal the independently selected handoff checkpoint and commit pins. No byte or expectation is learned from actual child output or the database. An intent-only, missing,
foreign or different signed original cannot qualify the clean scenario.

Before any store opens, preflight derives two SHA-256 digests from the buyer
commit and handoff. The first covers the complete canonical V1 grant-query
row, including the selected profile bytes. The second binds that row to the
payment ID, original digest, funding URL, transaction hash, checkpoint and
independent pins. Both observations must reproduce both preflight digests.
An incomplete first observation stops the runner before recorded-result
recovery. An unknown query read follows the existing owner uncertainty rules.

The spending journal includes the actual recorded day and revision, which
preflight cannot predict. Each probe must report a valid day, revision and
SHA-256 digest of the stored bytes. The parent compares the complete reports
across recovery and refuses missing or additional fields, duplicate JSON
members and claims of delivery or acceptance.

The actual V3 selector and signer/age owner perform the existing read, UTC-day,
current-owner, revoke and close protocol. A read-only facade records only its
two bounded journal loads; it forwards original method returns unchanged and
exposes no CAS, signing or record-retention method. The existing budget verifier
checks those same bytes after the same known close. There is one payer owner,
with no extra connection, probe process or database copy. Throwing or opaque
reads retain the original protocol's UNKNOWN behavior without a forced close
or another acquisition.

Budget arithmetic observes the stored day. The signer owner separately checks
its current UTC observations and selected uncertainty-age policy. The redacted
stable history digest excludes the current day, so a normal read across midnight
is not mistaken for changed history. No clock, expiry or age observation releases
a reservation, replaces an original, authorizes a signer or permits dispatch.
The provider owner must close before the payer owner opens; the two stores do
not share an atomic snapshot.

This normal retained-history observation is a prerequisite for G2 qualification,
not a SIGNER-RESPONSE-LOSS result. No signer-response-loss or interruption
cutpoint has been run, and no new signature is produced by either probe.

The next application process uses only `--recorded-result-fd`
and `--output-fd`. It receives no credential or service-command input. Its
same-original cached response must match the selected first response exactly.
For a cache hit, the owner checks the dispatch status against the presence
of a retained intent. When present, it rebuilds that intent from the original
request, funding revision, selected custody policy and the two encoded headers
from the independently pinned checkpoint. This check also applies after a
lost local response. A mismatch stops the funding lookup and withholds the
result. A cache hit without an intent still requires reconciliation.

Before returning the result, the owner reads the selected grant and offer
from the same stopped provider handle. This additional deferred read checks
the full row fingerprint and must match the receipt revision. It selects by
both the independent payment hash and the original grant ID, then rebuilds
the funding commitment against the payer's retained challenge. Changes to
the offer, authority, holder, amount, units or expiry prevent output even
when the provider receipt is internally consistent. The same check applies
when the local response is missing. A revoked grant can still describe an
earlier result. This comparison neither grants service authority nor verifies
chain inclusion. The two stores still have separate read transactions.
Normal process exit is observed; no interruption or hardware durability claim
is made. A second fixed ledger-probe process must return the identical complete
provider-and-spending observation after recovery. After both application
owners report close, the parent records the device, inode and stable metadata
of five original SQLite files and any rollback journals. The files are the
payer, spending, service, intake and selected funding observer databases.
The private result reports `recoveryDatabaseCount: 5` in version 18 for the
ordinary run and version 19 for retained funding. The same files
and journal metadata must match before and after the keyless recovery and
after the second observation. WAL or SHM sidecars cause refusal in this
DELETE-journal scenario. The parent opens no additional SQLite handle for
these boundary observations. An accepted native fixture and release evidence
remain prerequisites.

The accompanying provider fixture is pure codec DATA with deliberately invalid
signature-shaped bytes, synthetic authority text and a declared CA. It is not
an accepted native fixture. The explicit non-DP V3 buyer bootstrap can select
the existing closed loopback HTTPS read session with the same CA and an explicit
unprivileged port. V2 keeps its public pinned-route policy. See [the V3 read
bootstrap](API_CREDIT_LOOPBACK_READ_BOOTSTRAP.md). The preflight states the selected
buyer read profile and never falls back to public reads. This source selection
does not establish OS/network isolation or native fixture acceptance. All routes
and native resources still require separate review before a future native run;
neither this preflight nor the Python source supplies a network sandbox.

The service ledger, funding intake and payer history each have their own
committed snapshot. Spending and signer observations remain separate. The source
adds no table, writer, grant activation or ledger migration. Store validation,
pure state/execution hydration, original identity, unit counters and result
commitments are checked. Matching records establish neither provider nor chain
authenticity. The SQLite close check precedes output. Native physical release
remains unqualified. A throwing or opaque read retains uncertainty without another
read/close attempt. Known bounded semantic conflicts may close once and still
withhold the result.

## Prepare the buyer transcript

In the managed task, send the reviewed buyer selection to the preflight
entry with the preparation flag. Route stdout to the private task capture.

```sh
node qualification/api-credit-linux-acceptance-preflight.mjs --prepare-buyer-transcript \
  < "$SPV_TASK_SCRATCH/buyer-selection.private.json"
```

The selection is canonical JSON with six string fields. These fields are
`runProfile`, `recoveryProfile`, `recoveryReply`, `fundingCommands`,
`fundingReplies` and `serviceOriginals`. The funding fields contain the
four LF-terminated prepare, commit, funding submission and handoff frames
and their reviewed replies. `serviceOriginals` contains canonical JSON
text with exactly 100 ordered request and proof pairs. Each pair contains
`originalRequestJson` and `authorizationHeader` only.

Both transcript preparation and acceptance preflight apply the buyer's
non-DP preparation and purchased grant query checks. The prepare input must
use the selected payer and exact payment challenge header. Its request and
context IDs, request body and context bytes must match the independently
pinned checkpoint. The commit query must match the selected purchase and
carry the exact ASCII bytes of `publicCaPem` encoded as base64. The sum of
`requestDeadlineMs` and `closeGraceMs` may equal the buyer's
`configuration.serviceOptions.deadlineMs` but cannot exceed it. A mismatch
rejects the transcript without rewriting any input. These comparisons do
not establish certificate trust or grant issuance.

Use the output's exact `commands` and `runReplies` strings for the
manifest's buyer files. The returned `fixturePins` entries contain their
byte lengths and SHA-256 digests. The tool reads the service URL from the
reviewed buyer profile, preserves the original request and proof bytes,
copies the first service input for exact replay and adds the final close
without a reply. Service receipt expectations use `sha256:` followed by 64
zeroes. Use that same placeholder in the reviewed recovery reply so
preflight can require the two expectations to agree. The full native
preflight still checks the proof signatures, provider, RPC, observer,
spending and ledger selections together.

## Assemble the clean candidate manifest

Use the runner from the exact checkout selected for the clean Linux run. The
source plan combines both application catalogs with the runner and its fixed
probes. It validates the checked-out source bytes and the catalog admissions.
Package rows come from the catalogs. The later candidate file check compares
those rows with the installed package bytes.

```sh
python3 -I -S -B qualification/api-credit-linux-acceptance.py --source-pin-plan
python3 -I -S -B qualification/api-credit-linux-acceptance.py \
  --prepare-candidate-manifest --selection-sha256 "$REVIEWED_SELECTION_SHA256" \
  < "$SPV_TASK_SCRATCH/manifest-selection.private.json"
```

Keep both outputs in the managed task's private capture. The input selection
contains `version: 1`, the reviewed `sourcePinsSha256`, `bootstrapMs`,
`totalMs`, and the independently reviewed `node` and `fixturePins` objects.
The buyer preparation output supplies the pins for its two transcript files.
The manifest assembly verifies the input digest and reproduces the reviewed
source plan before emitting the version-11 manifest. It leaves the runtime and
fixture files unopened. Review the emitted manifest digest for the separate
candidate file check and later execution.

## Recovery contracts and Linux behavior checks

Run the eight contract suites and the simulated exchange with
`bash scripts/test-native-integration.sh recovery-contracts`. The launcher
runs each Node suite in a separate process with SQLite disabled. Each suite
has its own minimum passing count, so additional tests in one suite cannot
mask a missing group in another. The counts are 3 for mock SQLite open
state, 102 for payer ownership, 62 for ledger ownership, 18 for intake,
14 for spending, 21 for buyer command outcomes, 15 for V2 preparation and
71 for SPV commitments. The buyer cases use declared operations and memory
channels, including a failed stream write with another command queued.
The cases cover refusal of a second prepare, commit or submission under a
new command ID after a bound, rejected or conflicting result. They check
independent funding, recovery and output observations under
the [command host exit rules](BUYER_ORIGINAL_COMMAND_HOST.md#exit-classification).

The issued provider test starts with an empty memory ledger, registers the
offer, initializes the execution policy and applies a synthetic activation
record derived from the selected public terms. After 100 requests the same
activation returns the exhausted grant. An internally consistent grant for a
different payment, unit count or expiry fails the retained funding check.
Replaying the original request returns its
first receipt without another charge. Other cases cover a missed conditional
update at expiry and the capacity used by released requests from before
durable setup. The tests use a declared clock and no funding verifier.
The Python exchange uses declared process and descriptor ports. Its receipt
requires at least 74 cases with zero skips, failures or expected failures.
The launcher checks that Python is at least 3.10 before starting any suite.
Use the Node version specified by the selected workflow when reproducing hosted evidence.

Run the Linux behavior checks with
`bash scripts/test-native-integration.sh linux-behavior`. The command first
checks the main capacity job's separate V3 manifest with
`sh scripts/test-current.sh --plan`. Changes to the buyer custody modules
must match both the application catalog and the V3 source pins. Plan inspection
reads 22 inputs and selects 108 cases without running or counting them.

The Linux checks use declared data for CLI preflight (40 cases), ledger
(32), recorded result recovery
(48), spending (29), signer
history (37), provider lifecycle (37), service refusal (36) and public
offer refusal (21). Each suite must exit successfully and report at least
its listed count with distinct passing case IDs and zero native executions.
The recorded result suite uses the application promise contract in a separate
Node process. It requires cases for changes to the payment, offer version,
price policy, recorded dispatch headers, request limit and revision. It also
checks dispatch status after response loss, refusal before output, retention
after an unconfirmed read and a cache hit after 100 calls.
The ledger suite tests the stopped store separately with
memory file and database ports.
The signer suite must cover both read-only ledger probes, a change in
retained records at the same budget revision and the writer's grant-query
check before spending. It also requires each custody write, completion
of the original intent between reads, 100 active owner guards, record
changes after open or commit and preservation of the spend day. Extra
cases cannot replace these eight checks.
The suites do not start the Linux acceptance processes or establish G1.

The automatic integration workflow selects one contention round, durable
SQLite and loopback tests, and the recovery contract checks for PRs to
`main` and pushes to `main`. PR jobs select the GitHub merge commit. Each
job verifies that its two parents match the event base and head in that
order before running its tests. The verdict includes those revision IDs
and the tested merge revision. The jobs also run on PR edits so retargeting
to `main` triggers the checks. The recovery job installs no project
dependencies and checks the source tree before and after the run.
Only that job fetches full history, so the catalog verifier can read the
observation's pinned baseline. Before the contracts, it runs
`node scripts/check-current-api-credit-baseline.mjs --check-candidate "$SOURCE_REVISION"`.
Its tree receipt requires the candidate check and the contracts to pass.
The automatic profile also requires all eight Linux behavior suites before
issuing that receipt. The recovery-only label keeps its existing selection.
The candidate check parses static relative imports separately for each role.
It does not evaluate the application or refresh the published observation.

The durable job runs the four-store SQLite smoke check in its private runner
directory before installing packages. The smoke check uses the pinned Node
runtime and repository modules. A zero exit and the exact success marker are
required before the job proceeds to dependency installation.
The full SQLite store suite runs separately and must report at least 150
passing tests with no skips. The `durable` command verifies the other six
files separately. Minimum passing counts include nested tests and come from
the selected source. They are 71 for execution ownership, 17 for HTTP
sessions, 18 for HTTP integration, 48 for the loopback demo, 24 for the
local load pilot and 27 for the benchmark tests. A short report or a skipped
case in any file prevents the job from issuing its durable receipt.
The durable job verifies the clean checkout before the smoke check, again
before and after dependency installation, and at the end. Once installation
has started, source verification permits the `node_modules` directory and
still checks all tracked files and new files elsewhere, including ignored
files.

The requested integration workflow uses the same check definitions and
reports under separate job names. Same-repository labels select the exact
PR head. The **Automatic native integration verdict** requires successful
automatic checks and the same verified source tree from contention, recovery
and the durable suite. Each receipt requires its selected checks to complete,
followed by source verification. For a push to `main`, the durable receipt
also requires all 50 contention rounds. Use the observed verdict check name
when reviewing branch protection.

The 50-round contention test runs after the SQLite smoke, full store suite
and durable suite pass on a push to `main`, or during the explicit extended
integration run.
Official x402 interop and the extended demo and benchmark commands remain
part of that explicit run. Branch protection and hosted runtime evidence
are tracked separately.

## Future managed invocation

### SQLite storage requirements

Use a private directory on a single-device volume for the spending store.
In containers, prefer a dedicated ext4 or XFS bind mount. Check that the
scratch directory, store directory and newly created files report the same
`st_dev`. Some overlay configurations report different devices for files and
directories. Before the reopen test, the integration job reports filesystem
type and available bytes. If the selected smoke requires more space than is
available, the step reports both byte counts and stops before creating a
probe. Otherwise it compares a temporary regular file with the directory
on the same volume. The probe closes on both success and mismatch without
leaving a named file. A mismatch stops the job.

Allow at least 10 GiB of available space plus reserved bytes, twice the
database limit and 65,536 bytes for journal overhead. The smoke profile
requires 10,737,614,848 bytes with a 65,536-byte limit and zero profile
reservations. Leave additional room for the task and other reservations.
The smoke checks the selected profile before creation and reports
`SPENDING_CAPACITY` with available and required bytes on a shortfall.
The owner continues to check actual capacity and device identity during use.

### Reopen and acceptance sequence

Before the full Linux run, qualify the four SQLite ownership paths with
[`sqlite-open-state-native-smoke.mjs`](../qualification/sqlite-open-state-native-smoke.mjs)
in a separately approved managed task with a fresh private scratch. It uses
four new synthetic databases and performs two consecutive read-only
inspections per store. After each close it checks the database's identity,
size and modification metadata and verifies that its directory still
contains only the selected database. The intake starts empty and must return its exact
missing-record code after both close attempts. This standalone source
candidate remains unexecuted.

The runner can check the selected manifest, runtime binary, source tree and
text fixtures before native execution. Supply the manifest digest retained
from the independent review. Before reading source and fixture files, the
runner checks the Node file's owner-execute bit, ELF header and full reviewed
digest in one pass. It accepts little-endian ELF64 for x86-64 or ARM64, the
architectures supported by the RPC server and ledger probe, and requires a
binary that matches the host when running on Linux. It also encodes the exact
preflight request, rejects invalid UTF-8 or a request above the 16 MiB wire
cap, and reports its encoded length as `preflightPayloadBytes`. The runner
also encodes the observer preparation, service refusal and ledger inputs once
and calculates their sizes with the maximum deadline field. It checks the
child input limits of
2 MiB, 9 MiB and 9 MiB, respectively. The `maximumProbePayloadBytes` field
records these upper bounds for the selected inputs. Both ledger observations
use the same serialized selection and input limit. At launch the runner
inserts the remaining opening budget after reserving the probe files and
checking any provider peer.
The runner requires 106 buyer command frames,
105 reply frames and one recovery frame. Each frame is an LF-terminated UTF-8
JSON object with unique member names. The buyer command count, line sizes and
total command and reply bytes must fit the selected buyer limits. Line sizes
exclude the framing LF and totals include it. Recovery uses its separate
4 KiB cap. The runner also checks the deferred receipt placeholders for
service and recovery. The total deadline must leave time
beyond the funding allowance and service admission pause. The file check also
rejects a declared purchase or attestation window that cannot fit the
requested timing even at the earliest permitted start. This check uses the
fixture times. The `fundingWindowFitsAtCheck` field separately reports
whether the current wall clock permits the selected funding budget and
admission pause. It can be false when all file pins match. Execution checks
the current window before reserving output and again before launching Node
preflight. Output preparation counts against the total deadline.
Node preflight validates canonical encoding and fixture
semantics and must return the same timing fields. Before starting the
public-offer refusal probe, the parent checks that the attestation and
purchase remain usable for the selected funding allowance and that the parent
budget still covers the funding, pause and any selected retained funding
observation. After the optional observation, the remaining time must still
cover funding and the service admission pause. The launcher rechecks that
budget, the purchase and attestation windows, and spending capacity at
each of these points.

- Before preparing RPC inputs and again after verifying the source and runtime pins, before spawning RPC.
- After RPC is ready and pins are verified, before creating the provider journal.
- After journal setup, before reading provider TLS material, and again after verifying pins, before starting the provider.
- After the provider reports readiness, before reading the buyer credential, and again after verifying pins, before starting the buyer.

A timing refusal stops startup at `FUNDING_WINDOW`. The loader, libraries and Node version still
require runtime evidence. The file check reads metadata only for the buyer
credential and both TLS bundles and emits its report to standard output.
The output path `linux-cli-acceptance` must be absent at the start of both
modes. The file check verifies its absence again before reporting success.
Execution reserves it with exclusive directory creation before starting a
process. An existing path or a failure to inspect it stops the run.

The file check reports `spendingRequiredFreeBytes`, `spendingAvailableFreeBytes`
and `spendingShortfallBytes` as decimal strings. The shortfall is zero when
`spendingCapacityFitsAtCheck` is true. A candidate can match the file
pins and still lack space. The spending volume must have at least 10 GiB
plus `reservedBytes`, twice `maxDatabaseBytes` and 65,536 bytes available
to the current user. When fragment and block sizes differ, the launcher
uses the smaller estimate. This observation reserves no space.

Check `spendingFixtureDeviceObservation` independently of free space. It
compares the existing `run-profile.json` with its scratch directory and the
selected spending device without creating a probe file.

| Observation | Interpretation |
| --- | --- |
| `MATCH` | The fixture and its directory both report the selected device. A newly created file can still differ. |
| `FILE_DEVICE_DIFFERS` | The directory reports the selected device but the file does not. Check for a separate file mount or an overlay that reports different devices before scheduling execution. |
| `OTHER_DIRECTORY_DEVICE` | Scratch is on a different device. Its files cannot establish how the spending volume behaves. |

The file check can succeed in all three cases. A fixture observation alone
cannot qualify the storage layout.

Execution stops at `SPENDING_CAPACITY` on insufficient space before output
creation or at any of the startup checks above. Node
preflight must return the same requirement from the selected spending
profile. When the output directory shares the selected device, the launcher
also compares the first new receipt file's device with the directory's
device before starting Node. A mismatch stops execution at `STORAGE_DEVICE`.
An output directory on another device supplies no such evidence. The store
owner still checks the actual database and available space at use time.

```sh
python3 -I -S -B qualification/api-credit-linux-acceptance.py \
  --check-candidate "$SPV_TASK_SCRATCH/manifest.private.json" \
  --manifest-sha256 "$REVIEWED_MANIFEST_SHA256"
```

After separate native approval and source/dependency/runtime/resource review,
an owned task may invoke the following source candidate:

```sh
python3 -I -S -B qualification/api-credit-linux-acceptance.py \
  --execute-candidate "$SPV_TASK_SCRATCH/manifest.private.json" \
  --manifest-sha256 "$REVIEWED_MANIFEST_SHA256"
```

The runner supplies `WS_NO_BUFFER_UTIL=1` and `WS_NO_UTF_8_VALIDATE=1` to
each Node child, including the buyer, provider and RPC fixture. The reviewed
catalogs exclude these optional WebSocket accelerators. This keeps their
resolution outside the selected run while retaining the ordinary package
checks. See the [pinned ws environment options](https://github.com/websockets/ws/blob/8.21.3/doc/ws.md#environment-variables).

No approved native invocation has occurred. The outer approved task-storage
launcher supplies `SPV_TASK_SCRATCH`, its lease, quota, mounted-volume identity,
global reservations, ten-GiB floor and foreground process-group supervision.
This harness neither creates/adopts a storage root nor supplies an OS sandbox.

### Clean acceptance with retained funding SPV

Select this variant when the reviewed SPV bundle and the synthetic RPC
transcript describe the same original transaction and commitment Momentum.
Add the independently reviewed `fundingSpv` pin to `fixturePins` for the
private `funding-spv.json` file. That document contains exactly `selection`,
`configuration` and `commitmentMomentumHash`. Use the managed local bundle
contract and pre-registered expectations file described in
[Funding SPV commitment expectations](FUNDING_SPV_COMMITMENT_EXPECTATIONS.md#managed-local-bundle).
The version-11 manifest check checks the selection file's pin. File checks
for the selected SPV bundle and executables belong to the SPV bundle command.

For an approved native run, select `--execute-retained-funding-candidate` in
place of `--execute-candidate`. The ordinary execution mode refuses a
manifest containing `fundingSpv`, and the retained funding mode requires it.
The file check reports the manifest's native flag in `executionMode` and
checks that `totalMs` exceeds the reservation for the observer, funding and
the service admission pause. Its `retainedFundingReservedMs` field records
that reservation. The running observer still has to fit in the time left
after the earlier stages.
After preflight matches the two buyer originals and the reconstructed
attestation, the runner checks the proof selection against that attestation's
transaction hash and commitment Momentum height and hash. It runs the fixed
local observer before it opens TLS or the buyer credential, starts the
provider and RPC children, or submits funding. A refused observation stops
the run at that point. The observer's deadline reserves the selected funding
and service pacing allowance for the rest of the clean profile.

The runner saves the SPV input and fixture digests before launch so they
remain available if a later step fails. The version-19 result also includes
those digests and the exact inclusion receipt with `authority: "NONE"`. This observation
provides no grant authority. The runner still requires the original
provider activation and the stopped-store recovery checks. Native execution
of this combined profile and production acceptance remain unqualified.

The private manifest has exactly `version: 11`, `node`, `repository`,
`sourcePins`, `fixturePins`, `bootstrapMs` and `totalMs`. `node` has an absolute
path plus exact `bytes` and `sha256`; `repository` is the reviewed absolute
ordinary source tree. `sourcePins` lists unique relative `path`, `bytes` and
`sha256` rows, including this runner, both CLIs, their catalogs and admission
modules, the shared module source guard, and the service command codec. Pin
the fixed preflight, provider, ledger, spending, and signer contracts and
probes, the negative and offer-refusal modules, the RPC fixture contract and
listener, the observer preparation entry, the observation producer and its
shared core, every source and package row in both catalogs, and
`package-lock.json`. The runner uses catalog rows from the bytes it just verified. Before launching Node it also checks each catalog's path, byte
count and SHA-256 against its own CLI admission module. Each catalog must
list its CLI, the root package manifest, and all existing ancestor package
scopes for its selected files, even when the other catalog lists the same
scope. Paths within each catalog must be unique after case folding. The
manifest cannot choose executable arguments, import conditions, a module or
package resolver.
The runner verifies the entire manifest against the selected digest before
opening the binary or fixture files and refuses duplicate JSON keys. It
saves the manifest digest, source selection digest and runtime pin in `inputs.private.json`
before launch and includes the same selection in the completed result.

`fixturePins` binds the following seventeen fixed names in the owned scratch directory:

| Key | File | Maximum bytes |
| --- | --- | ---: |
| `runProfile` | `run-profile.json` | 262144 |
| `commands` | `run-commands.jsonl` | 2097152 |
| `runReplies` | `run-replies.jsonl` | 2097152 |
| `recoveryProfile` | `recovery-profile.json` | 65536 |
| `recoveryReply` | `recovery-reply.jsonl` | 4096 |
| `ledgerProfile` | `ledger-profile.json` | 65536 |
| `signerProfile` | `signer-profile.json` | 16384 |
| `providerProfile` | `provider-profile.json` | 262144 |
| `providerJournalProfile` | `provider-journal-profile.json` | 8192 |
| `providerActivation` | `provider-activation.json` | 1024 |
| `negativeProfile` | `negative-profile.json` | 8192 |
| `offerRefusalProfile` | `offer-refusal-profile.json` | 8192 |
| `providerTls` | `provider-tls.bin` | 131080 |
| `rpcTls` | `rpc-tls.bin` | 131080 |
| `credential` | `credential.bin` | exactly 32 |
| `observerPreparation` | `observer-preparation.json` | 262144 |
| `rpcFixture` | `rpc-fixture.json` | 4194304 |

The observer preparation fixture is canonical JSON plus LF with `version: 2`,
an `observations` array of `expectedRevision` and recorded `reply` pairs, and
an `attestation` containing the `observerRevision`, `outboxRevision`, public
`request` and signed `envelope`. The prepared request is never derived from
the running buyer's output. Preparation and provider activation use the same
observer storage capacity, derived from the selected service-store capacity
within the observer store's supported range.

The clean RPC fixture is canonical JSON without a trailing LF. Version 1
binds `buyerPort`, `providerPort`, `originalTransactionHash` and `transcript`.
The transcript specifies ordered JSON-RPC method, parameters and response
records separately for `/rpc/first`, `/rpc/second`, `/rpc/account` and the
provider WebSocket path `/`. Preflight replays the buyer's normal read codecs
in memory through the pre-custody read. It consumes the provider stream in
order using the existing node-readiness, chain-anchor and unconfirmed-block
checks. The clean sequence requires separate readiness for verification and
settlement, two absent lookups of the selected hash around the balance read,
the payer frontier check, and one publication of the retained original. The
declared subscription refusal selects polling. The final lookup must meet the
confirmation threshold at the observer's selected inclusion position and
exhaust the provider stream. The two RPC ports must differ from each other
and from the provider's service port. The reviewed fixture pin is
checked before the public-offer refusal process or either application launch.
The runner starts one fixed fixture child with the verified transcript and a
separate, independently pinned RPC TLS frame on private, regular descriptors.
The file check and the launcher both reject special permission bits on these
two inputs. The launcher checks the identity and single link of each opened
descriptor before passing it to the child.
The child rechecks both byte pins before binding the numeric loopback listeners.
The parent's exact readiness frame must match before journal initialization or
provider launch. After the buyer observes BOUND, the parent requires the full
transcript to have been exchanged with no reply still pending before preparing
the observer or activating the grant. After provider closure, the parent closes
the fixture's control pipe and requires the exact terminal frame, output EOF
and exit code zero before proceeding to ledger observations and recovery.
The fixture answers requests from recorded inputs and connects to no upstream.
Its observations qualify only the selected synthetic exchange.

Files must be private, owned regular files with one link and no symlink
ancestors. Every payer, spending, provider intake, observer, journal and recovery/backend path and allowed
root must remain beneath this task's own scratch. The five database paths and
their SQLite sidecar names must be distinct and absent. The ACTIVATE input
selects the observer filename before any database exists. The payer, intake
and observer each reserve all sibling names beginning with the database
filename and a hyphen. This includes planned directories. After shutdown
only a validated rollback journal may occupy that space. Recovery must select
the original payer and service files, and signer inspection must select the
original spending file. During file admission the buyer and signer profiles
must agree on the device, reservation and database limit individually, even
if the two policies would require the same total space. All database
parents and the journal parent must already be owned
directories with mode 0700. The spending parent is reserved for that store.
The spending and observer roots must be empty. The journal directory must be
absent and distinct from every database and SQLite sidecar path. The device
recorded in the spending and journal profiles
must match both prepared parents. Bootstrap is 1-60000 ms. One total deadline greater than 1,050 ms
and at most 120,000 ms spans preflight, journal initialization, provider lifetime, observer preparation, both buyer application
processes, the one public-offer refusal attempt, the one fixed service-negative
probe and the two fixed ledger probes. The separately bounded provider
command/execution/start/close allowances do not renew this parent deadline.
Immediately before each ledger probe launch, the parent wraps the ten selected
text inputs with a remaining opening allowance in milliseconds. The negative
probe receives the eleven preflight texts and the same remaining-allowance form.
The fixed ledger probe
captures an observed local monotonic deadline before reading that envelope and
checks it before acquisition and subsequent admission. Neither allowance is a
preemptive timeout, a common-clock proof or an OS/process lifetime guarantee. No child
entry starts after an observed total-deadline expiry. Buyer and provider
bootstrap use no more than the whole milliseconds remaining immediately
before launch. Pipe readiness and terminal success are checked against the
same deadline. A late event leaves the phase unknown even when the child exit
code is zero. The service refusal probe charges its input reads and selection
checks to its child budget. It checks the remaining time before opening a
client, before sending each request and before reporting a successful sequence.
The original product byte limits
remain unchanged. The operator must choose an adequate outer task quota for
all retained fixtures, source aliases, outputs and receipts before admission.

## Ownership, bounds and preserved failures

The parent uses anonymous `os.pipe()` FIFOs and passes only each child's
selected descriptor ends. Node's extra `spawn` stdio can be socket-backed;
those endpoints do not satisfy the existing CLI FIFO contract. No named-pipe
filesystem object, shell, credential in argv/environment or arbitrary command
is used. Application children have no Node flags or loader environment. Binary
and full selected source/package pins are rechecked before each application
entry. Binary hashing streams 64-KiB chunks without copying the runtime.

Each exact reply has its existing aggregate cap. The provider's SDK console
lines have a separate 4-KiB cap and match its selected loopback endpoint, chain
IDs and original payment hash where present. Only the control FIFO can
advance the command exchange. Application stderr is capped at 64 KiB.
The provider's clean exit requires its exact close marker, with an optional
single SQLite warning tied to its PID.
Successful observer and ledger probes may emit only that PID's SQLite warning.
Preflight and service-negative probes require empty stderr on success.
Preflight stdout/stderr are capped at 8192/128 bytes. The observer prep and each ledger or service-negative probe have a 4096-byte output and 64-KiB stderr
cap. No full ledger snapshot or second database copy is written by the probe;
only bounded observations/digests are retained; raw signer/checkpoint bytes never enter probe stdout. Raw bounded observations and per-process outcomes are kept
under a newly created private `linux-cli-acceptance` directory. The first
offending bounded prefix remains evidence. No historical output is overwritten,
deleted, repackaged or reclassified, and no output or fixture is public by default.

Before launching an exchange, the provider or a bounded probe, the runner
reserves the private process report and output files. A file collision stops
before launch. Exchanges and the provider retain the observed child state in
their reserved reports when closing an owned log or pipe fails.

If a buyer, provider, journal, recovery or offer-refusal input write reports
a broken pipe, the runner stops all writes to that child. Its private report
records the input channel and the number of bytes written from the interrupted
frame. The runner uses at most one second of the remaining deadline to collect
bounded output and observe exit. Earlier bytes count against the same limits.
It does not interpret further replies or operate the peer during this step.
An output EOF and a child exit are separate observations. Incomplete input
leaves the stage UNKNOWN even when the child returns the expected exit code
and marker. Single-input probes retain their existing bounded read through
the stage deadline.

On refusal or failure the parent exits nonzero. Its standard error carries
the fixed `API_CREDIT_LINUX_ACCEPTANCE_UNKNOWN` marker followed by a
`stage=...` line naming the last selected phase. These two lines contain no
exception text, private paths or fixture bytes. The per-process reports
record which work was observed in that phase.

No helper automatically kills or retries a process. A timeout does not establish
termination: the report retains the actual PID/exit/live observation. A still-live
child remains in the outer managed process group and keeps its task HELD; an
independently approved outer stop/recovery policy is required. Closing known
parent endpoints does not prove child, key, SQLite, socket or provider release.
There is no automatic second opener after UNKNOWN. Known Python buffers are
cleared where possible; complete secret erasure is not established.

The source candidate supplies no installer, TLS/key/proof generator, network
discovery, arbitrary provider command, real funding, SDK PREPARE, CI change or CI retry.
Its current qualification is the pure transcript/ledger/spending/signer preflight over declared
memory DATA plus parser checks. Runtime integration remains unexecuted.

## V6 selected service authorization negatives (unexecuted)

The version-six candidate requires the explicit non-DP V3 loopback buyer profile
and one additional independent `negative-profile.json` text input. The closed
profile has `negativeAcceptanceVersion: 1`, `foreignGrantId`, `changedRequestId`
and `changedMaxCostUnits`. The first must differ from the selected grant; the
second must differ from all 100 positive request IDs; the cost must be a different
positive integer no greater than 1,000,000. These are authorization-test inputs,
not new spending limits. The same provider must retain at least 109 selected
request and connection starts. The harness never raises either selected limit.

The existing 106-command buyer transcript is unchanged. Once that buyer has
closed with EOF and zero exit, the still-running provider receives exactly three
empty service POSTs in one additional fixed probe process. Each mutation starts
with the independently selected first positive request/proof: change only its
grant ID, request ID or cost ceiling in both the proof DATA and request metadata.
Keep the same public-key and signature strings. No signing, key generation,
funding request, second grant, new buyer credential or SQL opener is added to
this stage. No negative request is generated from an observed reply.

The probe uses the existing native HTTPS transport at the same selected
`127.0.0.1` provider origin and CA, on an unprivileged port. Each request gets one
fixed client owner, a single zero-argument `end()`, one connection/start allowance
and the existing selected deadline/handshake/close budgets bounded by the parent
allowance. The reply collector requires exactly HTTP 401, the existing
`ServiceCredit` authentication challenge, the private response-header policy and
`{"error":"unauthorized"}` bytes. It also requires complete response end and both
request/response close events. The known client must return from close with zero
tracked handles/timers and no unknown state before the next case. An error stops
the sequence; the token cannot retry, resume or create a fourth request.

The parent drains the same provider's control output while the probe runs. It
then requires the existing explicit provider CLOSE/EOF/zero-exit barrier. Both
ledger/intake/payer/spending/signer probes remain: one before fresh keyless recovery
and one afterward. The existing whole-original ledger verifier still requires
one grant, exactly 100 original successful requests/executions, 100 consumed
units, no held units and the original remaining balance. Thus these negatives
cannot be accepted merely because some HTTP error was returned. They add no
store connection, buyer command or spending/signing operation.

This covers intentionally altered authorization DATA and an unselected grant
reference. It does not establish interoperability with another valid holder or
grant, changed-offer rejection, different-payment rejection, concurrency,
interruption or physical release. Those acceptance requirements remain open.
The source-only controls cover the grant prediction, exact lookup and proof
selection using declared memory inputs. They leave actual fixture signature
verification, the Linux application processes, TLS, SDK/core and SQLite
unverified. Current native execution remains disabled. G0-G5 stay OPEN.

## V7 public-offer refusal before provider or credential (unexecuted)

The additional `offer-refusal-profile.json` supplies an explicit offer version
that differs from the same original purchase. The entire existing V6 selection
must pass first. The derived public RUN profile changes only
`purchaseExpectationJson.offer.offerVersion`; the challenge, configuration,
spending policy and all original/payment/command bytes stay unchanged. The
actual non-DP product decoder must refuse that DATA profile during preflight.
No expected profile, pin, version or marker is learned from a process response.

The parent then launches the same fixed buyer CLI RUN entry with four ordinary
FIFO ends and the mutated public profile. It immediately closes the empty key
and command writers, providing zero credential bytes and zero commands. The
result pipe and stdout must remain empty. Stderr must contain exactly the
`API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED` marker, optionally preceded by
the known Node SQLite warning. The child must exit 1 with complete EOF.
A generic BOOTSTRAP_REFUSED, PACKAGE/RUNTIME failure or CLOSE_UNKNOWN cannot pass.
The actual coordinator attributes that marker only to the decoder refusal with
no credential port, key factory or application opener entered and a clean known
input stop. Thus absence of a credential after an accepted profile is not an
offer-rejection observation. See [the result contract](API_CREDIT_PUBLIC_PROFILE_REFUSAL.md).

Only after that terminal barrier may the existing journal/provider/positive
buyer scenario start. It still uses the separately selected original profile
and its one credential. The successful 100 calls, exact replay, three service
proof mutations, provider close and both whole-original persisted probes remain
required. The service-negative child receives the same eleven V6 text inputs
and its own V6 selection digest; the new V7 digest cannot replace that binding.
There are three buyer CLI processes overall (refusal, positive RUN and keyless
history), one provider, one journal initializer, one preflight, one service
negative probe and two ledger probes. The same total deadline remains.

This is an additional fixed acceptance case, not a product retry or automatic
repair of an unknown operation. Native execution remains disabled. The marker
is sanitized observation DATA, not authentication or physical-release evidence.
The actual CLI/package namespace and Linux run remain unexecuted; full G1/G2,
different-payment handoff, concurrency and interruption requirements stay OPEN.
