// Builds the shop of docs/GO_X402_SERVER.md with the official Go package and sells with it. The
// package has a folder of its own. This downloads it:
//
//   cd test-support/official-go && go mod download
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { once } from 'node:events';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import { assertOwnPage } from '../test-support/browser.mjs';
import { UNUSUAL_TEXT, buyReport } from '../test-support/buy-report.mjs';
import { PRICES, USDC_HEADER, ZNN_HEADER, cheatShopAt } from '../test-support/cheating-buyers.mjs';
import { assertNothingIsFree } from '../test-support/free-address.mjs';
import { ROOT, createLab, mnemonic, programsOf } from '../test-support/command-lab.mjs';
import { PAYEE, freePort } from '../test-support/workspace.mjs';
import { lateBuyer } from '../test-support/programs.mjs';
import { startTlsProxy } from '../test-support/tls-proxy.mjs';

const FOLDER = join(ROOT, 'test-support', 'official-go'), PAGE = 'GO_X402_SERVER.md', PRICE = '100000', STEPS = Number(process.env.TRIAL_STEPS ?? 100);
/** What the page says about people with a browser. */
const ownPage = () => /`(CustomPaywallHTML: .*)`/.exec(readFileSync(join(ROOT, 'docs', PAGE), 'utf8'))[1];
/** Go never downloads anything during the test. */
const go = (cwd, ...args) => spawnSync('go', args, {
  cwd, encoding: 'utf8', env: { ...process.env, GOPROXY: 'off', GOSUMDB: 'off', GOTOOLCHAIN: 'local', GOFLAGS: '-mod=readonly' },
});
/** Starts the module of a shop, whose files are there already, with the commands of the page. */
function startModule(folder) {
  const commands = [...readFileSync(join(ROOT, 'docs', PAGE), 'utf8').matchAll(/^ +go ((?:mod|get) .*)$/gm)].map(([, command]) => command.split(' '));
  assert.deepEqual(commands.map(([name]) => name), ['mod', 'get']);
  for (const command of commands) {
    const { status, stderr } = go(folder, ...command);
    assert.equal(status, 0, stderr);
  }
}

