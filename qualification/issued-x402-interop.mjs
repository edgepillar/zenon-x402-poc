// Shared by the offline bridge checks and the separate installed-package job.
// All identities and payload fields are declared test data. No key or signing.
import assert from 'node:assert/strict';
import { canonicalJson } from '../src/canonical.js';
import { MOCK_ZENON_CHAIN_PROFILE, MOCK_NETWORK, decodeB64Json, encodeB64Json,
  MAX_X402_HEADER_ENCODED_BYTES, validatePaymentRequired } from '../src/x402-wire.js';

const host = 'issued-interop.invalid';
const hash = 'a'.repeat(64);
const pending = { success: false, transaction: hash, network: MOCK_NETWORK,
  errorReason: 'settlement_pending', errorMessage: 'settlement_pending' };

export function fundingRequest(header) {
  return { method: 'POST', url: '/funding', httpVersion: '1.1', socket: { encrypted: true },
    rawHeaders: ['Host', host, 'Content-Length', '0', 'Payment-Signature', header] };
}

export function wrongRoutes(header) {
  const request = fundingRequest(header);
  return [
    { ...request, method: 'GET' }, { ...request, url: '/paid' },
    { ...request, rawHeaders: ['Host', 'other.invalid', 'Payment-Signature', header] },
  ];
}

export function issuedCase(success, checkSchema) {
  const requirement = { scheme: 'exact', network: MOCK_NETWORK, asset: 'zts1declaredasset',
    amount: '1', payTo: 'z1declaredrecipient', maxTimeoutSeconds: 60,
    extra: { paymentFlow: 'upfront', poc: true, settlement: 'account-block',
      zenonChain: MOCK_ZENON_CHAIN_PROFILE } };
  const resource = { url: 'https://' + host + '/funding',
    tags: ['x402-service-credit-funding-v1', '1'.repeat(32), '2'.repeat(32)] };
  const required = { x402Version: 2, resource, accepts: [requirement] };
  const paymentRequiredHeader = Buffer.from(canonicalJson(required)).toString('base64');
  const issuedFrame = { status: 402, paymentRequiredHeader, body: 'Payment Required' };
  const expected = { x402Version: 2, resource, accepted: requirement,
    payload: { transaction: { hash, signature: 'DECLARED_ONLY', nonce: '0000000000000000' },
      intentDigest: 'b'.repeat(64) } };
  const calls = [];
  function validateChallenge(challenge) {
    assert.deepEqual(challenge, required);
    checkSchema(challenge);
  }
  function record(role, [payload, selected, challenge]) {
    calls.push(role);
    assert.deepEqual(payload, expected);
    assert.deepEqual(selected, requirement);
    assert.deepEqual(challenge, required);
  }
  const client = { requirement, contextLimit: 1, validateChallenge,
    assetInfo: { asset: requirement.asset, decimals: 8, symbol: 'DECLARED' },
    localClient: { createPaymentPayload(challenge, selected) {
      calls.push('create');
      assert.deepEqual(challenge, required);
      assert.equal(selected, challenge.accepts[0]);
      return structuredClone(expected);
    } } };
  const initial = { ...pending };
  const final = success ? { success: true, payer: 'declared-payer', transaction: hash,
    network: MOCK_NETWORK } : initial;
  const callbacks = {
    validateChallenge, maxPendingReconciliations: 1, contextLimit: 1,
    localFacilitator: {
      verify(...args) {
        record('verify', args);
        return { isValid: true, payer: 'declared-payer' };
      },
      settle(...args) {
        record('settle', args);
        return { ...initial, publicationStatus: 'UNKNOWN' };
      },
    },
    reconcilePendingSettlement(...args) {
      record('observe', args);
      return { ...final, publicationStatus: success ? 'ACKNOWLEDGED' : 'UNKNOWN' };
    },
  };
  async function continuation(owner, prior) {
    try {
      assert.deepEqual(calls, [...prior, 'verify', 'settle']);
      assert.equal(owner.getSnapshot().phase, 'PENDING');
      const result = await owner.resume();
      assert.deepEqual(result.settlement, final);
      assert.deepEqual(decodeB64Json(result.headers['PAYMENT-RESPONSE']), final);
      await assert.rejects(owner.resume(), { code: 'x402_selected_server_bridge_stage_rejected' });
      const state = owner.getSnapshot();
      assert.equal(state.phase, success ? 'SUCCEEDED' : 'PENDING_EXHAUSTED');
      assert.equal(state.firstAuthorityConsumed, true);
      assert.equal(state.pendingReconciliations, 1);
      assert.equal(state.sdkContinuationCalls, 1);
      assert.equal(state.positiveReplies, Number(success));
      assert.equal(state.publication.uncertaintyRetained, true);
      assert.equal(state.referencesReleased, true);
      assert.equal(state.serviceDelivery, 'NOT_ESTABLISHED');
      assert.deepEqual(calls, [...prior, 'verify', 'settle', 'observe']);
    } finally {
      await owner.close();
    }
    assert.equal(owner.getSnapshot().closeOutcome, 'DETACHED');
  }
  // The split case has independent histories. Never manufacture a buyer event
  // in the provider process or accept arbitrary payloads from its input pipe.
  function checkedHeader(line) {
    assert.ok(typeof line === 'string' && line.endsWith('\n') && line.length <= MAX_X402_HEADER_ENCODED_BYTES + 1);
    const header = line.slice(0, -1);
    const parsed = decodeB64Json(header, { maxEncodedBytes: MAX_X402_HEADER_ENCODED_BYTES, maxDecodedBytes: 6144 });
    assert.deepEqual(parsed, expected);
    assert.equal(encodeB64Json(parsed), header);
    return header;
  }
  return { client, callbacks, issuedFrame, resourceUrl: resource.url, initial, calls, checkedHeader,
    checkContinuation: owner => continuation(owner, ['create']),
    checkProviderContinuation: owner => continuation(owner, []) };
}

