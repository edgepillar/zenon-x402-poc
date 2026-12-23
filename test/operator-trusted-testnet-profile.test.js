import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { types as utilTypes } from 'node:util';
import * as sdk from 'znn-typescript-sdk';

import {
  ExactZenonClient,
  ExactZenonFacilitator,
  assertZenonNodeReady,
} from '../src/zenon-payment.js';
import {
  assertOperatorTrustedChainEvidence,
  assertOperatorTrustedChainPolicy,
  observeOperatorTrustedChainPolicy,
} from '../src/zenon/operator-trusted-chain-policy.js';
import {
  OPERATOR_TRUST_ACKNOWLEDGEMENT,
  OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE,
  OPERATOR_TRUSTED_PUBLIC_TESTNET_NON_CLAIMS,
  OPERATOR_TRUSTED_PUBLIC_TESTNET_PROFILE_NAME,
  OPERATOR_TRUSTED_PUBLIC_TESTNET_PROVENANCE,
  OPERATOR_TRUSTED_PUBLIC_TESTNET_WARNING,
  HISTORICAL_PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_CHAIN_PROFILE,
  HISTORICAL_PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_EVENT_ID,
  HISTORICAL_PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_NON_CLAIMS,
  HISTORICAL_PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_PROFILE_NAME,
  HISTORICAL_PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_PROVENANCE,
  PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_CHAIN_PROFILE,
  PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_EVENT_ID,
  PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_NON_CLAIMS,
  PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_OPERATOR_TRUST_ACKNOWLEDGEMENT,
  PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_PROFILE_NAME,
  PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_PROVENANCE,
  PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_SDK_NETWORK_ID,
  PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_WARNING,
  PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_WSS_ACKNOWLEDGEMENT,
  PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_WSS_ENDPOINT,
  PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_CHAIN_PROFILE,
  PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_EVENT_ID,
  PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_NON_CLAIMS,
  PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_OPERATOR_TRUST_ACKNOWLEDGEMENT,
  PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_PROFILE_NAME,
  PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_PROVENANCE,
  PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_SDK_NETWORK_ID,
  PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WARNING,
  PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ACKNOWLEDGEMENT,
  PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ENDPOINT,
  TESTNET_LIVE_ACKNOWLEDGEMENT,
  isOperatorTrustedTestnetEvidence,
  isOperatorTrustedTestnetPolicy,
  isPublicTestnetDynamicPlasmaEpochPolicy,
  PUBLIC_TESTNET_EPOCHS,
  isPublicTestnetDynamicPlasmaExecutionPolicy,
  isPublicTestnetDynamicPlasmaResetEpochExecutionPolicy,
  isPublicTestnetDynamicPlasmaResetEpochPolicy,
  selectPublicTestnetDynamicPlasmaEpochPolicy,
  publicTestnetDynamicPlasmaEnforcementHeight,
  selectPublicTestnetDynamicPlasmaResetEpochExecutionPolicy,
  selectPublicTestnetEpochPolicy,
  selectPublicTestnetDynamicPlasmaResetEpochPolicy,
  selectOperatorTrustedTestnetPolicy,
} from '../src/zenon/operator-trusted-testnet-profile.js';

const EXPECTED_PROFILE_NAME = 'historical-testnet-wiki-height-2-2021-12-17-v1';
const EXPECTED_ACKNOWLEDGEMENT =
  'I_UNDERSTAND_THIS_ANCHOR_DOES_NOT_AUTHENTICATE_THE_CONNECTED_NODE';
const EXPECTED_LIVE_ACKNOWLEDGEMENT = 'I_UNDERSTAND_TESTNET_ONLY';
const EXPECTED_CHAIN_PROFILE = Object.freeze({
  version: 1,
  chainIdentifier: '3',
  genesisMomentumHash: '761f482683e6d0ed1f92af1140418b989b89c474d3491a2f4651bce99954bed6',
});
const EXPECTED_HEIGHT_TWO_HASH =
  '5efd0e49736f2a1ff7eeef3e3e73fbbb087471ff1097d2e41041942adccdec93';

function matchingContext(overrides = {}, observationCount = 10) {
  const calls = [];
  const zenon = {
    ledger: {
      async getMomentumsByHeight(...args) {
        calls.push(args);
        return {
          count: observationCount,
          list: [{
            version: 1,
            chainIdentifier: 3,
            hash: EXPECTED_HEIGHT_TWO_HASH,
            previousHash: EXPECTED_CHAIN_PROFILE.genesisMomentumHash,
            height: 2,
          }],
        };
      },
    },
  };
  return {
    calls,
    context: {
      zenon,
      expectedChainProfile: { ...EXPECTED_CHAIN_PROFILE },
      frontierMomentum: {
        chainIdentifier: 3,
        hash: 'f'.repeat(64),
        height: 10,
      },
      ...overrides,
    },
  };
}

function dynamicPlasmaEpochSelection(overrides = {}) {
  return {
    eventId: PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_EVENT_ID,
    liveAcknowledgement: TESTNET_LIVE_ACKNOWLEDGEMENT,
    operatorTrustAcknowledgement:
      PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_OPERATOR_TRUST_ACKNOWLEDGEMENT,
    profileName: PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_PROFILE_NAME,
    rpcEndpoint: PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_WSS_ENDPOINT,
    wssAcknowledgement:
      PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_WSS_ACKNOWLEDGEMENT,
    ...overrides,
  };
}

function dynamicPlasmaEpochContext({
  expectedChainProfile = {
    ...PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_CHAIN_PROFILE,
  },
  heightTwoHash = PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_PROVENANCE.observationHash,
  heightTwoPreviousHash =
    PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_CHAIN_PROFILE.genesisMomentumHash,
} = {}) {
  const calls = [];
  return {
    calls,
    context: {
      expectedChainProfile,
      frontierMomentum: {
        chainIdentifier: Number(
          PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_CHAIN_PROFILE.chainIdentifier,
        ),
        hash: 'f'.repeat(64),
        height: 10,
      },
      zenon: {
        ledger: {
          getMomentumsByHeight(...args) {
            calls.push(args);
            return {
              count: 10,
              list: [{
                version: 1,
                chainIdentifier: Number(
                  PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_CHAIN_PROFILE.chainIdentifier,
                ),
                hash: heightTwoHash,
                previousHash: heightTwoPreviousHash,
                height: 2,
              }],
            };
          },
        },
      },
    },
  };
}

function dynamicPlasmaResetEpochSelection(overrides = {}) {
  return {
    eventId: PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_EVENT_ID,
    evidenceWssEndpoint:
      PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ENDPOINT,
    liveAcknowledgement: TESTNET_LIVE_ACKNOWLEDGEMENT,
    operatorTrustAcknowledgement:
      PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_OPERATOR_TRUST_ACKNOWLEDGEMENT,
    profileName: PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_PROFILE_NAME,
    wssAcknowledgement:
      PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ACKNOWLEDGEMENT,
    ...overrides,
  };
}

function dynamicPlasmaResetEpochExecutionSelection(overrides = {}) {
  return {
    eventId: PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_EVENT_ID,
    liveAcknowledgement: TESTNET_LIVE_ACKNOWLEDGEMENT,
    operatorTrustAcknowledgement:
      PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_OPERATOR_TRUST_ACKNOWLEDGEMENT,
    profileName: PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_PROFILE_NAME,
    rpcEndpoint: PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ENDPOINT,
    wssAcknowledgement:
      PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ACKNOWLEDGEMENT,
    ...overrides,
  };
}

function dynamicPlasmaResetEpochContext({
  expectedChainProfile = {
    ...PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_CHAIN_PROFILE,
  },
  heightTwoHash =
    PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_PROVENANCE.observationHash,
  heightTwoPreviousHash =
    PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_CHAIN_PROFILE.genesisMomentumHash,
  heightTwoVersion = 1,
} = {}) {
  const calls = [];
  const chainIdentifier = Number(
    PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_CHAIN_PROFILE.chainIdentifier,
  );
  return {
    calls,
    context: {
      expectedChainProfile,
      frontierMomentum: {
        chainIdentifier,
        hash: 'f'.repeat(64),
        height: Math.max(
          10,
          PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_PROVENANCE
            .dynamicPlasmaEnforcementHeight,
        ),
      },
      zenon: {
        ledger: {
          getMomentumsByHeight(...args) {
            calls.push(args);
            return {
              count: 10,
              list: [{
                version: heightTwoVersion,
                chainIdentifier,
                hash: heightTwoHash,
                previousHash: heightTwoPreviousHash,
                height: 2,
              }],
            };
          },
        },
      },
    },
  };
}


async function settledMatchingContext() {
  const candidate = matchingContext();
  const observation = await candidate.context.zenon.ledger.getMomentumsByHeight(2, 1);
  const settledObservation = Promise.resolve(observation);
  await settledObservation;
  candidate.calls.length = 0;
  candidate.context.zenon.ledger.getMomentumsByHeight = function getMomentumsByHeight(...args) {
    candidate.calls.push(args);
    return settledObservation;
  };
  return candidate;
}

async function addSettledPublicReadinessReads(candidate) {
  const networkInfo = Promise.resolve({
    numPeers: 1,
    self: { publicKey: 'synthetic-node-key', ip: 'synthetic-node-address' },
    peers: [],
  });
  const syncInfo = Promise.resolve({ state: 2, currentHeight: 10, targetHeight: 10 });
  const frontier = Promise.resolve(candidate.context.frontierMomentum);
  await Promise.all([networkInfo, syncInfo, frontier]);
  candidate.context.zenon.stats = {
    networkInfo() { return networkInfo; },
    syncInfo() { return syncInfo; },
  };
  candidate.context.zenon.ledger.getFrontierMomentum = function getFrontierMomentum() {
    return frontier;
  };
  return candidate;
}

async function withReplacedProperties(replacements, execute) {
  const getDescriptor = Object.getOwnPropertyDescriptor;
  const defineProperty = Object.defineProperty;
  const originals = [];
  for (let index = 0; index < replacements.length; index += 1) {
    const [target, key, value] = replacements[index];
    originals.push([target, key, getDescriptor(target, key)]);
    defineProperty(target, key, {
      value,
      configurable: true,
      writable: true,
    });
  }
  try {
    return await execute();
  } finally {
    for (let index = originals.length - 1; index >= 0; index -= 1) {
      const [target, key, descriptor] = originals[index];
      defineProperty(target, key, descriptor);
    }
  }
}

