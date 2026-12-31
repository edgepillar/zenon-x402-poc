import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { allowOnly } from './allowed-sellers.js';
import { paymentIntentDigest, sha256Hex } from './canonical.js';
import { isWithoutAnswer } from './live-runtime.js';
import { findPaid, isPaid, keepPurchase } from './purchases.js';
import { readRefunds } from './refunds.js';
import { writeToDisk } from './saved-file.js';
import { SpendingLimits } from './spending-limits.js';
import { ageOf, endTurn, isTaken, keepTurn, showLife, tryTurn } from './turn-file.js';
import { isUndecided } from './undecided-reasons.js';

// The seller has the money and gives nothing more for it, for example because its reply got lost.
const USED = 'duplicate_settlement';
// The account is not in the state that the payment needs. Usually another block has taken its place.
const MOVED_ON = 'invalid_exact_zenon_chain_state';
const MOMENTUMS_MS = 30_000; // Two momentums, even if one of them comes late.
// A seller has usually answered long before.
const WAIT_MS = 90_000;
const NODE_MS = 20_000; // For a node that does not answer.
const PAUSE_MS = 500;
// Two momentums. If a payment has no outcome after this time, its seller may still work, although the network has it.
const SLOW_MS = 20_000, LOOK_MS = 5_000;
// A program touches the file for a payment that it uses every five seconds. A request that says that it goes on can take so long.
const SILENT_MS = 20_000, REQUEST_MS = 10 * 60_000;

