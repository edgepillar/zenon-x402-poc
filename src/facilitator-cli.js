import { envInt, loadDotEnv } from './env.js';
import { explainFailures } from './explain-failure.js';
import { createFacilitatorServer } from './x402-facilitator-server.js';
import { createZenonFacilitator } from './zenon-facilitator.js';

explainFailures();
// The network settings are those of `npm run server`. The `.env` file and the journal are
// in the folder in which the command starts.
loadDotEnv();
const port = envInt('FACILITATOR_PORT', 8403), server = createFacilitatorServer(createZenonFacilitator());
server.listen(port, '127.0.0.1', () => console.log(`x402 facilitator listening on http://127.0.0.1:${port}`));
for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => server.close());
