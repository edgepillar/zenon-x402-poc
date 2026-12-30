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

This service stands for yours. Save it as `service.py` and start it:

```python
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class Service(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/plain")
        self.end_headers()
        self.wfile.write(f"The report for {self.headers['X-Paid-By']}\n".encode())


ThreadingHTTPServer(("127.0.0.1", 5000), Service).serve_forever()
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
node ../node_modules/zenon-x402-poc/examples/selling-proxy.mjs http://127.0.0.1:5000 "GET /report=0.001 The report of today"
```

And this buys it in a fourth one. The number is the most that it may pay, in atomic units:

```sh
cd practice
NODE_EXTRA_CA_CERTS=tls-cert.pem node ../node_modules/zenon-x402-poc/examples/official-client.mjs https://127.0.0.1:8402/report 100000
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
- **A star** at the end stands for everything below this path. If a path also has a price of its own, that one counts.
- **Methods and content.** A payment is for one method. It also is for one content of the request: the same payment with another one gets 409.
- **Unclear addresses** answer 400, for example with an escaped slash, two slashes or a semicolon. Your service could read them in another way
  than this program, and somebody would get an expensive thing for the price of a cheap one.
- **Another token.** With `ZENON_ASSET` in the settings, you sell for that one. QSR has decimals like ZNN. The price of any other token is a number of its smallest units.

## What your service sees

It gets the method, the path with the query and the content of the request, and these headers:

| Header | Content |
| --- | --- |
| `X-Paid-By` | The Zenon address of the buyer |
| `X-Paid-With` | The hash of the payment. It is another one for each purchase |
| `Accept`, `Accept-Language`, `Authorization`, `Content-Type`, `User-Agent` | As the buyer sent them |

No other header of a buyer reaches it, because some of them can change what a service does. If your service needs a key that only you know,
write the whole header into `SERVICE_AUTHORIZATION`, for example `Bearer 123`. It then takes the place of the one of the buyer.

Your service must not be open to the internet. Otherwise people ask it without paying, and write what they like into these headers. Let it
listen at `127.0.0.1`, or in a network of containers.

The buyer gets the status, the content and the `Content-Type` of the answer. An answer with the type `text/event-stream` or
`application/x-ndjson` goes out [part by part](OFFICIAL_X402_SERVER.md#replies-in-parts).

## If something goes wrong

- **Your service is away.** Then this program answers 503, and nobody can pay.
- **A lost reply.** The program keeps each answer in `.runtime/replies.sqlite`. The same payment gets the same one again, and your service works once.
- **An error of your service.** The buyer has paid and gets the error. The program does not keep it, so the same payment is good for another try. After a status from
  500 on, the buyers of this repository do that by themselves. After one from 400 on, they show it to their user, and another request pays again. So sell only addresses that
  exist, and say in the description what a request needs.
- **What you owe.** [This list](OFFICIAL_X402_SERVER.md#what-you-have-not-delivered) shows each payment without an answer, and
  [one command](OFFICIAL_X402_SERVER.md#give-money-back) gives the money back.

## On the public testnet

This writes the settings into `.env`. The address is the one that receives the money. The program never needs the words of your wallet:

```sh
node node_modules/zenon-x402-poc/examples/settings.mjs .env z1...
```

A payment contains a secret, so buyers need an address with `https://`. A proxy such as Caddy or nginx adds that. Tell this program the address that
your buyers use:

```sh
SHOP_ORIGIN=https://shop.example PORT=3000 node node_modules/zenon-x402-poc/examples/selling-proxy.mjs http://127.0.0.1:5000 "GET /report=0.001"
```

The page for [a shop on a server](SHOP_ON_A_SERVER.md) shows the rest: Caddy, containers and a service of Linux. This program takes the place of
`shop.mjs` there. In a container, it also needs `HOST=0.0.0.0`. Without another proxy, `TLS_CERT_FILE` and `TLS_KEY_FILE` name a certificate, and the
program listens with HTTPS itself.

| Setting | Meaning |
| --- | --- |
| `PORT`, `HOST` | Where it listens: `8402` and `127.0.0.1` by default |
| `SHOP_ORIGIN` | The address that buyers use, without a path |
| `SERVICE_AUTHORIZATION` | The header `Authorization` for your service |
| `MAX_BODY_BYTES` | The largest content of a request, `10000000` by default. A larger one gets 413 before anybody pays |
| `ZENON_MAX_TIMEOUT_SECONDS` | How long a buyer waits for the network at most, `60` by default |

To see what a buyer sees, [check your shop](OFFICIAL_X402_SERVER.md#check-your-shop). It costs nothing.
