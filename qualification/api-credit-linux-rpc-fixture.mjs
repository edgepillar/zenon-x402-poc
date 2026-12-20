// Closed transcript for the synthetic Linux RPC fixture. This module has no
// listener, SDK, key, signature, funding or chain operation.
import { Buffer } from 'node:buffer';
import { canonicalJson, sha256Hex } from '../src/canonical.js';
import { restoreOriginalPaymentCheckpoint } from '../src/service-credit-pilot-original-payment-checkpoint.js';
import { decodeB64Json, effectiveMinimumMomentumConfirmations } from '../src/x402-wire.js';
import { captureIssuedProviderChainSelection } from '../src/issued-provider-chain-selection.js';
import { captureOriginalSelectedFundingJournalBinding } from '../src/official-funding-post-original-journal-observation.js';
import { measureFirstIncludedSettlementJournalBytes } from '../src/settlement-journal.js';
import { assertAssetExists, assertNoConflictingUnconfirmedBlocks, assertZenonNodeReady,
  normalizeConfirmationDetail, validateAccountBlockJson } from '../src/zenon-payment.js';
import { createDynamicPlasmaJsonRpcReadTransport } from '../src/zenon/dynamic-plasma-json-rpc-read-transport.js';
import { captureZenonDynamicPlasmaFundingPostPreparationInput } from '../src/zenon/dynamic-plasma-funding-post-preparation-input.js';
import { createNonDpObservedOriginalReadAdapter } from '../src/zenon/non-dp-observed-user-send-read-adapter.js';
import { createZenonUserSendObservationInput } from '../src/zenon/transaction-planner.js';

export const RPC_FIXTURE_MAX_BYTES = 4 * 1024 * 1024;
export const RPC_REQUEST_MAX_BYTES = 64 * 1024;
const RPC_REPLY_MAX_BYTES = 1024 * 1024;
const MOMENTUM = [
  'ledger.getFrontierMomentum', 'ledger.getMomentumsByHeight',
  'embedded.spork.getAll', 'embedded.plasma.getRequiredPoWForAccountBlock',
];
const ACCOUNT = ['ledger.getFrontierAccountBlock', 'ledger.getAccountInfoByAddress'];
const ROUTES = Object.freeze({
  '/rpc/first': { maximum: 78, methods: MOMENTUM },
  '/rpc/second': { maximum: 78, methods: MOMENTUM },
  '/rpc/account': { maximum: 18, methods: ACCOUNT },
  '/': { maximum: 128, methods: [
    ...MOMENTUM, ...ACCOUNT, 'stats.networkInfo', 'stats.syncInfo', 'embedded.token.getByZts',
    'ledger.getAccountBlockByHash', 'ledger.getUnconfirmedBlocksByAddress',
    'ledger.publishRawTransaction', 'ledger.subscribe', 'ledger.unsubscribe',
  ] },
});

function refuse() {
  throw new TypeError('API_CREDIT_LINUX_RPC_FIXTURE_REFUSED');
}

function fields(value, names) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).length !== names.length || names.some(name => !Object.hasOwn(value, name))) refuse();
  return value;
}

function parse(text, maximumBytes) {
  if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > maximumBytes) refuse();
  const value = JSON.parse(text);
  let nodes = 0;
  function check(item, depth) {
    if (++nodes > 100000 || depth > 24) refuse();
    if (typeof item === 'number' && (!Number.isSafeInteger(item) || Object.is(item, -0))) refuse();
    if (item === null || typeof item !== 'object') return;
    for (const [key, child] of Object.entries(item)) {
      if (key === '__proto__' || key === 'prototype' || key === 'constructor') refuse();
      check(child, depth + 1);
    }
  }
  check(value, 0);
  return value;
}

function port(value) {
  if (!Number.isSafeInteger(value) || value < 1024 || value > 65535) refuse();
  return value;
}

function response(entry, provider) {
  if (Object.hasOwn(entry, 'result')) {
    const text = '"result":' + canonicalJson(entry.result);
    if (Buffer.byteLength(text) + 256 > RPC_REPLY_MAX_BYTES) refuse();
    return text;
  }
  if (!provider || entry.method === 'ledger.publishRawTransaction' || entry.error !== 'METHOD_UNAVAILABLE') refuse();
  return '"error":{"code":-32601,"message":"Fixture method unavailable"}';
}

