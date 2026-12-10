import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paidFetch } from '../src/buyer.js';
import { paymentIntentDigest, sha256Hex } from '../src/canonical.js';
import { buildRequirement } from '../src/config.js';
import { createMockResourceFetch } from '../src/resource-server.js';
import { decodeB64Json, HEADERS } from '../src/x402-wire.js';

test('the mock resource uses the paid route and protects its single origin', async () => {
  const requirement = await buildRequirement('mock');
  const facilitator = { settle: () => assert.fail('unexpected settlement') };
  const app = createMockResourceFetch({ facilitator, requirement });
  await assert.rejects(app.fetch('http://outside.invalid/paid'), /outside the mock resource origin/u);
  const challenge = await app.fetch(app.url);
  assert.equal(challenge.status, 402);
  assert.equal(decodeB64Json(challenge.headers.get(HEADERS.PAYMENT_REQUIRED)).resource.url, app.url);
  assert.equal(challenge.headers.get('cache-control'), 'private, no-store, max-age=0');
  assert.equal(challenge.headers.get('vary'), 'PAYMENT-SIGNATURE');
  assert.equal((await app.fetch(app.url, { method: 'POST' })).status, 404);
  assert.equal((await app.fetch(app.url + '?different')).status, 404);
  const health = await app.fetch(new URL('/health', app.url));
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true });
});

test('the existing buyer completes the mock challenge through the shared request handler', async () => {
  const requirement = await buildRequirement('mock');
  const transaction = { hash: 'a'.repeat(64), address: 'mock-' + 'b'.repeat(32) };
  const calls = [];
  let retained;
  const facilitator = {
    settle(payload, accepted, challenge) {
      calls.push('settle');
      assert.deepEqual(payload.payload.transaction, transaction);
      const authorizationKey = sha256Hex({
        domain: 'zenon-x402-authorization-v1',
        chainProfile: accepted.extra.zenonChain,
        intentDigest: paymentIntentDigest(challenge, accepted),
        resourceDigest: sha256Hex(challenge.resource),
        transactionHash: transaction.hash,
      });
      return {
        success: true, network: accepted.network, transaction: transaction.hash,
        payer: transaction.address, state: 'MOMENTUM_INCLUDED', authorizationKey,
        deliveryState: retained ? 'DELIVERED' : 'NONE',
        ...(retained ? { cachedResponse: retained } : {}),
      };
    },
    markDeliveryPending(settlement) {
      calls.push('claim');
      return { ...settlement, deliveryState: 'DELIVERY_PENDING', deliveryClaimed: true };
    },
    markDelivered(settlement, cachedResponse) {
      calls.push('record');
      retained = cachedResponse;
      return { ...settlement, deliveryState: 'DELIVERED', cachedResponse };
    },
  };
  const app = createMockResourceFetch({
    requirement, facilitator,
    resourceHandler() {
      calls.push('resource');
      return { ok: true };
    },
  });
  const client = {
    createPaymentPayload(challenge, accepted) {
      calls.push('prepare');
      return {
        x402Version: challenge.x402Version, resource: challenge.resource, accepted,
        payload: { transaction, intentDigest: paymentIntentDigest(challenge, accepted) },
      };
    },
  };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const result = await paidFetch(app.url, client, app.fetch);
    assert.equal(result.response.status, 200);
    assert.equal(result.settlement.state, 'MOMENTUM_INCLUDED');
    assert.deepEqual(await result.response.json(), { ok: true });
  }
  assert.deepEqual(calls, ['prepare', 'settle', 'claim', 'resource', 'record', 'prepare', 'settle']);
});
