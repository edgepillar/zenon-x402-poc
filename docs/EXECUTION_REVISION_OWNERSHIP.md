# Execution runtime revision ownership

The [retained qualification](../qualification/execution-revision-owner.actual-local-result.json) records 36 DATA cases over declared synchronous memory CAS ports and 1,813 earlier source-bound controls. The actual SQL claim, native execution-owner binding, competing processes, Linux and physical release are NOT_ESTABLISHED. G0-G5 acceptance remains OPEN.

The durable runtime uses `createServiceCreditExecutionPreparationOwner`.
Its first snapshot observes a revision without claiming it. The first
successful preparation reserves the request and advances the revision
in a single transaction. A contender that loses this initial comparison
returns STALE without making a reservation or calling the application.
An exact replay can return the recorded result without advancing the
revision, including on the first request after reopening.

A successful fresh call advances the revision three times, once each for
preparation, the invocation fence and completion. The loopback demo and
the local load pilot use this sequence. They still require the matching
callback count, recorded results and grant totals.

A matching execution, pending work, a sealed generation or a full history
selects a deferred preparation read. The store checks the revision, original
terms and duration in that transaction before classifying the request.
An existing original takes precedence over capacity. Its recorded result,
unknown outcome or conflict remains available even when all slots are full.
A read cannot reserve units or invoke the application. A missing match and
missing blocker at the expected revision indicate an invariant failure.
Legacy callers can still use `claimDurableExecutionOwnership` separately.

After successful preparation, only exact APPLIED acknowledgements advance the
runtime's owned revision. UNCHANGED preserves it. A stale write or foreign
snapshot then retires the controller into HELD. A malformed receipt, lost
acknowledgement or unknown write error also keeps the controller held. It
cannot adopt the observed winner, reclaim or automatically retry.
The existing store's CAS still compares the expected revision inside its
transaction. A known unchanged business refusal keeps its original error only
after confirming that the owned revision remains current. For a refused first
preparation, the contender has no owned revision. An unchanged or newer
observation clears its previous preparation target and retains the refusal.
An unclaimed contender remembers the highest enabled revision it has seen,
including a newer revision in a STALE receipt or the read after a refusal.
That revision grants no ownership. On a later explicit request the contender
reads a fresh snapshot. An equal or higher revision allows another comparison.
A lower revision or disabled execution state puts the contender in HELD
before it can submit another preparation. This check applies during the
lifetime of the controller and does not persist across restarts.

If SQLite returns BUSY at preparation's `BEGIN IMMEDIATE`, the store
checks that no transaction started and the original file is still selected.
One deferred read can classify an existing original at the expected revision.
An exact terminal original retains its recorded outcome. An exact in-flight
original returns `RECOVERY_REQUIRED`, and a changed request or duration
retains its conflict error. A fresh request blocked by pending work,
a sealed generation or a full execution history retains its specific
store refusal. If the read finds no matching record or blocker, the busy
refusal stays in force.
A later explicit request from an unclaimed contender starts from a new
snapshot. The read can fail if the writer blocks readers. Failures inside a
write transaction follow the existing uncertainty rules.

Existing store validation, ledger and execution snapshots, metadata, original
outcomes and the four history lookups use deferred reads. These cover offers,
activations, request identities and original funding grants. A grant lookup
can refresh its lifecycle, so it keeps a writer reservation. Deferred reads
on a writable connection do not provide a physically read-only handle.

Normal writes reuse that atomic CAS and do not add full snapshot reads before
and after every write. Read-only request lookup is checked on both sides. The
owner verifies its revision and then reads the monotonic clock immediately
before entering the callback. Timer scheduling and the final revision read
can consume the remaining time before a timer wake runs. At or after the
deadline the owner skips the callback. With a current revision and successful
timer cancellation, it records OUTCOME_UNKNOWN with DEADLINE_EXPIRED. A
failed clock read or uncertain cancellation takes the LOST_CONTROL path.
A foreign revision retires the owner without a terminal write. The units
remain held in all three cases.

The claim and controller return no reusable invocation capability. Existing
PREPARED/MAY_HAVE_STARTED transitions, deadlines, UNKNOWN reservations, terminal
results and ledger rules still decide the original operation. A new controller
does not cancel an already-started external effect or authorize a second one.
In-flight work remains uncertain until the existing recovery protocol resolves
it. Funding/signing ownership and the two-store provider lifetime are separate.

