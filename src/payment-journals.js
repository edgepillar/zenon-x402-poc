import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { SettlementJournal, SettlementJournalError } from './settlement-journal.js';

/**
 * A settlement journal that gives each payment its own small journal.
 *
 * The plain journal reads or writes all its payments at every step. With a thousand of
 * them, one step already takes about a second. Here a step costs the same however many
 * payments there are, and nothing limits their number.
 *
 * The facilitator always asks for one transaction, so there is no list of all payments.
 */
export class PaymentJournals extends SettlementJournal {
  #of(transactionHash) {
    if (!/^[0-9a-f]{64}$/.test(transactionHash)) throw new SettlementJournalError('journal_record_invalid');
    return new SettlementJournal({
      directory: join(this.directory, transactionHash.slice(0, 2), transactionHash),
      allowedRoot: this.allowedRoot, clock: this.clock, maxRecords: 1,
    });
  }

  /** A question about an unknown payment leaves nothing behind. */
  #known(transactionHash) {
    const journal = this.#of(transactionHash);
    return existsSync(journal.directory) ? journal : null;
  }

  async putValidated(input) { return this.#of(input.transactionHash).putValidated(input); }

  async get(key, hash) { return await this.#known(hash)?.get(key, hash) ?? null; }

  async findByTransactionHash(hash) { return await this.#known(hash)?.findByTransactionHash(hash) ?? null; }

  async findTombstoneByTransactionHash(hash) {
    return await this.#known(hash)?.findTombstoneByTransactionHash(hash) ?? null;
  }

  async updateEvidence(key, hash, ...evidence) { return this.#of(hash).updateEvidence(key, hash, ...evidence); }

  async markDeliveryPending(key, hash, requirement) { return this.#of(hash).markDeliveryPending(key, hash, requirement); }

  async markDelivered(key, hash, response) { return this.#of(hash).markDelivered(key, hash, response); }

  async load() { throw new SettlementJournalError('journal_has_no_list'); }

  async list() { return this.load(); }

  async listReconciliationCandidates() { return this.load(); }
}
