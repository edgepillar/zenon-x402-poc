// A synthetic Zenon node for the native tests. It knows one payer with one
// deposit, takes one transaction and includes it in the next momentum. It
// checks no signature, and nothing leaves this computer.
import { createHash } from 'node:crypto';
import { createServer } from 'node:https';
import { WebSocketServer } from 'ws';

import { OPERATOR_TRUSTED_PUBLIC_TESTNET_PROVENANCE } from '../src/zenon/operator-trusted-testnet-profile.js';

const ZERO_HASH = '0'.repeat(64);
const PRICES_FROM = 10;
export const SPORKS = { libp2pId: '01'.repeat(32), dynamicPlasmaId: '02'.repeat(32) };
const sha256 = value => createHash('sha256').update(value).digest('hex');

function createChain({ zenonChain, payer, payee, asset, amount, dynamicPlasma }) {
  const chainIdentifier = Number(zenonChain.chainIdentifier);
  // The provider recognizes its network by the first two momentums.
  const known = [ZERO_HASH, zenonChain.genesisMomentumHash, OPERATOR_TRUSTED_PUBLIC_TESTNET_PROVENANCE.observationHash];
  const hashOf = height => known[height] ?? sha256(`synthetic momentum ${height}`);
  const momentum = height => ({
    version: 1,
    chainIdentifier,
    hash: hashOf(height),
    previousHash: hashOf(height - 1),
    height,
    timestamp: height,
    data: '',
    content: [],
    changesHash: ZERO_HASH,
    publicKey: Buffer.alloc(32).toString('base64'),
    signature: Buffer.alloc(64).toString('base64'),
    nextFusionPrice: 0,
    nextWorkPrice: 0,
    producer: payee,
    // Dynamic Plasma starts with its base price.
    ...dynamicPlasma && height >= PRICES_FROM ? { version: 2, nextFusionPrice: 1_000, nextWorkPrice: 1_000 } : {},
  });
  const block = fields => ({
    descendantBlocks: [], basePlasma: 21_000, usedPlasma: 21_000, changesHash: ZERO_HASH,
    token: null, confirmationDetail: null, pairedAccountBlock: null, ...fields,
  });
  const deposit = block({
    version: 1,
    chainIdentifier,
    blockType: 3,
    hash: sha256('synthetic deposit'),
    previousHash: ZERO_HASH,
    height: 1,
    momentumAcknowledged: { height: 50, hash: hashOf(50) },
    address: payer,
    toAddress: payer,
    amount: '0',
    tokenStandard: asset,
    fromBlockHash: sha256('synthetic faucet'),
    data: '',
    fusedPlasma: 21_000,
    difficulty: 0,
    nonce: '0'.repeat(16),
    publicKey: '',
    signature: '',
  });
  const token = {
    name: 'Zenon', symbol: 'ZNN', domain: 'zenon.network', totalSupply: '1000', maxSupply: '1000', decimals: 8,
    owner: payee, tokenStandard: asset, isBurnable: true, isMintable: true, isUtility: true,
  };
  const sporks = [
    { id: SPORKS.libp2pId, name: 'libp2p', description: '', activated: true, enforcementHeight: 1 },
    {
      id: SPORKS.dynamicPlasmaId, name: 'Dynamic Plasma', description: '',
      activated: dynamicPlasma, enforcementHeight: dynamicPlasma ? PRICES_FROM : 0,
    },
  ];
  const peer = { publicKey: 'a'.repeat(64), ip: '127.0.0.1' }, published = [];
  let frontier = 100, included = 0;
  const methods = {
    'stats.networkInfo': () => ({ numPeers: 1, self: peer, peers: [peer] }),
    'stats.syncInfo': () => ({ state: 2, currentHeight: frontier, targetHeight: frontier }),
    'ledger.getFrontierMomentum': () => momentum(frontier),
    'ledger.getMomentumsByHeight': ([height]) => ({ count: frontier, list: [momentum(height)] }),
    'embedded.spork.getAll': () => ({ count: sporks.length, list: sporks }),
    'embedded.plasma.getRequiredPoWForAccountBlock': () => (
      { availablePlasma: 84_000, basePlasma: 21_000, requiredDifficulty: 0 }
    ),
    'ledger.getFrontierAccountBlock': () => published[0] ?? deposit,
    'ledger.getAccountInfoByAddress': () => ({
      address: payer,
      accountHeight: 1 + published.length,
      balanceInfoMap: { [asset]: { token, balance: String(2n * BigInt(amount)) } },
    }),
    'ledger.getUnconfirmedBlocksByAddress': () => ({ count: 0, list: [], more: false }),
    'ledger.publishRawTransaction': ([transaction]) => {
      published.push(block(transaction));
      included = frontier + 1;
      return null;
    },
    // Each lookup of the payment takes one momentum. The first one finds it
    // published but not yet included.
    'ledger.getAccountBlockByHash': ([hash]) => {
      const found = published.find(transaction => transaction.hash === hash);
      if (found === undefined) return null;
      const numConfirmations = frontier - included + 1;
      frontier += 1;
      return { ...found, confirmationDetail: numConfirmations < 1 ? null : {
        numConfirmations, momentumHeight: included, momentumHash: hashOf(included), momentumTimestamp: included,
      } };
    },
  };
  return {
    published,
    advance(momentums) { frontier += momentums; },
    answer(text) {
      const { id, method, params = [] } = JSON.parse(text);
      return JSON.stringify({ jsonrpc: '2.0', id, ...Object.hasOwn(methods, method)
        ? { result: methods[method](params) } : { error: { code: -32_601, message: 'This node has no such method' } } });
    },
  };
}

const listen = server => new Promise((resolve, reject) => {
  server.once('error', reject).listen(0, '127.0.0.1', () => resolve(server.address().port));
});

/** Serves the chain over HTTPS, as the buyer reads it, and over WebSocket for the provider. */
export async function startNode(t, { key, cert }, { requirement, payer, dynamicPlasma = false }) {
  const { asset, amount, payTo, extra } = requirement;
  const chain = createChain({ zenonChain: extra.zenonChain, payer, payee: payTo, asset, amount, dynamicPlasma });
  const reads = createServer({ key, cert, minVersion: 'TLSv1.3' }, async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = chain.answer(Buffer.concat(chunks));
    response.writeHead(200, {
      'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), Connection: 'close',
    });
    response.end(body);
  });
  const readPort = await listen(reads);
  t.after(() => reads.close());
  const sockets = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((resolve, reject) => { sockets.once('error', reject).once('listening', resolve); });
  t.after(() => sockets.close());
  sockets.on('connection', socket => socket.on('message', message => socket.send(chain.answer(message))));
  return { ...chain, readPort, rpcUrl: `ws://127.0.0.1:${sockets.address().port}/` };
}
