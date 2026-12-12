// Qualification adapter for one fixed original on the owned provider ingress.
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { types } from 'node:util';
import { canonicalJson } from '../src/canonical.js';
import { captureIssuedFundingGrantRequest } from '../src/x402-issued-funding-grant-request-binding.js';
import { apiCreditServiceCommitLossWireSelection, verifyApiCreditServiceCommitLossLedger } from './api-credit-linux-ledger-contract.mjs';
import { interceptQualificationResponse, qualificationPort } from './api-credit-linux-loss-response.mjs';

const F = Object.freeze;
const CLAIMED = new WeakSet();
const BUFFER_BYTE_LENGTH = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), 'byteLength').get;
const RESULT_BYTES = Buffer.byteLength(JSON.stringify({ ok: true, resultCode: 'sha256:' + '0'.repeat(64) }));
function fail() { throw new TypeError('API_CREDIT_LINUX_SERVICE_LOSS_DOWNSTREAM'); }
function pin(value) {
  return F({ bytes: Buffer.byteLength(value), sha256: createHash('sha256').update(value).digest('hex') });
}

function matchesOriginal(request, selected) {
  try {
    if (captureIssuedFundingGrantRequest(request, selected.routes).role !== 'SERVICE') return false;
    // The issued route has just checked the whole header vector, including
    // descriptors, bodyless framing and duplicate names.
    const raw = Object.getOwnPropertyDescriptor(request, 'rawHeaders').value;
    for (let i = 0; i < raw.length; i += 2) {
      if (raw[i].toLowerCase() === 'authorization') return raw[i + 1] === selected.authorizationHeader;
    }
  } catch { return false; }
  return false;
}

/** The actual provider writer calls end only after its completion returned.
 * Verify the settled snapshot from that same borrowed store and suppress only
 * the exact successful response. No read, send or shutdown is retried. */
export function createApiCreditServiceCommitLossDownstream(token, readSnapshot, downstream) {
  if (arguments.length !== 3 || typeof readSnapshot !== 'function'
      || types.isProxy(readSnapshot) || !Object.isFrozen(readSnapshot)) fail();
  const handle = qualificationPort(downstream, 'handle'), close = qualificationPort(downstream, 'close');
  const selected = apiCreditServiceCommitLossWireSelection(token);
  if (CLAIMED.has(token)) fail();
  CLAIMED.add(token);
  let phase = 'READY', result = null;
  const mounted = F(function handleSelectedServiceLoss(request, response, transport, completion) {
    if (arguments.length !== 4) fail();
    if (!matchesOriginal(request, selected)) return handle(request, response, transport, completion);
    if (phase !== 'READY') { phase = 'UNKNOWN'; result = null; fail(); }
    phase = 'FORWARDING';
    const abort = qualificationPort(transport, 'abort');
    const selectedResponse = interceptQualificationResponse(response, 200, body => {
      try {
        if (phase !== 'FORWARDING' || types.isProxy(body) || !Buffer.isBuffer(body)
            || Object.getPrototypeOf(body) !== Buffer.prototype || Reflect.apply(BUFFER_BYTE_LENGTH, body, []) !== RESULT_BYTES) fail();
        phase = 'CHECKING';
        const snapshot = readSnapshot();
        if (snapshot === null || typeof snapshot !== 'object' || types.isProxy(snapshot)
            || !Object.isFrozen(snapshot) || Object.getPrototypeOf(snapshot) !== Object.prototype
            || Reflect.ownKeys(snapshot).length !== 2) fail();
        const ledger = Object.getOwnPropertyDescriptor(snapshot, 'ledger');
        const execution = Object.getOwnPropertyDescriptor(snapshot, 'execution');
        if (!ledger?.enumerable || !Object.hasOwn(ledger, 'value')
            || !execution?.enumerable || !Object.hasOwn(execution, 'value')) fail();
        const observed = verifyApiCreditServiceCommitLossLedger(token, ledger.value, execution.value);
        const expected = Buffer.from(JSON.stringify({ ok: true, resultCode: observed.resultCode }), 'utf8');
        if (phase !== 'CHECKING' || !expected.equals(body)) fail();
        phase = 'STOPPING';
        if (abort() !== undefined || phase !== 'STOPPING') fail();
        result = F({ version: 1, status: 'SERVICE_COMMIT_STOP_REQUESTED', cutpointPin: selected.cutpointPin,
          ledgerObservationPin: pin(canonicalJson(observed)), responsePin: pin(expected),
          authority: 'NONE', nativeDeliveryLoss: 'NOT_ESTABLISHED', physicalResourceRelease: 'NOT_QUALIFIED' });
        phase = 'STOPPED';
        return true;
      } catch { phase = 'UNKNOWN'; result = null; fail(); }
    });
    return handle(request, selectedResponse, transport, completion);
  });
  const receipt = F(function receipt() {
    if (arguments.length !== 0 || phase !== 'STOPPED') fail();
    return result;
  });
  return F({ downstream: F({ handle: mounted, close }), receipt });
}
