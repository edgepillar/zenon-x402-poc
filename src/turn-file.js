import { closeSync, openSync, readFileSync, readlinkSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

import { removeFile } from './saved-file.js';

const CREATE_MS = 5_000; // Creating a small file never takes that long.
const PAUSE_MS = 500, BEAT_MS = 5_000, SILENT_MS = 60_000;

// Only Linux has containers and these files, and it may not let a program read them.
const ask = read => { try { return read(); } catch { return '-'; } };

/** When a process started, as Linux counts it since the start of the computer. The second value of the file can have spaces. */
const startOf = process => Number(ask(() => readFileSync(`/proc/${process}/stat`, 'utf8').split(') ').at(-1).split(' ')[19]));

/** The first process of a container starts with it, again after each restart. */
const BEGIN = startOf(1);

/** A container has its own numbers for its processes, and Linux has a name for each such set of numbers. */
const NUMBERS = ask(() => readlinkSync('/proc/self/ns/pid'));
const PROGRAM = `${process.pid} ${hostname()} ${startOf('self')} ${NUMBERS}`;
/** Parts of a program with names of their own take turns too. */
const withName = name => (name === undefined ? PROGRAM : `${PROGRAM} ${name}`);

/** The name that a container gets if nobody gives it one. No other container has the same. */
const OWN_NAME = /^[0-9a-f]{12}$/;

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
  // Before 29 December 2026, only the first two were there.
  const [pid, host, start, numbers = NUMBERS] = owner.split(' ');
  // Two containers can have the same name, for example the one of their host. A restarted one can have another set of numbers.
  if (host !== hostname() || (numbers !== NUMBERS && !OWN_NAME.test(host))) return false;
  // After a restart, another program can have the same number, and often it is the same program again.
  if (Number(start) < BEGIN) return true;
  if (numbers !== NUMBERS) return false;
  try { process.kill(Number(pid), 0); } catch (error) { return error.code === 'ESRCH'; }
  return false;
}

/** Creates a file. Of several programs that try it at the same moment, only one gets `true`. */
function isFirst(path, name) {
  let file;
  try { file = openSync(path, 'wx', 0o600); } catch (error) {
    // Windows says EPERM while another program removes the file.
    if (['EEXIST', 'EPERM'].includes(error.code)) return false;
    throw error;
  }
  try {
    writeFileSync(file, withName(name));
    return true;
  } catch (error) {
    // The disk is full. Nobody could see whose file it is, so everybody would wait for it.
    removeFile(path);
    throw error;
  } finally { closeSync(file); }
}

const isOverdue = (path, silentMs) => ageOf(path) > silentMs || isAbandoned(path);

/** True while somebody else has the turn. */
export function isTaken(path, silentMs = SILENT_MS, name) {
  const owner = ownerOf(path);
  return owner !== undefined && owner !== withName(name) && !isOverdue(path, silentMs);
}

/**
 * Tries once to get the turn, which is the file `path`. Nobody has it, or its program has ended, or it has said
 * nothing for `silentMs`, for example on another computer. `name` is for a part of a program.
 */
export function tryTurn(path, silentMs = SILENT_MS, name) {
  const isOver = () => isOverdue(path, silentMs);
  if (isFirst(path, name)) return true;
  if (!isOver()) return false;
  // Several programs can see that at the same moment. Only one of them may remove the file. The others
  // would soon remove the one of the next program.
  const over = `${path}.over`;
  if (!isFirst(over)) {
    if (ageOf(over) > CREATE_MS) removeFile(over);
    return false;
  }
  try { if (isOver()) removeFile(path); } finally { removeFile(over); }
  return isFirst(path, name);
}

/** Gives the turn back. If this program was silent for too long, another one has it already. */
export function endTurn(path, name) { if (ownerOf(path) === withName(name)) removeFile(path); }

/** Like `tryTurn`, but whoever has the turn already keeps it. */
export const keepTurn = (path, silentMs, name) => tryTurn(path, silentMs, name) || ownerOf(path) === withName(name);

/**
 * Touches the file again and again, for `ms` at most. So another computer or container can also see that this program still
 * works. Returns a function that ends this.
 */
export function showLife(path, ms = Infinity, name) {
  const from = performance.now(), end = () => clearInterval(beat), touch = () => {
    if (performance.now() - from > ms) return end();
    try { if (ownerOf(path) === withName(name)) utimesSync(path, new Date(), new Date()); } catch { /* Somebody has removed it. */ }
  };
  const beat = setInterval(touch, BEAT_MS).unref();
  touch();
  return end;
}

/** Does `work` while no other program does it for the file `path`, which exists only meanwhile. */
export async function inTurn(path, work) {
  while (!tryTurn(path)) await sleep(PAUSE_MS);
  const end = showLife(path);
  try { return await work(); } finally {
    end();
    endTurn(path);
  }
}
