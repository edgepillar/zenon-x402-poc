// Starts an operator command the way a shell does: with four anonymous pipes.
// Node connects its children with sockets, which the commands refuse.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

import { canonicalJson } from '../src/canonical.js';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));

// $1 profile file, $2 secret file, the rest is the command. Each "cat" ends one
// pipe. File descriptor 6 is the reply pipe, so that stdout stays separate.
const PIPES = `
exec 8<&0 9>&1
profile=$1 secret=$2
shift 2
cat "$profile" | {
  exec 3<&0
  cat "$secret" | {
    exec 4<&0
    cat <&8 | {
      exec 5<&0 8<&-
      { "$@" 6>&1 >/dev/null </dev/null 9>&-; echo "exit $?" >&2; } | cat >&9
    }
  }
}`;

/** Copies the cataloged files, the smallest installation that an operator can start. */
export function installCatalog(catalog, bootstrap, directory) {
  const { rows } = JSON.parse(readFileSync(join(ROOT, catalog), 'utf8'));
  for (const path of [catalog, ...bootstrap, ...rows.map(row => row.path)]) {
    const target = join(directory, path);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(ROOT, path), target);
  }
  return directory;
}

/**
 * Runs `entry` in `cwd`. The profile and the secret go through their own pipes
 * and never through the command line. Replies arrive in the order of requests.
 */
export function startOperatorCommand(t, { directory, cwd, entry, secretFlag, profile, secret }) {
  const [profilePath, secretPath] = ['profile', 'secret'].map(name => join(directory, `${entry.replace(/\W/g, '-')}.${name}`));
  writeFileSync(profilePath, canonicalJson(profile), { mode: 0o600 });
  writeFileSync(secretPath, secret, { mode: 0o600 });
  const child = spawn('/bin/sh', [
    '-c', PIPES, 'sh', profilePath, secretPath,
    process.execPath, entry, '--profile-fd', '3', secretFlag, '4', '--input-fd', '5', '--output-fd', '6',
    '--bootstrap-ms', '20000',
  ], { cwd, env: { PATH: process.env.PATH }, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
  // A failed test must not leave the command behind. It leads its own group.
  t.after(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} });

  let output = '';
  child.stderr.setEncoding('utf8').on('data', text => {
    output += text;
    // The shell still waits for the "cat" that forwards the requests.
    if (/^exit \d+$/m.test(output)) child.stdin.end();
  });
  const exit = new Promise(resolve => {
    child.once('close', () => {
      const [, stderr, code] = /^([\s\S]*)exit (\d+)\n$/.exec(output) ?? [null, output, NaN];
      resolve({ code: Number(code), stderr });
    });
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  child.stdin.on('error', () => {});
  return {
    exit,
    send(command) { child.stdin.write(`${canonicalJson(command)}\n`); },
    async reply() {
      const { value, done } = await lines.next();
      if (done) assert.fail(`The command closed its output: ${JSON.stringify(await exit)}`);
      return JSON.parse(value);
    },
  };
}