This barrier applies to runtimes using this exact fixed revision protocol.
It does not prevent an unguarded legacy client or an independent database writer
from using the underlying store. Deployment must pin the supported source graph
and exclude such writers; coexistence with older binaries is not qualified.
Native cross-process and full OWNER_FENCING acceptance remain OPEN.

## Evidence

The retained DATA entry exercises the legacy revision controller and its
claim selector. The [preparation controller tests](../test/service-credit-execution-preparation-owner.test.mjs)
and [transaction tests](../test/service-credit-execution-preparation-transaction.test.mjs)
use synchronous in-memory ports. SQLite contention, process restart and
both CLI programs require separate verification. The hosted 108-control
capacity profile does not exercise the durable owner.

## Native integration draft

The `sqlite-store` integration command runs the complete
`test/service-credit-sqlite-store.test.js` file by itself. It requires at least
150 passing tests and a complete report with no failures, skips, cancellations
or TODOs. Results from other integration files cannot satisfy this count.

For a separately authorized check of the two durable entry points, use
`bash scripts/test-native-integration.sh demos --durable-only`. It runs
`demo:service-credit-durable-loopback` and then
`pilot:service-credit-durable-local-load` once each. Both must exit zero
and emit their own exact success line. A failure in the first entry still
allows the second to report its result and fails the overall check.
The full `demos` selection still runs all six entries in the same order.
Neither selection exercises the separate two-process contention cases.

The launcher caps contention TAP stdout at 64 KiB before parsing and
caps the combined diagnostic capture at 64 KiB. Either overflow fails
the round. The launcher consumes excess bytes without retaining them.

The process-contention regression makes two owners observe the same revision
before either starts preparation. It covers the same original and two
distinct originals. Each case requires one callback, one durable debit and no
held units. Each worker returns a distinct synthetic result. A new owner must
return the winner's exact cached result after reopening, with no further
callback or write. The native integration draft requires 50 complete rounds
on Node 24.19.0 and reports how many passed if an earlier round fails.
The declared-memory suite checks 100 alternating winner schedules. Those
checks do not execute SQLite or establish native contention behavior.

The native workflow also defines a separate `run-native-v2-smoke` opt-in
for a reviewed same-repository pull request. It selects one complete round
of that same test on Ubuntu 24.04 and Node 24.19.0, with temporary SQLite
fixtures under the runner's temporary directory. The job uses Node's
built-in SQLite module and skips package installation. Its result covers
the two contention cases in that round. The job verifies the clean source
tree before contention and checks it again after a success or failure.
A cancelled run can lack the final source check. The existing `run-native-v2`
lane still selects the 50-round run and the other native integration suites.

The standalone SQLite reopen smoke provides an explicit `--p0-owner-reopen`
selection for the P0 stack. In a separately approved Linux task, run
`node qualification/sqlite-open-state-native-smoke.mjs --p0-owner-reopen`
with a fresh private `SPV_TASK_SCRATCH`. The spending and payer checks use
their normal owners, which can update the synthetic database (the payer
advances its owner epoch). The ledger and intake checks use read-only
inspection and require the original file generation after each close. The
P0 success marker is `SQLITE_P0_OWNER_REOPEN_SMOKE_PASS`. The default G1
selection requires read-only reopen and unchanged file generation for all
four stores and emits its own marker.

The native execution-owner suite selects four interruption points in an owned
test process. A bounded marker identifies a preparation COMMIT, an invocation
fence COMMIT, callback entry, or a completion COMMIT. The parent observes the
selected process stop before reopening. Recovery releases a reservation whose
durable phase is `PREPARED`. From `MAY_HAVE_STARTED` it retains the reservation
as `OUTCOME_UNKNOWN`, including a stop after the fence COMMIT with zero callback
calls. A recovery request repeated with its prior revision returns `STALE`.
At the new revision, the terminal state is unchanged. After completion,
recovery and exact replay preserve the cached result and the single debit.
These scenarios are prepared for native qualification. Hardware power-loss and
Linux product acceptance remain open.
