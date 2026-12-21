# Staging and retained funding

[Linux acceptance guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [Current status](../../STATUS.md)

Stage on the [selected installation](installation.md). Keep the retained funding variant separate from the clean scenario.

Run examples from the repository root. Native G1 acceptance remains open.

- [Prepare a candidate on the selected installation](#prepare-a-candidate-on-the-selected-installation)
- [Assemble all seventeen synthetic inputs and the manifest](#assemble-all-seventeen-synthetic-inputs-and-the-manifest)
- [Assemble and stage the fourteen clean text files](#assemble-and-stage-the-fourteen-clean-text-files)
- [Clean acceptance with retained funding SPV](#clean-acceptance-with-retained-funding-spv)

## Prepare a candidate on the selected installation

If the task already has a complete reviewed command capture, use
[`stage_assembled_channel`](channel.md#stage-the-complete-channel-output) for the
final call. The review and receipt requirements below apply to both paths.

An authorized Linux task owner can use the following three Python calls
with one fresh managed task. They produce ordinary version-3 planning
bytes, a version-4 candidate and a version-11 manifest. Keep both returned
byte strings from each planning call private. Only the last call stages
fixtures. The first call can optionally register the store directories.
Propagate any failure to the task manager. A `mark_stage` callback
can retain the last stage name without recording private data.

First review the [source plan](installation.md#check-the-full-package-selection-before-g1)
before installation and independently select the target Node binary's
`bytes` and `sha256`. The example starts with an exclusively held, empty
scratch directory. Omit `provision_layout=True` if the task already has
the [private store directories](purchase.md#derive-storage-paths-for-a-fresh-task).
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

For [one synthetic purchase](channel.md#plan-the-channel-from-one-synthetic-purchase),
replace both `bundle_input=templates` and `channel_input=funding_and_cycle`
with `purchase_input=purchase`, where `purchase` is the
[ten-field object](purchase.md#assemble-a-purchase-with-synthetic-observer-pages). The owner rejects mixed sources before inspecting the installation
or provisioning the layout. Keep the returned request bytes unchanged.

The owner first validates and copies the
[workload](channel.md#plan-service-requests-from-the-task-templates). A malformed
workload stops at `WORKLOAD` before host inspection or layout writes.
Use the same `bundleInput`, `channelInput` and `workload` objects as the
[task channel](channel.md#plan-the-task-channel-before-collecting-headers) or the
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

For [out-of-order batches](channel.md#assemble-the-reviewed-channel-in-one-command),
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

Both paths use the [version-4 fields](channel.md#assemble-a-candidate-from-a-reviewed-service-plan)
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

## Assemble all seventeen synthetic inputs and the manifest

Use this alternative only in a fresh managed task for disposable test
identities. Its owner supplies independently prepared synthetic bytes in
memory. Never supply a wallet, production key or existing user credential.
The helper cannot distinguish test material from production material. It
does not generate keys, validate certificates or establish proof validity.
Registered files can be retained as private evidence on failure.

First derive the three pins for the compact selection. The two TLS pairs
use the same [frame format](../../src/issued-provider-operator-bootstrap.js)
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

## Assemble and stage the fourteen clean text files

The [clean manifest builder](../../qualification/prepare-clean-manifest.py)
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

## Clean acceptance with retained funding SPV

Use this optional variant only when an independently reviewed local SPV
bundle and the synthetic RPC transcript describe the same transaction and
commitment Momentum. Select `--source-pin-plan --retained-funding` to include
the observer CLI, the local observer and the commitment expectations module.
Keep the digest of that plan with the selection. Adding the `fundingSpv`
fixture to a selection with the ordinary plan digest fails manifest assembly.

The additional private file `funding-spv.json` has a limit of 262144 bytes and
contains exactly `selection`, `configuration` and `commitmentMomentumHash`.
Add its reviewed byte count and SHA-256 under `fixturePins.fundingSpv`.
Follow the [managed local bundle contract](../FUNDING_SPV_COMMITMENT_EXPECTATIONS.md#managed-local-bundle)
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

---

[← Fixture generation from reviewed responses](responses.md) · [Guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [→ Staged checks and store ownership](stores.md)
