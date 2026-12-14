import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createServiceCreditCustodiedHistoryOwnerV6, createServiceCreditCustodiedPairedHistoryOwnerV6,
  createServiceCreditCustodiedRequestOwnerV6,
} from '../src/service-credit-custodied-request-owner.js';
import {
  createServiceCreditCustodiedHistoryClientV6, createServiceCreditCustodiedHttpClientV5,
  createServiceCreditCustodiedHttpClientV6,
} from '../src/service-credit-custodied-http-client.js';
import {
  createApiCreditRecordedServiceResultApplication, validateApiCreditRecordedResponseBinding,
} from '../src/api-credit-recorded-service-result.js';
import { fundingPostPreparationInputFixture } from '../qualification/dynamic-plasma-funding-post-input.fixture.mjs';
import { files, payerRecoveryFixture, populateHistory } from '../qualification/payer-recovery.fixture.mjs';

const root = '/declared';
const resourceUrl = 'https://payer.synthetic.invalid/funding';
const policy = {
  policyVersion: 1, maxRequests: 4,
  serviceResourceUrl: 'https://payer.synthetic.invalid/service-credit/v1/execute',
};
const config = { databasePath: `${root}/payer.sqlite`, allowedRoot: root, resourceUrl, custodyPolicy: policy };
const fixture = (selection = config) => payerRecoveryFixture(selection, { withClients: true });

