import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import * as sdk from 'znn-typescript-sdk';

import { ZenonTestWallet } from '../src/zenon-test-wallet.js';
import {
  OPERATOR_TRUST_ACKNOWLEDGEMENT, OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE as chainProfile,
  OPERATOR_TRUSTED_PUBLIC_TESTNET_PROFILE_NAME, TESTNET_LIVE_ACKNOWLEDGEMENT, selectOperatorTrustedTestnetPolicy,
} from '../src/zenon/operator-trusted-testnet-profile.js';
import { PAYEE, createWorkspace } from '../test-support/workspace.mjs';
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
  assert.throws(() => new ZenonTestWallet({ ...settings, mnemonic: 'no words' }), { message: 'mnemonic_invalid' });
  const wallet = new ZenonTestWallet(settings);
  assert.deepEqual(await wallet.status(), { balance: { ZNN: 0n, QSR: 0n }, waiting: [], hidden: [], fused: 0n });

  node.pause(true);
  await assert.rejects(wallet.status(), { code: 'live_rpc_read_timeout' });
  node.pause(false);
  node.give(wallet.address, '7');
  // Anyone can make another token.
  node.give(wallet.address, '9', sdk.TokenStandard.fromCore(Buffer.alloc(10, 7)).toString());
  const { waiting: [{ hash, from, ...transfer }, ...others] } = await wallet.status();
  assert.match(from, /^z1/);
  assert.deepEqual([transfer, others], [{ amount: 7n, coin: 'ZNN', asset, refundOf: undefined }, []]);
  // The network has the block, but the wallet waits for the momentum.
  node.hold(true);
  let received = false;
  const receiving = wallet.receive(hash).then(() => { received = true; });
  while (node.published.length === 0) await sleep(5, undefined, { signal: t.signal });
  await wallet.status();
  assert.equal(received, false);
  node.hold(false);
  await receiving;
  assert.deepEqual(await wallet.status(), { balance: { ZNN: 7n, QSR: 0n }, waiting: [], hidden: [], fused: 0n });

  // Several blocks build on each other. None of them waits for the momentum of the one before.
  for (const amount of ['1', '2', '3']) node.give(wallet.address, amount);
  node.hold(true);
  const all = wallet.receive(...(await wallet.status()).waiting.map(({ hash: waiting }) => waiting));
  while (node.published.length < 4) await sleep(5, undefined, { signal: t.signal });
  assert.deepEqual(node.published.slice(1).map(({ height, previousHash }) => [height, previousHash]), [
    [2, node.published[0].hash], [3, node.published[1].hash], [4, node.published[2].hash],
  ]);
  node.hold(false);
  await all;
  assert.deepEqual(await wallet.status(), { balance: { ZNN: 13n, QSR: 0n }, waiting: [], hidden: [], fused: 0n });
  await wallet.receive();

  // Somebody sends so many worthless tokens that the node shows nothing else. It lists them by their hashes.
  const worthless = sdk.TokenStandard.fromCore(Buffer.alloc(10, 7)).toString();
  for (let index = 0; index < 120; index += 1) node.give(wallet.address, '1', worthless);
  for (const amount of ['4', '6', '5']) node.give(wallet.address, amount);
  const { waiting, hidden } = await wallet.status();
  assert.deepEqual([waiting.map(({ amount }) => amount), hidden], [[6n, 5n, 4n], []]);
  for (let index = 0; index < 400; index += 1) node.give(wallet.address, '1', worthless);
  const full = await wallet.status();
  assert.equal(full.waiting.length + full.hidden.length, 500);
});
