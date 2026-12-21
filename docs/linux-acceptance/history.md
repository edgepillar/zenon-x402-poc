# Request timing and storage observations

[Linux acceptance guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [Current status](../../STATUS.md)

Use the [clean scenario](scenario.md#exact-scenario) for the original payment, grant and ordered request IDs. Compare its live observations with the stopped stores before [reopening the originals](recovery.md#reopen-all-100-originals-in-one-reader).

Run examples from the repository root. Native G1 acceptance remains open.

- [Request batches and timing](#request-batches-and-timing)
- [Database observations during service and replay](#database-observations-during-service-and-replay)
- [Purchase expiry and deadline checks](#purchase-expiry-and-deadline-checks)
- [Stopped intake and funding identity](#stopped-intake-and-funding-identity)
- [Payer history and request identity](#payer-history-and-request-identity)
- [Spending and signer records](#spending-and-signer-records)

## Request batches and timing

The clean transcript uses two batches of 50 metered requests. After the
50th metered reply is matched, the runner leaves the next buyer command
unwritten for at least 1,050 ms. This crosses the provider's 1,000 ms
admission window, which permits 64 starts. The second batch and its exact
replay leave room for the three later refusal probes. The selector keeps
observing the processes during the pause. The grant expiry and run deadline
remain in effect throughout, and an early buyer EOF leaves the run unknown.

The private buyer report (`run.process.private.json`) records completed
intervals in `serviceTimingUs`. These are parent observations in rounded
microseconds using the same monotonic clock as the deadline.

| Field | Interval |
| --- | --- |
| `firstBatch` | Matched handoff to matched reply 50 |
| `admissionPause` | End of the first batch until the next command is eligible to write |
| `secondBatch` | End of the pause to matched reply 100 |
| `exactReplay` | Matched reply 100 to the matched replay of request 1 |
| `remainingAtReplay` | Remaining total budget at replay, floored at zero |

An interrupted interval has no entry. Read completed entries alongside
`status` and `repliesMatched` even if close later fails. The intervals
include scheduling, transport, processing and reply checks. They cannot
isolate SQLite synchronization time or establish product acceptance.

The same report records `commandTimingUs` for this clean buyer exchange.
Each sample starts at the first writable event that transfers command
bytes and ends after the complete reply matches. The four initial fields
are `prepare`, `commit`, `submitFunding` and `handoff`. The separate
`launchToPrepared` interval starts just before buyer process creation
and includes the prepare command. It includes startup and application
work together.

A complete `originals` list contains 100 integer microsecond samples in
request order. Compare entries 1 through 50 with 51 through 100 to locate
slow requests within each batch. The mandatory pause, time waiting for
the first writable event and the separate `exactReplay` sample stay out
of that list. Only matched replies contribute samples. A partial run can
therefore contain a prefix, and the unanswered close has no sample.
Durations overlap the aggregate intervals above. Do not add them to the
run time or interpret a slow command as a measurement of a specific SDK
call or database operation.

After the buyer exchange ends, the private process report includes
`originalTimingSummary` only if all 100 original replies matched. The
`firstBatch`, `secondBatch` and `allOriginals` entries summarize the
original command samples alone. Each reports `count`, `p50Us`, `p95Us`,
`maxUs` and `slowestOrdinal`. Percentiles use the nearest rank, rounded
up without interpolation. For 50 requests the ranks are 25 and 48.
The slowest ordinal is the first request attaining the maximum, numbered
from 1 through 100 across both batches. The raw list stays in request order.

## Database observations during service and replay

The private buyer report records `serviceDatabaseBytes` after handoff,
after the 50th and 100th original replies and after the exact replay
of the first request. Each reply must match before sampling. The entries
`handoff`, `firstBatch`, `secondBatch` and `exactReplay` give the logical lengths of
`payer` and `service` in decimal bytes. Subtract adjacent observations
for each file to compare the two batches. The parent checks file metadata
before writing the next command. This time counts against the existing
deadline and falls outside individual command samples. It can contribute
to aggregate intervals, including the pause and replay.

After LISTENING and before reading the buyer credential, the parent
records the device and inode of the service ledger and funding intake.
These two files and the payer database must be distinct private regular
files. The parent checks both provider paths again before buyer launch,
at the funding checkpoint, at all four size samples and before the
first stopped probe. Each path must still identify the same file.
At handoff, the payer must still match its setup identity. The parent
also records the device and inode of the spending and observer databases.
All five files must be distinct and nonempty. Their identities must match
at each later sample and before the first stopped read. Only payer and
service lengths appear in the size report.

Once the buyer has the grant, new service requests can update payer and
service history. At 50 and 100 matched originals, the parent compares
the spending, intake and observer files with their handoff samples.
The private `fundingFileMetadataChanges` entries for `firstBatch` and
`secondBatch` list changed roles. A difference stops the exchange
before the next batch or replay.

The exact replay should only read local history. Before sending close,
the parent compares all five files with the sample just before replay.
A change in length, modification time or status change time counts even
when the buyer returned the first receipt. Both batch lists and
`replayFileMetadataChanges` must be empty for success. An absent entry
means that comparison did not complete.

A failed sample or mismatch leaves the exchange unknown and the next command
unwritten. Earlier samples remain in the private process report. The
separate stopped checks still compare all five stores across recovery.
Live samples use path metadata
without opening databases or inspecting journals. They cannot establish
which handles a process holds, detect changes between samples or measure
allocated blocks, write volume or peak usage.

Compare both batches before attributing any change to storage. A summary
can survive a later replay or close failure. Check the process status and
the separate recovery observations before interpreting the run.

## Purchase expiry and deadline checks

From the first funding admission through the final service-negative probe,
the parent compares each purchase clock sample with the previous one in
whole Unix milliseconds. Equal samples are allowed. A backwards step or an
unavailable clock fails the current check even within the purchase window.
The same comparison spans observer launch, provider activation, both
batches, the pause and exact replay. A failure before the probe starts or
after its known exit still allows normal peer close, but withholds recovery.
The parent keeps the samples in memory for this run only. This check cannot
authenticate the clock or detect changes between samples.

The parent checks the purchase expiry and the monotonic deadline after
observer preparation and before each write of ACTIVATE, handoff and service
commands. This includes each remaining fragment after a partial write.
Through the first batch and at the start of the pause, the purchase must
remain valid for more than 1,050 ms. The second batch and replay need
an unexpired purchase. The monotonic deadline also has to cover the
history reader's minimum bootstrap allowance. The probes before recovery
each need at least one additional whole millisecond to start.

| Write or transition | Minimum whole milliseconds left on the monotonic clock |
| --- | ---: |
| Each funding submission fragment | Funding allowance + 2,053 |
| Funding reply, observer launch, activation, handoff, first batch and start of the pause | 2,053 |
| Second batch and exact replay | 1,003 |
| Service-negative probe and first stopped ledger probe | 1,003 |
| History reader launch | 1,002 |

The reader can request a 1,001 ms delay and its bootstrap limit must be
strictly larger. With 1,002.5 ms remaining, the reader could start but
neither mandatory probe before it could. Each probe checks the same
1,003 ms minimum at its own launch. Elapsed time still counts.
The reader needs no live purchase. The separate handoff refusal run needs
no history allowance. These checks reserve no time for I/O or process exit.
If this check refuses a write, the process outcome stays UNKNOWN and the
parent sends no more commands. The private `serviceWindowRefusal` entry
records the stage, bytes already sent in this frame, required service pause,
`minimumRecoveryBootstrapMs`, `minimumBeforeHistoryMs` and which clock limits failed. A refusal at
the pause boundary uses stage `PAUSE` and zero frame bytes. Checks while
waiting use the same stage without charging the full pause again. Funding writes
use the separate `fundingWindowRefused` and `fundingBudgetRefused` fields.

After matching the funding reply, the buyer exchange checks the current
attestation age, future skew and expiry, the purchase lifetime through
the pause and the remaining monotonic budget. A failed check records
`observerWindowRefused` and `observerBudgetRefused` and stops before
observer preparation. The observer launcher checks again after the RPC
observation, source checks and input framing. A refusal here leaves the
matched funding reply intact and withholds activation. Never resubmit
funding on the strength of a preparation failure.

Before opening the ledger, each probe derives the expected execution
generation from the selected provider's ledger ID, policy and capacity.
The stored generation must match, and all 100 executions must use the
provider's selected duration. The policy maximum alone cannot determine
that duration. A mismatch withholds the observation and stops the probe
before it opens the payer history.

Both stopped probes and the parent require service ledger revision 303 for
the fresh G1 run. The empty ledger starts at zero. Offer registration,
execution setup and grant activation advance it once each. Each of the
100 originals adds three revisions for preparation, fencing and completion.
The exact replay, rejected requests and recorded recovery add none. This
checks the final count only. It does not reconstruct the write sequence
or set a revision limit for other workloads or reopened providers.

The provider ledger re-derives each receipt from the durable execution ID
after validating its link to the original request. The ordered digest must
match the 100 distinct receipts from the buyer transcript. The exact replay
and the fresh keyless result both reuse the first verified receipt.

## Stopped intake and funding identity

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

## Payer history and request identity

The probe next opens the stopped payer V6 store read-only. It projects the
retained original funding checkpoint, funding revision, ambiguity flag,
owner epoch and all original service requests from one committed SQLite
snapshot. The verifier requires exactly the 100 selected request IDs,
their original bytes and their exact result codes. After the reader closes,
the payer observation carries only counts, the ambiguity flag and digests.

Both probes and the parent require funding revision three and a clear
ambiguity flag. Preparation, the attempt fence and BOUND each advance
the revision once. A later revision or a latched ambiguity fails this
clean run even if all 100 receipts match. Such histories remain readable
through the original V6 history API. The probe does not open a second
connection to inspect funding. Version 7 lacks these fields and cannot
establish this check.

During a transaction, each payer custody scan links validated originals,
dispatch intents and responses by grant ID and request ID. The link table
holds at most the policy's request limit and lasts for one validation.
A full scan rebuilds the bindings and compares the stored envelopes.
Reads outside a transaction still fetch the referenced rows individually.

At the start of each scan the reader checks the stored policy against
the configured policy and validates the canonical service and funding
URLs together. Each original must contain the exact two strings. Another
funding path on the same origin fails even when its checksum is correct.
The parser keeps no requests or responses. Standalone reads and insert
readbacks continue to parse both URLs independently.

The reader compares the two funding header digests with the stored columns
and checks the policy against its configuration on each scan. It reconstructs
the intent for each validated original and compares every byte with the
stored intent. Response validation uses the header digests in that rebuilt
intent. A changed or missing record still withholds the history.

The [memory tests](../../test/payer-recovery-ownership.test.mjs) cover 100
requests under one grant and under two grants with repeated request IDs.
Each full history read hashes the two funding headers and the policy once.
The stopped V6 result reader fully validates its opening snapshot. Each
later transaction checks both headers, the policy, the owner and the
checkpoint. It compares a digest of all four ordered tables with the
opening digest before releasing a result. The digest covers the table tag,
both IDs where present, the original funding fields and each envelope.
Text fields use a length prefix and UTF-16 code units. The funding
singleton must equal the integer one wherever present.

The table counts checksums rebuilt per record type in the two-grant
fixture. Each operation still scans all four tables, including other
grants. A changed row causes rollback and quarantines the handle even
when the requested key is absent.

| Stopped reader operation | Originals | Intents | Responses |
| --- | ---: | ---: | ---: |
| Open, list keys or read a submission snapshot | 100 | 100 | 100 |
| Read a completed request by grant and request ID | 1 | 1 | 1 |
| Read funding, select a grant quarantine or miss a request | 0 | 0 | 0 |

A separate four-request case verifies rollback when the stored policy
changes between reads on one handle. The counters cover selected digest
domains. They omit the cost of hashing the tables. SQLite latency and
lock contention require a native run.

Payer stores reserve the path during acquisition. Once the file is known,
the same module instance also checks the device and inode before opening
a database handle. Renaming the file cannot admit a second owner through
that instance. A confirmed close releases the reservation. An uncertain
close retains it even if the opening transaction failed.

V6 writers check the committed owner epoch and custody rows in a fresh
read transaction after opening. After each subsequent read commits, the
writer rechecks the path, file identity and open handle before returning
the result. If the file changes at the last intent read, the request
owner withholds dispatch and leaves the intent unresolved. The
[ownership](../../test/payer-recovery-ownership.test.mjs) and
[transaction](../../test/payer-transaction-reads.test.mjs) cases model
these boundaries in memory. They do not establish cross-process exclusion
or detect a replacement restored entirely between checks.

A writer or inspector reading a request,
intent, response, grant quarantine or key list selects it during the same
scan that checks the funding checkpoint and remaining custody records.
The result is available only after commit. A pending key requires an
intent without a response on the selected grant. A retained request
without an intent does not qualify.

For request writes in V3 and later, the full scan under `BEGIN IMMEDIATE`
selects the original and intent by both IDs. Where the profile supports
them, it also selects the response for that pair and the quarantine for
that grant. Each insert still reads back the stored row and verifies its
dependencies independently. The next operation starts a new scan.

The [transaction tests](../../test/payer-transaction-reads.test.mjs) submit
100 V6 requests through memory ports. Across 300 write transactions, the
number of point reads by grant or request fell from 1,700 to 700. Each
submission keeps one read for the original, two for the intent and four
for the response, all after insertion. The counts exclude full scans and
funding reads. They measure neither SQLite latency nor disk traffic.
The tests also cover missing dependencies, duplicate IDs across grants,
conflicting records, commit failures and caller pin mismatches.

While a V6 writer stays open, it also retains fingerprints for completed
requests. An original row identifies a possible match. A match requires
all three rows, including every column of the intent and response, in
the same transaction. The writer still rebuilds selected records, new
and incomplete pairs, and quarantines. Completed originals count towards
capacity on every grant. A changed or missing committed row blocks the
operation. Only a committed scan can publish a new fingerprint. A funding
transition clears the index. The next owner validates the entire history.

The following comparison uses the same one-grant memory fixture at
[the previous revision](https://github.com/edgepillar/zenon-x402-poc/commit/6ebfe5ef57664f501f0450472db1d4fea3ded8da)
and with the writer index. Each cell counts record checksums rebuilt by
the store and its custody module, before / after. The first row is a
checkpoint within the second. The last row reads the same 100 completed
results from that writer in reverse order without another submission.

| Operation | Originals | Intents | Responses |
| --- | ---: | ---: | ---: |
| First 50 submissions | 17,900 / 750 | 17,750 / 600 | 17,350 / 200 |
| All 100 submissions | 70,800 / 1,500 | 70,500 / 1,200 | 69,700 / 400 |
| 100 result lookups | 10,000 / 100 | 10,000 / 100 | 10,000 / 100 |

Both submission runs made 100 callbacks and used 1,100 read transactions,
300 write transactions, 5,600 ordered table scans and 700 point reads.
The full history after closing the writer matched in both runs. These
counters exclude the new fingerprint work. Every operation still reads
the tables, so cumulative scan volume can grow quadratically. Physical
reopen, elapsed time on Linux and SQLite contention remain unmeasured.

The writer and stopped reader now send one bounded row per fingerprint
update. In the two handle-local digest domains, the tag, decimal length
prefixes and field values all use UTF-16LE. A separate check still requires
the integer singleton where applicable. This changes no stored record,
checkpoint, owner witness or exported history digest.

The same memory fixture counted calls to `hash.update` after the writer
fingerprint domain, excluding record checksums and finalization.

| Operation | [Per field](https://github.com/edgepillar/zenon-x402-poc/commit/9d40e1b3de16668beb850fc5935130e0e10287ff) | Per row |
| --- | ---: | ---: |
| Submit 100 originals | 1,890,400 | 209,800 |
| Read 100 results in reverse order | 270,000 | 30,000 |

The first operation visits 70,300 original rows, 70,000 intents and
69,500 responses. The earlier code made 13, 7 and 7 updates per row,
respectively. The new code still visits every row. A two-grant check
moves a character across adjacent funding fields while preserving their
concatenation. Both handle types roll back and refuse the next read.
The counters exclude byte volumes and native throughput.

The V6 writer now reads the newly committed original with its funding,
quarantine and dispatch state in one submission snapshot. The following
counts compare [separate reads](https://github.com/edgepillar/zenon-x402-poc/commit/a1aea0b79b37a4cec7bb9d66fa4779fddc4aa1a4)
with the linked readback on the same one-grant memory fixture.

| Work for 100 submissions | Separate reads | Linked readback |
| --- | ---: | ---: |
| Read transactions | 1,100 | 1,000 |
| Ordered table scans | 5,600 | 5,200 |
| Row fingerprint updates | 209,800 | 194,850 |
| Original checksums rebuilt | 1,500 | 1,400 |

Both runs kept the 300 writes, 700 point reads and 100 callbacks. The
100 reverse lookups still used 30,000 fingerprint updates. These counts
measure work in memory. The remaining scans still visit earlier requests.

Capacity now comes from the transaction's original count, which must match
the number of rows read across all grants. A submission checks key order
as it visits each original, including previously validated results. It
keeps only the preceding entry for that comparison. Explicit catalog
queries still return the complete ordered list of frozen keys.

A V6 writer validates each original key and indexes it by grant ID and
request ID for that scan only. An intent or response must match both
strings exactly. Only the original can create an entry. The writer still
checks the stage and fingerprints every row. Records selected for output
and incomplete records still go through their own validation.

The [memory fixture](../../qualification/payer-recovery.fixture.mjs) counts
direct calls from the payer store to the custody key validator. The
[transaction test](../../test/payer-transaction-reads.test.mjs) checks the
100 submissions and then reads all 100 results in reverse on the same
writer. These counts exclude validation inside other modules.

| Work on the V6 writer | [Separate row keys](https://github.com/edgepillar/zenon-x402-poc/commit/0d8f3fb8a37b7a8c041e999a951d055fa7d7f2fd) | Original key index | Row fingerprint updates in each run |
| --- | ---: | ---: | ---: |
| 100 submissions | 197,250 | 67,650 | 194,850 |
| 100 reverse lookups | 30,400 | 10,400 | 30,000 |

For submissions, the writer sees each earlier original in 13 scans and
the new one in nine. That gives 65,250 original keys plus 2,400 calls
for other checks and writes. The 5,200 ordered scans remain. The counters
retain no identifiers and do not measure memory use, SQLite I/O or latency.

The writer now uses the checksum at the end of an original envelope to
look up a possible match. A miss goes through the full parser. A hit must
match the fingerprint over all columns of the original, intent and response
in this transaction. An unfinished match rolls back the operation, even
when the original that supplied its checksum is also present. The index
keeps only validated checksums and fingerprints between transactions.

The same fixture counts copies of the incremental SHA-256 state used
to look up completed requests. At [the previous revision](https://github.com/edgepillar/zenon-x402-poc/commit/293e78199e87885e581941110bd6c3a26c0c5631)
the writer made 65,250 copies during the 100 submissions and 10,000 during
the reverse lookups. Both counts fell to zero. The writer still starts
65,250 and 10,000 fingerprints respectively and processes the same number
of rows shown above. This does not establish a latency improvement.

The writable and standalone V6 clients read a request in three transactions.
Two funding reads surround a snapshot of the original, intent, response and
grant quarantine. The client compares all three funding views even on a miss.

The paired V6 reader loads funding and the linked records together in one
read-only transaction. The owner validates the full load against the
snapshot's funding fields, then reads funding independently in a second
transaction before returning either a record or a miss. Both reads check
the opening owner epoch, checkpoint and all four custody tables. The backend
recovery core still checks the independently pinned checkpoint and reads the
local state on both sides of the provider query.

The fixed exact-checkpoint query uses the two existing read transactions
on each side of the provider lookup. The first captures the selected
original and the validated checkpoint. The second independently rereads
funding and requires an identical serialized checkpoint. The pair releases
its checkpoint only after both commits, the identity checks and a match
against the external pins. The backend recovery core compares the canonical
bytes with the independent selection before its lookup and again afterward.
It repeats the pair even for an absent original, skipping the provider.
The store clears the temporary comparison on every return or throw.
Standalone checkpoint reads and writable clients keep their separate reads.

The [paired memory cases](../../qualification/api-credit-recorded-funding.behavior.mjs)
count six startup scans and four scans per request for a complete history,
a lost final response and a batch of refused queries. The two 100-result
histories retain the same output bytes as the preceding revision. A
quarantined grant or previously observed funding ambiguity still prevents
an ordinary miss. Returned service records omit payment headers and
checkpoint bytes. The stores do not share an atomic transaction.

| Payer store work per 100 requests | [Earlier](https://github.com/edgepillar/zenon-x402-poc/commit/75451bb1d5c3e9d620e74da54e67853b194eb6b9) | [Separate checkpoint scans](https://github.com/edgepillar/zenon-x402-poc/commit/e151f81f1b5b35fc4ed4e663388e5e3999a518c2) | Paired |
| --- | ---: | ---: | ---: |
| Complete payer scans | 606 | 606 | 406 |
| Challenge header decodes | 1,212 | 606 | 406 |
| Payment header decodes | 606 | 606 | 406 |
| Checkpoint reconstructions | 806 | 606 | 406 |

The [checkpoint cases](../../qualification/api-credit-paired-checkpoint.cases.mjs)
check all eight independent fields, changed bytes, unrelated custody drift
and a failed final commit on a hit and a miss. Separate declared payer
snapshots test four inconsistent combinations of funding status and
ambiguity before the first lookup. A matching cached response cannot
clear an earlier funding ambiguity. The counts above measure
work through memory ports. SQLite latency remains unmeasured.

The reader decodes each header once per scan, recomputes all four digests
from the original bytes and requires the exact serialized checkpoint.
Each checkpoint query compares all four binding fields and all four digests
against the caller's independent values before returning the frozen record.
The next transaction starts from the stored bytes again. Preparation still
checks the caller's challenge against its header and validates the supplied
checkpoint against independent values before writing.

The [funding continuity tests](../../test/payer-v6-funding-continuity.test.mjs)
exercise the payer store through in-memory rows. Each open V6 handle
compares the owner epoch, funding revision, status, ambiguity flag and
original payment checkpoint to its last committed view. A funding write
advances this view only after readback and commit. A rolled-back write
preserves the prior view. An unexpected change stops that handle. A new
handle starts from its own validated view and still requires independent
caller pins for checkpoint reads.

The [custody history tests](../../test/payer-v6-custody-history.test.mjs)
check that taking ownership leaves the validated request history intact.
Read-only handles compare a digest of all four ordered custody tables
against their opening view. Writers allow additions and retain the tagged
checksums of committed originals, intents, responses and quarantines across
all grants. They also remember additions seen during successful reads.
A rollback does not register a new row. The checks reuse the existing
table scans and retain no payloads in the comparison state. A fresh handle
cannot infer history lost before its first observation.

Both V6 read methods check the same history. A caller requesting only
the original cannot lose track of a previously observed intent or response.
Listing keys remembers their presence on the selected grant. The owner's
bounded index holds keys and checksums for its lifetime.

The [submission tests](../../test/payer-v6-submission.test.mjs) cover the
two additional decisions in the linked submission read. Capacity applies
to the whole store. Pending work applies to the selected grant. A new
submission requires a fresh insert even if a matching original appears
after the initial check. The insert checks for pending work under the
write lock and may fill the last slot.
The linked readback must match the original and funding exactly and must
show no quarantine, existing intent for this request or pending dispatch
for another request on that grant. The intent transaction independently
checks the payment checkpoint and pending work under the write lock.
Before invoking the callback, the owner confirms the original, intent,
quarantine and response state. It checks the linked records again before
and after recording the callback result.

The [replay test](../../test/payer-transaction-reads.test.mjs) starts with a
declared funding record and checkpoint. It builds 100 distinct requests
through the owner, checks the full history after closing the writer,
rejects a changed cost limit and reads the first response without another
submission. It checks the child close separately. When the Node test
runner adds tracking symbols to the close promise, the wrapper reports
`CLOSE_UNKNOWN`. An uninstrumented close must resolve without a hold.
Memory ports cannot establish physical durability, provider delivery,
debit count or recovery after process restart.

## Spending and signer records

Both probes open the existing payer spending file read-only under the
four-table grant-recovery profile. Each transaction checks SQLite query_only
and reads the committed history without requesting a writer reservation.
The OPEN_EXISTING profile comes from the independently declared CREATE_NEW selection.
It retains the same account, policy, store and owner identity, epoch one, device,
private root and file limits. It never adopts metadata from a database,
transfers ownership, creates a missing file or falls back to a signer-only
schema. The actual opener also validates its retained signer/grant-query rows;
the probe has no signing, record-retention or grant-query-write operation.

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

The [memory test](../../qualification/api-credit-linux-signer.behavior.mjs)
for one spend and 100 owner guards checks 100 transactions
and 100 fresh reads of each table. It does not run the service commands or
measure SQLite throughput. The writer discards this history on close.
Fresh connections, journal opens and uncertainty age checks share the
same validation of reservation order, revision count and last observation
day. The signer owner checks the first budget read before looking up
signer or grant records. When a writer observes a gap in revisions, it
also checks the records it has already confirmed.
Extra revisions require room for UNKNOWN observations, possibly before a
new spend. A spend already confirmed by this writer cannot explain another
revision. Advancing beyond the dated events requires an UNKNOWN observation
on the last day. Inconsistent histories are refused without repair. These
checks cannot reconstruct intermediate commits or establish continuity
across independent opens.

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

The journal confirms its budget bytes on inspection. In these probes the
journal reads the already captured bytes from a memory port. This adds no
file reads or owner guards to the probe. A live journal instead confirms
the bytes through its own backend and stops on a stale observation.

The single-original buyer checks its reservation again immediately before
entering each funding commit and submit callback. Each check adds one
budget load. It compares the full journal with the owner's last confirmed
bytes and requires one unresolved original. A peer can record the first
payment as spent and reserve another, leaving the count unchanged. The
byte comparison catches that change. A missing or unreadable record, a
changed journal or a day before the reservation stops the call. The buyer
leaves the stored record intact.

The buyer remembers the UTC day of each successful commit and submit
check for the lifetime of the owner. These reads do not update the stored
day. If the clock moves back before submission, the buyer stops before
calling the child. If it moves back while a receipt is pending, even a
matching BOUND cannot move the spend to the earlier day or start service.
The owner becomes HELD. An unresolved reservation continues to count on
later days. A forward midnight crossing charges the day BOUND is observed.
This check cannot detect clock changes between samples or authenticate time.

The [receipt cases](../../qualification/original-funding-receipt.behavior.mjs)
exercise the funding lifecycle with a declared client, wallet and memory
journal. They include a delayed matching receipt, a read from a new journal
owner and a check that neither handoff nor service ran after rollback.

The [admission cases](../../qualification/original-funding-spending-admission.cases.mjs)
use a shared memory backend and declared child callbacks. They check both
entry points, a close during a read and a peer update during submission.
The pre-call read does not lock the journal across the callback. The final
compare-and-swap still rejects a conflicting update after entry. Service
requests do not repeat these two funding checks.

Both probes require spending revision 2. The buyer reserves the original
once and records SPENT when funding returns BOUND. A recovery through
UNKNOWN can also end in SPENT, but its extra write rules it out of this
clean run. Daily and total exposure must both equal the original amount
on the recorded spend day. The reservation can precede that day and the
probes can run later. Reading across midnight does not change the journal.
With one SPENT row there is no pending observation that could advance
the last recorded day beyond the spend day. The standalone budget probe
rejects that mismatch even if both reads are identical.

The selected signer record must contain SIGNED_DATA for that same original.
Its transaction hash, complete serialized checkpoint and all independent pins
must equal the independently selected handoff checkpoint and commit pins. No byte or expectation is learned from actual child output or the database. An intent-only, missing,
foreign or different signed original cannot qualify the clean scenario.

Before opening a store, preflight must build the [two private recovery
inputs](../API_CREDIT_FUNDING_INSPECTION.md#prepare-both-recovery-inputs-before-commit)
from the selected operator and signer profiles, prepare and commit commands,
and independent checkpoint. The payer selection must equal the planned
handoff original. Neither frame is included in the public summary.
The ledger DATA sessions also do this after the prepare response and
before sending commit. They compare the resulting profile digest with
the query passed into custody in the clean and both funding-loss cases.
These checks do not establish that an operator retained either frame.

Preflight derives the expected grant query record
and signer history digests from the original payment, checkpoint and full
query profile in the buyer commit. Both ledger observations must match these
expectations. Agreement between the two observations alone is insufficient.

The V3 selector and signer owner keep the existing UTC day, current owner,
revoke and close protocol. The read-only adapter observes the retained
query after the signer read and before the second spending load. The budget
and grant query checks use these bytes after a known close. All three
histories share one spending connection and the adapter exposes no writes.
The payer history reader uses its own connection and closes first. Throwing or opaque
reads retain the original protocol's UNKNOWN behavior without a forced close
or another acquisition.

Budget arithmetic observes the stored day. The signer owner separately checks
its current UTC observations and selected uncertainty-age policy. The redacted
stable history digest excludes the current day, so a normal read across midnight
is not mistaken for changed history. No clock, expiry or age observation releases
a reservation, replaces an original, authorizes a signer or permits dispatch.
The provider readers must close before payer history inspection.
Each store has its own snapshot.

This normal retained-history observation is a prerequisite for G2 qualification,
not a SIGNER-RESPONSE-LOSS result. No signer-response-loss or interruption
cutpoint has been run, and no new signature is produced by either probe.

---

[← Funding, grant and service execution](scenario.md) · [Guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [→ Recovery and stopped ledger inspection](recovery.md)
