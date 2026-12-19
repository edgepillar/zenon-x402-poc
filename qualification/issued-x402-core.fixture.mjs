// In-memory callback sequence for the two application adapters. The offline
// bridge test supplies these four classes in place of the installed package.
import assert from 'node:assert/strict';
import { decodeB64Json, encodeB64Json } from '../src/x402-wire.js';

export class x402Client {
  register(network, adapter) {
    this.adapter = adapter;
    this.network = network;
    return this;
  }
  setSpendControls(controls) {
    assert.equal(controls.allowedAssets[0].network, this.network);
    return this;
  }
}

export class x402HTTPClient {
  constructor(client) { this.client = client; }
  getPaymentRequiredResponse(read) { return decodeB64Json(read('PAYMENT-REQUIRED')); }
  async createPaymentPayload(paymentRequired) {
    const { adapter } = this.client;
    const selected = paymentRequired.accepts[0];
    await adapter.schemeHooks.onBeforePaymentCreation({ paymentRequired, selectedRequirements: selected });
    const part = await adapter.createPaymentPayload(2, selected);
    return { ...part, resource: paymentRequired.resource, accepted: selected };
  }
  encodePaymentSignatureHeader(value) { return { 'PAYMENT-SIGNATURE': encodeB64Json(value) }; }
}

export class x402ResourceServer {
  constructor(facilitator) { this.facilitator = facilitator; }
  register(network, scheme) {
    this.network = network;
    this.scheme = scheme;
    return this;
  }
  onBeforeSettle(capture) { this.capture = capture; }
}

export class x402HTTPResourceServer {
  constructor(server, routes) {
    this.server = server;
    this.route = routes['POST /funding'];
  }
  async initialize() { assert.equal(this.route.accepts.network, this.server.network); }
  async processHTTPRequest(request) {
    const { accepts, resource, tags } = this.route;
    const { price, ...terms } = accepts;
    const requirements = [{ ...terms, ...price }];
    const resourceInfo = { url: resource, tags, description: '', mimeType: '' };
    const transportContext = { request };
    await this.server.scheme.enrichPaymentRequiredResponse({
      requirements, resourceInfo, transportContext, paymentPayload: undefined, error: undefined,
      paymentRequiredResponse: { x402Version: 2, error: undefined, resource: resourceInfo, accepts: requirements },
    });
    const payload = decodeB64Json(request.paymentHeader);
    const { headers } = await this.processSettlement(payload, requirements[0], undefined, transportContext,
      undefined, undefined, 'before-handler');
    return { type: 'payment-error', response: { status: 402, headers } };
  }
  async processSettlement(paymentPayload, requirements, extensions, transportContext, response, settlement, phase) {
    assert.deepEqual([extensions, response, settlement, phase], [undefined, undefined, undefined, 'before-handler']);
    this.server.capture({ paymentPayload, requirements, transportContext, phase });
    const result = await this.server.facilitator.settle(paymentPayload, requirements);
    return { ...result, headers: { 'PAYMENT-RESPONSE': encodeB64Json(result) } };
  }
}