/** The payment in a file, or null. A program that stopped while it wrote the file has left an incomplete one. */
function readPayment(path) {
  if (!existsSync(path)) return null;
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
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
 * before it, so a payment waits for the outcome of the one before. If its seller works for a long time, it is enough that the
 * network has that one. Programs that share the folder take turns as well.
 *
 * `limits` says what the wallet may spend, as `SpendingLimits` describes. Without it, the
 * wallet pays whatever a seller asks. `spending` is the file for them, which several accounts can share. `refunds` is the folder with the
 * list of what came back, which has a line for every account. `onPaid`
 * gets the block of each payment that succeeded.
 */
export class StoredZenonPayments {
  #client;
  #folder;
  #refunds;
  #limits;
  #allow;
  #onPaid;
  #turn = Promise.resolve();
  // Payments of requests that have no answer yet, with the time at which they started.
  #inUse = new Map();
  // Another wallet of the same program, for example one for each request to a server, does not use its payments.
  #name = randomUUID();
  #replaced = new Set();
  // Payments that a request has got from an earlier one.
  #earlier = new Set();
  // Payments without an outcome that the network has. The account can go on.
  #arrived = new Set();
  // Payments that a seller has taken without delivering for them.
  #undelivered = new Set();
  // Payments with an outcome that could not be written down yet, with this outcome.
  #unwritten = new Map();

  constructor(client, {
    folder = resolve('.runtime', 'payments'), limits, spending = join(folder, 'spending.sqlite'), refunds = folder, sellers, onPaid = () => {},
  } = {}) {
    this.#client = client;
    this.#folder = folder;
    this.#refunds = refunds;
    this.#onPaid = onPaid;
    this.#allow = allowOnly(sellers);
    if (limits !== undefined) this.#limits = new SpendingLimits(limits, spending);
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
  #isElsewhere({ accepted }) {
    const { operatorTrustedChainProfile: own } = this.#client;
    return own !== undefined && own.genesisMomentumHash !== accepted.extra.zenonChain.genesisMomentumHash;
  }

  /** A request of this wallet, or of another one with the same folder, still runs with the payment in this file. */
  #isInUse(path) { return performance.now() < (this.#inUse.get(path)?.until ?? -Infinity) || isTaken(`${path}.use`, SILENT_MS, this.#name); }

  /** Marks the payment in this file as in use. Returns false if another wallet was faster. */
  #use(path, ms = WAIT_MS) {
    const mark = `${path}.use`;
    try { if (!keepTurn(mark, SILENT_MS, this.#name)) return false; } catch { /* The disk is full. The payment is still good. */ }
    this.#inUse.get(path)?.end();
    this.#inUse.set(path, { until: performance.now() + ms, end: showLife(mark, ms, this.#name) });
    return true;
  }

  #letGo(path) {
    this.#inUse.get(path)?.end();
    this.#inUse.delete(path);
    endTurn(`${path}.use`, this.#name);
  }

  /** This program does not use the wallet any more. Another one with the same folder can go on with its open payments at once. Its files are closed. */
  close() {
    for (const path of [...this.#inUse.keys()]) this.#letGo(path);
    this.#limits?.close();
  }

  /**
   * The request with this payment goes on, for example with another try after `finish`. Without this, the wallet takes it for
   * ended after `finish`, or after ninety seconds, and the next request for the address uses the payment.
   */
  goesOn(payment) {
    const path = this.unfinished(payment);
    if (path !== null) this.#use(path, REQUEST_MS);
  }

  /** True if an earlier request for this resource has ended, and its payment is still good for the next one. */
  isWaiting(resource, offer) {
    const { path, stored } = this.#find(resource, offer);
    return stored !== null && !this.#isInUse(path);
  }

  /**
   * The payment of an earlier request for this address, if the network has it and none of the offers of now is the one that it was
   * for. The seller has the money, so it can still deliver for it. Null if there is no such payment.
   */
  async paidBefore({ x402Version, resource, accepts }) {
    for (const offer of accepts.filter(({ network }) => network.startsWith('zenon:'))) {
      const { path, stored } = this.#find(resource, offer);
      if (stored === null || this.#isInUse(path) || this.#isElsewhere(stored) || this.#wentBack(stored)) continue;
      const { intentDigest, salt } = stored.payload;
      if (accepts.some(now => intentDigest === paymentIntentDigest({ x402Version, resource }, now, salt))) return null;
      if (!this.#use(path)) continue;
      if (await this.#placeOf(stored) === 'published' && this.unfinished(stored) !== null) return this.#again(stored);
      this.#letGo(path);
    }
    return null;
  }

  /** The seller has sent the money back, and the wallet has received it. */
  #wentBack({ payload: { transaction: { hash } } }) { return readRefunds(this.#refunds).has(hash); }

  /** True while the account cannot sign, because another payment is on its way or a program has its turn. */
  isBusy() { return existsSync(join(this.#folder, 'turn')) || this.#hasPaymentOnItsWay(); }

  #hasPaymentOnItsWay() { return this.#onTheirWay().length > 0; }

  /** The payments without an outcome that the network may still get, and that are at least so old. */
  #onTheirWay(age = 0) {
    if (!existsSync(this.#folder)) return [];
    return readdirSync(this.#folder).filter(name => name.endsWith('.json')).map(name => join(this.#folder, name))
      .filter(file => ageOf(file) >= age && ageOf(file) < WAIT_MS)
      .flatMap(file => readPayment(file) ?? []).filter(({ payload }) => !this.#arrived.has(payload.transaction.hash));
  }

  /** Without an answer of the node, nobody knows whether the network has them. */
  async #lookAtSlowOnes() {
    for (const payment of this.#onTheirWay(SLOW_MS)) {
      if (await this.#client.placeOf(payment).catch(() => null) === 'published') this.#arrived.add(payment.payload.transaction.hash);
    }
  }

  async createPaymentPayload(paymentRequired, accepted = paymentRequired.accepts[0]) {
    await this.#writeOutcomes();
    const { path, stored } = this.#find(paymentRequired.resource, accepted);
    if (stored !== null && !this.#isInUse(path) && this.#use(path)) {
      // An earlier request has ended without an outcome. Its payment is still good.
      let payment = null;
      try { payment = await this.#keptFor(paymentRequired, accepted); }
      finally { if (payment === null) this.#letGo(path); }
      if (payment !== null) return this.#again(payment);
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
    if (this.#wentBack(stored)) {
      // Nobody gets anything for it any more. It stays in the list of purchases, with its refund.
      if (!isPaid(this.#folder, stored.payload.transaction.hash)) keepPurchase(this.#folder, stored, { success: false, errorReason: USED });
      await this.#release(path, 'published');
      rmSync(path);
      return null;
    }
    const { intentDigest, salt } = stored.payload, isForOffer = intentDigest === paymentIntentDigest(paymentRequired, accepted, salt);
    const place = !isForOffer && this.#isElsewhere(stored) ? 'elsewhere' : await this.#placeOf(stored);
    if (place !== 'replaced' && isForOffer) return stored;
    // With a receipt, the wallet only wanted the reply once more.
    if (!isPaid(this.#folder, stored.payload.transaction.hash)) {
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

  /** Call this before the file goes. A replaced payment will never cost anything. */
  async #release(path, place) { return place === 'replaced' ? this.#limits?.cancelFile(path) : this.#limits?.finish(path); }

  async #create(paymentRequired, accepted) {
    mkdirSync(this.#folder, { recursive: true, mode: 0o700 });
    const { path } = this.#find(paymentRequired.resource, accepted);
    for (let failedAt; ;) {
      const turn = await this.#takeTurn(path);
      try {
        const kept = await this.#keptFor(paymentRequired, accepted), payment = kept === null ? await this.#sign(path, paymentRequired, accepted) : this.#again(kept);
        // The signature can have taken a while.
        this.#use(path);
        return payment;
      } catch (error) {
        this.#letGo(path);
        failedAt ??= performance.now();
        // Something else has used the wallet, for example an app. Its block needs a momentum first. Or the
        // node did not answer, or its price for Plasma has just risen. No payment has left this program, so
        // it can sign another one.
        const patience = error.code === 'payer_block_unconfirmed' ? WAIT_MS
          : isWithoutAnswer(error) || error.code === 'insufficient_plasma' ? NODE_MS : 0;
        if (performance.now() >= failedAt + patience) throw error;
      } finally { endTurn(turn); }
      await sleep(PAUSE_MS);
    }
  }

  /**
   * Waits until no other payment needs the account and nobody uses the one for this address, and marks that as in use. Only the program that has created the file
   * `turn` may look at the payments and sign. Whoever has not finished after a while has stopped,
   * also on another computer or in another container.
   */
  async #takeTurn(path) {
    const turn = join(this.#folder, 'turn'), isFree = () => !this.#isInUse(path) && !this.#hasPaymentOnItsWay() && this.#use(path);
    for (let lookedAt = -Infinity; ;) {
      await this.#writeOutcomes();
      if (tryTurn(turn, WAIT_MS)) {
        if (isFree()) return turn;
        endTurn(turn);
      }
      if (performance.now() - lookedAt >= LOOK_MS) {
        await this.#lookAtSlowOnes();
        lookedAt = performance.now();
      }
      await sleep(PAUSE_MS);
    }
  }

  async #sign(path, paymentRequired, accepted) {
    // A payment that the wallet has made before is still good for its seller.
    this.#allow(paymentRequired.resource, accepted);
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
    try { writeToDisk(path, JSON.stringify(payment), 'wx'); } catch (error) {
      if (error.code !== 'EEXIST') rmSync(path, { force: true });
      throw error;
    }
  }

  #again(payment) {
    this.#earlier.add(payment.payload.transaction.hash);
    return payment;
  }

  /** The payment was made for an earlier request, which perhaps asked for something else at the same address. */
  isEarlier({ payload: { transaction: { hash } } }) { return this.#earlier.has(hash); }

  /** Another block of the account has taken the place of the payment, so it never costs anything. */
  isReplaced({ payload: { transaction: { hash } } }) { return this.#replaced.has(hash); }

  /** The file of a payment that has no outcome yet, or null. */
  unfinished({ resource, accepted, payload: { transaction: { hash } } }) {
    const { path, stored } = this.#find(resource, accepted);
    return stored?.payload.transaction.hash === hash ? path : null;
  }

  /**
   * The seller got the money, but its work failed, as a status from 500 on says. Call this before `finish`. The next request
   * then uses the same payment again, because a seller who keeps the replies tries the work once more for it.
   */
  undelivered({ payload: { transaction: { hash } } }) { this.#undelivered.add(hash); }

  /**
   * The request with this payment has ended, with the receipt of the server if there is one.
   * The file goes if the payment succeeded, or if the server refused it and the network does
   * not have it. It also goes if another block of the account has taken its place, or if the
   * server says that the payment was used, or refuses one that it had confirmed before. Then the resource can be paid again.
   * Otherwise the next request uses the same payment.
   */
  async finish(payment, receipt) {
    const { path, stored } = this.#find(payment.resource, payment.accepted), { hash } = payment.payload.transaction, isUndelivered = this.#undelivered.delete(hash);
    // A late reply to an earlier payment. Another request uses the one of now.
    if (stored !== null && stored.payload.transaction.hash !== hash) return;
    try {
      if (stored === null) return;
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
        // The seller had confirmed it, and gives nothing for it any more, for example because it has lost its files. So it is a used one.
        if (place === 'published' && !canSucceed && isPaid(this.#folder, hash)) receipt = { ...receipt, errorReason: USED };
        else if (place === 'published' || (place === 'open' && canSucceed)) return;
        if (place === 'replaced') this.#replaced.add(payment.payload.transaction.hash);
      }
      this.#unwritten.set(path, { place, receipt });
      // The buyer has paid, so a full disk must not cost the reply too.
      await this.#writeOutcomes().catch(error => process.emitWarning(`The wallet will note the payment in ${path} later: ${error.message}`));
      if (receipt.success === true) this.#onPaid(payment.payload.transaction);
      if (receipt.success === true && isUndelivered) this.reopen(payment);
    } finally { this.#letGo(path); }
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
        // The file goes last. A program that ends before that has its payment again after the next start, and does not pay anew.
        this.#letGo(path);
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

  /** The same after a restart, for the last payment that succeeded at this address. Returns it, or undefined. */
  reopenLast(url) {
    const payment = findPaid(this.#folder, url);
    if (payment !== undefined) this.reopen(payment);
    return payment;
  }
}
