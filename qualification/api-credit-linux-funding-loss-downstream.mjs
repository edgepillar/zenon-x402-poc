// Qualification adapter for one already committed original funding response.
import { types } from 'node:util';
import { prepareApiCreditFundingAckLossCutpoint } from './api-credit-linux-provider-contract.mjs';
import { createApiCreditLossResponseDownstream } from './api-credit-linux-loss-response.mjs';

const F = Object.freeze;
function fail() { throw new TypeError('API_CREDIT_LINUX_FUNDING_LOSS_DOWNSTREAM'); }

export function createApiCreditFundingAckLossDownstream(token, readSnapshot, downstream) {
  if (arguments.length !== 3 || typeof readSnapshot !== 'function' || types.isProxy(readSnapshot)
      || !Object.isFrozen(readSnapshot)) fail();
  const selected = prepareApiCreditFundingAckLossCutpoint(token);
  return createApiCreditLossResponseDownstream(downstream, 202, selected.matchesOriginal, F(body => {
    if (body !== 'BOUND') fail();
    return selected.verifySnapshot(readSnapshot());
  }));
}
