# Staged checks and store ownership

[Linux acceptance guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [Current status](../../STATUS.md)

Each partial check stops at a different boundary. Select the operation before reserving files. Follow the [full execution contract](execution.md) for a complete candidate.

Run examples from the repository root. Native G1 acceptance remains open.

- [Check staged proofs before starting the applications](#check-staged-proofs-before-starting-the-applications)
- [Check a staged offer refusal before opening stores](#check-a-staged-offer-refusal-before-opening-stores)
- [Stop after creating the managed payer](#stop-after-creating-the-managed-payer)
- [Initialize the empty provider journal under task ownership](#initialize-the-empty-provider-journal-under-task-ownership)
- [Allocate both fresh provider stores before their first writes](#allocate-both-fresh-provider-stores-before-their-first-writes)
  - [Reserve the managed store channels](#reserve-the-managed-store-channels)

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
`linux-candidate-preflight.json` using the same [owner checks](installation.md#reserve-package-evidence-before-foreground-capture).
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

---

[← Staging and retained funding](staging.md) · [Guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [→ Process evidence, invocation and failure handling](execution.md)
