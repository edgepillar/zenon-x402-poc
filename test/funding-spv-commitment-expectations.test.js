import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import test from 'node:test';

import { runFundingSpvLocalCommand } from '../qualification/funding-spv-local-observer-cli.mjs';
import { paymentIntentDigest } from '../src/canonical.js';
import {
  captureOriginalPaymentCheckpoint, encodeOriginalPaymentCheckpoint,
} from '../src/service-credit-pilot-original-payment-checkpoint.js';
import {
  buildFundingSpvCommitmentExpectations, observeFundingSpvCommitment,
} from '../src/zenon/funding-spv-commitment-expectations.js';
import { assertFundingSpvGenesisAnchor, buildFundingSpvLocalInvocation } from '../src/zenon/funding-spv-local-observer.js';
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
  const challenge = { x402Version: 2, resource: { ...resource }, accepts: [structuredClone(requirement)] };
  const intentDigest = paymentIntentDigest(challenge, requirement);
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
  'matching challenge and payload terms that differ from the funding intent': ({ payload, challenge }) => {
    payload.accepted.maxTimeoutSeconds = 31;
    challenge.accepts[0].maxTimeoutSeconds = 31;
  },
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

const OBSERVATION_REJECTED = { name: 'TypeError', message: 'funding_spv_commitment_observation_rejected' };

function matchedCapture() {
  const child = { exit_code: 0, elapsed_ns: 30, stdout_bytes: 201, stderr_bytes: 0 };
  const consumerResult = '{"schema_version":1,"status":"matched","category":null,"checked_targets":1}\n';
  const summary = {
    schema_version: 1, status: 'matched', category: null, checked_targets: 1, elapsed_ns: 100,
    verifier: child, consumer: { ...child, stdout_bytes: Buffer.byteLength(consumerResult) },
  };
  return { exitCode: 0, signal: null, stdoutComplete: true, stderrComplete: true, stdout: JSON.stringify(summary) + '\n' };
}

test('observes the independently selected original through one owned local invocation', async () => {
  const input = fixture();
  const expected = buildFundingSpvCommitmentExpectations(input);
  let calls = 0;
  const observed = await observeFundingSpvCommitment(input, async selection => {
    calls++;
    assert.equal(Object.isFrozen(selection), true);
    assert.deepEqual(selection, {
      mode: 'LOCAL_RETAINED_ONLY', command: 'verify-commitment',
      contextFingerprint: expected.context_fingerprint, expectationsJson: JSON.stringify(expected) + '\n',
    });
    input.selection.verificationTip.height++;
    return matchedCapture();
  });
  assert.equal(calls, 1);
  assert.deepEqual(observed, {
    status: 'CONTENT_INCLUSION_OBSERVED',
    contextFingerprint: expected.context_fingerprint,
    verificationTip: expected.verification_tip,
    target: expected.targets[0],
    authority: 'NONE',
  });
  assert.equal(Object.isFrozen(observed.target.account_header), true);
});

test('refuses a different original before entering the observer owner', async () => {
  const input = fixture();
  const substitute = fixture(({ binding }) => { binding.requestId = 'different'; });
  let calls = 0;
  await assert.rejects(observeFundingSpvCommitment({
    ...input, serializedCheckpoint: substitute.serializedCheckpoint,
  }, () => { calls++; return matchedCapture(); }), REJECTED);
  assert.equal(calls, 0);
});

test('refuses process-owner failure without exposing its diagnostics', async () => {
  await assert.rejects(observeFundingSpvCommitment(fixture(), async () => {
    throw new Error('private diagnostic');
  }), OBSERVATION_REJECTED);
});

function editSummary(capture, change) {
  const summary = JSON.parse(capture.stdout);
  change(summary);
  capture.stdout = JSON.stringify(summary) + '\n';
}