/** Capture the exact reviewed text and one independent sequence per route.
 * Any unselected request latches refusal across all routes. */
export function createApiCreditLinuxRpcFixture(text, expectedSha256) {
  if (typeof expectedSha256 !== 'string' || /^[a-f0-9]{64}$/u.exec(expectedSha256)?.[0] !== expectedSha256) refuse();
  const selected = fields(parse(text, RPC_FIXTURE_MAX_BYTES), ['version', 'buyerPort', 'providerPort', 'originalTransactionHash', 'transcript']);
  const { originalTransactionHash } = selected;
  if (selected.version !== 1 || typeof originalTransactionHash !== 'string'
      || /^[a-f0-9]{64}$/u.exec(originalTransactionHash)?.[0] !== originalTransactionHash || canonicalJson(selected) !== text
      || sha256Hex(text) !== expectedSha256) refuse();
  const buyerPort = port(selected.buyerPort), providerPort = port(selected.providerPort);
  if (buyerPort === providerPort) refuse();
  const names = Object.keys(ROUTES), transcript = fields(selected.transcript, names);
  const routes = new Map();
  for (const name of names) {
    const { maximum, methods } = ROUTES[name], records = transcript[name];
    if (!Array.isArray(records) || records.length > maximum) refuse();
    let publications = 0;
    const steps = records.map(entry => {
      fields(entry, Object.hasOwn(entry ?? {}, 'result') ? ['method', 'params', 'result'] : ['method', 'params', 'error']);
      if (!methods.includes(entry.method) || !Array.isArray(entry.params)) refuse();
      if (entry.method === 'ledger.publishRawTransaction' && (++publications > 1 || entry.result !== null
          || entry.params.length !== 1 || entry.params[0]?.hash !== originalTransactionHash)) refuse();
      if (entry.method === 'ledger.getAccountBlockByHash' && (entry.params.length !== 1
          || entry.params[0] !== originalTransactionHash
          || entry.result !== null && entry.result?.hash !== originalTransactionHash)) refuse();
      return { method: entry.method, params: canonicalJson(entry.params), response: response(entry, name === '/') };
    });
    routes.set(name, { steps, position: 0 });
  }
  if ([...routes.values()].every(route => route.steps.length === 0)) refuse();
  let refused = false;

  function reply(route, requestText) {
    if (refused) refuse();
    try {
      const routeState = routes.get(route), step = routeState?.steps[routeState.position];
      if (!step) refuse();
      const request = parse(requestText, RPC_REQUEST_MAX_BYTES);
      fields(request, Object.hasOwn(request ?? {}, 'params') ? ['jsonrpc', 'id', 'method', 'params'] : ['jsonrpc', 'id', 'method']);
      const id = request.id;
      const validId = Number.isSafeInteger(id) && id >= 0
        || typeof id === 'string' && /^[A-Za-z0-9._:-]{1,128}$/u.exec(id)?.[0] === id;
      const params = Object.hasOwn(request, 'params') ? request.params : [];
      if (request.jsonrpc !== '2.0' || !validId || request.method !== step.method
          || !Array.isArray(params) || canonicalJson(params) !== step.params) refuse();
      routeState.position++;
      return '{"jsonrpc":"2.0","id":' + JSON.stringify(id) + ',' + step.response + '}';
    } catch {
      refused = true;
      refuse();
    }
  }

  function inspect() {
    const counts = Object.fromEntries([...routes].map(([name, { position, steps }]) =>
      [name, { matched: position, expected: steps.length }]));
    return { fixtureSha256: expectedSha256, counts,
      complete: !refused && Object.values(counts).every(({ matched, expected }) => matched === expected), refused };
  }
  return Object.freeze({ buyerPort, providerPort, originalTransactionHash, reply, inspect });
}

