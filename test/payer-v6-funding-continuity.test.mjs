import assert from 'node:assert/strict';
import { test } from 'node:test';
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
    for (const change of ['revision', 'ambiguity', 'absent']) {
      const ports = await fixture();
      populateHistory(config, 2);
      const owner = ports[mode](config);
      try {
        assert.equal(owner.getOriginalRecoverySnapshotV6(serviceKey).responseObservation.resultCode, 'result.0');
        if (change === 'absent') files.get(config.databasePath).rows = {};
        else populateHistory(config, 2, 1, null, change === 'revision' ? { revision: 5 } : { ambiguityLatched: true });
        ports.trace.length = 0;
        assert.throws(() => owner.getOriginalRecoverySnapshotV6({ ...serviceKey, requestId: 'item.001' }), corrupt);
        assert.deepEqual(boundaries(ports.trace), ['BEGIN', 'ROLLBACK']);
      } finally { owner.close(); }
    }
  }
});
