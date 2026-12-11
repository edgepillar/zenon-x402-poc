# Zenon x402 Prototype

This research project explores how Zenon can settle HTTP payments using
[x402](https://www.x402.org/) v2's `exact` scheme. The buyer authorizes a Zenon
`UserSend` block. The facilitator checks its binding to the selected resource
and payment terms before settlement.

The prepaid API-credit candidate extends that design to one Zenon funding
operation, one grant, and many metered API requests. The provider accounts for
service units locally and ties recovery to the original payment and request.

## Try the mock demo

Use Node.js 24 and npm.

```sh
git clone https://github.com/edgepillar/zenon-x402-poc.git
cd zenon-x402-poc
npm run demo
```

The mock demo shows the HTTP 402 challenge, a mock settlement, and the protected
response in one process. It uses a local fetch adapter and requires no package
installation, wallet, listener, or network connection.

For the separate prepaid credit example, use `npm run --silent demo:service-credit`.
It demonstrates three unique requests and exact replay against a mock grant.

## Develop and test

Use `npm ci --ignore-scripts` when working on code that needs the locked runtime
dependencies. The mock quick start can run directly from the checkout.

Use a stable Node.js 24 release on a supported platform to inspect the selection
with `npm run test:plan`. Use Node.js 24.19.0 with `npm test` to run the same 108
controls used by GitHub Actions. These controls cover the current source,
dependency contract, and selected components. Native SDK, SQLite, HTTPS, and
payment behavior have their own acceptance lane.

## Product status

All G0–G5 product acceptance gates remain open. The Linux acceptance target is
one funding operation, one grant, 100 distinct metered API requests, exact replay,
and recovery after interruption. The operator commands remain research candidates.

- [Current status and accepted evidence](STATUS.md)
- [Roadmap and qualification gates](docs/ROADMAP.md)
- [Buyer command](docs/API_CREDIT_OPERATOR_CLI.md) and [provider command](docs/ISSUED_PROVIDER_OPERATOR_CLI.md)
- [Linux acceptance harness](docs/API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md)
- [Qualification history](docs/QUALIFICATION_HISTORY.md)
- [Long-form design reference](PROJECT_REFERENCE.md)

Use disposable testnet resources only in separately qualified runs. For trust
boundaries, sensitive records, and vulnerability reporting, see the
[security policy](SECURITY.md).

Licensed under [Apache 2.0](LICENSE).
