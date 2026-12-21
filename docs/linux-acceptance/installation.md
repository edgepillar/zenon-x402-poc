# Package checks on a selected host

[Linux acceptance guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [Current status](../../STATUS.md)

Start with the source plan. Check both application catalogs against the same installation before evaluating dependencies. For GitHub Actions, see the [hosted workflow](hosted.md).

Run examples from the repository root. Native G1 acceptance remains open.

- [Check the full package selection before G1](#check-the-full-package-selection-before-g1)
  - [Check runtime dependencies before installing packages](#check-runtime-dependencies-before-installing-packages)
  - [Compare a pre-existing npm tree from another checkout](#compare-a-pre-existing-npm-tree-from-another-checkout)
  - [Check the eight suite imports against an existing installation](#check-the-eight-suite-imports-against-an-existing-installation)
  - [Check the lock produced by a fresh npm installation](#check-the-lock-produced-by-a-fresh-npm-installation)
  - [Reserve package evidence before foreground capture](#reserve-package-evidence-before-foreground-capture)
  - [Check both admissions on the selected Linux host](#check-both-admissions-on-the-selected-linux-host)
  - [Check installed module links before evaluating packages](#check-installed-module-links-before-evaluating-packages)
  - [Check installed exports on the selected Linux host](#check-installed-exports-on-the-selected-linux-host)
  - [Check both CLI decoders on the selected Linux host](#check-both-cli-decoders-on-the-selected-linux-host)
  - [Check both applications on one installation](#check-both-applications-on-one-installation)

## Check the full package selection before G1

The [source plan](../../qualification/full-package-smoke.mjs) checks the
reviewed lock digest, both catalog pins and every selected local source.
It requires the same ordered 404 package rows in both catalogs, including
77 package manifests. It also counts nine buyer and four provider imports
whose callers and targets occur in their respective catalogs. This command
reads no installed files and performs no package resolution.

```sh
node --no-addons --no-experimental-sqlite qualification/full-package-smoke.mjs --plan
```

To catch a missing named import or re-export even when the target file
exists, link each role's source modules before installation. Use a Node 24
runtime with the experimental VM module APIs enabled.

```sh
node --no-addons --no-experimental-sqlite --experimental-vm-modules --permission \
  --allow-fs-read=src --allow-fs-read=qualification \
  --allow-fs-read=scripts/x402-runtime-dependency-contract.mjs \
  --allow-fs-read=package.json --allow-fs-read=package-lock.json \
  qualification/full-package-smoke.mjs --link-sources
```

Expect `APPLICATION_SOURCES_LINKED` and the following request counts.
Modules shared by both roles count once per role.

| Role | Source modules | Static relative | Static builtin | Static package | Deferred package | Deferred local |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Buyer | 182 | 487 | 341 | 5 | 4 | 25 |
| Provider | 108 | 325 | 220 | 1 | 3 | 3 |
| RPC server | 72 | 178 | 127 | 1 | Out of scope | Out of scope |
| Clean G1 helper programs (combined) | 135 | 426 | 278 | 0 | 3 | 8 |

V8 links the checked source bytes in separate module maps without
evaluating application code. Static relative requests from each role stay
within its catalog. Package requests must match the declaring parent. The check uses
export names from selected Node builtins and stand-ins for SQLite
(`DatabaseSync`) and the packages. The two x402 adapters bind four names
that the installed probe checks later. Package namespace imports alone
cannot establish that a particular export exists. This source check reads no installed
bytes and cannot establish package admission.

V8 reports only static requests. For each role the linker also checks the
literal SDK, Ed25519 and SHA-512 imports in the payment module. The buyer
has a second SDK import in the operator key module. Separate in-memory
modules link the corresponding namespace imports and the named `sha512`
import from each original caller. The dynamic calls stay unevaluated.
Changes to the declaration forms need review. A failure at `deferred-N` identifies
the caller by source row. At `coverage`, check for unused catalog entries
or a change in the number of deferred package imports.

For each CLI, the first local call loads its own package gate. The gate
pins its catalog, so the linker handles the gate and shared source guard
separately at `bootstrap`. Their modules and static imports are outside
the table totals. Only the corresponding CLI may reach that gate. All
other deferred local targets must belong to the caller's catalog.

At `local-N`, count literal relative calls from one in catalog and source
order, including repeated targets. Check the target path and the linked
export names for destructured bindings, aliases and direct namespace
reads. The buyer's package entry load needs no export. At `local-coverage`,
compare the ordered caller, specifier, whitespace-free binding and export
reads against the reviewed selection. This catches a dropped call or a
substitution even when the replacement name exists. These checks cover
the selected declaration forms. They cannot establish runtime values,
call order or a `READY` result.

The [RPC server](../../qualification/api-credit-linux-rpc-server.mjs) runs in
a separate process during G1. The linker starts at that file and follows
its static imports to the transcript fixture and 70 modules from the two
catalogs. A shared source must have identical contents in both catalogs.
The only package request allowed in this graph is the server's direct
import of `../node_modules/ws/wrapper.mjs`. Before installation, a stand-in
supplies the name `WebSocketServer`. No listener starts and no TLS input
is needed. For `rpc-parse-N`, `rpc-resolve-N` and `rpc-link-N`, count in
discovery order, starting with the server at one. `rpc-inputs` covers the
shared sources, fixture and required wrapper request.

The `probes` result covers the five helper entries in the order below.
They share one link map, separate from the applications and RPC server.
The eight deferred local imports cover the payer, observer and ledger
owners. Payer setup also checks one deferred builtin, `node:fs`, for
`lstatSync`. It never calls the function.

| Entry | Deferred calls in source order |
| --- | --- |
| 1. Acceptance preflight | None directly |
| 2. Payer setup | Filesystem lookup and the V6 store factory under its local alias |
| 3. Observer preparation | Observer store and observation producer |
| 4. Service negatives | None directly |
| 5. Ledger probe | Spending reader, service ledger, two intake reads and V6 history reader |

For `probes-parse-N`, `probes-resolve-N`, `probes-deferred-N` and
`probes-link-N`, count the five entries first, then dependencies in
discovery order. For `probes-local-N`, count the nine calls in the table,
including the builtin. A missing dependency can also stop at
`probes-coverage`. At `probes-local-coverage`, compare both the target
and binding of each call, including repeated reads. The three deferred
package imports come from the payment module shared by both catalogs.
This check excludes the separate retained-funding SPV entry and does
not open stores, construct fixtures or run the helpers.

A `source-vm` failure indicates missing VM APIs or flags. For each role,
`parse-N` and `resolve-N` identify the source being parsed or its imports.
`link-N` identifies the root being linked. A missing export may be deeper
in that graph. Count from one among the role's `src/` rows in catalog order.

Before installing anything, retain `sourcePinsSha256` from the reviewed
[`--source-pin-plan`](purchase.md#assemble-the-clean-candidate-manifest) output. On a separately
authorized installation, check the selected files with that value before
preparing the 17 candidate fixtures. Use `--retained-funding` at the end
of **both** commands when selecting the retained plan.

```sh
python3 -I -S -B qualification/api-credit-linux-acceptance.py --source-pin-plan
# Set REVIEWED_SOURCE_PINS_SHA256 to the digest retained before installation.
python3 -I -S -B qualification/api-credit-linux-acceptance.py \
  --check-installed-packages --source-pins-sha256 "${REVIEWED_SOURCE_PINS_SHA256:?}"
```

The reader first matches the local plan to the supplied digest. It then
uses the same file and package scope checks as `--check-candidate`. Both
catalogs must select the same ordered 404 files, including 77 manifests.
The current selection covers 2,032,787 package bytes. Each role also
checks 66 places under `node_modules` where no additional `package.json`
may be present. The command needs no runtime binary, working stores,
TLS material or credentials. It never imports the installed modules.

The source plan checks that both catalogs agree on the format of each
shared package file. It checks fixed extensions directly (`.mjs`,
`.cjs`, `.json`). For the 312 `.js` files, the installation check
uses the nearest selected `package.json` inside the dependency. An
absent `type` means CommonJS in this selection. For example, the
`esm` directory in `@noble/hashes` has its own module declaration.
An enclosing dependency cannot supply a missing declaration across a
`node_modules` boundary. The check uses the same verified manifest
bytes even when the module comes first in the list.

On `PACKAGE_NNN_MANIFEST`, inspect the manifest at that position for
invalid UTF-8, JSON, object shape or an unsupported `type`. On
`PACKAGE_NNN_FORMAT`, inspect the JavaScript file at that position,
its nearest selected manifest and the catalog format. Either failure
stops fresh fixture preparation before layout writes and prevents the
link, admission and startup checks from launching a child. These file checks
cannot prove that exports resolve or that the runtime loads the modules.

On success expect exit zero and one `INSTALLED_PACKAGE_FILES_MATCHED`
record with the reviewed digest. Module admission remains
`NOT_ESTABLISHED`. On failure, inspect the stage on stderr. For example,
`PACKAGE_004_DIGEST` refers to the fourth `node_modules/` row in the
reviewed source plan. Other suffixes identify missing files, read errors,
file checks and size differences. For `BUYER_SCOPE_NNN` or
`PROVIDER_SCOPE_NNN`, count from one in the sorted list of ancestor
`package.json` paths absent from that role's catalog, including local
scopes. The check stops at the first error and emits no partial receipt.

### Check runtime dependencies before installing packages

Use the reviewed plan digest for this checkout. Append `--retained-funding`
when checking the retained plan.

```sh
python3 -I -S -B qualification/compare-package-tree.py \
  --source-pins-sha256 "${REVIEWED_SOURCE_PINS_SHA256:?}" --source-lock
```

The check compares the project's dependency declarations with the source
lock and follows mandatory dependencies from its root. Each lookup uses
the nearest locked copy, including nested packages. A development-only,
optional or linked copy stops the check. Peer declarations and optional
edges alone cannot establish coverage.

For the current plans, `SOURCE_PACKAGE_LOCK_MATCHED` covers 110 locked
dependencies and 212 required edges. All 74 package roots selected by
both catalogs are reachable, including five nested copies. The 404 files
are planned. The command reads no installed files, performs no version
range resolution and leaves module admission `NOT_ESTABLISHED`.

For `SOURCE_LOCK_NNN_EDGE_MMM`, find the parent in sorted source lock
locations (project zero) and the dependency in its sorted mandatory
names (first is one). For `PACKAGE_NNN_RUNTIME`, inspect the one-based
package file position in the reviewed plan. Its root must be reachable
and have a selected manifest. Both installation comparisons repeat the
source check before reading the installation.

### Compare a pre-existing npm tree from another checkout

Use this optional read-only diagnostic to investigate package drift before
requesting a fresh installation. Supply the absolute physical directory
**containing** `node_modules`. Use the source plan digest from the revision
under review. Append `--retained-funding` for the retained plan.

```sh
python3 -I -S -B qualification/compare-package-tree.py \
  --source-pins-sha256 "${REVIEWED_SOURCE_PINS_SHA256:?}" \
  --installation-root "${EXISTING_CHECKOUT:?}"
```

The reviewed checkout supplies both catalogs and the source lock. Only
the selected dependency files, their directory and scope information,
and the existing `node_modules/.package-lock.json` are read from the other
tree. That npm v3 lock must be present. Its entries never select paths.
The comparison checks 404 files, 66 absent scopes and the nearest module
types. Of the 77 manifests, 74 describe package roots (including nested
copies) and three describe inner module scopes.
The 74 root manifests must agree with the source lock on dependencies,
optional dependencies, peer dependencies and peer metadata. The diagnostic
excludes development dependencies from this manifest comparison.

On exit zero, `PACKAGE_TREE_COMPARED` reports differences in the boolean
`dev` flag as one-based package manifest positions in the 404 rows.
For example, a previous development dependency can have the same version
and file bytes as a current runtime dependency. Inspect any differences
before planning an installation. All other fields in each selected lock
entry must agree. The archive integrity strings are compared as metadata.
The command does not fetch or verify archives.

On failure, `PACKAGE_NNN_LOCK` identifies a manifest whose name, version
or lock entry needs inspection. `PACKAGE_SCOPE_NNN` counts only the sorted
absent locations under `node_modules`. A changed root identity or hidden
lock during the final recheck stops the comparison. Individual reads do
not establish an atomic snapshot. The command never loads a module from
the installation or substitutes that tree into the application. Repeat
`--check-installed-packages` in the actual candidate checkout before any
separately approved linking or admission.

Run the diagnostic's memory tests with
`python3 -I -S -B qualification/compare-package-tree.behavior.py`.

### Check the eight suite imports against an existing installation

After the [tree comparison](#compare-a-pre-existing-npm-tree-from-another-checkout),
keep the same physical checkout path in `EXISTING_CHECKOUT`. Run this
command in Bash from the source revision under review. Use Node 24 with
the VM linking APIs. No copy or installation is needed.

```bash
node --no-addons --no-experimental-sqlite --experimental-import-meta-resolve \
  --experimental-vm-modules --disable-warning=ExperimentalWarning --permission \
  --allow-fs-read=src --allow-fs-read=qualification \
  --allow-fs-read=scripts/x402-runtime-dependency-contract.mjs \
  --allow-fs-read=package.json --allow-fs-read=package-lock.json \
  --allow-fs-read=test/official-x402-{client,client-resource-server,http,resource-server}-interop.test.js \
  --allow-fs-read=test/service-credit-zenon-{funding-intake-http-post-v1,funding-post-v1-payer-recovery,intake-to-credit-offline,https-funding-to-service-offline}.test.js \
  --allow-fs-read="${EXISTING_CHECKOUT:?}/node_modules" \
  qualification/full-package-smoke.mjs --link-existing "$EXISTING_CHECKOUT"
```

The application sources, lock, catalogs and test files come from the
reviewed revision. The linker resolves their imports as if those callers
occupied the same relative paths in the other checkout. It checks all
404 selected files against the catalog before linking package bodies.
It checks the buyer, provider, RPC server and G1 helpers, then the ten
official x402 imports and four SDK imports from the eight suite entries.
See the [suite table](hosted.md#optional-package-test-suites) for the individual
cases that still require execution.

The installed source linker also passes both original catalogs through
the [application source guard](../../src/api-credit-module-source-guard.js).
Each guard checks the same bytes used for VM linking and checks Node's
resolution for every declared caller. No probe row is added. The hosted
proposal and the managed linker use the same checks. The managed link
receipt keeps its existing format.

| Entry in `sourceGuards` | Catalog rows | Absent scopes per pass | Resolved caller edges |
| --- | ---: | ---: | ---: |
| `buyer` | 587 | 69 | 9 |
| `provider` | 513 | 69 | 4 |

Before each role's preflight and again after linking, the checker inspects
66 undeclared manifest locations under the selected `node_modules` and
three under the reviewed `src`. Any entry at those locations or an
unreadable location stops the check. For `buyer-guard-before-scope-N`
or `provider-guard-after-scope-N`, count from one in the sorted list of
ancestor `package.json` paths absent from that role's catalog. For
`buyer-guard-row-N` or `provider-guard-row-N`, count from one in that
catalog's full row order, including local sources.

The guard uses a read-only byte cache and explicit caller URLs. It does
not register loader hooks, observe a live module load or exercise the
CLI's file descriptor checks. Changed files between observations can
escape detection. Use both real admission checks on a fresh installation
before drawing conclusions about CLI readiness.

`EXISTING_PACKAGE_SOURCES_LINKED` records the local Node version and
source counts. It leaves fresh installation and module admission at
`NOT_ESTABLISHED`. The VM does not evaluate the packages, applications
or suites. CommonJS named exports use stand-ins. A match cannot resolve
a development flag difference in the previous lock comparison.

Use an absolute path with no trailing slash or aliases. A changed package
directory stops at `existing-recheck`. Each file is checked when read.
These observations do not establish an atomic snapshot. The diagnostic
cannot select an installation for hosted checks or managed G1 runs.

### Check the lock produced by a fresh npm installation

After a separately approved install, run the following read-only check
in addition to `--check-installed-packages`. It uses the clean plan and
the checkout containing the script. It cannot select an alternate tree,
run npm or import the installed packages.

```sh
python3 -I -S -B qualification/compare-package-tree.py \
  --source-pins-sha256 "${REVIEWED_SOURCE_PINS_SHA256:?}" --fresh-install
```

The source lock lists 112 dependencies. For each entry present in the
hidden npm lock, the check compares version, resolved URL, integrity and
the boolean flags `dev`, `devOptional`, `optional` and `link`. Missing flags
default to false. A dependency may be absent only if the source lock
marks it optional and neither catalog requires it. In the current plan
only `bufferutil` and `utf-8-validate` qualify. The 74 selected roots also
undergo the full record and manifest comparison described above.

On `INSTALLATION_LOCK_LAYOUT`, check for extra lock locations or a
catalog root missing from the source lock. For `INSTALLATION_LOCK_NNN`
and `omittedOptionalEntries`, count from one in the sorted source lock
paths, excluding the empty project key. These positions differ from
the 404 catalog file positions used for `PACKAGE_NNN_LOCK`.

A successful `FRESH_PACKAGE_TREE_COMPARED` record includes the hidden
lock's byte digest and the number of compared entries. It also includes
`installationSnapshotSha256` for comparison within one job. This digest
covers the observed identity of the installation directory, the hidden
lock and all 404 selected files. It excludes access times. Replacing a
file with identical bytes can still change the digest. Do not carry it
over to a different installation.

Compare the complete record before and after each admission. A changed
identity during a comparison stops at `PACKAGE_NNN_IDENTITY`,
`INSTALLATION_LOCK_IDENTITY` or `INSTALLATION_RECHECK`. These observations
cannot establish uninterrupted stability between samples. Only the
catalog files have their bytes compared with source pins. No archive
verification, complete filesystem inventory or runtime admission follows
from a matching lock.

### Reserve package evidence before foreground capture

Some task supervisors create their own stream files before starting the
foreground command. In that layout the command cannot start with an
empty scratch directory. The supervisor may also require every retained
file to be registered before launch. Use the reservation path below for
such tasks. The direct stdin commands in the next three sections still
require a compatible owner and their original directory checks.

The Linux path is unexecuted. Use a separately approved, fresh, empty
task per check. In the owner process, choose exactly one of `links`,
`admission`, `exports`, `startup` or [`readiness`](#check-both-applications-on-one-installation).
Prepare the corresponding reviewed selection
described below. The selection includes the digest of the current source
plan. Regenerate that plan after changing the runner. Keep the task open
through retention. Use a trusted supervisor that retains both streams
and the exact argument list in private storage. Set the outer timeout
above the 60-second inner budget and allow time for startup and capture.

```python
import runpy

entry = repo / "qualification/api-credit-linux-acceptance.py"
runner = runpy.run_path(str(entry))
command, finish = runner["prepare_package_check"](
    task, python=reviewed_python, mode=mode,
    selection=reviewed_bytes, selection_sha256=reviewed_digest,
)
# Only after separate approval for this command and its task limits
receipt = task.run(command, timeout=approved_timeout, stdout_limit=65536, retain_argv=True)
result = finish(receipt)
```

Reservation starts no process. It registers the private selection,
an empty start record and all output files with the owner. It checks
that scratch contains only the new mode directory before returning.
Budget for the selection (up to 256 KiB), the start record and all
outputs below (up to 64 KiB per slot) in addition to supervisor capture
and storage reserves. Keep command paths and all receipts private.

| Mode | Directory | Registered files including selection and start |
| --- | --- | ---: |
| `links` | `linux-package-links` | 5 |
| `admission` | `linux-package-admission` | 8 |
| `exports` | `linux-package-exports` | 14 |
| `startup` | `linux-package-startup` | 16 |
| `readiness` | `linux-package-readiness` | 22 |

Give the returned command unchanged to the bounded foreground supervisor
in the same task. It supplies `SPV_TASK_SCRATCH` and may keep its own
streams alongside the reserved directory. The command reads the registered
selection without stdin. Its additional `--reservation-sha256` binds the
mode, selection digest, directories and individual file identities. The
runner locks and fills the start record before any child launch. Writers
only append to the selected empty files after checking the opened
descriptors. Extra names in the reserved directory stop the check.

For every reserved mode the runner reads back the selection, start
record and every output before each child and before reporting success.
It compares completed files against the bytes captured from each process
and requires all remaining slots to be empty. This includes the exact
startup diagnostic with any accepted SQLite warning. A matching READY
line on disk cannot replace a different reply from the child. A mismatch
stops the sequence without publishing a success receipt. These reads
share the 60-second deadline. The receipt includes the final verified
set of file digests.

Pass the supervisor's original receipt directly to `finish` once. It
requires the exact command, complete capture, exit zero and empty stderr.
It checks the start record and re-reads the full file set against the
original identities. The retained stdout must match the canonical result
for this mode, selection and reservation, including every size and digest
in `registeredFiles`. Both stream references must resolve in the store.

The callback preserves each file by digest and byte count and records
`linux-package-<mode>.json` with the result and both stream references
only after the last promotion. Successful task closure can remove scratch.
Propagate errors through the task owner so it retains partial evidence.
Do not retry completion or rerun a command after a storage failure.
Reconcile the private command record, retained objects and remaining
files before consuming any result. A successful callback still requires
checking task closure. This path does not run purchase acceptance.

The lower-level `reserve_package_check` still returns arguments and paths
for owners that implement these checks and retention themselves. Choose
one owner interface per fresh task.

### Check both admissions on the selected Linux host

This separate, opt-in native step is unexecuted. It requires an approved
managed task and an existing installation. Use it before preparing private
fixtures. The file-only commands above never start it.

Review the exact UTF-8 JSON input and retain its SHA-256 before the task.
The selection has exactly five fields.

| Field | Value |
| --- | --- |
| `version` | Integer 1 |
| `nodePath` | Absolute physical path to the user-owned Linux Node 24.19.0 executable |
| `runtimeBinaryPin` | Object containing its reviewed integer `bytes` and lowercase `sha256` |
| `sourcePinsSha256` | The reviewed source plan digest for the same revision and funding mode |
| `retainedFunding` | Boolean matching the source plan's retained funding option |

The clean and retained plans now contain 683 and 686 entries respectively.
Both include the [admission program](../../qualification/api-credit-linux-package-admission.mjs),
[source linker](../../qualification/full-package-smoke.mjs) and
[dependency contract](../../scripts/x402-runtime-dependency-contract.mjs).
Regenerate the plan when changing revisions. In the approved foreground
command, supply the exact reviewed bytes on standard input.

```sh
python3 -I -S -B qualification/api-credit-linux-acceptance.py \
  --check-package-admission --selection-sha256 "${REVIEWED_SELECTION_SHA256:?}"
```

The runner checks both catalogs, all 404 selected package files, package
scopes and the runtime binary before starting the buyer gate, between
roles and after the provider gate exits. The two Node processes have
separate loader hooks and share a 60-second deadline with the checks.
Each receives only its fixed role on stdin. Each must observe `READY`
when opening and again when reading the gate state, exit successfully,
return one exact role and version line and leave stderr empty.

Allow for six private files under a new `linux-package-admission`
directory in task scratch. Per role the runner retains up to 4 KiB of
stdout, 64 KiB of stderr and a process record of up to 64 KiB. Preserve
partial files on any failure. A role's process record alone cannot
establish a matching reply or final file check. No retry is automatic.

Only the combined `PACKAGE_ADMISSIONS_MATCHED` receipt with exit zero
records both observations. The checks are separate samples. Each hook
expires with its process. This step does not install packages, evaluate
installed package bodies, run the buyer or provider CLI, verify imports
at runtime or establish native G1 acceptance.

### Check installed module links before evaluating packages

This separate Linux check is unexecuted. It needs approval, an existing
installation and a fresh empty managed task. It can run after the file
check, independently of the hook and CLI checks. Use the five fields
above and add `"links": "G1_SOURCES_WITHOUT_EVALUATION"`. Review the
new selection and supply those exact bytes on standard input.

```sh
python3 -I -S -B qualification/api-credit-linux-acceptance.py \
  --check-package-links --selection-sha256 "${REVIEWED_LINKS_SHA256:?}"
```

The runner verifies the source plan, all 404 package files, runtime
binary and task identity before and after one Node process within a
shared 60-second deadline. Only the fixed five-byte request `link\n`
goes to the child. It checks the installed resolver targets, the
CommonJS require map and linked export names for the buyer, provider,
loopback RPC server and five clean-run probes. The VM links 168 ES
modules. It also checks 157 CommonJS sources and 79 JSON files.
CommonJS and builtin boundaries use synthetic VM modules. The check
does not evaluate package or application bodies, register admission
hooks, run test suites or load retained observer code.

Preserve the three private records under `linux-package-links` (up to
4 KiB stdout, 64 KiB stderr and a 64 KiB process record). On failure
inspect the private child stage and the harness stage. No retry is
automatic. Only exit zero and a complete `SELECTED_PACKAGE_SOURCES_LINKED`
receipt establish this check. `moduleAdmission` and `nativeAcceptance`
remain `NOT_ESTABLISHED`. Use separate selections for either subsequent
check. Hosted workflows and their dispatch inputs are unchanged.

### Check installed exports on the selected Linux host

This optional path evaluates installed package initializers. It has
only been tested with simulated processes and inert modules. It requires
its own execution approval and an existing reviewed installation.
Use the [owner procedure](#reserve-package-evidence-before-foreground-capture)
with `mode="exports"`. Add exactly `"exports": "SDK_NOBLE_X402_WS"` to
the five admission fields and review the new digest. The returned
`--check-package-exports` command requires a reservation. It cannot
consume a standalone stdin selection.

The four Node processes share one 60-second budget. The runner checks
the selected sources, all 404 installed files and the runtime before
the first process and after each process.

1. Link the selected sources without evaluating installed packages.
2. Require `READY` from the buyer and then the provider in separate
   processes. Neither hook survives its process.
3. Compare the recorded streams and process reports with the direct
   captures. Only then start a fresh process with its own source guard.
   It resolves the application and RPC imports and checks eight entries
   covering the Zenon SDK, Noble Ed25519 and SHA-2, x402 client, server,
   HTTP and schemas, and ws. The check inspects exported interfaces
   without calling the application factories.

Require `PACKAGE_EXPORT_CHECKS_MATCHED`, the nested
`INSTALLED_EXPORTS_MATCHED` with `checkedEntries=8`, retained evidence
and successful task closure. Preserve partial records on any failure.
The check starts neither CLI and runs no interop or funding suite.
It does not establish transaction behavior or G1 acceptance.

### Check both CLI decoders on the selected Linux host

This separate native command is unexecuted. Use it only with approval
for installed module execution on the intended Linux host. Both CLIs
can evaluate package initializers and import the SQLite builtin.
The admission-only command above never starts either CLI.

Select a fresh, empty managed task. Include the same five fields as the
admission check and a sixth field `"startup": "BOTH_CLI_PUBLIC_PROFILES"`.
Review and pin the complete new input. Neither command accepts the other
command's selection. Supply the reviewed bytes through standard input.

```sh
python3 -I -S -B qualification/api-credit-linux-acceptance.py \
  --check-package-startup --selection-sha256 "${REVIEWED_STARTUP_SHA256:?}"
```

Both admissions must first open and read back `READY`. The runner then
starts the ordinary buyer CLI followed by the provider CLI, each in a
fresh process without Node flags. Each receives exactly `{}` and EOF on
its public profile pipe. The key or TLS pipe and command pipe are empty.
The result pipe and stdout must stay empty. The same diagnostic checks
as the hosted [buyer](hosted.md#check-the-installed-buyer-cli-before-supplying-a-key)
and [provider](hosted.md#check-the-installed-provider-cli-before-supplying-tls-material)
probes require the following outcomes.

| CLI | Exit | Required diagnostic |
| --- | ---: | --- |
| Buyer | 1 | `API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED` |
| Provider | 4 | `ISSUED_PROVIDER_PUBLIC_PROFILE_DECODE_FAILED` followed by `ISSUED_PROVIDER_HELD` |

The runner checks all 404 package files, scopes and the selected Node
binary before the first process and after each of the four exits. It
also compares executable identity across those checks. The four processes
and checks share one 60-second deadline. Each CLI gets at most 10 seconds
for bootstrap. No retry is automatic.

Reserve space under `linux-package-startup` for the six admission files
and four private files per CLI. Each CLI has two empty output files on
success, up to 64 KiB of diagnostics and a process record up to 64 KiB.
Preserve partial observations on failure. Only exit zero with
`PACKAGE_STARTUP_CHECKS_MATCHED` records both decoder observations.
The provider remains `HELD`. No valid profile, private fixture, database
operation, network exchange, payment or native G1 result is established.

### Check both applications on one installation

Use `readiness` when one approved Linux task must cover the package
links, both admissions, the installed exports and both CLI decoders.
Separate `exports` and `startup` tasks each run two admission processes.
The combined path runs that pair once. It needs its own reviewed selection
and an existing installation. It starts no install or funding operation.

Build the private selection with the same Node path, runtime pin,
source plan digest and funding variant used for the intended candidate.
Review all eight fields and pin the exact bytes before reserving the task.

```python
selection = runner["canonical_line"](dict(
    version=2, nodePath=str(target_node), runtimeBinaryPin=reviewed_node_pin,
    sourcePinsSha256=reviewed_source_pins_sha256, retainedFunding=False,
    links="G1_SOURCES_WITHOUT_EVALUATION", exports="SDK_NOBLE_X402_WS",
    startup="BOTH_CLI_PUBLIC_PROFILES",
))
```

Use the [owner reservation](#reserve-package-evidence-before-foreground-capture)
with `mode="readiness"`. The version 1 selections keep their original
scopes. Direct stdin cannot start this sequence. Six processes share
one 60-second deadline. Each step requires the earlier captures to match.

| Order | Required result |
| --- | --- |
| 1 | Link the selected sources without evaluating installed packages. |
| 2 and 3 | Observe buyer and provider `READY` in separate processes. |
| 4 | Check all eight installed exports under the source guard. |
| 5 and 6 | Observe the buyer and provider public profile refusals and the provider's `HELD` status. |

Before the first process and after each exit the runner checks the
runtime and all 404 selected package files. It compares file identities
on both sides of each content scan. A replacement with identical bytes
still stops the sequence. The diagnostic `PACKAGE_NNN_IDENTITY` identifies
the file by its position in the plan. The private report contains no raw
installation identities. Changes between observations may go undetected.

Require `PACKAGE_READINESS_CHECKS_MATCHED`, `packageFileIdentitiesMatched`
set to true, all 22 retained files, the owner's matching record and
successful task closure. A simulation exercised this path. The managed
Linux sequence, operational profiles and G1 remain unverified.

---

[← Offline checks and recovery contracts](offline.md) · [Guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [→ Hosted package checks and runtime tests](hosted.md)
