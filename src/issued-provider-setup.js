import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { basename, dirname, join, resolve } from 'node:path';
import { Address, ZNN_ZTS } from 'znn-typescript-sdk';

import { canonicalJson } from './canonical.js';
import { createIssuedProviderAuthorityRecord } from './issued-provider-observer.js';
import { decodeIssuedProviderOperatorBootstrap } from './issued-provider-operator-bootstrap.js';
import { deriveServiceCreditResourceBinding } from './service-credit-activation.js';
import { deriveServiceCreditCapabilityCommitment } from './service-credit-capability.js';
import { SettlementJournal } from './settlement-journal.js';

/**
 * The complete profile of a provider that sells one grant to one buyer. The
 * options are what differs between two providers. The other values are limits
 * that fit one sale: the listener renews its start budgets every minute, and the
 * reply to a payment has a minute for the settlement and its first momentum.
 */
export function createIssuedProviderProfile({
  directory, name, origin, listen = '127.0.0.1', behindProxy = listen === '127.0.0.1', payTo, amount, requests, expiresAt,
  confirmations,
  buyer: { address, capabilityPublicKey },
  chain: { chainProfile, selection, rpcUrl, rpcTimeoutMs },
  authorityRecord,
}) {
  const resourceId = `resource.${name}`, resourceUrl = `${origin}/funding`, providerId = `provider.${name}`;
  const fundingPolicyId = `funding.${name}`, offerId = `offer.${name}`;
  const inDirectory = path => ({ databasePath: join(directory, path), allowedRoot: directory });
  return {
    providerBootstrapVersion: 3,
    applicationMode: 'FRESH',
    serviceStore: {
      ...inDirectory('service.sqlite'), busyTimeoutMs: 1_000, maxStateBytes: 16_777_216, maxOffers: 1, maxGrants: 1,
      maxRequests: requests,
    },
    intakeStore: { ...inDirectory('intake.sqlite'), ledgerDomain: providerId, maxChallenges: 1 },
    offer: {
      modelVersion: 1,
      providerId,
      serviceId: `service.${name}`,
      resourceId,
      resourceBinding: deriveServiceCreditResourceBinding({ resourceId, resourceUrl }),
      offerId,
      offerVersion: 1,
      costPolicyId: 'execution-receipt-unit-v1',
      fundingPolicyId,
      fundingPolicyVersion: 1,
    },
    funding: {
      authorityRecord,
      terms: {
        fundingPolicyId,
        fundingPolicyVersion: 1,
        totalUnits: requests,
        expiresAt,
        requirement: {
          scheme: 'exact',
          network: 'zenon:testnet',
          asset: ZNN_ZTS.toString(),
          amount,
          payTo,
          maxTimeoutSeconds: 40,
          extra: {
            paymentFlow: 'upfront',
            poc: true,
            settlement: 'account-block',
            zenonChain: chainProfile,
            minimumMomentumConfirmations: confirmations,
          },
        },
      },
      selection: {
        offerId,
        offerVersion: 1,
        holderId: address,
        capabilityCommitment: deriveServiceCreditCapabilityCommitment({ publicKey: capabilityPublicKey }),
      },
      resourceUrl,
      pendingObservationMode: 'ORIGINAL_RPC',
      observerRoot: join(directory, 'observers'),
      observerCatchUp: { maximumPageEntries: 64, maximumBackfillSpan: 64, maximumMembersPerMomentum: 4 },
      maxPendingReconciliations: 16,
      maxIntakeAttempts: 16,
      closeBudgetMs: 1_000,
    },
    service: { productId: 'execution-receipt-v1', selectedDurationMs: 30_000 },
    transport: {
      origin,
      generation: { generationId: providerId, generationVersion: 1 },
      bind: { host: listen, port: Number(new URL(origin).port || 443), exclusive: true },
      limits: {
        maxHeaderBytes: 16_384,
        maxHeaderCount: 64,
        maxConcurrentSockets: 32,
        maxConnectionStarts: 1_000,
        maxConcurrentRequests: 8,
        maxRequestStarts: 1_000,
        startPeriodMs: 60_000,
        // Behind a proxy, all clients have the same address.
        ...behindProxy ? {} : { maxSocketsPerClient: 8, maxConnectionStartsPerClient: 500 },
        tlsHandshakeDeadlineMs: 10_000,
        headerDeadlineMs: 10_000,
        requestResponseDeadlineMs: 60_000,
        idleSocketDeadlineMs: 60_000,
        startDeadlineMs: 20_000,
        closeGraceMs: 60_000,
        metricsCounterLimit: Number.MAX_SAFE_INTEGER,
      },
    },
    journal: { directory: join(directory, 'journal'), allowedRoot: directory, maxRecords: 1, maxFileBytes: 4_194_304 },
    chain: { selection, rpcUrl, rpcTimeoutMs },
    recovery: null,
    witness: null,
    executionSetup: {
      ledgerId: `ledger.${name}`,
      policy: { policyId: `execution.${name}`, policyVersion: 1, maxDurationMs: 30_000 },
      capacity: requests,
    },
    control: {
      maxCommands: 64,
      maxLineBytes: 65_536,
      maxInputBytes: 1_048_576,
      maxOutputBytes: 1_048_576,
      closeWaitMs: 1_000,
      operationBudgetMs: 60_000,
    },
  };
}

