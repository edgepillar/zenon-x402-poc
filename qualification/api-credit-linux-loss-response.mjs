// Qualification-only response ownership for one deliberately withheld result.
import { types } from 'node:util';

const F = Object.freeze;
function fail() { throw new TypeError('API_CREDIT_LINUX_LOSS_RESPONSE'); }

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

export function createApiCreditLossResponseDownstream(downstream, selectedStatus, matchesOriginal, observe) {
  if (arguments.length !== 4 || ![200, 202].includes(selectedStatus) || !callable(matchesOriginal) || !callable(observe)) fail();
  const handle = port(downstream, 'handle');
  const close = port(downstream, 'close');
  let phase = 'READY';
  let receipt;
  let downstreamReturned = false;

  const mounted = F(function handleSelectedLoss(request, response, transport, completion) {
    if (arguments.length !== 4) fail();
    if (!matchesOriginal(request)) return handle(request, response, transport, completion);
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
          if (status !== selectedStatus) response.statusCode = value;
        },
        setHeader(name, value) {
          if (phase !== 'FORWARDING' || ended || status === undefined) fail();
          if (status !== selectedStatus) return response.setHeader(name, value);
        },
        end(body) {
          if (phase !== 'FORWARDING' || ended || status === undefined) fail();
          ended = true;
          if (status !== selectedStatus) {
            phase = 'REFUSED';
            return response.end(body);
          }
          try {
            if (response.destroyed || response.writableEnded) fail();
            phase = 'CHECKING';
            const verified = observe(body);
            if (phase !== 'CHECKING') fail();
            phase = 'STOPPING';
            stopEntered = true;
            if (abort() !== undefined || phase !== 'STOPPING') fail();
            receipt = verified;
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
