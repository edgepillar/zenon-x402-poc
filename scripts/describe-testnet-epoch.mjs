// Says whether the public testnet was reset. If so, prints the new entry for
// PUBLIC_TESTNET_EPOCHS in src/zenon/operator-trusted-testnet-profile.js.
//
//   node scripts/describe-testnet-epoch.mjs
//
// It only reads the plan and the genesis that the operators of the testnet publish, and the
// first two momentums of their node. That is what an entry means: a node said so. Nobody
// recomputes the genesis hash here.
import assert from 'node:assert/strict';
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';

import { PUBLIC_TESTNET_EPOCHS } from '../src/zenon/operator-trusted-testnet-profile.js';

const PLAN = 'https://testnet.zenon.info/node-plan.json', GENESIS = 'https://testnet.zenon.info/genesis.json';
const NODE = 'https://rpc.testnet.zenon.info/';

// The page has several addresses. Node.js gives each of them only half a second, which is sometimes too short.
setDefaultAutoSelectFamilyAttemptTimeout(5_000);

async function read(url, options) {
  const reply = await fetch(url, { signal: AbortSignal.timeout(20_000), ...options });
  if (!reply.ok) throw new Error(`${url} answered ${reply.status}`);
  return reply.json();
}

const { eventId, genesisStartAt, goZenon } = await read(PLAN);
if (PUBLIC_TESTNET_EPOCHS.at(-1).eventId === eventId) {
  console.log(`The public testnet is still the one of ${eventId}. This version knows it.`);
} else {
  const { ChainIdentifier: chainIdentifier, GenesisTimestampSec: genesisTimestampSec, SporkConfig: { Sporks: sporks } } = await read(GENESIS);
  const { result: { list: [first, second] } } = await read(NODE, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ledger.getMomentumsByHeight', params: [1, 2] }),
  });
  // The node has to be on the chain of this genesis already.
  assert.deepEqual([first.height, first.timestamp, first.chainIdentifier], [1, genesisTimestampSec, chainIdentifier]);
  assert.deepEqual([second.height, second.previousHash], [2, first.hash]);
  assert.equal(Date.parse(genesisStartAt) / 1000, genesisTimestampSec);
  console.log(`The public testnet was reset on ${eventId}. Add this entry at the end of PUBLIC_TESTNET_EPOCHS:

  FREEZE({
    profileName: 'public-testnet-epoch-${eventId.toLowerCase().replace(/[:.]/g, '-')}-v1',
    eventId: '${eventId}',
    rpcEndpoint: '${NODE.replace('https:', 'wss:')}',
    chainProfile: FREEZE({
      version: 1,
      chainIdentifier: '${chainIdentifier}',
      genesisMomentumHash: '${first.hash}',
    }),
    provenance: FREEZE({
      nodePlanUrl: '${PLAN}',
      genesisUrl: '${GENESIS}',
      nodePlanGenesisStartAt: '${genesisStartAt}',
      nodePlanGoZenonRepository: '${goZenon.repoUrl}',
      nodePlanGoZenonCommit: '${goZenon.commit}',
      genesisTimestampSec: ${genesisTimestampSec},
      dynamicPlasmaEnforcementHeight: ${sporks.find(({ name }) => name === 'dynamic-plasma').enforcementHeight},
      observedAt: '${new Date().toISOString().slice(0, 10)}',
      observationHeight: 2,
      observationHash: '${second.hash}',
      derivation: 'height-1 hash with height-2 previousHash linkage',
      genesisMomentumHashRecomputedFromPinnedSource: false,
      independentlyVerified: false,
    }),
  }),

Then update the lines of the public testnet in .env.example and the table in
docs/ISSUED_PROVIDER_FUNDING_ROLES.md, and run the tests.`);
}
