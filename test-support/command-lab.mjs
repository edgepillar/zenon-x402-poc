// Runs the commands of this repository as separate people would. Only the Zenon node is
// synthetic. Dynamic Plasma is active on it, as on the public testnet.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import * as sdk from 'znn-typescript-sdk';

import {
  OPERATOR_TRUST_ACKNOWLEDGEMENT, OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE,
  OPERATOR_TRUSTED_PUBLIC_TESTNET_PROFILE_NAME, TESTNET_LIVE_ACKNOWLEDGEMENT,
} from '../src/zenon/operator-trusted-testnet-profile.js';
import { publicTestnetSettings } from '../src/zenon/public-testnet-settings.js';
import { EPOCH } from './public-testnet.mjs';
import { PAYEE, createWorkspace } from './workspace.mjs';
import { startNode } from './synthetic-zenon-node.mjs';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const network = 'zenon:testnet', asset = sdk.ZNN_ZTS.toString();
/** The wallet of the buyers, a public test key. */
export const { mnemonic } = sdk.KeyStore.fromEntropy('42'.repeat(32));

/** The programs of a page in one language. `values` replaces what its reader has to fill in. */
export function programsOf(page, values, language = 'js') {
  const text = readFileSync(join(ROOT, 'docs', page), 'utf8');
  for (const [shown] of values) assert.equal(text.includes(shown), true, shown);
  return [...text.matchAll(new RegExp(`\`\`\`${language}\\n([\\s\\S]*?)\`\`\``, 'g'))]
    .map(([, code]) => values.reduce((program, [shown, value]) => program.replaceAll(shown, value), code));
}

/** A link to a folder. On Windows only this kind needs no special rights. */
const link = (folder, path) => symlinkSync(folder, path, 'junction');

/** The folder of a reader who has installed this repository and other packages. */
export function createProject(directory, packages = []) {
  const project = join(directory, 'project'), modules = join(project, 'node_modules');
  mkdirSync(modules, { recursive: true });
  for (const path of packages) link(path, join(modules, basename(path)));
  link(ROOT, join(modules, 'zenon-x402-poc'));
  return project;
}

// OTHER_RUNTIME="<program> <flags>" starts the programs with Bun or Deno, which also need a place for their files.
const [RUNTIME, ...FLAGS] = process.env.OTHER_RUNTIME?.split(' ') ?? [process.execPath];
export const isBun = /bun/.test(RUNTIME), isDeno = /deno/.test(RUNTIME);
const BASE = { PATH: process.env.PATH, ...process.env.OTHER_RUNTIME === undefined ? {} : { HOME: process.env.HOME } };

/** Ends a program and everything that it has started. */
function endAll({ pid, exitCode, signalCode }) {
  if (process.platform !== 'win32') try { process.kill(-pid, 'SIGKILL'); } catch { /* All of them have ended. */ }
  // Windows soon gives the number of a program that has ended to another one.
  else if (exitCode === null && signalCode === null) spawnSync('taskkill', ['/pid', String(pid), '/t', '/f'], { stdio: 'ignore' });
}

/**
 * Starts programs. A file of this repository has its place below `home`, and a program starts in
 * `directory` with these `settings`. `atEnd` takes what has to happen when nobody needs it any
 * more, and `onError` what the programs write to their error output.
 */
