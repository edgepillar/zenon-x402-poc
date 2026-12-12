// Provider qualification only. The native listener supplies the selected
// request's existing transport capability and the borrowed committed snapshot.
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { types } from 'node:util';
import { prepareApiCreditSignerServiceCommitLoss } from './api-credit-linux-signer-contract.mjs';

const F = Object.freeze;
const CLAIMED = new WeakSet();
const bufferByteLength = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), 'byteLength').get;
const resultBytes = Buffer.byteLength(JSON.stringify({ ok: true, resultCode: 'sha256:' + '0'.repeat(64) }));
function fail() { throw new TypeError('API_CREDIT_LINUX_SERVICE_LOSS_DOWNSTREAM'); }

function callable(fn) {
  return typeof fn === 'function' && !types.isProxy(fn) && Object.isFrozen(fn);
}

function port(value, name) {
  if (value === null || typeof value !== 'object' || types.isProxy(value)
      || !Object.isFrozen(value) || Object.getPrototypeOf(value) !== Object.prototype) fail();
  const d = Object.getOwnPropertyDescriptor(value, name);
  if (!d?.enumerable || !Object.hasOwn(d, 'value') || !callable(d.value)) fail();
  return d.value;
}

/** Suppress one selected success only after its exact committed result is
 * observed. The receipt records a requested stop, separate from a buyer exit. */
export function createApiCreditServiceCommitLossDownstream(token, readSnapshot, downstream) {
  if (arguments.length !== 3 || !callable(readSnapshot)) fail();
  const handle = port(downstream, 'handle');
  const close = port(downstream, 'close');
  const selected = prepareApiCreditSignerServiceCommitLoss(token);
  if (CLAIMED.has(token)) fail();
  CLAIMED.add(token);
  let phase = 'READY';
  let receipt;
  let downstreamReturned = false;

  const mounted = F(function handleSelectedServiceLoss(request, response, transport, completion) {
    if (arguments.length !== 4) fail();
    if (!selected.matchesOriginal(request)) return handle(request, response, transport, completion);
    if (phase !== 'READY') { phase = 'UNKNOWN'; receipt = undefined; fail(); }
    phase = 'FORWARDING';
    let status;
    let ended = false;
    let stopEntered = false;
    try {
      const abort = port(transport, 'abort');
      const heldResponse = F({
        get destroyed() { return response.destroyed; },
        get writableEnded() { return ended || response.writableEnded; },
        set statusCode(value) {
          if (phase !== 'FORWARDING' || ended || status !== undefined || !Number.isInteger(value) || value < 100 || value > 599) fail();
          status = value;
          if (status !== 200) response.statusCode = value;
        },
        setHeader(name, value) {
          if (phase !== 'FORWARDING' || ended || status === undefined) fail();
          if (status !== 200) return response.setHeader(name, value);
        },
        end(body) {
          if (phase !== 'FORWARDING' || ended || status === undefined) fail();
          ended = true;
          if (status !== 200) {
            phase = 'REFUSED';
            return response.end(body);
          }
          try {
            if (response.destroyed || response.writableEnded
                || types.isProxy(body) || !Buffer.isBuffer(body) || Object.getPrototypeOf(body) !== Buffer.prototype
                || Reflect.apply(bufferByteLength, body, []) !== resultBytes) fail();
            phase = 'CHECKING';
            const observed = selected.verifySnapshot(readSnapshot());
            const expected = Buffer.from(JSON.stringify({ ok: true, resultCode: observed.resultCode }));
            if (phase !== 'CHECKING' || !expected.equals(body)) fail();
            phase = 'STOPPING';
            stopEntered = true;
            if (abort() !== undefined || phase !== 'STOPPING') fail();
            receipt = F({ version: 1, status: 'SERVICE_COMMIT_STOP_REQUESTED',
              commandPin: selected.commandPin, ledgerSelectionDigest: observed.selectionDigest,
              revision: observed.revision, ledgerDigest: observed.ledgerDigest, executionDigest: observed.executionDigest,
              responsePin: F({ bytes: expected.length, sha256: createHash('sha256').update(expected).digest('hex') }),
              authority: 'NONE', nativeDeliveryLoss: 'NOT_ESTABLISHED' });
            phase = 'STOP_REQUESTED';
          } catch { phase = 'UNKNOWN'; receipt = undefined; fail(); }
        },
        destroy() {
          // The writer's ordinary cleanup may use the same transport. It
          // cannot repeat an already-entered stop with an uncertain result.
          phase = 'UNKNOWN';
          receipt = undefined;
          if (stopEntered) return;
          stopEntered = true;
          return response.destroy();
        },
      });
      if (handle(request, heldResponse, transport, completion) !== undefined) fail();
      downstreamReturned = true;
    } catch { phase = 'UNKNOWN'; receipt = undefined; fail(); }
  });
  return F({
    downstream: F({ handle: mounted, close }),
    receipt: F(function readReceipt() {
      if (arguments.length !== 0 || !downstreamReturned || phase !== 'STOP_REQUESTED') fail();
      return receipt;
    }),
  });
}
