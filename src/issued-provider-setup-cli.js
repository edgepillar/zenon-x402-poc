import { readFileSync } from 'node:fs';

import { loadDotEnv } from './env.js';
import { setUpIssuedProvider } from './issued-provider-setup.js';
import { createZenonFundingWebSocketReadTransportOwner } from './service-credit-zenon-funding-websocket-read-transport-owner.js';
import { selectOperatorTrustedExecutionPolicy } from './zenon/operator-trusted-execution-policy-selector.js';

const USAGE = 'usage: node src/issued-provider-setup-cli.js <settings file> <new directory>';
const RPC_TIMEOUT_MS = 15_000;

/** The network settings are those of `npm run server`, with the same acknowledgements. */
function selectChain(env) {
  const { chainProfile, epochEventId, profileName, rpcUrl = env.ZENON_RPC_URL } = selectOperatorTrustedExecutionPolicy(env);
  return {
    chainProfile: { ...chainProfile },
    rpcUrl,
    rpcTimeoutMs: RPC_TIMEOUT_MS,
    selection: {
      profileName,
      operatorTrustAcknowledgement: env.ZENON_OPERATOR_TRUST_ACK,
      liveAcknowledgement: env.ZENON_LIVE_ACK,
      ...epochEventId === undefined ? {} : {
        eventId: epochEventId, rpcEndpoint: rpcUrl, wssAcknowledgement: env.ZENON_DYNAMIC_PLASMA_WSS_ACK,
      },
    },
  };
}

async function readCheckpoint({ rpcUrl, rpcTimeoutMs }) {
  const node = createZenonFundingWebSocketReadTransportOwner({ rpcUrl, timeoutMs: rpcTimeoutMs });
  try {
    const request = Object.freeze({ method: 'ledger.getFrontierMomentum', params: Object.freeze([]) });
    const { height, hash } = JSON.parse(await node.transport.callRead(request));
    return { height, hash };
  } finally { await node.close(); }
}

try {
  const [settingsPath, directory] = process.argv.slice(2);
  if (directory === undefined) throw new Error(USAGE);
  loadDotEnv();
  const settings = JSON.parse(readFileSync(settingsPath, 'utf8')), chain = selectChain(process.env);
  const created = await setUpIssuedProvider({ directory, settings, chain, checkpoint: await readCheckpoint(chain) });
  console.log(`Created ${created.directory}. Give the buyer its file offer.json.`);
} catch (error) {
  console.error(`Setup stopped: ${error.message}`);
  process.exitCode = 1;
}
