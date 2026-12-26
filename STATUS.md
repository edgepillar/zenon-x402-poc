# Current API-credit application status

Target: one Zenon funding -> one grant -> many metered API requests, with exact
replay and recovery using the original payment and request.
**All G0-G5 product acceptance gates remain OPEN.**

## Current source and evidence

The [source observation manifest](qualification/acceptance/api-credit-current.source-observation.json)
pins the buyer and provider catalog inputs at `c138b082df5f98487b6b9510fc0ccf9151e47673`.
Verify the catalogs and their selected source files with the reviewed manifest digest.

```sh
node scripts/report-current-api-credit-profile.mjs \
  --source-only-sha256 ee01c52c79f3839ec5e129ab492e1f7e77a3fa311afc4d328bf6741cde44245a
```

To verify the manifest in a committed revision against its named Git baseline,
run the read-only Git check. It defaults to `HEAD` and also accepts a full
observation commit ID. It checks both catalogs and every selected application
source in the named baseline and then in the observation commit. Both checks
must match for the command to succeed. The report gives a status for each
revision. Both commits and their selected Git objects must be available locally.

```sh
node scripts/check-current-api-credit-baseline.mjs
```

The source observation carries zero DATA controls. Its runtime selections are
Node 24.19.0, SDK 1.0.5 and x402 core 2.23.0. The [retained source profile](qualification/acceptance/api-credit-current.source-profile.json)
continues to select the [V98 application candidate](qualification/profiles/api-credit-application-source-v98.json)
and its historical evidence.

## What works today

