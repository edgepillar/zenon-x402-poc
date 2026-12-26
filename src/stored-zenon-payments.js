import {
  closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync,
} from 'node:fs';
import { hostname } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { paymentIntentDigest, sha256Hex } from './canonical.js';
import { isWithoutAnswer } from './live-runtime.js';
import { findPaid, keepPurchase, readPurchases } from './purchases.js';
import { SpendingLimits } from './spending-limits.js';

const UNDECIDED = ['settlement_pending', 'unexpected_verify_error', 'unexpected_settle_error'];

/**
 * True if the same payment can still succeed after this answer. A refusal has a name, such as
 * `insufficient_funds`. Another text only tells that something broke, for example `fetch failed`
 * when a shop cannot reach its facilitator. The facilitator may still send the payment.
 */
export const isUndecided = reason => UNDECIDED.includes(reason) || !/^[a-z][a-z0-9_]*$/.test(reason);

// The seller has the money and gives nothing more for it, for example because its reply got lost.
const USED = 'duplicate_settlement';
// The account is not in the state that the payment needs. Usually another block has taken its place.
const MOVED_ON = 'invalid_exact_zenon_chain_state';
const MOMENTUMS_MS = 30_000; // Two momentums, even if one of them comes late.
// A seller has usually answered long before.
const WAIT_MS = 90_000;
const NODE_MS = 20_000; // For a node that does not answer.
const PAUSE_MS = 500;
const CREATE_MS = 5_000; // Creating a small file never takes that long.

