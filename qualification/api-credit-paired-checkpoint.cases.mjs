// Real paired owner and backend read core on the two memory stores.
import assert from 'node:assert/strict';
import { runServiceCreditRecordedResultInspectionOwner } from '../src/service-credit-recovery-inspection-owner.js';

const commits = payer => payer.trace.filter(entry => entry === 'COMMIT').length;

export async function checkPairedCheckpoints(test, paired) {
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
      }), { stage: 'ORIGINAL_READ' });
      assert.equal(commits(payer), 6 + 2);
      assert.deepEqual([fixture.backendReads, fixture.fundingReads, fixture.backendCloseCalls], [0, 0, 1]);
      assert.equal(payer.trace.at(-1), 'close');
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
