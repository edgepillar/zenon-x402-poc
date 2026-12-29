// Runs the issued provider with its own profile decoder, SQLite stores, x402
// core and HTTPS listener. The fixture lists what is synthetic.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { connect } from 'node:net';
import { join } from 'node:path';
import test from 'node:test';
import { getCACertificates, setDefaultCACertificates } from 'node:tls';

import { x402Client, x402HTTPClient } from '@x402/core/client';
import { x402ResourceServer } from '@x402/core/server';

import { canonicalJson } from '../src/canonical.js';
import { createFundingPostNativeHttpsTransport } from '../src/service-credit-funding-post-native-https-transport.js';
import { SERVICE_CREDIT_HTTP_PATH } from '../src/service-credit-http.js';
import { createServiceCreditZenonFundingPostV1Client } from '../src/service-credit-zenon-funding-post-v1-client.js';
import { decodeB64Json, encodeB64Json, HEADERS } from '../src/x402-wire.js';
import {
  REQUESTS, PAYEE, activateFunding, assertCleanClose, assertPortReleased, attestFunding, createProvider, createServiceClient,
  createWorkspace, forgedPayment, freePort, interruptProvider, lookUpGrant, openObserver, post, providerProfile, readChallenge,
  readIntake, readLedger, recoveryPins, runSupportProcess, serviceAuthorization, signedPayment,
} from '../test-support/issued-provider-native-fixture.mjs';

async function startProvider(t, profile, tls, clock, pending) {
  const provider = createProvider(profile, tls, clock, pending);
  // A failed assertion must not leave a listener that keeps this process alive.
  t.after(() => provider.application.close().catch(() => {}));
  assert.deepEqual(await provider.application.start(), { status: 'LISTENING' });
  assert.equal(provider.application.snapshot().phase, 'OPEN');
  return provider;
}

test('the provider starts, serves its original challenge and releases both stores', async t => {
  const { directory, tls } = createWorkspace(t), port = await freePort();
  const profile = providerProfile(directory, port);
  const { application, calls } = await startProvider(t, profile, tls);

  const challenge = await readChallenge(port, tls.cert);
  assert.equal(challenge.resource.url, profile.funding.resourceUrl);
  assert.equal(challenge.accepts[0].payTo, PAYEE);
  assert.deepEqual(await readChallenge(port, tls.cert), challenge);
  assert.equal((await post(port, tls.cert, SERVICE_CREDIT_HTTP_PATH)).statusCode, 503);

  await assertCleanClose(application, port);
  assert.deepEqual(calls, { verify: 0, settle: 0, observe: 0 });
  assert.equal(readLedger(profile).ledger.state.grants.length, 0);
});

test('the provider stops cleanly before its first request', async t => {
  const { directory, tls } = createWorkspace(t), port = await freePort();
  const { application } = await startProvider(t, providerProfile(directory, port), tls);
  await assertCleanClose(application, port);
});

test('a client that never starts TLS cannot delay a clean stop', async t => {
  const { directory, tls } = createWorkspace(t), port = await freePort();
  const profile = providerProfile(directory, port);
  // Waiting for the handshake to expire would outlast the close grace period.
  Object.assign(profile.transport.limits, {
    tlsHandshakeDeadlineMs: 60_000, idleSocketDeadlineMs: 60_000,
    headerDeadlineMs: 5_000, requestResponseDeadlineMs: 5_000, closeGraceMs: 5_000,
  });
  const { application } = await startProvider(t, profile, tls);
  const silent = connect({ host: '127.0.0.1', port });
  silent.on('error', () => {});
  t.after(() => silent.destroy());
  await new Promise(resolve => { silent.once('connect', resolve); });
  // A later reply shows that the provider has accepted the silent connection.
  await readChallenge(port, tls.cert);
  await assertCleanClose(application, port);
});