function assertAsyncReturnShield(value) {
  const descriptor = Object.getOwnPropertyDescriptor(value, 'then');
  assert.equal(Object.hasOwn(descriptor, 'value'), true);
  assert.equal(descriptor.value, undefined);
  assert.equal(descriptor.enumerable, false);
  assert.equal(descriptor.configurable, false);
  assert.equal(descriptor.writable, false);
}

test('historical public-testnet policy is exact, immutable, provenance-pinned data with explicit non-claims', () => {
  assert.equal(OPERATOR_TRUSTED_PUBLIC_TESTNET_PROFILE_NAME, EXPECTED_PROFILE_NAME);
  assert.equal(OPERATOR_TRUST_ACKNOWLEDGEMENT, EXPECTED_ACKNOWLEDGEMENT);
  assert.equal(TESTNET_LIVE_ACKNOWLEDGEMENT, EXPECTED_LIVE_ACKNOWLEDGEMENT);
  assert.equal(
    OPERATOR_TRUSTED_PUBLIC_TESTNET_WARNING,
    'Warning: this historical public-testnet anchor is operator trusted; remote chain identity is not authenticated.',
  );
  assert.deepEqual(OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE, EXPECTED_CHAIN_PROFILE);
  assert.deepEqual(OPERATOR_TRUSTED_PUBLIC_TESTNET_PROVENANCE, {
    repository: 'zenon-network/znn-wiki',
    revision: 'cad4cde3aea2e962a1713958323699c3298790ae',
    path: 'api.md',
    sourceDate: '2021-12-17',
    observationHeight: 2,
    observationHash: EXPECTED_HEIGHT_TWO_HASH,
    derivation: 'height-2 previousHash',
  });
  assert.deepEqual(OPERATOR_TRUSTED_PUBLIC_TESTNET_NON_CLAIMS, {
    authoritativeCurrentNetworkRelease: false,
    signedTrustArtifact: false,
    authenticatedRpcEndpoint: false,
    canonicalRemoteChainIdentity: false,
    verifiedFrontierLineage: false,
    productionReadiness: false,
  });
  for (const value of [
    OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE,
    OPERATOR_TRUSTED_PUBLIC_TESTNET_PROVENANCE,
    OPERATOR_TRUSTED_PUBLIC_TESTNET_NON_CLAIMS,
  ]) {
    assert.equal(Object.isFrozen(value), true);
  }
});

test('operator-trusted profile selection is exact and has no default, alias, coercion, or acknowledgement fallback', () => {
  const policy = selectOperatorTrustedTestnetPolicy(
    EXPECTED_PROFILE_NAME,
    EXPECTED_ACKNOWLEDGEMENT,
    EXPECTED_LIVE_ACKNOWLEDGEMENT,
  );
  assert.equal(Object.isFrozen(policy), true);
  assert.equal(isOperatorTrustedTestnetPolicy(policy), true);
  assert.equal(policy.profileName, EXPECTED_PROFILE_NAME);
  assert.equal(policy.trustMode, 'operator-trusted-historical-observation');
  assert.equal(policy.remoteChainAuthenticated, false);
  assert.equal(policy.warning, OPERATOR_TRUSTED_PUBLIC_TESTNET_WARNING);

  const first = policy.chainProfile();
  const second = policy.chainProfile();
  assert.deepEqual(first, EXPECTED_CHAIN_PROFILE);
  assert.deepEqual(second, EXPECTED_CHAIN_PROFILE);
  assert.notEqual(first, second);
  first.chainIdentifier = '4';
  assert.deepEqual(policy.chainProfile(), EXPECTED_CHAIN_PROFILE);

  for (const profileName of [
    undefined,
    null,
    '',
    'testnet',
    'current',
    'latest',
    EXPECTED_PROFILE_NAME.toUpperCase(),
    ` ${EXPECTED_PROFILE_NAME}`,
    { toString: () => EXPECTED_PROFILE_NAME },
  ]) {
    assert.throws(() => selectOperatorTrustedTestnetPolicy(
      profileName,
      EXPECTED_ACKNOWLEDGEMENT,
      EXPECTED_LIVE_ACKNOWLEDGEMENT,
    ));
  }

  for (const acknowledgement of [
    undefined,
    null,
    '',
    'I_UNDERSTAND_TESTNET_ONLY',
    EXPECTED_ACKNOWLEDGEMENT.toLowerCase(),
    `${EXPECTED_ACKNOWLEDGEMENT} `,
    { toString: () => EXPECTED_ACKNOWLEDGEMENT },
  ]) {
    assert.throws(() => selectOperatorTrustedTestnetPolicy(
      EXPECTED_PROFILE_NAME,
      acknowledgement,
      EXPECTED_LIVE_ACKNOWLEDGEMENT,
    ));
  }

  for (const liveAcknowledgement of [
    undefined,
    null,
    '',
    EXPECTED_ACKNOWLEDGEMENT,
    EXPECTED_LIVE_ACKNOWLEDGEMENT.toLowerCase(),
    `${EXPECTED_LIVE_ACKNOWLEDGEMENT} `,
    { toString: () => EXPECTED_LIVE_ACKNOWLEDGEMENT },
  ]) {
    assert.throws(() => selectOperatorTrustedTestnetPolicy(
      EXPECTED_PROFILE_NAME,
      EXPECTED_ACKNOWLEDGEMENT,
      liveAcknowledgement,
    ));
  }
});

test('Dynamic Plasma epoch profile is distinct, immutable, and preserves the historical profile', () => {
  const historicalPolicy = selectOperatorTrustedTestnetPolicy(
    EXPECTED_PROFILE_NAME,
    EXPECTED_ACKNOWLEDGEMENT,
    EXPECTED_LIVE_ACKNOWLEDGEMENT,
  );
  const policy = selectPublicTestnetDynamicPlasmaEpochPolicy(
    dynamicPlasmaEpochSelection(),
  );

  assert.equal(historicalPolicy.profileName, EXPECTED_PROFILE_NAME);
  assert.deepEqual(historicalPolicy.chainProfile(), EXPECTED_CHAIN_PROFILE);
  assert.notEqual(policy, historicalPolicy);
  assert.equal(Object.isFrozen(policy), true);
  assert.equal(isOperatorTrustedTestnetPolicy(policy), true);
  assert.equal(isPublicTestnetDynamicPlasmaEpochPolicy(policy), true);
  assert.equal(policy.profileName, PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_PROFILE_NAME);
  assert.equal(policy.epochEventId, PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_EVENT_ID);
  assert.equal(policy.rpcEndpoint, PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_WSS_ENDPOINT);
  assert.equal(policy.trustMode, 'operator-trusted-public-testnet-dynamic-plasma-epoch');
  assert.equal(policy.remoteChainAuthenticated, false);
  assert.equal(policy.warning, PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_WARNING);
  assert.equal(PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_SDK_NETWORK_ID, '3');

  const first = policy.chainProfile();
  const second = policy.chainProfile();
  assert.deepEqual(first, PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_CHAIN_PROFILE);
  assert.deepEqual(second, PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_CHAIN_PROFILE);
  assert.notEqual(first, second);
  assert.equal(Object.isFrozen(first), true);
  assert.throws(() => {
    first.chainIdentifier = '3';
  }, TypeError);

  assert.equal(PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_PROVENANCE.nodePlanSchemaVersion, 1);
  assert.equal(
    PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_PROVENANCE.nodePlanEventId,
    PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_EVENT_ID,
  );
  assert.equal(PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_PROVENANCE.dynamicPlasmaActivated, true);
  assert.equal(PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_PROVENANCE.dynamicPlasmaEnforcementHeight, 10);
  assert.equal(PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_PROVENANCE.observationHeight, 2);
  assert.equal(PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_PROVENANCE.planStableAcrossBoundedReads, true);
  assert.equal(
    PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_PROVENANCE.heightTwoPreviousHashMatchedHeightOne,
    true,
  );
  assert.match(
    PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_CHAIN_PROFILE.genesisMomentumHash,
    /^[0-9a-f]{64}$/,
  );
  assert.match(
    PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_PROVENANCE.observationHash,
    /^[0-9a-f]{64}$/,
  );
  assert.deepEqual(PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_NON_CLAIMS, {
    authoritativeCurrentNetworkRelease: false,
    signedTrustArtifact: false,
    authenticatedRpcChainIdentity: false,
    canonicalRemoteChainIdentity: false,
    consensusFinality: false,
    binaryAttestation: false,
    verifiedFrontierLineage: false,
    productionReadiness: false,
  });
  for (const value of [
    PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_CHAIN_PROFILE,
    PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_PROVENANCE,
    PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_NON_CLAIMS,
  ]) {
    assert.equal(Object.isFrozen(value), true);
  }
});

test('Dynamic Plasma epoch selection has no default, alias, wrong epoch, WS, or hostile-input fallback', () => {
  for (const overrides of [
    { profileName: undefined },
    { profileName: 'testnet' },
    { profileName: 'latest' },
    { profileName: `${PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_PROFILE_NAME} ` },
    { eventId: undefined },
    { eventId: '2026-09-23T00:00:00.000Z' },
    { operatorTrustAcknowledgement: OPERATOR_TRUST_ACKNOWLEDGEMENT },
    { liveAcknowledgement: undefined },
    { rpcEndpoint: undefined },
    { rpcEndpoint: 'ws://rpc.testnet.zenon.info/' },
    { rpcEndpoint: `${PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_WSS_ENDPOINT}?fallback=1` },
    { rpcEndpoint: `${PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_WSS_ENDPOINT}#fallback` },
    { rpcEndpoint: 'wss://user@rpc.testnet.zenon.info/' },
    { wssAcknowledgement: undefined },
    { wssAcknowledgement: TESTNET_LIVE_ACKNOWLEDGEMENT },
  ]) {
    assert.throws(() => selectPublicTestnetDynamicPlasmaEpochPolicy(
      dynamicPlasmaEpochSelection(overrides),
    ));
  }
  assert.throws(() => selectPublicTestnetDynamicPlasmaEpochPolicy(undefined));
  assert.throws(() => selectPublicTestnetDynamicPlasmaEpochPolicy({
    ...dynamicPlasmaEpochSelection(),
    extra: true,
  }));

  let proxyTrapCalls = 0;
  const proxied = new Proxy(dynamicPlasmaEpochSelection(), {
    get() {
      proxyTrapCalls += 1;
      throw new Error('proxy get trap must not execute');
    },
    ownKeys() {
      proxyTrapCalls += 1;
      throw new Error('proxy ownKeys trap must not execute');
    },
  });
  assert.throws(() => selectPublicTestnetDynamicPlasmaEpochPolicy(proxied));
  assert.equal(proxyTrapCalls, 0);

  let getterCalls = 0;
  const accessor = dynamicPlasmaEpochSelection();
  Object.defineProperty(accessor, 'eventId', {
    enumerable: true,
    get() {
      getterCalls += 1;
      return PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_EVENT_ID;
    },
  });
  assert.throws(() => selectPublicTestnetDynamicPlasmaEpochPolicy(accessor));
  assert.equal(getterCalls, 0);
});

