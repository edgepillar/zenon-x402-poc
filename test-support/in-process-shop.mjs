// A wallet, a facilitator and a synthetic node for tests that need no other program.
import { join } from 'node:path';

import { createZenonFacilitator } from '../src/zenon-facilitator.js';
import { openZenonWallet } from '../src/zenon-wallet.js';
import { publicTestnetSettings } from '../src/zenon/public-testnet-settings.js';
import { asset, createLab, mnemonic, network } from './command-lab.mjs';
import { EPOCH, leadTo } from './public-testnet.mjs';
import { PAYEE } from './workspace.mjs';

const { chainProfile: zenonChain } = EPOCH;
export const accepted = {
  scheme: 'exact', network, asset, amount: '1', payTo: PAYEE, maxTimeoutSeconds: 60,
  extra: { paymentFlow: 'upfront', poc: true, settlement: 'account-block', zenonChain },
};
/** The offer for one resource. */
export const offerFor = (name = '') => ({ x402Version: 2, resource: { url: `https://shop.example/${name}` }, accepts: [accepted] });

/** `day` is what the wallet may spend in a day. `settings` come on top of the ones of the lab. */
export async function openShop(t, { day = '3', settings } = {}) {
  const lab = await createLab(t, { isPublic: true }), folder = join(lab.directory, 'facilitator');
  leadTo(lab.node.rpcUrl);
  lab.settings = { ...publicTestnetSettings({}), ...settings };
  const facilitator = createZenonFacilitator({ environment: lab.settings, folder });
  /** Each folder is another program with the same wallet. */
  const openWallet = (name = 'payments') => openZenonWallet({
    limits: { [asset]: { day } }, environment: { ...lab.settings, ZENON_MNEMONIC: mnemonic }, folder: join(lab.directory, name),
  });
  const wallet = openWallet();
  return {
    ...lab, folder, wallet, openWallet,
    pay: name => wallet.createPaymentPayload(offerFor(name)),
    verify: payment => facilitator.verify(payment, payment.accepted),
    settle: payment => facilitator.settle(payment, payment.accepted),
  };
}
