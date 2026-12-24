// The line to a node can break at any moment, and a node can say nothing at all. The first purchase
// here loses the first answer of the node, the next purchase the second one, and so on.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as sdk from 'znn-typescript-sdk';

import { ZenonTestWallet } from '../src/zenon-test-wallet.js';
import { selectOperatorTrustedExecutionPolicy } from '../src/zenon/operator-trusted-execution-policy-selector.js';
import { createLab } from '../test-support/command-lab.mjs';
import { openShop } from '../test-support/in-process-shop.mjs';

// Nobody waits longer than this for an answer.
const RPC_TIMEOUT = 1_000, settings = { ZENON_RPC_TIMEOUT_MS: String(RPC_TIMEOUT) };
const AGAIN = ['settlement_pending', 'unexpected_settle_error', 'unexpected_verify_error'];
const inEachWay = (t, run) => Promise.all([
  t.test('the connection ends before the question arrives', t => run(t, { arrives: false, closes: true })),
  t.test('the node gets the question and says nothing', t => run(t, { arrives: true, closes: false })),
]);

/** Runs `work` until it has no question left to lose. Returns how often that was. */
async function loseEach(node, way, work) {
  for (let which = 1; ; which += 1) {
    node.lose(which, way);
    await work(which);
    if (node.isWaitingToLose()) return which;
  }
}

test('a purchase succeeds, and it is paid once, whichever answer is lost', { timeout: 600_000, concurrency: true }, t => inEachWay(t, async (t, way) => {
  const { node, wallet, pay, verify, settle } = await openShop(t, { day: '100', settings });
  node.setBalance(1_000n);
  const purchases = await loseEach(node, way, async which => {
    const payment = await pay(String(which));
    let receipt;
    do {
      // Some shops check a payment before they settle it.
      const { isValid, invalidReason } = which % 2 === 0 ? await verify(payment) : { isValid: true };
      receipt = isValid ? await settle(payment) : { success: false, errorReason: invalidReason };
    } while (AGAIN.includes(receipt.errorReason));
    assert.equal(receipt.success, true, receipt.errorReason);
    await wallet.finish(payment, receipt);
  });
  assert(purchases > 25, String(purchases));
  assert.equal(node.published.length, purchases);
}));

test('the test wallet receives and fuses once, whichever answer is lost', { timeout: 600_000, concurrency: true }, t => inEachWay(t, async (t, way) => {
  const { node, settings: network } = await createLab(t, { empty: true }), { policy, chainProfile } = selectOperatorTrustedExecutionPolicy(network);
  const wallet = new ZenonTestWallet({
    mnemonic: ZenonTestWallet.createMnemonic(), policy, chainProfile, rpcUrl: node.rpcUrl, rpcTimeoutMs: RPC_TIMEOUT,
  });
  const qsr = sdk.QSR_ZTS.toString();
  const transfers = await loseEach(node, way, async () => {
    node.give(wallet.address, '100', qsr);
    const { waiting } = await wallet.status();
    await wallet.receive(...waiting.map(({ hash }) => hash));
  });
  assert.equal(node.published.length, transfers);
  assert.equal((await wallet.status()).balance.QSR, BigInt(transfers) * 100n);
  node.lose('ledger.publishRawTransaction', way);
  await wallet.fuse(100n);
  assert.deepEqual([node.isWaitingToLose(), (await wallet.status()).fused], [false, 100n]);
}));
