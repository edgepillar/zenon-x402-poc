import assert from 'node:assert/strict';
import { issuedExecutionReceiptCode } from '../src/service-credit-execution-receipt.js';

// Keep a spare execution slot. The competing request must lose on the
// outstanding execution first, then on credit, never on history capacity.
export async function exerciseLastUnitOverlap({ store, open, connect, prices }) {
  const initial = store.getDurableLedgerSnapshot();
  const [grant] = initial.ledger.state.grants;
  assert.equal(initial.ledger.state.grants.length, 1);
  assert.equal(grant.totalUnits, 100);
  assert.ok(initial.execution.executionState.capacity > grant.totalUnits);
  const originals = Array.from({ length: 100 }, (_, i) => 'request.unit.' + (i + 1));
  const contender = 'request.unit.101';
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const executions = [];
  async function execute({ executionId }) {
    executions.push(executionId);
    if (executions.length === 100) {
      entered.resolve();
      await release.promise;
    }
    return { resultCode: issuedExecutionReceiptCode(executionId) };
  }

  function check({ ledger, execution }, consumed, held) {
    const count = consumed + held;
    const state = execution.executionState;
    assert.equal(ledger.revision, initial.ledger.revision + 3 * consumed + 2 * held);
    assert.equal(execution.revision, ledger.revision);
    assert.deepEqual(state.generation, initial.execution.executionState.generation);
    assert.equal(executions.length, count);
    assert.equal(new Set(executions).size, count);
    assert.equal(ledger.state.grants.length, 1);
    const [current] = ledger.state.grants;
    assert.equal(current.grantId, grant.grantId);
    assert.equal(current.totalUnits, 100);
    assert.equal(current.availableUnits, 100 - count);
    assert.equal(current.heldUnits, held);
    assert.equal(current.consumedUnits, consumed);
    assert.equal(ledger.state.requests.length, count);
    assert.equal(state.executions.length, count);
    const requests = new Map(ledger.state.requests.map(row => [row.requestId, row]));
    const rows = new Map(state.executions.map(row => [row.request.requestId, row]));
    for (const [i, id] of originals.slice(0, count).entries()) {
      const request = requests.get(id);
      const row = rows.get(id);
      assert.equal(request.grantId, grant.grantId);
      assert.equal(request.costUnits, 1);
      assert.equal(row.request.grantId, grant.grantId);
      assert.equal(row.request.requestDigest, request.requestDigest);
      assert.equal(row.generationId, state.generation.generationId);
      assert.equal(row.executionId, executions[i]);
      assert.equal(request.state, i < consumed ? 'SUCCEEDED' : 'EXECUTING');
      assert.equal(row.terminalClassification, i < consumed ? 'SUCCEEDED' : 'NONE');
      if (i < consumed) assert.equal(request.cachedResult.resultCode, issuedExecutionReceiptCode(executions[i]));
      else assert.equal(request.cachedResult, null);
    }
  }

  check(initial, 0, 0);
  // One writer per prefix. Returning to an owner after a peer commit
  // would trip revision fencing. Each session stays below 64 starts
  // even when the entire prefix fits inside one HTTP admission window.
  let prefix, halfway;
  try {
    prefix = connect(store, execute);
    for (const id of originals.slice(0, 50)) await prefix.send(id, 'SUCCEEDED');
    halfway = store.getDurableLedgerSnapshot();
    check(halfway, 50, 0);
  } finally {
    try { await prefix?.close(); } finally { store.close(); }
  }

  const writer = open();
  let peer, first, second, committed;
  try {
    assert.deepEqual(writer.getDurableLedgerSnapshot(), halfway);
    peer = open();
    first = connect(writer, execute);
    second = connect(peer, execute);
    for (const id of originals.slice(50, -1)) await first.send(id, 'SUCCEEDED');
    check(peer.getDurableLedgerSnapshot(), 99, 0);
    const running = first.send(originals[99], 'SUCCEEDED');
    try {
      await Promise.race([entered.promise, running.then(() => assert.fail('missing last callback'))]);
      const held = peer.getDurableLedgerSnapshot();
      check(held, 99, 1);
      await second.send(contender, 'RECOVERY_REQUIRED');
      assert.equal(prices(), 100);
      assert.equal(executions.length, 100);
      assert.deepEqual(peer.getDurableLedgerSnapshot(), held);
    } finally {
      release.resolve();
      await running;
    }
    committed = peer.getDurableLedgerSnapshot();
    check(committed, 100, 0);
    await second.send(contender, 'EXHAUSTED');
    assert.equal(prices(), 101);
    assert.equal(executions.length, 100);
    assert.deepEqual(peer.getDurableLedgerSnapshot(), committed);
  } finally {
    try { await Promise.all([first?.close(), second?.close()]); }
    finally { try { peer?.close(); } finally { writer.close(); } }
  }

  const reopened = open();
  try {
    assert.deepEqual(reopened.getDurableLedgerSnapshot(), committed);
    const fresh = connect(reopened, execute);
    try {
      await fresh.send(contender, 'EXHAUSTED');
      assert.equal(prices(), 102);
      for (const id of [originals[99], originals[0]]) await fresh.send(id, 'CACHED_SUCCESS');
      assert.equal(prices(), 102);
      assert.equal(executions.length, 100);
      assert.deepEqual(reopened.getDurableLedgerSnapshot(), committed);
    } finally { await fresh.close(); }
  } finally { reopened.close(); }
}
