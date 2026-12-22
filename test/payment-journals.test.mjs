import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { sha256Hex } from '../src/canonical.js';
import { PaymentJournals } from '../src/payment-journals.js';

const requirement = {
  scheme: 'exact', network: 'zenon:testnet', amount: '1', asset: 'zts1znnxxxxxxxxxxxxx9z4ulx',
  payTo: 'z1qpn8lst2e79eqzmezm3qsqlt0e0vxs0m962w6g', maxTimeoutSeconds: 60,
  extra: {
    paymentFlow: 'upfront', poc: true, settlement: 'account-block',
    zenonChain: { version: 1, chainIdentifier: '73404', genesisMomentumHash: 'e'.repeat(64) },
  },
};

/** The validated input for one payment. Only its transaction hash differs from the others. */
function validated(transactionHash) {
  const resourceIdentity = { url: 'https://seller.example/paid' }, payer = 'z1qpqc8a473rn25e7fn9qs7eswkdl240d4c742ql';
  const { zenonChain: chainProfile } = requirement.extra;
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

test('each payment has its own journal and is used once, also after a restart', async t => {
  const root = mkdtempSync(join(tmpdir(), 'payment-journals-')), directory = join(root, 'facilitator');
  t.after(() => rmSync(root, { recursive: true }));
  const open = () => new PaymentJournals({ directory, allowedRoot: root }), journals = open();
  const first = validated('a1'.repeat(32)), second = validated('a2'.repeat(32));

  // A question about an unknown payment creates no file.
  assert.equal(await journals.findByTransactionHash(first.transactionHash), null);
  assert.equal(await journals.findTombstoneByTransactionHash(first.transactionHash), null);
  assert.equal(await journals.get(first.authorizationKey, first.transactionHash), null);
  assert.deepEqual(readdirSync(root), []);

  for (const input of [first, second]) await journals.putValidated(input);
  assert.deepEqual(readdirSync(directory).map(prefix => readdirSync(join(directory, prefix))), [[first.transactionHash], [second.transactionHash]]);
  const evidence = {
    observedAt: '2026-12-22T00:00:00.000Z',
    confirmationDetail: { numConfirmations: 1, momentumHeight: 10, momentumHash: 'd'.repeat(64), momentumTimestamp: 10 },
  };
  const { authorizationKey: key, transactionHash: hash } = first;
  await journals.updateEvidence(key, hash, 'MOMENTUM_INCLUDED', evidence);
  assert.equal((await journals.markDeliveryPending(key, hash, requirement)).deliveryClaimed, true);

  const later = open();
  assert.equal((await later.markDeliveryPending(key, hash, requirement)).deliveryClaimed, false);
  assert.equal((await later.putValidated(first)).deliveryState, 'DELIVERY_PENDING');
  assert.equal((await later.findByTransactionHash(second.transactionHash)).evidenceState, 'VALIDATED');
  assert.equal((await later.markDelivered(key, hash, { status: 200 })).deliveryState, 'DELIVERED');
  // The journal of one payment says nothing about the others.
  const text = readFileSync(join(directory, 'a1', hash, 'settlement-journal.json'), 'utf8');
  assert.equal(text.includes(second.transactionHash), false);
});

test('only a transaction hash selects a journal', async () => {
  const journals = new PaymentJournals({ directory: '/nowhere', allowedRoot: '/' });
  for (const hash of ['..', '../'.repeat(21) + '.', 'A1'.repeat(32), '', undefined]) {
    await assert.rejects(journals.findByTransactionHash(hash), { code: 'journal_record_invalid' });
  }
  for (const name of ['load', 'list', 'listReconciliationCandidates']) {
    await assert.rejects(journals[name](), { code: 'journal_has_no_list' });
  }
});
