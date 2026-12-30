import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { appendLine } from './saved-file.js';

/** What a facilitator says about a used payment that went back. Whoever has the money again gets nothing for it. */
export const WENT_BACK = 'the payment went back to its buyer';

const fileOf = folder => join(folder, 'refunds.jsonl');

/** All notes of this folder. An incomplete line counts as none. */
function readNotes(folder) {
  const lines = existsSync(fileOf(folder)) ? readFileSync(fileOf(folder), 'utf8').split('\n') : [];
  return lines.flatMap(line => {
    try {
      const { payment, refund } = JSON.parse(line);
      return [{ payment, refund }];
    } catch { return []; }
  });
}

/** The refund of each payment that somebody has noted in this folder, by the hash of the payment. */
export const readRefunds = folder => new Map(readNotes(folder).filter(({ refund }) => refund !== undefined).map(({ payment, refund }) => [payment, refund]));

/** The payments that are good for nothing any more: they went back, or somebody has begun to send them back. */
export const readClosed = folder => new Set(readNotes(folder).map(({ payment }) => payment));

/** Notes that a payment is about to go back. This comes before the money, or its buyer could use the payment until the network has the refund. */
export function closePayment(folder, payment) {
  if (!readClosed(folder).has(payment)) appendLine(fileOf(folder), JSON.stringify({ at: new Date().toISOString(), payment }));
}

/** Notes that a payment went back, for the list of a shop or of a buyer. Both are hashes of blocks. */
export function keepRefund(folder, payment, refund) {
  if (readRefunds(folder).get(payment) === refund) return;
  appendLine(fileOf(folder), JSON.stringify({ at: new Date().toISOString(), payment, refund }));
}
