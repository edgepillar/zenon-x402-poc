import assert from 'node:assert/strict';
import { canonicalJson, sha256Hex } from '../src/canonical.js';
import { compareApiCreditIssuedHistory as measured, compareApiCreditServiceHistory as compare,
  compareApiCreditFundingHistory, compareApiCreditProviderIssuedHistory as local,
  compareApiCreditProviderQuarantinedIssuedHistory as held } from '../src/api-credit-compare-funding-history.js';
import { ISSUED_RECEIPT_COST_POLICY, issuedExecutionReceiptCode } from '../src/service-credit-execution-receipt.js';
import { purchaseExpectationFixture } from './api-credit-purchase-expectation.fixture.mjs';
import { purchasedGrantRecoveryData } from './purchased-grant-recovery.fixture.mjs';
import { fundingComparisonFrames } from './compare-funding-history.cases.mjs';

function inspection(grantId, request, status = 'CACHED_SUCCESS', local = true) {
  const { requestId, resultCode } = request;
  const cached = status === 'CACHED_SUCCESS';
  const uncertain = cached && !local;
  return {
    recordedResultInspectionVersion: 1, grantId, requestId,
    status: uncertain ? 'CLIENT_RECONCILIATION_REQUIRED' : status ?? 'CLIENT_ORIGINAL_NOT_RECORDED',
    backendStatus: status, resultAvailable: cached,
    cachedResult: cached ? { statusCode: 200, contentType: 'application/json', resultCode } : null,
    responseJson: cached && local ? JSON.stringify({ ok: true, resultCode }) : null,
    source: !cached ? 'NONE' : local ? 'LOCAL_RESPONSE_AND_BACKEND_CACHE' : 'BACKEND_CACHE',
    originalCheckpointPinsMatched: true, localReconciliationRequired: uncertain, authority: 'NONE',
    mayStartPayment: false, maySignPayment: false, mayDispatchService: false, deliveryConfirmed: false,
    serviceDelivery: 'NOT_ESTABLISHED', currentAuthority: 'NOT_ESTABLISHED', sameProcessObservationOnly: true,
    snapshotAtomicAcrossStores: false,
  };
}

function encode(lines) {
  return lines.map(canonicalJson).join('\n') + '\n';
}

export async function serviceComparisonFrames(count = 100, { consumed = count, held = 0,
  status = 'BOUND', lifecycle = 'ACTIVE', absent = false } = {}) {
  const purchase = purchaseExpectationFixture(p => { p.offer.costPolicyId = ISSUED_RECEIPT_COST_POLICY; });
  const header = await fundingComparisonFrames(status, {
    data: purchasedGrantRecoveryData(purchase), lifecycle, absent,
    grant(g) { Object.assign(g, { availableUnits: 100 - consumed - held, consumedUnits: consumed, heldUnits: held }); },
  });
  const grantId = JSON.parse(header.split('\n')[2]).history.record?.grantId ?? 'grant_' + 'a'.repeat(64);
  const requests = Array.from({ length: count }, (_, i) => ({
    requestId: 'declared.' + i, resultCode: issuedExecutionReceiptCode('sha256:' + i.toString(16).padStart(64, '0')),
  }));
  return header + encode([{ serviceHistoryVersion: 1, grantId, requests }, ...requests.map(r => inspection(grantId, r))]);
}

function decode(input) { return input.slice(0, -1).split('\n').map(line => JSON.parse(line)); }
function refuse(input) {
  assert.throws(() => compare(input), { name: 'TypeError', message: 'FUNDING_HISTORY_COMPARISON_UNAVAILABLE' });
}

// Form the provider's close independently, before changing any buyer or
// stopped-history observations. The ledger suite also uses the actual owner.
export function measuredFrames(input) {
  const [profile, payer, grant, selection, ...batch] = decode(input);
  const codes = selection.requests.map(row => row.resultCode);
  const command = { version: 1, id: 'operator.close', operation: 'CLOSE_RECEIPTS', argument: null };
  const reply = { version: 1, id: command.id, operation: command.operation, outcome: 'RETURNED',
    result: { status: 'CLOSED', executionCalls: codes.length, receiptCodesDigest: sha256Hex(codes) } };
  return [profile, payer, grant, selection, batch, command, reply];
}

