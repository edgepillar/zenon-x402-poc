import { existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

import { readClosed, readRefunds } from './refunds.js';
import { appendLine, removeFolder } from './saved-file.js';

const PATIENCE_MS = 10_000, DAY_MS = 86_400_000, BATCH = 500;
/** The clocks of a shop and of the network differ a little. */
const CLOCK_MS = 60_000;

const subfolders = (folder, name) => (
  readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isDirectory() && name.test(entry.name)).map(entry => join(folder, entry.name))
);

/** One broken file must not hide all other sales. */
const warnOf = ({ path, transaction }) => process.emitWarning(`The file ${path} is broken, so the list does not show the payment ${transaction}`);

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const facilitatorFolder = () => resolve('.runtime', 'facilitator');

/** The sales that `compactSales` has made a line of, in a file for each month. A line that is not complete has its folder still. */
function readCompacted(folder) {
  const files = readdirSync(folder).filter(name => /^sales-\d{4}-\d\d\.jsonl$/.test(name));
  return files.flatMap(name => readFileSync(join(folder, name), 'utf8').split('\n').flatMap(line => {
    try { return line === '' ? [] : [JSON.parse(line)]; } catch { return []; }
  }));
}

/** The sales that have a folder of their own. */
function readJournals(folder, onBroken) {
  const paths = subfolders(folder, /^[0-9a-f]{2}$/).flatMap(part => subfolders(part, /^[0-9a-f]{64}$/)).map(path => join(path, 'settlement-journal.json')).filter(existsSync);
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
    ...(evidence == null ? { isUncertain: true } : {}),
  });
  // One file after the other, because a journal is much larger than its line in this list.
  return paths.flatMap(path => {
    let text;
    try { text = readFileSync(path, 'utf8'); } catch (error) {
      // `compactSales` has just made a line of it.
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    try { return Object.values(JSON.parse(text).records).map(toSale); } catch {
      // Each payment has a folder with its name.
      onBroken({ path, transaction: basename(dirname(path)) });
      return [];
    }
  });
}

/** Every payment that a facilitator has sent, the oldest first. One that it has not seen in a momentum is `isUncertain`. */
function readSent(folder = facilitatorFolder(), onBroken = warnOf) {
  if (!existsSync(folder)) return [];
  // The folders come first. If one of them goes away meanwhile, its line is there already.
  const journals = readJournals(folder, onBroken);
  return listOf(folder, readCompacted(folder), journals);
}

/** Payments in the same momentum have the same time. Their order must not change when one of them becomes a line. */
function listOf(folder, compacted, journals) {
  const refunds = readRefunds(folder), closed = readClosed(folder);
  // If a program has stopped between both, a sale has a line and its folder. The line is from before, so the folder comes second.
  const sales = new Map([...compacted, ...journals].map(sale => [sale.transaction, sale]));
  const withRefund = sale => (
    refunds.has(sale.transaction) ? { ...sale, refund: refunds.get(sale.transaction) } : closed.has(sale.transaction) ? { ...sale, isClosed: true } : sale
  );
  return [...sales.values()].map(withRefund).sort((a, b) => compare(a.at, b.at) || compare(a.transaction, b.transaction));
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
export const readUndelivered = async ({ folder, replies, credits, onBroken } = {}) => undeliveredOf(readSent(folder, onBroken), { replies, credits });

async function undeliveredOf(sales, { replies = resolve('.runtime', 'replies.sqlite'), credits = resolve('.runtime', 'credits.sqlite') }) {
  const files = [replies, credits].filter(existsSync), records = [];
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
  const unused = await unusedOf(credits);
  if (unused.length === 0) return [];
  const sales = readSent(folder, onBroken), placeOf = new Map(sales.map(({ transaction }, index) => [transaction, index]));
  const order = ({ transaction }) => placeOf.get(transaction) ?? -1;
  return unused.map(credit => ({ ...sales[order(credit)], ...credit })).sort((a, b) => order(a) - order(b));
}

async function unusedOf(credits) {
  if (!existsSync(credits)) return [];
  const store = new (await import('./x402-credits.js')).X402Credits(credits);
  try { return store.unused(); } finally { store.close(); }
}

/**
 * Makes one line of each sale that is older than so many `days`, and removes its folder with three files. All lists still have it. Nobody can use such
 * a payment again, because the facilitator refuses one that is already on the network.
 *
 * A sale keeps its folder if its buyer can still come back for something: those of `readUndelivered` and those with a credit that has requests left. So name the files
 * of the shop if they are elsewhere, and choose more `days` than the shop keeps its replies. A shop can go on meanwhile.
 *
 * Returns how many sales were `compacted`, and how many older ones have `kept` their folders.
 */
export async function compactSales({ folder = facilitatorFolder(), replies, credits = resolve('.runtime', 'credits.sqlite'), days, onBroken = warnOf } = {}) {
  if (!Number.isSafeInteger(days) || days < 1) throw new TypeError('days has to be a whole number, 1 or more');
  if (!existsSync(folder)) return { compacted: 0, kept: 0 };
  // A program that was stopped may have left these.
  for (const path of subfolders(folder, /^old-[0-9a-f]{64}$/)) rmSync(path, { recursive: true, force: true, maxRetries: 10 });
  const end = Date.now() - days * DAY_MS, journals = readJournals(folder, onBroken), lines = readCompacted(folder), old = journals.filter(({ at }) => Date.parse(at) < end);
  const open = new Set([...await undeliveredOf(listOf(folder, lines, journals), { replies, credits }), ...await unusedOf(credits)].map(({ transaction }) => transaction));
  const hasLine = new Set(lines.map(({ transaction }) => transaction)), done = old.filter(({ transaction }) => !open.has(transaction));
  let compacted = 0;
  for (let index = 0; index < done.length; index += BATCH) {
    const batch = done.slice(index, index + BATCH);
    for (const [month, sales] of Map.groupBy(batch.filter(({ transaction }) => !hasLine.has(transaction)), ({ at }) => at.slice(0, 7))) {
      appendLine(join(folder, `sales-${month}.jsonl`), sales.map(sale => JSON.stringify(sale)).join('\n'));
    }
    // The disk has the lines now.
    for (const { transaction } of batch) if (removeFolder(join(folder, transaction.slice(0, 2), transaction), join(folder, `old-${transaction}`))) compacted += 1;
  }
  return { compacted, kept: old.length - compacted };
}