test('a flood of connections stops only a listener without a start period', async t => {
  /** Opens and drops bare connections. Nobody has to authenticate for this. */
  const flood = async (port, count) => {
    for (let index = 0; index < count; index += 1) {
      await new Promise(resolve => {
        const socket = connect({ host: '127.0.0.1', port }, () => { socket.destroy(); resolve(); });
        socket.once('error', resolve);
      });
    }
  };
  for (const renewable of [false, true]) {
    const { directory, tls } = createWorkspace(t), port = await freePort();
    const profile = providerProfile(directory, port), { limits } = profile.transport;
    Object.assign(limits, { maxConnectionStarts: 106, maxRequestStarts: 106 });
    if (renewable) Object.assign(limits, { startPeriodMs: 1_000, metricsCounterLimit: Number.MAX_SAFE_INTEGER });
    const { application } = await startProvider(t, profile, tls);
    assert.equal(application.snapshot().listener, 'LISTENING');
    await flood(port, 300);
    // The next period starts at the latest one second after the flood.
    await new Promise(resolve => { setTimeout(resolve, 1_100); });
    assert.equal(application.snapshot().listener, renewable ? 'LISTENING' : 'EXHAUSTED');
    if (renewable) assert.equal((await readChallenge(port, tls.cert)).resource.url, profile.funding.resourceUrl);
    else await assertPortReleased(port);
    await assertCleanClose(application, port);
  }
});

const pay = (port, cert, payment) =>
  post(port, cert, '/funding', { [HEADERS.PAYMENT_SIGNATURE]: encodeB64Json(payment) });

test('the official x402 client pays the provider with fetch', async t => {
  const { directory, tls } = createWorkspace(t), port = await freePort();
  const profile = providerProfile(directory, port), { resourceUrl } = profile.funding;
  const trusted = getCACertificates('default');
  setDefaultCACertificates([...trusted, tls.cert.toString('ascii')]);
  t.after(() => setDefaultCACertificates(trusted));
  const { application } = await startProvider(t, profile, tls);

  // Node's https module offers no ALPN, and fetch asks to keep the connection.
  const plain = await new Promise((resolve, reject) => {
    request(resourceUrl, { method: 'POST' }, response => { response.resume(); resolve(response); })
      .once('error', reject).end();
  });
  assert.equal(plain.statusCode, 402);
  const challenge = await fetch(resourceUrl, { method: 'POST' });
  assert.equal(challenge.status, 402);

  // Only the signature is ours. The official client decodes the challenge,
  // checks its spending limit, builds the payload and encodes the header.
  const scheme = {
    scheme: 'exact',
    async createPaymentPayload(x402Version, _requirements) {
      return { x402Version, payload: signedPayment(required).payload };
    },
  };
  const { network, asset, amount } = profile.funding.terms.requirement;
  const client = new x402HTTPClient(new x402Client()
    .setSpendControls({ allowedAssets: [{ network, asset, maxAmountPerPayment: amount }] })
    .register(network, scheme));
  const required = client.getPaymentRequiredResponse(name => challenge.headers.get(name), await challenge.text());
  const payment = await client.createPaymentPayload(required);
  const paid = await fetch(resourceUrl, { method: 'POST', headers: client.encodePaymentSignatureHeader(payment) });
  assert.deepEqual([paid.status, await paid.text()], [202, 'BOUND']);
  const { address: payer, hash: transaction } = payment.payload.transaction;
  assert.deepEqual(client.getPaymentSettleResponse(name => paid.headers.get(name)), {
    success: true, payer, transaction, network,
  });

  const { grantId } = await activateFunding(application, profile, payment);
  const origin = new URL(resourceUrl).origin;
  const replies = [];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const reply = await fetch(`${origin}${SERVICE_CREDIT_HTTP_PATH}`, {
      method: 'POST', headers: { Authorization: serviceAuthorization(grantId, 'request.fetch') },
    });
    replies.push([reply.status, await reply.text()]);
  }
  assert.equal(replies[0][0], 200);
  assert.deepEqual(replies[1], replies[0]);
  await assertCleanClose(application, port);
});

