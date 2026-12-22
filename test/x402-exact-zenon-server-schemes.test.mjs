// The parts of the server and facilitator schemes that no complete sale reaches.
// test/simple-commands.test.mjs sells through both.
import assert from 'node:assert/strict';
import test from 'node:test';
import { x402HTTPResourceServer, x402ResourceServer } from '@x402/core/server';

import { ExactZenonFacilitatorScheme } from '../src/x402-exact-zenon-facilitator-scheme.js';
import { ExactZenonServerScheme } from '../src/x402-exact-zenon-server-scheme.js';

const network = 'zenon:testnet';

test('two settlements of one payment at the same time deliver once', async () => {
  const receipt = { success: true, payer: 'z1payer', transaction: 'a'.repeat(64), network };
  let claims = 0;
  const scheme = new ExactZenonFacilitatorScheme({
    chainProfile: {},
    facilitator: {
      journal: { findByTransactionHash: async () => ({}) },
      settle: async () => ({ ...receipt, state: 'MOMENTUM_INCLUDED' }),
      markDeliveryPending: async () => ({ deliveryClaimed: (claims += 1) === 1 }),
    },
  });
  const payment = { x402Version: 2, resource: {}, payload: { transaction: { hash: receipt.transaction } } };
  const settle = () => scheme.settle(payment, { network });
  assert.deepEqual(await Promise.all([settle(), settle()]), [
    receipt, { success: false, transaction: receipt.transaction, network, errorReason: 'payment_already_used' },
  ]);
});

/** Starts an official server that sells at this price, with a facilitator that supports `extra`. */
async function sell(price, extra) {
  const facilitator = {
    getSupported: async () => ({ kinds: [{ x402Version: 2, scheme: 'exact', network, extra }], extensions: [], signers: {} }),
  };
  const server = new x402HTTPResourceServer(
    new x402ResourceServer(facilitator).register(network, new ExactZenonServerScheme()),
    { 'GET /paid': { accepts: { scheme: 'exact', network, payTo: 'z1payee', price }, resource: 'https://shop.invalid/paid' } },
  );
  await server.initialize();
  const adapter = { getHeader: () => undefined, getUrl: () => 'https://shop.invalid/paid', getAcceptHeader: () => '', getUserAgent: () => '' };
  return server.processHTTPRequest({ adapter, method: 'GET', path: '/paid' });
}

test('a price needs a token, and the facilitator needs a chain', async () => {
  const price = { amount: '1', asset: 'zts1token' }, zenonChain = { chainIdentifier: '1' };
  assert.equal((await sell(price, { zenonChain })).response.status, 402);
  await assert.rejects(sell('$0.01', { zenonChain }), /exact_zenon_price_needs_amount_and_asset/);
  await assert.rejects(sell(price, undefined), /the facilitator names no chain for zenon:testnet/);
});
