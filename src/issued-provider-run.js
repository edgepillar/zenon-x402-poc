import { createPrivateKey } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { captureIssuedProviderChainSelection } from './issued-provider-chain-selection.js';
import { createIssuedProviderFacilitator } from './issued-provider-native-funding-roles.js';
import { observeIssuedFunding } from './issued-provider-observer.js';
import {
  inspectOfficialFundingPostCustodyRecord, officialFundingPostCustodyRecordDigest,
} from './official-funding-post-custody-record.js';
import { startOperatorProcess } from './operator-process.js';
import { plainText } from './plain-text.js';
import { saveFile } from './saved-file.js';
import { openZenonFundingIntakeOfficialCustodySqliteStore } from './service-credit-zenon-funding-intake-sqlite-store.js';
import { EVIDENCE_STATES, SettlementJournal } from './settlement-journal.js';
import { issuedFundingGrantBoundRowDigest } from './x402-issued-funding-grant-recovery.js';
import { isNodeFailure } from './zenon-payment.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RECOVERY = 'recovery.json';
const PAUSE_MS = 5_000;
const LONGEST_PAUSE_MS = 60_000;
// Longer than the provider needs from the arrival of a payment until it sends it.
const STUCK_MS = 30_000;
// Usually the next momentum has a payment, and the observer is three momentums behind.
const LOST_AFTER_MOMENTUMS = 12;
// In a row. Together they take about half an hour.
const FAILURES = 30;
// The network has the payment or may still get it, so only time helps.
const NOT_SETTLED_YET = ['momentum_inclusion_timeout', 'momentum_confirmation_threshold_pending', 'submission_outcome_unknown'];
const ON_THE_NETWORK = [EVIDENCE_STATES.SUBMISSION_ACKNOWLEDGED, EVIDENCE_STATES.MOMENTUM_INCLUDED];

/** Something broke that can work the next time. Another start continues with what the provider has recorded. */
class Interruption extends Error {}

/**
 * The provider command did not start. Perhaps another program took the port in the short moment in which
 * nobody held it, or something changed a file of the installation, which the command checks while it
 * starts. A mistake that stays shows again at the next start.
 */
class FailedStart extends Interruption {}

const CHANGED = 'the files of this installation are not those of this version, or they have just changed. Run "npm ci --ignore-scripts"';
/** What the provider command writes if it does not start, and what that means. */
const FAILED_STARTS = new Map([
  ['ISSUED_PROVIDER_HELD\n', 'the provider command did not start'],
  ['ISSUED_PROVIDER_PACKAGES_REFUSED\n', CHANGED],
  ['ISSUED_PROVIDER_PACKAGES_UNKNOWN\nISSUED_PROVIDER_HELD\n', CHANGED],
]);

/** The key and the certificate in the frame that the provider command reads. */
export function tlsFrame({ key, cert }) {
  const sizes = Buffer.alloc(8);
  sizes.writeUInt32BE(key.length, 0);
  sizes.writeUInt32BE(cert.length, 4);
  return Buffer.concat([sizes, key, cert]);
}

/** What the provider recorded about its one payment. Null before its first start. */
function readPayment({ intakeStore }) {
  if (!existsSync(intakeStore.databasePath)) return null;
  const store = openZenonFundingIntakeOfficialCustodySqliteStore(intakeStore);
  try {
    if (store.loadBound().length === 0) return { phase: 'UNPAID' };
    const { rows: [row], outcome } = store.readBoundOfficialSnapshot();
    if (outcome === null) throw new Error('it stopped before it could send the payment. Nothing was paid. Set up a new provider');
    return {
      phase: inspectOfficialFundingPostCustodyRecord(outcome).phase,
      publication: row.binding.publication,
      pins: {
        boundRowDigest: issuedFundingGrantBoundRowDigest(row),
        outcomeRecordDigest: officialFundingPostCustodyRecordDigest(outcome),
      },
    };
  } finally { store.close(); }
}

