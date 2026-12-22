import { createPublicKey, sign } from 'node:crypto';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { canonicalJson } from './canonical.js';
import { createZenonFundingObservationSourceOwner } from './service-credit-zenon-funding-observation-source-owner.js';
import { openZenonFundingIntakeOfficialCustodySqliteStore } from './service-credit-zenon-funding-intake-sqlite-store.js';
import { openZenonFundingObserverSqliteStore } from './service-credit-zenon-funding-observer-sqlite-store.js';
import {
  createZenonFundingProviderAttestationSigningBytes, parseZenonFundingProviderAttestationAuthorityRecord,
} from './service-credit-zenon-funding-provider-attestation.js';
import {
  createZenonFundingWebSocketReadTransportOwner, zenonFundingWebSocketSourcePolicyCommitment,
} from './service-credit-zenon-funding-websocket-read-transport-owner.js';

const LIMITS = Object.freeze({ maximumReplyBytes: 1024 * 1024, maximumContentHeaders: 1_024 });
// The node gave no usable answer, or another observer was faster.
const TRY_AGAIN = ['SOURCE_UNAVAILABLE', 'STALE_REVISION']
  .map(reason => `ZENON_FUNDING_OBSERVATION_SOURCE_OWNER_${reason}`);

const rawPublicKey = key => createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');

/**
 * The public record that a provider commits to before its first sale: who signs,
 * for which chain, from which momentum on, and which node the observer reads.
 */
export function createIssuedProviderAuthorityRecord({
  providerId, attestationKey, network, chainProfile, minimumConfirmations, checkpoint, rpcUrl, rpcTimeoutMs,
}) {
  return canonicalJson({
    authorityRecordVersion: 1,
    authorityProfileId: 'zenon.provider-attestation',
    authorityProfileVersion: 1,
    verifierVersion: 1,
    providerAuthorityId: providerId,
    generationId: `${providerId}.generation`,
    generationVersion: 1,
    keyId: `${providerId}.key`,
    algorithm: 'Ed25519',
    publicKey: rawPublicKey(attestationKey),
    network,
    chainProfile,
    observerPolicy: { policyId: 'zenon.injected-observer', policyVersion: 1, verifierVersion: 1 },
    confirmationPolicy: {
      policyId: 'zenon.authenticated-momentum-inclusion', policyVersion: 1, minimumConfirmations,
    },
    bootstrapCheckpoint: checkpoint,
    sourcePolicyCommitment: zenonFundingWebSocketSourcePolicyCommitment({ rpcUrl, timeoutMs: rpcTimeoutMs }),
    maximumAttestationBytes: 4_096,
    maximumCanonicalBytes: 524_288,
    maximumInitialAgeSeconds: 300,
    maximumFutureSkewSeconds: 5,
    maximumValiditySeconds: 300,
  });
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

/** The record that the provider created for its one accepted payment. */
function openFundingObserver({ intakeStore, authorityRecord, observerRoot }) {
  const intake = openZenonFundingIntakeOfficialCustodySqliteStore(intakeStore);
  let bound;
  try { bound = intake.loadBound(); } finally { intake.close(); }
  if (bound.length !== 1) throw new Error('issued_provider_observer_no_accepted_payment');
  const { observerFileName, observerRecordKey } = bound[0].binding;
  return {
    observer: openZenonFundingObserverSqliteStore({
      databasePath: join(observerRoot, observerFileName),
      allowedRoot: observerRoot,
      expectedRecordKey: observerRecordKey,
      authorityRecord,
    }),
    selection: { observerFileName, recordKey: observerRecordKey },
  };
}

/** Reads the chain once. False means that this attempt recorded nothing. */
async function observe(observer, { authorityRecord, sourceBinding, source }) {
  const readTransportOwner = createZenonFundingWebSocketReadTransportOwner(source);
  try {
    const owner = createZenonFundingObservationSourceOwner(Object.freeze({
      fundingObserverStore: observer, authorityRecord, sourceBinding, limits: LIMITS, readTransportOwner,
    }));
    await owner.observe({ expectedRevision: observer.load().state.revision });
    return true;
  } catch (error) {
    if (!TRY_AGAIN.includes(error.code)) throw error;
    return false;
  } finally { await readTransportOwner.close(); }
}

function attest(observer, authority, attestationKey) {
  const request = observer.peekPreparedAttestation(), { state, outbox } = observer.load();
  // Another observer has just signed.
  if (request === null) return;
  const { attestationId } = request;
  // The full minute makes two observers sign the same text. Two different
  // signatures would make the record useless.
  const nowEpochSeconds = Math.floor(Date.now() / 1_000), issuedAt = nowEpochSeconds - nowEpochSeconds % 60;
  const validUntil = issuedAt + authority.maximumValiditySeconds;
  const message = createZenonFundingProviderAttestationSigningBytes({ request, issuedAt, validUntil });
  observer.commitAuthenticatedEnvelope({
    expectedObserverRevision: state.revision,
    expectedOutboxRevision: outbox.revision,
    attestationId,
    envelope: {
      envelopeVersion: 1,
      attestationId,
      keyId: authority.keyId,
      issuedAt,
      validUntil,
      signature: sign(null, message, attestationKey).toString('base64url'),
    },
    nowEpochSeconds,
  });
}

/**
 * Follows the chain until the provider's accepted payment has the confirmations
 * that its authority record demands, and signs that observation. The result is
 * the argument of ACTIVATE. Every step is stored, so a stopped observer can be
 * started again. It never publishes anything and holds no wallet.
 */
export async function observeIssuedFunding({
  profile: { chain, funding, intakeStore }, attestationKey, waitMs, pauseMs = 5_000, report = () => {},
}) {
  const { authorityRecord, observerRoot } = funding;
  const authority = parseZenonFundingProviderAttestationAuthorityRecord(authorityRecord);
  const source = { rpcUrl: chain.rpcUrl, timeoutMs: chain.rpcTimeoutMs };
  if (rawPublicKey(attestationKey) !== authority.publicKey) throw new Error('issued_provider_observer_wrong_key');
  if (zenonFundingWebSocketSourcePolicyCommitment(source) !== authority.sourcePolicyCommitment) {
    throw new Error('issued_provider_observer_wrong_node');
  }
  const context = {
    authorityRecord,
    source,
    sourceBinding: deepFreeze({
      sourcePolicyCommitment: authority.sourcePolicyCommitment,
      authorityGeneration: structuredClone(authority.authorityGeneration),
      chainProfile: structuredClone(authority.chainProfile),
      bootstrapCheckpoint: structuredClone(authority.bootstrapCheckpoint),
    }),
  };
  const { observer, selection } = openFundingObserver({ intakeStore, authorityRecord, observerRoot });
  const deadline = performance.now() + waitMs;
  try {
    for (;;) {
      const { state, outbox } = observer.load();
      if (outbox.status === 'READY') return selection;
      if (outbox.status === 'PREPARED') { attest(observer, authority, attestationKey); continue; }
      if (outbox.status !== 'NONE' || state.status === 'QUARANTINED') {
        throw new Error('issued_provider_observer_conflicting_chain');
      }
      if (performance.now() >= deadline) throw new Error('issued_provider_observer_not_confirmed_yet');
      const answered = await observe(observer, context), { height } = observer.load().state.checkpoint;
      report({ status: answered ? observer.load().state.status : 'NO_ANSWER', height });
      // A full page means that more momentums are waiting.
      if (height - state.checkpoint.height < state.catchUp.maximumPageEntries) await sleep(pauseMs);
    }
  } finally { observer.close(); }
}
