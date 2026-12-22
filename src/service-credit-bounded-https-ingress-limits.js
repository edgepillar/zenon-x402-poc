import { types as utilTypes } from 'node:util';

const F = Object.freeze, D = Object.getOwnPropertyDescriptor, P = Object.getPrototypeOf;
const K = Reflect.ownKeys, O = Object.hasOwn, DEFINE = Object.defineProperty;
const PROXY = utilTypes.isProxy, INTEGER = Number.isSafeInteger, OBJECT = Object.prototype;
const MAX_INTEGER = Number.MAX_SAFE_INTEGER;

const FIELDS = F([
  'maxHeaderBytes', 'maxHeaderCount', 'maxConcurrentSockets', 'maxConnectionStarts',
  'maxConcurrentRequests', 'maxRequestStarts', 'tlsHandshakeDeadlineMs', 'headerDeadlineMs',
  'requestResponseDeadlineMs', 'idleSocketDeadlineMs', 'startDeadlineMs', 'closeGraceMs',
  'metricsCounterLimit',
]);
// The only optional field. It renews both start budgets after each period.
const PERIOD = 'startPeriodMs', PERIODIC_FIELDS = F([...FIELDS, PERIOD]);
const BOUNDS = F([
  F([512, 65536]), F([1, 256]), F([1, 10000]), F([1, 1000000]),
  F([1, 10000]), F([1, 1000000]), F([1, 60000]), F([1, 60000]),
  F([1, 60000]), F([1, 60000]), F([1, 60000]), F([1, 60000]), F([1, MAX_INTEGER]),
  F([1000, 86400000]),
]);

/**
 * Shared DATA-only admission for the actual native ingress and its host.
 * Preserve the ingress's existing exact fields, numeric ceilings and budget
 * relationships. Return a detached frozen snapshot, or null without invoking
 * a getter, Proxy trap, coercion or callback. No SQL, SDK, timer or network.
 * A valid limit record is not native execution or resource/OS authority.
 *
 * Without a start period the start budgets cover the whole process. With one
 * the process can outlive any count, so its counters must not run out first.
 */
export function captureServiceCreditBoundedHttpsIngressLimits(value) {
  if (arguments.length !== 1) return null;
  try {
    if (value === null || typeof value !== 'object' || PROXY(value) || P(value) !== OBJECT) return null;
    const periodic = O(value, PERIOD), fields = periodic ? PERIODIC_FIELDS : FIELDS;
    if (K(value).length !== fields.length) return null;
    const result = {};
    for (let i = 0; i < fields.length; i++) {
      const key = fields[i], d = D(value, key), bound = BOUNDS[i];
      if (!d || !O(d, 'value') || !d.enumerable || !INTEGER(d.value)
          || d.value < bound[0] || d.value > bound[1]) return null;
      DEFINE(result, key, { value: d.value, enumerable: true });
    }
    if (result.maxConcurrentRequests > result.maxConcurrentSockets
        || result.maxConnectionStarts < result.maxConcurrentSockets
        || result.maxRequestStarts < result.maxConcurrentRequests
        || result.maxRequestStarts > result.maxConnectionStarts
        || result.headerDeadlineMs > result.requestResponseDeadlineMs
        || result.requestResponseDeadlineMs > result.closeGraceMs
        || result.tlsHandshakeDeadlineMs > result.idleSocketDeadlineMs
        || (periodic && result.metricsCounterLimit !== MAX_INTEGER)
        || result.metricsCounterLimit < result.maxConnectionStarts + result.maxRequestStarts + 32) return null;
    return F(result);
  } catch { return null; }
}
