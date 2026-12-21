// Exercise the non-DP submission, payer owner and POST client on the ledger's
// in-memory V6 store. Preparation, SDK preflight and I/O use fixture data.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { registerHooks } from 'node:module';

const F = Object.freeze;
const declared = 'data:text/javascript,' + encodeURIComponent(`
  export function createZenonNonDpOriginalFundingPreparation({ preparerOptions }) {
    return preparerOptions.preparer;
  }
  function refuse() { throw Error('unexpected preparation or payment'); }
  export { refuse as createZenonDynamicPlasmaOriginalFundingPreparation,
    refuse as createZenonDynamicPlasmaOriginalFundingPreparationV2 };
  export async function preflightZenonPayment(payment) {
    // Only the invalid bytes from dynamic-plasma-retained-input.fixture.mjs.
    if (payment.payload.transaction.signature !== Buffer.alloc(64, 42).toString('base64')) refuse();
  }
`);

export async function loadIssuedFundingSubmission(storeUrl) {
  // Per-session module URLs keep the store class and its memory port paired.
  const entry = name => new URL(name + '.js' + storeUrl.search, storeUrl).href;
  const submission = entry('zenon/dynamic-plasma-original-funding-submission');
  const payer = entry('service-credit-zenon-funding-post-v1-payer-recovery-owner');
  const client = entry('service-credit-zenon-funding-post-v1-client');
  const bindings = new Map([
    [submission, {
      './dynamic-plasma-original-funding-preparation.js': declared,
      '../service-credit-zenon-funding-post-v1-payer-recovery-sqlite-store.js': storeUrl.href,
      '../service-credit-zenon-funding-post-v1-payer-recovery-owner.js': payer,
    }],
    [payer, {
      './service-credit-zenon-funding-post-v1-payer-recovery-sqlite-store.js': storeUrl.href,
      './service-credit-zenon-funding-post-v1-client.js': client,
      './zenon-payment.js': declared,
    }],
    [client, { './zenon-payment.js': declared }],
  ]);
  const bound = new Set();
  const hooks = registerHooks({
    resolve(name, context, next) {
      const imports = bindings.get(context.parentURL);
      if (!imports || !Object.hasOwn(imports, name)) return next(name, context);
      bound.add(context.parentURL + ' ' + name);
      return { url: imports[name], shortCircuit: true };
    },
  });
  try {
    const { createZenonNonDpOriginalFundingSubmission } = await import(submission);
    assert.equal(bound.size, 7);
    return createZenonNonDpOriginalFundingSubmission;
  } finally { hooks.deregister(); }
}

export function issuedFundingTransport({ store, packet, grantId, activate, loss, invalidBound }) {
  if (invalidBound) {
    assert.equal(loss, 'after-grant');
    assert.ok(['body-prefix', 'framing', 'partly-read'].includes(invalidBound));
  }
  let posts = 0, completed = 0;
  async function fetchImpl(url, options) {
    posts++;
    assert.equal(url, store.resourceUrl);
    assert.equal(options.method, 'POST');
    assert.equal(options.headers['Content-Length'], '0');
    assert.equal(options.headers['PAYMENT-SIGNATURE'], packet.pair.paymentSignatureHeader);
    const fence = store.load();
    assert.equal(fence.status, 'ATTEMPT_FENCED');
    assert.equal(fence.revision, 2);
    assert.equal(fence.paymentHeader, packet.pair.paymentSignatureHeader);
    if (loss !== 'before-grant') assert.equal(activate().grantId, grantId);
    if (loss && !invalidBound) {
      completed++;
      throw new Error('declared funding response loss');
    }
    const bytes = Buffer.from(invalidBound === 'body-prefix' ? '\uFEFFBOUND' : 'BOUND');
    const response = { status: 202, url, redirected: false, body: new Response(bytes).body,
      headers: new Headers({
        'Cache-Control': 'private, no-store, max-age=0', 'Content-Type': 'text/plain; charset=utf-8',
        Vary: 'PAYMENT-SIGNATURE', 'X-Content-Type-Options': 'nosniff', 'Content-Length': String(bytes.length),
      }) };
    if (invalidBound === 'partly-read') {
      response.body = new ReadableStream({ start(controller) {
        controller.enqueue(Buffer.from('!'));
        controller.enqueue(bytes);
        controller.close();
      } });
      const reader = response.body.getReader();
      assert.equal((await reader.read()).value.toString(), '!');
      reader.releaseLock();
    }
    if (invalidBound === 'framing') response.headers.set('Transfer-Encoding', 'chunked');
    completed++;
    return response;
  }
  function check(outcome, row) {
    // The payer maps transport exceptions to UNKNOWN. A failed assertion in
    // fetchImpl must never be counted as a successful response-loss test.
    assert.deepEqual([posts, completed], [1, 1]);
    assert.equal(row.revision, 3);
    assert.equal(row.paymentHeader, packet.pair.paymentSignatureHeader);
    assert.equal(row.status, loss ? 'OUTCOME_UNKNOWN' : 'BOUND');
    assert.equal(row.ambiguityLatched, Boolean(loss));
    assert.equal(outcome.fundingIntakeStatus, row.status);
    assert.equal(outcome.transactionHash, packet.transactionHash);
  }
  return F({ fetchImpl, check });
}
