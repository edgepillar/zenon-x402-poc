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
  fenceServiceCreditExecution, completeServiceCreditExecution, commitServiceCreditExecutionResult } from '../src/service-credit-execution-contract.js';
import { bindIssuedProviderOperatorBootstrap, decodeIssuedProviderOperatorBootstrap } from '../src/issued-provider-operator-bootstrap.js';
import { EXECUTION_RECEIPT_TEMPLATE } from './api-credit-linux-acceptance-contract.mjs';
import { createApiCreditLinuxAcceptanceDataFixture } from './api-credit-linux-acceptance.behavior.mjs';
import { createApiCreditLinuxProviderDataFixture } from './api-credit-linux-provider.fixture.mjs';
import { captureApiCreditProviderLedgerProbeEnvelope } from './api-credit-linux-provider-contract.mjs';
import { createApiCreditServiceCommitLossDownstream } from './api-credit-linux-service-loss-downstream.mjs';
import { readApiCreditSignerAcceptancePayerHistory, readApiCreditSignerAcceptanceProviderLedger,
  readApiCreditSignerFundingAckLossLedger as readAckLoss,
  readApiCreditSignerServiceCommitLossLedger as readLoss } from './api-credit-linux-signer-contract.mjs';
import { captureApiCreditLedgerAcceptanceSelection as select, apiCreditLedgerProbeOptions as options,
  verifyApiCreditAcceptanceLedger as verify, readApiCreditAcceptanceLedger as read,
  readApiCreditAcceptancePayerHistory as readPayer, readApiCreditServiceCommitLossLedger } from './api-credit-linux-ledger-contract.mjs';

const F = Object.freeze, checks = [], clone = v => JSON.parse(JSON.stringify(v));
let saved = null;
const hash = v => 'sha256:' + createHash('sha256').update(canonicalJson(v)).digest('hex');
function envelope(state, revision = 401) { const v = { schemaVersion: 1, revision, state }; return { ...v, checksum: hash(v) }; }
function check(id, run) { checks.push(F({ id, run })); }
const syntheticSetup = { ledgerId: 'acceptance.synthetic',
  policy: { policyId: 'acceptance.synthetic', policyVersion: 1, maxDurationMs: 1000 }, capacity: 100 };

function buildLedger(input, { count = 100, firstOriginal = 0, executionSetup = syntheticSetup, selectedDurationMs = 1000, receipt } = {}) {
  const profile = JSON.parse(input.runProfile);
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
  const { policy } = executionSetup;
  let execution = createServiceCreditExecutionContract(executionSetup);
  for (let i = 4; i < 105; i++) {
    const c = commands[i], request = { ...JSON.parse(c.input.originalRequestJson), grantId: grant.grantId };
    const proof = JSON.parse(Buffer.from(c.input.authorizationHeader.slice('ServiceCredit '.length), 'base64url'));
    c.input.grantId = grant.grantId; c.input.originalRequestJson = JSON.stringify(request);
    c.input.authorizationHeader = 'ServiceCredit ' + Buffer.from(JSON.stringify({ ...proof, grantId: grant.grantId })).toString('base64url');
    replies[i].result.grantId = grant.grantId;
    if (i === 104 || i < 4 + firstOriginal || i >= 4 + firstOriginal + count) continue;
    const r = model.reserveRequest(request).request;
    const projected = {}; for (const k of ['modelVersion', 'grantId', 'requestId', 'requestDigest', 'method', 'routeId', 'canonicalBodyDigest', 'selectedContentType', 'maxCostUnits', 'costUnits']) projected[k] = r[k];
    const prepared = prepareServiceCreditExecution({ state: execution, request: projected, policy, selectedDurationMs, wallClockStartMs: i * 10 });
    const fenced = fenceServiceCreditExecution({ state: prepared.state, executionId: prepared.execution.executionId, wallClockNowMs: i * 10 + 1 }).fenceTransitionCandidate;
    model.beginExecution({ grantId: r.grantId, requestId: r.requestId });
    const resultCode = receipt ? receipt(fenced.execution.executionId) : replies[i].result.resultCode;
    const cachedResult = { statusCode: 200, contentType: 'application/json', resultCode };
    model.completeExecution({ grantId: r.grantId, requestId: r.requestId, cachedResult });
    execution = completeServiceCreditExecution({ state: fenced.state, executionId: fenced.execution.executionId,
      resultCommitment: commitServiceCreditExecutionResult(cachedResult), wallClockNowMs: i * 10 + 2 }).state;
  }
  const recovery = JSON.parse(input.recoveryProfile); recovery.selection.selectedGrantId = grant.grantId; recovery.payerOptions.selectedGrantId = grant.grantId;
  recovery.requestKey.grantId = grant.grantId; recovery.authorizationHeader = commands[4].input.authorizationHeader;
  const recovered = JSON.parse(input.recoveryReply); recovered.grantId = grant.grantId;
  input.commands = commands.map(c => canonicalJson(c) + '\n').join(''); input.runReplies = replies.map(r => canonicalJson(r) + '\n').join('');
  input.recoveryProfile = canonicalJson(recovery); input.recoveryReply = canonicalJson(recovered) + '\n';
  input.ledgerProfile = canonicalJson({ ledgerAcceptanceVersion: 1, backendOptions: recovery.backendOptions,
    allowedRoot: recovery.payerOptions.allowedRoot, expectedCostUnits: 1 });
  const before = canonicalJson(envelope(model.exportState()));
  return { input, before, after: before, execution: canonicalJson({ revision: 401, executionState: execution }) };
}

