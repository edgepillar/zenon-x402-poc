import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { canonicalJson } from '../src/canonical.js';
import { captureOriginalServiceRequestCustody } from '../src/service-credit-original-request-custody-contract.js';
import { captureApiCreditRecordedResultInspection } from '../src/api-credit-recorded-result-inspection.js';
import { InMemoryServiceCreditModel, SERVICE_CREDIT_MODEL_VERSION } from '../src/service-credit-model.js';
import { createIssuedProviderExecutionSetupOwner } from '../src/issued-provider-execution-setup.js';

const storeUrl = new URL('../src/service-credit-sqlite-store.js', import.meta.url).href;
const filePortUrl = 'data:text/javascript,' + encodeURIComponent(`
  export const files = new Map();
  export const constants = {};
  export const realpathSync = path => path;
  export function lstatSync(path) {
    const directory = path === '/declared';
    const inode = directory ? 1n : files.get(path);
    if (inode === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    return {
      dev: 1n, ino: inode, uid: BigInt(process.getuid()), gid: 1n, nlink: 1n,
      mode: directory ? 0o700n : 0o600n, size: 4096n, mtimeNs: 1n, ctimeNs: 1n,
      isDirectory: () => directory, isFile: () => !directory, isSymbolicLink: () => false,
    };
  }
  function unavailable() { throw new Error('unexpected file operation'); }
  export {
    unavailable as closeSync, unavailable as fchmodSync, unavailable as fstatSync,
    unavailable as fsyncSync, unavailable as openSync,
  };
`);
const databasePortUrl = 'data:text/javascript,' + encodeURIComponent(`
  export const databasePort = {};
  export class DatabaseSync {
    constructor(path, options) {
      const database = databasePort.open(path, options);
      Object.setPrototypeOf(database, DatabaseSync.prototype);
      Object.defineProperty(database, 'isOpen', {
        get() { return this.observeOpen(); }, enumerable: true, configurable: false,
      });
      return database;
    }
  }
`);
// Count only the store's result commitments. Keep the real SHA-256 inputs
// and outputs, without retaining calls or patching the shared crypto module.
const hashPortUrl = 'data:text/javascript,' + encodeURIComponent(`
  import { createHash } from 'node:crypto';
  export let resultHashes = 0;
  export default {
    createHash(...args) {
      const hash = createHash(...args);
      const update = hash.update;
      hash.update = function (value, encoding) {
        if (value === 'zenon-x402:service-credit-sqlite-result-v1') resultHashes++;
        return update.call(this, value, encoding);
      };
      return hash;
    },
  };
`);
const hashes = await import(hashPortUrl);
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL === storeUrl) {
      if (specifier === 'node:crypto') return { url: hashPortUrl, shortCircuit: true };
      if (specifier === 'node:sqlite') return { url: databasePortUrl, shortCircuit: true };
      if (specifier === 'node:fs') return { url: filePortUrl, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
let Store;
try {
  ({ ServiceCreditSqliteStore: Store } = await import(storeUrl));
} finally {
  hooks.deregister();
}
// This owner uses the same cached store module with both I/O ports replaced.
const { createDurableServiceCreditExecutionOwner: createOwner } =
  await import('../src/service-credit-durable-execution-owner.js');
const { files } = await import(filePortUrl);
const { databasePort } = await import(databasePortUrl);
const closeFailed = { code: 'SERVICE_CREDIT_STORE_CLOSE_FAILED' };
const quarantined = { code: 'SERVICE_CREDIT_STORE_QUARANTINED' };
const deriveCost = () => 1;
const ledgerState = new InMemoryServiceCreditModel({ deriveCost }).exportState();
const table = 'service_credit_ledger';
const schema = `CREATE TABLE ${table}(singleton INTEGER PRIMARY KEY CHECK(singleton = 1), envelope TEXT NOT NULL) STRICT`;

function configuration(name, inode) {
  const databasePath = `/declared/${name}.sqlite`;
  files.set(databasePath, inode);
  return { allowedRoot: '/declared', databasePath, deriveCost };
}

function storedEnvelope(state, executionState, revision) {
  const payload = { physicalVersion: 2, revision, ledgerState: state, executionState };
  const checksum = 'sha256:' + createHash('sha256')
    .update('zenon-x402:service-credit-sqlite-physical-v2\0')
    .update(canonicalJson(payload))
    .digest('hex');
  return canonicalJson({ ...payload, checksum });
}

function useDatabase({
  failAt = [], onClose, readOnly = true, state = ledgerState, compoundWrites = false, executionState = null, revision = 0,
  observe, onRead, missUpdate = false, row = {},
} = {}) {
  row.envelope = storedEnvelope(state, executionState, revision);
  const selected = () => observe ? observe(row.envelope) : row.envelope;
  const trace = [];
  const rows = new Map([
    ['PRAGMA journal_mode', { journal_mode: 'delete' }],
    ['PRAGMA busy_timeout', { timeout: 5000 }],
    ['PRAGMA synchronous', { synchronous: 2 }],
    ['PRAGMA foreign_keys', { foreign_keys: 1 }],
    ['PRAGMA trusted_schema', { trusted_schema: 0 }],
    ['PRAGMA recursive_triggers', { recursive_triggers: 0 }],
    ['PRAGMA query_only', { query_only: 1 }],
    ['PRAGMA fullfsync', { fullfsync: 1 }],
    ['PRAGMA application_id', { application_id: 0x53435244 }],
    ['PRAGMA user_version', { user_version: 2 }],
    ['PRAGMA integrity_check', [{ integrity_check: 'ok' }]],
    [`PRAGMA table_xinfo(${table})`, [
      { cid: 0, name: 'singleton', type: 'INTEGER', notnull: 0, dflt_value: null, pk: 1, hidden: 0 },
      { cid: 1, name: 'envelope', type: 'TEXT', notnull: 1, dflt_value: null, pk: 0, hidden: 0 },
    ]],
    ['PRAGMA foreign_key_check', []],
    ['PRAGMA table_list', [{ schema: 'main', name: table, type: 'table', ncol: 2, wr: 0, strict: 1 }]],
    [`SELECT count(*) AS entries FROM ${table}`, { entries: 1 }],
    [`SELECT singleton, typeof(envelope) AS kind, length(CAST(envelope AS BLOB)) AS bytes FROM ${table}`,
      { singleton: 1, kind: 'text', get bytes() { return Buffer.byteLength(selected()); } }],
    [`SELECT envelope FROM ${table} WHERE singleton = 1`, { get envelope() { onRead?.(); return selected(); } }],
  ]);
  databasePort.open = (path, options) => {
    trace.push(['open', path]);
    assert.equal(options.readOnly, readOnly);
    let opened = true;
    let transaction = null;
    let pending = null;
    const observeOpen = () => opened;
    return {
      observeOpen,
      get isTransaction() { return transaction !== null; },
      exec(sql) {
        trace.push(sql);
        if (sql === 'BEGIN' || sql === 'BEGIN IMMEDIATE') transaction = sql;
        if (failAt.includes(sql)) throw new Error('declared statement failure');
        if (sql === 'COMMIT' && pending !== null) row.envelope = pending;
        if (sql === 'COMMIT' || sql === 'ROLLBACK') {
          transaction = null;
          pending = null;
        }
      },
      prepare(sql) {
        if (failAt.includes(sql)) throw new Error('declared read failure');
        if (compoundWrites && sql === `UPDATE ${table} SET envelope = ? WHERE singleton = 1 AND envelope = ?`) {
          return { run(next, previous) {
            assert.equal(readOnly, false);
            assert.equal(transaction, 'BEGIN IMMEDIATE');
            assert.equal(pending, null);
            if (previous !== row.envelope || missUpdate) return { changes: 0 };
            trace.push('update');
            pending = next;
            return { changes: 1 };
          } };
        }
        const value = sql.includes('FROM sqlite_schema')
          ? [{ type: 'table', name: table, tbl_name: table, sql: schema }]
          : rows.get(sql);
        assert.notEqual(value, undefined, sql);
        return { get: () => value, all: () => value };
      },
      close() {
        trace.push('close');
        const release = () => { opened = false; };
        if (onClose) return onClose(release);
        release();
      },
    };
  };
  return trace;
}

function assertBlocked(config) {
  for (const open of [Store.create, Store.openExisting, Store.migrateExisting, Store.openExistingReadOnly]) {
    assert.throws(() => open(config), quarantined);
  }
}

test('read-only inspection projects both histories through one committed transaction', () => {
  const config = configuration('snapshot', 11n);
  const trace = useDatabase();
  const reader = Store.openExistingReadOnly(config);
  const start = trace.length;
  const snapshot = reader.getDurableLedgerSnapshot();
  assert.deepEqual(snapshot.ledger.state, ledgerState);
  assert.equal(snapshot.ledger.revision, snapshot.execution.revision);
  assert.ok(Object.isFrozen(snapshot.ledger) && Object.isFrozen(snapshot.execution));
  assert.deepEqual(trace.slice(start).filter(value => /^(?:BEGIN|COMMIT|ROLLBACK)/u.test(value)), ['BEGIN', 'COMMIT']);
  reader.close();
});

test('a confirmed read-only close releases the ledger for a new owner', () => {
  const config = configuration('released', 10n);
  const trace = useDatabase();
  const first = Store.openExistingReadOnly(config);
  assert.deepEqual(first.load().state, ledgerState);
  assertBlocked(config);
  assert.equal(first.close(), undefined);
  assert.equal(first.close(), undefined);
  const writable = useDatabase({ readOnly: false });
  Store.openExisting(config).close();
  assert.equal(trace.filter(event => event === 'close').length, 1);
  assert.deepEqual(writable.at(0), ['open', config.databasePath]);
});

test('the maximum offer count rolls back excess admission and preserves replay', () => {
  const config = { ...configuration('full-offers', 250n), maxOffers: 10_000 };
  const offers = Array.from({ length: config.maxOffers }, (_, index) => ({
    modelVersion: SERVICE_CREDIT_MODEL_VERSION,
    providerId: 'provider', serviceId: 'service', resourceId: 'resource',
    resourceBinding: 'sha256:' + 'a'.repeat(64),
    offerId: 'offer', offerVersion: index + 1,
    costPolicyId: 'cost', fundingPolicyId: 'funding', fundingPolicyVersion: 1,
  }));
  const trace = useDatabase({ readOnly: false, state: { ...ledgerState, offers } });
  const store = Store.openExisting(config);
  try {
    const last = offers.at(-1);
    const start = trace.length;
    assert.throws(() => store.registerOffer({ ...last, offerVersion: config.maxOffers + 1 }),
      { code: 'SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED' });
    assert.deepEqual(store.registerOffer(last), last);
    assert.deepEqual(trace.slice(start).filter(value => /^(?:BEGIN|COMMIT|ROLLBACK)/u.test(value)),
      ['BEGIN IMMEDIATE', 'ROLLBACK', 'BEGIN IMMEDIATE', 'COMMIT']);
  } finally {
    store.close();
  }
});

function durableStore(t, inode, testHooks = {}, {
  capacity = 100, maxRequests, totalUnits = 125, twoHolders = false, legacyRelease = false, issued = null,
  offerVersion = 1, otherOffers = [], issuedActivation = null, row,
} = {}) {
  const start = 2_000_000_000_000;
  const digest = value => 'sha256:' + value.repeat(64);
  const offer = issued?.offer ?? {
    modelVersion: SERVICE_CREDIT_MODEL_VERSION, costPolicyId: 'fixed',
    providerId: 'provider', serviceId: 'service', resourceId: 'resource',
    resourceBinding: digest('e'), offerId: 'offer', offerVersion,
    fundingPolicyId: 'funding', fundingPolicyVersion: 1,
  };
  const { modelVersion, costPolicyId, ...scope } = offer;
  const price = issued?.serviceStore.deriveCost ?? deriveCost;
  const model = new InMemoryServiceCreditModel({ deriveCost: price, now: () => start });
  model.registerOffer(offer);
  for (const other of otherOffers) model.registerOffer({ ...offer, ...other });
  const activation = issuedActivation ?? {
    ...scope, activationVersion: 1, authorityProfileId: 'authority.mock.reference',
    authorityProfileVersion: 1, verifierVersion: 1, authorityRecordDigest: digest('d'),
    sourceSettlementId: 'settlement', transactionId: 'mocktx:' + '1'.repeat(64),
    holderId: 'holder', capabilityCommitment: digest('a'), totalUnits, expiresAt: start + 10_000,
    scheme: 'exact', paymentFlow: 'upfront', network: 'zenon:mock',
    chainProfile: { version: 1, chainIdentifier: String(Number.MAX_SAFE_INTEGER), genesisMomentumHash: '0'.repeat(64) },
    asset: 'zts1mockasset', amount: '1', payee: 'payee', payer: 'holder',
    paymentResourceDigest: digest('4'), paymentRequirementDigest: digest('2'),
    paymentIntentDigest: digest('1'), grantFundingCommitment: digest('3'),
    evidenceState: 'MOMENTUM_INCLUDED',
    confirmationPolicy: { policyId: 'mock.momentum-included', policyVersion: 1, minimumConfirmations: 1 },
  };
  const expectedGrant = model.activateGrantFromTrustedRecord(activation);
  const { grantId } = expectedGrant;
  const otherGrant = twoHolders ? model.activateGrantFromTrustedRecord({
    ...activation, holderId: 'other.holder', payer: 'other.holder', capabilityCommitment: digest('b'),
    sourceSettlementId: 'other.settlement', transactionId: 'mocktx:' + '2'.repeat(64),
  }) : null;
  if (legacyRelease) {
    const { request } = runInput('legacy');
    model.reserveRequest(request);
    model.releaseBeforeExecution({ grantId, requestId: request.requestId });
  }
  const trace = useDatabase({ readOnly: false, state: issued ? ledgerState : model.exportState(), compoundWrites: true, row });
  const calls = { now: 0, price: 0 };
  let time = start;
  const config = {
    ...(issued?.serviceStore ?? { maxRequests }),
    ...configuration(`durable-${inode}`, inode),
    testHooks,
    now() { calls.now++; return time; },
    deriveCost(context) { calls.price++; return price(context); },
  };
  const store = Store.openExisting(config);
  t.after(() => store.close());
  if (issued) {
    // Start at an empty memory row. Register the offer and initialize the
    // execution policy before accepting the declared activation record.
    assert.deepEqual(store.registerOffer(offer), offer);
    const setup = createIssuedProviderExecutionSetupOwner(issued.executionSetup, 'CREATE_NEW', Object.freeze({
      read: Object.freeze(() => store.getDurableExecutionSnapshot()),
      initialize: Object.freeze(input => store.initializeDurableExecution(input)),
    }), Object.freeze({ costPolicyId, selectedDurationMs: issued.service.selectedDurationMs }));
    assert.deepEqual(setup.run(), { status: 'INITIALIZED', revision: 2, generationState: 'OPEN', authority: 'NONE' });
    assert.deepEqual(store.activateGrantFromTrustedRecord(activation), expectedGrant);
    const initial = store.load();
    assert.equal(initial.revision, 3);
    assert.deepEqual(initial.state, model.exportState());
  } else {
    store.initializeDurableExecution({
      expectedRevision: 0, ledgerId: 'ledger.local', capacity,
      policy: { policyId: 'execution.fixed', policyVersion: 1, maxDurationMs: 5_000 },
    });
  }
  function runInput(id) {
    const request = {
      modelVersion: SERVICE_CREDIT_MODEL_VERSION, grantId, requestId: `request.${id}`,
      method: 'POST', routeId: 'service-credit.execute.v1',
      canonicalBodyDigest: 'sha256:' + createHash('sha256').update('').digest('hex'),
      selectedContentType: 'application/json', maxCostUnits: 1,
    };
    return { request, selectedDurationMs: issued?.service.selectedDurationMs ?? 1_000 };
  }
  const prepare = (expectedRevision, id) => store.prepareDurableExecution({ expectedRevision, ...runInput(id) });
  return { store, trace, calls, prepare, runInput, config, activation, otherGrant, advance(ms) { time += ms; } };
}

// Use the actual committed request and execution from the in-memory store.
// Payer history and backend admission are declared, with no local response.
function inspectStoredResponse(store, request, payment) {
  const { grantId, requestId } = request;
  const funding = payment ?? Object.freeze({
    paymentHash: '1'.repeat(64), network: 'zenon:mock', fundingResourceUrl: 'https://provider.example/fund',
  });
  const original = captureOriginalServiceRequestCustody({
    originalRequestJson: JSON.stringify(request), originalBodyBase64: '',
    serviceResourceUrl: new URL('/service-credit/v1/execute', funding.fundingResourceUrl).href,
  }, funding);
  const stored = store.getOriginalRequestExecutionSnapshot(request);
  return captureApiCreditRecordedResultInspection(Object.freeze({
    status: 'CLIENT_RECONCILIATION_REQUIRED',
    authority: 'NONE', mayStartPayment: false, maySignPayment: false, mayDispatchService: false,
    deliveryConfirmed: false, serviceDelivery: 'NOT_ESTABLISHED',
    local: Object.freeze({ original, funding, responseObservation: null, responseStatus: 'NOT_OBSERVED' }),
    backend: Object.freeze({
      status: 'CACHED_SUCCESS', revision: stored.revision, originalRequest: stored.request,
      execution: stored.execution, cachedResult: stored.request.cachedResult,
      executionAuthorized: false, paymentAuthorized: false, signingAuthorized: false, deliveryStatus: 'NOT_ESTABLISHED',
    }),
  }), Object.freeze({
    requestKey: Object.freeze({ grantId, requestId }), fundingResourceUrl: funding.fundingResourceUrl,
    expectedCheckpointPins: Object.freeze({ binding: Object.freeze({ paymentHash: funding.paymentHash }) }),
  }));
}

function originalFunding(activation) {
  const { transactionId, network, chainProfile, asset, amount, payee, offerId, offerVersion, holderId,
    capabilityCommitment, paymentResourceDigest, paymentRequirementDigest, paymentIntentDigest,
    grantFundingCommitment } = activation;
  return { transactionId, network, chainProfile, asset, amount, payee, offerId, offerVersion, holderId,
    capabilityCommitment, paymentResourceDigest, paymentRequirementDigest, paymentIntentDigest, grantFundingCommitment };
}

async function issuedLedgerFixture(inode) {
  const { createApiCreditLinuxProviderProfile } = await import('../qualification/api-credit-linux-provider.fixture.mjs');
  const { purchaseExpectationFixture } = await import('../qualification/api-credit-purchase-expectation.fixture.mjs');
  const { decodeIssuedProviderOperatorBootstrap, bindIssuedProviderOperatorBootstrap } =
    await import('../src/issued-provider-operator-bootstrap.js');
  const { captureZenonFundingResourceConfiguration, deriveZenonFundingObserverTarget } =
    await import('../src/service-credit-zenon-funding-evidence.js');
  const { issuedFundingGrantBoundRowDigest } = await import('../src/x402-issued-funding-grant-recovery.js');
  const { admitRetainedIssuedProviderFundingResource } = await import('../src/issued-provider-funding-resource-admission.js');
  const { encodeB64Json } = await import('../src/x402-wire.js');
  const { provider, expectation, url } = createApiCreditLinuxProviderProfile(purchaseExpectationFixture().purchaseExpectationJson, {
    allowedRoot: '/declared', databasePath: `/declared/durable-${inode}.sqlite`,
    busyTimeoutMs: 5000, maxStateBytes: 1048576, maxOffers: 1, maxGrants: 1, maxRequests: 100,
  });
  const issued = bindIssuedProviderOperatorBootstrap(decodeIssuedProviderOperatorBootstrap(canonicalJson(provider)),
    null, null, Object.freeze(() => 0), null);
  // Use the public purchase terms and the provider's fixed policy. The
  // transaction, inclusion digest and authority are unauthenticated DATA.
  const { authorityProfile, offer, selection } = expectation;
  const resource = {
    offer, selection, resourceUrl: url, deriveFundingTerms: issued.funding.intake.deriveFundingTerms, authorityProfile,
  };
  const { challenge } = captureZenonFundingResourceConfiguration(resource);
  const paymentHash = '1'.repeat(64);
  const { settlement, ...target } = deriveZenonFundingObserverTarget({
    offer, challenge, authorityProfile, resourceUrl: url, transactionHash: paymentHash, payer: selection.holderId,
  });
  assert.equal(settlement, 'account-block');
  const issuedActivation = {
    ...target, activationVersion: 2, evidenceVersion: 1, inclusionAuthorizationDigest: 'sha256:' + 'e'.repeat(64),
    authorityProfileId: authorityProfile.profileId, authorityProfileVersion: authorityProfile.profileVersion,
    verifierVersion: authorityProfile.verifierVersion, authorityRecordDigest: authorityProfile.recordDigest,
    confirmationPolicy: authorityProfile.confirmationPolicy, chainProfile: authorityProfile.chainProfile,
    sourceSettlementId: 'acceptance.synthetic', holderId: selection.holderId, evidenceState: 'MOMENTUM_INCLUDED',
  };
  const payment = Object.freeze({ paymentHash, network: target.network, fundingResourceUrl: url });
  const admission = Object.freeze({
    offer: issued.offer, serviceSelection: issued.funding.intake.selection,
    executionSetup: issued.executionSetup, selectedDurationMs: issued.service.selectedDurationMs,
  });
  const { authorityRecord } = issued.funding.intake;
  const row = {
    status: 'BOUND', binding: { transactionHash: paymentHash },
    issue: {
      authorityRecord, authorityRecordDigest: authorityProfile.recordDigest, selection, resourceUrl: url,
      challenge, frame: { paymentRequiredHeader: encodeB64Json(challenge.paymentRequired) },
    },
  };
  const pins = { boundRowDigest: issuedFundingGrantBoundRowDigest(row), outcomeRecordDigest: 'sha256:' + 'b'.repeat(64) };
  function match(grant, applicationMode = 'RECORDED') {
    let reads = 0;
    const result = admitRetainedIssuedProviderFundingResource({ applicationMode, ...resource }, pins, authorityRecord,
      Object.freeze(() => { reads++; return [row]; }), grant);
    assert.equal(reads, 2);
    assert.equal(result.authority, 'NONE');
    assert.equal(result.clockEligibilityChecked, false);
    assert.equal(result.outcomeRecordChecked, false);
    assert.equal(result.mayDispatchService, false);
  }
  return { issued, issuedActivation, payment, admission, match };
}

test('issued provider refuses a different holder or capability before reopening intake', async t => {
  const fixture = await issuedLedgerFixture(275n);
  const { config, store, calls } = durableStore(t, 275n, {}, fixture);
  const { ledger, execution } = store.getDurableLedgerSnapshot();
  store.close();
  const effects = { ...calls };
  const { admission } = fixture;
  for (const changed of [{ holderId: 'another.holder' }, { capabilityCommitment: 'sha256:' + 'f'.repeat(64) }]) {
    const serviceSelection = Object.freeze({ ...admission.serviceSelection, ...changed });
    assert.notDeepEqual(serviceSelection, admission.serviceSelection);
    const reads = useDatabase({ readOnly: false, state: ledger.state, ...execution });
    await checkReceiptRefusal(config, Object.freeze({ ...admission, serviceSelection }),
      Object.freeze(reader => reader.getDurableLedgerSnapshot()), reads, true);
    assert.deepEqual(calls, effects);
  }
});

test('recorded funding must match the grant even when its own ledger is internally consistent', async () => {
  const { issued, issuedActivation, match } = await issuedLedgerFixture(276n);
  function grantWith(change) {
    const model = new InMemoryServiceCreditModel({ now: () => 2_000_000_000_000, deriveCost: () => 1 });
    model.registerOffer(issued.offer);
    return model.activateGrantFromTrustedRecord({ ...issuedActivation, ...change });
  }
  for (const mode of ['RECORDED', 'JOURNAL', 'WITNESSED']) {
    match(null, mode);
    match(grantWith({}), mode);
  }
  const refusal = { name: 'TypeError', message: 'ISSUED_PROVIDER_FUNDING_RESOURCE_ADMISSION' };
  for (const change of [
    { transactionId: 'zenontx:' + '2'.repeat(64) }, { totalUnits: 101 }, { expiresAt: issuedActivation.expiresAt + 1 },
    { authorityProfileVersion: 2 }, { chainProfile: { ...issuedActivation.chainProfile, chainIdentifier: '12345' } },
    { authorityRecordDigest: 'sha256:' + '9'.repeat(64) }, { amount: '31' }, { payee: 'another.payee' },
    { paymentIntentDigest: 'sha256:' + '8'.repeat(64) }, { grantFundingCommitment: 'sha256:' + '7'.repeat(64) },
  ]) {
    const other = grantWith(change);
    assert.throws(() => match(other), refusal, Object.keys(change)[0]);
  }
  assert.throws(() => match(undefined), refusal);
});

test('stopped history separates payments and identical request IDs across holders', async t => {
  const { issued, issuedActivation } = await issuedLedgerFixture(277n);
  let now = issuedActivation.expiresAt - 1;
  const model = new InMemoryServiceCreditModel({ now: () => now, deriveCost });
  model.registerOffer(issued.offer);
  const other = {
    ...issuedActivation, sourceSettlementId: 'other.payment', transactionId: 'zenontx:' + '2'.repeat(64),
    holderId: 'other.holder', payer: 'other.holder', capabilityCommitment: 'sha256:' + '5'.repeat(64),
  };
  const grants = [issuedActivation, other].map(activation => model.activateGrantFromTrustedRecord(activation));
  const keys = grants.map(({ grantId }) => ({ grantId, requestId: 'shared' }));
  for (const key of keys) {
    model.reserveRequest({
      ...key, modelVersion: 1, method: 'POST', routeId: 'service-credit.execute.v1',
      canonicalBodyDigest: 'sha256:' + createHash('sha256').update('').digest('hex'),
      selectedContentType: 'application/json', maxCostUnits: 1,
    });
    model.beginExecution(key);
    model.completeExecution({ ...key, cachedResult: {
      statusCode: 200, contentType: 'application/json', resultCode: key.grantId,
    } });
  }
  model.revokeGrant({ grantId: grants[0].grantId });
  now++;
  assert.equal(model.getGrant(grants[1].grantId).lifecycle, 'EXPIRED');
  const state = model.exportState();
  const restores = t.mock.method(InMemoryServiceCreditModel, 'fromState').mock;
  const trace = useDatabase({ state });
  const reader = Store.openExistingReadOnly(configuration('histories', 277n));
  try {
    for (const [i, input] of [issuedActivation, other].entries()) {
      const query = originalFunding(input);
      const history = reader.readOriginalFundingGrant(query);
      assert.deepEqual(history, model.readOriginalFundingGrant(query));
      assert.equal(history.record.storedLifecycle, i ? 'EXPIRED' : 'REVOKED');
      assert.equal(history.record.consumedUnits, 1);
      assert.deepEqual(reader.getActivation(grants[i].activationId), model.getActivation(grants[i].activationId));
      assert.deepEqual(reader.getRequest(keys[i]), model.getRequest(keys[i]));
      assert.equal(reader.getRequest(keys[i]).cachedResult.resultCode, grants[i].grantId);
      const foreign = grants[1 - i];
      for (const change of [
        { transactionId: foreign.transactionId }, { capabilityCommitment: foreign.capabilityCommitment },
        { holderId: foreign.holderId }, { transactionId: 'zenontx:' + '3'.repeat(64) },
        { paymentIntentDigest: 'sha256:' + '8'.repeat(64) }, { amount: '300' },
        { chainProfile: { ...query.chainProfile, chainIdentifier: '12345' } },
      ]) {
        const changed = { ...query, ...change };
        const missing = reader.readOriginalFundingGrant(changed);
        assert.equal(missing.status, 'NOT_RECORDED');
        assert.deepEqual(missing, model.readOriginalFundingGrant(changed));
      }
    }
    assert.equal(reader.getRequest({ ...keys[0], requestId: 'absent' }), null);
    assert.equal(reader.getActivation('constructor'), null);
    assert.equal(reader.getOffer({ offerId: issued.offer.offerId, offerVersion: 999 }), null);
    assert.throws(() => reader.getGrant(grants[0].grantId), { code: 'SERVICE_CREDIT_STORE_READ_ONLY' });
    assert.deepEqual(reader.load().state, state);
    assert.equal(restores.callCount(), 1);
    assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
  } finally { reader.close(); }
});

test('stopped funding snapshot keeps the original payment, offer and execution revision together', async t => {
  const { issued, issuedActivation, payment } = await issuedLedgerFixture(820n);
  const model = new InMemoryServiceCreditModel({ now: () => issuedActivation.expiresAt - 1, deriveCost });
  model.registerOffer(issued.offer);
  model.registerOffer({ ...issued.offer, offerVersion: 2, costPolicyId: 'different.price' });
  const { grantId } = model.activateGrantFromTrustedRecord(issuedActivation);
  model.revokeGrant({ grantId });
  const state = model.exportState();
  const restores = t.mock.method(InMemoryServiceCreditModel, 'fromState').mock;
  const trace = useDatabase({ state, revision: 47 });
  const reader = Store.openExistingReadOnly(configuration('recorded-funding', 820n));
  const read = () => reader.getStoppedFundingSnapshot(grantId, payment.paymentHash);
  try {
    const snapshot = read();
    assert.deepEqual(snapshot, { revision: 47, grant: state.grants[0], offer: issued.offer });
    assert.equal(snapshot.grant.lifecycle, 'REVOKED');
    assert.ok(Object.isFrozen(snapshot) && Object.isFrozen(snapshot.grant.activation) && Object.isFrozen(snapshot.offer));
    assert.equal(reader.getStoppedFundingSnapshot(grantId, '2'.repeat(64)), null);
    assert.equal(reader.getStoppedFundingSnapshot('grant_' + '3'.repeat(64), payment.paymentHash), null);
    assert.equal(restores.callCount(), 1);
    assert.equal(trace.includes('BEGIN IMMEDIATE'), false);
    assert.deepEqual(trace.slice(-2), ['BEGIN', 'COMMIT']);
  } finally { reader.close(); }
  assert.throws(read, { code: 'SERVICE_CREDIT_STORE_CLOSED' });
});

test('funding snapshot refuses a writer or malformed payment before opening a transaction', () => {
  const grantId = 'grant_' + '3'.repeat(64), hash = '4'.repeat(64);
  for (const readOnly of [false, true]) {
    const trace = useDatabase({ readOnly });
    const config = configuration('funding-input-' + readOnly, readOnly ? 821n : 822n);
    const store = readOnly ? Store.openExistingReadOnly(config) : Store.openExisting(config);
    const start = trace.length;
    try {
      const bad = [[grantId, hash + '\n'], [grantId, null], [grantId], [grantId, hash, null], ['other', hash]];
      if (!readOnly) bad.push([grantId, hash]);
      for (const args of bad) assert.throws(() => store.getStoppedFundingSnapshot(...args),
        { code: 'SERVICE_CREDIT_STORE_INVALID_EXECUTION_INPUT' });
      assert.equal(trace.length, start);
    } finally { store.close(); }
  }
});

test('stopped funding lookup refuses a changed row before reporting even a missing payment', () => {
  const row = {};
  const trace = useDatabase({ row });
  const reader = Store.openExistingReadOnly(configuration('funding-change', 823n));
  try {
    row.envelope += ' ';
    assert.throws(() => reader.getStoppedFundingSnapshot('grant_' + '3'.repeat(64), '4'.repeat(64)),
      { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
    assert.deepEqual(trace.slice(-2), ['BEGIN', 'ROLLBACK']);
    assert.throws(() => reader.load(), quarantined);
  } finally { reader.close(); }
});

test('stopped key errors follow the model contract and never mask a failed read commit', () => {
  let getters = 0;
  const bad = [
    ['getOffer', { offerId: 'offer', offerVersion: 0 }],
    ['getRequest', { requestId: 'request', get grantId() { getters++; return 'ignored'; } }],
    ['getActivation', 'not an ID'],
    ['readOriginalFundingGrant', { transactionId: 'partial' }],
  ];
  const failAt = [];
  const trace = useDatabase({ failAt });
  const reader = Store.openExistingReadOnly(configuration('lookup-errors', 278n));
  const model = new InMemoryServiceCreditModel({ deriveCost });
  try {
    for (const [method, input] of bad) {
      const failure = { name: 'ServiceCreditModelError', code: 'INVALID_INPUT' };
      assert.throws(() => model[method](input), failure);
      assert.throws(() => reader[method](input), failure);
      assert.deepEqual(trace.slice(-2), ['BEGIN', 'COMMIT']);
    }
    assert.equal(getters, 0);
    assert.equal(reader.getRequest(Object.assign(Object.create(null), { grantId: 'g', requestId: 'r' })), null);
    failAt.push('COMMIT');
    assert.throws(() => reader.readOriginalFundingGrant({}), { code: 'SERVICE_CREDIT_STORE_COMMIT_FAILED' });
    assert.throws(() => reader.load(), { code: 'SERVICE_CREDIT_STORE_CLOSED' });
    assert.deepEqual(trace.slice(-4), ['BEGIN', 'COMMIT', 'ROLLBACK', 'close']);
  } finally { reader.close(); }
  assert.equal(trace.filter(event => event === 'close').length, 1);
});

test('issued receipt pricing and execution charge 100 originals once and verify history on reopen', async t => {
  const fixture = await issuedLedgerFixture(273n);
  const { issued, admission: selection, payment } = fixture;
  const backing = {};
  const { store, runInput, calls, trace, config, activation } = durableStore(t, 273n, {}, { ...fixture, row: backing });
  const started = [];
  const owner = createOwner({
    store, deadlineRuntime: { monotonicNowNs: () => 0n, schedule: wake => wake, cancel() {} },
    execute(identity) { started.push(identity.executionId); return issued.service.execute(identity); },
  });
  t.after(() => owner.close());
  const results = new Map();
  let previous;
  for (let id = 1; id <= 100; id++) {
    if (id === 100) previous = JSON.parse(backing.envelope);
    const original = runInput(id);
    const result = await owner.run(original);
    assert.equal(result.status, 'SUCCEEDED');
    results.set(original.request.requestId, result.cachedResult);
  }
  const before = store.getDurableLedgerSnapshot();
  assert.equal(before.ledger.revision, 303);
  assert.equal(before.ledger.state.requests.length, 100);
  assert.equal(before.execution.executionState.executions.length, 100);
  for (const row of before.execution.executionState.executions) {
    const { executionId, request } = row;
    const resultCode = 'sha256:' + createHash('sha256')
      .update(canonicalJson({ domain: 'zenon-x402-execution-receipt-v1', executionId })).digest('hex');
    assert.deepEqual(results.get(request.requestId), { statusCode: 200, contentType: 'application/json', resultCode });
    assert.equal(request.costUnits, 1);
  }
  const [grant] = before.ledger.state.grants;
  assert.deepEqual([grant.availableUnits, grant.heldUnits, grant.consumedUnits], [0, 0, 100]);
  const effects = { ...calls };
  const repeatedGrant = store.activateGrantFromTrustedRecord(activation);
  assert.equal(repeatedGrant.grantId, grant.grantId);
  assert.equal(repeatedGrant.availableUnits, 0);
  assert.equal(repeatedGrant.consumedUnits, 100);
  assert.throws(() => store.activateGrantFromTrustedRecord({ ...activation, totalUnits: 101 }),
    { code: 'GRANT_IDENTITY_CONFLICT' });
  assert.equal(trace.filter(event => event === 'update').length, 303);
  assert.deepEqual(store.getDurableLedgerSnapshot(), before);
  const offset = trace.length;
  assert.deepEqual(await owner.run(runInput(101)), { status: 'RECOVERY_REQUIRED', cachedResult: null });
  const changed = runInput(1);
  changed.request.maxCostUnits = 2;
  await assert.rejects(owner.run(changed), { code: 'SERVICE_CREDIT_DURABLE_OWNER_CONFLICT' });
  assert.deepEqual(await owner.run(runInput(1)), {
    status: 'CACHED_SUCCESS', cachedResult: results.get('request.1'),
  });
  assert.equal(calls.price, 100);
  assert.deepEqual(calls, effects);
  assert.equal(started.length, 100);
  assert.equal(new Set(started).size, 100);
  assert.deepEqual(store.getDurableLedgerSnapshot(), before);
  const { admitRecordedIssuedProviderStore } = await import('../src/issued-provider-store-owner.js');
  let recordedGrant;
  const read = Object.freeze(reader => {
    const snapshot = reader.getDurableLedgerSnapshot();
    recordedGrant = snapshot.ledger.state.grants[0];
    return snapshot;
  });
  await owner.close();
  store.close();
  const reopened = Store.openExisting(config);
  const start = trace.length;
  try { assert.equal(admitRecordedIssuedProviderStore(reopened, selection, read), reopened); }
  finally { reopened.close(); }
  fixture.match(recordedGrant);
  assert.equal(recordedGrant.grantId, grant.grantId);
  assert.deepEqual(trace.slice(start), ['BEGIN', 'COMMIT', 'close']);
  assert.deepEqual(trace.slice(offset).filter(sql => sql === 'BEGIN IMMEDIATE' || sql === 'update'), []);

  // A writer that opened with all 100 receipts must not price or invoke the
  // 100th request again if an otherwise valid row drops that last debit.
  const row = {};
  const live = useDatabase({
    readOnly: false, compoundWrites: true, row, state: before.ledger.state, ...before.execution,
  });
  const writer = Store.openExisting(config);
  const attached = createOwner({
    store: writer, deadlineRuntime: { monotonicNowNs: () => 0n, schedule: wake => wake, cancel() {} },
    execute(identity) { started.push(identity.executionId); return issued.service.execute(identity); },
  });
  try {
    assert.equal(previous.ledgerState.grants[0].consumedUnits, 99);
    row.envelope = storedEnvelope(previous.ledgerState, previous.executionState, before.ledger.revision + 1);
    live.length = 0;
    const held = { code: 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED' };
    await assert.rejects(attached.run(runInput(100)), held);
    await assert.rejects(attached.run(runInput(100)), held);
    assert.deepEqual(live, ['BEGIN', 'ROLLBACK']);
    assert.equal(started.length, 100);
    assert.deepEqual(calls, effects);
  } finally { await attached.close(); writer.close(); }

  // The stopped G1 reader still reads the bounded row in every transaction.
  // Reuse its verified histories without retaining a mutable pricing model.
  const { testHooks, ...readOnly } = config;
  let rowReads = 0;
  const observations = useDatabase({ state: before.ledger.state, ...before.execution, onRead() { rowReads++; } });
  const restores = t.mock.method(InMemoryServiceCreditModel, 'fromState').mock;
  const stopped = Store.openExistingReadOnly(readOnly);
  try {
    const from = observations.length;
    const projection = stopped.getDurableLedgerSnapshot();
    assert.deepEqual(projection, before);
    assert.ok(Object.isFrozen(projection.execution.executionState.executions[0].request));
    assert.ok(Object.isFrozen(projection.ledger.state.requests[0].cachedResult));
    assert.deepEqual(stopped.load(), before.ledger);
    assert.equal(stopped.getMetadata().revision, before.ledger.revision);
    assert.deepEqual(stopped.getDurableExecutionSnapshot(), before.execution);
    const funding = originalFunding(activation);
    const { grantId, activationId, offerId, offerVersion } = grant;
    assert.deepEqual(stopped.getOffer({ offerId, offerVersion }), issued.offer);
    assert.deepEqual(stopped.getActivation(activationId), { ...activation, activationId });
    for (let id = 100; id > 0; id--) {
      const input = runInput(id);
      // Recorded delivery reads the grant and the request separately. Both
      // must belong to the same immutable generation as the receipt lookup.
      const history = stopped.readOriginalFundingGrant(funding);
      assert.equal(history.record.grantId, grantId);
      assert.equal(history.record.consumedUnits, 100);
      assert.equal(history.mayDispatchService, false);
      const saved = stopped.getRequest({ grantId, requestId: input.request.requestId });
      assert.deepEqual(saved.cachedResult, results.get(input.request.requestId));
      assert.ok(Object.isFrozen(saved.cachedResult));
      const result = inspectStoredResponse(stopped, input.request, payment);
      assert.deepEqual(result.cachedResult, results.get(input.request.requestId));
      assert.equal(result.mayDispatchService, false);
    }
    const replay = stopped.readDurableExecutionPreparation({ ...runInput(1), expectedRevision: before.ledger.revision });
    assert.equal(replay.disposition, 'UNCHANGED');
    assert.deepEqual(replay.request.cachedResult, results.get('request.1'));
    assert.deepEqual(observations.slice(from), Array.from({ length: 307 }, () => ['BEGIN', 'COMMIT']).flat());
    assert.deepEqual(calls, effects);
    assert.equal(rowReads, 308);
    assert.equal(restores.callCount(), 1);
  } finally { stopped.close(); }

  // A new completion cannot consume a unit using a different execution's
  // receipt. Keep the committed fence and its held unit for reconciliation.
  const fresh = durableStore(t, 274n, {}, await issuedLedgerFixture(274n));
  const prepared = fresh.prepare(3, 'other');
  const { executionId } = prepared.execution;
  const fenced = fresh.store.persistDurableExecutionFence({ expectedRevision: prepared.revision, executionId });
  const pending = fresh.store.getDurableLedgerSnapshot();
  const mismatch = { code: 'SERVICE_CREDIT_STORE_INVARIANT_VIOLATION' };
  assert.throws(() => fresh.store.completeDurableExecution({
    expectedRevision: fenced.revision, executionId, cachedResult: results.get('request.1'),
  }), mismatch);
  assert.equal(fresh.trace.at(-1), 'ROLLBACK');
  assert.equal(pending.ledger.state.grants[0].heldUnits, 1);
  assert.deepEqual(fresh.store.getDurableLedgerSnapshot(), pending);
  fresh.store.close();

  // Both the stored response and the execution commitment refer to the
  // first receipt. The ordinary store verifies their agreement on open.
  const { ledger, execution } = structuredClone(before);
  const history = execution.executionState.executions;
  const requests = ledger.state.requests;
  assert.equal(requests.at(-1).requestId, history.at(-1).request.requestId);
  requests.at(-1).cachedResult = { ...requests[0].cachedResult };
  history.at(-1).resultCommitment = history[0].resultCommitment;
  const reads = useDatabase({ state: ledger.state, ...execution });
  const reader = Store.openExistingReadOnly(readOnly);
  const readStart = reads.length;
  const first = runInput(requests[0].requestId.slice('request.'.length));
  const wrong = runInput(requests.at(-1).requestId.slice('request.'.length));
  const wrongKey = { grantId: grant.grantId, requestId: wrong.request.requestId };
  const expectedRevision = execution.revision;
  try {
    assert.deepEqual(inspectStoredResponse(reader, first.request, payment).cachedResult, requests[0].cachedResult);
    assert.throws(() => reader.getRequest(wrongKey), mismatch);
    assert.throws(() => inspectStoredResponse(reader, wrong.request, payment), mismatch);
    assert.throws(() => reader.getOriginalRequestExecutionSnapshot({ ...wrong.request, maxCostUnits: 2 }),
      { code: 'REQUEST_ID_CONFLICT' });
    assert.deepEqual(reader.readDurableExecutionPreparation({ ...wrong, expectedRevision: expectedRevision - 1 }),
      { disposition: 'STALE', revision: expectedRevision, request: null, execution: null });
    assert.throws(() => reader.readDurableExecutionPreparation({ ...wrong, expectedRevision }), mismatch);
  } finally { reader.close(); }
  assert.deepEqual(reads.slice(readStart), [
    'BEGIN', 'COMMIT', 'BEGIN', 'ROLLBACK', 'BEGIN', 'ROLLBACK', 'BEGIN', 'ROLLBACK',
    'BEGIN', 'COMMIT', 'BEGIN', 'ROLLBACK', 'close',
  ]);
  const writable = useDatabase({ readOnly: false, state: ledger.state, ...execution });
  const current = Store.openExisting(config);
  try {
    assert.equal(current.readOriginalFundingGrant(originalFunding(activation)).record.grantId, grant.grantId);
    assert.throws(() => current.getRequest(wrongKey), mismatch);
    assert.deepEqual(writable.slice(-4), ['BEGIN', 'COMMIT', 'BEGIN', 'ROLLBACK']);
  } finally { current.close(); }
  for (const confirmedClose of [true, false]) {
    const reads = useDatabase({
      readOnly: false, state: ledger.state, ...execution, onClose: confirmedClose ? undefined : () => {},
    });
    await checkReceiptRefusal(config, selection, read, reads, confirmedClose);
    assert.deepEqual(calls, effects);
    assert.equal(started.length, 100);
  }
});

async function checkReceiptRefusal(config, selection, read, reads, confirmedClose) {
  const { admitRecordedIssuedProviderStore, createIssuedProviderStoreOwner, startIssuedProviderForControl } =
    await import('../src/issued-provider-store-owner.js');
  const { issuedProviderCliDataFixture } = await import('../qualification/issued-provider-cli.behavior.mjs');
  const F = Object.freeze;
  const stores = createIssuedProviderStoreOwner({
    methods: F(['inspectOriginalCommittedServiceGrant']),
    port: F({
      claim: F(() => 'CLAIMED'),
      openServiceStore: F(() => admitRecordedIssuedProviderStore(Store.openExisting(config), selection, read)),
      openIntakeStore: F(() => assert.fail('unexpected intake')),
      openProvider: F(() => assert.fail('unexpected provider')),
      closeIntakeStore: F(() => assert.fail('unexpected intake close')),
      closeServiceStore: F(reader => reader.close()),
      release: F(() => { reads.push('release'); }),
    }),
  });
  const control = issuedProviderCliDataFixture({
    mode: 'RECORDED',
    start: () => startIssuedProviderForControl(stores, F(() => {})),
    providerView: () => stores.snapshot(), closeProvider: () => stores.close(),
  });
  const refusal = await control.owner.run();
  assert.equal(refusal.status, confirmedClose ? 'INPUT_REFUSED' : 'HELD');
  assert.equal(refusal.exitCode, confirmedClose ? 1 : 4);
  assert.deepEqual(control.s.trace, confirmedClose
    ? ['start', 'provider-close', 'aux-close', 'channel-close']
    : ['start', 'provider-close', 'channel-close']);
  assert.deepEqual(control.s.writes, []);
  assert.equal(stores.snapshot().intakeOpenCalls, 0);
  assert.equal(stores.snapshot().providerOpenCalls, 0);
  assert.equal(stores.snapshot().held, !confirmedClose);
  assert.equal(stores.snapshot().released, confirmedClose);
  if (!confirmedClose) assert.throws(() => Store.openExisting(config), quarantined);
  // Open validation, one compound read, one close attempt, no retry or write.
  assert.deepEqual(reads.filter(event => !String(event).startsWith('PRAGMA ')),
    [['open', config.databasePath], 'BEGIN', 'COMMIT', 'BEGIN', 'COMMIT', 'close', ...(confirmedClose ? ['release'] : [])]);
}

test('100 durable calls validate each read and each changed ledger once, including exact replay', t => {
  const { store, calls, prepare, runInput, trace, config } = durableStore(t, 251n);
  const restores = t.mock.method(InMemoryServiceCreditModel, 'fromState').mock;
  function countRestores() {
    const count = restores.callCount();
    restores.resetCalls();
    return count;
  }
  const counts = { prepare: 0, fence: 0, complete: 0 };
  const initialHashes = hashes.resultHashes;
  let revision = 1;
  for (let id = 1; id <= 100; id++) {
    const start = hashes.resultHashes;
    const earlier = id - 1;
    const prepared = prepare(revision, id);
    assert.equal(hashes.resultHashes - start, earlier);
    counts.prepare += countRestores();
    const { executionId } = prepared.execution;
    const fenced = store.persistDurableExecutionFence({ expectedRevision: prepared.revision, executionId });
    assert.equal(hashes.resultHashes - start, 2 * earlier);
    counts.fence += countRestores();
    const completed = store.completeDurableExecution({
      expectedRevision: fenced.revision, executionId,
      cachedResult: { statusCode: 200, contentType: 'application/json', resultCode: `completed.${id}` },
    });
    counts.complete += countRestores();
    assert.equal(hashes.resultHashes - start, 3 * earlier + 2);
    assert.equal(completed.winner, 'SUCCEEDED');
    revision = completed.revision;
  }
  assert.equal(revision, 301);
  // Three fresh reads per original. Each validates every earlier success.
  // Completion also hashes its input and the new linked result independently.
  assert.equal(hashes.resultHashes - initialHashes, 3 * 100 * 99 / 2 + 2 * 100);
  const replay = prepare(revision, 1);
  assert.equal(replay.disposition, 'UNCHANGED');
  const repeated = store.completeDurableExecution({
    expectedRevision: revision, executionId: replay.execution.executionId,
    cachedResult: { statusCode: 200, contentType: 'application/json', resultCode: 'completed.1' },
  });
  assert.equal(repeated.disposition, 'UNCHANGED');
  assert.equal(repeated.revision, revision);
  assert.equal(repeated.request.cachedResult.resultCode, 'completed.1');
  const replays = countRestores();
  assert.throws(() => store.completeDurableExecution({
    expectedRevision: revision, executionId: replay.execution.executionId,
    cachedResult: { statusCode: 200, contentType: 'application/json', resultCode: 'completed.2' },
  }), { code: 'SERVICE_CREDIT_STORE_EXECUTION_CONFLICT' });
  assert.equal(trace.at(-1), 'ROLLBACK');
  const snapshot = store.getDurableLedgerSnapshot();
  const { ledger, execution } = snapshot;
  assert.equal(ledger.revision, revision);
  assert.equal(ledger.state.grants.length, 1);
  assert.equal(ledger.state.requests.length, 100);
  assert.equal(execution.executionState.executions.length, 100);
  const [grant] = ledger.state.grants;
  assert.deepEqual([grant.availableUnits, grant.heldUnits, grant.consumedUnits], [25, 0, 100]);
  assert.deepEqual(calls, { now: 300, price: 100 });
  assert.equal(trace.filter(event => event === 'update').length, 301);
  assert.deepEqual({ ...counts, replays }, { prepare: 200, fence: 100, complete: 200, replays: 2 });
  store.close();
  const reopened = Store.openExisting(config);
  t.after(() => reopened.close());
  const readStart = trace.length;
  for (let id = 100; id > 0; id--) {
    const inspected = inspectStoredResponse(reopened, runInput(id).request);
    assert.equal(inspected.requestId, `request.${id}`);
    assert.equal(inspected.cachedResult.resultCode, `completed.${id}`);
    assert.equal(inspected.source, 'BACKEND_CACHE');
    assert.equal(inspected.responseJson, null);
    assert.equal(inspected.localReconciliationRequired, true);
    assert.equal(inspected.mayDispatchService, false);
  }
  assert.equal(trace.slice(readStart).filter(event => event === 'BEGIN').length, 100);
  assert.equal(trace.slice(readStart).includes('BEGIN IMMEDIATE'), false);
  assert.equal(trace.slice(readStart).includes('update'), false);
  assert.deepEqual(reopened.getDurableLedgerSnapshot(), snapshot);
  assert.deepEqual(calls, { now: 300, price: 100 });
});

test('a retained execution cannot authorize a changed cached result in the proposed write', t => {
  const { store, trace, prepare } = durableStore(t, 285n);
  const first = prepare(1, 'middle');
  const { executionId } = first.execution;
  const fenced = store.persistDurableExecutionFence({ expectedRevision: first.revision, executionId });
  const completed = store.completeDurableExecution({
    expectedRevision: fenced.revision, executionId,
    cachedResult: { statusCode: 200, contentType: 'application/json', resultCode: 'first' },
  });
  const before = store.getDurableLedgerSnapshot();
  // Inject a valid model export with a different prior result after inserting
  // a new request ahead of it. Only the execution link contradicts that result.
  const original = InMemoryServiceCreditModel.prototype.exportState;
  let injected = false;
  const exporter = t.mock.method(InMemoryServiceCreditModel.prototype, 'exportState', function () {
    const state = original.call(this);
    if (injected || state.requests.length !== 2) return state;
    const altered = structuredClone(state);
    assert.equal(altered.requests[1].requestId, 'request.middle');
    altered.requests[1].cachedResult.resultCode = 'other';
    injected = true;
    return altered;
  });
  try {
    assert.throws(() => prepare(completed.revision, 'ahead'), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
    assert.equal(injected, true);
    assert.deepEqual(trace.slice(-2), ['BEGIN IMMEDIATE', 'ROLLBACK']);
  } finally { exporter.mock.restore(); }
  assert.deepEqual(store.getDurableLedgerSnapshot(), before);
  assert.equal(prepare(completed.revision, 'ahead').disposition, 'APPLIED');
});

test('a new writer transaction rechecks old results even at the same revision', t => {
  const { store, config, prepare, runInput, calls } = durableStore(t, 286n);
  const first = prepare(1, 'first');
  const { executionId } = first.execution;
  const fenced = store.persistDurableExecutionFence({ expectedRevision: first.revision, executionId });
  store.completeDurableExecution({
    expectedRevision: fenced.revision, executionId,
    cachedResult: { statusCode: 200, contentType: 'application/json', resultCode: 'first' },
  });
  const { ledger, execution } = store.getDurableLedgerSnapshot();
  store.close();
  const effects = { ...calls };
  const changed = structuredClone(ledger.state);
  changed.requests[0].cachedResult.resultCode = 'other';
  const replacement = storedEnvelope(changed, execution.executionState, execution.revision);
  let replace = false;
  const trace = useDatabase({
    readOnly: false, compoundWrites: true, state: ledger.state, ...execution,
    observe: text => replace ? replacement : text,
  });
  const writer = Store.openExisting(config);
  try {
    const replay = { expectedRevision: execution.revision, ...runInput('first') };
    assert.equal(writer.prepareDurableExecution(replay).disposition, 'UNCHANGED');
    replace = true;
    assert.throws(() => writer.prepareDurableExecution({
      expectedRevision: execution.revision, ...runInput('second'),
    }), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
    assert.deepEqual(trace.slice(-2), ['BEGIN IMMEDIATE', 'ROLLBACK']);
    assert.ok(!trace.includes('update'));
    assert.deepEqual(calls, effects);
    replace = false;
    assert.equal(writer.prepareDurableExecution(replay).request.cachedResult.resultCode, 'first');
  } finally { writer.close(); }
});

function completeLive(store, expectedRevision, input, resultCode) {
  const prepared = store.prepareDurableExecution({ expectedRevision, ...input });
  assert.equal(prepared.disposition, 'APPLIED');
  const { executionId } = prepared.execution;
  const fenced = store.persistDurableExecutionFence({ expectedRevision: prepared.revision, executionId });
  const done = store.completeDurableExecution({
    expectedRevision: fenced.revision, executionId,
    cachedResult: { statusCode: 200, contentType: 'application/json', resultCode },
  });
  assert.equal(done.winner, 'SUCCEEDED');
  return done.revision;
}

for (const revision of [1, 4, 5]) {
  test('a live ledger cannot charge a forgotten original again at revision ' + revision, t => {
    const row = {};
    const { store, runInput, calls, trace } = durableStore(t, 310n + BigInt(revision), {}, { row });
    const empty = JSON.parse(row.envelope);
    const input = runInput('first');
    assert.equal(completeLive(store, 1, input, 'paid'), 4);
    const charged = row.envelope;
    const effects = { ...calls };
    // No intervening lookup. The completed write itself must protect the debit.
    row.envelope = storedEnvelope(empty.ledgerState, empty.executionState, revision);
    trace.length = 0;
    assert.throws(() => store.prepareDurableExecution({ expectedRevision: revision, ...input }),
      { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
    assert.deepEqual(trace, ['BEGIN IMMEDIATE', 'ROLLBACK']);
    assert.deepEqual(calls, effects);
    row.envelope = charged;
    assert.throws(() => store.load(), quarantined);
  });
}

for (const change of ['same revision', 'different result', 'different key', 'different execution']) {
  test('a live ledger refuses an independently valid replacement with ' + change, t => {
    const row = {};
    const { store, config, runInput, trace, calls } = durableStore(t, 320n, {}, { row });
    const input = runInput('first');
    const revision = completeLive(store, 1, input, 'original');
    const writer = Store.openExisting(config);
    t.after(() => writer.close());
    const other = {};
    const alternate = durableStore(t, 321n, {}, { row: other });
    if (change === 'different execution') alternate.advance(1);
    const request = change === 'different key' ? alternate.runInput('second') : input;
    const code = change === 'different execution' ? 'original' : 'replacement';
    assert.equal(completeLive(alternate.store, 1, request, code), revision);
    const next = change === 'same revision' ? revision : revision + 1;
    if (next !== revision) alternate.store.claimDurableExecutionOwnership({ expectedRevision: revision });
    assert.equal(alternate.store.getDurableLedgerSnapshot().ledger.revision, next);
    // Each row and all of its internal links pass a new writer's checks.
    const effects = { ...calls };
    row.envelope = other.envelope;
    trace.length = 0;
    assert.throws(() => writer.getOriginalRequestExecutionSnapshot(input.request),
      { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
    assert.deepEqual(trace, ['BEGIN', 'ROLLBACK']);
    assert.deepEqual(calls, effects);
    assert.throws(() => writer.getDurableExecutionSnapshot(), quarantined);
  });
}

test('live writers accept a peer insert before the original and remember the peer debit', t => {
  const row = {};
  const { store, config, runInput, calls, trace } = durableStore(t, 322n, {}, { row });
  const original = runInput('middle');
  const first = completeLive(store, 1, original, 'first');
  const earlier = JSON.parse(row.envelope);
  const peer = Store.openExisting(config);
  t.after(() => peer.close());
  const second = completeLive(peer, first, runInput('ahead'), 'second');
  const effects = { ...calls };
  const replay = expectedRevision => store.prepareDurableExecution({ ...original, expectedRevision });
  assert.equal(replay(first).disposition, 'STALE');
  assert.equal(replay(second).request.cachedResult.resultCode, 'first');
  const { ledger } = store.getDurableLedgerSnapshot();
  assert.deepEqual(ledger.state.requests.map(r => r.requestId), ['request.ahead', 'request.middle']);
  assert.equal(ledger.state.grants[0].consumedUnits, 2);
  row.envelope = storedEnvelope(earlier.ledgerState, earlier.executionState, second + 1);
  trace.length = 0;
  assert.throws(() => replay(second + 1), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  assert.deepEqual(trace, ['BEGIN IMMEDIATE', 'ROLLBACK']);
  assert.deepEqual(calls, effects);
});

test('a live ledger retains its execution generation before the first request', t => {
  const row = {};
  const { store, trace } = durableStore(t, 327n, {}, { row });
  const other = durableStore(t, 328n, {}, { capacity: 99 });
  const { ledger, execution } = other.store.getDurableLedgerSnapshot();
  assert.notEqual(execution.executionState.generation.generationId,
    store.getDurableExecutionSnapshot().executionState.generation.generationId);
  row.envelope = storedEnvelope(ledger.state, execution.executionState, execution.revision + 1);
  trace.length = 0;
  assert.throws(() => store.getDurableExecutionSnapshot(), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  assert.deepEqual(trace, ['BEGIN', 'ROLLBACK']);
});

test('a live ledger only remembers the result that committed after a rolled-back completion', t => {
  let refuse = true;
  const { store, prepare, trace, calls } = durableStore(t, 329n, {
    beforeCommit({ operation }) {
      if (refuse && operation === 'completeDurableExecution') throw new Error('declared rollback');
    },
  });
  const prepared = prepare(1, 'once');
  const { executionId } = prepared.execution;
  const { revision: expectedRevision } = store.persistDurableExecutionFence({
    expectedRevision: prepared.revision, executionId,
  });
  const finish = resultCode => store.completeDurableExecution({
    expectedRevision, executionId, cachedResult: { statusCode: 200, contentType: 'application/json', resultCode },
  });
  assert.throws(() => finish('aborted'), { code: 'SERVICE_CREDIT_STORE_CALLBACK_FAILED' });
  assert.deepEqual(trace.slice(-2), ['update', 'ROLLBACK']);
  refuse = false;
  const committed = finish('confirmed');
  assert.equal(committed.winner, 'SUCCEEDED');
  assert.equal(committed.revision, expectedRevision + 1);
  const replay = prepare(committed.revision, 'once');
  assert.equal(replay.disposition, 'UNCHANGED');
  assert.equal(replay.request.cachedResult.resultCode, 'confirmed');
  assert.equal(store.load().state.grants[0].consumedUnits, 1);
  assert.equal(calls.price, 1);
});

test('a live ledger cannot release a started request by recovering a previous preparation', t => {
  const row = {};
  const { store, prepare, calls, trace } = durableStore(t, 323n, {}, { row });
  const prepared = prepare(1, 'pending');
  const prior = JSON.parse(row.envelope);
  const fenced = store.persistDurableExecutionFence({
    expectedRevision: prepared.revision, executionId: prepared.execution.executionId,
  });
  const effects = { ...calls };
  const expectedRevision = fenced.revision + 1;
  row.envelope = storedEnvelope(prior.ledgerState, prior.executionState, expectedRevision);
  trace.length = 0;
  assert.throws(() => store.recoverDurableExecutionsAfterRestart({ expectedRevision }),
    { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  assert.deepEqual(trace, ['BEGIN IMMEDIATE', 'ROLLBACK']);
  assert.deepEqual(calls, effects);
});

test('a live ledger keeps a durable unknown sealed even when a peer row shows a success', t => {
  const row = {};
  const { store, prepare, runInput, calls, trace } = durableStore(t, 324n, {}, { row });
  const prepared = prepare(1, 'uncertain');
  const { executionId } = prepared.execution;
  const fenced = store.persistDurableExecutionFence({ expectedRevision: prepared.revision, executionId });
  const held = store.markDurableExecutionUnknown({
    expectedRevision: fenced.revision, executionId, reason: 'LOST_CONTROL',
  });
  const { ledger } = store.getDurableLedgerSnapshot();
  assert.equal(ledger.state.grants[0].heldUnits, 1);
  const alternate = durableStore(t, 325n);
  const revision = completeLive(alternate.store, 1, runInput('uncertain'), 'different');
  assert.equal(revision, held.revision);
  const replacement = alternate.store.getDurableLedgerSnapshot();
  assert.equal(replacement.execution.executionState.executions[0].executionId, executionId);
  row.envelope = storedEnvelope(replacement.ledger.state, replacement.execution.executionState, revision + 1);
  trace.length = 0;
  assert.throws(() => store.getDurableLedgerSnapshot(), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  assert.deepEqual(trace, ['BEGIN', 'ROLLBACK']);
  assert.equal(calls.price, 1);
});

test('a live ledger allows legacy reconciliation but keeps its result after durable initialization', t => {
  const { store, config, runInput } = durableStore(t, 326n);
  const state = store.load().state;
  store.close();
  const row = {};
  const trace = useDatabase({ readOnly: false, compoundWrites: true, state, row });
  const writer = Store.openExisting(config);
  t.after(() => writer.close());
  const { request } = runInput('before');
  const key = { grantId: request.grantId, requestId: request.requestId };
  const cachedResult = { statusCode: 200, contentType: 'application/json', resultCode: 'legacy' };
  writer.reserveRequest(request);
  writer.beginExecution(key);
  writer.markOutcomeUnknown(key);
  writer.reconcileRequest({ ...key, outcome: 'SUCCEEDED', cachedResult });
  const initialized = writer.initializeDurableExecution({
    expectedRevision: writer.load().revision, ledgerId: 'ledger.local', capacity: 100,
    policy: { policyId: 'execution.fixed', policyVersion: 1, maxDurationMs: 5_000 },
  });
  completeLive(writer, initialized.revision, runInput('after'), 'linked');
  assert.deepEqual(writer.getRequest(key).cachedResult, cachedResult);
  const current = JSON.parse(row.envelope);
  const legacy = current.ledgerState.requests.find(item => item.requestId === key.requestId);
  legacy.cachedResult.resultCode = 'changed';
  row.envelope = storedEnvelope(current.ledgerState, current.executionState, current.revision + 1);
  trace.length = 0;
  assert.throws(() => writer.getRequest(key), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  assert.deepEqual(trace, ['BEGIN', 'ROLLBACK']);
});

test('grant expiry compares the prior envelope and preserves the charged execution on a missed write', t => {
  const { store, config, prepare, advance, calls, runInput } = durableStore(t, 287n);
  const first = prepare(1, 'metered');
  const { executionId } = first.execution;
  const fence = store.persistDurableExecutionFence({ expectedRevision: first.revision, executionId });
  const cachedResult = { statusCode: 200, contentType: 'application/json', resultCode: 'first' };
  store.completeDurableExecution({ expectedRevision: fence.revision, executionId, cachedResult });
  const before = store.getDurableLedgerSnapshot();
  const { grantId } = before.ledger.state.grants[0];
  store.close();
  advance(10_000);
  for (const missUpdate of [true, false]) {
    const trace = useDatabase({
      readOnly: false, compoundWrites: true, state: before.ledger.state, ...before.execution, missUpdate,
    });
    const writer = Store.openExisting(config);
    try {
      const start = hashes.resultHashes;
      if (missUpdate) {
        assert.throws(() => writer.getGrant(grantId), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
        assert.deepEqual(trace.slice(-2), ['BEGIN IMMEDIATE', 'ROLLBACK']);
        assert.deepEqual(writer.getDurableLedgerSnapshot(), before);
        continue;
      }
      assert.equal(writer.getGrant(grantId).lifecycle, 'EXPIRED');
      assert.equal(hashes.resultHashes - start, 1);
      assert.deepEqual(trace.slice(-3), ['BEGIN IMMEDIATE', 'update', 'COMMIT']);
      const after = writer.getDurableLedgerSnapshot();
      assert.equal(after.ledger.revision, before.ledger.revision + 1);
      assert.equal(after.ledger.state.grants[0].consumedUnits, 1);
      assert.equal(after.ledger.state.grants[0].lifecycle, 'EXPIRED');
      assert.deepEqual(after.execution.executionState, before.execution.executionState);
      assert.deepEqual(inspectStoredResponse(writer, runInput('metered').request).cachedResult, cachedResult);
      assert.equal(calls.price, 1);
    } finally { writer.close(); }
  }
});

test('a rolled-back preparation cannot reach the next transaction or change deadline release', t => {
  let refuse = true;
  const { store, trace, prepare, advance, calls } = durableStore(t, 252n, {
    beforeCommit({ operation, changed }) {
      if (operation === 'prepareDurableExecution' && changed && refuse) throw new Error('declared rollback');
    },
  });
  const before = store.getDurableLedgerSnapshot();
  assert.equal(prepare(0, 1).disposition, 'STALE');
  assert.deepEqual(calls, { now: 0, price: 0 });
  assert.throws(() => prepare(1, 1), { code: 'SERVICE_CREDIT_STORE_CALLBACK_FAILED' });
  assert.deepEqual(trace.slice(-2), ['update', 'ROLLBACK']);
  assert.deepEqual(store.getDurableLedgerSnapshot(), before);
  refuse = false;
  advance(1_000);
  const prepared = prepare(1, 1);
  assert.equal(prepared.disposition, 'APPLIED');
  advance(1_000);
  const fence = store.persistDurableExecutionFence({
    expectedRevision: prepared.revision, executionId: prepared.execution.executionId,
  });
  assert.equal(fence.execution.terminalReason, 'DEADLINE_REACHED');
  const { ledger } = store.getDurableLedgerSnapshot();
  assert.equal(ledger.revision, 3);
  assert.equal(ledger.state.requests[0].state, 'FAILED_RELEASED');
  assert.deepEqual(ledger.state.grants, before.ledger.state.grants);
  assert.deepEqual(calls, { now: 3, price: 2 });
});

for (const [index, phase] of ['prepared', 'fenced', 'unknown'].entries()) {
  test(`reopening the committed memory envelope after ${phase} preserves release or hold`, t => {
    const { store, config, prepare, calls } = durableStore(t, 253n + BigInt(index));
    const prepared = prepare(1, 1);
    const { executionId } = prepared.execution;
    let expectedRevision = prepared.revision;
    if (phase !== 'prepared') {
      expectedRevision = store.persistDurableExecutionFence({ expectedRevision, executionId }).revision;
    }
    if (phase === 'unknown') {
      const unknown = store.markDurableExecutionUnknown({ expectedRevision, executionId, reason: 'LOST_CONTROL' });
      assert.equal(unknown.winner, 'OUTCOME_UNKNOWN');
      expectedRevision = unknown.revision;
    }
    store.close();
    const reopened = Store.openExisting(config);
    t.after(() => reopened.close());
    const recovery = reopened.recoverDurableExecutionsAfterRestart({ expectedRevision });
    assert.equal(recovery.disposition, phase === 'unknown' ? 'UNCHANGED' : 'APPLIED');
    assert.equal(recovery.noInvocationCount, phase === 'prepared' ? 1 : 0);
    assert.equal(recovery.outcomeUnknownCount, phase === 'fenced' ? 1 : 0);
    const { ledger } = reopened.getDurableLedgerSnapshot();
    const [grant] = ledger.state.grants;
    assert.equal(ledger.state.requests[0].state, phase === 'prepared' ? 'FAILED_RELEASED' : 'OUTCOME_UNKNOWN');
    assert.deepEqual([grant.availableUnits, grant.heldUnits, grant.consumedUnits],
      phase === 'prepared' ? [125, 0, 0] : [124, 1, 0]);
    assert.equal(calls.price, 1);
  });
}

const targetNs = 1_000_000_000n;
for (const [index, [stage, sample]] of [
  ['schedule', targetNs],
  ['revision', targetNs - 1n],
  ['revision', targetNs],
  ['revision', targetNs + 1n],
  ['revision', -1n],
  ['wake', targetNs],
].entries()) {
  test(`the final start check accounts for ${stage} delay at ${sample} ns`, async t => {
    let now = 0n;
    let armed = false;
    let cancellations = 0;
    let starts = 0;
    let wake;
    const { store, calls, trace, runInput } = durableStore(t, 260n + BigInt(index), {
      afterCommit({ operation }) {
        if (armed && operation === 'getDurableExecutionSnapshot' && stage === 'revision') now = sample;
      },
    });
    const owner = createOwner({
      store,
      deadlineRuntime: {
        monotonicNowNs() {
          if (stage === 'wake' && armed) {
            now = sample;
            wake();
          }
          return now + 1n;
        },
        schedule(callback) {
          wake = callback;
          armed = true;
          if (stage === 'schedule') now = sample;
          return callback;
        },
        cancel(handle) {
          assert.equal(handle, wake);
          armed = false;
          cancellations++;
        },
      },
      execute() { starts++; return { resultCode: 'done' }; },
    });
    const succeeded = sample >= 0n && sample < targetNs;
    const run = owner.run(runInput(1));
    if (sample < 0n) {
      await assert.rejects(run, { code: 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED' });
    } else {
      assert.equal((await run).status, succeeded ? 'SUCCEEDED' : 'OUTCOME_UNKNOWN');
    }
    await owner.close();
    assert.equal(starts, succeeded ? 1 : 0);
    assert.equal(cancellations, 1);
    assert.equal(armed, false);
    wake();
    const { ledger, execution } = store.getDurableLedgerSnapshot();
    const [grant] = ledger.state.grants;
    const [record] = execution.executionState.executions;
    assert.equal(ledger.revision, 4);
    assert.equal(trace.filter(event => event === 'update').length, 4);
    assert.equal(record.terminalClassification, succeeded ? 'SUCCEEDED' : 'OUTCOME_UNKNOWN');
    assert.equal(record.uncertaintyReason, succeeded ? null : sample < 0n ? 'LOST_CONTROL' : 'DEADLINE_EXPIRED');
    assert.deepEqual([grant.availableUnits, grant.heldUnits, grant.consumedUnits],
      succeeded ? [124, 0, 1] : [124, 1, 0]);
    assert.deepEqual(calls, { now: succeeded ? 3 : 2, price: 1 });
  });
}

test('a revision change while arming the deadline retires the owner before dispatch', async t => {
  const { store, config, runInput, trace } = durableStore(t, 266n);
  const other = Store.openExisting(config);
  t.after(() => other.close());
  let starts = 0;
  let cancellations = 0;
  let winner;
  const owner = createOwner({
    store,
    deadlineRuntime: {
      monotonicNowNs: () => 0n,
      schedule(callback) {
        other.recoverDurableExecutionsAfterRestart({ expectedRevision: 3 });
        winner = other.getDurableLedgerSnapshot();
        return callback;
      },
      cancel() { cancellations++; },
    },
    execute() { starts++; return { resultCode: 'late' }; },
  });
  const held = { code: 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED' };
  await assert.rejects(owner.run(runInput(1)), held);
  await assert.rejects(owner.run(runInput(2)), held);
  await owner.close();
  assert.equal(starts, 0);
  assert.equal(cancellations, 1);
  assert.equal(winner.ledger.revision, 4);
  assert.equal(winner.ledger.state.requests[0].state, 'OUTCOME_UNKNOWN');
  assert.equal(winner.ledger.state.grants[0].heldUnits, 1);
  assert.deepEqual(store.getDurableLedgerSnapshot(), winner);
  assert.equal(trace.filter(event => event === 'update').length, 4);
});

async function overlap(t, twoHolders) {
  const { store, config, runInput, trace, calls, otherGrant } =
    durableStore(t, twoHolders ? 271n : 267n, {}, { twoHolders });
  const other = Store.openExisting(config);
  t.after(() => other.close());
  const runtime = { monotonicNowNs: () => 0n, schedule: wake => wake, cancel() {} };
  const pending = Promise.withResolvers();
  const starts = [];
  const first = createOwner({
    store, deadlineRuntime: runtime,
    execute() { starts.push('first'); return pending.promise; },
  });
  const second = createOwner({
    store: other, deadlineRuntime: runtime,
    execute() { starts.push('second'); return { resultCode: 'second' }; },
  });
  const original = runInput(1);
  const next = twoHolders
    ? { ...original, request: { ...original.request, grantId: otherGrant.grantId } }
    : runInput(2);
  const running = first.run(original);
  try {
    const before = other.getDurableLedgerSnapshot();
    for (const grant of before.ledger.state.grants) {
      assert.equal(grant.heldUnits, grant.grantId === original.request.grantId ? 1 : 0);
    }
    assert.equal(before.execution.executionState.executions[0].fencePhase, 'MAY_HAVE_STARTED');
    const offset = trace.length;
    for (const input of [original, next]) {
      await assert.rejects(first.run(input), { code: 'SERVICE_CREDIT_DURABLE_OWNER_BUSY' });
      assert.deepEqual(await second.run(input), { status: 'RECOVERY_REQUIRED', cachedResult: null });
    }
    await assert.rejects(second.run({ ...original, selectedDurationMs: 999 }),
      { code: 'SERVICE_CREDIT_DURABLE_OWNER_CONFLICT' });
    assert.equal(trace.slice(offset).includes('BEGIN IMMEDIATE'), false);
    assert.deepEqual(other.getDurableLedgerSnapshot(), before);
    assert.deepEqual(starts, ['first']);
  } finally {
    pending.resolve({ resultCode: 'first' });
  }
  const winner = await running;
  assert.equal(winner.status, 'SUCCEEDED');
  assert.equal(winner.cachedResult.resultCode, 'first');
  const committed = store.getDurableLedgerSnapshot();
  assert.deepEqual(await second.run(original), { status: 'CACHED_SUCCESS', cachedResult: winner.cachedResult });
  assert.deepEqual(other.getDurableLedgerSnapshot(), committed);
  assert.deepEqual(starts, ['first']);
  const completed = await second.run(next);
  assert.equal(completed.status, 'SUCCEEDED');
  assert.equal(completed.cachedResult.resultCode, 'second');
  assert.deepEqual(await second.run(next), { status: 'CACHED_SUCCESS', cachedResult: completed.cachedResult });
  assert.deepEqual(await second.run(original), { status: 'CACHED_SUCCESS', cachedResult: winner.cachedResult });
  await assert.rejects(first.run(next), { code: 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED' });
  await first.close();
  await second.close();
  const { ledger } = other.getDurableLedgerSnapshot();
  assert.deepEqual(starts, ['first', 'second']);
  assert.equal(ledger.state.grants.length, twoHolders ? 2 : 1);
  for (const grant of ledger.state.grants) {
    assert.deepEqual([grant.availableUnits, grant.heldUnits, grant.consumedUnits],
      twoHolders ? [124, 0, 1] : [123, 0, 2]);
  }
  assert.equal(ledger.revision, 7);
  assert.equal(calls.price, 2);
  assert.equal(trace.filter(event => event === 'update').length, 7);
}

test('overlapping owners defer fresh work, replay the winner and charge only an explicit second original',
  t => overlap(t, false));
test('overlapping holders with the same request ID replay only their own result and debit',
  t => overlap(t, true));

test('a released pre-cutover request still occupies a ledger slot after durable setup', async t => {
  const { store, config, runInput, trace, calls, otherGrant } =
    durableStore(t, 272n, {}, { capacity: 2, maxRequests: 2, legacyRelease: true, twoHolders: true });
  let starts = 0;
  const execute = () => { starts++; return { resultCode: 'last.slot' }; };
  const deadlineRuntime = { monotonicNowNs: () => 0n, schedule: wake => wake, cancel() {} };
  const owner = createOwner({ store, execute, deadlineRuntime });
  const original = runInput(1);
  const successful = await owner.run(original);
  assert.equal(successful.status, 'SUCCEEDED');
  await owner.close();
  store.close();

  const reopened = Store.openExisting(config);
  t.after(() => reopened.close());
  const reader = createOwner({ store: reopened, execute, deadlineRuntime });
  t.after(() => reader.close());
  const before = reopened.getDurableLedgerSnapshot();
  assert.equal(before.ledger.state.requests.length, 2);
  assert.equal(before.execution.executionState.executions.length, 1);
  const effects = { ...calls };
  const offset = trace.length;
  const fresh = runInput(2);
  for (const input of [fresh, { ...fresh, request: { ...fresh.request, grantId: otherGrant.grantId } }]) {
    assert.deepEqual(await reader.run(input), { status: 'RECOVERY_REQUIRED', cachedResult: null });
  }
  assert.deepEqual(calls, effects);
  assert.deepEqual(await reader.run(original), { status: 'CACHED_SUCCESS', cachedResult: successful.cachedResult });
  await assert.rejects(reader.run({ ...original, selectedDurationMs: 999 }),
    { code: 'SERVICE_CREDIT_DURABLE_OWNER_CONFLICT' });
  const expectedRevision = before.ledger.revision;
  assert.throws(() => reopened.readDurableExecutionPreparation({ ...runInput('legacy'), expectedRevision }),
    { code: 'SERVICE_CREDIT_STORE_EXECUTION_INVALID_TRANSITION' });
  assert.deepEqual(trace.slice(offset).filter(sql => sql === 'BEGIN IMMEDIATE' || sql === 'update'), []);
  assert.throws(() => reopened.prepareDurableExecution({ ...fresh, expectedRevision }),
    { code: 'SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED' });
  assert.equal(starts, 1);
  assert.deepEqual(calls, effects);
  assert.deepEqual(reopened.getDurableLedgerSnapshot(), before);
});

for (const [state, inode, capacity] of [['sealed', 269n, 100], ['full', 270n, 1]]) {
  test(`a ${state} generation classifies both holders without requesting a writer`, async t => {
    const { store, config, runInput, trace, calls, otherGrant } =
      durableStore(t, inode, {}, { capacity, twoHolders: true });
    const runtime = { monotonicNowNs: () => 0n, schedule: wake => wake, cancel() {} };
    const original = runInput(1);
    let starts = 0;
    const execute = () => {
      starts++;
      if (state === 'sealed') throw new Error('declared outcome loss');
      return { resultCode: 'first.holder' };
    };
    const first = createOwner({ store, deadlineRuntime: runtime, execute });
    const outcome = await first.run(original);
    assert.equal(outcome.status, state === 'sealed' ? 'OUTCOME_UNKNOWN' : 'SUCCEEDED');
    await first.close();
    const before = store.getDurableLedgerSnapshot();
    const effects = { ...calls };
    assert.equal(before.execution.executionState.generation.state, state === 'sealed' ? 'SEALED' : 'OPEN');
    const charged = before.ledger.state.grants.find(row => row.grantId === original.request.grantId);
    assert.deepEqual([charged.availableUnits, charged.heldUnits, charged.consumedUnits],
      state === 'sealed' ? [124, 1, 0] : [124, 0, 1]);
    store.close();
    const reopened = Store.openExisting(config);
    t.after(() => reopened.close());
    const reader = createOwner({ store: reopened, deadlineRuntime: runtime, execute });
    t.after(() => reader.close());
    const offset = trace.length;
    const other = { ...original, request: { ...original.request, grantId: otherGrant.grantId } };
    const expectedRevision = before.execution.revision;
    assert.deepEqual(reopened.readDurableExecutionPreparation({ ...other, expectedRevision: expectedRevision - 1 }),
      { disposition: 'STALE', revision: expectedRevision, request: null, execution: null });
    assert.throws(() => reopened.readDurableExecutionPreparation({ ...other, expectedRevision }), {
      code: state === 'sealed' ? 'SERVICE_CREDIT_STORE_EXECUTION_GENERATION_SEALED' : 'SERVICE_CREDIT_STORE_CAPACITY_EXCEEDED',
    });
    for (const input of [runInput(2), other]) {
      assert.deepEqual(await reader.run(input), { status: 'RECOVERY_REQUIRED', cachedResult: null });
    }
    await assert.rejects(reader.run({ ...other, selectedDurationMs: 5_001 }),
      { code: 'SERVICE_CREDIT_DURABLE_OWNER_INVALID_INPUT' });
    await assert.rejects(reader.run({ ...original, selectedDurationMs: 999 }),
      { code: 'SERVICE_CREDIT_DURABLE_OWNER_CONFLICT' });
    assert.deepEqual(await reader.run(original), {
      status: state === 'sealed' ? 'OUTCOME_UNKNOWN' : 'CACHED_SUCCESS', cachedResult: outcome.cachedResult,
    });
    assert.deepEqual(reopened.getDurableLedgerSnapshot(), before);
    const second = before.ledger.state.grants.find(row => row.grantId === otherGrant.grantId);
    assert.deepEqual([second.availableUnits, second.heldUnits, second.consumedUnits], [125, 0, 0]);
    assert.equal(starts, 1);
    assert.deepEqual(calls, effects);
    assert.deepEqual(trace.slice(offset).filter(sql => sql === 'BEGIN IMMEDIATE' || sql === 'update'), []);
  });
}

test('pre-start cancellation failure keeps the debit held across replay by a new owner', async t => {
  const { store, config, runInput, calls, trace } = durableStore(t, 268n);
  let now = 0n;
  let starts = 0;
  let cancellations = 0;
  let wake;
  const execute = () => { starts++; return { resultCode: 'late' }; };
  const owner = createOwner({
    store, execute,
    deadlineRuntime: {
      monotonicNowNs: () => now,
      schedule(callback) { wake = callback; now = targetNs; return callback; },
      cancel() { cancellations++; throw new Error('declared cancellation failure'); },
    },
  });
  const original = runInput(1);
  const held = { code: 'SERVICE_CREDIT_DURABLE_OWNER_QUARANTINED' };
  await assert.rejects(owner.run(original), held);
  await assert.rejects(owner.run(original), held);
  let closed = false;
  owner.close().then(() => { closed = true; });
  const before = store.getDurableLedgerSnapshot();
  assert.equal(before.execution.executionState.executions[0].uncertaintyReason, 'LOST_CONTROL');
  assert.equal(before.ledger.state.grants[0].heldUnits, 1);
  const other = Store.openExisting(config);
  t.after(() => other.close());
  const reader = createOwner({
    store: other, execute,
    deadlineRuntime: { monotonicNowNs: () => now, schedule: callback => callback, cancel() {} },
  });
  const offset = trace.length;
  wake();
  assert.deepEqual(await reader.run(original), { status: 'OUTCOME_UNKNOWN', cachedResult: null });
  await reader.close();
  assert.equal(closed, false);
  assert.equal(trace.slice(offset).includes('BEGIN IMMEDIATE'), false);
  assert.deepEqual(other.getDurableLedgerSnapshot(), before);
  assert.deepEqual([starts, cancellations, calls.price], [0, 1, 1]);
});

for (const [index, [label, onClose]] of [
  ['throws', () => { throw new Error('declared close failure'); }],
  ['returns another value', release => { release(); return false; }],
  ['leaves the handle open', () => {}],
].entries()) {
  test(`close that ${label} holds both the path and file identity`, () => {
    const config = configuration(`held-${index}`, BigInt(20 + index));
    const sameFile = configuration(`relocated-${index}`, BigInt(20 + index));
    const trace = useDatabase({ onClose });
    const store = Store.openExistingReadOnly(config);
    assert.throws(() => store.close(), closeFailed);
    assert.throws(() => store.close(), closeFailed);
    assert.throws(() => store.load(), { code: 'SERVICE_CREDIT_STORE_CLOSED' });
    files.set(config.databasePath, BigInt(30 + index));
    assertBlocked(config);
    assert.throws(() => Store.openExisting(sameFile), quarantined);
    assert.throws(() => Store.openExistingReadOnly(sameFile), quarantined);
    assert.equal(trace.filter(event => Array.isArray(event)).length, 1);
    assert.equal(trace.filter(event => event === 'close').length, 1);
  });
}

test('a connection settings failure only releases the frame after a checked close', () => {
  const config = configuration('setup', 40n);
  const trace = useDatabase({ failAt: ['PRAGMA journal_mode'], onClose() {} });
  assert.throws(() => Store.openExistingReadOnly(config), closeFailed);
  assertBlocked(config);
  assert.equal(trace.filter(event => event === 'close').length, 1);
});

test('a validation failure with a clean rollback and close permits reopening', () => {
  const config = configuration('validation', 50n);
  const trace = useDatabase({ failAt: ['PRAGMA integrity_check'] });
  assert.throws(() => Store.openExistingReadOnly(config), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  assert.deepEqual(trace.slice(-2), ['ROLLBACK', 'close']);
  useDatabase();
  Store.openExistingReadOnly(config).close();
});

test('failed rollback holds the active transaction without retrying rollback or close', () => {
  const config = configuration('rollback', 60n);
  const trace = useDatabase({ failAt: ['PRAGMA integrity_check', 'ROLLBACK'] });
  assert.throws(() => Store.openExistingReadOnly(config), closeFailed);
  assertBlocked(config);
  assert.equal(trace.filter(event => event === 'ROLLBACK').length, 1);
  assert.equal(trace.includes('close'), false);
});

test('an uncertain close after a failed commit is attempted only once during open', () => {
  const config = configuration('commit', 70n);
  const trace = useDatabase({ failAt: ['COMMIT'], onClose() {} });
  assert.throws(() => Store.openExistingReadOnly(config), closeFailed);
  assertBlocked(config);
  assert.deepEqual(trace.slice(-3), ['COMMIT', 'ROLLBACK', 'close']);
  assert.equal(trace.filter(event => event === 'close').length, 1);
});

test('a changed ledger generation retires the reader even if its original identity returns', () => {
  const config = configuration('changed', 80n);
  const trace = useDatabase();
  const store = Store.openExistingReadOnly(config);
  const begins = trace.filter(event => event === 'BEGIN').length;

  files.set(config.databasePath, 81n);
  assert.throws(() => store.load(), { code: 'SERVICE_CREDIT_STORE_UNSAFE_FILE' });
  files.set(config.databasePath, 80n);
  assert.throws(() => store.load(), { code: 'SERVICE_CREDIT_STORE_CLOSED' });
  assert.equal(trace.filter(event => event === 'BEGIN').length, begins);
  assert.equal(trace.filter(event => event === 'close').length, 1);
});

test('a stopped reader refuses a different valid revision before projecting either history', () => {
  const config = configuration('revision-change', 281n);
  const next = storedEnvelope(ledgerState, null, 2);
  let changed = false;
  const trace = useDatabase({ revision: 1, observe: text => changed ? next : text });
  const reader = Store.openExistingReadOnly(config);
  try {
    changed = true;
    assert.throws(() => reader.getDurableLedgerSnapshot(), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
    changed = false;
    assert.throws(() => reader.load(), quarantined);
    assert.deepEqual(trace.slice(-2), ['BEGIN', 'ROLLBACK']);
  } finally { reader.close(); }
});

test('a stopped reader compares the row itself, even with the opening checksum and revision', () => {
  const config = configuration('same-checksum', 283n);
  let changed = false;
  const trace = useDatabase({
    observe: text => changed ? text.replace('"grants":[]', '"grants":{}') : text,
    onClose() {},
  });
  const reader = Store.openExistingReadOnly(config);
  changed = true;
  assert.throws(() => reader.getDurableExecutionSnapshot(), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  changed = false;
  assert.throws(() => reader.getDurableLedgerSnapshot(), quarantined);
  assert.deepEqual(trace.slice(-2), ['BEGIN', 'ROLLBACK']);
  assert.throws(() => reader.close(), closeFailed);
  assert.throws(() => reader.close(), closeFailed);
  assert.equal(trace.filter(sql => sql === 'close').length, 1);
  assertBlocked(config);
});

test('live and stopped receipt lookup select the exact offer ID and numeric version', t => {
  const otherOffers = [['alpha', 10], ['offer', 1], ['offer', 2], ['offer', 11], ['zulu', 10]]
    .map(([offerId, offerVersion]) => ({ offerId, offerVersion, costPolicyId: 'execution-receipt-unit-v1' }));
  const { store, config, runInput, prepare } = durableStore(t, 284n, {}, { offerVersion: 10, otherOffers });
  const prepared = prepare(1, 'original');
  const { executionId } = prepared.execution;
  const fenced = store.persistDurableExecutionFence({ expectedRevision: prepared.revision, executionId });
  const cachedResult = { statusCode: 200, contentType: 'application/json', resultCode: 'generic' };
  store.completeDurableExecution({ expectedRevision: fenced.revision, executionId, cachedResult });
  const original = runInput('original');
  assert.deepEqual(inspectStoredResponse(store, original.request).cachedResult, cachedResult);
  const { ledger, execution } = store.getDurableLedgerSnapshot();
  store.close();
  const { testHooks, ...options } = config;
  useDatabase({ state: ledger.state, ...execution });
  const reader = Store.openExistingReadOnly(options);
  try {
    for (const offer of ledger.state.offers) {
      const { offerId, offerVersion } = offer;
      assert.deepEqual(reader.getOffer({ offerId, offerVersion }), offer);
    }
    assert.equal(reader.getOffer({ offerId: 'offer', offerVersion: 9 }), null);
    const { grantId, requestId } = original.request;
    assert.deepEqual(reader.getRequest({ grantId, requestId }).cachedResult, cachedResult);
    assert.deepEqual(inspectStoredResponse(reader, original.request).cachedResult, cachedResult);
    const replay = reader.readDurableExecutionPreparation({ ...original, expectedRevision: execution.revision });
    assert.equal(replay.disposition, 'UNCHANGED');
    assert.deepEqual(replay.request.cachedResult, cachedResult);
  } finally { reader.close(); }
});

test('a stopped reader binds the entire result history even at an unchanged revision', t => {
  const { store, config, runInput, prepare, calls } = durableStore(t, 282n);
  const prepared = prepare(1, 'first');
  const { executionId } = prepared.execution;
  const fenced = store.persistDurableExecutionFence({ expectedRevision: prepared.revision, executionId });
  store.completeDurableExecution({
    expectedRevision: fenced.revision, executionId,
    cachedResult: { statusCode: 200, contentType: 'application/json', resultCode: 'result.a' },
  });
  const { ledger, execution } = store.getDurableLedgerSnapshot();
  store.close();
  const { testHooks, ...options } = config;
  const effects = { ...calls };
  const changed = structuredClone({ ledger, execution });
  const cached = changed.ledger.state.requests[0].cachedResult;
  cached.resultCode = 'result.b';
  changed.execution.executionState.executions[0].resultCommitment = 'sha256:' + createHash('sha256')
    .update('zenon-x402:service-credit-sqlite-result-v1\0').update(canonicalJson(cached)).digest('hex');
  const next = storedEnvelope(changed.ledger.state, changed.execution.executionState, execution.revision);
  assert.equal(next.length, storedEnvelope(ledger.state, execution.executionState, execution.revision).length);
  const original = runInput('first');
  const key = { grantId: original.request.grantId, requestId: original.request.requestId };
  for (const lookup of [
    reader => reader.load(), reader => reader.getMetadata(), reader => reader.getDurableExecutionSnapshot(),
    reader => reader.getDurableLedgerSnapshot(), reader => reader.getOriginalRequestExecutionSnapshot(original.request),
    reader => reader.getOffer({ offerId: 'offer', offerVersion: 1 }),
    reader => reader.getActivation(ledger.state.grants[0].activationId),
    reader => reader.readOriginalFundingGrant({}),
    reader => reader.getRequest(key), reader => reader.readDurableExecutionPreparation({
      expectedRevision: execution.revision, ...original,
    }),
  ]) {
    let replacement = false;
    const trace = useDatabase({ ...execution, state: ledger.state, observe: text => replacement ? next : text });
    const reader = Store.openExistingReadOnly(options);
    try {
      assert.equal(inspectStoredResponse(reader, original.request).cachedResult.resultCode, 'result.a');
      replacement = true;
      assert.throws(() => lookup(reader), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
      replacement = false;
      assert.throws(() => reader.getMetadata(), quarantined);
      assert.deepEqual(trace.slice(-2), ['BEGIN', 'ROLLBACK']);
    } finally { reader.close(); }
  }
  // Each revision is internally consistent on its own.
  useDatabase({ ...changed.execution, state: changed.ledger.state });
  const fresh = Store.openExistingReadOnly(options);
  try { assert.equal(inspectStoredResponse(fresh, original.request).cachedResult.resultCode, 'result.b'); }
  finally { fresh.close(); }
  assert.deepEqual(calls, effects);
});

test('a rollback journal retires the reader and an uncertain close retains ownership', () => {
  const config = configuration('journal', 90n);
  const journal = `${config.databasePath}-journal`;
  const trace = useDatabase({ onClose() {} });
  const store = Store.openExistingReadOnly(config);

  files.set(journal, 91n);
  assert.throws(() => store.load(), { code: 'SERVICE_CREDIT_STORE_UNSAFE_FILE' });
  files.delete(journal);
  assert.throws(() => store.load(), { code: 'SERVICE_CREDIT_STORE_CLOSED' });
  assert.throws(() => store.close(), closeFailed);
  assertBlocked(config);
  assert.equal(trace.filter(event => event === 'close').length, 1);
});

test('a failed writable validation releases the ledger after rollback and confirmed close', () => {
  const config = configuration('writer-validation', 100n);
  const trace = useDatabase({ readOnly: false, failAt: ['PRAGMA integrity_check'] });
  assert.throws(() => Store.openExisting(config), { code: 'SERVICE_CREDIT_STORE_CORRUPT' });
  assert.deepEqual(trace.slice(-2), ['ROLLBACK', 'close']);
  const reopened = useDatabase({ readOnly: false });
  const writer = Store.openExisting(config);
  writer.close();
  writer.close();
  assert.equal(reopened.filter(event => event === 'close').length, 1);
});

test('uncertain writable setup or close retains the ledger path and the original file', () => {
  for (const [index, stage] of ['connection', 'validation', 'close'].entries()) {
    const inode = BigInt(101 + index);
    const config = configuration(`writer-held-${stage}`, inode);
    const alias = configuration(`writer-renamed-${stage}`, inode);
    const failAt = stage === 'connection' ? ['PRAGMA journal_mode']
      : stage === 'validation' ? ['PRAGMA integrity_check'] : [];
    const trace = useDatabase({ readOnly: false, failAt, onClose() {} });
    if (stage === 'close') {
      const writer = Store.openExisting(config);
      assert.throws(() => writer.close(), closeFailed);
      assert.throws(() => writer.close(), closeFailed);
    } else {
      assert.throws(() => Store.openExisting(config), closeFailed);
    }
    assert.throws(() => Store.openExisting(alias), quarantined);
    assert.throws(() => Store.migrateExisting(alias), quarantined);
    assert.throws(() => Store.openExistingReadOnly(alias), quarantined);
    files.set(config.databasePath, inode + 100n);
    assertBlocked(config);
    assert.equal(trace.filter(Array.isArray).length, 1);
    assert.equal(trace.filter(event => event === 'close').length, 1);
  }
});

test('a migration with failed rollback holds the SQLite transaction without a second attempt', () => {
  const config = configuration('writer-migration-rollback', 110n);
  const trace = useDatabase({ readOnly: false, failAt: ['ROLLBACK'] });
  assert.throws(() => Store.migrateExisting(config), { code: 'SERVICE_CREDIT_STORE_ROLLBACK_FAILED' });
  assertBlocked(config);
  assert.equal(trace.filter(event => event === 'BEGIN IMMEDIATE').length, 1);
  assert.equal(trace.filter(event => event === 'ROLLBACK').length, 1);
  assert.equal(trace.includes('close'), false);
});

test('a writable post-commit error preserves its outcome and permits only a verified reopen', () => {
  for (const confirmed of [true, false]) {
    const base = configuration(`writer-commit-${confirmed}`, confirmed ? 111n : 112n);
    const config = { ...base, testHooks: { afterCommit() { throw new Error('declared acknowledgment failure'); } } };
    const trace = useDatabase({ readOnly: false, onClose: confirmed ? undefined : () => {} });
    assert.throws(() => Store.openExisting(config), { code: 'SERVICE_CREDIT_STORE_COMMIT_FAILED' });
    assert.deepEqual(trace.slice(-2), ['COMMIT', 'close']);
    if (confirmed) {
      useDatabase({ readOnly: false });
      Store.openExisting(base).close();
    } else {
      assertBlocked(base);
    }
    assert.equal(trace.filter(Array.isArray).length, 1);
    assert.equal(trace.filter(event => event === 'close').length, 1);
  }
});
