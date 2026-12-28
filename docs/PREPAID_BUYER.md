# Buy prepaid requests on the public testnet

One payment in ZNN buys a fixed number of requests from a
[prepaid provider](PREPAID_PROVIDER.md). Three commands make the key, pay and use
the requests. This works only on the testnet.

You need Node.js 24 or 26, the network lines in `.env` and a testnet wallet with enough
ZNN. Steps 1, 3 and 5 of [the first payment](PUBLIC_TESTNET_PAYMENT.md) show how to
get them. `ZENON_PAY_TO` is not needed. [Without coins](PREPAID_PROVIDER.md#try-it-without-coins), you can try both sides on your own
computer. If the provider has its own certificate,
also trust it:

```sh
export NODE_EXTRA_CA_CERTS=tls-cert.pem
```

## Make the key

```sh
node src/prepaid-buyer-cli.js create my-purchase
```

Give the printed line to the provider. It contains the address of your wallet and
the public half of a new key. The private half stays in the new directory. Who has
it can use your requests, so keep the directory private.

## Pay

The provider answers with the file `offer.json`. The last number is the most that
you allow, in atomic units. 100000000 is 1 ZNN.

```sh
node src/prepaid-buyer-cli.js buy my-purchase offer.json 100000
```

The command pays only if the provider asks for exactly this offer: the price, the
payee, the number of requests and the expiry. A wallet without fused Plasma first
computes a [proof of work](PUBLIC_TESTNET_PAYMENT.md#the-proof-of-work), which takes a few
seconds on a laptop.
After the payment the command waits about a minute until the provider activates the grant.

If the provider cannot take the payment yet, the command sends the same one again, for up to five
minutes. If the provider does not answer at all, for example because somebody starts it again, each
of these commands tries for a minute. If the command stops, start it again. It keeps the signed
payment in the directory and sends the same one, which the network takes only once. If the provider
refuses a payment, the command prints the reason and makes sure that the network does not have it.
Only then the next start signs a new one.

## Use the requests

```sh
node src/prepaid-buyer-cli.js use my-purchase 10
```

It prints the next ten results and adds them to `results.jsonl` in the directory. A
request that was interrupted costs nothing more when it is repeated. Run `buy` again
to see how many requests are left.

## In your own program

The class `PrepaidBuyer` in [src/prepaid-buyer.js](../src/prepaid-buyer.js) does the
same for a program. It pays with the official x402 client and signs each request
with the key. The [test](../test/issued-provider-run.test.mjs) trades 100 requests
between the commands of both sides on a synthetic node.

As with every prepayment, you trust the provider to deliver. What you can prove is
the offer, the payment on the network and every result that you received.
