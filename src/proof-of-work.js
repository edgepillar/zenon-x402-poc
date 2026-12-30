import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { availableParallelism } from 'node:os';
import { setImmediate as othersGoOn } from 'node:timers/promises';
import { Worker } from 'node:worker_threads';
import { Address, Hash, Zenon } from 'znn-typescript-sdk';

import { searchProgram } from './proof-of-work-program.js';
import { WORKER, tryNonces } from './proof-of-work-worker.js';

// A program that has paid what it wanted has ended by then.
const PAUSE_MS = 500;
const NO_WORK = { workers: [] };
let compiled, latest = NO_WORK;

/** With the permissions of Node.js, a program can be without threads. */
const hasThreads = () => process.permission === undefined || process.permission.has('worker');

/** Prepared for a place that is not the next one after all, so nobody will ask for it. */
const isInVain = work => work !== latest && !work.isNeeded;

/** Each processor but one starts at a random nonce, and the first result counts. Without threads, this one does it alone. */
async function search(work) {
  compiled ??= WebAssembly.compile(searchProgram());
  const program = await compiled, { hash, difficulty } = work;
  if (isInVain(work)) throw new Error('Nobody needs this work any more');
  if (!hasThreads()) return tryNonces({ program, hash, difficulty }, randomBytes(8).readBigUInt64LE(), othersGoOn);
  // The options and the environment of the main program are not for them. With "--eval", they would not even start.
  const options = { workerData: { program, hash, difficulty }, execArgv: [], env: {}, eval: true };
  work.workers = Array.from({ length: Math.max(1, availableParallelism() - 1) }, () => new Worker(WORKER, options));
  const found = Promise.race(work.workers.map(worker => once(worker, 'message')));
  // Nobody waits for work that is only prepared, so it must not keep the program alive. This has
  // to come after the listeners, because each of them undoes it.
  if (!work.isNeeded) for (const worker of work.workers) worker.unref();
  try {
    const [nonce] = await found;
    return nonce;
  } finally { await Promise.all(work.workers.map(worker => worker.terminate())); }
}

/**
 * The work for a place in an account. It does not depend on what the block contains, so a
 * second block for the same place uses the same work.
 */
function workFor(hash, difficulty, isNeeded) {
  if (latest.hash !== hash || latest.difficulty < difficulty) {
    const work = { hash, difficulty, isNeeded, workers: [] }, before = latest;
    latest = work;
    if (isInVain(before)) for (const worker of before.workers) worker.terminate();
    work.nonce = search(work);
    work.nonce.catch(() => { if (latest === work) latest = NO_WORK; });
  } else if (isNeeded && !latest.isNeeded) {
    latest.isNeeded = true;
    for (const worker of latest.workers) worker.ref();
  }
  return latest.nonce;
}

/** Finds the proof of work of a block. Returns the nonce in hexadecimal. */
export async function findProofOfWork(hash, difficulty) { return workFor(hash, difficulty, true); }

/**
 * Prepares the proof of work of the block after this one, for a program that pays again. If
 * something else uses the account first, this was in vain. It begins after `pauseMs`.
 */
export function prepareProofOfWork({ address, hash, difficulty }, pauseMs = PAUSE_MS) {
  // Without a thread of its own, this work would slow the program down.
  if (!(difficulty > 0) || !hasThreads()) return;
  const place = Hash.digest(Buffer.concat([Address.parse(address).getBytes(), Buffer.from(hash, 'hex')])).toString();
  setTimeout(() => { workFor(place, difficulty, false).catch(() => {}); }, pauseMs).unref();
}

/**
 * Lets the SDK find each proof of work this way. By itself it uses one processor and a slower
 * program, and everything else stands still meanwhile.
 */
export function useAllProcessors() { Zenon.setPowProvider(findProofOfWork); }
