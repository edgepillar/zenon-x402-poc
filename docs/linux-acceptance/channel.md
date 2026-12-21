# Service and observer message assembly

[Linux acceptance guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [Current status](../../STATUS.md)

Use one [reviewed purchase](purchase.md#assemble-a-purchase-with-synthetic-observer-pages) to plan messages, assemble the channel and check the staging receipt.

Run examples from the repository root. Native G1 acceptance remains open.

- [Plan service requests from the task templates](#plan-service-requests-from-the-task-templates)
- [Plan the channel from one synthetic purchase](#plan-the-channel-from-one-synthetic-purchase)
- [Plan the task channel before collecting headers](#plan-the-task-channel-before-collecting-headers)
- [Build synthetic observer pages](#build-synthetic-observer-pages)
- [Prepare unsigned service batches](#prepare-unsigned-service-batches)
- [Prepare unsigned capability messages](#prepare-unsigned-capability-messages)
- [Plan the observer timing](#plan-the-observer-timing)
- [Prepare the observer message](#prepare-the-observer-message)
- [Assemble the reviewed channel in one command](#assemble-the-reviewed-channel-in-one-command)
- [Stage the complete channel output](#stage-the-complete-channel-output)
- [Assemble a candidate from a reviewed service plan](#assemble-a-candidate-from-a-reviewed-service-plan)
- [Stage the reviewed manifest and fourteen texts together](#stage-the-reviewed-manifest-and-fourteen-texts-together)

## Plan service requests from the task templates

Run this step before collecting service headers. The input contains
neither a payment checkpoint nor the later observer and binary material.
Review and pin the exact private UTF-8 JSON bytes, including any final LF.
Use these six fields only, within the same 16 MiB input limit.

| Field | Contents |
| --- | --- |
| `version` | Integer 3 |
| `hostSelection`, `hostReceipt` | The original host input and the complete host receipt as strings |
| `sourcePinsSha256` | The ordinary source plan digest |
| `bundleInput` | Use the [scenario object](purchase.md#generate-both-task-profiles-from-one-scenario) or four canonical JSON strings. The strings are the path-free `runProfile` and `providerProfile` templates, the reviewed `originalFunding` identity and the independent `inclusion` position from [grant planning](requests.md#plan-the-clean-grant-before-preparing-service-requests) |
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
[individual request planner](requests.md#plan-the-100-original-service-requests).
Preserve the strings in `originalRequests` in order without sorting their
inner keys. The output carries no authorization and establishes no grant.

## Plan the channel from one synthetic purchase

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
| `scenario`, `funding`, `observations` | The three objects from [unsigned preparation](purchase.md#prepare-the-unsigned-funding-block), including the version-2 scenario and the buyer's own observations |
| `accountBlock`, `expectedPins` | The retained synthetic block with its signature field and the independent commit binding and digests from [payment preparation](purchase.md#assemble-the-synthetic-original-payment) |
| `query`, `transport` | The lookup request ID and existing proof, plus the three deadlines from the [funding plan](requests.md#derive-the-prepare-and-commit-inputs) |
| `inclusion` | Independently selected `transactionHash`, `momentumHeight` and `momentumHash` |
| `provider` | The provider member of a [version-3 RPC cycle](rpc.md#generate-provider-lookups-from-the-retained-transaction) with its own account and height-two replies and a `pollPlan` |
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

## Plan the task channel before collecting headers

Use this path when the funding inputs and RPC cycle are already available.
It checks the full buyer budget before the owner collects 100 headers.
The example needs 59,270 service reply bytes plus 6,357 funding reply
bytes. A 65,536-byte output limit passes the service-only projection
and falls 91 bytes short here.

Keep the six request input fields above. Add one top-level `channelInput`
object with `originalPayment` and `rpcCycle` plus either
[`fundingPlan`](requests.md#derive-the-prepare-and-commit-inputs) or both
[`prepareInput` and `commitInput`](requests.md#generate-the-four-funding-exchanges-from-the-request-plan).
Encode each field as a canonical JSON string. Keep the independent
`inclusion` in `bundleInput`. Pin the entire private input within 16 MiB.
Leave out service headers, binary pins and expanded transcripts.

To [plan the unsigned observer request](rpc.md#plan-the-unsigned-observer-request)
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

## Build synthetic observer pages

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

## Prepare unsigned service batches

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

## Prepare unsigned capability messages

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

## Plan the observer timing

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

## Prepare the observer message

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

## Assemble the reviewed channel in one command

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
derives the [same profile checks](staging.md#prepare-a-candidate-on-the-selected-installation)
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

## Stage the complete channel output

The owner of the original managed task can pass all three lines in one
byte string. Bound the private capture to 16 MiB plus two 256 KiB lines.
Require success from every pipeline step and retain the assembler's
observed integer exit code. Follow the [installation review](staging.md#prepare-a-candidate-on-the-selected-installation)
for the entire staging plan. Supply its independently approved SHA-256
including the final LF. Never derive this approval from the capture at
write time. Keep the [three synthetic inputs](staging.md#assemble-all-seventeen-synthetic-inputs-and-the-manifest)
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

## Assemble a candidate from a reviewed service plan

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

## Stage the reviewed manifest and fourteen texts together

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
already registered manifest use the [three-frame staging path](staging.md#assemble-and-stage-the-fourteen-clean-text-files).

---

[← Candidate manifest and synthetic purchase](purchase.md) · [Guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [→ Fresh purchase and managed task preparation](fresh.md)
