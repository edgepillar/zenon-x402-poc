import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { encodeB64Json, makePaymentRequired } from '../src/x402-wire.js';

// Exercise the actual client and wire parser with an inert preflight and
// in-memory responses. No transaction is signed or submitted to a network.
const entry = new URL('../src/service-credit-zenon-funding-post-v1-client.js?admission', import.meta.url);
const preflight = 'data:text/javascript,' + encodeURIComponent(`
  export async function preflightZenonPayment(payment) {
    if (payment.payload.transaction.fixture !== true) throw new Error('unsupported fixture');
  }
`);
const hooks = registerHooks({
  resolve(name, context, next) {
    if (context.parentURL === entry.href) {
      if (name === './zenon-payment.js') return { url: preflight, shortCircuit: true };
      assert.ok(name === 'node:stream' || name === 'node:util' || name === './x402-wire.js');
    }
    return next(name, context);
  },
});
const {
  createServiceCreditZenonFundingPostV1Client: createClient,
  ZENON_FUNDING_POST_V1_CLIENT_CODES: codes,
} = await import(entry.href).finally(() => hooks.deregister());

const resourceUrl = 'https://service.example/credits/fund';
const paymentRequired = makePaymentRequired({
  resourceUrl,
  requirement: {
    scheme: 'exact', network: 'zenon:testnet', asset: 'fixture', payTo: 'fixture',
    amount: '1', maxTimeoutSeconds: 30,
    extra: {
      paymentFlow: 'upfront', poc: true, settlement: 'account-block',
      zenonChain: { version: 1, chainIdentifier: '7', genesisMomentumHash: '1'.repeat(64) },
    },
  },
});
const paymentRequiredHeader = encodeB64Json(paymentRequired);
const receipt = {
  success: true, payer: 'z1fixture', transaction: '3'.repeat(64), network: 'zenon:testnet',
};
function submission(digit, fixture = true) {
  return {
    challenge: { status: 'PAYMENT_REQUIRED', resourceUrl, paymentRequiredHeader, paymentRequired },
    paymentSignatureHeader: encodeB64Json({
      x402Version: 2, resource: paymentRequired.resource, accepted: paymentRequired.accepts[0],
      payload: {
        transaction: { fixture, hash: receipt.transaction, address: receipt.payer }, intentDigest: digit.repeat(64),
      },
    }),
  };
}
const input = submission('2');

function reply(status, body) {
  const headers = new Headers({
    'Cache-Control': 'private, no-store, max-age=0', 'Content-Type': 'text/plain; charset=utf-8',
    Vary: 'PAYMENT-SIGNATURE', 'X-Content-Type-Options': 'nosniff', 'Content-Length': String(body.length),
  });
  if (status === 402) headers.set('Payment-Required', paymentRequiredHeader);
  return { url: resourceUrl, redirected: false, status, headers, body: new Response(body).body };
}

test('the 402 challenge must contain only the exact Payment Required bytes', async () => {
  const client = createClient({ resourceUrl, deadlineMs: 2000,
    fetchImpl: async () => reply(402, Buffer.from('\uFEFFPayment Required')) });
  await assert.rejects(client.requestChallenge(), { code: codes.challengeUnavailable });
});

for (const [status, text] of [[202, 'BOUND'], [400, 'Bad Request'], [409, 'Conflict']]) {
  test('a UTF-8 prefix on ' + status + ' leaves the original payment unresolved', async () => {
    const responses = [reply(status, Buffer.from('\uFEFF' + text)), reply(400, 'Bad Request'),
      reply(409, 'Conflict'), reply(202, 'BOUND')];
    const sent = [];
    const client = createClient({ resourceUrl, deadlineMs: 2000, fetchImpl: async (_, options) => {
      sent.push(options.headers['PAYMENT-SIGNATURE']);
      return responses.shift();
    } });
    for (let i = 0; i < 3; i++) {
      await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.outcomeUnknown });
    }
    assert.equal((await client.submitAuthorizedPayment(input)).status, 'BOUND');
    assert.deepEqual(sent, Array(4).fill(input.paymentSignatureHeader));
  });
}

