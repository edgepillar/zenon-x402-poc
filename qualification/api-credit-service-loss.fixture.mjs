// One issued exchange, retained across the writer/reader boundary on memory
// ports. Proof acceptance is declared. No socket, disk, key or real payment.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { consumeApiCreditFundingInspectionProfile as consume, decodeApiCreditFundingInspectionProfile as fundingOnly,
  decodeApiCreditPayerInspectionProfile as decode } from '../src/api-credit-funding-inspection-profile.js';
import { captureApiCreditFundingInspectionOutput as captureFunding, runApiCreditQuarantinedRequestInspection as inspectHeld }
  from '../src/api-credit-funding-inspection-owner.js';
import { runApiCreditFundingInspectionCoordinator as coordinate,
  runApiCreditRecordedResultInspectionCoordinator as coordinateResult } from '../src/api-credit-recovery-inspection-coordinator.js';
import { canonicalJson } from '../src/canonical.js';
import { prepareApiCreditServiceRecoveryInputs as prepare, prepareApiCreditStoppedServiceRecoveryInputs as stopped,
  prepareApiCreditInterruptedServiceRecoveryInputs as prepareInterrupted,
  prepareApiCreditRefusedServiceRecoveryInputs as prepareRefused,
  prepareApiCreditQuarantinedIssuedHistory as prepareHeldHistory,
  prepareApiCreditQuarantinedBatchHistory as prepareBatch,
  prepareApiCreditQuarantinedRequestInspection as quarantine,
  prepareApiCreditQuarantinedResultInspection as prepareHeldResult } from '../src/api-credit-prepare-service-recovery.js';
import { decodeApiCreditRecordedHistoryProfile, decodeApiCreditRecordedResultProfile as resultProfile,
  decodeApiCreditRecoveryInspectionProfile as ordinary, consumeApiCreditRecoveryInspectionProfile as consumeOrdinary } from '../src/api-credit-recovery-inspection-profile.js';
import { compareApiCreditServiceHistory, compareApiCreditIssuedHistory, compareApiCreditCleanProviderHistory,
  compareApiCreditProviderIssuedHistory, compareApiCreditProviderQuarantinedIssuedHistory,
  compareApiCreditQuarantinedIssuedHistory as compareHeld } from '../src/api-credit-compare-funding-history.js';
import { purchasedGrantRecoveryFixture } from './purchased-grant-recovery.fixture.mjs';
import { createServiceCreditCustodiedBackendRecoveryCore } from '../src/service-credit-custodied-backend-recovery-core.js';
import { runServiceCreditRecordedHistoryInspectionOwner,
  runServiceCreditQuarantinedResultInspection as readHeldResult } from '../src/service-credit-recovery-inspection-owner.js';
import { createDurableServiceCreditExecutionOwner } from '../src/service-credit-durable-execution-owner.js';
import { Store, useDatabase } from './service-credit-ledger-memory.fixture.mjs';
import { files, payerRecoveryFixture } from './payer-recovery.fixture.mjs';
import { captureApiCreditLedgerAcceptanceSelection, readApiCreditAcceptanceLedger } from './api-credit-linux-ledger-contract.mjs';
import { providerLedgerPorts } from './api-credit-linux-ledger-probe.mjs';
import { fundingComparisonFrames, payerReceipt } from './compare-funding-history.cases.mjs';
import { readProviderGrant } from './api-credit-issued-ledger-session.fixture.mjs';

const F = Object.freeze;
function forbidden() { assert.fail('unexpected dispatch, execution, clock or pricing'); }

async function inspect(pair, payer, originals, backend) {
  let reads = 0, checks = 0, closes = 0;
  const ports = F({
    openBackend: F(manifest => {
      assert.equal(manifest.backendDatabasePath, backend.databasePath);
      return Store.openExistingReadOnly({ databasePath: manifest.backendDatabasePath,
        allowedRoot: manifest.allowedRoot, ...manifest.backendLimits, deriveCost: forbidden, now: forbidden });
    }),
    openPayer: F(async (manifest, store) => {
      const local = payer.clients.openServiceCreditCustodiedSqlitePairedHistoryV6({
        databasePath: manifest.payerDatabasePath, allowedRoot: manifest.allowedRoot,
        fundingResourceUrl: manifest.fundingResourceUrl, custodyPolicy: manifest.custodyPolicy,
        selectedGrantId: manifest.selectedGrantId, deadlineMs: manifest.deadlineMs, requestImpl: forbidden,
      });
      const reader = F({
        readExactOriginal: F((envelope, expected) => {
          const original = originals[reads++];
          assert.equal(envelope.rawHeaders[1], original.authorizationHeader);
          assert.deepEqual(expected, JSON.parse(original.originalRequestJson));
          const { revision, request, execution } = store.getOriginalRequestExecutionSnapshot(expected);
          assert.equal(revision, 303);
          assert.equal(request.state, 'SUCCEEDED');
          assert.equal(execution.terminalClassification, 'SUCCEEDED');
          return F({ status: 'CACHED_SUCCESS', revision, originalRequest: request, execution,
            cachedResult: request.cachedResult, executionAuthorized: false, paymentAuthorized: false,
            signingAuthorized: false, deliveryStatus: 'NOT_ESTABLISHED' });
        }),
        close: F(() => {}),
      });
      return createServiceCreditCustodiedBackendRecoveryCore(local, reader, manifest.selectedGrantId,
        'PAYER_OWNED_BACKEND_BORROWED', false, true, true, true);
    }),
    readFunding: F((store, grantId, paymentHash) => {
      checks++;
      return store.getStoppedGrantAccountingSnapshot(grantId, paymentHash);
    }),
    closeBackend: F(store => {
      assert.equal(payer.trace.at(-1), 'close');
      store.close();
      closes++;
    }),
  });
  const profiles = decodeApiCreditRecordedHistoryProfile(pair.recordedHistoryText);
  const results = await runServiceCreditRecordedHistoryInspectionOwner({ profiles, ports, requireOpening: F(() => {}) });
  assert.deepEqual([reads, checks, closes, results.length], [100, 100, 1, 100]);
  return results;
}