// The process owner observes only these frames. Consuming the last request
// is insufficient while either transport still has a reply in flight.
export function createApiCreditLinuxRpcSession(fixture, emit, abort) {
  let state = 'STARTING', pending = 0;
  function fail() {
    if (state === 'UNKNOWN') return;
    state = 'UNKNOWN';
    abort();
  }
  function ready() {
    if (state !== 'STARTING') refuse();
    state = 'READY';
    emit(canonicalJson({ status: 'LOOPBACK_RPC_READY', fixtureSha256: fixture.inspect().fixtureSha256 }) + '\n');
  }
  function respond(route, text, send) {
    try {
      if (state !== 'READY') refuse();
      const reply = fixture.reply(route, text);
      pending++;
      let answered = false;
      send(reply, error => {
        if (answered || error) return fail();
        answered = true;
        pending--;
        if (state !== 'READY' || pending !== 0) return;
        const result = fixture.inspect();
        if (!result.complete) return;
        state = 'MATCHED';
        emit(canonicalJson({ status: 'LOOPBACK_RPC_FUNDING_MATCHED', ...result, pendingReplies: 0 }) + '\n');
      });
    } catch { fail(); }
  }
  function close() {
    state = state === 'MATCHED' && pending === 0 ? 'CLOSED' : 'UNKNOWN';
  }
  function terminal(failed) {
    const result = fixture.inspect();
    const complete = state === 'CLOSED' && !failed && result.complete;
    return { ...result, complete, status: complete ? 'LOOPBACK_RPC_TRANSCRIPT_MATCHED' : 'LOOPBACK_RPC_UNKNOWN' };
  }
  return Object.freeze({ ready, respond, close, terminal });
}

const BUYER_ROUTES = ['/rpc/first', '/rpc/second', '/rpc/account'];

async function observeBuyerReads(fixture, funding, preparation) {
  const captured = captureZenonDynamicPlasmaFundingPostPreparationInput(preparation,
    funding.fundingTransportOptions.resourceUrl);
  const source = captured.plannerContext.readInput;
  if (source.payerAddress !== funding.expectedAddress) refuse();
  const readInput = {
    nonDpReadInputVersion: 1, phase: 'UNSIGNED',
    paymentRequired: source.paymentRequired, accepted: source.accepted, payerAddress: source.payerAddress,
    compiledSporkIds: source.compiledSporkIds, policy: source.policy,
    runtimeContextDigest: source.runtimeContextDigest, publicKey: funding.expectedPublicKey,
  };
  const [first, second, account] = BUYER_ROUTES.map(route => async body => fixture.reply(route, body));
  const reader = createNonDpObservedOriginalReadAdapter(Object.freeze({
    transports: Object.freeze([first, second].map(exchange => createDynamicPlasmaJsonRpcReadTransport({ exchange }))),
    accountExchange: Object.freeze(account),
    requireCurrent() {},
  }));
  const plan = await reader.quote(readInput);
  const { accountBlock } = await reader.assemble(readInput, plan);
  if (accountBlock.hash !== fixture.originalTransactionHash) refuse();
  await reader.validateUnsigned(readInput, plan, accountBlock);
  await reader.readOriginalAfterSigning(readInput, plan, accountBlock);
  await reader.readOriginalBeforeCustody(readInput, plan, accountBlock);
  const { counts, refused } = fixture.inspect();
  if (refused || BUYER_ROUTES.some(route => counts[route].matched !== counts[route].expected)) refuse();
  return reader.inspect().cycles;
}

// These scalar values are from the package bytes selected by the provider
// catalog. The preflight uses them without loading an SDK or opening a client.
const SDK_READINESS_VALUES = Object.freeze({
  SyncState: Object.freeze({ SyncDone: 2 }),
  ZNN_ZTS: 'zts1znnxxxxxxxxxxxxx9z4ulx',
  QSR_ZTS: 'zts1qsrxxxxxxxxxxxxxmrhjll',
});

function originalFundingPayload(commands) {
  const { originalPayment } = commands[3].input;
  const checkpoint = restoreOriginalPaymentCheckpoint(originalPayment.serializedCheckpoint, commands[1].input.expectedPins);
  const payload = decodeB64Json(checkpoint.originalBytes.paymentPayload, { maxEncodedBytes: 5464, maxDecodedBytes: 4096 });
  return { checkpoint, payload };
}

// Synthetic lookup history only. Retain the exact checkpoint transaction
// and select the confirmation independently of the publication response.
function plannedConfirmation(input, capacity) {
  const { beforeConfirmation, basePlasma, confirmationDetail } = fields(input,
    ['beforeConfirmation', 'basePlasma', 'confirmationDetail']);
  if (!Array.isArray(beforeConfirmation) || beforeConfirmation.length + 1 > capacity
      || beforeConfirmation.some(state => state !== 'MISSING' && state !== 'PENDING')
      || !Number.isSafeInteger(basePlasma) || basePlasma < 0) refuse();
  fields(confirmationDetail, ['numConfirmations', 'momentumHeight', 'momentumHash', 'momentumTimestamp']);
  if (typeof confirmationDetail.momentumHash !== 'string') refuse();
  return normalizeConfirmationDetail(confirmationDetail);
}