/** Names the settled payment, so that a restarted provider cannot continue with another one. */
export const issuedProviderRecoveryPins = profile => readPayment(profile).pins;

/**
 * Takes the provider's port while no provider command runs, so that two operators
 * never work on the same sale. A killed command needs a moment to close.
 */
async function reservePort({ host, port }, { signal, report }) {
  for (let attempt = 1; ; attempt += 1) {
    // A buyer that comes now tries again. Its connection must not stay, because the port would never be free.
    const server = createServer(socket => socket.destroy());
    try {
      await new Promise((resolve, reject) => { server.once('error', reject).listen({ host, port, exclusive: true }, resolve); });
      return () => new Promise(resolve => { server.close(resolve); });
    } catch (error) {
      if (error.code !== 'EADDRINUSE' || attempt === 12) throw error;
      if (attempt === 1) report(`Waiting until port ${port} is free`);
      await sleep(PAUSE_MS, undefined, { signal });
    }
  }
}

/**
 * Brings a payment to its confirmations after its provider stopped. The facilitator
 * looks it up first. Only if the network never got it, or if it got lost on the way, it sends the
 * same signed block again, and never for an offer that has expired.
 */
async function settlePayment({ chain, funding, journal: options }, publication, { signal, report }) {
  const { selection, terms: { requirement, expiresAt } } = funding;
  const { paymentPayload, acceptedRequirement, paymentRequired } = publication;
  const journal = new SettlementJournal({ ...options, existingOnly: true });
  const facilitator = createIssuedProviderFacilitator({
    selected: captureIssuedProviderChainSelection(chain, requirement), serviceSelection: selection, journal,
  });
  const record = await journal.findByTransactionHash(paymentPayload.payload.transaction.hash);
  const sent = record !== null && record.evidenceState !== EVIDENCE_STATES.VALIDATED;
  if (!sent && Date.now() >= expiresAt) throw new Error('the offer expired before the payment was sent. Set up a new provider');
  for (;;) {
    const { success, errorReason, refusal } = await facilitator.settle(
      paymentPayload, acceptedRequirement, paymentRequired, { sendsLostAgain: Date.now() < expiresAt },
    );
    if (success) return;
    if (isNodeFailure(errorReason)) throw new Interruption(`the node did not answer: ${errorReason}`);
    if (!NOT_SETTLED_YET.includes(errorReason)) throw new Error(`the payment check failed: ${errorReason}. Start again to continue`);
    report(refusal === undefined ? 'The payment has too few confirmations' : `The node does not send the payment: ${plainText(refusal)}`);
    await sleep(PAUSE_MS, undefined, { signal });
  }
}

/**
 * Sells the one grant of a provider that `setUpIssuedProvider` created. It starts
 * the provider command, waits for the payment, observes and attests it, activates
 * the grant and serves the buyer until `signal` asks it to stop. It can stop at
 * any time. Started again, it continues from what the provider recorded. It also does
 * that by itself after an answer of the node got lost or the provider command ended.
 */
export async function runIssuedProvider({ directory, signal, report = () => {} }) {
  let hasFailedToStart = false;
  for (let failures = 0; !signal.aborted;) {
    const from = performance.now();
    try { return await sellGrant({ directory, signal, report }); } catch (error) {
      if (!(error instanceof Interruption) || (hasFailedToStart && error instanceof FailedStart)) throw error;
      hasFailedToStart = error instanceof FailedStart;
      failures = performance.now() - from > 10 * LONGEST_PAUSE_MS ? 1 : failures + 1;
      if (failures > FAILURES) throw new Error(`${error.message}. Start again to continue`);
      report(`Interrupted: ${error.message}. Continuing soon`);
    }
    await sleep(Math.min(PAUSE_MS * 2 ** (failures - 1), LONGEST_PAUSE_MS), undefined, { signal }).catch(() => {});
  }
  return report('Closed');
}

