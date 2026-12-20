# Recorded API results and exact replay

The fixed native API-credit product now returns the exact bounded response JSON
already observed and retained by its existing V6 service owner. Previously the
command exposed only a void callback-completion observation. Repeating an
original entered the no-resend owner and raised `RECOVERY_REQUIRED`, even when
that owner's validated response observation was present.

The product binding uses the same application's private V6 recovery-state reader.
The native budget-file owner is checked synchronously before and after that
read. The service reader requires the existing SERVICE phase, current funding
handoff, no close/active operation and an unheld budget-owner guard. Neither JSON
nor the command stream supplies a reader, module, factory or callback.

An explicit service command first passes the same existing canonical URL,
original-request and Authorization-metadata grammar used by the dispatcher.
The gate then reads the selected grant/request key. It compares the complete
original JSON, empty body and service URL, plus the funding identity/network,
revision, intent and declared response context. A different original is a
conflict, not a new attempt. Missing intent/response or uncertain custody,
submission, drain or funding history cannot authorize a resend.

For an exact recorded original, the response is returned without entering the
submission callback, creating a dispatcher, reserving units or executing again.
For a genuinely absent original, only `submitService` permits the existing
application to submit once. The fixed product routes `replayService` to a
separate `replayOriginal` method. A missing row there holds the owner and
prevents a later queued submission. This also applies on the first lookup
after rebinding. Clients without this method cannot handle explicit replay.

