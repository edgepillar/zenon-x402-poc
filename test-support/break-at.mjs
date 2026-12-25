// Breaks a program at one change of a file below `.runtime`, whose number is in the settings:
// STOP_AT kills the program right before this change. FULL_AT makes the change fail as on a full
// disk, where a write leaves half of its content. The empty file `broken` says that it happened.
// Give this to a program with `node --import`.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const { STOP_AT, FULL_AT } = process.env, files = new Map(), realOpen = fs.openSync, realWrite = fs.writeFileSync;
let left = Number(STOP_AT ?? FULL_AT);
/** Node.js calls some of these functions from others. Only the first one counts. */
let isInside = false;

const isOurs = file => files.has(file) || (typeof file === 'string' && file.includes('.runtime'));
const half = content => content.slice(0, content.length >> 1);
const fullDisk = () => Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });

/** Returns true if the disk is full for this change. */
function change(file) {
  if (isInside || !isOurs(file)) return false;
  left -= 1;
  if (left !== 0) return false;
  isInside = true;
  realWrite('broken', '');
  isInside = false;
  if (STOP_AT !== undefined) process.kill(process.pid, 'SIGKILL');
  return true;
}
// A full disk still lets a program close and remove its files.
const names = ['open', 'writeFile', 'appendFile', 'rename', 'mkdir', 'fsync', ...STOP_AT === undefined ? [] : ['rm', 'close']];
for (const name of names.map(name => `${name}Sync`)) {
  const real = fs[name], isWrite = ['writeFileSync', 'appendFileSync'].includes(name);
  fs[name] = (file, ...rest) => {
    if (isInside || (name === 'openSync' && (rest[0] ?? 'r') === 'r')) return real(file, ...rest);
    const isFull = change(file);
    if (isFull && !isWrite) throw fullDisk();
    isInside = true;
    try {
      const result = isFull ? real(file, half(rest[0]), ...rest.slice(1)) : real(file, ...rest);
      if (real === realOpen && isOurs(file)) files.set(result, file);
      if (name === 'closeSync') files.delete(file);
      if (isFull) throw fullDisk();
      return result;
    } finally { isInside = false; }
  };
}
for (const name of ['open', 'rename', 'mkdir', ...STOP_AT === undefined ? [] : ['rm']]) {
  const real = fs.promises[name];
  fs.promises[name] = async (file, ...rest) => {
    const isWritten = name !== 'open' || typeof rest[0] === 'string';
    if (isWritten && change(file)) throw fullDisk();
    const result = await real(file, ...rest);
    if (name !== 'open' || !isWritten || !isOurs(file)) return result;
    for (const step of ['writeFile', 'sync', ...STOP_AT === undefined ? [] : ['close']]) {
      const next = result[step];
      result[step] = async (...values) => {
        const isFull = change(file);
        if (isFull && step === 'writeFile') await next.call(result, half(values[0]), ...values.slice(1));
        if (isFull) throw fullDisk();
        return next.apply(result, values);
      };
    }
    return result;
  };
}
syncBuiltinESMExports();
