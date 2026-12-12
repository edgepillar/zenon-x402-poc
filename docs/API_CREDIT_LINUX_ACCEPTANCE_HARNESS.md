# Linux API-credit CLI acceptance harness: unexecuted source candidate

`qualification/api-credit-linux-acceptance.py` drives the existing documented
`src/api-credit-cli.js` and `src/issued-provider-cli.js` through inherited POSIX FIFO descriptors. It does
not introduce another buyer, payment, credential loader or provider product.
The harness has not been executed. Native execution remains disabled by the
current user decision. Do not interpret its DATA preflight results as Linux,
SDK/core, SQLite, HTTPS, signer, restart or release qualification.

The candidate's version-seven preflight retains the fixed provider journal, start,
ACTIVATE and close sequence, the three selected service authorization
negatives and one pre-credential public-offer refusal attempt to the G1 one-funding/100-request
scenario, persisted provider ledger and original funding intake, payer spending budget, and retained signer observations,
and the normal fresh-process original-result read. Full G1 additionally
requires the actual accepted native run, changed-offer/different-payment and concurrency evidence. G2 still requires
its specified interruption cutpoints, signer loss,
stale-owner and physical release or controlled HELD observations. Both gates
remain OPEN; a `PUBLIC_OFFER_REFUSAL_PROVIDER_NEGATIVES_LEDGER_PAYER_SPENDING_AND_SIGNER_OBSERVATIONS_MATCHED` report is insufficient
to close them by itself.

## Exact scenario

An independently reviewed synthetic fixture supplies all bytes before launch:

1. A canonical, keyless non-DP V3 loopback operator bootstrap and an existing 32-byte
   synthetic credential in a separate private file.
2. Exactly 106 command frames: prepare, commit with the ready original-grant
   query, submit funding, original handoff, 100 different service request IDs,
   an exact replay of the first request, and close. The ready query and each
   distinct service request carry a previously signed synthetic capability proof.
3. Exactly 105 reply templates. Close consumes a command without an ACK.
   Each service reply and the keyless recovery reply use `sha256:` followed
   by 64 zeroes in the result code and its response body. Review and pin the
   templates before launch. The execution-receipt product uses the identifier
   of the completed execution, which includes its actual start time.
4. A canonical keyless recorded-result inspection profile for the same original
   checkpoint, independently retained pins, payer file, grant, request and proof.
5. The exact expected historical response, including its no-authority fields.
6. The explicit backend-ledger profile, matching the recovery database/limits
   and stating one expected unit per request. No unit-price default is inferred.
7. An independently selected canonical signer-inspection V3 profile, requiring
   `GRANT_RECOVERY_V1`, an explicit uncertainty-age maximum, the same existing
   spending-file owner/policy/root/device/limits and original payment/digest/URL.
8. A canonical provider V3 FRESH profile selecting JOURNAL_ONLY, the same
   purchase offer/selection/terms, execution-receipt product and provider ledger
   database/root/limits used by both historical probes. Provider HTTPS is bound
   to the exact selected `127.0.0.1` origin; its independently selected RPC URL
   is restricted to `ws://127.0.0.1/` with an optional explicit port. Preflight
   checks that the selected provider's ingress limits cover the explicit headers
   of the retained funding POST, the five-header original-grant query and the
   selected service calls, including the three negative probes. Full preflight
   builds the 100 successful request and execution records in memory
   to derive a minimum `maxStateBytes` for the selected store. It checks both
   the canonical ledger payload and the compound v2 envelope, using the widest
   valid encodings for execution clocks and the physical revision. This sizes
   the selected successful workload before funding. Observer preparation and
   provider activation project that setting into the observer store's own
   4 KiB to 1 MiB state range. The service ledger keeps its configured
   capacity. Filesystem capacity and native completion still require their
   own observations.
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
14. A pinned `observerPreparation` fixture with one to four retained synthetic
    observation replies, the full attestation request, and its already signed
    test envelope. Preflight matches the authority and request to the original
    purchase and verifies the envelope with the selected public key before
    provider startup or funding. It also derives the expected activation and
    grant identities in memory. The grant ID must match the handoff and every
    selected service request. The fixture contains no private key.

## Calculate the fixture observer and grant IDs

Before preparing the attestation request, calculate the observer identity from
the selected purchase, authority, and independently pinned original transaction.

```sh
node --no-experimental-sqlite qualification/api-credit-linux-acceptance-preflight.mjs \
  --predict-fixture-observer < fixture-observer-input.json
```