for (const [status, text] of [[402, 'Payment Required'], [202, 'BOUND'], [400, 'Bad Request'], [409, 'Conflict']]) {
  test('unreadable or inconsistent response headers cannot establish a ' + status + ' result', async () => {
    for (const fault of ['throw', 'undefined', 'hidden', 'extra', 'duplicate', 'framing']) {
      const response = reply(status, text);
      const { headers } = response;
      if (fault === 'hidden') headers.set('Payment-Response', 'unexpected');
      if (fault === 'framing') headers.set('Transfer-Encoding', 'chunked');
      response.headers = {
        *entries() {
          yield* headers;
          if (fault === 'duplicate') yield ['Content-Length', String(text.length)];
        },
        get(name) {
          if (name === 'payment-response') {
            if (fault === 'throw') throw new Error('no observation');
            if (fault === 'undefined') return undefined;
            if (fault === 'hidden') return null;
            if (fault === 'extra') return 'unexpected';
          }
          return headers.get(name);
        },
      };
      const replies = [response, reply(409, 'Conflict'), reply(202, 'BOUND')];
      const client = createClient({ resourceUrl, deadlineMs: 2000, fetchImpl: async () => replies.shift() });
      if (status === 402) {
        await assert.rejects(client.requestChallenge(), { code: codes.challengeUnavailable }, fault);
      } else {
        await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.outcomeUnknown }, fault);
        await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.outcomeUnknown });
        assert.equal((await client.submitAuthorizedPayment(input)).status, 'BOUND');
      }
    }
  });
}

test('BOUND may carry only the official receipt of the submitted payment', async () => {
  function receive(response, value) {
    response.headers.set('Payment-Response', value);
    return createClient({ resourceUrl, deadlineMs: 2000, fetchImpl: async () => response });
  }
  const { payer: _, ...anonymous } = receipt;
  for (const value of [receipt, anonymous]) {
    const client = receive(reply(202, 'BOUND'), encodeB64Json(value));
    assert.deepEqual({ ...await client.submitAuthorizedPayment(input) }, { status: 'BOUND' });
  }
  for (const value of [
    ...[{ success: false }, { success: 'true' }, { payer: 'z1other' }, { transaction: '4'.repeat(64) },
      { network: 'zenon:other' }].map(change => encodeB64Json({ ...receipt, ...change })),
    '', 'unexpected', encodeB64Json({ ...receipt, padding: 'x'.repeat(8192) }),
  ]) {
    const client = receive(reply(202, 'BOUND'), value);
    await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.outcomeUnknown }, value.slice(0, 200));
  }
  // No other reply may claim a settlement, even with a matching receipt.
  for (const [status, text] of [[202, 'Bound'], [400, 'Bad Request'], [409, 'Conflict']]) {
    const client = receive(reply(status, text), encodeB64Json(receipt));
    await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.outcomeUnknown }, text);
  }
  const client = receive(reply(402, 'Payment Required'), encodeB64Json(receipt));
  await assert.rejects(client.requestChallenge(), { code: codes.challengeUnavailable });
});

test('unambiguous rejection frames retain their distinct payment outcomes', async () => {
  for (const [status, text, code] of [[400, 'Bad Request', codes.paymentRejected], [409, 'Conflict', codes.paymentConflict]]) {
    const client = createClient({ resourceUrl, deadlineMs: 2000, fetchImpl: async () => reply(status, text) });
    await assert.rejects(client.submitAuthorizedPayment(input), { code });
  }
});

test('payment classification requires the same status and framing through the last body read', async () => {
  for (const change of ['status', 'framing', 'protocol', 'receipt']) {
    let reads = 0;
    const response = streamedReply(async () => {
      if (++reads === 1) return { done: false, value: Buffer.from('BOUND') };
      if (change === 'status') response.status = 202;
      if (change === 'framing') response.headers.set('Content-Length', '6');
      if (change === 'protocol') response.headers.delete('Payment-Required');
      if (change === 'receipt') response.headers.delete('Payment-Response');
      return { done: true };
    }, async () => {});
    if (change === 'status') response.status = 409;
    if (change === 'protocol') {
      response.headers.set('Payment-Required', paymentRequiredHeader);
      response.body.cancel = async () => {};
    }
    if (change === 'receipt') response.headers.set('Payment-Response', encodeB64Json(receipt));
    const client = createClient({ resourceUrl, deadlineMs: 2000, fetchImpl: async () => response });
    await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.outcomeUnknown }, change);
  }
});

