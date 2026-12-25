// The settings of the public testnet contain the address of its node, and nobody can change it. In the
// program of a test, this leads the address to a synthetic node. So the test uses the same settings and the
// same checks as a real buyer or shop, and it cannot reach the real network by mistake.
import { AsyncLocalStorage } from 'node:async_hooks';
import { Zenon } from 'znn-typescript-sdk';

import { PUBLIC_TESTNET_EPOCHS } from '../src/zenon/operator-trusted-testnet-profile.js';

export const EPOCH = PUBLIC_TESTNET_EPOCHS.at(-1);
const { initialize } = Zenon.prototype;
const alone = {}, together = new AsyncLocalStorage(), target = () => together.getStore() ?? alone;

function redirected(url, ...rest) {
  if (url !== EPOCH.rpcEndpoint) return Reflect.apply(initialize, this, [url, ...rest]);
  if (target().url === undefined) throw new Error('A test must not reach the public testnet');
  return Reflect.apply(initialize, this, [target().url, ...rest]);
}

/** From now on, the address leads to this node. Until then, this module changes nothing. */
export function leadTo(url) {
  Zenon.prototype.initialize = redirected;
  target().url = url;
}

/** Tests that run at the same time in one program each need this, because each has a node of its own. */
export const withOwnNode = test => t => together.run({}, test, t);
