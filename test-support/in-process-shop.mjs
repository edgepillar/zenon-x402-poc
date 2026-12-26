// A wallet, a facilitator and a synthetic node for tests that need no other program.
import { join } from 'node:path';

import { createZenonFacilitator } from '../src/zenon-facilitator.js';
import { openZenonWallet } from '../src/zenon-wallet.js';
import { publicTestnetSettings } from '../src/zenon/public-testnet-settings.js';
import { asset, createLab, mnemonic, network } from './command-lab.mjs';
import { EPOCH, leadTo } from './public-testnet.mjs';
import { PAYEE } from './workspace.mjs';

const priceOn = ({ chainProfile: zenonChain }) => ({
  scheme: 'exact', network, asset, amount: '1', payTo: PAYEE, maxTimeoutSeconds: 60,
  extra: { paymentFlow: 'upfront', poc: true, settlement: 'account-block', zenonChain },
});
export const accepted = priceOn(EPOCH);
/** The offer for one resource. */
export const offerFor = (name = '', epoch = EPOCH) => (
  { x402Version: 2, resource: { url: `https://shop.example/${name}` }, accepts: [priceOn(epoch)] }
);

/**
 * `day` is what the wallet may spend in a day. `settings` come on top of the ones of the lab. `epoch` is
 * the network, and `directory` has the files of the wallet and the shop, for example from another network.
 */
export async function openShop(t, { day = '3', settings, epoch = EPOCH, directory } = {}) {
  const lab = await createLab(t, { isPublic: true, zenonChain: epoch.chainProfile });
  lab.directory = directory ?? lab.directory;
  const folder = join(lab.directory, 'facilitator');
  leadTo(lab.node.rpcUrl);
  lab.settings = {
    ...publicTestnetSettings({}), ZENON_CHAIN_PROFILE_NAME: epoch.profileName, ZENON_DYNAMIC_PLASMA_EPOCH_EVENT_ID: epoch.eventId, ...settings,
  };
  const facilitator = createZenonFacilitator({ environment: lab.settings, folder });
  /** Each folder is another program with the same wallet. */
  const openWallet = (name = 'payments') => openZenonWallet({
    limits: { [asset]: { day } }, environment: { ...lab.settings, ZENON_MNEMONIC: mnemonic }, folder: join(lab.directory, name),
  });
  const wallet = openWallet();
  return {
    ...lab, folder, wallet, openWallet,
    pay: name => wallet.createPaymentPayload(offerFor(name, epoch)),
    verify: payment => facilitator.verify(payment, payment.accepted),
    settle: payment => facilitator.settle(payment, payment.accepted),
  };
}
