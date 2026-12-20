// Actual pure preflight and existing product codecs. All application/store,
// grant, proof and response bytes below are declared memory DATA.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { createHash } from 'node:crypto';
import { capturePayerSetup, initializeEmptyPayer, payerFileAllocator } from './api-credit-linux-payer-setup.mjs';
import { fileURLToPath } from 'node:url';
import { purchasedGrantHandoffFixture } from './purchased-grant-handoff.fixture.mjs';
import { createBuyerApiCreditFundingCommandSession } from '../src/buyer-original-funding-command-session.js';
import { bindSdk105ApiCreditProductLifecycle } from '../src/zenon/sdk105-api-credit-product-profile.js';
import { canonicalJson } from '../src/canonical.js';
import { computeZenonUnsignedUserSendHash } from '../src/zenon/transaction-planner.js';
import { matchesServiceCreditGrantDescription } from '../src/service-credit-model.js';
import { encodeBuyerApiCreditCommand, encodeBuyerApiCreditCommandResult } from '../src/buyer-original-funding-command.js';
import { captureApiCreditPurchaseExpectation } from '../src/api-credit-purchase-expectation.js';
import { decodeApiCreditOriginalGrantQueryProfile } from '../src/api-credit-original-grant-query-profile.js';
import { captureServiceCreditOriginalFundingGrantQuery } from '../src/service-credit-original-funding-grant.js';
import { captureOriginalPaymentCheckpoint, encodeOriginalPaymentCheckpoint } from '../src/service-credit-pilot-original-payment-checkpoint.js';
import { captureNonDpOriginalFundingSignerPreparation } from '../src/original-funding-signer-context-custody.js';
import { apiCreditOperatorDataFixtures, closeApiCreditOperatorDataFixtures } from './api-credit-operator.behavior.mjs';
import { providerHistory, resultInspectionFixture } from './api-credit-recorded-result-inspection.fixture.mjs';
import { fundingGrantCustodyDataFixture } from './funding-grant-custody.behavior.mjs';
import { retainedOriginalInputFixture } from './dynamic-plasma-retained-input.fixture.mjs';
import { purchaseExpectationFixture } from './api-credit-purchase-expectation.fixture.mjs';
import { buildApiCreditLinuxBuyerTranscript, captureApiCreditLinuxAcceptanceFixture as capture,
  EXECUTION_RECEIPT_TEMPLATE, planLinuxHandoffRefusal } from './api-credit-linux-acceptance-contract.mjs';

const F = Object.freeze, checks = [], copy = v => JSON.parse(JSON.stringify(v));
let original = null;
function frozen(v) { if (v && typeof v === 'object') { Object.values(v).forEach(frozen); F(v); } return v; }
function command(id, operation, input = {}) { return { version: 1, id, operation, input }; }
function check(id, run) { checks.push(F({ id, run })); }
async function fixture() {
  if (original === null) {
    const r = await resultInspectionFixture(), profile = apiCreditOperatorDataFixtures.publicData();
    const funding = profile.configuration.fundingOptions;
    funding.expectedPublicKey = funding.materialOptions.publicKey; delete funding.materialOptions; delete funding.materialWaitMs;
    const purchase = purchaseExpectationFixture(), f = retainedOriginalInputFixture({ resourceUrl: purchase.resourceUrl, paymentRequired: purchase.paymentRequired });
    f.input.plannerContext.readInput.policy = { policyVersion: 1, maxFusedPlasma: 30000, maxMomentumAdvances: 2 };
    const ready = fundingGrantCustodyDataFixture({
      fundingFixture: f, paymentId: profile.spending.paymentId,
      purchase: captureApiCreditPurchaseExpectation(purchase.purchaseExpectationJson, purchase.paymentRequiredHeader, purchase.resourceUrl),
      caBase64: Buffer.from(profile.publicCaPem, 'ascii').toString('base64'),
    });
    assert.equal(ready.packet.serializedCheckpoint, r.packet.serializedCheckpoint);
    const selection = copy(r.raw.selection), rawRecovery = copy(r.raw);
    rawRecovery.payerOptions.allowedRoot = profile.configuration.storeOptions.allowedRoot;
    rawRecovery.payerOptions.databasePath = profile.configuration.storeOptions.databasePath;
    rawRecovery.payerOptions.custodyPolicy = copy(profile.configuration.storeOptions.custodyPolicy);
    rawRecovery.backendOptions.databasePath = rawRecovery.payerOptions.allowedRoot + '/backend.sqlite';
    const commands = [command('prepare', 'prepare', f.input),
      command('commit', 'commit', { expectedPins: r.packet.expectedPins, originalGrantQueryProfile: ready.text }),
      command('funding', 'submitFunding', { expectedPins: r.packet.expectedPins }), command('handoff', 'handoff', selection)];
    const results = [{ phase: 'AWAITING_INDEPENDENT_PINS', packet: r.packet },
      { phase: 'LOCAL_STORE_READBACK_MATCHED', transactionHash: r.packet.transactionHash },
      { phase: 'FUNDING_INTAKE_BOUND', fundingIntakeStatus: 'BOUND', transactionHash: r.packet.transactionHash },
      { phase: 'SERVICE_CLIENT_OPEN_ORIGINAL_RESTORED' }];
    const proof = JSON.parse(Buffer.from(r.input.authorizationHeader.slice('ServiceCredit '.length), 'base64url'));
    for (let i = 0; i < 100; i++) {
      const requestId = i === 0 ? r.input.requestId : 'item.' + i;
      const request = { ...JSON.parse(r.input.originalRequestJson), requestId };
      const input = { ...r.input, requestId, originalRequestJson: JSON.stringify(request),
        authorizationHeader: 'ServiceCredit ' + Buffer.from(JSON.stringify({ ...proof, requestId })).toString('base64url') };
      commands.push(command('call.' + i, 'submitService', input));
      results.push({ apiCreditServiceResultVersion: 1, grantId: input.grantId, requestId,
        responseJson: JSON.stringify({ ok: true, resultCode: 'api.' + requestId }), resultCode: 'api.' + requestId,
        replayed: false, newDispatchRequested: true, source: 'LOCAL_RECORDED_RESPONSE', authority: 'NONE', serviceDelivery: 'NOT_ESTABLISHED' });
    }
    commands.push(command('replay', 'replayService', commands[4].input), command('close', 'close'));
    results.push({ ...results[4], replayed: true, newDispatchRequested: false });
    const recovered = await r.run();
    original = F({ runProfile: canonicalJson(profile), commands: commands.map(c => encodeBuyerApiCreditCommand(c)).join(''),
      runReplies: results.map((v, i) => encodeBuyerApiCreditCommandResult(commands[i], frozen(v))).join(''),
      recoveryProfile: canonicalJson(rawRecovery), recoveryReply: canonicalJson(recovered) + '\n' });
    await closeApiCreditOperatorDataFixtures();
  }
  return { ...original };
}
function editRows(text, index, change) { const rows = text.trimEnd().split('\n'), value = JSON.parse(rows[index]); change(value); rows[index] = canonicalJson(value); return rows.join('\n') + '\n'; }
async function refused(edit) { const f = await fixture(); edit(f); assert.throws(() => capture(f), /API_CREDIT_LINUX_ACCEPTANCE_PREFLIGHT/); }

function editReadyQuery(f, change) {
  f.commands = editRows(f.commands, 1, c => {
    const q = JSON.parse(c.input.originalGrantQueryProfile);
    change(q);
    c.input.originalGrantQueryProfile = canonicalJson(q);
    // Each edited profile must still pass the standalone DATA codec.
    const token = decodeApiCreditOriginalGrantQueryProfile(c.input.originalGrantQueryProfile);
    try { assert.equal(token.originalGrantQueryVersion, 1); } finally { token.release(); }
  });
}
function refusedByBoth(f) {
  assert.throws(() => capture(f), /API_CREDIT_LINUX_ACCEPTANCE_PREFLIGHT/);
  assert.throws(() => buildApiCreditLinuxBuyerTranscript(buyerTranscriptSelection(f)), /API_CREDIT_LINUX_ACCEPTANCE_PREFLIGHT/);
}

