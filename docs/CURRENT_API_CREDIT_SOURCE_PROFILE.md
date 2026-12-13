# Current API-credit source profile

Select `MANIFEST_SHA256` from the reviewed revision of the
[current manifest](../qualification/acceptance/api-credit-current.source-profile.json).

```sh
node scripts/report-current-api-credit-profile.mjs --profile-sha256 MANIFEST_SHA256
```

The checker compares the selected application source bytes and verifies that
the DATA result and the source profile select the same proof manifest and
failure inventory. Both documents must be present with the recorded byte
lengths and SHA-256 digests. A source match leaves installed namespace,
application launch, Linux product acceptance and G0-G5 open.

## Compare a later checkout

Run this from the candidate checkout. Use the existing reviewed checkout for
the manifest, its catalogs and proof documents, with the reviewed manifest
digest supplied independently.

```sh
node scripts/report-current-api-credit-profile.mjs --profile-sha256 MANIFEST_SHA256 \
  --baseline-root /absolute/path/to/reviewed-checkout
```

The drift report reads each pinned application path and both catalogs once
from the candidate. It lists changed, missing and unavailable inputs and the
affected buyer or provider scope. A changed or unavailable catalog requires
review of that role's graph, including any newly selected inputs. Select
qualification runs using the affected inputs and the individual control
graphs. The report supplies source observations with product acceptance open.

Exit 0 reports matched baseline inputs, exit 2 reports observed drift and
exit 1 reports an incomplete or refused observation. The comparison opens
no installed package files and runs no application or qualification program.

## Check an intermediate source commit

Pass the full commit ID of an intermediate stack revision to check its Git
blobs using the committed source observation at `HEAD` as the template.

```sh
node scripts/check-current-api-credit-baseline.mjs --check-candidate CANDIDATE_COMMIT
```

The command checks the candidate catalogs, admission declarations and
selected sources. It uses Node 24's module parser to read static relative
imports and re-exports from catalogued application ESM files. Every such
target must appear in the consuming role's own catalog. The parser reads
Git blob bytes and performs no linking or evaluation. Dynamic imports,
CommonJS resolution and installed packages still require their runtime checks.

The JSON report binds the candidate, template and prospective observation
digest. `roleStaticImports` reports the two catalog checks separately.
Exit 0 reports a match. Exit 2 reports source drift or a missing role
dependency. Exit 1 reports an incomplete or refused check.

Keep the published observation through the intermediate stack.
`publicationRefreshRequired` reports whether the selected pins changed.
Review and commit the updated observation at the final integration step
when the pins change. The candidate report covers Git source bytes and
leaves the committed publication and runtime qualification open.

## Prepare a source observation for publication

After reviewing the candidate source and its two catalogs, pass the full
candidate commit ID to the Git verifier in observation mode.

```sh
node scripts/check-current-api-credit-baseline.mjs --emit-source-observation CANDIDATE_COMMIT
```

The command emits the source-only observation JSON to stdout after checking
the catalog admission pins, role imports and every selected source blob in
that commit.
It keeps the runtime selection and open acceptance gates from the existing
observation. Commit the reviewed JSON with the updated manifest digest in
`STATUS.md`, then run the same verifier without arguments to check the
observation commit against its named source baseline.

## Retained source-profile history

### V98 recorded source description

The V98 application source and declared-memory DATA manifest has SHA-256
`6479a7b98505a1c80c41bf32944eae015561be94d4d49afffa90d0136348212a`.
The [V98 result](../qualification/recovery-inspection-local-hold.actual-local-result.json)
records 2,545 source-bound application controls, including 919 fresh controls.
The 181 Linux memory-harness controls and 43 supervisor memory controls have
their own scopes.

### V96 recorded source description

The current manifest selects the V96 source and declared-memory DATA candidate.
Its independent SHA-256 is `3c9b1a94f9f567ddaedab1364cb7c44e45462e94c5baffec163c3e0160e49796`.

```sh
node scripts/report-current-api-credit-profile.mjs --profile-sha256 3c9b1a94f9f567ddaedab1364cb7c44e45462e94c5baffec163c3e0160e49796
```

This Node source-check command was not executed for V96. The metadata builder
compared the selected source bytes and existing reporter schema in Python.
The source selection contains 246 modules plus one root package.json record:
247 records and 3,428,445 bytes; buyer 180 and provider 105 modules. The 404 fixed
package rows and bare edges are unchanged metadata. Installed package files were
not opened or evaluated.

The [V96 result](../qualification/stored-grant-opening-guard.actual-local-result.json) covers 2,542 application controls and
181 separate Linux memory-harness controls. The [proof manifest](../qualification/stored-grant-opening-guard.proof-manifest.json)
binds 328 current candidate passes to their actual closed command/source records
and 2,395 retained controls to exact unchanged graphs and reconsumed original
command objects. Of the current application controls, 147 were executed now and
2,395 retain their original observations. The 43 supervisor memory controls are
separate. The reference comparison preserves 13 failures, 8 passes and exit 1.