function checkCleanHistory(text, report) {
  const matched = compareApiCreditCleanProviderHistory(text);
  assert.deepEqual(matched, { ...report, cleanServiceTranscript: {
    originalReplies: 100, exactReplayPosition: 1, replayDispatchRequested: false,
    recordedHistoryInput: 'MATCHED', G1Acceptance: 'NOT_ESTABLISHED',
  } });
  assert.ok(Object.isFrozen(matched) && Object.isFrozen(matched.cleanServiceTranscript));
  assert.doesNotMatch(canonicalJson(matched), /sha256:|[0-9a-f]{64}|requestId|grantId|ServiceCredit |\.sqlite/);

  const frames = text.slice(0, -1).split('\n');
  assert.equal(frames.length, 211);
  assert.ok(frames.map(JSON.parse).map(canonicalJson).join('\n') + '\n' === text);
  const reject = raw => assert.throws(() => compareApiCreditCleanProviderHistory(raw),
    { name: 'TypeError', message: 'FUNDING_HISTORY_COMPARISON_UNAVAILABLE' });
  reject(text.slice(0, -1));
  reject(text + '\n');
  reject(frames.toSpliced(206, 1).join('\n') + '\n');
  reject('x'.repeat(3 * 1024 * 1024));
  const change = edit => {
    const rows = frames.map(JSON.parse);
    edit(rows);
    reject(rows.map(canonicalJson).join('\n') + '\n');
  };
  // An otherwise valid replay of the second request must not pass as the
  // first. Keep its own proof, cached receipt and command correlation.
  change(rows => {
    rows[105].input = rows[6].input;
    rows[206].result = { ...rows[107].result, replayed: true, newDispatchRequested: false };
  });
  change(rows => { rows[105].operation = rows[206].operation = 'submitService'; });
  change(rows => { rows[105].id = rows[206].id = rows[5].id; });
  change(rows => { rows[206].result.newDispatchRequested = true; });
  change(rows => {
    const { resultCode, responseJson } = rows[107].result;
    Object.assign(rows[206].result, { resultCode, responseJson });
  });
  change(rows => { Object.assign(rows[155].result, { replayed: true, newDispatchRequested: false }); });
  change(rows => { rows[105].input.authorizationHeader = rows[6].input.authorizationHeader; });
  change(rows => { rows[207].requests[49].authorizationHeader = rows[207].requests[50].authorizationHeader; });
  change(rows => { rows[1].ambiguityLatched = true; });
  change(rows => { rows[1].revision++; });
  change(rows => { rows[3].result.record.consumedUnits--; rows[3].result.record.availableUnits++; });
  change(rows => { Object.assign(rows[208][99], { responseJson: null, source: 'BACKEND_CACHE' }); });
  change(rows => { Object.assign(rows[208][99], { status: 'CACHED_SUCCESS', localReconciliationRequired: false }); });
  change(rows => { rows[210].result.executionCalls++; });
  change(rows => { rows[210].result.receiptCodesDigest = '0'.repeat(64); });
}

// Use the buyer's saved wires, the stopped rows and two real provider
// control replies on DATA ports. There is no second HTTP grant query.
export async function inspectStoppedProviderReceipts({ input, payer, row, backend, closeFrames }) {
  const { selection, recovery: { envelope, payerOptions } } = payer;
  const image = files.get(selection.databasePath), before = structuredClone(image), initial = row.envelope;
  const reopened = await payerRecoveryFixture(selection, { initialize: false, withClients: true });
  files.set(selection.databasePath, image);
  const pair = stopped(input.recoveryProfile, payer.issued, payer.delivered);
  assert.equal(pair.stoppedCommand.position, 1);
  assert.equal(pair.stoppedCommand.repeat, true);
  assert.equal(pair.stoppedCommand.replyPresent, true);
  const funding = payerReceipt(envelope.originalPayment, 'BOUND', {
    options: payerOptions, readSnapshot: F(() => reopened.readFunding(selection)),
  });
  const { limits } = JSON.parse(input.recoveryProfile).backendOptions;
  const trace = useDatabase({ row, reuse: true, busyTimeoutMs: limits.busyTimeoutMs });
  const store = Store.openExistingReadOnly({ ...backend, ...limits, deriveCost: forbidden, now: forbidden });
  let grant;
  try {
    grant = await readProviderGrant(payer.provider, identity => store.readOriginalFundingGrant(identity));
  } finally { store.close(); }
  const originals = payer.issued.trimEnd().split('\n').slice(0, 100).map(line => JSON.parse(line).input);
  const results = await inspect(pair, reopened, originals, backend);
  const text = [canonicalJson(envelope), canonicalJson(funding), ...grant, pair.serviceSelectionText,
    canonicalJson(results)].join('\n') + '\n' + closeFrames;
  const report = compareApiCreditProviderIssuedHistory(text);
  const { serviceHistory: history, recordedGrant: balance } = report;
  assert.deepEqual([balance.consumedUnits, balance.availableUnits, balance.heldUnits], [100, 0, 0]);
  assert.deepEqual([history.selectedRequests, history.cachedSuccesses, history.localResponses], [100, 100, 100]);
  assert.ok(history.observations.every(entry => entry.receiptMatch === 'MATCHED'));
  assert.equal(history.providerClose.executionCalls, 100);
  assert.equal(history.providerClose.orderedReceipts, 'MATCHED');
  assert.equal(report.providerRead.operation, 'READ_ORIGINAL_GRANT');
  assert.equal(report.serviceDelivery, 'NOT_ESTABLISHED');
  assert.equal(report.authority, 'NONE');
  const clean = [canonicalJson(envelope), canonicalJson(funding), ...grant, input.recoveryProfile,
    payer.issued.slice(0, -1), payer.delivered.slice(0, -1), pair.recordedHistoryText,
    canonicalJson(results), closeFrames].join('\n');
  checkCleanHistory(clean, report);
  assert.equal(trace.includes('update'), false);
  assert.equal(row.envelope, initial);
  assert.deepEqual(files.get(selection.databasePath), before);
  return clean;
}

async function requireQuarantine(input, payer, originals, quarantined, original) {
  const { cut } = payer;
  assert.equal(original.rows.original_custody_quarantines.length, 1);
  const active = payer.clients.openServiceCreditCustodiedSqlitePairedHistoryV6({
    ...JSON.parse(input.recoveryProfile).payerOptions, requestImpl: forbidden,
  });
  const { grantId, requestId } = originals.at(-1);
  const held = active.readOriginalRecoveryState({ grantId, requestId });
  assert.equal(held.uncertainty.custody, true);
  assert.equal(held.responseObservation, null);
  await assert.rejects(active.close(), /CHILD_OUTCOME_UNKNOWN/);
  assert.equal(active.snapshot().close.outcome, 'CHILD_UNKNOWN');
  assert.equal(active.snapshot().resource.phase, 'RELEASED');
  assert.deepEqual(quarantined, original);

  // A separate memory fixture starts from the earlier, unedited cut.
  // Never clear a quarantine to obtain a successful inspection.
  assert.equal(cut.rows.original_custody_quarantines?.length ?? 0, 0);
}

