import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

import { canonicalJson } from './canonical.js';

// The operator commands accept only anonymous pipes, one for each input and
// output. Node connects its children with sockets, so a shell translates. It
// gets the requests on descriptor 0, the profile on 3 and the secret on 4, and
// it writes the replies to 1. Each "cat" ends one pipe of the command.
const PIPES = `
exec 8<&0 9>&1
cat <&3 | {
  exec 3<&0
  cat <&4 | {
    exec 4<&0
    cat <&8 | {
      exec 5<&0 8<&-
      { "$@" 6>&1 >/dev/null </dev/null 9>&-; echo "exit $?" >&2; } | cat >&9
    }
  }
}`;

/**
 * Runs an operator command such as `src/issued-provider-cli.js` in `cwd`. The
 * profile and the secret go through their own pipes and never through a file or
 * the command line. Replies arrive in the order of the requests. When this
 * process ends, the command notices the end of its input and closes.
 */
export function startOperatorProcess({ cwd, entry, secretFlag, profile, secret }) {
  const child = spawn('/bin/sh', [
    '-c', PIPES, 'sh', process.execPath, entry, '--profile-fd', '3', secretFlag, '4', '--input-fd', '5', '--output-fd', '6',
    '--bootstrap-ms', '20000',
  ], { cwd, env: { PATH: process.env.PATH }, stdio: ['pipe', 'pipe', 'pipe', 'pipe', 'pipe'], detached: true });
  const [requests, replies, diagnostics, profilePipe, secretPipe] = child.stdio;
  for (const pipe of [requests, profilePipe, secretPipe]) pipe.on('error', () => {});
  profilePipe.end(canonicalJson(profile));
  secretPipe.end(secret);

  let output = '';
  diagnostics.setEncoding('utf8').on('data', text => {
    output += text;
    // The shell still waits for the "cat" that forwards the requests.
    if (/^exit \d+$/m.test(output)) requests.end();
  });
  const exit = new Promise(resolve => {
    child.once('close', () => {
      const [, stderr, code] = /^([\s\S]*)exit (\d+)\n$/.exec(output) ?? [null, output, NaN];
      resolve({ code: Number(code), stderr });
    });
  });
  const lines = createInterface({ input: replies })[Symbol.asyncIterator]();
  return {
    exit,
    send(request) { requests.write(`${canonicalJson(request)}\n`); },
    async reply() {
      const { value, done } = await lines.next();
      if (done) {
        const outcome = await exit;
        if (outcome.stderr.includes('_CONTEXT_REFUSED')) {
          throw new Error(`This needs Node.js 24 or 26 on Linux or macOS, and here is ${process.versions.node} on ${process.platform}`);
        }
        throw new Error(`The command closed its output: ${JSON.stringify(outcome)}`);
      }
      return JSON.parse(value);
    },
    /** For tests that failed. The shell leads its own process group. */
    kill() { try { process.kill(-child.pid, 'SIGKILL'); } catch {} },
  };
}