Use `version: 1`, the canonical JSON text fields `authorityRecord` and
`purchaseExpectationJson`, the exact `resourceUrl`, the original
`transactionHash` (64 lowercase hexadecimal characters), and the provider's
`observerCatchUp` object. The command builds the same initial observer state as
funding intake and returns its filename, record key, record ID, and target
binding digest with `authority: NONE`. These are DATA identities. The command
opens no database and reads or verifies no signature.

Before preparing the service proofs, calculate the grant ID from the selected
public purchase and unsigned attestation request on Node 24.

```sh
node --no-experimental-sqlite qualification/api-credit-linux-acceptance-preflight.mjs \
  --predict-fixture-grant < fixture-grant-input.json
```

The bounded input object contains `version: 1`, `authorityRecord` (canonical
JSON text), `purchaseExpectationJson` (canonical JSON text), `resourceUrl` and
the parsed attestation `request`. The command uses the product's activation
logic and a disposable memory ledger to derive `transactionId`, `activationId`
and `grantId` from the declared evidence.

Use `version: 2` and include the independent buyer's `originalFunding`
object to check the exact original payment before preparing any proofs. Use
the identity selected for the buyer's original-grant read, including its
transaction, chain, purchase, and commitment fields. The memory ledger must
resolve that identity to the predicted grant and activation. A match returns
`FIXTURE_ORIGINAL_FUNDING_MATCHED`; version 1 returns `FIXTURE_GRANT_PREDICTED`.
Both results carry `authority: NONE` and contain only fixture identities and
status metadata. The prediction uses no signature or private key.

Use the predicted grant ID in the independent handoff and service fixtures.
The full preflight requires the signed envelope and proofs, and the provider
must still validate the committed observer before admitting service.

## Process sequence

The full preflight uses the real non-DP bootstrap, command, service-wire,
ready-query, original-checkpoint and recorded-result codecs. Before either TLS
material or the buyer credential is read, it checks the supplied transcript and
verifies the original-grant query and 100 distinct service proofs with the
product verifier and the selected purchase's capability commitment. The read
proof uses its own original-funding request domain. Preflight reads the predicted
grant from the disposable in-memory ledger using the entire selected funding
identity. The result must match the predicted grant and activation. Replay and
recovery carry the exact proof of the first service request. The parent requires
the verified read and service proof totals before starting the provider. The
DATA transcript controls exercise the codecs with placeholder proofs. The full
preflight requires valid signatures supplied by the fixture and creates none.
It recomputes the observer record key, record ID, and target binding digest
from the selected purchase, authority, and original transaction. All three must
match the attestation request before funding can begin.

The buyer sends a bodyless HTTPS POST to the service route. The provider
accepts no Content-Type and either an absent Content-Length or the explicit
value `0`. The JSON content type belongs to the successful response.
Preflight budgets the explicit zero-length header as well as Host,
Connection and the original Authorization header.

The preflight runs the buyer's public handoff validator with the exact
original, then with only the independently supplied payment hash changed.
It requires acceptance and refusal respectively before returning
`EXACT_ACCEPTED_CHANGED_REFUSED_DATA`. The altered input stays in memory.
For an isolated payment-hash mismatch, the purchased-grant owner now lets
the command session emit a correlated `INPUT_REFUSED` frame with reason
`PAYMENT_HASH_MISMATCH` before the existing terminal hold. The frame records
refusal before the first handoff custody read or grant query. The session
stops after that frame. A separate native refusal observation remains
required, including the actual output and process result.
Preflight also pins the exact changed handoff command and expected refusal
frame. The parent reconstructs both from the reviewed transcript and requires
the two pins before the separate refusal scenario can advance.

After pure preflight, the parent first runs the selected public-offer refusal
attempt described below. Its specific marker, exit and EOF barrier must match
before the parent runs the existing fixed journal initializer
with inherited profile/output FIFOs. The exact INITIALIZED response, EOF, zero
exit and existing clean CLI marker must match before provider startup. The
provider RUN child receives only its fixed profile/TLS/control/output
descriptors. Before any launch, preflight checks that the provider control
channel can carry both ACTIVATE and CLOSE and all three expected replies,
including START. Stream totals include the terminating LF of each frame.
The provider's exact START/LISTENING response must precede the first buyer
credential read or buyer process launch.

Before starting any child, the native candidate checks the staged credential and
TLS file metadata. The files must exist, match their declared sizes, be
private regular files owned by the operator and have one link and no symlink
ancestors. This step opens neither file. The parent checks each file's digest
at its selected read barrier.