async function verifyPayerOutput(text, readSnapshot, trace, observation, changes) {
  for (const change of [null, ...changes]) {
    let closed = false;
    const lines = [];
    const ports = F({
      readProfile: F(async () => text),
      inspectOriginal: F(async (profile, requireOpening) => {
        try {
          const value = inspectHeld(F({ profile: consume(profile), readSnapshot, requireOpening }));
          return change === null ? value : F({ ...value, ...change });
        } finally { profile.release(); }
      }),
      writeResult: F(async line => { assert.equal(trace.at(-1), 'close'); lines.push(line); }),
      close: F(async () => { closed = true; }),
      inspect: F(() => F({ lifecycle: closed ? 'CLOSED' : 'OPEN', held: false, reading: false, writing: false })),
      clock: F(() => 0n), armTimer: F(() => ({})), cancelTimer: F(() => {}),
    });
    const result = await coordinate({ arguments: { mode: 'FUNDING_INSPECT', fundingInspectionFd: 3, outputFd: 6, bootstrapMs: 1000 }, ports });
    assert.equal(result.status, change === null ? 'CLOSED' : 'CLOSE_UNKNOWN');
    assert.deepEqual(lines, change === null ? [canonicalJson(observation) + '\n'] : []);
  }
}

// Reopen the later image, after the loss callback persisted the grant hold.
// No provider, command, credential or receipt port is available here.
export async function inspectQuarantinedOriginal(payer, firstProfile) {
  const { payerOptions, selection: config, cut } = payer;
  const image = files.get(config.databasePath), before = structuredClone(image);
  const { readQuarantined, readFundingAndHistory, trace, controls } = await payerRecoveryFixture(config, { initialize: false });
  files.set(config.databasePath, image);
  const issued = payer.issued.trimEnd().split('\n').map(line => JSON.parse(line).input);
  const { grantId, requestId, originalRequestJson } = issued[99];
  const frame = { fundingInspectionVersion: 2, payerOptions, originalPayment: payer.data.envelope.originalPayment, originalRequestJson };
  const question = quarantine(firstProfile, payer.issued, payer.delivered);
  assert.equal(JSON.stringify(question), '{}');
  const { fundingInspectionText: text } = question, key = { grantId, requestId };
  assert.equal(text, canonicalJson(frame));
  assert.throws(() => fundingOnly(text));
  assert.throws(() => decode(canonicalJson({ ...frame, originalRequestJson: originalRequestJson + ' ' })));
  assert.throws(() => decode(canonicalJson({ ...frame, authorizationHeader: issued[99].authorizationHeader })));
  assert.equal(trace.length, 0);
  const readSnapshot = F(p => {
    const { grantId, requestId } = p.original;
    return readQuarantined({ databasePath: p.databasePath, allowedRoot: p.allowedRoot,
      resourceUrl: p.fundingResourceUrl, custodyPolicy: p.custodyPolicy }, { grantId, requestId });
  });
  const local = (selection, read = readSnapshot) => {
    const token = decode(canonicalJson(selection));
    try { return inspectHeld(F({ profile: consume(token), readSnapshot: read, requireOpening: F(() => {}) })); }
    finally { token.release(); }
  };
  const observation = local(frame);
  assert.deepEqual(trace.filter(Array.isArray), [['open', config.databasePath, true]]);
  assert.deepEqual(trace.filter(e => ['BEGIN', 'COMMIT', 'close'].includes(e)), ['BEGIN', 'COMMIT', 'close']);
  assert.equal(observation.selectionDigest, createHash('sha256').update(text).digest('hex'));
  assert.equal(observation.custodyStatus, 'CUSTODY_OUTCOME_UNKNOWN');
  assert.equal(observation.quarantineScope, 'GRANT');
  assert.equal(observation.localStatus, 'BOUND');
  const funding = image.rows.payer_recovery_state[0];
  assert.equal(observation.revision, funding.revision);
  assert.equal(observation.ambiguityLatched, funding.ambiguity_latched === 1);
  assert.equal(observation.originalRequestMatched, true);
  assert.equal(observation.dispatchIntentPresent, true);
  assert.equal(observation.localResponsePresent, false);
  assert.equal(observation.serviceDelivery, 'NOT_ESTABLISHED');
  assert.equal(observation.providerServiceStatus, 'NOT_QUERIED');
  assert.equal(observation.spendingReservation, 'UNCHANGED');
  assert.equal(observation.authority, 'NONE');
  for (const [name, value] of Object.entries(observation)) if (name.startsWith('may')) assert.equal(value, false);
  for (const field of ['originalRequestJson', 'serializedCheckpoint', 'paymentHash', 'grantId', 'requestId', 'databasePath',
    'authorizationHeader', 'serviceResourceUrl', 'fundingResourceUrl']) assert.equal(Object.hasOwn(observation, field), false);
  assert.throws(() => captureFunding(observation));
  assert.throws(() => readFundingAndHistory(config));
  const request = JSON.parse(originalRequestJson);
  assert.throws(() => local({ ...frame, originalRequestJson: issued[0].originalRequestJson }));
  for (const change of [{ grantId: 'other' }, { requestId: 'other' }, { maxCostUnits: request.maxCostUnits + 1 }]) {
    assert.throws(() => local({ ...frame, originalRequestJson: JSON.stringify({ ...request, ...change }) }));
  }
  for (const change of [{ serializedCheckpoint: 'different' }, { custodyChecksum: 'different' }, { dispatchIntentPresent: false },
    { localResponsePresent: true }, { ambiguityLatched: null }, { status: 'OUTCOME_UNKNOWN' }]) {
    assert.throws(() => local(frame, F(p => F({ ...readSnapshot(p), ...change }))));
  }
  assert.deepEqual(image, before);
  files.set(config.databasePath, cut);
  assert.throws(() => readQuarantined(config, key));
  const noIntent = structuredClone(image);
  noIntent.rows.original_dispatch_intents = noIntent.rows.original_dispatch_intents.filter(row => row.request_id !== requestId);
  assert.equal(noIntent.rows.original_dispatch_intents.length, 99);
  files.set(config.databasePath, noIntent);
  assert.throws(() => readQuarantined(config, key), /INVALID_INPUT/);
  const damaged = structuredClone(image);
  damaged.rows.original_response_observations[0].envelope += ' ';
  files.set(config.databasePath, damaged);
  assert.throws(() => readQuarantined(config, key), /CORRUPT/);
  files.set(config.databasePath, image);

  await verifyPayerOutput(text, readSnapshot, trace, observation,
    [{ selectionDigest: '0'.repeat(64) }, { mayDispatchService: true }, { apiCreditFundingInspectionVersion: 1 }]);
  controls.close = () => { throw Error('declared close failure'); };
  assert.throws(() => local(frame), /API_CREDIT_OWNER_HELD/);
  const attempts = trace.length;
  assert.throws(() => local(frame), /OWNER_BUSY|API_CREDIT_OWNER_HELD/);
  assert.equal(trace.length, attempts);
  assert.deepEqual(image, before);
}

