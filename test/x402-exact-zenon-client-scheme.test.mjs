// Pays with the official x402 client. Most tests replace the wallet. The last
// one signs with a public test key and pays the provider command. Its Zenon
// node is synthetic, with Dynamic Plasma active as on the public testnet.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { x402Client, x402HTTPClient } from '@x402/core/client';
import * as sdk from 'znn-typescript-sdk';

import { ExactZenonScheme } from '../src/x402-exact-zenon-client-scheme.js';
import { encodeB64Json, makePaymentRequired } from '../src/x402-wire.js';
import { ExactZenonClient } from '../src/zenon-payment.js';
import { selectOperatorTrustedTestnetPolicy } from '../src/zenon/operator-trusted-testnet-profile.js';
import {
  attestPayment, createWorkspace, freePort, initializeJournal, post, providerProfile, tlsFrame,
} from '../test-support/issued-provider-native-fixture.mjs';
import { installCommand, startOperatorCommand } from '../test-support/operator-command.mjs';
import { startNode } from '../test-support/synthetic-zenon-node.mjs';

const { requirement } = providerProfile('/unused', 8_443).funding.terms;
const { network, asset, amount } = requirement;
const allowedAssets = [{ network, asset, maxAmountPerPayment: amount }];

const challengeFor = name => makePaymentRequired({
  resourceUrl: `https://shop.invalid/${name}`, requirement: structuredClone(requirement),
});

/** The official client with a wallet that signs nothing and records what it was asked for. */
function createClient(spendControls = { allowedAssets }) {
  const asked = [];
  const wallet = {
    async createPaymentPayload(paymentRequired, accepted) {
      asked.push({ paymentRequired, accepted });
      await new Promise(setImmediate);
      if (wallet.failure) throw wallet.failure;
      return { payload: { transaction: paymentRequired.resource.url } };
    },
  };
  const client = new x402Client().setSpendControls(spendControls).register(network, new ExactZenonScheme(wallet));
  return { client, wallet, asked };
}

test('the wallet gets the resource and only the offer that the client chose', async () => {
  const { client, asked } = createClient(), challenges = ['first', 'second'].map(challengeFor);
  challenges[0].accepts.unshift({ ...structuredClone(requirement), network: 'other:network', extra: { name: 'Other' } });
  challenges[0].extensions = { example: { info: {}, schema: {} } };
  const payments = await Promise.all(challenges.map(challenge => client.createPaymentPayload(challenge)));
  challenges.forEach((challenge, index) => {
    const accepted = challenge.accepts.at(-1), { resource, extensions } = challenge;
    assert.deepEqual(asked[index].paymentRequired, { x402Version: 2, resource, accepts: [accepted] });
    assert.equal(asked[index].accepted, accepted);
    assert.deepEqual(payments[index], {
      x402Version: 2, resource, accepted, payload: { transaction: resource.url }, extensions,
    });
  });
});

test('the client pays only in a token that its owner allowed, up to their limit', async () => {
  for (const spendControls of [{}, { allowedAssets: [{ network, asset, maxAmountPerPayment: '0' }] }]) {
    const { client, asked } = createClient(spendControls);
    await assert.rejects(client.createPaymentPayload(challengeFor('first')), /spendControls/);
    assert.equal(asked.length, 0);
  }
});

test('a challenge is paid once, and a failed attempt can be repeated', async () => {
  const { client, wallet, asked } = createClient(), challenge = challengeFor('first');
  wallet.failure = new Error('The node did not answer');
  await assert.rejects(client.createPaymentPayload(challenge), wallet.failure);
  wallet.failure = null;
  const attempts = await Promise.allSettled([1, 2].map(() => client.createPaymentPayload(challenge)));
  assert.deepEqual(attempts.map(({ status }) => status).sort(), ['fulfilled', 'rejected']);
  await assert.rejects(client.createPaymentPayload(challenge), { message: 'exact_zenon_challenge_already_paid' });
  assert.equal(asked.length, 2);
});

