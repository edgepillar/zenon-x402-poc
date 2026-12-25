import { existsSync } from 'node:fs';
import { mkdir, open, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { DELIVERY_STATES, SettlementJournal, SettlementJournalError } from './settlement-journal.js';

// A change of a journal takes a few milliseconds. After this time, its process must have been stopped.
const LOCK_MS = 10_000;

/** Creates a file. Of several processes that try it at the same moment, only one gets `true`. */
async function isFirst(path) {
  try {
    await (await open(path, 'wx', 0o600)).close();
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  }
}

/** Waits until no other process works on the same journal. */
async function acquire(lock) {
  for (const deadline = performance.now() + 3 * LOCK_MS; ;) {
    try { return await (await open(lock, 'wx', 0o600)).close(); } catch (error) {
      // Windows says EPERM while another process removes the file.
      if (!['EEXIST', 'EPERM'].includes(error.code) || performance.now() > deadline) throw error;
    }
    // If the file is gone, the other process has finished. Somebody else may have the next one already.
    const made = await stat(lock).then(({ mtimeMs }) => mtimeMs, () => Infinity);
    if (Date.now() - made > LOCK_MS) await rm(lock, { force: true });
    await sleep(3);
  }
}

/**
 * A settlement journal that gives each payment its own small journal.
 *
 * The plain journal reads or writes all its payments at every step. With a thousand of
 * them, one step already takes about a second. Here a step costs the same however many
 * payments there are, and nothing limits their number.
 *
 * The facilitator always asks for one transaction, so there is no list of all payments.
 * Several processes of one computer can share the directory.
 */
export class PaymentJournals extends SettlementJournal {
  #of(transactionHash) {
    if (!/^[0-9a-f]{64}$/.test(transactionHash)) throw new SettlementJournalError('journal_record_invalid');
    return new SettlementJournal({
      directory: join(this.directory, transactionHash.slice(0, 2), transactionHash),
      allowedRoot: this.allowedRoot, clock: this.clock, maxRecords: 1,
    });
  }

  /**
   * A question about an unknown payment leaves nothing behind. It does not take a turn, so it must not
   * open a journal without its file: that would write an empty one, perhaps over the first record of
   * another process.
   */
  #known(transactionHash) {
    const journal = this.#of(transactionHash);
    return existsSync(join(journal.directory, 'settlement-journal.json')) ? journal : null;
  }

  /**
   * Each step reads a journal, changes it and writes it back. Two processes at the same time could
   * write over what the other one has just added, so they take turns.
   */
  async #change(transactionHash, change) {
    const journal = this.#of(transactionHash), locks = join(this.directory, 'locks'), lock = join(locks, transactionHash);
    await mkdir(locks, { recursive: true, mode: 0o700 });
    await acquire(lock);
    try { return await change(journal); } finally { await rm(lock, { force: true }); }
  }

  async putValidated(input) { return this.#change(input.transactionHash, journal => journal.putValidated(input)); }

  async get(key, hash) { return await this.#known(hash)?.get(key, hash) ?? null; }

  async findByTransactionHash(hash) { return await this.#known(hash)?.findByTransactionHash(hash) ?? null; }

  async findTombstoneByTransactionHash(hash) {
    return await this.#known(hash)?.findTombstoneByTransactionHash(hash) ?? null;
  }

  async updateEvidence(key, hash, state, evidence, options) {
    return this.#change(hash, async journal => {
      const record = await journal.get(key, hash), known = record?.momentumEvidence?.confirmationDetail;
      // Meanwhile another process has let the payment succeed, or it has seen more confirmations.
      if (record !== null && record.deliveryState !== DELIVERY_STATES.NONE) return record;
      const seen = evidence?.confirmationDetail;
      if (known !== undefined && seen?.momentumHash === known.momentumHash && seen.numConfirmations <= known.numConfirmations) return record;
      return journal.updateEvidence(key, hash, state, evidence, options);
    });
  }

  /**
   * A payment must never count twice, not even if a process takes over the lock of another one
   * that is only very slow. So a file also decides who was the first.
   */
  async markDeliveryPending(key, hash, ...claim) {
    return this.#change(hash, async journal => {
      const claimed = join(journal.directory, 'claimed'), isOurs = await isFirst(claimed);
      try {
        const record = await journal.markDeliveryPending(key, hash, ...claim);
        return { ...record, deliveryClaimed: record.deliveryClaimed && isOurs };
      } catch (error) {
        // Nobody has the claim, for example because the disk is full. The buyer can try it again.
        if (isOurs) await rm(claimed, { force: true });
        throw error;
      }
    });
  }

  async markDelivered(key, hash, response) {
    return this.#change(hash, journal => journal.markDelivered(key, hash, response));
  }

  async load() { throw new SettlementJournalError('journal_has_no_list'); }

  async list() { return this.load(); }

  async listReconciliationCandidates() { return this.load(); }
}