test('Dynamic Plasma epoch observation rejects the wrong genesis or height-two identity', async () => {
  const policy = selectPublicTestnetDynamicPlasmaEpochPolicy(
    dynamicPlasmaEpochSelection(),
  );
  const matching = dynamicPlasmaEpochContext();
  const evidence = await policy.observeChainTrust(matching.context);
  assert.deepEqual(matching.calls, [[2, 1]]);
  assert.equal(isOperatorTrustedTestnetEvidence(evidence), true);
  assert.deepEqual(evidence.chainProfile, PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_CHAIN_PROFILE);
  assert.equal(evidence.remoteChainAuthenticated, false);

  const wrongGenesis = dynamicPlasmaEpochContext({
    expectedChainProfile: {
      ...PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_CHAIN_PROFILE,
      genesisMomentumHash: '0'.repeat(64),
    },
  });
  await assert.rejects(policy.observeChainTrust(wrongGenesis.context));
  assert.deepEqual(wrongGenesis.calls, []);

  const wrongHeightTwo = dynamicPlasmaEpochContext({
    heightTwoHash: '0'.repeat(64),
  });
  await assert.rejects(policy.observeChainTrust(wrongHeightTwo.context));
  assert.deepEqual(wrongHeightTwo.calls, [[2, 1]]);

  const wrongHeightOneLink = dynamicPlasmaEpochContext({
    heightTwoPreviousHash: '0'.repeat(64),
  });
  await assert.rejects(policy.observeChainTrust(wrongHeightOneLink.context));
  assert.deepEqual(wrongHeightOneLink.calls, [[2, 1]]);
});

test('historical Dynamic Plasma reset epoch data remains immutable and inactive', () => {
  assert.equal(
    HISTORICAL_PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_PROFILE_NAME,
    'public-testnet-dynamic-plasma-reset-epoch-2026-09-24t11-14-13-445z-v1',
  );
  assert.equal(
    HISTORICAL_PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_EVENT_ID,
    '2026-09-24T11:14:13.445Z',
  );
  assert.deepEqual(
    HISTORICAL_PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_CHAIN_PROFILE,
    {
      version: 1,
      chainIdentifier: '73404',
      genesisMomentumHash: 'd0585e9dc3890b47941719a40e39b2e71172f468a41e206f31541344cb9f4683',
    },
  );
  assert.deepEqual(
    HISTORICAL_PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_PROVENANCE,
    {
      nodePlanUrl: 'https://testnet.zenon.info/node-plan.json',
      genesisUrl: 'https://testnet.zenon.info/genesis.json',
      endpointAdvertisementUrl: 'https://testnet.zenon.info/llms.txt',
      nodePlanSchemaVersion: 1,
      nodePlanEventId:
        HISTORICAL_PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_EVENT_ID,
      nodePlanPublishedAt: '2026-09-24T11:14:13.445Z',
      nodePlanFinalizedAt: '2026-09-24T11:14:09.756Z',
      nodePlanGenesisStartAt: '2026-09-24T11:15:00.000Z',
      nodePlanApplyAt: '2026-09-24T11:13:23.000Z',
      nodePlanWipeData: true,
      nodePlanGoZenonRepository:
        'https://github.com/zenon-network/go-zenon.git',
      nodePlanGoZenonRef: 'dev',
      nodePlanGoZenonCommit: '32b96d9241a53966c31c310bd637e57562300255',
      nodePlanDeploymentRepository:
        'https://github.com/hypercore-one/deployment.git',
      nodePlanDeploymentRef: 'main',
      nodePlanDeploymentCommit: '0cf7877212412fe7a714ed964bd6e55fc28c7887',
      genesisTimestampSec: 1790248500,
      dynamicPlasmaActivated: true,
      dynamicPlasmaEnforcementHeight: 10,
      evidenceWssEndpoint: 'wss://rpc.testnet.zenon.info',
      observationHeight: 2,
      observationHash:
        '25b012e4771551a55ce64971fad3907d5950bcb6b4719340db87fbeb7f6e9e27',
      heightTwoVersion: 1,
      derivation: 'height-1 hash with height-2 previousHash linkage',
      genesisMomentumHashBasis:
        'independently recomputed from published genesis using the exact node-plan-pinned go-zenon source and an official checksum-verified temporary Go toolchain; matched a bounded TLS WSS height-1 read',
      genesisMomentumHashRecomputedFromPinnedSource: true,
      temporaryGoToolchainChecksumVerified: true,
      planStableAcrossBoundedReads: true,
      publicInputsStableBeforeEdit: true,
      advertisedWssEndpointMatched: true,
      heightTwoPreviousHashMatchedHeightOne: true,
      previousEpochProfileMismatch: true,
      postEnforcementFrontierObserved: true,
      frontierAtOrAboveEnforcementHeight: true,
      postEnforcementFrontierVersion: 2,
      nextFusionPricePositive: true,
      nextWorkPricePositive: true,
    },
  );
  assert.deepEqual(
    HISTORICAL_PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_NON_CLAIMS,
    {
      authoritativeCurrentNetworkRelease: false,
      signedTrustArtifact: false,
      authenticatedRpcChainIdentity: false,
      canonicalRemoteChainIdentity: false,
      consensusFinality: false,
      binaryAttestation: false,
      verifiedFrontierLineage: false,
      liveActivationAuthorized: false,
      productionReadiness: false,
    },
  );
  for (const value of [
    HISTORICAL_PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_CHAIN_PROFILE,
    HISTORICAL_PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_PROVENANCE,
    HISTORICAL_PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_NON_CLAIMS,
  ]) {
    assert.equal(Object.isFrozen(value), true);
  }
  assert.throws(() => selectPublicTestnetDynamicPlasmaResetEpochPolicy(
    dynamicPlasmaResetEpochSelection({
      eventId:
        HISTORICAL_PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_EVENT_ID,
      profileName:
        HISTORICAL_PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_PROFILE_NAME,
    }),
  ));
});

test('current Dynamic Plasma reset epoch is a distinct immutable offline profile and preserves prior profiles', () => {
  const historicalPolicy = selectOperatorTrustedTestnetPolicy(
    EXPECTED_PROFILE_NAME,
    EXPECTED_ACKNOWLEDGEMENT,
    EXPECTED_LIVE_ACKNOWLEDGEMENT,
  );
  const previousEpochPolicy = selectPublicTestnetDynamicPlasmaEpochPolicy(
    dynamicPlasmaEpochSelection(),
  );
  const resetEpochPolicy =
    selectPublicTestnetDynamicPlasmaResetEpochPolicy(
      dynamicPlasmaResetEpochSelection(),
    );

  assert.equal(
    PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_PROFILE_NAME,
    "public-testnet-dynamic-plasma-reset-epoch-2026-09-24t19-26-19-155z-v1",
  );
  assert.equal(
    PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_EVENT_ID,
    "2026-09-24T19:26:19.155Z",
  );
  assert.equal(
    PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ENDPOINT,
    "wss://rpc.testnet.zenon.info",
  );
  assert.equal(PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_SDK_NETWORK_ID, '3');
  assert.deepEqual(PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_CHAIN_PROFILE, {
    version: 1,
    chainIdentifier: "73404",
    genesisMomentumHash: "6ea609aedc6d9547c0d9e29bc1ee2542ccb8bb5c8ab7c744180dcb2785f8ad91",
  });
  assert.deepEqual(
    PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_PROVENANCE,
    {
    nodePlanUrl: "https://testnet.zenon.info/node-plan.json",
    genesisUrl: "https://testnet.zenon.info/genesis.json",
    endpointAdvertisementUrl: "https://testnet.zenon.info/llms.txt",
    nodePlanSchemaVersion: 1,
    nodePlanEventId: PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_EVENT_ID,
    nodePlanPublishedAt: "2026-09-24T19:26:19.155Z",
    nodePlanFinalizedAt: "2026-09-24T19:26:13.047Z",
    nodePlanGenesisStartAt: "2026-09-24T19:27:00.000Z",
    nodePlanApplyAt: "2026-09-24T19:25:51.000Z",
    nodePlanWipeData: true,
    nodePlanGoZenonRepository: "https://github.com/zenon-network/go-zenon.git",
    nodePlanGoZenonRef: "dev",
    nodePlanGoZenonCommit: "3a4131e63881058b6ce2ee81d3a41d0033fafc99",
    nodePlanDeploymentRepository: "https://github.com/hypercore-one/deployment.git",
    nodePlanDeploymentRef: "main",
    nodePlanDeploymentCommit: "0cf7877212412fe7a714ed964bd6e55fc28c7887",
    genesisTimestampSec: 1790278020,
    dynamicPlasmaActivated: true,
    dynamicPlasmaEnforcementHeight: 10,
    evidenceWssEndpoint:
      PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ENDPOINT,
    observationHeight: 2,
    observationHash: "9508041a766014ac86978a5bb6dc3f07fa7fca8ddb74257437d72edd5f4c800e",
    heightTwoVersion: 1,
    derivation: 'height-1 hash with height-2 previousHash linkage',
    genesisMomentumHashBasis:
      'independently recomputed from published genesis using the exact node-plan-pinned go-zenon source and an official checksum-verified temporary Go toolchain; matched a bounded TLS WSS height-1 read',
    genesisMomentumChangesHash: "4d9b99bf1641ddf7c8c3890ad49ad2e0f031439dff8bb455c0a53680248a01dd",
    genesisMomentumHashRecomputedFromPinnedSource: true,
    genesisMomentumChangesHashMatchedObservedChain: true,
    fullHeightOneHashMatchedObservedChain: true,
    temporaryGoToolchainChecksumVerified: true,
    planStableAcrossBoundedReads: true,
    publicInputsStableBeforeEdit: true,
    advertisedWssEndpointMatched: true,
    heightTwoPreviousHashMatchedHeightOne: true,
    previousEpochProfileMismatch: true,
    postEnforcementFrontierObserved: true,
    frontierAtOrAboveEnforcementHeight: true,
    postEnforcementFrontierVersion: 2,
    nextFusionPricePositive: true,
    nextWorkPricePositive: true,
  },
  );
  assert.deepEqual(PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_NON_CLAIMS, {
    authoritativeCurrentNetworkRelease: false,
    signedTrustArtifact: false,
    authenticatedRpcChainIdentity: false,
    canonicalRemoteChainIdentity: false,
    consensusFinality: false,
    binaryAttestation: false,
    verifiedFrontierLineage: false,
    liveActivationAuthorized: false,
    productionReadiness: false,
  });

  assert.equal(historicalPolicy.profileName, EXPECTED_PROFILE_NAME);
  assert.deepEqual(historicalPolicy.chainProfile(), EXPECTED_CHAIN_PROFILE);
  assert.equal(
    previousEpochPolicy.profileName,
    PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_PROFILE_NAME,
  );
  assert.deepEqual(
    previousEpochPolicy.chainProfile(),
    PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_CHAIN_PROFILE,
  );
  assert.notEqual(resetEpochPolicy, historicalPolicy);
  assert.notEqual(resetEpochPolicy, previousEpochPolicy);
  assert.notEqual(
    resetEpochPolicy.chainProfile().genesisMomentumHash,
    previousEpochPolicy.chainProfile().genesisMomentumHash,
  );
  assert.equal(Object.isFrozen(resetEpochPolicy), true);
  assert.equal(isOperatorTrustedTestnetPolicy(resetEpochPolicy), false);
  assert.equal(
    isPublicTestnetDynamicPlasmaResetEpochPolicy(resetEpochPolicy),
    true,
  );
  assert.equal(
    isPublicTestnetDynamicPlasmaEpochPolicy(resetEpochPolicy),
    false,
  );
  assert.equal(
    isPublicTestnetDynamicPlasmaResetEpochPolicy(previousEpochPolicy),
    false,
  );
  assert.equal(resetEpochPolicy.offlineOnly, true);
  assert.equal(Object.hasOwn(resetEpochPolicy, 'rpcEndpoint'), false);
  assert.equal(Object.hasOwn(resetEpochPolicy, 'observeChainTrust'), false);
  assert.equal(
    resetEpochPolicy.evidenceWssEndpoint,
    PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ENDPOINT,
  );
  assert.equal(
    resetEpochPolicy.trustMode,
    'operator-trusted-public-testnet-dynamic-plasma-reset-epoch',
  );
  assert.equal(resetEpochPolicy.remoteChainAuthenticated, false);
  assert.equal(
    resetEpochPolicy.warning,
    PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WARNING,
  );

  const first = resetEpochPolicy.chainProfile();
  const second = resetEpochPolicy.chainProfile();
  assert.deepEqual(first, PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_CHAIN_PROFILE);
  assert.deepEqual(second, PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_CHAIN_PROFILE);
  assert.notEqual(first, second);
  assert.equal(Object.isFrozen(first), true);
  assert.throws(() => {
    first.chainIdentifier = '3';
  }, TypeError);

  for (const value of [
    PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_CHAIN_PROFILE,
    PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_PROVENANCE,
    PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_NON_CLAIMS,
  ]) {
    assert.equal(Object.isFrozen(value), true);
  }
});

