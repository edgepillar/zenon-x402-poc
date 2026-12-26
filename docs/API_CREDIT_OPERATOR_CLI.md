# API credit operator command: source candidate

The candidate entry is:

```sh
node src/api-credit-cli.js --profile-fd 3 --key-fd 4 --input-fd 5 --output-fd 6 --bootstrap-ms 1000
```

This is the single proposed operator entry for the fixed API-credit product.
It is not an accepted installation, native launch or Linux product profile.
Do not use this command with a real key or payment until those gates pass.
The existing `buyer-cli.js` modes retain their separate admission contracts.

The [purchase test](../test/purchase-commands.test.mjs) runs this command against
the [provider command](ISSUED_PROVIDER_OPERATOR_CLI.md). It reads a synthetic
chain, signs and sends one payment, looks up its grant, gets 100 results, repeats
one and closes. The key and the chain are synthetic, so this is not an acceptance
run. The other modes below have no such test yet.

**This command cannot pay on the public testnet.** It supports only networks on which
Dynamic Plasma is inactive, and the public testnet has activated it. It also needs two
different HTTPS nodes, and the public testnet has one. The
[prepaid buyer commands](PREPAID_BUYER.md) make the same purchase there.

The same source candidate also has an explicit original-funding grant-history
query mode, with two distinct owned FIFO ends and no key descriptor:

```sh
node src/api-credit-cli.js --funding-grant-query-fd 3 --output-fd 6 --bootstrap-ms 1000
```

Its canonical input retains the original checkpoint/pins, exact grant selection,
ready read proof and selected provider CA. One query and its own CLOSED receipt
precede result output; UNKNOWN retains uncertainty and spending reservations.
This mode is source/DATA-qualified only and has not been executed. See the
[query contract](ORIGINAL_FUNDING_GRANT_QUERY_CLI.md). An explicit version-two
input instead selects only existing spending custody and independently pinned
original/full-profile expectations. Its source reader closes that same known
file before transport admission; it opens no payer V6 or key. The complete
[stored-profile contract](STORED_GRANT_QUERY_RECOVERY.md) keeps UNKNOWN and
spending reservations unchanged.

For RUN, the operator supplies four distinct POSIX FIFO ends with exclusive ownership:

| Descriptor | Input or output | Contract |
| --- | --- | --- |
| `--profile-fd` | Read | At most 262144 bytes of canonical, non-secret bootstrap JSON, then EOF |
| `--key-fd` | Read | Exactly 32 existing private-key bytes, then EOF; no mnemonic or generated key |
| `--input-fd` | Read | Explicit bounded original-funding/service commands |
| `--output-fd` | Write | Existing command results only |

All four numbers must be different integers from 3 through 1023. They must
refer to distinct FIFO objects owned by the current user and distinct from
stdio. The operator must supply the correct read/write ends and relinquish
other owners; `fstat` cannot authenticate those premises. There is no implicit
stdin, shell key interpolation, environment secret, secret-file path, module
selector or default product. `--help` only parses argv and prints static help.
Neither helper creates the FIFO objects or discovers a credential source.

## Runtime compatibility admission

The fixed operator entry accepts stable Node.js `24.x` and `26.x`, the `node` release name,
and a Linux/macOS `x64` or `arm64` process. The same predicate applies to RUN
and the explicit history and query modes. Valid operational arguments on another
runtime produce `API_CREDIT_OPERATOR_RUNTIME_REFUSED` and exit status 1 before
any native launcher import, descriptor adoption, profile/credential read or
key/store acquisition. Static help and invalid-argument behavior are preserved.
The runtime policy is fixed source, not selected by argv, JSON or environment.

This is a compatibility gate for the recorded candidate profile. Matching
process metadata does not authenticate the Node binary, installed package
bytes or module resolution, and does not qualify native execution on any host.
All retained records of native runs used `24.x`.
The required CI job remains pinned to Node.js `24.19.0`. The repository-wide
`>=24` engine and other CLI modes keep their own contracts.
Installed dependency admission, the complete native application and Linux/G1/G2
acceptance remain OPEN; the four process combinations are not a support claim.

## Plain process context admission

The candidate uses the documented plain `node src/api-credit-cli.js ...`
process: no Node flags in `process.execArgv`, and `NODE_OPTIONS`, `NODE_PATH`
and `NODE_PRESERVE_SYMLINKS` unset. Empty strings and zero-like values are not
part of this fixed profile. Valid operational argv with another context produce
`API_CREDIT_OPERATOR_CONTEXT_REFUSED` and exit 1 before this entry imports a
native launcher or adopts a descriptor. The rule also applies to the three
keyless inspection modes. Help remains available; no environment value is
printed, parsed as a loader policy, changed or cleared by the gate.

