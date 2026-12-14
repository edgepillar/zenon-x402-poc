// Real command session and host, with declared operations and a memory channel.
import assert from 'node:assert/strict';
import { PassThrough, Writable } from 'node:stream';
import { test } from 'node:test';
import { createBuyerApiCreditCommandLineChannel } from '../src/buyer-command-line-channel.js';
import { runBuyerOriginalCommandHost } from '../src/buyer-original-command-host.js';
import {
  createBuyerApiCreditFundingCommandSession, createBuyerOriginalFundingCommandSession,
  createBuyerOriginalRecoveryCommandSession, createBuyerOriginalBackendRecoveryCommandSession,
} from '../src/buyer-original-funding-command-session.js';
import {
  encodeBuyerApiCreditCommand, encodeBuyerOriginalFundingCommand, encodeBuyerOriginalRecoveryCommand,
  encodeBuyerOriginalBackendRecoveryCommand,
} from '../src/buyer-original-funding-command.js';

const funding = {
  create: createBuyerApiCreditFundingCommandSession, encode: encodeBuyerApiCreditCommand,
  version: 'sdk105FundingServiceLifecycleVersion', operation: 'submitFunding', input: { expectedPins: {} },
  result: { phase: 'SUBMISSION_OUTCOME_UNKNOWN', fundingIntakeStatus: 'OUTCOME_UNKNOWN' },
};
const recovery = {
  create: createBuyerOriginalRecoveryCommandSession, encode: encodeBuyerOriginalRecoveryCommand,
  version: 'buyerOriginalRecoveryClientVersion', operation: 'readRecoveryState', input: { key: {}, expectedPins: {} },
  result: { buyerOriginalRecoveryObservationVersion: 1, recordPresent: false, reconciliationRequired: true },
};
const backend = {
  create: createBuyerOriginalBackendRecoveryCommandSession, encode: encodeBuyerOriginalBackendRecoveryCommand,
  version: 'buyerOriginalBackendRecoveryClientVersion', operation: 'reconcileOriginal',
  input: { ...recovery.input, authorizationHeader: 'declared' },
  result: { buyerOriginalBackendRecoveryObservationVersion: 1, grantId: 'g', requestId: 'r',
    status: 'CLIENT_RECONCILIATION_REQUIRED', backendStatus: 'CACHED_SUCCESS', originalCheckpointPinsMatched: true,
    localReconciliationRequired: true, reconciliationRequired: true, mayStartPayment: false, maySignPayment: false,
    mayDispatchService: false, deliveryConfirmed: false, serviceDelivery: 'NOT_ESTABLISHED',
    sameProcessObservationOnly: true, currentAuthority: 'NOT_ESTABLISHED', authority: 'NONE' },
};

function declaredClient({ version, operation, result, respond }, seen) {
  function observe() { seen.operations++; return respond ? respond() : Promise.resolve(Object.freeze(result)); }
  function unexpected() { assert.fail('unexpected operation'); }
  return Object.freeze({
    prepareOriginalFunding: unexpected, commitOriginalFunding: unexpected, submitOriginalFunding: observe,
    handoffToService: unexpected, restoreOriginalPayment: unexpected,
    submitOriginal: operation === 'submitService' ? observe : unexpected,
    replayOriginal: operation === 'replayService' ? observe : unexpected,
    readOriginalRecoveryState: observe, readOriginalBackendRecoveryState: observe,
    inspect: () => Object.freeze({ [version]: 1, phase: 'OBSERVED', lifecycle: seen.clientStops ? 'CLOSED' : 'OPEN',
      held: false, publicOperationActive: false }),
    async close() { seen.clientStops++; },
  });
}