test('the buyer of this project pays the provider and can repeat the payment from its retained bytes', async t => {
  const { directory, tls } = createWorkspace(t), port = await freePort();
  const profile = providerProfile(directory, port), { resourceUrl } = profile.funding;
  const { application, calls } = await startProvider(t, profile, tls);
  async function withBuyer(use) {
    const transport = createFundingPostNativeHttpsTransport({
      resourceUrl, ca: tls.cert, maxRequestStarts: 2,
      requestDeadlineMs: 30_000, handshakeDeadlineMs: 10_000, closeGraceMs: 10_000,
    });
    try {
      return await use(createServiceCreditZenonFundingPostV1Client({
        resourceUrl, deadlineMs: 30_000, fetchImpl: transport.fetchImpl,
      }));
    } finally { await transport.close(); }
  }

  const original = await withBuyer(async buyer => {
    const challenge = await buyer.requestChallenge();
    const paymentSignatureHeader = encodeB64Json(signedPayment(challenge.paymentRequired));
    const submission = { challenge, paymentSignatureHeader };
    assert.equal((await buyer.submitAuthorizedPayment(submission)).status, 'BOUND');
    return submission;
  });
  // After a lost reply, a buyer has only the retained challenge and payment header.
  assert.equal((await withBuyer(buyer => buyer.submitAuthorizedPayment(original))).status, 'BOUND');
  assert.deepEqual(calls, { verify: 1, settle: 1, observe: 0 });
  await assertCleanClose(application, port);
});

test('forged payments use none of the funding attempts', async t => {
  const { directory, tls } = createWorkspace(t), port = await freePort();
  const profile = providerProfile(directory, port);
  assert.equal(profile.funding.maxIntakeAttempts, 1);
  const { application, calls } = await startProvider(t, profile, tls);
  const payment = signedPayment(await readChallenge(port, tls.cert));
  for (let attempt = 0; attempt < 2; attempt += 1) {
    assert.equal((await pay(port, tls.cert, forgedPayment(payment))).statusCode, 400);
  }
  assert.deepEqual(calls, { verify: 0, settle: 0, observe: 0 });
  assert.equal((await pay(port, tls.cert, payment)).statusCode, 202);
  assert.deepEqual(calls, { verify: 1, settle: 1, observe: 0 });
  await assertCleanClose(application, port);
});

test('a payment that the node refuses or cannot check changes nothing', async t => {
  const { directory, tls } = createWorkspace(t), port = await freePort();
  const profile = providerProfile(directory, port);
  assert.equal(profile.funding.maxIntakeAttempts, 1);
  const { application, calls, answers } = await startProvider(t, profile, tls);
  const challenge = await readChallenge(port, tls.cert), payment = signedPayment(challenge);
  const invalidReason = 'insufficient_payer_balance';
  answers.push({ isValid: false, invalidReason }, new Error('The node did not answer'));

  const refused = await pay(port, tls.cert, payment);
  assert.equal(refused.statusCode, 402);
  assert.deepEqual(decodeB64Json(refused.headers[HEADERS.PAYMENT_REQUIRED.toLowerCase()]), {
    ...challenge, error: invalidReason,
  });
  assert.equal((await pay(port, tls.cert, payment)).statusCode, 503);
  assert.deepEqual(calls, { verify: 2, settle: 0, observe: 0 });
  assert.equal(application.snapshot().held, false);

  // The offer is still open, and both requests used none of its attempts.
  assert.deepEqual(await readChallenge(port, tls.cert), challenge);
  assert.equal((await pay(port, tls.cert, payment)).statusCode, 202);
  assert.deepEqual(calls, { verify: 3, settle: 1, observe: 0 });
  await assertCleanClose(application, port);
});

