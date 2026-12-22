# API credit RUN module admission source candidate

The shared guard has a local Node loader test using repository files.
The native reader, installed namespace, CLI and Linux entry remain unqualified.
G0/G1/G2 acceptance stays OPEN. Existing native qualifications retain their
original source and controlled-resolver scope.

## Fixed byte policy before credential acquisition

RUN uses `src/api-credit-native-package-admission.js` after argument, runtime
and visible context admission. It reads the fixed catalog next to that source,
checks its compiled byte count and SHA-256 before parsing, then eagerly admits
every listed file. There is no path or policy input from a descriptor, argv,
environment, package lock, old cache or operator JSON. Missing ordinary
`node_modules` is a refusal, never an instruction to install or use a cache.
Keyless inspection keeps its separate SDK-free graph.

The [buyer catalog](../src/api-credit-module-catalog.json) selects application
files, root `package.json` and 404 retained package-source files. The
[source observation](../qualification/acceptance/api-credit-current.source-observation.json)
records the separate buyer and provider counts and the shared guard digest.
This is a reviewed selection; the lock, version labels and an old reachable
subset do not establish a complete ordinary installation. All resolved/loaded
non-builtin targets must still be catalog members. Nine direct SDK/core/Noble
edges also have exact parent/specifier/target contracts, including four fixed
imports in `api-credit-native-package-entries.js`. The CLI dynamically imports
that entry under the guard before importing/calling the operator launcher.
This eagerly loads the package entries without constructing a key or client.

The source reader bounds regular-file reads, rejects observed symlink ancestors
and multi-link files, compares path/descriptor identities around each read,
requires exact bytes and EOF, and closes each opened descriptor once. It also
checks every existing ancestor `package.json` inside the project root against
the catalog; unexpected metadata is refused. A close failure retains the known
descriptor privately as UNKNOWN. There is no automatic close retry or cleanup.
These are cooperative observations, not atomic filesystem exclusion.

A directory inside the installation must not change around a read. A parent
above it must keep its identity, permissions and owner, but its entries may
change. Unrelated programs create files in shared parents such as `/tmp` or a
home directory at any time, and the catalog hash already decides the content.

## Ordinary resolution and actual loader source

[Node 24.19 synchronous hooks](https://nodejs.org/download/release/v24.19.0/docs/api/module.html#customization-hooks)
can be registered programmatically before subsequent dynamic imports. Static
imports of the bootstrap have already run. The fixed binding uses
`registerHooks`, delegates resolution and loading to Node, and returns the
identical admitted result objects. It never replaces source, overrides a
resolved URL or changes a returned format.

[Node 24.19.0](https://github.com/nodejs/node/blob/v24.19.0/lib/internal/modules/customization_hooks.js#L304-L330)
passes class instances to both hooks. The guard checks their three own data
properties. Resolution passes the original context through and binds the
catalog edge to the original parent URL. The reader and loader results still
require plain records.

The [CommonJS loader](https://github.com/nodejs/node/blob/v24.19.0/lib/internal/modules/cjs/loader.js#L1132-L1141)
can defer format detection until after the load hooks return. For a catalog
CommonJS `.js` file under `node_modules/`, the guard supplies the pinned
`commonjs` hint to `nextLoad` when the format and import attributes are
both undefined and the conditions match Node's standard `require` list.
[Node merges that hint](https://github.com/nodejs/node/blob/v24.19.0/lib/internal/modules/customization_hooks.js#L173-L183)
into the load context. Other loads retain the original context. An absent
or different format in the **result** still fails, with no fallback load.
The regression checks use inert bytes and a stand-in default loader.
The [hosted runtime on 8f4d6f31](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50749382311/job/156602566996)
passed the installed SDK export probe with this guard. The log does not
isolate which load required the hint. The later funding step failed.

The pure guard rechecks selected source bytes around loading and compares the
actual returned source bytes, final format and optional response URL with the
catalog. Only genuine builtins delegated to their normal canonical `node:` URL
are admitted as builtins. Unlisted resolved modules, including optional native
addons or global-folder targets, are sticky refusal. An ordinary lookup that
throws without producing any target propagates unchanged; this permits a
package's normal missing-optional-dependency fallback without admitting code.

Caught refusal does not reset the guard. The CLI checks its state around
package entry loading and again after importing the launcher. The launcher
passes a combined stage and package check through the existing opening
callbacks, including those on both sides of deferred imports. It checks
readiness before command hosting and after cleanup. A lost or throwing
readback during startup prevents a successful exit even if the next read
would succeed. Closing an existing owner does not require package readiness.
Unknown ownership, reentry and loader uncertainty stay UNKNOWN. Hook ownership
is retained for the process lifetime, with no deregistration or retry API.

## Bounds and trust premises

The pure guard caps the catalog at 1024 rows, 8 MiB total source and 1 MiB per
file. Its lifetime limits are 8192 source reads/64 MiB declared source bytes,
32768 resolutions and 8192 loads. The native reader separately caps 32768
file reads/64 MiB planned allocations and 65536 read calls, including metadata.
These are resource bounds, not wall-clock deadlines or OS-enforced quotas.

The Node executable, already-executed CLI/bootstrap sources, these two guard
modules and the deployment's protection of their compiled catalog pin remain
trusted control plane. The catalog cannot authenticate its own checker. The
visible context gate cannot undo preloads, authenticate process metadata or
detect all hidden hooks/caches. The guard is not a hostile-code, worker, network
or permissions sandbox; it does not restrict general builtin capabilities.
Future source/dependency changes require a new reviewed catalog and pin.

## Evidence boundary

The DATA entry exercises the actual pure guard with declared in-memory byte,
resolver and loader ports. It never evaluates those source bytes, imports a
package, touches an installed namespace, opens a file or registers a hook.
The separate [loader test](../test/api-credit-module-hooks.test.mjs) in the
offline recovery selection registers both hooks in its own Node process.
It reads the test sources into memory and uses the ordinary loader for a local
ES module, a CommonJS fixture, both catalog JSON files and builtins. Its
test catalog is derived from those files. The fixture compares the loaded
module's row with both application catalogs. The test does not select either
native package reader or establish installed-package provenance. The 108
hosted controls remain a separate profile and exclude the loader test.

A new source-bound ordinary-install/native/Linux qualification is still needed
before claiming runtime acceptance. No SDK construction, signature, SQLite,
socket, nonce search, PREPARE, payment or live pilot is authorized by these
source/DATA results.

The returned-client failed-opening branch uses the fixed
`api-credit-returned-opening-custody.js` owner. It requests the original client
and wallet stops once, revokes file admission, and rechecks both current owners
at physical close and on later clean observations. A cached stop callback is
not a current release observation. This native binding remains unexecuted.

The original-funding identity/result helper is a dependency of the ledger model
and is included in this RUN catalog. The additional provider grant-reader core
and native borrowed-store binding are separate API source; they are not selected
by the buyer CLI or mounted as a network route by this catalog. Capability
verification, SQL query and HTTP recovery acceptance remain unexecuted.

The explicit version-two stored-query profile and its pure file protocol are
now included in the buyer source selection. The fixed recovery binding imports
only the named existing four-table spending owner before resolving its original
profile; the same owner must close before the existing HTTPS query import.
The complete ready-profile hash is independently supplied, so a custody row
cannot promote its own CA or transport budgets. This is source admission,
not native SQL/HTTPS or fresh-process acceptance.