function exchange(selection, onWrite) {
  const { create, encode, operation, input } = selection;
  const frame = encode({ version: 1, id: 'original', operation, input }).slice(0, -1);
  const seen = { reads: 0, operations: 0, writes: 0, clientStops: 0, channelStops: 0 };
  const client = declaredClient(selection, seen);
  const channel = Object.freeze({
    async readCommand() { return ++seen.reads === 1 ? frame : null; },
    async writeResult(line) { seen.writes++; seen.line = line; return onWrite(); },
    inspect: () => Object.freeze({ buyerCommandLineChannelVersion: 1,
      lifecycle: seen.channelStops ? 'CLOSED' : 'OPEN', held: false, reading: false, writing: false }),
    async close() { seen.channelStops++; },
  });
  const session = create({ client, channel, limits: selection.limits ?? {} });
  return { session, seen, run: runBuyerOriginalCommandHost(session) };
}

for (const [name, selection] of [
  ['API credit', funding],
  ['original funding', { ...funding, create: createBuyerOriginalFundingCommandSession, encode: encodeBuyerOriginalFundingCommand }],
  ['local recovery', recovery], ['backend reconciliation', backend],
]) {
  test(name + ' keeps the returned uncertainty when the reply write rejects', async () => {
    const { session, seen, run } = exchange(selection, () => { throw Error('declared loss'); });
    const report = await run;
    const submitted = selection.operation === 'submitFunding';
    assert.equal(report.fundingOutcomeUnknown, submitted);
    assert.equal(report.recoveryOutcomeUnknown, !submitted);
    assert.equal(report.outputOutcomeUnknown, true);
    assert.equal(report.status, 'OUTCOME_UNKNOWN');
    assert.equal(report.exitCode, 3);
    assert.equal(report.authority, 'NONE');
    assert.equal(report.sessionHeld, true);
    assert.equal(report.localWriteCallbackCompleted, false);
    assert.equal(session.retainedResult().line, seen.line);
    assert.equal(runBuyerOriginalCommandHost(session), run);
    assert.deepEqual([seen.reads, seen.operations, seen.writes, seen.clientStops, seen.channelStops], [1, 1, 1, 1, 1]);
  });

  test(name + ' reports missing operation evidence before any reply write', async () => {
    for (const respond of [
      () => { throw Error('declared refusal'); },
      () => Promise.reject(Error('declared loss')),
      () => selection.result,
      () => Promise.resolve(Object.freeze({})),
    ]) {
      const { session, seen, run } = exchange({ ...selection, respond }, () => assert.fail('unexpected reply'));
      const report = await run;
      const submitted = selection.operation === 'submitFunding';
      assert.equal(report.fundingOutcomeUnknown, submitted);
      assert.equal(report.recoveryOutcomeUnknown, !submitted);
      assert.equal(report.outputOutcomeUnknown, true);
      assert.equal(report.status, 'OUTCOME_UNKNOWN');
      assert.equal(report.exitCode, 3);
      assert.equal(report.ownersClosedObserved, true);
      assert.equal(report.sessionHeld, true);
      assert.equal(report.localWriteCallbackCompleted, false);
      assert.equal(session.retainedResult(), null);
      assert.equal(runBuyerOriginalCommandHost(session), run);
      assert.deepEqual([seen.reads, seen.operations, seen.writes, seen.clientStops, seen.channelStops], [1, 1, 0, 1, 1]);
    }
  });
}

test('closing a pending submission records uncertainty before a late BOUND reply', async () => {
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  const { session, run, seen } = exchange({ ...funding, respond() { entered.resolve(); return release.promise; } },
    () => assert.fail('late write'));
  await entered.promise;
  const stop = session.close();
  const interrupted = session.inspect();
  release.resolve(Object.freeze({ phase: 'FUNDING_INTAKE_BOUND', fundingIntakeStatus: 'BOUND' }));
  await assert.rejects(stop);
  const report = await run;
  assert.equal(interrupted.fundingOutcomeUnknown, true);
  assert.equal(interrupted.outputOutcomeUnknown, true);
  assert.equal(report.fundingOutcomeUnknown, true);
  assert.equal(report.recoveryOutcomeUnknown, false);
  assert.equal(report.exitCode, 3);
  assert.equal(session.retainedResult().writeCallbackCompleted, false);
  assert.deepEqual([seen.operations, seen.writes, seen.clientStops, seen.channelStops], [1, 0, 1, 1]);
});

