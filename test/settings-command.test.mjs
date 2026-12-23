import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

import { selectOperatorTrustedExecutionPolicy } from '../src/zenon/operator-trusted-execution-policy-selector.js';
import { PUBLIC_TESTNET_EPOCHS } from '../src/zenon/operator-trusted-testnet-profile.js';
import { PAYEE, isPrivate } from '../test-support/workspace.mjs';

const ROOT = new URL('../', import.meta.url);

test('one command writes the settings that every program needs', t => {
  const folder = mkdtempSync(join(tmpdir(), 'settings-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const write = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('examples/settings.mjs', ROOT)), ...args], {
    cwd: folder, encoding: 'utf8', env: { ...process.env, ZENON_CHAIN_PROFILE_NAME: 'another-network' },
  });
  const read = name => readFileSync(join(folder, name), 'utf8'), settingsIn = name => ({ ...parseEnv(read(name)) });

  assert.equal(write('network.env').stdout, 'The settings for the public testnet are in network.env. Read them: the lines with ACK say what you accept\n');
  assert.equal(isPrivate(join(folder, 'network.env')), true);
  const settings = settingsIn('network.env'), { chainProfile, rpcEndpoint } = PUBLIC_TESTNET_EPOCHS.at(-1);
  assert.deepEqual(selectOperatorTrustedExecutionPolicy(settings).chainProfile, chainProfile);
  assert.equal(settings.ZENON_RPC_URL, rpcEndpoint);

  // A shop also needs its address and its certificate. The example file shows the same lines.
  assert.equal(write('.env', PAYEE).status, 0);
  const shop = settingsIn('.env'), example = readFileSync(new URL('.env.example', ROOT), 'utf8');
  assert.deepEqual(shop, { ...settings, ZENON_PAY_TO: PAYEE, TLS_CERT_FILE: 'tls-cert.pem', TLS_KEY_FILE: 'tls-key.pem' });
  for (const [name, value] of Object.entries(shop)) if (name !== 'ZENON_PAY_TO') assert.equal(example.includes(`\n# ${name}=${value}\n`), true, name);

  const kept = read('.env');
  assert.match(write('.env').stderr, /^Stopped: The file (?:[A-Z]:\\.*\\)?\.env exists already\n$/); // Windows adds the folder.
  assert.equal(read('.env'), kept);
  const wrong = `${PAYEE.slice(0, -1)}7`;
  assert.equal(write('other.env', wrong).stderr, `Stopped: ${wrong} is not a Zenon address\n`);
  assert.match(write().stderr, /^Stopped: Usage: /);
});
