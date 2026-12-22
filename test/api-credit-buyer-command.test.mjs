// Runs the buyer command as an operator would: its own process, four pipes and
// the real package admission. It reads a synthetic chain, signs one payment and
// uses the grant at the native provider. See the fixtures for what is synthetic.
import assert from 'node:assert/strict';
import { cpSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { createBuyer } from '../test-support/api-credit-buyer-fixture.mjs';
import {
  REQUESTS, activateFunding, assertCleanClose, createProvider, createWorkspace, freePort, providerProfile,
  readChallengeHeader, readLedger,
} from '../test-support/issued-provider-native-fixture.mjs';
import { ROOT, installCatalog, startOperatorCommand } from '../test-support/operator-command.mjs';

/** The cataloged files and the optional native addons that npm also installs. */
function install(directory) {
  installCatalog('src/api-credit-module-catalog.json', [
    'src/api-credit-native-package-admission.js', 'src/api-credit-module-source-guard.js',
  ], directory);
  for (const name of ['bufferutil', 'utf-8-validate', 'node-gyp-build']) {
    const path = join('node_modules', name);
    if (existsSync(join(ROOT, path))) cpSync(join(ROOT, path), join(directory, path), { recursive: true });
  }
  return directory;
}

test('the buyer command pays once, gets 100 results and closes', { timeout: 300_000 }, async t => {
  const workspace = createWorkspace(t), { directory, tls } = workspace, port = await freePort();
  const profile = providerProfile(directory, port), { application, calls } = createProvider(profile, tls);
  t.after(() => application.close().catch(() => {}));
  assert.deepEqual(await application.start(), { status: 'LISTENING' });
  const buyer = await createBuyer(t, workspace, profile, await readChallengeHeader(port, tls.cert));
  const command = startOperatorCommand(t, {
    directory, cwd: install(join(directory, 'installation')), entry: 'src/api-credit-cli.js', secretFlag: '--key-fd',
    profile: buyer.profile, secret: buyer.key,
  });
  async function ask(id, operation, input) {
    command.send({ version: 1, id, operation, input });
    const reply = await command.reply();
    assert.deepEqual([reply.id, reply.outcome], [id, 'CALLBACK_RETURNED']);
    return reply.result;
  }

  // The buyer stores its signed payment and the grant lookup before it pays.
  const prepared = await ask('prepare', 'prepare', buyer.preparation), expectedPins = prepared.candidatePins;
  assert.deepEqual(calls, { verify: 0, settle: 0, observe: 0 });
  await ask('commit', 'commit', { expectedPins, originalGrantQueryProfile: buyer.grantQueryProfile(prepared) });
  assert.equal((await ask('submit', 'submitFunding', { expectedPins })).fundingIntakeStatus, 'BOUND');
  assert.deepEqual(calls, { verify: 1, settle: 1, observe: 0 });

  // The provider attests the payment and activates the grant. The buyer looks
  // it up itself before it sends a request.
  const { grantId } = await activateFunding(application, profile, buyer.payment(prepared));
  await ask('handoff', 'handoff', buyer.handoff(prepared, grantId));
  const results = [];
  for (let index = 0; index < REQUESTS; index += 1) {
    const id = `request.${index}`;
    const { replayed, resultCode } = await ask(id, 'submitService', buyer.request(grantId, id));
    assert.equal(replayed, false);
    results.push(resultCode);
  }
  assert.equal(new Set(results).size, REQUESTS);
  const again = await ask('again', 'replayService', buyer.request(grantId, 'request.0'));
  assert.deepEqual([again.replayed, again.newDispatchRequested, again.resultCode], [true, false, results[0]]);
  command.send({ version: 1, id: 'last', operation: 'close', input: {} });
  assert.deepEqual(await command.exit, { code: 0, stderr: 'API_CREDIT_OPERATOR_CLOSED\n' });

  await assertCleanClose(application, port);
  const { grants, requests } = readLedger(profile).ledger.state;
  assert.deepEqual(grants.map(grant => [grant.grantId, grant.consumedUnits, grant.heldUnits]), [[grantId, REQUESTS, 0]]);
  assert.equal(requests.length, REQUESTS);
});
