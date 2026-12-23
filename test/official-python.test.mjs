// Runs both shops of docs/PYTHON_X402_SERVER.md with the official Python package. It has a folder
// of its own. The first lines of test-support/official-python/requirements.txt install it.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { buyReport } from '../test-support/buy-report.mjs';
import { ROOT, createLab, programsOf } from '../test-support/command-lab.mjs';
import { PAYEE, freePort } from '../test-support/issued-provider-native-fixture.mjs';

const FOLDER = join(ROOT, 'test-support', 'official-python'), PYTHON = join(FOLDER, '.venv', 'bin', 'python');
const PAGE = 'PYTHON_X402_SERVER.md', PRICE = '100000';
const SHOPS = {
  Flask: (port, cert, key) => ['flask', '--app', 'shop', 'run', '--port', port, '--cert', cert, '--key', key],
  FastAPI: (port, cert, key) => ['uvicorn', 'shop:app', '--port', port, '--ssl-certfile', cert, '--ssl-keyfile', key],
};

test('the page and the test use the same version of the official Python package', () => {
  const page = readFileSync(join(ROOT, 'docs', PAGE), 'utf8'), [, version] = /\nx402==(\S+)/.exec(readFileSync(join(FOLDER, 'requirements.txt'), 'utf8'));
  assert.deepEqual([...page.matchAll(/x402\[[\w,]+\]==([\d.]+)/g)].map(([, shown]) => shown), [version, version]);
});

for (const [index, [name, commandOf]] of Object.entries(SHOPS).entries()) test(`a ${name} shop with the official Python package sells for ZNN`, {
  timeout: 120_000, skip: existsSync(PYTHON) ? false : 'The official Python package is not installed',
}, async t => {
  const lab = await createLab(t), [PORT, FACILITATOR_PORT] = (await Promise.all([freePort(), freePort()])).map(String);
  lab.node.setBalance(10n * BigInt(PRICE));
  await lab.start('src/facilitator-cli.js', [], { FACILITATOR_PORT }).ready('x402 facilitator listening');
  const folder = join(lab.directory, 'python');
  mkdirSync(folder);
  const [scheme, ...shops] = programsOf(PAGE, [['127.0.0.1:8403', `127.0.0.1:${FACILITATOR_PORT}`], ['z1...', PAYEE]], 'python');
  writeFileSync(join(folder, 'zenon_x402.py'), scheme);
  writeFileSync(join(folder, 'shop.py'), shops[index]);
  const shop = spawn(PYTHON, ['-m', ...commandOf(PORT, lab.certPath, lab.server.TLS_KEY_FILE)], { cwd: folder, stdio: 'inherit' });
  t.after(() => shop.kill());
  await buyReport(lab, `https://127.0.0.1:${PORT}/report`, PRICE);
});
