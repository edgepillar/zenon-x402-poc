// Runs both shops of docs/PYTHON_X402_SERVER.md with the official Python package. It has a folder
// of its own. The first lines of test-support/official-python/requirements.txt install it.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { get } from 'node:https';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

import { assertOwnPage } from '../test-support/browser.mjs';
import { UNUSUAL_TEXT, buyReport } from '../test-support/buy-report.mjs';
import { PRICES, USDC_HEADER, ZNN_HEADER, cheatShopAt } from '../test-support/cheating-buyers.mjs';
import { assertNothingIsFree } from '../test-support/free-address.mjs';
import { ROOT, createLab, mnemonic, programsOf } from '../test-support/command-lab.mjs';
import { PAYEE, freePort } from '../test-support/workspace.mjs';
import { lateBuyer } from '../test-support/programs.mjs';
import { startTlsProxy } from '../test-support/tls-proxy.mjs';

const FOLDER = join(ROOT, 'test-support', 'official-python'), PYTHON = join(FOLDER, '.venv', 'bin', 'python');
const PAGE = 'PYTHON_X402_SERVER.md', PRICE = '100000', STEPS = Number(process.env.TRIAL_STEPS ?? 100);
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

for (const [index, [name, [certificate, key, ...command]]] of Object.entries(SHOPS).entries()) test(`a ${name} shop sends the token of its facilitator`, {
  timeout: 120_000, skip: existsSync(PYTHON) ? false : 'The official Python package is not installed',
}, async t => {
  const lab = await createLab(t), folder = join(lab.directory, 'token'), [FACILITATOR_PORT, ...ports] = (await Promise.all([freePort(), freePort(), freePort()])).map(String);
  lab.node.setBalance(10n * BigInt(PRICE));
  await lab.start('src/facilitator-cli.js', [], { FACILITATOR_PORT, FACILITATOR_TOKEN: 'another,secret' }).ready('x402 facilitator listening');
  mkdirSync(folder);
  const programs = programsOf(PAGE, [['https://facilitator.example', `http://127.0.0.1:${FACILITATOR_PORT}`], ['z1...', PAYEE]], 'python');
  const lines = programs.find(program => program.includes('class Token')), known = /^facilitator = .*$/m;
  assert.match(programs[index + 1], known);
  writeFileSync(join(folder, 'zenon_x402.py'), programs[0]);
  writeFileSync(join(folder, 'shop.py'), programs[index + 1].replace(known, name === 'Flask' ? lines : lines.replace('ClientSync(', 'Client(')));
  for (const [place, FACILITATOR_TOKEN] of ['secret', 'wrong'].entries()) {
    const shop = spawn(PYTHON, ['-m', ...command, '--port', ports[place], certificate, lab.certPath, key, lab.server.TLS_KEY_FILE], {
      cwd: folder, stdio: 'inherit', env: { ...process.env, FACILITATOR_TOKEN },
    });
    t.after(() => shop.kill());
  }
  await buyReport(lab, `https://127.0.0.1:${ports[0]}/report`, PRICE);
  const ask = () => new Promise(resolve => {
    get(`https://127.0.0.1:${ports[1]}/report`, { ca: lab.tls.cert }, reply => resolve(reply.resume().statusCode)).once('error', () => resolve(undefined));
  });
  let status;
  await lab.waitUntil(async () => (status = await ask()) !== undefined);
  assert.equal(status, 500);
});

test('kept replies in Python leave a payment in USDC alone', { skip: existsSync(PYTHON) ? false : 'The official Python package is not installed' }, async t => {
  const { directory } = await createLab(t);
  writeFileSync(join(directory, 'replies.py'), programsOf(PAGE, [], 'python').find(program => program.includes('class PaidReplies')));
  // The shop next to USDC gets such a header only after the facilitator for USDC has checked it. Each work makes something else.
  const { stdout, stderr } = spawnSync(PYTHON, ['-c', `
import itertools, sys, types
from replies import PaidReplies
replies, work = PaidReplies("replies.sqlite"), itertools.count()
request = types.SimpleNamespace(method="GET", headers={"PAYMENT-SIGNATURE": sys.argv[1]})
print([replies.serve(request, lambda: next(work)) for _ in range(2)], replies.query("SELECT count(*) FROM replies"))`, USDC_HEADER], { cwd: directory, encoding: 'utf8' });
  assert.equal(stdout, '[0, 1] (0,)\n', stderr);
});

