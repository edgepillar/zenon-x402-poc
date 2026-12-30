// A wallet whose accounts pay at the same time, with one set of limits.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import * as sdk from 'znn-typescript-sdk';

import { COINS } from '../src/amounts.js';
import { startPracticeNetwork } from '../src/practice-network.js';
import { readPurchases } from '../src/purchases.js';
import { keepRefund } from '../src/refunds.js';
import { SeveralAccounts } from '../src/several-accounts.js';
import { createZenonFacilitator } from '../src/zenon-facilitator.js';
import { ZenonTestWallet } from '../src/zenon-test-wallet.js';
import { openZenonWallet } from '../src/zenon-wallet.js';
import { selectOperatorTrustedExecutionPolicy } from '../src/zenon/operator-trusted-execution-policy-selector.js';
import { ROOT, asset, mnemonic } from '../test-support/command-lab.mjs';
import { offerFor, openShop } from '../test-support/in-process-shop.mjs';
import { createWorkspace } from '../test-support/workspace.mjs';

const { ZNN } = COINS, options = { timeout: 60_000 }, addressOf = index => sdk.KeyStore.fromMnemonic(mnemonic).getKeyPair(index).getAddress().toString();
const payerOf = ({ payload: { transaction: { address } } }) => address;

/** The wallet of a program with several accounts. A second call is the program after a restart. */
const openAccounts = ({ directory, settings }, { accounts = 3, ...limit } = {}) => openZenonWallet({
  accounts, limits: { [asset]: limit }, folder: join(directory, 'several'), environment: { ...settings, ZENON_MNEMONIC: mnemonic },
});

test('three accounts pay at the same time, and the fourth payment waits', options, async t => {
  const shop = await openShop(t), { node, settle, directory } = shop, wallet = openAccounts(shop), folder = join(directory, 'several');
  const payments = await Promise.all(['a', 'b', 'c'].map(name => wallet.createPaymentPayload(offerFor(name))));
  assert.deepEqual(payments.map(payerOf).sort(), [0, 1, 2].map(addressOf).sort());
  let fourth;
  const late = wallet.createPaymentPayload(offerFor('d')).then(payment => { fourth = payment; });
  const receipts = await Promise.all(payments.map(settle));
  assert.deepEqual(receipts.map(({ success }) => success), [true, true, true]);
  assert.equal(fourth, undefined);
  for (const [index, payment] of payments.entries()) await wallet.finish(payment, receipts[index]);
  await late;
  await wallet.finish(fourth, await settle(fourth));
  assert.equal(node.published.length, 4);
  // One list has them all, and one file the limits.
  assert.deepEqual(readPurchases(folder).map(({ outcome, url }) => [outcome, url.at(-1)]).sort(), ['a', 'b', 'c', 'd'].map(name => ['paid', name]));
  assert.deepEqual(readdirSync(folder).filter(name => name.startsWith('account-')).sort(), ['account-1', 'account-2']);
  assert.equal(existsSync(join(folder, 'account-1', 'spending.sqlite')), false);
});

test('money that came back frees the address, whichever account has paid', options, async t => {
  const shop = await openShop(t), { settle, directory } = shop, wallet = openAccounts(shop), folder = join(directory, 'several');
  const payments = await Promise.all(['a', 'b', 'c'].map(name => wallet.createPaymentPayload(offerFor(name))));
  // The network has all of them, and the wallet hears of none.
  for (const payment of payments) {
    assert.equal((await settle(payment)).success, true);
    await wallet.finish(payment);
  }
  const dearer = ({ resource }) => ({ ...offerFor(), resource, accepts: [{ ...offerFor().accepts[0], amount: '2' }] });
  for (const payment of payments) {
    await assert.rejects(wallet.createPaymentPayload(dearer(payment)), /^Error: The offer has changed since the payment in /);
    // The command for wallets notes this for all accounts in one place.
    keepRefund(folder, payment.payload.transaction.hash, 'a'.repeat(64));
    assert.equal(await wallet.paidBefore(dearer(payment)), null);
    const next = await wallet.createPaymentPayload(dearer(payment));
    assert.equal(next.accepted.amount, '2');
    await wallet.finish(next, await settle(next));
  }
  assert.deepEqual(readPurchases(folder).map(({ outcome, isOwed, refund }) => [outcome, isOwed, refund !== undefined]).sort(), [...Array(3).fill(['paid', undefined, false]), ...Array(3).fill(['paid', undefined, true])]);
});

