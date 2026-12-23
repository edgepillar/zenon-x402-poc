import { once } from 'node:events';
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { Zenon } from 'znn-typescript-sdk';

const SCRIPT = new URL('./proof-of-work-worker.js', import.meta.url);

/**
 * Finds the proof of work of a block. Each processor but one starts at a random nonce, and
 * the first result counts. Returns the nonce in hexadecimal.
 */
export async function findProofOfWork(hash, difficulty) {
  const workers = Array.from({ length: Math.max(1, availableParallelism() - 1) }, () => (
    new Worker(SCRIPT, { workerData: { hash, difficulty } })
  ));
  try {
    const [nonce] = await Promise.race(workers.map(worker => once(worker, 'message')));
    return nonce;
  } finally { await Promise.all(workers.map(worker => worker.terminate())); }
}

/**
 * Lets the SDK find each proof of work this way. By itself it uses one processor, and the
 * whole program stands still meanwhile.
 */
export function useAllProcessors() { Zenon.setPowProvider(findProofOfWork); }
