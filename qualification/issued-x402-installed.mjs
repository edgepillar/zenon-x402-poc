// Entry for the separate, inactive installed-package job. The offline
// selection never imports this file. Requests are DATA, with no TLS socket.
import assert from 'node:assert/strict';
import { fundingRequest, issuedCase, wrongRoutes } from './issued-x402-interop.mjs';
import { decodeB64Json, encodeB64Json } from '../src/x402-wire.js';

assert.equal(process.env.X402_INTEROP, 'issued-post-synthetic');
assert.equal(process.versions.node, '24.19.0');
assert.equal(process.platform, 'linux');
assert.equal(process.permission.has('child'), false);
assert.equal(process.permission.has('fs.write'), false);

let fetchCalls = 0;
globalThis.fetch = () => { fetchCalls++; throw new Error('Unexpected fetch'); };

const { createOfficialSelectedPaymentClient } = await import('../src/x402-official-selected-payment-client.js');
const { createOfficialIssuedFundingPostSelectedSettlementServer } =
  await import('../src/x402-official-selected-settlement-server.js');
const { PaymentRequiredV2Schema } = await import('@x402/core/schemas');
const { decodePaymentResponseHeader, decodePaymentSignatureHeader } = await import('@x402/core/http');

async function run(success, changeContext) {
  const f = issuedCase(success, challenge => PaymentRequiredV2Schema.parse(challenge));
  const client = createOfficialSelectedPaymentClient(f.client);
  const server = await createOfficialIssuedFundingPostSelectedSettlementServer({
    ...f.callbacks, issuedFrame: f.issuedFrame, resourceUrl: f.resourceUrl,
  });
  // Issuance precedes the paid POST. An extra unpaid SDK request would spend
  // the only server context before the actual payment is presented.
  const challenge = client.decodePaymentRequiredHeader(f.issuedFrame.paymentRequiredHeader);
  const payload = await client.createPaymentPayload(challenge);
  const header = client.encodePaymentSignatureHeader(payload);
  assert.deepEqual(decodePaymentSignatureHeader(header), decodeB64Json(header));
  const request = fundingRequest(header);

  if (changeContext) {
    const before = server.getSnapshot();
    const changed = decodeB64Json(header);
    changed.resource.tags[2] = '3'.repeat(32);
    for (const invalid of [...wrongRoutes(header), fundingRequest(encodeB64Json(changed))]) {
      await assert.rejects(server.processHttpRequest(invalid), { code: 'x402_official_selected_server_input_rejected' });
      assert.deepEqual(server.getSnapshot(), before);
      assert.deepEqual(f.calls, ['create']);
    }
  }

  const paid = await server.processHttpRequest(request);
  assert.equal(paid.type, 'payment-error');
  assert.equal(paid.response.status, 402);
  assert.deepEqual(decodePaymentResponseHeader(paid.response.headers['PAYMENT-RESPONSE']), f.initial);
  assert.equal(server.getSnapshot().issuedResource.resourceFormed, true);
  await assert.rejects(server.processHttpRequest(request), { code: 'x402_official_selected_server_request_budget_exhausted' });
  await f.checkContinuation(paid.pending);
  const state = server.getSnapshot();
  assert.equal(state.requestCalls, 1);
  assert.equal(state.bridge.schemaCalls, 1);
  assert.equal(state.bridge.positiveSettlementResponses, Number(success));
  assert.equal(client.getSnapshot().created, 1);
  assert.equal(client.getSnapshot().retainedInputs, 0);
  assert.equal(fetchCalls, 0);
}

await run(true, false);
await run(false, false);
await run(true, true);
console.log('ISSUED_X402_INTEROP_PASS pending-success pending-exhausted changed-context');