test('a payment without an outcome is used again after a restart, whichever account made it', options, async t => {
  const shop = await openShop(t), { node, settle } = shop, wallet = openAccounts(shop);
  const payments = await Promise.all(['a', 'b', 'c'].map(name => wallet.createPaymentPayload(offerFor(name))));
  // The program stops. The next one asks for the same things, in another order.
  wallet.close();
  const next = openAccounts(shop), again = await Promise.all(['c', 'a', 'b'].map(name => next.createPaymentPayload(offerFor(name))));
  assert.deepEqual(again, [payments[2], payments[0], payments[1]]);
  // The reply to one of them gets lost.
  for (const payment of again) await next.finish(payment, await settle(payment));
  assert.equal(next.unfinished(again[0]), null);
  next.reopen(again[0]);
  assert.deepEqual(await next.createPaymentPayload(offerFor('c')), payments[2]);
  await next.finish(payments[2], { success: true });
  // After another restart, only the account that has paid for it knows the payment.
  const last = openAccounts(shop);
  assert.deepEqual([last.reopenLast('https://shop.example/nothing'), last.reopenLast('https://shop.example/b')], [undefined, payments[1]]);
  assert.deepEqual(await last.createPaymentPayload(offerFor('b')), payments[1]);
  assert.equal(node.published.length, 3);
});

test('another account pays if the one with an old payment for the address has no coins for a new one', async () => {
  // Each account has a payment that is good for nothing any more, for example after a reset of the network. Only the last account has coins again.
  const asked = [], accountOf = (index, { isWaiting = false, isRich = false }) => ({
    isWaiting: () => isWaiting, isBusy: () => false,
    async createPaymentPayload() {
      asked.push(index);
      if (!isRich) throw Object.assign(new Error('Too few coins'), { code: 'insufficient_payer_balance' });
      return { payload: { transaction: { address: addressOf(index) } } };
    },
  });
  const walletOf = (...accounts) => new SeveralAccounts(accounts.map((account, index) => accountOf(index, account)));
  assert.equal(payerOf(await walletOf({}, { isWaiting: true }, { isRich: true }).createPaymentPayload(offerFor())), addressOf(2));
  assert.deepEqual(asked.splice(0), [1, 0, 2]);
  await assert.rejects(walletOf({}, { isWaiting: true }, {}).createPaymentPayload(offerFor()), { code: 'insufficient_payer_balance' });
  assert.deepEqual(asked, [1, 0, 2]);
});

test('the next payment takes the place of a refused one', options, async t => {
  const shop = await openShop(t), { node, settle } = shop, wallet = openAccounts(shop);
  const [first, refused] = await Promise.all(['a', 'b'].map(name => wallet.createPaymentPayload(offerFor(name))));
  await wallet.finish(refused, { success: false, errorReason: 'invalid_payload' });
  await wallet.finish(first, await settle(first));
  // Every account is free. Its seller could still send the refused payment to the network.
  const next = await wallet.createPaymentPayload(offerFor('c'));
  assert.equal(payerOf(next), payerOf(refused));
  assert.equal((await settle(next)).success, true);
  assert.equal((await settle(refused)).success, false);
  await wallet.finish(next, { success: true });
  assert.equal(payerOf(await wallet.createPaymentPayload(offerFor('d'))), addressOf(0));
  assert.equal(node.published.length, 2);
});

test('the accounts share the limit of the day', options, async t => {
  const shop = await openShop(t), wallet = openAccounts(shop, { day: '2' });
  const outcomes = await Promise.allSettled(['a', 'b', 'c'].map(name => wallet.createPaymentPayload(offerFor(name))));
  assert.deepEqual(outcomes.map(({ reason }) => reason?.code).sort(), ['spending_limit', undefined, undefined]);
  for (const accounts of [0, 51, 1.5, '3']) assert.throws(() => openAccounts(shop, { accounts }), { message: 'A wallet can pay with 1 to 50 accounts' });
});

