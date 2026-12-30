# Sell for ZNN from Python

A shop with the official Python package [`x402`](https://pypi.org/project/x402/) can take ZNN.
It needs one small class. [The facilitator](OFFICIAL_X402_SERVER.md#the-facilitator), which
checks the payments, is a Node.js program of this repository and runs next to the shop. This
works only on the testnet.

To try the shop first, you need no coins and no wallet: [practice](#try-it-without-coins) on your own computer.

1. Follow steps 1 to 3 of [the first payment](PUBLIC_TESTNET_PAYMENT.md#step-by-step). They
   install this repository, make a certificate and fill `.env`. Then start the facilitator.

   ```sh
   node src/facilitator-cli.js
   ```

2. Install the packages of the shop.

   ```sh
   pip install "x402[flask,httpx]==2.32.0"
   ```

3. Save this as `zenon_x402.py`.

```python
"""Zenon for the official x402 server in Python."""

import logging
import re

from x402.schemas import AssetAmount
from x402.schemas.hooks import AbortResult


def refuse(problem):
    # The official package only answers with 500. This tells the seller why.
    logging.getLogger("zenon_x402").error(problem)
    raise ValueError(problem)


class ExactZenonServerScheme:
    scheme = "exact"
    default_asset_transfer_method = "default"
    payment_flows = {"default": {"supported": ("upfront",), "default": "upfront"}}

    def parse_price(self, price, network):
        """A price names the token and its atomic units, because ZNN has no fixed value in dollars."""
        if isinstance(price, dict):
            price = AssetAmount(**price)
        return price if isinstance(price, AssetAmount) else refuse("The price needs an amount and an asset")

    def enhance_payment_requirements(self, offer, facilitator, extensions):
        """The facilitator names the chain."""
        if not re.fullmatch("z1[0-9a-z]{38}", offer.pay_to):
            refuse("pay_to has to be the address that receives the money")
        offer.extra = {**facilitator.extra, **(offer.extra or {})}
        return offer

    def before_settle(self, context):
        """The buyer signs the address of the resource. A payment for another one is not for us."""
        paid = context.payment_payload.resource
        if paid is None or paid.url != context.transport_context.request.adapter.get_url():
            return AbortResult("invalid_exact_zenon_resource_mismatch")
```

4. Save this as `shop.py`, and write the address that receives the money into `pay_to`.

```python
from flask import Flask
from x402 import x402ResourceServerSync
from x402.http import FacilitatorConfig, HTTPFacilitatorClientSync
from x402.http.middleware.flask import payment_middleware

from zenon_x402 import ExactZenonServerScheme

# The facilitator waits up to 60 seconds for the network. Its answer needs a little more.
facilitator = HTTPFacilitatorClientSync(FacilitatorConfig(url="http://127.0.0.1:8403", timeout=90))
server = x402ResourceServerSync(facilitator).register("zenon:testnet", ExactZenonServerScheme())

app = Flask(__name__)
payment_middleware(app, {
    "GET /report": {
        "accepts": {
            "scheme": "exact", "network": "zenon:testnet", "pay_to": "z1...", "max_timeout_seconds": 60,
            "price": {"amount": "100000", "asset": "zts1znnxxxxxxxxxxxxx9z4ulx"},
        },
    },
}, server)


@app.get("/report")
def report():
    return {"report": "..."}
```

5. Start the shop, in the folder with the two files and the certificate.

   ```sh
   flask --app shop run --port 8402 --cert tls-cert.pem --key tls-key.pem
   ```

Then [buy the report](OFFICIAL_X402_CLIENT.md) from `https://127.0.0.1:8402/report`. The buyer
can be a Python program too. It pays [through a proxy](OFFICIAL_X402_CLIENT.md#from-other-languages).

- **Next to USDC.** Give the server both facilitators and both schemes, as in
  [this shop](OFFICIAL_X402_SERVER.md#next-to-usdc).
- **On a server.** [This page](SHOP_ON_A_SERVER.md#a-shop-in-python-or-go) runs the shop with FastAPI in containers.
- **People with a browser.** They see a page of the official package for wallets of Ethereum, which cannot pay in
  ZNN. Give the route a page of your own, for example
  `"custom_paywall_html": "<h1>My report</h1><p>0.001 ZNN, for programs and AI agents</p>"`.
- **Status 500.** The offer has a mistake. The log says which one.
- **Lost replies.** A payment succeeds once. A buyer who lost the reply and sends the same
  payment again gets 402 with the reason `duplicate_settlement`, unless you [keep your replies](#keep-your-replies).

## Try it without coins

A [practice network](PRACTICE_NETWORK.md) is a Zenon network on your computer, with a wallet that has coins already. Get this
repository and start the network:

```sh
git clone https://github.com/edgepillar/zenon-x402-poc && cd zenon-x402-poc
npm ci --ignore-scripts
node examples/practice-network.mjs practice
```

Start the facilitator in a second terminal, in the same folder:

```sh
cd practice
node ../src/facilitator-cli.js
```

Install the packages of the shop as in step 2, and save its two files in the folder `practice`. The certificate is there
already. Take the address after `ZENON_PAY_TO` in `practice/.env` for `z1...`, and start the shop in a third terminal:

```sh
cd practice
flask --app shop run --port 8402 --cert tls-cert.pem --key tls-key.pem
```

And buy from it in a fourth one. The first terminal then shows the payment.

```sh
cd practice
NODE_EXTRA_CA_CERTS=tls-cert.pem node ../examples/official-client.mjs https://127.0.0.1:8402/report 100000
```

If your own shop does not sell, [this check](OFFICIAL_X402_SERVER.md#check-your-shop) says why. Here it is
`node ../examples/check-shop.mjs https://127.0.0.1:8402/report`, with `NODE_EXTRA_CA_CERTS=tls-cert.pem` in front of it.

## With FastAPI

The class is the same. Install FastAPI in the place of Flask:

```sh
pip install "x402[httpx]==2.32.0" fastapi uvicorn
```

This is the shop:

```python
from fastapi import FastAPI
from x402 import x402ResourceServer
from x402.http import FacilitatorConfig, HTTPFacilitatorClient
from x402.http.middleware.fastapi import payment_middleware

from zenon_x402 import ExactZenonServerScheme

facilitator = HTTPFacilitatorClient(FacilitatorConfig(url="http://127.0.0.1:8403", timeout=90))
server = x402ResourceServer(facilitator).register("zenon:testnet", ExactZenonServerScheme())

app = FastAPI()
app.middleware("http")(payment_middleware({
    "GET /report": {
        "accepts": {
            "scheme": "exact", "network": "zenon:testnet", "pay_to": "z1...", "max_timeout_seconds": 60,
            "price": {"amount": "100000", "asset": "zts1znnxxxxxxxxxxxxx9z4ulx"},
        },
    },
}, server))


@app.get("/report")
def report():
    return {"report": "..."}
```

Start it with

```sh
uvicorn shop:app --port 8402 --ssl-certfile tls-cert.pem --ssl-keyfile tls-key.pem
```

## Keep your replies

A connection can break after somebody has paid. This file gives the same reply to the same payment again. Save it as
`replies.py`:

```python
"""Gives the same reply to the same payment again."""

import json
import sqlite3

from x402.http import decode_payment_signature_header


def is_plain(method, header):
    """Whether the price can depend only on the address. A payment does not say for which method or content it was."""
    return method == "GET" and header("Content-Length") in (None, "", "0") and header("Transfer-Encoding") is None


class PaidReplies:
    def __init__(self, path):
        self.path = path
        self.query("CREATE TABLE IF NOT EXISTS replies (payment TEXT PRIMARY KEY, reply TEXT NOT NULL)")
        self.query("CREATE TABLE IF NOT EXISTS paid (payment TEXT PRIMARY KEY)")

    def query(self, *statement):
        database = sqlite3.connect(self.path, timeout=10)
        try:
            with database:
                return database.execute(*statement).fetchone()
        finally:
            database.close()

    def serve(self, request, make):
        """What `make` returns for the payment of this request, or what it returned before."""
        payment = decode_payment_signature_header(request.headers["PAYMENT-SIGNATURE"])
        if not payment.accepted.network.startswith("zenon:"):
            # Nobody can use a payment in another coin twice, so there is nothing to repeat.
            return make()
        payment = payment.payload["transaction"]["hash"]
        if is_plain(request.method, request.headers.get):
            self.query("INSERT OR IGNORE INTO paid VALUES (?)", (payment,))
        find = "SELECT reply FROM replies WHERE payment = ?", (payment,)
        kept = self.query(*find)
        if kept is None:
            # Of two requests at the same moment, the first reply counts for both.
            self.query("INSERT OR IGNORE INTO replies VALUES (?, ?)", (payment, json.dumps(make())))
            kept = self.query(*find)
        return json.loads(kept[0])

    def price(self, price):
        """The price of a route with `serve`. A payment for a GET that has bought here before is good for the price of then."""

        def price_of(context):
            try:
                payment = decode_payment_signature_header(context.payment_header)
                known = self.query("SELECT 1 FROM paid WHERE payment = ?", (payment.payload["transaction"]["hash"],))
            except Exception:
                known = None  # Without a payment, or with something else in its place.
            if known and is_plain(context.method, context.adapter.get_header):
                return {"amount": payment.accepted.amount, "asset": payment.accepted.asset}
            return price(context) if callable(price) else price

        return price_of
```

In `shop.py`, this takes the place of the route:

```python
from flask import request

from replies import PaidReplies

replies = PaidReplies("replies.sqlite")


@app.get("/report")
def report():
    return replies.serve(request, lambda: {"report": "..."})
```

With FastAPI, import `Request` from `fastapi`, and let the route begin with `def report(request: Request):`. Then start the
facilitator with `FACILITATOR_ACCEPTS_USED_PAYMENTS=yes`. Every shop that uses it has to keep its replies, because a used
payment now succeeds again. A payment names the address, not the content of a request. If your route takes a body, also
keep its hash, and refuse a payment that comes back with another one.

If the work of your shop fails after a payment, [this list](OFFICIAL_X402_SERVER.md#what-you-have-not-delivered) shows it, so that you can give
the money back. Start it in the folder of the facilitator. The last word is the file with the replies of your shop:

```sh
node examples/sales.mjs undelivered .runtime/facilitator replies.sqlite
```

## Changing prices

A price can be a function of the request. This one is for a text whose length the buyer chooses, at 0.000001 ZNN for each word:

```python
import re

ZNN = "zts1znnxxxxxxxxxxxxx9z4ulx"


def words_of(text):
    """Use the same number for the price and for the text."""
    return int(text) if re.fullmatch("[1-9][0-9]{0,3}", text or "") else 1000


def price_of_words(context):
    return {"amount": str(100 * words_of(context.adapter.get_query_param("words"))), "asset": ZNN}
```

Put it into the route, in the place of the price: `"price": price_of_words`. A payment is only good for the address with its query. So
nobody can pay for ten words and ask for a thousand.

If the price follows a rate, it can change between your offer and the payment. So also accept the price from before the last
change. This sells for one cent:

```python
import math
import threading
import time

ZNN = "zts1znnxxxxxxxxxxxxx9z4ulx"


def read_rate():
    """Dollars for one ZNN, from a source that you trust."""
    return 0.5


rates = [read_rate()]


def follow_rate():
    while True:
        time.sleep(300)
        try:
            rates[:] = [read_rate(), rates[0]]
        except Exception:
            pass  # The last rate stays.


threading.Thread(target=follow_rate, daemon=True).start()


def in_znn(dollars, rate):
    return {"amount": str(math.ceil(dollars / rate * 1e8)), "asset": ZNN}


offer = {"scheme": "exact", "network": "zenon:testnet", "pay_to": "z1...", "max_timeout_seconds": 60}
one_cent = [
    {**offer, "price": lambda context: in_znn(0.01, rates[0])},
    {**offer, "price": lambda context: in_znn(0.01, rates[-1])},
]
```

The route then has `"accepts": one_cent`. If your server runs several processes, a buyer can get the offer from one and pay at another.
Let all of them read the two rates from the same file then.

Somebody can have paid just before you change a price, and get no reply, because the connection broke or the work of your shop failed. Then
the same payment fits none of your offers any more. If your shop [keeps its replies](#keep-your-replies), create `replies` above the routes, and let it
give the price, also if that is a function:

```python
"price": replies.price({"amount": "200000", "asset": "zts1znnxxxxxxxxxxxxx9z4ulx"}),
```

A payment that has bought here before then counts for the price of then, if the request is a `GET` without content: a payment says only for which address
it was, and with another method or another content, the same address can cost more. The price must not depend on a header. Everybody else pays the price of now. If the shop stopped while a payment was on
its way, it does not know it. [This list](OFFICIAL_X402_SERVER.md#what-you-have-not-delivered) shows such a payment, so that you can give the money back.

## Replies in parts

A text that an AI model writes comes part by part. The official middlewares keep the whole reply until it is complete, so a
buyer gets it only at its end. With FastAPI, a route can take the payment itself. Save this as `paid_routes.py`:

```python
"""Takes the payment in a route, so that its reply can come in parts."""

import asyncio

from fastapi.responses import HTMLResponse, JSONResponse
from x402.http import HTTPRequestContext, x402HTTPResourceServer
from x402.http.middleware.fastapi import FastAPIAdapter


class PaidRoutes:
    def __init__(self, server, routes):
        self.shop = x402HTTPResourceServer(server, routes)
        self.is_ready = False

    async def take(self, request):
        """The headers for a paid reply and None, or None and what the buyer has to get instead."""
        if not self.is_ready:
            await asyncio.to_thread(self.shop.initialize)
            self.is_ready = True
        adapter = FastAPIAdapter(request)
        context = HTTPRequestContext(
            adapter=adapter, path=request.url.path, method=request.method,
            payment_header=adapter.get_header("payment-signature"),
        )
        result = await self.shop.process_http_request(context)
        if result.type == "payment-verified":
            result = await self.shop.process_settlement(
                result.payment_payload, result.payment_requirements, context=context,
                declared_extensions=result.declared_extensions, before_handler_settlement=result.before_handler_settlement,
            )
            if result.success:
                return result.headers, None
        if result.response is None:
            return None, JSONResponse({"error": "not_for_sale"}, 404)
        reply = result.response
        kind = HTMLResponse if reply.is_html else JSONResponse
        return None, kind(reply.body or {}, reply.status, reply.headers)
```

This route goes below the [shop with FastAPI](#with-fastapi):

```python
import asyncio

from fastapi import Request
from fastapi.responses import StreamingResponse

from paid_routes import PaidRoutes

stories = PaidRoutes(server, {
    "GET /story": {
        "accepts": {
            "scheme": "exact", "network": "zenon:testnet", "pay_to": "z1...", "max_timeout_seconds": 60,
            "price": {"amount": "100000", "asset": "zts1znnxxxxxxxxxxxxx9z4ulx"},
        },
    },
})


@app.get("/story")
async def story(request: Request):
    headers, refusal = await stories.take(request)
    if refusal is not None:
        return refusal

    async def parts():
        for word in ("Once", "upon", "a", "time"):
            yield f"data: {word}\n\n"
            await asyncio.sleep(0.5)

    return StreamingResponse(parts(), media_type="text/event-stream", headers=headers)
```

Nobody keeps such a reply. If the connection breaks, the buyer has only what came until then.

## Flask on a server

`flask run` is only for your own computer. A server needs another program, for example gunicorn:

```sh
pip install gunicorn
```

```sh
gunicorn --threads 16 --timeout 120 --bind 127.0.0.1:3000 shop:app
```

Both numbers matter. A buyer waits for the network, usually ten seconds and sometimes a minute, and needs a thread for that.
Without `--threads`, nobody else gets an answer meanwhile. Without `--timeout`, gunicorn ends the shop after 30 seconds, and
the buyer has paid for nothing. uvicorn, which runs FastAPI, needs neither.

## A facilitator on another computer

Such a facilitator should answer only those who know [its token](OFFICIAL_X402_SERVER.md#several-servers). These lines take the place
of the one with `facilitator` in `shop.py`. The shop reads the token from `FACILITATOR_TOKEN` in its environment:

```python
import os

from x402.http import AuthHeaders


class Token:
    def get_auth_headers(self):
        header = {"Authorization": f"Bearer {os.environ['FACILITATOR_TOKEN']}"}
        return AuthHeaders(verify=header, settle=header, supported=header)


facilitator = HTTPFacilitatorClientSync(
    FacilitatorConfig(url="https://facilitator.example", timeout=90, auth_provider=Token())
)
```

With FastAPI, it is `HTTPFacilitatorClient` here too. If the token is wrong, the shop answers with the status 500, and its log
names the status 401 of the facilitator.

## Behind a proxy

If a proxy adds TLS in front of the shop, the shop has to know
[the address that buyers ask for](OFFICIAL_X402_SERVER.md#behind-a-proxy). Start it without the
certificate then. uvicorn believes a proxy on the same computer by itself. For another one, name
its address with `--forwarded-allow-ips`. Flask needs two more lines at the end of `shop.py`:

```python
from werkzeug.middleware.proxy_fix import ProxyFix

app.wsgi_app = ProxyFix(app.wsgi_app)
```
