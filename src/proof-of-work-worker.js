import { readFileSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';

// Only this part of the SDK. The rest loads a native module, which crashes the program if
// its thread is stopped too early.
const folder = new URL('../lib/', import.meta.resolve('znn-typescript-sdk'));
const { default: createModule } = await import(new URL('pow.js', folder).href);
const module = await createModule({ wasmBinary: readFileSync(new URL('pow.wasm', folder)) });
parentPort.postMessage(module.generate(workerData.hash, workerData.difficulty));