// The original proof is compared on a declared admission port. The payer and
// provider use their real read-only store implementations over memory rows.
export async function inspectHeldProviderReceipt({ payer, input, row, backend, codes, closeFrames }, { injectCoordinatorFaults = true } = {}) {
  const { selection: config, issued, delivered } = payer;
  const image = files.get(config.databasePath), before = structuredClone(image), initial = row.envelope;
  const { readOnly, readQuarantined, store: payerStore, trace } = await payerRecoveryFixture(config, { initialize: false });
  files.set(config.databasePath, image);
  const question = prepareHeldResult(input.recoveryProfile, issued, delivered);
  assert.equal(JSON.stringify(question), '{}');
  const { recordedResultText: text } = question, frame = JSON.parse(text);
  const commands = issued.trimEnd().split('\n').map(line => JSON.parse(line).input);
  const last = commands.at(-1), expected = JSON.parse(last.originalRequestJson);
  assert.equal(new Set(commands.map(command => command.requestId)).size, 100);
  assert.equal(last.requestId, JSON.parse(input.commands.split('\n')[103]).input.requestId);
  assert.equal(frame.authorizationHeader, last.authorizationHeader);
  assert.notEqual(frame.authorizationHeader, commands[0].authorizationHeader);
  assert.equal(frame.originalRequestJson, last.originalRequestJson);
  assert.throws(() => ordinary(text));
  assert.throws(() => resultProfile(canonicalJson({ ...frame, originalRequestJson: commands[0].originalRequestJson })));
  const { limits } = frame.backendOptions;
  const service = useDatabase({ row, reuse: true, busyTimeoutMs: limits.busyTimeoutMs });
  const events = [];
  const ports = F({
    openPayer: F(c => {
      assert.equal(c.payerDatabasePath, config.databasePath);
      events.push('payer');
      return readOnly(config);
    }),
    readCheckpoint: F((store, pins) => { events.push('checkpoint'); return store.getOriginalPaymentCheckpoint(pins); }),
    readCustody: F((store, key) => { events.push('custody'); return store.loadWithOriginalRecoverySnapshotV6(key).snapshot; }),
    closePayer: F(store => { events.push('payer close'); store.close(); assert.equal(store.inspectFundingOriginalLifecycle().databaseOpen, false); }),
    openBackend: F(c => {
      assert.equal(c.backendDatabasePath, backend.databasePath);
      events.push('provider');
      return Store.openExistingReadOnly({ ...backend, ...limits, now: forbidden, deriveCost: forbidden });
    }),
    readExactOriginal: F((store, envelope, request) => {
      events.push('proof');
      assert.deepEqual(request, expected);
      assert.equal(envelope.method, 'POST');
      assert.equal(envelope.url, '/service-credit/v1/execute');
      if (envelope.rawHeaders[1] !== last.authorizationHeader) return F({ status: 'UNAUTHORIZED' });
      events.push('lookup');
      const { revision, request: originalRequest, execution } = store.getOriginalRequestExecutionSnapshot(request);
      return F({ status: 'CACHED_SUCCESS', revision, originalRequest, execution, cachedResult: originalRequest.cachedResult,
        executionAuthorized: false, paymentAuthorized: false, signingAuthorized: false, deliveryStatus: 'NOT_ESTABLISHED' });
    }),
    readFunding: F((store, grant, payment) => { events.push('funding'); return store.getStoppedGrantAccountingSnapshot(grant, payment); }),
    closeBackend: F(store => { events.push('provider close'); store.close(); }),
  });
  const run = (selection = text, overrides = {}) => {
    events.length = 0;
    const token = resultProfile(selection);
    assert.throws(() => consumeOrdinary(token));
    try { return readHeldResult(token, F({ ...ports, ...overrides }), F(() => {})); }
    finally { token.release(); }
  };
  const result = run();
  assert.deepEqual(events, ['payer', 'checkpoint', 'custody', 'provider', 'proof', 'lookup', 'funding',
    'checkpoint', 'custody', 'provider close', 'payer close']);
  assert.deepEqual(trace.filter(Array.isArray), [['open', config.databasePath, true]]);
  assert.equal(result.cachedResult.resultCode, codes.get(last.requestId));
  assert.equal(result.recordedResultInspectionVersion, 2);
  assert.equal(result.selectionDigest, createHash('sha256').update(text).digest('hex'));
  assert.equal(result.custodyStatus, 'CUSTODY_OUTCOME_UNKNOWN');
  assert.equal(result.source, 'BACKEND_CACHE');
  assert.equal(result.responseJson, null);
  assert.equal(result.status, 'CLIENT_RECONCILIATION_REQUIRED');
  assert.equal(result.authority, 'NONE');
  assert.equal(result.spendingReservation, 'UNCHANGED');
  assert.equal(result.deliveryConfirmed, false);
  assert.equal(result.snapshotAtomicAcrossStores, false);
  assert.equal(result.mayDispatchService, false);
  assert.equal(result.mayStartPayment, false);
  assert.equal(result.maySignPayment, false);
  assert.equal(result.serviceDelivery, 'NOT_ESTABLISHED');
  // Use only the post-callback image and the original FRESH close. The
  // earlier pending cut and the session's retained objects are unnecessary.
  const prepared = prepareHeldHistory(input.recoveryProfile, issued, delivered);
  assert.equal(prepared.recordedResultText, text);
  assert.equal(prepared.fundingInspectionText, quarantine(input.recoveryProfile, issued, delivered).fundingInspectionText);
  assert.equal(JSON.stringify(prepared), '{}');
  const token = decode(prepared.fundingInspectionText);
  let funding;
  try {
    funding = inspectHeld(F({ profile: consume(token), requireOpening: F(() => {}),
      readSnapshot: F(p => readQuarantined(config, { grantId: p.original.grantId, requestId: p.original.requestId })) }));
  } finally { token.release(); }
  const store = ports.openBackend({ backendDatabasePath: backend.databasePath });
  let grant, localRead;
  try {
    localRead = await readProviderGrant(payer.provider, identity => store.readOriginalFundingGrant(identity));
    const fixture = purchasedGrantRecoveryFixture({ data: payer.data,
      queryRead: async s => store.readOriginalFundingGrant(s.ready.query.originalFunding) });
    grant = await fixture.run();
    assert.deepEqual([fixture.s.queries, fixture.s.writes], [1, 0]);
  } finally { ports.closeBackend(store); }
  const history = [canonicalJson(payer.data.envelope), canonicalJson(funding), canonicalJson(grant),
    prepared.quarantinedSelectionText, canonicalJson(result)].join('\n') + '\n' + closeFrames;
  verifyHeldHistory(history);
  const local = [canonicalJson(payer.data.envelope), canonicalJson(funding), ...localRead,
    prepared.quarantinedSelectionText, canonicalJson(result)].join('\n') + '\n' + closeFrames;
  const { providerRead, ...held } = compareApiCreditProviderQuarantinedIssuedHistory(local);
  assert.equal(providerRead.operation, 'READ_ORIGINAL_GRANT');
  assert.deepEqual(held, compareHeld(history));
  await verifyHeldBatch({ payer, profile: input.recoveryProfile, text, history, local, held, trace, payerStore, image,
    injectCoordinatorFaults });
  assert.throws(() => compareApiCreditProviderIssuedHistory(local));
  assert.throws(() => compareApiCreditProviderQuarantinedIssuedHistory(history));
  const changed = local.trimEnd().split('\n').map(JSON.parse);
  changed[1].revision++;
  assert.throws(() => compareApiCreditProviderQuarantinedIssuedHistory(changed.map(canonicalJson).join('\n') + '\n'));
  assert.throws(() => prepareHeldResult(input.recoveryProfile, issued, delivered.slice(0, -1)));
  assert.throws(() => prepareHeldResult(input.recoveryProfile, issued + issued.split('\n')[0] + '\n', delivered));
  assert.throws(() => run(canonicalJson({ ...frame, authorizationHeader: commands[0].authorizationHeader })));
  assert.ok(events.includes('proof') && !events.includes('lookup') && !events.includes('funding'));
  const different = JSON.stringify({ ...expected, maxCostUnits: expected.maxCostUnits + 1 });
  assert.throws(() => run(canonicalJson({ ...frame, originalRequestJson: different })));
  assert.deepEqual(events, ['payer', 'checkpoint', 'custody', 'payer close']);
  files.set(config.databasePath, payer.cut);
  assert.throws(() => run());
  assert.ok(!events.includes('provider'));
  files.set(config.databasePath, image);
  for (const change of [
    { readExactOriginal: F((...args) => F({ ...ports.readExactOriginal(...args), cachedResult: null })) },
    { readFunding: F((...args) => F({ ...ports.readFunding(...args), revision: 302 })) },
    { readFunding: F((store, grant) => ports.readFunding(store, grant, 'a'.repeat(64))) },
    { readCheckpoint: F((...args) => F({ ...ports.readCheckpoint(...args), version: 0 })) },
  ]) {
    assert.throws(() => run(text, change));
    assert.equal(events.at(-1), 'payer close');
  }
  // Mutate only a separate image between the two stopped payer reads.
  const stale = structuredClone(image);
  files.set(config.databasePath, stale);
  assert.throws(() => run(text, { readFunding: F((...args) => {
    const saved = ports.readFunding(...args);
    stale.meta.owner_epoch++;
    return saved;
  }) }));
  assert.deepEqual(events.slice(-3), ['checkpoint', 'provider close', 'payer close']);
  files.set(config.databasePath, image);

  // Failed coordinators retain their ownership slots. Exercise each injected
  // fault once per suite and the complete positive read on both transcripts.
  const faults = [{ selectionDigest: '0'.repeat(64) }, { custodyStatus: 'CLEARED' },
    { mayDispatchService: true }, { responseJson: '{}' }, { requestId: 'foreign' }, { recordedResultInspectionVersion: 1 },
    'provider-close', 'payer-close'];
  for (const change of injectCoordinatorFaults ? [null, ...faults] : [null]) {
    let closed = false;
    const lines = [];
    events.length = 0;
    const lifecycle = F({
      readProfile: F(async () => text),
      inspectOriginal: F(async (token, guard) => {
        const closeFailure = stop => F(store => { stop(store); throw Error('unconfirmed close'); });
        const selected = change === 'provider-close' ? F({ ...ports, closeBackend: closeFailure(ports.closeBackend) })
          : change === 'payer-close' ? F({ ...ports, closePayer: closeFailure(ports.closePayer) }) : ports;
        const value = readHeldResult(token, selected, guard);
        assert.throws(() => readHeldResult(token, selected, guard));
        return change === null ? value : F({ ...value, ...change });
      }),
      writeResult: F(async line => { assert.deepEqual(events.slice(-2), ['provider close', 'payer close']); lines.push(line); }),
      close: F(async () => { closed = true; }),
      inspect: F(() => F({ lifecycle: closed ? 'CLOSED' : 'OPEN', held: false, reading: false, writing: false })),
      clock: F(() => 0n), armTimer: F(() => ({})), cancelTimer: F(() => {}),
    });
    const receipt = await coordinateResult({ arguments: { mode: 'RECORDED_RESULT', recordedResultFd: 3,
      outputFd: 6, bootstrapMs: 1000 }, ports: lifecycle });
    assert.equal(receipt.status, change === null ? 'CLOSED' : 'CLOSE_UNKNOWN');
    assert.deepEqual(lines, change === null ? [canonicalJson(result) + '\n'] : []);
    assert.deepEqual(events.slice(-2), ['provider close', 'payer close']);
  }
  // An unjoined provider read may still own the handle. Do not race its
  // close, but still retire the independent payer. Use no store for it.
  for (const opaque of [Promise.resolve(null), Object.create({ get then() { throw Error(); } })]) {
    assert.throws(() => run(text, {
      openBackend: F(() => { events.push('provider'); return F({}); }),
      readExactOriginal: F(() => opaque),
      closeBackend: F(() => { events.push('unexpected close'); }),
    }));
    assert.deepEqual(events, ['payer', 'checkpoint', 'custody', 'provider', 'payer close']);
  }
  assert.equal(service.includes('update'), false);
  assert.equal(row.envelope, initial);
  assert.deepEqual(image, before);
}

