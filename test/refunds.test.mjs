// A shop sends a payment back with the command of the page for sellers. The lists of the shop and of the buyer show it.
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import * as sdk from 'znn-typescript-sdk';

import { COINS } from '../src/amounts.js';
import { startPracticeNetwork } from '../src/practice-network.js';
import { readPurchases } from '../src/purchases.js';
import { closePayment } from '../src/refunds.js';
import { ZenonTestWallet } from '../src/zenon-test-wallet.js';
import { X402Credits, authorizeCreditRequest, creditKey } from '../src/x402-credits.js';
import { acceptUsedPayments } from '../src/x402-paid-replies.js';
import { createZenonFacilitator } from '../src/zenon-facilitator.js';
import { openZenonWallet } from '../src/zenon-wallet.js';
import { selectOperatorTrustedExecutionPolicy } from '../src/zenon/operator-trusted-execution-policy-selector.js';
import { ROOT, createLab, createProject, mnemonic as words } from '../test-support/command-lab.mjs';
import { offerFor } from '../test-support/in-process-shop.mjs';
import { createWorkspace, freePort } from '../test-support/workspace.mjs';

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
    payments.set(receipt.transaction, payment);
    return receipt.transaction;
  };
  const payments = new Map(), payment = await buy('a'), another = await buy('b');
  // This shop gives the same thing again to whoever has lost it. After a refund, the payment is good for nothing any more.
  const accepting = acceptUsedPayments(facilitator), isGood = async transaction => (await accepting.settle(payments.get(transaction), payments.get(transaction).accepted)).success;
  assert.deepEqual([await isGood(payment), await isGood(another)], [true, true]);
  // The other payment bought a credit for five requests, and one of them is used.
  const { privateKey } = generateKeyPairSync('ed25519'), credits = new X402Credits(join(directory, 'shop', '.runtime', 'credits.sqlite')), request = { transaction: another, key: creditKey(privateKey), requests: 5 };
  t.after(() => credits.close());
  assert.equal(credits.open(request).left, 5);
  const use = async id => {
    const content = { method: 'GET', url: 'https://shop.example/report', body: '' };
    return (await credits.serve({ ...content, authorization: authorizeCreditRequest(privateKey, { credit: another, request: id, ...content }) }, () => ({ body: id }))).status;
  };
  assert.equal(await use('one'), 200);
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
  assert.deepEqual([await isGood(payment), await isGood(another), await use('two')], [false, true, 200]);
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
  // This shop runs on a server without its wallet, which is at home.
  const noWords = { ZENON_MNEMONIC: '' };
  // The command there comes first. It ends the credit, whose last three requests nobody has used, before the money goes.
  assert.equal(await refund(another, noWords), `Stopped: This payment did not go back yet, and there is no wallet here. Nobody can use it any more. Send it back where you have the wallet of the shop, then start this again
The credit of this payment had 3 requests left. They are not good any more
`);
  assert.deepEqual([await isGood(another), await use('three'), await use('one'), credits.open(request).left], [false, 402, 200, 0]);
  const waits = `  ${link}${another}\n  Nobody can use this payment any more, but no refund is noted. Start examples/wallet.mjs refund with it again\n`;
  assert.deepEqual([await run('shop', 'sales.mjs', ['undelivered']), await run('shop', 'sales.mjs', [day])].map(list => list.includes(waits)), [true, true]);
  mkdirSync(join(directory, 'home'));
  const outputs = await Promise.all(Array.from({ length: 3 }, () => run('home', 'wallet.mjs', ['refund', another])));
  assert.equal(outputs.some(output => /^Sending .*\nhttps:/.test(output)), true, outputs.join('\n'));
  // The server finds the refund on the network.
  const noted = await refund(another, noWords);
  assert.match(noted, /^This payment went back already\. Nothing was sent\nhttps:.*\n$/);
  assert.equal(await refund(another, noWords), noted);
  assert.equal((await run('shop', 'sales.mjs', ['undelivered'])).includes(another), false);
  // A payment can also go back before it has opened its credit. Then it never opens one.
  assert.deepEqual([credits.cancel(payment), credits.open({ ...request, transaction: payment }).left], [0, 0]);
  await receive(buyer);
  assert.deepEqual([(await seller.status()).balance.ZNN, (await buyer.status()).balance.ZNN], [0n, 1100n]);
  // On another computer, the same command says where the list would be. In the shop, it notes the refund once.
  assert.match(await run('buyer', 'wallet.mjs', ['refund', another]), /^This payment went back already\. Nothing was sent\nhttps:.*\nThere is no list of sales in this folder\./);
  assert.match(await run('shop', 'sales.mjs'), /, 0\.000002 ZNN went back\n$/);
  const notes = readFileSync(join(directory, 'shop', '.runtime', 'facilitator', 'refunds.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(notes.map(({ payment: one, refund: back }) => [one, back !== undefined]), [payment, another].flatMap(one => [[one, false], [one, true]]));
  // The buyer cannot send a refund on as one.
  assert.match(await refund(sent.slice(link.length), { ZENON_MNEMONIC: mnemonic, ZENON_ACCOUNT_INDEX: '0' }), /^Stopped: This transaction is a refund itself/);

  // The buyer never hears what became of this payment, and then the price changes. The refund frees the address.
  const offerOf = amount => ({ ...offerFor('c'), accepts: [{ ...offer, amount, payTo: seller.address, extra: { ...offer.extra, zenonChain: { ...chainProfile } } }] });
  const lost = await wallet.createPaymentPayload(offerOf('100'));
  assert.equal((await facilitator.settle(lost, lost.accepted)).success, true);
  await wallet.finish(lost);
  await assert.rejects(wallet.createPaymentPayload(offerOf('200')), /^Error: The offer has changed since the payment in /);
  await receive(seller);
  // Somebody pulls the plug as soon as the command wants to send. The payment is good for nothing any more then, and the list says so.
  const { hash } = lost.payload.transaction, before = (await seller.status()).balance.ZNN;
  const whenItSends = async (transaction, happens) => {
    const command = spawn(process.execPath, ['--no-warnings', join(ROOT, 'examples', 'wallet.mjs'), 'refund', transaction], {
      cwd: join(directory, 'shop'), env: { PATH, ...settings, ZENON_ACCOUNT_INDEX: '1' }, stdio: ['ignore', 'pipe', 'inherit'],
    });
    const ended = once(command, 'close'), [sends] = await once(command.stdout, 'data');
    assert.match(String(sends), /^Sending /);
    let output = '';
    command.stdout.on('data', part => { output += part; });
    await happens(command);
    await ended;
    return output;
  };
  await whenItSends(hash, command => command.kill('SIGKILL'));
  payments.set(hash, lost);
  assert.equal(await isGood(hash), false);
  assert.match(await run('shop', 'sales.mjs', ['undelivered']), new RegExp(`${hash}\n  Nobody can use this payment any more, but no refund is noted`));
  // The same command ends it, whether the network has the refund already or not.
  assert.match(await refund(hash), /^(Sending|This payment went back already)/);
  assert.equal((await seller.status()).balance.ZNN, before - 100n);
  assert.equal((await run('shop', 'sales.mjs', ['undelivered'])).includes(hash), false);
  assert.match(await run('buyer', 'wallet.mjs', [], own), /came back for https:\/\/shop\.example\/c\n/);
  const last = await wallet.createPaymentPayload(offerOf('200'));
  assert.equal(last.accepted.amount, '200');
  assert.match(await run('buyer', 'wallet.mjs', ['purchases'], own), /\nPaid: 0\.000003 ZNN, 0\.000002 ZNN came back\nOpen: 0\.000002 ZNN\./);

  // The network is gone when the command wants to send. It says that the payment is closed, and what to do.
  assert.equal((await facilitator.settle(last, last.accepted)).success, true);
  await receive(seller);
  assert.match(await whenItSends(last.payload.transaction.hash, () => network.stop()), /Nobody can use this payment any more, but its money may not be back\. Start this again\. It sends the money only once\n$/);
});

