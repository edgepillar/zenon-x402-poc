// Actual pure model/execution contracts and acceptance verifier over memory.
// No actual provider, SQLite, process, capability authentication or key exists.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { canonicalJson } from '../src/canonical.js';
import { InMemoryServiceCreditModel } from '../src/service-credit-model.js';
import { createServiceCreditExecutionContract, hydrateServiceCreditExecutionContract, prepareServiceCreditExecution,
  fenceServiceCreditExecution, completeServiceCreditExecution } from '../src/service-credit-execution-contract.js';
import { bindIssuedProviderOperatorBootstrap, decodeIssuedProviderOperatorBootstrap } from '../src/issued-provider-operator-bootstrap.js';
import { EXECUTION_RECEIPT_TEMPLATE } from './api-credit-linux-acceptance-contract.mjs';
import { createApiCreditLinuxAcceptanceDataFixture } from './api-credit-linux-acceptance.behavior.mjs';
import { createApiCreditLinuxProviderDataFixture } from './api-credit-linux-provider.fixture.mjs';
import { captureApiCreditProviderLedgerProbeEnvelope as ledgerProbe } from './api-credit-linux-provider-contract.mjs';
import { captureApiCreditLedgerAcceptanceSelection as select, apiCreditLedgerProbeOptions as options,
  verifyApiCreditAcceptanceLedger as verify, readApiCreditAcceptanceLedger as read,
  readApiCreditAcceptancePayerHistory as readPayer } from './api-credit-linux-ledger-contract.mjs';