The first buyer application process receives only the fixed RUN arguments.
The parent compares the bytes of every reply and waits for the complete
frame before sending the next command. It checks the selected purchase expiry,
attestation validity, maximum initial age and future skew again after SPV
preparation and before reading the buyer credential. Before each write of the
funding submit frame, it samples the same bounds using the current wall clock.
At those same checkpoints the remaining monotonic time must exceed the
buyer's selected funding operation deadline. If either check fails, the parent
withholds all remaining submit bytes. The private process report records
which check failed, the selected budget, and how many bytes were written.
A partial frame stays UNKNOWN. The provider and observer clock checks still
apply after dispatch. The parent permits one
identical SHA-256 code in both receipt fields of a service reply. The replay must
carry the first request's original code. The parent records the observed
codes in command order for an independent check after provider shutdown.
A mismatch, refusal, unknown result, extra output, broken frame or deadline
ends advancement. No later command or automatic recovery is sent.

After matching the third buyer reply (the original funding BOUND response), the
parent pauses before sending handoff and drains the same provider's bounded
output and stderr. BOUND creates the observer in its initial state. A fixed
qualification process opens that exact existing observer with the independently
selected record key and confirmed transaction ID. It applies the selected
replies through the existing observation producer and requires the expected
observer and outbox revisions. Its complete prepared request must match the
request verified at preflight, including its evidence and commitments. The existing store verifies
and commits the pre-signed envelope using the current clock. The process must
close its connection, report READY, and exit cleanly before the parent sends
the single ACTIVATE command to the provider. The provider still performs its
own evidence verification before grant admission. Only its complete matching
ADMITTED response allows handoff and the 100 requests plus exact replay. A
missing or refused preparation ends progression. The stage performs no
RPC, signature generation, or issuance, and its synthetic input establishes
no active-rule, chain, or finality result.

After the buyer's complete clean exit, the fixed negative probe must match all
three selected authorization refusals and known client-close observations while
the same provider remains live. The parent then sends exactly one explicit
CLOSE command to that provider. Its exact CLOSED response, EOF, zero exit and
existing clean provider marker must all match before either ledger probe can
open the provider file. An activation/start/close ambiguity prevents later
stages. Parent endpoint closure does not establish physical release.

Only a zero exit, complete matching output, EOF and the existing clean CLI
status allow the first fixed provider-ledger probe. That separate process
uses `ServiceCreditSqliteStore.openExistingReadOnly` and `getDurableLedgerSnapshot`.
One deferred read transaction captures the provider ledger and execution
history from the same committed revision. The verifier checks that both
projections carry that revision. One original grant, 100 distinct successful
request/execution cross-links, exact response commitments and purchased/consumed/held/remaining
units must match the same independent purchase and original command transcript.
The verifier compares the persisted execution generation with the generation
derived from the selected provider ledger ID, policy and capacity. Every
execution must retain the provider's selected duration. It then derives the
receipt code from each hydrated execution identity and checks the cached body
and result commitment. The digest of the
ordered receipt codes must match the buyer transcript before a fresh recovery
process can start. No claimed request count is substituted for persisted
records.

The stopped provider-ledger reader releases its ownership only when close
returns void and the connection reports closed. An uncertain close keeps the
original connection and refuses reacquisition by path or file identity in the
same process. Repeating close reports the original failure without another
SQLite call. This also applies to the fresh-process recorded-result reader.

After the provider ledger connection closes, the same probe reads the existing
official funding intake in a deferred, read-only transaction. It requires one
BOUND record with a retained SETTLED outcome for the independently selected
transaction, resource, and offer/holder selection. It compares the canonical
issued requirements and the exact payment header bytes with the buyer
checkpoint. A sidecar, changed file generation, or failed close withholds the
observation. The stopped reader accepts a void close only after the SQLite
connection reports closed. If close is uncertain, the reader retains the
connection and refuses another reader or writer opening the same path or
file identity in that process. The probe emits only the matched identity
and history digests.

The same probe process then opens the existing payer spending file using the
actual four-table grant-recovery owner used by the product. It derives the
OPEN_EXISTING profile from the independently declared CREATE_NEW selection:
the same account, policy, store/owner identity, epoch one, device, private root
and file limits are retained. It never adopts metadata from a database,
transfers ownership, creates a missing file or falls back to a signer-only
schema. The actual opener also validates its retained signer/grant-query rows;
the probe has no signing, record-retention or grant-query-write operation.