[Node 24.19 CLI documentation](https://nodejs.org/download/release/v24.19.0/docs/api/cli.html#node_optionsoptions)
describes preloading through NODE_OPTIONS and additional export conditions
through Node flags. [CommonJS lookup](https://nodejs.org/download/release/v24.19.0/docs/api/modules.html#loading-from-the-global-folders)
can use NODE_PATH; [ES import resolution](https://nodejs.org/download/release/v24.19.0/docs/api/esm.html#no-node_path)
does not. The gate checks only the visible declared execution inputs. It cannot
undo code Node already preloaded, detect hidden loader state, authenticate its
process metadata or establish a closed installed namespace. Default search
paths, binary/package identity and native acceptance still need their own
qualification. Historical fixed-resolver records are not normal-install proof.

## RUN package source admission candidate

After the runtime/context gates, RUN enters the fixed
[package source admission](API_CREDIT_MODULE_ADMISSION.md) before importing the
operator launcher or adopting any FIFO. It eagerly checks the reviewed source
and package catalog, installs synchronous pass-through resolve/load guards,
and checks their sticky state again after launcher import and before calling
it. Known preflight refusal exits 1 as API_CREDIT_OPERATOR_PACKAGES_REFUSED;
uncertain admission/import exits 4 with a sanitized status. No package path,
source bytes or exception is printed. The keyless inspection modes keep
their SDK-free graph and do not require this RUN-only package catalog.

The catalog is source policy, not proof of an installed namespace. No installer,
cache fallback, old qualification resolver, bare-import override, transformation
or new authority is selected. The purchase test starts the command from the
cataloged files plus two optional addons that `npm ci` also installs. `ws` would
load them, so the command tells it not to. The catalog refuses native code.

## Bootstrap DATA

The exact top-level fields are `operatorBootstrapVersion: 2`,
`productProfileVersion: 2`, `paymentRequiredHeader`, `purchaseExpectationJson`, `publicCaPem`,
`configuration`, `spendingFile`, `spending` and `limits`. Use the repository
canonical JSON encoding without a trailing newline or duplicate properties.
The JSON depth/node and public-CA byte limits also apply. PEM framing is source
admission, not X.509 parsing or authentication of the selected provider.

The configuration uses the same funding, service, store, spending-file and
fixed-offer contracts as the existing product selector, with these differences:

- `fundingOptions` omits `keyPair`; `expectedAddress` and the fixed public key
  in `materialOptions` remain required.
- The two HTTPS transport records omit `ca`; the explicit `publicCaPem` bytes
  supply their separately owned trust copies.
- `serviceOptions` has `assetInfo` and `contextLimit` instead of an `official`
  callback. The application generates its exact fixed-offer validator.
- `spending` contains only `paymentId`. The launcher supplies a UTC day index
  from the clock; the existing durable spending rollback check still applies.
- The API-credit command limit must allow at least 106 commands. Its ceiling
  remains 128; custody and HTTPS starts must cover 100 distinct model calls
  and one replay. These are correctness prerequisites, not capacity results.

The complete keyless product/store/route/offer/spending grammar passes before
the credential pipe is read. The fixed SDK 1.0.5 constructor may then copy the
32 bytes and compare the actual public key/address with the previously admitted
identity. Source inspection does not qualify execution of that constructor,
installed package bytes, secret memory erasure or native signing.

The credential buffer is cleared after acquisition or refusal. Clearing known
buffers or observing a `clear()` return is not proof of memory erasure. Native
constructor failures with an unreturned partial owner remain unknown.

## Ownership and deadlines

One monotonic `--bootstrap-ms` budget (1 through 60000) spans public profile,
credential, key and session admission. Each stage receives a revocable guard.
The native binding rechecks it after SDK/module loading and at the actual
application admission boundary. Synchronous work cannot be cancelled by a
JavaScript timer; returning after the deadline does not authorize a new stage.

The existing key lease owns raw-key clearing and delegates an adopted key to
the original wallet owner. The command session owns successful command streams.
An opener owns selection trust-copy release once it is entered, including a
pending opener. The outer coordinator never clears an unreturned key, releases
a pending consumer's trust copies or raw-closes a transferred descriptor.
Late returned owners get one cached stop request; they cannot start commands
or upgrade an earlier UNKNOWN result. Known stops share one close budget.

The exit status is 0 for an observed clean command-host/owner result, 1 for a
clean pre-key bootstrap refusal, or 4 for unknown opening/outcome/close state.
When the funded purchased-grant application refuses a `handoff` because only
its expected original payment hash differs, the result pipe carries one
`INPUT_REFUSED` frame for that command ID with reason `PAYMENT_HASH_MISMATCH`.
The command session enters HELD after the frame and stops reading commands.
The terminal exit status remains 4. The frame records an input refusal before
the handoff custody read or grant query and carries authority `NONE`.
Results remain historical observations, not settlement or service-delivery
proof. Sanitized status goes to stderr, never to the command-result pipe after
ownership/close. The process uses `exitCode`, not forced process termination.
No automatic reopen, payment retry, re-signing, grant or request is generated.

Failed application opening preserves the budget owner when a wallet constructor
or native client opener was entered without returning its owner. The outer
layer revokes new admission and retains the physical budget file; it cannot
infer release from a rejected opener. Before native client entry, a returned
wallet must complete its cached void stop and fresh clean view before physical
file close. [Opening-failure custody](API_CREDIT_OPENING_FAILURE_CUSTODY.md)
describes the source/DATA contract; actual native failure/release remains OPEN.

## Qualification boundary

The DATA suite uses declared byte/method/clock/timer ports and the actual pure
admission/coordinator code. Native launcher/key/FD/session sources are checked
for syntax and import contracts only. No actual CLI launch, SDK construction,
SQLite, TLS, socket, signature, nonce search, prepare or payment is admitted.
Prior source-bound native observations are retained with their original scope.

G1 remains OPEN for installed dependency/runtime admission, native launch,
one funding/grant with 100 distinct requests and exact replay, normal/fresh
reopen and Linux. G2 still requires source-bound funding ACK loss, signer
response loss, stale-owner fencing and actual native release/controlled HELD.
G3 trust/DP and G4/G5 pilot/economic acceptance remain separate gates.

## Recorded history for one grant

`node src/api-credit-cli.js --recorded-history-fd 3 --output-fd 6 --bootstrap-ms 60000`

This keyless mode selects 1 to 100 distinct originals with one payment
checkpoint and one pair of stopped stores. See the [history envelope and
output contract](API_CREDIT_RECORDED_SERVICE_RESULTS.md#inspect-several-originals-for-one-grant).
It has been checked with memory streams. Native descriptor and physical
reopen acceptance remain open.

## Explicit recorded-result inspection candidate

`node src/api-credit-cli.js --recorded-result-fd 3 --output-fd 6 --bootstrap-ms 1000`

This source candidate accepts the same one-original recovery envelope and EOF
as `--inspect-fd`, using two distinct exclusive owned FIFO ends. Independently
retained original funding checkpoint bytes/pins and the existing service proof
are required. It opens only the existing backend and V6 no-dispatch payer. The
payer uses a read-only SQLite connection and preserves the existing owner epoch.
Reads are refused when the payer file changes or its rollback journal cannot
be verified as inactive. The command never selects a key pipe, wallet, signer,
nonce search, PREPARE, new payment or service transport. Existing `--inspect-fd`
output remains redacted.

Recorded-result inspection opens the service ledger through a read-only
SQLite connection. A change in file identity or the presence of a rollback
journal retires that connection. The inspection releases ownership only
after close returns void and the connection reports closed. If closure is
uncertain, the original handle stays held and the process refuses
reacquisition by path or file identity.

The new closed output includes a bounded backend cached result, if available.
`responseJson` is the exact already-recorded local response only when it also
matches the cache and original funding context. A backend-only cache leaves
`responseJson: null` and requires client reconciliation even when no dispatch
intent or uncertainty flag was retained by the payer. UNAUTHORIZED, absent or
unknown outcomes return no cache payload. No result clears a HELD/UNKNOWN
reservation, confirms delivery, renews authority or permits another dispatch.

The existing checkpoint is checked around the combined query; the V6 core also
compares original/funding/intent/response observations before and after it. The
payer's void close and fresh RELEASED view precede one backend close; any close
uncertainty withholds the result and retains unknown ownership. The result is
limited to 4096 bytes and is written only after store-owner close, within the
same operator startup budget. This is cooperative observation, not atomic
cross-store fencing, an OS deadline or a network sandbox.

DATA reconstruction and declared SQL/proof/epoch/channel ports do not establish
native proof verification, SQLite reopen, physical release or Linux acceptance.
The native entry remains unexecuted and G1/G2 acceptance remains OPEN.

## Same-core exact checkpoint reads

The recorded-result owner supplies independently retained serialized checkpoint
bytes to a module-branded V6 no-dispatch read. The same combined core checks
them before querying the backend and checks the identical checkpoint after it,
alongside its original/funding/intent/response fences. If the first local read
finds no request, the exact reader rechecks absence after validating the second
checkpoint. Both local reads must report absence before it returns that result.
A changed or unconfirmed read stops the inspection before any backend query.
The outer product owner uses the two checkpoint reads from that same query.
Legacy inspection without independent checkpoint bytes uses the existing
three-argument method on the frozen client facade. A copied, dispatch-enabled
or closed connection cannot revive
this exact-read capability. The DATA call-chain checkpoint read count drops
from four to two; native latency and I/O improvement are not established.
Output and ordered-close bounds stay unchanged.

The current payer source configures and rechecks EXCLUSIVE locking and starts
its write transaction before incrementing owner_epoch.
[SQLite documents](https://www.sqlite.org/pragma.html#pragma_locking_mode) that
acquired EXCLUSIVE-mode locks persist across transactions until the connection
releases them. This supports a conditional source argument, not an executed
contention, physical-release or restart proof. No new takeover, lease or
cleanup protocol is inferred from the epoch counter.

## Funding-only history candidate

`node src/api-credit-cli.js --funding-inspect-fd 3 --output-fd 6 --bootstrap-ms 1000`

The same runtime/plain-process and exclusive-pipe admission supports one existing
V6 funding record before a grant or service proof is known. Independent original
checkpoint bytes/pins are still mandatory. The V6 reader takes a read-only
snapshot and verifies connection closure before comparing the snapshot with
the independently retained original. It leaves the payer owner epoch unchanged.
No new funding/payment, grant or spending decision is made. See the complete
[funding inspection input/output and ownership contract](API_CREDIT_FUNDING_INSPECTION.md).
The native entry, SQLite snapshot, physical close and Linux acceptance remain
unexecuted.

## Returned client on failed opening

If opening fails after a native client returned but before a joined application
returned, the fixed returned-opening custody owner requests the client and
wallet stops independently once and revokes budget-file admission. Physical
file close additionally requires fresh clean views of both owners before and
after its one void close. A former clean client callback cannot justify close
when a later wallet completion observes that client HELD. Repeated claims join
the same owner; UNKNOWN cannot resume opening or retry a stop or file close.
A returned joined application still owns all of its stops. Unreturned borrowers
continue to use their separate conservative retained-file branch.

This describes source and declared DATA ports. Native client, wallet, SQLite
close, actual release and Linux acceptance remain unqualified.

## Original grant-query custody at product commit

The fixed native product now requires the existing canonical grant-query profile
as `originalGrantQueryProfile` beside the independent `expectedPins` in the
API-credit commit input. Its same spending owner retains and reads it back before
local payer commit; first submit checks it again. The selected four-table file
profile refuses older files without migration. No proof is generated by the
command. See [the custody contract](FUNDING_GRANT_QUERY_CUSTODY.md). This source
integration does not establish native persistence, ACK recovery or Linux acceptance.

The shared recovery coordinator now includes startup-timer retirement in one
absolute channel-close window. It requires void timer-cancel receipts and fresh
closed/time observations around cancellation and after the parent await.
Reentrant expiry, opaque handles and late results cannot publish or repair a
clean verdict. See the [channel-close contract](API_CREDIT_RECOVERY_CHANNEL_CLOSE.md).
This source/DATA change does not establish native FIFO, SQL, TLS or release
acceptance and does not expand history or payment authority.

## Recorded execution identity binding

The `--recorded-result-fd` query checks the selected payment and the original
request before exposing a cached result. The buyer compares the model version,
grant and request IDs, method, route, body digest, content type and cost ceiling
with both the ledger and the execution record. It recomputes the request
digest from the original, the recorded offer ID and version, and the charged
units. The request ID is checked separately. The charge must be a positive
safe integer within the original ceiling. Recovery never requests a new price.

A cached success requires a successful ledger request and a successful
execution with the `MAY_HAVE_STARTED` fence and no terminal or uncertainty
reason. Both records must agree on the request digest and charge. The
result must match the execution commitment. These checks also apply when
the buyer has no local response. A mismatch or incomplete execution record
withholds the result. The projection relies on the store to validate the
execution ID and generation. It cannot authenticate provider funding.

See [how to interpret the returned fields](API_CREDIT_RECORDED_SERVICE_RESULTS.md#reading-an-inspection-result)
and the [buyer projection](../src/api-credit-recorded-result-inspection.js).
The payer reader closes before the backend reader. The query grants no
authority to retry, charge, sign or dispatch.

[Eighteen new DATA controls](../qualification/recorded-execution-binding.actual-local-result.json) cover all eight original fields, the commitment/cost cross-link, malformed records and the actual read owner/coordinator output boundary. The reference fixture now uses the real pure execution-contract prepare/fence/complete functions over memory DATA. Its result commitment is a declared fixture value, not native SQL checksum proof. The 670 affected controls were rerun; 863 retain exact runtime-input matches. One changed package-reader parser check passed with 46 prior parser receipts reused.

Qualification used two serial successful tasks within the same 4 MiB quota, with four and six commands below the sixteen-command policy. A preceding failed 17/18-case group is retained: the test incorrectly expected exit 1 instead of the existing CLOSE_UNKNOWN / 4 contract. Only that test expectation changed before the complete new qualification; production runtime did not change after the failed run. The initial input-reference and oversized single-task preparation records are also retained.

Native execution remains disabled. These controls do not establish SDK/core/SQLite/HTTPS, proof authentication, a process restart, physical release, Linux support or full G0-G5 acceptance. The approved hosted 108-control profile and its 22 inputs remain separate and exclude the new local cases.

## Recorded response provenance

The normal product result boundary now reuses the existing retained-original and dispatch-intent byte contracts before returning either a first-call response or an exact replay. It validates the original record, reconstructs the intent from the response challenge/payment commitments, custody policy and current funding revision, and requires the same serialized intent. The response original and intent digests must match the corresponding retained bytes. Missing, changed, accessor or proxy binding data withholds output and leaves the product HELD.

The existing owned V6 reader already validates the complete stored observation. Its implementation, the original/intent byte contracts and native SQL are unchanged. This is an additional application output check, not independent provider authentication, durable persistence, a demonstrated native-store bypass or a new execution/dispatch/retry permission. A caller input conflict still leaves the unchanged valid original replay available; UNKNOWN never becomes permission to resend. Fresh requests continue through the same existing application.

[Twenty-two new DATA controls](../qualification/recorded-response-provenance.actual-local-result.json) use the actual product/lifecycle, pure original/intent contracts and reference ledger over declared memory history, file, funding and native-child ports. The history fixture now supplies the existing full 23-field response-observation shape and its declared checksum. The 1,193 affected controls were rerun, including the existing 100-distinct-call/reference-grant/exact-replay cases; 358 controls retain exact runtime-input matches. The checksum and reference ledger are not authenticated provider or native durability evidence.

Qualification used three serialized successful tasks with 4, 9 and 16 commands under the unchanged 4 MiB quota and sixteen-command policy. One package-reader parser check passed; 46 exact parser receipts were retained. Earlier failed tasks and their actual command origins remain separate historical records. Native execution remains disabled. Linux/native 100-call, restart, physical release and G0-G5 acceptance remain OPEN. The unchanged hosted 108-control profile and its 22 inputs exclude these new local cases.

## Operator command byte budgets

Before reading credentials, the fixed buyer checks the limits for four
funding commands, 100 distinct service requests, one exact replay and close.
That is 106 commands and 105 replies. Totals count each framing LF. The
line limit excludes LF. Close has no reply.

The [bootstrap](../src/api-credit-operator-bootstrap.js) counts the selected
challenge four times on input. Prepare carries it, the committed query
contains it in the checkpoint and handoff contains it twice. The prepare
reply carries the challenge separately and inside the checkpoint.
Prepare, commit and a successful funding submission each include the
same 64-character `transactionHash`. The three fields add 255 bytes to
the minimum output budget. The Linux request planner reserves the same
four funding exchanges before returning its service plan.

The selected budget counts the funding URL in commit and handoff.
Commit also carries the original funding identity, lookup query and
transport inside an escaped JSON string. The calculation includes the
padded base64 length of the selected CA once. It uses a one-byte lookup
request ID and counts 43 characters for the public key and 86 for the
signature. These unpadded base64url values add 129 bytes to the JSON.
Only the HTTP header needs the extra encoding of the entire proof.
The command session receives numeric sizes and adds the query overhead
once to the checkpoint estimate before preparation. Longer IDs, actual
transaction bytes and pins can still require more space.

The fixed product requires at least 2 ms in the service deadline before
credential acquisition. The lookup needs at least 1 ms for its request
(including the handshake) and 1 ms for close. At commit, the buyer
checks the actual request and close budgets against the same deadline.
This minimum establishes that a configuration can fit. It gives no
assurance that a request can finish in that time.

The fixed buyer compares the prepared hash with the transaction and
candidate pins. It still requires independent pins at commit. The
checkpoint restored with those pins must identify the same transaction
before the buyer retains a grant query. If local readback omits or
changes the hash after retention, the buyer holds the original and
refuses submission. The commit reply keeps `publication` at
`NOT_PERFORMED`.

Each service input includes the escaped original request, the selected
URL, a 70-character purchased grant ID and the authorization header.
The calculation uses the unpadded base64url widths of the 32-byte public
key and 64-byte signature and then counts the encoded proof object. It
creates no key, signature or proof. The two ID namespaces each allow only
62 one-byte IDs. At least 38 service request IDs and 44 command IDs need
another byte. Replay reuses its request ID and consumes a new command ID.

For `execution-receipt-unit-v1`, each of the 101 service replies carries
a 71-byte receipt in the result and in the embedded response. Compared
with the generic one-byte result code, this requires 14,140 extra output
bytes. The buyer selects this rule from the validated purchase. Other
cost policies keep the generic result-code bound.

The initial check omits unknown payment bytes and pin values. On
receiving `prepare`, the [command session](../src/buyer-original-funding-command-session.js)
can also count the original request and context, the resource and
accepted requirement, and the fixed widths of four hashes and a signature.
It includes base64 expansion and the checkpoint's JSON escaping in
the prepared reply, commit query and handoff. The calculation uses
field widths without generating a transaction or validating a proof.
A shortfall stops the session before the preparation callback or a
spending reservation. Credentials may already have been read.

Before calling `commitOriginalFunding`, the buyer knows the full
checkpoint size and has received the independent pins and grant query.
It checks that the commit reply and the rest of the purchase can still
fit, including a future funding command with the same pins. A shortfall
here leaves the session HELD before query retention or local commit.
The preceding reply and any existing spending reservation remain in place.

Before calling `submitOriginalFunding`, the session checks again with
the actual submission ID. Both checks count input through the current
command, replies already written and any inspections. Bytes buffered
for later commands are counted only when consumed. The buyer reserves
room for the BOUND reply including its transaction hash, handoff with
the escaped checkpoint and independent pins, 100 requests, replay and
close. Only numeric sizes pass from the operator to the session. The
generic command and recovery modes keep their own limits.

If capacity runs short at submission, the session stops before sending
and stays HELD. It keeps the last reply and does not undo the
local commit, free the spending reservation or retry. A successful check
still gives only a lower bound. Longer IDs and higher cost ceilings can
increase the totals. Check the [full channel plan](linux-acceptance/requests.md#size-the-full-buyer-channel-before-collecting-service-proofs)
when the four exchanges are available.

After a BOUND reply, the buyer checks the actual handoff command before
using the single grant lookup. The handoff ID and any intervening
inspections can consume capacity reserved for the 100 requests, replay
and close. A shortfall leaves the session HELD with the last completed
reply. The recorded spend stands. The buyer neither queries the grant
nor requests another funding operation.

Before each service submission or replay, the session checks the next
successful recorded reply against the line and remaining output limits.
It uses the actual command, grant and request IDs and counts all previous
replies, including inspections after handoff. The final LF counts toward
total output only. Issued receipts have a fixed width. Other policies use
a one-byte result-code minimum, so a longer code can still overflow.

If the reply cannot fit, the session stays HELD before calling the service
or reading history. It retains the previous reply and its write status.
Earlier debits stand. Capacity alone cannot guarantee a successful write
or confirm delivery.

### Sending 100 requests in one operator session

Allow more than 1,000 ms before the offer expires, plus time for funding,
grant lookup, service calls and scheduling. The [fixed buyer](API_CREDIT_FIXED_PRODUCT_PROFILE.md#buyer-funding-deadline)
refuses new funding with 1,000 ms or less remaining. Passing this check
does not guarantee completion.

The fixed buyer uses the [provider's limits](../src/service-credit-http.js)
of 64 starts per 1,000 ms. It keeps the completion times of the last 64
new dispatches. Before admitting another possible submission it waits
until the oldest completion is at least one window old. A reply follows
its provider start, so this also covers variable response times. A caller
that pauses for 1,050 ms after reply 50 can finish the next 50 without
another pause from the buyer.

Repeated requests in the session and explicit history reads skip the
wait. A first submission may still wait before discovering an existing
record. Such a record consumes no new slot. Closing the session cancels
a pending wait before command admission. An embedded caller can
[identify the cancelled submission](API_CREDIT_RECORDED_SERVICE_RESULTS.md#recover-after-closing-during-a-service-wait)
after the client and channel confirm closure. If the first alarm wakes
up to 5 ms early and the monotonic clock advanced, one cancellable timer
covers the remaining interval. The session still requires the full
1,000 ms before admission. A larger gap, another early alarm or an
unreliable clock stops new submissions and preserves the previous reply.
No wait extends the grant lifetime or starts a retry. After a history miss the
[buyer checks the purchase deadline](API_CREDIT_FIXED_PRODUCT_PROFILE.md#service-deadline-and-recorded-results)
before entering the submission callback.

The [live purchase readers](API_CREDIT_FIXED_PRODUCT_PROFILE.md#multiple-readers-of-a-live-purchase)
also track completions across direct calls, including calls through
another view of the same buyer. The session checks its own window
before admitting the command. Elapsed time counts for both checks.
Other applications can still use the same provider window. The provider
retains its own admission checks.
Generic command sessions keep their existing timing.

### Repeating a service request in one operator session

After a fixed operator observes a recorded result for a grant and request
ID, a new command ID cannot send that request back to the submission
method. Both a repeated `submitService` and an explicit `replayService` call
the history reader. The reply keeps the caller's command ID and operation
and must report `replayed: true` and `newDispatchRequested: false`.

For the same grant and request ID, the session compares a digest of the
entire command input before calling the reader. Keep the authorization
header byte for byte, as required by [stopped history recovery](API_CREDIT_RECORDED_SERVICE_RESULTS.md#prepare-recovery-after-the-buyer-stops).
A changed input stops the session before a lookup or a new output write.
The last confirmed reply remains available. A match still requires a
fresh history read and the same validated response. An unavailable reader,
missing record, inconsistent reply or void callback stops the session.

The index contains only digests and is bounded by the command limit.
It cannot answer a read, replace the payer store or establish provider
delivery. A new session still relies on the retained history. Generic
command sessions keep their existing behavior.

The [current memory checks](../qualification/operator-command-byte-budget.behavior.mjs)
exercise both sides of the limits, including an issued output shortfall
of one byte before credential acquisition. The 106-command reference
session uses the entire input and output budgets. It checks one grant
lookup, 100 distinct charged requests and an exact replay with no extra
execution. The proof fields contain invalid text of the projected sizes.
These memory checks establish no native acceptance.

### Earlier qualification

[Eighteen new DATA controls](../qualification/operator-command-byte-budget.actual-local-result.json) include one-below/exact budget boundaries and the actual operator coordinator forwarding a 106-command selection into the actual channel/session/product with declared memory credentials, funding, grants, history, file and native-child ports. That reference scenario returns 100 distinct results and one replay under one declared funding/grant with 100 debits/executions. It is not SDK/core/SQLite/HTTPS, cryptographic key/proof, Linux, persistence, physical-release or native 100-call acceptance. Five hundred affected controls were rerun and 1,073 exact controls retained. One changed package-reader parser check passed with 46 prior receipts retained. All four local commands fit one CLOSED/SUCCESS 4 MiB task under the unchanged sixteen-command policy. The separate hosted 108-control profile and its 22 inputs exclude these new local cases. G0-G5 remain OPEN; native execution remains disabled.

## Fixed purchase terms before credentials

RUN requires `operatorBootstrapVersion: 2`, `productProfileVersion: 2` and canonical `purchaseExpectationJson` from the [fixed-product contract](API_CREDIT_FIXED_PRODUCT_PROFILE.md#explicit-purchase-expectation). Existing outer-JSON, CA, storage, identity, spending, transport and byte limits remain. Mismatched terms reach BOOTSTRAP_REFUSED before reading the credential channel or creating key/session owners. Later binding reuses the captured string, even if the caller object changed. There is no implicit selection, migration, clock or term default.

[Twenty-eight new DATA controls](../qualification/fixed-purchase-expectation.actual-local-result.json) cover the independent public vector, terms/identity/authority/chain/price drift, canonical/version/byte bounds and actual product/bootstrap/coordinator admission with declared memory ports. The 1,229 affected controls were rerun, including the existing 100-distinct-call/reference-grant/exact-replay scenario. Another 388 retain exact runtime-input matches: 1,645 distinct DATA controls, not a full historical/native suite. Thirty DATA and two parser commands used four serialized CLOSED/SUCCESS 4 MiB tasks with 9/1/11/11 commands under the unchanged sixteen-command limit. Both source catalogs are checked: buyer graph170/catalog573, provider graph101/catalog504, with 404 package rows each and nine/four unchanged bare edges. Earlier failure records retain their actual task origins.

No native application, installed SDK/core package, SQLite, socket/TLS/FIFO, key/proof/signature, nonce search, application child, real PREPARE/payment or restart ran. Installed namespace/hooks remain unqualified. The separate hosted 108-control profile and its 22 inputs exclude the new local cases. G0-G5, Linux, native persistence, native 100-call and physical release remain OPEN.

## Same-process purchased-grant lookup

The version-two fixed product keeps prepare, commit, submitFunding, handoff, metered calls and exact replay. Handoff now includes one original-funding grant lookup using the ready profile retained at commit. There is no extra command, proof creation, acknowledgement-derived grant guess or automatic funding resend. Query CA and request-plus-close limits must fit the captured service profile before funding; the purchase holder must match the payer before key acquisition. Only exact purchased-grant history after observed query-owner close reaches the existing handoff. Current service authorization remains separate.

[Thirty-eight new DATA controls](../qualification/purchased-grant-handoff.actual-local-result.json) compose the actual product/custody/query-owner/command controllers over declared memory ports. The 106-command reference case has one declared funding, one mock grant, one original lookup, 100 distinct requests/results and exact replay with no second debit/execution. The 1,161 affected controls passed and 484 retain exact runtime-input matches: 1,683 distinct source-bound DATA controls. This is not a full historical or native suite. Twenty-eight successful DATA and two parser commands used five serialized CLOSED/SUCCESS 4 MiB tasks (7/3/1/9/10 commands) under the unchanged sixteen-command limit. Two earlier failed one-command tasks remain UNKNOWN/FAILURE: the fixture first required object-reference identity for a detached normalized query; a later test confused a returned invalid receipt with an unknown borrower. Only test sources changed after those attempts; an additional throwing-borrower case was added. Their raw records and source versions are preserved and their groups are not reused as passing qualification.

No native application, SDK/core package, SQLite, socket/TLS/FIFO, key/proof/signature, nonce search, real PREPARE/payment or restart ran. Fixture cleanup concerns declared memory objects only; controller close assertions do not establish native cleanup. Buyer graph171/catalog574 and unchanged provider graph101/catalog504 are checked as source policy; 404 package rows per catalog and nine/four bare edges remain unchanged. The separate hosted 108-control profile and its 22 inputs exclude these new local cases. Native/Linux, persistence, physical release and G0-G5 remain OPEN.

## Independently purchased stored-grant recovery

The existing `--funding-grant-query-fd` mode now has an explicit version-three envelope carrying independent purchase JSON and the retained original checkpoint/pins. It compares these before file opening, then requires the independently pinned full stored ready profile and the same purchased identity. One known file closes before one original lookup. Only a closed lookup with matching purchased units/absolute expiry reaches the existing history output. Generic ready v1/stored v2, the RUN product and its command grammar remain unchanged.

[Thirty-seven new DATA controls](../qualification/purchased-grant-recovery.actual-local-result.json) use the actual purchase/original codecs, stored-file protocol, query owner and existing coordinator over declared memory ports. They cover independent terms/original drift, row offer drift, owner reentry, query/close uncertainty, expired/revoked/absent history, retained balances and redaction. The 1,209 affected controls passed; 474 retain exact source/runtime matches, for 1,720 distinct DATA controls. Twenty-eight DATA and two parser commands used five serialized CLOSED/SUCCESS 4 MiB tasks with 3/5/1/9/12 commands. The sixteen-command limit, one-MiB stderr cap, ten-GiB free-space floor and all sibling reservations remain unchanged. Current failures/skips/cancellations are zero; earlier failed task records keep their actual source and task origins.

The declared history remains unauthenticated. Expired/revoked records do not restore current grant authority; absence cannot trigger another payment. Delivery liability remains NOT_QUERIED, the spending reservation UNCHANGED and all payment/signing/service/activation flags false. No new database table, signer/proof, dispatch, payout or retry exists. Buyer graph172/catalog575 and unchanged provider101/catalog504 are checked as source policy; 404 package rows per catalog and nine/four bare edges remain unchanged. The approved hosted 108-control profile and its 22 inputs remain separate and exclude these new local cases. No SDK/core package, SQLite, socket/TLS/FIFO, key/proof/signature, nonce search, actual PREPARE/payment, process restart or native application ran. Memory protocol observations do not establish physical release or Linux/G0-G5 acceptance.

## Original funding expiry during verification

The source candidate now closes the timing gap between eligible activation preparation and completion of original funding verification. In the fixed provider composition, expiry during that await returns the same verified/no-new-grant receipt before store activation, after exact original binding. It preserves the original settlement identity, expiry and reconciliation requirement. Legacy default activation rejection remains available. Failed or unknown store entry is never downgraded into this known result; it remains HELD with no automatic retry.

[31 new and 1,381 affected DATA controls passed](../qualification/verification-expiry.actual-local-result.json) using the actual activation class, in-memory model and activation owner with declared memory ports. Another 339 controls retain exact source/runtime matches, for 1,751 distinct DATA controls. Thirty-five DATA and four parser commands used six serialized CLOSED/SUCCESS 4 MiB tasks, with 3/6/1/9/10/10 commands. Forty-four existing parser proofs were retained; 48 current files now have parser proofs. The sixteen-command task limit, stderr cap, ten-GiB free-space floor and all sibling reservations remain unchanged. Earlier failures retain their actual source/task origins.

Both complete catalogs are source-checked: buyer graph173/catalog576 and provider102/catalog505, with the same 404 package rows per catalog and nine/four bare edges. The approved hosted 108-control profile and its 22 inputs remain unchanged and exclude the new local cases. No installed SDK/core package, application SQLite, socket/TLS/FIFO, key/proof/signature, nonce search, actual PREPARE/payment, process reopening or native application ran. Memory DATA and parser evidence do not establish real funding authentication, durable liability, Linux acceptance, physical release or G0-G5 completion.

## Same buyer operator on interruption

The [same-run stop controller](BUYER_OPERATOR_STOP.md) connects the fixed source launcher to SIGINT/SIGTERM before descriptor adoption. Repeated requests do not open another run or repeat known stops. Entered work remains CLOSE_UNKNOWN; late host/opening receipts cannot repair it or authorize payment/service retry. The existing immediate coordinator entry, CLI grammar, output schema and budgets remain. Native signal/FIFO/SDK behavior has not been executed.

[22 new and 546 affected DATA controls passed](../qualification/buyer-operator-stop.actual-local-result.json); 1,347 retain exact source/runtime matches, for 1,915 source-bound application controls. Two parser checks passed and 49 current application source files have parser proofs. Four successful 4 MiB tasks used two, one, two and two commands. The current profile reference plan was checked separately with zero application-source reads. Native/Linux, physical release and G0-G5 acceptance remain OPEN.

## Immediate command admission fencing

The [same-run stop controller](BUYER_OPERATOR_STOP.md) now synchronously revokes the accepted command session before yielding to a queued command. Finally joins its cached close and the remaining original observation window. Clock refusal cannot skip known stops; an exhausted window is not rearmed. Interrupted work stays CLOSE_UNKNOWN.

[13 new and 568 affected DATA controls passed; 1,347 retain exact source/runtime bindings, for 1,928 source-bound application controls. One parser command passed; 49 current application sources have parser proofs. The unchanged approved hosted selection remains 108 controls and excludes the new local cases. Native/Linux, physical release and G0-G5 acceptance remain OPEN.](../qualification/buyer-stop-command-admission.actual-local-result.json) The separate baseline observation and failed first candidate remain recorded in the proof and failure inventories.
