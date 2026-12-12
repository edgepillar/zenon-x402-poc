# Linux API-credit CLI acceptance harness: unexecuted source candidate

`qualification/api-credit-linux-acceptance.py` drives the existing documented
`src/api-credit-cli.js` and `src/issued-provider-cli.js` through inherited POSIX FIFO descriptors. It does
not introduce another buyer, payment, credential loader or provider product.
The harness has not been executed. Native execution remains disabled by the
current user decision. Do not interpret its DATA preflight results as Linux,
SDK/core, SQLite, HTTPS, signer, restart or release qualification.

The explicit version-nine manifest retains the fixed provider journal, start,
ACTIVATE and close sequence, the three selected service authorization
negatives and one pre-credential public-offer refusal attempt to the G1 one-funding/100-request
scenario, persisted provider-ledger, payer spending-budget and retained signer observations,
and the normal fresh-process original-result read. Full G1 additionally
requires the actual accepted native run, changed-offer/different-payment and concurrency evidence. G2 still requires
its specified interruption cutpoints, signer loss,
stale-owner and physical release or controlled HELD observations. Both gates
remain OPEN; a `PUBLIC_OFFER_REFUSAL_PROVIDER_NEGATIVES_LEDGER_INTAKE_PAYER_SPENDING_AND_SIGNER_OBSERVATIONS_MATCHED` report is insufficient
to close them by itself.

## Exact scenario

An independently reviewed synthetic fixture supplies all bytes before launch:

1. A canonical, keyless non-DP V3 loopback operator bootstrap and an existing 32-byte
   synthetic credential in a separate private file.
2. Exactly 106 command frames: prepare, commit with the ready original-grant
   query, submit funding, original handoff, 100 different service request IDs,
   an exact replay of the first request, and close.
   Each service request is a bodyless POST with no Content-Type or
   Transfer-Encoding and with Content-Length either omitted or set to zero.
3. Exactly 105 expected reply frames. The first four match in full. Each
   service reply has two copies of one receipt template, in the result code
   and in its JSON body. The buyer sends the terminal close after reply 105
   and waits for the clean close marker, EOF and zero exit.
4. A canonical keyless recorded-result inspection profile for the same original
   checkpoint, independently retained pins, payer file, grant, request and proof.
5. The expected historical response, including its no-authority fields.
   Both copies of its receipt template must match the verified first receipt.
6. The explicit backend-ledger profile, matching the recovery database/limits
   and stating one expected unit per request. No unit-price default is inferred.
7. An independently selected canonical signer-inspection V3 profile, requiring
   `GRANT_RECOVERY_V1`, an explicit uncertainty-age maximum, the same existing
   spending-file owner/policy/root/device/limits and original payment/digest/URL.
8. A canonical provider V3 FRESH profile selecting JOURNAL_ONLY, the same
   purchase offer/selection/terms, execution-receipt product and provider ledger
   database/root/limits used by both historical probes. Provider HTTPS is bound
   to the exact selected `127.0.0.1` origin; its independently selected RPC URL
   is restricted to `ws://127.0.0.1/` with an optional explicit port.
9. An explicit new-journal profile for that same provider journal and selected
   device. Initialization is a separate fixed CLI mode; no existing directory
   is adopted, reset or removed.
10. Exactly one preselected ACTIVATE command, with ID `acceptance-activate`,
    the observer filename for the original payment hash and an independently
    retained record key. The actual provider validates that pair against its
    retained original before opening the observer; DATA preflight does not
    authenticate the record key, grant, chain or authority record.
11. An existing provider TLS key/certificate frame in its own private binary
    file. The harness generates no key, certificate, proof or signature.
12. The closed selected negative profile described below. It changes existing
    proof-bound DATA without generating a cryptographic signature.
13. A canonical `offerRefusalProfile` with `offerRefusalVersion: 1` and one
    explicit different positive safe-integer `offerVersion`.
