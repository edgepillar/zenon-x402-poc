import { mkdirSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { x402Facilitator } from '@x402/core/facilitator';

import { PaymentJournals } from './payment-journals.js';
import { keepSdkQuiet } from './quiet-sdk.js';
import { readRefunds } from './refunds.js';
import { ExactZenonFacilitatorScheme } from './x402-exact-zenon-facilitator-scheme.js';
import { ExactZenonFacilitator } from './zenon-payment.js';
import { readNetwork } from './network-settings.js';

/**
 * Zenon for an `x402Facilitator` that also serves other networks. It needs no wallet.
 *
 * The settings of the network come from `environment`, as for `npm run server`. `folder`
 * remembers the used payments. Copies of a program on one computer have to share it.
 * `onProblem` gets a sentence about a problem that no buyer can solve, such as a node that does
 * not answer. By default it goes to the error output.
 */
export function createZenonFacilitatorScheme({
  environment = process.env, folder = resolve('.runtime', 'facilitator'), onProblem,
} = {}) {
  const { chainProfile, policy, rpcUrl, warning } = readNetwork(environment);
  process.emitWarning(warning.replace(/^Warning: /, ''));
  // It is done long before the first payment.
  keepSdkQuiet();
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const directory = realpathSync(folder);
  return new ExactZenonFacilitatorScheme({
    chainProfile, onProblem, wentBack: transaction => readRefunds(directory).has(transaction),
    facilitator: new ExactZenonFacilitator({
      operatorTrustedChainPolicy: policy, rpcUrl, environment, separateConnections: true, asksAhead: true,
      journal: new PaymentJournals({ directory, allowedRoot: directory }),
    }),
  });
}

/**
 * Checks payments and sends them to the network. Give it to an `x402ResourceServer` in the
 * same program, in the place of an `HTTPFacilitatorClient`. It takes the options of
 * `createZenonFacilitatorScheme`. If several programs sell the same resource, let them share
 * the facilitator of `src/facilitator-cli.js`.
 */
export function createZenonFacilitator(options) {
  const facilitator = new x402Facilitator().register('zenon:testnet', createZenonFacilitatorScheme(options));
  return {
    getSupported: async () => facilitator.getSupported(),
    verify: (payment, requirements) => facilitator.verify(payment, requirements),
    settle: (payment, requirements) => facilitator.settle(payment, requirements),
  };
}
