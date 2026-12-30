import { setTimeout as sleep } from 'node:timers/promises';
import * as sdk from 'znn-typescript-sdk';

import { COINS, showAmount, showCoins } from './amounts.js';
import { SeparateSdkConnections, connectSdk, isWithoutAnswer } from './live-runtime.js';
import { prepareProofOfWork, useAllProcessors } from './proof-of-work.js';
import { keepSdkQuiet } from './quiet-sdk.js';
import { assertZenonNodeReady } from './zenon-payment.js';

export { showAmount, showCoins };

const PREPARE_MS = 10 * 60_000; // It contains the proof of work.
const INCLUDE_MS = 3 * 60_000; // Usually the next momentum does it, after ten seconds.
const TRIES = 3; // For a node that does not answer.
const PAUSE_MS = 1_000;
const NO_PLASMA = /^not enough (?:Total)?plasma/i; // The words of a node.
// A node shows waiting transfers in pages of this size, and only so many pages.
const PAGE_SIZE = 50, PAGES = 10;
// Everybody can read this in the block, for example in an explorer.
const REFUND = 'Refund of ', REFUNDED = new RegExp(`^${REFUND}([0-9a-f]{64})$`);
const connections = new SeparateSdkConnections();

/**
 * A small wallet for test coins.
 *
 * On Zenon, a transfer only waits for its recipient. The recipient has to receive it with a
 * block of their own before they can spend it. Wallet apps do this in the background. This
 * wallet does it for programs that have no app.
 */
export class ZenonTestWallet {
  #keyPair;
  #network;
  #coins;

  /**
   * `policy`, `chainProfile` and `rpcUrl` come from `selectOperatorTrustedExecutionPolicy`. `asset` is
   * another token that this wallet also receives, because somebody sells for it.
   */
  constructor({ mnemonic, accountIndex = 0, asset, policy, chainProfile, rpcUrl, rpcTimeoutMs = 15_000 }) {
    this.#coins = asset === undefined || Object.values(COINS).includes(asset) ? COINS : { ...COINS, [asset]: asset };
    // Without the words, it can only look, for example for a refund.
    if (mnemonic !== null) try {
      this.#keyPair = sdk.KeyStore.fromMnemonic(mnemonic).getKeyPair(accountIndex);
    } catch { throw new Error('mnemonic_invalid'); }
    this.#network = { policy, chainProfile, rpcUrl, rpcTimeoutMs };
    useAllProcessors();
  }

  static createMnemonic() { return sdk.KeyStore.newRandom().mnemonic; }