See [the stored-query guard contract](STORED_GRANT_OPENING_GUARD.md).
The V95 files and all historical failures/UNKNOWN outcomes remain unchanged.
Native application/runtime acceptance, installed namespace, fresh-process
recovery, physical release, Linux product acceptance and an accepted entry
command remain unestablished. All G0-G5 product gates remain OPEN. The unchanged
108-control/22-input hosted selection requires its own exact-head check.


Descriptions below keep their recorded version scopes. References to current
describe that recorded version and are not new V96 observations.

### V95 recorded source description

The current manifest selects the V95 source and declared-memory DATA candidate.
Its independent SHA-256 is `8485edfebf41725e33e14ea88f943332c62211f4b320eef3b2f63995711c8f4e`.

```sh
node scripts/report-current-api-credit-profile.mjs --profile-sha256 8485edfebf41725e33e14ea88f943332c62211f4b320eef3b2f63995711c8f4e
```

This Node source-check command was not executed for V95. The metadata builder
compared the selected source bytes in Python. The application selection retains
246 source modules plus one root package.json record: 247 records and 3,427,531
bytes. Per-role module counts remain buyer 180 and provider 105. Catalog package
rows and bare edges are unchanged metadata; installed packages were not opened.

The [V95 result](../qualification/funding-inspection-guard.actual-local-result.json)
covers 2,521 application controls and 181 separate Linux-harness DATA controls.
The [proof manifest](../qualification/funding-inspection-guard.proof-manifest.json)
separates 1,104 current candidate passes from 1,598 retained exact source/command
roles. The focused comparison retains its sixteen reference failures and actual
exit 1. Another 43 supervisor memory controls remain separate. The earlier V94
files remain unchanged. See [the opening-guard contract](FUNDING_INSPECTION_OPENING_GUARD.md).

Native application/runtime acceptance, installed namespace, physical release,
an accepted entry command and Linux product acceptance remain unestablished.
All G0-G5 gates remain OPEN. The unchanged 108-control/22-input hosted selection
requires its own exact-head result.


Descriptions below retain their original observation scopes. References to
"current" describe the recorded version and are not fresh V95 observations.

### V94 recorded source description

The current manifest selects the V94 source and declared-memory DATA candidate.
Its independent SHA-256 is `927ead1f548f4b582bb533245d7a77e18687e701470d83d4057933dd8a19d22c`.

```sh
node scripts/report-current-api-credit-profile.mjs --profile-sha256 927ead1f548f4b582bb533245d7a77e18687e701470d83d4057933dd8a19d22c
```

This source-check command is available for a separate observation; it was not
executed for V94. The metadata builder compared actual source bytes in Python.
The application selection contains 246 source modules plus one shared root
package.json record: 247 records and 3,426,042 bytes. Per-role module counts
remain buyer 180 and provider 105. Both catalog documents are referenced
separately. The 404 package rows are unchanged metadata; installed package
files were not opened or evaluated.

The [V94 result](../qualification/recovery-completion-close.actual-local-result.json)
covers 2,502 application controls and 181 separate Linux-harness DATA controls.
The [proof manifest](../qualification/recovery-completion-close.proof-manifest.json)
separates fresh execution from unchanged retained command roles. Another 43
supervisor memory controls remain separate. The prior V93 files are immutable.
See [the recovery and close contract](RECOVERY_COMPLETION_AND_CLOSE.md).

Supported application/runtime acceptance, an accepted entry command, installed
namespace, physical release and Linux product acceptance remain unestablished.
All G0-G5 gates remain OPEN. The existing 108-control/22-input hosted selection
is unchanged and requires an exact-head result.





The following descriptions preserve their original pins and observation
scopes. References to "current" below refer to the version being recorded;
they are not fresh V94 observations.

### V69 retained source observation

The builtin-only source checker compares reviewed buyer/provider source bytes
without importing an application or installed package. Obtain the manifest
SHA-256 independently from the reviewed change. No installation is needed.

```sh
node scripts/report-current-api-credit-profile.mjs --profile-sha256 DIGEST
```

Replace `DIGEST` with the current manifest SHA-256:
`429fda55fb56fa17e70004f70d16cc83b4026bcb2580c28c235a0bbab58a7846`.

The current manifest selects the V69 buyer-stop candidate delta over source
parent `85903bdbffcfcb09529df4b9c1541756d1556eb0`, both catalogs, three extra
admission/guard sources and the application DATA result (568 executed / 1,347
retained exact controls; 1,915 source-bound application controls). The planned
application source union is 240 files / 3,333,829 bytes. The 404 package rows
per catalog are compared only as metadata. Installed files are not opened.
The parent reference is not a claim that its tree already contained the delta.

The unchanged checker/core have [44 retained DATA cases and a prior complete
source observation](../qualification/current-source-profile.actual-local-result.json).
That full observation covered the earlier manifest
`5a04a6bb346cc908edb329cb24ee0a4a9ff92cfac6af206afae6c258ccdbc432`
and its 240 files / 3,330,336 bytes before the buyer-stop delta. It is not a
fresh full observation of this changed candidate.