const F = Object.freeze, checks = [], clone = v => JSON.parse(JSON.stringify(v));
let saved = null;
const hash = v => 'sha256:' + createHash('sha256').update(canonicalJson(v)).digest('hex');
function envelope(state, revision = 401) { const v = { schemaVersion: 1, revision, state }; return { ...v, checksum: hash(v) }; }
function check(id, run) { checks.push(F({ id, run })); }
async function fixture() {
  if (saved === null) {
    const input = await createApiCreditLinuxAcceptanceDataFixture(), profile = JSON.parse(input.runProfile);
    const purchase = JSON.parse(profile.purchaseExpectationJson), commands = input.commands.trimEnd().split('\n').map(JSON.parse);
    const replies = input.runReplies.trimEnd().split('\n').map(JSON.parse), funding = JSON.parse(commands[1].input.originalGrantQueryProfile).originalFunding;
    const a = purchase.authorityProfile, offer = purchase.offer;
    const model = new InMemoryServiceCreditModel({ now: () => 2_000_000_000_000, deriveCost: () => 1 }); model.registerOffer(offer);
    const grant = model.activateGrantFromTrustedRecord({ activationVersion: 2, evidenceVersion: 1, inclusionAuthorizationDigest: 'sha256:' + 'e'.repeat(64), authorityProfileId: a.profileId, authorityProfileVersion: a.profileVersion,
      verifierVersion: a.verifierVersion, authorityRecordDigest: a.recordDigest, fundingPolicyId: offer.fundingPolicyId, fundingPolicyVersion: offer.fundingPolicyVersion,
      sourceSettlementId: 'acceptance.synthetic', ...funding, providerId: offer.providerId, serviceId: offer.serviceId, resourceId: offer.resourceId,
      resourceBinding: offer.resourceBinding, totalUnits: purchase.terms.totalUnits, expiresAt: purchase.terms.expiresAt,
      scheme: 'exact', paymentFlow: 'upfront', payer: funding.holderId, evidenceState: 'MOMENTUM_INCLUDED', confirmationPolicy: a.confirmationPolicy });
    commands[3].input.selectedGrantId = grant.grantId;
    const { input: selection, provider } = await createApiCreditLinuxProviderDataFixture();
    const { expectedExecution } = ledgerProbe({ version: 1, maximumOpenMs: 8000, selection });
    const { policy } = provider.executionSetup;
    let execution = createServiceCreditExecutionContract(provider.executionSetup);
    for (let i = 4; i < 105; i++) {
      const c = commands[i], request = { ...JSON.parse(c.input.originalRequestJson), grantId: grant.grantId };
      const proof = JSON.parse(Buffer.from(c.input.authorizationHeader.slice('ServiceCredit '.length), 'base64url'));
      c.input.grantId = grant.grantId; c.input.originalRequestJson = JSON.stringify(request);
      c.input.authorizationHeader = 'ServiceCredit ' + Buffer.from(JSON.stringify({ ...proof, grantId: grant.grantId })).toString('base64url');
      replies[i].result.grantId = grant.grantId;
      if (i === 104) continue;
      const r = model.reserveRequest(request).request;
      const projected = {}; for (const k of ['modelVersion', 'grantId', 'requestId', 'requestDigest', 'method', 'routeId', 'canonicalBodyDigest', 'selectedContentType', 'maxCostUnits', 'costUnits']) projected[k] = r[k];
      const prepared = prepareServiceCreditExecution({ state: execution, request: projected, policy,
        selectedDurationMs: provider.service.selectedDurationMs, wallClockStartMs: i * 10 });
      const fenced = fenceServiceCreditExecution({ state: prepared.state, executionId: prepared.execution.executionId, wallClockNowMs: i * 10 + 1 }).fenceTransitionCandidate;
      model.beginExecution({ grantId: r.grantId, requestId: r.requestId });
      const cachedResult = { statusCode: 200, contentType: 'application/json', resultCode: replies[i].result.resultCode };
      model.completeExecution({ grantId: r.grantId, requestId: r.requestId, cachedResult });
      const commitment = 'sha256:' + createHash('sha256').update('zenon-x402:service-credit-sqlite-result-v1\0').update(canonicalJson(cachedResult)).digest('hex');
      execution = completeServiceCreditExecution({ state: fenced.state, executionId: fenced.execution.executionId, resultCommitment: commitment, wallClockNowMs: i * 10 + 2 }).state;
    }
    const recovery = JSON.parse(input.recoveryProfile); recovery.selection.selectedGrantId = grant.grantId; recovery.payerOptions.selectedGrantId = grant.grantId;
    recovery.requestKey.grantId = grant.grantId; recovery.authorizationHeader = commands[4].input.authorizationHeader;
    const recovered = JSON.parse(input.recoveryReply); recovered.grantId = grant.grantId;
    input.commands = commands.map(c => canonicalJson(c) + '\n').join(''); input.runReplies = replies.map(r => canonicalJson(r) + '\n').join('');
    input.recoveryProfile = canonicalJson(recovery); input.recoveryReply = canonicalJson(recovered) + '\n';
    input.ledgerProfile = canonicalJson({ ledgerAcceptanceVersion: 1, backendOptions: recovery.backendOptions,
      allowedRoot: recovery.payerOptions.allowedRoot, expectedCostUnits: 1 });
    saved = F({ input: F(input), expectedExecution, before: canonicalJson(envelope(model.exportState())), execution: canonicalJson({ revision: 401, executionState: execution }) });
  }
  const input = { ...saved.input };
  return { input, token: select(input), expectedExecution: saved.expectedExecution, before: saved.before, execution: saved.execution, after: saved.before };
}
function mutated(text, change) { const v = JSON.parse(text); change(v); if (v.state) v.checksum = hash({ schemaVersion: v.schemaVersion, revision: v.revision, state: v.state }); return canonicalJson(v); }
async function refused(change) { const r = await fixture(); change(r); assert.throws(() => verify(r.token, r.before, r.execution, r.after, r.expectedExecution), /API_CREDIT_LINUX_LEDGER_ACCEPTANCE/); }
function ports(r, overrides = {}) {
  const trace = [];
  return { trace, value: {
    expectedExecution: r.expectedExecution,
    snapshot() { trace.push('snapshot'); return { ledger: r.before, execution: r.execution }; },
    close() { trace.push('close'); },
    ...overrides,
  } };
}
function payerHistory(r) {
  const commands = r.input.commands.trimEnd().split('\n').map(JSON.parse);
  const replies = r.input.runReplies.trimEnd().split('\n').map(JSON.parse);
  const serialized = commands[3].input.originalPayment.serializedCheckpoint;
  const requests = commands.slice(4, 104).map(({ input }, i) => ({
    grantId: input.grantId, requestId: input.requestId, originalRequestJson: input.originalRequestJson,
    resultCode: replies[i + 4].result.resultCode,
  }));
  return { fundingCheckpointSha256: createHash('sha256').update(serialized).digest('hex'), historyDigest: 'sha256:' + '1'.repeat(64),
    ownerEpoch: 2, requests: requests.reverse() };
}