/** The payment in a file, or null. A program that stopped while it wrote the file has left an incomplete one. */
function readPayment(path) {
  if (!existsSync(path)) return null;
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

const OWNER = `${process.pid} ${hostname()}`;

const ageOf = file => Date.now() - (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0);

/** True if a program of this computer has made the file and has ended since then. */
function isAbandoned(path) {
  let owner = '';
  try { owner = readFileSync(path, 'utf8'); } catch { /* Somebody has just removed it. */ }
  // It ended, or its disk was full, before it could write its name.
  if (owner === '') return ageOf(path) > CREATE_MS;
  const [pid, host] = owner.split(' ');
  if (host !== hostname()) return false;
  try { process.kill(Number(pid), 0); } catch (error) { return error.code === 'ESRCH'; }
  return false;
}

/** Creates a file. Of several programs that try it at the same moment, only one gets `true`. */
function isFirst(path) {
  let file;
  try { file = openSync(path, 'wx', 0o600); } catch (error) {
    // Windows says EPERM while another program removes the file.
    if (['EEXIST', 'EPERM'].includes(error.code)) return false;
    throw error;
  }
  try {
    writeFileSync(file, OWNER);
    return true;
  } catch (error) {
    // The disk is full. Nobody could see whose file it is, so everybody would wait for it.
    rmSync(path);
    throw error;
  } finally { closeSync(file); }
}

/**
 * A wallet that keeps each payment in a file from its signature to its outcome.
 *
 * Until then a resource gets the same payment, also after a restart. So a program that
 * loses its connection or stops after it has paid never pays twice. Put this around an
 * `ExactZenonClient`. The files belong to the folder in which the program starts, not to
 * this package, because a new installation would delete them. `readPurchases` lists what the
 * wallet has paid for.
 *
 * Requests at the same time get a payment each, also for the same address, because they can
 * have different contents. They take turns: each block of a Zenon account builds on the one
 * before it, so a payment waits for the outcome of the one before. Programs that share the
 * folder take turns as well.
 *
 * `limits` says what the wallet may spend, as `SpendingLimits` describes. Without it, the
 * wallet pays whatever a seller asks. `onPaid` gets the block of each payment that succeeded.
 */
export class StoredZenonPayments {
  #client;
  #folder;
  #limits;
  #onPaid;
  #turn = Promise.resolve();
  // Payments of requests that have no answer yet, with the time at which they started.
  #inUse = new Map();
  #replaced = new Set();
  // Payments with an outcome that could not be written down yet, with this outcome.
  #unwritten = new Map();

  constructor(client, { folder = resolve('.runtime', 'payments'), limits, onPaid = () => {} } = {}) {
    this.#client = client;
    this.#folder = folder;
    this.#onPaid = onPaid;
    if (limits !== undefined) this.#limits = new SpendingLimits(limits, join(folder, 'spending.sqlite'));
    const capabilities = Object.getOwnPropertyDescriptor(client, 'paymentCapabilities');
    if (capabilities) Object.defineProperty(this, 'paymentCapabilities', capabilities);
  }

  #find({ url }, offer) {
    // Tools of different MCP servers can have the same address.
    const path = join(this.#folder, `${sha256Hex(url.startsWith('mcp:') ? `${url} ${offer.payTo}` : url)}.json`);
    return { path, stored: readPayment(path) };
  }

  /** As `ExactZenonClient.placeOf` describes. Without an answer of the node, a payment counts as published. */
  async #placeOf(payment) { return this.#client.placeOf(payment).catch(() => 'published'); }

  /**
   * The payment is for another network than the one in the settings of this wallet, usually because
   * the public testnet was reset. No offer of a seller changes this.
   */
  #isElsewhere({ accepted: { extra: { zenonChain } } }) {
    const { operatorTrustedChainProfile: own } = this.#client;
    return own !== undefined && own.genesisMomentumHash !== zenonChain.genesisMomentumHash;
  }

  #isInUse(path) { return performance.now() - (this.#inUse.get(path) ?? -Infinity) < WAIT_MS; }

  async createPaymentPayload(paymentRequired, accepted = paymentRequired.accepts[0]) {
    await this.#writeOutcomes();
    const { path, stored } = this.#find(paymentRequired.resource, accepted);
    if (stored !== null && !this.#isInUse(path)) {
      // An earlier request has ended without an outcome. Its payment is still good.
      this.#inUse.set(path, performance.now());
      let payment = null;
      try { payment = await this.#keptFor(paymentRequired, accepted); }
      finally { if (payment === null) this.#inUse.delete(path); }
      if (payment !== null) return payment;
    }
    const turn = this.#turn.then(() => this.#create(paymentRequired, accepted));
    this.#turn = turn.catch(() => {});
    return turn;
  }

  /** The unfinished payment for this offer, or null. */
  async #keptFor(paymentRequired, accepted) {
    const { path, stored } = this.#find(paymentRequired.resource, accepted);
    if (stored === null) {
      if (existsSync(path)) {
        // An incomplete payment has never left its program, so it costs nothing.
        await this.#limits?.cancelFile(path);
        rmSync(path);
      }
      return null;
    }
    const { intentDigest, salt } = stored.payload, isForOffer = intentDigest === paymentIntentDigest(paymentRequired, accepted, salt);
    const place = !isForOffer && this.#isElsewhere(stored) ? 'elsewhere' : await this.#placeOf(stored);
    if (place !== 'replaced' && isForOffer) return stored;
    if (!this.#isPaid(stored)) {
      if (place === 'published') {
        throw new Error(`The offer has changed since the payment in ${path}. Ask the seller before you delete it to pay anew`);
      }
      // Nobody will ever know what became of it.
      if (place === 'elsewhere') keepPurchase(this.#folder, stored, { success: false, errorReason: 'network_changed' });
    }
    await this.#release(path, place);
    rmSync(path);
    return null;
  }

  /** The wallet has a receipt for the payment. It only wanted the reply once more. */
  #isPaid({ payload: { transaction: { hash } } }) {
    return readPurchases(this.#folder).some(({ transaction, outcome }) => transaction === hash && outcome === 'paid');
  }

  /** Call this before the file goes. A replaced payment will never cost anything. */
  async #release(path, place) { return place === 'replaced' ? this.#limits?.cancelFile(path) : this.#limits?.finish(path); }

  async #create(paymentRequired, accepted) {
    mkdirSync(this.#folder, { recursive: true, mode: 0o700 });
    const { path } = this.#find(paymentRequired.resource, accepted);
    for (let failedAt; ;) {
      const turn = await this.#takeTurn(path);
      try {
        const payment = await this.#keptFor(paymentRequired, accepted) ?? await this.#sign(path, paymentRequired, accepted);
        this.#inUse.set(path, performance.now());
        return payment;
      } catch (error) {
        failedAt ??= performance.now();
        // Something else has used the wallet, for example an app. Its block needs a momentum first. Or the
        // node did not answer, or its price for Plasma has just risen. No payment has left this program, so
        // it can sign another one.
        const patience = error.code === 'payer_block_unconfirmed' ? WAIT_MS
          : isWithoutAnswer(error) || error.code === 'insufficient_plasma' ? NODE_MS : 0;
        if (performance.now() >= failedAt + patience) throw error;
      } finally { rmSync(turn, { force: true }); }
      await sleep(PAUSE_MS);
    }
  }

  /**
   * Waits until no other payment needs the account. Only the program that has created the file
   * `turn` may look at the payments and sign. Whoever has not finished after a while has stopped,
   * also on another computer or in another container.
   */
  async #takeTurn(path) {
    const turn = join(this.#folder, 'turn');
    const isRecent = file => ageOf(file) < WAIT_MS;
    const isWaiting = file => isRecent(file) && readPayment(file) !== null;
    const isFree = () => !this.#isInUse(path)
      && !readdirSync(this.#folder).some(name => name.endsWith('.json') && isWaiting(join(this.#folder, name)));
    for (;;) {
      await this.#writeOutcomes();
      if (!isRecent(turn) || isAbandoned(turn)) rmSync(turn, { force: true });
      if (isFirst(turn)) {
        if (isFree()) return turn;
        rmSync(turn, { force: true });
      }
      await sleep(PAUSE_MS);
    }
  }

  async #sign(path, paymentRequired, accepted) {
    const reservation = await this.#limits?.reserve(accepted) ?? null;
    try {
      const payment = await this.#client.createPaymentPayload(paymentRequired, accepted);
      this.#limits?.sign(reservation, path);
      this.#keep(path, payment);
      return payment;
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

  /** Another block of the account has taken the place of the payment, so it never costs anything. */
  isReplaced({ payload: { transaction: { hash } } }) { return this.#replaced.has(hash); }

  /** The file of a payment that has no outcome yet, or null. */
  unfinished({ resource, accepted, payload: { transaction: { hash } } }) {
    const { path, stored } = this.#find(resource, accepted);
    return stored?.payload.transaction.hash === hash ? path : null;
  }

  /**
   * The request with this payment has ended, with the receipt of the server if there is one.
   * The file goes if the payment succeeded, or if the server refused it and the network does
   * not have it. It also goes if another block of the account has taken its place, or if the
   * server says that the payment was used. Then the resource can be paid again. Otherwise the
   * next request uses the same payment.
   */
  async finish(payment, receipt) {
    const { path } = this.#find(payment.resource, payment.accepted);
    try {
      if (this.unfinished(payment) === null) return;
      let place = null;
      if (receipt?.success !== true && receipt?.errorReason !== USED) {
        if (receipt?.errorReason === undefined) return;
        const canSucceed = receipt.retrySamePayment === true || isUndecided(receipt.errorReason);
        const deadline = performance.now() + (receipt.errorReason === MOVED_ON ? MOMENTUMS_MS : 0);
        // The block that has taken the place may still wait for its momentum. The payment itself may too.
        for (;;) {
          place = await this.#placeOf(payment);
          if (place !== 'open' || performance.now() > deadline) break;
          await sleep(PAUSE_MS);
        }
        if (place === 'published' || (place === 'open' && canSucceed)) return;
        if (place === 'replaced') this.#replaced.add(payment.payload.transaction.hash);
      }
      this.#unwritten.set(path, { place, receipt });
      // The buyer has paid, so a full disk must not cost the reply too.
      await this.#writeOutcomes().catch(error => process.emitWarning(`The wallet will note the payment in ${path} later: ${error.message}`));
      if (receipt.success === true) this.#onPaid(payment.payload.transaction);
    } finally { this.#inUse.delete(path); }
  }

  /**
   * The seller has delivered, but its receipt is missing or unreadable. A proxy may have removed it.
   * Returns whether the network has the payment, which is an outcome too.
   */
  async delivered(payment) {
    if (await this.#placeOf(payment) !== 'published') return false;
    await this.finish(payment, { success: true, transaction: payment.payload.transaction.hash, network: payment.accepted.network });
    return true;
  }

  /** Before that, the wallet signs no other payment. If the program ends, the next one uses the same payment again. */
  async #writeOutcomes() {
    for (const [path, outcome] of this.#unwritten) {
      this.#unwritten.delete(path);
      if (!existsSync(path)) continue;
      try {
        await this.#release(path, outcome.place);
        keepPurchase(this.#folder, JSON.parse(readFileSync(path, 'utf8')), outcome.receipt);
        rmSync(path);
      } catch (error) {
        this.#unwritten.set(path, outcome);
        throw error;
      }
    }
  }

  /**
   * The reply to a payment that succeeded got lost on its way. The next request uses the same
   * payment, because the server may give the reply again.
   */
  reopen(payment) {
    const { path } = this.#find(payment.resource, payment.accepted);
    if (!this.#unwritten.delete(path)) {
      if (existsSync(path)) return;
      this.#keep(path, payment);
    }
    // The account is free, so nobody has to wait for this payment.
    utimesSync(path, 0, 0);
  }

  /** The same after a restart, for the last payment that succeeded at this address, if there is one. */
  reopenLast(url) {
    const payment = findPaid(this.#folder, url);
    if (payment !== undefined) this.reopen(payment);
  }
}
