import { join } from 'node:path';
import { x402Facilitator } from '@x402/core/facilitator';

import { envInt, loadDotEnv } from './env.js';
import { PaymentJournals } from './payment-journals.js';
import { DEFAULT_JOURNAL_DIRECTORY } from './settlement-journal.js';
import { ExactZenonFacilitatorScheme } from './x402-exact-zenon-facilitator-scheme.js';
import { createFacilitatorServer } from './x402-facilitator-server.js';
import { ExactZenonFacilitator } from './zenon-payment.js';
import { selectOperatorTrustedExecutionPolicy } from './zenon/operator-trusted-execution-policy-selector.js';

// The network settings are those of `npm run server`. The journal is separate,
// because two processes cannot share one.
loadDotEnv();
const { env } = process, port = envInt('FACILITATOR_PORT', 8403);
const { chainProfile, policy, rpcUrl, warning } = selectOperatorTrustedExecutionPolicy(env);
console.error(warning);
const facilitator = new x402Facilitator().register('zenon:testnet', new ExactZenonFacilitatorScheme({
  chainProfile,
  facilitator: new ExactZenonFacilitator({
    operatorTrustedChainPolicy: policy,
    rpcUrl,
    environment: env,
    separateConnections: true,
    journal: new PaymentJournals({ directory: join(DEFAULT_JOURNAL_DIRECTORY, 'facilitator') }),
  }),
}));

const server = createFacilitatorServer(facilitator);
server.listen(port, '127.0.0.1', () => console.log(`x402 facilitator listening on http://127.0.0.1:${port}`));
for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => server.close());