[The current metadata-plan command](../qualification/buyer-stop-current-profile-plan.actual-result.json)
checked the new manifest/catalog/DATA references with the actual unchanged
reporter core. It read zero application-source files and ran no source-check
shards. This verifies the current reference contract, not full source coverage.
The application DATA and both source catalogs were reviewed separately.

For a complete observation, use the command above or disjoint zero-based
`--shard 0/8` through `--shard 7/8` commands with the same current digest. Retain
the actual complete outputs and place all eight receipts in a JSON array.
Combine them using:

```sh
node scripts/report-current-api-credit-profile.mjs --profile-sha256 DIGEST --merge-receipts qualification/receipts.json
```

Combination requires every shard once with the same profile, baseline and
exact source coverage. Receipts are metadata, not signed attestations. Keep
their actual origins separately. Combination rereads the catalog/DATA references
but does not reread application files. Earlier-profile receipts cannot be
relabelled or mixed into a current-profile full match.

The reader bounds reads, rejects links/non-regular/multiply linked files,
checks before/open/after file and ancestor identities, and closes its own
file descriptors without writing files. These are cooperative checks, not an
atomic snapshot, source/Git/publisher authentication or an OS sandbox.
A failed shard consumes its attempt; a later run is a separate observation.
SOURCE_MATCH is byte identity only. It does not authenticate a runtime,
installed namespace or accepted application entry. Native SDK/core/SQLite,
keys/proofs/signatures, sockets, nonce, PREPARE/payment and Linux/product
acceptance remain unqualified. All G0-G5 gates remain OPEN.

## V70 command admission after stop

The [V70 delta](../qualification/profiles/api-credit-application-source-v70.json) binds the synchronous same-session stop and one remaining parent observation window. 13 new and 568 affected DATA controls passed; 1,347 retain exact source/runtime bindings, for 1,928 source-bound application controls. One parser command passed; 49 current application sources have parser proofs. The unchanged approved hosted selection remains 108 controls and excludes the new local cases. Native/Linux, physical release and G0-G5 acceptance remain OPEN. The metadata reference plan is validated separately; the earlier full source observation retains its original source/manifest binding and is not relabelled as current coverage. The unchanged reporter core retains its separate 44 DATA controls.

## V71 recovery application admission

The [V71 delta](../qualification/profiles/api-credit-application-source-v71.json) binds child-inspection borrowing, post-inspection admission checks and the deferred original child close. 15 new and 718 affected DATA controls passed; 1,210 retain exact source/runtime bindings, for 1,943 source-bound application controls. One parser command passed; 49 current application sources have parser proofs. The unchanged approved hosted selection remains 108 controls and excludes the new local cases. Native/Linux, physical release and G0-G5 acceptance remain OPEN. The metadata reference plan is validated separately; earlier full source observations keep their original source/manifest binding. The unchanged reporter core retains its separate 44 DATA controls. See [the recovery contract](RECOVERY_APPLICATION_ADMISSION.md).

## V72 recorded response borrow ownership

The [V72 delta](../qualification/profiles/api-credit-application-source-v72.json) binds inspection/read admission, deferred original close and retained unknown receipts. 15 new and 1,534 affected DATA controls passed; 409 retain exact source/runtime bindings, for 1,958 source-bound application controls. Two parser commands passed; 49 current application sources have parser proofs. The unchanged approved hosted selection remains 108 controls and excludes the new local cases. Native/Linux, physical release and G0-G5 acceptance remain OPEN. The metadata reference plan is validated separately; earlier full source observations retain their original source/manifest binding. The unchanged reporter core retains its separate 44 DATA controls. See [the recorded-response contract](RECORDED_RESULT_BORROWS.md).

## V73 recovery response provenance

The [V73 delta](../qualification/profiles/api-credit-application-source-v73.json) binds the shared pure original/dispatch-intent validator to recorded-result recovery before local response bytes are projected. 23 new and 1,549 affected DATA controls passed; 409 retain exact source/runtime bindings, for 1,981 source-bound application controls. Two parser commands passed; 49 current application sources have parser proofs. The unchanged approved hosted selection remains 108 controls and excludes the new local cases. Native/Linux, physical release and G0-G5 acceptance remain OPEN. The metadata reference plan is validated separately; earlier full source observations retain their original source/manifest binding. The unchanged reporter core retains its separate 44 DATA controls. See [the recovery response contract](RECOVERY_RESPONSE_PROVENANCE.md).

## V74 provider wire-route alignment

The [V74 delta](../qualification/profiles/api-credit-application-source-v74.json) binds the fixed receipt provider to the existing buyer/server service-credit wire route. Product identity and one-unit pricing remain. 8 new and 155 affected DATA controls passed; 1,826 retain exact source/runtime bindings, for 1,989 source-bound application controls. One parser command passed; 49 current application sources have parser proofs. The unchanged approved hosted selection remains 108 controls and excludes the new local cases. Native/Linux, physical release and G0-G5 acceptance remain OPEN. The new controls compose actual wire capture and provider callbacks with one declared mock reference grant, including 100 distinct requests, replay, reconstruction and held/unknown budgets. The metadata reference plan is checked separately; prior full source observations retain their original binding. See [the wire contract](PROVIDER_WIRE_ROUTE.md).

