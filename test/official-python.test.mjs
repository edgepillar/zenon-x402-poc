// Runs both shops of docs/PYTHON_X402_SERVER.md with the official Python package. It has a folder
// of its own. The first lines of test-support/official-python/requirements.txt install it.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { get } from 'node:https';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { assertOwnPage } from '../test-support/browser.mjs';
import { UNUSUAL_TEXT, buyReport } from '../test-support/buy-report.mjs';
import { assertNothingIsFree } from '../test-support/free-address.mjs';
import { ROOT, createLab, programsOf } from '../test-support/command-lab.mjs';
import { PAYEE, freePort } from '../test-support/workspace.mjs';
import { startTlsProxy } from '../test-support/tls-proxy.mjs';

const FOLDER = join(ROOT, 'test-support', 'official-python'), PYTHON = join(FOLDER, '.venv', 'bin', 'python');
const PAGE = 'PYTHON_X402_SERVER.md', PRICE = '100000';
/** What the page says about people with a browser. */
const ownPage = () => /`("custom_paywall_html": .*)`/.exec(readFileSync(join(ROOT, 'docs', PAGE), 'utf8'))[1];
const SHOPS = {
  Flask: ['--cert', '--key', 'flask', '--app', 'shop', 'run'],
  FastAPI: ['--ssl-certfile', '--ssl-keyfile', 'uvicorn', 'shop:app'],
};

test('the page and the test use the same version of the official Python package', () => {
  const page = readFileSync(join(ROOT, 'docs', PAGE), 'utf8'), [, version] = /\nx402==(\S+)/.exec(readFileSync(join(FOLDER, 'requirements.txt'), 'utf8'));
  assert.deepEqual([...page.matchAll(/x402\[[\w,]+\]==([\d.]+)/g)].map(([, shown]) => shown), [version, version]);
});

for (const [index, [name, [certificate, key, ...command]]] of Object.entries(SHOPS).entries()) test(`a ${name} shop with the official Python package sells for ZNN`, {
  timeout: 120_000, skip: existsSync(PYTHON) ? false : 'The official Python package is not installed',
}, async t => {
  const lab = await createLab(t), [PORT, INNER_PORT, FACILITATOR_PORT] = (await Promise.all([freePort(), freePort(), freePort()])).map(String);
  lab.node.setBalance(10n * BigInt(PRICE));
  await lab.start('src/facilitator-cli.js', [], { FACILITATOR_PORT }).ready('x402 facilitator listening');
  const folder = join(lab.directory, 'python');
  mkdirSync(folder);
  const [scheme, ...shops] = programsOf(PAGE, [['127.0.0.1:8403', `127.0.0.1:${FACILITATOR_PORT}`], ['z1...', PAYEE]], 'python');
  writeFileSync(join(folder, 'zenon_x402.py'), scheme);
  function start(program, ...options) {
    writeFileSync(join(folder, 'shop.py'), program);
    const shop = spawn(PYTHON, ['-m', ...command, ...options], { cwd: folder, stdio: 'inherit' });
    t.after(() => shop.kill());
    return shop;
  }
  // The digest of the payment covers the texts of the offer, so Python and JavaScript have to agree on them.
  const described = shops[index].replace('"accepts": {', `"description": ${JSON.stringify(UNUSUAL_TEXT)}, ${ownPage()}, "accepts": {`);
  const shop = start(described, '--port', PORT, certificate, lab.certPath, key, lab.server.TLS_KEY_FILE);
  await buyReport(lab, `https://127.0.0.1:${PORT}/report?city=Z%C3%BCrich&tag=a%26b`, PRICE);

  await assertNothingIsFree(lab, Number(PORT));
  await assertOwnPage(lab, `https://127.0.0.1:${PORT}/report`, '<h1>My report</h1>');

  // A proxy adds TLS to the same shop. Only Flask needs the last program of the page.
  shop.kill();
  await once(shop, 'exit');
  start(name === 'Flask' ? shops[index] + shops.at(-1) : shops[index], '--port', INNER_PORT);
  await buyReport(lab, `${await startTlsProxy(t, lab.tls, Number(INNER_PORT))}/report`, PRICE);
});

// With its usual settings, gunicorn answers nobody else meanwhile, and it ends the request after 30 seconds.
test('a Flask shop with gunicorn serves others while a buyer waits for the network', {
  timeout: 180_000, skip: existsSync(PYTHON) ? false : 'The official Python package is not installed',
}, async t => {
  const lab = await createLab(t), folder = join(lab.directory, 'gunicorn');
  const [PORT, FACILITATOR_PORT] = (await Promise.all([freePort(), freePort()])).map(String);
  lab.node.setBalance(10n * BigInt(PRICE));
  await lab.start('src/facilitator-cli.js', [], { FACILITATOR_PORT }).ready('x402 facilitator listening');
  mkdirSync(folder);
  const programs = programsOf(PAGE, [['127.0.0.1:8403', `127.0.0.1:${FACILITATOR_PORT}`], ['z1...', PAYEE]], 'python');
  writeFileSync(join(folder, 'zenon_x402.py'), programs[0]);
  writeFileSync(join(folder, 'shop.py'), programs[1] + programs.at(-1));
  const [command] = programsOf(PAGE, [['127.0.0.1:3000', `127.0.0.1:${PORT}`]], 'sh').filter(text => text.startsWith('gunicorn '));
  // It keeps a file in the home of its user.
  const shop = spawn(PYTHON, ['-m', ...command.trim().split(' ')], { cwd: folder, stdio: 'inherit', env: { ...process.env, HOME: folder } });
  t.after(() => shop.kill());
  const url = `${await startTlsProxy(t, lab.tls, Number(PORT))}/report`, ask = () => new Promise((resolve, reject) => {
    get(url, { ca: lab.tls.cert }, reply => resolve(reply.resume().statusCode)).once('error', reject);
  });
  await lab.waitUntil(async () => await ask() === 402);
  lab.node.hold(true);
  const purchase = buyReport(lab, url, PRICE);
  await lab.waitUntil(() => lab.node.published.length === 1);
  const from = performance.now();
  assert.equal(await ask(), 402);
  assert(performance.now() - from < 5_000);
  await sleep(33_000);
  lab.node.hold(false);
  await purchase;
});
