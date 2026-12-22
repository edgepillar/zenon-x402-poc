// Reopens a recorded provider in its own process and repeats original requests.
// The parent supplies the exact earlier headers. This process signs nothing.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { SERVICE_CREDIT_HTTP_PATH } from '../src/service-credit-http.js';
import { assertCleanClose, createProvider, post, readTls } from './issued-provider-native-fixture.mjs';

const { profile, port, material, funding, originals, unknown } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const tls = readTls(material);
const { application, calls } = createProvider(profile, tls);
const send = authorization => post(port, tls.cert, SERVICE_CREDIT_HTTP_PATH, { Authorization: authorization });

try {
  assert.deepEqual(await application.start(), { status: 'LISTENING' });

  // A restarted provider has no challenge for a new payment, but it still
  // recognizes the payment that it recorded.
  assert.equal((await post(port, tls.cert, '/funding')).statusCode, 503);
  const replayedFunding = await post(port, tls.cert, '/funding', funding);
  assert.deepEqual([replayedFunding.statusCode, replayedFunding.body], [202, 'BOUND']);

  // No request is served until the operator admits the original grant.
  assert.equal((await send(originals[0].authorization)).statusCode, 503);
  assert.equal(application.inspectOriginalCommittedServiceGrant().status, 'RECORDED');
  const admission = application.admitOriginalCommittedServiceGrant();
  assert.equal(admission.status, 'ADMITTED');

  for (const { authorization, body } of originals) {
    const reply = await send(authorization);
    assert.deepEqual([reply.statusCode, reply.body], [200, body]);
  }
  assert.equal((await send(unknown)).statusCode, 503);
  await assertCleanClose(application, port);
  process.stdout.write(JSON.stringify({ grantId: admission.grantId, replayed: originals.length, calls }));
} finally {
  await application.close().catch(() => {});
}
