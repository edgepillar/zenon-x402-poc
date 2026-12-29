import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { readRefunds } from './refunds.js';
import { appendLine } from './saved-file.js';
import { foldersOf } from './several-accounts.js';

const fileOf = folder => join(folder, 'purchases.jsonl');
const CHUNK = 1 << 20, NEW_LINE = 10;

/**
 * Keeps a payment that has an outcome, one line for each. The payment contains the secret
 * that ties it to its block, so the line also proves what the block paid for.
 */
export function keepPurchase(folder, payment, receipt) {
  const line = JSON.stringify({ at: new Date().toISOString(), payment, receipt });
  appendLine(fileOf(folder), line);
}

/** An incomplete line counts as none. */
function parse(line) {
  try { return [JSON.parse(line)]; } catch { return []; }
}

/** The lines of a file, the last one first. A busy wallet fills a file that is too large for the memory. */
function* linesFromEnd(path) {
  let end = statSync(path, { throwIfNoEntry: false })?.size ?? 0, rest = Buffer.alloc(0);
  if (end === 0) return;
  const file = openSync(path, 'r');
  try {
    while (end > 0) {
      const chunk = Buffer.alloc(Math.min(CHUNK, end));
      end -= chunk.length;
      readSync(file, chunk, 0, chunk.length, end);
      rest = Buffer.concat([chunk, rest]);
      for (let at = rest.lastIndexOf(NEW_LINE); at !== -1; at = rest.lastIndexOf(NEW_LINE)) {
        yield rest.toString('utf8', at + 1);
        rest = rest.subarray(0, at);
      }
    }
    yield rest.toString();
  } finally { closeSync(file); }
}

/** The payments with an outcome, the last one first. With a `text`, only those whose line has it. */
function* readKept(folder, text = '') {
  for (const line of linesFromEnd(fileOf(folder))) if (line.includes(text)) yield* parse(line);
}

// The payment was used, but the program does not have what it was for.
const USED = 'duplicate_settlement';
const outcomeOf = receipt => (receipt.success === true || receipt.errorReason === USED ? 'paid' : 'refused');

/** The last payment for an address that succeeded, or undefined. */
export function findPaid(folder, url) {
  for (const { payment, receipt } of readKept(folder, JSON.stringify(url))) {
    if (payment.resource.url === url && receipt.success === true) return payment;
  }
  return undefined;
}

/** True if the seller got this payment, whose `hash` is that of its block. */
export function isPaid(folder, hash) {
  for (const { payment, receipt } of readKept(folder, hash)) {
    if (payment.payload.transaction.hash === hash) return outcomeOf(receipt) === 'paid';
  }
  return false;
}

/**
 * What a wallet has paid for with all its accounts, the oldest first. `folder` is the one of the wallet.
 *
 * The `outcome` is `paid`, `refused` for the `reason` of the seller, or `open` as long as the
 * wallet does not know. A `paid` one with the reason `duplicate_settlement` was used, but its
 * reply got lost. With the reason `network_changed`, the network was reset before the wallet knew more.
 * One with a `refund` came back. One that `isOwed` was paid, but the program has got no complete reply for it. The texts come from the
 * seller.
 */
export function readPurchases(folder = resolve('.runtime', 'payments')) {
  if (!existsSync(folder)) return [];
  const refunds = readRefunds(folder), withRefund = ({ isOwed, ...purchase }) => ({
    ...purchase, ...refunds.has(purchase.transaction) ? { refund: refunds.get(purchase.transaction) } : isOwed ? { isOwed } : {},
  });
  return foldersOf(folder).flatMap(readAccount).map(withRefund).sort((a, b) => (a.at < b.at ? -1 : 1));
}

function readAccount(folder) {
  const open = readdirSync(folder).filter(name => name.endsWith('.json')).map(name => join(folder, name)).flatMap(path => (
    parse(readFileSync(path, 'utf8')).map(payment => ({ at: statSync(path).mtime.toISOString(), payment }))
  ));
  const show = ({ at, payment: { resource, accepted, payload }, receipt }) => ({
    at,
    outcome: receipt === undefined ? 'open' : outcomeOf(receipt),
    ...(receipt?.errorReason === undefined ? {} : { reason: receipt.errorReason }),
    url: resource.url,
    ...(resource.description === undefined ? {} : { description: resource.description }),
    amount: accepted.amount,
    asset: accepted.asset,
    payTo: accepted.payTo,
    transaction: payload.transaction.hash,
    genesis: accepted.extra?.zenonChain?.genesisMomentumHash,
  });
  const purchases = [...open.map(show), ...readKept(folder).map(show).toArray().reverse()], waiting = new Set(open.filter(({ at }) => Date.parse(at) === 0).map(({ payment }) => payment.payload.transaction.hash));
  // If the reply to a paid one broke off or the seller failed, the wallet keeps its file for the next request and gives it the time 0. A
  // program that stopped in between has also left a line and the file.
  const isOwed = ({ outcome, reason, transaction }) => outcome === 'paid' && (waiting.has(transaction) || reason === USED);
  return [...new Map(purchases.map(purchase => [purchase.transaction, { ...purchase, isOwed: isOwed(purchase) }])).values()];
}
