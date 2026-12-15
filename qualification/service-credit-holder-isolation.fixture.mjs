// Exercise the same interleaving against memory-backed owners and, in the
// separate durable suite, scoped HTTP sessions on independent SQLite handles.
import assert from 'node:assert/strict';

export async function exerciseHolderOverlap({ store, open, requests, cost, connect }) {
  const [a, b] = requests;
  assert.equal(a.requestId, b.requestId);
  assert.notEqual(a.grantId, b.grantId);
  const initial = store.load();
  const grants = requests.map(r => initial.state.grants.find(g => g.grantId === r.grantId));
  assert.equal(initial.state.grants.length, 2);
  assert.equal(initial.state.requests.length, 0);
  for (const key of ['holderId', 'capabilityCommitment', 'sourceSettlementId', 'transactionId']) {
    assert.notEqual(grants[0][key], grants[1][key], key);
  }

  const codes = ['receipt.first', 'receipt.second'];
  const calls = [];
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const execute = index => async ({ executionId }) => {
    calls.push({ index, executionId });
    if (index === 0) {
      entered.resolve();
      await release.promise;
    }
    return { resultCode: codes[index] };
  };

  function check(snapshot, count, pending) {
    const { ledger, execution } = snapshot;
    const rows = execution.executionState.executions;
    assert.equal(ledger.revision, initial.revision + 3 * count - (pending ? 1 : 0));
    assert.equal(execution.revision, ledger.revision);
    assert.equal(ledger.state.grants.length, 2);
    assert.equal(ledger.state.requests.length, count);
    assert.equal(rows.length, count);
    assert.equal(calls.length, count);
    assert.equal(new Set(calls.map(c => c.executionId)).size, count);
    for (const [index, original] of grants.entries()) {
      const { grantId, totalUnits } = original;
      const grant = ledger.state.grants.find(g => g.grantId === grantId);
      const charged = index < count;
      assert.equal(grant.holderId, original.holderId);
      assert.equal(grant.capabilityCommitment, original.capabilityCommitment);
      assert.equal(grant.totalUnits, totalUnits);
      assert.equal(grant.availableUnits, totalUnits - (charged ? cost : 0));
      assert.equal(grant.heldUnits, charged && pending ? cost : 0);
      assert.equal(grant.consumedUnits, charged && !pending ? cost : 0);
      if (!charged) continue;
      const request = ledger.state.requests.find(r => r.grantId === grantId);
      const row = rows.find(r => r.request.grantId === grantId);
      assert.equal(request.requestId, a.requestId);
      assert.equal(request.costUnits, cost);
      assert.equal(row.request.requestId, request.requestId);
      assert.equal(row.request.requestDigest, request.requestDigest);
      assert.deepEqual(calls[index], { index, executionId: row.executionId });
      assert.equal(request.state, pending ? 'EXECUTING' : 'SUCCEEDED');
      assert.equal(row.terminalClassification, pending ? 'NONE' : 'SUCCEEDED');
      if (pending) assert.equal(request.cachedResult, null);
      else assert.equal(request.cachedResult.resultCode, codes[index]);
    }
  }

  const peer = open();
  let first, second, committed;
  try {
    first = connect(store, 0, execute(0), false);
    second = connect(peer, 1, execute(1), false);
    const running = first.send('SUCCEEDED', codes[0]);
    try {
      await Promise.race([entered.promise, running.then(() => assert.fail('missing first callback'))]);
      const held = peer.getDurableLedgerSnapshot();
      check(held, 1, true);
      await second.send('RECOVERY_REQUIRED');
      assert.deepEqual(peer.getDurableLedgerSnapshot(), held);
      assert.equal(calls.length, 1);
    } finally {
      release.resolve();
      await running;
    }
    check(peer.getDurableLedgerSnapshot(), 1, false);
    // Only an explicit retry after the first terminal commit may start B.
    await second.send('SUCCEEDED', codes[1]);
    committed = peer.getDurableLedgerSnapshot();
    check(committed, 2, false);
  } finally {
    try {
      await Promise.all([first?.close(), second?.close()]);
    } finally {
      try { peer.close(); } finally { store.close(); }
    }
  }

  // Execution owners consume their handle. Give each reader a fresh one.
  for (const index of [1, 0]) {
    const reopened = open();
    try {
      assert.deepEqual(reopened.getDurableLedgerSnapshot(), committed);
      const reader = connect(reopened, index, execute(index), true);
      try {
        await reader.send('CACHED_SUCCESS', codes[index]);
      } finally { await reader.close(); }
      assert.deepEqual(reopened.getDurableLedgerSnapshot(), committed);
      assert.equal(calls.length, 2);
    } finally { reopened.close(); }
  }
}