async function verifyHeldBatch({ payer, profile, text, history, local, held, trace, payerStore, image, injectCoordinatorFaults }) {
  const { selection: config, issued, delivered } = payer;
  const batch = prepareBatch(profile, issued, delivered);
  assert.equal(JSON.stringify(batch), '{}');
  assert.equal(batch.recordedResultText, text);
  assert.throws(() => fundingOnly(batch.fundingInspectionText));
  const readSnapshot = F(p => payerStore.readZenonFundingPayerQuarantinedHistoryV6(config,
    { grantId: p.original.grantId, requestId: p.original.requestId }));
  const inspect = (token, requireOpening = F(() => {})) => {
    try { return inspectHeld(F({ profile: consume(token), readSnapshot, requireOpening })); }
    finally { token.release(); }
  };
  const start = trace.length;
  const output = inspect(decode(batch.fundingInspectionText));
  assert.deepEqual(trace.slice(start).filter(Array.isArray), [['open', config.databasePath, true]]);
  assert.deepEqual(trace.slice(start).filter(e => ['BEGIN', 'COMMIT', 'close'].includes(e)), ['BEGIN', 'COMMIT', 'close']);
  assert.equal(output.apiCreditFundingInspectionVersion, 3);
  assert.equal(output.heldRequestCount, 100);
  assert.equal(output.heldHistoryDigest, JSON.parse(batch.fundingInspectionText).heldHistoryDigest);
  assert.doesNotMatch(canonicalJson(output), /requestId|grantId|originalRequestJson|authorizationHeader|\.sqlite/);
  const replace = (lines, i, line) => lines.split('\n').with(i, line).join('\n');
  const pair = (lines, i) => replace(replace(lines, 1, canonicalJson(output)), i, batch.quarantinedSelectionText);
  const combined = pair(history, 3);
  const expected = { ...held, quarantinedServiceHistory: { ...held.quarantinedServiceHistory,
    payerHistory: 'MATCHED', payerResponsesMatched: 99 } };
  assert.deepEqual(compareHeld(combined), expected);
  const { providerRead, ...matched } = compareApiCreditProviderQuarantinedIssuedHistory(pair(local, 4));
  assert.equal(providerRead.operation, 'READ_ORIGINAL_GRANT');
  assert.deepEqual(matched, expected);
  assert.throws(() => compareHeld(replace(history, 1, canonicalJson(output))));
  assert.throws(() => compareHeld(replace(history, 3, batch.quarantinedSelectionText)));
  for (const change of [{ heldRequestCount: 99 }, { heldHistoryDigest: 'sha256:' + '0'.repeat(64) }]) {
    assert.throws(() => compareHeld(replace(combined, 1, canonicalJson({ ...output, ...change }))));
  }
  if (!injectCoordinatorFaults) return;
  // Different, internally consistent transcript pairs must still fail
  // against the unchanged payer, even with all digests prepared anew.
  const command = JSON.parse(issued.split('\n')[40]);
  const request = JSON.parse(command.input.originalRequestJson);
  command.input.originalRequestJson = JSON.stringify({ ...request, maxCostUnits: request.maxCostUnits + 1 });
  // Keep the declared proof's cost field consistent for the wire parser.
  const proof = JSON.parse(Buffer.from(command.input.authorizationHeader.slice('ServiceCredit '.length), 'base64url'));
  proof.maxCostUnits = request.maxCostUnits + 1;
  command.input.authorizationHeader = 'ServiceCredit ' + Buffer.from(canonicalJson(proof)).toString('base64url');
  const answer = JSON.parse(delivered.split('\n')[40]);
  const resultCode = 'sha256:' + 'a'.repeat(64);
  Object.assign(answer.result, { resultCode, responseJson: JSON.stringify({ ok: true, resultCode }) });
  const omit = lines => lines.split('\n').filter((_, i) => i !== 40).join('\n');
  for (const alternative of [
    prepareBatch(profile, replace(issued, 40, canonicalJson(command)), delivered),
    prepareBatch(profile, issued, replace(delivered, 40, canonicalJson(answer))),
    prepareBatch(profile, omit(issued), omit(delivered)),
  ]) {
    assert.equal(alternative.recordedResultText, text);
    assert.throws(() => inspect(decode(alternative.fundingInspectionText)), /FUNDING_INSPECTION_UNKNOWN/);
  }
  const missing = structuredClone(image);
  missing.rows.original_response_observations.splice(40, 1);
  files.set(config.databasePath, missing);
  try {
    const { requestKey } = JSON.parse(text);
    assert.equal(payerStore.readZenonFundingPayerQuarantinedRequestV6(config, requestKey).localResponsePresent, false);
    assert.throws(() => inspect(decode(batch.fundingInspectionText)), /INVALID_INPUT/);
  } finally { files.set(config.databasePath, image); }
  await verifyPayerOutput(batch.fundingInspectionText, readSnapshot, trace, output,
    [{ heldRequestCount: 99 }, { heldHistoryDigest: 'sha256:' + 'a'.repeat(64) }]);
}

