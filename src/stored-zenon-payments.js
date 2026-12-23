import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { paymentIntentDigest, sha256Hex } from './canonical.js';

// After these answers the same payment can still succeed.
const UNDECIDED = ['settlement_pending', 'unexpected_verify_error', 'unexpected_settle_error'];

/**
 * A wallet that keeps each payment in a file from its signature to its outcome.
 *
 * Until then a resource gets the same payment, also after a restart. So a program that
 * loses its connection or stops after it has paid never pays twice. Put this around an
 * `ExactZenonClient`. The files belong to the folder in which the program starts, not to
 * this package, because a new installation would delete them.
 */
export class StoredZenonPayments {
  #client;
  #folder;

  constructor(client, folder = resolve('.runtime', 'payments')) {
    this.#client = client;
    this.#folder = folder;
    const capabilities = Object.getOwnPropertyDescriptor(client, 'paymentCapabilities');
    if (capabilities) Object.defineProperty(this, 'paymentCapabilities', capabilities);
  }

  #find({ url }) {
    const path = join(this.#folder, `${sha256Hex(url)}.json`);
    return { path, stored: existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null };
  }

  /** Without an answer of the node, a payment counts as published. */
  async #mayBePublished(payment) { return this.#client.isPublished(payment).catch(() => true); }

  async createPaymentPayload(paymentRequired, accepted = paymentRequired.accepts[0]) {
    const { path, stored } = this.#find(paymentRequired.resource);
    if (stored !== null) {
      const { intentDigest, salt } = stored.payload;
      if (intentDigest === paymentIntentDigest(paymentRequired, accepted, salt)) return stored;
      if (await this.#mayBePublished(stored)) {
        throw new Error(`The offer has changed since the payment in ${path}. Ask the seller before you delete it to pay anew`);
      }
      rmSync(path);
    }
    mkdirSync(this.#folder, { recursive: true, mode: 0o700 });
    const payment = await this.#client.createPaymentPayload(paymentRequired, accepted);
    // Nobody has seen the payment yet. It must not leave this process without its file.
    const file = openSync(path, 'wx', 0o600);
    try {
      writeFileSync(file, JSON.stringify(payment));
      fsyncSync(file);
    } catch (error) {
      rmSync(path);
      throw error;
    } finally { closeSync(file); }
    return payment;
  }

  /** The file of a payment that has no outcome yet, or null. */
  unfinished({ resource, payload: { transaction: { hash } } }) {
    const { path, stored } = this.#find(resource);
    return stored?.payload.transaction.hash === hash ? path : null;
  }

  /**
   * Takes the receipt of the server. The file goes if the payment succeeded, or if the
   * server refused it and the network does not have it. Then the resource can be paid again.
   */
  async finish(payment, receipt) {
    if (receipt?.success !== true) {
      if (receipt?.errorReason === undefined || receipt.retrySamePayment === true) return;
      if (UNDECIDED.includes(receipt.errorReason) || await this.#mayBePublished(payment)) return;
    }
    const path = this.unfinished(payment);
    if (path !== null) rmSync(path);
  }
}
