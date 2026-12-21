import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createServiceCreditCustodiedRequestOwnerV5, createServiceCreditCustodiedRequestOwnerV6,
} from '../src/service-credit-custodied-request-owner.js';
import {
  captureOriginalServiceRequestCustody, serializeOriginalServiceRequestCustody,
} from '../src/service-credit-original-request-custody-contract.js';
import { fundingPostPreparationInputFixture } from '../qualification/dynamic-plasma-funding-post-input.fixture.mjs';
import { payerRecoveryFixture, populateHistory } from '../qualification/payer-recovery.fixture.mjs';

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

async function submissionFixture({ count = 1, grants = 1, funding, observed = false, beforeOpen } = {}) {
  const selection = { ...config, custodyPolicy: { ...policy, maxRequests: Math.max(policy.maxRequests, count) } };
  const { writer, controls, trace } = await fixture(selection);
  const { rows, expected } = populateHistory(selection, count, grants, null, funding);
  const { grantId, requestId, originalRequestJson, resultCode } = expected.requests.at(-1);
  const key = { grantId, requestId };
  const input = { ...key, originalRequestJson, originalBodyBase64: '', serviceResourceUrl: policy.serviceResourceUrl };
  function removeLast() {
    rows.original_service_requests.pop();
    rows.original_dispatch_intents.pop();
    return rows.original_response_observations.pop();
  }
  rows.original_custody_quarantines = [];
  const response = observed ? null : removeLast();
  // A pending request at open is distinct from a previously committed
  // response disappearing on this live handle.
  beforeOpen?.(rows);
  const store = writer(selection);
  const owner = createServiceCreditCustodiedRequestOwnerV6({
    store, fundingResourceUrl: resourceUrl, custodyPolicy: selection.custodyPolicy, selectedGrantId: grantId,
  });
  trace.length = 0;
  const calls = [];
  const submit = (request = input) => owner.submitOriginal(request, async original => {
    calls.push(original.originalRequestJson);
    return JSON.stringify({ ok: true, resultCode });
  });
  async function close() {
    try {
      const { custody, submission } = owner.snapshot().uncertainty;
      if (custody || submission) {
        await assert.rejects(owner.close(), { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_CLOSE_FAILED' });
      } else await owner.close();
    } finally { store.close(); }
  }
  return { owner, controls, trace, rows, response, key, input, calls, submit, removeLast, close };
}

test('V6 dispatches the 100th original once and keeps its recorded result on repeat and conflict', async () => {
  const { owner, trace, rows, response, key, input, calls, submit, close } = await submissionFixture({ count: 100 });
  try {
    await submit();
    assert.deepEqual(custodyScans(trace), Array.from({ length: 13 }, () => oneScan).flat());
    assert.equal(owner.snapshot().counts.recoverySnapshotReads, 5);
    assert.deepEqual(rows.original_response_observations.at(-1), response);
    assert.equal(owner.readOriginalRecoveryState(key).responseObservation.resultCode, 'result.99');
    await assert.rejects(submit(), { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_RECOVERY_REQUIRED' });
    const changed = JSON.stringify({ ...JSON.parse(input.originalRequestJson), maxCostUnits: 2 });
    await assert.rejects(submit({ ...input, originalRequestJson: changed }),
      { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_CONFLICT' });
    assert.deepEqual(calls, [input.originalRequestJson]);
    assert.deepEqual(trace.filter(entry => typeof entry === 'string' && entry.startsWith('insert ')), [
      'insert original_service_requests', 'insert original_dispatch_intents', 'insert original_response_observations',
    ]);
    assert.equal(owner.snapshot().uncertainty.custody, false);
  } finally { await close(); }
});

test('V6 checks a pending request on the same grant before retention and inside the write', async () => {
  for (const stage of ['same key', 'different key', 'late intent', 'lost response']) {
    let intent;
    const { owner, trace, rows, controls, calls, submit, close } = await submissionFixture({
      count: 2, observed: stage === 'same key',
      beforeOpen(data) {
        if (stage !== 'lost response') data.original_response_observations.pop();
        if (stage === 'late intent') intent = data.original_dispatch_intents.pop();
      },
    });
    const afterAdmission = stage === 'late intent' || stage === 'lost response';
    if (afterAdmission) {
      let commits = 0;
      controls.afterCommit = () => {
        if (++commits !== 3) return;
        if (stage === 'late intent') rows.original_dispatch_intents.push(intent);
        else rows.original_response_observations.shift();
      };
    }
    try {
      await assert.rejects(submit(), custodyUnknown);
      assert.equal(owner.snapshot().counts.retainCalls, afterAdmission ? 1 : 0);
      assert.equal(owner.snapshot().counts.quarantineWrites, 1);
      assert.equal(trace.includes('insert original_service_requests'), false);
      assert.equal(boundaries(trace).includes('ROLLBACK'), afterAdmission);
      assert.equal(calls.length, 0);
    } finally { await close(); }
  }
});

test('V6 binds the admission decision to both funding reads before retaining a new original', async () => {
  for (const changeAfter of [1, 2]) {
    const { owner, trace, controls, calls, submit, close } = await submissionFixture();
    let commits = 0;
    controls.afterCommit = () => {
      if (++commits === changeAfter) populateHistory(config, 0, 1, null, { revision: 5, ambiguityLatched: true });
    };
    try {
      await assert.rejects(submit(), custodyUnknown);
      assert.equal(owner.snapshot().counts.retainCalls, 0);
      assert.equal(trace.includes('insert original_service_requests'), false);
      assert.equal(calls.length, 0);
    } finally { await close(); }
  }
});

test('V6 refuses a second intent when another response disappears before the fence transaction', async () => {
  const { owner, trace, rows, controls, calls, submit, close } = await submissionFixture({ count: 2 });
  controls.afterCommit = () => {
    if (trace.includes('insert original_service_requests')) {
      controls.afterCommit = null;
      rows.original_response_observations.shift();
    }
  };
  try {
    await assert.rejects(submit(), custodyUnknown);
    assert.equal(calls.length, 0);
    assert.equal(owner.snapshot().counts.quarantineWrites, 1);
    assert.equal(trace.includes('insert original_dispatch_intents'), false);
    assert.equal(rows.original_dispatch_intents.length, 1);
    assert.ok(boundaries(trace).includes('ROLLBACK'));
  } finally { await close(); }
});

test('V6 withholds dispatch if a different request of this grant becomes pending after fencing', async () => {
  const { owner, trace, rows, controls, calls, submit, close } = await submissionFixture({ count: 2 });
  controls.afterCommit = () => {
    if (trace.includes('insert original_dispatch_intents')) {
      controls.afterCommit = null;
      rows.original_response_observations.shift();
    }
  };
  try {
    await assert.rejects(submit(), custodyUnknown);
    await assert.rejects(submit(), custodyUnknown);
    assert.equal(calls.length, 0);
    assert.equal(rows.original_dispatch_intents.length, 2);
    assert.equal(owner.snapshot().counts.quarantineWrites, 1);
    assert.equal(owner.snapshot().counts.responseWrites, 0);
  } finally { await close(); }
});

test('V6 allows the same request ID under a different grant with a pending intent', async () => {
  const { owner, rows, calls, submit, close } = await submissionFixture({
    count: 2, grants: 2, beforeOpen(data) { data.original_response_observations.pop(); },
  });
  try {
    assert.deepEqual(owner.readOriginalRecoveryKeys().keys, []);
    await submit();
    assert.equal(calls.length, 1);
    assert.equal(owner.snapshot().counts.quarantineWrites, 0);
    assert.deepEqual(rows.original_dispatch_intents.map(row => row.request_id), ['item.000', 'item.000']);
    assert.deepEqual(rows.original_response_observations.map(row => row.grant_id), ['grant.1']);
  } finally { await close(); }
});

test('V6 refuses to adopt a matching original that appears between admission and retention', async () => {
  const { owner, trace, controls, calls, submit, close } = await submissionFixture();
  let commits = 0;
  controls.afterCommit = () => {
    if (++commits !== 3) return;
    const { rows } = populateHistory(config, 1);
    rows.original_dispatch_intents.pop();
    rows.original_response_observations.pop();
  };
  try {
    await assert.rejects(submit(), custodyUnknown);
    assert.equal(calls.length, 0);
    assert.equal(owner.snapshot().counts.intentWrites, 0);
    assert.ok(boundaries(trace).includes('ROLLBACK'));
    assert.equal(trace.includes('insert original_service_requests'), false);
  } finally { await close(); }
});

test('V6 applies global capacity even when a pending intent belongs to a different grant', async () => {
  const { owner, trace, key, input, calls, submit, close } = await submissionFixture({
    count: 4, grants: 2, observed: true, beforeOpen(data) { data.original_response_observations.shift(); },
  });
  const extra = { ...input, requestId: 'new', originalRequestJson: JSON.stringify({
    ...JSON.parse(input.originalRequestJson), requestId: 'new',
  }) };
  try {
    await assert.rejects(submit(extra), { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_CAPACITY' });
    assert.equal(calls.length, 0);
    assert.equal(owner.snapshot().counts.retainCalls, 0);
    assert.equal(owner.snapshot().uncertainty.custody, false);
    assert.equal(owner.readOriginalRecoveryState(key).responseObservation.resultCode, 'result.3');
    assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
  } finally { await close(); }
});

test('V6 submission reports only two additional flags from the selected transaction', async () => {
  const { readOnly, trace } = await fixture();
  const { rows } = populateHistory(config, 4, 2);
  rows.original_response_observations.shift();
  const missing = { ...serviceKey, requestId: 'new' };
  let reader = readOnly(config);
  try {
    const pending = reader.getOriginalRecoverySnapshotV6(serviceKey);
    trace.length = 0;
    const selected = reader.getOriginalSubmissionSnapshotV6(serviceKey);
    assert.ok(Object.isFrozen(selected));
    assert.deepEqual(selected, { ...pending, atCapacity: true, otherDispatchPending: false });
    assert.deepEqual(custodyScans(trace), oneScan);
    assert.deepEqual(boundaries(trace), ['BEGIN', 'COMMIT']);
    assert.equal(reader.getOriginalSubmissionSnapshotV6(missing).otherDispatchPending, true);
    rows.original_dispatch_intents.shift();
    assert.throws(() => reader.getOriginalSubmissionSnapshotV6(missing), corrupt);
  } finally { reader.close(); }
  // Only a fresh reader can start at the new, retained-only state.
  reader = readOnly(config);
  try {
    assert.equal(reader.getOriginalSubmissionSnapshotV6(missing).otherDispatchPending, false);
    rows.original_response_observations.at(-1).envelope += ' ';
    assert.throws(() => reader.getOriginalSubmissionSnapshotV6(missing), corrupt);
  } finally { reader.close(); }
});

test('V6 capacity checks require ordered selected, completed and foreign originals on the writer', async () => {
  for (const [left, right] of [[0, 1], [1, 2], [2, 3]]) {
    const { writer, trace } = await fixture();
    const { rows } = populateHistory(config, 4, 2);
    const store = writer(config);
    try {
      assert.equal(store.getOriginalSubmissionSnapshotV6(serviceKey).atCapacity, true);
      const originals = rows.original_service_requests;
      [originals[left], originals[right]] = [originals[right], originals[left]];
      trace.length = 0;
      assert.throws(() => store.getOriginalSubmissionSnapshotV6(serviceKey), corrupt);
      assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK']);
    } finally { store.close(); }
  }
});

const otherCheckpoint = () => fundingPostPreparationInputFixture({
  resourceUrl, bodyBase64: 'YQ==',
}).checkpoint();

test('V6 refuses intervening dispatches at committed original readback before attempting a fence', async () => {
  for (const stage of ['other pending', 'same pending', 'same completed']) {
    let intent, response;
    const { owner, trace, rows, controls, calls, submit, close } = await submissionFixture({
      count: 2, observed: stage !== 'other pending',
      beforeOpen(data) {
        response = data.original_response_observations.pop();
        intent = data.original_dispatch_intents.pop();
        if (stage !== 'other pending') data.original_service_requests.pop();
      },
    });
    controls.afterCommit = () => {
      if (!trace.includes('insert original_service_requests')) return;
      controls.afterCommit = null;
      rows.original_dispatch_intents.push(intent);
      if (stage === 'same completed') rows.original_response_observations.push(response);
    };
    try {
      await assert.rejects(submit(), custodyUnknown);
      const { counts } = owner.snapshot();
      assert.equal(counts.retainCalls, 1);
      assert.equal(counts.readbackConfirmations, 0, stage);
      assert.equal(counts.intentWrites, 0, stage);
      assert.equal(counts.quarantineWrites, 1);
      assert.equal(calls.length, 0);
      assert.equal(trace.includes('insert original_dispatch_intents'), false);
      assert.equal(boundaries(trace).includes('ROLLBACK'), false);
    } finally { await close(); }
  }
});

test('V6 honors a quarantine found on original readback without attempting a second latch', async () => {
  const { writer } = await fixture();
  const seed = populateHistory(config, 0).rows;
  seed.original_custody_quarantines = [];
  const initial = writer(config);
  try { initial.latchOriginalRequestCustodyQuarantine({ grantId: serviceKey.grantId }); }
  finally { initial.close(); }

  const { owner, trace, rows, controls, calls, submit, close } = await submissionFixture();
  controls.afterCommit = () => {
    if (!trace.includes('insert original_service_requests')) return;
    controls.afterCommit = null;
    rows.original_custody_quarantines.push(seed.original_custody_quarantines[0]);
  };
  try {
    await assert.rejects(submit(), custodyUnknown);
    const { counts, custodyQuarantine } = owner.snapshot();
    assert.equal(custodyQuarantine.status, 'PERSISTED_UNKNOWN');
    assert.equal(counts.quarantineWrites, 0);
    assert.equal(counts.retainCalls, 1);
    assert.equal(counts.readbackConfirmations, 0);
    assert.equal(counts.intentWrites, 0);
    assert.equal(calls.length, 0);
  } finally { await close(); }
});

test('V6 rechecks the payment checkpoint under the fence write after committed original readback', async () => {
  const { owner, trace, rows, controls, calls, submit, close } = await submissionFixture();
  let commits = 0;
  controls.afterCommit = () => {
    if (!trace.includes('insert original_service_requests') || ++commits !== 2) return;
    controls.afterCommit = null;
    rows.original_payment_checkpoint[0].envelope = otherCheckpoint().serializedCheckpoint;
  };
  try {
    await assert.rejects(submit(), custodyUnknown);
    const { counts, uncertainty } = owner.snapshot();
    assert.equal(commits, 2);
    assert.equal(counts.readbackConfirmations, 1);
    assert.equal(counts.intentWrites, 1);
    assert.equal(uncertainty.custody, true);
    assert.equal(calls.length, 0);
    assert.equal(trace.includes('insert original_dispatch_intents'), false);
    assert.deepEqual(boundaries(trace).slice(-2), ['BEGIN IMMEDIATE', 'ROLLBACK']);
  } finally { await close(); }
});

test('V6 continuity withholds submission and callback completion on a changed checkpoint', async () => {
  for (const stage of ['before admission', 'before retention', 'during callback']) {
    const { owner, trace, rows, controls, calls, submit, close } = await submissionFixture();
    const duringCallback = stage === 'during callback';
    try {
      const pending = duringCallback ? submit() : null;
      const replace = () => { rows.original_payment_checkpoint[0].envelope = otherCheckpoint().serializedCheckpoint; };
      if (stage === 'before retention') {
        let commits = 0;
        controls.afterCommit = () => { if (++commits === 3) replace(); };
      } else replace();
      trace.length = 0;
      const failure = duringCallback
        ? { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_SUBMISSION_OUTCOME_UNKNOWN' } : custodyUnknown;
      await assert.rejects(pending ?? submit(), failure);
      await assert.rejects(submit(), failure);
      assert.equal(calls.length, duringCallback ? 1 : 0);
      assert.equal(owner.snapshot().counts.callbackCompletions, 0);
      assert.equal(rows.original_service_requests.length, duringCallback ? 1 : 0);
      assert.deepEqual(rows.original_response_observations, []);
      assert.deepEqual(rows.original_custody_quarantines, []);
      assert.deepEqual(boundaries(trace), stage === 'before retention'
        ? ['BEGIN', 'COMMIT', 'BEGIN', 'COMMIT', 'BEGIN', 'COMMIT', 'BEGIN IMMEDIATE', 'ROLLBACK']
        : ['BEGIN', 'ROLLBACK']);
    } finally { await close(); }
  }
});

for (const stage of ['during callback', 'after response commit']) {
  test('V6 withholds completion if another grant loses its request ' + stage, async () => {
    const { owner, rows, controls, calls, submit, trace, close } =
      await submissionFixture({ count: 2, grants: 2 });
    const unknown = { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_SUBMISSION_OUTCOME_UNKNOWN' };
    const committed = stage === 'after response commit';
    function loseEarlierRequest() {
      controls.afterCommit = null;
      rows.original_service_requests.shift();
      rows.original_dispatch_intents.shift();
      rows.original_response_observations.shift();
    }
    try {
      const pending = submit();
      assert.equal(calls.length, 1);
      if (committed) {
        controls.afterCommit = () => {
          if (rows.original_response_observations.length === 2) loseEarlierRequest();
        };
      } else loseEarlierRequest();
      await assert.rejects(pending, unknown);
      const { counts, uncertainty } = owner.snapshot();
      assert.equal(uncertainty.submission, true);
      assert.equal(counts.callbackCompletions, 0);
      assert.equal(counts.responseWrites, committed ? 1 : 0);
      assert.equal(counts.responseReadbackConfirmations, 0);
      assert.deepEqual(rows.original_dispatch_intents.map(row => row.grant_id), ['grant.1']);
      assert.deepEqual(rows.original_response_observations.map(row => row.grant_id), committed ? ['grant.1'] : []);
      assert.deepEqual(boundaries(trace).slice(-2), ['BEGIN', 'ROLLBACK']);
      trace.length = 0;
      await assert.rejects(submit(), unknown);
      assert.equal(calls.length, 1);
      assert.deepEqual(trace, []);
    } finally { await close(); }
  });
}

test('V6 direct submission refuses a BOUND payment with historical uncertainty before any write', async () => {
  const { owner, trace, calls, submit, close } = await submissionFixture({
    funding: { revision: 5, ambiguityLatched: true },
  });
  try {
    await assert.rejects(submit(), { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_FUNDING_AMBIGUITY' });
    assert.equal(owner.snapshot().uncertainty.declaredFundingAmbiguitySeen, true);
    assert.equal(owner.snapshot().uncertainty.custody, false);
    assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
    assert.equal(calls.length, 0);
  } finally { await close(); }
});

test('V6 direct submission cannot recreate an original previously seen through recovery', async () => {
  const { owner, key, removeLast, calls, submit, close } = await submissionFixture({ observed: true });
  try {
    assert.equal(owner.readOriginalRecoveryState(key).responseObservation.resultCode, 'result.0');
    removeLast();
    await assert.rejects(submit(), custodyUnknown);
    assert.equal(owner.snapshot().counts.retainCalls, 0);
    assert.equal(owner.snapshot().counts.quarantineWrites, 1);
    assert.equal(calls.length, 0);
  } finally { await close(); }
});

test('V6 refuses fresh submission when a complete original vanished before its first client lookup', async () => {
  const { owner, removeLast, calls, submit, trace, close } = await submissionFixture({ count: 100, observed: true });
  try {
    removeLast();
    const outcome = await submit().then(() => null, error => error.code);
    assert.equal(calls.length, 0);
    assert.equal(outcome, custodyUnknown.code);
    const { counts, uncertainty } = owner.snapshot();
    assert.equal(uncertainty.custody, true);
    assert.equal(counts.retainCalls + counts.intentWrites + counts.dispatchCalls + counts.responseWrites, 0);
    assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
    assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK']);
  } finally { await close(); }
});

test('V6 remembers an original seen only in the selected grant catalog before submission', async () => {
  const { owner, key, removeLast, calls, submit, close } =
    await submissionFixture({ count: 2, grants: 2, observed: true });
  try {
    assert.deepEqual(owner.readOriginalRecoveryKeys().keys, [key]);
    removeLast(); // The other grant still has the same request ID.
    await assert.rejects(submit(), custodyUnknown);
    assert.equal(owner.snapshot().counts.retainCalls, 0);
    assert.equal(owner.snapshot().counts.quarantineWrites, 1);
    assert.equal(calls.length, 0);
  } finally { await close(); }
});

test('V6 read-only history withholds a miss for a listed original without opening a writer', async () => {
  const { clients, trace } = await fixture();
  const { rows } = populateHistory(config, 2, 2);
  rows.original_custody_quarantines = [];
  const reader = clients.openServiceCreditCustodiedSqliteHistoryV6(clientOptions(config));
  try {
    trace.length = 0;
    assert.deepEqual(reader.readOriginalRecoveryKeys().keys, [serviceKey]);
    rows.original_service_requests.shift();
    rows.original_dispatch_intents.shift();
    rows.original_response_observations.shift();
    assert.throws(() => reader.readOriginalRecoveryState(serviceKey), custodyUnknown);
    assert.equal(reader.snapshot().client.owner.uncertainty.custody, true);
    assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
    assert.deepEqual(rows.original_custody_quarantines, []);
  } finally { await assert.rejects(reader.close(), childUnknown); }
});

test('V6 remembers a retained original seen on duplicate or conflicting submission', async () => {
  for (const conflict of [false, true]) {
    const { owner, key, input, removeLast, calls, submit, close } = await submissionFixture({ observed: true });
    try {
      const changed = JSON.stringify({ ...JSON.parse(input.originalRequestJson), maxCostUnits: 2 });
      await assert.rejects(submit(conflict ? { ...input, originalRequestJson: changed } : input),
        { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_' + (conflict ? 'CONFLICT' : 'RECOVERY_REQUIRED') });
      assert.equal(owner.snapshot().uncertainty.custody, false);
      removeLast();
      assert.throws(() => owner.readOriginalRecoveryState(key), custodyUnknown);
      await assert.rejects(submit(), custodyUnknown);
      assert.equal(owner.snapshot().counts.retainCalls, 0);
      assert.equal(owner.snapshot().counts.quarantineWrites, 1);
      assert.equal(calls.length, 0);
    } finally { await close(); }
  }
});

test('V6 detects a missing original in a later catalog even when another key replaces it', async () => {
  const tables = ['original_service_requests', 'original_dispatch_intents', 'original_response_observations'];
  for (const beforeQuarantineRead of [true, false]) {
    let first;
    const { owner, rows, key, close, controls, trace } = await submissionFixture({
      count: 2, observed: true, beforeOpen(data) { first = tables.map(name => data[name].shift()); },
    });
    try {
      assert.deepEqual(owner.readOriginalRecoveryKeys().keys, [key]);
      function replace() {
        controls.afterCommit = null;
        for (const [i, table] of tables.entries()) rows[table][0] = first[i];
      }
      if (beforeQuarantineRead) replace();
      else controls.afterCommit = replace;
      assert.throws(() => owner.readOriginalRecoveryKeys(), custodyUnknown);
      // An unconfirmed quarantine read prevents even an attempted latch.
      const { counts, custodyQuarantine, uncertainty } = owner.snapshot();
      assert.equal(counts.quarantineWrites, beforeQuarantineRead ? 0 : 1);
      assert.equal(counts.quarantineReadbackConfirmations, 0);
      assert.equal(uncertainty.custody, true);
      assert.equal(custodyQuarantine.status, 'PERSISTENCE_UNKNOWN');
      assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
    } finally { await close(); }
  }
});

test('V6 upgrades a catalog entry to an original at capacity and keeps it across later listings', async () => {
  const { owner, rows, key, trace, close } = await submissionFixture({
    count: 100, observed: true,
    beforeOpen(data) {
      data.original_dispatch_intents.pop();
      data.original_response_observations.pop();
    },
  });
  try {
    const keys = owner.readOriginalRecoveryKeys().keys;
    assert.equal(keys.length, 100);
    const original = owner.readOriginal(key);
    assert.equal(owner.readOriginalRecoveryState(key).original.checksum, original.checksum);
    assert.deepEqual(owner.readOriginalRecoveryKeys().keys, keys);
    assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
    const { fundingResourceUrl, paymentHash, network, serviceResourceUrl } = original;
    const changed = captureOriginalServiceRequestCustody({
      originalRequestJson: JSON.stringify({ ...JSON.parse(original.originalRequestJson), maxCostUnits: 2 }),
      originalBodyBase64: '', serviceResourceUrl,
    }, { fundingResourceUrl, paymentHash, network });
    rows.original_service_requests.at(-1).envelope = serializeOriginalServiceRequestCustody(changed);
    assert.throws(() => owner.readOriginal(key), custodyUnknown);
    assert.equal(owner.snapshot().counts.quarantineWrites, 1);
  } finally { await close(); }
});

test('V6 detects lost intent and response observations after a refused duplicate', async () => {
  for (const lost of ['intent', 'response']) {
    const { owner, rows, key, calls, submit, close } = await submissionFixture({ observed: true });
    try {
      await assert.rejects(submit(), { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_RECOVERY_REQUIRED' });
      rows.original_response_observations.pop();
      if (lost === 'intent') rows.original_dispatch_intents.pop();
      assert.throws(() => owner.readOriginalRecoveryState(key), custodyUnknown);
      assert.equal(owner.snapshot().counts.quarantineWrites, 1);
      assert.equal(calls.length, 0);
    } finally { await close(); }
  }
});

test('V6 refuses a newly free slot before retention when the selected grant filled the catalog', async () => {
  const { owner, trace, input, removeLast, calls, submit, close } = await submissionFixture({ count: 4, observed: true });
  const next = { ...input, requestId: 'new', originalRequestJson: JSON.stringify({
    ...JSON.parse(input.originalRequestJson), requestId: 'new',
  }) };
  try {
    assert.equal(owner.readOriginalRecoveryKeys().keys.length, 4);
    await assert.rejects(submit(next), { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_CAPACITY' });
    assert.equal(owner.snapshot().uncertainty.custody, false);
    removeLast();
    await assert.rejects(submit(next), custodyUnknown);
    assert.equal(owner.snapshot().counts.retainCalls, 0);
    assert.equal(trace.includes('insert original_service_requests'), false);
    assert.equal(owner.snapshot().counts.quarantineWrites, 1);
    assert.equal(calls.length, 0);
  } finally { await close(); }
});

test('V6 verifies the fenced original and absence of a response together just before dispatch', async () => {
  for (const change of ['lost intent', 'observed response', 'new revision']) {
    const { owner, rows, response, trace, controls, calls, submit, close } = await submissionFixture();
    let commits = 0;
    controls.afterCommit = () => {
      // Change valid DATA after the fence commit and one independent read.
      if (!trace.includes('insert original_dispatch_intents') || ++commits !== 2) return;
      if (change === 'lost intent') rows.original_dispatch_intents.pop();
      if (change === 'observed response') rows.original_response_observations.push(response);
      if (change === 'new revision') {
        populateHistory(config, 1, 1, null, { revision: 5, ambiguityLatched: true }).rows.original_response_observations.pop();
      }
    };
    try {
      await assert.rejects(submit(), custodyUnknown, change);
      assert.ok(commits >= 2);
      assert.equal(calls.length, 0, change);
      const { counts, uncertainty } = owner.snapshot();
      assert.equal(uncertainty.custody, true);
      assert.equal(uncertainty.submission, false);
      assert.equal(counts.dispatchCalls + counts.responseWrites, 0);
      assert.equal(counts.quarantineWrites, 1);
    } finally { await close(); }
  }
});

test('V6 does not claim a response already recorded while the callback was pending', async () => {
  const { owner, rows, response, calls, submit, close } = await submissionFixture();
  try {
    const pending = submit();
    assert.equal(calls.length, 1);
    rows.original_response_observations.push(response);
    await assert.rejects(pending, { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_SUBMISSION_OUTCOME_UNKNOWN' });
    assert.deepEqual(rows.original_response_observations, [response]);
    const { counts, uncertainty } = owner.snapshot();
    assert.equal(uncertainty.submission, true);
    assert.equal(counts.responseWrites + counts.callbackCompletions, 0);
    assert.equal(counts.quarantineWrites, 1);
  } finally { await close(); }
});

test('V6 withholds callback completion when the response disappears during readback', async () => {
  const { owner, rows, trace, controls, calls, submit, close } = await submissionFixture();
  let commits = 0;
  controls.afterCommit = () => {
    if (trace.includes('insert original_response_observations') && ++commits === 2) {
      rows.original_response_observations.pop();
    }
  };
  try {
    const unknown = { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_SUBMISSION_OUTCOME_UNKNOWN' };
    await assert.rejects(submit(), unknown);
    await assert.rejects(submit(), unknown);
    assert.ok(commits >= 2);
    assert.equal(calls.length, 1);
    const { counts, uncertainty } = owner.snapshot();
    assert.equal(uncertainty.submission, true);
    assert.equal(counts.responseWrites, 1);
    assert.equal(counts.responseReadbackConfirmations + counts.callbackCompletions, 0);
    assert.equal(counts.quarantineWrites, 1);
  } finally { await close(); }
});

test('V5 still confirms an original and response using the separate store reads', async () => {
  const { legacy } = await fixture();
  const selected = { ...config, databasePath: root + '/v5.sqlite' };
  const store = legacy[3](selected);
  const { rows, expected } = populateHistory(selected, 1);
  delete rows.original_payment_checkpoint;
  rows.original_service_requests.pop();
  rows.original_dispatch_intents.pop();
  const response = rows.original_response_observations.pop();
  const { originalRequestJson, resultCode } = expected.requests[0];
  const owner = createServiceCreditCustodiedRequestOwnerV5({
    store, fundingResourceUrl: resourceUrl, custodyPolicy: policy, selectedGrantId: serviceKey.grantId,
  });
  try {
    await owner.submitOriginal({ ...serviceKey, originalRequestJson, originalBodyBase64: '',
      serviceResourceUrl: policy.serviceResourceUrl }, async () => JSON.stringify({ ok: true, resultCode }));
    assert.deepEqual(rows.original_response_observations, [response]);
    const { counts } = owner.snapshot();
    assert.equal(Object.hasOwn(counts, 'recoverySnapshotReads'), false);
    assert.equal(counts.intentReads, 2);
    assert.equal(counts.responseReads, 1);
    assert.equal(counts.callbackCompletions, 1);
  } finally {
    try { await owner.close(); } finally { store.close(); }
  }
});

test('V6 readOriginal returns only the original after checking the same linked history on hits and misses', async () => {
  const { owner, key, input, trace, close } = await submissionFixture({ count: 100, observed: true });
  try {
    const before = owner.snapshot().counts;
    assert.throws(() => owner.readOriginal(key, undefined), { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_INVALID_INPUT' });
    assert.throws(() => owner.readOriginal({ ...key, grantId: 'other' }),
      { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_FOREIGN_GRANT' });
    assert.deepEqual(owner.snapshot().counts, before);
    const original = owner.readOriginal(key);
    assert.equal(original.originalRequestJson, input.originalRequestJson);
    assert.equal(Object.isFrozen(original), true);
    assert.deepEqual(custodyScans(trace), [...oneScan, ...oneScan, ...oneScan]);
    trace.length = 0;
    assert.equal(owner.readOriginal({ ...key, requestId: 'absent' }), null);
    assert.deepEqual(custodyScans(trace), [...oneScan, ...oneScan, ...oneScan]);
    const { counts } = owner.snapshot();
    assert.equal(counts.recoverySnapshotReads - before.recoverySnapshotReads, 2);
    assert.equal(counts.loadReads - before.loadReads, 4);
    assert.equal(counts.recordReads, before.recordReads);
    assert.equal(counts.quarantineReads, before.quarantineReads);
    assert.equal(counts.dispatchCalls + counts.quarantineWrites, 0);
    assert.deepEqual(owner.readOriginalRecoveryState(key).original, original);
  } finally { await close(); }
});

test('V6 readOriginal and full recovery retain the same evidence of prior intent and response', async () => {
  for (const [first, second] of [['readOriginal', 'readOriginalRecoveryState'],
    ['readOriginalRecoveryState', 'readOriginal'], ['readOriginal', 'readOriginal']]) {
    for (const loseIntent of [false, true]) {
      const { owner, key, rows, calls, close } = await submissionFixture({
        observed: true,
        beforeOpen(data) { if (loseIntent) data.original_response_observations.pop(); },
      });
      try {
        assert.ok(owner[first](key));
        if (loseIntent) rows.original_dispatch_intents.pop();
        else rows.original_response_observations.pop();
        assert.throws(() => owner[second](key), custodyUnknown);
        assert.equal(owner.snapshot().counts.quarantineWrites, 1);
        assert.equal(calls.length, 0);
      } finally { await close(); }
    }
  }
});