Four current-owner guards bracket two complete spending loads, one retained
signer read and one original grant-query lookup through the same signer/age
owner. Both spending strings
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
foreign or different signed original cannot qualify the clean scenario. The
grant-query row must also match the complete ready profile selected in COMMIT,
including its transport and proof bytes. The report retains only the row's
digest for comparison across the keyless recovery process.

The actual V3 selector and signer/age owner perform the existing read, UTC-day,
current-owner, revoke and close protocol. A read-only facade records only its
two bounded journal loads; it forwards original method returns unchanged and
exposes no CAS, signing or record-retention method. The existing budget verifier
checks those same bytes after the same known close. Signer, grant-query and
spending readback share one spending-file connection. Throwing or opaque
reads retain the original protocol's UNKNOWN behavior without a forced close
or another acquisition.

Budget arithmetic observes the stored day. The signer owner separately checks
its current UTC observations and selected uncertainty-age policy. The redacted
stable history digest excludes the current day, so a normal read across midnight
is not mistaken for changed history. No clock, expiry or age observation releases
a reservation, replaces an original, authorizes a signer or permits dispatch.
The probe observes provider ledger, intake, payer custody and spending through separate
connections. Cross-store atomicity remains unestablished.

This normal retained-history observation is a prerequisite for G2 qualification,
not a SIGNER-RESPONSE-LOSS result. No signer-response-loss or interruption
cutpoint has been run, and no new signature is produced by either probe.

The next application process uses only `--recorded-result-fd`
and `--output-fd`; it receives no credential or service-command input. Its
same-original cached response must match the preselected template using the
first receipt code already verified against the stores. The parent checks that
both probes used the single-transaction provider snapshot and compares their
observations across the recovery process.
Before the first probe, immediately before and after the keyless process, and
after the last probe, the parent samples metadata from the payer database,
the service ledger, the shared spending and signer database, and the provider's
funding-intake database.
Each sample requires four distinct, private, owner-matched
regular database files without symlink ancestors or additional links. It also
records the presence and identity of any rollback journal for those files.
The selected stores use DELETE mode, so WAL or shared-memory sidecars withhold
the result. The device, inode, owner, mode, size, modification time and status
change time of each selected file must match the first sample. Version 17
names the four sampled roles and records equality for the databases and journal
metadata. These metadata samples leave the files unopened and give no guarantee
between sampling points. The two ledger probes also compare the matched
original intake row and outcome digests across recovery.
Normal process exit is observed; no interruption or hardware durability claim
is made. Each ledger probe also opens the stopped V6 payer in a read-only
transaction. The 100 exact payer request strings and recorded result codes must
match the same independently selected commands and results as the provider
ledger. The checkpoint digest must match the selected original funding. The
read fails if a response is missing or a custody quarantine exists. The probe
closes this connection before acquiring spending history. The second probe's
full observation must equal the first, including the payer history digest and
owner epoch. An accepted native fixture,
externally managed synthetic RPC and release evidence remain prerequisites.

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

The provider ledger, intake, and payer custody use read-only connections. Provider store
validation and its compound execution snapshot run in deferred transactions.
A provider rollback journal or a file change withholds the observation. Each
probe must return a canonical observation with the provider revision, ledger
and execution digests, spending and signer history digests, and the
independently selected original checkpoint. The parent checks the purchased,
available, consumed and held units before comparing the two observations.
The provider's snapshot is local to one store. Equality across stores is a
conditional observation.
Authenticity and anti-rollback need separate evidence. A known void close
precedes output. Physical handle release remains unqualified. A throwing or
opaque read retains uncertainty without another read/close attempt. Known
bounded semantic conflicts may close once and still withhold the result.

## Future managed invocation

Generate the `sourcePins` array from a reviewed full Git commit ID. Use
manifest version 9 for the regular run or 10 to include the retained SPV
observer's three source files.

```sh
python3 -I -S -B qualification/api-credit-linux-acceptance.py \
  --emit-source-pins 10 "$REVIEWED_COMMIT"
```

The command reads committed Git blobs, pins the dependency lockfile, checks
the application files against both catalogs and carries forward the catalogs'
expected package digests. It also matches each catalog's path, byte count and
SHA-256 with the fixed declarations in its runtime admission module. A source
revision with incompatible declarations cannot emit a launch selection.
Each runtime's catalog also governs its package scopes inside the checkout.
If an ancestor contains `package.json` for a selected file, that runtime's
catalog must list it. The source selection refuses an unlisted scope in the
reviewed Git tree or a scope required by one runtime and unlisted by the
other runtime that traverses it. The installation check repeats the check
against the staged tree, including dependency directories.
Use its JSON array as `sourcePins` in the private manifest. Node and fixture
pins still come from their independently selected inputs. Generate the source
array before staging the dependencies and fixture files. The installation
check below verifies the actual package files after staging.

