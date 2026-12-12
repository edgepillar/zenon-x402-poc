// Actual pure model/execution contracts and acceptance verifier over memory.
// No actual provider, SQLite, process, capability authentication or key exists.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { canonicalJson } from '../src/canonical.js';
import { InMemoryServiceCreditModel } from '../src/service-credit-model.js';
import { createServiceCreditExecutionContract, prepareServiceCreditExecution,
  fenceServiceCreditExecution, completeServiceCreditExecution } from '../src/service-credit-execution-contract.js';
import { bindIssuedProviderOperatorBootstrap, decodeIssuedProviderOperatorBootstrap } from '../src/issued-provider-operator-bootstrap.js';
import { EXECUTION_RECEIPT_TEMPLATE } from './api-credit-linux-acceptance-contract.mjs';
import { createApiCreditLinuxAcceptanceDataFixture } from './api-credit-linux-acceptance.behavior.mjs';
import { createApiCreditLinuxProviderDataFixture } from './api-credit-linux-provider.fixture.mjs';
import { createApiCreditServiceCommitLossDownstream } from './api-credit-linux-service-loss-downstream.mjs';
import { captureApiCreditLedgerAcceptanceSelection as select, apiCreditLedgerProbeOptions as options,
  verifyApiCreditAcceptanceLedger as verify, readApiCreditAcceptanceLedger as read,
  verifyApiCreditServiceCommitLossLedger as verifyServiceCommitLoss,
  readApiCreditServiceCommitLossLedger as readServiceCommitLoss,
  apiCreditServiceCommitLossRecoveryReply as serviceCommitLossReply, apiCreditServiceCommitLossWireSelection,
  captureApiCreditHandoffRefusalLedger as selectRefusal, readApiCreditHandoffRefusalLedger as readRefusal,
  readApiCreditFundingAckLossLedger as readAckLoss,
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
    const policy = { policyId: 'acceptance.synthetic', policyVersion: 1, maxDurationMs: 1000 };
    let execution = createServiceCreditExecutionContract({ ledgerId: 'acceptance.synthetic', policy, capacity: 100 });
    for (let i = 4; i < 105; i++) {
      const c = commands[i], request = { ...JSON.parse(c.input.originalRequestJson), grantId: grant.grantId };
      const proof = JSON.parse(Buffer.from(c.input.authorizationHeader.slice('ServiceCredit '.length), 'base64url'));
      c.input.grantId = grant.grantId; c.input.originalRequestJson = JSON.stringify(request);
      c.input.authorizationHeader = 'ServiceCredit ' + Buffer.from(JSON.stringify({ ...proof, grantId: grant.grantId })).toString('base64url');
      replies[i].result.grantId = grant.grantId;
      if (i === 104) continue;
      const r = model.reserveRequest(request).request;
      const projected = {}; for (const k of ['modelVersion', 'grantId', 'requestId', 'requestDigest', 'method', 'routeId', 'canonicalBodyDigest', 'selectedContentType', 'maxCostUnits', 'costUnits']) projected[k] = r[k];
      const prepared = prepareServiceCreditExecution({ state: execution, request: projected, policy, selectedDurationMs: 1000, wallClockStartMs: i * 10 });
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
    saved = F({ input: F(input), before: canonicalJson(envelope(model.exportState())), execution: canonicalJson({ revision: 401, executionState: execution }) });
  }
  const input = { ...saved.input };
  return { input, token: select(input), before: saved.before, execution: saved.execution, after: saved.before };
}
function mutated(text, change) { const v = JSON.parse(text); change(v); if (v.state) v.checksum = hash({ schemaVersion: v.schemaVersion, revision: v.revision, state: v.state }); return canonicalJson(v); }
async function refused(change) { const r = await fixture(); change(r); assert.throws(() => verify(r.token, r.before, r.execution, r.after), /API_CREDIT_LINUX_LEDGER_ACCEPTANCE/); }
function ports(r, overrides = {}) {
  const trace = [];
  return { trace, value: { snapshot() { trace.push('snapshot'); return { ledger: r.before, execution: r.execution }; },
    close() { trace.push('close'); }, ...overrides } };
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

async function receiptFixture() {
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
  return { r, codes, originalRequestIds };
}

check('deferred receipts must match the real product and both durable request histories', async () => {
  const { r, codes, originalRequestIds } = await receiptFixture();
  assert.equal(read(r.token, ports(r).value).receiptCodesDigest,
    hash(originalRequestIds.map(id => codes.get(id))).slice('sha256:'.length));

  const payer = payerHistory(r);
  for (const row of payer.requests) row.resultCode = codes.get(row.requestId);
  assert.equal(readPayer(r.token, F(() => payer)).status, 'PAYER_REQUEST_HISTORY_MATCHED');
  const other = select(r.input);
  read(other, ports(r).value);
  payer.requests[0].resultCode = payer.requests[1].resultCode;
  assert.throws(() => readPayer(other, F(() => payer)), { stage: 'PAYER_HISTORY' });

  // A different receipt still refuses if its matching commitment and full
  // provider checksum were recomputed consistently.
  const provider = JSON.parse(r.before), execution = JSON.parse(r.execution);
  const executions = new Map(execution.executionState.executions.map(row => [row.request.requestId, row]));
  const row = provider.state.requests[0];
  row.cachedResult.resultCode = codes.get(provider.state.requests[1].requestId);
  executions.get(row.requestId).resultCommitment = 'sha256:' + createHash('sha256')
    .update('zenon-x402:service-credit-sqlite-result-v1\0').update(canonicalJson(row.cachedResult)).digest('hex');
  const wrong = canonicalJson(envelope(provider.state));
  assert.throws(() => verify(select(r.input), wrong, canonicalJson(execution), wrong),
    { stage: 'REQUEST_EXECUTION_BINDING' });
});

async function serviceCommitLossFixture(index = 0) {
  const { r, codes, originalRequestIds } = await receiptFixture();
  const provider = JSON.parse(r.before), retained = JSON.parse(r.execution);
  const requestId = originalRequestIds[index], request = provider.state.requests.find(row => row.requestId === requestId);
  retained.executionState.executions = retained.executionState.executions.filter(row => row.request.requestId === requestId);
  const { ledgerId, policy, capacity } = retained.executionState;
  const selectedDurationMs = retained.executionState.executions[0].selectedDurationMs;
  const providerExecution = { executionSetup: { ledgerId, policy, capacity }, selectedDurationMs };
  const grant = provider.state.grants[0];
  grant.consumedUnits = 1;
  grant.availableUnits = grant.totalUnits - 1;
  provider.state.requests = [request];
  r.before = canonicalJson(envelope(provider.state, 6));
  r.execution = canonicalJson({ ...retained, revision: 6 });
  r.token = select(r.input, providerExecution);
  return { r, requestId, resultCode: codes.get(requestId), providerExecution };
}

check('service-commit-loss-ledger-binds-one-debit-and-one-execution-to-the-backend-only-read', async () => {
  const { r, requestId, resultCode, providerExecution } = await serviceCommitLossFixture();
  const { value, trace } = ports(r);
  assert.throws(() => serviceCommitLossReply(r.token));
  const observed = readServiceCommitLoss(r.token, value);
  assert.deepEqual(trace, ['snapshot', 'close']);
  assert.equal(observed.requests, 1);
  assert.equal(observed.successfulExecutions, 1);
  assert.equal(observed.consumedUnits, 1);
  assert.equal(observed.heldUnits, 0);
  assert.equal(observed.availableUnits, observed.totalUnits - 1);
  assert.equal(observed.resultCode, resultCode);
  assert.equal(observed.G2Acceptance, 'NOT_ESTABLISHED');
  const line = serviceCommitLossReply(r.token), reply = JSON.parse(line);
  assert.equal(line, canonicalJson(reply) + '\n');
  assert.equal(reply.requestId, requestId);
  assert.deepEqual(reply.cachedResult, { statusCode: 200, contentType: 'application/json', resultCode });
  assert.equal(reply.source, 'BACKEND_CACHE');
  assert.equal(reply.responseJson, null);
  assert.equal(reply.status, 'CLIENT_RECONCILIATION_REQUIRED');
  assert.equal(reply.localReconciliationRequired, true);
  assert.equal(reply.mayDispatchService, false);
  assert.throws(() => readServiceCommitLoss(r.token, value));
  assert.deepEqual(trace, ['snapshot', 'close']);
  assert.throws(() => verify(select(r.input, providerExecution), r.before, r.execution, r.before), { stage: 'COUNTS' });
});

check('service-commit-loss-rejects-a-different-original-a-second-debit-or-a-changed-commitment', async () => {
  const { r, providerExecution } = await serviceCommitLossFixture();
  const foreign = (await serviceCommitLossFixture(1)).r;
  assert.throws(() => verifyServiceCommitLoss(foreign.token, foreign.before, foreign.execution),
    { stage: 'REQUEST_EXECUTION_BINDING' });
  const overcharged = mutated(r.before, value => {
    value.state.grants[0].consumedUnits++;
    value.state.grants[0].availableUnits--;
  });
  assert.throws(() => verifyServiceCommitLoss(r.token, overcharged, r.execution));
  const wrongResult = mutated(r.execution, value => { value.executionState.executions[0].resultCommitment = 'sha256:' + '0'.repeat(64); });
  assert.throws(() => verifyServiceCommitLoss(r.token, r.before, wrongResult), { stage: 'REQUEST_EXECUTION_BINDING' });
  const { r: full } = await receiptFixture();
  assert.throws(() => verifyServiceCommitLoss(select(r.input, providerExecution), full.before, full.execution),
    { stage: 'COUNTS' });
});

check('service-commit-loss-withholds-the-recovery-frame-when-the-read-only-close-is-uncertain', async () => {
  const { r } = await serviceCommitLossFixture();
  for (const close of [() => false, () => { throw new TypeError('declared unknown close'); }]) {
    const { trace, value } = ports(r, { close });
    assert.throws(() => readServiceCommitLoss(r.token, value));
    assert.throws(() => serviceCommitLossReply(r.token));
    assert.throws(() => readServiceCommitLoss(r.token, value));
    assert.deepEqual(trace, ['snapshot']);
    r.token = (await serviceCommitLossFixture()).r.token;
  }
});

function serviceLossDelivery(r, resultCode, options = {}) {
  const command = JSON.parse(r.input.commands.split('\n')[4]);
  const url = new URL(command.input.serviceResourceUrl);
  const request = { method: 'POST', url: url.pathname, httpVersion: '1.1', socket: { encrypted: true },
    rawHeaders: ['Host', url.host, 'Connection', 'close', 'Content-Length', '0', 'Authorization', command.input.authorizationHeader] };
  const events = [];
  const body = Buffer.from(JSON.stringify({ ok: true, resultCode }));
  const response = {
    setHeader(name, value) { events.push(['wire header', name, value]); },
    end(value) { events.push(['wire body', value]); },
  };
  const sink = F({
    handle: F((_request, output) => {
      events.push('handle');
      output.statusCode = options.status ?? 200;
      output.setHeader('Content-Type', 'application/json');
      output.end(options.body ?? body);
    }),
    close: F(done => done.success()),
  });
  const delivery = createApiCreditServiceCommitLossDownstream(r.token, F(() => {
    events.push('read');
    return options.snapshot ?? F({ ledger: r.before, execution: r.execution });
  }), sink);
  const transport = F({ abort: F(() => { events.push('abort'); return options.abort?.(); }) });
  return { ...delivery, transport, events, request, response, body };
}

check('service-loss-downstream-reads-the-one-committed-result-before-withholding-all-success-bytes', async () => {
  const { r, resultCode, providerExecution } = await serviceCommitLossFixture();
  const delivery = serviceLossDelivery(r, resultCode);
  const { request, response, transport, downstream, events, receipt, body } = delivery;
  assert.throws(() => receipt());
  downstream.handle(request, response, transport, undefined);
  assert.deepEqual(events, ['handle', 'read', 'abort']);
  assert.equal(response.statusCode, undefined);
  const { storeCloseReturned, ...observed } = readServiceCommitLoss(select(r.input, providerExecution), ports(r).value);
  assert.equal(storeCloseReturned, true);
  const pin = bytes => ({ bytes: Buffer.byteLength(bytes), sha256: createHash('sha256').update(bytes).digest('hex') });
  assert.deepEqual(receipt(), {
    version: 1, status: 'SERVICE_COMMIT_STOP_REQUESTED',
    cutpointPin: apiCreditServiceCommitLossWireSelection(r.token).cutpointPin,
    ledgerObservationPin: pin(canonicalJson(observed)), responsePin: pin(body),
    authority: 'NONE', nativeDeliveryLoss: 'NOT_ESTABLISHED', physicalResourceRelease: 'NOT_QUALIFIED',
  });
  assert.throws(() => serviceLossDelivery(r, resultCode));
  assert.throws(() => downstream.handle(request, response, transport, undefined));
  assert.deepEqual(events, ['handle', 'read', 'abort']);
  assert.throws(() => receipt());
});

check('service-loss-downstream-holds-the-cutpoint-on-an-unmatched-store-or-response-and-never-repeats-abort', async () => {
  const { r, resultCode, providerExecution } = await serviceCommitLossFixture();
  const { r: foreign } = await serviceCommitLossFixture(1);
  let accessorEntered = false;
  for (const [options, expectedEvents] of [
    [{ snapshot: F({ get ledger() { accessorEntered = true; return r.before; }, execution: r.execution }) }, ['handle', 'read']],
    [{ snapshot: F({ ledger: foreign.before, execution: foreign.execution }) }, ['handle', 'read']],
    [{ body: Buffer.from(JSON.stringify({ ok: true, resultCode: 'sha256:' + '0'.repeat(64) })) }, ['handle', 'read']],
    [{ body: JSON.stringify({ ok: true, resultCode }) }, ['handle']],
    [{ abort: () => false }, ['handle', 'read', 'abort']],
  ]) {
    r.token = select(r.input, providerExecution);
    const { downstream, request, response, transport, events, receipt } = serviceLossDelivery(r, resultCode, options);
    assert.throws(() => downstream.handle(request, response, transport, undefined));
    assert.throws(() => receipt());
    assert.throws(() => downstream.handle(request, response, transport, undefined));
    assert.deepEqual(events, expectedEvents);
  }
  assert.equal(accessorEntered, false);
});

check('service-loss-downstream-passes-other-routes-or-refusals-without-reading-the-ledger', async () => {
  const { r, resultCode, providerExecution } = await serviceCommitLossFixture();
  for (const scenario of ['foreign proof', 'funding', 'normal refusal']) {
    r.token = select(r.input, providerExecution);
    const options = scenario === 'normal refusal' ? { status: 503, body: Buffer.from('declared refusal') } : {};
    const { downstream, request, response, transport, events, receipt } = serviceLossDelivery(r, resultCode, options);
    if (scenario === 'foreign proof') request.rawHeaders[request.rawHeaders.length - 1] = 'ServiceCredit DECLARED_OTHER';
    if (scenario === 'funding') request.url = '/funding';
    downstream.handle(request, response, transport, undefined);
    assert.deepEqual(events.map(event => Array.isArray(event) ? event[0] : event), ['handle', 'wire header', 'wire body']);
    assert.throws(() => receipt());
  }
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
  const r = await fixture(), observed = verify(r.token, r.before, r.execution, r.after);
  assert.deepEqual([observed.grants, observed.requests, observed.successfulExecutions, observed.consumedUnits, observed.heldUnits, observed.availableUnits], [1, 100, 100, 100, 0, 0]);
  assert.equal(observed.totalUnits, 100); assert.equal(observed.revision, 401); assert.equal(observed.atomicSnapshot, false);
});
check('provider-bound-ledger-requires-the-selected-generation-and-every-execution-duration', async () => {
  const r = await fixture(), { executionState } = JSON.parse(r.execution);
  const executionSetup = {
    ledgerId: executionState.ledgerId, policy: executionState.policy, capacity: executionState.capacity,
  };
  const selectedDurationMs = executionState.executions[0].selectedDurationMs;
  const selected = { executionSetup, selectedDurationMs };
  const matching = ports(r);
  assert.equal(read(select(r.input, selected), matching.value).successfulExecutions, 100);
  assert.deepEqual(matching.trace, ['snapshot', 'close']);

  for (const selection of [
    { ...selected, executionSetup: { ...executionSetup, ledgerId: 'acceptance.other' } },
    { ...selected, executionSetup: { ...executionSetup, policy: { ...executionSetup.policy, policyVersion: 2 } } },
    { ...selected, selectedDurationMs: selectedDurationMs - 1 },
  ]) {
    const observed = ports(r);
    assert.throws(() => read(select(r.input, selection), observed.value), { stage: 'EXECUTION_PROFILE' });
    assert.deepEqual(observed.trace, ['snapshot', 'close']);
  }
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
  const r = await fixture(), text = JSON.stringify(verify(r.token, r.before, r.execution, r.after));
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
check('one-compound-snapshot-and-void-close-before-output', async () => {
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
check('handoff refusal requires the selected fresh ledger after offer and execution setup', async () => {
  const { input, provider } = await createApiCreditLinuxProviderDataFixture();
  const model = new InMemoryServiceCreditModel({ now: () => 0, deriveCost: () => 1 });
  model.registerOffer(provider.offer);
  const state = model.exportState(), execution = createServiceCreditExecutionContract(provider.executionSetup);
  const ledger = canonicalJson(envelope(state, 2));
  const executions = canonicalJson({ revision: 2, executionState: execution });
  const selection = selectRefusal(input.providerProfile);
  assert.deepEqual(selection.options, provider.serviceStore);

  const observed = ports({ before: ledger, execution: executions });
  const result = readRefusal(selection, observed.value);
  assert.deepEqual([result.revision, result.offers, result.grants, result.requests, result.executions], [2, 1, 0, 0, 0]);
  assert.equal(result.status, 'HANDOFF_REFUSAL_PROVIDER_LEDGER_MATCHED');
  assert.equal(result.atomicSnapshot, true);
  assert.equal(result.storeCloseReturned, true);
  assert.equal(result.physicalRelease, 'NOT_ESTABLISHED');
  assert.equal(result.authority, 'NONE');
  assert.deepEqual(observed.trace, ['snapshot', 'close']);
  assert.throws(() => readRefusal(selection, observed.value));
  assert.deepEqual(observed.trace, ['snapshot', 'close']);

  const differences = [
    [canonicalJson(envelope(state, 3)), canonicalJson({ revision: 3, executionState: execution })],
    [mutated(ledger, v => { v.state.grants.push({ grantId: 'declared.unexpected' }); }), executions],
    [mutated(ledger, v => { v.state.requests.push({ requestId: 'declared.unexpected' }); }), executions],
    [ledger, mutated(executions, v => { v.executionState.executions.push({ executionId: 'declared.unexpected' }); })],
    [mutated(ledger, v => { v.state.offers[0].offerVersion++; }), executions],
  ];
  for (const [before, after] of differences) {
    const sample = ports({ before, execution: after });
    assert.throws(() => readRefusal(selectRefusal(input.providerProfile), sample.value));
    assert.deepEqual(sample.trace, ['snapshot', 'close']);
  }
  const closeUnknown = ports({ before: ledger, execution: executions }, { close() { return false; } });
  assert.throws(() => readRefusal(selectRefusal(input.providerProfile), closeUnknown.value));
});
check('funding ACK loss observes a fresh provider ledger with no grant, request or execution', async () => {
  const { input, provider } = await createApiCreditLinuxProviderDataFixture();
  const model = new InMemoryServiceCreditModel({ now: () => 0, deriveCost: () => 1 });
  model.registerOffer(provider.offer);
  const ledger = canonicalJson(envelope(model.exportState(), 2));
  const execution = canonicalJson({ revision: 2, executionState: createServiceCreditExecutionContract(provider.executionSetup) });
  const selection = selectRefusal(input.providerProfile);
  const original = ports({ before: ledger, execution });
  const result = readAckLoss(selection, original.value);
  assert.equal(result.status, 'FUNDING_ACK_LOSS_PROVIDER_LEDGER_MATCHED');
  assert.deepEqual([result.grants, result.requests, result.executions], [0, 0, 0]);
  assert.deepEqual(original.trace, ['snapshot', 'close']);
  assert.throws(() => readRefusal(selection, original.value));
  const changed = ports({ before: mutated(ledger, v => v.state.grants.push({ grantId: 'declared.unexpected' })), execution });
  assert.throws(() => readAckLoss(selectRefusal(input.providerProfile), changed.value), { stage: 'FUNDING_ACK_LOSS_LEDGER' });
  assert.deepEqual(changed.trace, ['snapshot', 'close']);
});
check('copied-tokens-and-proxy-callbacks-cannot-acquire-a-store-read', async () => {
  const r = await fixture(), p = ports(r); assert.throws(() => options({ ...r.token })); assert.throws(() => read(F({ ...r.token }), p.value));
  let entered = 0; assert.throws(() => read(r.token, new Proxy({}, { ownKeys() { entered++; return []; } }))); assert.equal(entered, 0); assert.deepEqual(p.trace, []);
});
check('successful-history-retains-none-authority-and-open-native-gates', async () => {
  const r = await fixture(), observed = verify(r.token, r.before, r.execution, r.after);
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