/** After a pending reply, the official server 2.35.0 asks once more at once. This makes the installed one do the same. */
function askTwice(t) {
  const { getFacilitatorClient, settleWithPendingRetry } = x402ResourceServer.prototype;
  if (settleWithPendingRetry !== undefined) return;
  t.mock.method(x402ResourceServer.prototype, 'getFacilitatorClient', function getClient(...values) {
    const client = getFacilitatorClient.apply(this, values);
    return { ...client, settle: async (...given) => {
      const { errorReason, ...first } = await client.settle(...given);
      return errorReason === 'settlement_pending' ? client.settle(...given) : { ...first, errorReason };
    } };
  });
}

for (const asksTwice of [false, true]) test(`a payment gets its receipt only after a pending settlement succeeded${asksTwice ? ', also if the server asks twice' : ''}`, async t => {
  if (asksTwice) askTwice(t);
  const { directory, tls } = createWorkspace(t), port = await freePort();
  const { application, calls } = await startProvider(t, providerProfile(directory, port), tls, undefined, true);
  const payment = signedPayment(await readChallenge(port, tls.cert));
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { statusCode, body, headers } = await pay(port, tls.cert, payment);
    assert.deepEqual([statusCode, body, headers['payment-response']], [202, 'BOUND', undefined]);
  }
  assert.equal((await application.resumeOriginalSettlement()).phase, 'SETTLED');
  const { statusCode, body, headers } = await pay(port, tls.cert, payment);
  assert.deepEqual([statusCode, body], [202, 'BOUND']);
  const { address: payer, hash: transaction } = payment.payload.transaction;
  assert.deepEqual(decodeB64Json(headers['payment-response']), {
    success: true, payer, transaction, network: payment.accepted.network,
  });
  assert.deepEqual(calls, { verify: 1, settle: 1, observe: 1 });
  await assertCleanClose(application, port);
});

test('only the holder can look up the grant, and a made-up proof does not stop the provider', async t => {
  const { directory, tls } = createWorkspace(t), port = await freePort();
  const profile = providerProfile(directory, port);
  const { application } = await startProvider(t, profile, tls);
  const payment = signedPayment(await readChallenge(port, tls.cert));
  const signature = Buffer.alloc(64, 1).toString('base64url');
  assert.equal((await lookUpGrant(profile, port, tls.cert, payment, { signature })).statusCode, 401);
  assert.equal(JSON.parse((await lookUpGrant(profile, port, tls.cert, payment)).body).record, null);

  // Neither lookup changed the provider. It still takes the payment.
  assert.equal((await pay(port, tls.cert, payment)).statusCode, 202);
  const { grantId } = await activateFunding(application, profile, payment);
  const { statusCode, body } = await lookUpGrant(profile, port, tls.cert, payment);
  assert.deepEqual([statusCode, JSON.parse(body).record.grantId], [200, grantId]);
  await assertCleanClose(application, port);
});

test('payments after the offer expired are refused without holding the provider', async t => {
  const { directory, tls } = createWorkspace(t), port = await freePort();
  const profile = providerProfile(directory, port);
  let elapsed = 0;
  const { application, calls } = await startProvider(t, profile, tls, () => Date.now() + elapsed);
  const payment = signedPayment(await readChallenge(port, tls.cert));
  elapsed = 2 * 3_600_000;
  for (const late of [forgedPayment(payment), payment]) {
    assert.equal((await pay(port, tls.cert, late)).statusCode, 400);
  }
  assert.deepEqual(calls, { verify: 0, settle: 0, observe: 0 });
  await assertCleanClose(application, port);
});