test('a payment for a cheap request is no way to an expensive one at the same address in Python', { skip: existsSync(PYTHON) ? false : 'The official Python package is not installed' }, async t => {
  const { directory } = await createLab(t);
  writeFileSync(join(directory, 'replies.py'), programsOf(PAGE, [], 'python').find(program => program.includes('class PaidReplies')));
  // The work fails for each payment, so nothing is kept. Then the price of now is 500, and the one of then was 1.
  const { stdout, stderr } = spawnSync(PYTHON, ['-c', `
import sys, types
from replies import PaidReplies

def price_after(first, then, **headers):
    replies = PaidReplies(f"{first}-{then}-{len(headers)}.sqlite")
    paid = {"PAYMENT-SIGNATURE": sys.argv[1]}
    try:
        replies.serve(types.SimpleNamespace(method=first, headers=paid), lambda: 1 / 0)
    except ZeroDivisionError:
        pass
    adapter = types.SimpleNamespace(get_header={name.replace("_", "-"): value for name, value in headers.items()}.get)
    return replies.price({"amount": "500"})(types.SimpleNamespace(method=then, adapter=adapter, payment_header=sys.argv[1]))["amount"]

print(price_after("GET", "GET"), price_after("GET", "POST"), price_after("POST", "GET"), price_after("POST", "POST"),
      price_after("GET", "GET", Content_Length="3"), price_after("GET", "GET", Content_Length="0", Accept="a"), price_after("GET", "GET", Transfer_Encoding="chunked", a="", b=""))`, ZNN_HEADER], { cwd: directory, encoding: 'utf8' });
  assert.equal(stdout, '1 500 500 500 500 1 500\n', stderr);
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

for (const [index, [name, [, , ...command]]] of Object.entries(SHOPS).entries()) test(`a ${name} shop gives the same reply to the same payment again`, {
  timeout: 120_000, skip: existsSync(PYTHON) ? false : 'The official Python package is not installed',
}, async t => {
  const lab = await createLab(t), [PORT, FACILITATOR_PORT] = (await Promise.all([freePort(), freePort()])).map(String), folder = join(lab.directory, 'replies');
  lab.node.setBalance(10n * BigInt(PRICE));
  await lab.start('src/facilitator-cli.js', [], { FACILITATOR_PORT, FACILITATOR_ACCEPTS_USED_PAYMENTS: 'yes' }).ready('x402 facilitator listening');
  mkdirSync(folder);
  const programs = programsOf(PAGE, [['127.0.0.1:8403', `127.0.0.1:${FACILITATOR_PORT}`], ['z1...', PAYEE]], 'python');
  const [scheme, flask, fastapi, replies, route] = programs, [head, end] = [flask, fastapi][index].split('@app.get("/report")');
  assert.notEqual(end, undefined);
  writeFileSync(join(folder, 'zenon_x402.py'), scheme);
  writeFileSync(join(folder, 'replies.py'), replies);
  // The reply is another one each time, so that a repeated one shows. The page says what is different with FastAPI.
  const forThis = name === 'Flask' ? route + programs.at(-1) : route.replace('from flask import request', 'from fastapi import Request').replace('def report():', 'def report(request: Request):');
  const known = /"price": \{.*?\}/, [ofPage] = /^"price": replies\.price\(.*\)/.exec(programs.find(program => program.startsWith('"price": replies.price(')));
  assert.match(head, known);
  // The page says that `replies` has to stand above the routes then.
  const write = price => writeFileSync(join(folder, 'shop.py'), [
    'from replies import PaidReplies', 'replies = PaidReplies("replies.sqlite")', head.replace(known, ofPage.replace('200000', price)),
    forThis.replace('{"report": "..."}', '{"report": "...", "id": __import__("uuid").uuid4().hex}'),
  ].join('\n'));
  write(PRICE);
  const start = () => {
    const shop = spawn(PYTHON, ['-m', ...command, '--port', PORT], { cwd: folder, stdio: 'inherit' });
    t.after(() => shop.kill());
    return shop;
  };
  const shop = start(), url = `${await startTlsProxy(t, lab.tls, Number(PORT))}/report`;
  const repeat = await buyReport(lab, url, PRICE, { keepsReplies: true });
  await repeat();
  shop.kill();
  await once(shop, 'exit');
  // The payment of before is still good, and the next one costs what the shop asks now.
  write('200000');
  start();
  await lab.waitUntil(() => repeat().then(() => true, () => false));
  await buyReport(lab, url, '200000', { keepsReplies: true });
});

test('a FastAPI shop sends each part of a reply at once', {
  timeout: 120_000, skip: existsSync(PYTHON) ? false : 'The official Python package is not installed',
}, async t => {
  const lab = await createLab(t), [PORT, FACILITATOR_PORT] = (await Promise.all([freePort(), freePort()])).map(String), folder = join(lab.directory, 'parts');
  lab.node.setBalance(10n * BigInt(PRICE));
  await lab.start('src/facilitator-cli.js', [], { FACILITATOR_PORT }).ready('x402 facilitator listening');
  mkdirSync(folder);
  const programs = programsOf(PAGE, [['127.0.0.1:8403', `127.0.0.1:${FACILITATOR_PORT}`], ['z1...', PAYEE]], 'python');
  const [module, route] = ['class PaidRoutes', 'async def story'].map(text => programs.find(program => program.includes(text)));
  writeFileSync(join(folder, 'zenon_x402.py'), programs[0]);
  writeFileSync(join(folder, 'paid_routes.py'), module);
  // The route has the address that the other checks ask for.
  const open = change => {
    writeFileSync(join(folder, 'shop.py'), programs[2].split('@app.get("/report")')[0].replace('"GET /report"', '"GET /other"') + change(route.replaceAll('/story', '/report')));
    const shop = spawn(PYTHON, ['-m', 'uvicorn', 'shop:app', '--port', PORT, '--ssl-certfile', lab.certPath, '--ssl-keyfile', lab.server.TLS_KEY_FILE], { cwd: folder, stdio: 'inherit' });
    t.after(() => shop.kill());
    return shop;
  };
  const url = `https://127.0.0.1:${PORT}/report`, ask = () => new Promise(resolve => {
    get(url, { ca: lab.tls.cert }, reply => resolve(reply.resume().statusCode)).once('error', () => resolve(undefined));
  });
  // With a report in parts, the usual checks show that the payment is good once, and only for this address.
  const first = open(text => text.replace('("Once", "upon", "a", "time")', `('{"report"', ':"..."', '}')`).replace('f"data: {word}\\n\\n"', 'word'));
  await lab.waitUntil(async () => await ask() === 402);
  await assertNothingIsFree(lab, Number(PORT));
  await buyReport(lab, url, PRICE);
  first.kill();
  await once(first, 'exit');
  open(text => text);
  await lab.waitUntil(async () => await ask() === 402);
  writeFileSync(join(folder, 'buyer.mjs'), `
    import { createZenonFetch } from '${pathToFileURL(ROOT).href}src/zenon-fetch.js';
    const reply = await createZenonFetch({ limits: { zts1znnxxxxxxxxxxxxx9z4ulx: { payment: '${PRICE}' } } })('${url}'), times = [], words = [];
    for await (const part of reply.body.pipeThrough(new TextDecoderStream())) {
      times.push(performance.now());
      words.push(...part.matchAll(/data: (.+)/g).map(([, word]) => word));
    }
    console.log(reply.status, words.join(' '), times.at(-1) - times[0] > 1_000);`);
  const output = await lab.start(join(folder, 'buyer.mjs'), [], { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: lab.certPath }, folder).output();
  assert.equal(output.at(-1), '200 Once upon a time true');
  assert.deepEqual(lab.node.published.map(({ toAddress, amount }) => [toAddress, amount]), Array(2).fill([PAYEE, PRICE]));
});

for (const [index, [name, [certificate, key, ...command]]] of Object.entries(SHOPS).entries()) test(`a ${name} shop takes a price that depends on the request or follows a rate`, {
  timeout: 120_000, skip: existsSync(PYTHON) ? false : 'The official Python package is not installed',
}, async t => {
  const lab = await createLab(t), [PORT, FACILITATOR_PORT] = (await Promise.all([freePort(), freePort()])).map(String), folder = join(lab.directory, 'prices');
  lab.node.setBalance(100_000_000n);
  await lab.start('src/facilitator-cli.js', [], { FACILITATOR_PORT }).ready('x402 facilitator listening');
  mkdirSync(folder);
  const programs = programsOf(PAGE, [['127.0.0.1:8403', `127.0.0.1:${FACILITATOR_PORT}`], ['z1...', PAYEE]], 'python');
  const [words, rate] = ['def price_of_words', 'def read_rate'].map(text => programs.find(program => program.includes(text)));
  // The rate comes from a file. As long as it is the same, the shop has nothing new.
  const rateFile = join(folder, 'rate.txt'), following = rate.replace('time.sleep(300)', 'time.sleep(0.1)').replace('    return 0.5\n', `    value = float(open(${JSON.stringify(rateFile)}).read())
    if globals().get("rates", [None])[0] == value:
        raise ValueError("nothing new")
    return value
`);
  writeFileSync(rateFile, '0.5');
  writeFileSync(join(folder, 'zenon_x402.py'), programs[0]);
  // Both routes in the place of the one of the page.
  const [, start, end] = /^([\s\S]*?)    "GET \/report": \{[\s\S]*?\n    \},\n([\s\S]*)$/.exec(programs[index + 1]);
  const routes = `    "GET /report": {"accepts": {"scheme": "exact", "network": "zenon:testnet", "pay_to": "${PAYEE}", "max_timeout_seconds": 60, "price": price_of_words}},
    "GET /quote": {"accepts": one_cent},
`;
  const handler = `
@app.get("/quote")
def quote():
    return {"report": "..."}
`;
  writeFileSync(join(folder, 'shop.py'), [words, following, start + routes + end, handler].join('\n'));
  const shop = spawn(PYTHON, ['-m', ...command, '--port', PORT, certificate, lab.certPath, key, lab.server.TLS_KEY_FILE], { cwd: folder, stdio: 'inherit' });
  t.after(() => shop.kill());
  await buyReport(lab, `https://127.0.0.1:${PORT}/report?words=7`, '700');
  await buyReport(lab, `https://127.0.0.1:${PORT}/report?words=-1`, '100000');

  // This buyer gets its offer before the rate changes, and pays after that.
  writeFileSync(join(folder, 'buyer.mjs'), lateBuyer(`https://127.0.0.1:${PORT}/quote`, '1'));
  const output = await lab.start(join(folder, 'buyer.mjs'), [], { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: lab.certPath }, folder).output();
  assert.equal(output.at(-1), '2000000,2000000 1000000,2000000 200 ...');
  assert.equal(lab.node.published.at(-1).amount, '2000000');
});

for (const [index, [name, [certificate, key, ...command]]] of Object.entries(SHOPS).entries()) for (const keepsReplies of [false, true]) test(`no buyer gets more from a ${name} shop${keepsReplies ? ' that keeps its replies' : ''} than they have paid for`, {
  timeout: 300_000, skip: existsSync(PYTHON) ? false : 'The official Python package is not installed',
}, async t => {
  const lab = await createLab(t), [PORT, FACILITATOR_PORT] = (await Promise.all([freePort(), freePort()])).map(String), folder = join(lab.directory, 'cheated');
  await lab.start('src/facilitator-cli.js', [], { FACILITATOR_PORT, ...keepsReplies ? { FACILITATOR_ACCEPTS_USED_PAYMENTS: 'yes' } : {} }).ready('x402 facilitator listening');
  mkdirSync(folder);
  const programs = programsOf(PAGE, [['127.0.0.1:8403', `127.0.0.1:${FACILITATOR_PORT}`], ['z1...', PAYEE]], 'python'), route = /    "GET \/report": \{[\s\S]*?\n    \},\n/;
  writeFileSync(join(folder, 'zenon_x402.py'), programs[0]);
  const [known] = route.exec(programs[index + 1]), paths = Object.entries(PRICES);
  const routes = paths.map(([path, price]) => known.replace('/report', path).replace(`"${PRICE}"`, `"${price}"`).replace('60', '5')).join('');
  // Each work of the shop takes a moment and makes something else. With FastAPI, the page says what changes in the route.
  const goodsOf = path => `{"report": "${path}", "id": (__import__("time").sleep(0.1), __import__("uuid").uuid4().hex)[1]}`, handlers = paths.map(([path]) => `
@app.get("${path}")
def ${path.slice(1)}(${keepsReplies && name === 'FastAPI' ? 'request: Request' : ''}):
    return ${keepsReplies ? `replies.serve(request, lambda: ${goodsOf(path)})` : goodsOf(path)}
`);
  const [keeping, start] = ['class PaidReplies', 'replies = PaidReplies('].map(text => programs.find(program => program.includes(text)));
  writeFileSync(join(folder, 'replies.py'), keeping);
  const opening = keepsReplies ? start.split('@app.get')[0].replace('from flask import request', name === 'Flask' ? 'from flask import request' : 'from fastapi import Request') : '';
  // Such a shop also takes payments for the price of then. That must be no way to a cheaper price.
  const priced = keepsReplies ? routes.replaceAll(/"price": (\{.*?\})/g, '"price": replies.price($1)') : routes;
  assert.equal(priced.split('replies.price(').length, keepsReplies ? paths.length + 1 : 1);
  writeFileSync(join(folder, 'shop.py'), `${keepsReplies ? 'from replies import PaidReplies\nreplies = PaidReplies("replies.sqlite")\n' : ''}${programs[index + 1].replace(route, priced)}${opening}${handlers.join('')}`);
  const shop = spawn(PYTHON, ['-m', ...command, '--port', PORT, certificate, lab.certPath, key, lab.server.TLS_KEY_FILE], { cwd: folder, stdio: 'ignore' });
  t.after(() => shop.kill());
  const counts = await cheatShopAt(`https://127.0.0.1:${PORT}`, lab, { seed: randomInt(2 ** 31), steps: STEPS, keepsReplies });
  t.diagnostic(JSON.stringify(counts));
  assert(counts.delivered > 0);
});