test('a command shares the coins, and an account without any is left out', { timeout: 120_000 }, async t => {
  const network = await startPracticeNetwork({ momentumSeconds: 0.5 }), { directory } = createWorkspace(t);
  t.after(() => network.stop());
  const { ZENON_MNEMONIC: words, ZENON_PAY_TO: payTo } = network.settings, own = [0, 1, 2, 3].map(index => sdk.KeyStore.fromMnemonic(words).getKeyPair(index).getAddress().toString());
  // The network runs in this process, so this one must not stand still. A failure has the same two texts.
  const share = (...args) => promisify(execFile)(process.execPath, ['--no-warnings', join(ROOT, 'examples', 'wallet.mjs'), 'share', ...args], {
    cwd: directory, env: { PATH: process.env.PATH, ...network.settings },
  }).catch(error => error);
  for (const args of [[], ['3'], ['1', '1'], ['51', '1'], ['3', '0'], ['3', '0.000000001'], ['3', '-1'], ['3', '1', '1']]) {
    assert.match((await share(...args)).stderr, /^Stopped: Usage: /, args.join(' '));
  }
  // Somebody stops the command after its first transfer, and starts it again before the network has that one. Everybody still gets the coins once.
  const slow = await startPracticeNetwork({ momentumSeconds: 3 });
  t.after(() => slow.stop());
  const { policy, chainProfile: chain } = selectOperatorTrustedExecutionPolicy(slow.settings), start = () => spawn(
    process.execPath, ['--no-warnings', join(ROOT, 'examples', 'wallet.mjs'), 'share', '3', '0.01'], { cwd: directory, env: { PATH: process.env.PATH, ...slow.settings }, stdio: 'ignore' },
  );
  const accountOf = accountIndex => new ZenonTestWallet({ mnemonic: slow.settings.ZENON_MNEMONIC, accountIndex, policy, chainProfile: chain, rpcUrl: slow.settings.ZENON_RPC_URL });
  const stopped = start(), end = once(stopped, 'exit');
  // An account without a block has no newest one.
  await accountOf(1).untilIncluded();
  while ((await accountOf(0).status()).balance.ZNN === 100_000_000_000n) await sleep(20, undefined, { signal: t.signal });
  stopped.kill('SIGKILL');
  await end;
  assert.deepEqual(await once(start(), 'exit'), [0, null]);
  assert.deepEqual(await Promise.all([1, 2].map(async index => (await accountOf(index).status()).balance.ZNN)), [1_000_000n, 1_000_000n]);

  assert.match((await share('3', '600')).stderr, new RegExp(`^Stopped: ${own[0]} has only 1000 ZNN and needs 1200 ZNN`));
  const lines = ({ stdout, stderr }) => {
    assert.equal(stderr, '');
    return stdout.trim().split('\n');
  };
  const balances = [`${own[0]}  999.98 ZNN`, `${own[1]}  0.01 ZNN`, `${own[2]}  0.01 ZNN`], advice = 'These 3 accounts can pay at the same time, with ZENON_ACCOUNTS=3 in the settings of your program';
  assert.deepEqual(lines(await share('3', '0.01')), ['Sending 0.01 ZNN to 2 of your own accounts. This can take a minute', ...balances, advice]);
  // Everybody has enough now.
  assert.deepEqual(lines(await share('3', '0.01')), [...balances, advice]);

  // The fourth account has no coins. Whoever gets a payment first, all four are paid by the other three.
  const wallet = openZenonWallet({ limits: { [ZNN]: {} }, environment: { ...network.settings, ZENON_ACCOUNTS: '4' }, folder: join(directory, '.runtime', 'payments') });
  const facilitator = createZenonFacilitator({ environment: network.settings, folder: join(directory, 'facilitator') });
  const { chainProfile } = selectOperatorTrustedExecutionPolicy(network.settings), [offer] = offerFor().accepts;
  const accepts = [{ ...offer, payTo, extra: { ...offer.extra, zenonChain: { ...chainProfile } } }];
  const transactions = new Map(), payers = await Promise.all(['a', 'b', 'c', 'd'].map(async name => {
    const payment = await wallet.createPaymentPayload({ ...offerFor(name), accepts }), receipt = await facilitator.settle(payment, payment.accepted);
    assert.equal(receipt.success, true, receipt.errorMessage);
    await wallet.finish(payment, receipt);
    transactions.set(payerOf(payment), receipt.transaction);
    return payerOf(payment);
  }));
  assert.deepEqual([...new Set(payers)].sort(), own.slice(0, 3).toSorted());

  // The shop, which is the second account here, gives back what the third one has paid. The command also looks there, and so does "share".
  const command = async (env, ...args) => lines(await promisify(execFile)(process.execPath, ['--no-warnings', join(ROOT, 'examples', 'wallet.mjs'), ...args], {
    cwd: directory, env: { PATH: process.env.PATH, ...network.settings, ...env },
  }).catch(error => error));
  await command({ ZENON_ACCOUNT_INDEX: '1' });
  await command({ ZENON_ACCOUNT_INDEX: '1' }, 'refund', transactions.get(own[2]));
  assert.match((await command({}, 'purchases')).at(-1), /^Paid: [\d.]+ ZNN$/);
  const shown = await command({ ZENON_ACCOUNTS: '3' }), others = shown.slice(shown.indexOf('The other accounts that pay:') + 1);
  assert.deepEqual([others[0].split(' ')[0], others[1].startsWith('Receiving '), / came back for https:/.test(others[2]), others[3].split(' ')[0]], [own[1], true, true, own[2]], shown.join('\n'));
  assert.match((await command({}, 'purchases')).at(-1), /^Paid: .* ZNN came back$/);
});
