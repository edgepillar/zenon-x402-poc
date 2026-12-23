import { sha256Hex } from '../src/canonical.js';

export const requirement = {
  scheme: 'exact', network: 'zenon:testnet', amount: '1', asset: 'zts1znnxxxxxxxxxxxxx9z4ulx',
  payTo: 'z1qpn8lst2e79eqzmezm3qsqlt0e0vxs0m962w6g', maxTimeoutSeconds: 60,
  extra: {
    paymentFlow: 'upfront', poc: true, settlement: 'account-block',
    zenonChain: { version: 1, chainIdentifier: '73404', genesisMomentumHash: 'e'.repeat(64) },
  },
};

/** What a facilitator puts into its journal for one payment. Only the transaction hash differs from the others. */
export function validated(transactionHash, resourceIdentity = { url: 'https://seller.example/paid' }) {
  const payer = 'z1qpqc8a473rn25e7fn9qs7eswkdl240d4c742ql', { zenonChain: chainProfile } = requirement.extra;
  const intentDigest = sha256Hex({ x402Version: 2, resource: resourceIdentity, accepted: requirement });
  const resourceDigest = sha256Hex(resourceIdentity);
  return {
    authorizationKey: sha256Hex({
      domain: 'zenon-x402-authorization-v1', chainProfile, intentDigest, resourceDigest, transactionHash,
    }),
    transactionHash, chainProfile, intentDigest, resourceIdentity, resourceDigest, payer,
    signedAccountBlock: {
      version: 1, chainIdentifier: 73404, blockType: 2, hash: transactionHash, previousHash: 'b'.repeat(64), height: 2,
      momentumAcknowledged: { hash: 'c'.repeat(64), height: 9 }, address: payer, toAddress: requirement.payTo,
      amount: '1', tokenStandard: requirement.asset, fromBlockHash: '0'.repeat(64),
      data: Buffer.from(intentDigest, 'hex').toString('base64'), fusedPlasma: 0, difficulty: 1, nonce: '0'.repeat(16),
      publicKey: Buffer.alloc(32).toString('base64'), signature: Buffer.alloc(64).toString('base64'),
    },
  };
}

/** What the node says about a payment in a momentum. */
export const included = (numConfirmations = 1, momentumTimestamp = 10) => ({
  observedAt: new Date(momentumTimestamp * 1_000).toISOString(),
  confirmationDetail: { numConfirmations, momentumHeight: 10, momentumHash: 'd'.repeat(64), momentumTimestamp },
});