async function fixture() {
  if (saved === null) saved = buildLedger(await createApiCreditLinuxAcceptanceDataFixture());
  const input = { ...saved.input };
  return { ...saved, input, token: select(input) };
}

function mutated(text, change) { const v = JSON.parse(text); change(v); if (v.state) v.checksum = hash({ schemaVersion: v.schemaVersion, revision: v.revision, state: v.state }); return canonicalJson(v); }
async function refused(change) { const r = await fixture(); change(r); assert.throws(() => verify(r.token, r.before, r.execution, r.after), /API_CREDIT_LINUX_LEDGER_ACCEPTANCE/); }
function ports(r, overrides = {}) {
  const trace = [];
  return { trace, value: {
    snapshot() { trace.push('snapshot'); return { ledger: r.before, execution: r.execution }; },
    close() { trace.push('close'); },
    ...overrides,
  } };
}
async function serviceLossFixture(overrides = {}) {
  const { input, provider } = await createApiCreditLinuxProviderDataFixture();
  const bootstrap = decodeIssuedProviderOperatorBootstrap(input.providerProfile);
  const { service: { execute } } = bindIssuedProviderOperatorBootstrap(bootstrap, null, null, F(() => 0), null);
  const signal = new AbortController().signal;
  const snapshot = buildLedger(input, { count: 1, executionSetup: provider.executionSetup,
    selectedDurationMs: provider.service.selectedDurationMs, receipt: executionId => execute({ executionId, signal }).resultCode,
    ...overrides });
  const { selection } = captureApiCreditProviderLedgerProbeEnvelope({ version: 1, maximumOpenMs: 500, selection: input });
  return { ...snapshot, token: selection };
}

check('funding acknowledgement loss preserves the exact pre-grant startup ledger', async () => {
  const { input, provider } = await createApiCreditLinuxProviderDataFixture();
  const selection = () => captureApiCreditProviderLedgerProbeEnvelope({ version: 1, maximumOpenMs: 500, selection: input }).selection;
  const model = new InMemoryServiceCreditModel({ now: () => assert.fail('no clock'), deriveCost: () => assert.fail('no pricing') });
  model.registerOffer(provider.offer);
  const startup = createServiceCreditExecutionContract(provider.executionSetup);
  const before = canonicalJson(envelope(model.exportState(), 2));
  const execution = canonicalJson({ revision: 2, executionState: startup });
  const token = selection(), p = ports({ before, execution });
  const observed = readAckLoss(token, p.value);
  assert.deepEqual(p.trace, ['snapshot', 'close']);
  assert.deepEqual([observed.revision, observed.offers, observed.grants, observed.requests, observed.executions], [2, 1, 0, 0, 0]);
  assert.equal(observed.selectionDigest, token.summary.ledgerSelectionDigest);
  assert.equal(observed.status, 'FUNDING_ACK_LOSS_PROVIDER_LEDGER_MATCHED');
  assert.equal(observed.storeCloseReturned, true);
  assert.throws(() => readAckLoss(token, p.value));
  assert.throws(() => readApiCreditSignerAcceptancePayerHistory(token, F(() => assert.fail('no service history'))));
  const otherSetup = createServiceCreditExecutionContract({ ...provider.executionSetup, ledgerId: 'foreign.ledger' });
  for (const conflict of [
    { before: canonicalJson(envelope(model.exportState(), 3)), execution: canonicalJson({ revision: 3, executionState: startup }) },
    { before, execution: canonicalJson({ revision: 2, executionState: otherSetup }) },
    { before: mutated(before, v => { v.state.offers[0].costPolicyId = 'foreign.cost'; }), execution },
    await serviceLossFixture(),
  ]) {
    const candidate = selection(), q = ports(conflict);
    assert.throws(() => readAckLoss(candidate, q.value), { stage: 'FUNDING_ACK_LOSS_LEDGER' });
    assert.throws(() => readAckLoss(candidate, q.value));
    assert.deepEqual(q.trace, ['snapshot', 'close']);
  }
  const q = ports({ before, execution }, { close() { return true; } });
  assert.throws(() => readAckLoss(selection(), q.value));
});

