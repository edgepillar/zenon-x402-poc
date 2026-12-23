import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { types as utilTypes } from 'node:util';
import { sha512 } from '@noble/hashes/sha2';
import * as ed from '@noble/ed25519';
import * as sdk from 'znn-typescript-sdk';
import { canonicalJson, paymentIntentDigest, sha256Hex } from '../src/canonical.js';
import { MockExactZenonClient, MockExactZenonFacilitator } from '../src/mock-payment.js';
import { paidFetch } from '../src/buyer.js';
import { createResourceServer } from '../src/resource-server.js';
import {
  createPaymentCapabilities,
  encodeB64Json,
  decodeB64Json,
  HEADERS,
  MAX_ZENON_AMOUNT,
  MOCK_ZENON_CHAIN_PROFILE,
  makePaymentRequired,
  validateRequirement,
} from '../src/x402-wire.js';
import {
  assertNoConflictingUnconfirmedBlocks,
  assertZenonNodeReady,
  assertAssetExists,
  computeBlockHash,
  ensurePublished,
  ExactZenonClient,
  ExactZenonFacilitator,
  normalizeConfirmationDetail,
  PerPayerQueue,
  preflightZenonPayment,
  validateAccountBlockJson,
  validateObservedAccountBlock,
  waitForMomentumInclusion,
} from '../src/zenon-payment.js';
import { EVIDENCE_STATES } from '../src/settlement-journal.js';

ed.etc.sha512Sync = (...m) => sha512(ed.etc.concatBytes(...m));

const LEGACY_FLOW_OPTION = 'allowLegacyMissingPaymentFlowForCharacterization';
const X402_HEADER_ENCODED_BYTES = 8 * 1024;
const DEPENDENCY_RESULT_KEYS = Object.freeze(['sdk', 'ed']);
const PREFLIGHT_RESULT_KEYS = Object.freeze([
  'authorizationKey',
  'transactionHash',
  'chainProfile',
  'intentDigest',
  'resourceIdentity',
  'resourceDigest',
  'payer',
  'signedAccountBlock',
  'block',
  'tokenStandard',
  'requirements',
]);

function assertExactFrozenNullPrototypeRecord(value, keys) {
  assert.equal(Object.getPrototypeOf(value), null);
  assert.equal(Object.isFrozen(value), true);
  assert.deepEqual(Reflect.ownKeys(value), keys);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    assert.deepEqual(
      {
        configurable: descriptor?.configurable,
        enumerable: descriptor?.enumerable,
        writable: descriptor?.writable,
      },
      { configurable: false, enumerable: true, writable: false },
    );
  }
}

function encodedJsonAtByteLength(value, decodedBytes) {
  const json = JSON.stringify(value);
  const currentBytes = Buffer.byteLength(json, 'utf8');
  assert.ok(currentBytes <= decodedBytes, 'encoded JSON fixture must fit the target size');
  const encoded = Buffer.from(`${json}${' '.repeat(decodedBytes - currentBytes)}`, 'utf8').toString('base64');
  assert.equal(Buffer.from(encoded, 'base64').toString('base64'), encoded, 'fixture Base64 must be canonical');
  return encoded;
}

function exactJsonObject(decodedBytes) {
  const empty = { padding: '' };
  const emptyBytes = Buffer.byteLength(JSON.stringify(empty), 'utf8');
  const value = { padding: 'x'.repeat(decodedBytes - emptyBytes) };
  assert.equal(Buffer.byteLength(JSON.stringify(value), 'utf8'), decodedBytes, 'fixture JSON size must be exact');
  return value;
}

function requirement() {
  return {
    scheme: 'exact',
    network: 'zenon:mock',
    asset: 'mock-zts',
    amount: '100',
    payTo: 'mock-seller',
    maxTimeoutSeconds: 30,
    extra: {
      paymentFlow: 'upfront',
      poc: true,
      settlement: 'account-block',
      zenonChain: { ...MOCK_ZENON_CHAIN_PROFILE },
    },
  };
}

function paymentRequired(accepted = requirement()) {
  return {
    x402Version: 2,
    resource: { url: 'http://example.test/paid', description: 'test', mimeType: 'application/json' },
    accepts: [accepted],
  };
}

function liveRequirement() {
  return {
    ...requirement(),
    network: 'zenon:testnet',
    asset: 'zts1qqqqqqqqqqqqtq587y',
    payTo: 'z1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqsggv2f',
    extra: {
      paymentFlow: 'upfront',
      poc: true,
      settlement: 'account-block',
      zenonChain: {
        version: 1,
        chainIdentifier: '42424242',
        genesisMomentumHash: 'a'.repeat(64),
      },
    },
  };
}

function definePaymentCapabilities(client, capabilities) {
  Object.defineProperty(client, 'paymentCapabilities', {
    value: capabilities,
    enumerable: false,
    writable: false,
    configurable: false,
  });
  return client;
}

function recordingPaymentClient(capabilities, observations = {}) {
  return definePaymentCapabilities({
    async createPaymentPayload(required, accepted) {
      observations.constructions = (observations.constructions ?? 0) + 1;
      observations.required = required;
      observations.accepted = accepted;
      const intentDigest = paymentIntentDigest(required, accepted);
      return {
        x402Version: required.x402Version,
        resource: structuredClone(required.resource),
        accepted: structuredClone(accepted),
        payload: {
          transaction: {
            hash: 'c'.repeat(64),
            address: 'synthetic-payer',
            data: intentDigest,
          },
          intentDigest,
        },
      };
    },
  }, capabilities);
}

async function completeSelection(paymentRequiredValue, paymentClient, observations = {}, paidFetchOptions = {}) {
  const result = await paidFetch(paymentRequiredValue.resource.url, paymentClient, async (_url, options) => {
    observations.requests = (observations.requests ?? 0) + 1;
    observations.requestUrls = [...(observations.requestUrls ?? []), _url];
    if (!options) {
      return {
        status: 402,
        url: paymentRequiredValue.resource.url,
        headers: new Headers({
          [HEADERS.PAYMENT_REQUIRED]: encodeB64Json(paymentRequiredValue),
        }),
      };
    }
    observations.retries = (observations.retries ?? 0) + 1;
    const payload = decodeB64Json(options.headers[HEADERS.PAYMENT_SIGNATURE]);
    observations.submitted = payload;
    return {
      status: 200,
      headers: new Headers({
        [HEADERS.PAYMENT_RESPONSE]: encodeB64Json({
          success: true,
          network: payload.accepted.network,
          transaction: payload.payload.transaction.hash,
          payer: payload.payload.transaction.address,
          state: 'MOMENTUM_INCLUDED',
        }),
      }),
    };
  }, paidFetchOptions);
  return result;
}

function freezeCapabilityFixture(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const key of Reflect.ownKeys(value)) freezeCapabilityFixture(value[key]);
  return Object.freeze(value);
}

async function signedMock() {
  const accepted = requirement();
  const required = paymentRequired(accepted);
  const client = new MockExactZenonClient();
  return { accepted, required, client, payload: await client.createPaymentPayload(required, accepted) };
}

async function settledMockDelivery() {
  const { accepted, required, payload } = await signedMock();
  const facilitator = new MockExactZenonFacilitator();
  const settlement = await facilitator.settle(payload, accepted, required);
  assert.equal(settlement.success, true, 'mock settlement succeeds');
  const record = facilitator.records.get(settlement.transaction);
  assert.ok(record, 'mock settlement record exists');
  return { accepted, required, payload, facilitator, settlement, record };
}

async function assertFixedMockError(operation, message) {
  let caught;
  try {
    await operation();
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof Error, 'mock operation rejects');
  assert.equal(caught.message, message, 'mock operation uses the fixed error');
  assert.equal(Object.hasOwn(caught, 'cause'), false, 'mock error has no cause');
}

function assertAsyncEvidenceShield(value, message) {
  const descriptor = Object.getOwnPropertyDescriptor(value, 'then');
  assert.ok(descriptor && Object.hasOwn(descriptor, 'value'), `${message} has an own data shield`);
  assert.equal(descriptor.value, undefined, `${message} shield value is undefined`);
  assert.equal(descriptor.enumerable, false, `${message} shield is non-enumerable`);
}

function assertExactMockRecordShape(record, message) {
  assert.deepEqual(Reflect.ownKeys(record), [
    'authorizationKey', 'transaction', 'payer', 'deliveryState', 'cachedResponse',
  ], `${message} has the exact stored shape`);
}

test('mock delivery pending rejects malformed records without partial writes', async () => {
  const cases = ['accessor', 'proxy', 'invalid delivered cache', 'invalid state', 'pending cache mismatch'];
  for (const kind of cases) {
    const current = await settledMockDelivery();
    const original = current.record;
    const records = current.facilitator.records;
    const cachedDescriptor = Object.getOwnPropertyDescriptor(original, 'cachedResponse');
    let expectedMapping = original;
    let accessorReads = 0;

    if (kind === 'accessor') {
      Object.defineProperty(original, 'cachedResponse', {
        configurable: true,
        enumerable: true,
        get() {
          accessorReads += 1;
          return null;
        },
      });
    } else if (kind === 'proxy') {
      expectedMapping = new Proxy(original, {
        get() {
          accessorReads += 1;
          return undefined;
        },
      });
      records.set(current.settlement.transaction, expectedMapping);
    } else if (kind === 'invalid delivered cache') {
      original.deliveryState = 'DELIVERED';
      original.cachedResponse = { status: 200, body: { invalid() {} } };
    } else if (kind === 'invalid state') {
      original.deliveryState = 'INVALID';
    } else {
      original.deliveryState = 'DELIVERY_PENDING';
      original.cachedResponse = { status: 200 };
    }
    const expectedState = original.deliveryState;

    await assertFixedMockError(
      () => current.facilitator.markDeliveryPending(current.settlement),
      kind === 'invalid state' ? 'mock delivery not pending' : 'mock settlement identity not found',
    );
    assert.equal(accessorReads, 0, `${kind} record accessors are not invoked`);
    assert.strictEqual(records.get(current.settlement.transaction), expectedMapping, `${kind} preserves the live mapping`);
    assert.equal(original.deliveryState, expectedState, `${kind} preserves the original state`);

    if (kind === 'accessor') {
      Object.defineProperty(original, 'cachedResponse', cachedDescriptor);
    } else if (kind === 'proxy') {
      records.set(current.settlement.transaction, original);
    } else {
      original.deliveryState = 'NONE';
      original.cachedResponse = null;
    }
    const recovered = await current.facilitator.markDeliveryPending(current.settlement);
    const recoveredRecord = records.get(current.settlement.transaction);
    assert.equal(recovered.deliveryClaimed, true, `${kind} failure remains recoverable`);
    assert.notStrictEqual(recoveredRecord, original, `${kind} recovery replaces the original record`);
    assert.equal(recoveredRecord.deliveryState, 'DELIVERY_PENDING', `${kind} recovery reaches pending`);
    assert.equal(original.deliveryState, 'NONE', `${kind} recovery does not mutate the original record`);
  }
});

test('mock delivery pending atomically replaces descriptor-hardened records', async () => {
  const current = await settledMockDelivery();
  const original = current.record;
  const records = current.facilitator.records;
  const stateDescriptor = Object.getOwnPropertyDescriptor(original, 'deliveryState');
  const cacheDescriptor = Object.getOwnPropertyDescriptor(original, 'cachedResponse');
  Object.defineProperty(original, 'deliveryState', { ...stateDescriptor, writable: false });
  Object.defineProperty(original, 'cachedResponse', { ...cacheDescriptor, writable: false });

  const claim = await current.facilitator.markDeliveryPending(current.settlement);
  const pending = records.get(current.settlement.transaction);
  assert.equal(claim.deliveryClaimed, true, 'hardened NONE record is claimed');
  assertAsyncEvidenceShield(claim, 'pending claim');
  assert.notStrictEqual(pending, original, 'pending claim replaces the hardened record');
  assert.equal(original.deliveryState, 'NONE', 'hardened original state is unchanged');
  assert.equal(original.cachedResponse, null, 'hardened original cache is unchanged');
  assert.equal(pending.deliveryState, 'DELIVERY_PENDING', 'replacement record is pending');
  assertExactMockRecordShape(pending, 'pending replacement');

  const repeatedClaim = await current.facilitator.markDeliveryPending(current.settlement);
  assert.equal(repeatedClaim.deliveryClaimed, false, 'pending record is not claimed twice');
  assert.strictEqual(records.get(current.settlement.transaction), pending, 'pending retry performs no write');
  assertAsyncEvidenceShield(repeatedClaim, 'pending retry');

  await current.facilitator.markDelivered(current.settlement, { status: 200, body: { ok: true } });
  const delivered = records.get(current.settlement.transaction);
  const deliveredClaim = await current.facilitator.markDeliveryPending(current.settlement);
  assert.equal(deliveredClaim.deliveryClaimed, false, 'delivered record is not claimed again');
  assert.strictEqual(records.get(current.settlement.transaction), delivered, 'delivered claim performs no write');
  assert.notStrictEqual(deliveredClaim.cachedResponse, delivered.cachedResponse, 'delivered claim evidence is detached');
  assertAsyncEvidenceShield(deliveredClaim, 'delivered claim');
});

test('mock lifecycle evidence ignores inherited then accessors', async () => {
  const pendingFixture = await settledMockDelivery();
  const deliveryFixture = await settledMockDelivery();
  await deliveryFixture.facilitator.markDeliveryPending(deliveryFixture.settlement);
  const deliveryPending = deliveryFixture.facilitator.records.get(deliveryFixture.settlement.transaction);
  const retryFixture = await settledMockDelivery();
  await retryFixture.facilitator.markDeliveryPending(retryFixture.settlement);
  await retryFixture.facilitator.markDelivered(retryFixture.settlement, {
    status: 200,
    body: { ok: true },
  });
  const retryStored = retryFixture.facilitator.records.get(retryFixture.settlement.transaction);
  const success = await signedMock();
  const successFacilitator = new MockExactZenonFacilitator();
  const invalidFacilitator = new MockExactZenonFacilitator();
  const conflict = await settledMockDelivery();
  conflict.record.authorizationKey = 'fixed-conflict';
  const originalThen = Object.getOwnPropertyDescriptor(Object.prototype, 'then');
  let getterCalls = 0;
  let pendingResult;
  let deliveryResult;
  let retryResult;
  let successResult;
  let invalidResult;
  let conflictResult;

  try {
    Object.defineProperty(Object.prototype, 'then', {
      configurable: true,
      get() {
        getterCalls += 1;
        return undefined;
      },
    });
    pendingResult = await pendingFixture.facilitator.markDeliveryPending(pendingFixture.settlement);
    deliveryResult = await deliveryFixture.facilitator.markDelivered(deliveryFixture.settlement, {
      status: 200,
      body: { ok: true },
    });
    retryResult = await retryFixture.facilitator.markDelivered(retryFixture.settlement, {
      body: { ok: true },
      status: 200,
    });
    successResult = await successFacilitator.settle(success.payload, success.accepted, success.required);
    invalidResult = await invalidFacilitator.settle({}, success.accepted, success.required);
    conflictResult = await conflict.facilitator.settle(conflict.payload, conflict.accepted, conflict.required);
  } finally {
    if (originalThen) Object.defineProperty(Object.prototype, 'then', originalThen);
    else delete Object.prototype.then;
  }

  const pendingStored = pendingFixture.facilitator.records.get(pendingFixture.settlement.transaction);
  const deliveryStored = deliveryFixture.facilitator.records.get(deliveryFixture.settlement.transaction);
  const settlementStored = successFacilitator.records.get(successResult.transaction);
  assert.equal(getterCalls, 0, 'mock lifecycle results never observe inherited then');
  assert.deepEqual(Object.getOwnPropertyDescriptor(Object.prototype, 'then'), originalThen, 'inherited then descriptor is restored');
  assert.equal(pendingResult.deliveryClaimed, true, 'pending transition fulfills');
  assert.equal(pendingStored.deliveryState, 'DELIVERY_PENDING', 'pending transition commits');
  assert.notStrictEqual(pendingResult, pendingStored, 'pending evidence is detached');
  assert.notStrictEqual(deliveryStored, deliveryPending, 'delivery transition replaces the pending record');
  assert.equal(deliveryStored.deliveryState, 'DELIVERED', 'delivery transition commits');
  assert.notStrictEqual(deliveryResult, deliveryStored, 'delivery evidence is detached');
  assert.strictEqual(retryFixture.facilitator.records.get(retryFixture.settlement.transaction), retryStored, 'equal retry performs no write');
  assert.notStrictEqual(retryResult, retryStored, 'equal retry evidence is detached');
  assertAsyncEvidenceShield(pendingResult, 'pending transition evidence');
  assertAsyncEvidenceShield(deliveryResult, 'delivery transition evidence');
  assertAsyncEvidenceShield(retryResult, 'delivery retry evidence');
  assertExactMockRecordShape(pendingStored, 'pending stored record');
  assertExactMockRecordShape(deliveryStored, 'delivered stored record');
  assertExactMockRecordShape(retryStored, 'retry stored record');
  assert.equal(successResult.success, true, 'new settlement fulfills');
  assert.equal(invalidResult.success, false, 'invalid settlement returns fixed failure evidence');
  assert.equal(conflictResult.errorReason, 'payment_identity_conflict', 'conflict settlement returns fixed failure evidence');
  assert.equal(invalidFacilitator.records.size, 0, 'invalid settlement creates no record');
  assert.strictEqual(
    conflict.facilitator.records.get(conflict.settlement.transaction),
    conflict.record,
    'conflict settlement preserves its record',
  );
  assertAsyncEvidenceShield(successResult, 'successful settlement evidence');
  assertAsyncEvidenceShield(invalidResult, 'invalid settlement evidence');
  assertAsyncEvidenceShield(conflictResult, 'conflict settlement evidence');
  assertExactMockRecordShape(settlementStored, 'settlement stored record');
});