// Rebuild the envelopes for each comparison. A mismatch must come from
// comparing the two histories, even when the payer rows are valid alone.
async function comparePayerRows(r, requests, mismatch) {
  const { payerRecoveryFixture, populateHistory } = await import('./payer-recovery.fixture.mjs');
  const { databasePath, allowedRoot, fundingResourceUrl, custodyPolicy } = JSON.parse(r.input.recoveryProfile).payerOptions;
  const selection = { databasePath, allowedRoot, resourceUrl: fundingResourceUrl, custodyPolicy };
  const { readHistory, trace } = await payerRecoveryFixture(selection);
  const { serializedCheckpoint } = JSON.parse(r.input.commands.split('\n')[3]).input.originalPayment;
  const ordered = requests.toSorted((a, b) => Buffer.compare(Buffer.from(a.requestId), Buffer.from(b.requestId)));
  const { expected } = populateHistory(selection, ordered.length, 1, { serializedCheckpoint, requests: ordered });
  const inspect = () => readPayer(r.token, F(options => {
    assert.deepEqual(options, selection);
    const history = readHistory(options);
    assert.deepEqual(history, expected);
    return history;
  }));
  let matched;
  if (mismatch) assert.throws(inspect, { stage: 'PAYER_HISTORY' });
  else {
    matched = inspect();
    assert.equal(matched.historyDigest, expected.historyDigest);
  }
  assert.deepEqual(trace.filter(Array.isArray), [['open', databasePath, true]]);
  assert.deepEqual(trace.filter(e => ['BEGIN', 'COMMIT', 'close'].includes(e)), ['BEGIN', 'COMMIT', 'close']);
  return matched;
}

check('deferred receipts must match the real product and both durable request histories', async () => {
  const r = await fixture();
  const { input } = await createApiCreditLinuxProviderDataFixture();
  const bootstrap = decodeIssuedProviderOperatorBootstrap(input.providerProfile);
  const { service: { execute } } = bindIssuedProviderOperatorBootstrap(bootstrap, null, null, F(() => 0), null);
  const signal = new AbortController().signal;
  const provider = JSON.parse(r.before);
  const execution = JSON.parse(r.execution);
  const executions = new Map(execution.executionState.executions.map(row => [row.request.requestId, row]));
  const codes = new Map();
  const replies = r.input.runReplies.trimEnd().split('\n').map(JSON.parse);
  const originalRequestIds = replies.slice(4, 104).map(row => row.result.requestId);
  for (const row of provider.state.requests) {
    const completed = executions.get(row.requestId);
    const { resultCode } = execute({ executionId: completed.executionId, signal });
    codes.set(row.requestId, resultCode);
    row.cachedResult.resultCode = resultCode;
    completed.resultCommitment = 'sha256:' + createHash('sha256')
      .update('zenon-x402:service-credit-sqlite-result-v1\0').update(canonicalJson(row.cachedResult)).digest('hex');
  }
  const responseJson = JSON.stringify({ ok: true, resultCode: EXECUTION_RECEIPT_TEMPLATE });
  for (const reply of replies.slice(4)) {
    Object.assign(reply.result, { resultCode: EXECUTION_RECEIPT_TEMPLATE, responseJson });
  }
  const recovery = JSON.parse(r.input.recoveryReply);
  recovery.cachedResult.resultCode = EXECUTION_RECEIPT_TEMPLATE;
  recovery.responseJson = responseJson;
  r.input.runReplies = replies.map(row => canonicalJson(row) + '\n').join('');
  r.input.recoveryReply = canonicalJson(recovery) + '\n';
  r.before = r.after = canonicalJson(envelope(provider.state));
  r.execution = canonicalJson(execution);
  r.token = select(r.input);
  assert.equal(read(r.token, ports(r).value).receiptCodesDigest,
    hash(originalRequestIds.map(id => codes.get(id))).slice('sha256:'.length));

  const payer = payerHistory(r);
  for (const row of payer.requests) row.resultCode = codes.get(row.requestId);
  assert.equal((await comparePayerRows(r, payer.requests, false)).status, 'PAYER_REQUEST_HISTORY_MATCHED');
  const other = select(r.input);
  read(other, ports(r).value);
  payer.requests[0].resultCode = payer.requests[1].resultCode;
  await comparePayerRows({ ...r, token: other }, payer.requests, true);

  // A different receipt still refuses if its matching commitment and full
  // provider checksum were recomputed consistently.
  const row = provider.state.requests[0];
  row.cachedResult.resultCode = codes.get(provider.state.requests[1].requestId);
  executions.get(row.requestId).resultCommitment = 'sha256:' + createHash('sha256')
    .update('zenon-x402:service-credit-sqlite-result-v1\0').update(canonicalJson(row.cachedResult)).digest('hex');
  const wrong = canonicalJson(envelope(provider.state));
  assert.throws(() => verify(select(r.input), wrong, canonicalJson(execution), wrong, r.expectedExecution),
    { stage: 'REQUEST_EXECUTION_BINDING' });
});

