// Model disagreement between completed reads at the owner boundary.
// Both stores use memory ports. No persisted row or envelope is edited.
import assert from 'node:assert/strict';

function checkClosed({ fixture, trace, payer, row, initial, before }) {
  assert.deepEqual([fixture.backendReads, fixture.fundingReads, fixture.backendCloseCalls], [1, 1, 1]);
  assert.equal(payer.trace.at(-1), 'close');
  assert.equal(trace.at(-1), 'close');
  assert.equal(row.envelope, initial);
  assert.deepEqual(payer.rows, before.rows);
}

export async function checkSingleCharges(test, paired, changeGrant) {
  await test('single inspection accepts a partial selection with a multi-unit charge', async () => {
    const pair = await paired('two units', 3);
    const { fixture } = pair;
    assert.equal(fixture.model.getGrant(fixture.key.grantId).consumedUnits, 6);
    const result = await fixture.run();
    assert.deepEqual(result.cachedResult, fixture.model.getRequest(fixture.key).cachedResult);
    assert.equal(result.responseJson, fixture.local.responseObservation.responseJson);
    assert.equal(result.authority, 'NONE');
    checkClosed(pair);
  });

  await test('single inspection checks charged units against consumed credit', async () => {
    const pair = await paired('two units', 3);
    // The counters still sum to 100, but one consumed unit cannot cover two.
    changeGrant(pair.fixture, () => ({ consumedUnits: 1, availableUnits: 99 }));
    await assert.rejects(pair.fixture.run(), { stage: 'RECORDED_FUNDING' });
    checkClosed(pair);
  });

  await test('single cache-only inspection requires conserved grant balances', async () => {
    const pair = await paired('lost response', 1);
    assert.equal(pair.payer.rows.original_response_observations.length, 0);
    changeGrant(pair.fixture, () => ({ heldUnits: 1 }));
    await assert.rejects(pair.fixture.run(), { stage: 'RECORDED_FUNDING' });
    checkClosed(pair);
  });

  await test('single inspection withholds a receipt linked to a different issued execution', async () => {
    for (const scenario of ['matched', 'lost response']) {
      // Keep the cache, commitment and any payer receipt in agreement.
      // Only the ID on the execution read belongs to a different original.
      const pair = await paired(scenario, 2, { otherIssuedExecution: true });
      const { fixture, payer } = pair;
      assert.equal(payer.rows.original_response_observations.length, scenario === 'matched' ? 2 : 1);
      const result = await fixture.coordinate();
      assert.equal(result.status, 'CLOSE_UNKNOWN');
      assert.deepEqual(fixture.writes, []);
      assert.equal(fixture.channelCloses, 1);
      checkClosed(pair);
    }
  });
}