All of this runs with a synthetic Zenon node after every change. On 23 December 2026 it also ran on
the public testnet with free coins. [One command](docs/PUBLIC_TESTNET_PAYMENT.md) made the
[first payment](https://explorer.testnet.zenon.info/transaction/0283ee71f1b0085e73935a237857bd647a39591f859bcaf4d65267c49e78af8f).
[Another one](docs/PUBLIC_TESTNET_PAYMENT.md#pay-in-every-other-way) then paid in 15 ways, and all of
them worked. The [record](docs/evidence/public-testnet-2026-12-23.json) has every block, and
[this list](docs/X402_SUPPORT.md) links the transactions. Five
[later payments](docs/evidence/public-testnet-2026-12-24.json) ran the versions of the next two days.

- **Payments with the official x402 packages.** [This list](docs/X402_SUPPORT.md) names each part
  of x402 and says whether it works with ZNN.
- **Credits.** [One payment buys many requests](docs/CREDITS.md) from an official x402 server.
- **AI agents.** An agent can have [a wallet with limits](docs/AGENT_WALLET.md) and buy from any
  shop. It can also pay for [tools](docs/PAID_MCP_TOOLS.md) and for the
  [work of another agent](docs/PAID_AGENTS.md).
- **A prepaid provider.** The [provider](docs/PREPAID_PROVIDER.md) sells one offer to one
  [buyer](docs/PREPAID_BUYER.md): one payment, one grant and 100 requests. Both sides can stop at
  any time and continue without a second payment. The
  [purchase test](test/purchase-commands.test.mjs) and the
  [native application test](test/issued-provider-native-application.test.mjs) use synthetic keys
  and observations. On the public testnet, [one payment](https://explorer.testnet.zenon.info/transaction/7e7a4dc336715a873f9221fd134868e9b1453dc10703895f57b8312f1fbd4a97)
  bought one grant. The provider was killed after 60 requests, and another process served the other 40
  and repeated all 100 results. The ledger shows one grant with 100 used units. G1 remains open until
  the owner of this repository decides.
- **Systems.** Buyers and shops run on Linux, macOS and Windows. The prepaid provider needs Linux or
  macOS.

The [changes of December 2026](docs/CHANGES_DECEMBER_2026.md) explain how each part came to work
and which faults were found on the way.

## Hosted runs and evidence

**All 44 installed runtime tests passed on [ee747dc7](https://github.com/edgepillar/zenon-x402-poc/commit/ee747dc7ca40c8694c75c93b9ec717501123951e).**
The [manual Ubuntu run](https://github.com/edgepillar/zenon-x402-poc/actions/runs/51071263454/job/157692157207)
enabled all eight options. Both roles reported `READY`. All 404 selected
package files matched before and after the 17 official x402 mock cases
and 27 synthetic Zenon funding cases. These included payer recovery,
SQLite reopen and loopback HTTPS replay. See the [run evidence](docs/linux-acceptance/hosted.md#installed-runtime-on-ee747dc7).
G1 still requires one grant, 100 distinct requests, exact replay and
recovery of the same results in a fresh process.

**The [second hosted runtime attempt](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50749382311/attempts/1)
failed in the Zenon funding step on [8f4d6f31](https://github.com/edgepillar/zenon-x402-poc/commit/8f4d6f314da30a0ed9f3e79aa64333b513b545b6).**
With all eight options enabled, both roles reported `READY`. The installed
SDK and other export checks, application probes, startup refusal checks
and all **17 official x402 mock interop cases** passed. The last suite
started was payer recovery. The job never verified the 27 funding cases
as a group. Both final integrity checks passed. The original cause remains unknown.

**The [first hosted runtime attempt](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50727604745/attempts/1)
failed during SDK import on [86508443](https://github.com/edgepillar/zenon-x402-poc/commit/865084436bc0d6c99ee79dfeb30b59e1974dc39c).**
Both roles reported `READY`. The export probe stopped at `load-sdk` with
an unknown cause. All eight options were selected and **0 of 44 installed
test cases ran**. The package recheck and final checkout check passed.

**Manual package admission passed on [81e64bd5](https://github.com/edgepillar/zenon-x402-poc/commit/81e64bd5dbc7960752f891ef8f394d9281d5376d).**
The [hosted run](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50726099381/attempts/1)
installed 112 packages and matched 404 files against both catalogs. The buyer
and provider each reported `READY`. The installation recheck and final Git
checkout check passed. The job linked installed sources without evaluating
them. This run selected admission only.

The [earlier run](https://github.com/edgepillar/zenon-x402-poc/actions/runs/50719193504/attempts/1)
on [01c64020](https://github.com/edgepillar/zenon-x402-poc/commit/01c6402059b237c0895b08fccae40f5bca2cf97b)
passed the package and role checks but failed at the final checkout check.

| Lane | Published scope and acceptance boundary |
| --- | --- |
| Source-bound local DATA | The [V98 result](qualification/recovery-inspection-local-hold.actual-local-result.json) records 919 fresh application controls and 1,626 unchanged V97 application controls. The 181 Linux memory-harness controls were executed with the affected source. The 43 supervisor memory controls remain separate. |
| Recorded API delivery DATA | The [local result](qualification/recorded-order-delivery.actual-local-result.json) covers 163 memory controls, including 100 distinct deliveries, exact repeat, delivery acknowledgement loss, and preserved 64-entry policies. The [owned application result](qualification/recorded-order-application-owner.actual-local-result.json) adds 15 passing memory controls for receipt reuse, recovery and close. The funding-to-grant fixture uses a preloaded grant. These results are outside the V96 count. |
| Current offline checks | The [offline commands](docs/API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md#run-the-offline-checks) run the Linux DATA suites and simulated exchange or the separate recovery contracts. Both check the V3 plan without running its 108 tests. See [recorded result interpretation](docs/API_CREDIT_RECORDED_SERVICE_RESULTS.md#reading-an-inspection-result) for the distinction between a provider cache and an observed response. |
| Required hosted CI | [Current capacity profile V3](docs/CURRENT_CAPACITY_QUALIFICATION_PROFILE_V3.md) selects 108 controls over 22 inputs. Its workflow does not install dependencies or execute SDK/x402 packages, SQL, sockets, signing, nonce search or the native application. Each hosted result requires its own exact-head check. |
| All JavaScript tests | The [installed test workflow](.github/workflows/installed-tests.yml) runs every test file with the locked packages on pull requests and `main`, including the native provider tests. It also runs the qualification files that need no explicit selection. A file that exits without a test summary fails the run. This is not a required check. |
| Service credit integration | The [workflow](.github/workflows/integration.yml) runs on pull requests targeting `main` and pushes to `main`. [All seven jobs passed on PR 917](docs/linux-acceptance/hosted.md#service-credit-integration-on-pr-917). SQLite recovery, loopback HTTP and installed x402 ran in separate tests. The 100-request example ran in memory. G1 remains open. |
| Native Linux product | The [acceptance harness](docs/API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) and [operator command contract](docs/API_CREDIT_OPERATOR_CLI.md) describe the candidate flow. Payments through the operator commands, installed-namespace qualification and Linux product acceptance remain unestablished. |
| Retained qualification | Historical clean, bounded-pending, response-loss and recovery records keep their original source/runtime scopes. Reuse requires unchanged inputs and valid provenance; failures and UNKNOWN outcomes stay recorded. |

The funding recovery application retains the original operation and child
when inspection throws or returns an opaque receipt. The parent exposes a
local HELD view with unknown child activity. The cached close rejects
while the held operation awaits reconciliation.
The [V98 proof manifest](qualification/recovery-inspection-local-hold.proof-manifest.json) binds the DATA results and buyer source pins.
Native interruption and physical release acceptance remain open.

## Required product acceptance

| Gate | Remaining acceptance |
| --- | --- |
| G0 | Establish the complete supported graph, runtime and entry/data profile; verify uncovered changes and classify relevant failures. Required PR checks remain enabled. |
| G1 | Run the documented product flow with one funding, one grant and 100 distinct metered requests. Verify exact replay, reopen counts and concurrency/restart-safe spending limits on Linux. |
| G2 | Verify funding ACK loss, service commit loss, fresh-process reopen, signer response loss, stale-owner and late-close cutpoints, with observed physical release or controlled HELD. |
| G3a / G3b | Accept the pinned binary/genesis/active-rule trust profile before network use. Qualify Dynamic Plasma separately for the DP profile; it does not block the first non-DP slice. |
| G4 / G5 | Complete the prerequisite gates, bounded testnet operations and independent review before a separate economic/mainnet decision. |

See the [roadmap](docs/ROADMAP.md) for the full criteria and scope boundaries.

## Evidence navigation

- [Qualification history and frozen version record](docs/QUALIFICATION_HISTORY.md).
- [Source-bound acceptance evidence inventory](qualification/acceptance/api-credit-v1.evidence.json).
- [Inventory command and result](qualification/acceptance/api-credit-v1.inventory.actual-local-result.json).

`node scripts/report-acceptance-evidence.mjs` reproduces the retained inventory.
It does not execute the missing native product acceptance flow.