14. A pinned `observerPreparation` fixture with at most four retained
    synthetic observations and an independently signed attestation for the
    same original. The preflight verifies its public attestation before
    funding, using the selected authority and purchase terms.

The pure preflight uses the real non-DP bootstrap, command, service-wire,
ready-query, original-checkpoint and recorded-result codecs before any TLS
material or buyer credential is read. Using the verified attestation and the
same activation rules over a disposable in-memory ledger, it checks the
expected grant ID and looks up that grant by the exact original funding
identity. It verifies the separate original-grant query proof and the 100
distinct service proofs with the product verifier. Replay and recovery reuse
the first proof. The preflight generates no proof, signature or payment and
never adopts actual prepare output as an independent pin. The product performs
its own checks at execution time.

The fixture must fit the provider's configured header and control channel
limits. Preflight projects the 100 successful executions in memory and checks
the ledger and physical envelope byte limits using full-width execution clocks
and revision. The projection checks the selected successful workload and
does not measure SQLite allocations or establish runtime capacity.

After pure preflight, the parent first runs the selected public-offer refusal
attempt described below. Its specific marker, exit and EOF barrier must match
before the parent runs the existing fixed journal initializer
with inherited profile/output FIFOs. The exact INITIALIZED response, EOF, zero
exit and existing clean CLI marker must match before provider startup. The
provider RUN child receives only its fixed profile/TLS/control/output
descriptors. Its exact START/LISTENING response must precede the first buyer
credential read or buyer process launch.

The first buyer application process receives only the fixed RUN arguments. The
parent waits for each complete exact predeclared reply before sending the next
command. A mismatch, refusal, unknown result, extra output, broken frame or
deadline ends advancement. No later command or automatic recovery is sent.

The preflight reports the selected purchase expiry and initial-attestation
window. Before journal initialization, before reading the buyer credential,
and at each write of the funding-submit frame, the parent checks that the
window is still open and that its monotonic deadline leaves the configured
funding observation budget. If a check fails after a partial write, the
private process report records the number of bytes sent and keeps the
attempt UNKNOWN.

After matching the third buyer reply (the original funding BOUND response),
the parent pauses before handoff. A fixed prep process opens the observer
provisioned for that original, applies the selected observations, and commits
the attestation only if the prepared request equals the independently pinned
request. The observer must close and the prep process must return the exact
READY report, complete EOF and zero exit before the parent sends the single
preselected ACTIVATE. Only the same provider's matching ADMITTED reply allows
handoff and the 100 requests plus exact replay. The parent drains bounded
provider output while preparation runs. A refusal or uncertainty withholds
ACTIVATE and handoff without retry, replacement or a repeated preparation.

After the buyer's complete clean exit, the fixed negative probe must match all
three selected authorization refusals and known client-close observations while
the same provider remains live. The parent then sends exactly one explicit
CLOSE command to that provider. Its exact CLOSED response, EOF, zero exit and
existing clean provider marker must all match before either ledger probe can
open the provider file. An activation/start/close ambiguity prevents later
stages. Parent endpoint closure does not establish physical release.

Only a zero exit, complete matching output, EOF and the existing clean CLI
status allow the first fixed provider-ledger probe. That separate process
opens the existing service ledger through `ServiceCreditSqliteStore.openExistingReadOnly`.
Its `getDurableLedgerSnapshot` method reads both histories in one deferred
SQLite transaction and projects them from the same revision. One original
grant, 100 distinct successful request/execution
cross-links, exact response commitments and purchased/consumed/held/remaining
units must match the same independent purchase and original command transcript.
The provider ledger re-derives each receipt from the durable execution ID
after validating its link to the original request. The ordered digest must
match the 100 distinct receipts from the buyer transcript. The exact replay
and the fresh keyless result both reuse the first verified receipt.