Use the prepared private manifest to check the installed package files, source
files and selected Node binary by byte count and SHA-256 before preparing a
launch. The check shares the runner's installation validation and can run on
Linux or macOS.

```sh
python3 -I -S -B qualification/api-credit-linux-acceptance.py \
  --check-installation "$SPV_TASK_SCRATCH/manifest.private.json"
```

The version-2 receipt includes the exact manifest byte pin, selected
source-pin digest, file counts and runtime binary pin. This command reads
only the manifest and pinned files, checks the same catalog declarations,
and samples whether unlisted package-scope paths exist.
It starts no application process,
creates no output files and needs no fixture payloads.
Ordinary module resolution, installed-namespace acceptance and the Linux
application run still need separate observations.

After staging the fixture files, run the shared input check on Linux or macOS.

```sh
python3 -I -S -B qualification/api-credit-linux-acceptance.py \
  --check-fixture-inputs "$SPV_TASK_SCRATCH/manifest.private.json"
```

The check compares the pinned fixture bytes and checks the planned database,
observer and journal paths under the owned scratch directory. The selected
store and journal parents must already exist with the required private mode
and ownership. Fresh database paths, SQLite sidecars and the journal directory
must be absent and the spending and observer directories empty. On Linux the
check compares the spending and journal parent device numbers with their
independently selected profiles. Version 10
also projects the SPV selection and provider observation pages against the
same original and total time budget. The version-2 receipt binds the exact
manifest bytes and includes a separate digest of the fixture inputs actually
read. The credential and TLS declarations receive a shape and size
check while their files stay unopened. The TLS declaration must allow the
eight-byte length prefix and nonempty key and certificate. The command starts
no child process, checks no signature and writes no output files. The native
candidate checks the staged file metadata before preflight.

Use the fixture preflight to exercise the selected command and reply
contracts before scheduling the native candidate. It runs on Linux or macOS
with the same pinned Node 24.19.0 binary.

```sh
python3 -I -S -B qualification/api-credit-linux-acceptance.py \
  --check-fixture-preflight "$SPV_TASK_SCRATCH/manifest.private.json"
```

The parent verifies the fixture bytes, repository sources and runtime pin,
then starts one Node process with SQLite disabled. The same preflight used by
the Linux candidate checks the supplied capability proofs and provider
attestation, predicts the selected observer and grant, and checks service
ledger capacity. For version 10 it also checks the projected observer pages.
It uses public proof material already in the fixture. The credential and TLS
files stay unopened, installed packages can be absent, and no buyer, provider
or SPV executable starts.

The private `linux-cli-fixture-preflight` subdirectory retains the input
selection and bounded process evidence. The success receipt binds the exact
preflight output to the selected manifest, source pins and runtime. The
candidate still runs its own preflight and installation checks before
entering the application.