test('a provider can stop before its payment and before the activation', async t => {
  const { directory, tls } = createWorkspace(t), port = await freePort();
  const profile = providerProfile(directory, port), unpaid = { ...profile, applicationMode: 'UNPAID' };
  let { application } = await startProvider(t, profile, tls);
  const challenge = await readChallenge(port, tls.cert);
  await assertCleanClose(application, port);

  // Nobody has paid. The same offer continues.
  ({ application } = await startProvider(t, unpaid, tls));
  assert.deepEqual(await readChallenge(port, tls.cert), challenge);
  const payment = signedPayment(challenge);
  assert.equal((await pay(port, tls.cert, payment)).statusCode, 202);
  await assertCleanClose(application, port);

  // The payment is settled, but its grant is not active yet.
  const paid = { ...profile, applicationMode: 'RECORDED', recovery: recoveryPins(profile) };
  let calls;
  ({ application, calls } = await startProvider(t, paid, tls));
  assert.equal(application.admitOriginalCommittedServiceGrant().status, 'NOT_READY');
  const { grantId } = await activateFunding(application, profile, payment);
  const use = createServiceClient(port, tls.cert), authorization = serviceAuthorization(grantId, 'request.0');
  const { statusCode, body } = await use(authorization);
  assert.equal(statusCode, 200);
  assert.deepEqual(calls, { verify: 0, settle: 0, observe: 0 });
  await assertCleanClose(application, port);

  ({ application } = await startProvider(t, paid, tls));
  assert.equal(application.admitOriginalCommittedServiceGrant().grantId, grantId);
  assert.equal((await use(authorization)).body, body);
  await assertCleanClose(application, port);
  // A provider that expects no payment never opens a store with one.
  await assert.rejects(createProvider(unpaid, tls).application.start());
});

test('one funding buys one grant for 100 requests that replay in a new process', { timeout: 300_000 }, async t => {
  const { directory, keyPath, certPath, tls } = createWorkspace(t), port = await freePort();
  const profile = providerProfile(directory, port);
  const { application, calls } = await startProvider(t, profile, tls);
  const send = createServiceClient(port, tls.cert);

  const payment = signedPayment(await readChallenge(port, tls.cert));
  const funding = { [HEADERS.PAYMENT_SIGNATURE]: encodeB64Json(payment) };
  // The second identical POST returns the recorded reply without settling again.
  const receipts = [];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const reply = await post(port, tls.cert, '/funding', funding);
    assert.deepEqual([reply.statusCode, reply.body], [202, 'BOUND']);
    receipts.push(reply.headers['payment-response']);
  }
  assert.deepEqual(calls, { verify: 1, settle: 1, observe: 0 });

  // Settlement alone grants nothing. The operator activates the original
  // funding after its observer holds an attested inclusion.
  assert.equal((await post(port, tls.cert, SERVICE_CREDIT_HTTP_PATH)).statusCode, 503);
  const [{ binding }] = readIntake(profile, store => store.loadBound());
  assert.equal(binding.transactionHash, payment.payload.transaction.hash);
  // The provider sends the receipt that the official core made for its records.
  const { outcome } = readIntake(profile, store => store.readBoundOfficialSnapshot());
  const { official } = JSON.parse(JSON.parse(outcome).outcomeJson);
  assert.deepEqual(receipts, Array(2).fill(official.settlement.headers['PAYMENT-RESPONSE']));
  const observer = openObserver(profile, binding);
  t.after(() => observer.close());
  application.selectOriginalActivationObserver({
    observerFileName: binding.observerFileName, recordKey: binding.observerRecordKey,
  });
  assert.equal((await application.activateOriginalCommittedFunding(observer)).status, 'NOT_READY');
  attestFunding(observer, payment.payload.transaction);
  const { status, grantId } = await application.activateOriginalCommittedFunding(observer);
  assert.equal(status, 'ADMITTED');

  const originals = [];
  for (let index = 0; index < REQUESTS; index += 1) {
    const authorization = serviceAuthorization(grantId, `request.${index}`);
    const reply = await send(authorization);
    assert.equal(reply.statusCode, 200, `request.${index}: ${reply.body}`);
    originals.push({ authorization, body: reply.body });
  }
  assert.equal(new Set(originals.map(original => original.body)).size, REQUESTS);
  const unknown = serviceAuthorization(grantId, 'request.beyond-the-grant');
  assert.equal((await send(unknown)).statusCode, 503);
  assert.equal((await send(originals[0].authorization)).body, originals[0].body);
  await assertCleanClose(application, port);

  const recorded = readLedger(profile), { grants, requests } = recorded.ledger.state;
  assert.deepEqual(grants.map(grant => [grant.grantId, grant.consumedUnits, grant.heldUnits]), [[grantId, REQUESTS, 0]]);
  assert.equal(requests.length, REQUESTS);
  const { executions } = recorded.execution.executionState;
  assert.equal(executions.filter(execution => execution.terminalClassification === 'SUCCEEDED').length, REQUESTS);

  const input = join(directory, 'recovery.json');
  writeFileSync(input, JSON.stringify({
    profile: { ...profile, applicationMode: 'RECORDED', recovery: recoveryPins(profile) },
    port, material: { keyPath, certPath }, funding, receipt: receipts[0], originals, unknown,
  }), { mode: 0o600 });
  assert.deepEqual(await runSupportProcess('issued-provider-recovery-child.mjs', [input], 0), {
    grantId, replayed: REQUESTS, calls: { verify: 0, settle: 0, observe: 0 },
  });
  assert.equal(canonicalJson(readLedger(profile)), canonicalJson(recorded));
});

