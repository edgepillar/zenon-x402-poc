// A shop whose price changes between its offer and the payment, by chance or on purpose.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';

import { decodeB64Json, encodeB64Json } from '../src/x402-wire.js';
import { createZenonFetch } from '../src/zenon-fetch.js';
import { asset, mnemonic } from '../test-support/command-lab.mjs';
import { offerFor, openShop } from '../test-support/in-process-shop.mjs';

const options = { timeout: 60_000 }, URL = 'https://shop.example/rate?of=ZNN';

/**
 * A shop whose offers have the price that `priceOf` returns for each request. `trick` sees each payment first. `error` are the
 * words for a payment at another price, by default those of the official server. `addressOf` is the address in the offer. The
 * buyer has so many `accounts`.
 */
async function openTradingFloor(t, priceOf, { trick = () => {}, error = 'No matching payment requirements', addressOf = () => URL, accounts = 1 } = {}) {
  const { node, settle, directory, settings } = await openShop(t), { fetch } = globalThis, offered = [];
  node.setBalance(1_000n);
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const request = new Request(input, init), header = request.headers.get('PAYMENT-SIGNATURE'), payment = header && decodeB64Json(header);
    if (request.url !== URL) return fetch(input, init);
    const [offer] = offerFor('rate').accepts, accepts = [{ ...offer, amount: String(priceOf(payment)) }];
    offered.push(accepts[0].amount);
    const reply = async () => {
      if (payment) await trick(payment, settle);
      if (payment && isDeepStrictEqual(payment.accepted, accepts[0])) {
        const receipt = await settle(payment), headers = { 'PAYMENT-RESPONSE': encodeB64Json(receipt) };
        return receipt.success ? new Response('goods', { headers }) : new Response(null, { status: 402, headers });
      }
      return new Response(null, { status: 402, headers: { 'PAYMENT-REQUIRED': encodeB64Json({ ...offerFor('rate'), resource: { url: addressOf(offered.length) }, accepts, error: payment ? error : undefined }) } });
    };
    return Object.defineProperty(await reply(), 'url', { value: request.url });
  });
  const pay = createZenonFetch({
    accounts, limits: { [asset]: { payment: '10' } }, folder: join(directory, 'buyer'), environment: { ...settings, ZENON_MNEMONIC: mnemonic },
  });
  return {
    offered,
    amounts: () => node.published.map(({ amount }) => amount),
    async ask() {
      try {
        const reply = await pay(URL);
        return [reply.status, await reply.text()];
      } catch (error) { return error.message; }
    },
  };
}

test('a buyer takes the new price if it has changed meanwhile, within the limits', options, async t => {
  let price = 5;
  const { ask, amounts } = await openTradingFloor(t, payment => (payment && price === 5 ? (price = 6) : price));
  assert.deepEqual([await ask(), amounts()], [[200, 'goods'], ['6']]);
  // The next change is above the limit of the wallet.
  price = 5;
  const { ask: again, amounts: paid } = await openTradingFloor(t, payment => (payment && price === 5 ? (price = 11) : price));
  assert.match(await again(), /^The price is 0\.00000011 ZNN, but one payment may cost at most 0\.0000001 ZNN$|has no limit for a token that the shop takes, or the price is higher/);
  assert.deepEqual(paid(), []);
});

test('a buyer gives up if the price never stays', options, async t => {
  let price = 0;
  const { ask, amounts, offered } = await openTradingFloor(t, () => (price = price % 9 + 1));
  assert.deepEqual([await ask(), amounts(), offered], [[402, ''], [], ['1', '2', '3', '4']]);
});

for (const accounts of [1, 3]) {
  test(`a seller who uses a payment and changes its address too gets no second, from ${accounts} account(s)`, { timeout: 120_000 }, async t => {
    // The query may be missing in an offer, but then the wallet would look for another payment.
    const { ask, amounts } = await openTradingFloor(t, payment => (payment ? 6 : 5), {
      accounts, addressOf: count => (count > 1 ? URL.split('?')[0] : URL), trick: (payment, settle) => settle(payment),
    });
    await ask();
    assert.deepEqual(amounts(), ['5']);
  });
}

test('a seller who changes the price twice and uses the first payment in between gets no second', options, async t => {
  let price = 5, first;
  const { ask, amounts } = await openTradingFloor(t, payment => (payment && price < 7 ? (price += 1) : price), {
    trick: async (payment, settle) => {
      if (first !== undefined) await settle(first);
      first ??= payment;
    },
  });
  assert.deepEqual([await ask(), amounts()], [[402, ''], ['5']]);
});

const raises = (price = 5) => payment => (payment && price === 5 ? (price = 6) : price);
for (const [accounts, error] of [[1], [3], [1, 'duplicate_settlement'], [3, 'duplicate_settlement'], [3, 'price_changed']]) {
  const buyer = `from ${accounts} account(s)${error === undefined ? '' : `, and says ${error}`}`;
  test(`a seller who uses a payment and asks for another one gets no second, ${buyer}`, options, async t => {
    const { ask, amounts } = await openTradingFloor(t, raises(), { accounts, error, trick: (payment, settle) => settle(payment) });
    await ask();
    assert.deepEqual(amounts(), ['5'], error);
  });

  test(`a seller who keeps a payment until it has another one can use only one of them, ${buyer}`, options, async t => {
    let kept;
    const { ask, amounts } = await openTradingFloor(t, raises(), {
      accounts, error, trick: async (payment, settle) => {
        if (kept === undefined) kept = payment;
        else assert.equal((await settle(kept)).success, true);
      },
    });
    // With a reason of its own, it gets no other payment in the same call.
    assert.deepEqual([await ask(), amounts()], [[402, ''], error === undefined ? ['5'] : []]);
  });
}
