import { setTimeout as sleep } from 'node:timers/promises';
import * as sdk from 'znn-typescript-sdk';

import { SeparateSdkConnections, connectSdk, isWithoutAnswer } from './live-runtime.js';
import { useAllProcessors } from './proof-of-work.js';
import { assertZenonNodeReady } from './zenon-payment.js';

const PREPARE_MS = 10 * 60_000; // It contains the proof of work.
const INCLUDE_MS = 3 * 60_000; // Usually the next momentum does it, after ten seconds.
const TRIES = 3; // For a node that does not answer.
const PAUSE_MS = 1_000;
// A node shows waiting transfers in pages of this size, and only so many pages.
const PAGE_SIZE = 50, PAGES = 10;
const COINS = { ZNN: sdk.ZNN_ZTS.toString(), QSR: sdk.QSR_ZTS.toString() };
const connections = new SeparateSdkConnections();

/** Both coins of the network have a name and eight decimals. Of another token, this shows the smallest units. */
export const showCoins = (amount, coin) => (
  Object.hasOwn(COINS, coin) ? `${(Number(amount) / 1e8).toFixed(8).replace(/\.?0+$/, '')} ${coin}` : `${amount} of ${coin}`
);
/** The same for the address of a token. */
export const showAmount = (amount, asset) => showCoins(amount, Object.keys(COINS).find(name => COINS[name] === asset) ?? asset);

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
    try {
      this.#keyPair = sdk.KeyStore.fromMnemonic(mnemonic).getKeyPair(accountIndex);
    } catch { throw new Error('mnemonic_invalid'); }
    this.#network = { policy, chainProfile, rpcUrl, rpcTimeoutMs };
    useAllProcessors();
  }

  static createMnemonic() { return sdk.KeyStore.newRandom().mnemonic; }

  get address() { return this.#keyPair.getAddress().toString(); }

  /**
   * Opens one connection for `work(zenon, ask)`. A question without an answer fails after
   * `rpcTimeoutMs`. `work` then starts again on a new connection: three times, or until `deadline`.
   */
  async #connect(work, deadline = 0) {
    for (let tries = 1; ; tries += 1) {
      try { return await this.#tryOnce(work); } catch (error) {
        if (!isWithoutAnswer(error) || (tries >= TRIES && performance.now() > deadline)) throw error;
      }
      await sleep(PAUSE_MS);
    }
  }

  #tryOnce(work) {
    const { policy, chainProfile, rpcUrl, rpcTimeoutMs } = this.#network;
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
      for (const { hash, amount, tokenStandard } of list) {
        const token = tokenStandard.toString(), coin = Object.keys(this.#coins).find(name => this.#coins[name] === token);
        transfers.set(hash.toString(), { hash: hash.toString(), amount, coin });
      }
      if ((page + 1) * PAGE_SIZE >= count) return { transfers: [...transfers.values()], isFull: more };
    }
    return { transfers: [...transfers.values()], isFull: true };
  }

  /**
   * What the wallet can spend, the QSR that is fused for it, and the transfers of its coins
   * that still wait, the largest first. Anyone can make another token and send it, so those do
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
  async receive(...transfers) {
    let last = null;
    for (const transfer of transfers) last = await this.#publish(() => sdk.AccountBlockTemplate.receive(sdk.Hash.parse(transfer)));
    if (last !== null) await this.#untilIncluded(last);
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

  /** Asks again and again on one connection, until the answer is yes. */
  #until(isTrue, message) {
    const deadline = performance.now() + INCLUDE_MS;
    return this.#connect(async (zenon, ask) => {
      while (!await isTrue(zenon, ask)) {
        if (performance.now() > deadline) throw new Error(message);
        await sleep(PAUSE_MS);
      }
    }, deadline);
  }

  /** Sends a block, usually after a proof of work, and returns its hash. */
  async #publish(create) {
    const block = await this.#connect((zenon, ask) => ask('prepareBlock', () => zenon.prepareBlock(create(zenon), this.#keyPair), PREPARE_MS));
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
    });
    return block.hash;
  }

  #untilIncluded(hash) {
    return this.#until(async ({ ledger }, ask) => (
      (await ask('getAccountBlockByHash', () => ledger.getAccountBlockByHash(hash)))?.confirmationDetail != null
    ), 'no momentum has included the block yet');
  }
}