check('payer-history-matches-all-100-selected-originals-after-provider-close', async () => {
  const r = await fixture(), portsWithTrace = ports(r), expected = payerHistory(r);
  const selected = JSON.parse(r.input.recoveryProfile).payerOptions;
  assert.throws(() => readPayer(r.token, F(() => assert.fail('payer opened before provider close'))));
  read(r.token, portsWithTrace.value);
  let reads = 0;
  const reader = F(configuration => {
    reads++;
    assert.deepEqual(portsWithTrace.trace, ['snapshot', 'close']);
    assert.deepEqual(configuration, { databasePath: selected.databasePath, allowedRoot: selected.allowedRoot,
      resourceUrl: selected.fundingResourceUrl, custodyPolicy: selected.custodyPolicy });
    return expected;
  });
  assert.deepEqual(readPayer(r.token, reader), { status: 'PAYER_REQUEST_HISTORY_MATCHED', requests: 100,
    fundingCheckpointSha256: expected.fundingCheckpointSha256, historyDigest: expected.historyDigest,
    ownerEpoch: 2, storeCloseReturned: true, authority: 'NONE' });
  assert.throws(() => readPayer(r.token, reader));
  assert.equal(reads, 1);
});
check('payer-history-compares-real-v6-rows-with-the-provider-result-for-every-request', async () => {
  for (const changed of [false, true]) {
    const r = await fixture();
    const ledger = read(r.token, ports(r).value);
    const { requests } = payerHistory(r);
    if (changed) requests[50].resultCode = 'other.result';
    const matched = await comparePayerRows(r, requests, changed);
    if (!changed) assert.equal(matched.requests, ledger.successfulExecutions);
  }
});
check('payer-history-refuses-missing-foreign-and-changed-custody', async () => {
  const mutations = [
    history => { history.requests.pop(); },
    history => { history.requests[0] = history.requests[1]; },
    history => { history.requests[0].grantId = 'foreign'; },
    history => { history.requests[0].originalRequestJson += ' '; },
    history => { history.requests[0].resultCode = 'changed'; },
    history => { history.fundingCheckpointSha256 = '0'.repeat(64); },
    history => { history.historyDigest = history.historyDigest.slice('sha256:'.length); },
    history => { history.ownerEpoch = 0; },
  ];
  for (const mutate of mutations) {
    const r = await fixture(), history = payerHistory(r);
    read(r.token, ports(r).value);
    mutate(history);
    assert.throws(() => readPayer(r.token, F(() => history)), { stage: 'PAYER_HISTORY' });
  }
});
check('payer-history-refuses-uncertain-close-without-another-read', async () => {
  const r = await fixture();
  let reads = 0;
  const refuse = F(() => { reads++; throw Error('declared payer close uncertainty'); });
  read(r.token, ports(r).value);
  assert.throws(() => readPayer(r.token, refuse), /declared payer close uncertainty/u);
  assert.throws(() => readPayer(r.token, refuse));
  assert.equal(reads, 1);
  const r2 = await fixture();
  assert.throws(() => read(r2.token, ports(r2, { close: () => true }).value));
  assert.throws(() => readPayer(r2.token, refuse));
  assert.equal(reads, 1);
});
check('one-original-grant-100-real-model-debits-and-execution-contract-results-match', async () => {
  const r = await fixture(), observed = verify(r.token, r.before, r.execution, r.after, r.expectedExecution);
  assert.deepEqual([observed.grants, observed.requests, observed.successfulExecutions, observed.consumedUnits, observed.heldUnits, observed.availableUnits], [1, 100, 100, 100, 0, 0]);
  assert.equal(observed.totalUnits, 100); assert.equal(observed.revision, 401); assert.equal(observed.atomicSnapshot, false);
});
check('a different provider ledger, policy or duration cannot explain the same 100 successes', async () => {
  const { input } = await createApiCreditLinuxProviderDataFixture();
  for (const change of [
    p => { p.executionSetup.ledgerId = 'another.ledger'; },
    p => { p.executionSetup.policy.policyVersion++; },
    p => { p.service.selectedDurationMs = p.executionSetup.policy.maxDurationMs; },
  ]) {
    const r = await fixture(), profile = JSON.parse(input.providerProfile);
    change(profile);
    const selection = { ...input, providerProfile: canonicalJson(profile) };
    const { expectedExecution } = ledgerProbe({ version: 1, maximumOpenMs: 8000, selection });
    const p = ports(r, { expectedExecution });
    assert.throws(() => read(r.token, p.value), { stage: 'EXECUTION_SELECTION' });
    assert.deepEqual(p.trace, ['snapshot', 'close']);
    assert.throws(() => readPayer(r.token, F(() => payerHistory(r))), { stage: 'PAYER_HISTORY' });
    assert.throws(() => read(r.token, p.value));
    assert.equal(p.trace.length, 2);
  }
});
check('all executions must use the selected duration even with valid IDs and commitments', async () => {
  const r = await fixture(), durable = JSON.parse(r.execution);
  const last = durable.executionState.executions.pop();
  const state = hydrateServiceCreditExecutionContract(durable.executionState);
  const prepared = prepareServiceCreditExecution({ state, request: last.request, policy: last.policy,
    selectedDurationMs: last.selectedDurationMs + 1, wallClockStartMs: last.wallClockStartMs });
  const fenced = fenceServiceCreditExecution({ state: prepared.state, executionId: prepared.execution.executionId,
    wallClockNowMs: last.wallClockStartMs + 1 }).fenceTransitionCandidate;
  durable.executionState = completeServiceCreditExecution({ state: fenced.state, executionId: fenced.execution.executionId,
    resultCommitment: last.resultCommitment, wallClockNowMs: last.wallClockStartMs + 2 }).state;
  assert.equal(hydrateServiceCreditExecutionContract(durable.executionState).executions.length, 100);
  assert.throws(() => verify(r.token, r.before, canonicalJson(durable), r.after, r.expectedExecution),
    { stage: 'EXECUTION_SELECTION' });
});
check('missing or malformed execution selection cannot start the snapshot read', async () => {
  const r = await fixture();
  for (const expectedExecution of [undefined, { ...r.expectedExecution, selectedDurationMs: 0 },
    { ...r.expectedExecution, generationId: 'invalid' }]) {
    const p = ports(r, { expectedExecution });
    assert.throws(() => read(r.token, p.value));
    assert.deepEqual(p.trace, []);
  }
  assert.throws(() => verify(r.token, r.before, r.execution, r.after));
  assert.equal(read(r.token, ports(r).value).successfulExecutions, 100);
});
check('selection-retains-the-existing-106-command-and-independent-original-preflight', async () => {
  const r = await fixture(); const wire = JSON.parse(r.input.commands.split('\n')[4]).input.originalRequestJson;
  assert.notEqual(wire, canonicalJson(JSON.parse(wire))); assert.equal(r.token.summary.commandFrames, 106); assert.equal(r.token.summary.distinctRequests, 100);
  assert.equal(r.token.summary.exactReplays, 1); assert.equal(r.token.summary.version, 2); assert.equal(r.token.summary.ledgerProbeProcesses, 2);
  const changed = { ...r.input, commands: r.input.commands.replace('"operation":"prepare"', '"operation":"inspect"') };
  assert.throws(() => select(changed));
});
check('database-and-limits-are-the-same-explicit-recovery-backend', async () => {
  const r = await fixture(), v = options(r.token), recovery = JSON.parse(r.input.recoveryProfile);
  assert.equal(v.databasePath, recovery.backendOptions.databasePath); assert.equal(v.allowedRoot, recovery.payerOptions.allowedRoot);
  assert.equal(v.maxRequests, recovery.backendOptions.limits.maxRequests);
  const p = JSON.parse(r.input.ledgerProfile); p.backendOptions.databasePath += '.other'; assert.throws(() => select({ ...r.input, ledgerProfile: canonicalJson(p) }));
});
check('missing-cost-or-a-raised-unit-price-cannot-select-a-different-scenario', async () => {
  const r = await fixture(); for (const value of [undefined, 0, 2, '1']) { const p = JSON.parse(r.input.ledgerProfile); p.expectedCostUnits = value; if (value === undefined) delete p.expectedCostUnits; assert.throws(() => select({ ...r.input, ledgerProfile: canonicalJson(p) })); }
});
check('snapshot-payload-and-output-digests-do-not-echo-originals-or-proof-data', async () => {
  const r = await fixture(), text = JSON.stringify(verify(r.token, r.before, r.execution, r.after, r.expectedExecution));
  for (const marker of ['grant_', 'zenontx:', '/synthetic/', 'ServiceCredit ', 'paymentRequired']) assert.equal(text.includes(marker), false);
  assert.equal(r.token.summary.persistedLedgerAcceptance, 'NOT_EXECUTED');
});
check('stale-execution-revision-refuses', async () => { await refused(r => { r.execution = mutated(r.execution, v => { v.revision--; }); }); });
check('changed-ledger-between-bracketing-reads-refuses-even-with-a-new-valid-checksum', async () => { await refused(r => { r.after = mutated(r.after, v => { v.revision++; }); }); });
check('tampered-public-ledger-checksum-refuses', async () => { await refused(r => { r.before = r.after = mutated(r.before, v => {}); const v = JSON.parse(r.before); v.checksum = 'sha256:' + 'f'.repeat(64); r.before = r.after = canonicalJson(v); }); });
check('missing-or-extra-request-cannot-be-counted-as-100', async () => { await refused(r => { r.before = r.after = mutated(r.before, v => { v.state.requests.pop(); }); }); });
check('missing-execution-with-100-successful-ledger-rows-refuses', async () => { await refused(r => { r.execution = mutated(r.execution, v => { v.executionState.executions.pop(); }); }); });
check('another-original-payment-cannot-be-used-for-the-selected-grant', async () => { await refused(r => { r.before = r.after = mutated(r.before, v => { v.state.grants[0].activation.transactionId = 'zenontx:' + 'f'.repeat(64); }); }); });
check('changed-purchase-lifetime-does-not-renew-the-original-grant', async () => { await refused(r => { r.before = r.after = mutated(r.before, v => { v.state.grants[0].expiresAt++; }); }); });
check('changed-request-identity-refuses-even-with-the-same-request-count', async () => { await refused(r => { r.before = r.after = mutated(r.before, v => { v.state.requests[0].routeId = 'foreign'; }); }); });
check('cached-result-must-match-the-original-response-and-execution-commitment', async () => { await refused(r => { r.before = r.after = mutated(r.before, v => { v.state.requests[0].cachedResult.resultCode = 'changed'; }); }); });
check('a-successful-execution-with-another-result-commitment-refuses', async () => { await refused(r => { r.execution = mutated(r.execution, v => { v.executionState.executions[0].resultCommitment = 'sha256:' + 'f'.repeat(64); }); }); });
check('unit-counters-must-preserve-the-purchased-total-and-no-held-units', async () => { await refused(r => { r.before = r.after = mutated(r.before, v => { v.state.grants[0].consumedUnits--; v.state.grants[0].availableUnits++; }); }); });
check('unknown-or-unfenced-execution-never-becomes-a-successful-run', async () => { await refused(r => { r.execution = mutated(r.execution, v => { v.executionState.executions[0].terminalClassification = 'NONE'; v.executionState.executions[0].resultCommitment = null; }); }); });
check('canonical-bounded-snapshot-strings-are-required', async () => {
  await refused(r => { r.before = ' ' + r.before; }); await refused(r => { r.execution = 'x'.repeat(1048577); });
});
check('one-owned-read-orders-compound-snapshot-and-void-close-before-output', async () => {
  const r = await fixture(), p = ports(r), observed = read(r.token, p.value);
  assert.deepEqual(p.trace, ['snapshot', 'close']); assert.equal(observed.storeCloseReturned, true); assert.equal(observed.physicalRelease, 'NOT_ESTABLISHED');
});
check('throwing-read-retains-the-owner-without-close-or-a-second-attempt', async () => {
  const r = await fixture(), p = ports(r, { snapshot() { p.trace.push('throw'); throw Error('declared read refusal'); } });
  assert.throws(() => read(r.token, p.value)); assert.deepEqual(p.trace, ['throw']); assert.throws(() => read(r.token, p.value)); assert.deepEqual(p.trace, ['throw']);
});
check('opaque-read-receipts-do-not-enter-then-getters-or-force-close', async () => {
  const r = await fixture(); let entered = 0; const opaque = { get then() { entered++; throw Error(); } };
  const p = ports(r, { snapshot() { p.trace.push('opaque'); return opaque; } }); assert.throws(() => read(r.token, p.value)); assert.equal(entered, 0); assert.deepEqual(p.trace, ['opaque']);
});
check('known-semantic-conflict-closes-once-and-withholds-observation', async () => {
  const r = await fixture(); r.execution = mutated(r.execution, v => { v.revision++; }); const p = ports(r);
  assert.throws(() => read(r.token, p.value)); assert.deepEqual(p.trace, ['snapshot', 'close']); assert.throws(() => read(r.token, p.value)); assert.equal(p.trace.length, 2);
});
check('nonvoid-or-throwing-close-never-publishes-or-retries', async () => {
  for (const throws of [false, true]) { const r = await fixture(), p = ports(r, { close() { p.trace.push('bad-close'); if (throws) throw Error(); return true; } });
    assert.throws(() => read(r.token, p.value)); assert.throws(() => read(r.token, p.value)); assert.deepEqual(p.trace, ['snapshot', 'bad-close']); }
});
check('copied-tokens-and-proxy-callbacks-cannot-acquire-a-store-read', async () => {
  const r = await fixture(), p = ports(r); assert.throws(() => options({ ...r.token })); assert.throws(() => read(F({ ...r.token }), p.value));
  let entered = 0; assert.throws(() => read(r.token, new Proxy({}, { ownKeys() { entered++; return []; } }))); assert.equal(entered, 0); assert.deepEqual(p.trace, []);
});
check('successful-history-retains-none-authority-and-open-native-gates', async () => {
  const r = await fixture(), observed = verify(r.token, r.before, r.execution, r.after, r.expectedExecution);
  assert.equal(observed.authority, 'NONE'); assert.equal(observed.mayDispatchService, false); assert.equal(observed.serviceDelivery, 'NOT_ESTABLISHED');
  assert.equal(observed.G1Acceptance, 'NOT_ESTABLISHED'); assert.equal(observed.G2Acceptance, 'NOT_ESTABLISHED');
});

export const createApiCreditLinuxLedgerDataFixture = fixture;
export const apiCreditLinuxLedgerDataCases = F(checks);
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cases = [];
  for (const c of checks) { try { await c.run(); cases.push({ id: c.id, status: 'PASS' }); }
    catch (error) { cases.push({ id: c.id, status: 'FAIL', message: String(error?.message ?? error) + (typeof error?.stage === 'string' ? ':' + error.stage : '') }); break; } }
  const failed = cases.filter(c => c.status !== 'PASS').length;
  process.stdout.write(JSON.stringify({ qualification: 'G1_LINUX_LEDGER_ACCEPTANCE_DATA', passed: cases.length - failed, failed, cases,
    nativeExecutions: 0, SDK: 0, SQLite: 0, keys: 0, signatures: 0, sockets: 0, nonceSearches: 0, nodeChildren: 0, actualPrepare: 0,
    fixtureProvenance: 'DECLARED_MEMORY_MODEL_AND_EXECUTION_CONTRACT', LinuxAcceptance: 'NOT_ESTABLISHED', G1: 'OPEN', G2: 'OPEN' }) + '\n');
  if (failed) process.exitCode = 1;
}