test('the page and the test use the same version of the official Go package', () => {
  const page = readFileSync(join(ROOT, 'docs', PAGE), 'utf8'), [, version] = /x402\/go\/v2 (v\S+)/.exec(readFileSync(join(FOLDER, 'go.mod'), 'utf8'));
  assert.deepEqual([...page.matchAll(/x402\/go\/v2\S*@(v[\d.]+)/g)].map(([, shown]) => shown), [version, version]);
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
  startModule(folder);
  copyFileSync(lab.certPath, join(folder, 'tls-cert.pem'));
  copyFileSync(lab.server.TLS_KEY_FILE, join(folder, 'tls-key.pem'));
  function start() {
    const { status, stderr } = go(folder, 'build', '-o', 'shop', '.');
    assert.equal(status, 0, stderr);
    const shop = spawn('./shop', { cwd: folder, stdio: ['ignore', 'inherit', 'pipe'] });
    shop.stderr.pipe(process.stderr, { end: false });
    t.after(() => shop.kill());
    return shop;
  }
  // The digest of the payment covers the texts of the offer, so Go and JavaScript have to agree on them.
  writeFileSync(join(folder, 'main.go'), programs[1].replace('{Accepts:', `{Description: ${JSON.stringify(UNUSUAL_TEXT)}, ${ownPage()}, Accepts:`));
  // After a new start of the computer, the shop can be there before its facilitator. It must not make offers that nobody can pay.
  const shop = start(), waiting = createInterface(shop.stderr), [line] = await once(waiting, 'line');
  assert.match(line, /Waiting for the facilitator: .*connection refused/);
  await assert.rejects(fetch(`https://127.0.0.1:${PORT}/report`), ({ cause }) => cause.code === 'ECONNREFUSED');
  const facilitator = lab.start('src/facilitator-cli.js', [], { FACILITATOR_PORT });
  await facilitator.ready('x402 facilitator listening');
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
  writeFileSync(join(folder, 'replies.go'), replies);
  writeFileSync(join(folder, 'main.go'), main.replace(handler, route.replace('"..."}`', '"...","id":"` + rand.Text() + `"}`')).replace(/\tlog\.Fatal\(.*\n/, lastLine)
    .replace('import (\n', 'import (\n\t"crypto/rand"\n'));
  // The shop next to USDC gets such a header only after the facilitator for USDC has checked it. Each work makes something else.
  writeFileSync(join(folder, 'usdc_test.go'), `package main

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"testing"

	x402 "github.com/x402-foundation/x402/go/v2"
	x402http "github.com/x402-foundation/x402/go/v2/http"
)

type asked struct{ x402http.HTTPAdapter }

func (asked) GetHeader(name string) string {
	if name == "PAYMENT-SIGNATURE" {
		return "${ZNN_HEADER}"
	}
	return ""
}

// The work fails, so nothing is kept. The price of now is 500, and the one of then was 1. Only a GET can come back for that.
func TestMethods(t *testing.T) {
	for _, one := range [][3]string{{"GET", "GET", "1"}, {"GET", "POST", "500"}, {"POST", "GET", "500"}, {"POST", "POST", "500"}} {
		folder := t.TempDir()
		request, reply := httptest.NewRequest(one[0], "/report", nil), httptest.NewRecorder()
		request.Header.Set("PAYMENT-SIGNATURE", "${ZNN_HEADER}")
		KeepReplies(folder, func(*http.Request) ([]byte, error) { return nil, errors.New("away") })(reply, request)
		price, err := PriceOf(folder, x402.AssetAmount{Amount: "500"})(context.Background(), x402http.HTTPRequestContext{Adapter: asked{}, Method: one[1]})
		if amount := price.(x402.AssetAmount).Amount; reply.Code != 500 || err != nil || amount != one[2] {
			t.Fatal(one, reply.Code, err, amount)
		}
	}
}

func TestUSDC(t *testing.T) {
	folder, works := t.TempDir(), 0
	serve := KeepReplies(folder, func(*http.Request) ([]byte, error) { works++; return []byte(strconv.Itoa(works)), nil })
	for _, expected := range []string{"1", "2"} {
		request, reply := httptest.NewRequest("GET", "/report", nil), httptest.NewRecorder()
		request.Header.Set("PAYMENT-SIGNATURE", "${USDC_HEADER}")
		serve(reply, request)
		if reply.Code != 200 || reply.Body.String() != expected {
			t.Fatal(reply.Code, reply.Body.String())
		}
	}
	// Only the file with which the shop has tried the folder.
	if files, _ := os.ReadDir(folder); len(files) != 1 {
		t.Fatal(files)
	}
}
`);
  const usdc = go(folder, 'test', '-run', 'TestUSDC|TestMethods', '.');
  assert.equal(usdc.status, 0, usdc.stdout + usdc.stderr);
  // Where it cannot keep them, the shop would take money for nothing. So it does not start.
  writeFileSync(join(folder, 'replies'), 'a file');
  const refused = start(), [reason] = await once(createInterface(refused.stderr), 'line');
  assert.match(reason, /The replies need a folder that this program may write: /);
  rmSync(join(folder, 'replies'));
  const keeping = start(), repeat = await buyReport(lab, proxy, PRICE, { keepsReplies: true });
  await repeat();
  keeping.kill();
  await once(keeping, 'exit');
  const working = start();
  await lab.waitUntil(() => repeat().then(() => true, () => false));

  // The work fails after somebody has paid, and then the price changes. The next request gets the report for the payment of before.
  working.kill();
  await once(working, 'exit');
  const file = join(folder, 'main.go'), work = 'KeepReplies("replies", func(r *http.Request) ([]byte, error) {\n', kept = readFileSync(file, 'utf8');
  const [priceLine] = /^Price: PriceOf\(.*$/m.exec(programs.find(program => program.startsWith('Price: PriceOf('))), known = 'Price: x402.AssetAmount{Amount: "100000", Asset: "zts1znnxxxxxxxxxxxxx9z4ulx"},';
  assert(kept.includes(work) && kept.includes(known));
  writeFileSync(file, kept.replace(known, priceLine.replace('200000', PRICE)).replace(work, `${work}\t\tif _, err := os.Stat("broken"); err == nil {\n\t\t\treturn nil, errors.New("the database is away")\n\t\t}\n`).replace('import (\n', 'import (\n\t"errors"\n\t"os"\n'));
  writeFileSync(join(folder, 'broken'), '');
  const reasons = [], paid = lab.node.published.length, open = async () => {
    const shop = start();
    createInterface(shop.stderr).on('line', line => reasons.push(line));
    await lab.waitUntil(() => fetch(`http://127.0.0.1:${PORT}/report`).then(({ status }) => status === 402, () => false));
    return shop;
  };
  let last = await open();
  const buyer = join(folder, 'patient-buyer.mjs');
  writeFileSync(buyer, `
    import { spawnSync } from 'node:child_process';
    import { createZenonFetch } from ${JSON.stringify(pathToFileURL(join(ROOT, 'src', 'zenon-fetch.js')).href)};
    const pay = createZenonFetch({ limits: { zts1znnxxxxxxxxxxxxx9z4ulx: {} } });
    const reply = await pay('${proxy}');
    console.log(reply.status, (await reply.text()).trim().slice(0, 15));
    const sales = ${JSON.stringify([join(ROOT, 'examples', 'sales.mjs'), 'undelivered', join(lab.directory, '.runtime', 'facilitator'), 'replies'])};
    const { stdout } = spawnSync(process.execPath, ['--no-warnings', ...sales], { encoding: 'utf8' });
    console.log('open:', stdout.match(/keeps no reply|No payment without a reply/g)?.join());`);
  const buy = async () => {
    const lines = await lab.start(buyer, [], { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: lab.certPath }, folder).output();
    return [...lines.filter(line => /^(\d{3}|open:) /.test(line)), ...lab.node.published.slice(paid).map(({ amount }) => amount)];
  };
  // Meanwhile the seller sees this one payment, and none of the sales from before the shop kept its replies.
  assert.deepEqual(await buy(), ['500 work_failed', 'open: keeps no reply', PRICE], reasons.join('\n'));
  last.kill();
  await once(last, 'exit');
  rmSync(join(folder, 'broken'));
  writeFileSync(file, readFileSync(file, 'utf8').replace(priceLine.replace('200000', PRICE), priceLine));
  last = await open();
  for (const amounts of [[PRICE], [PRICE, '200000']]) {
    assert.deepEqual(await buy(), ['200 {"report":"..."', 'open: No payment without a reply', ...amounts], reasons.join('\n'));
  }
  assert.equal(reasons.filter(line => line.endsWith('work_failed: the database is away')).length, 1, reasons.join('\n'));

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

test('a shop in Go sends the token of its facilitator', {
  timeout: 300_000, skip: go(FOLDER, 'mod', 'download').status === 0 ? false : 'The official Go package is not there',
}, async t => {
  const lab = await createLab(t), [PORT, FACILITATOR_PORT] = (await Promise.all([freePort(), freePort()])).map(String), folder = join(lab.directory, 'token');
  lab.node.setBalance(10n * BigInt(PRICE));
  mkdirSync(folder);
  const programs = programsOf(PAGE, [['https://facilitator.example', `http://127.0.0.1:${FACILITATOR_PORT}`], ['127.0.0.1:8402', `127.0.0.1:${PORT}`], ['z1...', PAYEE]], 'go');
  const [token, given] = ['type token string', 'AuthProvider: token('].map(text => programs.find(program => program.includes(text))), known = /^\t\tFacilitator: .*\n/m;
  assert.match(programs[1], known);
  const main = programs[1].replace(known, given).replace('import (\n', 'import (\n\t"os"\n');
  for (const [name, program] of Object.entries({ 'zenon.go': programs[0], 'main.go': main, 'token.go': token })) writeFileSync(join(folder, name), program);
  startModule(folder);
  copyFileSync(lab.certPath, join(folder, 'tls-cert.pem'));
  copyFileSync(lab.server.TLS_KEY_FILE, join(folder, 'tls-key.pem'));
  const { status, stderr } = go(folder, 'build', '-o', 'shop', '.');
  assert.equal(status, 0, stderr);
  await lab.start('src/facilitator-cli.js', [], { FACILITATOR_PORT, FACILITATOR_TOKEN: 'another,secret' }).ready('x402 facilitator listening');
  const start = FACILITATOR_TOKEN => {
    const shop = spawn('./shop', { cwd: folder, stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, FACILITATOR_TOKEN } });
    t.after(() => shop.kill());
    return shop;
  };
  const refused = start('wrong'), [line] = await once(createInterface(refused.stderr), 'line');
  assert.match(line, /Waiting for the facilitator: .*401.*unauthorized/);
  refused.kill();
  start('secret').stderr.resume();
  await buyReport(lab, `https://127.0.0.1:${PORT}/report`, PRICE);
});

test('a shop in Go follows a rate, and no buyer gets more than they have paid for', {
  timeout: 300_000, skip: go(FOLDER, 'mod', 'download').status === 0 ? false : 'The official Go package is not there',
}, async t => {
  const lab = await createLab(t), [PORT, FACILITATOR_PORT] = (await Promise.all([freePort(), freePort()])).map(String), folder = join(lab.directory, 'cheated');
  lab.node.setBalance(100_000_000n);
  mkdirSync(folder);
  const programs = programsOf(PAGE, [
    ['127.0.0.1:8403', `127.0.0.1:${FACILITATOR_PORT}`], ['127.0.0.1:8402', `127.0.0.1:${PORT}`], ['z1...', PAYEE],
  ], 'go');
  const [rates, waiting] = ['func readRate()', 'go followRate()'].map(text => programs.find(program => program.includes(text)));
  // The rate comes from a file. As long as it is the same, the shop has nothing new.
  writeFileSync(join(folder, 'rate.txt'), '0.5');
  writeFileSync(join(folder, 'rates.go'), rates.replace('5 * time.Minute', '100 * time.Millisecond').replace('import (\n', 'import (\n\t"errors"\n\t"os"\n').replace('{ return 0.5, nil }', `{
\tcontent, _ := os.ReadFile("rate.txt")
\trate, err := strconv.ParseFloat(string(content), 64)
\tif known := rates.Load(); err == nil && known != nil && known[0] == rate {
\t\terr = errors.New("nothing new")
\t}
\treturn rate, err
}`));
  // The shop of the page with more routes. Each has the handler of the page.
  const [, handler] = /(\tshop\.HandleFunc\([\s\S]*?\n\t\}\)\n)/.exec(programs[1]), [, route] = /("GET \/report": \{Accepts: x402http\.PaymentOptions\{\{[\s\S]*?\n\t\t\}\}\})/.exec(programs[1]);
  const paths = Object.entries(PRICES), routes = paths.map(([path, price]) => route.replace('/report', path).replace(`"${PRICE}"`, `"${price}"`).replace('MaxTimeoutSeconds: 60', 'MaxTimeoutSeconds: 5'));
  const main = programs[1].replace(handler, [...paths.map(([path]) => path), '/quote'].map(path => handler.replace('/report', path)).join('') + waiting)
    .replace(route, [...routes, `"GET /quote": {Accepts: oneCent("${PAYEE}")}`].join(', '));
  for (const [name, program] of Object.entries({ 'zenon.go': programs[0], 'main.go': main })) writeFileSync(join(folder, name), program);
  startModule(folder);
  copyFileSync(lab.certPath, join(folder, 'tls-cert.pem'));
  copyFileSync(lab.server.TLS_KEY_FILE, join(folder, 'tls-key.pem'));
  function start() {
    const { status, stderr } = go(folder, 'build', '-o', 'shop', '.');
    assert.equal(status, 0, stderr);
    const running = spawn('./shop', { cwd: folder, stdio: 'ignore' });
    t.after(() => running.kill());
    return running;
  }
  const facilitator = lab.start('src/facilitator-cli.js', [], { FACILITATOR_PORT });
  await facilitator.ready('x402 facilitator listening');
  const shop = start();

  await buyReport(lab, `https://127.0.0.1:${PORT}/quote`, '2000000');
  writeFileSync(join(folder, 'buyer.mjs'), lateBuyer(`https://127.0.0.1:${PORT}/quote`, '1'));
  const output = await lab.start(join(folder, 'buyer.mjs'), [], { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: lab.certPath }, folder).output();
  assert.equal(output.at(-1), '2000000,2000000 1000000,2000000 200 ...');

  const cheat = async keepsReplies => {
    const counts = await cheatShopAt(`https://127.0.0.1:${PORT}`, { ...lab, directory: join(lab.directory, `buyers-${keepsReplies}`) }, { seed: randomInt(2 ** 31), steps: STEPS, keepsReplies });
    t.diagnostic(JSON.stringify(counts));
    assert(counts.delivered > 0);
  };
  await cheat(false);

  // The same shop keeps its replies, so a used payment is good again. Each work of the shop makes something else.
  shop.kill();
  await once(shop, 'exit');
  await facilitator.stop();
  await lab.start('src/facilitator-cli.js', [], { FACILITATOR_PORT, FACILITATOR_ACCEPTS_USED_PAYMENTS: 'yes' }).ready('x402 facilitator listening');
  const [replies, keeping] = ['func KeepReplies(', 'KeepReplies("replies"'].map(text => programs.find(program => program.includes(text)));
  writeFileSync(join(folder, 'replies.go'), replies);
  const other = paths.map(([path]) => keeping.replace('/report', path).replace('"..."}`', '"...","id":"` + rand.Text() + `"}`')).join('');
  // It also takes payments for the price of then. That must be no way to a cheaper price.
  const priced = main.replaceAll(/Price: (x402\.AssetAmount\{.*?\}),/g, 'Price: PriceOf("replies", $1),');
  assert.equal(priced.split('PriceOf(').length, paths.length + 1);
  writeFileSync(join(folder, 'main.go'), paths.reduce((program, [path]) => program.replace(handler.replace('/report', path), ''), priced)
    .replace(waiting, other + waiting).replace('import (\n', 'import (\n\t"crypto/rand"\n'));
  start();
  await cheat(true);
});
