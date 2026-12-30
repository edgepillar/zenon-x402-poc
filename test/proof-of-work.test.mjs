import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { Address, Zenon } from 'znn-typescript-sdk';

import { findProofOfWork, prepareProofOfWork, useAllProcessors } from '../src/proof-of-work.js';
import { searchProgram } from '../src/proof-of-work-program.js';

const sha3 = (...parts) => createHash('sha3-256').update(Buffer.concat(parts)).digest();
const targetOf = difficulty => 2n ** 64n - 2n ** 64n / BigInt(difficulty);
const open = program => {
  const { search } = new WebAssembly.Instance(new WebAssembly.Module(program)).exports;
  return (start, tries, hash, target) => (
    BigInt.asUintN(64, search(start, tries, ...[0, 8, 16, 24].map(at => hash.readBigUInt64LE(at)), target))
  );
};
const toBytes = nonce => {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(BigInt.asUintN(64, nonce));
  return bytes;
};

test('a proof of work is correct, and the program goes on meanwhile', async () => {
  useAllProcessors();
  assert.equal(Zenon.getPowProvider(), findProofOfWork);
  for (const difficulty of [1, ...Array(10).fill(1_000), 10_000_000]) {
    let steps = 0;
    const clock = setInterval(() => { steps += 1; }, 5), from = performance.now();
    const seed = randomBytes(32), nonce = await findProofOfWork(seed.toString('hex'), difficulty);
    const passed = performance.now() - from;
    clearInterval(clock);
    assert.match(nonce, /^[0-9a-f]{16}$/);
    assert.equal(sha3(Buffer.from(nonce, 'hex'), seed).readBigUInt64LE() >= targetOf(difficulty), true);
    // A search in this thread would have stopped the clock.
    assert.equal(steps > 0 || passed < 500, true);
  }
});

test('each program finds the first good nonce, as the sha3 of Node does', t => {
  const programs = { arm64: searchProgram('arm64'), others: searchProgram('x64') };
  const validate = t.mock.method(WebAssembly, 'validate', () => false);
  programs.withoutVectors = searchProgram();
  validate.mock.restore();
  assert.equal(new Set(Object.values(programs).map(program => program.length)).size, 3);

  for (const [name, program] of Object.entries(programs)) {
    const search = open(program);
    for (let round = 0; round < 30; round += 1) {
      const target = targetOf(50);
      let hash;
      // The last number of 8 bytes also means that there is no good nonce, so it must not be one here.
      do hash = randomBytes(32); while (sha3(toBytes(-1n), hash).readBigUInt64LE() >= target);
      // The third start goes past the end of these numbers.
      const start = round === 2 ? 2n ** 64n - 4n : randomBytes(8).readBigUInt64LE();
      let expected = start;
      while (sha3(toBytes(expected), hash).readBigUInt64LE() < target) expected += 1n;
      assert.equal(search(start, 10_000, hash, target), BigInt.asUintN(64, expected), name);
      // The value itself reaches the target, and one more does not.
      const value = sha3(toBytes(expected), hash).readBigUInt64LE();
      assert.equal(search(expected, 1, hash, value), BigInt.asUintN(64, expected), name);
      assert.notEqual(search(expected, 1, hash, value + 1n), BigInt.asUintN(64, expected), name);
    }
    assert.equal(search(5n, 9_000, randomBytes(32), 2n ** 64n - 1n), 2n ** 64n - 1n, `${name} gives up`);
  }
});

test('the program agrees with the public testnet about a real block', () => {
  const record = new URL('../docs/evidence/first-payment-2026-12-23.json', import.meta.url);
  const { block } = JSON.parse(readFileSync(record, 'utf8'));
  const hash = sha3(Address.parse(block.address).getBytes(), Buffer.from(block.previousHash, 'hex'));
  const nonce = Buffer.from(block.nonce, 'hex').readBigUInt64LE();
  assert.equal(open(searchProgram())(nonce - 1_000n, 3_000, hash, targetOf(block.difficulty)), nonce);
});

