// Exercise the real application bridges with declared callback inputs only.
// These tests have no installed SDK, HTTP server, funding intake or transport.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { fundingRequest, issuedCase, wrongRoutes, issuedBuyerLine, checkIssuedProviderLine }
  from '../qualification/issued-x402-interop.mjs';
import { createSelectedPaymentClientBridge } from '../src/x402-selected-payment-client-bridge.js';
import { createSelectedSettlementServerBridgeForOfficialX402Core223 } from '../src/x402-selected-settlement-server-bridge.js';
import { createIssuedFundingPostSdkResourceBinding } from '../src/x402-issued-funding-post-sdk-resource.js';
import { captureOfficialFundingPostHttpsRequest, captureOfficialFundingPostHttpsRoute }
  from '../src/x402-official-funding-post-https-request-binding.js';
import { decodeB64Json, encodeB64Json, validatePaymentRequired } from '../src/x402-wire.js';

// Load just the two local adapters with a declared core callback sequence.
// Keep the mapping confined to their two direct requests. No package lookup.
async function offlineAdapters() {
  const buyer = new URL('../src/x402-official-selected-payment-client.js', import.meta.url).href;
  const provider = new URL('../src/x402-official-selected-settlement-server.js', import.meta.url).href;
  const fixture = new URL('../qualification/issued-x402-core.fixture.mjs', import.meta.url).href;
  const requests = new Map([[buyer, '@x402/core/client'], [provider, '@x402/core/server']]);
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name.startsWith('node:') || name.startsWith('./') || name.startsWith('../')
          || name === buyer || name === provider) return next(name, context);
      assert.equal(requests.get(context.parentURL), name);
      requests.delete(context.parentURL);
      return { url: fixture, shortCircuit: true };
    },
  });
  try {
    const client = await import(buyer);
    const server = await import(provider);
    assert.equal(requests.size, 0);
    return { client: client.createOfficialSelectedPaymentClient,
      server: server.createOfficialIssuedFundingPostSelectedSettlementServer };
  } finally {
    hooks.deregister();
  }
}

test('separate application adapters exchange one declared issued header and settle the original only once', async () => {
  const { client, server } = await offlineAdapters();
  const line = await issuedBuyerLine(client);
  assert.match(line, /^[a-zA-Z0-9+/]+={0,2}\n$/);
  assert.equal(decodeB64Json(line.slice(0, -1)).payload.transaction.signature, 'DECLARED_ONLY');
  await checkIssuedProviderLine(server, line);
});

test('only the complete declared frame may reach the provider factory', async () => {
  const { header } = await declaredHeader(true);
  const different = decodeB64Json(header);
  different.resource.tags[2] = '3'.repeat(32);
  const extra = Buffer.from(JSON.stringify(decodeB64Json(header)) + ' ').toString('base64');
  let opened = 0;
  for (const line of ['', header, header + '\r\n', header + '\n\n', header + '\n' + header + '\n',
    'a'.repeat(8193) + '\n', encodeB64Json(different) + '\n', extra + '\n']) {
    await assert.rejects(checkIssuedProviderLine(() => { opened++; }, line));
  }
  assert.equal(opened, 0);
});

test('the buyer cannot emit a different payload or an unconsumed context', async () => {
  for (const fault of ['transaction', 'retained', 'duplicate']) {
    await assert.rejects(issuedBuyerLine(options => ({
      decodePaymentRequiredHeader: decodeB64Json,
      async createPaymentPayload(challenge) {
        const make = () => options.localClient.createPaymentPayload(challenge, challenge.accepts[0]);
        if (fault === 'duplicate') make();
        const value = make();
        if (fault === 'transaction') value.payload.transaction.hash = 'c'.repeat(64);
        return value;
      },
      encodePaymentSignatureHeader: encodeB64Json,
      getSnapshot: () => ({ created: 1, retainedInputs: Number(fault === 'retained') }),
    })), { code: 'ERR_ASSERTION' });
  }
});

