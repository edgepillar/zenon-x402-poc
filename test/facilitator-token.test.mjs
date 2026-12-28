import assert from 'node:assert/strict';
import test from 'node:test';
import { HTTPFacilitatorClient } from '@x402/core/server';

import { createFacilitatorServer } from '../src/x402-facilitator-server.js';
import { createLab } from '../test-support/command-lab.mjs';
import { freePort } from '../test-support/workspace.mjs';

const supported = { kinds: [{ x402Version: 2, scheme: 'exact', network: 'zenon:testnet' }], extensions: [], signers: {} };

test('with a token, only those who have it can use the facilitator', async t => {
  const settled = [], server = createFacilitatorServer({
    getSupported: async () => supported,
    settle: async payment => {
      settled.push(payment);
      return { success: true, transaction: '1', network: 'zenon:testnet' };
    },
  }, { tokens: ['secret', 'another'] });
  await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`, body = JSON.stringify({ paymentPayload: {}, paymentRequirements: {} });
  for (const Authorization of [undefined, '', 'secret', 'Bearer', 'Bearer ', 'Bearer Secret', 'Bearer secret2', 'Basic secret', 'bearer secret', 'Bearer secret,another', 'Bearer secret, Bearer another']) {
    const headers = Authorization === undefined ? {} : { Authorization };
    for (const [path, options] of [['/supported', {}], ['/settle', { method: 'POST', body }], ['/other', {}]]) {
      const reply = await fetch(url + path, { ...options, headers });
      assert.deepEqual([reply.status, await reply.json()], [401, { error: 'unauthorized' }], `${path} ${Authorization}`);
    }
  }
  assert.equal(settled.length, 0);

  // The official client sends it.
  const headers = { Authorization: 'Bearer secret' };
  const client = new HTTPFacilitatorClient({ url, createAuthHeaders: async () => ({ supported: headers, verify: headers, settle: headers }) });
  assert.deepEqual((await client.getSupported()).kinds, supported.kinds);
  assert.equal((await client.settle({}, {})).success, true);
  assert.equal(settled.length, 1);
  // Each shop has its own.
  assert.deepEqual(await Promise.all(['Bearer another', 'Bearer other'].map(async Authorization => (await fetch(`${url}/supported`, { headers: { Authorization } })).status)), [200, 401]);
});

test('an unclear setting stops the facilitator', { timeout: 30_000 }, async t => {
  const { start } = await createLab(t), fails = async env => start('src/facilitator-cli.js', [], { FACILITATOR_PORT: String(await freePort()), ...env }).failure();
  for (const FACILITATOR_TOKEN of ['', 'one,', 'one,,two', ' ']) assert.match(await fails({ FACILITATOR_TOKEN }), /FACILITATOR_TOKEN is empty, or one of its tokens/);
  // Whoever writes "no" does not want what every other text would do.
  assert.match(await fails({ FACILITATOR_ACCEPTS_USED_PAYMENTS: 'no' }), /FACILITATOR_ACCEPTS_USED_PAYMENTS can only be "yes"/);
});
