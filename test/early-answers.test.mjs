// The WebSocket client of the SDK takes an answer only after the system has confirmed that the question was sent.
// A node close by can be faster, as with TLS on Windows. Such an answer must not get lost.
import assert from 'node:assert/strict';
import test from 'node:test';
import { WebSocket } from 'ws';

import { ZenonTestWallet } from '../src/zenon-test-wallet.js';
import { selectOperatorTrustedExecutionPolicy } from '../src/zenon/operator-trusted-execution-policy-selector.js';
import { createLab, mnemonic } from '../test-support/command-lab.mjs';
import { openShop } from '../test-support/in-process-shop.mjs';

/** From now on, each confirmation comes long after the answer. */
function confirmLate(t) {
  const { send } = WebSocket.prototype;
  t.mock.method(WebSocket.prototype, 'send', function (data, options, done = options) {
    const late = typeof done === 'function' ? (...values) => { setTimeout(done, 200, ...values); } : undefined;
    return Reflect.apply(send, this, [data, typeof options === 'function' ? {} : options, late]);
  });
}

test('a wallet takes answers that come before the question counts as sent', { timeout: 30_000 }, async t => {
  const { settings } = await createLab(t), { policy, chainProfile } = selectOperatorTrustedExecutionPolicy(settings);
  confirmLate(t);
  const wallet = new ZenonTestWallet({ mnemonic, policy, chainProfile, rpcUrl: settings.ZENON_RPC_URL, rpcTimeoutMs: 2_000 });
  assert.deepEqual(Object.keys((await wallet.status()).balance), ['ZNN', 'QSR']);
});

test('so do a buyer and a facilitator', { timeout: 60_000 }, async t => {
  const { node, pay, verify, settle } = await openShop(t);
  confirmLate(t);
  const payment = await pay();
  assert.equal((await verify(payment)).isValid, true);
  assert.equal((await settle(payment)).success, true);
  assert.equal(node.published.length, 1);
});
