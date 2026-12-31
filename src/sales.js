import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

import { readClosed, readRefunds } from './refunds.js';

const PATIENCE_MS = 10_000;
/** The clocks of a shop and of the network differ a little. */
const CLOCK_MS = 60_000;

const subfolders = (folder, name) => (
  readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isDirectory() && name.test(entry.name)).map(entry => join(folder, entry.name))
);

/** One broken file must not hide all other sales. */
const warnOf = ({ path, transaction }) => process.emitWarning(`The file ${path} is broken, so the list does not show the payment ${transaction}`);

/** Every payment that a facilitator has sent, the oldest first. One that it has not seen in a momentum is `isUncertain`. */
function readSent(folder = resolve('.runtime', 'facilitator'), onBroken = warnOf) {
  if (!existsSync(folder)) return [];
  const refunds = readRefunds(folder), closed = readClosed(folder), paths = subfolders(folder, /^[0-9a-f]{2}$/).flatMap(part => subfolders(part, /^[0-9a-f]{64}$/))
    .map(path => join(path, 'settlement-journal.json')).filter(existsSync);
  const toSale = ({ momentumEvidence: evidence, resourceIdentity, signedAccountBlock, ...record }) => ({
    at: evidence == null ? record.createdAt : new Date(evidence.confirmationDetail.momentumTimestamp * 1_000).toISOString(),
    delivered: record.deliveryState !== 'NONE',
    url: resourceIdentity.url,
    ...(resourceIdentity.description === undefined ? {} : { description: resourceIdentity.description }),
    amount: signedAccountBlock.amount,
    asset: signedAccountBlock.tokenStandard,
    payTo: signedAccountBlock.toAddress,
    payer: record.payer,
    transaction: record.transactionHash,
    ...(refunds.has(record.transactionHash) ? { refund: refunds.get(record.transactionHash) } : closed.has(record.transactionHash) ? { isClosed: true } : {}),
    ...(evidence == null ? { isUncertain: true } : {}),
  });
  // One file after the other, because a journal is much larger than its line in this list.
  return paths.flatMap(path => {
    const text = readFileSync(path, 'utf8');
    try { return Object.values(JSON.parse(text).records).map(toSale); } catch {
      // Each payment has a folder with its name.
      onBroken({ path, transaction: basename(dirname(path)) });
      return [];
    }
  })
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/**
 * The payments that a facilitator has seen in a momentum, the oldest first. `folder` is the one
 * of the facilitator, with a journal for each payment as `PaymentJournals` keeps it.
 *
 * The buyer of a payment that is not `delivered` has not come back for the reply yet. One with a `refund` went back. One that
 * `isClosed` is good for nothing any more, because somebody has begun to send it back, but no refund is noted yet.
 *
 * `onBroken` gets the `path` and the `transaction` of each payment whose file is broken. By default, that is a warning.
 */
export const readSales = (folder, onBroken) => readSent(folder, onBroken).filter(({ isUncertain }) => isUncertain !== true);

/** Finds out whether a shop keeps a reply: in the SQLite file of `PaidReplies` or of our guide for Python, or in the folder of the one for Go. */
async function openReplies(path) {
  if (statSync(path).isDirectory()) return { has: transaction => existsSync(join(path, transaction)), close() {} };
  const { DatabaseSync } = await import('node:sqlite'), database = new DatabaseSync(path, { readOnly: true, timeout: PATIENCE_MS });
  let table;
  try {
    const hasTable = database.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?");
    table = ['paid_replies', 'replies'].find(name => hasTable.get(name) !== undefined);
  } catch (error) {
    database.close();
    throw Object.assign(error, { path });
  }
  if (table === undefined) {
    database.close();
    throw Object.assign(new Error(`${path} keeps no replies`), { code: 'no_replies', path });
  }
  const find = database.prepare(`SELECT 1 FROM ${table} WHERE payment = ?`);
  return { has: transaction => find.get(transaction) !== undefined, close: () => database.close() };
}

/**
 * The sales for which the buyer has got nothing yet, as far as the files of the shop say: nobody has come back for the reply, or
 * the shop keeps its replies and has none for this payment. Its work has failed then, or still runs. A sale that went back is
 * not one of them, but one that `isClosed` always is, because its buyer waits for the money.
 *
 * A shop may have begun to keep its replies later. Nobody knows what became of the sales before that, so they are left out:
 * the ones that are older than the files and than the first kept reply.
 *
 * One that `isUncertain` was sent, but the shop has stopped before it saw the payment in a momentum, and nobody has asked for it again. The
 * network may have it or not.
 *
 * `replies` is the file or the folder with the replies, and `credits` the file of `X402Credits`. If neither of them exists,
 * only a payment whose buyer has not come back shows here. `onBroken` is that of `readSales`.
 */
export async function readUndelivered({
  folder, replies = resolve('.runtime', 'replies.sqlite'), credits = resolve('.runtime', 'credits.sqlite'), onBroken,
} = {}) {
  const sales = readSent(folder, onBroken), files = [replies, credits].filter(existsSync), records = [];
  if (files.length === 0) return sales.filter(({ delivered, refund, isClosed }) => isClosed || (!delivered && refund === undefined));
  try {
    if (files.includes(replies)) records.push(await openReplies(replies));
    if (files.includes(credits)) records.push(new (await import('./x402-credits.js')).X402Credits(credits));
    const isKept = ({ transaction }) => records.some(record => record.has(transaction)), timeOf = ({ at }) => Date.parse(at);
    const begin = Math.min(...files.map(file => statSync(file).birthtimeMs - CLOCK_MS), ...sales.filter(isKept).slice(0, 1).map(timeOf));
    return sales.filter(sale => sale.isClosed || (sale.refund === undefined && (!sale.delivered || (timeOf(sale) >= begin && !isKept(sale)))));
  } finally { for (const record of records) record.close(); }
}

/**
 * The credits whose buyers can still ask for something, the oldest first: the `requests` of each and how many are `left`, together with its sale as `readSales` has it. If the
 * facilitator keeps its files elsewhere, only the `transaction` and perhaps the `payer` are known. `credits` is the file of `X402Credits`.
 */
export async function readUnusedCredits({ folder, credits = resolve('.runtime', 'credits.sqlite'), onBroken } = {}) {
  if (!existsSync(credits)) return [];
  const sales = readSent(folder, onBroken), placeOf = new Map(sales.map(({ transaction }, index) => [transaction, index]));
  const store = new (await import('./x402-credits.js')).X402Credits(credits);
  try {
    const order = ({ transaction }) => placeOf.get(transaction) ?? -1;
    return store.unused().map(credit => ({ ...sales[order(credit)], ...credit })).sort((a, b) => order(a) - order(b));
  } finally { store.close(); }
}
