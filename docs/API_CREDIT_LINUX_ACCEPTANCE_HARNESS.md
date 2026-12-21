# Linux API-credit CLI acceptance harness: unexecuted source candidate

`qualification/api-credit-linux-acceptance.py` drives the existing documented
`src/api-credit-cli.js` and `src/issued-provider-cli.js` through inherited POSIX FIFO descriptors. It does
not introduce another buyer, payment, credential loader or provider product.
The harness has not been executed. Native execution remains disabled by the
current user decision. Do not interpret its DATA preflight results as Linux,
SDK/core, SQLite, HTTPS, signer, restart or release qualification.

A separate version-12 manifest selects the [refusal before activation](#refusal-before-activation).
Its result does not qualify the clean run.

Manifest version 11 binds four RPC routes to the original payment and pins
a separate TLS frame for the local RPC server. The clean
scenario uses one funding, one grant and 100 requests. The runner checks
a changed offer before credentials are supplied. It also checks the provider
journal, startup, activation and close, and three service refusals. It compares the
provider ledger, funding intake, payer history, spending budget and signer
records before and after fresh-process recovery. Full G1 additionally
requires the actual accepted native run, changed-offer/different-payment and concurrency evidence. G2 still requires
its specified interruption cutpoints, signer loss,
stale-owner and physical release or controlled HELD observations. Both gates
remain OPEN; a `PUBLIC_OFFER_REFUSAL_PROVIDER_NEGATIVES_LEDGER_INTAKE_PAYER_SPENDING_AND_SIGNER_OBSERVATIONS_MATCHED` report is insufficient
to close them by itself.

## Run the offline checks

To check a first set of G1 inputs before selecting a Linux host, start
with the [fresh purchase example](#check-a-fresh-purchase-before-acquiring-a-task).

Use Python 3.10 or later and Node 24 from the repository root. No package
installation or private fixtures are required.

Inspect the current selection before running the suites.

```sh
python3 -I -S -B scripts/test-linux-data.py --list-suites
```

The tab-separated output lists the file paths and minimum case counts
used by the driver. The `source-only` entries have a blank minimum. The
linker reads those eight files without running their tests. The listing
starts no child processes and reports no results. It covers this driver
only. The required V3 job and the durable job select tests separately.

Run the Linux DATA suites and simulated exchange together.

```sh
python3 -I -S -B scripts/test-linux-data.py
```

The command checks the V3 capacity plan without running its 108 cases.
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
| [Original grant inspection](ISSUED_PROVIDER_OPERATOR_CLI.md#read-original-grant-without-service-admission) | 22 |
| Original grant admission | 28 |
| [Recorded results for active grants](ISSUED_PROVIDER_OPERATOR_CLI.md#explicit-original-result-only-admission) | 25 |
| [Expired funding and buyer reconciliation](EXPIRED_FUNDING_HISTORY.md) | 28 |
| Buyer response provenance | 108 |
| Budget and [application ownership](API_CREDIT_NATIVE_APPLICATION.md#qualification-boundary) | 139 |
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
[provider grant read](API_CREDIT_FUNDING_INSPECTION.md#compare-stopped-receipts-using-a-local-provider-read).
The lost final reply case matches 99 prior buyer responses and one
unanswered original to the [stopped payer history](API_CREDIT_FUNDING_INSPECTION.md#version-3-match-all-payer-originals-under-quarantine).
It preserves the buyer hold. Both cases use memory ports.

The [buyer expiry checks](../qualification/api-credit-linux-purchase-window.behavior.mjs)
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
The [buyer response checks](../qualification/recorded-response-provenance.behavior.mjs)
run the product lifecycle with in-memory dependencies. They replay all
100 originals under a new owner and check that a missing or changed
record cannot start another submission. This includes a first lookup that
finds the right grant and request with a different cost ceiling. That
observation counts toward the custody limit even though the caller got
no result. The tests count submission entries separately from executions.
The [purchase checks](../qualification/purchase-response-provenance.cases.mjs)
use internally consistent records that disagree with the selected challenge,
payment header or custody limit on first readback or replay after rebinding.
They also vary the payment header digest and funding revision between requests.
The [handoff cases](../qualification/handoff-response-provenance.cases.mjs)
check foreign grants before lookup, pending and failed restoration,
caller changes during handoff and binding changes during a history read.
The [issued receipt cases](../qualification/issued-response-provenance.cases.mjs)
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

### Lost service response on memory ports

The [issued session](../qualification/api-credit-issued-ledger-session.fixture.mjs)
uses one funding submission and one grant. It feeds each next command
only after matching the previous reply. After the provider commits the
100th execution at revision 303, the buyer has received 99 replies.
The [recovery check](../qualification/api-credit-service-loss.fixture.mjs)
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
  A [separate payer inspection](API_CREDIT_FUNDING_INSPECTION.md#version-2-unanswered-request-under-grant-quarantine)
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
  The [held comparison](API_CREDIT_FUNDING_INSPECTION.md#compare-a-lost-final-reply-under-grant-quarantine)
  matches both V2 inspections to the same selection. With and without
  interleaved repeats, the 99 earlier buyer receipts and one final cache
  receipt match the count and ordered digest of 100 FRESH callbacks.
  Neither comparison uses the earlier pending image.

The [selection helper](API_CREDIT_RECORDED_SERVICE_RESULTS.md#inspect-several-originals-for-one-grant)
uses only the issued originals and complete replies. The fixture declares
proof acceptance, transport and storage in memory. Process loss, native
reopen, delivery and live settlement remain untested by this case.

### Interrupted buyer output on memory ports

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

The [same-process selector](API_CREDIT_RECORDED_SERVICE_RESULTS.md#recover-an-interrupted-command-write)
rejects a still-active write, a copied result, an altered handoff and a
different command or reply history. The controls use memory streams and
stores. There is no process restart or observation of remote delivery.

The same loss cases also pass just the saved service frames and first
profile to the stopped buyer helper. The [comparison](API_CREDIT_FUNDING_INSPECTION.md#compare-a-stopped-batch-with-provider-close)
checks the actual FRESH controller's close reply against all 100 ordered
cache receipts. An absent final original reply remains absent even when
the buyer's store has that result. The separate provider observation
detects a reordered batch or a substituted final cache result even when
the ordinary comparison accepts the supplied rows. The stores and
control channel use memory ports throughout.

### Measure the encoded ledger on memory ports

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
reopen. The [writer tests](../test/service-credit-ledger-writes.test.mjs)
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

The separate [writer test](../test/service-credit-ledger-writes.test.mjs)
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

### Check the recovery contracts separately

```sh
python3 -I -S -B scripts/test-linux-data.py --recovery-contracts
```

The [provider CLI tests](../test/issued-provider-cli-admission.test.mjs)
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
a second invocation. The separate [funding close tests](../test/service-credit-funding-close-tracing.test.js)
reserve completions before tracing starts. They cover a settled POST close,
a dormant intake closing its adapter, both observation endpoints closing
once and a funding observation whose close remains uncertain. These four
components are outside the current buyer and provider catalogs. The tests
use memory ports and open no server, socket or database.

The [reader tests](../test/service-credit-close-tracing.test.js) also enable
tracing before a synchronous port returns an unexpected Promise. The owner
must refuse the result immediately and observe its later rejection even when
Node attaches tracing symbols. A failed verification cannot reach the grant
store. A failed grant read cannot run twice. A refused opening guard cannot
open a file, and a failed snapshot leaves the inspection profile consumed.
These cases use declared data and exercise no cryptographic verification.

The recovery suites run separately so their hooks cannot affect each
other. Each process can read its test and reporter. The [demo source
suite](../test/service-credit-demo-source.test.js) and the [issued POST
project checks](../test/issued-x402-project.test.mjs) also read the import
helper, dependency contract and manifests. Only the demo suite reads the
three demo references. Only the issued POST project suite reads the
[manual workflow](../.github/workflows/package-smoke.yml) to check its
defaults and step conditions. Both use VM modules to parse imports without
linking the selected application modules. The [catalog link suite](../qualification/full-package-link.behavior.mjs)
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
| [Shared module guard with local Node imports](API_CREDIT_MODULE_ADMISSION.md#evidence-boundary) | 1 | 4 |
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

The [buyer startup cases](../test/managed-spending-owner.test.mjs) load the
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

The [execution recovery tests](../test/service-credit-execution-recovery.test.mjs)
also verify that a missing writer reservation stops preparation before
pricing. They model a COMMIT that returns with an active transaction
during the execution fence or completion.
The owner withholds the receipt in both cases. After a confirmed rollback,
recovery releases a request that never crossed the execution fence. A
rolled-back completion leaves the original request held with an unknown
outcome. Neither replay invokes the service again. The [ownership tests](../test/service-credit-sqlite-read-only-ownership.test.mjs)
check that an unconfirmed rollback or unreadable transaction state
preserves the path and file hold if the connection cannot confirm closure.
These faults use memory ports and do not show that SQLite produces them.

The [payer inspection case](../qualification/api-credit-recorded-payer-readonly.fixture.mjs)
creates one unsigned PREPARED checkpoint and closes its writer. Four readers
then check the funding snapshot, unavailable service history, the custody
client and direct recovery access. DATA compares the in-memory image after
each close. The [Linux adapter](../qualification/api-credit-recorded-payer-readonly.linux.draft.mjs)
would compare file hashes. It is outside this command and awaits separate
native qualification.

The [reopen checks](../qualification/sqlite-reopen.fixture.mjs) open each
store twice. In DATA, the spending and payer cases use separate writable
and read-only selections. Only a writable payer advances the owner epoch.
The ledger must return the same state, and an empty intake must release
its reader before reporting a missing record.

The [file adapter](../qualification/sqlite-reopen.linux.draft.mjs)
is pending native qualification on Linux with Node 24.19.0. Its default
selection compares file identity, size and timestamps after each read.
The separate P0 selection allows spending and payer writers to advance
the same file. Both selections require the spending capacity floor plus
196,608 bytes for this synthetic configuration with zero reserved bytes. Neither runs in the DATA command.

### Two spending writers and a fresh owner

The [reservation schedule](../qualification/spending-reservation-race.fixture.mjs)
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

The [proposed Linux entry](../qualification/spending-reservation-race.linux.draft.mjs)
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

### Check an integration revision offline

Use a clean checkout with no ignored files. Set `SOURCE_REVISION` to the
full commit ID selected for review. For a PR merge set `VERIFY_PR_PARENTS`
to `true` and supply the event's `PR_BASE_REVISION` and `PR_HEAD_REVISION`.
The source check reads both parents in order from the commit object, even
in a shallow checkout. For a single revision, use the following commands
after setting `SOURCE_REVISION`. Keep the recorded source baseline in local history.

```sh
export SOURCE_REVISION
export VERIFY_PR_PARENTS=false
bash scripts/test-offline-integration.sh all
```

The combined command checks the candidate catalogs and static imports,
then compares the committed observation with both the recorded baseline
and the selected revision. An intermediate candidate may pass its own
check while the published observation is stale. The combined command
stops before any DATA suite in that case, including on PR merges.

A single `OFFLINE_INTEGRATION` result identifies the revision, tree, ordered
PR parents when selected, source baseline and digests of the committed
observation and source set. Read
`recovery.dataCases`, `recovery.simulatedCases` and `linux.dataCases` separately.
The command checks the same clean tree before and after each group.
A failure in either group withholds the entire success result.

For a narrower check, use one of the original modes.

```sh
bash scripts/test-offline-integration.sh source-tree
bash scripts/test-offline-integration.sh recovery-contracts
bash scripts/test-offline-integration.sh linux-behavior
```

The first command prints the selected Git tree ID. Each DATA command
checks the checkout before and after its run and releases one summary on
success. The integration selection runs the simulated exchange with
recovery. The Linux behavior selection covers the JavaScript DATA suites.
This runs the exchange once across both groups. The direct Python commands
above keep their original grouping.

The [integration workflow](../.github/workflows/integration.yml)
selects the combined command for both PR merges and main pushes. Its
15-minute offline job follows a successful combined run with the receipt
tests, the 100-request preparation example and the complete candidate
example. It passes the checked Git tree ID to four preparation jobs.
Each requires that same revision, tree and selected parents before and
after its run. Each has a separate 15-minute budget. These checks have
separate exit results and do not add to the combined command's counts.

To reproduce the preparation selection locally, run all four groups or
omit `--shard` for the original single-process suite.

```sh
for shard in 1 2 3 4; do
  python3 -I -S -B qualification/api-credit-linux-clean-preparation.behavior.py --shard "$shard" || exit 1
done
```

Each job discovers the complete suite, checks for at least 360 unique
test IDs, sorts them and runs every fourth case starting at its own
one-based position. New cases enter the same partition automatically.
Skips, expected failures, unexpected successes and incomplete runs fail
the group. A single passing group covers only its own selection. The
matrix allows the other groups to finish if one fails.

The jobs require a successful Node version probe with the exact
selected version line. The checkout helper only prints the tree ID after
every Git command succeeds. The receipt tests read the job dependencies
and shard selection directly from the workflow. The original patch files
remain available for historical comparison. The existing capacity workflow
has its own scope.
The offline script does not install packages or launch a native suite.
Neither a local pass nor a clean source tree establishes hosted execution
or Linux product acceptance.

### Hosted SQLite and durable tests

The `durable` job requires the offline job and all four preparation
groups to pass. It checks the same
revision, ordered PR parents and tree on a fresh hosted Ubuntu runner with
Node 24.19.0. It uses the four-store reopen adapter, the spending restart
schedule and seven test files directly, without installing packages.
The job requires the exact marker from each adapter and an independent
receipt and successful exit for each file.

The [reporter](../qualification/durable-integration-reporter.mjs) compares
the observed passes with the Node summary and a minimum for each file.
Four suites must also report specific passing tests. The reporter checks
their names, files and nesting, so unrelated passes cannot make up for a
missing case.

For a failed suite, `DURABLE_SUITE_FAIL case=N` identifies the first
failed top-level test in the selected file. Child numbers restart for each
parent. A failure diagnostic requires a matching terminal summary and
consistent event counts. A separate reader accepts at most 128 bytes and
checks the exact file and line. Missing or malformed output produces
`DURABLE_SUITE_UNCONFIRMED`. Neither diagnostic passes the job. The shell
requires both processes to exit successfully and the exact success line
before printing a pass. Raw test errors and names stay out of the log.

| Suite | Required results |
| --- | --- |
| SQLite store | Process exit before and after commit under the same restart test |
| Execution owner | Contention on the same original and on distinct originals, restart after preparation, fencing and callback entry, and exact replay after durable completion |
| HTTP session | Byte-identical replay without another debit |
| HTTP integration | Disconnect before and after persistence, six commit boundaries, identical request overlap, contention for the last grant unit, two holders sharing a request ID, and replay with a competing writer |

Each required top-level test must pass once. The contention, SQLite commit
and disconnect tests must report their two children in the expected order.
The HTTP commit ambiguity test must report both sides of the commit for
preparation, fencing and completion, in that order. A second pass before
completion cannot substitute for the lost acknowledgement after completion.
The offline [reporter tests](../test/durable-integration-reporter.test.mjs)
exercise this decision with in-memory events only.

The [last-unit case](../qualification/service-credit-last-unit.fixture.mjs)
uses one grant of 100 units with room for 101 executions. It closes the
first writer after 50 successes and checks the complete snapshot on
reopen. Each HTTP session stays within the 64-start admission window
without waiting for a timer. At 99 successes the next callback holds the
last unit. A different request ID must leave the snapshot unchanged and
must not reach pricing or execution while that callback is pending.

Once the callback commits, the competing ID reaches pricing but has
insufficient credit. It must fail again on a fresh handle. The spare
execution slot keeps this case distinct from a full history. The first
and last original must replay without another pricing call, execution
or revision. The [memory-backed writer suite](../test/service-credit-ledger-writes.test.mjs)
also checks that an earlier writer stays quarantined after a peer commit.
The current writer can replay the earlier result and accept new work.

The HTTP version uses direct handlers, one mock settlement and
the same signed requests on retry. Both the in-flight and out-of-credit
refusals must return the private 503 response. The pricing counts and
ledger observations distinguish them. This schedule controls overlap at
callback entry. Physical SQLite, signature checks, process contention and
end-to-end G1 behavior still require separate execution evidence.

The [two-holder case](../qualification/service-credit-holder-isolation.fixture.mjs)
uses separate grants and the same request ID. It holds the first callback
open while the other holder attempts a fresh request. The second request
must leave both ledger and execution history unchanged. An explicit retry
after the first commit must produce a separate result. Each grant loses
exactly the cost of its own request. Fresh handles then replay both
results in reverse order.

The memory-backed writer suite runs this schedule with declared grants
and execution owners. The HTTP integration case adds two mock
settlements, scoped proof checks, SQLite handles and recorded-only replay.
It requires a 401 for both a foreign proof and the wrong holder's key,
including after reopen. It uses direct handlers without a listening socket.
This is a separate isolation case, outside the single-payment 100-call run.

The job requires separate approval for hosted runner storage,
physical SQLite, process and contention tests, synthetic keys and signatures,
and loopback HTTP. Each suite gets its own runner temporary directory.
The reopen and spending restart adapters each receive a separate fresh
directory as `SPV_TASK_SCRATCH`.
This is a hosted fixture path with no local task-storage lease. Some suites
create link fixtures. Keep them out of local managed scratch.
Hosted execution and Linux G1 acceptance each require separate evidence.

### Check the full package selection before G1

The [source plan](../qualification/full-package-smoke.mjs) checks the
reviewed lock digest, both catalog pins and every selected local source.
It requires the same ordered 404 package rows in both catalogs, including
77 package manifests. It also counts nine buyer and four provider imports
whose callers and targets occur in their respective catalogs. This command
reads no installed files and performs no package resolution.

```sh
node --no-addons --no-experimental-sqlite qualification/full-package-smoke.mjs --plan
```

To catch a missing named import or re-export even when the target file
exists, link each role's source modules before installation. Use a Node 24
runtime with the experimental VM module APIs enabled.

```sh
node --no-addons --no-experimental-sqlite --experimental-vm-modules --permission \
  --allow-fs-read=src --allow-fs-read=qualification \
  --allow-fs-read=scripts/x402-runtime-dependency-contract.mjs \
  --allow-fs-read=package.json --allow-fs-read=package-lock.json \
  qualification/full-package-smoke.mjs --link-sources
```

Expect `APPLICATION_SOURCES_LINKED` and the following request counts.
Modules shared by both roles count once per role.

| Role | Source modules | Static relative | Static builtin | Static package | Deferred package | Deferred local |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Buyer | 182 | 487 | 341 | 5 | 4 | 25 |
| Provider | 108 | 325 | 220 | 1 | 3 | 3 |
| RPC server | 72 | 178 | 127 | 1 | Out of scope | Out of scope |
| Clean G1 helper programs (combined) | 135 | 426 | 278 | 0 | 3 | 8 |

V8 links the checked source bytes in separate module maps without
evaluating application code. Static relative requests from each role stay
within its catalog. Package requests must match the declaring parent. The check uses
export names from selected Node builtins and stand-ins for SQLite
(`DatabaseSync`) and the packages. The two x402 adapters bind four names
that the installed probe checks later. Package namespace imports alone
cannot establish that a particular export exists. This source check reads no installed
bytes and cannot establish package admission.

V8 reports only static requests. For each role the linker also checks the
literal SDK, Ed25519 and SHA-512 imports in the payment module. The buyer
has a second SDK import in the operator key module. Separate in-memory
modules link the corresponding namespace imports and the named `sha512`
import from each original caller. The dynamic calls stay unevaluated.
Changes to the declaration forms need review. A failure at `deferred-N` identifies
the caller by source row. At `coverage`, check for unused catalog entries
or a change in the number of deferred package imports.

For each CLI, the first local call loads its own package gate. The gate
pins its catalog, so the linker handles the gate and shared source guard
separately at `bootstrap`. Their modules and static imports are outside
the table totals. Only the corresponding CLI may reach that gate. All
other deferred local targets must belong to the caller's catalog.

At `local-N`, count literal relative calls from one in catalog and source
order, including repeated targets. Check the target path and the linked
export names for destructured bindings, aliases and direct namespace
reads. The buyer's package entry load needs no export. At `local-coverage`,
compare the ordered caller, specifier, whitespace-free binding and export
reads against the reviewed selection. This catches a dropped call or a
substitution even when the replacement name exists. These checks cover
the selected declaration forms. They cannot establish runtime values,
call order or a `READY` result.

The [RPC server](../qualification/api-credit-linux-rpc-server.mjs) runs in
a separate process during G1. The linker starts at that file and follows
its static imports to the transcript fixture and 70 modules from the two
catalogs. A shared source must have identical contents in both catalogs.
The only package request allowed in this graph is the server's direct
import of `../node_modules/ws/wrapper.mjs`. Before installation, a stand-in
supplies the name `WebSocketServer`. No listener starts and no TLS input
is needed. For `rpc-parse-N`, `rpc-resolve-N` and `rpc-link-N`, count in
discovery order, starting with the server at one. `rpc-inputs` covers the
shared sources, fixture and required wrapper request.

The `probes` result covers the five helper entries in the order below.
They share one link map, separate from the applications and RPC server.
The eight deferred local imports cover the payer, observer and ledger
owners. Payer setup also checks one deferred builtin, `node:fs`, for
`lstatSync`. It never calls the function.

| Entry | Deferred calls in source order |
| --- | --- |
| 1. Acceptance preflight | None directly |
| 2. Payer setup | Filesystem lookup and the V6 store factory under its local alias |
| 3. Observer preparation | Observer store and observation producer |
| 4. Service negatives | None directly |
| 5. Ledger probe | Spending reader, service ledger, two intake reads and V6 history reader |

For `probes-parse-N`, `probes-resolve-N`, `probes-deferred-N` and
`probes-link-N`, count the five entries first, then dependencies in
discovery order. For `probes-local-N`, count the nine calls in the table,
including the builtin. A missing dependency can also stop at
`probes-coverage`. At `probes-local-coverage`, compare both the target
and binding of each call, including repeated reads. The three deferred
package imports come from the payment module shared by both catalogs.
This check excludes the separate retained-funding SPV entry and does
not open stores, construct fixtures or run the helpers.

A `source-vm` failure indicates missing VM APIs or flags. For each role,
`parse-N` and `resolve-N` identify the source being parsed or its imports.
`link-N` identifies the root being linked. A missing export may be deeper
in that graph. Count from one among the role's `src/` rows in catalog order.

Before installing anything, retain `sourcePinsSha256` from the reviewed
[`--source-pin-plan`](#assemble-the-clean-candidate-manifest) output. On a separately
authorized installation, check the selected files with that value before
preparing the 17 candidate fixtures. Use `--retained-funding` at the end
of **both** commands when selecting the retained plan.

```sh
python3 -I -S -B qualification/api-credit-linux-acceptance.py --source-pin-plan
# Set REVIEWED_SOURCE_PINS_SHA256 to the digest retained before installation.
python3 -I -S -B qualification/api-credit-linux-acceptance.py \
  --check-installed-packages --source-pins-sha256 "${REVIEWED_SOURCE_PINS_SHA256:?}"
```

The reader first matches the local plan to the supplied digest. It then
uses the same file and package scope checks as `--check-candidate`. Both
catalogs must select the same ordered 404 files, including 77 manifests.
The current selection covers 2,032,787 package bytes. Each role also
checks 66 places under `node_modules` where no additional `package.json`
may be present. The command needs no runtime binary, working stores,
TLS material or credentials. It never imports the installed modules.

The source plan checks that both catalogs agree on the format of each
shared package file. It checks fixed extensions directly (`.mjs`,
`.cjs`, `.json`). For the 312 `.js` files, the installation check
uses the nearest selected `package.json` inside the dependency. An
absent `type` means CommonJS in this selection. For example, the
`esm` directory in `@noble/hashes` has its own module declaration.
An enclosing dependency cannot supply a missing declaration across a
`node_modules` boundary. The check uses the same verified manifest
bytes even when the module comes first in the list.

On `PACKAGE_NNN_MANIFEST`, inspect the manifest at that position for
invalid UTF-8, JSON, object shape or an unsupported `type`. On
`PACKAGE_NNN_FORMAT`, inspect the JavaScript file at that position,
its nearest selected manifest and the catalog format. Either failure
stops fresh fixture preparation before layout writes and prevents the
link, admission and startup checks from launching a child. These file checks
cannot prove that exports resolve or that the runtime loads the modules.

On success expect exit zero and one `INSTALLED_PACKAGE_FILES_MATCHED`
record with the reviewed digest. Module admission remains
`NOT_ESTABLISHED`. On failure, inspect the stage on stderr. For example,
`PACKAGE_004_DIGEST` refers to the fourth `node_modules/` row in the
reviewed source plan. Other suffixes identify missing files, read errors,
file checks and size differences. For `BUYER_SCOPE_NNN` or
`PROVIDER_SCOPE_NNN`, count from one in the sorted list of ancestor
`package.json` paths absent from that role's catalog, including local
scopes. The check stops at the first error and emits no partial receipt.

#### Check runtime dependencies before installing packages

Use the reviewed plan digest for this checkout. Append `--retained-funding`
when checking the retained plan.

```sh
python3 -I -S -B qualification/compare-package-tree.py \
  --source-pins-sha256 "${REVIEWED_SOURCE_PINS_SHA256:?}" --source-lock
```

The check compares the project's dependency declarations with the source
lock and follows mandatory dependencies from its root. Each lookup uses
the nearest locked copy, including nested packages. A development-only,
optional or linked copy stops the check. Peer declarations and optional
edges alone cannot establish coverage.

For the current plans, `SOURCE_PACKAGE_LOCK_MATCHED` covers 110 locked
dependencies and 212 required edges. All 74 package roots selected by
both catalogs are reachable, including five nested copies. The 404 files
are planned. The command reads no installed files, performs no version
range resolution and leaves module admission `NOT_ESTABLISHED`.

For `SOURCE_LOCK_NNN_EDGE_MMM`, find the parent in sorted source lock
locations (project zero) and the dependency in its sorted mandatory
names (first is one). For `PACKAGE_NNN_RUNTIME`, inspect the one-based
package file position in the reviewed plan. Its root must be reachable
and have a selected manifest. Both installation comparisons repeat the
source check before reading the installation.

#### Compare a pre-existing npm tree from another checkout

Use this optional read-only diagnostic to investigate package drift before
requesting a fresh installation. Supply the absolute physical directory
**containing** `node_modules`. Use the source plan digest from the revision
under review. Append `--retained-funding` for the retained plan.

```sh
python3 -I -S -B qualification/compare-package-tree.py \
  --source-pins-sha256 "${REVIEWED_SOURCE_PINS_SHA256:?}" \
  --installation-root "${EXISTING_CHECKOUT:?}"
```

The reviewed checkout supplies both catalogs and the source lock. Only
the selected dependency files, their directory and scope information,
and the existing `node_modules/.package-lock.json` are read from the other
tree. That npm v3 lock must be present. Its entries never select paths.
The comparison checks 404 files, 66 absent scopes and the nearest module
types. Of the 77 manifests, 74 describe package roots (including nested
copies) and three describe inner module scopes.
The 74 root manifests must agree with the source lock on dependencies,
optional dependencies, peer dependencies and peer metadata. The diagnostic
excludes development dependencies from this manifest comparison.

On exit zero, `PACKAGE_TREE_COMPARED` reports differences in the boolean
`dev` flag as one-based package manifest positions in the 404 rows.
For example, a previous development dependency can have the same version
and file bytes as a current runtime dependency. Inspect any differences
before planning an installation. All other fields in each selected lock
entry must agree. The archive integrity strings are compared as metadata.
The command does not fetch or verify archives.

On failure, `PACKAGE_NNN_LOCK` identifies a manifest whose name, version
or lock entry needs inspection. `PACKAGE_SCOPE_NNN` counts only the sorted
absent locations under `node_modules`. A changed root identity or hidden
lock during the final recheck stops the comparison. Individual reads do
not establish an atomic snapshot. The command never loads a module from
the installation or substitutes that tree into the application. Repeat
`--check-installed-packages` in the actual candidate checkout before any
separately approved linking or admission.

Run the diagnostic's memory tests with
`python3 -I -S -B qualification/compare-package-tree.behavior.py`.

#### Check the eight suite imports against an existing installation

After the [tree comparison](#compare-a-pre-existing-npm-tree-from-another-checkout),
keep the same physical checkout path in `EXISTING_CHECKOUT`. Run this
command in Bash from the source revision under review. Use Node 24 with
the VM linking APIs. No copy or installation is needed.

```bash
node --no-addons --no-experimental-sqlite --experimental-import-meta-resolve \
  --experimental-vm-modules --disable-warning=ExperimentalWarning --permission \
  --allow-fs-read=src --allow-fs-read=qualification \
  --allow-fs-read=scripts/x402-runtime-dependency-contract.mjs \
  --allow-fs-read=package.json --allow-fs-read=package-lock.json \
  --allow-fs-read=test/official-x402-{client,client-resource-server,http,resource-server}-interop.test.js \
  --allow-fs-read=test/service-credit-zenon-{funding-intake-http-post-v1,funding-post-v1-payer-recovery,intake-to-credit-offline,https-funding-to-service-offline}.test.js \
  --allow-fs-read="${EXISTING_CHECKOUT:?}/node_modules" \
  qualification/full-package-smoke.mjs --link-existing "$EXISTING_CHECKOUT"
```

The application sources, lock, catalogs and test files come from the
reviewed revision. The linker resolves their imports as if those callers
occupied the same relative paths in the other checkout. It checks all
404 selected files against the catalog before linking package bodies.
It checks the buyer, provider, RPC server and G1 helpers, then the ten
official x402 imports and four SDK imports from the eight suite entries.
See the [suite table](#optional-package-test-suites) for the individual
cases that still require execution.

The installed source linker also passes both original catalogs through
the [application source guard](../src/api-credit-module-source-guard.js).
Each guard checks the same bytes used for VM linking and checks Node's
resolution for every declared caller. No probe row is added. The hosted
proposal and the managed linker use the same checks. The managed link
receipt keeps its existing format.

| Entry in `sourceGuards` | Catalog rows | Absent scopes per pass | Resolved caller edges |
| --- | ---: | ---: | ---: |
| `buyer` | 587 | 69 | 9 |
| `provider` | 513 | 69 | 4 |

Before each role's preflight and again after linking, the checker inspects
66 undeclared manifest locations under the selected `node_modules` and
three under the reviewed `src`. Any entry at those locations or an
unreadable location stops the check. For `buyer-guard-before-scope-N`
or `provider-guard-after-scope-N`, count from one in the sorted list of
ancestor `package.json` paths absent from that role's catalog. For
`buyer-guard-row-N` or `provider-guard-row-N`, count from one in that
catalog's full row order, including local sources.

The guard uses a read-only byte cache and explicit caller URLs. It does
not register loader hooks, observe a live module load or exercise the
CLI's file descriptor checks. Changed files between observations can
escape detection. Use both real admission checks on a fresh installation
before drawing conclusions about CLI readiness.

`EXISTING_PACKAGE_SOURCES_LINKED` records the local Node version and
source counts. It leaves fresh installation and module admission at
`NOT_ESTABLISHED`. The VM does not evaluate the packages, applications
or suites. CommonJS named exports use stand-ins. A match cannot resolve
a development flag difference in the previous lock comparison.

Use an absolute path with no trailing slash or aliases. A changed package
directory stops at `existing-recheck`. Each file is checked when read.
These observations do not establish an atomic snapshot. The diagnostic
cannot select an installation for hosted checks or managed G1 runs.

#### Check the lock produced by a fresh npm installation

After a separately approved install, run the following read-only check
in addition to `--check-installed-packages`. It uses the clean plan and
the checkout containing the script. It cannot select an alternate tree,
run npm or import the installed packages.

```sh
python3 -I -S -B qualification/compare-package-tree.py \
  --source-pins-sha256 "${REVIEWED_SOURCE_PINS_SHA256:?}" --fresh-install
```

The source lock lists 112 dependencies. For each entry present in the
hidden npm lock, the check compares version, resolved URL, integrity and
the boolean flags `dev`, `devOptional`, `optional` and `link`. Missing flags
default to false. A dependency may be absent only if the source lock
marks it optional and neither catalog requires it. In the current plan
only `bufferutil` and `utf-8-validate` qualify. The 74 selected roots also
undergo the full record and manifest comparison described above.

On `INSTALLATION_LOCK_LAYOUT`, check for extra lock locations or a
catalog root missing from the source lock. For `INSTALLATION_LOCK_NNN`
and `omittedOptionalEntries`, count from one in the sorted source lock
paths, excluding the empty project key. These positions differ from
the 404 catalog file positions used for `PACKAGE_NNN_LOCK`.

A successful `FRESH_PACKAGE_TREE_COMPARED` record includes the hidden
lock's byte digest and the number of compared entries. It also includes
`installationSnapshotSha256` for comparison within one job. This digest
covers the observed identity of the installation directory, the hidden
lock and all 404 selected files. It excludes access times. Replacing a
file with identical bytes can still change the digest. Do not carry it
over to a different installation.

Compare the complete record before and after each admission. A changed
identity during a comparison stops at `PACKAGE_NNN_IDENTITY`,
`INSTALLATION_LOCK_IDENTITY` or `INSTALLATION_RECHECK`. These observations
cannot establish uninterrupted stability between samples. Only the
catalog files have their bytes compared with source pins. No archive
verification, complete filesystem inventory or runtime admission follows
from a matching lock.

#### Reserve package evidence before foreground capture

Some task supervisors create their own stream files before starting the
foreground command. In that layout the command cannot start with an
empty scratch directory. The supervisor may also require every retained
file to be registered before launch. Use the reservation path below for
such tasks. The direct stdin commands in the next three sections still
require a compatible owner and their original directory checks.

The Linux path is unexecuted. Use a separately approved, fresh, empty
task per check. In the owner process, choose exactly one of `links`,
`admission`, `exports`, `startup` or [`readiness`](#check-both-applications-on-one-installation).
Prepare the corresponding reviewed selection
described below. The selection includes the digest of the current source
plan. Regenerate that plan after changing the runner. Keep the task open
through retention. Use a trusted supervisor that retains both streams
and the exact argument list in private storage. Set the outer timeout
above the 60-second inner budget and allow time for startup and capture.

```python
import runpy

entry = repo / "qualification/api-credit-linux-acceptance.py"
runner = runpy.run_path(str(entry))
command, finish = runner["prepare_package_check"](
    task, python=reviewed_python, mode=mode,
    selection=reviewed_bytes, selection_sha256=reviewed_digest,
)
# Only after separate approval for this command and its task limits
receipt = task.run(command, timeout=approved_timeout, stdout_limit=65536, retain_argv=True)
result = finish(receipt)
```

Reservation starts no process. It registers the private selection,
an empty start record and all output files with the owner. It checks
that scratch contains only the new mode directory before returning.
Budget for the selection (up to 256 KiB), the start record and all
outputs below (up to 64 KiB per slot) in addition to supervisor capture
and storage reserves. Keep command paths and all receipts private.

| Mode | Directory | Registered files including selection and start |
| --- | --- | ---: |
| `links` | `linux-package-links` | 5 |
| `admission` | `linux-package-admission` | 8 |
| `exports` | `linux-package-exports` | 14 |
| `startup` | `linux-package-startup` | 16 |
| `readiness` | `linux-package-readiness` | 22 |

Give the returned command unchanged to the bounded foreground supervisor
in the same task. It supplies `SPV_TASK_SCRATCH` and may keep its own
streams alongside the reserved directory. The command reads the registered
selection without stdin. Its additional `--reservation-sha256` binds the
mode, selection digest, directories and individual file identities. The
runner locks and fills the start record before any child launch. Writers
only append to the selected empty files after checking the opened
descriptors. Extra names in the reserved directory stop the check.

For every reserved mode the runner reads back the selection, start
record and every output before each child and before reporting success.
It compares completed files against the bytes captured from each process
and requires all remaining slots to be empty. This includes the exact
startup diagnostic with any accepted SQLite warning. A matching READY
line on disk cannot replace a different reply from the child. A mismatch
stops the sequence without publishing a success receipt. These reads
share the 60-second deadline. The receipt includes the final verified
set of file digests.

Pass the supervisor's original receipt directly to `finish` once. It
requires the exact command, complete capture, exit zero and empty stderr.
It checks the start record and re-reads the full file set against the
original identities. The retained stdout must match the canonical result
for this mode, selection and reservation, including every size and digest
in `registeredFiles`. Both stream references must resolve in the store.

The callback preserves each file by digest and byte count and records
`linux-package-<mode>.json` with the result and both stream references
only after the last promotion. Successful task closure can remove scratch.
Propagate errors through the task owner so it retains partial evidence.
Do not retry completion or rerun a command after a storage failure.
Reconcile the private command record, retained objects and remaining
files before consuming any result. A successful callback still requires
checking task closure. This path does not run purchase acceptance.

The lower-level `reserve_package_check` still returns arguments and paths
for owners that implement these checks and retention themselves. Choose
one owner interface per fresh task.

#### Check both admissions on the selected Linux host

This separate, opt-in native step is unexecuted. It requires an approved
managed task and an existing installation. Use it before preparing private
fixtures. The file-only commands above never start it.

Review the exact UTF-8 JSON input and retain its SHA-256 before the task.
The selection has exactly five fields.

| Field | Value |
| --- | --- |
| `version` | Integer 1 |
| `nodePath` | Absolute physical path to the user-owned Linux Node 24.19.0 executable |
| `runtimeBinaryPin` | Object containing its reviewed integer `bytes` and lowercase `sha256` |
| `sourcePinsSha256` | The reviewed source plan digest for the same revision and funding mode |
| `retainedFunding` | Boolean matching the source plan's retained funding option |

The clean and retained plans now contain 683 and 686 entries respectively.
Both include the [admission program](../qualification/api-credit-linux-package-admission.mjs),
[source linker](../qualification/full-package-smoke.mjs) and
[dependency contract](../scripts/x402-runtime-dependency-contract.mjs).
Regenerate the plan when changing revisions. In the approved foreground
command, supply the exact reviewed bytes on standard input.

```sh
python3 -I -S -B qualification/api-credit-linux-acceptance.py \
  --check-package-admission --selection-sha256 "${REVIEWED_SELECTION_SHA256:?}"
```

The runner checks both catalogs, all 404 selected package files, package
scopes and the runtime binary before starting the buyer gate, between
roles and after the provider gate exits. The two Node processes have
separate loader hooks and share a 60-second deadline with the checks.
Each receives only its fixed role on stdin. Each must observe `READY`
when opening and again when reading the gate state, exit successfully,
return one exact role and version line and leave stderr empty.

Allow for six private files under a new `linux-package-admission`
directory in task scratch. Per role the runner retains up to 4 KiB of
stdout, 64 KiB of stderr and a process record of up to 64 KiB. Preserve
partial files on any failure. A role's process record alone cannot
establish a matching reply or final file check. No retry is automatic.

Only the combined `PACKAGE_ADMISSIONS_MATCHED` receipt with exit zero
records both observations. The checks are separate samples. Each hook
expires with its process. This step does not install packages, evaluate
installed package bodies, run the buyer or provider CLI, verify imports
at runtime or establish native G1 acceptance.

#### Check installed module links before evaluating packages

This separate Linux check is unexecuted. It needs approval, an existing
installation and a fresh empty managed task. It can run after the file
check, independently of the hook and CLI checks. Use the five fields
above and add `"links": "G1_SOURCES_WITHOUT_EVALUATION"`. Review the
new selection and supply those exact bytes on standard input.

```sh
python3 -I -S -B qualification/api-credit-linux-acceptance.py \
  --check-package-links --selection-sha256 "${REVIEWED_LINKS_SHA256:?}"
```

The runner verifies the source plan, all 404 package files, runtime
binary and task identity before and after one Node process within a
shared 60-second deadline. Only the fixed five-byte request `link\n`
goes to the child. It checks the installed resolver targets, the
CommonJS require map and linked export names for the buyer, provider,
loopback RPC server and five clean-run probes. The VM links 168 ES
modules. It also checks 157 CommonJS sources and 79 JSON files.
CommonJS and builtin boundaries use synthetic VM modules. The check
does not evaluate package or application bodies, register admission
hooks, run test suites or load retained observer code.

Preserve the three private records under `linux-package-links` (up to
4 KiB stdout, 64 KiB stderr and a 64 KiB process record). On failure
inspect the private child stage and the harness stage. No retry is
automatic. Only exit zero and a complete `SELECTED_PACKAGE_SOURCES_LINKED`
receipt establish this check. `moduleAdmission` and `nativeAcceptance`
remain `NOT_ESTABLISHED`. Use separate selections for either subsequent
check. Hosted workflows and their dispatch inputs are unchanged.

#### Check installed exports on the selected Linux host

This optional path evaluates installed package initializers. It has
only been tested with simulated processes and inert modules. It requires
its own execution approval and an existing reviewed installation.
Use the [owner procedure](#reserve-package-evidence-before-foreground-capture)
with `mode="exports"`. Add exactly `"exports": "SDK_NOBLE_X402_WS"` to
the five admission fields and review the new digest. The returned
`--check-package-exports` command requires a reservation. It cannot
consume a standalone stdin selection.

The four Node processes share one 60-second budget. The runner checks
the selected sources, all 404 installed files and the runtime before
the first process and after each process.

1. Link the selected sources without evaluating installed packages.
2. Require `READY` from the buyer and then the provider in separate
   processes. Neither hook survives its process.
3. Compare the recorded streams and process reports with the direct
   captures. Only then start a fresh process with its own source guard.
   It resolves the application and RPC imports and checks eight entries
   covering the Zenon SDK, Noble Ed25519 and SHA-2, x402 client, server,
   HTTP and schemas, and ws. The check inspects exported interfaces
   without calling the application factories.

Require `PACKAGE_EXPORT_CHECKS_MATCHED`, the nested
`INSTALLED_EXPORTS_MATCHED` with `checkedEntries=8`, retained evidence
and successful task closure. Preserve partial records on any failure.
The check starts neither CLI and runs no interop or funding suite.
It does not establish transaction behavior or G1 acceptance.

#### Check both CLI decoders on the selected Linux host

This separate native command is unexecuted. Use it only with approval
for installed module execution on the intended Linux host. Both CLIs
can evaluate package initializers and import the SQLite builtin.
The admission-only command above never starts either CLI.

Select a fresh, empty managed task. Include the same five fields as the
admission check and a sixth field `"startup": "BOTH_CLI_PUBLIC_PROFILES"`.
Review and pin the complete new input. Neither command accepts the other
command's selection. Supply the reviewed bytes through standard input.

```sh
python3 -I -S -B qualification/api-credit-linux-acceptance.py \
  --check-package-startup --selection-sha256 "${REVIEWED_STARTUP_SHA256:?}"
```

Both admissions must first open and read back `READY`. The runner then
starts the ordinary buyer CLI followed by the provider CLI, each in a
fresh process without Node flags. Each receives exactly `{}` and EOF on
its public profile pipe. The key or TLS pipe and command pipe are empty.
The result pipe and stdout must stay empty. The same diagnostic checks
as the hosted [buyer](#check-the-installed-buyer-cli-before-supplying-a-key)
and [provider](#check-the-installed-provider-cli-before-supplying-tls-material)
probes require the following outcomes.

| CLI | Exit | Required diagnostic |
| --- | ---: | --- |
| Buyer | 1 | `API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED` |
| Provider | 4 | `ISSUED_PROVIDER_PUBLIC_PROFILE_DECODE_FAILED` followed by `ISSUED_PROVIDER_HELD` |

The runner checks all 404 package files, scopes and the selected Node
binary before the first process and after each of the four exits. It
also compares executable identity across those checks. The four processes
and checks share one 60-second deadline. Each CLI gets at most 10 seconds
for bootstrap. No retry is automatic.

Reserve space under `linux-package-startup` for the six admission files
and four private files per CLI. Each CLI has two empty output files on
success, up to 64 KiB of diagnostics and a process record up to 64 KiB.
Preserve partial observations on failure. Only exit zero with
`PACKAGE_STARTUP_CHECKS_MATCHED` records both decoder observations.
The provider remains `HELD`. No valid profile, private fixture, database
operation, network exchange, payment or native G1 result is established.

#### Check both applications on one installation

Use `readiness` when one approved Linux task must cover the package
links, both admissions, the installed exports and both CLI decoders.
Separate `exports` and `startup` tasks each run two admission processes.
The combined path runs that pair once. It needs its own reviewed selection
and an existing installation. It starts no install or funding operation.

Build the private selection with the same Node path, runtime pin,
source plan digest and funding variant used for the intended candidate.
Review all eight fields and pin the exact bytes before reserving the task.

```python
selection = runner["canonical_line"](dict(
    version=2, nodePath=str(target_node), runtimeBinaryPin=reviewed_node_pin,
    sourcePinsSha256=reviewed_source_pins_sha256, retainedFunding=False,
    links="G1_SOURCES_WITHOUT_EVALUATION", exports="SDK_NOBLE_X402_WS",
    startup="BOTH_CLI_PUBLIC_PROFILES",
))
```

Use the [owner reservation](#reserve-package-evidence-before-foreground-capture)
with `mode="readiness"`. The version 1 selections keep their original
scopes. Direct stdin cannot start this sequence. Six processes share
one 60-second deadline. Each step requires the earlier captures to match.

| Order | Required result |
| --- | --- |
| 1 | Link the selected sources without evaluating installed packages. |
| 2 and 3 | Observe buyer and provider `READY` in separate processes. |
| 4 | Check all eight installed exports under the source guard. |
| 5 and 6 | Observe the buyer and provider public profile refusals and the provider's `HELD` status. |

Before the first process and after each exit the runner checks the
runtime and all 404 selected package files. It compares file identities
on both sides of each content scan. A replacement with identical bytes
still stops the sequence. The diagnostic `PACKAGE_NNN_IDENTITY` identifies
the file by its position in the plan. The private report contains no raw
installation identities. Changes between observations may go undetected.

Require `PACKAGE_READINESS_CHECKS_MATCHED`, `packageFileIdentitiesMatched`
set to true, all 22 retained files, the owner's matching record and
successful task closure. A simulation exercised this path. The managed
Linux sequence, operational profiles and G1 remain unverified.

#### Hosted package admission

The [manual workflow](../.github/workflows/package-smoke.yml) runs only
on `main` and defaults to admission. It checks both applications, the RPC server, G1 helpers
and the static imports of the eight [optional test files](#optional-package-test-suites)
without executing those tests. It [checks runtime dependencies](#check-runtime-dependencies-before-installing-packages)
against the source plan before `npm ci --ignore-scripts`.
It carries the pre-install digest across steps and compares the installed
files and [fresh lock](#check-the-lock-produced-by-a-fresh-npm-installation)
before linking. After a successful installation check the job repeats both
comparisons, even if a later probe fails, unless the job is cancelled.
A missing or changed report fails the recheck. A matching report cannot
turn an earlier failure into a pass.

The buyer and provider have separate steps. The [admission script](../qualification/check-fresh-admission.sh)
checks the original fresh installation report and the digest of the
selected Node executable before each role and again after a successful
probe. Each step requires exit zero, one exact success line for its role
and empty stderr. Only then does the step report `READY`. A buyer failure
leaves the provider unobserved. A provider failure preserves the buyer
step's result and prevents runtime imports. Both steps and the final
recheck must succeed. The final checkout check also requires the selected
revision and unchanged tracked files. After installation the only permitted
status entry is `!! node_modules/` for a real directory at the repository root.

The [first hosted run](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50719193504/attempts/1)
failed at the checkout step. Its log did not record the status entries.
After [the checkout correction](https://github.com/edgepillar/zenon-x402-poc/pull/902),
a [new run on 81e64bd5](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50726099381/attempts/1)
passed on Ubuntu 24.04 with Node 24.19.0. Both file checks matched 404 files
including 77 manifests (2,032,787 bytes in total). The fresh lock comparison
covered 112 entries and 74 package roots. Both roles reported `READY` and
the final checkout check passed. All eight runtime options were off.

The [first runtime attempt](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50727604745/attempts/1)
on [86508443](https://github.com/edgepillar/zenon-x402-poc/commit/865084436bc0d6c99ee79dfeb30b59e1974dc39c)
enabled all eight options. Both roles reported `READY`. The export probe
stopped at `FULL_PACKAGE_CHECK_UNKNOWN stage=load-sdk` before any of the
44 installed test cases ran. The final package and Git checks passed.
The stage alone cannot identify the failing dependency or prove that a
hook refused it. The [CommonJS change](API_CREDIT_MODULE_ADMISSION.md#ordinary-resolution-and-actual-loader-source)
addresses a case reproduced with inert data.

The [second runtime attempt](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50749382311/attempts/1)
on [8f4d6f31](https://github.com/edgepillar/zenon-x402-poc/commit/8f4d6f314da30a0ed9f3e79aa64333b513b545b6)
selected the same eight options. Both roles reported `READY` and the
installed export checks passed. The idle RPC, static imports, deferred
asset resolution, issued header exchange and both startup refusal probes
passed. The four official mock interop suites verified 4, 3, 6 and 4 cases.
The first funding command exited zero. The last marker identified the
payer recovery suite, then the group reported `UNKNOWN` at `funding-receipts`.
The last two suites never started. The job failed despite passing the
installation recheck and final checkout check.

The log did not identify a failing case. Source review found that the
seventh payer test held the transport for 20 ms after the public timeout
but allowed only 10 ms for drain. Exhausting that budget requires the
owner to retain custody and reject close. The revised test observes the
lock on the next event loop turn, releases the transport within a one-second
test budget and still requires `OUTCOME_UNKNOWN` after reopen with zero
automatic replay. The installed result of that change is unverified.

Run `bash qualification/check-fresh-admission.behavior.sh` to exercise
the shell checks with substitute commands. This uses no installation
or Node process.

Select the scope before dispatch. The [original proposal](../qualification/full-package-smoke.workflow.diff)
is retained for comparison. The workflow file defines the available inputs.

| Scope | What runs on the fresh installation |
| --- | --- |
| `admission` (default) | Check the selected files and package scopes, link without evaluation, require both CLI admission gates to open and stay `READY`, then repeat the file checks. |
| `runtime` | Also load the eight package entries and check the runtime exports. Each additional probe or test group still requires its own option. |

Leave all eight options off for `admission`. The plan rejects mixed
selections before installation, including either CLI startup option.
It also refuses missing or unrecognized inputs and non-boolean flags.
Each installed Node probe checks its mode against the same selection.
An admission run still uses npm, executes the repository's admission
code and registers hooks. It does not evaluate installed package bodies.
Record skipped runtime checks as unobserved. Neither scope establishes
Linux G1 acceptance.

After the first comparison, `link-installed` checks each file's length
and digest again. Before resolving imports or CommonJS requests, it checks
the catalog format against the selected files. For each of the 312 `.js`
files, the nearest checked `package.json` determines the format. The search
stops at the dependency's `node_modules` boundary. A manifest without
`type` selects CommonJS in this profile. Missing scopes, malformed manifests
and unrecognized types fail the check. The extensions `.mjs`, `.cjs` and
`.json` determine their own formats.

For `package-format-N`, inspect row N and its nearest selected manifest.
For example, the ESM subdirectory of `@noble/hashes` has its own manifest.
Check its declaration before the package root. This comparison uses the
bytes already checked in the package pass. It does not observe a loader
hook or evaluate a module.

The installed check links 168 ES modules, compiles 157 CommonJS sources
without running them and parses 79 JSON files. It checks 414 static ESM requests
to ES modules, 13 to CommonJS and 25 to builtins. Each request resolves
from its own parent. A relative import must match the exact file URL
computed from that parent. In this catalog, ES modules import top-level packages.
Each bare import must resolve to the requested package and use the same
file for the same specifier across callers. The eight entry points already
checked for the applications and smoke probe supply the initial targets.
Different subpaths such as `@x402/core/client` and `@x402/core/server`
remain distinct. Package-local `#` aliases still require a selected file
and do not share targets across packages.

The linker checks namespace keys at the eight package entry points
and binds the six static package imports and seven deferred
probes across both catalogs to the selected ES modules. It repeats the
28 local call checks and links the RPC server against the selected
`ws` wrapper in place of the stand-in. It also links the five clean G1
helpers against the selected SDK and Noble modules. SQLite remains a
stand-in in both link modes.
The SDK entry requires
16 export names shared with the runtime probe. A missing name stops at
`package-exports-sdk` before any package evaluation. The four x402 entry
points must expose the same 12 names the official suites link against,
including the client spending limit, five header codecs and both V2
schemas. This checks names even when suite linking is omitted. The
application-only stand-ins still expose just the four client and server
classes across these entry points.

The CommonJS check covers the literal assignments in this exact package
selection, including repeated and conditional calls. It excludes three
reviewed non-call occurrences of `require` at their own paths. An unknown
form stops parsing. Revisit that inventory whenever the package bytes
change. This inspection is specific to the pinned sources.

After checking all 404 files, the linker uses
`createRequire(parent).resolve(name)` from each declaring file. The
`requires` result accounts for 323 CommonJS targets, three JSON targets,
44 builtins and two optional sites. The two `ws` addon requests are counted
without resolving them. The selected runtime sets `WS_NO_BUFFER_UTIL=1`
and `WS_NO_UTF_8_VALIDATE=1`.

* `package-require-N-M` identifies request M in package row N, both
  one-based. Check the parent, the installed target and its format.
* `package-require-map` indicates that the ordered resolution list
  differs. Check nested copies first. For example, five different
  `bn.js` files are selected by different callers. A match on the
  package name alone cannot distinguish them.

The resolution digest covers a JSON array of triples in catalog then
source order, serialized with `JSON.stringify` and one LF. Each triple
contains the caller row number, literal request and target row number
or builtin name. The two excluded targets use the string `optional`.
Review target changes against the lock and both catalogs before changing
the expected digest. The list describes possible lookups, including
branches that might never run.

`SELECTED_PACKAGE_SOURCES_LINKED` leaves admission at `NOT_ESTABLISHED`.
The linker never evaluates application or package code. CommonJS boundaries
supply a default export and, where needed, assumed names (`bech32`,
`derivePath`, `getPublicKey`). Runtime CommonJS exports, dynamic imports,
initializers and callable values remain unchecked. For a failure at
`package-read-N`, `package-parse-N`, `package-resolve-N` or `package-link-N`,
count from one in the same 404 package rows, including all formats.
For `package-resolve-N-M`, inspect static request M in row N, counting
from one in the order exposed by Node's `moduleRequests`. A matching
export name alone cannot establish that the correct file was selected.
`package-vm` checks the required VM APIs and `package-exports-<label>`
identifies an entry in `smokeImports`.

Each CLI admission runs once in its own process because both install
process-lifetime hooks. Both the opening and the subsequent state must be
`READY`. Only the `runtime` scope starts a third process to check SDK,
Noble, core and `ws` imports outside either hook. Both the package linker
and the exports probe use
`--experimental-import-meta-resolve` for the
[explicit parent URL](https://nodejs.org/api/esm.html#importmetaresolvespecifier).
Each first checks that Node honors the supplied caller. It then resolves all
nine buyer and four provider imports from the original source URLs. Even
shared package names must match their catalog targets from each caller.

Both probes check the wrapper URL relative to the RPC server at
`rpc-import`. Their own `ws` package resolution must select that same file.
Before loading any package, the exports probe also resolves its own eight
imports against those targets and the selected HTTP and schema files.
It then installs the [shared source guard](../src/api-credit-module-source-guard.js)
with the smoke file as the caller, eight direct edges and the 404 shared
package rows. It delegates resolution and loading to Node and checks the
results, including transitive loads. Each direct target must have supplied
matching bytes to the hook at least once. A target loaded earlier as a
dependency counts. A cached namespace alone does not. A refusal caught by
package code still fails the check. This process has its own reader and
caller. It cannot establish that either CLI ran under its own hooks.

The runtime probe checks the interfaces used by the
[buyer key owner](../src/zenon/native-api-credit-operator-key.js),
[existing key lease](../src/zenon/sdk105-api-credit-existing-key-lease.js)
[payment module](../src/zenon-payment.js) and
[RPC server](../qualification/api-credit-linux-rpc-server.mjs).

| Stage prefix | Required observations |
| --- | --- |
| `exports-sdk` | Ten SDK classes expose prototypes. The selected static and instance methods must be functions on their declaring objects. This includes the key lease's four methods, address and token parsing, hash and block serialization, and network and chain configuration. An inherited generic `toString` cannot satisfy the address check. |
| `exports-sdk-model` | Address and token core sizes are 20 and 10, the address user byte is zero and the selected SDK encodes both `UserSend` and `SyncDone` as 2. The empty address and hash and the two token constants have the expected prototypes. |
| `exports-noble` | Verification, concatenation and SHA-512 functions exist. The callback slot assigned by the payment module is a writable data property. The probe leaves it unchanged. |
| `exports-x402` | The four client and server classes expose the 18 methods used by the adapters and official suites. Five header codecs and both V2 schema parsers are functions. The default spending limit is present and non-null. |
| `exports-ws` | The wrapper exports `WebSocketServer` and `WebSocket`. The server must declare `handleUpgrade` and `close`. Both prototypes must provide `on`. The peer must also provide `send` and declare a `bufferedAmount` getter. The exports probe constructs neither class and leaves the getter untouched. |

An SDK stage ends with the selected class or field, such as
`exports-sdk-KeyPair-sign` or `exports-sdk-model-Address-coreSize`.
`exports-noble-sha512Sync` identifies the writable slot check. The
diagnostics use fixed names and omit values supplied by packages.
The SDK check inspects own data properties without invoking accessor
functions. It does not validate the contents of model instances.
For x402, a stage such as `exports-x402-x402HTTPClient-parsePaymentResult`
or `exports-x402-PaymentPayloadV2Schema-parse` identifies the required
method. Lookup accepts inherited methods but stops at the first declaration.
An accessor or a non-function there fails even if a base class supplies
a function. This check leaves the spending limit value, header round trips
and schema behavior to the actual interop tests. The exports
probe calls no package method and constructs no key or client. Package imports can
run module initializers. This step does not run a CLI, a wallet or a funding
flow. The catalogs pin selected modules, not every file installed by npm.

The diagnostic stage `parent-url` indicates that the parent probe failed.
`buyer-import-N` and `provider-import-N` count from one in the corresponding
catalog's `edges` array. `smoke-import-N` uses the order of `smokeImports`
in the [smoke tool](../qualification/full-package-smoke.mjs). `guard-install`
covers preflight and hook registration. A `load-` stage identifies the
import in progress. A `guard-` stage after an import means the guard lost
readiness or the target was unobserved. An `exports-` stage identifies an
incomplete interface. `guard-final` checks readiness again after inspecting
exports. The offline project tests use captured callbacks, a repository
fixture and synthetic package bytes. They install no hook or package.

For the exports probe, a suffix such as `hook-load-REFUSED-row-95`
identifies the first hook failure that changed the guard state. A load
names the target row and a resolve names the parent row. Rows count from
one in the 404 package files. Row zero is the probe and `unlisted` means
no row matched. Missing optional lookups that leave the guard ready do
not count. Without a recorded hook failure, a failed import may include
a recognized error code. Treat it as a diagnostic hint. The probe omits
arbitrary error messages, paths, URLs and stack traces.

The optional `rpc_server` input defaults to false. It starts a fresh
process with the same resolution checks and a single permitted package
entry, `ws`. After verifying the wrapper load and its exports, the probe
constructs one idle server with the G1 settings. At `rpc-options` it
checks that `noServer` is true, the payload limit is 64 KiB, compression
is off, the configured peer class is the checked `WebSocket` and the
client set is empty. Even a settings mismatch triggers a close attempt.

At `rpc-close` the probe waits through the next immediate for exactly
one successful close callback and no server error. It checks the source
guard again before reporting success. The probe supplies no listener,
upgrade request, TLS material or peer. A pass would cover idle startup
and close only. The RPC transcript and delivery over a connection still
require separate G1 execution.

The independent `application_imports` input defaults to false. It starts
two fresh processes with separate source guards. The buyer process imports
`api-credit-native-package-entries.js` and then
`x402-official-selected-payment-client.js`. The provider process imports
`x402-official-selected-settlement-server.js`. Importing these modules
evaluates their initializers. The probe checks that the adapter factories
are functions without calling them.

All six static package requests must resolve from their cataloged parents.
The two requests for `@x402/core/client` may share a load. Each caller and
each package target must supply bytes to its role's guard. A failed
`buyer-caller-N` or `provider-caller-N` stage identifies the import in the
order above. The `-exports` suffix identifies an incomplete factory surface
and `-observations` checks guard readiness, resolutions and loads. The other
seven catalog requests are dynamic and outside this static import step.
Offline tests parse the application imports and simulate loader callbacks
with synthetic package bytes. They do not evaluate the callers.

#### Exchange an issued POST across the two package catalogs

The independent `issued_exchange` option is off by default. It
exercises the application adapters on the same full installation checked
above. Two fresh Node processes each use the corresponding catalog with
the probe and [synthetic fixture](../qualification/issued-x402-interop.mjs)
added to its own guard. The production catalogs stay unchanged.

1. `buyer-issued` loads the four package entries and the client adapter.
   It decodes a fixed issued challenge, calls the declared creator once
   and checks the encoded payload against the entire expected object.
   The client must retain no inputs. Only one base64 header followed by
   LF goes to the provider through a pipe.
2. `provider-issued` reads through EOF with an 8,193-byte limit including
   LF. It checks the declared value independently before constructing
   the server. An altered tag must leave the request budget untouched.
   The original POST must return a pending 402. Another POST must fail.
   One continuation succeeds and a second resume must be refused.
   The provider must see one verification, one settlement and one
   observation, with no buyer callback in its history.
3. Both processes must exit successfully. Each checks guard readiness
   after the exchange. Only the provider emits the final success marker.
   The job checks the marker byte for byte and never logs the header.

The buyer preload imports the installed SDK and Noble. The two adapters
use installed x402 core. HTTP fields and facilitator results are declared
locally. No keys, signature generation, network service, database, grant
or CLI startup is part of this option. It cannot establish Linux G1.

#### Check deferred imports through public asset resolution

The `asset_resolution` input is disabled by default.
It starts two fresh processes, each with the corresponding
catalog and the smoke tool's guard. It exercises
[`resolveZenonAsset`](../src/zenon-payment.js) with four explicit inputs
in order. The aliases `ZNN` and `QSR` must each return their fixed public
token identifier. Passing each identifier back to the resolver must produce
the same string via the SDK parser.

| Mode | Required state before the first lookup |
| --- | --- |
| `buyer-assets` | The buyer package entry has already loaded the SDK and both Noble targets through its four static imports. |
| `provider-assets` | None of those three package targets has loaded through the guard. |

At `asset-caller`, the guard must have seen the payment module bytes and
none of its three deferred requests. After the first lookup, both roles
must have resolved all three requests from that module and supplied the
expected target bytes. The buyer can reuse bytes observed during preload.
The guard is checked after every lookup, even if the resolver returns the
expected value. Stages identify the alias or parse step and any subsequent
observation failure, for example `asset-QSR-parse-observations`.

This option evaluates package and application code. The payment module
sets Noble's process-local callback while loading its dependencies. The
probe requests no wallet, key lease, signature, RPC or payment. The seventh
dynamic request belongs to the key owner and remains outside this check.
Offline tests substitute a resolver and loader callbacks. They establish
neither installed SDK behavior nor admission by the actual CLIs.

### Check the installed buyer CLI before supplying a key

The optional `buyer_startup` input defaults to false. The standalone
admission checks stop after registering the hooks. The
[startup probe](../qualification/installed-buyer-startup.py) runs
one ordinary buyer CLI process with its own hooks, without Node flags.
It requires a manual hosted main run. The workflow records the selected
Node executable's digest before installation. The probe checks that
digest and the same source and installed package pins before launch and
again after the expected exit.

Both startup probes check the selected Node file against the Linux
ELF header and host architecture used by the acceptance runner. They
compare the open file with its directory entry across each read and
require the same file identity across the two checks. A preinstalled
toolchain can belong to a different user. The full G1 runner retains
its own ownership requirements. The failure stages distinguish
`RUNTIME_ELF`, `RUNTIME_DIGEST` and `RUNTIME_IDENTITY`.

Each role needs an empty private directory immediately under
`RUNNER_TEMP`. The probe checks it before the package scan and again
before starting the CLI. After the child exits, the directory can contain
the probe's observations. Its device, inode, ownership and permissions
must still match through the final checks. A failure reports
`BUYER_SCRATCH` or `PROVIDER_SCRATCH` without a path. These observations
cannot exclude changes between checks.

The probe uses the acceptance runner's anonymous pipes with a two-byte
public profile (`{}`), empty credential and command pipes, and no expected
reply. The buyer must import the SDK, Noble, x402 and the operator launcher
under its actual package guard before reaching the decoder. Module
initializers run and the launcher can import the SQLite builtin. No
database, credential, service request or provider process is supplied.

Only exit 1 with `API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED`, empty stdout
and an empty result stream matches. The existing diagnostic parser permits
the exact SQLite warning for that child before the marker. A package
refusal, generic bootstrap error, extra output, deadline failure or changed
pin fails the probe. The bootstrap budget is 10 seconds and the process
deadline is 60 seconds. There is no retry. Raw observations stay in a
private runner temporary directory. The public result contains only a
fixed marker or a failure stage.

This checks startup up to profile rejection. It does not exercise the
changed-offer fixture or establish G1 acceptance.

### Check the installed provider CLI before supplying TLS material

The separate `provider_startup` input defaults to false. It selects
the [same launcher](../qualification/installed-buyer-startup.py) with
`--provider` in a fresh private directory. The workflow
checks the same executable, source and package pins before and
after one provider process. The buyer option cannot select this step.

The provider receives only the two public bytes `{}` and EOF. The TLS
and command pipes are empty. The operator must reach the public profile
decoder under its own package hooks. A decoder failure keeps exit 4 and
the held state. Only the following ordered pair on stderr matches,
optionally preceded by the child's exact SQLite warning.

```text
ISSUED_PROVIDER_PUBLIC_PROFILE_DECODE_FAILED
ISSUED_PROVIDER_HELD
```

The result stream and stdout must both be empty. A generic hold, a
package refusal, missing profile bytes or invalid UTF-8 cannot satisfy
the check. A stop, a failed cleanup or lost package readiness suppresses
the additional diagnostic. No input bytes or error text are printed.

`PROVIDER_PACKAGE_STARTUP_DECODE_FAILURE_MATCHED` identifies only the
observed failure stage. It cannot demonstrate valid profile startup,
TLS, physical release or G1 acceptance.

### Optional package test suites

To verify the test imports before an installation, run this command in
Bash with the same Node 24 VM APIs used for the application graphs.
The two brace expansions grant read access to eight individual files.

```bash
node --no-addons --no-experimental-sqlite --experimental-vm-modules --permission \
  --allow-fs-read=src --allow-fs-read=qualification \
  --allow-fs-read=scripts/x402-runtime-dependency-contract.mjs \
  --allow-fs-read=package.json --allow-fs-read=package-lock.json \
  --allow-fs-read=test/official-x402-{client,client-resource-server,http,resource-server}-interop.test.js \
  --allow-fs-read=test/service-credit-zenon-{funding-intake-http-post-v1,funding-post-v1-payer-recovery,intake-to-credit-offline,https-funding-to-service-offline}.test.js \
  qualification/full-package-smoke.mjs --link-sources --suites
```

Without `--suites` the source linker leaves these files unread. With it,
expect two additional static graphs under `suites`. Each row includes
the four test entries and counts shared modules once within that group.

| Group | Modules | Relative requests | Builtin requests | Package requests |
| --- | ---: | ---: | ---: | ---: |
| `official` | 13 | 25 | 23 | 10 |
| `funding` | 73 | 198 | 154 | 4 |

The workflow links both groups before and after installation,
regardless of which tests are selected to run. The first pass uses declared
package exports. The installed pass resolves every package request from its
test file and requires the same target as the package probe. For example,
`funding-import-2-sdk` identifies the second funding suite's SDK lookup.
A different installation under `test/` fails even if it exports the same
names. The `-link-N` stage covers missing named imports, including aliases.
Count the four entries first in receipt order, then their dependencies in
discovery order. A missing expected request stops at `-coverage`.

Neither link pass evaluates a suite. The test runner, child process and
SQLite interfaces use stand-ins. Dynamic test imports, generated modules,
child scripts and runtime values remain outside this check. The separate
runtime export probe checks for callable `Zenon.getChainIdentifier` and
`Zenon.getNetworkID` without invoking either method. The source pass
alone cannot confirm the installed SDK or x402 exports.

The optional `official_interop` input defaults to false. It adds four
official suites with 4, 3, 6 and 4 tests respectively. These use mock
signatures and include loopback HTTP. Each needs an exact success
summary and a zero exit. A disabled selection has no test outcome.

The independent `zenon_funding` input also defaults to false. It selects
the following SDK suites in order, using the same installation that
passed the package checks. Each input enables only its own selection.

| Test file suffix after `test/service-credit-zenon-` | Required passes | Scope |
| --- | ---: | --- |
| `funding-intake-http-post-v1.test.js` | 11 | Listenerless HTTP intake, durable binding and recovery |
| `funding-post-v1-payer-recovery.test.js` | 11 | SQLite reopen, child process interruption and link fixtures |
| `intake-to-credit-offline.test.js` | 1 | A single durable credit and replay across restart |
| `https-funding-to-service-offline.test.js` | 4 | Test certificate generation with OpenSSL, loopback HTTPS and service replay |

Each suite gets a separate Node process and private temporary directory
on the hosted runner. The suites use synthetic keys and signatures.
The job requires successful process exits and checks all four reporter
summaries together. Missing files, reordered results, skipped cases or
incorrect per-file counts fail the step. A later pass cannot replace a
failed suite. The final package check follows all selected suites.

For a failed or missing summary, `funding-suite-N` identifies the first
unverified position in the table. A matching failed summary can also
report `funding-suite-N-case-M` for the first failed top-level test, using
one-based positions. The diagnostic excludes test names and error text.
If the stream ends early, the checker inspects complete summaries in
order and still rejects the group.

Hosted installation, installed code and these optional suites require
separate execution scope. The local DATA tests exercise the reporter
with synthetic summaries. The complete funding group and Linux G1 acceptance
remain open.

### Issued funding POST and installed x402 core

The [offline tests](../test/issued-x402-bridge.test.mjs) exercise the client
and settlement bridges, the issued resource binding and the funding POST
route. They supply declared SDK callback arguments. They check route refusal,
one pending observation ending in success or budget exhaustion, and a
changed header before resuming with the original context. No installed
package, funding intake, signature, network or database is used.

The split case loads the two local application adapters with a
[callback fixture](../qualification/issued-x402-core.fixture.mjs) standing
in for the two x402 core imports. It checks the header in memory with
independent buyer and provider histories. Separate project tests simulate
the two guards and check missing loads and late refusals. These local
checks do not run the hosted process pipeline or load the installed SDK.

The [issued-interop job](../.github/workflows/integration.yml) follows the
offline checks and all four preparation groups. It needs separate authorization
for hosted staging, registry access and installed-package execution.
The [project builder](../qualification/issued-x402-project.mjs)
selects the application imports from the same checked tree and derives an
isolated npm project from the locked core 2.23.0 and Zod 3.25.76 rows.
Installation runs outside the checkout with lifecycle scripts disabled.
The verifier checks the staged sources and 22 cataloged package files.
The Node read list is limited to these selected inputs. After successful
staging, an independent step repeats the byte checks and compares the digest
of the ordered read list, including when the test fails. The checkout check
also runs after an installation or verification failure if the initial tree
check passed. Cancellation can interrupt either check. The job prints its
success marker only after the test and both final checks pass.

The [installed entry](../qualification/issued-x402-installed.mjs)
processes a synthetic issued challenge with the official client and server.
It supplies the issued frame directly because an extra unpaid request
would consume the one server context. A changed tag must be refused before
the original paid request. A pending response permits one observation and
no second first settlement. This uses declared HTTP fields and a local
facilitator. No TLS, real transaction, grant, service delivery, ordinary
installed namespace or G1 acceptance is established.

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
12. The closed selected negative profile described below. It changes existing
    proof-bound DATA without generating a cryptographic signature.
13. A canonical `offerRefusalProfile` with `offerRefusalVersion: 1` and one
    explicit different positive safe-integer `offerVersion`.
14. A pinned [observer fixture](#prepare-the-observer-from-retained-replies) with at most four retained
    synthetic observations and an independently signed attestation for the
    same original. Before funding, preflight derives the initial observer
    state from the provider configuration and transaction, then compares the
    record ID, target binding and SQLite record key with the attestation. It
    verifies the public envelope against the selected authority. Preparation
    repeats the identity check before opening the observer store.
15. The selected RPC transcript and a separate private RPC TLS frame for
    the loopback buyer listener. These files use distinct descriptors.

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

The [provider startup check](ISSUED_PROVIDER_OPERATOR_CLI.md) has the
funding terms and authority profile but no list of requests. It reserves
the closed grant and one successful receipt per purchased unit with the
shortest distinct IDs and one-unit ceilings. For the 100-unit offer,
the [memory test](../test/issued-provider-ledger-admission.test.mjs)
measures the corresponding state limit at 165,112 bytes without the grant
and 168,130 bytes with it. The latter includes 3,018 bytes for the grant
and its nested activation. These figures apply only to that fixture.
The [planner comparison](../qualification/api-credit-linux-provider.behavior.mjs)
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

After pure preflight, the parent first runs the selected public-offer refusal
attempt described below. Its specific marker, exit and EOF barrier must match
before any new payer store can be created.

After the optional retained observation and before RPC startup, one
[payer setup process](../qualification/api-credit-linux-payer-setup.mjs)
receives only the selected public RUN profile and its remaining time.
It creates the absent V6 payer exclusively, checks that it is empty
and closes it. The parent checks the profile digest, device and inode
against the closed file. It checks the file and journal metadata again
before reading the buyer credential and before launching the buyer.
After the buyer closes, the database must retain that device and inode.
The setup uses the startup budget. Neither file checks nor recovery can
initialize a missing payer. An interrupted attempt cannot reuse its files.

The four setup DATA cases use in-memory file and database ports. The
[clean ledger check](../qualification/api-credit-issued-ledger-session.fixture.mjs)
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
[recovery profile prepared before commit](API_CREDIT_FUNDING_INSPECTION.md#prepare-the-grant-query-before-commit).
The payer records OUTCOME_UNKNOWN after the fence. A queued handoff
cannot run. A separate reader finds either the original 100-unit grant
or no grant, using the retained query and the same V6 checkpoint. In
both cases the next day's spending journal refuses a different payment.
A changed transport deadline in custody prevents even the provider read.

Two further runs use the same stops with a declared SETTLED record
and the [provider's local grant read](API_CREDIT_FUNDING_INSPECTION.md#compare-a-local-provider-grant-after-a-lost-funding-reply).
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

The [provider close observation](ISSUED_PROVIDER_OPERATOR_CLI.md)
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

In the [memory test](../test/service-credit-ledger-writes.test.mjs), a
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

The [memory tests](../test/payer-recovery-ownership.test.mjs) cover 100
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
[ownership](../test/payer-recovery-ownership.test.mjs) and
[transaction](../test/payer-transaction-reads.test.mjs) cases model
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

The [transaction tests](../test/payer-transaction-reads.test.mjs) submit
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

The [memory fixture](../qualification/payer-recovery.fixture.mjs) counts
direct calls from the payer store to the custody key validator. The
[transaction test](../test/payer-transaction-reads.test.mjs) checks the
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

The [paired memory cases](../qualification/api-credit-recorded-funding.behavior.mjs)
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

The [checkpoint cases](../qualification/api-credit-paired-checkpoint.cases.mjs)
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

The [funding continuity tests](../test/payer-v6-funding-continuity.test.mjs)
exercise the payer store through in-memory rows. Each open V6 handle
compares the owner epoch, funding revision, status, ambiguity flag and
original payment checkpoint to its last committed view. A funding write
advances this view only after readback and commit. A rolled-back write
preserves the prior view. An unexpected change stops that handle. A new
handle starts from its own validated view and still requires independent
caller pins for checkpoint reads.

The [custody history tests](../test/payer-v6-custody-history.test.mjs)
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

The [submission tests](../test/payer-v6-submission.test.mjs) cover the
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

The [replay test](../test/payer-transaction-reads.test.mjs) starts with a
declared funding record and checkpoint. It builds 100 distinct requests
through the owner, checks the full history after closing the writer,
rejects a changed cost limit and reads the first response without another
submission. It checks the child close separately. When the Node test
runner adds tracking symbols to the close promise, the wrapper reports
`CLOSE_UNKNOWN`. An uninstrumented close must resolve without a hold.
Memory ports cannot establish physical durability, provider delivery,
debit count or recovery after process restart.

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

The [memory test](../qualification/api-credit-linux-signer.behavior.mjs)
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

The [receipt cases](../qualification/original-funding-receipt.behavior.mjs)
exercise the funding lifecycle with a declared client, wallet and memory
journal. They include a delayed matching receipt, a read from a new journal
owner and a check that neither handoff nor service ran after rollback.

The [admission cases](../qualification/original-funding-spending-admission.cases.mjs)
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
inputs](API_CREDIT_FUNDING_INSPECTION.md#prepare-both-recovery-inputs-before-commit)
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

### Reopen all 100 originals in one reader

The parent derives one [recorded history](API_CREDIT_RECORDED_SERVICE_RESULTS.md)
envelope from the pinned first recovery profile and the 100 original
service commands. It preserves the payment, grant and store selection.
It checks the first ID and proof against the independent profile, excludes
the exact replay and refuses duplicate IDs. Both candidate checking and
execution bound every reconstructed profile and both history lines before
the first process starts. Each line allows 262,144 bytes plus LF.

After the first stopped ledger probe confirms the digest of the ordered
buyer receipts, the parent fills both receipt fields of each expected
result. It passes one input line and EOF to a single fresh process using
`--recorded-history-fd` and `--output-fd`. No wallet credential or service
command is passed. The entire ordered output array must match byte for byte,
including the final LF. A changed last receipt, truncated array or trailing
byte prevents a successful result. The child must also close and exit
cleanly before the second ledger probe.

For 100 originals the reader starts read 65 at least 1,000 ms after
read 36 finishes. Reads 37 through 64 use part of that interval. The
[admission calculation](API_CREDIT_RECORDED_SERVICE_RESULTS.md#inspect-several-originals-for-one-grant)
still counts every position, including missing originals. The owner
requests an initial delay of 1 to 1,001 ms. If the clock advanced and
the alarm woke up to 5 ms early, it can request the remaining interval
once, rounded up to the next millisecond. The original deadline and
read 36 completion time still apply. Scheduling can take longer.

For clean and retained funding runs, keep `bootstrapMs` above 1,001 and
allow enough time for the maximum requested delay, reads and both closes.
The outer deadline still reserves the full delay as well as the funding
allowance and buyer service pause. Historical reads need no live funding
window. Handoff refusal does not launch this reader.

For every completed provider lookup, including a request miss, the owner
checks the dispatch status against the presence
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
earlier result. Service authority and chain inclusion remain unverified.
The two stores still have separate read transactions.

The [paired checkpoint cases](../qualification/api-credit-paired-checkpoint.cases.mjs)
supply individually stable payer records with the same payment bytes and
different funding revisions. The second provider query must never start.
This also holds when the second response is missing, a local original is
absent between hits or the provider refused the first lookup. The fixtures
vary declared local reads. They do not establish that a physical V6 store
returns inconsistent rows.

The [paired history suite](../qualification/api-credit-recorded-funding.behavior.mjs)
includes 16 [funding history comparisons](API_CREDIT_FUNDING_INSPECTION.md#compare-a-retained-purchase-with-both-histories)
over declared snapshot and grant-query ports. These cases retain uncertain
payer status, expired or revoked balances and absent records. Even matching
query digests cannot override the amount in the original payment.
The V3 cases vary the spending network, asset, payee and payment limit.
They check that a conflicting selection reaches neither the first guard
nor the file opener and that an exact or higher limit permits inspection.
The purchase comparison also reconstructs the expected grant ID. The
DP and non-DP handoff cases alter the reported activation or change
both the requested and returned grant IDs. In either case the query
closes once and the buyer stays held without entering the service client.
The memory ports supply these observations. They provide no independent
evidence of activation on the network.

Nine [service history comparisons](API_CREDIT_FUNDING_INSPECTION.md#compare-service-results-for-one-recorded-grant)
exercise a selection of up to 100 requests against the original purchase,
grant balances and individual inspection results. These cases use declared
outputs, including an issued one-unit profile and unequal snapshot counts.

The stopped reader counts requests under the selected grant at open.
The [balance checks](API_CREDIT_RECORDED_SERVICE_RESULTS.md#inspect-several-originals-for-one-grant)
require exact consumption and reservations once the selection covers
that count. After 99 one-unit successes, a released final request leaves
one unit available. An uncertain final request keeps that unit held.

The [single-result cases](../qualification/api-credit-single-recovery-charge.cases.mjs)
exercise the same charge checks as the batch reader. A selected two-unit
charge fits six consumed units but cannot fit one. The owner also refuses
a cache-only hit when the grant counters do not add up. Substituting the
execution ID of another request on the same grant withholds the output
both with and without a local response. The mismatches are introduced
between reads on memory ports. These cases do not modify stored records.

The seven service cases run both stores over memory ports. The suite writes originals, intents and any
observed responses through the V6 payer store before opening the read-only
client. The provider reads the receipt and funding on one handle.
The suite retrieves a matching result, a result without a local response
and the first result after 100 requests have consumed the grant. It also
retains 100 intents and only the first 99 responses. The last result comes
from the provider cache alone and still requires client reconciliation.
In both full-grant cases, a second inspection now reads all 100 results
through one new read-only payer and one new read-only provider over memory
ports. The selected result must also match the earlier single query. The
provider trace contains one opening snapshot, 100 original reads and 100
funding reads. Every result in the comparison comes from this inspection.
Both stores remain unchanged.

The [memory fixture](../qualification/api-credit-history-payment.fixture.mjs)
counts calls from the inspection owner and its funding check separately
from store and profile validation. Before opening either store, the owner
restores the checkpoint once, decodes both headers and recomputes the
UserSend hash once. This also applies when every request is missing. In
that case it does not query the provider or derive grant terms.
With 100 originals and a lost last response, it derives the
funding target once, validates one grant snapshot, checks 100 dispatch
intents and reads funding 100 times. On the first hit the owner uses
the ledger model to recompute the activation and grant IDs and check
the payment intent. Changing the settlement reference, inclusion digest
or payment intent on that read withholds the whole history. Even a valid
activation for the same transaction cannot replace the original under
the retained grant ID. The single-result and history cases also rebuild
the entire grant and its receipts with a different source settlement ID.
The reader derives the expected ID from the original payment and authority
and refuses these records on the first hit. The provider restart cases
use IDs derived from a different transaction or a different authority
digest in all three restoration modes. These checks establish record
consistency only. They do not verify inclusion on the network.

Reuse ends when the inspection closes. A later hit must match
the first frozen grant and offer at the same revision, including lifecycle,
activation and confirmation policy. Each original still needs its own
receipt, balance and payment checks. A mismatch on the second read
withholds the entire result and prevents a third read. These counts
measure calls over memory ports and establish no native latency bound.

Both full grants use `execution-receipt-unit-v1` from the purchase onward.
The execution contract supplies a distinct ID for each of the 100 requests.
The test independently derives all 100 expected receipts. It reads the
funding checkpoint from the populated V6 store and queries the reconstructed
provider model for the purchased grant. Both comparisons report
`EQUAL_COUNTS` with 100 consumed units, zero held and zero available.
The missing response still has no buyer receipt to compare. This count
does not establish delivery or an atomic snapshot across stores.

Both full histories pass through the [recorded history command coordinator](API_CREDIT_RECORDED_SERVICE_RESULTS.md#inspect-several-originals-for-one-grant)
and line channel on memory streams. The offline report must match the
report from individual result lines. Six checks cover descriptor selection,
profile rejection, EOF, response order and shape, stop before output and
comparison framing. The Linux process harness expects one output line with
all 100 recovered results and separate stopped-ledger observations. The
memory tests do not exercise native FIFO adoption.

Four charge checks cover repeated execution IDs, a mismatched issued
receipt, multi-unit costs and inconsistent balances. A partial selection
can account for fewer units than the grant has consumed. The owner refuses
the entire selection if a later charge exceeds the recorded consumption.

The [interruption cases](../qualification/api-credit-recorded-funding.behavior.mjs)
use memory ports for files and transactions. They seed a successful prefix
and prepare the final request through the store. Reopening the writer and
running recovery releases a prepared request. After the dispatch fence,
recovery instead keeps the charge held. A second recovery and exact
preparation replay leave the recovered envelope unchanged. The reader
also checks pending requests before recovery and refuses a shortfall in
held units even when the total balance is conserved.

The issued case starts with 99 recorded successes. After a fenced
interruption the reader must return all 99 original receipts in order,
one uncertain outcome and no authority to dispatch. The grant retains
one held unit and 99 consumed units. This is a same-process fixture.
It supplies no evidence of process death, physical durability or delivery.

Six additional checks cover selection before opening, order and absence,
a provider revision change, a later funding mismatch, expiry and uncertain
close. The [history owner](API_CREDIT_RECORDED_SERVICE_RESULTS.md#inspect-several-originals-for-one-grant)
withholds the list on a failed read or close. Separate single-result cases
cover an amount mismatch and a disappearing payer response. The offline driver runs
the suite with Node's SQLite support disabled. Grant activation, proof
verification and transport remain declared. No physical store is opened.

Four more cases exercise capture before module loading, the fixed V6 reader
across the 64-start admission window, expiry while waiting and a reader
that becomes unavailable on the last original. In the fixed-reader case,
100 malformed inputs each return `UNAUTHORIZED` without a signature check.
The same two stores stay open through the pause. The first result matches
a separate single inspection. These memory cases do not establish
physical reopen or verify real proofs.

The [pacing checks](../qualification/api-credit-history-pacing.cases.mjs)
use a declared monotonic clock with the in-memory stores. They check
selections of 64, 65 and 100 originals, including a stop after a slow
first batch, a short wake followed by the exact boundary, and a stop
during the second wait. A stalled or regressing clock, an excessive
shortfall or a second early wake closes the pair before read 65.

Normal process exit is observed; no interruption or hardware durability claim
is made. A second fixed ledger-probe process must return the identical complete
provider, payer, spending and signer observations after recovery.

After both owners report close, the parent records the device, inode and
stable metadata of the five original SQLite files and any rollback journals.
Those observations must match immediately before and after keyless recovery
and after the second ledger probe. WAL and SHM files are outside the selected
DELETE journal profile. The parent opens no database for these observations.
Since versions 31 and 32 the clean and retained results include
`recoveryResultsMatched` (100) and `recoveryOutputPin` (byte length and
SHA-256 of the matched array including LF). One matched output line covers
all 100 results. Versions 29 and 30 selected only the first request.
Metadata at these boundaries cannot prove continuous file identity or crash durability.

### Model restoration during execution fencing

A normal fence records that execution may have started. It leaves the
request and held units unchanged. Under the same immediate transaction the
writer rereads the full row and checks its fingerprint against the last
committed view. If the canonical ledger range is known and the fingerprint
matches, the writer reads the ledger from those bytes and checks every
execution link and result commitment before consulting the clock. It can
then change the execution phase without rebuilding the service model.

A changed row or missing range requires the normal full validation. A clock
regression or elapsed deadline requires a model to release the reservation.
The writer restores it from that transaction's ledger and validates the
changed result. The conditional update still compares the prior envelope.
An update miss or rollback leaves the last committed view in place.

The [100-call memory test](../test/service-credit-ledger-writes.test.mjs)
uses one grant and 100 different result codes. A separate counter on Node
24.22.3 measured calls to `InMemoryServiceCreditModel.fromState` and the
number of request rows passed to it across those calls. The measurement
excludes initialization, replay and reopen.

| Phase | Model restores before / after | Request rows before / after |
| --- | ---: | ---: |
| Preparation | 200 / 200 | 10,000 / 10,000 |
| Execution fence | 100 / 0 | 5,050 / 0 |
| Completion | 200 / 200 | 10,100 / 10,100 |

[The previous code](https://github.com/edgepillar/zenon-x402-poc/commit/6d4d417d8b6342f535c760670d79c93f3cd29279)
and the revised code produced the same 300 envelope writes. The SHA-256 of
the concatenated binary SHA-256 digests of those envelopes, in write order,
was `7cab0c0b1cb06d9d3cb3a1e77f9d648308594f02f155244868f31acba267447d`.
Both historical runs reached revision 301 with 15,050 result hashes, 300 clock calls and
100 pricing calls. Both returned an unchanged replay of request 1 and
reopened the same snapshot through memory ports. The store still parses
the ledger and rewrites the whole row. These counts do not measure SQLite
latency, physical I/O or process restart.

### Revalidating a proposed ledger write

During preparation and completion, the store restores the current model
and checks the proposed state by restoring it again. A row produced by
the first restore is deeply frozen. If the proposed state contains that
exact row, the second restore copies it and its result into the new model
without inspecting the same fields again. A weak set tracks the restored
objects without retaining them. New rows, transitions, external copies
and parsed data require full field checks. Every restore checks ordering,
grant links, charge digests, outstanding holds and balances.

In the same 100-request memory fixture on Node 24.22.3, a counter on
`Reflect.ownKeys` inside `InMemoryServiceCreditModel.fromState` measured
field inspections on stored request and result objects. The comparison
starts after initialization and ends at completion of request 100.

| Field inspections | [Before](https://github.com/edgepillar/zenon-x402-poc/commit/c600abba94715fd8eee53e8586067be1a6c7b2c2) | After |
| --- | ---: | ---: |
| Request rows in preparation | 10,000 | 5,050 |
| Request rows in completion | 10,100 | 5,150 |
| Cached results in preparation | 9,900 | 4,950 |
| Cached results in completion | 10,000 | 5,050 |

Both versions inspected all 10,000 request rows from fresh reads and
performed 400 model restorations. The digest of the 300 writes matched
the [fence comparison](#model-restoration-during-execution-fencing).
These counters do not measure elapsed time or physical storage costs.

### Repeated charge terms during restore

A V1 charge digest covers the grant, offer, request terms and price.
The request ID is checked separately for ordering and replay. During
each restore the model compares the validated scalar fields of adjacent
rows. It builds a digest input for the first row and whenever the terms
change. Each row must still carry the computed digest. Nothing is
reused across restores.

A local counter on Node 24.22.3 recorded calls to `requestDigestInput`
and charge hashes inside `fromState` for the [100-call memory
fixture](../test/service-credit-ledger-writes.test.mjs). Both workloads
used distinct request IDs. The second replaced the empty body digest
with SHA-256 of the UTF-8 string `body-<id>` for IDs 1 through 100.

| Workload | Inputs [before](https://github.com/edgepillar/zenon-x402-poc/commit/5aee370ef7d04ac4ce98a14e2367256dc290e935) | Inputs after | Charge hashes in each version |
| --- | ---: | ---: | ---: |
| Identical terms, preparation | 10,000 | 199 | 199 |
| Identical terms, completion | 10,100 | 200 | 200 |
| Distinct body digests, both phases | 20,100 | 20,100 | 20,100 |

Each workload restored the model 400 times and wrote 300 envelopes
totaling 25,530,440 logical bytes. Within each workload the ordered
write digest matched across revisions. The identical terms produced the
[fence comparison](#model-restoration-during-execution-fencing) digest.
The distinct bodies produced
`3a6fc10d75e79eb2c50fb95f2f4fa89f5a11f0103ca453c47426ff62bd36e4c8`.
These counters measure input construction. They do not measure heap
allocation, elapsed time or physical SQLite traffic.

### Compare process costs and file sizes

Since versions 29 and 30 the private clean and retained funding results
report buyer and recovery costs separately. Compare reader costs only for
the same recovery workload. Versions 27 and 28 contain
only the provider counters and file sizes. Versions 24 and 25 and the
handoff refusal results lack these measurements.

Each row uses the change in [cumulative child usage](https://man7.org/linux/man-pages/man2/getrusage.2.html)
across the specified wait. The counters describe the child's whole lifetime.
Only one child may be reaped between each pair of samples for this attribution
to hold. The parent waits for children in the following order.

| Result field | Measurement boundary |
| --- | --- |
| `buyerWaitUsage` | After observer preparation and the complete buyer exchange, around the buyer wait. The provider and RPC fixture are still running. |
| `providerWaitUsage` | After the buyer and service refusal probe have exited, around provider close and wait. The RPC wait follows the second sample. |
| `recoveryWaitUsage` | Around the keyless recovery wait, between the two stopped ledger probes. Neither probe is included. |

The buyer and recovery process reports also contain `waitUsage` after
a normal wait returns. A missing sample or decreasing counter gives
`null` for that process alone. An unfinished wait has no such field.
Always check exit and protocol status separately. The runner deducts
sampling time from the same execution deadline.

Compare `userCpuUs` and `systemCpuUs` in microseconds with the elapsed
times below. The buyer's elapsed time includes the required pause and
waiting for provider replies. Its CPU counters cover its own startup,
funding, service work and shutdown. Keep `ru_inblock` and `ru_oublock`
as raw counters. They cannot isolate SQLite or measure device bytes.

`recoveryFileBytes` lists `payer`, `spending`, `service`, `intake`
and `observer`. For each role, `database` and `rollbackJournal`
contain decimal file lengths from the same closed file observations
checked across recovery. An absent journal is `null`. An empty journal
is `"0"`. These are final logical lengths. They omit temporary peak
usage, allocated blocks and the sequence of full ledger replacements.

Use the existing elapsed times to investigate slow runs. A file size or
CPU measurement alone cannot establish latency, throughput or release.

### Read individual process times

The private process reports use the parent's monotonic clock and
round durations to microseconds. Both launch intervals start just
before process creation, after source and runtime checks.

- `launchToReadyUs` in the RPC and provider reports ends when the
  expected ready or listening reply matches and the child is still
  running. The provider's separate `activationUs` starts when the
  parent queues activation and ends after the complete reply and
  liveness checks. It excludes observer preparation.
- `launchToExitUs` in the probe, offer refusal, journal, buyer and
  recovery reports ends when the normal protocol wait returns. It
  covers parent scheduling, pipe traffic and waits such as the
  mandatory pause in the clean buyer run. It excludes later result checks and
  cleanup. An observed exit can still be late or unsuccessful.

Missing fields mean the corresponding observation was unavailable.
Read each duration alongside the process status and exit evidence.
These intervals overlap the run phases below. Do not sum them or
attribute the whole interval to SDK loading or SQLite.

### Locate startup costs

The private result includes `startupTimingUs` for the clean run (version 36),
retained funding run (37) and handoff refusal (38). The parent measures
the following steps in order. Each step starts where the preceding one ends.

| Step | Last observation in the step |
| --- | --- |
| `preflight` | Preflight checks and any refusal transcript selection, including output setup since the deadline began |
| `offerRefusal` | Public offer refusal and exit |
| `retainedFunding` | Optional retained observation matched and its reservation released |
| `payerSetup` | Empty payer receipt matched |
| `rpcFixture` | RPC readiness matched |
| `journalSetup` | Journal setup exit matched |
| `providerStart` | Provider listening and parent TLS buffer cleared |
| `buyerAdmission` | Last payer identity check before the buyer exchange |

Each step has a `total` in microseconds. Their sum equals `runTimingUs.startup`.
After preflight, `pinCheck` measures the portion of each step spent
rechecking the source, dependencies and Node binary. Subtract it once to
compare the remaining costs. These include input preparation, scheduling
and parent checks. The initial checks before the deadline and the buyer
launch itself fall outside this breakdown. No step skips a recheck.

### Read the total run time

Clean and retained funding results include `runTimingUs` in `result.private.json`. Older
versions 15 and 19 lack this measurement. The seven durations cover the
parent's single execution budget from the start of the deadline through
the last successful comparison of the ledgers and file identities.

| Interval | Includes |
| --- | --- |
| `startup` | Output reservation, preflight, public offer refusal, optional retained observation, empty payer setup and startup through buyer admission |
| `buyerExchange` | Buyer launch through exit and receipt checks, including activation, both batches, pause and replay |
| `serviceRefusals` | Selection checks, three refusal observations and their validation |
| `providerAndRpcClose` | Provider and RPC shutdown, disposal and provider exit checks |
| `ledgerBefore` | Initial file observations, first ledger probe and receipt comparison |
| `recovery` | Keyless recovery, source and file identity checks |
| `ledgerAfter` | Second ledger probe and final comparisons |

The runner rounds cumulative monotonic offsets to microseconds before
subtracting them. The durations sum to `total`. Adding `remaining` gives
the selected `totalMs` multiplied by 1,000. The buyer's service intervals
are already part of `buyerExchange`. Setup before the deadline starts and
writing the final result are outside the measurement. The final comparison
must finish strictly before the unrounded deadline. A late comparison
produces no result. The existing per-process reports can still record
partial progress.

An accepted native fixture and release evidence remain prerequisites.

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

## Reading the stopped provider ledger

The stopped provider reader keeps the immutable ledger and execution history
validated on open. Each projection still checks file identity, connection
settings, schema and integrity and reads the full bounded row in a new
transaction. The SHA-256 of the returned text must match the opening text,
including the checksum field. A mismatch rolls back the read and quarantines
the handle even if the revision number is unchanged. Closing the handle
drops the view. Writable connections continue to read the current revision.

Before the first grant lookup, each stopped probe compares the full offer,
including its resource binding, with the independent purchase selection.
It derives the expected Zenon settlement from the selected authority
profile and the original query transaction bound to the payer checkpoint.
The grant and activation must both name that settlement. The verifier
version, network, chain and confirmation policy must also match the
purchase. A conflict closes the known reader once and withholds both
the provider observation and permission to inspect the payer history.
These checks establish consistency only. They cannot prove inclusion.

The stopped reader indexes grants by transaction and activations by ID.
The original funding query compares the full identity before returning a grant.
It searches sorted offers by ID and numeric version and requests by grant
and request ID. On both read-only and writable handles, a successful
request linked to an issued receipt must pass the same receipt check
whether read by key or together with its execution.

The funding snapshot pairs an exact payment hash and grant ID with the
offer version from the same revision. It reports historical terms only.
It cannot renew credit or confirm delivery.

## Plan the clean grant before preparing service requests

Use the four reviewed inputs below to predict the grant ID before choosing
the handoff, recovery record and 100 service originals. This offline mode
uses a disposable in-memory model. It requires no service proofs, payment
bytes, credential or attestation. Keep the selection and result private.

Grant planning, request planning and RPC fixture preparation all require
`CREATE_NEW` for the buyer's spending file. The later inspection profile
uses `OPEN_EXISTING` for that same file.

```sh
node --no-addons --no-experimental-sqlite --permission --allow-fs-read=src --allow-fs-read=qualification \
  qualification/api-credit-linux-acceptance-preflight.mjs --plan-clean-grant \
  < "$SPV_TASK_SCRATCH/grant-selection.private.json"
```

Supply a canonical JSON object with exactly four string fields.

| Field | Reviewed input |
| --- | --- |
| `runProfile` | The same V3 loopback buyer profile used for preparation |
| `providerProfile` | The matching V3 FRESH provider with JOURNAL_ONLY |
| `originalFunding` | The canonical original funding identity from the [reviewed grant lookup](#prepare-the-unsigned-grant-lookup), without the proof |
| `inclusion` | The same canonical transaction hash, Momentum height and Momentum hash object used in RPC preparation |

The grant, original request and RPC planners check storage compatibility
before the recovery profile is available. Choose the same direct parent
directory for the payer and service ledger files. Keep the names distinct
from each other and from the other file's SQLite journal, WAL and SHM
names. The recovery reader limits the provider ledger to a busy timeout
of 5,000 ms, a state limit of 1,048,576 bytes and 1,024 requests. The
planners reject larger settings even if the provider could accept them
alone. These checks use only declared values. The full recovery decoder
and managed file checks remain required.

The compact planners and full provider preflight also compare the five
database paths, their SQLite sidecars and the provider journal directory.
A planned file or directory cannot double as a required parent. The payer,
intake and selected observer each reserve every sibling beginning with
their filename followed by a hyphen. Give spending its own directory.
Both spending and observer directories must start empty, so neither can
contain another required directory. The runner checks the actual disk
layout, ownership, permissions and device before launch.

Before a setup profile exists, the planners check the journal with the
spending device and the shortest valid budget field. This rejects invalid
directory names and file limits above 4 MiB. The full preflight still
checks the supplied setup profile with its actual operation budget.

The three compact planners also check the provider's two commands and
three replies before returning a selection. They count line feeds in the
input and output totals and exclude them from the longest line. The
transaction hash, observer record key and grant ID have fixed widths.

Grant and request planning return raw counts in `providerHeaderBytes`.
The provider applies `maxHeaderBytes` to one request at a time.
Counts include Host, Connection, Content-Length,
the route-specific fields, separators and the final blank line. The
grant lookup needs five headers. Funding and service each use four.

| Field | Scope |
| --- | --- |
| `fundingMinimum` | The selected resource and requirement, the fixed fields of the funding payload and one digit for each height, fused plasma and difficulty. The payment header uses padded base64. |
| `grantLookupMinimum` | The original funding query and its authorization, each using the shortest request ID. The proof includes the scoped grant ID and the encoded widths of the public key and signature. |
| `largestService` | Request plan only. The largest projected service header set across all 100 request IDs, cost ceilings and exact replay. |

The FRESH provider checks the funding and grant lookup minimums before
taking TLS material. The compact planner uses the same bounds and compares
the lookup size against the supplied original funding identity.
The planner rejects a limit below any applicable value. RPC preparation
still measures the actual funding and lookup headers. For example, the
DATA fixture needs at least 2,167 bytes for funding and 1,858 for lookup.
The retained funding header set takes 2,175 bytes, so setting the limit
to exactly 2,167 passes the plan and fails RPC preparation.

The same limit must also exceed the sum of the request target, field
names and values. [Node 24.19.0](https://github.com/nodejs/node/blob/v24.19.0/src/node_http_parser.cc#L324-L379)
counts those bytes and [rejects equality](https://github.com/nodejs/node/blob/v24.19.0/src/node_http_parser.cc#L971-L978).
For these canonical frames, subtract four separator bytes per field and
two bytes for the blank line from the raw count, then add the target
length and one byte. Use the larger of this value and the raw count.
This adds 20 bytes for lookup, nine for service and zero for funding.
With a 128-character lookup ID and fixed-width proof placeholders, the
DATA fixture needs 2,217 bytes even though the raw count is 2,197.
The preflight checks both budgets without opening a connection.

The grant, request, RPC and combined preparations require three distinct
unprivileged loopback ports for buyer reads, provider reads and HTTPS.
They require at least 109 request starts and 109 connection starts,
including the three probes. At the start and end of grant projection the
purchase must have strictly more time left than the funding deadline plus
the 1050 ms service pause. This is a minimum. The runner checks the clock
again and accounts for attestation age and any retained observer allowance.

A `CLEAN_GRANT_PROJECTED` response supplies `predictedGrantId` for independent
comparison and the two `providerHeaderBytes` minimums.
The projection uses the purchase terms, the declared position and the
policy threshold. It checks the local clock and reads back the grant by
the complete original funding identity. It cannot establish that the
transaction was included, the threshold was reached or a grant was issued.
Any change of position requires a new comparison. Keep the original inputs
unchanged. Never substitute a projected value into a signed request.

## Plan the 100 original service requests

The [task planner](#plan-service-requests-from-the-task-templates) builds
the grant and request selections together from version-3 templates.
It supports both numbered requests with a common ceiling and an ordered
list of 100 individual IDs and ceilings. Use the individual planner below
to project requests directly from an existing grant selection.

Before collecting the service proofs, check the selected grant, request
order and provider capacity together. This optional step runs the same
in-memory execution and storage projection used by combined preparation.
The FRESH V3 startup check counts only the shortest possible request and
execution rows for 100 distinct IDs, plus the selected offer and execution
configuration. This planner includes the actual grant, the selected request
widths and full-width clocks. It also measures the larger revoked grant
in the disposable model. The clean run keeps its active grant. The store
reserves room for the receipt and a later expiry or revocation before
dispatch, including after a change of limits on reopen. These checks
concern the encoded state limits.

```sh
node --no-addons --no-experimental-sqlite --permission --allow-fs-read=src --allow-fs-read=qualification \
  qualification/api-credit-linux-acceptance-preflight.mjs --plan-clean-requests \
  < "$SPV_TASK_SCRATCH/request-selection.private.json"
```

Keep the four grant selection strings and add a fifth string, `requestPlan`.
Its value is canonical JSON of at most 32,768 bytes containing only
`selectedGrantId` and `originals`. Select the grant independently. Supply
exactly 100 ordered entries, each with a distinct `requestId` and an explicit
positive safe integer `maxCostUnits`. The receipt product charges one unit
per original. The ceiling does not set the price.

A `CLEAN_REQUESTS_PLANNED` result contains `predictedGrantId`,
`minimumProviderStateBytes`, the three `providerHeaderBytes` counts and
an ordered `originalRequests` array. Each
string is the exact bodyless POST request descriptor for the corresponding
`originalRequestJson`. Preserve the field order inside each string. Sorting
the nested keys changes the wire bytes. Do not append replay or close here.

The result also reports `buyerServiceBytes` for 100 originals, one exact
replay and close. The `input` and `output` totals include line feeds.
`longestLine` excludes the line feed. Close has no reply. The planner
counts the encoded widths of a 32-byte public key and a 64-byte signature
without creating either. Use the full channel planner below to include
the four funding commands and replies once they are available.

A grant mismatch, insufficient provider state capacity or a buyer channel
that cannot fit the service frames and the [minimum funding exchanges](API_CREDIT_OPERATOR_CLI.md#operator-command-byte-budgets)
produces no requests. The service totals omit those funding exchanges.
The complete transcript still checks the funding
frames and actual proof headers. This step accepts no proofs or credentials.
It cannot issue a grant, authorize service or measure physical storage.

### Generate the four funding exchanges from the request plan

Keep the buyer's independent commit pins and the original payment
separate. Start with the five canonical JSON strings from
`--plan-clean-requests` and add `originalPayment`. Supply either the two
command inputs below or [one funding plan](#derive-the-prepare-and-commit-inputs).

| Field | Selected contents |
| --- | --- |
| `runProfile`, `providerProfile` | Original buyer and provider profiles |
| `originalFunding`, `inclusion`, `requestPlan` | Original funding identity, independent inclusion and 100 ordered request IDs and ceilings for the selected grant |
| `prepareInput` | Complete input to the first command |
| `commitInput` | Independently reviewed `expectedPins` and the exact `originalGrantQueryProfile` string |
| `originalPayment` | Selected `resourceUrl`, `serializedCheckpoint` and `expectedPins`. For a fresh synthetic candidate, [assemble these from the retained blocks](#assemble-the-synthetic-original-payment) |

Use a canonical JSON object with only those strings. Keep the input and
all output in the private task. Require exit zero and a complete result.

```sh
node --no-addons --no-experimental-sqlite --permission --allow-fs-read=src --allow-fs-read=qualification \
  qualification/api-credit-linux-acceptance-preflight.mjs --prepare-funding-frames \
  < "$REVIEWED_FUNDING_INPUT"
```

The `FUNDING_FRAMES_PREPARED` result includes the full channel projection
and four LF-terminated commands and replies. Review the request order and
channel limits before collecting the separate service headers. The reply
templates include an expected `BOUND` state. No transaction is submitted,
no service is invoked and no grant is issued.

### Derive the prepare and commit inputs

Use `fundingPlan` in place of both `prepareInput` and `commitInput` for a
clean non-DP purchase. This works in the funding frame command, clean
bundle and task channel. Supply one canonical JSON string without a final
LF, at most 262,144 UTF-8 bytes. Keep this selection private. It carries
an existing proof. The builder accepts only the following fields.

| Field | Reviewed value |
| --- | --- |
| `version` | Integer 1 |
| `originalRequest` | Exact `requestId`, `contextId`, `contextBase64` and `requestBodyBase64` for the original funding POST |
| `compiledSporkIds`, `policy`, `runtimeContextDigest` | The selected unsigned read context, including the non-DP fused resource policy |
| `expectedPins` | Independently selected commit binding and digests. The caller must supply them even though the original payment also contains pins |
| `query` | Grant lookup `requestId` and its existing `proof`. [Prepare the lookup](#prepare-the-unsigned-grant-lookup) before obtaining the proof |
| `transport` | Lookup `handshakeDeadlineMs`, `requestDeadlineMs` and `closeGraceMs` |

For example, the owner can use the preparation module's canonical encoder.

```python
funding_plan = dict(
    version=1, originalRequest=original_request, compiledSporkIds=spork_ids,
    policy=read_policy, runtimeContextDigest=runtime_digest, expectedPins=reviewed_pins,
    query=dict(requestId=lookup_id, proof=lookup_proof), transport=lookup_deadlines,
)
channel_input = dict(fundingPlan=candidate["encode"](funding_plan)[:-1].decode(),
                     originalPayment=original_payment_json, rpcCycle=rpc_cycle_json)
```

The builder decodes the buyer's exact payment header and requires one
accepted requirement. It reuses the selected resource URL, payer and
public CA, and computes the lookup body digest with the original grant
query codec. The original checkpoint text stays intact. The ordinary
buyer checks still compare the independent pins, request and context,
lookup profile, purchase and channel limits. The planner creates no
signature and cannot authenticate the supplied proof.

Supplying a second command source, an explicit query digest or a CA in
`transport` fails. Review a new channel plan whenever the input changes,
even when the complete emitted command and reply bytes are identical.

### Size the full buyer channel before collecting service proofs

When the four reviewed funding command and reply pairs are available,
add `fundingCommands` and `fundingReplies` to the five strings used by
`--plan-clean-requests`. Use the LF-terminated funding frames described
below. The commit frame contains the existing grant lookup proof.
Keep this input private. Do not supply a credential or service proof.

```sh
node --no-addons --no-experimental-sqlite --permission --allow-fs-read=src --allow-fs-read=qualification \
  qualification/api-credit-linux-acceptance-preflight.mjs --plan-clean-channel \
  < "$SPV_TASK_SCRATCH/channel-selection.private.json"
```

A `CLEAN_CHANNEL_PLANNED` result adds `buyerChannelBytes` to the request
plan. Its input covers 106 commands and its output covers 105 replies.
Both totals include LF. The longest line across both directions excludes
LF. The planner checks the original funding identity, transaction hash
and selected grant together. Funding command IDs must leave the generated
service, replay and close IDs available.

Before calling the preparer, the purchased-credit buyer compares the payer
with the selected holder. Before returning candidate pins, it restores
the proposed checkpoint and checks the funding origin, request and context
IDs, original body and context bytes, and challenge and payment headers.
It recomputes the UserSend hash from the encoded transaction and compares
the full block fields with the packet. It checks the payer, recipient,
asset, amount, chain and intent bytes against the original selection.
A matching block hash alone cannot establish that the transfer matches
the offer. The signature must agree across both copies and remains
unauthenticated. These checks do not establish valid work or chain state.

A mismatch after preparation holds the buyer before it can return
candidate pins, retain a grant query or submit funding. The command
session reads only the prepare command and writes no reply. Commit
still needs independently supplied pins for a matching candidate.

The prepare, commit and BOUND replies must carry the same
`transactionHash` as the independently pinned checkpoint. A local
commit with `publication` set to `NOT_PERFORMED` still needs that hash.
The handoff reply carries no transaction hash.

The fixed buyer also checks capacity when it receives the prepare
command. In the operator memory fixture, a 4,096-byte line limit accepts
the 3,410-byte input but cannot fit the 5,486-byte reply. These sizes
exclude LF. The session stops before reserving spending. The check
uses a lower bound and cannot guarantee that a complete query will fit.
Use the full channel plan when the exact frames are available.

For example, the fixed DATA selection projects 59,270 service reply
bytes. Its four funding replies add 6,357 bytes, including the 299-byte
commit reply. A 65,536-byte output limit can therefore pass request
planning and still fall 91 bytes short of the required 65,627 bytes.
The channel planner rejects that selection before returning any requests.

Here `providerHeaderBytes.funding` and `providerHeaderBytes.grantLookup`
use the supplied checkpoint and query in place of the earlier minimums.
The service portion still projects fixed-width proofs. The planner does
not verify signatures. Check the final transcript with its actual proofs
and the independently reviewed recovery selection before use.

## Prepare the buyer transcript

After four funding commands the clean transcript contains 100 distinct
`submitService` commands, one `replayService` for the first input and
one close. Both operation names have the same byte length. The command
and reply hashes change. Regenerate the transcript and pins for a new
candidate. Retain older inputs and evidence with their original revision.
The Python history plan and Node preflight refuse a dispatch-capable
command in the replay position even when the expected reply claims a hit.

The preparation flag assembles declared data only. It does not load a wallet,
sign a request, send a payment or open a service. The output contains the
original requests and proof material. Keep it in the private task capture.
For a future managed run, use the reviewed selection as input.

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

Use the output's exact `commands` and `runReplies` strings for the
manifest's buyer files. The returned `fixturePins` entries contain their
byte lengths and SHA-256 digests. The tool reads the service URL from the
reviewed buyer profile, preserves the original request and proof bytes,
copies the first service input for exact replay and adds the final close
without a reply. Service receipt expectations use `sha256:` followed by 64
zeroes. Use that same placeholder in the reviewed recovery reply so
preflight can require the two expectations to agree. The separate native
preflight must still check proof signatures, provider, RPC, observer,
spending and ledger selections together.

## Plan a different-payment handoff

The separate offline mode `--plan-handoff-refusal` on the same preparation
entry point accepts just the V3 loopback `runProfile`, `fundingCommands` and
`fundingReplies` strings from the positive selection above. The planner checks
the four original pairs before deriving an alternative fourth frame. Only
the first hex digit of the handoff's expected payment hash changes. The
checkpoint, committed pins, challenge, selected grant and correlation ID
stay fixed. No service proofs or recovery inputs are needed.

Keep the returned `handoffCommand` private. It contains the original checkpoint.
`expectedRefusal` is the exact correlated `INPUT_REFUSED` reply with reason
`PAYMENT_HASH_MISMATCH`. Both frames include their final LF. The pins cover
the unchanged profile and the two four-frame transcripts formed by
replacing the last command and reply. Never append these frames to the
clean transcript or repeat its funding submission.

The offline acceptance suite compares the two transcripts with separate
non-DP buyer sessions using declared memory ports. The positive control
opens one grant query, completes handoff and reads close. The alternative
stops after four reads in the held state with no grant lookup or handoff.
The mock funding callback populates a reference grant in both cases. This
cannot establish native refusal before activation, provider state or exit. The
clean manifest cannot select this alternative.

### Bind the refusal to the complete reference

Use the separate offline mode `--prepare-handoff-refusal` with all twelve
V7 text fields. These are the ten provider selection inputs plus
`negativeProfile` and `offerRefusalProfile`. Keep the full positive commands
and replies, including the service sequence, exact replay and final close.
The selector checks the complete reference before taking its funding prefix.
No key, observed row, replacement frame or precomputed pin is accepted.

The result contains a compact `handoffRefusal` object and its SHA-256 over
canonical JSON without a trailing LF. It binds the reference selection and
provider digests, the three buyer pins and the two startup snapshot pins.
The plan expects four commands, four replies and no activation. It includes
no checkpoint bytes, transcripts or proof material.

The separate Linux preflight option `--handoff-refusal` derives the same
object while retaining the full reference checks, including observer, RPC
and proof verification. Top-level counts still describe the reference.
Only the nested counts describe the alternative. Neither set is evidence of
a run.

### Rehearse the handoff refusal in memory

Run this example from the repository root with Node 24 and Python 3.10
or later. It needs no installed packages, keys, task directory or Linux host.

```sh
python3 -I -S -B qualification/check-clean-preparation.py --handoff-refusal
```

The command builds and checks the clean v11 reference first. It sends
the same channel plan, response material and original request to the
separate refusal assembler. It checks the returned selection, staging
plan and v12 manifest against the reference and the derived selector.
All 17 fixture files remain byte-identical. Only the planned manifest
changes. No files are written.

On success the single JSON line reports `HANDOFF_REFUSAL_CANDIDATE_DATA_MATCHED`.
Read the two sections separately.

| Section | What to check |
| --- | --- |
| `reference` | The complete 106 commands and 105 replies include 100 original requests and one exact replay. |
| `expectedHandoff` | The first three pairs stay intact. A changed payment hash in the fourth command selects `INPUT_REFUSED` with `PAYMENT_HASH_MISMATCH`. The plan contains zero provider activation commands. |

For a [custom workload](#try-a-custom-g1-workload-in-memory), replace
`--candidate` with `--handoff-refusal` and keep the same input and
`--workload-sha256`. The Python helper accepts
`build_example_fixtures(workload, handoff_refusal=True)` to return the
v12 manifest and full reference files in memory. The four pairs are
expectations only. The example uses inert proofs and observes no buyer
or provider process. `nativeExecutions` remains zero and G1 stays open.

### Assemble and stage a separate handoff refusal

For compact purchase inputs, use the
[managed refusal generator](#generate-a-handoff-refusal-in-its-own-managed-task).
The following route accepts a separately captured channel assembly.

Start with a fresh managed task dedicated to this case. Prepare its own
[channel inputs](#assemble-the-reviewed-channel-in-one-command) and private response
material. Keep the ordinary positive reference for this task in memory.
Never reuse a task that has already staged or executed a clean candidate.
Use a bounded private capture pipe on descriptor 3. Both reviewed input
hashes include the final LF.

```bash
set -euo pipefail
cat -- "$CHANNEL_PLAN" "$RESPONSE_MATERIAL" "$ORIGINAL_REQUEST_INPUT" |
  python3 -I -S -B qualification/prepare-clean-candidate.py --assemble-handoff-refusal \
    --channel-sha256 "$REVIEWED_CHANNEL_SHA256" \
    --material-sha256 "$REVIEWED_MATERIAL_SHA256" >&3
```

Require success from every pipeline step. Keep the three private LF lines
intact, with limits of 16 MiB, 256 KiB and 256 KiB respectively.

1. The version-4 selection is the same as for the positive reference.
2. The version-3 `HANDOFF_REFUSAL_STAGING_PLANNED` plan binds the positive
   version-11 `referenceManifestPin`, the alternative selector and the
   version-12 `manifestPin`. Its 18 writes and capacity include only the
   larger manifest and the 17 unchanged fixtures.
3. The version-12 manifest adds `handoffRefusalSha256` to the positive
   fields and changes the version. The full 106 commands and 105 replies
   stay in the reference files. The four-pair alternative is derived
   separately and never written over those files.

Review the plan hash **including** its final LF and the
[selector hash](#bind-the-refusal-to-the-complete-reference) over canonical
`handoffRefusal` **without** an LF. Supply both independent review values
to the owner. Do not extract approval values from unreviewed capture bytes.

```python
import runpy

candidate = runpy.run_path(str(repo / "qualification/prepare-clean-candidate.py"))
receipt, file_check = candidate["stage_assembled_handoff_refusal"](
    task, captured_output, assembly_exit=assembler_exit, parts=parts,
    staging_sha256=reviewed_staging_sha256,
    handoff_refusal_sha256=reviewed_handoff_refusal_sha256,
)
```

The owner reconstructs both manifests and the selector before the first
write. The ordinary channel owner rejects this plan. Expect
`HANDOFF_REFUSAL_CANDIDATE_STAGED` and a separate
`CANDIDATE_FILE_CHECKS_MATCHED` readback with `--execute-handoff-refusal`
as the selected mode, the reviewed digest and no recorded history input.
Preserve partial output on failure. Preparation and readback do not
verify proofs, observe a buyer refusal or establish that the provider stayed inactive.

### Refusal before activation

The parent accepts only a separate version-2 manifest selection with the
reviewed `handoffRefusalSha256` from the preparation above. All positive
fixture pins remain required. Manifest assembly produces version 12 and
rejects the retained SPV option. The file check reports the selected mode
and digest without verifying the refusal itself. The execution selector
`--execute-handoff-refusal` requires this manifest. Execution remains
unqualified and requires a fresh, independently authorized task.

Before starting the public offer check, the parent compares the reviewed
digest with the full preflight and its own reconstruction of the changed
fourth pair. The original three pairs remain byte-identical. The ordinary
funding deadline and startup capacity checks still apply. After BOUND the
parent requires the RPC checkpoint. It sends no observer preparation or
ACTIVATE command. It expects the correlated refusal, EOF on all buyer
outputs, exit 4 and the exact close-unknown marker under the existing SQLite
diagnostic rule. A generic error or a clean exit cannot satisfy this check.

The provider must match LISTENING and one CLOSE_RECEIPTS reply with zero
execution calls and the digest of the empty array, then exit cleanly.
The parent records the device and inode of each provider database after
LISTENING. It checks both identities before buyer launch, at the funding
checkpoint and before the stopped probe. The metadata for both stores
and their journals must remain unchanged across the probe. The parent
never reopens the held buyer or sends a service, recovery or retry command.
Version 38 retains startup timing and adds the provider callback count and digest.
Buyer close remains UNKNOWN. A process exit cannot
establish physical release, absence of a transient grant lookup or G1 acceptance.

### Stopped provider after a refused handoff

The separate probe selects a fresh provider's state before activation.
Registration of the selected offer and initialization of its execution
generation account for exactly two committed revisions. The probe compares
both parts of a single read-only snapshot with the exact expected bytes.
There must be one offer, zero grants, zero requests and zero executions.

Only after the ledger reader closes may the probe read the intake. The
original must be BOUND with its first official SETTLED result and the
selected payment bytes. The buyer received its funding acknowledgement,
so pending intake cannot explain this outcome. The receipt keeps the two
store observations separate. It cannot establish cross-store atomicity,
physical release, or the absence of a transient request on the wire.

## Prepare the clean RPC fixture

For a stable synthetic read cycle, prepare the four routes from one
reviewed cycle per buyer route and the full provider sequence. This
optional DATA command needs no listener, SDK, signing key or database.
Keep its input and output private. The provider transcript includes the
previously selected transaction.

```sh
node --no-addons --no-experimental-sqlite --permission \
  --allow-fs-read=src --allow-fs-read=qualification \
  qualification/api-credit-linux-acceptance-preflight.mjs --prepare-rpc-fixture \
  < "$SPV_TASK_SCRATCH/rpc-selection.private.json"
```

Supply a canonical JSON object with exactly five string fields.

| Field | Reviewed input |
| --- | --- |
| `runProfile` | The buyer bootstrap from transcript preparation |
| `providerProfile` | The V3 FRESH provider bootstrap with JOURNAL_ONLY for the same run |
| `fundingCommands` | The same four LF-terminated funding frames, in order |
| `inclusion` | Canonical JSON containing only `transactionHash`, `momentumHeight` and `momentumHash` from the independent observer selection |
| `rpcCycle` | Canonical version 1 RPC fixture text with one cycle each on `/rpc/first`, `/rpc/second` and `/rpc/account`, plus every provider row on `/`, [version 2 observations](#prepare-a-stable-rpc-cycle-from-observations) or [version 3 planned lookups](#generate-provider-lookups-from-the-retained-transaction) |

The buyer and RPC preparations check the same original request, context,
funding URL, checkpoint and grant query. The query deadline includes
close grace. The buyer checks the transaction hash in its reviewed reply.
RPC preparation checks the hash in the independent inclusion selection.
Neither command derives these expectations from a running application.

Before expanding the cycle, RPC preparation also matches the provider's
offer, selection, terms and funding URL to the buyer. It checks the
provider's header limits for funding and grant lookup. The full preflight
still checks service headers and the actual provider control frames.

The command repeats each buyer route five times for quote, assembly,
validation, post-sign observation and the final read before custody. It
preserves the entire provider route once, including any declared polls.
The expanded transcript must fit 4 MiB and match the same offline read
codecs, checkpoint, ports and inclusion as the full preflight. For cycles
with different replies, continue to supply a full reviewed transcript.

Use the exact `rpcFixture` string without a trailing LF in
`rpc-fixture.json`. Compare `fixturePins.rpcFixture` and `expectedRpcCalls`
with the independent review. Check `minimumProviderJournalBytes` against
the selected journal limit. The outer result is a preparation receipt.
Full preflight must still check the profiles, proofs and observer together.
The preparation command never starts the buyer, provider or RPC server.

### Prepare a stable RPC cycle from observations

When both buyer reads agree and the frontiers stay fixed, supply
`rpcCycle` as a canonical JSON string of at most 1 MiB with the following
fields. The same input works with `--prepare-rpc-fixture`,
`--prepare-clean-fixtures` and `--prepare-clean-bundle`. Use the reviewed
result values directly, without JSON-RPC envelopes or method arguments.

| Field | Value |
| --- | --- |
| `version` | Integer `2` |
| `originalTransactionHash` | The hash shared by the retained transaction and independent inclusion |
| `frontierMomentum`, `frontierAccountBlock` | Shared results of `getFrontierMomentum` and `getFrontierAccountBlock` |
| `buyer.heightTwo`, `provider.heightTwo` | Separately selected `getMomentumsByHeight(2, 1)` replies |
| `buyer.accountInfo`, `provider.accountInfo` | Separately selected payer account replies |
| `buyer.sporks`, `buyer.plasma` | One spork page at offset 0 with limit 128 and the matching required-work quote |
| `provider.networkInfo`, `provider.syncInfo` | The two node readiness replies |
| `provider.token` | Required only for assets other than ZNN and QSR. Omit for either native asset. |
| `provider.unconfirmed` | One complete empty page with `count` 0, `list` empty and `more` false |
| `provider.polls` | Ordered post-publication lookup results. End with the original block and its matching confirmation. Earlier results may be `null` or the same block awaiting confirmation. |

Preparation takes the ports from the profiles, derives the quote parameters
from the funding intent and copies the original block from its checkpoint.
The synthetic provider sequence includes two lookup misses, one unavailable
subscription and one expected publication. No request is sent. The provider
route allows at most 128 rows including the polls. The server still requires
the expanded version 1 fixture. Its 4 MiB limit and independent checks apply
to all three input formats.

For a worked DATA example, see `rpcObservationsExample` in the
[fixture preparation tests](../qualification/api-credit-linux-offer-refusal.behavior.mjs).
The [clean preparation test](../qualification/api-credit-linux-clean-preparation.behavior.py)
compares the resulting manifest and staging inputs with the full example.

### Generate provider lookups from the retained transaction

For synthetic polls that use the same original block, set the cycle
version to 3. Keep the version 2 observations except for `provider.polls`.
In its place supply exactly one `provider.pollPlan` object. For example,
the following selection models a missing lookup, a pending lookup and
one final confirmation.

```python
provider["pollPlan"] = dict(
    beforeConfirmation=["MISSING", "PENDING"],
    basePlasma=selected_base_plasma,
    confirmationDetail=dict(
        momentumHeight=selected_height, momentumHash=selected_hash,
        momentumTimestamp=selected_timestamp, numConfirmations=selected_depth,
    ),
)
```

Use a nonnegative safe integer for `basePlasma`. Select the four
confirmation fields independently. Keep the transaction hash in the cycle
and the inclusion position in the funding selection. Supplying both
`polls` and `pollPlan` fails. For other lookup result shapes use version 2.

The producer restores the original transaction from the retained checkpoint
and checks its hash against both selections. Each `MISSING` yields null.
Each `PENDING` yields that transaction with the selected base plasma, an
empty descendant list and a null confirmation. The producer appends exactly
one confirmed result, including when `beforeConfirmation` is empty. The
128-row provider limit includes readiness, publication and the final lookup.
The compact input is limited to 1 MiB and the expanded transcript to 4 MiB.
Only the expanded version 1 transcript reaches the fixture reader.

**Budget for each wait before choosing a delayed confirmation.** The
fixture declines the subscription, so the
[inclusion loop](../src/zenon-payment.js) has no notification to wake it.
Each missing or pending lookup after publication needs a nominal 1,000 ms
before the next lookup. The two misses before publication and the final
confirmation add no waits. The example above reserves 2,000 ms.

The selected requirement's `maxTimeoutSeconds` must exceed the number
of waits. Each of the following limits must exceed the total wait in
milliseconds. Equality leaves no room for the final lookup and reply.

- Buyer `fundingDeadlineMs` and `client.requestDeadlineMs`
- Provider `ingress.requestResponseDeadlineMs` and `ingress.idleSocketDeadlineMs`

The default example expects immediate confirmation. To prepare two
waits in one pass, use the [version 4 inputs](#choose-disk-limits-and-confirmation-timing-in-version-4).
For the editable route, feed the [public version 3 example](#try-the-version-3-rehearsal-in-memory)
to `--public-template-sha256`. Apply these changes only to that example's
editable `options` and `selection` objects.

```python
options["observations"]["provider"]["pollPlan"]["beforeConfirmation"] = ["MISSING", "PENDING"]
options["lastStartMs"] = options["firstStartMs"] + 60000
del options["issuedAt"]
timing = selection["scenario"]["timing"]
timing.update(fundingDeadlineMs=3000, serviceDeadlineMs=3000)
timing["client"]["requestDeadlineMs"] = 2500
timing["ingress"].update(requestResponseDeadlineMs=2300, idleSocketDeadlineMs=2400, closeGraceMs=3000)
```

The client shares its request deadline with service calls. The provider
close grace must cover its response deadline. Pin the edited document,
[recalculate the funding window](#convert-a-reviewed-template-to-the-private-input-pair)
with `--schedule-sha256` and [rehearse the pair](#rehearse-all-17-inputs-from-a-fresh-purchase)
with the example's public capability bytes.
These checks reserve the requested delays only. They cannot predict
transport, storage or processing time.

## Prepare buyer and RPC files together

Use this option for a stable read cycle when all public selections are
available. It builds both transcripts from the same four funding frames
and buyer profile. It checks the ledger, spending, signer, provider,
activation and refusal selections against the resulting buyer transcript
before returning any output. It independently recalculates the selected
grant ID and checks whether the provider can hold the projected state for
all 100 requests. This checks the serialized model against the configured
state limit. Physical disk use and SQLite behavior require a separate run.
A mismatch or insufficient capacity stops preparation without rewriting
any input. Keep the input and output private.

```sh
node --no-addons --no-experimental-sqlite --permission --allow-fs-read=src --allow-fs-read=qualification \
  qualification/api-credit-linux-acceptance-preflight.mjs --prepare-clean-fixtures \
  < "$SPV_TASK_SCRATCH/clean-selection.private.json"
```

Supply one canonical JSON object with fifteen string fields.

- Include all six buyer transcript fields described above.
- Add `providerProfile`, `inclusion` and `rpcCycle` from the RPC selection.
  Supply the shared `runProfile` and `fundingCommands` only once.
- Add the exact `ledgerProfile`, `signerProfile`, `providerJournalProfile`,
  `providerActivation`, `negativeProfile` and `offerRefusalProfile` strings.

A version-2 `CLEAN_FIXTURES_PREPARED` result contains the three generated
strings `commands`, `runReplies` and `rpcFixture`, the expected RPC counts,
`minimumProviderJournalBytes` and `recordedHistoryInputPin`. The last field
covers the byte length and SHA-256 of the recovery line, including its LF.
It adds no file to the manifest. Preserve older receipts with their original
revision. Version 1 lacks this field.

Preparation uses the recorded history decoder to check all 100 original
requests in order. It excludes the replay. Compare this pin with the one
derived independently by the Python candidate check. For clean and retained
funding runs the harness also requires the Node preflight to match before
starting the provider or the buyer. The refusal mode has no history read.
Preserve the exact strings, including the LF endings of both buyer files.
Compare all thirteen `fixturePins` with the selected inputs and generated
files. The ordinary manifest also needs independent pins for
`observerPreparation`, `credential`, `providerTls` and `rpcTls`.
Keep those four files outside this command. Proof verification and
observer matching remain separate preflight steps.

### Build the clean files from two base profiles

Use `--prepare-clean-bundle` to generate eight derived profile texts
without copying the commands, replies or original requests. Keep the
same seven or eight input strings used for [funding frame preparation](#generate-the-four-funding-exchanges-from-the-request-plan).
Add exactly three strings to that original object.

- `rpcCycle` supplies the reviewed single cycle described above.
- `serviceAuthorizations` encodes a canonical array of exactly 100 existing
  header strings in request plan order. Each header has a 1,024-byte limit.
- `profilePlan` encodes a canonical object with the ten fields below.

| Fields | Selection |
| --- | --- |
| `version`, `expectedCostUnits` | Both must be the number 1 |
| `recoveryDeadlineMs`, `journalOperationBudgetMs`, `maximumUnresolvedAgeDays` | Recovery, journal and unresolved-history limits |
| `observerRecordKey` | Independent observer record key, checked again against the separate observer during manifest assembly |
| `foreignGrantId`, `changedRequestId`, `changedMaxCostUnits`, `refusedOfferVersion` | Explicit alternative values for the refusal checks |

```sh
node --no-addons --no-experimental-sqlite --permission --allow-fs-read=src --allow-fs-read=qualification \
  qualification/api-credit-linux-acceptance-preflight.mjs --prepare-clean-bundle \
  < "$REVIEWED_BUNDLE_INPUT"
```

Review the complete `CLEAN_BUNDLE_PREPARED` line including LF. Its
`profiles` object contains the two base texts plus the recovery profile and
reply template, ledger, signer inspection, journal setup, activation,
negative and offer refusal selections. Its `prepared` string is the same
version-2 receipt produced by the fifteen-field method. The generator
uses the original spending codec and the first request for recovery.
It preserves each original header in place. No proof is created or
verified in this step. Keep the 16 MiB input and output limits separate.

### Try the clean preparation example offline

```sh
python3 -I -S -B qualification/check-clean-preparation.py
```

The [example](../qualification/check-clean-preparation.py) uses two local
Node processes. The first builds a synthetic fifteen-field selection in
memory. The second runs the same `--prepare-clean-fixtures` command shown
above. Python recomputes all thirteen file pins and the ordered history
input from the 106 commands and 105 reply templates. A successful run
prints `CLEAN_PREPARATION_DATA_MATCHED` with counts only.

The synthetic proofs are invalid by design. The example opens no database
or listener and supplies no observer, credential or TLS files. Keep it
separate from the private inputs for a real acceptance run.

## Plan the unsigned observer request

The [task channel](#plan-the-task-channel-before-collecting-headers) can
project the provider's first observer request before an attestation
envelope or service headers exist. Use this standalone form when both
version-3 profiles already include the task paths and spending policy.

```sh
node --no-addons --no-experimental-sqlite --permission --allow-fs-read=src --allow-fs-read=qualification \
  qualification/api-credit-linux-acceptance-preflight.mjs --plan-observer-request \
  < "$SPV_TASK_SCRATCH/observer-plan.private.json"
```

Supply the four canonical strings from [grant planning](#plan-the-clean-grant-before-preparing-service-requests)
and one more string, `replies`. Encode one to four original reply strings
as a canonical JSON array within 262,144 UTF-8 bytes. Preserve the page
boundaries, order and exact text of each reply. Leave out the request,
envelope and all private key material.

Require exit zero and one `OBSERVER_REQUEST_PLANNED` line. Compare
`predictedGrantId` with the grant plan. Review the canonical
`observerRequest` string and the final `observerRevision` against the
independent purchase, authority and transaction position. In the
worked example, one page reaches revision 3 and two pages reach revision
5. Both lead to the same grant but different request bytes. An incomplete
observation or conflicting position produces no request.

For a reviewed task channel, [prepare the observer message](#prepare-the-observer-message)
to bind the exact request to its validity interval before returning an envelope.

Keep the entire result private. It has no signature and grants no
authority. The later fixture still requires the independently retained
request and envelope. Application acceptance must compare the actual
provider outbox with the retained request and verify the attestation.

## Prepare the observer from retained replies

Use this DATA command when the original synthetic observation replies,
provider request and corresponding envelope are available. Keep the
input and output private. The result includes the retained replies.

```sh
node --no-addons --no-experimental-sqlite --permission --allow-fs-read=src --allow-fs-read=qualification \
  qualification/api-credit-linux-acceptance-preflight.mjs --prepare-observer-fixture \
  < "$SPV_TASK_SCRATCH/observer-selection.private.json"
```

Supply a canonical JSON object with exactly four string fields. Each
string contains canonical JSON without a final newline, up to 262,144
UTF-8 bytes.

| Field | Reviewed input |
| --- | --- |
| `providerProfile` | Same version-3 `FRESH` profile in `JOURNAL_ONLY` mode used for the bundle |
| `replies` | Array of one to four raw reply strings in observation order. Preserve their exact text, including field order |
| `request` | Independently retained provider attestation request for this original |
| `envelope` | Corresponding public attestation envelope |

The producer replays the replies in memory and uses the revision before
each applied reply. A single reply can advance the lineage, page and
inclusion state. Do not count replies to calculate revisions. Changing
the page boundaries can change the first confirmation receipt even when
the transaction and final Momentum are unchanged.

On `OBSERVER_FIXTURE_PREPARED`, copy `inclusion` into the clean bundle
input and put `observerRecordKey` in its `profilePlan`.
Review the `observerPreparationPin` byte count and SHA-256. Pass
`observerPreparation` unchanged to the [candidate command](#build-a-clean-candidate-from-one-private-selection).
The version-2 line including its final LF must fit in 262,144 bytes.

Preparation checks the public commitments, request contents, envelope
encoding and validity interval length. It never imports a key or signs
anything. Attestation verification remains `NOT_ESTABLISHED`. The
separate acceptance preflight still checks the actual signature and
time window. The provider must independently reproduce the prepared
request in its store.

## Prepare Linux host values before building the profiles

Use the read-only host command inside the selected private Linux task.
It can collect the two values that depend on the machine before any
fixture, credential, TLS material or installed package is needed.
The task owner must first create the private spending and journal roots
under `SPV_TASK_SCRATCH`. Keep the spending directory empty.

Supply one reviewed JSON object on stdin. Pin its exact bytes, including
any trailing LF, before invoking the command. The limit is 262,144 bytes.

| Field | Selection |
| --- | --- |
| `version` | Integer `1` |
| `nodePath` | Absolute physical path to the selected, user-owned Linux Node executable |
| `spendingRoot`, `journalRoot` | Distinct absolute paths for the buyer spending and provider journal `allowedRoot` values |
| `reservedBytes` | Decimal string for the independently reviewed reservation |
| `maxDatabaseBytes` | Integer from 65,536 through 4,194,304 in multiples of 4,096 |

```sh
python3 -I -S -B qualification/api-credit-linux-acceptance.py \
  --prepare-host-inputs --selection-sha256 "$REVIEWED_HOST_SELECTION_SHA256" \
  < "$SPV_TASK_SCRATCH/host-selection.private.json"
```

Require exit zero and one `HOST_INPUTS_PREPARED` record with the selected
digest. Copy `filePolicy` into the buyer spending profile before deriving
the signer and journal profiles. Combine `runtimeBinaryPin` with the
original `nodePath` as `path` in the manifest selection's `node` object.
The receipt omits paths. Keep both the input and the receipt private.

The command checks task ownership, matching spending and journal devices
and stable directory identities around the ELF digest and space check.
The required capacity includes 10 GiB, the declared reservation, twice
the database limit and 65,536 bytes. This observation reserves no space.
Allow additional room for staging. Recheck the binary against the
independently selected distribution. Reading its header and digest cannot
establish a Node version. The candidate check still reads the actual files.

## Assemble the clean candidate manifest

For a new synthetic purchase with retained responses,
[prepare the clean set before opening a task](#prepare-the-clean-fixture-set-from-retained-responses).
Owners with a reviewed compact purchase can
[generate the complete fixture set in one managed task](#generate-the-complete-fixture-set-in-one-managed-task).
The separate calls below also support reviewing each intermediate output.

Use the runner from the exact checkout selected for the clean Linux run. The
source plan combines both application catalogs with the runner and its fixed
probes. It validates the checked-out source bytes and the catalog admissions, including both WebSocket selections.
Package rows come from the catalogs. The later candidate file check compares
those rows with the installed package bytes.

```sh
python3 -I -S -B qualification/api-credit-linux-acceptance.py --source-pin-plan
python3 -I -S -B qualification/api-credit-linux-acceptance.py \
  --prepare-candidate-manifest --selection-sha256 "$REVIEWED_SELECTION_SHA256" \
  < "$SPV_TASK_SCRATCH/manifest-selection.private.json"
```

The source plan reads no installed packages and launches no application.
Keep both outputs in the managed task's private capture. The input selection
contains `version: 1`, the reviewed `sourcePinsSha256`, `bootstrapMs`,
`totalMs`, and the independently reviewed `node` and `fixturePins` objects.
The buyer preparation output supplies the pins for its two transcript files.
The manifest assembly verifies the input digest and reproduces the reviewed
source plan before emitting the version-11 manifest. It leaves the runtime and
fixture files unopened. Review the emitted manifest digest for the separate
candidate file check and later execution.

### Build a clean candidate from one private selection

The [candidate command](../qualification/prepare-clean-candidate.py)
combines the host receipt, compact bundle input and independent observer
without copying the device, runtime digest or generated file pins by hand.
It emits the same ordinary version-11 manifest as the three-frame builder.
Use it before staging. Keep the input, output and intermediate frames private.
On an installed Linux host the [managed task example](#prepare-a-candidate-on-the-selected-installation)
connects the package and host checks directly to planning and staging.

Use Python 3.10 or later and an independently selected Node 24 on `PATH`.
The command runs the local Node DATA producers sequentially with the same
restrictions as the offline example. It never executes the target path
supplied in the selection. It does not measure the machine again or read
installed packages, credential bytes or TLS files.

Try the complete preparation in memory first. The example builds the
expected selection, staging plan and manifest from an explicit example.
It then runs [the channel assembler](#assemble-the-reviewed-channel-in-one-command)
in a separate process. The same reader used for staging checks the
bounded output against the expected review. All three lines must match
byte for byte. Both reviews are simulated. The example writes no files.

```sh
python3 -I -S -B qualification/check-clean-preparation.py --candidate
```

The example [plans one purchase](#plan-the-channel-from-one-synthetic-purchase)
and checks the plan against the expanded channel, allowing only the input
digest to differ. It takes a checkpoint and two lists from an independent DATA
fixture. It [builds the two observer replies](#build-synthetic-observer-pages)
using the version 3 lookup plan, checks the expanded final provider poll
against the independent version 2 example, compares the unsigned request with the
independent example and checks the reply pin after assembly. It also
[builds both funding inputs](#derive-the-prepare-and-commit-inputs) and
compares them with the original example commands. It generates both task
templates from [one scenario](#generate-both-task-profiles-from-one-scenario)
using the [purchase preparation command](#prepare-the-buyer-challenge-before-funding),
compares them byte for byte with the independently written DATA profiles,
projects the grant and the 100 originals, checks the full buyer channel
and RPC cycle, then runs the observer and bundle producers.
It exports four batches of 25 requests and returns the existing inert
proofs in reverse order, including the groups. It compares the complete
result with the ordered header example.
It compares every planned request string with the
corresponding buyer command and checks the first request's exact replay.
The Python reader checks the fourteen texts, exact replay and recovery
history against the manifest and reports `CLEAN_CANDIDATE_DATA_MATCHED`
with counts and observer revisions. It checks all 18 planned entries and
the difference between the two free-space thresholds. Expect
`plannedWrites: 18` and `stagedFiles: 0`. It emits no staging bytes or paths.
The example uses a version-4 selection, a version-3 request input,
a simulated host and a new task path.
The three binary pins are placeholders and the
proofs are invalid by design. This example cannot qualify a native run.

For a private candidate, supply one UTF-8 JSON object of at most 16 MiB.
Review the exact bytes including any final newline and supply their
SHA-256 separately. Use version 1 for a prepared observer line and
version 2 for retained replies with explicit paths. Version 3 uses the
same retained replies with [task-relative storage](#derive-storage-paths-for-a-fresh-task).
Use [version 4](#assemble-a-candidate-from-a-reviewed-service-plan)
to carry a reviewed request plan through assembly and staging.
The following input table covers versions 1 through 3.

| Field | Value |
| --- | --- |
| `version` | Integer 1, 2 or 3 |
| `hostSelection` | Exact original JSON text passed to `--prepare-host-inputs`, preserving the original line ending |
| `hostReceipt` | Complete `HOST_INPUTS_PREPARED` line including LF |
| `bundleInput` | The [bundle object](#build-the-clean-files-from-two-base-profiles) with `spendingFile.filePolicy` omitted from the canonical `runProfile` text. Versions 2 and 3 also omit `inclusion` and `profilePlan.observerRecordKey`. Version 3 omits the eleven paths below |
| `observerPreparation` | Version 1 only. Independently reviewed canonical version-2 observer line including LF |
| `observerInput` | Versions 2 and 3 only. Object containing exactly the three [observer strings](#prepare-the-observer-from-retained-replies) `replies`, `request` and `envelope` |
| `privatePins` | Only the three independent `credential`, `providerTls` and `rpcTls` byte counts and SHA-256 digests |
| `sourcePinsSha256` | Copy `sourcePinsSha256` from the reviewed ordinary `--source-pin-plan` report. It hashes the canonical `sourcePins` array including LF |
| `bootstrapMs`, `totalMs` | The two reviewed integer time budgets for the ordinary manifest |

```sh
python3 -I -S -B qualification/prepare-clean-candidate.py \
  --selection-sha256 "$REVIEWED_CANDIDATE_INPUT_SHA256" \
  < "$SPV_TASK_SCRATCH/candidate-selection.private.json"
```

Version 1 runs only the bundle producer. Versions 2 and 3 first replay the raw
replies with the same bound provider profile used by the bundle. The command compares
the request, envelope and ordered raw replies with the retained line,
checks its digest, then derives the inclusion and observer record key.
The transaction must match `originalFunding`. Supplying either derived
field is an error even if its value matches. A failed replay stops before
bundle preparation with `OBSERVER_REPLIES`. There is no fallback to a
prebuilt line.

The final profiles must select the spending and journal roots from the
host selection. A second spending policy is refused. The command checks
the source plan before and after bundle preparation and checks that the
host observation covered all fourteen text files above the spending floor.
This calculation reserves no space. Account separately for the manifest,
private binaries, captures and other task allocations.

Require a zero exit and review the entire manifest and its digest.
On failure, discard the output as a candidate and retain the failure
record. Diagnostics name the last stage without echoing the input.
`HOST_INPUTS` covers the receipt and profile bindings. `STAGING_CAPACITY`
indicates that the declared headroom cannot hold all fourteen texts.

### Try a custom G1 workload in memory

From the repository root, use Node 24 and Python 3.10 or later. This
example selects `batch.0` through `batch.99` with a three-unit ceiling.
The first request also selects replay and recovery. The digest covers
the UTF-8 JSON and the final LF.

```sh
printf '%s\n' '{"firstRequestId":"batch.0","remainingIdPrefix":"batch.","maxCostUnits":3}' |
  python3 -I -S -B qualification/check-clean-preparation.py --candidate \
    --workload-sha256 ab876a6988e45f76a728a435e49609fe2a3e71d961bf0d7940385607c07d87b9
```

For another selection, supply either [workload form](#plan-service-requests-from-the-task-templates)
directly on stdin. Use synthetic IDs. Pin the exact bytes again after
any edit. The limit is 65,536 bytes including whitespace. Invalid inputs
and mismatched digests stop before any DATA producer starts.

The command prints a single summary. For a custom workload it measures
the 106 commands and 105 reply templates against the byte counts in the
channel plan. The service headers use runs of dots for the key and
signature fields to match the expected widths without encoding valid
values. `buyerChannelBytes.input` and `.output` include the line endings.
`longestLine` excludes LF. `stagingBytes` counts the logical bytes of all
18 example files, including the local manifest and three placeholders.
This count cannot size a real installation or its TLS material.

To inspect the bytes directly, use the Python helper. It returns the
summary and a mapping from each planned filename to its bytes. This
example uses a different cost ceiling for every original.

```sh
python3 -I -S -B - <<'PY'
import json
import runpy

example = runpy.run_path("qualification/check-clean-preparation.py")
workload = {"originals": [
    {"requestId": f"job.{i:02d}", "maxCostUnits": i + 1} for i in range(100)
]}
summary, files = example["build_example_fixtures"](workload)
manifest = json.loads(files["manifest.private.json"])
assert manifest["version"] == 11 and len(manifest["fixturePins"]) == 17
assert sum(map(len, files.values())) == summary["stagingBytes"]
commands = [json.loads(line) for line in files["run-commands.jsonl"].splitlines()]
assert commands[104]["input"] == commands[4]["input"]
assert json.loads(files["recovery-profile.json"])["requestKey"]["requestId"] == "job.00"
print(summary["buyerChannelBytes"])
PY
```

Keep the mapping private. The manifest contains the checkout path.
The example uses a simulated host, an all-zero credential and invalid
TLS frames. It accepts no keys or payment data. Never stage its outputs.
For an installed target, start with the [managed preparation procedure](#prepare-a-candidate-on-the-selected-installation).

### Derive storage paths for a fresh task

For a version-3 selection the managed owner can build the ordinary host
input in memory before requesting a Linux host observation.

```python
import runpy

candidate = runpy.run_path(str(repo / "qualification/prepare-clean-candidate.py"))
host = candidate["task_host_selection"](
    task.scratch, node_path=str(reviewed_node_path), reserved_bytes=reviewed_reservation,
    max_database_bytes=reviewed_database_limit)
```

Review and pin the exact returned bytes. Follow the
[host preparation procedure](#prepare-linux-host-values-before-building-the-profiles)
with that input and retain the original receipt. The owner must provision
the private `budget`, `funding`, `provider` and `provider/observers` directories
under the same scratch root. Keep `budget` and `provider/observers` empty.
The helper neither creates directories nor probes the host.
For an empty managed task, the [installed preparation path](#prepare-a-candidate-on-the-selected-installation)
can register all four directories before obtaining the host receipt.

Omit the following fields from the two canonical profile strings. Keep
their enclosing objects and all other fields. The producer joins these
fixed names to the common parent of the reviewed `budget` and `provider`
roots before replaying the observer.

| Profile section | Omitted fields | Paths below task scratch, in field order |
| --- | --- | --- |
| Buyer `configuration.storeOptions` | `allowedRoot`, `databasePath` | `funding`, `funding/checkpoint.sqlite` |
| Buyer `spendingFile` | `allowedRoot`, `storageProfile.databasePath` | `budget`, `budget/account.sqlite` |
| Provider `serviceStore` | `allowedRoot`, `databasePath` | `funding`, `funding/backend.sqlite` |
| Provider `intakeStore` | `allowedRoot`, `databasePath` | `provider`, `provider/intake.sqlite` |
| Provider `journal` | `allowedRoot`, `directory` | `provider`, `provider/journal` |
| Provider `funding` | `observerRoot` | `provider/observers` |

Supplying even a matching path fails at `HOST_INPUTS`. The synthetic
staging helper also requires that common parent to equal `task.scratch`.
For another task obtain a fresh host receipt and review the new selection,
header and manifest digests. The generated header remains version 2 and
the manifest remains version 11.

### Generate both task profiles from one scenario

For either version-3 request planner, including `plan_installed_channel`,
the task owner can supply a single scenario in place of the two profile
strings. Keep the original funding identity and inclusion position as
separately selected canonical strings. The following Python object is
the entire `bundleInput` of the request selection.

```python
templates = dict(
    originalFunding=original_funding_json, inclusion=inclusion_json,
    scenario=dict(
        version=1, ports=dict(https=https_port, buyerRpc=buyer_rpc_port, providerRpc=provider_rpc_port),
        buyer=buyer_inputs, provider=provider_inputs, timing=timing,
    ),
)
```

The [runnable example](../qualification/check-clean-preparation.py)
shows the exact fields in `example_scenario_input`. Version 1 accepts an
existing header. For a fresh candidate, [version 2](#prepare-the-buyer-challenge-before-funding)
builds it from the provider's terms. Keep the two parties'
inputs independent. No policy, chain acknowledgement, payment or proof
is derived from the other party's declaration.

| Object | Required fields |
| --- | --- |
| `buyer` | `paymentRequiredHeader`, `purchaseExpectationJson`, `publicCaPem`, `expectedPublicKey`, `expectedAddress`, `assetInfo`, `paymentId`, `storeId`, `ownerId`, `policy` (the complete spending policy) |
| `provider` | `offer`, `selection`, `terms`, `authorityRecord`, `observerCatchUp`, `chainSelection` (including explicit acknowledgements), `generation`, `ledgerDomain`, `executionSetup` |
| `timing` | `fundingDeadlineMs`, `serviceDeadlineMs`, `readTimeoutMs`, `rpcTimeoutMs`, `busyTimeoutMs`, `selectedDurationMs`, `operationBudgetMs`, `closeWaitMs`, `client`, `ingress` |
| `timing.client` | `handshakeDeadlineMs`, `requestDeadlineMs`, `closeGraceMs`. Both buyer transports share these values. All three read routes also use the close grace. |
| `timing.ingress` | `tlsHandshakeDeadlineMs`, `headerDeadlineMs`, `requestResponseDeadlineMs`, `idleSocketDeadlineMs`, `startDeadlineMs`, `closeGraceMs` |

Choose three distinct integer ports from 1024 through 65535. The builder
derives the loopback endpoints, the buyer's single funding start and
the provider's fresh journal-only configuration. It selects space for
one offer, one grant, 100 requests and 1 MiB of encoded service state.
The journal has one record and a 4 MiB file limit. Account for actual
storage separately. For other limits use explicit templates.

The planners apply the task paths and host policy before running the
ordinary buyer and provider decoders. They return `taskProfilePins` for
the resulting `runProfile` and `providerProfile` bytes. Check both against
the final manifest's `fixturePins`. Changing the input format requires
reviewing a new plan even if the resulting profiles are identical.
Mixed or invalid scenario fields stop at `TASK_PROFILES`. An inconsistent
purchase can fail at `GRANT_PROJECTION`. A profile change during reassembly
stops at `PLANNED_PROFILES` before observer replay. No port is opened.

### Prepare the buyer challenge before funding

For a fresh synthetic purchase, prepare both path-free templates before
selecting any original payment, inclusion position or host. The command
reads only the `scenario` object. Use the same fields as above with two
changes.

1. Set `scenario.version` to the integer `2`.
2. Replace both `buyer.paymentRequiredHeader` and
   `buyer.purchaseExpectationJson` with one `buyer.purchaseExpectation`
   object. Supply the buyer's independent `purchaseExpectationVersion`
   (integer 1), `offer`, `selection`, `terms` and `authorityProfile`.
   Keep the provider's own offer, selection, terms and canonical
   `authorityRecord` string in `provider`. Do not copy one party's
   declarations to satisfy the other's checks.

Review the exact private UTF-8 input including any final LF and its
SHA-256. Have the task owner provide a private capture pipe on descriptor 3.

```bash
python3 -I -S -B qualification/prepare-clean-candidate.py \
  --selection-sha256 "$REVIEWED_SCENARIO_SHA256" --prepare-task-profiles \
  < "$SCENARIO" >&3
```

Require exit zero and one LF-terminated JSON object containing exactly
`runProfile` and `providerProfile`, each a JSON string. Direct terminal
output is refused. The scenario limit is 16 MiB. The public purchase
fields passed to the [challenge builder](../qualification/prepare-clean-purchase.mjs)
must fit 128 KiB together. Each template must fit 256 KiB, with the
final profiles checked again after the host paths are inserted.

The builder compares the authority record to the selected digest and
checks the provider's fixed terms against the buyer's selection. It
derives the loopback funding URL from the reviewed HTTPS port, encodes
the challenge with the buyer wire codec and runs the buyer purchase
decoder. Review `paymentRequiredHeader` inside the decoded `runProfile`.
Preserve those exact bytes when preparing the synthetic checkpoint.
Sorting the decoded JSON can produce a different header for the same
terms. For an existing checkpoint, retain the original header and use
version 1. The builder never replaces a retained checkpoint.

Use the same version-2 scenario in `bundleInput.scenario` for subsequent
planning. The planner rebuilds both templates and checks the full
channel against the independently supplied original payment. Review
the new request and plan digests even when the profiles match version 1.

This early projection reads no installed packages, imports no key and
uses no clock. It does not issue a challenge over HTTP, authenticate a
provider, check current expiry, sign or initiate a payment, or qualify
the host. The normal profile, funding-window and application checks
still apply.

### Prepare the unsigned funding block

For a fresh synthetic purchase, prepare the unsigned UserSend before a
transaction hash, checkpoint or provider polling history exists. This
step uses the application's non-DP reader with in-memory replies only.
It cannot refresh or replace a retained payment.

Supply one private UTF-8 JSON object with exactly these fields.

| Field | Reviewed input |
| --- | --- |
| `version` | Integer 1 |
| `scenario` | The [version-2 purchase scenario](#prepare-the-buyer-challenge-before-funding) |
| `funding` | Only `originalRequest`, `compiledSporkIds`, `policy` and `runtimeContextDigest` from the [funding plan](#derive-the-prepare-and-commit-inputs) |
| `observations` | Only `frontierMomentum`, `frontierAccountBlock` and `buyer` from the [stable RPC cycle](#prepare-a-stable-rpc-cycle-from-observations). The buyer supplies `heightTwo`, `sporks` (one page), `plasma` and `accountInfo` |

Omit the cycle version, provider observations and transaction hash.
Keep the same buyer observations for the later full cycle. Omit the
block pair and commit pins. Never include private keys.
Review the exact input bytes including any final LF. The selection
limit is 16 MiB, the purchase fields must fit 128 KiB and the reduced
builder input must fit 512 KiB. Capture descriptor 3 privately.

```bash
python3 -I -S -B qualification/prepare-clean-candidate.py \
  --selection-sha256 "$REVIEWED_UNSIGNED_SHA256" --prepare-unsigned-block \
  < "$UNSIGNED_SELECTION" >&3
```

Require exit zero and one LF-terminated JSON object within 16 KiB.
Review `originalUnsignedBlock` with its computed hash, empty signature,
zero difficulty and sixteen zero nonce digits. The reader quotes,
assembles and validates against the same declared responses each time
(15 reads on each of the two observation routes and 9 account reads).
These repeated inputs provide no independent network observations.
`authority` must be `NONE`, `keyAddressBinding` must be `NOT_PERFORMED`
and both `chainAuthentication` and `signingAuthorization` must be
`NOT_ESTABLISHED`. No SDK, socket, work search or signer is involved.

Keep this block unchanged for the next step. A corresponding synthetic
block with a signature field and independent commit pins are still
required. A changed frontier can change the hash. Never use the new
projection to update an existing checkpoint.

For a fresh compact purchase, retain the complete selection and output
line. Once the commit pins have been reviewed, you can
[prepare the lookup from those bytes](#reuse-the-unsigned-selection-for-the-grant-lookup)
without manually assembling the checkpoint and query.
The [in-process funding helper](#prepare-managed-funding-from-a-retained-response)
also builds the block return and commit plan from the same selection.

### Review the synthetic commit pins before assembly

Use this step only for a fresh non-DP fixture without a checkpoint.
Never replace previously retained pins. The planner reproduces the
unsigned block and projects the funding bytes separately from the
payment encoder. It accepts neither a checkpoint nor expected digests.

Prepare a private, single-line UTF-8 JSON object with exactly three fields.

| Field | Value |
| --- | --- |
| `version` | Integer 1 |
| `unsignedBlockPin` | `bytes` and lowercase `sha256` of the complete reviewed unsigned output including the final LF |
| `accountBlock` | The same synthetic block with only the empty signature replaced by the existing 64-byte fixture value in canonical base64 |

Review the SHA-256 of this line including its LF and the SHA-256 of
the original unsigned selection separately. Each input must fit 16 MiB.
Stream the line first, then the exact selection through EOF. Keep the
output on a private pipe.

```bash
set -o pipefail
cat -- "$BLOCK_RETURN_LINE" "$UNSIGNED_SELECTION" |
  python3 -I -S -B qualification/prepare-clean-candidate.py \
    --plan-commit-pins --selection-sha256 "$REVIEWED_UNSIGNED_SHA256" \
    --material-sha256 "$REVIEWED_BLOCK_RETURN_SHA256" >&3
```

Require exit zero and one LF-terminated version-1 JSON object. Check
`status` is `COMMIT_PINS_PLANNED` and compare `selectionSha256` and
`materialSha256` with the two reviewed inputs. Review both parts of
`candidatePins` independently.

* Compare `binding` with the original request ID, context ID, unsigned
  block hash and loopback HTTPS origin.
* Check the four SHA-256 values in `digests`. They cover the empty POST
  body, decoded context, exact decoded challenge header and payment
  payload bytes. Preserve the original header order. The payload uses
  sorted resource and requirement snapshots and the UserSend field order.
  Reformatting the JSON can change these digests.

The planner neither creates nor verifies signatures. Require `authority`
to be `NONE` and `signatureValidation` to be `NOT_PERFORMED`. Retain
the independently reviewed binding and digests as `expectedPins` for
[payment assembly](#assemble-the-synthetic-original-payment) or the
[compact lookup](#reuse-the-unsigned-selection-for-the-grant-lookup).
For the compact lookup, add `expectedPins` and the chosen read `requestId`
to the three-field line and pin that new five-field line separately.
Stop on any disagreement with the encoder.

For [managed preparation](#prepare-the-managed-purchase-from-the-reviewed-block),
retain the digest of the full reviewed planner output including LF.
The helper can then build the five-field line without copying the pins.

### Assemble the synthetic original payment

Use this step for a fresh clean non-DP fixture when the synthetic block
pair and independent commit pins are already available. If the original
checkpoint was previously retained, preserve it and use the
[grant lookup](#prepare-the-unsigned-grant-lookup) directly.

Supply a private UTF-8 JSON object with exactly the following fields.
Never include a wallet, private key, credential or real payment.

| Field | Reviewed input |
| --- | --- |
| `version` | Integer 1 |
| `scenario` | The same [version-2 scenario](#prepare-the-buyer-challenge-before-funding) selected before funding |
| `funding` | The four fields `originalRequest`, `compiledSporkIds`, `policy` and `runtimeContextDigest` from the [funding plan](#derive-the-prepare-and-commit-inputs). Supply the object before adding the lookup proof |
| `originalUnsignedBlock` | Complete [reviewed unsigned UserSend](#prepare-the-unsigned-funding-block) with its existing hash, public key and empty signature field |
| `accountBlock` | Corresponding complete synthetic block with an existing signature field. All other fields must match |
| `expectedPins` | Independently retained commit `binding` and `digests` objects. Never derive them from the command's output |

Preserve both blocks separately. The command only accepts zero
difficulty, the clean strategy's sixteen zero nonce digits, and
positive fused Plasma within the chosen limit. The POST request body
must be empty. The tool uses the application's funding encoder and
reader to reconstruct the exact challenge and payment bytes, then
checks the resulting binding and all four digests against the selected
pins. It never searches for work or generates or verifies a signature.

Pin the complete input including any final LF. The outer selection
limit is 16 MiB, the purchase fields must fit 128 KiB and the reduced
builder input must fit 512 KiB. Supply a private pipe on descriptor 3.
The output contains the full payment checkpoint and must stay private.

```bash
python3 -I -S -B qualification/prepare-clean-candidate.py \
  --selection-sha256 "$REVIEWED_PAYMENT_SHA256" --prepare-original-payment \
  < "$PAYMENT_SELECTION" >&3
```

Require exit zero and one LF-terminated JSON object within 128 KiB.
Check `authority` is `NONE` and `signatureValidation` is `NOT_PERFORMED`.
Use the returned `originalPayment` string unchanged in both the lookup
selection and `channelInput.originalPayment`. Preserve the separate pins
and all four funding inputs for channel planning. The checkpoint pins
alone cannot establish the read policy, runtime context or chain state.
The command performs no native PREPARE, storage operation or submission.

The [in-memory example](../qualification/check-clean-preparation.py)
selects both synthetic blocks from an inert fixture record, checks
the encoded payment against the independent reference and passes it
to both consumers. Its placeholder signature cannot qualify a native run.

### Prepare the unsigned grant lookup

After retaining the synthetic payment, use this step to obtain the
funding identity and the exact read request for the proof owner. It
requires no inclusion observation, service grant or proof. Use a
private UTF-8 JSON object with exactly these five fields.

| Field | Reviewed input |
| --- | --- |
| `version` | Integer 1 |
| `scenario` | The same [version-2 purchase scenario](#prepare-the-buyer-challenge-before-funding) used to build the original buyer challenge |
| `originalPayment` | Canonical JSON string containing `resourceUrl`, `serializedCheckpoint` and `expectedPins`, without a final LF, at most 65,536 UTF-8 bytes |
| `expectedPins` | Independent commit binding and digests selected for the [funding plan](#derive-the-prepare-and-commit-inputs). Keep this object separate from the payment |
| `requestId` | The chosen read request ID for `fundingPlan.query.requestId` |

Review and pin the exact input bytes, including any final LF. Keep the
16 MiB selection and 128 KiB public purchase limits above. The reduced
input to the lookup builder must fit 512 KiB. Provide a private capture
pipe on descriptor 3.

```bash
python3 -I -S -B qualification/prepare-clean-candidate.py \
  --selection-sha256 "$REVIEWED_LOOKUP_SHA256" --prepare-grant-query \
  < "$LOOKUP" >&3
```

Require exit zero and one LF-terminated object of at most 16 KiB. The
builder checks the retained checkpoint against both sets of pins, the
loopback URL, buyer address and public key, and the exact reconstructed
challenge header. It derives the funding identity from the offer and
checks it against the payment before constructing the read request.

* Keep the returned `originalFunding` string intact for
  `bundleInput.originalFunding`. Supply `inclusion` independently.
* Review `grant` and `request` together. The `funding_lookup_` ID
  scopes the read to this transaction. It grants no service credit.
  A different read ID changes `request.canonicalBodyDigest`.
* The proof owner supplies the proof separately. Use only `requestId`
  and that proof in `fundingPlan.query`. Preserve the original payment
  and independent pins for channel planning.

The command emits no checkpoint, proof or signature. It does not verify
signatures, contact a provider, establish inclusion or start a payment.
Run the full channel checks before staging.

### Reuse the unsigned selection for the grant lookup

For a fresh non-DP purchase, keep the exact input of
[`--prepare-unsigned-block`](#prepare-the-unsigned-funding-block) and
review its complete output line. This route builds the checkpoint in
memory. If you already have a retained checkpoint, use
[`--prepare-grant-query`](#prepare-the-unsigned-grant-lookup) directly.

Prepare a private, single-line UTF-8 JSON object with exactly five fields.

| Field | Value |
| --- | --- |
| `version` | Integer 1 |
| `unsignedBlockPin` | `bytes` and lowercase `sha256` of the complete reviewed unsigned output, including its final LF |
| `accountBlock` | The corresponding retained synthetic block with its existing signature field |
| `expectedPins` | Independently selected commit binding and digests as in [payment preparation](#assemble-the-synthetic-original-payment) |
| `requestId` | The chosen grant read ID |

Review the material line including its LF and the original selection
separately. Each input must fit 16 MiB. Feed the material first, then
the unchanged selection through EOF. Keep descriptor 3 private.

```bash
cat -- "$PURCHASE_MATERIAL_LINE" "$UNSIGNED_SELECTION" |
  python3 -I -S -B qualification/prepare-clean-candidate.py \
    --prepare-purchase-lookup --selection-sha256 "$REVIEWED_UNSIGNED_SHA256" \
    --material-sha256 "$REVIEWED_MATERIAL_SHA256" >&3
```

Require exit zero and one LF-terminated line matching the
[ordinary lookup format](#prepare-the-unsigned-grant-lookup). The
command checks the reproduced unsigned output before encoding a payment.
It emits only `originalFunding`, `grant` and `request`. Review and pin
that line including its LF. Keep the inputs private and retain the
original blocks separately. No signature is generated or verified.
To obtain the exact request bytes and the four public proof fields, use
[the lookup message command](#prepare-unsigned-capability-messages) before assembly.

To build synthetic pages from hash and timestamp pairs, use the
[purchase assembly command](#assemble-a-purchase-with-synthetic-observer-pages).
For complete observer pages use the following owner call.

After obtaining the separate proof and observations, the owner can
replay the same two inputs from a fresh binary stream. This produces
the [ten-field purchase](#plan-the-channel-from-one-synthetic-purchase)
before any installation or task layout is needed.

```python
import runpy

candidate = runpy.run_path(str(repo / "qualification/prepare-clean-candidate.py"))
purchase = candidate["purchase_input_from_lookup"](
    material_then_selection, selection_sha256=reviewed_unsigned_sha256,
    material_sha256=reviewed_material_sha256, lookup_sha256=reviewed_lookup_sha256,
    proof=lookup_proof, transport=deadlines, inclusion=inclusion,
    provider=provider, observer_pages=observer_pages,
)
```

The helper compares the regenerated lookup with the reviewed digest,
checks the proof's grant ID, request ID and cost ceiling, and matches
the inclusion transaction hash. The [channel planner](#prepare-a-candidate-on-the-selected-installation)
still checks the complete purchase and observation cycle. The
[in-memory example](../qualification/check-clean-preparation.py) compares
both the lookup and compact input byte for byte with the separate steps.

### Assemble a purchase with synthetic observer pages

Use this option for a fresh synthetic purchase with one transaction
header in the inclusion Momentum and no other members. Retain the two
inputs to [the compact lookup](#reuse-the-unsigned-selection-for-the-grant-lookup)
unchanged. Review a third private JSON line including LF. The following
example uses a checkpoint at height 103 and ends at height 105.

```python
observer_plan = dict(
    version=1, checkpointPreviousHash="00" * 32, checkpointTimestamp=103,
    pages=[[dict(hash="38" * 32, timestamp=104)],
           [dict(hash="39" * 32, timestamp=105)]],
)
observations = dict(
    version=1, lookupSha256=reviewed_lookup_sha256, proof=lookup_proof,
    transport=deadlines, inclusion=inclusion, provider=provider,
    observerPlan=observer_plan,
)
```

Use the full lookup output including LF for `lookupSha256`. Supply the
existing six-field version-1 lookup proof, three transport deadlines,
independent inclusion position and the provider's version-3 observations
with [pollPlan](#generate-provider-lookups-from-the-retained-transaction).
Use the same values as for [purchaseInput](#plan-the-channel-from-one-synthetic-purchase).
The example requires the independent position at 104, matching hash
and timestamp in the final poll, and two confirmations.

```bash
set -euo pipefail
cat -- "$OBSERVATIONS_LINE" "$PURCHASE_MATERIAL_LINE" "$UNSIGNED_SELECTION" |
  python3 -I -S -B qualification/prepare-clean-candidate.py \
    --assemble-purchase-input --selection-sha256 "$REVIEWED_UNSIGNED_SHA256" \
    --material-sha256 "$REVIEWED_MATERIAL_SHA256" \
    --observations-sha256 "$REVIEWED_OBSERVATIONS_SHA256" >&3
```

Use a private pipe on descriptor 3. Require exit zero and one complete
LF-terminated JSON object. Each input and the output must fit 16 MiB.
The command reproduces the lookup from the two original inputs and
checks the proof's grant, request ID and ceiling. It takes the checkpoint
height and hash from the selected authority record. The checkpoint
must be at or after the acknowledged Momentum, with the same hash at
equal height. Use distinct lowercase 64-digit hex labels and strictly
increasing positive integer timestamps. Keep one to four nonempty
pages within the selected catch-up limits. The generated pages must
fit 262,144 bytes.

The builder links each parent and inserts the retained block's address,
hash and height only at the independently selected inclusion position.
The final depth must meet the authority threshold and agree with the
provider's confirmation. A mismatch stops assembly at `OBSERVER_PLAN`.
To use the same generator from Python, replace `observer_pages` with
`observer_plan` in the owner call above. Supply exactly one.

Review the returned ten-field object as `purchaseInput` before channel
planning. Preserve page boundaries because the observer revision and
attestation request depend on them. The version-1 Momentum labels,
empty signature fields and fixed producer are synthetic test values.
No chain observation, proof verification, grant activation or task write
takes place. The channel planner still checks the full RPC cycle and
replays the generated observations.

### Plan service requests from the task templates

Run this step before collecting service headers. The input contains
neither a payment checkpoint nor the later observer and binary material.
Review and pin the exact private UTF-8 JSON bytes, including any final LF.
Use these six fields only, within the same 16 MiB input limit.

| Field | Contents |
| --- | --- |
| `version` | Integer 3 |
| `hostSelection`, `hostReceipt` | The original host input and the complete host receipt as strings |
| `sourcePinsSha256` | The ordinary source plan digest |
| `bundleInput` | Use the [scenario object](#generate-both-task-profiles-from-one-scenario) above or four canonical JSON strings. The strings are the path-free `runProfile` and `providerProfile` templates, the reviewed `originalFunding` identity and the independent `inclusion` position from [grant planning](#plan-the-clean-grant-before-preparing-service-requests) |
| `workload` | Either the three compact fields below or a single `originals` array |

For example, `{"firstRequestId":"request.1","remainingIdPrefix":"item.","maxCostUnits":1}`
selects `request.1` for the first call, replay and recovery. The other
originals run from `item.1` through `item.99` in numeric order. The prefix
must contain 1 to 126 characters. Each resulting ID must be unique and
match `[A-Za-z0-9][A-Za-z0-9._:-]{0,127}`. The ceiling must be an integer
from 1 through 9,007,199,254,740,991. The charge remains one unit.

For individual ceilings or IDs, supply exactly 100 rows. Each row has
only `requestId` and `maxCostUnits` with the same ID and integer limits.
For example, the following selection starts with `batch:71` and wraps
from `batch:99` to `batch:00`.

```python
workload = {"originals": [
    {"requestId": f"batch:{(i + 71) % 100:02d}", "maxCostUnits": i + 3}
    for i in range(100)
]}
```

The array determines submission and recorded history order. Its first
row selects the exact replay and single-request recovery. Supply headers
by ID in `serviceHeadersById`. Each header must match the planned grant,
request ID and ceiling. Header map order has no effect. Review a new
selection and plan digest after any change, even when switching between
equivalent compact and explicit inputs. Both CLI planners reject mixed
forms, duplicate IDs and malformed rows at `SELECTION`.

```sh
python3 -I -S -B qualification/prepare-clean-candidate.py \
  --selection-sha256 "$REVIEWED_REQUEST_INPUT_SHA256" --plan-service-requests \
  < "$SPV_TASK_SCRATCH/request-input.private.json"
```

Require exit zero, one `TASK_SERVICE_REQUESTS_PLANNED` line and the exact
`selectionSha256`. The grant projection runs before the provider and
buyer sizing checks for the actual workload. A failure at either
`GRANT_PROJECTION` or `REQUEST_PROJECTION` releases no partial plan.
The command compares all 100 strings with the reader's wire encoding
and rechecks the selected source plan before returning the result.

Review `predictedGrantId` independently. Inspect `minimumProviderStateBytes`,
`providerHeaderBytes` and `buyerServiceBytes` under the same limits as the
[individual request planner](#plan-the-100-original-service-requests).
Preserve the strings in `originalRequests` in order without sorting their
inner keys. The output carries no authorization and establishes no grant.

### Plan the channel from one synthetic purchase

Use this input for a fresh, stable non-DP scenario after collecting the
synthetic transaction, independent commit pins and lookup proof. The
planner reconstructs the original payment, grant identity and RPC cycle
in memory. The owner can keep one copy of the buyer observations and
funding context through planning, assembly and staging. For an existing
checkpoint, use the [expanded channel](#plan-the-task-channel-before-collecting-headers)
to preserve its exact bytes.

Supply a private version-3 JSON object with `hostSelection`, `hostReceipt`,
`sourcePinsSha256` and `workload` as in the [request plan](#plan-service-requests-from-the-task-templates).
The sixth field is `purchaseInput`. Omit both `bundleInput` and `channelInput`.
Use the following ten JSON objects directly inside `purchaseInput`.

| Fields | Reviewed inputs |
| --- | --- |
| `scenario`, `funding`, `observations` | The three objects from [unsigned preparation](#prepare-the-unsigned-funding-block), including the version-2 scenario and the buyer's own observations |
| `accountBlock`, `expectedPins` | The retained synthetic block with its signature field and the independent commit binding and digests from [payment preparation](#assemble-the-synthetic-original-payment) |
| `query`, `transport` | The lookup request ID and existing proof, plus the three deadlines from the [funding plan](#derive-the-prepare-and-commit-inputs) |
| `inclusion` | Independently selected `transactionHash`, `momentumHeight` and `momentumHash` |
| `provider` | The provider member of a [version-3 RPC cycle](#generate-provider-lookups-from-the-retained-transaction) with its own account and height-two replies and a `pollPlan` |
| `observerPages` | The version-1 checkpoint and lists from [synthetic observer preparation](#build-synthetic-observer-pages) |

The planner derives the unsigned block without exposing the retained
transaction or provider data to the unsigned reader. It compares the hash
with both the commit binding and inclusion, then checks the retained
block and payment bytes. The independently supplied lookup proof must
name the projected grant, request and cost ceiling. No signature is
created or verified.

Review the exact input bytes including any final LF. Both the input and
its expanded representation must fit 16 MiB. Capture the result privately.

```bash
python3 -I -S -B qualification/prepare-clean-candidate.py \
  --selection-sha256 "$REVIEWED_PURCHASE_SHA256" --plan-task-channel \
  < "$PURCHASE_CHANNEL_INPUT" >&3
```

Check the [channel results](#plan-the-task-channel-before-collecting-headers)
and the unsigned observer request. The plan's `selectionSha256` binds
the exact compact input. Keep that input unchanged as `ORIGINAL_REQUEST_INPUT`
for [assembly](#assemble-the-reviewed-channel-in-one-command). Reserializing
it or substituting the expanded request invalidates the review even when
all 17 fixture pins would match.

### Plan the task channel before collecting headers

Use this path when the funding inputs and RPC cycle are already available.
It checks the full buyer budget before the owner collects 100 headers.
The example needs 59,270 service reply bytes plus 6,357 funding reply
bytes. A 65,536-byte output limit passes the service-only projection
and falls 91 bytes short here.

Keep the six request input fields above. Add one top-level `channelInput`
object with `originalPayment` and `rpcCycle` plus either
[`fundingPlan`](#derive-the-prepare-and-commit-inputs) or both
[`prepareInput` and `commitInput`](#generate-the-four-funding-exchanges-from-the-request-plan).
Encode each field as a canonical JSON string. Keep the independent
`inclusion` in `bundleInput`. Pin the entire private input within 16 MiB.
Leave out service headers, binary pins and expanded transcripts.

To [plan the unsigned observer request](#plan-the-unsigned-observer-request)
in the same call, add either `observerReplies` with the exact retained
`replies` string or [`observerPages`](#build-synthetic-observer-pages)
with synthetic page inputs. Supplying both fails. The result then includes
`observerRequest`, `observerRevision` and `attestationVerification` set to
`NOT_ESTABLISHED`. A failed projection stops at `OBSERVER_REQUEST`.
Omitting both preserves the original channel format.

```sh
python3 -I -S -B qualification/prepare-clean-candidate.py \
  --selection-sha256 "$REVIEWED_CHANNEL_INPUT_SHA256" --plan-task-channel \
  < "$SPV_TASK_SCRATCH/channel-input.private.json"
```

Require exit zero, a single `TASK_CHANNEL_PLANNED` line, the reviewed
`selectionSha256` and `expectationsOnly` equal to true. Check these
additional values before continuing.

- `buyerChannelBytes` covers 106 commands and 105 replies including LF.
  The longest line excludes LF. Input reserves full-width service proofs.
  `providerHeaderBytes` reports `funding`, `grantLookup` and `largestService`.
- `fundingCommandsPin` and `fundingRepliesPin` each cover four complete
  lines including their final LF. The raw checkpoint and query stay private.
- `rpcFixturePin` covers the expanded fixture. Review `expectedRpcCalls`
  by route and `minimumProviderJournalBytes` against the selected limits.

A funding or budget refusal at `FUNDING_FRAMES` or a cycle refusal at
`RPC_CYCLE` emits no plan. The planner sends no RPCs and executes no
buyer commands. Keep the planning output private.

To collect raw proof objects instead of formatting each header, first
[export the service batches](#prepare-unsigned-service-batches).
After obtaining the independent responses, use the
[channel assembly command](#assemble-the-reviewed-channel-in-one-command)
to produce the candidate selection, staging plan and manifest together.

### Build synthetic observer pages

For a clean synthetic version-2 or version-3 RPC cycle, supply the complete bootstrap
Momentum and one to four nonempty lists of subsequent Momentums. Keep
the inclusion position in `bundleInput` independent. Here is the channel
input for two consecutive pages ending at heights 104 and 105.

```python
pages = dict(version=1, checkpoint=momentum_103, pages=[[momentum_104], [momentum_105]])
channel_input["observerPages"] = candidate["encode"](pages)[:-1].decode()
```

Use canonical JSON without a final LF. Each page starts after the previous
checkpoint and ends at its own frontier. Preserve the original heights,
parent hashes, timestamps and membership headers. For a single page,
use `pages=[[momentum_104, momentum_105]]`. Changing the boundary changes
the revision and unsigned request. Review the new plan before collecting
an envelope.

With version 2 the generator uses the final confirmed account block from
`rpcCycle.provider.polls`. With version 3 the channel first projects the
grant and funding commands, expands the RPC transcript, then uses its last
lookup result for the observer. The observer must project the same grant.
The planner retains only the reply pin in the plan. A change to earlier
lookup states requires a new review even if the observer request stays
the same. Before inclusion both the account block and
inclusion Momentum are null. Starting at inclusion, each page reports
the depth at its own frontier. The last depth must equal the poll's
confirmation count. The generator rejects inconsistent inputs and caps
both the page selection and the expanded reply array at 262,144 bytes
each (`OBSERVER_PAGES`). The observer and RPC planners still check the
selected authority, membership, payment and original transaction.

Review `observerRepliesPin` in the private channel plan. It covers the
canonical JSON array of generated reply strings without LF. The plan
omits the raw replies. These synthetic replies provide no evidence of a
live chain observation or a verified attestation. For independently
recorded raw replies use `observerReplies` to retain their exact bytes.

### Prepare unsigned service batches

Use a reviewed channel with planned observations. Retain the exact
`TASK_CHANNEL_PLANNED` line including LF and the original input through
EOF. Keep each within 16 MiB. The owner supplies a private capture pipe
on descriptor 3. The command refuses terminal output.

```bash
set -euo pipefail
cat -- "$CHANNEL_PLAN" "$ORIGINAL_REQUEST_INPUT" |
  python3 -I -S -B qualification/prepare-clean-candidate.py --prepare-service-batches \
    --channel-sha256 "$REVIEWED_CHANNEL_SHA256" --batch-size 25 >&3
```

The exporter checks both digests and rebuilds the full channel before
emitting anything. A different projection stops at `CHANNEL_REVIEW`.
Choose an integer batch size from 1 through 100. Keep only a complete
successful capture. With size 25 expect four LF-terminated JSON lines.
With size 33 the last of four lines has one request.

Each line has `version` 1, `authority` set to `NONE`, the reviewed
`channelSha256`, the selected `batchSize`, the funding
`capabilityCommitment` and an ordered `originalRequests` array.
Each string is the exact service request descriptor. Preserve the
inner JSON bytes and the digest of each entire line including LF.
The first request will be reused for replay and recovery. Neither
operation needs another proof. No funding commands, host paths,
observer material or credentials are included.

For the managed owner, the same operation returns a tuple of private
byte strings, one per batch.

```python
lines = candidate["prepare_service_batches"](
    request_bytes, channel_line, service_plan_sha256=reviewed_channel_sha256, batch_size=25,
)
```

Keep each line separate from its returned proof objects. The digest
identifies a group for assembly. It cannot authenticate the response.
The exporter neither handles a signing key nor authorizes signing.

### Prepare unsigned capability messages

The service dispatcher preserves its own field order. The capability
codec uses sorted JSON fields. Use the two private DATA commands below
to obtain the application's exact message bytes. Keep successful output
in separate private captures on descriptor 3. Both commands refuse
terminal output.

First, supply the original purchase material and selection again.
Use the digest of the entire reviewed lookup output including its LF.

```bash
set -euo pipefail
cat -- "$PURCHASE_MATERIAL_LINE" "$UNSIGNED_SELECTION" |
  python3 -I -S -B qualification/prepare-clean-candidate.py \
    --prepare-lookup-message --selection-sha256 "$REVIEWED_UNSIGNED_SHA256" \
    --material-sha256 "$REVIEWED_MATERIAL_SHA256" --lookup-sha256 "$REVIEWED_LOOKUP_SHA256" >&3
```

Expect one LF-terminated JSON line with `version` 1, `authority` set to
`NONE`, `lookupSha256`, `capabilityCommitment`, `proofFields` and
`messageBase64`. A different reproduced lookup fails at `LOOKUP_REVIEW`.

After purchase assembly and channel review, supply the same input as
for [unsigned service batches](#prepare-unsigned-service-batches).

```bash
set -euo pipefail
cat -- "$CHANNEL_PLAN" "$ORIGINAL_REQUEST_INPUT" |
  python3 -I -S -B qualification/prepare-clean-candidate.py --prepare-service-messages \
    --channel-sha256 "$REVIEWED_CHANNEL_SHA256" --batch-size 25 >&3
```

Size 25 yields four lines covering the 100 originals in order. Each
line retains the descriptor batch metadata and replaces `originalRequests`
with `messages` and `batchSha256`. Each message contains `proofFields` and
`messageBase64`. For assembly versions 3 and 4 use the embedded `batchSha256`,
which covers the original descriptor line including LF. Hashing the
message line would identify a different batch. Exact replay reuses the
first original and its existing proof.

Both commands compare the application codec with a second encoding
before writing any output. Decode `messageBase64` using standard Base64
with padding as needed. The decoded bytes are the ASCII domain
`zenon-x402-service-credit-request-v1`, one zero byte and the canonical
UTF-8 request without a trailing LF. `proofFields` supplies `proofVersion`,
`grantId`, `requestId` and `maxCostUnits`. A complete synthetic proof
also requires the matching externally supplied `publicKey` and `signature`.
These commands never generate or verify a signature. The in-memory
example uses inert stand-ins to check assembly and manifest equality.

### Plan the observer timing

If the synthetic observer has selected an issue time but the expiry
is still open, choose the first and last funding checks that must fit.
Include time for preparation and startup through the buyer's last
budget check. Supply a private JSON object with exactly these fields.

| Field | Value |
| --- | --- |
| `version` | Integer 1 |
| `scenario` | The version 2 scenario from the unsigned selection |
| `issuedAt` | Selected issue time in whole Unix seconds |
| `firstStartMs` | Earliest required check in Unix milliseconds, inclusive |
| `lastStartMs` | Latest required check in Unix milliseconds, inclusive |

Review the SHA-256 of the complete input before running the planner.

```bash
python3 -I -S -B qualification/prepare-clean-candidate.py \
  --selection-sha256 "$REVIEWED_RANGE_SHA256" --prepare-observer-timing \
  < "$RANGE_INPUT" >&3
```

Require exit zero and one complete private line. The planner preserves
`issuedAt` and picks the earliest whole second strictly after both
issuance and the last check plus the full funding budget. It checks the
entire requested range against the same window as the acceptance harness.
Only the purchase must also cover the 1050 ms service pause. A range
outside the permitted skew, age, validity or purchase lifetime fails
at `OBSERVER_RANGE` or `OBSERVER_WINDOW`. No partial range is returned.

On the simulated clock, issue second 15, bounds 10000 and 74499, and
a 500 ms budget give expiry second 75. A last check at 74500 needs 76.
The command reads no clock and schedules no work. Review and pin the
resulting timing line before using it with the same scenario below.

### Prepare the observer message

Use the reviewed `TASK_CHANNEL_PLANNED` line and its original input.
Keep the purchase, page boundaries and provider authority unchanged.
The same predicted grant can have different attestation requests.

Select `issuedAt` and `validUntil` in integer Unix seconds. Put just
these two fields and `version` 1 in one private JSON line. For example,
the in-memory fixture uses `{"version":1,"issuedAt":15,"validUntil":75}`.
These times belong to the simulated clock. Review the SHA-256 of the
line including LF and keep the output on a private pipe.

```bash
set -euo pipefail
cat -- "$CHANNEL_PLAN" "$OBSERVER_TIMING_LINE" "$ORIGINAL_REQUEST_INPUT" |
  python3 -I -S -B qualification/prepare-clean-candidate.py --prepare-observer-message \
    --channel-sha256 "$REVIEWED_CHANNEL_SHA256" \
    --material-sha256 "$REVIEWED_TIMING_SHA256" >&3
```

Require exit zero and one complete LF-terminated JSON line. The command
rebuilds the channel and compares the application's message bytes with
an independent encoding. The result binds `channelSha256` and
`observerRevision`. `messageBase64` encodes the complete domain and
payload in standard Base64. `envelopeFields` supplies all fields except
the signature. Pin this entire output line including LF for the return.

Review `fundingStartWindowMs` before collecting responses. `opensAt` is
inclusive and `closesBefore` is exclusive. Both are decimal strings in
milliseconds. They include the funding budget, maximum future skew,
maximum initial age, attestation expiry and purchase expiry with its
service pause. An empty interval or excessive validity stops at
`OBSERVER_WINDOW`. The example allows starts from 10000 through 74499.
The command never reads the current time. A nonempty interval can
already have expired. Staging and runtime retain their own clock checks.

### Assemble the reviewed channel in one command

Use a reviewed `TASK_CHANNEL_PLANNED` line with either `observerPages`
or `observerReplies`. Retain the original request input exactly. The
command takes only the three private file pins. Keep the credential and
both TLS bundles with the task owner.

Prepare a single private UTF-8 JSON line with these seven fields and a
final LF. Review and pin the complete line separately from the channel.
The following example uses the same names as the managed owner calls.

```python
material = dict(
    version=2, serviceHeaderBatches=returned_batches, observerEnvelope=observer_envelope_json,
    profileLimits=dict(recoveryDeadlineMs=recovery_deadline_ms,
                       journalOperationBudgetMs=journal_budget_ms,
                       maximumUnresolvedAgeDays=unresolved_days),
    bootstrapMs=bootstrap_ms, totalMs=total_ms, privatePins=private_pins,
)
material_line = (json.dumps(material, separators=(",", ":")) + "\n").encode("utf-8")
```

For raw proof objects from the [batch export](#prepare-unsigned-service-batches),
use version 3. In the example above replace the first two fields as follows.

```python
material.pop("serviceHeaderBatches")
material.update(version=3, serviceProofBatches=dict(batchSize=25, replies=returned_groups))
material_line = (json.dumps(material, separators=(",", ":")) + "\n").encode("utf-8")
```

Each member of `replies` has exactly two fields. Supply `batchSha256`
as the lowercase SHA-256 hex digest of the corresponding exported line
including LF, and `proofs` as the array of existing version-1 objects.
Each proof contains only `proofVersion`, `grantId`, `requestId`,
`maxCostUnits`, `publicKey` and `signature`. Replies and their proofs
may arrive in any order. Missing, duplicate or foreign groups, a request
in the wrong group, inconsistent public keys or a different binding stop
assembly at `SERVICE_PROOF_BATCHES`. The assembler encodes each checked
object as canonical JSON and unpadded base64url under `ServiceCredit`.
The declared public key must be the same across all 100 responses.
Checking the key against the commitment and verifying signatures remain
separate native preflight steps.

For version 4, keep the version-3 service proof batches. Replace the
entire `observerEnvelope` with the following response to the
[observer message](#prepare-the-observer-message).

```python
material.pop("observerEnvelope")
material.update(version=4, observerResponse=dict(
    issuedAt=issued_at, validUntil=valid_until,
    messageSha256=reviewed_observer_message_sha256, signature=returned_signature,
))
material_line = (json.dumps(material, separators=(",", ":")) + "\n").encode("utf-8")
```

Return the two original timestamps, the digest of the complete message
line and the externally supplied 64-byte signature in canonical unpadded
base64url. The assembler rebuilds the message, compares its digest and
derives the envelope identifiers from the request. A stale message pin
or malformed signature stops at `OBSERVER_RESPONSE`. Matching this pin
checks the association only. Signature verification remains
`NOT_ESTABLISHED` until separately performed by the acceptance preflight.

For version 2, supply one to 100 nonempty arrays in `serviceHeaderBatches`.
Each array holds the exact `ServiceCredit` header strings as returned.
For example, four groups of 25 can arrive in any order. The assembler
reads the declared request ID, grant and ceiling from each canonical
envelope. It requires exactly one match per original, even across groups.
An empty group, duplicate, missing or foreign ID, or a changed binding
stops assembly before output. The check does not verify signatures.

Version 1 still takes `serviceHeaders`, a flat array of 100 strings in
`originalRequests` order. Supply only the field for the selected version.
Versions 1 and 2 preserve the exact header bytes. All four paths use
the first **planned** request for replay and recovery. Changing group
order changes the material pin. For the same headers and other inputs
the three output lines agree.

For versions 1 through 3, `observerEnvelope` is the independent canonical
JSON string without LF. `privatePins` maps `credential`, `providerTls`
and `rpcTls` to their respective `bytes` and `sha256` values. The command
derives the [same profile checks](#prepare-a-candidate-on-the-selected-installation)
as the owner and validates the complete rebuilt channel before output.

Supply the reviewed channel line, the material line and the original
request bytes, in that order. Each is limited to 16 MiB. Both hashes
include the final LF of their respective lines. The channel binds the
remaining bytes through EOF, including any whitespace in the original
request. Do not append a separator. For a shell caller, have the owner
provide a private capture pipe on descriptor 3 before the command.

```bash
set -euo pipefail
cat -- "$CHANNEL_PLAN" "$RESPONSE_MATERIAL" "$ORIGINAL_REQUEST_INPUT" |
  python3 -I -S -B qualification/prepare-clean-candidate.py --assemble-task-channel \
    --channel-sha256 "$REVIEWED_CHANNEL_SHA256" \
    --material-sha256 "$REVIEWED_MATERIAL_SHA256" >&3
```

The output contains private headers and paths. Direct terminal output
is refused. Require successful exits and exactly three LF-terminated
lines. Keep up to 16 MiB for the first line and 256 KiB each for the
other two. Preserve any failed capture separately from usable inputs.

1. The version-4 candidate selection retains the original request bytes
   as a string and maps the headers to request IDs.
2. The version-2 `SYNTHETIC_STAGING_PLANNED` line binds the selection,
   manifest and the 18 planned writes.
3. The version-11 manifest covers all 17 fixtures. The command rebuilds
   the fourteen texts in memory and uses the three supplied binary pins.

Compare the first line's SHA-256 with `selectionSha256` and the third
line's length and SHA-256 with `manifestPin`. Review the second line
independently and keep the complete capture intact for
[staging](#stage-the-complete-channel-output). The command writes no
task files, checks no live installation and neither generates nor
verifies signatures.

### Stage the complete channel output

The owner of the original managed task can pass all three lines in one
byte string. Bound the private capture to 16 MiB plus two 256 KiB lines.
Require success from every pipeline step and retain the assembler's
observed integer exit code. Follow the [installation review](#prepare-a-candidate-on-the-selected-installation)
for the entire staging plan. Supply its independently approved SHA-256
including the final LF. Never derive this approval from the capture at
write time. Keep the [three synthetic inputs](#assemble-all-seventeen-synthetic-inputs-and-the-manifest)
in the owner's private `parts` object.

```python
import runpy

candidate = runpy.run_path(str(repo / "qualification/prepare-clean-candidate.py"))
receipt, file_check = candidate["stage_assembled_channel"](
    task, captured_output, assembly_exit=assembler_exit,
    staging_sha256=reviewed_staging_sha256, parts=parts,
)
```

The reader rejects a nonzero exit, incomplete or extra lines and
mismatched selection, manifest or binary pins before accessing the task.
The owner then rebuilds the manifest and staging plan and requires an
exact match before writing. The installation, time and capacity checks
and the file readback are the same as for `stage_and_check_installation`.
The manifest goes first and the credential last. Readback checks only
metadata for the three binary files. Preserve any partial writes or
failed readback in the task and never retry in place.

### Assemble a candidate from a reviewed service plan

Keep the exact input bytes and review the entire planning output before
collecting headers. Take the SHA-256 of the single output line including
its final LF. This binds the exact input digest, projected grant, ordered
requests and size estimates. The hash of just `requestPlan` will fail.

Supply these fields in one private version-4 selection within 16 MiB.

| Field | Contents |
| --- | --- |
| `version` | Integer 4 |
| `requestInput` | Exact UTF-8 text passed to `--plan-service-requests` or `--plan-task-channel`, preserving any final LF |
| `servicePlanSha256` | Reviewed lowercase SHA-256 of the complete `TASK_SERVICE_REQUESTS_PLANNED` or `TASK_CHANNEL_PLANNED` line |
| `serviceHeadersById` | Object mapping each of the 100 planned request IDs to its exact service authorization string. No extra entry for replay |
| `bundleInput` | For a channel plan supply only `profilePlan`. For a service-only plan also supply `originalPayment`, `rpcCycle` and either `fundingPlan` or both `prepareInput` and `commitInput`. Omit `observerRecordKey` from the profile plan |
| `observerInput`, `privatePins`, `bootstrapMs`, `totalMs` | Same independent observations, three binary pins and time budgets as version 3 |

Review the complete candidate selection and use its own digest with
`--selection-sha256` for manifest preparation and either staging plan.
Every rebuild uses the host receipt, source digest, profile templates
and funding identity from `requestInput`. It runs both projections again
and matches the entire reviewed line. It joins headers by ID in planned
order, regardless of JSON member order. Version 3 remains available for
callers that supply their own `requestPlan` and ordered `serviceAuthorizations`.

If the request includes `channelInput` or `purchaseInput`, all funding and RPC fields come from those
reviewed bytes. Even identical copies in the outer selection are refused.
The final funding pins, RPC pin, route counts, journal requirement and
output length must match the projection. The input and longest line must
fit the projected budgets. Inert example headers can be shorter.

With `channelInput.observerPages` or `purchaseInput.observerPages`, supply only `request` and `envelope`
in `observerInput`. Assembly regenerates the replies and checks their
pin against the plan. Supplying another copy of the replies fails.
With `channelInput.observerReplies`, supply the complete `observerInput`
including the exact same `replies` string, even if a change would leave
the same grant ID. Both paths require the retained `request` to match
`observerRequest` byte for byte.
The preparer also compares the replayed observer revision with the plan.
Any mismatch stops at `PLANNED_OBSERVER`. The envelope remains independent.

The observer independently supplies the transaction hash, Momentum
height and Momentum hash. All three must match the planned position.
After building the version-11 manifest the tool compares every emitted
request string and header with the planned pair. The reader also requires
an exact replay of the first input. A plan digest or ID set mismatch
stops at `SERVICE_PLAN`, a different observed position at `PLANNED_INCLUSION`
and a final pair mismatch at `PLANNED_REQUESTS`. No partial candidate is
emitted. Preparation checks the header structure and request bindings.
Proof verification and execution remain separate.

### Stage the reviewed manifest and fourteen texts together

For a task with no registered manifest, use the same private selection
to calculate the logical bytes for all fifteen writes.

```sh
python3 -I -S -B qualification/prepare-clean-candidate.py \
  --selection-sha256 "$REVIEWED_CANDIDATE_INPUT_SHA256" --staging-plan \
  < "$SPV_TASK_SCRATCH/candidate-selection.private.json"
```

Require a zero exit and `CLEAN_STAGING_PLANNED`. This mode includes the
manifest in the host capacity check. `stagingBytes` covers the manifest
and fourteen texts. `separateBytes` covers only the three declared binary
sizes. Budget separately for those files, captures, filesystem overhead
and other task allocations. Neither command writes files or reserves space.

Review the compact selection, the first line of the generated version-2
stream including LF and the complete manifest independently. The module's
`prepare_candidate(stream, selection_sha256)` returns the manifest bytes
and stream bytes in that order. Compare the three reviewed digests with
`selectionSha256`, `headerPin.sha256` and `manifestPin.sha256`. Keep the
reviewed values separate from the input used for staging.

Only the owner of an authorized open task with the selected private store
directories already prepared can stage the files. Supply a fresh binary
stream over the same compact selection.

```python
import runpy

candidate = runpy.run_path(str(repo / "qualification/prepare-clean-candidate.py"))
inputs = candidate["reviewed_candidate_inputs"](
    stream, task_scratch=task.scratch, selection_sha256=reviewed_candidate_input_sha256,
    header_sha256=reviewed_header_sha256, manifest_sha256=reviewed_manifest_sha256,
)
receipt = candidate["RUNNER"]["stage_clean_fixtures"](task, **inputs)
```

The owner rebuilds the frames, checks the three digests, and rechecks the
source plan, private directories, device, free space and destinations before
writing. The task manager enforces exclusive writes and its own quota.
The owner reads back the manifest immediately and again after checking
all fourteen texts. Require `CLEAN_CANDIDATE_STAGED`, 15 files, the reviewed
manifest pin and the planned byte count. Registration is sequential.
Propagate failures out of the task context and preserve partial output.
Never retry over it.

This path leaves the credential and both TLS inputs separate. For an
already registered manifest use the existing three-frame path below.

### Check a fresh task before collecting responses

For a clean v11 run with an approved Linux installation, the owner can
check the empty managed task before requesting any synthetic responses.
Use the same task for staging. If the first two responses are already
available, run this check just before the single-use staging call instead.
Keep the observation and any capacity diagnostics private.

```python
import runpy

generator = runpy.run_path(str(repo / "qualification/generate-clean-fixtures.py"))
host = dict(node_path=str(target_node), runtime_pin=reviewed_node_pin,
            source_pins_sha256=reviewed_source_pins_sha256,
            reserved_bytes=reserved_bytes, max_database_bytes=max_database_bytes)
check = generator["check_fresh_task"](task, **host, mark_stage=record_stage)
```

Supply a stage recorder that retains just the last stage name. The check
compares both catalogs and all 404 installed files, including 77 package
manifests, against the [reviewed plan](#check-the-full-package-selection-before-g1).
It reads the target ELF without executing it. The task must support
registered writes and preservation. Its private scratch must be empty
and have the same device and inode before and after the scan.

| Last stage on refusal | What to inspect |
| --- | --- |
| `FRESH_TASK` or `FRESH_TASK_IDENTITY` | Linux task interface, scratch binding, ownership, contents and identity |
| `PACKAGE_404_MISSING` (example) | Entry 404 in the reviewed package order |
| `RUNTIME_MATCH` | Target ELF and independently selected binary pin |
| `LAYOUT_DEVICE` or `LAYOUT_SPACE_READ` | Device number, current directory or filesystem measurement |
| `LAYOUT_CAPACITY` | Read `required_bytes`, `available_bytes` and `shortfall_bytes` on `generator["LayoutCapacityError"]`, then propagate the exception |

`FRESH_TASK_INPUTS_MATCHED` records a point-in-time observation.
`layoutRequiredBytes` includes 10 GiB, reservations, twice the database
limit, 65,536 bytes and room for two inventory copies. It excludes the
later fixture set and manifest. This call reserves no space, checks no
task quota and creates no files. It cannot establish module admission or
Linux acceptance. Staging repeats the checks and only uses a host receipt
obtained after layout registration. Propagate all refusals to the owner.

#### Space checks during fixture collection

The fresh v11 and v12 generators check space before the first review
and on both sides of the block and grant lookup readers. They add the
two bound profiles and three framed private inputs to the spending
requirement. The profile sizes exclude the two transport newlines.
The empty-task layout check still applies separately.

After projection, the generator can also count the RPC fixture, the
funding command prefix and the full reply transcript. This transcript
already includes funding replies. The service headers can be shorter
than their projected maximum. The generator checks this larger minimum
before each layout write and against the host receipt after registration.
Standalone channel planning without those three private inputs includes
the profiles, RPC fixture and transcript bytes only.

Before channel review, the managed generator checks the host receipt
against the same minimum including private inputs. It measures the budget
directory again between callbacks, including before collecting the 100
service responses.

Before staging review, the generator switches to the exact size of all
17 inputs and the selected v11 or v12 manifest. Each registered write
still checks the floor plus the bytes left to write.

| Stage | Observation |
| --- | --- |
| `PURCHASE_CAPACITY` | The task has room for layout registration but cannot cover both profiles and the three private inputs. |
| `CHANNEL_CAPACITY` | A layout measurement or the host receipt falls short of the projected channel minimum. |
| `SPENDING_SPACE_READ` | The host could not validate the spending directory or measure available space. |
| `SPENDING_CAPACITY` | The host rechecked directory identities and measured less than the spending floor plus reservations. |
| `FIXTURE_SPACE_READ` or `STAGING_SPACE_READ` | The directory, device or filesystem measurement failed. No shortfall can be inferred. |
| `FIXTURE_CAPACITY` | Live space fell below the requirement during collection or review. |
| `STAGING_CAPACITY` | Check the plan or remaining write budget. The final check still requires the full spending reserve after the last write. |

For a measured refusal, `generator["CapacityError"]` carries
`required_bytes`, `available_bytes` and `shortfall_bytes`. Before assembly
the shortfall is a minimum. A matching observation reserves no space.
Preserve any inventory and partial writes and propagate the failure.

### Check a fresh purchase before acquiring a task

Use Python 3.10+ and Node 24 at the repository root. Rehearse the
input check with the built-in DATA example first.

```sh
python3 -I -S -B qualification/check-clean-preparation.py --fresh-example
```

Expect `FRESH_INPUTS_DATA_MATCHED`, `example: true`, 100 originals and
four planned service batches. The example extracts the unsigned inputs
from the existing DATA reference. It supplies no response to the checker.

To start from one editable document, direct each command's file
descriptor 3 to a **separate private capture** under the owner's storage
policy. Both commands refuse terminal output. Keep the captures out of
logs and discard no evidence on failure. Use only complete output from
a successful command.

```bash
python3 -I -S -B qualification/prepare-fresh-inputs.py --template >&3
```

The template uses built-in DATA only and ignores stdin. Edit its
`options` and `selection` objects together for a **new synthetic**
purchase. Replace the example identities, timing, observations and
policy with independently selected inputs. Keep nested JSON strings
as strings. Never include secrets, responses or host paths. Keep the
existing two-input route below for previously pinned selection bytes.
Reformatting such a selection can change its digest.

#### Start with public fixture identities and a funding window

For a new v11 purchase, use the following command **in place of**
`--template` to avoid editing the repeated payer fields, capability
commitments and observer record digest by hand. Supply a reviewed UTF-8
JSON object of at most 128 KiB. Version 1 takes exactly the common fields
below. Version 2 adds `ports`. Version 3 requires the version 2 fields
plus `workload` and `batchSize`. Version 4 requires the version 3 fields
plus `limits` and accepts an optional `confirmation` object.

| Field | Value |
| --- | --- |
| `version` | Integer 1 through 4 |
| `payerAddress` | Zenon user address of the synthetic payer |
| `payerPublicKey` | 32 public bytes in padded standard Base64 |
| `capabilityPublicKey` | 32 public bytes in unpadded Base64url for lookup and service requests |
| `observerPublicKey` | 32 public bytes in unpadded Base64url for the synthetic observer |
| `publicCaPem` | One public CA certificate in ASCII PEM with LF endings, including the final LF, at most 6,144 bytes |
| `firstStartMs`, `lastStartMs` | Inclusive Unix millisecond bounds for the funding checks |

The original grant query encodes the **entire PEM** as Base64. Its
8,192-character limit includes the encoded delimiters and line breaks.
The public input reader checks the size before building a template.
This check does not validate a certificate or establish TLS trust.

Version 1 uses HTTPS port 4443, buyer RPC port 4444 and provider RPC
port 35997. For versions 2 through 4, add one member
such as `"ports": {"https": 30443, "buyerRpc": 30444, "providerRpc": 30445}`.
Supply exactly three distinct integers from 1024 through 65535. All
three addresses stay on IPv4 loopback. Preparation opens no sockets
and makes no claim that the ports are available.

The HTTPS port determines the funding URL. The builder derives both
offers' resource binding from that URL and the existing resource ID
before preparing the purchase. For a different port, start a fresh
template and review it before collecting any responses. Editing only
the HTTPS port in an existing document leaves the previous binding in
place and fails conversion. Do not reuse earlier proofs or checkpoints.

To choose all 100 requests up front, set `version` to 3 or 4 and add
`workload` and `batchSize` alongside `ports`. The first request
also selects exact replay and recovery. To set individual ceilings,
use the [explicit originals form](#plan-service-requests-from-the-task-templates)
inside `workload`. Supply exactly 100 distinct synthetic IDs. The integer
`batchSize` (1 through 100) groups the service proof requests.
Versions 1 and 2 keep the example workload and groups of 25.
Pin the entire public document again after any edit.

Use three distinct, disposable public values. Keep private keys, the
credential, TLS frames and all responses out of this input. The tool
cannot detect a private value mislabeled as a public field.

```bash
python3 -I -S -B qualification/prepare-fresh-inputs.py \
  --public-template-sha256 "$REVIEWED_PUBLIC_INPUTS_SHA256" < "$PUBLIC_INPUTS" >&3
```

The digest covers the exact input bytes. The command checks the payer's
address against the declared public bytes and fills the spending account,
both holder IDs and the simulated account reads. It preserves the Momentum
producers, offer and price. It derives the capability commitment for both
selections and binds the buyer's authority digest to the updated observer
record. The schedule calculation below sets `issuedAt` and checks both
bounds. The PEM check covers framing and encoding only.

The result is **one editable document**. Review the generated identities,
ports, resource binding, unchanged example terms, observations, timing and limits. Use
`--document-sha256` on the reviewed result before
[collecting responses](#prepare-a-complete-purchase-before-opening-a-task).
The template supplies no proof of key ownership, certificate trust,
signature verification or Linux acceptance.

#### Rehearse a new public selection and capture the pair in one command

For a new synthetic purchase using the example terms, pass the same
reviewed public input directly to the rehearsal. Use version 3 for a
custom workload or version 4 to also set budgets. Use a fresh private
capture on descriptor 3 and keep standard error separate.

```bash
python3 -I -S -B qualification/prepare-fresh-inputs.py \
  --rehearse-public-sha256 "$REVIEWED_PUBLIC_INPUTS_SHA256" < "$PUBLIC_INPUTS" >&3
```

The command derives the public template and runs the
[full v11 rehearsal](#rehearse-all-17-inputs-from-a-fresh-purchase)
on its two canonical lines. It uses the capability public bytes from
the pinned input. It compares the rebuilt manifest, funding window and
18 planned writes in memory before emitting either line.

Require both exit zero and a single `FRESH_REHEARSAL_DATA_MATCHED`
summary on standard error with `example: false`, `host: SIMULATED`
and `G1: OPEN`. Standard output contains only the private options and
unsigned selection, byte for byte as produced by converting the
unchanged template. Preserve an incomplete capture on failure and do
not use it as input.

Review the terms, identities, ports and timing in the pair. Independently
pin each line including its LF before using the owner's `read_fresh_inputs`.
The rehearsal collects no responses and exports no placeholder proofs
or runnable manifest. For versions 3 and 4, confirm the workload and batch size
on the first line and the expected `serviceBatches` count in the summary.
For changes beyond the public selection, use the editable
template and rehearse the reviewed pair separately.

With an empty managed task already available, keep the three reviewed
digests and [stage directly from the public input](#stage-a-rehearsed-public-selection-in-the-owner).

##### Try the version 3 rehearsal in memory

Run this example from the checkout with Bash, Python 3.10 or later
and Node 24. The public key fields use repeated bytes and the PEM contains
only the word `DATA`. They cannot establish a TLS session or authorize
a purchase. The pipe counts the output lines without saving them.
Use the private capture above for your own reviewed inputs.

```bash
set -o pipefail
python3 -I -S -B qualification/prepare-fresh-inputs.py \
  --rehearse-public-sha256 eca30157ac0688df3fea9dbf6102deca965cf4b18738cad92c1f17d45298ddad <<'JSON' | wc -l
{
  "version": 3,
  "payerAddress": "z1qrg50pxpgvxg63p6npns4ehp63ejpa47e2zuph",
  "payerPublicKey": "KioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKio=",
  "capabilityPublicKey": "-fn5-fn5-fn5-fn5-fn5-fn5-fn5-fn5-fn5-fn5-fk",
  "observerPublicKey": "9fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fU",
  "publicCaPem": "-----BEGIN CERTIFICATE-----\nREFUQQ==\n-----END CERTIFICATE-----\n",
  "firstStartMs": 1800000000000,
  "lastStartMs": 1800000064499,
  "ports": {"https": 30443, "buyerRpc": 30444, "providerRpc": 30445},
  "workload": {"firstRequestId": "batch.0", "remainingIdPrefix": "batch.", "maxCostUnits": 3},
  "batchSize": 11
}
JSON
```

Expect exit zero, a line count of 2 and a summary with 100 originals,
one replay, ten service batches and 18 planned writes. The last batch
contains only `batch.99`. The rehearsal leaves G1 open.

##### Choose disk limits and confirmation timing in version 4

Run this example from the checkout with the same prerequisites as above.
It uses inert public bytes and counts the two output lines in memory.
After any edit, review and pin the entire JSON again, including its final LF.

```bash
set -o pipefail
python3 -I -S -B qualification/prepare-fresh-inputs.py \
  --rehearse-public-sha256 c1cec7d6aa1489409b2a2dd83ef1248b87b726adbf2ccfbff7c6369cd5850725 <<'JSON' | wc -l
{
  "version": 4,
  "payerAddress": "z1qrg50pxpgvxg63p6npns4ehp63ejpa47e2zuph",
  "payerPublicKey": "KioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKio=",
  "capabilityPublicKey": "-fn5-fn5-fn5-fn5-fn5-fn5-fn5-fn5-fn5-fn5-fk",
  "observerPublicKey": "9fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fU",
  "publicCaPem": "-----BEGIN CERTIFICATE-----\nREFUQQ==\n-----END CERTIFICATE-----\n",
  "firstStartMs": 1800000000000,
  "lastStartMs": 1800000060000,
  "ports": {"https": 30443, "buyerRpc": 30444, "providerRpc": 30445},
  "workload": {"firstRequestId": "batch.0", "remainingIdPrefix": "batch.", "maxCostUnits": 3},
  "batchSize": 11,
  "limits": {
    "reservedBytes": "8388608",
    "maxDatabaseBytes": 2097152,
    "bootstrapMs": 7500,
    "totalMs": 60000,
    "fundingDeadlineMs": 3000,
    "serviceDeadlineMs": 3000,
    "recoveryDeadlineMs": 3000,
    "journalOperationBudgetMs": 1800
  },
  "confirmation": {
    "beforeConfirmation": ["MISSING", "PENDING"],
    "requestDeadlineMs": 2500,
    "requestResponseDeadlineMs": 2300,
    "idleSocketDeadlineMs": 2400,
    "closeGraceMs": 3000
  }
}
JSON
```

Supply all eight limits together. Use unsigned decimal text without
leading zeros for `reservedBytes` and integers for the other limits.
`maxDatabaseBytes` must be a multiple of 4096 from 65536 through
4194304. The example requires 10,750,066,688 free bytes **after**
staging (10 GiB plus the reserve, two database allowances and 65536).
The sum must fit a signed 64-bit integer. The rehearsal simulates the
device and available space. The host still checks both on admission.

Set `bootstrapMs` from 1002 through 60000 and each of the four operation
budgets from 1 through 60000 ms. The minimum `totalMs` is the funding
deadline plus 2053 ms for the service pause and history startup.
The ceiling is 120000 ms. The profile and observation checks can
further constrain these values. The builder schedules the issue second
using the selected funding deadline and refuses an impossible start
range without shortening it.

Omit `confirmation` for the example's immediate confirmation and transport
defaults. Otherwise supply all five fields. Each `MISSING` or `PENDING`
adds a one-second wait before the final confirmed lookup. The four
transport limits are integers from 1 through 60000 ms. In this example
the funding, client request, provider response and idle deadlines must
all exceed 2000 ms. The client deadline applies to both funding and
service requests. The provider's close grace must cover the response
deadline. The existing offer and RPC transcript limits still apply.

Both rehearsals check the rebuilt profiles, disk requirement, manifest
timing and ordered post-publication replies against the selection
before returning the private pair. The clean summary reports 100 originals,
one replay and ten batches. The [refusal rehearsal](#rehearse-a-fresh-payment-mismatch)
keeps those counts under `reference`. Its own exchange ends after four
command and reply pairs with zero planned provider activations.
These checks measure no host latency and do not establish native acceptance.

#### Convert a reviewed template to the private input pair

Review the exact UTF-8 document (at most 32 MiB) and its SHA-256.
The converter checks that digest before parsing, rejects duplicate
members and non-integer JSON numbers, and runs the full fresh input
check before writing either line. It supplies no missing values.

```bash
python3 -I -S -B qualification/prepare-fresh-inputs.py \
  --document-sha256 "$REVIEWED_DOCUMENT_SHA256" < "$FRESH_DOCUMENT" >&3
```

If the synthetic observer has **no selected issue time**, use the
following alternative for the second command. Remove `issuedAt` and
`validUntil` from `options`. Set `firstStartMs` and `lastStartMs` to
the inclusive Unix millisecond range of the required funding checks.
Include time for preparation and startup. The template times belong to
the simulated clock. Review and pin the edited document again.

```bash
python3 -I -S -B qualification/prepare-fresh-inputs.py \
  --schedule-sha256 "$REVIEWED_SCHEDULE_SHA256" < "$SCHEDULE_DOCUMENT" >&3
```

This mode proposes `issuedAt` in the whole second containing the first
check. If necessary it advances issuance by the minimum number of seconds
allowed by the provider's future skew to cover the last check plus the
full funding budget. It preserves both requested bounds. The existing
[observer planner](#plan-the-observer-timing) derives expiry and checks
purchase lifetime including the service pause. An explicit issue time,
a fixed expiry or an impossible range stops conversion without a pair.

For example, on the simulated clock, bounds 10000 and 74499 with a
500 ms funding budget require coverage through millisecond 74999.
With a maximum initial age of 60 seconds and 300 seconds of validity,
the earliest usable issue second is 14. That needs four seconds of
future skew. Check the proposed time against the observer's own policy
before accepting the output. Neither mode reads the clock, changes
the purchase terms, issues an attestation or schedules execution.

In either mode the second capture contains canonical options followed by the unsigned
selection, each on one LF-terminated line of at most 16 MiB. Review and
pin each line independently, including its LF. Use that same capture
for the check below and the owner's `read_fresh_inputs` call. The
document digest grants no approval for either line or for execution.

```bash
python3 -I -S -B qualification/check-clean-preparation.py \
  --fresh-inputs-sha256 "$REVIEWED_OPTIONS_SHA256" \
  --selection-sha256 "$REVIEWED_UNSIGNED_SHA256" < "$FRESH_PAIR"
```

For a new synthetic purchase, keep the exact private
[unsigned selection](#prepare-the-unsigned-funding-block) and prepare
one separate options line. Use the [independent observations](#prepare-a-first-clean-fixture-set-from-the-unsigned-selection)
with either a full inclusion or just its position. Choose the
[workload](#try-a-custom-g1-workload-in-memory), policy, limits and
[timing](#plan-the-observer-timing) for that purchase.

```python
import json

options = dict(
    version=1, requestId=chosen_grant_read_id, observations=observations,
    workload=workload, batchSize=25, profileLimits=profile_limits,
    reservedBytes=reserved_bytes, maxDatabaseBytes=max_database_bytes,
    bootstrapMs=bootstrap_ms, totalMs=total_ms, issuedAt=issued_at,
    firstStartMs=first_start_ms, lastStartMs=last_start_ms,
)
line = (json.dumps(options, sort_keys=True, separators=(",", ":"), ensure_ascii=False) + "\n").encode()
```

Use a decimal string for `reservedBytes` and an integer for
`maxDatabaseBytes`. For a fixed expiry replace both start bounds with
`validUntil` in seconds. Review each input and its SHA-256 separately.
Include the LF in the options digest. Each input is limited to 16 MiB.
Pass the options first, then the unchanged selection through EOF.

```bash
set -euo pipefail
cat -- "$FRESH_OPTIONS_LINE" "$UNSIGNED_SELECTION" |
  python3 -I -S -B qualification/check-clean-preparation.py \
    --fresh-inputs-sha256 "$REVIEWED_OPTIONS_SHA256" \
    --selection-sha256 "$REVIEWED_UNSIGNED_SHA256"
```

Require exit zero, `FRESH_INPUTS_DATA_MATCHED` and `example: false`.
The check decodes the profiles with simulated storage paths and a
placeholder device, projects the unsigned block, then checks the
observer pages and [provider reads](#check-provider-observations-before-the-first-response).
At `LOOKUP_TRANSPORT`, check that the handshake fits the request and
that the request plus close grace fits the buyer's service deadline.
No input, transaction hash or path appears in the summary.

If the response sources work independently of the installation, the
owner can [collect every response before opening a task](#prepare-a-complete-purchase-before-opening-a-task).
For responses that require an already checked Linux host, use the
following route instead.

Inside the trusted owner, read the same two inputs from a fresh stream
with the same pins. Pass the returned keyword arguments directly to
either fresh generator. For example, with the host inputs, readers and
review functions from the [managed example](#prepare-all-17-inputs-in-one-fresh-task),
use the following call for v11.

```python
checked = generator["read_fresh_inputs"](
    stream, inputs_sha256=reviewed_options_sha256, selection_sha256=reviewed_unsigned_sha256,
)
receipt, file_check = generator["generate_fresh_clean_fixtures"](
    task, **checked, node_path=str(target_node), runtime_pin=reviewed_node_pin,
    source_pins_sha256=reviewed_source_pins_sha256, parts=parts, mark_stage=record_stage,
    **readers, **reviews,
)
```

The result carries the original position and timing choices. The owner
checks them again with the actual installation, paths, device, capacity
and clock. No review is granted by the input check. It collects no
responses, stages no files and leaves G1 open.

### Rehearse all 17 inputs from a fresh purchase

Run the full v11 preparation in memory with the built-in example first.
It binds a full-width public placeholder to both selections in the example.

```sh
python3 -I -S -B qualification/check-clean-preparation.py --rehearse-fresh --fresh-example
```

For a custom rehearsal, use the reviewed [fresh pair](#convert-a-reviewed-template-to-the-private-input-pair)
unchanged. Prepend one line containing only the synthetic public
`capabilityPublicKey` from the public inputs (43 unpadded Base64url
characters and one LF). The selection contains its commitment. A
different key fails the check. Never supply a private key, credential,
TLS frame or real response. The two digests still cover just the original
options and selection, including their respective line endings.

```bash
set -euo pipefail
cat -- "$PUBLIC_CAPABILITY_LINE" "$FRESH_PAIR" |
  python3 -I -S -B qualification/check-clean-preparation.py --rehearse-fresh \
    --fresh-inputs-sha256 "$REVIEWED_OPTIONS_SHA256" \
    --selection-sha256 "$REVIEWED_UNSIGNED_SHA256"
```

Require exit zero, `FRESH_REHEARSAL_DATA_MATCHED` and `example: false`
for the custom run. The check builds a simulated funding transcript,
lookup, service batches and observer response. It rebuilds the manifest,
compares the complete staging plan and funding window, then checks all
18 planned writes (manifest plus 17 inputs), 106 buyer commands, 105
expected replies, the ordered 100 requests, exact first-request replay
and the recovery plan for all 100 originals. A failed check emits no
success summary.

The byte counts describe the simulated channel and files. Host paths,
device, runtime, space and private inputs are placeholders. The checker
uses fixed zero bytes for responses. It exports no fixtures and makes
no review decisions for the owner. It cannot establish signature validity,
real disk capacity, installed package admission, restart behavior or G1.
For real preparation, use the original pair **without** the extra public
line and obtain every review and response independently.

#### Rehearse a fresh payment mismatch

To inspect the expected refusal for a new synthetic purchase, select
the refusal before collecting any responses. Start with the example
or use an independently reviewed input pair for this case.

```sh
python3 -I -S -B qualification/check-clean-preparation.py --rehearse-fresh-refusal --fresh-example
```

For a private pair, replace `--rehearse-fresh` with
`--rehearse-fresh-refusal` in the pipeline above. Keep the public
capability line, both digests and all other arguments unchanged.
For a new [public selection](#rehearse-a-new-public-selection-and-capture-the-pair-in-one-command),
use the following command with a fresh private capture on descriptor 3.

```bash
python3 -I -S -B qualification/prepare-fresh-inputs.py \
  --rehearse-public-refusal-sha256 "$REVIEWED_PUBLIC_INPUTS_SHA256" < "$PUBLIC_INPUTS" >&3
```

Both commands require exit zero and report `FRESH_HANDOFF_REFUSAL_DATA_MATCHED`.
The public selection command sends the summary to stderr and only the
two unsigned input lines to the private capture. They have the same
format and bytes as the clean projection of those inputs. The choice
of owner entry point determines which manifest can be staged.

Inspect `reference` for the v11 workload and exact replay. The checker
rebuilds the v12 selection with the separate channel CLI and compares
the complete manifest, plan and all 17 unchanged fixture files in memory.
`expectedHandoff` describes four command and reply pairs ending in
`PAYMENT_HASH_MISMATCH` with zero planned provider activations.
No application ran and no response was collected. Never use the
placeholder material as a response to a real review.

### Prepare a complete purchase before opening a task

Use this path for a new synthetic non-DP v11 purchase. Give the trusted
owner the same private stream checked above, starting at the options
line. It accepts either a fixed expiry or a requested start range. The
owner builds the three compact purchase inputs in memory, so there is
no intermediate file to assemble or transfer.

```python
import runpy

generator = runpy.run_path(str(repo / "qualification/generate-clean-fixtures.py"))
stage = generator["prepare_clean_from_fresh_inputs"](
    stream, inputs_sha256=reviewed_options_sha256, selection_sha256=reviewed_unsigned_sha256,
    source_pins_sha256=reviewed_source_pins_sha256,
    read_block=read_block, read_lookup=read_lookup,
    read_service_batch=service_responses_for, read_observer=observer_response_for,
    review_unsigned=review_unsigned, review_block_return=review_block_return,
    review_commit_plan=review_commit_plan, review_lookup=review_lookup,
    review_observations=review_observations, review_messages=review_messages,
    review_observer=review_observer, mark_stage=record_stage,
)

# Acquire a fresh managed task only after the first call succeeds.
receipt, file_check = stage(
    task, node_path=str(target_node), runtime_pin=reviewed_node_pin, parts=parts,
    review_channel=review_channel, review_staging=review_staging,
)
```

1. Check the pinned source plan and both input digests before the first
   response. Use the [block and lookup readers](#prepare-a-first-clean-fixture-set-from-the-unsigned-selection)
   and independent reviews. For an inclusion position, inspect the derived
   transaction hash in the complete observation line.
2. In `review_messages`, check the [private message plan](#plan-the-remaining-messages-before-acquiring-a-task)
   against the reviewed purchase, ordered workload and observer window.
   Return its independently approved lowercase SHA-256 including the LF,
   or raise. The generator checks this digest before requesting any service
   responses. It copies and matches [each batch](#collect-service-batches-separately-from-the-observer)
   before requesting the next, then collects the single observer response.
3. The returned [single-use staging call](#bind-the-reviewed-messages-to-a-fresh-v11-task)
   checks the installation and clock. It calls `review_observer` on the
   full export only after the actual channel review. It never calls the
   response sources again. Preserve partial work on refusal.

The input checker remains independent of the wall clock. The first call
above can collect responses before the funding window opens. It checks
the preparation host's clock against the exclusive `closesBefore` bound
before the first review, around the block and lookup readers, before
each service batch and the observer, and before returning the staging
call. This bound reserves the funding budget and accounts for the
purchase expiry, service pause, observer expiry and maximum initial age.
For example, with expiry at 75 seconds, a 500 ms funding budget and no
earlier constraint, collection can finish at 74,499 ms. At 74,500 ms
it stops at `FUNDING_WINDOW`.

Recording the response stage can itself take time. The generator samples
the clock again after the recorder returns and before requesting a block,
lookup, service batch or observer response. It compares whole milliseconds
across collection and the transfer to the single-use staging call. Equal
samples are allowed. A backward step, unavailable clock or invalid sample
stops the operation at `FUNDING_WINDOW`. The stage name alone does not prove
that the reader was called.

Allow time for collection and staging when choosing the start range.
The clock checks cannot cancel an in-flight reader or recover a response
already requested. A late return stops further collection without an
automatic retry. The Linux task owner checks the window again at staging.
The first call reads no installed packages, private frames or task
directories. Neither call generates keys, signs requests or runs the
applications.

#### Reserve a staged check in the original task

To prepare one command directly from the reviewed manifest, choose
one of these modes when calling `stage`. Use a separate task for each
mode. Both v11 and v12 support this step without a database exchange.

| `staged_check` | Registered files | What the command would run with separate approval |
| --- | ---: | --- |
| [`preflight`](#check-staged-proofs-before-starting-the-applications) | 5 | The Node proof check |
| [`offer-refusal`](#check-a-staged-offer-refusal-before-opening-stores) | 9 | The proof check and one buyer invocation with the changed public offer |

Use this call in place of the two-result example above. Include the
manifest pin in the independent staging review. Keep the task open and
allow time for a second file check inside the start window.

```python
receipt, file_check, reserve_once = stage(
    task, node_path=str(target_node), runtime_pin=reviewed_node_pin, parts=parts,
    review_channel=review_channel, review_staging=review_staging,
    staged_check="preflight",
)

# Once opensAt is reached, before closesBefore, in the same owner process.
command, finish = reserve_once(python=reviewed_python)
```

The reservation reads the original manifest digest from the reviewed
plan. It rechecks the task directories, staged inputs, runtime, source
and package pins, device, capacity and window. It registers outputs
without launching the command. Follow the selected mode's capture and
completion instructions with this exact pair. Do not reserve again.

`CHECK_SELECTION` rejects other modes and combinations with
`prepare_stores`. The `CHECK_` stages use the same directory, space,
device and time checks as the `STORE_` stages below, without requiring
`exchange_registered`. A failed attempt consumes the reservation
callback. Preserve any files already registered and propagate the error.

#### Defer the clean store reservation until the start window

To prepare one managed command in the original v11 task, select its
scope at staging. The generator passes the reviewed manifest digest
directly to the selected owner function. The default call still returns
just the receipt and file check. The v12 refusal flow and `staged_check`
cannot be combined with a store reservation.

| `prepare_stores` | Capture files | Last step if separately approved and launched | Requires `exchange_registered` |
| --- | ---: | --- | --- |
| [`payer-only`](#stop-after-creating-the-managed-payer) | 16 | Retain the empty payer after preflight and public offer refusal | No |
| [`journal-setup`](#initialize-the-empty-provider-journal-under-task-ownership) | 16 | Retain the payer, then initialize and retain the empty journal in the owner | No |
| [`owner-stores`](#reserve-the-managed-store-channels) | 57 | Complete the managed clean exchange and recovery | Yes |

```python
receipt, file_check, reserve_once = stage(
    task, node_path=str(target_node), runtime_pin=reviewed_node_pin, parts=parts,
    review_channel=review_channel, review_staging=review_staging,
    prepare_stores="payer-only",
)

# Keep the original task open. Call once inside the reviewed start window.
command, run_once = reserve_once(python=reviewed_python)
```

Stop here for review. Both setup modes use the same payer command.
Keep the returned `run_once` with its command because the journal step
belongs to the owner. Each attempt needs a fresh task. Never reuse a
setup database or promote a setup into a full run.

The named modes require the task's write, preserve, record, run and
protected object lookup operations. Only the full mode replaces live
journal state. If the required operations are missing, the generator
refuses the selection without switching modes. For a purchase collected
before task acquisition these checks start at staging. To check the
owner before collecting responses, use the [fresh task entry](#prepare-all-17-inputs-in-one-fresh-task).

A custom `prepare_stores` callback still receives the original task and
the keyword `manifest_sha256`. It must only prepare owner resources and
return the unlaunched reservation. Use `reserve_once()` without arguments
for this form. The task must support `exchange_registered` before staging.
Method availability alone cannot establish SQLite sidecar accounting
or permission to execute.

The staging report may be early. At reservation time the generator
rechecks the manifest, runtime, sources, installed packages and staged
files against the original review. Private binary inputs still receive
metadata checks only. The generator then checks the original directories,
space and clock around the owner call. It never requests new responses.

| Last stage | Condition to check |
| --- | --- |
| `STAGED_TASK` or `STAGED_FILE_CHECK` | The original task, directory identities and reviewed pins must still match. |
| `STORE_DEVICE` | The run profile and its directory must match the selected device. |
| `STORE_OWNER` | All five directories and the operations required by the selected mode must remain available. |
| `STORE_SPACE_READ` or `STORE_CAPACITY` | Refresh the spending measurement. A measured shortfall carries the required and available bytes. |
| `STORE_WINDOW` | The start time includes `opensAt` and excludes `closesBefore`. |
| `STORE_RESERVATION` | Check the final binding and clock, then the owner's reservation outcome. |

The first attempt consumes the handoff even if a check fails. A late
failure can leave registered files. Preserve them for review and propagate
the error without retrying. This handoff grants no launch permission.

#### Prepare a payment mismatch before opening a task

Use a separate purchase selection and fresh task for this case. The
owner can collect the responses before the Linux host is available.
In `collection`, supply the keyword arguments from the first call above,
including the three reviewed digests, readers and review callbacks for
this purchase. Provide two additional callbacks for the reference
manifest and refusal selector.

```python
stage_refusal = generator["prepare_handoff_refusal_from_fresh_inputs"](
    stream, **collection, review_reference=review_reference,
    review_handoff_refusal=review_handoff_refusal,
)

# Acquire a separate empty managed task after successful collection.
receipt, file_check = stage_refusal(
    refusal_task, node_path=str(target_node), runtime_pin=reviewed_node_pin, parts=parts,
    review_channel=review_channel, review_staging=review_staging,
)
```

The first call requires both additional callbacks before reading input.
They run during staging when the actual paths, device and runtime are
known. After the channel and observer reviews, inspect the v11 reference,
the version-3 staging plan and the selector in
[that order](#prepare-a-different-payment-refusal-from-an-unsigned-selection).
The reference and staging digests include the closing LF. The selector
digest omits it. Only v12 and its 17 inputs are staged.

The returned call is single use even on failure. It rechecks the
retained messages against the actual channel without collecting more
responses. Preserve inventories and partial evidence. A successful
[file check](#generate-a-handoff-refusal-in-its-own-managed-task) does
not establish that the buyer refused the handoff.

### Stage a rehearsed public selection in the owner

For the clean v11 path, the owner can use the same public input as the
[rehearsal](#rehearse-a-new-public-selection-and-capture-the-pair-in-one-command).
Review the captured pair independently and retain the SHA-256 of each line,
including its LF. Supply those two digests and the digest of the original
public document. Keep the private binary parts and response readers in the
owner process.

```python
import runpy

owner = runpy.run_path(str(repo / "qualification/prepare-fresh-inputs.py"))
receipt, file_check = owner["generate_public_clean_fixtures"](
    task, public_stream, public_sha256=reviewed_public_sha256,
    inputs_sha256=reviewed_options_line_sha256, selection_sha256=reviewed_selection_line_sha256,
    node_path=str(target_node), runtime_pin=reviewed_node_pin,
    source_pins_sha256=reviewed_source_pins_sha256, parts=parts,
    read_block=read_block, read_capability_batch=read_capability_batch, read_observer=read_observer,
    review_unsigned=review_unsigned, review_block_return=review_block_return,
    review_commit_plan=review_commit_plan, review_lookup=review_lookup,
    review_observations=review_observations, review_channel=review_channel,
    review_observer=review_observer, review_staging=review_staging,
    mark_stage=record_stage,
)
```

The owner rebuilds both lines from the binary stream, checks both pins
and checks the host before requesting any response. It takes the capability
public key from the pinned document. After the block and lookup reviews,
`read_capability_batch` receives a one-element tuple for the lookup.
After channel review it receives the service tuples in order, including
any partial final batch. Return a dictionary mapping each exact message
in the current tuple to its 64-byte response. The block and observer
readers each take a single message and return a one-entry dictionary.
Replay uses the first original without another reader call.

The default stops after reading back 17 fixtures and the manifest.
The same optional staged check or deferred store reservation described
below returns a third value. Incompatible choices and missing store
operations are refused before the stream is consumed. In particular,
`owner-stores` requires `exchange_registered`. No mode is substituted.
File readback establishes neither valid signatures nor Linux acceptance.

To compare the staged bytes with the two-line preparation path, run the
in-memory examples from the checkout. These use inert response bytes,
simulated installation and storage, and a clock controlled by the test.

```bash
python3 -I -S -B qualification/api-credit-linux-clean-preparation.behavior.py -k test_public_owner_
```

### Prepare all 17 inputs in one fresh task

When the approved Linux task is available from the start, use
`generate_fresh_clean_fixtures` inside its owner process. It combines
the [empty task check](#check-a-fresh-task-before-collecting-responses),
the [response readers](#prepare-a-first-clean-fixture-set-from-the-unsigned-selection)
and v11 staging with file readback. Supply the unsigned selection and
independent review callbacks described below. No transaction hash or
previous response table is required when using `inclusionPosition`.

```python
import runpy

generator = runpy.run_path(str(repo / "qualification/generate-clean-fixtures.py"))
receipt, file_check = generator["generate_fresh_clean_fixtures"](
    task, unsigned_selection, selection_sha256=reviewed_unsigned_sha256,
    request_id=chosen_grant_read_id, observations=observations,
    node_path=str(target_node), runtime_pin=reviewed_node_pin,
    source_pins_sha256=reviewed_source_pins_sha256, reserved_bytes=reserved_bytes,
    max_database_bytes=max_database_bytes, parts=parts,
    workload=workload, batch_size=25, profile_limits=profile_limits,
    issued_at=issued_at, valid_until=valid_until,
    bootstrap_ms=bootstrap_ms, total_ms=total_ms,
    read_block=read_block, read_lookup=read_lookup, read_messages=read_messages,
    review_unsigned=review_unsigned, review_block_return=review_block_return,
    review_commit_plan=review_commit_plan, review_lookup=review_lookup,
    review_observations=review_observations, review_channel=review_channel,
    review_observer=review_observer, review_staging=review_staging,
    mark_stage=record_stage,
)
```

For a [staged check](#reserve-a-staged-check-in-the-original-task), add
`staged_check="preflight"` or `staged_check="offer-refusal"` to the
fresh task call and unpack the third result as `reserve_once`. The same
option applies to `generate_fresh_handoff_refusal_fixtures` after its
additional reviews.

For a [deferred store reservation](#defer-the-clean-store-reservation-until-the-start-window)
in this same v11 task, use the following call in place of the example
above. Put the same keyword arguments in `fresh_options`. Collect the
responses only once.

```python
receipt, file_check, reserve_once = generator["generate_fresh_clean_fixtures"](
    task, unsigned_selection, prepare_stores="journal-setup", **fresh_options,
)

# Keep the same task open until the reviewed start window.
command, run_once = reserve_once(python=reviewed_python)
```

The generator checks the selected owner operations before the first
review, around block and lookup collection and between service batches.
After recording each response stage, it confirms that the operations
are still available before calling the reader. The final clock check also
applies without a store reservation, including the combined message reader
and the separate v12 preparation. The clock history belongs to this
preparation. Later reservation and process launch have independent checks.

Only a successful file check returns the single-use function. Calling
it rechecks the original files, capacity and window before asking the
owner to reserve stores. It launches no application. The default
two-result call stays available. Fresh v12 refuses the reservation
option before collecting responses.

For either fresh v11 or fresh v12, keep `issued_at` in seconds.
Supply exactly one of `valid_until` in seconds or
`start_range_ms=(first_start_ms, last_start_ms)` for the
[inclusive range calculation](#plan-the-observer-timing). An impossible
range stops before the first review, response or layout write. The range
requests minimum coverage. The actual window can be wider. Review the
computed expiry and window in the observer message. The current clock
checks still use the actual window.

Before the first review the generator checks the installation, the
selected Node binary, the empty task, the workload and the timing limits.
It binds the proposed database paths and the observed spending policy
in memory. The buyer and provider bootstrap decoders check the resulting
public profiles together with the Linux port and transport constraints.
The check receives just those two profiles. It opens no stores and
receives no private frames or responses.

For both fresh v11 and v12 preparations, a refusal at `PROFILE_LIMITS`
can indicate an invalid timing selection. Supply positive integers.

| Setting | Maximum | Used by |
| --- | ---: | --- |
| `timing.busyTimeoutMs` | 5,000 | Stopped recovery reader, even if the provider accepts a longer wait |
| `profile_limits["recoveryDeadlineMs"]` | 60,000 | Recovery inspection |
| `profile_limits["journalOperationBudgetMs"]` | 60,000 | Provider journal setup |
| `profile_limits["maximumUnresolvedAgeDays"]` | 2,147,483,647 | Unresolved funding history |

For `TASK_PROFILES`, review the public profiles and the three loopback
ports. Neither refusal consumes a response or registers a directory.
The complete profiles are checked again during channel assembly.

After unsigned review, both fresh paths also check the
[provider observations](#check-provider-observations-before-the-first-response)
before requesting a block response or registering the layout.

The generator checks the original directory identity, layout capacity,
private input pins and closing time on both sides of the block and lookup
readers and after observation review. A future start is allowed. An
expired window stops collection.

The task must stay empty until the generator registers its layout.
Registration repeats the installation checks and checks the original
empty task again before the first write. A later refusal may leave
preserved inventories or files. Propagate the failure without retrying.
On success inspect the [readback and limits](#generate-the-complete-fixture-set-in-one-managed-task).
The owner supplies all private synthetic inputs and responses. The call
neither generates keys nor launches the applications. File checks alone
do not establish acceptance.

#### Prepare a different-payment refusal from an unsigned selection

Use a **separate empty task** and its own selection, observations and
reviews. Pass the same keywords as in the fresh v11 example above in
`fresh_options`. This path collects the responses once and needs no
prebuilt purchase stream. Supply two additional reviews.

```python
receipt, file_check = generator["generate_fresh_handoff_refusal_fixtures"](
    refusal_task, unsigned_selection,
    review_reference=review_reference,
    review_handoff_refusal=review_handoff_refusal,
    **fresh_options,
)
```

After the message reader returns, the reviews run in this order.

1. `review_reference` receives the complete canonical v11 manifest for
   this task in memory. Inspect its fixture and host pins and return the
   independently approved SHA-256 **including** the final LF.
2. `review_staging` receives the selection and version-3 staging plan.
   Check that `referenceManifestPin` matches the reviewed v11 bytes.
   Check the larger v12 manifest pin, space requirement and selected
   refusal. Return the approved staging line digest including its LF.
3. `review_handoff_refusal` receives the
   [canonical selector](#bind-the-refusal-to-the-complete-reference)
   **without** an LF. Return its independently approved digest.

Only v12 and the 17 reference fixtures are staged. A failed review stops
before fixture writes. Preserve any registered layout inventories.
The [expected readback](#generate-a-handoff-refusal-in-its-own-managed-task)
describes the planned refusal. Observing the buyer reject the payment
and confirming zero provider activations still require Linux execution.

### Prepare a first clean fixture set from the unsigned selection

Use `prepare_clean_fixture_flow` for a fresh non-DP v11 purchase when the
owner needs the exact message bytes to obtain synthetic responses. This
path needs no earlier Linux task, assembled channel or response tables.
If the owner already has all four tables, use the
[retained path](#prepare-the-clean-fixture-set-from-retained-responses)
to check the message keys before registering any directories.

Start with the [unsigned selection](#prepare-the-unsigned-funding-block)
and the chosen grant lookup ID. For a new synthetic transaction, select
its inclusion height and Momentum hash independently of the provider's
poll and the [observer pages](#assemble-a-purchase-with-synthetic-observer-pages).
The transaction hash is not needed in advance.

```python
observations = dict(
    transport=deadlines, provider=provider, observerPlan=observer_plan,
    inclusionPosition=dict(momentumHeight=104, momentumHash="38" * 32),
)
```

The fresh flows accept `inclusionPosition`. After unsigned review,
the generator binds the approved block hash to the selected position. The provider
poll, observer pages and confirmation depth must agree with that position
before `read_block` receives the first request. Check the complete
`inclusion` including `transactionHash` in `review_observations`.

If the hash is already known, use the full
[observation fields](#prepare-the-managed-purchase-from-the-reviewed-block)
with `inclusion` instead. Supplying both fields or adding a transaction
hash to `inclusionPosition` is refused. A mismatch in a supplied hash
stops preparation before any response reader runs. Retained purchases
always require the original three-field `inclusion`.

#### Check provider observations before the first response

The fresh and retained owner flows replay the provider reads in memory
at `PROVIDER_OBSERVATIONS`. The generator uses the reviewed unsigned block,
the two shared frontiers and the provider's own readiness and account
observations. No signed block, grant lookup proof, SDK or listener is needed.

If preparation stops here, check the following inputs.

- Check peer count, synchronization, height two and the asset against the
  selected provider chain. The provider must pass both readiness checks.
- Check the payer address, account height and balance for the selected
  asset. Both frontier checks must agree with the previous block and the
  unconfirmed page must be empty.
- Check the [poll plan](#generate-provider-lookups-from-the-retained-transaction).
  The 128-row limit includes both initial misses, the subscription refusal,
  publication and final confirmation. For ZNN or QSR this leaves at most
  108 entries before confirmation. Other assets need two token reads.
  The [wait budget](#generate-provider-lookups-from-the-retained-transaction)
  can reduce that limit. Check it even for a single unconfirmed lookup.

This check stops before publication. The later channel assembly still
checks the full transcript against the returned transaction, including
the lookup replies, encoded size and journal capacity. A successful
preparation check establishes no remote chain observation.

#### Collect the reviewed responses

Run the following inside the trusted owner process. It can run before
task acquisition or after the [empty task check](#check-a-fresh-task-before-collecting-responses).
Supply independent [review callbacks](#prepare-the-clean-fixture-set-from-retained-responses).
Each must check the complete private input against the approved selection.

```python
import runpy

generator = runpy.run_path(str(repo / "qualification/generate-clean-fixtures.py"))
message_readers = dict(read_messages=read_messages)
stage = generator["prepare_clean_fixture_flow"](
    unsigned_selection, selection_sha256=reviewed_unsigned_sha256,
    request_id=chosen_grant_read_id, observations=observations,
    read_block=read_block, read_lookup=read_lookup, **message_readers,
    review_unsigned=review_unsigned, review_block_return=review_block_return,
    review_commit_plan=review_commit_plan, review_lookup=review_lookup,
    review_observations=review_observations, review_observer=review_observer,
)
```

All response tables are dictionaries keyed by the exact input bytes.
Each value must be 64 raw bytes. Keep the readers private and return
only synthetic data. With the combined reader below, each reader is
called at most once.

| Reader | When it runs | Required result |
| --- | --- | --- |
| `read_block(block_hash)` | After unsigned review and the inclusion checks, before block return review | One entry keyed by the 32-byte block hash |
| `read_lookup(message)` | After review of both the material and lookup | A tuple of the 32 raw public bytes and a one-entry lookup table |
| `read_messages(originals, observer)` | Inside the task, after channel and observer review | A tuple of a 100-entry service table and a one-entry observer table |

The first call checks the lookup key commitment and submits the complete
observation line for review. Keep the returned staging call in the same
process. Use it once inside a fresh managed task.

```python
receipt, file_check = stage(
    task, node_path=str(target_node), runtime_pin=reviewed_node_pin,
    source_pins_sha256=reviewed_source_pins_sha256, reserved_bytes=reserved_bytes,
    max_database_bytes=max_database_bytes, workload=workload, batch_size=25,
    issued_at=issued_at, valid_until=valid_until, profile_limits=profile_limits,
    bootstrap_ms=bootstrap_ms, total_ms=total_ms, parts=parts,
    review_channel=review_channel, review_staging=review_staging, provision_layout=True,
)
```

The task registers and preserves its three layout inventories before
channel review. The generator checks both message encodings and sends the
complete observer export to `review_observer`. After approval it rechecks
task identity, private input pins and the funding deadline. Only then does
`read_messages` receive the ordered tuple of 100 original messages and
the observer message, including their domain prefixes and zero bytes.
Replay and recovery reuse the first response. Table order is immaterial.

#### Collect service batches separately from the observer

For a fresh v11 or v12 purchase, or the two-step v11 flow above, set
`message_readers` to **both** callbacks below. Keep `review_observer`
and the other reviews unchanged. Select exactly one reading method before
the first funding review.

```python
message_readers = dict(
    read_service_batch=service_responses_for,
    read_observer=observer_response_for,
)
```

The owner supplies both response sources. Each service call receives
one tuple of original message bytes in request order. With a batch size
of 33, the calls contain 33, 33, 33 and 1 messages. Return a dictionary
for that group alone. An entry from another group fails even when the
count matches. The generator copies each table before requesting the
next. Replay and recovery require no further calls.

Only after all 100 originals match does the observer reader receive
its single message. Return a one-entry dictionary. The owner rechecks
task identity, private pins, available space and expiry before every
group and the observer call. A failure stops subsequent reads and
staging. `SERVICE_RESPONSES_002` identifies the second service group.
`OBSERVER_RESPONSE` identifies the separate observer call.

Any missing, extra or mismatched entry stops assembly before staging
review. Preserve task records on refusal. No automatic retry occurs.
On success check the [readback and limits](#generate-the-complete-fixture-set-in-one-managed-task)
for all 17 fixtures and the manifest. The generator provides no signer,
does not verify signatures and never launches the applications.

### Prepare the clean fixture set from retained responses

If only the block and lookup responses are available, first
[plan the remaining messages before acquiring a task](#plan-the-remaining-messages-before-acquiring-a-task).

Use this path for a fresh non-DP v11 purchase when all four synthetic
response tables already exist. The first call runs before the owner opens
a task. It assembles the funding return, commit plan, lookup proof and
observation line in memory. The owner no longer has to concatenate private
lines or carry their digests between preparation commands.

```python
import runpy

generator = runpy.run_path(str(repo / "qualification/generate-clean-fixtures.py"))
stage = generator["prepare_retained_clean_fixtures"](
    unsigned_selection, selection_sha256=reviewed_unsigned_sha256,
    request_id=chosen_grant_read_id, observations=observations,
    block_responses=retained_blocks, lookup_public_key=retained_public_key,
    lookup_responses=retained_lookups, service_responses=retained_services,
    observer_responses=retained_observers,
    review_unsigned=review_unsigned, review_block_return=review_block_return,
    review_commit_plan=review_commit_plan, review_lookup=review_lookup,
    review_observations=review_observations, review_observer=review_observer,
)
```

Pass the exact unsigned selection bytes, the four
[observation fields](#prepare-the-managed-purchase-from-the-reviewed-block)
and the 32 raw public bytes for the lookup. Use byte keys and 64-byte
values for every table. Supply one [block hash](#prepare-managed-funding-from-a-retained-response),
one lookup message, 100 original service messages and one observer message
in separate dictionaries. Keep the domain prefix and zero byte in the
message keys. The replay uses the first service response.

Before returning the staging call, the helper requires independent reviews
of the unsigned projection, returned block, [commit plan](#review-the-synthetic-commit-pins-before-assembly),
material and lookup pair, and complete observation line, in that order.
Each reviewer receives the corresponding private bytes. Return the
independently approved lowercase SHA-256 including the final LF, or raise.
The lookup reviewer returns two digests in material then lookup order.
Never approve a line just by hashing what the helper provided.

Once the owner has a fresh empty managed task, use the returned call
inside that task. Keep the private parts and host selection with the
owner until this point.

```python
receipt, file_check = stage(
    task, node_path=str(target_node), runtime_pin=reviewed_node_pin,
    source_pins_sha256=reviewed_source_pins_sha256, reserved_bytes=reserved_bytes,
    max_database_bytes=max_database_bytes, workload=workload, batch_size=25,
    issued_at=issued_at, valid_until=valid_until, profile_limits=profile_limits,
    bootstrap_ms=bootstrap_ms, total_ms=total_ms, parts=parts,
    review_channel=review_channel, review_staging=review_staging, provision_layout=True,
)
```

With `provision_layout=True`, this retained workflow compares the message
keys before the first directory registration. It reconstructs the 100
original service messages and the observer message from the projected
purchase, workload and selected times. Table order is immaterial. A changed
service message stops at `RETAINED_SERVICES`. A different observer message,
including one for another validity interval, stops at `RETAINED_OBSERVER`.
Neither mismatch writes an inventory or calls the channel, observer or
staging reviewer. The comparison uses no response values.

The [channel and staging reviews](#generate-the-complete-fixture-set-in-one-managed-task)
still apply. The host measurement affects the channel digest even when
the message keys match. The owner must also review the
[current observer export](#use-raw-responses-for-both-service-and-observer-messages)
after approving the channel and before approving staging.
The staging call is consumed on entry, including on refusal. Propagate
errors to the task owner and preserve partial inventory and writes.
Expect `SYNTHETIC_CANDIDATE_STAGED` and 18 files including the manifest.
Inspect the readback, capacity and funding window separately. Matching
message keys does not verify signatures. The helper never opens a task,
generates keys, starts a service or runs a payment.

### Prepare managed funding from a retained response

For a fresh non-DP fixture, the owner can start with the exact private
[unsigned selection](#prepare-the-unsigned-funding-block) and an existing
synthetic response. Use the following call before opening a task. It
replaces the unsigned projection and commit planner commands and the
manual assembly of the three-field block return between them.

```python
import runpy

funding = runpy.run_path(str(repo / "qualification/generate-clean-fixtures.py"))["prepare_fixture_funding"]
block_return_line, commit_plan_line = funding(
    unsigned_selection, selection_sha256=reviewed_unsigned_sha256,
    block_responses={bytes.fromhex(retained_block_hash): retained_response_bytes},
    review_unsigned=review_unsigned, review_block_return=review_block_return,
)
```

Keep exactly one entry, keyed by the 32 raw bytes of the retained
UserSend hash. The value is the 64 raw response bytes. Both reviews
receive a single private JSON line and must return its independently
approved lowercase SHA-256 including the final LF, or raise on refusal.

1. In `review_unsigned`, check the projected block, empty signature and
   authority fields. The helper matches the hash with the retained entry
   and inserts only the response in standard base64.
2. In `review_block_return`, compare the new line with the approved
   projection pin and retained block, including the response. Keep the
   approved digest as `reviewed_block_return_sha256`. The planner then
   reproduces the unsigned projection from the unchanged selection.

Independently [review the resulting commit plan](#review-the-synthetic-commit-pins-before-assembly)
before using its digest as `reviewed_commit_plan_sha256` below. Keep the
selection digest separate from the projection digest. The helper writes
no files and neither creates nor verifies signatures. Never use it to
replace an existing checkpoint.

### Prepare the managed purchase from the reviewed block

For a fresh synthetic non-DP purchase, start before opening a task.
Keep the original unsigned selection, the three-field block return line
and the approved digest of the [commit plan](#review-the-synthetic-commit-pins-before-assembly).
Supply the four independent [observation fields](#assemble-a-purchase-with-synthetic-observer-pages)
without `version`, `lookupSha256` or `proof`. Keep all inputs and outputs private.

```python
import runpy

prepare = runpy.run_path(str(repo / "qualification/generate-clean-fixtures.py"))["prepare_fixture_purchase"]

def review_lookup(material, lookup):
    if (material, lookup) != (reviewed_material_line, reviewed_lookup_line):
        raise ValueError("lookup review refused")
    return reviewed_material_sha256, reviewed_lookup_sha256

def read_lookup(message):
    if message != retained_lookup_message:
        raise ValueError("lookup response unavailable")
    return retained_public_key, retained_lookup_signatures

observations_line, purchase_material_line = prepare(
    unsigned_selection, block_return_line,
    selection_sha256=reviewed_unsigned_sha256,
    block_return_sha256=reviewed_block_return_sha256,
    commit_plan_sha256=reviewed_commit_plan_sha256,
    request_id=chosen_grant_read_id,
    observations=dict(transport=deadlines, inclusion=inclusion,
                      provider=provider, observerPlan=observer_plan),
    review_lookup=review_lookup, read_lookup=read_lookup,
)
```

The helper reproduces the commit plan before using its pins. It checks
the synthetic inclusion against the retained block and replays the
[provider reads](#check-provider-observations-before-the-first-response)
with only the matching unsigned fields. The confirmation waits must fit
the selected deadlines. At `LOOKUP_TRANSPORT`, check the CA size, the
handshake deadline and the sum of request and close time against the
service deadline. A failure stops before `review_lookup` or `read_lookup`.

The example compares the generated lines with an earlier private review.
For a first review, inspect the five-field material and
[grant lookup](#reuse-the-unsigned-selection-for-the-grant-lookup) in the
callback. Check the chosen read ID, grant, price and commitment. Return
a tuple of independently approved lowercase SHA-256 digests in that order
(material, lookup), each covering its final LF. Raise on refusal.

Only after both digests match does the helper reproduce the lookup and
pass the exact domain-prefixed message bytes to `read_lookup`. Return a
tuple containing 32 raw public bytes and a one-entry dictionary mapping
those exact message bytes to the retained 64-byte synthetic response.
The helper checks the public key commitment and assembles the proof
fields. It does not create or verify a signature.

Review the returned observations line separately, including its LF.
Pass both returned lines and the unchanged selection to the managed
generator below. This preparation step writes no task files and grants
no authority to skip the channel or staging reviews.

### Plan the remaining messages before acquiring a task

After [reviewing the purchase](#prepare-the-managed-purchase-from-the-reviewed-block),
the owner can derive all 100 service messages and the single observer
message before the Linux task is available. Keep the private bytes in
memory. Supply the approved source plan and the same workload, limits
and timing intended for staging.

```python
import io
import json
import runpy
from base64 import b64decode

generator = runpy.run_path(str(repo / "qualification/generate-clean-fixtures.py"))
purchase_bytes = observations_line + purchase_material_line + unsigned_selection
options = dict(
    selection_sha256=reviewed_unsigned_sha256, material_sha256=reviewed_material_sha256,
    observations_sha256=reviewed_observations_sha256, source_pins_sha256=reviewed_source_pins_sha256,
    reserved_bytes=reserved_bytes, max_database_bytes=max_database_bytes,
    workload=workload, batch_size=25, profile_limits=profile_limits,
    bootstrap_ms=bootstrap_ms, total_ms=total_ms, issued_at=issued_at, valid_until=valid_until,
)
line = generator["prepare_fixture_messages"](io.BytesIO(purchase_bytes), **options)
plan = json.loads(line)
groups = [tuple(b64decode(item["messageBase64"], validate=True) for item in batch)
          for batch in plan["serviceBatches"]]
observer_message = b64decode(plan["observer"]["messageBase64"], validate=True)
```

For a requested funding start range, replace `valid_until` with
`start_range_ms=(first_start_ms, last_start_ms)`. Keep the resulting
`observer.envelopeFields.validUntil` for the later staging call.

Review the complete `PURCHASE_MESSAGES_PLANNED` line, including LF.
Check its four input digests, predicted grant, capability commitment,
ordered request IDs and costs, observer revision, envelope and funding
window. The independent codecs must agree on every message before the
helper returns. Use the decoded bytes as keys for the two remaining
[synthetic response tables](#prepare-the-clean-fixture-set-from-retained-responses).
The first service entry also covers replay and recovery.

The profile decoders use simulated paths and device data. This step
reads repository sources and runs DATA projections. It reads no installed
packages, TLS material or credential and creates no response or task.
It supplies no host receipt, channel digest or approval. With
`provision_layout=True`, the retained owner compares the message keys
again before the first layout write. Review the actual channel, the
complete host-bound observer export and the staging plan separately.

### Bind the reviewed messages to a fresh v11 task

Keep the original three inputs and options in memory. After an independent
review, supply the SHA-256 of the complete private message line, including
LF. Keep the earlier block, commit plan, lookup and observation reviews.
Use the existing synthetic responses indexed by raw message bytes.

```python
stage = generator["prepare_planned_clean_fixtures"](
    purchase_bytes, **options, messages_sha256=reviewed_messages_sha256,
    service_responses=service_responses, observer_responses=observer_responses,
    review_observer=review_observer,
)

# Only after this succeeds, acquire an empty managed task.
receipt, file_check = stage(
    task, node_path=node_path, runtime_pin=runtime_pin, parts=parts,
    review_channel=review_channel, review_staging=review_staging,
)
```

The first call rebuilds the plan from the pinned purchase, compares the
digest and matches all 100 service keys and the observer key before any
host reads. A change to request order, replay selection or batch boundaries
requires a new review. Response table insertion order is immaterial.
The digest covers the exported messages and their context. The later
host and staging reviews still cover machine policy and the final files.

The second call consumes the prepared inputs even on refusal. It checks
the installed channel's keys before registering the layout and checks
the ordered batches again before using the responses. Review the actual
channel, its complete observer export and the staging plan. Successful
readback covers the 17 inputs and v11 manifest. It does not verify
signatures or establish native acceptance.

### Generate the complete fixture set in one managed task

Load `generate-clean-fixtures.py` inside the Linux task owner. It needs
the live task handle, the reviewed installation and three trusted callbacks.
It does not open a task, install packages, create keys, sign messages or
run the target applications. Use disposable synthetic data only.

Pass the [three compact inputs](#assemble-a-purchase-with-synthetic-observer-pages)
in their original byte order. Keep the LF on both JSON lines and pass the
unsigned selection unchanged through EOF. Pin each input separately.
Supply the [private parts](#assemble-all-seventeen-synthetic-inputs-and-the-manifest)
in memory. The owner can use the following call with an empty task.

```python
import io
import runpy

generate = runpy.run_path(str(repo / "qualification/generate-clean-fixtures.py"))["generate_clean_fixtures"]
receipt, file_check = generate(
    task, io.BytesIO(observations_line + purchase_material_line + unsigned_selection),
    observations_sha256=reviewed_observations_sha256,
    material_sha256=reviewed_material_sha256, selection_sha256=reviewed_unsigned_sha256,
    node_path=str(target_node), runtime_pin=reviewed_node_pin,
    source_pins_sha256=reviewed_source_pins_sha256, reserved_bytes=reserved_bytes,
    max_database_bytes=max_database_bytes, workload=workload, batch_size=25,
    issued_at=issued_at, valid_until=valid_until, profile_limits=profile_limits,
    bootstrap_ms=bootstrap_ms, total_ms=total_ms, parts=parts,
    review_channel=review_channel, read_responses=read_responses,
    review_staging=review_staging, provision_layout=True,
)
```

Omit `provision_layout=True` for an already registered layout. With it,
the [three inventory writes and promotions](#prepare-a-candidate-on-the-selected-installation)
take place before the first review. A refusal preserves that inventory.
Both generators check the observer's exclusive funding start deadline
again immediately before each inventory write. If the window closes
during projection, no inventory is written. If it closes during a write,
the owner still checks and preserves that entry before stopping. These
checks allow preparation before the opening time. They reserve no time
for staging, review or startup.
Keep every callback input and output private. The callbacks run in the
owner process and share its trust boundary.

1. `review_channel(request_bytes, channel_line)` checks the exact selection
   and the projected channel, including the grant and 100 originals.
   Return the independently approved SHA-256 of the complete channel line.
2. `read_responses(service_lines, observer_line)` receives a tuple of service
   message lines and one observer message line. The generator passes no
   credential or TLS parts to this callback. Return the two Python objects
   `(serviceProofBatches, observerResponse)` from
   [version 4 assembly](#assemble-the-reviewed-channel-in-one-command).
   With groups of 25, supply four responses keyed by the exported
   `batchSha256` values. The replay reuses the first authorization.
   If the owner already has the raw service responses, it can instead
   [assemble proofs by message](#assemble-service-proofs-from-retained-message-responses).
3. `review_staging(selection_bytes, staging_line)` checks the expanded
   selection, file pins, device, space and time budgets. Return the
   independently approved SHA-256 of the complete staging line.

Both reviews require lowercase hex digests including the final LF in the
hashed bytes. Never approve by echoing a digest computed from the incoming
line. Raise on refusal and let the task owner preserve partial results
without retry. Between reviews and response reads the generator rechecks
the task directory and its four store directories, private pins and closing
time. Only after both approvals does it stage 17 fixtures and the version-11
manifest.

Inspect both results as in the [separate calls](#prepare-a-candidate-on-the-selected-installation).
The file check reads the manifest and fourteen text fixtures and checks
metadata for the three private files. Check `fundingWindowFitsAtCheck`
and `spendingCapacityFitsAtCheck` separately. Even a match with both flags
true leaves signature verification and native acceptance unestablished.

#### Generate a handoff refusal in its own managed task

Use this entry point with an assembled purchase stream. For an unsigned
selection, use the [fresh refusal flow](#prepare-a-different-payment-refusal-from-an-unsigned-selection).
Start a fresh task with its own inputs, host observations and reviews.
Never reuse a
staged positive task. Supply the same keyword arguments as in the
[managed example](#generate-the-complete-fixture-set-in-one-managed-task),
including exactly one response reader. Keep the version-11 reference
in memory. Only the version-12 manifest and its 17 fixtures are staged.

```python
import io
import runpy

def review_handoff_refusal(selector):
    if selector != approved_selector_bytes:
        raise ValueError("The handoff selection changed")
    return approved_selector_sha256

generate = runpy.run_path(str(repo / "qualification/generate-clean-fixtures.py"))[
    "generate_handoff_refusal_fixtures"]
receipt, file_check = generate(
    refusal_task, io.BytesIO(observations_line + purchase_material_line + unsigned_selection),
    review_handoff_refusal=review_handoff_refusal, **refusal_task_options,
)
```

In `refusal_task_options`, have `review_staging` check the version-3
`HANDOFF_REFUSAL_STAGING_PLANNED` line, including `referenceManifestPin`
for v11, `manifestPin` for v12 and the space required by the larger
manifest. Its digest includes the final LF. The additional callback
receives only the [canonical selector](#bind-the-refusal-to-the-complete-reference)
bytes **without** a final LF. Compare them with the independently
reviewed bytes for this task and return their approved lowercase SHA-256.
The alternative expects four commands, four replies, a payment hash
mismatch and zero provider activation commands.

After review the generator rechecks the task, private parts and time
window. It rebuilds the selection before the first fixture write.
Expect `HANDOFF_REFUSAL_CANDIDATE_STAGED` and a file check selecting
`--execute-handoff-refusal` with the reviewed digest. The 106 command
and 105 reply frames in that check describe the positive reference.
No buyer refusal or provider inactivity has been observed at this point.

#### Assemble service proofs from retained message responses

In either generator's options, replace `read_responses=read_responses` with
`read_signatures=read_signatures` to reuse the lookup's public key for
all 100 originals. Supply exactly one reader. This option builds every
proof and batch from the reviewed channel, including a short final batch.
The owner supplies the existing signatures and the same version 4
observer response as before.

```python
def read_signatures(messages, observer_line):
    if observer_line != retained_observer_line:
        raise ValueError("Observer selection changed")
    if set(messages) != retained_service_signatures.keys():
        raise ValueError("Service selection changed")
    return retained_service_signatures, retained_observer_response
```

`messages` is a tuple of the 100 exact
[capability messages](#prepare-unsigned-capability-messages) in request
order, after Base64 decoding. Each includes the domain and zero byte.
The dictionary maps those bytes to 64-byte synthetic signature values.
Both keys and values must be Python `bytes`. Keep the observer reply
separate. Do not include the lookup or a second entry for replay.

Before registering directories, the generator checks the lookup proof's
canonical field encodings and compares the 32-byte public key's commitment
with the selected capability. A mismatch stops at `LOOKUP_CAPABILITY`.
Missing, foreign or malformed service entries stop at `FIXTURE_RESPONSES`
before staging. Matching the message set checks the labels only. The
generator cannot tell whether a signature belongs to its label or prove
that a key holder authorized a request.

#### Use raw responses for both service and observer messages

For raw synthetic responses, construct the following reader before
opening a task and pass it as `read_signatures` to either generator.
The reader builds the version 4 observer response for the owner.

```python
import runpy

generator = runpy.run_path(str(repo / "qualification/generate-clean-fixtures.py"))
read_signatures = generator["retained_message_reader"](
    service_responses=retained_service_signatures,
    observer_responses={retained_observer_message: retained_observer_signature},
    review_observer=review_observer,
)
```

Use the 100 service entries described above. Keep one separate observer
entry, keyed by the full decoded `messageBase64` bytes including the
domain and zero byte. Its value is the raw 64-byte response. The reader
copies both tables and checks the exact message keys against the current
exports before calling `review_observer(observer_line)`.

Review the [complete observer export](#prepare-the-observer-message),
including the current channel digest, revision, envelope fields, message
and funding window. Return the independently approved SHA-256 of that
line including LF, or raise on refusal. Even a change in free space can
change the channel digest while the underlying message bytes stay the
same. A previous line's approval cannot authorize a different export.
The reader takes the two times from the reviewed envelope fields and
encodes the response as unpadded base64url. The assembler still
reproduces the message and checks its digest. No signature is verified.

### Prepare a candidate on the selected installation

If the task already has a complete reviewed command capture, use
[`stage_assembled_channel`](#stage-the-complete-channel-output) for the
final call. The review and receipt requirements below apply to both paths.

An authorized Linux task owner can use the following three Python calls
with one fresh managed task. They produce ordinary version-3 planning
bytes, a version-4 candidate and a version-11 manifest. Keep both returned
byte strings from each planning call private. Only the last call stages
fixtures. The first call can optionally register the store directories.
Propagate any failure to the task manager. A `mark_stage` callback
can retain the last stage name without recording private data.

First review the [source plan](#check-the-full-package-selection-before-g1)
before installation and independently select the target Node binary's
`bytes` and `sha256`. The example starts with an exclusively held, empty
scratch directory. Omit `provision_layout=True` if the task already has
the [private store directories](#derive-storage-paths-for-a-fresh-task).
That default keeps both planning calls read-only.
The owner supplies the scratch path through `task.scratch`. If the process
also has `SPV_TASK_SCRATCH`, it must match. The DATA producers use Node
on the preparation process's `PATH`. No target path from the selection
is used as a command.

```python
import runpy

candidate = runpy.run_path(str(repo / "qualification/prepare-clean-candidate.py"))
request_bytes, channel_line, layout = candidate["plan_installed_channel"](
    task, node_path=str(target_node), runtime_pin=reviewed_node_pin,
    source_pins_sha256=reviewed_source_pins_sha256, reserved_bytes=reserved_bytes,
    max_database_bytes=max_database_bytes, bundle_input=templates,
    channel_input=funding_and_cycle, workload=workload, provision_layout=True,
    include_layout=True,
)
```

Keep `layout` in the same process through the last call. It binds the
task root, `budget`, `funding`, `provider` and `provider/observers` to their
original device and inode pairs. It stays out of the review bytes and
manifest. Omitting `include_layout` returns the original two byte strings.

For [one synthetic purchase](#plan-the-channel-from-one-synthetic-purchase),
replace both `bundle_input=templates` and `channel_input=funding_and_cycle`
with `purchase_input=purchase`, where `purchase` is the ten-field object
above. The owner rejects mixed sources before inspecting the installation
or provisioning the layout. Keep the returned request bytes unchanged.

The owner first validates and copies the
[workload](#plan-service-requests-from-the-task-templates). A malformed
workload stops at `WORKLOAD` before host inspection or layout writes.
Use the same `bundleInput`, `channelInput` and `workload` objects as the
[task channel](#plan-the-task-channel-before-collecting-headers) or the
compact purchase above. With existing directories the owner checks both
catalogs and all 404 installed file pins, measures the host and compares
the ELF pin before projecting requests.

With `provision_layout=True`, the owner first binds the empty private
Linux scratch, then checks the installation, reviewed ELF pin and
available space and rechecks the original scratch identity and contents.
It uses the scratch device and planned paths to build the buyer and
provider profiles in memory. Both the original and expanded inputs must
fit the 16 MiB limit with room for a 19-digit free-space measurement.

The owner projects the complete channel once before the first write.
This includes the funding frames, 100 service requests, RPC fixture
and any supplied observer pages or replies. A bad payment binding or
inconsistent observation stops the call with no inventory to preserve.
The owner then rechecks the source, 404 installed files, ELF pin, free
space and empty task identity before starting registration.

The task's `write` registers the missing parents of
`budget/layout.json`, `funding/layout.json` and `provider/observers/layout.json`
in order. Each file contains the same 81-byte inventory of relative directory
names. The task's `preserve` consumes each verified file before the next
write. The three promotions share one retained object with SHA-256
`e6a26c4e568f037b3674f52d0827399606ffd37bf03394bed8cb774465c9a93f`.
The inventory contains no host values and stays outside the 18 staging entries.

Allow for 162 logical bytes during registration and 81 retained bytes
alongside the staged files, plus directory, allocation and metadata overhead.
When calling `plan_installed_channel` directly with `provision_layout=True`,
an optional positive integer `layout_closes_before_ms` sets the exclusive
wall-clock cutoff in Unix milliseconds for starting inventory writes.
The managed generators supply it from the selected funding window.
The free-space check retains the spending floor and reservations before
each write. The manager enforces its own limits. The owner verifies private
directory identities, device and contents throughout registration and again
after host observation. Only `observers` may remain under `provider`. All
three leaf directories must be empty. On any failure preserve the task
for review, including any partial inventory. Never retry provisioning in place.

After registration the owner measures the actual store directories and
available space. The resulting host receipt must reproduce the exact
profiles used for projection. Only then does the owner bind the plan to
the request bytes containing that receipt. A change in available space
can change `selectionSha256` even when the profiles remain identical.
Review the `TASK_CHANNEL_PLANNED` line and retain its SHA-256 including LF.

For a channel that includes `observerPages` or `observerReplies`, use
the exact input and reviewed output from the first call. Supply a list
or tuple of 100 independently prepared service headers in the order of
`originalRequests`. The replay reuses the first header. Supply the
independent observer envelope as a canonical JSON string without LF.

```python
selection_bytes, staging_line = candidate["plan_installed_from_channel"](
    task, request_bytes, channel_line, service_plan_sha256=reviewed_channel_sha256,
    service_headers=ordered_headers, observer_envelope=observer_envelope_json,
    profile_limits=dict(recoveryDeadlineMs=recovery_deadline_ms,
                        journalOperationBudgetMs=journal_budget_ms,
                        maximumUnresolvedAgeDays=unresolved_days),
    bootstrap_ms=bootstrap_ms, total_ms=total_ms, parts=parts,
)
```

For [out-of-order batches](#assemble-the-reviewed-channel-in-one-command),
replace `service_headers=ordered_headers` with
`service_header_batches=returned_batches`. The owner accepts lists or
tuples for the groups and their contents. For raw proof objects, replace
the header argument with `service_proof_batches=dict(batchSize=25, replies=returned_groups)`
using version-3 lists as above. With raw proof batches, the owner can
replace `observer_envelope=observer_envelope_json` with
`observer_response=material["observerResponse"]` as in version 4.
Supply only one form of each input.

The planner checks the reviewed line digest and its exact input digest.
It maps the headers by ID, takes the observer request from the reviewed
line and uses only the selected source of replies. It then rebuilds the
channel through the ordinary version-4 path. A different projection,
misordered flat list or inconsistent observer evidence prevents a result.
The call writes no files and does not create or verify signatures.

Review the generated `bundleInput.profilePlan` inside `selection_bytes`.
The three independent limits above retain their usual units and bounds.
The expected charge is one unit. The foreign grant is `acceptance.foreign`.
The alternative request uses `acceptance.tampered` or the first unused
numeric suffix from `.1` through `.100`. The alternative cost ceiling and
offer version each use 2 when the corresponding original is 1 and 1
otherwise. The ceiling comparison uses the first original.

For a channel without planned observations, headers already keyed by ID,
or explicitly selected alternatives, use the following call instead.

```python
selection_bytes, staging_line = candidate["plan_installed_candidate"](
    task, request_bytes, service_plan_sha256=reviewed_channel_sha256,
    service_headers_by_id=headers_by_id, profile_plan=profile_plan,
    observer_input=observations, bootstrap_ms=bootstrap_ms, total_ms=total_ms,
    parts=parts,
)
```

Both paths use the [version-4 fields](#assemble-a-candidate-from-a-reviewed-service-plan)
and the [synthetic parts](#assemble-all-seventeen-synthetic-inputs-and-the-manifest)
below. The owner derives the three binary pins in memory. Review the selection
and the private version-2 `SYNTHETIC_STAGING_PLANNED` line independently.

- Compare `selectionSha256`, `headerPin`, `manifestPin`, `sourcePinsSha256`
  and `runtimeBinaryPin` with the chosen inputs. The runtime path stays private.
- Check the ordered `writes` entries by role, fixed filename, size and SHA-256.
  The v11 manifest comes first, followed by fourteen texts, two TLS frames
  and the credential. Keep the entire plan private, including binary pins.
- Check `expectedDevice` and the decimal byte thresholds.
  `requiredBeforeStagingBytes` includes the full logical size of the 18 writes.
  `requiredAfterStagingBytes` retains the floor, reservations and database
  allowance. Account for filesystem overhead and task quotas separately.
- Compare `bootstrapMs` and `totalMs` with the selected budgets.
  `fundingStartWindowMs` gives absolute Unix milliseconds as decimal strings.
  A start must satisfy `opensAt <= now < closesBefore` after integer conversion.
  These bounds already account for the funding deadline and service pause.
  Planning does not sample the clock or reserve any time.

Retain the independent SHA-256 of the entire reviewed line including LF.
Supply that digest to the owner. Computing it from a replacement plan at
write time would discard the independent review.

```python
receipt, file_check = candidate["stage_and_check_installation"](
    task, selection_bytes, staging_line, parts=parts, staging_sha256=reviewed_staging_sha256,
    expected_layout=layout,
)
```

This path requires a full channel plan. The owner checks the reviewed line,
selection digest and expiry before starting the DATA producers. The rebuilt
inventory must match the entire line before a new installation check. The
runtime, device, spending policy and available space must still match the
requirements. The owner checks expiry before and after the installation
checks. Staging for a future window is allowed.

For both the installed clean and handoff refusal candidates, the owner
checks all five directory identities before rebuilding the candidate,
before each of the 18 writes, after staging and on both sides of the file
check. Without `expected_layout` the comparison starts at staging. A mismatch
stops the operation and leaves any completed writes in the task. These
checks cannot detect changes that occur and reverse between observations.
Available space must cover `requiredAfterStagingBytes` plus the
logical bytes of the current file and all later files. The owner samples
the clock again after the space check. At or after `closesBefore`, the
next write is refused, even if only the credential remains.

These observations reserve neither time nor disk space. A write already
in progress can finish after the deadline. Preserve all completed or
partial output in the task and do not retry there. Check the time and
capacity flags on readback even if every write succeeded.

The owner checks the `SYNTHETIC_CANDIDATE_STAGED` receipt against the plan,
including the manifest pin and both counts. It then uses the same reader as
`--check-candidate` on the staged manifest and files. This rereads the
runtime, sources, installed packages and fourteen text fixtures, reconstructs
the buyer and history inputs and checks only metadata for the credential
and two TLS bundles. The manifest, source and runtime pins and the spending
requirement must still match the reviewed plan. Keep both results private.

`CANDIDATE_FILE_CHECKS_MATCHED` can coincide with a closed funding window
or insufficient space. Inspect `fundingWindowFitsAtCheck`,
`spendingCapacityFitsAtCheck`, `spendingShortfallBytes` and
`spendingFixtureDeviceObservation` separately. This call reserves neither
time nor space. Recheck the files before any separately authorized execution.
For a later file-only observation of a successfully staged task, use the
original reviewed manifest digest without staging again.

```python
file_check = candidate["RUNNER"]["check_staged_candidate"](
    task.scratch, reviewed_manifest_sha256,
)
```

The file reader uses the supplied scratch directory and refuses a conflicting
`SPV_TASK_SCRATCH`. It does not change the environment, start the application
or write output files. A receipt or readback failure can occur after all 18
writes. Preserve the task and do not retry staging in place.
`stage_reviewed_installation` remains available for staging alone.
The earlier `stage_installed_candidate` entry point still accepts the three
individual digests. These calls neither install packages nor
create keys. File matches do not establish package loading, proof
validity, module admission or G1 acceptance.

### Assemble all seventeen synthetic inputs and the manifest

Use this alternative only in a fresh managed task for disposable test
identities. Its owner supplies independently prepared synthetic bytes in
memory. Never supply a wallet, production key or existing user credential.
The helper cannot distinguish test material from production material. It
does not generate keys, validate certificates or establish proof validity.
Registered files can be retained as private evidence on failure.

First derive the three pins for the compact selection. The two TLS pairs
use the same [frame format](../src/issued-provider-operator-bootstrap.js)
consumed by both peers. Each frame starts with the key and certificate
lengths as two unsigned big-endian 32-bit integers, followed by the key
then the certificate. Each part must contain 1 through 65,536 bytes.
The credential must contain exactly 32 bytes. Use immutable Python
`bytes` for each value.

```python
import runpy

candidate = runpy.run_path(str(repo / "qualification/prepare-clean-candidate.py"))
parts = dict(credential=synthetic_credential,
             providerTls=dict(key=provider_key, cert=provider_certificate),
             rpcTls=dict(key=rpc_key, cert=rpc_certificate))
private_pins = candidate["RUNNER"]["synthetic_fixture_pins"](parts)
```

Put only `private_pins` in the `privatePins` field. Keep `parts` out of
the selection, command line, environment, reports and logs. The owner
controls its lifetime. No memory erasure guarantee is made. Review the
selection, generated header including LF and manifest as above.

```sh
python3 -I -S -B qualification/prepare-clean-candidate.py \
  --selection-sha256 "$REVIEWED_CANDIDATE_INPUT_SHA256" --synthetic-staging-plan \
  < "$SPV_TASK_SCRATCH/candidate-selection.private.json"
```

Require exit zero, version 2, `SYNTHETIC_STAGING_PLANNED`, the three reviewed digests,
`stagingFiles` equal to 18 and `separateFiles` equal to zero. The plan
includes all three binary sizes in `stagingBytes`. It accepts no binary
contents and writes no task files. Keep the spending floor and other
reservations in addition to this logical size. The plan uses the same
[private inventory and start window](#prepare-a-candidate-on-the-selected-installation)
as the installed owner. The text-only `--staging-plan` still emits version 1.

For a separately authorized task the owner can then supply the same
synthetic parts and a fresh stream of the reviewed compact selection.

```python
receipt = candidate["stage_synthetic_candidate"](
    task, stream, parts=parts, selection_sha256=reviewed_candidate_input_sha256,
    header_sha256=reviewed_header_sha256, manifest_sha256=reviewed_manifest_sha256,
)
```

The owner compares all three binary digests and lengths with the reviewed
manifest and checks every destination before writing. After the manifest
and texts pass readback, it checks space again for the three binaries.
It registers provider TLS, RPC TLS and the credential in that order and
checks the resulting paths, private modes, sizes and device. Any failure
must escape the task context. Preserve the partial set without retrying.

Require `SYNTHETIC_CANDIDATE_STAGED`, 18 files, the planned byte count
and the reviewed manifest pin. Both staging and the later file-only check
leave on-disk binary contents unopened. The execution path still has to
verify the actual bytes at the respective points of use. A staged set
does not qualify a TLS connection, a credential or Linux acceptance.

### Assemble and stage the fourteen clean text files

The [clean manifest builder](../qualification/prepare-clean-manifest.py)
uses the ordinary version-11 manifest format. It accepts the complete
version-2 preparation receipt. This removes the manual transcription of
thirteen text pins. It also requires the independently selected observer
and three binary pins. It never opens a credential or TLS file.

First try the in-memory example from the checkout.

```sh
python3 -I -S -B qualification/api-credit-linux-clean-preparation.behavior.py
```

This exercises the Node DATA producer, Python builder and staging owner.
It supplies synthetic timing and observer declarations and substitutes a
memory writer, directory observations and capacity. It cannot qualify
proofs, a filesystem, a task manager or the application.

For a separately authorized clean task, supply three private frames on
stdin in order, with no extra bytes.

1. A reviewed UTF-8 JSON line of at most 4 MiB including LF. Use exactly
   `version` 1, `node`, `bootstrapMs`, `totalMs`, `sourcePinsSha256`,
   `profiles`, `preparedPin`, `observerPin` and `privatePins`.
   Copy the ten `PREPARED_PROFILES` strings from the original fifteen-field
   selection into `profiles`. Use byte counts and SHA-256 digests for both
   following frames. Supply only the `credential`, `providerTls` and
   `rpcTls` pins in `privatePins`. Keep binary contents separate.
2. The exact `CLEAN_FIXTURES_PREPARED` stdout, including LF.
3. The independent canonical version-2 observer preparation, including LF.

For the bundle path use selection version 2. Replace both `profiles` and
`preparedPin` in the first line with a single `bundlePin`. Supply the
complete `CLEAN_BUNDLE_PREPARED` line as the second frame. Keep the third
frame, three independent binary pins and other selections unchanged.
Mixing formats is refused. Both paths produce the same ordinary v11
manifest for the same inputs. Both require a separate manifest review.

Review the digest of the first line including LF. Capture the following
command's complete stdout privately. Require a zero exit, then review
the resulting manifest and its digest independently.

```sh
python3 -I -S -B qualification/prepare-clean-manifest.py \
  --selection-sha256 "$REVIEWED_SELECTION_SHA256"
```

The builder matches the ordered funding and service replies, exact replay,
history input, RPC routes and counts, observer declarations, timing budget
and encoded input sizes. It checks the selected source plan. Device
observations, installed package bytes and runtime identity still require
the separate candidate check.

The owner of an open managed task must already have registered the
reviewed `manifest.private.json` and prepared the selected private store
directories. Supply a fresh binary stream over the same three frames.

```python
import runpy

runner = runpy.run_path(str(repo / "qualification/api-credit-linux-acceptance.py"))
builder = runpy.run_path(str(repo / "qualification/prepare-clean-manifest.py"))
inputs = builder["reviewed_staging_inputs"](
    frames, runner=runner, selection_sha256=reviewed_selection_sha256,
    manifest_sha256=reviewed_manifest_sha256,
)
receipt = runner["stage_clean_fixtures"](task, **inputs)
```

Before the first write the owner rechecks the registered manifest, source
plan, file pins, paths, device, available space and every destination.
Reserve all fourteen texts in addition to the normal spending floor and
task budget. The task writer enforces its own limits. After full readback
and a second space check, require `CLEAN_TEXT_INPUTS_STAGED` with 14 files.
Propagate failures out of the task context to preserve any partial set.
Do not retry over it. Retained funding and handoff refusal use separate
selections outside this helper.

### Clean acceptance with retained funding SPV

Use this optional variant only when an independently reviewed local SPV
bundle and the synthetic RPC transcript describe the same transaction and
commitment Momentum. Select `--source-pin-plan --retained-funding` to include
the observer CLI, the local observer and the commitment expectations module.
Keep the digest of that plan with the selection. Adding the `fundingSpv`
fixture to a selection with the ordinary plan digest fails manifest assembly.

The additional private file `funding-spv.json` has a limit of 262144 bytes and
contains exactly `selection`, `configuration` and `commitmentMomentumHash`.
Add its reviewed byte count and SHA-256 under `fixturePins.fundingSpv`.
Follow the [managed local bundle contract](FUNDING_SPV_COMMITMENT_EXPECTATIONS.md#managed-local-bundle)
for the pre-registered expectations, executables and bundle. Checking the
version-11 candidate verifies the fixture pin and its envelope. The separate
bundle check still owns verification of the underlying files.

The file check reports `executionMode` and `retainedFundingReservedMs` for
this variant. The total deadline must exceed the observer allowance
(`2 * childTimeoutMs + 3000` milliseconds), the full funding allowance and
the service pause (1,050 ms) and the history bootstrap (1,002 ms) combined.
The attestation window must cover the observer and funding. The purchase
must also cover the service pause.

Only a separately approved run may use `--execute-retained-funding-candidate`.
That mode requires the extra fixture and sources. Ordinary
`--execute-candidate` refuses the extra fixture. The ordinary plan and its
17 fixture names remain available independently. Neither mode passes the
bundle selection to buyer or provider preflight.

After preflight and public offer refusal, the runner compares the original
payment hash and the selected Momentum height and hash with the reconstructed
provider attestation. It records the exact input and fixture digests before
starting the fixed observer. The observer deadline leaves the funding,
service pause and history bootstrap allowances untouched. Only an exact version-2 inclusion receipt for
the submitted bytes, including their final newline, releases the reservation.
The runner checks time and capacity again before starting RPC. A mismatch
stops the run before RPC, provider startup or buyer credential access.

The retained variant includes `fundingSpvObservation` in its version 37 result.
A matching receipt has `authority: "NONE"`. Provider activation, grant
accounting and recovery checks remain required. The combined profile has
no native acceptance evidence.

## Check staged proofs before starting the applications

The optional Linux preflight uses the same Node entry and validation
as the opening phase of the full runner. It stops before the changed
offer is sent to the buyer. Use a separately approved task with a
staged clean v11 or changed-payment v12 manifest and its 17 inputs.
Retained funding SPV is outside this mode. This path has only been
tested with simulated storage and a simulated Node process.

The file-only check remains available without this step. The preflight
requires a pinned installation and Linux Node 24.19.0. It executes the
selected helper and verifies supplied proofs. It receives the fourteen
text inputs on stdin. The runner checks only the metadata of the three
private binaries. Neither application CLI, the payer setup, the RPC
server nor a database probe is started.

Keep the owner task open after staging. Review the manifest digest
independently. Use the same physical task and installation throughout.
Allow for the supervisor's stream limits, five registered files of up
to 64 KiB each, the spending floor and all other reservations. Include
time for file checks and capture in the outer timeout.

```python
import runpy

runner = runpy.run_path(str(repo / "qualification/api-credit-linux-acceptance.py"))
command, finish = runner["prepare_candidate_preflight"](
    task, python=reviewed_python, manifest_sha256=reviewed_manifest_sha256,
)
# Only after separate approval for this command and its task limits
receipt = task.run(command, timeout=approved_timeout, stdout_limit=65536, retain_argv=True)
result = finish(receipt)
```

Preparation registers a selection, start marker, process record and two
streams under `linux-candidate-preflight`. It launches nothing. Pass
the returned command unchanged. The `--preflight-candidate` entry
requires both digests from that reservation. It claims the start marker
before reading the manifest again. The normal `linux-cli-acceptance`
output directory must remain absent.

For both versions the helper checks the reference purchase, attestation,
RPC transcript, grant lookup and all 100 original service proofs. The
exact replay uses its original proof. For v12 the runner also checks
the selected alternative and the four-frame handoff transcript. No
actual payment rejection is observed here. The runner checks the
changed-offer profile, rechecks sources, runtime, manifest and fixtures,
compares the retained output with the bytes received from the child,
and checks capacity and funding time again before reporting success.

Require `CANDIDATE_PREFLIGHT_MATCHED` and a successful task closure.
The single-use completion call retains the five files and records
`linux-candidate-preflight.json` using the same [owner checks](#reserve-package-evidence-before-foreground-capture).
Keep all results private. Propagate failures and preserve partial
evidence. Never reuse a reservation. The result grants no execution
authority. A separately selected full run repeats its own preflight.
Runtime acceptance, replay, recovery and physical release remain open.

## Check a staged offer refusal before opening stores

To isolate a buyer startup failure, use a separate staged v11 or v12
task with the same installation, inputs and limits as the
[proof check](#check-staged-proofs-before-starting-the-applications).
This mode requires its own approval for both the Node preflight and
one buyer CLI invocation. Allow for nine registered files of up to
64 KiB each, plus the supervisor's captures and directory overhead.
Only simulated storage and process tests have exercised this mode.

```python
command, finish = runner["prepare_candidate_offer_refusal"](
    task, python=reviewed_python, manifest_sha256=reviewed_manifest_sha256,
)
# Only after separate approval for this command and its task limits
receipt = task.run(command, timeout=approved_timeout, stdout_limit=65536, retain_argv=True)
result = finish(receipt)
```

Preparation binds the changed offer profile to the two reviewed input
files. It reserves the selection, start marker, three preflight records
and four buyer records under `linux-candidate-offer-refusal`. Pass the
returned `--check-candidate-offer-refusal` command unchanged. A proof-only
reservation cannot start the buyer. The runner repeats the preflight and
checks the captured result against the selected profile before launch.

The buyer receives only the changed public profile. The credential and
command pipes supply zero bytes. Require exit 1, empty output and stdout,
and exactly `API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED` with a final LF.
The only optional prefix is the recognized SQLite warning for that
child. EOF or a generic startup failure cannot establish this result.
The runner rechecks the inputs, captured bytes, time and space before
returning `CANDIDATE_OFFER_REFUSAL_MATCHED`. Require the single-use
completion call, private `linux-candidate-offer-refusal.json` record and
successful task closure. Preserve all partial evidence on failure.

The provider, RPC fixture and payer setup never start in this mode.
It does not test the v12 payment handoff, recovery or service delivery.
`productAcceptance` remains `NOT_ESTABLISHED`.

## Stop after creating the managed payer

Use a fresh v11 task for this separate, single-use check. The source
implements the same preflight, public offer refusal and V6 setup as the
clean candidate. It stops before the RPC fixture, provider, buyer
credential, signer and service workload. Testing so far used in-memory
file, database and process substitutes. Linux execution remains open.

Only after separate execution approval, the task owner can prepare the
operation with the reviewed Python interpreter and manifest digest.

```python
command, run_once = runner["prepare_candidate_payer_setup"](
    task, python=reviewed_python, manifest_sha256=reviewed_manifest_sha256,
)
```

Preparation checks the fixture selection and reserves 16 private files
under `linux-cli-acceptance`. The database path must remain absent.
Review the returned command. Only the returned `run_once(timeout=...)`
operation can serve the allocation request during foreground capture.
Use an approved positive whole-second timeout, a 64 KiB stdout allowance
and a task budget covering the files, the empty database (up to 1 MiB),
SQLite temporary space, fixtures and supervisor overhead. The spending
floor and reservations still apply.

The payer and journal setup owners recheck the reviewed manifest, source
and package pins, runtime, fixtures and original destinations before
starting the supervisor. They check the 16 captures, directories, device,
capacity and start window before and immediately after supervisor startup.
The allocation handler waits for this second check. A late refusal consumes
the attempt and joins the supervisor without launching the command.

1. After both earlier stages match, only payer setup inherits the
   append-only request and read-only reply descriptors. The new V6
   constructor checks for an absent file and sidecars before requesting
   creation with the run profile digest. Ordinary V6 creation and recovery
   keep their existing interfaces.
2. The task owner selects the destination independently from the pinned
   profiles. It exclusively creates and registers the empty file through
   the task writer, then returns its device, inode and change time. The
   constructor checks the private file and descriptor before initializing
   the V6 schema. No path is accepted from the subprocess.
3. After an empty read and close, the runner records the setup receipt
   and database digests. The owner checks the actual command result and
   closed bytes, retains the same registered file and writes
   `linux-payer-allocation.json`. Require `PAYER_SETUP_EVIDENCE_MATCHED`,
   `retainedPayer`, the owner record and successful task closure together.

Preserve failures, incomplete writes and unexpected sidecars for review.
Never retry in the same task or reuse the resulting database in a clean
candidate. This path establishes no permission to launch a full run.
The other four databases, interrupted SQLite journals and subsequent
provider journal updates still require separate ownership support.

## Initialize the empty provider journal under task ownership

For a separate v11 setup check, choose this operation in place of
`prepare_candidate_payer_setup` on a fresh task. Preparation reserves
the same payer evidence and leaves both durable destinations absent.
Review the command and the additional owner writes before authorizing
execution. The code has only been exercised with simulated storage and
processes.

```python
command, run_once = runner["prepare_candidate_journal_setup"](
    task, python=reviewed_python, manifest_sha256=reviewed_manifest_sha256,
)
```

The single-use `run_once(timeout=...)` operation runs the same
`--check-owner-payer` command. The timeout covers that foreground command.
Its preflight uses `--initial-journal-state` to include the empty state
from the product serializer in the private 8192-byte capture. The payer
check alone never creates the journal. Only this additional owner step
uses those bytes, after the public offer refusal, payer close and
successful retention of the payer and all captures.

1. Read the protected preflight object by its verified digest. Match the
   journal profile and the independent pin for the 141-byte revision-zero
   state. Select the destination solely from the pinned fixture. Check
   the manifest, private parents, device and absent destinations again.
2. Allow for both files, their directory and retention overhead in the
   task budget. The owner checks the spending floor and the profile's
   operation budget during initialization and retention. These checks
   cannot interrupt a blocked filesystem operation.
3. The first exclusive task write registers the new directory and
   `settlement-journal.json`. Sync the parent, state and directory and
   check the exact contents before writing the empty
   `.settlement-journal.initialized`. Sync the marker and directory.
   Verify identities, names, contents and close outcomes throughout.
4. Retain the marker first, then the state, checking the remaining
   entries after each promotion. Require `OWNER_JOURNAL_RETAINED`,
   `linux-journal-allocation.json`, the referenced evidence and successful
   task closure together. Preserve partial evidence on any failure.

This check leaves no reusable live journal. It starts no provider or
RPC process and does not run the provider initialization CLI. The full
managed flow below creates its own journal after both RPC listeners are
ready. G1 remains open.

## Allocate both fresh provider stores before their first writes

The explicit application factory
`createOwnedIssuedFundingGrantNativeApplicationWithAllocator(configuration, allocate)`
accepts only a fresh provider creating new stores. The ordinary one-argument
factory and recorded recovery paths retain their existing ownership rules.
Profiles cannot select an allocator.

On start, the application claims its paths and calls
`allocate('service', path)`. Only after registering the offer and reading
back the initialized execution state can it call `allocate('intake', path)`.
Both calls are synchronous. The trusted owner must independently check the
role and pinned destination, exclusively create and register a new empty
file, then return the decimal string `dev:ino:ctimeNs` for that file.
Neither callback can redirect the open. The receipt alone cannot prove
registration with the task manager.

Each file must be a single-link regular file with mode 0600 directly under
its private 0700 parent. The stores check identity and absence of SQLite
sidecars, sync the descriptor, and recheck the file and parent before the
first statement. The intake also reserves all siblings starting with its
basename and a hyphen. A failed startup holds the attempt. Preserve partial
state for review and do not retry, adopt or remove the files.

### Reserve the managed store channels

For a clean v11 fixture without retained SPV, the task owner can prepare
a single-use command with managed payer, journal, service, intake, spending
and observer creation. The direct reservation checks for
`exchange_registered` before allocating any of the 57 capture files.
A missing method raises `MANAGED_JOURNAL_EXCHANGE_UNAVAILABLE`.
Preparation starts no processes.

```python
command, run_once = runner["prepare_candidate_store_evidence"](
    task, python=reviewed_python, manifest_sha256=reviewed_manifest_sha256,
)
```

**Keep execution on hold** until the supervisor can also account for
SQLite sidecars and atomic journal replacements. The journal-only check
above retains its own evidence and cannot supply the live journal for this
command.

After separate approval and with that support, the owner would call
`run_once(timeout=reviewed_seconds)` once. The reservation may have aged
since preparation. Before starting the supervisor, the owner reads the
manifest again and checks the selected repository, sources, installed
packages, Node binary and fixture inputs. The original store paths and
directory identities must still match. Private binary inputs receive
metadata checks only.

Before and immediately after supervisor startup the owner checks the
57 capture files, run profile device, free space, directory identities,
exchange support and funding window. The supervisor waits for the
second check before serving requests. A refusal consumes this attempt
and leaves the reservation in place. If the supervisor has started,
the owner stops and joins it without launching the foreground command.
The owner reports `MANAGED_STORE_START_WINDOW` for a start before the
opening time or at or after the exclusive cutoff. A capacity shortfall
reports required and available bytes through `CapacityError`.

The foreground runner repeats its own checks. The owner handles the
payer request after preflight and offer refusal.

Only the journal setup process receives `--journal-request-fd` and
`--journal-reply-fd`. It checks that the destination is absent and sends
`journal`, one space, the lowercase SHA-256 of the public setup profile
bytes and one LF. The owner checks the 73-byte request, preflight profile
pin, independent 141-byte initial state pin, private parent, device,
capacity and operation budget. It registers and syncs the state and then
the marker as in the separate check, leaving both in place. The reply
contains `journal`, one space, the directory, state and marker inode numbers
in decimal separated by colons and one LF (at most 71 bytes).

The setup process independently checks the selected device and opens the
registered pair read-only. Its normal exact listing, state, marker and
close checks still apply. Without this descriptor pair the CLI keeps its
exclusive initialization behavior. The runner checks both captures and
the original files after setup, immediately before provider launch, before
reading buyer credentials and before the first funding submission fragment.
The owner checks before each provider store allocation. The runner
checks the full revision history after provider exit and again after
recovery before recording the result. The owner independently checks it
against the exchanges it observed before retaining the captures.

The opt-in application writer, `SettlementJournal.forManagedRevisions`,
starts from the selected device and the three initialization inodes. Its
two trusted synchronous callbacks are internal dependencies. They are
never supplied as profile data. The first must reserve an empty private
`.settlement-journal.<revision>.pending` in the same directory and return
its decimal inode and nanosecond change time separated by a colon. The
application checks the open descriptor, writes, syncs and reads back the
candidate. The second callback must verify the revision, identities,
change times and digests, atomically exchange the two registered names,
account for both images and acknowledge the new digest. No record bytes
are sent to either callback.

After directory sync the writer checks both images. The previous state
stays at the pending name. Failure, including a missing acknowledgement,
holds this journal instance without a retry or cleanup. These checks assume
a single supervised writer. They do not establish cross-process fencing
or prove atomicity from the final contents.

For the managed run the provider gets two more private descriptors,
`--revision-request-fd` and `--revision-reply-fd`. Only this explicit pair selects
the supervised writer. The owner and provider exchange ASCII lines with
one space between fields and a final LF. The total limits are 803 request
bytes and 456 reply bytes. Decimal values have no leading zeroes.

| Step | Request | Reply |
| --- | --- | --- |
| Open before loading the journal | revision PROFILE_SHA256 | revision DIR_INO:LIVE_INO:MARKER_INO |
| Reserve after observer allocation | reserve N OLD_INO OLD_SHA256 BYTES NEW_SHA256 | reserve N NEW_INO:EMPTY_CTIME_NS |
| Commit after staging | exchange N NEW_INO NEW_CTIME_NS OLD_CTIME_NS | exchange N NEW_SHA256 |

The opening request binds the public provider profile. Each reserve and
exchange pair shares one deadline capped by both the bootstrap and control
operation budgets. The clean flow has two or three revisions, covering
validation, optional acknowledgement and inclusion. On close the provider
reloads the same journal and requires the acknowledged revision with one
included original. Any unexplained name, missing image, changed transcript
or ambiguous result holds the run.

The task must supply a trusted `exchange_registered` operation. It takes two
task-relative names and the expected live and candidate file identities
(device, inode, owner, mode, size, modification and change times). It must
check both registrations and identities, exchange the names atomically
and durably account for both images before returning true. The runner
does not implement that storage primitive. Without it the prepared
command fails before launch with `MANAGED_JOURNAL_EXCHANGE_UNAVAILABLE`.
Keep execution on hold pending supervisor support, crash reconciliation
and SQLite sidecar accounting. Tests use simulated descriptors and storage.

#### Inspect an unconfirmed journal exchange

If an exchange or its acknowledgement fails, the owner stops the command
sequence. It can inspect the two names after the supervisor thread has
joined and the selected command has returned a complete failure receipt
with exit code 1. The check uses the supervisor's in-memory observations
from immediately before the exchange. It compares the reservation, request
and reply bytes, directory membership, marker, file identities and hashes
of **all** images. Only the two files being exchanged may change their
change times. Their modification times must stay the same.

| Owner error | Observation |
| --- | --- |
| `MANAGED_JOURNAL_HELD_LAYOUT_STAGED` | The previous image remains live and the pending name holds the complete candidate. |
| `MANAGED_JOURNAL_HELD_LAYOUT_EXCHANGED` | The candidate is live and the pending name holds the previous image. |
| `MANAGED_JOURNAL_HELD_LAYOUT_UNKNOWN` | The receipt does not allow inspection or the evidence is incomplete or inconsistent. |

All three results keep the attempt on hold. The owner sends no additional
reply, never retries the operation and leaves all files in place. A visible
exchange cannot prove durable registration or authorize recovery. Loss of
the supervisor itself still requires independent reconciliation.

#### Allocate provider stores

Only the fresh provider gets the first pair of store descriptors via
`--store-request-fd` and
`--store-reply-fd`. Both files start empty, private and distinct. The
provider appends the service request followed by the intake request.
Each line contains the role, one space, the public provider profile's
SHA-256 in lowercase hex and a newline. The owner chooses both paths
from its pinned fixture and registers each file on demand. It checks
that the service file is nonempty before creating the intake file.

The provider reads each reply as the role, one space, the decimal file
identity and a newline. The two requests total 145 bytes and the two
replies are capped at 144 bytes. Both synchronous calls share one
`bootstrapMs` allowance from the first request, with 5 ms polling waits.
This check cannot interrupt a blocking filesystem call.

Before reading the buyer credential, the runner compares both records
with the selected provider profile and observed database identities.

Only the clean buyer process receives a separate pair via
`--spending-request-fd` and `--spending-reply-fd`. These follow the same
private file rules as the provider pair. The managed application requires
the non-DP loopback selection and a fresh grant recovery spending store.
Its single request contains `spending`, one space, the buyer profile's
SHA-256 in lowercase hex and a newline (74 bytes). The reply carries
the role and decimal file identity on one line of at most 72 bytes.
The buyer checks the empty file and its parent before and after opening
the connection, before issuing any statement. The owner and buyer both
check spending capacity. The existing buyer opening deadline still applies.

The runner checks the spending receipt and current database identity
before the first funding submission fragment and again after buyer exit.
The provider also receives its own pair via `--observer-request-fd` and
`--observer-reply-fd`. These use the same private file checks and must be
distinct from the startup channels. Only a committed binding selects an
observer name. The provider sends `observer`, one space, the lowercase
SHA-256 of the ASCII provider profile digest, one LF and the observer
basename (no final LF in the hash input), then one LF. This request
takes 74 bytes. The role and identity reply takes at most 72 bytes.
The owner independently selects the basename from the pinned activation
and checks the spending receipt and file before registering the observer.
The observer exchange has a fresh `bootstrapMs` limit within the run deadline.

The first open requires a new empty file. A later call through the same
intake store can reopen only the original record and file after the
previous connection closes. The runner compares the observer receipt and
file identity before and after preparation and after provider exit.
No additional descriptors go to the refusal or recovery processes.
The owner rechecks the transcripts and file identities before retaining results.
Hold partial state on failure. A `RUNNER_EVIDENCE_MATCHED` result still
reports `durableFilesRegisteredByRunner=false`. The owner creates these
five databases and the initial journal separately from the runner's captures.

#### Observe temporary SQLite journal names and sample logical sizes

Only the managed v11 store owner opens this observation window. It
requires Linux, Python `ctypes` and libc support for `inotify_init1`
and `inotify_add_watch`. No watch opens during candidate preparation.
After rechecking the launch inputs and before starting the supervisor,
the owner opens a nonblocking, close-on-exec queue. It watches each
distinct private database parent once, checks its identity and verifies
that the five databases and their reserved siblings are still absent.
The final launch checks include the time spent setting up the watches.
Missing support or a failed watch stops the attempt before launch.

The owner drains the queue at each exclusive database allocation. It
requires the matching create event before replying to the writer. Only
the exact `-journal` name can subsequently appear and disappear for that
role. A rename, database removal, unexpected sibling, invalid event,
lost watch, queue overflow or more than 32,768 records stops the attempt.
This limit includes unrelated notifications from the selected parents.
After command exit and supervisor shutdown, the final drain requires at
least one complete create/delete pair per role and no open pair.
Failure of the final check or descriptor close prevents capture promotion.

During the existing 10 ms supervisor waits after payer allocation, the
owner drains the queue after checking free space. For each open pair it
uses `lstat` on the exact journal name and checks the private parent
identity before and after the read. A visible file must be a private
single-link regular file on the expected device. The owner drains the
queue again and counts a sample only if the same pair is still open.
A missing file contributes no sample. A different inode within the same
observed pair stops the attempt.

The private plan and completion receipt include `sqliteJournalEvents`
version 2. Each contains per-role counts of observed pairs and the SHA-256
of the ordered canonical JSON lines `[role, event]`, with events `database`,
`create` and `delete`. The digest covers the events alone. The plan pin
also covers the size summary. No path or file identity enters this summary.
The owner does not open, adopt or delete a transient file.

`sizeSampling.passes` counts supervisor sampling passes, including passes
with no open pair. Each `sizeSampling.byRole` entry reports the number of
accepted `samples`, the number of distinct `sampledCycles` they cover and
`maximumLogicalBytes` as a decimal string. An observed empty file has size
`"0"`. If all journals for a role disappear between checks, its maximum
is `null` even when `observedCycles` is positive.

[Linux inotify](https://man7.org/linux/man-pages/man7/inotify.7.html)
can coalesce events and does not identify the writer. Sampling can miss
growth between reads. It cannot establish the actual peak, simultaneous
usage or allocated blocks. Keep the storage manager's capacity checks,
reservations, file identity checks and hold policy. A lost owner cannot reconstruct the
queue from the directory. Keep execution on hold pending independent
storage accounting and Linux qualification. Tests use simulated event
records and a substitute for the libc interface.

#### Check free space during managed execution and retention

The managed store owner checks the spending device at both launch
checks, during the supervisor's existing 10 ms waits and after the
foreground command returns. Supervision continues after the last
journal exchange while service and recovery finish. The base requirement
is 10 GiB plus the selected reservation, twice the database limit and
65,536 bytes. The owner also requires room for the proposed journal
bytes before reserving the file and again before releasing the writer.

After the supervisor joins, the owner checks space before preserving
each capture or stopped image and before recording the capture receipt,
store plan and final receipt. On a measured shortfall the private callback
raises `CapacityError` with `stage`, `required_bytes`, `available_bytes`
and `shortfall_bytes`. An unreadable measurement also stops completion.
An unconfirmed journal exchange retains its separate layout review.
The supervisor does not terminate a running command. Preserve the
command record, remaining files and any objects already promoted.

The private completion receipt includes `spendingCapacity` with the
sample count, base requirement, lowest observed available bytes and
the first stage that observed that minimum. Byte counts use decimal
strings. These samples can miss changes between checks, including
while a storage operation blocks. They cannot establish peak SQLite
allocation or replace the storage manager's quota and reservation checks.

#### Retain stopped stores under task ownership

Only the managed v11 store flow uses this step. Before the first stopped
ledger read, on each side of recovery and after the final ledger read,
the runner requires the same five database identities and no names
beginning with a database basename and a hyphen. Leave any remaining
rollback journal or other sidecar in place for review. These snapshots
complement the separate observation of temporary journal names.

The runner and owner independently derive `closedStoresSha256` from the
five role-labelled identities, including size and both timestamps. The
owner checks the complete command receipt against that digest before
retaining any of the 57 process captures. Equal metadata across samples
does not prove that contents stayed unchanged between observations.

After retaining the captures, the owner reads each stopped image through
a checked descriptor, hashes exactly its observed length and compares
the journal bytes with the initial and acknowledged revision digests.
The private `linux-store-plan.json` record binds the reservation, result
pin and stopped metadata to the size and digest of every image. It precedes
the first store promotion. The owner preserves the initialization marker,
then the journal from oldest to newest, then the payer, spending, service,
intake and observer databases. This gives nine entries for direct inclusion
or ten with an intermediate acknowledgement. Identical bytes may share
one protected object.

Require `linux-store-retention.json` and the matching `retainedStores`
result with `status=STOPPED_IMAGES_RETAINED`. The owner records completion
only after checking all protected objects and the consumed names.
`canonicalPlanSha256` covers the plan encoded with `canonical_line`,
independent of the storage manager's JSON formatting. Keep these records
and all objects private. If interrupted, hold the remaining files and
any promoted objects for reconciliation. A plan or a runner receipt alone
cannot establish completion. Do not retry automatically.

The channel and owner exchange have been tested with simulated files,
processes and storage. Linux registration, SQLite durability,
interprocess fencing and G1 acceptance remain open.

## Reserve process evidence for a full candidate

The task owner can register the runner's entire output directory after
staging and the file-only check. This is a source implementation with
simulated process and storage tests. It has not run on Linux.

**Do not launch with a supervisor that cannot separately account for the
durable files.** The reservation covers only the runner's captures.
Database creation, SQLite sidecars, journal initialization and atomic
journal replacements need their own ownership support. The first database
and journal paths must still start absent. No placeholder, later directory
scan or capture receipt grants ownership of those files.

For a separately approved task with that support, load the runner in
the owner and select exactly one mode. Preparation returns a command and
a single-use completion callback. It does not start any process.

```python
command, finish = runner["prepare_candidate_evidence"](
    task, python=reviewed_python, manifest_sha256=reviewed_manifest_sha256,
    mode="clean",
)
```

| Mode | Manifest | Files under `linux-cli-acceptance` | Final result version |
| --- | --- | ---: | ---: |
| `clean` | v11 without retained SPV | 45 | 36 |
| `handoff-refusal` | v12 | 32 | 38 |

Each set includes a selection, start marker, inputs, result and the
process and stream records for the selected path. Reserve up to 256 KiB
for the selection, 2 MiB for the buyer exchange output, 256 KiB plus
one byte for clean recovery output and 64 KiB per other file. Allow
separately for fixtures, supervisor output, storage overhead, time for
readback, the spending floor and other reservations.

The returned command binds both digests and the execution mode. Only
that command can use the reserved files. It compares the preflight
and offer refusal captures before payer setup. Each probe read checks
its own stream while other processes may still be writing. The final
readback requires every selected writer to have closed and its actual
bytes to match. The command emits a private JSON receipt instead of
the ordinary completion line.

Apply the [owner checks](#reserve-package-evidence-before-foreground-capture)
to the unmodified command and its actual receipt. Require
`RUNNER_EVIDENCE_MATCHED`, retention of all reserved files, a private
`linux-cli-acceptance.json` record and successful task closure.
`durableFilesRegisteredByRunner` remains false and `productAcceptance`
remains `NOT_ESTABLISHED`. Preserve partial evidence on failure. Never
retry the reservation or reuse the task.

## Future managed invocation

Before attempting a full run, confirm that the task owner can account
for new database files and journals at creation. The selected paths
must start absent. A supervisor requiring their file identities before
launch cannot close the full run under that contract. Do not precreate
placeholders or adopt unknown files.

The runner can check the selected manifest, runtime binary, source tree and
text fixtures before native execution. Supply the manifest digest retained
from the independent review. Both file-check and execution modes check the
owner-execute bit on the selected Node binary and read its ELF header during
the full digest pass. The RPC server and ledger probe require little-endian
ELF64 for x86-64 or ARM64. On Linux the target must match the host. An
offline file check on another system accepts either target. These checks
cannot establish the Node version or verify dynamic library availability.

The file check and ordinary execution require the output path to be
absent before the first runtime read. The file check samples it again
before reporting success. Ordinary execution uses exclusive directory
creation. The separate reserved command above verifies the exact existing
directory and registered files. A successful file check reserves no path.

On a caught failure the runner exits with status 1 and writes
`API_CREDIT_LINUX_ACCEPTANCE_UNKNOWN` followed by a separate `stage=` line
to standard error. The stage locates the last attempted step and does
not imply successful completion, rollback or permission to retry.

During execution, a specific `PREFLIGHT_` stage identifies the check
in progress when the Node preflight stopped. The same label appears as
`refusalStage` in the private preflight process report. Use the suffix
to locate the relevant part of the reviewed input.

| Suffix | Inspect |
| --- | --- |
| `SELECTION` | The complete positive transcript and public refusal profiles |
| `HANDOFF` | The v12 alternative derived from that transcript |
| `OBSERVER` | The observer selection, replay and purchase data |
| `ATTESTATION` | The observer envelope and its initial verification time |
| `RPC` | The four RPC routes and their binding to the purchase and inclusion |
| `PROOF_INPUTS` | The original query and service proof inputs extracted from the commands |
| `GRANT` | The predicted grant, workload and selected grant ID |
| `QUERY_PROOF` | The capability proof for the original grant lookup |
| `SERVICE_PROOF_001` through `SERVICE_PROOF_100` | The indicated original in submission order |
| `SUMMARY` | The final preflight summary and its encoding |

For example, `PREFLIGHT_SERVICE_PROOF_064` refers to the 64th
`submitService` in `run-commands.jsonl`, independent of proof batch
size. The final replay has no separate number. A label does not identify
the cause of rejection. The runner accepts a label only after sending
the complete input and observing EOF, exit 1, empty stdout and the exact
bounded diagnostic before the deadline. An ambiguous failure stays at
`PREFLIGHT`. The runner keeps the result unknown in either case.

During host preparation, initial execution and subsequent startup checks,
`SPENDING_SPACE_READ` means the runner could not validate the directory,
device or filesystem measurement. A directory replacement detected during
host preparation takes precedence over a low reading. Only a measured
`SPENDING_CAPACITY` refusal adds a third line with `spending-available-bytes`,
`spending-required-bytes` and `spending-shortfall-bytes` from the same
observation. Keep those counts private. The file-only check still reports
insufficient space in its result without attempting a launch.

At initial admission, the file check and execution commands report the
same package failures as the managed readback. For example, look up
`PACKAGE_004_DIGEST` in the fourth `node_modules/` row of the selected
manifest's `sourcePins`, counting from one and skipping local rows.
`BUYER_SCOPE_NNN` and `PROVIDER_SCOPE_NNN` use the same sorted scope
positions as `--check-installed-packages`. The later checks inside a
running exchange keep their enclosing execution stage.

For a fixture failure, match the fixed role to a `fixturePins` key.
For example, `FIXTURE_RUN_REPLIES_DIGEST` means the bytes for `runReplies`
had the expected length but a different digest. `SIZE` means the text
length differed after a successful read. `READ` includes file policy
and size limit failures during the read. `METADATA` covers the private
binaries and the initial RPC descriptor checks. `FIXTURE_PATHS` covers
the subsequent store and journal path checks. Diagnostics omit paths,
digests, input values and exception messages.

The check reads only file metadata for the buyer
credential and both TLS bundles. It launches no application and writes
no evidence files.

Both modes read the same pinned text bytes and check the buyer transcript
before launching any stage. The check requires 106 commands ending in an
unanswered close, 105 reply templates and one recovery reply template. Each frame
must be a UTF-8 JSON object with a single LF terminator. The buyer line
limit excludes the LF. Input and output totals include every LF. The
check also measures the encoded preflight selection against the 16 MiB
limit, including JSON escaping. The report includes the two buyer frame
counts and the encoded byte count. On paths that recover history, both
modes also check the first expected historical response against the clean
V6 result shape. Node preflight still validates the original commands,
their proofs and the funding and service exchanges.

```sh
python3 -I -S -B qualification/api-credit-linux-acceptance.py \
  --check-candidate "$SPV_TASK_SCRATCH/manifest.private.json" \
  --manifest-sha256 "$REVIEWED_MANIFEST_SHA256"
```

The runner derives the purchase expiry and attestation window from
the pinned buyer, provider and observer inputs. Both modes reject a
funding allowance that cannot fit even at the earliest permitted start.
Clean runs need at least the funding allowance plus 2,053 ms. This includes
the 1,050 ms pause, 1,002 ms for history bootstrap and one whole millisecond
for a probe to start. Retained funding also needs its observation allowance.
The purchase must cover funding and the service pause. The attestation
must cover funding and still be current at observer preparation.

A structurally valid candidate may be too early or expired. Read
`fundingWindowFitsAtCheck` alongside `fundingStartWindowMs`. The file check
samples the wall clock once and reports signed decimal strings in milliseconds.
A positive `opensIn` means the earliest permitted start is still ahead.
At `closesIn` equal to zero the last allowed start has already passed.
For example, `opensIn = -3000` and `closesIn = 2900` leave strictly less
than 2,900 ms before the funding allowance stops fitting. The final
permitted attestation age second counts in full.

`startupDeadlineAllowanceMs` is the separate, exclusive limit at the
start of the monotonic execution budget. It deducts the funding allowance,
the service pause, any retained observation reservation and the history
bootstrap where applicable. Execution with recovery must still leave at least
one whole millisecond beyond these reservations at each startup check.
Startup must satisfy both clocks. Only a matched
retained observation releases its reservation. The file check reserves
no time. Execution samples the clocks again before creating output, before
Node preflight and before starting each peer and buyer. Preflight must
return the same five window fields. These checks give no guarantee about
I/O latency or completion.

The file check reports required, available and missing bytes for the
selected spending directory. The requirement includes 10 GiB, the declared
reservation, twice the database limit and 64 KiB. The runner takes the
smaller of the available fragment and block totals. Check
`spendingCapacityFitsAtCheck` separately from the file match status.
The existing profile file can have its own mount. Its device observation
does not predict the device of a new file.

Execution requires enough space before creating evidence. When the output
directory shares the selected device, the first new receipt must match it.
The Node preflight must agree on the exact requirement. The runner samples
the available space again before the public refusal check and during peer
and buyer startup. These observations reserve no space and leave the
storage manager and the spending file owner responsible for their checks.

After separate native approval and source/dependency/runtime/resource review,
an owned task may invoke the source candidate with the reviewed digest.

```sh
python3 -I -S -B qualification/api-credit-linux-acceptance.py \
  --execute-candidate "$SPV_TASK_SCRATCH/manifest.private.json" \
  --manifest-sha256 "$REVIEWED_MANIFEST_SHA256"
```

No approved native invocation has occurred. The outer approved task-storage
launcher supplies `SPV_TASK_SCRATCH`, its lease, quota, mounted-volume identity,
global reservations, ten-GiB floor and foreground process-group supervision.
This harness neither creates/adopts a storage root nor supplies an OS sandbox.

The private manifest has exactly `version: 11`, `node`, `repository`,
`sourcePins`, `fixturePins`, `bootstrapMs` and `totalMs`. `node` has an absolute
path plus exact `bytes` and `sha256`; `repository` is the reviewed absolute
ordinary source tree. `sourcePins` lists unique relative `path`, `bytes` and
`sha256` rows, including this runner, both CLIs, their catalogs and admission
modules, the shared module source guard, and the service command codec. Pin
the fixed preflight, provider, ledger, spending, and signer contracts and
probes, the negative and offer-refusal modules, the RPC fixture contract and server,
the payer setup and observer preparation entries,
the observation producer and its shared core, and every source and package
row in both catalogs, plus `package-lock.json`. The runner uses catalog rows from the bytes it just
verified. Before launching Node it also checks each catalog's path, byte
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

Both variants require these seventeen `fixturePins` in the owned scratch directory.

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
| `providerTls` | `provider-tls.bin` | 131080 (minimum 10) |
| `credential` | `credential.bin` | exactly 32 |
| `observerPreparation` | `observer-preparation.json` | 262144 |
| `rpcFixture` | `rpc-fixture.json` | 4194304 |
| `rpcTls` | `rpc-tls.bin` | 131080 (minimum 10) |

The RPC fixture is canonical JSON without a trailing LF. Its version 1
record binds `buyerPort`, `providerPort`, `originalTransactionHash` and
`transcript`. Use distinct ports for both RPC endpoints and the service.
The 16 MiB preflight input limit includes all encoded text fixtures.

Preflight replays the ordered method, parameters and response rows for
`/rpc/first`, `/rpc/second` and `/rpc/account` through the buyer's read
codecs. On the provider route `/` it checks two readiness sessions, both
absent lookups, the original publication row and confirmation at the
selected observer position. The parent compares each route count and
the fixture digest before the offer refusal or either application.
The runner starts one fixed `qualification/api-credit-linux-rpc-server.mjs`
child after the offer refusal. This entry remains unexecuted. It receives
only two selected regular file descriptors in addition to its standard
streams and rechecks the transcript and TLS digests. Its HTTPS buyer and
WebSocket provider listeners bind numeric loopback. Both catalogs must
cover the WebSocket wrapper and its package manifest. All children share
the same fixed environment with optional WebSocket accelerators disabled.

The parent checks readiness before journal initialization and provider
startup. After BOUND, every selected route must match with zero pending
reply writes before observer preparation and grant activation. After
provider close, the parent closes the control pipe and requires the exact
terminal record, EOF on both output streams, empty stderr and exit zero
before ledger observation or recovery. The RPC stdout and stderr capture
limits are 4096 and 8192 bytes. Failure keeps an UNKNOWN process report.
No RPC process is launched in check-only mode. In-memory checks exercise
the protocol without listening on any port.

The observer preparation fixture is canonical JSON plus LF with `version: 2`,
an `observations` array of `expectedRevision` and recorded `reply` pairs, and
an `attestation` containing the `observerRevision`, `outboxRevision`, public
`request` and signed `envelope`. The prepared request is never derived from
the running buyer's output. Preparation and provider activation use the same
observer storage capacity, derived from the selected service-store capacity
within the observer store's supported range.

Files must be private, owned regular files with one link and no symlink
ancestors. Every selected database and the journal directory must be a direct
child of its declared private root inside this task's scratch. The payer,
spending, service, intake and selected observer databases must be absent at
admission. Reserve the five names and their SQLite sidecars separately from
the journal directory. Payer, intake and observer stores also reserve every
sibling beginning with their basename followed by a hyphen.

The observer and spending roots must start empty. Only the spending owner
uses its root. Recovery selects the original payer and service paths. Signer
inspection selects the original spending path, device and file limits.
The provider and journal setup must agree on the journal path and device
selection must match the spending profile.

Bootstrap is 1-60000 ms. One total deadline of at most 120,000 ms
spans output creation, preflight, payer setup, the RPC fixture lifetime, journal initialization,
provider lifetime, observer preparation, both buyer application
processes, the one public-offer refusal attempt, the one fixed service-negative
probe and the two fixed ledger probes. The separately bounded provider
command/execution/start/close allowances do not renew this parent deadline.
Both candidate modes encode the selected UTF-8 inputs once. The two
ledger probes reuse the same ten input strings. The service-negative probe
adds the negative profile. Observer preparation receives only the provider
profile, activation and observer preparation. The file check reports
`maximumProbePayloadBytes` for each stage, including JSON escaping and the
longest possible opening allowance. Payer setup permits 1 MiB including
the single RUN profile. Observer preparation permits 2 MiB.
Each ledger probe and the service-negative probe permit 9 MiB.

The parent computes an initial opening allowance after reserving
the evidence files and checking any live peer. For the service-negative
probe and the first stopped ledger probe on a recovery run, it subtracts
1,002 ms for the history reader. Observer preparation also reserves the
1,050 ms service pause. The parent checks that at least 1 ms remains
for the probe both before framing the selection and again before launch.
The handoff refusal run and the ledger check after recovery use the full
remaining allowance. Every framed probe needs one whole millisecond at
launch. If preparing the frame used part of its allowance, the parent
reduces `maximumOpenMs` in the prefix. The selection bytes stay in place
even when the new value has fewer digits.

If the probe cannot start with this reserve, its private process report
records `historyBudgetRefused`, `remainingWholeMs`,
`reservedServicePauseMs` and `minimumRecoveryBootstrapMs`. The parent attempts the normal provider
and RPC close sequence if the service-negative probe could not start.
The run stays UNKNOWN even if close succeeds. The original deadline still
applies to child exit and peer shutdown.

The service-negative probe counts input reading and selection processing
against the same local opening allowance.
The fixed ledger probe
captures an observed local monotonic deadline before reading that envelope and
checks it before acquisition and subsequent admission. Neither allowance is a
preemptive timeout, a common-clock proof or an OS/process lifetime guarantee. No child
entry starts after an observed total-deadline expiry. The parent uses
one final clock reading for both launch admission and the bootstrap
argument. The buyer, provider and history reader receive the smaller of
the selected bootstrap limit and the remaining whole milliseconds. If
the final reading falls below the launch minimum, the private process
report records `remainingWholeMs` and `minimumLaunchMs` and the child
does not start. The separate pre-recovery probe refusal above still
records its history reserve. Pipe readiness and terminal success are checked against the
same deadline. A late event leaves the phase unknown even when the child exit
code is zero. The original product byte limits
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

The provider normally has room for START, ADMITTED and CLOSE_RECEIPTS. Only after
the entire ACTIVATE command has been written can the parent instead retain
START and one longer `FUNDED_NO_NEW_GRANT` frame. The parent derives the
settlement ID from the selected authority and transaction in the original
attestation request. It checks the command ID, payment hash, funding
commitment, expiry and all fixed fields byte for byte. The only variable
field is the canonical observation time in milliseconds, from expiry
through the largest safe JavaScript integer. Partial or mismatched frames
cannot identify a late payment.

A complete match records the observed status, the exact frame size and
SHA-256 including LF, and the need for reconciliation in the private
provider report. The frame stays in the bounded private output. The
process status remains UNKNOWN and the buyer stops before handoff. This
observation grants no authority to pay, activate, dispatch or compensate.
The parent sends no further command. The separate handoff refusal run
never selects this diagnostic.

The provider's SDK console
lines have a separate 4-KiB cap and match its selected loopback endpoint, chain
IDs and original payment hash where present. An incomplete line at EOF
leaves the outcome unknown. Only the control FIFO can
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
then requires the explicit provider CLOSE_RECEIPTS/EOF/zero-exit barrier. Both
ledger/intake/payer/spending/signer probes remain: one before fresh keyless recovery
and one afterward. The existing whole-original ledger verifier still requires
one grant, exactly 100 original successful requests/executions, 100 consumed
units, no held units and the original remaining balance. Thus these negatives
cannot be accepted merely because some HTTP error was returned. They add no
store connection, buyer command or spending/signing operation.

An expired purchase would make a refusal ambiguous. The parent samples
the wall clock before starting the probe and after its successful exit.
The probe separately samples before each exchange and after each confirmed
client close. Each sequence must be nondecreasing and strictly earlier
than the purchase expiry in the matched buyer and provider terms. The
monotonic deadline and recovery reservation still apply. These checks
do not extend the observer window or require a live purchase for the
later stopped history inspection.

On a window refusal before launch or after a known exit, the parent
attempts normal provider and RPC close once under the original deadline.
The child can report a window refusal only between exchanges with no
client outstanding. This requires complete input, EOF, exit 1, empty
stdout and exactly `API_CREDIT_LINUX_NEGATIVE_PROBE_WINDOW_REFUSED`
with one LF on stderr. After successful peer close the final stage is
`SERVICE_REFUSALS_WINDOW`. A close failure stays at `PROVIDER_RPC_CLOSE`.
Neither path enters ledger inspection or recovery, retries a request or
produces a successful run result.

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
history), one provider, one payer setup, one journal initializer, one preflight,
one RPC fixture, one observer preparation, one service negative probe and
two ledger probes. The retained variant adds a funding observation.
The same total deadline remains.

This is an additional fixed acceptance case, not a product retry or automatic
repair of an unknown operation. Native execution remains disabled. The marker
is sanitized observation DATA, not authentication or physical-release evidence.
The actual CLI/package namespace and Linux run remain unexecuted; full G1/G2,
different-payment handoff, concurrency and interruption requirements stay OPEN.
