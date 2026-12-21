import assert from 'node:assert/strict';
import { checkPayerReopens } from '../qualification/sqlite-reopen.fixture.mjs';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { canonicalJson } from '../src/canonical.js';
import {
  captureOriginalServiceDispatchIntent, captureOriginalServiceRequestCustody,
  parseOriginalServiceRequestCustody, snapshotOriginalServiceRequestCustodyPolicy,
  serializeOriginalServiceDispatchIntent, serializeOriginalServiceRequestCustody,
} from '../src/service-credit-original-request-custody-contract.js';
import { fundingPostPreparationInputFixture } from '../qualification/dynamic-plasma-funding-post-input.fixture.mjs';
import { files, databasePort, payerRecoveryFixture, populateHistory } from '../qualification/payer-recovery.fixture.mjs';

const root = '/declared';
const resourceUrl = 'https://payer.synthetic.invalid/funding';
const policy = {
  policyVersion: 1, maxRequests: 4,
  serviceResourceUrl: 'https://payer.synthetic.invalid/service-credit/v1/execute',
};
const config = { databasePath: `${root}/payer.sqlite`, allowedRoot: root, resourceUrl, custodyPolicy: policy };
const relocated = { ...config, databasePath: `${root}/relocated.sqlite` };
const closeFailed = { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CLOSE_FAILED' };
const openFailed = { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_OPEN_FAILED' };
const ownerBusy = { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_OWNER_BUSY' };
const held = { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_API_CREDIT_OWNER_HELD' };
const fixture = (selection = config) => payerRecoveryFixture(selection);

for (const writable of [false, true]) {
  test('two V6 reopens retain file identity and track the owner epoch with writable=' + writable, async () => {
    const { store, trace } = await fixture();
    const file = () => files.get(config.databasePath);
    const epoch = file().meta.owner_epoch;
    checkPayerReopens(store, config, writable, () => writable ? file().inode : structuredClone(file()));
    assert.deepEqual(trace.filter(Array.isArray), Array(2).fill(['open', config.databasePath, !writable]));
    assert.equal(trace.filter(op => op === 'close').length, 2);
    assert.equal(file().meta.owner_epoch, epoch + (writable ? 2 : 0));
  });
}

test('V6 history verifies 100 linked responses in one snapshot without per-row lookups', async () => {
  const selection = { ...config, custodyPolicy: { ...policy, maxRequests: 100 } };
  const { readHistory, trace } = await fixture(selection);
  for (const grants of [1, 2]) {
    trace.length = 0;
    const { expected } = populateHistory(selection, 100, grants);
    const before = structuredClone(files.get(selection.databasePath));
    assert.deepEqual(readHistory(selection), expected);
    assert.deepEqual(files.get(selection.databasePath), before);
    assert.deepEqual(trace.filter(Array.isArray), [['open', selection.databasePath, true]]);
    assert.equal(trace.filter(entry => entry === 'snapshot lookup' || entry === 'live lookup').length, 0);
    assert.deepEqual(trace.filter(entry => ['BEGIN', 'COMMIT', 'close'].includes(entry)), ['BEGIN', 'COMMIT', 'close']);
  }
});

const serviceKey = { grantId: 'grant.0', requestId: 'item.000' };
const boundaries = trace => trace.filter(sql => ['BEGIN', 'BEGIN IMMEDIATE', 'COMMIT', 'ROLLBACK'].includes(sql));
const corrupt = { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CORRUPT' };

test('V6 checks both funding headers on every scan and rebuilds only the needed stopped records', async () => {
  const selection = { ...config, custodyPolicy: { ...policy, maxRequests: 100 } };
  const { readHistory, readOnly, writer, counts } = await payerRecoveryFixture(selection, { countDigests: true });
  function verifyScan(read, linked = 100) {
    for (const key of Object.keys(counts)) counts[key] = 0;
    const result = read();
    assert.deepEqual(counts, { challenge: 1, payment: 1, policy: Number(linked > 0),
      original: linked, intent: linked, response: linked });
    return result;
  }
  for (const grants of [1, 2]) {
    const { rows, expected } = populateHistory(selection, 100, grants);
    verifyScan(() => assert.deepEqual(readHistory(selection), expected));
    rows.payer_recovery_state[0].payment_digest = 'sha256:' + 'a'.repeat(64);
    assert.throws(() => readHistory(selection), corrupt);
  }
  const { rows } = populateHistory(selection, 100, 2);
  const owner = writer(selection);
  try {
    for (const grantId of ['grant.2', 'grant.3']) owner.latchOriginalRequestCustodyQuarantine({ grantId });
  } finally { owner.close(); }
  const reader = verifyScan(() => readOnly(selection));
  try {
    verifyScan(() => assert.equal(reader.load().status, 'BOUND'), 0);
    verifyScan(() => assert.equal(reader.getOriginalRequestCustodyQuarantine({ grantId: 'grant.3' }).grantId, 'grant.3'), 0);
    verifyScan(() => assert.equal(reader.getOriginalRecoverySnapshotV6(serviceKey).responseObservation.resultCode, 'result.0'), 1);
    verifyScan(() => assert.equal(reader.getOriginalRecoverySnapshotV6({
      ...serviceKey, grantId: 'grant.1',
    }).responseObservation.resultCode, 'result.50'), 1);
    verifyScan(() => assert.equal(reader.getOriginalRecoverySnapshotV6({
      ...serviceKey, requestId: 'missing',
    }).original, null), 0);
    verifyScan(() => assert.equal(reader.listOriginalRequestKeys().length, 100));
    verifyScan(() => assert.equal(reader.getOriginalSubmissionSnapshotV6(serviceKey).atCapacity, true));
    rows.payer_recovery_state[0].payment_digest = 'sha256:' + 'a'.repeat(64);
    assert.throws(() => reader.load(), corrupt);
  } finally { reader.close(); }

  files.get(selection.databasePath).policy.max_requests--;
  populateHistory(selection, 4);
  assert.throws(() => readHistory(selection), { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_SCHEMA_UNSUPPORTED' });
});

test('V6 dispatch intent retains canonical bytes for parsed and reordered original records', async () => {
  await fixture();
  const { rows } = populateHistory(config, 1);
  const sha = value => createHash('sha256').update(value).digest('hex');
  const digest = (domain, value) => 'sha256:' + sha('zenon-x402:' + domain + '-v1\0' + canonicalJson(value));
  const text = rows.original_service_requests[0].envelope;
  const original = parseOriginalServiceRequestCustody(text);
  const reordered = Object.freeze(Object.fromEntries(Object.entries(original).reverse()));
  const custodyPolicy = snapshotOriginalServiceRequestCustodyPolicy(policy, resourceUrl);
  const { revision, challenge_digest, payment_digest } = rows.payer_recovery_state[0];
  const binding = { fundingRevision: revision, challengeDigest: challenge_digest, paymentDigest: payment_digest,
    custodyPolicy };
  const core = {
    intentVersion: 1, profile: original.profile, state: 'INTENT_RECORDED',
    grantId: original.grantId, requestId: original.requestId, originalChecksum: original.checksum,
    originalEnvelopeDigest: 'sha256:' + sha(text), fundingResourceUrl: resourceUrl,
    paymentHash: original.paymentHash, network: original.network, fundingRevision: revision,
    challengeDigest: challenge_digest, paymentDigest: payment_digest,
    custodyPolicyDigest: digest('dispatch-intent-policy', policy),
  };
  const expected = canonicalJson({ ...core, checksum: digest('original-dispatch-intent', core) });
  for (const input of [original, reordered, original]) {
    const intent = captureOriginalServiceDispatchIntent(input, binding);
    assert.equal(serializeOriginalServiceDispatchIntent(intent), expected);
  }
  const supplied = { ...policy };
  binding.custodyPolicy = supplied;
  assert.equal(serializeOriginalServiceDispatchIntent(captureOriginalServiceDispatchIntent(original, binding)), expected);
  supplied.maxRequests++;
  const changed = captureOriginalServiceDispatchIntent(original, binding);
  assert.equal(changed.custodyPolicyDigest, digest('dispatch-intent-policy', supplied));
  assert.notEqual(changed.custodyPolicyDigest, core.custodyPolicyDigest);
});

test('V6 rejects foreign origins and unverified copies after computing the policy digest', async () => {
  await fixture();
  const { rows } = populateHistory(config, 1);
  const original = parseOriginalServiceRequestCustody(rows.original_service_requests[0].envelope);
  const { fundingRevision, challengeDigest, paymentDigest } = JSON.parse(rows.original_dispatch_intents[0].envelope);
  const custodyPolicy = snapshotOriginalServiceRequestCustodyPolicy(policy, resourceUrl);
  const binding = { fundingRevision, challengeDigest, paymentDigest, custodyPolicy };
  captureOriginalServiceDispatchIntent(original, binding);
  const foreign = captureOriginalServiceRequestCustody({
    originalRequestJson: original.originalRequestJson, originalBodyBase64: '',
    serviceResourceUrl: 'https://other.invalid/service-credit/v1/execute',
  }, { fundingResourceUrl: 'https://other.invalid/funding', paymentHash: original.paymentHash, network: original.network });
  const rejected = { code: 'service_credit_original_request_custody_rejected' };
  let touches = 0;
  const trap = () => { touches++; throw new Error('unexpected input access'); };
  for (const input of [foreign, Object.freeze({ ...original, requestId: 'other' }),
    Object.freeze({ ...original, checksum: paymentDigest }), new Proxy(original, { get: trap })]) {
    assert.throws(() => captureOriginalServiceDispatchIntent(input, binding), rejected);
  }
  for (const input of [Object.freeze({ ...policy, maxRequests: 0 }), new Proxy(custodyPolicy, { get: trap }),
    Object.freeze({ ...policy, get serviceResourceUrl() { return trap(); } })]) {
    assert.throws(() => captureOriginalServiceDispatchIntent(original, { ...binding, custodyPolicy: input }), rejected);
  }
  assert.equal(touches, 0);
});

test('V6 reuses the checked funding row for quarantines but never releases an uncertain history', async () => {
  const { readFunding, readHistory, counts } = await payerRecoveryFixture(config, { countDigests: true });
  const { rows } = populateHistory(config, 2);
  const { challengeDigest, paymentDigest, paymentHash, network } = JSON.parse(rows.original_dispatch_intents[0].envelope);
  function quarantine(grantId, payment = paymentDigest) {
    const core = {
      custodyQuarantineVersion: 1, scope: 'LOCAL_GRANT_CUSTODY_UNCERTAINTY', grantId,
      fundingResourceUrl: resourceUrl, paymentHash, network, challengeDigest, paymentDigest: payment,
      custodyPolicy: policy, status: 'CUSTODY_OUTCOME_UNKNOWN', authority: 'NONE',
      mayStartPayment: false, maySignPayment: false, mayDispatchService: false,
    };
    const checksum = 'sha256:' + createHash('sha256').update('zenon-x402:grant-custody-quarantine-v1\0')
      .update(canonicalJson(core)).digest('hex');
    return { grant_id: grantId, funding_singleton: 1, envelope: canonicalJson({ ...core, checksum }) };
  }
  rows.original_custody_quarantines = [quarantine('grant.0'), quarantine('grant.1')];
  for (const key of Object.keys(counts)) counts[key] = 0;
  assert.equal(readFunding(config).serviceRecordsAbsent, false);
  assert.deepEqual(counts, { challenge: 1, payment: 1, policy: 1, original: 2, intent: 2, response: 2 });
  assert.throws(() => readHistory(config), corrupt);
  rows.original_custody_quarantines[1] = quarantine('grant.1', 'sha256:' + 'b'.repeat(64));
  assert.throws(() => readFunding(config), corrupt);
});

test('V6 checks the stored policy again after a complete history scan on the same handle', async () => {
  const { readOnly, trace } = await fixture();
  populateHistory(config, 4);
  const reader = readOnly(config);
  try {
    assert.equal(reader.getOriginalRecoverySnapshotV6(serviceKey).responseObservation.resultCode, 'result.0');
    files.get(config.databasePath).policy.max_requests++;
    trace.length = 0;
    assert.throws(() => reader.getOriginalRecoverySnapshotV6(serviceKey), corrupt);
    assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK']);
  } finally { reader.close(); }
});

test('V6 revalidates every link on a fresh snapshot and rolls back inconsistent rows', async () => {
  const { readHistory, readFunding, trace } = await fixture();
  for (const mutate of [
    rows => { rows.original_service_requests[0].payment_hash = 'f'.repeat(64); },
    rows => { rows.original_service_requests[1] = rows.original_service_requests[0]; },
    rows => { rows.original_service_requests.shift(); },
    rows => { rows.original_dispatch_intents.shift(); },
    rows => { rows.payer_recovery_state[0].challenge_digest = 'sha256:' + 'e'.repeat(64); },
    rows => { rows.original_dispatch_intents[0].envelope += ' '; },
    rows => { rows.original_dispatch_intents[0].request_id = 'unlinked'; },
    rows => { rows.original_service_requests[0].network = 'zenon:other'; },
    rows => { rows.original_service_requests[0].service_resource_url += '/other'; },
    rows => { rows.original_dispatch_intents[1] = rows.original_dispatch_intents[0]; },
    rows => { rows.original_dispatch_intents[0].envelope = rows.original_dispatch_intents[2].envelope; },
    rows => { rows.original_response_observations[0].envelope = rows.original_response_observations[2].envelope; },
    rows => { rows.original_response_observations[1] = rows.original_response_observations[0]; },
    rows => { rows.original_response_observations[0].envelope += ' '; },
  ]) {
    const { rows, expected } = populateHistory(config, 4, 2);
    assert.deepEqual(readHistory(config), expected);
    mutate(rows);
    for (const read of [readHistory, readFunding]) {
      trace.length = 0;
      assert.throws(() => read(config), corrupt, String(mutate));
      assert.deepEqual(trace.filter(entry => ['BEGIN', 'COMMIT', 'ROLLBACK', 'close'].includes(entry)),
        ['BEGIN', 'ROLLBACK', 'close']);
    }
  }
});

test('V6 checks the funding binding even for a canonical original with no intent', async () => {
  const { readFunding, trace } = await fixture();
  for (const change of [
    { paymentHash: 'f'.repeat(64) }, { network: 'zenon:other' },
    { fundingResourceUrl: 'https://payer.synthetic.invalid/other' },
    { fundingResourceUrl: 'https://other.invalid/funding',
      serviceResourceUrl: 'https://other.invalid/service-credit/v1/execute' },
  ]) {
    const { rows } = populateHistory(config, 4, 2);
    rows.original_response_observations.pop();
    rows.original_dispatch_intents.pop();
    assert.equal(readFunding(config).serviceRecordsAbsent, false);
    const row = rows.original_service_requests.at(-1);
    const { originalRequestJson, originalBodyBase64, serviceResourceUrl,
      fundingResourceUrl, paymentHash, network } = JSON.parse(row.envelope);
    const { serviceResourceUrl: selectedService = serviceResourceUrl, ...binding } = change;
    const other = captureOriginalServiceRequestCustody({
      originalRequestJson, originalBodyBase64, serviceResourceUrl: selectedService,
    }, { fundingResourceUrl, paymentHash, network, ...binding });
    row.service_resource_url = other.serviceResourceUrl;
    row.envelope = serializeOriginalServiceRequestCustody(other);
    row.payment_hash = other.paymentHash;
    row.network = other.network;
    trace.length = 0;
    assert.throws(() => readFunding(config), corrupt);
    assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK']);
  }
});

test('V6 rejects canonical pending intents for a different funding revision, header or policy', async () => {
  const { readFunding, trace } = await fixture();
  for (const change of [
    { fundingRevision: 4 }, { challengeDigest: 'sha256:' + 'e'.repeat(64) },
    { paymentDigest: 'sha256:' + 'd'.repeat(64) }, { custodyPolicy: { ...policy, maxRequests: 5 } },
  ]) {
    const { rows } = populateHistory(config, 4, 2);
    rows.original_response_observations.pop();
    assert.equal(readFunding(config).serviceRecordsAbsent, false);
    const original = JSON.parse(rows.original_service_requests.at(-1).envelope);
    const row = rows.original_dispatch_intents.at(-1);
    const { fundingRevision, challengeDigest, paymentDigest } = JSON.parse(row.envelope);
    const other = captureOriginalServiceDispatchIntent(original, {
      fundingRevision, challengeDigest, paymentDigest, custodyPolicy: policy, ...change,
    });
    row.envelope = serializeOriginalServiceDispatchIntent(other);
    trace.length = 0;
    assert.throws(() => readFunding(config), corrupt);
    assert.deepEqual(boundaries(trace), ['BEGIN', 'ROLLBACK']);
  }
});

test('V6 permits pending requests in funding snapshots but withholds incomplete history', async () => {
  const { readFunding, readHistory } = await fixture();
  const { rows } = populateHistory(config, 4, 2);
  rows.original_dispatch_intents.shift();
  rows.original_response_observations.splice(0, 2);
  assert.equal(readFunding(config).serviceRecordsAbsent, false);
  assert.throws(() => readHistory(config), corrupt);
});

test('V6 writer uses fresh records after committing its opening transaction', async () => {
  const { writer, trace } = await fixture();
  const { rows } = populateHistory(config, 4, 2);
  const owner = writer(config);
  try {
    assert.equal(trace.includes('snapshot lookup'), false);
    assert.equal(trace.includes('live lookup'), false);
    assert.deepEqual(trace.filter(sql => ['BEGIN', 'BEGIN IMMEDIATE', 'COMMIT', 'ROLLBACK'].includes(sql)),
      ['BEGIN IMMEDIATE', 'COMMIT', 'BEGIN', 'COMMIT']);
    assert.equal(trace.filter(sql => sql === 'scan original_service_requests').length, 2);
    const key = { grantId: 'grant.0', requestId: 'item.000' };
    assert.equal(owner.getOriginalRequest(key).grantId, key.grantId);
    rows.original_dispatch_intents[0].envelope = rows.original_dispatch_intents[2].envelope;
    assert.throws(() => owner.getOriginalRequest(key), corrupt);
  } finally { owner.close(); }
});

function relocateFile() {
  files.set(relocated.databasePath, files.get(config.databasePath));
  files.delete(config.databasePath);
}

for (const opening of ['create', 'writer']) {
  test('a V6 ' + opening + ' keeps its file across a rename until confirmed close', async () => {
    const ports = await payerRecoveryFixture(config, { initialize: opening === 'writer' });
    const { writer, readOnly, readFunding, trace } = ports;
    if (opening === 'writer') populateHistory(config, 2);
    const owner = ports[opening](config);
    try {
      if (opening === 'writer') owner.latchOriginalRequestCustodyQuarantine({ grantId: 'grant.2' });
      relocateFile();
      for (const acquire of [writer, readOnly, readFunding]) {
        assert.throws(() => acquire(relocated), ownerBusy);
      }
      assert.equal(trace.filter(Array.isArray).length, 1);
    } finally { owner.close(); }
    const next = writer(relocated);
    try {
      const quarantine = next.getOriginalRequestCustodyQuarantine({ grantId: 'grant.2' });
      assert.equal(quarantine?.grantId, opening === 'writer' ? 'grant.2' : undefined);
    } finally { next.close(); }
    assert.equal(trace.filter(Array.isArray).length, 2);
  });
}

test('V6 reserves the file before committing the writable owner epoch', async () => {
  const { writer, readFunding, controls, trace } = await fixture();
  let refusal;
  controls.afterCommit = () => {
    controls.afterCommit = null;
    relocateFile();
    try { readFunding(relocated); }
    catch (error) { refusal = error.code; }
    finally {
      files.set(config.databasePath, files.get(relocated.databasePath));
      files.delete(relocated.databasePath);
    }
  };
  writer(config).close();
  assert.equal(refusal, ownerBusy.code);
  assert.equal(trace.filter(Array.isArray).length, 1);
  writer(config).close();
});

test('an uncertain writable V6 close holds the file even under another name', async () => {
  for (const failedOpen of [false, true]) {
    const { writer, readOnly, controls, trace } = await fixture();
    controls.close = () => {};
    if (failedOpen) controls.failAt = ['PRAGMA integrity_check'];
    assert.throws(() => writer(config).close(), closeFailed);
    controls.close = null;
    controls.failAt = [];
    relocateFile();
    assert.throws(() => writer(relocated), ownerBusy);
    assert.throws(() => readOnly(relocated), ownerBusy);
    assert.equal(trace.filter(Array.isArray).length, 1);
    assert.equal(trace.filter(event => event === 'close').length, 1);
  }
});

test('V6 refuses a reentrant writer close while a read is committing', async () => {
  const { writer, controls, trace } = await fixture();
  const owner = writer(config);
  let refusal;
  controls.afterCommit = () => {
    controls.afterCommit = null;
    try { owner.close(); } catch (error) { refusal = error.code; }
  };
  try {
    assert.equal(owner.load(), null);
    assert.equal(refusal, 'ZENON_FUNDING_PAYER_RECOVERY_STORE_REENTRANT_OPERATION');
    assert.equal(trace.includes('close'), false);
    assert.throws(() => writer(config), ownerBusy);
  } finally { owner.close(); }
  writer(config).close();
});

test('V6 admits an independent file while retaining the first owner', async () => {
  const { writer, trace } = await fixture();
  const file = files.get(config.databasePath);
  files.set(relocated.databasePath, { ...structuredClone(file), inode: file.inode + 1n });
  const first = writer(config);
  try {
    const second = writer(relocated);
    try {
      assert.equal(first.load(), null);
      assert.equal(second.load(), null);
    } finally { second.close(); }
    assert.throws(() => writer(config), ownerBusy);
  } finally { first.close(); }
  assert.equal(trace.filter(Array.isArray).length, 2);
});

test('a writable V6 retains its path until the native close is confirmed', async () => {
  const { writer, controls, trace } = await fixture();
  const owner = writer(config);
  controls.close = release => {
    assert.throws(() => owner.close(), closeFailed);
    assert.throws(() => writer(config), ownerBusy);
    release();
  };
  assert.equal(owner.close(), undefined);
  assert.equal(owner.close(), undefined);
  assert.equal(owner.inspectFundingOriginalLifecycle().databaseOpen, false);
  controls.close = null;
  writer(config).close();
  assert.equal(trace.filter(value => value === 'close').length, 2);
});

test('a writable V6 retains an uncertain close without calling SQLite again', async () => {
  let thenReads = 0;
  for (const hooks of [
    { close() { throw new Error('declared close failure'); } },
    { close(release) { release(); return { get then() { thenReads++; } }; } },
    { close() {} },
    { observeOpen() { return null; } },
    { observeOpen() { throw new Error('declared state failure'); } },
  ]) {
    const { writer, controls, trace } = await fixture();
    const owner = writer(config);
    Object.assign(controls, hooks);
    assert.throws(() => owner.close(), closeFailed);
    assert.throws(() => owner.close(), closeFailed);
    assert.equal(owner.inspectFundingOriginalLifecycle().quarantined, true);
    assert.throws(() => writer(config), ownerBusy);
    assert.deepEqual(trace.filter(Array.isArray), [['open', config.databasePath, false]]);
    assert.equal(trace.filter(value => value === 'close').length, 1);
  }
  assert.equal(thenReads, 0);
});

test('only SQLite busy during writable lock acquisition reports an owner conflict', async () => {
  for (const [sql, errcode, expected] of [
    ['PRAGMA synchronous = FULL', 5, ownerBusy],
    ['BEGIN IMMEDIATE', 5, ownerBusy],
    ['BEGIN IMMEDIATE', 261, ownerBusy],
    ['BEGIN IMMEDIATE', 10, openFailed],
    ['BEGIN IMMEDIATE', '5', openFailed],
    ['BEGIN IMMEDIATE', undefined, openFailed],
  ]) {
    const { writer, controls, trace } = await fixture();
    const epoch = files.get(config.databasePath).meta.owner_epoch;
    controls.beforeExec = statement => {
      if (statement === sql) throw Object.assign(new Error(), { code: 'ERR_SQLITE_ERROR', errcode });
    };
    assert.throws(() => writer(config), expected);
    assert.equal(files.get(config.databasePath).meta.owner_epoch, epoch);
    assert.deepEqual(trace.slice(-2), [sql, 'close']);
    controls.beforeExec = null;
    writer(config).close();
  }
});

test('the funding client V1 store distinguishes a busy reopen from an unacknowledged epoch', async () => {
  const options = { databasePath: config.databasePath, allowedRoot: root, resourceUrl };
  const { store, controls, trace } = await payerRecoveryFixture(options, { initialize: false });
  store.createZenonFundingPayerRecoverySqliteStore(options).close();
  trace.length = 0;
  const reopen = () => store.openZenonFundingPayerRecoverySqliteStore(options);
  const epoch = () => files.get(options.databasePath).meta.owner_epoch;
  controls.beforeExec = sql => {
    if (sql === 'BEGIN IMMEDIATE') throw Object.assign(new Error(), { code: 'ERR_SQLITE_ERROR', errcode: 5 });
  };
  assert.throws(reopen, ownerBusy);
  assert.equal(epoch(), 1);
  controls.beforeExec = null;
  controls.afterCommit = () => { throw new Error('lost acknowledgement'); };
  assert.throws(reopen, { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_COMMIT_OUTCOME_UNKNOWN' });
  assert.equal(epoch(), 2);
  assert.equal(trace.filter(sql => sql === 'COMMIT').length, 1);
  assert.equal(trace.filter(sql => sql === 'close').length, 2);
});

test('owner epoch commit failure stays uncertain on either side of the write', async () => {
  for (const committed of [false, true]) {
    const { writer, controls, trace } = await fixture();
    const epoch = files.get(config.databasePath).meta.owner_epoch;
    if (committed) controls.afterCommit = () => { throw new Error('lost acknowledgement'); };
    else controls.failAt = ['COMMIT'];
    assert.throws(() => writer(config), { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_COMMIT_OUTCOME_UNKNOWN' });
    assert.equal(files.get(config.databasePath).meta.owner_epoch, epoch + Number(committed));
    assert.equal(trace.filter(sql => sql === 'COMMIT').length, 1);
    assert.deepEqual(trace.slice(committed ? -2 : -3), committed
      ? ['COMMIT', 'close'] : ['COMMIT', 'ROLLBACK', 'close']);
  }
});

test('owner epoch readback cannot report a competing writer after a confirmed commit', async () => {
  const { writer, controls, trace } = await fixture();
  const epoch = files.get(config.databasePath).meta.owner_epoch;
  controls.beforeExec = sql => {
    if (sql === 'BEGIN') throw Object.assign(new Error(), { code: 'ERR_SQLITE_ERROR', errcode: 5 });
  };
  assert.throws(() => writer(config), openFailed);
  assert.equal(files.get(config.databasePath).meta.owner_epoch, epoch + 1);
  assert.deepEqual(trace.slice(-3), ['COMMIT', 'BEGIN', 'close']);
});

test('rollback failure before the owner epoch update takes precedence over the read error', async () => {
  const { writer, controls, trace } = await fixture();
  controls.failAt = ['PRAGMA integrity_check', 'ROLLBACK'];
  assert.throws(() => writer(config), { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_ROLLBACK_FAILED' });
  assert.deepEqual(trace.slice(-2), ['ROLLBACK', 'close']);
});

test('a failed writable V6 open releases its path only after verified cleanup', async () => {
  for (const closed of [true, false]) {
    const { writer, controls, trace } = await fixture();
    controls.failAt = ['PRAGMA integrity_check'];
    if (!closed) controls.close = () => {};
    assert.throws(() => writer(config), closed ? openFailed : closeFailed);
    assert.equal(trace.filter(value => value === 'ROLLBACK').length, 1);
    assert.equal(trace.filter(value => value === 'close').length, 1);
    controls.failAt = [];
    controls.close = null;
    if (closed) writer(config).close();
    else assert.throws(() => writer(config), ownerBusy);
    assert.equal(trace.filter(Array.isArray).length, closed ? 2 : 1);
  }
});

test('fresh payer creation closes each descriptor once and keeps uncertain files reserved', async () => {
  for (const managed of [false, true]) {
    for (const target of [config.databasePath, root]) {
      for (const outcome of ['throw', 'unexpected return', 'sync and close fail']) {
        const { store, controls, create, writer, trace } = await payerRecoveryFixture(config, { initialize: false });
        const closes = [];
        controls.closeFile = path => {
          closes.push(path);
          if (path !== target) return;
          if (outcome === 'unexpected return') return false;
          throw new Error('declared descriptor close failure');
        };
        databasePort.fsync = path => {
          if (path === target && outcome === 'sync and close fail') throw new Error('declared sync failure');
        };
        function allocate(path) {
          files.set(path, { inode: 2n, size: 0n, rows: {} });
          return '1:2:1';
        }
        const open = managed
          ? () => store.createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6WithAllocator(config, allocate)
          : () => create(config);
        let failure;
        try { open(); }
        catch (error) { failure = error; }
        finally { delete databasePort.fsync; }
        assert.deepEqual(closes, target === root ? [config.databasePath, root] : [config.databasePath]);
        assert.equal(failure?.code, closeFailed.code);
        assert.equal(trace.filter(entry => entry === 'close').length, Number(target === root));
        assert.throws(() => writer(config), ownerBusy);
        relocateFile();
        assert.throws(() => writer(relocated), ownerBusy);
        assert.equal(trace.filter(Array.isArray).length, Number(target === root));
      }
    }
  }
});

test('V1 distinguishes file sync failure from uncertain close and never reuses the incomplete file', async () => {
  const options = { databasePath: config.databasePath, allowedRoot: root, resourceUrl };
  for (const confirmed of [true, false]) {
    const { store, controls, trace } = await payerRecoveryFixture(options, { initialize: false });
    const opens = () => store.openZenonFundingPayerRecoverySqliteStore(options);
    const closes = [];
    controls.closeFile = path => {
      closes.push(path);
      if (!confirmed) throw new Error('declared close failure');
    };
    databasePort.fsync = () => { throw new Error('declared sync failure'); };
    try {
      assert.throws(() => store.createZenonFundingPayerRecoverySqliteStore(options),
        confirmed ? { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_CREATE_FAILED' } : closeFailed);
    } finally { delete databasePort.fsync; }
    assert.deepEqual(closes, [options.databasePath]);
    const file = files.get(options.databasePath);
    assert.throws(opens, confirmed ? { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_SCHEMA_UNSUPPORTED' } : ownerBusy);
    assert.equal(files.get(options.databasePath), file);
    assert.equal(file.meta, undefined);
    assert.deepEqual(trace.filter(Array.isArray), []);
  }
});

test('a failed header or journal close keeps both path and file reserved before SQLite entry', async () => {
  const journal = config.databasePath + '-journal';
  for (const path of [config.databasePath, journal]) {
    for (const outcome of ['throw', 'unexpected return']) {
      const { readOnly, controls, writer, trace } = await fixture();
      if (path === journal) files.set(journal, { inode: 3n, size: 0n });
      let closes = 0;
      controls.closeFile = name => {
        if (name !== path) return;
        closes++;
        if (outcome === 'throw') throw new Error('declared descriptor close failure');
        return false;
      };
      assert.throws(() => readOnly(config), closeFailed);
      assert.throws(() => writer(config), ownerBusy);
      relocateFile();
      assert.throws(() => writer(relocated), ownerBusy);
      assert.equal(closes, 1);
      assert.deepEqual(trace.filter(Array.isArray), []);
    }
  }
});

test('funding snapshots require every journal close, including the scan after database close', async () => {
  const journal = config.databasePath + '-journal';
  for (const failAt of [2, 3, 4, null]) {
    const { readFunding, controls, writer, trace } = await fixture();
    populateHistory(config, 0);
    files.set(journal, { inode: 3n, size: 0n });
    let closes = 0;
    controls.closeFile = path => {
      if (path === journal && ++closes === failAt) throw new Error('declared journal close failure');
    };
    if (failAt === null) assert.equal(readFunding(config).status, 'BOUND');
    else assert.throws(() => readFunding(config), closeFailed);
    assert.equal(trace.filter(entry => entry === 'close').length, 1);
    assert.equal(closes, failAt ?? 4);
    if (failAt === null) writer(config).close();
    else assert.throws(() => writer(config), ownerBusy);
  }
});

test('closing the reader cannot resolve an uncertain journal descriptor close', async () => {
  const journal = config.databasePath + '-journal';
  for (const failAt of [1, 2]) {
    const { readOnly, controls, writer, trace } = await fixture();
    files.set(journal, { inode: 3n, size: 0n });
    const reader = readOnly(config);
    trace.length = 0;
    let closes = 0;
    controls.closeFile = path => {
      if (path === journal && ++closes === failAt) throw new Error('declared journal close failure');
    };
    assert.throws(() => reader.load(), closeFailed);
    assert.deepEqual(boundaries(trace), failAt === 1 ? [] : ['BEGIN', 'COMMIT']);
    assert.equal(reader.inspectFundingOriginalLifecycle().quarantined, true);
    assert.throws(() => reader.close(), closeFailed);
    assert.throws(() => reader.close(), closeFailed);
    assert.equal(trace.filter(entry => entry === 'close').length, 1);
    assert.equal(closes, failAt);
    assert.throws(() => writer(config), ownerBusy);
    relocateFile();
    assert.throws(() => writer(relocated), ownerBusy);
  }
});

test('a failed writable V6 directory sync releases its path only after verified cleanup', async () => {
  const selected = { ...config, databasePath: `${root}/new-payer.sqlite` };
  const syncFailed = { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_DIRECTORY_SYNC_FAILED' };
  for (const outcome of ['closed', 'open', 'state unavailable']) {
    const { create, writer, controls, trace } = await fixture();
    if (outcome === 'open') controls.close = () => {};
    databasePort.fsync = path => {
      if (path !== root) return;
      if (outcome === 'state unavailable') {
        controls.observeOpen = () => { throw new Error('declared state failure'); };
      }
      throw new Error('declared parent sync failure');
    };
    try {
      assert.throws(() => create(selected), outcome === 'closed' ? syncFailed : closeFailed);
    } finally {
      delete databasePort.fsync;
    }
    assert.equal(trace.filter(value => value === 'close').length, outcome === 'state unavailable' ? 0 : 1);
    controls.close = null;
    if (outcome === 'closed') writer(selected).close();
    else assert.throws(() => writer(selected), ownerBusy);
    assert.equal(trace.filter(Array.isArray).length, outcome === 'closed' ? 2 : 1);
  }
});

test('V6 releases the original file for a new owner after a verified close', async () => {
  const { readOnly, writer, trace } = await fixture();
  const reader = readOnly(config);
  relocateFile();
  assert.throws(() => writer(relocated), ownerBusy);
  assert.throws(() => readOnly(relocated), ownerBusy);
  assert.equal(reader.close(), undefined);
  assert.equal(reader.close(), undefined);
  assert.equal(trace.filter(value => value === 'close').length, 1);
  writer(relocated).close();
  assert.deepEqual(trace.filter(Array.isArray), [
    ['open', config.databasePath, true],
    ['open', relocated.databasePath, false],
  ]);
});

for (const [name, onClose] of [
  ['throws', () => { throw new Error('declared close failure'); }],
  ['returns a value', release => { release(); return false; }],
  ['leaves the connection open', () => {}],
]) {
  test(`V6 close that ${name} holds the path and inode without another native call`, async () => {
    const { readOnly, writer, controls, trace } = await fixture();
    const reader = readOnly(config);
    controls.close = onClose;
    assert.throws(() => reader.close(), closeFailed);
    assert.throws(() => reader.close(), closeFailed);
    assert.equal(reader.inspectFundingOriginalLifecycle().quarantined, true);
    assert.throws(() => readOnly(config), ownerBusy);
    relocateFile();
    assert.throws(() => writer(relocated), ownerBusy);
    assert.deepEqual(trace.filter(Array.isArray), [['open', config.databasePath, true]]);
    assert.equal(trace.filter(value => value === 'close').length, 1);
  });
}

test('a reentrant close cannot report success while the native receipt is pending', async () => {
  const { readOnly, controls, trace } = await fixture();
  const reader = readOnly(config);
  let reentrantError;
  controls.close = release => {
    try { reader.close(); } catch (error) { reentrantError = error.code; }
    release();
  };
  assert.equal(reader.close(), undefined);
  assert.equal(reentrantError, closeFailed.code);
  assert.equal(trace.filter(value => value === 'close').length, 1);
});

test('funding inspection holds the original when rollback leaves its transaction active', async () => {
  const { readFunding, writer, controls, trace } = await fixture();
  controls.failAt = ['PRAGMA integrity_check', 'ROLLBACK'];
  assert.throws(() => readFunding(config), closeFailed);
  relocateFile();
  assert.throws(() => writer(relocated), ownerBusy);
  assert.throws(() => readFunding(relocated), held);
  assert.equal(trace.filter(value => value === 'ROLLBACK').length, 1);
  assert.equal(trace.includes('close'), false);
});

test('known funding snapshot closure releases the path for a later inspection', async () => {
  const { readFunding, trace } = await fixture();
  const first = readFunding(config);
  assert.equal(first.status, 'ABSENT');
  assert.deepEqual(readFunding(config), first);
  assert.equal(trace.filter(value => value === 'close').length, 2);
  assert.deepEqual(trace.filter(Array.isArray), [
    ['open', config.databasePath, true],
    ['open', config.databasePath, true],
  ]);
});

test('the recorded payer client can read the original checkpoint without advancing the epoch or dispatching', async () => {
  const { clients, readFunding, trace } = await payerRecoveryFixture(config, { withClients: true });
  populateHistory(config, 2);
  const checkpoint = fundingPostPreparationInputFixture({ resourceUrl }).checkpoint();
  const before = structuredClone(files.get(config.databasePath));
  const client = clients.openServiceCreditCustodiedSqliteHistoryV6({
    databasePath: config.databasePath, allowedRoot: root, fundingResourceUrl: resourceUrl, custodyPolicy: policy,
    selectedGrantId: 'grant.0', deadlineMs: 1000, requestImpl: () => assert.fail('unexpected dispatch'),
  });
  try {
    assert.equal(Object.hasOwn(client, 'submitOriginal'), false);
    assert.deepEqual(client.readOriginalPaymentCheckpoint(checkpoint.expectedPins), JSON.parse(checkpoint.serializedCheckpoint));
    const key = { grantId: 'grant.0', requestId: 'item.001' };
    const state = client.readOriginalRecoveryState(key);
    assert.equal(state.responseObservation.resultCode, 'result.1');
    assert.equal(state.authority, 'NONE');
    assert.throws(() => client.readOriginalRecoveryState({ ...key, grantId: 'grant.1' }),
      { code: 'SERVICE_CREDIT_CUSTODIED_REQUEST_OWNER_FOREIGN_GRANT' });
    assert.deepEqual(client.readOriginalPaymentCheckpoint(checkpoint.expectedPins), JSON.parse(checkpoint.serializedCheckpoint));
  } finally {
    await client.close();
  }
  assert.equal(client.snapshot().resource.storeCloseOutcome, 'RETURNED');
  assert.equal(readFunding(config).serializedCheckpoint, checkpoint.serializedCheckpoint);
  assert.deepEqual(files.get(config.databasePath), before);
  assert.deepEqual(trace.filter(Array.isArray), Array(2).fill(['open', config.databasePath, true]));
  assert.equal(trace.filter(event => event === 'close').length, 2);
});

test('recorded payer inspection refuses a write and a changed owner epoch', async () => {
  const { readOnly, trace } = await fixture();
  populateHistory(config, 2);
  const reader = readOnly(config);
  try {
    assert.throws(() => reader.recoverAfterRestart(), { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_READ_ONLY' });
    assert.equal(reader.load().status, 'BOUND');
    files.get(config.databasePath).meta.owner_epoch++;
    assert.throws(() => reader.load(), corrupt);
    assert.equal(reader.inspectFundingOriginalLifecycle().quarantined, true);
    assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
  } finally {
    reader.close();
  }
});

for (const [version, suffix] of [
  [1, 'SqliteStore'],
  [2, 'CustodySqliteStoreV2'],
  [3, 'DispatchIntentSqliteStoreV3'],
  [4, 'CustodyQuarantineSqliteStoreV4'],
  [5, 'ResponseObservationSqliteStoreV5'],
]) {
  test(`V${version} releases only a confirmed writable owner`, async () => {
    const { store, controls, trace } = await fixture();
    const options = { databasePath: `${root}/v${version}.sqlite`, allowedRoot: root, resourceUrl };
    if (version > 1) options.custodyPolicy = policy;
    const create = store[`createZenonFundingPayerRecovery${suffix}`];
    const open = store[`openZenonFundingPayerRecovery${suffix}`];
    create(options).close();
    const owner = open(options);
    controls.close = () => {};
    assert.throws(() => owner.close(), closeFailed);
    assert.throws(() => owner.close(), closeFailed);
    assert.throws(() => open(options), ownerBusy);
    files.set(relocated.databasePath, files.get(options.databasePath));
    files.delete(options.databasePath);
    assert.throws(() => open({ ...options, databasePath: relocated.databasePath }), ownerBusy);
    assert.equal(trace.filter(Array.isArray).length, 2);
    assert.equal(trace.filter(value => value === 'close').length, 2);
  });
}