function serviceLossDelivery(fixture, options = {}) {
  const { input: command } = JSON.parse(fixture.input.commands.split('\n')[4]);
  const url = new URL(command.serviceResourceUrl);
  const request = {
    method: 'POST', url: url.pathname, httpVersion: '1.1',
    rawHeaders: ['Host', url.host, 'Content-Length', '0', 'Authorization', command.authorizationHeader],
  };
  const resultCode = JSON.parse(fixture.before).state.requests[0].cachedResult.resultCode;
  const body = Buffer.from(JSON.stringify({ ok: true, resultCode }));
  const events = [];
  const response = {
    setHeader() { events.push('header'); },
    end(value) { events.push(['body', value]); },
    destroy() { events.push('ordinary cleanup'); },
  };
  let finish;
  const downstream = F({
    handle: F((_, output) => {
      events.push('handle');
      finish = () => {
        output.statusCode = options.status ?? 200;
        output.setHeader('Content-Type', 'application/json');
        try { output.end(options.body ?? body); }
        catch (error) {
          if (options.cleanup) output.destroy();
          throw error;
        }
      };
      if (!options.deferred) finish();
      return options.handleReturn;
    }),
    close: F(() => { events.push('close'); }),
  });
  const read = F(() => {
    events.push('snapshot');
    return options.snapshot ?? F({ ledger: fixture.before, execution: fixture.execution });
  });
  const transport = F({ abort: F(() => { events.push('stop'); return options.stop?.(); }) });
  const mounted = createApiCreditServiceCommitLossDownstream(fixture.token, read, downstream);
  return { ...mounted, request, response, transport, events, body, finish: () => finish(), read, original: downstream };
}

check('service loss withholds the selected success and binds the stop receipt to the reopened ledger', async () => {
  const r = await serviceLossFixture(), delivery = serviceLossDelivery(r, { deferred: true });
  const { downstream, receipt, request, response, transport, events, body } = delivery;
  assert.throws(() => receipt());
  downstream.handle(request, response, transport, undefined);
  assert.deepEqual(events, ['handle']);
  assert.throws(() => receipt());
  delivery.finish();
  assert.deepEqual(events, ['handle', 'snapshot', 'stop']);
  assert.equal(response.statusCode, undefined);
  const { ledger } = readLoss(r.token, ports(r).value);
  const planned = r.token.summary.serviceCommitLossTranscriptPins;
  assert.deepEqual(receipt(), {
    version: 1, status: 'SERVICE_COMMIT_STOP_REQUESTED', commandPin: planned.submitCommand,
    ledgerSelectionDigest: ledger.selectionDigest, revision: ledger.revision,
    ledgerDigest: ledger.ledgerDigest, executionDigest: ledger.executionDigest,
    responsePin: { bytes: body.length, sha256: createHash('sha256').update(body).digest('hex') },
    authority: 'NONE', nativeDeliveryLoss: 'NOT_ESTABLISHED',
  });
  assert.throws(() => createApiCreditServiceCommitLossDownstream(r.token, delivery.read, delivery.original));
  assert.throws(() => downstream.handle(request, response, transport, undefined));
  assert.throws(() => receipt());
  assert.deepEqual(events, ['handle', 'snapshot', 'stop']);
  downstream.close();
  assert.equal(events.at(-1), 'close');
});

