import assert from 'node:assert/strict';
import test from 'node:test';
import * as sdk from 'znn-typescript-sdk';

import { ZenonTestWallet } from '../src/zenon-test-wallet.js';
import {
  OPERATOR_TRUST_ACKNOWLEDGEMENT, OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE as chainProfile,
  OPERATOR_TRUSTED_PUBLIC_TESTNET_PROFILE_NAME, TESTNET_LIVE_ACKNOWLEDGEMENT, selectOperatorTrustedTestnetPolicy,
} from '../src/zenon/operator-trusted-testnet-profile.js';
import { PAYEE, createWorkspace } from '../test-support/issued-provider-native-fixture.mjs';
import { startNode } from '../test-support/synthetic-zenon-node.mjs';

test('the test wallet receives transfers of its token and gives up on a silent node', { timeout: 60_000 }, async t => {
  const asset = sdk.ZNN_ZTS.toString(), { tls } = createWorkspace(t);
  const node = await startNode(t, tls, { requirement: { asset, amount: '1', payTo: PAYEE, extra: { zenonChain: chainProfile } }, empty: true });
  const settings = {
    mnemonic: ZenonTestWallet.createMnemonic(), chainProfile, rpcUrl: node.rpcUrl, rpcTimeoutMs: 1000,
    policy: selectOperatorTrustedTestnetPolicy(
      OPERATOR_TRUSTED_PUBLIC_TESTNET_PROFILE_NAME, OPERATOR_TRUST_ACKNOWLEDGEMENT, TESTNET_LIVE_ACKNOWLEDGEMENT,
    ),
  };
  const wallet = new ZenonTestWallet(settings);
  assert.deepEqual(await wallet.status(), { balance: 0n, waiting: [] });

  node.pause(true);
  await assert.rejects(wallet.status(), { code: 'live_rpc_read_timeout' });
  node.pause(false);
  node.give(wallet.address, '7');
  const { waiting: [{ hash, amount }] } = await wallet.status();
  assert.equal(amount, 7n);
  assert.deepEqual(await new ZenonTestWallet({ ...settings, token: sdk.QSR_ZTS.toString() }).status(), { balance: 0n, waiting: [] });
  // The network has the block, but the wallet waits for the momentum.
  node.hold(true);
  let received = false;
  const receiving = wallet.receive(hash).then(() => { received = true; });
  while (node.published.length === 0) await new Promise(setImmediate);
  await wallet.status();
  assert.equal(received, false);
  node.hold(false);
  await receiving;
  assert.deepEqual(await wallet.status(), { balance: 7n, waiting: [] });
});
