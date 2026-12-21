# Funding history and unresolved service requests

The source candidate adds one mode to the existing operator CLI:

```text
node src/api-credit-cli.js --funding-inspect-fd 3 --output-fd 6 --bootstrap-ms 1000
```

After a lost funding response the operator may have the original payment but
no grant ID or service capability. Existing service/result inspection requires
both. Version 1 of the funding inspection works before the grant is known.
Version 2 can inspect an unanswered original after a grant enters quarantine.
Both use an existing V6 payer file without a service proof, wallet, signer,
backend, network transport or new payment. Runtime admission is unchanged.

## Version 1 funding input and output

The two distinct exclusive FIFO ends use the same operator ownership contract
as the other inspection modes. Supply one canonical JSON frame followed by EOF:

- `fundingInspectionVersion: 1`.
- `originalPayment`: exact `resourceUrl`, `serializedCheckpoint` and independently
  retained `expectedPins` with their existing `binding`/`digests` fields.
- `payerOptions`: one `databasePath`, its private `allowedRoot`, and the existing
  `custodyPolicy`. The existing file must be a direct child of that root.

The frame is at most 65536 bytes. The existing POST checkpoint codec admits
the fixed original challenge/payload/resource before any native store import.
Payer inspection, original grant queries and purchased grant recovery all
recompute the UserSend hash from the retained fields. The amount, asset,
recipient, chain and payment intent must match the selected requirement
and the transaction data must encode that intent. Purchased recovery also
compares the sender with the holder in the independent purchase expectation.
These checks require the recorded key and signature formats. They do not
verify the signature, proof of work or settlement, or grant spending authority.

There is no default profile, pin learned from the database, callback/module
selector, migration, file/directory creation or fallback to a different store.

The private result FIFO receives at most 65536 bytes. It can include the exact
already-retained signed checkpoint, so protect it as private original-payment
DATA. Input/output strings cannot be reliably erased. The source CLI prints
only sanitized terminal status to stderr, not these private bytes.

## Version 2 unanswered request under grant quarantine

Use the same `--funding-inspect-fd` mode after stopping the writer. Retain
the independent original payment and issued commands. Never remove a
quarantine or reconstruct a missing response to enable a history read.

The [selection helper](../src/api-credit-prepare-service-recovery.js)
`prepareApiCreditQuarantinedRequestInspection(firstProfileText, issuedText, completedText)`
takes the existing first-request recovery profile, one to 100 original
`submitService` lines and their complete replies except for the last.
Include LF after each command and each reply. Omit queued commands.
Keep any earlier exact repeats and their matching replies in order.
The limit is 124 service commands including repeats. A torn reply, missing
earlier reply or final repeat cannot select a new unanswered original.
The helper verifies the transcript structure without authenticating proofs
or deciding whether a hold exists.

Pass its private, non-enumerable `fundingInspectionText` followed by EOF.
The 65536-byte canonical frame carries the same `originalPayment` and
`payerOptions` as V1, `fundingInspectionVersion` set to 2 and the exact
`originalRequestJson` string from the final command. No credential or
provider configuration is included. The helper requires the existing
profile with its original proof. Protect the profile and transcript.

The reader validates the full payer snapshot in one transaction. It requires
the original BOUND payment, a matching custody record and dispatch intent,
a quarantine for that grant and no recorded local response for the pair.
It checks the exact request bytes and the custody checksum bound to the
payment, network and service URL. Even a changed cost ceiling under the
same identifier fails. Invalid unrelated rows, missing evidence or an
uncertain close withhold the observation. There is no fallback to V1.

The V2 result retains the funding revision and ambiguity flag. Correlate
`selectionDigest` with SHA-256 of the exact private input bytes without LF.
The result excludes the checkpoint, paths, identifiers and request bytes.
Keep this digest private. Do not feed the result to a V1 funding comparison.
The hold applies to the grant. It does not identify which request caused
it. An intent does not prove dispatch, execution or delivery. Provider
history remains unqueried, the budget stays unchanged and reconciliation
is still required. The observation cannot unlock the grant or authorize
payment, signing or another submission.

