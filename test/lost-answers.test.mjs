// The line to a node can break at any moment, and a node can say nothing at all. The first purchase
// here loses the first answer of the node, the next purchase the second one, and so on.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as sdk from 'znn-typescript-sdk';

import { ZenonTestWallet } from '../src/zenon-test-wallet.js';
import { selectOperatorTrustedExecutionPolicy } from '../src/zenon/operator-trusted-execution-policy-selector.js';
import { createLab, mnemonic } from '../test-support/command-lab.mjs';
import { openShop } from '../test-support/in-process-shop.mjs';
import { withOwnNode } from '../test-support/public-testnet.mjs';
import { freePort } from '../test-support/workspace.mjs';

// Nobody waits longer than this for an answer.
const RPC_TIMEOUT = 1_000, settings = { ZENON_RPC_TIMEOUT_MS: String(RPC_TIMEOUT) };
const AGAIN = ['settlement_pending', 'unexpected_settle_error', 'unexpected_verify_error'];
const WAYS = [
  ['the connection ends before the question arrives', { arrives: false, closes: true }],
  ['the node gets the question and says nothing', { arrives: true, closes: false }],
];
const options = { timeout: 600_000, concurrency: true };

/** Runs `work` until it has no question left to lose. Returns how often that was. */
async function loseEach(node, way, work) {
  for (let which = 1; ; which += 1) {
    node.lose(which, way);
    await work(which);
    if (node.isWaitingToLose()) return which;
  }
}

test('a purchase succeeds, and it is paid once, whichever answer is lost', options, t => Promise.all(WAYS.flatMap(([name, way]) => (
  [false, true].map(checksFirst => t.test(`${name}${checksFirst ? ', and the shop checks before it settles' : ''}`, withOwnNode(async t => {
    const { node, wallet, pay, verify, settle } = await openShop(t, { day: '100', settings });
    node.setBalance(1_000n);
    const problems = new Set();
    const purchases = await loseEach(node, way, async which => {
      const payment = await pay(String(which));
      let receipt;
      do {
        const { isValid, invalidReason } = checksFirst ? await verify(payment) : { isValid: true };
        receipt = isValid ? await settle(payment) : { success: false, errorReason: invalidReason };
        problems.add(receipt.errorReason);
      } while (AGAIN.includes(receipt.errorReason));
      assert.equal(receipt.success, true, receipt.errorReason);
      await wallet.finish(payment, receipt);
    });
    assert.equal(node.published.length, purchases);
    // The losses came before, during and after the publication.
    assert.deepEqual(problems, new Set([...checksFirst ? ['unexpected_verify_error'] : [], 'unexpected_settle_error', 'settlement_pending', undefined]));
  })))
))));

test('the test wallet receives and fuses once, whichever answer is lost', options, t => Promise.all(WAYS.map(([name, way]) => t.test(name, async t => {
  const { node, settings: network } = await createLab(t, { empty: true }), { policy, chainProfile } = selectOperatorTrustedExecutionPolicy(network);
  const wallet = new ZenonTestWallet({
    mnemonic: ZenonTestWallet.createMnemonic(), policy, chainProfile, rpcUrl: node.rpcUrl, rpcTimeoutMs: RPC_TIMEOUT,
  });
  const qsr = sdk.QSR_ZTS.toString(), amount = 1_000_000_000n; // The network fuses 10 QSR or more.
  const transfers = await loseEach(node, way, async () => {
    node.give(wallet.address, String(amount), qsr);
    const { waiting } = await wallet.status();
    await wallet.receive(...waiting.map(({ hash }) => hash));
  });
  assert.equal(node.published.length, transfers);
  assert.equal((await wallet.status()).balance.QSR, BigInt(transfers) * amount);
  node.lose('ledger.publishRawTransaction', way);
  await wallet.fuse(amount);
  assert.deepEqual([node.isWaitingToLose(), (await wallet.status()).fused], [false, amount]);
}))));

test('the simple server sends a payment again that got lost before the network', { timeout: 90_000 }, async t => {
  const { node, certPath, server, start } = await createLab(t), PORT = String(await freePort());
  await start('src/server-cli.js', [], { PORT, ...server }).ready('Zenon resource server listening.');
  node.lose('ledger.publishRawTransaction', { arrives: false, closes: true });
  const buyer = start('src/buyer-cli.js', [`https://127.0.0.1:${PORT}/paid`], { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: certPath });
  assert((await buyer.output()).includes('HTTP status: 200'));
  assert.deepEqual([node.isWaitingToLose(), node.published.length], [false, 1]);
});

test('a wallet notices at once that its connection has ended', { timeout: 40_000 }, async t => {
  const { node, pay } = await openShop(t, { settings: { ZENON_RPC_TIMEOUT_MS: '60000' } });
  node.lose(1, { arrives: true, closes: true });
  await pay();
  assert.equal(node.connections(), 2);
});
