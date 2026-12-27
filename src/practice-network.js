import { createRequire } from 'node:module';
import * as sdk from 'znn-typescript-sdk';

import { createLocalCertificate } from './local-certificate.js';
import { createChain } from './practice-chain.js';
import { ZenonTestWallet } from './zenon-test-wallet.js';
import {
  OPERATOR_TRUST_ACKNOWLEDGEMENT, OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE as zenonChain,
  OPERATOR_TRUSTED_PUBLIC_TESTNET_PROFILE_NAME, TESTNET_LIVE_ACKNOWLEDGEMENT,
} from './zenon/operator-trusted-testnet-profile.js';

// The SDK brings this package. A project with pnpm does not see it from here.
const { WebSocketServer } = createRequire(createRequire(import.meta.resolve('znn-typescript-sdk')).resolve('rpc-websockets'))('ws');

const ZNN = sdk.ZNN_ZTS.toString(), QSR = sdk.QSR_ZTS.toString(), SEND = 2;
const START = { [ZNN]: '100000000000', [QSR]: '100000000000' }; // 1000 of each
const DIGEST_BYTES = 32;

/**
 * Starts a Zenon network that exists only on this computer, for tests and for practice. Its node checks each
 * block like a real one and includes it in the next momentum, which comes after `momentumSeconds`. The settings name the oldest public testnet, which is
 * gone, so no block from here is good for any other network.
 *
 * `saved` is the `state()` of an earlier network, which goes on with its wallet and all payments. `onPayment` hears
 * of each payment in a momentum. A network without `port` takes a free one.
 */
export async function startPracticeNetwork({ port = 0, momentumSeconds = 1, saved, onPayment = () => {} } = {}) {
  const mnemonic = saved?.mnemonic ?? ZenonTestWallet.createMnemonic();
  const [buyer, seller] = [0, 1].map(accountIndex => new ZenonTestWallet({ mnemonic, accountIndex }).address);
  const chain = createChain({
    zenonChain, payee: seller, asset: ZNN, dynamicPlasma: true, empty: true, ticks: true, accounts: { [buyer]: START }, saved: saved?.chain,
  });
  const server = new WebSocketServer({ host: '127.0.0.1', port });
  await new Promise((resolve, reject) => { server.once('error', reject).once('listening', resolve); });
  server.on('connection', socket => {
    const send = text => socket.send(text, () => {});
    socket.on('error', () => {}).on('message', message => {
      try {
        const [answer, next] = chain.reply(message, send);
        send(answer);
        next?.();
      } catch { socket.terminate(); } // Nobody can read this message.
    });
  });
  const show = ({ hash, address, toAddress, amount, tokenStandard }) => ({ transaction: hash, payer: address, payTo: toAddress, amount, asset: tokenStandard });
  // The digest of its offer makes a transfer a payment.
  const isPayment = ({ blockType, data }) => blockType === SEND && Buffer.from(data, 'base64').length === DIGEST_BYTES;
  chain.follow(undefined, blocks => { for (const block of blocks.filter(isPayment)) onPayment(show(block)); });
  const clock = setInterval(() => chain.advance(1), momentumSeconds * 1_000);

  return {
    settings: {
      PAYMENT_MODE: 'zenon',
      ZENON_CHAIN_PROFILE_NAME: OPERATOR_TRUSTED_PUBLIC_TESTNET_PROFILE_NAME,
      ZENON_OPERATOR_TRUST_ACK: OPERATOR_TRUST_ACKNOWLEDGEMENT,
      ZENON_LIVE_ACK: TESTNET_LIVE_ACKNOWLEDGEMENT,
      ZENON_RPC_URL: `ws://127.0.0.1:${server.address().port}/`,
      ZENON_MNEMONIC: mnemonic,
      ZENON_PAY_TO: seller,
    },
    tls: createLocalCertificate(),
    /** Each payment that a momentum has, the oldest first. */
    payments: () => chain.published.filter(block => isPayment(block) && chain.isIncluded(block)).map(show),
    /** Sends coins to another wallet, as the faucet does. It has to receive them. */
    give(address, amount, asset = ZNN) { chain.give(sdk.Address.parse(address).toString(), String(BigInt(amount)), asset); },
    state: () => ({ mnemonic, chain: chain.state() }),
    async stop() {
      clearInterval(clock);
      for (const socket of server.clients) socket.terminate();
      await new Promise(resolve => { server.close(resolve); });
    },
  };
}