test('mock delivery definitions ignore inherited descriptor-member accessors', async () => {
  const pendingFixture = await settledMockDelivery();
  const deliveryFixture = await settledMockDelivery();
  await deliveryFixture.facilitator.markDeliveryPending(deliveryFixture.settlement);
  const deliveryPending = deliveryFixture.facilitator.records.get(deliveryFixture.settlement.transaction);
  const retryFixture = await settledMockDelivery();
  await retryFixture.facilitator.markDeliveryPending(retryFixture.settlement);
  await retryFixture.facilitator.markDelivered(retryFixture.settlement, {
    status: 200,
    body: { ok: true },
  });
  const retryStored = retryFixture.facilitator.records.get(retryFixture.settlement.transaction);
  const originalGet = Object.getOwnPropertyDescriptor(Object.prototype, 'get');
  const originalSet = Object.getOwnPropertyDescriptor(Object.prototype, 'set');
  const copyDescriptor = (source) => {
    if (!source) return null;
    const copy = Object.create(null);
    for (const key of Reflect.ownKeys(source)) copy[key] = source[key];
    return copy;
  };
  const restoreGet = copyDescriptor(originalGet);
  const restoreSet = copyDescriptor(originalSet);
  let hookCalls = 0;
  const hookDescriptor = Object.create(null);
  hookDescriptor.get = () => {
    hookCalls += 1;
    return undefined;
  };
  hookDescriptor.set = undefined;
  hookDescriptor.enumerable = false;
  hookDescriptor.configurable = true;
  let pendingPromise;
  let deliveryPromise;
  let retryPromise;

  try {
    Object.defineProperty(Object.prototype, 'get', hookDescriptor);
    Object.defineProperty(Object.prototype, 'set', hookDescriptor);
    pendingPromise = pendingFixture.facilitator.markDeliveryPending(pendingFixture.settlement);
    deliveryPromise = deliveryFixture.facilitator.markDelivered(deliveryFixture.settlement, {
      status: 200,
      body: { ok: true },
    });
    retryPromise = retryFixture.facilitator.markDelivered(retryFixture.settlement, {
      body: { ok: true },
      status: 200,
    });
  } finally {
    if (restoreSet) Object.defineProperty(Object.prototype, 'set', restoreSet);
    else delete Object.prototype.set;
    if (restoreGet) Object.defineProperty(Object.prototype, 'get', restoreGet);
    else delete Object.prototype.get;
  }

  const [pendingResult, deliveryResult, retryResult] = await Promise.all([
    pendingPromise, deliveryPromise, retryPromise,
  ]);
  const pendingStored = pendingFixture.facilitator.records.get(pendingFixture.settlement.transaction);
  const deliveryStored = deliveryFixture.facilitator.records.get(deliveryFixture.settlement.transaction);
  assert.equal(hookCalls, 0, 'inherited descriptor-member accessors are never invoked');
  assert.deepEqual(Object.getOwnPropertyDescriptor(Object.prototype, 'get'), originalGet, 'get descriptor is restored');
  assert.deepEqual(Object.getOwnPropertyDescriptor(Object.prototype, 'set'), originalSet, 'set descriptor is restored');
  assert.equal(pendingResult.deliveryClaimed, true, 'descriptor-safe pending claim fulfills');
  assert.equal(pendingStored.deliveryState, 'DELIVERY_PENDING', 'descriptor-safe pending claim commits');
  assert.notStrictEqual(deliveryStored, deliveryPending, 'descriptor-safe delivery replaces pending state');
  assert.equal(deliveryStored.deliveryState, 'DELIVERED', 'descriptor-safe delivery commits');
  assert.strictEqual(retryFixture.facilitator.records.get(retryFixture.settlement.transaction), retryStored, 'descriptor-safe retry performs no write');
  assert.notStrictEqual(retryResult, retryStored, 'descriptor-safe retry evidence is detached');
  assertAsyncEvidenceShield(pendingResult, 'descriptor-safe pending evidence');
  assertAsyncEvidenceShield(deliveryResult, 'descriptor-safe delivery evidence');
  assertAsyncEvidenceShield(retryResult, 'descriptor-safe retry evidence');
  assertExactMockRecordShape(pendingStored, 'descriptor-safe pending record');
  assertExactMockRecordShape(deliveryStored, 'descriptor-safe delivered record');
  assertExactMockRecordShape(retryStored, 'descriptor-safe retry record');
});

test('mock delivery requires a pending state before cache observation', async () => {
  const direct = await settledMockDelivery();
  const directBefore = structuredClone(direct.record);
  let directReads = 0;
  const directCache = {};
  Object.defineProperty(directCache, 'body', {
    enumerable: true,
    get() {
      directReads += 1;
      return { ok: true };
    },
  });

  await assertFixedMockError(
    () => direct.facilitator.markDelivered(direct.settlement, directCache),
    'mock delivery not pending',
  );
  assert.equal(directReads, 0, 'not-pending cache is not observed');
  assert.strictEqual(direct.facilitator.records.get(direct.settlement.transaction), direct.record, 'not-pending failure preserves the live mapping');
  assert.deepEqual(direct.record, directBefore, 'not-pending record remains unchanged');
  const laterClaim = await direct.facilitator.markDeliveryPending(direct.settlement);
  assert.equal(laterClaim.deliveryClaimed, true, 'delivery remains claimable');

  const invalid = await settledMockDelivery();
  const invalidBefore = structuredClone(invalid.record);
  let invalidReads = 0;
  const invalidCache = {};
  Object.defineProperty(invalidCache, 'body', {
    enumerable: true,
    get() {
      invalidReads += 1;
      return { ok: true };
    },
  });
  const invalidSettlement = { ...invalid.settlement, authorizationKey: 'invalid-authorization' };
  await assertFixedMockError(
    () => invalid.facilitator.markDelivered(invalidSettlement, invalidCache),
    'mock settlement identity not found',
  );
  assert.equal(invalidReads, 0, 'invalid identity cache is not observed');
  assert.strictEqual(invalid.facilitator.records.get(invalid.settlement.transaction), invalid.record, 'invalid identity preserves the live mapping');
  assert.deepEqual(invalid.record, invalidBefore, 'invalid identity leaves the record unchanged');
});

test('mock delivery cache failures leave the pending record recoverable', async () => {
  const cases = [
    ['nested function', () => ({ body: { value() {} } })],
    ['nested symbol', () => ({ body: { value: Symbol('fixed') } })],
    ['proxy', () => new Proxy({ body: { ok: true } }, {})],
    ['cycle', () => {
      const value = { body: { ok: true } };
      value.self = value;
      return value;
    }],
    ['BigInt', () => ({ body: { value: 1n } })],
    ['non-finite number', () => ({ body: { value: Number.POSITIVE_INFINITY } })],
    ['fractional number', () => ({ body: { value: 1.5 } })],
    ['undefined member', () => ({ body: { value: undefined } })],
    ['sparse array', () => {
      const items = [];
      items[1] = 'fixed';
      return { body: { items } };
    }],
    ['exotic object', () => ({ body: { value: new Date(0) } })],
    ['custom prototype', () => Object.assign(Object.create({ fixed: true }), { body: { ok: true } })],
    ['symbol key', () => {
      const value = { body: { ok: true } };
      value[Symbol('fixed')] = true;
      return value;
    }],
  ];

  for (const [name, candidate] of cases) {
    const current = await settledMockDelivery();
    const claim = await current.facilitator.markDeliveryPending(current.settlement);
    assert.equal(claim.deliveryClaimed, true, `${name} delivery is claimed`);
    const pendingRecord = current.facilitator.records.get(current.settlement.transaction);
    const before = structuredClone(pendingRecord);
    const beforeCache = pendingRecord.cachedResponse;

    await assertFixedMockError(
      () => current.facilitator.markDelivered(current.settlement, candidate()),
      'mock delivery cache invalid',
    );
    assert.strictEqual(current.facilitator.records.get(current.settlement.transaction), pendingRecord, `${name} preserves the live mapping`);
    assert.deepEqual(pendingRecord, before, `${name} leaves the record unchanged`);
    assert.strictEqual(pendingRecord.cachedResponse, beforeCache, `${name} preserves the cache reference`);
    assert.equal(pendingRecord.deliveryState, 'DELIVERY_PENDING', `${name} remains pending`);

    const delivered = await current.facilitator.markDelivered(current.settlement, {
      status: 200,
      body: { ok: true },
    });
    const stored = current.facilitator.records.get(current.settlement.transaction);
    assert.equal(delivered.deliveryState, 'DELIVERED', `${name} remains recoverable`);
    assert.equal(stored.deliveryState, 'DELIVERED', `${name} recovery updates the live mapping`);
    assert.deepEqual(delivered, stored, `${name} recovery evidence agrees`);
  }
});

test('mock delivery rejects candidate accessors without invoking them', async () => {
  const current = await settledMockDelivery();
  await current.facilitator.markDeliveryPending(current.settlement);
  const pendingRecord = current.facilitator.records.get(current.settlement.transaction);
  const before = structuredClone(pendingRecord);
  let reads = 0;
  const candidate = { status: 200 };
  Object.defineProperty(candidate, 'body', {
    enumerable: true,
    get() {
      reads += 1;
      return { ok: true };
    },
  });

  await assertFixedMockError(
    () => current.facilitator.markDelivered(current.settlement, candidate),
    'mock delivery cache invalid',
  );
  assert.equal(reads, 0, 'candidate getter is not invoked');
  assert.strictEqual(current.facilitator.records.get(current.settlement.transaction), pendingRecord, 'candidate accessor preserves the live mapping');
  assert.deepEqual(pendingRecord, before, 'candidate accessor leaves the pending record unchanged');
  const delivered = await current.facilitator.markDelivered(current.settlement, { status: 200, body: { ok: true } });
  assert.equal(delivered.deliveryState, 'DELIVERED', 'candidate accessor failure remains recoverable');
  assert.deepEqual(delivered, current.facilitator.records.get(current.settlement.transaction), 'recovery agrees with the live mapping');
});

test('mock delivery array comparison never invokes inherited map', async () => {
  const current = await settledMockDelivery();
  await current.facilitator.markDeliveryPending(current.settlement);
  const originalDescriptor = Object.getOwnPropertyDescriptor(Array.prototype, 'map');
  let calls = 0;
  let delivered;
  let retry;
  try {
    Object.defineProperty(Array.prototype, 'map', {
      ...originalDescriptor,
      value(callback, thisArgument) {
        calls += 1;
        return Reflect.apply(originalDescriptor.value, this, [callback, thisArgument]);
      },
    });
    delivered = await current.facilitator.markDelivered(current.settlement, {
      status: 200,
      body: { items: ['first', 'second'] },
    });
    retry = await current.facilitator.markDelivered(current.settlement, {
      body: { items: ['first', 'second'] },
      status: 200,
    });
  } finally {
    Object.defineProperty(Array.prototype, 'map', originalDescriptor);
  }

  const stored = current.facilitator.records.get(current.settlement.transaction);
  assert.equal(calls, 0, 'inherited array map is not invoked');
  assert.equal(delivered.deliveryState, 'DELIVERED', 'array cache delivery succeeds');
  assert.deepEqual(retry, stored, 'array cache retry returns existing evidence');
  assert.notStrictEqual(retry, stored, 'array cache retry evidence is detached');
});

test('mock delivery internal arrays ignore inherited numeric setters', async () => {
  const current = await settledMockDelivery();
  await current.facilitator.markDeliveryPending(current.settlement);
  let body = { ok: true };
  for (let depth = 0; depth <= 63; depth += 1) {
    body = { nested: body };
  }
  const candidate = { status: 200, body };
  const numericIndex = '63';
  const originalDescriptor = Object.getOwnPropertyDescriptor(Array.prototype, numericIndex);
  let setterCalls = 0;
  let deliveryPromise;
  let retryPromise;
  try {
    Object.defineProperty(Array.prototype, numericIndex, {
      configurable: true,
      set(value) {
        setterCalls += 1;
        Object.defineProperty(this, numericIndex, {
          configurable: true,
          enumerable: true,
          value,
          writable: true,
        });
      },
    });
    deliveryPromise = current.facilitator.markDelivered(current.settlement, candidate);
    retryPromise = current.facilitator.markDelivered(current.settlement, candidate);
  } finally {
    if (originalDescriptor) {
      Object.defineProperty(Array.prototype, numericIndex, originalDescriptor);
    } else {
      delete Array.prototype[numericIndex];
    }
  }

  const delivered = await deliveryPromise;
  const retry = await retryPromise;
  const stored = current.facilitator.records.get(current.settlement.transaction);
  assert.equal(setterCalls, 0, 'inherited numeric setter is never invoked');
  assert.equal(delivered.deliveryState, 'DELIVERED', 'numeric-setter delivery succeeds');
  assert.deepEqual(retry, stored, 'numeric-setter retry returns existing evidence');
  assert.notStrictEqual(retry, stored, 'numeric-setter retry evidence is detached');
});

test('mock delivery guards settlement identity inputs before cache observation', async () => {
  const cases = [
    ['transaction accessor', (settlement, observations) => {
      Object.defineProperty(settlement, 'transaction', {
        get() {
          observations.identityReads += 1;
          return 'unused';
        },
      });
      return settlement;
    }],
    ['authorization accessor', (settlement, observations) => {
      Object.defineProperty(settlement, 'authorizationKey', {
        get() {
          observations.identityReads += 1;
          return 'unused';
        },
      });
      return settlement;
    }],
    ['settlement proxy', (settlement, observations) => new Proxy(settlement, {
      get() {
        observations.identityReads += 1;
        return 'unused';
      },
    })],
  ];

  for (const [name, makeSettlement] of cases) {
    const current = await settledMockDelivery();
    const before = structuredClone(current.record);
    const observations = { identityReads: 0 };
    let cacheReads = 0;
    const candidate = {};
    Object.defineProperty(candidate, 'body', {
      enumerable: true,
      get() {
        cacheReads += 1;
        return { ok: true };
      },
    });

    await assertFixedMockError(
      () => current.facilitator.markDelivered(
        makeSettlement({ ...current.settlement }, observations),
        candidate,
      ),
      'mock settlement identity not found',
    );
    assert.equal(observations.identityReads, 0, `${name} is not invoked`);
    assert.equal(cacheReads, 0, `${name} stops before cache observation`);
    assert.strictEqual(current.facilitator.records.get(current.settlement.transaction), current.record, `${name} preserves the live mapping`);
    assert.deepEqual(current.record, before, `${name} leaves the record unchanged`);
  }
});

test('mock delivery binds settlement payer before transition work', async () => {
  const cases = [
    ['mismatch', (settlement) => ({ ...settlement, payer: 'fixed-other-payer' })],
    ['missing', (settlement) => {
      const invalid = { ...settlement };
      delete invalid.payer;
      return invalid;
    }],
    ['proxy', (settlement, observations) => ({
      ...settlement,
      payer: new Proxy({}, {
        get() {
          observations.payerReads += 1;
          return 'unused';
        },
      }),
    })],
    ['accessor', (settlement, observations) => {
      const invalid = { ...settlement };
      Object.defineProperty(invalid, 'payer', {
        configurable: true,
        enumerable: true,
        get() {
          observations.payerReads += 1;
          return settlement.payer;
        },
      });
      return invalid;
    }],
  ];

  for (const phase of ['pending', 'delivered']) {
    for (const [kind, makeSettlement] of cases) {
      const current = await settledMockDelivery();
      if (phase === 'delivered') await current.facilitator.markDeliveryPending(current.settlement);
      const liveRecord = current.facilitator.records.get(current.settlement.transaction);
      const before = structuredClone(liveRecord);
      const observations = { payerReads: 0 };
      let cacheReads = 0;
      const candidate = {};
      Object.defineProperty(candidate, 'body', {
        enumerable: true,
        get() {
          cacheReads += 1;
          return { ok: true };
        },
      });
      const invalidSettlement = makeSettlement(current.settlement, observations);

      await assertFixedMockError(
        () => phase === 'pending'
          ? current.facilitator.markDeliveryPending(invalidSettlement)
          : current.facilitator.markDelivered(invalidSettlement, candidate),
        'mock settlement identity not found',
      );
      assert.equal(observations.payerReads, 0, `${phase} ${kind} payer is not observed`);
      assert.equal(cacheReads, 0, `${phase} ${kind} payer stops before cache observation`);
      assert.strictEqual(current.facilitator.records.get(current.settlement.transaction), liveRecord, `${phase} ${kind} payer preserves the live mapping`);
      assert.deepEqual(liveRecord, before, `${phase} ${kind} payer leaves the record unchanged`);

      const recovered = phase === 'pending'
        ? await current.facilitator.markDeliveryPending(current.settlement)
        : await current.facilitator.markDelivered(current.settlement, { status: 200, body: { ok: true } });
      assert.equal(
        phase === 'pending' ? recovered.deliveryClaimed : recovered.deliveryState,
        phase === 'pending' ? true : 'DELIVERED',
        `${phase} ${kind} payer failure remains recoverable`,
      );
    }
  }
});

test('mock delivery rejects owner and record accessors without invoking them', async () => {
  const current = await settledMockDelivery();
  await current.facilitator.markDeliveryPending(current.settlement);
  const originalDescriptor = Object.getOwnPropertyDescriptor(current.facilitator, 'records');
  const originalRecord = current.facilitator.records.get(current.settlement.transaction);
  const before = structuredClone(originalRecord);
  let ownerReads = 0;
  let cacheReads = 0;
  const candidate = {};
  Object.defineProperty(candidate, 'body', {
    enumerable: true,
    get() {
      cacheReads += 1;
      return { ok: true };
    },
  });

  try {
    Object.defineProperty(current.facilitator, 'records', {
      configurable: true,
      enumerable: originalDescriptor.enumerable,
      get() {
        ownerReads += 1;
        return originalDescriptor.value;
      },
    });
    await assertFixedMockError(
      () => current.facilitator.markDelivered(current.settlement, candidate),
      'mock settlement identity not found',
    );
  } finally {
    Object.defineProperty(current.facilitator, 'records', originalDescriptor);
  }

  assert.equal(ownerReads, 0, 'owner records accessor is not invoked');
  assert.equal(cacheReads, 0, 'owner records failure stops before cache observation');
  assert.strictEqual(originalDescriptor.value.get(current.settlement.transaction), originalRecord, 'owner records failure preserves the live mapping');
  assert.deepEqual(originalRecord, before, 'owner records failure leaves the record unchanged');

  const corrupted = await settledMockDelivery();
  await corrupted.facilitator.markDeliveryPending(corrupted.settlement);
  const corruptedRecord = corrupted.facilitator.records.get(corrupted.settlement.transaction);
  let recordReads = 0;
  let corruptedCacheReads = 0;
  Object.defineProperty(corruptedRecord, 'cachedResponse', {
    configurable: true,
    enumerable: true,
    get() {
      recordReads += 1;
      return null;
    },
  });
  const corruptedCandidate = {};
  Object.defineProperty(corruptedCandidate, 'body', {
    enumerable: true,
    get() {
      corruptedCacheReads += 1;
      return { ok: true };
    },
  });
  await assertFixedMockError(
    () => corrupted.facilitator.markDelivered(corrupted.settlement, corruptedCandidate),
    'mock settlement identity not found',
  );
  assert.equal(recordReads, 0, 'record accessor is not invoked');
  assert.equal(corruptedCacheReads, 0, 'record corruption stops before cache observation');
  assert.strictEqual(corrupted.facilitator.records.get(corrupted.settlement.transaction), corruptedRecord, 'record corruption preserves the live mapping');
});