export function buyerTranscriptSelection(fixture) {
  const commands = fixture.commands.trimEnd().split('\n');
  const originals = commands.slice(4, 104).map(line => {
    const { originalRequestJson, authorizationHeader } = JSON.parse(line).input;
    return { originalRequestJson, authorizationHeader };
  });
  const recovery = JSON.parse(fixture.recoveryReply);
  const resultCode = EXECUTION_RECEIPT_TEMPLATE;
  recovery.cachedResult.resultCode = resultCode;
  recovery.responseJson = canonicalJson({ ok: true, resultCode });
  return {
    runProfile: fixture.runProfile,
    fundingCommands: commands.slice(0, 4).join('\n') + '\n',
    fundingReplies: fixture.runReplies.split('\n', 4).join('\n') + '\n',
    serviceOriginals: canonicalJson(originals),
    recoveryProfile: fixture.recoveryProfile,
    recoveryReply: canonicalJson(recovery) + '\n',
  };
}

check('prepares the clean receipt transcript without changing any original request or proof', async () => {
  const selected = buyerTranscriptSelection(await fixture());
  const built = buildApiCreditLinuxBuyerTranscript(selected);
  assert.ok(built.commands.startsWith(selected.fundingCommands));
  assert.ok(built.runReplies.startsWith(selected.fundingReplies));
  const commands = built.commands.trimEnd().split('\n').map(JSON.parse);
  const replies = built.runReplies.trimEnd().split('\n').map(JSON.parse);
  const originals = JSON.parse(selected.serviceOriginals);
  for (let i = 0; i < originals.length; i++) {
    assert.equal(commands[i + 4].input.originalRequestJson, originals[i].originalRequestJson);
    assert.equal(commands[i + 4].input.authorizationHeader, originals[i].authorizationHeader);
    assert.equal(replies[i + 4].result.resultCode, EXECUTION_RECEIPT_TEMPLATE);
    assert.equal(replies[i + 4].result.newDispatchRequested, true);
  }
  assert.deepEqual(commands[104].input, commands[4].input);
  assert.notEqual(commands[104].id, commands[4].id);
  assert.equal(commands[104].operation, 'replayService');
  assert.equal(replies[104].operation, 'replayService');
  assert.equal(replies[104].result.newDispatchRequested, false);
  assert.equal(replies[104].result.replayed, true);
  assert.equal(commands[105].operation, 'close');
  const { commands: builtCommands, runReplies: builtReplies, fixturePins } = built;
  const preflight = capture({ commands: builtCommands, runReplies: builtReplies, runProfile: selected.runProfile,
    recoveryProfile: selected.recoveryProfile, recoveryReply: selected.recoveryReply });
  assert.deepEqual([preflight.commandFrames, preflight.runReplyFrames, preflight.distinctRequests, preflight.exactReplays],
    [106, 105, 100, 1]);
  assert.deepEqual(fixturePins, { commands: preflight.inputPins.commands, runReplies: preflight.inputPins.runReplies });
  assert.deepEqual(buildApiCreditLinuxBuyerTranscript(selected), built);
});
check('buyer transcript preparation refuses missing, duplicate or unreviewed request inputs', async () => {
  const selected = buyerTranscriptSelection(await fixture());
  for (const change of [
    originals => { originals.pop(); },
    originals => { originals[1] = originals[0]; },
    originals => { originals[0].authorizationHeader += '!'; },
    originals => { originals[0].resultCode = 'unreviewed'; },
  ]) {
    const originals = JSON.parse(selected.serviceOriginals);
    change(originals);
    assert.throws(() => buildApiCreditLinuxBuyerTranscript({ ...selected, serviceOriginals: canonicalJson(originals) }));
  }
});
check('buyer transcript preparation refuses undersized budgets and unrelated recovery', async () => {
  const selected = buyerTranscriptSelection(await fixture());
  const runProfile = JSON.parse(selected.runProfile);
  runProfile.limits.maxCommands = 105;
  assert.throws(() => buildApiCreditLinuxBuyerTranscript({ ...selected, runProfile: canonicalJson(runProfile) }));
  const built = buildApiCreditLinuxBuyerTranscript(selected);
  const maxLineBytes = Math.max(...built.runReplies.split('\n').map(line => Buffer.byteLength(line)),
    ...built.commands.split('\n').map(line => Buffer.byteLength(line)), 256);
  Object.assign(runProfile.limits, { maxCommands: 106, maxLineBytes,
    maxOutputBytes: Buffer.byteLength(built.runReplies) - 1 });
  assert.throws(() => buildApiCreditLinuxBuyerTranscript({ ...selected, runProfile: canonicalJson(runProfile) }));
  const recovery = JSON.parse(selected.recoveryReply);
  recovery.requestId = 'unrelated';
  assert.throws(() => buildApiCreditLinuxBuyerTranscript({ ...selected, recoveryReply: canonicalJson(recovery) + '\n' }));
});

check('real-106-command-grammar-validates-100-distinct-originals-one-replay-and-keyless-read', async () => {
  const f = await fixture(), result = capture(f); assert.equal(result.status, 'PREFLIGHT_PASS');
  assert.deepEqual([result.commandFrames, result.runReplyFrames, result.distinctRequests, result.exactReplays], [106, 105, 100, 1]);
  assert.equal(result.freshReadProcesses, 1); assert.equal(result.credentialProcesses, 1); assert.equal(Object.isFrozen(result), true);
});
check('fixture-pins-bind-every-exact-private-input-without-echoing-it', async () => {
  const f = await fixture(), result = capture(f), text = JSON.stringify(result);
  for (const [name, value] of Object.entries(f)) assert.equal(result.inputPins[name].bytes, Buffer.byteLength(value));
  for (const forbidden of ['ServiceCredit ', 'serializedCheckpoint', '/synthetic/', 'DECLARED_INVALID_SIGNATURE_BYTES']) assert.equal(text.includes(forbidden), false);
  assert.equal(result.candidatePinsAutomaticallyAdopted, false); assert.equal(result.G1Acceptance, 'NOT_ESTABLISHED'); assert.equal(result.G2Acceptance, 'NOT_ESTABLISHED');
});
check('accessor-proxy-and-extra-field-inputs-never-enter-user-code', async () => {
  const f = await fixture(); let entered = 0;
  Object.defineProperty(f, 'commands', { enumerable: true, get() { entered++; return original.commands; } }); assert.throws(() => capture(f));
  assert.throws(() => capture(new Proxy({}, { ownKeys() { entered++; return []; } })));
  assert.throws(() => capture({ ...original, credential: 'not accepted' })); assert.equal(entered, 0);
});
check('missing-or-extra-command-never-becomes-a-shorter-product-scenario', async () => {
  await refused(f => { f.commands = f.commands.split('\n').slice(1).join('\n'); });
  await refused(f => { f.commands += f.commands.split('\n')[0] + '\n'; });
});
check('missing-close-and-a-second-funding-attempt-refuse', async () => {
  await refused(f => { f.commands = editRows(f.commands, 105, c => { c.operation = 'inspect'; }); });
  await refused(f => { f.commands = editRows(f.commands, 104, c => { c.operation = 'submitFunding'; c.input = JSON.parse(f.commands.split('\n')[2]).input; }); });
});
check('duplicate-correlation-ids-refuse-before-a-child-or-key', async () => { await refused(f => { f.commands = editRows(f.commands, 5, c => { c.id = 'call.0'; }); }); });
check('99-distinct-requests-plus-an-early-repeat-cannot-count-as-100', async () => {
  await refused(f => { const first = JSON.parse(f.commands.split('\n')[4]); f.commands = editRows(f.commands, 5, c => { c.input = first.input; }); });
});
check('a-replay-must-retain-the-complete-original-proof-and-request-bytes', async () => {
  await refused(f => { const second = JSON.parse(f.commands.split('\n')[5]); f.commands = editRows(f.commands, 104, c => { c.input = second.input; }); });
});
check('modified-grant-and-proof-identities-refuse', async () => {
  await refused(f => { f.commands = editRows(f.commands, 4, c => { c.input.grantId = 'foreign'; }); });
  await refused(f => { f.commands = editRows(f.commands, 4, c => { c.input.authorizationHeader += 'x'; }); });
});
check('a-first-call-marked-replayed-cannot-hide-absent-dispatch-observation', async () => {
  await refused(f => { f.runReplies = editRows(f.runReplies, 4, r => { r.result.replayed = true; r.result.newDispatchRequested = false; }); });
});
check('linux-replay-refuses-a-dispatch-capable-command-even-with-a-cache-reply', async () => {
  await refused(f => {
    for (const key of ['commands', 'runReplies']) {
      f[key] = editRows(f[key], 104, row => { row.operation = 'submitService'; });
    }
  });
});
check('the-exact-replay-cannot-claim-another-dispatch', async () => {
  await refused(f => { f.runReplies = editRows(f.runReplies, 104, r => { r.result.replayed = false; r.result.newDispatchRequested = true; }); });
});
check('changed-replay-result-bytes-are-not-the-historical-response', async () => {
  await refused(f => { f.runReplies = editRows(f.runReplies, 104, r => { r.result.resultCode = 'changed'; r.result.responseJson = '{"ok":true,"resultCode":"changed"}'; }); });
});
check('unexpected-missing-or-a-close-result-frame-refuses', async () => {
  await refused(f => { f.runReplies += f.runReplies.split('\n')[0] + '\n'; });
  await refused(f => { f.runReplies = f.runReplies.split('\n').slice(1).join('\n'); });
});
check('reply-correlation-and-order-are-exact', async () => {
  await refused(f => { f.runReplies = editRows(f.runReplies, 4, r => { r.id = 'call.1'; }); });
  await refused(f => { const rows = f.runReplies.split('\n'); [rows[4], rows[5]] = [rows[5], rows[4]]; f.runReplies = rows.join('\n'); });
});
check('unknown-funding-is-not-a-clean-handoff-fixture', async () => {
  await refused(f => { f.runReplies = editRows(f.runReplies, 2, r => { r.result.fundingIntakeStatus = 'UNKNOWN'; }); });
});
check('declared-success-does-not-become-delivery-or-grant-authority', async () => {
  await refused(f => { f.runReplies = editRows(f.runReplies, 2, r => { r.result.grant = 'ESTABLISHED'; }); });
  await refused(f => { f.runReplies = editRows(f.runReplies, 4, r => { r.result.authority = 'DISPATCH'; }); });
});
check('prepare-output-cannot-silently-select-new-independent-pins', async () => {
  await refused(f => { f.runReplies = editRows(f.runReplies, 0, r => { r.result.candidatePins = {}; }); });
  await refused(f => {
    for (const i of [0, 1, 2]) f.runReplies = editRows(f.runReplies, i, r => { r.result.transactionHash = 'f'.repeat(64); });
  });
});
function differentHash(hash) { return (hash[0] === '0' ? '1' : '0') + hash.slice(1); }