For version 10, run the [SPV bundle input check](FUNDING_SPV_COMMITMENT_EXPECTATIONS.md#qualification-command)
against the same manifest in the managed task:

```sh
python3 -I -S -B qualification/api-credit-linux-acceptance.py \
  --check-funding-spv-bundle "$SPV_TASK_SCRATCH/manifest.private.json"
```

The parent uses the same fixture selection as the Linux candidate. After
rechecking the runtime and source pins, it starts one Node process with
SQLite disabled to check the staged SPV files, registered expectations and
three executable digests. The SPV executables, buyer and provider remain
unlaunched. The credential and TLS files stay unopened. A private
`linux-cli-spv-bundle-check` subdirectory retains the bounded process evidence
and exact input selection. A successful receipt binds the checked bytes to
the manifest, runtime and SPV selection. SPV proof interpretation remains
part of the separate observation.

After separate native approval and source/dependency/runtime/resource review,
an owned task may invoke the following source candidate:

```sh
python3 -I -S -B qualification/api-credit-linux-acceptance.py \
  --execute-candidate "$SPV_TASK_SCRATCH/manifest.private.json"
```

The separate payment-hash refusal candidate has its own explicit invocation
and requires a fresh owned task and its own native approval.

```sh
python3 -I -S -B qualification/api-credit-linux-acceptance.py \
  --execute-handoff-payment-hash-refusal "$SPV_TASK_SCRATCH/manifest.private.json"
```

This candidate uses the same reviewed fixture and original funding prefix
through BOUND. Its fourth and last buyer command is the preflight-pinned
handoff with only the expected payment hash changed. It requires all four
exact reply frames, EOF, the buyer's `CLOSE_UNKNOWN` marker and exit 4.
The parent sends no provider activation and sends one provider CLOSE only
after the terminal buyer observation matches. It requires the provider's
exact CLOSE reply, EOF and exit 0. One subsequent probe reads the provider
ledger, provider funding intake and payer funding in that order, using separate
read-only connections and observing each close. The compound provider ledger
must match revision 2, with the selected offer and execution configuration
and zero grants, requests and executions. The provider intake must retain the
one independently selected BOUND original and its first PENDING or SETTLED
outcome. The provider returns the same BOUND acknowledgement in either case. The payer
must retain the exact same BOUND checkpoint and payment headers at revision 3,
after its first prepared and fenced attempt, with no service or quarantine records.

The parent checks that all four selected database and rollback-journal
identities match before and after the probe. This metadata check includes the
spending file. The version-three `handoff-refusal-result.private.json` binds
both funding observations, the ledger receipt, and the manifest and frame
pins. This scenario exercises a refused handoff after an observed BOUND reply.
Funding acknowledgement loss, physical release and the full G1/G2 verdicts
stay open.

The fixed ledger probe also supports a funding acknowledgement loss
observation. Its version-four receipt requires the same pre-grant provider
ledger and the same single BOUND intake, with a first PENDING or SETTLED
official result. The payer must retain the independently selected checkpoint
and both payment headers at revision 3, in OUTCOME_UNKNOWN with ambiguity
latched and no service records. The same read-only spending and signer owner
then matches the original signing and grant-query history. The spending record
must be the only reservation, at revision 2 with UNKNOWN status and zero spent
records. The amount must count in full toward both total and daily exposure
using the journal's recorded day. The parent validator rejects both the
ordinary handoff receipt and the earlier payer-only receipt for this selection.
It checks file and rollback-journal identities around the probe.

The qualification cutpoint binds the selected loopback POST to the exact
payment header. During the selected original's callback it checks the existing
BOUND row against the preselected intake key, resource, commitment, signed
payload digest, intent, transaction and issued header. It requests one stop and
emits a cutpoint pin and the BOUND row digest only after one matched read and a
void stop receipt. That same digest appears in the later stopped-provider
observation. The parent validates the independently selected cutpoint pin
before opening the read-only probe and refuses a different BOUND row digest.
The parent checks the three preflight-pinned commands and the two exact prepare
and commit replies. The current purchased-grant wrapper rejects the held
submission, so the buyer must reach EOF after those replies and exit 4 with the
exact CLOSE_UNKNOWN marker. The cutpoint and read-only V6 record establish the
original's outcome. The provider must reach EOF and exit 0 after its one CLOSE
command, with no activation. The parent requires both stopped process reports
before the read-only probe. The qualification downstream adapter wraps the
existing response writer for the selected original. It keeps the 202 headers
and BOUND body off the native response and calls the ingress-owned abort
after the BOUND read, at the point where the application has already obtained
the recorded official outcome. A failed read or abort withholds the receipt.
Other responses keep their normal delivery path.

The separate Linux-only `--execute-funding-ack-loss` scenario selects a
provider qualification entry. It reconstructs the preflight cutpoint from
the selected original and mounts the adapter with the existing FRESH intake
store's row reader. The provider accepts only CLOSE on its control channel.
It emits one canonical cutpoint receipt on stdout after clean operator
shutdown. The parent binds those exact bytes to the provider process report
and requires the matching fresh read-only observations before publishing
`funding-ack-loss-result.private.json` in the private acceptance directory.
The adapter and process checks have been exercised with in-memory ports and
simulated transcripts. The Linux scenario and physical release remain
unqualified.

For service commit loss, the `--service-commit-loss` ledger probe selects
the first preflight service request. It matches the grant, exactly one
successful execution, one consumed unit and the receipt derived from the
committed execution identity. After the read-only provider store closes,
the probe derives an expected keyless inspection reply with source
`BACKEND_CACHE` and status `CLIENT_RECONCILIATION_REQUIRED`. Exact local
response bytes remain absent. This covers the read-side contract in DATA
controls.

The qualification adapter selects the first service request by its reviewed
route and exact Authorization bytes. Before withholding its 200 response,
it checks one committed request, execution and debit through the existing
compound-ledger verifier. It compares the exact response bytes against the
result derived from that execution. The cutpoint receipt binds the
corresponding ledger and response digests after one void return from the
owned abort capability. A changed record, response or stop result withholds
the receipt. The planned buyer transcript ends after five commands and four
replies, one provider activation, EOF and exit 4 with the CLOSE_UNKNOWN
marker. These checks have run with in-memory ports and simulated transcripts.
Mounting the adapter in the provider process and running the fresh-process
comparison on Linux remain open.

No approved native invocation has occurred. The outer approved task-storage
launcher supplies `SPV_TASK_SCRATCH`, its lease, quota, mounted-volume identity,
global reservations, ten-GiB floor and foreground process-group supervision.
This harness neither creates/adopts a storage root nor supplies an OS sandbox.

The private manifest has exactly `version: 9`, `node`, `repository`,
`sourcePins`, `fixturePins`, `bootstrapMs` and `totalMs`. `node` has an absolute
path plus exact `bytes` and `sha256`; `repository` is the reviewed absolute
ordinary source tree. `sourcePins` lists unique relative `path`, `bytes` and
`sha256` rows, including the dependency lockfile, this runner, both CLIs,
their catalogs and admission modules, the shared module source guard, and the
service command codec. Pin the fixed observer preparation entry and observation producer, the fixed
preflight, provider, ledger, spending, and signer contracts and
probes, the negative and offer-refusal modules, and every source and package
row in both catalogs. The runner uses catalog rows from the bytes it just
verified. The manifest cannot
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
| `observerPreparation` | `observer-preparation.json` | 262144 |
| `providerTls` | `provider-tls.bin` | 131080 |
| `credential` | `credential.bin` | exactly 32 |

`observer-preparation.json` is canonical JSON plus LF. Its version-two
object contains `observations` and `attestation`. Each observation supplies
an `expectedRevision` and raw JSON `reply` text. The first revision is zero
and subsequent revisions increase. The attestation supplies the expected
`observerRevision`, `outboxRevision`, complete `request`, and one pre-signed
`envelope` for that request. Preflight and the store use the same signature
and age checks. Preflight verification covers the retained synthetic fixture
and confers no grant or chain authority. Fixture preparation and any test
signing require separate review before a run.

Manifest version 10 additionally requires a `fundingSpv` pin for the private
`funding-spv.json` selection (up to 262144 bytes). The file contains the
reviewed `selection` and local observer `configuration`, including the byte
length and SHA-256 of each retained file. Pin the qualification
[observer entry](../qualification/funding-spv-local-observer-cli.mjs), the
[process owner](../src/zenon/funding-spv-local-observer.js) and the
[expectations builder](../src/zenon/funding-spv-commitment-expectations.js) in
`sourcePins`. The registered `funding-spv-expectations.json` must contain the
exact staged expectations for the same original, as described in the
[local SPV contract](FUNDING_SPV_COMMITMENT_EXPECTATIONS.md).

Before opening evidence files or starting the first child, the runner joins
the independently pinned COMMIT original to the same HANDOFF and checks that
the attestation and SPV selection use the same chain, original transaction
and inclusion height. Select the SPV verification tip
at or after the attestation's first confirmation threshold. The provider
attestation records confirmations at that threshold. The SPV verifier counts
headers strictly after inclusion, so its selected tip may need to be later.
For example, with a provider threshold of two confirmations and SPV window
`low`, the first threshold is one header past inclusion. The SPV tip must be
at least six headers past inclusion and still retain the inclusion header.

The same early check projects the checkpoint sequence from the pinned provider
reply pages. It applies the provider's
page-entry and backfill limits to each page's advertised frontier. A profile
allowing one entry per page cannot reach the low-window target in four
observations from a pre-inclusion bootstrap. The projection also requires
consecutive heights and parent hashes from the bootstrap through the tip. The
page at the attested inclusion height must link the selected payer and account
block to the confirming Momentum. Later pages must retain that confirmation.
The first page that meets the provider's minimum must end at the attested
confirmation count. The last actual page entry determines the terminal
checkpoint. A frontier advertised beyond the available entries cannot supply
it. The projection counts observer revisions from changed Momentum version
bounds, applied pages and the first linked inclusion. Each declared starting
revision and the final observer revision must match. The fresh attestation
outbox must be at its first PREPARED revision. For version 10, the parent passes
these projected pages to full preflight. Preflight replays the observer state
transitions in memory and checks the attestation request's audience digest,
candidate digest and inclusion authorization ID against the resulting state.
This catches request drift even when the selected tip and confirmation count
stay the same. The producer and store still validate the complete DTOs,
revisions and attestation before activation.

The fixed observer verifies the bundle, genesis, context and selected tip
before provider startup or credential loading. The runner passes the exact
commitment Momentum hash from the pinned provider attestation. The bundle
check and observation both match that hash at the selected height in the
same digest-pinned retained state the verifier uses. The SPV command counts input
reads and file checks against the remaining allowance passed by the parent.
It refuses to launch the observer once its local allowance is exhausted. The
command checks the returned context, tip and commitment target against the
original selection. The bounded command returns a private version-2 receipt
with the digest of the exact input bytes. The parent requires that receipt
before proceeding to the provider journal stage.
After funding returns BOUND, the provider observer replays the retained
observations. It must preserve the attested first threshold and reach the
SPV verification tip's exact hash and height before committing the envelope.
A mismatch withholds the attestation commit and prevents the ACTIVATE command.
The private report records the commitment and tip digests and the provider-tip
comparison. The SPV consumer checks the commitment by height and the tip by
hash and height. The local owner's retained-state check joins the attested
commitment hash to that height without adding a verifier process.
The authority stays `NONE`. Active-rule acceptance, signature authentication,
canonicality and finality still need separate evidence. Manifest version 9
selects the flow without the SPV stage.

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
provider and buyer texts with a remaining opening allowance in milliseconds.
Both probes rebuild the provider-bound selection used in preflight. The negative
probe receives the eleven preflight texts and the same remaining-allowance form.
The fixed ledger probe
captures an observed local monotonic deadline before reading that envelope and
checks it before acquisition and subsequent admission. Neither allowance is a
preemptive timeout, a common-clock proof or an OS/process lifetime guarantee. The
parent checks the total deadline before child launch, after selector readiness,
after capturing a reply, and after waiting for child exit. A late reply can be
retained as bounded evidence without advancing the exchange. The operator must
choose an adequate outer task quota for all retained fixtures, source aliases,
outputs and receipts before admission.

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
at 8192/128 bytes. Each ledger and service-negative probe has a 4096-byte output and 64-KiB stderr
cap. No full ledger snapshot or second database copy is written by the probe;
only bounded observations/digests are retained; raw signer/checkpoint bytes never enter probe stdout. Raw bounded observations and per-process outcomes are kept
under a newly created private `linux-cli-acceptance` directory. The first
offending bounded prefix remains evidence. No historical output is overwritten,
deleted, repackaged or reclassified, and no output or fixture is public by default.

Before the first child starts, `inputs.private.json` records the manifest
byte pin, the sorted source-pin digest and the runtime binary pin. Compare the
manifest pin with both read-only receipts to confirm they concern the same
selection. This record survives a later refusal. The version-17
`result.private.json` carries the same selection when the exchange finishes.

The runner also reserves `attempt.private.json` before preflight. When the
parent unwinds, it records the same selection and the stage it had entered.
An interrupted candidate is UNKNOWN. Stage names are fixed and carry no
exception text, paths, credentials or command contents. Use the stage to
locate the corresponding process report and check what was actually observed.
When the preflight child can report a refusal, its bounded private stderr
contains the refusal marker and a fixed stage code. The code distinguishes
arguments, runtime, input framing, scenario selection, observer binding,
attestation, grant and capacity checks, and capability proofs. Child startup
and I/O failures can occur before a code is available.
An empty or incomplete attempt record leaves the candidate UNKNOWN. The
terminal success marker requires the final result and a complete attempt
record with stage `complete`.

Before launching the buyer, provider or a bounded probe, the runner reserves
its private process report and all capture files. A file collision stops that
launch and preserves earlier files. A process report reserved before a capture
failure records UNKNOWN with no launch entered. The runner writes the report
through the original open file. If a bounded probe closes its input early, the
runner keeps reading within the existing limits and records the observed exit
and output EOF. Incomplete input leaves the stage UNKNOWN even if the child
exits with code zero.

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
existing ledger/spending/signer probes remain: one before fresh keyless recovery
and one afterward. The existing whole-original ledger verifier still requires
one grant, exactly 100 original successful requests/executions, 100 consumed
units, no held units and the original remaining balance. Thus these negatives
cannot be accepted merely because some HTTP error was returned. They add no
store connection, buyer command or spending/signing operation.

This covers intentionally altered authorization DATA and an unselected grant
reference. It does not establish interoperability with another valid holder or
grant, changed-offer rejection, different-payment rejection, concurrency,
interruption or physical release. Those acceptance requirements remain open.
The source-only candidate and pure declared-memory controls do not authenticate
fixtures or execute the Python harness/native probe, TLS, capability verification,
SDK/core or SQLite. Current native execution remains disabled. G0-G5 stay OPEN.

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
