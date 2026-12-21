# Recovery and stopped ledger inspection

[Linux acceptance guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [Current status](../../STATUS.md)

Compare the ordered results with the [original requests](history.md) in a fresh process. Keep performance measurements separate from the replay and ledger checks.

Run examples from the repository root. Native G1 acceptance remains open.

- [Reopen all 100 originals in one reader](#reopen-all-100-originals-in-one-reader)
- [Model restoration during execution fencing](#model-restoration-during-execution-fencing)
- [Revalidating a proposed ledger write](#revalidating-a-proposed-ledger-write)
- [Repeated charge terms during restore](#repeated-charge-terms-during-restore)
- [Compare process costs and file sizes](#compare-process-costs-and-file-sizes)
- [Read individual process times](#read-individual-process-times)
- [Locate startup costs](#locate-startup-costs)
- [Read the total run time](#read-the-total-run-time)
- [Reading the stopped provider ledger](#reading-the-stopped-provider-ledger)

## Reopen all 100 originals in one reader

The parent derives one [recorded history](../API_CREDIT_RECORDED_SERVICE_RESULTS.md)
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
[admission calculation](../API_CREDIT_RECORDED_SERVICE_RESULTS.md#inspect-several-originals-for-one-grant)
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

The [paired checkpoint cases](../../qualification/api-credit-paired-checkpoint.cases.mjs)
supply individually stable payer records with the same payment bytes and
different funding revisions. The second provider query must never start.
This also holds when the second response is missing, a local original is
absent between hits or the provider refused the first lookup. The fixtures
vary declared local reads. They do not establish that a physical V6 store
returns inconsistent rows.

The [paired history suite](../../qualification/api-credit-recorded-funding.behavior.mjs)
includes 16 [funding history comparisons](../API_CREDIT_FUNDING_INSPECTION.md#compare-a-retained-purchase-with-both-histories)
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

Nine [service history comparisons](../API_CREDIT_FUNDING_INSPECTION.md#compare-service-results-for-one-recorded-grant)
exercise a selection of up to 100 requests against the original purchase,
grant balances and individual inspection results. These cases use declared
outputs, including an issued one-unit profile and unequal snapshot counts.

The stopped reader counts requests under the selected grant at open.
The [balance checks](../API_CREDIT_RECORDED_SERVICE_RESULTS.md#inspect-several-originals-for-one-grant)
require exact consumption and reservations once the selection covers
that count. After 99 one-unit successes, a released final request leaves
one unit available. An uncertain final request keeps that unit held.

The [single-result cases](../../qualification/api-credit-single-recovery-charge.cases.mjs)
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

The [memory fixture](../../qualification/api-credit-history-payment.fixture.mjs)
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

Both full histories pass through the [recorded history command coordinator](../API_CREDIT_RECORDED_SERVICE_RESULTS.md#inspect-several-originals-for-one-grant)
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

The [interruption cases](../../qualification/api-credit-recorded-funding.behavior.mjs)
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
close. The [history owner](../API_CREDIT_RECORDED_SERVICE_RESULTS.md#inspect-several-originals-for-one-grant)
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

The [pacing checks](../../qualification/api-credit-history-pacing.cases.mjs)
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

## Model restoration during execution fencing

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

The [100-call memory test](../../test/service-credit-ledger-writes.test.mjs)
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

## Revalidating a proposed ledger write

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

## Repeated charge terms during restore

A V1 charge digest covers the grant, offer, request terms and price.
The request ID is checked separately for ordering and replay. During
each restore the model compares the validated scalar fields of adjacent
rows. It builds a digest input for the first row and whenever the terms
change. Each row must still carry the computed digest. Nothing is
reused across restores.

A local counter on Node 24.22.3 recorded calls to `requestDigestInput`
and charge hashes inside `fromState` for the [100-call memory
fixture](../../test/service-credit-ledger-writes.test.mjs). Both workloads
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

## Compare process costs and file sizes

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

## Read individual process times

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

## Locate startup costs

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

## Read the total run time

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
bootstrap](../API_CREDIT_LOOPBACK_READ_BOOTSTRAP.md). The preflight states the selected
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

---

[← Request timing and storage observations](history.md) · [Guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [→ Grant, request and handoff planning](requests.md)
