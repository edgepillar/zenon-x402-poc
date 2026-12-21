<a name="linux-api-credit-cli-acceptance-harness-unexecuted-source-candidate"></a>

# Linux API-credit acceptance guide

The [Linux runner](../qualification/api-credit-linux-acceptance.py) drives the
[buyer](../src/api-credit-cli.js) and [provider](../src/issued-provider-cli.js)
through inherited POSIX FIFO descriptors. The clean run follows **one funding
payment, one grant and 100 distinct requests**. Replaying the first request
must preserve its result without another debit or execution. A fresh process
must recover the same 100 results.

**G1 and G2 remain open.** See [current evidence](../STATUS.md) and the
[acceptance criteria](ROADMAP.md#g1-deterministic-acceptance). The required
[108 CI checks](CURRENT_CAPACITY_QUALIFICATION_PROFILE_V3.md) run without
installed dependencies. The manual package workflow covers only the revision
and options selected for that run. Linux G1 still requires a native run.

## Choose a starting point

Use the [procedure index](#procedure-index) to find an individual command or check.

| Task | Where to start |
| --- | --- |
| Inspect a revision without installing packages | [Offline checks](#run-the-offline-checks) and [integration revision](#check-an-integration-revision-offline) |
| Interpret a package run or a failure in the 44 optional cases | [Hosted package admission](linux-acceptance/hosted.md#hosted-package-admission) and [suite results](linux-acceptance/hosted.md#optional-package-test-suites) |
| Check the installed dependencies on a selected host | [Catalogs, sources and installation](linux-acceptance/installation.md) |
| Review what the clean run must demonstrate | [Scenario](linux-acceptance/scenario.md), [request timing and store observations](linux-acceptance/history.md), [replay and reopen](linux-acceptance/recovery.md) |
| Prepare new synthetic inputs | [Fresh purchase](linux-acceptance/fresh.md#check-a-fresh-purchase-before-acquiring-a-task), [response collection](linux-acceptance/responses.md) and [staging](linux-acceptance/staging.md) |
| Review individual inputs before assembly | [Grant and requests](linux-acceptance/requests.md), [RPC and observer](linux-acceptance/rpc.md), [purchase](linux-acceptance/purchase.md) and [service channel](linux-acceptance/channel.md) |
| Check task ownership and preserve failed attempts | [Managed stores](linux-acceptance/stores.md) and [process evidence](linux-acceptance/execution.md) |

Run examples from the repository root. Keep private inputs and receipts
inside their approved task. The full Linux harness has not run. Native
execution remains disabled. Follow the separate approval limits for
installation, signing and each test. Use only synthetic test material.

## What a clean observation covers

Manifest v11 pins the original payment to four RPC routes and a separate
TLS frame for the local server. The runner checks the changed offer before
accepting credentials, then observes the provider journal, startup,
activation, close and three service refusals. It compares the provider
ledger, funding intake, payer history, spending budget and signer records
across fresh-process recovery.

Even a matching
`PUBLIC_OFFER_REFUSAL_PROVIDER_NEGATIVES_LEDGER_INTAKE_PAYER_SPENDING_AND_SIGNER_OBSERVATIONS_MATCHED`
result needs separate evidence for the remaining G1 cases, including
different payments and concurrency. The [v12 refusal](linux-acceptance/requests.md#refusal-before-activation)
uses a different selection. G2 requires the [interruption, signer, ownership
and release checks](ROADMAP.md#g2-critical-acceptance-ids).

## Run the offline checks

To check a first set of G1 inputs before selecting a Linux host, start
with the [fresh purchase example](linux-acceptance/fresh.md#check-a-fresh-purchase-before-acquiring-a-task).

Use Python 3.10 or later and Node 24 from the repository root. No package
installation or private fixtures are required.

Inspect the current selection before running the suites.

```sh
python3 -I -S -B scripts/test-linux-data.py --list-suites
```

The tab-separated output lists the file paths and minimum case counts
used by the driver. The `source-only` entries have a blank minimum. The
linker reads those eight files without running their tests. The listing
starts no child processes and reports no results. It covers this driver
only. The required V3 job and the durable job select tests separately.

Run the Linux DATA suites and simulated exchange together.

```sh
python3 -I -S -B scripts/test-linux-data.py
```

See the [DATA and recovery commands](linux-acceptance/offline.md) for
case counts, the simulated exchange and separate recovery checks. Use
the [full package plan](linux-acceptance/installation.md#check-the-full-package-selection-before-g1)
to check the selected source files without reading installed modules.

### Check an integration revision offline

Use a clean checkout with no ignored files. Set `SOURCE_REVISION` to the
full commit ID selected for review. For a PR merge set `VERIFY_PR_PARENTS`
to `true` and supply the event's `PR_BASE_REVISION` and `PR_HEAD_REVISION`.
The source check reads both parents in order from the commit object, even
in a shallow checkout. For a single revision, use the following commands
after setting `SOURCE_REVISION`. Keep the recorded source baseline in local history.

```sh
export SOURCE_REVISION
export VERIFY_PR_PARENTS=false
bash scripts/test-offline-integration.sh all
```

The combined command checks the candidate catalogs and static imports,
then compares the committed observation with both the recorded baseline
and the selected revision. An intermediate candidate may pass its own
check while the published observation is stale. The combined command
stops before any DATA suite in that case, including on PR merges.

A single `OFFLINE_INTEGRATION` result identifies the revision, tree, ordered
PR parents when selected, source baseline and digests of the committed
observation and source set. Read
`recovery.dataCases`, `recovery.simulatedCases` and `linux.dataCases` separately.
The command checks the same clean tree before and after each group.
A failure in either group withholds the entire success result.

For a narrower check, use one of the original modes.

```sh
bash scripts/test-offline-integration.sh source-tree
bash scripts/test-offline-integration.sh recovery-contracts
bash scripts/test-offline-integration.sh linux-behavior
```

The first command prints the selected Git tree ID. Each DATA command
checks the checkout before and after its run and releases one summary on
success. The integration selection runs the simulated exchange with
recovery. The Linux behavior selection covers the JavaScript DATA suites.
This runs the exchange once across both groups. The direct Python commands
above keep their original grouping.

The [integration workflow](../.github/workflows/integration.yml)
selects the combined command for pull requests targeting `main` and pushes
to `main`. After the command passes, the 15-minute offline job runs the
receipt tests, the 100-request preparation example and the complete
candidate example. It passes the checked Git tree ID to four preparation jobs.
Each requires that same revision, tree and selected parents before and
after its run. Each has a separate 15-minute budget. These checks have
separate exit results and do not add to the combined command's counts.

To reproduce the preparation selection locally, run all four groups or
omit `--shard` for the original single-process suite.

```sh
for shard in 1 2 3 4; do
  python3 -I -S -B qualification/api-credit-linux-clean-preparation.behavior.py --shard "$shard" || exit 1
done
```

Each job discovers the complete suite, checks for at least 360 unique
test IDs, sorts them and runs every fourth case starting at its own
one-based position. New cases enter the same partition automatically.
Skips, expected failures, unexpected successes and incomplete runs fail
the group. A single passing group covers only its own selection. The
matrix allows the other groups to finish if one fails.

The jobs require a successful Node version probe with the exact
selected version line. The checkout helper only prints the tree ID after
every Git command succeeds. The receipt tests read the job dependencies
and shard selection directly from the workflow. The original patch files
remain available for historical comparison. The existing capacity workflow
has its own scope.
The offline script does not install packages or launch a native suite.
Neither a local pass nor a clean source tree establishes hosted execution
or Linux product acceptance.

<a name="proposed-hosted-sqlite-and-durable-tests"></a>

### Hosted SQLite and durable tests

The `durable` job requires the offline job and all four preparation
groups to pass. On a fresh hosted Ubuntu runner with Node 24.19.0, it
checks the same revision and tree. For a pull request it also checks the
order of the merge parents. It runs the four-store reopen adapter, the
spending restart schedule and seven test files without installing packages.
The job requires the exact marker from each adapter and an independent
receipt and successful exit for each file.

The [reporter](../qualification/durable-integration-reporter.mjs) compares
the observed passes with the Node summary and a minimum for each file.
Four suites must also report specific passing tests. The reporter checks
their names, files and nesting, so unrelated passes cannot make up for a
missing case.

For a failed suite, `DURABLE_SUITE_FAIL case=N` identifies the first
failed top-level test in the selected file. Child numbers restart for each
parent. A failure diagnostic requires a matching terminal summary and
consistent event counts. A separate reader accepts at most 128 bytes and
checks the exact file and line. Missing or malformed output produces
`DURABLE_SUITE_UNCONFIRMED`. Neither diagnostic passes the job. The shell
requires both processes to exit successfully and the exact success line
before printing a pass. Raw test errors and names stay out of the log.

| Suite | Required results |
| --- | --- |
| SQLite store | Process exit before and after commit under the same restart test |
| Execution owner | Contention on the same original and on distinct originals, restart after preparation, fencing and callback entry, and exact replay after durable completion |
| Execution owner under a competing writer | Refusal before preparation, committed replay after reopen, refusal at both history and ledger capacity, and preservation of in-flight recovery and conflict results |
| HTTP session | Byte-identical replay without another debit |
| HTTP integration | Disconnect before and after persistence, six commit boundaries, identical request overlap, contention for the last grant unit, two holders sharing a request ID, and replay with a competing writer |

The [execution owner suite](../test/service-credit-durable-execution-owner.test.js)
requires at least 74 passes, including the five writer cases above.
Each required top-level test must pass once. The contention, SQLite commit
and disconnect tests must report their two children in the expected order.
The HTTP commit ambiguity test must report both sides of the commit for
preparation, fencing and completion, in that order. A second pass before
completion cannot substitute for the lost acknowledgement after completion.
The offline [reporter tests](../test/durable-integration-reporter.test.mjs)
exercise this decision with in-memory events only.

The [last-unit case](../qualification/service-credit-last-unit.fixture.mjs)
uses one grant of 100 units with room for 101 executions. It closes the
first writer after 50 successes and checks the complete snapshot on
reopen. Each HTTP session stays within the 64-start admission window
without waiting for a timer. At 99 successes the next callback holds the
last unit. A different request ID must leave the snapshot unchanged and
must not reach pricing or execution while that callback is pending.

Once the callback commits, the competing ID reaches pricing but has
insufficient credit. It must fail again on a fresh handle. The spare
execution slot keeps this case distinct from a full history. The first
and last original must replay without another pricing call, execution
or revision. The [memory-backed writer suite](../test/service-credit-ledger-writes.test.mjs)
also checks that an earlier writer stays quarantined after a peer commit.
The current writer can replay the earlier result and accept new work.

The HTTP version uses direct handlers, one mock settlement and
the same signed requests on retry. Both the in-flight and out-of-credit
refusals must return the private 503 response. The pricing counts and
ledger observations distinguish them. This schedule controls overlap at
callback entry. Physical SQLite, signature checks, process contention and
end-to-end G1 behavior still require separate execution evidence.

The [two-holder case](../qualification/service-credit-holder-isolation.fixture.mjs)
uses separate grants and the same request ID. It holds the first callback
open while the other holder attempts a fresh request. The second request
must leave both ledger and execution history unchanged. An explicit retry
after the first commit must produce a separate result. Each grant loses
exactly the cost of its own request. Fresh handles then replay both
results in reverse order.

The memory-backed writer suite runs this schedule with declared grants
and execution owners. The HTTP integration case adds two mock
settlements, scoped proof checks, SQLite handles and recorded-only replay.
It requires a 401 for both a foreign proof and the wrong holder's key,
including after reopen. It uses direct handlers without a listening socket.
This is a separate isolation case, outside the single-payment 100-call run.

The job requires separate approval for hosted runner storage,
physical SQLite, process and contention tests, synthetic keys and signatures,
and loopback HTTP. Each suite gets its own runner temporary directory.
The reopen and spending restart adapters each receive a separate fresh
directory as `SPV_TASK_SCRATCH`.
This is a hosted fixture path with no local task-storage lease. Some suites
create link fixtures. Keep them out of local managed scratch.
Hosted execution and Linux G1 acceptance each require separate evidence.

### Check the full package selection before G1

Use the [installation guide](linux-acceptance/installation.md) for package
and source verification. The [hosted guide](linux-acceptance/hosted.md)
covers admission, the eight runtime options, earlier failures and the
evidence required for each suite. The manual workflow and the issued
funding check below have different dependency selections.

### Issued funding POST and installed x402 core

The [offline tests](../test/issued-x402-bridge.test.mjs) exercise the client
and settlement bridges, the issued resource binding and the funding POST
route. They supply declared SDK callback arguments. They check route refusal,
one pending observation ending in success or budget exhaustion, and a
changed header before resuming with the original context. No installed
package, funding intake, signature, network or database is used.

The split case loads the two local application adapters with a
[callback fixture](../qualification/issued-x402-core.fixture.mjs) standing
in for the two x402 core imports. It checks the header in memory with
independent buyer and provider histories. Separate project tests simulate
the two guards and check missing loads and late refusals. These local
checks do not run the hosted process pipeline or load the installed SDK.

The [issued-interop job](../.github/workflows/integration.yml) follows the
offline checks and all four preparation groups. It needs separate authorization
for hosted staging, registry access and installed-package execution.
The [project builder](../qualification/issued-x402-project.mjs)
selects the application imports from the same checked tree and derives an
isolated npm project from the locked core 2.23.0 and Zod 3.25.76 rows.
Installation runs outside the checkout with lifecycle scripts disabled.
The verifier checks the staged sources and 22 cataloged package files.
The Node read list is limited to these selected inputs. After successful
staging, an independent step repeats the byte checks and compares the digest
of the ordered read list, including when the test fails. The checkout check
also runs after an installation or verification failure if the initial tree
check passed. Cancellation can interrupt either check. The job prints its
success marker only after the test and both final checks pass.

The [installed entry](../qualification/issued-x402-installed.mjs)
processes a synthetic issued challenge with the official client and server.
It supplies the issued frame directly because an extra unpaid request
would consume the one server context. A changed tag must be refused before
the original paid request. A pending response permits one observation and
no second first settlement. This uses declared HTTP fields and a local
facilitator. No TLS, real transaction, grant, service delivery, ordinary
installed namespace or G1 acceptance is established.

## Procedure index

These links also preserve section addresses from the single-file guide.
The [qualification history](QUALIFICATION_HISTORY.md) retains earlier
evidence and its original scope.

### [Offline checks and recovery contracts](linux-acceptance/offline.md)

- <a name="lost-service-response-on-memory-ports"></a>[Lost service response on memory ports](linux-acceptance/offline.md#lost-service-response-on-memory-ports)
- <a name="interrupted-buyer-output-on-memory-ports"></a>[Interrupted buyer output on memory ports](linux-acceptance/offline.md#interrupted-buyer-output-on-memory-ports)
- <a name="measure-the-encoded-ledger-on-memory-ports"></a>[Measure the encoded ledger on memory ports](linux-acceptance/offline.md#measure-the-encoded-ledger-on-memory-ports)
- <a name="check-the-recovery-contracts-separately"></a>[Check the recovery contracts separately](linux-acceptance/offline.md#check-the-recovery-contracts-separately)
- <a name="two-spending-writers-and-a-fresh-owner"></a>[Two spending writers and a fresh owner](linux-acceptance/offline.md#two-spending-writers-and-a-fresh-owner)

### [Package checks on a selected host](linux-acceptance/installation.md)

- <a name="check-runtime-dependencies-before-installing-packages"></a>[Check runtime dependencies before installing packages](linux-acceptance/installation.md#check-runtime-dependencies-before-installing-packages)
- <a name="compare-a-pre-existing-npm-tree-from-another-checkout"></a>[Compare a pre-existing npm tree from another checkout](linux-acceptance/installation.md#compare-a-pre-existing-npm-tree-from-another-checkout)
- <a name="check-the-eight-suite-imports-against-an-existing-installation"></a>[Check the eight suite imports against an existing installation](linux-acceptance/installation.md#check-the-eight-suite-imports-against-an-existing-installation)
- <a name="check-the-lock-produced-by-a-fresh-npm-installation"></a>[Check the lock produced by a fresh npm installation](linux-acceptance/installation.md#check-the-lock-produced-by-a-fresh-npm-installation)
- <a name="reserve-package-evidence-before-foreground-capture"></a>[Reserve package evidence before foreground capture](linux-acceptance/installation.md#reserve-package-evidence-before-foreground-capture)
- <a name="check-both-admissions-on-the-selected-linux-host"></a>[Check both admissions on the selected Linux host](linux-acceptance/installation.md#check-both-admissions-on-the-selected-linux-host)
- <a name="check-installed-module-links-before-evaluating-packages"></a>[Check installed module links before evaluating packages](linux-acceptance/installation.md#check-installed-module-links-before-evaluating-packages)
- <a name="check-installed-exports-on-the-selected-linux-host"></a>[Check installed exports on the selected Linux host](linux-acceptance/installation.md#check-installed-exports-on-the-selected-linux-host)
- <a name="check-both-cli-decoders-on-the-selected-linux-host"></a>[Check both CLI decoders on the selected Linux host](linux-acceptance/installation.md#check-both-cli-decoders-on-the-selected-linux-host)
- <a name="check-both-applications-on-one-installation"></a>[Check both applications on one installation](linux-acceptance/installation.md#check-both-applications-on-one-installation)

### [Hosted package checks and runtime tests](linux-acceptance/hosted.md)

- <a name="hosted-package-admission"></a>[Hosted package admission](linux-acceptance/hosted.md#hosted-package-admission)
- <a name="exchange-an-issued-post-across-the-two-package-catalogs"></a>[Exchange an issued POST across the two package catalogs](linux-acceptance/hosted.md#exchange-an-issued-post-across-the-two-package-catalogs)
- <a name="check-deferred-imports-through-public-asset-resolution"></a>[Check deferred imports through public asset resolution](linux-acceptance/hosted.md#check-deferred-imports-through-public-asset-resolution)
- <a name="check-the-installed-buyer-cli-before-supplying-a-key"></a>[Check the installed buyer CLI before supplying a key](linux-acceptance/hosted.md#check-the-installed-buyer-cli-before-supplying-a-key)
- <a name="check-the-installed-provider-cli-before-supplying-tls-material"></a>[Check the installed provider CLI before supplying TLS material](linux-acceptance/hosted.md#check-the-installed-provider-cli-before-supplying-tls-material)
- <a name="optional-package-test-suites"></a>[Optional package test suites](linux-acceptance/hosted.md#optional-package-test-suites)

### [Funding, grant and service execution](linux-acceptance/scenario.md)

- <a name="exact-scenario"></a>[Exact scenario](linux-acceptance/scenario.md#exact-scenario)

### [Request timing and storage observations](linux-acceptance/history.md)


### [Recovery and stopped ledger inspection](linux-acceptance/recovery.md)

- <a name="reopen-all-100-originals-in-one-reader"></a>[Reopen all 100 originals in one reader](linux-acceptance/recovery.md#reopen-all-100-originals-in-one-reader)
- <a name="model-restoration-during-execution-fencing"></a>[Model restoration during execution fencing](linux-acceptance/recovery.md#model-restoration-during-execution-fencing)
- <a name="revalidating-a-proposed-ledger-write"></a>[Revalidating a proposed ledger write](linux-acceptance/recovery.md#revalidating-a-proposed-ledger-write)
- <a name="repeated-charge-terms-during-restore"></a>[Repeated charge terms during restore](linux-acceptance/recovery.md#repeated-charge-terms-during-restore)
- <a name="compare-process-costs-and-file-sizes"></a>[Compare process costs and file sizes](linux-acceptance/recovery.md#compare-process-costs-and-file-sizes)
- <a name="read-individual-process-times"></a>[Read individual process times](linux-acceptance/recovery.md#read-individual-process-times)
- <a name="locate-startup-costs"></a>[Locate startup costs](linux-acceptance/recovery.md#locate-startup-costs)
- <a name="read-the-total-run-time"></a>[Read the total run time](linux-acceptance/recovery.md#read-the-total-run-time)
- <a name="reading-the-stopped-provider-ledger"></a>[Reading the stopped provider ledger](linux-acceptance/recovery.md#reading-the-stopped-provider-ledger)

### [Grant, request and handoff planning](linux-acceptance/requests.md)

- <a name="plan-the-clean-grant-before-preparing-service-requests"></a>[Plan the clean grant before preparing service requests](linux-acceptance/requests.md#plan-the-clean-grant-before-preparing-service-requests)
- <a name="plan-the-100-original-service-requests"></a>[Plan the 100 original service requests](linux-acceptance/requests.md#plan-the-100-original-service-requests)
- <a name="generate-the-four-funding-exchanges-from-the-request-plan"></a>[Generate the four funding exchanges from the request plan](linux-acceptance/requests.md#generate-the-four-funding-exchanges-from-the-request-plan)
- <a name="derive-the-prepare-and-commit-inputs"></a>[Derive the prepare and commit inputs](linux-acceptance/requests.md#derive-the-prepare-and-commit-inputs)
- <a name="size-the-full-buyer-channel-before-collecting-service-proofs"></a>[Size the full buyer channel before collecting service proofs](linux-acceptance/requests.md#size-the-full-buyer-channel-before-collecting-service-proofs)
- <a name="prepare-the-buyer-transcript"></a>[Prepare the buyer transcript](linux-acceptance/requests.md#prepare-the-buyer-transcript)
- <a name="plan-a-different-payment-handoff"></a>[Plan a different-payment handoff](linux-acceptance/requests.md#plan-a-different-payment-handoff)
- <a name="bind-the-refusal-to-the-complete-reference"></a>[Bind the refusal to the complete reference](linux-acceptance/requests.md#bind-the-refusal-to-the-complete-reference)
- <a name="rehearse-the-handoff-refusal-in-memory"></a>[Rehearse the handoff refusal in memory](linux-acceptance/requests.md#rehearse-the-handoff-refusal-in-memory)
- <a name="assemble-and-stage-a-separate-handoff-refusal"></a>[Assemble and stage a separate handoff refusal](linux-acceptance/requests.md#assemble-and-stage-a-separate-handoff-refusal)
- <a name="refusal-before-activation"></a>[Refusal before activation](linux-acceptance/requests.md#refusal-before-activation)
- <a name="stopped-provider-after-a-refused-handoff"></a>[Stopped provider after a refused handoff](linux-acceptance/requests.md#stopped-provider-after-a-refused-handoff)

### [RPC responses and observer inputs](linux-acceptance/rpc.md)

- <a name="prepare-the-clean-rpc-fixture"></a>[Prepare the clean RPC fixture](linux-acceptance/rpc.md#prepare-the-clean-rpc-fixture)
- <a name="prepare-a-stable-rpc-cycle-from-observations"></a>[Prepare a stable RPC cycle from observations](linux-acceptance/rpc.md#prepare-a-stable-rpc-cycle-from-observations)
- <a name="generate-provider-lookups-from-the-retained-transaction"></a>[Generate provider lookups from the retained transaction](linux-acceptance/rpc.md#generate-provider-lookups-from-the-retained-transaction)
- <a name="prepare-buyer-and-rpc-files-together"></a>[Prepare buyer and RPC files together](linux-acceptance/rpc.md#prepare-buyer-and-rpc-files-together)
- <a name="build-the-clean-files-from-two-base-profiles"></a>[Build the clean files from two base profiles](linux-acceptance/rpc.md#build-the-clean-files-from-two-base-profiles)
- <a name="try-the-clean-preparation-example-offline"></a>[Try the clean preparation example offline](linux-acceptance/rpc.md#try-the-clean-preparation-example-offline)
- <a name="plan-the-unsigned-observer-request"></a>[Plan the unsigned observer request](linux-acceptance/rpc.md#plan-the-unsigned-observer-request)
- <a name="prepare-the-observer-from-retained-replies"></a>[Prepare the observer from retained replies](linux-acceptance/rpc.md#prepare-the-observer-from-retained-replies)
- <a name="prepare-linux-host-values-before-building-the-profiles"></a>[Prepare Linux host values before building the profiles](linux-acceptance/rpc.md#prepare-linux-host-values-before-building-the-profiles)

### [Candidate manifest and synthetic purchase](linux-acceptance/purchase.md)

- <a name="assemble-the-clean-candidate-manifest"></a>[Assemble the clean candidate manifest](linux-acceptance/purchase.md#assemble-the-clean-candidate-manifest)
- <a name="build-a-clean-candidate-from-one-private-selection"></a>[Build a clean candidate from one private selection](linux-acceptance/purchase.md#build-a-clean-candidate-from-one-private-selection)
- <a name="try-a-custom-g1-workload-in-memory"></a>[Try a custom G1 workload in memory](linux-acceptance/purchase.md#try-a-custom-g1-workload-in-memory)
- <a name="derive-storage-paths-for-a-fresh-task"></a>[Derive storage paths for a fresh task](linux-acceptance/purchase.md#derive-storage-paths-for-a-fresh-task)
- <a name="generate-both-task-profiles-from-one-scenario"></a>[Generate both task profiles from one scenario](linux-acceptance/purchase.md#generate-both-task-profiles-from-one-scenario)
- <a name="prepare-the-buyer-challenge-before-funding"></a>[Prepare the buyer challenge before funding](linux-acceptance/purchase.md#prepare-the-buyer-challenge-before-funding)
- <a name="prepare-the-unsigned-funding-block"></a>[Prepare the unsigned funding block](linux-acceptance/purchase.md#prepare-the-unsigned-funding-block)
- <a name="review-the-synthetic-commit-pins-before-assembly"></a>[Review the synthetic commit pins before assembly](linux-acceptance/purchase.md#review-the-synthetic-commit-pins-before-assembly)
- <a name="assemble-the-synthetic-original-payment"></a>[Assemble the synthetic original payment](linux-acceptance/purchase.md#assemble-the-synthetic-original-payment)
- <a name="prepare-the-unsigned-grant-lookup"></a>[Prepare the unsigned grant lookup](linux-acceptance/purchase.md#prepare-the-unsigned-grant-lookup)
- <a name="reuse-the-unsigned-selection-for-the-grant-lookup"></a>[Reuse the unsigned selection for the grant lookup](linux-acceptance/purchase.md#reuse-the-unsigned-selection-for-the-grant-lookup)
- <a name="assemble-a-purchase-with-synthetic-observer-pages"></a>[Assemble a purchase with synthetic observer pages](linux-acceptance/purchase.md#assemble-a-purchase-with-synthetic-observer-pages)

### [Service and observer message assembly](linux-acceptance/channel.md)

- <a name="plan-service-requests-from-the-task-templates"></a>[Plan service requests from the task templates](linux-acceptance/channel.md#plan-service-requests-from-the-task-templates)
- <a name="plan-the-channel-from-one-synthetic-purchase"></a>[Plan the channel from one synthetic purchase](linux-acceptance/channel.md#plan-the-channel-from-one-synthetic-purchase)
- <a name="plan-the-task-channel-before-collecting-headers"></a>[Plan the task channel before collecting headers](linux-acceptance/channel.md#plan-the-task-channel-before-collecting-headers)
- <a name="build-synthetic-observer-pages"></a>[Build synthetic observer pages](linux-acceptance/channel.md#build-synthetic-observer-pages)
- <a name="prepare-unsigned-service-batches"></a>[Prepare unsigned service batches](linux-acceptance/channel.md#prepare-unsigned-service-batches)
- <a name="prepare-unsigned-capability-messages"></a>[Prepare unsigned capability messages](linux-acceptance/channel.md#prepare-unsigned-capability-messages)
- <a name="plan-the-observer-timing"></a>[Plan the observer timing](linux-acceptance/channel.md#plan-the-observer-timing)
- <a name="prepare-the-observer-message"></a>[Prepare the observer message](linux-acceptance/channel.md#prepare-the-observer-message)
- <a name="assemble-the-reviewed-channel-in-one-command"></a>[Assemble the reviewed channel in one command](linux-acceptance/channel.md#assemble-the-reviewed-channel-in-one-command)
- <a name="stage-the-complete-channel-output"></a>[Stage the complete channel output](linux-acceptance/channel.md#stage-the-complete-channel-output)
- <a name="assemble-a-candidate-from-a-reviewed-service-plan"></a>[Assemble a candidate from a reviewed service plan](linux-acceptance/channel.md#assemble-a-candidate-from-a-reviewed-service-plan)
- <a name="stage-the-reviewed-manifest-and-fourteen-texts-together"></a>[Stage the reviewed manifest and fourteen texts together](linux-acceptance/channel.md#stage-the-reviewed-manifest-and-fourteen-texts-together)

### [Fresh purchase and managed task preparation](linux-acceptance/fresh.md)

- <a name="check-a-fresh-task-before-collecting-responses"></a>[Check a fresh task before collecting responses](linux-acceptance/fresh.md#check-a-fresh-task-before-collecting-responses)
- <a name="space-checks-during-fixture-collection"></a>[Space checks during fixture collection](linux-acceptance/fresh.md#space-checks-during-fixture-collection)
- <a name="check-a-fresh-purchase-before-acquiring-a-task"></a>[Check a fresh purchase before acquiring a task](linux-acceptance/fresh.md#check-a-fresh-purchase-before-acquiring-a-task)
- <a name="start-with-public-fixture-identities-and-a-funding-window"></a>[Start with public fixture identities and a funding window](linux-acceptance/fresh.md#start-with-public-fixture-identities-and-a-funding-window)
- <a name="rehearse-a-new-public-selection-and-capture-the-pair-in-one-command"></a>[Rehearse a new public selection and capture the pair in one command](linux-acceptance/fresh.md#rehearse-a-new-public-selection-and-capture-the-pair-in-one-command)
- <a name="try-the-version-3-rehearsal-in-memory"></a>[Try the version 3 rehearsal in memory](linux-acceptance/fresh.md#try-the-version-3-rehearsal-in-memory)
- <a name="choose-disk-limits-and-confirmation-timing-in-version-4"></a>[Choose disk limits and confirmation timing in version 4](linux-acceptance/fresh.md#choose-disk-limits-and-confirmation-timing-in-version-4)
- <a name="convert-a-reviewed-template-to-the-private-input-pair"></a>[Convert a reviewed template to the private input pair](linux-acceptance/fresh.md#convert-a-reviewed-template-to-the-private-input-pair)
- <a name="rehearse-all-17-inputs-from-a-fresh-purchase"></a>[Rehearse all 17 inputs from a fresh purchase](linux-acceptance/fresh.md#rehearse-all-17-inputs-from-a-fresh-purchase)
- <a name="rehearse-a-fresh-payment-mismatch"></a>[Rehearse a fresh payment mismatch](linux-acceptance/fresh.md#rehearse-a-fresh-payment-mismatch)
- <a name="prepare-a-complete-purchase-before-opening-a-task"></a>[Prepare a complete purchase before opening a task](linux-acceptance/fresh.md#prepare-a-complete-purchase-before-opening-a-task)
- <a name="reserve-a-staged-check-in-the-original-task"></a>[Reserve a staged check in the original task](linux-acceptance/fresh.md#reserve-a-staged-check-in-the-original-task)
- <a name="defer-the-clean-store-reservation-until-the-start-window"></a>[Defer the clean store reservation until the start window](linux-acceptance/fresh.md#defer-the-clean-store-reservation-until-the-start-window)
- <a name="prepare-a-payment-mismatch-before-opening-a-task"></a>[Prepare a payment mismatch before opening a task](linux-acceptance/fresh.md#prepare-a-payment-mismatch-before-opening-a-task)
- <a name="stage-a-rehearsed-public-selection-in-the-owner"></a>[Stage a rehearsed public selection in the owner](linux-acceptance/fresh.md#stage-a-rehearsed-public-selection-in-the-owner)
- <a name="prepare-all-17-inputs-in-one-fresh-task"></a>[Prepare all 17 inputs in one fresh task](linux-acceptance/fresh.md#prepare-all-17-inputs-in-one-fresh-task)
- <a name="prepare-a-different-payment-refusal-from-an-unsigned-selection"></a>[Prepare a different-payment refusal from an unsigned selection](linux-acceptance/fresh.md#prepare-a-different-payment-refusal-from-an-unsigned-selection)

### [Fixture generation from reviewed responses](linux-acceptance/responses.md)

- <a name="prepare-a-first-clean-fixture-set-from-the-unsigned-selection"></a>[Prepare a first clean fixture set from the unsigned selection](linux-acceptance/responses.md#prepare-a-first-clean-fixture-set-from-the-unsigned-selection)
- <a name="check-provider-observations-before-the-first-response"></a>[Check provider observations before the first response](linux-acceptance/responses.md#check-provider-observations-before-the-first-response)
- <a name="collect-the-reviewed-responses"></a>[Collect the reviewed responses](linux-acceptance/responses.md#collect-the-reviewed-responses)
- <a name="collect-service-batches-separately-from-the-observer"></a>[Collect service batches separately from the observer](linux-acceptance/responses.md#collect-service-batches-separately-from-the-observer)
- <a name="prepare-the-clean-fixture-set-from-retained-responses"></a>[Prepare the clean fixture set from retained responses](linux-acceptance/responses.md#prepare-the-clean-fixture-set-from-retained-responses)
- <a name="prepare-managed-funding-from-a-retained-response"></a>[Prepare managed funding from a retained response](linux-acceptance/responses.md#prepare-managed-funding-from-a-retained-response)
- <a name="prepare-the-managed-purchase-from-the-reviewed-block"></a>[Prepare the managed purchase from the reviewed block](linux-acceptance/responses.md#prepare-the-managed-purchase-from-the-reviewed-block)
- <a name="plan-the-remaining-messages-before-acquiring-a-task"></a>[Plan the remaining messages before acquiring a task](linux-acceptance/responses.md#plan-the-remaining-messages-before-acquiring-a-task)
- <a name="bind-the-reviewed-messages-to-a-fresh-v11-task"></a>[Bind the reviewed messages to a fresh v11 task](linux-acceptance/responses.md#bind-the-reviewed-messages-to-a-fresh-v11-task)
- <a name="generate-the-complete-fixture-set-in-one-managed-task"></a>[Generate the complete fixture set in one managed task](linux-acceptance/responses.md#generate-the-complete-fixture-set-in-one-managed-task)
- <a name="generate-a-handoff-refusal-in-its-own-managed-task"></a>[Generate a handoff refusal in its own managed task](linux-acceptance/responses.md#generate-a-handoff-refusal-in-its-own-managed-task)
- <a name="assemble-service-proofs-from-retained-message-responses"></a>[Assemble service proofs from retained message responses](linux-acceptance/responses.md#assemble-service-proofs-from-retained-message-responses)
- <a name="use-raw-responses-for-both-service-and-observer-messages"></a>[Use raw responses for both service and observer messages](linux-acceptance/responses.md#use-raw-responses-for-both-service-and-observer-messages)

### [Staging and retained funding](linux-acceptance/staging.md)

- <a name="prepare-a-candidate-on-the-selected-installation"></a>[Prepare a candidate on the selected installation](linux-acceptance/staging.md#prepare-a-candidate-on-the-selected-installation)
- <a name="assemble-all-seventeen-synthetic-inputs-and-the-manifest"></a>[Assemble all seventeen synthetic inputs and the manifest](linux-acceptance/staging.md#assemble-all-seventeen-synthetic-inputs-and-the-manifest)
- <a name="assemble-and-stage-the-fourteen-clean-text-files"></a>[Assemble and stage the fourteen clean text files](linux-acceptance/staging.md#assemble-and-stage-the-fourteen-clean-text-files)
- <a name="clean-acceptance-with-retained-funding-spv"></a>[Clean acceptance with retained funding SPV](linux-acceptance/staging.md#clean-acceptance-with-retained-funding-spv)

### [Staged checks and store ownership](linux-acceptance/stores.md)

- <a name="check-staged-proofs-before-starting-the-applications"></a>[Check staged proofs before starting the applications](linux-acceptance/stores.md#check-staged-proofs-before-starting-the-applications)
- <a name="check-a-staged-offer-refusal-before-opening-stores"></a>[Check a staged offer refusal before opening stores](linux-acceptance/stores.md#check-a-staged-offer-refusal-before-opening-stores)
- <a name="stop-after-creating-the-managed-payer"></a>[Stop after creating the managed payer](linux-acceptance/stores.md#stop-after-creating-the-managed-payer)
- <a name="initialize-the-empty-provider-journal-under-task-ownership"></a>[Initialize the empty provider journal under task ownership](linux-acceptance/stores.md#initialize-the-empty-provider-journal-under-task-ownership)
- <a name="allocate-both-fresh-provider-stores-before-their-first-writes"></a>[Allocate both fresh provider stores before their first writes](linux-acceptance/stores.md#allocate-both-fresh-provider-stores-before-their-first-writes)
- <a name="reserve-the-managed-store-channels"></a>[Reserve the managed store channels](linux-acceptance/stores.md#reserve-the-managed-store-channels)
- <a name="inspect-an-unconfirmed-journal-exchange"></a>[Inspect an unconfirmed journal exchange](linux-acceptance/stores.md#inspect-an-unconfirmed-journal-exchange)
- <a name="allocate-provider-stores"></a>[Allocate provider stores](linux-acceptance/stores.md#allocate-provider-stores)
- <a name="observe-temporary-sqlite-journal-names-and-sample-logical-sizes"></a>[Observe temporary SQLite journal names and sample logical sizes](linux-acceptance/stores.md#observe-temporary-sqlite-journal-names-and-sample-logical-sizes)
- <a name="check-free-space-during-managed-execution-and-retention"></a>[Check free space during managed execution and retention](linux-acceptance/stores.md#check-free-space-during-managed-execution-and-retention)
- <a name="retain-stopped-stores-under-task-ownership"></a>[Retain stopped stores under task ownership](linux-acceptance/stores.md#retain-stopped-stores-under-task-ownership)

### [Process evidence, invocation and failure handling](linux-acceptance/execution.md)

- <a name="reserve-process-evidence-for-a-full-candidate"></a>[Reserve process evidence for a full candidate](linux-acceptance/execution.md#reserve-process-evidence-for-a-full-candidate)
- <a name="future-managed-invocation"></a>[Future managed invocation](linux-acceptance/execution.md#future-managed-invocation)
- <a name="ownership-bounds-and-preserved-failures"></a>[Ownership, bounds and preserved failures](linux-acceptance/execution.md#ownership-bounds-and-preserved-failures)
- <a name="v6-selected-service-authorization-negatives-unexecuted"></a>[V6 selected service authorization negatives (unexecuted)](linux-acceptance/execution.md#v6-selected-service-authorization-negatives-unexecuted)
- <a name="v7-public-offer-refusal-before-provider-or-credential-unexecuted"></a>[V7 public-offer refusal before provider or credential (unexecuted)](linux-acceptance/execution.md#v7-public-offer-refusal-before-provider-or-credential-unexecuted)
