# Sell a service that exists already

You have a service, for example in Python, PHP, Java, Ruby, C# or Rust, and want ZNN for its answers. You do not have to change it. The
[selling proxy](../examples/selling-proxy.mjs) stands in front of it: it takes the payment, asks your service, and gives its answer to
the buyer. This works only on the testnet.

```text
buyer  ──  402, payment  ──▶  selling proxy  ──  only after a payment  ──▶  your service
```

A test sells the service in Python below after every change. On 30 December 2026, small services in PHP 8.3, Java 17, Ruby 3.2, C# with .NET 11 and Rust
1.100 sold a `GET` and a `POST` through it as well, on a synthetic network.

If your shop is a new program in JavaScript, Python or Go, the pages for [JavaScript](OFFICIAL_X402_SERVER.md),
[Python](PYTHON_X402_SERVER.md) and [Go](GO_X402_SERVER.md) show how it takes payments itself.

## Try it without coins

This service stands for yours. Save it as `service.py` and start it. On Windows, the command is usually `python service.py`:

```python
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class Service(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/plain")
        self.end_headers()
        self.wfile.write(f"The report for {self.headers['X-Paid-By']}\n".encode())


ThreadingHTTPServer(("127.0.0.1", 5001), Service).serve_forever()
```

```sh
python3 service.py
```

A [practice network](PRACTICE_NETWORK.md) is a Zenon network on your computer, with a wallet that has coins already. Start it in a second
terminal:

```sh
npm install --allow-git=root github:edgepillar/zenon-x402-poc
node node_modules/zenon-x402-poc/examples/practice-network.mjs practice
```

In a third one, this sells the report for 0.001 ZNN:

```sh
cd practice
node ../node_modules/zenon-x402-poc/examples/selling-proxy.mjs http://127.0.0.1:5001 "GET /report=0.001 The report of today"
```

And this buys it in a fourth one. The number is the most that it may pay, in atomic units:

```sh
cd practice
node ../node_modules/zenon-x402-poc/examples/official-client.mjs https://127.0.0.1:8402/report 100000
```

## What you sell

The first value of the command is the address of your service. Each of the others is one thing to sell: the method, the path, the price in
ZNN, and a description if you like.

```text
"GET /report=0.001 The report of today"
"POST /translate=0.002"
"GET /files/*=0.0005"
```

- **Only these.** Every other address answers 404, so nothing of your service goes out for nothing by mistake. Pages that are free have to be
  reachable in another way.
- **A list for your buyers.** `https://shop.example/llms.txt` says in words what you sell and for how much, and `/openapi.json` says the same for programs. The program makes both by itself, and a 404
  names the first one. So an AI agent that only knows the address of your shop finds out what it can buy. If you sell one of these two addresses yourself, yours counts.
- **A star** at the end stands for everything below this path. If a path also has a price of its own, that one counts.
- **The same address.** Capital letters and a slash at the end make no difference for the price, so `/report`, `/Report` and `/report/` are one thing to sell.
- **Methods and content.** A payment is for one method. It also is for one content of the request: the same payment with another one gets 409.
- **Unclear addresses** answer 400, for example with an escaped slash, two slashes or a semicolon. Your service could read them in another way
  than this program, and somebody would get an expensive thing for the price of a cheap one.
- **Another token.** With `ZENON_ASSET` in the settings, you sell for that one. QSR has decimals like ZNN. The price of any other token is a number of its smallest units.

## One payment for many requests

A payment takes about ten seconds, which is too long for each request to an API. So you can sell a [credit](CREDITS.md): the buyer pays once, and
after that, each request goes through at once.

```text
"100 requests=0.05"
"GET /report=credit"
"POST /translate=5credits The text in English"
"GET /files/*=0.0005"
```

The first line is the price of the credit, and `credit` stands in the place of a price where one request of it is enough. With `5credits`, a larger one costs five of them at once. Other addresses can still have a price of
their own. In the practice network above, this sells such credits:

```sh
node ../node_modules/zenon-x402-poc/examples/selling-proxy.mjs http://127.0.0.1:5001 "100 requests=0.05" "GET /report=credit"
```

And this buys one and uses it. Start it again, and the report comes at once, without a payment:

```sh
node ../node_modules/zenon-x402-poc/examples/credits-client.mjs https://127.0.0.1:8402/credits https://127.0.0.1:8402/report 5000000
```

