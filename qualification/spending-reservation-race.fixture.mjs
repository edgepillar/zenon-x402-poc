// One deterministic stale-writer schedule. The peer reads revision zero
// before the winner opens. No transaction is kept open across the barrier.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createOriginalFundingSpendingReservations } from '../src/original-funding-spending-reservations.js';

export const spendingCases = Object.freeze(['RESERVED', 'UNKNOWN']);

function input(policy, id) {
  return { paymentId: id, originalDigest: 'sha256:' + id.repeat(64), network: policy.network,
    asset: policy.asset, recipient: policy.recipients[0], amount: '1' };
}

function checkRow(backend, policy, status) {
  const revision = status === 'RESERVED' ? 1 : 2;
  const raw = backend.load(policy.accountId);
  assert.deepEqual(JSON.parse(raw), { version: 1, policy, revision, lastDay: 1,
    reservations: [{ ...input(policy, 'a'), reservedDay: 1, status, spentDay: null }] });
  return raw;
}

function expectHeld(journal, request, day, reason) {
  assert.throws(() => journal.reserveSingleOriginal(request, day),
    { message: 'ORIGINAL_FUNDING_SPENDING_' + reason });
  assert.equal(journal.snapshot().held, true);
  assert.throws(() => journal.reserve(request, day), { message: 'ORIGINAL_FUNDING_SPENDING_HELD' });
}

export async function exerciseSpendingWorker(role, status, backend, policy, commitPeer) {
  assert.ok(spendingCases.includes(status));
  const winner = input(policy, 'a'), other = input(policy, 'b');
  const open = () => createOriginalFundingSpendingReservations(policy, backend);
  if (role === 'restart') {
    const retained = checkRow(backend, policy, status);
    for (const request of [winner, other]) {
      const journal = open();
      try {
        const view = journal.inspect(2);
        assert.deepEqual([view.records, view.revision, view.lastDay, view.unresolved,
          view.totalExposure, view.dailyExposure, view.authority],
          [1, status === 'RESERVED' ? 1 : 2, 1, 1, '1', '1', 'NONE']);
        expectHeld(journal, request, 2, 'UNRESOLVED_ORIGINAL');
      } finally { journal.close(); }
      assert.equal(backend.load(policy.accountId), retained);
    }
    return;
  }

  const journal = open();
  try {
    assert.equal(journal.inspect(1).revision, 0);
    if (role === 'stale') {
      await commitPeer();
      // Different requests would both fit the daily budget. Only the
      // live compare-and-swap winner may receive a reservation.
      expectHeld(journal, status === 'RESERVED' ? winner : other, 1, 'CONFLICT');
      checkRow(backend, policy, status);
    } else {
      assert.equal(role, 'winner');
      assert.deepEqual(journal.reserveSingleOriginal(winner, 1),
        { paymentId: winner.paymentId, originalDigest: winner.originalDigest, status: 'RESERVED' });
      checkRow(backend, policy, 'RESERVED');
      if (status === 'UNKNOWN') journal.observe(winner.paymentId, winner.originalDigest, 'UNKNOWN', 1);
      checkRow(backend, policy, status);
    }
  } finally { journal.close(); }
}

// Use the same custody reads and close checks on the memory file owner
// and the Linux adapter. The stale journal may be held after a conflict,
// but the underlying file owner must still return a confirmed close.
export async function exerciseSpendingOwner(role, status, owner, policy, commitPeer) {
  try {
    await exerciseSpendingWorker(role, status, owner.backend, policy, commitPeer);
    for (const key of ['a', 'b']) {
      assert.equal(owner.signerCustody.readSignerRecord(key), null);
      assert.equal(owner.grantQueryCustody.read(key), null);
    }
  } finally {
    assert.equal(owner.revoke(), undefined);
    assert.equal(owner.close(), undefined);
  }
  const view = owner.inspect();
  assert.equal(view.lifecycle, 'CLOSED');
  assert.equal(view.held, false);
  assert.equal(view.databaseOpen, false);
  assert.equal(view.physicalCloseReturned, true);
}

// Never release a worker on a partial ready line or on an early result.
// Byte comparison avoids decoding an invalid byte as an ASCII marker.
export async function readSpendingBarrier(stream, final, onReady) {
  const ready = onReady ? 'EMPTY\n' : '';
  const expected = Buffer.from(ready + final + '\n');
  let offset = 0;
  for await (const chunk of stream) {
    const end = offset + chunk.length;
    assert.ok(Buffer.isBuffer(chunk) && end <= expected.length && chunk.equals(expected.subarray(offset, end)));
    if (offset < ready.length && end >= ready.length) {
      assert.equal(end, ready.length);
      await onReady();
    }
    offset = end;
  }
  assert.equal(offset, expected.length);
}

// A failed or unconfirmed participant must prevent the restart. The
// adapter returns its role only on confirmed close and process exit.
export async function runSpendingRace(status, run) {
  assert.ok(spendingCases.includes(status));
  let entered = false, committed = false;
  const stale = await run('stale', status, async () => {
    assert.equal(entered, false);
    entered = true;
    assert.equal(await run('winner', status), 'winner');
    committed = true;
  });
  assert.equal(stale, 'stale');
  assert.equal(committed, true);
  assert.equal(await run('restart', status), 'restart');
}