test('mock delivery snapshots data and identical retries do not write', async () => {
  const current = await settledMockDelivery();
  const claim = await current.facilitator.markDeliveryPending(current.settlement);
  assert.equal(claim.deliveryClaimed, true, 'delivery is claimed');
  const pendingRecord = current.facilitator.records.get(current.settlement.transaction);

  const sourceBody = { ok: true, items: ['fixed'] };
  const candidate = { status: 200, body: sourceBody };
  const delivered = await current.facilitator.markDelivered(current.settlement, candidate);
  const storedRecord = current.facilitator.records.get(current.settlement.transaction);
  assert.notStrictEqual(storedRecord, pendingRecord, 'first delivery replaces the pending record');
  assert.equal(pendingRecord.deliveryState, 'DELIVERY_PENDING', 'replaced pending record is not mutated');
  assert.notStrictEqual(delivered, storedRecord, 'returned record is detached');
  assert.notStrictEqual(storedRecord.cachedResponse, candidate, 'stored cache is detached from input');
  assert.notStrictEqual(delivered.cachedResponse, storedRecord.cachedResponse, 'returned cache is detached');
  assert.notStrictEqual(delivered.cachedResponse.body, storedRecord.cachedResponse.body, 'returned nested cache is detached');
  assert.notStrictEqual(storedRecord.cachedResponse.body, sourceBody, 'stored cache is detached from input');
  sourceBody.items[0] = 'changed-input';
  delivered.cachedResponse.body.items[0] = 'changed-return';
  assert.deepEqual(storedRecord.cachedResponse.body, { ok: true, items: ['fixed'] }, 'stored cache resists later mutation');

  const storedCache = storedRecord.cachedResponse;
  const storedSnapshot = structuredClone(storedRecord);
  const identical = {
    body: { items: ['fixed'], ok: true },
    status: 200,
  };
  const identicalResult = await current.facilitator.markDelivered(current.settlement, identical);
  assert.strictEqual(current.facilitator.records.get(current.settlement.transaction), storedRecord, 'record reference is unchanged');
  assert.strictEqual(storedRecord.cachedResponse, storedCache, 'identical retry preserves the cache reference');
  assert.deepEqual(storedRecord, storedSnapshot, 'identical retry leaves stored content unchanged');
  assert.notStrictEqual(identicalResult, storedRecord, 'identical retry returns detached evidence');
  assert.notStrictEqual(identicalResult.cachedResponse, storedCache, 'identical retry cache evidence is detached');

  await assertFixedMockError(
    () => current.facilitator.markDelivered(current.settlement, {
      body: { items: ['fixed'], ok: true },
      status: 200,
      ignored: undefined,
    }),
    'mock delivery cache invalid',
  );
  assert.strictEqual(storedRecord.cachedResponse, storedCache, 'canonical collision preserves the cache reference');
  assert.strictEqual(current.facilitator.records.get(current.settlement.transaction), storedRecord, 'canonical collision preserves the live mapping');
  assert.deepEqual(storedRecord, storedSnapshot, 'canonical collision leaves the complete record unchanged');

  await assertFixedMockError(
    () => current.facilitator.markDelivered(current.settlement, {
      status: 201,
      body: { ok: false },
    }),
    'mock delivery conflict',
  );
  assert.strictEqual(storedRecord.cachedResponse, storedCache, 'conflict preserves the cache reference');
  assert.strictEqual(current.facilitator.records.get(current.settlement.transaction), storedRecord, 'conflict preserves the live mapping');
  assert.deepEqual(storedRecord, storedSnapshot, 'conflict leaves the complete record unchanged');
});

test('mock delivery replaces a descriptor-hardened pending record atomically', async () => {
  const current = await settledMockDelivery();
  await current.facilitator.markDeliveryPending(current.settlement);
  const original = current.facilitator.records.get(current.settlement.transaction);
  const records = current.facilitator.records;

  const sourceBody = { ok: true, items: ['fixed'] };
  const candidate = { status: 200, body: sourceBody };
  const descriptor = Object.getOwnPropertyDescriptor(original, 'cachedResponse');
  Object.defineProperty(original, 'cachedResponse', { ...descriptor, writable: false });

  const delivered = await current.facilitator.markDelivered(current.settlement, candidate);
  const stored = records.get(current.settlement.transaction);
  assert.notStrictEqual(stored, original, 'delivery installs a new record');
  assert.equal(original.deliveryState, 'DELIVERY_PENDING', 'hardened original remains pending');
  assert.equal(original.cachedResponse, null, 'hardened original cache remains empty');
  assert.equal(Object.getOwnPropertyDescriptor(original, 'cachedResponse').writable, false, 'hardened descriptor remains intact');
  assert.equal(stored.deliveryState, 'DELIVERED', 'new record is delivered');
  assert.notStrictEqual(stored.cachedResponse.body, sourceBody, 'stored cache is detached from input');
  assert.notStrictEqual(delivered, stored, 'returned record is detached from storage');
  assert.notStrictEqual(delivered.cachedResponse, stored.cachedResponse, 'returned cache is detached from storage');
  assert.deepEqual(delivered, stored, 'returned and stored delivery evidence agree');
});

test('delivered mock settlements return detached cached evidence', async () => {
  const current = await settledMockDelivery();
  await current.facilitator.markDeliveryPending(current.settlement);
  await current.facilitator.markDelivered(current.settlement, {
    status: 200,
    body: { ok: true, items: ['fixed'] },
  });
  const storedRecord = current.facilitator.records.get(current.settlement.transaction);
  const storedCache = storedRecord.cachedResponse;

  const first = await current.facilitator.settle(
    current.payload,
    current.accepted,
    current.required,
  );
  assert.equal(first.deliveryState, 'DELIVERED', 'settlement reports delivered state');
  assert.notStrictEqual(first.cachedResponse, storedCache, 'settlement cache is detached');
  assert.notStrictEqual(first.cachedResponse.body, storedCache.body, 'nested settlement cache is detached');
  first.cachedResponse.body.items[0] = 'changed-return';

  const second = await current.facilitator.settle(
    current.payload,
    current.accepted,
    current.required,
  );
  assert.deepEqual(storedCache.body, { ok: true, items: ['fixed'] }, 'stored cache resists settlement mutation');
  assert.deepEqual(second.cachedResponse.body, { ok: true, items: ['fixed'] }, 'later settlement sees stored evidence');
  assert.notStrictEqual(second.cachedResponse, storedCache, 'later settlement cache is detached');
  assert.notStrictEqual(second.cachedResponse, first.cachedResponse, 'settlement snapshots are independent');
});

test('mock settlement rejects malformed existing records without observation', async () => {
  for (const kind of ['accessor', 'proxy']) {
    const current = await settledMockDelivery();
    let reads = 0;
    let expectedMapping = current.record;
    if (kind === 'accessor') {
      Object.defineProperty(current.record, 'cachedResponse', {
        configurable: true,
        enumerable: true,
        get() {
          reads += 1;
          return null;
        },
      });
    } else {
      expectedMapping = new Proxy(current.record, {
        get() {
          reads += 1;
          return undefined;
        },
      });
      current.facilitator.records.set(current.settlement.transaction, expectedMapping);
    }

    const result = await current.facilitator.settle(current.payload, current.accepted, current.required);
    assert.equal(reads, 0, `${kind} existing record is not observed`);
    assert.equal(result.success, false, `${kind} existing record fails safely`);
    assert.equal(result.errorReason, 'payment_identity_conflict', `${kind} existing record uses the fixed result`);
    assert.equal(result.state, 'VALIDATION_FAILED', `${kind} existing record remains a validation failure`);
    assert.equal(Object.hasOwn(result, 'cause'), false, `${kind} existing record exposes no cause`);
    assert.strictEqual(current.facilitator.records.get(current.settlement.transaction), expectedMapping, `${kind} existing record preserves the live mapping`);
  }
});

function nonCanonicalBase64Alias(value) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  assert.notEqual(padding, 0);
  const index = value.length - padding - 1;
  const replacement = alphabet[alphabet.indexOf(value[index]) + 1];
  const alias = `${value.slice(0, index)}${replacement}${value.slice(index + 1)}`;
  assert.deepEqual(Buffer.from(alias, 'base64'), Buffer.from(value, 'base64'));
  return alias;
}

test('payment requirements and resource binding reject tampering', async () => {
  const cases = [
    payload => { payload.accepted.payTo = 'other-recipient'; },
    payload => { payload.accepted.amount = '101'; },
    payload => { payload.accepted.asset = 'other-asset'; },
    payload => { payload.accepted.network = 'zenon:other'; },
    payload => { payload.payload.transaction.data = '0'.repeat(64); },
    payload => { payload.payload.intentDigest = '0'.repeat(64); },
  ];
  for (const mutate of cases) {
    const { accepted, required, payload } = await signedMock();
    mutate(payload);
    const result = await new MockExactZenonFacilitator().verify(payload, accepted, required);
    assert.equal(result.isValid, false);
  }

  const { accepted, required, payload } = await signedMock();
  required.resource.url = 'http://example.test/changed';
  const resourceResult = await new MockExactZenonFacilitator().verify(payload, accepted, required);
  assert.equal(resourceResult.isValid, false);
});

test('mock signed transaction rejects signature, key, payer, and hash tampering', async () => {
  const cases = [
    payload => { payload.payload.transaction.signature = Buffer.alloc(64).toString('base64'); },
    payload => { payload.payload.transaction.publicKey = Buffer.alloc(44).toString('base64'); },
    payload => { payload.payload.transaction.address = 'mock-wrong'; },
    payload => { payload.payload.transaction.hash = '0'.repeat(64); },
    payload => { payload.payload.transaction.tokenStandard = 'unexpected'; },
  ];
  for (const mutate of cases) {
    const { accepted, required, payload } = await signedMock();
    mutate(payload);
    const result = await new MockExactZenonFacilitator().verify(payload, accepted, required);
    assert.equal(result.isValid, false);
  }
});

test('strict Ed25519 verification rejects a small-order identity key forgery', () => {
  const publicKey = Buffer.alloc(32);
  publicKey[0] = 1;
  const signature = Buffer.alloc(64);
  signature[0] = 1;
  const message = Buffer.alloc(32, 7);
  assert.equal(ed.verify(signature, message, publicKey), true);
  assert.equal(ed.verify(signature, message, publicKey, { zip215: false }), false);
});

test('wire decoder rejects base64 aliases and invalid UTF-8', () => {
  const encoded = encodeB64Json({});
  assert.throws(() => decodeB64Json(nonCanonicalBase64Alias(encoded)), /invalid base64/);
  const invalidUtf8Json = Buffer.from([0x7b, 0x22, 0x78, 0x22, 0x3a, 0x22, 0xc0, 0xaf, 0x22, 0x7d]);
  assert.throws(() => decodeB64Json(invalidUtf8Json.toString('base64')));
});

test('x402 encoded header policy accepts the exact byte limit and rejects the next Base64 quantum', () => {
  const exactValue = exactJsonObject(6_144);
  const nextValue = exactJsonObject(6_145);
  const exactHeader = encodeB64Json(exactValue);
  const nextHeader = encodeB64Json(nextValue);
  assert.equal(exactHeader.length, X402_HEADER_ENCODED_BYTES, 'exact boundary Base64 length must match');
  assert.equal(nextHeader.length, X402_HEADER_ENCODED_BYTES + 4, 'next Base64 quantum length must match');
  assert.deepEqual(
    decodeB64Json(exactHeader, { maxEncodedBytes: X402_HEADER_ENCODED_BYTES }),
    exactValue,
    'exact encoded limit must decode',
  );
  assert.equal(
    encodeB64Json(exactValue, { maxEncodedBytes: X402_HEADER_ENCODED_BYTES }),
    exactHeader,
    'bounded encoding must preserve exact-boundary bytes',
  );
  assert.throws(
    () => decodeB64Json(nextHeader, { maxEncodedBytes: X402_HEADER_ENCODED_BYTES }),
    error => error?.message === 'base64 JSON value exceeds encoded byte limit',
    'next encoded quantum must be rejected',
  );
  assert.throws(
    () => encodeB64Json(nextValue, { maxEncodedBytes: X402_HEADER_ENCODED_BYTES }),
    error => error?.message === 'base64 JSON value exceeds encoded byte limit',
    'next encoded quantum must be rejected during encoding',
  );
  assert.throws(
    () => decodeB64Json('!'.repeat(X402_HEADER_ENCODED_BYTES + 1), {
      maxEncodedBytes: X402_HEADER_ENCODED_BYTES,
    }),
    error => error?.message === 'base64 JSON value exceeds encoded byte limit',
    'ASCII size rejection must precede Base64 validation',
  );
  assert.throws(
    () => decodeB64Json('\u00e9'.repeat((X402_HEADER_ENCODED_BYTES / 2) + 1), {
      maxEncodedBytes: X402_HEADER_ENCODED_BYTES,
    }),
    error => error?.message === 'base64 JSON value exceeds encoded byte limit',
    'UTF-8 byte size must govern the encoded limit',
  );
  assert.deepEqual(decodeB64Json(nextHeader), nextValue, 'generic decoding must remain unbounded by local HTTP policy');
});

test('mock replay key cannot be changed through base64 signature aliases', async () => {
  const { accepted, required, payload } = await signedMock();
  const facilitator = new MockExactZenonFacilitator();
  assert.equal((await facilitator.settle(payload, accepted, required)).success, true);

  const replay = structuredClone(payload);
  const tx = replay.payload.transaction;
  tx.signature = nonCanonicalBase64Alias(tx.signature);
  const unsigned = { ...tx };
  delete unsigned.signature;
  delete unsigned.hash;
  tx.hash = sha256Hex({ block: unsigned, signature: tx.signature });
  const result = await facilitator.settle(replay, accepted, required);
  assert.equal(result.success, false);
  assert.equal(result.errorReason, 'verification_failed');
});

test('requirements use canonical positive Zenon amounts up to 2^255 - 1', () => {
  assert.doesNotThrow(() => validateRequirement(requirement()));
  for (const amount of ['0', '00', '01', '+1', '-1', '1.0', '1e2', ' 1', '1 ', (1n << 255n).toString()]) {
    assert.throws(() => validateRequirement({ ...requirement(), amount }));
  }
  assert.equal(MAX_ZENON_AMOUNT, (1n << 255n) - 1n);
  assert.doesNotThrow(() => validateRequirement({ ...requirement(), amount: MAX_ZENON_AMOUNT.toString() }));
});

test('payment intent digest covers every selected requirement and resource field', () => {
  const accepted = requirement();
  const required = paymentRequired(accepted);
  const original = paymentIntentDigest(required, accepted);
  const mutations = [
    value => { value.required.x402Version = 3; },
    value => { value.required.resource.url += '/other'; },
    value => { value.required.resource.description += ' other'; },
    value => { value.required.resource.mimeType = 'text/plain'; },
    value => { value.required.resource.serviceName = 'Other service'; },
    value => { value.required.resource.tags = []; },
    value => { value.required.resource.tags = ['beta', 'alpha']; },
    value => { value.required.resource.tags = ['alpha', 'alpha']; },
    value => { value.accepted.scheme = 'other'; },
    value => { value.accepted.network = 'zenon:other'; },
    value => { value.accepted.asset = 'other-zts'; },
    value => { value.accepted.amount = '101'; },
    value => { value.accepted.payTo = 'other-recipient'; },
    value => { value.accepted.maxTimeoutSeconds = 31; },
    value => { value.accepted.extra.paymentFlow = 'authorization'; },
    value => { value.accepted.extra.poc = false; },
  ];
  for (const mutate of mutations) {
    const value = { required: structuredClone(required), accepted: structuredClone(accepted) };
    value.required.accepts[0] = value.accepted;
    mutate(value);
    assert.notEqual(paymentIntentDigest(value.required, value.accepted), original);
  }
  const reordered = { ...accepted, extra: { z: 1, a: 2 } };
  const reorderedAgain = { ...accepted, extra: { a: 2, z: 1 } };
  assert.equal(
    paymentIntentDigest(paymentRequired(reordered), reordered),
    paymentIntentDigest(paymentRequired(reorderedAgain), reorderedAgain),
  );
});

test('buyer preserves optional ResourceInfo metadata through selection and success', async () => {
  const supported = requirement();
  const unsupported = {
    scheme: 'other',
    network: 'other:test',
    asset: 'asset',
    amount: '1',
    payTo: 'recipient',
    maxTimeoutSeconds: 30,
    extra: null,
  };
  const capabilities = createPaymentCapabilities([{
    scheme: supported.scheme,
    network: supported.network,
    paymentFlows: ['upfront'],
  }]);
  const resources = [
    { url: 'http://example.test/paid' },
    { url: 'http://example.test/paid', description: '', mimeType: '' },
    { url: 'http://example.test/paid', description: 'test' },
    { url: 'http://example.test/paid', mimeType: 'application/json' },
    { url: 'http://example.test/paid', serviceName: 'Service' },
    { url: 'http://example.test/paid', tags: [] },
    {
      url: 'http://example.test/paid',
      description: '',
      mimeType: '',
      serviceName: 'Service',
      tags: ['alpha', 'alpha', 'beta'],
      iconUrl: 'https://icons.example:443/a%2Fb.png?size=2#mark',
    },
  ];

  for (const resource of resources) {
    const required = {
      x402Version: 2,
      resource: structuredClone(resource),
      accepts: [unsupported, supported],
    };
    const observations = {};
    const result = await completeSelection(
      required,
      recordingPaymentClient(capabilities, observations),
      observations,
    );

    assert.deepEqual(observations.required.resource, resource);
    assert.deepEqual(observations.submitted.resource, resource);
    assert.deepEqual(result.paymentRequired.resource, resource);
    assert.deepEqual(result.paymentPayload.resource, resource);
    assert.equal(observations.constructions, 1);
    assert.equal(observations.retries, 1);
    assert.equal(observations.requests, 2);
    assert.deepEqual(observations.requestUrls, [resource.url, resource.url]);
    if (resource.iconUrl !== undefined) {
      assert.equal(observations.requestUrls.includes(resource.iconUrl), false);
    }
  }
});

test('mock payment verification binds the exact iconUrl representation', async () => {
  const accepted = requirement();
  const required = paymentRequired(accepted);
  required.resource.iconUrl = 'HTTPS://icons.example:443/a%2Fb.png?size=2#mark';
  const client = new MockExactZenonClient();
  const facilitator = new MockExactZenonFacilitator();
  const payload = await client.createPaymentPayload(required, accepted);

  assert.equal(payload.resource.iconUrl, required.resource.iconUrl);
  assert.equal((await facilitator.verify(payload, accepted, required)).isValid, true);

  const changedPayload = structuredClone(payload);
  changedPayload.resource.iconUrl = 'https://icons.example:443/a%2Fb.png?size=2#mark';
  assert.equal((await facilitator.verify(changedPayload, accepted, required)).isValid, false);

  const changedChallenge = structuredClone(required);
  changedChallenge.resource.iconUrl = 'HTTPS://icons.example:443/a%2Fb.png?size=2#other';
  assert.equal((await facilitator.verify(payload, accepted, changedChallenge)).isValid, false);
});

