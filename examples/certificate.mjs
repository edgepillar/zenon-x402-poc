// Makes a certificate for servers on this computer, tls-cert.pem, and its secret key, tls-key.pem.
//
//   node examples/certificate.mjs
//   node examples/certificate.mjs <folder>
//
// Programs trust it only if they are told to, for example with NODE_EXTRA_CA_CERTS=tls-cert.pem.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { explainFailure } from '../src/explain-failure.js';
import { createLocalCertificate } from '../src/local-certificate.js';

const [folder = '.'] = process.argv.slice(2), [keyPath, certPath] = ['tls-key.pem', 'tls-cert.pem'].map(name => join(folder, name));
try {
  const { cert, key } = createLocalCertificate();
  writeFileSync(keyPath, key, { mode: 0o600, flag: 'wx' });
  writeFileSync(certPath, cert, { flag: 'wx' });
  console.log(`The certificate is in ${certPath}, and its secret key in ${keyPath}`);
} catch (error) {
  console.error(`Stopped: ${error.code === 'EEXIST' ? `The file ${error.path} exists already` : explainFailure(error) ?? error.message}`);
  process.exitCode = 1;
}
