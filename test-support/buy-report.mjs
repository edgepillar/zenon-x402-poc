import assert from 'node:assert/strict';
import { get } from 'node:https';
import { join } from 'node:path';
import { json } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';
import { x402Client, x402HTTPClient } from '@x402/core/client';

import { ExactZenonScheme } from '../src/x402-exact-zenon-client-scheme.js';
import { openZenonWallet } from '../src/zenon-wallet.js';
import { asset, mnemonic, network } from './command-lab.mjs';
import { PAYEE } from './issued-provider-native-fixture.mjs';

/**
 * Buys the report of a shop in another language with the official client. The payment is good
 * for this address only, and only once. The shop may still be starting.
 */
export async function buyReport({ directory, node, settings, tls }, url, price) {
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

  let offer = null;
  while (offer === null) {
    offer = await ask(url).catch(() => null);
    await sleep(50);
  }
  const payment = client.encodePaymentSignatureHeader(
    await client.createPaymentPayload(client.getPaymentRequiredResponse(headerOf(offer))),
  );
  assert.equal((await ask(`${url}?of=another-day`, payment)).statusCode, 402);
  assert.equal(node.published.length, 0);

  const bought = await ask(url, payment);
  assert.equal(bought.statusCode, 200);
  assert.deepEqual(await json(bought), { report: '...' });
  const { transaction } = client.getPaymentSettleResponse(headerOf(bought));
  assert.deepEqual(node.published.map(({ hash, toAddress, amount }) => [hash, toAddress, amount]), [[transaction, PAYEE, price]]);

  const again = await ask(url, payment);
  assert.deepEqual([again.statusCode, client.getPaymentSettleResponse(headerOf(again)).errorReason], [402, 'duplicate_settlement']);
}