  get address() { return this.#keyPair.getAddress().toString(); }

  /**
   * Opens one connection for `work(zenon, ask)`. A question without an answer fails after
   * `rpcTimeoutMs`. `work` then starts again on a new connection: three times, or until `deadline`. With `shared`,
   * it takes the connection of `#share`.
   */
  async #connect(work, deadline = 0, shared) {
    for (let tries = 1; ; tries += 1) {
      try { return await (shared?.(work) ?? this.#tryOnce(work)); } catch (error) {
        if (!isWithoutAnswer(error) || (tries >= TRIES && performance.now() > deadline)) throw error;
      }
      await sleep(PAUSE_MS);
    }
  }

  /**
   * Keeps one connection for all questions of `work(shared)`. A new one costs more questions than a block, and with a node far away each
   * of them takes a while. If the connection ends, the next question opens another one.
   */
  async #share(work) {
    let current = null;
    const open = () => {
      const isOpen = Promise.withResolvers(), isDone = Promise.withResolvers();
      const ended = this.#tryOnce((...connection) => {
        isOpen.resolve(connection);
        return isDone.promise;
      }).catch(isOpen.reject);
      return { connection: isOpen.promise, close: () => { isDone.resolve(); return ended; } };
    };
    const close = async () => {
      const last = current;
      current = null;
      await last?.close();
    };
    try {
      return await work(async ask => {
        current ??= open();
        try { return await ask(...await current.connection); } catch (error) {
          if (isWithoutAnswer(error)) await close();
          throw error;
        }
      });
    } finally { await close(); }
  }

  async #tryOnce(work) {
    const { policy, chainProfile, rpcUrl, rpcTimeoutMs } = this.#network;
    await keepSdkQuiet();
    return connections.withOwner('test-wallet', async scope => {
      const zenon = connections.connection(sdk);
      const ask = (operation, execute, timeoutMs = rpcTimeoutMs) => (
        scope.runRpcWithDeadline({ category: 'read', operation, timeoutMs, execute })
      );
      try {
        await ask('initialize', () => connectSdk(() => zenon.initialize(rpcUrl, rpcTimeoutMs, connections.socketOptions(rpcUrl))));
        const { chainId } = await assertZenonNodeReady(zenon, sdk, undefined, chainProfile, {
          callRead: ask, operatorTrustedChainPolicy: policy,
        });
        sdk.Zenon.setChainID(chainId);
        return await work(zenon, ask);
      } finally { zenon.clearConnection(); }
    });
  }

  /** All the transfers that a node shows, and whether there can be more. */
  async #readWaiting(ledger, ask) {
    const address = this.#keyPair.getAddress(), transfers = new Map();
    for (let page = 0; page < PAGES; page += 1) {
      const { list, count, more } = await ask(
        'getUnreceivedBlocksByAddress', () => ledger.getUnreceivedBlocksByAddress(address, page, PAGE_SIZE),
      );
      for (const { hash, amount, tokenStandard, address: from, data } of list) {
        const token = tokenStandard.toString(), coin = Object.keys(this.#coins).find(name => this.#coins[name] === token);
        const [, refundOf] = REFUNDED.exec(data.toString()) ?? [];
        transfers.set(hash.toString(), { hash: hash.toString(), amount, coin, asset: token, from: from.toString(), refundOf });
      }
      if ((page + 1) * PAGE_SIZE >= count) return { transfers: [...transfers.values()], isFull: more };
    }
    return { transfers: [...transfers.values()], isFull: true };
  }

  /**
   * What the wallet can spend, the QSR that is fused for it, and the transfers of its coins
   * that still wait, the largest first. `refundOf` is the payment that a transfer says it brings back. Anyone can make another token and send it, so those do
   * not count. But a node shows only 500 transfers, and so many worthless ones can hide the others.
   * Then `hidden` contains them, and the wallet has to receive them to see the rest.
   */
  status() {
    return this.#connect(async ({ ledger, embedded }, ask) => {
      const address = this.#keyPair.getAddress();
      const { balanceInfoMap } = await ask('getAccountInfoByAddress', () => ledger.getAccountInfoByAddress(address));
      const { transfers, isFull } = await this.#readWaiting(ledger, ask);
      const { qsrAmount } = await ask('getPlasma', () => embedded.plasma.get(address));
      return {
        balance: Object.fromEntries(Object.entries(this.#coins).map(([name, token]) => [name, balanceInfoMap[token]?.balance ?? 0n])),
        waiting: transfers.filter(({ coin }) => coin !== undefined).sort((a, b) => Number(b.amount - a.amount)),
        hidden: isFull ? transfers.filter(({ coin }) => coin === undefined).map(({ hash }) => hash) : [],
        fused: qsrAmount,
      };
    });
  }

  /**
   * Receives transfers, by their hashes. Each needs a block of its own, which builds on the one
   * before it. The network takes them all at once, so only the last one waits for its momentum.
   */
  receive(...transfers) {
    return this.#publishAll(transfers.map(transfer => () => sdk.AccountBlockTemplate.receive(sdk.Hash.parse(transfer))));
  }

  /** Sends ZNN to other accounts, with a block for each. They have to receive it. */
  send(amount, ...addresses) {
    return this.#publishAll(addresses.map(address => () => (
      sdk.AccountBlockTemplate.send(sdk.Address.parse(address), sdk.TokenStandard.parse(COINS.ZNN), amount)
    )));
  }

  async #publishAll(blocks) {
    if (blocks.length === 0) return;
    await this.#share(async shared => {
      let last;
      for (const [index, create] of blocks.entries()) last = await this.#publish(create, { shared, isFollowed: index < blocks.length - 1 });
      await this.#untilIncluded(last, shared);
    });
  }

  /**
   * Sends a payment that this account got back to its payer. `payment` is its hash. The refund names it, and its block
   * comes right after those in which this has looked for an earlier one. The network takes one block for each
   * place, so nobody gets the same money back twice. Returns the amount, the token, the payer and the hash of
   * the `refund`. `isNew` is false if there was one already. `onSend` hears before the coins leave.
   */
  async refund(payment, onSend = () => {}) {
    const data = Buffer.from(`${REFUND}${payment}`);
    for (;;) {
      const { height, balance, refund, ...sale } = await this.#findRefund(payment, data);
      if (refund !== undefined) return { ...sale, refund, isNew: false };
      if (balance < sale.amount) throw new Error(`The account has only ${showAmount(balance, sale.asset)}. Receive the money of your shop first`);
      onSend(sale);
      const hash = await this.#publish(() => Object.assign(
        sdk.AccountBlockTemplate.send(sdk.Address.parse(sale.payer), sdk.TokenStandard.parse(sale.asset), sale.amount), { data },
      ), { height: height + 1 });
      // Something else has used the account meanwhile. It may have been the same refund.
      if (hash === null) continue;
      await this.#untilIncluded(hash);
      return { ...sale, refund: hash.toString(), isNew: true };
    }
  }

  /** The hash of the refund for a payment, or null. Only the account that got a payment can send its refund, so this needs no wallet. */
  async findRefund(payment) { return (await this.#findRefund(payment, Buffer.from(`${REFUND}${payment}`))).refund ?? null; }

  /** The sale, the height and the balance of the account, and the `refund` in one of its blocks if there is one. */
  #findRefund(payment, data) {
    return this.#connect(async ({ ledger }, ask) => {
      const paid = await ask('getAccountBlockByHash', () => ledger.getAccountBlockByHash(sdk.Hash.parse(payment)));
      if (paid?.confirmationDetail == null) throw new Error('The network does not have this transaction, or no momentum has it yet');
      const address = this.#keyPair?.getAddress() ?? paid.toAddress;
      if (paid.blockType !== sdk.BlockTypeEnum.UserSend || paid.toAddress.toString() !== address.toString() || paid.amount <= 0n) {
        throw new Error(`This transaction pays nothing to ${address}. If another account of the wallet sells, set ZENON_ACCOUNT_INDEX`);
      }
      if (paid.data.toString().startsWith(REFUND)) throw new Error('This transaction is a refund itself');
      const sale = { amount: paid.amount, asset: paid.tokenStandard.toString(), payer: paid.address.toString() };
      const { blockCount: height, balanceInfoMap } = await ask('getAccountInfoByAddress', () => ledger.getAccountInfoByAddress(address));
      // Whoever has not seen every block must not say that there is no refund.
      const missing = () => new Error('The Zenon node does not show all blocks of the account, so there may be a refund already');
      if (!Number.isSafeInteger(height)) throw missing();
      // A refund can only be younger than its payment, so this looks at the newest blocks first.
      for (let end = height; end > 0; end -= PAGE_SIZE) {
        const first = Math.max(1, end - PAGE_SIZE + 1), count = end - first + 1;
        const { list } = await ask('getAccountBlocksByHeight', () => ledger.getAccountBlocksByHeight(address, first, count));
        if (list.length !== count) throw missing();
        const known = list.find(block => block.data.equals(data));
        if (known !== undefined) return { ...sale, height, refund: known.hash.toString() };
        if (list[0].confirmationDetail?.momentumHeight < paid.confirmationDetail.momentumHeight) break;
      }
      return { ...sale, height, balance: balanceInfoMap[sale.asset]?.balance ?? 0n };
    });
  }

  /** Locks QSR for this wallet. Its blocks then need less proof of work, or none. */
  async fuse(amount) {
    const address = this.#keyPair.getAddress(), { fused } = await this.status();
    await this.#untilIncluded(await this.#publish(({ embedded }) => embedded.plasma.fuse(address, amount)));
    // A contract of the network takes the QSR one or two momentums later.
    await this.#until(async ({ embedded }, ask) => (
      (await ask('getPlasma', () => embedded.plasma.get(address))).qsrAmount > fused
    ), 'the network has not fused the QSR yet');
  }

  /**
   * Waits until a momentum has everything that this account has sent. Before that, its recipients do not see it, so somebody who
   * looks only at them would send it again.
   */
  untilIncluded() {
    const address = this.#keyPair.getAddress();
    return this.#until(async ({ ledger }, ask) => (
      (await ask('getUnconfirmedBlocksByAddress', () => ledger.getUnconfirmedBlocksByAddress(address, 0, 1))).list.length === 0
    ), 'no momentum has included the last block yet');
  }

  /** Asks again and again on one connection, until the answer is yes. */
  #until(isTrue, message, shared) {
    const deadline = performance.now() + INCLUDE_MS;
    return this.#connect(async (zenon, ask) => {
      while (!await isTrue(zenon, ask)) {
        if (performance.now() > deadline) throw new Error(message);
        await sleep(PAUSE_MS);
      }
    }, deadline, shared);
  }

  /**
   * Sends a block, usually after a proof of work, and returns its hash. If the block has to be at one `height` of the
   * account and another one is there already, this sends nothing and returns null. If the block `isFollowed` by another one, the
   * work for that begins while the node takes this one.
   */
  async #publish(create, options = {}) {
    for (let tries = 1; ; tries += 1) {
      try { return await this.#publishOnce(create, options); } catch (error) {
        // The node has said no, so a new block for the same transfer is safe. A momentum had come while the wallet prepared
        // this one: it named the momentum before, for which the Plasma of the last block was still in use.
        if (!NO_PLASMA.test(error.message) || tries === TRIES) throw error;
      }
      await sleep(PAUSE_MS);
    }
  }

  async #publishOnce(create, { height, shared, isFollowed }) {
    const block = await this.#connect((zenon, ask) => ask('prepareBlock', () => zenon.prepareBlock(create(zenon), this.#keyPair), PREPARE_MS), 0, shared);
    if (height !== undefined && block.height !== height) return null;
    if (isFollowed) prepareProofOfWork({ address: this.address, hash: block.hash.toString(), difficulty: block.difficulty }, 0);
    let isSent = false;
    // The proof of work can take minutes. The node may have closed the connection meanwhile.
    await this.#connect(async ({ ledger }, ask) => {
      if (isSent) {
        // The last try had no answer, but the node can have the block. A new one would be another transfer.
        const { list: [known] } = await ask('getAccountBlocksByHeight', () => ledger.getAccountBlocksByHeight(block.address, block.height, 1));
        if (known?.hash.toString() === block.hash.toString()) return;
      }
      isSent = true;
      await ask('publishRawTransaction', () => ledger.publishRawTransaction(block));
    }, 0, shared);
    return block.hash;
  }

  #untilIncluded(hash, shared) {
    return this.#until(async ({ ledger }, ask) => (
      (await ask('getAccountBlockByHash', () => ledger.getAccountBlockByHash(hash)))?.confirmationDetail != null
    ), 'no momentum has included the block yet', shared);
  }
}