test('Dynamic Plasma reset epoch selection has no default, alias, fallback, or hostile-input path', () => {
  for (const overrides of [
    { profileName: undefined },
    { profileName: 'testnet' },
    { profileName: PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_PROFILE_NAME },
    {
      profileName:
        `${PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_PROFILE_NAME} `,
    },
    { eventId: undefined },
    { eventId: PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_EVENT_ID },
    { evidenceWssEndpoint: undefined },
    { evidenceWssEndpoint: PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_WSS_ENDPOINT },
    {
      evidenceWssEndpoint:
        `${PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ENDPOINT}?fallback=1`,
    },
    {
      evidenceWssEndpoint:
        `${PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ENDPOINT}#fallback`,
    },
    { operatorTrustAcknowledgement: OPERATOR_TRUST_ACKNOWLEDGEMENT },
    { liveAcknowledgement: undefined },
    { wssAcknowledgement: undefined },
    { wssAcknowledgement: TESTNET_LIVE_ACKNOWLEDGEMENT },
  ]) {
    assert.throws(() => selectPublicTestnetDynamicPlasmaResetEpochPolicy(
      dynamicPlasmaResetEpochSelection(overrides),
    ));
  }

  assert.throws(
    () => selectPublicTestnetDynamicPlasmaResetEpochPolicy(undefined),
  );
  assert.throws(() => selectPublicTestnetDynamicPlasmaResetEpochPolicy({
    ...dynamicPlasmaResetEpochSelection(),
    rpcEndpoint: PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ENDPOINT,
  }));
  assert.throws(() => selectPublicTestnetDynamicPlasmaResetEpochPolicy(
    dynamicPlasmaEpochSelection(),
  ));
  assert.throws(() => selectPublicTestnetDynamicPlasmaEpochPolicy(
    dynamicPlasmaResetEpochSelection(),
  ));

  let proxyTrapCalls = 0;
  const proxied = new Proxy(dynamicPlasmaResetEpochSelection(), {
    get() {
      proxyTrapCalls += 1;
      throw new Error('proxy get trap must not execute');
    },
    ownKeys() {
      proxyTrapCalls += 1;
      throw new Error('proxy ownKeys trap must not execute');
    },
  });
  assert.throws(
    () => selectPublicTestnetDynamicPlasmaResetEpochPolicy(proxied),
  );
  assert.equal(proxyTrapCalls, 0);

  let getterCalls = 0;
  const accessor = dynamicPlasmaResetEpochSelection();
  Object.defineProperty(accessor, 'eventId', {
    enumerable: true,
    get() {
      getterCalls += 1;
      return PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_EVENT_ID;
    },
  });
  assert.throws(
    () => selectPublicTestnetDynamicPlasmaResetEpochPolicy(accessor),
  );
  assert.equal(getterCalls, 0);
});

test('Dynamic Plasma reset epoch is rejected by generic policy, observation, evidence, and payment families', async () => {
  const policy = selectPublicTestnetDynamicPlasmaResetEpochPolicy(
    dynamicPlasmaResetEpochSelection(),
  );
  const matching = dynamicPlasmaResetEpochContext();

  assert.equal(isPublicTestnetDynamicPlasmaResetEpochPolicy(policy), true);
  assert.equal(isOperatorTrustedTestnetPolicy(policy), false);
  assert.equal(Object.hasOwn(policy, 'observeChainTrust'), false);
  assert.equal(
    PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_PROVENANCE.heightTwoVersion,
    1,
  );
  assert.throws(
    () => assertOperatorTrustedChainPolicy(policy, policy.chainProfile()),
    { code: 'operator_trusted_chain_policy_invalid' },
  );
  await assert.rejects(
    observeOperatorTrustedChainPolicy(policy, matching.context),
    { code: 'operator_trusted_chain_policy_invalid' },
  );
  assert.deepEqual(matching.calls, []);

  const fabricatedEvidence = Object.freeze({
    trustMode: policy.trustMode,
    remoteChainAuthenticated: false,
    chainProfile: policy.chainProfile(),
    observationHeight: 2,
  });
  assert.equal(isOperatorTrustedTestnetEvidence(fabricatedEvidence), false);
  assert.throws(
    () => assertOperatorTrustedChainEvidence(policy, fabricatedEvidence),
    { code: 'operator_trusted_chain_policy_invalid' },
  );

  for (const Runtime of [ExactZenonClient, ExactZenonFacilitator]) {
    assert.throws(
      () => new Runtime({ operatorTrustedChainPolicy: policy }),
      { code: 'operator_trusted_chain_policy_invalid' },
    );
  }
});

test('Dynamic Plasma reset epoch execution policy is distinct, explicit, and generically observable', async () => {
  const offlinePolicy = selectPublicTestnetDynamicPlasmaResetEpochPolicy(
    dynamicPlasmaResetEpochSelection(),
  );
  const previousEpochPolicy = selectPublicTestnetDynamicPlasmaEpochPolicy(
    dynamicPlasmaEpochSelection(),
  );
  const executionPolicy =
    selectPublicTestnetDynamicPlasmaResetEpochExecutionPolicy(
      dynamicPlasmaResetEpochExecutionSelection(),
    );

  assert.notEqual(executionPolicy, offlinePolicy);
  assert.notEqual(executionPolicy, previousEpochPolicy);
  assert.equal(offlinePolicy.offlineOnly, true);
  assert.equal(isOperatorTrustedTestnetPolicy(offlinePolicy), false);
  assert.equal(isPublicTestnetDynamicPlasmaResetEpochPolicy(offlinePolicy), true);
  assert.equal(
    isPublicTestnetDynamicPlasmaResetEpochExecutionPolicy(offlinePolicy),
    false,
  );
  assert.equal(Object.isFrozen(executionPolicy), true);
  assert.equal(isOperatorTrustedTestnetPolicy(executionPolicy), true);
  assert.equal(
    isPublicTestnetDynamicPlasmaResetEpochExecutionPolicy(executionPolicy),
    true,
  );
  assert.equal(
    isPublicTestnetDynamicPlasmaResetEpochPolicy(executionPolicy),
    false,
  );
  assert.equal(isPublicTestnetDynamicPlasmaEpochPolicy(executionPolicy), false);
  assert.equal(executionPolicy.profileName,
    PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_PROFILE_NAME);
  assert.equal(executionPolicy.epochEventId,
    PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_EVENT_ID);
  assert.equal(executionPolicy.rpcEndpoint,
    PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ENDPOINT);
  assert.equal(
    executionPolicy.trustMode,
    'operator-trusted-public-testnet-dynamic-plasma-reset-epoch-execution',
  );
  assert.equal(executionPolicy.remoteChainAuthenticated, false);
  assert.equal(Object.hasOwn(executionPolicy, 'offlineOnly'), false);
  assert.equal(Object.hasOwn(executionPolicy, 'evidenceWssEndpoint'), false);
  assert.deepEqual(
    executionPolicy.chainProfile(),
    PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_CHAIN_PROFILE,
  );
  assert.equal(
    assertOperatorTrustedChainPolicy(
      executionPolicy,
      PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_CHAIN_PROFILE,
    ),
    executionPolicy,
  );

  const matching = dynamicPlasmaResetEpochContext();
  const evidence = await observeOperatorTrustedChainPolicy(
    executionPolicy,
    matching.context,
  );
  assert.deepEqual(matching.calls, [[2, 1]]);
  assert.equal(isOperatorTrustedTestnetEvidence(evidence), true);
  assert.equal(
    assertOperatorTrustedChainEvidence(executionPolicy, evidence),
    evidence,
  );
  assert.deepEqual(
    evidence.chainProfile,
    PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_CHAIN_PROFILE,
  );
  assert.equal(evidence.remoteChainAuthenticated, false);

  const wrongTuple = dynamicPlasmaResetEpochContext({
    heightTwoHash: '0'.repeat(64),
  });
  await assert.rejects(
    observeOperatorTrustedChainPolicy(executionPolicy, wrongTuple.context),
    { code: 'operator_trusted_chain_policy_invalid' },
  );
  assert.deepEqual(wrongTuple.calls, [[2, 1]]);
});