function plannedPolls(input, block, capacity) {
  const detail = plannedConfirmation(input, capacity);
  validateAccountBlockJson(block);
  const pending = { ...block, basePlasma: input.basePlasma, descendantBlocks: [], confirmationDetail: null };
  const polls = input.beforeConfirmation.map(state => state === 'MISSING' ? null : pending);
  polls.push({ ...pending, confirmationDetail: detail });
  return polls;
}

function row(method, params, result) {
  return { method, params, result };
}

// Stop before subscription and publication. This part of the transcript
// depends only on the unsigned identity and the independent observations.
function providerReadPlan(input, block, payerAddress, planned) {
  const native = [SDK_READINESS_VALUES.ZNN_ZTS, SDK_READINESS_VALUES.QSR_ZTS].includes(block.tokenStandard);
  const host = fields(input.provider, ['networkInfo', 'syncInfo', 'heightTwo', 'accountInfo', 'unconfirmed',
    planned ? 'pollPlan' : 'polls',
    ...(native ? [] : ['token'])]);
  if (host.unconfirmed?.count !== 0 || !Array.isArray(host.unconfirmed.list) || host.unconfirmed.list.length !== 0
      || host.unconfirmed.more !== false) refuse();

  const momentum = row('ledger.getFrontierMomentum', [], input.frontierMomentum);
  const heightTwo = result => row('ledger.getMomentumsByHeight', [2, 1], result);
  const account = result => row('ledger.getAccountInfoByAddress', [payerAddress], result);
  const frontier = row('ledger.getFrontierAccountBlock', [payerAddress], input.frontierAccountBlock);
  const ready = [row('stats.networkInfo', [], host.networkInfo), row('stats.syncInfo', [], host.syncInfo),
    momentum, heightTwo(host.heightTwo)];
  if (!native) ready.push(row('embedded.token.getByZts', [block.tokenStandard], host.token));
  const page = row('ledger.getUnconfirmedBlocksByAddress', [payerAddress, 0, 50], host.unconfirmed);
  const checkFrontier = [frontier, page, page];
  const lookup = result => row('ledger.getAccountBlockByHash', [block.hash], result);
  // These are expected requests and synthetic replies, never RPC calls.
  // Both pre-publication lookups must miss in this clean scenario.
  const reads = [...ready, ...checkFrontier, ...ready,
    lookup(null), account(host.accountInfo), lookup(null), ...checkFrontier];
  return { reads, momentum, heightTwo, account, frontier, lookup };
}

// Preparation only. A stable cycle shares two frontiers, but the two
// height-2 observations and the account replies remain independent.
function cycleFromObservations(input, buyer, provider, commands, inclusion) {
  fields(input, ['version', 'originalTransactionHash', 'frontierMomentum', 'frontierAccountBlock', 'buyer', 'provider']);
  const { originalTransactionHash, provider: host } = input;
  const { payload } = originalFundingPayload(commands);
  const block = payload.payload.transaction;
  if (originalTransactionHash !== block.hash || originalTransactionHash !== inclusion.transactionHash) refuse();
  const { phase, paymentRequired, accepted, payerAddress, compiledSporkIds } = commands[0].input.plannerContext.readInput;
  const { quoteRequest } = createZenonUserSendObservationInput({
    observationIntentVersion: 1, phase, paymentRequired, accepted, payerAddress, compiledSporkIds,
  });
  const observed = fields(input.buyer, ['heightTwo', 'sporks', 'plasma', 'accountInfo']);
  const planned = input.version === 3;
  const { reads, momentum, heightTwo, account, frontier, lookup } = providerReadPlan(input, block, payerAddress, planned);
  const buyerCycle = [momentum, heightTwo(observed.heightTwo),
    row('embedded.spork.getAll', [0, 128], observed.sporks),
    row('embedded.plasma.getRequiredPoWForAccountBlock', [quoteRequest], observed.plasma), momentum];
  const beforePolls = [...reads,
    { method: 'ledger.subscribe', params: ['accountBlocksByAddress', payerAddress], error: 'METHOD_UNAVAILABLE' },
    row('ledger.publishRawTransaction', [block], null)];
  const capacity = ROUTES['/'].maximum - beforePolls.length;
  const polls = planned ? plannedPolls(host.pollPlan, block, capacity) : host.polls;
  if (!Array.isArray(polls) || !polls.length || polls.length > capacity) refuse();
  return {
    version: 1, buyerPort: buyer.loopbackRead.port, providerPort: Number(new URL(provider.chain.rpcUrl).port),
    originalTransactionHash,
    transcript: {
      '/rpc/first': buyerCycle, '/rpc/second': buyerCycle,
      '/rpc/account': [frontier, account(observed.accountInfo), frontier],
      '/': [...beforePolls, ...polls.map(lookup)],
    },
  };
}

