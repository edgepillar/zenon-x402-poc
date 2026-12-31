# Sell many requests for one payment

A payment on Zenon needs about ten seconds, until the next momentum. That is too slow for
every single request to an API. With credits, a buyer pays once and then makes many
requests at full speed. The seller uses the official x402 server and any number of buyers
can come. This works only on the testnet.

## Try it

1. Follow steps 1 to 3 of [the first payment](PUBLIC_TESTNET_PAYMENT.md#step-by-step). They install the
   dependencies, make a certificate and fill `.env`.

2. Start the example seller. It sells 100 requests to `/report`.

   ```sh
   node examples/credits-server.mjs
   ```

3. Type the mnemonic of the test wallet in a second terminal, as in step 5 of the first
   payment. Then ask for a report. The first request buys a credit.

   ```sh
   NODE_EXTRA_CA_CERTS=tls-cert.pem node examples/credits-client.mjs https://127.0.0.1:8402/credits "https://127.0.0.1:8402/report?about=zenon"
   ```

   Ask again, and the reply comes at once, without a payment.

Without coins, start a [practice network](PRACTICE_NETWORK.md) and run both programs in its folder. The credit costs 0.001 ZNN
there, so the buyer needs a limit of 100000 behind the two addresses:

```sh
node ../examples/credits-server.mjs
```

```sh
NODE_EXTRA_CA_CERTS=tls-cert.pem node ../examples/credits-client.mjs https://127.0.0.1:8402/credits "https://127.0.0.1:8402/report?about=zenon" 100000
```

If you have a service already, the [selling proxy](SELL_A_SERVICE.md#one-payment-for-many-requests) sells credits for it, and you write no program.

`.runtime/credit.json` contains the private key of the credit. Whoever has it can use the
remaining requests, but it cannot touch the wallet.

## In your own program

```sh
npm install --allow-git=root github:edgepillar/zenon-x402-poc
```

```js
import { createZenonCreditFetch } from 'zenon-x402-poc/credit-fetch';

const ZNN = 'zts1znnxxxxxxxxxxxxx9z4ulx';
const fetchWithCredit = createZenonCreditFetch({
  credits: 'https://seller.example/credits', file: 'credit.json',
  limits: { [ZNN]: { payment: '100000', day: '1000000' } },
});

const reply = await fetchWithCredit('https://seller.example/report?about=zenon');
```

It works like `fetch`. It buys a credit, signs each request with it, and buys the next credit
when this one is used up. The limits hold for all purchases together. The wallet and its
settings are those of the [page for buyers](OFFICIAL_X402_CLIENT.md).

### For any shop

An agent does not know before which shop sells credits, and where. `createFetchWithCredits` finds that out:

```js
import { createFetchWithCredits } from 'zenon-x402-poc/credit-fetch';

const fetchWithPayment = createFetchWithCredits({ limits: { zts1znnxxxxxxxxxxxxx9z4ulx: { payment: '100000', day: '1000000' } } });
```

It pays for single requests like [`createZenonFetch`](OFFICIAL_X402_CLIENT.md#in-your-own-program). If a shop asks for a credit instead, and
[says where it sells them](#in-your-own-server), it buys one within the limits, and uses it for everything that needs one there. The keys stay in `.runtime/credits`, one file for
each shop. The [proxy for other languages](OFFICIAL_X402_CLIENT.md#from-other-languages) and the [wallet of an agent](AGENT_WALLET.md) work like this too.

A credit costs more than the one request that you asked for. So the limit for one payment has to allow it, or nothing is bought. The place where a shop sells
credits has to be at the shop itself, or nobody pays there. And no request costs two payments: a shop that takes one and then asks for a credit gets nothing more for it.

The tools of an MCP server can be sold [in the same way](PAID_MCP_TOOLS.md#many-calls-for-one-payment).

## How it works

- **Buying.** The buyer makes an Ed25519 key and pays for `POST /credits?key=<public key>`
  with x402. The payment signs this address, so nobody can redirect it to another key. The
  credit has the hash of the payment as its name.
- **Using.** Each request carries `Authorization: Credits <credit>.<request>.<signature>`.
  The buyer chooses a new `<request>` id each time. The signature covers the credit, the id,
  the method, the address and the body.
- **Counting.** The seller charges each id once. If a reply is lost, the buyer sends the
  same request again and gets the same reply. If the seller failed, the repeated request
  runs again and costs nothing. While the seller starts again behind a proxy, which then says 502,
  503 or 504, the buyer repeats its request for up to 15 seconds. It does the same with 429, if the proxy allows fewer requests.
- **Broken replies.** If a reply breaks off in the middle, your program gets an error as with any `fetch`. Ask for the same
  again, with the same method, address and body. That is still the same request, so it costs nothing, even if its credit is
  used up. So it is if the seller answers with an error of its own, from 500 on. Your program forgets this when it ends.
- **Lost purchases.** If the reply to the payment is lost, the buyer sends the same payment
  again. It opens the same credit, never a second one. The buyer of this repository also does that
  after a restart, if it had paid but had not yet kept the credit.
- **No credit.** If the seller takes the payment and gives no credit that works, your program gets an
  error. The next request asks again with the same payment. Ask the seller before you delete the file to
  pay anew.
- **A forgetful seller.** If the seller has lost its credits and answers 401 with `unknown_credit`, the buyer shows the last payment once
  more. A seller who still knows it opens the credit again, and nothing new is paid. Otherwise your program gets an error with the code
  `credit_lost` once, and its next request buys a new credit.
- **A broken file.** Without its key, nobody can use a credit. If the `file` is broken, your program gets an error with the code
  `credit_file_broken`, and pays nothing before you have deleted the file.
- **Several programs.** Programs with the same `file` share its credit. If it is used up, one of them buys the next one,
  and the others wait for it.
- **The end.** A used-up credit gets 402 with `no_requests_left`. The buyer then buys a new
  one with a new key.

Other programs can sign their requests with `createCreditFetch({ privateKey, credit })` from
[the module for credits](../src/x402-credits.js).

## In your own server

[`X402Credits`](../src/x402-credits.js) does all of this with one SQLite file. The
[example](../examples/credits-server.mjs) shows the complete code. Nine things matter:

- Check the key with `X402Credits.isKey` before you ask for the payment.
- Say where you sell credits. For a request without the header `Authorization`, send `creditNeeded('https://seller.example/credits')`, from the same module. It is
  a 401 with `WWW-Authenticate: Credits buy="https://seller.example/credits"`, and [buyers who do not know your shop](#for-any-shop) understand that.
- To learn who asks, give `credits.open` the address of the buyer as `payer`. The handler of `credits.serve` then gets
  `{ transaction, payer }`, the payment for this credit and who has made it.
- Wrap the facilitator client in [`acceptUsedPayments`](../src/x402-paid-replies.js), but
  only for the address of the credits. Then a buyer whose purchase got no reply can send
  the same payment again. With `acceptOldPrices(server, credits)`, that also works after you have changed the price.
- Remember what each price buys. Call `credits.sell({ amount, asset, requests })` at each start, and give `credits.open` the number from `credits.soldFor(accepted)`, with
  what the payment has accepted. Otherwise somebody could come back with a small payment of before and get a large credit of today, or the other way round. If you
  only change the number and not the price, such a payment gets the number of today.
- If some requests are worth more than others, give `credits.serve` a `cost`, for example 10. It then uses ten requests of the credit at once. If fewer are left, the request gets 402, and the buyer
  buys the next credit.
- [One command](OFFICIAL_X402_SERVER.md#what-your-buyers-can-still-ask-for) lists the credits with requests that your buyers have not made yet.
- If you [give the money back](OFFICIAL_X402_SERVER.md#give-money-back), the credit has to end before. The command for that does it, or
  `credits.cancel(transaction)`.
- To [check your shop](OFFICIAL_X402_SERVER.md#check-your-shop), name a key too, for example 43 times the letter `A`. Nobody gets a credit for that:

  ```sh
  node node_modules/zenon-x402-poc/examples/check-shop.mjs "https://seller.example/credits?key=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" POST
  ```

- Keep the file. It knows every credit. It also grows with each reply: 1,000 replies of 20 kB need about 20 MB. `forgetOldReplies(24, { credits })` from `zenon-x402-poc/paid-replies` forgets
  the content of those that are older than a day, and goes on with that every hour. Their requests stay used. A buyer who sends one of them again gets 410 with `reply_expired`. [Several copies](OFFICIAL_X402_SERVER.md#several-servers) of your server on one
  computer can share it.

### Answers that come in parts

An AI model writes its answer word by word. The handler of `credits.serve` can return an async generator or a stream as its
`body`, and then the reply comes in parts too. In a route of Express:

```js
import { Readable, pipeline } from 'node:stream';

const { status, type, body } = await credits.serve({ authorization, method, url, body: question }, async () => ({
  type: 'text/event-stream', body: model.answer(question),
}));
response.status(status).type(type);
pipeline(Readable.from(body), response, () => {}); // With `pipe`, a model that fails would end your server.
```

Such an answer costs one request. If the connection breaks, the model goes on, and the same request gets the whole answer.
If the model fails, the buyer's connection breaks off, and the same request starts anew for nothing.

## Which one to use

The [prepaid provider](PREPAID_PROVIDER.md) sells the same idea to one buyer per process. It
keeps more evidence of each sale, and the acceptance runs of this project use it. Credits
are for a seller with many buyers who trusts their own facilitator and server.

## What the tests show

The [unit test](../test/x402-credits.test.mjs) covers foreign keys, changed requests, parallel
requests, restarts and forgotten replies. The [command test](../test/simple-commands.test.mjs)
stops the seller and the buyer while the network has the payment. The buyer still gets the
credit with the same payment. [Another test](../test/zenon-credit-fetch.test.mjs) runs the
program above as it stands. It buys three credits for five requests and stops at the limit of
the day. A real payment is not part of them.
