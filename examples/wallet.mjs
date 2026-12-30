// Shows a test wallet and receives the coins that wait for it.
//
//   node examples/wallet.mjs
//   node examples/wallet.mjs create wallet.env
//   node examples/wallet.mjs fuse 12
//   node examples/wallet.mjs share 4 0.05
//   node examples/wallet.mjs refund <transaction>
//   node examples/wallet.mjs purchases
//
// The words of the wallet come from `ZENON_MNEMONIC`. The network is the public testnet,
// unless `.env` names another one. `create` makes a new wallet and writes its words into a new
// file for `node --env-file`. `fuse` locks QSR for the wallet, so that its payments need no proof
// of work. `share` gives coins to the next accounts of the same wallet, here 0.05 ZNN to each of three, so that four
// can pay at the same time. With `ZENON_ACCOUNTS=4`, the command without a word also shows and receives what they have. `refund` sends a payment that your shop got back to its buyer. See docs/PUBLIC_TESTNET_PAYMENT.md. If you sell for another token than ZNN, name it in
// `ZENON_ASSET`, and the command receives that one too. `purchases` lists what the programs in this folder
// have paid for. The first and the last of these commands need no network.
import { existsSync, writeFileSync } from 'node:fs';

import { loadDotEnv } from '../src/env.js';
import { explainFailure } from '../src/explain-failure.js';
import { plainText } from '../src/plain-text.js';
import { readPurchases } from '../src/purchases.js';
import { closePayment, keepRefund } from '../src/refunds.js';
import { X402Credits } from '../src/x402-credits.js';
import { resolveZenonAsset } from '../src/zenon-payment.js';
import { ZenonTestWallet, showAmount, showCoins } from '../src/zenon-test-wallet.js';
import { selectOperatorTrustedExecutionPolicy } from '../src/zenon/operator-trusted-execution-policy-selector.js';
import { PUBLIC_TESTNET_EPOCHS } from '../src/zenon/operator-trusted-testnet-profile.js';
import { publicTestnetSettings } from '../src/zenon/public-testnet-settings.js';

const ENOUGH = 12; // The Plasma of one payment at the lowest price.
const SHOP = '.runtime/facilitator', CREDITS = '.runtime/credits.sqlite', BUYER = '.runtime/payments'; // All are below the folder in which this starts.
const AT_ONCE = 50; // If the command stops, the network has the transfers so far.
const CURRENT = PUBLIC_TESTNET_EPOCHS.at(-1).chainProfile.genesisMomentumHash;
const EXPLORER = 'https://explorer.testnet.zenon.info/transaction/', FAUCET = 'https://faucet.zenonhub.io/';

// The SDK writes a few lines for each connection. Only our own lines matter here.
const print = console.log.bind(console);
console.log = () => {};

const USAGE = 'Usage: node examples/wallet.mjs [create <file> | fuse <whole QSR, 10 or more> | share <accounts, 2 to 50> <ZNN for each> | refund <transaction> | purchases [<folder>]]';

/** The network takes 10 QSR or more, and no fractions. */
function readFuse([command, value, ...rest]) {
  if (command === undefined) return 0n;
  if (command !== 'fuse' || !/^[1-9]\d{1,8}$/.test(value) || rest.length > 0) {
    throw new Error(USAGE);
  }
  return BigInt(value) * 100_000_000n;
}

function createWallet(file) {
  const mnemonic = ZenonTestWallet.createMnemonic(), { address } = new ZenonTestWallet({ mnemonic });
  writeFileSync(file, `# A wallet for test coins. Whoever has these words has its coins.\nZENON_MNEMONIC="${mnemonic}"\n`, { mode: 0o600, flag: 'wx', flush: true });
  print(`The new wallet is in ${file}. Its address: ${address}`);
  print(`Ask ${FAUCET} for coins for this address. They count after the next start of this command with the file`);
}

