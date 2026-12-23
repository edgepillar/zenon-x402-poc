import { setTimeout as sleep } from 'node:timers/promises';
import * as sdk from 'znn-typescript-sdk';

import { SeparateSdkConnections, connectSdk, liveSdkRuntime } from './live-runtime.js';
import { assertZenonNodeReady } from './zenon-payment.js';

const PREPARE_MS = 10 * 60_000; // It contains the proof of work.
const INCLUDE_MS = 3 * 60_000; // Usually the next momentum does it, after ten seconds.
const PAUSE_MS = 3_000;
const WAITING_TRANSFERS = 50;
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
  #token;
  #network;

  /** `policy`, `chainProfile` and `rpcUrl` come from `selectOperatorTrustedExecutionPolicy`. */
  constructor({
    mnemonic, accountIndex = 0, token = sdk.ZNN_ZTS.toString(), policy, chainProfile, rpcUrl, rpcTimeoutMs = 15_000,
  }) {
    this.#keyPair = sdk.KeyStore.fromMnemonic(mnemonic).getKeyPair(accountIndex);
    this.#token = token;
    this.#network = { policy, chainProfile, rpcUrl, rpcTimeoutMs };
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

  /** What the wallet can spend, and the transfers that still wait. */
  status() {
    return this.#connect(async ({ ledger }, ask) => {
      const address = this.#keyPair.getAddress();
      const { balanceInfoMap } = await ask('getAccountInfoByAddress', () => ledger.getAccountInfoByAddress(address));
      const { list } = await ask(
        'getUnreceivedBlocksByAddress', () => ledger.getUnreceivedBlocksByAddress(address, 0, WAITING_TRANSFERS),
      );
      const waiting = list.filter(({ tokenStandard }) => tokenStandard.toString() === this.#token);
      return {
        balance: balanceInfoMap[this.#token]?.balance ?? 0n,
        waiting: waiting.map(({ hash, amount }) => ({ hash: hash.toString(), amount })),
      };
    });
  }

  /** Receives one transfer. Returns when a momentum includes it, usually after a proof of work. */
  async receive(transfer) {
    const template = sdk.AccountBlockTemplate.receive(sdk.Hash.parse(transfer));
    // The SDK prepares blocks only with its shared connection.
    const block = await this.#connect(
      (zenon, ask) => ask('prepareBlock', () => zenon.prepareBlock(template, this.#keyPair), PREPARE_MS), liveSdkRuntime,
    );
    // The proof of work can take minutes. The node may have closed the connection meanwhile.
    await this.#connect(({ ledger }, ask) => ask('publishRawTransaction', () => ledger.publishRawTransaction(block)));
    const find = () => this.#connect(
      ({ ledger }, ask) => ask('getAccountBlockByHash', () => ledger.getAccountBlockByHash(block.hash)),
    );
    const deadline = performance.now() + INCLUDE_MS;
    while ((await find())?.confirmationDetail == null) {
      if (performance.now() > deadline) throw new Error('no momentum has included the block');
      await sleep(PAUSE_MS);
    }
    return block.hash.toString();
  }
}