check('linux-commit-reply-requires-the-original-hash-and-no-publication', async () => {
  const original = await fixture(), selection = await refusalSelection();
  const commit = JSON.parse(original.commands.split('\n')[1]);
  const transactionHash = commit.input.expectedPins.binding.paymentHash;
  const line = encodeBuyerApiCreditCommandResult(commit, F({ phase: 'LOCAL_STORE_READBACK_MATCHED', transactionHash }));
  assert.equal(line, original.runReplies.split('\n')[1] + '\n');
  for (const change of [
    r => { delete r.result.transactionHash; },
    r => { r.result.transactionHash = differentHash(transactionHash); },
    r => { r.result.publication = 'PERFORMED'; },
    r => { r.result.extra = true; },
  ]) {
    refusedByBoth({ ...original, runReplies: editRows(original.runReplies, 1, change) });
    const fundingReplies = editRows(selection.fundingReplies, 1, change);
    assert.throws(() => planLinuxHandoffRefusal({ ...selection, fundingReplies }), /API_CREDIT_LINUX_ACCEPTANCE_PREFLIGHT/);
  }
});

check('purchased-grant-description-binds-the-selected-provider-service-and-resource', async () => {
  const f = purchasedGrantHandoffFixture({ nonDp: true, providerHistory });
  try {
    await f.fund();
    await f.handoff();
    const record = f.lastOutput.history.record;
    assert.equal(matchesServiceCreditGrantDescription(record, f.purchase), true);
    for (const field of ['providerId', 'serviceId', 'resourceId']) {
      const changed = F({ ...f.purchase, [field]: 'other.' + field });
      assert.notEqual(changed[field], f.purchase[field]);
      assert.equal(matchesServiceCreditGrantDescription(record, changed), false);
    }
    let calls = 0;
    const accessor = F({ ...record, get activationId() { calls++; return record.activationId; } });
    const proxy = new Proxy(f.purchase, { getPrototypeOf() { calls++; return Object.prototype; } });
    assert.equal(matchesServiceCreditGrantDescription(accessor, f.purchase), false);
    assert.equal(matchesServiceCreditGrantDescription(record, proxy), false);
    assert.equal(calls, 0);
  } finally { await f.cleanup(); }
});

check('purchased-handoff-requires-the-grant-id-derived-from-activation-and-terms', async () => {
  for (const nonDp of [false, true]) for (const replaceGrant of [false, true]) {
    const f = purchasedGrantHandoffFixture({ nonDp, providerHistory, history(_, response) {
      const changed = copy(response);
      const key = replaceGrant ? 'grantId' : 'activationId';
      changed.record[key] = changed.record[key].replace(/.$/, differentHash);
      return frozen(changed);
    } });
    try {
      await f.fund();
      const before = f.h.raw(), ledger = f.h.model.exportState();
      const request = { ...f.h.handoff() };
      // The request and lookup can agree with one another and still
      // describe a grant that the model would never derive.
      if (replaceGrant) request.selectedGrantId = request.selectedGrantId.replace(/.$/, differentHash);
      await assert.rejects(f.handoff(request));
      const state = f.root.inspect().grantQueryRecovery;
      assert.equal(state.phase, 'HELD');
      assert.equal(state.purchasedGrantHandoff.queryCloseObserved, true);
      assert.equal(state.purchasedGrantHandoff.purchaseMatched, false);
      await assert.rejects(f.submit());
      await assert.rejects(f.handoff());
      assert.deepEqual([f.queries, f.queryCloses, f.handoffs, f.h.counts.funding], [1, 1, 0, 1]);
      assert.equal(f.h.raw(), before);
      assert.deepEqual(f.h.model.exportState(), ledger);
    } finally { await f.cleanup(); }
  }
});

check('purchased-prepare-rejects-a-hash-that-disagrees-with-the-packet', async () => {
  for (const nonDp of [false, true]) {
    const f = purchasedGrantHandoffFixture({ nonDp, wrapDeclaredApplication: (_, child) => F({ ...child,
      prepareOriginalFunding: F(async input => {
        const result = await child.prepareOriginalFunding(input), { packet } = result;
        return F({ ...result, packet: F({ ...packet, transactionHash: differentHash(packet.transactionHash) }) });
      }),
    }) });
    try {
      await assert.rejects(f.prepare());
      assert.equal(f.root.inspect().grantQueryRecovery.phase, 'HELD');
      await assert.rejects(f.commit());
      assert.equal(f.retains + f.h.counts.funding + f.queries, 0);
    } finally { await f.cleanup(); }
  }
});

