import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import test from 'node:test';

import {
  captureOriginalPaymentCheckpoint, encodeOriginalPaymentCheckpoint,
} from '../src/service-credit-pilot-original-payment-checkpoint.js';
import { buildFundingSpvCommitmentExpectations } from '../src/zenon/funding-spv-commitment-expectations.js';
import { computeZenonUnsignedUserSendHash } from '../src/zenon/transaction-planner.js';
import { encodeB64Json } from '../src/x402-wire.js';

const ORIGIN = 'https://provider.example';
const ZERO = '0'.repeat(64);
const PAYER = 'z1qqjnwjjpnue8xmmpanz6csze6tcmtzzdtfsww7';
const PAYEE = 'z1qzal6c5s9rjnnxd2z7dvdhjxpmmj4fmw56a0mz';
const TOKEN = 'zts1znnxxxxxxxxxxxxx9z4ulx';
const REJECTED = { name: 'TypeError', message: 'funding_spv_commitment_expectations_rejected' };

function fixture(mutate = () => {}) {
  const chainProfile = { version: 1, chainIdentifier: '7', genesisMomentumHash: 'a'.repeat(64) };
  const requirement = {
    scheme: 'exact', network: 'zenon:testnet', asset: TOKEN, amount: '17', payTo: PAYEE,
    maxTimeoutSeconds: 30,
    extra: {
      poc: true, settlement: 'account-block', paymentFlow: 'upfront', zenonChain: chainProfile,
    },
  };
  const resource = { url: ORIGIN + '/funding' };
  const intentDigest = 'b'.repeat(64);
  const unsigned = {
    version: 1, chainIdentifier: 7, blockType: 2, hash: ZERO, previousHash: 'c'.repeat(64), height: 5,
    momentumAcknowledged: { height: 19, hash: 'd'.repeat(64) },
    address: PAYER, toAddress: PAYEE, amount: '17', tokenStandard: TOKEN, fromBlockHash: ZERO,
    data: Buffer.from(intentDigest, 'hex').toString('base64'), fusedPlasma: 7, difficulty: 0,
    nonce: '0000000000000000', publicKey: '', signature: '',
  };
  const transaction = {
    ...unsigned, hash: computeZenonUnsignedUserSendHash(unsigned),
    // Placeholder bytes only. No key or signature is generated or verified.
    signature: Buffer.alloc(64, 17).toString('base64'),
  };
  const payload = { x402Version: 2, resource, accepted: requirement, payload: { transaction, intentDigest } };
  const challenge = { x402Version: 2, resource: { ...resource }, accepts: [structuredClone(requirement)] };
  const binding = { requestId: 'synthetic', paymentHash: transaction.hash, origin: ORIGIN, contextId: 'original' };
  const originalBytes = { requestBody: '', context: 'eA==' };
  const selection = {
    chainProfile: { ...chainProfile }, contextFingerprint: 'e'.repeat(64),
    verificationTip: { hash: 'f'.repeat(64), height: 24 }, commitmentMomentumHeight: 21,
    allowedTrustAssumptions: [
      'TRUST_CONFIGURED_ANCHOR', 'TRUST_PERSISTED_STATE', 'TRUST_RETAINED_WINDOW_DEPTH',
    ],
  };
  mutate({ payload, transaction, challenge, binding, originalBytes, selection });
  originalBytes.paymentPayload ??= encodeB64Json(payload);
  originalBytes.paymentRequirements ??= encodeB64Json(challenge);
  const { checkpoint, pins } = captureOriginalPaymentCheckpoint({ binding, originalBytes });
  return { serializedCheckpoint: encodeOriginalPaymentCheckpoint(checkpoint), expectedPins: pins, selection };
}

test('produces the complete single-commitment expectations from the retained funding original', () => {
  const input = fixture();
  const result = buildFundingSpvCommitmentExpectations(input);
  const expected = {
    schema_version: 1,
    command: 'verify-commitment',
    context_fingerprint: 'e'.repeat(64),
    verification_tip: { hash: 'f'.repeat(64), height: 24 },
    targets: [{
      scope: 'commitment',
      index: 0,
      momentum_height: 21,
      account_header: {
        address: '0025374a419f32736f61ecc5ac4059d2f1b5884d',
        height: 5,
        hash: input.expectedPins.binding.paymentHash,
      },
    }],
    required_guarantees: ['CONTENT_INCLUSION'],
    allowed_trust_assumptions: [
      'TRUST_CONFIGURED_ANCHOR', 'TRUST_PERSISTED_STATE', 'TRUST_RETAINED_WINDOW_DEPTH',
    ],
  };
  assert.deepEqual(JSON.parse(JSON.stringify(result)), expected);
  assert.throws(() => { result.targets[0].account_header.height = 6; }, TypeError);
  assert.throws(() => { result.verification_tip.height = 99; }, TypeError);
  input.selection.verificationTip.height = 50;
  input.selection.allowedTrustAssumptions.pop();
  assert.deepEqual(result, expected);
});

