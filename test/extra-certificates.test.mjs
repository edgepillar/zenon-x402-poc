// The file `.env` can name a certificate that Node.js does not read from there.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { join } from 'node:path';
import test from 'node:test';
import tls from 'node:tls';

import { trustExtraCertificates } from '../src/extra-certificates.js';
import { createLocalCertificate } from '../src/local-certificate.js';
import { createWorkspace } from '../test-support/workspace.mjs';

test('a program trusts the certificate that its settings name, and keeps all others', async t => {
  const { directory } = createWorkspace(t), certificate = createLocalCertificate(), other = createLocalCertificate(), urls = [];
  for (const files of [certificate, other]) {
    const server = createServer(files, (_request, response) => response.end('yes'));
    await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); });
    t.after(() => server.close());
    urls.push(`https://127.0.0.1:${server.address().port}/`);
  }
  const ask = async url => { try { return await (await fetch(url)).text(); } catch ({ cause }) { return cause.code; } };
  const file = join(directory, 'one.pem'), refused = 'DEPTH_ZERO_SELF_SIGNED_CERT', known = tls.getCACertificates('default').length;
  writeFileSync(file, certificate.cert);
  // Without the setting, or with a file that is not there, nothing changes.
  for (const settings of [{}, { NODE_EXTRA_CA_CERTS: '', TLS_CERT_FILE: '' }, { NODE_EXTRA_CA_CERTS: join(directory, 'nothing.pem'), TLS_CERT_FILE: join(directory, 'nothing.pem') }]) trustExtraCertificates(settings);
  assert.deepEqual(await Promise.all(urls.map(ask)), [refused, refused]);
  // The certificate of a shop with the same settings is good too.
  trustExtraCertificates({ TLS_CERT_FILE: file });
  assert.deepEqual(await Promise.all(urls.map(ask)), ['yes', refused]);
  // A second wallet in the same program adds nothing.
  trustExtraCertificates({ NODE_EXTRA_CA_CERTS: file, TLS_CERT_FILE: file });
  assert.equal(tls.getCACertificates('default').length, known + 1);
});