## One read-only V6 snapshot

The fixed native binding selects `readZenonFundingPayerFundingSnapshotV6`
for V1 and `readZenonFundingPayerQuarantinedRequestV6` for V2. It
validates the selected V6 payer file and reads funding state, headers and the
checkpoint in one transaction. Opening it does not acquire a writer epoch.
The output owner matches both headers and the exact canonical checkpoint
against the independently selected original. The reader checks file and
journal identity around the snapshot. Chain and provider authentication
remain separate.

The reader closes the known connection once and confirms it is closed before
returning the snapshot. If closure is uncertain, the process retains the
handle and refuses another acquisition by path or file identity, including
after a rename. An active transaction keeps its owner without a competing
close. The V6 recorded-result reader also keeps reporting an uncertain close
on repeated calls without invoking SQLite again. The outer coordinator's
observation budget includes input EOF, inspection and result write. Its
guards enclose the synchronous snapshot and cannot cancel a native call.

The payer also closes each file descriptor once during store creation,
parent directory sync, header reads and inactive journal checks. If a
close throws or returns an unexpected value, the operation withholds
its result. The process keeps the path and any observed database identity
reserved. Closing the SQLite connection cannot resolve a failed journal
descriptor close. Preserve the files for review.

## Historical facts grant no new authority

The V1 result reports `ABSENT` or the recorded local `PREPARED`, `ATTEMPT_FENCED`,
`OUTCOME_UNKNOWN`, `BOUND`, `PAYMENT_REJECTED` or `PAYMENT_CONFLICT` status.
`ATTEMPT_FENCED` is not normalized into another persisted record. An absent
record produces no manufactured stored checkpoint.

The funding client requires a fresh response body. It counts the bytes
actually copied and expects EOF without a final value. If it cannot confirm
reader release, the public deadline still applies, but this client stays
busy. The response must still expose the original body after EOF or
cancellation. If the body changes or becomes unreadable, the client
leaves the replacement untouched and refuses another POST.
A matching suffix on a partly read stream cannot establish `BOUND`,
rejection or conflict. After an uncertain submission, keep the original
payment and its reservation for reconciliation.

The POST deadline starts just before the transport call, after any payment
preflight. The client checks elapsed time again before accepting the result.
If the event loop delays the timer, a late challenge is unavailable and a
late payment reply leaves the outcome unknown, including a rejection or
conflict. A timeout requests cancellation. It cannot prove transport drain.

An injected funding transport must return a native Promise from the same
realm. A synchronous throw can occur after dispatch. Like a missing return,
an unsupported thenable or a Promise with an unreadable constructor, it
leaves completion unknown. The client requests an abort and refuses another
POST. The payer owner retains custody if its bounded drain check expires.
Preserve the original for reconciliation. When a supported Promise rejects
and the operation drains, only an explicit replay of the original bytes can
resolve the uncertain payment through an exact `BOUND` reply.

The payer's drain check also has a deadline. If a probe takes too long to
return a supported Promise, the observer handles any rejection and reports
failure immediately. A late result cannot restart polling, release the
store or authorize another POST.

The payer store checks the revision, status and ambiguity flag together on
every read. Revision 1 is always `PREPARED`. Each attempt adds an even
`ATTEMPT_FENCED` revision and an odd outcome revision. Only `OUTCOME_UNKNOWN`
permits another attempt, and it sets the ambiguity flag permanently. A first
`BOUND` at revision 3 has no ambiguity. A later `BOUND` retains the flag.
Rejection and conflict are possible only at revision 3 without ambiguity.
An inconsistent row stops the read without repair. These checks cannot
detect substitution of an entire, internally consistent history.

Every result keeps reconciliation required, the spending reservation unchanged,
and payment/signing/funding-submit/service-dispatch/grant activation disabled.
A local BOUND row is not current provider funding status, chain inclusion,
finality, grant validity, delivered service, permission to resend or a release
of UNKNOWN exposure. This mode does not recover a lost provider grant or its
delivery-liability record. Those parts of RL-FUNDING-ACK remain separate.

