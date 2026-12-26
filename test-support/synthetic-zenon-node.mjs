// A synthetic Zenon node for the native tests. Every account has one deposit and Plasma.
// On an `empty` chain it has neither, so each block needs a small proof of work. The node
// takes the transactions that a real node would take, and includes each in the next momentum. Like
// a real node, it finds a block by its hash only after that, it has one block for each height of an
// account, and it tells who follows an account about each block of it in a momentum. Nothing leaves
// this computer.
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:https';
import { WebSocketServer } from 'ws';

import { OPERATOR_TRUSTED_PUBLIC_TESTNET_PROVENANCE, PUBLIC_TESTNET_EPOCHS } from '../src/zenon/operator-trusted-testnet-profile.js';
import { LOWEST_PRICE, PLASMA_OF_A_QSR, adviceFor, paysPrices, plasmaFor, refusalOf } from './block-rules.mjs';

const ZERO_HASH = '0'.repeat(64);
const PRICES_FROM = 10;
const QSR = 'zts1qsrxxxxxxxxxxxxxmrhjll', PLASMA_CONTRACT = 'z1qxemdeddedxplasmaxxxxxxxxxxxxxxxxsctrp';
/** A token that somebody has made, with 18 decimals. */
export const OTHER_TOKEN = 'zts1pyysjzgfpyysjzgf5k0cgp';
const NO_ADDRESS = 'z1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqsggv2f', NO_TOKEN = 'zts1qqqqqqqqqqqqqqqqtq587y';
// On an empty chain everything costs less by this, so that no test waits long for its proof of work.
export const DISCOUNT = 210;
export const SPORKS = { libp2pId: '01'.repeat(32), dynamicPlasmaId: '02'.repeat(32) };
const sha256 = value => createHash('sha256').update(value).digest('hex');