check('purchased-prepare-binds-the-initial-request-and-exact-challenge-before-reply', async () => {
  for (const nonDp of [false, true]) for (const change of [
    input => { input.originalRequest.requestId += '.other'; },
    input => { input.originalRequest.contextId += '.other'; },
    input => { input.originalRequest.contextBase64 = Buffer.from('other context').toString('base64'); },
    input => {
      const header = input.challenge.paymentRequiredHeader;
      const reordered = Object.fromEntries(Object.entries(JSON.parse(Buffer.from(header, 'base64'))).reverse());
      input.challenge.paymentRequiredHeader = Buffer.from(JSON.stringify(reordered)).toString('base64');
      assert.notEqual(input.challenge.paymentRequiredHeader, header);
    },
  ]) {
    let calls = 0;
    const f = purchasedGrantHandoffFixture({ nonDp, wrapDeclaredApplication: (s, child) => F({ ...child,
      // Return a valid packet for the fixture's request instead of the caller's.
      prepareOriginalFunding: F(async () => { calls++; return child.prepareOriginalFunding(s.h.f.input); }),
    }) });
    try {
      const input = copy(f.h.f.input);
      change(input);
      const pending = f.root.prepareOriginalFunding(input);
      // The caller can no longer change which request the reply must match.
      Object.assign(input, copy(f.h.f.input));
      await assert.rejects(pending);
      assert.equal(calls, 1);
      assert.equal(f.root.inspect().grantQueryRecovery.phase, 'HELD');
      await assert.rejects(f.commit());
      await assert.rejects(f.prepare());
      assert.equal(calls, 1);
      assert.equal(f.retains + f.reads + f.h.counts.funding + f.queries, 0);
    } finally { await f.cleanup(); }
  }
});

check('purchased-prepare-refuses-another-payer-before-claiming-the-child', async () => {
  for (const nonDp of [false, true]) {
    let calls = 0;
    const f = purchasedGrantHandoffFixture({ nonDp, wrapDeclaredApplication: (_, child) => F({ ...child,
      prepareOriginalFunding: F(input => { calls++; return child.prepareOriginalFunding(input); }),
    }) });
    try {
      const input = copy(f.h.f.input), read = input.plannerContext.readInput;
      assert.notEqual(read.payerAddress, read.accepted.payTo);
      read.payerAddress = read.accepted.payTo;
      await assert.rejects(f.root.prepareOriginalFunding(input));
      assert.equal(calls, 0);
      assert.equal(f.root.inspect().grantQueryRecovery.prepareClaimed, false);
      await f.prepare();
      assert.equal(calls, 1);
      assert.equal(f.retains + f.h.counts.funding, 0);
    } finally { await f.cleanup(); }
  }
});

check('purchased-prepare-checks-the-returned-headers-and-candidate-pins', async () => {
  for (const change of [
    p => { p.pair.challenge.paymentRequiredHeader = 'eA=='; },
    p => { p.pair.paymentSignatureHeader = 'eA=='; },
    p => { p.expectedPins.digests.context = differentHash(p.expectedPins.digests.context); },
    p => { p.expectedPins.binding.requestId += '.other'; },
  ]) {
    const f = purchasedGrantHandoffFixture({ wrapDeclaredApplication: (_, child) => F({ ...child,
      prepareOriginalFunding: F(async input => {
        const result = await child.prepareOriginalFunding(input), packet = copy(result.packet);
        change(packet);
        return F({ ...result, packet: frozen(packet) });
      }),
    }) });
    try {
      await assert.rejects(f.prepare());
      assert.equal(f.root.inspect().grantQueryRecovery.phase, 'HELD');
      await assert.rejects(f.commit());
      assert.equal(f.retains + f.reads + f.h.counts.funding + f.queries, 0);
    } finally { await f.cleanup(); }
  }
});

check('purchased-prepare-refuses-a-repinned-foreign-request-or-payment', async () => {
  for (const change of [
    c => { c.binding.origin = 'https://other.invalid'; },
    c => { c.originalBytes.requestBody = 'eA=='; },
    c => { c.payment.payload.transaction.hash = differentHash(c.binding.paymentHash); },
    c => { c.payment.payload.transaction.address = c.payment.accepted.payTo; },
    c => { c.payment.payload.intentDigest = differentHash(c.payment.payload.intentDigest); },
    c => { c.payment.resource.url = 'https://other.invalid/funding'; },
    c => { c.payment.accepted.amount += '0'; },
  ]) {
    let valid = false;
    const f = purchasedGrantHandoffFixture({ wrapDeclaredApplication: (_, child) => F({ ...child,
      prepareOriginalFunding: F(async input => {
        const result = await child.prepareOriginalFunding(input);
        const { binding, originalBytes } = JSON.parse(result.packet.serializedCheckpoint);
        const payment = JSON.parse(Buffer.from(originalBytes.paymentPayload, 'base64'));
        change({ binding, originalBytes, payment });
        originalBytes.paymentPayload = Buffer.from(JSON.stringify(payment)).toString('base64');
        const pair = F({ ...result.packet.pair, paymentSignatureHeader: originalBytes.paymentPayload });
        const { checkpoint, pins } = captureOriginalPaymentCheckpoint({ binding, originalBytes });
        const serializedCheckpoint = encodeOriginalPaymentCheckpoint(checkpoint);
        valid = true;
        return F({ ...result, packet: F({ ...result.packet, pair, serializedCheckpoint, expectedPins: pins }) });
      }),
    }) });
    try {
      await assert.rejects(f.prepare());
      assert.equal(valid, true);
      assert.equal(f.root.inspect().grantQueryRecovery.phase, 'HELD');
      assert.equal(f.retains + f.reads + f.h.counts.funding + f.queries, 0);
    } finally { await f.cleanup(); }
  }
});

// Rebuild every candidate field from the changed DATA. The synthetic signature
// is opaque. The block hash and candidate pins can agree on the wrong transfer.
function changedPurchase(result, change, rehash = true) {
  const packet = copy(result.packet);
  const { binding, originalBytes } = JSON.parse(packet.serializedCheckpoint);
  const payment = JSON.parse(Buffer.from(originalBytes.paymentPayload, 'base64'));
  const tx = payment.payload.transaction;
  change(tx);
  if (rehash) {
    tx.hash = computeZenonUnsignedUserSendHash({ ...tx, signature: '' });
    assert.notEqual(tx.hash, packet.transactionHash);
  }
  packet.transactionHash = binding.paymentHash = tx.hash;
  packet.paymentPayload = payment;
  originalBytes.paymentPayload = Buffer.from(JSON.stringify(payment)).toString('base64');
  packet.pair.paymentSignatureHeader = originalBytes.paymentPayload;
  const { checkpoint, pins } = captureOriginalPaymentCheckpoint({ binding, originalBytes });
  packet.serializedCheckpoint = encodeOriginalPaymentCheckpoint(checkpoint);
  packet.expectedPins = pins;
  return F({ ...result, packet: frozen(packet) });
}

async function expectPurchaseHold(prepare) {
  for (const nonDp of [false, true]) {
    let returned = false;
    const f = purchasedGrantHandoffFixture({ nonDp, wrapDeclaredApplication: (_, child) => F({ ...child,
      prepareOriginalFunding: F(async input => {
        const candidate = prepare(await child.prepareOriginalFunding(input));
        returned = true;
        return candidate;
      }),
    }) });
    try {
      await assert.rejects(f.prepare());
      assert.equal(returned, true);
      const state = f.root.inspect().grantQueryRecovery;
      assert.equal(state.phase, 'HELD');
      assert.equal(state.commitClaimed, false);
      await assert.rejects(f.commit());
      await assert.rejects(f.submit());
      assert.equal(f.retains + f.reads + f.h.counts.funding + f.queries + f.handoffs, 0);
    } finally { await f.cleanup(); }
  }
}

check('purchased-prepare-refuses-a-rehashed-user-send-for-other-terms', async () => {
  for (const change of [
    tx => { tx.amount += '0'; },
    tx => { tx.toAddress = tx.address; },
    tx => { tx.chainIdentifier++; },
    tx => { tx.tokenStandard = 'zts1qsrxxxxxxxxxxxxxmrhjll'; },
    tx => { tx.data = Buffer.alloc(32).toString('base64'); },
  ]) {
    await expectPurchaseHold(result => changedPurchase(result, change));
  }
});

check('purchased-prepare-checks-the-user-send-hash-before-returning-pins', async () => {
  // Same economic fields and matching copies, stale block hash.
  await expectPurchaseHold(result => changedPurchase(result, tx => { tx.momentumAcknowledged.height++; }, false));
});