check('service loss leaves other requests and normal provider refusals on the original response', async () => {
  for (const variant of ['foreign proof', 'other host', 'other route', 'duplicate proof', 'refused']) {
    const r = await serviceLossFixture(), fallback = Buffer.from('declared refusal');
    const { downstream, receipt, request, response, transport, events, body } = serviceLossDelivery(r,
      variant === 'refused' ? { status: 503, body: fallback } : {});
    if (variant === 'foreign proof') request.rawHeaders[5] = 'ServiceCredit DECLARED_FOREIGN';
    if (variant === 'other host') request.rawHeaders[1] = '127.0.0.1:4444';
    if (variant === 'other route') request.url = '/funding';
    if (variant === 'duplicate proof') request.rawHeaders.push('Authorization', request.rawHeaders[5]);
    downstream.handle(request, response, transport, undefined);
    assert.deepEqual(events, ['handle', 'header', ['body', variant === 'refused' ? fallback : body]]);
    assert.equal(response.statusCode, variant === 'refused' ? 503 : 200);
    assert.throws(() => receipt());
  }
});

check('service loss withholds evidence on unverified result bytes, uncertain stop, or invalid owner return', async () => {
  const wrongOriginal = await serviceLossFixture({ firstOriginal: 1 });
  let entered = false;
  for (const [options, trace] of [
    [{ snapshot: F({ ledger: wrongOriginal.before, execution: wrongOriginal.execution }) }, ['handle', 'snapshot']],
    [{ snapshot: F({ get ledger() { entered = true; }, execution: '' }) }, ['handle', 'snapshot']],
    [{ body: Buffer.from(JSON.stringify({ ok: true, resultCode: 'sha256:' + '0'.repeat(64) })) }, ['handle', 'snapshot']],
    [{ body: 'wrong representation', cleanup: true }, ['handle', 'ordinary cleanup']],
    [{ stop: () => false, cleanup: true }, ['handle', 'snapshot', 'stop']],
    [{ handleReturn: true }, ['handle', 'snapshot', 'stop']],
  ]) {
    const r = await serviceLossFixture();
    const { downstream, receipt, request, response, transport, events } = serviceLossDelivery(r, options);
    assert.throws(() => downstream.handle(request, response, transport, undefined));
    assert.throws(() => receipt());
    assert.throws(() => downstream.handle(request, response, transport, undefined));
    assert.deepEqual(events, trace);
  }
  assert.equal(entered, false);
});

check('one committed original produces the exact keyless recovery expectation after close', async () => {
  const r = await serviceLossFixture(), p = ports(r);
  const { ledger, recoveryReply } = readLoss(r.token, p.value);
  const { state: { requests: [original] } } = JSON.parse(r.before);
  assert.deepEqual(p.trace, ['snapshot', 'close']);
  assert.equal(ledger.status, 'SERVICE_COMMIT_LOSS_LEDGER_MATCHED');
  assert.equal(ledger.selectionDigest, r.token.summary.ledgerSelectionDigest);
  assert.equal(ledger.storeCloseReturned, true);
  assert.equal(ledger.mayDispatchService, false);
  assert.equal(ledger.G2Acceptance, 'NOT_ESTABLISHED');
  assert.deepEqual([ledger.grants, ledger.requests, ledger.successfulExecutions, ledger.consumedUnits, ledger.heldUnits],
    [1, 1, 1, 1, 0]);
  assert.equal(ledger.availableUnits, ledger.totalUnits - 1);
  assert.equal(recoveryReply, canonicalJson({
    recordedResultInspectionVersion: 1,
    grantId: original.grantId,
    requestId: original.requestId,
    status: 'CLIENT_RECONCILIATION_REQUIRED',
    backendStatus: 'CACHED_SUCCESS',
    resultAvailable: true,
    cachedResult: original.cachedResult,
    responseJson: null,
    source: 'BACKEND_CACHE',
    originalCheckpointPinsMatched: true,
    localReconciliationRequired: true,
    authority: 'NONE',
    mayStartPayment: false,
    maySignPayment: false,
    mayDispatchService: false,
    deliveryConfirmed: false,
    serviceDelivery: 'NOT_ESTABLISHED',
    currentAuthority: 'NOT_ESTABLISHED',
    sameProcessObservationOnly: true,
    snapshotAtomicAcrossStores: false,
  }) + '\n');
  assert.throws(() => readLoss(r.token, p.value));
  assert.throws(() => readApiCreditSignerAcceptanceProviderLedger(r.token, p.value));
  assert.throws(() => readApiCreditSignerAcceptancePayerHistory(r.token, F(() => assert.fail('unexpected payer read'))),
    /API_CREDIT_LINUX_LEDGER_ACCEPTANCE/);
  assert.deepEqual(p.trace, ['snapshot', 'close']);
});

