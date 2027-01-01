import { readFileSync } from 'node:fs';
import tls from 'node:tls';

const trusted = new Set();

/**
 * Trusts the certificates in the file that `NODE_EXTRA_CA_CERTS` names, if Node.js has not done that. It reads this setting only at its start, and not
 * from a file such as `.env`. With it there, a command is the same on each system: Windows has no `NAME=value` in front of a command.
 *
 * It also trusts the one in `TLS_CERT_FILE`, which a shop with the same settings uses. So somebody who tries both on one computer needs nothing else.
 *
 * Bun does it by itself, and Deno has a setting of its own.
 */
export function trustExtraCertificates({ NODE_EXTRA_CA_CERTS, TLS_CERT_FILE } = process.env) {
  if (tls.setDefaultCACertificates === undefined || tls.getCACertificates('extra').length > 0) return;
  for (const file of new Set([NODE_EXTRA_CA_CERTS, TLS_CERT_FILE])) {
    if (!file || trusted.has(file)) continue;
    let extra;
    // Like Node.js, this goes on without a file that is not there.
    try { extra = readFileSync(file, 'utf8'); } catch { continue; }
    tls.setDefaultCACertificates([...tls.getCACertificates('default'), extra]);
    trusted.add(file);
  }
}