check('purchased-prepare-refuses-a-divergent-or-unstable-packet-transaction', async () => {
  let calls = 0;
  for (const change of [
    tx => { tx.amount += '0'; },
    tx => { tx.momentumAcknowledged = F({ ...tx.momentumAcknowledged, height: tx.momentumAcknowledged.height + 1 }); },
    tx => { tx.signature = ''; },
    tx => { tx.momentumAcknowledged = { ...tx.momentumAcknowledged }; },
    tx => { Object.defineProperty(tx, 'toAddress', { get() { calls++; return tx.address; } }); },
  ]) {
    await expectPurchaseHold(result => {
      const packet = result.packet, payment = packet.paymentPayload;
      const transaction = { ...payment.payload.transaction };
      change(transaction);
      const payload = F({ ...payment.payload, transaction: F(transaction) });
      return F({ ...result, packet: F({ ...packet, paymentPayload: F({ ...payment, payload }) }) });
    });
  }
  assert.equal(calls, 0);
});

check('purchased-prepare-refuses-unstable-pins-without-invoking-accessors', async () => {
  for (const accessor of [false, true]) {
    let invoked = 0;
    const f = purchasedGrantHandoffFixture({ wrapDeclaredApplication: (_, child) => F({ ...child,
      prepareOriginalFunding: F(async input => {
        const result = await child.prepareOriginalFunding(input), pins = result.packet.expectedPins;
        const digests = { ...pins.digests };
        if (accessor) {
          Object.defineProperty(digests, 'context', { enumerable: true, get() { invoked++; return pins.digests.context; } });
          F(digests);
        }
        return F({ ...result, packet: F({ ...result.packet, expectedPins: F({ ...pins, digests }) }) });
      }),
    }) });
    try {
      await assert.rejects(f.prepare());
      assert.equal(invoked, 0);
      assert.equal(f.root.inspect().grantQueryRecovery.phase, 'HELD');
      assert.equal(f.retains + f.reads + f.h.counts.funding + f.queries, 0);
    } finally { await f.cleanup(); }
  }
});

check('purchased-commit-still-requires-independent-pins-after-a-matching-prepare', async () => {
  const f = purchasedGrantHandoffFixture();
  try {
    const input = copy(f.h.f.input), pending = f.root.prepareOriginalFunding(input);
    input.originalRequest.requestId += '.after';
    const { packet } = await pending;
    const expectedPins = copy(packet.expectedPins);
    expectedPins.binding.paymentHash = differentHash(packet.transactionHash);
    await assert.rejects(f.root.commitOriginalFunding({ expectedPins, originalGrantQueryProfile: f.d.text }));
    assert.equal(f.root.inspect().grantQueryRecovery.commitClaimed, false);
    assert.equal(f.retains + f.reads + f.h.counts.funding + f.queries, 0);
    await f.commit();
    assert.equal(f.retains, 1);
    assert.equal(f.h.counts.funding, 0);
  } finally { await f.cleanup(); }
});

check('purchased-prepare-rejects-consistent-hash-fields-that-disagree-with-the-checkpoint', async () => {
  const f = purchasedGrantHandoffFixture({ wrapDeclaredApplication: (_, child) => F({ ...child,
    prepareOriginalFunding: F(async input => {
      const result = await child.prepareOriginalFunding(input), packet = copy(result.packet);
      // The declared fields agree with one another but not the independently pinned checkpoint.
      packet.transactionHash = differentHash(packet.transactionHash);
      packet.paymentPayload.payload.transaction.hash = packet.expectedPins.binding.paymentHash = packet.transactionHash;
      return F({ ...result, packet: frozen(packet) });
    }),
  }) });
  try {
    await assert.rejects(f.prepare());
    await assert.rejects(f.commit());
    const state = f.root.inspect().grantQueryRecovery;
    assert.equal(state.phase, 'HELD');
    assert.equal(state.commitClaimed, false);
    await assert.rejects(f.submit());
    assert.equal(f.retains + f.h.counts.funding + f.queries, 0);
  } finally { await f.cleanup(); }
});

check('purchased-commit-holds-the-retained-original-on-absent-or-foreign-readback', async () => {
  for (const nonDp of [false, true]) for (const missing of [false, true]) {
    let commits = 0;
    const f = purchasedGrantHandoffFixture({ nonDp, wrapDeclaredApplication: (_, child) => F({ ...child,
      commitOriginalFunding: F(async input => {
        const receipt = { ...await child.commitOriginalFunding(input) };
        commits++;
        if (missing) delete receipt.transactionHash;
        else receipt.transactionHash = differentHash(receipt.transactionHash);
        return F(receipt);
      }),
    }) });
    try {
      const { packet } = await f.prepare();
      await assert.rejects(f.commit());
      const state = f.root.inspect().grantQueryRecovery, retained = f.raw;
      assert.equal(JSON.parse(retained).transactionHash, packet.transactionHash);
      assert.equal(state.phase, 'HELD');
      assert.deepEqual([state.commitClaimed, state.commitReturned, state.submissionClaimed], [true, false, false]);
      await assert.rejects(f.submit());
      await assert.rejects(f.commit());
      assert.deepEqual([commits, f.retains, f.raw], [1, 1, retained]);
      assert.equal(f.h.counts.funding + f.queries + f.opens, 0);
      assert.equal(JSON.parse(f.h.raw()).reservations[0].status, 'RESERVED');
    } finally { await f.cleanup(); }
  }
});

