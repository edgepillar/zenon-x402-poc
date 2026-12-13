# Execution runtime revision ownership

The [retained qualification](../qualification/execution-revision-owner.actual-local-result.json) records 36 DATA cases over declared synchronous memory CAS ports and 1,813 earlier source-bound controls. The actual SQL claim, native execution-owner binding, competing processes, Linux and physical release are NOT_ESTABLISHED. G0-G5 acceptance remains OPEN.

The durable runtime starts by observing the ledger revision in a read
transaction. A separate connection holding a reserved writer lock can leave
its committed revision visible while the snapshot is read.
Its first successful preparation reserves the request and advances the
revision in one transaction. An owner that loses this first comparison returns
STALE. It neither reserves a unit nor enters the callback on that attempt.
The winner then uses the committed revision for the fence and result writes.
The callback still requires a committed fence and a current revision.

When the authenticated snapshot contains the requested execution, the owner
uses a deferred transaction to check the same revision, request terms and
selected duration against the linked prepared or terminal record. The read
cannot reserve credit or enter the callback. When the snapshot contains
nonterminal work for a different request, the same read transaction classifies
the contender without taking a writer reservation. A sealed generation or
one at its execution limit also refuses new work in a deferred read.
The store checks for an existing original first. This preserves its cached
result, unknown outcome or conflict even when every slot is occupied.
If no matching execution or blocking condition exists at the expected
revision, the inspection reports an invariant failure. A new request with
an available slot and no pending work uses the atomic preparation path.
Explicit restart recovery resolves a pending execution if its runtime has
stopped. The explicit
`claimDurableExecutionOwnership` operation remains available for legacy
callers and is separate from the durable runtime's request path.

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

The recorded-only reader selects the original request and linked execution
in one deferred read transaction. Opening an existing V2 store and loading
its committed grant index during HTTP admission also use deferred transactions.
The native HTTP integration case checks that a fresh session can return the
exact committed response while a peer holds a writer reservation, with one
debit and no second callback.
Actual mutations still reserve their writer inside their own transaction.
An exact conflict or a missing request keeps its existing result, and the
recorded-only read never enters preparation.

The `sqlite-store` integration command runs the complete
`test/service-credit-sqlite-store.test.js` file by itself. It requires at least
150 passing tests and a complete report with no failures, skips, cancellations
or TODOs. Results from other integration files cannot satisfy this count.

Normal writes reuse that atomic CAS and do not add full snapshot reads before
and after every write. Read-only request lookup is checked on both sides. The
fixed native owner additionally checks its revision immediately before entering
the application callback. This reduces redundant metadata reads without using
a newer revision to repair ambiguity. It is not a measured latency claim.

After arming the timer and confirming the revision, the owner samples the
monotonic clock again. If scheduling or the final read exhausts the window,
the service callback does not start. The ledger already records
`MAY_HAVE_STARTED`, so the owner records `OUTCOME_UNKNOWN` and keeps the
reservation held. An owner that loses its revision cannot settle the newer
record. Local tests cover these transitions with a controlled clock and two
owners sharing one in-memory record. SQLite contention and process timing
remain unverified by those tests.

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

The DATA entry uses the actual revision controller and pure SQL claim selector
with declared synchronous memory CAS ports. Credit-model composition uses the
real in-memory ledger. Neither supplies actual SQLite or native-owner evidence.
The in-memory store tests overlap two holders using the same request ID on
separate grants. The second holder must explicitly retry after the first
finishes. Each grant then has one debit and replays its own result. The
sealed and full cases check that fresh work attempts no writer reservation
and leaves both balances intact.

The reserved-writer and final deadline tests in
`test/service-credit-durable-execution-owner.test.js` require real SQLite.
They cover replay after reopen, refusal of fresh work at capacity and expiry
after the callback fence. On expiry, the first owner retires. A new owner
reads the unknown result with the original debit still held.
Those bindings require separate native qualification. The approved hosted
108-control profile and its 22 inputs remain unchanged; new local cases are
outside that hosted selection. No installation, SDK, socket, signature, nonce,
actual PREPARE, payment, native reopening or process interruption is authorized
by this source candidate.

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
callback or write. The stress check requires 50 complete rounds on Node
24.19.0 and reports how many passed if an earlier round fails.
The declared-memory suite checks 100 alternating winner schedules. Those
checks do not execute SQLite or establish native contention behavior.

The automatic workflow runs one complete round on the PR merge candidate
and on pushes to `main`. The `run-native-v2-smoke` label requests the same
check for the exact head of a reviewed same-repository pull request under
a separate job name. Both use Ubuntu 24.04 and Node 24.19.0, with temporary
SQLite fixtures under the runner's temporary directory. The job uses
Node's built-in SQLite module and skips package installation. Its result
covers the two contention cases in that round. The job verifies the clean
source tree before contention and checks it again after a success or failure.
A cancelled run can lack the final source check. The `run-native-v2` lane
selects the 50-round run and the other native integration suites.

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
