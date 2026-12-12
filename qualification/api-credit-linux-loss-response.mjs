// Qualification response façade. A selected status remains off the original
// response while its exact result is checked at the writer's end boundary.
import { types } from 'node:util';

const F = Object.freeze;
function fail() { throw new TypeError('API_CREDIT_LINUX_LOSS_RESPONSE'); }

export function qualificationPort(record, name) {
  if (record === null || typeof record !== 'object' || types.isProxy(record)
      || !Object.isFrozen(record) || Object.getPrototypeOf(record) !== Object.prototype) fail();
  const property = Object.getOwnPropertyDescriptor(record, name);
  if (!property?.enumerable || !Object.hasOwn(property, 'value')) fail();
  const fn = property.value;
  if (typeof fn !== 'function' || types.isProxy(fn) || !Object.isFrozen(fn)) fail();
  return fn;
}

export function interceptQualificationResponse(response, selectedStatus, observeSelected) {
  let status, ended = false;
  return F({
    get destroyed() { return response.destroyed; },
    get writableEnded() { return ended || response.writableEnded; },
    set statusCode(value) {
      if (ended || status !== undefined) fail();
      status = value;
      if (status !== selectedStatus) response.statusCode = value;
    },
    setHeader(name, value) {
      if (ended || status === undefined) fail();
      if (status !== selectedStatus) return response.setHeader(name, value);
    },
    end(body) {
      if (ended || status === undefined) fail();
      ended = true;
      if (status !== selectedStatus) return response.end(body);
      if (response.destroyed || response.writableEnded || observeSelected(body) !== true) fail();
    },
  });
}