test('a proof of work that cannot start fails', async () => {
  await assert.rejects(findProofOfWork(null, 1));
  // The next attempt starts again.
  const place = randomBytes(32).toString('hex');
  await assert.rejects(findProofOfWork(place, 1.5));
  assert.match(await findProofOfWork(place, 1), /^[0-9a-f]{16}$/);
});

test('two blocks for the same place use the same work', async () => {
  // Two searches start at random, so they would find different nonces.
  const [place, other] = [32, 32].map(length => randomBytes(length).toString('hex')), nonce = await findProofOfWork(place, 1_000);
  assert.deepEqual([await findProofOfWork(place, 1_000), await findProofOfWork(place, 10)], [nonce, nonce]);
  const harder = await findProofOfWork(place, 100_000);
  assert.equal(sha3(Buffer.from(harder, 'hex'), Buffer.from(place, 'hex')).readBigUInt64LE() >= targetOf(100_000), true);
  const both = [findProofOfWork(other, 1_000), findProofOfWork(other, 1_000)];
  assert.equal(await both[0], await both[1]);
});

const { address, hash, previousHash, difficulty, nonce } = JSON.parse(
  readFileSync(new URL('../docs/evidence/first-payment-2026-12-23.json', import.meta.url), 'utf8'),
).block;

test('the work for the next payment is ready before somebody asks for it', { timeout: 120_000 }, async () => {
  prepareProofOfWork({ address, hash, difficulty: 0 });
  // A slow computer needs more time for it, so each try waits longer. A search has to start its programs first, which a ready one does not.
  for (const seconds of [3, 6, 12, 24]) {
    const last = randomBytes(32).toString('hex'), place = sha3(Address.parse(address).getBytes(), Buffer.from(last, 'hex')).toString('hex');
    const time = async () => {
      const from = performance.now();
      await findProofOfWork(place, 1_000_000);
      return performance.now() - from;
    };
    prepareProofOfWork({ address, hash: last, difficulty: 1_000_000 });
    await sleep(seconds * 1_000);
    const prepared = await time();
    await findProofOfWork(randomBytes(32).toString('hex'), 1);
    if (prepared < await time() / 4) return;
  }
  assert.fail('The work was never ready');
});

test('a preparation ends when it is in vain, and with its program', { timeout: 60_000 }, async () => {
  const program = `
    import { setTimeout as sleep } from 'node:timers/promises';
    import { findProofOfWork, prepareProofOfWork } from '${new URL('../src/proof-of-work.js', import.meta.url).href}';
    const isBusy = async () => {
      await sleep(800);
      const before = process.cpuUsage();
      await sleep(600);
      return process.cpuUsage(before).user > 200_000;
    };
    // The first of all takes a moment longer, because its program has to be ready. It is in vain before that.
    const { compile } = WebAssembly, ready = Promise.withResolvers();
    WebAssembly.compile = async bytes => { await ready.promise; return compile(bytes); };
    prepareProofOfWork({ address: '${address}', hash: '${previousHash}', difficulty: 2 ** 52 });
    await sleep(600);
    const first = findProofOfWork('${previousHash}', 1_000);
    ready.resolve();
    const early = (await first).length, stopped = await isBusy();
    // Nobody finds a nonce for this.
    const prepare = () => prepareProofOfWork({ address: '${address}', hash: '${hash}', difficulty: 2 ** 52 });
    prepare();
    const prepared = await isBusy();
    // Something else has used the account, so the work is needed for another place.
    const { length } = await findProofOfWork('${hash}', 1_000), needed = await isBusy();
    prepare();
    console.log(early, stopped, prepared, length, needed, await isBusy());
  `;
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '--eval', program], { timeout: 20_000 });
  assert.equal(stdout, '16 false true 16 false true\n');
});
