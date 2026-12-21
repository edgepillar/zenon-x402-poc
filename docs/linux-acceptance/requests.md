# Grant, request and handoff planning

[Linux acceptance guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [Current status](../../STATUS.md)

Plan the grant and 100 distinct requests before assembling the buyer transcript. The different-payment refusal uses its own selection and task.

Run examples from the repository root. Native G1 acceptance remains open.

- [Plan the clean grant before preparing service requests](#plan-the-clean-grant-before-preparing-service-requests)
- [Plan the 100 original service requests](#plan-the-100-original-service-requests)
  - [Generate the four funding exchanges from the request plan](#generate-the-four-funding-exchanges-from-the-request-plan)
  - [Derive the prepare and commit inputs](#derive-the-prepare-and-commit-inputs)
  - [Size the full buyer channel before collecting service proofs](#size-the-full-buyer-channel-before-collecting-service-proofs)
- [Prepare the buyer transcript](#prepare-the-buyer-transcript)
- [Plan a different-payment handoff](#plan-a-different-payment-handoff)
  - [Bind the refusal to the complete reference](#bind-the-refusal-to-the-complete-reference)
  - [Rehearse the handoff refusal in memory](#rehearse-the-handoff-refusal-in-memory)
  - [Assemble and stage a separate handoff refusal](#assemble-and-stage-a-separate-handoff-refusal)
  - [Refusal before activation](#refusal-before-activation)
  - [Stopped provider after a refused handoff](#stopped-provider-after-a-refused-handoff)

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
| `originalFunding` | The canonical original funding identity from the [reviewed grant lookup](purchase.md#prepare-the-unsigned-grant-lookup), without the proof |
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

The [task planner](channel.md#plan-service-requests-from-the-task-templates) builds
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
that cannot fit the service frames and the [minimum funding exchanges](../API_CREDIT_OPERATOR_CLI.md#operator-command-byte-budgets)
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
| `originalPayment` | Selected `resourceUrl`, `serializedCheckpoint` and `expectedPins`. For a fresh synthetic candidate, [assemble these from the retained blocks](purchase.md#assemble-the-synthetic-original-payment) |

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
| `query` | Grant lookup `requestId` and its existing `proof`. [Prepare the lookup](purchase.md#prepare-the-unsigned-grant-lookup) before obtaining the proof |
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

For a [custom workload](purchase.md#try-a-custom-g1-workload-in-memory), replace
`--candidate` with `--handoff-refusal` and keep the same input and
`--workload-sha256`. The Python helper accepts
`build_example_fixtures(workload, handoff_refusal=True)` to return the
v12 manifest and full reference files in memory. The four pairs are
expectations only. The example uses inert proofs and observes no buyer
or provider process. `nativeExecutions` remains zero and G1 stays open.

### Assemble and stage a separate handoff refusal

For compact purchase inputs, use the
[managed refusal generator](responses.md#generate-a-handoff-refusal-in-its-own-managed-task).
The following route accepts a separately captured channel assembly.

Start with a fresh managed task dedicated to this case. Prepare its own
[channel inputs](channel.md#assemble-the-reviewed-channel-in-one-command) and private response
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

---

[← Recovery and stopped ledger inspection](recovery.md) · [Guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [→ RPC responses and observer inputs](rpc.md)
