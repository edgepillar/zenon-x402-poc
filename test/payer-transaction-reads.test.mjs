import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateApiCreditRecordedResponseBinding } from '../src/api-credit-recorded-service-result.js';
import { fundingPostPreparationInputFixture } from '../qualification/dynamic-plasma-funding-post-input.fixture.mjs';
import { files, payerRecoveryFixture, populateHistory } from '../qualification/payer-recovery.fixture.mjs';

const root = '/declared';
const resourceUrl = 'https://payer.synthetic.invalid/funding';
const policy = {
  policyVersion: 1, maxRequests: 4,
  serviceResourceUrl: 'https://payer.synthetic.invalid/service-credit/v1/execute',
};
const config = { databasePath: `${root}/payer.sqlite`, allowedRoot: root, resourceUrl, custodyPolicy: policy };
const fixture = (selection = config) => payerRecoveryFixture(selection);

const corrupt = { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT' };

const serviceKey = { grantId: 'grant.0', requestId: 'item.000' };
const boundaries = trace => trace.filter(sql => ['BEGIN', 'BEGIN IMMEDIATE', 'COMMIT', 'ROLLBACK'].includes(sql));
const custodyScans = trace => trace.filter(entry => typeof entry === 'string' && entry.startsWith('scan '));
const oneScan = [
  'scan original_service_requests', 'scan original_dispatch_intents',
  'scan original_custody_quarantines', 'scan original_response_observations',
];

test('V6 rechecks custody after advancing the epoch and closes on inconsistent readback', async () => {
  const { writer, controls, trace } = await fixture();
  const { rows } = populateHistory(config, 4, 2);
  controls.afterCommit = () => { rows.original_dispatch_intents[3].envelope += ' '; };
  assert.throws(() => writer(config), corrupt);
  assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', 'COMMIT', 'BEGIN', 'ROLLBACK']);
  assert.equal(trace.at(-1), 'close');
});

test('V6 opening requires exactly one committed epoch advance', async () => {
  for (const change of [-1, 1]) {
    const { writer, controls, trace } = await fixture();
    controls.afterCommit = () => { files.get(config.databasePath).meta.owner_epoch += change; };
    assert.throws(() => writer(config), corrupt);
    assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', 'COMMIT', 'BEGIN', 'ROLLBACK']);
    assert.equal(trace.at(-1), 'close');
  }
});

test('V6 live reads validate 100 responses once per call on both kinds of owner', async () => {
  const selected = { ...config, custodyPolicy: { ...policy, maxRequests: 100 } };
  const { writer, readOnly, trace } = await fixture(selected);
  const { expected } = populateHistory(selected, 100, 2);
  for (const open of [writer, readOnly]) {
    const owner = open(selected);
    try {
      const other = { ...serviceKey, grantId: 'grant.1' };
      for (const check of [
        () => assert.equal(owner.load().status, 'BOUND'),
        () => assert.deepEqual(owner.listOriginalRequestKeys(),
          expected.requests.map(({ grantId, requestId }) => ({ grantId, requestId }))),
        () => assert.equal(owner.getOriginalRequest(serviceKey).originalRequestJson,
          expected.requests[0].originalRequestJson),
        () => assert.equal(owner.getOriginalDispatchIntent(other).grantId, other.grantId),
        () => assert.equal(owner.getOriginalResponseObservation(other).resultCode, 'result.50'),
        () => assert.equal(owner.getOriginalResponseObservation(serviceKey).resultCode, 'result.0'),
        () => assert.equal(owner.getOriginalRequestCustodyQuarantine({ grantId: serviceKey.grantId }), null),
      ]) {
        trace.length = 0;
        check();
        assert.deepEqual(boundaries(trace), ['BEGIN', 'COMMIT']);
        assert.deepEqual(custodyScans(trace), oneScan);
        assert.deepEqual(trace.filter(value => typeof value === 'string' && value.endsWith(' lookup')), []);
      }
    } finally { owner.close(); }
  }
});

test('V6 original reads refuse changed checkpoints, owner epochs and unrelated invalid responses', async () => {
  for (const mutate of [
    rows => { rows.original_payment_checkpoint[0].envelope += ' '; },
    () => { files.get(config.databasePath).meta.owner_epoch++; },
    rows => { rows.original_response_observations.at(-1).envelope += ' '; },
  ]) {
    const { readOnly, trace } = await fixture();
    const { rows } = populateHistory(config, 4, 2);
    const owner = readOnly(config);
    try {
      assert.equal(owner.getOriginalRequest(serviceKey).grantId, serviceKey.grantId);
      mutate(rows);
      trace.length = 0;
      assert.throws(() => owner.getOriginalRequest(serviceKey), corrupt);
      assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK']);
      assert.throws(() => owner.getOriginalResponseObservation(serviceKey),
        { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_QUARANTINED' });
    } finally { owner.close(); }
  }
});

test('V6 keeps absent, retained, fenced and observed states distinct across reads', async () => {
  const { writer } = await fixture();
  const { rows } = populateHistory(config, 4, 2);
  const original = rows.original_service_requests.shift();
  const intent = rows.original_dispatch_intents.shift();
  const response = rows.original_response_observations.shift();
  const owner = writer(config);
  try {
    assert.equal(owner.getOriginalRequest(serviceKey), null);
    assert.equal(owner.getOriginalDispatchIntent(serviceKey), null);
    assert.equal(owner.getOriginalResponseObservation(serviceKey), null);
    rows.original_service_requests.unshift(original);
    assert.equal(owner.getOriginalRequest(serviceKey).grantId, serviceKey.grantId);
    assert.equal(owner.getOriginalDispatchIntent(serviceKey), null);
    rows.original_dispatch_intents.unshift(intent);
    assert.equal(owner.getOriginalDispatchIntent(serviceKey).requestId, serviceKey.requestId);
    assert.equal(owner.getOriginalResponseObservation(serviceKey), null);
    rows.original_response_observations.unshift(response);
    const observed = owner.getOriginalResponseObservation(serviceKey);
    assert.equal(observed.resultCode, 'result.0');
    assert.ok(Object.isFrozen(observed));
  } finally { owner.close(); }
});

test('V6 reads a grant quarantine without requiring a matching request or reusing another grant', async () => {
  const { writer, readOnly, trace } = await fixture();
  const { rows } = populateHistory(config, 4, 2);
  const grant = { grantId: 'grant.2' };
  const owner = writer(config);
  let latched;
  try {
    latched = owner.latchOriginalRequestCustodyQuarantine(grant);
    assert.equal(latched.status, 'CUSTODY_OUTCOME_UNKNOWN');
  } finally { owner.close(); }
  const reader = readOnly(config);
  try {
    trace.length = 0;
    assert.equal(reader.getOriginalRequestCustodyQuarantine({ grantId: 'grant.1' }), null);
    assert.deepEqual(reader.getOriginalRequestCustodyQuarantine(grant), latched);
    assert.equal(trace.includes('grant lookup'), false);
    rows.original_custody_quarantines[0].envelope += ' ';
    assert.throws(() => reader.getOriginalResponseObservation(serviceKey), corrupt);
  } finally { reader.close(); }
});

test('V6 pending keys include only the selected grant and only fenced requests without a response', async () => {
  const selected = { ...config, custodyPolicy: { ...policy, maxRequests: 100 } };
  const { writer, readOnly, trace } = await fixture(selected);
  const { rows } = populateHistory(selected, 100, 2);
  rows.original_dispatch_intents.shift();
  rows.original_response_observations.splice(50, 1);
  rows.original_response_observations.splice(0, 3);
  const grant = { grantId: 'grant.0' };
  for (const open of [writer, readOnly]) {
    const owner = open(selected);
    try {
      trace.length = 0;
      const keys = owner.listUnobservedOriginalDispatchKeys(grant);
      assert.deepEqual(keys, [{ ...grant, requestId: 'item.001' }, { ...grant, requestId: 'item.002' }]);
      assert.ok(Object.isFrozen(keys) && keys.every(Object.isFrozen));
      assert.deepEqual(custodyScans(trace), oneScan);
      assert.deepEqual(boundaries(trace), ['BEGIN', 'COMMIT']);
      assert.deepEqual(owner.listUnobservedOriginalDispatchKeys({ grantId: 'grant.1' }),
        [{ grantId: 'grant.1', requestId: 'item.000' }]);
      assert.deepEqual(owner.listUnobservedOriginalDispatchKeys({ grantId: 'grant.2' }), []);
    } finally { owner.close(); }
  }
});

test('V6 repeated custody writes validate once and keep the original outcomes', async () => {
  const { writer, trace } = await fixture();
  const { expected } = populateHistory(config, 4, 2);
  const { originalRequestJson } = expected.requests[0];
  const owner = writer(config);
  try {
    for (const [outcome, check] of [
      ['COMMIT', () => assert.equal(owner.retainOriginalRequest({
        ...serviceKey, originalRequestJson, originalBodyBase64: '', serviceResourceUrl: policy.serviceResourceUrl,
      }).originalRequestJson, originalRequestJson)],
      ['ROLLBACK', () => assert.throws(() => owner.fenceOriginalDispatchIntent(serviceKey),
        { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_DISPATCH_INTENT_EXISTS' })],
      ['COMMIT', () => assert.equal(owner.recordOriginalResponseObservation({
        ...serviceKey, responseJson: JSON.stringify({ ok: true, resultCode: 'result.0' }),
      }).resultCode, 'result.0')],
    ]) {
      trace.length = 0;
      check();
      assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', outcome]);
      assert.deepEqual(custodyScans(trace), oneScan);
    }
  } finally { owner.close(); }
});

test('V6 reads back each new row and enforces the new count on the next write', async () => {
  const { writer, readOnly, readHistory, trace } = await fixture();
  const { rows, expected } = populateHistory(config, 4, 2);
  const { grantId, requestId, originalRequestJson, resultCode } = expected.requests.at(-1);
  const key = { grantId, requestId };
  const input = { ...key, originalRequestJson, originalBodyBase64: '', serviceResourceUrl: policy.serviceResourceUrl };
  const finalRows = structuredClone(rows);
  rows.original_service_requests.pop();
  rows.original_dispatch_intents.pop();
  rows.original_response_observations.pop();
  const hooks = [];
  const owner = writer({ ...config, testHooks: { beforeCommit: name => hooks.push(name) } });
  try {
    trace.length = 0;
    assert.equal(owner.retainOriginalRequest(input).originalRequestJson, originalRequestJson);
    assert.equal(owner.fenceOriginalDispatchIntent(key).requestId, requestId);
    assert.equal(owner.recordOriginalResponseObservation({
      ...key, responseJson: JSON.stringify({ ok: true, resultCode }),
    }).resultCode, resultCode);
    assert.deepEqual(custodyScans(trace), [...oneScan, ...oneScan, ...oneScan]);
    assert.deepEqual(rows, finalRows);
    for (const table of ['original_service_requests', 'original_dispatch_intents', 'original_response_observations']) {
      const inserted = trace.indexOf('insert ' + table);
      assert.ok(inserted >= 0);
      assert.equal(trace[inserted + 1], 'snapshot lookup');
    }
    const extra = { ...input, requestId: 'extra', originalRequestJson: JSON.stringify({
      ...JSON.parse(originalRequestJson), requestId: 'extra',
    }) };
    assert.throws(() => owner.retainOriginalRequest(extra), { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CUSTODY_CAPACITY' });
    assert.equal(owner.getOriginalResponseObservation(key).resultCode, resultCode);
    assert.deepEqual(hooks, ['retainOriginalRequest', 'fenceOriginalDispatchIntent', 'recordOriginalResponseObservation']);
  } finally { owner.close(); }
  assert.deepEqual(readHistory(config), { ...expected, ownerEpoch: expected.ownerEpoch + 1 });

  // Bridge the actual V6 encoder and reader to the product output check.
  // File and database operations still go through the declared memory ports.
  const reader = readOnly(config);
  try {
    const original = reader.getOriginalRequest(key);
    const intent = reader.getOriginalDispatchIntent(key);
    const response = reader.getOriginalResponseObservation(key);
    const state = reader.load();
    const funding = Object.freeze({ revision: state.revision, fundingResourceUrl: state.resourceUrl,
      network: state.requirement.network, paymentHash: state.paymentPayload.payload.transaction.hash });
    assert.equal(validateApiCreditRecordedResponseBinding(original, funding, intent, response), undefined);
    const reordered = Object.freeze(Object.fromEntries(Object.entries(response).reverse()));
    assert.equal(validateApiCreditRecordedResponseBinding(original, funding, intent, reordered), undefined);
    const differentPayment = Object.freeze({ ...funding, paymentHash: 'f'.repeat(64) });
    assert.throws(() => validateApiCreditRecordedResponseBinding(original, differentPayment, intent, response));
    const changed = Object.freeze({ ...response, resultCode: 'changed', responseJson: '{"ok":true,"resultCode":"changed"}' });
    assert.throws(() => validateApiCreditRecordedResponseBinding(original, funding, intent, changed));
  } finally { reader.close(); }
});

test('V6 writer keeps independent checkpoint pins mandatory and recovers from a caller mismatch', async () => {
  const { writer, trace } = await fixture();
  populateHistory(config, 4, 2);
  const { expectedPins } = fundingPostPreparationInputFixture({ resourceUrl }).checkpoint();
  const mismatch = fundingPostPreparationInputFixture({ resourceUrl, bodyBase64: 'YQ==' }).checkpoint().expectedPins;
  const owner = writer(config);
  try {
    trace.length = 0;
    assert.throws(() => owner.getOriginalPaymentCheckpoint(mismatch),
      { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_ORIGINAL_PAYMENT_CHECKPOINT_MISMATCH' });
    assert.deepEqual(owner.getOriginalPaymentCheckpoint(expectedPins).binding, expectedPins.binding);
    assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK', 'BEGIN', 'COMMIT']);
    assert.equal(trace.includes('singleton lookup'), false);
    assert.equal(trace.includes('funding lookup'), false);
  } finally { owner.close(); }
});

test('V6 writer withholds results on read transaction failure and refuses further operations', async () => {
  for (const [failAt, expected] of [
    [['BEGIN'], ['BEGIN']],
    [['COMMIT'], ['BEGIN', 'COMMIT', 'ROLLBACK']],
    [['PRAGMA integrity_check', 'ROLLBACK'], ['BEGIN', 'ROLLBACK']],
  ]) {
    const { writer, controls, trace } = await fixture();
    populateHistory(config, 4, 2);
    const owner = writer(config);
    try {
      trace.length = 0;
      controls.failAt = failAt;
      assert.throws(() => owner.load(), { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_TRANSACTION_FAILED' });
      controls.failAt = [];
      assert.throws(() => owner.fenceOriginalDispatchIntent(serviceKey),
        { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_QUARANTINED' });
      assert.deepEqual(boundaries(trace), expected);
    } finally { owner.close(); }
  }
});

test('V6 keys require the full ordered snapshot including other grants and the original owner epoch', async () => {
  for (const mutate of [
    rows => { rows.original_service_requests.reverse(); },
    rows => { rows.original_response_observations[3].envelope += ' '; },
    () => { files.get(config.databasePath).meta.owner_epoch++; },
  ]) {
    const { readOnly, trace } = await fixture();
    const { rows } = populateHistory(config, 4, 2);
    const owner = readOnly(config);
    try {
      const keys = owner.listOriginalRequestKeys();
      assert.ok(Object.isFrozen(keys) && keys.every(Object.isFrozen));
      trace.length = 0;
      mutate(rows);
      assert.throws(() => owner.listOriginalRequestKeys(), corrupt);
      assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK']);
    } finally { owner.close(); }
  }
});

test('V2 through V5 keep their existing read boundaries and reject duplicate dispatches where enabled', async () => {
  const { legacy, trace } = await fixture();
  for (const [index, create] of legacy.entries()) {
    const selected = { ...config, databasePath: root + '/v' + (index + 2) + '.sqlite' };
    const owner = create(selected);
    try {
      const { rows, expected } = populateHistory(selected, 4, 2);
      delete rows.original_payment_checkpoint;
      if (index < 3) delete rows.original_response_observations;
      if (index === 0) delete rows.original_dispatch_intents;
      trace.length = 0;
      const { originalRequestJson } = expected.requests[0];
      assert.equal(owner.getOriginalRequest(serviceKey).originalRequestJson, originalRequestJson);
      if (index > 0) {
        assert.deepEqual(owner.listOriginalRequestKeys()[0], serviceKey);
        assert.equal(owner.getOriginalDispatchIntent(serviceKey).requestId, serviceKey.requestId);
      }
      assert.deepEqual(boundaries(trace), []);
      assert.equal(owner.retainOriginalRequest({
        ...serviceKey, originalRequestJson, originalBodyBase64: '', serviceResourceUrl: policy.serviceResourceUrl,
      }).originalRequestJson, originalRequestJson);
      assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', 'COMMIT']);
      if (index > 0) assert.throws(() => owner.fenceOriginalDispatchIntent(serviceKey),
        { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_DISPATCH_INTENT_EXISTS' });
    } finally { owner.close(); }
  }
});
