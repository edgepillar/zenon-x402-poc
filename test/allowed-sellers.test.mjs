// An owner names the shops that a wallet may pay. An agent that somebody has talked into a purchase cannot pay anybody else.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { parseEnv } from 'node:util';

import { allowOnly, sellersIn } from '../src/allowed-sellers.js';
import { explainFailure } from '../src/explain-failure.js';
import { readPurchases } from '../src/purchases.js';
import { createFetchFor } from '../src/zenon-fetch.js';
import { openZenonWallet } from '../src/zenon-wallet.js';
import { encodeB64Json } from '../src/x402-wire.js';
import { asset, createLab, mnemonic } from '../test-support/command-lab.mjs';
import { offerFor, openShop } from '../test-support/in-process-shop.mjs';
import { PAYEE, freePort } from '../test-support/workspace.mjs';

/** An address with a user in front of its host, which looks like another host. */
const withUser = (user, rest) => `https://${user}${String.fromCharCode(64)}${rest}`;
const OTHER = `z1${'q'.repeat(38)}`, refused = { code: 'seller_not_allowed' };

test('only a named shop or address can get money', () => {
  const allow = allowOnly(['https://shop.example', 'https://other.example:8443/', PAYEE]);
  for (const [url, payTo] of [
    ['https://shop.example/report?a=1', OTHER], ['https://SHOP.example/', OTHER], ['https://shop.example:443/x', OTHER], ['https://other.example:8443/x', OTHER],
    ['https://evil.example/', PAYEE], ['mcp://tool/report', PAYEE],
  ]) assert.doesNotThrow(() => allow({ url }, { payTo }), `${url} ${payTo}`);
  for (const url of [
    'https://evil.example/https://shop.example', 'https://shop.example.evil.example/', withUser('shop.example', 'evil.example/'), 'https://evil.example/?https://shop.example', 'http://shop.example/', 'https://shop.example:8443/',
    'https://sub.shop.example/', 'mcp://shop.example/report', 'mcp://tool/report', 'shop.example', '', undefined,
  ]) assert.throws(() => allow({ url }, { payTo: OTHER }), refused, String(url));
  // An empty list is a list.
  assert.throws(() => allowOnly([])({ url: 'https://shop.example/' }, { payTo: PAYEE }), refused);
  assert.doesNotThrow(() => allowOnly(undefined)({ url: 'https://anybody.example/' }, { payTo: OTHER }));
});

test('a mistake in the list shows at once', () => {
  for (const entry of ['shop.example', 'http://shop.example', 'https://shop.example/reports', 'https://shop.example/?a', withUser('user', 'shop.example'), 'https://*.example/a', 'z1short', '', 5]) {
    assert.throws(() => allowOnly([entry]), { code: 'seller_invalid' }, String(entry));
  }
  assert.deepEqual([sellersIn(), sellersIn(''), sellersIn(' '), sellersIn('https://a.example, https://b.example\n z1a')], [undefined, undefined, undefined, ['https://a.example', 'https://b.example', 'z1a']]);
});

test('a wallet signs nothing for another seller, with any number of accounts', { timeout: 60_000 }, async t => {
  const shop = await openShop(t), environment = { ...shop.settings, ZENON_MNEMONIC: mnemonic }, limits = { [asset]: { day: '9' } };
  for (const accounts of [1, 2]) {
    const folder = join(shop.directory, `wallet-${accounts}`), open = more => openZenonWallet({ limits, environment, folder, accounts, ...more });
    for (const wallet of [open({ sellers: ['https://good.example'] }), open({ environment: { ...environment, ZENON_SELLERS: `https://good.example ${OTHER}` } })]) {
      await assert.rejects(wallet.createPaymentPayload(offerFor('report')), error => {
        assert.equal(error.code, 'seller_not_allowed');
        assert.equal(explainFailure(error), `This wallet may not pay https://shop.example, which wants the money at ${PAYEE}. It pays only the sellers that its owner has named`);
        return true;
      });
      wallet.close();
    }
    assert.deepEqual(readPurchases(folder), []);
    // The option of the program counts more than the setting, and the shop can get its money.
    const wallet = open({ sellers: ['https://shop.example'], environment: { ...environment, ZENON_SELLERS: 'https://good.example' } }), payment = await wallet.createPaymentPayload(offerFor('report'));
    assert.equal(payment.accepted.payTo, PAYEE);
    wallet.close();
    // The owner takes the shop from the list. The payment that is on its way is still good there, and a new one is not.
    const stricter = open({ sellers: [] });
    assert.deepEqual(await stricter.createPaymentPayload(offerFor('report')), payment);
    await stricter.finish(payment, await shop.settle(payment));
    await assert.rejects(stricter.createPaymentPayload(offerFor('report')), refused);
    stricter.close();
  }
  assert.throws(() => openZenonWallet({ limits, environment, folder: join(shop.directory, 'never'), sellers: ['shop.example'] }), { code: 'seller_invalid' });
  assert.equal(existsSync(join(shop.directory, 'never')), false);
});