After service ledger closure, the same probe opens the selected stopped
provider intake read-only. Any SQLite sidecar or file generation change
refuses the observation. One transaction reads the original BOUND row and its
retained official outcome. Both are compared against the independently
selected buyer checkpoint, including the purchase requirements, payment
payload and transaction identity. The reader checks closure before returning.
If rollback or close is uncertain, the process holds the handle and refuses
another acquisition by path or file identity. The parent compares the two
complete observations across fresh-process recovery.

The probe next opens the stopped payer V6 store read-only. It projects the
retained original funding checkpoint, owner epoch and all original service
requests from one committed SQLite snapshot. The verifier requires exactly
the 100 selected request IDs, their original bytes and their exact result
codes. It publishes only the count, epoch and digests, after verified reader
closure. Changed, foreign or incomplete originals withhold the observation.

The probe subsequently opens the existing payer spending file using the
actual four-table grant-recovery owner used by the product. It derives the
OPEN_EXISTING profile from the independently declared CREATE_NEW selection:
the same account, policy, store/owner identity, epoch one, device, private root
and file limits are retained. It never adopts metadata from a database,
transfers ownership, creates a missing file or falls back to a signer-only
schema. The actual opener also validates its retained signer/grant-query rows;
the probe has no signing, record-retention or grant-query-write operation.

Four current-owner guards bracket two complete spending loads and one retained
signer read through the actual same-owned signer/age protocol. Both spending strings
must be identical and pass the actual spending-history decoder and journal
arithmetic. Exactly one SPENT row must bind the same payment ID, accepted
network/asset/recipient/amount and preparation digest used by the real spending
wrapper. That digest uses the existing codec's captured JSON bytes; the
unrelated sorted snapshot encoding must not replace it. RESERVED, UNKNOWN,
missing, foreign, extra or changed originals fail the clean scenario. Money
exposure and provider service units are separate observations.

The selected signer record must contain SIGNED_DATA for that same original.
Its transaction hash, complete serialized checkpoint and all independent pins
must equal the independently selected handoff checkpoint and commit pins. No byte or expectation is learned from actual child output or the database. An intent-only, missing,
foreign or different signed original cannot qualify the clean scenario.

The actual V3 selector and signer/age owner perform the existing read, UTC-day,
current-owner, revoke and close protocol. A read-only facade records only its
two bounded journal loads and one read of the original grant query from the
same owner. After known close, the budget verifier checks those loads and
the grant-query reader matches the retained record against the commit frame's
exact payment, checkpoint and query pins. The report retains only a hash of the
query record. This observation reuses the same spending connection in the
existing probe. Throwing or opaque reads retain the original protocol's UNKNOWN
behavior without a forced close or another acquisition.

Budget arithmetic observes the stored day. The signer owner separately checks
its current UTC observations and selected uncertainty-age policy. The redacted
stable history digest excludes the current day, so a normal read across midnight
is not mistaken for changed history. No clock, expiry or age observation releases
a reservation, replaces an original, authorizes a signer or permits dispatch.
The provider owner must close before the payer owner opens; the two stores do
not share an atomic snapshot.

This normal retained-history observation is a prerequisite for G2 qualification,
not a SIGNER-RESPONSE-LOSS result. No signer-response-loss or interruption
cutpoint has been run, and no new signature is produced by either probe.

The next application process uses only `--recorded-result-fd`
and `--output-fd`; it receives no credential or service-command input. Its
same-original cached response must match the selected first response exactly.
Normal process exit is observed; no interruption or hardware durability claim
is made. A second fixed ledger-probe process must return the identical complete
provider-and-spending observation after recovery. An accepted native fixture,
externally managed synthetic RPC and release evidence remain prerequisites.

Before keyless recovery, the parent checks the complete selected ledger
observation, including canonical output, unit counts and the retained query
digest. At the boundaries of both ledger probes and the recovery process, it
compares metadata for the four existing payer, service, spending and intake
files. The comparison uses device, inode, owner, mode, link count, size and
change times. These samples bind the selected files at the observed boundaries.

