// Shows what a shop has sold.
//
//   node examples/sales.mjs                 one line for each day
//   node examples/sales.mjs 2026-12-23      every payment of this day
//   node examples/sales.mjs <day> <folder>  the same for another folder than .runtime/facilitator
//
// It reads what the facilitator of the shop has kept in the folder where it started. It needs no
// wallet and no network. `examples/wallet.mjs` shows and receives the money itself.
import { plainText } from '../src/plain-text.js';
import { readSales } from '../src/sales.js';
import { showAmount } from '../src/zenon-test-wallet.js';

const EXPLORER = 'https://explorer.testnet.zenon.info/transaction/';
const args = process.argv.slice(2), day = /^\d{4}-\d\d-\d\d$/.test(args[0]) ? args.shift() : undefined;
/** The local time, such as 2026-12-23 15:25:00. */
const timeOf = ({ at }) => new Date(at).toLocaleString('sv');

const total = sales => [...Map.groupBy(sales, ({ asset }) => asset)]
  .map(([asset, list]) => showAmount(list.reduce((amounts, { amount }) => amounts + BigInt(amount), 0n), asset)).join(' and ');
/** For example "0.003 ZNN from 3 payments of 2 buyers, 0.001 ZNN went back". */
function sum(sales) {
  const buyers = new Set(sales.map(({ payer }) => payer)).size;
  const count = (number, name) => `${number} ${name}${number === 1 ? '' : 's'}`;
  const back = sales.filter(({ refund }) => refund !== undefined);
  return `${total(sales)} from ${count(sales.length, 'payment')} of ${count(buyers, 'buyer')}${back.length === 0 ? '' : `, ${total(back)} went back`}`;
}

const all = readSales(args[0]), sales = day === undefined ? all : all.filter(sale => timeOf(sale).startsWith(day));
if (day === undefined) for (const [date, list] of Map.groupBy(sales, sale => timeOf(sale).slice(0, 10))) console.log(`${date}  ${sum(list)}`);
else {
  for (const sale of sales) {
    console.log(`${timeOf(sale)}  ${showAmount(sale.amount, sale.asset)} from ${sale.payer} for ${plainText(sale.url)}`);
    console.log(`  ${EXPLORER}${sale.transaction}${sale.delivered ? '' : '\n  The buyer has not come back for the reply yet'}`);
    if (sale.refund !== undefined) console.log(`  Went back: ${EXPLORER}${sale.refund}`);
  }
}
const when = day === undefined ? 'yet' : 'on this day';
console.log(sales.length === 0 ? `Nothing was sold ${when}` : `Sum: ${sum(sales)}`);