check('committed-pins-and-submit-pins-must-be-the-same-predeclared-original', async () => {
  await refused(f => { f.commands = editRows(f.commands, 2, c => { c.input.expectedPins = {}; }); });
});
check('ready-query-profile-must-pass-the-existing-original-byte-contract', async () => {
  await refused(f => { f.commands = editRows(f.commands, 1, c => { c.input.originalGrantQueryProfile = '{}'; }); });
});
check('ready query uses the public CA selected by the buyer', async () => {
  const f = await fixture();
  editReadyQuery(f, q => { q.transport.caBase64 = Buffer.from('other-test-ca').toString('base64'); });
  refusedByBoth(f);
});
check('ready query includes close grace in the buyer deadline', async () => {
  const f = await fixture(), limit = JSON.parse(f.runProfile).configuration.serviceOptions.deadlineMs;
  editReadyQuery(f, ({ transport }) => { transport.requestDeadlineMs = limit - transport.closeGraceMs; });
  assert.equal(capture(f).distinctRequests, 100);
  const selected = buyerTranscriptSelection(f);
  assert.ok(buildApiCreditLinuxBuyerTranscript(selected).commands.startsWith(selected.fundingCommands));
  editReadyQuery(f, ({ transport }) => { transport.requestDeadlineMs += 1; });
  refusedByBoth(f);
});
check('a consistent lookup for a different offer version cannot replace the purchase', async () => {
  const f = await fixture();
  editReadyQuery(f, q => {
    q.originalFunding.offerVersion += 1;
    const { request } = captureServiceCreditOriginalFundingGrantQuery({
      queryVersion: 1, requestId: q.query.requestId, originalFunding: q.originalFunding,
    });
    q.query.expectedQueryDigest = request.canonicalBodyDigest;
    q.query.proof.grantId = request.grantId;
  });
  refusedByBoth(f);
});
check('a valid but re-encoded prepare challenge cannot replace the selected header', async () => {
  const f = await fixture();
  f.commands = editRows(f.commands, 0, c => {
    const challenge = c.input.challenge;
    const original = JSON.parse(Buffer.from(challenge.paymentRequiredHeader, 'base64'));
    const reordered = Object.fromEntries(Object.entries(original).reverse());
    const header = Buffer.from(JSON.stringify(reordered)).toString('base64');
    assert.notEqual(header, challenge.paymentRequiredHeader);
    challenge.paymentRequiredHeader = header;
    captureNonDpOriginalFundingSignerPreparation(c.input, challenge.resourceUrl);
  });
  refusedByBoth(f);
});
check('non-DP prepare refuses a policy carrying work fields', async () => {
  const f = await fixture();
  f.commands = editRows(f.commands, 0, c => {
    c.input.plannerContext.readInput.policy = retainedOriginalInputFixture().input.plannerContext.readInput.policy;
  });
  refusedByBoth(f);
});
check('a valid preparation for a different payer cannot use the selected checkpoint', async () => {
  const f = await fixture();
  f.commands = editRows(f.commands, 0, c => {
    const read = c.input.plannerContext.readInput;
    assert.notEqual(read.payerAddress, read.accepted.payTo);
    read.payerAddress = read.accepted.payTo;
    captureNonDpOriginalFundingSignerPreparation(c.input, c.input.challenge.resourceUrl);
  });
  refusedByBoth(f);
});
check('prepare refuses inconsistent challenge data even when the header matches', async () => {
  const f = await fixture();
  f.commands = editRows(f.commands, 0, c => { c.input.challenge.paymentRequired.accepts[0].amount += '0'; });
  refusedByBoth(f);
});
check('prepare cannot change the original request or context under the same checkpoint', async () => {
  for (const change of [
    r => { r.requestId += 'X'; }, r => { r.contextId += 'X'; },
    r => { r.requestBodyBase64 = Buffer.from('other-body').toString('base64'); },
    r => { r.contextBase64 = Buffer.from('other-context').toString('base64'); },
  ]) {
    const f = await fixture();
    f.commands = editRows(f.commands, 0, c => change(c.input.originalRequest));
    refusedByBoth(f);
  }
});
check('fresh-read-uses-the-same-checkpoint-grant-and-original-header', async () => {
  await refused(f => { const r = JSON.parse(f.recoveryProfile); r.selection.paymentRequiredHeader += 'A'; f.recoveryProfile = canonicalJson(r); });
});
check('fresh-read-cannot-select-a-second-request-or-a-new-proof', async () => {
  await refused(f => { const r = JSON.parse(f.recoveryProfile); r.requestKey.requestId = 'item.1'; f.recoveryProfile = canonicalJson(r); });
  await refused(f => { const r = JSON.parse(f.recoveryProfile); r.authorizationHeader += 'x'; f.recoveryProfile = canonicalJson(r); });
});
check('fresh-read-must-reopen-the-original-payer-file', async () => {
  await refused(f => { const r = JSON.parse(f.recoveryProfile); r.payerOptions.databasePath = r.payerOptions.allowedRoot + '/other.sqlite'; f.recoveryProfile = canonicalJson(r); });
});
check('fresh-read-must-use-the-payer-custody-policy-selected-before-funding', async () => {
  const f = await fixture();
  const recovery = JSON.parse(f.recoveryProfile);
  assert.equal(capture(f).distinctRequests, 100);

  recovery.payerOptions.custodyPolicy.maxRequests -= 1;
  f.recoveryProfile = canonicalJson(recovery);
  assert.throws(() => capture(f), /API_CREDIT_LINUX_ACCEPTANCE_PREFLIGHT/);
});
check('linux-clean-history-keeps-client-reconciliation-with-a-cached-success', async () => {
  const f = await fixture();
  const row = JSON.parse(f.recoveryReply);
  assert.equal(row.status, 'CLIENT_RECONCILIATION_REQUIRED');
  assert.equal(row.localReconciliationRequired, true);
  assert.equal(row.backendStatus, 'CACHED_SUCCESS');
  assert.equal(row.source, 'LOCAL_RESPONSE_AND_BACKEND_CACHE');
  // Both values change together, so the generic status pair is consistent.
  // This run always retained the dispatch intent alongside the response.
  f.recoveryReply = canonicalJson({ ...row, status: 'CACHED_SUCCESS', localReconciliationRequired: false }) + '\n';
  refusedByBoth(f);
});
check('backend-only-cache-does-not-prove-the-retained-local-response', async () => {
  await refused(f => { const r = JSON.parse(f.recoveryReply); r.source = 'BACKEND_CACHE'; r.responseJson = null; f.recoveryReply = canonicalJson(r) + '\n'; });
});
check('recovered-result-must-match-the-first-original-result-byte-for-byte', async () => {
  await refused(f => { const r = JSON.parse(f.recoveryReply); r.cachedResult.resultCode = 'changed'; r.responseJson = '{"ok":true,"resultCode":"changed"}'; f.recoveryReply = canonicalJson(r) + '\n'; });
});
check('recovered-success-retains-all-no-authority-and-uncertainty-fields', async () => {
  await refused(f => { const r = JSON.parse(f.recoveryReply); r.mayDispatchService = true; f.recoveryReply = canonicalJson(r) + '\n'; });
});
check('canonical-framing-and-eof-are-required-in-each-transcript', async () => {
  for (const name of ['commands', 'runReplies', 'recoveryReply']) await refused(f => { f[name] = f[name].slice(0, -1); });
  await refused(f => { f.runReplies = ' ' + f.runReplies; });
});
check('non-dp-public-bootstrap-keeps-work-fields-out-of-the-product-run', async () => {
  await refused(f => { const r = JSON.parse(f.runProfile); r.configuration.fundingOptions.materialWaitMs = 1; f.runProfile = canonicalJson(r); });
});
check('configured-byte-limits-are-not-raised-for-the-harness', async () => {
  await refused(f => { const r = JSON.parse(f.runProfile); r.limits = { maxLineBytes: 256 }; f.runProfile = canonicalJson(r); });
});

async function loopbackBuyerProfile() {
  const profile = JSON.parse((await fixture()).runProfile);
  profile.operatorBootstrapVersion = 3;
  profile.productProfileVersion = 3;
  profile.loopbackRead = { profile: 'LOOPBACK_QUALIFICATION_V1', port: 4444 };
  const endpoint = path => ({ route: { hostname: 'localhost', ipv4Address: '127.0.0.1', path },
    timeoutMs: 200, closeGraceMs: 100 });
  profile.configuration.fundingOptions.readSessionOptions = {
    endpoints: [endpoint('/rpc/first'), endpoint('/rpc/second')], accountEndpoint: endpoint('/rpc/account'),
  };
  return profile;
}

async function payerSetupFixture() {
  const profile = await loopbackBuyerProfile();
  const scratch = '/synthetic', allowedRoot = scratch + '/payer';
  Object.assign(profile.configuration.storeOptions, { allowedRoot, databasePath: allowedRoot + '/payer.sqlite' });
  const selection = { runProfile: canonicalJson(profile) };
  const frame = { version: 1, maximumOpenMs: 5000, selection };
  const bytes = Buffer.from(JSON.stringify(frame));
  return { bytes, frame, scratch, selected: capturePayerSetup(bytes, scratch) };
}

async function refusalSelection() {
  const { fundingCommands, fundingReplies } = buyerTranscriptSelection(await fixture());
  return { runProfile: canonicalJson(await loopbackBuyerProfile()), fundingCommands, fundingReplies };
}

function buyerExchange(f, transcript, limits) {
  const client = bindSdk105ApiCreditProductLifecycle(f.root, f.r.profile);
  const input = transcript.slice(0, -1).split('\n');
  input.push(canonicalJson(command('close', 'close')));
  const io = { reads: 0, writes: [], closed: false };
  const channel = F({
    readCommand: F(async () => input[io.reads++] ?? null),
    writeResult: F(async line => { io.writes.push(line); }),
    inspect: F(() => F({ buyerCommandLineChannelVersion: 1, lifecycle: io.closed ? 'CLOSED' : 'OPEN',
      held: false, reading: false, writing: false })),
    close: F(async () => { io.closed = true; }),
  });
  return { session: createBuyerApiCreditFundingCommandSession({ client, channel, limits }), io };
}

async function expectWithheldPrepare(selected, commands, prepare) {
  let returned = 0;
  const f = purchasedGrantHandoffFixture({ nonDp: true, providerHistory, wrapDeclaredApplication: (s, child) => F({ ...child,
    prepareOriginalFunding: F(async input => {
      const result = await prepare(s, child, input);
      returned++;
      return result;
    }),
  }) });
  try {
    const { session, io } = buyerExchange(f, commands, JSON.parse(selected.runProfile).limits);
    await assert.rejects(session.run(), /command_session_run_unknown/);
    assert.equal(returned, 1);
    assert.deepEqual(io, { reads: 1, writes: [], closed: true });
    const state = session.inspect();
    assert.equal(state.lifecycle, 'HELD');
    assert.equal(state.admittedOperations, 1);
    assert.equal(state.retainedResult, false);
    // The admitted operation failed. Keep the session's conservative output latch.
    assert.equal(state.outputOutcomeUnknown, true);
    assert.equal(state.fundingOutcomeUnknown, false);
    assert.equal(f.retains + f.reads + f.h.counts.funding + f.queries + f.handoffs, 0);
  } finally { await f.cleanup(); }
}