test('Dynamic Plasma reset epoch execution selection rejects defaults, aliases, mixed epochs, and endpoint substitution', () => {
  for (const overrides of [
    { profileName: undefined },
    { profileName: 'testnet' },
    { profileName: PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_PROFILE_NAME },
    {
      profileName:
        `${PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_PROFILE_NAME} `,
    },
    { eventId: undefined },
    { eventId: PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_EVENT_ID },
    { rpcEndpoint: undefined },
    { rpcEndpoint: PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_WSS_ENDPOINT },
    { rpcEndpoint: 'ws://rpc.testnet.zenon.info' },
    {
      rpcEndpoint:
        `${PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ENDPOINT}/`,
    },
    {
      rpcEndpoint:
        `${PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ENDPOINT}?fallback=1`,
    },
    {
      rpcEndpoint:
        `${PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ENDPOINT}#fallback`,
    },
    { operatorTrustAcknowledgement: OPERATOR_TRUST_ACKNOWLEDGEMENT },
    { liveAcknowledgement: undefined },
    { wssAcknowledgement: undefined },
    { wssAcknowledgement: TESTNET_LIVE_ACKNOWLEDGEMENT },
  ]) {
    assert.throws(
      () => selectPublicTestnetDynamicPlasmaResetEpochExecutionPolicy(
        dynamicPlasmaResetEpochExecutionSelection(overrides),
      ),
    );
  }

  assert.throws(
    () => selectPublicTestnetDynamicPlasmaResetEpochExecutionPolicy(undefined),
  );
  assert.throws(
    () => selectPublicTestnetDynamicPlasmaResetEpochExecutionPolicy({
      ...dynamicPlasmaResetEpochExecutionSelection(),
      evidenceWssEndpoint:
        PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ENDPOINT,
    }),
  );
  assert.throws(
    () => selectPublicTestnetDynamicPlasmaResetEpochExecutionPolicy(
      dynamicPlasmaResetEpochSelection(),
    ),
  );
  assert.throws(
    () => selectPublicTestnetDynamicPlasmaResetEpochPolicy(
      dynamicPlasmaResetEpochExecutionSelection(),
    ),
  );

  let proxyTrapCalls = 0;
  const proxied = new Proxy(dynamicPlasmaResetEpochExecutionSelection(), {
    get() {
      proxyTrapCalls += 1;
      throw new Error('proxy get trap must not execute');
    },
    ownKeys() {
      proxyTrapCalls += 1;
      throw new Error('proxy ownKeys trap must not execute');
    },
  });
  assert.throws(
    () => selectPublicTestnetDynamicPlasmaResetEpochExecutionPolicy(proxied),
  );
  assert.equal(proxyTrapCalls, 0);

  let getterCalls = 0;
  const accessor = dynamicPlasmaResetEpochExecutionSelection();
  Object.defineProperty(accessor, 'eventId', {
    enumerable: true,
    get() {
      getterCalls += 1;
      return PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_EVENT_ID;
    },
  });
  assert.throws(
    () => selectPublicTestnetDynamicPlasmaResetEpochExecutionPolicy(accessor),
  );
  assert.equal(getterCalls, 0);
});

test('reset epoch execution clients and facilitators require the exact explicit WSS endpoint', () => {
  const policy = selectPublicTestnetDynamicPlasmaResetEpochExecutionPolicy(
    dynamicPlasmaResetEpochExecutionSelection(),
  );
  for (const Runtime of [ExactZenonClient, ExactZenonFacilitator]) {
    for (const rpcUrl of [
      undefined,
      'ws://rpc.testnet.zenon.info',
      PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_WSS_ENDPOINT,
      `${PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ENDPOINT}/`,
      `${PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ENDPOINT}?fallback=1`,
      `${PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ENDPOINT}#fallback`,
      'wss://user@rpc.testnet.zenon.info',
    ]) {
      assert.throws(
        () => new Runtime({ operatorTrustedChainPolicy: policy, rpcUrl }),
        {
          code:
            'operator_trusted_dynamic_plasma_reset_epoch_rpc_policy_mismatch',
        },
      );
    }
    const runtime = new Runtime({
      operatorTrustedChainPolicy: policy,
      rpcUrl: PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ENDPOINT,
    });
    assert.equal(
      runtime.rpcUrl,
      PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ENDPOINT,
    );
    assert.equal(runtime.operatorTrustedChainPolicy, policy);
  }
});


test('Dynamic Plasma epoch clients and facilitators require the exact explicit WSS endpoint', () => {
  const policy = selectPublicTestnetDynamicPlasmaEpochPolicy(
    dynamicPlasmaEpochSelection(),
  );
  for (const Runtime of [ExactZenonClient, ExactZenonFacilitator]) {
    for (const rpcUrl of [
      undefined,
      'ws://rpc.testnet.zenon.info/',
      'wss://rpc.testnet.zenon.info',
      `${PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_WSS_ENDPOINT}?fallback=1`,
      `${PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_WSS_ENDPOINT}#fallback`,
      'wss://user@rpc.testnet.zenon.info/',
    ]) {
      assert.throws(
        () => new Runtime({ operatorTrustedChainPolicy: policy, rpcUrl }),
        { code: 'operator_trusted_dynamic_plasma_epoch_rpc_policy_mismatch' },
      );
    }
    const runtime = new Runtime({
      operatorTrustedChainPolicy: policy,
      rpcUrl: PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_WSS_ENDPOINT,
    });
    assert.equal(runtime.rpcUrl, PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_WSS_ENDPOINT);
    assert.equal(runtime.operatorTrustedChainPolicy, policy);
  }
});

function publicTestnetEpochSelection(epoch, overrides = {}) {
  return {
    profileName: epoch.profileName,
    eventId: epoch.eventId,
    rpcEndpoint: epoch.rpcEndpoint,
    operatorTrustAcknowledgement: PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_OPERATOR_TRUST_ACKNOWLEDGEMENT,
    liveAcknowledgement: TESTNET_LIVE_ACKNOWLEDGEMENT,
    wssAcknowledgement: PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ACKNOWLEDGEMENT,
    ...overrides,
  };
}

function publicTestnetEpochContext({ chainProfile, provenance }, heightTwo = {}) {
  const chainIdentifier = Number(chainProfile.chainIdentifier);
  return {
    expectedChainProfile: { ...chainProfile },
    frontierMomentum: { chainIdentifier, hash: 'f'.repeat(64), height: 10 },
    zenon: {
      ledger: {
        getMomentumsByHeight: () => ({
          count: 10,
          list: [{
            version: 1,
            chainIdentifier,
            hash: provenance.observationHash,
            previousHash: chainProfile.genesisMomentumHash,
            height: 2,
            ...heightTwo,
          }],
        }),
      },
    },
  };
}

test('later public testnet epochs are pinned observations of distinct networks', () => {
  const genesis = new Set([
    OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE,
    PUBLIC_TESTNET_DYNAMIC_PLASMA_EPOCH_CHAIN_PROFILE,
    PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_CHAIN_PROFILE,
  ].map(profile => profile.genesisMomentumHash));
  assert.equal(PUBLIC_TESTNET_EPOCHS.length > 0, true);
  for (const value of [PUBLIC_TESTNET_EPOCHS, ...PUBLIC_TESTNET_EPOCHS]) assert.equal(Object.isFrozen(value), true);
  for (const { profileName, eventId, rpcEndpoint, chainProfile, provenance } of PUBLIC_TESTNET_EPOCHS) {
    assert.equal(profileName, `public-testnet-epoch-${eventId.toLowerCase().replace(/[:.]/g, '-')}-v1`);
    const url = new URL(rpcEndpoint);
    assert.deepEqual([url.protocol, url.href], ['wss:', rpcEndpoint]);
    // The main network uses the chain identifier 1.
    assert.notEqual(chainProfile.chainIdentifier, '1');
    assert.equal(genesis.has(chainProfile.genesisMomentumHash), false);
    genesis.add(chainProfile.genesisMomentumHash);
    for (const hash of [chainProfile.genesisMomentumHash, provenance.observationHash]) assert.match(hash, /^[0-9a-f]{64}$/);
    assert.equal(Date.parse(provenance.nodePlanGenesisStartAt) / 1_000, provenance.genesisTimestampSec);
    assert.equal(provenance.observationHeight, 2);
    assert.equal(provenance.independentlyVerified, false);
    for (const value of [chainProfile, provenance]) assert.equal(Object.isFrozen(value), true);
  }
});

test('the example settings and the provider page name the newest epoch', () => {
  const { profileName, eventId, rpcEndpoint, chainProfile } = PUBLIC_TESTNET_EPOCHS.at(-1);
  const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const settings = read('.env.example'), page = read('docs/ISSUED_PROVIDER_FUNDING_ROLES.md');
  for (const line of [
    `ZENON_CHAIN_PROFILE_NAME=${profileName}`, `ZENON_DYNAMIC_PLASMA_EPOCH_EVENT_ID=${eventId}`, `ZENON_RPC_URL=${rpcEndpoint}`,
  ]) assert.equal(settings.includes(`\n# ${line}\n`), true, line);
  for (const value of [profileName, eventId, rpcEndpoint, chainProfile.genesisMomentumHash]) {
    assert.equal(page.includes(`\`${value}\``), true, value);
  }
});

