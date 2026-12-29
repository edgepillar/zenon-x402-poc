// A web address can send its visitors on to another one. If that is an honest shop, the first one must
// never see the payment for it. It could use the payment there itself, and the buyer would get nothing.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import { onlyOwnOffers } from '../src/offered-address.js';
import { encodeB64Json } from '../src/x402-wire.js';
import { createFetchFor } from '../src/zenon-fetch.js';
import { OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE as zenonChain } from '../src/zenon/operator-trusted-testnet-profile.js';
import { ROOT, asset, createLab, mnemonic, network } from '../test-support/command-lab.mjs';
import { PAYEE, freePort } from '../test-support/workspace.mjs';

const PROGRAM = `
import { createZenonFetch } from '${pathToFileURL(ROOT).href}src/zenon-fetch.js';
const pay = createZenonFetch({ limits: { '${asset}': { day: '10' } } });
for (const [url, init] of JSON.parse(process.argv[2])) {
  try {
    const reply = await pay(url, init);
    console.log('RESULT', JSON.stringify([reply.status, (await reply.json()).message ?? '']));
  } catch (error) { console.log('RESULT', JSON.stringify([error.message])); }
}
`;

test('a payment goes only to the shop that made the offer', { timeout: 120_000 }, async t => {
  const lab = await createLab(t), { node, directory, tls, start } = lab, PORT = String(await freePort()), shop = `https://127.0.0.1:${PORT}`;
  node.setBalance(1_000n);
  await start('examples/official-server.mjs', [], { PORT, ...lab.server }).ready('Selling ');
  const seen = [];
  const other = createServer(tls, (request, response) => {
    seen.push([request.method, request.headers['payment-signature'] !== undefined]);
    response.writeHead(302, { Location: `${shop}/paid` }).end();
  });
  await new Promise(resolve => { other.listen(0, '127.0.0.1', resolve); });
  t.after(() => other.close());
  const program = join(directory, 'buyer.mjs'), origin = `https://127.0.0.1:${other.address().port}`;
  mkdirSync(join(directory, '.runtime'), { recursive: true });
  writeFileSync(program, PROGRAM);
  const buyer = start(program, [JSON.stringify([[`${origin}/news`], [`${shop}/paid`]])], { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: lab.certPath });
  const results = (await buyer.output()).filter(line => line.startsWith('RESULT ')).map(line => JSON.parse(line.slice(7)));
  assert.deepEqual(seen, [['GET', false]]);
  assert.deepEqual(results, [[200, 'Paid with Zenon'], [200, 'Paid with Zenon']]);
  assert.equal(node.published.length, 2);
});

const FIRST = 'https://news.example/report', SHOP = 'https://shop.example/report';
const accepted = {
  scheme: 'exact', network, asset, amount: '1', payTo: PAYEE, maxTimeoutSeconds: 60,
  extra: { paymentFlow: 'upfront', poc: true, settlement: 'account-block', zenonChain },
};

/** A `fetch` whose requests all end at `url`. It keeps them, and nobody ever takes a payment. */
function endAt(url) {
  const seen = [], offer = encodeB64Json({ x402Version: 2, resource: { url }, accepts: [accepted] });
  return {
    seen,
    async fetch(input, init) {
      const request = new Request(input, init), isPaid = request.headers.has('PAYMENT-SIGNATURE');
      seen.push({ url: request.url, isPaid, authorization: request.headers.get('Authorization'), language: request.headers.get('Accept-Language') });
      const reply = new Response(null, isPaid ? { status: 500 } : { status: 402, headers: { 'PAYMENT-REQUIRED': offer } });
      return Object.defineProperty(reply, 'url', { value: url });
    },
  };
}

test('the paid request goes to the shop without the secrets for the first site', async t => {
  let signed = 0;
  const wallet = {
    async createPaymentPayload({ x402Version, resource }) {
      signed += 1;
      return { x402Version, resource, accepted, payload: { salt: 'b'.repeat(64), transaction: {} } };
    },
    async finish() {}, undelivered() {}, goesOn() {}, isEarlier: () => false, paidBefore: async () => null, isReplaced: () => false,
  };
  const pay = createFetchFor(wallet, { [asset]: {} }), headers = { Authorization: 'for the first site', 'Accept-Language': 'en' };
  const ask = async (url, init) => {
    const line = endAt(url);
    t.mock.method(globalThis, 'fetch', line.fetch);
    await pay(FIRST, { headers, ...init });
    return line.seen.map(({ url: address, isPaid, authorization, language }) => [address, isPaid, authorization !== null, language]);
  };
  assert.deepEqual(await ask(SHOP), [[FIRST, false, true, 'en'], [SHOP, true, false, 'en']]);
  // The same site may send a request on as it likes.
  assert.deepEqual(await ask(`${FIRST}/`), [[FIRST, false, true, 'en'], [FIRST, true, true, 'en']]);
  assert.equal(signed, 2);
  const refusal = { message: `https://news.example sends this request on to ${SHOP}. Ask for that address if you want to pay there` };
  await assert.rejects(ask(SHOP, { method: 'POST', body: 'text' }), refusal);
  assert.equal(signed, 2);

  // The official wrapper would send its payment to the first site.
  for (const input of [FIRST, new URL(FIRST), new Request(FIRST)]) await assert.rejects(onlyOwnOffers(endAt(SHOP).fetch)(input), refusal);
  assert.equal((await onlyOwnOffers(endAt(`${FIRST}/`).fetch)(FIRST)).status, 402);
});