The accompanying provider fixture is pure codec DATA with deliberately invalid
signature-shaped bytes, synthetic authority text and a declared CA. It is not
an accepted native fixture. The explicit non-DP V3 buyer bootstrap can select
the existing closed loopback HTTPS read session with the same CA and an explicit
unprivileged port. V2 keeps its public pinned-route policy. See [the V3 read
bootstrap](API_CREDIT_LOOPBACK_READ_BOOTSTRAP.md). The preflight states the selected
buyer read profile and never falls back to public reads. This source selection
does not establish OS/network isolation or native fixture acceptance. All routes
and native resources still require separate review before a future native run;
neither this preflight nor the Python source supplies a network sandbox.

The service ledger, funding intake and payer history each have their own
committed snapshot. Spending and signer observations remain separate. The source
adds no table, writer, grant activation or ledger migration. Store validation,
pure state/execution hydration, original identity, unit counters and result
commitments are checked. Matching records establish neither provider nor chain
authenticity. The SQLite close check precedes output. Native physical release
remains unqualified. A throwing or opaque read retains uncertainty without another
read/close attempt. Known bounded semantic conflicts may close once and still
withhold the result.

### Service response-loss recovery

The fixed ledger probe has a separately selected `--service-commit-loss`
mode. It binds the first declared original to one committed provider
execution, the configured execution generation and duration, and one consumed
unit. After the provider ledger reader closes, it derives the exact expected
credential-free recovery reply from the stored receipt. The reply exposes
the backend cache with `CLIENT_RECONCILIATION_REQUIRED` and
`responseJson: null`, and grants no dispatch authority.

The provider qualification adapter selects the original with the issued
route and its exact predeclared proof. Before withholding the successful
reply it verifies the committed ledger and the exact response bytes. Its
one stop receipt binds the selected command, the ledger revision and both
snapshot digests. The buyer loss exchange writes only the first five pinned
commands and accepts the exact terminal marker and exit after four replies.

Loss recovery requires that buyer stop, a closed provider, and a stop receipt
matching the reopened snapshot and result. It then uses the existing keyless
exchange and rechecks the provider snapshot and all selected file identities.
In-memory tests cover the clean and loss exchanges and the provider adapter.

The separate `--execute-service-commit-loss` invocation requires a V10
manifest with `scenario: "SERVICE_COMMIT_LOSS"` and pins for the loss
provider entry and downstream adapter. It supplies the predeclared
qualification selection on a dedicated input pipe. The provider checks the
exact profile on its normal descriptor, uses the ordinary module admission,
and borrows one committed snapshot from its existing store. Observer creation
and reopening use the same capacity within the observer store's own range.
Both loss entries delegate the native operator import to the cataloged
provider CLI so the active loader can verify the importing module.
The provider emits a receipt only after explicit operator close returns. The ordinary
V9 invocation retains the 100-request and authorization-refusal flow.
Both native invocations and full G2 acceptance remain `NOT_ESTABLISHED`.

### Funding acknowledgement loss before grant activation

The read-only funding acknowledgement-loss probe matches the provider
ledger against its exact startup revision with one offer, zero grants,
zero requests and zero executions. It requires one original BOUND intake
record with the first official outcome and zero follow-up observations.
The payer must retain the exact original at revision three with
`OUTCOME_UNKNOWN`, ambiguity latched and no retained service history.
One existing signer and spending owner must close after matching the
original checkpoint and grant-query record. The same single unresolved
reservation counts in both daily and total exposure.

The V11 source candidate selects `--execute-funding-ack-loss` and manifest
scenario `FUNDING_ACK_LOSS`. It pins the buyer's first three commands, the
prepare and commit replies, and the exact local `OUTCOME_UNKNOWN` funding
result for the submitted original. The provider receives a separate selection
containing the original payment, provider profile and cutpoint pins. It
matches the original funding request and reads one committed intake snapshot
from its owned store before withholding the `BOUND` reply.