test('empty extensions preserve authorization without automatic payload echo', async () => {
  const accepted = requirement();
  const required = paymentRequired(accepted);
  const requiredWithEmptyExtensions = structuredClone(required);
  requiredWithEmptyExtensions.extensions = {};
  const client = new MockExactZenonClient();
  const facilitator = new MockExactZenonFacilitator();

  const payloadWithoutExtensions = await client.createPaymentPayload(required, accepted);
  const payloadFromEmptyExtensions = await client.createPaymentPayload(
    requiredWithEmptyExtensions,
    accepted,
  );
  assert.equal(Object.hasOwn(payloadWithoutExtensions, 'extensions'), false);
  assert.equal(Object.hasOwn(payloadFromEmptyExtensions, 'extensions'), false);

  const submittedWithEmptyExtensions = structuredClone(payloadWithoutExtensions);
  submittedWithEmptyExtensions.extensions = {};
  const submittedSnapshot = structuredClone(submittedWithEmptyExtensions);
  assert.equal(
    (await facilitator.verify(payloadWithoutExtensions, accepted, required)).isValid,
    true,
  );
  assert.equal(
    (await facilitator.verify(
      submittedWithEmptyExtensions,
      accepted,
      requiredWithEmptyExtensions,
    )).isValid,
    true,
  );
  assert.deepEqual(submittedWithEmptyExtensions, submittedSnapshot);
});

test('buyer rejects optional ResourceInfo presence changes before the paid retry', async () => {
  const cases = [
    {
      resource: { url: 'http://example.test/paid' },
      mutate(value) { value.description = ''; },
    },
    {
      resource: { url: 'http://example.test/paid', description: '' },
      mutate(value) { delete value.description; },
    },
    {
      resource: { url: 'http://example.test/paid', mimeType: '' },
      mutate(value) { delete value.mimeType; },
    },
    {
      resource: { url: 'http://example.test/paid' },
      mutate(value) { value.serviceName = 'Service'; },
    },
    {
      resource: { url: 'http://example.test/paid', serviceName: 'Service' },
      mutate(value) { delete value.serviceName; },
    },
    {
      resource: { url: 'http://example.test/paid', serviceName: 'Service' },
      mutate(value) { value.serviceName = 'Other service'; },
    },
    {
      resource: { url: 'http://example.test/paid' },
      mutate(value) { value.tags = []; },
    },
    {
      resource: { url: 'http://example.test/paid', tags: [] },
      mutate(value) { delete value.tags; },
    },
    {
      resource: { url: 'http://example.test/paid', tags: ['alpha', 'beta'] },
      mutate(value) { value.tags.reverse(); },
    },
    {
      resource: { url: 'http://example.test/paid', tags: ['alpha', 'alpha', 'beta'] },
      mutate(value) { value.tags = ['alpha', 'beta']; },
    },
    {
      resource: { url: 'http://example.test/paid', tags: ['alpha', 'beta'] },
      mutate(value) { value.tags[1] = 'gamma'; },
    },
    {
      resource: { url: 'http://example.test/paid', tags: ['alpha'] },
      mutate(value) { value.tags.push('beta'); },
    },
    {
      resource: { url: 'http://example.test/paid', tags: ['alpha', 'beta'] },
      mutate(value) { value.tags.pop(); },
    },
    {
      resource: { url: 'http://example.test/paid' },
      mutate(value) { value.iconUrl = 'https://icons.example/icon.png'; },
    },
    {
      resource: { url: 'http://example.test/paid', iconUrl: 'https://icons.example/icon.png' },
      mutate(value) { delete value.iconUrl; },
    },
    {
      resource: { url: 'http://example.test/paid', iconUrl: 'https://icons.example/icon.png' },
      mutate(value) { value.iconUrl = 'https://icons.example/other.png'; },
    },
  ];

  for (const entry of cases) {
    const accepted = requirement();
    const required = {
      x402Version: 2,
      resource: entry.resource,
      accepts: [accepted],
    };
    let constructions = 0;
    let requests = 0;
    let settlementEffects = 0;
    let deliveryEffects = 0;
    const paymentClient = {
      async createPaymentPayload(received, selected) {
        constructions += 1;
        const resource = structuredClone(received.resource);
        entry.mutate(resource);
        const intentDigest = paymentIntentDigest(received, selected);
        return {
          x402Version: received.x402Version,
          resource,
          accepted: structuredClone(selected),
          payload: {
            transaction: {
              hash: 'c'.repeat(64),
              address: 'synthetic-payer',
              data: intentDigest,
            },
            intentDigest,
          },
        };
      },
    };

    await assert.rejects(paidFetch(required.resource.url, paymentClient, async (_url, options) => {
      requests += 1;
      if (options) {
        settlementEffects += 1;
        deliveryEffects += 1;
        throw new Error('paid retry must not occur');
      }
      return {
        status: 402,
        url: required.resource.url,
        headers: new Headers({ [HEADERS.PAYMENT_REQUIRED]: encodeB64Json(required) }),
      };
    }), /mismatched payload/);
    assert.equal(constructions, 1);
    assert.equal(requests, 1);
    assert.equal(settlementEffects, 0);
    assert.equal(deliveryEffects, 0);
  }
});

test('buyer rejects in-place mutation of a single-offer resource before the paid retry', async () => {
  const mutations = [
    resource => { resource.iconUrl = 'https://icons.example/other.png'; },
    resource => { resource.serviceName = 'Other service'; },
    resource => { resource.tags.reverse(); },
    resource => { resource.tags[1] = 'gamma'; },
    resource => { resource.tags.pop(); },
  ];

  for (const mutate of mutations) {
    const accepted = requirement();
    const required = paymentRequired(accepted);
    required.resource.serviceName = 'Service';
    required.resource.tags = ['alpha', 'alpha', 'beta'];
    required.resource.iconUrl = 'https://icons.example/icon.png';
    const originalChallenge = structuredClone(required);
    const exact = new MockExactZenonClient();
    let constructions = 0;
    let requests = 0;
    const downstream = {
      facilitator: 0,
      journal: 0,
      publication: 0,
      settlement: 0,
      delivery: 0,
    };

    await assert.rejects(paidFetch(required.resource.url, {
      async createPaymentPayload(received, selected) {
        constructions += 1;
        assert.equal(Object.hasOwn(received, 'extensions'), false);
        mutate(received.resource);
        return exact.createPaymentPayload(received, selected);
      },
    }, async (_url, options) => {
      requests += 1;
      if (!options) {
        return {
          status: 402,
          url: required.resource.url,
          headers: new Headers({ [HEADERS.PAYMENT_REQUIRED]: encodeB64Json(required) }),
        };
      }
      downstream.facilitator += 1;
      downstream.journal += 1;
      downstream.publication += 1;
      downstream.settlement += 1;
      downstream.delivery += 1;
      throw new Error('paid retry must not occur');
    }), /mismatched payload/);

    assert.equal(constructions, 1);
    assert.equal(requests, 1);
    assert.deepEqual(downstream, {
      facilitator: 0,
      journal: 0,
      publication: 0,
      settlement: 0,
      delivery: 0,
    });
    assert.deepEqual(required, originalChallenge);
  }
});

test('buyer rejects in-place mutation of a single selected requirement before the paid retry', async () => {
  const accepted = requirement();
  const required = paymentRequired(accepted);
  required.extensions = {};
  const originalChallenge = structuredClone(required);
  const exact = new MockExactZenonClient();
  let constructions = 0;
  let requests = 0;
  const downstream = {
    facilitator: 0,
    journal: 0,
    publication: 0,
    settlement: 0,
    delivery: 0,
  };

  await assert.rejects(paidFetch(required.resource.url, {
    async createPaymentPayload(received, selected) {
      constructions += 1;
      selected.amount = '101';
      received.accepts[0].maxTimeoutSeconds = 31;
      return exact.createPaymentPayload(received, selected);
    },
  }, async (_url, options) => {
    requests += 1;
    if (!options) {
      return {
        status: 402,
        url: required.resource.url,
        headers: new Headers({ [HEADERS.PAYMENT_REQUIRED]: encodeB64Json(required) }),
      };
    }
    downstream.facilitator += 1;
    downstream.journal += 1;
    downstream.publication += 1;
    downstream.settlement += 1;
    downstream.delivery += 1;
    throw new Error('paid retry must not occur');
  }), /mismatched payload/);

  assert.equal(constructions, 1);
  assert.equal(requests, 1);
  assert.deepEqual(downstream, {
    facilitator: 0,
    journal: 0,
    publication: 0,
    settlement: 0,
    delivery: 0,
  });
  assert.deepEqual(required, originalChallenge);
});

test('unsupported ResourceInfo metadata stops before payment and downstream effects', async () => {
  const resources = [
    { url: 'http://example.test/paid', description: null },
    { url: 'http://example.test/paid', mimeType: null },
    { url: 'http://example.test/paid', description: 1 },
    { url: 'http://example.test/paid', serviceName: '' },
    { url: 'http://example.test/paid', serviceName: 'a'.repeat(33) },
    { url: 'http://example.test/paid', tags: [''] },
    { url: 'http://example.test/paid', tags: ['one', 'two', 'three', 'four', 'five', 'six'] },
    { url: 'http://example.test/paid', iconUrl: '' },
    { url: 'http://example.test/paid', iconUrl: 'icons.example/icon.png' },
    { url: 'http://example.test/paid', iconUrl: 'data:image/png,synthetic' },
    { url: 'http://example.test/paid', iconUrl: 'https://synthetic-user@icons.example/icon.png' },
  ];

  for (const resource of resources) {
    const effects = {
      requests: 0,
      signing: 0,
      sdk: 0,
      rpc: 0,
      pow: 0,
      journal: 0,
      publication: 0,
      settlement: 0,
      delivery: 0,
    };
    const required = { x402Version: 2, resource, accepts: [requirement()] };
    await assert.rejects(paidFetch(required.resource.url, {
      async createPaymentPayload() {
        effects.signing += 1;
        effects.sdk += 1;
        effects.rpc += 1;
        effects.pow += 1;
      },
    }, async (_url, options) => {
      effects.requests += 1;
      if (options) {
        effects.journal += 1;
        effects.publication += 1;
        effects.settlement += 1;
        effects.delivery += 1;
      }
      return {
        status: 402,
        url: required.resource.url,
        headers: new Headers({ [HEADERS.PAYMENT_REQUIRED]: encodeB64Json(required) }),
      };
    }));
    assert.deepEqual(effects, {
      requests: 1,
      signing: 0,
      sdk: 0,
      rpc: 0,
      pow: 0,
      journal: 0,
      publication: 0,
      settlement: 0,
      delivery: 0,
    });
  }
});

test('resource server rejects exact ResourceInfo mismatches before facilitator invocation', async () => {
  const accepted = requirement();
  let facilitatorCalls = 0;
  let deliveries = 0;
  const app = createResourceServer({
    facilitator: {
      async settle() {
        facilitatorCalls += 1;
        throw new Error('must not be reached');
      },
    },
    requirement: accepted,
    resourceHandler: async () => {
      deliveries += 1;
      throw new Error('must not be reached');
    },
  });
  const listening = await app.listen();
  const url = `${listening.url}/paid`;
  try {
    const challengeResponse = await fetch(url);
    const required = decodeB64Json(challengeResponse.headers.get(HEADERS.PAYMENT_REQUIRED));
    const client = new MockExactZenonClient();
    const original = await client.createPaymentPayload(required, accepted);
    const mismatches = [
      payload => { payload.resource.description = 'different resource'; },
      payload => { payload.resource.serviceName = 'Service'; },
      payload => { payload.resource.tags = []; },
      payload => { payload.resource.tags = ['alpha', 'beta']; },
      payload => { payload.resource.iconUrl = 'https://icons.example/icon.png'; },
    ];

    for (const mutate of mismatches) {
      const payload = structuredClone(original);
      mutate(payload);
      const response = await fetch(url, {
        headers: { [HEADERS.PAYMENT_SIGNATURE]: encodeB64Json(payload) },
      });
      assert.equal(response.status, 402);
      assert.ok(response.headers.get(HEADERS.PAYMENT_REQUIRED));
      assert.equal(response.headers.get(HEADERS.PAYMENT_RESPONSE), null);
      assert.equal(facilitatorCalls, 0);
      assert.equal(deliveries, 0);
    }
  } finally {
    await app.close();
  }
});

test('resource server detaches the accepted requirement before settlement and reuses it for delivery claim', async () => {
  const configuredRequirement = requirement();
  const expectedClaimRequirement = structuredClone(configuredRequirement);
  const honest = new MockExactZenonFacilitator();
  let settleRequirement;
  let claimRequirement;
  let claimCalls = 0;
  let handlerCalls = 0;
  const events = [];
  const facilitator = {
    async settle(paymentPayload, acceptedRequirement, required) {
      settleRequirement = acceptedRequirement;
      events.push('settle-start');
      const settlement = await honest.settle(paymentPayload, acceptedRequirement, required);
      const reordered = Object.entries(acceptedRequirement).reverse();
      for (const key of Object.keys(acceptedRequirement)) delete acceptedRequirement[key];
      Object.assign(acceptedRequirement, reordered);
      acceptedRequirement.amount = '999';
      acceptedRequirement.extra = {
        ...acceptedRequirement.extra,
        poc: false,
      };
      events.push('settle-return');
      return settlement;
    },
    async markDeliveryPending(settlement, acceptedRequirement) {
      claimCalls += 1;
      claimRequirement = acceptedRequirement;
      events.push('claim');
      assert.notStrictEqual(acceptedRequirement, settleRequirement);
      assert.deepEqual(acceptedRequirement, expectedClaimRequirement);
      return honest.markDeliveryPending(settlement);
    },
    async markDelivered(...args) {
      events.push('delivered');
      return honest.markDelivered(...args);
    },
  };
  const app = createResourceServer({
    facilitator,
    requirement: configuredRequirement,
    resourceHandler: async () => {
      handlerCalls += 1;
      events.push('handler');
      return { ok: true, source: 'detached-requirement-test' };
    },
  });
  configuredRequirement.amount = '777';
  configuredRequirement.extra.poc = false;
  const listening = await app.listen();
  try {
    const challenge = await fetch(`${listening.url}/paid`);
    const required = decodeB64Json(challenge.headers.get(HEADERS.PAYMENT_REQUIRED));
    assert.deepEqual(required.accepts[0], expectedClaimRequirement);
    const client = new MockExactZenonClient();
    const payload = await client.createPaymentPayload(required, required.accepts[0]);
    const response = await fetch(`${listening.url}/paid`, {
      headers: { [HEADERS.PAYMENT_SIGNATURE]: encodeB64Json(payload) },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, source: 'detached-requirement-test' });
    assert.equal(claimCalls, 1);
    assert.equal(handlerCalls, 1);
    assert.notStrictEqual(claimRequirement, expectedClaimRequirement);
    assert.deepEqual(claimRequirement, expectedClaimRequirement);
    assert.deepEqual(events, ['settle-start', 'settle-return', 'claim', 'handler', 'delivered']);
  } finally {
    await app.close();
  }
});

test('buyer refuses to sign for a different advertised resource URL', async () => {
  const accepted = requirement();
  const required = paymentRequired(accepted);
  required.resource.url = 'https://other.example/paid';
  let signed = false;
  const fetchImpl = async () => ({
    status: 402,
    url: 'https://expected.example/paid',
    headers: new Headers({ [HEADERS.PAYMENT_REQUIRED]: encodeB64Json(required) }),
  });
  await assert.rejects(
    paidFetch('https://expected.example/paid', { createPaymentPayload: async () => { signed = true; } }, fetchImpl),
    /does not match/,
  );
  assert.equal(signed, false);
});

test('buyer accepts an offer that leaves out the query, but not one for another query', async () => {
  for (const [advertised, outcome] of [
    ['https://expected.example/paid', /signed/], ['https://expected.example/paid?day=2', /does not match/],
  ]) {
    const required = paymentRequired(requirement());
    required.resource.url = advertised;
    const headers = new Headers({ [HEADERS.PAYMENT_REQUIRED]: encodeB64Json(required) });
    await assert.rejects(paidFetch('https://expected.example/paid?day=1', {
      createPaymentPayload: async () => { throw new Error('signed'); },
    }, async url => ({ status: 402, url, headers })), outcome);
  }
});

test('buyer rejects every non-upfront flow before payment construction or retry', async () => {
  const variants = [
    { label: 'missing', value: undefined },
    { label: 'null', value: null },
    { label: 'authorization', value: 'authorization' },
    { label: 'escrow', value: 'escrow' },
    { label: 'unknown', value: 'unknown' },
    { label: 'boolean', value: false },
    { label: 'number', value: 1 },
    { label: 'object', value: {} },
  ];

  for (const variant of variants) {
    const accepted = requirement();
    if (variant.label === 'missing') delete accepted.extra.paymentFlow;
    else accepted.extra.paymentFlow = variant.value;
    const required = paymentRequired(accepted);
    let paymentConstructions = 0;
    let requests = 0;
    const fetchImpl = async () => {
      requests += 1;
      return {
        status: 402,
        url: required.resource.url,
        headers: new Headers({ [HEADERS.PAYMENT_REQUIRED]: encodeB64Json(required) }),
      };
    };

    await assert.rejects(
      paidFetch(required.resource.url, {
        async createPaymentPayload() {
          paymentConstructions += 1;
        },
      }, fetchImpl),
      /paymentFlow/,
    );
    assert.equal(paymentConstructions, 0);
    assert.equal(requests, 1);
  }
});