test('a later epoch is selected only by its exact values', () => {
  const [epoch] = PUBLIC_TESTNET_EPOCHS;
  const policy = selectPublicTestnetEpochPolicy(publicTestnetEpochSelection(epoch));
  assert.equal(selectPublicTestnetEpochPolicy(publicTestnetEpochSelection(epoch)), policy);
  assert.deepEqual([policy.profileName, policy.epochEventId, policy.rpcEndpoint, policy.remoteChainAuthenticated],
    [epoch.profileName, epoch.eventId, epoch.rpcEndpoint, false]);
  assert.deepEqual(policy.chainProfile(), epoch.chainProfile);
  assert.equal(isOperatorTrustedTestnetPolicy(policy), true);
  assert.equal(isPublicTestnetDynamicPlasmaExecutionPolicy(policy), true);
  // The completed one-time runs stay bound to the epoch before.
  assert.equal(isPublicTestnetDynamicPlasmaResetEpochExecutionPolicy(policy), false);
  assert.equal(isPublicTestnetDynamicPlasmaExecutionPolicy({ ...policy }), false);

  const refused = { message: 'public_testnet_epoch_selection_invalid' };
  for (const overrides of [
    ...Object.keys(publicTestnetEpochSelection(epoch)).flatMap(key => [{ [key]: undefined }, { [key]: `${epoch.eventId} ` }]),
    { profileName: PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_PROFILE_NAME },
    { rpcEndpoint: epoch.rpcEndpoint.replace('wss:', 'ws:') },
    { extra: true },
  ]) {
    assert.throws(() => selectPublicTestnetEpochPolicy(publicTestnetEpochSelection(epoch, overrides)), refused);
  }
  for (const value of [undefined, null, new Proxy(publicTestnetEpochSelection(epoch), {})]) {
    assert.throws(() => selectPublicTestnetEpochPolicy(value), refused);
  }
  assert.throws(() => selectPublicTestnetEpochPolicy(dynamicPlasmaResetEpochExecutionSelection()), refused);
  assert.throws(() => selectPublicTestnetDynamicPlasmaResetEpochExecutionPolicy(publicTestnetEpochSelection(epoch)));
});

test('a later epoch accepts only its own height-2 momentum and endpoint', async () => {
  const [epoch] = PUBLIC_TESTNET_EPOCHS;
  const policy = selectPublicTestnetEpochPolicy(publicTestnetEpochSelection(epoch));
  const evidence = await observeOperatorTrustedChainPolicy(policy, publicTestnetEpochContext(epoch));
  assert.equal(assertOperatorTrustedChainEvidence(policy, evidence), evidence);
  assert.equal(evidence.remoteChainAuthenticated, false);
  for (const heightTwo of [
    { hash: '0'.repeat(64) },
    { previousHash: PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_CHAIN_PROFILE.genesisMomentumHash },
    { chainIdentifier: 1 },
  ]) {
    await assert.rejects(observeOperatorTrustedChainPolicy(policy, publicTestnetEpochContext(epoch, heightTwo)));
  }
  for (const Runtime of [ExactZenonClient, ExactZenonFacilitator]) {
    for (const rpcUrl of [undefined, 'wss://other.invalid/', epoch.rpcEndpoint.slice(0, -1)]) {
      assert.throws(() => new Runtime({ operatorTrustedChainPolicy: policy, rpcUrl }),
        { code: 'operator_trusted_dynamic_plasma_reset_epoch_rpc_policy_mismatch' });
    }
    assert.equal(new Runtime({ operatorTrustedChainPolicy: policy, rpcUrl: epoch.rpcEndpoint }).rpcUrl, epoch.rpcEndpoint);
  }
});

test('the enforcement height comes from the selected policy', () => {
  const [epoch] = PUBLIC_TESTNET_EPOCHS;
  for (const [policy, height] of [
    [selectPublicTestnetEpochPolicy(publicTestnetEpochSelection(epoch)), epoch.provenance.dynamicPlasmaEnforcementHeight],
    [selectPublicTestnetDynamicPlasmaResetEpochExecutionPolicy(dynamicPlasmaResetEpochExecutionSelection()), 10],
    [selectPublicTestnetDynamicPlasmaEpochPolicy(dynamicPlasmaEpochSelection()), 10],
    [selectOperatorTrustedTestnetPolicy(
      EXPECTED_PROFILE_NAME, EXPECTED_ACKNOWLEDGEMENT, EXPECTED_LIVE_ACKNOWLEDGEMENT,
    ), null],
    [undefined, null],
    [{}, null],
  ]) assert.equal(publicTestnetDynamicPlasmaEnforcementHeight(policy), height);
});

test('operator-trusted policy requires the exact historical height-2 self-report and remains non-authenticating', async () => {
  const policy = selectOperatorTrustedTestnetPolicy(
    EXPECTED_PROFILE_NAME,
    EXPECTED_ACKNOWLEDGEMENT,
    EXPECTED_LIVE_ACKNOWLEDGEMENT,
  );
  const { calls, context } = matchingContext();
  const result = await policy.observeChainTrust(context);

  assert.deepEqual(calls, [[2, 1]]);
  assert.equal(isOperatorTrustedTestnetEvidence(result), true);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(result.trustMode, 'operator-trusted-historical-observation');
  assert.equal(result.remoteChainAuthenticated, false);
  assert.equal(result.observationHeight, 2);
  assert.deepEqual(result.chainProfile, EXPECTED_CHAIN_PROFILE);
  assert.notEqual(result.chainProfile, OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE);
  assert.equal(Object.isFrozen(result.chainProfile), true);
  assert.deepEqual(policy.chainProfile(), EXPECTED_CHAIN_PROFILE);
  assert.equal(policy.remoteChainAuthenticated, false);

  const advancedAfterFrontierRead = matchingContext({}, 11);
  const advancedEvidence = await policy.observeChainTrust(advancedAfterFrontierRead.context);
  assert.equal(isOperatorTrustedTestnetEvidence(advancedEvidence), true);
  assert.notEqual(advancedEvidence, result);
  assert.deepEqual(advancedAfterFrontierRead.calls, [[2, 1]]);

  const concurrentFirst = matchingContext();
  const concurrentSecond = matchingContext();
  const [concurrentFirstEvidence, concurrentSecondEvidence] = await Promise.all([
    policy.observeChainTrust(concurrentFirst.context),
    policy.observeChainTrust(concurrentSecond.context),
  ]);
  assert.notEqual(concurrentFirstEvidence, concurrentSecondEvidence);
  assert.deepEqual(concurrentFirst.calls, [[2, 1]]);
  assert.deepEqual(concurrentSecond.calls, [[2, 1]]);

  const mismatchedExpected = matchingContext({
    expectedChainProfile: { ...EXPECTED_CHAIN_PROFILE, chainIdentifier: '4' },
  });
  await assert.rejects(policy.observeChainTrust(mismatchedExpected.context));
  assert.deepEqual(mismatchedExpected.calls, []);

  const malformedCases = [
    null,
    {},
    { count: 10, list: [] },
    { count: 9, list: [{
      version: 1,
      chainIdentifier: 3,
      hash: EXPECTED_HEIGHT_TWO_HASH,
      previousHash: EXPECTED_CHAIN_PROFILE.genesisMomentumHash,
      height: 2,
    }] },
    { count: 10.5, list: [{
      version: 1,
      chainIdentifier: 3,
      hash: EXPECTED_HEIGHT_TWO_HASH,
      previousHash: EXPECTED_CHAIN_PROFILE.genesisMomentumHash,
      height: 2,
    }] },
    { count: 10, list: [{ ...context.frontierMomentum, height: 3 }] },
    {
      count: 10,
      list: [{
        version: 2,
        chainIdentifier: 3,
        hash: EXPECTED_HEIGHT_TWO_HASH,
        previousHash: EXPECTED_CHAIN_PROFILE.genesisMomentumHash,
        height: 2,
      }],
    },
    {
      count: 10,
      list: [{
        version: 1,
        chainIdentifier: 4,
        hash: EXPECTED_HEIGHT_TWO_HASH,
        previousHash: EXPECTED_CHAIN_PROFILE.genesisMomentumHash,
        height: 2,
      }],
    },
    {
      count: 10,
      list: [{
        version: 1,
        chainIdentifier: 3,
        hash: '0'.repeat(64),
        previousHash: EXPECTED_CHAIN_PROFILE.genesisMomentumHash,
        height: 2,
      }],
    },
    {
      count: 10,
      list: [{
        version: 1,
        chainIdentifier: 3,
        hash: EXPECTED_HEIGHT_TWO_HASH,
        previousHash: '0'.repeat(64),
        height: 2,
      }],
    },
  ];

  for (const observation of malformedCases) {
    const candidate = matchingContext();
    candidate.context.zenon.ledger.getMomentumsByHeight = async (...args) => {
      candidate.calls.push(args);
      return observation;
    };
    await assert.rejects(policy.observeChainTrust(candidate.context));
    assert.deepEqual(candidate.calls, [[2, 1]]);
  }
});

test('readiness adapts the historical policy without upgrading it to authenticated chain identity', async () => {
  const policy = selectOperatorTrustedTestnetPolicy(
    EXPECTED_PROFILE_NAME,
    EXPECTED_ACKNOWLEDGEMENT,
    EXPECTED_LIVE_ACKNOWLEDGEMENT,
  );
  const { context } = matchingContext();
  context.zenon.stats = {
    async networkInfo() {
      return {
        numPeers: 1,
        self: { publicKey: 'synthetic-node-key', ip: 'synthetic-node-address' },
        peers: [],
      };
    },
    async syncInfo() {
      return { state: 2, currentHeight: 10, targetHeight: 10 };
    },
  };
  context.zenon.ledger.getFrontierMomentum = async () => context.frontierMomentum;
  context.frontierMomentum.hash = 'f'.repeat(64);
  const operations = [];
  const result = await assertZenonNodeReady(
    context.zenon,
    { SyncState: { SyncDone: 2 } },
    undefined,
    context.expectedChainProfile,
    {
      async callRead(operation, execute) {
        operations.push(operation);
        return execute();
      },
      operatorTrustedChainPolicy: policy,
    },
  );

  assert.deepEqual(operations, [
    'stats.networkInfo',
    'stats.syncInfo',
    'ledger.getFrontierMomentum',
    'operatorTrustedChainObservation',
  ]);
  assert.equal(Object.hasOwn(result, 'authenticatedProfile'), false);
  assert.equal(isOperatorTrustedTestnetEvidence(result.chainTrustEvidence), true);
  assert.deepEqual(result.chainTrustEvidence.chainProfile, EXPECTED_CHAIN_PROFILE);
  assert.equal(result.chainTrustEvidence.remoteChainAuthenticated, false);
  assert.equal(policy.remoteChainAuthenticated, false);
  assert.equal(OPERATOR_TRUSTED_PUBLIC_TESTNET_NON_CLAIMS.authenticatedRpcEndpoint, false);
  assert.equal(OPERATOR_TRUSTED_PUBLIC_TESTNET_NON_CLAIMS.verifiedFrontierLineage, false);
});

