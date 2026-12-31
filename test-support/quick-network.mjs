// A network of a few lines, for tests with thousands of purchases. It only knows who was first at each place of an
// account, which decides what a seller can still use.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import timers from 'node:timers/promises';

import { paymentIntentDigest } from '../src/canonical.js';
import { asset, network } from './command-lab.mjs';
import { PAYEE } from './workspace.mjs';

const zenonChain = { version: 1, chainIdentifier: '73404', genesisMomentumHash: 'e'.repeat(64) };
export const offerAt = amount => ({
  scheme: 'exact', network, asset, amount, payTo: PAYEE, maxTimeoutSeconds: 60,
  extra: { paymentFlow: 'upfront', poc: true, settlement: 'account-block', zenonChain },
});

/** What a shop can say about a payment, true or not. */
export const WORDS = [
  undefined, 'No matching payment requirements', 'settlement_pending', 'duplicate_settlement', 'insufficient_funds', 'invalid_payload',
  'invalid_exact_zenon_chain_state', 'unexpected_settle_error', 'price_changed', 'fetch failed',
];

/**
 * Nobody waits really. Both clocks go on as far as somebody wants to sleep, and files do not wait for the disk. These games are not about a power failure, and on
 * macOS, waiting for the disk took most of their time.
 *
 * Programs that take turns see from the clock whether another one is silent. With `isReal`, the clocks are the real ones, and only the pauses are short.
 */
export function skipPauses(t, { isReal = false } = {}) {
  const { setTimeout: sleep } = timers, { now: date } = Date, { fsyncSync } = fs;
  let passed = 0;
  const start = performance.now();
  if (!isReal) {
    t.mock.method(performance, 'now', () => start + passed);
    t.mock.method(Date, 'now', () => date() + passed);
  }
  timers.setTimeout = async ms => {
    passed += ms;
    // Whoever waits for another part of the same program has to let it work.
    await new Promise(setImmediate);
  };
  fs.fsyncSync = () => {};
  syncBuiltinESMExports();
  t.after(() => {
    timers.setTimeout = sleep;
    fs.fsyncSync = fsyncSync;
    syncBuiltinESMExports();
  });
}

/** The network: each account has one block at each height, and the first one that arrives counts. */
export function createNetwork() {
  const accounts = new Map(), blocksOf = address => accounts.get(address) ?? accounts.set(address, []).get(address);
  let signed = 0;
  return {
    publish({ payload: { transaction: { address, height, hash } } }) {
      const blocks = blocksOf(address);
      if (height === blocks.length) blocks.push(hash);
    },
    has: ({ payload: { transaction: { address, height, hash } } }) => blocksOf(address)[height] === hash,
    sold: () => [...accounts.values()].reduce((sum, blocks) => sum + blocks.length, 0),
    clientOf: address => ({
      async placeOf({ payload: { transaction: { height, hash } } }) {
        const block = blocksOf(address)[height];
        return block === undefined ? 'open' : block === hash ? 'published' : 'replaced';
      },
      async createPaymentPayload({ x402Version, resource }, accepted) {
        const salt = 'b'.repeat(64), intentDigest = paymentIntentDigest({ x402Version, resource, accepts: [accepted] }, accepted, salt);
        return { x402Version, resource, accepted, payload: { salt, intentDigest, transaction: { address, height: blocksOf(address).length, hash: String(signed += 1) } } };
      },
    }),
  };
}
