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

const asset = sdk.ZNN_ZTS.toString();

async function openNode(t) {
  const node = await startNode(t, createWorkspace(t).tls, { requirement: { asset, amount: '1', payTo: PAYEE, extra: { zenonChain: chainProfile } }, empty: true });
  const settings = {
    mnemonic: ZenonTestWallet.createMnemonic(), chainProfile, rpcUrl: node.rpcUrl, rpcTimeoutMs: 1000,
    policy: selectOperatorTrustedTestnetPolicy(
      OPERATOR_TRUSTED_PUBLIC_TESTNET_PROFILE_NAME, OPERATOR_TRUST_ACKNOWLEDGEMENT, TESTNET_LIVE_ACKNOWLEDGEMENT,
    ),
  };
  return { node, settings };
}

test('the test wallet receives transfers of its token and gives up on a silent node', { timeout: 60_000 }, async t => {
  const { node, settings } = await openNode(t);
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

test('many blocks share a connection, and none is lost or sent twice if it ends', { timeout: 120_000 }, async t => {
  // Each of the two needs two blocks for two transfers.
  const play = async (way, arrives) => {
    const { node, settings } = await openNode(t), wallet = new ZenonTestWallet(settings), other = new ZenonTestWallet({ ...settings, accountIndex: 1 });
    const give = (...amounts) => { for (const amount of amounts) node.give(wallet.address, amount); };
    const receive = async () => wallet.receive(...(await wallet.status()).waiting.map(({ hash }) => hash));
    give('1000', '1', '1');
    await receive();
    let balance = 1002n, sent = 0n;
    const turn = async () => {
      if (way === 'send') {
        await wallet.send(1n, other.address, other.address);
        sent += 2n;
        balance -= 2n;
      } else {
        await receive();
        balance += 3n;
      }
    };
    const prepare = () => { if (way === 'receive') give('1', '2'); };
    prepare();
    const before = node.connections();
    await turn();
    // To receive, it first asks what waits.
    assert.equal(node.connections() - before, way === 'send' ? 1 : 2);
    const questions = node.rounds().at(-1).flat().length, first = node.rounds().at(-2).flat().length;

    // The connection ends at each of the questions once, and the node has heard it or not.
    for (let which = 1; which <= questions; which += 1) {
      const place = `${way}, question ${which}, ${arrives}`, count = node.published.length;
      prepare();
      node.lose(way === 'send' ? which : first + which, { arrives, closes: true });
      await turn();
      assert.equal(node.isWaitingToLose(), false, place);
      assert.deepEqual([node.published.length - count, (await wallet.status()).balance.ZNN], [2, balance], place);
    }
    assert.deepEqual(node.published.map(({ height }) => height), node.published.map((_, index) => index + 1));
    assert.equal((await other.status()).waiting.reduce((sum, { amount }) => sum + amount, 0n), sent);
    return { node, wallet, give, receive, balance };
  };
  const [{ node, wallet, give, receive, balance }] = await Promise.all(['receive', 'send'].flatMap(way => [play(way, true), play(way, false)]));

  // A node that does not answer any more ends it. The transfers that are left can come later.
  give('5', '5', '5');
  const { length } = node.published;
  node.lose('ledger.publishRawTransaction', { arrives: true, closes: true, when: () => { node.pause(true); return true; } });
  await assert.rejects(receive(), { code: 'live_rpc_read_timeout' });
  node.pause(false);
  assert.equal(node.published.length, length + 1);
  await receive();
  assert.deepEqual([node.published.length, (await wallet.status()).balance.ZNN], [length + 3, balance + 15n]);
});