// Only the one synthetic header crosses the pipe. Each side independently
// constructs the same issued challenge and checks the full decoded value.
export async function issuedBuyerLine(createClient) {
  const f = issuedCase(true, validatePaymentRequired);
  const client = createClient(f.client);
  const challenge = client.decodePaymentRequiredHeader(f.issuedFrame.paymentRequiredHeader);
  const payload = await client.createPaymentPayload(challenge);
  const header = client.encodePaymentSignatureHeader(payload);
  assert.equal(typeof header, 'string');
  f.checkedHeader(header + '\n');
  assert.deepEqual(f.calls, ['create']);
  const state = client.getSnapshot();
  assert.equal(state.created, 1);
  assert.equal(state.retainedInputs, 0);
  return header + '\n';
}

export async function checkIssuedProviderLine(createServer, line) {
  const f = issuedCase(true, validatePaymentRequired);
  const header = f.checkedHeader(line);
  const server = await createServer({ ...f.callbacks, issuedFrame: f.issuedFrame, resourceUrl: f.resourceUrl });
  const before = server.getSnapshot();
  const changed = decodeB64Json(header);
  changed.resource.tags[2] = '3'.repeat(32);
  await assert.rejects(server.processHttpRequest(fundingRequest(encodeB64Json(changed))),
    { code: 'x402_official_selected_server_input_rejected' });
  assert.deepEqual(server.getSnapshot(), before);
  assert.deepEqual(f.calls, []);

  const request = fundingRequest(header);
  const paid = await server.processHttpRequest(request);
  assert.equal(paid.type, 'payment-error');
  assert.equal(paid.response.status, 402);
  assert.deepEqual(decodeB64Json(paid.response.headers['PAYMENT-RESPONSE']), f.initial);
  await assert.rejects(server.processHttpRequest(request),
    { code: 'x402_official_selected_server_request_budget_exhausted' });
  await f.checkProviderContinuation(paid.pending);
  const state = server.getSnapshot();
  assert.equal(state.requestCalls, 1);
  assert.equal(state.issuedResource.resourceFormed, true);
  assert.equal(state.bridge.schemaCalls, 1);
  assert.equal(state.bridge.positiveSettlementResponses, 1);
  // One accepted continuation and the deliberate rejected second resume.
  // The owner above requires exactly one SDK continuation and observation.
  assert.equal(state.resumeAttempts, 2);
}