const corrupt = { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT' };

const serviceKey = { grantId: 'grant.0', requestId: 'item.000' };
const boundaries = trace => trace.filter(sql => ['BEGIN', 'BEGIN IMMEDIATE', 'COMMIT', 'ROLLBACK'].includes(sql));
const custodyScans = trace => trace.filter(entry => typeof entry === 'string' && entry.startsWith('scan '));
const pointReads = trace => trace.filter(entry =>
  entry === 'snapshot lookup' || entry === 'live lookup' || entry === 'grant lookup');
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

test('V6 live reads scan all four tables once per call on both kinds of owner with 100 responses', async () => {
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

test('V6 frames each custody row once and detects moving text across funding fields', async () => {
  for (const stopped of [false, true]) {
    const { writer, readOnly, rowUpdates, trace } = await payerRecoveryFixture(config, { countDigests: true });
    const { rows } = populateHistory(config, 4, 2);
    const initial = writer(config);
    try { initial.latchOriginalRequestCustodyQuarantine({ grantId: 'grant.2' }); }
    finally { initial.close(); }
    const owner = stopped ? readOnly(config) : writer(config);
    try {
      rowUpdates.writer = rowUpdates.stopped = 0;
      assert.equal(owner.getOriginalResponseObservation(serviceKey).resultCode, 'result.0');
      // Four triples. Only stopped readers include the quarantine in their table digest.
      assert.deepEqual(rowUpdates, stopped ? { writer: 0, stopped: 13 } : { writer: 12, stopped: 0 });
      const other = rows.original_service_requests.at(-1);
      const joined = other.network + other.service_resource_url;
      other.network += other.service_resource_url[0];
      other.service_resource_url = other.service_resource_url.slice(1);
      assert.equal(other.network + other.service_resource_url, joined);
      trace.length = 0;
      assert.throws(() => owner.getOriginalResponseObservation(serviceKey), corrupt);
      assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK']);
      assert.throws(() => owner.load(), { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_QUARANTINED' });
    } finally { owner.close(); }
  }
});

test('V6 stopped reads bind unselected columns, field boundaries and row order even on a miss', async () => {
  for (const mutate of [
    rows => { rows.original_service_requests.at(-1).funding_singleton = '1'; },
    rows => { rows.original_service_requests.at(-1).payment_hash = '0'.repeat(64); },
    rows => { rows.original_service_requests.at(-1).network += 'x'; },
    rows => { rows.original_service_requests.at(-1).service_resource_url += '/'; },
    rows => { rows.original_service_requests.at(-1).envelope += ' '; },
    rows => {
      const row = rows.original_dispatch_intents.at(-1);
      row.grant_id += row.request_id[0];
      row.request_id = row.request_id.slice(1);
    },
    rows => { rows.original_dispatch_intents.at(-1).envelope += ' '; },
    rows => { rows.original_response_observations.at(-1).request_id = 'item.009'; },
    rows => { rows.original_response_observations.pop(); },
    rows => { rows.original_response_observations.reverse(); },
  ]) {
    const { readOnly, trace } = await fixture();
    const { rows } = populateHistory(config, 4, 2);
    const reader = readOnly(config);
    try {
      const absent = { ...serviceKey, requestId: 'missing' };
      assert.equal(reader.getOriginalRecoverySnapshotV6(absent).original, null);
      mutate(rows);
      trace.length = 0;
      assert.throws(() => reader.getOriginalRecoverySnapshotV6(absent), corrupt);
      assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK']);
      assert.throws(() => reader.load(), { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_QUARANTINED' });
    } finally { reader.close(); }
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

function clientOptions(selection, grantId = serviceKey.grantId) {
  const { databasePath, allowedRoot, resourceUrl, custodyPolicy } = selection;
  return {
    databasePath, allowedRoot, fundingResourceUrl: resourceUrl, custodyPolicy, selectedGrantId: grantId,
    deadlineMs: 1000, requestImpl() { assert.fail('recovery must not dispatch'); },
  };
}

test('V6 requires the linked snapshot method before any read on a V5 store', async () => {
  const calls = [];
  const unexpected = () => { calls.push('unexpected'); assert.fail('unexpected store or transport call'); };
  const store = {
    load() { calls.push('load'); return null; },
    getOriginalRequest: unexpected, retainOriginalRequest: unexpected,
    fenceOriginalDispatchIntent: unexpected, getOriginalDispatchIntent: unexpected,
    getOriginalResponseObservation: unexpected, recordOriginalResponseObservation: unexpected,
    latchOriginalRequestCustodyQuarantine: unexpected,
    listUnobservedOriginalDispatchKeys() { calls.push('pending'); return Object.freeze([]); },
    getOriginalRequestCustodyQuarantine() { calls.push('quarantine'); return null; },
  };
  const options = {
    store, fundingResourceUrl: resourceUrl, custodyPolicy: policy, selectedGrantId: serviceKey.grantId,
    deadlineMs: 1000, requestImpl: unexpected,
  };
  assert.throws(() => createServiceCreditCustodiedHttpClientV6(options),
    { code: 'SERVICE_CREDIT_CUSTODIED_HTTP_CLIENT_INVALID_CONFIGURATION' });
  assert.deepEqual(calls, []);
  const legacy = createServiceCreditCustodiedHttpClientV5(options);
  try { assert.deepEqual(calls, ['pending', 'quarantine', 'load', 'pending', 'load']); }
  finally { await legacy.close(); }
});

test('V6 owned clients bind one linked result to independent funding reads after 100 requests', async () => {
  const selected = { ...config, custodyPolicy: { ...policy, maxRequests: 100 } };
  const { clients, trace } = await fixture(selected);
  const { expected } = populateHistory(selected, 100, 2);
  for (const open of [clients.openServiceCreditCustodiedSqliteHttpClientV6,
    clients.openServiceCreditCustodiedSqliteHistoryV6, clients.openServiceCreditCustodiedSqlitePairedHistoryV6]) {
    const paired = open === clients.openServiceCreditCustodiedSqlitePairedHistoryV6;
    const client = open(clientOptions(selected));
    if (paired) assert.equal('submitOriginal' in client, false);
    try {
      const before = client.snapshot().client.owner.counts;
      assert.throws(() => client.readOriginalRecoveryState({ ...serviceKey, grantId: 'grant.1' }),
        { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_FOREIGN_GRANT' });
      assert.deepEqual(client.snapshot().client.owner.counts, before);
      for (const [index, requestId] of [[0, 'item.000'], [49, 'item.049'], [0, 'item.000'], [null, 'missing']]) {
        trace.length = 0;
        const state = client.readOriginalRecoveryState({ ...serviceKey, requestId });
        if (index === null) assert.equal(state, null);
        else {
          assert.equal(state.original.originalRequestJson, expected.requests[index].originalRequestJson);
          assert.equal(state.responseObservation.resultCode, expected.requests[index].resultCode);
          assert.equal(state.authority, 'NONE');
          assert.deepEqual(Object.values(state.uncertainty), [false, false, false, false]);
          validateApiCreditRecordedResponseBinding(state.original, state.funding, state.dispatchIntent,
            state.responseObservation);
        }
        const reads = paired ? 2 : 3;
        assert.deepEqual(boundaries(trace), Array(reads).fill(['BEGIN', 'COMMIT']).flat());
        assert.deepEqual(custodyScans(trace), Array(reads).fill(oneScan).flat());
        if (paired && state) {
          assert.deepEqual(Object.keys(state.funding).sort(),
            ['ambiguityLatched', 'fundingResourceUrl', 'network', 'paymentHash', 'revision', 'status']);
          assert.equal('current' in state, false);
        }
      }
      const { counts } = client.snapshot().client.owner;
      assert.equal(counts.recoverySnapshotReads - before.recoverySnapshotReads, 4);
      assert.equal(counts.loadReads - before.loadReads, paired ? 4 : 8);
      assert.equal(counts.dispatchCalls, 0);
      assert.equal(counts.retainCalls + counts.intentWrites + counts.responseWrites + counts.quarantineWrites, 0);
    } finally { await client.close(); }
  }
});

const custodyUnknown = { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_CUSTODY_OUTCOME_UNKNOWN' };
const childUnknown = { code: 'SERVICE_CREDIT_CUSTODIED_SQLITE_HTTP_CLIENT_CHILD_OUTCOME_UNKNOWN' };

test('a writable V6 withholds hits and misses if the file changes at read commit', async () => {
  const quarantined = { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_QUARANTINED' };
  for (const requestId of [serviceKey.requestId, 'missing']) {
    const { writer, controls, trace } = await fixture();
    populateHistory(config, 1);
    const store = writer(config);
    try {
      trace.length = 0;
      controls.afterCommit = () => { files.get(config.databasePath).inode++; };
      assert.throws(() => store.getOriginalRecoverySnapshotV6({ ...serviceKey, requestId }), quarantined);
      assert.equal(store.inspectFundingOriginalLifecycle().quarantined, true);
      assert.throws(() => store.load(), quarantined);
      assert.deepEqual(boundaries(trace), ['BEGIN', 'COMMIT']);
    } finally { store.close(); }
  }
});

test('a changed payer file at the final intent read suppresses V6 service dispatch', async () => {
  const { writer, controls, trace } = await fixture();
  const { rows, expected } = populateHistory(config, 1);
  const { originalRequestJson, resultCode } = expected.requests[0];
  rows.original_service_requests.length = 0;
  rows.original_dispatch_intents.length = 0;
  rows.original_response_observations.length = 0;
  const store = writer(config);
  const owner = createServiceCreditCustodiedRequestOwnerV6({
    store, fundingResourceUrl: resourceUrl, custodyPolicy: policy, selectedGrantId: serviceKey.grantId,
  });
  let calls = 0;
  trace.length = 0;
  controls.afterCommit = () => {
    const intent = trace.lastIndexOf('insert original_dispatch_intents');
    // The intent commit is followed by funding and linked submission reads.
    if (intent < 0 || trace.slice(intent).filter(op => op === 'COMMIT').length !== 3) return;
    controls.afterCommit = null;
    files.get(config.databasePath).inode++;
  };
  try {
    const outcome = await owner.submitOriginal({ ...serviceKey, originalRequestJson,
      originalBodyBase64: '', serviceResourceUrl: policy.serviceResourceUrl }, async () => {
      calls++;
      return JSON.stringify({ ok: true, resultCode });
    }).then(() => null, error => error.code);
    assert.equal(controls.afterCommit, null);
    assert.equal(calls, 0);
    assert.equal(outcome, custodyUnknown.code);
    assert.equal(owner.snapshot().uncertainty.custody, true);
    assert.equal(store.inspectFundingOriginalLifecycle().quarantined, true);
    assert.equal(rows.original_service_requests.length, 1);
    assert.equal(rows.original_dispatch_intents.length, 1);
    assert.equal(rows.original_response_observations.length, 0);
    assert.deepEqual(boundaries(trace.slice(trace.lastIndexOf('insert original_dispatch_intents'))),
      ['COMMIT', 'BEGIN', 'COMMIT', 'BEGIN', 'COMMIT']);
    await assert.rejects(owner.close(), { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_CLOSE_FAILED' });
  } finally { store.close(); }
});

test('the recorded-result application replays the first of 100 V6 requests without a second submission', async () => {
  const selected = { ...config, custodyPolicy: { ...policy, maxRequests: 100 } };
  const { clients, writer, readHistory, trace, counts, rowUpdates, keyCalls, writerHashes } =
    await payerRecoveryFixture(selected, { withClients: true, countDigests: true });
  const { rows, expected } = populateHistory(selected, 100);
  const before = structuredClone(rows);
  // Keep only the declared funding and checkpoint. All 100 originals,
  // intents and observations below must come from the submission path.
  rows.original_service_requests.length = 0;
  rows.original_dispatch_intents.length = 0;
  rows.original_response_observations.length = 0;
  const store = writer(selected);
  const owner = createServiceCreditCustodiedRequestOwnerV6({
    store, fundingResourceUrl: resourceUrl, custodyPolicy: selected.custodyPolicy, selectedGrantId: serviceKey.grantId,
  });
  const dispatched = [];
  const rebuilt = () => [counts.original, counts.intent, counts.response];
  try {
    trace.length = 0;
    rowUpdates.writer = 0;
    counts.original = counts.intent = counts.response = 0;
    keyCalls.count = 0;
    writerHashes.started = writerHashes.copies = 0;
    for (const { grantId, requestId, originalRequestJson, resultCode } of expected.requests) {
      await owner.submitOriginal({ grantId, requestId, originalRequestJson, originalBodyBase64: '',
        serviceResourceUrl: policy.serviceResourceUrl }, async original => {
        dispatched.push(original.originalRequestJson);
        return JSON.stringify({ ok: true, resultCode });
      });
      if (dispatched.length === 50) {
        assert.deepEqual(rebuilt(), [700, 600, 200]);
        assert.equal(keyCalls.count, 13 * 1225 + 50 * (9 + 24));
      }
    }
    assert.deepEqual(rebuilt(), [1400, 1200, 400]);
    // Scan each earlier original 13 times and the new original 9 times.
    // The 24 other key snapshots per submission cover lookups and writes.
    assert.equal(keyCalls.count, 13 * 4950 + 100 * (9 + 24));
    assert.deepEqual(dispatched, expected.requests.map(request => request.originalRequestJson));
    assert.equal(owner.snapshot().counts.responseReadbackConfirmations, 100);
    assert.equal(owner.snapshot().counts.quarantineWrites, 0);
    assert.equal(boundaries(trace).filter(sql => sql === 'BEGIN').length, 1000);
    assert.equal(boundaries(trace).filter(sql => sql === 'BEGIN IMMEDIATE').length, 300);
    // Per request, read back the original (1), intent with original (2),
    // and response with both dependencies and the intent's original (4).
    assert.deepEqual(pointReads(trace), Array(700).fill('snapshot lookup'));
    assert.equal(custodyScans(trace).length, 5200);
    // Each submission sees all earlier triples in 13 scans. During those
    // scans its own original, intent and response appear 9, 7 and 2 times.
    assert.equal(rowUpdates.writer, 13 * 3 * 4950 + 100 * (9 + 7 + 2));
    assert.deepEqual(writerHashes, { started: 13 * 4950 + 100 * 9, copies: 0 });
    keyCalls.count = rowUpdates.writer = 0;
    writerHashes.started = writerHashes.copies = 0;
    // Read every result on the live writer, including the most recent one.
    trace.length = 0;
    counts.original = counts.intent = counts.response = 0;
    for (const { grantId, requestId, resultCode } of expected.requests.toReversed()) {
      const snapshot = store.getOriginalRecoverySnapshotV6({ grantId, requestId });
      assert.equal(snapshot.responseObservation.resultCode, resultCode);
    }
    assert.deepEqual(rebuilt(), [100, 100, 100]);
    assert.equal(custodyScans(trace).length, 400);
    assert.equal(rowUpdates.writer, 100 * 100 * 3);
    assert.deepEqual(writerHashes, { started: 100 * 100, copies: 0 });
    // Each lookup scans 100 original keys and rebuilds the selected pair.
    assert.equal(keyCalls.count, 100 * 100 + 100 * 4);
    assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
    assert.deepEqual(rows, before);
  } finally {
    try { await owner.close(); } finally { store.close(); }
  }
  assert.deepEqual(readHistory(selected), { ...expected, ownerEpoch: expected.ownerEpoch + 1 });
  const reader = clients.openServiceCreditCustodiedSqliteHistoryV6(clientOptions(selected));
  // Only the service phase is declared. No wallet, signature or transport runs.
  const hash = JSON.parse(rows.original_payment_checkpoint[0].envelope).binding.paymentHash;
  const freeze = Object.freeze;
  const view = freeze({
    lifecycle: 'OPEN', held: false, publicOperationActive: false, closeRequested: false, phase: 'SERVICE',
    fundingBound: true, walletClose: 'CLOSED',
    wallet: freeze({ held: false, lifecycle: 'CLOSED', signingOutcome: 'RETURNED_DATA',
      wallet: freeze({ signedOriginal: freeze({ hash }) }) }),
  });
  let calls = 0;
  const unexpected = freeze(() => { calls++; assert.fail('unexpected submission'); });
  const application = freeze({
    prepareOriginalFunding: unexpected, commitOriginalFunding: unexpected, submitOriginalFunding: unexpected,
    handoffToService: unexpected, submitOriginal: unexpected, inspect: freeze(() => view), close: reader.close,
  });
  const root = createApiCreditRecordedServiceResultApplication({
    application, readState: reader.readOriginalRecoveryState, fundingResourceUrl: resourceUrl,
    serviceResourceUrl: policy.serviceResourceUrl, network: 'zenon:testnet',
  });
  const request = expected.requests[0];
  function input(maxCostUnits) {
    const proof = { grantId: request.grantId, maxCostUnits, proofVersion: 1, publicKey: 'DECLARED_PUBLIC_BYTES',
      requestId: request.requestId, signature: 'DECLARED_INVALID_SIGNATURE_BYTES' };
    return {
      ...serviceKey, originalBodyBase64: '', serviceResourceUrl: policy.serviceResourceUrl,
      originalRequestJson: JSON.stringify({ ...JSON.parse(request.originalRequestJson), maxCostUnits }),
      authorizationHeader: 'ServiceCredit ' + Buffer.from(JSON.stringify(proof)).toString('base64url'),
    };
  }
  try {
    trace.length = 0;
    await assert.rejects(root.submitOriginal(input(2)), { code: 'ORIGINAL_CONFLICT' });
    const result = await root.submitOriginal(input(1));
    assert.equal(result.replayed, true);
    assert.equal(result.newDispatchRequested, false);
    assert.equal(result.responseJson, JSON.stringify({ ok: true, resultCode: request.resultCode }));
    assert.equal(root.inspect().recordedServiceResults.submissionCallbacksEntered, 0);
    assert.equal(calls, 0);
    assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
    assert.deepEqual(rows, before);
    assert.equal(root.inspect().recordedServiceResults.held, false);
  } finally {
    const stop = root.close();
    const child = reader.close();
    // node:test may attach async tracking symbols to the child's promise.
    // Keep the strict wrapper contract and verify the child's own close.
    const tracking = Object.getOwnPropertySymbols(Promise.resolve());
    assert.deepEqual(Reflect.ownKeys(child), tracking);
    if (tracking.length) await assert.rejects(stop, { code: 'CLOSE_UNKNOWN' });
    else await stop;
    await child;
    assert.equal(root.inspect().recordedServiceResults.held, tracking.length > 0);
    assert.equal(reader.snapshot().resource.storeCloseAttempts, 1);
    assert.equal(reader.snapshot().resource.storeCloseOutcome, 'RETURNED');
  }
});

async function checkFundingReads(method) {
  for (const key of [serviceKey, { ...serviceKey, requestId: 'absent' }]) {
    for (const changeAfter of [1, 2]) {
      const { clients, controls, trace } = await fixture();
      populateHistory(config, 4, 2);
      const reader = clients.openServiceCreditCustodiedSqliteHistoryV6(clientOptions(config));
      let commits = 0;
      controls.afterCommit = () => {
        if (++commits === changeAfter) populateHistory(config, 4, 2, null, { revision: 4 });
      };
      trace.length = 0;
      try {
        assert.throws(() => reader[method](key), custodyUnknown);
        // The first scan that sees the changed funding now rolls back
        // inside the store, before the owner can consume that snapshot.
        assert.equal(commits, changeAfter);
        assert.deepEqual(boundaries(trace), [
          ...Array.from({ length: changeAfter }, () => ['BEGIN', 'COMMIT']).flat(), 'BEGIN', 'ROLLBACK',
        ]);
        assert.equal(reader.snapshot().client.owner.uncertainty.custody, true);
        assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
      } finally { await assert.rejects(reader.close(), childUnknown); }
    }
  }
}

test('V6 binds the middle snapshot to both funding reads even when the requested key is absent',
  () => checkFundingReads('readOriginalRecoveryState'));

test('V6 readOriginal withholds both a hit and a miss when funding changes between reads',
  () => checkFundingReads('readOriginal'));

test('paired history checks the complete stopped store again before releasing a hit or miss', async () => {
  for (const key of [serviceKey, { ...serviceKey, requestId: 'absent' }]) {
    for (const change of ['funding', 'other grant', 'checkpoint', 'commit failure']) {
      const { clients, controls, trace } = await fixture();
      const { rows } = populateHistory(config, 4, 2);
      const reader = clients.openServiceCreditCustodiedSqlitePairedHistoryV6(clientOptions(config));
      controls.afterCommit = () => {
        controls.afterCommit = null;
        if (change === 'funding') populateHistory(config, 4, 2, null, { revision: 4 });
        if (change === 'other grant') rows.original_response_observations.pop();
        if (change === 'checkpoint') rows.original_payment_checkpoint[0].envelope += ' ';
        if (change === 'commit failure') controls.failAt.push('COMMIT');
      };
      trace.length = 0;
      try {
        assert.throws(() => reader.readOriginalRecoveryState(key), custodyUnknown);
        assert.deepEqual(boundaries(trace), ['BEGIN', 'COMMIT', 'BEGIN',
          ...(change === 'commit failure' ? ['COMMIT'] : []), 'ROLLBACK']);
        const { counts, uncertainty } = reader.snapshot().client.owner;
        assert.equal(uncertainty.custody, true);
        assert.equal(counts.dispatchCalls + counts.quarantineWrites, 0);
      } finally { await assert.rejects(reader.close(), childUnknown); }
    }
  }
});

test('paired history rejects an inconsistent pair without consulting a fallback reader', async () => {
  const { readOnly, trace } = await fixture();
  populateHistory(config, 4, 2);
  const reader = readOnly(config);
  try {
    for (const change of ['revision', 'wrong key', 'mutable', 'accessor']) {
      const store = Object.create(reader);
      for (const name of ['load', 'getOriginalRequestCustodyQuarantine', 'listUnobservedOriginalDispatchKeys']) {
        Object.defineProperty(store, name, { value: reader[name].bind(reader) });
      }
      let getterCalls = 0;
      Object.defineProperty(store, 'loadWithOriginalRecoverySnapshotV6', {
        value(key) {
          const { current, snapshot } = reader.loadWithOriginalRecoverySnapshotV6(key);
          if (change === 'mutable') return { current, snapshot };
          if (change === 'accessor') return Object.freeze({ current, get snapshot() { getterCalls++; return snapshot; } });
          if (change === 'revision') return Object.freeze({ current: { ...current, revision: 9 }, snapshot });
          return Object.freeze({ current, snapshot: Object.freeze({ ...snapshot, requestId: 'other' }) });
        },
      });
      const owner = createServiceCreditCustodiedPairedHistoryOwnerV6({
        store, fundingResourceUrl: resourceUrl, custodyPolicy: policy, selectedGrantId: serviceKey.grantId,
      });
      trace.length = 0;
      assert.throws(() => owner.readOriginalRecoveryState(serviceKey), custodyUnknown);
      assert.equal(getterCalls, 0);
      assert.deepEqual(boundaries(trace), ['BEGIN', 'COMMIT']);
      assert.equal(owner.snapshot().uncertainty.custody, true);
      await assert.rejects(owner.close(), { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_CLOSE_FAILED' });
    }
  } finally { reader.close(); }
});

test('only stopped V6 handles provide the combined load and linked snapshot', async () => {
  const { readOnly, writer, trace } = await fixture();
  populateHistory(config, 4, 2);
  const live = writer(config);
  trace.length = 0;
  try {
    assert.throws(() => live.loadWithOriginalRecoverySnapshotV6(serviceKey),
      { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT' });
    assert.deepEqual(boundaries(trace), []);
  } finally { live.close(); }
  const reader = readOnly(config);
  try {
    const pair = reader.loadWithOriginalRecoverySnapshotV6(serviceKey);
    assert.ok(Object.isFrozen(pair));
    assert.deepEqual(pair.current, reader.load());
    assert.deepEqual(pair.snapshot, reader.getOriginalRecoverySnapshotV6(serviceKey));
  } finally { reader.close(); }
  assert.throws(() => reader.loadWithOriginalRecoverySnapshotV6(serviceKey),
    { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CLOSED' });
});

test('V6 withholds a previously observed response that disappears on the next read', async () => {
  const { clients } = await fixture();
  const { rows } = populateHistory(config, 4, 2);
  const reader = clients.openServiceCreditCustodiedSqliteHistoryV6(clientOptions(config));
  try {
    assert.equal(reader.readOriginalRecoveryState(serviceKey).responseObservation.resultCode, 'result.0');
    rows.original_response_observations.shift();
    assert.throws(() => reader.readOriginalRecoveryState(serviceKey), custodyUnknown);
    assert.equal(reader.snapshot().client.owner.counts.dispatchCalls, 0);
  } finally { await assert.rejects(reader.close(), childUnknown); }
});

test('V6 inspection reports pending dispatches without taking write authority', async () => {
  const { clients, trace } = await fixture();
  const { rows } = populateHistory(config, 4, 2);
  rows.original_response_observations.shift();
  const before = structuredClone(rows);
  const reader = clients.openServiceCreditCustodiedSqliteHistoryV6(clientOptions(config));
  try {
    assert.equal('submitOriginal' in reader, false);
    const state = reader.readOriginalRecoveryState(serviceKey);
    assert.equal(state.dispatchStatus, 'POSSIBLY_ATTEMPTED');
    assert.equal(state.responseStatus, 'NOT_OBSERVED');
    assert.equal(state.uncertainty.submission, true);
    assert.equal(state.authority, 'NONE');
    assert.equal(reader.readOriginalRecoveryKeys().uncertainty.submission, true);
    assert.throws(() => reader.readOriginal({ ...serviceKey, requestId: 'absent' }), custodyUnknown);
    const { counts, custodyQuarantine } = reader.snapshot().client.owner;
    assert.equal(custodyQuarantine.status, 'NOT_RECORDED');
    assert.equal(custodyQuarantine.writeAttempted, false);
    assert.equal(counts.quarantineWrites + counts.dispatchCalls, 0);
  } finally { await reader.close(); }
  assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
  assert.deepEqual(rows, before);

  const writer = clients.openServiceCreditCustodiedSqliteHttpClientV6(clientOptions(config));
  try {
    const { counts, uncertainty } = writer.snapshot().client.owner;
    assert.equal(uncertainty.custody, true);
    assert.equal(counts.quarantineReadbackConfirmations, 1);
    assert.equal(counts.dispatchCalls, 0);
    assert.throws(() => writer.readOriginal({ ...serviceKey, requestId: 'absent' }), custodyUnknown);
  } finally { await assert.rejects(writer.close(), childUnknown); }
  assert.equal(rows.original_custody_quarantines.length, 1);

  const reopened = clients.openServiceCreditCustodiedSqliteHistoryV6(clientOptions(config));
  try {
    assert.equal(reopened.readOriginalRecoveryState(serviceKey).uncertainty.custody, true);
    assert.equal(reopened.snapshot().client.owner.counts.quarantineWrites, 0);
  } finally { await assert.rejects(reopened.close(), childUnknown); }
});

test('V6 inspection withholds a response added after the pending list was witnessed', async () => {
  const { clients, trace } = await fixture();
  const { rows } = populateHistory(config, 4, 2);
  const missing = rows.original_response_observations.shift();
  const reader = clients.openServiceCreditCustodiedSqliteHistoryV6(clientOptions(config));
  try {
    rows.original_response_observations.unshift(missing);
    assert.throws(() => reader.readOriginalRecoveryState(serviceKey), custodyUnknown);
    assert.equal(reader.snapshot().client.owner.counts.quarantineWrites, 0);
    assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
  } finally { await assert.rejects(reader.close(), childUnknown); }
});

test('V6 history refuses a changed pending key even at the same count', async () => {
  const { readOnly } = await fixture();
  const { rows } = populateHistory(config, 4, 2);
  rows.original_response_observations.shift();
  const reader = readOnly(config);
  try {
    const store = Object.create(reader);
    for (const name of ['load', 'getOriginalRequestCustodyQuarantine']) {
      Object.defineProperty(store, name, { value: reader[name].bind(reader) });
    }
    let reads = 0;
    Object.defineProperty(store, 'listUnobservedOriginalDispatchKeys', {
      value(scope) {
        if (++reads % 2 === 1) return reader.listUnobservedOriginalDispatchKeys(scope);
        return Object.freeze([Object.freeze({ grantId: scope.grantId, requestId: 'other' })]);
      },
    });
    const options = { store, fundingResourceUrl: resourceUrl, custodyPolicy: policy, selectedGrantId: serviceKey.grantId };
    const owner = createServiceCreditCustodiedHistoryOwnerV6(options);
    assert.equal('submitOriginal' in owner, false);
    assert.equal(owner.snapshot().uncertainty.custody, true);
    assert.equal(owner.snapshot().counts.quarantineWrites, 0);
    await assert.rejects(owner.close(), { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_CLOSE_FAILED' });

    const client = createServiceCreditCustodiedHistoryClientV6({
      ...options, deadlineMs: 1000, requestImpl() { assert.fail('unexpected dispatch'); },
    });
    assert.equal('submitOriginal' in client, false);
    assert.equal(client.snapshot().owner.uncertainty.custody, true);
    assert.equal(client.snapshot().owner.counts.quarantineWrites, 0);
    await assert.rejects(client.close(), { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_CLOSE_FAILED' });
    assert.equal(reads, 4);
  } finally { reader.close(); }
});

test('V6 grant quarantine cannot return an ordinary miss for a new request', async () => {
  const { clients, writer } = await fixture();
  populateHistory(config, 4, 2);
  const owner = writer(config);
  try { owner.latchOriginalRequestCustodyQuarantine({ grantId: serviceKey.grantId }); }
  finally { owner.close(); }
  const reader = clients.openServiceCreditCustodiedSqliteHistoryV6(clientOptions(config));
  try {
    assert.throws(() => reader.readOriginal({ ...serviceKey, requestId: 'absent' }), custodyUnknown);
    assert.equal(reader.readOriginalRecoveryState(serviceKey).uncertainty.custody, true);
    assert.throws(() => reader.readOriginalRecoveryState({ ...serviceKey, requestId: 'absent' }), custodyUnknown);
    assert.equal(reader.snapshot().client.owner.counts.dispatchCalls, 0);
  } finally { await assert.rejects(reader.close(), childUnknown); }
});

test('V6 retains historical funding uncertainty on a miss without creating a custody quarantine', async () => {
  const { clients, trace } = await fixture();
  populateHistory(config, 4, 2, null, { revision: 5, ambiguityLatched: true });
  const reader = clients.openServiceCreditCustodiedSqliteHttpClientV6(clientOptions(config));
  try {
    trace.length = 0;
    assert.throws(() => reader.readOriginal({ ...serviceKey, requestId: 'absent' }),
      { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_FUNDING_AMBIGUITY' });
    const state = reader.readOriginalRecoveryState(serviceKey);
    assert.equal(state.funding.status, 'BOUND');
    assert.equal(state.uncertainty.declaredFundingAmbiguitySeen, true);
    assert.throws(() => reader.readOriginalRecoveryState({ ...serviceKey, requestId: 'absent' }),
      { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_FUNDING_AMBIGUITY' });
    const owner = reader.snapshot().client.owner;
    assert.equal(owner.uncertainty.custody, false);
    assert.equal(owner.counts.quarantineWrites + owner.counts.dispatchCalls, 0);
    assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
  } finally { await reader.close(); }
});

test('V6 linked reads omit raw payment and checkpoint data and still validate foreign records', async () => {
  const { readOnly } = await fixture();
  const { rows } = populateHistory(config, 4, 2);
  const owner = readOnly(config);
  try {
    const value = owner.getOriginalRecoverySnapshotV6(serviceKey);
    assert.ok(Object.isFrozen(value) && Object.isFrozen(value.funding));
    assert.deepEqual(Object.keys(value).sort(),
      ['dispatchIntent', 'funding', 'grantId', 'original', 'quarantine', 'requestId', 'responseObservation']);
    assert.deepEqual(Object.keys(value.funding).sort(),
      ['ambiguityLatched', 'fundingResourceUrl', 'network', 'paymentHash', 'revision', 'status']);
    assert.equal(value.quarantine, null);
    assert.equal(value.responseObservation.resultCode, 'result.0');
    rows.original_response_observations.at(-1).envelope += ' ';
    assert.throws(() => owner.getOriginalRecoverySnapshotV6(serviceKey), corrupt);
  } finally { owner.close(); }
});

test('V6 repeated custody writes validate once and keep the original outcomes', async () => {
  const { writer, trace } = await fixture();
  const { expected } = populateHistory(config, 4, 2);
  const { originalRequestJson } = expected.requests[0];
  const owner = writer(config);
  try {
    const original = { ...serviceKey, originalRequestJson, originalBodyBase64: '',
      serviceResourceUrl: policy.serviceResourceUrl };
    const response = { ...serviceKey, responseJson: JSON.stringify({ ok: true, resultCode: 'result.0' }) };
    // The sibling grant has the same request ID. Only its writes are held.
    owner.latchOriginalRequestCustodyQuarantine({ grantId: 'grant.1' });
    for (const [outcome, check] of [
      ['COMMIT', () => assert.equal(owner.retainOriginalRequest(original).originalRequestJson, originalRequestJson)],
      ['ROLLBACK', () => assert.throws(() => owner.retainNewOriginalRequestV6(original),
        { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CONFLICT' })],
      ['ROLLBACK', () => assert.throws(() => owner.retainOriginalRequest({
        ...original, originalRequestJson: JSON.stringify({ ...JSON.parse(originalRequestJson), maxCostUnits: 2 }),
      }), { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CONFLICT' })],
      ['ROLLBACK', () => assert.throws(() => owner.fenceOriginalDispatchIntent(serviceKey),
        { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_DISPATCH_INTENT_EXISTS' })],
      ['COMMIT', () => assert.equal(owner.recordOriginalResponseObservation(response).resultCode, 'result.0')],
      ['ROLLBACK', () => assert.throws(() => owner.recordOriginalResponseObservation({
        ...serviceKey, responseJson: JSON.stringify({ ok: true, resultCode: 'changed' }),
      }), { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_RESPONSE_OBSERVATION_CONFLICT' })],
      ['ROLLBACK', () => assert.throws(() => owner.recordOriginalResponseObservation({
        ...response, grantId: 'grant.1',
      }), { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CUSTODY_OUTCOME_UNKNOWN' })],
    ]) {
      trace.length = 0;
      check();
      assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', outcome]);
      assert.deepEqual(custodyScans(trace), oneScan);
      assert.deepEqual(pointReads(trace), []);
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
    // The other grant already has this request ID, including its response.
    const observation = { ...key, responseJson: JSON.stringify({ ok: true, resultCode }) };
    const invalid = { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_TRANSITION' };
    assert.throws(() => owner.fenceOriginalDispatchIntent(key), invalid);
    assert.throws(() => owner.recordOriginalResponseObservation(observation), invalid);
    trace.length = 0;
    assert.equal(owner.retainOriginalRequest(input).originalRequestJson, originalRequestJson);
    assert.throws(() => owner.recordOriginalResponseObservation(observation), invalid);
    assert.equal(owner.fenceOriginalDispatchIntent(key).requestId, requestId);
    assert.equal(owner.recordOriginalResponseObservation(observation).resultCode, resultCode);
    assert.deepEqual(custodyScans(trace), [...oneScan, ...oneScan, ...oneScan, ...oneScan]);
    assert.deepEqual(boundaries(trace), [
      'BEGIN IMMEDIATE', 'COMMIT', 'BEGIN IMMEDIATE', 'ROLLBACK',
      'BEGIN IMMEDIATE', 'COMMIT', 'BEGIN IMMEDIATE', 'COMMIT',
    ]);
    assert.deepEqual(rows, finalRows);
    let offset = 0;
    for (const [table, reads] of [
      ['original_service_requests', 1], ['original_dispatch_intents', 2], ['original_response_observations', 4],
    ]) {
      const inserted = trace.indexOf('insert ' + table, offset);
      const committed = trace.indexOf('COMMIT', offset);
      assert.ok(inserted >= offset && committed > inserted);
      assert.deepEqual(pointReads(trace.slice(offset, inserted)), []);
      assert.equal(trace[inserted + 1], 'snapshot lookup');
      assert.deepEqual(pointReads(trace.slice(inserted, committed)), Array(reads).fill('snapshot lookup'));
      offset = committed + 1;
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
  const { legacy, trace, clients } = await fixture();
  const openers = [clients.openServiceCreditCustodiedSqliteHttpClient,
    clients.openServiceCreditCustodiedSqliteHttpClientV3, clients.openServiceCreditCustodiedSqliteHttpClientV4,
    clients.openServiceCreditCustodiedSqliteHttpClientV5];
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
      assert.throws(() => owner.getOriginalRecoverySnapshotV6(serviceKey),
        { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_ORIGINAL_PAYMENT_CHECKPOINT_NOT_ENABLED' });
      assert.throws(() => owner.getOriginalSubmissionSnapshotV6(serviceKey),
        { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_ORIGINAL_PAYMENT_CHECKPOINT_NOT_ENABLED' });
      assert.throws(() => owner.retainNewOriginalRequestV6(serviceKey),
        { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_ORIGINAL_PAYMENT_CHECKPOINT_NOT_ENABLED' });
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
    const client = openers[index](clientOptions(selected));
    try {
      assert.equal(trace.includes('legacy pending join'), index === 3);
      trace.length = 0;
      const state = client.readOriginalRecoveryState(serviceKey);
      assert.equal(state.original.grantId, serviceKey.grantId);
      assert.equal(Object.hasOwn(state, 'dispatchIntent'), index > 0);
      assert.equal(Object.hasOwn(state, 'responseObservation'), index === 3);
      assert.equal(Object.hasOwn(client.snapshot().client.owner.counts, 'recoverySnapshotReads'), false);
      assert.deepEqual(boundaries(trace), []);
    } finally { await client.close(); }
  }
});