// Only the preparation input has compact formats. The loopback server
// and the final preflight continue to receive a complete v1 transcript.
export function captureLinuxRpcCycle({ rpcCycle, buyer, provider, commands, inclusion }) {
  let cycle = parse(rpcCycle, RPC_FIXTURE_MAX_BYTES);
  let text = rpcCycle;
  if (cycle?.version === 2 || cycle?.version === 3) {
    if (Buffer.byteLength(text) > 1024 * 1024 || canonicalJson(cycle) !== text) refuse();
    cycle = cycleFromObservations(cycle, buyer, provider, commands, inclusion);
    text = canonicalJson(cycle);
  }
  createApiCreditLinuxRpcFixture(text, sha256Hex(text));
  return { cycle, bytes: Buffer.byteLength(text) };
}

function requireProviderBalance(account, original) {
  const entry = account?.balanceInfoMap?.[original.tokenStandard];
  const token = entry?.token;
  if (account?.address !== original.address || account.accountHeight !== original.height - 1
      || account.accountHeight <= 0 || token?.tokenStandard !== original.tokenStandard
      || typeof token.owner !== 'string' || !/^z1[0-9a-z]{38}$/u.test(token.owner)) refuse();
  for (const amount of [entry.balance, token.totalSupply, token.maxSupply]) {
    if ((typeof amount !== 'string' && !Number.isSafeInteger(amount))
        || !/^(?:0|[1-9][0-9]{0,77})$/u.test(String(amount))) refuse();
  }
  if (BigInt(entry.balance) < BigInt(original.amount)) refuse();
}

async function observeBeforePublication(fixture, { chainProfile, operatorTrustedChainPolicy }, original) {
  let id = 0;
  function exchange(method, params) {
    return JSON.parse(fixture.reply('/', canonicalJson({ jsonrpc: '2.0', id: ++id, method, params })));
  }
  function read(method, params = []) {
    const response = exchange(method, params);
    if (!Object.hasOwn(response, 'result')) refuse();
    return response.result;
  }
  const zenon = {
    stats: {
      networkInfo: () => read('stats.networkInfo'),
      syncInfo: () => read('stats.syncInfo'),
    },
    ledger: {
      getFrontierMomentum() {
        // The real policy expects either the SDK instance or its closed plain
        // projection. Preserve only the observed fields used by that policy.
        const { chainIdentifier, hash, height } = read('ledger.getFrontierMomentum');
        return { chainIdentifier, hash, height };
      },
      getMomentumsByHeight(height, count) {
        const raw = read('ledger.getMomentumsByHeight', [height, count]);
        if (!Array.isArray(raw?.list) || raw.list.length !== 1) refuse();
        const { chainIdentifier, hash, height: observedHeight, previousHash, version } = raw.list[0];
        return { count: raw.count, list: [{ chainIdentifier, hash, height: observedHeight, previousHash, version }] };
      },
      getUnconfirmedBlocksByAddress: (address, page, limit) => read('ledger.getUnconfirmedBlocksByAddress', [address, page, limit]),
    },
    embedded: { token: { getByZts: asset => read('embedded.token.getByZts', [asset]) } },
  };
  async function readiness() {
    await assertZenonNodeReady(zenon, SDK_READINESS_VALUES, undefined, chainProfile, { operatorTrustedChainPolicy });
    await assertAssetExists(zenon, SDK_READINESS_VALUES, original.tokenStandard);
  }
  async function frontier() {
    const block = read('ledger.getFrontierAccountBlock', [original.address]);
    const matches = block === null
      ? original.height === 1 && original.previousHash === '0'.repeat(64)
      : Number.isSafeInteger(block.height) && block.height >= 1
        && block.height + 1 === original.height && block.hash === original.previousHash;
    if (!matches) refuse();
    await assertNoConflictingUnconfirmedBlocks({
      ledger: zenon.ledger, address: original.address, transactionHash: original.hash,
    });
  }
  let lookupCalls = 0;
  function lookup() {
    lookupCalls++;
    return read('ledger.getAccountBlockByHash', [original.hash]);
  }

  // Fresh verification checks frontier and unconfirmed blocks. The separate
  // settlement session repeats chain readiness before inspecting this hash.
  await readiness();
  await frontier();
  await readiness();
  if (lookup() !== null) refuse();
  const account = read('ledger.getAccountInfoByAddress', [original.address]);
  if (lookup() !== null) refuse();
  requireProviderBalance(account, original);
  await frontier();
  return { read, exchange, lookup, get lookupCalls() { return lookupCalls; } };
}