## V75 explicit service-command helper

The [V75 additive delta](../qualification/profiles/api-credit-application-source-v75.json) assembles existing service requests through the actual wire grammar and command codec. Explicit replay changes only the command correlation ID, preserving the frozen original input and byte limit. 12 new DATA controls passed in one local command; 1,989 prior controls retain exact source/runtime bindings without reexecution, for 2,001 source-bound controls. The unchanged hosted selection remains 108 controls and excludes these new local cases. No parser-only or native command ran. Native/Linux, physical release and G0-G5 acceptance remain OPEN. The helper is outside both unchanged native entry graphs; the native source plan remains 240 sources and 3,337,054 bytes. Its own source and DATA graph are separately pinned. See [the helper contract](API_CREDIT_SERVICE_COMMAND.md).

## V76 explicit non-DP fusion-only policy and draft

The [V76 additive delta](../qualification/profiles/api-credit-application-source-v76.json) starts the independent non-DP product path required by the roadmap. It adds the existing PlasmaStrategy SPI for declared PRE_DP UserSend observations, base-fusion-only allocation and a shared-codec unsigned draft. It refuses DP activation, work, resource shortage, changed intent/base/runtime and expired height windows without repricing or fallback. 24 new DATA controls passed in one local command; 2,001 prior controls retain exact source/runtime bindings without reexecution, for 2,025 source-bound controls. The unchanged hosted selection remains 108 controls and excludes these new local cases. No parser-only or native command ran. Native non-DP entry binding, Linux acceptance, physical release and G0-G5 remain OPEN. The source component is outside both unchanged native entry graphs; their plan remains 240 sources and 3,337,054 bytes. Native read/sign/store/recovery ownership still needs connection. See [the contract](NON_DP_FUSED_PLASMA_STRATEGY.md).

## V77 fixed non-DP native source connection

The [V77 delta](../qualification/profiles/api-credit-application-source-v77.json) brings the existing three non-DP components into the fixed buyer source graph. Its 177-source buyer graph and unchanged 104-source provider graph form a 243-source union with the three fixed supplemental admission/guard files, totaling 3,381,087 bytes. All 404 installed-package catalog rows and bare import edges retain their previous pins. The two-field retained read-options object keeps its identity; the void current-owner check is borrowed through a private candidate view. The SAME real preflight and genuine V6 atomic method remain in source. 12 new and 64 affected DATA controls passed in one local command; 2,025 prior controls retain exact command-input/runtime matches without reruns, for 2,101 distinct source-bound controls. Twelve parser-only commands passed across the source change and catalog repin; 51 current sources have parser receipts. The approved 108-control hosted selection is unchanged and excludes the new DATA cases. Native application execution, Linux acceptance, physical release and G0-G5 acceptance remain unestablished. [The metadata reference plan](../qualification/non-dp-native-current-profile-plan.mjs) reads metadata only. Historical observations retain their original source binding; native runtime admission, signing/persistence and recovery require separate authorized evidence.

## V78 non-DP configuration and private selection custody

The [V78 delta](../qualification/profiles/api-credit-application-source-v78.json) removes unused DP work fields across the actual fixed operator/coordinator/bootstrap, product and generic selection, SDK configuration capture, application and native-client source chain. Explicit named DP entries retain their work grammar. The buyer remains 177 sources, provider 104 and union 243 sources, now 3,386,931 bytes. Provider, all 404 package rows and bare edges retain their pins. 29 new and 760 affected DATA controls passed; 1,341 unchanged controls retain exact current command-input/runtime matches, for 2,130 distinct source-bound controls. Five parser-only commands passed; 51 current sources have parser receipts. The approved 108-control/22-input hosted selection is unchanged and excludes the new DATA cases. Native application execution, installed namespace, Linux, physical release and G0-G5 acceptance remain unestablished. The [metadata reference plan](../qualification/non-dp-configuration-current-profile-plan.mjs) is separate from native qualification. Parser provenance now points directly at verified command origins while preserving the original wrappers and failed/unknown evidence; no historical data was deleted. See [the source contract](NON_DP_OPERATOR_CONFIGURATION.md).

## V79 non-DP policy admission before preparation claim

