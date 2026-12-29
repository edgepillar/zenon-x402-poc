import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const POOR_MS = 60_000;

/** Every account but the first one of a wallet has a folder of its own inside of `folder`. */
export const folderOf = (folder, index) => join(folder, `account-${index}`);

/** The folder of a wallet and those of its other accounts. */
export const foldersOf = folder => [folder, ...readdirSync(folder, { withFileTypes: true })
  .filter(entry => entry.isDirectory() && /^account-\d+$/.test(entry.name)).map(({ name }) => join(folder, name))];

/**
 * Several accounts of one wallet that pay at the same time. A Zenon account pays for one thing after the other,
 * because each of its blocks builds on the one before.
 *
 * `accounts` are `StoredZenonPayments`, each with its own account and folder. This has the same methods. A
 * resource with a payment that has no outcome yet gets this payment again, from the account that made it. So nothing
 * is paid twice, as with one account. Everything else goes to an account that is free, and best to one whose last
 * payment was refused: its next block takes the place of that payment, which its seller could otherwise still use. An
 * account without enough coins is asked last for a minute.
 */
export class SeveralAccounts {
  #accounts;
  #ofPayer = new Map();

  constructor(accounts) {
    this.#accounts = accounts.map(payments => ({ payments, waiting: 0, poorAt: -Infinity, isRefused: false }));
  }

  /** The best account for a new payment: one that has coins and nothing to do. */
  #next(accounts) {
    const now = performance.now(), isPoor = ({ poorAt }) => now - poorAt < POOR_MS;
    const load = account => (isPoor(account) ? 1_000 : 0) + account.waiting + (account.payments.isBusy() ? 1 : 0) - (account.isRefused ? 0.5 : 0);
    return accounts.map(account => ({ account, load: load(account) })).reduce((best, other) => (other.load < best.load ? other : best)).account;
  }

  async createPaymentPayload(paymentRequired, accepted = paymentRequired.accepts[0]) {
    // This one may turn out to be good for nothing any more. Then any account can sign the new payment.
    let account = this.#accounts.find(({ payments }) => payments.isWaiting(paymentRequired.resource, accepted));
    for (const left = new Set(this.#accounts); ; account = undefined) {
      account ??= this.#next([...left]);
      left.delete(account);
      try { return await this.#pay(account, paymentRequired, accepted); } catch (error) {
        if (error.code !== 'insufficient_payer_balance') throw error;
        account.poorAt = performance.now();
        if (left.size === 0) throw error;
      }
    }
  }

  async paidBefore(challenge) {
    for (const account of this.#accounts) {
      const payment = await account.payments.paidBefore(challenge);
      if (payment === null) continue;
      this.#ofPayer.set(payment.payload.transaction.address, account);
      return payment;
    }
    return null;
  }

  async #pay(account, paymentRequired, accepted) {
    account.waiting += 1;
    try {
      const payment = await account.payments.createPaymentPayload(paymentRequired, accepted);
      this.#ofPayer.set(payment.payload.transaction.address, account);
      Object.assign(account, { poorAt: -Infinity, isRefused: false });
      return payment;
    } finally { account.waiting -= 1; }
  }

  #of({ payload: { transaction: { address } } }) { return this.#ofPayer.get(address).payments; }

  goesOn(payment) { this.#of(payment).goesOn(payment); }

  close() { for (const { payments } of this.#accounts) payments.close(); }

  isEarlier(payment) { return this.#of(payment).isEarlier(payment); }

  isReplaced(payment) { return this.#of(payment).isReplaced(payment); }

  unfinished(payment) { return this.#of(payment).unfinished(payment); }

  async finish(payment, receipt) {
    const account = this.#ofPayer.get(payment.payload.transaction.address);
    await account.payments.finish(payment, receipt);
    account.isRefused = receipt?.success === false && account.payments.unfinished(payment) === null;
  }

  async delivered(payment) { return this.#of(payment).delivered(payment); }

  reopen(payment) { this.#of(payment).reopen(payment); }

  undelivered(payment) { this.#of(payment).undelivered(payment); }

  reopenLast(url) {
    for (const { payments } of this.#accounts) {
      const payment = payments.reopenLast(url);
      if (payment !== undefined) return payment;
    }
    return undefined;
  }
}