function createChain({ zenonChain, payee, asset, amount, dynamicPlasma, empty }) {
  const chainIdentifier = Number(zenonChain.chainIdentifier);
  // Programs recognize their network by the first two momentums.
  const { provenance } = PUBLIC_TESTNET_EPOCHS.find(({ chainProfile }) => chainProfile.genesisMomentumHash === zenonChain.genesisMomentumHash)
    ?? { provenance: OPERATOR_TRUSTED_PUBLIC_TESTNET_PROVENANCE };
  const known = [ZERO_HASH, zenonChain.genesisMomentumHash, provenance.observationHash];
  const published = [], included = new Map(), gifts = [], followers = new Set();
  // Dynamic Plasma starts with its lowest prices. Each entry is good from its height on.
  const prices = [{ from: PRICES_FROM, fusionPrice: LOWEST_PRICE, workPrice: LOWEST_PRICE }];
  const pricesAt = height => prices.findLast(({ from }) => from <= height);
  let frontier = 100, forkedAfter = Infinity, balance = 2n * BigInt(amount), plasma = 84_000, held = false, refused = null, change;
  const hashOf = height => known[height] ?? sha256(`synthetic ${height > forkedAfter ? 'fork ' : ''}momentum ${height}`);
  // Transactions of other people, which say nothing about ours. A busy network has thousands in each momentum.
  let crowd = 0;
  const crowdIn = height => Array.from({ length: crowd }, (_, index) => ({ address: payee, hash: sha256(`other ${height} ${index}`), height: height * 10_000 + index }));
  const momentum = height => ({
    version: 1,
    chainIdentifier,
    hash: hashOf(height),
    previousHash: hashOf(height - 1),
    height,
    timestamp: height,
    data: '',
    content: [...published.filter(({ hash }) => included.get(hash) === height)
      .map(({ address, hash, height: of }) => ({ address, hash, height: of })), ...crowdIn(height)],
    changesHash: ZERO_HASH,
    publicKey: Buffer.alloc(32).toString('base64'),
    signature: Buffer.alloc(64).toString('base64'),
    nextFusionPrice: 0,
    nextWorkPrice: 0,
    producer: payee,
    ...dynamicPlasma && height >= PRICES_FROM ? { version: 2, nextFusionPrice: pricesAt(height).fusionPrice, nextWorkPrice: pricesAt(height).workPrice } : {},
  });
  const block = fields => ({
    descendantBlocks: [], basePlasma: 21_000, usedPlasma: 21_000, changesHash: ZERO_HASH,
    token: null, confirmationDetail: null, pairedAccountBlock: null, ...fields,
  });
  const deposit = payer => block({
    version: 1,
    chainIdentifier,
    blockType: 3,
    hash: sha256(`synthetic deposit of ${payer}`),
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
  /** An incoming transfer. It counts as money only once its recipient has received it. */
  const gift = (recipient, value, tokenStandard) => block({
    ...deposit(recipient), blockType: 2, hash: sha256(`synthetic gift ${gifts.length} to ${recipient}`), amount: value, tokenStandard,
  });
  const isReceived = ({ hash }) => published.some(({ fromBlockHash }) => fromBlockHash === hash);
  /** From the faucet and from other accounts. A transfer waits from the momentum that includes it. */
  const transfersTo = account => [...gifts, ...published.filter(({ blockType, hash }) => blockType === 2 && included.get(hash) <= frontier)]
    .filter(({ toAddress }) => toAddress === account);
  const sum = blocks => blocks.reduce((total, { amount: value }) => total + BigInt(value), 0n);
  const sentBy = account => published.filter(({ address, blockType }) => address === account && blockType === 2);
  const balanceOf = (account, coin) => (empty ? sum(transfersTo(account).filter(isReceived).filter(({ tokenStandard }) => tokenStandard === coin))
    - sum(sentBy(account).filter(({ tokenStandard }) => tokenStandard === coin)) : balance);
  /** The contract takes the QSR one momentum after the block that sends it. */
  const fusedBy = account => sum(sentBy(account).filter(({ toAddress, hash }) => toAddress === PLASMA_CONTRACT && included.get(hash) < frontier));
  const isIncluded = ({ hash }) => included.get(hash) <= frontier;
  const priceOf = wanted => Math.ceil(plasmaFor(wanted) / (empty ? DISCOUNT : 1));
  const plasmaOf = account => (empty ? Math.floor(Number(fusedBy(account)) / 1e8 * PLASMA_OF_A_QSR / DISCOUNT) : plasma);
  /** A block uses its Plasma until a momentum includes it. For one that knows an older momentum, that is not yet the case. */
  const plasmaAt = (account, momentumHeight, blocks = published) => plasmaOf(account) - blocks
    .filter(({ address, hash }) => address === account && !(included.get(hash) <= momentumHeight))
    .reduce((total, { fusedPlasma }) => total + fusedPlasma, 0);
  const confirmed = (found, height = included.get(found.hash)) => (height <= frontier ? { ...found, confirmationDetail: {
    numConfirmations: frontier - height + 1, momentumHeight: height, momentumHash: hashOf(height), momentumTimestamp: height,
  } } : found);
  /** Usually the wallet of the recipient is open. It receives a transfer as soon as a momentum has it. */
  const receiptOf = ({ hash, toAddress }) => block({
    ...deposit(toAddress), hash: sha256(`synthetic receipt of ${hash}`), momentumAcknowledged: { height: included.get(hash), hash: hashOf(included.get(hash)) },
    toAddress: NO_ADDRESS, tokenStandard: NO_TOKEN, fromBlockHash: hash,
  });
  /** The other block of a transfer: the one that has received it, or the one that has sent it. */
  const pairOf = found => {
    if (found.blockType === 3) return published.find(({ hash }) => hash === found.fromBlockHash) ?? null;
    const own = published.find(({ fromBlockHash }) => fromBlockHash === found.hash);
    return own ?? (empty || !isIncluded(found) ? null : confirmed(receiptOf(found), included.get(found.hash)));
  };
  /** A block as a node returns it, with everything that it knows about it. */
  const withDetails = found => ({
    ...confirmed(found), pairedAccountBlock: pairOf(found),
    token: tokens.find(({ tokenStandard }) => tokenStandard === found.tokenStandard) ?? null,
  });
  const heightOf = account => (empty ? 0 : 1) + published.filter(({ address }) => address === account).length;
  const token = {
    name: 'Zenon', symbol: 'ZNN', domain: 'zenon.network', totalSupply: '1000', maxSupply: '1000', decimals: 8,
    owner: payee, tokenStandard: asset, isBurnable: true, isMintable: true, isUtility: true,
  };
  const tokens = empty ? [token, { ...token, name: 'Quasar', symbol: 'QSR', tokenStandard: QSR }]
    : [token, { ...token, name: 'Report', symbol: 'REP', decimals: 18, tokenStandard: OTHER_TOKEN }];
  const sporks = [
    { id: SPORKS.libp2pId, name: 'libp2p', description: '', activated: true, enforcementHeight: 1 },
    {
      id: SPORKS.dynamicPlasmaId, name: 'Dynamic Plasma', description: '',
      activated: dynamicPlasma, enforcementHeight: dynamicPlasma ? PRICES_FROM : 0,
    },
  ];
  const peer = { name: 'synthetic', publicKey: 'a'.repeat(64), ip: '127.0.0.1' };
  const heights = (first, count) => Array.from({ length: Math.min(count, frontier - first + 1) }, (_, index) => first + index);
  const methods = {
    'stats.networkInfo': () => ({ numPeers: 1, self: peer, peers: [peer] }),
    'stats.syncInfo': () => ({ state: 2, currentHeight: frontier, targetHeight: frontier }),
    'ledger.getFrontierMomentum': () => momentum(frontier),
    'ledger.getMomentumsByHeight': ([height, count]) => ({ count: frontier, list: heights(height, count).map(momentum) }),
    'ledger.getMomentumByHash': ([hash]) => {
      const height = heights(1, frontier).find(known => hashOf(known) === hash);
      return height === undefined ? null : momentum(height);
    },
    'embedded.token.getByZts': ([standard]) => tokens.find(({ tokenStandard }) => tokenStandard === standard) ?? null,
    'embedded.spork.getAll': () => ({ count: sporks.length, list: sporks }),
    // A momentum passes until the next question.
    'embedded.plasma.get': ([account]) => {
      const answer = { currentPlasma: plasmaAt(account, frontier), maxPlasma: plasmaOf(account), qsrAmount: String(fusedBy(account)) };
      moveTo(frontier + 1);
      return answer;
    },
    'embedded.plasma.getRequiredPoWForAccountBlock': ([wanted]) => {
      const availablePlasma = plasmaAt(wanted.address, frontier), basePlasma = priceOf(wanted);
      const { requiredDifficulty, requiredFusedPlasma } = adviceFor({ price: basePlasma, available: availablePlasma, ...pricesAt(frontier) });
      // Only nodes with Dynamic Plasma have the last field.
      return { availablePlasma, basePlasma, requiredDifficulty, ...dynamicPlasma ? { requiredFusedPlasma } : {} };
    },
    'ledger.getFrontierAccountBlock': ([account]) => {
      const newest = published.findLast(({ address }) => address === account);
      return newest === undefined ? (empty ? null : deposit(account)) : withDetails(newest);
    },
    'ledger.getAccountInfoByAddress': ([account]) => ({
      address: account,
      accountHeight: heightOf(account),
      balanceInfoMap: heightOf(account) === 0 ? null : Object.fromEntries(tokens.map(
        known => [known.tokenStandard, { token: known, balance: String(balanceOf(account, known.tokenStandard)) }],
      )),
    }),
    // A real node looks at no more than 500 transfers, in the order of their hashes.
    'ledger.getUnreceivedBlocksByAddress': ([account, page, size]) => {
      if (size > 50) return new Error(`pageSize ${size} exceeds max 50`);
      const all = empty ? transfersTo(account).filter(transfer => !isReceived(transfer)).sort((a, b) => (a.hash < b.hash ? -1 : 1)) : [];
      const list = all.slice(0, 500);
      return { count: list.length, list: list.slice(page * size, (page + 1) * size), more: all.length >= 500 };
    },
    'ledger.getUnconfirmedBlocksByAddress': ([account]) => {
      const list = published.filter(sent => sent.address === account && !isIncluded(sent));
      return { count: list.length, list, more: false };
    },
    'ledger.getAccountBlocksByHeight': ([account, first, count]) => {
      const blocks = [...empty ? [] : [deposit(account)], ...published.filter(({ address }) => address === account)];
      return { count: blocks.length, list: blocks.slice(first - 1, first - 1 + count).map(withDetails), more: false };
    },
    'ledger.publishRawTransaction': ([transaction]) => {
      if (transaction === null) return new Error('account block must not be null');
      const { address, hash, height, previousHash, tokenStandard } = transaction;
      const { list } = methods['ledger.getAccountBlocksByHeight']([address, 1, Infinity]);
      const previous = list[height - 2], later = list.slice(height - 1);
      // The node has this block already, and it still waits for its momentum.
      if (later[0]?.hash === hash && !isIncluded(later[0])) return null;
      // Another block for the same place does not count.
      const earlier = published.filter(known => known.address !== address || known.height < height);
      const refusal = refusalOf(transaction, {
        chainIdentifier, dynamicPlasma, price: priceOf(transaction), balance: balanceOf(address, tokenStandard),
        hasPrevious: (previous?.hash ?? ZERO_HASH) === previousHash, isTaken: later.some(isIncluded),
        previousSeen: previous?.momentumAcknowledged.height ?? 0,
        hasToken: standard => tokens.some(known => known.tokenStandard === standard),
        momentumHash: height => (height <= frontier ? hashOf(height) : undefined),
        plasmaAt: momentumHeight => plasmaAt(address, momentumHeight, earlier),
        transfer(sent) {
          const found = [...gifts, ...published].find(known => known.hash === sent);
          return found && {
            toAddress: found.toAddress, includedAt: included.get(sent) ?? (gifts.includes(found) ? 0 : undefined),
            isReceived: earlier.some(({ fromBlockHash }) => fromBlockHash === sent),
          };
        },
      });
      if (refusal !== null) return new Error(refusal);
      // Of two blocks for the same height, the pool keeps the one with the lower hash. Only newer
      // nodes tell that to the sender of the other one.
      if (later[0]?.hash < hash) return dynamicPlasma ? new Error('hash tie-break is worse for current block') : null;
      for (const lost of later) published.splice(published.findIndex(known => known.hash === lost.hash), 1);
      published.push(block(transaction));
      include();
      return null;
    },
    // Only a momentum makes a block known by its hash. The first question is too early, but then
    // the next momentum comes. More of them arrive only through "advance".
    'ledger.getAccountBlockByHash': ([hash]) => {
      const found = published.find(transaction => transaction.hash === hash);
      if (found === undefined) return gifts.find(transfer => transfer.hash === hash) ?? null;
      if (isIncluded(found)) return withDetails(found);
      if (!held) moveTo(included.get(hash) ?? frontier + 1);
      return null;
    },
  };
  /** Like a real node, it answers a question that nobody can read with an error. */
  function answerTo(method, params) {
    try { return methods[method](params); } catch (error) { return new Error(`invalid argument: ${error.message}`); }
  }
  function moveTo(height) {
    const news = published.filter(({ hash }) => included.get(hash) > frontier && included.get(hash) <= height);
    frontier = height;
    for (const { account, tell } of followers) {
      const own = news.filter(({ address }) => address === account);
      if (own.length > 0) tell(own);
    }
  }
  /** The next momentum takes the blocks that wait, if they pay its prices. */
  function include() {
    if (held) return;
    for (const waiting of published) {
      if (included.has(waiting.hash) || (dynamicPlasma && !paysPrices(waiting, { price: priceOf(waiting), ...pricesAt(frontier) }))) continue;
      included.set(waiting.hash, frontier + 1);
    }
  }
  return {
    published,
    /** Sends coins to an account, as a faucet does. */
    give(recipient, value, tokenStandard = asset) { gifts.push(gift(recipient, value, tokenStandard)); },
    advance(momentums) { moveTo(frontier + momentums); },
    /** `tell` gets the blocks of the account that a new momentum has. */
    follow(account, tell) { followers.add({ account, tell }); },
    setBalance(value) { balance = value; },
    setPlasma(value) { plasma = value; },
    /** Many blocks raise these prices, up to ten percent with each momentum. The next one has the new prices. */
    setPrices(fusionPrice, workPrice = fusionPrice) {
      moveTo(frontier + 1);
      prices.push({ from: frontier, fusionPrice, workPrice });
      include();
    },
    /** From now on each momentum also has so many transactions of others. */
    setCrowd(value) { crowd = value; },
    /** While it holds payments, no momentum includes them. */
    hold(value) {
      held = value;
      include();
    },
    /** From now on the node answers this method with an error. */
    refuse(method) { refused = method; },
    /** From now on the node answers with `value(result, method)`. Without it, the node is honest again. */
    distort(value) { change = value; },
    checkpoint: () => ({ height: frontier, hash: hashOf(frontier) }),
    /**
     * From here on the node follows another chain with other momentums above this height. They have the same
     * blocks, or the network `loses` them: a node does not take back the blocks of a momentum that it removes.
     */
    fork(height, { loses = false } = {}) {
      forkedAfter = height;
      if (!loses) return;
      for (const { hash } of published.filter(known => included.get(known.hash) > height)) {
        published.splice(published.findIndex(known => known.hash === hash), 1);
        included.delete(hash);
      }
    },
    call: (method, params) => methods[method](params),
    /** Publishes a block as somebody else would. */
    publish(transaction) {
      const refusal = methods['ledger.publishRawTransaction']([transaction]);
      if (refusal !== null) throw refusal;
    },
    /** What the next block of an account has to say about its place. */
    placeAfter(account) {
      const { hash: previousHash, height } = methods['ledger.getFrontierAccountBlock']([account]);
      return { previousHash, height: height + 1, momentumAcknowledged: { height: frontier, hash: hashOf(frontier) } };
    },
    answer(text) {
      const { id, method, params = [] } = JSON.parse(text), known = Object.hasOwn(methods, method) && method !== refused;
      const honest = known ? answerTo(method, params) : new Error('This node has no such method');
      const result = change === undefined ? honest : change(honest, method);
      return JSON.stringify({ jsonrpc: '2.0', id, ...result instanceof Error
        ? { error: { code: known ? -32_000 : -32_601, message: result.message } } : { result } });
    },
  };
}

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
  /** The answer to `ledger.subscribe`, and what happens after it. The programs only follow accounts. */
  function subscribe(socket, { id, params: [kind, account] }) {
    const subscription = `0x${randomBytes(16).toString('hex')}`, send = message => socket.send(JSON.stringify({ jsonrpc: '2.0', ...message }), () => {});
    if (kind !== 'accountBlocksByAddress') return [{ jsonrpc: '2.0', id, error: { code: -32_601, message: `the subscription ${kind} does not exist/is not available` } }];
    return [{ jsonrpc: '2.0', id, result: subscription }, () => chain.follow(account, blocks => {
      if (paused) return;
      const result = blocks.map(({ blockType, hash, height, address, toAddress, fromBlockHash: fromHash }) => ({ blockType, hash, height, address, toAddress, fromHash }));
      send({ method: 'ledger.subscription', params: { subscription, result } });
    })];
  }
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
      const [answer, next] = question.method === 'ledger.subscribe' ? subscribe(socket, question) : [chain.answer(message)];
      if (lost !== null) return lost.closes ? socket.terminate() : undefined;
      if (wait !== undefined) await wait();
      answered = true;
      socket.send(typeof answer === 'string' ? answer : JSON.stringify(answer));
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
