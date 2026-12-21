# Fresh purchase and managed task preparation

[Linux acceptance guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [Current status](../../STATUS.md)

Check the public inputs and funding window before collecting responses. Only the task owner can bind a reviewed selection to the host. Keep private captures in the same managed task.

Run examples from the repository root. Native G1 acceptance remains open.

- [Check a fresh task before collecting responses](#check-a-fresh-task-before-collecting-responses)
  - [Space checks during fixture collection](#space-checks-during-fixture-collection)
- [Check a fresh purchase before acquiring a task](#check-a-fresh-purchase-before-acquiring-a-task)
  - [Start with public fixture identities and a funding window](#start-with-public-fixture-identities-and-a-funding-window)
  - [Rehearse a new public selection and capture the pair in one command](#rehearse-a-new-public-selection-and-capture-the-pair-in-one-command)
  - [Convert a reviewed template to the private input pair](#convert-a-reviewed-template-to-the-private-input-pair)
- [Rehearse all 17 inputs from a fresh purchase](#rehearse-all-17-inputs-from-a-fresh-purchase)
  - [Rehearse a fresh payment mismatch](#rehearse-a-fresh-payment-mismatch)
- [Prepare a complete purchase before opening a task](#prepare-a-complete-purchase-before-opening-a-task)
  - [Reserve a staged check in the original task](#reserve-a-staged-check-in-the-original-task)
  - [Defer the clean store reservation until the start window](#defer-the-clean-store-reservation-until-the-start-window)
  - [Prepare a payment mismatch before opening a task](#prepare-a-payment-mismatch-before-opening-a-task)
- [Stage a rehearsed public selection in the owner](#stage-a-rehearsed-public-selection-in-the-owner)
- [Prepare all 17 inputs in one fresh task](#prepare-all-17-inputs-in-one-fresh-task)
  - [Prepare a different-payment refusal from an unsigned selection](#prepare-a-different-payment-refusal-from-an-unsigned-selection)

## Check a fresh task before collecting responses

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
manifests, against the [reviewed plan](installation.md#check-the-full-package-selection-before-g1).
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

### Space checks during fixture collection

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

## Check a fresh purchase before acquiring a task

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

### Start with public fixture identities and a funding window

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
use the [explicit originals form](channel.md#plan-service-requests-from-the-task-templates)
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

### Rehearse a new public selection and capture the pair in one command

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

#### Try the version 3 rehearsal in memory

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

#### Choose disk limits and confirmation timing in version 4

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

### Convert a reviewed template to the private input pair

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
[observer planner](channel.md#plan-the-observer-timing) derives expiry and checks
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
[unsigned selection](purchase.md#prepare-the-unsigned-funding-block) and prepare
one separate options line. Use the [independent observations](responses.md#prepare-a-first-clean-fixture-set-from-the-unsigned-selection)
with either a full inclusion or just its position. Choose the
[workload](purchase.md#try-a-custom-g1-workload-in-memory), policy, limits and
[timing](channel.md#plan-the-observer-timing) for that purchase.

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
observer pages and [provider reads](responses.md#check-provider-observations-before-the-first-response).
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

## Rehearse all 17 inputs from a fresh purchase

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

### Rehearse a fresh payment mismatch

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

## Prepare a complete purchase before opening a task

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
   response. Use the [block and lookup readers](responses.md#prepare-a-first-clean-fixture-set-from-the-unsigned-selection)
   and independent reviews. For an inclusion position, inspect the derived
   transaction hash in the complete observation line.
2. In `review_messages`, check the [private message plan](responses.md#plan-the-remaining-messages-before-acquiring-a-task)
   against the reviewed purchase, ordered workload and observer window.
   Return its independently approved lowercase SHA-256 including the LF,
   or raise. The generator checks this digest before requesting any service
   responses. It copies and matches [each batch](responses.md#collect-service-batches-separately-from-the-observer)
   before requesting the next, then collects the single observer response.
3. The returned [single-use staging call](responses.md#bind-the-reviewed-messages-to-a-fresh-v11-task)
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

### Reserve a staged check in the original task

To prepare one command directly from the reviewed manifest, choose
one of these modes when calling `stage`. Use a separate task for each
mode. Both v11 and v12 support this step without a database exchange.

| `staged_check` | Registered files | What the command would run with separate approval |
| --- | ---: | --- |
| [`preflight`](stores.md#check-staged-proofs-before-starting-the-applications) | 5 | The Node proof check |
| [`offer-refusal`](stores.md#check-a-staged-offer-refusal-before-opening-stores) | 9 | The proof check and one buyer invocation with the changed public offer |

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

### Defer the clean store reservation until the start window

To prepare one managed command in the original v11 task, select its
scope at staging. The generator passes the reviewed manifest digest
directly to the selected owner function. The default call still returns
just the receipt and file check. The v12 refusal flow and `staged_check`
cannot be combined with a store reservation.

| `prepare_stores` | Capture files | Last step if separately approved and launched | Requires `exchange_registered` |
| --- | ---: | --- | --- |
| [`payer-only`](stores.md#stop-after-creating-the-managed-payer) | 16 | Retain the empty payer after preflight and public offer refusal | No |
| [`journal-setup`](stores.md#initialize-the-empty-provider-journal-under-task-ownership) | 16 | Retain the payer, then initialize and retain the empty journal in the owner | No |
| [`owner-stores`](stores.md#reserve-the-managed-store-channels) | 57 | Complete the managed clean exchange and recovery | Yes |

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

### Prepare a payment mismatch before opening a task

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
[file check](responses.md#generate-a-handoff-refusal-in-its-own-managed-task) does
not establish that the buyer refused the handoff.

## Stage a rehearsed public selection in the owner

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

## Prepare all 17 inputs in one fresh task

When the approved Linux task is available from the start, use
`generate_fresh_clean_fixtures` inside its owner process. It combines
the [empty task check](#check-a-fresh-task-before-collecting-responses),
the [response readers](responses.md#prepare-a-first-clean-fixture-set-from-the-unsigned-selection)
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
[inclusive range calculation](channel.md#plan-the-observer-timing). An impossible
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
[provider observations](responses.md#check-provider-observations-before-the-first-response)
before requesting a block response or registering the layout.

The generator checks the original directory identity, layout capacity,
private input pins and closing time on both sides of the block and lookup
readers and after observation review. A future start is allowed. An
expired window stops collection.

The task must stay empty until the generator registers its layout.
Registration repeats the installation checks and checks the original
empty task again before the first write. A later refusal may leave
preserved inventories or files. Propagate the failure without retrying.
On success inspect the [readback and limits](responses.md#generate-the-complete-fixture-set-in-one-managed-task).
The owner supplies all private synthetic inputs and responses. The call
neither generates keys nor launches the applications. File checks alone
do not establish acceptance.

### Prepare a different-payment refusal from an unsigned selection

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
   [canonical selector](requests.md#bind-the-refusal-to-the-complete-reference)
   **without** an LF. Return its independently approved digest.

Only v12 and the 17 reference fixtures are staged. A failed review stops
before fixture writes. Preserve any registered layout inventories.
The [expected readback](responses.md#generate-a-handoff-refusal-in-its-own-managed-task)
describes the planned refusal. Observing the buyer reject the payment
and confirming zero provider activations still require Linux execution.

---

[← Service and observer message assembly](channel.md) · [Guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [→ Fixture generation from reviewed responses](responses.md)
