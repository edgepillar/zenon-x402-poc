// What a test needs to run the programs of this repository: a private folder with a certificate, a
// free port and the address of a seller. It works on every system that the programs work on.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as sdk from 'znn-typescript-sdk';

import { createLocalCertificate } from '../src/local-certificate.js';

const isWindows = process.platform === 'win32';
const sellerKey = sdk.KeyPair.fromPrivateKey(Buffer.alloc(32, 18));
export const PAYEE = sellerKey.getAddress().toString();
sellerKey.clear();

/**
 * A program that ends can still write its last file, and then the folder is not empty. A test that fails here
 * also skips the rest of its cleanup, and with an open server its file would never end.
 * Windows keeps a folder as long as a program has one of its files open. There it can stay.
 */
export async function removeFolder(path) {
  for (let tries = 1; ; tries += 1) {
    try { return rmSync(path, { recursive: true, force: true }); } catch (error) {
      if (isWindows) return;
      if (tries === 50) throw error;
    }
    await sleep(100);
  }
}

/** Only its owner can read the file. Windows has other rights, which its folder decides. */
export const isPrivate = path => isWindows || (statSync(path).mode & 0o777) === 0o600;

export function createWorkspace(t) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'issued-provider-')));
  t.after(() => removeFolder(directory));
  chmodSync(directory, 0o700);
  mkdirSync(join(directory, 'observers'), { mode: 0o700 });
  const [keyPath, certPath] = ['tls-key.pem', 'tls-cert.pem'].map(name => join(directory, name)), { cert, key } = createLocalCertificate();
  writeFileSync(keyPath, key, { mode: 0o600 });
  writeFileSync(certPath, cert, { mode: 0o600 });
  return Object.freeze({ directory, keyPath, certPath, tls: readTls({ keyPath, certPath }) });
}

export function readTls({ keyPath, certPath }) {
  return Object.freeze({ key: readFileSync(keyPath), cert: readFileSync(certPath) });
}

// The system gives higher ports to connections. One of them could take a port in the moment before a program
// opens it.
const FIRST_PORT = 20_000, HUNDREDS = 120;

/** Listens at a port, or gives null if another program does. */
const listenAt = port => new Promise(resolve => {
  const server = createServer().once('error', () => resolve(null));
  server.listen(port, '127.0.0.1', () => resolve(server));
});

/**
 * Several test processes run at the same time. Each has a hundred ports of its own and holds the first of them until it
 * ends. So nobody else takes a port while the program at it starts again.
 */
async function* ownPorts() {
  for (let tries = 0; tries < HUNDREDS; tries += 1) {
    const first = FIRST_PORT + 100 * ((process.pid + tries) % HUNDREDS), holder = await listenAt(first);
    if (holder === null) continue;
    holder.unref();
    for (let port = first + 1; port < first + 100; port += 1) {
      const server = await listenAt(port);
      if (server === null) continue;
      await new Promise(resolve => { server.close(resolve); });
      yield port;
    }
  }
  throw new Error('No port is free');
}
const ports = ownPorts();

/** A port for a program that starts soon. */
export const freePort = async () => (await ports.next()).value;