async function measuredCases(full, pass) {
  const valid = encode(measuredFrames(full));
  const result = measured(valid);
  assert.deepEqual(result.serviceHistory.providerClose, {
    executionCalls: 100, orderedReceipts: 'MATCHED', processExit: 'NOT_ESTABLISHED',
  });
  assert.ok(Object.isFrozen(result.serviceHistory.providerClose));
  assert.equal(result.reconciliationRequired, true);
  assert.equal(result.authority, 'NONE');
  assert.equal(result.mayDispatchService, false);
  assert.doesNotMatch(canonicalJson(result), /declared\.|operator\.close|requestId|grantId|resultCode|responseJson|[0-9a-f]{64}/);
  const missing = decode(valid);
  missing[3].requests.at(-1).resultCode = null;
  const absent = measured(encode(missing));
  assert.equal(absent.serviceHistory.observations.at(-1).receiptMatch, 'NOT_SUPPLIED');
  assert.equal(absent.serviceHistory.localResponses, 100);
  assert.equal(absent.serviceDelivery, 'NOT_ESTABLISHED');
  pass('issued comparison matches serial callback order across a stopped batch without exposing receipts');

  const failure = { name: 'TypeError', message: 'FUNDING_HISTORY_COMPARISON_UNAVAILABLE' };
  const reject = input => assert.throws(() => measured(input), failure);
  function mismatch(change) {
    const frames = decode(valid);
    change(...frames.slice(3));
    reject(encode(frames));
  }
  for (const patch of [{ id: 'other' }, { operation: 'CLOSE' }, { argument: {} }, { version: 2 }]) {
    mismatch((s, b, command) => Object.assign(command, patch));
  }
  for (const patch of [{ id: 'other' }, { outcome: 'FAILED' }, { extra: 1 }, { version: 2 }]) {
    mismatch((s, b, command, reply) => Object.assign(reply, patch));
  }
  for (const patch of [{ status: 'HELD' }, { executionCalls: 99 }, { executionCalls: 101 },
    { executionCalls: '100' }, { receiptCodesDigest: '0'.repeat(64) }, { extra: true }]) {
    mismatch((s, b, command, reply) => Object.assign(reply.result, patch));
  }
  mismatch((s, b, command, reply) => { command.id = reply.id = 'shutdown'; });
  mismatch((s, b, command, reply) => { command.operation = reply.operation = 'CLOSE'; });
  reject(valid.replace('"executionCalls":100', '"executionCalls":0,"executionCalls":100'));
  reject(valid.slice(0, -1));
  reject(valid + '\n');
  reject(valid + ' '.repeat(410000));
  refuse(valid);
  pass('provider close requires the original command ID and one exact closed result');

  // The original service comparison accepts these consistent substitutions.
  // Only the independent measured provider frame distinguishes the order.
  const reordered = decode(valid);
  reordered[3].requests.reverse();
  reordered[4].reverse();
  compare(encode(reordered.slice(0, 5)));
  reject(encode(reordered));
  const changed = structuredClone(missing);
  const row = changed[4].at(-1);
  row.cachedResult.resultCode = 'sha256:' + '0'.repeat(64);
  row.responseJson = JSON.stringify({ ok: true, resultCode: row.cachedResult.resultCode });
  compare(encode(changed.slice(0, 5)));
  reject(encode(changed));
  pass('counts alone cannot hide reordered callbacks or a changed final cache entry');

  const one = measuredFrames(await serviceComparisonFrames(1));
  assert.equal(measured(encode(one)).serviceHistory.providerClose.executionCalls, 1);
  one[4] = one[4][0];
  reject(encode(one));
  reject(full);
  mismatch(s => { s.requests[0].resultCode = null; });
  mismatch((s, b) => { b[0] = inspection(s.grantId, s.requests[0], 'NOT_RECORDED'); });
  for (const options of [{ status: 'ABSENT' }, { status: 'OUTCOME_UNKNOWN' }, { consumed: 1 }, { held: 1 }]) {
    const frames = measuredFrames(await serviceComparisonFrames(2, options));
    compare(encode(frames.slice(0, 5)));
    reject(encode(frames));
  }
  pass('measured comparison requires bound funding, complete consumption and a single stopped batch');
}

// Use the same declared history in two different wire formats. The ledger
// suite separately runs the provider control reader on a stopped ledger.
function localFrames(input) {
  const [profile, payer, grant, ...tail] = measuredFrames(input);
  const command = { version: 1, id: 'local.read', operation: 'READ_ORIGINAL_GRANT', argument: null };
  const reply = { version: 1, id: command.id, operation: command.operation, outcome: 'RETURNED', result: grant.history };
  return [profile, payer, command, reply, ...tail];
}

