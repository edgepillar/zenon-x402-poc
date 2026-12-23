// Every test that uses HTTPS takes its certificate from src/local-certificate.js, also the shops in
// Python and Go. This one looks at the certificate itself.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { X509Certificate, createPrivateKey } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, get } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createLocalCertificate } from '../src/local-certificate.js';
import { isPrivate } from '../test-support/workspace.mjs';

const DAY_MS = 86_400_000;

test('the certificate is good for servers on this computer only', async t => {
  const { cert, key } = createLocalCertificate(), parsed = new X509Certificate(cert);
  assert.equal(parsed.subjectAltName, 'IP Address:127.0.0.1, DNS:localhost');
  assert.deepEqual(parsed.keyUsage, ['1.3.6.1.5.5.7.3.1']); // TLS servers
  assert.equal(parsed.ca, false);
  assert.equal(parsed.verify(parsed.publicKey) && parsed.checkPrivateKey(createPrivateKey(key)), true);
  assert.equal(Math.round((parsed.validToDate - Date.now()) / DAY_MS), 3_650);
  assert.equal(parsed.validFromDate < Date.now(), true);
  assert.notEqual(new X509Certificate(createLocalCertificate().cert).serialNumber, parsed.serialNumber);

  const server = createServer({ cert, key }, (request, response) => response.end('hello'));
  await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => server.close());
  const ask = options => new Promise(resolve => {
    get({ port: server.address().port, agent: false, ...options }, response => {
      response.resume();
      resolve(response.statusCode);
    }).once('error', ({ code }) => resolve(code));
  });
  assert.equal(await ask({ host: '127.0.0.1', ca: cert }), 200);
  assert.equal(await ask({ host: 'localhost', ca: cert, family: 4 }), 200);
  assert.equal(await ask({ host: '127.0.0.1' }), 'DEPTH_ZERO_SELF_SIGNED_CERT');
  assert.equal(await ask({ host: '127.0.0.1', servername: 'seller.example', ca: cert }), 'ERR_TLS_CERT_ALTNAME_INVALID');
});

test('the command makes both files and never replaces them', t => {
  const folder = mkdtempSync(join(tmpdir(), 'certificate-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const make = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('../examples/certificate.mjs', import.meta.url)), ...args], {
    cwd: folder, encoding: 'utf8',
  });
  assert.deepEqual(make().stdout, 'The certificate is in tls-cert.pem, and its secret key in tls-key.pem\n');
  const [key, cert] = ['tls-key.pem', 'tls-cert.pem'].map(name => readFileSync(join(folder, name), 'utf8'));
  assert.equal(new X509Certificate(cert).checkPrivateKey(createPrivateKey(key)), true);
  assert.equal(isPrivate(join(folder, 'tls-key.pem')), true);

  assert.equal(make('.').status, 1);
  assert.match(make('.').stderr, /^Stopped: The file (?:[A-Z]:\\.*\\)?tls-key\.pem exists already\n$/); // Windows adds the folder.
  assert.equal(readFileSync(join(folder, 'tls-key.pem'), 'utf8'), key);
  assert.match(make('missing').stderr, /^Stopped: The file .*missing.*tls-key\.pem is missing\n$/);
});
