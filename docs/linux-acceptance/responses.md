# Fixture generation from reviewed responses

[Linux acceptance guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [Current status](../../STATUS.md)

Choose the unsigned selection or retained responses according to the inputs already reviewed. Both paths depend on the [fresh task checks](fresh.md#check-a-fresh-task-before-collecting-responses).

Run examples from the repository root. Native G1 acceptance remains open.

- [Prepare a first clean fixture set from the unsigned selection](#prepare-a-first-clean-fixture-set-from-the-unsigned-selection)
  - [Check provider observations before the first response](#check-provider-observations-before-the-first-response)
  - [Collect the reviewed responses](#collect-the-reviewed-responses)
  - [Collect service batches separately from the observer](#collect-service-batches-separately-from-the-observer)
- [Prepare the clean fixture set from retained responses](#prepare-the-clean-fixture-set-from-retained-responses)
- [Prepare managed funding from a retained response](#prepare-managed-funding-from-a-retained-response)
- [Prepare the managed purchase from the reviewed block](#prepare-the-managed-purchase-from-the-reviewed-block)
- [Plan the remaining messages before acquiring a task](#plan-the-remaining-messages-before-acquiring-a-task)
- [Bind the reviewed messages to a fresh v11 task](#bind-the-reviewed-messages-to-a-fresh-v11-task)
- [Generate the complete fixture set in one managed task](#generate-the-complete-fixture-set-in-one-managed-task)
  - [Generate a handoff refusal in its own managed task](#generate-a-handoff-refusal-in-its-own-managed-task)
  - [Assemble service proofs from retained message responses](#assemble-service-proofs-from-retained-message-responses)
  - [Use raw responses for both service and observer messages](#use-raw-responses-for-both-service-and-observer-messages)

## Prepare a first clean fixture set from the unsigned selection

Use `prepare_clean_fixture_flow` for a fresh non-DP v11 purchase when the
owner needs the exact message bytes to obtain synthetic responses. This
path needs no earlier Linux task, assembled channel or response tables.
If the owner already has all four tables, use the
[retained path](#prepare-the-clean-fixture-set-from-retained-responses)
to check the message keys before registering any directories.

Start with the [unsigned selection](purchase.md#prepare-the-unsigned-funding-block)
and the chosen grant lookup ID. For a new synthetic transaction, select
its inclusion height and Momentum hash independently of the provider's
poll and the [observer pages](purchase.md#assemble-a-purchase-with-synthetic-observer-pages).
The transaction hash is not needed in advance.

```python
observations = dict(
    transport=deadlines, provider=provider, observerPlan=observer_plan,
    inclusionPosition=dict(momentumHeight=104, momentumHash="38" * 32),
)
```

The fresh flows accept `inclusionPosition`. After unsigned review,
the generator binds the approved block hash to the selected position. The provider
poll, observer pages and confirmation depth must agree with that position
before `read_block` receives the first request. Check the complete
`inclusion` including `transactionHash` in `review_observations`.

If the hash is already known, use the full
[observation fields](#prepare-the-managed-purchase-from-the-reviewed-block)
with `inclusion` instead. Supplying both fields or adding a transaction
hash to `inclusionPosition` is refused. A mismatch in a supplied hash
stops preparation before any response reader runs. Retained purchases
always require the original three-field `inclusion`.

### Check provider observations before the first response

The fresh and retained owner flows replay the provider reads in memory
at `PROVIDER_OBSERVATIONS`. The generator uses the reviewed unsigned block,
the two shared frontiers and the provider's own readiness and account
observations. No signed block, grant lookup proof, SDK or listener is needed.

If preparation stops here, check the following inputs.

- Check peer count, synchronization, height two and the asset against the
  selected provider chain. The provider must pass both readiness checks.
- Check the payer address, account height and balance for the selected
  asset. Both frontier checks must agree with the previous block and the
  unconfirmed page must be empty.
- Check the [poll plan](rpc.md#generate-provider-lookups-from-the-retained-transaction).
  The 128-row limit includes both initial misses, the subscription refusal,
  publication and final confirmation. For ZNN or QSR this leaves at most
  108 entries before confirmation. Other assets need two token reads.
  The [wait budget](rpc.md#generate-provider-lookups-from-the-retained-transaction)
  can reduce that limit. Check it even for a single unconfirmed lookup.

This check stops before publication. The later channel assembly still
checks the full transcript against the returned transaction, including
the lookup replies, encoded size and journal capacity. A successful
preparation check establishes no remote chain observation.

### Collect the reviewed responses

Run the following inside the trusted owner process. It can run before
task acquisition or after the [empty task check](fresh.md#check-a-fresh-task-before-collecting-responses).
Supply independent [review callbacks](#prepare-the-clean-fixture-set-from-retained-responses).
Each must check the complete private input against the approved selection.

```python
import runpy

generator = runpy.run_path(str(repo / "qualification/generate-clean-fixtures.py"))
message_readers = dict(read_messages=read_messages)
stage = generator["prepare_clean_fixture_flow"](
    unsigned_selection, selection_sha256=reviewed_unsigned_sha256,
    request_id=chosen_grant_read_id, observations=observations,
    read_block=read_block, read_lookup=read_lookup, **message_readers,
    review_unsigned=review_unsigned, review_block_return=review_block_return,
    review_commit_plan=review_commit_plan, review_lookup=review_lookup,
    review_observations=review_observations, review_observer=review_observer,
)
```

All response tables are dictionaries keyed by the exact input bytes.
Each value must be 64 raw bytes. Keep the readers private and return
only synthetic data. With the combined reader below, each reader is
called at most once.

| Reader | When it runs | Required result |
| --- | --- | --- |
| `read_block(block_hash)` | After unsigned review and the inclusion checks, before block return review | One entry keyed by the 32-byte block hash |
| `read_lookup(message)` | After review of both the material and lookup | A tuple of the 32 raw public bytes and a one-entry lookup table |
| `read_messages(originals, observer)` | Inside the task, after channel and observer review | A tuple of a 100-entry service table and a one-entry observer table |

The first call checks the lookup key commitment and submits the complete
observation line for review. Keep the returned staging call in the same
process. Use it once inside a fresh managed task.

```python
receipt, file_check = stage(
    task, node_path=str(target_node), runtime_pin=reviewed_node_pin,
    source_pins_sha256=reviewed_source_pins_sha256, reserved_bytes=reserved_bytes,
    max_database_bytes=max_database_bytes, workload=workload, batch_size=25,
    issued_at=issued_at, valid_until=valid_until, profile_limits=profile_limits,
    bootstrap_ms=bootstrap_ms, total_ms=total_ms, parts=parts,
    review_channel=review_channel, review_staging=review_staging, provision_layout=True,
)
```

The task registers and preserves its three layout inventories before
channel review. The generator checks both message encodings and sends the
complete observer export to `review_observer`. After approval it rechecks
task identity, private input pins and the funding deadline. Only then does
`read_messages` receive the ordered tuple of 100 original messages and
the observer message, including their domain prefixes and zero bytes.
Replay and recovery reuse the first response. Table order is immaterial.

### Collect service batches separately from the observer

For a fresh v11 or v12 purchase, or the two-step v11 flow above, set
`message_readers` to **both** callbacks below. Keep `review_observer`
and the other reviews unchanged. Select exactly one reading method before
the first funding review.

```python
message_readers = dict(
    read_service_batch=service_responses_for,
    read_observer=observer_response_for,
)
```

The owner supplies both response sources. Each service call receives
one tuple of original message bytes in request order. With a batch size
of 33, the calls contain 33, 33, 33 and 1 messages. Return a dictionary
for that group alone. An entry from another group fails even when the
count matches. The generator copies each table before requesting the
next. Replay and recovery require no further calls.

Only after all 100 originals match does the observer reader receive
its single message. Return a one-entry dictionary. The owner rechecks
task identity, private pins, available space and expiry before every
group and the observer call. A failure stops subsequent reads and
staging. `SERVICE_RESPONSES_002` identifies the second service group.
`OBSERVER_RESPONSE` identifies the separate observer call.

Any missing, extra or mismatched entry stops assembly before staging
review. Preserve task records on refusal. No automatic retry occurs.
On success check the [readback and limits](#generate-the-complete-fixture-set-in-one-managed-task)
for all 17 fixtures and the manifest. The generator provides no signer,
does not verify signatures and never launches the applications.

## Prepare the clean fixture set from retained responses

If only the block and lookup responses are available, first
[plan the remaining messages before acquiring a task](#plan-the-remaining-messages-before-acquiring-a-task).

Use this path for a fresh non-DP v11 purchase when all four synthetic
response tables already exist. The first call runs before the owner opens
a task. It assembles the funding return, commit plan, lookup proof and
observation line in memory. The owner no longer has to concatenate private
lines or carry their digests between preparation commands.

```python
import runpy

generator = runpy.run_path(str(repo / "qualification/generate-clean-fixtures.py"))
stage = generator["prepare_retained_clean_fixtures"](
    unsigned_selection, selection_sha256=reviewed_unsigned_sha256,
    request_id=chosen_grant_read_id, observations=observations,
    block_responses=retained_blocks, lookup_public_key=retained_public_key,
    lookup_responses=retained_lookups, service_responses=retained_services,
    observer_responses=retained_observers,
    review_unsigned=review_unsigned, review_block_return=review_block_return,
    review_commit_plan=review_commit_plan, review_lookup=review_lookup,
    review_observations=review_observations, review_observer=review_observer,
)
```

Pass the exact unsigned selection bytes, the four
[observation fields](#prepare-the-managed-purchase-from-the-reviewed-block)
and the 32 raw public bytes for the lookup. Use byte keys and 64-byte
values for every table. Supply one [block hash](#prepare-managed-funding-from-a-retained-response),
one lookup message, 100 original service messages and one observer message
in separate dictionaries. Keep the domain prefix and zero byte in the
message keys. The replay uses the first service response.

Before returning the staging call, the helper requires independent reviews
of the unsigned projection, returned block, [commit plan](purchase.md#review-the-synthetic-commit-pins-before-assembly),
material and lookup pair, and complete observation line, in that order.
Each reviewer receives the corresponding private bytes. Return the
independently approved lowercase SHA-256 including the final LF, or raise.
The lookup reviewer returns two digests in material then lookup order.
Never approve a line just by hashing what the helper provided.

Once the owner has a fresh empty managed task, use the returned call
inside that task. Keep the private parts and host selection with the
owner until this point.

```python
receipt, file_check = stage(
    task, node_path=str(target_node), runtime_pin=reviewed_node_pin,
    source_pins_sha256=reviewed_source_pins_sha256, reserved_bytes=reserved_bytes,
    max_database_bytes=max_database_bytes, workload=workload, batch_size=25,
    issued_at=issued_at, valid_until=valid_until, profile_limits=profile_limits,
    bootstrap_ms=bootstrap_ms, total_ms=total_ms, parts=parts,
    review_channel=review_channel, review_staging=review_staging, provision_layout=True,
)
```

With `provision_layout=True`, this retained workflow compares the message
keys before the first directory registration. It reconstructs the 100
original service messages and the observer message from the projected
purchase, workload and selected times. Table order is immaterial. A changed
service message stops at `RETAINED_SERVICES`. A different observer message,
including one for another validity interval, stops at `RETAINED_OBSERVER`.
Neither mismatch writes an inventory or calls the channel, observer or
staging reviewer. The comparison uses no response values.

The [channel and staging reviews](#generate-the-complete-fixture-set-in-one-managed-task)
still apply. The host measurement affects the channel digest even when
the message keys match. The owner must also review the
[current observer export](#use-raw-responses-for-both-service-and-observer-messages)
after approving the channel and before approving staging.
The staging call is consumed on entry, including on refusal. Propagate
errors to the task owner and preserve partial inventory and writes.
Expect `SYNTHETIC_CANDIDATE_STAGED` and 18 files including the manifest.
Inspect the readback, capacity and funding window separately. Matching
message keys does not verify signatures. The helper never opens a task,
generates keys, starts a service or runs a payment.

## Prepare managed funding from a retained response

For a fresh non-DP fixture, the owner can start with the exact private
[unsigned selection](purchase.md#prepare-the-unsigned-funding-block) and an existing
synthetic response. Use the following call before opening a task. It
replaces the unsigned projection and commit planner commands and the
manual assembly of the three-field block return between them.

```python
import runpy

funding = runpy.run_path(str(repo / "qualification/generate-clean-fixtures.py"))["prepare_fixture_funding"]
block_return_line, commit_plan_line = funding(
    unsigned_selection, selection_sha256=reviewed_unsigned_sha256,
    block_responses={bytes.fromhex(retained_block_hash): retained_response_bytes},
    review_unsigned=review_unsigned, review_block_return=review_block_return,
)
```

Keep exactly one entry, keyed by the 32 raw bytes of the retained
UserSend hash. The value is the 64 raw response bytes. Both reviews
receive a single private JSON line and must return its independently
approved lowercase SHA-256 including the final LF, or raise on refusal.

1. In `review_unsigned`, check the projected block, empty signature and
   authority fields. The helper matches the hash with the retained entry
   and inserts only the response in standard base64.
2. In `review_block_return`, compare the new line with the approved
   projection pin and retained block, including the response. Keep the
   approved digest as `reviewed_block_return_sha256`. The planner then
   reproduces the unsigned projection from the unchanged selection.

Independently [review the resulting commit plan](purchase.md#review-the-synthetic-commit-pins-before-assembly)
before using its digest as `reviewed_commit_plan_sha256` below. Keep the
selection digest separate from the projection digest. The helper writes
no files and neither creates nor verifies signatures. Never use it to
replace an existing checkpoint.

## Prepare the managed purchase from the reviewed block

For a fresh synthetic non-DP purchase, start before opening a task.
Keep the original unsigned selection, the three-field block return line
and the approved digest of the [commit plan](purchase.md#review-the-synthetic-commit-pins-before-assembly).
Supply the four independent [observation fields](purchase.md#assemble-a-purchase-with-synthetic-observer-pages)
without `version`, `lookupSha256` or `proof`. Keep all inputs and outputs private.

```python
import runpy

prepare = runpy.run_path(str(repo / "qualification/generate-clean-fixtures.py"))["prepare_fixture_purchase"]

def review_lookup(material, lookup):
    if (material, lookup) != (reviewed_material_line, reviewed_lookup_line):
        raise ValueError("lookup review refused")
    return reviewed_material_sha256, reviewed_lookup_sha256

def read_lookup(message):
    if message != retained_lookup_message:
        raise ValueError("lookup response unavailable")
    return retained_public_key, retained_lookup_signatures

observations_line, purchase_material_line = prepare(
    unsigned_selection, block_return_line,
    selection_sha256=reviewed_unsigned_sha256,
    block_return_sha256=reviewed_block_return_sha256,
    commit_plan_sha256=reviewed_commit_plan_sha256,
    request_id=chosen_grant_read_id,
    observations=dict(transport=deadlines, inclusion=inclusion,
                      provider=provider, observerPlan=observer_plan),
    review_lookup=review_lookup, read_lookup=read_lookup,
)
```

The helper reproduces the commit plan before using its pins. It checks
the synthetic inclusion against the retained block and replays the
[provider reads](#check-provider-observations-before-the-first-response)
with only the matching unsigned fields. The confirmation waits must fit
the selected deadlines. At `LOOKUP_TRANSPORT`, check the CA size, the
handshake deadline and the sum of request and close time against the
service deadline. A failure stops before `review_lookup` or `read_lookup`.

The example compares the generated lines with an earlier private review.
For a first review, inspect the five-field material and
[grant lookup](purchase.md#reuse-the-unsigned-selection-for-the-grant-lookup) in the
callback. Check the chosen read ID, grant, price and commitment. Return
a tuple of independently approved lowercase SHA-256 digests in that order
(material, lookup), each covering its final LF. Raise on refusal.

Only after both digests match does the helper reproduce the lookup and
pass the exact domain-prefixed message bytes to `read_lookup`. Return a
tuple containing 32 raw public bytes and a one-entry dictionary mapping
those exact message bytes to the retained 64-byte synthetic response.
The helper checks the public key commitment and assembles the proof
fields. It does not create or verify a signature.

Review the returned observations line separately, including its LF.
Pass both returned lines and the unchanged selection to the managed
generator below. This preparation step writes no task files and grants
no authority to skip the channel or staging reviews.

## Plan the remaining messages before acquiring a task

After [reviewing the purchase](#prepare-the-managed-purchase-from-the-reviewed-block),
the owner can derive all 100 service messages and the single observer
message before the Linux task is available. Keep the private bytes in
memory. Supply the approved source plan and the same workload, limits
and timing intended for staging.

```python
import io
import json
import runpy
from base64 import b64decode

generator = runpy.run_path(str(repo / "qualification/generate-clean-fixtures.py"))
purchase_bytes = observations_line + purchase_material_line + unsigned_selection
options = dict(
    selection_sha256=reviewed_unsigned_sha256, material_sha256=reviewed_material_sha256,
    observations_sha256=reviewed_observations_sha256, source_pins_sha256=reviewed_source_pins_sha256,
    reserved_bytes=reserved_bytes, max_database_bytes=max_database_bytes,
    workload=workload, batch_size=25, profile_limits=profile_limits,
    bootstrap_ms=bootstrap_ms, total_ms=total_ms, issued_at=issued_at, valid_until=valid_until,
)
line = generator["prepare_fixture_messages"](io.BytesIO(purchase_bytes), **options)
plan = json.loads(line)
groups = [tuple(b64decode(item["messageBase64"], validate=True) for item in batch)
          for batch in plan["serviceBatches"]]
observer_message = b64decode(plan["observer"]["messageBase64"], validate=True)
```

For a requested funding start range, replace `valid_until` with
`start_range_ms=(first_start_ms, last_start_ms)`. Keep the resulting
`observer.envelopeFields.validUntil` for the later staging call.

Review the complete `PURCHASE_MESSAGES_PLANNED` line, including LF.
Check its four input digests, predicted grant, capability commitment,
ordered request IDs and costs, observer revision, envelope and funding
window. The independent codecs must agree on every message before the
helper returns. Use the decoded bytes as keys for the two remaining
[synthetic response tables](#prepare-the-clean-fixture-set-from-retained-responses).
The first service entry also covers replay and recovery.

The profile decoders use simulated paths and device data. This step
reads repository sources and runs DATA projections. It reads no installed
packages, TLS material or credential and creates no response or task.
It supplies no host receipt, channel digest or approval. With
`provision_layout=True`, the retained owner compares the message keys
again before the first layout write. Review the actual channel, the
complete host-bound observer export and the staging plan separately.

## Bind the reviewed messages to a fresh v11 task

Keep the original three inputs and options in memory. After an independent
review, supply the SHA-256 of the complete private message line, including
LF. Keep the earlier block, commit plan, lookup and observation reviews.
Use the existing synthetic responses indexed by raw message bytes.

```python
stage = generator["prepare_planned_clean_fixtures"](
    purchase_bytes, **options, messages_sha256=reviewed_messages_sha256,
    service_responses=service_responses, observer_responses=observer_responses,
    review_observer=review_observer,
)

# Only after this succeeds, acquire an empty managed task.
receipt, file_check = stage(
    task, node_path=node_path, runtime_pin=runtime_pin, parts=parts,
    review_channel=review_channel, review_staging=review_staging,
)
```

The first call rebuilds the plan from the pinned purchase, compares the
digest and matches all 100 service keys and the observer key before any
host reads. A change to request order, replay selection or batch boundaries
requires a new review. Response table insertion order is immaterial.
The digest covers the exported messages and their context. The later
host and staging reviews still cover machine policy and the final files.

The second call consumes the prepared inputs even on refusal. It checks
the installed channel's keys before registering the layout and checks
the ordered batches again before using the responses. Review the actual
channel, its complete observer export and the staging plan. Successful
readback covers the 17 inputs and v11 manifest. It does not verify
signatures or establish native acceptance.

## Generate the complete fixture set in one managed task

Load `generate-clean-fixtures.py` inside the Linux task owner. It needs
the live task handle, the reviewed installation and three trusted callbacks.
It does not open a task, install packages, create keys, sign messages or
run the target applications. Use disposable synthetic data only.

Pass the [three compact inputs](purchase.md#assemble-a-purchase-with-synthetic-observer-pages)
in their original byte order. Keep the LF on both JSON lines and pass the
unsigned selection unchanged through EOF. Pin each input separately.
Supply the [private parts](staging.md#assemble-all-seventeen-synthetic-inputs-and-the-manifest)
in memory. The owner can use the following call with an empty task.

```python
import io
import runpy

generate = runpy.run_path(str(repo / "qualification/generate-clean-fixtures.py"))["generate_clean_fixtures"]
receipt, file_check = generate(
    task, io.BytesIO(observations_line + purchase_material_line + unsigned_selection),
    observations_sha256=reviewed_observations_sha256,
    material_sha256=reviewed_material_sha256, selection_sha256=reviewed_unsigned_sha256,
    node_path=str(target_node), runtime_pin=reviewed_node_pin,
    source_pins_sha256=reviewed_source_pins_sha256, reserved_bytes=reserved_bytes,
    max_database_bytes=max_database_bytes, workload=workload, batch_size=25,
    issued_at=issued_at, valid_until=valid_until, profile_limits=profile_limits,
    bootstrap_ms=bootstrap_ms, total_ms=total_ms, parts=parts,
    review_channel=review_channel, read_responses=read_responses,
    review_staging=review_staging, provision_layout=True,
)
```

Omit `provision_layout=True` for an already registered layout. With it,
the [three inventory writes and promotions](staging.md#prepare-a-candidate-on-the-selected-installation)
take place before the first review. A refusal preserves that inventory.
Both generators check the observer's exclusive funding start deadline
again immediately before each inventory write. If the window closes
during projection, no inventory is written. If it closes during a write,
the owner still checks and preserves that entry before stopping. These
checks allow preparation before the opening time. They reserve no time
for staging, review or startup.
Keep every callback input and output private. The callbacks run in the
owner process and share its trust boundary.

1. `review_channel(request_bytes, channel_line)` checks the exact selection
   and the projected channel, including the grant and 100 originals.
   Return the independently approved SHA-256 of the complete channel line.
2. `read_responses(service_lines, observer_line)` receives a tuple of service
   message lines and one observer message line. The generator passes no
   credential or TLS parts to this callback. Return the two Python objects
   `(serviceProofBatches, observerResponse)` from
   [version 4 assembly](channel.md#assemble-the-reviewed-channel-in-one-command).
   With groups of 25, supply four responses keyed by the exported
   `batchSha256` values. The replay reuses the first authorization.
   If the owner already has the raw service responses, it can instead
   [assemble proofs by message](#assemble-service-proofs-from-retained-message-responses).
3. `review_staging(selection_bytes, staging_line)` checks the expanded
   selection, file pins, device, space and time budgets. Return the
   independently approved SHA-256 of the complete staging line.

Both reviews require lowercase hex digests including the final LF in the
hashed bytes. Never approve by echoing a digest computed from the incoming
line. Raise on refusal and let the task owner preserve partial results
without retry. Between reviews and response reads the generator rechecks
the task directory and its four store directories, private pins and closing
time. Only after both approvals does it stage 17 fixtures and the version-11
manifest.

Inspect both results as in the [separate calls](staging.md#prepare-a-candidate-on-the-selected-installation).
The file check reads the manifest and fourteen text fixtures and checks
metadata for the three private files. Check `fundingWindowFitsAtCheck`
and `spendingCapacityFitsAtCheck` separately. Even a match with both flags
true leaves signature verification and native acceptance unestablished.

### Generate a handoff refusal in its own managed task

Use this entry point with an assembled purchase stream. For an unsigned
selection, use the [fresh refusal flow](fresh.md#prepare-a-different-payment-refusal-from-an-unsigned-selection).
Start a fresh task with its own inputs, host observations and reviews.
Never reuse a
staged positive task. Supply the same keyword arguments as in the
[managed example](#generate-the-complete-fixture-set-in-one-managed-task),
including exactly one response reader. Keep the version-11 reference
in memory. Only the version-12 manifest and its 17 fixtures are staged.

```python
import io
import runpy

def review_handoff_refusal(selector):
    if selector != approved_selector_bytes:
        raise ValueError("The handoff selection changed")
    return approved_selector_sha256

generate = runpy.run_path(str(repo / "qualification/generate-clean-fixtures.py"))[
    "generate_handoff_refusal_fixtures"]
receipt, file_check = generate(
    refusal_task, io.BytesIO(observations_line + purchase_material_line + unsigned_selection),
    review_handoff_refusal=review_handoff_refusal, **refusal_task_options,
)
```

In `refusal_task_options`, have `review_staging` check the version-3
`HANDOFF_REFUSAL_STAGING_PLANNED` line, including `referenceManifestPin`
for v11, `manifestPin` for v12 and the space required by the larger
manifest. Its digest includes the final LF. The additional callback
receives only the [canonical selector](requests.md#bind-the-refusal-to-the-complete-reference)
bytes **without** a final LF. Compare them with the independently
reviewed bytes for this task and return their approved lowercase SHA-256.
The alternative expects four commands, four replies, a payment hash
mismatch and zero provider activation commands.

After review the generator rechecks the task, private parts and time
window. It rebuilds the selection before the first fixture write.
Expect `HANDOFF_REFUSAL_CANDIDATE_STAGED` and a file check selecting
`--execute-handoff-refusal` with the reviewed digest. The 106 command
and 105 reply frames in that check describe the positive reference.
No buyer refusal or provider inactivity has been observed at this point.

### Assemble service proofs from retained message responses

In either generator's options, replace `read_responses=read_responses` with
`read_signatures=read_signatures` to reuse the lookup's public key for
all 100 originals. Supply exactly one reader. This option builds every
proof and batch from the reviewed channel, including a short final batch.
The owner supplies the existing signatures and the same version 4
observer response as before.

```python
def read_signatures(messages, observer_line):
    if observer_line != retained_observer_line:
        raise ValueError("Observer selection changed")
    if set(messages) != retained_service_signatures.keys():
        raise ValueError("Service selection changed")
    return retained_service_signatures, retained_observer_response
```

`messages` is a tuple of the 100 exact
[capability messages](channel.md#prepare-unsigned-capability-messages) in request
order, after Base64 decoding. Each includes the domain and zero byte.
The dictionary maps those bytes to 64-byte synthetic signature values.
Both keys and values must be Python `bytes`. Keep the observer reply
separate. Do not include the lookup or a second entry for replay.

Before registering directories, the generator checks the lookup proof's
canonical field encodings and compares the 32-byte public key's commitment
with the selected capability. A mismatch stops at `LOOKUP_CAPABILITY`.
Missing, foreign or malformed service entries stop at `FIXTURE_RESPONSES`
before staging. Matching the message set checks the labels only. The
generator cannot tell whether a signature belongs to its label or prove
that a key holder authorized a request.

### Use raw responses for both service and observer messages

For raw synthetic responses, construct the following reader before
opening a task and pass it as `read_signatures` to either generator.
The reader builds the version 4 observer response for the owner.

```python
import runpy

generator = runpy.run_path(str(repo / "qualification/generate-clean-fixtures.py"))
read_signatures = generator["retained_message_reader"](
    service_responses=retained_service_signatures,
    observer_responses={retained_observer_message: retained_observer_signature},
    review_observer=review_observer,
)
```

Use the 100 service entries described above. Keep one separate observer
entry, keyed by the full decoded `messageBase64` bytes including the
domain and zero byte. Its value is the raw 64-byte response. The reader
copies both tables and checks the exact message keys against the current
exports before calling `review_observer(observer_line)`.

Review the [complete observer export](channel.md#prepare-the-observer-message),
including the current channel digest, revision, envelope fields, message
and funding window. Return the independently approved SHA-256 of that
line including LF, or raise on refusal. Even a change in free space can
change the channel digest while the underlying message bytes stay the
same. A previous line's approval cannot authorize a different export.
The reader takes the two times from the reviewed envelope fields and
encodes the response as unpadded base64url. The assembler still
reproduces the message and checks its digest. No signature is verified.

---

[← Fresh purchase and managed task preparation](fresh.md) · [Guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [→ Staging and retained funding](staging.md)