## Prepare both recovery inputs before commit

For a new non-DP buyer session, keep the reviewed operator profile and
V3 signer inspection input separate from the writer. After the prepare
response, obtain the checkpoint pins independently. Do not accept candidate
pins from the response as that independent check. Select the V1 query and
form the commit command, but do not send it yet.

```js
import { prepareApiCreditBuyerRecoveryInputs } from './src/api-credit-prepare-buyer-recovery.js';

const { fundingInspectionText, grantQueryText } = prepareApiCreditBuyerRecoveryInputs(
  runProfile, signerInspectionText, prepareLine, commitLine, prepareResult.serializedCheckpoint,
);
```

Use the exact canonical command lines without LF. The helper checks the
original request, payment ID, preparation digest, purchase, trust root
and query deadline. The payer options come from the selected run. No
handoff or grant response is required.

The spending reader always uses `OPEN_EXISTING`. For a `CREATE_NEW`
writer it must match the initial owner at epoch one and minimum revision
zero. For an `OPEN_EXISTING` writer it must match the independently selected
owner token exactly, including the epoch and minimum revision. The store,
account, budget policy, path, root and file policy must also match.
An existing budget lets the operator retain recovery inputs for an admitted
purchase. It gives no permission to repeat preparation, replace an unresolved
payment or change owners. The helper cannot establish the current file
revision. The reader checks that when opening the store. The clean Linux
acceptance scenario continues to require a new budget.

Retain **both strings** privately before sending that exact commit. The
first selects the payer read above. The second selects the V3 stored
grant query below. The properties are non-enumerable, so serializing the
wrapper gives `{}` and loses both inputs. This avoids accidental inclusion
in JSON summaries. It does not protect explicit reads or erase strings.
The helper has no storage access. If selection or independent retention
fails, stop before commit and funding. Preserve the original and its
reservation for reconciliation. Do not prepare a replacement.

## Prepare the grant query before commit

An operator can prepare the private V3 grant-query input as soon as
independent checkpoint pins are available. Use the
[offline library](../src/api-credit-prepare-grant-recovery.js) before
committing the payment. Pass four exact canonical JSON strings without
line terminators.

```js
const recoveryText = prepareApiCreditGrantRecoveryProfile(
  signerInspectionText, fundingInspectionText, purchaseExpectationJson, originalGrantQueryProfile,
);
```

- The V3 signer inspection **input** selects the existing four-table spending
  file, payment ID, original input digest and funding URL.
- The funding inspection **input** above supplies the original payment and
  independent pins. Retain that input separately for the payer read.
- Use the operator's original purchase terms and the exact V1 query text
  selected for the buyer's commit command.

Keep the returned text private and independent of the stored row. The
helper checks the purchase and spending policy and binds the payment,
request, checkpoint and full query text. Changing the proof, CA or deadlines
changes the profile digest even when the request digest is unchanged.
The helper trusts the caller's original selections. It cannot authenticate
their origin or verify that a store has persisted them. It performs no
file access, signing or submission.