test('an agent reads why it cannot buy there', async t => {
  const { wallet: _, settings, directory } = await openShop(t), wallet = openZenonWallet({ limits: { [asset]: {} }, sellers: ['https://good.example'], environment: { ...settings, ZENON_MNEMONIC: mnemonic }, folder: join(directory, 'agent') });
  const { fetch } = globalThis, asked = [];
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const { url, headers } = new Request(input, init);
    if (!url.startsWith('https://shop.example/')) return fetch(input, init);
    asked.push(headers.get('PAYMENT-SIGNATURE'));
    return Object.defineProperty(new Response(null, { status: 402, headers: { 'PAYMENT-REQUIRED': encodeB64Json(offerFor('report')) } }), 'url', { value: url });
  });
  await assert.rejects(createFetchFor(wallet, { [asset]: {} })('https://shop.example/report'), { code: 'seller_not_allowed', message: /^This wallet may not pay https:\/\/shop\.example, / });
  assert.deepEqual(asked, [null]);
});

test('each program with our wallet follows the list in its settings', { timeout: 120_000 }, async t => {
  const lab = await createLab(t), [PORT, other, PAYING_PROXY_PORT] = (await Promise.all([freePort(), freePort(), freePort()])).map(String), origin = `https://127.0.0.1:${PORT}`, url = `${origin}/paid`;
  lab.node.setBalance(1_000n);
  await lab.start('examples/official-server.mjs', [], { PORT, ...lab.server }).ready('Selling ');
  await lab.start('examples/credits-server.mjs', [], { PORT: other, ...lab.server }).ready('Selling ');
  // As the page says, the line stands in a file with settings.
  const file = join(lab.directory, 'network.env'), words = { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: lab.certPath };
  writeFileSync(file, 'ZENON_SELLERS=https://good.example https://other.example\n');
  const wallet = { ...words, ...parseEnv(readFileSync(file, 'utf8')) }, reasonFor = shop => `This wallet may not pay ${shop}, which wants the money at ${PAYEE}`, reason = reasonFor(origin), creditShop = `https://127.0.0.1:${other}`;
  assert.match(await lab.start('examples/official-client.mjs', [url], wallet).failure(), new RegExp(`^Stopped: ${reason}`, 'm'));
  assert.match(await lab.start('examples/credits-client.mjs', [`${creditShop}/credits`, `${creditShop}/report`], wallet).failure(), new RegExp(`^Stopped: ${reasonFor(creditShop)}`, 'm'));
  const proxy = lab.start('examples/paying-proxy.mjs', ['1', '10'], { ...wallet, PAYING_PROXY_PORT });
  await proxy.ready('Paying at ');
  const reply = await fetch(`${readFileSync(join(lab.directory, '.runtime', 'paying-proxy.txt'), 'utf8').trim()}${url}`);
  assert.deepEqual([reply.status, (await reply.json()).error.startsWith(reason)], [502, true]);
  assert.equal(lab.node.published.length, 0);
  assert((await lab.start('examples/official-client.mjs', [url], { ...wallet, ZENON_SELLERS: `https://good.example ${origin}` }).output()).includes('HTTP status: 200'));
  assert.equal(lab.node.published.length, 1);
});
