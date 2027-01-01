// Shows what a shop has sold.
//
//   node examples/sales.mjs                 one line for each day
//   node examples/sales.mjs 2026-12-23      every payment of this day
//   node examples/sales.mjs <day> <folder>  the same for another folder than .runtime/facilitator
//   node examples/sales.mjs undelivered     the payments for which the buyer has got nothing yet
//   node examples/sales.mjs undelivered <folder> <replies>
//                                           the same for a shop that keeps its replies in this file or folder
//   node examples/sales.mjs credits         the credits with requests that their buyers have paid for and not used
//   node examples/sales.mjs credits <folder> <credits>
//                                           the same for credits in this file
//   node examples/sales.mjs compact <days>  makes one line of each sale that is older, in the place of its folder with three files
//   node examples/sales.mjs compact <days> <folder> <replies>
//                                           the same for a shop that keeps its replies in this file or folder, or keeps `none`
//
// It reads what the facilitator of the shop has kept in the folder where it started. It needs no
// wallet and no network. `examples/wallet.mjs` shows and receives the money itself.
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { explainFailures } from '../src/explain-failure.js';
import { plainText } from '../src/plain-text.js';
import { compactSales, readSales, readUndelivered, readUnusedCredits } from '../src/sales.js';
import { showAmount } from '../src/zenon-test-wallet.js';

explainFailures();
const EXPLORER = 'https://explorer.testnet.zenon.info/transaction/';
const args = process.argv.slice(2), isUndelivered = args[0] === 'undelivered', isAboutCredits = args[0] === 'credits', isCompact = args[0] === 'compact';
const day = /^\d{4}-\d\d-\d\d$/.test(args[0]) ? args.shift() : undefined;
if (isUndelivered || isAboutCredits || isCompact) args.shift();
const days = isCompact ? args.shift() : undefined, [folder, replies] = args;
if (isCompact && !/^[1-9]\d{0,4}$/.test(days)) {
  console.error('Usage: node examples/sales.mjs compact <days>, for example 30');
  process.exit(1);
}
const isKept = ['replies.sqlite', 'credits.sqlite'].some(name => existsSync(join('.runtime', name)));
if (isCompact && !isKept && replies === undefined) {
  console.error(`This folder has no kept replies, so nobody can say whether a buyer still waits for one. Name the file or the folder where your shop keeps them:
  compact ${days} .runtime/facilitator <replies>
If your shop keeps none, write "none" there`);
  process.exit(1);
}
if (replies !== undefined && !existsSync(replies) && !(isCompact && replies === 'none')) {
  console.error(`There are no ${isAboutCredits ? 'credits' : 'replies'} at ${replies}`);
  process.exit(1);
}
/** The local time, such as 2026-12-23 15:25:00. */
const timeOf = ({ at }) => new Date(at).toLocaleString('sv');

const total = sales => [...Map.groupBy(sales, ({ asset }) => asset)]
  .map(([asset, list]) => showAmount(list.reduce((amounts, { amount }) => amounts + BigInt(amount), 0n), asset)).join(' and ');
const count = (number, name) => `${number} ${name}${number === 1 ? '' : 's'}`;
/** For example "0.003 ZNN from 3 payments of 2 buyers, 0.001 ZNN went back". */
function sum(sales) {
  const buyers = new Set(sales.map(({ payer }) => payer)).size;
  const back = sales.filter(({ refund }) => refund !== undefined);
  return `${total(sales)} from ${count(sales.length, 'payment')} of ${count(buyers, 'buyer')}${back.length === 0 ? '' : `, ${total(back)} went back`}`;
}

const broken = [], onBroken = sale => { broken.push(sale); };
function warnOfBroken() {
  for (const { path, transaction } of broken) {
    console.log(`The file ${path} is broken, so this list does not have its payment. The network shows it, if your shop has sent it:\n  ${EXPLORER}${transaction}`);
  }
}

async function listCredits() {
  const credits = await readUnusedCredits({ folder, credits: replies, onBroken });
  for (const { at, transaction, requests, left, payer = 'a buyer whom this file does not name' } of credits) {
    console.log(`${at === undefined ? 'At an unknown time' : timeOf({ at })}  ${left} of ${count(requests, 'request')} left for ${payer}\n  ${EXPLORER}${transaction}`);
  }
  warnOfBroken();
  // What the buyers have paid for the requests that are left.
  const paid = credits.filter(({ amount }) => amount !== undefined).map(({ asset, amount, requests, left }) => ({ asset, amount: BigInt(amount) * BigInt(left) / BigInt(requests) }));
  const all = credits.reduce((sum, { left }) => sum + left, 0);
  console.log(all === 0 ? 'No credit has requests left' : `Sum: ${count(all, 'request')} left${paid.length === 0 ? '' : `, for which the buyers have paid ${total(paid)}`}`);
}

async function listSales() {
  const all = isUndelivered ? await readUndelivered({ folder, replies, onBroken }) : readSales(folder, onBroken);
  const sales = day === undefined ? all : all.filter(sale => timeOf(sale).startsWith(day));
  if (day === undefined && !isUndelivered) for (const [date, list] of Map.groupBy(sales, sale => timeOf(sale).slice(0, 10))) console.log(`${date}  ${sum(list)}`);
  else {
    for (const sale of sales) {
      console.log(`${timeOf(sale)}  ${showAmount(sale.amount, sale.asset)} from ${sale.payer} for ${plainText(sale.url)}`);
      console.log(`  ${EXPLORER}${sale.transaction}`);
      if (sale.isClosed) console.log('  Nobody can use this payment any more, but no refund is noted. Start examples/wallet.mjs refund with it again');
      else if (sale.isUncertain) console.log('  The shop has sent this payment, but has not seen it on the network. If that link shows it, the buyer has paid');
      else if (!sale.delivered) console.log('  The buyer has not come back for the reply yet');
      else if (isUndelivered) console.log('  The shop keeps no reply for it, so its work has failed or still runs');
      if (sale.refund !== undefined) console.log(`  Went back: ${EXPLORER}${sale.refund}`);
    }
  }
  warnOfBroken();
  const when = day === undefined ? 'yet' : 'on this day';
  if (isUndelivered && !isKept && replies === undefined) console.log('This folder has no kept replies, so only a payment whose buyer has not come back can show here');
  if (isUndelivered && sales.length === 0) console.log('No payment without a reply was found');
  else console.log(sales.length === 0 ? `Nothing was sold ${when}` : `Sum: ${sum(sales)}`);
  if (isUndelivered && sales.some(({ isClosed }) => !isClosed)) console.log('The same payment is good for another try. To give the money back instead, use examples/wallet.mjs refund <transaction>');
}

async function compact() {
  const { compacted, kept } = await compactSales({ folder, replies, days: Number(days), onBroken });
  console.log(compacted === 0 ? `There is nothing to compact that is older than ${count(Number(days), 'day')}` : `${count(compacted, 'sale')} older than ${count(Number(days), 'day')} ${compacted === 1 ? 'is' : 'are'} one line each now. All lists still have them`);
  if (kept > 0) console.log(`${count(kept, 'older sale')} ${kept === 1 ? 'keeps its folder' : 'keep their folders'}, because the buyer can still come back for something`);
  warnOfBroken();
}

if (isCompact) await compact();
else if (isAboutCredits) await listCredits();
else await listSales();
