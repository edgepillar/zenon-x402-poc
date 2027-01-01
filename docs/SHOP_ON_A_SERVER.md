# Run your shop on a server

A shop with the [official x402 server](OFFICIAL_X402_SERVER.md) has to run all the time, start again after a
crash and have an address with `https://`. This page shows two ways to do that: containers, and a service of
Linux. In both, [Caddy](https://caddyserver.com/) gets the certificate and passes the requests on. This works
only on the testnet.

A server for [paid MCP tools](PAID_MCP_TOOLS.md#sell-it-from-your-server) runs in the same way, and so does the proxy that
[sells a service of yours](SELL_A_SERVICE.md).

You need a server with the ports 80 and 443 open, and a name such as `shop.example` that leads to it. The words
of your wallet do not belong on it, because a shop never needs them.

## The shop

Make a folder on your own computer. The first line is for [npm 12](X402_SUPPORT.md#the-parts-of-the-package),
the third one takes a [repaired version](../SECURITY.md#what-npm-audit-reports) of a package, and the last one
writes the settings of the public testnet.

```sh
echo "allow-git=root" > .npmrc
npm init -y
npm pkg set overrides.ws=^8.23.0
npm install @x402/core@2.35.0 @x402/express@2.35.0 express github:edgepillar/zenon-x402-poc
node node_modules/zenon-x402-poc/examples/settings.mjs .env
```

Save this as `shop.mjs`, and write the address that receives the money into `payTo`:

```js
import { x402ResourceServer } from '@x402/core/server';
import { paymentMiddleware } from '@x402/express';
import express from 'express';
import { ExactZenonServerScheme, paymentIdOf } from 'zenon-x402-poc/exact/server';
import { createZenonFacilitator } from 'zenon-x402-poc/facilitator';
import { PaidReplies, acceptOldPrices, acceptUsedPayments, forgetOldReplies } from 'zenon-x402-poc/paid-replies';
import { zenonPaywall } from 'zenon-x402-poc/paywall';

const server = new x402ResourceServer(acceptUsedPayments(createZenonFacilitator()))
  .register('zenon:testnet', new ExactZenonServerScheme());
// The same payment gets the same reply, also after a new start of the shop or a new price.
const replies = new PaidReplies('.runtime/replies.sqlite');
acceptOldPrices(server, replies);
// After 30 days, only the payment stays known, so the file does not grow for ever.
forgetOldReplies(30 * 24, { replies });

const app = express();
// Caddy says for which address a buyer has asked. Only a proxy on this computer or in its own network may do that.
app.set('trust proxy', ['loopback', 'uniquelocal']);
app.use(paymentMiddleware({
  'GET /report': {
    accepts: {
      scheme: 'exact', network: 'zenon:testnet', payTo: 'z1...', maxTimeoutSeconds: 60,
      price: { amount: '100000', asset: 'zts1znnxxxxxxxxxxxxx9z4ulx' },
    },
  },
}, server, undefined, zenonPaywall));
app.get('/report', async (request, response) => {
  const { status, type, body } = await replies.serve(paymentIdOf(request.get('PAYMENT-SIGNATURE')), () => ({
    body: JSON.stringify({ report: '...' }),
  }));
  response.status(status).type(type).send(body);
});

const { HOST = '127.0.0.1', PORT = '3000' } = process.env;
// Express also calls this if another program has the port.
const listener = app.listen(Number(PORT), HOST, error => {
  if (error) throw error;
  console.log('Selling');
});
// Whoever has paid still gets the reply before the shop stops.
process.once('SIGTERM', () => listener.close(() => replies.close()));
```

## In containers

Save this as `Dockerfile`:

```dockerfile
FROM node:24-slim
WORKDIR /shop
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev --ignore-scripts
COPY shop.mjs ./
# The shop keeps the used payments and its replies here.
RUN mkdir .runtime && chown node .runtime
USER node
CMD ["node", "shop.mjs"]
```

The smaller image `node:24-alpine` works too. Save this as `compose.yaml`, with the name of your server:

```yaml
services:
  shop:
    build: .
    env_file: .env
    environment:
      HOST: 0.0.0.0
    volumes:
      - payments:/shop/.runtime
    restart: unless-stopped
    # A buyer can still wait for the network. Docker alone gives only ten seconds.
    stop_grace_period: 90s
  caddy:
    image: caddy:2
    command: caddy reverse-proxy --from shop.example --to shop:3000
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - certificates:/data
    restart: unless-stopped
volumes:
  payments:
  certificates:
```

Copy the folder to the server, without `node_modules`, and start it there:

```sh
docker compose up --detach --build
```

Then [check your shop](OFFICIAL_X402_SERVER.md#check-your-shop) from your own computer, with its address in the internet.

The command from above also brings a new version of your files. `docker compose logs shop` shows
[problems](OFFICIAL_X402_SERVER.md#if-payments-fail), and this shows your sales:

```sh
docker compose exec shop node node_modules/zenon-x402-poc/examples/sales.mjs
```

With `undelivered` behind it, it shows
[the payments for which your shop has delivered nothing](OFFICIAL_X402_SERVER.md#what-you-have-not-delivered).

### A shop in Python or Go

Such a shop uses the facilitator, which then has a container of its own. It listens on 127.0.0.1, and other
containers cannot reach that. `FACILITATOR_HOST` changes it. Everybody who can reach the facilitator can use it, so
do not give it a port of the server.

For the [shop with FastAPI](PYTHON_X402_SERVER.md#with-fastapi), change the address in `shop.py` to
`http://facilitator:8403` and save this as `shop.Dockerfile`:

```dockerfile
FROM python:3.13-slim
WORKDIR /shop
RUN pip install --no-cache-dir "x402[httpx]==2.32.0" fastapi uvicorn
COPY *.py ./
RUN mkdir replies && chown nobody replies
USER nobody
CMD ["uvicorn", "shop:app", "--host", "0.0.0.0", "--port", "3000", "--forwarded-allow-ips", "*"]
```

The facilitator gets the `Dockerfile` from above, without the line about `shop.mjs`. In `compose.yaml`, these two
take the place of `shop`:

```yaml
services:
  facilitator:
    build: .
    command: node node_modules/zenon-x402-poc/src/facilitator-cli.js
    env_file: .env
    environment:
      FACILITATOR_HOST: 0.0.0.0
    volumes:
      - payments:/shop/.runtime
    restart: unless-stopped
    stop_grace_period: 90s
  shop:
    build:
      context: .
      dockerfile: shop.Dockerfile
    depends_on:
      - facilitator
    restart: unless-stopped
```

For the [shop in Go](GO_X402_SERVER.md), the facilitator and `compose.yaml` are the same. The folder also needs `go.mod`, `go.sum` and the
files of the shop, with [`proxy.go`](GO_X402_SERVER.md#behind-a-proxy). In `main.go`, change the address of the facilitator to
`http://facilitator:8403` and the one in the last line to `0.0.0.0:3000`. This is its `shop.Dockerfile`:

```dockerfile
FROM golang:1 AS build
WORKDIR /build
COPY go.mod go.sum *.go ./
RUN CGO_ENABLED=0 go build -o shop . && mkdir replies

FROM scratch
WORKDIR /shop
COPY --from=build /build/shop ./
COPY --from=build --chown=65534 /build/replies ./replies
USER 65534
CMD ["/shop/shop"]
```

Both shops can keep their replies, so that a buyer whose connection broke gets the reply again. The folder `replies` in the image is for
that. Change the shop as its page says, for [Python](PYTHON_X402_SERVER.md#keep-your-replies) with
`PaidReplies("replies/replies.sqlite")` and for [Go](GO_X402_SERVER.md#keep-your-replies) as it stands there. Then add these lines to
`compose.yaml`. The facilitator may accept a used payment only if the shop keeps its replies:

```yaml
services:
  facilitator:
    environment:
      FACILITATOR_ACCEPTS_USED_PAYMENTS: "yes"
  shop:
    volumes:
      - replies:/shop/replies
volumes:
  replies:
```

## As a service of Linux

This needs Node.js 24.5 or later as `/usr/bin/node`, and [Caddy](https://caddyserver.com/docs/install). Copy the folder
to `/srv/shop`, without `node_modules`, and install the packages there with `npm ci --omit=dev --ignore-scripts`. The
shop gets a user of its own, who can read the settings and only change one folder:

```sh
sudo useradd --system --user-group shop
sudo install --directory --owner shop --mode 700 /srv/shop/.runtime
sudo chown root:shop /srv/shop/.env
sudo chmod 640 /srv/shop/.env
```

Save this as `/etc/systemd/system/shop.service`:

```ini
[Unit]
Description=A shop that takes ZNN
Wants=network-online.target
After=network-online.target

[Service]
User=shop
WorkingDirectory=/srv/shop
EnvironmentFile=/srv/shop/.env
ExecStart=/usr/bin/node shop.mjs
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/srv/shop/.runtime

[Install]
WantedBy=multi-user.target
```

And this as `/etc/caddy/Caddyfile`, with the name of your server:

```text
shop.example {
	reverse_proxy 127.0.0.1:3000
}
```

Then start both:

```sh
sudo systemctl enable --now shop
sudo systemctl reload caddy
```

`journalctl --unit shop` shows problems. The command for your sales reads the folder of the shop, so its user has to
start it:

```sh
cd /srv/shop && sudo -u shop node node_modules/zenon-x402-poc/examples/sales.mjs
```

With `compact 30` behind it, this command makes [one line of each older sale](OFFICIAL_X402_SERVER.md#the-facilitator), so that many sales do not fill the disk.

## If you give money back

The words of your wallet do not belong on the server, so this takes three steps:

1. Start the command from below on the server. The payment is good for nothing any more then, and the rest of its credit ends. The command
   says that there is no wallet here.
2. Send the money back [with your wallet](OFFICIAL_X402_SERVER.md#give-money-back) on your own computer.
3. Start the command on the server again. It finds the refund on the network and notes it for the list of sales.

If you begin with the second step, the buyer can still use the payment until you have done the third. In a container of `shop`, or of
`facilitator` if the shop is in Python or Go:

```sh
docker compose exec shop node node_modules/zenon-x402-poc/examples/wallet.mjs refund 0283ee71...
```

As a service of Linux:

```sh
cd /srv/shop && sudo -u shop node node_modules/zenon-x402-poc/examples/wallet.mjs refund 0283ee71...
```

## What to keep

The folder `.runtime`, which is the volume `payments` in containers, has everything that the shop remembers. A shop in Python or Go has its
replies in the volume `replies`.

- **Used payments**, in `facilitator`. Without them, the facilitator refuses a payment that is already on the network. So nobody gets
  anything for free, but the list of your sales starts again. A buyer who comes back for a lost reply or a lost credit gets nothing. `sales.mjs compact` keeps the list, and the payments of buyers who still wait.
- **Replies**, in `replies.sqlite`. If only they are lost, the shop does not know any more that it has delivered. Each old payment is
  then good for one more reply, and the work for it is done again. After 30 days, the shop above forgets the content of a reply by itself. The payment stays
  used, so a buyer who comes back even later gets 410 and nothing is sold twice.
- **[Credits](CREDITS.md)**, in `credits.sqlite`. If only they are lost, each old payment opens its credit again, with all of its requests, also
  if they were used up. The buyers of this repository do that by themselves. If the used payments are lost too, your buyers lose what they have paid for.

So do not remove one of them alone. To begin with nothing, remove the whole folder. If you sell credits, keep copies of it. Stop the
shop before you copy it, because a copy of an open database can be broken. A shop with an old copy has forgotten what was bought and used after it.
[A test](../test/lost-files.test.mjs) loses each of them.

A file can also be broken, for example after a power failure. The shop does not start with a broken database, and says which file it is. With a
broken file in `facilitator`, only its own payment is good for nothing any more. The list of sales names it and shows all others.

If the public testnet was reset, [the settings have to change](PUBLIC_TESTNET_PAYMENT.md#when-the-network-was-reset).
Until then the shop runs, but no payment succeeds.

## A new version of this package

`npm install` alone keeps the version from GitHub that you have. This brings the newest one, in the folder on your own computer.
[The notes](CHANGES_JANUARY_2027.md) say what has changed:

```sh
npm update --allow-git=root zenon-x402-poc
```

Then copy the folder to the server again and start the shop as before. The new version goes on with the folder `.runtime`. That was
tried with the versions of 23, 24 and 27 December: a payment that was open when the old shop was killed was paid once and got its
document, a credit kept its remaining requests, and the list of sales and the limits of a wallet were complete. The older version
could go on with the same folder too, if you have to go back. [A test](../test/files-of-older-versions.test.mjs) reads the files of the
oldest one after every change.

## What the test shows

The [test](../test/shop-on-a-server.test.mjs) runs all of this after every change, on a computer of GitHub and with a
synthetic Zenon node. The shop in a container, the ones in Python and in Go and the service each sell a report through Caddy. A new
container takes the place of the first one, and the service is killed and comes back. The buyer still gets the same
reply. A shop that has to stop while a buyer waits for the network ends after this reply. If it crashes at this moment,
the program of the [page for buyers](OFFICIAL_X402_CLIENT.md) gets its report from the next one. A real name and its
certificate are not part of the test.
