// Closed transcript for the synthetic Linux RPC fixture. This module has no
// listener, SDK, key, signature, funding or chain operation.
import { Buffer } from 'node:buffer';
import { canonicalJson, sha256Hex } from '../src/canonical.js';
import { restoreOriginalPaymentCheckpoint } from '../src/service-credit-pilot-original-payment-checkpoint.js';
import { decodeB64Json, effectiveMinimumMomentumConfirmations } from '../src/x402-wire.js';
import { normalizeConfirmationDetail } from '../src/zenon-payment.js';
import { createDynamicPlasmaJsonRpcReadTransport } from '../src/zenon/dynamic-plasma-json-rpc-read-transport.js';
import { captureZenonDynamicPlasmaFundingPostPreparationInput } from '../src/zenon/dynamic-plasma-funding-post-preparation-input.js';
import { createNonDpObservedOriginalReadAdapter } from '../src/zenon/non-dp-observed-user-send-read-adapter.js';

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
    ...MOMENTUM, ...ACCOUNT, 'stats.networkInfo', 'stats.syncInfo',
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

function matchProviderOriginal(rows, original, minimumConfirmations, inclusion) {
  const selected = canonicalJson(original);
  const publication = rows.findIndex(row => row.method === 'ledger.publishRawTransaction');
  if (publication === -1 || canonicalJson(rows[publication].params[0]) !== selected) refuse();
  let absentBeforePublication = false;
  let confirmedLookups = 0;
  for (const [index, step] of rows.entries()) {
    if (step.method !== 'ledger.getAccountBlockByHash') continue;
    if (index < publication) {
      if (step.result !== null) refuse();
      absentBeforePublication = true;
      continue;
    }
    if (step.result === null) continue;
    const projected = Object.fromEntries(Object.keys(original).map(name => [name, step.result[name]]));
    if (canonicalJson(projected) !== selected) refuse();
    if (step.result.confirmationDetail == null) continue;
    const observed = normalizeConfirmationDetail(step.result.confirmationDetail);
    if (observed.momentumHeight !== inclusion.momentumHeight || observed.momentumHash !== inclusion.momentumHash) refuse();
    if (observed.numConfirmations >= minimumConfirmations) confirmedLookups++;
  }
  if (!absentBeforePublication || confirmedLookups === 0) refuse();
  return confirmedLookups;
}

// Validate the independently reviewed clean transcript before either application
// process starts. The buyer uses its normal read codecs with memory exchanges.
// Provider rows are compared to the retained payment and observer inclusion.
export async function checkCleanFundingRpcSelection(text, buyer, provider, commands, inclusion) {
  const fixture = createApiCreditLinuxRpcFixture(text, sha256Hex(text));
  const runPort = provider.transport.bind.port;
  const providerRpc = new URL(provider.chain.rpcUrl);
  const { originalPayment } = commands[3].input;
  const checkpoint = restoreOriginalPaymentCheckpoint(originalPayment.serializedCheckpoint, commands[1].input.expectedPins);
  const payload = decodeB64Json(checkpoint.originalBytes.paymentPayload, { maxEncodedBytes: 5464, maxDecodedBytes: 4096 });
  const original = payload.payload.transaction;
  const { fundingOptions } = buyer.configuration;
  if (buyer.loopbackRead?.profile !== 'LOOPBACK_QUALIFICATION_V1'
      || buyer.loopbackRead.port !== fixture.buyerPort
      || providerRpc.href !== `ws://127.0.0.1:${fixture.providerPort}/`
      || runPort === fixture.buyerPort || runPort === fixture.providerPort
      || original.hash !== fixture.originalTransactionHash || original.publicKey !== fundingOptions.expectedPublicKey
      || inclusion.transactionHash !== original.hash) refuse();
  const rows = JSON.parse(text).transcript['/'];
  const providerConfirmedLookups = matchProviderOriginal(rows, original,
    effectiveMinimumMomentumConfirmations(payload.accepted), inclusion);
  const buyerReadCycles = await observeBuyerReads(fixture, fundingOptions, commands[0].input);
  const { fixtureSha256, counts } = fixture.inspect();
  return { status: 'RPC_SELECTION_MATCHED', rpcFixturePin: { bytes: Buffer.byteLength(text), sha256: fixtureSha256 },
    buyerReadCycles, providerConfirmedLookups, expectedRpcCalls: Object.fromEntries(
      Object.entries(counts).map(([route, count]) => [route, count.expected]),
    ) };
}