test('a recovery timeout stays unresolved when an observation arrives after shutdown', async () => {
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  const { session, run, seen } = exchange({ ...recovery, limits: { closeWaitMs: 20 },
    respond() { entered.resolve(); return release.promise; } }, () => assert.fail('late write'));
  await entered.promise;
  await assert.rejects(session.close());
  const report = await run;
  release.resolve(Object.freeze({ ...recovery.result, recordPresent: true, reconciliationRequired: false }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(report.exitCode, 4);
  assert.equal(report.ownersClosedObserved, false);
  assert.equal(report.recoveryOutcomeUnknown, true);
  assert.equal(report.fundingOutcomeUnknown, false);
  assert.equal(report.outputOutcomeUnknown, true);
  assert.equal(report.retainedResult, false);
  assert.equal(session.inspect().executionDone, true);
  assert.equal(session.inspect().recoveryOutcomeUnknown, true);
  assert.equal(session.retainedResult().writeCallbackCompleted, false);
  assert.equal(await runBuyerOriginalCommandHost(session), report);
  assert.deepEqual([seen.operations, seen.writes, seen.clientStops, seen.channelStops], [1, 0, 1, 1]);
});

test('a refused input cannot create funding or recovery uncertainty', async () => {
  const { run, seen } = exchange({ ...funding, encode: () => '{bad}\n' }, () => assert.fail('unexpected write'));
  const report = await run;
  assert.equal(report.exitCode, 1);
  assert.equal(report.fundingOutcomeUnknown, false);
  assert.equal(report.recoveryOutcomeUnknown, false);
  assert.equal(report.outputOutcomeUnknown, false);
  assert.deepEqual([seen.operations, seen.writes], [0, 0]);
});

test('close during the funding reply keeps both uncertainties after a late write completion', async () => {
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  const { session, run, seen } = exchange(funding, () => { entered.resolve(); return release.promise; });
  await entered.promise;
  const before = session.inspect();
  const stop = session.close();
  release.resolve();
  await assert.rejects(stop);
  const report = await run;
  assert.equal(before.fundingOutcomeUnknown, true);
  assert.equal(before.outputOutcomeUnknown, false);
  assert.equal(report.fundingOutcomeUnknown, true);
  assert.equal(report.outputOutcomeUnknown, true);
  assert.equal(report.localWriteCallbackCompleted, false);
  assert.equal(report.sessionHeld, true);
  assert.equal(seen.operations, 1);
});

test('a lost BOUND reply does not turn the observed funding status into UNKNOWN', async () => {
  const { run } = exchange({ ...funding, result: { phase: 'FUNDING_INTAKE_BOUND', fundingIntakeStatus: 'BOUND' } },
    () => { throw Error('declared loss'); });
  const report = await run;
  assert.equal(report.outputOutcomeUnknown, true);
  assert.equal(report.fundingOutcomeUnknown, false);
  assert.equal(report.exitCode, 3);
});

const serviceCall = {
  ...funding, operation: 'submitService',
  input: { grantId: 'grant.one', requestId: 'item.one', originalRequestJson: '{}',
    originalBodyBase64: '', serviceResourceUrl: 'https://example.invalid/execute', authorizationHeader: 'declared' },
  result: { apiCreditServiceResultVersion: 1, grantId: 'grant.one', requestId: 'item.one',
    responseJson: '{"ok":true,"resultCode":"ok"}', resultCode: 'ok', source: 'LOCAL_RECORDED_RESPONSE',
    replayed: false, newDispatchRequested: true, serviceDelivery: 'NOT_ESTABLISHED', authority: 'NONE' },
};

for (const [operation, stage] of [['submitService', 'SUBMISSION'], ['replayService', 'HISTORY_READ']]) {
  const replayed = operation === 'replayService';
  const result = Object.freeze({ ...serviceCall.result, replayed, newDispatchRequested: !replayed });
  test(operation + ' stays unresolved after a close interrupts the client', async () => {
    const entered = Promise.withResolvers(), release = Promise.withResolvers();
    const { session, run, seen } = exchange({ ...serviceCall, operation,
      respond() { entered.resolve(); return release.promise; } }, () => assert.fail('late write'));
    await entered.promise;
    const stop = session.close();
    const interrupted = session.inspect();
    release.resolve(result);
    await assert.rejects(stop);
    const report = await run;
    assert.equal(interrupted.serviceUncertainty, stage);
    assert.equal(report.serviceUncertainty, stage);
    assert.equal(report.status, 'OUTCOME_UNKNOWN');
    assert.equal(report.outputOutcomeUnknown, true);
    assert.equal(report.fundingOutcomeUnknown, false);
    assert.equal(report.recoveryOutcomeUnknown, false);
    assert.equal(session.retainedResult().operation, operation);
    assert.equal(session.retainedResult().writeCallbackCompleted, false);
    assert.equal(session.inspect().serviceUncertainty, stage);
    assert.equal(await runBuyerOriginalCommandHost(session), report);
    assert.deepEqual([seen.operations, seen.writes, seen.clientStops, seen.channelStops], [1, 0, 1, 1]);
  });

  test(operation + ' separates a lost write from a missing client result', async () => {
    const entered = Promise.withResolvers(), release = Promise.withResolvers();
    const { session, run, seen } = exchange({ ...serviceCall, operation, result },
      () => { entered.resolve(); return release.promise; });
    await entered.promise;
    const before = session.inspect();
    const stop = session.close();
    release.resolve();
    await assert.rejects(stop);
    const report = await run;
    assert.equal(Object.hasOwn(before, 'serviceUncertainty'), false);
    assert.equal(report.serviceUncertainty, 'RESULT_WRITE');
    assert.equal(report.outputOutcomeUnknown, true);
    assert.equal(report.localWriteCallbackCompleted, false);
    assert.equal(report.exitCode, 3);
    assert.equal(session.retainedResult().line, seen.line);
    assert.deepEqual([seen.operations, seen.writes], [1, 1]);
  });
}

test('a missing service reply stays unresolved after the host returns and a late client settles', async () => {
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  const { session, run, seen } = exchange({ ...serviceCall, limits: { closeWaitMs: 20 },
    respond() { entered.resolve(); return release.promise; } }, () => assert.fail('late write'));
  await entered.promise;
  await assert.rejects(session.close());
  const report = await run;
  release.resolve(Object.freeze(serviceCall.result));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(report.status, 'CLOSE_UNKNOWN');
  assert.equal(report.serviceUncertainty, 'SUBMISSION');
  assert.equal(report.retainedResult, false);
  assert.equal(session.inspect().serviceUncertainty, 'SUBMISSION');
  assert.equal(session.retainedResult().writeCallbackCompleted, false);
  assert.equal(await runBuyerOriginalCommandHost(session), report);
  assert.deepEqual([seen.operations, seen.writes, seen.clientStops, seen.channelStops], [1, 0, 1, 1]);
});

async function queuedFunding(result, writeError, nextOperation = 'submitFunding') {
  const input = new PassThrough();
  const seen = { operations: 0, clientStops: 0, lines: [] };
  const output = new Writable({ write(chunk, encoding, done) {
    seen.lines.push(chunk.toString());
    done(writeError);
  } });
  const limits = { closeWaitMs: 40 };
  const channel = createBuyerApiCreditCommandLineChannel({ input, output, limits });
  const session = funding.create({ client: declaredClient({ ...funding, result }, seen), channel, limits });
  const frame = (id, operation) => funding.encode({ version: 1, id, operation,
    input: operation === 'prepare' ? {} : funding.input });
  input.end(frame('first', 'submitFunding') + frame('queued', nextOperation));
  const report = await runBuyerOriginalCommandHost(session);
  assert.equal(seen.operations, 1);
  assert.equal(seen.clientStops, 1);
  assert.equal(channel.inspect().writes, 1);
  assert.equal(session.inspect().commands, 1);
  assert.equal(session.inspect().admittedOperations, 1);
  assert.equal(seen.lines.length, 1);
  assert.equal(session.retainedResult().line, seen.lines[0]);
  const reply = JSON.parse(seen.lines[0]);
  assert.equal(reply.id, 'first');
  assert.equal(reply.result.phase, result.phase);
  assert.equal(reply.result.fundingIntakeStatus, result.fundingIntakeStatus);
  return report;
}

test('pending funding preserves its reply and stops before a queued second submission', async () => {
  const report = await queuedFunding({ phase: 'FUNDING_INTAKE_PENDING', fundingIntakeStatus: 'PENDING' });
  assert.equal(report.fundingOutcomeUnknown, true);
  assert.equal(report.outputOutcomeUnknown, false);
  assert.equal(report.localWriteCallbackCompleted, true);
  assert.equal(report.exitCode, 3);
});

for (const [phase, fundingIntakeStatus] of [
  ['FUNDING_INTAKE_BOUND', 'BOUND'],
  ['FUNDING_INTAKE_REJECTED', 'PAYMENT_REJECTED'],
  ['FUNDING_INTAKE_CONFLICT', 'PAYMENT_CONFLICT'],
]) {
  test(fundingIntakeStatus + ' cannot admit another funding command under a fresh ID', async () => {
    for (const operation of ['submitFunding', 'prepare', 'commit']) {
      const report = await queuedFunding({ phase, fundingIntakeStatus }, undefined, operation);
      assert.equal(report.fundingOutcomeUnknown, false);
      assert.equal(report.localWriteCallbackCompleted, true);
      assert.equal(report.sessionHeld, true);
      assert.equal(report.exitCode, 3);
    }
  });
}

test('inconsistent or unrecognized intake pairs cannot establish a funding outcome', async () => {
  for (const [phase, fundingIntakeStatus] of [
    ['FUNDING_INTAKE_BOUND', 'PAYMENT_CONFLICT'],
    ['FUNDING_INTAKE_REJECTED', 'BOUND'],
    ['FUNDING_INTAKE_CONFLICT', 'PAYMENT_REJECTED'],
    ['FUNDING_INTAKE_WAITING', 'WAITING'],
  ]) {
    const { run, seen } = exchange({ ...funding, result: { phase, fundingIntakeStatus } }, () => undefined);
    const report = await run;
    assert.equal(report.fundingOutcomeUnknown, true);
    assert.equal(report.outputOutcomeUnknown, false);
    assert.equal(report.exitCode, 3);
    assert.deepEqual([seen.reads, seen.operations, seen.writes], [1, 1, 1]);
  }
});

test('a matched rejection or conflict is a known intake reply even when its local write fails', async () => {
  for (const [phase, fundingIntakeStatus] of [
    ['FUNDING_INTAKE_REJECTED', 'PAYMENT_REJECTED'],
    ['FUNDING_INTAKE_CONFLICT', 'PAYMENT_CONFLICT'],
  ]) {
    const { run } = exchange({ ...funding, result: { phase, fundingIntakeStatus } }, () => { throw Error('declared loss'); });
    const report = await run;
    assert.equal(report.fundingOutcomeUnknown, false);
    assert.equal(report.outputOutcomeUnknown, true);
    assert.equal(report.exitCode, 3);
  }
});

test('only an acknowledged reconciliation result selects the reconciliation exit', async () => {
  const { run, seen } = exchange(backend, () => undefined);
  const report = await run;
  assert.equal(report.outputOutcomeUnknown, false);
  assert.equal(report.recoveryOutcomeUnknown, true);
  assert.equal(report.localWriteCallbackCompleted, true);
  assert.equal(report.status, 'RECONCILIATION_REQUIRED');
  assert.equal(report.exitCode, 2);
  assert.equal(seen.reads, 1);
});

test('stream failure after unknown funding preserves both flags and stops the queued command', async () => {
  const report = await queuedFunding(funding.result, Error('declared stream loss'));
  assert.equal(report.status, 'CLOSE_UNKNOWN');
  assert.equal(report.exitCode, 4);
  assert.equal(report.fundingOutcomeUnknown, true);
  assert.equal(report.outputOutcomeUnknown, true);
  assert.equal(report.ownersClosedObserved, false);
  assert.equal(report.localWriteCallbackCompleted, false);
});