test('paidFetch characterization option permits only a completely absent payment flow', async () => {
  const accepted = requirement();
  delete accepted.extra.paymentFlow;
  const required = paymentRequired(accepted);
  let falseOptionConstructions = 0;
  let falseOptionRequests = 0;
  await assert.rejects(
    paidFetch(required.resource.url, {
      async createPaymentPayload() {
        falseOptionConstructions += 1;
      },
    }, async () => {
      falseOptionRequests += 1;
      return {
        status: 402,
        url: required.resource.url,
        headers: new Headers({ [HEADERS.PAYMENT_REQUIRED]: encodeB64Json(required) }),
      };
    }, { [LEGACY_FLOW_OPTION]: false }),
    /paymentFlow/,
  );
  assert.equal(falseOptionConstructions, 0);
  assert.equal(falseOptionRequests, 1);

  const exact = new MockExactZenonClient();
  let paymentConstructions = 0;
  let requests = 0;
  const paymentClient = {
    async createPaymentPayload(...args) {
      paymentConstructions += 1;
      return exact.createPaymentPayload(...args);
    },
  };
  const fetchImpl = async (_url, options) => {
    requests += 1;
    if (requests === 1) {
      return {
        status: 402,
        url: required.resource.url,
        headers: new Headers({ [HEADERS.PAYMENT_REQUIRED]: encodeB64Json(required) }),
      };
    }
    const payload = decodeB64Json(options.headers[HEADERS.PAYMENT_SIGNATURE]);
    return {
      status: 200,
      headers: new Headers({
        [HEADERS.PAYMENT_RESPONSE]: encodeB64Json({
          success: true,
          network: accepted.network,
          transaction: payload.payload.transaction.hash,
          payer: payload.payload.transaction.address,
          state: 'MOMENTUM_INCLUDED',
        }),
      }),
    };
  };

  const result = await paidFetch(required.resource.url, paymentClient, fetchImpl, {
    [LEGACY_FLOW_OPTION]: true,
  });
  assert.equal(result.response.status, 200);
  assert.equal(Object.hasOwn(result.paymentPayload.accepted.extra, 'paymentFlow'), false);
  assert.equal(paymentConstructions, 1);
  assert.equal(requests, 2);

  for (const paymentFlow of [null, 'authorization', 'escrow', 'unknown', false, 1, {}]) {
    const invalidAccepted = requirement();
    invalidAccepted.extra.paymentFlow = paymentFlow;
    const invalidRequired = paymentRequired(invalidAccepted);
    let invalidConstructions = 0;
    let invalidRequests = 0;
    await assert.rejects(
      paidFetch(invalidRequired.resource.url, {
        async createPaymentPayload() {
          invalidConstructions += 1;
        },
      }, async () => {
        invalidRequests += 1;
        return {
          status: 402,
          url: invalidRequired.resource.url,
          headers: new Headers({ [HEADERS.PAYMENT_REQUIRED]: encodeB64Json(invalidRequired) }),
        };
      }, { [LEGACY_FLOW_OPTION]: true }),
      /paymentFlow/,
    );
    assert.equal(invalidConstructions, 0);
    assert.equal(invalidRequests, 1);
  }
});

test('paidFetch rejects malformed characterization options before any request', async () => {
  let accessorReads = 0;
  const accessorOption = {};
  Object.defineProperty(accessorOption, LEGACY_FLOW_OPTION, {
    enumerable: true,
    get() {
      accessorReads += 1;
      return true;
    },
  });
  const malformedOptions = [
    null,
    [],
    true,
    'true',
    { unexpected: true },
    { [LEGACY_FLOW_OPTION]: null },
    { [LEGACY_FLOW_OPTION]: 'true' },
    { [LEGACY_FLOW_OPTION]: true, unexpected: true },
    { [Symbol('unexpected')]: true },
    accessorOption,
  ];

  for (const options of malformedOptions) {
    let requests = 0;
    let paymentConstructions = 0;
    await assert.rejects(
      paidFetch('https://resource.example/paid', {
        async createPaymentPayload() {
          paymentConstructions += 1;
        },
      }, async () => {
        requests += 1;
      }, options),
      /paidFetch options|allowLegacyMissingPaymentFlowForCharacterization/,
    );
    assert.equal(requests, 0);
    assert.equal(paymentConstructions, 0);
  }
  assert.equal(accessorReads, 0);
});

test('built-in payment clients expose exact immutable routing capabilities', () => {
  const mock = new MockExactZenonClient();
  const live = new ExactZenonClient({ mnemonic: '', accountIndex: 0, rpcTimeoutMs: 1 });
  for (const [client, network] of [[mock, 'zenon:mock'], [live, 'zenon:testnet']]) {
    const property = Object.getOwnPropertyDescriptor(client, 'paymentCapabilities');
    assert.ok(property);
    assert.equal(Object.hasOwn(property, 'value'), true);
    assert.equal(property.enumerable, false);
    assert.equal(property.writable, false);
    assert.equal(property.configurable, false);
    assert.deepEqual(property.value, {
      version: 1,
      x402Version: 2,
      routes: [{ scheme: 'exact', network, paymentFlows: ['upfront'] }],
    });
    assert.equal(Object.isFrozen(property.value), true);
    assert.equal(Object.isFrozen(property.value.routes), true);
    assert.equal(Object.isFrozen(property.value.routes[0]), true);
    assert.equal(Object.isFrozen(property.value.routes[0].paymentFlows), true);
    assert.throws(() => { property.value.routes[0].network = 'other:test'; }, TypeError);
  }
  assert.equal(Object.keys(mock).includes('paymentCapabilities'), false);
  assert.equal(Object.keys(live).includes('paymentCapabilities'), false);
});

test('client-owned capabilities select the correct route in either offer order', async () => {
  const mockCapabilities = new MockExactZenonClient().paymentCapabilities;
  const liveCapabilities = new ExactZenonClient({ mnemonic: '', accountIndex: 0, rpcTimeoutMs: 1 })
    .paymentCapabilities;
  const mock = requirement();
  const live = liveRequirement();
  const cases = [
    { offers: [mock, live], capabilities: mockCapabilities, expected: mock },
    { offers: [mock, live], capabilities: liveCapabilities, expected: live },
    { offers: [live, mock], capabilities: mockCapabilities, expected: mock },
    { offers: [live, mock], capabilities: liveCapabilities, expected: live },
  ];

  for (const scenario of cases) {
    const required = {
      ...paymentRequired(),
      resource: {
        ...paymentRequired().resource,
        url: 'https://resource.example/paid',
      },
      accepts: structuredClone(scenario.offers),
    };
    required.extensions = {};
    const original = structuredClone(required);
    const observations = {};
    const client = recordingPaymentClient(scenario.capabilities, observations);
    const result = await completeSelection(required, client, observations);

    assert.deepEqual(result.paymentPayload.accepted, scenario.expected);
    assert.deepEqual(result.paymentRequired, original);
    assert.equal(observations.constructions, 1);
    assert.equal(observations.requests, 2);
    assert.equal(observations.retries, 1);
    assert.equal(observations.required.accepts.length, 1);
    assert.equal(Object.hasOwn(observations.required, 'extensions'), false);
    assert.deepEqual(observations.required.accepts[0], scenario.expected);
    assert.notEqual(observations.required, required);
    assert.notEqual(observations.required.resource, required.resource);
    assert.notEqual(observations.accepted, scenario.expected);
    assert.equal(
      result.paymentPayload.payload.intentDigest,
      paymentIntentDigest(required, scenario.expected),
    );
  }
});

test('nonmatching payment flows are skipped only when a later upfront offer is usable', async () => {
  const capabilities = new MockExactZenonClient().paymentCapabilities;
  const variants = [undefined, null, 'authorization', 'escrow', 'unknown', {}, 1, false];
  for (const paymentFlow of variants) {
    const alternative = requirement();
    if (paymentFlow === undefined) delete alternative.extra.paymentFlow;
    else alternative.extra.paymentFlow = paymentFlow;
    const supported = requirement();
    const observations = {};
    const client = recordingPaymentClient(capabilities, observations);
    const required = { ...paymentRequired(), accepts: [alternative, supported] };
    const result = await completeSelection(required, client, observations);
    assert.deepEqual(result.paymentPayload.accepted, supported);
    assert.equal(observations.constructions, 1);

    let singleOfferConstructions = 0;
    let singleOfferRequests = 0;
    await assert.rejects(
      paidFetch(required.resource.url, definePaymentCapabilities({
        async createPaymentPayload() {
          singleOfferConstructions += 1;
        },
      }, capabilities), async () => {
        singleOfferRequests += 1;
        return {
          status: 402,
          url: required.resource.url,
          headers: new Headers({
            [HEADERS.PAYMENT_REQUIRED]: encodeB64Json({ ...required, accepts: [alternative] }),
          }),
        };
      }),
      /paymentFlow/,
    );
    assert.equal(singleOfferConstructions, 0);
    assert.equal(singleOfferRequests, 1);
  }

  const missingFlow = { ...requirement(), amount: '99' };
  delete missingFlow.extra.paymentFlow;
  const supported = requirement();
  const observations = {};
  const client = recordingPaymentClient(capabilities, observations);
  const result = await completeSelection(
    { ...paymentRequired(), accepts: [missingFlow, supported] },
    client,
    observations,
    { [LEGACY_FLOW_OPTION]: true },
  );
  assert.deepEqual(result.paymentPayload.accepted, supported);
});

test('malformed alternatives and invalid claimed Zenon offers invalidate the challenge', async () => {
  const capabilities = new MockExactZenonClient().paymentCapabilities;
  const unsupported = {
    scheme: 'other',
    network: 'other:test',
    asset: 'asset',
    amount: '9'.repeat(78),
    payTo: 'recipient',
    maxTimeoutSeconds: 0.5,
    extra: { paymentFlow: 1 },
  };
  const malformed = [
    { ...unsupported, scheme: null },
    { ...unsupported, network: 'unscoped' },
    { ...unsupported, amount: {} },
    { ...unsupported, maxTimeoutSeconds: 0 },
    { ...unsupported, extra: [] },
  ];
  const invalidClaimed = [
    { ...requirement(), amount: '0' },
    { ...requirement(), amount: '9'.repeat(78) },
    { ...requirement(), maxTimeoutSeconds: 0.5 },
  ];

  const observations = {};
  const supported = requirement();
  const selected = await completeSelection(
    { ...paymentRequired(), accepts: [unsupported, supported] },
    recordingPaymentClient(capabilities, observations),
    observations,
  );
  assert.deepEqual(selected.paymentPayload.accepted, supported);
  assert.equal(observations.constructions, 1);

  for (const alternative of [...malformed, ...invalidClaimed]) {
    let constructions = 0;
    let requests = 0;
    const client = definePaymentCapabilities({
      async createPaymentPayload() {
        constructions += 1;
      },
    }, capabilities);
    await assert.rejects(paidFetch(paymentRequired().resource.url, client, async () => {
      requests += 1;
      return {
        status: 402,
        url: paymentRequired().resource.url,
        headers: new Headers({
          [HEADERS.PAYMENT_REQUIRED]: encodeB64Json({
            ...paymentRequired(),
            accepts: [alternative, requirement()],
          }),
        }),
      };
    }));
    assert.equal(constructions, 0);
    assert.equal(requests, 1);
  }
});

test('descriptor-less and unmatched clients fail closed without speculative work', async () => {
  const supported = requirement();
  const unsupported = liveRequirement();
  const required = { ...paymentRequired(), accepts: [unsupported, supported] };

  let ambiguousConstructions = 0;
  await assert.rejects(
    paidFetch(required.resource.url, {
      async createPaymentPayload() {
        ambiguousConstructions += 1;
      },
    }, async () => ({
      status: 402,
      url: required.resource.url,
      headers: new Headers({ [HEADERS.PAYMENT_REQUIRED]: encodeB64Json(required) }),
    })),
    /ambiguous/,
  );
  assert.equal(ambiguousConstructions, 0);

  const singleObservations = {};
  const singleClient = {
    async createPaymentPayload(requiredView, accepted) {
      return recordingPaymentClient(
        createPaymentCapabilities([{ scheme: 'exact', network: 'zenon:mock', paymentFlows: ['upfront'] }]),
        singleObservations,
      ).createPaymentPayload(requiredView, accepted);
    },
  };
  const singleResult = await completeSelection(paymentRequired(supported), singleClient, singleObservations);
  assert.deepEqual(singleResult.paymentPayload.accepted, supported);
  assert.equal(singleObservations.constructions, 1);

  let unmatchedConstructions = 0;
  const unmatchedClient = definePaymentCapabilities({
    async createPaymentPayload() {
      unmatchedConstructions += 1;
    },
  }, new MockExactZenonClient().paymentCapabilities);
  await assert.rejects(
    paidFetch(paymentRequired(unsupported).resource.url, unmatchedClient, async () => ({
      status: 402,
      url: paymentRequired(unsupported).resource.url,
      headers: new Headers({
        [HEADERS.PAYMENT_REQUIRED]: encodeB64Json(paymentRequired(unsupported)),
      }),
    })),
    /no supported upfront paymentFlow option/,
  );
  assert.equal(unmatchedConstructions, 0);
});

test('malformed capability descriptors fail before the initial request', async () => {
  const validRoute = { scheme: 'exact', network: 'zenon:mock', paymentFlows: ['upfront'] };
  const frozen = value => freezeCapabilityFixture(value);
  const malformedValues = [
    { version: 1, x402Version: 2, routes: [validRoute] },
    Object.freeze({ version: 1, x402Version: 2, routes: [validRoute] }),
    frozen({ version: 1, x402Version: 2, routes: [validRoute], unexpected: true }),
    frozen({ version: 2, x402Version: 2, routes: [validRoute] }),
    frozen({ version: 1, x402Version: 1, routes: [validRoute] }),
    frozen({ version: 1, x402Version: 2, routes: [] }),
    frozen({ version: 1, x402Version: 2, routes: [{
      ...validRoute,
      paymentFlows: [],
    }] }),
    frozen({ version: 1, x402Version: 2, routes: Array.from({ length: 17 }, (_, index) => ({
      scheme: `scheme-${index}`,
      network: `network:${index}`,
      paymentFlows: ['upfront'],
    })) }),
    frozen({ version: 1, x402Version: 2, routes: [{
      scheme: 'x'.repeat(129),
      network: 'zenon:mock',
      paymentFlows: ['upfront'],
    }] }),
    frozen({ version: 1, x402Version: 2, routes: [validRoute, { ...validRoute }] }),
    frozen({ version: 1, x402Version: 2, routes: [{
      ...validRoute,
      paymentFlows: ['upfront', 'upfront'],
    }] }),
    frozen({ version: 1, x402Version: 2, routes: [{
      ...validRoute,
      paymentFlows: ['unknown'],
    }] }),
    frozen({ version: 1, x402Version: 2, routes: [{
      ...validRoute,
      unexpected: true,
    }] }),
  ];

  const symbolRoot = { version: 1, x402Version: 2, routes: [validRoute] };
  symbolRoot[Symbol('unexpected')] = true;
  malformedValues.push(frozen(symbolRoot));

  const symbolRoute = { ...validRoute, [Symbol('unexpected')]: true };
  malformedValues.push(frozen({ version: 1, x402Version: 2, routes: [symbolRoute] }));

  const symbolRoutes = [validRoute];
  symbolRoutes[Symbol('unexpected')] = true;
  malformedValues.push(frozen({ version: 1, x402Version: 2, routes: symbolRoutes }));

  const symbolFlows = ['upfront'];
  symbolFlows[Symbol('unexpected')] = true;
  malformedValues.push(frozen({ version: 1, x402Version: 2, routes: [{
    ...validRoute,
    paymentFlows: symbolFlows,
  }] }));

  let routeAccessorReads = 0;
  const accessorRoute = {
    network: validRoute.network,
    paymentFlows: Object.freeze([...validRoute.paymentFlows]),
  };
  Object.defineProperty(accessorRoute, 'scheme', {
    get() {
      routeAccessorReads += 1;
      return validRoute.scheme;
    },
    enumerable: true,
  });
  Object.freeze(accessorRoute);
  malformedValues.push(Object.freeze({
    version: 1,
    x402Version: 2,
    routes: Object.freeze([accessorRoute]),
  }));

  let accessorReads = 0;
  const accessorClient = { async createPaymentPayload() {} };
  Object.defineProperty(accessorClient, 'paymentCapabilities', {
    get() {
      accessorReads += 1;
      return createPaymentCapabilities([validRoute]);
    },
  });
  const malformedClients = [accessorClient];
  for (const value of malformedValues) {
    malformedClients.push(definePaymentCapabilities({ async createPaymentPayload() {} }, value));
  }
  const enumerableClient = { async createPaymentPayload() {} };
  enumerableClient.paymentCapabilities = createPaymentCapabilities([validRoute]);
  malformedClients.push(enumerableClient);
  for (const propertyFlags of [{ writable: true }, { configurable: true }]) {
    const client = { async createPaymentPayload() {} };
    Object.defineProperty(client, 'paymentCapabilities', {
      value: createPaymentCapabilities([validRoute]),
      enumerable: false,
      writable: propertyFlags.writable ?? false,
      configurable: propertyFlags.configurable ?? false,
    });
    malformedClients.push(client);
  }

  for (const client of malformedClients) {
    let requests = 0;
    await assert.rejects(paidFetch('https://resource.example/paid', client, async () => {
      requests += 1;
    }), /paymentCapabilities/);
    assert.equal(requests, 0);
  }
  assert.equal(accessorReads, 0);
  assert.equal(routeAccessorReads, 0);
});

test('multi-offer wrappers must explicitly copy immutable capabilities', async () => {
  const exact = new MockExactZenonClient();
  const required = { ...paymentRequired(), accepts: [liveRequirement(), requirement()] };
  const withoutCapabilities = {
    createPaymentPayload: (...args) => exact.createPaymentPayload(...args),
  };
  await assert.rejects(
    paidFetch(required.resource.url, withoutCapabilities, async () => ({
      status: 402,
      url: required.resource.url,
      headers: new Headers({ [HEADERS.PAYMENT_REQUIRED]: encodeB64Json(required) }),
    })),
    /ambiguous/,
  );

  const observations = {};
  const withCapabilities = recordingPaymentClient(exact.paymentCapabilities, observations);
  const result = await completeSelection(required, withCapabilities, observations);
  assert.deepEqual(result.paymentPayload.accepted, requirement());
  assert.equal(observations.constructions, 1);
});

test('resource server rejects non-upfront configuration before downstream effects', () => {
  const variants = [undefined, null, 'authorization', 'escrow', 'unknown', false, 1, {}];
  for (const paymentFlow of variants) {
    const accepted = requirement();
    if (paymentFlow === undefined) delete accepted.extra.paymentFlow;
    else accepted.extra.paymentFlow = paymentFlow;
    const effects = { settle: 0, verify: 0, journal: 0, publication: 0, resource: 0 };
    const facilitator = {
      async verify() {
        effects.verify += 1;
      },
      async settle() {
        effects.settle += 1;
        effects.journal += 1;
        effects.publication += 1;
      },
    };

    assert.throws(() => createResourceServer({
      facilitator,
      requirement: accepted,
      resourceHandler: async () => { effects.resource += 1; },
    }), /paymentFlow/);
    assert.deepEqual(effects, { settle: 0, verify: 0, journal: 0, publication: 0, resource: 0 });
  }
});