test('a request interrupted by a crash keeps its charge and stops blocking the grant', { timeout: 120_000 }, async t => {
  const workspace = createWorkspace(t), { tls } = workspace, port = await freePort();
  const { profile, grantId, finished, interrupted, next } = await interruptProvider(workspace, port);
  const balance = () => {
    const [grant] = readLedger(profile).ledger.state.grants;
    return [grant.availableUnits, grant.heldUnits, grant.consumedUnits];
  };
  assert.deepEqual(balance(), [REQUESTS - 2, 1, 1]);

  // Without a resolution the restarted provider serves only recorded results.
  let { application } = await startProvider(t, profile, tls);
  assert.deepEqual(application.snapshot().executions, { generation: 'OPEN', unresolved: 1 });
  assert.equal(application.admitOriginalCommittedServiceGrant().status, 'ADMITTED');
  let send = createServiceClient(port, tls.cert);
  assert.equal((await send(finished.authorization)).body, finished.body);
  for (const authorization of [interrupted, next]) assert.equal((await send(authorization)).statusCode, 503);
  assert.equal(application.resolveInterruptedExecutions().status, 'NOT_READY');
  await assertCleanClose(application, port);
  assert.deepEqual(balance(), [REQUESTS - 2, 1, 1]);

  ({ application } = await startProvider(t, profile, tls));
  assert.deepEqual(application.resolveInterruptedExecutions(), {
    status: 'RESOLVED', completed: 1, released: 0, authority: 'NONE',
  });
  assert.deepEqual(application.resolveInterruptedExecutions(), {
    status: 'RESOLVED', completed: 0, released: 0, authority: 'NONE',
  });
  assert.deepEqual(application.snapshot().executions, { generation: 'OPEN', unresolved: 0 });
  assert.deepEqual(balance(), [REQUESTS - 2, 0, 2]);
  assert.equal(application.admitOriginalCommittedServiceGrant().grantId, grantId);
  send = createServiceClient(port, tls.cert);
  const replay = await send(interrupted);
  assert.equal(replay.statusCode, 200);
  assert.equal((await send(interrupted)).body, replay.body);
  assert.deepEqual(balance(), [REQUESTS - 2, 0, 2]);
  assert.equal((await send(next)).statusCode, 200);
  await assertCleanClose(application, port);
  assert.deepEqual(balance(), [REQUESTS - 3, 0, 3]);
});
