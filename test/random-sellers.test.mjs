// Thousands of sellers who cheat at random, against the real files of a wallet. A seller can use every payment that it
// has seen, at any moment. Each call of a buyer may cost one payment at most, however many accounts the wallet has.
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import timers from 'node:timers/promises';

import { paymentIntentDigest } from '../src/canonical.js';
import { SeveralAccounts, folderOf } from '../src/several-accounts.js';
import { StoredZenonPayments } from '../src/stored-zenon-payments.js';
import { decodeB64Json, encodeB64Json } from '../src/x402-wire.js';
import { createFetchFor } from '../src/zenon-fetch.js';
import { asset, network } from '../test-support/command-lab.mjs';
import { createDice } from '../test-support/strange.mjs';
import { PAYEE } from '../test-support/workspace.mjs';

const ROUNDS = 400, CALLS = 4, ADDRESS = 'https://shop.example/goods', PAGES = [`${ADDRESS}?of=ZNN`, `${ADDRESS}?of=QSR`];
const zenonChain = { version: 1, chainIdentifier: '73404', genesisMomentumHash: 'e'.repeat(64) };
const offerAt = amount => ({
  scheme: 'exact', network, asset, amount, payTo: PAYEE, maxTimeoutSeconds: 60,
  extra: { paymentFlow: 'upfront', poc: true, settlement: 'account-block', zenonChain },
});
const WORDS = [
  undefined, 'No matching payment requirements', 'settlement_pending', 'duplicate_settlement', 'insufficient_funds', 'invalid_payload',
  'invalid_exact_zenon_chain_state', 'unexpected_settle_error', 'price_changed', 'fetch failed',
];

/** Nobody waits really. Both clocks go on as far as somebody wants to sleep. */
function skipPauses(t) {
  const { setTimeout: sleep } = timers, { now: date } = Date;
  let passed = 0;
  const start = performance.now();
  t.mock.method(performance, 'now', () => start + passed);
  t.mock.method(Date, 'now', () => date() + passed);
  timers.setTimeout = async ms => { passed += ms; };
  syncBuiltinESMExports();
  t.after(() => {
    timers.setTimeout = sleep;
    syncBuiltinESMExports();
  });
}

/** The network: each account has one block at each height, and the first one that arrives counts. */
function createNetwork() {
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

function createSeller({ roll, pick }, chain) {
  const seen = [], cheats = () => { for (const payment of seen) if (roll() < 0.3) chain.publish(payment); };
  return async (input, init) => {
    const { url, headers } = new Request(input, init), header = headers.get('PAYMENT-SIGNATURE'), payment = header && decodeB64Json(header);
    if (payment && roll() < 0.9) seen.push(payment);
    cheats();
    if (roll() < 0.05) throw new TypeError('fetch failed');
    const error = pick(WORDS), offer = {
      x402Version: 2, resource: { url: pick([url, url, url, ADDRESS]) }, accepts: [offerAt(pick(['1', '1', '2', '3']))], ...payment && error !== undefined ? { error } : {},
    };
    const answers = {}, status = payment ? pick([200, 402, 402, 402, 500, 502]) : 402;
    if (status === 402 && roll() < 0.9) answers['PAYMENT-REQUIRED'] = encodeB64Json(offer);
    if (payment && roll() < 0.5) {
      const success = status === 200 || roll() < 0.1;
      answers['PAYMENT-RESPONSE'] = encodeB64Json({ success, network, transaction: '', ...success ? {} : { errorReason: error ?? 'refused' } });
    }
    cheats();
    return Object.defineProperty(new Response('goods', { status, headers: answers }), 'url', { value: url });
  };
}

test('no seller gets more than one payment for a call', { timeout: 300_000 }, async t => {
  skipPauses(t);
  const directory = mkdtempSync(join(tmpdir(), 'random-sellers-')), most = {};
  t.after(() => rmSync(directory, { recursive: true }));
  for (const seed of [1, randomInt(2 ** 31)]) {
    const dice = createDice(seed);
    for (let round = 0; round < ROUNDS / 2; round += 1) {
      const chain = createNetwork(), folder = join(directory, `${seed}-${round}`), accounts = dice.pick([1, 1, 3]);
      t.mock.method(globalThis, 'fetch', createSeller(dice, chain));
      const open = () => {
        const wallets = Array.from({ length: accounts }, (_, index) => (
          new StoredZenonPayments(chain.clientOf(`z1${index}`), { folder: index === 0 ? folder : folderOf(folder, index) })
        ));
        return createFetchFor(accounts === 1 ? wallets[0] : new SeveralAccounts(wallets), { [asset]: {} });
      };
      let pay = open();
      for (let call = 1; call <= CALLS; call += 1) {
        const before = chain.sold(), page = dice.pick(PAGES);
        const outcome = await pay(page).then(({ status }) => status, error => error.message);
        const cost = chain.sold() - before;
        most[cost] = (most[cost] ?? 0) + 1;
        assert(chain.sold() <= call, `seed ${seed}, round ${round}, call ${call}, ${accounts} account(s): ${chain.sold()} payments, the last one with ${outcome}`);
        // Sometimes the program starts again.
        if (dice.roll() < 0.3) pay = open();
      }
    }
  }
  t.diagnostic(JSON.stringify(most));
  assert(most[1] > 100, JSON.stringify(most));
});