test('resource server rejects a submitted requirement without upfront before settlement', async () => {
  const accepted = requirement();
  const required = paymentRequired(accepted);
  const payload = await new MockExactZenonClient().createPaymentPayload(required, accepted);
  delete payload.accepted.extra.paymentFlow;
  let settleCalls = 0;
  let deliveries = 0;
  const app = createResourceServer({
    facilitator: {
      async settle() {
        settleCalls += 1;
      },
    },
    requirement: accepted,
    resourceHandler: async () => { deliveries += 1; },
  });
  const listening = await app.listen();
  try {
    const response = await fetch(`${listening.url}/paid`, {
      headers: { [HEADERS.PAYMENT_SIGNATURE]: encodeB64Json(payload) },
    });
    assert.equal(response.status, 402);
    assert.equal((await response.json()).error, 'invalid_payment_header');
    assert.equal(settleCalls, 0);
    assert.equal(deliveries, 0);
  } finally {
    await app.close();
  }
});

function structurallyValidBlockJson() {
  return {
    version: 1,
    chainIdentifier: 7,
    blockType: 2,
    hash: '1'.repeat(64),
    previousHash: '2'.repeat(64),
    height: 2,
    momentumAcknowledged: { hash: '3'.repeat(64), height: 10 },
    address: 'z1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqsggv2f',
    toAddress: 'z1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqsggv2f',
    amount: '1',
    tokenStandard: 'zts1qqqqqqqqqqqqtq587y',
    fromBlockHash: '0'.repeat(64),
    data: Buffer.alloc(32).toString('base64'),
    fusedPlasma: 0,
    difficulty: 0,
    nonce: '0'.repeat(16),
    publicKey: Buffer.alloc(32, 1).toString('base64'),
    signature: Buffer.alloc(64, 2).toString('base64'),
  };
}

test('account-block wire validation rejects malformed signed fields', () => {
  assert.doesNotThrow(() => validateAccountBlockJson(structurallyValidBlockJson()));
  const mutations = [
    json => { json.version = 2; },
    json => { json.chainIdentifier = 0; },
    json => { json.blockType = '2'; },
    json => { json.previousHash = 'bad'; },
    json => { json.height = 0; },
    json => { json.momentumAcknowledged.height = -1; },
    json => { json.address = ''; },
    json => { json.toAddress = ''; },
    json => { json.amount = '-1'; },
    json => { json.amount = (1n << 255n).toString(); },
    json => { json.tokenStandard = ''; },
    json => { json.data = Buffer.alloc(33).toString('base64'); },
    json => { json.difficulty = -1; },
    json => { json.nonce = 'xyz'; },
    json => { json.publicKey = Buffer.alloc(31).toString('base64'); },
    json => { json.signature = Buffer.alloc(63).toString('base64'); },
    json => { json.unexpected = true; },
    json => { json.momentumAcknowledged.unexpected = true; },
  ];
  for (const mutate of mutations) {
    const json = structuredClone(structurallyValidBlockJson());
    mutate(json);
    assert.throws(() => validateAccountBlockJson(json));
  }
});

function readyNode(overrides = {}) {
  return {
    stats: {
      networkInfo: async () => ({
        numPeers: 1,
        self: { publicKey: 'test-public-key', ip: 'test-peer-address' },
        peers: [],
      }),
      syncInfo: async () => ({ state: 2, currentHeight: 20, targetHeight: 20 }),
    },
    ledger: {
      getFrontierMomentum: async () => ({ chainIdentifier: 7, height: 20 }),
    },
    ...overrides,
  };
}

const SYNTHETIC_LIVE_PROFILE = Object.freeze({
  version: 1,
  chainIdentifier: '7',
  genesisMomentumHash: '7'.repeat(64),
});

test('node readiness discovers chain ID but requires exact authenticated chain profile', async () => {
  const fakeSdk = { SyncState: { SyncDone: 2 } };
  const ready = await assertZenonNodeReady(
    readyNode(),
    fakeSdk,
    async () => SYNTHETIC_LIVE_PROFILE,
    SYNTHETIC_LIVE_PROFILE,
  );
  assert.equal(ready.chainId, 7);
  await assert.rejects(
    assertZenonNodeReady(readyNode(), fakeSdk, undefined, SYNTHETIC_LIVE_PROFILE),
    { code: 'node_network_identity_unavailable' },
  );
  await assert.rejects(
    assertZenonNodeReady(
      readyNode(),
      fakeSdk,
      async () => ({ ...SYNTHETIC_LIVE_PROFILE, genesisMomentumHash: '8'.repeat(64) }),
      SYNTHETIC_LIVE_PROFILE,
    ),
    { code: 'connected_node_chain_profile_mismatch' },
  );
});

test('node readiness fails closed for sync, RPC, and malformed responses', async () => {
  const fakeSdk = { SyncState: { SyncDone: 2 } };
  const auth = async () => SYNTHETIC_LIVE_PROFILE;
  await assert.rejects(assertZenonNodeReady(readyNode({
    stats: {
      networkInfo: async () => ({
        numPeers: 1,
        self: { publicKey: 'test-public-key', ip: 'test-peer-address' },
        peers: [],
      }),
      syncInfo: async () => ({ state: 1, currentHeight: 19, targetHeight: 20 }),
    },
  }), fakeSdk, auth, SYNTHETIC_LIVE_PROFILE), { code: 'node_not_synchronized' });
  await assert.rejects(assertZenonNodeReady(readyNode({
    stats: { networkInfo: async () => { throw new Error('offline'); }, syncInfo: async () => ({ state: 2, currentHeight: 20, targetHeight: 20 }) },
  }), fakeSdk, auth, SYNTHETIC_LIVE_PROFILE), { code: 'node_health_unavailable' });
  await assert.rejects(assertZenonNodeReady(readyNode({
    ledger: { getFrontierMomentum: async () => ({ chainIdentifier: '7', height: 20 }) },
  }), fakeSdk, auth, SYNTHETIC_LIVE_PROFILE), { code: 'malformed_frontier_momentum' });
  await assert.rejects(assertZenonNodeReady(readyNode({
    stats: {
      networkInfo: async () => ({ numPeers: 1, self: 'not-a-peer', peers: [] }),
      syncInfo: async () => ({ state: 2, currentHeight: 20, targetHeight: 20 }),
    },
  }), fakeSdk, auth, SYNTHETIC_LIVE_PROFILE), { code: 'malformed_node_network_info' });
  await assert.rejects(assertZenonNodeReady(readyNode({
    stats: {
      networkInfo: async () => ({
        numPeers: 1,
        self: { publicKey: 'test-public-key', ip: 'test-peer-address' },
        peers: [null],
      }),
      syncInfo: async () => ({ state: 2, currentHeight: 20, targetHeight: 20 }),
    },
  }), fakeSdk, auth, SYNTHETIC_LIVE_PROFILE), { code: 'malformed_node_network_info' });
  await assert.rejects(assertZenonNodeReady(readyNode({
    stats: {
      networkInfo: async () => ({ numPeers: 1, self: {}, peers: [] }),
      syncInfo: async () => ({ state: 2, currentHeight: 20, targetHeight: 20 }),
    },
  }), fakeSdk, auth, SYNTHETIC_LIVE_PROFILE), { code: 'malformed_node_network_info' });
  await assert.rejects(assertZenonNodeReady(readyNode({
    stats: {
      networkInfo: async () => ({
        numPeers: 0,
        self: { publicKey: 'test-public-key', ip: 'test-peer-address' },
        peers: [],
      }),
      syncInfo: async () => ({ state: 2, currentHeight: 20, targetHeight: 20 }),
    },
  }), fakeSdk, auth, SYNTHETIC_LIVE_PROFILE), { code: 'malformed_node_network_info' });
});

test('asset validation accepts native assets and requires non-native metadata', async () => {
  let lookups = 0;
  const zenon = { embedded: { token: { getByZts: async tokenStandard => {
    lookups += 1;
    return { tokenStandard };
  } } } };
  await assertAssetExists(zenon, sdk, sdk.ZNN_ZTS);
  assert.equal(lookups, 0);
  const custom = { toString: () => 'zts-custom-test-value' };
  await assertAssetExists(zenon, sdk, custom);
  assert.equal(lookups, 1);
  await assert.rejects(assertAssetExists({ embedded: { token: { getByZts: async () => null } } }, sdk, custom), { code: 'asset_not_found' });
  await assert.rejects(assertAssetExists({ embedded: { token: { getByZts: async () => { throw new Error('offline'); } } } }, sdk, custom), { code: 'asset_lookup_failed' });
});

test('publication is idempotent and reconciles ambiguous publish results', async () => {
  let publishes = 0;
  const existing = { confirmationDetail: undefined };
  const alreadyKnown = await ensurePublished({
    lookup: async () => existing,
    publish: async () => { publishes += 1; },
  });
  assert.equal(alreadyKnown.state, EVIDENCE_STATES.SUBMISSION_ACKNOWLEDGED);
  assert.equal(publishes, 0);

  let lookups = 0;
  const recovered = await ensurePublished({
    lookup: async () => (++lookups === 1 ? null : existing),
    publish: async () => { publishes += 1; throw new Error('response lost'); },
  });
  assert.equal(recovered.state, EVIDENCE_STATES.SUBMISSION_ACKNOWLEDGED);

  const ambiguous = await ensurePublished({
    lookup: async () => null,
    publish: async () => { throw new Error('unknown'); },
  });
  assert.equal(ambiguous.state, EVIDENCE_STATES.SUBMISSION_OUTCOME_UNKNOWN);
});

test('publication outcomes ignore inherited then assimilation', { concurrency: false }, async () => {
  const getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
  const defineProperty = Object.defineProperty;
  const hasOwn = Object.hasOwn;
  const ownKeys = Reflect.ownKeys;
  const previousThen = getOwnPropertyDescriptor(Object.prototype, 'then');
  const controlledRejection = Symbol('controlled publication outcome rejection');
  const known = { confirmationDetail: undefined };
  const included = { confirmationDetail: {} };
  const recoveredPublicationError = new Error('publication response unavailable');
  const ambiguousPublicationError = new Error('publication result unknown');
  const counters = {
    known: { lookup: 0, publish: 0 },
    successful: { lookup: 0, publish: 0 },
    recovered: { lookup: 0, publish: 0 },
    ambiguous: { lookup: 0, publish: 0 },
  };
  let publicationOutcomeObservations = 0;
  let outcomes;

  try {
    defineProperty(Object.prototype, 'then', {
      configurable: true,
      get() {
        if ((typeof this !== 'object' && typeof this !== 'function') || this === null) {
          return undefined;
        }
        const keys = ownKeys(this);
        const stateDescriptor = getOwnPropertyDescriptor(this, 'state');
        const observedDescriptor = getOwnPropertyDescriptor(this, 'observed');
        const publicationErrorDescriptor = getOwnPropertyDescriptor(this, 'publicationError');
        const isEnumerableData = descriptor => descriptor !== undefined &&
          hasOwn(descriptor, 'value') &&
          descriptor.enumerable === true &&
          descriptor.writable === true &&
          descriptor.configurable === true;
        const isPublicationOutcome =
          (keys.length === 2 || keys.length === 3) &&
          keys[0] === 'state' && keys[1] === 'observed' &&
          (keys.length === 2 || keys[2] === 'publicationError') &&
          isEnumerableData(stateDescriptor) &&
          isEnumerableData(observedDescriptor) &&
          (keys.length === 2 || isEnumerableData(publicationErrorDescriptor));
        if (!isPublicationOutcome) return undefined;
        publicationOutcomeObservations += 1;
        return (_resolve, reject) => reject(controlledRejection);
      },
    });

    const capture = promise => promise.then(
      value => ({ status: 'fulfilled', value }),
      error => ({ status: 'rejected', controlled: error === controlledRejection }),
    );
    outcomes = await Promise.all([
      capture(ensurePublished({
        observed: known,
        lookup: async () => { counters.known.lookup += 1; return null; },
        publish: async () => { counters.known.publish += 1; },
      })),
      capture(ensurePublished({
        lookup: async () => { counters.successful.lookup += 1; return null; },
        publish: async () => { counters.successful.publish += 1; },
      })),
      capture(ensurePublished({
        lookup: async () => {
          counters.recovered.lookup += 1;
          return counters.recovered.lookup === 1 ? null : included;
        },
        publish: async () => {
          counters.recovered.publish += 1;
          throw recoveredPublicationError;
        },
      })),
      capture(ensurePublished({
        lookup: async () => { counters.ambiguous.lookup += 1; return null; },
        publish: async () => {
          counters.ambiguous.publish += 1;
          throw ambiguousPublicationError;
        },
      })),
    ]);
  } finally {
    if (previousThen) defineProperty(Object.prototype, 'then', previousThen);
    else delete Object.prototype.then;
  }

  assert.deepEqual(
    getOwnPropertyDescriptor(Object.prototype, 'then'),
    previousThen,
    'inherited then descriptor is restored exactly',
  );
  assert.deepEqual(counters, {
    known: { lookup: 0, publish: 0 },
    successful: { lookup: 1, publish: 1 },
    recovered: { lookup: 2, publish: 1 },
    ambiguous: { lookup: 2, publish: 1 },
  });

  const baselineFailure = outcomes.every(outcome =>
    outcome.status === 'rejected' && outcome.controlled === true) &&
    publicationOutcomeObservations === outcomes.length;
  const protectedFulfillment = outcomes.every(outcome => outcome.status === 'fulfilled') &&
    publicationOutcomeObservations === 0;
  assert.equal(
    protectedFulfillment,
    true,
    baselineFailure
      ? 'publication outcome inherited-then assimilation reproduced'
      : 'publication outcomes did not match the protected boundary',
  );

  const expected = [
    {
      keys: ['state', 'observed'],
      state: EVIDENCE_STATES.SUBMISSION_ACKNOWLEDGED,
      observed: known,
    },
    {
      keys: ['state', 'observed'],
      state: EVIDENCE_STATES.SUBMISSION_ACKNOWLEDGED,
      observed: null,
    },
    {
      keys: ['state', 'observed'],
      state: EVIDENCE_STATES.MOMENTUM_INCLUDED,
      observed: included,
    },
    {
      keys: ['state', 'observed', 'publicationError'],
      state: EVIDENCE_STATES.SUBMISSION_OUTCOME_UNKNOWN,
      observed: null,
      publicationError: ambiguousPublicationError,
    },
  ];
  for (const [index, expectation] of expected.entries()) {
    const result = outcomes[index].value;
    assert.deepEqual(Object.keys(result), expectation.keys);
    assert.equal(result.state, expectation.state);
    assert.strictEqual(result.observed, expectation.observed);
    if (hasOwn(expectation, 'publicationError')) {
      assert.strictEqual(result.publicationError, expectation.publicationError);
    }
    const descriptor = getOwnPropertyDescriptor(result, 'then');
    assert.equal(descriptor?.value, undefined);
    assert.equal(descriptor?.enumerable, false);
    assert.equal(descriptor?.writable, false);
    assert.equal(descriptor?.configurable, false);
  }
});

test('a synchronous pre-publication failure is not classified as an uncertain submission', async () => {
  const error = new Error('local publication setup failed');
  await assert.rejects(
    ensurePublished({
      lookup: async () => null,
      publish: () => { throw error; },
    }),
    candidate => candidate === error,
  );
});

test('Momentum inclusion waiting rejects noncanonical or unbounded timeouts', async () => {
  const options = {
    lookup: async () => null,
    initialObserved: null,
    wake: { wait: async () => {}, close() {} },
  };
  for (const timeoutSeconds of [undefined, 0, -1, '1', Number.NaN, 301, Number.MAX_SAFE_INTEGER]) {
    await assert.rejects(
      waitForMomentumInclusion({ ...options, timeoutSeconds }),
      { code: 'invalid_confirmation_timeout' },
    );
  }
});

test('per-payer queue serializes one payer and allows independent payers', async () => {
  const queue = new PerPayerQueue();
  let sameActive = 0;
  let samePeak = 0;
  const samePayer = () => queue.run('payer-a', async () => {
    sameActive += 1;
    samePeak = Math.max(samePeak, sameActive);
    await delay(15);
    sameActive -= 1;
  });
  await Promise.all([samePayer(), samePayer()]);
  assert.equal(samePeak, 1);

  let totalActive = 0;
  let totalPeak = 0;
  const operation = key => queue.run(key, async () => {
    totalActive += 1;
    totalPeak = Math.max(totalPeak, totalActive);
    await delay(15);
    totalActive -= 1;
  });
  await Promise.all([operation('payer-a'), operation('payer-b')]);
  assert.equal(totalPeak, 2);
  await assert.rejects(queue.run('payer-c', async () => { throw new Error('expected'); }));
  await assert.doesNotReject(queue.run('payer-c', async () => {}));
});

test('unconfirmed inspection is bounded, paginated, and fail-closed', async () => {
  const transactionHash = '1'.repeat(64);
  const block = { hash: { toString: () => transactionHash } };
  const requestedPages = [];
  await assert.rejects(assertNoConflictingUnconfirmedBlocks({
    ledger: {
      getUnconfirmedBlocksByAddress: async (_address, page) => {
        requestedPages.push(page);
        return { count: 51, list: Array.from({ length: page === 0 ? 50 : 1 }, () => block) };
      },
    },
    address: {},
    transactionHash,
  }), { code: 'malformed_unconfirmed_blocks' });
  assert.deepEqual(requestedPages, [0, 1]);

  await assert.rejects(assertNoConflictingUnconfirmedBlocks({
    ledger: { getUnconfirmedBlocksByAddress: async () => ({ count: '1', list: [] }) },
    address: {},
    transactionHash,
  }), { code: 'malformed_unconfirmed_blocks' });
  await assert.rejects(assertNoConflictingUnconfirmedBlocks({
    ledger: { getUnconfirmedBlocksByAddress: async () => ({ count: 201, list: [] }) },
    address: {},
    transactionHash,
  }), { code: 'too_many_unconfirmed_blocks' });
  await assert.rejects(assertNoConflictingUnconfirmedBlocks({
    ledger: { getUnconfirmedBlocksByAddress: async () => { throw new Error('unavailable'); } },
    address: {},
    transactionHash,
  }), { code: 'unconfirmed_lookup_failed' });
  await assert.rejects(assertNoConflictingUnconfirmedBlocks({
    ledger: {
      getUnconfirmedBlocksByAddress: async () => {
        const error = new Error('transport unavailable');
        error.code = 'NETWORK_ERROR';
        throw error;
      },
    },
    address: {},
    transactionHash,
  }), { code: 'unconfirmed_lookup_failed' });
  await assert.rejects(assertNoConflictingUnconfirmedBlocks({
    ledger: {
      getUnconfirmedBlocksByAddress: async (_address, page) => {
        if (page === 1) throw new Error('later page unavailable');
        return {
          count: 51,
          list: Array.from({ length: 50 }, (_value, index) => ({
            hash: { toString: () => index.toString(16).padStart(64, '0') },
          })),
        };
      },
    },
    address: {},
    transactionHash,
  }), { code: 'unconfirmed_lookup_failed' });

  let emptySnapshotReads = 0;
  await assert.rejects(assertNoConflictingUnconfirmedBlocks({
    ledger: {
      getUnconfirmedBlocksByAddress: async () => {
        emptySnapshotReads += 1;
        return emptySnapshotReads === 1 ? { count: 0, list: [] } : { count: 1, list: [block] };
      },
    },
    address: {},
    transactionHash,
  }), { code: 'unconfirmed_snapshot_changed' });
});