test('a challenge cannot change while its body is being read', async () => {
  const response = reply(402, 'Payment Required');
  const original = response.body.getReader();
  response.body = { getReader: () => ({
    async read() {
      const part = await original.read();
      if (part.done) response.headers.set('Payment-Required', paymentRequiredHeader);
      return part;
    },
    releaseLock() { original.releaseLock(); },
  }) };
  response.headers.set('Payment-Required', 'different');
  const client = createClient({ resourceUrl, deadlineMs: 2000, fetchImpl: async () => response });
  await assert.rejects(client.requestChallenge(), { code: codes.challengeUnavailable });
});

test('a rejected frame or unavailable reader keeps the original reserved until body cancellation', async () => {
  for (const refusal of ['headers', 'reader']) {
    const gate = Promise.withResolvers();
    let reads = 0, cancellations = 0, calls = 0;
    const response = reply(202, 'BOUND');
    if (refusal === 'headers') response.headers.set('Trailer', 'unexpected');
    response.body = {
      getReader() { reads++; throw new Error('reader unavailable'); },
      cancel() { cancellations++; return gate.promise; },
    };
    const client = createClient({ resourceUrl, deadlineMs: 2000, fetchImpl: async () => {
      calls++;
      return response;
    } });
    const result = assert.rejects(client.submitAuthorizedPayment(input), { code: codes.outcomeUnknown });
    try {
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(reads, refusal === 'headers' ? 0 : 1);
      assert.equal(cancellations, 1);
      await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.operationInFlight });
      assert.equal(calls, 1);
    } finally {
      gate.resolve();
      await result;
    }
  }
});

function streamedReply(read, cancel) {
  const reader = { read, cancel, releaseLock() {} };
  return { ...reply(202, 'BOUND'), body: { getReader: () => reader } };
}

for (const [status, text] of [[402, 'Payment Required'], [202, 'BOUND'], [400, 'Bad Request'], [409, 'Conflict']]) {
  test('data returned with EOF cannot establish a ' + status + ' result', async () => {
    let reads = 0, cancellations = 0, releases = 0;
    const response = reply(status, text);
    response.body = { getReader: () => ({
      async read() {
        return ++reads === 1 ? { done: false, value: Buffer.from(text) }
          : { done: true, value: Buffer.from('!') };
      },
      async cancel() { cancellations++; },
      releaseLock() { releases++; },
    }) };
    const replies = [response, reply(400, 'Bad Request'), reply(202, 'BOUND')];
    const client = createClient({ resourceUrl, deadlineMs: 2000, fetchImpl: async () => replies.shift() });
    if (status === 402) {
      await assert.rejects(client.requestChallenge(), { code: codes.challengeUnavailable });
    } else {
      await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.outcomeUnknown });
      await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.outcomeUnknown });
      assert.equal((await client.submitAuthorizedPayment(input)).status, 'BOUND');
    }
    assert.deepEqual([reads, cancellations, releases], [2, 1, 1]);
  });
}

test('a fresh Fetch response can become used during the client read', async () => {
  const response = new Response('BOUND', { status: 202, headers: reply(202, 'BOUND').headers });
  Object.defineProperty(response, 'url', { value: resourceUrl });
  const client = createClient({ resourceUrl, deadlineMs: 2000, fetchImpl: async () => response });
  assert.equal(response.bodyUsed, false);
  assert.equal((await client.submitAuthorizedPayment(input)).status, 'BOUND');
  assert.equal(response.bodyUsed, true);
  assert.equal(response.body.locked, false);
});

test('a previously consumed prefix cannot leave a valid BOUND suffix', async () => {
  for (const kind of ['stream', 'response']) {
    const response = reply(202, 'BOUND');
    if (kind === 'stream') {
      response.body = new ReadableStream({ start(controller) {
        controller.enqueue(Buffer.from('!'));
        controller.enqueue(Buffer.from('BOUND'));
        controller.close();
      } });
      const reader = response.body.getReader();
      assert.equal((await reader.read()).value.toString(), '!');
      reader.releaseLock();
    } else {
      response.bodyUsed = true;
    }
    const client = createClient({ resourceUrl, deadlineMs: 2000, fetchImpl: async () => response });
    await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.outcomeUnknown }, kind);
    assert.equal(response.body.locked, false);
    const reader = response.body.getReader();
    assert.equal((await reader.read()).done, true);
    reader.releaseLock();
  }
});

