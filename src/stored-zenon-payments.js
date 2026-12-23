import {
  closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { paymentIntentDigest, sha256Hex } from './canonical.js';
import { SpendingLimits } from './spending-limits.js';

// After these answers the same payment can still succeed.
const UNDECIDED = ['settlement_pending', 'unexpected_verify_error', 'unexpected_settle_error'];
// A seller has usually answered long before.
const WAIT_MS = 90_000;
const PAUSE_MS = 500;

/**
 * A wallet that keeps each payment in a file from its signature to its outcome.
 *
 * Until then a resource gets the same payment, also after a restart. So a program that
 * loses its connection or stops after it has paid never pays twice. Put this around an
 * `ExactZenonClient`. The files belong to the folder in which the program starts, not to
 * this package, because a new installation would delete them.
 *
 * Each block of a Zenon account builds on the one before it. If a program pays for several
 * resources at once, each payment therefore waits for the outcome of the one before.
 *
 * `limits` says what the wallet may spend, as `SpendingLimits` describes. Without it, the
 * wallet pays whatever a seller asks.
 */
export class StoredZenonPayments {
  #client;
  #folder;
  #limits;
  #turn = Promise.resolve();

  constructor(client, { folder = resolve('.runtime', 'payments'), limits } = {}) {
    this.#client = client;
    this.#folder = folder;
    if (limits !== undefined) this.#limits = new SpendingLimits(limits, join(folder, 'spending.sqlite'));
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
    const payment = await this.#keptFor(paymentRequired, accepted);
    if (payment !== null) return payment;
    const turn = this.#turn.then(() => this.#create(paymentRequired, accepted));
    this.#turn = turn.catch(() => {});
    return turn;
  }

  /** The unfinished payment for this offer, or null. */
  async #keptFor(paymentRequired, accepted) {
    const { path, stored } = this.#find(paymentRequired.resource);
    if (stored === null) return null;
    const { intentDigest, salt } = stored.payload;
    if (intentDigest === paymentIntentDigest(paymentRequired, accepted, salt)) return stored;
    if (await this.#mayBePublished(stored)) {
      throw new Error(`The offer has changed since the payment in ${path}. Ask the seller before you delete it to pay anew`);
    }
    await this.#limits?.finish(path, { success: false });
    rmSync(path);
    return null;
  }

  async #create(paymentRequired, accepted) {
    const payment = await this.#keptFor(paymentRequired, accepted), { path } = this.#find(paymentRequired.resource);
    if (payment !== null) return payment;
    mkdirSync(this.#folder, { recursive: true, mode: 0o700 });
    const isRecent = name => name.endsWith('.json')
      && Date.now() - (statSync(join(this.#folder, name), { throwIfNoEntry: false })?.mtimeMs ?? 0) < WAIT_MS;
    const deadline = performance.now() + WAIT_MS;
    while (performance.now() < deadline && readdirSync(this.#folder).some(isRecent)) await sleep(PAUSE_MS);
    const reservation = await this.#limits?.reserve(accepted) ?? null;
    try {
      const created = await this.#client.createPaymentPayload(paymentRequired, accepted);
      this.#limits?.sign(reservation, path);
      this.#keep(path, created);
      return created;
    } catch (error) {
      this.#limits?.cancel(reservation);
      throw error;
    }
  }

  /** Nobody has seen the payment yet. It must not leave this process without its file. */
  #keep(path, payment) {
    const file = openSync(path, 'wx', 0o600);
    try {
      writeFileSync(file, JSON.stringify(payment));
      fsyncSync(file);
    } catch (error) {
      rmSync(path);
      throw error;
    } finally { closeSync(file); }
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
    if (path === null) return;
    await this.#limits?.finish(path, receipt);
    rmSync(path);
  }
}
