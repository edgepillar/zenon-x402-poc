import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';
import { Zenon } from 'znn-typescript-sdk';

import { findProofOfWork, useAllProcessors } from '../src/proof-of-work.js';

test('a proof of work is correct, and the program goes on meanwhile', async () => {
  useAllProcessors();
  assert.equal(Zenon.getPowProvider(), findProofOfWork);
  let steps = 0;
  const clock = setInterval(() => { steps += 1; }, 5);
  for (const difficulty of [1, 2_000_000]) {
    const seed = randomBytes(32), nonce = await findProofOfWork(seed.toString('hex'), difficulty);
    assert.match(nonce, /^[0-9a-f]{16}$/);
    const work = createHash('sha3-256').update(Buffer.from(nonce, 'hex')).update(seed).digest().readBigUInt64LE();
    assert.equal(work >= 2n ** 64n - 2n ** 64n / BigInt(difficulty), true);
  }
  clearInterval(clock);
  assert.equal(steps > 3, true);
});

test('a proof of work that cannot start fails', async () => {
  await assert.rejects(findProofOfWork(null, 1));
});
