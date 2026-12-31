// Pays for programs in any language. They ask this proxy instead of the seller, and they never
// see the wallet.
//
//   node examples/paying-proxy.mjs <limit for one payment> <limit for 24 hours>
//
// The limits are in atomic units: 100000 is 0.001 ZNN. The settings and the wallet are those of
// `npm run buyer`. If a shop asks for a credit, the proxy buys one. It writes its address into `.runtime/paying-proxy.txt`. Put it in
// front of the address of the seller. It listens only for programs of this computer, unless
// `PAYING_PROXY_HOST` names another address. See docs/OFFICIAL_X402_CLIENT.md.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { buffer } from 'node:stream/consumers';

import { envInt, loadDotEnv } from '../src/env.js';
import { explainFailure, explainFailures } from '../src/explain-failure.js';
import { plainText } from '../src/plain-text.js';
import { createFetchWithCredits } from '../src/zenon-credit-fetch.js';
import { resolveZenonAsset } from '../src/zenon-payment.js';

const FILE = '.runtime/paying-proxy.txt';
// Some programs close the connection as soon as they have the last part of a reply. The seller has a moment then to end it, so that it counts as complete.
const LAST_MOMENT_MS = 2_000;
// These belong to one connection. `fetch` also asks for its own compression and undoes it.
const CONNECTION = ['connection', 'keep-alive', 'transfer-encoding', 'te', 'trailer', 'upgrade', 'expect', 'content-length'];
const without = (headers, ...names) => [...headers].filter(([name]) => !CONNECTION.includes(name) && !names.includes(name));

explainFailures();
loadDotEnv();
const [payment, day] = process.argv.slice(2), port = envInt('PAYING_PROXY_PORT', 8405), host = process.env.PAYING_PROXY_HOST || '127.0.0.1';
if (![payment, day].every(limit => /^\d+$/.test(limit))) {
  console.error('Usage: node examples/paying-proxy.mjs <limit for one payment> <limit for 24 hours>');
  process.exit(1);
}
const pay = createFetchWithCredits({ limits: { [await resolveZenonAsset(process.env.ZENON_ASSET || 'ZNN')]: { payment, day } } });

// Whoever knows the address can spend, up to the limits. Pages in a browser can also reach this
// computer, so they must not be able to guess it. It stays the same after a restart.
const known = existsSync(FILE) ? /[0-9a-f]{32}/.exec(readFileSync(FILE, 'utf8')) : null;
const path = `/${known?.[0] ?? randomBytes(16).toString('hex')}/`, address = `http://${host}:${port}${path}`;

/** Waits until the program can take more, or is gone. */
const untilReady = response => new Promise(done => {
  const end = () => {
    response.off('drain', end).off('close', end);
    done();
  };
  response.on('drain', end).on('close', end);
});

/** Sends each part on. If the program is gone, only the end of the reply matters. */
async function passOn(body, response) {
  for await (const part of body) if (!response.closed && !response.write(part)) await untilReady(response);
  response.end();
}

const answer = (response, status, error) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error }));

const server = createServer(async (request, response) => {
  const { method, url } = request, gone = new AbortController();
  // If the program gives up, its payment waits for the next request to the same address.
  let isComing = false;
  response.once('close', () => { if (isComing) setTimeout(() => gone.abort(), LAST_MOMENT_MS).unref(); else gone.abort(); });
  try {
    if (!url.startsWith(path)) return response.writeHead(404).end();
    // Only browsers send this. A page that came through the proxy would know its address and could spend.
    if (request.headers['sec-fetch-site'] !== undefined) return answer(response, 403, 'This proxy only pays for programs, not for a browser');
    const reply = await pay(url.slice(path.length), {
      method, headers: without(Object.entries(request.headers), 'host', 'accept-encoding'), signal: gone.signal,
      body: ['GET', 'HEAD'].includes(method) ? undefined : await buffer(request),
    });
    response.statusCode = reply.status;
    for (const [name, value] of without(reply.headers, 'content-encoding')) response.appendHeader(name, value);
    if (reply.body === null) return response.end();
    isComing = true;
    return await passOn(reply.body, response);
  } catch (error) {
    if (response.headersSent || gone.signal.aborted) return response.destroy();
    const message = explainFailure(error) ?? error.message;
    console.error(plainText(`${url.slice(path.length)}: ${message}`));
    return answer(response, 502, message);
  }
});
server.listen(port, host, () => {
  mkdirSync('.runtime', { recursive: true, mode: 0o700 });
  writeFileSync(FILE, `${address}\n`, { mode: 0o600 });
  console.log(`Paying at ${address}`);
});
