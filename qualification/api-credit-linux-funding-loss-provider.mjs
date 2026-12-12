// Fixed Linux qualification entry for losing the original BOUND reply.
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { canonicalJson } from '../src/canonical.js';
import { captureApiCreditFundingAckLossProviderSelection } from './api-credit-linux-provider-contract.mjs';
import { createApiCreditFundingAckLossDownstream } from './api-credit-linux-funding-loss-downstream.mjs';
import { createApiCreditLossProviderPorts, runApiCreditLossProvider } from './api-credit-linux-service-loss-provider.mjs';

export function createApiCreditFundingLossProviderPorts(text) {
  if (arguments.length !== 1 || typeof text !== 'string' || Buffer.byteLength(text) > 524288)
    throw new TypeError('API_CREDIT_LINUX_FUNDING_LOSS_PROVIDER');
  const input = JSON.parse(text);
  const selection = captureApiCreditFundingAckLossProviderSelection(input);
  if (canonicalJson(input) + '\n' !== text) throw new TypeError('API_CREDIT_LINUX_FUNDING_LOSS_PROVIDER');
  return createApiCreditLossProviderPorts(input.providerProfile, (read, downstream) =>
    createApiCreditFundingAckLossDownstream(selection, read, downstream));
}

if (import.meta.main) {
  try { await runApiCreditLossProvider(process.argv.slice(2), createApiCreditFundingLossProviderPorts, true); }
  catch {
    process.stderr.write('ISSUED_PROVIDER_HELD\n');
    process.exitCode = 4;
  }
}
