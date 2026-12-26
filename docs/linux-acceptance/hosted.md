# Hosted package checks and runtime tests

[Linux acceptance guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [Current status](../../STATUS.md)

Match the selected commit and options to the job log. Admission, runtime imports and the optional suites each produce different evidence.

Run examples from the repository root. Native G1 acceptance remains open.

- [Service credit integration on PR 917](#service-credit-integration-on-pr-917)
- [Hosted package admission](#hosted-package-admission)
  - [Installed runtime on ee747dc7](#installed-runtime-on-ee747dc7)
  - [Installed runtime on 6a150d8f](#installed-runtime-on-6a150d8f)
- [Runtime options and expected results](#runtime-options-and-expected-results)
  - [Exchange an issued POST across the two package catalogs](#exchange-an-issued-post-across-the-two-package-catalogs)
  - [Check deferred imports through public asset resolution](#check-deferred-imports-through-public-asset-resolution)
- [Check the installed buyer CLI before supplying a key](#check-the-installed-buyer-cli-before-supplying-a-key)
- [Check the installed provider CLI before supplying TLS material](#check-the-installed-provider-cli-before-supplying-tls-material)
- [Optional package test suites](#optional-package-test-suites)

## Service credit integration on PR 917

All seven jobs passed in the [first integration run](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50884396877/attempts/1)
on 21 December 2026. GitHub tested the merge of head `f5ff3797` into base
`b89285ab` for [PR 917](https://github.com/edgepillar/zenon-x402-poc/pull/917).
The test revision was `d9699830585071c6ed65e38ddd0fc0b79e79abf2`,
tree `94967645481217541f68355b22e5c4c9134f3a24`. The jobs ran on
Ubuntu 24.04 with Node 24.19.0.

- The [offline job](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50884396877/job/157064076906)
  matched 254 source inputs and passed 990 recovery checks, 261 simulated
  cases, 1,031 Linux DATA checks and 37 receipt tests. It took 5 min 17 s
  of its 15-minute budget. Four parallel preparation jobs then passed
  91 tests each.
- The [durable job](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50884396877/job/157073023731)
  confirmed SQLite reopen and spending reservation recovery. All seven
  suites passed, including competing writers, process interruption and
  loopback HTTP replay.
- The [issued POST job](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50884396877/job/157073023839)
  installed x402 core 2.23.0 and Zod 3.25.76. With a synthetic facilitator,
  the single follow-up observation either succeeded or left the payment
  pending. Neither case repeated settlement. The server also rejected a
  changed context. The staged inputs and checkout passed their final checks.

The [merge commit on main](https://github.com/edgepillar/zenon-x402-poc/commit/4e12e456ecea70012d909e204006dc728882227a)
has the same tree. Its push triggered a [separate integration run](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50892288978/attempts/1).
The required V3 check passed all 108 tests on both
[the PR](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50884396829/job/157064077428)
and [main](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50892288911/job/157091378460).

The [44 installed runtime tests](#installed-runtime-on-6a150d8f) ran on
an earlier revision. PR 917 modeled 100 original requests and one exact
replay in memory. G1 still requires one application run that funds one
grant, meters 100 distinct requests, replays the original without another
debit or execution and recovers the results in a fresh process.

## Hosted package admission

The [manual workflow](../../.github/workflows/package-smoke.yml) runs only
on `main` and defaults to admission. It checks both applications, the RPC server, G1 helpers
and the static imports of the eight [optional test files](#optional-package-test-suites)
without executing those tests. It [checks runtime dependencies](installation.md#check-runtime-dependencies-before-installing-packages)
against the source plan before `npm ci --ignore-scripts`.
It carries the pre-install digest across steps and compares the installed
files and [fresh lock](installation.md#check-the-lock-produced-by-a-fresh-npm-installation)
before linking. After a successful installation check the job repeats both
comparisons, even if a later probe fails, unless the job is cancelled.
A missing or changed report fails the recheck. A matching report cannot
turn an earlier failure into a pass.

The buyer and provider have separate steps. The [admission script](../../qualification/check-fresh-admission.sh)
checks the original fresh installation report and the digest of the
selected Node executable before each role and again after a successful
probe. Each step requires exit zero, one exact success line for its role
and empty stderr. Only then does the step report `READY`. A buyer failure
leaves the provider unobserved. A provider failure preserves the buyer
step's result and prevents runtime imports. Both steps and the final
recheck must succeed. The final checkout check also requires the selected
revision and unchanged tracked files. After installation the only permitted
status entry is `!! node_modules/` for a real directory at the repository root.

The [first hosted run](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50719193504/attempts/1)
failed at the checkout step. Its log did not record the status entries.
After [the checkout correction](https://github.com/edgepillar/zenon-x402-poc/pull/902),
a [new run on 81e64bd5](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50726099381/attempts/1)
passed on Ubuntu 24.04 with Node 24.19.0. Both file checks matched 404 files
including 77 manifests (2,032,787 bytes in total). The fresh lock comparison
covered 112 entries and 74 package roots. Both roles reported `READY` and
the final checkout check passed. All eight runtime options were off.

The [first runtime attempt](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50727604745/attempts/1)
on [86508443](https://github.com/edgepillar/zenon-x402-poc/commit/865084436bc0d6c99ee79dfeb30b59e1974dc39c)
enabled all eight options. Both roles reported `READY`. The export probe
stopped at `FULL_PACKAGE_CHECK_UNKNOWN stage=load-sdk` before any of the
44 installed test cases ran. The final package and Git checks passed.
The stage alone cannot identify the failing dependency or prove that a
hook refused it. The [CommonJS change](../API_CREDIT_MODULE_ADMISSION.md#ordinary-resolution-and-actual-loader-source)
addresses a case reproduced with inert data.

The [second runtime attempt](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50749382311/attempts/1)
on [8f4d6f31](https://github.com/edgepillar/zenon-x402-poc/commit/8f4d6f314da30a0ed9f3e79aa64333b513b545b6)
selected the same eight options. Both roles reported `READY` and the
installed export checks passed. The idle RPC, static imports, deferred
asset resolution, issued header exchange and both startup refusal probes
passed. The four official mock interop suites verified 4, 3, 6 and 4 cases.
The first funding command exited zero. The last marker identified the
payer recovery suite, then the group reported `UNKNOWN` at `funding-receipts`.
The last two suites never started. The job failed despite passing the
installation recheck and final checkout check.

The log did not identify a failing case. Source review found that the
seventh payer test held the transport for 20 ms after the public timeout
but allowed only 10 ms for drain. Exhausting that budget requires the
owner to retain custody and reject close. The revised test observes the
lock on the next event loop turn, releases the transport within a one-second
test budget and still requires `OUTCOME_UNKNOWN` after reopen with zero
automatic replay.

[PR 907](https://github.com/edgepillar/zenon-x402-poc/pull/907) also changed the
payer interruption test to read the complete transport marker across pipe
chunks and wait for confirmed termination before reopening. The intake and
HTTPS tests now check closure before removing fixtures. The required
[108-check workflow](../../.github/workflows/test.yml) does not run these
tests. The earlier failure remains unattributed.

### Installed runtime on 985b913b

On 26 December 2026, [attempt 1](https://github.com/edgepillar/zenon-x402-poc/actions/runs/51932003278/attempts/1)
of the [manual workflow](https://github.com/edgepillar/zenon-x402-poc/blob/985b913bc5e799bcde3e0305907cdd91128f28b5/.github/workflows/package-smoke.yml)
passed on [985b913b](https://github.com/edgepillar/zenon-x402-poc/commit/985b913bc5e799bcde3e0305907cdd91128f28b5).
The [job log](https://github.com/edgepillar/zenon-x402-poc/actions/runs/51932003278/job/160562913406)
records `scope=runtime` with all eight options enabled on Ubuntu 24.04,
Node 24.19.0, Zenon SDK 1.0.5 and x402 core 2.23.0. The job took 27 seconds.

The packages, their 404 files and the four checks of the run below gave the same results. In
between, about a hundred pull requests had changed the application sources. The first comparison
again covered 280 of them. The [run before the last change](https://github.com/edgepillar/zenon-x402-poc/actions/runs/51927139561/attempts/1)
of this day passed too.
The source plan SHA-256 was `d29ece5b18141d78840428578418fc84a4963fab8831c67cf4b1f25e7e7e5a4a`.
The installation snapshot SHA-256 was `bceb4188be7ee84149aed4f875ba41d773f6d1a2d3030f887bbd6a0074844f85`.
This result does not establish the full [G1 scenario](scenario.md).

### Installed runtime on ee747dc7

On 22 December 2026, [attempt 1](https://github.com/edgepillar/zenon-x402-poc/actions/runs/51071263454/attempts/1)
of the [manual workflow](https://github.com/edgepillar/zenon-x402-poc/blob/ee747dc7ca40c8694c75c93b9ec717501123951e/.github/workflows/package-smoke.yml)
passed on [ee747dc7](https://github.com/edgepillar/zenon-x402-poc/commit/ee747dc7ca40c8694c75c93b9ec717501123951e).
The [job log](https://github.com/edgepillar/zenon-x402-poc/actions/runs/51071263454/job/157692157207)
records `scope=runtime` with all eight options enabled on Ubuntu 24.04,
Node 24.19.0, Zenon SDK 1.0.5 and x402 core 2.23.0. The job took 36 seconds.

| Check | Result |
| --- | --- |
| Fresh install | 112 packages installed. The 404 selected files included 77 manifests and totaled 2,032,787 bytes. |
| Application probes | Buyer and provider reported `READY`. Exports, idle RPC, static and deferred imports, issued header exchange and both startup refusal checks passed. |
| Official x402 mock suites | All four suites passed with their required 17 tests. |
| [Zenon funding suites](#optional-package-test-suites) | All four suites passed with their required 27 tests. |
| Final checks | Installed files matched again. The checkout check passed. |

The packages are the same as in the run below. The provider has one more source
module, so the first comparison covered 280 application sources instead of 279.
The source plan SHA-256 was `80ddc1a3f499becd75ae06bba9be20fd3367fa36b200a151de0ab78f15148208`.
The installation snapshot SHA-256 was `939aa035c477229d493f0841e294997573a1862c004f29ba31f5fb1cce0e7164`.
This result does not establish the full [G1 scenario](scenario.md).

### Installed runtime on 6a150d8f

On 21 December 2026, [attempt 1](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50857429600/attempts/1)
of the [manual workflow](https://github.com/edgepillar/zenon-x402-poc/blob/6a150d8fdefe13e904a1dcfa2ff96adfb00420ee/.github/workflows/package-smoke.yml)
passed on [6a150d8f](https://github.com/edgepillar/zenon-x402-poc/commit/6a150d8fdefe13e904a1dcfa2ff96adfb00420ee).
The [job log](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50857429600/job/156969990617)
records `scope=runtime` with all eight options enabled on Ubuntu 24.04,
Node 24.19.0, Zenon SDK 1.0.5 and x402 core 2.23.0.

| Check | Result |
| --- | --- |
| Fresh install | 112 packages installed. The 404 selected files included 77 manifests and totaled 2,032,787 bytes. |
| Application probes | Buyer and provider reported `READY`. Exports, idle RPC, static and deferred imports, issued header exchange and both startup refusal checks passed. |
| Official x402 mock suites | 17 passed across four suites (4, 3, 6, 4). |
| [Zenon funding suites](#optional-package-test-suites) | 27 passed across four suites (11, 11, 1, 4), including the revised payer interruption and drain checks. |
| Final checks | Installed files and the installation snapshot matched again. The checkout check passed. |

The source plan SHA-256 was `bce3d2ff8d68075b4f9b45213e146967694ae4b957d6311bd9283c977348c8b5`.
The installation snapshot SHA-256 was `94386855dd9aca50940cb5dc6c849bca64ff4ce6679fd8e3cd60537292e272a1`.
This result covers the selected revision. It does not identify the cause of
the earlier failure or establish the full [G1 scenario](scenario.md).

## Runtime options and expected results

Run `bash qualification/check-fresh-admission.behavior.sh` to exercise
the shell checks with substitute commands. This uses no installation
or Node process.

Select the scope before dispatch. The [original proposal](../../qualification/full-package-smoke.workflow.diff)
is retained for comparison. The workflow file defines the available inputs.

| Scope | What runs on the fresh installation |
| --- | --- |
| `admission` (default) | Check the selected files and package scopes, link without evaluation, require both CLI admission gates to open and stay `READY`, then repeat the file checks. |
| `runtime` | Also load the eight package entries and check the runtime exports. Each additional probe or test group still requires its own option. |

Leave all eight options off for `admission`. The plan rejects mixed
selections before installation, including either CLI startup option.
It also refuses missing or unrecognized inputs and non-boolean flags.
Each installed Node probe checks its mode against the same selection.
An admission run still uses npm, executes the repository's admission
code and registers hooks. It does not evaluate installed package bodies.
Record skipped runtime checks as unobserved. Neither scope establishes
Linux G1 acceptance.

After the first comparison, `link-installed` checks each file's length
and digest again. Before resolving imports or CommonJS requests, it checks
the catalog format against the selected files. For each of the 312 `.js`
files, the nearest checked `package.json` determines the format. The search
stops at the dependency's `node_modules` boundary. A manifest without
`type` selects CommonJS in this profile. Missing scopes, malformed manifests
and unrecognized types fail the check. The extensions `.mjs`, `.cjs` and
`.json` determine their own formats.

For `package-format-N`, inspect row N and its nearest selected manifest.
For example, the ESM subdirectory of `@noble/hashes` has its own manifest.
Check its declaration before the package root. This comparison uses the
bytes already checked in the package pass. It does not observe a loader
hook or evaluate a module.

The installed check links 168 ES modules, compiles 157 CommonJS sources
without running them and parses 79 JSON files. It checks 414 static ESM requests
to ES modules, 13 to CommonJS and 25 to builtins. Each request resolves
from its own parent. A relative import must match the exact file URL
computed from that parent. In this catalog, ES modules import top-level packages.
Each bare import must resolve to the requested package and use the same
file for the same specifier across callers. The eight entry points already
checked for the applications and smoke probe supply the initial targets.
Different subpaths such as `@x402/core/client` and `@x402/core/server`
remain distinct. Package-local `#` aliases still require a selected file
and do not share targets across packages.

The linker checks namespace keys at the eight package entry points
and binds the six static package imports and seven deferred
probes across both catalogs to the selected ES modules. It repeats the
28 local call checks and links the RPC server against the selected
`ws` wrapper in place of the stand-in. It also links the five clean G1
helpers against the selected SDK and Noble modules. SQLite remains a
stand-in in both link modes.
The SDK entry requires
16 export names shared with the runtime probe. A missing name stops at
`package-exports-sdk` before any package evaluation. The four x402 entry
points must expose the same 12 names the official suites link against,
including the client spending limit, five header codecs and both V2
schemas. This checks names even when suite linking is omitted. The
application-only stand-ins still expose just the four client and server
classes across these entry points.

The CommonJS check covers the literal assignments in this exact package
selection, including repeated and conditional calls. It excludes three
reviewed non-call occurrences of `require` at their own paths. An unknown
form stops parsing. Revisit that inventory whenever the package bytes
change. This inspection is specific to the pinned sources.

After checking all 404 files, the linker uses
`createRequire(parent).resolve(name)` from each declaring file. The
`requires` result accounts for 323 CommonJS targets, three JSON targets,
44 builtins and two optional sites. The two `ws` addon requests are counted
without resolving them. The selected runtime sets `WS_NO_BUFFER_UTIL=1`
and `WS_NO_UTF_8_VALIDATE=1`.

* `package-require-N-M` identifies request M in package row N, both
  one-based. Check the parent, the installed target and its format.
* `package-require-map` indicates that the ordered resolution list
  differs. Check nested copies first. For example, five different
  `bn.js` files are selected by different callers. A match on the
  package name alone cannot distinguish them.

The resolution digest covers a JSON array of triples in catalog then
source order, serialized with `JSON.stringify` and one LF. Each triple
contains the caller row number, literal request and target row number
or builtin name. The two excluded targets use the string `optional`.
Review target changes against the lock and both catalogs before changing
the expected digest. The list describes possible lookups, including
branches that might never run.

`SELECTED_PACKAGE_SOURCES_LINKED` leaves admission at `NOT_ESTABLISHED`.
The linker never evaluates application or package code. CommonJS boundaries
supply a default export and, where needed, assumed names (`bech32`,
`derivePath`, `getPublicKey`). Runtime CommonJS exports, dynamic imports,
initializers and callable values remain unchecked. For a failure at
`package-read-N`, `package-parse-N`, `package-resolve-N` or `package-link-N`,
count from one in the same 404 package rows, including all formats.
For `package-resolve-N-M`, inspect static request M in row N, counting
from one in the order exposed by Node's `moduleRequests`. A matching
export name alone cannot establish that the correct file was selected.
`package-vm` checks the required VM APIs and `package-exports-<label>`
identifies an entry in `smokeImports`.

Each CLI admission runs once in its own process because both install
process-lifetime hooks. Both the opening and the subsequent state must be
`READY`. Only the `runtime` scope starts a third process to check SDK,
Noble, core and `ws` imports outside either hook. Both the package linker
and the exports probe use
`--experimental-import-meta-resolve` for the
[explicit parent URL](https://nodejs.org/api/esm.html#importmetaresolvespecifier).
Each first checks that Node honors the supplied caller. It then resolves all
nine buyer and four provider imports from the original source URLs. Even
shared package names must match their catalog targets from each caller.

Both probes check the wrapper URL relative to the RPC server at
`rpc-import`. Their own `ws` package resolution must select that same file.
Before loading any package, the exports probe also resolves its own eight
imports against those targets and the selected HTTP and schema files.
It then installs the [shared source guard](../../src/api-credit-module-source-guard.js)
with the smoke file as the caller, eight direct edges and the 404 shared
package rows. It delegates resolution and loading to Node and checks the
results, including transitive loads. Each direct target must have supplied
matching bytes to the hook at least once. A target loaded earlier as a
dependency counts. A cached namespace alone does not. A refusal caught by
package code still fails the check. This process has its own reader and
caller. It cannot establish that either CLI ran under its own hooks.

The runtime probe checks the interfaces used by the
[buyer key owner](../../src/zenon/native-api-credit-operator-key.js),
[existing key lease](../../src/zenon/sdk105-api-credit-existing-key-lease.js)
[payment module](../../src/zenon-payment.js) and
[RPC server](../../qualification/api-credit-linux-rpc-server.mjs).

| Stage prefix | Required observations |
| --- | --- |
| `exports-sdk` | Ten SDK classes expose prototypes. The selected static and instance methods must be functions on their declaring objects. This includes the key lease's four methods, address and token parsing, hash and block serialization, and network and chain configuration. An inherited generic `toString` cannot satisfy the address check. |
| `exports-sdk-model` | Address and token core sizes are 20 and 10, the address user byte is zero and the selected SDK encodes both `UserSend` and `SyncDone` as 2. The empty address and hash and the two token constants have the expected prototypes. |
| `exports-noble` | Verification, concatenation and SHA-512 functions exist. The callback slot assigned by the payment module is a writable data property. The probe leaves it unchanged. |
| `exports-x402` | The four client and server classes expose the 18 methods used by the adapters and official suites. Five header codecs and both V2 schema parsers are functions. The default spending limit is present and non-null. |
| `exports-ws` | The wrapper exports `WebSocketServer` and `WebSocket`. The server must declare `handleUpgrade` and `close`. Both prototypes must provide `on`. The peer must also provide `send` and declare a `bufferedAmount` getter. The exports probe constructs neither class and leaves the getter untouched. |

An SDK stage ends with the selected class or field, such as
`exports-sdk-KeyPair-sign` or `exports-sdk-model-Address-coreSize`.
`exports-noble-sha512Sync` identifies the writable slot check. The
diagnostics use fixed names and omit values supplied by packages.
The SDK check inspects own data properties without invoking accessor
functions. It does not validate the contents of model instances.
For x402, a stage such as `exports-x402-x402HTTPClient-parsePaymentResult`
or `exports-x402-PaymentPayloadV2Schema-parse` identifies the required
method. Lookup accepts inherited methods but stops at the first declaration.
An accessor or a non-function there fails even if a base class supplies
a function. This check leaves the spending limit value, header round trips
and schema behavior to the actual interop tests. The exports
probe calls no package method and constructs no key or client. Package imports can
run module initializers. This step does not run a CLI, a wallet or a funding
flow. The catalogs pin selected modules, not every file installed by npm.

The diagnostic stage `parent-url` indicates that the parent probe failed.
`buyer-import-N` and `provider-import-N` count from one in the corresponding
catalog's `edges` array. `smoke-import-N` uses the order of `smokeImports`
in the [smoke tool](../../qualification/full-package-smoke.mjs). `guard-install`
covers preflight and hook registration. A `load-` stage identifies the
import in progress. A `guard-` stage after an import means the guard lost
readiness or the target was unobserved. An `exports-` stage identifies an
incomplete interface. `guard-final` checks readiness again after inspecting
exports. The offline project tests use captured callbacks, a repository
fixture and synthetic package bytes. They install no hook or package.

For the exports probe, a suffix such as `hook-load-REFUSED-row-95`
identifies the first hook failure that changed the guard state. A load
names the target row and a resolve names the parent row. Rows count from
one in the 404 package files. Row zero is the probe and `unlisted` means
no row matched. Missing optional lookups that leave the guard ready do
not count. Without a recorded hook failure, a failed import may include
a recognized error code. Treat it as a diagnostic hint. The probe omits
arbitrary error messages, paths, URLs and stack traces.

The optional `rpc_server` input defaults to false. It starts a fresh
process with the same resolution checks and a single permitted package
entry, `ws`. After verifying the wrapper load and its exports, the probe
constructs one idle server with the G1 settings. At `rpc-options` it
checks that `noServer` is true, the payload limit is 64 KiB, compression
is off, the configured peer class is the checked `WebSocket` and the
client set is empty. Even a settings mismatch triggers a close attempt.

At `rpc-close` the probe waits through the next immediate for exactly
one successful close callback and no server error. It checks the source
guard again before reporting success. The probe supplies no listener,
upgrade request, TLS material or peer. A pass would cover idle startup
and close only. The RPC transcript and delivery over a connection still
require separate G1 execution.

The independent `application_imports` input defaults to false. It starts
two fresh processes with separate source guards. The buyer process imports
`api-credit-native-package-entries.js` and then
`x402-official-selected-payment-client.js`. The provider process imports
`x402-official-selected-settlement-server.js`. Importing these modules
evaluates their initializers. The probe checks that the adapter factories
are functions without calling them.

All six static package requests must resolve from their cataloged parents.
The two requests for `@x402/core/client` may share a load. Each caller and
each package target must supply bytes to its role's guard. A failed
`buyer-caller-N` or `provider-caller-N` stage identifies the import in the
order above. The `-exports` suffix identifies an incomplete factory surface
and `-observations` checks guard readiness, resolutions and loads. The other
seven catalog requests are dynamic and outside this static import step.
Offline tests parse the application imports and simulate loader callbacks
with synthetic package bytes. They do not evaluate the callers.

### Exchange an issued POST across the two package catalogs

The independent `issued_exchange` option is off by default. It
exercises the application adapters on the same full installation checked
above. Two fresh Node processes each use the corresponding catalog with
the probe and [synthetic fixture](../../qualification/issued-x402-interop.mjs)
added to its own guard. The production catalogs stay unchanged.

1. `buyer-issued` loads the four package entries and the client adapter.
   It decodes a fixed issued challenge, calls the declared creator once
   and checks the encoded payload against the entire expected object.
   The client must retain no inputs. Only one base64 header followed by
   LF goes to the provider through a pipe.
2. `provider-issued` reads through EOF with an 8,193-byte limit including
   LF. It checks the declared value independently before constructing
   the server. An altered tag must leave the request budget untouched.
   The original POST must return a pending 402. Another POST must fail.
   One continuation succeeds and a second resume must be refused.
   The provider must see one verification, one settlement and one
   observation, with no buyer callback in its history.
3. Both processes must exit successfully. Each checks guard readiness
   after the exchange. Only the provider emits the final success marker.
   The job checks the marker byte for byte and never logs the header.

The buyer preload imports the installed SDK and Noble. The two adapters
use installed x402 core. HTTP fields and facilitator results are declared
locally. No keys, signature generation, network service, database, grant
or CLI startup is part of this option. It cannot establish Linux G1.

### Check deferred imports through public asset resolution

The `asset_resolution` input is disabled by default.
It starts two fresh processes, each with the corresponding
catalog and the smoke tool's guard. It exercises
[`resolveZenonAsset`](../../src/zenon-payment.js) with four explicit inputs
in order. The aliases `ZNN` and `QSR` must each return their fixed public
token identifier. Passing each identifier back to the resolver must produce
the same string via the SDK parser.

| Mode | Required state before the first lookup |
| --- | --- |
| `buyer-assets` | The buyer package entry has already loaded the SDK and both Noble targets through its four static imports. |
| `provider-assets` | None of those three package targets has loaded through the guard. |

At `asset-caller`, the guard must have seen the payment module bytes and
none of its three deferred requests. After the first lookup, both roles
must have resolved all three requests from that module and supplied the
expected target bytes. The buyer can reuse bytes observed during preload.
The guard is checked after every lookup, even if the resolver returns the
expected value. Stages identify the alias or parse step and any subsequent
observation failure, for example `asset-QSR-parse-observations`.

This option evaluates package and application code. The payment module
sets Noble's process-local callback while loading its dependencies. The
probe requests no wallet, key lease, signature, RPC or payment. The seventh
dynamic request belongs to the key owner and remains outside this check.
Offline tests substitute a resolver and loader callbacks. They establish
neither installed SDK behavior nor admission by the actual CLIs.

## Check the installed buyer CLI before supplying a key

The optional `buyer_startup` input defaults to false. The standalone
admission checks stop after registering the hooks. The
[startup probe](../../qualification/installed-buyer-startup.py) runs
one ordinary buyer CLI process with its own hooks, without Node flags.
It requires a manual hosted main run. The workflow records the selected
Node executable's digest before installation. The probe checks that
digest and the same source and installed package pins before launch and
again after the expected exit.

Both startup probes check the selected Node file against the Linux
ELF header and host architecture used by the acceptance runner. They
compare the open file with its directory entry across each read and
require the same file identity across the two checks. A preinstalled
toolchain can belong to a different user. The full G1 runner retains
its own ownership requirements. The failure stages distinguish
`RUNTIME_ELF`, `RUNTIME_DIGEST` and `RUNTIME_IDENTITY`.

Each role needs an empty private directory immediately under
`RUNNER_TEMP`. The probe checks it before the package scan and again
before starting the CLI. After the child exits, the directory can contain
the probe's observations. Its device, inode, ownership and permissions
must still match through the final checks. A failure reports
`BUYER_SCRATCH` or `PROVIDER_SCRATCH` without a path. These observations
cannot exclude changes between checks.

The probe uses the acceptance runner's anonymous pipes with a two-byte
public profile (`{}`), empty credential and command pipes, and no expected
reply. The buyer must import the SDK, Noble, x402 and the operator launcher
under its actual package guard before reaching the decoder. Module
initializers run and the launcher can import the SQLite builtin. No
database, credential, service request or provider process is supplied.

Only exit 1 with `API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED`, empty stdout
and an empty result stream matches. The existing diagnostic parser permits
the exact SQLite warning for that child before the marker. A package
refusal, generic bootstrap error, extra output, deadline failure or changed
pin fails the probe. The bootstrap budget is 10 seconds and the process
deadline is 60 seconds. There is no retry. Raw observations stay in a
private runner temporary directory. The public result contains only a
fixed marker or a failure stage.

This checks startup up to profile rejection. It does not exercise the
changed-offer fixture or establish G1 acceptance.

## Check the installed provider CLI before supplying TLS material

The separate `provider_startup` input defaults to false. It selects
the [same launcher](../../qualification/installed-buyer-startup.py) with
`--provider` in a fresh private directory. The workflow
checks the same executable, source and package pins before and
after one provider process. The buyer option cannot select this step.

The provider receives only the two public bytes `{}` and EOF. The TLS
and command pipes are empty. The operator must reach the public profile
decoder under its own package hooks. A decoder failure keeps exit 4 and
the held state. Only the following ordered pair on stderr matches,
optionally preceded by the child's exact SQLite warning.

```text
ISSUED_PROVIDER_PUBLIC_PROFILE_DECODE_FAILED
ISSUED_PROVIDER_HELD
```

The result stream and stdout must both be empty. A generic hold, a
package refusal, missing profile bytes or invalid UTF-8 cannot satisfy
the check. A stop, a failed cleanup or lost package readiness suppresses
the additional diagnostic. No input bytes or error text are printed.

`PROVIDER_PACKAGE_STARTUP_DECODE_FAILURE_MATCHED` identifies only the
observed failure stage. It cannot demonstrate valid profile startup,
TLS, physical release or G1 acceptance.

## Optional package test suites

To verify the test imports before an installation, run this command in
Bash with the same Node 24 VM APIs used for the application graphs.
The two brace expansions grant read access to eight individual files.

```bash
node --no-addons --no-experimental-sqlite --experimental-vm-modules --permission \
  --allow-fs-read=src --allow-fs-read=qualification \
  --allow-fs-read=scripts/x402-runtime-dependency-contract.mjs \
  --allow-fs-read=package.json --allow-fs-read=package-lock.json \
  --allow-fs-read=test/official-x402-{client,client-resource-server,http,resource-server}-interop.test.js \
  --allow-fs-read=test/service-credit-zenon-{funding-intake-http-post-v1,funding-post-v1-payer-recovery,intake-to-credit-offline,https-funding-to-service-offline}.test.js \
  qualification/full-package-smoke.mjs --link-sources --suites
```

Without `--suites` the source linker leaves these files unread. With it,
expect two additional static graphs under `suites`. Each row includes
the four test entries and counts shared modules once within that group.

| Group | Modules | Relative requests | Builtin requests | Package requests |
| --- | ---: | ---: | ---: | ---: |
| `official` | 13 | 25 | 23 | 10 |
| `funding` | 73 | 198 | 154 | 4 |

The workflow links both groups before and after installation,
regardless of which tests are selected to run. The first pass uses declared
package exports. The installed pass resolves every package request from its
test file and requires the same target as the package probe. For example,
`funding-import-2-sdk` identifies the second funding suite's SDK lookup.
A different installation under `test/` fails even if it exports the same
names. The `-link-N` stage covers missing named imports, including aliases.
Count the four entries first in receipt order, then their dependencies in
discovery order. A missing expected request stops at `-coverage`.

Neither link pass evaluates a suite. The test runner, child process and
SQLite interfaces use stand-ins. Dynamic test imports, generated modules,
child scripts and runtime values remain outside this check. The separate
runtime export probe checks for callable `Zenon.getChainIdentifier` and
`Zenon.getNetworkID` without invoking either method. The source pass
alone cannot confirm the installed SDK or x402 exports.

The optional `official_interop` input defaults to false. It adds four
official suites with 4, 3, 6 and 4 tests respectively. These use mock
signatures and include loopback HTTP. Each needs an exact success
summary and a zero exit. A disabled selection has no test outcome.

The independent `zenon_funding` input also defaults to false. It selects
the following SDK suites in order, using the same installation that
passed the package checks. Each input enables only its own selection.

| Test file suffix after `test/service-credit-zenon-` | Required passes | Scope |
| --- | ---: | --- |
| `funding-intake-http-post-v1.test.js` | 11 | Listenerless HTTP intake, durable binding and recovery |
| `funding-post-v1-payer-recovery.test.js` | 11 | SQLite reopen, child process interruption and link fixtures |
| `intake-to-credit-offline.test.js` | 1 | A single durable credit and replay across restart |
| `https-funding-to-service-offline.test.js` | 4 | Test certificate generation with OpenSSL, loopback HTTPS and service replay |

Each suite gets a separate Node process and private temporary directory
on the hosted runner. The first three suites call the installed SDK's
`prepareBlock` with synthetic keys, local ledger responses and zero required
difficulty. The HTTPS suite signs a synthetic block and records publication
in memory. No live payment is sent.
The job requires successful process exits and checks all four reporter
summaries together. Missing files, reordered results, skipped cases or
incorrect per-file counts fail the step. A later pass cannot replace a
failed suite. The final package check follows all selected suites.

For a failed or missing summary, `funding-suite-N` identifies the first
unverified position in the table. A matching failed summary can also
report `funding-suite-N-case-M` for the first failed top-level test, using
one-based positions. The diagnostic excludes test names and error text.
If the stream ends early, the checker inspects complete summaries in
order and still rejects the group.

Hosted installation, installed code and these optional suites require
separate execution scope. The local DATA tests exercise the reporter
with synthetic summaries. The [installed run](#installed-runtime-on-ee747dc7)
verified the complete funding group. Linux G1 acceptance remains open.

---

[← Package checks on a selected host](installation.md) · [Guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [→ Funding, grant and service execution](scenario.md)
