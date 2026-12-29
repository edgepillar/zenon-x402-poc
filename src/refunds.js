import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { appendLine } from './saved-file.js';

/** What a facilitator says about a used payment that went back. Whoever has the money again gets nothing for it. */
export const WENT_BACK = 'the payment went back to its buyer';

const fileOf = folder => join(folder, 'refunds.jsonl');

/** The refund of each payment that somebody has noted in this folder, by the hash of the payment. An incomplete line counts as none. */
export function readRefunds(folder) {
  const lines = existsSync(fileOf(folder)) ? readFileSync(fileOf(folder), 'utf8').split('\n') : [];
  return new Map(lines.flatMap(line => {
    try {
      const { payment, refund } = JSON.parse(line);
      return [[payment, refund]];
    } catch { return []; }
  }));
}

/** Notes that a payment went back, for the list of a shop or of a buyer. Both are hashes of blocks. */
export function keepRefund(folder, payment, refund) {
  if (readRefunds(folder).get(payment) === refund) return;
  appendLine(fileOf(folder), JSON.stringify({ at: new Date().toISOString(), payment, refund }));
}
