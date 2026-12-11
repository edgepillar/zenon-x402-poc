import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createOfficialUpfrontServiceCreditHttpsRouter } from '../src/x402-official-upfront-https-router.js';

const serviceRequest = { method: 'POST', url: '/service-credit/v1/execute' };
const fundingRequest = {
  method: 'GET', url: '/paid', httpVersion: '1.1', socket: { encrypted: true },
  rawHeaders: ['Host', 'provider.invalid'],
};

function observedOperation(invoke) {
  const { promise, resolve } = Promise.withResolvers();
  const outcomes = [];
  const completion = Object.freeze({
    success: Object.freeze(() => { outcomes.push('success'); resolve(); }),
    failure: Object.freeze(() => { outcomes.push('failure'); resolve(); }),
  });
  assert.equal(invoke(completion), undefined);
  return promise.then(() => outcomes);
}

function fixture({ handle = () => assert.fail('service is not selected'),
  processHttpRequest = () => assert.fail('funding is not selected') }) {
  let closes = 0;
  const router = createOfficialUpfrontServiceCreditHttpsRouter({
    resourceUrl: 'https://provider.invalid/paid',
    officialServer: Object.freeze({
      processRequest: () => assert.fail('the HTTP entry must be used'),
      processHttpRequest: Object.freeze(processHttpRequest),
      getSnapshot: Object.freeze(() => ({})),
    }),
    serviceSession: Object.freeze({
      handle: Object.freeze(handle),
      close: Object.freeze(async () => { closes += 1; }),
    }),
    maxFundingPayments: 1,
  });
  const headers = [];
  const bodies = [];
  const response = {
    statusCode: 200,
    headersSent: false,
    destroyed: false,
    writableEnded: false,
    setHeader(name) { headers.push(name); },
    end(body) { bodies.push(body); this.writableEnded = true; },
  };
  return {
    response, headers, bodies, snapshot: router.snapshot,
    send: request => observedOperation(completion => router.handle(request, response, {}, completion)),
    async close() {
      const outcomes = await observedOperation(router.close);
      assert.equal(closes, 1);
      return outcomes;
    },
  };
}

test('a delegated service rejection leaves its started reply under its own writer', async () => {
  const endpoint = fixture({ async handle(_request, response) {
    response.statusCode = 202;
    response.setHeader('Content-Type', 'application/json');
    response.headersSent = true;
    throw new Error('declared service write failure');
  } });
  assert.deepEqual(await endpoint.send(serviceRequest), ['failure']);
  assert.equal(endpoint.response.statusCode, 202);
  assert.deepEqual(endpoint.headers, ['Content-Type']);
  assert.deepEqual(endpoint.bodies, []);
  assert.equal(endpoint.snapshot().activeOperations, 0);
  assert.deepEqual(await endpoint.close(), ['failure']);
  assert.equal(endpoint.snapshot().phase, 'CLOSE_UNCERTAIN');
});

test('a synchronous service failure reports uncertainty without a router reply', async () => {
  const endpoint = fixture({ handle() { throw new Error('declared service failure'); } });
  assert.deepEqual(await endpoint.send(serviceRequest), ['failure']);
  assert.deepEqual(endpoint.headers, []);
  assert.deepEqual(endpoint.bodies, []);
  assert.deepEqual(await endpoint.close(), ['failure']);
});

test('a funding callback failure still writes one router-owned 503', async () => {
  let receivedRequest;
  const endpoint = fixture({ async processHttpRequest(request) {
    receivedRequest = request;
    throw new Error('declared funding failure');
  } });
  assert.deepEqual(await endpoint.send(fundingRequest), ['failure']);
  assert.equal(receivedRequest, fundingRequest);
  assert.equal(endpoint.response.statusCode, 503);
  assert.deepEqual(endpoint.bodies, ['{"error":"service_unavailable"}']);
  assert.equal(endpoint.snapshot().fundingCalls, 1);
  assert.deepEqual(await endpoint.close(), ['failure']);
});

test('a completed delegated service reply still closes cleanly', async () => {
  const endpoint = fixture({ async handle(_request, response) { response.end('declared result'); } });
  assert.deepEqual(await endpoint.send(serviceRequest), ['success']);
  assert.deepEqual(endpoint.bodies, ['declared result']);
  assert.deepEqual(await endpoint.close(), ['success']);
  assert.equal(endpoint.snapshot().phase, 'CLOSED');
});
