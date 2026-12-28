import { closeSync, constants, fsyncSync, openSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';

const { O_APPEND, O_CREAT, O_EXCL, O_SYNC = 0, O_TRUNC, O_WRONLY } = constants, FLAGS = { a: O_APPEND, w: O_TRUNC, wx: O_EXCL };
const TRIES = 50, PAUSE_MS = 20;

/** Another program looks at the file, for example a virus scanner. Only Windows refuses then. */
const isHeld = ({ code }) => process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(code);

/**
 * Writes a private file, and returns only when the disk has it. With its permissions, Node.js allows no `fsync`. The
 * file is then opened so that each write waits for the disk.
 */
export function writeToDisk(path, content, flag = 'w') {
  const canSync = process.permission === undefined, file = openSync(path, canSync ? flag : O_WRONLY | O_CREAT | O_SYNC | FLAGS[flag], 0o600);
  try {
    writeFileSync(file, content);
    if (canSync) fsyncSync(file);
  } finally { closeSync(file); }
}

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
  writeToDisk(`${path}.new`, content);
  untilFree(() => renameSync(`${path}.new`, path));
}

/** Removes a file, if it is there. */
export function removeFile(path) { untilFree(() => rmSync(path, { force: true })); }

/** True if the last line is incomplete, for example because the disk was full. */
function isTorn(path) {
  const size = statSync(path, { throwIfNoEntry: false })?.size ?? 0, last = Buffer.alloc(1);
  if (size === 0) return false;
  const file = openSync(path, 'r');
  try { readSync(file, last, 0, 1, size - 1); } finally { closeSync(file); }
  return last.toString() !== '\n';
}

/** Adds a line to a file, and returns only when the disk has it. An incomplete line before it stays one of its own. */
export function appendLine(path, line) { writeToDisk(path, `${isTorn(path) ? '\n' : ''}${line}\n`, 'a'); }
