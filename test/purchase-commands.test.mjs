// Runs both operator commands as their operators would: the buyer signs and sends
// one payment, the provider publishes it and sells 100 requests for it. Only the
// Zenon node and the chain attestation are synthetic. See the fixtures.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';

import { createBuyer } from '../test-support/api-credit-buyer-fixture.mjs';
import {
  REQUESTS, assertPortReleased, attestPayment, createWorkspace, freePort, initializeJournal, providerProfile,
  readChallengeHeader, readLedger, tlsFrame,
} from '../test-support/issued-provider-native-fixture.mjs';
import { installCommand, startOperatorCommand } from '../test-support/operator-command.mjs';
import { startNode } from '../test-support/synthetic-zenon-node.mjs';

test('one payment between the two commands buys 100 results', { timeout: 300_000 }, async t => {
  const workspace = createWorkspace(t), { directory, tls } = workspace, port = await freePort();
  const profile = providerProfile(directory, port), { funding } = profile;
  const node = await startNode(t, tls, { requirement: funding.terms.requirement, payer: funding.selection.holderId });
  profile.chain.rpcUrl = node.rpcUrl;
  // RESUME asks the node again until the payment has enough confirmations.
  funding.pendingObservationMode = 'ORIGINAL_RPC';
  await initializeJournal(profile);
  const start = (name, options) => startOperatorCommand(t, {
    directory, cwd: installCommand(join(directory, name), name, { addons: true }), ...options,
  });

  const provider = start('issued-provider', {
    entry: 'src/issued-provider-cli.js', secretFlag: '--tls-fd', profile, secret: tlsFrame(tls),
  });
  assert.deepEqual((await provider.reply()).result, { status: 'LISTENING' });
  async function operate(operation, argument = null) {
    provider.send({ version: 1, id: operation, operation, argument });
    return (await provider.reply()).result;
  }

  const buyer = createBuyer(workspace, profile, await readChallengeHeader(port, tls.cert), node.readPort);
  const command = start('api-credit', {
    entry: 'src/api-credit-cli.js', secretFlag: '--key-fd', profile: buyer.profile, secret: buyer.key,
  });
  async function buy(id, operation, input) {
    command.send({ version: 1, id, operation, input });
    const { outcome, result } = await command.reply();
    assert.equal(outcome, 'CALLBACK_RETURNED');
    return result;
  }

  // The buyer stores its signed payment and the grant lookup before it pays.
  const prepared = await buy('prepare', 'prepare', buyer.preparation), expectedPins = prepared.candidatePins;
  await buy('commit', 'commit', { expectedPins, originalGrantQueryProfile: buyer.grantQueryProfile(prepared) });
  assert.equal(node.published.length, 0);
  assert.equal((await buy('submit', 'submitFunding', { expectedPins })).fundingIntakeStatus, 'BOUND');
  assert.deepEqual(node.published.map(block => block.hash), [prepared.transactionHash]);

  // One confirmation is not enough. The provider's operator waits for more.
  node.advance(funding.terms.requirement.extra.minimumMomentumConfirmations);
  assert.equal((await operate('RESUME')).phase, 'SETTLED');
  const { status, grantId } = await operate('ACTIVATE', attestPayment(profile, buyer.payment(prepared)));
  assert.equal(status, 'ADMITTED');

  await buy('handoff', 'handoff', buyer.handoff(prepared, grantId));
  const results = [];
  for (let index = 0; index < REQUESTS; index += 1) {
    const id = `request.${index}`;
    const { replayed, resultCode } = await buy(id, 'submitService', buyer.request(grantId, id));
    assert.equal(replayed, false);
    results.push(resultCode);
  }
  assert.equal(new Set(results).size, REQUESTS);
  const again = await buy('again', 'replayService', buyer.request(grantId, 'request.0'));
  assert.deepEqual([again.replayed, again.newDispatchRequested, again.resultCode], [true, false, results[0]]);

  command.send({ version: 1, id: 'last', operation: 'close', input: {} });
  assert.deepEqual(await command.exit, { code: 0, stderr: 'API_CREDIT_OPERATOR_CLOSED\n' });
  assert.deepEqual(await operate('CLOSE'), { status: 'CLOSED' });
  assert.deepEqual(await provider.exit, { code: 0, stderr: 'ISSUED_PROVIDER_CLOSED\n' });
  await assertPortReleased(port);

  const { grants, requests } = readLedger(profile).ledger.state;
  assert.deepEqual(grants.map(grant => [grant.grantId, grant.consumedUnits, grant.heldUnits]), [[grantId, REQUESTS, 0]]);
  assert.equal(requests.length, REQUESTS);
  assert.equal(node.published.length, 1);
});
