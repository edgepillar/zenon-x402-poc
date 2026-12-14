import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { canonicalJson } from '../src/canonical.js';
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
const oneScan = [
  'scan original_service_requests', 'scan original_dispatch_intents',
  'scan original_custody_quarantines', 'scan original_response_observations',
];

function clientOptions(selection, grantId = serviceKey.grantId) {
  const { databasePath, allowedRoot, resourceUrl, custodyPolicy } = selection;
  return {
    databasePath, allowedRoot, fundingResourceUrl: resourceUrl, custodyPolicy, selectedGrantId: grantId,
    deadlineMs: 1000, requestImpl() { assert.fail('recovery must not dispatch'); },
  };
}

const custodyUnknown = { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_CUSTODY_OUTCOME_UNKNOWN' };
const childUnknown = { code: 'SERVICE_CREDIT_CUSTODIED_SQLITE_HTTP_CLIENT_CHILD_OUTCOME_UNKNOWN' };

const sha = value => createHash('sha256').update(value).digest('hex');
const digest = (domain, value) => 'sha256:' + sha('zenon-x402:' + domain + '-v1\0'
  + (typeof value === 'string' ? value : canonicalJson(value)));

// Keep the funding, epoch, file metadata and all remaining row links valid.
// Each case changes just one table except for the loss of a complete request.
async function changingHistory(change) {
  const selected = { ...config, custodyPolicy: { ...policy, maxRequests: 100 } };
  const ports = await fixture(selected);
  const { rows } = populateHistory(selected, 100, 2);
  rows.original_custody_quarantines = [];
  const { original_service_requests: originals, original_dispatch_intents: intents,
    original_response_observations: responses, original_custody_quarantines: quarantines } = rows;
  if (change === 'original' || change === 'intent') responses.shift();
  if (change === 'original') intents.shift();
  if (change === 'quarantine') {
    const owner = ports.writer(selected);
    try { owner.latchOriginalRequestCustodyQuarantine({ grantId: serviceKey.grantId }); }
    finally { owner.close(); }
  }
  ports.trace.length = 0;
  function replace() {
    if (change === 'complete request') {
      originals.shift();
      intents.shift();
      responses.shift();
    } else if (change === 'original') originals.shift();
    else if (change === 'intent') intents.shift();
    else if (change === 'response') responses.shift();
    else if (change === 'quarantine') quarantines.shift();
    else {
      assert.equal(change, 'result');
      const core = JSON.parse(responses[0].envelope);
      delete core.checksum;
      core.resultCode = 'result.changed';
      core.responseJson = JSON.stringify({ ok: true, resultCode: core.resultCode });
      responses[0].envelope = canonicalJson({ ...core, checksum: digest('original-response-observation', core) });
    }
  }
  return { ...ports, selected, replace };
}

for (const change of ['complete request', 'original', 'intent', 'response', 'result', 'quarantine']) {
  test('V6 ownership requires the same validated history across COMMIT: ' + change, async () => {
    const { selected, writer, readFunding, controls, trace, replace } = await changingHistory(change);
    controls.afterCommit = () => { controls.afterCommit = null; replace(); };
    assert.throws(() => writer(selected), corrupt);
    assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', 'COMMIT', 'BEGIN', 'ROLLBACK']);
    assert.deepEqual(custodyScans(trace), [...oneScan, ...oneScan]);
    assert.equal(trace.at(-1), 'close');
    // The replacement alone passes every within-snapshot check on a new handle.
    assert.equal(readFunding(selected).status, 'BOUND');
  });

  test('V6 stopped reader refuses a changed history before its first lookup: ' + change, async () => {
    const { selected, readOnly, trace, replace } = await changingHistory(change);
    const reader = readOnly(selected);
    try {
      trace.length = 0;
      replace();
      // First ask about the same request ID under the other, unchanged grant.
      assert.throws(() => reader.getOriginalRecoverySnapshotV6({ ...serviceKey, grantId: 'grant.1' }), corrupt);
      assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK']);
      assert.deepEqual(custodyScans(trace), oneScan);
      assert.throws(() => reader.getOriginalRecoverySnapshotV6(serviceKey),
        { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_QUARANTINED' });
    } finally { reader.close(); }
  });

  test('V6 active writer preserves opening history across grants before another lookup: ' + change, async () => {
    const { selected, writer, trace, replace } = await changingHistory(change);
    const store = writer(selected);
    try {
      trace.length = 0;
      replace();
      // The changed row belongs to grant.0. No prior lookup selected it.
      assert.throws(() => store.getOriginalSubmissionSnapshotV6({ ...serviceKey, grantId: 'grant.1' }), corrupt);
      assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK']);
      assert.deepEqual(custodyScans(trace), oneScan);
      assert.throws(() => store.load(), { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_QUARANTINED' });
    } finally { store.close(); }
  });
}

test('V6 cannot report a missing or stale first result if custody changes between client reads', async () => {
  for (const method of ['readOriginal', 'readOriginalRecoveryState']) {
    for (const changeAfter of [1, 2]) {
      const { selected, clients, controls, trace, replace } = await changingHistory('complete request');
      const reader = clients.openServiceCreditCustodiedSqliteHistoryV6(clientOptions(selected));
      let commits = 0;
      controls.afterCommit = () => { if (++commits === changeAfter) replace(); };
      trace.length = 0;
      try {
        assert.throws(() => reader[method](serviceKey), custodyUnknown);
        assert.equal(commits, changeAfter);
        assert.deepEqual(boundaries(trace), [
          ...Array.from({ length: changeAfter }, () => ['BEGIN', 'COMMIT']).flat(), 'BEGIN', 'ROLLBACK',
        ]);
        const { counts, uncertainty, custodyQuarantine } = reader.snapshot().client.owner;
        assert.equal(uncertainty.custody, true);
        assert.equal(counts.dispatchCalls, 0);
        // A failed inspection must hold the result without trying a latch.
        assert.equal(custodyQuarantine.writeAttempted, false);
        assert.equal(counts.quarantineWrites, 0);
        assert.equal(counts.quarantineReadbackConfirmations, 0);
        assert.equal(custodyQuarantine.status, 'PERSISTENCE_UNKNOWN');
        assert.deepEqual(files.get(selected.databasePath).rows.original_custody_quarantines, []);
      } finally { await assert.rejects(reader.close(), childUnknown); }
    }
  }
});

for (const kind of ['original', 'intent', 'response', 'quarantine']) {
  test('V6 tracks only the committed custody write before the next operation: ' + kind, async () => {
    const { writer, trace } = await fixture();
    const { rows, expected } = populateHistory(config, 2);
    rows.original_custody_quarantines = [];
    const { grantId, requestId, originalRequestJson, resultCode } = expected.requests.at(-1);
    const key = { grantId, requestId };
    const writes = {
      original: ['original_service_requests', store => store.retainNewOriginalRequestV6({
        ...key, originalRequestJson, originalBodyBase64: '', serviceResourceUrl: policy.serviceResourceUrl,
      })],
      intent: ['original_dispatch_intents', store => store.fenceOriginalDispatchIntent(key)],
      response: ['original_response_observations', store => store.recordOriginalResponseObservation({
        ...key, responseJson: JSON.stringify({ ok: true, resultCode }),
      })],
      quarantine: ['original_custody_quarantines', store => store.latchOriginalRequestCustodyQuarantine({ grantId })],
    };
    if (kind !== 'quarantine') rows.original_response_observations.pop();
    if (kind === 'original' || kind === 'intent') rows.original_dispatch_intents.pop();
    if (kind === 'original') rows.original_service_requests.pop();
    const [table, write] = writes[kind];
    const previous = structuredClone(rows);
    let stop = true;
    const store = writer({ ...config, testHooks: {
      beforeCommit() { if (stop) throw new Error('declared rollback'); },
    } });
    try {
      trace.length = 0;
      assert.throws(() => write(store), { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_TRANSACTION_FAILED' });
      assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', 'ROLLBACK']);
      assert.deepEqual(rows, previous);
      assert.equal(store.load().status, 'BOUND');
      stop = false;
      trace.length = 0;
      const receipt = write(store);
      assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', 'COMMIT']);
      assert.deepEqual(custodyScans(trace), oneScan);
      assert.equal(JSON.parse(rows[table].pop().envelope).checksum, receipt.checksum);
      assert.deepEqual(rows, previous);
      // Removing just the new row restores an otherwise valid snapshot.
      // The next transaction must refuse it before trying a second write.
      trace.length = 0;
      assert.throws(() => write(store), corrupt);
      assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', 'ROLLBACK']);
      assert.deepEqual(custodyScans(trace), oneScan);
      assert.deepEqual(rows, previous);
      assert.equal(store.inspectFundingOriginalLifecycle().quarantined, true);
    } finally { store.close(); }
  });
}

test('V6 remembers additional completed requests observed by a successful read', async () => {
  const { writer, trace } = await fixture();
  const { rows } = populateHistory(config, 2);
  const tables = [rows.original_service_requests, rows.original_dispatch_intents, rows.original_response_observations];
  const first = tables.map(table => table.shift());
  const store = writer(config);
  try {
    for (const [i, table] of tables.entries()) table.unshift(first[i]);
    assert.equal(store.load().status, 'BOUND');
    for (const table of tables) table.shift();
    trace.length = 0;
    assert.throws(() => store.getOriginalRequest(serviceKey), corrupt);
    assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK']);
  } finally { store.close(); }
});

test('V6 writer rebuilds the selected and pending pairs but still counts all completed originals', async () => {
  const { writer, counts } = await payerRecoveryFixture(config, { countDigests: true });
  const { rows, expected } = populateHistory(config, 4, 2);
  const pending = rows.original_response_observations.splice(1, 1)[0];
  const store = writer(config);
  const rebuilt = () => [counts.original, counts.intent, counts.response];
  try {
    counts.original = counts.intent = counts.response = 0;
    const first = store.getOriginalSubmissionSnapshotV6(serviceKey);
    assert.equal(first.atCapacity, true);
    assert.equal(first.otherDispatchPending, true);
    assert.equal(first.responseObservation.resultCode, 'result.0');
    assert.deepEqual(rebuilt(), [2, 2, 1]);
    const other = store.getOriginalSubmissionSnapshotV6({ ...serviceKey, grantId: 'grant.1' });
    assert.equal(other.atCapacity, true);
    assert.equal(other.otherDispatchPending, false);
    assert.equal(other.responseObservation.resultCode, 'result.2');
    assert.deepEqual(store.listOriginalRequestKeys(),
      expected.requests.map(({ grantId, requestId }) => ({ grantId, requestId })));
    assert.deepEqual(store.listUnobservedOriginalDispatchKeys({ grantId: serviceKey.grantId }),
      [{ grantId: serviceKey.grantId, requestId: pending.request_id }]);

    rows.original_response_observations.splice(1, 0, pending);
    counts.original = counts.intent = counts.response = 0;
    assert.equal(store.getOriginalSubmissionSnapshotV6(serviceKey).otherDispatchPending, false);
    assert.deepEqual(rebuilt(), [2, 2, 2]);
    counts.original = counts.intent = counts.response = 0;
    assert.equal(store.load().status, 'BOUND');
    assert.deepEqual(rebuilt(), [0, 0, 0]);
    rows.original_response_observations.splice(1, 1);
    assert.throws(() => store.load(), corrupt);
  } finally { store.close(); }
});

test('V6 writer matches repeated request IDs to their original grant during a full scan', async () => {
  const { writer, keyCalls, rowUpdates, counts } = await payerRecoveryFixture(config, { countDigests: true });
  const { rows } = populateHistory(config, 4, 2);
  const store = writer(config);
  try {
    const originals = rows.original_service_requests;
    assert.equal(originals[0].request_id, originals[2].request_id);
    assert.notEqual(originals[0].grant_id, originals[2].grant_id);
    keyCalls.count = rowUpdates.writer = 0;
    counts.original = counts.intent = counts.response = 0;
    assert.equal(store.load().status, 'BOUND');
    assert.equal(rowUpdates.writer, 12);
    assert.deepEqual([counts.original, counts.intent, counts.response], [0, 0, 0]);
    assert.equal(keyCalls.count, originals.length);
    // Crossing grants preserves the set of keys but changes the row bindings.
    const intents = rows.original_dispatch_intents;
    [intents[0].grant_id, intents[2].grant_id] = [intents[2].grant_id, intents[0].grant_id];
    assert.throws(() => store.load(), corrupt);
  } finally { store.close(); }
});

test('V6 writer never coerces a linked row key to match a validated original', async () => {
  for (const table of ['original_dispatch_intents', 'original_response_observations']) {
    for (const field of ['grant_id', 'request_id']) {
      const { writer, trace } = await fixture();
      const { rows } = populateHistory(config, 4, 2);
      const store = writer(config);
      try {
        const last = rows[table].at(-1), value = last[field];
        let coerced = false;
        last[field] = { toString() { coerced = true; return value; } };
        trace.length = 0;
        assert.throws(() => store.getOriginalRecoverySnapshotV6(serviceKey), corrupt);
        assert.equal(coerced, false);
        assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK']);
        assert.equal(store.inspectFundingOriginalLifecycle().quarantined, true);
      } finally { store.close(); }
    }
  }
});

test('V6 writer rejects a second original borrowing a completed checksum at every stage', async () => {
  for (const depth of [1, 2, 3]) {
    const { writer, trace } = await fixture();
    // Three grants share a request ID. Select the first, keep the second
    // eligible for reuse and add the third after the writer opens.
    const { rows } = populateHistory(config, 3, 3);
    const tables = [rows.original_service_requests, rows.original_dispatch_intents,
      rows.original_response_observations];
    const extra = tables.map(table => table.pop());
    const store = writer(config);
    try {
      const prior = JSON.parse(tables[0][1].envelope);
      const original = JSON.parse(extra[0].envelope);
      assert.notEqual(original.checksum, prior.checksum);
      extra[0].envelope = JSON.stringify({ ...original, checksum: prior.checksum });
      for (let i = 0; i < depth; i++) tables[i].push(extra[i]);
      trace.length = 0;
      assert.throws(() => store.getOriginalRecoverySnapshotV6(serviceKey), corrupt);
      assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK']);
      assert.equal(store.inspectFundingOriginalLifecycle().quarantined, true);
    } finally { store.close(); }
  }
});

test('V6 writer checks every completed sibling before permitting a new insert', async () => {
  for (const change of [
    rows => { rows.original_service_requests[1].service_resource_url += '/'; },
    rows => { rows.original_dispatch_intents[1].envelope += ' '; },
    rows => { rows.original_dispatch_intents[1].request_id = 'item.000'; },
    rows => { rows.original_response_observations[1].envelope =
      rows.original_response_observations[1].envelope.replace('result.1', 'result.9'); },
    rows => { rows.original_response_observations[1].request_id = 'item.000'; },
    rows => { rows.original_response_observations.pop(); },
  ]) {
    const { writer, trace } = await fixture();
    const { rows, expected } = populateHistory(config, 3);
    const { grantId, requestId, originalRequestJson } = expected.requests[2];
    rows.original_service_requests.pop();
    rows.original_dispatch_intents.pop();
    rows.original_response_observations.pop();
    const store = writer(config);
    try {
      change(rows);
      trace.length = 0;
      assert.throws(() => store.retainNewOriginalRequestV6({
        grantId, requestId, originalRequestJson, originalBodyBase64: '', serviceResourceUrl: policy.serviceResourceUrl,
      }), corrupt);
      assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', 'ROLLBACK']);
      assert.equal(trace.includes('insert original_service_requests'), false);
      assert.equal(store.inspectFundingOriginalLifecycle().quarantined, true);
    } finally { store.close(); }
  }
});

test('V6 writer discards candidate completions when a write rolls back', async () => {
  const { writer, trace, counts } = await payerRecoveryFixture(config, { countDigests: true });
  const { rows } = populateHistory(config, 2);
  const added = rows.original_response_observations.pop();
  const store = writer({ ...config, testHooks: {
    beforeCommit() { throw new Error('declared rollback'); },
  } });
  try {
    rows.original_response_observations.push(added);
    trace.length = 0;
    assert.throws(() => store.latchOriginalRequestCustodyQuarantine({ grantId: 'grant.2' }),
      { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_TRANSACTION_FAILED' });
    assert.deepEqual(boundaries(trace), ['BEGIN IMMEDIATE', 'ROLLBACK']);
    counts.original = counts.intent = counts.response = 0;
    assert.equal(store.load().status, 'BOUND');
    assert.deepEqual([counts.original, counts.intent, counts.response], [1, 1, 1]);
    assert.equal(store.load().status, 'BOUND');
    assert.deepEqual([counts.original, counts.intent, counts.response], [1, 1, 1]);
  } finally { store.close(); }
});
