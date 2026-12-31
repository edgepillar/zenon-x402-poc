// Programs in other languages buy through examples/paying-proxy.mjs. One of them is the Python
// program of docs/OFFICIAL_X402_CLIENT.md.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer as createHttpServer, request } from 'node:http';
import { createServer } from 'node:https';
import { join } from 'node:path';
import { buffer, json } from 'node:stream/consumers';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { gunzipSync, gzipSync } from 'node:zlib';

import { readPurchases } from '../src/purchases.js';
import { createLab, mnemonic, programsOf } from '../test-support/command-lab.mjs';
import { freePort, isPrivate } from '../test-support/workspace.mjs';

/** One request as any program would send it. */
const ask = (url, { body, ...options } = {}) => new Promise((resolve, reject) => {
  request(url, options, resolve).once('error', reject).end(body);
});

test('programs in any language pay through the proxy', { timeout: 120_000 }, async t => {
  const { node, directory, tls, certPath, server, start, waitUntil } = await createLab(t);
  const [PORT, PAYING_PROXY_PORT] = (await Promise.all([freePort(), freePort()])).map(String), shop = `https://127.0.0.1:${PORT}/paid`;
  const open = (...limits) => start('examples/paying-proxy.mjs', limits, { PAYING_PROXY_PORT, ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: certPath });
  assert.match(await open('1').failure(), /^Usage: /m);
  await start('examples/official-server.mjs', [], { PORT, ...server }).ready('Selling ');
  const proxy = open('1', '2'), file = join(directory, '.runtime', 'paying-proxy.txt');
  await proxy.ready('Paying at ');
  const address = readFileSync(file, 'utf8').trim();
  assert.equal(isPrivate(file), true);

  // The program of the page.
  const [program] = programsOf('OFFICIAL_X402_CLIENT.md', [['https://seller.example/report', shop]], 'python');
  const { stdout } = await promisify(execFile)('python3', ['-c', program], { cwd: directory });
  assert.equal(node.published.length, 1);
  assert.equal(typeof JSON.parse(stdout), 'object');

  // Everything goes to the seller and comes back, but nothing that belongs to one connection.
  const echo = createServer(tls, async (incoming, response) => {
    const { method, url, headers: { host, 'x-question': question, 'content-encoding': encoding } } = incoming;
    const body = gunzipSync(await buffer(incoming)).toString();
    response.writeHead(201, { 'Content-Encoding': 'gzip', 'Set-Cookie': ['a=1', 'b=2'], 'X-Answer': 'yes' });
    response.end(gzipSync(JSON.stringify({ method, url, host, question, encoding, body })));
  });
  await new Promise(resolve => { echo.listen(0, '127.0.0.1', resolve); });
  t.after(() => echo.close());
  const host = `127.0.0.1:${echo.address().port}`;
  const reply = await ask(`${address}https://${host}/ask?a=1&b=2`, {
    method: 'POST', headers: { 'X-Question': 'why', 'Content-Encoding': 'gzip' }, body: gzipSync('content'),
  });
  assert.deepEqual([reply.statusCode, reply.headers['set-cookie'], reply.headers['x-answer']], [201, ['a=1', 'b=2'], 'yes']);
  assert.equal(reply.headers['content-encoding'], undefined);
  assert.deepEqual(await json(reply), {
    method: 'POST', url: '/ask?a=1&b=2', host, question: 'why', encoding: 'gzip', body: 'content',
  });

  // Without the secret nobody can spend.
  assert.equal((await ask(`http://127.0.0.1:${PAYING_PROXY_PORT}/${'0'.repeat(32)}/${shop}`)).statusCode, 404);
  assert.equal(node.published.length, 1);

  // Browsers say where a request comes from. `fetch` in Node.js sends only the other header.
  const fromBrowser = await ask(address + shop, { headers: { 'Sec-Fetch-Site': 'none', 'Sec-Fetch-Mode': 'navigate' } });
  assert.deepEqual([fromBrowser.statusCode, await json(fromBrowser)], [403, { error: 'This proxy only pays for programs, not for a browser' }]);
  assert.equal((await ask(`${address}https://${host}/`, { method: 'POST', headers: { 'Sec-Fetch-Mode': 'cors' }, body: gzipSync('') })).statusCode, 201);
  assert.equal(node.published.length, 1);

  // A program that gives up too early does not pay twice.
  node.hold(true);
  const impatient = request(address + shop).once('error', () => {}).end();
  await waitUntil(() => node.published.length === 2);
  impatient.destroy();
  await sleep(500);
  node.hold(false);
  const asked = performance.now(), patient = await ask(address + shop);
  assert.deepEqual([patient.statusCode, node.published.length], [200, 2]);
  assert.equal(performance.now() - asked < 60_000, true, 'the payment of the first request was still locked');
  assert.equal(JSON.parse(Buffer.from(patient.headers['payment-response'], 'base64')).transaction, node.published[1].hash);

  // For another container, it listens on another name. Here this name also leads to this computer.
  const other = start('examples/paying-proxy.mjs', ['1', '2'], {
    PAYING_PROXY_PORT: String(await freePort()), PAYING_PROXY_HOST: 'localhost', ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: certPath,
  }, join(directory, 'observers'));
  await other.ready('Paying at http://localhost:');
  const named = readFileSync(join(directory, 'observers', '.runtime', 'paying-proxy.txt'), 'utf8').trim();
  assert.equal((await ask(`${named}https://${host}/`, { method: 'POST', body: gzipSync('') })).statusCode, 201);
  await other.kill();

  // The limit and the address are still the same after a restart.
  await proxy.kill();
  await open('1', '2').ready('Paying at ');
  assert.equal(readFileSync(file, 'utf8').trim(), address);
  const refused = await ask(address + shop);
  assert.equal(refused.statusCode, 502);
  assert.match((await json(refused)).error, /^The price is 0\.00000001 ZNN, and 0\.00000002 ZNN of the 0\.00000002 ZNN for 24 hours are already spent or reserved/);
});