function verifyHeldHistory(text) {
  const summary = compareHeld(text);
  assert.deepEqual(summary.quarantinedServiceHistory, {
    selectedRequests: 100, priorBuyerReplies: 99, finalReceiptSource: 'BACKEND_CACHE', finalResponseObserved: false,
    custodyStatus: 'CUSTODY_OUTCOME_UNKNOWN', quarantineScope: 'GRANT', deliveryConfirmed: false,
    snapshotAtomicAcrossStores: false,
    providerClose: { executionCalls: 100, orderedReceipts: 'MATCHED', processExit: 'NOT_ESTABLISHED' },
  });
  assert.equal(summary.recordedGrant.consumedUnits, 100);
  assert.equal(summary.payerCheckpoint, 'SELECTION_DIGEST_MATCHED');
  assert.equal(summary.serviceHistory, undefined);
  assert.equal(summary.spendingReservation, 'UNCHANGED');
  assert.equal(summary.reconciliationRequired, true);
  assert.equal(summary.serviceDelivery, 'NOT_ESTABLISHED');
  assert.equal(summary.authority, 'NONE');
  for (const [key, value] of Object.entries(summary)) if (key.startsWith('may')) assert.equal(value, false);
  assert.doesNotMatch(canonicalJson(summary), /sha256:|[0-9a-f]{64}|requestId|grantId|ServiceCredit |\.sqlite/);
  assert.throws(() => compareApiCreditIssuedHistory(text));
  assert.throws(() => compareApiCreditServiceHistory(text));
  const reject = input => assert.throws(() => compareHeld(input),
    { name: 'TypeError', message: 'FUNDING_HISTORY_COMPARISON_UNAVAILABLE' });
  reject(text.slice(0, -1));
  reject(text + '\n');
  reject(text.replace('"executionCalls":100', '"executionCalls":100,"executionCalls":100'));
  for (const change of [
    ({ payer }) => { payer.selectionDigest = '0'.repeat(64); },
    ({ payer }) => { payer.revision++; },
    ({ payer }) => { payer.ambiguityLatched = !payer.ambiguityLatched; },
    ({ grant }) => { grant.history.record.consumedUnits--; grant.history.record.heldUnits++; },
    ({ grant }) => { grant.history.record.consumedUnits--; grant.history.record.availableUnits++; },
    ({ selection }) => { selection.requests[0].requestId = 'another'; },
    ({ selection }) => { selection.requests[0].resultCode = null; },
    ({ selection }) => { selection.requests.at(-1).resultCode = selection.requests[0].resultCode; },
    ({ selection }) => { selection.requests.reverse(); },
    ({ entry }) => { entry.selectionDigest = '0'.repeat(64); },
    ({ entry }) => { entry.requestId = 'another'; },
    ({ entry }) => { entry.cachedResult.resultCode = 'sha256:' + 'f'.repeat(64); },
    ({ entry }) => { entry.responseJson = '{}'; },
    ({ entry }) => { entry.mayDispatchService = true; },
    ({ command }) => { command.id = 'different'; },
    ({ reply }) => { reply.result.executionCalls++; },
    ({ reply }) => { reply.result.receiptCodesDigest = '0'.repeat(64); },
  ]) {
    const frames = text.trimEnd().split('\n').map(JSON.parse);
    const [, payer, grant, selection, entry, command, reply] = frames;
    change({ payer, grant, selection, entry, command, reply });
    reject(frames.map(canonicalJson).join('\n') + '\n');
  }
}

