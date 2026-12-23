// The parts of the server and facilitator schemes that no complete sale reaches.
// test/simple-commands.test.mjs sells through both.
import assert from 'node:assert/strict';
import test from 'node:test';
import { x402HTTPResourceServer, x402ResourceServer } from '@x402/core/server';

import { ExactZenonFacilitatorScheme } from '../src/x402-exact-zenon-facilitator-scheme.js';
import { ExactZenonServerScheme } from '../src/x402-exact-zenon-server-scheme.js';

const network = 'zenon:testnet', transaction = 'a'.repeat(64), salt = 'b'.repeat(64);
const payment = { x402Version: 2, resource: {}, payload: { salt, transaction: { hash: transaction } } };

test('two settlements of one payment at the same time deliver once', async () => {
  const receipt = { success: true, payer: 'z1payer', transaction, network };
  let claims = 0;
  const scheme = new ExactZenonFacilitatorScheme({
    chainProfile: {},
    facilitator: {
      async settle(...values) {
        // Another delivery for a payment that somebody already used would be a gift.
        assert.deepEqual(values[3], { requireUnpublished: true });
        return { ...receipt, state: 'MOMENTUM_INCLUDED' };
      },
      async markDeliveryPending(...values) {
        assert.equal(values[2], salt);
        return { deliveryClaimed: (claims += 1) === 1 };
      },
    },
  });
  const settle = () => scheme.settle(payment, { network });
  assert.deepEqual(await Promise.all([settle(), settle()]), [
    receipt, {
      success: false, transaction, network, errorReason: 'duplicate_settlement',
      errorMessage: 'the payment was already used',
    },
  ]);
});

test('a payment that everybody could copy from the network is refused', async () => {
  const scheme = new ExactZenonFacilitatorScheme({ chainProfile: {}, facilitator: {} });
  const copied = { ...payment, payload: { transaction: { hash: transaction } } }, reason = 'malformed_payment_without_salt';
  assert.deepEqual(await scheme.verify(copied, { network }), { isValid: false, invalidReason: 'invalid_payload', invalidMessage: reason });
  assert.deepEqual(await scheme.settle(copied, { network }), {
    success: false, transaction: '', network, errorReason: 'invalid_payload', errorMessage: reason,
  });
});

test('problems get the names that the x402 specification shares', async () => {
  let outcome;
  const scheme = new ExactZenonFacilitatorScheme({
    chainProfile: {},
    facilitator: {
      verify: async () => ({ isValid: false, invalidReason: outcome.reason }),
      settle: async () => ({ success: false, transaction, errorReason: outcome.reason, state: outcome.state }),
    },
  });
  for (const [reason, name] of [
    ['insufficient_payer_balance', 'insufficient_funds'], ['stale_height', 'invalid_exact_zenon_chain_state'],
    ['insufficient_plasma', 'invalid_exact_zenon_plasma'], ['node_behind_payment', 'unexpected_verify_error'],
    ['dynamic_plasma_compatibility_guard_failed', 'unexpected_verify_error'],
    ['wrong_block_type', 'invalid_payload'], ['malformed_nonce', 'invalid_payload'],
    ['node_connection_unavailable', 'unexpected_verify_error'], ['malformed_frontier_momentum', 'unexpected_verify_error'],
    ['some_new_problem', 'unexpected_verify_error'],
  ]) {
    outcome = { reason };
    assert.deepEqual(await scheme.verify(payment, { network }), { isValid: false, invalidReason: name, invalidMessage: reason });
  }
  // A payment that may be on the network stays open. Only then the reply names the transaction.
  for (const [reason, state, errorReason, named] of [
    ['momentum_inclusion_timeout', 'SUBMISSION_ACKNOWLEDGED', 'settlement_pending', transaction],
    ['account_lookup_failed', 'MOMENTUM_INCLUDED', 'settlement_pending', transaction],
    ['submission_outcome_unknown', 'SUBMISSION_OUTCOME_UNKNOWN', 'settlement_pending', transaction],
    ['account_lookup_failed', 'VALIDATED', 'unexpected_settle_error', ''],
    ['insufficient_payer_balance', 'VALIDATED', 'insufficient_funds', ''],
  ]) {
    outcome = { reason, state };
    assert.deepEqual(await scheme.settle(payment, { network }), {
      success: false, transaction: named, network, errorReason, errorMessage: reason,
    });
  }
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
