# Pay with ZNN from your own program

A program that uses the official x402 client can pay sellers in ZNN. It needs two parts of
this repository: a wallet that signs the payments, and a class that explains Zenon to the
official client. This works only on the testnet.

## In your own program

Add this repository and the official `fetch` wrapper to your project.

```sh
npm install @x402/fetch@2.23.0 github:edgepillar/zenon-x402-poc
```

```js
import { wrapFetchWithPayment, x402Client } from '@x402/fetch';
import { StoredZenonPayments } from 'zenon-x402-poc/src/stored-zenon-payments.js';
import { ExactZenonScheme } from 'zenon-x402-poc/src/x402-exact-zenon-client-scheme.js';
import { ExactZenonClient } from 'zenon-x402-poc/src/zenon-payment.js';
import { selectOperatorTrustedExecutionPolicy } from 'zenon-x402-poc/src/zenon/operator-trusted-execution-policy-selector.js';

const { env } = process, network = 'zenon:testnet', asset = 'zts1znnxxxxxxxxxxxxx9z4ulx';
const { policy, rpcUrl } = selectOperatorTrustedExecutionPolicy(env);
const wallet = new StoredZenonPayments(
  new ExactZenonClient({ operatorTrustedChainPolicy: policy, rpcUrl, environment: env }),
  { limits: { [asset]: { payment: '100000', day: '1000000' } } },
);
const client = new x402Client()
  .setSpendControls({ allowedAssets: [{ network, asset }] })
  .register(network, new ExactZenonScheme(wallet));
const fetchWithPayment = wrapFetchWithPayment(fetch, client);

const reply = await fetchWithPayment('https://seller.example/report');
```

The environment needs the lines for the current public testnet from
[.env.example](../.env.example) and the words of a test wallet in `ZENON_MNEMONIC`.
[One command](PUBLIC_TESTNET_PAYMENT.md) makes such a wallet and shows how to get free test
coins.

- **Limits.** The wallet never spends more than `limits` allows, in atomic units: here
  0.001 ZNN for one payment and 0.01 ZNN in 24 hours. It refuses every token without an
  entry. Programs that start in the same folder share the limits. Without `limits`, a seller
  can ask for everything that the wallet owns.
- **Waiting.** A payment takes about ten seconds, until the next momentum. A wallet without
  fused Plasma first computes a proof of work, which takes about half a minute on average.
- **Status 402 after a payment.** The seller refused the payment, or the network needs more
  time. Read the reason in the `PAYMENT-RESPONSE` header. After `settlement_pending`, call
  the same address again a few seconds later. The wallet then sends the same payment.
- **Stops and lost connections.** The wallet keeps each payment in `.runtime/payments` until
  it has an outcome. Call the same address again, also after a restart. Nothing is paid
  twice.
- **Several payments at once.** Each block of a Zenon account builds on the one before it.
  If your program asks for several resources at once, the wallet pays for one after the
  other. Two programs should not pay from the same account at the same time. Give each its
  own with `accountIndex`.
- **Many requests.** Paying for every single request is slow. If the seller offers
  [credits](CREDITS.md), one payment buys many requests.

## From the command line

`npm run buyer` and the [example client](../examples/official-client.mjs) take the address
and the most that this payment may cost, in atomic units. Without the second number, they
pay at most 1. `ZENON_DAILY_LIMIT` limits 24 hours.

```sh
ZENON_DAILY_LIMIT=1000000 npm run buyer -- https://seller.example/report 100000
```

## What the tests show

The [limits](../test/spending-limits.test.mjs) and the
[kept payments](../test/stored-zenon-payments.test.mjs) have their own tests. The
[command test](../test/simple-commands.test.mjs) pays with both clients on a synthetic node,
reaches both limits and buys three resources at once with one wallet. The program above also
ran on that node on 23 December 2026, with version 2.23.0 of the official packages and with
2.35.0. A real payment is not part of it.