const integer = (minimum, maximum) => value => Number.isSafeInteger(value) && value >= minimum && value <= maximum;
// A mistyped address would lose the money.
const address = value => { try { return Address.parse(value).toString() === value; } catch { return false; } };
const RULES = {
  name: [value => /^[a-z0-9][a-z0-9-]{0,31}$/.test(value), 'lower case letters, digits and "-"'],
  origin: [value => URL.canParse(value) && new URL(value).origin === value && value.startsWith('https://'), 'an address like "https://127.0.0.1:8443"'],
  payTo: [address, 'a Zenon address'],
  amount: [value => /^[1-9][0-9]{0,76}$/.test(value), 'the price as a string of atomic units'],
  requests: [integer(100, 10_000), 'a number from 100 to 10000'],
  hours: [integer(1, 24 * 365), 'a number of hours'],
  buyer: [value => address(value?.address) && /^[\w-]{43}$/.test(value?.capabilityPublicKey), 'the "address" and "capabilityPublicKey" of the buyer'],
};
const OPTIONAL = {
  confirmations: [integer(2, 30), 'a number from 2 to 30'],
  listen: [value => isIP(value) !== 0, 'an IP address of this computer'],
  behindProxy: [value => typeof value === 'boolean', 'true or false'],
};

function checkSettings(input) {
  const rules = { ...RULES, ...OPTIONAL };
  for (const key of Object.keys(input)) if (!Object.hasOwn(rules, key)) throw new Error(`Unknown setting "${key}"`);
  for (const [key, [accepts, expected]] of Object.entries(rules)) {
    if (!Object.hasOwn(input, key) && Object.hasOwn(OPTIONAL, key)) continue;
    if (!accepts(input[key])) throw new Error(`The setting "${key}" must be ${expected}`);
  }
  return { confirmations: 3, ...input };
}

/**
 * Creates the private directory of a new provider with its profile, the key of
 * its observer, an empty settlement journal and the public offer for the buyer.
 * `checkpoint` is a recent momentum. The observer starts to read there.
 */
export async function setUpIssuedProvider({ directory, settings: input, chain, checkpoint }) {
  const { name, hours, confirmations, ...settings } = checkSettings(input);
  // The stores accept no path through a symbolic link.
  const root = join(realpathSync(dirname(resolve(directory))), basename(directory));
  const { privateKey: attestationKey } = generateKeyPairSync('ed25519');
  const profile = createIssuedProviderProfile({
    ...settings,
    name,
    confirmations,
    directory: root,
    expiresAt: Date.now() + hours * 3_600_000,
    chain,
    authorityRecord: createIssuedProviderAuthorityRecord({
      providerId: `provider.${name}`, attestationKey, network: 'zenon:testnet', chainProfile: chain.chainProfile,
      minimumConfirmations: confirmations, checkpoint, rpcUrl: chain.rpcUrl, rpcTimeoutMs: chain.rpcTimeoutMs,
    }),
  });
  const text = canonicalJson(profile);
  // The provider command applies the same checks when it starts.
  decodeIssuedProviderOperatorBootstrap(text);

  const { resourceUrl, selection, terms, authorityRecord } = profile.funding;
  const offer = {
    resourceUrl, ...selection, requests: terms.totalUnits, expiresAt: terms.expiresAt, requirement: terms.requirement,
    // With these a buyer can check that the payment commits to this very offer.
    provider: { offer: profile.offer, authorityRecord },
  };
  mkdirSync(root, { mode: 0o700 });
  mkdirSync(profile.funding.observerRoot, { mode: 0o700 });
  await new SettlementJournal(profile.journal).load();
  for (const [file, content] of [
    ['provider.json', text],
    ['attestation-key.pem', attestationKey.export({ format: 'pem', type: 'pkcs8' })],
    ['offer.json', JSON.stringify(offer, null, 2)],
  ]) writeFileSync(join(root, file), content, { mode: 0o600, flag: 'wx', flush: true });
  return { directory: root, offer };
}
