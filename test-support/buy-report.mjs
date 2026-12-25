import assert from 'node:assert/strict';
import { get } from 'node:https';
import { join } from 'node:path';
import { json } from 'node:stream/consumers';
import { x402Client, x402HTTPClient } from '@x402/core/client';

import { ExactZenonScheme } from '../src/x402-exact-zenon-client-scheme.js';
import { openZenonWallet } from '../src/zenon-wallet.js';
import { asset, mnemonic, network } from './command-lab.mjs';
import { PAYEE } from './workspace.mjs';

/** A description as shops all over the world have it. Languages write such letters into JSON in different ways. */
export const UNUSUAL_TEXT = 'Rapport d\u2019\u00e9t\u00e9 <\u5e02\u5834> & \u043e\u0442\u0447\u0451\u0442 "\u{1f600}"';

/**
 * Buys the report of a shop in another language with the official client. The payment is good
 * for this address only, and only once. The shop may still be starting.
 */
export async function buyReport({ directory, node, settings, tls, waitUntil }, url, price) {
  const ask = (address, headers = {}) => new Promise((resolve, reject) => {
    get(address, { ca: tls.cert, headers }, resolve).once('error', reject);
  });
  const wallet = openZenonWallet({
    limits: { [asset]: { payment: price } }, environment: { ...settings, ZENON_MNEMONIC: mnemonic }, folder: join(directory, 'payments'),
  });
  const client = new x402HTTPClient(
    new x402Client().setSpendControls({ allowedAssets: [{ network, asset }] }).register(network, new ExactZenonScheme(wallet)),
  );
  const headerOf = ({ headers }) => name => headers[name.toLowerCase()];

  let unpaid;
  await waitUntil(async () => {
    unpaid = await ask(url).catch(() => undefined);
    return unpaid !== undefined;
  });
  const offer = client.getPaymentRequiredResponse(headerOf(unpaid)), before = node.published.length;
  // Flask shows the letters of an address instead of their codes. It is the same address.
  assert.equal(new URL(offer.resource.url).href, url);
  const payload = await client.createPaymentPayload(offer), payment = client.encodePaymentSignatureHeader(payload);
  assert.equal((await ask(`${url}${url.includes('?') ? '&' : '?'}of=another-day`, payment)).statusCode, 402);
  assert.equal(node.published.length, before);

  const bought = await ask(url, payment);
  assert.equal(bought.statusCode, 200);
  assert.deepEqual(await json(bought), { report: '...' });
  const receipt = client.getPaymentSettleResponse(headerOf(bought)), { transaction } = receipt;
  await wallet.finish(payload, receipt);
  const paid = node.published.slice(before).map(({ hash, toAddress, amount }) => [hash, toAddress, amount]);
  assert.deepEqual(paid, [[transaction, PAYEE, price]]);

  const again = await ask(url, payment);
  assert.deepEqual([again.statusCode, client.getPaymentSettleResponse(headerOf(again)).errorReason], [402, 'duplicate_settlement']);
}
