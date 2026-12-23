import { setTimeout as sleep } from 'node:timers/promises';
import * as sdk from 'znn-typescript-sdk';

import { SeparateSdkConnections, connectSdk, liveSdkRuntime } from './live-runtime.js';
import { useAllProcessors } from './proof-of-work.js';
import { assertZenonNodeReady } from './zenon-payment.js';

const PREPARE_MS = 10 * 60_000; // It contains the proof of work.
const INCLUDE_MS = 3 * 60_000; // Usually the next momentum does it, after ten seconds.
const PAUSE_MS = 3_000;
const WAITING_TRANSFERS = 50;
const COINS = { ZNN: sdk.ZNN_ZTS.toString(), QSR: sdk.QSR_ZTS.toString() };
const connections = new SeparateSdkConnections();

/** Both coins have eight decimals. */
export const showCoins = (amount, coin) => `${(Number(amount) / 1e8).toFixed(8).replace(/\.?0+$/, '')} ${coin}`;
/** The same for any token. Only the coins of the network have a name. */
export function showAmount(amount, asset) {
  const coin = Object.keys(COINS).find(name => COINS[name] === asset);
  return coin === undefined ? `${amount} of ${asset}` : showCoins(amount, coin);
}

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

  /** `policy`, `chainProfile` and `rpcUrl` come from `selectOperatorTrustedExecutionPolicy`. */
  constructor({ mnemonic, accountIndex = 0, policy, chainProfile, rpcUrl, rpcTimeoutMs = 15_000 }) {
    try {
      this.#keyPair = sdk.KeyStore.fromMnemonic(mnemonic).getKeyPair(accountIndex);
    } catch { throw new Error('mnemonic_invalid'); }
    this.#network = { policy, chainProfile, rpcUrl, rpcTimeoutMs };
    useAllProcessors();
  }

  static createMnemonic() { return sdk.KeyStore.newRandom().mnemonic; }

  get address() { return this.#keyPair.getAddress().toString(); }

  /** Opens one connection for `work(zenon, ask)`. A question without an answer fails after `rpcTimeoutMs`. */
  #connect(work, runtime = connections) {
    const { policy, chainProfile, rpcUrl, rpcTimeoutMs } = this.#network;
    return runtime.withOwner('test-wallet', async scope => {
      const zenon = runtime.connection(sdk);
      const ask = (operation, execute, timeoutMs = rpcTimeoutMs) => (
        scope.runRpcWithDeadline({ category: 'read', operation, timeoutMs, execute })
      );
      try {
        await ask('initialize', () => connectSdk(() => zenon.initialize(rpcUrl, rpcTimeoutMs, runtime.socketOptions)));
        const { chainId } = await assertZenonNodeReady(zenon, sdk, undefined, chainProfile, {
          callRead: ask, operatorTrustedChainPolicy: policy,
        });
        sdk.Zenon.setChainID(chainId);
        return await work(zenon, ask);
      } finally { zenon.clearConnection(); }
    });
  }

  /**
   * What the wallet can spend, the QSR that is fused for it, and the transfers of these two
   * coins that still wait. Anyone can make another token and send it, so those do not count.
   */
  status() {
    return this.#connect(async ({ ledger, embedded }, ask) => {
      const address = this.#keyPair.getAddress();
      const { balanceInfoMap } = await ask('getAccountInfoByAddress', () => ledger.getAccountInfoByAddress(address));
      const { list } = await ask(
        'getUnreceivedBlocksByAddress', () => ledger.getUnreceivedBlocksByAddress(address, 0, WAITING_TRANSFERS),
      );
      const { qsrAmount } = await ask('getPlasma', () => embedded.plasma.get(address));
      const balance = {}, waiting = [];
      for (const [name, token] of Object.entries(COINS)) {
        balance[name] = balanceInfoMap[token]?.balance ?? 0n;
        for (const { hash, amount, tokenStandard } of list) {
          if (tokenStandard.toString() === token) waiting.push({ hash: hash.toString(), amount, coin: name });
        }
      }
      return { balance, waiting, fused: qsrAmount };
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
    const { fused } = await this.status();
    const hash = await this.#publish(({ embedded }) => embedded.plasma.fuse(this.#keyPair.getAddress(), amount));
    await this.#untilIncluded(hash);
    // A contract of the network takes the QSR one or two momentums later.
    await this.#until(async () => (await this.status()).fused > fused, 'the network has not fused the QSR yet');
  }

  async #until(condition, message) {
    const deadline = performance.now() + INCLUDE_MS;
    while (!await condition()) {
      if (performance.now() > deadline) throw new Error(message);
      await sleep(PAUSE_MS);
    }
  }

  /** Sends a block, usually after a proof of work, and returns its hash. */
  async #publish(create) {
    // The SDK prepares blocks only with its shared connection.
    const block = await this.#connect(
      (zenon, ask) => ask('prepareBlock', () => zenon.prepareBlock(create(zenon), this.#keyPair), PREPARE_MS), liveSdkRuntime,
    );
    // The proof of work can take minutes. The node may have closed the connection meanwhile.
    await this.#connect(({ ledger }, ask) => ask('publishRawTransaction', () => ledger.publishRawTransaction(block)));
    return block.hash;
  }

  async #untilIncluded(hash) {
    const find = () => this.#connect(({ ledger }, ask) => ask('getAccountBlockByHash', () => ledger.getAccountBlockByHash(hash)));
    await this.#until(async () => (await find())?.confirmationDetail != null, 'no momentum has included the block yet');
  }
}