test('response length uses the bytes copied even when a chunk shadows byteLength', async () => {
  const first = Buffer.from('B!');
  Object.defineProperty(first, 'byteLength', { value: 1 });
  let reads = 0;
  const response = streamedReply(async () => {
    if (++reads === 1) return { done: false, value: first };
    if (reads === 2) return { done: false, value: Buffer.from('OUND') };
    return { done: true };
  }, async () => {});
  const client = createClient({ resourceUrl, deadlineMs: 2000, fetchImpl: async () => response });
  await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.outcomeUnknown });
  assert.equal(reads, 2);
});

for (const [status, text] of [[402, 'Payment Required'], [202, 'BOUND'], [400, 'Bad Request'], [409, 'Conflict']]) {
  test('replacing the response body at EOF cannot settle ' + status + ' or admit a second POST', async () => {
    const response = reply(status, text);
    const original = response.body;
    const replacement = new Response('unrelated').body;
    const getReader = original.getReader.bind(original);
    original.getReader = () => {
      const reader = getReader();
      return {
        read: () => reader.read(),
        releaseLock() {
          reader.releaseLock();
          response.body = replacement;
        },
      };
    };
    let calls = 0, signal;
    const client = createClient({ resourceUrl, deadlineMs: 30, fetchImpl: async (_, options) => {
      calls++;
      signal = options.signal;
      return response;
    } });
    if (status === 402) {
      await assert.rejects(client.requestChallenge(), { code: codes.challengeUnavailable });
      assert.throws(() => client.requestChallenge(), { code: codes.operationInFlight });
    } else {
      await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.outcomeUnknown });
      await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.operationInFlight });
    }
    assert.equal(calls, 1);
    assert.equal(signal.aborted, true);
    assert.equal(original.locked, false);
    assert.equal(response.body, replacement);
    // The replacement does not belong to this reader.
    assert.equal(await new Response(replacement).text(), 'unrelated');
  });
}

test('lost body identity on cancellation cannot prove transport drain', async () => {
  for (const change of ['missing', 'unreadable']) {
    const response = reply(202, 'BOUND');
    response.headers.delete('Content-Length');
    let cancelled = 0, calls = 0;
    response.body = { async cancel() {
      cancelled++;
      if (change === 'missing') delete response.body;
      else Object.defineProperty(response, 'body', { get() { throw new Error('body unavailable'); } });
    } };
    const client = createClient({ resourceUrl, deadlineMs: 30, fetchImpl: async () => {
      calls++;
      return response;
    } });
    await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.outcomeUnknown });
    await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.operationInFlight });
    assert.deepEqual([cancelled, calls], [1, 1]);
  }
});

test('unconfirmed reader release keeps the client busy even after the deadline', async () => {
  for (const fault of ['throw', 'still-locked', 'cancelled', 'async']) {
    let calls = 0, releases = 0, cancellations = 0;
    const response = reply(202, 'BOUND');
    const getReader = response.body.getReader.bind(response.body);
    let reader;
    response.body.getReader = () => {
      reader = getReader();
      return {
        read: () => fault === 'cancelled' ? { done: false, value: null } : reader.read(),
        cancel() { cancellations++; return reader.cancel(); },
        releaseLock() {
          releases++;
          if (fault === 'async') {
            reader.releaseLock();
            return Promise.reject(new Error('invalid asynchronous release'));
          }
          if (fault !== 'still-locked') throw new Error('release failed');
        },
      };
    };
    const client = createClient({ resourceUrl, deadlineMs: 30, fetchImpl: async () => {
      calls++;
      return response;
    } });
    try {
      await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.outcomeUnknown }, fault);
      await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.operationInFlight }, fault);
      assert.deepEqual([calls, releases, cancellations], [1, 1, fault === 'cancelled' ? 1 : 0]);
    } finally { reader?.releaseLock(); }
  }
});

