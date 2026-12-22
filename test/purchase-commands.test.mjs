// Runs the operator commands as their operators would: the buyer signs and sends
// one payment, the provider publishes it, its observer attests the inclusion and
// the provider sells 100 requests. Only the Zenon node is synthetic. See the
// fixtures.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { createIssuedProviderAuthorityRecord } from '../src/issued-provider-observer.js';

import { createBuyer } from '../test-support/api-credit-buyer-fixture.mjs';
import {
  REQUESTS, assertPortReleased, createWorkspace, freePort, initializeJournal, providerProfile,
  readChallengeHeader, readLedger, tlsFrame,
} from '../test-support/issued-provider-native-fixture.mjs';
import { installCommand, startOperatorCommand } from '../test-support/operator-command.mjs';
import { startNode } from '../test-support/synthetic-zenon-node.mjs';

const OBSERVER = fileURLToPath(new URL('../src/issued-provider-observer-cli.js', import.meta.url));

test('one payment between the operator commands buys 100 results', { timeout: 300_000 }, async t => {
  const workspace = createWorkspace(t), { directory, tls } = workspace, port = await freePort();
  const profile = providerProfile(directory, port), { chain, funding, offer } = profile, { requirement } = funding.terms;
  const node = await startNode(t, tls, { requirement, payer: funding.selection.holderId });
  chain.rpcUrl = node.rpcUrl;
  // The attestation key belongs to the observer. The provider knows its public record.
  const { privateKey: attestationKey } = generateKeyPairSync('ed25519');
  funding.authorityRecord = createIssuedProviderAuthorityRecord({
    providerId: offer.providerId,
    attestationKey,
    network: requirement.network,
    chainProfile: requirement.extra.zenonChain,
    minimumConfirmations: requirement.extra.minimumMomentumConfirmations,
    checkpoint: node.checkpoint(),
    rpcUrl: chain.rpcUrl,
    rpcTimeoutMs: chain.rpcTimeoutMs,
  });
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
  node.advance(requirement.extra.minimumMomentumConfirmations);
  assert.equal((await operate('RESUME')).phase, 'SETTLED');
  // The observer stays three momentums behind the newest one.
  node.advance(3);
  const observerFiles = ['provider.json', 'attestation-key.pem'].map(name => join(directory, name));
  writeFileSync(observerFiles[0], JSON.stringify(profile), { mode: 0o600 });
  writeFileSync(observerFiles[1], attestationKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
  const { stdout } = await promisify(execFile)(process.execPath, [OBSERVER, ...observerFiles, '60']);
  const { status, grantId } = await operate('ACTIVATE', JSON.parse(stdout));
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