check('linux-buyer-withholds-the-prepare-reply-for-another-original-context', async () => {
  const selected = await refusalSelection();
  const commands = editRows(selected.fundingCommands, 0, c => { c.input.originalRequest.contextId += '.other'; });
  await expectWithheldPrepare(selected, commands, (s, child, input) => {
    assert.notEqual(input.originalRequest.contextId, s.h.f.input.originalRequest.contextId);
    return child.prepareOriginalFunding(s.h.f.input);
  });
});

check('linux-buyer-withholds-candidate-pins-for-a-rehashed-wrong-amount', async () => {
  const selected = await refusalSelection();
  await expectWithheldPrepare(selected, selected.fundingCommands, async (_, child, input) =>
    changedPurchase(await child.prepareOriginalFunding(input), tx => { tx.amount += '0'; }));
});

check('linux-handoff-refusal-matches-the-non-dp-buyer-session-and-stops-before-lookup', async () => {
  const selected = await refusalSelection(), original = { ...selected };
  const profile = JSON.parse(selected.runProfile);
  const plan = planLinuxHandoffRefusal(selected);
  assert.deepEqual(selected, original);
  assert.equal(plan.authority, 'NONE');
  assert.equal(plan.differentPaymentIdentityAcceptance, 'NOT_ESTABLISHED');
  const originalHandoff = selected.fundingCommands.split('\n')[3];
  const clean = JSON.parse(originalHandoff), changed = JSON.parse(plan.handoffCommand);
  const binding = changed.input.originalPayment.expectedPins.binding;
  const hash = clean.input.originalPayment.expectedPins.binding.paymentHash;
  assert.match(binding.paymentHash, /^[a-f0-9]{64}$/);
  assert.notEqual(binding.paymentHash[0], hash[0]);
  assert.equal(binding.paymentHash.slice(1), hash.slice(1));
  binding.paymentHash = hash;
  assert.deepEqual(changed, clean);
  assert.equal(plan.expectedRefusal, canonicalJson({ version: 1, id: clean.id, operation: 'handoff',
    outcome: 'INPUT_REFUSED', result: { reason: 'PAYMENT_HASH_MISMATCH', authority: 'NONE',
      serviceDelivery: 'NOT_ESTABLISHED' } }) + '\n');
  const prefix = text => text.split('\n', 3).join('\n') + '\n';
  const commands = prefix(selected.fundingCommands) + plan.handoffCommand;
  const pin = text => ({ bytes: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') });
  const lookupPolicy = F({ caBase64: Buffer.from(profile.publicCaPem, 'ascii').toString('base64'),
    maxTotalMs: profile.configuration.serviceOptions.deadlineMs });
  // Independent memory owners start from the same declared payment. Only
  // the positive control may consume the trailing close and open a query.
  async function run(transcript, refused) {
    const f = purchasedGrantHandoffFixture({ nonDp: true, lookupPolicy, providerHistory });
    try {
      const { session, io } = buyerExchange(f, transcript, profile.limits);
      if (refused) await assert.rejects(session.run(), /command_session_run_unknown/);
      else await session.run();
      const { reads, writes, closed } = io;
      const state = session.inspect();
      assert.equal(state.lifecycle, refused ? 'HELD' : 'CLOSED');
      assert.equal(state.outputOutcomeUnknown, false);
      assert.equal(state.fundingOutcomeUnknown, false);
      assert.equal(state.currentOwnersClosed, true);
      assert.equal(closed, true);
      assert.equal(reads, refused ? 4 : 5);
      assert.equal(writes.length, 4);
      assert.equal(canonicalJson(f.h.handoff()), canonicalJson(clean.input));
      assert.equal(f.h.counts.funding, 1);
      assert.equal(f.queries, refused ? 0 : 1);
      assert.equal(f.opens, refused ? 0 : 1);
      assert.equal(f.handoffs, refused ? 0 : 1);
      assert.equal(f.h.counts.executions, 0);
      return writes.join('');
    } finally { await f.cleanup(); }
  }
  assert.equal(await run(selected.fundingCommands, false), selected.fundingReplies);
  const replies = await run(commands, true);
  assert.equal(replies, prefix(selected.fundingReplies) + plan.expectedRefusal);
  assert.deepEqual(plan.fixturePins, { runProfile: pin(selected.runProfile),
    commands: pin(commands), runReplies: pin(replies) });
});

check('linux-handoff-refusal-requires-the-exact-clean-funding-exchange-first', async () => {
  const selected = await refusalSelection();
  const wrongHash = editRows(selected.fundingCommands, 3, c => {
    const binding = c.input.originalPayment.expectedPins.binding;
    binding.paymentHash = (binding.paymentHash[0] === '0' ? '1' : '0') + binding.paymentHash.slice(1);
  });
  for (const change of [
    { runProfile: (await fixture()).runProfile },
    { fundingCommands: wrongHash },
    { fundingCommands: editRows(selected.fundingCommands, 3, c => { c.input.originalPayment.expectedPins.digests.context = 'x'; }) },
    { fundingCommands: selected.fundingCommands + selected.fundingCommands.split('\n')[3] + '\n' },
    { fundingCommands: selected.fundingCommands.slice(0, -1) },
    { fundingReplies: editRows(selected.fundingReplies, 2, r => { r.result.fundingIntakeStatus = 'UNKNOWN'; }) },
    { fundingReplies: editRows(selected.fundingReplies, 3, r => { r.id = 'other'; }) },
    { fundingReplies: editRows(selected.fundingReplies, 3, r => { r.outcome = 'INPUT_REFUSED'; }) },
    { serviceOriginals: '[]' },
  ]) assert.throws(() => planLinuxHandoffRefusal({ ...selected, ...change }));
});

check('linux-payer-setup-creates-once-and-reopens-empty', async () => {
  const { selected, frame } = await payerSetupFixture();
  const { payerRecoveryFixture, files } = await import('./payer-recovery.fixture.mjs');
  const { options } = selected, { create, writer, trace } = await payerRecoveryFixture(options, { initialize: false });
  const stat = (path, flags) => {
    assert.equal(flags.bigint, true);
    return { dev: 1n, ino: files.get(path).inode, nlink: 1n, mode: 0o600n, isFile: () => true };
  };
  const initialize = () => initializeEmptyPayer(selected, create, stat, () => {});
  assert.equal(files.size, 0);
  assert.deepEqual(initialize(), { payerSetupVersion: 1, status: 'EMPTY_V6_CREATED',
    runProfileSha256: createHash('sha256').update(frame.selection.runProfile).digest('hex'),
    databaseDevice: '1', databaseInode: '2', storeCloseReturned: true,
    authority: 'NONE', nativeAcceptance: 'NOT_ESTABLISHED' });
  const file = files.get(options.databasePath);
  assert.equal(file.meta.owner_epoch, 1);
  assert.throws(initialize);
  assert.equal(files.get(options.databasePath), file);
  assert.equal(file.meta.owner_epoch, 1);
  const buyer = writer(options);
  try { assert.equal(buyer.load(), null); }
  finally { buyer.close(); }
  assert.equal(file.meta.owner_epoch, 2);
  assert.deepEqual(trace.filter(Array.isArray), Array(2).fill(['open', options.databasePath, false]));
  assert.equal(trace.filter(x => x === 'close').length, 2);
});
function channelStat(fd) {
  return { dev: 1n, ino: BigInt(fd), uid: BigInt(process.getuid()), isFile: () => true,
    size: 0n, mode: 0o600n, nlink: 1n };
}
check('linux-payer-setup-registers-only-the-fresh-owner-file', async () => {
  const { selected } = await payerSetupFixture();
  const { payerRecoveryFixture, files } = await import('./payer-recovery.fixture.mjs');
  const { options } = selected;
  const { store, writer, trace } = await payerRecoveryFixture(options, { initialize: false });
  const create = store.createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6WithAllocator;
  const path = options.databasePath;
  const file = { inode: 42n, size: 0n, rows: { payer_recovery_state: [], original_payment_checkpoint: [] } };
  let writes = 0, waits = 0;
  const allocate = payerFileAllocator(selected, ['11', '12'], {
    fstatSync: channelStat,
    writeSync(fd, bytes) {
      assert.equal(fd, 11);
      assert.equal(bytes.toString(), selected.runProfileSha256 + '\n');
      assert.equal(files.size, 0);
      assert.equal(trace.length, 0);
      writes++;
      files.set(path, file);
      return bytes.length;
    },
    readSync(fd, bytes, offset, length, position) {
      assert.deepEqual([fd, offset, length, position], [12, 0, 65, 0]);
      return bytes.write(['', '1:', '1:42:1\n'][waits]);
    },
  }, () => {}, () => waits++);
  const stat = () => ({ dev: 1n, ino: file.inode, nlink: 1n, mode: 0o600n, isFile: () => true });
  const receipt = initializeEmptyPayer(selected, opts => create(opts, allocate), stat, () => {});
  assert.equal(receipt.databaseInode, '42');
  assert.equal(file.meta.owner_epoch, 1);
  assert.throws(() => allocate(path));
  assert.deepEqual([writes, waits], [1, 2]);
  const buyer = writer(options);
  try { assert.equal(buyer.load(), null); } finally { buyer.close(); }
  assert.equal(file.meta.owner_epoch, 2);
  assert.equal(trace.filter(x => x === 'close').length, 2);
});
check('linux-payer-setup-rejects-occupied-or-unmatched-allocations-before-sqlite', async () => {
  const { selected: { options } } = await payerSetupFixture();
  const { payerRecoveryFixture, files } = await import('./payer-recovery.fixture.mjs');
  const { store, trace, create } = await payerRecoveryFixture(options, { initialize: false });
  const managed = store.createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6WithAllocator;
  for (const fault of ['occupied', 'journal', 'missing', 'nonempty', 'inode', 'ctime', 'device', 'failure', 'sidecar']) {
    files.clear();
    const path = options.databasePath;
    const file = { inode: 42n, size: fault === 'nonempty' ? 1n : 0n };
    if (fault === 'occupied') files.set(path, file);
    if (fault === 'journal') files.set(path + '-journal', file);
    let calls = 0;
    const allocator = target => {
      calls++;
      if (fault !== 'missing') files.set(target, file);
      if (fault === 'sidecar') files.set(target + '-wal', file);
      if (fault === 'failure') throw Error('stopped');
      return ({ inode: '1:41:1', ctime: '1:42:2', device: '2:42:1' })[fault] ?? '1:42:1';
    };
    assert.throws(() => create(options, allocator));
    assert.throws(() => managed(options, allocator));
    assert.equal(calls, ['occupied', 'journal'].includes(fault) ? 0 : 1);
    if (files.has(path)) assert.equal(files.get(path), file);
    assert.equal(trace.length, 0);
  }
});
check('linux-payer-setup-bounds-the-one-use-owner-channel', async () => {
  const { selected } = await payerSetupFixture();
  const path = selected.options.databasePath;
  for (const fds of [['2', '3'], ['4', '4'], ['03', '4'], ['3'], ['3', '4', '5']]) {
    assert.throws(() => payerFileAllocator(selected, fds));
  }
  for (const drift of [{ size: 1n }, { nlink: 2n }, { ino: 4n }, { dev: 2n }, { isFile: () => false }]) {
    const allocate = payerFileAllocator(selected, ['4', '5'], {
      fstatSync: fd => fd === 4 ? channelStat(fd) : { ...channelStat(fd), ...drift },
      writeSync: () => assert.fail('unexpected write'),
    }, () => {});
    assert.throws(() => allocate(path), /PAYER_SETUP_UNKNOWN/);
  }
  for (const reply of ['short', 'timeout', '1:42:2\nextra\n', 'x'.repeat(65), '1:2\n']) {
    let attempts = 0;
    const allocate = payerFileAllocator(selected, ['4', '5'], {
      fstatSync: channelStat,
      writeSync: () => reply === 'short' ? 64 : 65,
      readSync: (_, buffer) => reply === 'timeout' ? 0 : buffer.write(reply),
    }, () => { if (++attempts > 3) throw Error('deadline'); }, () => {});
    assert.throws(() => allocate(path), reply === 'timeout' ? /deadline/ : /PAYER_SETUP_UNKNOWN/);
    assert.throws(() => allocate(path), /PAYER_SETUP_UNKNOWN/);
  }
});
check('linux-payer-setup-refuses-unbound-input-before-create', async () => {
  const { frame, bytes, scratch } = await payerSetupFixture();
  for (const root of ['/', '/synth', '/synthetic/payer', '/synthetic/../synthetic']) {
    assert.throws(() => capturePayerSetup(bytes, root));
  }
  for (const change of [{ version: 2 }, { maximumOpenMs: 0 }, { maximumOpenMs: 120001 },
    { selection: { ...frame.selection, commands: '' } }, { selection: { runProfile: (await fixture()).runProfile } }]) {
    assert.throws(() => capturePayerSetup(Buffer.from(JSON.stringify({ ...frame, ...change })), scratch));
  }
  assert.throws(() => capturePayerSetup(Buffer.from(bytes.toString().replace('{"version"', '{"version":1,"version"')), scratch));
});
check('linux-payer-setup-closes-on-read-or-deadline-failure', async () => {
  const { selected } = await payerSetupFixture();
  for (const stop of ['before', 'during', 'nonempty', 'read']) {
    const trace = [];
    const create = () => {
      trace.push('create');
      return { load() { if (stop === 'read') throw Error('read'); return {}; }, close() { trace.push('close'); } };
    };
    assert.throws(() => initializeEmptyPayer(selected, create, null, () => {
      if (stop === 'before' || (stop === 'during' && trace.length)) throw Error('expired');
    }), stop === 'read' ? /read/ : stop === 'nonempty' ? /PAYER_SETUP_UNKNOWN/ : /expired/);
    assert.deepEqual(trace, stop === 'before' ? [] : ['create', 'close']);
  }
});
check('linux-payer-setup-withholds-receipt-on-uncertain-close', async () => {
  const { selected } = await payerSetupFixture();
  const stat = () => ({ dev: 1n, ino: 2n, nlink: 1n, mode: 0o600n, isFile: () => true });
  for (const drift of [{ closed: false }, { active: true }, { databaseOpen: true }, { quarantined: true }]) {
    const create = () => ({ load: () => null, close() {}, inspectFundingOriginalLifecycle: () => ({
      payerFundingInspectionLifecycleVersion: 1, authority: 'NONE', closed: true, active: false,
      databaseOpen: false, quarantined: false, ...drift,
    }) });
    assert.throws(() => initializeEmptyPayer(selected, create, stat, () => {}), /PAYER_SETUP_UNKNOWN/);
  }
});

export const createApiCreditLinuxAcceptanceDataFixture = fixture;
export const apiCreditLinuxAcceptanceDataCases = F(checks);
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cases = [];
  for (const c of checks) { try { await c.run(); cases.push({ id: c.id, status: 'PASS' }); }
    catch (error) { cases.push({ id: c.id, status: 'FAIL', message: String(error?.message ?? error) }); break; } }
  await closeApiCreditOperatorDataFixtures();
  const failed = cases.filter(c => c.status !== 'PASS').length;
  process.stdout.write(JSON.stringify({ qualification: 'G1_LINUX_CLI_ACCEPTANCE_PREFLIGHT_DATA', passed: cases.length - failed, failed, cases,
    nativeExecutions: 0, SDK: 0, SQLite: 0, keys: 0, signatures: 0, sockets: 0, nonceSearches: 0, nodeChildren: 0, actualPrepare: 0,
    fixtureProvenance: 'DECLARED_MEMORY_PORTS_AND_UNAUTHENTICATED_PROOF_DATA', LinuxAcceptance: 'NOT_ESTABLISHED', G1: 'OPEN', G2: 'OPEN' }) + '\n');
  if (failed) process.exitCode = 1;
}
