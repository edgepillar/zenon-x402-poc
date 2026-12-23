import { mkdirSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { x402Facilitator } from '@x402/core/facilitator';

import { PaymentJournals } from './payment-journals.js';
import { ExactZenonFacilitatorScheme } from './x402-exact-zenon-facilitator-scheme.js';
import { ExactZenonFacilitator } from './zenon-payment.js';
import { selectOperatorTrustedExecutionPolicy } from './zenon/operator-trusted-execution-policy-selector.js';

/**
 * Checks payments and sends them to the network. Give it to an `x402ResourceServer` in the
 * same program, in the place of an `HTTPFacilitatorClient`. It needs no wallet.
 *
 * The settings of the network come from `environment`, as for `npm run server`. `folder`
 * remembers the used payments, and only one program may use it. If several programs sell the
 * same resource, let them share the facilitator of `src/facilitator-cli.js`.
 */
export function createZenonFacilitator({ environment = process.env, folder = resolve('.runtime', 'facilitator') } = {}) {
  const { chainProfile, policy, rpcUrl, warning } = selectOperatorTrustedExecutionPolicy(environment);
  process.emitWarning(warning.replace(/^Warning: /, ''));
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const directory = realpathSync(folder);
  const facilitator = new x402Facilitator().register('zenon:testnet', new ExactZenonFacilitatorScheme({
    chainProfile,
    facilitator: new ExactZenonFacilitator({
      operatorTrustedChainPolicy: policy, rpcUrl, environment, separateConnections: true,
      journal: new PaymentJournals({ directory, allowedRoot: directory }),
    }),
  }));
  return {
    getSupported: async () => facilitator.getSupported(),
    verify: (payment, requirements) => facilitator.verify(payment, requirements),
    settle: (payment, requirements) => facilitator.settle(payment, requirements),
  };
}