test('verify and direct settle share offline rejection of a non-testnet live label', async () => {
  const priorAck = process.env.ZENON_LIVE_ACK;
  const priorNetwork = process.env.ZENON_NETWORK_ID;
  process.env.ZENON_LIVE_ACK = 'I_UNDERSTAND_TESTNET_ONLY';
  process.env.ZENON_NETWORK_ID = '3';
  try {
    const wrong = { ...requirement(), network: 'zenon:mainnet' };
    const required = paymentRequired(wrong);
    const payload = {
      x402Version: 2,
      resource: structuredClone(required.resource),
      accepted: structuredClone(wrong),
      payload: {
        transaction: structurallyValidBlockJson(),
        intentDigest: '0'.repeat(64),
      },
    };
    const facilitator = new ExactZenonFacilitator();
    const verification = await facilitator.verify(payload, wrong, required);
    assert.equal(verification.isValid, false);
    assert.equal(verification.invalidReason, 'malformed_payment');
    const result = await facilitator.settle(payload, wrong, required);
    assert.equal(result.success, false);
    assert.equal(result.state, 'VALIDATION_FAILED');
    assert.equal(result.errorReason, 'malformed_payment');
  } finally {
    if (priorAck === undefined) delete process.env.ZENON_LIVE_ACK;
    else process.env.ZENON_LIVE_ACK = priorAck;
    if (priorNetwork === undefined) delete process.env.ZENON_NETWORK_ID;
    else process.env.ZENON_NETWORK_ID = priorNetwork;
  }
});

test('local hash reconstruction matches SDK prepareBlock output', async () => {
  const originalChainId = sdk.Zenon.getChainIdentifier();
  sdk.Zenon.setChainID(7);
  const zenon = sdk.Zenon.getInstance();
  const originalLedger = zenon.ledger;
  const originalEmbedded = zenon.embedded;
  const buyerKey = sdk.KeyPair.fromPrivateKey(Buffer.alloc(32, 7));
  const sellerKey = sdk.KeyPair.fromPrivateKey(Buffer.alloc(32, 8));
  try {
    zenon.ledger = {
      getFrontierAccountBlock: async () => null,
      getFrontierMomentum: async () => ({ hash: sdk.Hash.digest(Buffer.from('momentum')), height: 1 }),
    };
    zenon.embedded = { plasma: { getRequiredPoWForAccountBlock: async () => ({ requiredDifficulty: 0, basePlasma: 0 }) } };
    const block = sdk.AccountBlockTemplate.send(sellerKey.getAddress(), sdk.ZNN_ZTS, 1n);
    block.data = Buffer.from(paymentIntentDigest(paymentRequired(), requirement()), 'hex');
    const prepared = await zenon.prepareBlock(block, buyerKey);
    assert.equal(computeBlockHash(prepared, sdk).toString(), prepared.hash.toString());
    assert.equal(ed.verify(prepared.signature, prepared.hash.getBytes(), prepared.publicKey, { zip215: false }), true);
  } finally {
    buyerKey.clear();
    sellerKey.clear();
    zenon.ledger = originalLedger;
    zenon.embedded = originalEmbedded;
    sdk.Zenon.setChainID(originalChainId);
  }
});

test('local hash reconstruction matches varied SDK-generated fields', async () => {
  const originalChainId = sdk.Zenon.getChainIdentifier();
  const originalPowProvider = sdk.Zenon.getPowProvider();
  const zenon = sdk.Zenon.getInstance();
  const originalLedger = zenon.ledger;
  const originalEmbedded = zenon.embedded;
  const buyerKey = sdk.KeyPair.fromPrivateKey(Buffer.alloc(32, 27));
  const sellerKey = sdk.KeyPair.fromPrivateKey(Buffer.alloc(32, 28));
  try {
    sdk.Zenon.setChainID(987654);
    sdk.Zenon.setPowProvider(async () => '0102030405060708');
    zenon.ledger = {
      getFrontierAccountBlock: async () => ({ height: 41, hash: sdk.Hash.digest(Buffer.from('previous-frontier')) }),
      getFrontierMomentum: async () => ({ hash: sdk.Hash.digest(Buffer.from('later-momentum')), height: 73 }),
    };
    zenon.embedded = {
      plasma: { getRequiredPoWForAccountBlock: async () => ({ requiredDifficulty: 17, availablePlasma: 123456 }) },
    };
    const amount = MAX_ZENON_AMOUNT;
    const block = sdk.AccountBlockTemplate.send(sellerKey.getAddress(), sdk.QSR_ZTS, amount);
    block.version = 9;
    block.fromBlockHash = sdk.Hash.digest(Buffer.from('non-zero-source'));
    block.data = Buffer.from('varied transaction data');
    const prepared = await zenon.prepareBlock(block, buyerKey);
    assert.equal(prepared.chainIdentifier, 987654);
    assert.equal(prepared.height, 42);
    assert.equal(prepared.fusedPlasma, 123456);
    assert.equal(prepared.difficulty, 17);
    assert.equal(prepared.nonce, '0102030405060708');
    assert.equal(computeBlockHash(prepared, sdk).toString(), prepared.hash.toString());
  } finally {
    buyerKey.clear();
    sellerKey.clear();
    zenon.ledger = originalLedger;
    zenon.embedded = originalEmbedded;
    sdk.Zenon.setChainID(originalChainId);
    if (originalPowProvider) sdk.Zenon.setPowProvider(originalPowProvider);
    else sdk.Zenon.clearPowProvider();
  }
});

async function preparedZenonFixture({ recipient } = {}) {
  const originalChainId = sdk.Zenon.getChainIdentifier();
  sdk.Zenon.setChainID(7);
  const zenonInstance = sdk.Zenon.getInstance();
  const originalLedger = zenonInstance.ledger;
  const originalEmbedded = zenonInstance.embedded;
  const buyerKey = sdk.KeyPair.fromPrivateKey(Buffer.alloc(32, 17));
  const sellerKey = sdk.KeyPair.fromPrivateKey(Buffer.alloc(32, 18));
  try {
    zenonInstance.ledger = {
      getFrontierAccountBlock: async () => null,
      getFrontierMomentum: async () => ({ hash: sdk.Hash.digest(Buffer.from('fixture-momentum')), height: 1 }),
    };
    zenonInstance.embedded = { plasma: { getRequiredPoWForAccountBlock: async () => ({ requiredDifficulty: 0, basePlasma: 0 }) } };
    const payTo = recipient ?? sellerKey.getAddress();
    const accepted = {
      scheme: 'exact',
      network: 'zenon:testnet',
      asset: sdk.ZNN_ZTS.toString(),
      amount: '1',
      payTo: payTo.toString(),
      maxTimeoutSeconds: 30,
      extra: {
        paymentFlow: 'upfront',
        poc: true,
        settlement: 'account-block',
        zenonChain: { ...SYNTHETIC_LIVE_PROFILE },
      },
    };
    const required = paymentRequired(accepted);
    required.resource.url = 'https://example.test/paid';
    const block = sdk.AccountBlockTemplate.send(payTo, sdk.ZNN_ZTS, 1n);
    const intentDigest = paymentIntentDigest(required, accepted);
    block.data = Buffer.from(intentDigest, 'hex');
    const prepared = await zenonInstance.prepareBlock(block, buyerKey);
    return { accepted, required, intentDigest, json: prepared.toJson() };
  } finally {
    buyerKey.clear();
    sellerKey.clear();
    zenonInstance.ledger = originalLedger;
    zenonInstance.embedded = originalEmbedded;
    sdk.Zenon.setChainID(originalChainId);
  }
}

test('Zenon dependency and preflight fulfillment records resist inherited assimilation', async () => {
  const fixture = await preparedZenonFixture();
  const makePayload = () => ({
    x402Version: 2,
    resource: structuredClone(fixture.required.resource),
    accepted: structuredClone(fixture.accepted),
    payload: {
      transaction: structuredClone(fixture.json),
      intentDigest: fixture.intentDigest,
    },
  });
  const isolated = await import(
    `../src/zenon-payment.js?result-assimilation-${Date.now()}-${Math.random()}`
  );
  const inheritedKeys = ['then', 'get', 'set', 'sdk', 'ed', 'authorizationKey'];
  const safeGetPrototypeOf = Reflect.getPrototypeOf;
  const safeGetOwnPropertyDescriptor = Reflect.getOwnPropertyDescriptor;
  const safeOwnKeys = Reflect.ownKeys;
  const safeHasOwn = Object.hasOwn;
  const safeIsProxy = utilTypes.isProxy;
  const ordinaryPrototype = Object.prototype;
  const hasExactOldFulfillmentShape = (value, expectedKeys) => {
    try {
      if (value === null || typeof value !== 'object'
        || safeIsProxy(value)
        || safeGetPrototypeOf(value) !== ordinaryPrototype) return false;
      const keys = safeOwnKeys(value);
      if (keys.length !== expectedKeys.length) return false;
      for (let index = 0; index < expectedKeys.length; index += 1) {
        if (keys[index] !== expectedKeys[index]) return false;
        const descriptor = safeGetOwnPropertyDescriptor(value, keys[index]);
        if (descriptor?.enumerable !== true || !safeHasOwn(descriptor, 'value')) return false;
      }
      return true;
    } catch {
      return false;
    }
  };
  let proxyTrapCalls = 0;
  const hostileProxy = new Proxy({ sdk: null, ed: null }, {
    get() { proxyTrapCalls += 1; throw new Error('proxy_get_trap'); },
    getOwnPropertyDescriptor() {
      proxyTrapCalls += 1;
      throw new Error('proxy_descriptor_trap');
    },
    getPrototypeOf() { proxyTrapCalls += 1; throw new Error('proxy_prototype_trap'); },
    ownKeys() { proxyTrapCalls += 1; throw new Error('proxy_keys_trap'); },
  });
  assert.equal(hasExactOldFulfillmentShape(hostileProxy, DEPENDENCY_RESULT_KEYS), false);
  assert.equal(proxyTrapCalls, 0);
  const originals = new Map(inheritedKeys.map(key => [
    key,
    Object.getOwnPropertyDescriptor(Object.prototype, key),
  ]));
  let matchingThenGetterCalls = 0;
  let unrelatedThenGetterCalls = 0;
  let otherGetterCalls = 0;
  let setterCalls = 0;
  const unhandled = [];
  const onUnhandled = value => unhandled.push(value);
  const settleWithOwnedWatchdog = async operation => {
    let cancelDeadline;
    let timer;
    const deadline = new Promise((resolve, reject) => {
      cancelDeadline = resolve;
      timer = setTimeout(() => reject(new Error('result_assimilation_timeout')), 2_000);
    });
    const handledDeadline = deadline.catch(() => undefined);
    try {
      return await Promise.race([operation(), deadline]);
    } finally {
      clearTimeout(timer);
      cancelDeadline();
      await handledDeadline;
    }
  };
  process.on('unhandledRejection', onUnhandled);
  let cold;
  let warm;
  try {
    for (const key of inheritedKeys) {
      Object.defineProperty(Object.prototype, key, {
        configurable: true,
        get() {
          if (key === 'then') {
            if (hasExactOldFulfillmentShape(this, DEPENDENCY_RESULT_KEYS)
              || hasExactOldFulfillmentShape(this, PREFLIGHT_RESULT_KEYS)) {
              matchingThenGetterCalls += 1;
            } else {
              unrelatedThenGetterCalls += 1;
            }
          } else {
            otherGetterCalls += 1;
          }
          return undefined;
        },
        set() { setterCalls += 1; },
      });
    }
    cold = await settleWithOwnedWatchdog(() => isolated.preflightZenonPayment(
      makePayload(),
      fixture.accepted,
      fixture.required,
    ));
    warm = await settleWithOwnedWatchdog(() => isolated.preflightZenonPayment(
      makePayload(),
      fixture.accepted,
      fixture.required,
    ));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(unhandled, []);
  } finally {
    for (const [key, original] of originals) {
      if (original === undefined) delete Object.prototype[key];
      else Object.defineProperty(Object.prototype, key, original);
    }
    process.off('unhandledRejection', onUnhandled);
  }

  assert.equal(matchingThenGetterCalls, 0);
  assert.equal(otherGetterCalls, 0);
  assert.equal(setterCalls, 0);
  assert.equal(Number.isSafeInteger(unrelatedThenGetterCalls), true);
  for (const result of [cold, warm]) {
    assertExactFrozenNullPrototypeRecord(result, PREFLIGHT_RESULT_KEYS);
    assert.equal(result.transactionHash, fixture.json.hash);
    assert.equal(Object.isFrozen(result.block), false);
    assert.equal(Object.isFrozen(result.chainProfile), false);
    assert.equal(Object.isFrozen(result.resourceIdentity), false);
    assert.equal(Object.isFrozen(result.signedAccountBlock), false);
    assert.equal(Object.isFrozen(result.requirements), false);
    const spread = { ...result };
    assert.deepEqual(Reflect.ownKeys(spread), PREFLIGHT_RESULT_KEYS);
    for (const key of PREFLIGHT_RESULT_KEYS) assert.strictEqual(spread[key], result[key]);
    const projection = {
      authorizationKey: result.authorizationKey,
      transactionHash: result.transactionHash,
      chainProfile: result.chainProfile,
      intentDigest: result.intentDigest,
      resourceIdentity: result.resourceIdentity,
      resourceDigest: result.resourceDigest,
      payer: result.payer,
      signedAccountBlock: result.signedAccountBlock,
      requirements: result.requirements,
    };
    assert.equal(JSON.stringify(projection), JSON.stringify({ ...projection }));
    assert.equal(canonicalJson(projection), canonicalJson({ ...projection }));
  }
});

test('offline preflight rejects signed-block semantic and cryptographic tampering', async () => {
  const fixture = await preparedZenonFixture();
  const makePayload = () => ({
    x402Version: 2,
    resource: fixture.required.resource,
    accepted: fixture.accepted,
    payload: { transaction: structuredClone(fixture.json), intentDigest: fixture.intentDigest },
  });
  const good = await preflightZenonPayment(makePayload(), fixture.accepted, fixture.required);
  assert.equal(good.transactionHash, fixture.json.hash);

  const mutations = [
    payload => { payload.payload.transaction.chainIdentifier = 8; },
    payload => { payload.payload.transaction.blockType = sdk.BlockTypeEnum.UserReceive; },
    payload => { payload.payload.transaction.previousHash = '1'.repeat(64); },
    payload => { payload.payload.transaction.height = 2; },
    payload => { payload.payload.transaction.hash = '1'.repeat(64); },
    payload => { payload.payload.transaction.signature = Buffer.alloc(64).toString('base64'); },
    payload => { payload.payload.transaction.publicKey = Buffer.alloc(32, 3).toString('base64'); },
    payload => { payload.payload.transaction.address = fixture.accepted.payTo; },
    payload => { payload.payload.transaction.tokenStandard = sdk.QSR_ZTS.toString(); },
  ];
  for (const mutate of mutations) {
    const payload = makePayload();
    mutate(payload);
    await assert.rejects(preflightZenonPayment(payload, fixture.accepted, fixture.required));
  }
});

test('RPC observations must match the exact preflighted signed block', async () => {
  const fixture = await preparedZenonFixture();
  const payload = {
    x402Version: 2,
    resource: fixture.required.resource,
    accepted: fixture.accepted,
    payload: { transaction: structuredClone(fixture.json), intentDigest: fixture.intentDigest },
  };
  const preflight = await preflightZenonPayment(payload, fixture.accepted, fixture.required);
  const observation = () => {
    const block = sdk.AccountBlockTemplate.fromJson(fixture.json);
    block.publicKey = Buffer.from(fixture.json.publicKey, 'base64');
    block.signature = Buffer.from(fixture.json.signature, 'base64');
    return block;
  };

  assert.equal(validateObservedAccountBlock(observation(), preflight, sdk).hash.toString(), fixture.json.hash);
  const sdkParsedObservation = sdk.AccountBlock.fromJson(fixture.json);
  assert.equal(
    validateObservedAccountBlock(sdkParsedObservation, preflight, sdk).hash.toString(),
    fixture.json.hash,
  );

  const wrongHash = observation();
  wrongHash.hash = sdk.Hash.digest(Buffer.from('wrong-observed-hash'));
  assert.throws(
    () => validateObservedAccountBlock(wrongHash, preflight, sdk),
    { code: 'observed_transaction_mismatch' },
  );

  const alteredAmount = observation();
  alteredAmount.amount += 1n;
  assert.throws(
    () => validateObservedAccountBlock(alteredAmount, preflight, sdk),
    { code: 'observed_transaction_mismatch' },
  );

  const malformedConfirmation = observation();
  malformedConfirmation.confirmationDetail = {
    numConfirmations: 0,
    momentumHeight: 1,
    momentumHash: sdk.Hash.digest(Buffer.from('momentum')),
    momentumTimestamp: 1,
  };
  assert.throws(
    () => validateObservedAccountBlock(malformedConfirmation, preflight, sdk),
    { code: 'malformed_confirmation_detail' },
  );
});

test('Momentum inclusion evidence has a strict normalized schema', () => {
  const momentumHash = 'a'.repeat(64);
  assert.deepEqual(normalizeConfirmationDetail({
    numConfirmations: 2,
    momentumHeight: 123,
    momentumHash,
    momentumTimestamp: 456,
  }), {
    numConfirmations: 2,
    momentumHeight: 123,
    momentumHash,
    momentumTimestamp: 456,
  });
  for (const detail of [
    { numConfirmations: 0, momentumHeight: 123, momentumHash, momentumTimestamp: 456 },
    { numConfirmations: 1, momentumHeight: 0, momentumHash, momentumTimestamp: 456 },
    { numConfirmations: 1, momentumHeight: 123, momentumHash: 'A'.repeat(64), momentumTimestamp: 456 },
    { numConfirmations: 1, momentumHeight: 123, momentumHash, momentumTimestamp: -1 },
  ]) {
    assert.throws(() => normalizeConfirmationDetail(detail), { code: 'malformed_confirmation_detail' });
  }
});

