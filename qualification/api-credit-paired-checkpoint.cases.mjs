// The paired owner and backend read core use declared ports or in-memory stores.
import assert from 'node:assert/strict';
import { resultInspectionFixture } from './api-credit-recorded-result-inspection.fixture.mjs';
import { Buffer } from 'node:buffer';
import { canonicalJson } from '../src/canonical.js';
import { editedPayment } from './compare-funding-history.cases.mjs';
import { decodeApiCreditRecordedHistoryProfile, decodeApiCreditRecordedResultProfile } from '../src/api-credit-recovery-inspection-profile.js';
import { runServiceCreditQuarantinedResultInspection, runServiceCreditRecordedHistoryInspectionOwner, runServiceCreditRecordedResultInspectionOwner } from '../src/service-credit-recovery-inspection-owner.js';

const commits = payer => payer.trace.filter(entry => entry === 'COMMIT').length;

// Keep the same independent payment bytes and provider revision. Each
// selected original has a stable local snapshot around its own lookup.
function payerHistory({ fundingRevision = 3, missingResponse, change, refuseFirst, gap = false }) {
  return resultInspectionFixture({
    requestCount: gap ? 3 : 2, selectLast: true, missingResponse, dispatch: { fundingRevision },
    readLocal(r, key) {
      if (gap && key.requestId === r.history[1].original.requestId) return null;
      if (key.requestId !== r.key.requestId) return r.history[0];
      if (!change) return r.local;
      return Object.freeze({ ...r.local, funding: Object.freeze({ ...r.local.funding, ...change }) });
    },
    outcome(receipt, r, expected) {
      if (expected.requestId === r.key.requestId) return receipt;
      if (refuseFirst) return Object.freeze({
        ...receipt, status: 'UNAUTHORIZED', revision: null, originalRequest: null, execution: null, cachedResult: null,
      });
      const request = r.model.getRequest({ grantId: expected.grantId, requestId: expected.requestId });
      const execution = r.executionState.executions.find(row => row.request.requestId === expected.requestId);
      return Object.freeze({ ...receipt, originalRequest: request, execution, cachedResult: request.cachedResult });
    },
  });
}

function inspect(fixture) {
  return runServiceCreditRecordedHistoryInspectionOwner({
    profiles: fixture.profiles(), ports: fixture.recordedPorts, requireOpening: fixture.guard,
  });
}

function fundingSnapshot(status, ambiguityLatched) {
  return resultInspectionFixture({
    readLocal({ local }) {
      const funding = Object.freeze({ ...local.funding, status, ambiguityLatched });
      return Object.freeze({ ...local, funding });
    },
  });
}