The [V79 delta](../qualification/profiles/api-credit-application-source-v79.json) validates the explicit non-DP resource policy in the existing outer purchased-grant recovery owner before consuming its preparation attempt or calling its child. The strategy, observed reader and original candidate share the pure policy capture. Valid preparation bytes and digest retain the generic capture contract; signed-context history is not migrated. The actual fixed non-DP native source selects the named owner and was parsed only. The buyer has 178 sources, provider 104 and union 244 sources / 3,388,789 bytes. Provider, all 404 package rows and bare edges retain their pins. 19 new and 1,526 affected DATA controls passed; 604 unchanged controls retain exact current command-input/runtime matches, for 2,149 distinct source-bound controls. Two parser-only commands passed; 51 current sources have parser receipts. The approved 108-control/22-input hosted selection is unchanged and excludes the new DATA cases. Native application execution, installed namespace, Linux, physical release and G0-G5 acceptance remain unestablished. The [metadata reference plan](../qualification/non-dp-preparation-admission-current-profile-plan.mjs) is separate from native qualification. Failed DATA and metadata attempts remain preserved with their actual outcomes. The regression report references its exact prepared-plan fields instead of copying static metadata; every command still retains its actual output, exit and task origin. See [the source contract](NON_DP_PREPARATION_ADMISSION.md).

## V80 original offer before the recovery claim

The [V80 delta](../qualification/profiles/api-credit-application-source-v80.json) binds the existing stateless fixed-offer gate outside purchased recovery as well as retaining its inner binding. It preserves every stateful owner and stop order. A coherent different price, product metadata or header reencoding is refused before the recovery preparation claim; admitted downstream uncertainty remains HELD. Explicit DP and non-DP product sources use this boundary. The generic non-product entry and terminal command-host behavior remain unchanged. The source graph remains buyer 178, provider 104 and union 244 sources / 3,389,142 bytes. All 404 package rows, provider and bare-edge pins remain unchanged. 16 new DATA controls passed, including an explicit legacy-order counterexample and one declared funding/query/grant, 100 distinct model results and exact replay after a preclaim refusal. All 2,149 prior controls retain exact current command-input/runtime matches without reruns, for 2,165 distinct source-bound controls. Two parser-only commands passed; 51 current sources have parser receipts. The approved 108-control/22-input hosted selection is unchanged and excludes the new cases. Native SDK/core/SQLite/HTTPS, fresh-process reopen, Linux, physical release and G0-G5 acceptance remain unestablished. The [metadata reference plan](../qualification/original-offer-preclaim-current-profile-plan.mjs) is separate from native acceptance. Both failed DATA attempts retain their original outcomes and source, with their declared fixture corrections recorded. See [the source contract](ORIGINAL_OFFER_PRECLAIM_ADMISSION.md).

## V81 current wallet after the opening-failure file view

The [V81 delta](../qualification/profiles/api-credit-application-source-v81.json) moves the existing clean-wallet observation after the borrowed file view, immediately before physical close. It preserves the known-stop precondition, same original owners, single close attempt, unreturned-borrower retention and post-close observation. Later repair cannot retry a refused close. Buyer 178, provider 104 and union 244 sources / 3,389,361 bytes are pinned; all 404 package rows, provider and bare edges remain unchanged. 12 new and 40 affected DATA controls passed in three commands. The other 2,125 controls retain exact current command-input/runtime matches without reruns, for 2,177 distinct source-bound controls. One parser-only command passed; 51 current sources have parser receipts. The unchanged hosted 108-control/22-input selection excludes these new local cases. Declared callbacks do not establish a native file release, real wallet stop, fresh-process recovery, Linux or G0-G5 acceptance. The baseline retains four PASS and eight FAIL controls under its original FAILURE task. The [metadata plan](../qualification/opening-file-borrow-current-profile-plan.mjs) evaluates no application or installed package. See [the source contract](OPENING_FILE_BORROW.md).

## V82 same-run stop for inspection

The [V82 delta](../qualification/profiles/api-credit-application-source-v82.json) connects the five fixed inspection modes to SIGINT/SIGTERM source subscriptions before pipe adoption. The same coordinator frame reserves one cached run before port reentry and revokes pending stage guards synchronously. Late results cannot restart inspection/output or upgrade UNKNOWN. There is no raw store close, timer-window renewal or new payment authority. Existing asynchronous run exports, mode/profile/output schemas and original inspectors remain. Buyer 178, provider 104 and union 244 sources / 3,392,616 bytes are pinned; all 404 package rows, provider and bare edges remain unchanged. 20 new and 772 affected DATA controls passed in 13 commands. The other 1,405 controls retain exact current command-input/runtime matches without reruns, for 2,197 distinct source-bound controls. Two parser-only commands passed; 51 current sources have parser receipts. The unchanged hosted 108-control/22-input selection excludes these new local cases. Actual signals, native pipes/SDK/core/SQLite/HTTPS, fresh-process recovery, Linux, physical release and G0-G5 acceptance remain unestablished. The [metadata plan](../qualification/recovery-inspection-stop-current-profile-plan.mjs) evaluates no application or installed package. See [the source contract](RECOVERY_INSPECTION_STOP.md).

## V83 recorded result commitment

