// Programs in containers take turns. This needs Docker, so it only runs if SHOP_PACKAGE is set, as in the job "Shops on a server".
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

import { ROOT } from '../test-support/command-lab.mjs';
import { createWorkspace } from '../test-support/workspace.mjs';

const options = { timeout: 240_000, skip: process.env.SHOP_PACKAGE === undefined ? 'This test starts containers' : false };
const OTHERS = '/repository/test-support/other-runtimes/node_modules';
const RUNTIMES = { 'Node.js': 'node', Bun: `${OTHERS}/@oven/bun-linux-x64/bin/bun`, Deno: `${OTHERS}/@deno/linux-x64-glibc/deno run -A` };

// It says how long it has waited for its turn, and what the file says about it.
const PROGRAM = `
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { inTurn } from '/repository/src/turn-file.js';
const from = performance.now();
const [ms, folder] = process.argv.slice(2), turn = folder + '/turn';
await inTurn(turn, async () => {
  console.log(Math.round(performance.now() - from), readFileSync(turn, 'utf8'));
  await sleep(Number(ms));
});
console.log('ended');
`;

/** Starts containers that share a folder. Each has the program as its first process, or `inShell` as another one. */
function openContainers(t) {
  const { directory } = createWorkspace(t), docker = async (...args) => (await promisify(execFile)('docker', args)).stdout.trim();
  writeFileSync(join(directory, 'program.mjs'), PROGRAM);
  return async function start(ms, { runtime = 'node', hostname, inShell = false, folder = '/shared' } = {}) {
    const name = `turn-${randomUUID()}`, command = `${runtime} /shared/program.mjs ${ms} ${folder}`;
    await docker(
      'run', '--detach', '--name', name, ...hostname === undefined ? [] : ['--hostname', hostname],
      '--user', `${process.getuid()}:${process.getgid()}`, '--env', 'HOME=/tmp',
      '--volume', `${ROOT}:/repository:ro`, '--volume', `${directory}:/shared`, 'node:24-slim', ...inShell ? ['sh', '-c', `${command}; true`] : command.split(' '),
    );
    t.after(() => docker('rm', '--force', name));
    const lines = async () => (await docker('logs', name)).split('\n').filter(Boolean);
    return {
      /** Its line with this number, as soon as it is there. */
      async line(number) {
        for (;;) {
          const all = await lines();
          if (all.length > number) return all[number];
          await sleep(200);
        }
      },
      /** With `isCrowded`, another container starts in between and gets the numbers that this one had. */
      async restart(isCrowded) {
        await docker('kill', name);
        if (isCrowded) await start(600_000, { folder: '/tmp' });
        await docker('start', name);
      },
    };
  };
}
const waited = line => Number(line.split(' ')[0]);

for (const [name, runtime] of Object.entries(RUNTIMES)) {
  test(`a container that was killed does not wait for itself with ${name}`, options, async t => {
    const container = await openContainers(t)(600_000, { runtime });
    t.diagnostic(await container.line(0));
    for (const [index, isCrowded] of [false, true].entries()) {
      await container.restart(isCrowded);
      const line = await container.line(index + 1);
      t.diagnostic(line);
      assert(waited(line) < 15_000, line);
    }
  });
}

test('two containers with the same name take turns, whatever numbers their programs have', options, async t => {
  for (const inShell of [true, false]) {
    const start = openContainers(t), first = await start(12_000, { hostname: 'shop', inShell });
    await first.line(0);
    const second = await start(0, { hostname: 'shop', inShell: !inShell }), line = await second.line(0);
    t.diagnostic(`${await first.line(0)} | ${line}`);
    assert.equal(await first.line(1), 'ended');
    assert(waited(line) > 6_000, line);
  }
});
