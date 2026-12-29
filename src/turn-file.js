import { closeSync, openSync, readFileSync, readlinkSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

import { removeFile } from './saved-file.js';

const CREATE_MS = 5_000; // Creating a small file never takes that long.
const PAUSE_MS = 500, BEAT_MS = 5_000, SILENT_MS = 60_000;

// Only Linux has containers and these files, and it may not let a program read them.
const ask = read => { try { return read(); } catch { return '-'; } };

/** When this process started, as Linux counts it. All threads of the process have the same. The second value of the file can have spaces. */
const START = ask(() => readFileSync('/proc/self/stat', 'utf8').split(') ').at(-1).split(' ')[19]);

/** A container has its own numbers for its processes, and Linux has a name for each such set of numbers. */
const NUMBERS = ask(() => readlinkSync('/proc/self/ns/pid'));
const OWNER = `${process.pid} ${hostname()} ${START} ${NUMBERS}`;

/**
 * How long nobody has touched the file. One that is not there any more, or not yet, is new. One from the future
 * is from before somebody has corrected the clock of the computer, so it is old.
 */
export function ageOf(path) {
  try { return Math.abs(Date.now() - (statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? Date.now())); } catch { return 0; }
}

const ownerOf = path => {
  try { return readFileSync(path, 'utf8'); } catch { return undefined; } // Somebody has just removed it.
};

/** True if a program of this computer has made the file and has ended since then. */
function isAbandoned(path) {
  const owner = ownerOf(path);
  if (owner === undefined) return false;
  // It ended, or its disk was full, before it could write its name.
  if (owner === '') return ageOf(path) > CREATE_MS;
  // Before 29 December 2026, the last two were missing.
  const [pid, host, start, numbers = NUMBERS] = owner.split(' ');
  // Two containers can have the same name, for example the one of their host.
  if (host !== hostname() || numbers !== NUMBERS) return false;
  // The program of a container has often the same number after a restart.
  if (Number(pid) === process.pid && start !== undefined) return start !== START;
  try { process.kill(Number(pid), 0); } catch (error) { return error.code === 'ESRCH'; }
  return false;
}

/** Creates a file. Of several programs that try it at the same moment, only one gets `true`. */
function isFirst(path) {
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
    removeFile(path);
    throw error;
  } finally { closeSync(file); }
}

/**
 * Tries once to get the turn, which is the file `path`. Nobody has it, or its program has ended, or it has said
 * nothing for `silentMs`, for example on another computer.
 */
export function tryTurn(path, silentMs = SILENT_MS) {
  const isOver = () => ageOf(path) > silentMs || isAbandoned(path);
  if (isFirst(path)) return true;
  if (!isOver()) return false;
  // Several programs can see that at the same moment. Only one of them may remove the file. The others
  // would soon remove the one of the next program.
  const over = `${path}.over`;
  if (!isFirst(over)) {
    if (ageOf(over) > CREATE_MS) removeFile(over);
    return false;
  }
  try { if (isOver()) removeFile(path); } finally { removeFile(over); }
  return isFirst(path);
}

/** Gives the turn back. If this program was silent for too long, another one has it already. */
export function endTurn(path) { if (ownerOf(path) === OWNER) removeFile(path); }

/**
 * Does `work` while no other program does it for the file `path`, which exists only meanwhile. The program
 * touches it again and again. So another computer or container can also see that it has stopped.
 */
export async function inTurn(path, work) {
  while (!tryTurn(path)) await sleep(PAUSE_MS);
  const beat = setInterval(() => {
    try { utimesSync(path, new Date(), new Date()); } catch { /* Somebody has removed it. */ }
  }, BEAT_MS).unref();
  try { return await work(); } finally {
    clearInterval(beat);
    endTurn(path);
  }
}