function interruptedSelection(profile, payer, loss) {
  const { issued, delivered, retained } = payer;
  assert.throws(() => prepareRefused(profile, issued, delivered, retained),
    { message: 'API_CREDIT_SERVICE_RECOVERY_INPUTS_UNAVAILABLE' });
  const pair = prepareInterrupted(profile, issued, delivered, retained);
  assert.equal(JSON.stringify(pair), '{}');
  assert.ok(Object.isFrozen(pair) && Object.isFrozen(pair.interruptedWrite));
  assert.deepEqual(pair.interruptedWrite, {
    operation: loss === 'replay-write' ? 'replayService' : 'submitService',
    position: loss === 'submit-write' ? 100 : 1, replayed: loss !== 'submit-write',
    deliveryConfirmed: false, authority: 'NONE',
  });
  const refuse = (commands, replies, record) => assert.throws(
    () => prepareInterrupted(profile, commands, replies, record),
    { name: 'TypeError', message: 'API_CREDIT_SERVICE_RECOVERY_INPUTS_UNAVAILABLE' });
  refuse(issued, delivered, Object.freeze({ ...retained }));
  let reads = 0;
  refuse(issued, delivered, new Proxy(retained, { get() { reads++; } }));
  assert.equal(reads, 0);
  refuse(issued, delivered + retained.line, retained);
  refuse(issued, delivered.slice(0, -1), retained);
  refuse(issued + issued.split('\n')[0] + '\n', delivered, retained);

  // Swap two complete, correlated pairs. Ordinary offline selection accepts
  // this valid alternative, but it is not the observed interrupted exchange.
  const swap = text => {
    const rows = text.split('\n');
    [rows[1], rows[2]] = [rows[2], rows[1]];
    return rows.join('\n');
  };
  const reordered = swap(issued), otherReplies = swap(delivered);
  stopped(profile, reordered, otherReplies);
  refuse(reordered, otherReplies, retained);
  // Replace a result with a different internally consistent response.
  const rows = delivered.split('\n'), reply = JSON.parse(rows[1]);
  const resultCode = 'sha256:' + 'c'.repeat(64);
  assert.notEqual(reply.result.resultCode, resultCode);
  reply.result.resultCode = resultCode;
  reply.result.responseJson = JSON.stringify({ ok: true, resultCode });
  rows[1] = canonicalJson(reply);
  stopped(profile, issued, rows.join('\n'));
  refuse(issued, rows.join('\n'), retained);
  return pair;
}