The buyer must emit that local result, close the output channel and exit with
the exact unknown-close marker. The provider accepts
only close, then emits its stop receipt. The parent compares the receipt's
BOUND row digest and official record hash with a single stopped read-only
observation of the same files. The candidate stops before observer preparation,
grant activation or any service command. The same stopped probe reads the
existing settlement journal and verifies any retained record against the exact
original payment and untouched delivery state. An official settled outcome
requires a journaled inclusion meeting the original confirmation threshold.
An official pending outcome may have no journal entry. The parent checks the
journal state and initialization marker identities across the probe. Real
Linux funding acknowledgement-loss acceptance and full G2 acceptance remain
`NOT_ESTABLISHED`.

### Payment hash refusal before grant activation

The V12 source candidate selects `--execute-handoff-payment-hash-refusal`
with manifest scenario `HANDOFF_PAYMENT_HASH_REFUSAL`. It uses the original
prepare, commit and funding submit through the exact `BOUND` reply. The
fourth command changes only the first hex digit of the payment hash in the
handoff's expected binding. The fixture pins that command and the exact
correlated `INPUT_REFUSED` reply with reason `PAYMENT_HASH_MISMATCH`.
The buyer must close its output and exit 4 with the unknown-close marker.
The runner sends no activation, service command or replay.

After the provider accepts close and exits, the stopped read-only probe
checks the two original provider files. It requires the exact startup
ledger at revision two, with one offer and zero grants, requests or
executions, and one original BOUND intake record with zero follow-up
observations. The two stores are observed separately. The current checks
exercise preflight and simulated process transcripts. Native execution and
G1/G2 acceptance of this candidate remain `NOT_ESTABLISHED`.

### Clean acceptance with retained funding SPV

Manifest V13 selects `--execute-retained-funding-candidate` with scenario
`RETAINED_FUNDING_SPV`. It adds the `fundingSpv` fixture pin for
`funding-spv.json`, a private selection of at most 256 KiB. The file supplies
`selection`, `configuration` and the independently pinned
`commitmentMomentumHash`. Pin the [qualification entry](../qualification/funding-spv-local-observer-cli.mjs),
[local observer owner](../src/zenon/funding-spv-local-observer.js) and
[expectations builder](../src/zenon/funding-spv-commitment-expectations.js)
in `sourcePins`. Register the exact expectations file following the
[SPV contract](FUNDING_SPV_COMMITMENT_EXPECTATIONS.md).

The parent uses the original checkpoint and expected pins from the matched
COMMIT and HANDOFF commands. It compares the SPV commitment height and hash
and the original transaction hash with the provider attestation verified by
public preflight. The bounded SPV command also checks the selected commitment
in the pinned retained state. The parent requires a complete inclusion receipt
bound to the exact command input before it initializes the provider journal or
reads TLS material or the buyer credential. The same overall task deadline
and the original funding expiry apply.

The clean flow then selects the normal observer preparation, one grant,
100 original service requests, exact replay and keyless recovery. The private
report includes the SPV selection, input and observer preparation digests.
Content inclusion carries authority `NONE`. G3a trust qualification and
native Linux acceptance of this profile remain `NOT_ESTABLISHED`.

## Hosted recovery contract controls

The optional `run-recovery-contracts` job belongs to the integration
workflow. It selects the exact head of a same-repository pull request to
`main`. The job runs the payer V6, service ledger, funding intake and signer
spending inspection tests, the retained SPV tests and the Python exchange
suite. The Node suites run with SQLite disabled. The Python suite uses
declared process and descriptor ports.

The six suites run sequentially without dependency installation. Hosted
evidence requires the job to complete at the selected revision. These
controls establish the mocked contracts. Actual SQLite, provider HTTPS,
SPV observer execution and Linux product acceptance require their own runs.