function showPurchases(folder) {
  const sums = { paid: new Map(), open: new Map(), back: new Map(), owed: new Map() }, add = (sum, asset, amount) => sum?.set(asset, (sum.get(asset) ?? 0n) + BigInt(amount));
  for (const { at, outcome, reason, url, description, amount, asset, transaction, genesis, refund: back, isOwed } of readPurchases(folder)) {
    const time = new Date(at).toLocaleString('sv'), why = reason === undefined ? '' : `: ${plainText(reason)}`;
    print(`${time}  ${outcome} ${showAmount(amount, asset)} for ${plainText(url)}${why}`);
    if (description) print(`  ${plainText(description)}`);
    // The explorer knows only the current network, and not one from before a reset or one for practice.
    const link = genesis === CURRENT ? EXPLORER : 'Transaction ';
    if (outcome === 'paid') print(`  ${link}${transaction}`);
    if (back !== undefined) print(`  Came back: ${link}${back}`);
    if (isOwed) {
      print(`  The seller has this money, but your program got no complete reply. ${reason === undefined ? 'The next request to this address asks for it again' : 'Ask the seller'}`);
      add(sums.owed, asset, amount);
    }
    add(sums[outcome], asset, amount);
    if (back !== undefined) add(sums.back, asset, amount);
  }
  const show = sum => [...sum].map(([asset, amount]) => showAmount(amount, asset)).join(', ');
  print(sums.paid.size === 0 ? 'Nothing is paid yet' : `Paid: ${show(sums.paid)}${sums.back.size === 0 ? '' : `, ${show(sums.back)} came back`}`);
  if (sums.owed.size > 0) print(`Paid without a reply: ${show(sums.owed)}`);
  if (sums.open.size > 0) print(`Open: ${show(sums.open)}. The next request to the same address uses this payment`);
}

/** The account of the settings, and `count - 1` more of the same wallet. */
async function openAccounts(count = 1, hasWords = true) {
  loadDotEnv();
  const env = publicTestnetSettings(process.env), first = Number(env.ZENON_ACCOUNT_INDEX ?? 0), asset = await resolveZenonAsset(env.ZENON_ASSET || 'ZNN');
  const { policy, chainProfile, rpcUrl = env.ZENON_RPC_URL } = selectOperatorTrustedExecutionPolicy(env);
  return Array.from({ length: count }, (_, number) => new ZenonTestWallet({
    mnemonic: hasWords ? env.ZENON_MNEMONIC : null, accountIndex: first + number, policy, chainProfile, rpcUrl, asset,
  }));
}

/** Gives the next accounts what they lack. If this stops, the same command goes on. */
async function shareCoins(count, value) {
  const [, whole, part = ''] = /^(\d{1,8})(?:\.(\d{1,8}))?$/.exec(value) ?? [], accounts = Number(count);
  const amount = whole === undefined ? 0n : BigInt(whole + part.padEnd(8, '0'));
  if (!/^\d{1,2}$/.test(count) || accounts < 2 || accounts > 50 || amount === 0n) throw new Error(USAGE);
  const [first, ...others] = await openAccounts(accounts), poor = [];
  // The same command may have stopped a moment ago.
  await first.untilIncluded();
  for (const account of others) {
    const { balance, waiting } = await account.status(), coming = waiting.filter(({ coin }) => coin === 'ZNN').reduce((sum, transfer) => sum + transfer.amount, 0n);
    if (balance.ZNN + coming < amount) poor.push(account.address);
  }
  const { balance: { ZNN } } = await first.status(), sum = amount * BigInt(poor.length);
  if (ZNN < sum) throw new Error(`${first.address} has only ${showCoins(ZNN, 'ZNN')} and needs ${showCoins(sum, 'ZNN')}`);
  if (poor.length > 0) print(`Sending ${showCoins(amount, 'ZNN')} to ${poor.length} of your own accounts. This can take a minute`);
  await first.send(amount, ...poor);
  for (const account of [first, ...others]) {
    const { waiting } = await account.status(), now = waiting.slice(0, AT_ONCE);
    noteRefunds(now);
    await account.receive(...now.map(({ hash }) => hash));
    print(`${account.address}  ${showCoins((await account.status()).balance.ZNN, 'ZNN')}`);
  }
  print(`These ${accounts} accounts can pay at the same time, with ZENON_ACCOUNTS=${accounts} in the settings of your program`);
}

async function refund(transaction) {
  if (!/^[0-9a-f]{64}$/.test(transaction)) throw new Error(USAGE);
  loadDotEnv();
  // The payment is good for nothing any more before the money goes. Otherwise its buyer could have both.
  let isClosed = false;
  const close = () => {
    isClosed = existsSync(SHOP) || existsSync(CREDITS);
    if (existsSync(SHOP)) closePayment(SHOP, transaction);
    if (!existsSync(CREDITS)) return;
    const credits = new X402Credits(CREDITS), left = credits.cancel(transaction);
    credits.close();
    if (left > 0) print(`The credit of this payment had ${left} requests left. They are not good any more`);
  };
  // The words of the wallet do not belong on the server of a shop. Without them, this closes the payment, and notes the refund when it is there.
  const canSend = Boolean(process.env.ZENON_MNEMONIC), [shop] = await openAccounts(1, canSend);
  const { refund: hash, isNew } = canSend ? await shop.refund(transaction, ({ amount, asset, payer }) => {
    close();
    print(`Sending ${showAmount(amount, asset)} back to ${payer}. This can take a minute`);
  }).catch(error => {
    if (isClosed) print('Nobody can use this payment any more, but its money may not be back. Start this again. It sends the money only once');
    throw error;
  }) : { refund: await shop.findRefund(transaction), isNew: false };
  if (!isNew) close();
  if (hash === null) {
    throw new Error(`This payment did not go back yet, and there is no wallet here.${isClosed ? ' Nobody can use it any more.' : ''} Send it back where you have the wallet of the shop, then start this again`);
  }
  if (!isNew) print('This payment went back already. Nothing was sent');
  print(`${EXPLORER}${hash}`);
  if (existsSync(SHOP)) keepRefund(SHOP, transaction, hash);
  else print('There is no list of sales in this folder. In the folder of your shop, the same command notes the refund there. It needs no wallet for that');
}