test('live SDK runtime references cannot be reassigned per client or facilitator', () => {
  const authenticator = async () => SYNTHETIC_LIVE_PROFILE;
  const client = new ExactZenonClient({
    mnemonic: 'synthetic-placeholder',
    authenticateChainProfile: authenticator,
    rpcTimeoutMs: 100,
  });
  const facilitator = new ExactZenonFacilitator({
    authenticateChainProfile: authenticator,
    rpcTimeoutMs: 100,
  });
  const clientRuntime = client.runtime;
  const facilitatorRuntime = facilitator.runtime;
  assert.throws(() => { client.runtime = {}; }, TypeError);
  assert.throws(() => { facilitator.runtime = {}; }, TypeError);
  assert.throws(() => { client.authenticateChainProfile = async () => ({}); }, TypeError);
  assert.throws(() => { facilitator.authenticateChainProfile = async () => ({}); }, TypeError);
  assert.throws(() => { facilitator.payerQueue = new PerPayerQueue(); }, TypeError);
  assert.equal(client.runtime, clientRuntime);
  assert.equal(facilitator.runtime, facilitatorRuntime);
  assert.equal(client.authenticateChainProfile, authenticator);
  assert.equal(facilitator.authenticateChainProfile, authenticator);
  assert.equal(Object.getOwnPropertyDescriptor(client, 'mnemonic').enumerable, false);
  assert.equal(Object.getOwnPropertyDescriptor(client, 'mnemonic').writable, false);
  assert.doesNotMatch(JSON.stringify(client), /synthetic-placeholder/);
});

test('offline preflight rejects embedded-contract recipients', async () => {
  const fixture = await preparedZenonFixture({ recipient: sdk.PLASMA_ADDRESS });
  const payload = {
    x402Version: 2,
    resource: fixture.required.resource,
    accepted: fixture.accepted,
    payload: { transaction: structuredClone(fixture.json), intentDigest: fixture.intentDigest },
  };
  await assert.rejects(
    preflightZenonPayment(payload, fixture.accepted, fixture.required),
    { code: 'unsupported_recipient_address' },
  );
});

async function withServer(run) {
  const facilitator = new MockExactZenonFacilitator();
  const app = createResourceServer({ facilitator, requirement: requirement(), port: 0 });
  const listening = await app.listen();
  try {
    await run(`${listening.url}/paid`);
  } finally {
    await app.close();
  }
}

test('resource server applies the raw payment header limit before payment effects', async () => {
  const accepted = requirement();
  const exactFacilitator = new MockExactZenonFacilitator();
  let exactDeliveries = 0;
  const exactApp = createResourceServer({
    facilitator: exactFacilitator,
    requirement: accepted,
    resourceHandler: async () => {
      exactDeliveries += 1;
      return { ok: true };
    },
  });
  const exactListening = await exactApp.listen();
  try {
    const resourceUrl = `${exactListening.url}/paid`;
    const challenge = await fetch(resourceUrl);
    const required = decodeB64Json(challenge.headers.get(HEADERS.PAYMENT_REQUIRED));
    const payment = await new MockExactZenonClient().createPaymentPayload(required, accepted);
    const exactHeader = encodedJsonAtByteLength(payment, 6_144);
    assert.equal(exactHeader.length, X402_HEADER_ENCODED_BYTES, 'exact payment header length must match');
    const response = await fetch(resourceUrl, {
      headers: { [HEADERS.PAYMENT_SIGNATURE]: exactHeader },
    });
    assert.equal(response.status, 200, 'exact payment header limit must follow the normal path');
    assert.equal(exactFacilitator.records.size, 1, 'exact payment header must reach settlement');
    assert.equal(exactDeliveries, 1, 'exact payment header must reach delivery');
  } finally {
    await exactApp.close();
  }

  const effects = { facilitator: 0, journal: 0, publication: 0, settlement: 0, delivery: 0 };
  const oversizedApp = createResourceServer({
    facilitator: {
      async settle() {
        effects.facilitator += 1;
        effects.journal += 1;
        effects.publication += 1;
        effects.settlement += 1;
        throw new Error('unreachable synthetic settlement');
      },
    },
    requirement: accepted,
    resourceHandler: async () => {
      effects.delivery += 1;
      throw new Error('unreachable synthetic delivery');
    },
  });
  const oversizedListening = await oversizedApp.listen();
  try {
    const resourceUrl = `${oversizedListening.url}/paid`;
    const challenge = await fetch(resourceUrl);
    const required = decodeB64Json(challenge.headers.get(HEADERS.PAYMENT_REQUIRED));
    const payment = await new MockExactZenonClient().createPaymentPayload(required, accepted);
    const oversizedHeader = encodedJsonAtByteLength(payment, 6_145);
    assert.equal(
      oversizedHeader.length,
      X402_HEADER_ENCODED_BYTES + 4,
      'oversized payment header must use the next Base64 quantum',
    );
    const response = await fetch(resourceUrl, {
      headers: { [HEADERS.PAYMENT_SIGNATURE]: oversizedHeader },
    });
    assert.equal(response.status, 400, 'oversized payment header must be private malformed input');
    assert.deepEqual(await response.json(), { error: 'invalid_payment' }, 'oversized payment response must be fixed');
    assert.equal(response.headers.get(HEADERS.PAYMENT_REQUIRED), null, 'oversized payment must not return a challenge');
    assert.equal(response.headers.get(HEADERS.PAYMENT_RESPONSE), null, 'oversized payment must not return settlement data');
    assert.match(response.headers.get('cache-control') ?? '', /(?:^|,)\s*private\b/i, 'oversized payment must be private');
    assert.match(response.headers.get('cache-control') ?? '', /(?:^|,)\s*no-store\b/i, 'oversized payment must not be stored');
    assert.deepEqual(
      effects,
      { facilitator: 0, journal: 0, publication: 0, settlement: 0, delivery: 0 },
      'oversized payment must have zero downstream effects',
    );
  } finally {
    await oversizedApp.close();
  }
});

test('resource server fails privately when a generated challenge exceeds the raw header limit', async () => {
  const accepted = requirement();
  const marker = 'bounded-multibyte-resource';
  const prefix = `http://example.test/${marker}/`;
  const challengeFor = suffix => makePaymentRequired({
    resourceUrl: `${prefix}${suffix}/paid`,
    description: 'Zenon x402 PoC protected resource',
    mimeType: 'application/json',
    requirement: accepted,
  });
  const baseBytes = Buffer.byteLength(JSON.stringify(challengeFor('')), 'utf8');
  const remainingBytes = 6_145 - baseBytes;
  assert.ok(remainingBytes > 0, 'oversized challenge fixture must have padding capacity');
  const suffix = `${'\u00e9'.repeat(Math.floor(remainingBytes / 2))}${remainingBytes % 2 === 0 ? '' : 'x'}`;
  const oversizedChallenge = challengeFor(suffix);
  assert.equal(
    Buffer.byteLength(JSON.stringify(oversizedChallenge), 'utf8'),
    6_145,
    'oversized challenge JSON size must be exact',
  );
  assert.equal(
    Buffer.from(JSON.stringify(oversizedChallenge), 'utf8').toString('base64').length,
    X402_HEADER_ENCODED_BYTES + 4,
    'oversized challenge must use the next Base64 quantum',
  );

  const effects = { facilitator: 0, delivery: 0 };
  const app = createResourceServer({
    facilitator: {
      async settle() {
        effects.facilitator += 1;
        throw new Error('unreachable synthetic settlement');
      },
    },
    requirement: accepted,
    advertisedBaseUrl: `${prefix}${suffix}`,
    resourceHandler: async () => {
      effects.delivery += 1;
      throw new Error('unreachable synthetic delivery');
    },
  });
  const listening = await app.listen();
  try {
    const response = await fetch(`${listening.url}/paid`);
    assert.equal(response.status, 500, 'oversized challenge must fail privately');
    const body = await response.json();
    assert.deepEqual(body, { error: 'internal_error' }, 'oversized challenge failure must be fixed');
    assert.equal(response.headers.get(HEADERS.PAYMENT_REQUIRED), null, 'oversized challenge header must be absent');
    assert.equal(response.headers.get(HEADERS.PAYMENT_RESPONSE), null, 'oversized settlement header must be absent');
    assert.match(response.headers.get('cache-control') ?? '', /(?:^|,)\s*private\b/i, 'outbound overflow must be private');
    assert.match(response.headers.get('cache-control') ?? '', /(?:^|,)\s*no-store\b/i, 'outbound overflow must not be stored');
    assert.equal(JSON.stringify(body).includes(marker), false, 'outbound overflow must not reflect configured content');
    assert.deepEqual(effects, { facilitator: 0, delivery: 0 }, 'outbound overflow must have zero payment effects');
  } finally {
    await app.close();
  }
});

test('HTTP boundary separates malformed payment input from unsupported payment policy', async () => {
  const accepted = requirement();
  const effects = { facilitator: 0, journal: 0, publication: 0, settlement: 0, delivery: 0 };
  const app = createResourceServer({
    facilitator: {
      async settle() {
        effects.facilitator += 1;
        effects.journal += 1;
        effects.publication += 1;
        effects.settlement += 1;
        throw new Error('unreachable synthetic settlement');
      },
    },
    requirement: accepted,
    resourceHandler: async () => {
      effects.delivery += 1;
      throw new Error('unreachable synthetic delivery');
    },
  });
  const listening = await app.listen();
  const url = `${listening.url}/paid`;
  const noEffects = () => assert.deepEqual(
    effects,
    { facilitator: 0, journal: 0, publication: 0, settlement: 0, delivery: 0 },
  );
  const assertPrivate = response => {
    assert.match(response.headers.get('cache-control') ?? '', /(?:^|,)\s*private\b/i);
    assert.match(response.headers.get('cache-control') ?? '', /(?:^|,)\s*no-store\b/i);
    assert.ok((response.headers.get('vary') ?? '').split(',').map(value => value.trim().toLowerCase())
      .includes(HEADERS.PAYMENT_SIGNATURE));
  };
  const submitHeader = header => fetch(url, {
    headers: header instanceof Headers ? header : { [HEADERS.PAYMENT_SIGNATURE]: header },
  });
  const assertMalformed = async header => {
    const response = await submitHeader(header);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'invalid_payment' });
    assert.equal(response.headers.get(HEADERS.PAYMENT_REQUIRED), null);
    assert.equal(response.headers.get(HEADERS.PAYMENT_RESPONSE), null);
    assertPrivate(response);
    noEffects();
  };
  const assertUnsupported = async payload => {
    const response = await submitHeader(encodeB64Json(payload));
    assert.equal(response.status, 402);
    assert.equal(response.headers.get(HEADERS.PAYMENT_RESPONSE), null);
    const required = decodeB64Json(response.headers.get(HEADERS.PAYMENT_REQUIRED));
    assert.equal(required.error, 'invalid_payment_header');
    assertPrivate(response);
    noEffects();
  };

  try {
    const missing = await fetch(url);
    assert.equal(missing.status, 402);
    assert.ok(missing.headers.get(HEADERS.PAYMENT_REQUIRED));
    assert.equal(missing.headers.get(HEADERS.PAYMENT_RESPONSE), null);
    assertPrivate(missing);
    noEffects();

    const required = decodeB64Json(missing.headers.get(HEADERS.PAYMENT_REQUIRED));
    const valid = await new MockExactZenonClient().createPaymentPayload(required, accepted);

    const deep = structuredClone(valid);
    let nested = deep.payload.transaction;
    for (let index = 0; index < 24; index += 1) {
      nested.child = {};
      nested = nested.child;
    }
    const fractionalTransactionNumber = structuredClone(valid);
    fractionalTransactionNumber.payload.transaction.unexpectedNumber = 0.5;
    const unsafeTransactionNumber = structuredClone(valid);
    unsafeTransactionNumber.payload.transaction.unexpectedNumber = Number.MAX_SAFE_INTEGER + 1;
    const emptyServiceName = structuredClone(valid);
    emptyServiceName.resource.serviceName = '';
    const oversizedServiceName = structuredClone(valid);
    oversizedServiceName.resource.serviceName = 'a'.repeat(33);
    const excessiveTags = structuredClone(valid);
    excessiveTags.resource.tags = ['one', 'two', 'three', 'four', 'five', 'six'];
    const invalidTag = structuredClone(valid);
    invalidTag.resource.tags = [''];
    const wrongTagsContainer = structuredClone(valid);
    wrongTagsContainer.resource.tags = {};
    const nonStringTag = structuredClone(valid);
    nonStringTag.resource.tags = [1];
    const controlServiceName = structuredClone(valid);
    controlServiceName.resource.serviceName = 'line\nfeed';
    const nonAsciiServiceName = structuredClone(valid);
    nonAsciiServiceName.resource.serviceName = 'caf\u00e9';
    const wrongIconType = structuredClone(valid);
    wrongIconType.resource.iconUrl = 1;
    const iconPrefix = 'https://icons.example/';
    const oversizedIcon = structuredClone(valid);
    oversizedIcon.resource.iconUrl = iconPrefix + 'a'.repeat(2049 - iconPrefix.length);
    assert.equal(oversizedIcon.resource.iconUrl.length, 2049);
    const wrongExtensionsContainer = structuredClone(valid);
    wrongExtensionsContainer.extensions = [];

    const malformedPayloads = [
      {},
      { ...valid, x402Version: '2' },
      Object.fromEntries(Object.entries(valid).filter(([key]) => key !== 'accepted')),
      Object.fromEntries(Object.entries(valid).filter(([key]) => key !== 'payload')),
      { ...valid, accepted: [] },
      { ...valid, payload: [] },
      {
        ...valid,
        accepted: Object.fromEntries(Object.entries(valid.accepted).filter(([key]) => key !== 'amount')),
      },
      { ...valid, accepted: { ...valid.accepted, amount: '01' } },
      { ...valid, accepted: { ...valid.accepted, maxTimeoutSeconds: '30' } },
      { ...valid, accepted: { ...valid.accepted, extra: [] } },
      {
        ...valid,
        accepted: {
          ...valid.accepted,
          extra: { ...valid.accepted.extra, zenonChain: null },
        },
      },
      {
        ...valid,
        accepted: {
          ...valid.accepted,
          extra: {
            ...valid.accepted.extra,
            zenonChain: { ...valid.accepted.extra.zenonChain, genesisMomentumHash: 'A'.repeat(64) },
          },
        },
      },
      { ...valid, payload: { ...valid.payload, transaction: [] } },
      { ...valid, payload: { ...valid.payload, intentDigest: 'A'.repeat(64) } },
      fractionalTransactionNumber,
      unsafeTransactionNumber,
      emptyServiceName,
      oversizedServiceName,
      excessiveTags,
      invalidTag,
      wrongTagsContainer,
      nonStringTag,
      controlServiceName,
      nonAsciiServiceName,
      wrongIconType,
      oversizedIcon,
      wrongExtensionsContainer,
      deep,
    ];

    const duplicate = new Headers();
    duplicate.append(HEADERS.PAYMENT_SIGNATURE, encodeB64Json(valid));
    duplicate.append(HEADERS.PAYMENT_SIGNATURE, encodeB64Json(valid));
    for (const header of [
      duplicate,
      '',
      'not-base64',
      nonCanonicalBase64Alias(encodeB64Json({ x402Version: 2 })),
      Buffer.from([0xc3, 0x28]).toString('base64'),
      Buffer.from('{', 'utf8').toString('base64'),
      Buffer.from('[]', 'utf8').toString('base64'),
      'A'.repeat(9000),
      ...malformedPayloads.map(encodeB64Json),
    ]) {
      await assertMalformed(header);
    }

    const missingResource = structuredClone(valid);
    delete missingResource.resource;
    const missingFlow = structuredClone(valid);
    delete missingFlow.accepted.extra.paymentFlow;
    const nonUpfront = structuredClone(valid);
    nonUpfront.accepted.extra.paymentFlow = 'authorization';
    const malformedFlowPolicy = structuredClone(valid);
    malformedFlowPolicy.accepted.extra.paymentFlow = { unsupported: true };
    const timeoutPolicy = structuredClone(valid);
    timeoutPolicy.accepted.maxTimeoutSeconds = 301;
    const fractionalTimeoutPolicy = structuredClone(valid);
    fractionalTimeoutPolicy.accepted.maxTimeoutSeconds = 0.5;
    const amountPolicy = structuredClone(valid);
    amountPolicy.accepted.amount = (MAX_ZENON_AMOUNT + 1n).toString();
    const networkPolicy = structuredClone(valid);
    networkPolicy.accepted.network = 'zenon:other';
    const schemePolicy = structuredClone(valid);
    schemePolicy.accepted.scheme = 'other';
    const chainPolicy = structuredClone(valid);
    chainPolicy.accepted.network = 'zenon:testnet';
    const mismatch = structuredClone(valid);
    mismatch.accepted.amount = '101';
    const resourceMismatch = structuredClone(valid);
    resourceMismatch.resource.description = 'different resource';
    const nullServiceName = structuredClone(valid);
    nullServiceName.resource.serviceName = null;
    const nullTags = structuredClone(valid);
    nullTags.resource.tags = null;
    const iconMismatch = structuredClone(valid);
    iconMismatch.resource.iconUrl = 'https://icons.example/icon.png';
    const emptyIcon = structuredClone(valid);
    emptyIcon.resource.iconUrl = '';
    const relativeIcon = structuredClone(valid);
    relativeIcon.resource.iconUrl = 'icons.example/icon.png';
    const unsupportedSchemeIcon = structuredClone(valid);
    unsupportedSchemeIcon.resource.iconUrl = 'data:image/png,synthetic';
    const credentialIcon = structuredClone(valid);
    credentialIcon.resource.iconUrl = 'https://synthetic-user@icons.example/icon.png';
    const nullIcon = structuredClone(valid);
    nullIcon.resource.iconUrl = null;
    const nullExtensions = structuredClone(valid);
    nullExtensions.extensions = null;
    const nonEmptyExtensions = structuredClone(valid);
    nonEmptyExtensions.extensions = { synthetic: true };
    const unknownResourceMember = structuredClone(valid);
    unknownResourceMember.resource.unknownMetadata = 'unsupported';

    for (const payload of [
      { x402Version: 1 },
      missingResource,
      { ...valid, resource: null },
      { ...valid, resource: { ...valid.resource, description: null } },
      { ...valid, resource: { ...valid.resource, mimeType: null } },
      { ...valid, unexpected: true },
      missingFlow,
      nonUpfront,
      malformedFlowPolicy,
      timeoutPolicy,
      fractionalTimeoutPolicy,
      amountPolicy,
      networkPolicy,
      schemePolicy,
      chainPolicy,
      mismatch,
      resourceMismatch,
      nullServiceName,
      nullTags,
      iconMismatch,
      emptyIcon,
      relativeIcon,
      unsupportedSchemeIcon,
      credentialIcon,
      nullIcon,
      nullExtensions,
      nonEmptyExtensions,
      unknownResourceMember,
    ]) {
      await assertUnsupported(payload);
    }
  } finally {
    await app.close();
  }
});