The [V83 delta](../qualification/profiles/api-credit-application-source-v83.json) binds the cached result to the original successful execution commitment before releasing history. Existing request/execution identity, cache-copy comparison, original read/close owners and NONE-authority output remain. Coherent cache substitution, missing or foreign commitments and unsafe commitment descriptors withhold results; UNKNOWN history does not read late commitment data. The SQL source/schema/domain is unchanged. Buyer 178, provider 104 and union 244 sources / 3,393,152 bytes are pinned; all 404 package rows, provider and bare edges remain unchanged. 18 new and 792 affected DATA controls passed in 14 commands. The other 1,405 controls retain exact current command-input/runtime matches without reruns, for 2,215 distinct source-bound controls. Two parser-only commands passed; 52 current sources have parser receipts. The unchanged hosted 108-control/22-input selection excludes these new local cases. Native SDK/core/SQLite/HTTPS, fresh-process recovery, Linux, physical release and G0-G5 acceptance remain unestablished. The [metadata plan](../qualification/recorded-result-commitment-current-profile-plan.mjs) evaluates no application or installed package. See [the source contract](RECORDED_RESULT_COMMITMENT.md).

## V84 original-command-bound service reply reader

The [V84 delta](../qualification/profiles/api-credit-application-source-v84.json) adds the result-reading counterpart to the existing optional service-command assembler. Only genuine captures select the original command/request and immutable byte budget. The actual result encoder and recorded-result codec reproduce the full canonical line before any DATA is returned. This is consumer-side grammar and correlation, with no channel, dispatch or authentication authority. The fixed native graphs remain buyer 178/provider 104/union 244 sources and 3,393,152 bytes; package/catalog/entry pins are unchanged. 27 new and 12 affected DATA controls passed in two commands. The other 2,203 controls retain exact command-input/runtime matches without reruns, for 2,242 distinct source-bound controls. All 52 current parser origins retain exact source matches; no parser command was repeated. The hosted 108-control/22-input selection and default native catalogs remain unchanged. Native SDK/core/SQLite/HTTPS, fresh-process reopen, physical release, Linux and G0-G5 acceptance remain unestablished. The [metadata plan](../qualification/service-command-result-current-profile-plan.mjs) evaluates no application or installed package. See [the API contract](API_CREDIT_SERVICE_COMMAND_RESULTS.md).

## V85 raw-reply source acceptance composition

The [V85 delta](../qualification/profiles/api-credit-application-source-v85.json) strengthens the existing 100-call source scenario by decoding actual complete wire lines against their genuine active capture before emitting the next input. It joins the existing command channel/session/host and recorded-result product. Clean source flow has 106 input commands, 105 replies and 101 service replies. Two declared output-callback refusals retain the original line and stop later input; they are not real native transport/process cutpoints. One declared funding/grant, original bytes and 100 debits/executions are preserved. The default native graphs/catalogs remain buyer 178/provider 104/union 244 sources and 3,393,152 bytes; production source and package/entry pins are unchanged. Two new declared output-refusal cases and 478 affected DATA controls passed in two commands. The other 1,764 controls retain exact command-input/runtime matches without reruns, for 2,244 distinct source-bound controls. All 52 parser origins retain exact source matches without parser reruns. Native SDK/core/SQLite/HTTPS, process reopen, physical release, Linux and G0-G5 acceptance remain unestablished; the approved 108-control/22-input hosted selection is unchanged. The [metadata plan](../qualification/recorded-result-wire-current-profile-plan.mjs) evaluates no application or installed package. See [the composition contract](RECORDED_RESULT_WIRE_ACCEPTANCE.md).

## V86 original-funding uncertainty age

The [V86 delta](../qualification/profiles/api-credit-application-source-v86.json) adds the read-only original-funding age API outside both default native entry graphs. Its caller supplies the canonical retained journal, exact policy, observed UTC day and explicit age maximum. UNKNOWN age starts at reservation and is never renewed by repeated observations; an old RESERVED record is also unresolved. Escalation cannot release exposure, expire payment, authorize signing/submission/service or repair HELD. The real journal and single-original gate are exercised through declared memory CAS only. 24 new read-only uncertainty-age DATA controls passed in one command. All 2,244 prior controls retain exact current command-input/runtime matches without reruns, for 2,268 source-bound controls. All 52 parser origins retain exact source matches without reruns. The default native buyer/provider graphs and all 404 package pins remain unchanged. The approved hosted 108-control/22-input selection excludes these local cases. Native SDK/core/SQLite/HTTPS, fresh-process reopen, physical release, Linux and G0-G5 acceptance remain OPEN. The public proof retains the exact prior proof by path/size/hash instead of recopying its unchanged source pins and control inventory. Those retained direct runtime roles were reverified. The [metadata plan](../qualification/funding-uncertainty-age-current-profile-plan.mjs) evaluates no application or installed package. See [the source contract](FUNDING_UNCERTAINTY_AGE.md).

## V87 same-owned signer-history uncertainty age