const incompleteObservations = {
  'nonzero observer exit': capture => { capture.exitCode = 2; },
  'signal termination': capture => { capture.signal = 'SIGTERM'; },
  'incomplete stdout': capture => { capture.stdoutComplete = false; },
  'incomplete stderr': capture => { capture.stderrComplete = false; },
  'missing newline': capture => { capture.stdout = capture.stdout.trimEnd(); },
  'oversized output': capture => { capture.stdout = ' '.repeat(1025); },
  'duplicate summary key': capture => { capture.stdout = capture.stdout.replace('{', '{"status":"matched",'); },
  'refused target': capture => editSummary(capture, result => {
    result.status = 'not_matched'; result.category = 'target_mismatch'; result.checked_targets = 0;
  }),
  'multiple targets': capture => editSummary(capture, result => { result.checked_targets = 2; }),
  'collector result from an RPC invocation': capture => editSummary(capture, result => { result.collector = result.verifier; }),
  'failed verifier': capture => editSummary(capture, result => { result.verifier.exit_code = 2; }),
  'missing consumer completion': capture => editSummary(capture, result => { result.consumer.exit_code = null; }),
  'incomplete verifier output': capture => editSummary(capture, result => { result.verifier.incomplete_output = {}; }),
  'unexpected consumer byte count': capture => editSummary(capture, result => { result.consumer.stdout_bytes--; }),
};

for (const [name, change] of Object.entries(incompleteObservations)) {
  test('does not record inclusion after ' + name, async () => {
    const capture = matchedCapture();
    change(capture);
    await assert.rejects(observeFundingSpvCommitment(fixture(), () => capture), OBSERVATION_REJECTED);
  });
}

const LOCAL_REJECTED = { name: 'TypeError', message: 'funding_spv_local_observer_rejected' };
const SCRATCH = '/managed scratch';
const CONTEXT = 'e'.repeat(64);

function localConfiguration() {
  return {
    observer: { path: '/reviewed/bin/observe-block', sha256: 'a'.repeat(64) },
    verifier: { path: '/reviewed/bin/zenon-spv', sha256: 'b'.repeat(64) },
    consumer: { path: '/reviewed/bin/consume-query-report', sha256: 'c'.repeat(64) },
    genesisConfig: '/reviewed/genesis.json',
    protocolProfile: '/reviewed/protocol.json',
    schedule: '/reviewed/schedule.json',
    state: '/reviewed/state.json',
    bundle: '/reviewed/proof.json',
    window: 'low',
    retainHeaders: 256,
    childTimeoutMs: 25_000,
  };
}

test('the preparation command returns exactly the private bytes the observer expects', async () => {
  const input = fixture();
  const json = Buffer.from(JSON.stringify(input) + '\n');
  const output = await runFundingSpvLocalCommand(
    ['--prepare-expectations'], [json.subarray(0, 100), json.subarray(100)],
    () => assert.fail('preparation must not launch an observer'),
  );
  assert.equal(output, JSON.stringify(buildFundingSpvCommitmentExpectations(input)) + '\n');
});

test('the observation command binds the input to the observer and reports only inclusion status', async () => {
  const input = fixture();
  const configuration = localConfiguration();
  const json = Buffer.from(JSON.stringify({ input, configuration }) + '\n');
  let calls = 0;
  const output = await runFundingSpvLocalCommand(['--observe'], [json], (actual, config) => {
    assert.deepEqual(actual, input);
    assert.deepEqual(config, configuration);
    return observeFundingSpvCommitment(actual, () => {
      calls++;
      return matchedCapture();
    });
  });
  assert.equal(calls, 1);
  assert.equal(output, '{"version":1,"status":"CONTENT_INCLUSION_OBSERVED","authority":"NONE"}\n');
  await assert.rejects(runFundingSpvLocalCommand(['--observe'], [json], () => ({
    status: 'CONTENT_INCLUSION_OBSERVED', authority: 'FUNDING',
  })), /FUNDING_SPV_LOCAL_OBSERVATION_UNKNOWN/);
});

test('the observation command refuses malformed input before calling the process owner', async () => {
  const json = JSON.stringify({ input: fixture(), configuration: localConfiguration() });
  for (const payload of [
    Buffer.from(json),
    Buffer.from('{"input":null,' + json.slice(1) + '\n'),
    Buffer.from(JSON.stringify({ ...JSON.parse(json), capture: matchedCapture() }) + '\n'),
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(json + '\n')]),
    Buffer.from([0xff]),
    Buffer.alloc(256 * 1024 + 1, 0x20),
  ]) {
    await assert.rejects(runFundingSpvLocalCommand(['--observe'], [payload],
      () => assert.fail('malformed input must not reach the observer')),
    error => error.code !== 'ERR_ASSERTION');
  }
});