test('operator-trusted policy cannot be forged or combined with authenticated identity', async () => {
  const policy = selectOperatorTrustedTestnetPolicy(
    EXPECTED_PROFILE_NAME,
    EXPECTED_ACKNOWLEDGEMENT,
    EXPECTED_LIVE_ACKNOWLEDGEMENT,
  );
  const authenticator = async () => ({ ...EXPECTED_CHAIN_PROFILE });

  assert.throws(
    () => new ExactZenonClient({ operatorTrustedChainPolicy: { ...policy } }),
    { code: 'operator_trusted_chain_policy_invalid' },
  );
  assert.throws(
    () => new ExactZenonFacilitator({ operatorTrustedChainPolicy: { ...policy } }),
    { code: 'operator_trusted_chain_policy_invalid' },
  );
  assert.throws(
    () => new ExactZenonClient({
      authenticateChainProfile: authenticator,
      operatorTrustedChainPolicy: policy,
    }),
    { code: 'chain_trust_policy_conflict' },
  );
  assert.throws(
    () => new ExactZenonFacilitator({
      authenticateChainProfile: authenticator,
      operatorTrustedChainPolicy: policy,
    }),
    { code: 'chain_trust_policy_conflict' },
  );

  const { context } = matchingContext();
  context.zenon.stats = {
    networkInfo: async () => ({
      numPeers: 1,
      self: { publicKey: 'synthetic-node-key', ip: 'synthetic-node-address' },
      peers: [],
    }),
    syncInfo: async () => ({ state: 2, currentHeight: 10, targetHeight: 10 }),
  };
  context.zenon.ledger.getFrontierMomentum = async () => context.frontierMomentum;
  await assert.rejects(
    assertZenonNodeReady(
      context.zenon,
      { SyncState: { SyncDone: 2 } },
      authenticator,
      context.expectedChainProfile,
      { operatorTrustedChainPolicy: policy },
    ),
    { code: 'chain_trust_policy_conflict' },
  );
  await assert.rejects(
    assertZenonNodeReady(
      context.zenon,
      { SyncState: { SyncDone: 2 } },
      'not-an-authenticator',
      context.expectedChainProfile,
      { operatorTrustedChainPolicy: policy },
    ),
    { code: 'chain_trust_policy_conflict' },
  );
});

test('buyer rejects a challenge with a different profile before mnemonic or SDK work', async () => {
  const policy = selectOperatorTrustedTestnetPolicy(
    EXPECTED_PROFILE_NAME,
    EXPECTED_ACKNOWLEDGEMENT,
    EXPECTED_LIVE_ACKNOWLEDGEMENT,
  );
  const accepted = {
    scheme: 'exact',
    network: 'zenon:testnet',
    asset: 'zts1qqqqqqqqqqqqtq587y',
    amount: '1',
    payTo: 'z1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqsggv2f',
    maxTimeoutSeconds: 30,
    extra: {
      paymentFlow: 'upfront',
      poc: true,
      settlement: 'account-block',
      zenonChain: {
        ...EXPECTED_CHAIN_PROFILE,
        genesisMomentumHash: 'a'.repeat(64),
      },
    },
  };
  const required = {
    x402Version: 2,
    resource: { url: 'https://resource.example/paid' },
    accepts: [accepted],
  };
  const client = new ExactZenonClient({
    environment: {
      ZENON_LIVE_ACK: EXPECTED_LIVE_ACKNOWLEDGEMENT,
      ZENON_NETWORK_ID: '3',
    },
    operatorTrustedChainPolicy: policy,
  });
  await assert.rejects(
    client.createPaymentPayload(required, accepted),
    { code: 'operator_trusted_profile_mismatch' },
  );
});

test('public policy and evidence brands resist post-import intrinsic replacement', async () => {
  const policy = selectOperatorTrustedTestnetPolicy(
    EXPECTED_PROFILE_NAME,
    EXPECTED_ACKNOWLEDGEMENT,
    EXPECTED_LIVE_ACKNOWLEDGEMENT,
  );
  const { context } = matchingContext();
  let hostileCalls = 0;
  function hostileIntrinsic() {
    hostileCalls += 1;
    throw new Error('hostile intrinsic invoked');
  }

  const evidence = await withReplacedProperties([
    [Reflect, 'apply', hostileIntrinsic],
    [Reflect, 'ownKeys', hostileIntrinsic],
    [Array, 'isArray', hostileIntrinsic],
    [Array.prototype, 'sort', hostileIntrinsic],
    [Object, 'create', hostileIntrinsic],
    [Object, 'defineProperty', hostileIntrinsic],
    [Object, 'freeze', hostileIntrinsic],
    [Object, 'getOwnPropertyDescriptor', hostileIntrinsic],
    [Object, 'getOwnPropertyDescriptors', hostileIntrinsic],
    [Object, 'getPrototypeOf', hostileIntrinsic],
    [Object, 'hasOwn', hostileIntrinsic],
    [Object, 'keys', hostileIntrinsic],
    [WeakSet.prototype, 'add', hostileIntrinsic],
    [WeakSet.prototype, 'has', hostileIntrinsic],
    [Number, 'isSafeInteger', hostileIntrinsic],
    [RegExp.prototype, 'exec', hostileIntrinsic],
    [RegExp.prototype, 'test', hostileIntrinsic],
    [Buffer, 'isBuffer', hostileIntrinsic],
    [Buffer.prototype, 'toString', hostileIntrinsic],
    [utilTypes, 'isPromise', hostileIntrinsic],
    [utilTypes, 'isProxy', hostileIntrinsic],
  ], async () => {
    assert.equal(isOperatorTrustedTestnetPolicy(policy), true);
    const result = await policy.observeChainTrust(context);
    assert.equal(isOperatorTrustedTestnetEvidence(result), true);
    return result;
  });
  assert.equal(isOperatorTrustedTestnetEvidence(evidence), true);
  assert.equal(hostileCalls, 0);
});

test('public observation uses SDK data descriptors without conversion hooks', async () => {
  const policy = selectOperatorTrustedTestnetPolicy(
    EXPECTED_PROFILE_NAME,
    EXPECTED_ACKNOWLEDGEMENT,
    EXPECTED_LIVE_ACKNOWLEDGEMENT,
  );
  const actualSdk = matchingContext();
  actualSdk.context.frontierMomentum = new sdk.Momentum(
    1,
    3,
    sdk.Hash.parse('f'.repeat(64)),
    sdk.Hash.parse(EXPECTED_CHAIN_PROFILE.genesisMomentumHash),
    10,
    0,
    Buffer.alloc(0),
    [],
    sdk.Hash.parse('1'.repeat(64)),
    '',
    '',
    undefined,
  );
  actualSdk.context.zenon.ledger.getMomentumsByHeight = async (...args) => {
    actualSdk.calls.push(args);
    return new sdk.MomentumList(10, [new sdk.Momentum(
      1,
      3,
      sdk.Hash.parse(EXPECTED_HEIGHT_TWO_HASH),
      sdk.Hash.parse(EXPECTED_CHAIN_PROFILE.genesisMomentumHash),
      2,
      0,
      Buffer.alloc(0),
      [],
      sdk.Hash.parse('1'.repeat(64)),
      '',
      '',
      undefined,
    )]);
  };
  const actualEvidence = await policy.observeChainTrust(actualSdk.context);
  assert.equal(isOperatorTrustedTestnetEvidence(actualEvidence), true);
  assert.deepEqual(actualSdk.calls, [[2, 1]]);

  let hookCalls = 0;
  const hash = sdk.Hash.parse(EXPECTED_HEIGHT_TWO_HASH);
  Object.defineProperty(hash, 'toString', {
    enumerable: true,
    value() {
      hookCalls += 1;
      throw new Error('hook must not execute');
    },
  });
  const { calls, context } = matchingContext();
  context.zenon.ledger.getMomentumsByHeight = async (...args) => {
    calls.push(args);
    return new sdk.MomentumList(10, [new sdk.Momentum(
      1,
      3,
      hash,
      sdk.Hash.parse(EXPECTED_CHAIN_PROFILE.genesisMomentumHash),
      2,
      0,
      Buffer.alloc(0),
      [],
      sdk.Hash.parse('1'.repeat(64)),
      '',
      '',
      undefined,
    )]);
  };
  await assert.rejects(policy.observeChainTrust(context));
  assert.equal(hookCalls, 0);
  assert.deepEqual(calls, [[2, 1]]);
});

test('public observation captures frontier primitives before await and rejects mutation', async () => {
  const policy = selectOperatorTrustedTestnetPolicy(
    EXPECTED_PROFILE_NAME,
    EXPECTED_ACKNOWLEDGEMENT,
    EXPECTED_LIVE_ACKNOWLEDGEMENT,
  );
  const { calls, context } = matchingContext({}, 11);
  context.zenon.ledger.getMomentumsByHeight = async (...args) => {
    calls.push(args);
    context.frontierMomentum.height = 11;
    context.frontierMomentum.hash = 'e'.repeat(64);
    return {
      count: 11,
      list: [{
        version: 1,
        chainIdentifier: 3,
        hash: EXPECTED_HEIGHT_TWO_HASH,
        previousHash: EXPECTED_CHAIN_PROFILE.genesisMomentumHash,
        height: 2,
      }],
    };
  };
  await assert.rejects(policy.observeChainTrust(context));
  assert.deepEqual(calls, [[2, 1]]);
});

test('public SDK query method proxy is rejected before invocation', async () => {
  const policy = selectOperatorTrustedTestnetPolicy(
    EXPECTED_PROFILE_NAME,
    EXPECTED_ACKNOWLEDGEMENT,
    EXPECTED_LIVE_ACKNOWLEDGEMENT,
  );
  const candidate = matchingContext();
  let applyTrapCalls = 0;
  let queryCalls = 0;
  let resultHookCalls = 0;
  const target = function getMomentumsByHeight() {
    queryCalls += 1;
    return new Proxy({}, {
      get() {
        resultHookCalls += 1;
        throw new Error('result hook must not execute');
      },
    });
  };
  candidate.context.zenon.ledger.getMomentumsByHeight = new Proxy(target, {
    apply(callable, receiver, args) {
      applyTrapCalls += 1;
      return Reflect.apply(callable, receiver, args);
    },
  });

  await assert.rejects(policy.observeChainTrust(candidate.context));
  assert.equal(applyTrapCalls, 0);
  assert.equal(queryCalls, 0);
  assert.equal(resultHookCalls, 0);
});

