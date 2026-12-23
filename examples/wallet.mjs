// Shows a test wallet and receives the coins that wait for it.
//
//   node examples/wallet.mjs
//   node examples/wallet.mjs fuse 12
//
// The words of the wallet come from `ZENON_MNEMONIC`. The network is the public testnet,
// unless `.env` names another one. `fuse` locks QSR for the wallet, so that its payments need
// no proof of work. See docs/PUBLIC_TESTNET_PAYMENT.md.
import { loadDotEnv } from '../src/env.js';
import { explainFailure } from '../src/explain-failure.js';
import { useAllProcessors } from '../src/proof-of-work.js';
import { ZenonTestWallet, showCoins } from '../src/zenon-test-wallet.js';
import { selectOperatorTrustedExecutionPolicy } from '../src/zenon/operator-trusted-execution-policy-selector.js';
import { publicTestnetSettings } from '../src/zenon/public-testnet-settings.js';

const ENOUGH = 12; // The Plasma of one payment at the lowest price.

// The SDK writes a few lines for each connection. Only our own lines matter here.
const print = console.log.bind(console);
console.log = () => {};

/** The network takes 10 QSR or more, and no fractions. */
function readFuse([command, value, ...rest]) {
  if (command === undefined) return 0n;
  if (command !== 'fuse' || !/^[1-9]\d{1,8}$/.test(value) || rest.length > 0) {
    throw new Error('Usage: node examples/wallet.mjs [fuse <whole QSR, 10 or more>]');
  }
  return BigInt(value) * 100_000_000n;
}

try {
  const amount = readFuse(process.argv.slice(2));
  loadDotEnv();
  const env = publicTestnetSettings(process.env);
  const { policy, chainProfile, rpcUrl = env.ZENON_RPC_URL } = selectOperatorTrustedExecutionPolicy(env);
  const wallet = new ZenonTestWallet({
    mnemonic: env.ZENON_MNEMONIC, accountIndex: Number(env.ZENON_ACCOUNT_INDEX ?? 0), policy, chainProfile, rpcUrl,
  });
  useAllProcessors();
  print(`Address: ${wallet.address}`);

  let status = await wallet.status();
  for (; status.waiting.length > 0; status = await wallet.status()) {
    for (const transfer of status.waiting) {
      print(`Receiving ${showCoins(transfer.amount, transfer.coin)}. This can take a few minutes`);
      await wallet.receive(transfer.hash);
    }
  }
  if (amount > 0n) {
    if (status.balance.QSR < amount) throw new Error(`The wallet has only ${showCoins(status.balance.QSR, 'QSR')}`);
    print(`Fusing ${showCoins(amount, 'QSR')}. This can take a few minutes`);
    await wallet.fuse(amount);
    status = await wallet.status();
  }
  const { balance, fused } = status;
  print(`Balance: ${showCoins(balance.ZNN, 'ZNN')} and ${showCoins(balance.QSR, 'QSR')}`);
  print(`Fused: ${showCoins(fused, 'QSR')}`);
  if (fused < BigInt(ENOUGH) * 100_000_000n) print(`With ${ENOUGH} fused QSR, one payment at a time needs no proof of work`);
} catch (error) {
  console.error(`Stopped: ${explainFailure(error) ?? error.message}`);
  process.exitCode = 1;
}
