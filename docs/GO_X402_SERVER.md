# Sell for ZNN from Go

A shop with the official [Go package of x402](https://github.com/x402-foundation/x402/tree/main/go)
can take ZNN. It needs one small file. [The facilitator](OFFICIAL_X402_SERVER.md#the-facilitator),
which checks the payments, is a Node.js program of this repository and runs next to the shop. This
works only on the testnet.

To try the shop first, you need no coins and no wallet: [practice](#try-it-without-coins) on your own computer.

1. Follow steps 1 to 3 of [the first payment](PUBLIC_TESTNET_PAYMENT.md#step-by-step). They
   install this repository, make a certificate and fill `.env`. Then start the facilitator.

   ```sh
   node src/facilitator-cli.js
   ```

2. Make a folder for the shop, copy `tls-cert.pem` and `tls-key.pem` into it, and start a module
   there. The package needs Go 1.26.10 or later.

   ```sh
   go mod init shop
   ```

3. Save this as `zenon.go`.

```go
package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"log"
	"maps"
	"net/http"
	"regexp"
	"time"

	x402 "github.com/x402-foundation/x402/go/v2"
	"github.com/x402-foundation/x402/go/v2/http/nethttp"
	"github.com/x402-foundation/x402/go/v2/types"
)

var address = regexp.MustCompile("^z1[0-9a-z]{38}$")

// ExactZenonScheme is Zenon for the official x402 server in Go.
type ExactZenonScheme struct{}

func (ExactZenonScheme) Scheme() string { return "exact" }

func (ExactZenonScheme) DefaultAssetTransferMethod() string {
	return x402.SDKDefaultAssetTransferMethod
}

func (ExactZenonScheme) PaymentFlows() map[string]x402.PaymentFlowConfig {
	return map[string]x402.PaymentFlowConfig{x402.SDKDefaultAssetTransferMethod: {
		Supported: []x402.PaymentFlowName{x402.PaymentFlowUpfront}, Default: x402.PaymentFlowUpfront,
	}}
}

// ParsePrice takes a token and its atomic units, because ZNN has no fixed value in dollars.
func (ExactZenonScheme) ParsePrice(price x402.Price, _ x402.Network) (x402.AssetAmount, error) {
	amount, ok := price.(x402.AssetAmount)
	if !ok {
		return amount, errors.New("the price has to be an x402.AssetAmount")
	}
	return amount, nil
}

// EnhancePaymentRequirements adds the chain, which the facilitator names.
func (ExactZenonScheme) EnhancePaymentRequirements(
	_ context.Context, offer types.PaymentRequirements, kind types.SupportedKind, _ []string,
) (types.PaymentRequirements, error) {
	if !address.MatchString(offer.PayTo) {
		return offer, errors.New("PayTo has to be the address that receives the money")
	}
	if len(kind.Extra) == 0 {
		return offer, errors.New("the facilitator did not answer when the shop started")
	}
	extra := map[string]any{}
	maps.Copy(extra, kind.Extra)
	maps.Copy(extra, offer.Extra)
	offer.Extra = extra
	return offer, nil
}

// WaitFor returns the facilitator as soon as it answers. The shop asks it only once, when it starts, and no wallet can
// pay an offer without that answer.
func WaitFor(facilitator x402.FacilitatorClient) x402.FacilitatorClient {
	for {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		_, err := facilitator.GetSupported(ctx)
		cancel()
		if err == nil {
			return facilitator
		}
		log.Println("Waiting for the facilitator:", err)
		time.Sleep(time.Second)
	}
}

// CheckResource refuses a payment that its buyer signed for another address of this shop.
func CheckResource(shop http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if header := r.Header.Get("PAYMENT-SIGNATURE"); header != "" {
			var payment struct {
				Resource struct {
					URL string `json:"url"`
				} `json:"resource"`
			}
			content, _ := base64.StdEncoding.DecodeString(header)
			if json.Unmarshal(content, &payment) != nil || payment.Resource.URL != nethttp.NewNetHTTPAdapter(r).GetURL() {
				http.Error(w, "invalid_exact_zenon_resource_mismatch", http.StatusPaymentRequired)
				return
			}
		}
		shop.ServeHTTP(w, r)
	})
}
```

4. Save this as `main.go`, and write the address that receives the money into `PayTo`.

```go
package main

import (
	"log"
	"net/http"
	"time"

	x402 "github.com/x402-foundation/x402/go/v2"
	x402http "github.com/x402-foundation/x402/go/v2/http"
	"github.com/x402-foundation/x402/go/v2/http/nethttp"
)

func main() {
	shop := http.NewServeMux()
	shop.HandleFunc("GET /report", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"report":"..."}`))
	})

	// The facilitator waits up to 60 seconds for the network. Its answer needs a little more.
	timeout := 90 * time.Second
	pay := nethttp.X402Payment(nethttp.Config{
		Facilitator: WaitFor(x402http.NewHTTPFacilitatorClient(&x402http.FacilitatorConfig{URL: "http://127.0.0.1:8403", Timeout: timeout})),
		Timeout:     timeout,
		Schemes:     []nethttp.SchemeConfig{{Network: "zenon:testnet", Server: ExactZenonScheme{}}},
		Routes: x402http.RoutesConfig{"GET /report": {Accepts: x402http.PaymentOptions{{
			Scheme: "exact", Network: "zenon:testnet", PayTo: "z1...", MaxTimeoutSeconds: 60,
			Price: x402.AssetAmount{Amount: "100000", Asset: "zts1znnxxxxxxxxxxxxx9z4ulx"},
		}}}},
	})
	log.Fatal(http.ListenAndServeTLS("127.0.0.1:8402", "tls-cert.pem", "tls-key.pem", CheckResource(pay(shop))))
}
```

5. Start the shop.

   ```sh
   go get github.com/x402-foundation/x402/go/v2/http/nethttp@v2.35.0
   ```

   ```sh
   go run .
   ```

Then [buy the report](OFFICIAL_X402_CLIENT.md) from `https://127.0.0.1:8402/report`. A buyer in Go
pays [through a proxy](OFFICIAL_X402_CLIENT.md#from-other-languages).

- **On a server.** [This page](SHOP_ON_A_SERVER.md#a-shop-in-python-or-go) runs the shop in containers.
- **Next to USDC.** Use `Facilitators` in the place of `Facilitator`, with `WaitFor` for the one of Zenon, add the scheme for the other
  network to `Schemes`, and add its offer to `Accepts`.
- **On a server.** The facilitator can run [in a container](SHOP_ON_A_SERVER.md#a-shop-in-python-or-go) next to the shop.
- **People with a browser.** They see a page of the official package for wallets of Ethereum, which cannot pay in
  ZNN. Give the route a page of your own next to `Accepts`, for example
  `CustomPaywallHTML: "<h1>My report</h1><p>0.001 ZNN, for programs and AI agents</p>"`.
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

Save `zenon.go` and `main.go` from above in the folder `practice`. The certificate is there already. Take the address after
`ZENON_PAY_TO` in `practice/.env` for `z1...`, and start the shop in a third terminal:

```sh
cd practice
go mod init shop
go get github.com/x402-foundation/x402/go/v2/http/nethttp@v2.35.0
go run .
```

And buy from it in a fourth one. The first terminal then shows the payment.

```sh
cd practice
NODE_EXTRA_CA_CERTS=tls-cert.pem node ../examples/official-client.mjs https://127.0.0.1:8402/report 100000
```

If your own shop does not sell, [this check](OFFICIAL_X402_SERVER.md#check-your-shop) says why. Here it is
`node ../examples/check-shop.mjs https://127.0.0.1:8402/report`, with `NODE_EXTRA_CA_CERTS=tls-cert.pem` in front of it.

## Behind a proxy

If a proxy adds TLS in front of the shop, the shop has to know
[the address that buyers ask for](OFFICIAL_X402_SERVER.md#behind-a-proxy). The official package only
looks whether a request came with TLS. Save this as `proxy.go`:

```go
package main

import (
	"crypto/tls"
	"net/http"
)

// BehindProxy tells the shop that its buyers use TLS, up to the proxy.
func BehindProxy(shop http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.TLS = &tls.ConnectionState{}
		shop.ServeHTTP(w, r)
	})
}
```

The last line of `main` then starts the shop without a certificate:

```go
	log.Fatal(http.ListenAndServe("127.0.0.1:8402", BehindProxy(CheckResource(pay(shop)))))
```

## Keep your replies

A connection can break after somebody has paid. This file gives the same reply to the same payment again. Save it as
`replies.go`:

```go
package main

import (
	"context"
	"encoding/base64"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	x402 "github.com/x402-foundation/x402/go/v2"
	x402http "github.com/x402-foundation/x402/go/v2/http"
	"github.com/x402-foundation/x402/go/v2/types"
)

var hash = regexp.MustCompile("^[0-9a-f]{64}$")

// paymentIn reads the header PAYMENT-SIGNATURE. The id is the hash of the payment, or empty if it is none on Zenon.
func paymentIn(header string) (payment *types.PaymentPayload, id string, err error) {
	content, _ := base64.StdEncoding.DecodeString(header)
	if payment, err = types.ToPaymentPayload(content); err == nil && strings.HasPrefix(payment.Accepted.Network, "zenon:") {
		transaction, _ := payment.Payload["transaction"].(map[string]any)
		id, _ = transaction["hash"].(string)
	}
	return
}

// PriceOf is the price of a route with KeepReplies in the same folder. A payment for a GET that has bought here before is good for the price of
// then. It does not say for which method it was, and the same address can cost more with another one.
func PriceOf(folder string, price x402.Price) x402http.DynamicPriceFunc {
	return func(ctx context.Context, request x402http.HTTPRequestContext) (x402.Price, error) {
		if payment, id, err := paymentIn(request.Adapter.GetHeader("PAYMENT-SIGNATURE")); err == nil && hash.MatchString(id) && request.Method == http.MethodGet {
			if _, err := os.Stat(filepath.Join(folder, id+".paid")); err == nil {
				return x402.AssetAmount{Amount: payment.Accepted.Amount, Asset: payment.Accepted.Asset}, nil
			}
		}
		if now, isFunction := price.(x402http.DynamicPriceFunc); isFunction {
			return now(ctx, request)
		}
		return price, nil
	}
}

// KeepReplies answers each payment with what work returns, and again with the same. The folder has a file for each. If work
// fails, nothing is kept, and the same payment is good for another try.
func KeepReplies(folder string, work func(*http.Request) ([]byte, error)) http.HandlerFunc {
	// A shop that cannot write here would take the money and give nothing. So it does not even start.
	err := os.MkdirAll(folder, 0o700)
	if err == nil {
		err = keep(folder, filepath.Join(folder, "ready"), nil)
	}
	if err != nil {
		log.Fatal("The replies need a folder that this program may write: ", err)
	}
	return func(w http.ResponseWriter, r *http.Request) {
		payment, id, err := paymentIn(r.Header.Get("PAYMENT-SIGNATURE"))
		if err != nil {
			http.Error(w, "invalid_payment", http.StatusBadRequest)
			return
		}
		if !strings.HasPrefix(payment.Accepted.Network, "zenon:") {
			// Nobody can use a payment in another coin twice, so there is nothing to repeat.
			reply, err := work(r)
			if err != nil {
				fail(w, "work_failed", err)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			w.Write(reply)
			return
		}
		if !hash.MatchString(id) {
			http.Error(w, "invalid_payment", http.StatusBadRequest)
			return
		}
		file := filepath.Join(folder, id)
		if r.Method == http.MethodGet {
			if err = keep(folder, file+".paid", nil); err != nil {
				fail(w, "reply_not_kept", err)
				return
			}
		}
		reply, err := os.ReadFile(file)
		if os.IsNotExist(err) {
			if reply, err = work(r); err != nil {
				fail(w, "work_failed", err)
				return
			}
			if err = keep(folder, file, reply); err == nil {
				reply, err = os.ReadFile(file)
			}
		}
		if err != nil {
			fail(w, "reply_not_kept", err)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write(reply)
	}
}

// fail tells the buyer only a name. The log of the shop has the reason.
func fail(w http.ResponseWriter, name string, err error) {
	log.Print(name, ": ", err)
	http.Error(w, name, http.StatusInternalServerError)
}

// keep writes the whole file or none. Of two requests at the same moment, the first reply counts for both.
func keep(folder, file string, reply []byte) error {
	part, err := os.CreateTemp(folder, "part-")
	if err != nil {
		return err
	}
	defer os.Remove(part.Name())
	_, err = part.Write(reply)
	if closed := part.Close(); err == nil {
		err = closed
	}
	if err == nil {
		err = os.Link(part.Name(), file)
	}
	if os.IsExist(err) {
		return nil
	}
	return err
}
```

If the work of your shop fails, return the error. The buyer gets the status 500, your log has the reason, and the same payment is good for
another try. In `main.go`, this takes the place of `shop.HandleFunc`. The replies are in the folder `replies`, below the one in which the shop starts:

```go
	shop.HandleFunc("GET /report", KeepReplies("replies", func(r *http.Request) ([]byte, error) {
		return []byte(`{"report":"..."}`), nil
	}))
```

Then start the facilitator with `FACILITATOR_ACCEPTS_USED_PAYMENTS=yes`. Every shop that uses it has to keep its replies,
because a used payment now succeeds again. A payment names the address, not the content of a request. If your route takes a
body, also keep its hash, and refuse a payment that comes back with another one.

If the work of your shop fails after a payment, [this list](OFFICIAL_X402_SERVER.md#what-you-have-not-delivered) shows it, so that you can give
the money back. Start it in the folder of the facilitator. The last word is the folder with the replies of your shop:

```sh
node examples/sales.mjs undelivered .runtime/facilitator shop/replies
```

## Changing prices

A price can be a function of the request. This one is for a text whose length the buyer chooses, at 0.000001 ZNN for each word.
Use the same number for the price and for the text. Save it as `prices.go`:

```go
package main

import (
	"context"
	"net/url"
	"strconv"

	x402 "github.com/x402-foundation/x402/go/v2"
	x402http "github.com/x402-foundation/x402/go/v2/http"
)

// wordsOf reads the length from the address of a request.
func wordsOf(address string) int {
	if u, err := url.Parse(address); err == nil {
		if words, err := strconv.Atoi(u.Query().Get("words")); err == nil && words > 0 && words < 10_000 {
			return words
		}
	}
	return 1000
}

var priceOfWords = x402http.DynamicPriceFunc(func(_ context.Context, request x402http.HTTPRequestContext) (x402.Price, error) {
	amount := strconv.Itoa(100 * wordsOf(request.Adapter.GetURL()))
	return x402.AssetAmount{Amount: amount, Asset: "zts1znnxxxxxxxxxxxxx9z4ulx"}, nil
})
```

Put it into the route of `main.go` with `Price: priceOfWords`. The import of `x402` can go there, because nothing else needs it. A
payment is only good for the address with its query. So nobody can pay for ten words and ask for a thousand.

If the price follows a rate, it can change between your offer and the payment. So also accept the price from before the last
change. This is `rates.go`, and it sells for one cent:

```go
package main

import (
	"context"
	"math"
	"strconv"
	"sync/atomic"
	"time"

	x402 "github.com/x402-foundation/x402/go/v2"
	x402http "github.com/x402-foundation/x402/go/v2/http"
)

// readRate returns dollars for one ZNN, from a source that you trust.
func readRate() (float64, error) { return 0.5, nil }

// rates has the rate of now, and the one before.
var rates atomic.Pointer[[2]float64]

// followRate runs beside the shop. If the source does not answer, the last rate stays.
func followRate() {
	for ; ; time.Sleep(5 * time.Minute) {
		if rate, err := readRate(); err == nil {
			before := rate
			if known := rates.Load(); known != nil {
				before = known[0]
			}
			rates.Store(&[2]float64{rate, before})
		}
	}
}

// oneCent has two offers, the first one for the rate of now.
func oneCent(payTo string) (offers x402http.PaymentOptions) {
	for age := range 2 {
		price := x402http.DynamicPriceFunc(func(context.Context, x402http.HTTPRequestContext) (x402.Price, error) {
			amount := strconv.FormatFloat(math.Ceil(0.01/rates.Load()[age]*1e8), 'f', 0, 64)
			return x402.AssetAmount{Amount: amount, Asset: "zts1znnxxxxxxxxxxxxx9z4ulx"}, nil
		})
		offers = append(offers, x402http.PaymentOption{Scheme: "exact", Network: "zenon:testnet", PayTo: payTo, MaxTimeoutSeconds: 60, Price: price})
	}
	return offers
}
```

In `main.go`, the route has `Accepts: oneCent("z1...")`. Start the rate before the shop, and wait for the first one:

```go
	go followRate()
	for rates.Load() == nil {
		time.Sleep(100 * time.Millisecond)
	}
```

Somebody can have paid just before you change a price, and get no reply, because the connection broke or the work of your shop failed. Then
the same payment fits none of your offers any more. If your shop [keeps its replies](#keep-your-replies), put the price of the route into
`PriceOf`, with the same folder. It can also be a function:

```go
Price: PriceOf("replies", x402.AssetAmount{Amount: "200000", Asset: "zts1znnxxxxxxxxxxxxx9z4ulx"}),
```

A payment that has bought here before then counts for the price of then, if the request is a `GET`: a payment says only for which address it was, and with
another method, the same address can cost more. The price must not depend on a header. Everybody else pays the price of now. If the shop stopped while a payment was on
its way, it does not know it. [This list](OFFICIAL_X402_SERVER.md#what-you-have-not-delivered) shows such a payment, so that you can give the money back.

## A facilitator on another computer

Such a facilitator should answer only those who know [its token](OFFICIAL_X402_SERVER.md#several-servers). Save this as `token.go`:

```go
package main

import (
	"context"

	x402http "github.com/x402-foundation/x402/go/v2/http"
)

type token string

func (t token) GetAuthHeaders(context.Context) (x402http.AuthHeaders, error) {
	header := map[string]string{"Authorization": "Bearer " + string(t)}
	return x402http.AuthHeaders{Verify: header, Settle: header, Supported: header}, nil
}
```

In `main.go`, import `os`, and give the token to the facilitator. The shop reads it from `FACILITATOR_TOKEN` in its environment:

```go
		Facilitator: WaitFor(x402http.NewHTTPFacilitatorClient(&x402http.FacilitatorConfig{
			URL: "https://facilitator.example", Timeout: timeout, AuthProvider: token(os.Getenv("FACILITATOR_TOKEN")),
		})),
```

If the token is wrong, the shop waits, and its log names the status 401 of the facilitator.