test('independent pins refuse a substitute checkpoint and extra report data', () => {
  const input = fixture();
  const replacement = fixture(({ binding }) => { binding.requestId = 'replacement'; });
  assert.throws(() => buildFundingSpvCommitmentExpectations({
    ...input, serializedCheckpoint: replacement.serializedCheckpoint,
  }), REJECTED);
  assert.throws(() => buildFundingSpvCommitmentExpectations({
    ...input, report: { outcome: 'ACCEPT' },
  }), REJECTED);
});

const wrongOriginals = {
  'different checkpoint hash': ({ binding }) => { binding.paymentHash = '1'.repeat(64); },
  'different account height for the same hash': ({ transaction }) => { transaction.height++; },
  'different sender for the same hash': ({ transaction }) => { transaction.address = PAYEE; },
  'different chain identifier': ({ transaction }) => { transaction.chainIdentifier++; },
  'different payee': ({ transaction }) => { transaction.toAddress = PAYER; },
  'different amount': ({ transaction }) => { transaction.amount = '18'; },
  'different intent bytes': ({ transaction }) => { transaction.data = 'eA=='; },
  'unsigned block': ({ transaction }) => { transaction.signature = ''; },
  'different challenge requirement': ({ challenge }) => { challenge.accepts[0].amount = '18'; },
  'different challenge resource': ({ challenge }) => { challenge.resource.url = ORIGIN + '/paid'; },
  'nonempty request body': ({ originalBytes }) => { originalBytes.requestBody = 'eA=='; },
  'noncanonical payment header': ({ payload, originalBytes }) => {
    originalBytes.paymentPayload = Buffer.from(JSON.stringify(payload, null, 2)).toString('base64');
  },
};

for (const [name, change] of Object.entries(wrongOriginals)) {
  test('refuses ' + name + ' even when the changed bytes have new pins', () => {
    assert.throws(() => buildFundingSpvCommitmentExpectations(fixture(change)), REJECTED);
  });
}

const wrongSelections = {
  'genesis mismatch': selected => { selected.chainProfile.genesisMomentumHash = '1'.repeat(64); },
  'chain mismatch': selected => { selected.chainProfile.chainIdentifier = '8'; },
  'missing context pin': selected => { delete selected.contextFingerprint; },
  'zero verification tip hash': selected => { selected.verificationTip.hash = ZERO; },
  'unsafe JSON integer tip': selected => { selected.verificationTip.height = Number.MAX_SAFE_INTEGER + 1; },
  'commitment after the tip': selected => { selected.commitmentMomentumHeight = 25; },
  'commitment at the acknowledged Momentum': selected => { selected.commitmentMomentumHeight = 19; },
  'missing persisted-state trust': selected => { selected.allowedTrustAssumptions.splice(1, 1); },
  'duplicate trust assumption': selected => { selected.allowedTrustAssumptions.push('TRUST_CONFIGURED_ANCHOR'); },
  'unknown trust assumption': selected => { selected.allowedTrustAssumptions.push('TRUST_ALL'); },
};

for (const [name, change] of Object.entries(wrongSelections)) {
  test('refuses ' + name, () => {
    assert.throws(() => buildFundingSpvCommitmentExpectations(fixture(({ selection }) => change(selection))),
      REJECTED);
  });
}

test('rejects proxies and accessors without running hooks', () => {
  const input = fixture();
  let invoked = 0;
  const binding = new Proxy(input.expectedPins.binding, { ownKeys() { invoked++; return []; } });
  assert.throws(() => buildFundingSpvCommitmentExpectations({
    ...input, expectedPins: { ...input.expectedPins, binding },
  }), REJECTED);
  Object.defineProperty(input.selection.allowedTrustAssumptions, '0', {
    enumerable: true,
    get() { invoked++; return 'TRUST_CONFIGURED_ANCHOR'; },
  });
  assert.throws(() => buildFundingSpvCommitmentExpectations(input), REJECTED);
  assert.equal(invoked, 0);
});