function requireConfirmation(confirmation, accepted, inclusion) {
  if (confirmation.numConfirmations < effectiveMinimumMomentumConfirmations(accepted)
      || confirmation.momentumHeight !== inclusion.momentumHeight || confirmation.momentumHash !== inclusion.momentumHash) refuse();
}

// The clean transcript refuses the subscription and never sends notifications.
// waitForMomentumInclusion asks for one second after each unconfirmed poll.
// Reserve those full waits plus room for the final lookup and HTTP reply.
function requirePollBudget(waits, accepted, budget) {
  const limits = fields(budget, ['fundingDeadlineMs', 'requestDeadlineMs', 'requestResponseDeadlineMs', 'idleSocketDeadlineMs']);
  const delayMs = waits * 1000;
  if (!Number.isSafeInteger(accepted.maxTimeoutSeconds) || accepted.maxTimeoutSeconds <= waits
      || Object.values(limits).some(ms => !Number.isSafeInteger(ms) || ms <= delayMs)) {
    throw new TypeError('FIXTURE_PROVIDER_POLL_BUDGET');
  }
}

// Preparation only. Consume the exact provider read prefix in memory.
// No payment checkpoint, block response or publication row exists yet.
export async function checkUnsignedProviderObservations(text) {
  const input = fields(parse(text, RPC_FIXTURE_MAX_BYTES), ['block', 'accepted', 'inclusion', 'chain', 'pollBudget',
    'buyerPort', 'providerPort', 'frontierMomentum', 'frontierAccountBlock', 'provider']);
  const { block, accepted, chain, inclusion, buyerPort, providerPort } = input;
  if (canonicalJson(input) !== text || block.signature !== '' || block.hash !== inclusion.transactionHash
      || block.tokenStandard !== accepted.asset || block.amount !== accepted.amount) refuse();
  const connection = captureIssuedProviderChainSelection(chain, accepted);
  if (connection.boundRpcUrl !== undefined
      || connection.environment.ZENON_RPC_URL !== `ws://127.0.0.1:${port(providerPort)}/`) refuse();
  const { reads } = providerReadPlan(input, block, block.address, true);
  // Leave room for the subscription refusal, publication and all lookups.
  const confirmation = plannedConfirmation(input.provider.pollPlan, ROUTES['/'].maximum - reads.length - 2);
  requireConfirmation(confirmation, accepted, inclusion);
  requirePollBudget(input.provider.pollPlan.beforeConfirmation.length, accepted, input.pollBudget);
  const prefix = canonicalJson({ version: 1, buyerPort, providerPort, originalTransactionHash: block.hash,
    transcript: { '/rpc/first': [], '/rpc/second': [], '/rpc/account': [], '/': reads } });
  const fixture = createApiCreditLinuxRpcFixture(prefix, sha256Hex(prefix));
  await observeBeforePublication(fixture, connection, block);
  if (fixture.inspect().counts['/'].matched !== reads.length) refuse();
}

