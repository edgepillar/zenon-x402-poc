import { createHash } from 'node:crypto';
import { WebSocket } from 'ws';

import { canonicalJson } from './canonical.js';
import { createZenonFundingJsonRpcReadTransport } from './service-credit-zenon-funding-json-rpc-read-transport.js';

// The JSON-RPC reader refuses anything larger.
const MAXIMUM_REPLY_BYTES = 1_052_672;
// The newest momentums can still be replaced by others. An observer that has
// recorded such a momentum could never continue, so it stays behind them.
const MOMENTUMS_BEHIND = 3;
const FRONTIER = 'ledger.getFrontierMomentum';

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
 * The certificate of a `wss:` node is checked as usual. Plain `ws:` works only on
 * this computer.
 */
export function createZenonFundingWebSocketReadTransportOwner(options) {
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

  async function exchange(body) {
    const request = JSON.parse(body), text = await ask(body);
    if (request.method !== FRONTIER) return text;
    const params = [Math.max(1, JSON.parse(text).result.height - MOMENTUMS_BEHIND), 1];
    const page = JSON.parse(await ask(JSON.stringify({ ...request, method: 'ledger.getMomentumsByHeight', params })));
    return JSON.stringify({ jsonrpc: '2.0', id: page.id, result: page.result.list[0] });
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