test('a different method, path or Host is refused by the issued funding route', () => {
  const { resourceUrl } = issuedCase(true, validatePaymentRequired);
  const route = captureOfficialFundingPostHttpsRoute(resourceUrl);
  const header = encodeB64Json({ declared: true });
  for (const invalid of wrongRoutes(header)) {
    assert.throws(() => captureOfficialFundingPostHttpsRequest(invalid, route),
      { code: 'x402_official_funding_post_https_request_binding_rejected' });
  }
  assert.equal(captureOfficialFundingPostHttpsRequest(fundingRequest(header), route).paymentSignature, header);
});

async function declaredHeader(success) {
  const f = issuedCase(success, validatePaymentRequired);
  const { adapter } = createSelectedPaymentClientBridge(f.client);
  const paymentRequired = decodeB64Json(f.issuedFrame.paymentRequiredHeader);
  const selected = paymentRequired.accepts[0];
  await adapter.schemeHooks.onBeforePaymentCreation({ paymentRequired, selectedRequirements: selected });
  const part = await adapter.createPaymentPayload(2, selected);
  const header = encodeB64Json({ ...part, resource: paymentRequired.resource, accepted: selected });
  return { f, header };
}

async function pending(success) {
  const { f, header } = await declaredHeader(success);
  const route = captureOfficialFundingPostHttpsRoute(f.resourceUrl);
  const captured = captureOfficialFundingPostHttpsRequest(fundingRequest(header), route);
  const paymentPayload = decodeB64Json(captured.paymentSignature);

  const binding = createIssuedFundingPostSdkResourceBinding(f.issuedFrame, f.resourceUrl);
  const { resource, requirement } = binding.selection();
  const bridge = createSelectedSettlementServerBridgeForOfficialX402Core223({
    ...f.callbacks, requirement,
  });
  const requirements = [structuredClone(requirement)];
  const resourceInfo = { ...resource, description: '', mimeType: '' };
  const request = { adapter: {}, method: captured.method, path: captured.requestTarget, paymentHeader: header };
  const transportContext = { request };
  // The SDK supplies an unsigned response with two extra empty fields.
  await bridge.schemeServer.enrichPaymentRequiredResponse(binding.capture({
    requirements, resourceInfo, transportContext, paymentPayload: undefined, error: undefined,
    paymentRequiredResponse: { x402Version: 2, error: undefined, resource: resourceInfo, accepts: requirements },
  }));
  const { settle } = bridge.facilitatorClient;
  assert.deepEqual(await settle(paymentPayload, requirements[0]), f.initial);
  const owner = bridge.createPendingContinuation({
    paymentPayload, requirements: requirements[0], transportContext,
    async processSettlement(payload, view, extensions, transport, response, settlement, phase) {
      assert.equal(payload, paymentPayload);
      assert.equal(view, requirements[0]);
      assert.equal(transport, transportContext);
      assert.deepEqual([extensions, response, settlement, phase], [undefined, undefined, undefined, 'before-handler']);
      const result = await settle(payload, view);
      return { ...result, headers: { 'PAYMENT-RESPONSE': encodeB64Json(result) } };
    },
  });
  return { owner, request, header, ...f };
}

for (const success of [true, false]) {
  test('issued POST observes the original pending payment once with success=' + success, async () => {
    const f = await pending(success);
    await f.checkContinuation(f.owner);
  });
}

test('changed funding context refuses continuation before observing the original', async () => {
  const f = await pending(true);
  const changed = decodeB64Json(f.header);
  changed.resource.tags[2] = '3'.repeat(32);
  f.request.paymentHeader = encodeB64Json(changed);
  await assert.rejects(f.owner.resume(), { code: 'x402_selected_server_bridge_continuation_binding_changed' });
  assert.equal(f.owner.getSnapshot().sdkContinuationCalls, 0);
  f.request.paymentHeader = f.header;
  await f.checkContinuation(f.owner);
});
