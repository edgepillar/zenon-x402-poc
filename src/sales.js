import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const subfolders = (folder, name) => (
  readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isDirectory() && name.test(entry.name)).map(entry => join(folder, entry.name))
);

/**
 * The payments that a facilitator has seen in a momentum, the oldest first. `folder` is the one
 * of the facilitator, with a journal for each payment as `PaymentJournals` keeps it.
 *
 * The buyer of a payment that is not `delivered` has not come back for the reply yet.
 */
export function readSales(folder = resolve('.runtime', 'facilitator')) {
  if (!existsSync(folder)) return [];
  const paths = subfolders(folder, /^[0-9a-f]{2}$/).flatMap(part => subfolders(part, /^[0-9a-f]{64}$/))
    .map(path => join(path, 'settlement-journal.json')).filter(existsSync);
  return paths.flatMap(path => Object.values(JSON.parse(readFileSync(path, 'utf8')).records))
    .filter(({ momentumEvidence }) => momentumEvidence != null)
    .map(({ momentumEvidence: { confirmationDetail }, resourceIdentity, signedAccountBlock, ...record }) => ({
      at: new Date(confirmationDetail.momentumTimestamp * 1_000).toISOString(),
      delivered: record.deliveryState !== 'NONE',
      url: resourceIdentity.url,
      ...(resourceIdentity.description === undefined ? {} : { description: resourceIdentity.description }),
      amount: signedAccountBlock.amount,
      asset: signedAccountBlock.tokenStandard,
      payTo: signedAccountBlock.toAddress,
      payer: record.payer,
      transaction: record.transactionHash,
    }))
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}
