# Offline checks and recovery contracts

[Linux acceptance guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [Current status](../../STATUS.md)

Use Python 3.10 or later and Node 24. The DATA and simulated exchange groups exercise in-memory behavior. The spending race has separate Linux requirements.

Run examples from the repository root. Native G1 acceptance remains open.

- [Linux DATA and simulated exchange](#linux-data-and-simulated-exchange)
- [Lost service response on memory ports](#lost-service-response-on-memory-ports)
- [Interrupted buyer output on memory ports](#interrupted-buyer-output-on-memory-ports)
- [Measure the encoded ledger on memory ports](#measure-the-encoded-ledger-on-memory-ports)
- [Check the recovery contracts separately](#check-the-recovery-contracts-separately)
- [Two spending writers and a fresh owner](#two-spending-writers-and-a-fresh-owner)

## Linux DATA and simulated exchange

The [offline command](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md#run-the-offline-checks) checks the V3 capacity plan without running its 108 cases.
It runs the JavaScript DATA suites listed below with Node permissions
enabled and SQLite and native add-ons disabled. The final Python exchange
uses simulated processes and storage. Linux in the suite name identifies
the target flow. The summary reports the actual platform and runtimes.

| Suite | Minimum passing cases |
| --- | ---: |
| Acceptance | 68 |
| Ledger | 62 |
| Recorded result inspection | 110 |
| Paired payer and provider history | 105 |
| [Original grant inspection](../ISSUED_PROVIDER_OPERATOR_CLI.md#read-original-grant-without-service-admission) | 22 |
| Original grant admission | 28 |
| [Recorded results for active grants](../ISSUED_PROVIDER_OPERATOR_CLI.md#explicit-original-result-only-admission) | 25 |
| [Expired funding and buyer reconciliation](../EXPIRED_FUNDING_HISTORY.md) | 28 |
| Buyer response provenance | 108 |
| Budget and [application ownership](../API_CREDIT_NATIVE_APPLICATION.md#qualification-boundary) | 139 |
| Signer history | 39 |
| Provider | 75 |
| Service negatives | 40 |
| Buyer command channel | 90 |
| Buyer purchase expiry and request pacing | 44 |
| Public offer refusal and fixture preparation | 48 |
| Simulated exchange | 261 |

The original grant checks use an in-memory provider and ledger. They verify
that a pending or in-flight payment cannot start a grant lookup. For a
settled payment, each read takes the binding and official outcome from one
snapshot and checks them again after the lookup. Result-only admission
allows replay of a recorded response and refuses new work. These checks
leave persistence and fresh-process recovery unverified.

The ledger cases compare 100 distinct receipts and a replay with a stopped
[provider grant read](../API_CREDIT_FUNDING_INSPECTION.md#compare-stopped-receipts-using-a-local-provider-read).
The lost final reply case matches 99 prior buyer responses and one
unanswered original to the [stopped payer history](../API_CREDIT_FUNDING_INSPECTION.md#version-3-match-all-payer-originals-under-quarantine).
It preserves the buyer hold. Both cases use memory ports.

The [buyer expiry checks](../../qualification/api-credit-linux-purchase-window.behavior.mjs)
use a synthetic clock in a separate process. They distinguish 1,000 ms
from 1,001 ms remaining for new funding and advance the clock during
credential acquisition, checkpoint retention and custody readback. Both DP and non-DP
cases check that expiry stops new funding and fresh service dispatches
while preserving recorded replay. The non-DP command cases distinguish
expiry before request 65 from an interruption after its execution starts.
Direct calls alternate between two readers and open a third for request
65. The controls check that waiting preserves the selected input and
that a newly visible result is read without another dispatch.

A zero exit and a matching receipt are required for every suite. Each
JavaScript receipt must contain distinct passing cases, including named
checks for spending history, recorded results and original block replay.
The [buyer response checks](../../qualification/recorded-response-provenance.behavior.mjs)
run the product lifecycle with in-memory dependencies. They replay all
100 originals under a new owner and check that a missing or changed
record cannot start another submission. This includes a first lookup that
finds the right grant and request with a different cost ceiling. That
observation counts toward the custody limit even though the caller got
no result. The tests count submission entries separately from executions.
The [purchase checks](../../qualification/purchase-response-provenance.cases.mjs)
use internally consistent records that disagree with the selected challenge,
payment header or custody limit on first readback or replay after rebinding.
They also vary the payment header digest and funding revision between requests.
The [handoff cases](../../qualification/handoff-response-provenance.cases.mjs)
check foreign grants before lookup, pending and failed restoration,
caller changes during handoff and binding changes during a history read.
The [issued receipt cases](../../qualification/issued-response-provenance.cases.mjs)
also check 100 new results followed by 100 exact replays in reverse order.
With room for 128 requests they check purchases of 100 and 101 units.
The DP and non-DP fixtures also start with 99 or 100 consumed units.
With one prior result on the buyer, they check replay and count new
submissions when the last unit is available, held or already spent.
The command session preserves the last replay when the next request
would exceed the purchase. Extra units cannot expand a smaller store.
They reject malformed receipt codes and reuse across requests on readback
and on a newly bound reader. The separate inspection suite checks the
evidence used during recovery.
Neither suite reopens a physical store.

The command reads at most 64 KiB plus one overflow byte per receipt.
A failure identifies the stage on standard error and withholds the final
summary. Inspect the individual suite for details. A passing summary
keeps native execution, authentication and product acceptance open.

## Lost service response on memory ports

The [funding fixture](../../qualification/api-credit-issued-funding.fixture.mjs)
runs the non-DP submission, payer recovery owner and POST client with a
declared preparation, inert preflight and memory ports. The transport
checks the stored attempt fence before recording the grant. An exact
`202 BOUND` permits the buyer to look up the grant. Losing the reply or
prefixing the body with a UTF-8 byte order mark keeps the original amount
reserved even when the provider recorded the grant. Recovery can inspect
that grant without starting service or authorizing another payment.

The [issued session](../../qualification/api-credit-issued-ledger-session.fixture.mjs)
uses one funding submission and one grant. It feeds each next command
only after matching the previous reply. After the provider commits the
100th execution at revision 303, the buyer has received 99 replies.
The [recovery check](../../qualification/api-credit-service-loss.fixture.mjs)
distinguishes two states of that same exchange.

- Before callback settlement, the payer image contains the last intent
  without a response. A fresh read-only pair over this image and the
  provider's retained envelope finds 99 matched local results and one
  cache-only receipt. It reports 100 consumed units, zero held and zero
  available. All originals still require reconciliation. A separate exact
  provider replay returns the same last receipt without an update or a
  second execution.
- When the callback rejects, the writer persists a grant quarantine and
  the buyer session remains held. The paired payer reader observes the
  quarantine and rejects close. The earlier image is independent. No
  quarantine is removed or rewritten to make the read succeed.
  A [separate payer inspection](../API_CREDIT_FUNDING_INSPECTION.md#version-2-unanswered-request-under-grant-quarantine)
  selects the unanswered 100th original from the issued transcript and
  reads the later held image. It rejects an answered request, a changed
  cost ceiling, unrelated corruption, the earlier unquarantined image
  and an uncertain close. The coordinator withholds mismatched output.
  This check cannot determine which request caused the grant hold.
  A separate recorded-result V2 case reads the same held buyer image
  after 99 replies and matches the unanswered original to the provider's
  100th cached receipt. It uses memory stores and a declared proof check.
  It exercises no native database, cryptographic verifier or transport and
  leaves the buyer's hold and delivery uncertainty intact.
  The [held comparison](../API_CREDIT_FUNDING_INSPECTION.md#compare-a-lost-final-reply-under-grant-quarantine)
  matches both V2 inspections to the same selection. With and without
  interleaved repeats, the 99 earlier buyer receipts and one final cache
  receipt match the count and ordered digest of 100 FRESH callbacks.
  Neither comparison uses the earlier pending image.

The [selection helper](../API_CREDIT_RECORDED_SERVICE_RESULTS.md#inspect-several-originals-for-one-grant)
uses only the issued originals and complete replies. The fixture declares
proof acceptance, transport and storage in memory. Process loss, native
reopen, delivery and live settlement remain untested by this case.

## Interrupted buyer output on memory ports

Three controls let the last service result reach buyer custody and then
fail the command channel write. The first loses the reply to original
100. The other two lose the reply for original 1 during an explicit
`replayService` or a repeated `submitService` with a new command ID.
The session remains held with `RESULT_WRITE`. In each case a separate
reader checks 100 stored local responses and 100 provider receipts,
including the exact result for the interrupted write. The reader finds
100 consumed units, zero held units and zero available units. An independent
provider replay leaves the ledger unchanged.

Two additional memory cases insert an explicit replay of request 1 after
request 25 and an identical resubmission of request 26 after request 50.
The buyer performs two extra history reads. Both runs retain one funding,
100 provider callbacks and ledger revision 303. One interrupts the output
write for request 100. The other loses the provider response for request
100 and checks its quarantined original and receipt. Neither repeat adds
a row to the recovery selection. The fixed Linux transcript is unchanged.

The [same-process selector](../API_CREDIT_RECORDED_SERVICE_RESULTS.md#recover-an-interrupted-command-write)
rejects a still-active write, a copied result, an altered handoff and a
different command or reply history. The controls use memory streams and
stores. There is no process restart or observation of remote delivery.

The same loss cases also pass just the saved service frames and first
profile to the stopped buyer helper. The [comparison](../API_CREDIT_FUNDING_INSPECTION.md#compare-a-stopped-batch-with-provider-close)
checks the actual FRESH controller's close reply against all 100 ordered
cache receipts. An absent final original reply remains absent even when
the buyer's store has that result. The separate provider observation
detects a reordered batch or a substituted final cache result even when
the ordinary comparison accepts the supplied rows. The stores and
control channel use memory ports throughout.

## Measure the encoded ledger on memory ports

Run the ledger suite directly to include the byte counts in its JSON result.

```sh
node --no-addons --no-experimental-sqlite --permission --allow-fs-read=src --allow-fs-read=qualification \
  qualification/api-credit-linux-ledger.behavior.mjs
```

After all checks pass, `ledgerWriteSamples` reports the UTF-8 size of the
current envelope and the cumulative size of its replacements. The first
sample includes the offer, execution setup and grant. Later samples follow
completed originals. The final sample must remain unchanged after replay.
Only the new value of each changed commit counts. The empty row, reads and
the previous envelope used for comparison are excluded.

The Node 24.22.3 DATA fixture now computes the Zenon settlement from the
selected transaction and authority. The [previous fixture](https://github.com/edgepillar/zenon-x402-poc/blob/0a9eaf906ed036aa86cd2a869515e9c3d574664a/qualification/api-credit-linux-ledger.behavior.mjs#L30-L38)
used a short label. Both the grant and activation retain the settlement.
Each envelope from grant creation onward grows by 110 bytes, for 33,110
additional bytes across 301 replacements. The storage format is unchanged.

| Originals | Changed commits | Current envelope (bytes) | Cumulative replacements (bytes) |
| ---: | ---: | ---: | ---: |
| 0 | 3 | 3,936 | 5,442 |
| 1 | 6 | 5,625 | 21,893 |
| 10 | 33 | 20,801 | 397,587 |
| 25 | 78 | 46,121 | 1,934,952 |
| 50 | 153 | 88,322 | 7,029,281 |
| 75 | 228 | 130,522 | 15,288,631 |
| 100 | 303 | 172,722 | 26,712,952 |

Each sample reports `recordEncodings`, the cumulative number of execution
records passed to the store's canonical encoder during changed transactions.
With a single writer, each new original adds three encodings. Preparation
adds a record, fencing replaces it and completion replaces it again. Each
update still reads the whole row and verifies all ledger links. An unchanged
row lets the writer carry forward the encodings of identical frozen records
from its confirmed revision. A peer change or a reopen requires fresh
validation and encoding of the observed history.

| Originals | Transaction-local reuse | Confirmed revision reuse |
| ---: | ---: | ---: |
| 1 | 5 | 3 |
| 10 | 185 | 30 |
| 25 | 1,025 | 75 |
| 50 | 3,925 | 150 |
| 75 | 8,700 | 225 |
| 100 | 15,350 | 300 |

The first column of counts uses the short-label fixture at revision
`39cb4c5679336d7e3df91ddcc777ab9b81c3e2bd`. The full settlement
preserves the three encodings per original. The encoding count
excludes ledger fields, hashing and transactions without a change.
It does not measure elapsed time.

The writer now groups unchanged executions too. It stores two 32-bit
offsets per execution separately from request offsets. A request from
before durable execution can lack an execution. A matching key alone
cannot authorize reuse. The record must be the same frozen object, and
its text must come from the validated envelope read in this transaction.
Preparing a new execution or replacing one during fencing, recovery or
completion splits the group at the changed record.

In the same 100-original fixture, counters inside the encoder observed
14,850 retained execution records. At `51ca2695` the encoder added those
records and 300 newly encoded records to per-state weak maps, for 15,150
entries. The revised encoder copied the 14,850 retained records in 591
contiguous slices and still encoded 300 new records. Both runs checked
the same digest over all 303 envelopes. These counts exclude other weak
maps, including result verification. They do not measure heap use or
elapsed time.

A revision claim on a matching row can use the confirmed ranges after
reopen. The [writer tests](../../test/service-credit-ledger-writes.test.mjs)
check that a peer insertion triggers fresh validation, a pending execution
blocks the claim and rollback discards the new ranges. They also check
both recovery outcomes for an unfinished execution between completed
records with an unlinked legacy request in the ledger.

The separate `requestEncodings` count covers the ledger's request records.
The writer keeps two 32-bit offsets per request in its confirmed view.
It reads the row again on every transaction and checks the full digest
before using those offsets. It rebuilds the model and validates the
results on each update. Only an unchanged frozen request from that
update's read can supply text to a changed ledger. A new connection
or a change by another writer requires a fresh encoding of the history.

The writer groups consecutive unchanged requests into one slice of the
validated ledger text, including the commas between them. The same shift
applies to each start and end offset in that group. An insertion or a
different request object ends the group, even if its fields compare equal.
A rollback discards the new offsets.

In the 100-original memory fixture, counting slices from the previous
ledger during updates gave 9,900 at `99f65a1c` and 394 with grouping.
The counter wrapped only the writer's slice call in the measurement run.
All 303 replacements still totaled 26,712,952 bytes. This reduces string
operations while retaining the full row write. It does not measure SQLite
latency or physical I/O.

| Originals | Request encodings at `f2c5f0e4` | With confirmed ranges |
| ---: | ---: | ---: |
| 1 | 4 | 2 |
| 10 | 175 | 20 |
| 25 | 1,000 | 50 |
| 50 | 3,875 | 100 |
| 75 | 8,625 | 150 |
| 100 | 15,250 | 200 |

For this single writer, preparation encodes one new request, the fence
keeps the ledger unchanged and completion encodes one result-bearing
request. The fixture checks the SHA-256 digest of all 303 complete
replacement envelopes in commit order, each followed by LF. The full
settlement changes the grant ID and its dependent requests and receipts.
The memory port independently rebuilds every envelope before accepting
its replacement. The earlier digest at `f2c5f0e4` applies only to the
short-label fixture.

The `resultHashes` counter measures only the store's SHA-256 commitments
over cached results. With a single writer, a confirmed read uses the
fingerprint of the whole row to check previously validated results. A new
completion still hashes the input and the linked ledger result independently.

| Originals | [Before](https://github.com/edgepillar/zenon-x402-poc/commit/61d693e1e9314469ccb7060f468180236db8ca44) | Confirmed result links |
| ---: | ---: | ---: |
| 1 | 2 | 2 |
| 10 | 155 | 20 |
| 25 | 950 | 50 |
| 50 | 3,775 | 100 |
| 75 | 8,475 | 150 |
| 100 | 15,050 | 200 |

The earlier comparison used the same short settlement label at both
revisions. Its 303 replacements had identical ordered digests and totaled
26,679,842 bytes. Exact replay still adds no result hashes with the full
settlement. This counter excludes row fingerprints, envelope
checksums and execution IDs. It does not measure SQLite time or disk I/O.

The V6 payer workload also drives one provider. From grant activation
through the last completion, `physicalChecksums` counts the provider
store's physical envelope checksums and `physicalChecksumBytes` counts
their SHA-256 input bytes, including the domain and separator. Both
counters start at zero after the three setup writes. They exclude the
full-row fingerprints, public snapshots and result commitments.

| Originals | [Earlier checksums](https://github.com/edgepillar/zenon-x402-poc/commit/f00e0c99cacdfe8148b0cc96c3ffb5b5550d13d4) | Current checksums | Earlier input bytes | With reuse, short label | With reuse, full settlement |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 5 | 3 | 25,054 | 16,001 | 16,331 |
| 10 | 50 | 30 | 629,957 | 387,645 | 390,945 |
| 25 | 125 | 75 | 3,156,782 | 1,918,260 | 1,926,510 |
| 50 | 250 | 150 | 11,588,246 | 7,001,339 | 7,017,839 |
| 75 | 375 | 225 | 25,294,746 | 15,249,439 | 15,274,189 |
| 100 | 500 | 300 | 44,276,198 | 26,662,510 | 26,695,510 |

Each changed write still constructs and checksums a full replacement.
Preparation and completion reuse the prior checksum only after reading
the whole row, matching its fingerprint to a committed canonical layout,
restoring the model and checking all links. The conditional update still
compares the full text read in that transaction. A changed row or missing
layout requires full validation. A peer revision seen during a rollback
cannot supply the next confirmed layout.

The separate [writer test](../../test/service-credit-ledger-writes.test.mjs)
starts without a confirmed range for its first preparation. Its 300
writes require 301 physical checksums and 600 row fingerprints. A missed
completion update keeps the request held with no published result. Both
measurements use memory ports. The issued provider fixture checks its
own digest over 303 complete envelopes, including setup.

At 100 originals the envelope was 1.96 times as large as at 50,
and the cumulative replacement size was 3.80 times as large. These
are logical bytes for one synthetic history. The figures cannot predict SQLite page writes, journal
traffic, lock waits, commit latency or throughput. Changing journal mode
alone would still pass the same JSON values to the store.

## Check the recovery contracts separately

```sh
python3 -I -S -B scripts/test-linux-data.py --recovery-contracts
```

The [provider CLI tests](../../test/issued-provider-cli-admission.test.mjs)
run the entry and argument parsers in a VM with an in-memory process.
Synthetic modules stand in for admission and both launchers. The tests
check the diagnostics and call order across opening, import, entry and
return. A lost final package readback must withhold the completion marker
even if the simulated launcher returned success.
They do not install hooks, adopt descriptors or open a journal.

The ledger DATA suite uses Node's async-hooks implementation of async local storage
so the buyer session encounters runtime metadata on its promises during recovery.
The close tests enable tracing after reserving the promises. They exercise the
read and funding close coordinators with memory ports, including a refused
read close that must leave the store open. A separate case loads the local
pilot with two in-memory lanes before tracing starts. When only one lane can
be observed, the pilot must stay pending after that lane settles and refuse
a second invocation. The separate [funding close tests](../../test/service-credit-funding-close-tracing.test.js)
reserve completions before tracing starts. They cover a settled POST close,
a dormant intake closing its adapter, both observation endpoints closing
once and a funding observation whose close remains uncertain. These four
components are outside the current buyer and provider catalogs. The tests
use memory ports and open no server, socket or database.

The [reader tests](../../test/service-credit-close-tracing.test.js) also enable
tracing before a synchronous port returns an unexpected Promise. The owner
must refuse the result immediately and observe its later rejection even when
Node attaches tracing symbols. A failed verification cannot reach the grant
store. A failed grant read cannot run twice. A refused opening guard cannot
open a file, and a failed snapshot leaves the inspection profile consumed.
These cases use declared data and exercise no cryptographic verification.

The recovery suites run separately so their hooks cannot affect each
other. Each process can read its test and reporter. The [demo source
suite](../../test/service-credit-demo-source.test.js) and the [issued POST
project checks](../../test/issued-x402-project.test.mjs) also read the import
helper, dependency contract and manifests. Only the demo suite reads the
three demo references. Only the issued POST project suite reads the
[manual workflow](../../.github/workflows/package-smoke.yml) to check its
defaults and step conditions. Both use VM modules to parse imports without
linking the selected application modules. The [catalog link suite](../../qualification/full-package-link.behavior.mjs)
links each role, the RPC server, G1 helpers and the two optional test groups
separately without evaluating the modules. Only this suite receives read
access to the eight optional test files. They remain outside the runner's
list of executable tests.
It checks the package gates, launcher names and recovery imports against
the selected source bytes, including cases with updated catalog pins. It reads the
dependency contract and manifests but does not use the import helper.
Its package cases use a small in-memory graph to check cycles, syntax,
ESM and CommonJS resolutions, nested package copies, byte changes and
missing exports without an installation.
The native suites reuse the same import rules. No child permission is
needed for the offline checks.

| Contract group | Files | Minimum passing cases |
| --- | ---: | ---: |
| [Shared module guard with local Node imports](../API_CREDIT_MODULE_ADMISSION.md#evidence-boundary) | 1 | 4 |
| Close, pilot quarantine and rejected funding and grant reads under tracing | 2 | 14 |
| Database open state | 1 | 3 |
| Payer history and recovery | 5 | 143 |
| Service credit model, grant isolation, replay and reconciliation | 6 | 169 |
| Service ledger, provider admission and execution recovery | 4 | 159 |
| Demo, client and loopback source boundaries | 1 | 9 |
| Issued funding POST bridge, isolated project, package selection and catalog links | 3 | 105 |
| Provider CLI package outcomes with synthetic launchers | 1 | 25 |
| Managed journal ownership and revision, observer and spending owners including buyer startup | 4 | 26 |
| Execution identity, transitions, replay and recovery | 1 | 38 |
| Execution preparation and ownership | 2 | 27 |
| Funding intake, spending and buyer outcomes | 3 | 96 |
| SPV commitment expectations with a simulated verifier | 1 | 71 |
| Durable test reporter with synthetic events | 1 | 8 |

The command checks each Node summary against its file name and minimum
count. An extra pass in one file cannot offset a missing case in another.
The total includes nested cases. Failed, skipped, cancelled or pending
tests prevent a success report. The `RECOVERY_CONTRACTS_DATA` total
excludes the JavaScript DATA suites and the simulated exchange above. The
selection does not run a verifier binary, open a database or establish
restart behavior.

The [buyer startup cases](../../test/managed-spending-owner.test.mjs) load the
CLI and launcher with synthetic imports and a memory process. RUN checks
package state before and after loading the package entries and before the
launcher takes ownership. The launcher checks again at opening checkpoints,
including after deferred imports, before starting the command host and after
cleanup. Once a check loses readiness, a later ready response cannot restore
success. Cleanup still runs. These checks do not load installed packages or
establish readiness for a native session.

The model suites restore stored requests, check exact replay with pricing
and clock callbacks armed, and keep ambiguous outcomes on hold after an
invalid reconciliation. The execution contract cases check the serialized
history of 100 requests and their replays, recovery at capacity, and
transitions across shared histories. The full test entry in
`test/service-credit-execution-contract.test.js` imports these same 38 cases
and adds a child-process test. The offline driver runs the 38 cases directly
without granting child-process access to Node.

Run `python3 -I -S -B test/linux-data-receipts.test.py` separately to
check how the driver handles incomplete or inconsistent summaries.
These checks use synthetic receipts and do not count toward the totals.

The execution recovery suite interleaves two owners after the first
snapshot read in memory. It checks that only one owner starts work at
that revision. Replaying the winner returns its result, and a distinct
request needs an explicit retry. The separate SQLite process tests
require native execution to establish lock and scheduling behavior.

The same in-memory suite drops the receipt after a committed preparation,
execution fence or completion. It checks release before dispatch, a hold
when work may have started and replay of a committed result. A separate
case resolves a pending callback after another handle records an unknown
outcome. These checks simulate the order of events. Process interruption
and reopening files remain separate native tests.

The [execution recovery tests](../../test/service-credit-execution-recovery.test.mjs)
also verify that a missing writer reservation stops preparation before
pricing. They model a COMMIT that returns with an active transaction
during the execution fence or completion.
The owner withholds the receipt in both cases. After a confirmed rollback,
recovery releases a request that never crossed the execution fence. A
rolled-back completion leaves the original request held with an unknown
outcome. Neither replay invokes the service again. The [ownership tests](../../test/service-credit-sqlite-read-only-ownership.test.mjs)
check that an unconfirmed rollback or unreadable transaction state
preserves the path and file hold if the connection cannot confirm closure.
These faults use memory ports and do not show that SQLite produces them.

The [payer inspection case](../../qualification/api-credit-recorded-payer-readonly.fixture.mjs)
creates one unsigned PREPARED checkpoint and closes its writer. Four readers
then check the funding snapshot, unavailable service history, the custody
client and direct recovery access. DATA compares the in-memory image after
each close. The [Linux adapter](../../qualification/api-credit-recorded-payer-readonly.linux.draft.mjs)
would compare file hashes. It is outside this command and awaits separate
native qualification.

The [reopen checks](../../qualification/sqlite-reopen.fixture.mjs) open each
store twice. In DATA, the spending and payer cases use separate writable
and read-only selections. Only a writable payer advances the owner epoch.
The ledger must return the same state, and an empty intake must release
its reader before reporting a missing record.

The [file adapter](../../qualification/sqlite-reopen.linux.draft.mjs)
is pending native qualification on Linux with Node 24.19.0. Its default
selection compares file identity, size and timestamps after each read.
The separate P0 selection allows spending and payer writers to advance
the same file. Both selections require the spending capacity floor plus
196,608 bytes for this synthetic configuration with zero reserved bytes. Neither runs in the DATA command.

## Two spending writers and a fresh owner

The [reservation schedule](../../qualification/spending-reservation-race.fixture.mjs)
covers two workers for the same synthetic account. In the first two
cases they use an empty four-table grant recovery store. One loads
revision zero, then waits outside its transaction. The other reserves
one unit and closes. In the
first case it leaves the original RESERVED. In the second it records an
UNKNOWN outcome before closing.

The stale worker must lose its compare-and-swap with a conflict, both
for the same original in the first case and for a different original in
the second. Two units fit the daily budget, so the ceiling alone cannot
explain these refusals. A lock error cannot pass as a conflict.

After both writers close, a third worker opens the same grant recovery
store. On the next accounting day it must find exactly one unresolved unit in both
total and daily exposure, with the original identifier, digest, terms,
status and revision intact. It must refuse the same and a different
original on separate admission attempts without changing the journal.

The third case uses a separate two-table budget store with a daily limit
of two units and a lifetime limit of three. It records synthetic SPENT
observations without exercising signer or grant custody. The first worker
spends one unit and waits at revision two. Its peer spends the last daily
unit at revision four. The first worker must lose its competing write
with a conflict, leaving both original records intact.

On restart, the owner must reject a repeat of the winning original and refuse
the competing request at the daily limit. On day two, daily exposure
returns to zero. The winning original remains ineligible. The competing
request can now spend one unit, after which the lifetime limit blocks a
fourth original despite one unit of daily headroom. Each refusal must
preserve the journal bytes.

The offline checks run these schedules on distinct handles over one memory
statement port. They also test fragmented control messages, premature
results, unconfirmed exits and substitution of another original with the
same exposure. No process or database is created by these cases.

The [proposed Linux entry](../../qualification/spending-reservation-race.linux.draft.mjs)
uses one coordinator for three cases and three Node children per case, at most two
children active at a time. The first creates a fresh private database.
Only a complete ready line permits the second to start. The coordinator
requires matching receipts, EOF and successful exits before restart.
It checks the original directory and file identities throughout. Each
worker checks for a returned close. Grant recovery workers check for
absent signer and grant records. Budget workers require both custody
interfaces to be absent.
Before opening storage, each worker checks the selected directory device
and available blocks against the same file policy as the reopen smoke.
An insufficient observation reports available and required bytes on stderr.
The worker's failure stage distinguishes a device mismatch, an unavailable
filesystem observation and insufficient space. During the exercise it
identifies the selected case and worker role. A later coordinator failure
does not supersede that diagnostic. The owner still rechecks storage.
This is a controlled overlap of writer lifetimes, without simultaneous
SQLite transactions, process termination or a change of owner epoch.
It exercises no signer or funding dispatch. Linux execution is pending.

---

[Guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [→ Package checks on a selected host](installation.md)
