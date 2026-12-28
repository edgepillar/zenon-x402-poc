import { envInt, loadDotEnv } from './env.js';
import { explainFailures } from './explain-failure.js';
import { createFacilitatorServer } from './x402-facilitator-server.js';
import { acceptUsedPayments } from './x402-paid-replies.js';
import { createZenonFacilitator } from './zenon-facilitator.js';

explainFailures();
// The network settings are those of `npm run server`. The `.env` file and the journal are
// in the folder in which the command starts.
loadDotEnv();
const port = envInt('FACILITATOR_PORT', 8403), host = process.env.FACILITATOR_HOST || '127.0.0.1';
// Shops on other computers need a token, and each can have its own. An empty one is a mistake, and not a facilitator
// for everybody.
const { FACILITATOR_TOKEN: list, FACILITATOR_ACCEPTS_USED_PAYMENTS: acceptsUsed } = process.env, tokens = list?.split(',').map(token => token.trim());
if (tokens?.includes('')) throw new Error('FACILITATOR_TOKEN is empty, or one of its tokens');
if (!['', 'yes', undefined].includes(acceptsUsed)) throw new Error('FACILITATOR_ACCEPTS_USED_PAYMENTS can only be "yes"');
// Only for shops that keep their replies. Any other one would sell twice for one payment.
const facilitator = acceptsUsed ? acceptUsedPayments(createZenonFacilitator()) : createZenonFacilitator();
const server = createFacilitatorServer(facilitator, { tokens });
// Only shops in other containers need another host.
server.listen(port, host, () => console.log(`x402 facilitator listening on http://${host}:${port}`));
for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => server.close());