The [fixed buyer's readers](API_CREDIT_FIXED_PRODUCT_PROFILE.md#multiple-readers-of-a-live-purchase)
also share their knowledge of prior results. If one reader has already
observed a request, a missing row on another reader's first `submitService`
holds the application before dispatch. A new reader cannot clear a hold
or reopen a closed application.

The ordinary submission callback must return successfully before a fresh read can
return the stored response. A rejected/lost callback is never upgraded using a
later history read. The V3/V4/V5 owner's original no-resend/UNKNOWN policy is not
weakened. No second journal, grant, payment, signature or retry authority exists.

The API-credit command codec projects a closed versioned result with grant and
request IDs, exact response JSON/result code, replay status and local-observation
labels. Result grant/request IDs must match the explicit command. Ordinary
funding/recovery codecs remain void-only for service calls.
The original Authorization string is not returned or stored by the result gate;
secure erasure of strings or caller/native copies is not promised. Request/auth
metadata parsing is not cryptographic proof verification. The command transport
remains the existing private owned FIFO boundary.

The gate rejects concurrent/reentrant work and revokes result publication on
close. It invokes the original close once, joins its own pending result work,
and keeps uncertain outcomes HELD. A late callback cannot change a refused
result or admit another attempt. Reading historical success supplies no future
dispatch, economic, cleanup or ownership-transfer authority.

Qualification uses the actual product gate, application, command/channel codecs
and in-memory service-credit reference model. The funding/grant activation,
native children, file owner and V6 history are declared memory ports; the model
activation is the existing trusted MOCK reference record. Two deterministic
100-request scenarios verify 100 unit consumptions, one declared funding/grant,
and an exact replay with no second submission/reservation/execution. Model
serialization/reconstruction is same-process DATA, not SQLite reopen or restart.
Changed native wiring receives parser checks only. No SDK/core package, SQLite,
socket/TLS, key/signature, nonce search, native child, real PREPARE or payment is
executed. G1 native 100-call acceptance, authenticated funding/grant, fresh-process
recovery, Linux and G2 remain open.

## Repeating a call through a live reader

For the fixed product, keep all six input fields unchanged, including
`authorizationHeader`. Both `submitOriginal` and `replayOriginal` check
the current V6 row before returning a result. If the row is intact but
the input differs, the call fails with `ORIGINAL_CONFLICT`. The original
remains readable through any reader of the same application. A missing
or inconsistent previously observed row still holds the application.

The first input that matches a validated record sets one SHA-256 digest
per grant and request ID. A conflicting first lookup counts the existing
row against capacity but cannot select that digest. V6 does not store the
header. When reading a pre-existing record, the application can compare
subsequent inputs only with the first match in this live application.
The digest neither verifies a proof nor survives a process restart.

The [operator session](API_CREDIT_OPERATOR_CLI.md#repeating-a-service-request-in-one-operator-session)
also checks its own command history and stops before calling the reader
if a repeat changes the input.

## Exact 100-request budget

The selected product admits 100 service custody records and 100 service wire
starts. The funding POST has a separate one-start transport; restoring the
original during handoff does not send another funding POST. Exact recorded
service replay uses the same current V6 history reader and consumes no new
service wire start, reservation or execution. A new request after grant
exhaustion remains a refusal; uncertain work never refunds or renews a budget.

All existing service upper bounds, one-concurrent-request policy, byte/time
limits, ownership checks and original-only behavior remain unchanged. DATA
controls use declared memory history/native children and a reference grant;
they do not establish native transport counts, SQLite durability or G1/Linux
acceptance.

## Original-only recorded-result query candidate

The version 1 `--recorded-result-fd` input connects an existing V6
no-dispatch query to a separate bounded product output. It preserves the
original checkpoint/proof, same-connection before/after checks and ordered
payer/backend close. The legacy inspection grammar still rejects payloads.

### Reading an inspection result

Read `status`, `backendStatus` and `source` together. When `resultAvailable`
is true, the query returns a `cachedResult`. Only a matching local
observation can supply `responseJson`. Neither field establishes delivery.

| Observation | Returned fields | Interpretation |
| --- | --- | --- |
| No retained client original | `status=CLIENT_ORIGINAL_NOT_RECORDED`, `backendStatus=null`, `source=NONE` | No backend lookup took place. |
| Backend reports `OUTCOME_UNKNOWN`, `NOT_RECORDED`, `RECONCILIATION_REQUIRED` or `UNAUTHORIZED` | `source=NONE`, both result fields null | Even a local body is withheld. |
| Backend success with no local response | `source=BACKEND_CACHE`, `cachedResult` present, `responseJson=null` | The client status is `CLIENT_RECONCILIATION_REQUIRED`, even with no retained dispatch intent or uncertainty flag. |
| Backend success with a matching local response | `source=LOCAL_RESPONSE_AND_BACKEND_CACHE`, both result fields present | The JSON comes from the [local observation](RECOVERY_RESPONSE_PROVENANCE.md). Check `localReconciliationRequired` separately. |

The inspector accepts only the provider statuses defined by the original
recovery client. A missing client original skips the read. A provider
response with a null status cannot stand in for a skipped read. An unknown
status or a client-only label in `backendStatus` invalidates the entire
inspection, including earlier rows in a batch. `OUTCOME_UNKNOWN` is a valid
provider observation and carries no cached result.

For both a single result and a batch, the inspector distinguishes a
refusal before lookup from a completed lookup. A refusal has no ledger
revision, request or execution. A `NOT_RECORDED` lookup has a revision
but no request or execution. It occupies its own position in a batch.

Every completed lookup requires the selected grant and its offer at that
same revision, including a request miss, a released request and an uncertain
outcome. The owner checks the retained dispatch intent when present and
binds the grant to the original payment even when there is no cached result.
A different payment, changed offer or missing grant withholds the entire
inspection. A missing local original or a refusal before lookup skips the
funding read.

For every recorded provider request, the inspector recomputes the digest
from the retained original, recorded offer and cost. When an execution
exists, its eight request fields, digest and charge must match. Even two
requests under the same grant cannot exchange execution records. A
mismatch withholds the entire batch, including earlier successful results.

- `OUTCOME_UNKNOWN` requires a request with an uncertain outcome and an
  execution that may have started. `NOT_INVOKED` requires a released
  request and an execution that stayed prepared. Neither can carry a
  committed result.
- `RECONCILIATION_REQUIRED` allows a legacy request without an execution.
  A pending execution must match an executing request with no cached
  result. For a completed execution outside the supported HTTP format,
  the stored result must still match the execution commitment.

These statuses grant no authority to retry and expose no response body.
The provider store remains responsible for validating execution IDs,
generations and reason codes.

The read-only V6 inspector compares the pending dispatch keys twice at
opening and checks the selected key against the linked original, intent
and response. A stable pending intent requires reconciliation. It cannot
authorize a fresh request or turn a missing local body into a receipt.
The inspector exposes no submission method and writes no quarantine.
An existing quarantine or a change in observed history still prevents
a clean result. If the inspector detects a new inconsistency, it reports
`PERSISTENCE_UNKNOWN` with `writeAttempted=false`. Opening the writable
client with a pending dispatch continues to latch grant quarantine.

Single-result and batch inspections check each request against the grant
at the observed revision. Successful requests count against consumed units
even when a legacy or unsupported response cannot be returned. Reserved,
executing and uncertain requests count against held units. A released
request or an absent row contributes to neither sum.

For example, if two successful requests cost two units each and the third
two-unit request has an unknown outcome, the grant must show at least four
consumed and two held. One held unit is insufficient even if the balances
add up to the grant total. For `execution-receipt-unit-v1`, the owner checks
the request shape and one-unit cost, then verifies each returned receipt
against its execution ID even when the local response is absent.

An inconsistent record can fail inspection entirely. A failed query supplies
no result. Inspection leaves the grant counters unchanged and grants no
authority for payment or service dispatch. See the [operator contract](API_CREDIT_OPERATOR_CLI.md#recorded-execution-identity-binding)
for the request and charge checks.

Use the [offline service comparison](API_CREDIT_FUNDING_INSPECTION.md#compare-service-results-for-one-recorded-grant)
to review up to 100 selected inspections with the original purchase and
grant balances. Retain the request order separately. The summary omits
identifiers, response bodies and result codes.

### Recover a provider receipt under grant quarantine

A buyer can persist a grant hold after the provider commits the last
service request and the callback loses its reply. Keep both writers
stopped. The ordinary paired reader still refuses a clean close in this
state. The proof-free funding inspection can identify local custody but
cannot establish a provider result.

For one unresolved original, use the first private recovery profile, the
complete issued command lines and the completed reply lines in order.
Only the final reply may be missing. Earlier exact repeats require complete
matching replies. The unanswered command must be a new original. A final
history read, an earlier gap or an incomplete line invalidates the selection.

```js
import { prepareApiCreditQuarantinedResultInspection } from './src/api-credit-prepare-service-recovery.js';

const { recordedResultText } = prepareApiCreditQuarantinedResultInspection(
  firstProfileText, issuedText, completedText
);
```

Pass this private text as one LF-terminated line to `--recorded-result-fd`.
Do not log it. It carries `recoveryInspectionVersion=2`, the exact
`originalRequestJson` and the unanswered request's retained authorization
header. The ordinary inspection and history modes reject this input.

The V2 reader checks the original payment checkpoint, grant quarantine,
request bytes, dispatch intent and missing response on the same payer
handle before and after provider inspection. The provider reader verifies
the original proof and request binding before lookup. Only a matching
`CACHED_SUCCESS` with consistent funding, execution and charge records
can produce a result. A mismatch or an uncertain close withholds output.
The two stores do not form an atomic snapshot.

The private output includes `recordedResultInspectionVersion=2` and
`selectionDigest` (SHA-256 of the canonical input without the final LF).
Read `cachedResult` as a provider receipt. The buyer still reports
`CLIENT_RECONCILIATION_REQUIRED`, `responseJson=null` and
`CUSTODY_OUTCOME_UNKNOWN`. No delivery is confirmed, no reservation is
released and no retry is authorized. This selection does not identify
the cause of the grant hold.

With the original provider close pair, use the
[quarantined history comparison](API_CREDIT_FUNDING_INSPECTION.md#compare-a-lost-final-reply-under-grant-quarantine)
to check the earlier buyer replies and this one cached receipt together.
Prepare its private selection from the issued transcript before inspection.

### Inspect several originals for one grant

For a private read-only inspection with both stores stopped, the candidate
operator command uses two distinct, exclusively owned FIFO ends.

```sh
node src/api-credit-cli.js --recorded-history-fd 3 --output-fd 6 --bootstrap-ms 60000
```

Send one canonical JSON line, LF and EOF on the input descriptor. Use
`recordedHistoryVersion` set to 1, the identical `selection`, `payerOptions`
and `backendOptions` from the single-result profile, and an ordered
`requests` array. Each of its 1 to 100 entries contains only `requestId`
and the original `authorizationHeader`. The grant ID comes from the shared
selection. Keep the existing proofs and checkpoint private. Supply no key,
new proof, callback or payment command.

When the first V1 profile and the buyer's private command stream are
available, use [the offline helper](../src/api-credit-prepare-service-recovery.js)
to select the original requests and independent receipt expectations.

```js
import { prepareApiCreditServiceRecoveryInputs } from './src/api-credit-prepare-service-recovery.js';

const { recordedHistoryText, serviceSelectionText } =
  prepareApiCreditServiceRecoveryInputs(firstProfileText, issuedLines, replyLines);
```

Pass the canonical first profile without LF. Supply 1 to 100 complete,
LF-terminated `submitService` lines from one grant in their issued order.
Supply the corresponding reply lines in the same order. The last reply
may be absent. For one original without a reply, use an empty reply
string. A torn line, gap, duplicate original, replay command or close
command fails selection. Keep unissued commands out of this input.
A planned command alone cannot establish that the buyer sent it.

The private fields are non-enumerable. Append LF to `recordedHistoryText`
for the inspection input above. Append LF to `serviceSelectionText` for
the comparison frame immediately before the inspected results. A missing
reply selects `resultCode: null` even if the provider later reports success.
Preparation validates framing, identifiers and proof metadata. It does
not authenticate proofs, open stores, recover missing bytes or authorize
retries. Keep both outputs private. A quarantined reader can still refuse
to return any results.

The following shows the conversion from already retained V1 profiles.
Check the shared fields before dropping them from later entries.

```js
import { canonicalJson } from './src/canonical.js';

const originals = profiles.map(text => JSON.parse(text));
const { selection, payerOptions, backendOptions } = originals[0];
const shared = { selection, payerOptions, backendOptions };
const requests = originals.map(({ requestKey, authorizationHeader, recoveryInspectionVersion, ...scope }) => {
  if (recoveryInspectionVersion !== 1 || requestKey.grantId !== selection.selectedGrantId
      || canonicalJson(scope) !== canonicalJson(shared)) throw Error('Mismatched history');
  return { requestId: requestKey.requestId, authorizationHeader };
});
const input = canonicalJson({ recordedHistoryVersion: 1, ...shared, requests }) + '\n';
```

Input and output each allow 262,144 bytes plus LF. Each reconstructed
profile must fit the single-result limit. The output is one canonical JSON
array in request order. Drain it while the command runs. Require a complete
line, EOF and exit 0 before consuming it. A partial pipe write can leave
bytes visible even if the command fails. Discard that output. No retry
is automatic. The [offline comparison](API_CREDIT_FUNDING_INSPECTION.md#compare-service-results-for-one-recorded-grant)
accepts the entire line with a separate selection.

#### JavaScript entry

Use the [fixed reader](../src/service-credit-recovery-inspect-cli.js)
from JavaScript when both stores are stopped and the current process owns
their read-only inspection. The existing `--recorded-result-fd` command
still selects one original.

```js
import { inspectServiceCreditRecordedHistory } from './src/service-credit-recovery-inspect-cli.js';

const results = await inspectServiceCreditRecordedHistory(profiles, requireOpening);
```

Supply a frozen synchronous `requireOpening` function. It must return
`undefined` while the caller still owns the inspection and its deadline
remains open. It must throw on expiry or loss of ownership. The guard
cannot interrupt an in-progress store call.

Provide an ordered array of 1 to 100 canonical V1 recovery profile strings.
Each uses the single inspection's 65,536-byte limit. The owner captures
all entries before opening either store. They must select the same grant,
original payment, exact checkpoint and pins, challenge, store paths, limits
and policy. Request IDs must be distinct. Supply each original's own proof.
Keep these profiles private. The owner does not create proofs.

The fixed reader captures the list before loading the store modules. It uses
the same read-only provider and V6 payer as a single recorded result. There
is no caller-selected transport or pricing function. The lower-level
[history owner](../src/service-credit-recovery-inspection-owner.js)
accepts trusted store ports for component tests.

The provider reader allows 64 starts per 1,000 ms. For a selection of
`N` originals between 65 and 100, the owner records the time immediately
after read `N - 64` completes. Before starting read 65 it checks that at
least 1,000 ms have elapsed since that point. Any admission window that
includes read 65 or later therefore excludes the first `N - 64` reads.
At most 64 starts can remain, even counting every miss and refusal.

For example, if reads 37 through 64 of a 100-item history take 280 ms,
the owner requests a 721 ms delay including a 1 ms margin. Even if the
interval has elapsed it yields for pending stops. If the first alarm
wakes at 999.75 ms, the owner requests one more millisecond. This
correction requires forward clock progress and at most 5 ms left in the
original window. Both handles stay open and the deadline guard runs
after each alarm. A stop or a second early wake prevents read 65.
Budget for the full 1,001 ms plus scheduling time. The owner never
repeats a query.

Both input formats bind every request to one payment selection before
opening either store. The single-result, held-result and batch readers
restore the independent checkpoint and check the original funding POST
before opening a store. They recompute the UserSend hash and compare the
transaction fields and intent with the retained funding requirement.
A mismatch stops the inspection even when all requests are absent.
The check does not verify a signature, proof of work or settlement.
The batch reader performs this check once for the selection.
The owner derives the funding target from the checkpoint and the first
matching provider snapshot. It recomputes the source settlement ID from the
original Zenon transaction and the authority bound by the challenge. The
grant and its activation must both match that ID. A different settlement
withholds the single result or the entire list, even if the provider
recomputed the grant and execution records consistently.

The owner reuses that target only during this inspection. It reconstructs
each retained intent from its own original and funding revision and checks
each subsequent provider snapshot against the first grant and offer.

For each entry it checks the checkpoint around the exact query. A missing
local original skips that provider lookup and occupies its own position in
the list. Each completed lookup repeats the dispatch and funding checks.
The first local original fixes the payer funding revision, status,
ambiguity flag, payment hash, network and funding URL for this inspection.
Before the first provider query the reader also checks that the ambiguity
flag agrees with the payer state. It must be set for `OUTCOME_UNKNOWN` and
clear for `PREPARED`, `PAYMENT_REJECTED` and `PAYMENT_CONFLICT`. Both
`ATTEMPT_FENCED` and `BOUND` can retain a prior ambiguity. Even a matching
local response and provider cache cannot clear that flag.

The reader checks those fields before each subsequent provider query,
even if the first query returned a refusal. A missing local original
neither establishes nor resets the comparison. A mismatch stops the
reader and withholds the entire list. The connection releases its
comparison fields on close.

All reported provider revisions must agree independently. A refusal
without a provider snapshot does not establish a provider revision. A `CLOSED` or `UNAVAILABLE` reader
invalidates the whole inspection, including on the last request.

Each supplied execution must have a distinct ID. The grant's available,
held and consumed units must add up to its total and stay consistent across
all snapshots. At open, the stopped provider counts the stored requests
for each grant, including released requests and those without executions.
The funding read returns the selected grant's count to the inspector at
the same revision as its balances. A changed count invalidates the batch.

Only distinct provider request rows count toward coverage. A lookup miss
takes a position in the output but contributes no row. A partial selection
can account for fewer consumed or held units than the grant records.
Neither sum may exceed its balance. Once all rows are accounted for, both
sums must match exactly. An empty history must have zero consumed and held
units. A discrepancy withholds the entire result. The reader never reprices
a request or publishes the count in the inspection output.

For `execution-receipt-unit-v1` the owner also checks the request shape,
one-unit charge and receipt derived from the execution ID. These checks
use the private store records before close. The output omits execution
IDs and balances, so comparing detached result lines cannot repeat them.

Only after payer close, provider close and a final guard check can the
caller receive the frozen array of individual inspection outputs. A failed
read, funding mismatch, expired guard or uncertain close withholds every
entry. A missing local response stays missing even if the cache has a
result. These reads do not provide a common transaction across stores,
confirm delivery or authorize another submission.

The [paired tests](../qualification/api-credit-recorded-funding.behavior.mjs)
use the two store implementations on memory ports. The fixed entry exercises
the admission limit with malformed inputs that stop before proof verification.
Successful reads use declared proof decisions. These tests do not establish
physical reopen or a fresh Linux process.

### Prepare recovery after the buyer stops

After the buyer has stopped, use the private V1 inspection profile and
the exact service frames saved by the operator. This path needs no session
object. Check release of both store owners independently before inspection.

```js
import { prepareApiCreditStoppedServiceRecoveryInputs }
  from './src/api-credit-prepare-service-recovery.js';

const { recordedHistoryText, serviceSelectionText, stoppedCommand } =
  prepareApiCreditStoppedServiceRecoveryInputs(
    firstProfileText, issuedServiceLines, completedReplyLines,
  );
```

Keep the original grant, policy, store paths and proofs. Use only the
issued service commands, in order. The 1 to 100 distinct original submissions
can include exact repeats between originals and at the end. Each repeat
uses a fresh command ID and either `replayService` or `submitService` with
the entire earlier input unchanged, including the authorization header.
A completed repeat must report replay and reproduce the original result.
Include every complete reply through the final command, or omit only the
absent final reply. A partial line fails selection.

The selector accepts at most 124 service commands. The other four slots in
the 128-command ceiling cover prepare, commit, funding submission and handoff.
Each repeat uses a command slot and its full byte allowance. It adds no
custody row. Smaller operator budgets still apply to the actual session.
For example, submitting A, replaying A, submitting B and repeating A
selects rows A and B in that order. The last command refers to position 1.
The originals-only helper above continues to reject repeats.

`stoppedCommand.position` identifies the original row, starting at one.
`repeat` describes the command, even if no reply was observed.
`replyPresent` describes the supplied transcript. Neither proves delivery.
An unanswered original keeps a null result code. An unanswered repeat
keeps the original result code and adds no row.

Use the two private texts as above. With an independently recorded
provider close, [compare the ordered receipts](API_CREDIT_FUNDING_INSPECTION.md#compare-a-stopped-batch-with-provider-close).
The operator must preserve the provenance of the saved frames. This
helper cannot tell whether a planned command actually ran or whether
the process exited. Do not replace an interrupted session's private
object with a copy to claim an in-process match.

### Recover after closing during a service wait

The fixed buyer may have decoded request 65 when the operator closes
the session during the pacing wait. The command has no reply. The
ordinary stopped reader keeps it in the selection because the transcript
alone cannot distinguish cancellation from an unanswered dispatch.

An embedded caller can use the following selection after the original
session finishes closing. Include the decoded submission as the last
service command. Include every earlier service reply. Exclude queued
commands, inspections and their replies. Keep the inputs private.

```js
import { prepareApiCreditCancelledServiceRecoveryInputs }
  from './src/api-credit-prepare-service-recovery.js';

const { recordedHistoryText, serviceSelectionText, cancelledCommand } =
  prepareApiCreditCancelledServiceRecoveryInputs(
    firstProfileText, issuedServiceLines, completedReplyLines, session.retainedResult(),
  );
```

Both owners must confirm close. The session binds the original handoff,
completed service exchange and final command to the last completed reply
object. That object can be an intervening inspection. A copy, an earlier
reply, a different grant or a changed command cannot establish cancellation.
The same rule applies if the timer has fired but the session closes before
command admission resumes.

For 64 completed originals followed by the cancelled submission,
`cancelledCommand.serviceCommandNumber` is 65 and `dispatchStarted` is
false. Two intervening exact repeats make the number 67. Both selections
contain only the 64 originals. Cancellation does not erase existing
records, establish physical release or authorize retry. A refusal uses
the separate path below. After process loss use the full stopped
transcript without inferring which commands the session cancelled.

### Recover the completed requests after a refusal

An embedded fixed buyer can stop before starting a new submission when
the purchase expires, all purchased units have receipts, all local
custody slots are full or a history miss requires a service start beyond
the transport limit. The command session can also stop a new submission
before it enters the client if the reply cannot fit or the pacing clock
cannot confirm an open window. A capacity error alone cannot establish
which submission was skipped. After
`session.run()` rejects, keep the exact object from `session.retainedResult()`.
Supply every issued service command through the refusal and the complete
service replies in order. Exclude commands still in the queue. Keep the
private inputs local.

```js
import { prepareApiCreditRefusedServiceRecoveryInputs }
  from './src/api-credit-prepare-service-recovery.js';

const { recordedHistoryText, serviceSelectionText, refusedCommand } =
  prepareApiCreditRefusedServiceRecoveryInputs(
    firstProfileText, issuedServiceLines, completedReplyLines, session.retainedResult(),
  );
```

The session must have observed both owners close and at least one completed
service reply. The last completed reply can be an `inspect` after that
service. Pass the retained object unchanged, but omit all `inspect` commands
and replies from the two service transcripts. The helper checks the original
handoff and the ordered service exchange against the same session.

For example, 100 originals, an inspection, an exact repeat and another
inspection leave 100 rows to read. A refused submission next has
`serviceCommandNumber` 102. Both inspections consume session slots and
bytes. The refused submission stays out of both history queries.

If the hundredth reply would exceed the output budget by one byte,
include command 100 and the first 99 replies. The session has read
command 100 but stopped before counting it as admitted. The helper
confirms its position in the supplied transcript and selects only the
99 completed originals. This requires the same handoff grant and a
confirmed close of both owners. A cancelled wait, an unanswered repeat
or an uncertain close cannot supply this evidence.

A missing reply alone cannot establish a refusal. Without the original
in-process object, preserve the full transcript and use the ordinary stopped
reader within its limits. Never shorten a list to fit. A started submission
with an unknown outcome remains subject to reconciliation. This comparison
cannot establish physical release, delivery or permission to retry.

### Recover an interrupted command write

A buyer can record a service result and then fail while writing the reply
to its local command channel. The session stays held. If an embedded
`FUNDING_API_CREDIT` operator reports `RESULT_WRITE` after `session.run()`
rejects, it can prepare a read-only comparison in the same process.

```js
import { prepareApiCreditInterruptedServiceRecoveryInputs }
  from './src/api-credit-prepare-service-recovery.js';

const { recordedHistoryText, serviceSelectionText, interruptedWrite } =
  prepareApiCreditInterruptedServiceRecoveryInputs(
    firstProfileText, issuedServiceLines, completedReplyLines, session.retainedResult(),
  );
```

Keep the original inspection profile, including its store locations and
policy. The session binds the handoff selection and ordered service
transcript. The caller remains responsible for the store locations and
policy. Pass the exact private object from that session after execution
has stopped. A copy, a log entry or a result from a still-running write
cannot supply the missing comparison.

Include every issued service command through the failed write. Supply
only the complete LF-terminated reply prefix captured before that write.
The last reply may have reached the receiver in part or in full. Never
infer acknowledgement from the retained bytes or repair a torn frame.
Keep both returned texts private.

The same command and repeat limits apply as for a stopped buyer. Preserve
all earlier reads, including their complete replies. Removing a pair can
leave the same set of requests but breaks the session's transcript digest.
An interrupted repeat must agree with the earlier original and occupies
the same one-based `interruptedWrite.position`.
The selection includes the retained result code for comparison.
`deliveryConfirmed` remains false and `authority` remains `NONE`.

This step opens no stores and sends no requests. Inspect the records
only after independently establishing that the original owners have
released them. A submission failure, a quarantined record or uncertain
close still requires separate reconciliation. The memory-port checks
do not establish recovery after a process restart.

### Which execution produced the receipt?

For `execution-receipt-unit-v1`, the store selects the original offer ID and
version from the same ledger revision. On completion, original lookup and
replay preparation it checks the one-unit request and derives the expected
success commitment from the [execution ID](../src/service-credit-execution-receipt.js).
Copying a receipt and its matching commitment from another request cannot
satisfy this check. Other cost policies retain their own result rules.

The [provider admission test](../test/issued-provider-ledger-admission.test.mjs)
checks 100 charged originals and replay of the first request. After the
memory store reopens, a new execution owner replays all 100 requests in
reverse order with no available units. Each returns its original receipt.
The ledger stays at revision 303 with 100 units consumed and none held.
The test checks for unchanged pricing, clock and execution counts and
no write transactions. It also checks refusal of a mismatched receipt
pair on reopen.

Three additional cases share a memory row between two execution owners.
While request 99 is waiting for its receipt, a different request 100
requires explicit resubmission even though one unit is still available.
While request 100 is pending, an exact repeat cannot start it again.
Both successful paths match the entire serial snapshot. If recovery
records an unknown outcome first, the late receipt cannot settle the
last unit. Reopening shows 99 consumed, one held and none available.
Requests 1 and 99 return their recorded receipts and request 100 remains
`OUTCOME_UNKNOWN`. These cases schedule callbacks in one process.

### Interruption on the last unit

The provider admission test also starts from 99 receipts at the measured
storage limit. It interrupts the original owner immediately before or after
each of three commits. The owner refuses a second call. A new handle reads
the same memory row, runs restart recovery and closes. A third handle checks
the original and the first receipt without a write transaction or repricing.

| Interrupted operation | Before commit | After commit |
| --- | --- | --- |
| Prepare | No record, one unit available | `NOT_INVOKED`, one unit released |
| Persist execution fence | `NOT_INVOKED`, one unit released | `OUTCOME_UNKNOWN`, one unit held |
| Complete execution | `OUTCOME_UNKNOWN`, one unit held | Exact cached receipt, 100 units consumed |

Only the completion cases enter the service callback. The missing original
is inspected without resubmission. Only the committed success reproduces
the uninterrupted 100-request ledger and execution history. These are
memory observations within one process. The separate proposed HTTP job
checks the six boundaries with its own workload.

The [inspection cases](../qualification/api-credit-recorded-result-inspection.behavior.mjs)
cover the returned fields above. Run the [two offline selections](API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md#run-the-offline-checks)
to exercise both with memory ports. Native restart, proof verification and
G1/G2 acceptance remain open.
