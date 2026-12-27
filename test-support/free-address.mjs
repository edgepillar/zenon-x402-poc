import assert from 'node:assert/strict';
import { request } from 'node:https';
import { text } from 'node:stream/consumers';

// A shop and its middleware read the address of a request on their own. If they do not agree what it
// says, the shop could give the report away. A program can send any of these, although a browser cannot.
const ADDRESSES = [
  '/report', '/REPORT', '/report/', '/report//', '//report', '/./report', '/x/../report', '/report/.', '/%72eport', '/report%2F',
  '/%2freport', '/report%20', '/report%00', '/report%0a', '/report%3Fx', '/report?', '/report;x=1', '/report#x', '*',
  'http://127.0.0.1/report', 'https://other.example/report', 'HTTPS://other.example/report',
];
const METHODS = ['HEAD', 'POST', 'PUT', 'OPTIONS'];

/** Asks a shop for its report in every way that does not say how to pay. It must never answer with it. */
export async function assertNothingIsFree({ tls }, port) {
  const ask = (method, path) => new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, method, path, ca: tls.cert, agent: false }, resolve).once('error', reject).end();
  });
  assert.equal((await ask('GET', '/report')).statusCode, 402);
  for (const [method, path] of [...ADDRESSES.map(address => ['GET', address]), ...METHODS.map(name => [name, '/report'])]) {
    const reply = await ask(method, path), body = await text(reply);
    assert(!body.includes('"report"'), `${method} ${path} costs nothing`);
    // It has no content, but it tells that the shop has done the work.
    if (method === 'HEAD') assert.notEqual(reply.statusCode, 200);
  }
  // None of them has ended the shop.
  assert.equal((await ask('GET', '/report')).statusCode, 402);
}