test('later reads cannot change a byte already received in a split response', async () => {
  for (const first of ['X', 'B']) {
    const buffer = Buffer.from(first);
    let reads = 0;
    const client = createClient({ resourceUrl, deadlineMs: 2000, fetchImpl: async () =>
      streamedReply(async () => {
        if (++reads === 1) return { done: false, value: buffer };
        buffer.write(first === 'X' ? 'B' : 'X');
        if (reads === 2) return { done: false, value: Buffer.from('OUND') };
        return { done: true };
      }, async () => {}) });
    const submission = client.submitAuthorizedPayment(input);
    if (first === 'B') assert.equal((await submission).status, 'BOUND');
    else await assert.rejects(submission, { code: codes.outcomeUnknown });
    assert.equal(reads, 3);
  }
});

test('the first byte above the declared length keeps the client busy until cancellation', async () => {
  let reads = 0, cancellations = 0;
  const gate = Promise.withResolvers();
  const client = createClient({ resourceUrl, deadlineMs: 2000, fetchImpl: async () =>
    streamedReply(async () => ++reads === 1 ? { done: false, value: Buffer.from('BOUND!') }
      : { done: true }, () => { cancellations++; return gate.promise; }) });
  const result = assert.rejects(client.submitAuthorizedPayment(input), { code: codes.outcomeUnknown });
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(cancellations, 1);
    await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.operationInFlight });
  } finally {
    gate.resolve();
    await result;
  }
  assert.equal(reads, 1);
  assert.equal(cancellations, 1);
});

test('a declared length cannot supply a missing byte or hide a trailing byte', async () => {
  for (const data of ['BOUN', 'BOUND\n', 'BOUND\0']) {
    const client = createClient({ resourceUrl, deadlineMs: 2000, fetchImpl: async () => {
      const response = reply(202, data);
      if (data === 'BOUN') response.headers.set('Content-Length', '5');
      return response;
    } });
    await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.outcomeUnknown });
  }
});

test('empty chunks have a separate bounded allowance and never replace a missing byte', async () => {
  for (const empty of [64, 65]) {
    let reads = 0, cancellations = 0;
    const client = createClient({ resourceUrl, deadlineMs: 2000, fetchImpl: async () =>
      streamedReply(async () => {
        if (++reads <= empty) return { done: false, value: new Uint8Array() };
        if (reads === empty + 1) return { done: false, value: Buffer.from('BOUND') };
        return { done: true };
      }, async () => { cancellations++; }) });
    const result = client.submitAuthorizedPayment(input);
    if (empty === 64) {
      assert.equal((await result).status, 'BOUND');
      assert.equal(cancellations, 0);
    } else {
      await assert.rejects(result, { code: codes.outcomeUnknown });
      assert.equal(cancellations, 1);
      assert.equal(reads, 65);
    }
  }
});

for (const phase of ['challenge', 'submission']) {
  test(phase + ' reserves the client before entering the transport callback', async () => {
    let calls = 0, nested;
    const client = createClient({ resourceUrl, deadlineMs: 2000, fetchImpl: async () => {
      if (++calls === 1) {
        // This async wrapper calls requestChallenge synchronously and captures a throw.
        const challenge = async () => client.requestChallenge();
        nested = Promise.allSettled([challenge(), client.submitAuthorizedPayment(input)]);
      }
      return phase === 'challenge' ? reply(402, 'Payment Required') : reply(202, 'BOUND');
    } });
    const result = phase === 'challenge'
      ? await client.requestChallenge() : await client.submitAuthorizedPayment(input);
    assert.equal(result.status, phase === 'challenge' ? 'PAYMENT_REQUIRED' : 'BOUND');
    const outcomes = await nested;
    assert.equal(calls, 1);
    for (const outcome of outcomes) {
      assert.equal(outcome.status, 'rejected');
      assert.equal(outcome.reason.code, codes.operationInFlight);
    }
  });
}