async function localCases(full, pass) {
  const text = encode(localFrames(full));
  const { providerRead, ...result } = local(text);
  assert.deepEqual(result, measured(encode(measuredFrames(full))));
  assert.deepEqual(providerRead, { operation: 'READ_ORIGINAL_GRANT', outcomeRecordDigest: 'NOT_REPORTED',
    processExit: 'NOT_ESTABLISHED', physicalRelease: 'NOT_ESTABLISHED' });
  assert.ok(Object.isFrozen(providerRead));
  const one = localFrames(await serviceComparisonFrames(1, { lifecycle: 'REVOKED' }));
  one[4].requests[0].resultCode = null;
  const lost = local(encode(one));
  assert.equal(lost.serviceHistory.observations[0].receiptMatch, 'NOT_SUPPLIED');
  assert.equal(lost.recordedGrant.storedLifecycle, 'REVOKED');
  assert.equal(lost.mayDispatchService, false);
  pass('local provider read matches one or one hundred stopped receipts without granting authority');

  const failure = { name: 'TypeError', message: 'FUNDING_HISTORY_COMPARISON_UNAVAILABLE' };
  const reject = input => assert.throws(() => local(input), failure);
  const mismatch = change => {
    const frames = decode(text);
    change(...frames.slice(2));
    reject(encode(frames));
  };
  assert.throws(() => held(text), failure);
  assert.throws(() => measured(text), failure);
  reject(encode(measuredFrames(full)));
  reject(text.slice(0, -1));
  reject(text + '\n');
  reject(text.replace('"operation":"READ_ORIGINAL_GRANT"', '"operation":"READ_ORIGINAL_GRANT","operation":"READ_ORIGINAL_GRANT"'));
  mismatch(command => { command.id = 'other'; });
  mismatch((command, reply) => { command.operation = reply.operation = 'STATUS'; });
  mismatch((command, reply) => { reply.result = { grantHistory: reply.result, expiredFundingHistory: {} }; });
  mismatch((command, reply) => { reply.result.originalFunding.offerVersion++; });
  pass('local issued history requires its own control pair and exact original funding');

  for (const options of [{ status: 'ABSENT' }, { status: 'OUTCOME_UNKNOWN' }, { absent: true },
    { consumed: 0 }, { consumed: 1, held: 1 }]) {
    reject(encode(localFrames(await serviceComparisonFrames(2, options))));
  }
  mismatch((command, reply, selection, batch) => { selection.requests.reverse(); batch.reverse(); });
  mismatch((command, reply, selection, batch) => { batch.pop(); });
  mismatch((command, reply, selection, batch, close, returned) => { returned.result.executionCalls++; });
  pass('local issued history refuses a stale balance, partial inspection or changed callback order');
}

