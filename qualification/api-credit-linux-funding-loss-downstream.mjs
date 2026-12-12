// Qualification-only adapter for the issued provider's owned HTTPS ingress.
import { createApiCreditFundingAckLossCutpoint } from './api-credit-linux-provider-contract.mjs';
import { interceptQualificationResponse, qualificationPort } from './api-credit-linux-loss-response.mjs';

const F = Object.freeze;

function fail() { throw new TypeError('API_CREDIT_LINUX_FUNDING_LOSS_DOWNSTREAM'); }

/**
 * Mount over the real application's downstream before starting the ingress.
 * The host supplies the same intake owner's synchronous row read. Only the
 * ingress-created abort capability for the selected request can stop delivery.
 * A receipt still requires independent buyer and provider process evidence.
 */
export function createApiCreditFundingAckLossDownstream(token, readBySelectionKey, downstream) {
  if (arguments.length !== 3) fail();
  const handle = qualificationPort(downstream, 'handle'), close = qualificationPort(downstream, 'close');
  const cutpoint = createApiCreditFundingAckLossCutpoint(token, readBySelectionKey);
  const selected = F(function handleSelectedFundingLoss(request, response, transport, completion) {
    if (arguments.length !== 4) fail();
    if (!cutpoint.matchesOriginal(request)) return handle(request, response, transport, completion);
    const abort = qualificationPort(transport, 'abort');
    if (!cutpoint.armOriginal(request, abort)) fail();
    const selectedResponse = interceptQualificationResponse(response, 202, body => body === 'BOUND' && cutpoint.observeBound());
    return handle(request, selectedResponse, transport, completion);
  });
  return F({ downstream: F({ handle: selected, close }), receipt: cutpoint.receipt });
}