for (const phase of ['challenge', 'payment']) {
  test('an unobservable ' + phase + ' transport cannot release the client for another POST', async () => {
    for (const fault of ['missing return', 'throw after start', 'thenable', 'subclass', 'constructor']) {
      const pending = Promise.withResolvers();
      let signal, calls = 0, accesses = 0, outstanding = 0;
      const client = createClient({ resourceUrl, deadlineMs: 2000, fetchImpl(_, options) {
        calls++;
        signal = options.signal;
        if (fault === 'throw after start') {
          outstanding++;
          pending.promise.then(() => { outstanding--; });
          throw new Error('failed after scheduling the POST');
        }
        if (fault === 'missing return') return;
        if (fault === 'thenable') return { get then() { accesses++; throw new Error(); } };
        if (fault === 'subclass') {
          class AdapterPromise extends Promise {}
          return AdapterPromise.resolve(pending.promise);
        }
        Object.defineProperty(pending.promise, 'constructor', {
          get() { accesses++; throw new Error(); },
        });
        return pending.promise;
      } });
      const challenge = phase === 'challenge';
      const attempt = challenge ? client.requestChallenge() : client.submitAuthorizedPayment(input);
      await assert.rejects(attempt, { code: challenge ? codes.challengeUnavailable : codes.outcomeUnknown });
      const busy = { code: codes.operationInFlight };
      // The recovery owner uses a null submission to distinguish idle from busy.
      await assert.rejects(client.submitAuthorizedPayment(null), busy);
      await assert.rejects(client.submitAuthorizedPayment(input), busy);
      if (fault === 'throw after start') assert.equal(outstanding, 1);
      assert.equal(signal.aborted, true);
      pending.resolve(reply(202, 'BOUND'));
      await new Promise(resolve => setImmediate(resolve));
      assert.throws(() => client.requestChallenge(), busy);
      await assert.rejects(client.submitAuthorizedPayment(input), busy);
      assert.deepEqual([calls, accesses, outstanding], [1, 0, 0]);
    }
  });
}

test('a settled transport rejection permits exact replay and stays unknown until BOUND', async () => {
  const sent = [];
  const client = createClient({ resourceUrl, deadlineMs: 2000, fetchImpl(url, options) {
    sent.push(options.headers['PAYMENT-SIGNATURE']);
    const result = sent.length === 1 ? Promise.reject(new Error('no response'))
      : Promise.resolve(sent.length === 2 ? reply(409, 'Conflict') : reply(202, 'BOUND'));
    // The native HTTPS adapter pins the same constructor on its completion promise.
    return Object.defineProperty(result, 'constructor', { value: Promise });
  } });
  await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.outcomeUnknown });
  assert.equal(sent.length, 1);
  await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.outcomeUnknown });
  assert.equal((await client.submitAuthorizedPayment(input)).status, 'BOUND');
  assert.deepEqual(sent, Array(3).fill(input.paymentSignatureHeader));
});

for (const [status, text] of [[400, 'Bad Request'], [409, 'Conflict']]) {
  test('a concurrent ' + status + ' cannot resolve an earlier lost reply', async () => {
    let calls = 0;
    const client = createClient({ resourceUrl, deadlineMs: 2000, fetchImpl: async () => {
      if (++calls === 1) throw new Error('no response');
      return reply(status, text);
    } });
    // Stagger callers across the promise reactions between drain and
    // classification. No assumption about the exact number of busy callers.
    const submit = () => client.submitAuthorizedPayment(input).catch(error => error.code);
    const contenders = [submit()];
    for (let i = 0; i < 12; i++) {
      await Promise.resolve();
      contenders.push(submit());
    }
    const [first, ...later] = await Promise.all(contenders);
    assert.equal(first, codes.outcomeUnknown);
    assert.ok(later.includes(codes.operationInFlight));
    for (const outcome of later) {
      assert.ok([codes.operationInFlight, codes.outcomeUnknown].includes(outcome), outcome);
    }
    assert.equal(await submit(), codes.outcomeUnknown);
  });
}

// Simulate synchronous work in the adapter or reader. Promise reactions
// will run before the next timer turn, even though the deadline has passed.
const shortDeadlineMs = 5;
function crossDeadline() {
  const end = performance.now() + shortDeadlineMs + 1;
  while (performance.now() < end) { /* keep this turn busy */ }
}

