// The parts of the server and facilitator schemes that no complete sale reaches.
// test/simple-commands.test.mjs sells through both.
import assert from 'node:assert/strict';
import test from 'node:test';
import { x402HTTPResourceServer, x402ResourceServer } from '@x402/core/server';

import { ExactZenonFacilitatorScheme } from '../src/x402-exact-zenon-facilitator-scheme.js';
import { ExactZenonServerScheme, paymentIdOf } from '../src/x402-exact-zenon-server-scheme.js';
import { OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE as chainProfile } from '../src/zenon/operator-trusted-testnet-profile.js';
import { PAYEE } from '../test-support/workspace.mjs';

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

test('the seller hears of a problem that no buyer can solve, and the payment stays good', async () => {
  const problems = [], broken = Object.assign(new Error("ENOSPC: no space left on device, open 'folder/claimed'"), { code: 'ENOSPC' });
  let answer = { success: true, transaction, state: 'MOMENTUM_INCLUDED' };
  const scheme = new ExactZenonFacilitatorScheme({
    chainProfile: {}, onProblem: message => { problems.push(message); },
    facilitator: {
      settle: async () => answer, markDeliveryPending: async () => { throw broken; },
      verify: async () => ({ isValid: false, invalidReason: answer.errorReason }),
    },
  });
  // The buyer learns nothing about the computer of the seller.
  for (let index = 0; index < 2; index += 1) {
    assert.deepEqual(await scheme.settle(payment, { network }), {
      success: false, transaction, network, errorReason: 'unexpected_settle_error', errorMessage: 'journal_unavailable',
    });
  }
  for (const [errorReason, state] of [
    ['journal_write_failed', 'MOMENTUM_INCLUDED'], ['node_connection_unavailable'], ['live_rpc_read_timeout'],
    ['operator_trusted_chain_observation_invalid'], ['some_new_problem'], ['journal_marker_read_failed'],
    // These are not for the seller.
    ['insufficient_payer_balance'], ['malformed_nonce'], ['momentum_inclusion_timeout', 'SUBMISSION_ACKNOWLEDGED'],
  ]) {
    answer = { success: false, errorReason, state };
    await scheme.settle(payment, { network });
    await scheme.verify(payment, { network });
  }
  assert.deepEqual(problems.map(text => text.replace(/^A payment failed: /, '').split('. ')[0]), [
    'The disk is full', 'The facilitator cannot write its files', 'The Zenon node did not answer as expected',
    'The node is on another network than the one that this version knows', 'some_new_problem', 'The facilitator cannot read its files',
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

test('extensions of x402 are not part of the payment', async () => {
  const seen = [];
  const scheme = new ExactZenonFacilitatorScheme({
    chainProfile: {},
    facilitator: { verify: async given => { seen.push(given); return {}; }, settle: async given => { seen.push(given); return {}; } },
  });
  const extended = { ...payment, extensions: { bazaar: {} } };
  await scheme.verify(extended, { network });
  await scheme.settle(extended, { network });
  assert.deepEqual(seen, [payment, payment]);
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
    assert.deepEqual(await scheme.settle({ ...payment, payload: { ...payment.payload, salt: `${reason} ${state}` } }, { network }), {
      success: false, transaction: named, network, errorReason, errorMessage: reason,
    });
  }
});

test('a server that asks again at once does not make the buyer wait twice', async () => {
  let reason = 'momentum_inclusion_timeout', settlements = 0;
  const scheme = new ExactZenonFacilitatorScheme({
    chainProfile: {},
    facilitator: { settle: async () => { settlements += 1; return { success: false, transaction, errorReason: reason, state: 'SUBMISSION_ACKNOWLEDGED' }; } },
  });
  const settle = async (given = payment, requirements = { network }) => {
    const { errorReason, errorMessage } = await scheme.settle(given, requirements);
    return [settlements, errorReason, errorMessage];
  };
  const pending = count => [count, 'settlement_pending', reason];
  // The next request of the buyer comes after these two, and waits again.
  assert.deepEqual([await settle(), await settle(), await settle(), await settle()], [pending(1), pending(1), pending(2), pending(2)]);
  // Another salt or another offer is another question.
  assert.deepEqual(await settle(), pending(3));
  assert.deepEqual(await settle({ ...payment, payload: { ...payment.payload, salt: 'c' } }), pending(4));
  assert.deepEqual(await settle(payment, { network, amount: '2' }), pending(5));
  // A block that perhaps did not reach the node has not waited. Asking again sends it again.
  reason = 'submission_outcome_unknown';
  assert.deepEqual(await settle({ ...payment, payload: { ...payment.payload, salt: 'd' } }), pending(6));
  assert.deepEqual(await settle({ ...payment, payload: { ...payment.payload, salt: 'd' } }), pending(7));
});

/** Starts an official server with this offer, and with a facilitator that supports `extra`. */
async function sell(offer, extra = new ExactZenonFacilitatorScheme({ chainProfile }).getExtra()) {
  const facilitator = {
    getSupported: async () => ({ kinds: [{ x402Version: 2, scheme: 'exact', network, extra }], extensions: [], signers: {} }),
  };
  const server = new x402HTTPResourceServer(
    new x402ResourceServer(facilitator).register(network, new ExactZenonServerScheme()),
    { 'GET /paid': { accepts: { scheme: 'exact', network, payTo: PAYEE, ...offer }, resource: 'https://shop.invalid/paid' } },
  );
  await server.initialize();
  const adapter = { getHeader: () => undefined, getUrl: () => 'https://shop.invalid/paid', getAcceptHeader: () => '', getUserAgent: () => '' };
  return server.processHTTPRequest({ adapter, method: 'GET', path: '/paid' });
}

test('a payment has an id for its reply, and one on another network has none', () => {
  const header = payment => Buffer.from(JSON.stringify(payment)).toString('base64'), zenon = { ...payment, accepted: { network } };
  assert.deepEqual([paymentIdOf(header(zenon)), paymentIdOf(zenon)], [transaction, transaction]);
  assert.equal(paymentIdOf(header({ accepted: { network: 'eip155:84532' }, payload: { signature: '0x', authorization: {} } })), null);
  // Everything else is no payment that a shop has accepted. Without an id, somebody could get new goods for it each time.
  for (const other of [undefined, '', 'x', header({}), header({ accepted: {} }), header({ accepted: { network } }), header({ ...zenon, payload: { transaction: {} } }), header({ ...zenon, payload: { transaction: { hash: ['a'] } } })]) {
    assert.throws(() => paymentIdOf(other), Error, other);
  }
});

test('the seller hears of an offer that no buyer could pay', async () => {
  const price = { amount: '1', asset: 'zts1znnxxxxxxxxxxxxx9z4ulx' };
  assert.equal((await sell({ price })).response.status, 402);
  await assert.rejects(sell({ price: '$0.01' }), { code: 'exact_zenon_price_needs_amount_and_asset', message: /^The price needs an amount and an asset/ });
  await assert.rejects(sell({ price, payTo: 'z1...' }), { code: 'exact_zenon_pay_to_needs_an_address', message: /^payTo has to be the Zenon address that receives the money, not z1\.\.\.$/ });
  await assert.rejects(sell({ price, maxTimeoutSeconds: 600 }), /maxTimeoutSeconds must be between 1 and 300/);
  // A network without splits has to refuse them. Otherwise one recipient would get everything.
  await assert.rejects(sell({ price, extra: { splits: [{ payTo: PAYEE, amount: '1' }] } }), /extra contains an unexpected field/);
  await assert.rejects(sell({ price }, {}), /the facilitator names no chain for zenon:testnet/);
});