test('a program that leaves after the last part has got everything', { timeout: 120_000 }, async t => {
  const { directory, server, certPath, start, waitUntil } = await createLab(t), [PORT, PAYING_PROXY_PORT, port] = (await Promise.all([freePort(), freePort(), freePort()])).map(String);
  // Like a server for AI models. The official client for Python closes the connection at "[DONE]", and does not wait for the end.
  const left = [], service = createHttpServer((incoming, response) => {
    response.once('close', () => left.push([incoming.url, response.writableFinished]));
    response.writeHead(200, { 'Content-Type': 'text/event-stream' }).write('data: one\n\n');
    if (incoming.url === '/story') setTimeout(() => response.write('data: [DONE]\n\n', () => setTimeout(() => response.end(), 300)), 100);
  });
  await new Promise(resolve => { service.listen(Number(port), '127.0.0.1', resolve); });
  t.after(() => {
    service.close();
    service.closeAllConnections();
  });
  await start('examples/selling-proxy.mjs', [`http://127.0.0.1:${port}`, 'GET /story=0.00000001', 'GET /endless=0.00000001'], { ...server, PORT }).ready('Selling ');
  await start('examples/paying-proxy.mjs', ['1', '9'], { PAYING_PROXY_PORT, ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: certPath }).ready('Paying at ');
  const address = readFileSync(join(directory, '.runtime', 'paying-proxy.txt'), 'utf8').trim(), purchases = () => readPurchases(join(directory, '.runtime', 'payments'));
  /** Reads until this word and then closes the connection. */
  const readUntil = async (path, word) => {
    const reply = await ask(`${address}https://127.0.0.1:${PORT}${path}`);
    let text = '';
    for await (const part of reply) if ((text += part).includes(word)) break;
    return text;
  };
  assert.equal(await readUntil('/story', '[DONE]'), 'data: one\n\ndata: [DONE]\n\n');
  await waitUntil(() => left.length === 1);
  await sleep(500);
  assert.deepEqual([left, purchases().map(({ isOwed = false }) => isOwed)], [[['/story', true]], [false]]);
  // Here the program has not got everything, and the next request asks for it.
  assert.equal(await readUntil('/endless', 'one'), 'data: one\n\n');
  await waitUntil(() => purchases().some(({ isOwed }) => isOwed));
  assert.deepEqual(purchases().filter(({ isOwed }) => isOwed).map(({ url }) => new URL(url).pathname), ['/endless']);
});
