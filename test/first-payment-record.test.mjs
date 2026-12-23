// The other tests pay on a synthetic node. This one checks our rules against a payment that the
// public testnet accepted: the first one that examples/first-payment.mjs made with coins.
import assert from 'node:assert/strict';
import { createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as sdk from 'znn-typescript-sdk';

import { computeBlockHash, validateAccountBlockJson } from '../src/zenon-payment.js';

const { receipt, intentDigest, block, momentum } = JSON.parse(
  readFileSync(new URL('../docs/evidence/first-payment-2026-12-23.json', import.meta.url), 'utf8'),
);

test('our rules agree with a payment that the public testnet accepted', () => {
  const { data, publicKey, signature } = validateAccountBlockJson(block);
  assert.equal(computeBlockHash(sdk.AccountBlockTemplate.fromJson(block), sdk).toString(), receipt.transaction);
  assert.equal(block.hash, receipt.transaction);

  // The buyer signed exactly this block, and its data names exactly this purchase.
  const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: publicKey.toString('base64url') }, format: 'jwk' });
  assert(verify(null, Buffer.from(block.hash, 'hex'), key, signature));
  assert.equal(sdk.Address.fromPublicKey(publicKey).toString(), receipt.payer);
  assert.equal(data.toString('hex'), intentDigest);

  // The receipt says what the block did.
  assert.deepEqual(
    [block.address, block.toAddress, block.amount, block.tokenStandard, String(block.chainIdentifier)],
    [receipt.payer, receipt.payTo, receipt.amount, receipt.asset, receipt.chain.chainIdentifier],
  );
  // The payment left the buyer after the momentum that it names, and a later one included it.
  assert(momentum.height > block.momentumAcknowledged.height);
  assert(Date.parse(receipt.paidAt) >= momentum.timestamp * 1000);
});
