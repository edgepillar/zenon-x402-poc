import { request } from 'node:http';
import { createServer } from 'node:https';

/**
 * Adds HTTPS in front of a server on this computer, as nginx or Caddy do on a real one. `tls` has the
 * certificate and its key, and `port` is the one of the server behind it. Resolves with the new server.
 */
export async function startLocalHttps(tls, port, listenPort = 0) {
  const front = createServer(tls, (incoming, response) => {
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
  await new Promise((resolve, reject) => { front.once('error', reject).listen(listenPort, '127.0.0.1', resolve); });
  return front;
}
