import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { storedGrantQueryDataFixture } from './stored-grant-query.behavior.mjs';
import { purchasedGrantRecoveryData } from './purchased-grant-recovery.fixture.mjs';
import { canonicalJson } from '../src/canonical.js';
import { decodeApiCreditOriginalGrantQueryProfile } from '../src/api-credit-original-grant-query-profile.js';
import { createNativeHttpsClientCloseOwner } from '../src/service-credit-native-client-close-owner.js';
import { createServiceCreditOriginalFundingGrantResult } from '../src/service-credit-original-funding-grant.js';

const freeze = Object.freeze;
const cases = [];
function check(name, run) { cases.push({ name, run }); }
const entry = new URL('../src/zenon/native-api-credit-original-grant-query.js', import.meta.url).href;
const portSymbol = Symbol.for('test.original-grant-query.ports');
const replacement = new Map([
  ['../original-funding-spending-file-owner.js', [
    'openOriginalFundingSpendingInspectionFileOwner', 'openInspection',
  ]],
  ['../service-credit-funding-post-native-https-transport.js', [
    'createOriginalFundingGrantNativeHttpsTransport', 'openTransport',
  ]],
]);

async function inspect(envelope, data, { missing = false } = {}) {
  const events = [];
  let phase = 'OPEN';
  let starts = 0;
  const closeOwner = createNativeHttpsClientCloseOwner({
    readObservedCounts: freeze(() => freeze({ requests: 0, sockets: 0, timers: 0 })),
    releaseLocalMaterial: freeze(() => {}),
  });
  globalThis[portSymbol] = {
    openInspection(configuration, profile) {
      events.push('inspection-open');
      assert.equal(profile, 'GRANT_RECOVERY_V1');
      assert.deepEqual(configuration, envelope.spendingFile);
      return freeze({
        grantQueryCustody: freeze({ read: freeze(paymentId => {
          events.push('record-read');
          assert.equal(paymentId, data.row.paymentId);
          return missing ? null : data.raw;
        }) }),
        assertCurrent: freeze(() => { assert.equal(phase, 'OPEN'); }),
        inspect: freeze(() => freeze({ spendingFileOwnerVersion: 1, lifecycle: phase, held: false, busy: false,
          backendClosed: phase !== 'OPEN', databaseOpen: phase !== 'CLOSED',
          physicalCloseEntered: phase === 'CLOSED', physicalCloseReturned: phase === 'CLOSED' })),
        revoke: freeze(() => { events.push('file-revoke'); phase = 'REVOKED'; }),
        close: freeze(() => { events.push('file-close'); phase = 'CLOSED'; }),
      });
    },
    openTransport(options, route) {
      events.push('transport-open');
      assert.equal(options.resourceUrl, route.queryUrl);
      assert.equal(options.maxRequestStarts, 1);
      return {
        read(query, proof) {
          events.push('query');
          assert.deepEqual(query, { queryVersion: 1, requestId: data.profile.query.requestId,
            originalFunding: data.profile.originalFunding });
          assert.deepEqual(proof, data.profile.query.proof);
          starts++;
          return Promise.resolve(createServiceCreditOriginalFundingGrantResult(query.originalFunding, null));
        },
        snapshot() {
          const close = closeOwner.snapshot();
          return freeze({ phase: close.phase, unknown: close.unknown, requestStarts: starts,
            trackedRequests: 0, trackedSockets: 0, ownedTimers: 0, close });
        },
        close() {
          events.push('transport-close');
          const receipt = closeOwner.beginClose();
          closeOwner.observe();
          return receipt;
        },
      };
    },
  };
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (context.parentURL === entry && replacement.has(specifier)) {
        const [name, port] = replacement.get(specifier);
        const code = `export function ${name}(...args) { return globalThis[Symbol.for('test.original-grant-query.ports')].${port}(...args); }`;
        return { url: 'data:text/javascript,' + encodeURIComponent(code), shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
  });
  try {
    const { inspectNativeApiCreditOriginalGrant } = await import(entry);
    const result = inspectNativeApiCreditOriginalGrant(
      decodeApiCreditOriginalGrantQueryProfile(canonicalJson(envelope)), freeze(() => undefined),
    );
    if (missing) await assert.rejects(result, { message: 'API_CREDIT_STORED_GRANT_QUERY_UNAVAILABLE' });
    else assert.equal((await result).history.status, 'NOT_RECORDED');
    return events;
  } finally {
    hooks.deregister();
    delete globalThis[portSymbol];
  }
}

for (const [version, fixture] of [[2, storedGrantQueryDataFixture], [3, purchasedGrantRecoveryData]]) {
  check(`stored version ${version} closes its inspection owner before one original query`, async () => {
    const data = fixture();
    assert.deepEqual(await inspect(data.envelope, data), [
      'inspection-open', 'record-read', 'file-revoke', 'file-close', 'transport-open', 'query', 'transport-close',
    ]);
  });
}

check('a missing stored original stops after closing its inspection owner', async () => {
  const data = storedGrantQueryDataFixture();
  assert.deepEqual(await inspect(data.envelope, data, { missing: true }), [
    'inspection-open', 'record-read', 'file-revoke', 'file-close',
  ]);
});

check('a supplied version-one ready profile opens only the query transport', async () => {
  const data = storedGrantQueryDataFixture();
  assert.deepEqual(await inspect(data.profile, data), ['transport-open', 'query', 'transport-close']);
});

for (const { name, run } of cases) {
  await run();
  console.log(name + ' PASS');
}
console.log(JSON.stringify({ qualification: 'NATIVE_ORIGINAL_GRANT_QUERY_DATA', passed: cases.length, failed: 0 }));
