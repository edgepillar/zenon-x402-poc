// Runs the provider command as an operator would: its own process, four FIFOs,
// the real package admission and an installation with only the cataloged files.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  closeSync, constants, copyFileSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync, writeSync,
} from 'node:fs';
import { Socket } from 'node:net';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { canonicalJson } from '../src/canonical.js';
import {
  assertPortReleased, createServiceClient, createWorkspace, freePort, initializeJournal, interruptProvider,
  providerProfile, readChallenge,
} from '../test-support/issued-provider-native-fixture.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CATALOG = 'src/issued-provider-module-catalog.json';
// The catalog cannot list itself or the two modules that check it.
const BOOTSTRAP = [
  CATALOG, 'src/issued-provider-native-package-admission.js', 'src/api-credit-module-source-guard.js',
];
const options = {
  timeout: 90_000,
  skip: process.platform === 'darwin' && 'Node on macOS does not report the end of a named FIFO',
};

function install(directory) {
  const { rows } = JSON.parse(readFileSync(join(ROOT, CATALOG), 'utf8'));
  for (const path of [...BOOTSTRAP, ...rows.map(row => row.path)]) {
    const target = join(directory, path);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(ROOT, path), target);
  }
  return directory;
}

/** Adds and removes an unrelated file until the test ends. */
function disturb(t, directory) {
  const path = join(directory, 'unrelated');
  const timer = setInterval(() => { writeFileSync(path, ''); unlinkSync(path); }, 1);
  t.after(() => clearInterval(timer));
}

function fifo(path) {
  assert.equal(spawnSync('mkfifo', ['-m', '600', path]).status, 0);
  // The nonblocking read end opens first, so that the write end can open too.
  const read = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  return { read, write: openSync(path, constants.O_WRONLY) };
}

function startCommand(t, installation, workspace, profile) {
  const [publicProfile, tls, input, output] = ['profile', 'tls', 'input', 'output']
    .map(name => fifo(join(workspace.directory, `${name}.fifo`)));
  const child = spawn(process.execPath, [
    'src/issued-provider-cli.js', '--profile-fd', '3', '--tls-fd', '4', '--input-fd', '5', '--output-fd', '6',
    '--bootstrap-ms', '20000',
  ], {
    cwd: installation,
    env: { PATH: process.env.PATH },
    stdio: ['ignore', 'ignore', 'pipe', publicProfile.read, tls.read, input.read, output.write],
  });
  t.after(() => child.kill('SIGKILL'));
  for (const fd of [publicProfile.read, tls.read, input.read, output.write]) closeSync(fd);

  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', text => { stderr += text; });
  const exit = new Promise(resolve => { child.once('close', code => resolve({ code, stderr })); });
  const lines = createInterface({ input: new Socket({ fd: output.read, readable: true, writable: false }) })[Symbol.asyncIterator]();

  const { key, cert } = workspace.tls, sizes = Buffer.alloc(8);
  sizes.writeUInt32BE(key.length, 0);
  sizes.writeUInt32BE(cert.length, 4);
  writeSync(publicProfile.write, canonicalJson(profile));
  closeSync(publicProfile.write);
  writeSync(tls.write, Buffer.concat([sizes, key, cert]));
  closeSync(tls.write);
  t.after(() => closeSync(input.write));
  return {
    exit,
    send(id, operation, argument = null) {
      writeSync(input.write, `${canonicalJson({ version: 1, id, operation, argument })}\n`);
    },
    async reply() {
      const { value, done } = await lines.next();
      if (done) assert.fail(`The command closed its output: ${JSON.stringify(await exit)}`);
      return JSON.parse(value);
    },
  };
}

test('the provider command starts, serves and stops while unrelated files change', options, async t => {
  const workspace = createWorkspace(t), { directory, tls } = workspace, port = await freePort();
  const profile = providerProfile(directory, port);
  await initializeJournal(profile);
  const installation = install(join(directory, 'installation'));
  // The workspace is a parent of the installation, like a home directory.
  disturb(t, directory);
  const command = startCommand(t, installation, workspace, profile);
  assert.deepEqual(await command.reply(), {
    version: 1, id: 'startup', operation: 'START', outcome: 'RETURNED', result: { status: 'LISTENING' },
  });
  assert.equal((await readChallenge(port, tls.cert)).resource.url, profile.funding.resourceUrl);

  command.send('first', 'STATUS');
  const status = await command.reply();
  assert.deepEqual([status.id, status.result.phase, status.result.held], ['first', 'OPEN', false]);
  command.send('last', 'CLOSE');
  assert.deepEqual((await command.reply()).result, { status: 'CLOSED' });
  assert.deepEqual(await command.exit, { code: 0, stderr: 'ISSUED_PROVIDER_CLOSED\n' });
  await assertPortReleased(port);
});

test('the provider command refuses an installation that changes while it starts', options, async t => {
  const workspace = createWorkspace(t), { directory } = workspace;
  const profile = providerProfile(directory, await freePort());
  await initializeJournal(profile);
  const installation = install(join(directory, 'installation'));
  disturb(t, join(installation, 'src'));
  assert.deepEqual(await startCommand(t, installation, workspace, profile).exit, {
    code: 4, stderr: 'ISSUED_PROVIDER_PACKAGES_REFUSED\n',
  });
});

test('the provider command resolves a request that a crash interrupted', options, async t => {
  const workspace = createWorkspace(t), { directory, tls } = workspace, port = await freePort();
  const { profile, grantId, interrupted, next } = await interruptProvider(workspace, port);
  await initializeJournal(profile);
  const command = startCommand(t, install(join(directory, 'installation')), workspace, profile);
  const ask = async (id, operation) => {
    command.send(id, operation);
    const { id: answered, result } = await command.reply();
    assert.equal(answered, id);
    return result;
  };
  assert.equal((await command.reply()).id, 'startup');
  assert.deepEqual((await ask('before', 'STATUS')).executions, { generation: 'OPEN', unresolved: 1 });
  assert.deepEqual(await ask('resolve', 'RESOLVE_INTERRUPTED'), {
    status: 'RESOLVED', completed: 1, released: 0, authority: 'NONE',
  });
  assert.deepEqual((await ask('after', 'STATUS')).executions, { generation: 'OPEN', unresolved: 0 });
  assert.equal((await ask('admit', 'ADMIT_ORIGINAL')).grantId, grantId);
  const send = createServiceClient(port, tls.cert);
  for (const authorization of [interrupted, next]) assert.equal((await send(authorization)).statusCode, 200);
  assert.deepEqual(await ask('last', 'CLOSE'), { status: 'CLOSED' });
  assert.deepEqual(await command.exit, { code: 0, stderr: 'ISSUED_PROVIDER_CLOSED\n' });
});