export const createStarter = ({
  home, directory, settings, atEnd, onError = text => process.stderr.write(text),
}) => (file, args, env, cwd = directory) => {
  const child = spawn(RUNTIME, [...FLAGS, resolve(home, file), ...args], {
    cwd, env: { ...BASE, ...settings, ...env }, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
  });
  let errors = '';
  child.stderr.setEncoding('utf8').on('data', text => {
    errors += text;
    onError(text);
  });
  // It leads a group of its own, with everything that it starts.
  atEnd(() => endAll(child));
  const lines = createInterface({ input: child.stdout }), exit = new Promise(resolve => { child.once('close', resolve); });
  return {
    lines, exit,
    /** What a command that fails has written to its error output. */
    async failure() {
      child.stdout.resume();
      const code = await exit;
      // Node.js on Windows stops with an assertion of its own when a program ends right after a `fetch`. Our own commands wait for that.
      if (process.platform === 'win32' && !/(^|\/)(examples|src)\//.test(file)) assert.notEqual(code, 0);
      else assert.equal(code, 1, errors);
      return errors;
    },
    async ready(line) {
      for await (const text of lines) {
        if (text.startsWith(line)) return void child.stdout.resume();
      }
      assert.fail(`${file} ended early. ${errors}`);
    },
    async stop() {
      child.kill('SIGTERM');
      // Windows has no signals. It ends the program at once.
      if (process.platform !== 'win32') assert.equal(await exit, 0);
      await exit;
    },
    async kill() {
      child.kill('SIGKILL');
      await exit;
    },
    /** Ctrl-C in a terminal also reaches the commands that this one has started. */
    async interrupt() {
      if (process.platform === 'win32') endAll(child);
      else process.kill(-child.pid, 'SIGINT');
      await exit;
    },
    /** Everything that it prints until it ends by itself. `onLine` sees each line at once. */
    async output(onLine = () => {}) {
      const output = [];
      for await (const line of lines) {
        onLine(line);
        output.push(line);
      }
      assert.equal(await exit, 0, [...output, errors].join('\n'));
      return output;
    },
  };
};

/** Changes the address of the public testnet in this copy of the package. Its programs then only know the other node. */
function movePublicTestnet(home, url) {
  const file = join(home, 'src/zenon/operator-trusted-testnet-profile.js'), source = readFileSync(file, 'utf8');
  const address = `rpcEndpoint: '${EPOCH.rpcEndpoint}'`, at = source.lastIndexOf(address);
  assert.notEqual(at, -1);
  writeFileSync(file, `${source.slice(0, at)}rpcEndpoint: '${url}'${source.slice(at + address.length)}`);
}

/**
 * A node, a certificate and a copy of the commands below the folder in which they start, like an installed
 * package. With `isPublic`, they have the settings of the public testnet, and without it those of an older
 * one, which take any node of this computer.
 */
export async function createLab(t, {
  empty = false, isPublic = false, zenonChain = isPublic ? EPOCH.chainProfile : OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE,
} = {}) {
  const { directory, certPath, keyPath, tls } = createWorkspace(t);
  const node = await startNode(t, tls, {
    requirement: { asset, amount: '1', payTo: PAYEE, extra: { zenonChain } },
    dynamicPlasma: true,
    empty,
  });
  const home = join(directory, 'package');
  for (const name of ['src', 'examples']) cpSync(join(ROOT, name), join(home, name), { recursive: true });
  link(join(ROOT, 'node_modules'), join(home, 'node_modules'));
  if (isPublic) movePublicTestnet(home, node.rpcUrl);
  const settings = isPublic ? { ...publicTestnetSettings({}), ZENON_RPC_URL: node.rpcUrl } : {
    PAYMENT_MODE: 'zenon',
    ZENON_CHAIN_PROFILE_NAME: OPERATOR_TRUSTED_PUBLIC_TESTNET_PROFILE_NAME,
    ZENON_OPERATOR_TRUST_ACK: OPERATOR_TRUST_ACKNOWLEDGEMENT,
    ZENON_LIVE_ACK: TESTNET_LIVE_ACKNOWLEDGEMENT,
    ZENON_RPC_URL: node.rpcUrl,
  };
  return {
    node, directory, tls, certPath, settings, server: { ZENON_PAY_TO: PAYEE, TLS_CERT_FILE: certPath, TLS_KEY_FILE: keyPath },
    /** Waits until `isDone()`. If the test takes too long, this ends with it. */
    async waitUntil(isDone) { while (!await isDone()) await sleep(20, undefined, { signal: t.signal }); },
    start: createStarter({ home, directory, settings, atEnd: end => t.after(end) }),
  };
}
