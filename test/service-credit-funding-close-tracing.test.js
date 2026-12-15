import assert from 'node:assert/strict';
import { createHook } from 'node:async_hooks';
import { registerHooks } from 'node:module';
import test from 'node:test';

const freeze = Object.freeze;
const unused = freeze(() => assert.fail('unexpected operation'));

// Exercise the four real lifecycle implementations without constructing a
// database, server or transport. No request is issued on any of these paths.
const ports = 'data:text/javascript,' + encodeURIComponent(`
  const freeze = Object.freeze;
  export const calls = { reads: 0, stops: 0, intakes: 0, starts: 0 };
  function unused() { calls.starts++; throw Error('unexpected start'); }
  export const createServiceCreditBoundedNodeHttpsServerFactory = unused;
  export const createServiceCreditBoundedHttpsIngressOwner = unused;
  export const snapshotZenonFundingIntakeJson = unused;
  export const deriveZenonFundingIntakeSelectionKey = () => 'selection';
  export class ZenonFundingIntakeSqliteStore { loadBySelectionKey() { unused(); } }
  export function createZenonFundingIntake() {
    return freeze({ issue: unused, bind: unused, recoverBound: unused, close() { calls.intakes++; } });
  }
  export function createDynamicPlasmaHttpsReadTransportOwner() {
    return freeze({
      transport: freeze({ callRead: freeze(() => { calls.reads++; throw Error('unexpected read'); }) }),
      close: freeze(() => { calls.stops++; return Promise.resolve(); }),
    });
  }
  export const createZenonFundingObservationProducer = () => freeze({ collect: unused });
  export class ZenonFundingObserverSqliteStore {
    load() {
      return { state: {
        revision: 1, checkpoint: { height: 1, hash: '0'.repeat(64) },
        target: { transactionId: 'zenontx:' + '1'.repeat(64) },
        catchUp: { maximumPageEntries: 1, maximumBackfillSpan: 1 },
      } };
    }
  }
`);

async function loadOwners() {
  const boundaries = new Set([
    'service-credit-bounded-https-ingress-owner.js', 'service-credit-bounded-node-https-server-factory.js',
    'service-credit-zenon-funding-intake.js', 'service-credit-zenon-funding-intake-sqlite-store.js',
    'service-credit-zenon-funding-observation-producer.js', 'service-credit-zenon-funding-observer-sqlite-store.js',
    'zenon/dynamic-plasma-https-read-transport-owner.js',
  ].map(path => new URL('../src/' + path, import.meta.url).href));
  const substituted = new Set();
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name.startsWith('./')) {
        const url = new URL(name, context.parentURL).href;
        if (boundaries.has(url)) {
          substituted.add(url);
          return { url: ports, shortCircuit: true };
        }
      }
      return next(name, context);
    },
  });
  try {
    const modules = {
      ...await import('../src/service-credit-zenon-funding-intake-http-post-v1.js'),
      ...await import('../src/service-credit-zenon-funding-intake-https-owner-v1.js'),
      ...await import('../src/service-credit-zenon-funding-observation-source-owner.js'),
      ...await import('../src/zenon/dynamic-plasma-https-observation-owner.js'),
      ...await import(ports),
    };
    assert.deepEqual(substituted, boundaries);
    return modules;
  } finally { hooks.deregister(); }
}

const owners = await loadOwners();
const commitment = 'sha256:' + '0'.repeat(64);
const funding = freeze({
  store: freeze({ ledgerDomain: 'memory' }), serviceCreditStore: freeze({}),
  authorityRecord: '{}', deriveFundingTerms: unused, now: unused, observerRoot: '/synthetic',
  observerCatchUp: freeze({ maximumPageEntries: 1, maximumBackfillSpan: 1, maximumMembersPerMomentum: 1 }),
  selection: freeze({ offerId: 'offer', offerVersion: 1, holderId: 'holder', capabilityCommitment: commitment }),
  resourceUrl: 'https://service.example/credits/fund',
});
const transport = freeze({
  origin: 'https://service.example',
  bind: freeze({ host: 'unused', port: 1, exclusive: true }),
  tlsMaterial: freeze({ key: null, cert: null }),
  generation: freeze({ generationId: 'memory', generationVersion: 1 }),
  deadlineRuntime: freeze({ schedule: unused, cancel: unused }),
  limits: freeze({
    maxHeaderBytes: 16384, maxHeaderCount: 128, maxConcurrentSockets: 8, maxConnectionStarts: 128,
    maxConcurrentRequests: 8, maxRequestStarts: 96, tlsHandshakeDeadlineMs: 2000, headerDeadlineMs: 2000,
    requestResponseDeadlineMs: 4000, idleSocketDeadlineMs: 5000, startDeadlineMs: 3000,
    closeGraceMs: 6000, metricsCounterLimit: 10000,
  }),
});
const endpoint = hostname => freeze({
  route: freeze({ hostname, path: '/rpc', ipv4Address: '192.0.2.1' }), timeoutMs: 1000, closeGraceMs: 100,
});

