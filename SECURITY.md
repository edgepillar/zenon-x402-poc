# Security policy

This repository contains a research prototype for Zenon-backed x402 payments and
prepaid API credits. [Current status](STATUS.md) records the accepted evidence
and open gates. Use mock mode for development and separately qualify any
operational testnet run with disposable, minimally funded resources. Production
and mainnet use require separate acceptance.

## Report a vulnerability

Use the repository's [issue tracker](https://github.com/edgepillar/zenon-x402-poc/issues/new)
to request a private reporting channel. Keep the public request generic.
Share vulnerability details and reproduction material only after a maintainer
has established a private channel.

In a private report, include the exact revision, affected entry point, expected
and observed behavior, and the smallest synthetic reproduction that shows the
problem. Replace wallet material, credentials, signed payloads, private paths,
and operator records with synthetic values. Preserve operational evidence in
controlled private storage.

## Trust boundaries

### Payer and facilitator

The payer authorizes one exact signed Zenon account block. Keep buyer
mnemonics, private keys, keyfiles, and credentials in payer custody. The
facilitator receives the signed payment data needed to validate and settle the
selected authorization. Its authority is bounded by the payer's signed value,
recipient, asset, and resource.

The runtime relies on its selected host, process owner, dependency graph,
and explicitly trusted in-process dependencies. Local object checks and process
ownership controls have their documented boundaries. Deployment requires an
independently reviewed runtime and package profile.

### Chain and transport

The experimental network label describes a selected lane. Chain identity
requires independently accepted chain and genesis data, active rules, and
frontier linkage. Historical pinned observations are operator trust inputs.
Treat RPC agreement, subscription notifications, and local admission as
observations within that trust model. Canonical inclusion, finality, and
production operation require their own evidence.

Keep credential-bearing RPC URLs, keys, and operator data private. The SDK can
log complete URLs. Configure authenticated transport and resource limits at
the external boundary. A service mode selected in source or a successful
dependency check establishes only its recorded scope.

### Storage and process ownership

The journal and service-credit SQLite store assume a reliable local
filesystem and cooperating local owners. Keep databases, journals, recovery
checkpoints, signed blocks, payment headers, and their copies private. Their
contents can include sensitive plaintext. Protect backups and retained failure
evidence with the same access controls as the original data.

Treat raw service-credit model and store handles as privileged capabilities.
Grant activation, revocation, reconciliation, and owner recovery belong to
trusted server-side composition. The client receives only the intended grant
proof and bounded results.

## Payment and service invariants

- Bind the signed block to the x402 version, canonical resource, exact
  requirement, chain profile, payer, recipient, concrete asset, and canonical
  positive amount. Verify the reconstructed block hash and bind the signing key
  to the payer address before publication.
- Keep the salt of a payment private, like the complete payment header. The block is
  public, and only the salt shows that a payment comes from its buyer.
- Bind one retained funding original to its stored challenge and selected
  grant. A `BOUND` response acknowledges retained intake. Grant activation
  requires authenticated inclusion under the selected provider policy.
- Keep grant terms immutable and meter calls against the selected offer and
  pinned cost policy. The signed request ceiling bounds what the provider can
  charge. An expired or revoked grant leaves its historical records available
  for exact recovery.
- Persist reservation and execution admission before invoking service work.
  Reuse an exact original request and its committed result on replay. A changed
  request under the same ID is refused. A new payment requires its own
  authorization.
- Preserve uncertainty after a lost submission acknowledgement, service
  response, or process exit. Keep unresolved spending and execution holds
  attached to the original. Recovery reconciles the retained identity and
  requires a proven owner transition before new work.
- Treat SDK timeout, process termination, and descriptor closure as separate
  observations. Declare a clean close only when the selected owner and its
  required resources have reached their documented terminal states.

## What `npm audit` reports

On 27 December 2026 it names ten packages because of four advisories.

- `ws` 8.21.3 ([GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr))
  connects the SDK to the node. The node that you choose could exhaust the memory of the
  program. Outside the tests, no server here uses this package.
- `zod` 3.25.76 ([GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5))
  checks payment headers in `@x402/core`. Node limits the headers of a message to 16 KB,
  so nobody can send the oversized lists that an attack needs. `@x402/core` 2.35.0 uses a
  repaired version.
- `elliptic` and `pbkdf2` belong to `crypto-browserify`, which the SDK needs only in a
  browser. Node does not load them.

These versions belong to the pinned profile of the acceptance runs. Read the report again
before you use this code for anything else.

A project that installs this package gets an older `ws`, 8.18.3, because the SDK asks for it and npm
follows only the settings of your own project. It has two more advisories of the same kind. This gives
your project a repaired version before you install the package:

```sh
npm pkg set overrides.ws=^8.23.0
```

## Known limits

- Mock runs establish local protocol behavior. Hosted CI supplies selected
  source and component checks. The current Linux, installed-package, SQLite,
  HTTPS, and interruption acceptance gates are listed in [STATUS.md](STATUS.md).
- Authenticated chain verification, canonical finality, and the selected
  Dynamic Plasma profile have separate gates. The first non-DP product slice
  has its own prerequisites.
- Storage isolation is local and cooperative. Multi-host fencing, at-rest
  encryption, and secure deletion require separate designs and evidence.
- Clearing a JavaScript key-pair object is best-effort reference hygiene.
- Retention deadlines and ambiguous acknowledgements preserve reconciliation
  obligations. Only independently accepted evidence can resolve the original.

For individual source-level assumptions, see the
[long-form security reference](SECURITY_REFERENCE.md),
[buyer operator boundary](docs/API_CREDIT_OPERATOR_CLI.md), and
[provider operator boundary](docs/ISSUED_PROVIDER_OPERATOR_CLI.md).
The [qualification history](docs/QUALIFICATION_HISTORY.md) retains the
original source and runtime scope of earlier results.