export async function compareServiceHistoryCases() {
  const cases = [];
  const pass = id => cases.push({ id, status: 'PASS' });
  const full = await serviceComparisonFrames();
  await measuredCases(full, pass);
  await localCases(full, pass);
  const report = compare(full);
  const { serviceHistory: history, ...funding } = report;
  assert.deepEqual(funding, compareApiCreditFundingHistory(encode(decode(full).slice(0, 3))));
  assert.equal(history.selectedRequests, 100);
  assert.equal(history.consumptionComparison, 'EQUAL_COUNTS');
  assert.deepEqual([history.cachedSuccesses, history.localResponses, history.cacheOnly, history.noResult], [100, 100, 0, 0]);
  assert.ok(history.observations.every((r, i) => r.position === i + 1 && r.receiptMatch === 'MATCHED' && Object.isFrozen(r)));
  assert.equal(history.snapshotAtomicAcrossStores, false);
  assert.equal(report.serviceDelivery, 'NOT_ESTABLISHED');
  assert.equal(report.reconciliationRequired, true);
  assert.equal(report.authority, 'NONE');
  assert.doesNotMatch(canonicalJson(report), /declared\.|requestId|grantId|resultCode|responseJson|[0-9a-f]{64}|https:|\/synthetic/);
  pass('a hundred distinct issued receipts compare without releasing private values');

  const lost = decode(full);
  const selection = lost[3];
  const last = selection.requests.at(-1);
  lost[lost.length - 1] = inspection(selection.grantId, last, 'CACHED_SUCCESS', false);
  last.resultCode = null;
  const recovered = compare(encode(lost)).serviceHistory;
  assert.deepEqual([recovered.localResponses, recovered.cacheOnly, recovered.noResult], [99, 1, 0]);
  assert.deepEqual(recovered.observations.at(-1), { position: 100, status: 'CLIENT_RECONCILIATION_REQUIRED',
    backendStatus: 'CACHED_SUCCESS', source: 'BACKEND_CACHE', localReconciliationRequired: true, receiptMatch: 'NOT_SUPPLIED' });
  pass('a lost last response remains a cache observation even when totals agree');

  const uncertain = decode(await serviceComparisonFrames(3, { status: 'OUTCOME_UNKNOWN', held: 2, consumed: 0, lifecycle: 'REVOKED' }));
  const pending = uncertain[3];
  for (const [index, status] of ['OUTCOME_UNKNOWN', null, 'NOT_RECORDED'].entries()) {
    uncertain[4 + index] = inspection(pending.grantId, pending.requests[index], status);
  }
  const held = compare(encode(uncertain));
  assert.equal(held.localStatus, 'OUTCOME_UNKNOWN');
  assert.equal(held.ambiguityLatched, true);
  assert.equal(held.recordedGrant.storedLifecycle, 'REVOKED');
  assert.equal(held.recordedGrant.heldUnits, 2);
  assert.deepEqual(held.serviceHistory.observations.map(v => v.status), ['OUTCOME_UNKNOWN', 'CLIENT_ORIGINAL_NOT_RECORDED', 'NOT_RECORDED']);
  assert.ok(held.serviceHistory.observations.every(v => v.receiptMatch === 'NOT_CONFIRMED'));
  assert.equal(held.serviceHistory.noResult, 3);
  pass('missing originals and unresolved inspections retain held units and payer ambiguity');

  for (const [consumed, expected] of [[1, 'MORE_CACHED_SUCCESSES'], [3, 'MORE_CONSUMED_UNITS']]) {
    const delta = compare(await serviceComparisonFrames(2, { consumed, status: 'ABSENT', lifecycle: 'EXPIRED' }));
    assert.equal(delta.serviceHistory.consumptionComparison, expected);
    assert.equal(delta.payerCheckpoint, 'ABSENT');
    assert.equal(delta.recordedGrant.storedLifecycle, 'EXPIRED');
    assert.equal(delta.mayStartCompensation, false);
    assert.equal(delta.mayDispatchService, false);
  }
  pass('unequal snapshot counts never authorize compensation or another dispatch');

  const pair = await serviceComparisonFrames(2);
  function mismatch(change) {
    const frames = decode(pair);
    change(frames[3], frames[4], frames[5], frames);
    refuse(encode(frames));
  }
  refuse(await serviceComparisonFrames(1, { absent: true }));
  mismatch((list, a, b) => { list.grantId = a.grantId = b.grantId = 'grant_' + 'c'.repeat(64); });
  mismatch((list, a, b, frames) => {
    // Matching the selection and all service rows cannot fix a grant
    // that disagrees with the activation and the purchase.
    frames[2].history.record.grantId = list.grantId = a.grantId = b.grantId = 'grant_' + 'd'.repeat(64);
  });
  mismatch((list, a) => { a.grantId = 'other'; });
  mismatch((list, a) => { a.requestId = 'other'; });
  mismatch(list => list.requests.reverse());
  pass('every result requires its selected position and the purchased recorded grant');

  mismatch((list, a, b) => { list.requests[1].requestId = b.requestId = a.requestId; });
  mismatch(list => { list.requests[1].resultCode = list.requests[0].resultCode; });
  mismatch((list, a, b) => {
    list.requests[1].resultCode = null;
    b.cachedResult = a.cachedResult;
    b.responseJson = a.responseJson;
  });
  mismatch((list, a) => {
    list.requests[0].resultCode = a.cachedResult.resultCode = 'generic';
    a.responseJson = JSON.stringify({ ok: true, resultCode: 'generic' });
  });
  pass('duplicate originals and substituted or repeated issued receipts are refused');

  mismatch((list, a) => { a.mayDispatchService = true; });
  mismatch((list, a) => { a.originalCheckpointPinsMatched = false; });
  mismatch((list, a, b) => { b.responseJson = a.responseJson; });
  mismatch((list, a, b, frames) => { frames[4] = inspection(list.grantId, list.requests[0], 'UNRECOGNIZED'); });
  mismatch((list, a, b, frames) => {
    frames[4] = { ...inspection(list.grantId, list.requests[0], 'CACHED_SUCCESS', false),
      status: 'CACHED_SUCCESS', localReconciliationRequired: false };
  });
  pass('inspection authority status and local response contracts remain closed');

  mismatch(list => { list.serviceHistoryVersion = 2; });
  mismatch(list => { list.extra = true; });
  mismatch(list => { list.requests[0].extra = 'ignored'; });
  mismatch(list => { delete list.requests[0].resultCode; });
  mismatch(list => { list.requests[0].resultCode = 'invalid value'; });
  mismatch(list => { list.requests = []; });
  mismatch((list, a, b, frames) => { frames.pop(); });
  mismatch((list, a, b, frames) => { frames.push(b); });
  refuse(await serviceComparisonFrames(101, { consumed: 100 }));
  pass('only one bounded selection and one inspection per request are admitted');

  assert.throws(() => compareApiCreditFundingHistory(pair), TypeError);
  refuse(encode(decode(pair).slice(0, 3)));
  refuse(pair.slice(0, -1));
  refuse(pair + '\n');
  refuse(pair.replace('"serviceHistoryVersion":1', '"serviceHistoryVersion":1,"serviceHistoryVersion":1'));
  refuse(pair.replace('"recordedResultInspectionVersion":1', '"recordedResultInspectionVersion":1 '));
  refuse(pair + ' '.repeat(550000));
  pass('service frames keep strict canonical boundaries separate from the funding command');
  return cases;
}