test('an unspecified observation command refuses before reading stdin', async () => {
  const stdin = {
    [Symbol.asyncIterator]() { assert.fail('an invalid command must not read stdin'); },
  };
  await assert.rejects(runFundingSpvLocalCommand(['--observe', '--extra'], stdin),
    /FUNDING_SPV_LOCAL_OBSERVATION_UNKNOWN/);
});

test('builds the fixed local command using the staged funding expectations and independent context', () => {
  const input = localConfiguration();
  const result = buildFundingSpvLocalInvocation(input, SCRATCH, CONTEXT);
  assert.deepEqual(result, {
    executable: input.observer.path,
    observerSha256: input.observer.sha256,
    genesisConfigPath: input.genesisConfig,
    expectationsPath: SCRATCH + '/funding-spv-expectations.json',
    timeoutMs: 53_000,
    argv: [
      '--verifier', input.verifier.path, '--verifier-sha256', input.verifier.sha256,
      '--consumer', input.consumer.path, '--consumer-sha256', input.consumer.sha256,
      '--command', 'verify-commitment',
      '--genesis-config', input.genesisConfig, '--protocol-profile', input.protocolProfile,
      '--schedule', input.schedule, '--state', input.state, '--bundle', input.bundle,
      '--expectations', SCRATCH + '/funding-spv-expectations.json', '--private-dir', SCRATCH,
      '--expect-context', CONTEXT, '--window', 'low', '--retain-headers', '256', '--timeout', '25000ms',
    ],
  });
  assert.equal(Object.isFrozen(result.argv), true);
});

test('matches the verifier genesis anchor to the retained funding chain', () => {
  const { chainProfile } = fixture().selection;
  const anchor = { height: 1, header_hash: chainProfile.genesisMomentumHash, chain_id: 7 };
  assert.doesNotThrow(() => assertFundingSpvGenesisAnchor(JSON.stringify(anchor, null, 2) + '\n', chainProfile));
  const hexAlias = { ...anchor, header_hash: '0x' + anchor.header_hash.toUpperCase() };
  assert.doesNotThrow(() => assertFundingSpvGenesisAnchor(JSON.stringify(hexAlias), chainProfile));

  for (const drift of [{ chain_id: 8 }, { height: 2 }, { header_hash: CONTEXT }, { network: 'different' }]) {
    assert.throws(() => assertFundingSpvGenesisAnchor(JSON.stringify({ ...anchor, ...drift }), chainProfile),
      LOCAL_REJECTED);
  }

  const raw = JSON.stringify(anchor);
  for (const invalid of [
    raw.replace('{"height":1', '{"height":1,"height":1'),
    raw.replace('"chain_id":7', '"chain_id":7e0'),
    raw.replace('"height":1', '"height":1.0000000000000001'),
    raw.replace('"chain_id":7', '"chain_id":"7"'),
    raw + ' '.repeat(16 * 1024),
  ]) {
    assert.throws(() => assertFundingSpvGenesisAnchor(invalid, chainProfile), LOCAL_REJECTED);
  }
});

const refusedLocalConfigurations = {
  'RPC override': input => { input.rpc = 'https://unselected.example'; },
  'command override': input => { input.command = 'verify-segment'; },
  'expectations override': input => { input.expectations = '/other.json'; },
  'relative binary path': input => { input.observer.path = './observe-block'; },
  'noncanonical bundle path': input => { input.bundle = '/reviewed/../proof.json'; },
  'invalid verifier digest': input => { input.verifier.sha256 = 'A'.repeat(64); },
  'unsupported window': input => { input.window = 'auto'; },
  'unbounded retention': input => { input.retainHeaders = 4097; },
  'unbounded timeout': input => { input.childTimeoutMs = 60_001; },
};

for (const [name, change] of Object.entries(refusedLocalConfigurations)) {
  test('refuses local observer configuration with ' + name, () => {
    const input = localConfiguration();
    change(input);
    assert.throws(() => buildFundingSpvLocalInvocation(input, SCRATCH, CONTEXT), LOCAL_REJECTED);
  });
}

test('requires the independent context and an absolute managed scratch path', () => {
  const input = localConfiguration();
  assert.throws(() => buildFundingSpvLocalInvocation(input, SCRATCH, undefined), LOCAL_REJECTED);
  assert.throws(() => buildFundingSpvLocalInvocation(input, './scratch', CONTEXT), LOCAL_REJECTED);
});
