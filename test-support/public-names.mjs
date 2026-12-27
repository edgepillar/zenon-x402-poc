import assert from 'node:assert/strict';

/** The parts for other projects. Everything else in `src` is internal, also what is only an experiment. */
const PUBLIC = [
  'offered-address', 'practice-network', 'purchases', 'sales', 'x402-credits', 'x402-exact-zenon-client-scheme', 'x402-exact-zenon-server-scheme',
  'x402-node-http', 'x402-paid-replies', 'x402-paywall', 'zenon-credit-fetch', 'zenon-facilitator', 'zenon-fetch', 'zenon-wallet',
];

/** Fails if `package.json` gives a name to anything else. The last two keep the paths of older programs and tools. */
export function assertPublicNames(exports) {
  const { './src/*': paths, './package.json': description, ...names } = exports;
  assert.deepEqual([paths, description], ['./src/*', './package.json']);
  assert.deepEqual(Object.values(names).map(({ default: file }) => file).sort(), PUBLIC.map(name => `./src/${name}.js`));
}
