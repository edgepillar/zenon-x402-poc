# Process evidence, invocation and failure handling

[Linux acceptance guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [Current status](../../STATUS.md)

Read the [store ownership requirements](stores.md#reserve-the-managed-store-channels) before selecting a launch mode. Preserve incomplete evidence and keep uncertain outcomes on hold.

Run examples from the repository root. Native G1 acceptance remains open.

- [Reserve process evidence for a full candidate](#reserve-process-evidence-for-a-full-candidate)
- [Future managed invocation](#future-managed-invocation)
- [Ownership, bounds and preserved failures](#ownership-bounds-and-preserved-failures)
- [V6 selected service authorization negatives (unexecuted)](#v6-selected-service-authorization-negatives-unexecuted)
- [V7 public-offer refusal before provider or credential (unexecuted)](#v7-public-offer-refusal-before-provider-or-credential-unexecuted)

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

Apply the [owner checks](installation.md#reserve-package-evidence-before-foreground-capture)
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
offer-rejection observation. See [the result contract](../API_CREDIT_PUBLIC_PROFILE_REFUSAL.md).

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

---

[← Staged checks and store ownership](stores.md) · [Guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md)
