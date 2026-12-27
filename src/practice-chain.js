// A synthetic Zenon network. Every account has one deposit and Plasma.
// On an `empty` chain it has neither, so each block needs a small proof of work. The node
// takes the transactions that a real node would take, and includes each in the next momentum. Like
// a real node, it finds a block by its hash only after that, it has one block for each height of an
// account, and it tells who follows an account about each block of it in a momentum. Nothing leaves
// this computer.
//
// In the tests, a question brings the next momentum, so that nobody waits. For practice, only
// `advance` does, and src/practice-network.js calls it once a second.
import { createHash, randomBytes } from 'node:crypto';

import { LOWEST_PRICE, PLASMA_OF_A_QSR, adviceFor, paysPrices, plasmaFor, refusalOf } from './practice-block-rules.js';
import { OPERATOR_TRUSTED_PUBLIC_TESTNET_PROVENANCE, PUBLIC_TESTNET_EPOCHS } from './zenon/operator-trusted-testnet-profile.js';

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

/**
 * `accounts` have coins from the start, also on an empty chain, for example `{ z1...: { zts1...: '100' } }`. With `ticks`,
 * no question brings a momentum. `saved` is the `state()` of a chain that this one goes on with.
 */
export function createChain({ zenonChain, payee, asset, amount = '0', dynamicPlasma, empty, accounts = {}, ticks = false, saved = {} }) {
  const chainIdentifier = Number(zenonChain.chainIdentifier);
  // Programs recognize their network by the first two momentums.
  const { provenance } = PUBLIC_TESTNET_EPOCHS.find(({ chainProfile }) => chainProfile.genesisMomentumHash === zenonChain.genesisMomentumHash)
    ?? { provenance: OPERATOR_TRUSTED_PUBLIC_TESTNET_PROVENANCE };
  const known = [ZERO_HASH, zenonChain.genesisMomentumHash, provenance.observationHash];
  const { published = [], gifts = [] } = saved, included = new Map(saved.included), times = new Map(saved.times), followers = new Set();
  // Dynamic Plasma starts with its lowest prices. Each entry is good from its height on.
  const prices = [{ from: PRICES_FROM, fusionPrice: LOWEST_PRICE, workPrice: LOWEST_PRICE }];
  const pricesAt = height => prices.findLast(({ from }) => from <= height);
  let frontier = saved.frontier ?? 100, forkedAfter = Infinity, balance = 2n * BigInt(amount), plasma = 84_000, held = false, refused = null, change;
  const hashOf = height => known[height] ?? sha256(`synthetic ${height > forkedAfter ? 'fork ' : ''}momentum ${height}`);
  // The tests need no clock. Momentums from before the start are as old as if they had come in time.
  const now = () => Math.floor(Date.now() / 1_000), started = now() - frontier;
  const timeOf = height => (ticks ? times.get(height) ?? started + height : height);
  const hasStart = account => !empty || Object.hasOwn(accounts, account);
  // Transactions of other people, which say nothing about ours. A busy network has thousands in each momentum.
  let crowd = 0;
  const crowdIn = height => Array.from({ length: crowd }, (_, index) => ({ address: payee, hash: sha256(`other ${height} ${index}`), height: height * 10_000 + index }));
  const momentum = height => ({
    version: 1,
    chainIdentifier,
    hash: hashOf(height),
    previousHash: hashOf(height - 1),
    height,
    timestamp: timeOf(height),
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
  const balanceOf = (account, coin) => (empty ? BigInt(accounts[account]?.[coin] ?? 0) + sum(transfersTo(account).filter(isReceived).filter(({ tokenStandard }) => tokenStandard === coin))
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
    numConfirmations: frontier - height + 1, momentumHeight: height, momentumHash: hashOf(height), momentumTimestamp: timeOf(height),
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
  const heightOf = account => (hasStart(account) ? 1 : 0) + published.filter(({ address }) => address === account).length;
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
      if (!ticks) moveTo(frontier + 1);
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
      return newest === undefined ? (hasStart(account) ? deposit(account) : null) : withDetails(newest);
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
      const blocks = [...hasStart(account) ? [deposit(account)] : [], ...published.filter(({ address }) => address === account)];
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
      if (!held && !ticks) moveTo(included.get(hash) ?? frontier + 1);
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
    if (ticks) times.set(height, now());
    for (const { account, tell } of followers) {
      const own = account === undefined ? news : news.filter(({ address }) => address === account);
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
    /** True if a momentum has this block. */
    isIncluded,
    /** Sends coins to an account, as a faucet does. */
    give(recipient, value, tokenStandard = asset) { gifts.push(gift(recipient, value, tokenStandard)); },
    advance(momentums) { moveTo(frontier + momentums); },
    /** `tell` gets the blocks of the account that a new momentum has, or those of all accounts. */
    follow(account, tell) { followers.add({ account, tell }); },
    /**
     * The answers to a message of a program: a text, and what to do after it is sent. `send` gets the news that a
     * subscription brings later. The programs only follow accounts.
     */
    reply(message, send) {
      const { id, method, params: [kind, account] = [] } = JSON.parse(message);
      if (method !== 'ledger.subscribe') return [this.answer(message)];
      if (kind !== 'accountBlocksByAddress') return [JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32_601, message: `the subscription ${kind} does not exist/is not available` } })];
      const subscription = `0x${randomBytes(16).toString('hex')}`;
      return [JSON.stringify({ jsonrpc: '2.0', id, result: subscription }), () => this.follow(account, blocks => {
        const result = blocks.map(({ blockType, hash, height, address, toAddress, fromBlockHash: fromHash }) => ({ blockType, hash, height, address, toAddress, fromHash }));
        send(JSON.stringify({ jsonrpc: '2.0', method: 'ledger.subscription', params: { subscription, result } }));
      })];
    },
    /** Everything that another chain needs to go on from here. */
    state: () => ({ published, gifts, frontier, included: [...included], times: [...times].filter(([height]) => published.some(({ hash }) => included.get(hash) === height)) }),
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