test('public raw observation rejects proxy and own then accessors without invoking hooks', async () => {
  const policy = selectOperatorTrustedTestnetPolicy(
    EXPECTED_PROFILE_NAME,
    EXPECTED_ACKNOWLEDGEMENT,
    EXPECTED_LIVE_ACKNOWLEDGEMENT,
  );
  const proxied = matchingContext();
  const proxiedObservation = await proxied.context.zenon.ledger.getMomentumsByHeight(2, 1);
  proxied.calls.length = 0;
  let resultProxyTrapCalls = 0;
  const resultProxy = new Proxy(proxiedObservation, {
    get(_target, key) {
      resultProxyTrapCalls += 1;
      if (key === 'then') return undefined;
      throw new Error('result proxy trap must not execute');
    },
  });
  proxied.context.zenon.ledger.getMomentumsByHeight = function getMomentumsByHeight(...args) {
    proxied.calls.push(args);
    return resultProxy;
  };
  await assert.rejects(policy.observeChainTrust(proxied.context));

  const accessor = matchingContext();
  const accessorObservation = await accessor.context.zenon.ledger.getMomentumsByHeight(2, 1);
  accessor.calls.length = 0;
  let thenGetterCalls = 0;
  Object.defineProperty(accessorObservation, 'then', {
    configurable: true,
    get() {
      thenGetterCalls += 1;
      return undefined;
    },
  });
  accessor.context.zenon.ledger.getMomentumsByHeight = function getMomentumsByHeight(...args) {
    accessor.calls.push(args);
    return accessorObservation;
  };
  await assert.rejects(policy.observeChainTrust(accessor.context));

  assert.equal(resultProxyTrapCalls, 0);
  assert.equal(thenGetterCalls, 0);
  assert.deepEqual(proxied.calls, [[2, 1]]);
  assert.deepEqual(accessor.calls, [[2, 1]]);
});

test('public observation supports genuine native Promise and synchronous SDK results', {
  concurrency: false,
}, async () => {
  const dispatcher = await import('../src/zenon/operator-trusted-chain-policy.js');
  const policy = selectOperatorTrustedTestnetPolicy(
    EXPECTED_PROFILE_NAME,
    EXPECTED_ACKNOWLEDGEMENT,
    EXPECTED_LIVE_ACKNOWLEDGEMENT,
  );
  const promised = matchingContext();
  const promisedObservation = await promised.context.zenon.ledger.getMomentumsByHeight(2, 1);
  const nativePromise = Promise.resolve(promisedObservation);
  await nativePromise;
  promised.calls.length = 0;
  promised.context.zenon.ledger.getMomentumsByHeight = function getMomentumsByHeight(...args) {
    promised.calls.push(args);
    return nativePromise;
  };
  const synchronous = matchingContext();
  const synchronousObservation = await synchronous.context.zenon.ledger.getMomentumsByHeight(2, 1);
  synchronous.calls.length = 0;
  synchronous.context.zenon.ledger.getMomentumsByHeight =
    function getMomentumsByHeight(...args) {
      synchronous.calls.push(args);
      return synchronousObservation;
    };
  const getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
  const defineProperty = Object.defineProperty;
  const priorThen = getOwnPropertyDescriptor(Promise.prototype, 'then');
  let hostileThenCalls = 0;
  let promisedEvidence;
  let synchronousEvidence;
  let promisedRejected = false;
  let synchronousRejected = false;

  try {
    defineProperty(Promise.prototype, 'then', {
      configurable: true,
      writable: true,
      value() {
        hostileThenCalls += 1;
        throw new Error('live Promise.prototype.then must not execute');
      },
    });
    try {
      synchronousEvidence = await dispatcher.observeOperatorTrustedChainPolicy(
        policy,
        synchronous.context,
      );
    } catch {
      synchronousRejected = true;
    }
    try {
      promisedEvidence = await dispatcher.observeOperatorTrustedChainPolicy(
        policy,
        promised.context,
      );
    } catch {
      promisedRejected = true;
    }
  } finally {
    defineProperty(Promise.prototype, 'then', priorThen);
  }

  assert.equal(synchronousRejected, false, 'synchronous public observation must succeed');
  assert.equal(promisedRejected, false, 'native-Promise public observation must succeed');
  assert.equal(hostileThenCalls, 0);
  assert.equal(isOperatorTrustedTestnetEvidence(promisedEvidence), true);
  assert.equal(isOperatorTrustedTestnetEvidence(synchronousEvidence), true);
  assert.deepEqual(promised.calls, [[2, 1]]);
  assert.deepEqual(synchronous.calls, [[2, 1]]);
});

test('public evidence, dispatcher, and readiness returns resist inherited then assimilation', {
  concurrency: false,
}, async () => {
  const dispatcher = await import('../src/zenon/operator-trusted-chain-policy.js');
  const policy = selectOperatorTrustedTestnetPolicy(
    EXPECTED_PROFILE_NAME,
    EXPECTED_ACKNOWLEDGEMENT,
    EXPECTED_LIVE_ACKNOWLEDGEMENT,
  );
  const direct = await settledMatchingContext();
  const dispatched = await settledMatchingContext();
  const readiness = await addSettledPublicReadinessReads(await settledMatchingContext());
  const getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
  const defineProperty = Object.defineProperty;
  const deleteProperty = Reflect.deleteProperty;
  const priorThen = getOwnPropertyDescriptor(Object.prototype, 'then');
  const priorDefineProperty = getOwnPropertyDescriptor(Object, 'defineProperty');
  const substitution = Object.freeze(Object.create(null));
  let getterCalls = 0;
  let assimilationCalls = 0;
  let hostileDefineCalls = 0;
  let directEvidence;
  let dispatchedEvidence;
  let readinessResult;

  try {
    defineProperty(Object.prototype, 'then', {
      configurable: true,
      get() {
        getterCalls += 1;
        return resolve => {
          assimilationCalls += 1;
          resolve(substitution);
        };
      },
    });
    defineProperty(Object, 'defineProperty', {
      configurable: true,
      writable: true,
      value() {
        hostileDefineCalls += 1;
        throw new Error('live defineProperty must not execute');
      },
    });

    directEvidence = await policy.observeChainTrust(direct.context);
    dispatchedEvidence = await dispatcher.observeOperatorTrustedChainPolicy(
      policy,
      dispatched.context,
    );
    readinessResult = await assertZenonNodeReady(
      readiness.context.zenon,
      { SyncState: { SyncDone: 2 } },
      undefined,
      readiness.context.expectedChainProfile,
      { operatorTrustedChainPolicy: policy },
    );
  } finally {
    defineProperty(Object, 'defineProperty', priorDefineProperty);
    if (priorThen) defineProperty(Object.prototype, 'then', priorThen);
    else Reflect.apply(deleteProperty, Reflect, [Object.prototype, 'then']);
  }

  assert.equal(getterCalls, 0);
  assert.equal(assimilationCalls, 0);
  assert.equal(hostileDefineCalls, 0);
  assert.notEqual(directEvidence, substitution);
  assert.notEqual(dispatchedEvidence, substitution);
  assert.notEqual(readinessResult, substitution);
  assert.equal(isOperatorTrustedTestnetEvidence(directEvidence), true);
  assert.equal(isOperatorTrustedTestnetEvidence(dispatchedEvidence), true);
  assert.equal(isOperatorTrustedTestnetEvidence(readinessResult.chainTrustEvidence), true);
  assertAsyncReturnShield(directEvidence);
  assertAsyncReturnShield(dispatchedEvidence);
  assertAsyncReturnShield(readinessResult);
  assert.deepEqual(direct.calls, [[2, 1]]);
  assert.deepEqual(dispatched.calls, [[2, 1]]);
  assert.deepEqual(readiness.calls, [[2, 1]]);
});

test('public normalized snapshots ignore inherited prototype field accessors', {
  concurrency: false,
}, async () => {
  const policy = selectOperatorTrustedTestnetPolicy(
    EXPECTED_PROFILE_NAME,
    EXPECTED_ACKNOWLEDGEMENT,
    EXPECTED_LIVE_ACKNOWLEDGEMENT,
  );
  const candidate = matchingContext();
  const getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
  const defineProperty = Object.defineProperty;
  const deleteProperty = Reflect.deleteProperty;
  const priorCount = getOwnPropertyDescriptor(Object.prototype, 'count');
  let getterCalls = 0;
  let setterCalls = 0;
  let evidence;

  try {
    defineProperty(Object.prototype, 'count', {
      configurable: true,
      get() {
        getterCalls += 1;
        return -1;
      },
      set() {
        setterCalls += 1;
      },
    });
    evidence = await policy.observeChainTrust(candidate.context);
  } finally {
    if (priorCount) defineProperty(Object.prototype, 'count', priorCount);
    else Reflect.apply(deleteProperty, Reflect, [Object.prototype, 'count']);
  }

  assert.equal(getterCalls, 0);
  assert.equal(setterCalls, 0);
  assert.equal(isOperatorTrustedTestnetEvidence(evidence), true);
  assert.deepEqual(candidate.calls, [[2, 1]]);
});

test('closed dispatcher invokes and preserves the public policy family', async () => {
  const dispatcher = await import('../src/zenon/operator-trusted-chain-policy.js');
  const policy = selectOperatorTrustedTestnetPolicy(
    EXPECTED_PROFILE_NAME,
    EXPECTED_ACKNOWLEDGEMENT,
    EXPECTED_LIVE_ACKNOWLEDGEMENT,
  );
  const { calls, context } = matchingContext();
  const evidence = await dispatcher.observeOperatorTrustedChainPolicy(policy, context);
  assert.equal(isOperatorTrustedTestnetEvidence(evidence), true);
  assert.deepEqual(calls, [[2, 1]]);
  assert.equal(Object.hasOwn(dispatcher, 'isOperatorTrustedChainEvidence'), false);
});

test('public observation rejects proxies and accessors without executing their traps', async () => {
  const policy = selectOperatorTrustedTestnetPolicy(
    EXPECTED_PROFILE_NAME,
    EXPECTED_ACKNOWLEDGEMENT,
    EXPECTED_LIVE_ACKNOWLEDGEMENT,
  );
  let getterReads = 0;
  const accessor = matchingContext();
  Object.defineProperty(accessor.context.frontierMomentum, 'height', {
    enumerable: true,
    get() {
      getterReads += 1;
      return 10;
    },
  });
  await assert.rejects(policy.observeChainTrust(accessor.context));
  assert.equal(getterReads, 0);
  assert.deepEqual(accessor.calls, []);

  const proxiedFrontier = matchingContext();
  proxiedFrontier.context.frontierMomentum = new Proxy(
    proxiedFrontier.context.frontierMomentum,
    {},
  );
  await assert.rejects(policy.observeChainTrust(proxiedFrontier.context));
  assert.deepEqual(proxiedFrontier.calls, []);

  const proxiedObservation = matchingContext();
  const originalQuery = proxiedObservation.context.zenon.ledger.getMomentumsByHeight;
  proxiedObservation.context.zenon.ledger.getMomentumsByHeight = async (...args) => new Proxy(
    await originalQuery(...args),
    {},
  );
  await assert.rejects(policy.observeChainTrust(proxiedObservation.context));
  assert.deepEqual(proxiedObservation.calls, [[2, 1]]);
});