test('a buyer hears that the shop has closed the payment, and pays again only for another question', { timeout: 60_000 }, async t => {
  const lab = await createLab(t), { directory, node } = lab, PORT = String(await freePort()), folder = join(directory, 'buyer'), broken = join(directory, 'broken');
  const project = createProject(directory, [join(ROOT, 'node_modules', '@x402')]), [buyer, shop] = ['buyer.mjs', 'shop.mjs'].map(name => join(project, name)), source = `${pathToFileURL(ROOT).href}src/`;
  writeFileSync(buyer, `
    import { createZenonFetch, readReceipt } from '${source}zenon-fetch.js';
    const reply = await createZenonFetch({ limits: { '${ZNN}': { day: '1000' } }, folder: process.argv[3] })(process.argv[2]);
    console.log('RESULT', reply.status, readReceipt(reply)?.errorMessage);
  `);
  // The work of this shop fails while the file is there.
  const example = readFileSync(join(ROOT, 'examples', 'official-server.mjs'), 'utf8').replaceAll("'../src/", `'${source}`), work = 'const document = () => (';
  assert(example.includes(work));
  writeFileSync(shop, example.replace(work, `${work}existsSync(${JSON.stringify(broken)}) ? { status: 500, body: 'away' } : `).replace(/^/, "import { existsSync } from 'node:fs';\n"));
  writeFileSync(broken, '');
  node.setBalance(1_000n);
  await lab.start(shop, [], { PORT, ...lab.server }).ready('Selling ');
  const ask = async () => {
    const output = await lab.start(buyer, [`https://127.0.0.1:${PORT}/paid`, folder], { ZENON_MNEMONIC: words, NODE_EXTRA_CA_CERTS: lab.certPath }).output();
    return [output.find(line => line.startsWith('RESULT')), node.published.length];
  };
  assert.deepEqual(await ask(), ['RESULT 500 undefined', 1]);
  // The shop would work again now, but it wants to give the money back.
  rmSync(broken);
  closePayment(join(directory, '.runtime', 'facilitator'), node.published[0].hash);
  assert.deepEqual(await ask(), ['RESULT 402 the payment went back to its buyer', 1]);
  assert.deepEqual(readPurchases(folder).map(({ outcome, isOwed }) => [outcome, isOwed]), [['paid', true]]);
  assert.deepEqual(await ask(), ['RESULT 200 undefined', 2]);
});
