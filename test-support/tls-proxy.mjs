import { request } from 'node:http';
import { createServer } from 'node:https';

/** Adds TLS in front of a server on this computer, as nginx or Caddy do. Returns the new address. */
export async function startTlsProxy(t, tls, port) {
  const proxy = createServer(tls, (incoming, response) => {
    const { url, method, headers } = incoming;
    incoming.pipe(request({
      host: '127.0.0.1', port, path: url, method, headers: { ...headers, 'x-forwarded-proto': 'https' },
    }, reply => {
      response.writeHead(reply.statusCode, reply.headers);
      reply.pipe(response);
    }).once('error', () => {
      if (response.headersSent) response.destroy();
      else response.writeHead(502).end();
    }));
  });
  await new Promise(resolve => { proxy.listen(0, '127.0.0.1', resolve); });
  t.after(() => proxy.close());
  return `https://127.0.0.1:${proxy.address().port}`;
}
