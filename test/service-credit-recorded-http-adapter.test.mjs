import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { commitServiceCreditExecutionResult } from '../src/service-credit-execution-contract.js';

const grantId = 'grant_' + 'a'.repeat(64);
const request = Object.freeze({
  modelVersion: 1, grantId, requestId: 'original', method: 'POST', routeId: 'api.recorded',
  canonicalBodyDigest: 'sha256:' + 'b'.repeat(64), selectedContentType: 'application/json', maxCostUnits: 1,
});
const requestDigest = 'sha256:' + 'c'.repeat(64);
const cachedResult = Object.freeze({ statusCode: 200, contentType: 'application/json', resultCode: 'recorded.result' });
const recorded = Object.freeze({
  revision: 12,
  request: Object.freeze({ ...request, requestDigest, state: 'SUCCEEDED', cachedResult }),
  execution: Object.freeze({
    request: Object.freeze({ grantId, requestId: request.requestId, requestDigest }),
    terminalClassification: 'SUCCEEDED', resultCommitment: commitServiceCreditExecutionResult(cachedResult),
  }),
});
const recordedState = Object.freeze({
  revision: recorded.revision,
  executionState: Object.freeze({
    contractVersion: 1, ledgerId: 'ledger.recorded', capacity: 8, generation: null, executions: Object.freeze([]),
    policy: Object.freeze({ policyId: 'policy.recorded', policyVersion: 1, maxDurationMs: 100 }),
  }),
});

class DeclaredStore {
  #read;

  constructor(read) {
    this.#read = read;
  }

  load() {
    return Object.freeze({});
  }

  getDurableExecutionSnapshot() {
    return recordedState;
  }

  getOriginalRequestExecutionSnapshot(input) {
    assert.equal(input, request);
    return this.#read();
  }
}

function mockSource(filename, namedExports) {
  return mock.module(new URL('../src/' + filename, import.meta.url).href, { namedExports });
}

// Import the real session, result reader and close controller. Only the
// native store, proof admission and fresh execution entry are declared ports.
mockSource('service-credit-sqlite-store.js', { ServiceCreditSqliteStore: DeclaredStore });
mockSource('service-credit-http.js', {
  createServiceCreditHttpAdmission: () => Object.freeze({
    admit: () => Object.freeze({ status: 'AUTHORIZED', request }),
  }),
});
mockSource('service-credit-durable-execution-owner.js', {
  createDurableServiceCreditExecutionOwner: () => assert.fail('recorded session cannot create an execution owner'),
});
const { createDurableServiceCreditHttpSession } = await import('../src/service-credit-durable-http-session.js');
const { createServiceCreditBackendOriginalOutcomeReader } =
  await import('../src/service-credit-backend-original-outcome-reader.js');

function session(read) {
  return createDurableServiceCreditHttpSession({
    store: new DeclaredStore(read), execute: () => assert.fail('recorded session cannot invoke service'),
    deadlineRuntime: null, selectedDurationMs: 20, replayOnly: true, admittedGrantId: grantId,
  });
}

function destination(overrides = {}) {
  return {
    destroyed: false,
    writableEnded: false,
    setHeader() {},
    end(body) { this.body = body.toString('utf8'); },
    destroy() { this.destroyed = true; },
    ...overrides,
  };
}

test('a recorded reply returns the original result and releases the reader', async () => {
  const owner = session(() => recorded);
  const reply = destination();
  await owner.handle({}, reply);
  assert.equal(reply.statusCode, 200);
  assert.equal(reply.body, '{"ok":true,"resultCode":"recorded.result"}');
  await owner.close();
});

test('a confirmed original conflict still returns 409 and releases the reader', async () => {
  const owner = session(() => {
    throw Object.assign(new Error('declared conflict'), { code: 'REQUEST_ID_CONFLICT' });
  });
  const reply = destination();
  await owner.handle({}, reply);
  assert.equal(reply.statusCode, 409);
  await owner.close();
});

test('standalone original inspection retains its redacted unavailable receipt', () => {
  const store = new DeclaredStore(() => { throw new Error('declared unavailable read'); });
  const reader = createServiceCreditBackendOriginalOutcomeReader({ store, admittedGrantId: grantId });
  assert.equal(reader.read({}).status, 'UNAVAILABLE');
  assert.equal(reader.close().status, 'CLOSED');
});

test('an unconfirmed original read holds the recorded session without retrying', async () => {
  let reads = 0;
  const owner = session(() => {
    reads += 1;
    if (reads === 1) throw new Error('declared unavailable read');
    return recorded;
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    const reply = destination();
    await assert.rejects(owner.handle({}, reply), /SERVICE_CREDIT_RECORDED_HTTP_SESSION/u);
    assert.equal(reply.statusCode, 503);
  }
  assert.equal(reads, 1);
  await assert.rejects(owner.close(), /SERVICE_CREDIT_RECORDED_HTTP_SESSION_CLOSE_HELD/u);
});

test('a response write failure holds the recorded session without a second write', async () => {
  let reads = 0;
  const owner = session(() => { reads += 1; return recorded; });
  const reply = destination({ end() { throw new Error('declared response write failure'); } });
  await assert.rejects(owner.handle({}, reply), /SERVICE_CREDIT_RECORDED_HTTP_SESSION/u);
  assert.equal(reply.destroyed, true);
  const laterReply = destination();
  await assert.rejects(owner.handle({}, laterReply), /SERVICE_CREDIT_RECORDED_HTTP_SESSION/u);
  assert.equal(laterReply.statusCode, undefined);
  assert.equal(reads, 1);
  await assert.rejects(owner.close(), /SERVICE_CREDIT_RECORDED_HTTP_SESSION_CLOSE_HELD/u);
});
