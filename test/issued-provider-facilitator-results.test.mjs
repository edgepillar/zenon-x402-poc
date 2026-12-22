// The issued provider translates the results of its Zenon facilitator for the
// official x402 core. These tests pass each translation to the core's own check.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  projectFacilitatorSettlement, projectFacilitatorVerification,
} from '../src/issued-provider-native-funding-roles.js';
import { normalizeSelectedSettlementCallbackResult } from '../src/x402-selected-settlement-context.js';

const network = 'zenon:testnet', transaction = 'a'.repeat(64), payer = 'z1payer';
const original = {
  payloadJson: '{}', requirementsJson: '{}', challengeJson: '{}', paymentHash: transaction, network,
};
// The facilitator hides a "then" in every result, so that no promise adopts it.
const hidden = result => Object.defineProperty(result, 'then', { value: undefined });
const settle = result => normalizeSelectedSettlementCallbackResult(projectFacilitatorSettlement(hidden({
  success: false, network, transaction, payer, authorizationKey: 'b'.repeat(64), deliveryState: 'NONE', ...result,
})), original);

test('verification results keep only the fields that the official core accepts', () => {
  assert.deepEqual(projectFacilitatorVerification(hidden({ isValid: true, payer })), { isValid: true, payer });
  assert.deepEqual(projectFacilitatorVerification(hidden({ isValid: false, invalidReason: 'stale_height', payer: '' })),
    { isValid: false, invalidReason: 'stale_height' });
});

test('a failure of the node or an unknown error does not refuse the payment', () => {
  for (const invalidReason of [
    'node_connection_unavailable', 'node_not_synchronized', 'live_rpc_read_timeout', 'live_runtime_poisoned_restart_required',
    'operator_trusted_chain_observation_unavailable', 'payer_balance_lookup_failed', 'ECONNRESET',
  ]) assert.throws(() => projectFacilitatorVerification(hidden({ isValid: false, invalidReason, payer: '' })), TypeError);
});

test('a settled payment succeeds with exactly the four receipt fields', () => {
  const { disposition, publicationStatus, responseJson } = settle({ success: true, state: 'MOMENTUM_INCLUDED' });
  assert.deepEqual([disposition, publicationStatus], ['SUCCEEDED', 'ACKNOWLEDGED']);
  assert.deepEqual(JSON.parse(responseJson), { success: true, payer, transaction, network });
});

for (const [name, result, expected] of [
  ['a published payment without a momentum stays pending',
    { state: 'SUBMISSION_ACKNOWLEDGED', errorReason: 'momentum_inclusion_timeout' }, ['PENDING', 'ACKNOWLEDGED']],
  ['an included payment with too few confirmations stays pending',
    { state: 'MOMENTUM_INCLUDED', errorReason: 'momentum_confirmation_threshold_pending' }, ['PENDING', 'ACKNOWLEDGED']],
  ['an uncertain publication never counts as failed',
    { state: 'SUBMISSION_OUTCOME_UNKNOWN', errorReason: 'submission_outcome_unknown' }, ['UNKNOWN', 'UNKNOWN']],
  ['an abandoned reconciliation never counts as failed',
    { state: 'SUBMISSION_ACKNOWLEDGED', errorReason: 'payment_reconciliation_terminal' }, ['UNKNOWN', 'UNKNOWN']],
  ['a payment that stopped before its publication failed',
    { state: 'VALIDATED', errorReason: 'payer_balance_lookup_failed' }, ['FAILED', 'NOT_ESTABLISHED']],
  ['a payment that failed validation was never published',
    { state: 'VALIDATION_FAILED', errorReason: 'invalid_payment', transaction: '', payer: '' }, ['FAILED', 'NOT_ESTABLISHED']],
]) {
  test(name, () => {
    const { disposition, publicationStatus, responseJson } = settle(result);
    assert.deepEqual([disposition, publicationStatus], expected);
    assert.equal(JSON.parse(responseJson).success, false);
  });
}