## Future managed invocation

After separate native approval and source/dependency/runtime/resource review,
an owned task may invoke the following source candidate:

```sh
python3 -I -S -B qualification/api-credit-linux-acceptance.py \
  --execute-candidate "$SPV_TASK_SCRATCH/manifest.private.json"
```

No approved native invocation has occurred. The outer approved task-storage
launcher supplies `SPV_TASK_SCRATCH`, its lease, quota, mounted-volume identity,
global reservations, ten-GiB floor and foreground process-group supervision.
This harness neither creates/adopts a storage root nor supplies an OS sandbox.

The private manifest has exactly `version: 9`, `node`, `repository`,
`sourcePins`, `fixturePins`, `bootstrapMs` and `totalMs`. `node` has an absolute
path plus exact `bytes` and `sha256`; `repository` is the reviewed absolute
ordinary source tree. `sourcePins` lists unique relative `path`, `bytes` and
`sha256` rows, including this runner, both CLIs, their catalogs and admission
modules, the shared module source guard, and the service command codec. Pin
the fixed preflight, provider, ledger, spending, and signer contracts and
probes, the negative and offer-refusal modules, the observer preparation entry
and observation producer, and every source and package
row in both catalogs. The runner uses catalog rows from the bytes it just
verified. Before launching Node it also checks each catalog's path, byte
count and SHA-256 against its own CLI admission module. Each catalog must
include existing ancestor package scopes for its selected files, even
when another catalog already lists the same package scope. The manifest cannot
choose executable arguments, import conditions, a module or package resolver.
Declared pins establish byte equality, not operator identity or authenticity.

`fixturePins` binds the following fifteen fixed names in the owned scratch directory:

| Key | File | Maximum bytes |
| --- | --- | ---: |
| `runProfile` | `run-profile.json` | 262144 |
| `commands` | `run-commands.jsonl` | 2097152 |
| `runReplies` | `run-replies.jsonl` | 2097152 |
| `recoveryProfile` | `recovery-profile.json` | 65536 |
| `recoveryReply` | `recovery-reply.jsonl` | 4096 |
| `ledgerProfile` | `ledger-profile.json` | 65536 |
| `signerProfile` | `signer-profile.json` | 16384 |
| `providerProfile` | `provider-profile.json` | 262144 |
| `providerJournalProfile` | `provider-journal-profile.json` | 8192 |
| `providerActivation` | `provider-activation.json` | 1024 |
| `negativeProfile` | `negative-profile.json` | 8192 |
| `offerRefusalProfile` | `offer-refusal-profile.json` | 8192 |
| `providerTls` | `provider-tls.bin` | 131080 |
| `credential` | `credential.bin` | exactly 32 |
| `observerPreparation` | `observer-preparation.json` | 262144 |

The observer preparation fixture is canonical JSON plus LF with `version: 2`,
an `observations` array of `expectedRevision` and recorded `reply` pairs, and
an `attestation` containing the `observerRevision`, `outboxRevision`, public
`request` and signed `envelope`. The prepared request is never derived from
the running buyer's output.

Files must be private, owned regular files with one link and no symlink
ancestors. Every payer, spending, provider intake, observer, journal and recovery/backend path and allowed
root must remain beneath this task's own scratch; operator data directories
are refused. The four explicit FRESH database paths must be distinct and absent;
the journal directory must be absent and the selected private observer root
empty. Bootstrap is 1-60000 ms; one total deadline of 1-120000 ms spans
preflight, journal initialization, provider lifetime, observer preparation, both buyer application
processes, the one public-offer refusal attempt, the one fixed service-negative
probe and the two fixed ledger probes. The separately bounded provider
command/execution/start/close allowances do not renew this parent deadline.
Immediately before each ledger probe launch, the parent wraps the ten selected
text inputs with a remaining opening allowance in milliseconds. The negative
probe receives the eleven preflight texts and the same remaining-allowance form.
The fixed ledger probe
captures an observed local monotonic deadline before reading that envelope and
checks it before acquisition and subsequent admission. Neither allowance is a
preemptive timeout, a common-clock proof or an OS/process lifetime guarantee. No child
entry starts after an observed total-deadline expiry. The original product byte limits
remain unchanged. The operator must choose an adequate outer task quota for
all retained fixtures, source aliases, outputs and receipts before admission.

