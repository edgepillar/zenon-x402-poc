// Builds the shop of docs/GO_X402_SERVER.md with the official Go package and sells with it. The
// package has a folder of its own. This downloads it:
//
//   cd test-support/official-go && go mod download
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { assertOwnPage } from '../test-support/browser.mjs';
import { UNUSUAL_TEXT, buyReport } from '../test-support/buy-report.mjs';
import { assertNothingIsFree } from '../test-support/free-address.mjs';
import { ROOT, createLab, programsOf } from '../test-support/command-lab.mjs';
import { PAYEE, freePort } from '../test-support/workspace.mjs';
import { startTlsProxy } from '../test-support/tls-proxy.mjs';

const FOLDER = join(ROOT, 'test-support', 'official-go'), PAGE = 'GO_X402_SERVER.md', PRICE = '100000';
/** What the page says about people with a browser. */
const ownPage = () => /`(CustomPaywallHTML: .*)`/.exec(readFileSync(join(ROOT, 'docs', PAGE), 'utf8'))[1];
/** Go never downloads anything during the test. */
const go = (cwd, ...args) => spawnSync('go', args, {
  cwd, encoding: 'utf8', env: { ...process.env, GOPROXY: 'off', GOTOOLCHAIN: 'local', GOFLAGS: '-mod=readonly' },
});

test('the page and the test use the same version of the official Go package', () => {
  const page = readFileSync(join(ROOT, 'docs', PAGE), 'utf8'), [, version] = /x402\/go\/v2 (v\S+)/.exec(readFileSync(join(FOLDER, 'go.mod'), 'utf8'));
  assert.deepEqual([...page.matchAll(/x402\/go\/v2@(v[\d.]+)/g)].map(([, shown]) => shown), [version]);
});

test('a shop with the official Go package sells for ZNN', {
  timeout: 300_000, skip: go(FOLDER, 'mod', 'download').status === 0 ? false : 'The official Go package is not there',
}, async t => {
  const lab = await createLab(t), [PORT, FACILITATOR_PORT] = (await Promise.all([freePort(), freePort()])).map(String);
  lab.node.setBalance(10n * BigInt(PRICE));
  const folder = join(lab.directory, 'go');
  mkdirSync(folder);
  const programs = programsOf(PAGE, [
    ['127.0.0.1:8403', `127.0.0.1:${FACILITATOR_PORT}`], ['127.0.0.1:8402', `127.0.0.1:${PORT}`], ['z1...', PAYEE],
  ], 'go');
  for (const [index, name] of ['zenon.go', 'main.go', 'proxy.go'].entries()) writeFileSync(join(folder, name), programs[index]);
  for (const name of ['go.mod', 'go.sum']) copyFileSync(join(FOLDER, name), join(folder, name));
  copyFileSync(lab.certPath, join(folder, 'tls-cert.pem'));
  copyFileSync(lab.server.TLS_KEY_FILE, join(folder, 'tls-key.pem'));
  function start() {
    const { status, stderr } = go(folder, 'build', '-o', 'shop', '.');
    assert.equal(status, 0, stderr);
    const shop = spawn('./shop', { cwd: folder, stdio: 'inherit' });
    t.after(() => shop.kill());
    return shop;
  }
  const facilitator = lab.start('src/facilitator-cli.js', [], { FACILITATOR_PORT });
  await facilitator.ready('x402 facilitator listening');
  // The digest of the payment covers the texts of the offer, so Go and JavaScript have to agree on them.
  writeFileSync(join(folder, 'main.go'), programs[1].replace('{Accepts:', `{Description: ${JSON.stringify(UNUSUAL_TEXT)}, ${ownPage()}, Accepts:`));
  const shop = start();
  await buyReport(lab, `https://127.0.0.1:${PORT}/report?city=Z%C3%BCrich&tag=a%26b`, PRICE);

  await assertNothingIsFree(lab, Number(PORT));
  await assertOwnPage(lab, `https://127.0.0.1:${PORT}/report`, '<h1>My report</h1>');

  // A proxy adds TLS to the same shop. The page shows another last line for it.
  shop.kill();
  await once(shop, 'exit');
  const [, main, , lastLine] = programs;
  writeFileSync(join(folder, 'main.go'), main.replace(/\tlog\.Fatal\(.*\n/, lastLine));
  const behindProxy = start(), proxy = `${await startTlsProxy(t, lab.tls, Number(PORT))}/report`;
  await buyReport(lab, proxy, PRICE);

  // This shop keeps its replies, and its facilitator accepts a used payment again.
  behindProxy.kill();
  await once(behindProxy, 'exit');
  await facilitator.stop();
  const accepting = lab.start('src/facilitator-cli.js', [], { FACILITATOR_PORT, FACILITATOR_ACCEPTS_USED_PAYMENTS: 'yes' });
  await accepting.ready('x402 facilitator listening');
  const [replies, route] = programs.slice(4), handler = /\tshop\.HandleFunc\([\s\S]*?\n\t\}\)\n/;
  assert.match(main, handler);
  mkdirSync(join(folder, 'replies'));
  writeFileSync(join(folder, 'replies.go'), replies);
  writeFileSync(join(folder, 'main.go'), main.replace(handler, route.replace('"..."}`', '"...","id":"` + rand.Text() + `"}`')).replace(/\tlog\.Fatal\(.*\n/, lastLine)
    .replace('import (\n', 'import (\n\t"crypto/rand"\n'));
  const keeping = start(), repeat = await buyReport(lab, proxy, PRICE, { keepsReplies: true });
  await repeat();
  keeping.kill();
  await once(keeping, 'exit');
  const last = start();
  await lab.waitUntil(() => repeat().then(() => true, () => false));

  // The price depends on the request. This shop keeps no replies, so a payment is good only once again.
  last.kill();
  await once(last, 'exit');
  await accepting.stop();
  await lab.start('src/facilitator-cli.js', [], { FACILITATOR_PORT }).ready('x402 facilitator listening');
  const prices = programs.find(program => program.includes('var priceOfWords')), fixed = /Price: x402\.AssetAmount\{.*\},/;
  assert.match(main, fixed);
  writeFileSync(join(folder, 'prices.go'), prices);
  writeFileSync(join(folder, 'main.go'), main.replace(fixed, 'Price: priceOfWords,').replace(/\tx402 ".*"\n/, ''));
  rmSync(join(folder, 'replies.go'));
  start();
  await buyReport(lab, `https://127.0.0.1:${PORT}/report?words=7`, '700');
  await buyReport(lab, `https://127.0.0.1:${PORT}/report?words=-7`, PRICE);
});
