// Qualification adapter for the selected service result.
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { types } from 'node:util';
import { prepareApiCreditSignerServiceCommitLoss } from './api-credit-linux-signer-contract.mjs';
import { createApiCreditLossResponseDownstream } from './api-credit-linux-loss-response.mjs';

const F = Object.freeze;
const CLAIMED = new WeakSet();
const bufferByteLength = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), 'byteLength').get;
const resultBytes = Buffer.byteLength(JSON.stringify({ ok: true, resultCode: 'sha256:' + '0'.repeat(64) }));
function fail() { throw new TypeError('API_CREDIT_LINUX_SERVICE_LOSS_DOWNSTREAM'); }

export function createApiCreditServiceCommitLossDownstream(token, readSnapshot, downstream) {
  if (arguments.length !== 3 || typeof readSnapshot !== 'function' || types.isProxy(readSnapshot)
      || !Object.isFrozen(readSnapshot)) fail();
  const selected = prepareApiCreditSignerServiceCommitLoss(token);
  if (CLAIMED.has(token)) fail();
  CLAIMED.add(token);
  return createApiCreditLossResponseDownstream(downstream, 200, selected.matchesOriginal, F(body => {
    if (types.isProxy(body) || !Buffer.isBuffer(body) || Object.getPrototypeOf(body) !== Buffer.prototype
        || Reflect.apply(bufferByteLength, body, []) !== resultBytes) fail();
    const observed = selected.verifySnapshot(readSnapshot());
    const expected = Buffer.from(JSON.stringify({ ok: true, resultCode: observed.resultCode }));
    if (!expected.equals(body)) fail();
    return F({ version: 1, status: 'SERVICE_COMMIT_STOP_REQUESTED', commandPin: selected.commandPin,
      ledgerSelectionDigest: observed.selectionDigest, revision: observed.revision,
      ledgerDigest: observed.ledgerDigest, executionDigest: observed.executionDigest,
      responsePin: F({ bytes: expected.length, sha256: createHash('sha256').update(expected).digest('hex') }),
      authority: 'NONE', nativeDeliveryLoss: 'NOT_ESTABLISHED' });
  }));
}