test('the challenge deadline includes time spent entering the transport', async () => {
  let signal;
  const response = reply(402, 'Payment Required');
  const client = createClient({ resourceUrl, deadlineMs: shortDeadlineMs, fetchImpl(_, options) {
    signal = options.signal;
    crossDeadline();
    return Promise.resolve(response);
  } });
  await assert.rejects(client.requestChallenge(), { code: codes.challengeUnavailable });
  assert.equal(signal.aborted, true);
});

test('an overrun at transport entry requests abort immediately but still waits for drain', async () => {
  const pending = Promise.withResolvers();
  let signal, calls = 0;
  const client = createClient({ resourceUrl, deadlineMs: shortDeadlineMs, fetchImpl(_, options) {
    calls++;
    signal = options.signal;
    crossDeadline();
    return pending.promise;
  } });
  const result = assert.rejects(client.requestChallenge(), { code: codes.challengeUnavailable });
  try {
    assert.equal(signal.aborted, true);
    await result;
    assert.throws(() => client.requestChallenge(), { code: codes.operationInFlight });
    assert.equal(calls, 1);
  } finally {
    pending.resolve(reply(402, 'Payment Required'));
    await result;
  }
  await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(client.submitAuthorizedPayment(null), { code: codes.invalidInput });
});

for (const [status, text] of [[202, 'BOUND'], [400, 'Bad Request'], [409, 'Conflict']]) {
  test('a late ' + status + ' body cannot beat a delayed deadline timer', async () => {
    const response = reply(status, text);
    let reads = 0, releases = 0, signal;
    response.body = { getReader: () => ({
      async read() {
        if (++reads === 1) return { done: false, value: Buffer.from(text) };
        crossDeadline();
        return { done: true };
      },
      releaseLock() { releases++; },
    }) };
    const sent = [];
    const client = createClient({ resourceUrl, deadlineMs: shortDeadlineMs, fetchImpl: async (_, options) => {
      sent.push(options.headers['PAYMENT-SIGNATURE']);
      if (sent.length > 1) return reply(409, 'Conflict');
      signal = options.signal;
      return response;
    } });
    await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.outcomeUnknown });
    assert.equal(signal.aborted, true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(releases, 1);
    await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.outcomeUnknown });
    assert.deepEqual(sent, Array(2).fill(input.paymentSignatureHeader));
  });
}

test('a timed-out submission stays busy until drain and ignores a late BOUND', async () => {
  const pending = Promise.withResolvers();
  let calls = 0;
  const client = createClient({ resourceUrl, deadlineMs: 20, fetchImpl: async () => {
    if (++calls === 1) return pending.promise;
    return reply(400, 'Bad Request');
  } });
  await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.outcomeUnknown });
  await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.operationInFlight });
  assert.equal(calls, 1);
  pending.resolve(reply(202, 'BOUND'));
  await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.outcomeUnknown });
  assert.equal(calls, 2);
});

test('invalid input and different bytes release the reservation without dispatch', async () => {
  let calls = 0;
  const client = createClient({ resourceUrl, deadlineMs: 2000, fetchImpl: async () => {
    ++calls;
    return reply(409, 'Conflict');
  } });
  const conflict = { code: codes.paymentConflict };
  await assert.rejects(client.submitAuthorizedPayment(null), { code: codes.invalidInput });
  await assert.rejects(client.submitAuthorizedPayment(input), conflict);
  await assert.rejects(client.submitAuthorizedPayment(submission('3')), conflict);
  assert.throws(() => client.requestChallenge(), conflict);
  assert.equal(calls, 1);
  await assert.rejects(client.submitAuthorizedPayment(input), conflict);
  assert.equal(calls, 2);
});

test('a failed preflight releases the client but keeps the original bytes pinned', async () => {
  let calls = 0;
  const client = createClient({ resourceUrl, deadlineMs: 2000, fetchImpl: async () => {
    ++calls;
    return reply(202, 'BOUND');
  } });
  const original = submission('4', false);
  await assert.rejects(client.submitAuthorizedPayment(original), { code: codes.invalidInput });
  await assert.rejects(client.submitAuthorizedPayment(input), { code: codes.paymentConflict });
  await assert.rejects(client.submitAuthorizedPayment(original), { code: codes.invalidInput });
  assert.equal(calls, 0);
});
