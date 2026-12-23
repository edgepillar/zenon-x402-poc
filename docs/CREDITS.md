# Sell many requests for one payment

A payment on Zenon needs about ten seconds, until the next momentum. That is too slow for
every single request to an API. With credits, a buyer pays once and then makes many
requests at full speed. The seller uses the official x402 server and any number of buyers
can come. This works only on the testnet.

## Try it

1. Follow steps 1 to 3 of [the first payment](PUBLIC_TESTNET_PAYMENT.md). They install the
   dependencies, make a certificate and fill `.env`.

2. Start the facilitator, and the example seller in a second terminal. It sells 100
   requests to `/report`.

   ```sh
   node src/facilitator-cli.js
   ```

   ```sh
   node examples/credits-server.mjs
   ```

3. Type the mnemonic of the test wallet in a third terminal, as in step 5 of the first
   payment. Buy a credit, then use it.

   ```sh
   NODE_EXTRA_CA_CERTS=tls-cert.pem node examples/credits-client.mjs buy https://127.0.0.1:8402/credits .runtime/credit.json
   ```

   ```sh
   NODE_EXTRA_CA_CERTS=tls-cert.pem node examples/credits-client.mjs use .runtime/credit.json "https://127.0.0.1:8402/report?about=zenon"
   ```

`.runtime/credit.json` contains the private key of the credit. Whoever has it can use the
remaining requests, but it cannot touch the wallet.

## How it works

- **Buying.** The buyer makes an Ed25519 key and pays for `POST /credits?key=<public key>`
  with x402. The payment signs this address, so nobody can redirect it to another key. The
  credit has the hash of the payment as its name.
- **Using.** Each request carries `Authorization: Credits <credit>.<request>.<signature>`.
  The buyer chooses a new `<request>` id each time. The signature covers the credit, the id,
  the method, the address and the body.
- **Counting.** The seller charges each id once. If a reply is lost, the buyer sends the
  same request again and gets the same reply. If the seller failed, the repeated request
  runs again and costs nothing.
- **Lost purchases.** If the reply to the payment is lost, the buyer sends the same payment
  again. It opens the same credit, never a second one.
- **The end.** A used-up credit gets 402 with `no_requests_left`. The buyer then buys a new
  one with a new key.

A program uses a credit with `createCreditFetch({ privateKey, credit })` from
[the same module](../src/x402-credits.js). The result works like `fetch` and signs every
request.

## In your own server

[`X402Credits`](../src/x402-credits.js) does all of this with one SQLite file. The
[example](../examples/credits-server.mjs) shows the complete code. Three things matter:

- Check the key with `X402Credits.isKey` before you ask for the payment.
- Wrap the facilitator client in [`acceptUsedPayments`](../src/x402-paid-replies.js), but
  only for the address of the credits. Then a buyer whose purchase got no reply can send
  the same payment again.
- Keep the file. It knows every credit. `forgetReplies(before)` removes only old replies of
  used-up credits.

## Which one to use

The [prepaid provider](PREPAID_PROVIDER.md) sells the same idea to one buyer per process. It
keeps more evidence of each sale, and the acceptance runs of this project use it. Credits
are for a seller with many buyers who trusts their own facilitator and server.

## What the tests show

The [unit test](../test/x402-credits.test.mjs) covers foreign keys, changed requests, parallel
requests, restarts and forgotten replies. The [command test](../test/simple-commands.test.mjs)
stops the seller while the network has the payment. The buyer still gets the credit with the
same payment, uses it up and then gets 402. A real payment is not part of it.