// Reserve before the test runner starts tracing promises. The first reaction
// under the hook must work even on a previously settled, shared completion.
const adapter = owners.createZenonFundingIntakeHttpPostV1Adapter(funding);
const adapterClose = adapter.close();
const intake = owners.createServiceCreditZenonFundingIntakeHttpsOwnerV1(freeze({ funding, transport }));
const plasma = owners.createDynamicPlasmaHttpsObservationOwner(freeze({
  endpoints: freeze([endpoint('a.example'), endpoint('b.example')]),
}));
let stops = 0;
const source = owners.createZenonFundingObservationSourceOwner(freeze({
  fundingObserverStore: new owners.ZenonFundingObserverSqliteStore(), authorityRecord: '{}',
  sourceBinding: freeze({
    authorityGeneration: freeze({}), chainProfile: freeze({}), bootstrapCheckpoint: freeze({}),
    sourcePolicyCommitment: commitment,
  }),
  limits: freeze({ maximumReplyBytes: 4096 }),
  readTransportOwner: freeze({
    transport: freeze({ callRead: unused }), sourcePolicyCommitment: commitment,
    close: freeze(() => { stops++; return Promise.reject(new Error('uncertain stop')); }),
  }),
}));

async function tracedClose(owner, expectedConstructor, verify) {
  let promises = 0;
  const hook = createHook({ init(_id, type) { if (type === 'PROMISE') promises++; } });
  hook.enable();
  try {
    const close = owner.close();
    assert.equal(owner.close(), close);
    await verify(close);
    assert.equal(owner.close(), close);
    assert.equal(Object.isExtensible(close), true);
    assert.deepEqual(Object.getOwnPropertyDescriptor(close, 'constructor'), {
      value: expectedConstructor, enumerable: false, writable: false, configurable: false,
    });
    assert.ok(promises > 0);
    assert.equal(owners.calls.starts, 0);
    assert.equal(owners.calls.reads, 0);
  } finally { hook.disable(); }
}

await test('a settled POST close accepts late tracing without closing twice', async () => {
  await tracedClose(adapter, undefined, async close => {
    assert.equal(close, adapterClose);
    assert.equal(await close, undefined);
    assert.equal(owners.calls.intakes, 1);
  });
});

await test('a dormant HTTPS intake closes the POST adapter and retains its start refusal', async () => {
  const before = owners.calls.intakes;
  await tracedClose(intake, undefined, async close => {
    assert.deepEqual(await close, { status: 'CLOSED' });
    await assert.rejects(intake.start(), { code: 'SERVICE_CREDIT_ZENON_FUNDING_INTAKE_HTTPS_OWNER_V1_CLOSED' });
    assert.equal(owners.calls.intakes, before + 1);
  });
});

await test('a traced observation close joins both endpoints and refuses later reads', async () => {
  await tracedClose(plasma, Promise, async close => {
    assert.equal(await close, undefined);
    assert.equal(owners.calls.stops, 2);
    await assert.rejects(plasma.observe({}), { code: 'dynamic_plasma_https_observation_owner_closed' });
  });
});

await test('a traced funding observation keeps an uncertain stop terminal', async () => {
  await tracedClose(source, Promise, async close => {
    await assert.rejects(close, { code: 'ZENON_FUNDING_OBSERVATION_SOURCE_OWNER_CLOSE_UNCERTAIN' });
    await assert.rejects(source.observe({}), { code: 'ZENON_FUNDING_OBSERVATION_SOURCE_OWNER_CLOSED' });
    assert.equal(stops, 1);
  });
});
