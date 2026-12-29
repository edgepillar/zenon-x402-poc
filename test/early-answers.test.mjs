// The WebSocket client of the SDK takes an answer only after the system has confirmed that the question was sent.
// A node close by can be faster, as with TLS on Windows. Such an answer must not get lost.
// It also writes four lines about every connection to the output of the program.
import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';

import { explainFailure } from '../src/explain-failure.js';
import { ZenonTestWallet } from '../src/zenon-test-wallet.js';
import { selectOperatorTrustedExecutionPolicy } from '../src/zenon/operator-trusted-execution-policy-selector.js';
import { createLab, mnemonic } from '../test-support/command-lab.mjs';
import { openShop } from '../test-support/in-process-shop.mjs';
import { freePort } from '../test-support/workspace.mjs';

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

test('the output belongs to the program, whatever the SDK has to say about its connections', { timeout: 60_000 }, async t => {
  const { pay, verify, settle, wallet, settings } = await openShop(t), lines = [], log = t.mock.method(console, 'log', (...line) => { lines.push(line.join(' ')); });
  const own = console.log, payment = await pay();
  console.log('the program itself');
  assert.equal((await verify(payment)).isValid, true);
  const receipt = await settle(payment);
  assert.equal(receipt.success, true);
  await wallet.finish(payment, receipt);
  // The SDK writes its last line a moment after a connection has closed.
  await sleep(500);
  assert.deepEqual([lines, console.log === own], [['the program itself'], true]);
  // The same if nothing answers.
  const { policy, chainProfile } = selectOperatorTrustedExecutionPolicy(settings), away = `ws://127.0.0.1:${await freePort()}`;
  await assert.rejects(new ZenonTestWallet({ mnemonic, policy, chainProfile, rpcUrl: away, rpcTimeoutMs: 2_000 }).status(), error => explainFailure(error).startsWith('The Zenon node did not answer'));
  await sleep(500);
  assert.deepEqual([lines.length, console.log === own], [1, true]);
  log.mock.restore();
});
