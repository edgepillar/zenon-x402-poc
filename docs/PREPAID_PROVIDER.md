# Sell prepaid requests on the public testnet

One payment in ZNN buys a fixed number of requests. Two commands set up the
provider and run it. They sell one offer to one buyer. The product is a
demonstration: every new request returns another receipt code, and repeating a
request returns the same code without another charge.

This works only on the testnet. It is not the acceptance of the product, which
the [roadmap](ROADMAP.md) describes.

You need Node.js 24 or 26 on Linux or macOS and the network lines in `.env`. Steps 1 and 3 of
[the first payment](PUBLIC_TESTNET_PAYMENT.md) show how to get them. To see both sides first, [try them without coins](#try-it-without-coins).

## Set up

1. Ask the buyer for the address that will pay and for the public key that will
   sign the requests. The [buyer's first command](PREPAID_BUYER.md#make-the-key)
   prints both as `buyer`. Then write `settings.json`:

   ```json
   {
     "name": "my-shop",
     "origin": "https://127.0.0.1:8443",
     "payTo": "z1...",
     "amount": "100000",
     "requests": 100,
     "hours": 24,
     "buyer": { "address": "z1...", "capabilityPublicKey": "..." }
   }
   ```

   | Setting | Meaning |
   | --- | --- |
   | `name` | names the provider, its offer and its records |
   | `origin` | the HTTPS address of the provider, with its port |
   | `payTo` | the address that receives the payment |
   | `amount` | the price of all requests in atomic units; 100000000 is 1 ZNN |
   | `requests` | how many requests the payment buys, 100 to 10000 |
   | `hours` | how long the offer and the requests are valid |
   | `buyer` | the only buyer who can pay |
   | `confirmations` | optional, 2 to 30, 3 by default |
   | `listen` | optional, the IP address of this computer to listen on; with the default `127.0.0.1`, only this computer and a proxy on it can connect |
   | `behindProxy` | optional, whether visitors come through a proxy; `true` by default for `127.0.0.1`, otherwise `false` |

2. Create the provider. The command reads the newest momentum of the network and
   writes everything into a new private directory.

   ```sh
   node src/issued-provider-setup-cli.js settings.json my-shop
   ```

3. Put a certificate for the address in `origin` into the directory. For a
   provider on your own computer:

   ```sh
   node examples/certificate.mjs my-shop
   ```

4. Give the buyer `my-shop/offer.json` and, for your own certificate,
   `my-shop/tls-cert.pem`. Keep every other file private. The buyer can then
   [pay and use the requests](PREPAID_BUYER.md#pay).

## Run

```sh
node src/issued-provider-run-cli.js my-shop
```

The command waits for the payment, follows its confirmations, activates the grant
and serves the requests:

```text
Waiting for the payment at https://127.0.0.1:8443/funding
AWAITING_INCLUSION at momentum 121494
INCLUDED_BELOW_THRESHOLD at momentum 121498
THRESHOLD_OBSERVED at momentum 121500
Serving grant_... at https://127.0.0.1:8443
```

The buyer waits about a minute between the payment and the first request. A
payment that the network would refuse, for example because the buyer owns too
little, gets the reason as its reply, and the provider keeps waiting.

Stop the provider with Ctrl-C whenever you like. Started again with the same
command, it continues where it stopped: it waits for the payment, completes a
payment that it had accepted, or serves the rest of the grant. The payment is
never taken twice. If the node does not answer for a while, or something else breaks,
the command [continues by itself](#what-runs-behind-it). It ends when the offer expires
before anybody paid.

Anyone who can reach the port can connect. Without a proxy, one address may therefore
hold only 8 connections and start 500 in a minute. Otherwise a single visitor could keep
the buyer out. Behind a proxy all visitors have the same address, so the proxy has to
limit them. It must pass TLS through, because the provider has the certificate.

## Try it without coins

A [practice network](PRACTICE_NETWORK.md) is a Zenon network on your computer, with a wallet that has coins already. Here you are both the
provider and the buyer. In the folder of this repository, install its packages and start the network:

```sh
npm ci --ignore-scripts
node examples/practice-network.mjs practice
```

In a second terminal, make the key of the buyer:

```sh
cd practice
node ../src/prepaid-buyer-cli.js create my-purchase
```

Save the `settings.json` from above in the folder `practice`, with the printed line as `buyer` and the address after `ZENON_PAY_TO` in
`practice/.env` as `payTo`. Then set up the provider and start it:

```sh
node ../src/issued-provider-setup-cli.js settings.json my-shop
node ../examples/certificate.mjs my-shop
node ../src/issued-provider-run-cli.js my-shop
```

In a third terminal, pay for 100 requests and use ten of them:

```sh
cd practice
export NODE_EXTRA_CA_CERTS=my-shop/tls-cert.pem
node ../src/prepaid-buyer-cli.js buy my-purchase my-shop/offer.json 100000
node ../src/prepaid-buyer-cli.js use my-purchase 10
```

## What runs behind it

The second command starts the [provider command](ISSUED_PROVIDER_OPERATOR_CLI.md)
and its [observer](ISSUED_PROVIDER_OPERATOR_CLI.md#observe-the-payment) and sends
the control requests that an operator would send. The
[test](../test/issued-provider-run.test.mjs) sells 100 requests on a synthetic
node with active Dynamic Plasma. It kills the command before the payment, during
its settlement and while it serves, and lets the node fail in between.

After a stop, the command first takes the port of the provider, so that no second
one works on the same sale. It asks the network for the payment that the provider
accepted. Only if the network never got it, it sends the same signed block again,
and never for an offer that has expired. The provider command then completes its
own record of the payment.

It does the same by itself when something breaks meanwhile: the provider command ended,
the node did not answer, or the provider took a payment and could not send it within half
a minute. It then reports `Interrupted`, with the reason. After 30 failures in a row,
which take about half an hour, it ends.