After an uncertain outcome, use the retained text unchanged as the
[stored grant query input](ORIGINAL_FUNDING_GRANT_QUERY_CLI.md#independently-purchased-original-recovery-version-three)
and as the first line below. Never reconstruct it from a custody row or
a recovery reply. A missing or conflicting input requires reconciliation.

## Compare a retained purchase with both histories

After a lost funding response, use the [offline comparison](../src/api-credit-compare-funding-history.js)
when the original selection and both completed inspection results are available.
Feed three private canonical JSON lines to standard input in this order.
Each line ends in a single LF. Close the input after the third LF.

1. Supply the independently retained [version-three grant query input](ORIGINAL_FUNDING_GRANT_QUERY_CLI.md#independently-purchased-original-recovery-version-three)
   with the original payment, purchase terms and query pins (32768 bytes before LF).
2. Supply the complete output of `--funding-inspect-fd` (65536 bytes including LF).
3. Supply the complete output of `--funding-grant-query-fd` (8192 bytes including LF).

```sh
node --no-addons --no-experimental-sqlite --permission --allow-fs-read=src src/api-credit-compare-funding-history.js
```

Use a private input stream with Node 24.19 or later on the 24.x line. Keep
these frames out of command arguments, logs and public reports. Never rebuild
the first line from either result. The tool uses the profile as DATA and
does not open the named spending file or contact the provider. Missing input,
noncanonical bytes, a mismatch or an unconfirmed close produce a nonzero
exit and no comparison. Preserve the originals for reconciliation.

The V3 spending policy must name the purchase holder, network, asset and
sole payee. Its per-payment limit must cover the original amount. This
comparison uses the declared policy and cannot establish remaining funds.

The comparison checks both payment hashes and routes. A present payer record
must have the exact checkpoint bytes. The provider query must have the pinned
request and digest. The shared grant query decoder also compares the original
funding identity directly with the payment payload and challenge, including
the amount, recipient, chain and intent. The purchase fixes the offer, holder,
capability commitment, total units and absolute expiry. Recorded available,
held and consumed units must add up to the purchased total.

For a recorded grant the reader recomputes its ID from the reported
activation ID and the independently selected provider, service, resource,
offer, holder, capability commitment, units and expiry. This applies to
active, expired and revoked history. Replacing the grant ID in every service
row and the selection cannot make an inconsistent grant comparable.
A coherent pair of IDs alone cannot authenticate the activation.

A successful exit means only that the supplied histories can be compared.
The summary omits identifiers and checkpoint bytes. Keep it private because
it still contains balances and timing information. An active grant can coexist
with local `OUTCOME_UNKNOWN`. A missing payer row stays `ABSENT` even if
a grant was recorded. A missing grant stays `NOT_RECORDED` even for local
`BOUND`. Neither absence gives permission to fund again.

The outputs do not authenticate their source, prove freshness or establish
that the two snapshots were simultaneous. They cannot verify the stored file,
proof or TLS configuration offline. Delivery liability remains `NOT_QUERIED`.
Use the separate expiry comparison below for a retained late payment.
This tool preserves the spending reservation and cannot authorize a retry,
release, service dispatch or compensation.

## Compare a local provider grant after a lost funding reply

When an HTTP lookup is unavailable, use a complete
[provider control read](ISSUED_PROVIDER_OPERATOR_CLI.md#read-original-grant-without-service-admission)
from a version-one outcome. The buyer does not need a grant ID. The
comparison itself opens no store, sends no query and requests no proof.

```sh
node --no-addons --no-experimental-sqlite --permission --allow-fs-read=src src/api-credit-compare-funding-history.js --provider-grant-history
```

Supply four private canonical JSON lines in order, then EOF. The limits
include the LF after each line.

1. The V3 buyer selection retained before commit (32769 bytes).
2. The V1 payer inspection result (65536 bytes).
3. The original `READ_ORIGINAL_GRANT` command with a null argument (512 bytes).
4. The complete matching `RETURNED` reply with direct grant history (8192 bytes).

The library entry is `compareApiCreditProviderGrantHistory(text)`. It
matches the command ID and reconstructs the expected query digest from
the retained request ID and the returned funding identity. It checks
the original payment and purchase even when there is no grant. A grant
can be recorded while the buyer still has `OUTCOME_UNKNOWN`. Neither
result releases the reservation or authorizes a new payment.

The V1 reply omits the provider's outcome digest. The summary reports
`providerRead.outcomeRecordDigest` as `NOT_REPORTED` and delivery
liability as `NOT_QUERIED`. This comparison cannot authenticate a
transcript or detect a deliberately removed expiry wrapper. For a
version-two outcome, keep the full reply and independent digest. Use
`--expiry-history` below. Never extract its grant as a V1 reply.

## Compare a provider's stored expiry obligation

A buyer can lose the funding response before it has a grant ID. A provider
may have retained a verified late payment with no new grant. To reconcile
these two observations offline, use the provider's existing
[READ_ORIGINAL_GRANT](ISSUED_PROVIDER_OPERATOR_CLI.md#read-original-grant-without-service-admission)
reply for a [version-two outcome](EXPIRED_FUNDING_HISTORY.md). This mode needs
no HTTP grant query, service proof, new payment or recovery write.

```sh
node --no-addons --no-experimental-sqlite --permission --allow-fs-read=src src/api-credit-compare-funding-history.js --expiry-history
```

Supply exactly five private canonical JSON lines followed by EOF. Each
limit includes the final LF. Keep the checkpoint and command stream private.

1. Use the same independently retained V3 buyer query profile as above (32769 bytes).
2. Supply the V1 payer funding inspection output (65536 bytes).
3. Supply an object with only `outcomeRecordDigest` from the original provider
   recovery selection (128 bytes). Never learn this digest from the reply.
4. Supply the exact `READ_ORIGINAL_GRANT` command with its ID and null argument
   (512 bytes).
5. Supply its complete returned reply including both histories (8192 bytes).

The JavaScript entry `compareApiCreditExpiredFundingHistory(text)` accepts
the same stream as one string. A mismatch or a grant-only reply withholds
the comparison. It checks the command ID and reported digest, recomputes
the original query digest and binds the payment, commitment, expiry and
source settlement to the buyer's checkpoint and selected authority. It
checks a recorded grant against the purchased terms if one exists.

The summary keeps the buyer state, grant history and delivery liability
separate. For example, `OUTCOME_UNKNOWN` and `NOT_RECORDED` can coexist with
`deliveryLiability` set to `RECONCILIATION_REQUIRED`. A revoked grant does
not clear that obligation either. The stored observation time is not a
payment timestamp. The provider checks the full outcome against its digest
when reading it. This comparison has only the projected receipt and cannot
rehash the full record, authenticate the streams, establish process exit or
confirm delivery. Retain the original evidence. No release, payment, service
dispatch or compensation is authorized.

## Compare service results for one recorded grant

For a purchase with a recorded grant, add `--service-history` to the same
offline command. Supply the three funding lines above, then a private
selection line and one complete [recorded-result inspection](API_CREDIT_RECORDED_SERVICE_RESULTS.md#reading-an-inspection-result)
per request. Close standard input after the final LF.

```sh
node --no-addons --no-experimental-sqlite --permission --allow-fs-read=src src/api-credit-compare-funding-history.js --service-history
```

The fourth line uses this shape. The example contains placeholders.

```json
{"grantId":"example.grant","requests":[{"requestId":"example.first","resultCode":null}],"serviceHistoryVersion":1}
```

Build the list from the independently retained grant and 1 to 100 distinct
original request IDs. Supply the retained result code for each request, or
`null` when no code was retained. Do not fill gaps from the inspections.
Use canonical JSON on every line. The list allows 32768 bytes including LF.
After the selection, provide the complete output of one
[`--recorded-history-fd` inspection](API_CREDIT_RECORDED_SERVICE_RESULTS.md#inspect-several-originals-for-one-grant)
as a single canonical array line of up to 262144 bytes plus LF. Alternatively,
supply one complete `--recorded-result-fd` output per selected request,
each up to 4096 bytes plus LF. Keep the two forms separate. A missing grant,
wrong order, extra field, conflicting code or incomplete input withholds
the entire report. Keep these inputs and the summary private.

`serviceHistory.observations` identifies each request by its one-based
position. The original client status, backend status and reconciliation flag
stay separate. `MATCHED` compares a supplied result code with the cache.
`NOT_CONFIRMED` means a supplied code had no cache result to compare.
`NOT_SUPPLIED` means the list contained no code for that request.
`localResponses` counts matching local and backend results. `cacheOnly`
counts successes without a local response. `noResult` includes inspections
that skipped the backend because the local original was missing.

For `execution-receipt-unit-v1`, each supplied or observed code must have
the SHA-256 receipt format and belong to only one selected request.
`consumptionComparison` compares distinct cached successes with the grant's
consumed units. It reports `EQUAL_COUNTS`, `MORE_CONSUMED_UNITS` or
`MORE_CACHED_SUCCESSES`. Other policies report `NOT_COMPARABLE`.
For example, 99 local responses and one cache-only result can match 100
consumed units while the last request still requires reconciliation.

The inspection output omits the execution ID and payment hash. The offline
join uses grant and request IDs and cannot independently rederive a receipt,
verify the original inspection's payment pins or assign a debit to a request.
The inputs can cover a subset or come from different points in time.
Even equal counts cannot establish completeness, delivery or permission
to retry. Keep all unresolved requests and held units for reconciliation.

## Compare a stopped batch with provider close

Use `--issued-history` for one serial run of the fixed
`execution-receipt-unit-v1` service on one grant. The provider must
have measured that run with [CLOSE_RECEIPTS](ISSUED_PROVIDER_OPERATOR_CLI.md).
Keep the original command and response independently of the buyer.
Verify the provider channel shutdown and process exit separately.

```sh
node --no-addons --no-experimental-sqlite --permission --allow-fs-read=src src/api-credit-compare-funding-history.js --issued-history
```

Pass exactly seven canonical LF-terminated lines on private standard input,
followed by EOF. The JavaScript entry `compareApiCreditIssuedHistory(text)`
accepts the same bytes as UTF-8 text.

1. The retained V3 grant query input used above.
2. The matching payer funding inspection.
3. The matching original grant query output.
4. The [stopped buyer selection](API_CREDIT_RECORDED_SERVICE_RESULTS.md#prepare-recovery-after-the-buyer-stops).
5. The complete ordered array from one recorded-history inspection.
6. The issued FRESH `CLOSE_RECEIPTS` command, including its original ID.
7. Its complete returned reply. Each close frame allows 512 bytes including LF.

The payer must have recorded `BOUND`. A previously latched ambiguity
remains visible. No units may be held, and consumed units must equal
the number of selected originals. Every row needs a distinct cached
success. Only the last original may lack a buyer result code. The
comparison hashes the ordered array of cached codes with no trailing LF.
It checks the exact close reply against the command ID, count and digest.
Repeats must add no callbacks. A missing cache result, wrong order,
count mismatch or different receipt withholds the report.

On success, `serviceHistory.providerClose` reports the execution count
and `orderedReceipts: "MATCHED"`. An absent buyer code still reads
`NOT_SUPPLIED`. The comparison never fills a local record. It cannot
authenticate the supplied streams, prove process exit or establish
delivery. Preserve the originals and keep reconciliation pending.
For partial selections, concurrent runs or an uncertain provider close,
use the ordinary service comparison without claiming a measured match.

## Compare a lost final reply under grant quarantine

Use this path when the buyer recorded a grant hold after losing the final
service reply. It works from the held records. Keep the earlier pending
image separate. The ordinary batch reader still requires a clean close.

Start with the retained first V1 recovery profile and the private service
transcript, including the unanswered final submission. Each earlier command
requires its complete reply. The last command must be a distinct original.
Exact reads of earlier results may be interleaved. A first sighting that
already reports replay cannot count as a new execution in this FRESH run.

```js
import { prepareApiCreditQuarantinedIssuedHistory } from '../src/api-credit-prepare-service-recovery.js';

const { fundingInspectionText, recordedResultText, quarantinedSelectionText } =
  prepareApiCreditQuarantinedIssuedHistory(firstProfileText, issuedLines, replyLines);
```

Protect the three texts. Keep the selection independently of the inspection
outputs. Use the first two with the stopped [payer inspection](#version-2-unanswered-request-under-grant-quarantine)
and [provider receipt inspection](API_CREDIT_RECORDED_SERVICE_RESULTS.md#recover-a-provider-receipt-under-grant-quarantine)
respectively. Only the result inspection needs the original service proof.
Require complete output, EOF and successful exit for both.

```sh
node --no-addons --no-experimental-sqlite --permission --allow-fs-read=src src/api-credit-compare-funding-history.js --quarantined-issued-history
```

The command and `compareApiCreditQuarantinedIssuedHistory(text)` take seven
canonical lines, each terminated by LF, in this order.

1. The retained V3 grant query profile.
2. The V2 payer inspection output for the unanswered original.
3. The matching original grant query output.
4. The unchanged `quarantinedSelectionText` from the transcript.
5. The V2 recorded result output for that same original.
6. The original FRESH `CLOSE_RECEIPTS` command.
7. Its complete reply.

The selection binds the payment, ordered original IDs, earlier buyer codes
and both inspection input digests. The last code stays null in this selection.
The two inspections must agree on funding revision and ambiguity. For the
one-unit policy, consumed units must equal the number of distinct originals,
with zero held provider units. The payer's separate custody hold stays in
force. The comparison checks the ordered codes, including the last cached
receipt, against the provider's callback count and digest.

For 100 distinct requests, `quarantinedServiceHistory` reports 99 prior
buyer replies and one final `BACKEND_CACHE` receipt. Only that last result
was inspected through the held path. The comparison cannot authenticate
the supplied streams, recheck the earlier 99 records or confirm delivery.
It leaves the spending reservation unchanged and grants no retry authority.

## Version 3. Match all payer originals under quarantine

When the stopped payer holds the complete grant history, select the batch
before either inspection. This requires one to 100 distinct originals, a
reply for every earlier command and a single unanswered final submission.

```js
import { prepareApiCreditQuarantinedBatchHistory } from '../src/api-credit-prepare-service-recovery.js';

const { fundingInspectionText, recordedResultText, quarantinedSelectionText } =
  prepareApiCreditQuarantinedBatchHistory(firstProfileText, issuedLines, replyLines);
```

Use the same seven lines above or the local provider comparison below.
Keep the V3 payer output and V2 private selection together. The provider
result stays at V2. A mixed pair fails. Keep all three inputs private.

The payer reader validates the complete store in one read transaction.
For the selected grant it binds each original request's exact JSON bytes
by SHA-256 to the request ID and observed result code. Only the selected
final intent can have a null code. A second missing response, an extra
original in the grant or a changed earlier response prevents a match.
The payer output carries a count and digest. It omits individual records.

The digest sorts by request ID because the rows do not establish issue
order. The private selection retains the buyer order for the independent
FRESH close comparison. Exact replays consume no additional row.
For 100 originals, a matching summary adds `payerHistory: "MATCHED"`
and `payerResponsesMatched: 99` under `quarantinedServiceHistory`.
The last receipt still comes from the provider cache. Separate observations
cannot establish an atomic snapshot across stores or confirm delivery.
The grant remains quarantined with no new payment or dispatch authority.
The reader and comparisons have memory-port coverage. Native reopening
and physical close remain unverified.

## Compare a complete clean service transcript

Use `compareApiCreditCleanProviderHistory(text)` or the following command
to check the clean reference workload after the independent history read.
Keep every input private. Supply the data on a pipe, never in arguments.

```sh
node --no-addons --no-experimental-sqlite --permission --allow-fs-read=src \
  src/api-credit-compare-funding-history.js --provider-clean-history
```

Supply 211 canonical JSON lines with one LF each. Preserve the actual
buyer replies with their result codes. Placeholder replies cannot match.

| Lines | Source |
| --- | --- |
| 1–4 | The V3 grant query profile, BOUND payer inspection, local grant read command and reply described [below](#compare-stopped-receipts-using-a-local-provider-read) |
| 5 | Original V1 first-request recovery profile |
| 6–106 | The 100 buyer `submitService` commands followed by one `replayService` for the first original |
| 107–207 | All 101 corresponding buyer replies in the same order |
| 208 | The exact `recordedHistoryText` supplied to the stopped reader |
| 209 | The reader's complete result array |
| 210–211 | The FRESH provider's `CLOSE_RECEIPTS` command and reply |

The service streams exclude funding, handoff and buyer close. Each has
a 1 MiB limit including line endings. The first-request profile allows
65,536 bytes before LF. The history input and result array each allow
262,144 bytes before LF. Funding and provider controls retain their
individual limits.

The comparison checks the original payment across profiles and requires
funding revision three with no ambiguity. It derives the request order
and receipt codes from the buyer exchange. Every original must report a
new dispatch. The final reply must report a local replay and return the
first response unchanged. The reconstructed history input, including
all 100 retained headers, must match line 208 exactly. Each result must
have both the local response and provider cache, with the V6 reconciliation
requirement intact. The grant must account for 100 consumed units and
zero held units. The provider close must match all 100 receipts in order.

A match adds `cleanServiceTranscript` to the local comparison report.
It leaves `G1Acceptance` at `NOT_ESTABLISHED`. The comparison cannot
authenticate the input streams, observe network activity or prove delivery.
A stopped prefix, lost response or interleaved history read requires the
appropriate separate recovery comparison. A refusal never starts a retry.

For a source checkout, the following example pipes a complete synthetic
exchange to the same CLI. The fixture uses memory ports for both stores
and declared proof decisions. Only the comparison summary goes to the
terminal. Neither process needs an installed SDK, a key or a socket.

```sh
set -o pipefail
node --no-addons --no-experimental-sqlite --no-async-context-frame \
  --permission --allow-fs-read=src --allow-fs-read=qualification \
  --input-type=module -e '
    import { createCleanProviderHistoryFixture } from "./qualification/api-credit-linux-ledger.behavior.mjs";
    process.stdout.write(await createCleanProviderHistoryFixture());
  ' |
  node --no-addons --no-experimental-sqlite --permission --allow-fs-read=src \
    src/api-credit-compare-funding-history.js --provider-clean-history
```

## Compare stopped receipts using a local provider read

The grant observed at handoff predates service debits. If the HTTP endpoint
is closed, use a post-run [local grant read](ISSUED_PROVIDER_OPERATOR_CLI.md)
from RECORDED, JOURNAL or WITNESSED with the independent funding pins.
Keep the original measured FRESH close separately. Select one of these
commands explicitly. Neither retries a failed HTTP comparison.

```sh
node --no-addons --no-experimental-sqlite --permission --allow-fs-read=src src/api-credit-compare-funding-history.js --provider-issued-history
node --no-addons --no-experimental-sqlite --permission --allow-fs-read=src src/api-credit-compare-funding-history.js --provider-quarantined-issued-history
```

The corresponding functions are `compareApiCreditProviderIssuedHistory(text)`
and `compareApiCreditProviderQuarantinedIssuedHistory(text)`. Supply exactly
eight private canonical JSON lines, each terminated by LF, in this order.

| Line | Complete batch | Unanswered final request under quarantine |
| --- | --- | --- |
| 1 | Retained V3 grant query profile | Same |
| 2 | V1 BOUND payer inspection output | V2 for the unanswered request or V3 for all originals |
| 3 | Original post-run `READ_ORIGINAL_GRANT` command | Same |
| 4 | Its matching V1 grant-only RETURNED reply | Same |
| 5 | Stopped buyer selection | Unchanged `quarantinedSelectionText` |
| 6 | One recorded history array | V2 recorded result for the unanswered request |
| 7 | Original FRESH `CLOSE_RECEIPTS` command | Same |
| 8 | Its complete reply | Same |

Allow at most 512 bytes for each control command and the close reply,
and 8,192 bytes for the grant reply, including LF. A V2 expiry envelope
requires the separate `--expiry-history` comparison. Never strip its wrapper.
The local read must match the retained funding and account for all distinct
requests. Replaying an original adds no debit or callback. The close count
and digest must agree with the ordered receipts. A cached final result
leaves the buyer hold in force and delivery unconfirmed.

Verify stream provenance, successful exit, EOF and store release separately.
These offline comparisons neither open a store nor establish an atomic
snapshot. They authorize no service dispatch, payment or compensation.

## Qualification boundary

DATA controls execute the actual argument/profile codecs, funding snapshot
output owner and coordinator using declared read/channel/clock ports and synthetic
original transaction-field DATA. They do not use real keys or signatures.
The earlier four-read owner remains covered by its declared lifecycle ports.
Native wrapper, CLI, launcher, SQLite snapshot reader and catalog checker
receive source/parser checks only. Native SQL, owner epochs, physical release,
fresh-process recovery, SDK/core/HTTPS and Linux acceptance remain OPEN.
The unchanged 108 hosted controls are separate from these local controls.