async function observeProviderReads(fixture, connection, { payload, accepted }, inclusion) {
  const original = payload.transaction;
  validateAccountBlockJson(original);
  const signedText = canonicalJson(original);
  const session = await observeBeforePublication(fixture, connection, original);
  function lookupOriginal() {
    const block = session.lookup();
    if (block !== null && canonicalJson(Object.fromEntries(Object.keys(original).map(name => [name, block[name]]))) !== signedText) {
      refuse();
    }
    return block;
  }

  // This clean fixture selects the SDK's polling fallback with one declared
  // ordinary subscription refusal. It requires no server notifications.
  const subscription = session.exchange('ledger.subscribe', ['accountBlocksByAddress', original.address]);
  if (subscription.error?.code !== -32601) refuse();
  if (session.read('ledger.publishRawTransaction', [original]) !== null) refuse();
  let waits = 0;
  let observed = lookupOriginal();
  while (observed?.confirmationDetail == null) {
    waits++;
    observed = lookupOriginal();
  }
  const confirmation = normalizeConfirmationDetail(observed.confirmationDetail);
  requireConfirmation(confirmation, accepted, inclusion);
  const provider = fixture.inspect().counts['/'];
  if (provider.matched !== provider.expected) refuse();
  return { lookupCalls: session.lookupCalls, waits, confirmation };
}

// Validate the independently reviewed clean transcript before either application
// process starts. The buyer uses its normal read codecs with memory exchanges.
// Provider reads must follow the clean sequence and match the retained payment and inclusion.
export async function checkCleanFundingRpcSelection(text, buyer, provider, commands, inclusion) {
  const fixture = createApiCreditLinuxRpcFixture(text, sha256Hex(text));
  const runPort = provider.transport.bind.port;
  const providerRpc = new URL(provider.chain.rpcUrl);
  const { checkpoint, payload } = originalFundingPayload(commands);
  const original = payload.payload.transaction;
  const providerConnection = captureIssuedProviderChainSelection(provider.chain, payload.accepted);
  const { fundingOptions } = buyer.configuration;
  if (buyer.loopbackRead?.profile !== 'LOOPBACK_QUALIFICATION_V1'
      || buyer.loopbackRead.port !== fixture.buyerPort
      || providerRpc.href !== `ws://127.0.0.1:${fixture.providerPort}/`
      || providerConnection.boundRpcUrl !== undefined || providerConnection.environment.ZENON_RPC_URL !== providerRpc.href
      || runPort === fixture.buyerPort || runPort === fixture.providerPort
      || original.hash !== fixture.originalTransactionHash || original.publicKey !== fundingOptions.expectedPublicKey
      || inclusion.transactionHash !== original.hash) refuse();
  const { lookupCalls: providerLookupCalls, confirmation, waits } =
    await observeProviderReads(fixture, providerConnection, payload, inclusion);
  const { requestResponseDeadlineMs, idleSocketDeadlineMs } = provider.transport.limits;
  requirePollBudget(waits, payload.accepted, {
    fundingDeadlineMs: fundingOptions.deadlineMs,
    requestDeadlineMs: fundingOptions.fundingTransportOptions.requestDeadlineMs,
    requestResponseDeadlineMs, idleSocketDeadlineMs,
  });
  // The final included record is larger than either earlier state. Use
  // the retained payment and the exact confirmation from the last lookup.
  const challenge = decodeB64Json(checkpoint.originalBytes.paymentRequirements, { maxEncodedBytes: 5464, maxDecodedBytes: 4096 });
  const binding = captureOriginalSelectedFundingJournalBinding(payload, payload.accepted, challenge);
  const minimumProviderJournalBytes = measureFirstIncludedSettlementJournalBytes(binding.original, confirmation);
  const limit = provider.journal.maxFileBytes;
  if (!Number.isSafeInteger(limit) || limit < minimumProviderJournalBytes) {
    throw new TypeError('FIXTURE_PROVIDER_JOURNAL_CAPACITY');
  }
  const buyerReadCycles = await observeBuyerReads(fixture, fundingOptions, commands[0].input);
  const { fixtureSha256, counts } = fixture.inspect();
  return { status: 'RPC_SELECTION_MATCHED', rpcFixturePin: { bytes: Buffer.byteLength(text), sha256: fixtureSha256 },
    buyerReadCycles, providerReadinessSessions: 2, providerLookupCalls, providerConfirmedLookups: 1, minimumProviderJournalBytes,
    expectedRpcCalls: Object.fromEntries(
      Object.entries(counts).map(([route, count]) => [route, count.expected]),
    ) };
}
