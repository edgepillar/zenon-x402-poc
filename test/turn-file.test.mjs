import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

import { inTurn } from '../src/turn-file.js';
import { ROOT } from '../test-support/command-lab.mjs';
import { createWorkspace } from '../test-support/workspace.mjs';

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
  for (let index = 0; index < 6; index += 2) assert.equal(turns[index].replace('starts', 'ends'), turns[index + 1]);
  assert.equal(existsSync(turn), false);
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
