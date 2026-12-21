# Candidate manifest and synthetic purchase

[Linux acceptance guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [Current status](../../STATUS.md)

Use this reference to build individual inputs. For the complete purchase flow, start with [fresh inputs](fresh.md#check-a-fresh-purchase-before-acquiring-a-task).

Run examples from the repository root. Native G1 acceptance remains open.

- [Assemble the clean candidate manifest](#assemble-the-clean-candidate-manifest)
  - [Build a clean candidate from one private selection](#build-a-clean-candidate-from-one-private-selection)
  - [Try a custom G1 workload in memory](#try-a-custom-g1-workload-in-memory)
  - [Derive storage paths for a fresh task](#derive-storage-paths-for-a-fresh-task)
  - [Generate both task profiles from one scenario](#generate-both-task-profiles-from-one-scenario)
  - [Prepare the buyer challenge before funding](#prepare-the-buyer-challenge-before-funding)
  - [Prepare the unsigned funding block](#prepare-the-unsigned-funding-block)
  - [Review the synthetic commit pins before assembly](#review-the-synthetic-commit-pins-before-assembly)
  - [Assemble the synthetic original payment](#assemble-the-synthetic-original-payment)
  - [Prepare the unsigned grant lookup](#prepare-the-unsigned-grant-lookup)
  - [Reuse the unsigned selection for the grant lookup](#reuse-the-unsigned-selection-for-the-grant-lookup)
  - [Assemble a purchase with synthetic observer pages](#assemble-a-purchase-with-synthetic-observer-pages)

## Assemble the clean candidate manifest

For a new synthetic purchase with retained responses,
[prepare the clean set before opening a task](responses.md#prepare-the-clean-fixture-set-from-retained-responses).
Owners with a reviewed compact purchase can
[generate the complete fixture set in one managed task](responses.md#generate-the-complete-fixture-set-in-one-managed-task).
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

The [candidate command](../../qualification/prepare-clean-candidate.py)
combines the host receipt, compact bundle input and independent observer
without copying the device, runtime digest or generated file pins by hand.
It emits the same ordinary version-11 manifest as the three-frame builder.
Use it before staging. Keep the input, output and intermediate frames private.
On an installed Linux host the [managed task example](staging.md#prepare-a-candidate-on-the-selected-installation)
connects the package and host checks directly to planning and staging.

Use Python 3.10 or later and an independently selected Node 24 on `PATH`.
The command runs the local Node DATA producers sequentially with the same
restrictions as the offline example. It never executes the target path
supplied in the selection. It does not measure the machine again or read
installed packages, credential bytes or TLS files.

Try the complete preparation in memory first. The example builds the
expected selection, staging plan and manifest from an explicit example.
It then runs [the channel assembler](channel.md#assemble-the-reviewed-channel-in-one-command)
in a separate process. The same reader used for staging checks the
bounded output against the expected review. All three lines must match
byte for byte. Both reviews are simulated. The example writes no files.

```sh
python3 -I -S -B qualification/check-clean-preparation.py --candidate
```

The example [plans one purchase](channel.md#plan-the-channel-from-one-synthetic-purchase)
and checks the plan against the expanded channel, allowing only the input
digest to differ. It takes a checkpoint and two lists from an independent DATA
fixture. It [builds the two observer replies](channel.md#build-synthetic-observer-pages)
using the version 3 lookup plan, checks the expanded final provider poll
against the independent version 2 example, compares the unsigned request with the
independent example and checks the reply pin after assembly. It also
[builds both funding inputs](requests.md#derive-the-prepare-and-commit-inputs) and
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
Use [version 4](channel.md#assemble-a-candidate-from-a-reviewed-service-plan)
to carry a reviewed request plan through assembly and staging.
The following input table covers versions 1 through 3.

| Field | Value |
| --- | --- |
| `version` | Integer 1, 2 or 3 |
| `hostSelection` | Exact original JSON text passed to `--prepare-host-inputs`, preserving the original line ending |
| `hostReceipt` | Complete `HOST_INPUTS_PREPARED` line including LF |
| `bundleInput` | The [bundle object](rpc.md#build-the-clean-files-from-two-base-profiles) with `spendingFile.filePolicy` omitted from the canonical `runProfile` text. Versions 2 and 3 also omit `inclusion` and `profilePlan.observerRecordKey`. Version 3 omits the eleven paths below |
| `observerPreparation` | Version 1 only. Independently reviewed canonical version-2 observer line including LF |
| `observerInput` | Versions 2 and 3 only. Object containing exactly the three [observer strings](rpc.md#prepare-the-observer-from-retained-replies) `replies`, `request` and `envelope` |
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

For another selection, supply either [workload form](channel.md#plan-service-requests-from-the-task-templates)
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
For an installed target, start with the [managed preparation procedure](staging.md#prepare-a-candidate-on-the-selected-installation).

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
[host preparation procedure](rpc.md#prepare-linux-host-values-before-building-the-profiles)
with that input and retain the original receipt. The owner must provision
the private `budget`, `funding`, `provider` and `provider/observers` directories
under the same scratch root. Keep `budget` and `provider/observers` empty.
The helper neither creates directories nor probes the host.
For an empty managed task, the [installed preparation path](staging.md#prepare-a-candidate-on-the-selected-installation)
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

The [runnable example](../../qualification/check-clean-preparation.py)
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
fields passed to the [challenge builder](../../qualification/prepare-clean-purchase.mjs)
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
| `funding` | Only `originalRequest`, `compiledSporkIds`, `policy` and `runtimeContextDigest` from the [funding plan](requests.md#derive-the-prepare-and-commit-inputs) |
| `observations` | Only `frontierMomentum`, `frontierAccountBlock` and `buyer` from the [stable RPC cycle](rpc.md#prepare-a-stable-rpc-cycle-from-observations). The buyer supplies `heightTwo`, `sporks` (one page), `plasma` and `accountInfo` |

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
The [in-process funding helper](responses.md#prepare-managed-funding-from-a-retained-response)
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

For [managed preparation](responses.md#prepare-the-managed-purchase-from-the-reviewed-block),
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
| `funding` | The four fields `originalRequest`, `compiledSporkIds`, `policy` and `runtimeContextDigest` from the [funding plan](requests.md#derive-the-prepare-and-commit-inputs). Supply the object before adding the lookup proof |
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

The [in-memory example](../../qualification/check-clean-preparation.py)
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
| `expectedPins` | Independent commit binding and digests selected for the [funding plan](requests.md#derive-the-prepare-and-commit-inputs). Keep this object separate from the payment |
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
[the lookup message command](channel.md#prepare-unsigned-capability-messages) before assembly.

To build synthetic pages from hash and timestamp pairs, use the
[purchase assembly command](#assemble-a-purchase-with-synthetic-observer-pages).
For complete observer pages use the following owner call.

After obtaining the separate proof and observations, the owner can
replay the same two inputs from a fresh binary stream. This produces
the [ten-field purchase](channel.md#plan-the-channel-from-one-synthetic-purchase)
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
the inclusion transaction hash. The [channel planner](staging.md#prepare-a-candidate-on-the-selected-installation)
still checks the complete purchase and observation cycle. The
[in-memory example](../../qualification/check-clean-preparation.py) compares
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
with [pollPlan](rpc.md#generate-provider-lookups-from-the-retained-transaction).
Use the same values as for [purchaseInput](channel.md#plan-the-channel-from-one-synthetic-purchase).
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

---

[← RPC responses and observer inputs](rpc.md) · [Guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [→ Service and observer message assembly](channel.md)
