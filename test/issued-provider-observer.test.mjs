// The provider's observer against a synthetic node. The provider accepts one
// payment with a replaced facilitator, and the node then includes it.
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import { createIssuedProviderAuthorityRecord, observeIssuedFunding } from '../src/issued-provider-observer.js';
import { encodeB64Json, HEADERS } from '../src/x402-wire.js';
import {
  createProvider, createWorkspace, freePort, post, providerProfile, readChallenge, readIntake, signedPayment,
} from '../test-support/issued-provider-native-fixture.mjs';
import { startNode } from '../test-support/synthetic-zenon-node.mjs';

const CONFIRMATIONS = 3;
// The observer stays this far behind the newest momentum.
const BEHIND = 3;

/** A provider with one accepted payment, which the node has not seen yet. */
async function acceptPayment(t) {
  const { directory, tls } = createWorkspace(t), port = await freePort();
  const profile = providerProfile(directory, port), { chain, funding, offer } = profile, { requirement } = funding.terms;
  // The payment is the first block of its account.
  const node = await startNode(t, tls, { requirement, empty: true });
  chain.rpcUrl = node.rpcUrl;
  const { privateKey: attestationKey } = generateKeyPairSync('ed25519');
  funding.authorityRecord = createIssuedProviderAuthorityRecord({
    providerId: offer.providerId, attestationKey, network: requirement.network, chainProfile: requirement.extra.zenonChain,
    minimumConfirmations: CONFIRMATIONS, checkpoint: node.checkpoint(), rpcUrl: chain.rpcUrl, rpcTimeoutMs: chain.rpcTimeoutMs,
  });
  const { application } = createProvider(profile, tls);
  await application.start();
  const payment = signedPayment(await readChallenge(port, tls.cert)), { transaction } = payment.payload;
  assert.equal((await post(port, tls.cert, '/funding', { [HEADERS.PAYMENT_SIGNATURE]: encodeB64Json(payment) })).statusCode, 202);
  await application.close();
  const [{ binding }] = readIntake(profile, store => store.loadBound());
  const seen = [];
  return {
    profile,
    node,
    seen,
    selection: { observerFileName: binding.observerFileName, recordKey: binding.observerRecordKey },
    observe: (change = {}) => observeIssuedFunding({
      profile, attestationKey, waitMs: 1_000, pauseMs: 20, report: step => seen.push(step), ...change,
    }),
    include() {
      node.call('ledger.publishRawTransaction', [transaction]);
      node.advance(1);
    },
    /** The signed text as it is stored, or null before the signature. */
    signed() {
      const database = new DatabaseSync(join(funding.observerRoot, binding.observerFileName), { readOnly: true });
      try {
        const { envelope } = database.prepare('SELECT envelope FROM zenon_funding_observer_state').get();
        return JSON.parse(envelope).outbox.envelope ?? null;
      } finally { database.close(); }
    },
  };
}

test('the observer waits for the confirmations and signs once', { timeout: 60_000 }, async t => {
  const { node, seen, selection, observe, include, signed } = await acceptPayment(t);
  const notYet = { message: 'issued_provider_observer_not_confirmed_yet' };
  await assert.rejects(observe({ waitMs: 100 }), notYet);
  assert.deepEqual(seen.at(-1), { status: 'AWAITING_INCLUSION', height: 100 });
  include();
  node.advance(CONFIRMATIONS - 1 + BEHIND - 1);
  await assert.rejects(observe(), notYet);
  assert.equal(signed(), null);
  // It continues where it stopped.
  node.advance(1);
  assert.deepEqual(await observe(), selection);
  const original = signed();
  assert.deepEqual(await observe(), selection);
  assert.deepEqual(signed(), original);
  // An observer in another process would sign the same text at this moment.
  assert.equal(original.issuedAt % 60, 0);
});

test('two observers at the same time agree', { timeout: 60_000 }, async t => {
  const { node, selection, observe, include, signed } = await acceptPayment(t);
  include();
  node.advance(20);
  assert.deepEqual(await Promise.all([observe(), observe()]), [selection, selection]);
  assert.notEqual(signed(), null);
});

test('a short fork at the end of the chain does not stop the observer', { timeout: 60_000 }, async t => {
  const { node, seen, selection, observe, include } = await acceptPayment(t);
  include();
  node.advance(CONFIRMATIONS);
  await assert.rejects(observe({ waitMs: 900 }), { message: 'issued_provider_observer_not_confirmed_yet' });
  assert.equal(seen.at(-1).height, 101 + CONFIRMATIONS - BEHIND);
  node.fork(101 + CONFIRMATIONS - BEHIND);
  node.advance(CONFIRMATIONS);
  assert.deepEqual(await observe(), selection);
});

test('the observer refuses another key or node and survives a node that is away', { timeout: 60_000 }, async t => {
  const { profile, node, seen, selection, observe, include } = await acceptPayment(t);
  include();
  node.advance(20);
  const { privateKey: attestationKey } = generateKeyPairSync('ed25519');
  await assert.rejects(observe({ attestationKey }), { message: 'issued_provider_observer_wrong_key' });
  const elsewhere = { ...profile, chain: { ...profile.chain, rpcUrl: 'ws://127.0.0.1:1/' } };
  await assert.rejects(observe({ profile: elsewhere }), { message: 'issued_provider_observer_wrong_node' });
  assert.deepEqual(seen, []);
  node.pause(true);
  await assert.rejects(observe({ waitMs: 900 }), { message: 'issued_provider_observer_not_confirmed_yet' });
  // It notices the lost connection at once instead of waiting for a timeout.
  assert.equal(seen.length > 1 && seen.every(({ status }) => status === 'NO_ANSWER'), true);
  node.pause(false);
  assert.deepEqual(await observe(), selection);
});
