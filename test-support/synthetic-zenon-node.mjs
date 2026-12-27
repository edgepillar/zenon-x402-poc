// Serves a synthetic Zenon network to the tests, as a node does. It can also lose answers and pause.
import { createServer } from 'node:https';
import { WebSocketServer } from 'ws';

import { createChain } from '../src/practice-chain.js';

export { DISCOUNT, OTHER_TOKEN, SPORKS } from '../src/practice-chain.js';

const listen = server => new Promise((resolve, reject) => {
  server.once('error', reject).listen(0, '127.0.0.1', () => resolve(server.address().port));
});

/** Serves the chain over HTTPS, as the buyer reads it, and over WebSocket for the provider. */
export async function startNode(t, { key, cert }, { requirement, dynamicPlasma = false, empty = false }) {
  const { asset, amount, payTo, extra } = requirement;
  const chain = createChain({ zenonChain: extra.zenonChain, payee: payTo, asset, amount, dynamicPlasma, empty });
  const reads = createServer({ key, cert, minVersion: 'TLSv1.3' }, async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    // Like the public testnet, it sends a chunked reply without its length.
    response.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
    response.end(chain.answer(Buffer.concat(chunks)));
  });
  const readPort = await listen(reads);
  t.after(() => reads.close());
  const sockets = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((resolve, reject) => { sockets.once('error', reject).once('listening', resolve); });
  t.after(() => sockets.close());
  const rounds = [];
  let paused = false, wait, asks = 0, loss = null;
  sockets.on('connection', socket => {
    const asked = [];
    let answered = true;
    rounds.push(asked);
    socket.on('message', async message => {
      if (paused) { socket.terminate(); return; }
      if (answered) asked.push([]);
      answered = false;
      const question = JSON.parse(message);
      asked.at(-1).push(question.method);
      asks += 1;
      const lost = loss !== null && [asks, question.method].includes(loss.which) && loss.when() ? loss : null;
      if (lost !== null) loss = null;
      if (lost?.arrives === false) return lost.closes ? socket.terminate() : undefined;
      const [answer, next] = chain.reply(message, news => { if (!paused) socket.send(news, () => {}); });
      if (lost !== null) return lost.closes ? socket.terminate() : undefined;
      if (wait !== undefined) await wait();
      answered = true;
      socket.send(answer);
      next?.();
    });
  });
  return {
    ...chain, readPort, rpcUrl: `ws://127.0.0.1:${sockets.address().port}/`,
    pause(value) { paused = value; },
    /** From now on each answer leaves only after this promise. */
    answerAfter(value) { wait = value; },
    /**
     * One question gets no answer. `which` is its number, counted from 1 and from now, or its method.
     * It `arrives` at the node or not, and the connection `closes` or stays open. `when` says for each such
     * question whether it is already time.
     */
    lose(which, { arrives, closes, when = () => true }) {
      loss = { which, arrives, closes, when };
      asks = 0;
    },
    /** True as long as nobody has asked that question. */
    isWaitingToLose: () => loss !== null,
    /** What each connection has asked. Questions that came before the answer to the first of them stand together. */
    rounds: () => rounds,
    /** How often a program has connected so far. */
    connections: () => rounds.length,
  };
}
