import assert from 'node:assert/strict';
import { get } from 'node:https';
import { join } from 'node:path';
import { json } from 'node:stream/consumers';
import { x402Client, x402HTTPClient } from '@x402/core/client';

import { ExactZenonScheme } from '../src/x402-exact-zenon-client-scheme.js';
import { openZenonWallet } from '../src/zenon-wallet.js';
import { asset, mnemonic, network } from './command-lab.mjs';
import { PAYEE } from './issued-provider-native-fixture.mjs';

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
  assert.equal(offer.resource.url, url);
  const payload = await client.createPaymentPayload(offer), payment = client.encodePaymentSignatureHeader(payload);
  assert.equal((await ask(`${url}?of=another-day`, payment)).statusCode, 402);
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
