// A wallet, a facilitator and a synthetic node for tests that need no other program.
import { join } from 'node:path';

import { createZenonFacilitator } from '../src/zenon-facilitator.js';
import { openZenonWallet } from '../src/zenon-wallet.js';
import { OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE as zenonChain } from '../src/zenon/operator-trusted-testnet-profile.js';
import { asset, createLab, mnemonic, network } from './command-lab.mjs';
import { PAYEE } from './workspace.mjs';

export const accepted = {
  scheme: 'exact', network, asset, amount: '1', payTo: PAYEE, maxTimeoutSeconds: 60,
  extra: { paymentFlow: 'upfront', poc: true, settlement: 'account-block', zenonChain },
};
/** The offer for one resource. */
export const offerFor = (name = '') => ({ x402Version: 2, resource: { url: `https://shop.example/${name}` }, accepts: [accepted] });

/** `day` is what the wallet may spend in a day. `settings` come on top of the ones of the lab. */
export async function openShop(t, { day = '3', settings } = {}) {
  const lab = await createLab(t), folder = join(lab.directory, 'facilitator');
  Object.assign(lab.settings, settings);
  const facilitator = createZenonFacilitator({ environment: lab.settings, folder });
  /** Each folder is another program with the same wallet. */
  const openWallet = (name = 'payments') => openZenonWallet({
    limits: { [asset]: { day } }, environment: { ...lab.settings, ZENON_MNEMONIC: mnemonic }, folder: join(lab.directory, name),
  });
  const wallet = openWallet();
  return {
    ...lab, folder, wallet, openWallet,
    pay: name => wallet.createPaymentPayload(offerFor(name)),
    verify: payment => facilitator.verify(payment, accepted),
    settle: payment => facilitator.settle(payment, accepted),
  };
}
