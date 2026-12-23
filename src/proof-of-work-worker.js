import { randomBytes } from 'node:crypto';
import { parentPort, workerData } from 'node:worker_threads';

// Short calls, because Node replaces the first and slow version of the program between two calls.
const TRIES = 30_000;

const { program, hash, difficulty } = workerData;
const { search } = new WebAssembly.Instance(program).exports;
const bytes = Buffer.from(hash, 'hex'), numbers = [0, 8, 16, 24].map(at => bytes.readBigUInt64LE(at));
const target = 2n ** 64n - 2n ** 64n / BigInt(difficulty);

let next = randomBytes(8).readBigUInt64LE(), found;
do {
  found = search(next, TRIES, ...numbers, target);
  next += BigInt(TRIES);
} while (found === -1n);

const nonce = Buffer.alloc(8);
nonce.writeBigInt64LE(found);
parentPort.postMessage(nonce.toString('hex'));
