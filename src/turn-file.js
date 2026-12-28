import { closeSync, openSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

const CREATE_MS = 5_000; // Creating a small file never takes that long.
const PAUSE_MS = 500, BEAT_MS = 5_000, SILENT_MS = 60_000;
const OWNER = `${process.pid} ${hostname()}`;

export const ageOf = file => Date.now() - (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0);

/** True if a program of this computer has made the file and has ended since then. */
export function isAbandoned(path) {
  let owner = '';
  try { owner = readFileSync(path, 'utf8'); } catch { /* Somebody has just removed it. */ }
  // It ended, or its disk was full, before it could write its name.
  if (owner === '') return ageOf(path) > CREATE_MS;
  const [pid, host] = owner.split(' ');
  if (host !== hostname()) return false;
  try { process.kill(Number(pid), 0); } catch (error) { return error.code === 'ESRCH'; }
  return false;
}

/** Creates a file. Of several programs that try it at the same moment, only one gets `true`. */
export function isFirst(path) {
  let file;
  try { file = openSync(path, 'wx', 0o600); } catch (error) {
    // Windows says EPERM while another program removes the file.
    if (['EEXIST', 'EPERM'].includes(error.code)) return false;
    throw error;
  }
  try {
    writeFileSync(file, OWNER);
    return true;
  } catch (error) {
    // The disk is full. Nobody could see whose file it is, so everybody would wait for it.
    rmSync(path);
    throw error;
  } finally { closeSync(file); }
}

/**
 * Does `work` while no other program does it for the file `path`, which exists only meanwhile. The program
 * touches it again and again. So another computer or container can also see that it has stopped.
 */
export async function inTurn(path, work) {
  for (; !isFirst(path); await sleep(PAUSE_MS)) {
    if (!isAbandoned(path) && ageOf(path) < SILENT_MS) continue;
    rmSync(path, { force: true });
    if (isFirst(path)) break;
  }
  const beat = setInterval(() => {
    try { utimesSync(path, new Date(), new Date()); } catch { /* Somebody has removed it. */ }
  }, BEAT_MS).unref();
  try { return await work(); } finally {
    clearInterval(beat);
    rmSync(path, { force: true });
  }
}
