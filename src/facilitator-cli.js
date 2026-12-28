import { envInt, loadDotEnv } from './env.js';
import { explainFailures } from './explain-failure.js';
import { createFacilitatorServer } from './x402-facilitator-server.js';
import { createZenonFacilitator } from './zenon-facilitator.js';

explainFailures();
// The network settings are those of `npm run server`. The `.env` file and the journal are
// in the folder in which the command starts.
loadDotEnv();
const port = envInt('FACILITATOR_PORT', 8403), host = process.env.FACILITATOR_HOST || '127.0.0.1';
// Shops on other computers need a token. An empty one is a mistake, and not a facilitator for everybody.
const { FACILITATOR_TOKEN: token } = process.env;
if (token === '') throw new Error('FACILITATOR_TOKEN is empty');
const server = createFacilitatorServer(createZenonFacilitator(), { token });
// Only shops in other containers need another host.
server.listen(port, host, () => console.log(`x402 facilitator listening on http://${host}:${port}`));
for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => server.close());
