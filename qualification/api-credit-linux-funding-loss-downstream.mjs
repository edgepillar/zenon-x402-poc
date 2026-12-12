// Qualification-only adapter for the issued provider's owned HTTPS ingress.
import { types } from 'node:util';
import { createApiCreditFundingAckLossCutpoint } from './api-credit-linux-provider-contract.mjs';

const F = Object.freeze;

function fail() { throw new TypeError('API_CREDIT_LINUX_FUNDING_LOSS_DOWNSTREAM'); }

function ownFunction(record, name) {
  if (record === null || typeof record !== 'object' || types.isProxy(record)
      || !Object.isFrozen(record) || Object.getPrototypeOf(record) !== Object.prototype) fail();
  const property = Object.getOwnPropertyDescriptor(record, name);
  if (!property?.enumerable || !Object.hasOwn(property, 'value') || typeof property.value !== 'function'
      || types.isProxy(property.value) || !Object.isFrozen(property.value)) fail();
  return property.value;
}

// The application writer selects the response status before setting headers.
// Other statuses go to the real response. For 202, both headers and body stay
// local until the exact BOUND result triggers the owned connection abort.
function selectResponse(response, observeBound) {
  let status, ended = false;
  return F({
    get destroyed() { return response.destroyed; },
    get writableEnded() { return ended || response.writableEnded; },
    set statusCode(value) {
      if (ended || status !== undefined) fail();
      status = value;
      if (status !== 202) response.statusCode = value;
    },
    setHeader(name, value) {
      if (ended || status === undefined) fail();
      if (status !== 202) return response.setHeader(name, value);
    },
    end(body) {
      if (ended || status === undefined) fail();
      ended = true;
      if (status !== 202) return response.end(body);
      if (body !== 'BOUND' || observeBound() !== true) fail();
    },
  });
}

/**
 * Mount over the real application's downstream before starting the ingress.
 * The host supplies the same intake owner's synchronous row read. Only the
 * ingress-created abort capability for the selected request can stop delivery.
 * A receipt still requires independent buyer and provider process evidence.
 */
export function createApiCreditFundingAckLossDownstream(token, readBySelectionKey, downstream) {
  if (arguments.length !== 3) fail();
  const handle = ownFunction(downstream, 'handle'), close = ownFunction(downstream, 'close');
  const cutpoint = createApiCreditFundingAckLossCutpoint(token, readBySelectionKey);
  const selected = F(function handleSelectedFundingLoss(request, response, transport, completion) {
    if (arguments.length !== 4) fail();
    if (!cutpoint.matchesOriginal(request)) return handle(request, response, transport, completion);
    const abort = ownFunction(transport, 'abort');
    if (!cutpoint.armOriginal(request, abort)) fail();
    return handle(request, selectResponse(response, cutpoint.observeBound), transport, completion);
  });
  return F({ downstream: F({ handle: selected, close }), receipt: cutpoint.receipt });
}
