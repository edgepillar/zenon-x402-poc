import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, readlinkSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';

import { endTurn, inTurn, tryTurn } from '../src/turn-file.js';
import { ROOT } from '../test-support/command-lab.mjs';
import { createWorkspace } from '../test-support/workspace.mjs';

/** The set of numbers for the processes of this container or computer. */
const numbersOf = () => (process.platform === 'linux' ? readlinkSync('/proc/self/ns/pid') : '-');

// Each program notes when it starts and ends its turn.
const PROGRAM = `
import { appendFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { inTurn } from '${pathToFileURL(ROOT).href}src/turn-file.js';
const [turn, log, name, ms] = process.argv.slice(1);
await inTurn(turn, async () => {
  appendFileSync(log, name + ' starts\\n');
  await sleep(Number(ms));
  appendFileSync(log, name + ' ends\\n');
});
`;

test('programs take turns, and a program that was killed keeps nobody waiting', { timeout: 60_000 }, async t => {
  const { directory } = createWorkspace(t), turn = join(directory, 'turn'), log = join(directory, 'log');
  const run = (name, ms) => spawn(process.execPath, ['--input-type=module', '--eval', PROGRAM, turn, log, name, String(ms)], { stdio: 'inherit' });
  const lines = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []);
  const killed = run('killed', 60_000);
  while (lines().length === 0) await sleep(20);
  const others = ['a', 'b', 'c'].map(name => run(name, 100));
  await sleep(1_000);
  assert.deepEqual(lines(), ['killed starts']);
  killed.kill('SIGKILL');
  for (const [code] of await Promise.all(others.map(child => once(child, 'exit')))) assert.equal(code, 0);
  const [, ...turns] = lines();
  assert.equal(turns.length, 6);
  assertAlone(turns);
  assert.equal(existsSync(turn), false);
});

// Each of them takes many turns. Some end in the middle of one, as after a crash.
const CROWD = `
import { appendFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { inTurn } from '${pathToFileURL(ROOT).href}src/turn-file.js';
const [turn, log, turns, crash] = process.argv.slice(1);
for (let count = 1; count <= Number(turns); count += 1) {
  await inTurn(turn, async () => {
    appendFileSync(log, process.pid + ' starts\\n');
    await sleep(Math.random() * 3);
    appendFileSync(log, process.pid + ' ends\\n');
    if (count === Number(crash)) process.kill(process.pid, 'SIGKILL');
  });
  await sleep(Math.random() * 3);
}
`;

/** In each turn, the program that has started it also ends it before the next one starts. */
function assertAlone(turns) {
  for (let index = 0; index < turns.length; index += 2) assert.equal(turns[index].replace('starts', 'ends'), turns[index + 1]);
}

test('of many programs, only one has the turn, also when some of them crash', { timeout: 120_000 }, async t => {
  const { directory } = createWorkspace(t);
  for (let round = 0; round < 4; round += 1) {
    const [turn, log] = [`turn-${round}`, `log-${round}`].map(name => join(directory, name));
    const children = Array.from({ length: 8 }, (_, index) => (
      spawn(process.execPath, ['--input-type=module', '--eval', CROWD, turn, log, '6', index < 3 ? '2' : '0'], { stdio: 'inherit' })
    ));
    const ends = await Promise.all(children.map(child => once(child, 'exit')));
    assert.deepEqual(ends.slice(3), Array(5).fill([0, null]));
    const lines = readFileSync(log, 'utf8').trim().split('\n');
    // Three of them have ended in their second turn.
    assert.equal(lines.length, 2 * (3 * 2 + 5 * 6));
    assertAlone(lines);
    // If one of these was the last, its turn is over too.
    assert.equal(await inTurn(turn, async () => existsSync(turn)), true);
    assert.equal(existsSync(turn), false);
  }
});

test('a program does not wait for one from before the start of its container, and never takes its own turn away', async t => {
  const { directory } = createWorkspace(t), turn = join(directory, 'turn'), own = `${process.pid} ${hostname()}`, numbers = numbersOf();
  // The container has the same name after a restart, and its program the same number. Only Linux says when a process started.
  writeFileSync(turn, `${own} -1 ${numbers}`);
  assert.equal(tryTurn(turn), process.platform === 'linux');
  rmSync(turn, { force: true });
  assert.equal(tryTurn(turn), true);
  // The turn of this program is its own one, also for another thread of it.
  assert.equal(tryTurn(turn), false);
  const inThread = `import { workerData, parentPort } from 'node:worker_threads';
    import { tryTurn } from '${pathToFileURL(ROOT).href}src/turn-file.js';
    parentPort.postMessage(tryTurn(workerData));`;
  const [isFree] = await once(new Worker(new URL(`data:text/javascript,${encodeURIComponent(inThread)}`), { workerData: turn }), 'message');
  assert.equal(isFree, false);
  endTurn(turn);
  assert.equal(existsSync(turn), false);
  // A version before 29 December 2026 has not noted when it started. So nobody knows.
  writeFileSync(turn, own);
  assert.equal(tryTurn(turn), false);
});

test('two containers with the same name do not take the turn from each other', t => {
  const { directory } = createWorkspace(t), turn = join(directory, 'turn'), ended = spawnSync(process.execPath, ['--version']).pid;
  // Neither of them can see the processes of the other one. The same number says nothing there, and a missing one neither.
  for (const pid of [process.pid, ended]) {
    writeFileSync(turn, `${pid} ${hostname()} -1 pid:[1]`);
    assert.equal(tryTurn(turn), false);
  }
  writeFileSync(turn, `${ended} ${hostname()} NaN ${numbersOf()}`);
  assert.equal(tryTurn(turn), true);
});

test('a turn ends with its work, also if that fails, and another computer loses it when it is silent', async t => {
  const { directory } = createWorkspace(t), turn = join(directory, 'turn');
  await assert.rejects(inTurn(turn, async () => { throw new Error('failed'); }), /failed/);
  assert.equal(await inTurn(turn, async () => 'done'), 'done');

  // Nobody here can see whether a program of another computer still runs.
  const { pid } = spawnSync(process.execPath, ['--version']);
  writeFileSync(turn, `${pid} not-${hostname()}`);
  const waiting = inTurn(turn, async () => 'late');
  assert.equal(await Promise.race([waiting, sleep(1_200, 'waits')]), 'waits');
  utimesSync(turn, new Date(Date.now() - 61_000), new Date(Date.now() - 61_000));
  assert.equal(await waiting, 'late');
});