## Ownership, bounds and preserved failures

The parent uses anonymous `os.pipe()` FIFOs and passes only each child's
selected descriptor ends. Node's extra `spawn` stdio can be socket-backed;
those endpoints do not satisfy the existing CLI FIFO contract. No named-pipe
filesystem object, shell, credential in argv/environment or arbitrary command
is used. Application children have no Node flags or loader environment. Binary
and full selected source/package pins are rechecked before each application
entry. Binary hashing streams 64-KiB chunks without copying the runtime.

Each exact reply has its existing aggregate cap; unexpected stdout is refused
and application stderr is capped at 64 KiB. Preflight stdout/stderr are capped
at 8192/128 bytes. The observer prep and each ledger or service-negative probe have a 4096-byte output and 64-KiB stderr
cap. No full ledger snapshot or second database copy is written by the probe;
only bounded observations/digests are retained; raw signer/checkpoint bytes never enter probe stdout. Raw bounded observations and per-process outcomes are kept
under a newly created private `linux-cli-acceptance` directory. The first
offending bounded prefix remains evidence. No historical output is overwritten,
deleted, repackaged or reclassified, and no output or fixture is public by default.

Before launching a buyer, provider or bounded probe, the runner reserves
its private process report and output files. A collision stops before
launch. If a bounded probe closes its input early, the runner keeps reading
within the existing limits and records the observed exit and output EOF.
Incomplete input leaves the stage UNKNOWN even if the child exits with code zero.

The parent checks the same deadline at launch, after pipe readiness, and
after waiting for exit. It retains reply bytes already acquired before a
deadline refusal. A late reply leaves the next command unsent, and a late
zero exit is recorded as an observation with the stage still UNKNOWN.

No helper automatically kills or retries a process. A timeout does not establish
termination: the report retains the actual PID/exit/live observation. A still-live
child remains in the outer managed process group and keeps its task HELD; an
independently approved outer stop/recovery policy is required. Closing known
parent endpoints does not prove child, key, SQLite, socket or provider release.
There is no automatic second opener after UNKNOWN. Known Python buffers are
cleared where possible; complete secret erasure is not established.

The source candidate supplies no installer, TLS/key/proof generator, network
discovery, arbitrary provider command, real funding, SDK PREPARE, CI change or CI retry.
Its current qualification is the pure transcript/ledger/spending/signer preflight over declared
memory DATA plus parser checks. Runtime integration remains unexecuted.

## V6 selected service authorization negatives (unexecuted)

The version-six candidate requires the explicit non-DP V3 loopback buyer profile
and one additional independent `negative-profile.json` text input. The closed
profile has `negativeAcceptanceVersion: 1`, `foreignGrantId`, `changedRequestId`
and `changedMaxCostUnits`. The first must differ from the selected grant; the
second must differ from all 100 positive request IDs; the cost must be a different
positive integer no greater than 1,000,000. These are authorization-test inputs,
not new spending limits. The same provider must retain at least 109 selected
request and connection starts. The harness never raises either selected limit.

The existing 106-command buyer transcript is unchanged. Once that buyer has
closed with EOF and zero exit, the still-running provider receives exactly three
empty service POSTs in one additional fixed probe process. Each mutation starts
with the independently selected first positive request/proof: change only its
grant ID, request ID or cost ceiling in both the proof DATA and request metadata.
Keep the same public-key and signature strings. No signing, key generation,
funding request, second grant, new buyer credential or SQL opener is added to
this stage. No negative request is generated from an observed reply.