/** Anybody can say that a transfer is a refund. It has to come from the seller, with the whole price. */
function noteRefunds(transfers) {
  const purchases = transfers.some(({ refundOf }) => refundOf !== undefined) ? readPurchases(BUYER) : [];
  for (const { hash, amount: value, asset, from, refundOf } of transfers) {
    const purchase = purchases.find(known => known.transaction === refundOf && known.payTo === from && known.asset === asset && BigInt(known.amount) === value);
    if (purchase === undefined) continue;
    print(`${showAmount(value, asset)} came back for ${plainText(purchase.url)}`);
    keepRefund(BUYER, refundOf, hash);
  }
}

/** Receives everything that waits for an account, and returns its last status. */
async function receiveAll(wallet) {
  let status = await wallet.status();
  for (; status.waiting.length + status.hidden.length > 0; status = await wallet.status()) {
    const { waiting, hidden } = status;
    if (waiting.length === 0) {
      print(`At least ${hidden.length} transfers of other tokens wait and can hide coins. Receiving ${AT_ONCE} of them. This can take a few minutes`);
      await wallet.receive(...hidden.slice(0, AT_ONCE));
      continue;
    }
    const sums = Map.groupBy(waiting, ({ coin }) => coin);
    const shown = Object.keys(status.balance).filter(coin => sums.has(coin))
      .map(coin => showCoins(sums.get(coin).reduce((sum, { amount: value }) => sum + value, 0n), coin));
    const number = waiting.length > shown.length ? ` in ${waiting.length} transfers` : '';
    print(`Receiving ${shown.join(' and ')}${number}. This can take ${waiting.length > 10 ? 'a few minutes' : 'a minute'}`);
    const now = waiting.slice(0, AT_ONCE);
    noteRefunds(now);
    await wallet.receive(...now.map(({ hash }) => hash));
  }
  return status;
}

async function showWallet(amount) {
  loadDotEnv();
  const accounts = Number(process.env.ZENON_ACCOUNTS || 1);
  if (!Number.isInteger(accounts) || accounts < 1 || accounts > 50) throw new Error('ZENON_ACCOUNTS has to be a number from 1 to 50');
  const [wallet, ...others] = await openAccounts(accounts);
  print(`Address: ${wallet.address}`);
  let status = await receiveAll(wallet);
  if (amount > 0n) {
    if (status.balance.QSR < amount) throw new Error(`The wallet has only ${showCoins(status.balance.QSR, 'QSR')}`);
    print(`Fusing ${showCoins(amount, 'QSR')}. This can take a minute`);
    await wallet.fuse(amount);
    status = await wallet.status();
  }
  const { balance, fused } = status;
  print(`Balance: ${Object.entries(balance).map(([coin, value]) => showCoins(value, coin)).join(' and ')}`);
  print(`Fused: ${showCoins(fused, 'QSR')}`);
  if (others.length > 0) print('The other accounts that pay:');
  for (const other of others) {
    const { balance: { ZNN } } = await receiveAll(other);
    print(`${other.address}  ${showCoins(ZNN, 'ZNN')}`);
  }
  if (fused < BigInt(ENOUGH) * 100_000_000n) print(`With ${ENOUGH} fused QSR, one payment at a time needs no proof of work`);
}

try {
  const [command, path, ...rest] = process.argv.slice(2);
  if (command === 'purchases' && rest.length === 0) showPurchases(path);
  else if (command === 'create' && path !== undefined && rest.length === 0) createWallet(path);
  else if (command === 'share' && path !== undefined && rest.length === 1) await shareCoins(path, rest[0]);
  else if (command === 'refund' && path !== undefined && rest.length === 0) await refund(path);
  else await showWallet(readFuse(process.argv.slice(2)));
} catch (error) {
  console.error(`Stopped: ${explainFailure(error) ?? error.message}`);
  process.exitCode = 1;
}