The [V87 delta](../qualification/profiles/api-credit-application-source-v87.json) connects the age API to explicit V2 of the existing signer-inspection entry. The same owner supplies a stable canonical journal before and after its signer read; the selected payment/digest, first/final UTC day and the existing revoke/close protocol bound output. The producer-owned V2 capsule stays NONE-authority. V1 behavior is unchanged. The buyer catalog adds the pure age module: buyer 179/provider 104/union 245 sources and 3,403,049 bytes. All 404 package rows and bare import edges are unchanged. 33 new DATA controls and 834 affected controls passed in 16 commands; 1,434 exact controls were retained without reruns, for 2,301 source-bound controls. Two native-file parser checks passed and 50 exact parser origins were retained, for 52 current parser proofs. Native application execution, installed namespace, SQLite/SDK/core/HTTPS, process recovery, physical release, Linux and G0-G5 acceptance remain OPEN. The approved 108-control/22-input hosted selection is unchanged and excludes these local cases. Exact prior proof references explicitly exclude the 15 superseded DATA entries and two replaced parser paths; unchanged roles are not relabelled as current execution. One helper-generation SyntaxError before file creation/task/command entry is retained separately and did not repeat qualified DATA. The [metadata plan](../qualification/signer-uncertainty-age-current-profile-plan.mjs) evaluates no application or installed package. See [the contract](SIGNER_INSPECTION_UNCERTAINTY_AGE.md).

## V88 explicit current signer-store inspection

The [V88 delta](../qualification/profiles/api-credit-application-source-v88.json) adds a mandatory current-store tag in signer-inspection input V3 and retains V1/V2 schema selection. The native source chooses exactly one fixed existing owner. The age-owner constructor projection now matches the actual three-field API. The existing closed V2 result stays NONE-authority; it does not authorize re-signing, submission or reservation release. Buyer 179/provider 104/union 245 sources now total 3,405,828 bytes. All 404 package rows and bare import edges are unchanged. 22 new and 925 affected DATA controls passed; 1,458 exact unchanged controls were retained, for 2,405 overall. This includes 2,323 application controls and 82 separate Linux-harness DATA controls. Two parser checks passed; 52 exact origins remain retained, for 54 parser proofs. One failed DATA fixture and a pre-task quota refusal are preserved. Native Linux/SQLite/SDK/core execution, physical release and all G0-G5 acceptance remain OPEN. The approved 108-control/22-input hosted selection is unchanged and excludes these local cases. The [metadata plan](../qualification/signer-store-profile-current-profile-plan.mjs) reads only exact profile references, not application or package source.

## V89 original observer before native file entry

The [V89 delta](../qualification/profiles/api-credit-application-source-v89.json) binds the explicit ACTIVATE observer filename and record key to the original retained funding tuple before file acquisition. The actual activation protocol remains responsible for authenticating evidence and admitting the grant. Buyer 179/provider 105/union 246 sources total 3,409,694 bytes; the buyer graph, all 404 package rows and bare import edges are unchanged. 22 new and 727 affected DATA controls passed; 1,704 exact controls were retained without reruns, for 2,453 overall (2,345 application plus 108 separate Linux-harness controls). Three parser checks passed; 51 exact parser origins were retained, for 54. No current DATA or parser failure occurred. Actual Linux/SQLite/SDK/core, physical release and G0-G5 acceptance remain unexecuted or OPEN. The approved 108-control/22-input hosted selection is unchanged and excludes these new local cases. The [metadata plan](../qualification/original-observer-admission-current-profile-plan.mjs) reads exact references only; provider orchestration and actual native acceptance remain outstanding.

## V90 explicit non-DP loopback operator selection

The [V90 delta](../qualification/profiles/api-credit-application-source-v90.json) binds an explicit non-DP V3 local read profile through the existing CLI, product selection and native wire/store owner. The same funding/service/read CA, three independent owned CA digests and deferred current guards remain required. V2 public routes and DP selection remain unchanged. Buyer 179/provider 105/union 246 sources total 3,416,427 bytes; provider graph, all 404 package rows and bare import edges are unchanged. 27 new and 1,019 affected DATA controls passed; 1,456 exact controls were retained without reruns, for 2,502 overall (2,372 application plus 130 separate Linux-harness controls). Four parser checks passed; 50 exact parser origins were retained, for 54. A preparation-only logical quota refusal started no task or Node process; the remaining groups were split within the unchanged 4 MiB quota. Actual Linux/SQLite/SDK/core, route isolation, physical release and G0-G5 acceptance remain unexecuted, NOT_ESTABLISHED or OPEN. The approved 108-control/22-input hosted selection is unchanged and excludes the new local cases. The [metadata plan](../qualification/non-dp-loopback-operator-current-profile-plan.mjs) reads exact references only. The native branch is source/parser reviewed; no authentic native fixture or local transport acceptance is established.

## Separate Linux V6 service authorization negative candidate