async function sellGrant({ directory, signal, report }) {
  const read = name => readFileSync(join(directory, name)), profile = JSON.parse(read('provider.json'));
  const { funding, transport } = profile, { resourceUrl, terms: { expiresAt } } = funding;
  /** Which payment this provider has served already. A power cut can have left an empty file of an older version. */
  function readPins() {
    const text = existsSync(join(directory, RECOVERY)) ? read(RECOVERY).toString() : '';
    return text === '' ? null : JSON.parse(text);
  }
  const secret = tlsFrame({ key: read('tls-key.pem'), cert: read('tls-cert.pem') });

  /** Runs the provider command in one mode while `work` sends its control requests. The command must not end before. */
  async function withProvider(change, work) {
    const provider = startOperatorProcess({
      cwd: ROOT, entry: 'src/issued-provider-cli.js', secretFlag: '--tls-fd', profile: { ...profile, ...change }, secret,
    });
    let requests = 0;
    async function operate(operation, argument = null) {
      provider.send({ version: 1, id: String(requests += 1), operation, argument });
      const reply = await provider.reply().catch(() => null);
      if (reply === null) throw new Interruption(`the provider command failed at ${operation}`);
      return reply.result;
    }
    const over = new AbortController(), end = AbortSignal.any([signal, over.signal]);
    let working;
    try {
      await provider.reply().catch(async error => {
        const { code, stderr } = await provider.exit;
        // A command that was killed has no exit code.
        if (Number.isNaN(code)) throw new Interruption('the provider command ended');
        throw FAILED_STARTS.has(stderr) ? new FailedStart(FAILED_STARTS.get(stderr)) : error;
      });
      working = work(operate, end);
      // If a request was waiting for its reply, its error says more.
      const ended = provider.exit.then(() => sleep(1_000)).then(() => { throw new Interruption('the provider command ended'); });
      await Promise.race([working, ended]);
    } finally {
      over.abort();
      await working?.catch(() => {});
      // After an error the command may have closed by itself.
      await operate('CLOSE').catch(() => {});
      const { code } = await provider.exit;
      if (code !== 0) report(`The provider command ended with exit code ${code}`);
    }
  }

  const restored = (applicationMode, recovery) => ({
    applicationMode, recovery, funding: { ...funding, pendingObservationMode: 'JOURNAL_ONLY' },
  });
  /** The first and the last momentum at which the observer waited for the payment. */
  let awaited = null;
  const observe = end => observeIssuedFunding({
    // Nobody can pay an expired offer.
    profile, signal: end, waitMs: Infinity, acceptMs: expiresAt - Date.now(), attestationKey: createPrivateKey(read('attestation-key.pem')),
    report({ status, height }) {
      awaited = status === 'AWAITING_INCLUSION' ? { from: awaited?.from ?? height, height } : null;
      report(`${status} at momentum ${height}`);
    },
  });
  /**
   * Fails if the provider command has taken a payment and does not send it. That happens if an answer
   * of the node gets lost meanwhile. The command then refuses the payment until it starts again. This also
   * fails if the network has lost the payment again, together with a momentum that it has replaced.
   */
  async function untilStuck(end) {
    const journal = new SettlementJournal({ ...profile.journal, existingOnly: true });
    for (let since, sent; ; await sleep(PAUSE_MS, undefined, { signal: end })) {
      if (sent !== undefined) {
        // The observer can have started long before the payment.
        const first = Math.max(awaited?.from, sent.momentumAcknowledged.height);
        if (awaited?.height > first + LOST_AFTER_MOMENTUMS) throw new Interruption('no momentum has the payment');
        continue;
      }
      let payment;
      // For a moment, the record of a new payment has no outcome yet.
      try { payment = readPayment(profile); } catch { /* The next look will show it. */ }
      if (payment?.publication === undefined) continue;
      const { transaction } = payment.publication.paymentPayload.payload;
      const record = await journal.findByTransactionHash(transaction.hash).catch(() => null);
      if (ON_THE_NETWORK.includes(record?.evidenceState)) {
        // From here on, the observer sees it.
        sent = transaction;
        continue;
      }
      since ??= performance.now();
      if (performance.now() - since > STUCK_MS) throw new Interruption('the provider took the payment but could not send it');
    }
  }
  async function observeUnlessStuck(end) {
    const over = new AbortController(), either = AbortSignal.any([end, over.signal]), observing = observe(either);
    try { return await Promise.race([observing, untilStuck(either)]); } finally {
      over.abort();
      await observing.catch(() => {});
    }
  }
  /** The provider command also refuses to start for an expired offer, but without this reason. */
  function checkExpiry() {
    if (Date.now() < expiresAt || ![undefined, 'UNPAID'].includes(readPayment(profile)?.phase)) return;
    throw new Error('the offer expired without a payment. Set up a new provider');
  }
  /** The provider settles a payment by itself if it finds enough confirmations at once. */
  async function settle(operate, end) {
    let { phase } = readPayment(profile);
    for (let attempt = 1; phase === 'FIRST_IN_FLIGHT' && attempt <= 12; attempt += 1) {
      await sleep(PAUSE_MS, undefined, { signal: end });
      ({ phase } = readPayment(profile));
    }
    if (phase === 'PENDING') ({ phase } = await operate('RESUME'));
    if (phase !== 'SETTLED') throw new Interruption('the payment is not settled yet');
  }
  async function serve({ status, grantId }, end) {
    if (status !== 'ADMITTED') throw new Error(`the grant is not active: ${status}`);
    if (readPins() === null) saveFile(join(directory, RECOVERY), JSON.stringify(issuedProviderRecoveryPins(profile)));
    report(`Serving ${grantId} at ${new URL(resourceUrl).origin}`);
    if (!end.aborted) await new Promise(resolve => { end.addEventListener('abort', resolve, { once: true }); });
  }

  try {
    const release = await reservePort(transport.bind, { signal, report });
    let payment;
    try {
      checkExpiry();
      payment = readPayment(profile);
      if (payment !== null && !['UNPAID', 'SETTLED'].includes(payment.phase)) {
        report('Continuing with the payment that was already accepted');
        await settlePayment(profile, payment.publication, { signal, report });
      }
    } finally { await release(); }

    if (payment === null || payment.phase === 'UNPAID') {
      await withProvider({ applicationMode: payment === null ? 'FRESH' : 'UNPAID' }, async (operate, end) => {
        report(`Waiting for the payment at ${resourceUrl}`);
        const selection = await observeUnlessStuck(end);
        await settle(operate, end);
        await serve(await operate('ACTIVATE', selection), end);
      }).catch(error => {
        checkExpiry();
        throw error;
      });
    } else {
      if (payment.phase !== 'SETTLED') {
        // The journal has the confirmations now. This mode closes the provider
        // and completes its record of the payment.
        const operation = payment.phase === 'FIRST_IN_FLIGHT' ? 'RECOVER_FIRST' : 'RECONCILE';
        await withProvider(restored('JOURNAL', payment.pins), operate => operate(operation));
        payment = readPayment(profile);
      }
      await withProvider(restored('RECORDED', readPins() ?? payment.pins), async (operate, end) => {
        await operate('RESOLVE_INTERRUPTED');
        const grant = await operate('ADMIT_ORIGINAL');
        if (grant.status === 'ADMITTED') return serve(grant, end);
        if (Date.now() >= expiresAt) {
          throw new Error('the offer expired before its grant was active. The buyer has paid and received nothing');
        }
        return serve(await operate('ACTIVATE', await observe(end)), end);
      });
    }
  } catch (error) {
    if (!signal.aborted) throw error;
  }
  report('Closed');
}
