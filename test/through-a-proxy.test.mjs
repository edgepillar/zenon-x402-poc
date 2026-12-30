// Some computers reach the internet only through a proxy. The buyer, the shop and its facilitator then have to
// use it for the Zenon node too.
import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { connect } from 'node:net';
import test from 'node:test';
import { createServer as createTlsServer } from 'node:tls';

import { createLab, mnemonic } from '../test-support/command-lab.mjs';
import { freePort } from '../test-support/workspace.mjs';

const pipe = (one, other) => { for (const [from, to] of [[one, other], [other, one]]) from.on('error', () => to.destroy()).pipe(to); };
const listen = server => new Promise(resolve => { server.listen(0, '127.0.0.1', () => resolve(server.address().port)); });

/** The proxy of a company. `asked` has every address that somebody wanted to reach through it. */
async function startProxy(t) {
  const asked = [], own = new Set(), proxy = createHttpServer((_request, response) => response.writeHead(405).end());
  proxy.on('connect', ({ url }, socket, head) => {
    asked.push(url);
    const target = connect(Number(url.split(':')[1]), '127.0.0.1', () => {
      const { localPort } = target;
      own.add(localPort);
      // The system can give the same number to somebody else after that.
      target.once('close', () => own.delete(localPort));
      socket.write('HTTP/1.1 200 OK\r\n\r\n');
      target.write(head);
      pipe(socket, target);
    }).once('error', () => socket.destroy());
  });
  const address = `http://127.0.0.1:${await listen(proxy)}`;
  t.after(() => proxy.close());
  return { address, asked, isOwn: port => own.has(port) };
}

test('a buyer and a shop reach the node through the proxy of their network', { timeout: 120_000 }, async t => {
  const { node, tls, certPath, server, settings, start } = await createLab(t), { address, asked, isOwn } = await startProxy(t);
  // The node has TLS, as on the public testnet, and only the proxy may connect to it.
  const strangers = [], front = createTlsServer(tls, socket => {
    if (!isOwn(socket.remotePort)) {
      strangers.push(socket.remotePort);
      return socket.destroy();
    }
    return pipe(socket, connect(Number(new URL(settings.ZENON_RPC_URL).port), '127.0.0.1'));
  });
  const nodeAddress = `127.0.0.1:${await listen(front)}`, PORT = String(await freePort());
  t.after(() => front.close());
  const inside = { ZENON_RPC_URL: `wss://${nodeAddress}/`, NODE_EXTRA_CA_CERTS: certPath, HTTPS_PROXY: address };
  const env = { ...inside, NODE_USE_ENV_PROXY: '1' }, url = `https://127.0.0.1:${PORT}/paid`;

  await start('examples/official-server.mjs', [], { PORT, ...server, ...env }).ready('Selling ');
  const output = await start('examples/official-client.mjs', [url], { ...env, ZENON_MNEMONIC: mnemonic }).output();
  assert(output.includes('HTTP status: 200'), output.join('\n'));
  assert.equal(node.published.length, 1);
  // The buyer and the shop, each at least once.
  assert(asked.filter(target => target === nodeAddress).length >= 2, asked.join(' '));
  assert(asked.includes(`127.0.0.1:${PORT}`));
  assert.deepEqual(strangers, []);
  assert((await start('examples/wallet.mjs', [], { ...env, ZENON_MNEMONIC: mnemonic }).output()).some(line => line.startsWith('Balance: ')));

  // Without the setting, Node.js does not use the proxy, and the program says so.
  const failure = await start('examples/wallet.mjs', [], { ...inside, ZENON_MNEMONIC: mnemonic }).failure();
  assert.match(failure, /^Stopped: The Zenon node did not answer\. This computer has a proxy for the internet\. Start the program with NODE_USE_ENV_PROXY=1 to use it$/m);
  assert(strangers.length > 0);
  // Some addresses need no proxy.
  const before = asked.length;
  assert.equal(await start('examples/wallet.mjs', [], { ...env, NO_PROXY: '127.0.0.1', ZENON_MNEMONIC: mnemonic }).exit, 1);
  assert.equal(asked.length, before);
});