- **Where buyers get it.** They pay at `/credits` of your shop, so this address belongs to the program and not to your service. The [wallet of an agent](AGENT_WALLET.md), the
  [proxy for other languages](OFFICIAL_X402_CLIENT.md#from-other-languages) and [`createFetchWithCredits`](CREDITS.md#for-any-shop) find it by themselves. A client that only
  knows x402 cannot use a credit, so give important addresses a price of their own too, for example `/single/report`.
- **How many at once.** On a busy laptop, about 250 small requests with a credit went through in a second.
- **What is left.** If fewer requests are left than an address costs, the buyer has to buy the next credit for it. The rest is still good for smaller requests, but the buyers of this
  repository do not go back to it. So sell a number of requests that your costs divide, such as 100 with 5 and 10.
- **What counts.** Each new request costs what you say, also if your service answers with a status from 400 on. If it fails with one from 500 on, the same request is
  good for another try and costs nothing more. An answer that got lost comes again for nothing.
- **Another price.** You can change the number of requests and the price at any time. Credits that buyers have already stay as they are. A buyer who has paid before and lost the reply gets what that
  price has bought then.
- **Your service** gets the address of the buyer as `X-Paid-By`, as with any payment. `X-Paid-With` is the payment for the credit, so it is the same one for all its
  requests. The `Authorization` of the buyer belongs to the credit, so your service never sees it.

## Sell the answers of your own AI model

Ollama, vLLM, llama.cpp and others answer in the way of the API of OpenAI. So this proxy can sell a model that runs on your computer, here with
[Ollama](https://ollama.com):

```sh
node ../node_modules/zenon-x402-poc/examples/selling-proxy.mjs http://127.0.0.1:11434 "100 requests=0.05" "POST /v1/chat/completions=credit An answer of my model"
```

Your buyers keep the official package of OpenAI and change only the address. In Python, it comes with `pip install openai`. They start the
[paying proxy](OFFICIAL_X402_CLIENT.md#from-other-languages), which has their wallet:

```python
from openai import OpenAI

proxy = open('.runtime/paying-proxy.txt').read().strip()
client = OpenAI(base_url=proxy + 'https://shop.example/v1', api_key='none')

question = [{'role': 'user', 'content': 'Name three colours.'}]
for part in client.chat.completions.create(model='smollm2:135m', messages=question, stream=True):
    print(part.choices[0].delta.content or '', end='', flush=True)
```

In JavaScript, the wallet can be in the same program:

```sh
npm install openai
```

```js
import OpenAI from 'openai';
import { createFetchWithCredits } from 'zenon-x402-poc/credit-fetch';

const fetch = createFetchWithCredits({ limits: { zts1znnxxxxxxxxxxxxx9z4ulx: { payment: '5000000', day: '10000000' } } });
const client = new OpenAI({ baseURL: 'https://shop.example/v1', apiKey: 'none', fetch });

const messages = [{ role: 'user', content: 'Name three colours.' }];
const { choices } = await client.chat.completions.create({ model: 'smollm2:135m', messages });
console.log(choices[0].message.content);
```

- **Each word at once.** With `stream`, the buyer gets each part as soon as your model has it.
- **One price for each request.** It is the same for a short answer and for a long one, and the buyer chooses the model and the length. So offer only models that you want to sell, and
  set limits in the program that runs them. With `"POST /v1/chat/completions=10credits" "POST /v1/embeddings=credit"`, an answer costs ten times as much as a small question.
- **Time.** An answer without `stream` has to be there after five minutes. With it, only the first part has to, and the rest can take longer.

This was tried on 31 December 2026 with Ollama 0.40, its model `smollm2:135m` and the packages of OpenAI for Python and JavaScript, on a synthetic network. With a credit, the first
word came after 0.05 seconds.

## What your service sees

It gets the method, the path with the query and the content of the request, and these headers:

| Header | Content |
| --- | --- |
| `X-Paid-By` | The Zenon address of the buyer |
| `X-Paid-With` | The hash of the payment. It is another one for each purchase, and the same one for all requests of a [credit](#one-payment-for-many-requests) |
| `Accept`, `Accept-Language`, `Authorization`, `Content-Type`, `User-Agent` | As the buyer sent them |

No other header of a buyer reaches it, because some of them can change what a service does. If your service needs a key that only you know,
write the whole header into `SERVICE_AUTHORIZATION`, for example `Bearer 123`. It then takes the place of the one of the buyer.

Your service must not be open to the internet. Otherwise people ask it without paying, and write what they like into these headers. Let it
listen at `127.0.0.1`, or in a network of containers.

The buyer gets the status, the content and the `Content-Type` of the answer. An answer with the type `text/event-stream` or
`application/x-ndjson` goes out [part by part](OFFICIAL_X402_SERVER.md#replies-in-parts).

## If something goes wrong

- **Your service is away.** Then this program answers 503, and nobody can pay. It notices only whether some program listens at that port. On a Mac, for
  example, AirPlay listens at 5000 and 7000, so do not use these for your service.
- **A lost reply.** The program keeps each answer for [30 days](#settings), in `.runtime/replies.sqlite`. The same payment gets the same one again, and your service works once.
- **An error of your service.** The buyer has paid and gets the error. The program does not keep it, so the same payment is good for another try. After a status from
  500 on, the buyers of this repository do that by themselves. After one from 400 on, they show it to their user, and another request pays again. So sell only addresses that
  exist, and say in the description what a request needs.
- **A status that no buyer can use.** If your service sends a request on to another address, or wants money itself with a 402, the buyer gets 500. The program writes the reason into its log.
- **What you have sold.** The program writes a line for each sale, such as `Sold GET /report for 0.001 ZNN to z1qr...`. It leaves out what the buyer has written behind a `?`. [This command](OFFICIAL_X402_SERVER.md#what-you-have-sold) lists all sales.
- **What you owe.** If you sell credits, [one command](OFFICIAL_X402_SERVER.md#what-your-buyers-can-still-ask-for) shows the requests that your buyers have paid for and not made yet. [This list](OFFICIAL_X402_SERVER.md#what-you-have-not-delivered) shows each payment without an answer, and
  [one command](OFFICIAL_X402_SERVER.md#give-money-back) gives the money back.

## On the public testnet

This writes the settings into `.env`. The address is the one that receives the money. The program never needs the words of your wallet:

```sh
node node_modules/zenon-x402-poc/examples/settings.mjs .env z1...
```

A payment contains a secret, so buyers need an address with `https://`. A proxy such as Caddy or nginx adds that. Tell this program the address that
your buyers use, and its own port, with two more lines in `.env`:

```text
SHOP_ORIGIN=https://shop.example
PORT=3000
```

```sh
node node_modules/zenon-x402-poc/examples/selling-proxy.mjs http://127.0.0.1:5001 "GET /report=0.001"
```

The page for [a shop on a server](SHOP_ON_A_SERVER.md) shows the rest: Caddy, containers and a service of Linux. This program takes the place of
`shop.mjs` there, and this is what changes.

### In containers

The `Dockerfile` is the one of that page, without the line about `shop.mjs`. In `compose.yaml`, these two take the place of `shop`:

```yaml
services:
  service:
    image: python:3.13-slim
    command: python /service.py
    volumes:
      - ./service.py:/service.py:ro
    restart: unless-stopped
  shop:
    build: .
    command: >-
      node node_modules/zenon-x402-poc/examples/selling-proxy.mjs http://service:5001
      "GET /report=0.001 The report of today"
    env_file: .env
    environment:
      HOST: 0.0.0.0
      PORT: 3000
      SHOP_ORIGIN: https://shop.example
    volumes:
      - payments:/shop/.runtime
    restart: unless-stopped
    stop_grace_period: 90s
```

The first one is your service. Only the other containers can reach it, because it has no port of the server. It has to listen for them, so `127.0.0.1` in the program above
becomes `0.0.0.0`.

### As a service of Linux

In `shop.service`, the line with `ExecStart` starts this program, and one more line gives it the address:

```ini
Environment=PORT=3000 SHOP_ORIGIN=https://shop.example
ExecStart=/usr/bin/node node_modules/zenon-x402-poc/examples/selling-proxy.mjs http://127.0.0.1:5001 "GET /report=0.001 The report of today"
```

### Settings

| Setting | Meaning |
| --- | --- |
| `PORT`, `HOST` | Where it listens: `8402` and `127.0.0.1` by default |
| `SHOP_ORIGIN` | The address that buyers use, without a path. The proxy in front of this program has the certificate for it. Without this setting, the program uses `TLS_CERT_FILE` and `TLS_KEY_FILE` and sells on this computer only |
| `SERVICE_AUTHORIZATION` | The header `Authorization` for your service |
| `KEEP_REPLIES_HOURS` | How long a buyer can come back for a lost answer, `720` by default, which is 30 days. After that, the program forgets its content, and the same payment or request gets 410. With many requests or large answers, less time keeps the files in `.runtime` small |
| `MAX_BODY_BYTES` | The largest content of a request, `10000000` by default. A larger one gets 413 before anybody pays |
| `ZENON_MAX_TIMEOUT_SECONDS` | How long a buyer waits for the network at most, `60` by default |

To see what a buyer sees, [check your shop](OFFICIAL_X402_SERVER.md#check-your-shop). It costs nothing.
