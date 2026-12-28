import { request } from 'node:http';
import { createServer } from 'node:https';
import { pipeline } from 'node:stream';

/**
 * Adds HTTPS in front of a server on this computer, as nginx or Caddy do on a real one. `tls` has the
 * certificate and its key, and `port` is the one of the server behind it. Resolves with the new server.
 *
 * If one side leaves in the middle of a reply, the other one learns it.
 */
export async function startLocalHttps(tls, port, listenPort = 0) {
  const front = createServer(tls, (incoming, response) => {
    const { url, method, headers } = incoming;
    const behind = request({
      host: '127.0.0.1', port, path: url, method, headers: { ...headers, 'x-forwarded-proto': 'https' },
    }, reply => {
      response.writeHead(reply.statusCode, reply.headers);
      response.flushHeaders();
      pipeline(reply, response, () => {});
    }).once('error', () => {
      if (response.headersSent) response.destroy();
      else response.writeHead(502).end();
    });
    response.once('close', () => { if (!response.writableFinished) behind.destroy(); });
    incoming.pipe(behind);
  });
  await new Promise((resolve, reject) => { front.once('error', reject).listen(listenPort, '127.0.0.1', resolve); });
  return front;
}