export async function recoverIssuedServiceLoss({ input, payer, codes, row, backend, selectedDurationMs, expectedExecution, closeFrames }, loss) {
  const writeLoss = ['submit-write', 'replay-write', 'repeat-write'].includes(loss);
  const pair = writeLoss ? interruptedSelection(input.recoveryProfile, payer, loss)
    : prepare(input.recoveryProfile, payer.issued, payer.delivered);
  // The provider reference contains the 100 distinct requests independently
  // of any extra history reads sent on the buyer command channel.
  const originals = input.commands.trimEnd().split('\n').map(JSON.parse)
    .slice(4, 104).map(command => command.input);
  const selection = JSON.parse(pair.serviceSelectionText);
  assert.equal(originals.length, 100);
  assert.equal(codes.size, 100);
  assert.deepEqual(selection.requests, [...codes].map(([requestId, code], i) => ({
    requestId, resultCode: !writeLoss && i === 99 ? null : code,
  })));
  const { selection: config } = payer;
  const writerImage = files.get(config.databasePath);
  const original = structuredClone(writerImage);
  if (writeLoss) {
    assert.equal(payer.cut, undefined);
    assert.equal(original.rows.original_custody_quarantines?.length ?? 0, 0);
  } else {
    assert.throws(() => prepareInterrupted(input.recoveryProfile, payer.issued, payer.delivered, payer.retained),
      /API_CREDIT_SERVICE_RECOVERY_INPUTS_UNAVAILABLE/);
    await requireQuarantine(input, payer, originals, writerImage, original);
  }
  const image = writeLoss ? writerImage : payer.cut;
  const before = structuredClone(image);
  const reopenedPayer = await payerRecoveryFixture(config, { initialize: false, withClients: true });
  files.set(config.databasePath, image);
  const initial = row.envelope;
  const { limits } = JSON.parse(input.recoveryProfile).backendOptions;
  const trace = useDatabase({ row, reuse: true, busyTimeoutMs: limits.busyTimeoutMs });
  // Only persisted wire strings cross this boundary. The failed output and
  // the original session object supply no input to the stopped comparison.
  const detached = stopped(input.recoveryProfile, payer.issued, payer.delivered);
  assert.equal(detached.recordedHistoryText, pair.recordedHistoryText);
  const repeat = ['replay-write', 'repeat-write'].includes(loss);
  assert.equal(detached.stoppedCommand.position, repeat ? 1 : 100);
  assert.equal(detached.stoppedCommand.repeat, repeat);
  assert.equal(detached.stoppedCommand.replyPresent, false);
  const results = await inspect(detached, reopenedPayer, originals, backend);
  assert.deepEqual(trace.filter(sql => !String(sql).startsWith('PRAGMA ')), [
    ['open', backend.databasePath], ...Array(201).fill(['BEGIN', 'COMMIT']).flat(), 'close',
  ]);
  for (const [i, result] of results.entries()) {
    const lost = !writeLoss && i === 99;
    assert.equal(result.requestId, originals[i].requestId);
    assert.equal(result.cachedResult.resultCode, codes.get(result.requestId));
    assert.equal(result.source, lost ? 'BACKEND_CACHE' : 'LOCAL_RESPONSE_AND_BACKEND_CACHE');
    assert.equal(result.responseJson === null, lost);
    assert.equal(result.status, 'CLIENT_RECONCILIATION_REQUIRED');
    assert.equal(result.backendStatus, 'CACHED_SUCCESS');
    assert.equal(result.localReconciliationRequired, true);
    assert.equal(result.deliveryConfirmed, false);
    assert.equal(result.authority, 'NONE');
    assert.deepEqual([result.mayDispatchService, result.mayStartPayment, result.maySignPayment], [false, false, false]);
  }

  const position = writeLoss ? pair.interruptedWrite.position - 1 : 99;
  if (writeLoss) {
    const { result } = JSON.parse(payer.retained.line);
    assert.equal(result.responseJson, results[position].responseJson);
    assert.equal(result.resultCode, results[position].cachedResult.resultCode);
  }
  const store = Store.openExistingReadOnly({ ...backend, ...limits, deriveCost: forbidden, now: forbidden });
  try {
    const funding = await fundingComparisonFrames('BOUND', {
      data: payer.data, payer: { options: payer.payerOptions, readSnapshot: F(profile => {
        assert.equal(profile.databasePath, config.databasePath);
        assert.equal(profile.fundingResourceUrl, config.resourceUrl);
        return reopenedPayer.readFunding(config);
      }) },
      queryRead: async s => store.readOriginalFundingGrant(s.ready.query.originalFunding),
    });
    const compare = text => compareApiCreditServiceHistory(funding + text + '\n' + canonicalJson(results) + '\n');
    const report = compare(pair.serviceSelectionText);
    const detachedReport = compareApiCreditIssuedHistory(funding + detached.serviceSelectionText + '\n'
      + canonicalJson(results) + '\n' + closeFrames);
    const detachedHistory = detachedReport.serviceHistory;
    assert.deepEqual(detachedHistory.providerClose, {
      executionCalls: 100, orderedReceipts: 'MATCHED', processExit: 'NOT_ESTABLISHED',
    });
    assert.equal(detachedHistory.localResponses, writeLoss ? 100 : 99);
    assert.equal(detachedHistory.observations.at(-1).receiptMatch, repeat ? 'MATCHED' : 'NOT_SUPPLIED');
    assert.equal(detachedReport.serviceDelivery, 'NOT_ESTABLISHED');
    assert.equal(detachedReport.mayDispatchService, false);
    assert.equal(detachedReport.authority, 'NONE');
    const wrong = structuredClone(selection);
    wrong.requests[0].resultCode = codes.get(originals.at(-1).requestId);
    assert.throws(() => compare(canonicalJson(wrong)), /FUNDING_HISTORY_COMPARISON_UNAVAILABLE/);
    assert.equal(report.localStatus, 'BOUND');
    const { serviceHistory: history, recordedGrant: grant } = report;
    assert.deepEqual([history.cachedSuccesses, history.localResponses, history.cacheOnly], writeLoss ? [100, 100, 0] : [100, 99, 1]);
    assert.equal(history.consumptionComparison, 'EQUAL_COUNTS');
    assert.ok(history.observations.slice(0, 99).every(entry => entry.receiptMatch === 'MATCHED'));
    assert.equal(history.observations.at(-1).receiptMatch, writeLoss ? 'MATCHED' : 'NOT_SUPPLIED');
    assert.deepEqual([grant.consumedUnits, grant.heldUnits, grant.availableUnits], [100, 0, 0]);
    assert.equal(report.authority, 'NONE');
    assert.equal(report.serviceDelivery, 'NOT_ESTABLISHED');
  } finally { store.close(); }

  // Exercise the provider's duplicate path independently. Inspection never
  // authorizes a buyer retry and cannot write a local response.
  const replayTrace = useDatabase({ row, reuse: true, readOnly: false, compoundWrites: true });
  const reopened = Store.openExisting({ ...backend, deriveCost: forbidden, now: forbidden });
  try {
    const runner = createDurableServiceCreditExecutionOwner({ store: reopened, execute: forbidden,
      deadlineRuntime: { monotonicNowNs: () => 0n, schedule: forbidden, cancel: forbidden } });
    try {
      const request = JSON.parse(originals[position].originalRequestJson);
      const replay = await runner.run({ request, selectedDurationMs });
      assert.equal(replay.status, 'CACHED_SUCCESS');
      assert.deepEqual(replay.cachedResult, results[position].cachedResult);
    } finally { await runner.close(); }
  } finally { reopened.close(); }
  assert.equal(replayTrace.includes('update'), false);
  assert.equal(replayTrace.at(-1), 'close');
  const token = captureApiCreditLedgerAcceptanceSelection(input);
  useDatabase({ row, reuse: true, busyTimeoutMs: limits.busyTimeoutMs });
  const reader = Store.openExistingReadOnly({ ...backend, ...limits, deriveCost: forbidden, now: forbidden });
  const observed = readApiCreditAcceptanceLedger(token, providerLedgerPorts(reader, expectedExecution, () => {}));
  assert.deepEqual(writerImage, original);
  assert.equal(row.envelope, initial);
  assert.deepEqual(files.get(config.databasePath), before);
  return observed;
}
