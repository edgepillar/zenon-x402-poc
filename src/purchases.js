import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { writeToDisk } from './saved-file.js';

const fileOf = folder => join(folder, 'purchases.jsonl');

/** True if the last line is incomplete, for example because the disk was full. */
function isTorn(path) {
  const size = statSync(path, { throwIfNoEntry: false })?.size ?? 0, last = Buffer.alloc(1);
  if (size === 0) return false;
  const file = openSync(path, 'r');
  try { readSync(file, last, 0, 1, size - 1); } finally { closeSync(file); }
  return last.toString() !== '\n';
}

/**
 * Keeps a payment that has an outcome, one line for each. The payment contains the secret
 * that ties it to its block, so the line also proves what the block paid for.
 */
export function keepPurchase(folder, payment, receipt) {
  const line = JSON.stringify({ at: new Date().toISOString(), payment, receipt });
  writeToDisk(fileOf(folder), `${isTorn(fileOf(folder)) ? '\n' : ''}${line}\n`, 'a');
}

/** An incomplete line counts as none. */
function parse(line) {
  try { return [JSON.parse(line)]; } catch { return []; }
}

const readKept = folder => (existsSync(fileOf(folder)) ? readFileSync(fileOf(folder), 'utf8').split('\n').flatMap(parse) : []);

/** The last payment for an address that succeeded, or undefined. */
export function findPaid(folder, url) {
  return readKept(folder).findLast(({ payment, receipt }) => payment.resource.url === url && receipt.success === true)?.payment;
}

/**
 * What a wallet has paid for, the oldest first. `folder` is the one of the wallet.
 *
 * The `outcome` is `paid`, `refused` for the `reason` of the seller, or `open` as long as the
 * wallet does not know. A `paid` one with the reason `duplicate_settlement` was used, but its
 * reply got lost. With the reason `network_changed`, the network was reset before the wallet knew more.
 * The texts come from the seller.
 */
export function readPurchases(folder = resolve('.runtime', 'payments')) {
  if (!existsSync(folder)) return [];
  const open = readdirSync(folder).filter(name => name.endsWith('.json')).map(name => join(folder, name)).flatMap(path => (
    parse(readFileSync(path, 'utf8')).map(payment => ({ at: statSync(path).mtime.toISOString(), payment }))
  ));
  const purchases = [...open, ...readKept(folder)].map(({ at, payment: { resource, accepted, payload }, receipt }) => ({
    at,
    outcome: receipt === undefined ? 'open' : receipt.success === true || receipt.errorReason === 'duplicate_settlement' ? 'paid' : 'refused',
    ...(receipt?.errorReason === undefined ? {} : { reason: receipt.errorReason }),
    url: resource.url,
    ...(resource.description === undefined ? {} : { description: resource.description }),
    amount: accepted.amount,
    asset: accepted.asset,
    payTo: accepted.payTo,
    transaction: payload.transaction.hash,
    genesis: accepted.extra?.zenonChain?.genesisMomentumHash,
  }));
  // A program that stopped in between has left a line and the file.
  return [...new Map(purchases.map(purchase => [purchase.transaction, purchase])).values()]
    .sort((a, b) => (a.at < b.at ? -1 : 1));
}
