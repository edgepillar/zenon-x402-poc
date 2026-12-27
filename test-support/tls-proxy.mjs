import { startLocalHttps } from '../src/local-https.js';

/** Adds TLS in front of a server on this computer until the test ends. Returns the new address. */
export async function startTlsProxy(t, tls, port) {
  const proxy = await startLocalHttps(tls, port);
  t.after(() => proxy.close());
  return `https://127.0.0.1:${proxy.address().port}`;
}
