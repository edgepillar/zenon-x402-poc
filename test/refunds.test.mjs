// A shop sends a payment back with the command of the page for sellers. The lists of the shop and of the buyer show it.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import * as sdk from 'znn-typescript-sdk';

import { COINS } from '../src/amounts.js';
import { startPracticeNetwork } from '../src/practice-network.js';
import { ZenonTestWallet } from '../src/zenon-test-wallet.js';
import { createZenonFacilitator } from '../src/zenon-facilitator.js';
import { openZenonWallet } from '../src/zenon-wallet.js';
import { selectOperatorTrustedExecutionPolicy } from '../src/zenon/operator-trusted-execution-policy-selector.js';
import { ROOT } from '../test-support/command-lab.mjs';
import { offerFor } from '../test-support/in-process-shop.mjs';
import { createWorkspace } from '../test-support/workspace.mjs';

const { ZNN } = COINS;

test('a payment goes back to its buyer once', { timeout: 120_000 }, async t => {
  const network = await startPracticeNetwork({ momentumSeconds: 0.5 }), { directory } = createWorkspace(t), { settings } = network;
  t.after(() => network.stop());
  const { policy, chainProfile } = selectOperatorTrustedExecutionPolicy(settings), rpcUrl = settings.ZENON_RPC_URL;
  // The buyer is somebody else. The second account of the wallet sells.
  const mnemonic = ZenonTestWallet.createMnemonic(), buyer = new ZenonTestWallet({ mnemonic, policy, chainProfile, rpcUrl });
  const seller = new ZenonTestWallet({ mnemonic: settings.ZENON_MNEMONIC, accountIndex: 1, policy, chainProfile, rpcUrl });
  const receive = async wallet => wallet.receive(...(await wallet.status()).waiting.map(({ hash }) => hash));
  network.give(buyer.address, '1000');
  await receive(buyer);

  const wallet = openZenonWallet({ limits: { [ZNN]: {} }, environment: { ...settings, ZENON_MNEMONIC: mnemonic }, folder: join(directory, 'buyer', '.runtime', 'payments') });
  const facilitator = createZenonFacilitator({ environment: settings, folder: join(directory, 'shop', '.runtime', 'facilitator') }), [offer] = offerFor().accepts;
  const buy = async name => {
    const accepts = [{ ...offer, amount: '100', payTo: seller.address, extra: { ...offer.extra, zenonChain: { ...chainProfile } } }];
    const payment = await wallet.createPaymentPayload({ ...offerFor(name), accepts }), receipt = await facilitator.settle(payment, payment.accepted);
    assert.equal(receipt.success, true, receipt.errorMessage);
    await wallet.finish(payment, receipt);
    return receipt.transaction;
  };
  const payment = await buy('a'), another = await buy('b');
  // The network runs in this process, so this one must not stand still. A failure has the same two texts.
  // It also needs the same time zone, because the list of sales has days.
  const { PATH, TZ } = process.env, run = async (folder, script, args = [], env = {}) => {
    const { stdout, stderr } = await promisify(execFile)(process.execPath, ['--no-warnings', join(ROOT, 'examples', script), ...args], {
      cwd: join(directory, folder), env: { PATH, ...TZ === undefined ? {} : { TZ }, ...settings, ZENON_ACCOUNT_INDEX: '1', ...env },
    }).catch(error => error);
    return stderr + stdout;
  };
  const refund = (transaction, env) => run('shop', 'wallet.mjs', ['refund', ...transaction ? [transaction] : []], env);
  assert.match(await refund(), /^Stopped: Usage: /);
  assert.match(await refund('0283ee71'), /^Stopped: Usage: /);
  assert.match(await refund('ab'.repeat(32)), /^Stopped: The network does not have this transaction/);
  assert.match(await refund(payment, { ZENON_ACCOUNT_INDEX: '0' }), /^Stopped: This transaction pays nothing to z1/);
  assert.match(await refund(payment), /^Stopped: The account has only 0 ZNN\. Receive the money of your shop first/);
  await receive(seller);

  const link = 'https://explorer.testnet.zenon.info/transaction/', [sending, sent] = (await refund(payment)).trim().split('\n');
  assert.equal(sending, `Sending 0.000001 ZNN back to ${buyer.address}. This can take a minute`);
  assert.equal(await refund(payment), `This payment went back already. Nothing was sent\n${sent}\n`);
  const { balance: { ZNN: left } } = await seller.status(), { waiting } = await buyer.status();
  assert.deepEqual([left, waiting.map(({ hash, amount }) => [link + hash, amount])], [100n, [[sent, 100n]]]);
  const day = new Date().toLocaleDateString('sv');
  assert.match(await run('shop', 'sales.mjs'), /\nSum: 0\.000002 ZNN from 2 payments of 1 buyer, 0\.000001 ZNN went back\n$/);
  assert.equal((await run('shop', 'sales.mjs', [day])).includes(`  Went back: ${sent}\n`), true);
  // Somebody else says that a transfer is a refund for the other payment. It has the price, but does not come from the shop.
  const { send } = sdk.AccountBlockTemplate, liar = t.mock.method(sdk.AccountBlockTemplate, 'send', (...transfer) => (
    Object.assign(send(...transfer), { data: Buffer.from(`Refund of ${another}`) })
  ));
  await new ZenonTestWallet({ mnemonic: settings.ZENON_MNEMONIC, policy, chainProfile, rpcUrl }).send(100n, buyer.address);
  liar.mock.restore();
  assert.equal((await buyer.status()).waiting.filter(({ refundOf }) => refundOf === another).length, 1);
  const own = { ZENON_MNEMONIC: mnemonic, ZENON_ACCOUNT_INDEX: '0' }, received = await run('buyer', 'wallet.mjs', [], own);
  assert.match(received, /\nReceiving 0\.000002 ZNN in 2 transfers\. .*\n0\.000001 ZNN came back for https:\/\/shop\.example\/a\nBalance: 0\.00001 ZNN /);
  const purchases = await run('buyer', 'wallet.mjs', ['purchases'], own);
  assert.match(purchases, new RegExp(`for https://shop\\.example/a\n  Transaction ${payment}\n  Came back: Transaction ${sent.slice(link.length)}\n`));
  assert.match(purchases, /\nPaid: 0\.000002 ZNN, 0\.000001 ZNN came back\n$/);

  // The other payment is still there, and each has its own refund. Three commands at once make only one.
  const outputs = await Promise.all([refund(another), refund(another), refund(another)]);
  assert.equal(outputs.some(output => /^Sending .*\nhttps:/.test(output)), true, outputs.join('\n'));
  await receive(buyer);
  assert.deepEqual([(await seller.status()).balance.ZNN, (await buyer.status()).balance.ZNN], [0n, 1100n]);
  // On another computer, the same command says where the list would be. In the shop, it notes the refund once.
  assert.match(await run('buyer', 'wallet.mjs', ['refund', another]), /^This payment went back already\. Nothing was sent\nhttps:.*\nThere is no list of sales in this folder\./);
  assert.match(await run('shop', 'sales.mjs'), /, 0\.000002 ZNN went back\n$/);
  assert.equal(readFileSync(join(directory, 'shop', '.runtime', 'facilitator', 'refunds.jsonl'), 'utf8').trim().split('\n').length, 2);
  // The buyer cannot send a refund on as one.
  assert.match(await refund(sent.slice(link.length), { ZENON_MNEMONIC: mnemonic, ZENON_ACCOUNT_INDEX: '0' }), /^Stopped: This transaction is a refund itself/);
});