export async function checkPairedCheckpoints(test, paired) {
  await test('a single recorded request checks the retained funding block before opening either store', async () => {
    const fixture = await resultInspectionFixture({ absentOriginal: true });
    const { selection } = fixture.raw;
    const stale = editedPayment(selection.originalPayment, tx => { tx.momentumAcknowledged.height++; });
    assert.equal(stale.expectedPins.binding.paymentHash, selection.originalPayment.expectedPins.binding.paymentHash);
    fixture.text = canonicalJson({ ...fixture.raw, selection: { ...selection, originalPayment: stale } });
    // The surrounding frame and external byte pins agree. Even an absent
    // original must not defer the block check to a provider snapshot.
    await assert.rejects(fixture.run(), { stage: 'RECORDED_FUNDING' });
    assert.deepEqual(fixture.trace, []);
    assert.equal(fixture.checkpointReads, 0);
    fixture.text = canonicalJson(fixture.raw);
    assert.equal((await fixture.run()).status, 'CLIENT_ORIGINAL_NOT_RECORDED');
  });

  await test('a missing service history cannot skip the retained funding check', async () => {
    const { fixture, trace, payer } = await paired('matched', 1);
    const { selection, payerOptions, backendOptions, authorizationHeader } = fixture.raw;
    const changed = editedPayment(selection.originalPayment, tx => { tx.amount += '0'; }, true);
    const requests = Array.from({ length: 100 }, (_, i) => ({ requestId: 'missing.' + i, authorizationHeader }));
    const profiles = decodeApiCreditRecordedHistoryProfile(canonicalJson({
      recordedHistoryVersion: 1, selection: { ...selection, originalPayment: changed }, payerOptions, backendOptions, requests,
    }));
    await assert.rejects(runServiceCreditRecordedHistoryInspectionOwner({
      profiles, ports: fixture.recordedPorts, requireOpening: fixture.guard,
    }), { stage: 'RECORDED_FUNDING' });
    assert.deepEqual([trace, payer.trace, fixture.trace], [[], [], []]);
    assert.equal(fixture.backendReads, 0);
  });

  await test('a held result checks its payment before reading quarantine', async () => {
    const { raw, input } = await resultInspectionFixture();
    const { selection } = raw;
    const changed = editedPayment(selection.originalPayment, tx => { tx.data = Buffer.alloc(32).toString('base64'); }, true);
    const profile = decodeApiCreditRecordedResultProfile(canonicalJson({
      ...raw, recoveryInspectionVersion: 2, selection: { ...selection, originalPayment: changed },
      originalRequestJson: input.originalRequestJson,
    }));
    let calls = 0;
    const unexpected = Object.freeze(() => { calls++; });
    const ports = Object.freeze({
      openPayer: unexpected, readCheckpoint: unexpected, readCustody: unexpected, closePayer: unexpected,
      openBackend: unexpected, readExactOriginal: unexpected, readFunding: unexpected, closeBackend: unexpected,
    });
    assert.throws(() => runServiceCreditQuarantinedResultInspection(profile, ports, unexpected), { stage: 'RECORDED_FUNDING' });
    assert.equal(calls, 0);
  });

  await test('contradictory funding status and ambiguity stop the first lookup', async () => {
    for (const [status, ambiguityLatched] of [
      ['OUTCOME_UNKNOWN', false], ['PREPARED', true], ['PAYMENT_REJECTED', true], ['PAYMENT_CONFLICT', true],
    ]) {
      const fixture = await fundingSnapshot(status, ambiguityLatched);
      const before = fixture.model.exportState();
      await assert.rejects(fixture.run(), { stage: 'ORIGINAL_READ' });
      assert.deepEqual([fixture.localReads, fixture.backendReads, fixture.fundingReads], [1, 0, 0]);
      assert.deepEqual([fixture.payerCloseCalls, fixture.backendCloseCalls], [1, 1]);
      assert.deepEqual(fixture.model.exportState(), before);
    }
  });

  await test('a latched bound payment stays uncertain even with a recorded response', async () => {
    for (const [status, ambiguityLatched] of [
      ['BOUND', true], ['ATTEMPT_FENCED', true], ['ATTEMPT_FENCED', false], ['OUTCOME_UNKNOWN', true],
    ]) {
      const fixture = await fundingSnapshot(status, ambiguityLatched);
      const observed = await fixture.run();
      assert.equal(observed.source, 'LOCAL_RESPONSE_AND_BACKEND_CACHE');
      assert.equal(observed.status, 'CLIENT_RECONCILIATION_REQUIRED');
      assert.equal(observed.localReconciliationRequired, true);
      assert.equal(observed.mayDispatchService, false);
      assert.deepEqual([fixture.backendReads, fixture.fundingReads], [1, 1]);
      assert.deepEqual([fixture.payerCloseCalls, fixture.backendCloseCalls], [1, 1]);
    }
  });

  await test('one stopped history cannot cross payer funding revisions even after response loss', async () => {
    for (const missingResponse of [false, true]) {
      for (const fundingRevision of [3, 4]) {
        const fixture = await payerHistory({ missingResponse, fundingRevision });
        const before = fixture.model.exportState();
        if (fundingRevision === 3) {
          const results = await inspect(fixture);
          assert.deepEqual(results.map(result => result.source), [
            'LOCAL_RESPONSE_AND_BACKEND_CACHE',
            missingResponse ? 'BACKEND_CACHE' : 'LOCAL_RESPONSE_AND_BACKEND_CACHE',
          ]);
          assert.deepEqual([fixture.backendReads, fixture.fundingReads], [2, 2]);
        } else {
          await assert.rejects(inspect(fixture), { stage: 'ORIGINAL_READ' });
          assert.deepEqual([fixture.backendReads, fixture.fundingReads], [1, 1]);
        }
        assert.deepEqual([fixture.payerCloseCalls, fixture.backendCloseCalls], [1, 1]);
        assert.deepEqual(fixture.model.exportState(), before);
      }
    }
  });

  await test('a refused lookup still binds the stopped payer before the next provider query', async () => {
    for (const change of [{ ambiguityLatched: true }, { status: 'ATTEMPT_FENCED' }]) {
      const fixture = await payerHistory({ change, refuseFirst: true });
      await assert.rejects(inspect(fixture), { stage: 'ORIGINAL_READ' });
      assert.deepEqual([fixture.backendReads, fixture.fundingReads], [1, 0]);
      assert.deepEqual([fixture.payerCloseCalls, fixture.backendCloseCalls], [1, 1]);
    }
  });

  await test('a missing original never erases an earlier payer observation', async () => {
    for (const fundingRevision of [3, 4]) {
      const fixture = await payerHistory({ gap: true, fundingRevision });
      if (fundingRevision === 3) {
        const results = await inspect(fixture);
        assert.equal(results[1].status, 'CLIENT_ORIGINAL_NOT_RECORDED');
        assert.deepEqual(results.map(row => row.resultAvailable), [true, false, true]);
        assert.deepEqual([fixture.backendReads, fixture.fundingReads], [2, 2]);
      } else {
        await assert.rejects(inspect(fixture), { stage: 'ORIGINAL_READ' });
        assert.deepEqual([fixture.backendReads, fixture.fundingReads], [1, 1]);
      }
      assert.deepEqual([fixture.payerCloseCalls, fixture.backendCloseCalls], [1, 1]);
    }
  });

  await test('paired checkpoint reads preserve the standalone result for hits and lost replies', async () => {
    for (const scenario of ['matched', 'lost response']) {
      const prior = await paired(scenario, 1, { pairedHistory: false });
      const reference = await prior.fixture.run();
      assert.equal(commits(prior.payer), 6 + 6);
      const { fixture, payer } = await paired(scenario, 1);
      const result = await fixture.run();
      assert.deepEqual(result, reference);
      assert.equal(commits(payer), 6 + 4);
      assert.deepEqual([fixture.backendReads, fixture.fundingReads, fixture.backendCloseCalls], [1, 1, 1]);
      assert.equal(result.responseJson === null, scenario === 'lost response');
      assert.equal(result.authority, 'NONE');
    }
  });

  await test('paired checkpoint reads require all independent pins and exact bytes before lookup', async () => {
    const { fixture: source } = await paired('matched', 1);
    const pins = source.packet.expectedPins;
    const fields = Object.keys(pins).flatMap(group => Object.keys(pins[group]).map(key => [group, key]));
    assert.equal(fields.length, 8);
    for (const [group, key] of [...fields, ['bytes']]) {
      const { fixture, payer } = await paired('matched', 1);
      const expectedCheckpointPins = structuredClone(fixture.packet.expectedPins);
      let serializedCheckpoint = fixture.packet.serializedCheckpoint;
      if (group === 'bytes') serializedCheckpoint += ' ';
      else expectedCheckpointPins[group][key] += 'x';
      const manifest = Object.freeze({ ...fixture.manifest(), expectedCheckpointPins });
      await assert.rejects(runServiceCreditRecordedResultInspectionOwner({
        manifest, serializedCheckpoint, authorizationHeader: fixture.raw.authorizationHeader,
        ports: fixture.recordedPorts, requireOpening: fixture.guard,
      }), { stage: 'RECORDED_FUNDING' });
      assert.deepEqual([fixture.trace, payer.trace], [[], []]);
      assert.deepEqual([fixture.backendReads, fixture.fundingReads, fixture.backendCloseCalls], [0, 0, 0]);
    }
  });

  await test('only a stopped reader can join two fresh committed reads to the same checkpoint', async () => {
    const { fixture, payer } = await paired('matched', 1);
    const { databasePath, allowedRoot, fundingResourceUrl, custodyPolicy } = fixture.raw.payerOptions;
    const config = { databasePath, allowedRoot, resourceUrl: fundingResourceUrl, custodyPolicy };
    const { key, packet: { expectedPins } } = fixture;
    const invalid = { code: 'ZENON_FUNDING_PAYER_RECOVERY_STORE_INVALID_INPUT' };
    const writer = payer.writer(config);
    let entered = false;
    try {
      assert.throws(() => writer.readStoppedOriginalAtCheckpointV6(key, expectedPins, () => { entered = true; }), invalid);
      assert.equal(entered, false);
    } finally { writer.close(); }
    const reader = payer.readOnly(config);
    const join = read => reader.readStoppedOriginalAtCheckpointV6(key, expectedPins, read);
    try {
      assert.throws(() => join(() => null), invalid);
      assert.throws(() => join(k => reader.loadWithOriginalRecoverySnapshotV6(k)), invalid);
      const both = k => {
        const { snapshot } = reader.loadWithOriginalRecoverySnapshotV6(k);
        reader.load();
        return snapshot;
      };
      assert.throws(() => join(k => { both(k); return null; }), invalid);
      const { checkpoint } = join(k => {
        assert.throws(() => join(() => null), invalid);
        return both(k);
      });
      assert.deepEqual(checkpoint, reader.getOriginalPaymentCheckpoint(expectedPins));
      assert.throws(() => join(() => null), invalid);
    } finally { reader.close(); }
  });

  await test('paired read checks checkpoint and unrelated custody on both sides of the provider query', async () => {
    for (const completed of [1, 2, 3]) {
      const { fixture, payer } = await paired('matched', 2);
      payer.controls.afterCommit = () => {
        if (commits(payer) !== 6 + completed) return;
        payer.controls.afterCommit = null;
        if (completed === 2) {
          const other = payer.rows.original_response_observations.find(row => row.request_id !== fixture.key.requestId);
          other.envelope += ' ';
        } else payer.rows.original_payment_checkpoint[0].envelope += ' ';
      };
      await assert.rejects(fixture.run(), { stage: 'PAYER_CLOSE' });
      assert.equal(payer.controls.afterCommit, null);
      assert.equal(commits(payer), 6 + completed);
      assert.equal(payer.trace.filter(entry => entry === 'ROLLBACK').length, 1);
      assert.deepEqual([fixture.backendReads, fixture.fundingReads, fixture.backendCloseCalls],
        [completed === 1 ? 0 : 1, 0, 0]);
      assert.deepEqual(fixture.writes, []);
    }
  });

  await test('failed final checkpoint commit withholds both a hit and a miss without retry', async () => {
    for (const missing of [false, true]) {
      const { fixture, payer } = await paired('matched', 1);
      if (missing) {
        for (const name of ['original_service_requests', 'original_dispatch_intents', 'original_response_observations']) {
          assert.equal(payer.rows[name].length, 1);
          payer.rows[name].pop();
        }
      }
      payer.controls.afterCommit = () => {
        if (commits(payer) === 6 + 3) payer.controls.failAt.push('COMMIT');
      };
      await assert.rejects(fixture.run(), { stage: 'PAYER_CLOSE' });
      assert.deepEqual(payer.controls.failAt, ['COMMIT']);
      assert.equal(commits(payer), 6 + 4); // Includes the failed attempt.
      assert.deepEqual(payer.trace.slice(-3), ['COMMIT', 'ROLLBACK', 'close']);
      assert.deepEqual([fixture.backendReads, fixture.fundingReads, fixture.backendCloseCalls], [missing ? 0 : 1, 0, 0]);
    }
  });
}
