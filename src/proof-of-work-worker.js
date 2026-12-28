/**
 * Tries one nonce after the other, from `first` on, and returns the first good one in hexadecimal. `pause` lets
 * others go on after each part.
 */
export async function tryNonces({ program, hash, difficulty }, first, pause) {
  // Short calls, because Node replaces the first and slow version of the program between two calls.
  const TRIES = 30_000;
  const { search } = new WebAssembly.Instance(program).exports;
  const bytes = Buffer.from(hash, 'hex'), numbers = [0, 8, 16, 24].map(at => bytes.readBigUInt64LE(at));
  const target = 2n ** 64n - 2n ** 64n / BigInt(difficulty);
  for (let next = first; ; next += BigInt(TRIES)) {
    const found = search(next, TRIES, ...numbers, target);
    if (found !== -1n) {
      const nonce = Buffer.alloc(8);
      nonce.writeBigInt64LE(found);
      return nonce.toString('hex');
    }
    await pause?.();
  }
}

/** A thread gets its program as a text and not as a file. So a program that is only one file can start it too. */
export const WORKER = `
const { parentPort, workerData } = require('node:worker_threads');
(${tryNonces})(workerData, require('node:crypto').randomBytes(8).readBigUInt64LE()).then(nonce => parentPort.postMessage(nonce));
`;