The probe uses the existing native HTTPS transport at the same selected
`127.0.0.1` provider origin and CA, on an unprivileged port. Each request gets one
fixed client owner, a single zero-argument `end()`, one connection/start allowance
and the existing selected deadline/handshake/close budgets bounded by the parent
allowance. The reply collector requires exactly HTTP 401, the existing
`ServiceCredit` authentication challenge, the private response-header policy and
`{"error":"unauthorized"}` bytes. It also requires complete response end and both
request/response close events. The known client must return from close with zero
tracked handles/timers and no unknown state before the next case. An error stops
the sequence; the token cannot retry, resume or create a fourth request.

The parent drains the same provider's control output while the probe runs. It
then requires the existing explicit provider CLOSE/EOF/zero-exit barrier. Both
ledger/intake/payer/spending/signer probes remain: one before fresh keyless recovery
and one afterward. The existing whole-original ledger verifier still requires
one grant, exactly 100 original successful requests/executions, 100 consumed
units, no held units and the original remaining balance. Thus these negatives
cannot be accepted merely because some HTTP error was returned. They add no
store connection, buyer command or spending/signing operation.

This covers intentionally altered authorization DATA and an unselected grant
reference. It does not establish interoperability with another valid holder or
grant, changed-offer rejection, different-payment rejection, concurrency,
interruption or physical release. Those acceptance requirements remain open.
The source-only controls cover the grant prediction, exact lookup and proof
selection using declared memory inputs. They leave actual fixture signature
verification, the Linux application processes, TLS, SDK/core and SQLite
unverified. Current native execution remains disabled. G0-G5 stay OPEN.

## V7 public-offer refusal before provider or credential (unexecuted)

The additional `offer-refusal-profile.json` supplies an explicit offer version
that differs from the same original purchase. The entire existing V6 selection
must pass first. The derived public RUN profile changes only
`purchaseExpectationJson.offer.offerVersion`; the challenge, configuration,
spending policy and all original/payment/command bytes stay unchanged. The
actual non-DP product decoder must refuse that DATA profile during preflight.
No expected profile, pin, version or marker is learned from a process response.

The parent then launches the same fixed buyer CLI RUN entry with four ordinary
FIFO ends and the mutated public profile. It immediately closes the empty key
and command writers, providing zero credential bytes and zero commands. The
result pipe and stdout must remain empty. Stderr must contain exactly the
`API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED` marker, optionally preceded by
the known Node SQLite warning. The child must exit 1 with complete EOF.
A generic BOOTSTRAP_REFUSED, PACKAGE/RUNTIME failure or CLOSE_UNKNOWN cannot pass.
The actual coordinator attributes that marker only to the decoder refusal with
no credential port, key factory or application opener entered and a clean known
input stop. Thus absence of a credential after an accepted profile is not an
offer-rejection observation. See [the result contract](API_CREDIT_PUBLIC_PROFILE_REFUSAL.md).

Only after that terminal barrier may the existing journal/provider/positive
buyer scenario start. It still uses the separately selected original profile
and its one credential. The successful 100 calls, exact replay, three service
proof mutations, provider close and both whole-original persisted probes remain
required. The service-negative child receives the same eleven V6 text inputs
and its own V6 selection digest; the new V7 digest cannot replace that binding.
There are three buyer CLI processes overall (refusal, positive RUN and keyless
history), one provider, one journal initializer, one preflight, one service
negative probe and two ledger probes. The same total deadline remains.

This is an additional fixed acceptance case, not a product retry or automatic
repair of an unknown operation. Native execution remains disabled. The marker
is sanitized observation DATA, not authentication or physical-release evidence.
The actual CLI/package namespace and Linux run remain unexecuted; full G1/G2,
different-payment handoff, concurrency and interruption requirements stay OPEN.
