import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { canonicalJson } from '../src/canonical.js';
import { fundingPostPreparationInputFixture } from '../qualification/dynamic-plasma-funding-post-input.fixture.mjs';
import { checkReadOnlyPayerInspection, recordedPayerOptions } from '../qualification/api-credit-recorded-payer-readonly.fixture.mjs';
import { files, payerRecoveryFixture, populateHistory } from '../qualification/payer-recovery.fixture.mjs';

const root = '/declared';
const resourceUrl = 'https://payer.synthetic.invalid/funding';
const policy = {
  policyVersion: 1, maxRequests: 4,
  serviceResourceUrl: 'https://payer.synthetic.invalid/service-credit/v1/execute',
};
const config = { databasePath: `${root}/payer.sqlite`, allowedRoot: root, resourceUrl, custodyPolicy: policy };
const fixture = () => payerRecoveryFixture(config);

const corrupt = { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT' };

const serviceKey = { grantId: 'grant.0', requestId: 'item.000' };
const boundaries = trace => trace.filter(sql => ['BEGIN', 'BEGIN IMMEDIATE', 'COMMIT', 'ROLLBACK'].includes(sql));

const otherCheckpoint = () => fundingPostPreparationInputFixture({
  resourceUrl, bodyBase64: 'YQ==',
}).checkpoint();

function declaredFunding() {
  const data = fundingPostPreparationInputFixture({ resourceUrl });
  const { serializedCheckpoint, expectedPins } = data.checkpoint();
  const paymentSignatureHeader = JSON.parse(serializedCheckpoint).originalBytes.paymentPayload;
  return { pair: { challenge: data.input.challenge, paymentSignatureHeader }, serializedCheckpoint, expectedPins };
}

test('V6 read-only inspection preserves a prepared checkpoint across four closed readers', async () => {
  const options = recordedPayerOptions(root, config.databasePath);
  const { store, clients, trace } = await payerRecoveryFixture(options, { withClients: true, initialize: false });
  const images = [];
  function snapshot() {
    const file = files.get(config.databasePath);
    images.push(structuredClone(file));
    return images.at(-1);
  }
  await checkReadOnlyPayerInspection(options, { store, clients, snapshot });
  assert.equal(images.length, 5);
  assert.deepEqual(trace.filter(entry => Array.isArray(entry) || entry === 'close'),
    [false, true, true, true, true].flatMap(readOnly => [['open', config.databasePath, readOnly], 'close']));
});

test('every V6 read checks all eight independent checkpoint pins against the current scan', async () => {
  const { expectedPins, serializedCheckpoint } = declaredFunding();
  for (const mode of ['writer', 'readOnly']) {
    const ports = await payerRecoveryFixture(config, { countFunding: true });
    populateHistory(config, 1);
    for (const group of ['binding', 'digests']) {
      assert.equal(Object.keys(expectedPins[group]).length, 4);
      for (const field of Object.keys(expectedPins[group])) {
        const owner = ports[mode](config);
        try {
          const wrong = structuredClone(expectedPins);
          const value = wrong[group][field];
          wrong[group][field] = field === 'origin' ? 'https://other.invalid'
            : (value.startsWith('0') ? '1' : '0') + value.slice(1);
          ports.trace.length = 0;
          const { fundingCounts } = ports;
          fundingCounts.challenge = fundingCounts.payment = fundingCounts.checkpoint = 0;
          const original = owner.getOriginalPaymentCheckpoint(expectedPins);
          assert.equal(JSON.stringify(original), serializedCheckpoint);
          assert.ok([original, original.binding, original.digests, original.originalBytes].every(Object.isFrozen));
          assert.throws(() => owner.getOriginalPaymentCheckpoint(wrong),
            { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_ORIGINAL_PAYMENT_CHECKPOINT_MISMATCH' });
          assert.deepEqual(fundingCounts, { challenge: 2, payment: 2, checkpoint: 2 });
          assert.deepEqual(boundaries(ports.trace), ['BEGIN', 'COMMIT', 'BEGIN', 'ROLLBACK']);
          if (mode === 'writer') assert.deepEqual(owner.getOriginalPaymentCheckpoint(expectedPins), original);
          else assert.throws(() => owner.getOriginalPaymentCheckpoint(expectedPins),
            { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_QUARANTINED' });
        } finally { owner.close(); }
      }
    }
  }
});

test('V6 rejects checkpoint drift on first open without a previous witness', async () => {
  const { readOnly, trace } = await fixture();
  const { serializedCheckpoint } = declaredFunding();
  const c = JSON.parse(serializedCheckpoint);
  const paymentRequired = declaredFunding().pair.challenge.paymentRequired;
  paymentRequired.accepts[0].amount = '6';
  const foreign = fundingPostPreparationInputFixture({ resourceUrl, paymentRequired }).checkpoint();
  assert.equal(foreign.expectedPins.binding.paymentHash, c.binding.paymentHash);
  for (const envelope of [
    serializedCheckpoint + ' ',
    serializedCheckpoint.replace('"version":1', '"version":1,"version":1'),
    JSON.stringify({ ...c, version: 2 }),
    JSON.stringify({ ...c, authorization: 'OTHER' }),
    JSON.stringify({ ...c, unexpected: true }),
    JSON.stringify({ ...c, binding: { ...c.binding, paymentHash: 'f'.repeat(64) } }),
    JSON.stringify({ ...c, binding: { ...c.binding, origin: 'https://other.invalid' } }),
    JSON.stringify({ ...c, originalBytes: { ...c.originalBytes, requestBody: 'YQ==' } }),
    ...Object.keys(c.digests).map(key => JSON.stringify({ ...c, digests: { ...c.digests, [key]: '1'.repeat(64) } })),
    foreign.serializedCheckpoint,
  ]) {
    const { rows } = populateHistory(config, 0);
    rows.original_payment_checkpoint[0].envelope = envelope;
    trace.length = 0;
    assert.throws(() => readOnly(config), corrupt);
    assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK']);
    assert.equal(trace.at(-1), 'close');
  }
});

test('stored and caller-supplied challenges retain separate validation boundaries', async () => {
  const { store, readOnly, fundingCounts } = await payerRecoveryFixture(config, { countFunding: true });
  const { pair } = declaredFunding();
  const mismatch = structuredClone(pair);
  mismatch.challenge.paymentRequired.error = 'different challenge';
  assert.throws(() => store.captureZenonFundingPostV1PayerRecoveryPair(mismatch, resourceUrl),
    { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT' });
  const captured = store.captureZenonFundingPostV1PayerRecoveryPair(pair, resourceUrl);
  const digest = (domain, text) => 'sha256:' + createHash('sha256')
    .update('zenon-x402:payer-recovery-' + domain + '-v1\0').update(text).digest('hex');
  for (const change of ['noncanonical', 'different terms', 'different resource']) {
    const { rows } = populateHistory(config, 0);
    const row = rows.payer_recovery_state[0];
    const { checksum, ...state } = JSON.parse(row.envelope);
    assert.equal(digest('envelope', canonicalJson(state)), checksum);
    const required = structuredClone(captured.paymentRequired);
    if (change === 'different terms') required.accepts[0].amount = '6';
    if (change === 'different resource') required.resource.url += '/other';
    const text = JSON.stringify(required) + (change === 'noncanonical' ? ' ' : '');
    state.challengeHeader = Buffer.from(text).toString('base64');
    row.challenge_digest = digest('challenge', state.challengeHeader);
    row.envelope = canonicalJson({ ...state, checksum: digest('envelope', canonicalJson(state)) });
    fundingCounts.challenge = fundingCounts.payment = fundingCounts.checkpoint = 0;
    assert.throws(() => readOnly(config), corrupt);
    // Even with updated row checksums the pair must fail before the checkpoint.
    assert.deepEqual(fundingCounts, { challenge: 1, payment: Number(change === 'different terms'), checkpoint: 0 });
  }
});

test('V1 keeps the original pair and latched uncertainty through repeated attempts and restart', async () => {
  const options = { databasePath: config.databasePath, allowedRoot: root, resourceUrl };
  const { store } = await payerRecoveryFixture(options, { initialize: false });
  const { pair } = declaredFunding();
  let owner = store.createZenonFundingPayerRecoverySqliteStore(options);
  try {
    const first = owner.prepare(pair);
    owner.fenceAttempt('PREPARED');
    assert.equal(owner.finishAttempt('OUTCOME_UNKNOWN').revision, 3);
    assert.equal(owner.fenceAttempt('OUTCOME_UNKNOWN').revision, 4);
    owner.close();
    owner = store.openZenonFundingPayerRecoverySqliteStore(options);
    assert.equal(owner.recoverAfterRestart().revision, 5);
    assert.equal(owner.fenceAttempt('OUTCOME_UNKNOWN').revision, 6);
    assert.deepEqual(owner.finishAttempt('BOUND'), { ...first, revision: 7, status: 'BOUND', ambiguityLatched: true });
    owner.close();
    owner = store.openZenonFundingPayerRecoverySqliteStore(options);
    assert.deepEqual(owner.load(), { ...first, revision: 7, status: 'BOUND', ambiguityLatched: true });
  } finally { owner.close(); }
});

test('V6 reopen admits only reachable revisions, outcomes and ambiguity flags', async () => {
  const { readOnly, writer, trace } = await fixture();
  const file = files.get(config.databasePath);
  const { expectedPins } = declaredFunding();
  const states = ['PREPARED', 'ATTEMPT_FENCED', 'OUTCOME_UNKNOWN', 'BOUND', 'PAYMENT_REJECTED', 'PAYMENT_CONFLICT'];
  // List complete first-attempt and retry outcomes independently of the parser.
  const reachable = [
    [1, false, ['PREPARED']],
    [2, false, ['ATTEMPT_FENCED']],
    [3, false, ['BOUND', 'PAYMENT_REJECTED', 'PAYMENT_CONFLICT']],
    [3, true, ['OUTCOME_UNKNOWN']],
    [4, true, ['ATTEMPT_FENCED']],
    [5, true, ['OUTCOME_UNKNOWN', 'BOUND']],
    [6, true, ['ATTEMPT_FENCED']],
    [7, true, ['OUTCOME_UNKNOWN', 'BOUND']],
  ];
  for (const revision of [1, 2, 3, 4, 5, 6, 7]) {
    for (const ambiguityLatched of [false, true]) {
      for (const status of states) {
        const valid = reachable.some(([rev, flag, outcomes]) =>
          rev === revision && flag === ambiguityLatched && outcomes.includes(status));
        const state = { revision, status, ambiguityLatched };
        const { rows } = populateHistory(config, 0, 1, null, state);
        const before = structuredClone(rows);
        for (const open of [readOnly, writer]) {
          const epoch = file.meta.owner_epoch;
          trace.length = 0;
          if (valid) {
            const owner = open(config);
            try {
              const record = owner.load();
              assert.equal(record.revision, revision);
              assert.equal(record.status, status);
              assert.equal(record.ambiguityLatched, ambiguityLatched);
              assert.deepEqual(owner.getOriginalPaymentCheckpoint(expectedPins).digests, expectedPins.digests);
            } finally { owner.close(); }
          } else {
            assert.throws(() => open(config), corrupt, JSON.stringify(state));
            assert.equal(file.meta.owner_epoch, epoch);
            assert.deepEqual(boundaries(trace), [open === writer ? 'BEGIN IMMEDIATE' : 'BEGIN', 'ROLLBACK']);
          }
          assert.equal(trace.filter(entry => entry === 'close').length, 1);
          assert.deepEqual(file.rows, before);
        }
      }
    }
  }
});

test('V6 continuity follows only committed funding changes and keeps the same checkpoint on reopen', async () => {
  for (const ending of ['BOUND', 'PAYMENT_REJECTED', 'PAYMENT_CONFLICT', 'interrupted']) {
    const { writer, readOnly } = await fixture();
    const { rows } = populateHistory(config, 0);
    rows.payer_recovery_state.pop();
    rows.original_payment_checkpoint.pop();
    const funding = declaredFunding();
    let owner = writer(config);
    try {
      assert.equal(owner.load(), null);
      assert.equal(owner.recoverAfterRestart(), null);
      const prepared = owner.prepareWithOriginalPaymentCheckpoint(funding);
      assert.equal(prepared.status, 'PREPARED');
      assert.deepEqual(owner.load(), prepared);
      assert.equal(owner.fenceAttempt('PREPARED').status, 'ATTEMPT_FENCED');
      assert.equal(owner.load().revision, 2);
      if (ending === 'interrupted') {
        owner.close();
        owner = writer(config);
        assert.equal(owner.recoverAfterRestart().status, 'OUTCOME_UNKNOWN');
        assert.equal(owner.load().ambiguityLatched, true);
        assert.equal(owner.fenceAttempt('OUTCOME_UNKNOWN').revision, 4);
      }
      const terminal = owner.finishAttempt(ending === 'interrupted' ? 'BOUND' : ending);
      assert.equal(terminal.revision, ending === 'interrupted' ? 5 : 3);
      assert.equal(terminal.ambiguityLatched, ending === 'interrupted');
      assert.deepEqual(owner.load(), terminal);
      assert.deepEqual(owner.prepareWithOriginalPaymentCheckpoint(funding), terminal);
      assert.deepEqual(owner.recoverAfterRestart(), terminal);
      owner.close();
      owner = readOnly(config);
      assert.deepEqual(owner.load(), terminal);
      assert.deepEqual(owner.getOriginalPaymentCheckpoint(funding.expectedPins).digests, funding.expectedPins.digests);
      assert.deepEqual(rows.original_payment_checkpoint, [{ singleton: 1, envelope: funding.serializedCheckpoint }]);
    } finally { owner.close(); }
  }
});

test('V6 continuity keeps the prior funding state after a write rolls back', async () => {
  const { writer, trace } = await fixture();
  const { rows } = populateHistory(config, 0);
  rows.payer_recovery_state.pop();
  rows.original_payment_checkpoint.pop();
  let stop = null;
  const owner = writer({ ...config, testHooks: { beforeCommit(name) {
    if (name === stop) throw new Error('declared stop before commit');
  } } });
  try {
    const funding = declaredFunding();
    for (const [name, write] of [
      ['prepareWithOriginalPaymentCheckpoint', () => owner.prepareWithOriginalPaymentCheckpoint(funding)],
      ['fenceAttempt', () => owner.fenceAttempt('PREPARED')],
      ['finishAttempt', () => owner.finishAttempt('BOUND')],
    ]) {
      const previous = owner.load();
      stop = name;
      trace.length = 0;
      assert.throws(write, { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_TRANSACTION_FAILED' });
      assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', 'ROLLBACK']);
      assert.deepEqual(owner.load(), previous);
      stop = null;
      const committed = write();
      assert.deepEqual(owner.load(), committed);
    }
    assert.equal(owner.load().status, 'BOUND');
  } finally { owner.close(); }
});

for (const version of [1, 2, 3, 4, 5]) {
  test(`V${version} rolls back a funding write if the reported change is missing on readback`, async () => {
    const { store, legacy, controls, trace } = await payerRecoveryFixture(config, { initialize: false });
    const create = version === 1 ? store.createZenonFundingPayerRecoverySqliteStore : legacy[version - 2];
    const { pair } = declaredFunding();
    const steps = [
      ['PREPARED', owner => owner.prepare(pair)],
      ['ATTEMPT_FENCED', owner => owner.fenceAttempt('PREPARED')],
      ['OUTCOME_UNKNOWN', owner => owner.recoverAfterRestart()],
      ['ATTEMPT_FENCED', owner => owner.fenceAttempt('OUTCOME_UNKNOWN')],
      ['BOUND', owner => owner.finishAttempt('BOUND')],
    ];
    // Lose one change at a time, then run the full sequence without a fault.
    for (let cut = 0; cut <= steps.length; cut++) {
      const options = { allowedRoot: root, resourceUrl, databasePath: `${root}/payer-${cut}.sqlite` };
      if (version > 1) options.custodyPolicy = policy;
      const owner = create(options);
      try {
        for (const [status, write] of steps.slice(0, cut)) assert.equal(write(owner).status, status);
        if (cut === steps.length) {
          const result = owner.load();
          assert.equal(result.status, 'BOUND');
          assert.equal(result.revision, steps.length);
          assert.equal(result.paymentHeader, pair.paymentSignatureHeader);
          continue;
        }
        const [expected, attempt] = steps[cut];
        const rows = files.get(options.databasePath).rows;
        const before = structuredClone(rows.payer_recovery_state);
        controls.keepPriorFunding = true;
        trace.length = 0;
        assert.throws(() => attempt(owner), corrupt, expected);
        assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', 'ROLLBACK']);
        assert.deepEqual(rows.payer_recovery_state, before);
        assert.throws(() => owner.load(), { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_QUARANTINED' });
      } finally {
        controls.keepPriorFunding = false;
        owner.close();
      }
    }
  });
}

test('V6 continuity refuses a reported update if the funding readback still has the previous state', async () => {
  const { writer, controls, trace } = await fixture();
  const { rows } = populateHistory(config, 0);
  rows.payer_recovery_state.pop();
  rows.original_payment_checkpoint.pop();
  const owner = writer(config);
  try {
    owner.prepareWithOriginalPaymentCheckpoint(declaredFunding());
    owner.fenceAttempt('PREPARED');
    controls.keepPriorFunding = true;
    trace.length = 0;
    assert.throws(() => owner.finishAttempt('BOUND'), corrupt);
    assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', 'ROLLBACK']);
    assert.equal(owner.inspectFundingOriginalLifecycle().quarantined, true);
    assert.equal(rows.payer_recovery_state[0].status, 'ATTEMPT_FENCED');
  } finally { owner.close(); }
});

test('V6 continuity refuses unexpected funding on an empty connection until a fresh open', async () => {
  for (const mode of ['writer', 'readOnly']) {
    const ports = await fixture();
    const owner = ports[mode](config);
    try {
      assert.equal(owner.load(), null);
      populateHistory(config, 1);
      ports.trace.length = 0;
      assert.throws(() => owner.getOriginalRecoverySnapshotV6(serviceKey), corrupt);
      assert.deepEqual(boundaries(ports.trace), ['BEGIN', 'ROLLBACK']);
    } finally { owner.close(); }
    // The in-memory comparison is local to the closed connection.
    const fresh = ports.readOnly(config);
    try {
      const { expectedPins } = declaredFunding();
      assert.deepEqual(fresh.getOriginalPaymentCheckpoint(expectedPins).binding, expectedPins.binding);
    } finally { fresh.close(); }
  }
});

test('V6 continuity rejects an epoch change before a writer reads or inserts', async () => {
  for (const write of [false, true]) {
    const { writer, trace } = await fixture();
    const { rows, expected } = populateHistory(config, 1);
    const { originalRequestJson } = expected.requests[0];
    for (const table of [rows.original_service_requests, rows.original_dispatch_intents,
      rows.original_response_observations]) table.pop();
    const owner = writer(config);
    try {
      const epoch = files.get(config.databasePath).meta.owner_epoch;
      files.get(config.databasePath).meta.owner_epoch = epoch + (write ? 1 : -1);
      trace.length = 0;
      const operation = write ? () => owner.retainNewOriginalRequestV6({
        ...serviceKey, originalRequestJson, originalBodyBase64: '', serviceResourceUrl: policy.serviceResourceUrl,
      }) : () => owner.getOriginalSubmissionSnapshotV6(serviceKey);
      assert.throws(operation, corrupt);
      assert.deepEqual(boundaries(trace), [write ? 'BEGIN IMMEDIATE' : 'BEGIN', 'ROLLBACK']);
      assert.deepEqual(rows.original_service_requests, []);
      files.get(config.databasePath).meta.owner_epoch = epoch;
      assert.throws(() => owner.load(), { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_QUARANTINED' });
    } finally { owner.close(); }
  }
});

test('V6 continuity keeps the same original checkpoint across the opening epoch commit', async () => {
  const { writer, trace, controls } = await fixture();
  const { rows } = populateHistory(config, 1);
  controls.afterCommit = () => {
    rows.original_payment_checkpoint[0].envelope = otherCheckpoint().serializedCheckpoint;
  };
  assert.throws(() => writer(config), corrupt);
  assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', 'COMMIT', 'BEGIN', 'ROLLBACK']);
  assert.equal(trace.at(-1), 'close');
});

test('V6 continuity checks the checkpoint even if the caller supplies matching replacement pins', async () => {
  for (const mode of ['writer', 'readOnly']) {
    const ports = await fixture();
    const { rows } = populateHistory(config, 1);
    const owner = ports[mode](config);
    try {
      const next = otherCheckpoint();
      const prior = JSON.parse(rows.original_payment_checkpoint[0].envelope);
      assert.equal(prior.binding.paymentHash, next.expectedPins.binding.paymentHash);
      assert.notEqual(prior.digests.requestBody, next.expectedPins.digests.requestBody);
      rows.original_payment_checkpoint[0].envelope = next.serializedCheckpoint;
      ports.trace.length = 0;
      assert.throws(() => owner.getOriginalPaymentCheckpoint(next.expectedPins), corrupt);
      assert.deepEqual(boundaries(ports.trace), ['BEGIN', 'ROLLBACK']);
      assert.equal(owner.inspectFundingOriginalLifecycle().quarantined, true);
    } finally { owner.close(); }
  }
});

test('V6 continuity rejects coherent funding changes between complete reads of different keys', async () => {
  for (const mode of ['writer', 'readOnly']) {
    const retry = { revision: 5, ambiguityLatched: true };
    for (const change of ['later retry', 'first to retry', 'absent']) {
      const ports = await fixture();
      populateHistory(config, 2, 1, null, change === 'later retry' ? retry : undefined);
      const owner = ports[mode](config);
      try {
        assert.equal(owner.getOriginalRecoverySnapshotV6(serviceKey).responseObservation.resultCode, 'result.0');
        if (change === 'absent') files.get(config.databasePath).rows = {};
        else populateHistory(config, 2, 1, null, change === 'later retry' ? { ...retry, revision: 7 } : retry);
        ports.trace.length = 0;
        assert.throws(() => owner.getOriginalRecoverySnapshotV6({ ...serviceKey, requestId: 'item.001' }), corrupt);
        assert.deepEqual(boundaries(ports.trace), ['BEGIN', 'ROLLBACK']);
      } finally { owner.close(); }
    }
  }
});