check('empty, extra, and different committed originals cannot predict keyless recovery', async () => {
  for (const [options, stage] of [[{ count: 0 }, 'COUNTS'], [{ count: 2 }, 'COUNTS'], [{ firstOriginal: 1 }, 'REQUEST_EXECUTION_BINDING']]) {
    const r = await serviceLossFixture(options), p = ports(r);
    assert.throws(() => readLoss(r.token, p.value), { stage });
    assert.deepEqual(p.trace, ['snapshot', 'close']);
  }
});

check('the provider-bound clean verifier still requires all one hundred original results', async () => {
  const r = await serviceLossFixture(), p = ports(r);
  assert.throws(() => readApiCreditSignerAcceptanceProviderLedger(r.token, p.value), { stage: 'COUNTS' });
  const all = await serviceLossFixture({ count: 100 }), q = ports(all);
  const observed = readApiCreditSignerAcceptanceProviderLedger(all.token, q.value);
  assert.deepEqual(q.trace, ['snapshot', 'close']);
  assert.equal(observed.status, 'LEDGER_OBSERVATION_MATCHED');
  assert.equal(observed.successfulExecutions, 100);
  assert.equal(observed.consumedUnits, 100);
});

check('service loss refuses another provider generation, duration, or unbound selection', async () => {
  for (const override of [{ executionSetup: { ...syntheticSetup, ledgerId: 'other' } }, { selectedDurationMs: 101 }]) {
    const r = await serviceLossFixture(override), p = ports(r);
    assert.throws(() => readLoss(r.token, p.value), { stage: 'EXECUTION_PROFILE' });
    assert.deepEqual(p.trace, ['snapshot', 'close']);
  }
  const r = await serviceLossFixture(), p = ports(r);
  const base = Object.fromEntries(['runProfile', 'commands', 'runReplies', 'recoveryProfile', 'recoveryReply', 'ledgerProfile']
    .map(name => [name, r.input[name]]));
  assert.throws(() => readApiCreditServiceCommitLossLedger(select(base), p.value), { stage: 'EXECUTION_PROFILE' });
  assert.deepEqual(p.trace, []);
});

check('service loss with a changed receipt or commitment withholds the recovery expectation', async () => {
  const r = await serviceLossFixture();
  r.execution = mutated(r.execution, v => { v.executionState.executions[0].resultCommitment = 'sha256:' + 'f'.repeat(64); });
  const p = ports(r);
  assert.throws(() => readLoss(r.token, p.value), { stage: 'REQUEST_EXECUTION_BINDING' });
  assert.deepEqual(p.trace, ['snapshot', 'close']);
  assert.throws(() => readLoss(r.token, p.value));
  const other = await serviceLossFixture({ receipt: () => 'sha256:' + 'f'.repeat(64) }), q = ports(other);
  assert.throws(() => readLoss(other.token, q.value), { stage: 'REQUEST_EXECUTION_BINDING' });
  assert.deepEqual(q.trace, ['snapshot', 'close']);
});

check('service loss with ambiguous read or close yields no recovery expectation or second acquisition', async () => {
  const r = await serviceLossFixture(), p = ports(r, { snapshot() { p.trace.push('unknown-read'); throw Error(); } });
  assert.throws(() => readLoss(r.token, p.value));
  assert.throws(() => readLoss(r.token, p.value));
  assert.deepEqual(p.trace, ['unknown-read']);
  const other = await serviceLossFixture(), q = ports(other, { close() { q.trace.push('unknown-close'); return false; } });
  assert.throws(() => readLoss(other.token, q.value));
  assert.throws(() => readLoss(other.token, q.value));
  assert.deepEqual(q.trace, ['snapshot', 'unknown-close']);
});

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
  assert.equal(readPayer(r.token, F(() => payer)).status, 'PAYER_REQUEST_HISTORY_MATCHED');
  const other = select(r.input);
  read(other, ports(r).value);
  payer.requests[0].resultCode = payer.requests[1].resultCode;
  assert.throws(() => readPayer(other, F(() => payer)), { stage: 'PAYER_HISTORY' });

  // A different receipt still refuses if its matching commitment and full
  // provider checksum were recomputed consistently.
  const row = provider.state.requests[0];
  row.cachedResult.resultCode = codes.get(provider.state.requests[1].requestId);
  executions.get(row.requestId).resultCommitment = 'sha256:' + createHash('sha256')
    .update('zenon-x402:service-credit-sqlite-result-v1\0').update(canonicalJson(row.cachedResult)).digest('hex');
  const wrong = canonicalJson(envelope(provider.state));
  assert.throws(() => verify(select(r.input), wrong, canonicalJson(execution), wrong),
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
