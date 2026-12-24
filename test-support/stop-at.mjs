// Kills a program right before one change of a file below `.runtime`. STOP_AT is the number of this
// change. Give it to a program with `node --import`.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const { STOP_AT } = process.env, files = new Map(), realOpen = fs.openSync;
let left = Number(STOP_AT);

const isOurs = file => files.has(file) || (typeof file === 'string' && file.includes('.runtime'));
function change(file) {
  if (!isOurs(file)) return;
  left -= 1;
  if (left === 0) process.kill(process.pid, 'SIGKILL');
}
/** Node.js calls some of these functions from others. Only the first one counts. */
let isInside = false;
for (const name of ['openSync', 'writeFileSync', 'appendFileSync', 'renameSync', 'rmSync', 'mkdirSync', 'fsyncSync', 'closeSync']) {
  const real = fs[name];
  fs[name] = (file, ...rest) => {
    if (isInside || (name === 'openSync' && (rest[0] ?? 'r') === 'r')) return real(file, ...rest);
    change(file);
    isInside = true;
    try {
      const result = real(file, ...rest);
      if (real === realOpen && isOurs(file)) files.set(result, file);
      if (name === 'closeSync') files.delete(file);
      return result;
    } finally { isInside = false; }
  };
}
for (const name of ['open', 'rename', 'rm', 'mkdir']) {
  const real = fs.promises[name];
  fs.promises[name] = async (file, ...rest) => {
    const isWritten = name !== 'open' || typeof rest[0] === 'string';
    if (isWritten) change(file);
    const result = await real(file, ...rest);
    if (name !== 'open' || !isWritten || !isOurs(file)) return result;
    for (const step of ['writeFile', 'sync', 'close']) {
      const next = result[step];
      result[step] = (...values) => {
        change(file);
        return next.apply(result, values);
      };
    }
    return result;
  };
}
syncBuiltinESMExports();
