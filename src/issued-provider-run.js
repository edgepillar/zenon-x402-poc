import { createPrivateKey } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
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
import { openZenonFundingIntakeOfficialCustodySqliteStore } from './service-credit-zenon-funding-intake-sqlite-store.js';
import { EVIDENCE_STATES, SettlementJournal } from './settlement-journal.js';
import { issuedFundingGrantBoundRowDigest } from './x402-issued-funding-grant-recovery.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RECOVERY = 'recovery.json';
const PAUSE_MS = 5_000;
const TRY_AGAIN = 'Start again to continue';
// The network has the payment or may still get it, so only time helps.
const NOT_SETTLED_YET = ['momentum_inclusion_timeout', 'momentum_confirmation_threshold_pending', 'submission_outcome_unknown'];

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
    const server = createServer();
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
 * looks it up first. Only if the network never got it, it sends the same signed
 * block again, and never for an offer that has expired.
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
    const { success, errorReason } = await facilitator.settle(paymentPayload, acceptedRequirement, paymentRequired);
    if (success) return;
    if (!NOT_SETTLED_YET.includes(errorReason)) throw new Error(`the payment check failed: ${errorReason}. ${TRY_AGAIN}`);
    report('The payment has too few confirmations');
    await sleep(PAUSE_MS, undefined, { signal });
  }
}

/**
 * Sells the one grant of a provider that `setUpIssuedProvider` created. It starts
 * the provider command, waits for the payment, observes and attests it, activates
 * the grant and serves the buyer until `signal` asks it to stop. It can stop at
 * any time. Started again, it continues from what the provider recorded.
 */
export async function runIssuedProvider({ directory, signal, report = () => {} }) {
  const read = name => readFileSync(join(directory, name)), profile = JSON.parse(read('provider.json'));
  const { funding, transport } = profile, { resourceUrl, terms: { expiresAt } } = funding;
  const secret = tlsFrame({ key: read('tls-key.pem'), cert: read('tls-cert.pem') });
  const stopped = new Promise(resolve => { signal.addEventListener('abort', resolve, { once: true }); });

  /** Runs the provider command in one mode while `work` sends its control requests. */
  async function withProvider(change, work) {
    const provider = startOperatorProcess({
      cwd: ROOT, entry: 'src/issued-provider-cli.js', secretFlag: '--tls-fd', profile: { ...profile, ...change }, secret,
    });
    let requests = 0;
    async function operate(operation, argument = null) {
      provider.send({ version: 1, id: String(requests += 1), operation, argument });
      const reply = await provider.reply().catch(() => null);
      if (reply === null) throw new Error(`the provider command failed at ${operation}. ${TRY_AGAIN}`);
      return reply.result;
    }
    try {
      await provider.reply();
      await work(operate);
    } finally {
      // After an error the command may have closed by itself.
      await operate('CLOSE').catch(() => {});
      const { code } = await provider.exit;
      if (code !== 0) report(`The provider command ended with exit code ${code}`);
    }
  }

  const restored = (applicationMode, recovery) => ({
    applicationMode, recovery, funding: { ...funding, pendingObservationMode: 'JOURNAL_ONLY' },
  });
  const observe = () => observeIssuedFunding({
    // Nobody can pay an expired offer.
    profile, signal, waitMs: Infinity, acceptMs: expiresAt - Date.now(), attestationKey: createPrivateKey(read('attestation-key.pem')),
    report: ({ status, height }) => report(`${status} at momentum ${height}`),
  });
  /** The provider command also refuses to start for an expired offer, but without this reason. */
  function checkExpiry() {
    if (Date.now() < expiresAt || ![undefined, 'UNPAID'].includes(readPayment(profile)?.phase)) return;
    throw new Error('the offer expired without a payment. Set up a new provider');
  }
  /** The provider settles a payment by itself if it finds enough confirmations at once. */
  async function settle(operate) {
    let { phase } = readPayment(profile);
    for (let attempt = 1; phase === 'FIRST_IN_FLIGHT' && attempt <= 12; attempt += 1) {
      await sleep(PAUSE_MS, undefined, { signal });
      ({ phase } = readPayment(profile));
    }
    if (phase === 'PENDING') ({ phase } = await operate('RESUME'));
    if (phase !== 'SETTLED') throw new Error(`the payment is not settled yet. ${TRY_AGAIN}`);
  }
  async function serve({ status, grantId }) {
    if (status !== 'ADMITTED') throw new Error(`the grant is not active: ${status}`);
    if (!existsSync(join(directory, RECOVERY))) {
      writeFileSync(join(directory, RECOVERY), JSON.stringify(issuedProviderRecoveryPins(profile)), { mode: 0o600, flag: 'wx' });
    }
    report(`Serving ${grantId} at ${new URL(resourceUrl).origin}`);
    await stopped;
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
      await withProvider({ applicationMode: payment === null ? 'FRESH' : 'UNPAID' }, async operate => {
        report(`Waiting for the payment at ${resourceUrl}`);
        const selection = await observe();
        await settle(operate);
        await serve(await operate('ACTIVATE', selection));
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
      const pins = existsSync(join(directory, RECOVERY)) ? JSON.parse(read(RECOVERY)) : payment.pins;
      await withProvider(restored('RECORDED', pins), async operate => {
        await operate('RESOLVE_INTERRUPTED');
        const grant = await operate('ADMIT_ORIGINAL');
        if (grant.status === 'ADMITTED') return serve(grant);
        if (Date.now() >= expiresAt) {
          throw new Error('the offer expired before its grant was active. The buyer has paid and received nothing');
        }
        return serve(await operate('ACTIVATE', await observe()));
      });
    }
  } catch (error) {
    if (!signal.aborted) throw error;
  }
  report('Closed');
}
