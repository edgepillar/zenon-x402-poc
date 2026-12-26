import { renameSync, writeFileSync } from 'node:fs';

const TRIES = 50, PAUSE_MS = 20;

/** Another program looks at the file, for example a virus scanner. Only Windows refuses then. */
const isHeld = ({ code }) => process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(code);

/** Writes a private file. It is complete, or it is as before. So a program that stops meanwhile can start again. */
export function saveFile(path, content) {
  writeFileSync(`${path}.new`, content, { mode: 0o600, flush: true });
  for (let tries = 1; ; tries += 1) {
    try { return renameSync(`${path}.new`, path); } catch (error) {
      if (!isHeld(error) || tries === TRIES) throw error;
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, PAUSE_MS);
  }
}
