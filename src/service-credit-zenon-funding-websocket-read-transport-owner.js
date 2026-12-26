import { createHash } from 'node:crypto';
import { WebSocket } from 'ws';

import { canonicalJson } from './canonical.js';
import { createZenonFundingJsonRpcReadTransport } from './service-credit-zenon-funding-json-rpc-read-transport.js';

// A momentum of the public testnet can have 2,800 transactions, which are about 400 kB of JSON.
const MOMENTUMS_PER_QUESTION = 8;
const MAXIMUM_REPLY_BYTES = 4_194_304;
// The newest momentums can still be replaced by others. An observer that has
// recorded such a momentum could never continue, so it stays behind them.
const MOMENTUMS_BEHIND = 3;
const FRONTIER = 'ledger.getFrontierMomentum', HEIGHTS = 'ledger.getMomentumsByHeight', BY_HASH = 'ledger.getMomentumByHash';

function source({ rpcUrl, timeoutMs }) {
  const { protocol, hostname, username, password, search, hash } = new URL(rpcUrl);
  const local = protocol === 'ws:' && ['127.0.0.1', '[::1]'].includes(hostname);
  if ((protocol !== 'wss:' && !local) || username || password || search || hash
      || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) {
    throw new TypeError('zenon_funding_websocket_source_rejected');
  }
  return { rpcUrl, timeoutMs };
}

/** Names the one node that an observer may read. The provider's authority record contains it. */
export function zenonFundingWebSocketSourcePolicyCommitment(options) {
  const policy = canonicalJson({
    version: 1, transport: 'websocket', momentumsBehind: MOMENTUMS_BEHIND, ...source(options),
  });
  return `sha256:${createHash('sha256').update(`zenon-x402-funding-websocket-source-policy-v1\0${policy}`).digest('hex')}`;
}

/**
 * One connection for the few reads of one observation. The replies must describe
 * a single momentum, and one open connection answers faster than one per read.
 * So the frontier keeps its height here, also if newer momentums arrive meanwhile. Its second
 * answer still shows whether another momentum has taken its place.
 *
 * An observer looks for one transaction. The others in a momentum say nothing about it, and on a
 * busy network they are more than the strict readers take. So they stay here, and only the one
 * with `transactionHash` goes on.
 *
 * The certificate of a `wss:` node is checked as usual. Plain `ws:` works only on
 * this computer.
 */
export function createZenonFundingWebSocketReadTransportOwner(options, { transactionHash } = {}) {
  const { rpcUrl, timeoutMs } = source(options);
  const socket = new WebSocket(rpcUrl, {
    handshakeTimeout: timeoutMs, maxPayload: MAXIMUM_REPLY_BYTES, perMessageDeflate: false,
  });
  const closed = new Promise(resolve => { socket.once('close', () => resolve()); });
  const opened = new Promise((resolve, reject) => { socket.once('open', resolve).once('close', reject); });
  opened.catch(() => {});
  // A failure also closes the connection, and every waiting read notices that.
  socket.on('error', () => {});

  function ask(body) {
    return new Promise((resolve, reject) => {
      const finish = settle => data => {
        clearTimeout(timer);
        socket.off('message', reply).off('close', lost);
        settle(data);
      };
      const reply = finish(data => resolve(data.toString('utf8')));
      const lost = finish(() => reject(new Error('zenon_funding_websocket_unavailable')));
      const timer = setTimeout(lost, timeoutMs);
      socket.on('message', reply).on('close', lost);
      opened.then(() => socket.send(body), lost);
    });
  }

  const project = momentum => (momentum === null ? null : {
    ...momentum, content: momentum.content.filter(({ hash }) => hash === transactionHash),
  });
  let frontierHeight;

  async function exchange(body) {
    const { id, method, params } = JSON.parse(body);
    if (![FRONTIER, HEIGHTS, BY_HASH].includes(method)) return ask(body);
    const read = async (name, values) => {
      const reply = JSON.parse(await ask(JSON.stringify({ jsonrpc: '2.0', id, method: name, params: values })));
      if (reply.id !== id || reply.result === undefined) throw new Error('zenon_funding_websocket_unavailable');
      return reply.result;
    };
    const readHeights = async (first, count) => {
      const list = [];
      let known = 0;
      for (let done = 0; done < count; done += MOMENTUMS_PER_QUESTION) {
        const page = await read(HEIGHTS, [first + done, Math.min(MOMENTUMS_PER_QUESTION, count - done)]);
        known = page.count;
        list.push(...page.list.map(project));
      }
      return { count: known, list };
    };
    let result;
    if (method === FRONTIER) {
      frontierHeight ??= Math.max(1, (await read(FRONTIER, [])).height - MOMENTUMS_BEHIND);
      [result] = (await readHeights(frontierHeight, 1)).list;
    } else result = method === HEIGHTS ? await readHeights(...params) : project(await read(BY_HASH, params));
    return JSON.stringify({ jsonrpc: '2.0', id, result });
  }

  return Object.freeze({
    transport: createZenonFundingJsonRpcReadTransport(Object.freeze({ exchange })),
    close: Object.freeze(() => { socket.terminate(); return closed; }),
    sourcePolicyCommitment: zenonFundingWebSocketSourcePolicyCommitment(options),
  });
}

/** Asks the node one question over its own connection. */
export async function readZenonNode(options, method, params) {
  const node = createZenonFundingWebSocketReadTransportOwner(options);
  try {
    return JSON.parse(await node.transport.callRead(Object.freeze({ method, params: Object.freeze(params) })));
  } finally { await node.close(); }
}