The V90 application source profile and current application graph remain unchanged: buyer 179/provider 105/union 246 sources, 3,416,427 bytes, 404 package rows and the same bare edges. The [Linux V6 harness](API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) adds three fixed service proof mutations between the existing buyer close and provider close, followed by the same persisted one-grant/100-execution verification. This is a separate qualification-harness delta; the [new local DATA proof](../qualification/linux-service-negative-acceptance.proof-manifest.json) does not change the application profile or establish native acceptance. 36 new pure DATA controls and two parser checks passed; 2,502 exact controls and 53 parser origins were retained without reruns, for 2,538 combined controls and 55 parser origins (2,372 application plus 166 separate harness controls). Preserve the initial passing candidate before a comment-only SHA-256 wording correction: two DATA commands ran, one supplies current DATA roles, and the two parser proofs retain their unchanged source bytes. Python compiled as source only. The approved 108-control/22-input CI, V90 application graph, all package rows and bare edges are unchanged; these new local cases are not added to CI. Native HTTPS/provider/SDK/core/SQLite, authentication, changed-offer/payment, concurrency, interruption and physical release remain unexecuted or NOT_ESTABLISHED; G0-G5 remain OPEN.

## V91 public-profile refusal before credential

The [V91 delta](../qualification/profiles/api-credit-application-source-v91.json) binds actual coordinator decoder facts and the sanitized CLI marker, plus a V7 source-only fixed changed-offer case before credential/provider entry. Empty credential EOF is not refusal evidence. V6 service-negative inputs and their original digest remain separate. Buyer 180/provider 105/union 247 sources total 3,418,989 bytes; provider graph, all 404 package rows and bare import edges are unchanged. 45 new and 858 affected DATA controls passed; 1,680 exact controls were retained without reruns, for 2,583 overall (2,402 application plus 181 separate Linux-harness controls). Three parser checks passed; 52 exact parser origins were retained, for 55. All three managed DATA tasks closed successfully within the unchanged 4 MiB task quota. Actual Linux/SQLite/SDK/core, public-offer refusal, different-payment handoff, concurrency/restart, physical release and G0-G5 acceptance remain unexecuted, NOT_ESTABLISHED or OPEN. The approved 108-control/22-input hosted selection is unchanged and excludes the new local cases. The [metadata plan](../qualification/public-profile-refusal-current-profile-plan.mjs) reads exact references only. The native branch is source/parser reviewed; no authentic native fixture, different-payment handoff or local transport acceptance is established.

## V92 funded custody failure before grant lookup

The [V92 delta](../qualification/profiles/api-credit-application-source-v92.json) retains HELD on the first funded handoff custody-read failure before claiming or opening the one grant query. Public original-input comparison still runs before custody; the same unclaimed flow accepts an explicit correction only while the retained application remains known. Existing unknown-borrower, known-return close and postquery rules remain. Buyer 180/provider 105/union 247 sources total 3,419,098 bytes; graph module counts, provider graph and all 404 package rows/bare import edges are unchanged. The same 18 focused DATA controls observed nine failures on the original source and passed after this narrow guard change; the failed command and its original source bytes remain retained. A further 1,045 affected controls passed. Retain 1,538 exact controls without reruns, for 2,601 overall (2,420 application plus 181 separate Linux-harness controls). One parser check passed; 54 exact parser origins remain, for 55. Four successful 4 MiB DATA tasks replace the unexecuted five-task plan through shared-input grouping, with identical cases/caps and the unchanged 16-command limit. Planned summed charged peaks fall by 4,146,872 bytes; this is not a measured disk reclaim. Actual native corrupted-store, Linux/SDK/core/SQLite, different-payment handoff, concurrency/restart, physical release and G0-G5 acceptance remain unexecuted, NOT_ESTABLISHED or OPEN. The approved 108-control/22-input hosted selection is unchanged and excludes the new local cases. The [metadata plan](../qualification/prequery-custody-hold-current-profile-plan.mjs) reads exact references only.

## V93 historical daily budget validation

The [V93 delta](../qualification/profiles/api-credit-application-source-v93.json) replaces repeated whole-row historical scans with ordered day events. Starts count before same-day ends are removed; unresolved originals never receive an end event. The state bytes, policy bounds, revisions, CAS and current-owner checks retain their contracts. Buyer 180/provider 105/union 247 sources total 3,419,513 bytes; module counts, provider graph and all 404 package rows/bare edges are unchanged. 24 new controls and 2,050 affected DATA controls passed; retain 551 exact controls without reruns, for 2,625 overall (2,444 application plus 181 separate Linux-harness controls). One parser check passed; 54 exact parser origins remain, for 55. The original and optimized source variants produced identical packets over the same 121 independent-reference vectors, including 1024 rows; the original command and source bytes remain retained and are not current-source proof. Six successful 4 MiB tasks replace an unexecuted eight-task packing, with unchanged cases/caps and the 16-command limit. Summed planned charged peaks fall by 7,262,228 bytes; no disk reclaim or native timing is measured. Stored bytes, schema, CAS and ownership checks remain unchanged. Native SDK/core/SQLite/HTTPS, concurrency/restart, physical release and all G0-G5 acceptance remain unexecuted, NOT_ESTABLISHED or OPEN. The approved 108-control/22-input hosted selection is unchanged and excludes new local cases. The [metadata plan](../qualification/spending-day-events-current-profile-plan.mjs) reads exact references only. The work bound follows from the source algorithm; it is not native throughput or latency qualification.
