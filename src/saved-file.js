import { renameSync, rmSync, writeFileSync } from 'node:fs';

const TRIES = 50, PAUSE_MS = 20;

/** Another program looks at the file, for example a virus scanner. Only Windows refuses then. */
const isHeld = ({ code }) => process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(code);

function untilFree(work) {
  for (let tries = 1; ; tries += 1) {
    try { return work(); } catch (error) {
      if (!isHeld(error) || tries === TRIES) throw error;
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, PAUSE_MS);
  }
}

/** Writes a private file. It is complete, or it is as before. So a program that stops meanwhile can start again. */
export function saveFile(path, content) {
  writeFileSync(`${path}.new`, content, { mode: 0o600, flush: true });
  untilFree(() => renameSync(`${path}.new`, path));
}

/** Removes a file, if it is there. */
export function removeFile(path) { untilFree(() => rmSync(path, { force: true })); }
