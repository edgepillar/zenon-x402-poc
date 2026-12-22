# Make one payment on the public testnet

These steps run the simple server and buyer of this repository on one computer.
The buyer pays 0.00000001 ZNN for one JSON document. This is a real transaction
on the public testnet, so use a wallet that you keep only for tests.

You need Node.js 24, a testnet wallet with a little ZNN and `openssl`.

1. Install the locked dependencies.

   ```sh
   npm ci --ignore-scripts
   ```

2. Create a certificate for this computer. A live payment needs HTTPS.

   ```sh
   openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 30 -subj /CN=127.0.0.1 -addext subjectAltName=IP:127.0.0.1 -keyout tls-key.pem -out tls-cert.pem
   ```

3. Create a `.env` file with the lines for the current public testnet from
   [.env.example](../.env.example). Remove the `#` at the start of each line. Set
   `ZENON_PAY_TO` to the testnet address that receives the payment.

4. Start the server.

   ```sh
   npm run server
   ```

5. Open a second terminal in the same folder. Type the mnemonic of the test wallet
   there. It is not shown and not stored.

   ```sh
   read -rs ZENON_MNEMONIC && export ZENON_MNEMONIC
   ```

   ```sh
   NODE_EXTRA_CA_CERTS=tls-cert.pem npm run buyer -- https://127.0.0.1:8402/paid
   ```

   Or pay with the official x402 client. This prints the receipt with the
   transaction hash as well.

   ```sh
   NODE_EXTRA_CA_CERTS=tls-cert.pem node examples/official-client.mjs https://127.0.0.1:8402/paid
   ```

`HTTP status: 200` means that the server's node showed the payment in a momentum
and the server delivered the document. The payment then also appears in the
history of the wallet. `HTTP status: 402` means that the server refused or could
not complete the payment. The usual reason is a wallet without testnet ZNN.

Both commands keep a payment in `.runtime/payments` until it has an outcome. If one of
them stops early, or says that the payment is not finished, run it again. It then sends
the same payment, so nothing is paid twice. The file also stays if the network has a
payment that the server refuses, or whose offer has changed. Ask the seller before you
delete it to pay anew.

A wallet without fused Plasma first computes a proof of work. That takes about
half a minute on average on a recent laptop, sometimes a few minutes. With 12 QSR
fused for the wallet, one payment at a time needs none.

The server keeps its settlement journal in `.runtime/`. Keep that folder until
every payment has an outcome.

## When the network was reset

The public testnet is wiped from time to time. Both commands then refuse the new
chain until its profile is listed. The [provider notes](ISSUED_PROVIDER_FUNDING_ROLES.md#public-testnet-epochs)
describe how to add it.

## What this does and does not show

The [test](../test/simple-commands.test.mjs) runs the server and both buyers
against a synthetic node. On 22 December 2026 they also ran on the public testnet
with an empty wallet and with publishing blocked. The server refused the payments
because of the missing balance. A successful payment is not the G1 acceptance of the
prepaid API credit product. See the [roadmap](ROADMAP.md).
