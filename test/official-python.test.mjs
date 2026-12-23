// Runs the shop of docs/PYTHON_X402_SERVER.md with the official Python package. It has a folder
// of its own. The first lines of test-support/official-python/requirements.txt install it.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { get } from 'node:https';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { x402Client, x402HTTPClient } from '@x402/core/client';

import { ExactZenonScheme } from '../src/x402-exact-zenon-client-scheme.js';
import { openZenonWallet } from '../src/zenon-wallet.js';
import { ROOT, asset, createLab, mnemonic, network, programsOf } from '../test-support/command-lab.mjs';
import { PAYEE, freePort } from '../test-support/issued-provider-native-fixture.mjs';

const FOLDER = join(ROOT, 'test-support', 'official-python'), PYTHON = join(FOLDER, '.venv', 'bin', 'python');
const PAGE = 'PYTHON_X402_SERVER.md', PRICE = '100000';

test('a shop with the official Python package sells for ZNN', {
  timeout: 120_000, skip: existsSync(PYTHON) ? false : 'The official Python package is not installed',
}, async t => {
  const [, version] = /x402\[flask,httpx\]==([\d.]+)/.exec(readFileSync(join(ROOT, 'docs', PAGE), 'utf8'));
  assert.equal(readFileSync(join(FOLDER, 'requirements.txt'), 'utf8').includes(`\nx402==${version} `), true);

  const lab = await createLab(t), [PORT, FACILITATOR_PORT] = (await Promise.all([freePort(), freePort()])).map(String);
  lab.node.setBalance(10n * BigInt(PRICE));
  await lab.start('src/facilitator-cli.js', [], { FACILITATOR_PORT }).ready('x402 facilitator listening');
  const folder = join(lab.directory, 'python');
  mkdirSync(folder);
  const programs = programsOf(PAGE, [['127.0.0.1:8403', `127.0.0.1:${FACILITATOR_PORT}`], ['z1...', PAYEE]], 'python');
  for (const [index, name] of ['zenon_x402.py', 'shop.py'].entries()) writeFileSync(join(folder, name), programs[index]);
  const shop = spawn(PYTHON, [
    '-m', 'flask', '--app', 'shop', 'run', '--port', PORT, '--cert', lab.certPath, '--key', lab.server.TLS_KEY_FILE,
  ], { cwd: folder, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => shop.kill());
  for await (const line of createInterface({ input: shop.stdout })) if (line.includes('Serving Flask app')) break;

  const url = `https://127.0.0.1:${PORT}/report`;
  const ask = (address, headers = {}) => new Promise((resolve, reject) => {
    get(address, { ca: lab.tls.cert, headers }, resolve).once('error', reject);
  });
  /** The shop needs a moment to open its port. */
  const waitForShop = async () => {
    for (;;) {
      try { return await ask(url); }
      catch (error) { if (error.code !== 'ECONNREFUSED') throw error; }
    }
  };
  const wallet = openZenonWallet({
    limits: { [asset]: { payment: PRICE } }, environment: { ...lab.settings, ZENON_MNEMONIC: mnemonic }, folder: join(folder, 'payments'),
  });
  const client = new x402HTTPClient(
    new x402Client().setSpendControls({ allowedAssets: [{ network, asset }] }).register(network, new ExactZenonScheme(wallet)),
  );
  const offer = await waitForShop();
  const payment = client.encodePaymentSignatureHeader(await client.createPaymentPayload(
    client.getPaymentRequiredResponse(name => offer.headers[name.toLowerCase()]),
  ));
  const receiptOf = ({ headers }) => client.getPaymentSettleResponse(name => headers[name.toLowerCase()]);

  // The payment is for the report, not for another address of the same shop.
  const other = await ask(`${url}?of=another-day`, payment);
  assert.equal(other.statusCode, 402);
  assert.match(receiptOf(other).errorReason, /invalid_exact_zenon_resource_mismatch$/);
  assert.equal(lab.node.published.length, 0);

  const bought = await ask(url, payment);
  assert.equal(bought.statusCode, 200);
  assert.deepEqual(JSON.parse((await bought.toArray()).join('')), { report: '...' });
  assert.deepEqual(lab.node.published.map(({ hash, toAddress, amount }) => [hash, toAddress, amount]), [[receiptOf(bought).transaction, PAYEE, PRICE]]);
  const again = await ask(url, payment);
  assert.deepEqual([again.statusCode, receiptOf(again).errorReason], [402, 'duplicate_settlement']);
});