test('the wallet learns why a server refused, also without a receipt', async () => {
  const { client, wallet } = createClient(), outcomes = [], http = new x402HTTPClient(client);
  wallet.finish = async (...values) => { outcomes.push(values[1]); };
  const payment = await client.createPaymentPayload(challengeFor('first'));
  const answer = headers => http.processPaymentResult(payment, name => headers[name], 402);
  const refusal = { ...challengeFor('first'), error: 'insufficient_funds' };
  await answer({ 'PAYMENT-REQUIRED': encodeB64Json(refusal) });
  await answer({});
  const receipt = { success: false, transaction: '', network, errorReason: 'settlement_pending' };
  await answer({ 'PAYMENT-RESPONSE': encodeB64Json(receipt), 'PAYMENT-REQUIRED': encodeB64Json(refusal) });
  assert.deepEqual(outcomes, [{ success: false, errorReason: 'insufficient_funds' }, undefined, receipt]);
});

test('the official client pays the provider command', { timeout: 300_000 }, async t => {
  const workspace = createWorkspace(t), { directory, tls } = workspace, port = await freePort();
  const { mnemonic } = sdk.KeyStore.fromEntropy('42'.repeat(32));
  const payer = sdk.KeyStore.fromMnemonic(mnemonic).getKeyPair(0).getAddress().toString();
  const profile = providerProfile(directory, port), { chain, funding } = profile;
  const node = await startNode(t, tls, { requirement, dynamicPlasma: true });
  chain.rpcUrl = node.rpcUrl;
  funding.selection.holderId = payer;
  funding.pendingObservationMode = 'ORIGINAL_RPC';
  await initializeJournal(profile);
  const provider = startOperatorCommand(t, {
    cwd: installCommand(join(directory, 'provider'), 'issued-provider'),
    entry: 'src/issued-provider-cli.js', secretFlag: '--tls-fd', profile, secret: tlsFrame(tls),
  });
  assert.deepEqual((await provider.reply()).result, { status: 'LISTENING' });
  async function operate(operation, argument = null) {
    provider.send({ version: 1, id: operation, operation, argument });
    return (await provider.reply()).result;
  }

  const { profileName, operatorTrustAcknowledgement, liveAcknowledgement } = chain.selection;
  const client = new x402HTTPClient(new x402Client()
    .setSpendControls({ allowedAssets })
    .register(network, new ExactZenonScheme(new ExactZenonClient({
      mnemonic,
      operatorTrustedChainPolicy: selectOperatorTrustedTestnetPolicy(
        profileName, operatorTrustAcknowledgement, liveAcknowledgement,
      ),
      environment: { ZENON_LIVE_ACK: liveAcknowledgement, ZENON_RPC_URL: node.rpcUrl },
      salted: false,
    }))));
  const headersOf = reply => name => reply.headers[name.toLowerCase()];
  const prepare = async () => client.createPaymentPayload(
    client.getPaymentRequiredResponse(headersOf(await post(port, tls.cert, '/funding'))),
  );
  const send = paid => post(port, tls.cert, '/funding', client.encodePaymentSignatureHeader(paid));

  // A payment without the money does not use up the offer.
  node.setBalance(0n);
  const poor = await send(await prepare());
  assert.equal(poor.statusCode, 402);
  assert.equal(client.getPaymentRequiredResponse(headersOf(poor)).error, 'insufficient_payer_balance');
  assert.equal(node.published.length, 0);

  node.setBalance(BigInt(amount));
  const payment = await prepare(), { hash } = payment.payload.transaction;
  async function pay() {
    const reply = await send(payment);
    assert.equal(reply.statusCode, 202);
    return (await client.processPaymentResult(payment, headersOf(reply), reply.statusCode)).settleResponse;
  }

  // The provider publishes the payment and waits for more confirmations.
  assert.equal(await pay(), undefined);
  assert.deepEqual(node.published.map(block => block.hash), [hash]);
  node.advance(requirement.extra.minimumMomentumConfirmations);
  assert.equal((await operate('RESUME')).phase, 'SETTLED');
  // The same payment again returns its receipt and costs nothing.
  assert.deepEqual(await pay(), { success: true, payer, transaction: hash, network });
  assert.equal(node.published.length, 1);
  assert.equal((await operate('ACTIVATE', attestPayment(profile, payment))).status, 'ADMITTED');
  assert.deepEqual(await operate('CLOSE'), { status: 'CLOSED' });
  assert.deepEqual(await provider.exit, { code: 0, stderr: 'ISSUED_PROVIDER_CLOSED\n' });
});
