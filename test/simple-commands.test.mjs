// Runs `npm run server` and a buyer as two people would and pays once over HTTPS.
// One buyer is `npm run buyer`, the other uses the official x402 client. Only the
// Zenon node is synthetic. Dynamic Plasma is active on it, as on the public
// testnet. The wallet is a public test key.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as sdk from 'znn-typescript-sdk';

import {
  OPERATOR_TRUST_ACKNOWLEDGEMENT, OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE,
  OPERATOR_TRUSTED_PUBLIC_TESTNET_PROFILE_NAME, TESTNET_LIVE_ACKNOWLEDGEMENT,
} from '../src/zenon/operator-trusted-testnet-profile.js';
import { PAYEE, createWorkspace, freePort } from '../test-support/issued-provider-native-fixture.mjs';
import { startNode } from '../test-support/synthetic-zenon-node.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

for (const script of ['src/buyer-cli.js', 'examples/official-client.mjs']) test(`${script} pays the simple server over HTTPS`, { timeout: 120_000 }, async t => {
  const { directory, certPath, keyPath, tls } = createWorkspace(t), port = await freePort();
  const { mnemonic } = sdk.KeyStore.fromEntropy('42'.repeat(32));
  const payer = sdk.KeyStore.fromMnemonic(mnemonic).getKeyPair(0).getAddress().toString();
  const node = await startNode(t, tls, {
    requirement: {
      asset: sdk.ZNN_ZTS.toString(), amount: '1', payTo: PAYEE,
      extra: { zenonChain: OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE },
    },
    payer,
    dynamicPlasma: true,
  });
  // The server keeps its settlement journal next to its source files.
  for (const name of ['src', 'examples']) cpSync(join(ROOT, name), join(directory, name), { recursive: true });
  symlinkSync(join(ROOT, 'node_modules'), join(directory, 'node_modules'));

  function start(file, args, env) {
    const child = spawn(process.execPath, [file, ...args], {
      cwd: directory,
      env: {
        PATH: process.env.PATH,
        PAYMENT_MODE: 'zenon',
        ZENON_CHAIN_PROFILE_NAME: OPERATOR_TRUSTED_PUBLIC_TESTNET_PROFILE_NAME,
        ZENON_OPERATOR_TRUST_ACK: OPERATOR_TRUST_ACKNOWLEDGEMENT,
        ZENON_LIVE_ACK: TESTNET_LIVE_ACKNOWLEDGEMENT,
        ZENON_RPC_URL: node.rpcUrl,
        ...env,
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    t.after(() => { child.kill('SIGKILL'); });
    const exit = new Promise(resolve => { child.once('close', resolve); });
    return { child, exit, lines: createInterface({ input: child.stdout }) };
  }

  const server = start('src/server-cli.js', [], {
    PORT: String(port), ZENON_PAY_TO: PAYEE, TLS_CERT_FILE: certPath, TLS_KEY_FILE: keyPath,
  });
  for await (const line of server.lines) if (line === 'Zenon resource server listening.') break;
  server.child.stdout.resume();

  const buyer = start(script, [`https://127.0.0.1:${port}/paid`], {
    ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: certPath,
  });
  const output = [];
  for await (const line of buyer.lines) output.push(line);
  assert.equal(await buyer.exit, 0);
  assert.equal(output.includes('HTTP status: 200'), true, output.join('\n'));
  const [{ hash }] = node.published;
  assert.deepEqual(node.published.map(({ address, toAddress, amount }) => [address, toAddress, amount]), [[payer, PAYEE, '1']]);
  if (script.startsWith('examples/')) {
    const { success, transaction } = JSON.parse(output.find(line => line.startsWith('Receipt: ')).slice(9));
    assert.deepEqual([success, transaction], [true, hash]);
  }

  server.child.kill('SIGTERM');
  assert.equal(await server.exit, 0);
});
