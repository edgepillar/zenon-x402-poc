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
      assert.ok(name === 'node:util' || name === './x402-wire.js');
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
function submission(digit, fixture = true) {
  return {
    challenge: { status: 'PAYMENT_REQUIRED', resourceUrl, paymentRequiredHeader, paymentRequired },
    paymentSignatureHeader: encodeB64Json({
      x402Version: 2, resource: paymentRequired.resource, accepted: paymentRequired.accepts[0],
      payload: { transaction: { fixture }, intentDigest: digit.repeat(64) },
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

function streamedReply(read, cancel) {
  const reader = { read, cancel, releaseLock() {} };
  return { ...reply(202, 'BOUND'), body: { getReader: () => reader } };
}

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

test('a lost response stays unknown through explicit replay until BOUND', async () => {
  const sent = [];
  const client = createClient({ resourceUrl, deadlineMs: 2000, fetchImpl(url, options) {
    sent.push(options.headers['PAYMENT-SIGNATURE']);
    if (sent.length === 1) throw new Error('no response');
    return Promise.resolve(sent.length === 2 ? reply(409, 'Conflict') : reply(202, 'BOUND'));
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
